import { it, expect } from 'vitest';
import { PIECES, sectionEvents } from '../src/pieces';
import { addFingering } from '../src/fingermodel';

// The suggested fingers in pieces.json come from tools/pieces/fingering.py; generated exercises use
// the TypeScript port. Both must agree, note for note.
it('the TS fingering model reproduces the Python suggestions on every piece', () => {
  const diffs: string[] = [];
  for (const pc of PIECES) {
    const { events } = sectionEvents(pc, 0, pc.bars);
    const blank = events.map((e) => (e.fingerSuggested ? { ...e, finger: undefined, fingerSuggested: undefined } : e));
    const again = addFingering(blank);
    events.forEach((e, i) => {
      if (e.fingerSuggested && again[i].finger !== e.finger) diffs.push(`${pc.id} ${e.hand} beat ${e.beat} midi ${e.midi}: py ${e.finger} ts ${again[i].finger}`);
    });
  }
  expect(diffs.slice(0, 5)).toEqual([]);
});
