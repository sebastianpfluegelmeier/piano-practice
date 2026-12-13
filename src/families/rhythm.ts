import { type Rng, pick, weighted } from '../rng';
import { keyDifficulty, keyLabel, makeKey, pitch, scaleDegree, addInterval, midiOf, pcOf, type Key, type Pitch } from '../theory';
import { type Family, Seq, sampleKey } from './common';

/** A rhythm cell spans `span` beats; notes are [offset, duration] pairs; rest = no note. */
interface Cell {
  span: number;
  notes: { off: number; dur: number }[];
  tuplet?: number; // notes form one tuplet of this size over the span
  tier: number;
}

const C = (tier: number, span: number, notes: [number, number][], tuplet?: number): Cell => ({
  tier,
  span,
  notes: notes.map(([off, dur]) => ({ off, dur })),
  tuplet,
});

export const CELLS: Cell[] = [
  C(0, 1, [[0, 1]]),
  C(0, 2, [[0, 2]]),
  C(0, 1, []), // quarter rest
  C(1, 1, [[0, 0.5], [0.5, 0.5]]),
  C(1, 1, [[0.5, 0.5]]), // offbeat
  C(1, 2, [[0, 1.5], [1.5, 0.5]]),
  C(2, 2, [[0, 0.5], [0.5, 1], [1.5, 0.5]]), // syncopation
  C(2, 1, [[0, 0.25], [0.25, 0.25], [0.5, 0.25], [0.75, 0.25]]),
  C(2, 1, [[0, 0.5], [0.5, 0.25], [0.75, 0.25]]),
  C(2, 1, [[0, 0.25], [0.25, 0.25], [0.5, 0.5]]),
  C(3, 1, [[0, 0.75], [0.75, 0.25]]),
  C(3, 1, [[0, 0.25], [0.25, 0.75]]),
  C(3, 1, [[0, 0.25], [0.25, 0.5], [0.75, 0.25]]),
  C(3, 1, [[0, 1 / 3], [1 / 3, 1 / 3], [2 / 3, 1 / 3]], 3),
  C(3, 1, [[0.25, 0.25], [0.5, 0.25], [0.75, 0.25]]),
  C(4, 2, [[0, 2 / 3], [2 / 3, 2 / 3], [4 / 3, 2 / 3]], 3),
  C(4, 1, [[0.25, 0.5], [0.75, 0.25]]),
  C(4, 2, [[0, 0.75], [0.75, 0.75], [1.5, 0.5]]), // 3+3+2
  C(4, 1, [[0, 1 / 6], [1 / 6, 1 / 6], [2 / 6, 1 / 6], [3 / 6, 1 / 6], [4 / 6, 1 / 6], [5 / 6, 1 / 6]], 6),
];

/** Fill `bars` bars of `bpb` beats with cells up to `tier`, favouring cells of that tier. */
/** Whole-note cell, only for beginner (basic) exercises. */
const WHOLE: Cell = C(0, 4, [[0, 4]]);

export function rhythmLine(rng: Rng, tier: number, bars: number, bpb: number, basic = false): { off: number; dur: number; tuplet?: { n: number; span: number; group: number } }[] {
  const out: { off: number; dur: number; tuplet?: { n: number; span: number; group: number } }[] = [];
  let group = 0;
  const pool = basic ? [...CELLS, WHOLE] : CELLS;
  for (let b = 0; b < bars; b++) {
    // Rests are part of the rhythm, but waiting is not practice: at most one beat of silence per
    // bar, and the bar never starts with a full beat of rest (so gaps stay under two beats).
    let bar: { cell: Cell; t: number }[] = [];
    for (let attempt = 0; attempt < 30; attempt++) {
      bar = [];
      let t = 0;
      let silence = 0;
      while (t < bpb) {
        const room = bpb - t;
        const opts = pool.filter(
          (c) =>
            c.tier <= tier &&
            c.span <= room &&
            (c.span === 1 || t % 2 === 0) &&
            !(t === 0 && c.notes.length === 0) &&
            silence + c.span - c.notes.reduce((a, n) => a + n.dur, 0) <= 1 + 1e-9,
        );
        const cell = weighted(rng, opts.map((c) => ({ item: c, w: c.tier === tier ? 3 : 1 })));
        silence += cell.span - cell.notes.reduce((a, n) => a + n.dur, 0);
        bar.push({ cell, t });
        t += cell.span;
      }
      if (silence <= 1 + 1e-9) break;
    }
    for (const { cell, t } of bar) {
      group++;
      for (const n of cell.notes) {
        out.push({ off: b * bpb + t + n.off, dur: n.dur, tuplet: cell.tuplet ? { n: cell.tuplet, span: cell.span, group } : undefined });
      }
    }
  }
  // Make sure the line starts and ends with something to play.
  if (!out.length) out.push({ off: 0, dur: 1 });
  return out;
}

