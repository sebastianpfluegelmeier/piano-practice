import { describe, expect, it } from 'vitest';
import { canon, mirror, modalMelody } from '../src/families/studies';
import { buildExercise } from '../src/engine';
import { makeRng } from '../src/rng';
import { emptyLibrary, newItem, exerciseOf } from '../src/curriculum';
import { emptySkill } from '../src/skill';

const d7 = (p: { letter: number; octave: number }) => p.octave * 7 + p.letter;

describe('Mikrokosmos-style studies', () => {
  it('canon: the follower plays the leader’s tune later (same intervals)', () => {
    for (let s = 0; s < 100; s++) {
      const p = canon.sample({ rng: makeRng(s + 1), keyWeight: () => 1 });
      const ex = buildExercise(canon, p, 80, s);
      const lead = ex.events.filter((e) => e.hand === p.leader && !e.tied);
      const fol = ex.events.filter((e) => e.hand !== p.leader && !e.tied);
      expect(fol.length).toBe(lead.length);
      lead.forEach((e, i) => {
        expect(fol[i].beat).toBeCloseTo(e.beat + p.delay);
        if (i > 0) expect(d7(fol[i].pitch) - d7(fol[i - 1].pitch)).toBe(d7(e.pitch) - d7(lead[i - 1].pitch));
      });
      for (const e of ex.events) if (!e.tied) expect(e.finger).toBeGreaterThanOrEqual(1), expect(e.finger).toBeLessThanOrEqual(5);
    }
  });

  it('mirror: contrary motion uses the same fingers in both hands and mirrored steps', () => {
    for (let s = 0; s < 60; s++) {
      const p = { ...mirror.sample({ rng: makeRng(s + 3), keyWeight: () => 1 }), motion: 'contrary' as const };
      const ex = buildExercise(mirror, p, 80, s);
      const R = ex.events.filter((e) => e.hand === 'R');
      const L = ex.events.filter((e) => e.hand === 'L');
      R.forEach((e, i) => {
        expect(L[i].finger).toBe(e.finger);
        if (i > 0) expect(d7(L[i].pitch) - d7(L[i - 1].pitch) + (d7(e.pitch) - d7(R[i - 1].pitch))).toBe(0);
      });
    }
  });

  it('modal: left hand stays low, melody in five-finger position, ends on an open fifth', () => {
    for (let s = 0; s < 100; s++) {
      const p = modalMelody.sample({ rng: makeRng(s + 5), keyWeight: () => 1 });
      const ex = buildExercise(modalMelody, p, 80, s);
      for (const e of ex.events) {
        if (e.hand === 'L') expect(e.midi).toBeLessThanOrEqual(64);
        else expect(e.finger).toBeGreaterThanOrEqual(1), expect(e.finger).toBeLessThanOrEqual(5);
      }
      // The mode's colour note is in the melody (the window always contains it).
      if (p.mode !== 'ionian') {
        const offs = { dorian: 1, phrygian: 2, lydian: 3, mixolydian: 4, aeolian: 5 } as Record<string, number>;
        const charPc = { dorian: 9, phrygian: 1, lydian: 6, mixolydian: 10, aeolian: 8 } as Record<string, number>;
        const tonicPc = (ex.events.find((e) => e.hand === 'L')!.midi % 12);
        void offs;
        const hits = ex.events.filter((e) => e.hand === 'R' && (((e.midi - tonicPc) % 12) + 12) % 12 === charPc[p.mode]).length;
        expect(hits, `${p.mode} colour note`).toBeGreaterThanOrEqual(1);
      }
      const last = ex.events.filter((e) => e.hand === 'L' && e.beat === ex.totalBeats - 4);
      expect(last.length).toBe(2);
      expect(last[1].midi - last[0].midi).toBe(7);
    }
  });

  it('first stage: simple variants only', () => {
    for (const f of ['canon', 'mirror', 'modal'] as const) {
      for (let s = 0; s < 20; s++) {
        const it = newItem(emptyLibrary('intermediate'), emptySkill(), f, makeRng(s + 11), 500 + s);
        const p = it.params as Record<string, unknown>;
        expect(['ionian', 'aeolian']).toContain(p.mode);
        expect(p.tier).toBe(0);
        if (f === 'canon') expect([p.delay, p.leader, p.interval]).toEqual([4, 'R', 'octave']);
        if (f === 'mirror') expect(p.motion).not.toBe('alternate');
        if (f === 'modal') expect(['drone', 'pulse']).toContain(p.lh);
        expect(exerciseOf(it).events.length).toBeGreaterThan(4);
      }
    }
  });
});
