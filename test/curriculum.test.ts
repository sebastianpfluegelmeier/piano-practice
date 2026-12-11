import { describe, expect, it } from 'vitest';
import {
  newItem,
  emptyLibrary, planBlock, currentItem, advance, applyRun, exerciseOf, unlockedFamilies, nextUnlock,
  gate, allowedKeys, stageMastered, START_FAMILIES, BLOCK_SIZE, MAX_ATTEMPTS, type Library,
} from '../src/curriculum';
import { emptySkill } from '../src/skill';
import { makeRng } from '../src/rng';
import { FAMILIES } from '../src/engine';
import type { RunScores } from '../src/types';

const sc = (overall: number, notes = 100): RunScores => ({
  overall, notes, timing: overall, dynamics: overall, articulation: null, meanAbsMs: 10, tendencyMs: 0, syncMs: null,
  velocityCv: 0.05, matched: 10, missed: 0, extra: 0, passed: overall >= 80 && notes >= 90,
});

function fresh(): Library {
  return emptyLibrary();
}

describe('curriculum', () => {
  it('starts with the four starter families and blocks of three', () => {
    const lib = fresh();
    const skill = emptySkill();
    const fams = unlockedFamilies(lib, false);
    expect(fams).toEqual(START_FAMILIES);
    lib.session.block = planBlock(lib, skill, fams, makeRng(1));
    expect(lib.session.block.slots.length).toBe(BLOCK_SIZE);
    expect(lib.session.block.category).toBe('Technique');
  });

  it('repeats an item until two clean passes at full tempo', () => {
    const lib = fresh();
    const skill = emptySkill();
    const fams = unlockedFamilies(lib, false);
    lib.session.block = planBlock(lib, skill, fams, makeRng(2));
    const item = currentItem(lib, skill, makeRng(3), 42)!;
    expect(item.bpm).toBeLessThan(item.targetBpm);
    let guard = 0;
    let step;
    do {
      step = applyRun(item, exerciseOf(item), sc(95), 80);
      guard++;
    } while (!step.done && guard < 20);
    expect(step.outcome).toBe('mastered');
    expect(item.status).toBe('mastered');
    expect(item.dueAt! - Date.now()).toBeGreaterThan(23 * 3600e3);
  });

  it('slows down on a fail and parks after too many attempts', () => {
    const lib = fresh();
    const skill = emptySkill();
    lib.session.block = planBlock(lib, skill, unlockedFamilies(lib, false), makeRng(4));
    const item = currentItem(lib, skill, makeRng(5), 7)!;
    const bpm0 = item.bpm;
    const s0 = applyRun(item, exerciseOf(item), sc(50, 70), 80);
    expect(s0.outcome).toBe('hold');
    expect(item.bpm).toBe(bpm0);
    const s1 = applyRun(item, exerciseOf(item), sc(50, 70), 80);
    expect(s1.outcome).toBe('slower');
    expect(item.bpm).toBeLessThan(bpm0);
    let last = s1;
    let runs = 2;
    while (!last.done && runs < 20) {
      last = applyRun(item, exerciseOf(item), sc(50, 70), 80, 1e9);
      runs++;
    }
    expect(last.outcome).toBe('parked');
    expect(runs).toBeGreaterThanOrEqual(MAX_ATTEMPTS);
    expect(runs).toBeLessThanOrEqual(15);
  });

  it('reviews mastered items with growing intervals and lapses back to learning', () => {
    const lib = fresh();
    const skill = emptySkill();
    lib.session.block = planBlock(lib, skill, unlockedFamilies(lib, false), makeRng(6));
    const item = currentItem(lib, skill, makeRng(7), 9)!;
    item.bpm = item.targetBpm;
    applyRun(item, exerciseOf(item), sc(95), 80);
    applyRun(item, exerciseOf(item), sc(95), 80);
    expect(item.status).toBe('mastered');
    item.dueAt = Date.now() - 1;
    // next block in that family should include the review first
    lib.session.lastCategory = 'Rhythm';
    const b = planBlock(lib, { ...skill, lastPlayed: {} }, [item.family], makeRng(8));
    expect(b.slots[0]).toBe(item.id);
    lib.session.block = b;
    const again = currentItem(lib, skill, makeRng(9), 10)!;
    expect(again.reviewing).toBe(true);
    const r = applyRun(again, exerciseOf(again), sc(93), 80);
    expect(r.outcome).toBe('reviewed');
    expect(again.dueAt! - Date.now()).toBeGreaterThan(2.5 * 86400e3);
    again.dueAt = Date.now() - 1;
    lib.session.block = planBlock(lib, skill, [item.family], makeRng(10));
    const third = currentItem(lib, skill, makeRng(11), 12)!;
    const lapse = applyRun(third, exerciseOf(third), sc(70), 80);
    expect(lapse.outcome).toBe('lapsed');
    expect(third.status).toBe('learning');
    expect(lapse.done).toBe(false);
  });

  it('keeps the tempo for OK runs and only speeds up on clean ones', () => {
    const lib = fresh();
    const skill = emptySkill();
    lib.session.block = planBlock(lib, skill, unlockedFamilies(lib, false), makeRng(20));
    const item = currentItem(lib, skill, makeRng(21), 22)!;
    const bpm0 = item.bpm;
    expect(applyRun(item, exerciseOf(item), sc(82), 80).outcome).toBe('stay');
    expect(applyRun(item, exerciseOf(item), sc(72), 80).outcome).toBe('stay');
    expect(item.bpm).toBe(bpm0);
    // a rough run, then an OK one: no slow-down (rough runs must be consecutive)
    expect(applyRun(item, exerciseOf(item), sc(55), 80).outcome).toBe('hold');
    expect(applyRun(item, exerciseOf(item), sc(75), 80).outcome).toBe('stay');
    expect(applyRun(item, exerciseOf(item), sc(55), 80).outcome).toBe('hold');
    expect(item.bpm).toBe(bpm0);
    expect(applyRun(item, exerciseOf(item), sc(93), 80).outcome).toBe('faster');
    expect(item.bpm).toBeGreaterThan(bpm0);
  });

  it('unlocks one family per three masteries (relaxed)', () => {
    const lib = fresh();
    lib.profile = { entry: 'intermediate', challenge: 'relaxed' };
    for (let i = 0; i < 7; i++) lib.items.push({ masteredAt: 1 } as never);
    expect(unlockedFamilies(lib, false).length).toBe(START_FAMILIES.length + 2);
    expect(nextUnlock(lib)).toEqual({ family: 'coordination', remaining: 2 });
  });

  it('challenging (default) unlocks every two masteries and moves a stage per mastery', () => {
    const lib = fresh();
    for (let i = 0; i < 7; i++) lib.items.push({ masteredAt: 1, family: 'scale' } as never);
    expect(unlockedFamilies(lib, false).length).toBe(START_FAMILIES.length + 3);
    expect(nextUnlock(lib)).toEqual({ family: 'mirror', remaining: 1 });
    expect(stageMastered(lib, 'scale')).toBe(14);
    lib.profile = { entry: 'intermediate', challenge: 'relaxed' };
    expect(stageMastered(lib, 'scale')).toBe(7);
  });

  it('gates variants by stage', () => {
    expect(allowedKeys(0).has('C')).toBe(true);
    expect(allowedKeys(0).has('D')).toBe(false);
    const p = { key: { tonic: { letter: 0, acc: 0, octave: 4 }, mode: 'major' }, pattern: 'russian', octaves: 1, art: 'legato', dyn: 'even', sub: 2 };
    expect(gate('scale', p, 0)).toBe(false);
    expect(gate('scale', { ...p, pattern: 'R' }, 0)).toBe(true);
    expect(gate('scale', p, 4)).toBe(true);
  });

  it('cycles blocks through categories and generates playable items for every family', () => {
    const lib = fresh();
    const skill = emptySkill();
    const fams = FAMILIES.map((f) => f.id);
    const rng = makeRng(13);
    lib.session.block = planBlock(lib, skill, fams, rng);
    const cats: string[] = [];
    for (let k = 0; k < 9 * BLOCK_SIZE; k++) {
      const it = currentItem(lib, skill, rng, 100 + k)!;
      const ex = exerciseOf(it);
      expect(ex.events.length + (ex.slots?.length ?? 0)).toBeGreaterThan(0);
      if (lib.session.block!.index === 0) cats.push(lib.session.block!.category);
      advance(lib, skill, fams, rng);
    }
    expect(cats.slice(0, 3)).toEqual(['Technique', 'Harmony', 'Rhythm']);
  });
});

