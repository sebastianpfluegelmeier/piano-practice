// Grand-staff rendering with VexFlow, with a map from exercise events to SVG elements.
import {
  Renderer, Stave, StaveNote, Voice, Formatter, Accidental, Beam, Tuplet, StaveConnector, StaveTie,
  Articulation, GhostNote, Fraction, BarlineType, Dot, type StemmableNote, type Tickable,
} from 'vexflow/bravura';
import type { Exercise, Hand, NoteEvent } from './types';
import { vfKey, vfKeySpec, keyAccidentals } from './theory';

export interface Rendered {
  /** SVG elements for each event index (or slot index in free-voicing mode). */
  els: Map<number, Element>;
  /** Cursor anchors: x position and system for each distinct onset beat. */
  anchors: { beat: number; x: number; sys: number; k?: number }[];
  /** Staves per system (1 or 2). */
  staves: number;
  systems: { top: number; height: number; startBeat: number; endBeat: number }[];
  /** Note area of each bar (after clef/key/time signature), for hiding bars not yet revealed. */
  bars: { bar: number; sys: number; x0: number; x1: number }[];
  svg: SVGSVGElement;
}

let fontsReady: Promise<void> | null = null;
export function loadNotationFonts(): Promise<void> {
  // The bravura entry embeds the fonts; just wait until the browser has them.
  fontsReady ??= Promise.race([
    Promise.all([document.fonts.load('30px Bravura'), document.fonts.load('12px Academico')]).then(() => undefined),
    new Promise<void>((r) => setTimeout(r, 3000)),
  ]).catch(() => undefined);
  return fontsReady;
}

const DURS: [number, string, number][] = [
  [4, 'w', 0], [3, 'h', 1], [2, 'h', 0], [1.5, 'q', 1], [1, 'q', 0], [0.75, '8', 1], [0.5, '8', 0],
  [0.375, '16', 1], [0.25, '16', 0], [0.125, '32', 0],
];
const EPS = 1e-4;
let showFingers = true;
/** In eighth-note meters notes are not split at quarter beats (the groups define the pulse). */
let meterMode = false;

function split(beats: number): [string, number][] {
  const out: [string, number][] = [];
  let left = beats;
  let guard = 0;
  while (left > EPS && guard++ < 12) {
    const d = DURS.find(([b]) => b <= left + EPS);
    if (!d) break;
    out.push([d[1], d[2]]);
    left -= d[0];
  }
  return out;
}

/** Split a duration so pieces don't hide a beat: e.g. 1.5 starting off-beat → 0.5 + 1. */
function splitAt(start: number, beats: number): [string, number][] {
  if (meterMode) return split(beats);
  const frac = start - Math.floor(start + EPS);
  if (frac > EPS && beats > 1 - frac + EPS && ![0.75, 1.5, 3].some((x) => Math.abs(x - beats) < EPS)) {
    return [...split(1 - frac), ...split(beats - (1 - frac))];
  }
  return split(beats);
}

interface Group {
  beat: number;
  dur: number;
  idx: number[];
  evs: NoteEvent[];
}

function groupsOf(events: { e: NoteEvent; i: number }[]): Group[] {
  const map = new Map<number, Group>();
  for (const { e, i } of events) {
    const k = Math.round(e.beat * 1e4);
    const g = map.get(k) ?? { beat: e.beat, dur: e.dur, idx: [], evs: [] };
    g.idx.push(i);
    g.evs.push(e);
    g.dur = Math.max(g.dur, e.dur);
    map.set(k, g);
  }
  return [...map.values()].sort((a, b) => a.beat - b.beat);
}

interface Built {
  notes: Tickable[];
  beamable: StemmableNote[];
  tuplets: Tuplet[];
  ties: [StaveNote, StaveNote][];
  owners: { note: StaveNote; idx: number[]; beat: number }[];
  /** First note of the bar when it continues a tie from the previous bar. */
  tiedIn?: StaveNote;
  /** Last sounding note of the bar (for ties into the next bar). */
  lastNote?: StaveNote;
  /** Notes with finger numbers, drawn after the beams (when the stems are final). */
  fingers: { sn: StaveNote; evs: NoteEvent[]; top: boolean; art: boolean }[];
}

