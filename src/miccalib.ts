// Latency calibration with the microphone.
//
// What the app needs: L = (MIDI timestamp of a key played exactly with the heard click)
//                         − (the time the app thinks that click is heard).
// Two measurements, both through the same microphone, so the microphone's own delay cancels:
//   A = mic onset of a metronome click − its scheduled time   = output delay + mic delay
//   B = mic onset of a piano note       − its MIDI timestamp   = mic delay − MIDI delay
//   L = A − B
// Neither step needs accurate playing: in step 2 the notes can come whenever.

export interface Recording {
  /** Samples, concatenated. */
  data: Float32Array;
  sampleRate: number;
  /** Start of each recorded block: sample index and performance.now() time of its first sample. */
  blocks: { idx: number; perf: number }[];
}

export interface Onset {
  perf: number;
  /** Peak / noise ratio around the onset. */
  snr: number;
}

const WORKLET = `
class PPRec extends AudioWorkletProcessor {
  constructor() { super(); this.buf = []; this.n = 0; this.t0 = 0; }
  process(inputs) {
    const ch = inputs[0] && inputs[0][0];
    if (ch && ch.length) {
      if (this.n === 0) this.t0 = currentTime;
      this.buf.push(ch.slice());
      this.n += ch.length;
      if (this.n >= 1024) {
        const out = new Float32Array(this.n);
        let o = 0;
        for (const b of this.buf) { out.set(b, o); o += b.length; }
        this.port.postMessage({ t: this.t0, data: out }, [out.buffer]);
        this.buf = []; this.n = 0;
      }
    }
    return true;
  }
}
registerProcessor('pp-rec', PPRec);
`;

/** Records the microphone with a context-time stamp per block (mapped to performance.now()). */
export class MicRecorder {
  private stream: MediaStream | null = null;
  private nodes: AudioNode[] = [];
  private chunks: { t: number; data: Float32Array }[] = [];
  private sampleRate = 48000;

  /** ctxToPerf must be one fixed linear mapping for the whole calibration. */
  async start(ctx: AudioContext): Promise<void> {
    if (!navigator.mediaDevices?.getUserMedia) throw new Error('no-mic-api');
    // Echo cancellation would remove the metronome from the recording; the others distort onsets.
    this.stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } as MediaTrackConstraints,
    });
    this.sampleRate = ctx.sampleRate;
    const src = ctx.createMediaStreamSource(this.stream);
    const mute = ctx.createGain();
    mute.gain.value = 0;
    mute.connect(ctx.destination);
    if (ctx.audioWorklet) {
      const url = URL.createObjectURL(new Blob([WORKLET], { type: 'application/javascript' }));
      await ctx.audioWorklet.addModule(url);
      const node = new AudioWorkletNode(ctx, 'pp-rec', { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [1] });
      node.port.onmessage = (e: MessageEvent<{ t: number; data: Float32Array }>) => this.chunks.push(e.data);
      src.connect(node).connect(mute);
      this.nodes = [src, node, mute];
    } else {
      // Older WebKit: ScriptProcessor; its playbackTime is a constant offset from the input, which cancels.
      const sp = ctx.createScriptProcessor(1024, 1, 1);
      sp.onaudioprocess = (e) => this.chunks.push({ t: e.playbackTime, data: e.inputBuffer.getChannelData(0).slice() });
      src.connect(sp).connect(mute);
      this.nodes = [src, sp, mute];
    }
  }

  stop() {
    for (const n of this.nodes) {
      try {
        n.disconnect();
      } catch {
        /* ignore */
      }
    }
    this.nodes = [];
    this.stream?.getTracks().forEach((t) => t.stop());
    this.stream = null;
  }

  /** Everything recorded so far, with block times mapped by `ctxToPerf`. */
  take(ctxToPerf: (t: number) => number): Recording {
    const total = this.chunks.reduce((a, c) => a + c.data.length, 0);
    const data = new Float32Array(total);
    const blocks: Recording['blocks'] = [];
    let o = 0;
    for (const c of this.chunks) {
      data.set(c.data, o);
      blocks.push({ idx: o, perf: ctxToPerf(c.t) });
      o += c.data.length;
    }
    return { data, sampleRate: this.sampleRate, blocks };
  }

  clear() {
    this.chunks = [];
  }
}

// ---------------------------------------------------------------- analysis (pure, tested)