describe('chord sequences', () => {
  it('start with 2–3 chords on roots with few accidentals, then grow', async () => {
    const { newItem, exerciseOf, emptyLibrary } = await import('../src/curriculum');
    const { emptySkill } = await import('../src/skill');
    const lib = emptyLibrary();
    for (let k = 0; k < 20; k++) {
      const it = newItem(lib, emptySkill(), 'chords', makeRng(k), 500 + k);
      const ex = exerciseOf(it);
      expect(ex.labels!.length).toBeLessThanOrEqual(3);
      // Stage 0: keys C or G, simple major/minor triads that belong to the key, ending on the tonic.
      expect(['C', 'G']).toContain(ex.key.tonic.letter === 0 ? 'C' : 'G');
      for (const l of ex.labels!) expect(l.text).toMatch(/^([A-G]|F♯)m?$/);
      expect(ex.labels![ex.labels!.length - 1].roman).toBe('I');
    }
    // after 6 mastered chord items (stage 3) up to 8 chords and more roots are possible
    for (let i = 0; i < 6; i++) lib.items.push({ family: 'chords', masteredAt: 1, status: 'mastered' } as never);
    const counts = new Set<number>();
    for (let k = 0; k < 40; k++) counts.add(exerciseOf(newItem(lib, { ...emptySkill(), ratings: { chords: 6 } }, 'chords', makeRng(100 + k), 900 + k)).labels!.length);
    expect(Math.max(...counts)).toBeGreaterThan(4);
  });
  it('progressions start short too', async () => {
    const { newItem, exerciseOf, emptyLibrary } = await import('../src/curriculum');
    const { emptySkill } = await import('../src/skill');
    for (let k = 0; k < 15; k++) {
      const ex = exerciseOf(newItem(emptyLibrary(), emptySkill(), 'progression', makeRng(k), 50 + k));
      expect(ex.labels!.length).toBeLessThanOrEqual(3);
    }
  });
});

