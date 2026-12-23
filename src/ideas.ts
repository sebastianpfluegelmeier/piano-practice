// Ideas: MIDI recordings to the metronome, transcribed into notation (auto-quantized, key detected,
// split into the two hands) and kept in a list. Pure functions here; the screen is in ui/ideas.ts.
import { midiOf, mod, makeKey, type Key, type Pitch } from './theory';
import type { Exercise, NoteEvent } from './types';

/** One played note, in ms from beat 0 (the first downbeat after the count-in). */
export interface RawNote {
  midi: number;
  vel: number;
  on: number;
  off: number;
}

/** Sustain pedal changes, in ms from beat 0. */
export interface PedalEvent {
  t: number;
  down: boolean;
}

export type Grid = 'auto' | '8' | '16' | '8t';

export interface Idea {
  id: string;
  name: string;
  created: number;
  bpm: number;
  beatsPerBar: number;
  notes: RawNote[];
  pedal: PedalEvent[];
  grid: Grid;
}

// ---------------------------------------------------------------- key and spelling

const MAJOR_PROFILE = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88];
const MINOR_PROFILE = [6.33, 2.68, 3.52, 5.38, 2.6, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17];
const MAJOR_NAMES = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];
const MINOR_NAMES = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'G#', 'A', 'Bb', 'B'];

function corr(a: number[], b: number[]): number {
  const ma = a.reduce((x, y) => x + y, 0) / 12;
  const mb = b.reduce((x, y) => x + y, 0) / 12;
  let num = 0, da = 0, db = 0;
  for (let i = 0; i < 12; i++) {
    num += (a[i] - ma) * (b[i] - mb);
    da += (a[i] - ma) ** 2;
    db += (b[i] - mb) ** 2;
  }
  return da && db ? num / Math.sqrt(da * db) : 0;
}

/** Krumhansl–Schmuckler key finding, weighting pitch classes by duration (C major if unclear). */
export function detectKey(notes: { midi: number; dur: number }[]): Key {
  const hist = new Array(12).fill(0);
  for (const n of notes) hist[n.midi % 12] += Math.max(0.25, Math.min(4, n.dur));
  if (hist.every((x) => x === 0)) return makeKey('C', 'major');
  let best = { r: -2, key: makeKey('C', 'major') };
  for (let t = 0; t < 12; t++) {
    const rot = (p: number[]) => p.map((_, i) => p[mod(i - t, 12)]);
    const rM = corr(hist, rot(MAJOR_PROFILE));
    const rm = corr(hist, rot(MINOR_PROFILE));
    if (rM > best.r) best = { r: rM, key: makeKey(MAJOR_NAMES[t], 'major') };
    if (rm > best.r) best = { r: rm, key: makeKey(MINOR_NAMES[t], 'minor') };
  }
  return best.key;
}

const LETTER_PC = [0, 2, 4, 5, 7, 9, 11];
/** Scale degree (0-6) for each semitone above the tonic: chromatic notes as ♭2 ♭3 ♯4 ♭6 ♭7 (major), ♭2 ♯4 ♯6 ♯7 (minor). */
const DEG_MAJOR = [0, 1, 1, 2, 2, 3, 3, 4, 5, 5, 6, 6];
const DEG_MINOR = [0, 1, 1, 2, 2, 3, 3, 4, 5, 5, 6, 6];

/** Spell a key in the key: diatonic notes by the key signature, chromatic ones by their usual function. */
export function spell(midi: number, key: Key): Pitch {
  const tpc = mod(LETTER_PC[key.tonic.letter] + key.tonic.acc, 12);
  const r = mod(midi - tpc, 12);
  const deg = (key.mode === 'major' ? DEG_MAJOR : DEG_MINOR)[r];
  const letter = (key.tonic.letter + deg) % 7;
  let acc = mod(midi - LETTER_PC[letter], 12);
  if (acc > 6) acc -= 12;
  if (Math.abs(acc) > 2) acc = 0; // cannot happen with the tables, kept for safety
  const octave = Math.floor((midi - acc - LETTER_PC[letter]) / 12) - 1;
  const p = { letter, acc, octave };
  return midiOf(p) === midi ? p : { letter, acc, octave: octave + (midi - midiOf(p)) / 12 };
}

// ---------------------------------------------------------------- quantizing

