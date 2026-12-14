// What to practise next: items that are repeated until mastered, blocks of three,
// spaced review of mastered items, gradual unlocking and staged variants.
import type { Exercise, FamilyId, RunScores } from './types';
import { FAMILIES, familyById, generate, retempo, buildExercise, bpmFor } from './engine';
import { keyId, makeKey, keyAccidentals, type Key } from './theory';
import { PIECES, pieceById, sectionsOf, meterOf, type PieceData } from './pieces';
import { MODE_STAGE, METER_STAGE, type ModeName, type MeterId } from './families/studies';
import { keyWeightFn, ratingOf, targetDifficulty, INITIAL_RATING, type SkillState } from './skill';
import type { Rng } from './rng';

export const START_FAMILIES: FamilyId[] = ['scale', 'thumbUnder', 'chords', 'rhythm', 'reading', 'flashcards', 'piece'];
export const UNLOCK_ORDER: FamilyId[] = [
  'arpeggio', 'progression', 'coordination', 'mirror', 'modal', 'trill', 'canon', 'meter', 'thirds', 'slurs', 'independence', 'octaves', 'rotation', 'ricochet',
];
/** Mastered items needed per newly unlocked family. */
/** Masteries per unlock at the relaxed pace (see CHALLENGES for the others). */
export const UNLOCK_EVERY = 3;
export const BLOCK_SIZE = 3;
export const CLEAN_SCORE = 90;
export const CLEAN_NEEDED = 2;
/** Most runs of one exercise in a visit: 10, or 15 when a run is very short. */
export const MAX_ATTEMPTS = 10;
export const MAX_ATTEMPTS_SHORT = 15;
/** A run shorter than this counts as "very short" for the run limit. */
export const SHORT_RUN_SECONDS = 12;
/** A clean run at least this good below full tempo jumps straight to full tempo. */
export const EXCELLENT_SCORE = 95;
/** Runs scoring at least this much (and below clean) keep the current tempo. */
export const STAY_SCORE = 70;
/** Rough runs in a row before the tempo goes down. */
export const ROUGH_TO_SLOW = 2;
export const START_TEMPO = 0.9;
/** Pieces start lower: the first runs of a new section are partly sight-reading. */
export const PIECE_START_TEMPO = 0.7;
/** Default time box for one exercise (all its runs together), in seconds. */
export const ITEM_SECONDS = 180;
/** Most difficulty tempo may contribute (≈ 1.4× the family's reference speed). */
export const MAX_TEMPO_PART = 0.8;
export const REVIEW_DAYS = [1, 3, 7, 14, 30];

// ---------------------------------------------------------------- starting levels

/**
 * Where a player starts. Beginner is a foundation track (C major, whole/half/quarter notes,
 * C3–C5) that graduates into the normal track; intermediate is the normal track from the start;
 * advanced starts with everything unlocked and later stages. Intermediate turns into advanced
 * once every exercise type is unlocked.
 */
export type Entry = 'beginner' | 'intermediate' | 'advanced';
export interface Profile {
  entry: Entry;
  graduatedAt?: number;
  challenge?: Challenge;
}

/**
 * How hard the app pushes (per player). Stretch: how far above the player's level new exercises
 * are aimed (with a level − difficulty logistic of 0.7, +0.3 ≈ 40 % expected success, +0.7 ≈ 27 %,
 * +1.1 ≈ 17 %). Gain: how fast levels move. Speed: masteries count this many times for stages
 * (keys, hands together, sequence length). Unlock: masteries per new exercise type.
 */
export type Challenge = 'relaxed' | 'challenging' | 'tough';
export const CHALLENGES: Record<Challenge, { name: string; help: string; stretch: number; gain: number; speed: number; unlockEvery: number }> = {
  relaxed: { name: 'Relaxed', stretch: 0.3, gain: 1, speed: 1, unlockEvery: 3, help: 'Exercises slightly above your level; a new stage every 2 masteries, a new type every 3.' },
  challenging: { name: 'Challenging', stretch: 0.7, gain: 1.4, speed: 2, unlockEvery: 2, help: 'Clearly above your level; a new stage with every mastery, a new type every 2.' },
  tough: { name: 'Tough', stretch: 1.1, gain: 1.8, speed: 3, unlockEvery: 1, help: 'Well above your level: expect to struggle and to need many runs. Stages and types open fastest.' },
};
export const DEFAULT_CHALLENGE: Challenge = 'challenging';
export const challengeOf = (lib: Library): Challenge => lib.profile?.challenge ?? DEFAULT_CHALLENGE;
const pace = (lib: Library) => CHALLENGES[challengeOf(lib)];
export const ENTRY_NAMES: Record<Entry, string> = { beginner: 'Beginner', intermediate: 'Intermediate', advanced: 'Advanced' };
export const BEGINNER_START: FamilyId[] = ['rhythm', 'scale', 'chords', 'reading', 'flashcards'];
export const BEGINNER_UNLOCK: FamilyId[] = ['coordination', 'arpeggio', 'progression'];
/** Mastered beginner exercises before moving on to the normal (intermediate) track. */
export const GRADUATE_AFTER = 15;
/** Advanced players start as if they had mastered this many exercises of every type. */
export const ADVANCED_BONUS = 4;
/** Starting level per type, by entry. */
export const INITIAL_BY_ENTRY: Record<Entry, number> = { beginner: 0.8, intermediate: INITIAL_RATING, advanced: 3.0 };
/** Level of untouched types right after the beginner track. */
export const GRADUATE_RATING = 1.7;
/** Sight-reading: most notes per second by stage (≈ 56 BPM in long notes at first). */
export const READ_MAX_NPS = [0.75, 0.9, 1.1, 1.35, 1.6, 1.9, 2.3, 2.8];
/** Beginner tempo ceiling by stage (whole, half and quarter notes only). */
export const BASIC_MAX_BPM = [66, 72, 80];
const DAY = 86_400_000;

