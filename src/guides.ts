// "How to play" guides: technique explanations, the fingering for this exact exercise, and figures.
import { pieceById } from './pieces';
import type { Exercise, FamilyId, Hand } from './types';
import { scaleTable } from './fingering';
import { arpFinger, arp7Finger, arpRoot } from './fingering';
import { keyboardFigure, fingerNumbersFigure, type Mark, type Arc } from './diagrams';
import { scaleDegree, midiOf, pitchName, addInterval, type IntervalName } from './theory';

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
const ul = (items: string[]) => `<ul>${items.map((i) => `<li>${i}</li>`).join('')}</ul>`;
const sec = (title: string, body: string) => `<section class="g-sec"><h3>${esc(title)}</h3>${body}</section>`;

export interface GuideHtml {
  html: string;
}

export const BASICS = ul([
  '<b>Finger numbers:</b> thumb = 1, index = 2, middle = 3, ring = 4, little finger = 5, in both hands. The small numbers above or below the notes are these fingers.',
  '<b>Sitting:</b> bench high enough that your forearms are level with the keys; sit on the front half, far enough back that your elbows are slightly in front of your body.',
  '<b>Hand shape:</b> fingers gently curved as if holding a ball; play on the fingertips, the thumb on its outer corner. The wrist stays roughly level with the hand, not dropped below the keys.',
  '<b>Relaxed weight:</b> a key needs very little force; let the weight of the arm do the work and release after each note. Tension is the main reason for uneven tone and fatigue.',
]);

/** Extra help for beginner exercises: reading notes and note values. */
export const READING = ul([
  '<b>Right hand reads the treble clef</b> (the upper staff). Middle C (C4) sits on a short extra line just below the staff. Going up: D hangs below the bottom line, E is on the bottom line, F in the first space, G on the second line, then A, B, and C5 in the third space.',
  '<b>Left hand reads the bass clef</b> (the lower staff). C3 is in the second space from the bottom; middle C is on a short extra line just above the staff. Lines from the bottom: G, B, D, F, A; spaces: A, C, E, G.',
  '<b>Note values:</b> a hollow note without a stem (whole note) lasts 4 beats, a hollow note with a stem (half note) 2 beats, a filled note with a stem (quarter note) 1 beat. A rest is silence of the same length: lift the finger.',
  '<b>Counting:</b> every bar has 4 beats. Count “1 2 3 4” out loud with the clicks and hold each note until its last count is over.',
  '<b>Everything here is in C major:</b> only white keys. The small number above or below a note tells you which finger to use.',
]);

// ---------------------------------------------------------------- per-family text