/**
 * Phrase-shaped rhythm: bars follow an A A B A form (A A B for three bars), so the line
 * repeats like a real tune instead of changing every bar.
 */
export function rhythmForm(rng: Rng, tier: number, bars: number, bpb: number, basic = false): ReturnType<typeof rhythmLine> {
  const a = rhythmLine(rng, tier, 1, bpb, basic);
  const b = rhythmLine(rng, tier, 1, bpb, basic);
  const form = bars === 4 ? [a, a, b, a] : bars === 3 ? [a, a, b] : Array.from({ length: bars }, (_, i) => (i % 4 === 2 ? b : a));
  return form.flatMap((bar, i) =>
    bar.map((n) => ({ ...n, off: n.off + i * bpb, tuplet: n.tuplet ? { ...n.tuplet, group: n.tuplet.group + 1000 * i } : undefined })),
  );
}

/** Chord tones (as degrees 0–4 of a five-finger position) for I, IV and V. */
const FIVE_FINGER_TONES: Record<number, number[]> = { 0: [0, 2, 4], 3: [0, 3], 4: [1, 4] };
/** Simple harmonic plans for four bars (chord roots as scale degrees: I = 0, IV = 3, V = 4). */
const PLANS = [
  [0, 0, 4, 0],
  [0, 3, 4, 0],
  [0, 4, 4, 0],
  [0, 3, 0, 0],
  [0, 4, 0, 0],
];

const TIER_DENSITY = [1, 2, 4, 4, 6];

/**
 * A simple tune inside a five-finger position (scale degrees 0–4): mostly steps,
 * the odd skip of a third, never the same note three times, ending on the tonic.
 */
export function fiveFingerMelody(rng: Rng, count: number): number[] {
  const out: number[] = [];
  let cur = weighted(rng, [{ item: 0, w: 3 }, { item: 2, w: 1.5 }, { item: 4, w: 1 }]);
  for (let i = 0; i < count; i++) {
    if (i > 0) {
      let next = cur;
      for (let tries = 0; tries < 8; tries++) {
        const step = weighted(rng, [{ item: -1, w: 3 }, { item: 1, w: 3 }, { item: -2, w: 1 }, { item: 2, w: 1 }, { item: 0, w: 0.8 }]);
        next = Math.min(4, Math.max(0, cur + step));
        const triple = i >= 2 && out[i - 1] === next && out[i - 2] === next;
        if (!triple) break;
      }
      cur = next;
    }
    out.push(cur);
  }
  if (count > 1) out[count - 1] = 0;
  return out;
}

// ---------------------------------------------------------------- Rhythm reading

interface RhythmP {
  tier: 0 | 1 | 2 | 3 | 4;
  lhPulse: boolean;
  poly: 'none' | '3:2' | '4:3';
  seed: number;
  key?: Key;
  melody?: boolean; // five-finger tune instead of a single key
  basic?: boolean; // beginner: whole, half and quarter notes only
}

