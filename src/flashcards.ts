// Note flashcards: one written note at a time, press its key, the next one appears. No metronome.
// The set starts with four landmark notes and grows one note at a time, only once every note in it
// is answered correctly and quickly, from the middle of the keyboard outwards to all 88 keys
// (ledger lines and sharp/flat spellings included).
import { midiOf, pitchName, type Pitch } from './theory';
import type { Exercise } from './types';
import type { Rng } from './rng';

export type Clef = 'treble' | 'bass';

export interface Card {
  id: string; // e.g. "t:C4", "b:F#3"
  clef: Clef;
  pitch: Pitch;
  midi: number;
}

interface Answer {
  ok: boolean;
  ms: number;
}

export interface CardStat {
  history: Answer[]; // most recent last, at most HISTORY
  seen: number;
  wrong: number;
  /** Turn at which the card should come back (after a mistake), if any. */
  due?: number;
  last?: number; // turn it was last shown
  /** Right answers in a row, each within KNOWN_MS (any mistake or slow answer resets it). */
  streak?: number;
  /** Repeats still to come after a mistake (see DRILL_GAPS). */
  drill?: number;
}

export interface FlashState {
  unlocked: number; // the first `unlocked` cards of CARDS are in play
  turn: number;
  stats: Record<string, CardStat>;
  /** Card id of a newly added note that has not been shown yet. */
  fresh?: string;
}

export const START_CARDS = 4;
export const ROUND = 20;
const HISTORY = 5;
/** A note counts as memorized after this many correct answers in a row … */
export const KNOWN_STREAK = 3;
/** … each within this time (ms). */
export const KNOWN_MS = 3000;

/**
 * After a mistake the note is drilled: it comes back this many cards later, then again with growing
 * gaps, once per entry. Another mistake starts the drill over.
 */
export const DRILL_GAPS = [2, 2, 3, 5];

// ---------------------------------------------------------------- the order of the notes

const LETTERS = ['C', 'D', 'E', 'F', 'G', 'A', 'B'];
const WHITE_SEMIS = [0, 2, 4, 5, 7, 9, 11];
const dia = (p: Pitch) => p.octave * 7 + p.letter;
/** Staff lines (diatonic index of the bottom and top line). */
const STAFF: Record<Clef, [number, number]> = { treble: [30, 38], bass: [18, 26] };

export function ledgerLines(clef: Clef, p: Pitch): number {
  const [lo, hi] = STAFF[clef];
  const d = dia(p);
  return d > hi ? Math.floor((d - hi) / 2) : d < lo ? Math.floor((lo - d) / 2) : 0;
}

