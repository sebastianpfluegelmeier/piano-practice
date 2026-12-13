import { it, expect } from 'vitest';
import { familyById, buildExercise } from '../src/engine';
import { makeRng } from '../src/rng';
import type { NoteEvent } from '../src/types';

it('canons: consonant on strong beats, no parallel octaves or fifths', () => {
  const f = familyById('canon');
  const rng = makeRng(7);
  let strong = 0;
  const bad: string[] = [];
  for (let k = 0; k < 300; k++) {
    const p = f.sample({ rng, keyWeight: () => 1 });
    const ex = buildExercise(f, p as never, 80, 1);
    const at = (h: 'R' | 'L', t: number): NoteEvent | undefined =>
      ex.events.filter((e) => e.hand === h && e.beat <= t + 1e-6 && t < e.beat + e.dur - 1e-6).pop();
    const times = [...new Set(ex.events.map((e) => e.beat))].sort((a, b) => a - b);
    let prev: { r: number; l: number; iv: number } | null = null;
    for (const t of times) {
      const r = at('R', t);
      const l = at('L', t);
      if (!r || !l) { prev = null; continue; }
      const iv = (r.midi - l.midi + 120) % 12;
      if (Math.abs(t - Math.round(t)) < 1e-6 && Math.round(t) % 2 === 0) {
        strong++;
        if (![0, 3, 4, 7, 8, 9].includes(iv)) bad.push(`${ex.subtitle} t=${t} iv=${iv}`);
      }
      if (prev && prev.r !== r.midi && prev.l !== l.midi && (iv === 0 || iv === 7) && prev.iv === iv) bad.push(`${ex.subtitle} t=${t} parallel ${iv}`);
      prev = { r: r.midi, l: l.midi, iv };
    }
  }
  expect(strong).toBeGreaterThan(1000);
  expect(bad.length, bad.slice(0, 10).join('\n')).toBeLessThan(strong * 0.005);
});