describe('time box', () => {
  it('moves on after the time budget, with one last chance when half-mastered', async () => {
    const { newItem, exerciseOf, emptyLibrary, applyRun } = await import('../src/curriculum');
    const { emptySkill } = await import('../src/skill');
    const it = newItem(emptyLibrary(), emptySkill(), 'scale', makeRng(3), 33);
    const ex = exerciseOf(it);
    const secs = (ex.totalBeats * 60) / ex.bpm;
    const budget = secs * 2.5;
    expect(applyRun(it, ex, sc(80), 80, budget).outcome).toBe('stay');
    expect(applyRun(it, ex, sc(80), 80, budget).outcome).toBe('stay');
    const last = applyRun(it, ex, sc(80), 80, budget);
    expect(last.outcome).toBe('parked');
    expect(last.done).toBe(true);
  });
  it('never loops exercises that repeat internally', async () => {
    const { autoReps, generate, familyById } = await import('../src/engine');
    const tu = generate(familyById('thumbUnder'), 2, 5).exercise;
    expect(autoReps(tu, familyById('thumbUnder').maxReps)).toBe(1);
    const sc4 = generate(familyById('scale'), 2, 5).exercise;
    const n = autoReps(sc4, familyById('scale').maxReps);
    expect(n * (sc4.totalBeats * 60) / sc4.bpm).toBeLessThanOrEqual(Math.max(30, (sc4.totalBeats * 60) / sc4.bpm));
  });
});

