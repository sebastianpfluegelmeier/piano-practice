"""Suggested piano fingering for one hand of a piece.

Dynamic programming over the note groups (single notes or chords, by onset) with a hand-span cost
model after Parncutt, Sloboda, Clarke, Raekallio & Desain (1997), "An ergonomic model of keyboard
fingering for melodic fragments": comfortable and practical spans per finger pair, the thumb and
finger 5 on black keys, weak fingers, 3-to-4, and the same finger on different keys. A leap may
instead be taken as a hand shift, priced by how far the hand travels. Fingers the editor printed are
kept as fixed points. The left hand is the mirror image of the right.
"""
from itertools import combinations

# Span (semitones) from the lower-numbered to the higher-numbered finger, right hand:
# MinPrac, MinComf, MinRel, MaxRel, MaxComf, MaxPrac.
SPANS = {
    (1, 2): (-5, -3, 1, 5, 8, 10),
    (1, 3): (-4, -2, 3, 7, 10, 12),
    (1, 4): (-3, -1, 5, 9, 12, 14),
    (1, 5): (-1, 1, 7, 10, 13, 15),
    (2, 3): (1, 1, 1, 2, 3, 5),
    (2, 4): (1, 1, 3, 4, 5, 7),
    (2, 5): (2, 2, 5, 6, 8, 10),
    (3, 4): (1, 1, 1, 2, 2, 4),
    (3, 5): (1, 1, 3, 4, 5, 7),
    (4, 5): (1, 1, 1, 2, 3, 5),
}
BLACK = {1, 3, 6, 8, 10}


def black(midi):
    return midi % 12 in BLACK


# Natural distance (semitones) between two fingers with the hand in a five-finger position.
NATURAL = {(1, 2): 2, (1, 3): 4, (1, 4): 5, (1, 5): 7, (2, 3): 2, (2, 4): 3, (2, 5): 5, (3, 4): 1.5, (3, 5): 3.5, (4, 5): 2}
# Extra cost of passing the thumb under this finger (or this finger over the thumb).
CROSS = {2: 1.0, 3: 0.0, 4: 1.5, 5: 6.0}


# Leaps of at least this many semitones (single notes) may be taken by moving the whole hand.
LEAP = 5
# Chords: cost per semitone of a fingering narrower or wider than relaxed (1-5 or 2-3 on a third);
# between chords the hand moves as a whole, priced by how far its position travels (at most a hand
# span counts), plus a finger change on a key that stays.
CHORD_SQ = 1.0
CHORD_DISP = 0.1
DISP_CAP = 7
CHORD_SUBST = 1.0
# Where the thumb sits, relative to each finger, in a five-finger position.
OFFSET = {1: 0, 2: 2, 3: 4, 4: 5, 5: 7}


def shift_cost(fa, pa, fb, pb):
    """Lifting the hand to a new position: a fixed part plus how far the hand travels."""
    c = 3 + abs((pb - OFFSET[fb]) - (pa - OFFSET[fa]))
    # Landing with the finger order against the direction of the leap (4 then 2 going up).
    if fa != fb and (fb - fa) * (pb - pa) < 0:
        c += 4
    return c


def span_cost(fa, pa, fb, pb, relaxed=False, melodic=False):
    """
    Cost of fingers fa on pa and fb on pb (pitches mirrored for the LH), one after the other, or
    together in a chord when `relaxed`. From one single note to the next (`melodic`), a leap costs
    at most a hand shift.
    """
    leap = melodic and abs(pb - pa) >= LEAP
    if fa == fb:
        return 0.0 if pa == pb else shift_cost(fa, pa, fb, pb) if leap else 20.0
    c = _stretch_cost(fa, pa, fb, pb, relaxed)
    return min(c, shift_cost(fa, pa, fb, pb)) if leap else c


def is_shift(fa, pa, fb, pb):
    """The move from fa on pa to fb on pb is cheapest as a hand shift (a leap beyond a comfortable reach)."""
    if abs(pb - pa) < LEAP:
        return False
    return fa == fb or _stretch_cost(fa, pa, fb, pb, False) >= shift_cost(fa, pa, fb, pb)