export interface Item {
  id: string;
  family: FamilyId;
  params: any;
  seed: number;
  title: string;
  subtitle: string;
  keyId: string;
  targetBpm: number;
  bpm: number; // current working tempo
  difficulty: number; // at target tempo
  status: 'learning' | 'mastered';
  streak: number; // clean passes in a row at target tempo
  attempts: number; // runs in the current learning phase
  bestScore: number;
  sig?: string; // content fingerprint, see signature()
  basic?: boolean; // beginner-track exercise
  rough?: number; // rough runs in a row at the current tempo
  timeSpent?: number; // seconds played in the current visit
  lastChance?: boolean;
  createdAt: number;
  masteredAt?: number;
  dueAt?: number; // next review (mastered) or retry (parked)
  intervalIdx: number; // index into REVIEW_DAYS
  reviews: number;
  lapses: number;
  parked?: boolean;
  reviewing?: boolean; // current visit is a review
}

export interface Block {
  family: FamilyId;
  category: string;
  slots: (string | null)[]; // item ids; null = generate when reached
  index: number;
}

export interface Session {
  block: Block | null;
  lastCategory?: string;
  lastFamily?: FamilyId;
  blocksDone: number;
  /** Exercises tab: every block comes from this family (undefined in the Training tab). */
  focus?: FamilyId;
  /** The exercise type last chosen in the Exercises tab (also while the Training tab is shown). */
  lastFocus?: FamilyId;
  /** Where the other tab left off, so switching tabs does not lose the place. */
  trainingBlock?: Block | null;
  focusBlock?: Block | null;
}

export interface Library {
  items: Item[];
  session: Session;
  profile?: Profile; // missing = intermediate (data from before starting levels existed)
}

export function emptyLibrary(entry: Entry = 'intermediate', challenge?: Challenge): Library {
  return { items: [], session: { block: null, blocksDone: 0 }, profile: { entry, ...(challenge ? { challenge } : {}) } };
}

export const entryOf = (lib: Library): Entry => lib.profile?.entry ?? 'intermediate';
/** Still on the beginner foundation track. */
export const isFoundation = (lib: Library) => entryOf(lib) === 'beginner' && !lib.profile?.graduatedAt;

// ---------------------------------------------------------------- unlocking

/** Mastered items; basic = true counts only beginner items, false only normal ones. */
export function masteredCount(lib: Library, f?: FamilyId, basic?: boolean): number {
  return lib.items.filter((i) => i.masteredAt !== undefined && (!f || i.family === f) && (basic === undefined || !!i.basic === basic)).length;
}

/** Masteries of the current track that drive stages (advanced players start ahead). */
export function stageMastered(lib: Library, f: FamilyId): number {
  const speed = pace(lib).speed;
  if (isFoundation(lib)) return masteredCount(lib, f, true) * speed;
  return masteredCount(lib, f, false) * speed + (entryOf(lib) === 'advanced' ? ADVANCED_BONUS : 0);
}

/** Unlocks in the current track: [list, number unlocked so far]. */
function track(lib: Library): { start: FamilyId[]; order: FamilyId[]; n: number; total: number; every: number } {
  const every = pace(lib).unlockEvery;
  if (isFoundation(lib)) {
    const total = masteredCount(lib, undefined, true);
    return { start: BEGINNER_START, order: BEGINNER_UNLOCK, n: Math.floor(total / every), total, every };
  }
  const total = masteredCount(lib, undefined, false);
  // After the beginner track, its types stay unlocked (they are the first unlocks of the normal track).
  const head = lib.profile?.graduatedAt ? BEGINNER_UNLOCK.length : 0;
  return { start: START_FAMILIES, order: UNLOCK_ORDER, n: head + Math.floor(total / every), total: total + head * every, every };
}

export function unlockedFamilies(lib: Library, unlockAll: boolean): FamilyId[] {
  const t = track(lib);
  if (isFoundation(lib)) return unlockAll ? [...t.start, ...t.order] : [...t.start, ...t.order.slice(0, t.n)];
  if (unlockAll || entryOf(lib) === 'advanced') return FAMILIES.map((f) => f.id);
  // Types already practised stay unlocked (e.g. when new types are added to the unlock order).
  const played = FAMILIES.map((f) => f.id).filter((f) => lib.items.some((i) => i.family === f && !i.basic));
  const list = [...t.start, ...t.order.slice(0, t.n)];
  return [...list, ...played.filter((f) => !list.includes(f))];
}

/** How many more masteries until the next family unlocks, and which one. */
export function nextUnlock(lib: Library): { family: FamilyId; remaining: number } | null {
  if (!isFoundation(lib) && entryOf(lib) === 'advanced') return null;
  const t = track(lib);
  if (t.n >= t.order.length) return null;
  return { family: t.order[t.n], remaining: t.every * (t.n + 1) - t.total };
}

/** Where the player is now: beginner track, intermediate, or advanced (everything unlocked). */
export function phaseOf(lib: Library): Entry {
  if (isFoundation(lib)) return 'beginner';
  if (entryOf(lib) === 'advanced') return 'advanced';
  return unlockedFamilies(lib, false).length >= FAMILIES.length ? 'advanced' : 'intermediate';
}

/** Mastered beginner exercises still needed before the normal track (null when not a beginner). */
export function graduationLeft(lib: Library): number | null {
  if (!isFoundation(lib)) return null;
  return Math.max(0, GRADUATE_AFTER - masteredCount(lib, undefined, true));
}

