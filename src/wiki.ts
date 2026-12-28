// The Guide: every explanation in one place (the "How to play" texts of all exercise types), plus
// reference articles: scale fingering, arpeggio fingering, how runs are scored.

import { BASICS, READING, TEXT, scaleFingeringHtml, arpFingeringHtml } from './guides';
import { FAMILIES } from './engine';
import { hintLegend } from './hints';
import { fingerNumbersFigure } from './diagrams';
import { allKeys, keyLabel, type Key } from './theory';
import { CLEAN_SCORE, CLEAN_NEEDED, REVIEW_DAYS, MAX_ATTEMPTS } from './curriculum';
import type { Exercise } from './types';

export interface Article {
  id: string;
  title: string;
  group: string;
  html: string;
}

const ul = (items: string[]) => `<ul>${items.map((i) => `<li>${i}</li>`).join('')}</ul>`;
const sec = (title: string, body: string) => `<section class="g-sec"><h3>${title}</h3>${body}</section>`;

/** Major keys in circle-of-fifths order (sharps, then flats); minor keys likewise. */
const MAJOR_ORDER = ['C', 'G', 'D', 'A', 'E', 'B', 'F#', 'Db', 'Ab', 'Eb', 'Bb', 'F'];
const MINOR_ORDER = ['A', 'E', 'B', 'F#', 'C#', 'G#', 'Eb', 'Bb', 'F', 'C', 'G', 'D'];

function keysInOrder(mode: 'major' | 'minor'): Key[] {
  const all = allKeys(mode);
  const order = mode === 'major' ? MAJOR_ORDER : MINOR_ORDER;
  const name = (k: Key) => ['C', 'D', 'E', 'F', 'G', 'A', 'B'][k.tonic.letter] + (k.tonic.acc > 0 ? '#' : k.tonic.acc < 0 ? 'b' : '');
  return order.map((n) => all.find((k) => name(k) === n)).filter((k): k is Key => !!k);
}

function scaleCard(key: Key, minor: 'harmonic' | 'melodic' = 'harmonic'): string {
  const { html, figs } = scaleFingeringHtml({ key, params: { minor }, events: [] } as unknown as Exercise);
  if (!html) return '';
  // The intro sentence is the same for every key: said once above the cards.
  const body = html.replace(/^<p>Standard fingering for[^<]*<\/p>/, '');
  const id = `scale-${key.mode}-${key.tonic.letter}-${key.tonic.acc}${minor === 'melodic' ? '-mel' : ''}`;
  return `<div class="wiki-card" id="${id}">
    <h4>${keyLabel(key)}${key.mode === 'minor' ? ` (${minor})` : ''}</h4>
    ${body}
    <details><summary>Show on the keyboard</summary><div class="wiki-figs">${figs.join('')}</div></details>
  </div>`;
}

