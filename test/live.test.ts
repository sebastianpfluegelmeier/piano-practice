import { describe, expect, it } from 'vitest';
import { LiveJudge } from '../src/live';
import { FAMILIES, buildExercise } from '../src/engine';
import { makeRng } from '../src/rng';

describe('live feedback', () => {
  const fam = FAMILIES.find((f) => f.id === 'scale')!;
  const p = fam.sample({ rng: makeRng(3), keyWeight: () => 1 });
  const ex = buildExercise(fam, { ...p, pattern: 'R', octaves: 1, art: 'legato', dyn: 'even' }, 80, 3);
  const beatMs = 60000 / ex.bpm;
  const evs = ex.events.filter((e) => !e.tied);

  it('says ok, early, late, wrong and missed', () => {
    const j = new LiveJudge(ex);
    expect(j.onNote(evs[0].midi, 70, evs[0].beat * beatMs + 3)?.kind).toBe('ok');
    expect(j.onNote(evs[1].midi, 70, evs[1].beat * beatMs + j.tol + 15)?.kind).toBe('late');
    expect(j.onNote(evs[2].midi, 70, evs[2].beat * beatMs - j.tol - 15)?.kind).toBe('early');
    expect(j.onNote(evs[3].midi + 1, 70, evs[3].beat * beatMs)?.kind).toBe('wrong');
    const missed = j.sweep(evs[4].beat * beatMs + 1000);
    expect(missed.map((m) => m.index)).toContain(ex.events.indexOf(evs[3]));
  });

  it('flags too loud and too soft against the recent level', () => {
    const j = new LiveJudge(ex);
    for (let i = 0; i < 4; i++) expect(j.onNote(evs[i].midi, 70, evs[i].beat * beatMs)?.dyn).toBeUndefined();
    expect(j.onNote(evs[4].midi, 100, evs[4].beat * beatMs)?.dyn).toBe('loud');
    expect(j.onNote(evs[5].midi, 45, evs[5].beat * beatMs)?.dyn).toBe('soft');
  });

  it('a short note struck twice is an extra note (as in the score)', () => {
    const j = new LiveJudge(ex);
    expect(evs[0].dur).toBeLessThan(1);
    j.onNote(evs[0].midi, 70, evs[0].beat * beatMs);
    const v = j.onNote(evs[0].midi, 70, evs[0].beat * beatMs + 0.6 * evs[0].dur * beatMs);
    expect(v?.kind).toBe('extra');
    expect(v?.midi).toBe(evs[0].midi);
  });

  it('ignores re-striking a held note that is still sounding', () => {
    const held = { ...ex, events: ex.events.map((e) => ({ ...e, beat: e.beat * 4, dur: e.dur * 4 })), totalBeats: ex.totalBeats * 4 };
    const j = new LiveJudge(held);
    const e = held.events[0];
    j.onNote(e.midi, 70, e.beat * beatMs);
    expect(j.onNote(e.midi, 70, (e.beat + 0.6 * e.dur) * beatMs)).toBeNull();
  });

  it('a key that is not written nearby is a wrong note; count-in notes are not judged', () => {
    const j = new LiveJudge(ex);
    const far = Math.max(...ex.events.map((e) => e.midi)) + 7;
    expect(j.onNote(far, 70, evs[2].beat * beatMs)?.kind).toBe('wrong');
    expect(j.onNote(far, 70, -2 * beatMs)).toBeNull();
  });
});
