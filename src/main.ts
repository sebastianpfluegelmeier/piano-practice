import './style.css';
import { Midi, type NoteMsg } from './midi';
import { Audio } from './audio';
import { Keyboard } from './keyboard';
import { articles } from './wiki';
import { sparseFingering } from './fingermodel';
import { renderScore, scoreLayout, loadNotationFonts, type Rendered } from './notation';
import { guideHtml } from './guides';
import { FAMILIES, familyById, autoReps, withRepeats, buildExercise } from './engine';
import type { Family } from './families/common';
import { scoreRun, exerciseTolerance, MISTAKE_WEIGHT, type ScoreOutput } from './scoring';
import { noteRun, applyOutcome, ratingOf, emptySkill, type SkillState } from './skill';
import {
  type Library, type Item, type Step, available, emptyLibrary, ensureBlock, currentItem, exerciseOf, applyRun, skipItem, advance,
  planBlock, unlockedFamilies, nextUnlock, masteredCount, stageOf, stageMastered, CLEAN_NEEDED, REVIEW_DAYS,
  MAX_ATTEMPTS, MAX_ATTEMPTS_SHORT, SHORT_RUN_SECONDS, maybeGraduate, graduationLeft, phaseOf,
  ENTRY_NAMES, INITIAL_BY_ENTRY, GRADUATE_AFTER, rateDifficulty, type Entry, CHALLENGES, challengeOf, type Challenge,
} from './curriculum';
import * as store from './storage';
import { randomSeed, makeRng } from './rng';
import { keyId, mod } from './theory';
import { IdeasView } from './ideasView';
import { CARDS, activeCards, known, nextCard, answer as flashAnswer, roundScore, cardExercise, cardName, cardById, ROUND, DRILL_GAPS, type Card, type FlashState, type RoundAnswer } from './flashcards';
import { PianoMetronome, PianoBeat } from './pianometro';
import { hintLegend, type HintKind, type Strength } from './hints';
import { ScoreMarks } from './marks';
import { TimingPass, type TimingMark } from './drift';
import { endRinging, releaseKey } from './pedal';
import { isStruck, type Exercise, type PlayedNote, type RunRecord, type FamilyId } from './types';
import { beatTicks } from './ticks';
import { PIECES, sectionsOf } from './pieces';
import { syncOffset } from './sync';
import { LiveJudge, type LiveVerdict } from './live';
import { MicRecorder, findOnset, combine as combineCalib, attackLevel, fitLoudness, effectiveVelocity, loudnessAt, type LoudnessModel } from './miccalib';

// ---------------------------------------------------------------- helpers

const $ = <T extends HTMLElement = HTMLElement>(sel: string, root: ParentNode = document) => root.querySelector(sel) as T;
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
const fmtLevel = (r: number) => r.toFixed(1);
const now = () => performance.now();

// ---------------------------------------------------------------- state

let settings: store.Settings = store.DEFAULT_SETTINGS;
let users: store.Users;
const uid = () => users.current;
let skill: SkillState;
let lib: Library;
let item: Item | null = null;
let runs: RunRecord[] = [];
const midi = new Midi();
const audio = new Audio();
let ideas: IdeasView | null = null;
const pianoMetro = new PianoMetronome({ available: () => midi.sysex && !!midi.piano(), send: (b) => midi.sendSysex(b), listen: (fn) => midi.onSysex(fn) });
const pianoBeat = new PianoBeat(pianoMetro, () => audio.ensure().currentTime);
let kb: Keyboard;
const rng = makeRng(randomSeed());

interface Current {
  family: Family;
  params: unknown;
  ex: Exercise;
  rendered: Rendered | null;
}
let cur: Current | null = null;

type Mode = 'idle' | 'listen' | 'try' | 'countin' | 'run' | 'result' | 'flash';
let mode: Mode = 'idle';
let raf = 0;
let played: PlayedNote[] = [];
/** Sustain pedal, followed all the time (it may be down before a run starts). */
let pedalDown = false;
let t0Perf = 0;
let notesDuringRun = 0;
let lastResult: ScoreOutput | null = null;
let lastStep: Step | null = null;
let selectedFamily: FamilyId | null = null;
/** Note flashcards: the player's note set, and the round in progress. */
let flash: FlashState;
let fc: { card: Card; shownAt: number; answers: RoundAnswer[]; locked: boolean; intro: boolean; correcting: boolean; added: string[]; timer: number; all: RoundAnswer[] } | null = null;
const isFlash = () => cur?.family.id === 'flashcards';

// ---------------------------------------------------------------- views

let currentTab = 'practice';

/** Tab buttons: Training (mixed) and Exercises (one type) share the practice screen. */
function goTab(v: string) {
  if (currentTab === 'ideas' && v !== 'ideas') ideas?.leave();
  if (v === 'ideas') {
    stopAll();
    if (!ideas)
      ideas = new IdeasView({
        audio, midi, uid,
        latencyMs: runLat,
        volumeSlider: () => volumeSlider(true),
        ready: async () => void (runOnBeat = await readyMetronome()),
        metronomeVolume: () => settings.metronome,
        stopOthers: () => stopAll(),
      });
    showView('ideas');
    void ideas.load().then(() => ideas!.render());
    return;
  }
  if (v === 'practice' && lib.session.focus) toTraining();
  else if (v === 'exercises' && !lib.session.focus && lib.session.lastFocus && currentTab !== 'exercises') toExercise(lib.session.lastFocus);
  else if (v === 'exercises' && currentTab === 'exercises' && lib.session.focus) return showPicker();
  showView(v);
}

function showView(v: string) {
  if (v !== currentTab && currentTab === 'settings') audio.stopAll();
  if (v === 'practice' && lib.session.focus) v = 'exercises';
  currentTab = v;
  // The Exercises tab shows the practice screen once a type is chosen, else the list of types.
  const section = v === 'exercises' && lib.session.focus ? 'practice' : v;
  for (const b of document.querySelectorAll<HTMLButtonElement>('.activity-tab')) b.classList.toggle('active', b.dataset.view === v);
  for (const s of document.querySelectorAll<HTMLElement>('.view')) s.hidden = s.id !== `view-${section}`;
  if (section === 'exercises') renderExercises();
  if (v === 'progress') renderProgress();
  if (v === 'settings') renderSettings();
  if (v === 'guide') renderGuide();
  if (section === 'practice') syncFocus();
  if (v === 'practice' && mode !== 'run' && mode !== 'countin') {
    // Settings may have changed which families are available.
    const b = lib.session.block;
    if (b && !settings.enabled.includes(b.family)) {
      lib.session.block = null;
      loadCurrent();
    } else if (cur) drawScore();
  }
}

function applyKeyboardSetting() {
  document.documentElement.classList.toggle('no-kbd', !settings.keyboard);
}

function setTheme(t: store.Settings['theme']) {
  if (t === 'system') delete document.documentElement.dataset.theme;
  else document.documentElement.dataset.theme = t;
  try {
    localStorage.setItem('pp-theme', JSON.stringify(t));
  } catch {
    /* private mode */
  }
  const dark = t === 'dark' || (t === 'system' && matchMedia('(prefers-color-scheme: dark)').matches);
  $('#theme-color').setAttribute('content', dark ? '#101211' : '#f3f5f4');
}

function midiLabel() {
  const pill = $('#midi-pill');
  const label = $('#midi-label');
  pill.classList.remove('ok', 'warn');
  const name = midi.deviceName();
  if (midi.status === 'ready' && name) {
    pill.classList.add('ok');
    label.textContent = name;
  } else if (midi.status === 'ready') {
    pill.classList.add('warn');
    label.textContent = 'No MIDI device · plug in the piano';
  } else if (midi.status === 'unsupported') {
    pill.classList.add('warn');
    label.textContent = 'No Web MIDI here · use MIDIWeb Browser';
  } else if (midi.status === 'denied') {
    pill.classList.add('warn');
    label.textContent = 'MIDI access denied';
  } else label.textContent = 'Connecting MIDI…';
}

// ---------------------------------------------------------------- practice view

function practiceSkeleton() {
  $('#view-practice').innerHTML = `
    <section class="pv-status" aria-label="Progress">
      <div class="st-group">
        <button type="button" class="focus-back" id="focus-end" title="Back to the list of exercises" hidden>‹ All</button>
        <span class="st-fam"><strong id="fam-name"></strong><span id="fam-sep"> · </span><span id="fam-cat"></span></span>
        <span class="st-level" id="st-level">
          <span id="lvl-label"></span>
          <span class="progress-track" title="Your level (bar) and this exercise (mark)"><span class="progress-fill" id="lvl-bar"></span><span class="progress-mark" id="diff-mark"></span></span>
        </span>
        <span class="block-info"><span class="pips" id="block-dots"></span><span id="block-label"></span></span>
      </div>
      <div class="st-group st-run"><span id="item-label"></span><span class="pips" id="clean-dots"></span></div>
      <div class="st-sub"><span id="diff-label"></span><span id="runs-label"></span></div>
    </section>
    <div class="pv-head">
      <div class="pv-title">
        <p class="ex-kicker" id="ex-kicker"></p>
        <h2 id="ex-title"></h2>
        <p class="ex-sub" id="ex-sub"></p>
      </div>
      <div class="ex-meta" id="ex-meta"></div>
      ${volumeSlider(true)}
      <div class="ex-tempo">
        <button class="tempo-step" id="tempo-down" type="button" aria-label="Slower">−</button>
        <div class="tempo-box"><strong id="ex-bpm"></strong><span>BPM</span></div>
        <button class="tempo-step" id="tempo-up" type="button" aria-label="Faster">+</button>
      </div>
    </div>
    <div class="score-wrap" id="score-wrap">
      <div class="score" id="score"></div>
      <div class="cursor" id="cursor" hidden></div>
      <div class="count-in" id="count-in" hidden><span></span></div>
    </div>
    <div class="pv-strip">
      <p class="ex-instr" id="ex-instr"></p>
      <div class="results" id="results" hidden></div>
    </div>
    <div class="controls">
      <button class="quiet-button" id="btn-guide" type="button">How to play</button>
      <button class="quiet-button" id="btn-listen" type="button">Listen</button>
      <button class="quiet-button" id="btn-try" type="button">Try it</button>
      <p class="feedback" id="feedback" aria-live="polite"></p>
      <button class="quiet-button rate-btn" id="btn-easy" type="button" title="Too easy: raise my level for this type and give me a new one">Too easy</button>
      <button class="quiet-button rate-btn" id="btn-hard" type="button" title="Too hard: lower my level for this type and give me a new one">Too hard</button>
      <button class="quiet-button" id="btn-next" type="button">Skip</button>
      <button class="primary-button" id="btn-start" type="button">Start</button>
    </div>
    <div class="keyboard" id="keyboard" aria-label="Keyboard"></div>`;
  kb = new Keyboard($('#keyboard'));
  kb.onPress = (m, on) => midi.inject({ type: on ? 'on' : 'off', midi: m, vel: 80, t: now() });
  $('#btn-listen').onclick = () => (closeModal(), mode === 'listen' ? stopAll() : listen());
  $('#btn-try').onclick = () => (closeModal(), mode === 'try' ? stopAll('Stopped.') : startTry());
  $('#btn-start').onclick = () => (closeModal(), mainAction());
  $('#ex-instr').onclick = () => toggleGuide(true);
  $('#btn-next').onclick = () => {
    stopAll();
    if (item) skipItem(item);
    lastResult = null;
    advance(lib, skill, fams(), rng);
    void saveLib();
    loadCurrent('Skipped. It comes back tomorrow.');
  };
  const rate = (dir: 1 | -1) => {
    stopAll();
    if (!item || !cur) return;
    const name = cur.family.name;
    const { before, after } = rateDifficulty(lib, skill, item, dir);
    lastResult = null;
    void saveLib();
    void store.saveSkill(skill, uid());
    loadCurrent(`${dir > 0 ? 'Harder' : 'Easier'}: ${name} level ${fmtLevel(before)} → ${fmtLevel(after)}. Here is a new one.`);
  };
  $('#btn-easy').onclick = () => rate(1);
  $('#btn-hard').onclick = () => rate(-1);
  $('#btn-guide').onclick = () => toggleGuide();
  $('#focus-end').onclick = () => showPicker();
  $('#tempo-down').onclick = () => changeTempo(-1);
  $('#tempo-up').onclick = () => changeTempo(1);
}

// ---------------------------------------------------------------- guide (wiki)

let guideArticle = 'scale-fingering';

function renderGuide(id?: string) {
  if (id) guideArticle = id;
  const all = articles();
  const el = $('#view-guide');
  if (!el.querySelector('.wiki')) {
    el.innerHTML = `
      <div class="wiki">
        <nav class="wiki-nav" aria-label="Articles">
          <input class="wiki-search" id="wiki-search" type="search" placeholder="Search the guide" autocomplete="off">
          <div id="wiki-list"></div>
        </nav>
        <article class="wiki-article" id="wiki-article"></article>
      </div>`;
    ($('#wiki-search') as HTMLInputElement).oninput = () => renderGuide();
  }
  const q = ($('#wiki-search') as HTMLInputElement).value.trim().toLowerCase();
  const text = (html: string) => html.replace(/<[^>]+>/g, ' ').toLowerCase();
  const shown = all.filter((a) => !q || a.title.toLowerCase().includes(q) || text(a.html).includes(q));
  const groups = [...new Set(shown.map((a) => a.group))];
  $('#wiki-list').innerHTML = groups.length
    ? groups
        .map(
          (g) => `<p class="wiki-group">${esc(g)}</p>${shown
            .filter((a) => a.group === g)
            .map((a) => `<button class="wiki-link${a.id === guideArticle ? ' active' : ''}" type="button" data-article="${a.id}">${esc(a.title)}</button>`)
            .join('')}`,
        )
        .join('')
    : '<p class="empty">Nothing found.</p>';
  for (const b of el.querySelectorAll<HTMLButtonElement>('[data-article]')) b.onclick = () => renderGuide(b.dataset.article);
  const a = all.find((x) => x.id === guideArticle) ?? all[0];
  const art = $('#wiki-article');
  if (art.dataset.id !== a.id) {
    art.dataset.id = a.id;
    art.innerHTML = `<h2>${esc(a.title)}</h2><div class="guide-text wiki-body">${a.html}</div>`;
    art.scrollTop = 0;
  }
}

// ---------------------------------------------------------------- how-to-play guide

function guideSeen(): Set<string> {
  try {
    return new Set(JSON.parse(localStorage.getItem('pp-guide-seen') || '[]'));
  } catch {
    return new Set();
  }
}

// ---------------------------------------------------------------- pop-up (guide, run details)

let modalKind: 'guide' | 'results' | null = null;
let modalCleanup: (() => void) | null = null;

function openModal(kind: 'guide' | 'results', title: string, html: string) {
  closeModal();
  $('#modal-title').textContent = title;
  $('#modal-body').innerHTML = html;
  $('#modal-body').scrollTop = 0;
  $('#modal').hidden = false;
  modalKind = kind;
  $('#btn-guide')?.classList.toggle('is-on', kind === 'guide');
}

function closeModal() {
  if ($('#modal').hidden) return;
  $('#modal').hidden = true;
  $('#modal-body').innerHTML = '';
  modalCleanup?.();
  modalCleanup = null;
  modalKind = null;
  document.getElementById('btn-guide')?.classList.remove('is-on');
}

function toggleGuide(open?: boolean) {
  const show = open ?? modalKind !== 'guide';
  if (!show || !cur) return closeModal();
  const target = cur.family.id === 'scale' ? 'scale-fingering' : cur.family.id === 'arpeggio' ? 'arpeggio-fingering' : `family-${cur.family.id}`;
  openModal(
    'guide',
    `How to play: ${cur.family.name}`,
    `${guideHtml(cur.ex)}<p class="wiki-more"><button class="quiet-button" id="open-wiki" type="button">${cur.family.id === 'scale' ? 'Fingering for every scale in the Guide' : cur.family.id === 'arpeggio' ? 'Fingering for every arpeggio in the Guide' : 'More in the Guide'} →</button></p>`,
  );
  $('#open-wiki').onclick = () => {
    closeModal();
    showView('guide');
    renderGuide(target);
  };
  const seen = guideSeen();
  seen.add(cur.family.id);
  try {
    localStorage.setItem('pp-guide-seen', JSON.stringify([...seen]));
  } catch {
    /* ignore */
  }
}

/** The one big button: Start → Stop → Continue (straight into the next run). */
function mainAction() {
  if (isFlash()) {
    if (mode === 'flash') return finishFlash(true);
    if (mode === 'result' && lastStep) return continueFlow();
    return startFlash();
  }
  if (mode === 'run' || mode === 'countin') return stopChain() ? undefined : stopAll('Run stopped, nothing recorded.');
  if (mode === 'result' && lastStep) return continueFlow();
  void startRun();
}

function continueFlow() {
  const step = lastStep;
  const wasFlash = isFlash();
  lastStep = null;
  if (step?.done) advance(lib, skill, fams(), rng);
  const before = guideSeen();
  loadCurrent();
  if (step?.done && isFlash() && wasFlash) return startFlash();
  if (step?.done || !step) {
    // New exercise: show it first; Start begins the run.
    if (cur && !before.has(cur.family.id)) feedback(`New exercise type: ${cur.family.name}. Read “How to play”, then press Start.`);
    else feedback('Next exercise. Have a look, then press Start.');
    return;
  }
  // Same exercise again: straight into the next run.
  feedback(step.message);
  void startRun(1);
}

function feedback(text: string, kind: '' | 'success' | 'error' = '') {
  const f = $('#feedback');
  f.textContent = text;
  f.className = `feedback ${kind}`;
}

const fams = () => (lib.session.focus ? [lib.session.focus] : available(lib, settings.enabled, settings.unlockAll));

/** Exercises tab: practise only `f` (the Training tab's place is kept). */
function toExercise(f: FamilyId) {
  stopAll();
  if (!lib.session.focus) lib.session.trainingBlock = lib.session.block;
  const same = lib.session.lastFocus === f && lib.session.focusBlock && lib.session.focusBlock.family === f;
  lib.session.focus = f;
  lib.session.lastFocus = f;
  lib.session.block = same ? lib.session.focusBlock! : planBlock(lib, skill, [f], rng);
  lib.session.focusBlock = null;
  void saveLib();
  loadCurrent();
}

