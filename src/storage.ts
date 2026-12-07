// IndexedDB persistence (runs + key/value state) with an in-memory fallback.
import type { FamilyId, RunRecord } from './types';
import { emptySkill, type SkillState } from './skill';
import { emptyLibrary, type Library } from './curriculum';

export interface Settings {
  theme: 'system' | 'light' | 'dark';
  latencyMs: number;
  enabled: FamilyId[];
  hints: boolean;
  metronome: number; // 0..1
  inputId: string;
  outputId: string;
  passThreshold: number;
  unlockAll: boolean;
  fingers: boolean;
  reps: 'auto' | 1 | 2 | 4;
  minutesPerItem: number;
}

export const DEFAULT_SETTINGS: Settings = {
  theme: 'system',
  latencyMs: 0,
  enabled: ['scale', 'arpeggio', 'thumbUnder', 'thirds', 'ricochet', 'octaves', 'trill', 'rotation', 'independence', 'slurs', 'chords', 'progression', 'rhythm', 'coordination'],
  hints: true,
  metronome: 0.6,
  inputId: 'all',
  outputId: 'synth',
  passThreshold: 80,
  unlockAll: false,
  fingers: true,
  reps: 'auto',
  minutesPerItem: 3,
};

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

export async function addRun(r: RunRecord) {
  mem.runs.push(r);
  await tx('runs', 'readwrite', (s) => s.put(r));
}

export async function allRuns(): Promise<RunRecord[]> {
  const v = await tx<RunRecord[]>('runs', 'readonly', (s) => s.getAll());
  return (v ?? mem.runs).sort((a, b) => a.ts - b.ts);
}

export async function loadSettings(): Promise<Settings> {
  const s = await getKV<Partial<Settings> & { v?: number }>('settings', {});
  // v2: the default time per exercise went from 2 to 3 minutes.
  if ((s.v ?? 1) < 2) {
    if (s.minutesPerItem === 2) s.minutesPerItem = 3;
    s.v = 2;
  }
  return { ...DEFAULT_SETTINGS, ...s };
}

export async function loadSkill(): Promise<SkillState> {
  return { ...emptySkill(), ...(await getKV<Partial<SkillState>>('skill', {})) };
}

export async function loadLibrary(): Promise<Library> {
  const l = await getKV<Partial<Library>>('library', {});
  const e = emptyLibrary();
  return { items: l.items ?? e.items, session: { ...e.session, ...(l.session ?? {}) } };
}

export interface ExportFile {
  app: 'piano-practice';
  version: 1 | 2;
  exportedAt: string;
  settings: Settings;
  skill: SkillState;
  library?: Library;
  runs: RunRecord[];
}

export async function exportAll(settings: Settings, skill: SkillState, library: Library): Promise<ExportFile> {
  return { app: 'piano-practice', version: 2, exportedAt: new Date().toISOString(), settings, skill, library, runs: await allRuns() };
}

export async function importAll(data: ExportFile) {
  if (data?.app !== 'piano-practice' || !Array.isArray(data.runs)) throw new Error('Not a piano-practice export');
  await clearAll();
  await setKV('settings', data.settings);
  await setKV('skill', data.skill);
  if (data.library) await setKV('library', data.library);
  for (const r of data.runs) await addRun(r);
}

export async function clearAll() {
  mem.runs = [];
  mem.kv.clear();
  await tx('runs', 'readwrite', (s) => s.clear());
  await tx('kv', 'readwrite', (s) => s.clear());
}
