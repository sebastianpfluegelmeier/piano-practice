// Pitch spelling, keys, scales and chords.

export const LETTERS = ['C', 'D', 'E', 'F', 'G', 'A', 'B'] as const;
const LETTER_PC = [0, 2, 4, 5, 7, 9, 11];

export const mod = (n: number, m: number) => ((n % m) + m) % m;

/** A spelled pitch. letter 0-6 (C..B), acc -2..2, octave in scientific pitch notation. */
export interface Pitch {
  letter: number;
  acc: number;
  octave: number;
}

export function midiOf(p: Pitch): number {
  return (p.octave + 1) * 12 + LETTER_PC[p.letter] + p.acc;
}

export function pcOf(p: Pitch): number {
  return mod(LETTER_PC[p.letter] + p.acc, 12);
}

/** Move a pitch by a number of letter steps and semitones, keeping the spelling correct. */
export function transpose(p: Pitch, steps: number, semis: number): Pitch {
  const total = p.letter + steps;
  const letter = mod(total, 7);
  const octave = p.octave + Math.floor(total / 7);
  const target = midiOf(p) + semis;
  const natural = (octave + 1) * 12 + LETTER_PC[letter];
  return { letter, acc: target - natural, octave };
}

const ACC_TEXT: Record<number, string> = { [-2]: '𝄫', [-1]: '♭', 0: '', 1: '♯', 2: '𝄪' };
const ACC_VF: Record<number, string> = { [-2]: 'bb', [-1]: 'b', 0: '', 1: '#', 2: '##' };

export function pitchName(p: Pitch, withOctave = false): string {
  return LETTERS[p.letter] + (ACC_TEXT[p.acc] ?? '?') + (withOctave ? p.octave : '');
}

export function vfKey(p: Pitch): string {
  return `${LETTERS[p.letter].toLowerCase()}${ACC_VF[p.acc] ?? ''}/${p.octave}`;
}

/** Name a MIDI note with sharps (for display when no spelling is known). */
export function midiName(m: number): string {
  const names = ['C', 'C♯', 'D', 'E♭', 'E', 'F', 'F♯', 'G', 'A♭', 'A', 'B♭', 'B'];
  return names[mod(m, 12)] + (Math.floor(m / 12) - 1);
}

// Intervals as [letter steps, semitones].
export const IV = {
  P1: [0, 0], m2: [1, 1], M2: [1, 2], A2: [1, 3], m3: [2, 3], M3: [2, 4], P4: [3, 5], A4: [3, 6],
  d5: [4, 6], P5: [4, 7], A5: [4, 8], m6: [5, 8], M6: [5, 9], d7: [6, 9], m7: [6, 10], M7: [6, 11],
  P8: [7, 12], m9: [8, 13], M9: [8, 14], A9: [8, 15], P11: [10, 17], A11: [10, 18], m13: [12, 20], M13: [12, 21],
} as const satisfies Record<string, readonly [number, number]>;
export type IntervalName = keyof typeof IV;

export function addInterval(p: Pitch, iv: IntervalName, octaves = 0): Pitch {
  const [s, t] = IV[iv];
  return transpose(p, s + 7 * octaves, t + 12 * octaves);
}

// ---------- Keys ----------

export type Mode = 'major' | 'minor';
export interface Key {
  tonic: Pitch; // octave is ignored (kept at 4)
  mode: Mode;
}

const P = (name: string, octave = 4): Pitch => {
  const letter = LETTERS.indexOf(name[0] as (typeof LETTERS)[number]);
  const rest = name.slice(1);
  const acc = rest === '#' ? 1 : rest === 'b' ? -1 : rest === '##' ? 2 : rest === 'bb' ? -2 : 0;
  return { letter, acc, octave };
};
export const pitch = P;

export const MAJOR_KEYS = ['C', 'G', 'D', 'A', 'E', 'B', 'F#', 'Db', 'Ab', 'Eb', 'Bb', 'F'];
export const MINOR_KEYS = ['A', 'E', 'B', 'F#', 'C#', 'G#', 'Eb', 'Bb', 'F', 'C', 'G', 'D'];

export function makeKey(name: string, mode: Mode): Key {
  return { tonic: P(name), mode };
}

export function keyId(k: Key): string {
  return pitchName(k.tonic).replace('♯', '#').replace('♭', 'b') + (k.mode === 'minor' ? 'm' : '');
}

export function keyLabel(k: Key): string {
  return `${pitchName(k.tonic)} ${k.mode}`;
}

/** VexFlow key signature spec, e.g. "Eb" or "F#m". */
export function vfKeySpec(k: Key): string {
  return keyId(k);
}

