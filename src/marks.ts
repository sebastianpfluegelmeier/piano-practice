// Marks laid over the score: brackets over stretches of early or late playing, markers on single
// notes, and the hints that fade. All sit at their notes, just clear of what is printed there.

import type { Rendered } from './notation';
import type { TimingMark } from './drift';
import { hintSvg, hintLabel, HINT_GROUP, type HintKind, type Strength } from './hints';

interface Box {
  x0: number;
  x1: number;
  y0: number;
  y1: number;
}
/** Where the drawn score sits inside the score box, and its scale. */
export interface Frame {
  scale: number;
  x: number;
  y: number;
}

/** A hint stays fully visible this long, then fades. */
const SHOW_MS = 900;
const GAP = 3;

export class ScoreMarks {
  private ink: { of: Rendered; scale: number; boxes: Box[][] } | null = null;

  constructor(private wrap: () => HTMLElement, private rendered: () => Rendered | null | undefined, private frame: (r: Rendered) => Frame) {}

  /** Everything printed, per system, in score-box pixels (measured once per drawing). */
  private inkOf(r: Rendered, f: Frame): Box[][] {
    if (this.ink?.of === r && Math.abs(this.ink.scale - f.scale) < 1e-6) return this.ink.boxes;
    const a = r.svg.getBoundingClientRect();
    const boxes: Box[][] = r.systems.map(() => []);
    for (const el of r.svg.querySelectorAll('path, text, rect')) {
      const q0 = el.getBoundingClientRect();
      if (!q0.width && !q0.height) continue;
      let b = { left: q0.left, right: q0.right, top: q0.top, bottom: q0.bottom };
      if (el.tagName === 'text') {
        // The box of a text is that of its font, which is huge for music symbols: note heads are
        // centred on their baseline, digits and letters stand on it.
        const t = el as SVGTextElement;
        const y = a.top + (t.y.baseVal.length ? t.y.baseVal.getItem(0).value : 0) * f.scale;
        const css = getComputedStyle(t);
        const music = /bravura|petaluma|gonville|leland/i.test(css.fontFamily.split(',')[0]);
        const up = music ? 7 : 0.75 * parseFloat(css.fontSize);
        b = { ...b, top: y - up * f.scale, bottom: y + (music ? 7 : 1) * f.scale };
      }
      const mid = ((b.top + b.bottom) / 2 - a.top) / f.scale;
      const s = r.systems.findIndex((q) => mid >= q.top && mid <= q.top + q.height);
      if (s >= 0) boxes[s].push({ x0: b.left - a.left, x1: b.right - a.left, y0: b.top - a.top, y1: b.bottom - a.top });
    }
    this.ink = { of: r, scale: f.scale, boxes };
    return boxes;
  }

  /** Measure now, so that it does not happen in the middle of a run. */
  prepare() {
    const r = this.rendered();
    if (r) this.inkOf(r, this.frame(r));
  }

  /** Place of a beat (within one pass): the note there, else in between. */
  private at(r: Rendered, beat: number): { x: number; sys: number } {
    const notes = r.anchors.filter((a) => a.k === 2 && Math.abs(a.beat - beat) < 1e-3);
    if (notes.length) return { x: Math.min(...notes.map((a) => a.x)) + 5, sys: notes[0].sys };
    let i = 0;
    while (i + 1 < r.anchors.length && r.anchors[i + 1].beat <= beat) i++;
    const a = r.anchors[i];
    const b = r.anchors[i + 1];
    return { x: b && b.sys === a.sys && b.beat > a.beat ? a.x + ((b.x - a.x) * (beat - a.beat)) / (b.beat - a.beat) : a.x, sys: a.sys };
  }

  /** Edge of the print over (or under) this stretch, in score-box pixels. */
  private edge(r: Rendered, f: Frame, sys: number, x0: number, x1: number, below: boolean): number {
    const s = r.systems[sys];
    const near = this.inkOf(r, f)[sys].filter((b) => b.x1 + f.x > x0 && b.x0 + f.x < x1);
    if (!near.length) return f.y + (s.top + (below ? 0.75 : 0.25) * s.height) * f.scale;
    return f.y + (below ? Math.max(...near.map((b) => b.y1)) : Math.min(...near.map((b) => b.y0)));
  }

