// Studies in the spirit of Bartók's Mikrokosmos (original material, generated): canon between
// the hands, mirror and parallel motion, modal melodies over a drone or ostinato.
import { pick, weighted, type Rng } from '../rng';
import { keyDifficulty, keyLabel, scaleDegree, midiOf, LETTERS, type Key, type Pitch } from '../theory';
import { type Family, Seq, sampleKey } from './common';
import { rhythmForm } from './rhythm';

export type ModeName = 'ionian' | 'dorian' | 'phrygian' | 'lydian' | 'mixolydian' | 'aeolian';
/** Degree of the parent major scale each mode starts on. */
const MODE_OFFSET: Record<ModeName, number> = { ionian: 0, dorian: 1, phrygian: 2, lydian: 3, mixolydian: 4, aeolian: 5 };
const MODE_D: Record<ModeName, number> = { ionian: 0, aeolian: 0.1, dorian: 0.2, mixolydian: 0.2, lydian: 0.3, phrygian: 0.35 };
/** Modes allowed from each stage. */
export const MODE_STAGE: Record<ModeName, number> = { ionian: 0, aeolian: 0, dorian: 1, mixolydian: 1, lydian: 2, phrygian: 2 };
const MODE_NAME: Record<ModeName, string> = { ionian: 'major', dorian: 'Dorian', phrygian: 'Phrygian', lydian: 'Lydian', mixolydian: 'Mixolydian', aeolian: 'Aeolian' };
const MODES = Object.keys(MODE_OFFSET) as ModeName[];

const TIER_DENSITY = [1, 2, 3];

/** Pitch of mode degree `d` (0 = modal tonic) with the modal tonic in octave `oct`. */
function modal(key: Key, mode: ModeName, d: number, oct: number): Pitch {
  const off = MODE_OFFSET[mode];
  const tonic = scaleDegree({ ...key.tonic, octave: 0 }, 'major', off, 0);
  // Parent tonic octave so that the modal tonic lands in `oct`.
  const parentOct = oct - tonic.octave;
  return scaleDegree({ ...key.tonic, octave: parentOct }, 'major', off + d, parentOct);
}

/** Name of the modal tonic, e.g. "D Dorian". */
function modalLabel(key: Key, mode: ModeName): string {
  if (mode === 'ionian') return keyLabel(key);
  const t = modal(key, mode, 0, 4);
  const acc = t.acc === 1 ? '♯' : t.acc === -1 ? '♭' : '';
  return `${LETTERS[t.letter]}${acc} ${MODE_NAME[mode]}`;
}

/** Octave for a modal tonic so a five-finger melody sits around middle C to E5 (RH). */
function rhOctave(key: Key, mode: ModeName): number {
  return modal(key, mode, 0, 4).letter >= 5 ? 3 : 4;
}

/**
 * A five-finger tune on degrees lo..hi: phrase-shaped rhythm (AABA), mostly steps with some
 * skips, ending on `goal` with a long note. Returns degrees with beats and durations.
 */
function tune(rng: Rng, tier: number, bars: number, lo: number, hi: number, goal: number): { d: number; beat: number; dur: number }[] {
  const body = rhythmForm(rng, tier, bars - 1, 4);
  const notes: { d: number; beat: number; dur: number }[] = [];
  let cur = pick(rng, [lo, lo + 2, hi].filter((x) => x <= hi));
  let dir = cur >= hi ? -1 : 1;
  const total = body.length + 1;
  body.forEach((n, k) => {
    if (k > 0) {
      const size = weighted(rng, [{ item: 1, w: 6 }, { item: 2, w: 2 }, { item: 0, w: 1 }]);
      if (rng() < 0.25) dir = -dir;
      let next = cur + dir * size;
      if (next > hi || next < lo) {
        dir = -dir;
        next = cur + dir * size;
      }
      next = Math.max(lo, Math.min(hi, next));
      // Keep the goal reachable by steps of at most 2.
      const rem = total - 1 - k;
      if (Math.abs(goal - next) > rem * 2) next = cur + Math.sign(goal - cur) * Math.min(2, Math.abs(goal - cur));
      if (next !== cur) dir = Math.sign(next - cur);
      cur = next;
    }
    notes.push({ d: cur, beat: n.off, dur: n.dur });
  });
  notes.push({ d: goal, beat: (bars - 1) * 4, dur: 4 });
  return notes;
}

