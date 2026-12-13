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

describe('sparse fingering (sight-reading)', () => {
  it('numbers only on the first note and at position changes', async () => {
    const { sparseFingering } = await import('../src/fingermodel');
    const ev = (letter: number, octave: number, beat: number, finger: number) => ({ hand: 'R' as const, voice: 0 as const, pitch: { letter, acc: 0, octave }, midi: 0, beat, dur: 1, finger });
    // C D E (1 2 3) in one position, then F with 1 (thumb under: new position), then G with 2.
    const out = sparseFingering([ev(0, 4, 0, 1), ev(1, 4, 1, 2), ev(2, 4, 2, 3), ev(3, 4, 3, 1), ev(4, 4, 4, 2)] as never);
    expect(out.map((e) => e.finger ?? 0)).toEqual([1, 0, 0, 1, 0]);
  });
  it('sight-reading exercises keep a few numbers, not all', () => {
    const f = FAMILIES.find((x) => x.id === 'reading')!;
    let shown = 0, total = 0;
    for (let s = 0; s < 20; s++) {
      const ex = buildExercise(f, f.sample({ rng: makeRng(s + 1), keyWeight: () => 1 }), 60, s);
      const struck = ex.events.filter((e) => !e.tied);
      total += struck.length;
      shown += struck.filter((e) => e.finger).length;
      expect(struck[0].finger).toBeDefined();
    }
    expect(shown / total).toBeLessThan(0.5);
    expect(shown).toBeGreaterThan(20);
  });
});

describe('position-change view', () => {
  it('scales show the start and the crossings; pieces keep the editor’s numbers', async () => {
    const { sparseFingering } = await import('../src/fingermodel');
    const f = FAMILIES.find((x) => x.id === 'scale')!;
    const ex = buildExercise(f, f.sample({ rng: makeRng(3), keyWeight: () => 1 }), 80, 1);
    const shown = sparseFingering(ex.events).filter((e) => e.finger).length;
    expect(shown).toBeGreaterThan(0);
    expect(shown).toBeLessThan(ex.events.filter((e) => e.finger).length / 2);
    const { PIECES, sectionEvents } = await import('../src/pieces');
    const pc = PIECES.find((p) => p.n.some((n) => n[8] >= 1 && n[8] <= 5))!;
    const evs = sectionEvents(pc, 0, pc.bars).events;
    const editor = evs.filter((e) => e.finger && !e.fingerSuggested).length;
    const kept = sparseFingering(evs, true).filter((e) => e.finger && !e.fingerSuggested).length;
    expect(kept).toBe(editor);
  });
});

describe('leaps and steps', () => {
  it('Anh. 118 opening: no finger skipped on a step, the octave leap is a hand shift', () => {
    const gs: FingerGroup[] = 'Bb4 Bb4 F4 G4 Eb4 D4 C4 C5 D5 Eb5 A4 Bb4'.split(' ').map((n) => ({ pitches: [midi(n)], given: new Map(), weight: 1 }));
    gs[5].weight = 0.6; // D4 after the half note
    gs[11].weight = 0.6;
    expect(suggestFingers(gs, 'R').map((f) => f![0]).join('')).toBe('444532123412');
  });
});
