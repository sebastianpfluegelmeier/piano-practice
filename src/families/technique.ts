import { pick, weighted } from '../rng';
import {
  keyDifficulty, keyLabel, scaleDegree, addInterval, midiOf, pitchName, pcOf,
  type Key, type Pitch, type ScaleType, type IntervalName,
} from '../theory';
import { type Family, Seq, sampleKey, handsLabel } from './common';
import { scaleFinger, arpFinger, arp7Finger, arpRoot, type MelodicDir } from '../fingering';

/** Pitch classes of the black keys. */
const BLACK_PC = [1, 3, 6, 8, 10];

/**
 * Start degrees for a thumb-under drill so that the thumb (on the start note and k steps away) only
 * plays white keys: the tonic if that works, else the nearest degree that does (RH upwards, LH
 * downwards). Null when the key has no such place for this k.
 */
function thumbStarts(key: Key, k: number): { rs: number; ls: number } | null {
  const white = (d0: number) => !BLACK_PC.includes(midiOf(scaleDegree(key.tonic, 'major', d0, 4)) % 12);
  const find = (dir: 1 | -1) => [0, 1, -1, 2, -2, 3, -3, 4].find((s0) => white(s0) && white(s0 + dir * k));
  const rs = find(1);
  const ls = find(-1);
  return rs === undefined || ls === undefined ? null : { rs, ls };
}

const BPB = 4;
type HandMode = 'R' | 'L' | 'parallel' | 'contrary';
const HAND_D: Record<HandMode, number> = { R: 0, L: 0.15, parallel: 0.8, contrary: 0.6 };

const deg = (k: Key, type: ScaleType, d: number, octave: number) => scaleDegree(k.tonic, type, d, octave);
const majorOf = (k: Key): ScaleType => (k.mode === 'major' ? 'major' : 'harmonicMinor');


/** Pad the last note so the exercise ends on a full bar (at least one beat long). */
function endBeat(lastOnset: number): number {
  // The last note gets at least half a beat, up to the bar end (no extra bar of waiting).
  return Math.ceil((lastOnset + 0.5) / BPB - 1e-9) * BPB;
}

// ---------------------------------------------------------------- Scales

interface ScaleP {
  key: Key;
  pattern: 'R' | 'L' | 'parallel' | 'contrary' | 'russian';
  octaves: 1 | 2;
  art: 'legato' | 'staccato';
  dyn: 'even' | 'cresc';
  sub: 0.5 | 1 | 2 | 4; // notes per beat (0.5 = half notes)
  basic?: boolean; // beginner: both hands between C3 and C5
  minor?: 'harmonic' | 'melodic';
}

/** Direction of each step of a degree path: at a turning point, the way it continues. */
function directions(path: number[]): MelodicDir[] {
  return path.map((d, i) => {
    const next = path.slice(i + 1).find((x) => x !== d);
    if (next !== undefined) return next > d ? 'up' : 'down';
    const prev = [...path.slice(0, i)].reverse().find((x) => x !== d);
    return prev !== undefined && prev > d ? 'down' : 'up';
  });
}