/** Training tab: back to the mixed rotation where it was left. */
function toTraining() {
  stopAll();
  if (lib.session.focus) lib.session.focusBlock = lib.session.block;
  lib.session.focus = undefined;
  const b = lib.session.trainingBlock;
  lib.session.block = b && settings.enabled.includes(b.family) ? b : null;
  lib.session.trainingBlock = null;
  void saveLib();
  loadCurrent();
}

/** Exercises tab: back to the list of types (the chosen one stays as the tab's place). */
function showPicker() {
  stopAll();
  if (lib.session.focus) lib.session.focusBlock = lib.session.block;
  lib.session.focus = undefined;
  lib.session.block = lib.session.trainingBlock ?? null;
  lib.session.trainingBlock = null;
  lib.session.lastFocus = undefined;
  void saveLib();
  loadCurrent();
  showView('exercises');
}

function syncFocus() {
  const f = lib.session.focus;
  $('#focus-end').hidden = !f;
  $('#view-practice').classList.toggle('in-focus', !!f);
  // On the practice screen, the highlighted tab says which mode it is in.
  if (!$('#view-practice').hidden) {
    currentTab = f ? 'exercises' : 'practice';
    for (const t of document.querySelectorAll<HTMLButtonElement>('.activity-tab')) t.classList.toggle('active', t.dataset.view === currentTab);
  }
}

function renderExercises() {
  const el = $('#view-exercises');
  const unlocked = unlockedFamilies(lib, settings.unlockAll);
  const cats = [...new Set(FAMILIES.map((f) => f.category))];
  el.innerHTML = `<section class="panel">
    <h2>Exercises</h2>
    <p class="lead">Pick one exercise type and practise only that, as long as you like. The <b>Training</b> tab keeps its own place: the mixed rotation the app plans for you.</p>
    ${cats
      .map(
        (c) => `<h3 class="ex-cat">${esc(c)}</h3><div class="fam-grid">${FAMILIES.filter((f) => f.category === c)
          .map((f) => {
            const r = ratingOf(skill, f.id);
            const locked = !unlocked.includes(f.id);
            return `<button class="fam${locked ? ' locked' : ''}" data-pick="${f.id}" type="button">
              <div class="cat">${locked ? 'not unlocked yet' : `level ${fmtLevel(r)}`}</div>
              <div class="name"><span>${esc(f.name)}</span></div>
              <div class="meta">${esc(f.blurb)}</div>
            </button>`;
          })
          .join('')}</div>`,
      )
      .join('')}
  </section>`;
  for (const b of el.querySelectorAll<HTMLButtonElement>('[data-pick]'))
    b.onclick = () => {
      toExercise(b.dataset.pick as FamilyId);
      showView('exercises');
    };
}

async function saveLib() {
  await store.saveLibrary(lib, uid());
}

/** Show the item of the current block slot (creating blocks/items as needed). */
function loadCurrent(msg?: string) {
  ensureBlock(lib, skill, fams(), rng);
  item = currentItem(lib, skill, rng, randomSeed());
  if (!item) return;
  cur = { family: familyById(item.family), params: item.params, ex: repeated(item), rendered: null };
  lastResult = null;
  showExercise();
  if (msg) feedback(msg);
  void saveLib();
}

/** Start a fresh block in one family (from Progress, or the test hook). */
function practiseFamily(f: FamilyId) {
  stopAll();
  if (item && item.status === 'learning' && item.attempts > 0) skipItem(item);
  lib.session.block = planBlock(lib, skill, [f], rng);
  loadCurrent();
}

function changeTempo(dir: number) {
  if (!cur || !item || mode === 'run' || mode === 'countin') return;
  const step = cur.ex.bpm < 80 ? 4 : 8;
  const f = cur.family;
  item.bpm = Math.min(f.tempo.max, Math.max(f.tempo.min, item.bpm + dir * step));
  cur.ex = repeated(item);
  lastResult = null;
  showExercise();
  void saveLib();
}

/** The item's exercise, repeated back to back (4× unless the pattern is long). */
function repeated(it: Item) {
  // Sight-reading never repeats: a new tune every time.
  const base = it.family === 'reading' ? exerciseOf({ ...it, params: { ...it.params, seed: randomSeed() } }) : exerciseOf(it);
  const max = familyById(it.family).maxReps ?? 4;
  return withRepeats(base, settings.reps === 'auto' ? autoReps(base, max) : Math.min(settings.reps, max));
}

/** Extra length a note gets from tied continuations in the following bars. */
function tiedLength(events: Exercise['events'], e: Exercise['events'][number]): number {
  let extra = 0;
  let end = e.beat + e.dur;
  for (;;) {
    const next = events.find((x) => x.tied && x.midi === e.midi && x.hand === e.hand && Math.abs(x.beat - end) < 1e-6);
    if (!next) return extra;
    extra += next.dur;
    end += next.dur;
  }
}

/** SVG element for an event (or chord slot) index; repeats map onto the one drawn pass. */
function elOf(i: number): Element | undefined {
  if (!cur?.rendered) return undefined;
  const ex = cur.ex;
  const n = ex.slots ? ex.baseSlots : ex.baseEvents;
  return cur.rendered.els.get(n ? i % n : i);
}

function updateLevelPanel() {
  if (!cur) return;
  const r = ratingOf(skill, cur.family.id);
  $('#fam-name').textContent = cur.family.name;
  $('#fam-cat').textContent = cur.family.category === cur.family.name ? '' : cur.family.category;
  $('#fam-sep').hidden = cur.family.category === cur.family.name;
  $('#lvl-label').textContent = `Level ${fmtLevel(r)}`;
  $('#lvl-bar').style.width = `${Math.min(100, (r / 10) * 100)}%`;
  $('#diff-mark').style.left = `${Math.min(99, Math.max(0, ((item?.difficulty ?? cur.ex.difficulty) / 10) * 100))}%`;
  const d = (item?.difficulty ?? cur.ex.difficulty) - r;
  $('#diff-label').textContent = `This exercise ${fmtLevel(item?.difficulty ?? cur.ex.difficulty)} at full tempo · ${d > 0.6 ? 'a stretch' : d > 0.1 ? 'slightly above you' : d > -0.4 ? 'at your level' : 'comfortable'}`;
  $('#runs-label').textContent = `${masteredCount(lib, cur.family.id)} mastered · ${skill.runs[cur.family.id] ?? 0} runs`;
  syncFocus();
  if (isFlash()) {
    const act = activeCards(flash);
    const k = act.filter((c) => known(flash.stats[c.id])).length;
    $('#lvl-label').textContent = `${act.length} of ${CARDS.length} notes`;
    $('#lvl-bar').style.width = `${(100 * act.length) / CARDS.length}%`;
    $('#diff-mark').style.left = `${Math.min(99, (100 * act.length) / CARDS.length)}%`;
    $('#diff-label').textContent = `${k} of ${act.length} known (${KNOWN_TEXT})`;
    $('#runs-label').textContent = ` · ${skill.runs.flashcards ?? 0} rounds`;
  }
  const b = lib.session.block;
  if (b && item) {
    $('#block-dots').innerHTML = b.slots.map((_, i) => `<i class="${i < b.index ? 'done' : i === b.index ? 'cur' : ''}"></i>`).join('');
    $('#block-label').textContent = `Exercise ${b.index + 1} of ${b.slots.length}`;
    $('#block-label').title = 'Exercises in this block';
    const kind = item.reviewing ? 'Review' : item.lapses && item.status === 'learning' ? 'Relearning' : 'New';
    const tempo = item.reviewing ? `full tempo ${item.targetBpm}` : item.bpm >= item.targetBpm ? `full tempo ${item.targetBpm}` : `tempo ${item.bpm} → ${item.targetBpm}`;
    const left = Math.max(0, settings.minutesPerItem * 60 - (item.timeSpent ?? 0));
    const timeLeft = item.reviewing ? '' : ` · ${Math.floor(left / 60)}:${String(Math.round(left % 60)).padStart(2, '0')} left`;
    const runSecs = (cur.ex.totalBeats * 60) / cur.ex.bpm;
    const cap = runSecs < SHORT_RUN_SECONDS ? MAX_ATTEMPTS_SHORT : MAX_ATTEMPTS;
    const runs = item.reviewing ? '' : ` · <b class="run-no">Run ${Math.min(cap, item.attempts + 1)}/${cap}</b>`;
    $('#item-label').innerHTML = `${esc(kind)} · ${esc(tempo)}${esc(timeLeft)}${runs} · clean`;
    const need = item.reviewing ? 1 : CLEAN_NEEDED;
    const have = item.reviewing ? 0 : item.streak;
    $('#clean-dots').innerHTML = Array.from({ length: need }, (_, i) => `<i class="${i < have ? 'done' : ''}"></i>`).join('');
    if (isFlash()) {
      const n = fc ? fc.all.length : 0;
      $('#item-label').innerHTML = `No metronome · <b class="run-no">${mode === 'flash' ? `Card ${n + 1}` : 'until you stop'}</b>`;
      $('#clean-dots').innerHTML = '';
    }
  }
}

function showExercise() {
  if (!cur) return;
  const { ex, family } = cur;
  $('#view-practice').classList.toggle('is-flash', family.id === 'flashcards');
  $('#ex-kicker').textContent = family.category === family.name ? family.name : `${family.category} · ${family.name}`;
  $('#ex-title').textContent = ex.title;
  $('#ex-sub').textContent = ex.subtitle;
  $('#ex-bpm').textContent = String(ex.bpm);
  $('#ex-instr').textContent = ex.instructions;
  const tags = [
    `${ex.timeSig ? `${ex.timeSig === 'C|' ? '2/2' : ex.timeSig}, counted in ${ex.beatsPerBar}` : ex.meter ? `${ex.meter.num}/8 (${ex.meter.groups.join('+')})` : `${ex.beatsPerBar}/4`} · ${(ex.baseBeats ?? ex.totalBeats) / ex.beatsPerBar} bar${(ex.baseBeats ?? ex.totalBeats) / ex.beatsPerBar === 1 ? '' : 's'}`,
    ex.dynamics === 'shape' ? `Dynamics: ${ex.dynamicsText ?? 'shaped'}` : 'Dynamics: even',
  ];
  if ((ex.reps ?? 1) > 1) tags.unshift(`${ex.reps}× in a row`);
  $('#ex-meta').innerHTML = tags.map((t) => `<span class="tag${t.startsWith('Dynamics') ? ' accent' : ''}">${esc(t)}</span>`).join('');
  ($('#tempo-down') as HTMLButtonElement).disabled = ex.bpm <= family.tempo.min;
  ($('#tempo-up') as HTMLButtonElement).disabled = ex.bpm >= family.tempo.max;
  $('#results').hidden = true;
  lastResult = null;
  mode = 'idle';
  syncButtons();
  updateLevelPanel();
  const firstTime = !guideSeen().has(family.id);
  if (firstTime) toggleGuide(true);
  else if (modalKind === 'guide') $('#modal-body').innerHTML = guideHtml(ex);
  else if (modalKind === 'results') closeModal();
  const ms = ex.slots ? [48, 84] : ex.events.map((e) => e.midi);
  kb.setRange(Math.min(...ms), Math.max(...ms));
  kb.setHints([]);
  feedback(
    item?.reviewing
      ? 'Review: one clean run at full tempo keeps it fresh.'
      : ex.slots
        ? 'Free voicing: you choose the notes.'
        : 'Listen or try it at your own pace first, then start with the metronome.',
  );
  if (isFlash()) {
    feedback(flash.fresh ? 'A new note joins the set this round.' : 'Press Start: a note appears, press its key. No metronome.');
    kb.setRange(Math.min(48, ...activeCards(flash).map((c) => c.midi)), Math.max(84, ...activeCards(flash).map((c) => c.midi)));
  }
  revealBar = isReading() ? -1 : null;
  if (isReading()) feedback('The tune appears bar by bar once you press Start: the first bar during the count-in, each next bar while you play the one before.');
  drawScore();
}

// ---------------------------------------------------------------- sight-reading reveal

/** Bars after this one are covered (sight-reading); null = everything visible. */
let revealBar: number | null = null;
const isReading = () => cur?.family.id === 'reading';

function setReveal(bar: number | null) {
  if (bar === revealBar) return;
  revealBar = bar;
  applyReveal();
}

/** Cover the note area of every bar after `revealBar` (clef, key and time signature stay visible). */
function applyReveal() {
  const wrap = $('#score-wrap');
  wrap.querySelectorAll('.reveal-mask').forEach((m) => m.remove());
  const r = cur?.rendered;
  if (!r || revealBar === null) return;
  const { scale, x: ox, y: oy } = scoreFrame(r);
  for (const b of r.bars) {
    if (b.bar <= revealBar) continue;
    const sys = r.systems[b.sys];
    const m = document.createElement('div');
    m.className = 'reveal-mask';
    m.style.left = `${b.x0 * scale + ox}px`;
    m.style.top = `${sys.top * scale + oy}px`;
    m.style.width = `${(b.x1 - b.x0) * scale}px`;
    m.style.height = `${sys.height * scale}px`;
    wrap.appendChild(m);
  }
}

/** Single-screen layout (tablet / desktop): the score is scaled to fit its box. */
const fitMQ = matchMedia('(min-width: 46rem) and (min-height: 33rem)');
/** Smallest scale before the score scrolls instead (1 = 10 px staff spaces). */
const MIN_FIT = 0.66;
const MAX_FIT = 1.05;

/** Layout width and display scale so the whole score fits the box, as large as possible. */
function fitScore(ex: Exercise, bw: number, bh: number): { layout: number; scale: number; tight: boolean } {
  type Fit = { layout: number; scale: number; tight: boolean; value: number };
  const at = (layout: number, tight: boolean): Fit => {
    const l = scoreLayout(ex, layout, tight, settings.fingers);
    const scale = Math.min(MAX_FIT, bw / layout, bh / l.height);
    // Long lines are hard to read: more than 4 bars on a line only when that is clearly bigger.
    return { layout, scale, tight, value: scale - (l.perLine > 4 && l.bars > 4 ? 0.08 : 0) };
  };
  const search = (tight: boolean) => {
    let best = at(bw, tight);
    for (const k of [1 / MAX_FIT, 0.88, 1.15, 1.25, 1.36, 1.5, 1.65, 1.8, 2]) {
      const c = at(Math.max(320, Math.round(bw * k)), tight);
      if (c.value > best.value + 0.02) best = c;
    }
    return best;
  };
  // Limited by height: lay the bars out wider so the score fills the width at the same note size
  // (keeping the lines it has).
  const fill = (b: Fit): Fit => {
    if (b.layout * b.scale >= bw - 2) return b;
    const c = at(Math.round(bw / b.scale), b.tight);
    return c.scale >= b.scale - 0.005 && c.value >= b.value - 0.005 && scoreLayout(ex, c.layout, b.tight, settings.fingers).height >= scoreLayout(ex, b.layout, b.tight, settings.fingers).height - 1 ? c : b;
  };
  const best = fill(search(false));
  if (best.scale >= MIN_FIT) return best;
  // Dense music: pack the notes closer rather than scroll.
  const packed = fill(search(true));
  if (packed.scale >= MIN_FIT) return packed;
  // Too tall even when small: keep a readable size and scroll system by system.
  return { layout: Math.round(bw / 0.85), scale: 0.85, tight: false };
}

/** The exercise as drawn: finger numbers only at position changes unless set to every note (cached). */
const shownCache = new WeakMap<Exercise, { mode: string; ex: Exercise }>();
function shownExercise(ex: Exercise): Exercise {
  const mode = settings.fingerMode ?? 'changes';
  if (mode === 'all' || ex.family === 'reading') return ex;
  const hit = shownCache.get(ex);
  if (hit && hit.mode === mode) return hit.ex;
  const shown = { ...ex, events: sparseFingering(ex.events, ex.family === 'piece') };
  shownCache.set(ex, { mode, ex: shown });
  return shown;
}

function drawScore() {
  if (!cur) return;
  if (isFlash()) return drawFlash();
  const el = $('#score');
  const wrap = $('#score-wrap');
  const bw = Math.max(320, Math.round((wrap.clientWidth || 900) - 8));
  const shown = shownExercise(cur.ex);
  const fit = fitMQ.matches && wrap.clientHeight > 160 ? fitScore(shown, bw, wrap.clientHeight - 8) : null;
  try {
    cur.rendered = renderScore(el, shown, fit ? fit.layout : bw, { fingers: settings.fingers, tight: fit?.tight });
    // The renderer leaves a pixel size inline; the viewBox decides the proportions instead.
    cur.rendered.svg.style.height = 'auto';
    cur.rendered.svg.style.width = fit ? `${Math.round(fit.layout * fit.scale)}px` : '';
  } catch (err) {
    console.error(err);
    el.innerHTML = `<p class="empty" style="padding:1rem">Could not draw this exercise: ${esc(String(err))}</p>`;
    cur.rendered = null;
  }
  wrap.scrollTop = 0;
  clearExtraMarks();
  marks.clearTiming();
  if (lastResult) paintResults(lastResult);
  applyReveal();
}

/** Where the drawn score sits inside the score box (scroll-independent) and its scale. */
function scoreFrame(r: Rendered) {
  const wrap = $('#score-wrap');
  const a = r.svg.getBoundingClientRect();
  const b = wrap.getBoundingClientRect();
  return { scale: a.width / r.svg.viewBox.baseVal.width, x: a.left - b.left + wrap.scrollLeft, y: a.top - b.top + wrap.scrollTop };
}

function syncButtons() {
  const listen = $('#btn-listen');
  const tryB = $('#btn-try');
  const start = $('#btn-start');
  listen.textContent = mode === 'listen' ? 'Stop' : 'Listen';
  tryB.textContent = mode === 'try' ? 'Stop trying' : 'Try it';
  tryB.classList.toggle('is-on', mode === 'try');
  start.textContent =
    mode === 'run' || mode === 'countin' || mode === 'flash' ? 'Stop' : mode === 'result' ? (lastStep?.done ? (isFlash() && lib.session.focus === 'flashcards' ? 'Next round' : 'Next exercise') : 'Continue') : 'Start';
  const busy = mode === 'run' || mode === 'countin' || mode === 'flash';
  (listen as HTMLButtonElement).disabled = busy;
  (tryB as HTMLButtonElement).disabled = busy;
  ($('#btn-next') as HTMLButtonElement).disabled = busy;
  ($('#btn-easy') as HTMLButtonElement).disabled = busy;
  ($('#btn-hard') as HTMLButtonElement).disabled = busy;
  ($('#tempo-down') as HTMLButtonElement).disabled = busy || !!(cur && cur.ex.bpm <= cur.family.tempo.min);
  ($('#tempo-up') as HTMLButtonElement).disabled = busy || !!(cur && cur.ex.bpm >= cur.family.tempo.max);
}

