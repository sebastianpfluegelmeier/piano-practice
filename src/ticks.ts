import type { Exercise } from './types';

/**
 * Subdivision ticks per beat, following the music: triplet ticks where the beat has triplets,
 * none for tuplets that do not fit a triplet or eighth grid, eighths otherwise. The count-in
 * uses the most common subdivision.
 */
export function beatTicks(ex: Exercise): (beat: number) => number {
  const per = new Map<number, number>();
  for (const e of ex.events) {
    const b = Math.floor(e.beat + 1e-6);
    const t = e.tuplet;
    // Tuplets whose notes fall on a third-of-a-beat grid (triplets, quarter triplets, 3 against 2)
    // get triplet ticks; anything else (e.g. quintuplets) gets none.
    const onThirds = t && Math.abs((3 * t.span) / t.n - Math.round((3 * t.span) / t.n)) < 1e-6;
    const kind = !t ? 2 : onThirds ? 3 : 1;
    // Within a beat: "none" wins over triplets, triplets over eighths.
    const prev = per.get(b);
    const rank = (k: number) => (k === 1 ? 2 : k === 3 ? 1 : 0);
    if (prev === undefined || rank(kind) > rank(prev)) per.set(b, kind);
  }
  const count = new Map<number, number>();
  for (const k of per.values()) count.set(k, (count.get(k) ?? 0) + 1);
  const common = [...count.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 2;
  return (b) => (b < 0 ? common : (per.get(b) ?? common));
}