/** Number of sharps/flats in the key signature (absolute). */
export function keyAccidentals(k: Key): number {
  // Position on circle of fifths relative to C major.
  const major = k.mode === 'major' ? k.tonic : transpose(k.tonic, 2, 3); // relative major
  const fifths: Record<string, number> = {
    C: 0, G: 1, D: 2, A: 3, E: 4, B: 5, 'F#': 6, 'C#': 7, F: -1, Bb: -2, Eb: -3, Ab: -4, Db: -5, Gb: -6, Cb: -7,
  };
  const id = pitchName(major).replace('♯', '#').replace('♭', 'b');
  return Math.abs(fifths[id] ?? 0);
}

export function allKeys(mode: Mode): Key[] {
  return (mode === 'major' ? MAJOR_KEYS : MINOR_KEYS).map((n) => makeKey(n, mode));
}

/** Difficulty contribution of a key for technical work. */
export function keyDifficulty(k: Key): number {
  const n = keyAccidentals(k);
  return [0, 0.2, 0.35, 0.5, 0.6, 0.65, 0.7, 0.75][n] ?? 0.75;
}

// ---------- Scales ----------

export type ScaleType = 'major' | 'naturalMinor' | 'harmonicMinor' | 'melodicMinor';
const SCALE_SEMIS: Record<ScaleType, number[]> = {
  major: [0, 2, 4, 5, 7, 9, 11],
  naturalMinor: [0, 2, 3, 5, 7, 8, 10],
  harmonicMinor: [0, 2, 3, 5, 7, 8, 11],
  melodicMinor: [0, 2, 3, 5, 7, 9, 11],
};

/** The pitch of a scale degree (any integer, 0 = tonic at `octave`). */
export function scaleDegree(tonic: Pitch, type: ScaleType, degree: number, octave: number): Pitch {
  const base: Pitch = { ...tonic, octave };
  const semis = Math.floor(degree / 7) * 12 + SCALE_SEMIS[type][mod(degree, 7)];
  return transpose(base, degree, semis);
}

export function scaleSemis(type: ScaleType): number[] {
  return SCALE_SEMIS[type];
}

// ---------- Chords ----------

export type Quality =
  | 'maj' | 'min' | 'dim' | 'aug'
  | 'maj7' | 'm7' | 'dom7' | 'm7b5' | 'dim7' | 'm6' | 'maj6'
  | 'maj9' | 'm9' | 'dom9' | 'dom13' | 'dom7b9' | 'alt';

interface QualityDef {
  sym: string;
  tones: IntervalName[]; // root-position chord tones (may include tensions)
  rootlessA?: IntervalName[];
  rootlessB?: IntervalName[];
  guide: [IntervalName, IntervalName]; // 3rd and 7th (or 3rd and 5th for triads)
  allowed: IntervalName[]; // extra tones accepted in free voicing
}

