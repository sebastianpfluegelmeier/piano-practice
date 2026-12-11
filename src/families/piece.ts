import { type Family } from './common';
import { PIECES, pieceById, sectionsOf, sectionEvents, meterOf, keyOfPiece, pieceLabel } from '../pieces';

/** One section (bars from..to) of a real piece. */
export interface PieceP {
  id: string;
  from: number;
  to: number;
  seed: number;
  /** One hand alone (learning a section hands separately); both hands when absent. */
  hands?: 'R' | 'L';
}

/** One hand of a piece is about this much easier than both together. */
export const ONE_HAND_EASIER = 0.8;

export const piece: Family<PieceP> = {
  id: 'piece',
  name: 'Pieces',
  category: 'Pieces',
  blurb: 'Real pieces from the teaching repertoire (Burgmüller, Czerny, Bach’s Notebook…), learned section by section, then as a whole.',
  sample(ctx) {
    const p = PIECES[Math.floor(ctx.rng() * PIECES.length)];
    const secs = sectionsOf(p);
    const [from, to] = secs[Math.floor(ctx.rng() * secs.length)];
    return { id: p.id, from, to, seed: Math.floor(ctx.rng() * 1e9) };
  },
  // Harder than the piece's grade only by being the whole piece; easier when practised slower (tempo part).
  structural: (p) =>
    (pieceById(p.id)?.grade ?? 3) +
    (p.to - p.from >= (pieceById(p.id)?.bars ?? 0) && sectionsOf(pieceById(p.id)!).length > 1 ? 0.3 : 0) -
    (p.hands ? ONE_HAND_EASIER : 0),
  // Tempo difficulty 0 at the piece's target tempo: density × bpm / 60 = bpm / tempo.
  density: (p) => 60 / (pieceById(p.id)?.tempo ?? 100),
  tempo: { ref: 1, slope: 1.2, min: 36, max: 220 },
  maxReps: 1,
  build(p) {
    const pc = pieceById(p.id);
    if (!pc) throw new Error(`unknown piece ${p.id}`);
    const { bpb, meter } = meterOf(pc);
    const all = sectionEvents(pc, p.from, p.to);
    const events = p.hands ? all.events.filter((e) => e.hand === p.hands) : all.events;
    const { clefs, barClefs } = all;
    const handText = p.hands === 'R' ? ' · right hand alone' : p.hands === 'L' ? ' · left hand alone' : '';
    const secs = sectionsOf(pc);
    const whole = p.from === 0 && p.to >= pc.bars;
    const si = secs.findIndex(([a, b]) => a <= p.from && p.from < b);
    const partOf = si >= 0 && (secs[si][0] !== p.from || secs[si][1] !== p.to);
    return {
      title: pc.title,
      subtitle: `${pieceLabel(pc)} · ${whole ? `whole piece (${pc.bars} bars)` : `${partOf ? `bars ${p.from + 1}–${p.to} of section ${si + 1}/${secs.length}` : `section ${si + 1} of ${secs.length}: bars ${p.from + 1}–${p.to}`}`}${handText}`,
      instructions: whole
        ? 'All sections together. Keep the tempo steady through the joins between sections.'
        : `${p.hands ? `${p.hands === 'R' ? 'Right' : 'Left'} hand alone.` : partOf ? 'Both hands; the passage grows a little each time it is mastered.' : 'Both hands together.'} ${
            pc.n.some((x) => x[8] >= 1 && x[8] <= 5) ? 'Black finger numbers are the editor’s, grey ones are suggested by the app.' : 'The finger numbers are suggested by the app (the source has none).'
          }`,
      params: { id: p.id, from: p.from, to: p.to, seed: p.seed, ...(p.hands ? { hands: p.hands } : {}) },
      key: keyOfPiece(pc),
      beatsPerBar: bpb,
      meter,
      timeSig: pc.ts[1] === 2 ? (pc.ts[0] === 2 ? 'C|' : `${pc.ts[0]}/2`) : undefined,
      clefs,
      barClefs,
      exact: true,
      totalBeats: (p.to - p.from) * bpb,
      events,
      dynamics: 'even',
    };
  },
};
