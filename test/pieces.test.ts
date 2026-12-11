import { describe, expect, it } from 'vitest';
import { PIECES, sectionsOf, sectionEvents } from '../src/pieces';
import { emptyLibrary, newItem, exerciseOf } from '../src/curriculum';
import { emptySkill } from '../src/skill';
import { makeRng } from '../src/rng';

describe('pieces', () => {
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
    const p = PIECES[0];
    const secs = sectionsOf(p);
    const seen: string[] = [];
    for (let k = 0; k < secs.length + 1; k++) {
      const it = newItem(lib, skill, 'piece', makeRng(k + 1), 100 + k);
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
