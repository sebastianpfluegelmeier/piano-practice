// The Roland piano's own metronome over MIDI SysEx.
//
// These messages are not in Roland's manuals. They are the protocol of Roland's piano app, as worked
// out by github.com/evanraalte/RolandPiano (FP-10) and github.com/bluebrother/fp30remote (FP-30):
// DT1 (12H) writes, RQ1 (11H) reads, model ID 00 00 00 28H, 4-byte addresses, Roland checksum.
// Only the addresses below are ever written.

export const ADDR = {
  remote: [1, 0, 3, 6], // write 1: accept settings from an app
  notify: [1, 0, 3, 0], // write 00 01: report changes
  toggle: [1, 0, 5, 9], // write 0: flips the metronome on/off
  tempo: [1, 0, 3, 9], // write, 2 × 7 bits, 10–500
  timeSig: [1, 0, 1, 0x0a], // read, beats per bar shown
  status: [1, 0, 1, 0x0f], // read, 0 off / 1 on
  beat: [1, 0, 2, 0x1f], // write, see BEAT_SHIFTS
  volume: [1, 0, 2, 0x21], // write, 1–10
} as const;

const HEAD = [0xf0, 0x41, 0x10, 0, 0, 0, 0x28];
export const checksum = (b: readonly number[]) => (128 - (b.reduce((a, x) => a + x, 0) % 128)) % 128;

export function dt1(addr: readonly number[], data: number[]): number[] {
  const body = [...addr, ...data];
  return [...HEAD, 0x12, ...body, checksum(body), 0xf7];
}

export function rq1(addr: readonly number[], size: number): number[] {
  const body = [...addr, 0, 0, 0, size];
  return [...HEAD, 0x11, ...body, checksum(body), 0xf7];
}

const two = (v: number) => [(v >> 7) & 0x7f, v & 0x7f];

export interface Reply {
  addr: number[];
  data: number[];
}

export function parseReply(m: ArrayLike<number>): Reply | null {
  const d = Array.from(m);
  if (d[0] !== 0xf0 || d[d.length - 1] !== 0xf7) return null;
  if (d.length >= 15 && HEAD.every((x, i) => d[i] === x) && d[7] === 0x12 && checksum(d.slice(8, -2)) === d[d.length - 2])
    return { addr: d.slice(8, 12), data: d.slice(12, -2) };
  return null;
}

/** The byte(s) of `addr` in a data reply (which may be a block starting earlier), or null. */
export function valueAt(r: Reply | null, addr: readonly number[], size = 1): number | null {
  if (!r || r.addr[0] !== addr[0] || r.addr[1] !== addr[1] || r.addr[2] !== addr[2]) return null;
  const i = addr[3] - r.addr[3];
  if (i < 0 || i + size > r.data.length) return null;
  return size === 2 ? r.data[i] * 128 + r.data[i + 1] : r.data[i];
}

export interface SysexPort {
  /** A piano is connected and SysEx is allowed. */
  available(): boolean;
  send(bytes: number[]): void;
  /** Incoming SysEx; returns the unsubscribe function. */
  listen(fn: (bytes: ArrayLike<number>, t: number) => void): () => void;
}

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const now = () => performance.now();

/**
 * The number for a beat is "beats per bar + shift". Pianos differ: -1 for the list 0/4, 2/4, 3/4 …,
 * 0 for 2/2, 3/2, 2/4 …, +1 for the FP-10's printed list 0/4, 2/2, 3/2, 2/4, 3/4 …
 */
export const BEAT_SHIFTS = [-1, 0, 1] as const;

/** Reports this soon after a toggle may still describe the state before it. */
const SETTLE_MS = 600;

/** The piano's metronome: protocol and on/off state. */
export class PianoMetronome {
  /** Answered the last time it was asked. */
  ready = false;
  /** What it should be doing now (the message only toggles, so this must be right). */
  on = false;
  beatShift: number = BEAT_SHIFTS[0];
  /** The piano showed itself which numbers it uses. */
  beatShiftKnown = false;
  /** Called when a toggle went the wrong way and was repeated at time t. */
  onCorrected: ((on: boolean, t: number) => void) | null = null;
  private reported: { on: boolean; t: number } | null = null;
  private lastToggle = -1e9;
  private checkTimer = 0 as unknown as ReturnType<typeof setTimeout>;
  private waiting = new Set<(r: Reply) => void>();
  private preparing: Promise<boolean> | null = null;
  private probed = false;
  private tempo = 0;
  private beat = -1;

