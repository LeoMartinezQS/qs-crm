"""Who stands in one owner field: which word is the last name, who shares it, and does a comma stand between last and first name or between two people?

County lists write the same couple in many ways: DOE JOHN A & JANE, JOHN A & JANE DOE, DOE, JOHN A & JANE, DOE JOHN A, ROE JANE. Every way to read a field gets points: how much more often each word is a last name
than a first name in the United States (data/names.txt), and what the list does in its other lines (last_first and comma, measured by tools/audit.py). The reading with the most points wins. Where the other order
comes close, the order counts as not known, and a comparison tries both (resolve.name_strength)."""
from __future__ import annotations

import re
from functools import lru_cache
from math import exp, log

from .config import data_file

PARTICLE = {"DE", "LA", "LOS", "LAS", "VAN", "VON", "DER", "DEN", "DEL", "ST", "DI", "DA", "DOS", "EL"}
RARE = -0.8                       # a word that is not in the table: a little more often a last name
HABIT, COMMA, SURE = 4.0, 7.0, 2.5  # points for the way a list writes its other lines; the lead that a reading needs to count as known
TURN, JOIN, SPLIT = 2.5, 0.5, 3.5  # what it costs that one person is written the other way round than the rest, shares a last name, or stands behind another one with nothing in between


@lru_cache(1)
def _table() -> dict[str, float]:
    out = {}
    for line in data_file("names.txt").read_text(encoding="utf-8").splitlines():
        if not line.startswith("#"):
            points, _, words = line.partition(" ")
            out.update(dict.fromkeys(words.split(), float(points)))
    return out


@lru_cache(50000)
def lean(w: str) -> float:
    """Above 0: more often a first name. Below 0: more often a last name."""
    if w in _table() or "-" not in w:
        return _table().get(w, RARE)
    parts = [_table().get(x, RARE) for x in w.split("-") if len(x) > 1]
    return sum(parts) / len(parts) if parts else RARE


def _last(w: list[str], more: float = 2.5) -> float:
    """more: what each further word of the last name costs"""
    own = [x for x in w if x not in PARTICLE] or w[-1:]
    return sum(-lean(x) if len(x) > 1 else -7 for x in own) - more * (len(own) - 1) + (len(w) > len(own))


def _middle(w: str) -> float:
    """A middle name is a first name most of the time, or the last name that a woman had before."""
    return log(0.6 + 0.25 * exp(-lean(w)))


def _given(w: list[str]) -> float:
    p = 0.0 if len(w[0]) > 1 else -3.0 if len(w) > 1 else -4.0                 # DOE JOHN A & JANE B: hardly ever a Mr. Jane
    for i, x in enumerate(w[1:], 1):
        if len(x) > 1:
            p += _middle(x) - (0 if i == 1 else 3.5 if len(w[i - 1]) == 1 else 2.5)
        elif i > 1:
            p -= 0.5
    return p


def _ways(w: list[str], lf: bool, near: str) -> list[tuple]:
    """The readings of one person's words with a last name of their own: (points, first, middle, last, last name first?)"""
    out, n = [], next((i for i, x in enumerate(w) if x not in PARTICLE), 0)
    for k in range(1, min(n + 2, len(w) - 1) + 1):                         # one word, one more for GARCIA LOPEZ MARIA, and all of DE LA CRUZ
        if len(w) > 2 and (k > 1 or n) and w[k - 1] in PARTICLE:
            continue
        last = " ".join(w[:k])
        out.append((_last(w[:k]) + _given(w[k:]) - (0 if lf else TURN) + 2 * (last == near), w[k], " ".join(w[k + 1:]), last, True))
    if len(w) > 1:
        k = len(w) - 1
        while k > 1 and w[k - 1] in PARTICLE:
            k -= 1
        last = " ".join(w[k:])
        out.append((_last(w[k:]) + _given(w[:k]) - (TURN if lf else 0) + 2 * (last == near), w[0], " ".join(w[1:k]), last, False))
    return out


def _one(w: list[str], lf: bool, near: str, far: str) -> tuple:
    """The best reading of one person's words and its lead: (points, first, middle, last, sure). near: the last name that the order lets this person share, far: the one on the other side."""
    ways = _ways(w, lf, near)
    if near or far:
        ways.append((_given(w) - (JOIN if len(w) < 3 else 1.5) - (0 if near else 1.5), w[0], " ".join(w[1:]), near or far, None))
    if not ways:
        return (-6.0, "", "", w[0], False)
    best = max(ways, key=lambda x: x[0])
    other = max((x[0] for x in ways if x[3] != best[3] and not best[3].startswith(x[3] + " ")), default=-99)
    return (*best[:4], best[0] - other >= SURE)


