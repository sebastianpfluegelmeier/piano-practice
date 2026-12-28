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

/**
 * Best estimate of when a MIDI message happened, in the performance.now() clock.
 *
 * The message's own timestamp is the most precise (taken when the OS received it), but some
 * bridges (iPad Web MIDI apps) stamp in a different clock. We learn the offset between their
 * clock and ours from the smallest (arrival − stamp) seen recently, which is the delivery with the
 * least delay. If the stamps are missing or inconsistent, we fall back to the arrival time, which
 * includes the browser's event-loop delay.
 */
export class MidiTiming {
  private deltas: number[] = [];
  /** Spread of arrival delays relative to the stamps (ms), for the diagnostics panel. */
  readonly recent: number[] = [];
  mode: 'stamps' | 'arrival' = 'arrival';
  events = 0;

  time(stamp: number | undefined, arrival: number): number {
    this.events++;
    if (!stamp || !isFinite(stamp)) {
      this.mode = 'arrival';
      return arrival;
    }
    const d = arrival - stamp;
    this.deltas.push(d);
    if (this.deltas.length > 200) this.deltas.shift();
    const sorted = [...this.deltas].sort((a, b) => a - b);
    const base = sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.02))];
    const extra = d - base; // how much later than the quickest delivery this one arrived
    this.recent.push(extra);
    if (this.recent.length > 200) this.recent.shift();
    // Need a few samples, and stamps that behave like a clock (delays mostly under 100 ms).
    const p90 = sorted[Math.floor(sorted.length * 0.9)] - base;
    if (this.deltas.length >= 4 && p90 < 100 && extra > -5 && extra < 250) {
      this.mode = 'stamps';
      return stamp + base;
    }
    this.mode = 'arrival';
    return arrival;
  }

  /** Percentile of the extra arrival delay (ms) that the stamps let us remove. */
  spread(p: number): number | null {
    if (this.recent.length < 8) return null;
    const s = [...this.recent].sort((a, b) => a - b);
    return Math.round(s[Math.min(s.length - 1, Math.floor(s.length * p))] * 10) / 10;
  }
}

export type ClickKind = 'accent' | 'beat' | 'sub';
export type ClickSound = 'wood' | 'click' | 'stick';

/** GM2 Standard drum set (Roland's rhythm set list): [accent, other clicks]. */
export const CLICK_NOTES: Record<ClickSound, [number, number]> = {
  wood: [76, 77], // high / low wood block
  click: [34, 33], // metronome bell / click
  stick: [37, 37], // side stick, accent by loudness
};

/**
 * Ways to get a click out of the piano: drum part with timestamps (steadiest), drum part sent at the
 * moment it is due, the GM2 woodblock tone on a normal channel, or a high note of the piano tone.
 */
export type ClickVia = 'timed' | 'now' | 'tone' | 'piano';

/** Channel 10: GM2 drum bank, Standard set, full part volume. */
const DRUM_SETUP = [[0xb9, 0, 120], [0xb9, 32, 0], [0xc9, 0], [0xb9, 7, 127]];

/** Drum velocity for a click at metronome volume 0..1 (0 = silent). */
export function clickVelocity(kind: ClickKind, volume: number): number {
  if (volume <= 0) return 0;
  const v = Math.min(1, volume) * { accent: 1, beat: 0.75, sub: 0.35 }[kind];
  return Math.max(1, Math.round(127 * v));
}

const isRoland = (name: string | null | undefined) => /roland|\bfp-?\d/i.test(name ?? '');

/** The FP-10 plays its selected tone on channel 4 only (other channels: generic GM2 sounds). Zero-based. */
const toneChannel = (out: MIDIOutput) => (isRoland(out.name) ? 3 : 0);

export class Midi {
  timing = new MidiTiming();
  status: MidiStatus = 'pending';
  access: MIDIAccess | null = null;
  inputId = 'all';
  outputId = 'synth';
  private listeners = new Set<Listener>();
  private pedalListeners = new Set<(down: boolean, t: number) => void>();

  /** Sustain pedal (CC 64) changes. */
  onPedal(fn: (down: boolean, t: number) => void) {
    this.pedalListeners.add(fn);
    return () => this.pedalListeners.delete(fn);
  }

  /** The connected Roland output (or the only output there is), whatever id it has today. */
  piano(): MIDIOutput | null {
    const outs = this.outputs().filter((o) => o.state !== 'disconnected');
    return outs.find((o) => o.id === this.outputId) ?? outs.find((o) => isRoland(o.name)) ?? (outs.length === 1 ? outs[0] : null);
  }

  /**
   * Where playback goes; null = the browser plays. The piano gets a new id when it changes between
   * USB and Bluetooth, so a chosen output that is gone falls back to the connected piano.
   */
  output(): MIDIOutput | null {
    return this.outputId === 'synth' ? null : this.piano();
  }

  /** Send a control change (e.g. the sustain pedal) to the selected output. False when there is none. */
  sendCC(cc: number, value: number, atPerf: number): boolean {
    const out = this.output();
    if (!out) return false;
    out.send([0xb0 | toneChannel(out), cc, value], atPerf);
    return true;
  }