export const scale: Family<ScaleP> = {
  id: 'scale',
  name: 'Scales',
  category: 'Technique',
  blurb: 'Major, harmonic and melodic minor scales, up to the Russian contrary-motion pattern.',
  sample(ctx) {
    const { rng } = ctx;
    const key = sampleKey(ctx, ['major', 'minor']);
    const pattern = weighted(rng, [
      { item: 'R' as const, w: 2 }, { item: 'L' as const, w: 2 }, { item: 'parallel' as const, w: 3 },
      { item: 'contrary' as const, w: 2 }, { item: 'russian' as const, w: 2 },
    ]);
    return {
      key,
      ...(key.mode === 'minor' ? { minor: rng() < 0.4 ? ('melodic' as const) : ('harmonic' as const) } : {}),
      pattern,
      octaves: pattern === 'russian' ? 1 : pick(rng, [1, 2] as const),
      art: rng() < 0.75 ? 'legato' : 'staccato',
      dyn: rng() < 0.7 ? 'even' : 'cresc',
      sub: pick(rng, [2, 4] as const),
    };
  },
  structural: (p) =>
    1.0 + ({ R: 0, L: 0.15, parallel: 0.8, contrary: 0.6, russian: 1.5 }[p.pattern]) +
    (p.octaves - 1) * 0.4 + (p.key.mode === 'minor' ? (p.minor === 'melodic' ? 0.5 : 0.35) : 0) + (p.art === 'staccato' ? 0.4 : 0) +
    (p.dyn === 'cresc' ? 0.3 : 0) + keyDifficulty(p.key),
  density: (p) => p.sub,
  tempo: { ref: 3, slope: 1.6, min: 40, max: 200 },
  maxReps: 4,
  build(p) {
    const type = majorOf(p.key);
    const O = p.octaves;
    const n = 7 * O;
    const pairs: [number, number][] = [];
    /** Length of each note in units of the subdivision (turning notes of the Russian pattern are held). */
    const units: number[] = [];
    const push = (r: number, l: number) => {
      const last = pairs[pairs.length - 1];
      if (!last || last[0] !== r || last[1] !== l) {
        pairs.push([r, l]);
        units.push(1);
      }
    };
    // Hold the last note of a segment for two units: 7 new notes + 1 = a full bar of eighths, so every
    // segment of the Russian pattern starts on a downbeat.
    const hold = () => (units[units.length - 1] = 2);
    const up = (from: number, to: number, f: (i: number) => [number, number]) => {
      const step = to >= from ? 1 : -1;
      for (let i = from; step > 0 ? i <= to : i >= to; i += step) push(...f(i));
    };
    if (p.pattern === 'russian') {
      up(0, 7, (i) => [i, i]); // parallel up (8 notes: one bar)
      up(7, 14, (i) => [i, 14 - i]); // apart
      hold();
      up(14, 7, (i) => [i, 14 - i]); // together
      hold();
      up(7, 14, (i) => [i, i]); // parallel up
      hold();
      up(14, 7, (i) => [i, i]); // parallel down
      hold();
      up(7, 14, (i) => [i, 14 - i]); // apart
      hold();
      up(14, 7, (i) => [i, 14 - i]); // together
      hold();
      up(7, 0, (i) => [i, i]); // down home
    } else if (p.pattern === 'contrary') {
      up(0, n, (i) => [i, -i]);
      up(n, 0, (i) => [i, -i]);
    } else {
      up(0, n, (i) => [i, i]);
      up(n, 0, (i) => [i, i]);
    }
    // Octaves: parallel hands two octaves apart keeps notation readable. Two-octave runs on A, B♭ and B
    // start an octave lower (else the right hand climbs to B6 and the left hand ends three octaves away).
    const low = (O === 2 || p.pattern === 'russian') && p.pattern !== 'contrary' && pcOf(p.key.tonic) >= 9 ? 1 : 0;
    // Contrary motion starts and ends on one key-note for both hands (the unison, as in exam
    // syllabi): from middle C up to G, below it from A♭.
    const unison = p.pattern === 'contrary' ? (pcOf(p.key.tonic) <= 7 ? 4 : 3) : 0;
    const rhOct = unison || 4 - low;
    const lhOct = unison || (!p.basic && (p.pattern === 'parallel' || p.pattern === 'russian') ? 2 : 3) - low;
    const seq = new Seq();
    const d = 1 / p.sub;
    const maxH = Math.max(...pairs.map(([r]) => Math.abs(r)));
    const rMin = Math.min(...pairs.map(([r]) => r));
    const rMax = Math.max(...pairs.map(([r]) => r));
    const lMin = Math.min(...pairs.map(([, l]) => l));
    const lMax = Math.max(...pairs.map(([, l]) => l));
    const onsets = units.map((_, i) => units.slice(0, i).reduce((a, b) => a + b, 0) * d);
    const lastOnset = onsets[onsets.length - 1];
    const end = endBeat(lastOnset);
    // Melodic minor: each hand reads its own direction (in contrary motion one goes up while the other comes down).
    const melodic = p.key.mode === 'minor' && p.minor === 'melodic';
    const rDir = directions(pairs.map(([r]) => r));
    const lDir = directions(pairs.map(([, l]) => l));
    const typeOf = (dir: MelodicDir): ScaleType => (melodic ? (dir === 'up' ? 'melodicMinor' : 'naturalMinor') : type);
    const mel = (dir: MelodicDir) => (melodic ? dir : undefined);
    pairs.forEach(([r, l], i) => {
      const beat = onsets[i];
      const last = i === pairs.length - 1;
      const dur = last ? end - beat : units[i] * d;
      const level = p.dyn === 'cresc' ? 0.7 + 0.6 * (Math.abs(r) / maxH) : undefined;
      const opts = { art: (last ? 'normal' : p.art) as 'legato' | 'staccato' | 'normal', level };
      if (p.pattern !== 'L') seq.add('R', deg(p.key, typeOf(rDir[i]), r, rhOct), beat, dur, { ...opts, finger: scaleFinger(p.key, 'R', r, r === rMin, r === rMax, mel(rDir[i])) });
      if (p.pattern !== 'R') {
        // At the unison one key sounds for both hands: the right hand strikes it.
        const shared = unison && l === 0 && r === 0 ? true : undefined;
        seq.add('L', deg(p.key, typeOf(lDir[i]), l, lhOct), beat, dur, { ...opts, finger: scaleFinger(p.key, 'L', l, l === lMin, l === lMax, mel(lDir[i])), shared });
      }
    });
    const noteName = p.sub === 0.5 ? 'half notes' : p.sub === 1 ? 'quarter notes' : '';
    const patternName = { R: 'Right hand', L: 'Left hand', parallel: 'Hands together', contrary: 'Contrary motion', russian: 'Russian pattern' }[p.pattern];
    return {
      title: `${p.key.mode === 'major' ? 'Major' : melodic ? 'Melodic minor' : 'Harmonic minor'} scale`,
      subtitle: [keyLabel(p.key), patternName, p.pattern === 'russian' ? '' : `${O} octave${O > 1 ? 's' : ''}`, noteName, p.art === 'staccato' ? 'staccato' : '', p.dyn === 'cresc' ? 'cresc. / dim.' : '']
        .filter(Boolean).join(' · '),
      instructions:
        (p.pattern === 'russian'
          ? 'Up in parallel, break apart in contrary motion at the midpoint, come back, continue up, then mirror it on the way down. Standard fingering.'
          : p.pattern === 'contrary'
            ? 'Both hands start on the same key-note (one key, played once) and move apart, then come back to it. Standard fingering in each hand: the fingers mirror each other.'
            : 'Standard fingering, even tone and even time. Listen for bumps at the thumb crossings.') +
        (melodic ? ' Melodic minor: 6th and 7th raised going up, natural minor coming down.' : ''),
      params: { pattern: p.pattern, octaves: O, art: p.art, dyn: p.dyn, sub: p.sub, basic: !!p.basic, minor: melodic ? 'melodic' : p.key.mode === 'minor' ? 'harmonic' : '' },
      key: p.key,
      beatsPerBar: BPB,
      totalBeats: end,
      events: seq.events,
      dynamics: p.dyn === 'cresc' ? 'shape' : 'even',
      dynamicsText: p.dyn === 'cresc' ? 'cresc. up, dim. down' : undefined,
    };
  },
};

// ---------------------------------------------------------------- Arpeggios

