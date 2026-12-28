// Timing as the player experiences it: not note by note, but "I am behind the beat here". Notes in a
// row that are off in the same direction become one stretch; only a note that is seriously off by
// itself is worth its own marker. Used live (after every note) and for the result.

import type { Hand } from './types';
import type { Strength } from './hints';

/** All notes one hand strikes together. `x` = how far off in units of the tolerance, + = late. */
export interface Onset {
  beat: number;
  x: number;
}

export interface TimingMark {
  dir: 'early' | 'late';
  strength: Strength;
  /** First and last beat; the same for a single note. */
  from: number;
  to: number;
  single: boolean;
  /** Which hand; 'both' when they are off together. */
  hand: Hand | 'both';
}

/** Off by this many tolerances: 1 slightly, 2 clearly, 3 far (as for single notes in live.ts). */
const grade = (x: number): Strength => (x > 2.5 ? 3 : x > 1.6 ? 2 : 1);
/** Leaning to one side enough to belong to a stretch (a note can still be fine by itself). */
const LEAN = 0.5;
/** A stretch: at least this many onsets, over at least this many beats. */
const MIN_NOTES = 3;
const MIN_BEATS = 0.7;
/** Notes that are each still fine, but all on the same side, count when there are this many. */
const MANY = 6;
const MANY_LEAN = 0.7;
/** … and the lean is more than measuring noise (ms). */
const NOISE_MS = 15;
/** Seriously off, and clearly more than the stretch around it. */
const SERIOUS = 2.5;
const OUTLIER = 1.2;
/** A longer silence ends a stretch. */
const MAX_GAP = 4;

const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

/** Stretches and serious single notes of one hand; `tol` = the tolerance in ms. */
export function handMarks(onsets: Onset[], tol: number, hand: Hand): TimingMark[] {
  const list = [...onsets].sort((a, b) => a.beat - b.beat);
  const out: TimingMark[] = [];
  const inStretch = new Map<number, number>(); // beat → how far off the stretch is
  let run: { dir: number; notes: Onset[]; formed: boolean; skipped: boolean } | null = null;
  const close = () => {
    if (run?.formed) {
      const mid = median(run.notes.map((o) => Math.abs(o.x)));
      const from = run.notes[0].beat;
      const to = run.notes[run.notes.length - 1].beat;
      for (const o of run.notes) inStretch.set(o.beat, mid * run.dir);
      out.push({ dir: run.dir < 0 ? 'early' : 'late', strength: grade(mid), from, to, single: false, hand });
    }
    run = null;
  };
  for (const o of list) {
    const dir = Math.abs(o.x) >= LEAN ? Math.sign(o.x) : 0;
    if (run && o.beat - run.notes[run.notes.length - 1].beat > MAX_GAP) close();
    if (run && dir === run.dir) {
      run.notes.push(o);
      run.skipped = false;
    } else if (run && dir === 0 && !run.skipped) {
      // One note in time does not end it; two do, or one off the other way.
      run.skipped = true;
      continue;
    } else {
      close();
      if (dir) run = { dir, notes: [o], formed: false, skipped: false };
    }
    if (run && !run.formed) {
      const n = run.notes.length;
      const mid = median(run.notes.map((q) => Math.abs(q.x)));
      const beats = o.beat - run.notes[0].beat;
      run.formed = beats >= MIN_BEATS && ((n >= MIN_NOTES && mid >= 1) || (n >= MANY && mid >= MANY_LEAN && mid * tol >= NOISE_MS));
    }
  }
  close();
  for (const o of list) {
    if (Math.abs(o.x) <= SERIOUS) continue;
    const around = inStretch.get(o.beat);
    if (around !== undefined && Math.abs(o.x - around) < OUTLIER) continue;
    out.push({ dir: o.x < 0 ? 'early' : 'late', strength: 3, from: o.beat, to: o.beat, single: true, hand });
  }
  return out;
}

/** Both hands; what they do together is one mark. */
export function timingMarks(hands: Record<Hand, Onset[]>, tol: number): TimingMark[] {
  const R = handMarks(hands.R, tol, 'R');
  const L = handMarks(hands.L, tol, 'L');
  const out: TimingMark[] = [];
  for (const r of R) {
    let m = r;
    for (let i = L.length - 1; i >= 0; i--) {
      const l = L[i];
      if (l.dir !== m.dir || l.single !== m.single) continue;
      const shared = Math.min(m.to, l.to) - Math.max(m.from, l.from);
      const shorter = Math.min(m.to - m.from, l.to - l.from);
      if (m.single ? Math.abs(shared) > 1e-6 : shared < 0.5 * shorter) continue;
      m = { ...m, from: Math.min(m.from, l.from), to: Math.max(m.to, l.to), strength: Math.max(m.strength, l.strength) as Strength, hand: 'both' };
      L.splice(i, 1);
    }
    out.push(m);
  }
  return [...out, ...L].sort((a, b) => a.from - b.from);
}

/** Collects the notes of one pass, as they come in or from a score. */
export class TimingPass {
  private hits: Record<Hand, Map<string, { beat: number; xs: number[] }>> = { R: new Map(), L: new Map() };

  constructor(readonly tol: number) {}

  add(hand: Hand, beat: number, errMs: number) {
    const k = beat.toFixed(3);
    const h = this.hits[hand].get(k) ?? { beat, xs: [] };
    h.xs.push(errMs / this.tol);
    this.hits[hand].set(k, h);
  }

  marks(): TimingMark[] {
    const of = (h: Hand) => [...this.hits[h].values()].map((o) => ({ beat: o.beat, x: o.xs.reduce((a, b) => a + b, 0) / o.xs.length }));
    return timingMarks({ R: of('R'), L: of('L') }, this.tol);
  }
}
