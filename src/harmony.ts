// Procedural chord progressions and voice-led voicings.
import { type Rng, weighted } from './rng';
import {
  type Key, type Pitch, type Quality, type IntervalName, QUALITIES, scaleDegree, scaleSemis, transpose, midiOf,
  mod, stackUp, isDominant, isMinorish, chordSymbol, IV, pcOf,
} from './theory';

export interface HChord {
  deg: number; // letter steps from the key tonic, 0-6
  semis: number; // semitones above the tonic, 0-11
  quality: Quality;
  /** For dominants: the chord it resolves to is minor (pick ø ii, ♭9 colours). */
  toMinor?: boolean;
}

export type Level = 1 | 2 | 3 | 4 | 5;

const MAJOR_TRIADS: Quality[] = ['maj', 'min', 'min', 'maj', 'maj', 'min', 'dim'];
const MAJOR_7THS: Quality[] = ['maj7', 'm7', 'm7', 'maj7', 'dom7', 'm7', 'm7b5'];
const MINOR_TRIADS: Quality[] = ['min', 'dim', 'maj', 'min', 'maj', 'maj', 'maj'];
const MINOR_7THS: Quality[] = ['m7', 'm7b5', 'maj7', 'm7', 'dom7', 'maj7', 'dom7'];

function baseSemis(key: Key) {
  return scaleSemis(key.mode === 'major' ? 'major' : 'naturalMinor');
}

export function rootOf(key: Key, c: HChord): Pitch {
  const p = scaleDegree(key.tonic, key.mode === 'major' ? 'major' : 'naturalMinor', c.deg, 4);
  const alt = mod(c.semis - baseSemis(key)[c.deg] + 6, 12) - 6;
  const theory = transpose(p, 0, alt);
  if (alt === 0) return theory;
  // A chromatic root (secondary dominant, substitute…): of its spellings, the one whose chord needs
  // the fewest accidentals in this key (B7 rather than C♭7, whose 3rd would be E𝄫), ties to the
  // spelling by scale degree (♭II stays D♭ in C major).
  const sig = keySignature(key);
  const tones = QUALITIES[c.quality].tones;
  const costOf = (r: Pitch) =>
    tones.reduce((sum, iv) => {
      const t = transpose(r, IV[iv][0], IV[iv][1]);
      const a = Math.abs(t.acc);
      return sum + (a >= 2 ? 3 : t.acc !== sig[t.letter] ? 1 : 0);
    }, 0);
  let best = respell(theory);
  let bestCost = costOf(best) - (Math.abs(theory.acc) <= 1 ? 0.5 : 0);
  for (const cand of enharmonics(theory)) {
    const k = costOf(cand);
    if (k < bestCost) {
      best = cand;
      bestCost = k;
    }
  }
  return best;
}

/** Accidental per letter (C..B) in the key signature. */
function keySignature(key: Key): number[] {
  const out = [0, 0, 0, 0, 0, 0, 0];
  for (let d = 0; d < 7; d++) {
    const p = scaleDegree(key.tonic, key.mode === 'major' ? 'major' : 'naturalMinor', d, 4);
    out[p.letter] = p.acc;
  }
  return out;
}

/** Spellings of the same key with at most one sharp or flat. */
function enharmonics(p: Pitch): Pitch[] {
  const m = midiOf(p);
  const out: Pitch[] = [];
  for (let l = 0; l < 7; l++) {
    const acc = mod(m - LETTER_PC[l] + 6, 12) - 6;
    if (Math.abs(acc) > 1) continue;
    out.push({ letter: l, acc, octave: Math.floor((m - LETTER_PC[l] - acc) / 12) - 1 });
  }
  return out;
}

const LETTER_PC = [0, 2, 4, 5, 7, 9, 11];
/** Replace double/triple accidentals on a chord root with the simplest enharmonic spelling. */
function respell(p: Pitch): Pitch {
  if (Math.abs(p.acc) <= 1) return p;
  const m = midiOf(p);
  let best: Pitch = p;
  for (let l = 0; l < 7; l++) {
    const acc = mod(m - LETTER_PC[l] + 6, 12) - 6;
    if (Math.abs(acc) > 1) continue;
    const octave = Math.floor((m - LETTER_PC[l] - acc) / 12) - 1;
    const cand = { letter: l, acc, octave };
    if (Math.abs(best.acc) > 1 || Math.abs(acc) < Math.abs(best.acc) || (acc === -1 && best.acc === 1)) best = cand;
  }
  return best;
}

