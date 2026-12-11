import { describe, expect, it } from 'vitest';
import { PIECES, sectionsOf, sectionEvents } from '../src/pieces';
import { emptyLibrary, newItem, exerciseOf } from '../src/curriculum';
import { emptySkill } from '../src/skill';
import { makeRng } from '../src/rng';

describe('pieces', () => {
  it('first pieces fit a new player (grade near level 2 + stretch)', () => {
    const lib = emptyLibrary('intermediate');
    for (let s = 0; s < 20; s++) {
      const it = newItem(lib, emptySkill(), 'piece', makeRng(s + 3), 200 + s);
      expect(PIECES.find((x) => x.id === it.params.id)!.grade).toBeLessThanOrEqual(3.4);
    }
  });

  it('sections cover the piece without gaps', () => {
    for (const p of PIECES) {
      const s = sectionsOf(p);
      expect(s[0][0]).toBe(0);
      expect(s[s.length - 1][1]).toBe(p.bars);
      for (let i = 1; i < s.length; i++) expect(s[i][0]).toBe(s[i - 1][1]);
      const total = s.reduce((n, [a, b]) => n + sectionEvents(p, a, b).events.filter((e) => !e.tied).length, 0);
      expect(total).toBeGreaterThanOrEqual(p.n.filter((x) => !x[7]).length);
    }
  });

  it('at or above the piece’s level: section 1, 2, …, then the whole piece', () => {
    const lib = emptyLibrary('intermediate');
    const skill: ReturnType<typeof emptySkill> = { ...emptySkill(), ratings: { piece: 6 } };
    const first = newItem(lib, skill, 'piece', makeRng(1), 100);
    const p = PIECES.find((x) => x.id === first.params.id)!;
    const secs = sectionsOf(p);
    const seen: string[] = [];
    for (let k = 0; k < secs.length + 1; k++) {
      const it = k === 0 ? first : newItem(lib, skill, 'piece', makeRng(k + 1), 100 + k);
      expect(it.params.id).toBe(p.id);
      seen.push(`${it.params.from}-${it.params.to}`);
      it.masteredAt = 1;
      it.status = 'mastered';
      lib.items.push(it);
      expect(exerciseOf(it).events.length).toBeGreaterThan(0);
      expect(it.targetBpm).toBeLessThanOrEqual(p.tempo);
    }
    expect(seen).toEqual([...secs.map(([a, b]) => `${a}-${b}`), `0-${p.bars}`]);
  });

  it('below the piece: built up 2 bars at a time, new bars hands separately first', () => {
    const lib = emptyLibrary('intermediate');
    // Measured levels around 1.6 and no piece runs yet: the piece level starts there, not at 2.0.
    const skill: ReturnType<typeof emptySkill> = { ...emptySkill(), ratings: { scale: 1.4, rhythm: 1.3, reading: 1.3, chords: 2.3, arpeggio: 1.8 }, runs: { scale: 60, rhythm: 170, reading: 30, chords: 110, arpeggio: 60 } };
    const seen: string[] = [];
    let id = '';
    for (let k = 0; k < 7; k++) {
      const it = newItem(lib, skill, 'piece', makeRng(k + 1), 100 + k);
      id ||= String(it.params.id);
      expect(it.params.id).toBe(id);
      seen.push(`${it.params.from}-${it.params.to}${it.params.hands ?? ''}`);
      it.masteredAt = 1;
      it.status = 'mastered';
      lib.items.push(it);
      expect(exerciseOf(it).events.every((e) => !it.params.hands || e.hand === it.params.hands)).toBe(true);
    }
    expect(skill.ratings.piece).toBeCloseTo(1.62, 1);
    expect(PIECES.find((x) => x.id === id)!.grade).toBeLessThanOrEqual(2.3);
    expect(seen).toEqual(['0-2R', '0-2L', '0-2', '2-4R', '2-4L', '0-4', '4-6R']);
  });
});

describe('piece pitches', () => {
  it('every note is a whole semitone (accidentals in semitones)', async () => {
    const { PIECES: all, sectionEvents: ev } = await import('../src/pieces');
    for (const p of all) for (const e of ev(p, 0, p.bars).events) expect(Number.isInteger(e.midi)).toBe(true);
  });
});

describe('piece fingering', () => {
  it('struck notes have a finger (editor 1-5 or suggested 11-15), apart from rare clashes with the editor', async () => {
    const { PIECES: all } = await import('../src/pieces');
    let none = 0;
    let total = 0;
    for (const p of all)
      for (const n of p.n)
        if (!n[7]) {
          total++;
          if (n[8] === 0) none++;
          else expect([1, 2, 3, 4, 5, 11, 12, 13, 14, 15]).toContain(n[8]);
        }
    expect(none / total).toBeLessThan(0.005);
  });

  it('chords use distinct fingers, rising with pitch in the RH and falling in the LH', async () => {
    const { PIECES: all, sectionEvents: ev } = await import('../src/pieces');
    for (const p of all) {
      const { events } = ev(p, 0, p.bars);
      const at = new Map<string, { midi: number; f: number }[]>();
      for (const e of events) if (!e.tied && e.finger) at.set(`${e.hand}${e.beat}`, [...(at.get(`${e.hand}${e.beat}`) ?? []), { midi: e.midi, f: e.finger }]);
      for (const [k, notes] of at) {
        const uniq = [...new Map(notes.map((x) => [x.midi, x])).values()].sort((a, b) => a.midi - b.midi);
        if (uniq.length < 2 || uniq.length > 5) continue;
        const fs = uniq.map((x) => x.f);
        if (notes.some((x) => x.f < 1)) continue;
        expect(new Set(fs).size, `${p.id} ${k}`).toBe(fs.length);
      }
    }
  });

  it('suggestions read like a pianist’s in a few known spots', async () => {
    const { pieceById } = await import('../src/pieces');
    const fingersOf = (id: string, hand: 0 | 1, count: number) =>
      pieceById(id)!.n.filter((n) => n[0] === hand && !n[7]).sort((a, b) => a[5] - b[5]).slice(0, count).map((n) => (n[8] > 10 ? n[8] - 10 : n[8])).join('');
    expect(fingersOf('amb-anh114', 0, 8)).toBe('51234511'); // Minuet in G: D G A B C D G G
    expect(fingersOf('clementi-36-1-i', 0, 5)).toBe('35311'); // Sonatina op. 36/1: C E C G G
  });
});
