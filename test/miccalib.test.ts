import { describe, expect, it } from 'vitest';
import { findOnset, combine, type Recording } from '../src/miccalib';
import { makeRng } from '../src/rng';

const SR = 48000;
/** Synthetic recording: noise plus sounds at given times (ms), split into blocks like the worklet. */
function record(lenMs: number, sounds: { at: number; kind: 'click' | 'piano'; amp: number }[], noise = 0.002, perf0 = 10000): Recording {
  const n = Math.round((lenMs / 1000) * SR);
  const data = new Float32Array(n);
  const rng = makeRng(7);
  for (let i = 0; i < n; i++) data[i] = (rng() * 2 - 1) * noise;
  for (const s of sounds) {
    const i0 = Math.round((s.at / 1000) * SR);
    for (let k = 0; k < 0.4 * SR && i0 + k < n; k++) {
      const t = k / SR;
      const v =
        s.kind === 'click'
          ? (Math.sin(2 * Math.PI * 1760 * t) > 0 ? 1 : -1) * Math.min(1, t / 0.001) * Math.exp(-t / 0.012)
          : Math.sin(2 * Math.PI * 1046.5 * t) * Math.min(1, t / 0.003) * Math.exp(-t / 0.08) + 0.4 * Math.sin(2 * Math.PI * 2093 * t) * Math.min(1, t / 0.002) * Math.exp(-t / 0.04);
      data[i0 + k] += s.amp * v;
    }
  }
  const blocks = [];
  for (let i = 0; i < n; i += 1024) blocks.push({ idx: i, perf: perf0 + (i / SR) * 1000 });
  return { data, sampleRate: SR, blocks };
}

describe('microphone calibration analysis', () => {
  it('finds click and piano onsets within about a millisecond', () => {
    const rec = record(3000, [
      { at: 500, kind: 'click', amp: 0.3 },
      { at: 1500, kind: 'piano', amp: 0.2 },
      { at: 2500, kind: 'piano', amp: 0.05 },
    ]);
    const c = findOnset(rec, 10000 + 460, 20, 400)!;
    expect(Math.abs(c.perf - 10500)).toBeLessThan(1);
    const p = findOnset(rec, 10000 + 1480, 120, 300)!;
    expect(Math.abs(p.perf - 11500)).toBeLessThan(1.5);
    const q = findOnset(rec, 10000 + 2510, 120, 300)!;
    expect(Math.abs(q.perf - 12500)).toBeLessThan(1.5);
  });

  it('returns null when nothing is heard', () => {
    const rec = record(2000, []);
    expect(findOnset(rec, 11000, 20, 400)).toBeNull();
  });

  it('latency = click delay − (piano sound − MIDI) and ignores outliers', () => {
    const clicks = [52, 53, 51, 52, 54, 52, 90];
    const piano = [8, 9, 7, 8, 8, -30];
    const r = combine(clicks, piano)!;
    expect(r.clickMs).toBe(52);
    expect(r.pianoMs).toBe(8);
    expect(r.latencyMs).toBe(44);
    expect(r.clicks).toBe(6);
    expect(r.notes).toBe(5);
    expect(combine([1, 2, 3], piano)).toBeNull();
  });
});

import { fitLoudness, loudnessAt, effectiveVelocity } from '../src/miccalib';
describe('loudness model', () => {
  it('fits a monotone curve and maps velocities to an even loudness scale', () => {
    // A piano that gets loud quickly and then saturates: dB = 25·log10(vel) capped at velocity 90.
    const pts = [];
    for (let v = 15; v <= 127; v += 7) pts.push({ vel: v, db: 25 * Math.log10(Math.min(v, 90)) + (v % 3) * 0.3 });
    const m = fitLoudness(pts)!;
    expect(m).not.toBeNull();
    for (let k = 1; k < m.db.length; k++) expect(m.db[k]).toBeGreaterThanOrEqual(m.db[k - 1]);
    expect(loudnessAt(m, 60)).toBeGreaterThan(loudnessAt(m, 30));
    // Above 90 nothing changes in sound, so 100 and 127 count as the same loudness.
    expect(Math.abs(effectiveVelocity(m, 100) - effectiveVelocity(m, 127))).toBeLessThan(2);
    expect(effectiveVelocity(m, 30)).toBeLessThan(effectiveVelocity(m, 60));
  });
  it('refuses too little range', () => {
    expect(fitLoudness([{ vel: 60, db: -30 }, { vel: 70, db: -29 }])).toBeNull();
    const flat = Array.from({ length: 12 }, (_, i) => ({ vel: 20 + i * 9, db: -30 + (i % 2) }));
    expect(fitLoudness(flat)).toBeNull();
  });
});