  constructor(private port: SysexPort) {
    port.listen((bytes, t) => {
      const r = parseReply(bytes);
      if (!r) return;
      const s = valueAt(r, ADDR.status);
      if (s !== null) {
        this.reported = { on: s !== 0, t };
        // Someone pressed the metronome key on the piano itself.
        if (t - this.lastToggle > SETTLE_MS) this.on = s !== 0;
      }
      for (const w of [...this.waiting]) w(r);
    });
  }

  private ask<T>(msg: number[], pick: (r: Reply) => T | null, ms: number): Promise<T | null> {
    return new Promise((resolve) => {
      const end = (v: T | null) => {
        this.waiting.delete(w);
        clearTimeout(timer);
        resolve(v);
      };
      const w = (r: Reply) => {
        const v = pick(r);
        if (v !== null) end(v);
      };
      const timer = setTimeout(() => end(null), ms);
      this.waiting.add(w);
      this.port.send(msg);
    });
  }

  private read(addr: readonly number[], size = 1, ms = 500) {
    return this.ask(rq1(addr, size), (r) => valueAt(r, addr, size), ms);
  }

  /** Before a run: take control, make sure it is off, set the volume (0..1). False: not usable. */
  prepare(volume: number): Promise<boolean> {
    this.preparing ??= this.doPrepare(volume)
      .catch(() => (this.ready = false))
      .finally(() => (this.preparing = null));
    return this.preparing;
  }

  private async doPrepare(volume: number): Promise<boolean> {
    if (!this.port.available()) return (this.ready = false);
    // Every time: the piano forgets these when it is switched off, and tempo or beat may have been
    // changed on the piano.
    this.port.send(dt1(ADDR.remote, [1]));
    this.port.send(dt1(ADDR.notify, [0, 1]));
    this.tempo = 0;
    this.beat = -1;
    let s = await this.read(ADDR.status);
    if (s === null) s = await this.read(ADDR.status);
    if (s === null) return (this.ready = false);
    this.on = s !== 0;
    this.toggle(false);
    if (!this.probed) await this.probeBeats();
    this.port.send(dt1(ADDR.volume, [Math.max(1, Math.min(10, Math.round(volume * 10)))]));
    return (this.ready = true);
  }

  /** Set two beats and read back the time signature the piano shows for them. */
  private async probeBeats() {
    const show = async (code: number) => {
      this.port.send(dt1(ADDR.beat, [code]));
      await sleep(80);
      return this.read(ADDR.timeSig, 1, 300);
    };
    const a = await show(3);
    const b = await show(4);
    this.probed = true;
    const shift = BEAT_SHIFTS.find((x) => a === 3 - x && b === 4 - x);
    if (shift === undefined) return;
    this.beatShift = shift;
    this.beatShiftKnown = true;
  }

  setTempo(bpm: number) {
    if (bpm === this.tempo) return;
    this.tempo = bpm;
    this.port.send(dt1(ADDR.tempo, two(bpm)));
  }

  setBeat(perBar: number) {
    const code = perBar + this.beatShift;
    if (code === this.beat) return;
    this.beat = code;
    this.port.send(dt1(ADDR.beat, [code]));
  }

  /** Switch on or off (nothing is sent when it already is). */
  toggle(on: boolean) {
    if (this.on === on) return;
    this.port.send(dt1(ADDR.toggle, [0]));
    this.on = on;
    this.lastToggle = now();
    clearTimeout(this.checkTimer);
    this.checkTimer = setTimeout(() => {
      const r = this.reported;
      if (!r || r.t < this.lastToggle || r.on === this.on) return;
      // The state was wrong, so the toggle did the opposite: once more.
      this.port.send(dt1(ADDR.toggle, [0]));
      this.lastToggle = now();
      this.onCorrected?.(this.on, this.lastToggle);
    }, SETTLE_MS);
  }
}

// ---------------------------------------------------------------- playing in time

/** Sent this long before the first click is due; what is left of the delay goes into the latency. */
export const START_LEAD_MS = 60;

interface Segment {
  /** Audio-clock times of the first click and of the end (one beat after the last click). */
  start: number;
  end: number;
  beatSec: number;
  bpb: number;
  /** performance.now() time the first click is due, from when the start was really sent; null = not yet. */
  first: number | null;
  done: boolean;
}

/**
 * Drives the piano's metronome from the app's schedule. It keeps the beat itself, so it is started
 * once per stretch of equal tempo: a run that follows another at the same tempo just goes on.
 */