export const TEXT: Record<FamilyId, { what: string; how: string[]; mistakes: string[]; practise: string[] }> = {
  scale: {
    what: 'Scales train the thumb crossing, evenness and the standard fingering patterns that recur in most music.',
    how: [
      'A scale has 7 notes but a hand has 5 fingers, so the hand plays the scale in two groups: fingers 1-2-3 and 1-2-3-4. Between the groups the hand moves to a new position.',
      '<b>Right hand going up:</b> after 3 (or 4) the thumb passes <i>under</i> the hand to the next note. <b>Going down:</b> the 3rd (or 4th) finger crosses <i>over</i> the thumb.',
      '<b>Left hand is the mirror image:</b> going up, 3 or 4 crosses over the thumb; going down, the thumb passes under.',
      'Start moving the thumb toward its next key as soon as the 2nd finger plays, so it is already waiting there. The elbow drifts slightly with the hand; the wrist does not twist or jump.',
      'Anchor: the 4th finger is used <b>once per octave</b>. Knowing where the 4th goes in each key is the quickest way to remember the fingering.',
      'In scales starting on black keys the thumb only ever plays white keys, which is why those fingerings start on 2, 3 or 4.',
      'Contrary motion uses the same fingering in each hand, so the thumbs (and the 3rds) meet at the same time: a good self-check.',
      'Russian pattern: two octaves up in parallel, then the hands split apart in contrary motion, come back to the middle, continue up, and mirror the whole thing on the way down. The fingering never changes; only the direction does.',
    ],
    mistakes: [
      'An accent or a tiny gap every time the thumb plays (the "thumb bump"). Listen for it; the chart after a run shows it as spikes.',
      'Turning the wrist or lifting the elbow to make room for the thumb.',
      'Using finger 5 in the middle of a scale. 5 only appears at the top (RH) or bottom (LH) of the whole run.',
    ],
    practise: [
      'Hands separately first. Say the finger numbers where the hand changes position until it is automatic.',
      'Staccato: short bounce from the wrist, fingers close to the keys. Crescendo: add arm weight gradually, never by hitting harder with the fingers.',
    ],
  },
  arpeggio: {
    what: 'Arpeggios are broken chords over several octaves: the same thumb crossing as in scales, but over bigger distances.',
    how: [
      'Each octave is one hand position covering the chord: the hand is open, stretched across a third and a fourth.',
      'The thumb travels further than in a scale. Let the forearm move sideways and carry the hand; the thumb only prepares the key, it should not stretch to reach it.',
      'Rules behind the fingering: the thumb plays white keys (except in F♯ major and E♭ minor, which have none); finger 5 is only used for the very top note (RH) or the very bottom note (LH).',
      'Groups of four: with a three-note chord the accent lands on a different note (and finger) each beat. It forces every finger, not just the thumb, to carry an accent.',
      'Dominant 7ths are played on the dominant of the key (G7 in C major) and diminished 7ths on the leading note of the minor key (G♯°7 in A minor), so every note belongs to the key signature.',
    ],
    mistakes: [
      'Twisting the wrist sideways to get the thumb under. Move the whole forearm instead.',
      'Accenting the thumb automatically. In groups of four the accent must follow the beat, not the thumb.',
    ],
    practise: [
      'Play the chord as a block first (all notes at once) to feel the hand shape, then break it up.',
      'Practise just the crossing: the last two notes of one octave and the first of the next, back and forth.',
    ],
  },
  thumbUnder: {
    what: 'This isolates the thumb movement that scales and arpeggios depend on.',
    how: [
      'The hand stays in place; only the thumb moves, from its base joint near the wrist, sliding under the palm to the next key.',
      'The further the crossing (under 2, 3, 4, then 5), the more the thumb has to travel. Under 5 is an extreme stretch, so go slowly there.',
      'Keep the wrist level and quiet. If the wrist rotates or lifts, the thumb is not doing the work.',
      'Left hand: the thumb passes under on the way <i>down</i> (the notes in the score descend).',
    ],
    mistakes: ['Lifting the wrist or rolling the hand to make room.', 'An accent on the thumb note.'],
    practise: ['Go as fast as stays even, then a little slower than that. Speed comes from relaxation, not effort.'],
  },
  thirds: {
    what: 'Thirds train two fingers playing together with an even sound and a connected (legato) line.',
    how: [
      'Fingers 1-3 and 2-4 alternate (right hand: lower note first). Going up, the thumb passes under 2; going down, 2 crosses over the thumb.',
      'A perfect legato in both voices is not possible at the crossing. The line played by the thumb (lower in the right hand, upper in the left) stays connected; the other one lifts there for a moment.',
      'Both notes of each third must sound exactly together. Drop them with the same impulse from the arm, not two separate finger strokes.',
      'Left hand: the pairs mirror (lower note with 3 or 4, upper note with 1 or 2).',
    ],
    mistakes: ['One note of the pair arriving early ("spread").', 'Lifting both notes before the next third sounds.'],
    practise: ['Play the thirds as single notes first (upper voice only, legato), then add the lower voice.'],
  },
  ricochet: {
    what: 'Repeated notes and chords from the wrist: the motion behind fast repeated chords and octaves.',
    how: [
      'Hand frame fixed for the sixth: thumb on the lower note, 4 or 5 on the upper one (right hand; left hand 5/4 on the lower, thumb on the upper).',
      'The impulse is a small, loose bounce from the wrist, like dribbling a ball. Fingers stay firm but don\'t push; the forearm stays relaxed.',
      'For the fast middle notes, make the same bounce smaller and stay close to the keys.',
    ],
    mistakes: ['Playing the repetitions with the fingers.', 'Shoulders and upper arm tensing as the speed goes up.'],
    practise: ['Shake the hand loose between repetitions. If the forearm burns, stop: that is tension, not training.'],
  },
  octaves: {
    what: 'Octave scales build the wrist and forearm motion used for octave passages.',
    how: [
      'Thumb and 5th finger form a fixed frame (many pianists use 4 on black keys); the inner fingers stay relaxed and out of the way.',
      'The wrist leads each octave with a small down-up motion; the forearm moves the frame along the keyboard.',
      'Release the stretch between notes. Holding the hand open the whole time is what makes octaves tiring.',
    ],
    mistakes: ['Locking the hand open.', 'The lower or upper note sounding late.'],
    practise: ['Slow, with a deliberate drop-and-release on each octave, then smaller motions as the tempo goes up.'],
  },
  trill: {
    what: 'Trills train fast, even alternation between two fingers.',
    how: [
      'The fingers move from the knuckle joint and stay close to the keys; lift only as much as needed.',
      'A slight rocking (rotation) of the forearm helps, especially with the weaker pairs 3-4 and 4-5.',
      'Each burst ends on a held note: that stop is where the hand relaxes before moving to the next position.',
      'Hands together (RH 1-2 with LH 5-4 etc.): both hands must strike exactly together; the app measures the gap.',
    ],
    mistakes: ['Pressing harder to go faster.', 'The two notes uneven in loudness (the stronger finger dominates).'],
    practise: ['Short bursts at high speed with full relaxation work better than long slow trills.'],
  },
  rotation: {
    what: 'Forearm rotation: turning the forearm like a door key to play two notes in alternation (as in Alberti basses, broken octaves and tremolos), instead of lifting the fingers.',
    how: [
      'The two notes alternate in even eighths. The forearm rocks between them; the fingers stay close to the keys and barely lift.',
      'Small motion, relaxed wrist: the sound should be full but not harsh.',
      'Wider intervals (fourths, fifths) need more rotation; keep the hand in its five-finger position.',
    ],
    mistakes: ['Lifting the fingers instead of rotating.', 'A stiff wrist: the rotation turns into a shake from the elbow.', 'Uneven eighths (the thumb note louder or longer).'],
    practise: ['Exaggerate the rotation at first, then make it smaller until it is barely visible.'],
  },
  independence: {
    what: 'Holding one finger down while the others play: needed constantly in polyphonic music (Bach and much more).',
    how: [
      'Press the held key just enough to keep it down. No more pressure than that, or the tension spreads to the other fingers.',
      'The other four move from the knuckles, as independently as possible.',
      'Holding 3 or 4 is the hardest because those fingers share tendons. Go slower there.',
    ],
    mistakes: ['The held key coming up (the app checks this).', 'The whole hand tensing.'],
    practise: ['Very slow and relaxed. If it hurts, stop. This exercise is effective in small doses.'],
  },
  slurs: {
    what: 'The two-note slur gesture: strong-weak, connected, then a lift. It appears everywhere in classical music.',
    how: [
      '<b>Drop:</b> let the arm weight fall into the first note, with the wrist dipping slightly.',
      '<b>Roll:</b> the wrist rises as you move onto the second note, which comes out softer.',
      '<b>Lift:</b> the second note ends short as the wrist comes up and off the key.',
      'Down-up, one motion per slur. The first note is louder, the second softer and shorter.',
    ],
    mistakes: ['Both notes the same loudness.', 'A gap between the two notes (they should connect, then lift).'],
    practise: ['Say "down-up" for each slur. The app scores the dynamic shape and the short second note.'],
  },
  chords: {
    what: 'Reading and placing chord voicings quickly and accurately.',
    how: [
      'Look at the whole shape before you play: lowest note, top note, and the intervals between them.',
      'Shape the hand in the air on the way to the chord, then land all fingers together.',
      '<b>Right-hand triads:</b> root position 1-3-5, first inversion 1-2-5, second inversion 1-3-5. <b>Left hand:</b> root position 5-3-1, first inversion 5-3-1, second inversion 5-2-1.',
      '<b>Four-note chords:</b> 1-2-3-5 when the widest gap is at the top, 1-2-4-5 when it is in the middle.',
      '<b>Shell voicing:</b> left hand root + 3rd or root + 7th; the right hand adds the other guide tone and a colour note (9th or 13th).',
      '<b>Rootless A/B voicings:</b> 3-5-7-9 (A) or 7-9-3-5 (B) above the bass. Alternating A and B makes the voices move by step.',
      '<b>Drop-2:</b> a close four-note chord with the second voice from the top dropped an octave (here: into the left hand).',
      'With "closest inversion" the app picks the voicing nearest the previous one: notice which notes stay and which move by a step.',
    ],
    mistakes: ['Notes arriving at different times (rolled chord).', 'Looking down at each finger instead of reading the shape.'],
    practise: ['Name the chord, then play it, then say which tones are on top. Speed comes from recognising shapes.'],
  },
  progression: {
    what: 'Chord progressions in context, from simple cadences to jazz substitutions.',
    how: [
      'Read the Roman numerals below the bass staff: they tell you each chord\'s function in the key.',
      'Voice leading: keep common tones and move the other voices by the smallest step. The written voicings already do this; feel how little the hands move.',
      'In ii–V–I the 7th of each chord falls a step to the 3rd of the next. Those guide tones are the backbone of jazz harmony.',
      'Secondary dominants (V7/x), tritone subs (♭II7) and backdoor progressions (iv–♭VII7–I) all resolve into the chord that follows them; listen for that pull.',
      'Free voicing: only symbols are shown. Include 3rd and 7th (and written tensions); root and 5th are optional.',
      'Charleston comping: chord on beat 1 (long) and on the "and" of 2 (short, accented).',
    ],
    mistakes: ['Jumping the whole hand between chords instead of moving single voices.', 'Late chord changes. Look ahead while the current chord sounds.'],
    practise: ['Play the bass line alone first, then the right hand alone, then together.'],
  },
  rhythm: {
    what: 'Reading rhythms and keeping time, independent of pitches.',
    how: [
      '<b>Five-finger position:</b> each finger gets its own key and the hand does not move. Right hand: thumb on the tonic up to 5 on the fifth note; left hand: 5 on the tonic up to the thumb on the fifth note. The finger numbers in the score tell you which finger plays.',
      'Count the subdivisions out loud: eighths "1 & 2 &", sixteenths "1 e & a", triplets "1-trip-let".',
      'Rests are part of the rhythm: release on time.',
      'With a left-hand pulse, the LH is your metronome. Keep it absolutely steady and fit the right hand on top.',
      'Polyrhythm 3:2: the hands meet on the beat; the RH notes fall at 0, ⅓, ⅔ and the LH at 0, ½. Say "nice cup of tea" (nice = together, cup = RH, of = LH, tea = RH).',
      'Polyrhythm 4:3: RH sixteenths against LH triplets. Practise each hand with the click until it is automatic, then combine slowly.',
    ],
    mistakes: ['Rushing after rests.', 'Making the LH follow the RH rhythm.'],
    practise: ['Tap the rhythm on your lap with the metronome before playing it.'],
  },
  piece: {
    what: 'A real piece from the teaching repertoire, learned one section (about 8 bars) at a time; when every section is mastered, the whole piece follows.',
    how: [
      '<b>Hands separately first.</b> Use Try it: the app waits for each note, so you can work out the notes and the fingering at your own pace.',
      '<b>Fingering:</b> black numbers are the editor’s; grey ones are suggested by the app (worked out from comfortable hand spans, avoiding the thumb on black keys and needless crossings). If your hand prefers another finger somewhere, change it, but keep it consistent: the same passage with the same fingers every time is what makes it reliable.',
      '<b>Slow and clean</b> beats fast and patchy: the practice tempo starts below the marked tempo and rises with clean runs.',
      '<b>Phrases:</b> listen for where the melody breathes (usually every 2 or 4 bars) and shape it with a slight swell and release.',
    ],
    mistakes: ['Practising only from the beginning: the later sections stay weak.', 'Changing fingering from run to run.'],
    practise: ['The hardest bar alone, very slowly, a few times, then the section again.', 'When the whole piece comes: keep the tempo steady through the joins between sections.'],
  },
  canon: {
    what: 'A canon: one hand plays a tune and the other plays the same tune a little later, like a round. Both hands stay in a five-finger position.',
    how: [
      '<b>Learn the tune first</b> in the leading hand alone, then in the following hand alone (Try it).',
      '<b>Together:</b> the leader starts alone; when the follower comes in, keep listening to the leader. The hands play different notes at the same time, but each one is simple.',
      'Same tune, two hands: the finger numbers are mirrored (right hand thumb on the lowest note, left hand pinky on the lowest note).',
      'A later entry (half a bar, one beat) makes the hands overlap more, which is harder. At the fifth the follower plays the tune a fifth lower.',
    ],
    mistakes: ['The follower copying the leader’s timing instead of the beat.', 'One hand much louder: balance them so both lines are heard.'],
    practise: ['Sing or hum the tune while playing the follower’s part.', 'Slow the tempo down rather than stopping when the hands get confused.'],
  },
  mirror: {
    what: 'Both hands play one tune together: in parallel (an octave apart) or mirrored in contrary motion, where both hands use the same finger numbers.',
    how: [
      '<b>Contrary motion</b> is the natural one for the hands: both thumbs start on the tonic and the same fingers play at the same time, moving outwards and inwards.',
      '<b>Parallel motion</b> moves both hands in the same direction, but the fingers differ (right thumb, left pinky on the low end), which needs more attention.',
      'With alternating phrases, look ahead to the phrase change: the left hand switches direction every two bars.',
    ],
    mistakes: ['Fingers following the other hand’s finger numbers in parallel motion.', 'Uneven sound between the hands.'],
    practise: ['Say the finger numbers out loud in contrary motion: they are the same for both hands.'],
  },
  modal: {
    what: 'Folk-like tunes in the old modes over a drone or an ostinato in the left hand, as in Bartók’s Mikrokosmos. Each mode is a major or minor scale with one note changed, and that note gives the colour.',
    how: [
      '<b>Dorian</b>: minor with a major sixth. <b>Phrygian</b>: minor with a half step above the tonic. <b>Lydian</b>: major with a raised fourth. <b>Mixolydian</b>: major with a lowered seventh. <b>Aeolian</b>: natural minor.',
      'The key signature belongs to the parent major scale (D Dorian has no sharps or flats: it uses the C major scale from D).',
      '<b>Left hand</b>: the drone (tonic and fifth) stays soft and even, the pinky on the low tonic and the thumb on the fifth. The ostinato (tonic, fifth, octave, fifth) uses 5-2-1-2 and never changes.',
      '<b>Right hand</b>: five-finger position on the notes shown; the melody sings above the drone.',
    ],
    mistakes: ['The drone louder than the melody.', 'The ostinato speeding up when the melody gets busy.'],
    practise: ['Play the left hand alone until it runs by itself, then add the melody.', 'Listen for the mode’s special note against the drone.'],
  },
  meter: {
    what: 'Bulgarian rhythms, as in the last pieces of Mikrokosmos: bars of 5, 7 or 9 eighth notes, grouped in twos and threes (7/8 = 2+2+3, for example). The groups are uneven on purpose.',
    how: [
      '<b>Count in eighths, grouped:</b> 7/8 (2+2+3) is “1-2, 1-2, 1-2-3”. The metronome clicks on the first eighth of every group, with an accent at the start of the bar.',
      '<b>Short and long beats:</b> a group of two is a short beat, a group of three a long one. Feel the music walking with a limp; do not even it out into a regular meter.',
      '<b>Accent</b> the first note of each group a little; that makes the grouping audible.',
      'With a left-hand pulse, the left hand plays exactly on the group starts: it is your built-in metronome.',
    ],
    mistakes: ['Turning 3+2 into 2+2 or 3+3 (rushing or dragging the long group).', 'Counting quarter notes: count eighths.'],
    practise: ['Clap and count the groups out loud before playing.', 'Slow tempos tick every eighth softly inside the groups.'],
  },
  flashcards: {
    what: 'Note flashcards: one written note at a time, no metronome. Press its key and the next one appears at once; it keeps going until you press Stop (every 20 cards are saved as one run). The aim is to know every note by heart, not to work it out.',
    how: [
      '<b>Exactly that key:</b> the note in its octave, not just the letter name. Middle C is the C in the middle of the keyboard.',
      '<b>Accuracy first.</b> A right key goes straight to the next card; a wrong key stops you: the right key is marked and you press it to go on. Speed adds a little to the score (up to 10 points), so do not guess.',
      '<b>It starts with four notes:</b> middle C in both clefs, the treble G and the bass F. A new note joins only when you answered every note in the set right three times in a row, each within 3 seconds.',
      '<b>Then outwards:</b> C5 and C3, the rest of both staves, notes on ledger lines, sharps and flats, up to all 88 keys. A new note is shown once with its name and key.',
      '<b>A missed note is drilled:</b> it comes back four more times in the next dozen cards, with one, one, two and then four other notes in between. Miss it again and the four repeats start over. No new note joins meanwhile.',
      '<b>Weak notes come up more:</b> every right answer in a row (within 3 s) doubles the gap before a note is due again, so notes you know well fade into the background and come back now and then; notes you often get wrong or answer slowly come up much more often.',
      '<b>No hints</b> while a card is up: the keyboard only lights up after you answered.',
    ],
    mistakes: ['Counting lines from a landmark every time: fine at first, but the goal is to see the note and know it.', 'Pressing the right letter in the wrong octave.'],
    practise: ['Say the note name as you press it.', 'Pick it in the Exercises tab for a few minutes when you want to learn notes quickly.'],
  },
  reading: {
    what: 'Sight-reading: a new tune every time, and each bar only appears while you play the one before it. You learn to read ahead and to keep going.',
    how: [
      '<b>Look ahead, not down.</b> While your hands play this bar, your eyes are already on the next one. Feel the keys instead of looking at them; a glance at the hands costs you the next bar.',
      '<b>Landmarks:</b> middle C (one ledger line below the treble staff, one above the bass staff), treble G (the line the treble clef curls around), bass F (the line between the two dots of the bass clef). Find a note by counting from the nearest landmark.',
      '<b>Read intervals, not single notes:</b> line to the next space is a step, line to the next line a skip (a third). The shape on the page is the shape under your fingers.',
      '<b>Finger numbers</b> appear only on the first note and where the hand changes position; the notes in between follow from the position.',
      '<b>Check the key signature first</b>, while the count-in runs: every F (or B…) in it is sharp (or flat) in the whole piece.',
      '<b>Never stop.</b> A wrong note is gone; a stop breaks the beat. Leave notes out if you have to, but keep counting and land on the next downbeat.',
    ],
    mistakes: ['Stopping to fix a wrong note.', 'Looking at the hands and losing your place.', 'Reading note by note instead of seeing the shape.'],
    practise: [
      'Use the count-in: read the key signature and the whole first bar before you start.',
      'If it is too fast, lower the tempo; reading at a steady slow tempo beats fast and stopping.',
    ],
  },
  coordination: {
    what: 'Two independent hands: an accompaniment pattern under a melody, with different rhythms and touches.',
    how: [
      '<b>Alberti bass</b> (low-high-middle-high): fingers 5-1-3-1, hand stays in one position, light rotation of the forearm.',
      '<b>Broken octave</b> (root-fifth-octave-fifth): 5-2-1-2.',
      '<b>Root-fifth</b>: 5 on the low root, 1 on the fifth.',
      '<b>Stride / waltz bass:</b> the low bass note and the chord in the middle register. Move the arm, not the fingers, and look at where you jump <i>before</i> you jump.',
      'Balance: accompaniment softer than the melody. With touch contrast, the left hand stays connected while the right is detached.',
    ],
    mistakes: ['The left-hand pattern speeding up or slowing down with the melody.', 'Both hands at the same volume.'],
    practise: ['Left hand alone with the metronome until it runs on autopilot, then add the right hand.'],
  },
};

