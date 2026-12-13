// Suggested fingering for one hand: a port of tools/pieces/fingering.py (see there for the model).
// Second-order Viterbi over note groups (single notes / chords) with a hand-span cost model after
// Parncutt et al. (1997), plus hand shifts for leaps. Given fingers are fixed points. The left hand
// is the mirror image.

import { isStruck, type Hand, type NoteEvent } from './types';

type Span = [number, number, number, number, number, number];
const SPANS: Record<string, Span> = {
  '1-2': [-5, -3, 1, 5, 8, 10],
  '1-3': [-4, -2, 3, 7, 10, 12],
  '1-4': [-3, -1, 5, 9, 12, 14],
  '1-5': [-1, 1, 7, 10, 13, 15],
  '2-3': [1, 1, 1, 2, 3, 5],
  '2-4': [1, 1, 3, 4, 5, 7],
  '2-5': [2, 2, 5, 6, 8, 10],
  '3-4': [1, 1, 1, 2, 2, 4],
  '3-5': [1, 1, 3, 4, 5, 7],
  '4-5': [1, 1, 1, 2, 3, 5],
};
const NATURAL: Record<string, number> = { '1-2': 2, '1-3': 4, '1-4': 5, '1-5': 7, '2-3': 2, '2-4': 3, '2-5': 5, '3-4': 1.5, '3-5': 3.5, '4-5': 2 };
const CROSS: Record<number, number> = { 2: 1, 3: 0, 4: 1.5, 5: 6 };
const black = (m: number) => [1, 3, 6, 8, 10].includes(((m % 12) + 12) % 12);

/** Leaps of at least this many semitones (single notes) may be taken by moving the whole hand. */
const LEAP = 5;
/**
 * Chords: cost per semitone of a fingering narrower or wider than relaxed (1-5 or 2-3 on a third);
 * between chords the hand moves as a whole, priced by how far its position travels (at most a hand
 * span counts), plus a finger change on a key that stays.
 */
const CHORD_SQ = 1;
const CHORD_DISP = 0.1;
const DISP_CAP = 7;
const CHORD_SUBST = 1;
/** Where the thumb sits, relative to each finger, in a five-finger position. */
const OFFSET: Record<number, number> = { 1: 0, 2: 2, 3: 4, 4: 5, 5: 7 };

/** Lifting the hand to a new position: a fixed part plus how far the hand travels. */
function shiftCost(fa: number, pa: number, fb: number, pb: number): number {
  let c = 3 + Math.abs(pb - OFFSET[fb] - (pa - OFFSET[fa]));
  // Landing with the finger order against the direction of the leap (4 then 2 going up).
  if (fa !== fb && (fb - fa) * (pb - pa) < 0) c += 4;
  return c;
}

/** One after the other (or together when `relaxed`); from one single note to the next (`melodic`) a leap costs at most a shift. */
function spanCost(fa: number, pa: number, fb: number, pb: number, relaxed = false, melodic = false): number {
  const leap = melodic && Math.abs(pb - pa) >= LEAP;
  if (fa === fb) return pa === pb ? 0 : leap ? shiftCost(fa, pa, fb, pb) : 20;
  const c = stretchCost(fa, pa, fb, pb, relaxed);
  return leap ? Math.min(c, shiftCost(fa, pa, fb, pb)) : c;
}

/** The move is cheapest as a hand shift (a leap beyond a comfortable reach). */
function isShift(fa: number, pa: number, fb: number, pb: number): boolean {
  if (Math.abs(pb - pa) < LEAP) return false;
  return fa === fb || stretchCost(fa, pa, fb, pb, false) >= shiftCost(fa, pa, fb, pb);
}

