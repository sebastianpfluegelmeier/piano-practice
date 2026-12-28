import { it, expect, vi, beforeEach, afterEach } from 'vitest';
import { ADDR, dt1, rq1, parseReply, valueAt, PianoMetronome, PianoBeat, START_LEAD_MS, spin, clickLevel } from '../src/pianometro';

const hex = (b: number[]) => b.map((x) => x.toString(16).padStart(2, '0')).join(' ').toUpperCase();

it('builds the messages seen from the Roland app (checksums included)', () => {
  expect(hex(dt1(ADDR.remote, [1]))).toBe('F0 41 10 00 00 00 28 12 01 00 03 06 01 75 F7');
  expect(hex(dt1(ADDR.notify, [0, 1]))).toBe('F0 41 10 00 00 00 28 12 01 00 03 00 00 01 7B F7');
  expect(hex(rq1([1, 0, 7, 0], 8))).toBe('F0 41 10 00 00 00 28 11 01 00 07 00 00 00 00 08 70 F7');
});

it('reads replies, also from a block; rejects a bad checksum', () => {
  const r = parseReply(dt1([1, 0, 1, 8], [0, 108, 0, 0, 0, 0, 0, 1]));
  expect(valueAt(r, [1, 0, 1, 8], 2)).toBe(108);
  expect(valueAt(r, ADDR.status)).toBe(1);
  expect(valueAt(r, ADDR.beat)).toBeNull();
  const bad = dt1(ADDR.status, [1]);
  bad[13] ^= 1;
  expect(parseReply(bad)).toBeNull();
});

/** A piano: switches, and clicks from the moment it is switched on. */
function fakePiano(o: { on?: boolean; shift?: number; showsBeat?: boolean; mute?: boolean; allowed?: boolean; slowKeys?: boolean } = {}) {
  const P = { on: !!o.on, tempo: 108, beat: 0, volume: 4, starts: [] as { t: number; tempo: number; beat: number }[], tempos: [] as { t: number; bpm: number }[], stops: [] as number[], levels: [] as { t: number; v: number }[], written: new Set<string>(), sent: 0 };
  let reply: (b: number[], t: number) => void = () => {};
  const back = (addr: readonly number[], d: number[]) => !o.mute && setTimeout(() => reply(dt1(addr, d), performance.now()), 40);
  let pressed = -1e9;
  const flip = () => {
    if (o.slowKeys && performance.now() - pressed < 250) return; // too soon after the last press
    pressed = performance.now();
    P.on = !P.on;
    if (P.on) P.starts.push({ t: performance.now(), tempo: P.tempo, beat: P.beat });
    else P.stops.push(performance.now());
    back(ADDR.status, [P.on ? 1 : 0]);
  };
  const metro = new PianoMetronome({
    available: () => o.allowed !== false,
    listen: (fn) => ((reply = fn), () => {}),
    send: (b) => {
      P.sent++;
      const a = b.slice(8, 12).join();
      if (b[7] === 0x11) {
        if (a === ADDR.status.join()) back(ADDR.status, [P.on ? 1 : 0]);
        if (a === ADDR.timeSig.join() && o.showsBeat) back(ADDR.timeSig, [P.beat - (o.shift ?? -1)]);
        return;
      }
      P.written.add(a);
      if (a === ADDR.toggle.join()) flip();
      else if (a === ADDR.tempo.join()) {
        P.tempo = b[12] * 128 + b[13];
        if (P.on) P.tempos.push({ t: performance.now(), bpm: P.tempo });
      }
      else if (a === ADDR.beat.join()) P.beat = b[12];
      else if (a === ADDR.volume.join()) {
        P.volume = b[12];
        P.levels.push({ t: performance.now(), v: b[12] });
      }
    },
  });
  const beat = new PianoBeat(metro, () => performance.now() / 1000);
  return { P, metro, beat, flip };
}
const near = (ms: number) => expect.closeTo(ms, -0.6); // ±2 ms
spin.ms = 0;
const wait = (ms: number) => vi.advanceTimersByTimeAsync(ms);
async function prepared(o?: Parameters<typeof fakePiano>[0]) {
  const f = fakePiano(o);
  const p = f.metro.prepare();
  await wait(3000);
  return { ...f, ok: await p, t: performance.now() / 1000 };
}

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

it('getting ready: switched off first, volume set, only metronome addresses written', async () => {
  const { P, ok } = await prepared({ on: true });
  expect(ok).toBe(true);
  expect(P.on).toBe(false);
  expect(P.volume).toBe(5);
  const allowed = [ADDR.remote, ADDR.notify, ADDR.toggle, ADDR.tempo, ADDR.beat, ADDR.volume].map((a) => a.join());
  for (const a of P.written) expect(allowed).toContain(a);
});

it('volume: ten steps, sent with every run and at once while it is ready', async () => {
  const { P, metro } = await prepared();
  metro.setVolume(0.82);
  expect(P.volume).toBe(8);
  P.volume = 3; // changed on the piano: the app's volume counts
  void metro.prepare();
  await wait(3000);
  expect(P.volume).toBe(8);
});

