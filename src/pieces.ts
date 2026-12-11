// Real pieces (public domain teaching repertoire, typeset by the Mutopia Project), practised
// section by section. Data: src/data/pieces.json, made by tools/pieces/convert.py.
import data from './data/pieces.json';
import type { Hand, NoteEvent } from './types';
import { midiOf, type Key, type Pitch } from './theory';

export interface PieceData {
  id: string;
  title: string;
  composer: string;
  opus: string;
  typesetter: string;
  licence: string;
  source: string;
  sourceId: string;
  /** Difficulty at the marked tempo, on the app's level scale. */
  grade: number;
  /** Target tempo (quarter notes per minute). */
  tempo: number;
  key: [number, number, string];
  ts: [number, number];
  bars: number;
  /** [hand, voice, letter, acc, octave, beat, dur (1/480 quarter), tied, finger (1-5 editor's, 11-15 suggested), clef(0 treble, 1 bass), triplet code] */
  n: number[][];
}

export const PIECES: PieceData[] = data as PieceData[];
const TICKS = 480;
/** Triplet codes in the data → span in quarter beats. */
const TUPLET_SPAN: Record<number, number> = { 1: 1, 2: 0.5, 3: 0.25 };

export const pieceById = (id: string) => PIECES.find((p) => p.id === id);

/** Quarter beats per bar, and the eighth-note grouping for x/8 meters. */
export function meterOf(p: PieceData): { bpb: number; meter?: { num: number; groups: number[] } } {
  const [num, den] = p.ts;
  if (den === 8) return { bpb: num / 2, meter: { num, groups: Array.from({ length: Math.max(1, Math.round(num / 3)) }, () => 3) } };
  if (den === 2) return { bpb: num * 2 };
  return { bpb: num };
}

/**
 * Practice sections: phrases of 8 bars (4 in short pieces), the last one absorbing a short
 * remainder; then the whole piece.
 */
export function sectionsOf(p: PieceData): [number, number][] {
  const len = p.bars >= 16 ? 8 : 4;
  const out: [number, number][] = [];
  for (let b = 0; b < p.bars; b += len) out.push([b, Math.min(p.bars, b + len)]);
  if (out.length > 1 && out[out.length - 1][1] - out[out.length - 1][0] < len / 2) {
    const last = out.pop()!;
    out[out.length - 1][1] = last[1];
  }
  return out.length > 1 ? out : [[0, p.bars]];
}

export function keyOfPiece(p: PieceData): Key {
  return { tonic: { letter: p.key[0], acc: p.key[1], octave: 4 }, mode: p.key[2] === 'minor' ? 'minor' : 'major' };
}

/** Events of bars [from, to), starting at beat 0; notes tied in from before the section start fresh. */
export function sectionEvents(
  p: PieceData,
  from: number,
  to: number,
): { events: NoteEvent[]; clefs: Partial<Record<Hand, 'treble' | 'bass'>>; barClefs: Partial<Record<Hand, ('treble' | 'bass')[]>> } {
  const { bpb } = meterOf(p);
  const b0 = from * bpb;
  const b1 = to * bpb;
  const events: NoteEvent[] = [];
  const clefVotes: Record<Hand, number> = { R: 0, L: 0 };
  const bars = to - from;
  const barVotes: Record<Hand, number[]> = { R: Array(bars).fill(0), L: Array(bars).fill(0) };
  const tuplets = new Map<string, { id: number; n: number; span: number }>();
  for (const [h, v, letter, acc, octave, beatT, durT, tied, finger, clef, tup] of p.n) {
    const beat = beatT / TICKS;
    const dur = durT / TICKS;
    if (beat < b0 - 1e-6 || beat >= b1 - 1e-6) continue;
    const hand: Hand = h === 0 ? 'R' : 'L';
    const pitch: Pitch = { letter, acc, octave };
    clefVotes[hand] += hand === 'R' ? (clef === 1 ? 1 : -1) : clef === 0 ? 1 : -1;
    barVotes[hand][Math.min(bars - 1, Math.floor((beat - b0) / bpb + 1e-9))] += clef === 0 ? 1 : -1;
    events.push({
      hand,
      voice: v as 0 | 1,
      pitch,
      midi: midiOf(pitch),
      beat: beat - b0,
      dur: Math.min(dur, b1 - beat),
      tied: tied === 1 && beat > b0 + 1e-6 ? true : undefined,
      finger: finger > 10 ? finger - 10 : finger || undefined,
      fingerSuggested: finger > 10 ? true : undefined,
      tuplet: tup ? tupletOf(tuplets, h, v, tup, beat) : undefined,
    });
  }
  // A hand reads the other clef when most of its notes in this section are written that way.
  const clefs: Partial<Record<Hand, 'treble' | 'bass'>> = {};
  if (clefVotes.R > 0) clefs.R = 'bass';
  if (clefVotes.L > 0) clefs.L = 'treble';
  // Per bar, as written (empty bars keep the clef before them).
  const barClefs: Partial<Record<Hand, ('treble' | 'bass')[]>> = {};
  for (const h of ['R', 'L'] as Hand[]) {
    let last: 'treble' | 'bass' = h === 'R' ? 'treble' : 'bass';
    barClefs[h] = barVotes[h].map((v) => (last = v > 0 ? 'treble' : v < 0 ? 'bass' : last));
  }
  return { events, clefs, barClefs };
}

/** One tuplet object per hand, voice and triplet window (shared by its three notes). */
function tupletOf(map: Map<string, { id: number; n: number; span: number }>, h: number, v: number, code: number, beat: number) {
  const span = TUPLET_SPAN[code];
  const start = Math.floor(beat / span + 1e-6) * span;
  const key = `${h}:${v}:${code}:${start}`;
  let t = map.get(key);
  if (!t) map.set(key, (t = { id: map.size + 1, n: 3, span }));
  return t;
}

export const pieceLabel = (p: PieceData) => `${p.composer.split(' ').slice(-1)[0]}${p.opus ? `, ${p.opus}` : ''}`;
