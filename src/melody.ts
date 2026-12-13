// Motif-based melodies: a one-bar motif, repeated in sequence (transposed so it fits the next chord),
// a contrasting bar, and a cadence onto the goal. Used by coordination (right-hand tune) and
// sight-reading. Positions are diatonic steps (any origin); the caller maps them to pitches.
import { weighted, type Rng } from './rng';

export interface MelodyNote {
  off: number;
  dur: number;
}

export interface MelodyOpts {
  rng: Rng;
  rhythm: MelodyNote[];
  bpb: number;
  lo: number;
  hi: number;
  start: number;
  goal: number;
  /** The goal is the last rhythm note (true) or a note added after the rhythm (false). */
  goalInRhythm: boolean;
  /** Largest step between neighbours, and the weights of the step sizes. */
  maxStep: number;
  steps: { item: number; w: number }[];
  /** Chord tone of the bar's harmony (wanted on strong beats). */
  chordTone: (x: number, bar: number) => boolean;
  /** A forbidden melodic interval (e.g. the tritone). */
  bad: (a: number, b: number) => boolean;
  /** Strong beat: the first of each half bar (4/4), the downbeat (3/4). */
  strong?: (off: number) => boolean;
}

type Role = 'motif' | 'sequence' | 'contrast' | 'walk' | 'cadence';

/** Bar roles: 4-bar phrases of motif, sequence, contrast and cadence. */
export function roles(n: number): Role[] {
  if (n <= 1) return ['cadence'];
  if (n === 2) return ['motif', 'cadence'];
  if (n === 3) return ['motif', 'sequence', 'cadence'];
  const out: Role[] = [];
  for (let b = 0; b < n; b++) {
    const k = b % 4;
    out.push(b === n - 1 ? 'cadence' : k === 0 ? 'motif' : k === 1 ? 'sequence' : k === 2 ? 'contrast' : 'walk');
  }
  return out;
}

