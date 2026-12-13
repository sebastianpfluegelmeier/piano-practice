import { describe, it, expect } from 'vitest';
import { FAMILIES, familyById, buildExercise } from '../src/engine';
import { makeRng } from '../src/rng';
import { makeKey, allKeys, pcOf, midiOf, scaleDegree, type Key } from '../src/theory';
import { generateProgression, rootOf, voice } from '../src/harmony';
import type { NoteEvent } from '../src/types';

/** Accidental per letter in a key signature. */
function sig(key: Key): number[] {
  const out = [0, 0, 0, 0, 0, 0, 0];
  for (let d = 0; d < 7; d++) {
    const p = scaleDegree(key.tonic, key.mode === 'major' ? 'major' : 'naturalMinor', d, 4);
    out[p.letter] = p.acc;
  }
  return out;
}
const many = (id: string, n = 120) => {
  const f = familyById(id as never);
  return Array.from({ length: n }, (_, s) => buildExercise(f, f.sample({ rng: makeRng(s * 7919 + 3), keyWeight: () => 1 }), 80, s));
};

describe('musical rules of the generated exercises', () => {
  it('dominant and diminished 7th arpeggios belong to the key (V7 of the major key, vii°7 of harmonic minor)', () => {
    for (const ex of many('arpeggio', 200)) {
      const s = sig(ex.key);
      for (const e of ex.events) {
        const off = e.pitch.acc !== s[e.pitch.letter];
        // In minor only the raised leading note leaves the signature.
        const leading = ex.key.mode === 'minor' && (pcOf(e.pitch) - pcOf(ex.key.tonic) + 12) % 12 === 11;
        expect(off && !leading, `${ex.subtitle}: ${e.pitch.letter}/${e.pitch.acc}`).toBe(false);
      }
    }
  });

  it('every tuplet fills its span (7th-chord arpeggios in triplets end on the beat)', () => {
    for (const id of ['arpeggio', 'ricochet', 'rhythm', 'coordination', 'trill']) {
      for (const ex of many(id, 80)) {
        for (const h of ['R', 'L'] as const) {
          const by = new Map<number, NoteEvent[]>();
          for (const e of ex.events) if (e.hand === h && e.tuplet) by.set(e.tuplet.id, [...(by.get(e.tuplet.id) ?? []), e]);
          for (const ts of by.values()) {
            const start = Math.min(...ts.map((e) => e.beat));
            const end = Math.max(...ts.map((e) => e.beat + e.dur));
            expect(end - start, ex.subtitle).toBeCloseTo(ts[0].tuplet!.span, 3);
          }
        }
      }
    }
  });

  it('coordination ends on the tonic in both hands, the left hand on a held tonic chord', () => {
    for (const ex of many('coordination', 150)) {
      const last = ex.totalBeats - ex.beatsPerBar;
      const at = (h: 'R' | 'L') => ex.events.filter((e) => e.hand === h && e.beat <= ex.totalBeats - 1e-6 && e.beat + e.dur >= ex.totalBeats - 1e-6);
      const tpc = pcOf(ex.key.tonic);
      expect(at('R').some((e) => pcOf(e.pitch) === tpc), ex.subtitle).toBe(true);
      expect(Math.min(...at('L').map((e) => e.midi)) % 12, ex.subtitle).toBe(tpc);
      expect(at('L').every((e) => e.beat >= last - 1e-6), ex.subtitle).toBe(true);
    }
  });

  it('chord drills: no double accidentals, no 1-5 on a third, close RH triads fingered 1-3-5 / 1-2-5', () => {
    for (const id of ['chords', 'progression']) {
      for (const ex of many(id, 150)) {
        const groups = new Map<string, NoteEvent[]>();
        for (const e of ex.events) {
          expect(Math.abs(e.pitch.acc), ex.subtitle).toBeLessThan(2);
          if (!e.tied) groups.set(`${e.hand}${e.beat}`, [...(groups.get(`${e.hand}${e.beat}`) ?? []), e]);
        }
        for (const [k, g] of groups) {
          const s = [...g].sort((a, b) => a.midi - b.midi);
          for (let i = 1; i < s.length; i++) {
            if (s[i].finger && s[i - 1].finger && s[i].midi - s[i - 1].midi <= 4) expect(Math.abs(s[i].finger! - s[i - 1].finger!), `${ex.subtitle} ${k}`).toBeLessThan(3);
          }
          if (k[0] === 'R' && ex.params.style === 'triad' && s.length === 3) {
            const iv = [s[1].midi - s[0].midi, s[2].midi - s[1].midi];
            const want = iv[0] <= 4 && iv[1] >= 5 ? '125' : '135';
            expect(s.map((e) => e.finger).join(''), `${ex.subtitle} ${k}`).toBe(want);
          }
        }
      }
    }
  });

  it('harmony: half-diminished shells keep their flat fifth; minor ii–V uses iiø7; chromatic roots spelled simply', () => {
    const fm = voice({ letter: 3, acc: 0, octave: 4 }, 'm7b5', 'shell', null);
    expect(fm.rh.map((p) => pcOf(p)).includes(11)).toBe(true); // C♭ (= B), not C
    for (let s = 0; s < 60; s++) {
      const key = makeKey('A', 'minor');
      let x = s + 1;
      const rng = () => ((x = (x * 1664525 + 1013904223) >>> 0) / 4294967296);
      const prog = generateProgression(key, 3, 6, rng);
      prog.forEach((c, i) => {
        // ii of the minor-key dominant (E7 → Am…) is Bø7.
        const next = prog[i + 1];
        if (next && next.deg === 4 && next.semis === 7 && next.quality.startsWith('dom') && c.deg === 1 && c.semis === 2 && (c.quality === 'm7' || c.quality === 'm7b5')) expect(c.quality).toBe('m7b5');
      });
    }
    // C♭m7 in E♭ major is written Bm7.
    const r = rootOf(makeKey('Eb', 'major'), { deg: 5, semis: 8, quality: 'm7' });
    expect([r.letter, r.acc]).toEqual([6, 0]);
  });

  it('Lydian canons imitate at the octave; fixed hand shapes have fixed fingers', () => {
    const canon = familyById('canon');
    const ex = buildExercise(canon, { key: makeKey('C', 'major'), mode: 'lydian', leader: 'R', delay: 4, interval: 'fifth', tier: 0, bars: 4, seed: 5 }, 80, 1);
    expect(ex.subtitle).toContain('at the octave');
    const R = ex.events.filter((e) => e.hand === 'R' && !e.tied);
    const L = ex.events.filter((e) => e.hand === 'L' && !e.tied);
    expect((midiOf(R[0].pitch) - midiOf(L[0].pitch)) % 12).toBe(0);
    for (const id of ['octaves', 'ricochet', 'thirds']) {
      for (const e of many(id, 40).flatMap((x) => x.events)) if (!e.tied) expect(e.finger, id).toBeDefined();
    }
  });

  it('the right hand stays at or below B6', () => {
    for (const f of FAMILIES) {
      if (f.id === 'piece') continue;
      for (const ex of many(f.id, 40)) for (const e of ex.events) if (e.hand === 'R') expect(e.midi, `${f.id} ${ex.subtitle}`).toBeLessThanOrEqual(95);
    }
  });

  it('melodic minor: raised 6th and 7th going up, natural coming down, per hand; no thumb on a black key', () => {
    const black = (m: number) => [1, 3, 6, 8, 10].includes(m % 12);
    const scale = familyById('scale');
    for (const key of allKeys('minor')) {
      for (const pattern of ['R', 'L', 'parallel', 'contrary', 'russian'] as const) {
        for (const octaves of [1, 2] as const) {
          const p = { key, pattern, octaves, art: 'legato', dyn: 'even', sub: 2, minor: 'melodic' };
          const ex = buildExercise(scale, p as never, 80, 1);
          for (const h of ['R', 'L'] as const) {
            const evs = ex.events.filter((e) => e.hand === h);
            evs.forEach((e, i) => {
              const rel = (e.midi - pcOf(key.tonic) + 120) % 12;
              const next = evs.slice(i + 1).find((x) => x.midi !== e.midi);
              const up = next ? next.midi > e.midi : false;
              if (rel === 8 || rel === 9) expect(rel, `${ex.subtitle} ${h} ${i}`).toBe(up ? 9 : 8);
              if (rel === 10 || rel === 11) expect(rel, `${ex.subtitle} ${h} ${i}`).toBe(up ? 11 : 10);
              if (e.finger === 1) expect(black(e.midi), `${ex.subtitle} ${h} ${i} thumb`).toBe(false);
            });
          }
        }
      }
    }
  });

  it('contrary motion starts and ends on one key struck once (the left hand shares it)', () => {
    const scale = familyById('scale');
    for (const key of [...allKeys('major'), ...allKeys('minor')]) {
      const ex = buildExercise(scale, { key, pattern: 'contrary', octaves: 2, art: 'legato', dyn: 'even', sub: 2 } as never, 80, 1);
      const R = ex.events.filter((e) => e.hand === 'R');
      const L = ex.events.filter((e) => e.hand === 'L');
      for (const i of [0, R.length - 1]) {
        expect(R[i].midi, ex.subtitle).toBe(L[i].midi);
        expect(L[i].shared, ex.subtitle).toBe(true);
        expect(R[i].shared, ex.subtitle).toBeFalsy();
      }
      expect(L.filter((e) => e.shared).length).toBe(2);
    }
  });
});
