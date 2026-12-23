import { it, expect } from 'vitest';
import { transcribe, detectKey, spell, toMidiFile, beatGrids, type RawNote } from '../src/ideas';
import { makeKey, pitchName } from '../src/theory';

const bpm = 100;
const B = 600; // ms per beat
const jit = (k: number) => ((k * 37) % 11) - 5; // ±5 % of a beat-ish, deterministic
const note = (midi: number, beat: number, dur: number, k = 0): RawNote => ({ midi, vel: 70, on: beat * B + jit(k) * 4, off: (beat + dur * 0.9) * B + jit(k + 3) * 4 });

it('quantizes a played melody to quarters and eighths, with a held last note tied over the bar', () => {
  const ns = [note(60, 0, 1, 1), note(62, 1, 1, 2), note(64, 2, 0.5, 3), note(65, 2.5, 0.5, 4), note(67, 3, 3, 5)];
  const t = transcribe({ notes: ns, bpm, beatsPerBar: 4, grid: 'auto' });
  const ev = t.ex.events.map((e) => [e.midi, e.beat, e.dur, !!e.tied]);
  expect(ev).toEqual([[60, 0, 1, false], [62, 1, 1, false], [64, 2, 0.5, false], [65, 2.5, 0.5, false], [67, 3, 1, false], [67, 4, 2, true]]);
  expect(t.bars).toBe(2);
});

it('auto grid: sixteenths and triplets where played, eighths otherwise', () => {
  const g = beatGrids([0, 0.25, 0.5, 0.75, 1, 1.333, 1.667, 2, 2.5], 4, 'auto');
  expect(g.slice(0, 3)).toEqual([4, 3, 2]);
  const t = transcribe({ notes: [0, 1, 2].map((k) => ({ midi: 72 + k, vel: 70, on: (1 + k / 3) * B, off: (1 + (k + 1) / 3) * B - 30 })).concat([note(60, 0, 1), note(77, 2, 2)]), bpm, beatsPerBar: 4, grid: 'auto' });
  const trip = t.ex.events.filter((e) => e.tuplet);
  expect(trip.map((e) => e.midi)).toEqual([72, 73, 74]);
  expect(trip.every((e) => e.tuplet!.n === 3)).toBe(true);
});

it('drops empty bars before the first note; splits the hands at middle C', () => {
  const ns = [note(48, 8, 2), note(72, 8, 1), note(76, 9, 1)];
  const t = transcribe({ notes: ns, bpm, beatsPerBar: 4, grid: '8' });
  expect(t.ex.events[0].beat).toBe(0);
  expect(t.ex.events.find((e) => e.midi === 48)!.hand).toBe('L');
  expect(t.ex.events.find((e) => e.midi === 72)!.hand).toBe('R');
});

it('finds the key and spells in it', () => {
  const eb = [63, 65, 67, 68, 70, 72, 74, 75].map((m, i) => ({ midi: m, dur: i === 0 || i === 7 ? 2 : 1 }));
  expect(pitchName(detectKey(eb).tonic)).toBe('E♭');
  expect(pitchName(spell(70, makeKey('Eb', 'major')))).toBe('B♭');
  expect(pitchName(spell(66, makeKey('C', 'major')))).toBe('F♯');
  expect(pitchName(spell(68, makeKey('A', 'minor')))).toBe('G♯');
  expect(pitchName(spell(70, makeKey('C', 'major')))).toBe('B♭');
});

it('writes a valid MIDI file', () => {
  const f = toMidiFile({ id: 'x', name: 'x', created: 0, bpm, beatsPerBar: 4, grid: 'auto', notes: [note(60, 0, 1)], pedal: [{ t: 0, down: true }, { t: 900, down: false }] });
  expect(String.fromCharCode(...f.slice(0, 4))).toBe('MThd');
  expect(String.fromCharCode(...f.slice(14, 18))).toBe('MTrk');
});

it('a pickup played during the count-in is kept (written in the bar before)', () => {
  const ns = [{ midi: 67, vel: 70, on: -1 * B, off: -0.1 * B }, note(72, 0, 2)];
  const t = transcribe({ notes: ns, bpm, beatsPerBar: 4, grid: 'auto' });
  expect(t.ex.events.map((e) => [e.midi, e.beat])).toEqual([[67, 3], [72, 4]]);
});