function buildVoice(
  groups: Group[], m0: number, m1: number, clef: 'treble' | 'bass', voice: 0 | 1, hand: Hand, fill: 'rest' | 'ghost', multi: boolean,
  /** Diatonic step (octave * 7 + letter) the upper voice's rests must sit above (the lower voice's top note). */
  restAbove?: number,
): Built {
  const notes: Tickable[] = [];
  const beamable: StemmableNote[] = [];
  const tuplets: Tuplet[] = [];
  const ties: [StaveNote, StaveNote][] = [];
  const owners: Built['owners'] = [];
  const fingers: Built['fingers'] = [];
  let lastSounding: StaveNote | null = null;
  let lastEnd = -1;
  let restKey = clef === 'treble' ? (voice === 1 ? 'e/4' : 'b/4') : voice === 1 ? 'f/2' : 'd/3';
  if (voice === 0 && multi && restAbove !== undefined) {
    // Keep the upper voice's rests clear of a held lower note (a third above it at least).
    const mid = clef === 'treble' ? 4 * 7 + 6 : 3 * 7 + 1;
    const at = Math.max(mid, restAbove + 3);
    restKey = `${'cdefgab'[at % 7]}/${Math.floor(at / 7)}`;
  }
  const stem = voice === 1 ? -1 : 1;
  const pad = (from: number, to: number) => {
    if (to - from <= EPS) return;
    if (fill === 'rest' && Math.abs(from - m0) < EPS && Math.abs(to - m1) < EPS && !multi) {
      // A whole empty bar gets the whole-bar rest, centred, in any meter.
      const n = new StaveNote({ keys: [clef === 'treble' ? 'd/5' : 'f/3'], duration: 'wr', clef, alignCenter: true });
      const q = Math.round((m1 - m0) * 8);
      if (q !== 32) n.applyTickMultiplier(q, 32);
      notes.push(n);
      return;
    }
    for (const [d, dots] of splitAt(from - m0, to - from)) {
      const n = fill === 'ghost' ? new GhostNote({ duration: d, dots }) : new StaveNote({ keys: [restKey], duration: d + 'r', dots, clef });
      if (dots && n instanceof StaveNote) Dot.buildAndAttach([n], { all: true });
      notes.push(n);
    }
  };
  const mk = (g: Group, d: string, dots: number) => {
    const keys = [...g.evs].sort((a, b) => a.midi - b.midi).map((e) => vfKey(e.pitch));
    const n = new StaveNote(multi ? { keys, duration: d, dots, clef, stemDirection: stem } : { keys, duration: d, dots, clef, autoStem: true });
    if (dots) Dot.buildAndAttach([n], { all: true });
    return n;
  };
  const decorate = (sn: StaveNote, g: Group) => {
    const e0 = g.evs[0];
    if (e0.art === 'staccato') sn.addModifier(new Articulation('a.').setPosition(voice === 1 ? 4 : 3), 0);
    if (e0.accent) sn.addModifier(new Articulation('a>').setPosition(voice === 1 ? 4 : 3), 0);
    if (showFingers && g.evs.some((e) => e.finger)) {
      const top = hand === 'R' && voice === 0;
      // Accents / staccato dots sit above in voice 0 and below in voice 1: make room when on the finger's side.
      const art = !!(e0.accent || e0.art === 'staccato') && top === (voice === 0);
      fingers.push({ sn, evs: g.evs, top, art });
    }
  };
  let cur = m0;
  let k = 0;
  while (k < groups.length) {
    const g = groups[k];
    pad(cur, g.beat);
    const e0 = g.evs[0];
    if (e0.tuplet) {
      const tid = e0.tuplet.id;
      const run: Group[] = [];
      while (k < groups.length && groups[k].evs[0].tuplet?.id === tid) run.push(groups[k++]);
      const { n, span } = e0.tuplet;
      const normal = 2 ** Math.floor(Math.log2(n));
      const disp = split(span / normal)[0];
      const tn = run.map((rg, ri) => {
        // Written value from the real length (a triplet may hold an eighth and a quarter).
        const next = ri + 1 < run.length ? run[ri + 1].beat : run[0].beat + span;
        const pieces = split(((next - rg.beat) * n) / normal);
        const [d, dots] = pieces.length === 1 ? pieces[0] : disp;
        const sn = mk(rg, d, dots);
        decorate(sn, rg);
        owners.push({ note: sn, idx: rg.idx, beat: rg.beat });
        return sn;
      });
      const tp = new Tuplet(tn, { numNotes: n, notesOccupied: normal, bracketed: false, ratioed: false });
      (tp as Tuplet & { _label?: string })._label = String(n);
      tuplets.push(tp);
      notes.push(...tn);
      beamable.push(...tn);
      cur = run[0].beat + span;
      continue;
    }
    const end = Math.min(g.beat + g.dur, m1, k + 1 < groups.length ? groups[k + 1].beat : m1);
    const pieces = splitAt(g.beat - m0, end - g.beat);
    // A tied continuation inside the bar (e.g. a note held through the groups of a 7/8 bar).
    let prev: StaveNote | null = g.evs.every((e) => e.tied) && lastSounding && Math.abs(lastEnd - g.beat) < EPS ? lastSounding : null;
    pieces.forEach(([d, dots], pi) => {
      const sn = mk(g, d, dots);
      if (pi === 0) {
        owners.push({ note: sn, idx: g.idx, beat: g.beat });
        decorate(sn, g);
      }
      if (prev) ties.push([prev, sn]);
      prev = sn;
      notes.push(sn);
      beamable.push(sn);
    });
    lastSounding = prev;
    lastEnd = end;
    cur = end;
    k++;
  }
  pad(cur, m1);
  const sounding = notes.filter((n): n is StaveNote => n instanceof StaveNote && !n.isRest());
  const firstGroupTied = groups.length > 0 && groups[0].evs.every((e) => e.tied) && Math.abs(groups[0].beat - m0) < EPS;
  return { notes, beamable, tuplets, ties, owners, fingers, tiedIn: firstGroupTied ? sounding[0] : undefined, lastNote: sounding[sounding.length - 1] };
}

const diatonic = (e: NoteEvent) => e.pitch.octave * 7 + e.pitch.letter;

/** Key indexes that connect two (chord) notes by a tie: only keys sounding in both. */
function tieIndexes(a: StaveNote, c: StaveNote): [number[], number[]] {
  const ak = a.getKeys(), ck = c.getKeys();
  const fi: number[] = [], li: number[] = [];
  ak.forEach((k, i) => {
    const j = ck.indexOf(k);
    if (j >= 0) { fi.push(i); li.push(j); }
  });
  return [fi, li];
}