function parse(id: string): Card {
  const [c, name] = id.split(':');
  const m = /^([A-G])([#b]?)(-?\d)$/.exec(name)!;
  const pitch: Pitch = { letter: LETTERS.indexOf(m[1]), acc: m[2] === '#' ? 1 : m[2] === 'b' ? -1 : 0, octave: Number(m[3]) };
  return { id, clef: c === 't' ? 'treble' : 'bass', pitch, midi: midiOf(pitch) };
}

const cardId = (clef: Clef, p: Pitch) => `${clef === 'treble' ? 't' : 'b'}:${LETTERS[p.letter]}${p.acc > 0 ? '#' : p.acc < 0 ? 'b' : ''}${p.octave}`;

/** Middle C in both clefs, treble G, bass F; then C5 and C3; then the rest of both staves, from the middle outwards. */
const HEAD = [
  't:C4', 'b:C4', 't:G4', 'b:F3',
  't:C5', 'b:C3',
  't:E4', 'b:A3', 't:A4', 'b:E3', 't:D4', 'b:B3', 't:F4', 'b:G3', 't:B4', 'b:D3', 't:D5', 'b:B2', 't:E5', 'b:A2', 't:F5', 'b:G2',
];

function buildCards(): Card[] {
  const all: { card: Card; key: number }[] = [];
  for (let midi = 21; midi <= 108; midi++) {
    const pc = midi % 12;
    const octave = Math.floor(midi / 12) - 1;
    const white = WHITE_SEMIS.indexOf(pc);
    const spellings: Pitch[] =
      white >= 0
        ? [{ letter: white, acc: 0, octave }]
        : [
            { letter: WHITE_SEMIS.indexOf(pc - 1), acc: 1, octave },
            { letter: WHITE_SEMIS.indexOf(pc + 1), acc: -1, octave },
          ];
    // The clef the note is usually written in; around middle C a few notes appear in both.
    const clefs: Clef[] = [];
    if (midi >= 57) clefs.push('treble');
    if (midi <= 64) clefs.push('bass');
    for (const clef of clefs) {
      const crossing = (clef === 'treble' && midi < 60) || (clef === 'bass' && midi > 60);
      for (const pitch of spellings) {
        const card = { id: cardId(clef, pitch), clef, pitch, midi };
        // Fewer ledger lines first; sharps and flats after the white keys around them; notes far
        // from middle C last; the crossing notes after the plain ones.
        const key = ledgerLines(clef, pitch) * 10 + (white < 0 ? 15 : 0) + (crossing ? 8 : 0) + Math.abs(midi - 60) / 10 + (pitch.acc < 0 ? 0.01 : 0);
        all.push({ card, key });
      }
    }
  }
  const head = HEAD.map(parse);
  const rest = all.filter((x) => !HEAD.includes(x.card.id)).sort((a, b) => a.key - b.key).map((x) => x.card);
  return [...head, ...rest];
}

export const CARDS: Card[] = buildCards();
export const cardById = (id: string) => CARDS.find((c) => c.id === id);

export function emptyFlash(): FlashState {
  return { unlocked: START_CARDS, turn: 0, stats: {} };
}

export const activeCards = (s: FlashState) => CARDS.slice(0, Math.min(CARDS.length, s.unlocked));

export function known(st: CardStat | undefined): boolean {
  if (!st || st.history.length < KNOWN_STREAK) return false;
  return st.history.slice(-KNOWN_STREAK).every((a) => a.ok && a.ms <= KNOWN_MS);
}

// ---------------------------------------------------------------- picking and answering

/** The next card: one being drilled after a mistake that is due, else the weakest ones more often; never the same twice in a row. */
export function nextCard(s: FlashState, rng: Rng, prev?: string): Card {
  const active = activeCards(s);
  if (s.fresh) {
    const f = active.find((c) => c.id === s.fresh);
    if (f) return f;
  }
  const pool = active.length > 1 ? active.filter((c) => c.id !== prev) : active;
  const due = pool.filter((c) => s.stats[c.id]?.due !== undefined && s.stats[c.id].due! <= s.turn);
  // The longest overdue first, when several notes are being drilled.
  if (due.length) return due.reduce((a, b) => (s.stats[b.id].due! < s.stats[a.id].due! ? b : a));
  // Drilled notes wait for their turn; when nothing else is left, the one due next comes early.
  const waiting = pool.filter((c) => s.stats[c.id]?.due !== undefined);
  if (waiting.length === pool.length) return waiting.reduce((a, b) => (s.stats[b.id].due! < s.stats[a.id].due! ? b : a));
  const free = pool.filter((c) => !waiting.includes(c));
  const weights = free.map((c) => cardWeight(s, s.stats[c.id]));
  let r = rng() * weights.reduce((a, b) => a + b, 0);
  for (let i = 0; i < free.length; i++) {
    r -= weights[i];
    if (r <= 0) return free[i];
  }
  return free[free.length - 1];
}

/**
 * How often a card comes up, like spaced repetition: each right answer in a row doubles the gap a
 * card is "allowed" (3, 6, 12, … cards), so notes you keep getting right fade into the background,
 * while notes you often get wrong (over all time and lately) or answer slowly come up much more.
 */
export function cardWeight(s: FlashState, st: CardStat | undefined): number {
  if (!st || !st.history.length) return 4;
  const recent = st.history.slice(-3);
  const errors = recent.filter((a) => !a.ok).length;
  const slow = recent.filter((a) => a.ok && a.ms > KNOWN_MS).length;
  const errRate = (st.wrong + 0.5) / (st.seen + 1);
  const need = 0.3 + 5 * errRate + 2 * errors + 0.7 * slow;
  const gap = 3 * 2 ** Math.min(st.streak ?? 0, 7);
  const since = s.turn - (st.last ?? 0);
  return need * Math.min(3, Math.max(0.05, since / gap));
}

/** Record an answer. Returns the newly added card, if the set grew. */
export function answer(s: FlashState, card: Card, ok: boolean, ms: number): Card | null {
  s.turn++;
  const st = (s.stats[card.id] ??= { history: [], seen: 0, wrong: 0 });
  st.seen++;
  st.last = s.turn;
  if (!ok) st.wrong++;
  st.streak = ok && ms <= KNOWN_MS ? (st.streak ?? 0) + 1 : 0;
  st.history = [...st.history, { ok, ms: Math.round(ms) }].slice(-HISTORY);
  // A mistake starts a drill; each right repeat counts it down. The other notes in between make you
  // recall it instead of just pressing the same key again.
  if (!ok) st.drill = DRILL_GAPS.length;
  else if (st.drill) {
    st.drill--;
    // Repeats this close together do not prove it is known: it stays frequent for a while.
    if (!st.drill) st.streak = Math.min(st.streak, 1);
  }
  st.due = st.drill ? s.turn + DRILL_GAPS[DRILL_GAPS.length - st.drill] - 1 : undefined;
  if (s.fresh === card.id) s.fresh = undefined;
  if (s.unlocked < CARDS.length && activeCards(s).every((c) => known(s.stats[c.id]) && !s.stats[c.id].drill)) {
    const added = CARDS[s.unlocked];
    s.unlocked++;
    s.fresh = added.id;
    return added;
  }
  return null;
}

// ---------------------------------------------------------------- a round

export interface RoundAnswer {
  card: string;
  ok: boolean;
  ms: number;
}

/** Accuracy is most of the score (90 points); speed adds up to 10 (full at 1 s, none from 4 s). */
export function roundScore(answers: RoundAnswer[]): { overall: number; accuracy: number; speed: number; meanMs: number | null } {
  if (!answers.length) return { overall: 0, accuracy: 0, speed: 0, meanMs: null };
  const right = answers.filter((a) => a.ok);
  const accuracy = right.length / answers.length;
  const speedOf = (ms: number) => Math.min(1, Math.max(0, (4000 - ms) / 3000));
  const speed = right.length ? right.reduce((a, x) => a + speedOf(x.ms), 0) / right.length : 0;
  const meanMs = right.length ? Math.round(right.reduce((a, x) => a + x.ms, 0) / right.length) : null;
  return { overall: Math.round(100 * accuracy * (0.9 + 0.1 * speed)), accuracy: Math.round(100 * accuracy), speed: Math.round(100 * speed), meanMs };
}

export const cardName = (c: Card) => pitchName(c.pitch, true);

/** One card as an exercise for the score renderer: a whole note in its clef, no key signature. */
export function cardExercise(c: Card): Exercise {
  const hand = c.clef === 'treble' ? 'R' : 'L';
  return {
    family: 'flashcards',
    seed: 0,
    title: 'Note flashcards',
    subtitle: '',
    instructions: '',
    params: {},
    key: { tonic: { letter: 0, acc: 0, octave: 4 }, mode: 'major' },
    beatsPerBar: 4,
    timeSig: '', // no time signature: there is no rhythm
    exact: true,
    grandStaff: true,
    bpm: 60,
    totalBeats: 4,
    events: [{ pitch: c.pitch, midi: c.midi, hand, voice: 0, beat: 0, dur: 4 }],
    dynamics: 'even',
    difficulty: 0,
    structural: 0,
  };
}