const SUBS: Record<Exclude<Grid, 'auto'>, number> = { '8': 2, '16': 4, '8t': 3 };

/**
 * The grid of each beat: in auto mode the simplest one that fits the onsets in that beat well
 * (eighths, then sixteenths, then eighth triplets); otherwise the chosen one.
 */
export function beatGrids(onsets: number[], nBeats: number, grid: Grid): number[] {
  const out = new Array(nBeats).fill(grid === 'auto' ? 2 : SUBS[grid]);
  if (grid !== 'auto') return out;
  const byBeat: number[][] = Array.from({ length: nBeats }, () => []);
  for (const b of onsets) {
    // An onset just before a beat belongs to that beat (played early).
    const i = Math.floor(b + 0.125);
    if (i >= 0 && i < nBeats) byBeat[i].push(b - i);
  }
  for (let i = 0; i < nBeats; i++) {
    const xs = byBeat[i].filter((x) => x > 0.06 && x < 0.94);
    if (!xs.length) continue;
    const err = (n: number) => xs.reduce((s, x) => s + (x - Math.round(x * n) / n) ** 2, 0) / xs.length;
    // Error in beats², plus a preference for simpler grids (they read more easily).
    const cost: [number, number][] = [[2, err(2)], [4, err(4) + 0.0012], [3, err(3) + 0.002]];
    out[i] = cost.sort((a, b) => a[1] - b[1])[0][0];
  }
  return out;
}

const snap = (b: number, grids: number[]) => {
  const i = Math.floor(b + 0.125);
  const n = grids[Math.max(0, Math.min(grids.length - 1, i))] ?? 4;
  return Math.max(0, Math.round(b * n) / n);
};

/** Onset/offset snapping to a beat's grid (offsets use the grid of the beat they fall in). */
function snapOff(b: number, grids: number[]) {
  const i = Math.floor(b);
  const n = grids[Math.max(0, Math.min(grids.length - 1, i))] ?? 4;
  return Math.round(b * n) / n;
}

// ---------------------------------------------------------------- transcription

export interface Transcription {
  ex: Exercise;
  key: Key;
  bars: number;
  /** For each event: the played note it came from (continuations of tied notes point to the same one). */
  source: number[];
}

const EPS = 1e-6;

/** Where the hands split: notes from middle C up are right hand; a chord keeps together if it spans less than an octave. */
const SPLIT = 60;

/**
 * Turn a recording into notation: quantize (per-beat auto grid), one voice per hand (each chord lasts
 * until the hand's next chord or its release), ties across bar lines and triplet beats, key from the
 * notes, leading empty bars dropped.
 */