function diatonic(key: Key, deg: number, seventh: boolean): HChord {
  const d = mod(deg, 7);
  const table = key.mode === 'major' ? (seventh ? MAJOR_7THS : MAJOR_TRIADS) : seventh ? MINOR_7THS : MINOR_TRIADS;
  // In minor the dominant leads to a minor tonic: its ii is half-diminished (iiø7–V7–i).
  return { deg: d, semis: baseSemis(key)[d], quality: table[d], toMinor: key.mode === 'minor' && d === 4 ? true : undefined };
}

const at = (h: HChord, steps: number, semis: number, quality: Quality, toMinor?: boolean): HChord => ({
  deg: mod(h.deg + steps, 7),
  semis: mod(h.semis + semis, 12),
  quality,
  toMinor,
});

const same = (a: HChord, b: HChord) => a.semis === b.semis && a.quality === b.quality;
const TONIC_MAJOR: Quality[] = ['maj', 'maj7', 'maj6', 'maj9'];
const TONIC_MINOR: Quality[] = ['min', 'm7', 'm6', 'm9'];
/** The tonic chord itself (not just any chord on the first degree, e.g. a ø7 there is a ii of something). */
const isTonicOf = (key: Key, h: HChord) => h.deg === 0 && h.semis === 0 && (key.mode === 'major' ? TONIC_MAJOR : TONIC_MINOR).includes(h.quality);
/** The diatonic chord on that degree (not a chromatic one on the same letter, e.g. ♯iv). */
const onDegree = (key: Key, h: HChord, d: number) => h.deg === d && h.semis === baseSemis(key)[d];

interface Rule {
  w: number;
  nodes: HChord[];
}

function predecessors(key: Key, h: HChord, level: Level): Rule[] {
  const sev = level >= 2;
  const out: Rule[] = [];
  const dimLike = h.quality === 'dim' || h.quality === 'dim7' || h.quality === 'm7b5';
  const hMinor = isMinorish(h.quality);

  // 1. Diatonic chord a perfect fifth above (the backbone of functional harmony).
  if (!dimLike) {
    const p = diatonic(key, h.deg + 4, sev);
    const perfect = mod(p.semis - h.semis, 12) === 7;
    if (perfect && !(level === 1 && p.quality === 'dim')) out.push({ w: 3, nodes: [p] });
  }
  // 2. Plagal / stepwise moves for the simple levels.
  if (level <= 3) {
    if (isTonicOf(key, h)) out.push({ w: level === 1 ? 2.5 : 1, nodes: [diatonic(key, 3, sev)] });
    if (onDegree(key, h, 4)) out.push({ w: level === 1 ? 2.5 : 1, nodes: [diatonic(key, 3, sev)] });
    if (onDegree(key, h, 3)) out.push({ w: 1.5, nodes: [diatonic(key, 5, sev)] }, { w: 1, nodes: [diatonic(key, 0, sev)] });
    if (onDegree(key, h, 5)) out.push({ w: 1.5, nodes: [diatonic(key, 0, sev)] });
  }
  // 3. Secondary dominants: any non-diminished chord can be approached by its own V7.
  if (level >= 3 && !dimLike) {
    out.push({ w: level >= 5 ? 3 : 2, nodes: [at(h, 4, 7, 'dom7', hMinor)] });
  }
  // 4. ii of a dominant (ii–V). At level 2 only the diatonic ii–V.
  if (isDominant(h.quality) && level >= 2) {
    const diatonicV = h.deg === 4 && h.semis === 7;
    if (level >= 3 || diatonicV) {
      const q: Quality = h.toMinor ? 'm7b5' : 'm7';
      out.push({ w: 4, nodes: [at(h, 4, 7, q)] });
    }
  }
  // 5. Tritone substitution of the dominant a fifth above.
  if (level >= 4 && !dimLike) out.push({ w: 1.2, nodes: [at(h, 1, 1, 'dom7', hMinor)] });
  // 6. Backdoor ii–V into the tonic.
  if (level >= 4 && isTonicOf(key, h) && key.mode === 'major') {
    out.push({ w: 1, nodes: [{ deg: 3, semis: 5, quality: 'm7' }, { deg: 6, semis: 10, quality: 'dom7' }] });
  }
  // 7. Modal interchange: iv and ♭VI before the tonic or V.
  if (level >= 4 && key.mode === 'major' && (isTonicOf(key, h) || onDegree(key, h, 4))) {
    out.push({ w: 0.8, nodes: [{ deg: 3, semis: 5, quality: 'm6' }] }, { w: 0.6, nodes: [{ deg: 5, semis: 8, quality: 'maj7' }] });
  }
  // 8. Coltrane: approach a major chord from the key a major third above, via its V7.
  if (level >= 5 && (h.quality === 'maj7' || h.quality === 'maj9' || h.quality === 'maj6')) {
    out.push({ w: 1.2, nodes: [at(h, 2, 4, 'maj7'), at(h, 4, 7, 'dom7')] });
  }
  // 9. Chromatic ii–V: from a ii chord, precede it with the ii–V a half step above.
  if (level >= 5 && (h.quality === 'm7' || h.quality === 'm9')) {
    out.push({ w: 1.5, nodes: [at(h, 5, 8, 'm7'), at(h, 1, 1, 'dom7')] });
  }
  return out;
}

