import { it, expect } from 'vitest';
import { FAMILIES, buildExercise } from '../src/engine';
import { makeRng } from '../src/rng';

it('generated exercises keep the left hand below about E4', () => {
  const high: string[] = [];
  for (const f of FAMILIES) {
    if (f.id === 'piece') continue;
    for (let s = 0; s < 60; s++) {
      const p = f.sample({ rng: makeRng(s + 7), keyWeight: () => 1 });
      const ex = buildExercise(f, p, 80, s);
      const lh = ex.events.filter((e) => e.hand === 'L').map((e) => e.midi);
      if (lh.length && Math.max(...lh) > 64 && Math.min(...lh) - 12 >= 33) high.push(`${f.id} ${Math.min(...lh)}-${Math.max(...lh)}`);
    }
  }
  expect(high).toEqual([]);
});

it('the Russian pattern: every segment starts on a downbeat, 8 bars', () => {
  const f = FAMILIES.find((x) => x.id === 'scale')!;
  for (let s = 0; s < 200; s++) {
    const p = f.sample({ rng: makeRng(s + 1), keyWeight: () => 1 }) as { pattern: string; sub: number };
    if (p.pattern !== 'russian' || p.sub !== 2) continue;
    const ex = buildExercise(f, p, 80, s);
    const rh = ex.events.filter((e) => e.hand === 'R');
    expect(ex.totalBeats).toBe(32);
    // Turning points (direction changes) fall at the end of a bar: the next note is on a downbeat.
    for (let i = 1; i < rh.length - 1; i++) {
      const lhNow = ex.events.find((e) => e.hand === 'L' && e.beat === rh[i].beat)!;
      const lhPrev = ex.events.find((e) => e.hand === 'L' && e.beat === rh[i - 1].beat)!;
      const lhNext = ex.events.find((e) => e.hand === 'L' && e.beat === rh[i + 1].beat)!;
      const turnR = Math.sign(rh[i].midi - rh[i - 1].midi) !== Math.sign(rh[i + 1].midi - rh[i].midi);
      const turnL = Math.sign(lhNow.midi - lhPrev.midi) !== Math.sign(lhNext.midi - lhNow.midi);
      if (turnR || turnL) expect((rh[i + 1].beat % 4 + 4) % 4).toBeCloseTo(0, 6);
    }
    return;
  }
  throw new Error('no russian sample');
});