const seeded = (seed: number) => {
  let s = seed >>> 0;
  return () => (s = (s * 1664525 + 1013904223) >>> 0) / 4294967296;
};

// ---------------------------------------------------------------- canon

export interface CanonP {
  key: Key;
  mode: ModeName;
  leader: 'R' | 'L';
  /** Beats between leader and follower. */
  delay: 4 | 2 | 1;
  interval: 'octave' | 'fifth';
  tier: 0 | 1 | 2;
  bars: 4 | 8;
  seed: number;
}

export const canon: Family<CanonP> = {
  id: 'canon',
  name: 'Canon',
  category: 'Studies',
  blurb: 'One hand plays a tune, the other imitates it a little later: listening to two lines at once.',
  sample(ctx) {
    const { rng } = ctx;
    return {
      key: sampleKey(ctx),
      mode: pick(rng, MODES),
      leader: weighted(rng, [{ item: 'R' as const, w: 3 }, { item: 'L' as const, w: 1 }]),
      delay: pick(rng, [4, 2, 1] as const),
      interval: weighted(rng, [{ item: 'octave' as const, w: 3 }, { item: 'fifth' as const, w: 1 }]),
      tier: pick(rng, [0, 1, 2] as const),
      bars: pick(rng, [4, 8] as const),
      seed: Math.floor(rng() * 1e9),
    };
  },
  structural: (p) =>
    1.3 + p.tier * 0.5 + ({ 4: 0, 2: 0.5, 1: 0.8 } as const)[p.delay] + (p.interval === 'fifth' ? 0.4 : 0) + (p.leader === 'L' ? 0.3 : 0) + MODE_D[p.mode] + (p.bars === 8 ? 0.2 : 0) + keyDifficulty(p.key) * 0.5,
  density: (p) => TIER_DENSITY[p.tier],
  tempo: { ref: 2.2, slope: 1.4, min: 50, max: 160 },
  maxReps: 2,
  build(p) {
    const rng = seeded(p.seed);
    const seq = new Seq();
    const M = p.bars - 1; // bars of melody; the follower finishes in the last bar
    const end = p.bars * 4;
    // In Lydian the fifth below the tonic is the raised fourth (a tritone): imitate at the octave there.
    const interval = p.mode === 'lydian' ? 'octave' : p.interval;
    const shift = interval === 'fifth' ? -4 : 0;
    // Of a few candidate tunes, take the one whose two voices clash least on the strong beats
    // (seconds, sevenths and tritones against the imitation): still a canon, but one that sounds.
    const pcAt = (d: number) => midiOf(modal(p.key, p.mode, d, 4)) % 12;
    const clashes = (m: ReturnType<typeof tune>) => {
      const at = (notes: { d: number; beat: number; dur: number }[], b: number) => notes.find((n) => n.beat <= b + 1e-6 && b < n.beat + n.dur - 1e-6);
      const fol = m.map((n) => ({ ...n, d: n.d + shift, beat: n.beat + p.delay }));
      let bad = 0;
      for (let b = p.delay; b < M * 4; b += 2) {
        const x = at(m, b);
        const y = at(fol, b);
        if (!x || !y) continue;
        const iv = (pcAt(x.d) - pcAt(y.d) + 12) % 12;
        if ([1, 2, 6, 10, 11].includes(iv)) bad += b % 4 === 0 ? 2 : 1;
      }
      return bad;
    };
    let mel = tune(rng, p.tier, M, 0, 4, 0);
    let best = clashes(mel);
    for (let k = 0; k < 7 && best > 0; k++) {
      const m = tune(rng, p.tier, M, 0, 4, 0);
      const c = clashes(m);
      if (c < best) {
        mel = m;
        best = c;
      }
    }
    const oct = rhOctave(p.key, p.mode);
    // Leader in its five-finger position from the tonic; follower an octave lower/higher or a fifth below.
    const lead = p.leader;
    const follow = lead === 'R' ? 'L' : 'R';
    const leadOct = lead === 'R' ? oct : oct - 1;
    const folOct = lead === 'R' ? oct - 1 : oct;
    const finger = (hand: 'R' | 'L', d: number, base: number) => (hand === 'R' ? d - base + 1 : 5 - (d - base));
    mel.forEach((n, i) => {
      const lastLead = i === mel.length - 1;
      const dur = lastLead ? end - n.beat : n.dur;
      seq.chordLong(lead, [modal(p.key, p.mode, n.d, leadOct)], n.beat, dur, 4, { finger: finger(lead, n.d, 0) });
      const fd = n.d + (lead === 'R' ? shift : -shift);
      const fb = n.beat + p.delay;
      const fdur = lastLead ? end - fb : n.dur;
      const base = lead === 'R' ? shift : -shift;
      seq.chordLong(follow, [modal(p.key, p.mode, fd, folOct)], fb, fdur, 4, { finger: finger(follow, fd, base) });
    });
    const delayName = { 4: 'one bar later', 2: 'half a bar later', 1: 'one beat later' }[p.delay];
    return {
      title: 'Canon',
      subtitle: `${modalLabel(p.key, p.mode)} · ${lead === 'R' ? 'RH leads' : 'LH leads'}, ${follow === 'R' ? 'RH' : 'LH'} follows ${delayName} · ${interval === 'fifth' ? 'at the fifth' : 'at the octave'}`,
      instructions:
        'The second hand plays the same tune a little later. Listen to both lines: each phrase should sound the same in both hands. Five-finger position, no position changes.',
      params: { mode: p.mode, leader: p.leader, delay: p.delay, interval: p.interval, tier: p.tier, bars: p.bars, seed: p.seed },
      key: p.key,
      beatsPerBar: 4,
      totalBeats: end,
      events: seq.events,
      dynamics: 'even',
    };
  },
};

