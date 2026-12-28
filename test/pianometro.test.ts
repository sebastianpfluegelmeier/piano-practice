import { it, expect, vi, beforeEach, afterEach } from 'vitest';
import { ADDR, dt1, rq1, parseReply, valueAt, PianoMetronome, PianoBeat, START_LEAD_MS } from '../src/pianometro';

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
function fakePiano(o: { on?: boolean; shift?: number; showsBeat?: boolean; mute?: boolean; allowed?: boolean } = {}) {
  const P = { on: !!o.on, tempo: 108, beat: 0, volume: 0, starts: [] as { t: number; tempo: number; beat: number }[], stops: [] as number[], written: new Set<string>(), sent: 0 };
  let reply: (b: number[], t: number) => void = () => {};
  const back = (addr: readonly number[], d: number[]) => !o.mute && setTimeout(() => reply(dt1(addr, d), performance.now()), 40);
  const flip = () => {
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
      else if (a === ADDR.tempo.join()) P.tempo = b[12] * 128 + b[13];
      else if (a === ADDR.beat.join()) P.beat = b[12];
      else if (a === ADDR.volume.join()) P.volume = b[12];
    },
  });
  const beat = new PianoBeat(metro, (t) => t * 1000);
  return { P, metro, beat, flip };
}
/** Within 10 ms (the last few ms before a start are waited out in a loop, which fake timers skip). */
const near = (ms: number) => expect.closeTo(ms - 5, -1);
const wait = (ms: number) => vi.advanceTimersByTimeAsync(ms);
async function prepared(o?: Parameters<typeof fakePiano>[0]) {
  const f = fakePiano(o);
  const p = f.metro.prepare(0.6);
  await wait(3000);
  return { ...f, ok: await p, t: performance.now() / 1000 };
}

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

it('getting ready: switched off first, volume set, only metronome addresses written', async () => {
  const { P, ok } = await prepared({ on: true });
  expect(ok).toBe(true);
  expect(P.on).toBe(false);
  expect(P.volume).toBe(6);
  const allowed = [ADDR.remote, ADDR.notify, ADDR.toggle, ADDR.tempo, ADDR.beat, ADDR.volume].map((a) => a.join());
  for (const a of P.written) expect(allowed).toContain(a);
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
  expect(beat.timeOf(first + 2)).toBeCloseTo((first + 2) * 1000, 0);
  await wait(8000);
  expect(P.on).toBe(false);
  // 12 clicks: the last at 5.5 s, off a quarter second later.
  expect(P.stops[P.stops.length - 1]).toBeCloseTo((first + 5.75) * 1000, 0);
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

it('a new tempo starts in time with the beat before', async () => {
  const { P, beat, t } = await prepared();
  const t0 = t + 0.35;
  beat.play(t0, 0.5, 0, 8, 4);
  await wait(2500);
  beat.play(t0 + 4, 60 / 126, 0, 6, 3);
  expect(beat.timeOf(t0 + 4)).toBeCloseTo((t0 + 4) * 1000, 0);
  await wait(1900);
  expect(P.starts[1]).toEqual({ t: near((t0 + 4) * 1000 - START_LEAD_MS), tempo: 126, beat: 2 });
  expect(P.stops[P.stops.length - 1]).toBeCloseTo((t0 + 3.75) * 1000, 0);
  await wait(5000);
  expect(P.on).toBe(false);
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
  expect(beat.timeOf(t0)).toBeCloseTo(P.starts[P.starts.length - 1].t + START_LEAD_MS, 0);
  await wait(10000);
  expect(P.on).toBe(false);
});