/** Move a beginner on to the normal track once enough is mastered. Returns true when it happened. */
export function maybeGraduate(lib: Library, skill: SkillState, now = Date.now()): boolean {
  if (graduationLeft(lib) !== 0) return false;
  lib.profile = { entry: 'beginner', graduatedAt: now };
  // Untouched types start a little below a fresh intermediate player; played ones keep their level.
  skill.initial = GRADUATE_RATING;
  for (const f of FAMILIES) if (skill.ratings[f.id] !== undefined) skill.ratings[f.id] = Math.max(skill.ratings[f.id]!, GRADUATE_RATING);
  // The next block is planned from the new track.
  const b = lib.session.block;
  if (b) b.slots = b.slots.map((id, i) => (i <= b.index ? id : null));
  return true;
}

export function available(lib: Library, enabled: FamilyId[], unlockAll: boolean): FamilyId[] {
  const u = unlockedFamilies(lib, unlockAll).filter((f) => enabled.includes(f));
  return u.length ? u : enabled.length ? enabled : START_FAMILIES;
}

// ---------------------------------------------------------------- staged variants

/** Every two masteries in a family open the next stage of variants. */
export const stageOf = (mastered: number) => Math.floor(mastered / 2);

const MAJOR_PATH = ['C', 'G', 'F', 'D', 'Bb', 'A', 'Eb', 'E', 'Ab', 'B', 'Db', 'F#'];
const MINOR_PATH = ['Am', 'Em', 'Dm', 'Bm', 'Gm', 'F#m', 'Cm', 'C#m', 'Fm', 'G#m', 'Bbm', 'Ebm'];

/** Keys open along the circle of fifths: two at first, one more per mastered item. */
export function allowedKeys(mastered: number): Set<string> {
  const n = Math.min(12, 2 + mastered);
  return new Set([...MAJOR_PATH.slice(0, n), ...MINOR_PATH.slice(0, Math.max(1, n - 2))]);
}

/** Chords per sequence: 2–3 at first, then 4, 6, 8. */
export const maxChords = (stage: number) => [3, 4, 6, 8][Math.min(3, stage)];

/** Shrink sequence length and root range to the stage instead of rejecting the sample. */
export function fitStage(f: FamilyId, p: any, mastered: number): any {
  const st = stageOf(mastered);
  if (f === 'chords') {
    const allowed = [2, 3, 4, 6, 8].filter((c) => c <= maxChords(st));
    return { ...p, count: allowed.includes(p.count) ? p.count : allowed[allowed.length - 1 - (p.seed % 2 && allowed.length > 1 ? 1 : 0)] };
  }
  if (f === 'progression') {
    const allowed = [2, 3, 4, 6, 8].filter((c) => c <= maxChords(st));
    return { ...p, length: allowed.includes(p.length) ? p.length : allowed[allowed.length - 1 - (p.seed % 2 && allowed.length > 1 ? 1 : 0)] };
  }
  if (f === 'canon' || f === 'mirror' || f === 'modal' || f === 'meter') {
    // Trim to the stage (most random draws would be rejected otherwise); the key stays gated.
    const modes = (Object.keys(MODE_STAGE) as ModeName[]).filter((m) => MODE_STAGE[m] <= st);
    const q: any = { ...p, mode: MODE_STAGE[p.mode as ModeName] <= st ? p.mode : modes[p.seed % modes.length], tier: Math.min(p.tier, st < 1 ? 0 : st < 3 ? 1 : 2), bars: st < 1 ? 4 : p.bars };
    if (f === 'canon') {
      q.delay = st < 1 ? 4 : st < 3 && p.delay === 1 ? 2 : p.delay;
      if (st < 2) {
        q.leader = 'R';
        q.interval = 'octave';
      }
    }
    if (f === 'mirror' && st < 2 && p.motion === 'alternate') q.motion = p.seed % 2 ? 'parallel' : 'contrary';
    if (f === 'meter') {
      const ms = (Object.keys(METER_STAGE) as MeterId[]).filter((m) => METER_STAGE[m] <= st);
      if (METER_STAGE[p.meter as MeterId] > st) q.meter = ms[p.seed % ms.length];
      if (st < 1 && p.lh === 'pulse') q.lh = 'drone';
    }
    if (f === 'modal') q.lh = st < 1 ? (p.seed % 2 ? 'drone' : 'pulse') : st < 2 && p.lh === 'ostinato8' ? 'ostinato' : p.lh;
    return q;
  }
  if (f === 'reading') {
    // Trim to the stage (most random draws would be rejected otherwise).
    const hands = p.hands === 'both' && st < 3 ? (p.seed % 2 ? 'R' : 'L') : p.hands;
    return {
      ...p,
      hands: hands === 'L' && st < 1 ? 'R' : hands,
      range: Math.min(p.range, st),
      motion: Math.min(p.motion, st < 1 ? 0 : st < 3 ? 1 : 2),
      tier: Math.min(p.tier, st < 2 ? 0 : st < 4 ? 1 : 2),
      bars: st < 2 ? 4 : p.bars,
    };
  }
  return p;
}