// ---------------------------------------------------------------- mirror

export interface MirrorP {
  key: Key;
  mode: ModeName;
  motion: 'parallel' | 'contrary' | 'alternate';
  tier: 0 | 1 | 2;
  bars: 4 | 8;
  seed: number;
}

export const mirror: Family<MirrorP> = {
  id: 'mirror',
  name: 'Mirror',
  category: 'Studies',
  blurb: 'Both hands play together: in parallel, or mirrored (contrary motion) with the same fingers in both hands.',
  sample(ctx) {
    const { rng } = ctx;
    return {
      key: sampleKey(ctx),
      mode: pick(rng, MODES),
      motion: pick(rng, ['parallel', 'contrary', 'alternate'] as const),
      tier: pick(rng, [0, 1, 2] as const),
      bars: pick(rng, [4, 8] as const),
      seed: Math.floor(rng() * 1e9),
    };
  },
  structural: (p) => 1.0 + p.tier * 0.5 + { parallel: 0, contrary: 0.3, alternate: 0.7 }[p.motion] + MODE_D[p.mode] + (p.bars === 8 ? 0.2 : 0) + keyDifficulty(p.key) * 0.5,
  density: (p) => TIER_DENSITY[p.tier],
  tempo: { ref: 2.4, slope: 1.4, min: 50, max: 168 },
  maxReps: 2,
  build(p) {
    const rng = seeded(p.seed);
    const seq = new Seq();
    const mel = tune(rng, p.tier, p.bars, 0, 4, 0);
    const oct = rhOctave(p.key, p.mode);
    mel.forEach((n) => {
      // Alternate: contrary in the second and fourth two-bar phrase.
      const contrary = p.motion === 'contrary' || (p.motion === 'alternate' && Math.floor(n.beat / 8) % 2 === 1);
      seq.add('R', modal(p.key, p.mode, n.d, oct), n.beat, n.dur, { finger: n.d + 1 });
      // Contrary: the left thumb starts on the tonic an octave lower and mirrors the right hand,
      // so both hands use the same finger numbers. Parallel: same notes an octave lower.
      seq.add('L', modal(p.key, p.mode, contrary ? -n.d : n.d, oct - 1), n.beat, n.dur, { finger: contrary ? n.d + 1 : 5 - n.d });
    });
    const name = { parallel: 'parallel motion', contrary: 'contrary motion (mirror)', alternate: 'parallel and mirror phrases' }[p.motion];
    return {
      title: 'Mirror',
      subtitle: `${modalLabel(p.key, p.mode)} · ${name}`,
      instructions:
        p.motion === 'parallel'
          ? 'Both hands play the same tune an octave apart. The finger numbers differ (thumbs are on opposite ends): let the notes, not the fingers, lead.'
          : 'Contrary motion: the hands move away from and towards each other, with the same finger numbers in both hands. Feel the symmetry.',
      params: { mode: p.mode, motion: p.motion, tier: p.tier, bars: p.bars, seed: p.seed },
      key: p.key,
      beatsPerBar: 4,
      totalBeats: p.bars * 4,
      events: seq.events,
      dynamics: 'even',
    };
  },
};