function tonicChord(key: Key, level: Level, rng: Rng): HChord {
  if (key.mode === 'minor') return { deg: 0, semis: 0, quality: level === 1 ? 'min' : rng() < 0.5 ? 'm6' : 'm7' };
  return { deg: 0, semis: 0, quality: level === 1 ? 'maj' : rng() < 0.75 ? 'maj7' : 'maj6' };
}

/** Build a progression backwards from the tonic so every chord resolves somewhere sensible. */
export function generateProgression(key: Key, level: Level, length: number, rng: Rng): HChord[] {
  let seq: HChord[] = [tonicChord(key, level, rng)];
  let guard = 0;
  while (seq.length < length && guard++ < 50) {
    const head = seq[0];
    const opts = predecessors(key, head, level).filter((r) => !same(r.nodes[r.nodes.length - 1], head));
    if (!opts.length) {
      if (isTonicOf(key, head)) break;
      seq = [tonicChord(key, level, rng), ...seq];
      continue;
    }
    const rule = weighted(rng, opts.map((r) => ({ item: r, w: r.w })));
    seq = [...rule.nodes, ...seq];
  }
  if (seq.length > length) seq = seq.slice(seq.length - length);
  // Colour the chords for the higher levels.
  return seq.map((c, i) => {
    const next = seq[i + 1];
    let q = c.quality;
    if (level >= 4) {
      const r = rng();
      if (q === 'maj7' && r < 0.3) q = 'maj9';
      else if (q === 'm7' && r < 0.3) q = 'm9';
      else if (q === 'dom7' && r < 0.4) q = r < 0.2 ? 'dom9' : 'dom13';
    }
    if (level >= 5 && isDominant(q) && next && isMinorish(next.quality) && rng() < 0.6) q = rng() < 0.5 ? 'alt' : 'dom7b9';
    if (level >= 3 && q === 'dom7' && c.toMinor && rng() < 0.4) q = 'dom7b9';
    return { ...c, quality: q };
  });
}

