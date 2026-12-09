import { describe, expect, it } from 'vitest';
import { beatTicks } from '../src/ticks';
import { FAMILIES, buildExercise } from '../src/engine';
import { makeRng } from '../src/rng';
import type { Exercise } from '../src/types';

const ex = (events: Partial<Exercise['events'][number]>[]) => ({ events } as unknown as Exercise);

describe('metronome subdivision ticks', () => {
  it('follows triplets per beat and uses the most common one in the count-in', () => {
    const t3 = { id: 1, n: 3, span: 1 };
    const f = beatTicks(ex([
      { beat: 0 }, { beat: 0.5 },
      { beat: 1, tuplet: t3 }, { beat: 1 + 1 / 3, tuplet: t3 }, { beat: 1 + 2 / 3, tuplet: t3 },
      { beat: 2, tuplet: t3 }, { beat: 3, tuplet: { id: 2, n: 5, span: 1 } },
    ]));
    expect(f(0)).toBe(2);
    expect(f(1)).toBe(3);
    expect(f(3)).toBe(1);
    expect(f(-1)).toBe(3);
  });

  it('arpeggios in groups of 3 tick in triplets', () => {
    const arp = FAMILIES.find((x) => x.id === 'arpeggio')!;
    for (let s = 0; s < 40; s++) {
      const p = arp.sample({ rng: makeRng(s + 1), keyWeight: () => 1 });
      const e = buildExercise(arp, { ...p, grouping: 3 }, 50, s);
      const f = beatTicks(e);
      for (let b = 0; b < e.totalBeats - 1; b++) if (e.events.some((x) => Math.floor(x.beat) === b && x.tuplet)) expect(f(b)).toBe(3);
      expect(f(-1)).toBe(3);
    }
  });
});
