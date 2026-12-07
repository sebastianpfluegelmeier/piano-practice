// On-screen piano keyboard: shows held keys, hints and right/wrong flashes; taps play notes.
const BLACK = new Set([1, 3, 6, 8, 10]);
const NAMES = ['C', 'C♯', 'D', 'E♭', 'E', 'F', 'F♯', 'G', 'A♭', 'A', 'B♭', 'B'];

export class Keyboard {
  el: HTMLElement;
  private keys = new Map<number, HTMLElement>();
  private lo = 48;
  private hi = 84;
  private hints = new Set<number>();
  private down = new Set<number>();
  onPress: (midi: number, on: boolean) => void = () => {};

  constructor(el: HTMLElement) {
    this.el = el;
    this.bindPointer();
  }

  /** Show the range lo..hi, extended to whole octaves C..B. */
  setRange(lo: number, hi: number) {
    let a = Math.floor(lo / 12) * 12;
    let b = Math.ceil((hi + 1) / 12) * 12 - 1;
    while (b - a < 35) {
      if (a > 24) a -= 12;
      if (b - a < 35 && b < 107) b += 12;
      if (a <= 24 && b >= 107) break;
    }
    a = Math.max(21, a);
    b = Math.min(108, b);
    if (a === this.lo && b === this.hi && this.keys.size) return;
    this.lo = a;
    this.hi = b;
    this.render();
  }

  private render() {
    this.el.innerHTML = '';
    this.keys.clear();
    const whites: number[] = [];
    for (let m = this.lo; m <= this.hi; m++) if (!BLACK.has(m % 12)) whites.push(m);
    const ww = 100 / whites.length;
    for (const m of whites) {
      const k = document.createElement('div');
      k.className = 'white-key';
      k.dataset.midi = String(m);
      if (m % 12 === 0) {
        const lbl = document.createElement('span');
        lbl.className = 'key-label';
        lbl.textContent = `C${Math.floor(m / 12) - 1}`;
        k.appendChild(lbl);
      }
      this.el.appendChild(k);
      this.keys.set(m, k);
    }
    for (let m = this.lo; m <= this.hi; m++) {
      if (!BLACK.has(m % 12)) continue;
      const leftWhite = whites.indexOf(m - 1);
      if (leftWhite < 0) continue;
      const k = document.createElement('div');
      k.className = 'black-key';
      k.dataset.midi = String(m);
      k.style.left = `${(leftWhite + 1) * ww}%`;
      k.style.width = `${ww * 0.62}%`;
      k.title = NAMES[m % 12];
      this.el.appendChild(k);
      this.keys.set(m, k);
    }
    this.apply();
  }

  private apply() {
    for (const [m, k] of this.keys) {
      k.classList.toggle('hint', this.hints.has(m));
      k.classList.toggle('down', this.down.has(m));
    }
  }

  setHints(ms: Iterable<number>) {
    this.hints = new Set(ms);
    this.apply();
  }

  press(m: number, on: boolean) {
    if (on) this.down.add(m);
    else this.down.delete(m);
    this.keys.get(m)?.classList.toggle('down', on);
  }

  flash(m: number, kind: 'good' | 'bad') {
    const k = this.keys.get(m);
    if (!k) return;
    k.classList.remove('good', 'bad');
    void k.offsetWidth;
    k.classList.add(kind);
    setTimeout(() => k.classList.remove(kind), 260);
  }

  private bindPointer() {
    const active = new Map<number, number>();
    const midiAt = (e: PointerEvent) => {
      const t = document.elementFromPoint(e.clientX, e.clientY) as HTMLElement | null;
      const m = t?.closest<HTMLElement>('[data-midi]')?.dataset.midi;
      return m ? Number(m) : null;
    };
    this.el.addEventListener('pointerdown', (e) => {
      const m = midiAt(e);
      if (m === null) return;
      e.preventDefault();
      active.set(e.pointerId, m);
      this.onPress(m, true);
    });
    const up = (e: PointerEvent) => {
      const m = active.get(e.pointerId);
      if (m === undefined) return;
      active.delete(e.pointerId);
      this.onPress(m, false);
    };
    this.el.addEventListener('pointerup', up);
    this.el.addEventListener('pointercancel', up);
    this.el.addEventListener('pointerleave', up);
  }
}