it('volume 0 silences it during a run; it comes back on a bar line, still in time', async () => {
  const { P, beat, t } = await prepared();
  const t0 = t + 0.35;
  beat.play(t0, 0.5, 0, 32, 4);
  await wait(1000);
  beat.mute(true);
  expect(P.on).toBe(false);
  await wait(3000);
  expect(beat.timeOf(t0)).toEqual(near(t0 * 1000));
  beat.mute(false);
  await wait(2500);
  expect(P.starts.length).toBe(2);
  const bars = (P.starts[1].t + START_LEAD_MS - t0 * 1000) / 2000;
  expect(Math.abs(bars - Math.round(bars)) * 2000).toBeLessThan(10);
  await wait(12000);
  expect(P.on).toBe(false);
});

it('not usable without an answer or without permission', async () => {
  const mute = await prepared({ mute: true });
  expect(mute.ok).toBe(false);
  expect(mute.beat.play(mute.t + 1, 0.5, 0, 4, 4)).toBe(false);
  const no = await prepared({ allowed: false });
  expect(no.ok).toBe(false);
  expect(no.P.sent).toBe(0);
});

it('finds out how the piano numbers its beats when it shows the time signature', async () => {
  for (const shift of [-1, 0, 1]) {
    const { metro } = await prepared({ shift, showsBeat: true });
    expect([metro.beatShift, metro.beatShiftKnown]).toEqual([shift, true]);
  }
  expect((await prepared()).metro.beatShiftKnown).toBe(false);
});

it('starts once, a constant time ahead, and stops after the last click', async () => {
  const { P, beat, t } = await prepared();
  const first = t + 0.35;
  expect(beat.play(first + 2, 0.5, -4, 8, 4)).toBe(true);
  expect(beat.timeOf(first + 2)).toBeNull();
  await wait(1000);
  expect(P.starts).toEqual([{ t: near(first * 1000 - START_LEAD_MS), tempo: 120, beat: 3 }]);
  expect(beat.timeOf(first + 2)).toEqual(near((first + 2) * 1000));
  await wait(8000);
  expect(P.on).toBe(false);
  // 12 clicks: the last at 5.5 s, off a quarter second later.
  expect(P.stops[P.stops.length - 1]).toEqual(near((first + 5.75) * 1000));
});

it('a run that follows at the same tempo goes on without a break', async () => {
  const { P, beat, t } = await prepared();
  const t0 = t + 0.35;
  beat.play(t0, 0.5, 0, 7, 4);
  await wait(2500);
  expect(beat.play(t0, 0.5, 7, 8, 4)).toBe(true); // the rest of this run
  expect(beat.play(t0 + 4, 0.5, 0, 8, 4)).toBe(true); // the next one
  await wait(4500);
  expect(P.on).toBe(true);
  expect(P.starts.length).toBe(1);
  await wait(3000);
  expect(P.on).toBe(false);
});

it('a new tempo is set on the first beat of the next run, without a stop', async () => {
  const { P, beat, t } = await prepared({ slowKeys: true });
  const t0 = t + 0.35;
  beat.play(t0, 0.5, 0, 8, 4);
  await wait(2500);
  expect(beat.play(t0 + 4, 60 / 126, 0, 8, 4)).toBe(true);
  expect(beat.timeOf(t0 + 4)).toEqual(near((t0 + 4) * 1000));
  await wait(1900);
  expect(P.tempos).toEqual([{ t: near((t0 + 4) * 1000 - START_LEAD_MS), bpm: 126 }]);
  expect(P.starts.length).toBe(1);
  expect(P.on).toBe(true);
  expect(beat.timeOf(t0 + 4 + (60 / 126) * 4)).toEqual(near((t0 + 4 + (60 / 126) * 4) * 1000));
  await wait(5000);
  expect(P.on).toBe(false);
  expect(P.stops[P.stops.length - 1]).toBeCloseTo((t0 + 4 + 7.5 * (60 / 126)) * 1000, -2);
});

it('the start is where the message was sent, even when the audio clock jumps', async () => {
  const f = fakePiano();
  let jump = 0;
  const beat = new PianoBeat(f.metro, () => performance.now() / 1000 + jump);
  void f.metro.prepare();
  await wait(3000);
  const t0 = performance.now() / 1000 + 0.35;
  beat.play(t0, 0.5, 0, 8, 4);
  jump = -0.25;
  await wait(1000);
  expect(beat.timeOf(t0)).toEqual(near(f.P.starts[0].t + START_LEAD_MS));
});

it('Start right after Stop: waits until the piano has taken the first key press', async () => {
  const { P, beat, metro, t } = await prepared({ slowKeys: true });
  beat.play(t + 0.35, 0.5, 0, 16, 4);
  await wait(2000);
  beat.stop();
  const p = metro.prepare();
  await wait(700);
  expect(await p).toBe(true);
  expect(P.on).toBe(false);
  beat.play(performance.now() / 1000 + 0.35, 0.5, 0, 16, 4);
  await wait(1500);
  expect(P.on).toBe(true);
  expect(P.starts.length).toBe(2);
});