function clearMarks() {
  pass = null;
  marks.clearTiming();
  if (!cur?.rendered) return;
  for (const el of cur.rendered.els.values()) el.classList.remove('is-current', 'is-done', 'r-ok', 'r-off', 'r-missed');
}

// ---------------------------------------------------------------- timing diagnostics

/** How late the browser runs our code during a run (event-loop delay), in ms. */
const loopLag: number[] = [];
let lagTimer = 0;
function startLagMonitor() {
  clearInterval(lagTimer);
  loopLag.length = 0;
  let expect = now() + 10;
  lagTimer = window.setInterval(() => {
    const t = now();
    loopLag.push(Math.max(0, t - expect));
    if (loopLag.length > 2000) loopLag.shift();
    expect = t + 10;
  }, 10);
}
function stopLagMonitor() {
  clearInterval(lagTimer);
}
function pct(xs: number[], p: number): number | null {
  if (xs.length < 8) return null;
  const s = [...xs].sort((a, b) => a - b);
  return Math.round(s[Math.min(s.length - 1, Math.floor(s.length * p))]);
}

function stopAll(msg?: string) {
  if (mode === 'flash') endFlashRound();
  if (revealBar !== null && revealBar >= 0) setReveal(null);
  stopLagMonitor();
  cancelAnimationFrame(raf);
  audio.stopAll();
  midi.allNotesOff();
  $('#cursor').hidden = true;
  $('#count-in').hidden = true;
  if (mode !== 'result') clearMarks();
  kb.setHints([]);
  mode = lastResult ? 'result' : 'idle';
  syncButtons();
  if (msg) feedback(msg);
}

// ---------------------------------------------------------------- cursor

function placeCursor(beat: number) {
  const r = cur?.rendered;
  if (!r || !r.anchors.length) return;
  const base = cur!.ex.baseBeats ?? cur!.ex.totalBeats;
  if ((cur!.ex.reps ?? 1) > 1) beat = Math.min(beat, cur!.ex.totalBeats - 1e-6) % base;
  const { scale, x: ox, y: oy } = scoreFrame(r);
  let i = 0;
  while (i + 1 < r.anchors.length && r.anchors[i + 1].beat <= beat) i++;
  const a = r.anchors[i];
  const b = r.anchors[i + 1];
  let x = a.x;
  if (b && b.sys === a.sys && beat > a.beat) x = a.x + ((b.x - a.x) * Math.min(1, (beat - a.beat) / (b.beat - a.beat)));
  const sys = r.systems[a.sys];
  const c = $('#cursor');
  c.hidden = false;
  c.style.left = `${x * scale + ox}px`;
  c.style.top = `${sys.top * scale + oy}px`;
  c.style.height = `${sys.height * scale}px`;
  const wrap = $('#score-wrap');
  const top = sys.top * scale + oy;
  if (top < wrap.scrollTop || top + sys.height * scale > wrap.scrollTop + wrap.clientHeight) wrap.scrollTo({ top: Math.max(0, top - 8), behavior: 'smooth' });
}

// ---------------------------------------------------------------- listen

function listen() {
  if (!cur) return;
  stopAll();
  const ctx = audio.ensure();
  audio.volume = settings.metronome;
  const { ex } = cur;
  const beatSec = 60 / ex.bpm;
  const t0 = ctx.currentTime + 0.3;
  const p0 = audio.perfAt(t0);
  const play = (m: number, vel: number, beat: number, dur: number) => {
    const at = t0 + beat * beatSec;
    if (!midi.send(m, vel, audio.perfAt(at), dur * beatSec * 1000 * 0.95)) audio.note(m, vel, at, dur * beatSec);
  };
  const oneBeats = ex.baseBeats ?? ex.totalBeats;
  if (ex.slots) {
    for (const s of ex.slots.slice(0, ex.baseSlots || undefined)) {
      const root = 48 + mod(s.required[0] - 3, 12);
      play(root, 70, s.beat, s.dur);
      for (const pc of s.required) play(60 + pc, 70, s.beat, s.dur);
    }
  } else for (const e of ex.events.slice(0, ex.baseEvents || undefined).filter(isStruck).map((x) => ({ ...x, dur: x.dur + tiedLength(ex.events, x) })))
    play(e.midi, Math.round(72 * (e.level ?? 1) * (e.accent ? 1.15 : 1)), e.beat, e.art === 'staccato' ? e.dur * 0.45 : e.dur);
  setReveal(null);
  mode = 'listen';
  syncButtons();
  const listenEnd = soundEnd({ ...ex, totalBeats: oneBeats }, ex.events.slice(0, ex.baseEvents || undefined), ex.slots?.slice(0, ex.baseSlots || undefined));
  const tick = () => {
    const beat = (now() - p0) / (beatSec * 1000);
    if (beat > listenEnd + 0.5) return stopAll();
    if (beat >= 0) placeCursor(beat);
    raf = requestAnimationFrame(tick);
  };
  raf = requestAnimationFrame(tick);
}

// ---------------------------------------------------------------- try (wait mode)

interface WaitGroup {
  idx: number[];
  midis: Set<number>;
  pcs: Set<number> | null;
  beat: number;
}
let wait: { groups: WaitGroup[]; gi: number; got: Set<number>; errors: number } | null = null;

function startTry() {
  if (!cur) return;
  stopAll();
  lastResult = null;
  $('#results').hidden = true;
  const { ex } = cur;
  const groups: WaitGroup[] = [];
  if (ex.slots) ex.slots.slice(0, ex.baseSlots || undefined).forEach((s, i) => groups.push({ idx: [i], midis: new Set(), pcs: new Set(s.required), beat: s.beat }));
  else {
    const map = new Map<number, WaitGroup>();
    ex.events.slice(0, ex.baseEvents || undefined).forEach((e, i) => {
      if (!isStruck(e)) return;
      const k = Math.round(e.beat * 1000);
      const g = map.get(k) ?? { idx: [], midis: new Set<number>(), pcs: null, beat: e.beat };
      g.idx.push(i);
      g.midis.add(e.midi);
      map.set(k, g);
    });
    groups.push(...[...map.values()].sort((a, b) => a.beat - b.beat));
  }
  wait = { groups, gi: 0, got: new Set(), errors: 0 };
  setReveal(null);
  mode = 'try';
  syncButtons();
  feedback('Play at your own pace. The highlighted notes are next.');
  showWaitGroup();
}

function showWaitGroup() {
  if (!wait || !cur?.rendered) return;
  const g = wait.groups[wait.gi];
  for (const el of cur.rendered.els.values()) el.classList.remove('is-current');
  if (!g) return;
  for (const i of g.idx) elOf(i)?.classList.add('is-current');
  if (settings.hints) kb.setHints(g.pcs ? [...g.pcs].map((pc) => 60 + pc) : g.midis);
  placeCursor(g.beat);
}

function waitNote(m: number) {
  if (!wait || !cur) return;
  const g = wait.groups[wait.gi];
  if (!g) return;
  const ok = g.pcs ? cur.ex.slots![g.idx[0]].allowed.includes(mod(m, 12)) : g.midis.has(m);
  if (!ok) {
    wait.errors++;
    kb.flash(m, 'bad');
    return;
  }
  kb.flash(m, 'good');
  wait.got.add(g.pcs ? mod(m, 12) : m);
  const need = g.pcs ?? g.midis;
  if ([...need].every((x) => wait!.got.has(x))) {
    for (const i of g.idx) {
      const el = elOf(i);
      el?.classList.remove('is-current');
      el?.classList.add('is-done');
    }
    wait.gi++;
    wait.got = new Set();
    if (wait.gi >= wait.groups.length) {
      const errs = wait.errors;
      wait = null;
      mode = 'idle';
      syncButtons();
      kb.setHints([]);
      $('#cursor').hidden = true;
      feedback(errs === 0 ? 'Clean through. Now start with the metronome.' : `Through with ${errs} wrong note${errs === 1 ? '' : 's'}. Try again or start with the metronome.`, errs === 0 ? 'success' : '');
      return;
    }
    feedback(`${wait.gi} / ${wait.groups.length}${wait.errors ? ` · ${wait.errors} wrong` : ''}`);
    showWaitGroup();
  }
}

// ---------------------------------------------------------------- scored run

// ---------------------------------------------------------------- live feedback

const SHARP_NAMES = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B'];
const midiName = (m: number) => `${SHARP_NAMES[m % 12]}${Math.floor(m / 12) - 1}`;

const marks = new ScoreMarks(() => $('#score-wrap'), () => cur?.rendered, (r) => scoreFrame(r));

/** Timing of the pass being played (exercises are repeated: one bracket layer per pass). */
let pass: { rep: number; timing: TimingPass } | null = null;

/** Beat and hand of a verdict as printed: the score shows one pass. */
function addTiming(v: LiveVerdict): boolean {
  if (!cur || !live || v.index === undefined || v.errMs === undefined) return false;
  const base = (cur.ex.reps ?? 1) > 1 ? (cur.ex.baseBeats ?? cur.ex.totalBeats) : cur.ex.totalBeats;
  const rep = Math.floor(v.beat / base + 1e-6);
  if (pass && rep < pass.rep) return false; // a last late note of the pass before
  if (!pass || rep > pass.rep) pass = { rep, timing: new TimingPass(live.tol) };
  pass.timing.add(cur.ex.slots ? 'R' : cur.ex.events[v.index].hand, v.beat - rep * base, v.errMs);
  return true;
}

/** The same for a finished run: the average of its passes, so it shows what happened every time. */
function resultTiming(out: ScoreOutput): TimingMark[] {
  const ex = cur!.ex;
  const base = (ex.reps ?? 1) > 1 ? (ex.baseBeats ?? ex.totalBeats) : ex.totalBeats;
  const all = new TimingPass(exerciseTolerance(ex));
  for (const r of out.results) {
    if (r.errMs === null) continue;
    const src = ex.slots ? ex.slots[r.eventIndex] : ex.events[r.eventIndex];
    if (src) all.add(ex.slots ? 'R' : ex.events[r.eventIndex].hand, src.beat - Math.floor(src.beat / base + 1e-6) * base, r.errMs);
  }
  return all.marks();
}

/** Small marker in the score where a wrong or extra note was played (stays until the next run). */
function markExtra(kind: 'wrong' | 'extra', midi?: number) {
  const c = $('#cursor');
  if (c.hidden || !c.style.left) return;
  const wrap = $('#score-wrap');
  const x = parseFloat(c.style.left);
  const top = parseFloat(c.style.top || '0');
  // Several at about the same place stack downwards.
  const near = [...wrap.querySelectorAll<HTMLElement>('.extra-mark')].filter((m) => Math.abs(parseFloat(m.style.left) - x) < 22 && Math.abs(parseFloat(m.dataset.top ?? '0') - top) < 1).length;
  const m = document.createElement('div');
  m.className = 'extra-mark';
  m.textContent = `${kind === 'wrong' ? '×' : '+'}${midi !== undefined ? midiName(midi) : ''}`;
  m.dataset.top = String(top);
  m.style.left = `${x}px`;
  // At the bottom edge of the line, clear of the live bubbles (which sit at the top).
  const height = parseFloat(c.style.height || '0');
  m.style.top = `${top + Math.max(0, height - 18) - near * 18}px`;
  wrap.appendChild(m);
}

function clearExtraMarks() {
  document.querySelectorAll('#score-wrap .extra-mark').forEach((m) => m.remove());
}

function hideLive() {
  marks.hideHints();
}

/**
 * Colour the note in the score (green / orange / red, worst wins within one repetition) and show
 * a symbol over it for anything that is not right (see hints.ts). Timing is shown as a trend: a
 * bracket over notes that are early or late together, a marker only on seriously late ones (drift.ts).
 */
function showLive(vs: (LiveVerdict | null)[], hints = true) {
  const list = vs.filter((v): v is LiveVerdict => !!v);
  if (!list.length || !cur) return;
  const cls = { ok: 'r-ok', early: 'r-off', late: 'r-off', wrong: 'r-off', extra: 'r-off', missed: 'r-missed', short: 'r-off', long: 'r-off' } as const;
  // Wrong and extra notes have no note of their own in the score: mark where they happened.
  for (const v of list) if ((v.kind === 'wrong' || v.kind === 'extra') && v.index === undefined) markExtra(v.kind, v.midi);
  const rank = { 'r-ok': 0, 'r-off': 1, 'r-missed': 2 } as const;
  for (const v of list) {
    if (v.index === undefined) continue;
    const el = elOf(v.index);
    if (!el) continue;
    const c = v.dyn && v.kind === 'ok' ? 'r-off' : cls[v.kind];
    const n = cur.ex.slots ? cur.ex.baseSlots : cur.ex.baseEvents;
    const rp = n ? Math.floor(v.index / n) : 0;
    const prev = liveRank.get(el);
    if (prev && prev.rep === rp && prev.rank >= rank[c]) continue;
    liveRank.set(el, { rep: rp, rank: rank[c] });
    el.classList.remove('r-ok', 'r-off', 'r-missed');
    el.classList.add(c);
  }
  if (list.map(addTiming).some(Boolean)) marks.timing(pass!.timing.marks());
  if (!hints) return;
  // One symbol per kind of mistake: how strong, or how many notes at once.
  const found = new Map<HintKind, { n: Strength; beat: number }>();
  const add = (k: HintKind, n: number, beat: number) => {
    const have = found.get(k);
    if (!have || n > have.n) found.set(k, { n: Math.min(3, n) as Strength, beat });
  };
  for (const v of list) {
    if (v.kind === 'wrong' || v.kind === 'extra' || v.kind === 'missed') add(v.kind, list.filter((x) => x.kind === v.kind).length, v.beat);
    else if (v.kind === 'short' || v.kind === 'long') add(v.kind, v.strength ?? 1, v.beat);
    if (v.dyn) add(v.dyn, v.dynStrength ?? 1, v.beat);
  }
  const base = (cur.ex.reps ?? 1) > 1 ? (cur.ex.baseBeats ?? cur.ex.totalBeats) : cur.ex.totalBeats;
  for (const [k, h] of found) marks.hint(k, h.n, Math.max(0, h.beat) % base);
}

/** Up to this tempo (inclusive) the metronome also clicks the subdivisions. */
const SUB_CLICK_MAX = 75;
/** Eighth-note meters: below this (quarter) tempo the eighths inside each group tick softly. */
const METER_SUB_BPM = 72;


/** Beat where the last note (or chord slot) stops sounding: a trailing rest is not waited out. */
function soundEnd(ex: Exercise, events = ex.events, slots = ex.slots): number {
  let end = 0;
  for (const e of events) end = Math.max(end, e.beat + e.dur);
  for (const sl of slots ?? []) end = Math.max(end, sl.beat + sl.dur);
  return Math.min(ex.totalBeats, end || ex.totalBeats);
}

/** A run that has been played and is waiting for its final score (while the next one plays). */
interface PendingRun {
  ex: Exercise;
  t0Perf: number;
  endAt: number;
  played: PlayedNote[];
}

/** Auto-continue: a run scoring this much by its last bar flows straight into the next one. */
const AUTO_SCORE = 75;
/** At most this many runs in a row. */
const CHAIN_MAX = 3;

let pendingRun: PendingRun | null = null;
let chainScores: number[] = [];
let lastBg: { out: ScoreOutput; before: number; after: number; step: Step } | null = null;

/** The run uses the piano's own metronome (it cannot play eighth-note meters). */
let runOnBeat = false;
/** Latency for the clicks this run uses. */
function runLat(): number {
  if (settings.metronomeSound !== 'own' || runOnBeat) return settings.latencyMs;
  return settings.latencyBy[midi.piano() ? 'note' : 'browser'] ?? settings.latencyMs;
}

/** Get the piano's own metronome ready, when it is chosen. True when it will click. */
async function readyMetronome(): Promise<boolean> {
  if (settings.metronomeSound !== 'own' || settings.metronome <= 0) return false;
  if (!midi.sysex) await midi.enableSysex();
  pianoMetro.setVolume(settings.metronome);
  pianoBeat.mute(false);
  const ok = await pianoMetro.prepare();
  if (!pianoMetro.beatShiftKnown) pianoMetro.beatShift = settings.beatShift;
  return ok;
}

let starting = false;
async function startRun(countInBars = 1) {
  if (starting) return;
  starting = true;
  try {
    await beginRun(countInBars);
  } finally {
    starting = false;
  }
}

async function beginRun(countInBars: number) {
  closeModal();
  if (!cur) return;
  stopAll();
  clearMarks();
  lastResult = null;
  lastBg = null;
  pendingRun = null;
  chainScores = [];
  $('#results').hidden = true;
  if (isReading() && item) {
    // A fresh tune for every run, hidden except for the first bar.
    cur.ex = repeated(item);
    revealBar = 0;
    drawScore();
  }
  const ctx = await audio.ready();
  const mine = cur;
  const ready = await readyMetronome();
  if (cur !== mine || mode === 'flash' || $('#view-practice').hidden) return; // left meanwhile
  audio.volume = settings.metronome;
  const { ex } = cur;
  const countIn = ex.beatsPerBar * countInBars;
  const t0 = ctx.currentTime + 0.35 + countIn * (60 / ex.bpm);
  scheduleClicks(ex, t0, -countIn, Math.ceil(soundEnd(ex) - 1e-6));
  audio.resetClock();
  notesDuringRun = 0;
  feedback(settings.metronomeSound === 'own' && settings.metronome > 0 && !ready ? 'The piano\'s metronome does not answer: using another click for this run.' : '');
  $('#score-wrap').scrollTo({ top: 0 });
  runLoop(ex, t0, countIn, 1);
}

/** The soft in-between ticks of one beat (a run's last beat normally has none: it ends there). */
function scheduleSubTicks(ex: Exercise, t0: number, b: number) {
  if (ex.meter || ex.bpm > SUB_CLICK_MAX || b < 0 || audio.beatOut?.playing) return;
  const n = beatTicks(ex)(b);
  const beatSec = 60 / ex.bpm;
  for (let k = 1; k < n; k++) audio.click(t0 + (b + k / n) * beatSec, 'sub');
}

