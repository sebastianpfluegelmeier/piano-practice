import { pick, weighted } from '../rng';
import { keyDifficulty, keyLabel, makeKey, type Key, type Quality } from '../theory';
import {
  generateProgression, romanOf, rootOf, symbolOf, voice, chordPcs, voicedQuality,
  type Level, type VoicingStyle, type Voicing,
} from '../harmony';
import type { ChordLabel, ChordSlot } from '../types';
import { midiOf, type Pitch } from '../theory';
import { type Family, Seq, sampleKey } from './common';

/** Number of chords in a sequence, and what each length adds to the difficulty. */
export const CHORD_COUNTS = [2, 3, 4, 6, 8] as const;
type Count = (typeof CHORD_COUNTS)[number];
const COUNT_D: Record<Count, number> = { 2: 0, 3: 0.15, 4: 0.3, 6: 0.5, 8: 0.7 };
/** Chord roots in circle-of-fifths order: few accidentals first. */
export const ROOT_PATH = ['C', 'G', 'F', 'D', 'Bb', 'A', 'Eb', 'E', 'Ab', 'B', 'Db', 'F#'];

/**
 * Chord start beats and lengths so a sequence fills 1, 2, 4 or 8 bars:
 * when the count doesn't divide evenly, the last chords are held twice as long.
 */
export function chordTimes(count: number, perBar: number): { beat: number; dur: number }[] {
  const unit = 4 / perBar;
  let bars = 1;
  while (bars < (count * unit) / 4 - 1e-9) bars *= 2;
  const extra = (bars * 4) / unit - count;
  const out: { beat: number; dur: number }[] = [];
  let beat = 0;
  for (let i = 0; i < count; i++) {
    const dur = (i >= count - extra ? 2 : 1) * unit;
    out.push({ beat, dur });
    beat += dur;
  }
  return out;
}

const STYLE_D: Record<VoicingStyle, number> = { triad: 0, seventh: 0.5, shell: 0.6, rootless: 1.2, drop2: 1.0 };
const STYLE_NAME: Record<VoicingStyle, string> = {
  triad: 'triads, LH root',
  seventh: '7th chords, LH root',
  shell: 'shell voicings',
  rootless: 'rootless A/B voicings',
  drop2: 'drop-2 voicings',
};

function stylesFor(level: number): VoicingStyle[] {
  if (level <= 1) return ['triad'];
  if (level === 2) return ['seventh', 'shell'];
  if (level === 3) return ['seventh', 'shell', 'rootless'];
  return ['shell', 'rootless', 'drop2', 'seventh'];
}

// ---------------------------------------------------------------- Progressions

interface ProgP {
  key: Key;
  level: Level;
  style: VoicingStyle;
  length: Count;
  perBar: 1 | 2;
  comp: boolean;
  free: boolean;
  seed: number;
  basic?: boolean; // beginner: root-position triads between C3 and E5
}