def _row(parts: list, lf: bool) -> tuple[float, list]:
    """(points, readings) of people that follow each other. A part is a list of words, or a finished reading (DOE, JOHN: the comma says it all)."""
    own = lambda i: "" if not 0 <= i < len(parts) else parts[i][3] if isinstance(parts[i], tuple) else max(_ways(parts[i], lf, ""), default=(0, "", "", ""), key=lambda x: x[0])[3]
    out, last, total = [None] * len(parts), "", 0.0
    for i in range(len(parts)) if lf else reversed(range(len(parts))):
        w = parts[i]
        got = w if isinstance(w, tuple) else _one(w, lf, last, "" if last else own(i + 1 if lf else i - 1))
        rows = [got]
        if not isinstance(w, tuple) and len(w) > 3:                          # DOE JOHN A ROE JANE: two people with nothing in between
            for j in range(2, len(w) - 1):
                a, b = _one(w[:j], lf, "", ""), _one(w[j:], lf, "", "")
                if a[0] + b[0] - SPLIT > sum(x[0] for x in rows) - SPLIT * (len(rows) - 1):
                    rows = [a, b]
        out[i], last = rows, rows[-1 if lf else 0][3]
        total += sum(x[0] for x in rows) - SPLIT * (len(rows) - 1)
    return total, out


def _comma(pieces: list[list[str]]) -> tuple[float, list]:
    """DOE, JOHN A read as last name, first name, with whoever follows behind a second comma."""
    head, rest = pieces[0], pieces[1:]
    one = lambda last, w: (_last(last, 1.0) + _given(w), w[0], " ".join(w[1:]), " ".join(last), True)
    ways = [[one(head, [x for p in rest for x in p])]]
    if len(rest) > 1 and len(rest[1]) > 1:                                    # DOE, JOHN A, JANE B
        ways.append([one(head, rest[0])] + [_one(p, True, " ".join(head), "") for p in rest[1:]])
    if len(rest) % 2 and len(rest) > 1:                                       # DOE, JOHN, ROE, JANE
        ways.append([one(a, b) for a, b in zip(pieces[::2], pieces[1::2])])
    score = lambda rows: sum(x[0] for x in rows) - (len(rows) - 1)
    best = max(ways, key=score)
    return score(best), best


def read(parts: list[list[list[str]]], last_first: bool | None = None, comma: str | None = None) -> list[tuple[tuple, str, str, str, bool]]:
    """parts: the field split at & and the like, each part split at its commas, each piece split into words.
    last_first, comma: how the list writes its other lines (True = DOE JOHN, False = JOHN DOE; "people" = a comma stands between two people, "last" = behind the last name). None = not known.
    -> ((part, piece or None for all of it), first, middle, last, is the order known) for each person"""
    prior = {True: HABIT if last_first else 1.0 if last_first is None else 0.0, False: HABIT if last_first is False else 0.0}
    split, found = any(len(p) > 1 for p in parts), []
    for people in (False, True) if split else (True,):
        if people:                                                            # every piece is somebody, or more than one
            row, more = [((i, j), w) for i, p in enumerate(parts) for j, w in enumerate(p)], 0.0
            if split:
                more = (COMMA if comma == "people" else 0.0) - 8 * any(len(p) > 1 and len(p[0]) < 2 for p in parts)
        else:
            heads = [p[0] for p in parts if len(p) > 1]
            row, more = [], (COMMA if comma == "last" else 1.0) + 2 * (len(heads) - len({" ".join(x) for x in heads}))          # DOE, JOHN & DOE, JANE
            for i, p in enumerate(parts):
                if len(p) > 1:
                    points, got = _comma(p)
                    more += points - sum(x[0] for x in got)
                    row += [((i, None if len(got) == 1 else k * (len(p) // len(got)) + 1), x) for k, x in enumerate(got)]
                else:
                    row.append(((i, 0), p[0]))
        for lf in (True, False):
            n, got = _row([w for _, w in row], lf)
            found.append((n + more + prior[lf], [(at, *x[1:]) for (at, _), rows in zip(row, got) for x in rows], not people))
    best = max(found, key=lambda x: x[0])
    lead = best[0] - max((x[0] for x in found if [y[1:4] for y in x[1]] != [y[1:4] for y in best[1]]), default=-99)
    return [(at, f, m, l, bool(f) and (best[2] and len(parts[at[0]]) > 1 or sure and lead >= SURE)) for at, f, m, l, sure in best[1]]


def habits(fields) -> tuple[bool | None, str | None]:
    """(last_first, comma) of a list, from many of its owner fields, each split the way read() wants them. None = nothing says it, or the list does both."""
    order, comma = [0, 0], [0, 0]
    for parts in fields:
        if any(len(p) > 1 for p in parts):
            n = {who: max((_row(row, lf)[0] for lf in (True, False)), default=0) if who else sum(_comma(p)[0] if len(p) > 1 else 0 for p in parts) for who, row in ((True, [p for part in parts for p in part]), (False, None))}
            lead = n[True] - n[False] - (99 if any(len(p) > 1 and len(p[0]) < 2 for p in parts) else 0)
            comma[lead > 0] += abs(lead) >= SURE
        elif any(len(p[0]) > 1 for p in parts):
            lead = _row([p[0] for p in parts], True)[0] - _row([p[0] for p in parts], False)[0]
            order[lead > 0] += abs(lead) >= SURE
    says = lambda votes, names: None if sum(votes) < 5 or 0.15 < votes[1] / sum(votes) < 0.85 else names[votes[1] > votes[0]]
    return says(order, (False, True)), says(comma, ("last", "people"))
