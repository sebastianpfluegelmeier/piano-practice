import type { Key, Pitch, Quality } from './theory';

export type Hand = 'L' | 'R';

export type FamilyId =
  | 'scale' | 'arpeggio' | 'thumbUnder' | 'thirds' | 'ricochet' | 'octaves'
  | 'trill' | 'rotation' | 'independence' | 'slurs'
  | 'chords' | 'progression' | 'rhythm' | 'coordination'
  | 'reading' | 'flashcards'
  | 'canon' | 'mirror' | 'modal' | 'meter'
  | 'piece';

export type Articulation = 'legato' | 'staccato' | 'normal';

/** One expected note. Several events with the same onset/hand/voice form a chord. */
export interface NoteEvent {
  pitch: Pitch;
  midi: number;
  hand: Hand;
  voice: 0 | 1; // 1 = second voice (held notes), stems down
  beat: number; // onset in beats from exercise start
  dur: number; // notated duration in beats
  /** Relative dynamic target (1 = normal). Only used when the exercise scores a dynamic shape. */
  level?: number;
  accent?: boolean;
  art?: Articulation;
  hold?: boolean; // key must stay down for the whole duration
  /** Continuation of the previous note across a barline (tied): not struck again, not scored. */
  tied?: boolean;
  /**
   * The same key as the other hand's note at this moment (contrary motion from the unison): written in
   * this hand's staff too, but struck and scored once, as the other hand's note.
   */
  shared?: boolean;
  finger?: number;
  /** The finger is a suggestion (worked out by the app), not printed in the source. */
  fingerSuggested?: boolean;
  /** Tuplet group: notes sharing `id` are rendered as one tuplet of `n` notes over `span` beats. */
  tuplet?: { id: number; n: number; span: number };
}

/** Chord slot for free-voicing exercises: any voicing with the right pitch classes counts. */
export interface ChordSlot {
  beat: number;
  dur: number;
  root: Pitch;
  quality: Quality;
  required: number[]; // pitch classes that must be present
  allowed: number[]; // pitch classes that may be present
}

export interface ChordLabel {
  beat: number;
  text: string;
  roman?: string;
}

export interface Exercise {
  family: FamilyId;
  seed: number;
  title: string;
  subtitle: string;
  instructions: string;
  params: Record<string, string | number | boolean>;
  key: Key;
  beatsPerBar: number;
  /** Eighth-note meters (5/8, 7/8, …): groups of 2 and 3 eighths; beatsPerBar = num / 2. */
  meter?: { num: number; groups: number[] };
  /** Printed time signature when it differs from the counting (2/2 → counted in quarters); '' = none. */
  timeSig?: string;
  /** Clef per hand when it differs from the usual (right hand treble, left hand bass). */
  clefs?: Partial<Record<Hand, 'treble' | 'bass'>>;
  /** Clef per bar and hand (real pieces with clef changes); overrides `clefs`. */
  barClefs?: Partial<Record<Hand, ('treble' | 'bass')[]>>;
  /** Always draw both staves, even when one hand has no notes (note flashcards). */
  grandStaff?: boolean;
  /** Keep the length as it is (real pieces): no padding to 1, 2, 4 or 8 bars. */
  exact?: boolean;
  bpm: number;
  totalBeats: number;
  events: NoteEvent[];
  slots?: ChordSlot[]; // present in free-voicing mode; then `events` is empty
  labels?: ChordLabel[];
  dynamics: 'even' | 'shape';
  dynamicsText?: string;
  difficulty: number;
  structural: number;
  /** Repetitions in one run; events/slots/labels hold all of them, one after another. */
  reps?: number;
  baseBeats?: number;
  baseEvents?: number;
  baseSlots?: number;
}

export interface PlayedNote {
  midi: number;
  vel: number;
  on: number; // ms, performance clock
  off: number | null; // key up
  /** Key up but still sounding through the pedal. */
  rings?: boolean;
  /** When the pedal let the note go, if that was after the key came up. */
  soundOff?: number;
}

export interface RunScores {
  overall: number;
  notes: number;
  timing: number | null;
  dynamics: number | null;
  articulation: number | null;
  meanAbsMs: number | null;
  tendencyMs: number | null; // + = late (dragging), - = early (rushing)
  syncMs: number | null; // avg onset difference between hands on shared beats
  velocityCv: number | null;
  matched: number;
  missed: number;
  extra: number;
  passed: boolean;
}

export interface NoteResult {
  eventIndex: number;
  status: 'ok' | 'off' | 'missed';
  errMs: number | null;
  vel: number | null;
}

export interface RunRecord {
  id: string;
  ts: number;
  family: FamilyId;
  title: string;
  subtitle: string;
  keyId: string;
  bpm: number;
  seed: number;
  params: Exercise['params'];
  difficulty: number;
  ratingBefore: number;
  ratingAfter: number;
  scores: RunScores;
  itemId?: string;
  outcome?: string;
  review?: boolean;
  user?: string; // player id; missing = the first player
}

/** Notes that are actually struck (not a tied continuation, not a unison shared with the other hand). */
export const isStruck = (e: NoteEvent) => !e.tied && !e.shared;
