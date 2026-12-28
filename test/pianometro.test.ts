import { it, expect } from 'vitest';
import { ADDR, dt1, rq1, parseReply, valueAt, startStats, PianoMetronome } from '../src/pianometro';

const hex = (b: number[]) => b.map((x) => x.toString(16).padStart(2, '0')).join(' ').toUpperCase();

it('builds the messages seen from the Roland app (checksums included)', () => {
  expect(hex(dt1(ADDR.remote, [1]))).toBe('F0 41 10 00 00 00 28 12 01 00 03 06 01 75 F7');
  expect(hex(dt1(ADDR.notify, [0, 1]))).toBe('F0 41 10 00 00 00 28 12 01 00 03 00 00 01 7B F7');
  expect(hex(rq1([1, 0, 7, 0], 8))).toBe('F0 41 10 00 00 00 28 11 01 00 07 00 00 00 00 08 70 F7');
});

it('reads replies, also from a block; rejects a bad checksum', () => {
  const r = parseReply(dt1([1, 0, 1, 8], [0, 108, 0, 0, 0, 0, 0, 1]));
  expect(valueAt(r, ADDR.tempoNow, 2)).toBe(108);
  expect(valueAt(r, ADDR.status)).toBe(1);
  expect(valueAt(r, ADDR.beat)).toBeNull();
  const bad = dt1(ADDR.status, [1]);
  bad[13] ^= 1;
  expect(parseReply(bad)).toBeNull();
});

it('switches only when needed, restores tempo and beat, writes only metronome addresses', async () => {
  const log: number[][] = [];
  const P = { on: true, tempo: 96, beat: 2 };
  let reply: (b: number[], t: number) => void = () => {};
  const m = new PianoMetronome({
    listen: (fn) => ((reply = fn), () => {}),
    send: (b) => {
      log.push(b);
      const a = b.slice(8, 12).join();
      const back = (addr: readonly number[], d: number[]) => setTimeout(() => reply(dt1(addr, d), performance.now()), 1);
      if (b[1] === 0x7e) return void setTimeout(() => reply([0xf0, 0x7e, 0x10, 6, 2, 0x41, 0x19, 3, 0, 0, 0x10, 1, 0, 0, 0xf7], performance.now()), 1);
      if (b[7] === 0x11) {
        if (a === ADDR.status.join()) back(ADDR.status, [P.on ? 1 : 0]);
        if (a === ADDR.tempoNow.join()) back(ADDR.tempoNow, [P.tempo >> 7, P.tempo & 127]);
        if (a === ADDR.beat.join()) back(ADDR.beat, [P.beat]);
      } else if (a === ADDR.toggle.join()) P.on = !P.on;
      else if (a === ADDR.tempo.join()) P.tempo = b[12] * 128 + b[13];
      else if (a === ADDR.beat.join()) P.beat = b[12];
    },
  });
  expect(await m.connect()).toBe(true);
  expect(m.on).toBe(true); // it was already running: no toggle
  expect(m.switch(true)).toBeNull();
  await m.setTempo(200);
  await m.setBeat(4);
  expect(P).toEqual({ on: true, tempo: 200, beat: 3 });
  await m.stop();
  expect(P).toEqual({ on: false, tempo: 96, beat: 2 });
  const allowed = [ADDR.remote, ADDR.notify, ADDR.toggle, ADDR.tempo, ADDR.beat].map((a) => a.join());
  for (const b of log) if (b[7] === 0x12) expect(allowed).toContain(b.slice(8, 12).join());
});

it('judges how evenly it starts', () => {
  expect(startStats([40, 42, 41, 44, 39])?.verdict).toBe('good');
  expect(startStats([40, 60, 41, 44, 39])?.verdict).toBe('fair');
  expect(startStats([40, 90, 41, 44, 39])?.verdict).toBe('poor');
  expect(startStats([40, 41])).toBeNull();
});