/** Does a sampled variant fit the learning stage? */
export function gate(f: FamilyId, p: any, mastered: number): boolean {
  const st = stageOf(mastered);
  if (p.key && !allowedKeys(mastered).has(keyId(p.key as Key))) return false;
  const hands: string | undefined = p.hands ?? p.pattern;
  if (hands) {
    if (st < 1 && !['R', 'L'].includes(hands)) return false;
    if (st < 2 && hands === 'russian') return false;
  }
  if (st < 2 && (p.art === 'staccato' || p.dyn === 'cresc' || p.contrast || p.comp || p.free)) return false;
  if (st < 1 && p.octaves === 2) return false;
  if (f === 'scale' && st < 1 && p.key?.mode === 'minor') return false;
  switch (f) {
    case 'arpeggio':
      if ((p.chord === 'dom7' && st < 1) || (p.chord === 'dim7' && st < 2)) return false;
      break;
    case 'thumbUnder':
      if (p.k > 2 + st) return false;
      break;
    case 'trill':
      if (p.pair > 2 + st || (p.burst === 8 && st < 1) || (p.burst === 6 && st < 2)) return false;
      break;
    case 'rotation':
      if (p.interval > 1 + st) return false;
      break;
    case 'independence':
      if (p.rhythm === 16 && st < 1) return false;
      break;
    case 'slurs':
      if (p.pair > 2 + st) return false;
      break;
    case 'ricochet':
      if ((p.rhythm === 'triplet' && st < 1) || (p.rhythm === 'sixteenths' && st < 2)) return false;
      break;
    case 'chords':
      if ((p.count ?? 8) > maxChords(st)) return false;
      if (p.tier > 1 + st || (p.inversion === 'led' && st < 1) || (['rootless', 'drop2'].includes(p.style) && st < 3)) return false;
      break;
    case 'progression':
      if (p.length > maxChords(st)) return false;
      if (p.level > 1 + st || (['rootless', 'drop2'].includes(p.style) && st < 3)) return false;
      break;
    case 'rhythm':
      if (p.tier > 1 + st || (p.lhPulse && st < 1) || (p.poly !== 'none' && st < 3)) return false;
      break;
    case 'canon':
    case 'mirror':
    case 'modal':
    case 'meter':
      if (MODE_STAGE[p.mode as ModeName] > st || p.tier > (st < 1 ? 0 : st < 3 ? 1 : 2) || (p.bars === 8 && st < 1)) return false;
      if (f === 'canon' && ((p.delay < 4 && st < 1) || (p.delay === 1 && st < 3) || ((p.leader === 'L' || p.interval === 'fifth') && st < 2))) return false;
      if (f === 'mirror' && p.motion === 'alternate' && st < 2) return false;
      if (f === 'meter' && (METER_STAGE[p.meter as MeterId] > st || (p.lh === 'pulse' && st < 1))) return false;
      if (f === 'modal' && ((p.lh === 'ostinato' && st < 1) || (p.lh === 'ostinato8' && st < 2))) return false;
      break;
    case 'reading':
      // No sharps or flats at first, then one more per stage.
      if (p.key && keyAccidentals(p.key as Key) > st) return false;
      if ((p.hands === 'L' && st < 1) || (p.hands === 'both' && st < 3)) return false;
      if (p.range > st || p.motion > (st < 1 ? 0 : st < 3 ? 1 : 2) || p.tier > (st < 2 ? 0 : st < 4 ? 1 : 2) || (p.bars === 8 && st < 2)) return false;
      break;
    case 'coordination': {
      const lhStage: Record<string, number> = { block: 0, rootFifth: 0, waltz: 1, alberti: 1, broken: 1, stride: 2 };
      if ((lhStage[p.lh] ?? 0) > st || p.rhTier > 1 + st) return false;
      break;
    }
  }
  return true;
}

// ---------------------------------------------------------------- beginner variants

const C_MAJOR = makeKey('C', 'major');
function hashOf(p: unknown): number {
  const str = JSON.stringify(p);
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) h = Math.imul(h ^ str.charCodeAt(i), 16777619) >>> 0;
  return h;
}

/**
 * Turn a random variant into its beginner version: C major (no sharps or flats), whole, half
 * and quarter notes only, both hands between C3 and C5, one hand at a time on the first stage.
 */
export function basicParams(f: FamilyId, p: any, st: number): any {
  const h = hashOf(p);
  const pickH = <T,>(xs: T[], shift = 0): T => xs[(h >>> shift) % xs.length];
  const hands = st < 1 ? (['R', 'L'] as const) : (['R', 'L', 'parallel'] as const);
  const count = st < 1 ? 2 : st < 2 ? pickH([2, 3], 5) : pickH([2, 3, 4], 5);
  const perBar = st < 1 ? 1 : p.perBar;
  switch (f) {
    case 'scale':
      return { key: C_MAJOR, pattern: pickH([...hands]), octaves: 1, art: 'legato', dyn: 'even', sub: pickH([0.5, 1], 3), basic: true };
    case 'arpeggio':
      return { key: C_MAJOR, chord: 'maj', grouping: 1, hands: pickH([...hands]), octaves: 1, basic: true };
    case 'rhythm':
      return { ...p, tier: 0, poly: 'none', melody: true, key: C_MAJOR, lhPulse: st >= 1 && !!p.lhPulse, basic: true };
    case 'coordination':
      return { ...p, key: C_MAJOR, lh: st < 1 ? 'block' : pickH(['block', 'rootFifth']), rhTier: 0, contrast: false, basic: true };
    case 'chords':
      return { ...p, tier: 1, count, key: C_MAJOR, style: 'triad', inversion: 'root', perBar, free: false, basic: true };
    case 'reading': {
      // Beginners stay between C3 and C5: the left hand reads the upper part of the bass staff.
      const hand = st < 1 ? 'R' : pickH(['R', 'L'] as const);
      return { ...p, key: C_MAJOR, hands: hand, range: hand === 'L' ? 0 : Math.min(p.range, st, 1), motion: Math.min(p.motion, st < 1 ? 0 : 1), tier: 0, bars: 4, basic: true };
    }
    case 'progression':
      return { ...p, key: C_MAJOR, level: 1, style: 'triad', length: count, perBar, comp: false, free: false, basic: true };
    default:
      return p;
  }
}

// ---------------------------------------------------------------- items