type ArpChord = 'maj' | 'min' | 'dom7' | 'dim7';
const ARP_TONES: Record<ArpChord, IntervalName[]> = {
  maj: ['P1', 'M3', 'P5'],
  min: ['P1', 'm3', 'P5'],
  dom7: ['P1', 'M3', 'P5', 'm7'],
  dim7: ['P1', 'm3', 'd5', 'd7'],
};
/** grouping 1 = plain quarter notes without accents (beginners). */
interface ArpP { key: Key; chord: ArpChord; grouping: 1 | 3 | 4; hands: 'R' | 'L' | 'parallel'; octaves: 1 | 2; basic?: boolean }

export const arpeggio: Family<ArpP> = {
  id: 'arpeggio',
  name: 'Arpeggios',
  category: 'Technique',
  blurb: 'Arpeggios in groups of 3 or 4. Groups of 4 move the accent across the fingers.',
  sample(ctx) {
    const { rng } = ctx;
    const chord = weighted(rng, [
      { item: 'maj' as const, w: 3 }, { item: 'min' as const, w: 3 }, { item: 'dom7' as const, w: 1.5 }, { item: 'dim7' as const, w: 1 },
    ]);
    return {
      key: sampleKey(ctx, chord === 'min' || chord === 'dim7' ? ['minor'] : ['major']),
      chord,
      grouping: pick(rng, [3, 4] as const),
      hands: pick(rng, ['R', 'L', 'parallel'] as const),
      octaves: pick(rng, [1, 2] as const),
    };
  },
  structural: (p) => {
    const shifting = p.grouping !== 1 && (ARP_TONES[p.chord].length === 3) === (p.grouping === 4);
    return 1.4 + { maj: 0, min: 0.1, dom7: 0.5, dim7: 0.7 }[p.chord] + (shifting ? 0.4 : 0) +
      HAND_D[p.hands] + (p.octaves - 1) * 0.4 + keyDifficulty(p.key);
  },
  density: (p) => p.grouping,
  tempo: { ref: 3, slope: 1.6, min: 40, max: 180 },
  maxReps: 4,
  build(p) {
    const tones = ARP_TONES[p.chord];
    const root = arpRoot(p.key, p.chord);
    const notes: [IntervalName, number][] = [];
    for (let o = 0; o < p.octaves; o++) for (const t of tones) notes.push([t, o]);
    notes.push(['P1', p.octaves]);
    for (let i = notes.length - 2; i >= 0; i--) notes.push(notes[i]);
    const seq = new Seq();
    const g = p.grouping;
    const d = 1 / g;
    // Onsets: an even grid; in triplets the last note moves to the next beat (a 7th chord has 8n + 1
    // notes, which would end inside a triplet), the notes before it fill their triplet.
    const onsets = notes.map((_, i) => i * d);
    const last = notes.length - 1;
    if (g === 3 && last % 3 !== 0) onsets[last] = Math.ceil(last / 3);
    const end = endBeat(onsets[last]);
    // Two-octave arpeggios on A, B♭, B start an octave lower, so the top stays near the staff.
    const rhOct = p.octaves === 2 && pcOf(root) >= 9 ? 3 : 4;
    const lhOct = p.hands === 'L' || p.basic ? 3 : rhOct - 2;
    const at = (iv: IntervalName, o: number, oct: number): Pitch => addInterval({ ...root, octave: oct }, iv, o);
    let tup = seq.newTuplet(3, 1);
    notes.forEach(([iv, o], i) => {
      const beat = onsets[i];
      const isLast = i === last;
      const dur = isLast ? end - beat : onsets[i + 1] - beat;
      // A triplet that holds a single note (the rest of it moved to the final beat) is a plain quarter.
      const tripletStart = Math.floor(i / 3) * 3;
      const lone = g === 3 && !isLast && i === tripletStart && onsets[i + 1] - beat > 1 - 1e-6;
      if (g === 3 && !isLast && i % 3 === 0) tup = seq.newTuplet(3, 1);
      const accent = g > 1 && i % g === 0;
      const opts = { level: accent ? 1.3 : 1, accent, art: 'legato' as const, tuplet: g === 3 && !isLast && !lone ? tup : undefined };
      const tone = tones.indexOf(iv);
      const lowest = o === 0 && tone === 0;
      const highest = o === p.octaves;
      const fing = (h: 'R' | 'L') =>
        tones.length === 3
          ? arpFinger(p.key, h, (tone === -1 ? 0 : tone) as 0 | 1 | 2, lowest, highest)
          : arp7Finger(root, h, (tone === -1 ? 0 : tone) as 0 | 1 | 2 | 3, lowest, highest);
      if (p.hands !== 'L') seq.add('R', at(iv, o, rhOct), beat, dur, { ...opts, finger: fing('R') });
      if (p.hands !== 'R') seq.add('L', at(iv, o, lhOct), beat, dur, { ...opts, finger: fing('L') });
    });
    const name = { maj: 'major', min: 'minor', dom7: 'dominant 7th', dim7: 'diminished 7th' }[p.chord];
    const inKey = p.chord === 'dom7' ? ` (V7 of ${keyLabel(p.key)})` : p.chord === 'dim7' ? ` (vii°7 of ${keyLabel(p.key)})` : '';
    return {
      title: 'Arpeggio',
      subtitle: `${pitchName(root)} ${name}${inKey} · ${handsLabel(p.hands)} · ${g === 1 ? 'quarter notes' : `groups of ${g}`} · ${p.octaves} oct.`,
      instructions:
        g === 1
          ? 'One note per beat, all evenly loud. Keep the fingers on their keys of the chord; the thumb passes under (or finger 3 crosses over) on the way to the next octave.'
          : g === 4 && tones.length === 3
          ? 'Accent the first note of every group of four. The accent lands on a different finger each time; keep the thumb passing under smoothly.'
          : 'Accent the first of each group, keep everything else even. Thumb under without a bump.',
      params: { chord: p.chord, grouping: g, hands: p.hands, octaves: p.octaves, basic: !!p.basic },
      key: p.key,
      beatsPerBar: BPB,
      totalBeats: end,
      events: seq.events,
      dynamics: g === 1 ? 'even' : 'shape',
      dynamicsText: g === 1 ? undefined : 'accent each group',
    };
  },
};

