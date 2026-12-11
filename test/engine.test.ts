import { describe, expect, it } from 'vitest';
import { FAMILIES, generate } from '../src/engine';
import { scoreRun } from '../src/scoring';
import type { Exercise, PlayedNote } from '../src/types';
import { generateProgression, symbolOf, romanOf } from '../src/harmony';
import { makeKey, scaleDegree, pitchName, midiOf, stackUp, pitch } from '../src/theory';
import { makeRng } from '../src/rng';

function perfect(ex: Exercise, jitter = 0, rng = Math.random): PlayedNote[] {
  const beatMs = 60000 / ex.bpm;
  return ex.events.map((e) => {
    const on = e.beat * beatMs + (rng() - 0.5) * jitter;
    const len = e.art === 'staccato' ? e.dur * beatMs * 0.4 : e.art === 'legato' ? e.dur * beatMs + 20 : e.dur * beatMs * 0.95;
    return { midi: e.midi, vel: Math.round(70 * (e.level ?? 1)), on, off: on + len };
  });
}

describe('theory', () => {
  it('spells scales correctly', () => {
    const eb = makeKey('Eb', 'major');
    expect([0, 1, 2, 3, 4, 5, 6, 7].map((d) => pitchName(scaleDegree(eb.tonic, 'major', d, 4)))).toEqual(['E♭', 'F', 'G', 'A♭', 'B♭', 'C', 'D', 'E♭']);
    const gs = makeKey('G#', 'minor');
    expect(pitchName(scaleDegree(gs.tonic, 'harmonicMinor', 6, 4))).toBe('F𝄪');
    expect(midiOf(scaleDegree(eb.tonic, 'major', -1, 4))).toBe(62);
  });
  it('stacks rootless voicings upward', () => {
    const ps = stackUp(pitch('D'), ['m7', 'M9', 'm3', 'P5'], 3);
    expect(ps.map((p) => pitchName(p, true))).toEqual(['C4', 'E4', 'F4', 'A4']);
  });
});

describe('progressions', () => {
  it('generates resolving progressions at every level', () => {
    for (const level of [1, 2, 3, 4, 5] as const) {
      for (let s = 0; s < 30; s++) {
        const key = makeKey(['C', 'F', 'Bb', 'E'][s % 4], 'major');
        const ch = generateProgression(key, level, 8, makeRng(s * 7 + level));
        expect(ch.length).toBeGreaterThan(1);
        expect(ch[ch.length - 1].deg).toBe(0);
        ch.forEach((c) => {
          expect(symbolOf(key, c)).not.toMatch(/\?/);
          expect(romanOf(key, c).length).toBeGreaterThan(0);
        });
      }
    }
  });
  it('makes a ii–V–I at level 2 eventually', () => {
    const key = makeKey('C', 'major');
    const seen = new Set<string>();
    for (let s = 0; s < 200; s++) seen.add(generateProgression(key, 2, 3, makeRng(s)).map((c) => symbolOf(key, c)).join(' '));
    expect([...seen].some((x) => /^Dm7 G7 C(maj7|6)$/.test(x))).toBe(true);
  });
});

describe('families', () => {
  for (const f of FAMILIES) {
    it(`${f.id} builds valid exercises`, () => {
      for (let i = 0; i < 25; i++) {
        const target = 1 + (i % 8);
        const { exercise: ex } = generate(f, target, 1000 + i);
        expect(ex.totalBeats % ex.beatsPerBar).toBe(0);
        expect(ex.bpm).toBeGreaterThanOrEqual(f.tempo.min);
        expect(ex.bpm).toBeLessThanOrEqual(f.tempo.max);
        if (ex.slots) {
          expect(ex.slots.length).toBeGreaterThan(0);
          continue;
        }
        expect(ex.events.length).toBeGreaterThan(0);
        for (const e of ex.events) {
          expect(e.dur).toBeGreaterThan(0);
          expect(e.beat + e.dur).toBeLessThanOrEqual(ex.totalBeats + 1e-6);
          expect(e.midi).toBeGreaterThanOrEqual(21);
          expect(e.midi).toBeLessThanOrEqual(108);
          expect(Math.abs(e.pitch.acc)).toBeLessThanOrEqual(2);
        }
        // Within a lane (hand+voice), onsets must not overlap previous notes, and chord-mates share a duration.
        for (const hand of ['R', 'L']) {
          for (const voice of [0, 1]) {
            const lane = ex.events.filter((e) => e.hand === hand && e.voice === voice).sort((a, b) => a.beat - b.beat);
            for (let k = 1; k < lane.length; k++) {
              const a = lane[k - 1];
              const b = lane[k];
              if (Math.abs(a.beat - b.beat) < 1e-6) expect(Math.abs(a.dur - b.dur)).toBeLessThan(1e-6);
              else expect(b.beat).toBeGreaterThanOrEqual(a.beat + a.dur - 1e-6);
            }
          }
        }
      }
    });
    it(`${f.id} scores a clean performance high and nothing low`, () => {
      const { exercise: ex } = generate(f, 3, 42);
      const rng = makeRng(9);
      if (ex.slots) return;
      const good = scoreRun(ex, perfect(ex, 10, rng));
      expect(good.scores.notes).toBe(100);
      expect(good.scores.overall).toBeGreaterThanOrEqual(90);
      const none = scoreRun(ex, []);
      expect(none.scores.overall).toBeLessThan(30);
      expect(none.scores.passed).toBe(false);
    });
  }
});

