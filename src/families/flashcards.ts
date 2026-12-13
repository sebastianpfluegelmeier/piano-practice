import type { Family } from './common';
import { CARDS, cardExercise } from '../flashcards';

/**
 * Note flashcards. Not played to a metronome: the practice screen runs its own round (see main.ts),
 * one note at a time. `build` only gives a representative exercise for previews and lists.
 */
export const flashcards: Family<Record<string, never>> = {
  id: 'flashcards',
  name: 'Note flashcards',
  category: 'Reading',
  blurb: 'One note at a time, no metronome: press its key. Learn every note of the keyboard by heart, a few at a time.',
  sample: () => ({}),
  structural: () => 0.5,
  density: () => 1,
  tempo: { ref: 1, slope: 1, min: 60, max: 60 },
  maxReps: 1,
  build() {
    const ex = cardExercise(CARDS[0]);
    return {
      title: 'Note flashcards',
      subtitle: 'One note at a time',
      instructions: 'A note appears: press its key and the next one comes at once. A wrong key stops you until you press the right one. Runs until you press Stop.',
      params: {},
      key: ex.key,
      beatsPerBar: 4,
      timeSig: '',
      exact: true,
      totalBeats: 4,
      events: ex.events,
      dynamics: 'even',
    };
  },
};
