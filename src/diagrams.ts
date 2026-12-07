// Small SVG figures for the "How to play" panel: finger numbers and keyboard fingering maps.
import type { Hand } from './types';

const BLACK = new Set([1, 3, 6, 8, 10]);
const NAMES = ['C', 'C♯', 'D', 'E♭', 'E', 'F', 'F♯', 'G', 'A♭', 'A', 'B♭', 'B'];

export interface Mark {
  midi: number;
  finger?: number;
  label?: string; // note name override
  kind?: 'hold' | 'main';
}

export interface Arc {
  from: number; // midi
  to: number;
  text: string;
}

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

/** A keyboard strip with numbered finger dots on the marked keys. */
export function keyboardFigure(marks: Mark[], hand: Hand | 'both', title: string, arcs: Arc[] = [], names?: Map<number, string>): string {
  if (!marks.length) return '';
  const ms = marks.map((m) => m.midi);
  let lo = Math.min(...ms);
  let hi = Math.max(...ms);
  while (BLACK.has(((lo % 12) + 12) % 12)) lo--;
  while (BLACK.has(((hi % 12) + 12) % 12)) hi++;
  lo -= 1;
  hi += 1;
  while (BLACK.has(((lo % 12) + 12) % 12)) lo--;
  while (BLACK.has(((hi % 12) + 12) % 12)) hi++;
  const whites: number[] = [];
  for (let m = lo; m <= hi; m++) if (!BLACK.has(m % 12)) whites.push(m);
  const ww = 30;
  const wh = 112;
  const bw = 19;
  const bh = 70;
  const top = 26;
  const W = Math.max(whites.length * ww + 2, Math.ceil(title.length * 6.8) + 6);
  const H = top + wh + 34 + (arcs.length ? 26 : 0);
  const color = hand === 'L' ? 'var(--left)' : 'var(--accent)';
  const xOf = (m: number) => {
    if (!BLACK.has(m % 12)) return 1 + whites.indexOf(m) * ww + ww / 2;
    return 1 + (whites.indexOf(m - 1) + 1) * ww;
  };
  const byMidi = new Map(marks.map((m) => [m.midi, m]));
  const parts: string[] = [];
  parts.push(`<text x="2" y="16" class="fig-title">${esc(title)}</text>`);
  whites.forEach((m, i) => {
    const mk = byMidi.get(m);
    parts.push(`<rect x="${1 + i * ww}" y="${top}" width="${ww}" height="${wh}" rx="3" class="wk${mk ? ' on' : ''}"/>`);
  });
  for (let m = lo; m <= hi; m++) {
    if (!BLACK.has(m % 12)) continue;
    const mk = byMidi.get(m);
    parts.push(`<rect x="${xOf(m) - bw / 2}" y="${top}" width="${bw}" height="${bh}" rx="2" class="bk${mk ? ' on' : ''}"/>`);
  }
  for (const mk of marks) {
    const black = BLACK.has(mk.midi % 12);
    const x = xOf(mk.midi);
    const y = top + (black ? bh - 14 : wh - 16);
    const fill = mk.kind === 'hold' ? 'var(--warn)' : color;
    parts.push(`<circle cx="${x}" cy="${y}" r="11" fill="${fill}"/>`);
    if (mk.finger) parts.push(`<text x="${x}" y="${y + 4.5}" class="fing">${mk.finger}</text>`);
    const name = mk.label ?? names?.get(mk.midi) ?? NAMES[mk.midi % 12];
    parts.push(`<text x="${x}" y="${top + wh + 16}" class="kname">${esc(name)}</text>`);
  }
  arcs.forEach((a) => {
    const x1 = xOf(a.from);
    const x2 = xOf(a.to);
    const y = top + wh + 24;
    const mid = (x1 + x2) / 2;
    parts.push(`<path d="M${x1} ${y} Q${mid} ${y + 16} ${x2} ${y}" class="arc" marker-end="url(#ah)"/>`);
    parts.push(`<text x="${mid}" y="${y + 22}" class="arc-t">${esc(a.text)}</text>`);
  });
  return `<figure class="kfig"><svg viewBox="0 0 ${W} ${H}" style="max-width:${Math.round(W * 1.15)}px" role="img" aria-label="${esc(title)}">
    <defs><marker id="ah" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto"><path d="M0 0 8 4 0 8z" fill="var(--muted)"/></marker></defs>
    ${parts.join('')}</svg></figure>`;
}

