import type { Idea } from './ideas';
import { emptyFlash, type FlashState } from './flashcards';
// IndexedDB persistence (runs + key/value state) with an in-memory fallback.
import type { FamilyId, RunRecord } from './types';
import { emptySkill, type SkillState } from './skill';
import type { LoudnessModel } from './miccalib';
import { emptyLibrary, type Entry, type Library } from './curriculum';

export type MetronomeSound = 'browser' | 'note' | 'own';

export interface Settings {
  theme: 'system' | 'light' | 'dark';
  latencyMs: number;
  enabled: FamilyId[];
  hints: boolean;
  metronome: number; // 0..1
  /** Metronome from this device, a high note of the piano, or the piano's own metronome. */
  metronomeSound: MetronomeSound;
  /** `latencyMs` belongs to the metronome sound in use; the others keep theirs here. */
  latencyBy: Partial<Record<MetronomeSound, number>>;
  /** Beat numbers of the piano's metronome (see BEAT_SHIFTS), when the piano does not tell. */
  beatShift: number;
  /** Measured loudness per velocity of this piano (device setting), see miccalib.ts. */
  loudness: LoudnessModel | null;
  inputId: string;
  outputId: string;
  passThreshold: number;
  unlockAll: boolean;
  fingers: boolean;
  /** Finger numbers on every note, or only where the hand changes position. */
  fingerMode: 'changes' | 'all';
  liveFeedback: boolean;
  autoContinue: boolean; // good runs flow into the next one (up to 3) // hints (wrong, early, late, loud, soft) while playing
  reps: 'auto' | 1 | 2 | 4;
  minutesPerItem: number;
  /** On-screen keyboard under the controls. */
  keyboard: boolean;
  /** Families that existed when this player's settings were last saved; any newer one starts enabled. */
  known?: FamilyId[];
}

/** The families before the enabled list started tracking new ones. */
const ORIGINAL_FAMILIES: FamilyId[] = ['scale', 'arpeggio', 'thumbUnder', 'thirds', 'ricochet', 'octaves', 'trill', 'rotation', 'independence', 'slurs', 'chords', 'progression', 'rhythm', 'coordination'];

/** Turn on families added since the settings were saved (they could not have been switched off). */
export function enableNewFamilies(s: Settings, all: FamilyId[]): Settings {
  const known = s.known ?? ORIGINAL_FAMILIES;
  const fresh = all.filter((f) => !known.includes(f));
  return { ...s, enabled: [...new Set([...s.enabled, ...fresh])], known: [...all] };
}

export const DEFAULT_SETTINGS: Settings = {
  theme: 'system',
  latencyMs: 0,
  enabled: ['scale', 'arpeggio', 'thumbUnder', 'thirds', 'ricochet', 'octaves', 'trill', 'rotation', 'independence', 'slurs', 'chords', 'progression', 'rhythm', 'coordination'],
  hints: true,
  metronome: 0.6,
  metronomeSound: 'browser',
  latencyBy: {},
  beatShift: -1,
  loudness: null,
  inputId: 'all',
  outputId: 'synth',
  passThreshold: 80,
  unlockAll: false,
  fingers: true,
  fingerMode: 'changes',
  liveFeedback: true,
  autoContinue: true,
  reps: 'auto',
  minutesPerItem: 3,
  keyboard: true,
};

/** Settings that belong to a player; the rest (MIDI, latency, sound, theme) belong to the device. */
export const USER_KEYS = ['enabled', 'known', 'passThreshold', 'unlockAll', 'reps', 'minutesPerItem', 'fingers', 'fingerMode', 'hints', 'liveFeedback', 'autoContinue'] as const;
type UserPrefs = Partial<Pick<Settings, (typeof USER_KEYS)[number]>>;
const userPart = (s: Partial<Settings>): UserPrefs => Object.fromEntries(USER_KEYS.filter((k) => k in s).map((k) => [k, s[k]])) as UserPrefs;

// ---------------------------------------------------------------- users

export interface UserProfile {
  id: string;
  name: string;
  createdAt: number;
}
export interface Users {
  current: string;
  list: UserProfile[];
}
/** The first player keeps the original storage keys, so data from before users existed is theirs. */
export const DEFAULT_USER = 'default';
const keyFor = (name: string, uid: string) => (uid === DEFAULT_USER ? name : `${name}@${uid}`);

export async function loadUsers(): Promise<Users> {
  const u = await getKV<Users | null>('users', null);
  if (u && u.list?.length) {
    if (!u.list.some((x) => x.id === u.current)) u.current = u.list[0].id;
    return u;
  }
  const fresh: Users = { current: DEFAULT_USER, list: [{ id: DEFAULT_USER, name: 'Player 1', createdAt: Date.now() }] };
  await setKV('users', fresh);
  return fresh;
}

