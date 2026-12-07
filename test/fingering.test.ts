import { describe, expect, it } from 'vitest';
import { scaleFinger, arpFinger } from '../src/fingering';
import { makeKey } from '../src/theory';
import { buildExercise, familyById } from '../src/engine';

const run = (key: string, mode: 'major' | 'minor', hand: 'R' | 'L', octs: number) => {
  const k = makeKey(key, mode);
  const n = 7 * octs;
  return Array.from({ length: n + 1 }, (_, d) => scaleFinger(k, hand, d, d === 0, d === n));
};

describe('fingering', () => {
  it('C major two octaves', () => {
    expect(run('C', 'major', 'R', 2).join('')).toBe('123123412312345');
    expect(run('C', 'major', 'L', 2).join('')).toBe('543213214321321');
  });
  it('black-key scales', () => {
    expect(run('Bb', 'major', 'R', 1).join('')).toBe('41231234');
    expect(run('F#', 'major', 'L', 1).join('')).toBe('43213214');
    expect(run('Eb', 'minor', 'L', 2).join('')).toBe('214321321432132');
    expect(run('F', 'major', 'R', 2).join('')).toBe('123412312341234');
  });
  it('arpeggios', () => {
    const c = makeKey('C', 'major');
    expect([arpFinger(c, 'R', 0, true, false), arpFinger(c, 'R', 1, false, false), arpFinger(c, 'R', 2, false, false), arpFinger(c, 'R', 0, false, true)]).toEqual([1, 2, 3, 5]);
    const d = makeKey('D', 'major');
    expect(arpFinger(d, 'L', 1, false, false)).toBe(3);
    const ab = makeKey('Ab', 'major');
    expect(arpFinger(ab, 'R', 0, true, false)).toBe(4);
  });
  it('scale exercises carry fingers on every note', () => {
    const f = familyById('scale');
    const ex = buildExercise(f, { key: makeKey('Eb', 'major'), pattern: 'contrary', octaves: 2, art: 'legato', dyn: 'even', sub: 2 }, 80, 1);
    expect(ex.events.every((e) => typeof e.finger === 'number')).toBe(true);
    const rh = ex.events.filter((e) => e.hand === 'R').slice(0, 8).map((e) => e.finger).join('');
    expect(rh).toBe('31234123');
  });
});
