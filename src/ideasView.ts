// The Ideas tab: record MIDI to a metronome, see it as notation right away, keep a list, play back.
import type { Audio } from './audio';
import type { Midi, NoteMsg } from './midi';
import { renderScore, type Rendered } from './notation';
import { keyLabel } from './theory';
import { transcribe, toMidiFile, pedalledOffs, type Grid, type Idea, type RawNote, type PedalEvent, type Transcription } from './ideas';
import * as store from './storage';

export interface IdeasDeps {
  audio: Audio;
  midi: Midi;
  uid: () => string;
  latencyMs: () => number;
  metronomeVolume: () => number;
  volumeSlider: () => string;
  /** Prepare the piano's own metronome, when it is chosen. */
  ready: () => Promise<void>;
  /** Called before recording or playing, so the practice screen stops anything it is doing. */
  stopOthers: () => void;
}

const $ = <T extends HTMLElement = HTMLElement>(sel: string, root: ParentNode = document) => root.querySelector(sel) as T;
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

const GRID_NAMES: Record<Grid, string> = { auto: 'Auto', '8': 'Eighths', '16': 'Sixteenths', '8t': 'Triplets' };

interface Rec {
  t0: number; // ctx time of beat 0
  t0Perf: number;
  bpm: number;
  bpb: number;
  countIn: number; // beats
  held: Map<number, { on: number; vel: number }>; // perf ms
  notes: { midi: number; vel: number; on: number; off: number }[]; // perf ms
  pedal: { t: number; down: boolean }[]; // perf ms
  scheduledTo: number; // beats with clicks scheduled
  timer: number;
  raf: number;
  lastDraw: number;
  metronome: boolean;
  byPiano: boolean; // t0Perf comes from the piano's own metronome
}

export class IdeasView {
  private ideas: Idea[] = [];
  private selected: string | null = null;
  private rec: Rec | null = null;
  private play: { timers: number[]; raf: number; id: string } | null = null;
  private rendered: Rendered | null = null;
  private bpm = 90;
  private bpb = 4;
  private countIn = true;
  private metronome = true;
  private playAs: 'played' | 'quantized' = 'played';
  private el: HTMLElement;
  private starting = false;

  constructor(private d: IdeasDeps) {
    this.el = document.getElementById('view-ideas')!;
    d.midi.on((m) => this.onNote(m));
    d.midi.onPedal((down, t) => {
      if (this.rec) this.rec.pedal.push({ t, down });
    });
  }

  get busy() {
    return !!this.rec;
  }

  async load() {
    this.ideas = await store.loadIdeas(this.d.uid());
    if (!this.ideas.some((i) => i.id === this.selected)) this.selected = this.ideas[0]?.id ?? null;
  }

  private save() {
    void store.saveIdeas(this.ideas, this.d.uid());
  }

  /** Leaving the tab (or switching player): stop recording (keeping it) and playback. */
  leave() {
    if (this.rec) this.stopRecording();
    this.stopPlayback();
  }

  // ------------------------------------------------------------ screen