// ---------------------------------------------------------------- dynamic fingering

/** Melodic minor: one table going up (raised 6th and 7th), one coming down (natural minor). */
function melodicFingeringHtml(key: Exercise['key']): { html: string; figs: string[] } {
  const up = scaleTable(key, 'up');
  const down = scaleTable(key, 'down');
  if (!up || !down) return { html: '', figs: [] };
  const upNotes = Array.from({ length: 8 }, (_, d) => scaleDegree(key.tonic, 'melodicMinor', d, 4));
  const downNotes = Array.from({ length: 8 }, (_, d) => scaleDegree(key.tonic, 'naturalMinor', 7 - d, 4));
  const cell = (f: number) => `<td class="${f === 1 ? 'thumb' : f === 4 ? 'four' : ''}">${f}</td>`;
  const table = (notes: typeof upNotes, rh: number[], lh: number[]) =>
    `<div class="scroll"><table class="fing-table"><thead><tr><th></th>${notes.map((n) => `<th>${esc(pitchName(n))}</th>`).join('')}</tr></thead>
    <tbody><tr><th>RH</th>${rh.map(cell).join('')}</tr><tr><th>LH</th>${lh.map(cell).join('')}</tr></tbody></table></div>`;
  const rev = (fs: number[]) => [...fs].reverse();
  const name = pitchName(upNotes[0]);
  const same = up.rh.join() === down.rh.join() && up.lh.join() === down.lh.join();
  const txt = ul([
    'Going up, the 6th and 7th are raised (a major scale from the 3rd note on); coming down it is the natural minor: the key signature, no accidentals.',
    same
      ? 'The fingers are the same in both directions (the harmonic minor fingering); only the keys under the 3rd and 4th fingers change.'
      : 'The fingering changes with the direction so the thumb stays on white keys: compare the two tables.',
  ]);
  const mk = (hand: Hand, notes: typeof upNotes, fs: number[], dir: string) =>
    keyboardFigure(notes.map((p, i) => ({ midi: midiOf(p), finger: fs[i], label: pitchName(p) })), hand, `${hand === 'R' ? 'Right' : 'Left'} hand, ${dir}`, []);
  return {
    html: `<p>Standard fingering for ${esc(name)} melodic minor:</p><p><b>Going up</b></p>${table(upNotes, up.rh, up.lh)}<p><b>Coming down</b></p>${table(downNotes, rev(down.rh), rev(down.lh))}${txt}`,
    figs: [mk('R', upNotes, up.rh, 'going up'), mk('R', downNotes, rev(down.rh), 'coming down'), mk('L', upNotes, up.lh, 'going up'), mk('L', downNotes, rev(down.lh), 'coming down')],
  };
}