it('Stop switches it off at once and cancels a start; open-ended until Stop', async () => {
  const { P, beat, t } = await prepared();
  beat.play(t + 0.35, 0.5, 0, 8, 4);
  beat.stop();
  await wait(1000);
  expect(P.starts).toEqual([]);
  const t2 = performance.now() / 1000;
  beat.play(t2 + 0.35, 0.5, 0, Infinity, 3);
  await wait(60000);
  expect(P.on).toBe(true);
  beat.stop();
  expect(P.on).toBe(false);
  expect(beat.timeOf(t2 + 1)).toBeNull();
});

it('refuses what the piano cannot play: other meters, half BPM, starting inside a bar', async () => {
  const { beat, t } = await prepared();
  expect(beat.play(t + 1, 0.5, 0, 8, 2.5)).toBe(false);
  expect(beat.play(t + 1, 0.5, 0, 8, 7)).toBe(false);
  expect(beat.play(t + 1, 60 / 92.5, 0, 8, 4)).toBe(false);
  expect(beat.play(t + 1, 0.5, 1, 8, 4)).toBe(false);
});

it('a toggle that went the wrong way is repeated and the time follows', async () => {
  const { P, beat, flip, metro, t } = await prepared();
  const t0 = t + 0.35;
  beat.play(t0, 0.5, 0, 16, 4);
  await wait(270); // someone presses the metronome key just before the start
  flip();
  metro.on = false;
  await wait(2000);
  expect(P.on).toBe(true);
  expect(beat.timeOf(t0)).toEqual(near(P.starts[P.starts.length - 1].t + START_LEAD_MS));
  await wait(10000);
  expect(P.on).toBe(false);
});

/** Volume in force when each click sounds (it takes START_LEAD_MS, like the start). */
function heard(P: Awaited<ReturnType<typeof prepared>>['P'], first: number, gap: number, n: number) {
  return Array.from({ length: n }, (_, k) => P.levels.filter((l) => l.t + START_LEAD_MS < first + k * gap - 20).pop()!.v);
}

it('soft clicks between the beats: double tempo in 2/4, volume changed well before each click', async () => {
  const { P, metro, beat, t } = await prepared();
  metro.setVolume(1);
  const t0 = t + 0.35;
  expect(beat.play(t0 + 3, 1, -3, 6, 3, () => 2)).toBe(true);
  await wait(12000);
  expect(P.starts.map((s) => [s.tempo, s.beat])).toEqual([[120, 1]]);
  expect(heard(P, t0 * 1000, 500, 17)).toEqual([10, 4, 8, 4, 8, 4, 10, 4, 8, 4, 8, 4, 10, 4, 8, 4, 8]);
  // Off before the click after the last beat, and back to the full volume.
  expect(P.stops[P.stops.length - 1]).toEqual(near((t0 + 8.25) * 1000));
  expect(P.volume).toBe(10);
});

it('triplets in 3/4; mixed subdivisions only have the beats', async () => {
  const a = await prepared();
  a.beat.play(a.t + 0.35, 1, 0, 8, 4, () => 3);
  await wait(9000);
  expect(a.P.starts.map((s) => [s.tempo, s.beat])).toEqual([[180, 2]]);
  expect(heard(a.P, (a.t + 0.35) * 1000, 1000 / 3, 6)).toEqual([5, 2, 2, 4, 2, 2]);
  const b = await prepared();
  b.beat.play(b.t + 0.35, 1, 0, 8, 4, (x) => (x === 5 ? 3 : 2));
  await wait(9000);
  expect(b.P.starts.map((s) => [s.tempo, s.beat])).toEqual([[60, 3]]);
  expect(b.P.levels.length).toBe(1);
});

it('the next run at a new tempo keeps its soft clicks, also above the limit', async () => {
  const { P, beat, t } = await prepared();
  const t0 = t + 0.35;
  const B = 60 / 72;
  beat.play(t0, B, 0, 8, 4, () => 2);
  await wait(5000);
  expect(beat.play(t0 + 8 * B, 60 / 80, 0, 8, 4)).toBe(true);
  await wait(3500);
  expect(P.tempos.map((x) => x.bpm)).toEqual([160]);
  expect(P.starts.length).toBe(1);
  expect(heard(P, (t0 + 8 * B) * 1000, 375, 3)).toEqual([5, 2, 4]);
  await wait(6000);
  expect(P.on).toBe(false);
});

it('volume steps: softer in between wherever the piano has a softer step', () => {
  for (let l = 2; l <= 10; l++) {
    expect(clickLevel(l, 'sub')).toBeLessThan(l);
    if (l > 2) expect(clickLevel(l, 'sub')).toBeLessThan(clickLevel(l, 'beat'));
  }
});