describe('scoring', () => {
  it('detects dragging and uneven dynamics', () => {
    const f = FAMILIES.find((x) => x.id === 'scale')!;
    const { exercise: ex } = generate(f, 2, 7);
    const count = { R: 0, L: 0 };
    const played = perfect(ex).map((p, i) => ({ ...p, on: p.on + 70, vel: count[ex.events[i].hand]++ % 2 ? 40 : 100 }));
    const out = scoreRun(ex, played);
    expect(out.scores.tendencyMs).toBeGreaterThan(50);
    expect(out.scores.dynamics!).toBeLessThan(30);
  });
});

describe('after the end', () => {
  it('notes played after the last written note are not mistakes', () => {
    const f = FAMILIES.find((x) => x.id === 'scale')!;
    const { exercise: ex } = generate(f, 2, 11);
    const beatMs = 60000 / ex.bpm;
    const last = Math.max(...ex.events.map((e) => e.beat));
    const more = [1, 1.5, 2, 3].map((k) => ({ midi: 60 + k * 2, vel: 70, on: (last + k) * beatMs, off: (last + k + 0.4) * beatMs }));
    const out = scoreRun(ex, [...perfect(ex), ...more]);
    expect(out.scores.extra).toBe(0);
    expect(out.scores.notes).toBe(100);
  });

  it('tolerance grows with the time between notes', async () => {
    const { timingTolerance } = await import('../src/scoring');
    expect(timingTolerance(1000, 1000)).toBeGreaterThan(70); // quarters at 60
    expect(timingTolerance(125, 500)).toBeLessThan(20); // sixteenths at 120
  });
});

describe('repetitions', () => {
  it('repeats events back to back and scores all of them', async () => {
    const { withRepeats, autoReps } = await import('../src/engine');
    const f = FAMILIES.find((x) => x.id === 'scale')!;
    const { exercise: base } = generate(f, 2, 3);
    const n = autoReps(base);
    expect(n).toBeGreaterThanOrEqual(1);
    const ex = withRepeats(base, 4);
    expect(ex.events.length).toBe(base.events.length * 4);
    expect(ex.totalBeats).toBe(base.totalBeats * 4);
    const out = scoreRun(ex, perfect(ex, 8, makeRng(1)));
    expect(out.scores.notes).toBe(100);
    expect(out.scores.matched).toBe(ex.events.length);
  });
});

describe('mistakes weigh heavily', () => {
  it('a messy run scores well below a clean but slightly loose one', () => {
    const f = FAMILIES.find((x) => x.id === 'scale')!;
    const { exercise: ex } = generate(f, 2, 11);
    const loose = scoreRun(ex, perfect(ex, 90, makeRng(2)));
    const rng = makeRng(3);
    const base = perfect(ex, 20, rng);
    // 10 % missed and 10 % wrong neighbour notes
    const messy = base.filter((_, i) => i % 10 !== 0);
    base.filter((_, i) => i % 10 === 5).forEach((p) => messy.push({ ...p, midi: p.midi + 1, on: p.on + 30, off: (p.off ?? p.on) + 30 }));
    const m = scoreRun(ex, messy);
    expect(loose.scores.notes).toBe(100);
    expect(m.scores.notes).toBeLessThan(50);
    expect(m.scores.overall).toBeLessThan(50);
    expect(m.scores.overall).toBeLessThan(loose.scores.overall - 30);
  });
  it('a single slip in a longer run costs a few points', async () => {
    const { withRepeats } = await import('../src/engine');
    const f = FAMILIES.find((x) => x.id === 'scale')!;
    const ex = withRepeats(generate(f, 2, 11).exercise, 4);
    const one = scoreRun(ex, [...perfect(ex, 10, makeRng(4)), { midi: 30, vel: 60, on: 100, off: 200 }]);
    expect(ex.events.length).toBeGreaterThan(50);
    expect(one.scores.extra).toBe(1);
    expect(one.scores.overall).toBeGreaterThan(85);
  });
});

