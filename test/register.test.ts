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
      // Contrary motion from the unison starts both hands on one key by design.
      if (ex.events.some((e) => e.shared)) continue;
      if (lh.length && Math.max(...lh) > 64 && Math.min(...lh) - 12 >= 33) high.push(`${f.id} ${Math.min(...lh)}-${Math.max(...lh)}`);
    }
  }
  expect(high).toEqual([]);
});

it('generated exercises: the hands never need the same key at the same time', async () => {
  const clash: string[] = [];
  for (const f of FAMILIES) {
    if (f.id === 'piece') continue;
    for (let s = 0; s < 60; s++) {
      const p = f.sample({ rng: makeRng(s + 3), keyWeight: () => 1 });
      const ex = buildExercise(f, p, 80, s);
      const R = ex.events.filter((e) => e.hand === 'R');
      const L = ex.events.filter((e) => e.hand === 'L');
      const bad = R.find((r) => L.some((l) => !l.shared && l.midi >= r.midi && l.beat < r.beat + r.dur - 1e-6 && r.beat < l.beat + l.dur - 1e-6));
      if (bad) clash.push(`${f.id} ${JSON.stringify(p).slice(0, 80)}`);
    }
  }
  expect(clash).toEqual([]);
});

it('thumb-under drills: the thumb only plays white keys', () => {
  const f = FAMILIES.find((x) => x.id === 'thumbUnder')!;
  for (let s = 0; s < 120; s++) {
    const ex = buildExercise(f, f.sample({ rng: makeRng(s + 1), keyWeight: () => 1 }), 80, s);
    for (const e of ex.events) if (e.finger === 1) expect([1, 3, 6, 8, 10], `${JSON.stringify(ex.params)} ${ex.subtitle}`).not.toContain(e.midi % 12);
  }
});