export const progression: Family<ProgP> = {
  id: 'progression',
  name: 'Progressions',
  category: 'Harmony',
  blurb: 'Generated progressions, from I–IV–V to ii–V chains, tritone subs and Coltrane changes.',
  sample(ctx) {
    const { rng } = ctx;
    const level = weighted(rng, [1, 2, 3, 4, 5].map((l) => ({ item: l as Level, w: 1 })));
    const style = pick(rng, stylesFor(level));
    const perBar = pick(rng, [1, 2] as const);
    return {
      key: sampleKey(ctx, level >= 3 && rng() < 0.3 ? ['minor'] : ['major']),
      level,
      style,
      length: pick(rng, level <= 2 ? ([2, 3, 4] as const) : CHORD_COUNTS),
      perBar,
      comp: level >= 4 && perBar === 1 && style !== 'drop2' && rng() < 0.4,
      free: level >= 2 && style !== 'triad' && rng() < 0.2,
      seed: Math.floor(rng() * 1e9),
    };
  },
  structural: (p) =>
    0.6 + 0.7 * p.level + STYLE_D[p.style] + (p.comp ? 0.5 : 0) + (p.free ? 0.9 : 0) + keyDifficulty(p.key) * 0.5 + COUNT_D[p.length] - 0.3,
  density: (p) => p.perBar / 4,
  tempo: { ref: 0.35, slope: 1.3, min: 50, max: 200 },
  maxReps: 4,
  build(p) {
    // Derive a sub-rng from the stored seed so the chords are reproducible.
    let s = p.seed >>> 0;
    const rng = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
    const chords = generateProgression(p.key, p.level, p.length, rng);
    const seq = new Seq();
    const labels: ChordLabel[] = [];
    const slots: ChordSlot[] = [];
    const times = chordTimes(chords.length, p.perBar);
    let prev: Voicing | null = null;
    chords.forEach((c0, i) => {
      const { beat, dur } = times[i];
      // The label names what is played: 7th-chord and drop-2 voicings leave out 9ths and 13ths.
      const c = p.free ? c0 : { ...c0, quality: voicedQuality(c0.quality, p.style) };
      const root = rootOf(p.key, c);
      labels.push({ beat, text: symbolOf(p.key, c), roman: romanOf(p.key, c) });
      if (p.free) {
        const { required, allowed } = chordPcs(root, c.quality);
        slots.push({ beat, dur, root, quality: c.quality, required, allowed });
        return;
      }
      const v = voice(root, c.quality, p.style, p.basic ? null : prev, p.basic ? { inversion: 0, basic: true } : {});
      prev = v;
      seq.chordLong('L', v.lh, beat, dur, 4);
      if (p.comp) {
        // Charleston in every bar the chord lasts.
        for (let b = beat; b < beat + dur - 1e-6; b += 4) {
          seq.chord('R', v.rh, b, 1.5, { art: 'normal' });
          seq.chord('R', v.rh, b + 1.5, 0.5, { art: 'staccato', accent: true });
        }
      } else {
        rhChord(seq, v.rh, beat, dur, p.style);
      }
    });
    const last = times[times.length - 1];
    const bars = Math.ceil((last.beat + last.dur) / 4);
    return {
      title: `Progression · level ${p.level}`,
      subtitle: `${keyLabel(p.key)} · ${p.free ? 'your own voicings' : STYLE_NAME[p.style]}${p.comp ? ' · Charleston comping' : ''}`,
      instructions: p.free
        ? 'Only the symbols are given. Voice each chord yourself: 3rd and 7th (plus written tensions) must be there, anything else must belong to the chord.'
        : 'Play each voicing exactly as written, all notes of a chord together, on the beat. Notice how little the voices move.',
      params: { level: p.level, style: p.style, length: p.length, perBar: p.perBar, comp: p.comp, free: p.free, seed: p.seed, basic: !!p.basic },
      key: p.key,
      beatsPerBar: 4,
      totalBeats: bars * 4,
      events: seq.events,
      slots: p.free ? slots : undefined,
      labels,
      dynamics: 'even',
    };
  },
};

// ---------------------------------------------------------------- Chord drill


interface ChordP {
  tier: 1 | 2 | 3 | 4 | 5;
  count?: Count;
  roots?: number; // legacy (random roots); now the chords come from a key
  key?: Key;
  style: VoicingStyle;
  inversion: 'root' | 'led';
  perBar: 1 | 2;
  free: boolean;
  seed: number;
  basic?: boolean; // beginner: root-position triads between C3 and E5
}