// ---------------------------------------------------------------- Thumb under

interface ThumbP { key: Key; k: 2 | 3 | 4 | 5; hands: 'R' | 'L' | 'contrary' }

export const thumbUnder: Family<ThumbP> = {
  id: 'thumbUnder',
  name: 'Thumb under',
  category: 'Technique',
  blurb: 'Pass the thumb under fingers 2 to 5, as fast as it stays even.',
  sample(ctx) {
    // Only combinations where the thumb can stay on white keys (e.g. not fingers 1-2-1 in D♭ major).
    for (let tries = 0; ; tries++) {
      const key = sampleKey(ctx);
      const ks = ([2, 3, 4, 5] as const).filter((k) => thumbStarts(key, k));
      if (ks.length || tries > 20) return { key, k: ks.length ? pick(ctx.rng, ks) : 3, hands: pick(ctx.rng, ['R', 'L', 'contrary'] as const) };
    }
  },
  structural: (p) => 0.8 + { 2: 0, 3: 0.2, 4: 0.4, 5: 0.7 }[p.k] + HAND_D[p.hands] + keyDifficulty(p.key) * 0.6,
  density: () => 4,
  tempo: { ref: 4, slope: 1.8, min: 40, max: 200 },
  maxReps: 1,
  build(p) {
    const k = p.k;
    const cycle: { d: number; f: number }[] = [];
    for (let i = 0; i <= k; i++) cycle.push({ d: i, f: i < k ? i + 1 : 1 });
    for (let j = k - 1; j >= 1; j--) cycle.push({ d: j, f: j + 1 });
    // The thumb (on the start note and k steps away) must land on white keys: start on the tonic if
    // that works, else on the nearest degree where it does (RH upwards, LH downwards).
    const { rs, ls } = thumbStarts(p.key, k) ?? { rs: 0, ls: 0 };
    const L = cycle.length;
    // Fill 2 bars (fingers 2-3) or 4 bars (4-5); the final note takes what is left of the last bar.
    const total = (k <= 3 ? 2 : 4) * BPB;
    const reps = Math.floor((total - 1) / (L * 0.25));
    const seq = new Seq();
    const d = 0.25;
    let i = 0;
    for (let r = 0; r < reps; r++) {
      for (const c of cycle) {
        if (p.hands !== 'L') seq.add('R', deg(p.key, 'major', rs + c.d, 4), i * d, d, { finger: c.f, art: 'legato' });
        if (p.hands !== 'R') seq.add('L', deg(p.key, 'major', ls - c.d, 3), i * d, d, { finger: c.f, art: 'legato' });
        i++;
      }
    }
    const last = i * d;
    // Back on the start note; when that is not the tonic, a short start note then the nearest tonic.
    let tonicAt = Math.ceil(last - 1e-9);
    if (tonicAt - last < 1e-9) tonicAt += 1;
    if (tonicAt >= total) tonicAt = last + 0.5;
    const close = (hand: 'R' | 'L', s0: number, oct: number) => {
      if (s0 === 0) return seq.add(hand, deg(p.key, 'major', 0, oct), last, total - last, { finger: 1 });
      seq.add(hand, deg(p.key, 'major', s0, oct), last, tonicAt - last, { finger: 1 });
      // The tonic within reach of the thumb: away from it (the hand opens, finger 1 + distance) if at
      // most four steps, else a step or two back towards it with finger 3 crossing over.
      const away = hand === 'R' ? Math.ceil(s0 / 7) * 7 : Math.floor(s0 / 7) * 7;
      const back = hand === 'R' ? Math.floor(s0 / 7) * 7 : Math.ceil(s0 / 7) * 7;
      const t = Math.abs(away - s0) <= 4 ? away : back;
      seq.add(hand, deg(p.key, 'major', t, oct), tonicAt, total - tonicAt, { finger: t === away ? 1 + Math.abs(t - s0) : 3 });
    };
    if (p.hands !== 'L') close('R', rs, 4);
    if (p.hands !== 'R') close('L', ls, 3);
    const from = (s0: number, oct: number) => pitchName(deg(p.key, 'major', s0, oct));
    const starts = [
      p.hands !== 'L' && rs !== 0 ? `${p.hands === 'contrary' ? 'RH ' : ''}from ${from(rs, 4)}` : '',
      p.hands !== 'R' && ls !== 0 ? `${p.hands === 'contrary' ? 'LH ' : ''}from ${from(ls, 3)}` : '',
    ].filter(Boolean);
    const startText = starts.length ? ` · ${starts.join(', ')}` : '';
    return {
      title: `Thumb under finger ${k}`,
      subtitle: `${keyLabel(p.key)} · ${handsLabel(p.hands)} · fingers ${Array.from({ length: k }, (_, x) => x + 1).join('-')}-1${startText}`,
      instructions: `Tuck the thumb under with as little wrist motion as possible. Let the thumb do the work; keep all notes even.${startText ? ' It starts where the thumb only plays white keys.' : ''}`,
      params: { k, hands: p.hands },
      key: p.key,
      beatsPerBar: BPB,
      totalBeats: total,
      events: seq.events,
      dynamics: 'even',
    };
  },
};

// ---------------------------------------------------------------- Thirds

interface ThirdsP { key: Key; hands: HandMode }