function scaleArticle(): string {
  const principles = ul([
    '<b>Two groups:</b> a scale has 7 different notes, a hand has 5 fingers, so every scale is played in two groups: <b>1-2-3</b> and <b>1-2-3-4</b>. Between the groups the hand moves to a new position.',
    '<b>Right hand going up</b> and <b>left hand going down:</b> the thumb passes <i>under</i> the hand to the next key. <b>Right hand going down</b> and <b>left hand going up:</b> the 3rd or 4th finger crosses <i>over</i> the thumb.',
    '<b>Thumbs on white keys:</b> the fingering of every scale is chosen so the thumb never plays a black key; it is short and plays awkwardly on the narrow black keys. In scales with many black keys the thumb goes on the white keys and the long fingers on the black ones.',
    '<b>The 4th finger is the landmark:</b> it plays once per octave, and once you know which note it plays, the rest follows. Learn each scale as "4th finger on …".',
    '<b>Going down</b> uses the same fingers in reverse order.',
    '<b>Two octaves or more:</b> the pattern repeats; only the outermost note may use 5 instead of the thumb (in white-key scales), so the hand does not have to cross for one last note.',
    '<b>Hands together:</b> the thumbs meet on the same note only in some scales (C, G, D, A, E major: on the tonic). Practise each hand alone until the crossings are automatic, then put them together slowly.',
  ]);
  const groups = ul([
    '<b>C, G, D, A, E major</b> (and A, E, D, G, C harmonic minor): RH 1-2-3-1-2-3-4-5, LH 5-4-3-2-1-3-2-1. The easiest pattern; learn it first.',
    '<b>B major</b> and B minor: RH like C major, LH starts on 4 (4-3-2-1-4-3-2-1).',
    '<b>F major</b> and F minor: RH 1-2-3-4-1-2-3-4 (the 4th finger plays B♭ / A♭, not the thumb), LH like C major.',
    '<b>Flat keys (B♭, E♭, A♭, D♭, G♭/F♯):</b> start with a long finger on the black tonic; the thumbs go on the white keys C and F (or the white keys that occur). Find where the thumbs go first, then the rest falls into place.',
  ]);
  const major = keysInOrder('major').map((k) => scaleCard(k)).join('');
  const minor = keysInOrder('minor').map((k) => scaleCard(k)).join('');
  const melodic = keysInOrder('minor').map((k) => scaleCard(k, 'melodic')).join('');
  return `
    <p class="g-what">How to play every major, harmonic minor and melodic minor scale: which finger goes where, where the thumb passes under and where a finger crosses over. The scale exercises use exactly these fingerings.</p>
    ${sec('The principles', principles)}
    ${sec('Patterns that repeat', groups)}
    ${sec('Major scales', `<p>One octave going up; going down uses the same fingers in reverse. Blue = thumb, orange = 4th finger.</p><div class="wiki-cards">${major}</div>`)}
    ${sec('Harmonic minor scales', `<p>The natural minor uses the same fingering as the harmonic minor of the same key, except G♯ minor in the left hand (3-2-1-3-2-1-4-3, so the thumb does not land on F♯).</p><div class="wiki-cards">${minor}</div>`)}
    ${sec('Melodic minor scales', `<p>Up with the 6th and 7th raised, down as the natural minor. Mostly the harmonic minor fingering; F♯ and C♯ minor change the right hand going up, G♯ minor the left hand coming down, so no thumb lands on a black key.</p><div class="wiki-cards">${melodic}</div>`)}`;
}

function arpArticle(): string {
  const cards = (['major', 'minor'] as const)
    .flatMap((mode) =>
      keysInOrder(mode).map((key) => {
        const { html, figs } = arpFingeringHtml({ key, params: { chord: mode === 'major' ? 'maj' : 'min' }, events: [] } as unknown as Exercise);
        return `<div class="wiki-card"><h4>${keyLabel(key)}</h4>${html}${figs.length ? `<details><summary>Show on the keyboard</summary><div class="wiki-figs">${figs.join('')}</div></details>` : ''}</div>`;
      }),
    )
    .join('');
  return `
    <p class="g-what">Fingering for triad arpeggios (root, third, fifth, octave) in every key.</p>
    ${sec('The principles', ul([
      '<b>One position per octave:</b> the hand covers root, third and fifth with fingers 1-2-3 (RH) or 5-4-2 / 5-3-2 (LH), then the thumb passes under to the next octave.',
      '<b>4 or 3 in the left hand:</b> if the third is a short reach from the root (minor third, or black keys in the way) use 4; with a wide major third on white keys 3 often fits better.',
      '<b>Black-key roots:</b> the thumb goes on the first white key of the chord (e.g. A♭ major: RH 4-1-2-4), so it never plays a black key.',
      '<b>Keep the wrist level</b> and move the arm sideways with the hand; the stretch is bigger than in a scale, so let the hand open, then close again after the thumb crossing.',
    ]))}
    ${sec('Every key', `<div class="wiki-cards">${cards}</div>`)}`;
}

