"""Three separate scores, 0 to 100: is this the owner, is this their phone, is this their email.

A score is a sum of named points and every point is shown. It is a measure of how much evidence there is, not the chance of being right.
What was measured on known cases is kept beside it (see benchmark.py), and where nothing was measured the engine says so."""
from __future__ import annotations

import re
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


UNSURE = {"far", "one of", "wide"}                # how a list's record was tied to the home when it can be another home (engine._tie)


def owner(records: list[dict], ruling: str = "", late: str = "", told: bool = False) -> dict:
    """records: {name, origin, source, reliability, as_of, stance: agrees|conflicts|outdated, how: exact|close|apn|one of|far|wide}. The first 'agrees' record is the one the owner was read from.
    ruling: confirmed | wrong, when a reviewer settled it. late: the better list that did not answer, so that an older copy had to do.
    told: no list names an owner, and the name is the one the CRM has."""
    ok = [r for r in records if r["stance"] == "agrees"]
    if not ok:
        return {"value": 25, "band": "uncertain", "why": [{"points": 25, "text": "the CRM has this name for the owner. No free county list that was asked names one"}]} if told else {"value": 0, "band": "not_found", "why": [{"points": 0, "text": "no record names the owner"}]}
    s, top = Sum(), max(ok, key=lambda r: r["reliability"])
    s.add(top["reliability"] * 0.6, f"{top['source']} names this owner")
    how = {r.get("how") for r in ok if not r.get("deed")}        # a deed is found by the parcel number of the list, so it says nothing about whether that is the home
    if how & {"exact", "apn"}:
        s.add(18, "the address or parcel number matches the record exactly")
    elif "close" in how:
        s.add(10, "the address matches, but one side leaves a part out")
    elif "one of" in how:
        s.add(-10, "a better list has several parcels with different owners at this address, and nothing says that it is this one")
    elif "wide" in how:
        s.add(-10, "the street and the house number match, but the list does not say the town, and the ZIP code lies in more than one county")
    else:
        s.add(-10, "the street and the house number match, but not where the map has this address")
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
    elif ruling == "confirmed":
        band = "verified"
    elif how and how <= UNSURE:                                  # then it does not matter how many offices agree on the owner of that parcel
        band = "uncertain"
    else:
        band = "verified" if len(origins) > 1 and v >= 80 else "probable" if v >= 60 else "uncertain"
    return {"value": v, "band": band, "why": s.why}


# How long a number stays right, from 14,678 North Carolinians who filled in a new form between January 2023 and December 2026 (tools/lines.py): was it the number of their old form? What counts is the
# kind of line and hardly the age. People keep a mobile number: 86, 81 and 80 of 100 on forms up to two, up to eight and more years old. Of landlines it was 64, 58 and 59.
MOBILE, LANDLINE = "mobile", "landline or internet phone"
CONTACT_AGE = {MOBILE: [(2, 14), (99, 12)], LANDLINE: [(99, 3)], "": [(1.5, 14), (5, 10), (9, 7), (99, 3)]}
WEAK = 45                                         # the most a contact can get when only the name fits, or the name does not fit fully


def contact(kind: str, claims: list[dict], check: dict, others: list[dict] = (), verdict: str = "") -> dict:
    """claims: records that tie it to this owner, {source, origin, reliability, as_of, match: same|review, match_score}. others: records that give the same number or
    email to somebody else, {source, origin, name, as_of}. check: what contacts.py found, and line, the kind of line. verdict: owner | wrong | disconnected, what the team learned."""
    s, word = Sum(), "number" if kind == "phone" else "email"
    if not check.get("ok"):
        return {"value": 0, "band": "uncertain", "why": [{"points": 0, "text": f"not a usable {word}: {check.get('why', '')}"}]}
    if verdict in ("wrong", "disconnected"):
        return {"value": 0, "band": "conflicting", "why": [{"points": 0, "text": "the team marked it " + ("as somebody else's" if verdict == "wrong" else "disconnected")}]}
    claims = [r for r in claims if r["match"] in ("same", "review", "home", "kin")]
    if not claims and verdict != "owner":
        return {"value": 0, "band": "not_found", "why": [{"points": 0, "text": f"no record ties this {word} to the owner"}]}
    if claims:
        top = max(claims, key=lambda r: (r["match"] == "same", r["reliability"] * r["match_score"]))
        s.add(top["reliability"] * 0.35, f"{top['source']} lists it")
        s.add(top["match_score"] * 0.35, "the person on that record is the owner" if top["match"] == "same" else "the person on that record may be the owner")
        same = [r for r in claims if r["match"] == "same"]
        origins = {r["origin"] for r in same if not r.get("echo")}
        if len(origins) > 1:
            s.add(min(24, 13 * (len(origins) - 1)), f"{len(origins)} separate sources give it for this owner: {', '.join(sorted(origins))}")
        line = check.get("line", "")
        dated = _fresh(s, max((r["as_of"] for r in claims if r["as_of"]), default=""), "the newest record", CONTACT_AGE.get(line) or CONTACT_AGE[""])
        if dated is not None and line in (MOBILE, LANDLINE):
            s.why[-1]["text"] += ", and people keep a mobile number" if line == MOBILE else ", and it is probably a landline, which people give up more often"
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