export const thirds: Family<ThirdsP> = {
  id: 'thirds',
  name: 'Thirds',
  category: 'Technique',
  blurb: 'Legato thirds in groups of four, stepping up an octave and back.',
  sample(ctx) {
    return { key: sampleKey(ctx), hands: pick(ctx.rng, ['R', 'L', 'parallel', 'contrary'] as const) };
  },
  structural: (p) => 1.8 + HAND_D[p.hands] + keyDifficulty(p.key),
  density: () => 2,
  tempo: { ref: 2.5, slope: 1.6, min: 40, max: 160 },
  maxReps: 1,
  build(p) {
    const seq = new Seq();
    const steps: number[] = [];
    // 7 groups of four (up to the octave and back) + a final third: exactly 4 bars.
    for (let g = 0; g <= 3; g++) for (let x = 0; x < 4; x++) steps.push(g + x);
    for (let g = 3; g >= 1; g--) for (let x = 3; x >= 0; x--) steps.push(g + x);
    steps.push(0);
    const d = 0.5;
    const end = endBeat((steps.length - 1) * d);
    // Fingering (right hand, lower/upper finger): 1-3 and 2-4 alternate. Going up the thumb passes under
    // 2, going down 2 crosses over the thumb, so the thumb's line stays connected; the other line lifts
    // at the crossing. The left hand mirrors it (its thumb plays the upper line).
    const ASC: [number, number][] = [[1, 3], [2, 4], [1, 3], [2, 4]];
    const DESC: [number, number][] = [[2, 4], [1, 3], [2, 4], [1, 3]];
    const rhF = (i: number, up: boolean): [number, number] => (i === steps.length - 1 ? [1, 3] : (up ? ASC : DESC)[i % 4]);
    const lhF = (i: number, up: boolean): [number, number] => {
      const [a, b] = i === steps.length - 1 ? [1, 3] : (up ? DESC : ASC)[i % 4];
      return [b, a];
    };
    const two = (hand: 'R' | 'L', lo: Pitch, hi: Pitch, f: [number, number], beat: number, dur: number, art: 'normal' | 'legato') => {
      seq.add(hand, lo, beat, dur, { art, finger: f[0] });
      seq.add(hand, hi, beat, dur, { art, finger: f[1] });
    };
    steps.forEach((s, i) => {
      const beat = i * d;
      const last = i === steps.length - 1;
      const dur = last ? end - beat : d;
      const art = last ? 'normal' as const : 'legato' as const;
      const up = i < 16; // four groups up, then three down
      if (p.hands !== 'L') two('R', deg(p.key, 'major', s, 4), deg(p.key, 'major', s + 2, 4), rhF(i, up), beat, dur, art);
      if (p.hands === 'L' || p.hands === 'parallel') two('L', deg(p.key, 'major', s, 3), deg(p.key, 'major', s + 2, 3), lhF(i, up), beat, dur, art);
      if (p.hands === 'contrary') two('L', deg(p.key, 'major', 7 - s - 2, 2), deg(p.key, 'major', 7 - s, 2), lhF(i, !up), beat, dur, art);
    });
    return {
      title: 'Legato thirds',
      subtitle: `${keyLabel(p.key)} · ${handsLabel(p.hands)}`,
      instructions: 'Groups of four thirds, each group one step higher. Fingers 1-3 and 2-4 alternate: the line played by the thumb stays connected through the crossing, the other line lifts briefly there. Both notes of a third land together.',
      params: { hands: p.hands },
      key: p.key,
      beatsPerBar: BPB,
      totalBeats: end,
      events: seq.events,
      dynamics: 'even',
    };
  },
};

// ---------------------------------------------------------------- Wrist ricochet

interface RicochetP { key: Key; rhythm: 'quarters' | 'triplet' | 'sixteenths'; hands: 'R' | 'L' | 'parallel' }

export const ricochet: Family<RicochetP> = {
  id: 'ricochet',
  name: 'Wrist ricochet',
  category: 'Technique',
  blurb: 'Repeated sixths from the wrist, with triplets or sixteenths added in the middle.',
  sample(ctx) {
    return {
      key: sampleKey(ctx),
      rhythm: pick(ctx.rng, ['quarters', 'triplet', 'sixteenths'] as const),
      hands: pick(ctx.rng, ['R', 'L', 'parallel'] as const),
    };
  },
  structural: (p) => 1.3 + { quarters: 0, triplet: 0.6, sixteenths: 1.0 }[p.rhythm] + { R: 0, L: 0.2, parallel: 0.6 }[p.hands] + keyDifficulty(p.key) * 0.5,
  density: (p) => ({ quarters: 1, triplet: 3, sixteenths: 4 })[p.rhythm],
  tempo: { ref: 4, slope: 1.6, min: 40, max: 160 },
  maxReps: 1,
  build(p) {
    const seq = new Seq();
    const steps = [0, 1, 2, 3, 3, 2, 1, 0]; // 8 bars
    steps.forEach((s, bar) => {
      const b0 = bar * BPB;
      const onsets: { beat: number; dur: number; tup?: boolean }[] = [];
      if (p.rhythm === 'quarters') for (let q = 0; q < 4; q++) onsets.push({ beat: q, dur: 1 });
      else {
        onsets.push({ beat: 0, dur: 1 });
        const n = p.rhythm === 'triplet' ? 3 : 4;
        for (let x = 0; x < n; x++) onsets.push({ beat: 1 + x / n, dur: 1 / n, tup: n === 3 });
        onsets.push({ beat: 2, dur: 1 }, { beat: 3, dur: 1 });
      }
      const tupR = seq.newTuplet(3, 1);
      const tupL = seq.newTuplet(3, 1);
      // The hand keeps one shape: thumb and 5 (4 when the outer note is a black key).
      const sixth = (hand: 'R' | 'L', oct: number, beat: number, dur: number, tuplet?: { id: number; n: number; span: number }) => {
        const lo = deg(p.key, 'major', s, oct);
        const hi = deg(p.key, 'major', s + 5, oct);
        const outer = (x: Pitch) => (BLACK_PC.includes(pcOf(x)) ? 4 : 5);
        seq.add(hand, lo, beat, dur, { art: 'staccato', tuplet, finger: hand === 'R' ? 1 : outer(lo) });
        seq.add(hand, hi, beat, dur, { art: 'staccato', tuplet, finger: hand === 'R' ? outer(hi) : 1 });
      };
      for (const o of onsets) {
        if (p.hands !== 'L') sixth('R', 4, b0 + o.beat, o.dur, o.tup ? tupR : undefined);
        if (p.hands !== 'R') sixth('L', p.hands === 'L' ? 3 : 2, b0 + o.beat, o.dur, o.tup ? tupL : undefined);
      }
    });
    return {
      title: 'Wrist ricochet sixths',
      subtitle: `${keyLabel(p.key)} · ${handsLabel(p.hands)} · ${{ quarters: 'quarters', triplet: 'triplet in the middle', sixteenths: 'sixteenths in the middle' }[p.rhythm]}`,
      instructions: 'Play the repeated sixths from the wrist, not the fingers: a loose bounce. Keep the fast notes in the middle as even as the quarters.',
      params: { rhythm: p.rhythm, hands: p.hands },
      key: p.key,
      beatsPerBar: BPB,
      totalBeats: steps.length * BPB,
      events: seq.events,
      dynamics: 'even',
    };
  },
};