/** Click times of an eighth-note meter: each group start (bar start accented), eighths between when slow. */
function meterPulses(ex: Exercise, from: number, to: number): { beat: number; kind: 'accent' | 'beat' | 'sub' }[] {
  const m = ex.meter!;
  const bpb = ex.beatsPerBar;
  const out: { beat: number; kind: 'accent' | 'beat' | 'sub' }[] = [];
  const subs = ex.bpm < METER_SUB_BPM;
  for (let bar = Math.floor(from / bpb) - 1; bar * bpb < to; bar++) {
    let e = 0;
    m.groups.forEach((g, gi) => {
      for (let k = 0; k < g; k++) {
        const beat = bar * bpb + (e + k) / 2;
        if (beat < from - 1e-6 || beat >= to - 1e-6) continue;
        if (k === 0) out.push({ beat, kind: gi === 0 ? 'accent' : 'beat' });
        else if (subs) out.push({ beat, kind: 'sub' });
      }
      e += g;
    });
  }
  return out;
}

function scheduleClicks(ex: Exercise, t0: number, from: number, to: number) {
  if (ex.meter) {
    const beatSec = 60 / ex.bpm;
    for (const p of meterPulses(ex, from, to)) audio.click(t0 + p.beat * beatSec, p.kind);
    return;
  }
  // Up to 75 BPM soft ticks between the beats (eighths or triplets) shorten the wait.
  audio.clicks(t0, 60 / ex.bpm, from, to, ex.beatsPerBar, ex.bpm <= SUB_CLICK_MAX ? beatTicks(ex) : undefined);
}

/** The exercise cut at `beats` (for a provisional score of what has been played so far). */
function truncated(ex: Exercise, beats: number): Exercise {
  return {
    ...ex,
    events: ex.events.filter((e) => e.beat < beats - 1e-6),
    slots: ex.slots?.filter((sl) => sl.beat < beats - 1e-6),
    totalBeats: beats,
  };
}

let autoNextTimer = 0;
function showAutoNext(text: string | null, ms = 0, kind = '') {
  clearTimeout(autoNextTimer);
  if (text && ms) autoNextTimer = window.setTimeout(() => showAutoNext(null), ms);
  let el = document.getElementById('auto-next');
  if (!el) {
    el = document.createElement('div');
    el.id = 'auto-next';
    el.className = 'auto-next';
    $('#score-wrap').appendChild(el);
  }
  el.hidden = !text;
  el.className = `auto-next${kind ? ` an-${kind}` : ''}`;
  if (text) el.textContent = text;
}

/** The run turned out to start `d` ms later. */
function moveStart(d: number) {
  t0Perf += d;
  for (const p of played) {
    p.on -= d;
    if (p.off !== null) p.off -= d;
    if (p.soundOff !== undefined) p.soundOff -= d;
  }
}

/** Notes that all fit, but shifted as a whole, mean that the piano's metronome and the app came apart. */
function checkSync(minNotes?: number): boolean {
  if (!runOnBeat || !cur) return false;
  const d = syncOffset(cur.ex, played, minNotes);
  if (d === null) return false;
  pianoBeat.shift(d);
  moveStart(d);
  feedback(`The metronome was ${Math.abs(Math.round(d))} ms ${d > 0 ? 'later' : 'earlier'} than the app thought. Corrected, your notes count.`);
  // Judge what has been played so far again.
  hideLive();
  clearExtraMarks();
  clearMarks();
  liveRank.clear();
  if (!live) return true;
  live = new LiveJudge(cur.ex, pedalDown);
  for (const p of played) {
    showLive([live.onNote(p.midi, mapVel(p.vel), p.on)], false);
    if (p.off !== null) showLive([live.onNoteOff(p.midi, p.off)], false);
  }
  return true;
}

/**
 * Play one run whose beat 0 is at ctx time `t0` (after `countIn` beats of count-in, 0 for a run
 * that follows another without a break). `n` = position in the chain of runs.
 */
function runLoop(ex: Exercise, t0: number, countIn: number, n: number) {
  const beatMs = 60000 / ex.bpm;
  const endBeat = soundEnd(ex);
  runOnBeat = audio.beatOut !== null && pianoBeat.covers(t0);
  t0Perf = audio.pianoTimeOf(t0) ?? (n === 1 ? audio.perfAt(t0) : audio.stablePerfAt(t0));
  startLagMonitor();
  played = [];
  live = settings.liveFeedback ? new LiveJudge(ex, pedalDown) : null;
  liveRep = 0;
  liveRank.clear();
  clearExtraMarks();
  hideLive();
  marks.prepare();
  mode = countIn > 0 ? 'countin' : 'run';
  syncButtons();
  const ci = $('#count-in');
  const ciNum = ci.querySelector('span')!;
  // Safety net: whatever the clocks say, stop after the expected wall-clock duration.
  const wallStart = now();
  const lead = Math.max(0, t0Perf - wallStart);
  const wallEnd = wallStart + lead + endBeat * beatMs + Math.max(1500, 2 * beatMs) + 1000;
  if (n === 1 && Math.abs(t0Perf - (wallStart + 350 + countIn * beatMs)) > 1000) t0Perf = wallStart + 350 + countIn * beatMs;
  // Short grace after the last note: enough for a late last note and its release, no dead beat.
  const endAt = () => Math.min(wallEnd, t0Perf + endBeat * beatMs + 350 + 0.25 * beatMs);
  // Auto-continue is decided at the start of the last bar, from what has been played so far.
  const bpb = ex.beatsPerBar;
  const decideAt = ex.totalBeats > bpb ? ex.totalBeats - bpb : ex.totalBeats / 2;
  let decided = false;
  let next: { ex: Exercise; t0: number; t0Perf: number } | null = null;
  const firstBeat = Math.min(...ex.events.map((e) => e.beat), ...(ex.slots ?? []).map((sl) => sl.beat), ex.totalBeats);
  const tick = () => {
    const t = now();
    // The piano's own metronome sets the time once it has started.
    const byPiano = audio.pianoTimeOf(t0);
    if (byPiano !== null && byPiano !== t0Perf) moveStart(byPiano - t0Perf);
    const beat = (t - t0Perf) / beatMs;
    if (beat < 0) {
      ci.hidden = !(countIn > 0);
      // Sight-reading: keep the first bar readable during the count-in.
      ci.classList.toggle('ci-corner', isReading());
      if (ex.meter) {
        // Count the groups ("1 2 3" in 2+2+3), not quarter beats.
        const inBar = beat + countIn - Math.floor((beat + countIn) / ex.beatsPerBar) * ex.beatsPerBar;
        let e = 0;
        let gi = 0;
        ex.meter.groups.forEach((g, i) => {
          if (inBar * 2 >= e - 1e-6) gi = i;
          e += g;
        });
        ciNum.textContent = String(gi + 1);
      } else ciNum.textContent = String(Math.max(1, Math.floor(beat + countIn) + 1));
      audio.sampleClock();
    } else {
      audio.sampleClock();
      ci.hidden = true;
      if (mode === 'countin') {
        mode = 'run';
        // Refine the start time from the clock readings taken during the count-in.
        if (byPiano === null && audio.clockSamples() >= 5) {
          const d = audio.stablePerfAt(t0) - t0Perf;
          if (Math.abs(d) < 100) moveStart(d);
        }
      }
      placeCursor(Math.min(beat, ex.totalBeats));
      if (revealBar !== null) setReveal(Math.floor(Math.min(beat, ex.totalBeats - 1e-6) / ex.beatsPerBar) + 1);
      if (live) {
        // A new repetition starts with a clean score.
        const rep = ex.baseBeats ? Math.floor(Math.min(beat, ex.totalBeats - 1e-6) / ex.baseBeats) : 0;
        if (rep !== liveRep) {
          // Clear the previous repetition's colours, but not notes of this one that were played
          // a little early (before the cursor crossed the line).
          liveRep = rep;
          for (const [el, m] of liveRank) {
            if (m.rep < rep) {
              el.classList.remove('r-ok', 'r-off', 'r-missed');
              liveRank.delete(el);
            }
          }
        }
        showLive(live.sweep(t - t0Perf - runLat()));
      }
      // Chained run but nothing played since its start: the player stopped, so end the chain.
      if (n > 1 && !played.length && beat > firstBeat + 2 && !pendingRun) {
        stopChain(false);
        return;
      }
      if (!decided && beat >= decideAt) {
        decided = true;
        next = planNext(ex, t0, n);
      }
    }
    // The previous run of the chain gets its final score once its last note is over.
    if (pendingRun && t >= pendingRun.endAt) void finishPending();
    if (mode !== 'run' && mode !== 'countin') return; // stopped (e.g. mastered while chaining)
    if (next && t >= next.t0Perf - Math.min(150, 0.25 * beatMs)) {
      // Hand over: this run is scored in the background, the next one takes the notes from now on.
      pendingRun = { ex, t0Perf, endAt: endAt(), played };
      stopLagMonitor();
      const nx = next;
      next = null;
      cur!.ex = nx.ex;
      $('#ex-bpm').textContent = String(nx.ex.bpm);
      clearMarks();
      runLoop(nx.ex, nx.t0, 0, n + 1);
      return;
    }
    if (!next && t >= endAt()) return finishRun();
    raf = requestAnimationFrame(tick);
  };
  raf = requestAnimationFrame(tick);
}

/**
 * At the last bar: score what has been played so far. Good enough (and the exercise would not be
 * finished by this run anyway) → schedule the next run right after this one, at the tempo this
 * run would lead to. Returns the plan, or null.
 */
function planNext(ex: Exercise, t0: number, n: number): { ex: Exercise; t0: number; t0Perf: number } | null {
  if (!settings.autoContinue || n >= CHAIN_MAX || !cur || !item || !played.length || isReading()) return null;
  const beatMs = 60000 / ex.bpm;
  const cutBeat = ex.totalBeats > ex.beatsPerBar ? ex.totalBeats - ex.beatsPerBar : ex.totalBeats / 2;
  const nowRel = now() - t0Perf - runLat();
  const so = played
    .filter((p) => p.on < cutBeat * beatMs - 20)
    .map((p) => ({ ...p, vel: mapVel(p.vel), off: p.off ?? nowRel }));
  const prov = scoreRun(truncated(ex, cutBeat), so, settings.passThreshold);
  if (prov.scores.overall < AUTO_SCORE) return null;
  // What would this run lead to? (On a copy: the real outcome is applied when it is scored.)
  const sim: Item = JSON.parse(JSON.stringify(item));
  const step = applyRun(sim, ex, prov.scores, settings.passThreshold, settings.minutesPerItem * 60);
  if (step.done) return null;
  const nextEx = repeated(sim);
  const t0n = t0 + (ex.totalBeats * 60) / ex.bpm;
  // Fill the rest of this run (the in-between ticks of its last beat, a trailing rest) and the
  // whole next run with clicks.
  const sEnd = Math.ceil(soundEnd(ex) - 1e-6);
  scheduleSubTicks(ex, t0, sEnd - 1);
  if (sEnd < ex.totalBeats) {
    scheduleClicks(ex, t0, sEnd, ex.totalBeats);
    scheduleSubTicks(ex, t0, ex.totalBeats - 1);
  }
  scheduleClicks(nextEx, t0n, 0, Math.ceil(soundEnd(nextEx) - 1e-6));
  showAutoNext(`↻ Continuing · run ${n + 1} of ${CHAIN_MAX}${nextEx.bpm !== ex.bpm ? ` · ${nextEx.bpm} BPM` : ''}`);
  return { ex: nextEx, t0: t0n, t0Perf: audio.pianoTimeOf(t0n) ?? audio.stablePerfAt(t0n) };
}

/** Close open notes, score, update levels and the curriculum, save. */
function scoreAndRecord(ex: Exercise, notes: PlayedNote[], openUntil: number) {
  const family = cur!.family;
  for (const p of notes) if (p.off === null) p.off = openUntil;
  // With a loudness calibration, dynamics are judged on how loud notes sound, not on raw velocity.
  const out = scoreRun(ex, notes.map((p) => ({ ...p, vel: mapVel(p.vel) })), settings.passThreshold);
  noteRun(skill, family.id, keyId(ex.key), out.scores);
  const it = item!;
  const wasReview = !!it.reviewing;
  const unlockedBefore = unlockedFamilies(lib, settings.unlockAll).length;
  const step = applyRun(it, ex, out.scores, settings.passThreshold, settings.minutesPerItem * 60);
  let before = ratingOf(skill, family.id);
  let after = before;
  if (step.ratingOutcome !== null) {
    const gain = CHALLENGES[challengeOf(lib)].gain;
    ({ before, after } = applyOutcome(skill, family.id, it.difficulty, step.ratingOutcome, (wasReview ? 0.3 : 0.6) * gain));
  }
  const unlockedNow = unlockedFamilies(lib, settings.unlockAll);
  if (maybeGraduate(lib, skill)) {
    step.message += ` That was your ${GRADUATE_AFTER}th mastered beginner exercise: you move on to the intermediate exercises (eighth notes, more keys, more exercise types).`;
    renderUserCtl();
  } else if (unlockedNow.length > unlockedBefore) {
    step.message += ` New exercise type unlocked: ${familyById(unlockedNow[unlockedNow.length - 1]).name}.`;
  }
  const rec: RunRecord = {
    id: `${Date.now()}-${Math.floor(Math.random() * 1e6)}`,
    ts: Date.now(),
    family: family.id,
    title: ex.title,
    subtitle: ex.subtitle,
    keyId: keyId(ex.key),
    bpm: ex.bpm,
    seed: ex.seed,
    params: ex.params,
    difficulty: Math.round((it.basic ? it.difficulty : ex.difficulty) * 100) / 100,
    ratingBefore: before,
    ratingAfter: after,
    scores: out.scores,
    itemId: it.id,
    outcome: step.outcome,
    review: wasReview,
    user: uid(),
  };
  runs.push(rec);
  chainScores.push(out.scores.overall);
  void store.addRun(rec).then(() => store.saveSkill(skill, uid())).then(saveLib);
  updateLevelPanel();
  return { out, step, before, after };
}

/** Final score of the previous run of a chain, while the next one is playing. */
async function finishPending() {
  const r = pendingRun;
  pendingRun = null;
  if (!r || !cur) return;
  if (!r.played.length) return;
  const res = scoreAndRecord(r.ex, r.played, r.endAt - r.t0Perf - runLat());
  lastBg = res;
  if (res.step.done) {
    // Finished by this run after all (e.g. mastered, or its time is up): stop the next one.
    cancelAnimationFrame(raf);
    stopLagMonitor();
    audio.stopAll();
    live = null;
    hideLive();
    showAutoNext(null);
    $('#cursor').hidden = true;
    cur.ex = r.ex;
    $('#ex-bpm').textContent = String(r.ex.bpm);
    endChain(res);
    return;
  }
  // Keep the exercise's tempo in step with what is being played now.
  if (item && !item.reviewing) item.bpm = cur.ex.bpm;
  feedback(`Run ${chainScores.length}: ${res.out.scores.overall}. ${res.step.message}`);
  // The score of the run just played, big enough to see while playing on.
  const short: Partial<Record<Step['outcome'], string>> = {
    clean: `clean ${item?.streak ?? 1}/${CLEAN_NEEDED}`, faster: 'tempo up', stay: 'same tempo', hold: 'one more', slower: 'slower', lapsed: 'relearn',
  };
  const sc = res.out.scores.overall;
  showAutoNext(`Run ${chainScores.length}: ${sc}${short[res.step.outcome] ? ` · ${short[res.step.outcome]}` : ''}`, 3000, sc >= 90 ? 'good' : 'ok');
}

function endChain(res: { out: ScoreOutput; before: number; after: number; step: Step }) {
  setReveal(null);
  lastResult = res.out;
  lastStep = res.step;
  mode = 'result';
  syncButtons();
  showResults(res.out, res.before, res.after, res.step);
}

async function finishRun() {
  stopLagMonitor();
  live = null;
  hideLive();
  showAutoNext(null);
  if (!cur) return;
  cancelAnimationFrame(raf);
  $('#cursor').hidden = true;
  $('#count-in').hidden = true;
  if (pendingRun) await finishPending();
  if (mode === 'result') return;
  const t = now();
  const { ex } = cur;
  if (!played.length) {
    if (lastBg) return endChain(lastBg);
    setReveal(null);
    mode = 'idle';
    syncButtons();
    feedback(
      notesDuringRun
        ? `${notesDuringRun} notes arrived but could not be timed. Please tell the developer which browser this is.`
        : 'No notes arrived. Check the MIDI connection (top right) and try again.',
      'error',
    );
    return;
  }
  checkSync(4);
  endChain(scoreAndRecord(ex, played, t - t0Perf - runLat()));
}

/** Stop pressed during a chain: runs already played are kept, the one in progress is dropped. */
function stopChain(byUser = true): boolean {
  if (!pendingRun && !lastBg) return false;
  cancelAnimationFrame(raf);
  stopLagMonitor();
  audio.stopAll();
  live = null;
  hideLive();
  showAutoNext(null);
  $('#cursor').hidden = true;
  if (pendingRun) {
    const r = pendingRun;
    pendingRun = null;
    cur!.ex = r.ex;
    endChain(scoreAndRecord(r.ex, r.played, r.endAt - r.t0Perf - runLat()));
  } else endChain(lastBg!);
  if (byUser) feedback('Stopped. The runs before this one were kept.');
  return true;
}

function paintResults(out: ScoreOutput) {
  if (!cur?.rendered) return;
  clearMarks();
  const rank = { ok: 0, off: 1, missed: 2 } as const;
  const worst = new Map<Element, keyof typeof rank>();
  for (const r of out.results) {
    const el = elOf(r.eventIndex);
    if (!el) continue;
    const prev = worst.get(el);
    if (!prev || rank[r.status] > rank[prev]) worst.set(el, r.status);
  }
  for (const [el, st] of worst) el.classList.add(`r-${st}`);
  marks.timing(resultTiming(out));
}