def _stretch_cost(fa, pa, fb, pb, relaxed):
    if fa > fb:
        fa, pa, fb, pb = fb, pb, fa, pa
    d = pb - pa
    min_prac, min_comf, min_rel, max_rel, max_comf, max_prac = SPANS[(fa, fb)]
    c = 0.0
    # Stretch beyond what is comfortable.
    if d > max_comf:
        c += 2 * (d - max_comf)
    if d < min_comf:
        c += 2 * (min_comf - d)
    if fa == 1 and d < 0 and not relaxed:
        # Thumb under / finger over the thumb: a fixed cost, more for long or awkward crossings.
        c += 3 + max(0, -d - 2) + CROSS[fb]
    else:
        # Prefer the natural hand frame (one finger per key of a five-finger position).
        c += (0.2 if relaxed else 0.35) * abs(d - NATURAL[(fa, fb)])
        if not relaxed and d > max_rel:
            c += d - max_rel
        # Squeezing fingers that should be spread (1-5 or 3-5 on a step, skipping a finger).
        if not relaxed and d < min_rel:
            c += 2.0 * (min_rel - d)
        # In a chord too: 1-5 on a third is a cramped hand (1-3, 2-4 or 3-5 are the shapes).
        if relaxed and d < min_rel:
            c += CHORD_SQ * (min_rel - d)
        # ... and neighbouring fingers stretched wider than relaxed (2-3 on a third: 1-2-3 on a triad).
        if relaxed and d > max_rel:
            c += CHORD_SQ * (d - max_rel)
    if d > max_prac:
        c += 10 + 3 * (d - max_prac)
    if d < min_prac:
        c += 10 + 3 * (min_prac - d)
    return c


def states(pitches, hand):
    """Finger tuples for a group (pitches ascending): RH fingers rise with pitch, LH fingers fall."""
    k = len(pitches)
    out = []
    for comb in combinations(range(1, 6), k):
        out.append(comb if hand == 'R' else tuple(reversed(comb)))
    return out


def unit_cost(pitches, fingers, mirror):
    c = 0.0
    for p, f in zip(pitches, fingers):
        if f >= 4 and len(pitches) == 1:
            c += 0.5  # weak fingers (in a melody; in a chord the outer note is the 5th finger's job)
        if f == 1 and black(p):
            c += 3.0  # more when a neighbour is white (move_cost)
        if f == 5 and black(p) and len(pitches) == 1:
            c += 0.5
    # Inside a chord: every neighbouring pair must be a comfortable stretch.
    for i in range(len(pitches) - 1):
        c += span_cost(fingers[i], mirror(pitches[i]), fingers[i + 1], mirror(pitches[i + 1]), relaxed=True)
    return c


def move_cost(prev_p, prev_f, p, f, mirror, weight):
    """Going from one group to the next."""
    c = 0.0
    pairs = [(a, fa, b, fb) for a, fa in zip(prev_p, prev_f) for b, fb in zip(p, f)]
    melodic = len(prev_p) == 1 and len(p) == 1
    if melodic:
        span = sum(span_cost(fa, mirror(a), fb, mirror(b), melodic=melodic) for a, fa, b, fb in pairs if fa != fb) / max(1, sum(1 for x in pairs if x[1] != x[3]))
    else:
        # From or to a chord: the hand moves as a whole; the cost is how far its position (where the
        # thumb would be) travels. The chord's own shape is priced in unit_cost.
        pos = lambda ps, fs: sum(mirror(x) - OFFSET[g] for x, g in zip(ps, fs)) / len(ps)
        span = CHORD_DISP * min(abs(pos(p, f) - pos(prev_p, prev_f)), DISP_CAP)
        # A key that stays (a repeated chord, a held note) keeps its finger.
        span += sum(CHORD_SUBST for a, fa, b, fb in pairs if a == b and fa != fb)
    c += span * weight
    # The same finger on another key straight after: it has to jump (fine for a leap).
    for a, fa in zip(prev_p, prev_f):
        for b, fb in zip(p, f):
            if fa == fb and a != b:
                if melodic:
                    c += shift_cost(fa, mirror(a), fb, mirror(b)) * weight if abs(b - a) >= LEAP else 20 * weight + 1
                elif abs(b - a) < LEAP and weight >= 1:
                    # Legato double notes by step: alternate the fingers. (From or to a chord after a
                    # leap, a rest or a long chord the hand moves as a whole: the same finger is normal.)
                    c += 20 * weight + 1
    if len(prev_p) == 1 and len(p) == 1:
        # Thumb or finger 5 on a black key next to a white one: the hand has to reach in.
        for fx, px, py in ((f[0], p[0], prev_p[0]), (prev_f[0], prev_p[0], p[0])):
            if black(px) and not black(py):
                c += 2 if fx == 1 else 1 if fx == 5 else 0
        if prev_f[0] == 3 and f[0] == 4:
            c += 0.2
            if not black(prev_p[0]) and black(p[0]):
                c += 0.5
        # Thumb passing under (or a finger crossing over the thumb): finger order against the pitch direction.
        fa, fb, pa, pb = prev_f[0], f[0], prev_p[0], p[0]
        if 1 in (fa, fb) and fa != fb and (fb - fa) * (mirror(pb) - mirror(pa)) < 0:
            thumb_key, other_key = (pa, pb) if fa == 1 else (pb, pa)
            if black(thumb_key) == black(other_key):
                c += 1
            elif black(thumb_key) and mirror(thumb_key) > mirror(other_key):
                c += 3  # thumb under onto a black key from a white one
    return c