// ---------------------------------------------------------------- Octave scales

interface OctP { key: Key; hands: 'R' | 'L' | 'parallel'; octaves: 1 | 2; sub: 1 | 2 }

export const octaves: Family<OctP> = {
  id: 'octaves',
  name: 'Octave scales',
  category: 'Technique',
  blurb: 'Major scales in octaves, driven from the wrist.',
  sample(ctx) {
    return {
      key: sampleKey(ctx),
      hands: pick(ctx.rng, ['R', 'L', 'parallel'] as const),
      octaves: pick(ctx.rng, [1, 2] as const),
      sub: pick(ctx.rng, [1, 2] as const),
    };
  },
  structural: (p) => 1.8 + { R: 0, L: 0.15, parallel: 0.6 }[p.hands] + (p.octaves - 1) * 0.4 + keyDifficulty(p.key),
  density: (p) => p.sub,
  tempo: { ref: 2, slope: 1.6, min: 40, max: 180 },
  maxReps: 2,
  build(p) {
    const seq = new Seq();
    // Two octaves in octaves span three octaves of keys: the top is written 8va.
    const n = 7 * p.octaves;
    const steps: number[] = [];
    for (let i = 0; i <= n; i++) steps.push(i);
    for (let i = n - 1; i >= 0; i--) steps.push(i);
    const d = 1 / p.sub;
    const end = endBeat((steps.length - 1) * d);
    // Registers near the staves: high tonics start an octave lower (the right hand alone from G).
    const pc = pcOf(p.key.tonic);
    // Two octaves start an octave lower too (the top is written 8va): at most B6.
    const rhOct = pc >= 9 || (p.hands === 'R' && pc >= 7) || p.octaves === 2 ? 3 : 4;
    // Two octaves in the left hand start low (written 8vb) so the top stays in the bass staff.
    const lhOct = pc >= 9 || p.octaves === 2 ? 1 : 2;
    const outer = (x: Pitch) => (BLACK_PC.includes(pcOf(x)) ? 4 : 5);
    steps.forEach((s, i) => {
      const beat = i * d;
      const dur = i === steps.length - 1 ? end - beat : d;
      if (p.hands !== 'L') {
        const lo = deg(p.key, 'major', s, rhOct);
        const hi = deg(p.key, 'major', s + 7, rhOct);
        seq.add('R', lo, beat, dur, { finger: 1 });
        seq.add('R', hi, beat, dur, { finger: outer(hi) });
      }
      if (p.hands !== 'R') {
        const lo = deg(p.key, 'major', s, lhOct);
        const hi = deg(p.key, 'major', s + 7, lhOct);
        seq.add('L', lo, beat, dur, { finger: outer(lo) });
        seq.add('L', hi, beat, dur, { finger: 1 });
      }
    });
    return {
      title: 'Octave scale',
      subtitle: `${keyLabel(p.key)} · ${handsLabel(p.hands)} · ${p.octaves} oct. · ${p.sub === 2 ? 'eighths' : 'quarters'}`,
      instructions: 'Thumb and 5 (or 4 on black keys) fixed in shape; the wrist moves the hand. Both notes of each octave together.',
      params: { hands: p.hands, octaves: p.octaves, sub: p.sub },
      key: p.key,
      beatsPerBar: BPB,
      totalBeats: end,
      events: seq.events,
      dynamics: 'even',
    };
  },
};

// ---------------------------------------------------------------- Trills

interface TrillP { key: Key; pair: 1 | 2 | 3 | 4; burst: 4 | 6 | 8; hands: 'R' | 'L' | 'parallel' }