const NUMERALS = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII'];
export function romanOf(key: Key, c: HChord): string {
  // Degree and alteration of the root as written (a respelled root changes its numeral: C7 in E♭ is VI7).
  const r = rootOf(key, c);
  const deg = mod(r.letter - key.tonic.letter, 7);
  const alt = mod(pcOf(r) - pcOf(key.tonic) - baseSemis(key)[deg] + 6, 12) - 6;
  const prefix = alt < 0 ? '♭'.repeat(-alt) : '♯'.repeat(alt);
  let n = NUMERALS[deg];
  if (isMinorish(c.quality)) n = n.toLowerCase();
  const suffix: Record<Quality, string> = {
    maj: '', min: '', dim: '°', aug: '+', maj7: 'maj7', maj6: '6', maj9: 'maj9', m7: '7', m9: '9', m6: '6',
    dom7: '7', dom9: '9', dom13: '13', dom7b9: '7♭9', alt: '7alt', m7b5: 'ø7', dim7: '°7',
  };
  return prefix + n + suffix[c.quality];
}

export function symbolOf(key: Key, c: HChord): string {
  return chordSymbol(rootOf(key, c), c.quality);
}

/** Voicing styles that play the plain 7th chord (no 9ths, 13ths or altered tones). */
export function voicedQuality(q: Quality, style: VoicingStyle): Quality {
  return style === 'seventh' || style === 'drop2' ? SEVENTH_OF[q] ?? q : q;
}

// ---------------------------------------------------------------- Voicings

export type VoicingStyle = 'triad' | 'seventh' | 'shell' | 'rootless' | 'drop2';

export interface Voicing {
  lh: Pitch[];
  rh: Pitch[];
}

const SEVENTH_OF: Partial<Record<Quality, Quality>> = { maj9: 'maj7', m9: 'm7', dom9: 'dom7', dom13: 'dom7', dom7b9: 'dom7', alt: 'dom7' };

function inversions(tones: IntervalName[]): IntervalName[][] {
  return tones.map((_, i) => [...tones.slice(i), ...tones.slice(0, i)]);
}

function candidates(root: Pitch, forms: IntervalName[][], lo: number, hi: number): Pitch[][] {
  const out: Pitch[][] = [];
  for (const f of forms) {
    for (let o = 1; o <= 6; o++) {
      const ps = stackUp(root, f, o);
      const ms = ps.map(midiOf);
      if (ms[0] >= lo && ms[ms.length - 1] <= hi) out.push(ps);
    }
  }
  return out;
}

function cost(c: Pitch[], prev: number[] | null, center: number): number {
  const ms = c.map(midiOf);
  const mean = ms.reduce((a, b) => a + b, 0) / ms.length;
  let move = 0;
  if (prev && prev.length) {
    for (const m of ms) move += Math.min(...prev.map((p) => Math.abs(p - m)));
    for (const p of prev) move += Math.min(...ms.map((m) => Math.abs(p - m)));
  }
  return move + 0.4 * Math.abs(mean - center);
}

function choose(cands: Pitch[][], prev: number[] | null, center: number): Pitch[] {
  let best = cands[0];
  let bc = Infinity;
  for (const c of cands) {
    const x = cost(c, prev, center);
    if (x < bc) {
      bc = x;
      best = c;
    }
  }
  return best;
}

/** Bass note: the root somewhere between E2 and E♭3. */
function bassRoot(root: Pitch): Pitch {
  for (let o = 1; o <= 3; o++) {
    const p = { ...root, octave: o };
    const m = midiOf(p);
    if (m >= 40 && m <= 51) return p;
  }
  return { ...root, octave: 2 };
}

/** Voice a chord, moving as little as possible from the previous voicing. */
export function voice(root: Pitch, q: Quality, style: VoicingStyle, prev: Voicing | null, opts: { inversion?: number; basic?: boolean } = {}): Voicing {
  // As on a lead sheet: a double sharp or flat in a voicing is written as its plain enharmonic (G, not F𝄪).
  const v = voiceRaw(root, q, style, prev, opts);
  return { lh: v.lh.map(respell), rh: v.rh.map(respell) };
}