function perfOf(rec: Recording, i: number): number {
  let lo = 0;
  let hi = rec.blocks.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (rec.blocks[mid].idx <= i) lo = mid;
    else hi = mid - 1;
  }
  const b = rec.blocks[lo];
  return b.perf + ((i - b.idx) / rec.sampleRate) * 1000;
}

function indexOf(rec: Recording, perf: number): number {
  // Blocks are contiguous; find the block whose start is just before `perf`.
  let best = 0;
  for (let k = 0; k < rec.blocks.length; k++) if (rec.blocks[k].perf <= perf) best = k;
  const b = rec.blocks[best];
  if (!b) return 0;
  return Math.round(b.idx + ((perf - b.perf) / 1000) * rec.sampleRate);
}

/** Envelope: running max of |x| over ~0.5 ms (keeps sharp attacks sharp). */
function envelope(x: Float32Array, from: number, to: number, win: number): Float32Array {
  const out = new Float32Array(Math.max(0, to - from));
  for (let i = from; i < to; i++) {
    let m = 0;
    for (let k = Math.max(0, i - win); k <= i; k++) m = Math.max(m, Math.abs(x[k]));
    out[i - from] = m;
  }
  return out;
}

function quantile(xs: ArrayLike<number>, q: number): number {
  const a = Array.from(xs).sort((p, r) => p - r);
  return a.length ? a[Math.min(a.length - 1, Math.floor(q * a.length))] : 0;
}

/**
 * First onset of a sound in [perf − before, perf + after] ms. The same detector is used for clicks
 * and piano notes so its small bias mostly cancels: the first point where the envelope passes
 * 15 % of the peak, walked back while it is still clearly above the noise floor.
 */
export function findOnset(rec: Recording, perf: number, before: number, after: number): Onset | null {
  const sr = rec.sampleRate;
  const a = Math.max(0, indexOf(rec, perf - before));
  const b = Math.min(rec.data.length, indexOf(rec, perf + after));
  const n0 = Math.max(0, a - Math.round(0.08 * sr));
  if (b - a < 0.02 * sr || a - n0 < 0.02 * sr) return null;
  const win = Math.max(1, Math.round(0.0005 * sr));
  const noiseEnv = envelope(rec.data, n0, a, win);
  const env = envelope(rec.data, a, b, win);
  const noise = Math.max(1e-5, quantile(noiseEnv, 0.9));
  let peak = 0;
  for (const v of env) peak = Math.max(peak, v);
  if (peak < 6 * noise) return null;
  const thr = Math.max(0.15 * peak, 4 * noise);
  let k = env.findIndex((v) => v >= thr);
  if (k < 0) return null;
  const floor = 2.5 * noise;
  const back = Math.round(0.01 * sr);
  for (let j = 0; j < back && k > 0 && env[k - 1] > floor; j++) k--;
  return { perf: perfOf(rec, a + k), snr: peak / noise };
}

export function median(xs: number[]): number {
  const a = [...xs].sort((p, q) => p - q);
  const m = a.length >> 1;
  return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2;
}

/** Robust spread: median absolute deviation (ms). */
export function spread(xs: number[]): number {
  const m = median(xs);
  return median(xs.map((x) => Math.abs(x - m)));
}

export interface MicCalibResult {
  /** Output + microphone delay (click scheduled → heard by the mic), ms. */
  clickMs: number;
  /** Microphone delay − MIDI delay (MIDI timestamp → piano heard by the mic), ms. */
  pianoMs: number;
  /** Latency to subtract from every MIDI note, ms. */
  latencyMs: number;
  clickSpread: number;
  pianoSpread: number;
  clicks: number;
  notes: number;
}

/** Combine the two steps. Drops outliers (more than 15 ms from the median) before averaging. */
export function combine(clickOffsets: number[], pianoOffsets: number[]): MicCalibResult | null {
  const trim = (xs: number[]) => {
    const m = median(xs);
    return xs.filter((x) => Math.abs(x - m) <= 15);
  };
  const c = trim(clickOffsets);
  const p = trim(pianoOffsets);
  if (c.length < 4 || p.length < 4) return null;
  const mean = (xs: number[]) => xs.reduce((s, x) => s + x, 0) / xs.length;
  const clickMs = mean(c);
  const pianoMs = mean(p);
  return {
    clickMs: Math.round(clickMs),
    pianoMs: Math.round(pianoMs),
    latencyMs: Math.round(clickMs - pianoMs),
    clickSpread: Math.round(spread(c) * 10) / 10,
    pianoSpread: Math.round(spread(p) * 10) / 10,
    clicks: c.length,
    notes: p.length,
  };
}