/** Fingerprint of what you actually play (notes, rhythm, chords), ignoring tempo. */
export function signature(ex: Exercise): string {
  const parts = [
    ...ex.events.map((e) => `${e.hand}${e.midi}@${e.beat.toFixed(3)}:${e.dur.toFixed(3)}${e.tied ? 't' : ''}`),
    ...(ex.slots ?? []).map((sl) => `s${sl.required.join('.')}@${sl.beat}`),
    ...(ex.labels ?? []).map((l) => l.text),
  ].join(',');
  let h = 5381;
  for (let i = 0; i < parts.length; i++) h = ((h * 33) ^ parts.charCodeAt(i)) >>> 0;
  return `${ex.family}:${h.toString(36)}`;
}

/** How many recent exercises of a type a new one must differ from. */
export const AVOID_RECENT = 8;

/**
 * Pieces are learned in order: the next section of the piece in progress, then the whole piece;
 * a new piece is chosen near the player's level. Practice tempo is lowered for pieces above it.
 */
/**
 * The player's level for pieces. Before the first piece run there is no rating of its own: start from
 * the measured levels of the other exercise types (those with a few runs), not from the default.
 */
export function pieceLevel(skill: SkillState): number {
  if ((skill.runs.piece ?? 0) > 0 || skill.ratings.piece !== undefined) return ratingOf(skill, 'piece');
  const measured = (Object.keys(skill.ratings) as FamilyId[]).filter((f) => f !== 'piece' && (skill.runs[f] ?? 0) >= 5);
  if (!measured.length) return ratingOf(skill, 'piece');
  return measured.reduce((sum, f) => sum + ratingOf(skill, f), 0) / measured.length;
}

function newPieceItem(lib: Library, skill: SkillState, rng: Rng, seed: number): Item {
  const fam = familyById('piece');
  const level = pieceLevel(skill);
  if (skill.ratings.piece === undefined) skill.ratings.piece = Math.round(level * 100) / 100;
  const mine = lib.items.filter((i) => i.family === 'piece');
  type Step = { from: number; to: number; hands?: 'R' | 'L' };
  const same = (i: Item, id: string, st: Step) => i.params.id === id && i.params.from === st.from && i.params.to === st.to && (i.params.hands ?? undefined) === st.hands;
  const done = (id: string, st: Step) => mine.some((i) => same(i, id, st) && i.masteredAt !== undefined);
  const pending = (id: string, st: Step) => mine.some((i) => same(i, id, st) && i.status === 'learning');
  const complete = (pc: PieceData) => done(pc.id, { from: 0, to: pc.bars }) || (sectionsOf(pc).length === 1 && done(pc.id, { from: sectionsOf(pc)[0][0], to: sectionsOf(pc)[0][1] }));
  const hasHand = (pc: PieceData, h: 0 | 1, a: number, b: number) => {
    const bpb = meterOf(pc).bpb * 480;
    return pc.n.some((n) => n[0] === h && n[5] >= a * bpb && n[5] < b * bpb);
  };
  // Above the player's level, a section is built up a little at a time (the additive method): bars
  // 1-2, then 1-4, 1-6, 1-8. Well above it, each new chunk comes first right hand alone, left hand
  // alone, then the growing passage hands together. Short bars (3/8, 2/4 at speed) grow by 4.
  const steps = (pc: PieceData, a: number, b: number): Step[] => {
    const gap = pc.grade - level;
    if (gap <= 0.2) return [{ from: a, to: b }];
    const chunk = meterOf(pc).bpb >= 2 ? 2 : 4;
    const out: Step[] = [];
    for (let c = a; c < b; c += chunk) {
      const end = Math.min(b, c + chunk);
      if (gap > 0.5) {
        if (hasHand(pc, 0, c, end)) out.push({ from: c, to: end, hands: 'R' });
        if (hasHand(pc, 1, c, end)) out.push({ from: c, to: end, hands: 'L' });
      }
      out.push({ from: a, to: end });
    }
    return out;
  };
  const nextOf = (pc: PieceData): Step | null => {
    const secs = sectionsOf(pc);
    for (const [a, b] of secs) {
      const st = steps(pc, a, b).find((x) => !done(pc.id, x));
      if (st) return pending(pc.id, st) ? null : st;
    }
    if (secs.length > 1 && !pending(pc.id, { from: 0, to: pc.bars })) return { from: 0, to: pc.bars };
    return null;
  };
  const target = targetDifficulty(skill, 'piece', rng, pace(lib).stretch);
  // The piece in progress (most recent first), else a new one close to the player's level (at most a
  // little above it: hands separately makes up the rest).
  const recent = [...mine].sort((a, b) => b.createdAt - a.createdAt).map((i) => pieceById(String(i.params.id)));
  let pc = recent.find((x): x is PieceData => !!x && !complete(x) && !!nextOf(x));
  if (!pc) {
    const open = PIECES.filter((x) => !complete(x) && nextOf(x));
    const fits = open.filter((x) => x.grade <= level + 0.6).sort((a, b) => Math.abs(a.grade - (level + 0.3)) - Math.abs(b.grade - (level + 0.3)));
    pc = fits.length ? fits[Math.floor(rng() * Math.min(2, fits.length))] : [...(open.length ? open : PIECES)].sort((a, b) => a.grade - b.grade)[0];
  }
  const st = nextOf(pc) ?? { from: sectionsOf(pc)[0][0], to: sectionsOf(pc)[0][1] };
  const { from, to } = st;
  const params = { id: pc.id, from, to, seed, ...(st.hands ? { hands: st.hands } : {}) };
  const s = fam.structural(params);
  // Slower than marked when the piece is above the player's level; never faster than marked.
  const bpm = Math.max(Math.round(pc.tempo * 0.5), Math.min(pc.tempo, bpmFor(fam, params, Math.min(0, target - s))));
  const ex = buildExercise(fam, params, bpm, seed);
  return {
    id: `${Date.now().toString(36)}-${Math.floor(Math.random() * 1e9).toString(36)}`,
    family: 'piece',
    params,
    seed,
    title: ex.title,
    subtitle: ex.subtitle,
    keyId: keyId(ex.key),
    targetBpm: ex.bpm,
    // New music is read, not drilled: start well below the target and let tempo-up close the gap.
    bpm: Math.max(fam.tempo.min, Math.round((ex.bpm * PIECE_START_TEMPO) / 2) * 2),
    difficulty: ex.difficulty,
    status: 'learning',
    streak: 0,
    attempts: 0,
    bestScore: 0,
    sig: signature(ex),
    createdAt: Date.now(),
    intervalIdx: 0,
    reviews: 0,
    lapses: 0,
  };
}