function stretchCost(fa: number, pa: number, fb: number, pb: number, relaxed: boolean): number {
  if (fa > fb) [fa, pa, fb, pb] = [fb, pb, fa, pa];
  const d = pb - pa;
  const [minPrac, minComf, minRel, maxRel, maxComf, maxPrac] = SPANS[`${fa}-${fb}`];
  let c = 0;
  if (d > maxComf) c += 2 * (d - maxComf);
  if (d < minComf) c += 2 * (minComf - d);
  if (fa === 1 && d < 0 && !relaxed) {
    c += 3 + Math.max(0, -d - 2) + CROSS[fb];
  } else {
    c += (relaxed ? 0.2 : 0.35) * Math.abs(d - NATURAL[`${fa}-${fb}`]);
    if (!relaxed && d > maxRel) c += d - maxRel;
    // Squeezing fingers that should be spread (1-5 or 3-5 on a step, skipping a finger).
    if (!relaxed && d < minRel) c += 2 * (minRel - d);
    // In a chord too: 1-5 on a third is a cramped hand (1-3, 2-4 or 3-5 are the shapes).
    if (relaxed && d < minRel) c += CHORD_SQ * (minRel - d);
    // ... and neighbouring fingers stretched wider than relaxed (2-3 on a third: 1-2-3 on a triad).
    if (relaxed && d > maxRel) c += CHORD_SQ * (d - maxRel);
  }
  if (d > maxPrac) c += 10 + 3 * (d - maxPrac);
  if (d < minPrac) c += 10 + 3 * (minPrac - d);
  return c;
}

function combos(k: number, from = 1): number[][] {
  if (k === 0) return [[]];
  const out: number[][] = [];
  for (let f = from; f <= 5; f++) for (const rest of combos(k - 1, f + 1)) out.push([f, ...rest]);
  return out;
}

export interface FingerGroup {
  pitches: number[]; // ascending, unique
  given: Map<number, number>;
  weight: number; // how much the move from the previous group counts
}

function unitCost(ps: number[], fs: number[], mirror: (p: number) => number): number {
  let c = 0;
  ps.forEach((p, i) => {
    const f = fs[i];
    if (f >= 4 && ps.length === 1) c += 0.5; // weak fingers (in a chord the outer note is the 5th finger's job)
    if (f === 1 && black(p)) c += 3;
    if (f === 5 && black(p) && ps.length === 1) c += 0.5;
  });
  for (let i = 0; i < ps.length - 1; i++) c += spanCost(fs[i], mirror(ps[i]), fs[i + 1], mirror(ps[i + 1]), true);
  return c;
}

function moveCost(pp: number[], pf: number[], p: number[], f: number[], mirror: (x: number) => number, w: number): number {
  let c = 0;
  let sum = 0;
  let n = 0;
  const melodic = pp.length === 1 && p.length === 1;
  pp.forEach((a, i) =>
    p.forEach((b, j) => {
      if (pf[i] !== f[j]) {
        if (melodic) {
          sum += spanCost(pf[i], mirror(a), f[j], mirror(b), false, true);
          n++;
        } else if (a === b) sum += CHORD_SUBST; // a key that stays keeps its finger
      } else if (a !== b) {
        if (melodic) c += Math.abs(b - a) >= LEAP ? shiftCost(pf[i], mirror(a), f[j], mirror(b)) * w : 20 * w + 1;
        // Legato double notes by step: alternate the fingers. (From or to a chord after a leap, a rest
        // or a long chord the hand moves as a whole: the same finger is normal.)
        else if (Math.abs(b - a) < LEAP && w >= 1) c += 20 * w + 1;
      }
    }),
  );
  if (melodic) c += (n ? sum / n : 0) * w;
  else {
    // From or to a chord: the hand moves as a whole; the cost is how far its position (where the thumb
    // would be) travels. The chord's own shape is priced in unitCost.
    const pos = (ps: number[], fs: number[]) => ps.reduce((acc, x, k) => acc + mirror(x) - OFFSET[fs[k]], 0) / ps.length;
    c += (CHORD_DISP * Math.min(Math.abs(pos(p, f) - pos(pp, pf)), DISP_CAP) + sum) * w;
  }
  if (pp.length === 1 && p.length === 1) {
    for (const [fx, px, py] of [[f[0], p[0], pp[0]], [pf[0], pp[0], p[0]]]) if (black(px) && !black(py)) c += fx === 1 ? 2 : fx === 5 ? 1 : 0;
    if (pf[0] === 3 && f[0] === 4) c += 0.2 + (!black(pp[0]) && black(p[0]) ? 0.5 : 0);
    const [fa, fb, pa, pb] = [pf[0], f[0], pp[0], p[0]];
    if ((fa === 1 || fb === 1) && fa !== fb && (fb - fa) * (mirror(pb) - mirror(pa)) < 0) {
      const [thumbKey, otherKey] = fa === 1 ? [pa, pb] : [pb, pa];
      if (black(thumbKey) === black(otherKey)) c += 1;
      else if (black(thumbKey) && mirror(thumbKey) > mirror(otherKey)) c += 3;
    }
  }
  return c;
}

