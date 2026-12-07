// Web MIDI input/output, with a computer-keyboard fallback for testing without a piano.

export interface NoteMsg {
  type: 'on' | 'off';
  midi: number;
  vel: number;
  t: number; // performance.now() domain, ms
}

type Listener = (m: NoteMsg) => void;

export type MidiStatus = 'pending' | 'unsupported' | 'denied' | 'ready';

const QWERTY: Record<string, number> = {
  a: 0, w: 1, s: 2, e: 3, d: 4, f: 5, t: 6, g: 7, y: 8, z: 8, h: 9, u: 10, j: 11, k: 12, o: 13, l: 14, p: 15, ';': 16, "'": 17,
};

export class Midi {
  status: MidiStatus = 'pending';
  access: MIDIAccess | null = null;
  inputId = 'all';
  outputId = 'synth';
  private listeners = new Set<Listener>();
  private changeListeners = new Set<() => void>();
  private qwertyOctave = 4;
  private qwertyDown = new Map<string, number>();
  qwertyEnabled = true;

  on(fn: Listener) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  onChange(fn: () => void) {
    this.changeListeners.add(fn);
  }

  private emit(m: NoteMsg) {
    for (const l of this.listeners) l(m);
  }

  private changed() {
    for (const l of this.changeListeners) l();
  }

  async init() {
    this.bindQwerty();
    if (!('requestMIDIAccess' in navigator)) {
      this.status = 'unsupported';
      this.changed();
      return;
    }
    try {
      this.access = await navigator.requestMIDIAccess({ sysex: false });
      this.status = 'ready';
      this.access.onstatechange = () => {
        this.bindInputs();
        this.changed();
      };
      this.bindInputs();
    } catch {
      this.status = 'denied';
    }
    this.changed();
  }

  inputs(): MIDIInput[] {
    return this.access ? [...this.access.inputs.values()] : [];
  }

  outputs(): MIDIOutput[] {
    return this.access ? [...this.access.outputs.values()] : [];
  }

  /** Name of the connected device, preferring a Roland. */
  deviceName(): string | null {
    const ins = this.inputs().filter((i) => i.state === 'connected');
    if (!ins.length) return null;
    const chosen = this.inputId === 'all' ? ins.find((i) => /roland|fp-?10/i.test(i.name ?? '')) ?? ins[0] : ins.find((i) => i.id === this.inputId);
    return chosen?.name ?? null;
  }

  bindInputs() {
    for (const input of this.inputs()) {
      input.onmidimessage = this.inputId === 'all' || input.id === this.inputId ? (e) => this.handle(e) : null;
    }
  }

  private handle(e: MIDIMessageEvent) {
    const d = e.data;
    if (!d || d.length < 3) return;
    const cmd = d[0] & 0xf0;
    // Some MIDI bridges (e.g. iPad Web MIDI apps) stamp events with a different clock.
    // Use the event time only if it is close to now; otherwise use the arrival time.
    const now = performance.now();
    const t = e.timeStamp && Math.abs(e.timeStamp - now) < 1000 ? e.timeStamp : now;
    if (cmd === 0x90 && d[2] > 0) this.emit({ type: 'on', midi: d[1], vel: d[2], t });
    else if (cmd === 0x80 || (cmd === 0x90 && d[2] === 0)) this.emit({ type: 'off', midi: d[1], vel: 0, t });
  }

  /** Send a note to the selected output. Returns false when the browser synth should play it. */
  send(midi: number, vel: number, atPerf: number, durMs: number): boolean {
    if (this.outputId === 'synth' || !this.access) return false;
    const out = this.access.outputs.get(this.outputId);
    if (!out) return false;
    out.send([0x90, midi, vel], atPerf);
    out.send([0x80, midi, 0], atPerf + durMs);
    return true;
  }

  allNotesOff() {
    const out = this.access?.outputs.get(this.outputId);
    if (!out) return;
    try {
      (out as MIDIOutput & { clear?: () => void }).clear?.();
    } catch {
      /* not supported everywhere */
    }
    out.send([0xb0, 123, 0]);
  }

  private bindQwerty() {
    const target = (e: KeyboardEvent) => e.target as HTMLElement | null;
    window.addEventListener('keydown', (e) => {
      if (!this.qwertyEnabled || e.repeat || e.metaKey || e.ctrlKey || e.altKey) return;
      const el = target(e);
      if (el && (el.tagName === 'INPUT' || el.tagName === 'SELECT' || el.tagName === 'TEXTAREA')) return;
      const k = e.key.toLowerCase();
      if (k === 'x') return void (this.qwertyOctave = Math.min(7, this.qwertyOctave + 1));
      if (k === 'c' && !e.shiftKey) return void (this.qwertyOctave = Math.max(1, this.qwertyOctave - 1));
      if (!(k in QWERTY) || this.qwertyDown.has(k)) return;
      const midi = 12 * (this.qwertyOctave + 1) + QWERTY[k];
      this.qwertyDown.set(k, midi);
      this.emit({ type: 'on', midi, vel: e.shiftKey ? 110 : 75, t: e.timeStamp || performance.now() });
      e.preventDefault();
    });
    window.addEventListener('keyup', (e) => {
      const k = e.key.toLowerCase();
      const midi = this.qwertyDown.get(k);
      if (midi === undefined) return;
      this.qwertyDown.delete(k);
      this.emit({ type: 'off', midi, vel: 0, t: e.timeStamp || performance.now() });
    });
  }

  /** Inject a note (on-screen keyboard taps). */
  inject(m: NoteMsg) {
    const now = performance.now();
    this.emit({ ...m, t: m.t && Math.abs(m.t - now) < 1000 ? m.t : now });
  }
}
