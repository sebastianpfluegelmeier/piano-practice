import type { FamilyId, RunScores } from './types';
import { FAMILIES } from './engine';
import type { Rng } from './rng';

export interface KeyStat {
  n: number;
  avg: number; // EMA of overall score
}

export interface SkillState {
  ratings: Partial<Record<FamilyId, number>>;
  lastPlayed: Partial<Record<FamilyId, number>>;
  runs: Partial<Record<FamilyId, number>>;
  keyStats: Partial<Record<FamilyId, Record<string, KeyStat>>>;
  lastFamily?: FamilyId;
  /** Level of exercise types not played yet (depends on the starting level). */
  initial?: number;
}

export const INITIAL_RATING = 2.0;
/** How far above the current rating new exercises are aimed. */
export const STRETCH = 0.3;

export function emptySkill(): SkillState {
  return { ratings: {}, lastPlayed: {}, runs: {}, keyStats: {} };
}

export function ratingOf(s: SkillState, f: FamilyId): number {
  return s.ratings[f] ?? s.initial ?? INITIAL_RATING;
}

/** Chance of a clean pass when rating meets difficulty (logistic, scale 0.7). */
export function expected(rating: number, difficulty: number): number {
  return 1 / (1 + Math.exp(-(rating - difficulty) / 0.7));
}

/** Map a run score onto 0..1: 55 or below counts as a fail, 90+ as a full success. */
export function outcome(sc: RunScores): number {
  const base = Math.min(1, Math.max(0, (sc.overall - 55) / 35));
  return sc.notes < 90 ? Math.min(base, 0.4) : base;
}

export function updatedRating(rating: number, difficulty: number, sc: RunScores): number {
  const k = 0.6;
  const next = rating + k * (outcome(sc) - expected(rating, difficulty));
  return Math.max(0.5, Math.round(next * 100) / 100);
}

/** Move the level from a finished item (0..1 outcome) at the item's difficulty. */
export function applyOutcome(s: SkillState, f: FamilyId, difficulty: number, outcome: number, k = 0.6): { before: number; after: number } {
  const before = ratingOf(s, f);
  const next = before + k * (outcome - expected(before, difficulty));
  const after = Math.max(0.5, Math.round(next * 100) / 100);
  s.ratings[f] = after;
  return { before, after };
}

/** Bookkeeping for every run (activity, per-key scores). Levels change via applyOutcome. */
export function noteRun(s: SkillState, f: FamilyId, keyId: string, sc: RunScores, now = Date.now()) {
  s.lastPlayed[f] = now;
  s.runs[f] = (s.runs[f] ?? 0) + 1;
  s.lastFamily = f;
  const ks = (s.keyStats[f] ??= {});
  const k = (ks[keyId] ??= { n: 0, avg: 0 });
  k.avg = k.n === 0 ? sc.overall : 0.7 * k.avg + 0.3 * sc.overall;
  k.n++;
}

/** Legacy per-run update (kept for tests and comparisons). */
export function recordRun(s: SkillState, f: FamilyId, keyId: string, difficulty: number, sc: RunScores, now = Date.now()): { before: number; after: number } {
  const before = ratingOf(s, f);
  const after = updatedRating(before, difficulty, sc);
  noteRun(s, f, keyId, sc, now);
  s.ratings[f] = after;
  return { before, after };
}

/** Practise weaker and less-practised keys more often. */
export function keyWeightFn(s: SkillState, f: FamilyId) {
  const ks = s.keyStats[f] ?? {};
  return (keyId: string) => {
    const k = ks[keyId];
    if (!k) return 1.6;
    return 0.6 + Math.max(0, (90 - k.avg) / 40) + 1 / (1 + k.n);
  };
}

/** Pick the next family: stale and never-played families weigh more, repeats less. */
export function pickFamily(s: SkillState, enabled: FamilyId[], rng: Rng, now = Date.now()): FamilyId {
  const pool = FAMILIES.filter((f) => enabled.includes(f.id));
  if (!pool.length) return FAMILIES[0].id;
  const ws = pool.map((f) => {
    const last = s.lastPlayed[f.id];
    let w = last === undefined ? 3 : 1 + Math.min((now - last) / 3.6e6, 72) / 24;
    if (s.lastFamily === f.id) w *= 0.15;
    return w;
  });
  let r = rng() * ws.reduce((a, b) => a + b, 0);
  for (let i = 0; i < pool.length; i++) {
    r -= ws[i];
    if (r <= 0) return pool[i].id;
  }
  return pool[pool.length - 1].id;
}

export function targetDifficulty(s: SkillState, f: FamilyId, rng: Rng, stretch = STRETCH): number {
  return ratingOf(s, f) + stretch + (rng() - 0.5) * 0.6;
}