export class PianoBeat {
  private segs: Segment[] = [];
  private timers = new Set<ReturnType<typeof setTimeout>>();
  private stopped = false;

  /** `perfAt`: performance.now() time of an audio-clock time. */
  constructor(private metro: PianoMetronome, private perfAt: (ctxTime: number) => number) {
    metro.onCorrected = (on, t) => {
      const s = this.segs.find((x) => x.first !== null && !x.done);
      if (on && s) s.first = t + START_LEAD_MS;
    };
  }

  /** Can it play this? Whole BPM, 2 to 6 beats per bar. */
  can(beatSec: number, bpb: number): boolean {
    const bpm = 60 / beatSec;
    return this.metro.ready && Math.abs(bpm - Math.round(bpm)) < 0.01 && bpm >= 10 && bpm <= 500 && Number.isInteger(bpb) && bpb >= 2 && bpb <= 6;
  }

  get playing() {
    return !this.stopped && this.segs.some((s) => !s.done);
  }

  /** Clicks on beats [from, to), beat 0 at audio time t0, first beat of each bar accented. */
  play(t0: number, beatSec: number, from: number, to: number, bpb: number): boolean {
    if (!this.can(beatSec, bpb)) return false;
    if (to <= from) return true;
    if (this.stopped) {
      this.segs = [];
      this.stopped = false;
    }
    const start = t0 + from * beatSec;
    const end = t0 + to * beatSec;
    const inBar = ((from % bpb) + bpb) % bpb;
    const prev = this.segs[this.segs.length - 1];
    if (prev && !prev.done && Math.abs(prev.end - start) < 0.01 && Math.abs(prev.beatSec - beatSec) < 1e-6 && prev.bpb === bpb && Math.round((start - prev.start) / beatSec) % bpb === inBar) {
      prev.end = end;
      return true;
    }
    if (inBar) return false; // it always begins with an accent
    const seg: Segment = { start, end, beatSec, bpb, first: null, done: false };
    const running = this.segs.some((s) => !s.done);
    this.segs.push(seg);
    if (!running) this.setup(seg);
    // Wake up a little early and wait out the rest: timers are only precise to a few ms.
    const due = () => (this.timeOf(seg.start) ?? this.perfAt(seg.start)) - START_LEAD_MS;
    this.at(() => due() - 8, () => {
      const target = due();
      for (let i = 0; i < 1e6 && now() < target; i++);
      this.metro.toggle(true);
      seg.first = Math.max(target, now()) + START_LEAD_MS;
      this.armStop(seg);
    });
    return true;
  }

  private setup(seg: Segment) {
    this.metro.setTempo(Math.round(60 / seg.beatSec));
    this.metro.setBeat(seg.bpb);
  }

  /** Off half a beat after the last click; `end` may have moved on by then. */
  private armStop(seg: Segment) {
    if (!isFinite(seg.end)) return;
    const planned = seg.end;
    this.at(() => seg.first! + (planned - seg.start - seg.beatSec / 2) * 1000, () => {
      if (seg.end !== planned) return this.armStop(seg);
      this.metro.toggle(false);
      seg.done = true;
      const next = this.segs.find((s) => !s.done);
      if (next) this.setup(next);
    });
  }

  private at(when: () => number, fn: () => void) {
    const t = setTimeout(() => {
      this.timers.delete(t);
      fn();
    }, Math.max(0, when() - now()));
    this.timers.add(t);
  }

  /**
   * performance.now() time of an audio-clock time by the piano's beat: it runs on its own clock from
   * the moment it was started. Null when the piano does not play then (or has not started yet).
   */
  timeOf(ctxTime: number): number | null {
    if (this.stopped) return null;
    let i = this.segs.length - 1;
    while (i >= 0 && this.segs[i].start > ctxTime + 0.001) i--;
    let s = this.segs[i];
    if (!s || ctxTime > s.end + 0.01) return null;
    // Not started yet: it will be, in time with the one before.
    const prev = this.segs[i - 1];
    if (s.first === null && prev && Math.abs(prev.end - s.start) < 0.01) s = prev;
    return s.first === null ? null : s.first + (ctxTime - s.start) * 1000;
  }

  stop() {
    for (const t of this.timers) clearTimeout(t);
    this.timers.clear();
    for (const s of this.segs) s.done = true;
    this.stopped = true;
    try {
      this.metro.toggle(false);
    } catch {
      this.metro.ready = false; // piano gone
    }
  }
}
