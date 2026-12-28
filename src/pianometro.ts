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

/** First beat of a bar, another beat, or a click in between. */
export type ClickPart = 'bar' | 'beat' | 'sub';
/** Volume step (1–10) for a click when the metronome is set to `level`. */
export function clickLevel(level: number, part: ClickPart): number {
  const beat = Math.max(1, Math.round(level * 0.8));
  return part === 'bar' ? level : part === 'beat' ? beat : Math.max(1, Math.min(beat - 1, Math.round(level * 0.4)));
}

/** Reports this soon after a toggle may still describe the state before it. */
const SETTLE_MS = 600;
/** A toggle is a key press for the piano: the next one, or a question about the result, has to wait. */
const PRESS_MS = 300;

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
  /** Volume 1–10, set in the app. */
  private level = 5;
  private part: ClickPart = 'bar';
  private sentLevel = 0;
  /** What happened lately, for the diagnostics in Settings. */
  readonly log: string[] = [];
  private lastToggle = -1e9;
  private confirmed = true;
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
        if (s !== 0 && this.on && !this.confirmed) this.note(`started, confirmed after ${Math.round(t - this.lastToggle)} ms`);
        if (s !== 0) this.confirmed = true;
        // Someone pressed the metronome key on the piano itself.
        if (t - this.lastToggle > SETTLE_MS) this.on = s !== 0;
      }
      for (const w of [...this.waiting]) w(r);
    });
  }

  note(what: string) {
    this.log.push(`${new Date().toTimeString().slice(0, 8)} ${what}`);
    if (this.log.length > 14) this.log.shift();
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

  /** Volume 0..1 as in the app (the piano has ten steps); heard at once while it plays. */
  setVolume(v: number) {
    const level = Math.max(1, Math.min(10, Math.round(v * 10)));
    this.level = level;
    if (this.ready && this.port.available()) this.sendLevel();
  }

  /** How loud the next click is: the piano has one volume, so it is changed between the clicks. */
  setPart(part: ClickPart) {
    this.part = part;
    if (this.ready) this.sendLevel();
  }

  private sendLevel() {
    const level = clickLevel(this.level, this.part);
    if (level === this.sentLevel) return;
    this.sentLevel = level;
    this.port.send(dt1(ADDR.volume, [level]));
  }

  /** Before a run: take control and make sure it is off, set the volume. False: not usable. */
  prepare(): Promise<boolean> {
    this.preparing ??= this.doPrepare()
      .catch(() => (this.ready = false))
      .finally(() => (this.preparing = null));
    return this.preparing;
  }

  private async doPrepare(): Promise<boolean> {
    if (!this.port.available()) return (this.ready = false);
    // Every time: the piano forgets these when it is switched off, and tempo or beat may have been
    // changed on the piano.
    this.port.send(dt1(ADDR.remote, [1]));
    this.port.send(dt1(ADDR.notify, [0, 1]));
    this.tempo = 0;
    this.beat = -1;
    // Just switched off: the answer could still be the state before.
    const wait = this.lastToggle + PRESS_MS - now();
    if (wait > 0) await sleep(wait);
    let s = await this.read(ADDR.status);
    if (s === null) s = await this.read(ADDR.status);
    if (s === null) return (this.ready = false);
    this.on = s !== 0;
    if (this.on) {
      this.note('was still running: switched off');
      this.toggle(false);
      await sleep(PRESS_MS);
    }
    if (!this.probed) await this.probeBeats();
    this.part = 'bar';
    this.sentLevel = 0;
    this.sendLevel();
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
    if (on) this.confirmed = false;
    this.check(2);
  }

  /** Ask whether the toggle did what it should; if it did the opposite (or nothing), once more. */
  private check(tries: number) {
    clearTimeout(this.checkTimer);
    this.checkTimer = setTimeout(async () => {
      const at = this.lastToggle;
      const s = await this.read(ADDR.status);
      if (s === null || at !== this.lastToggle || (s !== 0) === this.on) return;
      const t = now();
      this.port.send(dt1(ADDR.toggle, [0]));
      this.lastToggle = t;
      this.note(`was ${this.on ? 'off' : 'on'} after switching it ${this.on ? 'on' : 'off'}: switched again`);
      this.onCorrected?.(this.on, t);
      if (tries > 1) this.check(tries - 1);
    }, PRESS_MS);
  }
}

