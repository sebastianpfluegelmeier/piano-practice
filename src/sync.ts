// Safety net for a metronome the app does not play itself: if nearly all notes fit the score, only
// shifted by the same large amount, the clocks have come apart, not the player.

import { isStruck, type Exercise, type PlayedNote } from './types';
import { exerciseTolerance } from './scoring';

const RANGE_MS = 1000;
const WINDOW_MS = 50;

/**
 * How far (ms, positive = late) the notes played so far are shifted as a whole, or null when they
 * are about in time, too few, or do not fit the score at any shift.
 */
export function syncOffset(ex: Exercise, played: PlayedNote[], minNotes = 6): number | null {
  if (ex.slots || played.length < minNotes) return null;
  const beatMs = 60000 / ex.bpm;
  const want = ex.events.filter(isStruck).map((e) => ({ midi: e.midi, t: e.beat * beatMs }));
  const last = Math.max(...played.map((p) => p.on));
  /** Notes that fit at this shift, minus written ones that would have been left out. */
  const fit = (d: number) => {
    const used = new Set<number>();
    const diffs: number[] = [];
    for (const p of played) {
      let best = -1;
      want.forEach((w, i) => {
        if (w.midi !== p.midi || used.has(i) || Math.abs(p.on - d - w.t) > WINDOW_MS) return;
        if (best < 0 || Math.abs(p.on - d - w.t) < Math.abs(p.on - d - want[best].t)) best = i;
      });
      if (best < 0) continue;
      used.add(best);
      diffs.push(p.on - want[best].t);
    }
    const due = want.filter((w) => w.t < last - d - WINDOW_MS).length;
    return { n: diffs.length, score: diffs.length - Math.max(0, due - used.size), diffs };
  };
  const min = Math.max(120, 2 * exerciseTolerance(ex));
  // In time, or nearly: leave it alone (early or late playing is the player's).
  const near = played.filter((p) => want.some((w) => w.midi === p.midi && Math.abs(p.on - w.t) < min)).length;
  let best: ReturnType<typeof fit> | null = null;
  let bestD = 0;
  // Candidates: the distances of the first notes to the written notes of the same pitch.
  const cands = new Set<number>();
  for (const p of played.slice(0, 8)) for (const w of want) if (w.midi === p.midi && Math.abs(p.on - w.t) <= RANGE_MS) cands.add(Math.round((p.on - w.t) / 10) * 10);
  for (const d of [...cands].sort((a, b) => Math.abs(a) - Math.abs(b))) {
    const f = fit(d);
    if (!best || f.score > best.score) [best, bestD] = [f, d];
  }
  if (!best || Math.abs(bestD) < min || best.score < 0.8 * played.length) return null;
  // Repeated notes can seem to fit in time too: then it has to be clearly better shifted.
  if (near > 0.35 * played.length && Math.max(...[-0.8, -0.4, 0, 0.4, 0.8].map((x) => fit(x * min).score)) > 0.5 * best.score) return null;
  const s = [...best.diffs].sort((a, b) => a - b);
  return s[s.length >> 1];
}
