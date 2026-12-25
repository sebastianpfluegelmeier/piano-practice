import { it, expect } from 'vitest';
import { LiveJudge } from '../src/live';
import { scoreRun } from '../src/scoring';
import { endRinging, releaseKey, soundEndOf } from '../src/pedal';
import type { Exercise, NoteEvent, PlayedNote } from '../src/types';

const ex = (extra: Partial<NoteEvent> = {}): Exercise => ({
  family: 'piece', seed: 0, title: '', subtitle: '', instructions: '', params: {},
  key: { tonic: { letter: 0, acc: 0, octave: 4 }, mode: 'major' },
  beatsPerBar: 4, bpm: 60, totalBeats: 8, dynamics: 'even', difficulty: 0, structural: 0,
  events: [0, 1, 2, 3].map((k) => ({ pitch: { letter: k, acc: 0, octave: 4 }, midi: 60 + 2 * k, hand: 'R', voice: 0, beat: 2 * k, dur: 2, ...extra })) as NoteEvent[],
});

/** Half notes at 60 BPM, keys let go after 0.5 s; the pedal goes up at `up` ms after each onset (null: unused). */
function play(e: Exercise, up: number | null) {
  const j = new LiveJudge(e);
  const played: PlayedNote[] = [];
  const kinds: string[] = [];
  for (const n of e.events) {
    const t = n.beat * 1000;
    j.onNote(n.midi, 70, t);
    played.push({ midi: n.midi, vel: 70, on: t, off: null });
    if (up !== null) j.onPedal(true, t + 100);
    const v = j.onNoteOff(n.midi, t + 500);
    releaseKey(played, n.midi, t + 500, up !== null);
    if (v) kinds.push(v.kind);
    if (up !== null) {
      kinds.push(...j.onPedal(false, t + up).map((x) => x.kind));
      endRinging(played, t + up);
    }
  }
  return { kinds, art: scoreRun(e, played).scores.articulation };
}

it('without the pedal, notes let go early are too short', () => {
  expect(play(ex(), null)).toEqual({ kinds: ['short', 'short', 'short', 'short'], art: 0 });
});

it('notes the pedal keeps sounding are long enough', () => {
  expect(play(ex(), 1950)).toEqual({ kinds: [], art: 100 });
});

it('a pedal lifted too early still leaves them too short', () => {
  expect(play(ex(), 900)).toEqual({ kinds: ['short', 'short', 'short', 'short'], art: 0 });
});

it('hold exercises are about the key itself: the pedal does not help', () => {
  expect(play(ex({ hold: true }), 1950)).toEqual({ kinds: ['short', 'short', 'short', 'short'], art: 0 });
});

it('striking the same key again ends the earlier note; a pedal still down never does', () => {
  const played: PlayedNote[] = [{ midi: 60, vel: 70, on: 0, off: null }, { midi: 64, vel: 70, on: 0, off: null }];
  releaseKey(played, 60, 300, true);
  releaseKey(played, 64, 300, true);
  endRinging(played, 800, 60);
  expect(played.map(soundEndOf)).toEqual([800, Infinity]);
});