export const trill: Family<TrillP> = {
  id: 'trill',
  name: 'Trills',
  category: 'Technique',
  blurb: 'Short trill bursts on each finger pair, moving up and down the scale.',
  sample(ctx) {
    return {
      key: sampleKey(ctx),
      pair: pick(ctx.rng, [1, 2, 3, 4] as const),
      burst: pick(ctx.rng, [4, 6, 8] as const),
      hands: pick(ctx.rng, ['R', 'L', 'parallel'] as const),
    };
  },
  structural: (p) => 0.8 + { 1: 0, 2: 0.1, 3: 0.5, 4: 0.7 }[p.pair] + { 4: 0, 6: 0.3, 8: 0.4 }[p.burst] + { R: 0, L: 0.2, parallel: 0.6 }[p.hands] + keyDifficulty(p.key) * 0.4,
  density: (p) => (p.burst === 6 ? 6 : 4),
  tempo: { ref: 5, slope: 1.8, min: 40, max: 160 },
  maxReps: 1,
  build(p) {
    const seq = new Seq();
    const burstBeats = p.burst === 8 ? 2 : 1;
    const per = burstBeats + 1;
    // Always 8 bars: the last stop is held to the end.
    const steps = p.burst === 8 ? [0, 1, 2, 3, 4, 4, 3, 2, 1, 0] : [0, 1, 2, 3, 4, 5, 6, 7, 6, 5, 4, 3, 2, 1, 0];
    const total = 8 * BPB;
    const fR = [p.pair, p.pair + 1];
    const fL = [6 - p.pair, 5 - p.pair];
    steps.forEach((s, i) => {
      const b0 = i * per;
      const low = s + p.pair - 1;
      const tupR = p.burst === 6 ? seq.newTuplet(6, 1) : undefined;
      const tupL = p.burst === 6 ? seq.newTuplet(6, 1) : undefined;
      for (let x = 0; x < p.burst; x++) {
        const beat = b0 + (x * burstBeats) / p.burst;
        const dd = burstBeats / p.burst;
        const dg = low + (x % 2);
        if (p.hands !== 'L') seq.add('R', deg(p.key, 'major', dg, 4), beat, dd, { finger: fR[x % 2], tuplet: tupR });
        if (p.hands !== 'R') seq.add('L', deg(p.key, 'major', dg, 3), beat, dd, { finger: fL[x % 2], tuplet: tupL });
      }
      // Each burst stops on its lower note; the last one closes on the tonic.
      const final = i === steps.length - 1;
      const stop = final ? total - (b0 + burstBeats) : 1;
      if (p.hands !== 'L') seq.add('R', deg(p.key, 'major', final ? 0 : low, 4), b0 + burstBeats, stop, { finger: final ? 1 : fR[0] });
      if (p.hands !== 'R') seq.add('L', deg(p.key, 'major', final ? 0 : low, 3), b0 + burstBeats, stop, { finger: final ? 5 : fL[0] });
    });
    return {
      title: `Trill fingers ${fR.join('-')}`,
      subtitle: `${keyLabel(p.key)} · ${handsLabel(p.hands)}${p.hands === 'parallel' ? ` (LH ${fL.join('-')})` : ''} · bursts of ${p.burst}`,
      instructions: p.hands === 'parallel'
        ? 'Burst, stop, move up a step. Both hands must strike exactly together; push the speed only while the notes stay even.'
        : 'Burst, stop, move up a step. Fast and even; the stop resets the hand.',
      params: { pair: p.pair, burst: p.burst, hands: p.hands },
      key: p.key,
      beatsPerBar: BPB,
      totalBeats: total,
      events: seq.events,
      dynamics: 'even',
    };
  },
};

// ---------------------------------------------------------------- Rotation

interface RotP { key: Key; interval: 1 | 2 | 3 | 4; hands: 'R' | 'L' | 'parallel' }

export const rotation: Family<RotP> = {
  id: 'rotation',
  name: 'Rotation',
  category: 'Technique',
  blurb: 'Forearm rotation: two notes a third, fourth or more apart, alternated like a slow tremolo.',
  sample(ctx) {
    return {
      key: sampleKey(ctx),
      interval: pick(ctx.rng, [1, 2, 3, 4] as const),
      hands: pick(ctx.rng, ['R', 'L', 'parallel'] as const),
    };
  },
  structural: (p) => 1.0 + { 1: 0, 2: 0.2, 3: 0.4, 4: 0.6 }[p.interval] + { R: 0, L: 0.2, parallel: 0.7 }[p.hands] + keyDifficulty(p.key) * 0.5,
  density: () => 2,
  tempo: { ref: 2.5, slope: 1.4, min: 40, max: 160 },
  maxReps: 1,
  build(p) {
    const seq = new Seq();
    const pairs: [number, number][] = [];
    for (let i = 0; i + p.interval <= 4; i++) pairs.push([i, i + p.interval]);
    for (let i = 4; i - p.interval >= 0; i--) pairs.push([i, i - p.interval]);
    const once = [...pairs];
    while (pairs.length + once.length <= 8) pairs.push(...once);
    // Each pair alternates in eighths, starting on its first note: a-b-a-b. The pairs climb the five-finger
    // position and come back, so the last pair ends on the tonic, which is held to the end.
    const used = pairs.length * 2;
    let bars = 1;
    while (bars * BPB < used) bars *= 2;
    const total = bars * BPB;
    pairs.forEach(([a, b], i) => {
      const b0 = i * 2;
      for (const [hand, oct] of [['R', 4], ['L', 3]] as const) {
        if (hand === 'R' && p.hands === 'L') continue;
        if (hand === 'L' && p.hands === 'R') continue;
        const fing = (d: number) => (hand === 'R' ? d + 1 : 5 - d);
        for (let x = 0; x < 4; x++) {
          const d = x % 2 === 0 ? a : b;
          const at = b0 + x * 0.5;
          if (i === pairs.length - 1 && x === 3) seq.chordLong(hand, [deg(p.key, 'major', d, oct)], at, total - at, BPB, { finger: fing(d) });
          else seq.add(hand, deg(p.key, 'major', d, oct), at, 0.5, { finger: fing(d) });
        }
      }
    });
    return {
      title: 'Wrist rotation',
      subtitle: `${keyLabel(p.key)} · ${handsLabel(p.hands)} · ${['', 'seconds', 'thirds', 'fourths', 'fifths'][p.interval]}`,
      instructions: 'Alternate the two notes by turning the forearm, like turning a door key: the fingers stay close to the keys and hardly lift. Loose wrist, even eighths.',
      params: { interval: p.interval, hands: p.hands },
      key: p.key,
      beatsPerBar: BPB,
      totalBeats: total,
      events: seq.events,
      dynamics: 'even',
    };
  },
};

// ---------------------------------------------------------------- Finger independence

interface IndP { key: Key; rhythm: 8 | 16; hands: 'R' | 'L' | 'parallel' }

