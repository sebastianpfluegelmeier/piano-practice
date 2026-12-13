// Standard scale and arpeggio fingerings.
// Scales: one octave ascending from the tonic, 8 numbers (tonic … tonic).
// Sources: pianoscales.org (harmonic minor), University of Evansville scale/arpeggio sheet,
// Baylor "Piano Basics" (major arpeggio LH groups).
import { addInterval, keyId, mod, type Key, type Pitch } from './theory';
import type { Hand } from './types';

type Oct = [number, number, number, number, number, number, number, number];

const MAJOR: Record<string, { rh: Oct; lh: Oct }> = {
  C: { rh: [1, 2, 3, 1, 2, 3, 4, 5], lh: [5, 4, 3, 2, 1, 3, 2, 1] },
  G: { rh: [1, 2, 3, 1, 2, 3, 4, 5], lh: [5, 4, 3, 2, 1, 3, 2, 1] },
  D: { rh: [1, 2, 3, 1, 2, 3, 4, 5], lh: [5, 4, 3, 2, 1, 3, 2, 1] },
  A: { rh: [1, 2, 3, 1, 2, 3, 4, 5], lh: [5, 4, 3, 2, 1, 3, 2, 1] },
  E: { rh: [1, 2, 3, 1, 2, 3, 4, 5], lh: [5, 4, 3, 2, 1, 3, 2, 1] },
  B: { rh: [1, 2, 3, 1, 2, 3, 4, 5], lh: [4, 3, 2, 1, 4, 3, 2, 1] },
  'F#': { rh: [2, 3, 4, 1, 2, 3, 1, 2], lh: [4, 3, 2, 1, 3, 2, 1, 4] },
  Db: { rh: [2, 3, 1, 2, 3, 4, 1, 2], lh: [3, 2, 1, 4, 3, 2, 1, 3] },
  Ab: { rh: [3, 4, 1, 2, 3, 1, 2, 3], lh: [3, 2, 1, 4, 3, 2, 1, 3] },
  Eb: { rh: [3, 1, 2, 3, 4, 1, 2, 3], lh: [3, 2, 1, 4, 3, 2, 1, 3] },
  Bb: { rh: [4, 1, 2, 3, 1, 2, 3, 4], lh: [3, 2, 1, 4, 3, 2, 1, 3] },
  F: { rh: [1, 2, 3, 4, 1, 2, 3, 4], lh: [5, 4, 3, 2, 1, 3, 2, 1] },
};

const HARMONIC_MINOR: Record<string, { rh: Oct; lh: Oct }> = {
  Am: { rh: [1, 2, 3, 1, 2, 3, 4, 5], lh: [5, 4, 3, 2, 1, 3, 2, 1] },
  Em: { rh: [1, 2, 3, 1, 2, 3, 4, 5], lh: [5, 4, 3, 2, 1, 3, 2, 1] },
  Dm: { rh: [1, 2, 3, 1, 2, 3, 4, 5], lh: [5, 4, 3, 2, 1, 3, 2, 1] },
  Gm: { rh: [1, 2, 3, 1, 2, 3, 4, 5], lh: [5, 4, 3, 2, 1, 3, 2, 1] },
  Cm: { rh: [1, 2, 3, 1, 2, 3, 4, 5], lh: [5, 4, 3, 2, 1, 3, 2, 1] },
  Bm: { rh: [1, 2, 3, 1, 2, 3, 4, 5], lh: [4, 3, 2, 1, 4, 3, 2, 1] },
  Fm: { rh: [1, 2, 3, 4, 1, 2, 3, 4], lh: [5, 4, 3, 2, 1, 3, 2, 1] },
  'F#m': { rh: [3, 4, 1, 2, 3, 1, 2, 3], lh: [4, 3, 2, 1, 3, 2, 1, 4] },
  'C#m': { rh: [3, 4, 1, 2, 3, 1, 2, 3], lh: [3, 2, 1, 4, 3, 2, 1, 3] },
  'G#m': { rh: [3, 4, 1, 2, 3, 1, 2, 3], lh: [3, 2, 1, 4, 3, 2, 1, 3] },
  Ebm: { rh: [3, 1, 2, 3, 4, 1, 2, 3], lh: [2, 1, 4, 3, 2, 1, 3, 2] },
  Bbm: { rh: [4, 1, 2, 3, 1, 2, 3, 4], lh: [2, 1, 3, 2, 1, 4, 3, 2] },
};

/**
 * Melodic minor: up with raised 6th and 7th, down as natural minor. The harmonic-minor fingering fits
 * both directions except where a raised or lowered note would land under the thumb on a black key
 * (F♯ minor RH up: D♯; C♯ minor RH up: A♯; G♯ minor LH down: F♯). Tables read upwards from the tonic.
 */