// ---------------------------------------------------------------- playing in time

/** Sent this long before the first click is due; what is left of the delay goes into the latency. */
export const START_LEAD_MS = 60;
/** Timers are woken up this early and the rest waited out (0 in tests, where time stands still). */
export const spin = { ms: 8 };

interface Segment {
  /** Audio-clock times of the first click and of the end (one beat after the last click). */
  start: number;
  end: number;
  beatSec: number;
  bpb: number;
  /** Clicks per beat: 1, or 2 or 3 with soft ones in between. */
  per: number;
  /** performance.now() time the first click is due, from when the start was really sent; null = not yet. */
  first: number | null;
  done: boolean;
  /** Goes on from the one before with a new tempo, without a stop. */
  joined: boolean;
}

/**
 * Drives the piano's metronome from the app's schedule. It keeps the beat itself, so it is started
 * once: a run that follows another just goes on, and a new tempo is set on its first beat while the
 * metronome runs (stopping and starting it in between would be two key presses within a beat).
 *
 * Soft clicks between the beats: the metronome runs two or three times as fast in 2/4 or 3/4, so
 * that its accent falls on every beat, and its volume is turned down for the clicks in between
 * (and a little for beats that do not start a bar).
 *
 * The time is taken from the moment a message was really sent, never from the audio clock, which
 * can jump by many ms on an iPad.
 */
export class PianoBeat {
  private segs: Segment[] = [];
  private timers = new Set<ReturnType<typeof setTimeout>>();
  private stopped = false;
  private muted = false;