/**
 * Bars per line. As few lines as fit, but balanced like engraved music: equal lines that follow the
 * phrase structure when that costs no extra line (8 bars → 4 + 4, 12 → 4 + 4 + 4), otherwise as even
 * as possible (10 → 4 + 3 + 3). `room` is the line width available for bars.
 */
export function lineBreaks(widths: number[], room: number): number[][] {
  const n = widths.length;
  if (!n) return [];
  const sum = (a: number, b: number) => widths.slice(a, b).reduce((x, y) => x + y, 0);
  const rowsOf = (sizes: number[]) => {
    const out: number[][] = [];
    let m = 0;
    for (const k of sizes) {
      out.push(Array.from({ length: k }, (_, i) => m + i));
      m += k;
    }
    return out;
  };
  const fits = (rows: number[][], slack = 1) => rows.every((r) => sum(r[0], r[r.length - 1] + 1) <= room * slack);
  const even = (k: number) => rowsOf(Array.from({ length: Math.ceil(n / k) }, (_, i) => Math.min(k, n - i * k)));
  // Most bars per line with every line fitting.
  let kmax = 1;
  for (let k = n; k >= 1; k--) {
    if (fits(even(k))) {
      kmax = k;
      break;
    }
  }
  const lines = Math.ceil(n / kmax);
  // Equal lines: the largest bar count ≤ kmax that divides the bars, if it needs no extra line.
  let k = kmax;
  while (k > 1 && n % k) k--;
  if (n / k <= lines) return even(k);
  // Otherwise the same number of lines, as even as possible (longer lines first).
  const base = Math.floor(n / lines);
  const balanced = rowsOf(Array.from({ length: lines }, (_, i) => base + (i < n % lines ? 1 : 0)));
  if (fits(balanced, 1.04)) return balanced;
  // Uneven bar widths: fall back to filling each line.
  const out: number[][] = [];
  let row: number[] = [];
  let w = 0;
  widths.forEach((bw, m) => {
    if (row.length && w + bw > room) {
      out.push(row);
      row = [];
      w = 0;
    }
    row.push(m);
    w += bw;
  });
  if (row.length) out.push(row);
  return out;
}

/** Minimum note-area width of every bar (VexFlow's own measure), cached per exercise. */
const minWidthCache = new WeakMap<Exercise, number[]>();
function minBarWidths(
  full: Exercise,
  ex: Exercise,
  bars: number,
  bpb: number,
  hands: Hand[],
  R: { e: NoteEvent; i: number }[],
  L: { e: NoteEvent; i: number }[],
  clefAt: (h: Hand, m: number) => 'treble' | 'bass',
): number[] {
  const hit = minWidthCache.get(full);
  if (hit && hit.length === bars) return hit;
  const keySpec = vfKeySpec(ex.key);
  const out: number[] = [];
  for (let m = 0; m < bars; m++) {
    const m0 = m * bpb;
    const m1 = m0 + bpb;
    try {
      const fmt = new Formatter();
      const all: Voice[] = [];
      for (const h of hands) {
        const list = h === 'R' ? R : L;
        const clef = clefAt(h, m);
        const has1 = list.some((x) => x.e.voice === 1);
        const voices: Voice[] = [];
        for (const v of (has1 ? [0, 1] : [0]) as (0 | 1)[]) {
          const groups = groupsOf(list.filter((x) => x.e.voice === v && x.e.beat >= m0 - EPS && x.e.beat < m1 - EPS));
          if (!groups.length) continue;
          const b = buildVoice(groups, m0, m1, clef, v, h, v === 1 ? 'ghost' : 'rest', has1);
          const voice = (ex.meter ? new Voice({ numBeats: ex.meter.num, beatValue: 8 }) : new Voice({ numBeats: bpb, beatValue: 4 })).setMode(Voice.Mode.SOFT);
          voice.addTickables(b.notes);
          voices.push(voice);
        }
        if (!voices.length) continue;
        try {
          Accidental.applyAccidentals(voices, keySpec);
        } catch {
          /* no automatic accidentals */
        }
        fmt.joinVoices(voices);
        all.push(...voices);
      }
      out.push(all.length ? fmt.preCalculateMinTotalWidth(all) : 0);
    } catch {
      out.push(0);
    }
  }
  minWidthCache.set(full, out);
  return out;
}