// ---------------------------------------------------------------- modal melody over drone / ostinato

export interface ModalP {
  key: Key;
  mode: ModeName;
  lh: 'drone' | 'pulse' | 'ostinato' | 'ostinato8';
  tier: 0 | 1 | 2;
  bars: 4 | 8;
  seed: number;
}

/** Five-note window per mode that contains its characteristic note. */
const WINDOW: Record<ModeName, number> = { ionian: 0, dorian: 1, phrygian: 0, lydian: 0, mixolydian: 2, aeolian: 1 };
const LH_D = { drone: 0, pulse: 0.2, ostinato: 0.6, ostinato8: 1.0 };
/** The note that gives each mode its colour (mode degree, 0 = tonic). */
export const CHAR_DEGREE: Record<ModeName, number | null> = { ionian: null, dorian: 5, phrygian: 1, lydian: 3, mixolydian: 6, aeolian: 5 };

export const modalMelody: Family<ModalP> = {
  id: 'modal',
  name: 'Modal melody',
  category: 'Studies',
  blurb: 'Folk-like tunes in the old modes (Dorian, Lydian, Mixolydian…) over a drone or an ostinato in the left hand.',
  sample(ctx) {
    const { rng } = ctx;
    return {
      key: sampleKey(ctx),
      mode: pick(rng, MODES),
      lh: pick(rng, ['drone', 'pulse', 'ostinato', 'ostinato8'] as const),
      tier: pick(rng, [0, 1, 2] as const),
      bars: pick(rng, [4, 8] as const),
      seed: Math.floor(rng() * 1e9),
    };
  },
  structural: (p) => 1.0 + p.tier * 0.5 + LH_D[p.lh] + MODE_D[p.mode] * 1.5 + (p.bars === 8 ? 0.2 : 0) + keyDifficulty(p.key) * 0.5,
  density: (p) => Math.max(TIER_DENSITY[p.tier], p.lh === 'ostinato8' ? 2 : 1),
  tempo: { ref: 2.2, slope: 1.4, min: 48, max: 160 },
  maxReps: 2,
  build(p) {
    const rng = seeded(p.seed);
    const seq = new Seq();
    const w = WINDOW[p.mode];
    // End on the tonic if it is under the hand, otherwise on the fifth.
    const goal = w === 0 ? 0 : 4;
    const mel = tune(rng, p.tier, p.bars, w, w + 4, goal);
    // Make sure the mode's characteristic note is heard (at least twice in 8 bars).
    const ch = CHAR_DEGREE[p.mode];
    if (ch !== null) {
      const want = p.bars === 8 ? 2 : 1;
      for (let i = 1; i < mel.length - 1 && mel.filter((n) => n.d === ch).length < want; i++) {
        const prev = mel[i - 1].d;
        const next = mel[i + 1].d;
        if (mel[i].d !== ch && Math.abs(mel[i].d - ch) === 1 && Math.abs(prev - ch) <= 2 && Math.abs(next - ch) <= 2) mel[i].d = ch;
      }
      // Still missing: the note closest to it (not the first or last) becomes it.
      if (!mel.some((n) => n.d === ch) && mel.length > 2) {
        const mid = mel.slice(1, -1);
        const best = mid.reduce((a, b) => (Math.abs(b.d - ch) < Math.abs(a.d - ch) ? b : a));
        best.d = ch;
      }
    }
    const oct = rhOctave(p.key, p.mode);
    for (const n of mel) seq.add('R', modal(p.key, p.mode, n.d, oct), n.beat, n.dur, { finger: n.d - w + 1 });
    // Left hand: the modal tonic between F2 and E3.
    let lo = oct - 2;
    if (midiOf(modal(p.key, p.mode, 0, lo)) < 41) lo++;
    const root = modal(p.key, p.mode, 0, lo);
    const fifth = modal(p.key, p.mode, 4, lo);
    const octv = modal(p.key, p.mode, 7, lo);
    for (let bar = 0; bar < p.bars; bar++) {
      const b0 = bar * 4;
      switch (p.lh) {
        case 'drone':
          seq.add('L', root, b0, 4, { finger: 5 });
          seq.add('L', fifth, b0, 4, { finger: 1 });
          break;
        case 'pulse':
          for (const h of [0, 2]) {
            seq.add('L', root, b0 + h, 2, { finger: 5 });
            seq.add('L', fifth, b0 + h, 2, { finger: 1 });
          }
          break;
        case 'ostinato':
          [root, fifth, octv, fifth].forEach((x, i) => seq.add('L', x, b0 + i, 1, { finger: [5, 2, 1, 2][i] }));
          break;
        case 'ostinato8':
          [root, fifth, octv, fifth, root, fifth, octv, fifth].forEach((x, i) => seq.add('L', x, b0 + i * 0.5, 0.5, { finger: [5, 2, 1, 2][i % 4] }));
          break;
      }
    }
    // The last bar: the drone/ostinato settles on an open fifth.
    seq.events = seq.events.filter((e) => !(e.hand === 'L' && e.beat >= (p.bars - 1) * 4));
    seq.add('L', root, (p.bars - 1) * 4, 4, { finger: 5 });
    seq.add('L', fifth, (p.bars - 1) * 4, 4, { finger: 1 });
    const lhName = { drone: 'drone (open fifth)', pulse: 'pulsing drone', ostinato: 'ostinato', ostinato8: 'eighth-note ostinato' }[p.lh];
    const character: Record<ModeName, string> = {
      ionian: '',
      aeolian: 'Aeolian = natural minor: listen for the minor sixth.',
      dorian: 'Dorian = minor with a major sixth: that raised sixth gives the bright, folk-like colour.',
      mixolydian: 'Mixolydian = major with a minor seventh: listen for the lowered seventh.',
      lydian: 'Lydian = major with a raised fourth: listen for that floating fourth.',
      phrygian: 'Phrygian = minor with a lowered second: the half step just above the tonic.',
    };
    return {
      title: 'Modal melody',
      subtitle: `${modalLabel(p.key, p.mode)} · LH ${lhName}`,
      instructions: `${character[p.mode]} The left hand keeps the drone steady and soft; the melody sings above it.`.trim(),
      params: { mode: p.mode, lh: p.lh, tier: p.tier, bars: p.bars, seed: p.seed },
      key: p.key,
      beatsPerBar: 4,
      totalBeats: p.bars * 4,
      events: seq.events,
      dynamics: 'even',
    };
  },
};