export function newItem(lib: Library, skill: SkillState, f: FamilyId, rng: Rng, seed: number): Item {
  if (f === 'piece') return newPieceItem(lib, skill, rng, seed);
  const fam = familyById(f);
  const basic = isFoundation(lib);
  const m = stageMastered(lib, f);
  const target = targetDifficulty(skill, f, rng, pace(lib).stretch);
  // Never hand out an exercise identical to a recent one of this type (or the one just played):
  // try other random variants until the notes differ.
  const recentItems = lib.items.filter((i) => i.family === f).sort((a, b) => b.createdAt - a.createdAt);
  const sigOf = (i: Item) => {
    if (i.sig) return i.sig;
    try {
      return signature(exerciseOf(i));
    } catch {
      return '';
    }
  };
  const recent = new Set(recentItems.slice(0, AVOID_RECENT).map(sigOf).filter(Boolean));
  const last = recentItems.length ? sigOf(recentItems[0]) : '';
  const sigP = (p: any) => signature(buildExercise(fam, p, 60, seed, { fingers: false }));
  const fresh = (p: any) => !recent.size || !recent.has(sigP(p));
  // Beginner variants are made by basicParams (hard limits); normal ones are gated by stage.
  const adjust = basic ? (p: any) => basicParams(f, p, stageOf(m)) : (p: any) => fitStage(f, p, m);
  const kw = keyWeightFn(skill, f);
  let g = generate(fam, target, seed, kw, (p) => (basic || gate(f, p, m)) && fresh(p), MAX_TEMPO_PART, adjust);
  if (recent.has(signature(g.exercise))) {
    // Nothing new within the stage. Normal track: allow any variant of the type rather than a repeat.
    // Beginner track: the set of variants is small, so only the one just played is avoided.
    g = basic
      ? generate(fam, target, seed, kw, (p) => !last || sigP(p) !== last, MAX_TEMPO_PART, adjust)
      : generate(fam, target, seed, kw, fresh, MAX_TEMPO_PART, adjust);
  }
  let ex = g.exercise;
  // Sight-reading: the speed of reading grows with the stage, not with the level.
  if (f === 'reading' && !basic) {
    const nps = READ_MAX_NPS[Math.min(READ_MAX_NPS.length - 1, stageOf(m))];
    const cap = Math.max(fam.tempo.min, Math.round((nps * 60) / fam.density(g.params) / 2) * 2);
    if (ex.bpm > cap) ex = buildExercise(fam, g.params, cap, seed);
  }
  let difficulty = ex.difficulty;
  if (basic) {
    const st = stageOf(m);
    const cap = BASIC_MAX_BPM[Math.min(BASIC_MAX_BPM.length - 1, st)];
    if (ex.bpm > cap) ex = buildExercise(fam, g.params, cap, seed);
    // The tempo formula is tuned for eighths and faster; slow beginner material would come out
    // below zero. Beginner difficulty instead grows with the stage and the structure (≈ 0.6–1.8),
    // leading up to where intermediate exercises start.
    difficulty = Math.round((0.3 + 0.35 * Math.min(3, st) + 0.4 * ex.structural) * 100) / 100;
  }
  const start = Math.max(fam.tempo.min, Math.round((ex.bpm * START_TEMPO) / 2) * 2);
  return {
    id: `${Date.now().toString(36)}-${Math.floor(Math.random() * 1e9).toString(36)}`,
    family: f,
    params: g.params,
    seed,
    title: ex.title,
    subtitle: ex.subtitle,
    keyId: keyId(ex.key),
    targetBpm: ex.bpm,
    bpm: start,
    difficulty,
    status: 'learning',
    streak: 0,
    attempts: 0,
    bestScore: 0,
    sig: signature(ex),
    basic: basic || undefined,
    createdAt: Date.now(),
    intervalIdx: 0,
    reviews: 0,
    lapses: 0,
  };
}

export function exerciseOf(item: Item): Exercise {
  return retempo(familyById(item.family), item.params, item.bpm, item.seed);
}

export type Outcome =
  | 'mastered' // second clean pass at target tempo
  | 'clean' // first clean pass at target tempo
  | 'faster' // passed below target, tempo goes up
  | 'stay' // OK run: same tempo
  | 'hold' // first rough run: one more try before slowing down
  | 'slower' // rough twice in a row, tempo goes down
  | 'parked' // too many attempts, comes back tomorrow
  | 'reviewed' // review passed, next review later
  | 'lapsed'; // review failed, back to learning

export interface Step {
  outcome: Outcome;
  done: boolean; // move on to the next slot
  ratingOutcome: number | null; // 0..1 fed into the level, null = no level change
  message: string;
}

const fmtDays = (d: number) => (d === 1 ? 'tomorrow' : `in ${d} days`);

