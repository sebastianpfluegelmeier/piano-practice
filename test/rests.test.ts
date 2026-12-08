import { describe, expect, it } from 'vitest';
import { rhythmLine } from '../src/families/rhythm';
import { makeRng } from '../src/rng';

describe('rests in rhythm lines', () => {
  it('at most one beat of silence per bar and never a full beat of rest on beat 1', () => {
    for (let tier = 0; tier <= 4; tier++) {
      for (let s = 0; s < 300; s++) {
        const line = rhythmLine(makeRng(s + 1), tier, 4, 4, s % 2 === 0);
        for (let b = 0; b < 4; b++) {
          const inBar = line.filter((n) => n.off >= b * 4 - 1e-9 && n.off < (b + 1) * 4 - 1e-9);
          const sounding = inBar.reduce((a, n) => a + n.dur, 0);
          expect(4 - sounding).toBeLessThanOrEqual(1 + 1e-9);
          expect(inBar.some((n) => n.off < b * 4 + 1 - 1e-9)).toBe(true);
        }
      }
    }
  });
});