describe('musical lengths', () => {
  it('every exercise is 1, 2, 4, 8 or 16 bars and repeats 1×, 2× or 4×', async () => {
    const { autoReps } = await import('../src/engine');
    for (const f of FAMILIES.filter((x) => x.id !== 'piece')) { // real pieces keep their own length
      for (let i = 0; i < 80; i++) {
        const { exercise: ex } = generate(f, 1 + (i % 8), 3000 + i);
        const bars = ex.totalBeats / ex.beatsPerBar;
        expect([1, 2, 4, 8, 16], `${f.id} ${ex.subtitle}`).toContain(bars);
        expect([1, 2, 4]).toContain(autoReps(ex, f.maxReps));
        // nothing sounds past the end
        for (const e of ex.events) expect(e.beat + e.dur).toBeLessThanOrEqual(ex.totalBeats + 1e-6);
      }
    }
  });
  it('held chords crossing a barline are tied, not re-struck', async () => {
    const { chordTimes } = await import('../src/families/harmony');
    expect(chordTimes(3, 1)).toEqual([{ beat: 0, dur: 4 }, { beat: 4, dur: 4 }, { beat: 8, dur: 8 }]);
    expect(chordTimes(6, 1).map((t) => t.dur / 4)).toEqual([1, 1, 1, 1, 2, 2]);
    expect(chordTimes(3, 2).map((t) => t.dur)).toEqual([2, 2, 4]);
    const f = FAMILIES.find((x) => x.id === 'chords')!;
    const ex = f.build({ tier: 1, count: 3, roots: 3, style: 'triad', inversion: 'root', perBar: 1, free: false, seed: 5 }, 80);
    const tied = ex.events.filter((e) => e.tied);
    expect(tied.length).toBeGreaterThan(0);
    expect(tied.every((e) => e.beat === 12)).toBe(true);
    // scoring ignores tied continuations
    const beatMs = 60000 / 80;
    const played = ex.events.filter((e) => !e.tied).map((e) => ({ midi: e.midi, vel: 70, on: e.beat * beatMs, off: e.beat * beatMs + 500 }));
    const out = scoreRun({ ...ex, family: 'chords', seed: 1, bpm: 80, difficulty: 1, structural: 1 }, played);
    expect(out.scores.notes).toBe(100);
  });
});

describe('five-finger tunes', () => {
  it('rhythm exercises use simple stepwise tunes with fingering', async () => {
    const { fiveFingerMelody } = await import('../src/families/rhythm');
    for (let s = 0; s < 50; s++) {
      const m = fiveFingerMelody(makeRng(s), 20);
      expect(m.every((d) => d >= 0 && d <= 4)).toBe(true);
      expect(m[m.length - 1]).toBe(0);
      for (let i = 1; i < m.length - 1; i++) expect(Math.abs(m[i] - m[i - 1])).toBeLessThanOrEqual(2);
    }
    const f = FAMILIES.find((x) => x.id === 'rhythm')!;
    const ex = f.build({ tier: 2, lhPulse: true, poly: 'none', seed: 4, key: makeKey('G', 'major'), melody: true }, 90);
    const rh = ex.events.filter((e) => e.hand === 'R');
    expect(new Set(rh.map((e) => e.midi)).size).toBeGreaterThan(2);
    expect(rh.every((e) => e.finger! >= 1 && e.finger! <= 5)).toBe(true);
    expect(ex.events.filter((e) => e.hand === 'L').every((e) => typeof e.finger === 'number')).toBe(true);
  });
});