/** Layout of a score at a given width: systems (bars per line) and vertical spacing. */
function plan(full: Exercise, width: number, tight = false) {
  const reps = full.reps ?? 1;
  // Draw one pass; repeats are shown with repeat barlines and "×n".
  const ex: Exercise =
    reps > 1
      ? {
          ...full,
          events: full.events.slice(0, full.baseEvents),
          slots: full.slots?.slice(0, full.baseSlots),
          labels: full.labels?.filter((l) => l.beat < (full.baseBeats ?? full.totalBeats) - 1e-6),
          totalBeats: full.baseBeats ?? full.totalBeats,
        }
      : full;
  const bpb = ex.beatsPerBar;
  const bars = Math.round(ex.totalBeats / bpb);
  const clefAt = (h: Hand, m: number): 'treble' | 'bass' => ex.barClefs?.[h]?.[m] ?? ex.clefs?.[h] ?? (h === 'R' ? 'treble' : 'bass');
  const hands: Hand[] = ex.slots || ex.grandStaff ? ['R', 'L'] : (['R', 'L'] as Hand[]).filter((h) => ex.events.some((e) => e.hand === h));
  // Far above or below the staff, generated exercises are written an octave lower (8va, right hand)
  // or higher (8vb, left hand) for those bars; the notes played stay the same.
  const ottava = ottavaBars(ex, bars, bpb, clefAt);
  const shown = (e: NoteEvent): NoteEvent => {
    const m = Math.floor(e.beat / bpb + 1e-6);
    const d = e.hand === 'R' && ottava.R.has(m) ? -1 : e.hand === 'L' && ottava.L.has(m) ? 1 : 0;
    return d ? { ...e, pitch: { ...e.pitch, octave: e.pitch.octave + d } } : e;
  };
  const indexed = ex.events.map((e, i) => ({ e: shown(e), i }));
  const R = indexed.filter((x) => x.e.hand === 'R');
  const L = indexed.filter((x) => x.e.hand === 'L');

  // Vertical room for ledger lines.
  const led = (n: number) => Math.max(0, Math.ceil(n / 2)) * 10;
  // Height on the staff in treble-clef steps (bass clef sits 12 steps lower), so clef changes are respected.
  const onStaff = (x: { e: NoteEvent }) => diatonic(x.e) + (clefAt(x.e.hand, Math.floor(x.e.beat / bpb + 1e-6)) === 'bass' ? 12 : 0);
  const hi = (list: typeof R) => Math.max(...list.map(onStaff));
  const lo = (list: typeof R) => Math.min(...list.map(onStaff));
  const staffH = 40;
  const labelPad = ex.labels ? 16 : 0;
  // Room for finger numbers: a line per number in the tallest chord stack (top hand above, bottom hand below).
  // Room for finger numbers, per system: a line per number in the tallest chord stack there (the top
  // hand's numbers above, the bottom hand's below; one line below fits in the normal padding).
  const stack = (list: typeof R, voice: 0 | 1) => {
    if (!showFingers) return 0;
    const at = new Map<number, Set<number>>();
    for (const { e } of list) if (e.finger && !e.tied && (e.voice ?? 0) === voice) at.set(Math.round(e.beat * 1e3), (at.get(Math.round(e.beat * 1e3)) ?? new Set()).add(e.midi));
    return Math.max(0, ...[...at.values()].map((x) => x.size));
  };
  const romanPad = ex.labels?.some((l) => l.roman) ? 14 : 0;
  /** Vertical layout of one system from the notes in it: ledger room above, between and below the staves. */
  const geometry = (rs: typeof R, ls: typeof L, ms: number[]) => {
    const top = hands[0] === 'R' ? rs : ls;
    const bottom = hands[hands.length - 1] === 'R' ? rs : ls;
    const up8 = hands.includes('R') && ms.some((m) => ottava.R.has(m)) ? 16 : 0;
    const down8 = hands.includes('L') && ms.some((m) => ottava.L.has(m)) ? 16 : 0;
    const topPad = 30 + (top.length ? led(hi(top) - 38) : 0) + labelPad + 12 * stack(top, 0) + up8;
    const midGap = 64 + (rs.length ? led(30 - lo(rs)) : 0) + (ls.length ? led(hi(ls) - 38) : 0);
    const fb = stack(bottom, hands.length === 2 ? 0 : 1);
    const botPad = 30 + (bottom.length ? led(30 - lo(bottom)) : 0) + romanPad + 12 * Math.max(0, fb - 1) + (romanPad && fb ? 14 : 0) + down8;
    return { topPad, midGap, height: topPad + staffH + (hands.length === 2 ? midGap + staffH : 0) + botPad };
  };

  // Horizontal layout: measure widths from note density.
  const onsetsIn = (m: number) => {
    const s = new Set(ex.events.filter((e) => e.beat >= m * bpb - EPS && e.beat < (m + 1) * bpb - EPS).map((e) => Math.round(e.beat * 1e3)));
    return Math.max(1, s.size);
  };
  const headW = 70 + 9 * keyAccidentals(ex.key);
  /**
   * Natural width of a bar from its number of onsets; `tight` packs dense bars closer (to avoid
   * scrolling). Never less than what the notes really need (measured once per exercise), or notes
   * would spill over the barline.
   */
  const need = minBarWidths(full, ex, bars, bpb, hands, R, L, clefAt);
  const barWidth = (m: number) => Math.max(tight ? Math.max(100, 30 + onsetsIn(m) * 20) : Math.max(120, 30 + onsetsIn(m) * 26), need[m] + 22);
  const left = 14;
  const usable = width - left - 10;
  const systems = lineBreaks(Array.from({ length: bars }, (_, m) => barWidth(m)), usable - headW);
  // Each system is as tall as its own notes need (like engraved music), stacked top to bottom.
  const inBars = (list: typeof R, ms: number[]) => list.filter((x) => x.e.beat >= ms[0] * bpb - EPS && x.e.beat < (ms[ms.length - 1] + 1) * bpb - EPS);
  let y = 0;
  const geo = systems.map((ms) => {
    const g = { ...geometry(inBars(R, ms), inBars(L, ms), ms), top: y };
    y += g.height;
    return g;
  });
  const totalH = y + 10;
  return { ex, reps, bpb, bars, clefAt, hands, R, L, staffH, geo, barWidth, headW, left, usable, systems, totalH, ottava, labelPad, romanPad };
}