function scoringArticle(): string {
  return `
    <p class="g-what">What the score after a run means, and how the app decides to go faster, slower or move on.</p>
    ${sec('The parts of the score', ul([
      '<b>Accuracy:</b> right notes. Wrong, extra and missed notes scale the whole score down: 90 % right notes means at most 90 overall.',
      '<b>Timing:</b> how close each note is to its beat. The tolerance grows with the time between notes: about ±78 ms for quarter notes at 60 BPM, ±43 ms for eighths at 60, ±17 ms for sixteenths at 120. Being consistently early or late (rushing, dragging) counts too.',
      '<b>Dynamics:</b> even exercises want an even touch; accents, crescendo or hand balance are checked when the exercise asks for them.',
      '<b>Articulation (note lengths):</b> notes of a beat or longer held for at least ¾ of their value; no holding into a rest; staccato short; slurs and legato connected.',
      '<b>Overall</b> = (timing 65 %, dynamics 20 %, articulation 15 %) × accuracy. The middle of the timing, dynamics and articulation scores is lifted a little (80 → 90), so small slips don’t sink a good run.',
      '<b>Notes after the end</b> (playing on past the last written note) and notes in the count-in are ignored.',
    ]))}
    ${sec('Tempo and mastering', ul([
      `<b>Clean run:</b> ${CLEAN_SCORE}+ overall with 90 %+ right notes. Below the target tempo a clean run moves the tempo up; at the target tempo, ${CLEAN_NEEDED} clean runs in a row master the exercise.`,
      '<b>Rough runs</b> (two in a row) lower the tempo a little; a solid run keeps it.',
      `<b>At most ${MAX_ATTEMPTS} runs</b> of one exercise per visit (15 for very short ones); it comes back later.`,
      `<b>Mastered exercises</b> come back for review after ${REVIEW_DAYS.join(', ')} days (then every 30).`,
      '<b>Your level</b> per exercise type rises with mastered exercises and good runs and falls with struggles. "Too easy" / "Too hard" move it by 0.3 at once.',
    ]))}
    ${sec('While playing', ul([
      'Notes turn green (fine), orange (early, late, too loud/soft, too short/long) or red (missed); a symbol shows what was wrong and fades out (see “Symbols while playing”).',
      'Wrong and extra notes leave a small red marker ("×E4", "+E4") where they happened, until the next run.',
    ]))}`;
}

let cache: Article[] | null = null;

/** All articles, grouped: getting started, reference, then one per exercise type by category. */
export function articles(): Article[] {
  if (cache) return cache;
  const out: Article[] = [
    { id: 'basics', title: 'Piano basics', group: 'Getting started', html: `<p class="g-what">Posture, hand shape and the finger numbers used everywhere in this app.</p>${BASICS}<div class="wiki-figs">${fingerNumbersFigure()}</div>` },
    { id: 'reading-notes', title: 'Reading the notes', group: 'Getting started', html: `<p class="g-what">Where the notes are on the staff, note values and counting.</p>${READING}` },
    { id: 'symbols', title: 'Symbols while playing', group: 'Getting started', html: `<p class="g-what">While you play, symbols at the notes show what was wrong. One, two or three arrowheads, chevrons or blocks mean slightly, clearly or far off.</p>${hintLegend()}<p>Time runs from left to right, as in the notes: the upright line is the beat, and the arrow shows on which side of it you played. For note lengths the line is the end of the note. Several symbols of one kind in red are several notes at once.</p><p>Brackets and markers for early and late stay in the score; after the run they show the average of all repetitions, so what is left there happened again and again. The other symbols fade.</p>` },
    { id: 'scoring', title: 'How runs are scored', group: 'Getting started', html: scoringArticle() },
    { id: 'scale-fingering', title: 'Scale fingering', group: 'Reference', html: scaleArticle() },
    { id: 'arpeggio-fingering', title: 'Arpeggio fingering', group: 'Reference', html: arpArticle() },
  ];
  for (const f of FAMILIES) {
    const t = TEXT[f.id];
    if (!t) continue;
    out.push({
      id: `family-${f.id}`,
      title: f.name,
      group: f.category === 'Coordination' ? 'Rhythm' : f.category,
      html: `<p class="g-what">${t.what}</p>${sec('How to play it', ul(t.how))}${sec('Watch out for', ul(t.mistakes))}${sec('How to practise', ul(t.practise))}`,
    });
  }
  cache = out;
  return out;
}