export const rhythm: Family<RhythmP> = {
  id: 'rhythm',
  name: 'Rhythm',
  category: 'Rhythm',
  blurb: 'Read and play rhythms as simple five-finger tunes, against a steady left hand or as polyrhythms.',
  sample(ctx) {
    const { rng } = ctx;
    const poly = weighted(rng, [{ item: 'none' as const, w: 5 }, { item: '3:2' as const, w: 1 }, { item: '4:3' as const, w: 0.7 }]);
    return {
      tier: pick(rng, [0, 1, 2, 3, 4] as const),
      lhPulse: poly !== 'none' || rng() < 0.5,
      poly,
      seed: Math.floor(rng() * 1e9),
      key: sampleKey(ctx),
      melody: poly === 'none' && rng() < 0.8,
    };
  },
  structural: (p) =>
    p.poly === '3:2'
      ? 2.2
      : p.poly === '4:3'
        ? 3.2
        : 0.5 + p.tier * 0.7 + (p.lhPulse ? 0.6 : 0) + (p.melody ? 0.3 + (p.key ? keyDifficulty(p.key) * 0.4 : 0) : 0),
  density: (p) => (p.poly === '3:2' ? 3 : p.poly === '4:3' ? 4 : TIER_DENSITY[p.tier]),
  tempo: { ref: 3, slope: 1.4, min: 50, max: 180 },
  maxReps: 2,
  build(p) {
    let s = p.seed >>> 0;
    const rng = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
    const seq = new Seq();
    const rhP = pitch('G', 4);
    const lhP = pitch('C', 3);
    const bars = 4;
    const key = p.melody && p.key ? p.key : makeKey('C', 'major');
    const deg = (d: number, o: number) => scaleDegree(key.tonic, 'major', d, o);
    // LH five-finger position inside the bass staff: from G upwards it starts an octave lower.
    const lhOct = pcOf(key.tonic) >= 7 ? 2 : 3;
    if (p.poly !== 'none') {
      const [r, l] = p.poly === '3:2' ? [3, 2] : [4, 3];
      for (let beat = 0; beat < bars * 4; beat++) {
        const tR = r === 3 ? seq.newTuplet(3, 1) : undefined;
        const tL = l === 3 ? seq.newTuplet(3, 1) : undefined;
        for (let i = 0; i < r; i++) seq.add('R', rhP, beat + i / r, 1 / r, { tuplet: tR });
        for (let i = 0; i < l; i++) seq.add('L', lhP, beat + i / l, 1 / l, { tuplet: tL });
      }
    } else {
      const line = rhythmForm(rng, p.tier, bars, 4, !!p.basic);
      // Harmony: a four-bar I–IV–V–I style plan. The right-hand note stays the same for a whole
      // bar (or half bar) and is always a tone of the current chord, so it sounds like a tune.
      const plan = PLANS[Math.floor(rng() * PLANS.length)];
      const segLen = p.tier <= 1 || rng() < 0.5 ? 4 : 2;
      const segs = (bars * 4) / segLen;
      const segDeg: number[] = [];
      for (let k = 0; k < segs; k++) {
        const tones = FIVE_FINGER_TONES[plan[Math.floor((k * segLen) / 4)]];
        if (k === segs - 1) segDeg.push(0);
        else if (k === 0) segDeg.push(tones[Math.floor(rng() * tones.length)]);
        else {
          const prev = segDeg[k - 1];
          // Nearest chord tone, sometimes the other one (never a jump bigger than a fourth).
          const sorted = [...tones].filter((t) => Math.abs(t - prev) <= 3).sort((x, y) => Math.abs(x - prev) - Math.abs(y - prev));
          const choice = sorted.length > 1 && rng() < 0.35 ? sorted[1] : sorted[0] ?? tones[0];
          segDeg.push(choice);
        }
      }
      const tups = new Map<number, { id: number; n: number; span: number }>();
      line.forEach((n) => {
        let tuplet;
        if (n.tuplet) {
          if (!tups.has(n.tuplet.group)) tups.set(n.tuplet.group, seq.newTuplet(n.tuplet.n, n.tuplet.span));
          tuplet = tups.get(n.tuplet.group);
        }
        const d = segDeg[Math.min(segs - 1, Math.floor(n.off / segLen + 1e-6))];
        if (p.melody) seq.add('R', deg(d, 4), n.off, n.dur, { tuplet, finger: d + 1 });
        else seq.add('R', rhP, n.off, n.dur, { tuplet });
      });
      if (p.lhPulse) {
        // LH: steady quarters on the root of each bar's chord (five-finger position: 5 = tonic, 2 = IV, 1 = V).
        for (let b = 0; b < bars * 4; b++) {
          const root = plan[Math.floor(b / 4)];
          if (p.melody) seq.add('L', deg(root, lhOct), b, 1, { finger: 5 - root });
          else seq.add('L', lhP, b, 1);
        }
      }
    }
    return {
      title: p.poly !== 'none' ? `Polyrhythm ${p.poly}` : `Rhythm · tier ${p.tier + 1}`,
      subtitle:
        p.poly !== 'none'
          ? `RH ${p.poly.split(':')[0]} against LH ${p.poly.split(':')[1]}`
          : `${p.melody ? `${keyLabel(key)} five-finger tune` : 'Right hand, one key'}${p.lhPulse ? ' over a steady LH' : ''}`,
      instructions:
        p.poly !== 'none'
          ? 'Both hands meet on every beat; in between, each hand keeps its own even grid. Count the beats, not the notes.'
          : p.melody
            ? 'Hand in five-finger position: one finger per key, the hand does not move. The note stays the same for a bar or half bar; read the rhythm, then the note changes.'
            : 'Play the rhythm on the written key. Rests are part of the rhythm: release on time.',
      params: { tier: p.tier, lhPulse: p.lhPulse, poly: p.poly, seed: p.seed, melody: !!p.melody, basic: !!p.basic },
      key,
      beatsPerBar: 4,
      totalBeats: bars * 4,
      events: seq.events,
      dynamics: 'even',
    };
  },
};