describe('musical framework', () => {
  it('chord drills stay diatonic at the lower tiers and resolve to the tonic', () => {
    const f = FAMILIES.find((x) => x.id === 'chords')!;
    for (let s = 0; s < 40; s++) {
      for (const tier of [1, 2, 3] as const) {
        const ex = f.build({ tier, count: 4, key: makeKey(['C', 'G', 'F', 'Bb'][s % 4], 'major'), style: tier <= 2 ? 'triad' : 'seventh', inversion: 'led', perBar: 1, free: false, seed: s }, 80);
        for (const l of ex.labels!) expect(l.roman).not.toMatch(/[♭♯]/);
        expect(ex.labels![ex.labels!.length - 1].roman).toMatch(/^I/);
      }
    }
  });
  it('rhythm tunes hold a chord tone per bar or half bar over the LH root', () => {
    const f = FAMILIES.find((x) => x.id === 'rhythm')!;
    const tones: Record<number, number[]> = { 0: [0, 2, 4], 3: [0, 3], 4: [1, 4] };
    for (let s = 0; s < 40; s++) {
      const key = makeKey('D', 'major');
      const ex = f.build({ tier: 2, lhPulse: true, poly: 'none', seed: s, key, melody: true }, 90);
      const degOf = (m: number) => [0, 2, 4, 5, 7].indexOf((m - 62 + 120) % 12);
      const rh = ex.events.filter((e) => e.hand === 'R');
      const lh = ex.events.filter((e) => e.hand === 'L');
      // at most one pitch per half bar
      for (let h = 0; h < 8; h++) {
        const ps = new Set(rh.filter((e) => e.beat >= h * 2 && e.beat < h * 2 + 2).map((e) => e.midi));
        expect(ps.size).toBeLessThanOrEqual(1);
      }
      for (const e of rh) {
        const root = degOf(lh.find((x) => Math.floor(x.beat / 4) === Math.floor(e.beat / 4))!.midi);
        expect(tones[root]).toContain(degOf(e.midi));
      }
    }
  });
});

describe('MIDI timing', () => {
  it('uses device timestamps in another clock, removing delivery jitter', async () => {
    const { MidiTiming } = await import('../src/midi');
    const tm = new MidiTiming();
    const rng = makeRng(1);
    let worst = 0;
    for (let i = 0; i < 60; i++) {
      const trueT = 1000 + i * 100;
      const stamp = trueT + 5e8; // bridge clock with a big offset
      const arrival = trueT + 3 + rng() * 25; // 3–28 ms delivery delay
      const t = tm.time(stamp, arrival);
      if (i > 10) worst = Math.max(worst, Math.abs(t - (trueT + 3)));
    }
    expect(tm.mode).toBe('stamps');
    expect(worst).toBeLessThan(3);
  });
  it('falls back to arrival time without timestamps', async () => {
    const { MidiTiming } = await import('../src/midi');
    const tm = new MidiTiming();
    expect(tm.time(0, 1234)).toBe(1234);
    expect(tm.mode).toBe('arrival');
  });
});

describe('held chords and pedal', () => {
  const chordEx = () => {
    const f = FAMILIES.find((x) => x.id === 'chords')!;
    const built = f.build({ tier: 1, count: 4, key: makeKey('C', 'major'), style: 'triad', inversion: 'led', perBar: 1, free: false, seed: 3 }, 100);
    return { ...built, family: 'chords' as const, seed: 1, bpm: 100, difficulty: 1, structural: 1 };
  };
  it('a late chord change counts as timing, not as wrong and missed notes', () => {
    const ex = chordEx();
    const beatMs = 600;
    const played = ex.events.filter((e) => !e.tied).map((e) => ({ midi: e.midi, vel: 70, on: e.beat * beatMs + (e.beat > 0 ? 400 : 0), off: e.beat * beatMs + 2000 }));
    const out = scoreRun(ex, played);
    expect(out.scores.missed).toBe(0);
    expect(out.scores.extra).toBe(0);
    expect(out.scores.notes).toBe(100);
    expect(out.scores.timing!).toBeLessThan(80);
  });
  it('re-striking or overlapping notes of a sounding chord is not an extra note', () => {
    const ex = chordEx();
    const beatMs = 600;
    const played = ex.events.filter((e) => !e.tied).map((e) => ({ midi: e.midi, vel: 70, on: e.beat * beatMs, off: e.beat * beatMs + 2300 }));
    // re-strike every chord halfway through
    const again = ex.events.filter((e) => !e.tied).map((e) => ({ midi: e.midi, vel: 50, on: e.beat * beatMs + 1200, off: e.beat * beatMs + 2300 }));
    const out = scoreRun(ex, [...played, ...again]);
    expect(out.scores.extra).toBe(0);
    expect(out.scores.notes).toBe(100);
    // a genuinely wrong note still counts
    const wrong = scoreRun(ex, [...played, { midi: 61, vel: 60, on: 300, off: 500 }]);
    expect(wrong.scores.extra).toBe(1);
  });
});

describe('fast passages stay strict', () => {
  it('a double strike in a fast scale is still an extra note', () => {
    const f = FAMILIES.find((x) => x.id === 'scale')!;
    const { exercise: ex } = generate(f, 2, 21);
    const played = perfect(ex, 0, makeRng(1));
    const e = ex.events[3];
    const beatMs = 60000 / ex.bpm;
    played.push({ midi: e.midi, vel: 60, on: e.beat * beatMs + 60, off: e.beat * beatMs + 100 });
    expect(scoreRun(ex, played).scores.extra).toBe(1);
  });
});
