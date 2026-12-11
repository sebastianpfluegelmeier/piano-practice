"""Convert note lists printed by listener.ly (LilyPond) into the app's piece data.

Usage: python3 -I convert.py <catalogue.json> <notes-dir> <ly-root> <out.json>

The catalogue lists the pieces to include, with the grade and tempo set by hand:
  [{"id": "burgmuller-100-01", "file": "BurgmullerJFF/O100/25EF-01/25EF-01.ly", "grade": 2.6, "tempo": 108, ...}]
Header fields (title, composer, typesetter, licence) are read from the .ly file as text.
"""
import json, re, sys
from fractions import Fraction as F

MAJOR_BY_SHARPS = {0: (0, 0), 1: (4, 0), 2: (1, 0), 3: (5, 0), 4: (2, 0), 5: (6, 0), 6: (3, 1), 7: (0, 1),
                   -1: (3, 0), -2: (6, -1), -3: (2, -1), -4: (5, -1), -5: (1, -1), -6: (4, -1), -7: (0, -1)}
TICKS = 480  # per quarter note (divisible by 3 and 32)
# Tuplet codes in the data: triplets spanning 1, 1/2 or 1/4 quarter.
TUPLET_SPANS = {1: F(1), 2: F(1, 2), 3: F(1, 4)}


def header(ly_text, field):
    m = re.search(field + r'\s*=\s*"([^"]*)"', ly_text)
    return m.group(1).strip() if m else ''


def licence(ly_text):
    t = ly_text.lower()
    if 'public domain' in t or 'publicdomain' in t:
        return 'Public domain'
    m = re.search(r'creative commons attribution[- ]share ?alike (\d\.\d)', t) or re.search(r'by-sa/(\d\.\d)', t)
    if m:
        return f'CC BY-SA {m.group(1)}'
    m = re.search(r'creative commons attribution (\d\.\d)', t) or re.search(r'licenses/by/(\d\.\d)', t)
    if m:
        return f'CC BY {m.group(1)}'
    return 'see Mutopia'


