import { describe, expect, it } from 'vitest';
import { reading, READ_RANGES } from '../src/families/reading';
import { buildExercise } from '../src/engine';
import { makeRng } from '../src/rng';
import { emptyLibrary, newItem, gate, READ_MAX_NPS, exerciseOf } from '../src/curriculum';
import { emptySkill } from '../src/skill';
import { makeKey, keyAccidentals } from '../src/theory';

const di = (m: { letter: number; octave: number }) => m.octave * 7 + m.letter;

describe('sight-reading', () => {
  it('stays in the range, in the key, ends on the tonic, never repeats', () => {
    const seen = new Set<string>();
    for (let s = 0; s < 200; s++) {
      const p = reading.sample({ rng: makeRng(s + 1), keyWeight: () => 1 });
      const ex = buildExercise(reading, p, 60, s);
      for (const e of ex.events) {
        const [lo, hi] = READ_RANGES[e.hand][p.range];
        expect(di(e.pitch)).toBeGreaterThanOrEqual(lo);
        expect(di(e.pitch)).toBeLessThanOrEqual(hi);
        if (e.finger !== undefined) expect([1, 2, 3, 4, 5]).toContain(e.finger); // only at the start and position changes
      }
      for (const h of ['R', 'L'] as const) {
        const hs = ex.events.filter((e) => e.hand === h);
        if (!hs.length) continue;
        const last = hs[hs.length - 1];
        // Tonic, or the third/fifth when the range has no tonic.
        expect([0, 2, 4]).toContain((((last.pitch.letter - p.key.tonic.letter) % 7) + 7) % 7);
      }
      seen.add(JSON.stringify(ex.events.map((e) => [e.midi, e.beat])));
    }
    expect(seen.size).toBe(200);
  });

  it('first stage: right hand, C major, steps, long notes, slow', () => {
    const lib = emptyLibrary('intermediate');
    for (let s = 0; s < 30; s++) {
      const it = newItem(lib, emptySkill(), 'reading', makeRng(s + 7), 300 + s);
      expect(it.params.hands).toBe('R');
      expect(keyAccidentals(exerciseOf(it).key)).toBe(0);
      expect(it.params.motion).toBe(0);
      expect(it.params.tier).toBe(0);
      expect(it.params.range).toBe(0);
      expect(it.targetBpm).toBeLessThanOrEqual(Math.round((READ_MAX_NPS[0] * 60) / 0.8) + 2);
      for (const e of exerciseOf(it).events) expect(e.dur).toBeGreaterThanOrEqual(1);
    }
  });

  it('both hands only from stage 4', () => {
    const p = { key: makeKey('C', 'major'), hands: 'both', range: 0, motion: 0, tier: 0, bars: 4, seed: 1 };
    expect(gate('reading', p, 4)).toBe(false);
    expect(gate('reading', p, 6)).toBe(true);
  });
});