/**
 * Bars a hand writes an octave away (generated exercises only; real pieces keep their own notation):
 * the right hand when it climbs three ledger lines above the staff (E6 in the treble clef), the left
 * hand three below (A1 in the bass clef), as long as the rest of the bar still fits near the staff.
 * Neighbouring bars that are nearly as far out join in, so the sign does not flicker on and off.
 */
function ottavaBars(ex: Exercise, bars: number, bpb: number, clefAt: (h: Hand, m: number) => 'treble' | 'bass'): { R: Set<number>; L: Set<number> } {
  const out = { R: new Set<number>(), L: new Set<number>() };
  if (ex.exact) return out;
  for (const h of ['R', 'L'] as Hand[]) {
    // Height on the staff in treble-clef steps: the staff spans 30 (bottom line) to 38 (top line).
    const range = (m: number) => {
      const xs = ex.events.filter((e) => e.hand === h && Math.floor(e.beat / bpb + 1e-6) === m).map((e) => diatonic(e) + (clefAt(h, m) === 'bass' ? 12 : 0));
      return xs.length ? [Math.min(...xs), Math.max(...xs)] : null;
    };
    // Ledger lines needed at the worse end, with the bar written d steps away.
    const ledgers = (r: number[], d: number) => Math.max(0, r[1] + d - 38, 30 - (r[0] + d)) / 2;
    const far = (m: number, edge: number) => {
      const r = range(m);
      if (!r) return false;
      const d = h === 'R' ? -7 : 7;
      const out = h === 'R' ? r[1] >= edge : r[0] <= 68 - edge;
      // Worth the bracket only when it saves at least one ledger line at the worse end.
      return out && ledgers(r, d) <= ledgers(r, 0) - 1;
    };
    const set = h === 'R' ? out.R : out.L;
    for (let m = 0; m < bars; m++) if (far(m, 44)) set.add(m);
    for (let pass = 0; pass < 2; pass++) {
      for (let m = 0; m < bars; m++) if (!set.has(m) && (set.has(m - 1) || set.has(m + 1)) && far(m, 42)) set.add(m);
    }
  }
  return out;
}

/** Height of the score drawn at `width` (same units as the width). */
export function scoreHeight(full: Exercise, width: number, tight = false, fingers = true): number {
  return scoreLayout(full, width, tight, fingers).height;
}

/** Height and the most bars on one line, for a score drawn at `width`. */
export function scoreLayout(full: Exercise, width: number, tight = false, fingers = true): { height: number; perLine: number; bars: number } {
  const keep = showFingers;
  showFingers = fingers;
  meterMode = !!full.meter;
  try {
    const p = plan(full, width, tight);
    return { height: p.totalH, perLine: Math.max(...p.systems.map((r) => r.length)), bars: p.bars };
  } finally {
    showFingers = keep;
  }
}