function triCost(ps: number[], fs: number[], mirror: (x: number) => number): number {
  const [p1, p2, p3] = ps.map(mirror);
  const [f1, f2, f3] = fs;
  const between = Math.min(p1, p3) < p2 && p2 < Math.max(p1, p3);
  let size: number;
  let beyond: boolean;
  let natural = 0;
  if (f1 === f3) {
    size = Math.abs(p3 - p1);
    beyond = size > 0;
  } else {
    const [a, pa, b, pb] = f1 < f3 ? [f1, p1, f3, p3] : [f3, p3, f1, p1];
    const d = pb - pa;
    const [minPrac, minComf, , , maxComf, maxPrac] = SPANS[`${a}-${b}`];
    size = d > maxComf ? d - maxComf : d < minComf ? minComf - d : 0;
    beyond = d > maxPrac || d < minPrac;
    if (size === 0) natural = 0.2 * Math.abs(d - NATURAL[`${a}-${b}`]);
  }
  const c = natural + (size > 0 ? size + (f2 === 1 && between && beyond ? 2 : 1) : 0);
  // A leap taken as a hand shift has paid for most of the position change already.
  return isShift(f1, p1, f2, p2) || isShift(f2, p2, f3, p3) ? Math.min(c, 2) : c;
}

/** Finger tuples per group (null for a group that can't be fingered, > 5 notes). */
export function suggestFingers(groups: FingerGroup[], hand: Hand): (number[] | null)[] {
  const mirror = hand === 'R' ? (p: number) => p : (p: number) => -p;
  const result: (number[] | null)[] = groups.map(() => null);
  let i = 0;
  while (i < groups.length) {
    let j = i;
    while (j < groups.length && groups[j].pitches.length <= 5) j++;
    if (j > i) viterbi(groups.slice(i, j), hand, mirror).forEach((s, k) => (result[i + k] = s));
    i = j + 1;
  }
  return result;
}

function viterbi(gs: FingerGroup[], hand: Hand, mirror: (x: number) => number): number[][] {
  const layers = gs.map((g) => {
    let sts = combos(g.pitches.length).map((c) => (hand === 'R' ? c : [...c].reverse()));
    if (g.given.size) {
      const fixed = sts.filter((s) => g.pitches.every((p, k) => (g.given.get(p) ?? s[k]) === s[k]));
      if (fixed.length) sts = fixed;
    }
    return sts;
  });
  const unit = gs.map((g, k) => layers[k].map((s) => unitCost(g.pitches, s, mirror)));
  if (gs.length === 1) return [layers[0][unit[0].indexOf(Math.min(...unit[0]))]];
  const move = (k: number, a: number[], b: number[]) => moveCost(gs[k - 1].pitches, a, gs[k].pitches, b, mirror, gs[k].weight);
  const single = gs.map((g) => g.pitches.length === 1);
  // D[a][b]: best cost with group k-1 in state a and group k in state b.
  let D = layers[0].map((a, ai) => layers[1].map((b, bi) => unit[0][ai] + unit[1][bi] + move(1, a, b)));
  const backs: number[][][] = [];
  for (let k = 2; k < gs.length; k++) {
    const w = Math.min(gs[k - 1].weight, gs[k].weight);
    const tri = single[k - 2] && single[k - 1] && single[k];
    const ps = tri ? [gs[k - 2].pitches[0], gs[k - 1].pitches[0], gs[k].pitches[0]] : [];
    const ND: number[][] = [];
    const bk: number[][] = [];
    layers[k - 1].forEach((b, bi) => {
      ND.push([]);
      bk.push([]);
      layers[k].forEach((c, ci) => {
        const base = move(k, b, c) + unit[k][ci];
        let best = Infinity;
        let arg = 0;
        layers[k - 2].forEach((a, ai) => {
          const t = D[ai][bi] + (tri ? w * triCost(ps, [a[0], b[0], c[0]], mirror) : 0);
          if (t < best) {
            best = t;
            arg = ai;
          }
        });
        ND[bi][ci] = best + base;
        bk[bi][ci] = arg;
      });
    });
    D = ND;
    backs[k] = bk;
  }
  let bestV = Infinity;
  let a = 0;
  let b = 0;
  D.forEach((row, ai) => row.forEach((v, bi) => v < bestV && ((bestV = v), (a = ai), (b = bi))));
  const idx = [a, b];
  for (let k = gs.length - 1; k >= 2; k--) idx.unshift(backs[k][idx[0]][idx[1]]);
  return idx.map((s, k) => layers[k][s]);
}

