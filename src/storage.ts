// IndexedDB persistence (runs + key/value state) with an in-memory fallback.
import type { FamilyId, RunRecord } from './types';
import { emptySkill, type SkillState } from './skill';

export interface Settings {
  theme: 'system' | 'light' | 'dark';
  latencyMs: number;
  enabled: FamilyId[];
  hints: boolean;
  metronome: number; // 0..1
  inputId: string;
  outputId: string;
  passThreshold: number;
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
  const s = await getKV<Partial<Settings>>('settings', {});
  return { ...DEFAULT_SETTINGS, ...s };
}

export async function loadSkill(): Promise<SkillState> {
  return { ...emptySkill(), ...(await getKV<Partial<SkillState>>('skill', {})) };
}

export interface ExportFile {
  app: 'piano-practice';
  version: 1;
  exportedAt: string;
  settings: Settings;
  skill: SkillState;
  runs: RunRecord[];
}

export async function exportAll(settings: Settings, skill: SkillState): Promise<ExportFile> {
  return { app: 'piano-practice', version: 1, exportedAt: new Date().toISOString(), settings, skill, runs: await allRuns() };
}

export async function importAll(data: ExportFile) {
  if (data?.app !== 'piano-practice' || !Array.isArray(data.runs)) throw new Error('Not a piano-practice export');
  await clearAll();
  await setKV('settings', data.settings);
  await setKV('skill', data.skill);
  for (const r of data.runs) await addRun(r);
}

export async function clearAll() {
  mem.runs = [];
  mem.kv.clear();
  await tx('runs', 'readwrite', (s) => s.clear());
  await tx('kv', 'readwrite', (s) => s.clear());
}