export function motifMelody(o: MelodyOpts): number[] {
  const { rng, rhythm, bpb } = o;
  const EPS = 1e-6;
  const strongAt = o.strong ?? ((off: number) => Math.abs(off - Math.round(off)) < EPS && Math.round(off) % (bpb === 3 ? 3 : 2) === 0);
  const barOf = (off: number) => Math.floor(off / bpb + EPS);
  const nBars = rhythm.length ? barOf(rhythm[rhythm.length - 1].off) + 1 : 0;
  const role = roles(nBars);
  const byBar: number[][] = Array.from({ length: nBars }, () => []);
  rhythm.forEach((n, i) => byBar[barOf(n.off)].push(i));
  const sameRhythm = (a: number, b: number) =>
    byBar[a].length === byBar[b].length && byBar[a].every((i, k) => Math.abs(rhythm[i].off - a * bpb - (rhythm[byBar[b][k]].off - b * bpb)) < EPS);
  const out: number[] = new Array(rhythm.length);
  const lastIdx = rhythm.length - 1;
  let dir = rng() < 0.5 ? 1 : -1;
  const stepW = (s: number) => o.steps.find((x) => x.item === s)?.w ?? 0;

  /** Notes still to come after index i before the goal is reached. */
  const remaining = (i: number) => (o.goalInRhythm ? lastIdx - i : lastIdx - i + 1);
  const thrice = (i: number, x: number) => i >= 2 && out[i - 1] === x && out[i - 2] === x;

  /** One note by weighted choice: steps in the current direction, chord tones on strong beats. */
  const walk = (i: number, prefer?: number) => {
    const cur = out[i - 1];
    const bar = barOf(rhythm[i].off);
    const strong = strongAt(rhythm[i].off);
    const cands: { item: number; w: number }[] = [];
    for (let x = Math.max(o.lo, cur - o.maxStep); x <= Math.min(o.hi, cur + o.maxStep); x++) {
      const size = Math.abs(x - cur);
      let w = stepW(size);
      if (!w || o.bad(cur, x) || thrice(i, x)) continue;
      // Keep the goal reachable.
      if (Math.abs(o.goal - x) > remaining(i) * o.maxStep) continue;
      const d = Math.sign(x - cur);
      if (d === (prefer ?? dir)) w *= 1.8;
      if (strong) w *= o.chordTone(x, bar) ? 3 : 0.3;
      // Near the end, head for the goal.
      if (remaining(i) <= 2) w *= Math.abs(o.goal - x) <= o.maxStep * remaining(i) - 1 ? 1.5 : 0.5;
      cands.push({ item: x, w });
    }
    if (!cands.length) {
      const toward = cur + Math.sign(o.goal - cur) * Math.min(o.maxStep, Math.abs(o.goal - cur));
      return Math.max(o.lo, Math.min(o.hi, toward));
    }
    return weighted(rng, cands);
  };

  /** Copy of bar `src` moved by `t` steps into bar `b`, if it fits (range, join, intervals). */
  const fits = (b: number, src: number, t: number) => {
    const idx = byBar[b];
    const ys = byBar[src].map((i) => out[i] + t);
    const prev = idx[0] > 0 ? out[idx[0] - 1] : undefined;
    if (ys.some((y) => y < o.lo || y > o.hi)) return null;
    for (let k = 0; k < ys.length; k++) {
      const a = k === 0 ? prev : ys[k - 1];
      if (a !== undefined && (Math.abs(ys[k] - a) > o.maxStep || o.bad(a, ys[k]))) return null;
      if (Math.abs(o.goal - ys[k]) > remaining(idx[k]) * o.maxStep) return null;
    }
    let score = 0;
    idx.forEach((i, k) => {
      if (strongAt(rhythm[i].off)) score += o.chordTone(ys[k], b) ? 2 : -1;
    });
    return { ys, score };
  };

  for (let b = 0; b < nBars; b++) {
    const idx = byBar[b];
    let r = role[b];
    // A sequence or a returning motif needs the motif's rhythm.
    const motifBar = Math.floor(b / 4) * 4;
    if ((r === 'sequence' || (r === 'motif' && b > 0)) && !sameRhythm(b, r === 'motif' ? 0 : motifBar)) r = 'walk';
    if (r === 'sequence' || (r === 'motif' && b > 0)) {
      const src = r === 'motif' ? 0 : motifBar;
      const shifts = r === 'motif' ? [0, 1, -1, 2, -2] : [1, -1, 2, -2, 3, -3, 0];
      let best: { ys: number[]; score: number } | null = null;
      for (const t of shifts) {
        const f = fits(b, src, t);
        if (!f) continue;
        const s = f.score - 0.3 * Math.abs(t) - (r === 'sequence' && t === 0 ? 1.5 : 0) + rng() * 0.8;
        if (!best || s > best.score) best = { ys: f.ys, score: s };
      }
      if (best) {
        idx.forEach((i, k) => (out[i] = best!.ys[k]));
        const last = out[idx[idx.length - 1]];
        const prev = idx.length > 1 ? out[idx[idx.length - 2]] : last;
        if (last !== prev) dir = Math.sign(last - prev);
        continue;
      }
      r = 'walk';
    }
    // Contrast: the opposite general direction to the motif.
    const motifNet = byBar[0].length > 1 ? Math.sign(out[byBar[0][byBar[0].length - 1]] - out[byBar[0][0]]) : 0;
    idx.forEach((i) => {
      let x: number;
      if (i === 0) x = o.start;
      else if (i === lastIdx && o.goalInRhythm) x = o.goal;
      else x = walk(i, r === 'contrast' && motifNet ? -motifNet : undefined);
      if (i > 0 && x !== out[i - 1]) dir = Math.sign(x - out[i - 1]);
      if (i > 0 && rng() < 0.2) dir = -dir;
      out[i] = x;
    });
  }
  return out;
}