/** Advance an item after a scored run. Mutates the item. */
export function applyRun(item: Item, ex: Exercise, sc: RunScores, passThreshold: number, budget = ITEM_SECONDS, now = Date.now()): Step {
  const step = applyRunInner(item, ex, sc, passThreshold, now);
  if (step.done || step.outcome === 'lapsed') {
    item.timeSpent = 0;
    item.lastChance = false;
    return step;
  }
  // Limits per visit: the playing time (Settings, default 3 min) and the number of runs
  // (10, or 15 for very short runs). Whichever comes first.
  const runSecs = (ex.totalBeats * 60) / ex.bpm;
  item.timeSpent = (item.timeSpent ?? 0) + runSecs;
  const runCap = runSecs < SHORT_RUN_SECONDS ? MAX_ATTEMPTS_SHORT : MAX_ATTEMPTS;
  const outOfRuns = item.attempts >= runCap;
  if (item.timeSpent >= budget || outOfRuns) {
    if (item.streak >= 1 && !item.lastChance) {
      item.lastChance = true;
      return { ...step, message: `${step.message} Time is almost up: one last run to master it.` };
    }
    item.parked = true;
    item.dueAt = now + DAY;
    item.attempts = 0;
    item.timeSpent = 0;
    item.lastChance = false;
    const why = outOfRuns ? `That was run ${runCap} of this one` : `Time is up for this one (${Math.round(budget / 60)} min)`;
    return { outcome: 'parked', done: true, ratingOutcome: item.streak >= 1 ? 0.5 : 0.3, message: `${why}. It comes back tomorrow at ${item.bpm} BPM.` };
  }
  return step;
}

function applyRunInner(item: Item, ex: Exercise, sc: RunScores, passThreshold: number, now: number): Step {
  const fam = familyById(item.family);
  const atTarget = ex.bpm >= item.targetBpm;
  const clean = sc.overall >= CLEAN_SCORE && sc.notes >= 90;
  // The "stay" band follows the pass mark from Settings (80 → runs from 70 keep the tempo).
  const stayScore = Math.min(STAY_SCORE, passThreshold - 10);
  item.bestScore = Math.max(item.bestScore, sc.overall);

  if (item.reviewing) {
    item.reviewing = false;
    item.reviews++;
    if (clean && atTarget) {
      item.intervalIdx = Math.min(REVIEW_DAYS.length - 1, item.intervalIdx + 1);
      const d = REVIEW_DAYS[item.intervalIdx];
      item.dueAt = now + d * DAY;
      return { outcome: 'reviewed', done: true, ratingOutcome: 1, message: `Still clean. Next review ${fmtDays(d)}.` };
    }
    item.lapses++;
    item.status = 'learning';
    item.streak = 0;
    item.attempts = 0;
    item.intervalIdx = 0;
    item.dueAt = undefined;
    item.bpm = Math.max(fam.tempo.min, Math.round((item.targetBpm * 0.9) / 2) * 2);
    return { outcome: 'lapsed', done: false, ratingOutcome: 0.3, message: `This one slipped. Back to learning it at ${item.bpm} BPM until it is clean twice.` };
  }

  item.attempts++;
  let step: Step;
  if (clean && atTarget) {
    item.streak++;
    if (item.streak >= CLEAN_NEEDED) {
      item.status = 'mastered';
      item.masteredAt ??= now;
      item.parked = false;
      item.intervalIdx = 0;
      item.dueAt = now + REVIEW_DAYS[0] * DAY;
      const effort = item.attempts <= 3 ? 1 : Math.max(0.55, 1 - (item.attempts - 3) * 0.08);
      return { outcome: 'mastered', done: true, ratingOutcome: effort, message: 'Mastered: two clean runs at full tempo. It comes back for review tomorrow.' };
    }
    step = { outcome: 'clean', done: false, ratingOutcome: null, message: `Clean at full tempo (${item.streak}/${CLEAN_NEEDED}). Once more.` };
  } else if (clean) {
    // Clean below full tempo: step up.
    item.streak = 0;
    item.rough = 0;
    // Excellent runs skip the ramp: three very good runs in a row master an exercise.
    item.bpm = sc.overall >= EXCELLENT_SCORE ? item.targetBpm : Math.min(item.targetBpm, Math.max(item.bpm + 2, Math.round((item.bpm * 1.06) / 2) * 2));
    step = {
      outcome: 'faster',
      done: false,
      ratingOutcome: null,
      message: item.bpm >= item.targetBpm ? `Clean. Straight to full tempo: ${item.bpm} BPM.` : `Clean. Tempo up to ${item.bpm} of ${item.targetBpm}.`,
    };
  } else if (sc.overall >= stayScore && sc.notes >= 80) {
    // Tolerance band: solid but not clean. Keep the tempo.
    item.streak = 0;
    item.rough = 0;
    step = {
      outcome: 'stay',
      done: false,
      ratingOutcome: null,
      message: `Solid. Staying at ${item.bpm} BPM; a clean run (${CLEAN_SCORE}+) ${atTarget ? 'counts toward mastering it' : 'moves the tempo up'}.`,
    };
  } else {
    item.streak = 0;
    item.rough = (item.rough ?? 0) + 1;
    if (item.rough >= ROUGH_TO_SLOW && item.bpm > fam.tempo.min) {
      item.rough = 0;
      item.bpm = Math.max(fam.tempo.min, Math.min(item.bpm - 2, Math.round((item.bpm * 0.95) / 2) * 2));
      step = { outcome: 'slower', done: false, ratingOutcome: null, message: `Two rough runs in a row. A bit slower: ${item.bpm} BPM.` };
    } else {
      step = { outcome: 'hold', done: false, ratingOutcome: null, message: `That one was rough. One more at ${item.bpm} BPM before slowing down.` };
    }
  }
  void now;
  return step;
}

/** Skip the current item: it comes back tomorrow, no level change. */
export function skipItem(item: Item, now = Date.now()) {
  item.reviewing = false;
  if (item.status === 'learning') {
    item.parked = true;
    item.attempts = 0;
  }
  item.dueAt = now + DAY;
}