function showResults(out: ScoreOutput, before: number, after: number, step: Step) {
  paintResults(out);
  const s = out.scores;
  const sub = (label: string, v: number | null) =>
    v === null ? '' : `<div class="subscore"><span class="lbl">${label}</span><span class="bar"><i style="width:${v}%"></i></span><span class="val">${v}</span></div>`;
  const notes: string[] = [];
  if (s.meanAbsMs !== null) {
    const t = s.tendencyMs ?? 0;
    const tend = Math.abs(t) < 8 ? 'centred on the beat' : t < 0 ? `rushing by ${-t} ms` : `dragging by ${t} ms`;
    const pct = cur ? (100 * s.meanAbsMs) / (60000 / cur.ex.bpm) : null;
    notes.push(`<li>Timing: <b>±${s.meanAbsMs} ms</b> average${pct !== null ? ` (${pct < 1 ? pct.toFixed(1) : Math.round(pct)} % of a beat)` : ''}, ${tend}</li>`);
  }
  if (s.syncMs !== null) notes.push(`<li>Hands together: <b>${s.syncMs} ms</b> apart on shared beats</li>`);
  if (s.velocityCv !== null) notes.push(`<li>Velocity spread: <b>${Math.round(s.velocityCv * 100)} %</b>${cur?.ex.dynamics === 'shape' ? ' within each dynamic level' : ''}</li>`);
  if (chainScores.length > 1) {
    const avg = Math.round(chainScores.reduce((a, b) => a + b, 0) / chainScores.length);
    notes.unshift(`<li>${chainScores.length} runs in a row: <b>${chainScores.join(' · ')}</b>, average <b>${avg}</b>. This is the last one.</li>`);
  }
  const units = s.matched + s.missed;
  const perMistake = units ? Math.min(100, Math.round((MISTAKE_WEIGHT * 100) / units)) : 0;
  notes.unshift(
    s.missed + s.extra === 0
      ? `<li>No wrong, extra or missed notes (${s.matched} played).</li>`
      : `<li>Mistakes: <b>${s.missed}</b> missed · <b>${s.extra}</b> wrong or extra, out of ${units}. Each one costs about ${perMistake} % of the score.</li>`,
  );
  const delta = after - before;
  const passed = s.passed;
  const good = ['mastered', 'clean', 'faster', 'reviewed', 'stay'].includes(step.outcome);
  const verdict: Record<Step['outcome'], string> = {
    mastered: 'Mastered', clean: `Clean ${item?.streak ?? 1}/${CLEAN_NEEDED}`, faster: 'Tempo up', stay: 'Same tempo', hold: 'One more', slower: 'Slower', parked: 'Tomorrow', reviewed: 'Review passed', lapsed: 'Relearn',
  };
  const verdictCls = good || passed ? 'pass' : 'fail';
  const levelText = step.ratingOutcome === null ? `Level ${fmtLevel(after)}` : `Level ${fmtLevel(before)} → <b>${fmtLevel(after)}</b> (${delta >= 0 ? '+' : ''}${delta.toFixed(2)})`;
  const mini = (label: string, v: number | null) =>
    v === null ? '' : `<div class="rs-sub"><span class="lbl">${label}</span><span class="val">${v}</span><span class="bar"><i style="width:${v}%"></i></span></div>`;
  const mistakes = s.missed + s.extra;
  const el = $('#results');
  el.hidden = false;
  el.innerHTML = `
    <div class="rs-num">${s.overall}</div>
    <div class="rs-verdict"><span class="verdict ${verdictCls}">${verdict[step.outcome]}</span><span class="rs-level">${levelText}</span></div>
    <div class="rs-subs">${mini('Accuracy', s.notes)}${mini('Timing', s.timing)}${mini('Dynamics', s.dynamics)}${mini('Articulation', s.articulation)}</div>
    <div class="rs-mistakes"><b>${mistakes === 0 ? 'No mistakes' : `${mistakes} mistake${mistakes === 1 ? '' : 's'}`}</b><span>${mistakes === 0 ? `${s.matched} notes` : `${s.missed} missed · ${s.extra} wrong/extra`}</span></div>
    <button class="quiet-button rs-more" id="btn-details" type="button">Details</button>`;
  const details = `
    <div class="res-detail">
      <div class="result-big">
        <div class="num">${s.overall}</div>
        <div class="verdict ${verdictCls}">${verdict[step.outcome]}</div>
        <div class="delta">${levelText}</div>
      </div>
      <div>
        <div class="subscores">
          ${sub('Accuracy', s.notes)}${sub('Timing', s.timing)}${sub('Dynamics', s.dynamics)}${sub('Articulation', s.articulation)}
        </div>
        <ul class="result-notes">${notes.join('')}</ul>
      </div>
      <div class="chart">
        <h3>Timing per note (early ↑ / late ↓) and velocity</h3>
        <div class="chart-fig" id="chart-fig"><svg></svg></div>
        <div class="legend"><span><i style="background:var(--accent)"></i>Right hand</span><span><i style="background:var(--left)"></i>Left hand</span><span><i style="background:var(--danger)"></i>Missed</span><span><i style="background:var(--muted);border-radius:1px;height:2px"></i>Velocity</span></div>
      </div>
      <p class="step-msg">${esc(step.message)} ${step.done ? '“Next exercise” shows the next one; Start begins it.' : 'Continue starts the next run.'}</p>
    </div>`;
  $('#btn-details').onclick = () => {
    openModal('results', `Run details: ${cur?.ex.title ?? ''}`, details);
    const fig = $('#chart-fig');
    const draw = () => drawChart(fig.querySelector('svg')!, out, fig.clientWidth, fig.clientHeight);
    const ro = new ResizeObserver(draw);
    ro.observe(fig);
    modalCleanup = () => ro.disconnect();
  };
  feedback(step.message, good ? 'success' : step.outcome === 'slower' || step.outcome === 'lapsed' ? 'error' : '');
}

function drawChart(svg: SVGSVGElement, out: ScoreOutput, W: number, H: number) {
  if (!W || !H) return;
  const pts = out.points;
  const n = pts.length;
  const padX = 10;
  const mid = H * 0.42;
  const span = H * 0.34;
  const lim = 150;
  const x = (i: number) => padX + ((W - padX - 10) * (i + 0.5)) / Math.max(1, n);
  const y = (ms: number) => mid + (Math.max(-lim, Math.min(lim, ms)) / lim) * span;
  const vy = (v: number) => H - 8 - (v / 127) * (H * 0.3);
  const parts: string[] = [];
  parts.push(`<line x1="${padX}" x2="${W - 8}" y1="${mid}" y2="${mid}" stroke="var(--line-strong)" stroke-width="1"/>`);
  if (W > 520) {
    for (const ms of [-100, 100]) {
      parts.push(`<line x1="${padX}" x2="${W - 8}" y1="${y(ms)}" y2="${y(ms)}" stroke="var(--line)" stroke-dasharray="3 4"/>`);
      parts.push(`<text x="${W - 12}" y="${y(ms) - 4}" font-size="11" text-anchor="end" fill="var(--muted)">100 ms ${ms < 0 ? 'early' : 'late'}</text>`);
    }
  }
  const vpts = pts.map((p, i) => (p.vel !== null ? `${x(i)},${vy(p.vel)}` : null)).filter(Boolean);
  if (vpts.length > 1) parts.push(`<polyline points="${vpts.join(' ')}" fill="none" stroke="var(--muted)" stroke-width="1.2" opacity="0.6"/>`);
  const r = Math.max(1.6, Math.min(3.5, (W / Math.max(1, n)) * 0.35));
  pts.forEach((p, i) => {
    if (p.errMs === null) {
      parts.push(`<rect x="${x(i) - 1}" y="${mid - 6}" width="2" height="12" fill="var(--danger)"/>`);
      return;
    }
    // Early (negative) notes plot upward.
    parts.push(`<circle cx="${x(i)}" cy="${y(p.errMs)}" r="${r}" fill="${p.hand === 'R' ? 'var(--accent)' : 'var(--left)'}"/>`);
  });
  svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
  svg.innerHTML = parts.join('');
}

// ---------------------------------------------------------------- note flashcards

const KNOWN_TEXT = '3 right in a row, each within 3 s';

function drawFlash() {
  if (!cur) return;
  const el = $('#score');
  const wrap = $('#score-wrap');
  if (!fc) {
    const act = activeCards(flash);
    const k = act.filter((c) => known(flash.stats[c.id])).length;
    const fresh = flash.fresh ? cardById(flash.fresh) : null;
    const weak = act
      .filter((c) => flash.stats[c.id]?.history.length && !known(flash.stats[c.id]))
      .map((c) => `${cardName(c)} (${c.clef})`);
    el.innerHTML = `<div class="flash-intro">
      <p class="fi-big">${act.length} notes in your set · ${k} known</p>
      <p>${fresh ? `New this round: <b>${esc(cardName(fresh))}</b> in the ${fresh.clef} clef.` : k === act.length ? 'All known: the next round adds a new note as soon as you answer one.' : `A new note joins when all of them are known (${KNOWN_TEXT}).`}</p>
      ${weak.length ? `<p class="fi-weak">Still to learn: ${esc(weak.slice(0, 12).join(', '))}${weak.length > 12 ? ' …' : ''}</p>` : ''}
    </div>`;
    cur.rendered = null;
    return;
  }
  try {
    cur.rendered = renderScore(el, cardExercise(fc.card), 170, { fingers: false });
    const h = Math.max(200, Math.min(wrap.clientHeight - 16, 480));
    cur.rendered.svg.style.height = `${h}px`;
    cur.rendered.svg.style.width = 'auto';
  } catch (err) {
    console.error(err);
    el.textContent = cardName(fc.card);
    cur.rendered = null;
  }
}

function startFlash() {
  if (!cur || !isFlash()) return;
  stopAll();
  lastResult = null;
  lastStep = null;
  $('#results').hidden = true;
  fc = { card: CARDS[0], shownAt: 0, answers: [], locked: true, intro: false, correcting: false, added: [], timer: 0, all: [] };
  mode = 'flash';
  syncButtons();
  showCard(nextCard(flash, rng));
}

function showCard(card: Card) {
  if (!fc) return;
  fc.card = card;
  fc.intro = flash.fresh === card.id;
  drawFlash();
  kb.setHints(fc.intro ? [card.midi] : []);
  if (fc.intro) feedback(`New note: ${cardName(card)}. This is its key: press it.`);
  updateLevelPanel();
  fc.shownAt = now();
  fc.locked = false;
}

function flashNote(m: number) {
  if (!fc || fc.locked) return;
  const card = fc.card;
  const ok = m === card.midi;
  if (fc.correcting) {
    // After a mistake the card waits until its key is pressed.
    if (!ok) return kb.flash(m, 'bad');
    fc.correcting = false;
    kb.setHints([]);
    if (fc.answers.length >= ROUND) recordRound();
    return showCard(nextCard(flash, rng, card.id));
  }
  if (fc.intro) {
    // A new note is shown with its key once; it counts from its next appearance.
    if (!ok) return feedback(`That is ${midiName(m)}. ${cardName(card)} is the marked key.`, 'error');
    flash.fresh = undefined;
    kb.setHints([]);
    kb.flash(m, 'good');
    fc.locked = true;
    void store.saveFlash(flash, uid());
    showCard(nextCard(flash, rng, card.id));
    return;
  }
  fc.locked = true;
  const ms = now() - fc.shownAt;
  const added = flashAnswer(flash, card, ok, ms);
  fc.answers.push({ card: card.id, ok, ms });
  fc.all.push({ card: card.id, ok, ms });
  if (added) fc.added.push(added.id);
  void store.saveFlash(flash, uid());
  cur?.rendered?.els.get(0)?.classList.add(ok ? 'r-ok' : 'r-missed');
  kb.flash(m, ok ? 'good' : 'bad');
  if (!ok) kb.flash(card.midi, 'good');
  if (!ok) {
    // Stop here: the right key is marked and has to be pressed before the next card.
    feedback(`✗ You pressed ${midiName(m)}; this is ${cardName(card)}. Press it to go on: it will come back ${DRILL_GAPS.length} times.`, 'error');
    kb.setHints([card.midi]);
    fc.correcting = true;
    fc.locked = false;
    return;
  }
  // Right: straight on to the next card, no waiting.
  const left = flash.stats[card.id]?.drill;
  feedback(`✓ ${(ms / 1000).toFixed(1)} s${left ? ` · this one comes back ${left} more time${left === 1 ? '' : 's'}` : ''}`, 'success');
  if (fc.answers.length >= ROUND) recordRound();
  showCard(nextCard(flash, rng, card.id));
}

function endFlashRound() {
  if (fc) clearTimeout(fc.timer);
  fc = null;
  kb.setHints([]);
}

/** Every 20 cards are saved as one run, in the background: the cards keep coming. */
function recordRound(early = false) {
  if (!fc || !item || !fc.answers.length) return;
  const answers = fc.answers;
  fc.answers = [];
  const sc = roundScore(answers);
  const wrong = answers.filter((a) => !a.ok).length;
  const scores = {
    overall: sc.overall, notes: sc.accuracy, timing: null, dynamics: null, articulation: null, meanAbsMs: null, tendencyMs: null, syncMs: null,
    velocityCv: null, matched: answers.length - wrong, missed: 0, extra: wrong, passed: sc.overall >= settings.passThreshold,
  };
  noteRun(skill, 'flashcards', 'C', scores);
  const it = item;
  it.attempts++;
  it.bestScore = Math.max(it.bestScore, sc.overall);
  const act = activeCards(flash);
  const rec: RunRecord = {
    id: `${Date.now()}-${Math.floor(Math.random() * 1e6)}`,
    ts: Date.now(),
    family: 'flashcards',
    title: 'Note flashcards',
    subtitle: `${answers.length} cards · ${act.length} notes in the set${early ? ' · stopped' : ''}`,
    keyId: 'C',
    bpm: 0,
    seed: 0,
    params: { notes: act.length },
    difficulty: 0,
    ratingBefore: ratingOf(skill, 'flashcards'),
    ratingAfter: ratingOf(skill, 'flashcards'),
    scores,
    itemId: it.id,
    outcome: sc.accuracy >= 90 ? 'clean' : 'stay',
    user: uid(),
  };
  runs.push(rec);
  void store.addRun(rec).then(() => store.saveSkill(skill, uid())).then(saveLib);
}

/** Stop pressed: save the cards since the last 20, then a summary of the whole sitting. */
function finishFlash(early: boolean) {
  if (!fc || !cur || !item) return;
  recordRound(early);
  const answers = fc.all;
  const added = fc.added;
  endFlashRound();
  if (!answers.length) {
    mode = 'idle';
    syncButtons();
    drawFlash();
    feedback('Stopped, nothing recorded.');
    return;
  }
  const sc = roundScore(answers);
  const wrong = answers.filter((a) => !a.ok).length;
  const it = item;
  // A sitting is one visit; the note set itself carries the progress.
  it.parked = true;
  it.dueAt = Date.now() + 864e5;
  const act = activeCards(flash);
  const step: Step = {
    outcome: sc.accuracy >= 90 ? 'clean' : 'stay',
    done: true,
    ratingOutcome: null,
    message: added.length
      ? `New note${added.length > 1 ? 's' : ''} in your set: ${added.map((id) => cardName(cardById(id)!)).join(', ')}.`
      : `${act.filter((c) => known(flash.stats[c.id])).length} of ${act.length} notes known.`,
  };
  lastStep = step;
  mode = 'result';
  syncButtons();
  drawFlash();
  updateLevelPanel();
  // The notes missed most this round.
  const missed = new Map<string, number>();
  for (const a of answers) if (!a.ok) missed.set(a.card, (missed.get(a.card) ?? 0) + 1);
  const worst = [...missed.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5).map(([id, n]) => `${cardName(cardById(id)!)}${n > 1 ? ` ×${n}` : ''}`);
  const el = $('#results');
  el.hidden = false;
  el.innerHTML = `
    <div class="rs-num">${sc.overall}</div>
    <div class="rs-verdict"><span class="verdict ${sc.accuracy >= 90 ? 'pass' : 'fail'}">${answers.length - wrong} of ${answers.length} right</span><span class="rs-level">${sc.meanMs !== null ? `${(sc.meanMs / 1000).toFixed(1)} s per note` : ''}</span></div>
    <div class="rs-subs"><div class="rs-sub"><span class="lbl">Accuracy</span><span class="val">${sc.accuracy}</span><span class="bar"><i style="width:${sc.accuracy}%"></i></span></div><div class="rs-sub"><span class="lbl">Speed</span><span class="val">${sc.speed}</span><span class="bar"><i style="width:${sc.speed}%"></i></span></div></div>
    <div class="rs-mistakes"><b>${wrong ? `${wrong} wrong` : 'No mistakes'}</b><span>${worst.length ? esc(worst.join(', ')) : `${act.length} notes in the set`}</span></div>`;
  feedback(`${step.message}`, sc.accuracy >= 90 ? 'success' : '');
}

// ---------------------------------------------------------------- MIDI input

function onPedal(down: boolean, at: number) {
  pedalDown = down;
  if (mode !== 'run' && mode !== 'countin') return;
  const t = at - t0Perf - runLat();
  if (!down) {
    endRinging(played, t);
    if (pendingRun) endRinging(pendingRun.played, at - pendingRun.t0Perf - runLat());
  }
  if (live) showLive(live.onPedal(down, t));
}

function onNote(m: NoteMsg) {
  kb.press(m.midi, m.type === 'on');
  if (mode === 'try' && m.type === 'on') waitNote(m.midi);
  if (mode === 'flash' && m.type === 'on') flashNote(m.midi);
  if (mode === 'run' || mode === 'countin') {
    if (m.type === 'on') notesDuringRun++;
    const t = m.t - t0Perf - runLat();
    if (m.type === 'on') {
      endRinging(played, t, m.midi);
      if (pendingRun) endRinging(pendingRun.played, m.t - pendingRun.t0Perf - runLat(), m.midi);
    }
    if (m.type === 'on') played.push({ midi: m.midi, vel: m.vel, on: t, off: null });
    if (m.type === 'on' && checkSync()) return;
    if (m.type === 'on' && live) showLive([live.onNote(m.midi, mapVel(m.vel), t)]);
    else if (m.type === 'off') {
      if (live) showLive([live.onNoteOff(m.midi, t)]);
      // Else a note held over from the previous run of a chain.
      if (!releaseKey(played, m.midi, t, pedalDown) && pendingRun) releaseKey(pendingRun.played, m.midi, m.t - pendingRun.t0Perf - runLat(), pedalDown);
    }
  }
  if (calib && m.type === 'on') calib.taps.push(m.t);
  if (micCal && m.type === 'on') {
    micCal.notes.push(m.t);
    micCal.vels.push(m.vel);
    micCal.onNote();
  }
}

// ---------------------------------------------------------------- progress view

