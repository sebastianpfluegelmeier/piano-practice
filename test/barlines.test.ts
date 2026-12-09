import { describe, expect, it } from 'vitest';
import { FAMILIES, buildExercise } from '../src/engine';
import { makeRng } from '../src/rng';
import { basicParams } from '../src/curriculum';

describe('notes and bar lines', () => {
  it('no note crosses a bar line (long notes are split into tied notes)', () => {
    const bad: string[] = [];
    for (const f of FAMILIES) {
      for (let s = 0; s < 120; s++) {
        for (const basic of [false, true]) {
          let p = f.sample({ rng: makeRng(s * 5 + 2), keyWeight: () => 1 });
          if (basic) {
            const q = basicParams(f.id, p, s % 3);
            if (q === p) continue;
            p = q;
          }
          const ex = buildExercise(f, p, 80, s);
          for (const e of ex.events) {
            const a = Math.floor(e.beat / ex.beatsPerBar + 1e-9);
            const b = Math.floor((e.beat + e.dur) / ex.beatsPerBar - 1e-9);
            if (a !== b && bad.length < 10) bad.push(`${f.id} ${ex.subtitle}: ${e.beat}+${e.dur}`);
          }
        }
      }
    }
    expect(bad).toEqual([]);
  });

  it('no exercise ends with a whole bar of silence', () => {
    const bad: string[] = [];
    for (const f of FAMILIES) {
      for (let s = 0; s < 120; s++) {
        const ex = buildExercise(f, f.sample({ rng: makeRng(s * 5 + 2), keyWeight: () => 1 }), 80, s);
        const n = ex.baseEvents || ex.events.length;
        const T = ex.baseBeats ?? ex.totalBeats;
        const end = ex.slots ? Math.max(...ex.slots.slice(0, ex.baseSlots || undefined).map((x) => x.beat + x.dur)) : Math.max(...ex.events.slice(0, n).map((e) => e.beat + e.dur));
        if (T - end >= ex.beatsPerBar - 1e-9 && bad.length < 10) bad.push(`${f.id} ${ex.subtitle}: sound ends ${end} of ${T}`);
      }
    }
    expect(bad).toEqual([]);
  });
});