  private clicksReady = '';

  /** One metronome click on the piano, by the given way. False when no piano is connected. */
  drum(sound: ClickSound, kind: ClickKind, volume: number, atPerf: number, via: ClickVia = 'timed'): boolean {
    const out = this.piano();
    if (!out) return false;
    const vel = clickVelocity(kind, volume);
    const accent = kind === 'accent';
    const setup: Record<ClickVia, number[][]> = {
      timed: DRUM_SETUP,
      now: DRUM_SETUP,
      // GM2 tone "Woodblock" on channel 2.
      tone: [[0xb1, 0, 121], [0xb1, 32, 0], [0xc1, 115], [0xb1, 7, 127]],
      piano: [],
    };
    const ch = { timed: 9, now: 9, tone: 1, piano: toneChannel(out) }[via];
    const note = via === 'tone' ? (accent ? 84 : 77) : via === 'piano' ? (accent ? 103 : 96) : CLICK_NOTES[sound][accent ? 0 : 1];
    try {
      const key = `${out.id}/${via}`;
      if (this.clicksReady !== key) {
        for (const m of setup[via]) out.send(m);
        this.clicksReady = key;
      }
      if (vel <= 0) return true;
      if (via === 'timed') {
        out.send([0x90 | ch, note, vel], atPerf);
        out.send([0x80 | ch, note, 0], atPerf + 60);
      } else {
        // For MIDI browsers that do not handle timestamps: sent at the moment it is due.
        const wait = Math.max(0, atPerf - performance.now());
        setTimeout(() => out.send([0x90 | ch, note, vel]), wait);
        setTimeout(() => out.send([0x80 | ch, note, 0]), wait + 60);
      }
      return true;
    } catch {
      return false; // unplugged in this moment
    }
  }

  /** Set the sound up again before the next click (the piano may have been switched off and on). */
  resetClicks() {
    this.clicksReady = '';
  }

  private sysexListeners = new Set<(bytes: Uint8Array, t: number) => void>();
  sysex = false;

  /**
   * Ask for SysEx (only when the piano-metronome test needs it). Without permission the plain MIDI
   * access stays as it is.
   */
  async enableSysex(): Promise<boolean> {
    if (this.sysex) return true;
    if (!('requestMIDIAccess' in navigator)) return false;
    try {
      const next = await navigator.requestMIDIAccess({ sysex: true });
      if (this.access) {
        this.access.onstatechange = null;
        for (const i of this.inputs()) i.onmidimessage = null;
      }
      this.useAccess(next);
      this.sysex = next.sysexEnabled !== false;
      this.status = 'ready';
      this.changed();
    } catch {
      this.sysex = false;
    }
    return this.sysex;
  }

  onSysex(fn: (bytes: Uint8Array, t: number) => void) {
    this.sysexListeners.add(fn);
    return () => void this.sysexListeners.delete(fn);
  }

  sendSysex(bytes: number[]) {
    this.piano()?.send(bytes);
  }

  private useAccess(a: MIDIAccess) {
    this.access = a;
    a.onstatechange = () => {
      this.bindInputs();
      this.changed();
    };
    this.bindInputs();
  }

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
      const access = await navigator.requestMIDIAccess({ sysex: false });
      this.status = 'ready';
      this.useAccess(access);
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
    if (d[0] === 0xf0) {
      const at = performance.now();
      for (const l of this.sysexListeners) l(d, at);
      return;
    }
    const cmd = d[0] & 0xf0;
    const t = this.timing.time(e.timeStamp, performance.now());
    if (cmd === 0x90 && d[2] > 0) this.emit({ type: 'on', midi: d[1], vel: d[2], t });
    else if (cmd === 0x80 || (cmd === 0x90 && d[2] === 0)) this.emit({ type: 'off', midi: d[1], vel: 0, t });
    else if (cmd === 0xb0 && d[1] === 64) for (const l of this.pedalListeners) l(d[2] >= 64, t);
  }

  /** Send a note to the selected output. Returns false when the browser synth should play it. */
  send(midi: number, vel: number, atPerf: number, durMs: number): boolean {
    const out = this.output();
    if (!out) return false;
    const ch = toneChannel(out);
    out.send([0x90 | ch, midi, vel], atPerf);
    out.send([0x80 | ch, midi, 0], atPerf + durMs);
    return true;
  }

  allNotesOff() {
    const out = this.output();
    if (!out) return;
    try {
      (out as MIDIOutput & { clear?: () => void }).clear?.();
    } catch {
      /* not supported everywhere */
    }
    out.send([0xb0 | toneChannel(out), 123, 0]);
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

  /** Inject a pedal change (tests). */
  injectPedal(down: boolean, t = performance.now()) {
    for (const l of this.pedalListeners) l(down, t);
  }

  /** Inject a note (on-screen keyboard taps). */
  inject(m: NoteMsg) {
    const now = performance.now();
    this.emit({ ...m, t: m.t && Math.abs(m.t - now) < 1000 ? m.t : now });
  }
}
