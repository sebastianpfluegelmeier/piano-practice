# Piano Practice

Adaptive piano practice in the browser, driven by MIDI from a digital piano (built for a Roland FP-10).

The app hands you one random exercise at a time, aimed slightly above your current level. You try it at your own pace, then play it against a metronome. The run is scored from the MIDI data and your level goes up or down.

## Exercise families

**Technique** (after Jason Peterson's "top 10 daily exercises"):
scales (up to the Russian contrary-motion pattern), arpeggios in groups of 3 or 4, thumb-under drills (the thumb only on white keys), legato thirds, wrist ricochet sixths, octave scales (one or two octaves, with 8va), trills per finger pair, forearm rotation (two notes alternating), finger independence, two-note slurs.

**Harmony**: chord voicings (triads → shells, rootless A/B, drop-2, altered dominants) and procedurally generated progressions. Progressions are built backwards from the tonic: each chord gets a "preparer" (diatonic fifth, ii of a dominant, secondary dominant, tritone sub, backdoor, Coltrane, chromatic ii–V) depending on the level, then voiced with minimal voice movement. In free-voicing mode only chord symbols are shown and any voicing with the right guide tones counts.

**Rhythm / coordination**: rhythm reading over a steady LH pulse, polyrhythms (3:2, 4:3), and LH accompaniment patterns (Alberti, stride, waltz…) under a generated RH melody.

## Musical rules for generated material

- Chord drills are short functional progressions in one key (triads → diatonic 7ths → secondary dominants → extensions), not random chords. In minor, ii–V uses the half-diminished ii. Chromatic roots are spelled so the chord needs the fewest accidentals in the key (B7, not C♭7); voicings never show double sharps or flats; the chord symbol names what is voiced (7th-chord and drop-2 voicings drop 9ths and 13ths). Close triads in the right hand are fingered 1-3-5 / 1-2-5 / 1-3-5.
- Rhythm tunes hold one chord tone per bar or half bar over a four-bar I–IV–V–I plan, with an A A B A rhythm form; the LH plays the chord roots in a five-finger position inside the bass staff.
- Coordination: four bars ending on the tonic (I–IV–V–I, I–vi–V–I, I–ii–V–I). The left-hand chords (block, waltz, stride, Alberti) take the inversion nearest the previous one (I – IV6/4 – V6 – I) with the standard fingering; beginners and the final chord use root position, and the last bar closes on a held chord. The melody uses chord tones on the beat and passing notes in between, without tritone leaps or three repeats, and leads to the final tonic.
- Arpeggios: dominant 7ths are V7 of the major key and diminished 7ths vii°7 of the minor key, so all notes are in the key signature. In triplets a 7th-chord arpeggio ends on the beat (eighth + quarter in the last triplet).
- Fixed hand shapes have fixed fingers: octaves and ricochet sixths 1-5 (1-4 on a black outer key), legato thirds 1-3 / 2-4 alternating.
- Registers: two-octave scales and arpeggios on A, B♭ and B start an octave lower; octave scales are one octave; in two-voice drills the upper part is written stems up.
- Canons: of several candidate tunes the one with the fewest clashes against its imitation on strong beats is used; Lydian canons imitate at the octave (its fifth below would be a tritone).
- Sight-reading tunes start on a tonic-chord note and avoid tritone leaps.
- Low-interval limit: left-hand shells below C3 use root + 7th only.

## Runs

Every exercise is 1, 2, 4, 8 or 16 bars long; repetitions are 1×, 2× or 4×. Chord sequences that don't fill the bars evenly hold their last chords longer (tied across the barline).

Each run repeats short patterns back to back (up to 4×, about 30 seconds per run); exercises that already repeat a figure internally (trills, thumb-under, rotation, independence, slurs, thirds, ricochet) are played once. Each exercise is time-boxed to about 3 minutes in total (Settings → Time per exercise); if it isn't mastered by then it comes back tomorrow. The score shows one pass with repeat signs. While playing, notes turn green / orange / red and symbols appear at the notes (`src/hints.ts`). Timing is shown as a trend (`src/drift.ts`): three or more notes in a row (at least about a beat) off the same way get one bracket that grows while playing, above for the right hand or both, below for the left hand alone; a marker of its own only goes to a single note beyond 2.5× the tolerance; smaller single slips just turn orange. After the run the brackets show the average of all repetitions. The symbols: arrows left/right of a beat line for early/late, a loudspeaker with chevrons up/down for too loud/soft, a bar with missing or surplus blocks for too short/held too long, each in three strengths; ×, + and an empty note head for wrong, extra and missed notes. Timing strength is measured against the exercise's tolerance (beyond 1×, 1.6×, 2.5×). Wrong and extra notes also leave a small red marker ("×E4", "+E4") in the score where they happened, until the next run. A short note struck twice counts as an extra note, live and in the score; re-striking a held note doesn't. After a run, the one big button says **Continue** and goes straight into the next run (new exercises get a two-bar count-in).

## Guide

**Note flashcards** (Reading): one written note at a time, no metronome; press its key and the next appears. The set starts with middle C in both clefs, treble G and bass F, and grows one note at a time (only once every note is answered right three times in a row within 3 s), outwards to all 88 keys with ledger lines and sharp/flat spellings. A missed note is drilled: it comes back four times over the next 12 cards with growing gaps (another mistake starts over). Accuracy is 90 % of the score, speed up to 10 %.

**Ideas:** record from the piano to a metronome (tempo, 4/4·3/4·2/4, optional count-in bar). The notes are written down while you play: auto-quantized per beat (eighths, sixteenths or triplets, whichever fits), key detected, split into the two hands, ties over bar lines; pickups in the count-in bar are kept. Ideas are kept in a list per player, played back as played (with the pedal) or as written with the notes lighting up, re-quantized, renamed, exported as a MIDI file.

**Two practice tabs:** **Training** is the mixed rotation the app plans; **Exercises** lists every exercise type: pick one and practise only that. Each tab keeps its own place when you switch.

A fourth tab, **Guide**, collects every explanation: piano basics, reading the notes, how runs are scored, the "How to play" text of every exercise type, and two reference articles: **Scale fingering** (principles, recurring patterns, and a table plus keyboard picture for all 12 major, 12 harmonic minor and 12 melodic minor scales, both hands) and **Arpeggio fingering** (all major and minor triads). Searchable. Each "How to play" pop-up links to its article.

## Studies (in the spirit of Mikrokosmos)

Generated, original material using the techniques Bartók's Mikrokosmos is built on:
- **Canon**: one hand imitates the other one bar, half a bar or one beat later, at the octave or the fifth; later the left hand leads.
- **Mirror**: parallel motion, contrary motion with the same fingers in both hands, or alternating phrases.
- **Modal melody**: Aeolian and major first, then Dorian and Mixolydian, then Lydian and Phrygian, over a drone, a pulsing drone or an ostinato; the mode's colour note is always in the tune.

- **Odd meters**: 5/8 (2+3, 3+2), 7/8 (2+2+3, 3+2+2), 9/8 (2+2+2+3) with modal tunes, alone or over a left-hand drone or a pulse on every group. The metronome clicks on each group start (accented at the bar), with soft eighths in between at slow tempos; the score shows x/8 with beams by group.

All in five-finger positions with fingering. Exercise types that were already practised stay unlocked when new types join the unlock order.

## Pieces

Real teaching pieces (public domain, engraved by the [Mutopia Project](https://www.mutopiaproject.org)), learned section by section (8 bars, 4 in short pieces), then as a whole piece. A new piece is chosen close to the player's level (at most 0.6 above it). Before the first piece run, that level comes from the player's measured levels in the other exercise types, not the default. Sections of a piece above the player's level are built up a little at a time (the additive method): bars 1–2, then 1–4, 1–6, 1–8 (4 bars at a time for short bars); well above the level, each new chunk is first played right hand alone and left hand alone. Practice starts below the marked tempo and works up to it. Credits (source, typesetter, licence) are shown in each piece's guide. Clef changes, pickups, ties, triplets, fingerings and two-voice passages are kept.

**Fingering.** Every note has a finger number: the editor's where the source prints one (black), otherwise a suggestion (grey). Suggestions come from `tools/pieces/fingering.py`, a dynamic-programming search per hand over all fingerings with a hand-span cost model after Parncutt et al. (1997): comfortable/practical spans per finger pair, thumb crossings (cheapest under 3), the thumb and finger 5 on black keys, weak fingers, the same finger on different keys, fingers skipped on a step, and hand-position changes over three notes. A leap can instead be taken as a hand shift, priced by how far the hand travels. The editor's numbers are fixed points. It reproduces the standard fingerings of the common scales, Alberti bass and five-finger melodies; for real pieces it is a sensible default, not an edition (with the editors' numbers hidden it picks the editor's finger about half the time at the spots editors mark). The TypeScript port (`src/fingermodel.ts`, used for generated exercises) is tested to give the same result on every note of every piece. By default the score shows a finger only on the first note and where the hand changes position (Settings: "every note" shows all).

Repertoire (52 pieces): the Notebook for Anna Magdalena Bach (minuets, marches, polonaises, musettes), Burgmüller Op. 100 (17 of the 18 Études), Czerny Op. 821 (Eight-Measure Exercises 1–13, 15–18), Clementi Sonatina Op. 36 No. 1 (all three movements), Haydn Sonata Hob. XVI:28 (II and III). Left out because the converter can't represent them faithfully yet: Burgmüller No. 7 and Beethoven WoO 82 (triplets that don't fill a whole beat), Czerny No. 14 (tuplets of 10), Czerny No. 19 (score didn't extract), Bartók (quintuplets).

Data: `src/data/pieces.json`, made with `tools/pieces/` (LilyPond prints every engraved note through `listener.ly`, `convert.py` turns that into the app's format; `catalogue.json` sets grade and tempo per piece).

## Sight-reading

A new tune every run, never repeated. Before Start only the clefs and key signature are visible; during the count-in the first bar appears, and each next bar appears while the one before is being played. Stages: right hand only, C major, steps, whole/half/quarter notes inside the staff at ~50 BPM → left hand → the whole staff, skips, one more sharp or flat per stage, eighths → ledger lines, leaps, 8 bars → both hands. Reading speed is capped per stage. Listen and Try it show everything, but Start always deals a fresh tune.

## Players and starting levels

Several players can share one device; each has their own levels, exercises, runs and practice settings (MIDI, latency, sound and theme are per device). The top bar shows the current player (a dropdown once there are several) and a **+** to add one. Players can be renamed and deleted (type "delete" to confirm) in Settings → Players. The export contains every player.

A new player picks where to start. These are starting points on one path, not separate modes:

- **Beginner**: a foundation track. Whole, half and quarter notes only, C major (no sharps or flats), both hands between C3 and about C5, 60–80 BPM, one hand at a time at first. Starts with rhythm tunes, scales and two-chord sequences; coordination, arpeggios and progressions unlock after 3, 6 and 9 masteries. After 15 mastered beginner exercises the player moves on to the intermediate exercises.
- **Intermediate**: the normal track below (the original starting point). It counts as advanced once every type is unlocked.
- **Advanced**: everything unlocked, starts at stage 3 of every type (more keys, hands together, staccato and dynamics), levels start at 3.0.

## Practice flow

- **Keep going:** at the start of a run's last bar the app scores what has been played so far. At 75+ (and if the exercise is not finished by this run) a badge says "Continuing", and the next run starts right after this one, without a count-in and at the tempo this run leads to. Up to 3 runs in a row; the result shows all of them and their average. Messing up the last bar does not stop it. Stop keeps the runs already played; stopping to play ends the chain after about two beats. Can be turned off in Settings.

- **Challenge** (Settings → Practice, per player): Relaxed (the original pace: target +0.3 above the level, a stage per 2 masteries, a new type per 3), **Challenging** (default: +0.7, a stage per mastery, a type per 2, levels move 1.4× faster) or Tough (+1.1, 1.5 stages per mastery, a type per mastery, 1.8×).

## Timing and latency

- **Metronome on the piano** (Settings → Metronome sound). Besides this device there are two choices:
  - **Its own metronome**: the one built into the FP-10, driven with the undocumented SysEx messages of Roland's app (`src/pianometro.ts`). It keeps the beat itself, so the app starts it once (60 ms ahead) and takes the time from the moment the message was sent; a following run just goes on, and a new tempo is set on its first beat without stopping. After each switch the app asks the piano whether it is on. If nearly all notes fit but are shifted by the same large amount, the run is moved to where the clicks must have been (`src/sync.ts`). Settings → timing shows a log. Used for exercises, count-in and Ideas recordings. It plays 2 to 6 beats per bar. For the soft clicks between the beats (up to 75 BPM, when the whole run has the same subdivision) it runs two or three times as fast in 2/4 or 3/4, so its accent marks the beats, and the app changes its volume halfway between the clicks; eighth-note meters use the high note. If the piano does not answer or SysEx is refused, the high note takes over for that run.
  - **High note**: a very high note in the tone selected on the piano, sent when due and without timestamps. The FP-10 stays silent on the GM2 drum channel.
- The metronome volume slider sits next to the tempo on the exercise screen (also in Ideas and Settings) and works during a run; for the piano's own metronome it sets the piano's ten volume steps before every run and whenever it is moved.
- Each metronome sound has its own latency. Playback goes to channel 4 on Roland pianos, which is the tone selected on the FP-10.

- **Latency calibration with the microphone** (Settings → Calibrate with microphone): the iPad records the metronome clicks (output + microphone delay; for the piano's own metronome eight starts at different tempos), then a few piano notes together with their MIDI timestamps (microphone delay − MIDI delay). The difference is the latency, and the microphone's own delay cancels out, so how precisely you play doesn't matter. Needs the speakers of the iPad (if it clicks) and the piano (no headphones). The tap calibration is still there as a fallback.
- **Loudness calibration** (Settings → Dynamics): play middle C 20 times from as soft as possible to as loud as possible; the microphone level of each attack is paired with its velocity and a monotone curve is fitted. Dynamics (evenness, accents, live "too loud/soft") are then judged on how loud notes actually sound on this piano rather than on raw velocity.
- Timing, dynamics and articulation scores use a gentle curve (80 → 90, 60 → 79); accuracy (mistakes) is not curved.
- The audio and system clocks are mapped with the median of many readings (a single reading right after audio starts can be 10–20 ms off).
- Note lengths (in Articulation): unmarked notes of a beat or longer must sound for at least 75 % of their value (the sustain pedal counts, except in hold exercises); a note followed by a rest of half a beat or more must not be held into it (more than a third of a beat, at least 150 ms); staccato notes at most 60 % of their value; held notes nearly to the end. Shorter unmarked notes followed by another note are free. While playing, a symbol shows too short / held too long.
- Timing tolerance: 7 % of the time between notes (at most a beat) + 8 ms, 15–110 ms: ~78 ms for quarters at 60 BPM, ~43 ms for eighths at 60, ~17 ms for sixteenths at 120. Up to 75 BPM a soft tick sounds between the metronome clicks.
- A run ends right after its last note, not at the final barline.

## What comes next

- **Blocks of 3** exercises from one type; blocks rotate technique → harmony → rhythm/coordination.
- **Repeat until mastered**: an exercise starts at 90 % of its target tempo. A clean run (90+) moves it ~6 % faster; a solid run (70–89) keeps the tempo; only two rough runs in a row (below 70) slow it down ~5 %. Two clean runs in a row (90+) at full tempo = mastered. At most 10 runs per visit (15 if a run is under 12 s) and about 3 minutes of playing; a clean run of 95+ below full tempo jumps straight to full tempo, so three excellent runs master an exercise.
- **Spaced review**: mastered exercises come back after 1, 3, 7, 14 and 30 days (then every 30). A review needs one clean run at full tempo; a miss sends it back to learning. At most one review per block, as the warm-up.
- **Gradual unlocking**: you start with scales, thumb under, chord voicings and rhythm; one more type unlocks per 3 mastered exercises (or tick "unlock all" in Settings).
- **Learning path inside a type**: keys open along the circle of fifths (2 at first, +1 per mastered exercise); one hand before hands together, legato before staccato, triads before 7th chords, simple rhythms before polyrhythms (a new stage every 2 masteries).
- Chord drills and progressions start with 2–3 chords and grow to 4, 6 and 8; chord roots start with C, G and F and widen along the circle of fifths.
- Levels change when an exercise is mastered, parked or reviewed, not on every repeat.

## How to play

Every exercise has a "How to play" pop-up (opens automatically the first time you meet a type): what it trains, the fingering for the exact exercise (scale and arpeggio fingering tables and keyboard diagrams), how to play it, common mistakes and how to practise. Standard fingerings are also printed in the score (toggle in Settings).

## Difficulty and progression

Every family has a rating. An exercise's difficulty = structural part (pattern, hands, key, articulation, voicing style…) + tempo part (log of notes per second). The generator samples random variants and solves for the tempo that lands the total near `rating + 0.3`. After a run, the rating moves Elo-style: `rating += 0.6 · (outcome − expected)`. Weak or rarely practised keys are picked more often.

## Scoring

- **Notes**: expected notes matched to played notes (window = half the distance to the next same-pitch note), minus extras.
- **Timing**: mean absolute deviation from the grid, tolerance scaled to the subdivision; reports rushing/dragging and hand sync.
- **Dynamics**: velocity consistency (coefficient of variation) by default; exercises with a target shape (accents, slurs, crescendo) are scored by correlation with that shape.
- **Articulation**: legato overlap, staccato length, held notes staying down.

Overall = (timing, dynamics, articulation) × accuracy. Accuracy counts every missed, wrong or extra note with the error rate weighted ×3 (1 % mistakes → 97, 5 % → 85, 10 % → 70), so mistakes scale the whole score down. Pass = overall ≥ 80 (configurable) and accuracy ≥ 90.

## Running on an iPad

iPadOS browsers have no Web MIDI. Open the app in **MIDIWeb Browser** (free, App Store), connect the FP-10 by USB-C ↔ USB-B cable or Bluetooth MIDI. On a Mac, Chrome or Edge work directly.

On a tablet or desktop (at least about 740 × 530 px) the practice view is one screen that never scrolls: status line (level, block, run n/N, clean runs), title and tempo, the score scaled to fill the rest, a strip with the instructions or the last result, the controls and a small keyboard strip (can be switched off in Settings). The score is laid out to fit: more bars per line and a smaller size for tall music, larger for short exercises, tighter spacing for dense pieces; only a few very dense piece sections still scroll, following the cursor line by line. "How to play" and the full run details (chart, notes) are pop-ups. Phones keep the scrolling layout.

Without a piano you can still click the on-screen keyboard or use the computer keyboard (A W S E D F T G Y H U J K, X/C = octave up/down).

## Development

```sh
npm ci --legacy-peer-deps
npm run dev      # local dev server
npm test         # engine, theory and scoring tests
npm run build    # production build into dist/
```

Pushing to `main` deploys to GitHub Pages via `.github/workflows/pages.yml`.

Data (runs, levels, settings) lives in the browser's IndexedDB. Export/import JSON from the Progress tab.

## Timing accuracy

MIDI note times come from the device timestamps when the browser provides usable ones (the offset to the app's clock is learned from the fastest deliveries), otherwise from the arrival time. Settings → Timing check shows which clock is used, the delivery-delay variation and the browser's event-loop delay during the last run.