export function scaleFingeringHtml(ex: Exercise): { html: string; figs: string[] } {
  const key = ex.key;
  if (key.mode === 'minor' && ex.params.minor === 'melodic') return melodicFingeringHtml(key);
  const t = scaleTable(key);
  if (!t) return { html: '', figs: [] };
  const type = key.mode === 'major' ? 'major' : 'harmonicMinor';
  const notes = Array.from({ length: 8 }, (_, d) => scaleDegree(key.tonic, type, d, 4));
  const names = notes.map((n) => pitchName(n));
  const row = (label: string, fs: number[]) =>
    `<tr><th>${label}</th>${fs.map((f) => `<td class="${f === 1 ? 'thumb' : f === 4 ? 'four' : ''}">${f}</td>`).join('')}</tr>`;
  const table = `<div class="scroll"><table class="fing-table"><thead><tr><th></th>${names.map((n) => `<th>${esc(n)}</th>`).join('')}</tr></thead>
    <tbody>${row('RH', t.rh)}${row('LH', t.lh)}</tbody></table></div>`;
  const thumbs = (fs: number[]) => [...new Set(fs.slice(0, 7).map((f, i) => (f === 1 ? names[i] : null)).filter(Boolean))].join(' and ');
  const four = (fs: number[]) => names[fs.slice(0, 7).indexOf(4)];
  // Over two octaves only the outer tonic can differ from the table's start finger (5 in white-key scales).
  const twoOctaves = () => {
    const parts: string[] = [];
    if (t.rh[7] !== t.rh[0]) parts.push(`RH plays the top ${names[0]} with ${t.rh[7]} and the ${names[0]} in the middle with ${t.rh[0]}`);
    if (t.lh[0] !== t.lh[7]) parts.push(`LH plays the bottom ${names[0]} with ${t.lh[0]} and the ${names[0]} in the middle with ${t.lh[7]}`);
    return parts.length
      ? `Over two octaves the pattern repeats; ${parts.join('; ')}.`
      : `Over two octaves the pattern simply repeats, the ${names[0]} in the middle and at the ends included.`;
  };
  const txt = ul([
    `<b>Right hand:</b> thumb on ${thumbs(t.rh)}; 4th finger on ${four(t.rh)}.`,
    `<b>Left hand:</b> thumb on ${thumbs(t.lh)}; 4th finger on ${four(t.lh)}.`,
    twoOctaves(),
  ]);
  const mk = (hand: Hand) => {
    const fs = hand === 'R' ? t.rh : t.lh;
    const marks: Mark[] = notes.map((p, i) => ({ midi: midiOf(p), finger: fs[i], label: names[i] }));
    const arcs: Arc[] = [];
    for (let i = 0; i < 7; i++) {
      if (hand === 'R' && fs[i + 1] === 1 && fs[i] > 1) arcs.push({ from: midiOf(notes[i]), to: midiOf(notes[i + 1]), text: 'thumb under' });
      if (hand === 'L' && fs[i] === 1 && fs[i + 1] > 1) arcs.push({ from: midiOf(notes[i]), to: midiOf(notes[i + 1]), text: `${fs[i + 1]} over` });
    }
    return keyboardFigure(marks, hand, `${hand === 'R' ? 'Right' : 'Left'} hand, going up`, arcs);
  };
  return { html: `<p>Standard fingering for ${esc(names[0])} ${key.mode === 'major' ? 'major' : 'harmonic minor'} (one octave, going up; going down uses the same fingers in reverse):</p>${table}${txt}`, figs: [mk('R'), mk('L')] };
}

