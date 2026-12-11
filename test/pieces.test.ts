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

  it('learns a piece in order: section 1, 2, …, then the whole piece', () => {
    const lib = emptyLibrary('intermediate');
    const skill = emptySkill();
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
});

describe('piece pitches', () => {
  it('every note is a whole semitone (accidentals in semitones)', async () => {
    const { PIECES: all, sectionEvents: ev } = await import('../src/pieces');
    for (const p of all) for (const e of ev(p, 0, p.bars).events) expect(Number.isInteger(e.midi)).toBe(true);
  });
});