function voiceRaw(root: Pitch, q: Quality, style: VoicingStyle, prev: Voicing | null, opts: { inversion?: number; basic?: boolean } = {}): Voicing {
  const def = QUALITIES[q];
  const prevRh = prev ? prev.rh.map(midiOf) : null;
  if (opts.basic && style === 'triad') {
    // Beginners: bass between C3 and B3, right hand around middle C (root position C4–E5).
    const bass3 = { ...root, octave: 3 };
    const tones = def.tones.slice(0, 3);
    const forms = [inversions(tones)[(opts.inversion ?? 0) % 3]];
    return { lh: [bass3], rh: choose(candidates(root, forms, 60, 77), prevRh, 65) };
  }
  const bass = bassRoot(root);
  switch (style) {
    case 'triad': {
      const tones = def.tones.slice(0, 3);
      const forms = opts.inversion !== undefined ? [inversions(tones)[opts.inversion % 3]] : inversions(tones);
      return { lh: [bass], rh: choose(candidates(root, forms, 57, 81), prevRh, 67) };
    }
    case 'seventh': {
      const base = QUALITIES[SEVENTH_OF[q] ?? q];
      const tones = base.tones.length >= 4 ? base.tones.slice(0, 4) : [...base.tones, 'P8' as IntervalName];
      const forms = opts.inversion !== undefined ? [inversions(tones)[opts.inversion % 4]] : inversions(tones);
      return { lh: [bass], rh: choose(candidates(root, forms, 55, 81), prevRh, 67) };
    }
    case 'shell': {
      const [third, seventh] = def.guide;
      const prevLh = prev ? prev.lh.map(midiOf) : null;
      // Low-interval limit: a 3rd below about C3 sounds muddy, so low roots get root + 7th only.
      const lhForms = (midiOf(bass) < 48 ? [['P1', seventh]] : [['P1', seventh], ['P1', third]]) as IntervalName[][];
      const lhC = lhForms.map((f) => stackUp(root, f, bass.octave));
      const lh = choose(lhC, prevLh, 48);
      const usedSeventh = midiOf(lh[1]) - midiOf(lh[0]) >= 9;
      // Colour tone on top: the written tension (13 for a 13th chord), else the chord's own fifth (♭5 in ø7).
      const fifth: IntervalName = def.tones.includes('d5') ? 'd5' : def.tones.includes('A5') ? 'A5' : 'P5';
      const top: IntervalName =
        q === 'dom13' ? 'M13' : def.tones.includes('M9') ? 'M9' : def.tones.includes('A9') ? 'A9' : def.tones.includes('m9') ? 'm9' : def.tones.includes('M13') ? 'M13' : fifth;
      const rhTones: IntervalName[] = [usedSeventh ? third : seventh, top];
      const rh = choose(candidates(root, [rhTones, [...rhTones].reverse()], 55, 79), prevRh, 65);
      return { lh, rh };
    }
    case 'rootless': {
      const forms = [def.rootlessA ?? def.tones.slice(1), def.rootlessB ?? def.tones.slice(1)];
      return { lh: [bass], rh: choose(candidates(root, forms, 53, 79), prevRh, 65) };
    }
    case 'drop2': {
      const base = QUALITIES[SEVENTH_OF[q] ?? q];
      const tones = base.tones.length >= 4 ? base.tones.slice(0, 4) : [...base.tones, 'P8' as IntervalName];
      const closes = candidates(root, inversions(tones), 62, 86);
      const drops = closes.map((c) => {
        const dropped = transpose(c[2], -7, -12);
        return [dropped, c[0], c[1], c[3]];
      });
      const ok = drops.filter((d) => midiOf(d[0]) >= 50);
      const pickD = choose(ok.length ? ok : drops, prev ? [...prev.lh.slice(1), ...prev.rh].map(midiOf) : null, 64);
      return { lh: [bass, pickD[0]], rh: pickD.slice(1) };
    }
  }
}

/** Pitch classes that must / may be present for free voicing of a chord. */
export function chordPcs(root: Pitch, q: Quality): { required: number[]; allowed: number[] } {
  const def = QUALITIES[q];
  const pc = (iv: IntervalName) => mod(pcOf(root) + IV[iv][1], 12);
  const required = [...new Set(def.guide.map(pc))];
  if (def.tones.length >= 5) for (const t of def.tones.slice(4)) if (!required.includes(pc(t))) required.push(pc(t));
  const allowed = [...new Set([...def.tones, ...def.allowed].map(pc))];
  return { required, allowed };
}