function renderProgress() {
  const el = $('#view-progress');
  const fams = FAMILIES;
  selectedFamily ??= cur?.family.id ?? fams[0].id;
  const recent = [...runs].reverse().slice(0, 40);
  const unlocked = unlockedFamilies(lib, settings.unlockAll);
  const nu = settings.unlockAll ? null : nextUnlock(lib);
  const t = Date.now();
  const mastered = lib.items.filter((i) => i.status === 'mastered').sort((a, b) => (a.dueAt ?? 0) - (b.dueAt ?? 0));
  const learning = lib.items.filter((i) => i.status === 'learning' && (i.attempts > 0 || i.parked));
  const dueNow = mastered.filter((i) => (i.dueAt ?? 0) <= t).length;
  const when = (ms: number) => {
    const d = Math.round((ms - t) / 86_400_000);
    return d <= 0 ? 'due now' : d === 1 ? 'tomorrow' : `in ${d} days`;
  };
  const ks = skill.keyStats[selectedFamily] ?? {};
  const keyCells = Object.entries(ks)
    .sort((a, b) => a[1].avg - b[1].avg)
    .map(([k, v]) => {
      const c = v.avg >= 85 ? 'var(--success-soft)' : v.avg >= 70 ? 'var(--warn-soft)' : 'var(--danger-soft)';
      return `<div class="keycell" style="background:${c}">${esc(k.replace('#', '♯').replace(/b(m?)$/, '♭$1'))}<small>${Math.round(v.avg)} · ${v.n}×</small></div>`;
    })
    .join('');
  el.innerHTML = `
    <section class="panel">
      <h2>Your levels</h2>
      <p class="lead"><b>${esc(currentName())}</b> · ${phaseText()}</p>
      <p class="lead">Each exercise type has its own level. Exercises are aimed slightly above it and repeated until you play them clean twice at full tempo. ${nu ? `Next unlock: <b>${esc(familyById(nu.family).name)}</b> after ${nu.remaining} more mastered exercise${nu.remaining === 1 ? '' : 's'}.` : ''}</p>
      <div class="fam-grid">
        ${fams
          .map((f) => {
            const r = ratingOf(skill, f.id);
            const last = skill.lastPlayed[f.id];
            const locked = !unlocked.includes(f.id);
            return `<button class="fam${f.id === selectedFamily ? ' selected' : ''}${locked ? ' locked' : ''}" data-fam="${f.id}" type="button">
              <div class="cat">${esc(f.category)}${locked ? ' · locked' : settings.enabled.includes(f.id) ? ` · stage ${stageOf(stageMastered(lib, f.id)) + 1}` : ' · off'}</div>
              <div class="name"><span>${esc(f.name)}</span><span class="lvl">${fmtLevel(r)}</span></div>
              <div class="bar"><i style="width:${Math.min(100, r * 10)}%"></i></div>
              <div class="meta">${masteredCount(lib, f.id)} mastered · ${skill.runs[f.id] ?? 0} runs${last ? ` · ${new Date(last).toLocaleDateString()}` : ''}</div>
            </button>`;
          })
          .join('')}
      </div>
      <div class="row" style="margin-top:0.9rem;justify-content:space-between">
        <strong>${esc(familyById(selectedFamily).name)}: scores by key</strong>
        <button class="quiet-button" id="practice-fam" type="button" title="Opens it in the Exercises tab">Practise this</button>
      </div>
      ${keyCells ? `<div class="keys-row">${keyCells}</div>` : '<p class="empty">No runs in this family yet.</p>'}
    </section>
    <section class="panel">
      <h2>Library</h2>
      <p class="lead">${mastered.length} mastered · ${dueNow} due for review · ${learning.length} in progress. Mastered exercises come back after ${REVIEW_DAYS.join(', ')} days (then every ${REVIEW_DAYS[REVIEW_DAYS.length - 1]}), at most one per block.</p>
      ${
        mastered.length + learning.length
          ? `<div class="scroll"><table><thead><tr><th>Exercise</th><th class="num">Tempo</th><th class="num">Status</th></tr></thead><tbody>
        ${[...learning, ...mastered]
          .slice(0, 60)
          .map(
            (i) => `<tr><td>${esc(i.title)}<div class="sub">${esc(familyById(i.family).name)} · ${esc(i.subtitle)}</div></td>
            <td class="num">${i.status === 'mastered' ? i.targetBpm : `${i.bpm} / ${i.targetBpm}`}</td>
            <td class="num">${i.status === 'mastered' ? `review ${when(i.dueAt ?? t)}` : i.parked ? `retry ${when(i.dueAt ?? t)}` : `learning · ${i.streak}/${CLEAN_NEEDED}`}</td></tr>`,
          )
          .join('')}</tbody></table></div>`
          : '<p class="empty">Nothing mastered yet.</p>'
      }
    </section>
    <section class="panel">
      <h2>Recent runs</h2>
      ${
        recent.length
          ? `<div class="scroll"><table><thead><tr><th>When</th><th>Exercise</th><th class="num">BPM</th><th class="num">Score</th><th class="num">Level</th></tr></thead><tbody>
        ${recent
          .map(
            (r) => `<tr><td class="num" style="text-align:left">${new Date(r.ts).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })}</td>
            <td>${esc(r.title)}<div class="sub">${esc(r.subtitle)}</div></td><td class="num">${r.bpm}</td>
            <td class="num"><span class="pass-dot" style="background:${r.scores.passed ? 'var(--success)' : 'var(--danger)'}"></span>${r.scores.overall}</td>
            <td class="num">${fmtLevel(r.ratingAfter)} <span class="sub">(${r.ratingAfter - r.ratingBefore >= 0 ? '+' : ''}${(r.ratingAfter - r.ratingBefore).toFixed(2)})</span></td></tr>`,
          )
          .join('')}</tbody></table></div>`
          : '<p class="empty">No runs yet. Finish an exercise with the metronome and it shows up here.</p>'
      }
    </section>
    <section class="panel">
      <h2>Backup</h2>
      <p class="lead">${runs.length} runs of ${esc(currentName())} stored in this browser. The export contains every player. Importing an export replaces all players; an older export (from before players existed) replaces only the current player.</p>
      <div class="row">
        <button class="quiet-button" id="export-btn" type="button">Export JSON</button>
        <button class="quiet-button" id="copy-btn" type="button">Copy JSON</button>
        <label class="quiet-button" style="display:inline-flex;align-items:center;cursor:pointer">Import JSON<input id="import-input" type="file" accept="application/json,.json" hidden></label>
      </div>
      <p class="feedback" id="backup-msg"></p>
    </section>
    <p class="footnote">Runs and progress are saved in this browser, per player. Export them above to keep a copy.</p>`;
  for (const b of el.querySelectorAll<HTMLButtonElement>('[data-fam]')) b.onclick = () => {
    selectedFamily = b.dataset.fam as FamilyId;
    renderProgress();
  };
  $('#practice-fam').onclick = () => {
    toExercise(selectedFamily!);
    showView('exercises');
  };
  $('#export-btn').onclick = async () => {
    const data = await store.exportAll(settings, users);
    const blob = new Blob([JSON.stringify(data, null, 1)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `piano-practice-${new Date().toISOString().slice(0, 10)}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    $('#backup-msg').textContent = 'Export started. If nothing downloads, use Copy JSON.';
  };
  $('#copy-btn').onclick = async () => {
    const data = await store.exportAll(settings, users);
    try {
      await navigator.clipboard.writeText(JSON.stringify(data));
      $('#backup-msg').textContent = 'Copied to the clipboard.';
    } catch {
      $('#backup-msg').textContent = 'Copy was blocked by the browser.';
    }
  };
  ($('#import-input') as HTMLInputElement).onchange = async (e) => {
    const file = (e.target as HTMLInputElement).files?.[0];
    if (!file) return;
    try {
      const data = JSON.parse(await file.text());
      const what = await store.importAll(data, users);
      await loadState();
      renderUserCtl();
      loadCurrent();
      renderProgress();
      $('#backup-msg').textContent = `Imported ${what}.`;
    } catch (err) {
      $('#backup-msg').textContent = `Import failed: ${String((err as Error).message ?? err)}`;
    }
  };
}

// ---------------------------------------------------------------- players

const currentName = () => users.list.find((u) => u.id === uid())?.name ?? 'Player';

/** "Beginner · 7 more mastered exercises until intermediate" and similar. */
function phaseText(): string {
  const ph = phaseOf(lib);
  const left = graduationLeft(lib);
  if (left !== null) {
    return `${ENTRY_NAMES.beginner}: whole, half and quarter notes in C major, around middle C. ${left} more mastered exercise${left === 1 ? '' : 's'} until the intermediate exercises.`;
  }
  if (ph === 'advanced') return `${ENTRY_NAMES.advanced}: all exercise types, later stages.`;
  return `${ENTRY_NAMES.intermediate}: becomes advanced once every exercise type is unlocked.`;
}

const PERSON_ICON = '<svg viewBox="0 0 20 20" width="16" height="16" aria-hidden="true"><circle cx="10" cy="6.5" r="3.5" fill="currentColor"/><path d="M3 18c0-4 3.2-6.5 7-6.5s7 2.5 7 6.5z" fill="currentColor"/></svg>';

/** Player switcher in the top bar: name (one player) or a dropdown (several), plus "new player". */
function renderUserCtl() {
  const el = $('#user-ctl');
  if (!el || !users) return;
  const many = users.list.length > 1;
  el.innerHTML = `${
    many
      ? `<label class="user-select" title="Current player">${PERSON_ICON}<select id="user-sel" aria-label="Current player">${users.list
          .map((u) => `<option value="${esc(u.id)}"${u.id === uid() ? ' selected' : ''}>${esc(u.name)}</option>`)
          .join('')}</select></label>`
      : `<button class="quiet-button user-btn" id="user-btn" type="button" title="Current player">${PERSON_ICON}<span>${esc(currentName())}</span></button>`
  }<button class="quiet-button user-new" id="user-new" type="button" title="New player" aria-label="New player">+</button>`;
  const sel = document.getElementById('user-sel') as HTMLSelectElement | null;
  if (sel) sel.onchange = () => void switchUser(sel.value);
  const btn = document.getElementById('user-btn');
  if (btn) btn.onclick = () => openUsers();
  $('#user-new').onclick = () => openUsers(true);
}

function openUsers(newUser = false) {
  showView('settings');
  const target = document.getElementById(newUser ? 'nu-form' : 'users-panel');
  target?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  if (newUser) (document.getElementById('nu-name') as HTMLInputElement | null)?.focus({ preventScroll: true });
}

async function switchUser(id: string) {
  if (id === uid()) return;
  stopAll();
  await saveLib();
  users.current = id;
  await store.saveUsers(users);
  await loadState();
  selectedFamily = null;
  renderUserCtl();
  loadCurrent(`Hi ${currentName()}. Continuing where you left off.`);
  if (!$('#view-settings').hidden) renderSettings();
  if (!$('#view-progress').hidden) renderProgress();
}

const ENTRY_HELP: Record<Entry, string> = {
  beginner: 'Starting from zero: whole, half and quarter notes, C major only (no sharps or flats), both hands around middle C, slow tempos, one hand at a time at first. Moves on to the intermediate exercises after 15 mastered exercises.',
  intermediate: 'Some playing experience: eighth notes from the start, keys open up along the circle of fifths, exercise types unlock gradually. Becomes advanced once everything is unlocked.',
  advanced: 'About a year of playing or more: every exercise type unlocked, more keys, hands together and faster tempos from the start.',
};

function usersPanel(): string {
  const many = users.list.length > 1;
  return `
    <section class="panel" id="users-panel">
      <h2>Players</h2>
      <p class="lead">Each player has their own levels, exercises, runs and practice settings. MIDI, latency, sound and theme are shared on this device.</p>
      <div class="form-grid">
        <div class="field"><span>Current player</span>
          <div class="row"><input class="text-input" id="u-name" type="text" maxlength="40" value="${esc(currentName())}" aria-label="Player name">
          <button class="quiet-button" id="u-rename" type="button">Rename</button></div>
          <small>${phaseText()}</small>
        </div>
        <div class="field"><span>Delete player</span>
          ${
            many
              ? `<div class="row"><input class="text-input" id="u-del-confirm" type="text" autocomplete="off" autocapitalize="off" placeholder="Type delete" aria-label="Type delete to confirm">
                 <button class="quiet-button danger-button" id="u-del" type="button" disabled>Delete ${esc(currentName())}</button></div>
                 <small>Deletes this player with all runs and levels. Type <b>delete</b> to confirm.</small>`
              : '<small>The only player cannot be deleted. Create another player first, or use “Reset progress” below.</small>'
          }
        </div>
      </div>
      <h3 class="sub-h" id="nu-form">New player</h3>
      <div class="form-grid">
        <label class="field"><span>Name</span><input class="text-input" id="nu-name" type="text" maxlength="40" placeholder="Name"></label>
        <div class="field"><span>Start as</span>
          <div class="entry-choices">${(['beginner', 'intermediate', 'advanced'] as Entry[])
            .map(
              (e) => `<label class="entry-choice"><input type="radio" name="nu-entry" value="${e}"${e === 'intermediate' ? ' checked' : ''}>
                <span><b>${ENTRY_NAMES[e]}</b><small>${esc(ENTRY_HELP[e])}</small></span></label>`,
            )
            .join('')}</div>
        </div>
        <div class="row"><button class="primary-button" id="nu-create" type="button">Create and switch</button><span class="feedback" id="nu-msg"></span></div>
      </div>
    </section>`;
}

function bindUsersPanel() {
  const nameIn = $('#u-name') as HTMLInputElement;
  const rename = async () => {
    const name = nameIn.value.trim();
    if (!name) return;
    const me = users.list.find((u) => u.id === uid());
    if (!me || me.name === name) return;
    me.name = name;
    await store.saveUsers(users);
    renderUserCtl();
    renderSettings();
  };
  $('#u-rename').onclick = () => void rename();
  nameIn.onkeydown = (e) => {
    if (e.key === 'Enter') void rename();
  };
  const conf = document.getElementById('u-del-confirm') as HTMLInputElement | null;
  const del = document.getElementById('u-del') as HTMLButtonElement | null;
  if (conf && del) {
    conf.oninput = () => (del.disabled = conf.value.trim().toLowerCase() !== 'delete');
    del.onclick = async () => {
      if (conf.value.trim().toLowerCase() !== 'delete') return;
      stopAll();
      const gone = currentName();
      await store.deleteUser(users, uid());
      await loadState();
      selectedFamily = null;
      renderUserCtl();
      loadCurrent(`${gone} was deleted. Now playing as ${currentName()}.`);
      renderSettings();
    };
  }
  $('#nu-create').onclick = async () => {
    const nameEl = $('#nu-name') as HTMLInputElement;
    const name = nameEl.value.trim();
    if (!name) {
      $('#nu-msg').textContent = 'Give the player a name first.';
      nameEl.focus();
      return;
    }
    const entry = (document.querySelector<HTMLInputElement>('input[name="nu-entry"]:checked')?.value ?? 'intermediate') as Entry;
    stopAll();
    await saveLib();
    const p = await store.createUser(users, name, entry, INITIAL_BY_ENTRY[entry]);
    users.current = p.id;
    await store.saveUsers(users);
    await loadState();
    selectedFamily = null;
    renderUserCtl();
    showView('practice');
    loadCurrent(`Welcome, ${name}. Starting as ${ENTRY_NAMES[entry].toLowerCase()}.`);
  };
}

// ---------------------------------------------------------------- settings view

let calib: { taps: number[]; clicks: number[] } | null = null;
let live: LiveJudge | null = null;
let liveRep = 0;
/** Live colour per note element, with the repetition it belongs to (worst wins within one). */
const liveRank = new Map<Element, { rep: number; rank: number }>();
let micCal: { notes: number[]; vels: number[]; onNote: () => void } | null = null;
const mapVel = (v: number) => (settings.loudness ? effectiveVelocity(settings.loudness, v) : v);
let micBusy = false;

async function saveSettings() {
  await store.saveSettings(settings, uid());
}

/** Where the clicks go. The high piano note also covers what the piano's own metronome cannot play. */
function applyMetronomeSound() {
  const m = settings.metronomeSound;
  audio.clickOut = m === 'browser' ? null : (kind, volume, at) => midi.clickNote(kind, volume, at);
  audio.beatOut = m === 'own' ? pianoBeat : null;
  if (!pianoMetro.beatShiftKnown) pianoMetro.beatShift = settings.beatShift;
}

const METRONOME_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8.5 3h7l4 18h-15zM6 15h12M12 15l6-9"/></svg>';

/** Metronome volume: on the exercise screen, in Ideas and in Settings (all show the same value). */
function volumeSlider(icon = false): string {
  const input = `<input class="met-vol" type="range" min="0" max="1" step="0.05" value="${settings.metronome}" aria-label="Metronome volume">`;
  return icon ? `<label class="met-box" title="Metronome volume">${METRONOME_ICON}${input}</label>` : input;
}

/** Heard at once, also in the middle of a run. */
function setMetronomeVolume(v: number, from?: Element) {
  settings.metronome = v;
  audio.volume = v;
  if (v > 0) pianoMetro.setVolume(v);
  pianoBeat.mute(v <= 0);
  for (const el of document.querySelectorAll<HTMLInputElement>('.met-vol')) if (el !== from) el.value = String(v);
  void saveSettings();
}

function setLatency(ms: number) {
  settings.latencyMs = ms;
  settings.latencyBy = { ...settings.latencyBy, [settings.metronomeSound]: ms };
  const el = document.getElementById('met-lat');
  if (el) el.innerHTML = metLatencyNote();
}

function metLatencyNote(): string {
  const m = settings.metronomeSound;
  return m !== 'browser' && settings.latencyBy[m] === undefined
    ? '<b>Not calibrated yet for this sound:</b> run Calibrate with microphone once.'
    : 'Each metronome sound keeps its own latency.';
}

function setMetronomeSound(next: store.MetronomeSound) {
  // Every click takes its own way to the ear, so each has its own latency.
  if (settings.metronomeSound === 'browser') settings.latencyBy = { ...settings.latencyBy, browser: settings.latencyMs };
  settings.latencyMs = settings.latencyBy[next] ?? settings.latencyMs;
  audio.stopAll();
  settings.metronomeSound = next;
  applyMetronomeSound();
  void saveSettings();
}

/** Two bars of 4/4 at 100 BPM. */
async function testMetronome() {
  if (micBusy || starting) return;
  stopAll();
  const say = (h: string) => {
    const m = document.getElementById('met-msg');
    if (m) m.innerHTML = h;
  };
  const own = settings.metronomeSound === 'own';
  const ctx = await audio.ready();
  if (own) {
    say('Asking the piano…');
    const ok = await readyMetronome();
    if (currentTab !== 'settings') return;
    if (!ok) {
      say(
        !midi.piano()
          ? '<b>No piano connected.</b>'
          : !midi.sysex
            ? '<b>Your MIDI browser did not allow SysEx messages</b>, which this needs. Check its MIDI permission for this site.'
            : '<b>The piano does not answer.</b> Is it switched on, and not connected to another app?',
      );
      return;
    }
  }
  audio.volume = settings.metronome;
  audio.clicks(ctx.currentTime + 0.35, 0.6, 0, 8, 4);
  if (own) {
    say(
      `Two bars of 4/4: the accent should come on beat 1 of 4.${pianoMetro.beatShiftKnown ? '' : ' If it comes on other beats, <button type="button" class="quiet-button" id="s-beats">try another setting</button>.'}`,
    );
    const b = document.getElementById('s-beats');
    if (b)
      b.onclick = () => {
        settings.beatShift = settings.beatShift >= 1 ? -1 : settings.beatShift + 1;
        void saveSettings();
        applyMetronomeSound();
        void testMetronome();
      };
  }
}

function renderSettings() {
  const el = $('#view-settings');
  const ins = midi.inputs();
  const outs = midi.outputs();
  const outSel = midi.output()?.id ?? 'synth';
  const metSel = settings.metronomeSound;
  const opt = (v: string, label: string, sel: string) => `<option value="${esc(v)}"${v === sel ? ' selected' : ''}>${esc(label)}</option>`;
  el.innerHTML = `
    ${usersPanel()}
    <section class="panel">
      <h2>Piano</h2>
      <div class="form-grid">
        <label class="field"><span>MIDI input</span>
          <select id="s-in">${opt('all', 'All inputs', settings.inputId)}${ins.map((i) => opt(i.id, i.name ?? i.id, settings.inputId)).join('')}</select>
          <small>${midi.status === 'unsupported' ? 'This browser has no Web MIDI. On iPad open the app in MIDIWeb Browser; on a Mac use Chrome or Edge. The on-screen and computer keyboard (A W S E D F …) still work.' : 'The FP-10 shows up as a USB or Bluetooth MIDI device.'}</small>
        </label>
        <label class="field"><span>Sound for “Listen”</span>
          <select id="s-out">${opt('synth', 'Browser sound', outSel)}${outs.map((o) => opt(o.id, `${o.name ?? o.id} (piano plays)`, outSel)).join('')}</select>
          <small>Also used for playback in Ideas. Pick the FP-10 to hear it on the piano, in the tone selected there.</small>
        </label>
        <div class="field"><span>Metronome sound</span>
          <div class="row"><select id="s-met" aria-label="Metronome sound">${opt('browser', 'This device', metSel)}${opt('own', 'Piano: its own metronome', metSel)}${opt('note', 'Piano: high note', metSel)}</select>
          <button class="quiet-button" id="s-mettest" type="button">Test</button></div>
          <small id="met-msg">${
            metSel === 'browser'
              ? 'The piano can play the click through its own speakers or headphones.'
              : metSel === 'own'
                ? 'The metronome built into the FP-10, started by the app (your MIDI browser may ask for permission). The soft clicks between the beats (up to 75 BPM) are made by turning its volume down and up; eighth-note meters (3/8, 5/8, 6/8 …) use the high note.'
                : 'A very high note in the tone selected on the piano.'
          }</small>
          <small id="met-lat">${metLatencyNote()}</small>
        </div>
        <label class="field"><span>Metronome volume</span>${volumeSlider()}</label>
        <div class="field"><span>Latency compensation</span>
          <div class="row"><input id="s-lat" type="number" step="1" min="-200" max="300" value="${settings.latencyMs}" style="width:7rem"> <span>ms</span>
          <button class="quiet-button" id="s-miccal" type="button">Calibrate with microphone</button>
          <button class="quiet-button" id="s-calib" type="button">Tap calibration</button></div>
          <small id="calib-msg">Subtracted from every note. <b>Microphone</b> (most accurate): the iPad listens to the metronome and to your piano, and compares that with the MIDI notes, so your playing accuracy does not matter. Use the iPad speaker and the piano's speakers (no headphones), in a quiet room. <b>Tap</b>: play a key exactly with 12 clicks.</small>
        </div>
        <div class="field"><span>Dynamics</span>
          <div class="row"><button class="quiet-button" id="s-dyncal" type="button">Calibrate loudness with microphone</button>
          ${settings.loudness ? '<button class="quiet-button" id="s-dynreset" type="button">Use MIDI velocity</button>' : ''}</div>
          <small id="dyn-msg">${loudnessSummary()}</small>
          <div id="dyn-chart">${settings.loudness ? loudnessChart(settings.loudness) : ''}</div>
        </div>
      </div>
    </section>
    <section class="panel">
      <h2>Practice</h2>
      <div class="form-grid">
        <label class="field"><span>Challenge</span>
          <select id="s-challenge">${(Object.keys(CHALLENGES) as Challenge[])
            .map((c) => `<option value="${c}"${challengeOf(lib) === c ? ' selected' : ''}>${CHALLENGES[c].name}</option>`)
            .join('')}</select>
          <small id="challenge-help">${esc(CHALLENGES[challengeOf(lib)].help)} Applies to new exercises.</small>
        </label>
        <label class="check"><input id="s-kbd" type="checkbox"${settings.keyboard ? ' checked' : ''}> Show the on-screen keyboard (small strip under the buttons)</label>
        <label class="check"><input id="s-hints" type="checkbox"${settings.hints ? ' checked' : ''}> Show next notes on the keyboard in “Try it”</label>
        <label class="check"><input id="s-fingers" type="checkbox"${settings.fingers ? ' checked' : ''}> Show finger numbers in the score</label>
        <label class="field"><span>Finger numbers on</span>
          <select id="s-fingermode">
            <option value="changes"${settings.fingerMode !== 'all' ? ' selected' : ''}>the first note and position changes</option>
            <option value="all"${settings.fingerMode === 'all' ? ' selected' : ''}>every note</option>
          </select>
        </label>
        <label class="check"><input id="s-auto" type="checkbox"${settings.autoContinue ? ' checked' : ''}> Keep going: a run at ${AUTO_SCORE}+ by its last bar flows straight into the next one (up to ${CHAIN_MAX} in a row)</label>
        <label class="check"><input id="s-live" type="checkbox"${settings.liveFeedback ? ' checked' : ''}> Live feedback while playing</label>
        <details class="hint-details"><summary>What the symbols mean</summary>${hintLegend()}<small>More arrowheads, chevrons or blocks: further off (slightly, clearly, far).</small></details>
        <label class="field"><span>Repetitions per run</span>
          <select id="s-reps">${opt('auto', 'Auto: up to 4× for short patterns, about 30 s per run', String(settings.reps))}${opt('1', 'Once', String(settings.reps))}${opt('2', 'Up to 2×', String(settings.reps))}${opt('4', 'Up to 4×', String(settings.reps))}</select>
          <small>Exercises that already repeat a figure (trills, thumb-under, rotation…) are never looped.</small>
        </label>
        <label class="field"><span>Time per exercise</span>
          <select id="s-mins">${[1, 2, 3, 5].map((m) => opt(String(m), `${m} min, then it comes back tomorrow`, String(settings.minutesPerItem))).join('')}</select>
          <small>Also at most 10 runs (15 when a run is shorter than 12 s). Three excellent runs in a row master an exercise early.</small>
        </label>
        <label class="field"><span>Pass mark</span>
          <select id="s-pass">${[70, 75, 80, 85, 90].map((v) => opt(String(v), `${v} overall (and 90 % notes)`, String(settings.passThreshold))).join('')}</select>
        </label>
        <label class="check"><input id="s-unlock" type="checkbox"${settings.unlockAll ? ' checked' : ''}> Unlock all exercise types now (skip the gradual unlocking)</label>
        <div class="field"><span>Exercise types in the mix</span><small>Locked types join once unlocked; unticked ones never come up.</small>
          <div class="checks">${FAMILIES.map((f) => `<label class="check"><input type="checkbox" data-en="${f.id}"${settings.enabled.includes(f.id) ? ' checked' : ''}> ${esc(f.name)}</label>`).join('')}</div>
        </div>
        <label class="field"><span>Theme</span>
          <select id="s-theme">${opt('system', 'System', settings.theme)}${opt('light', 'Light', settings.theme)}${opt('dark', 'Dark', settings.theme)}</select>
        </label>
      </div>
    </section>
    <section class="panel">
      <h2>Timing check</h2>
      <p class="lead">How precisely this device measures your playing. Play a few notes (or a run), then refresh.</p>
      <div id="timing-diag"></div>
      <button class="quiet-button" id="s-diag" type="button">Refresh</button>
    </section>
    <section class="panel">
      <h2>Data</h2>
      <p class="lead">Resetting deletes all runs, levels and exercises of ${esc(currentName())} and starts again at the same starting level. Other players are not touched. Export first if you want to keep them.</p>
      <button class="quiet-button" id="s-reset" type="button">Reset ${esc(currentName())}’s progress</button>
      <span id="reset-confirm"></span>
    </section>`;
  ($('#s-in') as HTMLSelectElement).onchange = (e) => {
    settings.inputId = (e.target as HTMLSelectElement).value;
    midi.inputId = settings.inputId;
    midi.bindInputs();
    midiLabel();
    void saveSettings();
  };
  ($('#s-out') as HTMLSelectElement).onchange = (e) => {
    settings.outputId = (e.target as HTMLSelectElement).value;
    midi.outputId = settings.outputId;
    void saveSettings();
  };
  ($('#s-met') as HTMLSelectElement).onchange = (e) => {
    setMetronomeSound((e.target as HTMLSelectElement).value as store.MetronomeSound);
    renderSettings();
  };
  $('#s-mettest').onclick = () => void testMetronome();
  ($('#s-lat') as HTMLInputElement).onchange = (e) => {
    setLatency(Math.round(Number((e.target as HTMLInputElement).value) || 0));
    void saveSettings();
  };
  ($('#s-kbd') as HTMLInputElement).onchange = (e) => {
    settings.keyboard = (e.target as HTMLInputElement).checked;
    applyKeyboardSetting();
    void saveSettings();
  };
  ($('#s-hints') as HTMLInputElement).onchange = (e) => {
    settings.hints = (e.target as HTMLInputElement).checked;
    void saveSettings();
  };
  ($('#s-mins') as HTMLSelectElement).onchange = (e) => {
    settings.minutesPerItem = Number((e.target as HTMLSelectElement).value);
    void saveSettings();
  };
  ($('#s-reps') as HTMLSelectElement).onchange = (e) => {
    const v = (e.target as HTMLSelectElement).value;
    settings.reps = v === 'auto' ? 'auto' : (Number(v) as 1 | 2 | 4);
    void saveSettings();
    if (item && mode !== 'run' && mode !== 'countin') {
      cur!.ex = repeated(item);
      lastResult = null;
    }
  };
  ($('#s-challenge') as HTMLSelectElement).onchange = async (e) => {
    const c = (e.target as HTMLSelectElement).value as Challenge;
    lib.profile = { ...(lib.profile ?? { entry: 'intermediate' }), challenge: c };
    // Exercises of this block that were not started yet are picked again at the new pace.
    const b = lib.session.block;
    if (b) b.slots = b.slots.map((id, i) => (i <= b.index ? id : null));
    await saveLib();
    $('#challenge-help').textContent = `${CHALLENGES[c].help} Applies to new exercises.`;
    updateLevelPanel();
  };
  ($('#s-auto') as HTMLInputElement).onchange = (e) => {
    settings.autoContinue = (e.target as HTMLInputElement).checked;
    void saveSettings();
  };
  ($('#s-live') as HTMLInputElement).onchange = (e) => {
    settings.liveFeedback = (e.target as HTMLInputElement).checked;
    void saveSettings();
  };
  ($('#s-fingermode') as HTMLSelectElement).onchange = (e) => {
    settings.fingerMode = (e.target as HTMLSelectElement).value === 'all' ? 'all' : 'changes';
    void saveSettings();
  };
  ($('#s-fingers') as HTMLInputElement).onchange = (e) => {
    settings.fingers = (e.target as HTMLInputElement).checked;
    void saveSettings();
  };
  ($('#s-pass') as HTMLSelectElement).onchange = (e) => {
    settings.passThreshold = Number((e.target as HTMLSelectElement).value);
    void saveSettings();
  };
  ($('#s-theme') as HTMLSelectElement).onchange = (e) => {
    settings.theme = (e.target as HTMLSelectElement).value as store.Settings['theme'];
    setTheme(settings.theme);
    void saveSettings();
  };
  for (const c of el.querySelectorAll<HTMLInputElement>('[data-en]')) {
    c.onchange = () => {
      const id = c.dataset.en as FamilyId;
      settings.enabled = c.checked ? [...new Set([...settings.enabled, id])] : settings.enabled.filter((x) => x !== id);
      if (!settings.enabled.length) {
        settings.enabled = [id];
        c.checked = true;
      }
      void saveSettings();
    };
  }
  ($('#s-unlock') as HTMLInputElement).onchange = (e) => {
    settings.unlockAll = (e.target as HTMLInputElement).checked;
    void saveSettings();
  };
  bindUsersPanel();
  $('#s-calib').onclick = calibrate;
  $('#s-miccal').onclick = () => void micCalibrate();
  $('#s-dyncal').onclick = () => void dynCalibrate();
  const dr = document.getElementById('s-dynreset');
  if (dr)
    dr.onclick = async () => {
      settings.loudness = null;
      await saveSettings();
      renderSettings();
    };
  $('#s-diag').onclick = renderTimingDiag;
  renderTimingDiag();
  $('#s-reset').onclick = () => {
    $('#reset-confirm').innerHTML = ' <button class="quiet-button" id="s-reset-yes" type="button" style="color:var(--danger)">Yes, reset this player</button>';
    $('#s-reset-yes').onclick = async () => {
      stopAll();
      const entry = lib.profile?.entry ?? 'intermediate';
      const challenge = lib.profile?.challenge;
      await store.clearUserData(uid());
      await store.saveLibrary(emptyLibrary(entry, challenge), uid());
      await store.saveSkill({ ...emptySkill(), initial: INITIAL_BY_ENTRY[entry] }, uid());
      await loadState();
      renderSettings();
      loadCurrent();
    };
  };
}

function renderTimingDiag() {
  const el = document.getElementById('timing-diag');
  if (!el) return;
  const tm = midi.timing;
  const s50 = tm.spread(0.5);
  const s95 = tm.spread(0.95);
  const lag95 = pct(loopLag, 0.95);
  const lagMax = loopLag.length ? Math.round(Math.max(...loopLag)) : null;
  const rows: [string, string][] = [
    ['Notes measured', String(tm.events)],
    [
      'Clock used for notes',
      tm.events === 0
        ? '–'
        : tm.mode === 'stamps'
          ? 'MIDI timestamps (taken when the device received the note)'
          : 'Arrival time in the browser (no usable timestamps)',
    ],
    ['Delivery delay variation (median / 95 %)', s50 === null ? '–' : `${s50} / ${s95} ms${tm.mode === 'stamps' ? ' (corrected by the timestamps)' : ''}`],
    ['Browser delay during the last run (95 % / max)', lag95 === null ? '–' : `${lag95} / ${lagMax} ms`],
    ['Latency compensation', `${settings.latencyMs} ms${settings.latencyMs === 0 ? ' (not calibrated yet)' : ''}`],
  ];
  if (pianoMetro.log.length) rows.push(['Piano metronome, latest first', [...pianoMetro.log].reverse().join('\n')]);
  const err = tm.mode === 'stamps' ? 2 : Math.max(s95 ?? 0, lag95 ?? 0);
  const verdict =
    tm.events < 8
      ? 'Play some notes to measure.'
      : `${
          err <= 10
            ? `In the app, notes are timed to within about ±${Math.max(2, err)} ms.`
            : `In the app, note times can be off by up to about ${err} ms.`
        } Before that, the cable adds about 1 ms over USB; Bluetooth MIDI can add up to about 15 ms of jitter on iPad. Timing tolerances are 20–40 ms (wider below 75 BPM: 5 % of a beat, up to 80 ms) and normal human variation is 10–30 ms, so with USB the timing score reflects your playing; over Bluetooth, differences of a few points can be noise.`;
  el.innerHTML = `<div class="scroll"><table><tbody>${rows.map(([k, v]) => `<tr><td>${esc(k)}</td><td class="num" style="white-space:pre-line">${esc(v)}</td></tr>`).join('')}</tbody></table></div><p class="feedback">${esc(verdict)}</p>`;
}

async function calibrate() {
  if (micBusy || calib) return;
  audio.stopAll();
  const ctx = await audio.ready();
  await readyMetronome();
  audio.volume = Math.max(0.4, settings.metronome);
  const beat = 0.6;
  const t0 = ctx.currentTime + 0.5;
  const n = 12;
  audio.clicks(t0, beat, 0, n, 4);
  calib = { taps: [], clicks: [] };
  audio.resetClock();
  const sampler = setInterval(() => audio.sampleClock(), 50);
  const msg = $('#calib-msg');
  msg.textContent = 'Tap any key on every click…';
  setTimeout(() => {
    clearInterval(sampler);
    if (!calib) return;
    // Click times from the median clock reading (a single reading can be 10+ ms off).
    calib.clicks = Array.from({ length: n }, (_, i) => audio.pianoTimeOf(t0 + i * beat) ?? audio.stablePerfAt(t0 + i * beat));
    const offs: number[] = [];
    for (const tap of calib.taps) {
      const c = calib.clicks.reduce((a, b) => (Math.abs(b - tap) < Math.abs(a - tap) ? b : a));
      if (Math.abs(tap - c) < 250 && c >= calib.clicks[2]) offs.push(tap - c);
    }
    calib = null;
    if (offs.length < 5) {
      msg.textContent = 'Not enough taps arrived. Check MIDI and try again.';
      return;
    }
    offs.sort((a, b) => a - b);
    const med = Math.round(offs[Math.floor(offs.length / 2)]);
    setLatency(med);
    ($('#s-lat') as HTMLInputElement).value = String(med);
    msg.textContent = `Measured ${med} ms from ${offs.length} taps. Saved.`;
    void saveSettings();
  }, (n * beat + 1) * 1000);
}

/**
 * Microphone calibration (see miccalib.ts): step 1 records the app's own clicks, step 2 records
 * piano notes with their MIDI timestamps. Output delay + MIDI delay = latency, independent of how
 * precisely anything is played.
 */
async function micCalibrate() {
  if (micBusy) return;
  const msg = $('#calib-msg');
  const say = (h: string) => (msg.innerHTML = h);
  micBusy = true;
  stopAll();
  const ctx = await audio.ready();
  audio.setRecording(true);
  const rec = new MicRecorder();
  let sampler = 0 as unknown as ReturnType<typeof setInterval>;
  const done = () => {
    clearInterval(sampler);
    rec.stop();
    audio.setRecording(false);
    micCal = null;
    micBusy = false;
  };
  try {
    await rec.start(ctx);
  } catch (e) {
    done();
    const denied = e instanceof DOMException && (e.name === 'NotAllowedError' || e.name === 'SecurityError');
    say(
      denied
        ? 'Microphone access was refused. Allow it for this site (in MIDIWeb: iPad Settings → MIDIWeb → Microphone) and try again, or use Tap calibration.'
        : 'This browser gives no microphone access. Use Tap calibration instead.',
    );
    return;
  }
  // Recordings are analysed in audio-context milliseconds; MIDI timestamps are mapped into that
  // clock with the median of many clock readings (a single one can be 10+ ms off).
  const ctxMs = (t: number) => t * 1000;
  const offs: number[] = [];
  sampler = setInterval(() => offs.push(audio.perfAt(ctx.currentTime) - ctx.currentTime * 1000), 50);
  const offset = () => [...offs].sort((a, b) => a - b)[offs.length >> 1] ?? audio.perfAt(ctx.currentTime) - ctx.currentTime * 1000;
  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
  try {
    // Step 1: the app's clicks through speaker and microphone.
    const own = settings.metronomeSound === 'own';
    if (own && !(await readyMetronome())) {
      done();
      say("The piano's metronome does not answer. Try Test next to Metronome sound first.");
      return;
    }
    const vol = audio.volume;
    let clickOffs: number[];
    let beatNote = '';
    if (own) {
      // It keeps the beat itself, so only its starts vary: measure eight of them, at several tempos.
      // The last one is longer, to check the tempo itself from one accent to another.
      const bpms = [120, 97, 137, 110, 83, 120, 137, 97];
      const long = 16;
      audio.volume = settings.metronome;
      audio.resetClock();
      for (let i = 0; i < 6; i++) audio.sampleClock();
      await sleep(700);
      rec.clear();
      await sleep(200);
      const starts: { at: number; beat: number }[] = [];
      for (const [i, bpm] of bpms.entries()) {
        say(`<b>Step 1 of 2:</b> stay quiet. Listening to the piano's metronome, start ${i + 1} of ${bpms.length}…`);
        audio.sampleClock();
        const beat = 60 / bpm;
        const at = ctx.currentTime + 0.35;
        const beats = i < bpms.length - 1 ? 4 : long + 1;
        audio.clicks(at, beat, 0, beats, 4);
        await sleep((0.35 + beats * beat + 0.35) * 1000);
        starts.push({ at: audio.pianoTimeOf(at) ?? NaN, beat });
      }
      const r1 = rec.take(ctxMs);
      let tempoErr: number | null = null;
      const off1 = offset();
      clickOffs = starts.flatMap((s, i) => {
        if (isNaN(s.at)) return [];
        const due = s.at - off1;
        const o = findOnset(r1, due, 50, Math.min(350, s.beat * 1000 - 80));
        if (!o) return [];
        if (i === starts.length - 1) {
          const last = findOnset(r1, o.perf + long * s.beat * 1000, 100, 200);
          if (last) tempoErr = (last.perf - o.perf) / (long * s.beat * 1000) - 1;
        }
        return [o.perf - due];
      });
      if (tempoErr !== null) {
        const drift = Math.round(tempoErr * 30000);
        beatNote = Math.abs(drift) > 40 ? ` <b>The piano's tempo is off</b> by ${Math.abs(drift)} ms in 30 seconds.` : ` The piano's tempo is right (${Math.abs(drift)} ms off in 30 seconds).`;
      }
    } else {
      say('<b>Step 1 of 2:</b> stay quiet. Listening to 10 clicks…');
      await sleep(700);
      rec.clear();
      audio.volume = 1;
      const beat = 0.6;
      const t0 = ctx.currentTime + 0.4;
      const clicks = Array.from({ length: 10 }, (_, i) => t0 + i * beat);
      for (const c of clicks) audio.click(c, 'accent');
      await sleep((0.4 + clicks.length * beat + 0.6) * 1000);
      const r1 = rec.take(ctxMs);
      clickOffs = clicks.flatMap((c) => {
        const o = findOnset(r1, ctxMs(c), 20, 400);
        return o ? [o.perf - ctxMs(c)] : [];
      });
    }
    audio.volume = vol;
    if (clickOffs.length < 6) {
      done();
      say(`The microphone heard only ${clickOffs.length} of ${own ? 8 : 10} clicks. Turn up the ${own ? 'piano' : 'metronome volume'}, unplug headphones and try again.`);
      return;
    }
    // Step 2: piano notes, as MIDI and as sound. Timing does not matter.
    const want = 10;
    rec.clear();
    await new Promise<void>((resolve) => {
      const timeout = setTimeout(resolve, 25000);
      const show = (n: number) =>
        say(`<b>Step 2 of 2:</b> play a short, loud high C (two octaves above middle C), about once a second. <b>${n} / ${want}</b>`);
      show(0);
      micCal = {
        notes: [],
        vels: [],
        onNote: () => {
          const n = micCal!.notes.length;
          show(Math.min(n, want));
          if (n >= want) {
            clearTimeout(timeout);
            setTimeout(resolve, 700);
          }
        },
      };
    });
    const notes = micCal?.notes ?? [];
    const r2 = rec.take(ctxMs);
    const off = offset();
    // Only notes with a gap before them, so the previous one does not hide the attack.
    const pianoOffs = notes.flatMap((t, i) => {
      if (i > 0 && t - notes[i - 1] < 350) return [];
      const o = findOnset(r2, t - off, 120, 300);
      return o ? [o.perf - (t - off)] : [];
    });
    done();
    const res = combineCalib(clickOffs, pianoOffs);
    if (!res) {
      say(
        pianoOffs.length < 4
          ? `The microphone heard only ${pianoOffs.length} of ${notes.length} piano notes${notes.length < 4 ? ' (and few MIDI notes arrived — check the MIDI connection)' : ''}. Turn up the piano, play louder and leave about a second between notes.`
          : 'The measurements were too inconsistent. Try again in a quieter room.',
      );
      return;
    }
    const before = settings.latencyMs;
    setLatency(res.latencyMs);
    ($('#s-lat') as HTMLInputElement).value = String(res.latencyMs);
    await saveSettings();
    const midiNote =
      res.pianoSpread > 4
        ? ` The MIDI notes arrive unevenly (±${res.pianoSpread} ms, typical for Bluetooth MIDI); USB is steadier.`
        : '';
    say(
      `<b>Latency ${res.latencyMs} ms</b> (was ${before} ms). Saved.<br>` +
        `Clicks: ${res.clickMs} ms from scheduling to the microphone (±${res.clickSpread}, ${res.clicks} clicks). ` +
        `Piano: sound at the microphone ${res.pianoMs >= 0 ? `${res.pianoMs} ms after` : `${-res.pianoMs} ms before`} the MIDI timestamp (±${res.pianoSpread}, ${res.notes} notes).${midiNote}${beatNote}`,
    );
  } catch (e) {
    done();
    say(`Calibration failed: ${e instanceof Error ? e.message : String(e)}. Try again or use Tap calibration.`);
  }
}