/** Fill in fingers for notes that have none (fingers already written stay, as fixed points). */
export function addFingering(events: NoteEvent[]): NoteEvent[] {
  const out = events.map((e) => ({ ...e }));
  for (const hand of ['R', 'L'] as Hand[]) {
    const struck = out.filter((e) => e.hand === hand && isStruck(e));
    if (!struck.length || struck.every((e) => e.finger)) continue;
    const byBeat = new Map<number, NoteEvent[]>();
    for (const e of struck) {
      const k = Math.round(e.beat * 1e4);
      byBeat.set(k, [...(byBeat.get(k) ?? []), e]);
    }
    const onsets = [...byBeat.keys()].sort((x, y) => x - y);
    const ends = onsets.map((k) => Math.max(...byBeat.get(k)!.map((e) => e.beat + e.dur)));
    const groups: FingerGroup[] = onsets.map((k, i) => {
      const es = byBeat.get(k)!;
      const on = k / 1e4;
      let weight = 1;
      if (i > 0) {
        const gap = on - ends[i - 1];
        const ioi = on - onsets[i - 1] / 1e4;
        weight = gap > 0.12 ? 0.35 : ioi >= 2 ? 0.6 : 1;
      }
      return {
        pitches: [...new Set(es.map((e) => e.midi))].sort((x, y) => x - y),
        given: new Map(es.filter((e) => e.finger).map((e) => [e.midi, e.finger!])),
        weight,
      };
    });
    suggestFingers(groups, hand).forEach((fs, i) => {
      if (!fs) return;
      const g = groups[i];
      const used = new Set(g.given.values());
      for (const e of byBeat.get(onsets[i])!) {
        if (e.finger) continue;
        const f = fs[g.pitches.indexOf(e.midi)];
        if (!used.has(f)) e.finger = f;
      }
    });
  }
  return out;
}

/**
 * Only the fingers a reader needs: the first note of each hand and every change of hand position
 * (where the thumb would be, worked out from the finger on the note: a 3 on E means thumb on C in
 * the RH). Everything in between follows from the position.
 */
export function sparseFingering(events: NoteEvent[], keepEditor = false): NoteEvent[] {
  const out = events.map((e) => ({ ...e }));
  // Fingers printed by an editor (pieces: not marked as suggested) always stay.
  const keep = new Set(keepEditor ? out.filter((e) => e.finger && !e.fingerSuggested) : []);
  for (const hand of ['R', 'L'] as Hand[]) {
    const struck = out.filter((e) => e.hand === hand && isStruck(e) && e.finger).sort((a, b) => a.beat - b.beat || a.midi - b.midi);
    let anchor: number | null = null;
    let lastBeat = -1;
    let keepBeat = -1;
    for (const e of struck) {
      const step = e.pitch.octave * 7 + e.pitch.letter;
      const thumb = hand === 'R' ? step - (e.finger! - 1) : step + (e.finger! - 1);
      const sameChord = Math.abs(e.beat - lastBeat) < 1e-6;
      if (sameChord) {
        // A chord keeps all its numbers when it marks a position change.
        if (Math.abs(e.beat - keepBeat) >= 1e-6 && !keep.has(e)) e.finger = undefined;
        continue;
      }
      lastBeat = e.beat;
      if (anchor === null || thumb !== anchor) {
        anchor = thumb;
        keepBeat = e.beat;
      } else if (!keep.has(e)) e.finger = undefined;
    }
  }
  return out;
}
