import { reading } from './families/reading';
import { STUDIES } from './families/studies';
import { piece } from './families/piece';
import { flashcards } from './families/flashcards';
import type { NoteEvent, Exercise, FamilyId } from './types';
import type { Ctx, Family } from './families/common';
import { TECHNIQUE } from './families/technique';
import { HARMONY } from './families/harmony';
import { RHYTHM_FAMILIES } from './families/rhythm';
import { makeRng } from './rng';
import { addFingering, sparseFingering } from './fingermodel';

export const FAMILIES: Family[] = [...TECHNIQUE, ...HARMONY, ...RHYTHM_FAMILIES, reading, flashcards, ...STUDIES, piece];

export function familyById(id: FamilyId): Family {
  const f = FAMILIES.find((x) => x.id === id);
  if (!f) throw new Error(`unknown family ${id}`);
  return f;
}

export function tempoDifficulty(f: Family, p: unknown, bpm: number): number {
  const nps = (bpm / 60) * f.density(p);
  return f.tempo.slope * Math.log2(nps / f.tempo.ref);
}

export function bpmFor(f: Family, p: unknown, td: number): number {
  const raw = (60 * f.tempo.ref * 2 ** (td / f.tempo.slope)) / f.density(p);
  const step = raw < 80 ? 2 : 4;
  return Math.min(f.tempo.max, Math.max(f.tempo.min, Math.round(raw / step) * step));
}

/** The left hand stays where a left hand plays: below about E4 and below the right hand, not lower than A1. */
const LH_TOP = 64;
const LH_FLOOR = 33;
/** Below this the LH is moved only as a last resort (low and muddy); moving the RH up is preferred. */
const LH_COMFORT = 45;
/** The RH is moved up for a clash only while it stays at or below this. */
const RH_CEIL = 77;

const octaveShift = (events: NoteEvent[], hand: 'R' | 'L', semis: number): NoteEvent[] =>
  semis ? events.map((e) => (e.hand === hand ? { ...e, midi: e.midi + semis, pitch: { ...e.pitch, octave: e.pitch.octave + semis / 12 } } : e)) : events;

/** Notes of the two hands that sound at the same time with the LH at or above the RH: the same keys. */
function handsClash(events: NoteEvent[]): boolean {
  const R = events.filter((e) => e.hand === 'R');
  const L = events.filter((e) => e.hand === 'L');
  return R.some((r) => L.some((l) => l.midi >= r.midi && l.beat < r.beat + r.dur - 1e-6 && r.beat < l.beat + l.dur - 1e-6));
}

function handRegisters(events: NoteEvent[]): NoteEvent[] {
  const lh = events.filter((e) => e.hand === 'L').map((e) => e.midi);
  // No left hand, or hands that share a key on purpose (contrary motion from the unison): as built.
  if (!lh.length || events.some((e) => e.shared)) return events;
  let shift = 0;
  const hi = Math.max(...lh);
  const lo = Math.min(...lh);
  while (hi - shift > LH_TOP && lo - shift - 12 >= LH_FLOOR) shift += 12;
  let out = octaveShift(events, 'L', -shift);
  // The hands must not need the same keys at the same time.
  for (let k = 0; k < 3 && handsClash(out); k++) {
    const l = out.filter((e) => e.hand === 'L').map((e) => e.midi);
    const r = out.filter((e) => e.hand === 'R').map((e) => e.midi);
    if (Math.min(...l) - 12 >= LH_COMFORT) out = octaveShift(out, 'L', -12);
    else if (Math.max(...r) + 12 <= RH_CEIL) out = octaveShift(out, 'R', 12);
    else if (Math.min(...l) - 12 >= LH_FLOOR) out = octaveShift(out, 'L', -12);
    else break;
  }
  return out;
}

/** `fingers: false` skips the fingering search (for candidates that are only compared, not shown). */
export function buildExercise(f: Family, p: unknown, bpm: number, seed: number, opts: { fingers?: boolean } = {}): Exercise {
  const raw = f.build(p, bpm);
  // Pieces keep their written register; generated exercises keep the LH in its zone.
  // Generated exercises: keep the LH in its zone, and give every note a finger (the family's own
  // fingering stays; sight-reading shows only the first finger and position changes).
  const built = raw.exact ? raw : { ...raw, events:
          opts.fingers === false
            ? handRegisters(raw.events)
            : f.id === 'reading'
              ? sparseFingering(addFingering(handRegisters(raw.events)))
              : addFingering(handRegisters(raw.events)),
      };
  const structural = f.structural(p);
  // Safety net: loops are 1, 2, 4, 8 or 16 bars (extra bars are rests).
  const bars = built.totalBeats / built.beatsPerBar;
  let pow = 1;
  while (pow < bars - 1e-9) pow *= 2;
  if (built.exact) pow = Math.ceil(bars - 1e-9);
  return {
    ...built,
    totalBeats: pow * built.beatsPerBar,
    family: f.id,
    seed,
    bpm,
    structural,
    difficulty: structural + tempoDifficulty(f, p, bpm),
  };
}

