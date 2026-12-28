// Symbols for the live hints: what was wrong and how much (1–3), readable without text.
// Time runs left to right as in the score: early points left from the beat line, late right.

export type Strength = 1 | 2 | 3;
export type HintKind = 'early' | 'late' | 'loud' | 'soft' | 'short' | 'long' | 'wrong' | 'extra' | 'missed';

/** Colour group (CSS class lf-…). */
export const HINT_GROUP: Record<HintKind, string> = {
  early: 'time', late: 'time', loud: 'dyn', soft: 'dyn', short: 'len', long: 'len', wrong: 'bad', extra: 'bad', missed: 'bad',
};

const NAME: Record<HintKind, string> = {
  early: 'early', late: 'late', loud: 'too loud', soft: 'too soft', short: 'too short', long: 'held too long', wrong: 'Wrong note', extra: 'Extra note', missed: 'Missed note',
};
const DEGREE = ['Slightly', 'Clearly', 'Much'];

/** In words, for screen readers and the legend. */
export function hintLabel(kind: HintKind, n: Strength): string {
  if (HINT_GROUP[kind] === 'bad') return n > 1 ? `${NAME[kind]}s` : NAME[kind];
  return `${DEGREE[n - 1]} ${n === 3 && HINT_GROUP[kind] === 'time' ? 'too ' : ''}${NAME[kind]}`;
}

const each = (n: number, f: (i: number) => string) => Array.from({ length: n }, (_, i) => f(i)).join('');

function shape(kind: HintKind, n: Strength): { w: number; body: string } {
  switch (kind) {
    case 'late':
    case 'early': {
      // The beat line, and an arrow away from it with n heads.
      const w = 21 + 8 * n;
      const tip = w - 2;
      const body = `<path d="M2 3v18M7 12H${tip}"/>${each(n, (i) => `<path d="M${tip - 7 - 8 * i} 5l7 7-7 7"/>`)}`;
      return { w, body: kind === 'late' ? body : `<g transform="translate(${w}) scale(-1 1)">${body}</g>` };
    }
    case 'loud':
    case 'soft': {
      // A loudspeaker, and n chevrons up or down.
      const top = 12 - (7 * (n - 1) + 5) / 2;
      const chev = each(n, (i) => `<path d="M18 ${top + 7 * i + (kind === 'loud' ? 5 : 0)}l6 ${kind === 'loud' ? -5 : 5} 6 ${kind === 'loud' ? 5 : -5}"/>`);
      return { w: 32, body: `<path class="fill" d="M2 9h4l6-5v16l-6-5H2z"/>${chev}` };
    }
    case 'short':
    case 'long': {
      // The note as a bar and the line where it should end: n parts missing before it, or n beyond it.
      const w = 21 + 10 * n;
      const cells = (x: number, cls: string) => each(n, (i) => `<rect class="${cls}" x="${x + 10 * i}" y="8" width="7" height="8" rx="1.5"/>`);
      return kind === 'short'
        ? { w, body: `<rect class="fill" x="1" y="7" width="13" height="10" rx="2"/>${cells(17, 'open')}<path d="M${w - 2} 3v18"/>` }
        : { w, body: `<rect class="fill" x="1" y="7" width="13" height="10" rx="2"/><path d="M18 3v18"/>${cells(22, 'fill')}` };
    }
    case 'wrong':
      return { w: 20 * n, body: each(n, (i) => `<path d="M${4 + 20 * i} 6l12 12m0-12l-12 12"/>`) };
    case 'extra':
      return { w: 20 * n, body: each(n, (i) => `<path d="M${10 + 20 * i} 4v16m-8-8h16"/>`) };
    case 'missed':
      // An empty place where a note head should be.
      return { w: 24 * n, body: each(n, (i) => `<ellipse class="gap" cx="${12 + 24 * i}" cy="12" rx="9" ry="6.5" transform="rotate(-20 ${12 + 24 * i} 12)"/>`) };
  }
}

export function hintSvg(kind: HintKind, n: Strength): string {
  const { w, body } = shape(kind, n);
  return `<svg class="hint-svg" viewBox="0 0 ${w} 24" style="width:${(w / 24).toFixed(3)}em" role="img" aria-label="${hintLabel(kind, n)}">${body}</svg>`;
}

/** All symbols with their meaning, for the Guide and Settings. */
export function hintLegend(): string {
  const chip = (k: HintKind, n: Strength) => `<span class="hint-chip lf-${HINT_GROUP[k]}">${hintSvg(k, n)}</span>`;
  const row = (k: HintKind, text: string, all = true) =>
    `<tr><td>${all ? ([1, 2, 3] as const).map((n) => chip(k, n)).join('') : chip(k, 1)}</td><td>${text}</td></tr>`;
  const bracket = `<span class="tm-demo"><span class="tm-all"><span class="tm-chip">${hintSvg('late', 1)}</span></span></span>`;
  return `<table class="hint-legend"><tbody>
    <tr><td>${bracket}</td><td><b>Several notes in a row</b> early or late: one bracket over all of them (under them: only the left hand)</td></tr>
    <tr><td>${chip('late', 3)}</td><td><b>One note</b> far early or late. Smaller slips of single notes only turn orange.</td></tr>
    ${row('early', '<b>Early</b>: left of the beat')}
    ${row('late', '<b>Late</b>: right of the beat')}
    ${row('loud', '<b>Too loud</b>')}
    ${row('soft', '<b>Too soft</b>')}
    ${row('short', '<b>Too short</b>: let go before the end')}
    ${row('long', '<b>Held too long</b>: past the end')}
    ${row('wrong', '<b>Wrong note</b>', false)}
    ${row('extra', '<b>Extra note</b>: a right note once too often', false)}
    ${row('missed', '<b>Missed note</b>', false)}
  </tbody></table>`;
}
