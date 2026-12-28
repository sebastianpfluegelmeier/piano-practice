import { it, expect } from 'vitest';
import { CARDS, emptyFlash, nextCard, answer, roundScore, activeCards, ledgerLines, DRILL_GAPS } from '../src/flashcards';
import { makeRng } from '../src/rng';

it('the cards start with the landmarks and reach all 88 keys', () => {
  expect(CARDS.slice(0, 6).map((c) => c.id)).toEqual(['t:C4', 'b:C4', 't:G4', 'b:F3', 't:C5', 'b:C3']);
  expect(new Set(CARDS.map((c) => c.midi)).size).toBe(88);
  expect(new Set(CARDS.map((c) => c.id)).size).toBe(CARDS.length);
  // Notes on more ledger lines come after the ones on fewer (beyond the curated start).
  const rest = CARDS.slice(22).filter((c) => c.pitch.acc === 0);
  const ls = rest.map((c) => ledgerLines(c.clef, c.pitch));
  expect(ls[0]).toBeLessThanOrEqual(ls[ls.length - 1]);
  expect(ledgerLines('treble', CARDS[0].pitch)).toBe(1);
});

it('a new note joins only when every note is known; a mistake comes back soon', () => {
  const s = emptyFlash();
  const rng = makeRng(1);
  let prev: string | undefined;
  // One wrong answer: the card is due again within three turns.
  const first = nextCard(s, rng);
  answer(s, first, false, 2000);
  let back = false;
  for (let i = 0; i < 3; i++) {
    const c = nextCard(s, rng, prev);
    if (c.id === first.id) back = true;
    answer(s, c, true, 1000);
    prev = c.id;
  }
  expect(back).toBe(true);
  // Slow answers never unlock anything.
  for (let i = 0; i < 40; i++) {
    const c = nextCard(s, rng, prev);
    expect(answer(s, c, true, 3500)).toBeNull();
    prev = c.id;
  }
  expect(activeCards(s).length).toBe(4);
  let added = null;
  for (let i = 0; i < 60 && !added; i++) {
    const c = nextCard(s, rng, prev);
    added = answer(s, c, true, 1200);
    prev = c.id;
  }
  expect(added?.id).toBe('t:C5');
  expect(nextCard(s, rng, prev).id).toBe('t:C5');
});

it('round score: accuracy is most of it, speed a small bonus', () => {
  const slow = roundScore(Array.from({ length: 20 }, () => ({ card: 'x', ok: true, ms: 5000 })));
  const fast = roundScore(Array.from({ length: 20 }, () => ({ card: 'x', ok: true, ms: 800 })));
  const sloppy = roundScore(Array.from({ length: 20 }, (_, i) => ({ card: 'x', ok: i % 5 !== 0, ms: 800 })));
  expect(slow.overall).toBe(90);
  expect(fast.overall).toBe(100);
  expect(sloppy.overall).toBe(80);
});

it('notes you get wrong come up much more often than notes you keep getting right', () => {
  const s = emptyFlash();
  s.unlocked = 12;
  const rng = makeRng(3);
  const hard = new Set(['t:G4', 'b:F3']);
  const count: Record<string, number> = {};
  let prev: string | undefined;
  for (let i = 0; i < 1200; i++) {
    const c = nextCard(s, rng, prev);
    // The two hard notes are wrong a third of the time; everything else is always right and quick.
    const ok = hard.has(c.id) ? rng() > 0.33 : true;
    answer(s, c, ok, 1000);
    s.fresh = undefined;
    s.unlocked = 12; // keep the set fixed for the comparison
    if (i > 300) count[c.id] = (count[c.id] ?? 0) + 1;
    prev = c.id;
  }
  const easy = activeCards(s).filter((c) => !hard.has(c.id)).map((c) => count[c.id] ?? 0);
  const avgEasy = easy.reduce((a, b) => a + b, 0) / easy.length;
  for (const h of hard) expect(count[h]).toBeGreaterThan(4 * avgEasy);
  expect(Math.min(...easy)).toBeGreaterThan(0); // known notes still come back now and then
});

it('after a mistake the note is drilled: back four times with growing gaps, over again on another mistake', () => {
  const s = emptyFlash();
  s.unlocked = 12;
  const rng = makeRng(5);
  for (const c of activeCards(s)) for (let i = 0; i < 6; i++) answer(s, c, true, 1000);
  s.fresh = undefined;
  s.unlocked = 12;
  const bad = activeCards(s)[6];
  const run = (n: number, wrongAt: number[] = []) => {
    const at: number[] = [];
    let prev = bad.id;
    for (let i = 1; i <= n; i++) {
      const c = nextCard(s, rng, prev);
      if (c.id === bad.id) at.push(i);
      const added = answer(s, c, !(c.id === bad.id && wrongAt.includes(at.length)), 1000);
      if (s.stats[bad.id].drill) expect(added).toBeNull(); // no new note joins during the drill
      prev = c.id;
      if (!s.stats[bad.id].drill) break;
    }
    return at;
  };
  answer(s, bad, false, 1000);
  expect(run(40)).toEqual([2, 4, 7, 12]);
  s.fresh = undefined;
  s.unlocked = 12;
  expect(DRILL_GAPS.length).toBe(4);
  answer(s, bad, false, 1000);
  expect(run(60, [2])).toEqual([2, 4, 6, 8, 11, 16]); // wrong at its 2nd repeat: starts over
});

it('two notes missed at the same time are both drilled', () => {
  const s = emptyFlash();
  s.unlocked = 12;
  const rng = makeRng(9);
  const [a, b] = [activeCards(s)[3], activeCards(s)[8]];
  answer(s, a, false, 1000);
  answer(s, b, false, 1000);
  const seen: Record<string, number> = {};
  let prev = b.id;
  for (let i = 0; i < 16; i++) {
    const c = nextCard(s, rng, prev);
    expect(c.id).not.toBe(prev);
    seen[c.id] = (seen[c.id] ?? 0) + 1;
    answer(s, c, true, 1000);
    prev = c.id;
  }
  expect(seen[a.id]).toBeGreaterThanOrEqual(4);
  expect(seen[b.id]).toBeGreaterThanOrEqual(4);
});