export function transcribe(idea: Pick<Idea, 'notes' | 'bpm' | 'beatsPerBar' | 'grid'>): Transcription {
  const beatMs = 60000 / idea.bpm;
  const bpb = idea.beatsPerBar;
  // Notes played during the count-in (a pickup) move the start back by whole bars.
  const earliest = Math.min(0, ...idea.notes.map((n) => n.on / beatMs));
  const pre = earliest < -0.2 ? Math.ceil((-earliest - 0.2) / bpb) * bpb : 0;
  const notes = idea.notes
    .map((n, i) => ({ ...n, i, b0: n.on / beatMs + pre, b1: n.off / beatMs + pre }))
    .filter((n) => n.b1 > n.b0);
  const emptyKey = makeKey('C', 'major');
  if (!notes.length) {
    const ex = exerciseOf([], emptyKey, bpb, 1, idea.bpm);
    return { ex, key: emptyKey, bars: 1, source: [] };
  }
  const nBeats = Math.ceil(Math.max(...notes.map((n) => n.b1)) + 2);
  const grids = beatGrids(notes.map((n) => n.b0), nBeats, idea.grid);
  // Drop whole empty bars before the first note.
  const firstBeat = snap(Math.min(...notes.map((n) => n.b0)), grids);
  const shiftBars = Math.max(0, Math.floor((firstBeat + EPS) / bpb));
  const shift = shiftBars * bpb;
  const shiftedGrids = grids.slice(shift);

  type Q = { i: number; midi: number; on: number; off: number; dur: number };
  const q: Q[] = notes.map((n) => {
    const on = snap(n.b0, grids) - shift;
    // Keys are usually let go a little before the next note's time: lean the release later.
    let off = snapOff(n.b1 + 0.12, grids) - shift;
    const unit = 1 / (shiftedGrids[Math.max(0, Math.floor(on + EPS))] ?? 4);
    if (off < on + unit - EPS) off = on + unit;
    return { i: n.i, midi: n.midi, on, off, dur: n.b1 - n.b0 };
  });

  // Hands: by pitch, with chords kept together when they sit close to the split.
  const hands: Record<'R' | 'L', Q[]> = { R: [], L: [] };
  const byOnset = new Map<number, Q[]>();
  for (const n of q) {
    const k = Math.round(n.on * 1e4);
    byOnset.set(k, [...(byOnset.get(k) ?? []), n]);
  }
  for (const group of byOnset.values()) {
    const lo = Math.min(...group.map((n) => n.midi));
    const hi = Math.max(...group.map((n) => n.midi));
    if (hi - lo < 12 && lo >= SPLIT - 5 && hi < SPLIT + 7) {
      // A small chord around middle C: one hand, by its middle.
      const h = (lo + hi) / 2 >= SPLIT ? 'R' : 'L';
      hands[h].push(...group);
    } else for (const n of group) hands[n.midi >= SPLIT ? 'R' : 'L'].push(n);
  }

  const key = detectKey(q.map((n) => ({ midi: n.midi, dur: n.off - n.on })));
  const lastEnd = Math.max(...q.map((n) => n.off));
  const bars = Math.max(1, Math.ceil((lastEnd - EPS) / bpb));
  const total = bars * bpb;
  const gridAt = (b: number) => shiftedGrids[Math.floor(b + EPS)] ?? 2;
  const isTriplet = (beat: number) => gridAt(beat) === 3;

  const events: NoteEvent[] = [];
  const source: number[] = [];
  let tupletId = 1;
  const tupletIds = new Map<string, number>();
  for (const hand of ['R', 'L'] as const) {
    const hs = hands[hand];
    if (!hs.length) continue;
    // Chords: notes with the same onset.
    const chords: { on: number; ns: Q[]; off: number }[] = [];
    for (const n of [...hs].sort((x, y) => x.on - y.on)) {
      const c = chords[chords.length - 1];
      if (c && Math.abs(c.on - n.on) < 1e-3) {
        c.ns.push(n);
        c.off = Math.max(c.off, n.off);
      } else chords.push({ on: n.on, ns: [n], off: n.off });
    }
    // A triplet beat that starts with a rest in this hand: move its first chord to the beat (rare).
    for (const c of chords) {
      const b = Math.floor(c.on + EPS);
      if (isTriplet(b) && c.on > b + EPS) {
        const covered = chords.some((d) => d !== c && d.on < b - EPS && d.off > b + EPS);
        if (!covered && !chords.some((d) => d !== c && d.on >= b - EPS && d.on < c.on - EPS)) c.on = b;
      }
    }
    // Beats written as triplets in this hand: a triplet grid and a chord starting inside the beat.
    const tb = (b: number) => isTriplet(b) && chords.some((c) => c.on > b + EPS && c.on < b + 1 - EPS);
    chords.forEach((c, k) => {
      const next = k + 1 < chords.length ? chords[k + 1].on : total;
      let end = Math.min(c.off, next);
      // Small gaps (shorter than a sixteenth, or a third of the time to the next chord) are legato.
      const gap = next - end;
      if (gap > EPS && gap < Math.min(0.25 + EPS, (next - c.on) / 3)) end = next;
      const b = Math.floor(end - EPS);
      // In a triplet beat the notes fill the beat (no rests inside a triplet) …
      if (tb(b) && end < Math.min(next, b + 1) - EPS) end = Math.min(next, b + 1);
      // … and outside one, an end on a triplet third goes to the nearest half beat.
      else if (!tb(b) && Math.abs(end * 4 - Math.round(end * 4)) > EPS) {
        end = Math.max(c.on + 0.5, Math.min(next, Math.round(end * 2) / 2));
      }
      c.off = Math.max(end, c.on + EPS);
    });
    for (const c of chords) {
      // Cut at bar lines and at the edges of triplet beats; later pieces are tied.
      const cuts = [c.on];
      for (let t = Math.floor(c.on + EPS) + 1; t < c.off - EPS; t++) if (t % bpb === 0 || tb(t) || tb(t - 1)) cuts.push(t);
      cuts.push(c.off);
      for (let s = 0; s + 1 < cuts.length; s++) {
        const from = cuts[s];
        const dur = cuts[s + 1] - from;
        const beat = Math.floor(from + EPS);
        let tuplet;
        if (tb(beat)) {
          const tk = `${hand}${beat}`;
          if (!tupletIds.has(tk)) tupletIds.set(tk, tupletId++);
          tuplet = { id: tupletIds.get(tk)!, n: 3, span: 1 };
        }
        for (const n of c.ns) {
          events.push({ pitch: spell(n.midi, key), midi: n.midi, hand, voice: 0, beat: from, dur, tied: s > 0 ? true : undefined, tuplet });
          source.push(n.i);
        }
      }
    }
  }
  const order = events.map((_, i) => i).sort((a, b) => events[a].beat - events[b].beat || events[a].midi - events[b].midi);
  return { ex: exerciseOf(order.map((i) => events[i]), key, bpb, bars, idea.bpm), key, bars, source: order.map((i) => source[i]) };
}