// ---------------------------------------------------------------- loudness calibration

function loudnessSummary(): string {
  const m = settings.loudness;
  if (!m) {
    return 'Not calibrated: dynamics are judged on MIDI velocity. Calibrating teaches the app how loud your piano actually gets per velocity (its touch curve), so evenness and accents are judged by sound.';
  }
  const range = Math.round(loudnessAt(m, 127) - loudnessAt(m, Math.max(1, Math.min(...m.v))));
  return `Calibrated ${new Date(m.at).toLocaleDateString()}: velocity ${Math.round(Math.min(...m.v))}–${Math.round(Math.max(...m.v))} spans ${range} dB on this piano. Dynamics are judged by loudness.`;
}

/** Small chart: measured points and the fitted curve, loudness (dB) over velocity. */
function loudnessChart(m: LoudnessModel): string {
  const W = 320;
  const H = 172;
  const pad = { l: 34, r: 8, t: 18, b: 38 };
  const top = loudnessAt(m, 127);
  const ys = [...m.points.map((p) => p.db - top), loudnessAt(m, 1) - top, 0];
  const lo = Math.floor(Math.min(...ys) / 10) * 10;
  const x = (v: number) => pad.l + (v / 127) * (W - pad.l - pad.r);
  const y = (d: number) => pad.t + ((0 - d) / (0 - lo)) * (H - pad.t - pad.b);
  const curve = Array.from({ length: 64 }, (_, i) => {
    const v = 1 + (i * 126) / 63;
    return `${i ? 'L' : 'M'}${x(v).toFixed(1)},${y(loudnessAt(m, v) - top).toFixed(1)}`;
  }).join('');
  const grid = [];
  for (let d = 0; d >= lo; d -= 10) grid.push(`<line x1="${pad.l}" x2="${W - pad.r}" y1="${y(d)}" y2="${y(d)}" class="dc-grid"/><text x="${pad.l - 5}" y="${y(d) + 4}" text-anchor="end">${d}</text>`);
  for (const v of [1, 32, 64, 96, 127]) grid.push(`<text x="${x(v)}" y="${H - 22}" text-anchor="middle">${v}</text>`);
  const dots = m.points.map((p) => `<circle cx="${x(p.vel).toFixed(1)}" cy="${y(p.db - top).toFixed(1)}" r="3" class="dc-dot"/>`).join('');
  return `<svg class="dyn-chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="Loudness per velocity">${grid.join('')}<path d="${curve}" class="dc-curve"/>${dots}<text x="4" y="10" class="dc-cap">dB</text><text x="${(pad.l + W - pad.r) / 2}" y="${H - 4}" text-anchor="middle" class="dc-cap">MIDI velocity</text></svg>`;
}

