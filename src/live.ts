// Live judgement of single notes while a run is playing. Approximate on purpose: it gives quick
// hints (wrong, extra, early, late, missed, loud, soft, too short / too long); the score after the
// run is the real verdict.

import { isStruck, type Exercise } from './types';
import { exerciseTolerance, lengthLimits } from './scoring';
import type { Strength } from './hints';

/** wrong: a key that isn't written here; extra: a written pitch played once too often (or far off its time). */
export type LiveKind = 'ok' | 'early' | 'late' | 'wrong' | 'extra' | 'missed' | 'short' | 'long';

export interface LiveVerdict {
  kind: LiveKind;
  /** Event index (or chord slot index); missing for wrong and extra notes. */
  index?: number;
  errMs?: number;
  /** How far off (early, late, short, long): 1 slightly, 2 clearly, 3 far. */
  strength?: Strength;
  dyn?: 'loud' | 'soft';
  dynStrength?: Strength;
  midi?: number;
  /** Beat the verdict belongs to (for grouping missed notes of one chord). */
  beat: number;
}

/** Louder/softer than the player's own recent level by this factor counts as too loud/soft. */
const LOUD = [1.3, 1.42, 1.58];
const SOFT = [0.75, 0.62, 0.48];

/** 1–3 by how many of the two upper limits `x` passes. */
const grade = (x: number, two: number, three: number): Strength => (x > three ? 3 : x > two ? 2 : 1);

interface Target {
  i: number;
  midi: number;
  t: number;
  win: number;
  sustain: number;
  level: number;
  beat: number;
  done: boolean;
  /** How long it should be held, from the moment it was played (see lengthLimits). */
  min?: number;
  max?: number;
  /** The key itself has to stay down (hold exercises): the pedal does not help. */
  finger?: boolean;
}

export class LiveJudge {
  readonly tol: number;
  /** Time of the last written note (ms). */
  readonly lastOnset: number;
  private beatMs: number;
  private targets: Target[] = [];
  private norms: number[] = [];
  private slotsStarted = new Set<number>();
  private slotsReported = new Set<number>();
  /** Keys down that matched a written note: when they went down, and how strongly "too long" was said. */
  private held = new Map<number, { g: Target; on: number; long: number }>();

  /** Keys released too early, but still sounding through the pedal. */
  private ringing = new Map<number, { g: Target; on: number }>();

  constructor(private ex: Exercise, private pedal = false) {
    this.beatMs = 60000 / ex.bpm;
    this.tol = exerciseTolerance(ex);
    const onsets = ex.slots ? ex.slots.map((x) => x.beat) : ex.events.filter(isStruck).map((e) => e.beat);
    this.lastOnset = Math.max(0, ...onsets) * this.beatMs;
    if (ex.slots) return;
    const evs = ex.events.map((e, i) => ({ e, i })).filter((x) => isStruck(x.e));
    for (const { e, i } of evs) {
      const t = e.beat * this.beatMs;
      // Window: up to half a beat (at least 200 ms), but less than half the way to the next
      // note of the same pitch so repeated notes are told apart.
      let nearest = Infinity;
      for (const o of evs) if (o.e.midi === e.midi && o.i !== i) nearest = Math.min(nearest, Math.abs(o.e.beat - e.beat) * this.beatMs);
      const win = Math.max(40, Math.min(Math.max(0.5 * this.beatMs, 200), 0.48 * nearest));
      let sustain = e.dur;
      let end = e.beat + e.dur;
      for (;;) {
        const next = ex.events.find((x) => x.tied && x.midi === e.midi && x.hand === e.hand && Math.abs(x.beat - end) < 1e-6);
        if (!next) break;
        sustain += next.dur;
        end += next.dur;
      }
      const lim = lengthLimits(ex, i, this.beatMs);
      this.targets.push({ i, midi: e.midi, t, win, sustain: sustain * this.beatMs, level: e.level ?? 1, beat: e.beat, done: false, min: lim.min, max: lim.max, finger: lim.why === 'hold' });
    }
  }

  /** A key went down at `t` ms (relative to beat 0, latency-corrected). */
  onNote(midi: number, vel: number, t: number): LiveVerdict | null {
    // Notes in the count-in or after the end are not judged (the score ignores them too).
    // Nor notes played after the last written note (carrying on past the end).
    if (t < -0.5 * this.beatMs || t > this.lastOnset + 0.5 * this.beatMs) return null;
    if (this.ex.slots) return this.onSlotNote(midi, t);
    let best: Target | null = null;
    for (const g of this.targets) {
      if (g.done || g.midi !== midi || Math.abs(t - g.t) > g.win) continue;
      if (!best || Math.abs(t - g.t) < Math.abs(t - best.t)) best = g;
    }
    if (!best) {
      // Re-striking a held note (a beat or longer) that should be sounding is harmless, as in the
      // score; a double strike of a short note is a mistake.
      if (this.targets.some((g) => g.midi === midi && g.sustain >= this.beatMs - 1 && t >= g.t - 150 && t <= g.t + g.sustain + 150)) return null;
      // A written pitch close by (already played, or played twice): an extra note; otherwise a wrong key.
      const near = this.targets.some((g) => g.midi === midi && Math.abs(t - g.t) <= 1.5 * this.beatMs);
      return { kind: near ? 'extra' : 'wrong', midi, beat: t / this.beatMs };
    }
    best.done = true;
    this.ringing.delete(midi);
    this.held.set(midi, { g: best, on: t, long: 0 });
    const err = t - best.t;
    return { ...this.timing(err), index: best.i, ...this.dynamics(vel, best.level), beat: best.beat };
  }