  /** Bring the brackets and markers in line with `marks`; what stays only grows. */
  timing(marks: TimingMark[]) {
    const r = this.rendered();
    if (!r || !r.anchors.length) return;
    const wrap = this.wrap();
    const f = this.frame(r);
    const two = r.staves > 1;
    const have = new Map([...wrap.querySelectorAll<HTMLElement>('.time-mark:not(.gone)')].map((e) => [e.dataset.key!, e]));
    const placed: Box[] = [];
    // Brackets first: they lie next to the notes, markers beyond them.
    for (const m of [...marks].sort((a, b) => Number(a.single) - Number(b.single))) {
      const below = two && m.hand === 'L';
      const kind: HintKind = m.dir;
      const a = this.at(r, m.from);
      const b = this.at(r, m.to);
      for (let sys = a.sys; sys <= b.sys; sys++) {
        const key = `${m.single ? 'one' : 'all'}${below ? 'L' : ''}@${m.from.toFixed(3)}/${sys}`;
        let el = have.get(key);
        const isNew = !el;
        if (!el) {
          el = document.createElement('div');
          el.dataset.key = key;
          el.innerHTML = '<span class="tm-chip"></span>';
          wrap.appendChild(el);
        }
        have.delete(key);
        el.className = `time-mark ${m.single ? 'tm-one' : 'tm-all'}${below ? ' tm-below' : ''}${sys > a.sys ? ' tm-from' : ''}${sys < b.sys ? ' tm-on' : ''}`;
        const chip = el.firstElementChild as HTMLElement;
        if (chip.dataset.n !== `${kind}${m.strength}`) {
          chip.dataset.n = `${kind}${m.strength}`;
          chip.innerHTML = hintSvg(kind, m.strength);
          el.title = m.single ? hintLabel(kind, m.strength) : `These notes: ${hintLabel(kind, m.strength).toLowerCase()}`;
        }
        const h = chip.offsetHeight;
        const w = chip.offsetWidth;
        const inSys = r.anchors.filter((q) => q.sys === sys).map((q) => q.x);
        let x0 = (sys === a.sys ? a.x - 7 : Math.min(...inSys)) * f.scale + f.x;
        let x1 = (sys === b.sys ? b.x + 7 : Math.max(...inSys)) * f.scale + f.x;
        if (m.single || x1 - x0 < w + 8) {
          const mid = (x0 + x1) / 2;
          const half = m.single ? w / 2 : (w + 8) / 2;
          [x0, x1] = [mid - half, mid + half];
        }
        // A bracket is the chip on its line, plus the feet that point at the notes.
        const height = m.single ? h : h / 2 + 9;
        const full = m.single ? h : h + 9 - h / 2;
        let y = this.edge(r, f, sys, x0, x1, below) + (below ? GAP : -GAP - full);
        for (let k = 0; k < 4; k++) {
          const hit = placed.find((q) => q.x0 < x1 + 2 && q.x1 > x0 - 2 && q.y0 < y + full && q.y1 > y);
          if (!hit) break;
          y = below ? hit.y1 + 2 : hit.y0 - full - 2;
        }
        y = Math.max(m.single ? 1 : h / 2 + 1, y);
        placed.push({ x0, x1, y0: y - (m.single || below ? 0 : h / 2), y1: y + full + (below && !m.single ? h / 2 : 0) });
        el.style.left = `${x0}px`;
        el.style.width = `${x1 - x0}px`;
        el.style.top = `${y}px`;
        el.style.height = `${height}px`;
        if (isNew) requestAnimationFrame(() => el!.classList.add('show'));
        else el.classList.add('show');
      }
    }
    for (const el of have.values()) this.fade(el);
  }

  private fade(el: HTMLElement) {
    el.classList.add('gone');
    el.classList.remove('show');
    window.setTimeout(() => el.remove(), 400);
  }

  clearTiming() {
    for (const el of this.wrap().querySelectorAll('.time-mark')) el.remove();
  }

  /** A symbol above its note that fades out by itself. */
  hint(kind: HintKind, n: Strength, beat: number) {
    const r = this.rendered();
    if (!r || !r.anchors.length) return;
    const wrap = this.wrap();
    const all = [...wrap.querySelectorAll<HTMLElement>('.live-fb')].filter((o) => !o.classList.contains('gone'));
    // The same mistake at the same place (notes of a chord, a key still held too long): one symbol, the strongest.
    const key = `${kind}@${beat.toFixed(2)}`;
    const same = all.find((o) => o.dataset.key === key);
    if (same && Number(same.dataset.n) >= n) return;
    const el = document.createElement('div');
    el.innerHTML = hintSvg(kind, n);
    el.className = `live-fb show lf-${HINT_GROUP[kind]}`;
    el.dataset.key = key;
    el.dataset.n = String(n);
    wrap.appendChild(el);
    const f = this.frame(r);
    const p = this.at(r, beat);
    const w = el.offsetWidth;
    const h = el.offsetHeight;
    const left = Math.max(1, Math.min(wrap.clientWidth - w - 1, p.x * f.scale + f.x - w / 2));
    let top: number;
    if (same) {
      top = parseFloat(same.style.top);
      same.remove();
    } else {
      // The place next to the notes is for the brackets; then above any symbol still there.
      top = this.edge(r, f, p.sys, left, left + w, false) - GAP - 2 * h;
      const others = [...all, ...wrap.querySelectorAll<HTMLElement>('.tm-one:not(.gone)')].map((o) => ({ x0: o.offsetLeft, x1: o.offsetLeft + o.offsetWidth, y0: o.offsetTop, y1: o.offsetTop + o.offsetHeight }));
      for (let k = 0; k < 6; k++) {
        const hit = others.find((o) => o.x0 < left + w + 2 && o.x1 > left - 2 && o.y0 < top + h && o.y1 > top);
        if (!hit) break;
        top = hit.y0 - h - 2;
      }
    }
    el.style.left = `${left}px`;
    el.style.top = `${Math.max(1, top)}px`;
    // Fully visible for a moment, then a slow fade (CSS), then gone.
    window.setTimeout(() => el.classList.remove('show'), SHOW_MS);
    window.setTimeout(() => el.classList.add('gone'), SHOW_MS + 600);
    window.setTimeout(() => el.remove(), SHOW_MS + 1300);
  }

  hideHints() {
    for (const el of this.wrap().querySelectorAll('.live-fb')) el.remove();
  }
}