export const chords: Family<ChordP> = {
  id: 'chords',
  name: 'Chord voicings',
  category: 'Harmony',
  blurb: 'Short chord sequences in a key with explicit voicings, from triads to extended jazz chords.',
  sample(ctx) {
    const { rng } = ctx;
    const tier = pick(rng, [1, 2, 3, 4, 5] as const);
    const style: VoicingStyle = tier <= 2 ? 'triad' : pick(rng, tier === 3 ? ['seventh', 'shell', 'rootless'] as VoicingStyle[] : ['shell', 'rootless', 'drop2'] as VoicingStyle[]);
    return {
      tier,
      count: pick(rng, CHORD_COUNTS),
      key: sampleKey(ctx, tier >= 2 && rng() < 0.3 ? ['minor'] : ['major']),
      style,
      inversion: style === 'triad' || style === 'seventh' ? pick(rng, ['root', 'led'] as const) : 'led',
      perBar: pick(rng, [1, 2] as const),
      free: tier >= 3 && style !== 'triad' && rng() < 0.2,
      seed: Math.floor(rng() * 1e9),
    };
  },
  structural: (p) =>
    0.8 + 0.5 * p.tier + STYLE_D[p.style] + (p.inversion === 'led' ? 0.4 : 0) + (p.free ? 0.9 : 0) +
    COUNT_D[p.count ?? 8] + (p.key ? keyDifficulty(p.key) * 0.6 : 0),
  density: (p) => p.perBar / 4,
  tempo: { ref: 0.35, slope: 1.3, min: 40, max: 180 },
  maxReps: 4,
  build(p) {
    let s = p.seed >>> 0;
    const rng = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
    const seq = new Seq();
    const labels: ChordLabel[] = [];
    const slots: ChordSlot[] = [];
    const count = p.count ?? 8;
    const key = p.key ?? makeKey('C', 'major');
    // Chords follow functional harmony in one key (each chord leads to the next), coloured to the tier:
    // 1–2 triads, 3 diatonic 7ths, 4 adds secondary dominants, 5 adds extensions and substitutions.
    const level = ([1, 1, 2, 3, 4] as Level[])[p.tier - 1];
    const prog = generateProgression(key, level, count, rng).map((c) => ({ ...c, quality: p.tier <= 2 ? triadOf(c.quality, p.tier) : c.quality }));
    const times = chordTimes(prog.length, p.perBar);
    let prev: Voicing | null = null;
    for (let i = 0; i < prog.length; i++) {
      const c = p.free ? prog[i] : { ...prog[i], quality: voicedQuality(prog[i].quality, p.style) };
      const root = rootOf(key, c);
      const q = c.quality;
      const { beat, dur } = times[i];
      labels.push({ beat, text: symbolOf(key, c), roman: romanOf(key, c) });
      if (p.free) {
        const { required, allowed } = chordPcs(root, q);
        slots.push({ beat, dur, root, quality: q, required, allowed });
        continue;
      }
      const v = voice(root, q, p.style, p.inversion === 'root' ? null : prev, p.inversion === 'root' ? { inversion: 0, basic: p.basic } : {});
      prev = v;
      seq.chordLong('L', v.lh, beat, dur, 4);
      rhChord(seq, v.rh, beat, dur, p.style);
    }
    return {
      title: 'Chord voicings',
      subtitle: `${keyLabel(key)} · ${prog.length} chords · ${p.free ? 'your own voicings' : STYLE_NAME[p.style]}${p.inversion === 'root' ? ' · root position' : p.style === 'triad' || p.style === 'seventh' ? ' · closest inversion' : ''}`,
      instructions: p.free
        ? 'Voice each symbol yourself on the downbeat. 3rd and 7th (plus written tensions) are required.'
        : 'Read the voicing, place both hands, play exactly on the beat. Look ahead to the next chord while holding this one.',
      params: { tier: p.tier, count, style: p.style, inversion: p.inversion, perBar: p.perBar, free: p.free, seed: p.seed, basic: !!p.basic },
      key,
      beatsPerBar: 4,
      totalBeats: Math.ceil((times[times.length - 1].beat + times[times.length - 1].dur) / 4) * 4,
      events: seq.events,
      slots: p.free ? slots : undefined,
      labels,
      dynamics: 'even',
    };
  },
};

/**
 * Standard fingering of a right-hand close triad: root position and second inversion 1-3-5, first
 * inversion 1-2-5 (other shapes: none, the fingering model decides).
 */
function triadFingers(rh: Pitch[]): (number | undefined)[] {
  if (rh.length !== 3) return rh.map(() => undefined);
  const [a, b, c] = rh.map(midiOf);
  const lo = b - a, hi = c - b;
  if (lo <= 4 && hi >= 5) return [1, 2, 5]; // third + fourth: first inversion
  if (lo <= 5 && hi <= 5 && c - a <= 9) return [1, 3, 5]; // root position or second inversion
  return [undefined, undefined, undefined];
}

/** Add the right hand's chord, with the standard fingers for close triads. */
export function rhChord(seq: Seq, rh: Pitch[], beat: number, dur: number, style: VoicingStyle) {
  const fs = style === 'triad' ? triadFingers([...rh].sort((x, y) => midiOf(x) - midiOf(y))) : [];
  const sorted = [...rh].sort((x, y) => midiOf(x) - midiOf(y));
  sorted.forEach((pt, i) => seq.chordLong('R', [pt], beat, dur, 4, fs[i] ? { finger: fs[i] } : {}));
}

/** Reduce a chord to its triad (tier 1: major/minor only; tier 2 keeps diminished). */
function triadOf(q: Quality, tier: number): Quality {
  if (q === 'm7' || q === 'm9' || q === 'm6' || q === 'min') return 'min';
  if (q === 'm7b5' || q === 'dim7' || q === 'dim') return tier >= 2 ? 'dim' : 'min';
  return 'maj';
}

export const HARMONY: Family[] = [chords, progression];