export function renderScore(container: HTMLElement, full: Exercise, width: number, opts: { fingers?: boolean; tight?: boolean } = {}): Rendered {
  meterMode = !!full.meter;
  showFingers = opts.fingers ?? true;
  const { ex, reps, bpb, bars, clefAt, hands, R, L, staffH, geo, barWidth, headW, left, usable, systems, totalH, ottava, labelPad, romanPad } = plan(full, width, opts.tight);
  /** Bars written an octave away, as drawn: for the 8va / 8vb brackets. */
  const ottavaDrawn: { sys: number; h: Hand; m: number; x0: number; x1: number }[] = [];
  container.innerHTML = '';

  const renderer = new Renderer(container as HTMLDivElement, Renderer.Backends.SVG);
  renderer.resize(width, totalH);
  const ctx = renderer.getContext();
  const svg = container.querySelector('svg') as SVGSVGElement;
  svg.setAttribute('viewBox', `0 0 ${width} ${totalH}`);
  svg.removeAttribute('width');
  svg.removeAttribute('height');
  svg.classList.add('score-svg');

  const els = new Map<number, Element>();
  const anchors: Rendered['anchors'] = [];
  const sysInfo: Rendered['systems'] = [];
  const barInfo: Rendered['bars'] = [];
  const keySpec = vfKeySpec(ex.key);
  const laneGroups = (list: typeof R, voice: 0 | 1, m0: number, m1: number) =>
    groupsOf(list.filter((x) => x.e.voice === voice && x.e.beat >= m0 - EPS && x.e.beat < m1 - EPS));
  const tupletNums: { x: number; y: number; text: string }[] = [];
  // Finger numbers: outside the staff, clear of noteheads and stems (RH top lane above, others below),
  // a stack for chords (highest note on top). A repeat of the same notes with the same fingers in a
  // lane is not printed again on the same line, as in printed editions.
  const lastFingers = new Map<string, { sig: string; sys: number }>();
  /** Lines already used by finger numbers at a spot (two voices of one hand stack, not overlap). */
  const fingerSpots = new Map<string, number>();
  /** Per system: the lowest finger number below the bottom staff (roman numerals go under it). */
  const lowestFinger = new Map<number, number>();
  const drawFingers = (b: Built, st: Stave, lane: string, sys: number) => {
    for (const { sn, evs, top, art } of b.fingers) {
      const byMidi = new Map<number, NoteEvent>();
      for (const e of evs) if (e.finger && !byMidi.has(e.midi)) byMidi.set(e.midi, e);
      const list = [...byMidi.values()].sort((a, c) => (top ? a.midi - c.midi : c.midi - a.midi));
      const sig = list.map((e) => `${e.midi}:${e.finger}`).join(',');
      const last = lastFingers.get(lane);
      lastFingers.set(lane, { sig, sys });
      if (last && last.sig === sig && last.sys === sys) continue;
      const group = sn.getSVGElement();
      if (!group || !list.length) continue;
      const heads = sn.getYs();
      const stem = sn.hasStem() ? sn.getStemExtents() : null;
      const up = sn.hasStem() && sn.getStemDirection() === 1;
      const x = (sn.getNoteHeadBeginX() + sn.getNoteHeadEndX()) / 2;
      let base: number;
      if (top) {
        base = Math.min(st.getYForLine(0) - 7, Math.min(...heads) - 9);
        if (stem && up) base = Math.min(base, Math.min(stem.topY, stem.baseY) - 5);
        if (art) base = Math.min(base, Math.min(...heads) - 24, st.getYForLine(0) - 18, stem && up ? Math.min(stem.topY, stem.baseY) - 19 : Infinity);
      } else {
        base = Math.max(st.getYForLine(4) + 17, Math.max(...heads) + 18);
        if (stem && !up) base = Math.max(base, Math.max(stem.topY, stem.baseY) + 14);
        if (art) base = Math.max(base, Math.max(...heads) + 32, st.getYForLine(4) + 28, stem && !up ? Math.max(stem.topY, stem.baseY) + 28 : -Infinity);
      }
      const spot = `${sys}:${Math.round(x / 6)}:${top ? 't' : 'b'}:${Math.round(st.getYForLine(0))}`;
      const free = fingerSpots.get(spot);
      if (free !== undefined) base = top ? Math.min(base, free) : Math.max(base, free);
      fingerSpots.set(spot, top ? base - list.length * 12 : base + list.length * 12);
      if (!top) lowestFinger.set(sys, Math.max(lowestFinger.get(sys) ?? -Infinity, base + (list.length - 1) * 12));
      list.forEach((e, k) => {
        const t = document.createElementNS('http://www.w3.org/2000/svg', 'text');
        t.setAttribute('x', String(x));
        t.setAttribute('y', String(top ? base - k * 12 : base + k * 12));
        t.setAttribute('class', `finger${e.fingerSuggested ? ' suggested' : ''}`);
        t.textContent = String(e.finger);
        group.appendChild(t);
      });
    }
  };
  const laneEnds = new Map<string, { note: StaveNote; sys: number }>();
  let repeatMark: { x: number; y: number } | null = null;
  const labelPos: { beat: number; x: number; y: number; text: string; roman?: string; ry: number; idx: number; sys: number }[] = [];

  systems.forEach((ms, si) => {
    const { top: sysTop, height: sysH, topPad, midGap } = geo[si];
    const y0 = sysTop + topPad;
    const yB = y0 + staffH + midGap;
    // distribute width proportionally
    const raw = ms.map(barWidth);
    const rawSum = raw.reduce((a, b) => a + b, 0);
    const scale = si === systems.length - 1 && ms.length < (systems[0]?.length ?? 1) ? Math.min(1.4, (usable - headW) / rawSum) : (usable - headW) / rawSum;
    let x = left;
    sysInfo.push({ top: sysTop, height: sysH, startBeat: ms[0] * bpb, endBeat: (ms[ms.length - 1] + 1) * bpb });
    ms.forEach((m, mi) => {
      const w = raw[mi] * scale + (mi === 0 ? headW : 0);
      const m0 = m * bpb;
      const m1 = m0 + bpb;
      const staves: Partial<Record<Hand, Stave>> = {};
      for (const h of hands) {
        const st = new Stave(x, h === 'R' || hands.length === 1 ? y0 : yB, w, { spaceAboveStaffLn: 0, spaceBelowStaffLn: 0 });
        if (h === 'R' ? ottava.R.has(m) : ottava.L.has(m)) ottavaDrawn.push({ sys: si, h, m, x0: x + (mi === 0 ? headW : 0), x1: x + w });
        const clef = clefAt(h, m);
        // A clef change inside a system: a small clef at the start of the bar.
        if (mi > 0 && m > 0 && clefAt(h, m - 1) !== clef) st.addClef(clef, 'small');
        if (mi === 0) {
          st.addClef(clef).addKeySignature(keySpec);
          if (si === 0 && ex.timeSig !== '') st.addTimeSignature(ex.timeSig ?? (ex.meter ? `${ex.meter.num}/8` : `${bpb}/4`));
        }
        if (m === bars - 1) st.setEndBarType(reps > 1 ? BarlineType.REPEAT_END : BarlineType.END);
        if (m === 0 && reps > 1) st.setBegBarType(BarlineType.REPEAT_BEGIN);
        staves[h] = st;
      }
      const startX = Math.max(...Object.values(staves).map((s) => s!.getNoteStartX()));
      for (const s of Object.values(staves)) s!.setNoteStartX(startX);
      for (const s of Object.values(staves)) s!.setContext(ctx).draw();
      if (hands.length === 2) {
        if (mi === 0) {
          new StaveConnector(staves.R!, staves.L!).setType('brace').setContext(ctx).draw();
          new StaveConnector(staves.R!, staves.L!).setType('singleLeft').setContext(ctx).draw();
        }
        new StaveConnector(staves.R!, staves.L!).setType(m === bars - 1 && reps === 1 ? 'boldDoubleRight' : 'singleRight').setContext(ctx).draw();
      }

      const allVoices: Voice[] = [];
      const perStave: { st: Stave; voices: Voice[]; built: Built[]; hand: Hand }[] = [];
      for (const h of hands) {
        const list = h === 'R' ? R : L;
        const clef = clefAt(h, m);
        const has1 = list.some((x) => x.e.voice === 1);
        const voices: Voice[] = [];
        const builtList: Built[] = [];
        for (const v of (has1 ? [0, 1] : [0]) as (0 | 1)[]) {
          const groups = laneGroups(list, v, m0, m1);
          let b: Built;
          if (!groups.length && v === 0) {
            const n = ex.slots || ex.grandStaff ? new GhostNote({ duration: 'w' }) : new StaveNote({ keys: [clef === 'treble' ? 'b/4' : 'd/3'], duration: 'wr', clef, alignCenter: true });
            b = { notes: [n], beamable: [], tuplets: [], ties: [], owners: [], fingers: [] };
          } else {
            const low = has1 && v === 0 ? list.filter((x) => x.e.voice === 1 && x.e.beat < m1 - EPS && x.e.beat + x.e.dur > m0 + EPS) : [];
            const restAbove = low.length ? Math.max(...low.map((x) => diatonic(x.e))) : undefined;
            b = buildVoice(groups, m0, m1, clef, v, h, v === 1 ? 'ghost' : 'rest', has1, restAbove);
          }
          const voice = (ex.meter ? new Voice({ numBeats: ex.meter.num, beatValue: 8 }) : new Voice({ numBeats: bpb, beatValue: 4 })).setMode(Voice.Mode.SOFT);
          voice.addTickables(b.notes);
          voices.push(voice);
          builtList.push(b);
        }
        try {
          Accidental.applyAccidentals(voices, keySpec);
        } catch {
          /* fall back to no automatic accidentals */
        }
        perStave.push({ st: staves[h]!, voices, built: builtList, hand: h });
        allVoices.push(...voices);
      }
      const fmt = new Formatter();
      for (const ps of perStave) fmt.joinVoices(ps.voices);
      const noteW = x + w - startX - 14;
      fmt.format(allVoices, Math.max(40, noteW));
      for (const ps of perStave) {
        ps.built.forEach((b, bi) => {
          // Pass every tickable (rests included) so beam groups line up with the beats.
          const beams = Beam.generateBeams(b.notes as StemmableNote[], {
            groups: ex.meter ? ex.meter.groups.map((g) => new Fraction(g, 8)) : [new Fraction(1, 4)],
            maintainStemDirections: ps.built.length > 1,
            stemDirection: ps.built.length > 1 ? (bi === 1 ? -1 : 1) : undefined,
          });
          ps.voices[bi].draw(ctx, ps.st);
          beams.forEach((bm) => bm.setContext(ctx).draw());
          // Tuplet number once per bar (the usual "simile" convention), on the side away from the
          // finger numbers (RH fingers sit above, LH fingers below), clear of stems and beams.
          let tupletShown = false;
          for (const t of b.tuplets) {
            if (tupletShown) break;
            tupletShown = true;
            const ns = t.getNotes() as StaveNote[];
            const xs = ns.map((q) => q.getAbsoluteX());
            const below = ps.hand === 'R' && bi === 0;
            const heads = ns.flatMap((q) => q.getYs());
            const tips = ns.map((q) => {
              const ext = q.getStemExtents();
              return q.getStemDirection() === -1 ? Math.max(ext.topY, ext.baseY) : Math.min(ext.topY, ext.baseY);
            });
            const yy = below
              ? Math.max(Math.max(...heads) + 18, Math.max(...tips) + 14, ps.st.getYForLine(4) + 18)
              : Math.min(Math.min(...heads) - 10, Math.min(...tips) - 8, ps.st.getYForLine(0) - 8);
            tupletNums.push({ x: (Math.min(...xs) + Math.max(...xs)) / 2 + 5, y: yy, text: (t as Tuplet & { _label?: string })._label ?? '3' });
          }
          b.ties.forEach(([a, c]) => {
            const [fi, li] = tieIndexes(a, c);
            if (fi.length) new StaveTie({ firstNote: a, lastNote: c, firstIndexes: fi, lastIndexes: li }).setContext(ctx).draw();
          });
          // Ties across the barline from the previous bar of this lane.
          const laneKey = `${ps.hand}${bi}`;
          const prev = laneEnds.get(laneKey);
          if (b.tiedIn && prev) {
            const [fIdx, lIdx] = tieIndexes(prev.note, b.tiedIn);
            if (!fIdx.length) {
              // nothing shares a pitch: no tie
            } else if (prev.sys === si) {
              new StaveTie({ firstNote: prev.note, lastNote: b.tiedIn, firstIndexes: fIdx, lastIndexes: lIdx }).setContext(ctx).draw();
            } else {
              new StaveTie({ firstNote: prev.note, firstIndexes: fIdx, lastIndexes: fIdx }).setContext(ctx).draw();
              new StaveTie({ lastNote: b.tiedIn, firstIndexes: lIdx, lastIndexes: lIdx }).setContext(ctx).draw();
            }
          }
          drawFingers(b, ps.st, laneKey, si);
          if (b.lastNote) laneEnds.set(laneKey, { note: b.lastNote, sys: si });
          else laneEnds.delete(laneKey);
          for (const o of b.owners) {
            const el = o.note.getSVGElement();
            if (el) for (const i of o.idx) els.set(i, el);
            anchors.push({ beat: o.beat, x: o.note.getAbsoluteX(), sys: si, k: 2 });
          }
        });
      }
      // Chord labels in this measure.
      for (const [li, l] of (ex.labels ?? []).entries()) {
        if (l.beat < m0 - EPS || l.beat >= m1 - EPS) continue;
        const a = anchors.filter((an) => an.sys === si && an.k === 2 && Math.abs(an.beat - l.beat) < EPS);
        const lx = a.length ? Math.min(...a.map((q) => q.x)) : startX + ((l.beat - m0) / bpb) * (x + w - startX - 10);
        if (!a.length) anchors.push({ beat: l.beat, x: lx, sys: si, k: 2 });
        labelPos.push({ beat: l.beat, x: lx, y: y0 - topPad + 18, text: l.text, roman: l.roman, ry: sysTop + sysH - 10, idx: li, sys: si });
      }
      // Bar edges, so the cursor keeps moving through rests and up to the barline.
      anchors.push({ beat: m0, x: startX - 6, sys: si, k: 1 }, { beat: m1, x: x + w - 4, sys: si, k: 0 });
      barInfo.push({ bar: m, sys: si, x0: startX - 2, x1: x + w - 3 });
      if (m === bars - 1 && reps > 1) repeatMark = { x: x + w - 4, y: sysTop + 14 };
      x += w;
    });
  });
  const rm = repeatMark as { x: number; y: number } | null;
  if (rm) {
    const t = document.createElementNS('http://www.w3.org/2000/svg', 'text');
    t.setAttribute('x', String(rm.x));
    t.setAttribute('y', String(rm.y));
    t.setAttribute('class', 'repeat-label');
    t.setAttribute('text-anchor', 'end');
    t.textContent = `play ${reps}×`;
    svg.appendChild(t);
  }

  // Draw chord symbols and roman numerals as plain SVG text.
  const NS = 'http://www.w3.org/2000/svg';
  for (const l of labelPos) {
    const t = document.createElementNS(NS, 'text');
    t.setAttribute('x', String(l.x));
    t.setAttribute('y', String(l.y));
    t.setAttribute('class', 'chord-label');
    t.textContent = l.text;
    svg.appendChild(t);
    if (ex.slots) els.set(l.idx, t);
    if (l.roman) {
      const r = document.createElementNS(NS, 'text');
      r.setAttribute('x', String(l.x));
      r.setAttribute('y', String(Math.max(l.ry, (lowestFinger.get(l.sys) ?? -Infinity) + 15)));
      r.setAttribute('class', 'roman-label');
      r.textContent = l.roman;
      svg.appendChild(r);
    }
  }
  // 8va above the right hand, 8vb below the left hand: one bracket per run of bars in a line.
  const runs: { sys: number; h: Hand; x0: number; x1: number }[] = [];
  for (const o of ottavaDrawn) {
    const lastRun = runs[runs.length - 1];
    const prev = ottavaDrawn[ottavaDrawn.indexOf(o) - 1];
    if (lastRun && prev && prev.sys === o.sys && prev.h === o.h && prev.m === o.m - 1 && lastRun.h === o.h) lastRun.x1 = o.x1;
    else runs.push({ sys: o.sys, h: o.h, x0: o.x0, x1: o.x1 });
  }
  for (const r of runs) {
    const g = geo[r.sys];
    const up = r.h === 'R';
    const y = up ? g.top + labelPad + 14 : g.top + g.height - romanPad - 8;
    const t = document.createElementNS(NS, 'text');
    t.setAttribute('x', String(r.x0 + 2));
    t.setAttribute('y', String(y + 4));
    t.setAttribute('class', 'ottava');
    t.textContent = up ? '8va' : '8vb';
    svg.appendChild(t);
    const line = document.createElementNS(NS, 'path');
    const xEnd = r.x1 - 6;
    const hook = up ? 7 : -7;
    line.setAttribute('d', `M ${r.x0 + 30} ${y} H ${xEnd} V ${y + hook}`);
    line.setAttribute('class', 'ottava-line');
    svg.appendChild(line);
  }
  for (const tn of tupletNums) {
    const t = document.createElementNS(NS, 'text');
    t.setAttribute('x', String(tn.x));
    t.setAttribute('y', String(tn.y));
    t.setAttribute('class', 'tuplet-num');
    t.setAttribute('text-anchor', 'middle');
    t.textContent = tn.text;
    svg.appendChild(t);
  }
  // Same beat: end of the previous bar first, then the bar start, then notes.
  anchors.sort((a, b) => a.beat - b.beat || (a.k ?? 2) - (b.k ?? 2));
  return { els, anchors, staves: hands.length, systems: sysInfo, bars: barInfo, svg };
}