/**
 * Loudness calibration: the player plays one key from very soft to very loud; each note's attack
 * level from the microphone is paired with its MIDI velocity and a monotone curve is fitted.
 */
async function dynCalibrate() {
  if (micBusy) return;
  const msg = $('#dyn-msg');
  const say = (h: string) => (msg.innerHTML = h);
  micBusy = true;
  stopAll();
  const ctx = await audio.ready();
  audio.setRecording(true);
  const rec = new MicRecorder();
  const offs: number[] = [];
  let sampler = 0 as unknown as ReturnType<typeof setInterval>;
  const done = () => {
    clearInterval(sampler);
    rec.stop();
    audio.setRecording(false);
    micCal = null;
    micBusy = false;
  };
  try {
    await rec.start(ctx);
  } catch (e) {
    done();
    const denied = e instanceof DOMException && (e.name === 'NotAllowedError' || e.name === 'SecurityError');
    say(denied ? 'Microphone access was refused. Allow it for this site (in MIDIWeb: iPad Settings → MIDIWeb → Microphone) and try again.' : 'This browser gives no microphone access.');
    return;
  }
  sampler = setInterval(() => offs.push(audio.perfAt(ctx.currentTime) - ctx.currentTime * 1000), 50);
  const want = 20;
  try {
    rec.clear();
    await new Promise<void>((resolve) => {
      const timeout = setTimeout(resolve, 60000);
      const show = (n: number, vel?: number) =>
        say(
          `Play <b>middle C</b> ${want} times, about once a second: start <b>as soft as you can</b> (barely sounding) and get gradually louder until the last notes are <b>as loud as you can</b>. ` +
            `<b>${n} / ${want}</b>${vel !== undefined ? ` · last velocity ${vel}` : ''}`,
        );
      show(0);
      micCal = {
        notes: [],
        vels: [],
        onNote: () => {
          const n = micCal!.notes.length;
          show(Math.min(n, want), micCal!.vels[n - 1]);
          if (n >= want) {
            clearTimeout(timeout);
            setTimeout(resolve, 800);
          }
        },
      };
    });
    const notes = micCal?.notes ?? [];
    const vels = micCal?.vels ?? [];
    const r = rec.take((t) => t * 1000);
    const off = [...offs].sort((a, b) => a - b)[offs.length >> 1] ?? 0;
    let clipped = 0;
    const points: { vel: number; db: number }[] = [];
    notes.forEach((t, i) => {
      if (i > 0 && t - notes[i - 1] < 350) return;
      const o = findOnset(r, t - off, 120, 300);
      if (!o) return;
      const lv = attackLevel(r, o.perf);
      if (lv.clipped) clipped++;
      else points.push({ vel: vels[i], db: lv.db });
    });
    done();
    const model = fitLoudness(points);
    if (!model) {
      const vs = points.map((p) => p.vel);
      say(
        points.length < 8
          ? `Only ${points.length} notes could be measured${clipped ? ` (${clipped} were too loud for the microphone — move the iPad a bit away from the piano)` : ''}. Leave about a second between notes and try again.`
          : vs.length && Math.max(...vs) - Math.min(...vs) < 40
            ? `The velocities only went from ${Math.min(...vs)} to ${Math.max(...vs)}. Start softer and end louder, then try again.`
            : 'The loudness hardly changed between soft and loud notes. Is the piano playing through its own speakers? Try again in a quieter room.',
      );
      return;
    }
    settings.loudness = model;
    await saveSettings();
    renderSettings();
    $('#dyn-msg').innerHTML = `<b>Saved.</b> ${loudnessSummary()}${clipped ? ` ${clipped} very loud notes overloaded the microphone and were left out.` : ''}`;
  } catch (e) {
    done();
    say(`Calibration failed: ${e instanceof Error ? e.message : String(e)}.`);
  }
}

// ---------------------------------------------------------------- boot

async function loadState() {
  users = await store.loadUsers();
  settings = store.enableNewFamilies(await store.loadSettings(uid()), FAMILIES.map((f) => f.id));
  applyKeyboardSetting();
  skill = await store.loadSkill(uid());
  lib = await store.loadLibrary(uid());
  flash = await store.loadFlash(uid());
  if (ideas) {
    ideas.leave();
    await ideas.load();
    if (currentTab === 'ideas') ideas.render();
  }
  // Replace unfinished exercises made by older generators (random-root chord drills, one-key rhythms).
  const stale = new Set(
    lib.items
      .filter(
        (i) =>
          i.status === 'learning' &&
          i.masteredAt === undefined &&
          ((i.family === 'chords' && i.params?.key === undefined) || (i.family === 'rhythm' && i.params?.melody === undefined)),
      )
      .map((i) => i.id),
  );
  if (stale.size) {
    lib.items = lib.items.filter((i) => !stale.has(i.id));
    const b = lib.session.block;
    if (b) b.slots = b.slots.map((id) => (id && stale.has(id) ? null : id));
  }
  runs = await store.allRuns(uid());
  midi.inputId = settings.inputId;
  midi.outputId = settings.outputId;
  applyMetronomeSound();
  setTheme(settings.theme);
}

async function boot() {
  await loadState();
  practiceSkeleton();
  renderUserCtl();
  for (const b of document.querySelectorAll<HTMLButtonElement>('.activity-tab')) b.onclick = () => goTab(b.dataset.view!);
  $('#midi-pill').onclick = () => showView('settings');
  document.addEventListener('input', (e) => {
    const el = e.target as HTMLInputElement;
    if (el.classList.contains('met-vol')) setMetronomeVolume(Number(el.value), el);
  });
  midi.on(onNote);
  midi.onPedal(onPedal);
  midi.onChange(() => {
    midiLabel();
    if (!$('#view-settings').hidden) renderSettings();
  });
  midiLabel();
  void midi.init(settings.metronomeSound === 'own');
  await loadNotationFonts();
  loadCurrent();
  // Redraw the score when its box changes size (window, rotation, keyboard on/off), never mid-run.
  let rt = 0;
  let lastBox = '';
  new ResizeObserver(() => {
    const w = $('#score-wrap');
    const box = `${w.clientWidth}x${w.clientHeight}`;
    if (box === lastBox || !w.clientWidth) return;
    lastBox = box;
    clearTimeout(rt);
    rt = window.setTimeout(() => {
      if (mode !== 'run' && mode !== 'countin' && !$('#view-practice').hidden) {
        drawScore();
        if (mode === 'try') showWaitGroup();
      }
    }, 150);
  }).observe($('#score-wrap'));
  $('#modal-close').onclick = () => closeModal();
  $('#modal').onclick = (e) => {
    if (e.target === $('#modal')) closeModal();
  };
  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') closeModal();
  });
  // The piano's own metronome would go on clicking after the app is gone.
  const away = () => {
    if (!pianoBeat.playing) return;
    stopAll();
    pianoBeat.stop();
  };
  addEventListener('pagehide', away);
  document.addEventListener('visibilitychange', () => document.hidden && away());
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => setTheme(settings.theme));
}

void boot();

// Small hook for automated browser checks.
(window as unknown as { __pp: unknown }).__pp = {
  newExercise: (f?: FamilyId) => (f ? practiseFamily(f) : loadCurrent()),
  startRun,
  lib: () => lib,
  item: () => item,
  next: () => mainAction(),
  midi,
  current: () => cur,
  /** Test hook: pieces and their sections. */
  pieces: () => PIECES.map((p) => ({ id: p.id, sections: sectionsOf(p) })),
  /** Test hook: show one specific variant. */
  preview: (f: FamilyId, params: Record<string, unknown>, bpm = 80) => {
    const fam = familyById(f);
    cur = { family: fam, params, ex: buildExercise(fam, params, bpm, 1), rendered: null };
    showExercise();
  },
  audio,
  t0: () => t0Perf,
  mode: () => mode,
  /** Test hook: the key of the flashcard on screen. */
  flashCard: () => fc?.card.midi ?? null,
};