GRADES = ("VERIFIED", "HIGH", "MEDIUM", "LOW", "UNVERIFIED")
GOOD = ("VERIFIED", "HIGH", "MEDIUM")             # goes on the lead by itself. Everything below waits for a person
OLD = 8                                           # years. Older than this and the record is called old. A mobile number from a list where that was tested (lasts in sources.json) does not get old
SHARED = {"office": "an office line, which other people answer too", "agent": "the line of the registered agent, who does not have to be the owner",
          "manager": "the line of the agent on the county's register of rental homes, who does not have to be the owner"}
PASSED = "the tax roll names this person's estate"                                # the owner has probably died: whatever number they had is not the way to whoever decides now
CLASH = re.compile(r"^different middle names|\b(?:Jr|Sr|II|III|IV|Ii|Iii|Iv) against ", re.I)       # what same_person says when a part of the name speaks against it
DEAD = {"incorrect": "the team marked it as wrong", "wrong_person": "the team reached somebody else on it", "disconnected": "the team found it disconnected"}
HOW_LONG = {MOBILE: [(2, 86), (OLD, 81), (99, 80)], LANDLINE: [(2, 64), (OLD, 58), (99, 59)], "": [(2, 85), (OLD, 79), (99, 72)]}          # what the test above CONTACT_AGE found, by the age of the form