/** Both hands seen from above (palms down), fingers numbered 1 (thumb) to 5 (little finger). */
export function fingerNumbersFigure(): string {
  // Right hand geometry in local coordinates (thumb on the left); the left hand is mirrored.
  const fingers: { n: number; x: number; top: number }[] = [
    { n: 2, x: -28.5, top: -60 },
    { n: 3, x: -9.5, top: -70 },
    { n: 4, x: 9.5, top: -63 },
    { n: 5, x: 28, top: -44 },
  ];
  const fw = 17;
  const thumb = { baseX: -33, baseY: 46, len: 50, w: 21, angle: -48 };
  const shapes = (mirror: boolean) => {
    const sx = (x: number) => (mirror ? -x : x);
    const out: string[] = [];
    out.push(`<rect x="-41" y="0" width="82" height="74" rx="20"/>`);
    out.push(`<rect x="-28" y="56" width="56" height="44" rx="10"/>`);
    for (const f of fingers) out.push(`<rect x="${sx(f.x) - fw / 2}" y="${f.top}" width="${fw}" height="${-f.top + 22}" rx="${fw / 2}"/>`);
    const ang = mirror ? -thumb.angle : thumb.angle;
    out.push(
      `<rect x="${sx(thumb.baseX) - thumb.w / 2}" y="${thumb.baseY - thumb.len}" width="${thumb.w}" height="${thumb.len + 8}" rx="${thumb.w / 2}" transform="rotate(${ang} ${sx(thumb.baseX)} ${thumb.baseY})"/>`,
    );
    return out.join('');
  };
  const tips = (mirror: boolean, color: string) => {
    const sx = (x: number) => (mirror ? -x : x);
    const out: string[] = [];
    for (const f of fingers) {
      const cx = sx(f.x);
      const cy = f.top + 11;
      out.push(`<circle cx="${cx}" cy="${cy}" r="8.5" fill="${color}"/><text x="${cx}" y="${cy + 4}" class="fing">${f.n}</text>`);
    }
    // Thumb tip: rotate the tip point around the thumb base.
    const a = ((mirror ? -thumb.angle : thumb.angle) * Math.PI) / 180;
    const bx = sx(thumb.baseX);
    const dy = -(thumb.len - 12);
    const tx = bx - dy * Math.sin(a);
    const ty = thumb.baseY + dy * Math.cos(a);
    out.push(`<circle cx="${tx}" cy="${ty}" r="8.5" fill="${color}"/><text x="${tx}" y="${ty + 4}" class="fing">1</text>`);
    return out.join('');
  };
  const hand = (cx: number, mirror: boolean, label: string, color: string) => `
    <g transform="translate(${cx} 92)">
      <g class="hand-outline">${shapes(mirror)}</g>
      <g class="hand-fill">${shapes(mirror)}</g>
      ${tips(mirror, color)}
      <text x="0" y="126" class="kname">${label}</text>
    </g>`;
  return `<figure class="kfig hands"><svg viewBox="0 0 340 232" style="max-width:380px" role="img" aria-label="Finger numbers: thumb is 1, little finger is 5, in both hands">
    ${hand(88, true, 'Left hand', 'var(--left)')}${hand(252, false, 'Right hand', 'var(--accent)')}
  </svg><figcaption>Palms down. Thumb = 1 … little finger = 5, the same in both hands.</figcaption></figure>`;
}
