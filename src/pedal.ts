// The sustain pedal and played notes: a key released while the pedal is down keeps sounding until
// the pedal comes up (or the same key is struck again).
import type { PlayedNote } from './types';

/** The last note of this key still held gets its release at `t`. False when there is none. */
export function releaseKey(played: PlayedNote[], midi: number, t: number, pedalDown: boolean): boolean {
  for (let i = played.length - 1; i >= 0; i--) {
    const p = played[i];
    if (p.midi !== midi || p.off !== null) continue;
    p.off = t;
    if (pedalDown) p.rings = true;
    return true;
  }
  return false;
}

/** Notes sounding only through the pedal end at `t`: all of them (pedal up), or one key (struck again). */
export function endRinging(played: PlayedNote[], t: number, midi?: number) {
  for (const p of played) {
    if (!p.rings || (midi !== undefined && p.midi !== midi)) continue;
    p.rings = false;
    p.soundOff = t;
  }
}

/** When a note stopped sounding (key up, or pedal up if later); Infinity while the pedal still holds it. */
export function soundEndOf(p: PlayedNote): number {
  if (p.off === null || p.rings) return Infinity;
  return Math.max(p.off, p.soundOff ?? p.off);
}
