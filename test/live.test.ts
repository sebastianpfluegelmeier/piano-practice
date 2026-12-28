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

  it('grades early/late against the tolerance and loudness against the recent level', () => {
    const at = (x: number) => new LiveJudge(ex).onNote(evs[0].midi, 70, evs[0].beat * beatMs + x * new LiveJudge(ex).tol);
    expect([0.9, 1.3, 2, 2.7].map((x) => at(x)?.strength)).toEqual([undefined, 1, 2, 3]);
    expect([at(-1.3), at(-2)].map((v) => [v?.kind, v?.strength])).toEqual([['early', 1], ['early', 2]]);
    const dyn = (vel: number) => {
      const j = new LiveJudge(ex);
      for (let i = 0; i < 4; i++) j.onNote(evs[i].midi, 70, evs[i].beat * beatMs);
      return j.onNote(evs[4].midi, vel, evs[4].beat * beatMs);
    };
    expect([72, 95, 105, 120, 50, 40, 25].map((v) => [dyn(v)?.dyn, dyn(v)?.dynStrength])).toEqual([
      [undefined, undefined], ['loud', 1], ['loud', 2], ['loud', 3], ['soft', 1], ['soft', 2], ['soft', 3],
    ]);
  });
});

it('a key held on past its end is reported again as it gets worse, not repeatedly', () => {
  const note = (midi: number, beat: number, dur: number) => ({ midi, beat, dur, hand: 'R' as const, pitch: { letter: 0, acc: 0, octave: 4 } });
  const ex = { ...buildExercise(FAMILIES[0], FAMILIES[0].sample({ rng: makeRng(1), keyWeight: () => 1 }), 60, 1), slots: undefined, events: [note(60, 0, 1), note(62, 4, 1)], totalBeats: 5 } as never;
  const j = new LiveJudge(ex);
  j.onNote(60, 70, 0);
  const seen: unknown[] = [];
  for (let t = 0; t < 3500; t += 50) for (const v of j.sweep(t)) seen.push([v.kind, v.strength]);
  expect(seen).toEqual([['long', 1], ['long', 2], ['long', 3]]);
  expect(j.onNoteOff(60, 3550)).toBeNull();
  for (const [len, n] of [[700, 1], [500, 2], [200, 3]]) {
    const q = new LiveJudge(ex);
    q.onNote(60, 70, 0);
    expect(q.onNoteOff(60, len)).toMatchObject({ kind: 'short', strength: n });
  }
});
