import { describe, it, expect } from 'vitest';
import { enableNewFamilies, loadSettings, saveSettings, DEFAULT_SETTINGS } from '../src/storage';
import { FAMILIES } from '../src/engine';
import { available, emptyLibrary } from '../src/curriculum';
import type { FamilyId } from '../src/types';

const ALL = FAMILIES.map((f) => f.id);

describe('new families', () => {
  it('saved settings from before the new families get them enabled', () => {
    const old = { ...DEFAULT_SETTINGS, enabled: ['scale', 'chords', 'rhythm', 'thumbUnder'] as FamilyId[], known: undefined };
    const s = enableNewFamilies(old, ALL);
    for (const f of ['reading', 'canon', 'mirror', 'modal', 'meter', 'piece'] as FamilyId[]) expect(s.enabled).toContain(f);
    expect(s.enabled).not.toContain('arpeggio'); // switched off by the player: stays off
    expect(available(emptyLibrary('intermediate'), s.enabled, false)).toEqual(expect.arrayContaining(['reading', 'piece']));
  });

  it('a family switched off after it was known stays off', () => {
    const s = enableNewFamilies({ ...DEFAULT_SETTINGS, enabled: ['scale'], known: ALL }, ALL);
    expect(s.enabled).toEqual(['scale']);
  });
});

it('the former drum sounds become the high note; both latencies are kept', async () => {
  const old = { ...DEFAULT_SETTINGS, metronomeSound: 'wood', metronomeVia: 'piano', latencyMs: 13, latencyOther: 40, latencyBy: undefined };
  await saveSettings(old as never, 'p1');
  const s = await loadSettings('p1');
  expect([s.metronomeSound, s.latencyMs, s.latencyBy]).toEqual(['note', 13, { note: 13, browser: 40 }]);
  expect(s).not.toHaveProperty('metronomeVia');
  await saveSettings({ ...s, metronomeSound: 'own' }, 'p1');
  expect((await loadSettings('p1')).metronomeSound).toBe('own');
});