def convert(entry, notes_path, ly_path):
    lines = open(notes_path).read().splitlines()
    ly = open(ly_path, encoding='utf-8', errors='replace').read()
    notes, keys = [], []
    ties, fings = set(), {}  # separate tie / fingering events per (voice, moment)
    for ln in lines:
        p = ln.split()
        if p[0] == 'N' and len(p) >= 14:
            notes.append(dict(staff=int(p[1]), voice=int(p[2]), mom=F(p[3]), letter=int(p[4]), alt=F(p[5]), oct=int(p[6]),
                              dur=F(p[7]), tie=p[8] == '1', fing=int(p[9]), bar=int(p[10]), mp=F(p[11]), ts=p[12], clef=p[13]))
        elif p[0] == 'T' and len(p) >= 3:
            ties.add((int(p[1]), F(p[2])))
        elif p[0] == 'F' and len(p) >= 4:
            fings.setdefault((int(p[1]), F(p[2])), []).append(int(p[3]))
        elif p[0] == 'K' and len(p) >= 6:
            keys.append(dict(staff=int(p[1]), mom=F(p[2]), letter=int(p[3]), alt=F(p[4]), sharps=int(F(p[5]))))
    notes = [n for n in notes if n['dur'] > 0]
    for n in notes:
        if (n['voice'], n['mom']) in ties:
            n['tie'] = True
        f = fings.get((n['voice'], n['mom']))
        if f and not n['fing']:
            # One fingering per note; for a chord they come in the order of the notes.
            same = [m for m in notes if m['voice'] == n['voice'] and m['mom'] == n['mom']]
            i = same.index(n)
            if i < len(f):
                n['fing'] = f[i]
    staves = []
    for n in notes:
        if n['staff'] not in staves:
            staves.append(n['staff'])
    # Files with several movements: one pair of staves per movement.
    mv = entry.get('movement', 1)
    if len(staves) >= 2 * mv and len(staves) % 2 == 0:
        staves = staves[2 * (mv - 1): 2 * mv]
        notes = [n for n in notes if n['staff'] in staves]
    if len(staves) != 2:
        raise ValueError(f'{len(staves)} staves')
    tss = {n['ts'] for n in notes}
    if len(tss) != 1:
        raise ValueError(f'time signature changes: {tss}')
    num, den = map(int, notes[0]['ts'].split('/'))
    bar_q = F(num * 4, den)  # quarters per bar
    first_bar = min(n['bar'] for n in notes)
    out = []
    for n in notes:
        hand = 'R' if n['staff'] == staves[0] else 'L'
        beat = (n['bar'] - first_bar) * bar_q + n['mp'] * 4
        out.append(dict(h=hand, v=0, letter=n['letter'], acc=int(n['alt'] * 2), oct=n['oct'] + 4,
                        beat=beat, dur=n['dur'] * 4, tie=n['tie'], fing=n['fing'], clef='t' if n['clef'] == 'clefs.G' else 'b', tied=False, voice=n['voice']))
    # A pickup (upbeat) comes out before beat 0: shift by whole bars so it ends bar 0.
    lowest = min(n['beat'] for n in out)
    if lowest < 0:
        shift = -(lowest // bar_q) * bar_q
        for n in out:
            n['beat'] += shift
    # Display lanes, per hand and bar. LilyPond voices (e.g. << { } \\ { } >>, where the main voice falls
    # silent) go to the upper lane from the highest down, as long as their notes don't overlap in time
    # with what is already there; voices that do overlap go to the lower lane.
    by_bar = {}
    for n in out:
        by_bar.setdefault((n['h'], int(n['beat'] // bar_q)), {}).setdefault(n['voice'], []).append(n)
    for vs in by_bar.values():
        order = sorted(vs, key=lambda v: -sum(m['oct'] * 7 + m['letter'] for m in vs[v]) / len(vs[v]))
        upper = []
        for v in order:
            spans = [(m['beat'], m['beat'] + m['dur']) for m in vs[v]]
            clash = any(a < d and c < b for a, b in spans for c, d in upper)
            if not clash:
                upper += spans
            for m in vs[v]:
                m['v'] = 1 if clash else 0
    # Ties: the next note of the same pitch in the same voice starting where this one ends is a continuation.
    by_start = {}
    for i, n in enumerate(out):
        by_start.setdefault((n['h'], n['voice'], n['letter'], n['acc'], n['oct'], n['beat']), []).append(i)
    for n in out:
        if n['tie']:
            for j in by_start.get((n['h'], n['voice'], n['letter'], n['acc'], n['oct'], n['beat'] + n['dur']), []):
                out[j]['tied'] = True
    # Triplets: notes off the binary grid are grouped per hand/voice into aligned windows of one
    # beat, half a beat or a quarter beat, which must hold three equally long notes (chords count once).
    for n in out:
        n['tup'] = 0
    off_grid = lambda x: (x * 32).denominator != 1
    groups = {}
    for n in out:
        if off_grid(n['beat']) or off_grid(n['dur']):
            for code, span in TUPLET_SPANS.items():
                if n['dur'] == span / 3:
                    start = (n['beat'] // span) * span
                    groups.setdefault((n['h'], n['voice'], code, start), []).append(n)
                    break
            else:
                raise ValueError(f'irregular rhythm at beat {n["beat"]} (duration {n["dur"]})')
    for (h, v, code, start), ns in groups.items():
        span = TUPLET_SPANS[code]
        onsets = sorted({x['beat'] for x in ns})
        if onsets != [start, start + span / 3, start + 2 * span / 3]:
            raise ValueError(f'incomplete triplet at beat {start}')
        for x in ns:
            x['tup'] = code
    k = next((k for k in keys if k['staff'] == staves[0]), None) or {'letter': 0, 'alt': 0, 'sharps': 0}
    maj = MAJOR_BY_SHARPS.get(k['sharps'], (0, 0))
    mode = 'major' if (k['letter'], int(k['alt'] * 2)) == maj else 'minor'
    tonic = (k['letter'], int(k['alt'] * 2))
    # Keys given only as a signature: a piece ending on the relative minor's tonic is minor.
    lh = [n for n in out if n['h'] == 'L']
    if mode == 'major' and lh:
        end = max(n['beat'] for n in lh)
        low = min((n for n in lh if n['beat'] == end), key=lambda n: n['oct'] * 7 + n['letter'])
        rel = (maj[0] + 5) % 7
        if low['letter'] == rel:
            mode, tonic = 'minor', (low['letter'], low['acc'])
    bars = int(max(n['beat'] + n['dur'] for n in out) / bar_q + F(999, 1000))
    for n in out:
        for f in ('beat', 'dur'):
            t = n[f] * TICKS
            if t.denominator != 1:
                raise ValueError(f'{f} {n[f]} not on the {TICKS}-tick grid')
    return {
        'id': entry['id'], 'title': entry.get('title') or header(ly, 'title'), 'composer': entry.get('composer') or header(ly, 'composer'),
        'opus': entry.get('opus') or header(ly, 'opus'), 'typesetter': header(ly, 'maintainer'), 'licence': licence(ly),
        'source': 'Mutopia Project', 'sourceId': header(ly, 'footer'), 'grade': entry['grade'], 'tempo': entry['tempo'],
        'key': [tonic[0], tonic[1], mode], 'ts': [num, den], 'bars': bars,
        # [hand, voice, letter, acc, octave, beat, dur (ticks of 1/480 quarter), tied, finger, clef, triplet code]
        'n': [[0 if n['h'] == 'R' else 1, n['v'], n['letter'], n['acc'], n['oct'], int(n['beat'] * TICKS), int(n['dur'] * TICKS),
               1 if n['tied'] else 0, n['fing'], 0 if n['clef'] == 't' else 1, n['tup']] for n in out],
    }


if __name__ == '__main__':
    cat_path, notes_dir, ly_root, out_path = sys.argv[1:5]
    pieces = []
    for e in json.load(open(cat_path)):
        name = e['file'].rsplit('/', 1)[1][:-3]
        try:
            pieces.append(convert(e, f'{notes_dir}/{name}.notes', f'{ly_root}/{e["file"]}'))
            print('ok  ', e['id'], len(pieces[-1]['n']), 'notes', pieces[-1]['bars'], 'bars', pieces[-1]['ts'], pieces[-1]['key'], pieces[-1]['licence'])
        except Exception as ex:  # noqa: BLE001
            print('skip', e['id'], ex)
    json.dump(pieces, open(out_path, 'w'), separators=(',', ':'))