  /** A key came up at `t` ms: too short? (Too long is reported by sweep while the key is still down.) */
  onNoteOff(midi: number, t: number): LiveVerdict | null {
    const h = this.held.get(midi);
    if (!h) return null;
    this.held.delete(midi);
    const len = t - h.on;
    if (h.g.min !== undefined && len < h.g.min && this.pedal && !h.g.finger) {
      this.ringing.set(midi, { g: h.g, on: h.on });
      return null;
    }
    if (h.g.min !== undefined && len < h.g.min) return this.tooShort(h.g, midi, len);
    return this.tooLong(h, midi, len);
  }

  /** Pedal down or up at `t` ms: when it comes up, notes it kept sounding may turn out too short. */
  onPedal(down: boolean, t: number): LiveVerdict[] {
    this.pedal = down;
    if (down) return [];
    const out: LiveVerdict[] = [];
    for (const [midi, r] of this.ringing) if (t - r.on < r.g.min!) out.push(this.tooShort(r.g, midi, t - r.on));
    this.ringing.clear();
    return out;
  }

  private timing(err: number): Pick<LiveVerdict, 'kind' | 'errMs' | 'strength'> {
    const off = Math.abs(err) / this.tol;
    const errMs = Math.round(err);
    return off <= 1 ? { kind: 'ok', errMs } : { kind: err < 0 ? 'early' : 'late', errMs, strength: grade(off, 1.6, 2.5) };
  }

  private tooShort(g: Target, midi: number, len: number): LiveVerdict {
    return { kind: 'short', index: g.i, midi, beat: g.beat, strength: grade(1 - len / g.min!, 0.25, 0.55) };
  }

  /** Held past its length: reported once when it happens, and again as it gets worse. */
  private tooLong(h: { g: Target; on: number; long: number }, midi: number, len: number): LiveVerdict | null {
    const max = h.g.max;
    if (max === undefined || len <= max) return null;
    const strength = grade(len - max, Math.min(0.35 * max, 0.5 * this.beatMs), Math.min(0.8 * max, this.beatMs));
    if (strength <= h.long) return null;
    h.long = strength;
    return { kind: 'long', index: h.g.i, midi, beat: h.g.beat, strength };
  }

  /** Compare with the player's own recent level (accented notes are expected to be louder). */
  private dynamics(vel: number, level: number): Pick<LiveVerdict, 'dyn' | 'dynStrength'> {
    const norm = vel / level;
    const recent = this.norms.slice(-8);
    this.norms.push(norm);
    if (recent.length < 3) return {};
    const sorted = [...recent].sort((a, b) => a - b);
    const base = sorted[sorted.length >> 1];
    const r = norm / base;
    if (r > LOUD[0]) return { dyn: 'loud', dynStrength: grade(r, LOUD[1], LOUD[2]) };
    if (r < SOFT[0]) return { dyn: 'soft', dynStrength: grade(-r, -SOFT[1], -SOFT[2]) };
    return {};
  }

  private onSlotNote(midi: number, t: number): LiveVerdict | null {
    const slots = this.ex.slots!;
    const k = slots.findIndex((s) => t >= (s.beat - 0.3) * this.beatMs && t < (s.beat + s.dur) * this.beatMs);
    if (k < 0) return { kind: 'wrong', midi, beat: t / this.beatMs };
    const s = slots[k];
    if (!s.allowed.includes(((midi % 12) + 12) % 12)) return { kind: 'wrong', midi, index: k, beat: s.beat };
    if (this.slotsStarted.has(k)) return null;
    this.slotsStarted.add(k);
    const err = t - s.beat * this.beatMs;
    return { ...this.timing(err), index: k, beat: s.beat };
  }

  /** Notes whose time has passed without being played, up to `t` ms. */
  sweep(t: number): LiveVerdict[] {
    const out: LiveVerdict[] = [];
    if (this.ex.slots) {
      this.ex.slots.forEach((s, k) => {
        if (this.slotsStarted.has(k) || this.slotsReported.has(k)) return;
        if (t > (s.beat + Math.min(s.dur, 2) * 0.6) * this.beatMs) {
          this.slotsReported.add(k);
          out.push({ kind: 'missed', index: k, beat: s.beat });
        }
      });
      return out;
    }
    for (const g of this.targets) {
      if (!g.done && t > g.t + g.win) {
        g.done = true;
        out.push({ kind: 'missed', index: g.i, midi: g.midi, beat: g.beat });
      }
    }
    // Keys still down past their length into a rest.
    for (const [midi, h] of this.held) {
      const v = this.tooLong(h, midi, t - h.on);
      if (v) out.push(v);
    }
    return out;
  }
}
