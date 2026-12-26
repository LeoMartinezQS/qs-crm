"""Three separate scores, 0 to 100: is this the owner, is this their phone, is this their email.

A score is a sum of named points and every point is shown. It is a measure of how much evidence there is, not the chance of being right.
What was measured on known cases is kept beside it (see benchmark.py), and where nothing was measured the engine says so."""
from __future__ import annotations

from datetime import date

MODEL = "2026-12"
BANDS = ("verified", "probable", "uncertain", "conflicting", "not_found")


def age(day_: str, today: date | None = None) -> float | None:
    """Years since a date like 2024, 2024-05 or 2024-05-01."""
    try:
        y, m, d = (str(day_) + "-01-01").split("-")[:3]
        return max(0.0, ((today or date.today()) - date(int(y), int(m), int(d[:2]))).days / 365.25)
    except (ValueError, TypeError):
        return None


class Sum:
    def __init__(self):
        self.n, self.why = 0.0, []

    def add(self, points: float, text: str):
        self.n += points
        self.why.append({"points": round(points), "text": text})

    def value(self, top=100) -> int:
        return int(max(0, min(top, round(self.n))))


def _fresh(s: Sum, as_of: str, what: str, table):
    a = age(as_of)
    if a is None:
        s.add(-4, f"{what} has no date of its own")
        return a
    for limit, pts in table:
        if a <= limit:
            break
    s.add(pts, f"{what} is dated {as_of}")
    return a


def owner(records: list[dict], ruling: str = "", late: str = "") -> dict:
    """records: {name, origin, source, reliability, as_of, stance: agrees|conflicts|outdated, how: exact|close|apn|point}. The first 'agrees' record is the one the owner was read from.
    ruling: confirmed | wrong, when a reviewer settled it. late: the better list that did not answer, so that an older copy had to do."""
    ok = [r for r in records if r["stance"] == "agrees"]
    if not ok:
        return {"value": 0, "band": "not_found", "why": [{"points": 0, "text": "no record names the owner"}]}
    s, top = Sum(), max(ok, key=lambda r: r["reliability"])
    s.add(top["reliability"] * 0.6, f"{top['source']} names this owner")
    how = {r.get("how") for r in ok}
    if how & {"exact", "apn"}:
        s.add(18, "the address or parcel number matches the record exactly")
    elif "close" in how:
        s.add(10, "the address matches, but one side leaves a part out")
    else:
        s.add(-10, "found by map position only")
    newest = max((r["as_of"] for r in ok if r["as_of"]), default="")
    _fresh(s, newest, "the newest record that agrees", [(1.2, 10), (2.5, 5), (4, -5), (99, -15)])
    origins = {r["origin"] for r in ok}
    if len(origins) > 1:
        s.add(min(24, 14 * (len(origins) - 1)), f"{len(origins)} separate offices agree: {', '.join(sorted(origins))}")
    else:
        s.add(0, "only one office says so" + (", copied by a second source" if len({r['source'] for r in ok}) > 1 else ""))
    bad = [r for r in records if r["stance"] == "conflicts"]
    for r in bad[:3]:
        s.add(-30, f"{r['source']} names someone else: {r['name']}")
    if late:
        s.add(-20, f"{late} is the better list and gave no answer, so this can be an earlier owner")
    old = [r for r in records if r["stance"] == "outdated"]
    if old:
        s.add(0, f"{len(old)} older record{'s name' if len(old) > 1 else ' names'} an earlier owner, which is normal after a sale")
    if ruling == "wrong":
        return {"value": 0, "band": "conflicting", "why": s.why + [{"points": -100, "text": "a reviewer marked this owner as wrong"}]}
    if ruling == "confirmed":
        s.add(25, "a reviewer confirmed the owner")
    v = s.value()
    if bad and ruling != "confirmed":
        band = "conflicting"
    elif ruling == "confirmed" or len(origins) > 1 and v >= 80:
        band = "verified"
    else:
        band = "probable" if v >= 60 else "uncertain"
    return {"value": v, "band": band, "why": s.why}