export function arpFingeringHtml(ex: Exercise): { html: string; figs: string[] } {
  const chord = String(ex.params.chord);
  const tones: IntervalName[] =
    chord === 'maj' ? ['P1', 'M3', 'P5'] : chord === 'min' ? ['P1', 'm3', 'P5'] : chord === 'dom7' ? ['P1', 'M3', 'P5', 'm7'] : ['P1', 'm3', 'd5', 'd7'];
  const key = ex.key;
  const root = arpRoot(key, chord);
  const ps = [...tones.map((iv) => addInterval(root, iv)), addInterval(root, 'P8')];
  const finger = (hand: Hand, i: number) => {
    const top = i === ps.length - 1;
    const tone = (top ? 0 : i) as 0 | 1 | 2 | 3;
    return tones.length === 3 ? arpFinger(key, hand, tone as 0 | 1 | 2, i === 0, top) : arp7Finger(root, hand, tone, i === 0, top);
  };
  if (finger('R', 0) === undefined) {
    return {
      html: '<p>For 7th-chord arpeggios on a black-key root: put the thumb on the first white key of the chord and choose the other fingers so each octave uses the same pattern. Avoid the thumb on black keys.</p>',
      figs: [],
    };
  }
  const names = ps.map((p) => pitchName(p));
  const mk = (hand: Hand) =>
    keyboardFigure(ps.map((p, i) => ({ midi: midiOf(p), finger: finger(hand, i), label: names[i] })), hand, `${hand === 'R' ? 'Right' : 'Left'} hand, one octave going up`);
  const rh = ps.map((_, i) => finger('R', i)).join('-');
  const lh = ps.map((_, i) => finger('L', i)).join('-');
  return {
    html: `<p>Fingering for this arpeggio, one octave going up (${names.join(' ')}): <b>RH ${rh}</b>, <b>LH ${lh}</b>. Over two octaves the inner octave repeats; the outer finger (5 in white-key arpeggios) is only used at the very top/bottom.</p>`,
    figs: [mk('R'), mk('L')],
  };
}