  /** `ctxNow`: the audio clock, in which the app schedules. */
  constructor(private metro: PianoMetronome, private ctxNow: () => number) {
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

  /**
   * Clicks on beats [from, to), beat 0 at audio time t0, first beat of each bar accented. `ticks(b)`:
   * parts of beat b (see Audio.clicks); only when it is the same for all beats.
   */
  play(t0: number, beatSec: number, from: number, to: number, bpb: number, ticks?: (beat: number) => number): boolean {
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
    const live = prev && !prev.done;
    if (live) {
      // Only straight on, on the piano's own bar lines.
      const beats = (start - prev.start) / prev.beatSec;
      if (Math.abs(prev.end - start) > 0.01 || prev.bpb !== bpb || Math.round(beats) % bpb !== inBar) return false;
      if (Math.abs(prev.beatSec - beatSec) < 1e-6) {
        prev.end = end;
        return true;
      }
    }
    if (inBar) return false; // it always begins with an accent
    let per = 1;
    if (ticks && isFinite(to)) {
      per = ticks(from);
      for (let b = from; b < to; b++) if (ticks(b) !== per) per = 1;
    }
    // The pattern cannot change while it runs, only the tempo.
    if (live) per = prev.per;
    if (!this.can(beatSec / per, bpb)) return false;
    const seg: Segment = { start, end, beatSec, bpb, per, first: null, done: false, joined: live };
    this.segs.push(seg);
    if (live) {
      const beat = this.timeOf(start) ?? now() + (start - this.ctxNow()) * 1000;
      this.onTime(beat - START_LEAD_MS, (late) => {
        this.metro.setTempo(Math.round(60 / beatSec) * per);
        this.metro.note(`${Math.round(60 / prev.beatSec)} → ${Math.round(60 / beatSec)} BPM while running`);
        // Sent late: that much of the first beat still had the old tempo.
        seg.first = (prev.first ?? beat) + (prev.end - prev.start) * 1000 + late * (1 - beatSec / prev.beatSec);
        prev.done = true;
        this.armStop(seg);
        this.levels(seg, 1);
      });
      return true;
    }
    this.metro.setTempo(Math.round(60 / beatSec) * per);
    this.metro.setBeat(per > 1 ? per : bpb);
    this.metro.setPart('bar');
    this.onTime(now() + (start - this.ctxNow()) * 1000 - START_LEAD_MS, () => {
      const t = now();
      if (!this.muted) this.metro.toggle(true);
      seg.first = t + START_LEAD_MS;
      this.armStop(seg);
      this.levels(seg, 1);
    });
    return true;
  }

  /** Set the volume for click `k` of a stretch halfway between the one before and it, then the next. */
  private levels(seg: Segment, k: number) {
    if (seg.per === 1) return;
    const gap = seg.beatSec / seg.per;
    this.at(seg.first! + (k - 0.5) * gap * 1000 - START_LEAD_MS, () => {
      const over = k * gap > seg.end - seg.start - gap / 2;
      if (over && !this.segs[this.segs.indexOf(seg) + 1]?.joined) return;
      // (At the end of a stretch: the first beat of the one that follows.)
      this.metro.setPart(k % seg.per ? 'sub' : (k / seg.per) % seg.bpb ? 'beat' : 'bar');
      if (!over) this.levels(seg, k + 1);
    });
  }

  /** Is this time inside something it plays (or will play)? */
  covers(ctxTime: number): boolean {
    return !this.stopped && this.segs.some((s) => ctxTime >= s.start - 0.001 && ctxTime <= s.end + 0.01);
  }

  /** The clicks turned out to be elsewhere (see sync.ts): move everything by `ms`. */
  shift(ms: number) {
    for (const s of this.segs) if (s.first !== null) s.first += ms;
    this.metro.note(`all notes ${Math.abs(Math.round(ms))} ms ${ms > 0 ? 'late' : 'early'}: run moved`);
  }

  /** Off half a click after the last beat; `end` may have moved on by then. */
  private armStop(seg: Segment) {
    if (!isFinite(seg.end)) return;
    const planned = seg.end;
    this.at(seg.first! + (planned - seg.start - seg.beatSec * (1 - 0.5 / seg.per)) * 1000, () => {
      if (seg.end !== planned) return this.armStop(seg);
      const next = this.segs[this.segs.indexOf(seg) + 1];
      if (next?.joined) return; // goes on
      this.metro.toggle(false);
      this.metro.setPart('bar');
      seg.done = true;
    });
  }

  /** Silent during a run (volume at 0); it comes back on the next bar. */
  mute(on: boolean) {
    if (on === this.muted) return;
    this.muted = on;
    const s = this.segs.find((x) => !x.done && x.first !== null);
    if (this.stopped || !s) return;
    if (on) return this.metro.toggle(false);
    const bar = s.bpb * s.beatSec * 1000;
    const next = s.first! + Math.ceil((now() + PRESS_MS + 100 - s.first!) / bar) * bar;
    if (next > s.first! + (s.end - s.start - s.beatSec / 2) * 1000) return;
    this.onTime(next - START_LEAD_MS, () => {
      if (!this.muted && !s.done) this.metro.toggle(true);
    });
  }

  private at(t: number, fn: () => void) {
    const id = setTimeout(() => {
      this.timers.delete(id);
      fn();
    }, Math.max(0, t - now()));
    this.timers.add(id);
  }

  /** Run `fn` at this time: timers alone are only precise to a few ms. */
  private onTime(t: number, fn: (late: number) => void) {
    this.at(t - spin.ms, () => {
      for (let i = 0; i < 1e6 && now() < t; i++);
      fn(Math.max(0, now() - t));
    });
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
    if (s.first === null && s.joined) s = prev;
    return s.first === null ? null : s.first + (ctxTime - s.start) * 1000;
  }

  stop() {
    for (const t of this.timers) clearTimeout(t);
    this.timers.clear();
    for (const s of this.segs) s.done = true;
    this.stopped = true;
    try {
      this.metro.toggle(false);
      this.metro.setPart('bar');
    } catch {
      this.metro.ready = false; // piano gone
    }
  }
}