// ---------------------------------------------------------------- odd meters (Bulgarian rhythms)

export type MeterId = 'm5a' | 'm5b' | 'm7a' | 'm7b' | 'm9';
/** Groups of eighths per bar. */
export const METERS: Record<MeterId, number[]> = { m5a: [2, 3], m5b: [3, 2], m7a: [2, 2, 3], m7b: [3, 2, 2], m9: [2, 2, 2, 3] };
export const METER_STAGE: Record<MeterId, number> = { m5a: 0, m5b: 0, m7a: 1, m7b: 1, m9: 2 };

export interface MeterP {
  key: Key;
  mode: ModeName;
  meter: MeterId;
  lh: 'none' | 'drone' | 'pulse';
  tier: 0 | 1 | 2;
  bars: 4 | 8;
  seed: number;
}

/** Rhythms inside one group, in eighths: [offset, length] pairs. */
const GROUP_CELLS: Record<number, { tier: number; notes: [number, number][] }[]> = {
  2: [
    { tier: 0, notes: [[0, 2]] },
    { tier: 1, notes: [[0, 1], [1, 1]] },
  ],
  3: [
    { tier: 0, notes: [[0, 3]] },
    { tier: 1, notes: [[0, 2], [2, 1]] },
    { tier: 1, notes: [[0, 1], [1, 2]] },
    { tier: 2, notes: [[0, 1], [1, 1], [2, 1]] },
  ],
};