export const QUALITIES: Record<Quality, QualityDef> = {
  maj: { sym: '', tones: ['P1', 'M3', 'P5'], guide: ['M3', 'P5'], allowed: [] },
  min: { sym: 'm', tones: ['P1', 'm3', 'P5'], guide: ['m3', 'P5'], allowed: [] },
  dim: { sym: '°', tones: ['P1', 'm3', 'd5'], guide: ['m3', 'd5'], allowed: [] },
  aug: { sym: '+', tones: ['P1', 'M3', 'A5'], guide: ['M3', 'A5'], allowed: [] },
  maj7: {
    sym: 'maj7', tones: ['P1', 'M3', 'P5', 'M7'], guide: ['M3', 'M7'], allowed: ['M9', 'M6', 'A11'],
    rootlessA: ['M3', 'P5', 'M7', 'M9'], rootlessB: ['M7', 'M9', 'M3', 'P5'],
  },
  maj6: {
    sym: '6', tones: ['P1', 'M3', 'P5', 'M6'], guide: ['M3', 'M6'], allowed: ['M9'],
    rootlessA: ['M3', 'P5', 'M6', 'M9'], rootlessB: ['M6', 'M9', 'M3', 'P5'],
  },
  maj9: {
    sym: 'maj9', tones: ['P1', 'M3', 'P5', 'M7', 'M9'], guide: ['M3', 'M7'], allowed: ['M6', 'A11'],
    rootlessA: ['M3', 'P5', 'M7', 'M9'], rootlessB: ['M7', 'M9', 'M3', 'P5'],
  },
  m7: {
    sym: 'm7', tones: ['P1', 'm3', 'P5', 'm7'], guide: ['m3', 'm7'], allowed: ['M9', 'P11'],
    rootlessA: ['m3', 'P5', 'm7', 'M9'], rootlessB: ['m7', 'M9', 'm3', 'P5'],
  },
  m9: {
    sym: 'm9', tones: ['P1', 'm3', 'P5', 'm7', 'M9'], guide: ['m3', 'm7'], allowed: ['P11'],
    rootlessA: ['m3', 'P5', 'm7', 'M9'], rootlessB: ['m7', 'M9', 'm3', 'P5'],
  },
  m6: {
    sym: 'm6', tones: ['P1', 'm3', 'P5', 'M6'], guide: ['m3', 'M6'], allowed: ['M9'],
    rootlessA: ['m3', 'P5', 'M6', 'M9'], rootlessB: ['M6', 'M9', 'm3', 'P5'],
  },
  dom7: {
    sym: '7', tones: ['P1', 'M3', 'P5', 'm7'], guide: ['M3', 'm7'], allowed: ['M9', 'M13'],
    rootlessA: ['M3', 'M13', 'm7', 'M9'], rootlessB: ['m7', 'M9', 'M3', 'M13'],
  },
  dom9: {
    sym: '9', tones: ['P1', 'M3', 'P5', 'm7', 'M9'], guide: ['M3', 'm7'], allowed: ['M13'],
    rootlessA: ['M3', 'P5', 'm7', 'M9'], rootlessB: ['m7', 'M9', 'M3', 'P5'],
  },
  dom13: {
    sym: '13', tones: ['P1', 'M3', 'm7', 'M9', 'M13'], guide: ['M3', 'm7'], allowed: ['P5'],
    rootlessA: ['M3', 'M13', 'm7', 'M9'], rootlessB: ['m7', 'M9', 'M3', 'M13'],
  },
  dom7b9: {
    sym: '7♭9', tones: ['P1', 'M3', 'P5', 'm7', 'm9'], guide: ['M3', 'm7'], allowed: ['M13'],
    rootlessA: ['M3', 'M13', 'm7', 'm9'], rootlessB: ['m7', 'm9', 'M3', 'M13'],
  },
  alt: {
    sym: '7alt', tones: ['P1', 'M3', 'm7', 'A9', 'm13'], guide: ['M3', 'm7'], allowed: ['m9', 'A11', 'd5'],
    rootlessA: ['M3', 'm13', 'm7', 'A9'], rootlessB: ['m7', 'A9', 'M3', 'm13'],
  },
  m7b5: {
    sym: 'ø7', tones: ['P1', 'm3', 'd5', 'm7'], guide: ['m3', 'm7'], allowed: ['P11'],
    rootlessA: ['m3', 'd5', 'm7', 'P8'], rootlessB: ['m7', 'P8', 'm3', 'd5'],
  },
  dim7: {
    sym: '°7', tones: ['P1', 'm3', 'd5', 'd7'], guide: ['m3', 'd7'], allowed: [],
    rootlessA: ['m3', 'd5', 'd7', 'P8'], rootlessB: ['d7', 'P8', 'm3', 'd5'],
  },
};

export function chordSymbol(root: Pitch, q: Quality): string {
  return pitchName(root) + QUALITIES[q].sym;
}

export function isSeventh(q: Quality): boolean {
  return QUALITIES[q].tones.length >= 4;
}

export function isDominant(q: Quality): boolean {
  return q === 'dom7' || q === 'dom9' || q === 'dom13' || q === 'dom7b9' || q === 'alt';
}

export function isMinorish(q: Quality): boolean {
  return q === 'min' || q === 'm7' || q === 'm9' || q === 'm6' || q === 'm7b5' || q === 'dim' || q === 'dim7';
}

/**
 * Stack interval names upward from a root placed at `octave`, each note above the previous one.
 * Intervals are interpreted modulo the octave, e.g. ['M7','M9','M3','P5'] → B-version rootless.
 */
export function stackUp(root: Pitch, ivs: IntervalName[], octave: number): Pitch[] {
  const base: Pitch = { ...root, octave };
  const out: Pitch[] = [];
  let prev = -Infinity;
  for (const iv of ivs) {
    const [s, t] = IV[iv];
    const ss = s % 7;
    const tt = t - 12 * Math.floor(s / 7);
    let o = 0;
    let p = transpose(base, ss, tt);
    while (midiOf(p) <= prev) {
      o++;
      p = transpose(base, ss + 7 * o, tt + 12 * o);
    }
    out.push(p);
    prev = midiOf(p);
  }
  return out;
}
