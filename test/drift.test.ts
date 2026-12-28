import { it, expect } from 'vitest';
import { handMarks, timingMarks, TimingPass, type Onset } from '../src/drift';
import { makeRng } from '../src/rng';

const at = (step: number, xs: number[]): Onset[] => xs.map((x, i) => ({ beat: i * step, x }));
const short = (ms: ReturnType<typeof handMarks>) => ms.map((m) => `${m.single ? 'one' : 'all'} ${m.dir} ${m.strength} ${m.from}-${m.to}`);

it('notes in a row off the same way are one stretch; single slips are nothing', () => {
  expect(short(handMarks(at(1, [0, 1.3, 1.2, 1.5, 1.1, 0, 0]), 60, 'R'))).toEqual(['all late 1 1-4']);
  expect(short(handMarks(at(1, [-2, -1.8, -2.2, 0, 0, 1.4, 0, 2, 0]), 60, 'R'))).toEqual(['all early 2 0-2']);
  expect(handMarks(at(1, [0, 1.4, 0, -1.9, 0.2, 2.3, 0]), 60, 'R')).toEqual([]);
  // Two in a row are not a stretch, nor is a wobble to both sides.
  expect(handMarks(at(1, [0, 2, 2, 0, 0, 1.5, -1.5, 1.5, -1.5]), 60, 'R')).toEqual([]);
});

it('a seriously late note gets its own marker, also when it sticks out of a stretch', () => {
  expect(short(handMarks(at(1, [0, 0, 3.2, 0, 0]), 60, 'R'))).toEqual(['one late 3 2-2']);
  expect(short(handMarks(at(1, [1.2, 1.3, 1.1, 4, 1.2]), 60, 'R'))).toEqual(['all late 1 0-4', 'one late 3 3-3']);
  // All seriously late: one stretch, no markers in it.
  expect(short(handMarks(at(1, [3, 3.2, 2.8, 3.1]), 60, 'R'))).toEqual(['all late 3 0-3']);
});

it('one note in time does not cut a stretch, two do; so does the other direction', () => {
  expect(short(handMarks(at(1, [1.5, 1.5, 1.5, 0.1, 1.5, 1.5]), 60, 'R'))).toEqual(['all late 1 0-5']);
  expect(short(handMarks(at(1, [1.5, 1.5, 1.5, 0.1, 0, 1.5, 1.5, 1.5]), 60, 'R'))).toEqual(['all late 1 0-2', 'all late 1 5-7']);
  expect(short(handMarks(at(1, [1.5, 1.5, 1.5, -1.5, -1.5, -1.5]), 60, 'R'))).toEqual(['all late 1 0-2', 'all early 1 3-5']);
});

it('many notes a little behind, each still fine by itself, are a stretch; not when it is within the noise', () => {
  expect(short(handMarks(at(0.5, Array(8).fill(0.8)), 40, 'R'))).toEqual(['all late 1 0-3.5']);
  expect(handMarks(at(0.5, Array(5).fill(0.8)), 40, 'R')).toEqual([]);
  expect(handMarks(at(0.25, Array(16).fill(0.8)), 17, 'R')).toEqual([]);
});

it('fast notes: a stretch is at least about a beat', () => {
  expect(handMarks(at(0.25, [2, 2, 2, 0, 0]), 20, 'R')).toEqual([]);
  expect(short(handMarks(at(0.25, [2, 2, 2, 2, 0, 0]), 20, 'R'))).toEqual(['all late 2 0-0.75']);
});

it('what both hands do together is one mark, otherwise it says which hand', () => {
  const late = at(1, [1.5, 1.5, 1.5, 1.5]);
  const fine = at(1, [0, 0.1, 0, 0]);
  expect(timingMarks({ R: late, L: late }, 60).map((m) => m.hand)).toEqual(['both']);
  expect(timingMarks({ R: fine, L: late }, 60).map((m) => m.hand)).toEqual(['L']);
  expect(timingMarks({ R: late, L: at(1, [-1.5, -1.5, -1.5]) }, 60).map((m) => `${m.hand} ${m.dir}`)).toEqual(['R late', 'L early']);
});

it('growing note by note, a stretch once shown stays and keeps its start', () => {
  for (let seed = 1; seed < 60; seed++) {
    const r = makeRng(seed);
    let drift = 0;
    const list: Onset[] = Array.from({ length: 40 }, (_, i) => ({ beat: i / 2, x: (drift += (r() - 0.5) * 0.9) + (r() - 0.5) }));
    let starts: number[] = [];
    for (let n = 1; n <= list.length; n++) {
      const now = handMarks(list.slice(0, n), 50, 'R').filter((m) => !m.single).map((m) => m.from);
      expect(now.slice(0, starts.length)).toEqual(starts);
      starts = now;
    }
  }
});

it('steady playing with normal human spread gives almost no marks', () => {
  let marks = 0;
  for (let seed = 1; seed <= 200; seed++) {
    const r = makeRng(seed);
    const gauss = () => (r() + r() + r() + r() - 2) * 1.73; // about 1 sd
    const p = new TimingPass(50);
    for (let i = 0; i < 32; i++) p.add('R', i / 2, gauss() * 25);
    marks += p.marks().length;
  }
  expect(marks / 200).toBeLessThan(0.1);
});