function exerciseOf(events: NoteEvent[], key: Key, bpb: number, bars: number, bpm: number): Exercise {
  return {
    family: 'piece',
    seed: 0,
    title: 'Idea',
    subtitle: '',
    instructions: '',
    params: {},
    key,
    beatsPerBar: bpb,
    timeSig: `${bpb}/4`,
    exact: true,
    grandStaff: true,
    bpm,
    totalBeats: bars * bpb,
    events,
    dynamics: 'even',
    difficulty: 0,
    structural: 0,
  };
}

// ---------------------------------------------------------------- playback and export

/** Effective sounding end of each note with the sustain pedal (ms). */
export function pedalledOffs(notes: RawNote[], pedal: PedalEvent[]): number[] {
  const ups = pedal.filter((p) => !p.down).map((p) => p.t).sort((a, b) => a - b);
  const isDown = (t: number) => {
    let down = false;
    for (const p of pedal) if (p.t <= t) down = p.down;
    return down;
  };
  return notes.map((n) => {
    if (!isDown(n.off)) return n.off;
    const up = ups.find((t) => t > n.off);
    return up ?? n.off + 2000;
  });
}

/** Standard MIDI file (format 0, 480 ticks per quarter) of the recording as played. */
export function toMidiFile(idea: Idea): Uint8Array {
  const tpq = 480;
  const msToTick = (ms: number) => Math.max(0, Math.round((ms / (60000 / idea.bpm)) * tpq));
  const evs: { t: number; d: number[] }[] = [];
  const t0 = Math.min(0, ...idea.notes.map((n) => n.on));
  for (const n of idea.notes) {
    evs.push({ t: msToTick(n.on - t0), d: [0x90, n.midi, Math.max(1, n.vel)] });
    evs.push({ t: msToTick(n.off - t0), d: [0x80, n.midi, 0] });
  }
  for (const p of idea.pedal) evs.push({ t: msToTick(p.t - t0), d: [0xb0, 64, p.down ? 127 : 0] });
  evs.sort((a, b) => a.t - b.t || (a.d[0] === 0x80 ? -1 : 1));
  const vlq = (v: number) => {
    const out = [v & 0x7f];
    while ((v >>= 7)) out.unshift((v & 0x7f) | 0x80);
    return out;
  };
  const us = Math.round(60000000 / idea.bpm);
  const track: number[] = [
    0, 0xff, 0x51, 3, (us >> 16) & 255, (us >> 8) & 255, us & 255,
    0, 0xff, 0x58, 4, idea.beatsPerBar, 2, 24, 8,
  ];
  let last = 0;
  for (const e of evs) {
    track.push(...vlq(e.t - last), ...e.d);
    last = e.t;
  }
  track.push(0, 0xff, 0x2f, 0);
  const head = [0x4d, 0x54, 0x68, 0x64, 0, 0, 0, 6, 0, 0, 0, 1, (tpq >> 8) & 255, tpq & 255];
  const len = track.length;
  return new Uint8Array([...head, 0x4d, 0x54, 0x72, 0x6b, (len >> 24) & 255, (len >> 16) & 255, (len >> 8) & 255, len & 255, ...track]);
}
