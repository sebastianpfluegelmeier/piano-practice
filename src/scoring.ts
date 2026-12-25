import { soundEndOf } from './pedal';
import { isStruck, type Exercise, type NoteEvent, type NoteResult, type PlayedNote, type RunScores, type Hand } from './types';
import { mod } from './theory';

export interface TimingPoint {
  beat: number;
  hand: Hand;
  errMs: number | null;
  vel: number | null;
  status: NoteResult['status'];
}

export interface ScoreOutput {
  scores: RunScores;
  results: NoteResult[];
  points: TimingPoint[];
}

const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));
const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);
const median = (xs: number[]) => {
  if (!xs.length) return 0;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
const std = (xs: number[]) => {
  const m = mean(xs);
  return Math.sqrt(mean(xs.map((x) => (x - m) ** 2)));
};
const cv = (xs: number[]) => (xs.length >= 3 && mean(xs) > 0 ? std(xs) / mean(xs) : null);

function pearson(a: number[], b: number[]): number | null {
  if (a.length < 3) return null;
  const ma = mean(a);
  const mb = mean(b);
  let num = 0;
  let da = 0;
  let db = 0;
  for (let i = 0; i < a.length; i++) {
    num += (a[i] - ma) * (b[i] - mb);
    da += (a[i] - ma) ** 2;
    db += (b[i] - mb) ** 2;
  }
  if (da === 0 || db === 0) return null;
  return num / Math.sqrt(da * db);
}

/**
 * Accuracy from mistakes: every missed, wrong or extra note counts. The error rate is weighted ×3,
 * so 1 % mistakes → 97, 5 % → 85, 10 % → 70, a third or more → 0.
 */
/** Typical gap between distinct note onsets, ms. */
export function noteSpacing(ex: Exercise): number {
  const beatMs = 60000 / ex.bpm;
  const onsets = [...new Set(ex.events.filter(isStruck).map((e) => Math.round(e.beat * beatMs)))].sort((a, b) => a - b);
  const gaps = onsets.slice(1).map((t, i) => t - onsets[i]).filter((g) => g > 5);
  return gaps.length ? median(gaps) : beatMs;
}

/** Timing tolerance of an exercise (ms): what counts as on time for a single note. */
export function exerciseTolerance(ex: Exercise): number {
  const beatMs = 60000 / ex.bpm;
  if (ex.slots) return Math.max(90, 0.09 * beatMs) / 2;
  return timingTolerance(noteSpacing(ex), beatMs);
}

/** Timing tolerance in ms for a typical note spacing `sub` at a beat length `beatMs` (see score()). */
export function timingTolerance(sub: number, beatMs: number): number {
  // Timing errors grow with the time between notes (Weber's law): proportional, plus a little for
  // measuring jitter. Slow notes get more room, fast runs less.
  return clamp(8 + 0.07 * Math.min(sub, beatMs), 15, 110);
}

export function accuracy(missed: number, extra: number, expected: number): number {
  if (!expected) return 0;
  return 100 * clamp(1 - (MISTAKE_WEIGHT * (missed + extra)) / expected, 0, 1);
}

/**
 * How long a written note should be held (shared by the score and the live hints), in ms from the
 * moment it was played: `min` (released earlier is too short) and `max` (held longer runs into a
 * rest or ignores staccato). Unmarked notes shorter than a beat and notes followed by another note
 * are free: detached or connected is a matter of style there.
 */
export function lengthLimits(ex: Exercise, i: number, beatMs: number): { min?: number; max?: number; why?: 'hold' | 'staccato' } {
  const e = ex.events[i];
  // Written length including tied continuations.
  let sustain = e.dur;
  let end = e.beat + e.dur;
  for (;;) {
    const next = ex.events.find((x) => x.tied && x.midi === e.midi && x.hand === e.hand && Math.abs(x.beat - end) < 1e-6);
    if (!next) break;
    sustain += next.dur;
    end += next.dur;
  }
  const durMs = sustain * beatMs;
  const out: { min?: number; max?: number; why?: 'hold' | 'staccato' } = {};
  if (e.hold) {
    out.min = durMs - Math.max(0.25 * beatMs, 120);
    out.why = 'hold';
  } else if (e.art === 'staccato') {
    out.max = Math.max(0.6 * durMs, 60);
    out.why = 'staccato';
  } else if (e.art !== 'legato' && sustain >= 1 - 1e-6) out.min = 0.75 * durMs;
  // A rest after the note (in its hand and voice): don't hold well into it.
  if (out.why !== 'staccato') {
    const next = Math.min(...ex.events.filter((x) => isStruck(x) && x.hand === e.hand && (x.voice ?? 0) === (e.voice ?? 0) && x.beat > e.beat + 1e-6).map((x) => x.beat), Infinity);
    const isLast = next === Infinity;
    if (!isLast && next - end >= 0.5 - 1e-6) out.max = durMs + Math.max(beatMs / 3, 150);
  }
  return out;
}

/**
 * Overall score: how well you played (timing, dynamics, articulation) multiplied by accuracy.
 * Mistakes scale everything down instead of being one item in an average.
 */
function combine(notes: number, quality: [number | null, number][]): number {
  const avail = quality.filter(([v]) => v !== null) as [number, number][];
  const q = avail.length ? avail.reduce((a, [v, w]) => a + v * w, 0) / avail.reduce((a, [, w]) => a + w, 0) : 100;
  return (q * notes) / 100;
}

/**
 * Score curve for timing, dynamics and articulation: 0 and 100 stay, the middle is lifted
 * (80 → 90, 60 → 79, 50 → 72, 90 → 95). Accuracy (mistakes) is not curved.
 */
const LENIENCY = Math.log(0.9) / Math.log(0.8);
export const lenient = (v: number | null): number | null => (v === null ? null : 100 * Math.pow(clamp(v, 0, 100) / 100, LENIENCY));

/** How much each mistake counts relative to the error rate. */
export const MISTAKE_WEIGHT = 3;

/** Score from velocity coefficient of variation: ≤0.14 → 100, 0.27 → 50, ≥0.40 → 0. */
const evenScore = (c: number) => 100 * clamp((0.4 - c) / 0.26, 0, 1);

/**
 * Score a run. `played` times are in ms relative to beat 0 of the exercise, already latency-corrected.
 */
export function scoreRun(ex: Exercise, played: PlayedNote[], passThreshold = 80): ScoreOutput {
  if (ex.slots) return scoreSlots(ex, played, passThreshold);
  const beatMs = 60000 / ex.bpm;
  const evs = ex.events
    .map((e, i) => ({ e, i, t: e.beat * beatMs }))
    .filter((x) => isStruck(x.e))
    .sort((a, b) => a.t - b.t || a.e.midi - b.e.midi);

  // Typical gap between distinct onsets → timing tolerance.
  const sub = noteSpacing(ex);
  // Timing tolerance: 7 % of the time between cues (the note spacing, at most a beat) + 8 ms,
  // 15–110 ms: about 78 ms for quarters at 60 BPM, 17 ms for sixteenths at 120 BPM.
  const tol = timingTolerance(sub, beatMs);
  const perfect = Math.max(5, tol / 8);

  // Matching window per event: half the distance to the nearest other event of the same pitch.
  const byMidi = new Map<number, number[]>();
  for (const x of evs) byMidi.set(x.e.midi, [...(byMidi.get(x.e.midi) ?? []), x.t]);
  // How long each expected note should sound (including tied continuations), in ms.
  const sustainMs = (e: NoteEvent) => {
    let len = e.dur;
    let end = e.beat + e.dur;
    for (;;) {
      const next = ex.events.find((x) => x.tied && x.midi === e.midi && x.hand === e.hand && Math.abs(x.beat - end) < 1e-6);
      if (!next) break;
      len += next.dur;
      end += next.dur;
    }
    return len * beatMs;
  };
  // Matching window: half the gap to the next note of the same pitch, at least ~0.6 beat, and for
  // long notes (held chords) up to 40 % of their length, so a late chord change counts as timing,
  // not as wrong + missed notes.
  const windowOf = (e: NoteEvent, t: number) => {
    const ts = byMidi.get(e.midi)!;
    let nearest = Infinity;
    for (const u of ts) if (u !== t) nearest = Math.min(nearest, Math.abs(u - t));
    const longNote = 0.4 * sustainMs(e);
    return clamp(Math.min(0.48 * nearest, Math.max(0.6 * beatMs, 180, longNote)), 40, Math.max(450, longNote));
  };

  const used = new Set<number>();
  const match = new Map<number, PlayedNote>();
  const results: NoteResult[] = [];
  for (const x of evs) {
    const w = windowOf(x.e, x.t);
    let best = -1;
    let bd = Infinity;
    played.forEach((p, pi) => {
      if (used.has(pi) || p.midi !== x.e.midi) return;
      const d = Math.abs(p.on - x.t);
      if (d <= w && d < bd) {
        bd = d;
        best = pi;
      }
    });
    if (best >= 0) {
      used.add(best);
      const p = played[best];
      match.set(x.i, p);
      const err = p.on - x.t;
      results.push({ eventIndex: x.i, status: Math.abs(err) <= tol ? 'ok' : 'off', errMs: err, vel: p.vel });
    } else {
      results.push({ eventIndex: x.i, status: 'missed', errMs: null, vel: null });
    }
  }
  // Notes played after the last written note (carrying on past the end) are not judged.
  const endMs = Math.max(0, ...evs.map((x) => x.t)) + 0.5 * beatMs;
  // Unmatched notes are mistakes, except a note that is part of a chord/note that should be sounding
  // at that moment (overlap into the next chord, re-striking a held or tied chord): that is harmless.
  // Only for held notes (a beat or longer): a double strike in a fast passage is still a mistake.
  const sounding = evs
    .filter((x) => sustainMs(x.e) >= beatMs - 1)
    .map((x) => ({ midi: x.e.midi, from: x.t - 150, to: x.t + sustainMs(x.e) + 150 }));
  const extra = played.filter(
    (p, pi) =>
      !used.has(pi) &&
      p.on > -0.5 * beatMs &&
      p.on < endMs &&
      !sounding.some((s) => s.midi === p.midi && p.on >= s.from && p.on <= s.to),
  ).length;
  const matched = match.size;
  const expected = evs.length;
  const notes = accuracy(expected - matched, extra, expected);

  // Timing.
  const errs = results.filter((r) => r.errMs !== null).map((r) => r.errMs!);
  const meanAbs = errs.length ? mean(errs.map(Math.abs)) : null;
  // 100 only within 5 ms on average (about the measuring precision; 1/8 of the tolerance at slow
  // tempos), ~half at the tolerance, 0 at twice it.
  let timing = meanAbs === null ? null : 100 * clamp((2 * tol - meanAbs) / (2 * tol - perfect), 0, 1);

  // Hand sync on shared onsets.
  const groups = new Map<number, { R: number[]; L: number[] }>();
  for (const [i, p] of match) {
    const e = ex.events[i];
    const k = Math.round(e.beat * 1000);
    const g = groups.get(k) ?? { R: [], L: [] };
    g[e.hand].push(p.on);
    groups.set(k, g);
  }
  const syncs = [...groups.values()].filter((g) => g.R.length && g.L.length).map((g) => Math.abs(mean(g.R) - mean(g.L)));
  const syncMs = syncs.length >= 3 ? mean(syncs) : null;
  if (timing !== null && syncMs !== null) timing = 0.8 * timing + 0.2 * 100 * clamp((45 - syncMs) / 35, 0, 1);

  // Dynamics.
  let dynamics: number | null = null;
  const cvs: number[] = [];
  const evenParts: number[] = [];
  const shapeParts: number[] = [];
  for (const hand of ['R', 'L'] as Hand[]) {
    const items = [...match].filter(([i]) => ex.events[i].hand === hand).map(([i, p]) => ({ e: ex.events[i], v: p.vel }));
    if (items.length < 4) continue;
    if (ex.dynamics === 'shape') {
      const r = pearson(items.map((x) => x.e.level ?? 1), items.map((x) => x.v));
      if (r !== null) shapeParts.push(100 * clamp(r / 0.6, 0, 1));
      const byLevel = new Map<number, number[]>();
      for (const x of items) {
        const k = Math.round((x.e.level ?? 1) * 10);
        byLevel.set(k, [...(byLevel.get(k) ?? []), x.v]);
      }
      // Evenness inside each target level (only meaningful for a few discrete levels).
      if (byLevel.size <= 4) {
        const c = mean([...byLevel.values()].map((v) => cv(v)).filter((x): x is number => x !== null));
        if (c > 0) {
          cvs.push(c);
          evenParts.push(evenScore(c));
        }
      }
    } else {
      const c = cv(items.filter((x) => !x.e.accent).map((x) => x.v));
      if (c !== null) {
        cvs.push(c);
        evenParts.push(evenScore(c));
      }
    }
  }
  if (ex.dynamics === 'shape' && shapeParts.length) {
    dynamics = 0.6 * mean(shapeParts) + 0.4 * (evenParts.length ? mean(evenParts) : mean(shapeParts));
  } else if (evenParts.length) dynamics = mean(evenParts);

  // Articulation: note lengths (held notes, staccato, unmarked notes of a beat or more, rests
  // after a note) and legato connections.
  let artOk = 0;
  let artN = 0;
  const lane = (hand: Hand, voice: number) =>
    ex.events.map((e, i) => ({ e, i })).filter((x) => isStruck(x.e) && x.e.hand === hand && x.e.voice === voice).sort((a, b) => a.e.beat - b.e.beat);
  for (const hand of ['R', 'L'] as Hand[]) {
    for (const voice of [0, 1]) {
      const l = lane(hand, voice);
      for (let k = 0; k < l.length; k++) {
        const { e, i } = l[k];
        const p = match.get(i);
        if (!p || p.off === null) continue;
        const lim = lengthLimits(ex, i, beatMs);
        const held = p.off - p.on;
        if (lim.min !== undefined) {
          artN++;
          // The pedal keeps a note sounding, except where holding the key is the exercise.
          const length = lim.why === 'hold' ? held : soundEndOf(p) - p.on;
          if (length >= lim.min) artOk++;
        }
        if (lim.max !== undefined) {
          artN++;
          if (held <= lim.max) artOk++;
        }
        if (e.art === 'legato') {
          // Chords (e.g. thirds) count once: legato if at least one voice connects to the next chord.
          if (k > 0 && Math.abs(l[k - 1].e.beat - e.beat) < 1e-6) continue;
          let n = k + 1;
          while (n < l.length && Math.abs(l[n].e.beat - e.beat) < 1e-6) n++;
          if (n >= l.length) continue;
          const q = match.get(l[n].i);
          if (!q) continue;
          const mates = l.filter((x) => Math.abs(x.e.beat - e.beat) < 1e-6).map((x) => match.get(x.i)).filter((x): x is PlayedNote => !!x && x.off !== null);
          artN++;
          // In pieces the pedal connects notes too; in drills legato is finger work.
          if (mates.some((m) => (ex.family === 'piece' ? soundEndOf(m) : m.off!) >= q.on - 30)) artOk++;
        }
      }
    }
  }
  let articulation = artN >= 3 ? (100 * artOk) / artN : null;

  timing = lenient(timing);
  dynamics = lenient(dynamics);
  articulation = lenient(articulation);
  const overall = combine(notes, [[timing, 0.65], [dynamics, 0.2], [articulation, 0.15]]);

  const points: TimingPoint[] = results
    .map((r) => ({ beat: ex.events[r.eventIndex].beat, hand: ex.events[r.eventIndex].hand, errMs: r.errMs, vel: r.vel, status: r.status }))
    .sort((a, b) => a.beat - b.beat);

  return {
    scores: {
      overall: Math.round(overall),
      notes: Math.round(notes),
      timing: timing === null ? null : Math.round(timing),
      dynamics: dynamics === null ? null : Math.round(dynamics),
      articulation: articulation === null ? null : Math.round(articulation),
      meanAbsMs: meanAbs === null ? null : Math.round(meanAbs),
      tendencyMs: errs.length ? Math.round(median(errs)) : null,
      syncMs: syncMs === null ? null : Math.round(syncMs),
      velocityCv: cvs.length ? Math.round(mean(cvs) * 100) / 100 : null,
      matched,
      missed: expected - matched,
      extra,
      passed: overall >= passThreshold && notes >= 90,
    },
    results,
    points,
  };
}

/** Free voicing: each slot needs its required pitch classes; nothing outside the allowed set. */
function scoreSlots(ex: Exercise, played: PlayedNote[], passThreshold: number): ScoreOutput {
  const beatMs = 60000 / ex.bpm;
  const slots = ex.slots!;
  const results: NoteResult[] = [];
  const points: TimingPoint[] = [];
  const slotScores: number[] = [];
  const errs: number[] = [];
  const vels: number[] = [];
  const used = new Set<PlayedNote>();
  let extra = 0;
  slots.forEach((s, i) => {
    const t = s.beat * beatMs;
    const inWin = played.filter((p) => p.on >= t - 0.3 * beatMs && p.on <= t + Math.min(s.dur, 2) * 0.6 * beatMs);
    inWin.forEach((p) => used.add(p));
    const pcs = new Set(inWin.map((p) => mod(p.midi, 12)));
    const covered = s.required.filter((x) => pcs.has(x)).length;
    const wrong = [...pcs].filter((x) => !s.allowed.includes(x)).length;
    extra += wrong;
    const sc = (covered / s.required.length) * (wrong ? 0.5 : 1);
    slotScores.push(sc);
    const err = inWin.length ? mean(inWin.map((p) => p.on - t)) : null;
    if (err !== null) errs.push(err);
    inWin.forEach((p) => vels.push(p.vel));
    const v = inWin.length ? mean(inWin.map((p) => p.vel)) : null;
    const status: NoteResult['status'] = !inWin.length || sc < 0.5 ? 'missed' : sc < 1 || Math.abs(err!) > 120 ? 'off' : 'ok';
    results.push({ eventIndex: i, status, errMs: err, vel: v });
    points.push({ beat: s.beat, hand: 'R', errMs: err, vel: v, status });
  });
  // Each chord counts as one unit: a chord that is not fully right is a mistake.
  const notes = 100 * clamp(1 - MISTAKE_WEIGHT * (1 - mean(slotScores)), 0, 1);
  const meanAbs = errs.length ? mean(errs.map(Math.abs)) : null;
  // Chords: 0 at 90 ms (or 9 % of a beat at slow tempos), 100 within a ninth of that.
  const lim = Math.max(90, 0.09 * beatMs);
  const timing = lenient(meanAbs === null ? null : 100 * clamp((lim - meanAbs) / (lim * (8 / 9)), 0, 1));
  const c = cv(vels);
  const dynamics = lenient(c === null ? null : evenScore(c));
  const overall = combine(notes, [[timing, 0.75], [dynamics, 0.25]]);
  const matched = results.filter((r) => r.status !== 'missed').length;
  return {
    scores: {
      overall: Math.round(overall),
      notes: Math.round(notes),
      timing: timing === null ? null : Math.round(timing),
      dynamics: dynamics === null ? null : Math.round(dynamics),
      articulation: null,
      meanAbsMs: meanAbs === null ? null : Math.round(meanAbs),
      tendencyMs: errs.length ? Math.round(median(errs)) : null,
      syncMs: null,
      velocityCv: c === null ? null : Math.round(c * 100) / 100,
      matched,
      missed: slots.length - matched,
      extra,
      passed: overall >= passThreshold && notes >= 90,
    },
    results,
    points,
  };
}
