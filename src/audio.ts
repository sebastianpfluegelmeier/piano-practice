// Metronome and a small piano-ish synth on Web Audio, with a clock bridge to performance.now().

export class Audio {
  ctx: AudioContext | null = null;
  volume = 0.6;
  private runGain: GainNode | null = null;

  private mediaEl: HTMLAudioElement | null = null;

  /**
   * iPad/iPhone silent mode mutes Web Audio, but not media playback. Declaring the audio session
   * as "playback" (Safari 17+) and keeping a silent looping <audio> element playing puts the page
   * in the media category, so the metronome stays audible. Must run inside a tap/click.
   */
  private keepAudibleInSilentMode() {
    try {
      const nav = navigator as Navigator & { audioSession?: { type: string } };
      if (nav.audioSession) nav.audioSession.type = 'playback';
    } catch {
      /* not supported */
    }
    if (this.mediaEl) {
      if (this.mediaEl.paused) void this.mediaEl.play().catch(() => undefined);
      return;
    }
    try {
      const a = document.createElement('audio');
      a.setAttribute('x-webkit-airplay', 'deny');
      a.setAttribute('playsinline', '');
      a.loop = true;
      a.preload = 'auto';
      a.src = URL.createObjectURL(silentWav());
      a.volume = 1;
      void a.play().catch(() => undefined);
      this.mediaEl = a;
    } catch {
      /* ignore */
    }
  }

  ensure(): AudioContext {
    this.keepAudibleInSilentMode();
    if (!this.ctx) {
      const AC = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      this.ctx = new AC({ latencyHint: 'interactive' });
    }
    if (this.ctx.state !== 'running') void this.ctx.resume();
    return this.ctx;
  }

  /** Resume the context and wait until its clock actually runs (iOS starts it suspended). */
  async ready(): Promise<AudioContext> {
    const ctx = this.ensure();
    if (ctx.state !== 'running') {
      await Promise.race([ctx.resume().catch(() => undefined), new Promise((r) => setTimeout(r, 800))]);
    }
    return ctx;
  }

  /** performance.now() time at which audio scheduled for `ctxTime` will be heard. */
  perfAt(ctxTime: number): number {
    const ctx = this.ensure();
    const now = performance.now();
    const lat = Math.min(0.3, ctx.outputLatency || ctx.baseLatency || 0) * 1000;
    const fallback = now + (ctxTime - ctx.currentTime) * 1000 + lat;
    // getOutputTimestamp is the most precise bridge, but some WebKit builds report it in a
    // different time base (or as zeros before the context runs). Only trust it if it agrees
    // with performance.now() to within half a second.
    try {
      const ts = ctx.getOutputTimestamp?.();
      if (ts && ts.performanceTime && ts.contextTime !== undefined && ts.performanceTime > 0) {
        const p = ts.performanceTime + (ctxTime - ts.contextTime) * 1000;
        if (Math.abs(p - fallback) < 500) return p;
      }
    } catch {
      /* not supported */
    }
    return fallback;
  }

  ctxAt(perf: number): number {
    return this.ensure().currentTime + (perf - this.perfAt(this.ensure().currentTime)) / 1000;
  }

  /** A fresh output bus for one run, so stop() silences everything scheduled. */
  private bus(): GainNode {
    const ctx = this.ensure();
    if (!this.runGain) {
      this.runGain = ctx.createGain();
      this.runGain.connect(ctx.destination);
    }
    return this.runGain;
  }

  stopAll() {
    if (this.runGain) {
      try {
        this.runGain.disconnect();
      } catch {
        /* ignore */
      }
      this.runGain = null;
    }
  }

  click(at: number, accent: boolean) {
    const ctx = this.ensure();
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = 'square';
    osc.frequency.value = accent ? 1760 : 1175;
    const v = (accent ? 0.32 : 0.2) * this.volume;
    g.gain.setValueAtTime(0, at);
    g.gain.linearRampToValueAtTime(v, at + 0.001);
    g.gain.exponentialRampToValueAtTime(0.0001, at + 0.045);
    osc.connect(g).connect(this.bus());
    osc.start(at);
    osc.stop(at + 0.06);
  }

  /** Schedule clicks for beats [from, to) where beat 0 is at ctx time `t0`. */
  clicks(t0: number, beatSec: number, from: number, to: number, beatsPerBar: number) {
    for (let b = from; b < to; b++) this.click(t0 + b * beatSec, ((b % beatsPerBar) + beatsPerBar) % beatsPerBar === 0);
  }

  note(midi: number, vel: number, at: number, dur: number) {
    const ctx = this.ensure();
    const f = 440 * 2 ** ((midi - 69) / 12);
    const amp = 0.16 * (vel / 127) ** 1.4 + 0.02;
    const out = ctx.createGain();
    const decay = Math.max(0.4, 3.2 - (midi - 40) * 0.035);
    out.gain.setValueAtTime(0, at);
    out.gain.linearRampToValueAtTime(amp, at + 0.004);
    out.gain.exponentialRampToValueAtTime(amp * 0.35, at + 0.12);
    out.gain.exponentialRampToValueAtTime(0.0005, at + Math.min(decay, dur + 0.25));
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = Math.min(12000, f * (3 + (vel / 127) * 6));
    filter.connect(out).connect(this.bus());
    const partials: [number, number][] = [[1, 1], [2, 0.45], [3, 0.22], [4, 0.12]];
    for (const [h, a] of partials) {
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.type = h === 1 ? 'triangle' : 'sine';
      o.frequency.value = f * h * (1 + (h - 1) * 0.0007);
      g.gain.value = a;
      o.connect(g).connect(filter);
      o.start(at);
      o.stop(at + Math.min(decay, dur + 0.25) + 0.05);
    }
  }
}

/** Half a second of silence as a WAV file (8 kHz, 8-bit mono). */
function silentWav(): Blob {
  const n = 4000;
  const buf = new ArrayBuffer(44 + n);
  const v = new DataView(buf);
  const str = (o: number, t: string) => [...t].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
  str(0, 'RIFF');
  v.setUint32(4, 36 + n, true);
  str(8, 'WAVE');
  str(12, 'fmt ');
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true); // PCM
  v.setUint16(22, 1, true); // mono
  v.setUint32(24, 8000, true);
  v.setUint32(28, 8000, true);
  v.setUint16(32, 1, true);
  v.setUint16(34, 8, true);
  str(36, 'data');
  v.setUint32(40, n, true);
  for (let i = 0; i < n; i++) v.setUint8(44 + i, 128); // 8-bit silence is 128
  return new Blob([buf], { type: 'audio/wav' });
}