export async function saveUsers(u: Users) {
  await setKV('users', u);
}

/** Add a player with an empty history at the given starting level. */
export async function createUser(users: Users, name: string, entry: Entry, initialRating: number): Promise<UserProfile> {
  const p: UserProfile = { id: `u${Date.now().toString(36)}${Math.floor(Math.random() * 1e4).toString(36)}`, name, createdAt: Date.now() };
  users.list.push(p);
  await saveUsers(users);
  await setKV(keyFor('library', p.id), emptyLibrary(entry));
  await setKV(keyFor('skill', p.id), { ...emptySkill(), initial: initialRating });
  await setKV(`prefs@${p.id}`, userPart(DEFAULT_SETTINGS));
  return p;
}

/** Delete a player's runs, levels and exercises (the profile entry stays). */
export async function clearUserData(uid: string) {
  for (const name of ['library', 'skill', 'flash', 'ideas']) await delKV(keyFor(name, uid));
  mem.runs = mem.runs.filter((r) => (r.user ?? DEFAULT_USER) !== uid);
  const all = await tx<RunRecord[]>('runs', 'readonly', (s) => s.getAll());
  for (const r of all ?? []) if ((r.user ?? DEFAULT_USER) === uid) await tx('runs', 'readwrite', (s) => s.delete(r.id));
}

export async function deleteUser(users: Users, uid: string) {
  if (users.list.length <= 1) throw new Error('The last player cannot be deleted');
  await clearUserData(uid);
  await delKV(`prefs@${uid}`);
  users.list = users.list.filter((x) => x.id !== uid);
  if (users.current === uid) users.current = users.list[0].id;
  await saveUsers(users);
}

const DB = 'piano-practice';
let dbp: Promise<IDBDatabase | null> | null = null;
const mem = { runs: [] as RunRecord[], kv: new Map<string, unknown>() };