export interface Generated {
  exercise: Exercise;
  params: unknown;
}

/**
 * Sample random variants of a family and pick one whose difficulty lands near `target`.
 * Structure (key, pattern, hands…) is random; tempo is solved for so that the total fits.
 */
export function generate(
  f: Family,
  target: number,
  seed: number,
  keyWeight: Ctx['keyWeight'] = () => 1,
  accept: (p: any) => boolean = () => true,
  maxTempo = Infinity,
  adjust: (p: any) => any = (p) => p,
): Generated {
  const rng = makeRng(seed);
  const ctx: Ctx = { rng, keyWeight };
  type Cand = { p: unknown; s: number; lo: number; hi: number };
  const cands: Cand[] = [];
  const rejected: Cand[] = [];
  for (let i = 0; i < 400 && cands.length < 40; i++) {
    const p = adjust(f.sample(ctx));
    const s = f.structural(p);
    const c = { p, s, lo: s + tempoDifficulty(f, p, f.tempo.min), hi: s + tempoDifficulty(f, p, f.tempo.max) };
    if (accept(p)) cands.push(c);
    else if (rejected.length < 40) rejected.push(c);
  }
  // If the gate lets nothing through, fall back to ungated variants.
  if (!cands.length) cands.push(...rejected);
  const feasible = cands.filter((c) => c.lo <= target + 0.25 && c.hi >= target - 0.25);
  let chosen: Cand;
  if (feasible.length) {
    // Prefer structures that leave a moderate tempo component (not crawling, not racing).
    const ws = feasible.map((c) => Math.exp(-((target - c.s - 0.3) ** 2) / 0.9));
    let r = rng() * ws.reduce((a, b) => a + b, 0);
    chosen = feasible[feasible.length - 1];
    for (let i = 0; i < feasible.length; i++) {
      r -= ws[i];
      if (r <= 0) {
        chosen = feasible[i];
        break;
      }
    }
  } else {
    chosen = cands.reduce((a, b) => {
      const da = target < a.lo ? a.lo - target : target > a.hi ? target - a.hi : 0;
      const db = target < b.lo ? b.lo - target : target > b.hi ? target - b.hi : 0;
      return db < da ? b : a;
    });
  }
  // Tempo may carry only part of the difficulty; beyond that the structure has to get harder.
  const bpm = bpmFor(f, chosen.p, Math.min(maxTempo, target - chosen.s));
  return { exercise: buildExercise(f, chosen.p, bpm, seed), params: chosen.p };
}

/** Same structure, different tempo (used for "slower" / "faster" retries). */
export function retempo(f: Family, p: unknown, bpm: number, seed: number): Exercise {
  return buildExercise(f, p, Math.min(f.tempo.max, Math.max(f.tempo.min, bpm)), seed);
}

/** How many times to repeat a pattern in one run: up to maxReps, keeping a run around 30 seconds. */
export function autoReps(ex: Exercise, maxReps = 4, maxSeconds = 30): number {
  const secs = (ex.totalBeats * 60) / ex.bpm;
  const n = Math.max(1, Math.min(maxReps, Math.floor(maxSeconds / Math.max(1, secs))));
  return n >= 4 ? 4 : n >= 2 ? 2 : 1; // 1×, 2× or 4×, never 3×
}

/** Repeat the exercise n times back to back (events, chord slots and labels). */
export function withRepeats(ex: Exercise, n: number): Exercise {
  if (n <= 1) return { ...ex, reps: 1, baseBeats: ex.totalBeats, baseEvents: ex.events.length, baseSlots: ex.slots?.length ?? 0 };
  const T = ex.totalBeats;
  const events = [];
  for (let k = 0; k < n; k++) {
    for (const e of ex.events) {
      events.push({ ...e, beat: e.beat + k * T, tuplet: e.tuplet ? { ...e.tuplet, id: e.tuplet.id + k * 100000 } : undefined });
    }
  }
  const slots = ex.slots ? Array.from({ length: n }, (_, k) => ex.slots!.map((s) => ({ ...s, beat: s.beat + k * T }))).flat() : undefined;
  const labels = ex.labels ? Array.from({ length: n }, (_, k) => ex.labels!.map((l) => ({ ...l, beat: l.beat + k * T }))).flat() : undefined;
  return {
    ...ex,
    events,
    slots,
    labels,
    totalBeats: T * n,
    reps: n,
    baseBeats: T,
    baseEvents: ex.events.length,
    baseSlots: ex.slots?.length ?? 0,
  };
}