def grade(kind: str, claims: list[dict], check: dict, others: list[dict] = (), mark: str = "") -> tuple[str, str]:
    """The word next to a number, and why in one line.

    VERIFIED    the owner personally confirmed it to the team. No record can earn this
    HIGH        two or more separate offices give the same number for this owner, and nothing speaks against it. The open map of businesses counts as one, unless it has the number from a firm that collects what offices publish
    MEDIUM      one good record ties it to this owner by name and address, or a business of the owner's name in the same ZIP code. Nobody else confirms it
    LOW         it is this owner's record but old and no mobile number, of an age nobody knows, a landline from a list where most of them were not the person's own, shared or given to somebody else as well, or the whole name fits in the same town at another address,
                or a register gives it for the owner or the agent of this very home, under another name than the tax roll,
                or it belongs to a business at the door where the owner gets the tax bill, and the two names share a rare word or the family name,
                or it is this person's, but it is not sure that this person owns the home (engine._grade), or the owner is this person's estate
    UNVERIFIED  the number is real, but the record does not show that it is the owner's: a relative or another business at the address, or only a name that fits"""
    word = "number" if kind == "phone" else "email"
    if mark == "correct":
        return "VERIFIED", "the owner confirmed it to the team"
    if mark in DEAD:
        return "UNVERIFIED", DEAD[mark]
    if not check.get("ok"):
        return "UNVERIFIED", f"not a usable {word}: {check.get('why', '')}"
    if mark == "shared":
        return "LOW", "the team found out that the whole household uses it"
    same = [r for r in claims if r["match"] == "same" and not r.get("crm")]
    if not same:
        home = next((r for r in claims if r["match"] == "home"), None)
        if home:
            return "LOW", SHARED.get(home.get("role")) or "the county's register of rental homes gives it for the owner of this very home, " + \
                (f"under the name {home['named'].title()}, which is not the name on the tax roll" if home["named"] else "without a name") + ", so it can be an earlier owner's"
        kin = next((r for r in claims if r["match"] == "kin"), None)
        if kin:
            return "LOW", kin["why"][0]
        near = [r for r in claims if r["match"] in ("household", "nearby")]
        may = max((r for r in claims if r["match"] == "review" and not r.get("crm")), key=lambda r: r["match_score"], default=None)
        clash = next((w for w in (may or {}).get("why", []) if CLASH.search(w)), "")
        if clash:                                         # John Q and John R at one address: father and son, more often than a slip of the pen
            return "UNVERIFIED", f"the name fits only in part, {clash}, so it can be a relative or another person"
        if may and may["match_score"] >= 60 and not near:
            return "LOW", "the name fits and it is the same town, but the record has another address, so it can be another person with this name"
        if near and not near[0]["named"]:
            return "UNVERIFIED", near[0]["why"][0]
        if near:
            return "UNVERIFIED", f"it belongs to {near[0]['named'].title()}, " + ("who is registered at the same address with the same family name. No record says the owner uses it" if near[0]["match"] == "household" else "who is registered where the company gets its mail. No record says that this person owns the company")
        if may:
            return "UNVERIFIED", "only the name fits. Nothing else ties this record to the owner"
        return "UNVERIFIED", f"it is on the lead already, and no public record that was asked ties the {word} to the owner" if claims else f"no record ties this {word} to the owner"
    newest = max((r["as_of"] for r in same if r["as_of"]), default="")
    kinds = {r.get("role") or "self" for r in same}
    if kinds <= set(SHARED):
        return "LOW", SHARED[sorted(kinds)[0]]
    if all(PASSED in r["why"] for r in same):
        return "LOW", f"it was this person's {word}, but the tax roll names their estate or heirs as the owner, so they have probably died. Whoever answers may be a relative or a stranger"
    if others:
        later = max((r.get("as_of") or "" for r in others), default="") > newest
        return "LOW", f"{'a newer' if later else 'another'} record gives the same {word} to somebody else: {others[0]['name'].title()}"
    origins = sorted({r["origin"] for r in same if (r.get("role") or "self") not in SHARED and not r.get("echo")})
    if len(origins) > 1:
        return "HIGH", "separate offices give it for this owner: " + " and ".join(origins)
    if all(r.get("doubt") for r in same):
        return "LOW", same[0]["doubt"]
    years, mobile = age(newest), check.get("line") == MOBILE
    old = years is not None and years > OLD
    if old and not (mobile and any(r.get("lasts") for r in same)):
        return "LOW", f"the record is this owner's own, but it is {years:.0f} years old"
    if all(r.get("open") for r in same):
        there = any(re.search(r"same address|address fits", w) for r in same for w in r["why"])
        return "MEDIUM", "it is on the open map of businesses under this owner's name, " + ("at the same address" if there else "in the same ZIP code") + ". The map does not say how old it is"
    very = [next((w for w in r["why"] if "this very home" in w), "") for r in same]
    return "MEDIUM", "one official record ties it to this owner" + (" by name and address" if "" in very else ": " + very[0]) + ("" if years is not None else ". The record has no date of its own") + (f". It is {years:.0f} years old, but people keep a mobile number" if old else "")


def lasting(as_of: str, line: str = "") -> str:
    """What the test on people who filled in a new form says about a number of this kind and age."""
    a = age(as_of)
    if a is None:
        return ""
    line = line if line in HOW_LONG else ""
    return f"In a test on 14,678 North Carolina voters who filled in a new form, {next(p for y, p in HOW_LONG[line] if a <= y)} of 100 { {MOBILE: 'mobile numbers', LANDLINE: 'landlines', '': 'numbers'}[line]} this old were still theirs."


def measured(kind: str, value: int, table: dict | None) -> str:
    """What known cases say about this score, in plain words. table = {ranges: [{lo, hi, n, right}], data, at} from the newest benchmark on real records."""
    for r in (table or {}).get("ranges", []):
        if r["lo"] <= value <= r["hi"] and r["n"] >= 30:
            return f"Of {r['n']:,} known cases that scored {r['lo']} to {r['hi']}, {100 * r['right'] / r['n']:.0f}% were right ({table['data']})."
    return "Not measured yet: there are not enough known cases in this range."