const MELODIC_UP: Record<string, Partial<{ rh: Oct; lh: Oct }>> = {
  'F#m': { rh: [2, 3, 1, 2, 3, 4, 1, 2] },
  'C#m': { rh: [3, 4, 1, 2, 3, 4, 1, 2] },
};
const MELODIC_DOWN: Record<string, Partial<{ rh: Oct; lh: Oct }>> = {
  'G#m': { lh: [3, 2, 1, 3, 2, 1, 4, 3] },
};

/** Melodic minor direction: 'up' (raised 6th and 7th) or 'down' (natural minor). */
export type MelodicDir = 'up' | 'down';

export function scaleTable(key: Key, melodic?: MelodicDir): { rh: Oct; lh: Oct } | null {
  const id = keyId(key);
  const base = (key.mode === 'major' ? MAJOR[id] : HARMONIC_MINOR[id]) ?? null;
  if (!base || !melodic || key.mode === 'major') return base;
  return { ...base, ...(melodic === 'up' ? MELODIC_UP : MELODIC_DOWN)[id] };
}

/**
 * Finger for a scale degree (0 = tonic, may be negative or > 7).
 * Tonic: RH uses the start finger except at the very top of the run; LH uses the
 * "middle" finger except at the very bottom. `melodic` gives the direction the hand is moving in a
 * melodic minor scale (at a turning point: the direction it continues in).
 */
export function scaleFinger(key: Key, hand: Hand, degree: number, lowest: boolean, highest: boolean, melodic?: MelodicDir): number | undefined {
  const t = scaleTable(key, melodic);
  if (!t) return undefined;
  const d = mod(degree, 7);
  if (hand === 'R') return d === 0 ? (highest ? t.rh[7] : t.rh[0]) : t.rh[d];
  return d === 0 ? (lowest ? t.lh[0] : t.lh[7]) : t.lh[d];
}

// ---------------------------------------------------------------- arpeggios

/** RH: [root, third, fifth, top root]; LH: [bottom root, third, fifth, root above]. */
interface ArpF {
  rh: [number, number, number, number];
  lh: [number, number, number, number];
}
const A: ArpF = { rh: [1, 2, 3, 5], lh: [5, 4, 2, 1] };
const A3: ArpF = { rh: [1, 2, 3, 5], lh: [5, 3, 2, 1] };
const B: ArpF = { rh: [4, 1, 2, 4], lh: [2, 1, 4, 2] };

const ARP_MAJOR: Record<string, ArpF> = {
  C: A, F: A, G: A, 'F#': A, D: A3, A: A3, E: A3, B: A3,
  Db: B, Eb: B, Ab: B,
  Bb: { rh: [4, 1, 2, 4], lh: [4, 2, 1, 4] },
};
const ARP_MINOR: Record<string, ArpF> = {
  Cm: A, Dm: A, Em: A, Fm: A, Gm: A, Am: A, Bm: A, Ebm: A,
  'C#m': B, 'F#m': B, 'G#m': B,
  Bbm: { rh: [2, 3, 1, 2], lh: [4, 2, 1, 4] },
};

/** Finger for a triad arpeggio note (tone 0/1/2 = root/third/fifth). */
export function arpFinger(key: Key, hand: Hand, tone: 0 | 1 | 2, lowest: boolean, highest: boolean): number | undefined {
  const t = (key.mode === 'major' ? ARP_MAJOR : ARP_MINOR)[keyId(key)];
  if (!t) return undefined;
  if (hand === 'R') return tone === 0 && highest ? t.rh[3] : t.rh[tone];
  return tone === 0 ? (lowest ? t.lh[0] : t.lh[3]) : t.lh[tone];
}

/**
 * Root of an arpeggio in a key: dominant 7ths are V7 of the major key (G7 in C major), diminished 7ths
 * vii°7 of the harmonic minor key (G♯°7 in A minor), so every note belongs to the key signature.
 */
export function arpRoot(key: Key, chord: string): Pitch {
  const t = { ...key.tonic, octave: 4 };
  return chord === 'dom7' ? addInterval(t, 'P5') : chord === 'dim7' ? addInterval(t, 'M7') : t;
}

/** 4-note (7th chord) arpeggios: only for white-key roots, where 1-2-3-4 / 5-4-3-2-1 is standard. */
export function arp7Finger(root: Pitch, hand: Hand, tone: 0 | 1 | 2 | 3, lowest: boolean, highest: boolean): number | undefined {
  if (root.acc !== 0) return undefined;
  if (hand === 'R') return tone === 0 ? (highest ? 5 : 1) : tone + 1;
  return tone === 0 ? (lowest ? 5 : 1) : 5 - tone;
}
