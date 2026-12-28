import { it, expect } from 'vitest';
import { syncOffset } from '../src/sync';
import { FAMILIES, buildExercise } from '../src/engine';
import { makeRng } from '../src/rng';
import { isStruck, type Exercise, type PlayedNote } from '../src/types';

const KEY = { key: { tonic: { letter: 0, acc: 0, octave: 4 }, mode: 'major' }, pattern: 'R', octaves: 1, art: 'legato', dyn: 'even', sub: 2 };
const scale = buildExercise(FAMILIES.find((f) => f.id === 'scale')!, KEY, 80, 1);

function play(ex: Exercise, shift: number, o: { n?: number; jitter?: number; wrong?: number } = {}): PlayedNote[] {
  const B = 60000 / ex.bpm;
  const r = makeRng(7);
  return ex.events
    .filter(isStruck)
    .map((e, i) => ({ midi: e.midi + (o.wrong && i % o.wrong === 0 ? 1 : 0), vel: 70, on: e.beat * B + shift + (r() - 0.5) * (o.jitter ?? 40), off: null }))
    .sort((a, b) => a.on - b.on)
    .slice(0, o.n ?? 999);
}

it('finds a whole run that is shifted, also from its first notes and with a mistake', () => {
  for (const d of [-600, -375, -188, 188, 375, 640]) {
    expect(syncOffset(scale, play(scale, d))! - d).toBeCloseTo(0, -1.5);
    expect(syncOffset(scale, play(scale, d, { n: 7 }))! - d).toBeCloseTo(0, -1.5);
    expect(syncOffset(scale, play(scale, d, { wrong: 9 }))! - d).toBeCloseTo(0, -1.5);
  }
});

it('leaves normal playing alone: in time, a bit early or late, uneven, wrong', () => {
  for (const d of [0, 60, -60, 100, -100]) expect(syncOffset(scale, play(scale, d))).toBeNull();
  expect(syncOffset(scale, play(scale, 0, { jitter: 300 }))).toBeNull();
  expect(syncOffset(scale, play(scale, 200, { wrong: 2 }))).toBeNull();
  expect(syncOffset(scale, play(scale, 300, { n: 5 }))).toBeNull();
});

it('every exercise type: nothing is moved when played in time, and never the wrong way when shifted', () => {
  for (const f of FAMILIES) {
    if (f.id === 'flashcards') continue;
    for (let seed = 1; seed <= 12; seed++) {
      const ex = buildExercise(f, f.sample({ rng: makeRng(seed), keyWeight: () => 1 }), f.tempo.min + (seed % 4) * 10, seed);
      if (ex.slots) continue;
      for (const n of [6, 9, 999]) {
        expect(syncOffset(ex, play(ex, 0, { n })), `${f.id} ${seed} ${n}`).toBeNull();
        for (const d of [-400, 400]) {
          const got = syncOffset(ex, play(ex, d, { n }));
          if (n === 999 && got !== null) expect(Math.abs(got - d), `${f.id} ${seed} ${d}`).toBeLessThan(30);
        }
      }
    }
  }
});