// ---------------------------------------------------------------- Coordination

type LhPattern = 'block' | 'rootFifth' | 'alberti' | 'broken' | 'stride' | 'waltz';
interface CoordP { key: Key; lh: LhPattern; rhTier: 0 | 1 | 2 | 3; contrast: boolean; seed: number; basic?: boolean }

const LH_D: Record<LhPattern, number> = { block: 0, rootFifth: 0.2, alberti: 0.6, broken: 0.6, stride: 1.2, waltz: 0.3 };
const LH_DENS: Record<LhPattern, number> = { block: 1, rootFifth: 1.5, alberti: 2, broken: 2, stride: 2.5, waltz: 1.5 };

export const coordination: Family<CoordP> = {
  id: 'coordination',
  name: 'Coordination',
  category: 'Coordination',
  blurb: 'Independent hands: an accompaniment pattern in the left hand under a melody in the right.',
  sample(ctx) {
    const { rng } = ctx;
    return {
      key: sampleKey(ctx),
      lh: pick(rng, ['block', 'rootFifth', 'alberti', 'broken', 'stride', 'waltz'] as const),
      rhTier: pick(rng, [0, 1, 2, 3] as const),
      contrast: rng() < 0.3,
      seed: Math.floor(rng() * 1e9),
    };
  },
  structural: (p) => 1.0 + LH_D[p.lh] + p.rhTier * 0.5 + (p.contrast ? 0.5 : 0) + keyDifficulty(p.key) * 0.5,
  density: (p) => Math.max(LH_DENS[p.lh], TIER_DENSITY[p.rhTier]),
  tempo: { ref: 2.5, slope: 1.4, min: 50, max: 180 },
  maxReps: 2,
  build(p) {
    let s = p.seed >>> 0;
    const rng = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
    const seq = new Seq();
    const bpb = p.lh === 'waltz' ? 3 : 4;
    const bars = 4;
    const coin = rng();
    // Four bars that end on the tonic (I–IV–V–I, I–vi–V–I or I–ii–V–I). Beginners: I–IV–V–I only, so
    // the left hand stays between C3 and D4.
    const prog = p.basic || coin < 0.5 ? [0, 3, 4, 0] : coin < 0.75 ? [0, 5, 4, 0] : [0, 1, 4, 0];
    const scaleP = (d: number, o: number): Pitch => scaleDegree(p.key.tonic, 'major', d, o);
    const triad = (d: number, o: number) => [scaleP(d, o), scaleP(d + 2, o), scaleP(d + 4, o)];
    const lhArt = p.contrast ? ('legato' as const) : undefined;
    // Chord shapes (block chords, and the chords of waltz and stride): beginners play root position;
    // otherwise each chord takes the inversion nearest to the one before (I – IV6/4 – V6 – I), so the hand
    // stays in one place, as accompaniments are played.
    let prevShape: Pitch[] | null = null;
    const shape = (d: number, lo: number, rootPos = false): Pitch[] => {
      const root = triad(d, lo);
      // Beginners, the first chord and the final one: root position.
      if (p.basic || !prevShape || rootPos) return (prevShape = root);
      const prev = prevShape.map(midiOf);
      let best = root;
      let bestCost = Infinity;
      // Chord tones as scale degrees from the root, over two octaves: an inversion is three in a row.
      const tones = [d, d + 2, d + 4, d + 7, d + 9];
      for (let inv = 0; inv < 3; inv++) {
        for (const o of [lo - 1, lo, lo + 1]) {
          const ps = [scaleP(tones[inv], o), scaleP(tones[inv + 1], o), scaleP(tones[inv + 2], o)];
          const ms = ps.map(midiOf);
          if (ms[0] < 45 || ms[2] > 62) continue; // A2 … D4
          const cost = ms.reduce((a, m, i) => a + Math.abs(m - prev[i]), 0);
          if (cost < bestCost) {
            bestCost = cost;
            best = ps;
          }
        }
      }
      return (prevShape = best);
    };
    prog.forEach((d, bar) => {
      const b0 = bar * bpb;
      // Keep the accompaniment low: roots above G3 move down an octave.
      const lo = midiOf(scaleP(d, 3)) > 55 ? 2 : 3;
      const [r, t, f] = triad(d, lo);
      // Single notes get the pattern's finger; close triads the standard left-hand fingering (5-3-1,
      // second inversion 5-2-1), open chords 5-2-1 / 5-1.
      const add = (ps: Pitch[], off: number, dur: number, finger?: number) => {
        if (ps.length === 1) return seq.chord('L', ps, b0 + off, dur, { art: lhArt, finger });
        const sorted = [...ps].sort((x, y) => midiOf(x) - midiOf(y));
        const ms = sorted.map(midiOf);
        const fs = ps.length === 2 ? [5, 1] : ms[2] - ms[0] > 9 ? [5, 2, 1] : ms[1] - ms[0] >= 5 ? [5, 2, 1] : [5, 3, 1];
        sorted.forEach((x, i) => seq.add('L', x, b0 + off, dur, { art: lhArt, finger: fs[i] }));
      };
      // The last bar closes: a held tonic chord (open fifth for root–fifth, open octave for broken octaves).
      if (bar === prog.length - 1 && (p.lh === 'rootFifth' || p.lh === 'alberti' || p.lh === 'broken')) {
        if (p.lh === 'rootFifth') add([r, f], 0, bpb);
        else if (p.lh === 'broken') add([r, f, addInterval(r, 'P8')], 0, bpb);
        else add([r, t, f], 0, bpb);
        return;
      }
      switch (p.lh) {
        case 'block': add(shape(d, lo, bar === prog.length - 1), 0, bpb); break;
        case 'rootFifth': [r, f, r, f].forEach((x, i) => add([x], i, 1, i % 2 ? 1 : 5)); break;
        case 'alberti': {
          // Alberti on the voice-led chord shape (lowest, top, middle, top), as in a sonatina.
          const [x, y, z] = shape(d, lo);
          [x, z, y, z, x, z, y, z].forEach((n, i) => add([n], i * 0.5, 0.5, [5, 1, 3, 1][i % 4]));
          break;
        }
        case 'broken': [r, f, addInterval(r, 'P8'), f, r, f, addInterval(r, 'P8'), f].forEach((x, i) => add([x], i * 0.5, 0.5, [5, 2, 1, 2][i % 4])); break;
        case 'stride': {
          const c = shape(d, lo, bar === prog.length - 1);
          add([addInterval(r, 'P1', -1)], 0, 1, 5); add(c, 1, 1);
          add([addInterval(f, 'P1', -1)], 2, 1, 5); add(c, 3, 1);
          break;
        }
        case 'waltz': {
          const c = shape(d, lo, bar === prog.length - 1);
          add([addInterval(r, 'P1', -1)], 0, 1, 5); add(c, 1, 1); add(c, 2, 1);
          break;
        }
      }
    });
    // RH melody: rhythm cells, random walk, chord tones on strong onsets, ending on the tonic.
    const line = rhythmForm(rng, p.rhTier, bars - 1, bpb, !!p.basic);
    const tups = new Map<number, { id: number; n: number; span: number }>();
    // Melody: chord tones on the beats, steps (passing notes) in between, from the 3rd to the 10th of
    // the scale, so it stays above the left-hand chords (which reach up to about D4).
    const LOW = 2, HIGH = 9;
    let cur = weighted(rng, [{ item: 2, w: 1 }, { item: 4, w: 1 }, { item: 7, w: 1 }]);
    let dir = rng() < 0.5 ? 1 : -1;
    const midiAt = (d: number) => midiOf(scaleP(d, 4));
    const tritone = (a: number, b: number) => Math.abs(midiAt(a) - midiAt(b)) % 12 === 6;
    const played: number[] = [];
    line.forEach((n, k) => {
      const bar = Math.floor(n.off / bpb);
      const chordRoot = prog[bar];
      const onBeat = Math.abs(n.off - Math.round(n.off)) < 1e-6;
      const tones = [chordRoot, chordRoot + 2, chordRoot + 4, chordRoot + 7, chordRoot - 3, chordRoot - 5]
        .filter((x) => x >= LOW && x <= HIGH && !tritone(x, cur));
      const thrice = (x: number) => played.length >= 2 && played[played.length - 1] === x && played[played.length - 2] === x;
      let next: number;
      if (onBeat && tones.length) {
        const near = [...tones].filter((x) => !thrice(x)).sort((x, y) => Math.abs(x - cur) - Math.abs(y - cur));
        const pool = near.length ? near : tones;
        next = pool.length > 1 && rng() < 0.3 ? pool[1] : pool[0];
      } else {
        // Passing and neighbour notes: keep going the same way most of the time, turn at the edges.
        if (rng() < 0.3) dir = -dir;
        next = cur + dir;
        if (next > HIGH || next < LOW || tritone(next, cur)) {
          dir = -dir;
          next = cur + dir;
        }
      }
      // The last few notes head for the final tonic (degree 7), at most a third away from it.
      const left = line.length - 1 - k;
      if (left < 3 && Math.abs(7 - next) > 2 * (left + 1)) next = cur + Math.sign(7 - cur) * Math.min(2, Math.abs(7 - cur));
      if (next !== cur) dir = Math.sign(next - cur);
      cur = next;
      played.push(cur);
      let tuplet;
      if (n.tuplet) {
        if (!tups.has(n.tuplet.group)) tups.set(n.tuplet.group, seq.newTuplet(n.tuplet.n, n.tuplet.span));
        tuplet = tups.get(n.tuplet.group);
      }
      seq.add('R', scaleP(cur, 4), n.off, n.dur, { tuplet, art: p.contrast ? 'staccato' : undefined });
    });
    seq.add('R', scaleP(7, 4), (bars - 1) * bpb, bpb);
    const lhName: Record<LhPattern, string> = {
      block: 'block chords', rootFifth: 'root–fifth', alberti: 'Alberti bass', broken: 'broken octaves', stride: 'stride', waltz: 'waltz bass',
    };
    return {
      title: 'Hands independence',
      subtitle: `${keyLabel(p.key)} · LH ${lhName[p.lh]} · RH rhythm tier ${p.rhTier + 1}${p.contrast ? ' · RH staccato / LH legato' : ''}`,
      instructions: p.contrast
        ? 'Left hand smooth and connected, right hand short and detached. Keep the two touches apart.'
        : 'Keep the left-hand pattern steady and quieter; let the melody sing on top.',
      params: { lh: p.lh, rhTier: p.rhTier, contrast: p.contrast, seed: p.seed, basic: !!p.basic },
      key: p.key,
      beatsPerBar: bpb,
      totalBeats: bars * bpb,
      events: seq.events,
      dynamics: 'even',
    };
  },
};

export const RHYTHM_FAMILIES: Family[] = [rhythm, coordination];
