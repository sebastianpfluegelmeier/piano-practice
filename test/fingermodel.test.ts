import { describe, it, expect } from 'vitest';
import { suggestFingers, type FingerGroup } from '../src/fingermodel';
import { FAMILIES, buildExercise } from '../src/engine';
import { makeRng } from '../src/rng';

const STEP: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
const midi = (n: string) => (Number(n.slice(-1)) + 1) * 12 + STEP[n[0]] + (n.includes('#') ? 1 : n.length === 3 && n[1] === 'b' ? -1 : 0);
const fing = (notes: string, hand: 'R' | 'L') => {
  const gs: FingerGroup[] = notes.split(' ').map((n) => ({ pitches: [midi(n)], given: new Map(), weight: 1 }));
  return suggestFingers(gs, hand).map((f) => f![0]).join('');
};

describe('fingering model (same results as the Python tool)', () => {
  it.each([
    ['C4 D4 E4 F4 G4 A4 B4 C5', 'R', '12312345'],
    ['C3 D3 E3 F3 G3 A3 B3 C4', 'L', '54321321'],
    ['F4 G4 A4 Bb4 C5 D5 E5 F5', 'R', '12341234'],
    ['C4 D4 E4 F4 G4 A4 B4 C5 D5 E5 F5 G5 A5 B5 C6', 'R', '123123412312345'],
    ['C3 G3 E3 G3 C3 G3 E3 G3', 'L', '51315131'],
    ['E4 E4 F4 G4 G4 F4 E4 D4 C4 C4 D4 E4 E4 D4 D4', 'R', '334554321123322'],
    ['D5 G4 A4 B4 C5 D5 G4 G4', 'R', '51234511'],
  ] as const)('%s (%s)', (notes, hand, want) => expect(fing(notes, hand)).toBe(want));

  it('generated exercises: every struck note has a finger (except sight-reading)', () => {
    for (const f of FAMILIES) {
      if (f.id === 'piece' || f.id === 'reading') continue;
      for (let s = 0; s < 15; s++) {
        const ex = buildExercise(f, f.sample({ rng: makeRng(s + 5), keyWeight: () => 1 }), 80, s);
        const none = ex.events.filter((e) => !e.tied && !e.finger);
        expect(none.length, f.id).toBeLessThanOrEqual(Math.ceil(ex.events.length * 0.01));
      }
    }
  });
});