export const meter: Family<MeterP> = {
  id: 'meter',
  name: 'Odd meters',
  category: 'Studies',
  blurb: 'Bulgarian rhythms: bars of 5, 7 or 9 eighths in groups of two and three, with folk-like modal tunes.',
  sample(ctx) {
    const { rng } = ctx;
    return {
      key: sampleKey(ctx),
      mode: pick(rng, ['ionian', 'aeolian', 'dorian', 'mixolydian'] as ModeName[]),
      meter: pick(rng, Object.keys(METERS) as MeterId[]),
      lh: pick(rng, ['none', 'drone', 'pulse'] as const),
      tier: pick(rng, [0, 1, 2] as const),
      bars: pick(rng, [4, 8] as const),
      seed: Math.floor(rng() * 1e9),
    };
  },
  structural: (p) =>
    1.4 + METER_STAGE[p.meter] * 0.4 + p.tier * 0.5 + { none: 0, drone: 0.2, pulse: 0.5 }[p.lh] + MODE_D[p.mode] + (p.bars === 8 ? 0.2 : 0) + keyDifficulty(p.key) * 0.5,
  // Notes per quarter beat.
  density: (p) => [0.85, 1.4, 1.8][p.tier],
  // Slow start: about ♪ = 190 for one note per group on the first stage.
  tempo: { ref: 0.9, slope: 1.4, min: 40, max: 150 },
  maxReps: 2,
  build(p, bpm) {
    const rng = seeded(p.seed);
    const seq = new Seq();
    const groups = METERS[p.meter];
    const num = groups.reduce((a, b) => a + b, 0);
    const bpb = num / 2;
    const w = WINDOW[p.mode];
    const goal = w === 0 ? 0 : 4;
    const oct = rhOctave(p.key, p.mode);
    // Melody: one cell per group; the last bar holds the final note through all its groups.
    let cur = w + pick(rng, [0, 2, 4]);
    let dir = cur >= w + 4 ? -1 : 1;
    const cells: { beat: number; dur: number; accent: boolean }[] = [];
    for (let bar = 0; bar < p.bars - 1; bar++) {
      let e = 0;
      for (const g of groups) {
        const opts = GROUP_CELLS[g].filter((c) => c.tier <= p.tier);
        const cell = weighted(rng, opts.map((c) => ({ item: c, w: c.tier === p.tier ? 2 : 1 })));
        cell.notes.forEach(([o, l], k) => cells.push({ beat: bar * bpb + (e + o) / 2, dur: l / 2, accent: k === 0 }));
        e += g;
      }
    }
    cells.forEach((c, k) => {
      if (k > 0) {
        const size = weighted(rng, [{ item: 1, w: 5 }, { item: 2, w: 2 }, { item: 0, w: 1 }]);
        if (rng() < 0.3) dir = -dir;
        let next = cur + dir * size;
        if (next > w + 4 || next < w) {
          dir = -dir;
          next = cur + dir * size;
        }
        next = Math.max(w, Math.min(w + 4, next));
        const rem = cells.length - k;
        if (Math.abs(goal - next) > rem * 2) next = cur + Math.sign(goal - cur) * Math.min(2, Math.abs(goal - cur));
        if (next !== cur) dir = Math.sign(next - cur);
        cur = next;
      }
      seq.add('R', modal(p.key, p.mode, cur, oct), c.beat, c.dur, { finger: cur - w + 1, accent: p.tier > 0 && c.accent });
    });
    // Final bar: the goal note held through the groups (tied), so the grouping stays visible.
    const last = (p.bars - 1) * bpb;
    let e = 0;
    groups.forEach((g, gi) => {
      seq.add('R', modal(p.key, p.mode, goal, oct), last + e / 2, g / 2, gi === 0 ? { finger: goal - w + 1 } : { tied: true });
      e += g;
    });
    // Left hand: a drone (open fifth held through the bar) or a pulse on every group start.
    let lo = oct - 2;
    if (midiOf(modal(p.key, p.mode, 0, lo)) < 41) lo++;
    const root = modal(p.key, p.mode, 0, lo);
    const fifth = modal(p.key, p.mode, 4, lo);
    if (p.lh !== 'none') {
      for (let bar = 0; bar < p.bars; bar++) {
        let ge = 0;
        groups.forEach((g, gi) => {
          const b = bar * bpb + ge / 2;
          if (p.lh === 'drone') {
            seq.add('L', root, b, g / 2, gi === 0 ? { finger: 5 } : { tied: true });
            seq.add('L', fifth, b, g / 2, gi === 0 ? { finger: 1 } : { tied: true });
          } else {
            const x = gi === 0 || bar === p.bars - 1 ? root : fifth;
            seq.add('L', x, b, g / 2, { finger: x === root ? 5 : 1 });
          }
          ge += g;
        });
      }
    }
    const name = `${num}/8 (${groups.join('+')})`;
    return {
      title: 'Odd meters',
      subtitle: `${name}, ♪ = ${bpm * 2} · ${modalLabel(p.key, p.mode)} · ${p.lh === 'none' ? 'right hand' : p.lh === 'drone' ? 'LH drone' : 'LH on each group'}`,
      instructions: `Count the eighths in groups: ${groups.map((g) => (g === 2 ? '1-2' : '1-2-3')).join(' · ')}. The metronome clicks on the start of every group (accented on the first). Short groups (2) and long groups (3) alternate: feel the limp, don’t straighten it.`,
      params: { mode: p.mode, meter: p.meter, lh: p.lh, tier: p.tier, bars: p.bars, seed: p.seed },
      key: p.key,
      beatsPerBar: bpb,
      meter: { num, groups },
      totalBeats: p.bars * bpb,
      events: seq.events,
      dynamics: p.tier > 0 ? 'shape' : 'even',
      dynamicsText: p.tier > 0 ? 'accent each group start' : undefined,
    };
  },
};

export const STUDIES: Family[] = [canon, mirror, modalMelody, meter];