/** Marks for the first few beats of a hand, with the fingers written in the exercise. */
function marksFromEvents(ex: Exercise, hand: Hand, untilBeat: number): Mark[] {
  const seen = new Map<number, Mark>();
  for (const e of ex.events) {
    if (e.hand !== hand || e.beat >= untilBeat - 1e-6) continue;
    if (!seen.has(e.midi)) seen.set(e.midi, { midi: e.midi, finger: e.finger, label: pitchName(e.pitch), kind: e.hold ? 'hold' : undefined });
  }
  return [...seen.values()].sort((a, b) => a.midi - b.midi);
}

function eventFigures(ex: Exercise, until: number, title: (h: Hand) => string): string[] {
  return (['R', 'L'] as Hand[])
    .map((h) => {
      const m = marksFromEvents(ex, h, until);
      return m.length ? keyboardFigure(m, h, title(h)) : '';
    })
    .filter(Boolean);
}

function chordFigure(ex: Exercise): string[] {
  if (ex.slots || !ex.events.length) return [];
  const first = ex.events.filter((e) => e.beat < 1e-6);
  const lh = first.filter((e) => e.hand === 'L').map((e) => ({ midi: e.midi, label: pitchName(e.pitch) }));
  const rh = first.filter((e) => e.hand === 'R').map((e) => ({ midi: e.midi, label: pitchName(e.pitch) }));
  const label = ex.labels?.[0]?.text ?? 'First chord';
  return [rh.length ? keyboardFigure(rh, 'R', `${label}: right hand`) : '', lh.length ? keyboardFigure(lh, 'L', `${label}: left hand`) : ''].filter(Boolean);
}