  render() {
    const idea = this.ideas.find((i) => i.id === this.selected) ?? null;
    const recording = !!this.rec;
    this.el.innerHTML = `
      <section class="panel ideas-rec">
        <div class="ideas-bar">
          <button class="primary-button rec-button${recording ? ' is-rec' : ''}" id="id-rec" type="button">${recording ? '■ Stop' : '● Record'}</button>
          <div class="ideas-opts"${recording ? ' inert' : ''}>
            <span class="tempo-box"><button class="tempo-step" id="id-slower" type="button" aria-label="Slower">−</button><b id="id-bpm">${this.bpm}</b><span class="muted">BPM</span><button class="tempo-step" id="id-faster" type="button" aria-label="Faster">+</button></span>
            <select id="id-meter" aria-label="Time signature">${[4, 3, 2].map((b) => `<option value="${b}"${b === this.bpb ? ' selected' : ''}>${b}/4</option>`).join('')}</select>
            <label class="check-inline"><input type="checkbox" id="id-click"${this.metronome ? ' checked' : ''}> Metronome</label>
            <label class="check-inline"><input type="checkbox" id="id-countin"${this.countIn ? ' checked' : ''}> Count-in bar</label>
          </div>
          ${this.d.volumeSlider()}
          <span class="ideas-status" id="id-status">${recording ? 'Recording…' : 'Play an idea to the metronome. It is written down as you play.'}</span>
        </div>
      </section>
      <div class="ideas-main">
        <section class="panel ideas-list">
          <h2>Ideas</h2>
          ${
            this.ideas.length
              ? `<ul>${this.ideas
                  .map((i) => {
                    const t = transcribe(i);
                    return `<li><button type="button" class="idea-item${i.id === this.selected ? ' selected' : ''}" data-idea="${i.id}">
                      <span class="name">${esc(i.name)}</span>
                      <span class="meta">${new Date(i.created).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })} · ${t.bars} bar${t.bars === 1 ? '' : 's'} · ${keyLabel(t.key)}</span>
                    </button></li>`;
                  })
                  .join('')}</ul>`
              : '<p class="empty">No ideas yet. Press Record and play.</p>'
          }
        </section>
        <section class="panel ideas-detail">
          ${
            recording
              ? `<div class="idea-head"><h2>New idea</h2></div><div class="idea-score" id="id-score"></div>`
              : idea
                ? `<div class="idea-head">
                    <input class="idea-name" id="id-name" value="${esc(idea.name)}" aria-label="Name">
                    <div class="idea-actions">
                      <button class="primary-button" id="id-play" type="button">${this.play?.id === idea.id ? '■ Stop' : '▶ Play'}</button>
                      <select id="id-playas" aria-label="Playback">${(['played', 'quantized'] as const).map((v) => `<option value="${v}"${v === this.playAs ? ' selected' : ''}>${v === 'played' ? 'As played' : 'As written'}</option>`).join('')}</select>
                      <label class="check-inline">Rhythm <select id="id-grid" aria-label="Quantize">${(Object.keys(GRID_NAMES) as Grid[]).map((g) => `<option value="${g}"${g === idea.grid ? ' selected' : ''}>${GRID_NAMES[g]}</option>`).join('')}</select></label>
                      <button class="quiet-button" id="id-midi" type="button">MIDI file</button>
                      <button class="quiet-button danger" id="id-del" type="button">Delete</button>
                    </div>
                  </div>
                  <p class="idea-meta" id="id-meta"></p>
                  <div class="idea-score" id="id-score"></div>`
                : '<p class="empty">Record an idea to see it here.</p>'
          }
        </section>
      </div>`;
    this.bind();
    if (recording) this.drawLive();
    else if (idea) this.drawIdea(idea);
  }

