// The Roland piano's own metronome over MIDI SysEx (test in Settings).
//
// These messages are not in Roland's manuals. They are the protocol of Roland's piano app, as worked
// out by github.com/evanraalte/RolandPiano (FP-10) and github.com/bluebrother/fp30remote (FP-30):
// DT1 (12H) writes, RQ1 (11H) reads, model ID 00 00 00 28H, 4-byte addresses, Roland checksum.
// Only the addresses below are ever written.
import { median } from './miccalib';

export const ADDR = {
  remote: [1, 0, 3, 6], // write 1: accept settings from an app
  notify: [1, 0, 3, 0], // write 00 01: report changes
  toggle: [1, 0, 5, 9], // write 0: flips the metronome on/off
  tempo: [1, 0, 3, 9], // write, 2 × 7 bits, 10–500
  tempoNow: [1, 0, 1, 8], // read, 2 × 7 bits
  status: [1, 0, 1, 0x0f], // read, 0 off / 1 on
  beat: [1, 0, 2, 0x1f], // read/write: 0 = 0/4, 1 = 2/4, 2 = 3/4, 3 = 4/4
} as const;

const HEAD = [0xf0, 0x41, 0x10, 0, 0, 0, 0x28];
export const IDENTITY_REQUEST = [0xf0, 0x7e, 0x10, 0x06, 0x01, 0xf7];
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

export type Reply = { kind: 'identity'; roland: boolean } | { kind: 'data'; addr: number[]; data: number[] };

export function parseReply(m: ArrayLike<number>): Reply | null {
  const d = Array.from(m);
  if (d[0] !== 0xf0 || d[d.length - 1] !== 0xf7) return null;
  if (d[1] === 0x7e && d[3] === 0x06 && d[4] === 0x02) return { kind: 'identity', roland: d[5] === 0x41 };
  if (d.length >= 15 && HEAD.every((x, i) => d[i] === x) && d[7] === 0x12 && checksum(d.slice(8, -2)) === d[d.length - 2])
    return { kind: 'data', addr: d.slice(8, 12), data: d.slice(12, -2) };
  return null;
}

/** The byte(s) of `addr` in a data reply (which may be a block starting earlier), or null. */
export function valueAt(r: Reply | null, addr: readonly number[], size = 1): number | null {
  if (r?.kind !== 'data' || r.addr[0] !== addr[0] || r.addr[1] !== addr[1] || r.addr[2] !== addr[2]) return null;
  const i = addr[3] - r.addr[3];
  if (i < 0 || i + size > r.data.length) return null;
  return size === 2 ? r.data[i] * 128 + r.data[i + 1] : r.data[i];
}

export interface SysexPort {
  send(bytes: number[]): void;
  /** Incoming SysEx; returns the unsubscribe function. */
  listen(fn: (bytes: ArrayLike<number>, t: number) => void): () => void;
}

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export class PianoMetronome {
  /** As reported by the piano, or as we last switched it when it does not answer. */
  on = false;
  answers = false;
  roundTrip: number | null = null;
  /** When the piano last reported its metronome going on (performance.now()). */
  onReportedAt: number | null = null;
  private original: { tempo: number | null; beat: number | null } = { tempo: null, beat: null };
  private waiting = new Set<(r: Reply) => void>();
  private off: () => void;

  constructor(private port: SysexPort) {
    this.off = port.listen((bytes, t) => {
      const r = parseReply(bytes);
      if (!r) return;
      this.answers = true;
      const s = valueAt(r, ADDR.status);
      if (s !== null) {
        if (s && this.onReportedAt === null) this.onReportedAt = t;
        this.on = s !== 0;
      }
      for (const w of [...this.waiting]) w(r);
    });
  }

  close() {
    this.off();
  }

  private ask<T>(msg: number[], pick: (r: Reply) => T | null, ms = 700): Promise<T | null> {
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

  read(addr: readonly number[], size = 1) {
    return this.ask(rq1(addr, size), (r) => valueAt(r, addr, size));
  }

  private greeted = false;

  /**
   * Say hello once and remember the piano's tempo and beat; allow remote control every time (the
   * piano forgets it when switched off). True when it answers.
   */
  async connect(): Promise<boolean> {
    if (this.greeted) {
      this.port.send(dt1(ADDR.remote, [1]));
      this.port.send(dt1(ADDR.notify, [0, 1]));
      await sleep(60);
      if (this.answers) await this.read(ADDR.status);
      return this.answers;
    }
    this.greeted = true;
    const t = performance.now();
    if ((await this.ask(IDENTITY_REQUEST, (r) => (r.kind === 'identity' ? true : null), 1200)) !== null) this.roundTrip = performance.now() - t;
    this.port.send(dt1(ADDR.remote, [1]));
    await sleep(60);
    this.port.send(dt1(ADDR.notify, [0, 1]));
    await sleep(60);
    await this.read(ADDR.status);
    if (this.answers) this.original = { tempo: await this.read(ADDR.tempoNow, 2), beat: await this.read(ADDR.beat) };
    return this.answers;
  }

  async setTempo(bpm: number) {
    this.port.send(dt1(ADDR.tempo, two(Math.max(10, Math.min(500, Math.round(bpm))))));
    await sleep(60);
  }

  async setBeat(perBar: 0 | 2 | 3 | 4) {
    this.port.send(dt1(ADDR.beat, [perBar ? perBar - 1 : 0]));
    await sleep(60);
  }

  /** Switch on or off. Returns the time the message was sent, or null when it was already so. */
  switch(on: boolean): number | null {
    if (this.on === on) return null;
    this.port.send(dt1(ADDR.toggle, [0]));
    this.on = on;
    if (on) this.onReportedAt = null;
    return performance.now();
  }

  /** Off, with the piano's own tempo and beat back as they were. */
  async stop() {
    if (this.answers) await this.read(ADDR.status);
    this.switch(false);
    await sleep(60);
    if (this.original.tempo) await this.setTempo(this.original.tempo);
    if (this.original.beat !== null) this.port.send(dt1(ADDR.beat, [this.original.beat]));
  }
}

// ---------------------------------------------------------------- how evenly it starts

export interface StartStats {
  n: number;
  /** Typical delay from the message to the first click (ms, includes the microphone's own delay). */
  delay: number;
  /** Earliest to latest start (ms). */
  range: number;
  verdict: 'good' | 'fair' | 'poor';
}

/** Under 10 ms from first to last cannot be noticed in the scores; over 25 ms shifts them clearly. */
export function startStats(delays: number[]): StartStats | null {
  if (delays.length < 5) return null;
  const range = Math.max(...delays) - Math.min(...delays);
  return { n: delays.length, delay: median(delays), range, verdict: range <= 10 ? 'good' : range <= 25 ? 'fair' : 'poor' };
}