function thirdsFigure(ex: Exercise): string[] {
  const out: string[] = [];
  for (const h of ['R', 'L'] as Hand[]) {
    const first = ex.events.filter((e) => e.hand === h && e.beat < 1e-6).sort((a, b) => a.midi - b.midi);
    if (first.length < 2) continue;
    const [lo, hi] = [first[0], first[first.length - 1]];
    const goingDown = h === 'L' && ex.params.hands === 'contrary';
    const f = h === 'R' ? [1, 3] : goingDown ? [3, 1] : [5, 3];
    out.push(keyboardFigure([{ midi: lo.midi, finger: f[0], label: pitchName(lo.pitch) }, { midi: hi.midi, finger: f[1], label: pitchName(hi.pitch) }], h, `${h === 'R' ? 'Right' : 'Left'} hand: first third`));
  }
  return out;
}

function pairFigure(ex: Exercise, upperFinger: number): string[] {
  const out: string[] = [];
  for (const h of ['R', 'L'] as Hand[]) {
    const first = ex.events.filter((e) => e.hand === h && e.beat < 1e-6).sort((a, b) => a.midi - b.midi);
    if (first.length < 2) continue;
    const [lo, hi] = [first[0], first[first.length - 1]];
    const marks: Mark[] =
      h === 'R'
        ? [{ midi: lo.midi, finger: 1, label: pitchName(lo.pitch) }, { midi: hi.midi, finger: upperFinger, label: pitchName(hi.pitch) }]
        : [{ midi: lo.midi, finger: upperFinger, label: pitchName(lo.pitch) }, { midi: hi.midi, finger: 1, label: pitchName(hi.pitch) }];
    out.push(keyboardFigure(marks, h, `${h === 'R' ? 'Right' : 'Left'} hand frame`));
  }
  return out;
}