def suggest(groups, hand):
    """
    groups: list of dicts {pitches: [midi ascending, unique], given: {midi: finger}, weight: float}
    weight: how much the move from the previous group counts (1 legato, less after a rest or long note).
    Returns a list of finger tuples (or None for groups that cannot be fingered, e.g. > 5 notes).
    """
    mirror = (lambda p: p) if hand == 'R' else (lambda p: -p)
    result = [None] * len(groups)
    i = 0
    while i < len(groups):
        # Runs of fingerable groups; a group of more than 5 notes breaks the chain.
        j = i
        while j < len(groups) and len(groups[j]['pitches']) <= 5:
            j += 1
        if j > i:
            _viterbi(groups, i, j, hand, mirror, result)
        i = j + 1
    return result


def tri_cost(ps, fs, mirror):
    """Three single notes in a row: hand position changes (size and count) and 3-4-5."""
    (p1, p2, p3), (f1, f2, f3) = [mirror(x) for x in ps], fs
    between = min(p1, p3) < p2 < max(p1, p3)
    if f1 == f3:
        d = abs(p3 - p1)
        size, beyond = d, d > 0
    else:
        a, pa, b, pb = (f1, p1, f3, p3) if f1 < f3 else (f3, p3, f1, p1)
        d = pb - pa
        min_prac, min_comf, _, _, max_comf, max_prac = SPANS[(a, b)]
        size = d - max_comf if d > max_comf else min_comf - d if d < min_comf else 0
        beyond = d > max_prac or d < min_prac
    c = 0.0
    # The first and third notes should sit in a natural hand frame too.
    if f1 != f3 and size == 0:
        c += 0.2 * abs(d - NATURAL[(a, b)])
    if size > 0:
        c += size + (2 if (f2 == 1 and between and beyond) else 1)
    # A leap taken as a hand shift has paid for most of the position change already.
    if is_shift(f1, p1, f2, p2) or is_shift(f2, p2, f3, p3):
        c = min(c, 2.0)
    return c


def _viterbi(groups, i, j, hand, mirror, result):
    """Second-order Viterbi: the state is the fingering of the last two groups (for the 3-note rules)."""
    gs = groups[i:j]
    layers = []
    for g in gs:
        sts = states(g['pitches'], hand)
        given = g.get('given') or {}
        if given:
            fixed = [s for s in sts if all(given.get(p, f) == f for p, f in zip(g['pitches'], s))]
            if fixed:
                sts = fixed
        layers.append(sts)
    unit = [{s: unit_cost(g['pitches'], s, mirror) for s in layers[k]} for k, g in enumerate(gs)]
    if len(gs) == 1:
        result[i] = min(unit[0], key=unit[0].get)
        return
    move = lambda k, a, b: move_cost(gs[k - 1]['pitches'], a, gs[k]['pitches'], b, mirror, gs[k]['weight'])
    single = [len(g['pitches']) == 1 for g in gs]
    # D[(a, b)]: best cost with group k-1 in state a and group k in state b.
    D = {(a, b): unit[0][a] + unit[1][b] + move(1, a, b) for a in layers[0] for b in layers[1]}
    backs = [None, None]
    for k in range(2, len(gs)):
        w = min(gs[k - 1]['weight'], gs[k]['weight'])
        tri_ok = single[k - 2] and single[k - 1] and single[k]
        ps = (gs[k - 2]['pitches'][0], gs[k - 1]['pitches'][0], gs[k]['pitches'][0]) if tri_ok else None
        ND, bk = {}, {}
        for b in layers[k - 1]:
            prevs = [(a, D[(a, b)]) for a in layers[k - 2]]
            for c in layers[k]:
                base = move(k, b, c) + unit[k][c]
                best_a, best_v = None, None
                for a, v in prevs:
                    t = v + (w * tri_cost(ps, (a[0], b[0], c[0]), mirror) if tri_ok else 0)
                    if best_v is None or t < best_v:
                        best_a, best_v = a, t
                ND[(b, c)] = best_v + base
                bk[(b, c)] = best_a
        D = ND
        backs.append(bk)
    (a, b) = min(D, key=D.get)
    seq = [b, a]
    for k in range(len(gs) - 1, 1, -1):
        prev = backs[k][(seq[-1], seq[-2])]
        seq.append(prev)
    seq.reverse()
    for k, st in enumerate(seq):
        result[i + k] = st


def weights(onsets, ends):
    """Move weight per group: full when legato, less after a rest or a long note (time to move)."""
    out = [1.0]
    for k in range(1, len(onsets)):
        gap = onsets[k] - ends[k - 1]
        ioi = onsets[k] - onsets[k - 1]
        if gap > 0.12:
            out.append(0.35)
        elif ioi >= 2:
            out.append(0.6)
        else:
            out.append(1.0)
    return out
