import { describe, it, expect } from 'vitest';
import { scoreRun, lengthLimits } from '../src/scoring';
import { LiveJudge } from '../src/live';
import type { Exercise, NoteEvent } from '../src/types';

// RH: half note C, quarter D, quarter rest, then whole note E in bar 2.
const n = (beat: number, dur: number, midi: number, letter: number): NoteEvent =>
  ({ hand: 'R', voice: 0, pitch: { letter, acc: 0, octave: 4 }, midi, beat, dur } as NoteEvent);
const ex = {
  id: 't', family: 'rhythm', title: '', subtitle: '', instructions: '', key: { tonic: { letter: 0, acc: 0, octave: 4 }, mode: 'major' },
  bpm: 60, beatsPerBar: 4, totalBeats: 8, events: [n(0, 2, 60, 0), n(2, 1, 62, 1), n(4, 4, 64, 2)], params: {}, difficulty: 1,
} as unknown as Exercise;
const beatMs = 1000;
const play = (lens: number[]) => ex.events.map((e, k) => ({ midi: e.midi, vel: 70, on: e.beat * beatMs, off: e.beat * beatMs + lens[k] }));

describe('note lengths', () => {
  it('limits: long notes need 75 %, a note before a rest must not run into it', () => {
    expect(lengthLimits(ex, 0, beatMs).min).toBe(1500);
    expect(lengthLimits(ex, 1, beatMs).min).toBe(750);
    expect(lengthLimits(ex, 1, beatMs).max).toBeCloseTo(1000 + 1000 / 3, 3); // rest after D
    expect(lengthLimits(ex, 0, beatMs).max).toBeUndefined(); // followed by a note: legato is fine
  });

  it('scores: right lengths 100, a half note played as a quarter and a note held into the rest lose points', () => {
    expect(scoreRun(ex, play([1900, 950, 3900])).scores.articulation).toBe(100);
    const bad = scoreRun(ex, play([900, 1600, 3900])).scores.articulation!;
    expect(bad).toBeLessThan(80); // 2 of 5 length checks failed (60 %, lifted by the score curve)
  });

  it('live: too short on release, held too long while still down', () => {
    const j = new LiveJudge(ex);
    j.onNote(60, 70, 0);
    expect(j.onNoteOff(60, 900)?.kind).toBe('short');
    j.onNote(62, 70, 2000);
    expect(j.sweep(3100).some((v) => v.kind === 'long')).toBe(false);
    expect(j.sweep(3400).find((v) => v.kind === 'long')?.midi).toBe(62);
    expect(j.onNoteOff(62, 3600)).toBeNull(); // already said
    j.onNote(64, 70, 4000);
    expect(j.onNoteOff(64, 7500)).toBeNull(); // whole note held long enough
  });
});