function pieceCredit(ex: Exercise): string {
  const pc = pieceById(String(ex.params.id));
  if (!pc) return '';
  return `<p class="g-credit">${esc(pc.title)} · ${esc(pc.composer)}${pc.opus ? `, ${esc(pc.opus)}` : ''}. Engraving from the ${esc(pc.source)}${pc.sourceId ? ` (${esc(pc.sourceId)})` : ''}${pc.typesetter ? `, typeset by ${esc(pc.typesetter)}` : ''}; ${esc(pc.licence)}.</p>`;
}

export function guideHtml(ex: Exercise): string {
  const t = TEXT[ex.family];
  let fingering = '';
  let figs: string[] = [];
  const p = ex.params;
  switch (ex.family) {
    case 'scale': ({ html: fingering, figs } = scaleFingeringHtml(ex)); break;
    case 'arpeggio': ({ html: fingering, figs } = arpFingeringHtml(ex)); break;
    case 'thumbUnder':
      figs = eventFigures(ex, Number(p.k) * 0.5, (h) => `${h === 'R' ? 'Right' : 'Left'} hand: one cycle`);
      fingering = `<p>One cycle: fingers ${Array.from({ length: Number(p.k) }, (_, i) => i + 1).join('-')}, then the thumb passes under to the next key, then back. The thumb only ever lands on white keys: in keys where the tonic or the crossing note is black, the cycle starts a step higher or lower (see the subtitle).</p>`;
      break;
    case 'trill': {
      const per = Number(p.burst) === 8 ? 2 : 1;
      figs = eventFigures(ex, per + 1, (h) => `${h === 'R' ? 'Right' : 'Left'} hand: first position`);
      break;
    }
    case 'rotation': figs = eventFigures(ex, 2, (h) => `${h === 'R' ? 'Right' : 'Left'} hand: hold (orange) and repeat`); break;
    case 'independence': figs = eventFigures(ex, 4, (h) => `${h === 'R' ? 'Right' : 'Left'} hand: five-finger position, first bar`); break;
    case 'slurs': figs = eventFigures(ex, 2, (h) => `${h === 'R' ? 'Right' : 'Left'} hand: first two slurs`); break;
    case 'ricochet': figs = pairFigure(ex, 5); break;
    case 'octaves': figs = pairFigure(ex, 5); break;
    case 'thirds':
      figs = thirdsFigure(ex);
      fingering = '<p>RH: 1-3 and 2-4 alternate (going up the thumb passes under 2, going down 2 crosses over the thumb). LH mirrored: 3-1 and 4-2 (lower note first). Each group ends on the pair that leads back down to the next group without a jump.</p>';
      break;
    case 'chords':
    case 'progression': figs = chordFigure(ex); break;
    case 'rhythm':
      if (ex.params.melody) figs = eventFigures(ex, ex.totalBeats, (h) => `${h === 'R' ? 'Right' : 'Left'} hand: five-finger position`);
      break;
    case 'coordination': figs = eventFigures(ex, ex.beatsPerBar, (h) => (h === 'L' ? 'Left hand: first bar' : 'Right hand: first bar')).slice(-1); break;
    default: break;
  }
  return `
    <div class="guide-grid">
      <div class="guide-text">
        <p class="g-what">${t.what}</p>
        ${ex.family === 'piece' ? pieceCredit(ex) : ''}
        ${p.basic ? sec('Reading the notes', READING) : ''}
        ${fingering ? sec('Fingering for this exercise', fingering) : ''}
        ${sec('How to play it', ul(t.how))}
        ${sec('Watch out for', ul(t.mistakes))}
        ${sec('How to practise', ul(t.practise))}
        <details class="g-basics"${p.basic ? ' open' : ''}><summary>Piano basics: posture, hand shape, finger numbers</summary>${BASICS}</details>
      </div>
      <div class="guide-figs">${fingerNumbersFigure()}${figs.join('')}</div>
    </div>`;
}