function open(): Promise<IDBDatabase | null> {
  if (dbp) return dbp;
  dbp = new Promise((resolve) => {
    try {
      const req = indexedDB.open(DB, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains('runs')) db.createObjectStore('runs', { keyPath: 'id' }).createIndex('ts', 'ts');
        if (!db.objectStoreNames.contains('kv')) db.createObjectStore('kv');
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
  return dbp;
}

function tx<T>(store: string, mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T | undefined> {
  return open().then(
    (db) =>
      new Promise((resolve) => {
        if (!db) return resolve(undefined);
        try {
          const req = fn(db.transaction(store, mode).objectStore(store));
          req.onsuccess = () => resolve(req.result);
          req.onerror = () => resolve(undefined);
        } catch {
          resolve(undefined);
        }
      }),
  );
}

export async function getKV<T>(key: string, fallback: T): Promise<T> {
  const v = await tx<unknown>('kv', 'readonly', (s) => s.get(key));
  if (v === undefined) return (mem.kv.get(key) as T) ?? fallback;
  return v as T;
}

export async function setKV(key: string, value: unknown) {
  mem.kv.set(key, value);
  await tx('kv', 'readwrite', (s) => s.put(structuredClone(value), key));
}

export async function delKV(key: string) {
  mem.kv.delete(key);
  await tx('kv', 'readwrite', (s) => s.delete(key));
}

export async function addRun(r: RunRecord) {
  mem.runs.push(r);
  await tx('runs', 'readwrite', (s) => s.put(r));
}

/** Runs of one player (all players when uid is omitted). */
export async function allRuns(uid?: string): Promise<RunRecord[]> {
  const v = await tx<RunRecord[]>('runs', 'readonly', (s) => s.getAll());
  return (v ?? mem.runs).filter((r) => uid === undefined || (r.user ?? DEFAULT_USER) === uid).sort((a, b) => a.ts - b.ts);
}

export async function loadSettings(uid: string): Promise<Settings> {
  const s = await getKV<Partial<Settings> & { v?: number }>('settings', {});
  // v2: the default time per exercise went from 2 to 3 minutes.
  if ((s.v ?? 1) < 2) {
    if (s.minutesPerItem === 2) s.minutesPerItem = 3;
    s.v = 2;
  }
  // The piano's drum sounds (which the FP-10 does not play) became one high note.
  const old = s as { metronomeSound?: string; latencyOther?: number | null; metronomeVia?: string };
  if (old.metronomeSound && !['browser', 'note', 'own'].includes(old.metronomeSound)) {
    s.metronomeSound = 'note';
    s.latencyBy = { note: s.latencyMs ?? 0, ...(typeof old.latencyOther === 'number' ? { browser: old.latencyOther } : {}) };
  }
  delete old.latencyOther;
  delete old.metronomeVia;
  // Player settings; the first player falls back to the old shared settings.
  const prefs = await getKV<UserPrefs | null>(`prefs@${uid}`, null);
  return { ...DEFAULT_SETTINGS, ...s, ...(prefs ?? (uid === DEFAULT_USER ? userPart(s) : {})) };
}

export async function saveSettings(s: Settings, uid: string) {
  await setKV('settings', s);
  await setKV(`prefs@${uid}`, userPart(s));
}

export async function loadSkill(uid: string): Promise<SkillState> {
  return { ...emptySkill(), ...(await getKV<Partial<SkillState>>(keyFor('skill', uid), {})) };
}

export async function saveSkill(s: SkillState, uid: string) {
  await setKV(keyFor('skill', uid), s);
}

export async function loadIdeas(uid: string): Promise<Idea[]> {
  return getKV<Idea[]>(keyFor('ideas', uid), []);
}

export async function saveIdeas(ideas: Idea[], uid: string) {
  await setKV(keyFor('ideas', uid), ideas);
}

export async function loadFlash(uid: string): Promise<FlashState> {
  return { ...emptyFlash(), ...(await getKV<Partial<FlashState>>(keyFor('flash', uid), {})) };
}

export async function saveFlash(f: FlashState, uid: string) {
  await setKV(keyFor('flash', uid), f);
}

export async function loadLibrary(uid: string): Promise<Library> {
  const l = await getKV<Partial<Library>>(keyFor('library', uid), {});
  const e = emptyLibrary();
  return { items: l.items ?? e.items, session: { ...e.session, ...(l.session ?? {}) }, profile: l.profile ?? e.profile };
}

export async function saveLibrary(l: Library, uid: string) {
  await setKV(keyFor('library', uid), l);
}

export interface ExportFile {
  app: 'piano-practice';
  version: 1 | 2 | 3;
  exportedAt: string;
  settings: Settings;
  skill: SkillState;
  library?: Library;
  runs: RunRecord[];
  /** v3: every player. */
  users?: Users;
  players?: Record<string, { skill: SkillState; library: Library; prefs: UserPrefs; flash?: FlashState; ideas?: Idea[] }>;
}

/** Backup of every player (v3). The top-level skill/library are the current player's, for older readers. */
export async function exportAll(settings: Settings, users: Users): Promise<ExportFile> {
  const players: NonNullable<ExportFile['players']> = {};
  for (const u of users.list) {
    players[u.id] = { skill: await loadSkill(u.id), library: await loadLibrary(u.id), prefs: userPart(await loadSettings(u.id)), flash: await loadFlash(u.id), ideas: await loadIdeas(u.id) };
  }
  const cur = players[users.current];
  return {
    app: 'piano-practice', version: 3, exportedAt: new Date().toISOString(), settings,
    skill: cur.skill, library: cur.library, runs: await allRuns(), users, players,
  };
}

/**
 * v3 backups replace everything (all players). Older backups (one player) replace only the
 * current player's data. Returns a short description of what was imported.
 */
export async function importAll(data: ExportFile, users: Users): Promise<string> {
  if (data?.app !== 'piano-practice' || !Array.isArray(data.runs)) throw new Error('Not a piano-practice export');
  if (data.version === 3 && data.users && data.players) {
    await clearAll();
    await setKV('settings', data.settings);
    await saveUsers(data.users);
    for (const [uid, p] of Object.entries(data.players)) {
      await saveSkill(p.skill, uid);
      await saveLibrary(p.library, uid);
      await setKV(`prefs@${uid}`, p.prefs);
      if (p.flash) await saveFlash(p.flash, uid);
      if (p.ideas) await saveIdeas(p.ideas, uid);
    }
    for (const r of data.runs) await addRun(r);
    return `${data.users.list.length} player${data.users.list.length === 1 ? '' : 's'}, ${data.runs.length} runs`;
  }
  const uid = users.current;
  await clearUserData(uid);
  await saveSkill(data.skill, uid);
  if (data.library) await saveLibrary(data.library, uid);
  await setKV(`prefs@${uid}`, userPart(data.settings ?? {}));
  for (const r of data.runs) await addRun({ ...r, user: uid });
  return `${data.runs.length} runs into the current player`;
}

export async function clearAll() {
  mem.runs = [];
  mem.kv.clear();
  await tx('runs', 'readwrite', (s) => s.clear());
  await tx('kv', 'readwrite', (s) => s.clear());
}
