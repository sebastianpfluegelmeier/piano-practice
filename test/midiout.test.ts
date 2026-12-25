import { it, expect, vi, afterEach } from 'vitest';
import { Midi, clickVelocity } from '../src/midi';
import { Audio } from '../src/audio';

function setup(name: string, id = 'a') {
  const sent: { d: number[]; t?: number }[] = [];
  const out = { id, name, state: 'connected', send: (d: number[], t?: number) => sent.push({ d, t }) };
  const m = new Midi();
  m.access = { inputs: new Map(), outputs: new Map([[id, out]]) } as never;
  return { m, sent };
}

it('plays the selected tone on a Roland (channel 4), channel 1 elsewhere', () => {
  const a = setup('FP-10 Bluetooth');
  a.m.outputId = 'a';
  expect(a.m.send(60, 70, 100, 50)).toBe(true);
  a.m.sendCC(64, 127, 100);
  expect(a.sent.map((x) => x.d)).toEqual([[0x93, 60, 70], [0x83, 60, 0], [0xb3, 64, 127]]);
  const b = setup('Other synth');
  b.m.outputId = 'a';
  b.m.send(60, 70, 100, 50);
  expect(b.sent[0].d[0]).toBe(0x90);
});

it('finds the piano again when its id changed; the browser choice stays the browser', () => {
  const { m } = setup('FP-10 Bluetooth', 'new');
  m.outputId = 'old-usb-id';
  expect(m.output()?.id).toBe('new');
  m.outputId = 'synth';
  expect(m.output()).toBeNull();
  expect(m.send(60, 70, 0, 50)).toBe(false);
  expect(m.drum('wood', 'beat', 0.6, 0)).toBe(true); // the metronome does not depend on playback
});

it('clicks use the drum channel, set up once; volume 0 is silent', () => {
  const { m, sent } = setup('Roland Digital Piano');
  m.drum('wood', 'accent', 1, 500);
  m.drum('wood', 'beat', 1, 900);
  m.drum('wood', 'beat', 0, 1300);
  const on = sent.filter((x) => x.d[0] === 0x99);
  expect(on.map((x) => [x.d[1], x.t])).toEqual([[76, 500], [77, 900]]);
  expect(sent.filter((x) => x.d[0] === 0xc9).length).toBe(1);
  expect(clickVelocity('accent', 0.6)).toBeGreaterThan(clickVelocity('beat', 0.6));
});

afterEach(() => vi.useRealTimers());
it('Stop cancels clicks not yet sent to the piano', () => {
  vi.useFakeTimers();
  vi.stubGlobal('window', globalThis);
  const a = new Audio();
  a.perfAt = (t: number) => performance.now() + t * 1000;
  const got: string[] = [];
  a.clickOut = (k) => (got.push(k), true);
  a.click(0.1, true);
  a.click(1, false);
  vi.advanceTimersByTime(200);
  a.stopAll();
  vi.advanceTimersByTime(2000);
  expect(got).toEqual(['accent']);
  vi.unstubAllGlobals();
});

it('other ways to click: sent when due without timestamps, woodblock tone, high piano note', () => {
  vi.useFakeTimers();
  const { m, sent } = setup('FP-10 Bluetooth');
  const at = performance.now() + 60;
  for (const via of ['now', 'tone', 'piano'] as const) m.drum('wood', 'accent', 1, at, via);
  expect(sent.some((x) => (x.d[0] & 0xf0) === 0x90)).toBe(false); // not before their time
  vi.advanceTimersByTime(200);
  const on = sent.filter((x) => (x.d[0] & 0xf0) === 0x90);
  expect(on.map((x) => [x.d[0], x.t])).toEqual([[0x99, undefined], [0x91, undefined], [0x93, undefined]]);
  expect(sent.filter((x) => (x.d[0] & 0xf0) === 0x80).length).toBe(3);
});