  private bind() {
    $('#id-rec', this.el).onclick = () => (this.rec ? this.stopRecording() : void this.startRecording());
    const setBpm = (v: number) => {
      this.bpm = Math.max(30, Math.min(240, v));
      $('#id-bpm', this.el).textContent = String(this.bpm);
    };
    $('#id-slower', this.el).onclick = () => setBpm(this.bpm - 5);
    $('#id-faster', this.el).onclick = () => setBpm(this.bpm + 5);
    $<HTMLSelectElement>('#id-meter', this.el).onchange = (e) => (this.bpb = Number((e.target as HTMLSelectElement).value));
    $<HTMLInputElement>('#id-click', this.el).onchange = (e) => (this.metronome = (e.target as HTMLInputElement).checked);
    $<HTMLInputElement>('#id-countin', this.el).onchange = (e) => (this.countIn = (e.target as HTMLInputElement).checked);
    for (const b of this.el.querySelectorAll<HTMLButtonElement>('[data-idea]'))
      b.onclick = () => {
        this.stopPlayback();
        this.selected = b.dataset.idea!;
        this.render();
      };
    const idea = this.ideas.find((i) => i.id === this.selected);
    if (!idea || this.rec) return;
    $<HTMLInputElement>('#id-name', this.el).onchange = (e) => {
      idea.name = (e.target as HTMLInputElement).value.trim() || idea.name;
      this.save();
      this.render();
    };
    $('#id-play', this.el).onclick = () => (this.play ? this.stopPlayback() : this.startPlayback(idea));
    $<HTMLSelectElement>('#id-playas', this.el).onchange = (e) => {
      this.playAs = (e.target as HTMLSelectElement).value as 'played' | 'quantized';
      if (this.play) this.stopPlayback();
    };
    $<HTMLSelectElement>('#id-grid', this.el).onchange = (e) => {
      idea.grid = (e.target as HTMLSelectElement).value as Grid;
      this.save();
      this.stopPlayback();
      this.render();
    };
    $('#id-midi', this.el).onclick = () => {
      const blob = new Blob([toMidiFile(idea).slice().buffer as ArrayBuffer], { type: 'audio/midi' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `${idea.name.replace(/[^\p{L}\p{N} ._-]/gu, '').trim() || 'idea'}.mid`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    };
    $('#id-del', this.el).onclick = () => {
      if (!confirmDelete(idea.name)) return;
      this.stopPlayback();
      this.ideas = this.ideas.filter((i) => i !== idea);
      this.selected = this.ideas[0]?.id ?? null;
      this.save();
      this.render();
    };
  }

  private drawScore(tr: Transcription) {
    const box = document.getElementById('id-score');
    if (!box) return;
    const w = Math.max(320, box.clientWidth - 8);
    // Score units are wider than CSS pixels at this size; lay out at a comfortable reading scale.
    const layout = Math.round(w / 1.05);
    try {
      this.rendered = renderScore(box, tr.ex, layout, { fingers: false });
      this.rendered.svg.style.width = '100%';
      this.rendered.svg.style.height = 'auto';
    } catch (err) {
      console.error(err);
      box.innerHTML = '<p class="empty">Could not draw this one.</p>';
      this.rendered = null;
    }
  }

  private drawIdea(idea: Idea) {
    const tr = transcribe(idea);
    const meta = document.getElementById('id-meta');
    if (meta) meta.textContent = `${keyLabel(tr.key)} · ${idea.beatsPerBar}/4 · ${idea.bpm} BPM · ${tr.bars} bar${tr.bars === 1 ? '' : 's'} · ${idea.notes.length} notes · recorded ${new Date(idea.created).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}`;
    this.drawScore(tr);
  }

  // ------------------------------------------------------------ recording

  private async startRecording() {
    this.d.stopOthers();
    this.stopPlayback();
    const audio = this.d.audio;
    const ctx = audio.ensure();
    if (ctx.state !== 'running') await ctx.resume().catch(() => undefined);
    if (this.starting) return;
    this.starting = true;
    try {
      await this.d.ready();
    } finally {
      this.starting = false;
    }
    if (this.rec || this.el.hidden) return;
    audio.volume = this.d.metronomeVolume();
    audio.resetClock();
    const beatSec = 60 / this.bpm;
    const countIn = this.countIn ? this.bpb : 0;
    const t0 = ctx.currentTime + 0.3 + countIn * beatSec;
    this.rec = {
      t0,
      t0Perf: audio.perfAt(t0),
      bpm: this.bpm,
      bpb: this.bpb,
      countIn,
      held: new Map(),
      notes: [],
      pedal: [],
      scheduledTo: -countIn,
      timer: 0,
      raf: 0,
      lastDraw: 0,
      metronome: this.metronome,
      byPiano: false,
    };
    const r = this.rec;
    // The piano's own metronome runs by itself until Stop (or to the end of the count-in).
    const to = this.metronome ? Infinity : 0;
    if (audio.volume > 0 && to > -countIn && audio.beatOut?.play(t0, beatSec, -countIn, to, this.bpb)) r.scheduledTo = Infinity;
    // The metronome is scheduled a second ahead, for as long as the recording runs.
    const tick = () => {
      if (this.rec !== r) return;
      const now = (ctx.currentTime - r.t0) / beatSec;
      const to = Math.ceil(now + 1.5);
      if (to > r.scheduledTo) {
        // The count-in always clicks (it tells you when to start); after it, only with the metronome on.
        for (let b = r.scheduledTo; b < to; b++) if (b < 0 || r.metronome) audio.click(r.t0 + b * beatSec, ((b % r.bpb) + r.bpb) % r.bpb === 0);
        r.scheduledTo = to;
      }
      audio.sampleClock();
      // The piano's own metronome sets the time once it has started.
      const byPiano = audio.pianoTimeOf(r.t0);
      if (byPiano !== null) {
        r.t0Perf = byPiano;
        r.byPiano = true;
      }
      const st = document.getElementById('id-status');
      if (st) {
        const beat = (performance.now() - r.t0Perf) / (60000 / r.bpm);
        st.textContent = beat < 0 ? `Count-in… ${Math.ceil(-beat)}` : `Recording · bar ${Math.floor(beat / r.bpb) + 1} · ${r.notes.length + r.held.size} notes`;
      }
      if (performance.now() - r.lastDraw > 800) {
        r.lastDraw = performance.now();
        this.drawLive();
      }
    };
    r.timer = window.setInterval(tick, 100);
    tick();
    this.render();
  }

  private onNote(m: NoteMsg) {
    const r = this.rec;
    if (!r) return;
    if (m.type === 'on') {
      const prev = r.held.get(m.midi);
      if (prev) r.notes.push({ midi: m.midi, vel: prev.vel, on: prev.on, off: m.t });
      r.held.set(m.midi, { on: m.t, vel: m.vel });
    } else {
      const h = r.held.get(m.midi);
      if (!h) return;
      r.held.delete(m.midi);
      r.notes.push({ midi: m.midi, vel: h.vel, on: h.on, off: m.t });
    }
  }

  /** The recording so far, in ms from beat 0 (held notes end now). */
  private snapshot(r: Rec, endPerf: number): { notes: RawNote[]; pedal: PedalEvent[] } {
    const t0 = r.t0Perf + this.d.latencyMs();
    const all = [...r.notes, ...[...r.held.entries()].map(([midi, h]) => ({ midi, vel: h.vel, on: h.on, off: endPerf }))];
    return {
      notes: all.map((n) => ({ midi: n.midi, vel: n.vel, on: Math.round(n.on - t0), off: Math.round(n.off - t0) })).sort((a, b) => a.on - b.on),
      pedal: r.pedal.map((p) => ({ t: Math.round(p.t - t0), down: p.down })),
    };
  }

  private drawLive() {
    const r = this.rec;
    if (!r) return;
    const { notes } = this.snapshot(r, performance.now());
    this.drawScore(transcribe({ notes: notes.filter((n) => n.off > n.on), bpm: r.bpm, beatsPerBar: r.bpb, grid: 'auto' }));
  }

  private stopRecording() {
    const r = this.rec;
    if (!r) return;
    clearInterval(r.timer);
    this.d.audio.stopAll();
    // A steadier clock bridge than at the start (sampled during the recording).
    const stable = this.d.audio.stablePerfAt(r.t0);
    if (!r.byPiano && Math.abs(stable - r.t0Perf) < 200) r.t0Perf = stable;
    const snap = this.snapshot(r, performance.now());
    this.rec = null;
    // Notes before the count-in ended (early pickups) are kept; nothing at all → nothing saved.
    const notes = snap.notes.filter((n) => n.off > n.on);
    if (!notes.length) {
      this.render();
      const st = document.getElementById('id-status');
      if (st) st.textContent = 'Nothing was played, nothing saved.';
      return;
    }
    const n = this.ideas.length + 1;
    const idea: Idea = {
      id: `${Date.now()}-${Math.floor(Math.random() * 1e6)}`,
      name: `Idea ${n}`,
      created: Date.now(),
      bpm: r.bpm,
      beatsPerBar: r.bpb,
      notes,
      pedal: snap.pedal,
      grid: 'auto',
    };
    this.ideas.unshift(idea);
    this.selected = idea.id;
    this.save();
    this.render();
    const st = document.getElementById('id-status');
    if (st) st.textContent = `Saved as “${idea.name}”. Rename it on the right.`;
  }

  // ------------------------------------------------------------ playback

  private startPlayback(idea: Idea) {
    this.d.stopOthers();
    this.stopPlayback();
    const audio = this.d.audio;
    const ctx = audio.ensure();
    audio.volume = this.d.metronomeVolume();
    const tr = transcribe(idea);
    const beatMs = 60000 / idea.bpm;
    // As played: the recorded times (from the first note), with the pedal. As written: the notation.
    type P = { midi: number; vel: number; on: number; off: number; els: number[] };
    let ps: P[];
    let pedal: PedalEvent[] = [];
    if (this.playAs === 'played') {
      const offs = pedalledOffs(idea.notes, idea.pedal);
      const start = Math.min(...idea.notes.map((n) => n.on));
      ps = idea.notes.map((n, i) => ({ midi: n.midi, vel: n.vel, on: n.on - start, off: offs[i] - start, els: tr.source.flatMap((s, k) => (s === i && !tr.ex.events[k].tied ? [k] : [])) }));
      pedal = idea.pedal.map((p) => ({ t: p.t - start, down: p.down }));
    } else {
      // Tied pieces sound as one note.
      ps = [];
      tr.ex.events.forEach((e, k) => {
        if (e.tied) {
          const last = [...ps].reverse().find((p) => p.midi === e.midi);
          if (last) last.off = (e.beat + e.dur) * beatMs * 0.97;
          return;
        }
        const src = idea.notes[tr.source[k]];
        ps.push({ midi: e.midi, vel: src?.vel ?? 70, on: e.beat * beatMs, off: (e.beat + e.dur) * beatMs * 0.97, els: [k] });
      });
    }
    const t0 = ctx.currentTime + 0.15;
    const t0Perf = audio.perfAt(t0);
    for (const p of ps) {
      const dur = Math.max(0.05, (p.off - p.on) / 1000);
      if (!this.d.midi.send(p.midi, p.vel, t0Perf + p.on, dur * 1000)) audio.note(p.midi, p.vel, t0 + p.on / 1000, dur);
    }
    for (const p of pedal) this.d.midi.sendCC(64, p.down ? 127 : 0, t0Perf + p.t);
    const timers: number[] = [];
    const els = this.rendered?.els;
    for (const p of ps) {
      for (const k of p.els) {
        const el = els?.get(k);
        if (!el) continue;
        timers.push(window.setTimeout(() => el.classList.add('pb-on'), Math.max(0, t0Perf + p.on - performance.now())));
        timers.push(window.setTimeout(() => el.classList.remove('pb-on'), Math.max(0, t0Perf + p.off - performance.now())));
      }
    }
    const end = Math.max(...ps.map((p) => p.off)) + 300;
    timers.push(window.setTimeout(() => this.stopPlayback(), Math.max(0, t0Perf + end - performance.now())));
    this.play = { timers, raf: 0, id: idea.id };
    const b = document.getElementById('id-play');
    if (b) b.textContent = '■ Stop';
  }

  stopPlayback() {
    if (!this.play) return;
    for (const t of this.play.timers) clearTimeout(t);
    this.play = null;
    this.d.audio.stopAll();
    this.d.midi.allNotesOff();
    this.d.midi.sendCC(64, 0, performance.now());
    for (const el of this.el.querySelectorAll('.pb-on')) el.classList.remove('pb-on');
    const b = document.getElementById('id-play');
    if (b) b.textContent = '▶ Play';
  }
}

function confirmDelete(name: string): boolean {
  try {
    return window.confirm(`Delete “${name}”?`);
  } catch {
    return true;
  }
}