/** How much "too easy" / "too hard" moves the player's level for that exercise type. */
export const LEVEL_NUDGE = 0.3;

/**
 * The player says the current exercise is too easy (+1) or too hard (-1): move their level for this
 * type by LEVEL_NUDGE and replace the exercise with a new one at the new level (same block slot).
 * Too easy counts the exercise as mastered. Too hard: an exercise with runs on it is parked for a
 * month (its history stays); an untouched one is dropped.
 */
export function rateDifficulty(lib: Library, skill: SkillState, item: Item, dir: 1 | -1, now = Date.now()): { before: number; after: number } {
  const f = item.family;
  const before = f === 'piece' ? pieceLevel(skill) : ratingOf(skill, f);
  const after = Math.max(0.3, Math.round((before + dir * LEVEL_NUDGE) * 100) / 100);
  skill.ratings[f] = after;
  if (dir > 0) {
    // Too easy counts as mastered (that also moves the type's stage on); review in a week.
    item.status = 'mastered';
    item.masteredAt ??= now;
    item.parked = false;
    item.reviewing = false;
    item.intervalIdx = 2;
    item.dueAt = now + REVIEW_DAYS[2] * DAY;
  } else if (item.attempts === 0 && item.status === 'learning' && item.bestScore === 0) lib.items = lib.items.filter((i) => i !== item);
  else {
    item.reviewing = false;
    if (item.status === 'learning') item.parked = true;
    item.dueAt = now + 30 * DAY;
  }
  const b = lib.session.block;
  if (b && b.slots[b.index] === item.id) b.slots[b.index] = null;
  return { before, after };
}

// ---------------------------------------------------------------- blocks

const CATEGORY_ORDER = ['Technique', 'Harmony', 'Rhythm', 'Reading', 'Studies', 'Pieces'];
const catOf = (f: FamilyId) => {
  const c = familyById(f).category;
  return c === 'Coordination' ? 'Rhythm' : c;
};

export function dueItems(lib: Library, f: FamilyId, now = Date.now()): Item[] {
  return lib.items
    .filter((i) => i.family === f && i.dueAt !== undefined && i.dueAt <= now && (i.status === 'mastered' || i.parked))
    .sort((a, b) => a.dueAt! - b.dueAt!);
}

export function planBlock(lib: Library, skill: SkillState, fams: FamilyId[], rng: Rng, now = Date.now()): Block {
  const s = lib.session;
  // Rotate categories: technique → harmony → rhythm/coordination.
  const start = s.lastCategory ? (CATEGORY_ORDER.indexOf(s.lastCategory) + 1) % CATEGORY_ORDER.length : 0;
  let pool: FamilyId[] = [];
  let category = CATEGORY_ORDER[start];
  for (let k = 0; k < CATEGORY_ORDER.length && !pool.length; k++) {
    category = CATEGORY_ORDER[(start + k) % CATEGORY_ORDER.length];
    pool = fams.filter((f) => catOf(f) === category);
  }
  if (!pool.length) {
    pool = fams;
    category = catOf(fams[0]);
  }
  const weights = pool.map((f) => {
    const last = skill.lastPlayed[f];
    let w = last === undefined ? 3 : 1 + Math.min((now - last) / 3.6e6, 72) / 24;
    w += 0.5 * Math.min(3, dueItems(lib, f, now).length);
    if (f === s.lastFamily && pool.length > 1) w *= 0.2;
    return w;
  });
  let r = rng() * weights.reduce((a, b) => a + b, 0);
  let family = pool[pool.length - 1];
  for (let i = 0; i < pool.length; i++) {
    r -= weights[i];
    if (r <= 0) {
      family = pool[i];
      break;
    }
  }
  // At most one review (or parked retry) per block, first as a warm-up; the rest is new material.
  const due = dueItems(lib, family, now);
  const slots: (string | null)[] = [];
  if (due.length) slots.push(due[0].id);
  while (slots.length < BLOCK_SIZE) slots.push(null);
  return { family, category, slots, index: 0 };
}

/** Item for the current slot, generating a new one if needed. */
export function currentItem(lib: Library, skill: SkillState, rng: Rng, seed: number): Item | null {
  const b = lib.session.block;
  if (!b) return null;
  const id = b.slots[b.index];
  let item = id ? lib.items.find((i) => i.id === id) : undefined;
  if (!item) {
    item = newItem(lib, skill, b.family, rng, seed);
    lib.items.push(item);
    b.slots[b.index] = item.id;
  } else if (item.status === 'mastered' && !item.reviewing && item.dueAt !== undefined && item.dueAt <= Date.now()) {
    item.reviewing = true;
    item.bpm = item.targetBpm;
  } else if (item.parked && item.status === 'learning') {
    item.parked = false;
  }
  return item;
}

/** Move to the next slot, or to a new block. Returns true when a new block started. */
export function advance(lib: Library, skill: SkillState, fams: FamilyId[], rng: Rng): boolean {
  const s = lib.session;
  if (s.block && s.block.index + 1 < s.block.slots.length) {
    s.block.index++;
    return false;
  }
  if (s.block) {
    s.lastCategory = s.block.category;
    s.lastFamily = s.block.family;
    s.blocksDone++;
  }
  s.block = planBlock(lib, skill, fams, rng);
  return true;
}

/** Ensure there is a usable block (e.g. after settings changed). */
export function ensureBlock(lib: Library, skill: SkillState, fams: FamilyId[], rng: Rng) {
  const b = lib.session.block;
  // A block in a locked family is allowed when the user picked it from Progress.
  if (!b || b.index >= b.slots.length) {
    lib.session.block = planBlock(lib, skill, fams, rng);
  }
}

export { ratingOf };
