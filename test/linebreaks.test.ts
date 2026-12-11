import { describe, it, expect } from 'vitest';
import { lineBreaks } from '../src/notation';

const sizes = (rows: number[][]) => rows.map((r) => r.length);
const uniform = (n: number, w = 100) => Array.from({ length: n }, () => w);

describe('line breaks', () => {
  it('8 bars that would greedily go 5 + 3 go 4 + 4', () => {
    expect(sizes(lineBreaks(uniform(8), 520))).toEqual([4, 4]);
  });
  it('keeps everything on one line when it fits', () => {
    expect(sizes(lineBreaks(uniform(8), 900))).toEqual([8]);
  });
  it('12 bars go 4 + 4 + 4 and 16 bars 4 × 4 when that needs no extra line', () => {
    expect(sizes(lineBreaks(uniform(12), 520))).toEqual([4, 4, 4]);
    expect(sizes(lineBreaks(uniform(16), 450))).toEqual([4, 4, 4, 4]);
  });
  it('no equal split without an extra line: as even as possible, longer lines first', () => {
    expect(sizes(lineBreaks(uniform(10), 420))).toEqual([4, 3, 3]);
    expect(sizes(lineBreaks(uniform(8), 320))).toEqual([3, 3, 2]);
  });
  it('every bar appears once, in order, and lines fit', () => {
    const w = [120, 300, 140, 160, 420, 130, 200, 180, 150, 260];
    for (const room of [450, 600, 800, 1200]) {
      const rows = lineBreaks(w, room);
      expect(rows.flat()).toEqual(w.map((_, i) => i));
      for (const r of rows) expect(r.reduce((a, m) => a + w[m], 0)).toBeLessThanOrEqual(room * 1.04 + (r.length === 1 ? Infinity : 0));
    }
  });
});