export const independence: Family<IndP> = {
  id: 'independence',
  name: 'Finger independence',
  category: 'Technique',
  blurb: 'Hold each finger down in turn while the other four play.',
  sample(ctx) {
    return {
      key: sampleKey(ctx),
      rhythm: pick(ctx.rng, [8, 16] as const),
      hands: pick(ctx.rng, ['R', 'L', 'parallel'] as const),
    };
  },
  structural: (p) => 1.4 + (p.rhythm === 16 ? 0.5 : 0) + { R: 0, L: 0.2, parallel: 0.8 }[p.hands] + keyDifficulty(p.key) * 0.5,
  density: (p) => (p.rhythm === 16 ? 4 : 2),
  tempo: { ref: 2.5, slope: 1.4, min: 40, max: 160 },
  maxReps: 1,
  build(p) {
    const seq = new Seq();
    const n = p.rhythm === 16 ? 15 : 7;
    const d = p.rhythm === 16 ? 0.25 : 0.5;
    // Hold each finger in turn, up and back down: 8 bars.
    // The last bar holds the tonic while the others play towards the 3rd or 5th: it closes on the tonic chord.
    const order = [1, 2, 3, 4, 3, 2, 1, 0];
    order.forEach((f, bar) => {
      const others = [0, 1, 2, 3, 4].filter((x) => x !== f);
      const zig: number[] = [];
      // Start at the bottom, or at the top when the thumb holds (so the bar ends on the 3rd or 5th).
      let idx = f === 0 ? 3 : 0;
      let dir = f === 0 ? -1 : 1;
      for (let x = 0; x < n; x++) {
        zig.push(others[idx]);
        if (idx + dir > 3 || idx + dir < 0) dir = -dir;
        idx += dir;
      }
      const b0 = bar * BPB;
      for (const [hand, oct] of [['R', 4], ['L', 3]] as const) {
        if (hand === 'R' && p.hands === 'L') continue;
        if (hand === 'L' && p.hands === 'R') continue;
        const fing = (dd: number) => (hand === 'R' ? dd + 1 : 5 - dd);
        // Held note stems down, the others stems up; when the held note is the top one, the other way round.
        const heldUp = f === 4;
        seq.add(hand, deg(p.key, 'major', f, oct), b0, BPB, { voice: heldUp ? 0 : 1, hold: true, finger: fing(f) });
        zig.forEach((dd, x) => seq.add(hand, deg(p.key, 'major', dd, oct), b0 + (x + 1) * d, d, { voice: heldUp ? 1 : 0, finger: fing(dd) }));
      }
    });
    return {
      title: 'Finger independence',
      subtitle: `${keyLabel(p.key)} five-finger position · ${handsLabel(p.hands)} · ${p.rhythm === 16 ? 'sixteenths' : 'eighths'}`,
      instructions: 'Each bar: press and hold one finger for the whole bar, the other four play around it. The held key must not come up.',
      params: { rhythm: p.rhythm, hands: p.hands },
      key: p.key,
      beatsPerBar: BPB,
      totalBeats: 8 * BPB,
      events: seq.events,
      dynamics: 'even',
    };
  },
};

// ---------------------------------------------------------------- Two-note slurs

interface SlurP { key: Key; pair: 1 | 2 | 3 | 4; hands: 'R' | 'L' | 'parallel' }

export const slurs: Family<SlurP> = {
  id: 'slurs',
  name: 'Two-note slurs',
  category: 'Technique',
  blurb: 'Drop into the first note, lift off the second: strong, then soft and short.',
  sample(ctx) {
    return {
      key: sampleKey(ctx),
      pair: pick(ctx.rng, [1, 2, 3, 4] as const),
      hands: pick(ctx.rng, ['R', 'L', 'parallel'] as const),
    };
  },
  structural: (p) => 0.7 + { 1: 0, 2: 0.1, 3: 0.3, 4: 0.4 }[p.pair] + { R: 0, L: 0.15, parallel: 0.5 }[p.hands] + keyDifficulty(p.key) * 0.4,
  density: () => 2,
  tempo: { ref: 2, slope: 1.4, min: 40, max: 140 },
  maxReps: 1,
  build(p) {
    const seq = new Seq();
    const steps = [0, 1, 2, 3, 4, 5, 6, 7, 6, 5, 4, 3, 2, 1, 0];
    steps.forEach((s, i) => {
      for (const [hand, oct] of [['R', 4], ['L', 3]] as const) {
        if (hand === 'R' && p.hands === 'L') continue;
        if (hand === 'L' && p.hands === 'R') continue;
        const f1 = hand === 'R' ? p.pair : 6 - p.pair;
        const f2 = hand === 'R' ? p.pair + 1 : 5 - p.pair;
        const lo = deg(p.key, 'major', s, oct);
        const hi = deg(p.key, 'major', s + 1, oct);
        seq.add(hand, lo, i, 0.5, { level: 1.3, art: 'legato', finger: f1, accent: true });
        seq.add(hand, hi, i + 0.5, 0.5, { level: 0.7, art: 'staccato', finger: f2 });
      }
    });
    // End on the tonic, not on the light second note.
    for (const [hand, oct] of [['R', 4], ['L', 3]] as const) {
      if ((hand === 'R' && p.hands === 'L') || (hand === 'L' && p.hands === 'R')) continue;
      seq.add(hand, deg(p.key, 'major', 0, oct), steps.length, 1, { finger: hand === 'R' ? p.pair : 6 - p.pair });
    }
    return {
      title: `Two-note slurs ${p.pair}-${p.pair + 1}`,
      subtitle: `${keyLabel(p.key)} · ${handsLabel(p.hands)}`,
      instructions: 'Drop the wrist into the first note (louder), roll up and off the second (softer, short). Connect the two notes, then lift.',
      params: { pair: p.pair, hands: p.hands },
      key: p.key,
      beatsPerBar: BPB,
      totalBeats: 16,
      events: seq.events,
      dynamics: 'shape',
      dynamicsText: 'strong – weak',
    };
  },
};

export const TECHNIQUE: Family[] = [scale, arpeggio, thumbUnder, thirds, ricochet, octaves, trill, rotation, independence, slurs];
