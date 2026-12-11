import { describe, expect, it } from 'vitest';
import {
  emptyLibrary, newItem, exerciseOf, unlockedFamilies, maybeGraduate, phaseOf, graduationLeft, stageMastered, stageOf,
  BEGINNER_START, BEGINNER_UNLOCK, START_FAMILIES, GRADUATE_AFTER, INITIAL_BY_ENTRY, BASIC_MAX_BPM, nextUnlock,
  type Item, type Library,
} from '../src/curriculum';
import { emptySkill } from '../src/skill';
import { makeRng } from '../src/rng';
import { FAMILIES } from '../src/engine';
import type { FamilyId } from '../src/types';

function masterFake(lib: Library, f: FamilyId, basic: boolean, n: number) {
  for (let i = 0; i < n; i++) {
    lib.items.push({ id: `${f}-${basic}-${i}-${lib.items.length}`, family: f, params: {}, seed: 1, title: '', subtitle: '', keyId: 'C', targetBpm: 60, bpm: 60,
      difficulty: 1, status: 'mastered', streak: 2, attempts: 2, bestScore: 95, createdAt: 0, masteredAt: 1, dueAt: 9e15, intervalIdx: 0, reviews: 0, lapses: 0,
      basic: basic || undefined, sig: `fake-${lib.items.length}` } as Item);
  }
}

describe('beginner track', () => {
  const families = [...BEGINNER_START, ...BEGINNER_UNLOCK];

  it('only uses whole, half and quarter notes in C major between C3 and about E5', () => {
    for (const stageMasteries of [0, 2, 4]) {
      for (const f of families) {
        for (let s = 0; s < 25; s++) {
          const lib = emptyLibrary('beginner');
          masterFake(lib, f, true, stageMasteries);
          const skill = { ...emptySkill(), initial: INITIAL_BY_ENTRY.beginner };
          const it = newItem(lib, skill, f, makeRng(s + 1), 1000 + s * 7);
          expect(it.basic).toBe(true);
          const ex = exerciseOf(it);
          expect(ex.key.tonic.acc).toBe(0);
          expect(ex.key.mode).toBe('major');
          expect(it.targetBpm).toBeLessThanOrEqual(BASIC_MAX_BPM[Math.min(2, stageOf(stageMastered(lib, f)))]);
          for (const e of ex.events) {
            expect(e.pitch.acc, `${f} accidental`).toBe(0);
            expect(e.midi, `${f} ${e.midi} too low`).toBeGreaterThanOrEqual(48);
            expect(e.midi, `${f} ${e.midi} too high`).toBeLessThanOrEqual(77);
            expect(Math.abs(e.beat - Math.round(e.beat)), `${f} off-beat onset`).toBeLessThan(1e-6);
            expect(e.dur, `${f} short note`).toBeGreaterThanOrEqual(1 - 1e-6);
            expect(e.tuplet).toBeUndefined();
          }
          if (stageMasteries === 0) {
            // First stage: one hand at a time, except chords (bass + triad) and the coordination exercise.
            if (['scale', 'arpeggio'].includes(f)) expect(new Set(ex.events.map((e) => e.hand)).size).toBe(1);
          }
        }
      }
    }
  });

  it('starts with three types, unlocks the rest, then graduates to intermediate', () => {
    const lib = emptyLibrary('beginner');
    const skill = { ...emptySkill(), initial: INITIAL_BY_ENTRY.beginner };
    expect(unlockedFamilies(lib, false)).toEqual(BEGINNER_START);
    expect(phaseOf(lib)).toBe('beginner');
    masterFake(lib, 'scale', true, 9);
    expect(unlockedFamilies(lib, false)).toEqual([...BEGINNER_START, ...BEGINNER_UNLOCK]);
    expect(graduationLeft(lib)).toBe(GRADUATE_AFTER - 9);
    expect(maybeGraduate(lib, skill)).toBe(false);
    masterFake(lib, 'rhythm', true, GRADUATE_AFTER - 9);
    skill.ratings.scale = 1.2;
    expect(maybeGraduate(lib, skill)).toBe(true);
    expect(phaseOf(lib)).toBe('intermediate');
    expect(skill.ratings.scale).toBeGreaterThanOrEqual(1.7);
    // Intermediate start plus the beginner types; the normal stages start from zero.
    const u = unlockedFamilies(lib, false);
    for (const f of [...START_FAMILIES, ...BEGINNER_UNLOCK]) expect(u).toContain(f);
    expect(u.length).toBe(START_FAMILIES.length + BEGINNER_UNLOCK.length);
    expect(stageMastered(lib, 'scale')).toBe(0);
    const it = newItem(lib, skill, 'scale', makeRng(3), 77);
    expect(it.basic).toBeUndefined();
    // Further unlocks follow the normal order.
    expect(nextUnlock(lib)?.family).toBe('mirror');
    masterFake(lib, 'scale', false, 21);
    expect(unlockedFamilies(lib, false).length).toBe(FAMILIES.length);
    expect(phaseOf(lib)).toBe('advanced');
  });

  it('advanced starts with everything unlocked and later stages', () => {
    const lib = emptyLibrary('advanced');
    expect(unlockedFamilies(lib, false).length).toBe(FAMILIES.length);
    expect(phaseOf(lib)).toBe('advanced');
    expect(stageOf(stageMastered(lib, 'scale'))).toBe(2);
    expect(nextUnlock(lib)).toBeNull();
  });

  it('old data without a profile behaves like intermediate', () => {
    const lib = emptyLibrary();
    delete lib.profile;
    expect(unlockedFamilies(lib, false)).toEqual(START_FAMILIES);
    expect(phaseOf(lib)).toBe('intermediate');
  });
});