describe('run limits and early mastery', () => {
  it('three excellent runs master an exercise', async () => {
    const { newItem, exerciseOf, emptyLibrary, applyRun } = await import('../src/curriculum');
    const { emptySkill } = await import('../src/skill');
    const it = newItem(emptyLibrary(), emptySkill(), 'scale', makeRng(8), 88);
    expect(it.bpm).toBeLessThan(it.targetBpm);
    expect(applyRun(it, exerciseOf(it), sc(97), 80).outcome).toBe('faster');
    expect(it.bpm).toBe(it.targetBpm);
    expect(applyRun(it, exerciseOf(it), sc(96), 80).outcome).toBe('clean');
    expect(applyRun(it, exerciseOf(it), sc(96), 80).outcome).toBe('mastered');
  });
  it('caps long runs at 10 and very short runs at 15', async () => {
    const { newItem, exerciseOf, emptyLibrary, applyRun } = await import('../src/curriculum');
    const { emptySkill } = await import('../src/skill');
    const count = (secs: number) => {
      const it = newItem(emptyLibrary(), emptySkill(), 'scale', makeRng(9), 99);
      const ex = exerciseOf(it);
      const fake = { ...ex, totalBeats: (secs * ex.bpm) / 60 };
      let n = 0;
      let st;
      do {
        st = applyRun(it, fake, sc(80), 80, 1e9);
        n++;
      } while (!st.done && n < 30);
      return n;
    };
    expect(count(20)).toBe(10);
    expect(count(6)).toBe(15);
  });
});

describe('no repeats', () => {
  it('new exercises differ from the recent ones of the same type', async () => {
    const { newItem, emptyLibrary, signature, exerciseOf } = await import('../src/curriculum');
    const { emptySkill } = await import('../src/skill');
    for (const fam of ['scale', 'thumbUnder', 'chords', 'rhythm'] as const) {
      const lib = emptyLibrary();
      const sigs: string[] = [];
      for (let k = 0; k < 6; k++) {
        const it = newItem(lib, emptySkill(), fam, makeRng(k), 1000 + k);
        it.createdAt = k;
        lib.items.push(it);
        sigs.push(signature(exerciseOf(it)));
      }
      // consecutive items are never identical; mostly all distinct
      for (let k = 1; k < sigs.length; k++) expect(sigs[k], fam).not.toBe(sigs[k - 1]);
      expect(new Set(sigs).size, fam).toBeGreaterThanOrEqual(5);
    }
  });
});

describe('too easy / too hard', () => {
  it('moves the level for that type and replaces the exercise with an easier / harder one', async () => {
    const { emptyLibrary, currentItem, rateDifficulty, planBlock } = await import('../src/curriculum');
    const { emptySkill } = await import('../src/skill');
    const { makeRng } = await import('../src/rng');
    const avg = (dir: 1 | -1) => {
      let sum = 0;
      for (let s = 0; s < 30; s++) {
        const lib = emptyLibrary('intermediate');
        // A few mastered sight-reading exercises (stage 2 or so), level 1.3 as in real use.
        for (let k = 0; k < 2; k++) {
          const done = currentItemFor(lib, k);
          done.status = 'mastered';
          done.masteredAt = 1;
        }
        lib.session.block = null;
        const skill = { ...emptySkill(), ratings: { reading: 1.3 } };
        lib.session.block = { ...planBlock(lib, skill, ['reading'], makeRng(s)), family: 'reading' };
        const first = currentItem(lib, skill, makeRng(s + 1), s)!;
        const { before, after } = rateDifficulty(lib, skill, first, dir);
        expect(after).toBeCloseTo(before + dir * 0.3, 5);
        if (dir < 0) expect(lib.items).not.toContain(first);
        else expect(first.status).toBe('mastered');
        const next = currentItem(lib, skill, makeRng(s + 2), s + 100)!;
        expect(next.id).not.toBe(first.id);
        expect(next.family).toBe('reading');
        sum += next.difficulty;
      }
      return sum / 30;
    };
    expect(avg(-1)).toBeLessThan(avg(1) - 0.3);
  });
  function currentItemFor(lib: ReturnType<typeof import('../src/curriculum').emptyLibrary>, k: number) {
    const it = newItem(lib, emptySkill(), 'reading', makeRng(k + 50), k);
    lib.items.push(it);
    return it;
  }
});
