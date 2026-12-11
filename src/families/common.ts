import type { Exercise, FamilyId, Hand, NoteEvent } from '../types';
import { allKeys, keyId, midiOf, type Key, type Mode, type Pitch } from '../theory';
import { type Rng, weighted } from '../rng';

export interface Ctx {
  rng: Rng;
  /** Weight for a key id within this family (higher = practise more). */
  keyWeight: (keyId: string) => number;
}

export type Built = Omit<Exercise, 'difficulty' | 'structural' | 'seed' | 'bpm' | 'family'>;

export interface Family<P = any> {
  id: FamilyId;
  name: string;
  category: 'Technique' | 'Harmony' | 'Rhythm' | 'Coordination' | 'Reading' | 'Studies' | 'Pieces';
  blurb: string;
  sample(ctx: Ctx): P;
  structural(p: P): number;
  /** Onsets per beat per hand, used for tempo difficulty. */
  density(p: P): number;
  /** ref = notes per second that count as tempo difficulty 0; slope = difficulty per doubling. */
  tempo: { ref: number; slope: number; min: number; max: number };
  /** Most back-to-back repetitions per run; 1 for exercises that already repeat a figure internally. */
  maxReps?: number;
  build(p: P, bpm: number): Built;
}

export function sampleKey(ctx: Ctx, modes: Mode[] = ['major']): Key {
  const keys = modes.flatMap((m) => allKeys(m));
  return weighted(ctx.rng, keys.map((k) => ({ item: k, w: ctx.keyWeight(keyId(k)) })));
}

export class Seq {
  events: NoteEvent[] = [];
  private tupletId = 1;

  add(
    hand: Hand,
    pitch: Pitch,
    beat: number,
    dur: number,
    opts: Partial<Omit<NoteEvent, 'pitch' | 'midi' | 'hand' | 'beat' | 'dur'>> = {},
  ): NoteEvent {
    const e: NoteEvent = { pitch, midi: midiOf(pitch), hand, voice: 0, beat, dur, ...opts };
    this.events.push(e);
    return e;
  }

  chord(hand: Hand, pitches: Pitch[], beat: number, dur: number, opts: Partial<NoteEvent> = {}) {
    for (const p of pitches) this.add(hand, p, beat, dur, opts);
  }

  /** A chord that may cross barlines: split at each barline into tied continuations. */
  chordLong(hand: Hand, pitches: Pitch[], beat: number, dur: number, beatsPerBar: number, opts: Partial<NoteEvent> = {}) {
    let b = beat;
    let left = dur;
    let first = true;
    while (left > 1e-6) {
      const barEnd = (Math.floor(b / beatsPerBar + 1e-6) + 1) * beatsPerBar;
      const d = Math.min(left, barEnd - b);
      for (const p of pitches) this.add(hand, p, b, d, first ? opts : { ...opts, tied: true, accent: false, art: 'normal', finger: undefined });
      b += d;
      left -= d;
      first = false;
    }
  }

  newTuplet(n: number, span: number) {
    return { id: this.tupletId++, n, span };
  }

  /** Total length rounded up to whole bars. */
  length(beatsPerBar: number): number {
    const end = Math.max(0, ...this.events.map((e) => e.beat + e.dur));
    return Math.max(beatsPerBar, Math.ceil(end / beatsPerBar - 1e-9) * beatsPerBar);
  }
}

export function handsLabel(h: string): string {
  return (
    {
      R: 'Right hand',
      L: 'Left hand',
      both: 'Hands together',
      parallel: 'Hands together',
      contrary: 'Contrary motion',
    } as Record<string, string>
  )[h] ?? h;
}

export const round = (x: number, step: number) => Math.round(x / step) * step;
