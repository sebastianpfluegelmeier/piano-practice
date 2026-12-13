import { pick, weighted, type Rng } from '../rng';
import { keyDifficulty, keyLabel, scaleDegree, type Key, LETTERS } from '../theory';
import { type Family, Seq, sampleKey } from './common';
import { rhythmForm } from './rhythm';
import { motifMelody } from '../melody';

/**
 * Sight-reading: a new tune every run, revealed one bar ahead while playing (see main.ts).
 * Notes stay within the staff (plus one ledger line at the most), in the key signature only,
 * finger numbers only at the start and at position changes. Harder stages widen the range, allow skips and leaps, eighth notes,
 * other keys and finally both hands.
 */
export interface ReadP {
  key: Key;
  hands: 'R' | 'L' | 'both';
  /** 0: one part of the staff (6 notes), 1: the whole staff, 2: plus one ledger line each way. */
  range: 0 | 1 | 2;
  /** 0: steps (and repeated notes), 1: steps and thirds, 2: leaps up to an octave. */
  motion: 0 | 1 | 2;
  /** Rhythm: 0 whole/half/quarter notes, 1 + eighths, 2 + dotted rhythms and syncopation. */
  tier: 0 | 1 | 2;
  bars: 4 | 8;
  seed: number;
  basic?: boolean;
}

/** Diatonic step index: C4 = 4*7+0. */
const di = (letter: number, octave: number) => octave * 7 + letter;
const L = (name: string) => LETTERS.indexOf(name as (typeof LETTERS)[number]);
/** Ranges per clef, as diatonic indices [low, high]. */
export const READ_RANGES: Record<'R' | 'L', [number, number][]> = {
  // Treble: E4–C5 (lower staff) · E4–F5 (whole staff) · C4–A5 (one ledger line each way).
  R: [[di(L('E'), 4), di(L('C'), 5)], [di(L('E'), 4), di(L('F'), 5)], [di(L('C'), 4), di(L('A'), 5)]],
  // Bass: C3–A3 (upper staff) · G2–A3 (whole staff) · E2–C4 (one ledger line each way).
  L: [[di(L('C'), 3), di(L('A'), 3)], [di(L('G'), 2), di(L('A'), 3)], [di(L('E'), 2), di(L('C'), 4)]],
};

/** Simple functional progressions, one chord (scale degree) per bar. */
const PROGS: number[][] = [
  [0, 3, 4, 0],
  [0, 5, 3, 4],
  [0, 4, 5, 3],
  [0, 1, 4, 0],
  [0, 3, 0, 4],
];

const RHYTHM_DENSITY = [0.8, 1.4, 1.8];

function line(rng: Rng, key: Key, lo: number, hi: number, motion: number, tier: number, bars: number, prog: number[], endOnTonic: boolean) {
  // Phrase-shaped rhythm (bars 1, 2 and 4 of each phrase alike, bar 3 different), as in real tunes.
  const rhythm = rhythmForm(rng, tier, bars, 4, tier === 0);
  const tonicLetter = key.tonic.letter;
  const degOf = (d: number) => (((d - tonicLetter) % 7) + 7) % 7;
  const maxStep = motion === 0 ? 1 : motion === 1 ? 2 : 7;
  const steps =
    motion === 0
      ? [{ item: 1, w: 6 }, { item: 0, w: 1 }]
      : motion === 1
        ? [{ item: 1, w: 5 }, { item: 2, w: 3 }, { item: 0, w: 1 }]
        : [{ item: 1, w: 4 }, { item: 2, w: 3 }, { item: 3, w: 2 }, { item: 4, w: 2 }, { item: 5, w: 1 }, { item: 7, w: 1 }];
  // Start on a note of the tonic chord near the middle of the range (a tune, not a random note).
  const mid = lo + Math.floor((hi - lo) / 2) + pick(rng, [-1, 0, 1]);
  const starts: number[] = [];
  for (let x = lo; x <= hi; x++) if ([0, 2, 4].includes(degOf(x))) starts.push(x);
  let cur = starts.length ? starts.sort((a, b) => Math.abs(a - mid) - Math.abs(b - mid))[0] : mid;
  // Leaps of a tritone (and augmented 2nds in no major scale) are avoided: the 4th–7th degree pair.
  const tritone = (a: number, b: number) => {
    const da = degOf(a), db = degOf(b);
    return Math.abs(a - b) > 1 && ((da === 3 && db === 6) || (da === 6 && db === 3));
  };
  // Final note: the tonic nearest to the start (or the third/fifth if the range has no tonic).
  let goal = cur;
  for (const target of [0, 2, 4]) {
    const cands: number[] = [];
    for (let x = lo; x <= hi; x++) if (degOf(x) === target) cands.push(x);
    if (cands.length) {
      goal = cands.sort((a, b) => Math.abs(a - cur) - Math.abs(b - cur))[0];
      break;
    }
  }
  // A motif, its sequence over the next chord, a contrasting bar and a cadence (see melody.ts).
  const pos = motifMelody({
    rng,
    rhythm,
    bpb: 4,
    lo,
    hi,
    start: cur,
    goal: endOnTonic ? goal : cur,
    goalInRhythm: endOnTonic,
    maxStep,
    steps,
    chordTone: (x, bar) => {
      const chord = prog[bar % prog.length];
      return [chord, chord + 2, chord + 4].map((t) => t % 7).includes(degOf(x));
    },
    bad: tritone,
  });
  const out = rhythm.map((n, k) => ({ d: pos[k], beat: n.off, dur: n.dur }));
  return out;
}