# How long a number stays right, from 13,706 North Carolinians who moved between January 2023 and December 2026 and filled in a new form (tools/benchmark.py): the number on a form under
# two years old was still theirs in 88 of 100 cases, two to eight years old in 80, older in 75. So age counts, but far less than one would think.
CONTACT_AGE = [(1.5, 14), (5, 10), (9, 7), (99, 3)]
WEAK = 45                                         # the most a contact can get when only the name fits, or the name does not fit fully


def contact(kind: str, claims: list[dict], check: dict, others: list[dict] = (), verdict: str = "") -> dict:
    """claims: records that tie it to this owner, {source, origin, reliability, as_of, match: same|review, match_score}. others: records that give the same number or
    email to somebody else, {source, origin, name, as_of}. check: what contacts.py found. verdict: owner | wrong | disconnected, what the team learned."""
    s, word = Sum(), "number" if kind == "phone" else "email"
    if not check.get("ok"):
        return {"value": 0, "band": "uncertain", "why": [{"points": 0, "text": f"not a usable {word}: {check.get('why', '')}"}]}
    if verdict in ("wrong", "disconnected"):
        return {"value": 0, "band": "conflicting", "why": [{"points": 0, "text": "the team marked it " + ("as somebody else's" if verdict == "wrong" else "disconnected")}]}
    if not claims and verdict != "owner":
        return {"value": 0, "band": "not_found", "why": [{"points": 0, "text": f"no record ties this {word} to the owner"}]}
    if claims:
        top = max(claims, key=lambda r: (r["match"] == "same", r["reliability"] * r["match_score"]))
        s.add(top["reliability"] * 0.35, f"{top['source']} lists it")
        s.add(top["match_score"] * 0.35, "the person on that record is the owner" if top["match"] == "same" else "the person on that record may be the owner")
        same = [r for r in claims if r["match"] == "same"]
        origins = {r["origin"] for r in same}
        if len(origins) > 1:
            s.add(min(24, 13 * (len(origins) - 1)), f"{len(origins)} separate sources give it for this owner: {', '.join(sorted(origins))}")
        _fresh(s, max((r["as_of"] for r in claims if r["as_of"]), default=""), "the newest record", CONTACT_AGE)
    if kind == "email":
        mx = check.get("mx", "not checked")
        if mx in ("none", "no domain"):
            s.add(-60, "the domain does not take mail")
        elif mx == "yes":
            s.add(3, "the domain takes mail. The mailbox itself was not tested")
        if check.get("throwaway"):
            s.add(-40, "a throwaway mail service")
        elif check.get("role"):
            s.add(-5, "a shared office mailbox, not a personal one")
    fresh_others = {}
    for r in others:
        fresh_others.setdefault(r["name"].upper(), r)
    if fresh_others:
        s.add(-min(30, 12 * len(fresh_others)), f"{len(fresh_others)} other name{'s' if len(fresh_others) > 1 else ''} on record for the same {word}")
    if verdict == "owner":
        s.add(max(0, 97 - s.n), "the owner confirmed it to the team")
        return {"value": max(97, s.value()), "band": "verified", "why": s.why}
    v = s.value(94)                                              # only a person who answered can take it higher
    same = any(r["match"] == "same" for r in claims)
    rival = max((r.get("as_of") or "" for r in others), default="") > max((r["as_of"] or "" for r in claims), default="")
    if len(fresh_others) and rival and len({r["origin"] for r in claims if r["match"] == "same"}) < 2:
        band = "conflicting"
    else:
        band = "probable" if v >= 60 and same else "uncertain"
    return {"value": v if same else min(v, WEAK), "band": band, "why": s.why}


def measured(kind: str, value: int, table: dict | None) -> str:
    """What known cases say about this score, in plain words. table = {ranges: [{lo, hi, n, right}], data, at} from the newest benchmark on real records."""
    for r in (table or {}).get("ranges", []):
        if r["lo"] <= value <= r["hi"] and r["n"] >= 30:
            return f"Of {r['n']:,} known cases that scored {r['lo']} to {r['hi']}, {100 * r['right'] / r['n']:.0f}% were right ({table['data']})."
    return "Not measured yet: there are not enough known cases in this range."