export const reading: Family<ReadP> = {
  id: 'reading',
  name: 'Sight-reading',
  category: 'Reading',
  blurb: 'A new tune every run, shown one bar ahead while you play: read in real time and keep going.',
  sample(ctx) {
    const { rng } = ctx;
    return {
      key: sampleKey(ctx),
      hands: weighted(rng, [{ item: 'R' as const, w: 3 }, { item: 'L' as const, w: 2 }, { item: 'both' as const, w: 2 }]),
      range: pick(rng, [0, 1, 2] as const),
      motion: pick(rng, [0, 1, 2] as const),
      tier: pick(rng, [0, 1, 2] as const),
      bars: pick(rng, [4, 8] as const),
      seed: Math.floor(rng() * 1e9),
    };
  },
  structural: (p) =>
    1.2 + p.range * 0.35 + p.motion * 0.45 + p.tier * 0.5 + (p.hands === 'L' ? 0.25 : p.hands === 'both' ? 1.0 : 0) + (p.bars === 8 ? 0.2 : 0) + keyDifficulty(p.key) * 0.6,
  density: (p) => RHYTHM_DENSITY[p.tier],
  // Reading speed: tempo adds difficulty slowly.
  tempo: { ref: 1.0, slope: 1.6, min: 40, max: 132 },
  maxReps: 1,
  build(p) {
    let s = p.seed >>> 0;
    const rng = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
    const seq = new Seq();
    const bars = p.bars;
    const prog = [...pick(rng, PROGS)];
    const progAll = bars === 8 ? [...prog, ...pick(rng, PROGS.filter((x) => x[x.length - 1] === 0 || x[x.length - 1] === 4)).slice(0, 3), 0] : [...prog.slice(0, 3), 0];
    const put = (hand: 'R' | 'L', notes: { d: number; beat: number; dur: number }[]) => {
      for (const n of notes) {
        const letter = ((n.d % 7) + 7) % 7;
        const octave = Math.floor(n.d / 7);
        const deg = (((letter - p.key.tonic.letter) % 7) + 7) % 7;
        // Scale degree `deg` at the right octave: compute from the tonic below this note.
        const tonicOct = letter >= p.key.tonic.letter ? octave : octave - 1;
        const pt = scaleDegree({ ...p.key.tonic, octave: tonicOct }, 'major', deg, tonicOct);
        seq.add(hand, pt, n.beat, n.dur);
      }
    };
    const hands = p.hands === 'both' ? (['R', 'L'] as const) : ([p.hands] as const);
    for (const h of hands) {
      const [lo, hi] = READ_RANGES[h][p.range];
      // With both hands the left hand reads simpler: longer notes, smaller steps.
      const tier = p.hands === 'both' && h === 'L' ? 0 : p.tier;
      const motion = p.hands === 'both' && h === 'L' ? Math.max(0, p.motion - 1) : p.motion;
      put(h, line(rng, p.key, lo, hi, motion, tier, bars, progAll, true));
    }
    const rangeName = ['part of the staff', 'the whole staff', 'staff and ledger lines'][p.range];
    const motionName = ['steps', 'steps and skips', 'leaps'][p.motion];
    const rhythmName = ['long notes', 'with eighths', 'dotted and syncopated'][p.tier];
    return {
      title: 'Sight-reading',
      subtitle: `${keyLabel(p.key)} · ${p.hands === 'both' ? 'Both hands' : p.hands === 'R' ? 'Treble clef (RH)' : 'Bass clef (LH)'} · ${motionName} · ${rhythmName} · ${rangeName}`,
      instructions:
        'Each bar appears while you play the one before it: read ahead, keep your eyes on the score rather than your hands, and never stop for a wrong note. Keep the beat going.',
      params: { hands: p.hands, range: p.range, motion: p.motion, tier: p.tier, bars: p.bars, seed: p.seed, basic: !!p.basic },
      key: p.key,
      beatsPerBar: 4,
      totalBeats: bars * 4,
      events: seq.events,
      dynamics: 'even',
    };
  },
};

