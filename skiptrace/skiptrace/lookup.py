"""The answer to one press of "Find owner's phone number": the home, its owner on record, and the numbers, each with where it comes from and how sure it is.

It is read from the database, so an answer given before can be shown again without asking anybody."""
from __future__ import annotations

import re

from sqlalchemy import select

from . import contacts, scoring
from .db import Business, DncList, DncNumber, Evidence, Link, Mark, Person, Property, RawRecord, Score, Source, Suppressed
from .text import biz_key, parse_line, parse_owner, state2

ORDER = {g: i for i, g in enumerate(scoring.GRADES)}
TOLD = {"owner": "correct", "wrong": "incorrect", "disconnected": "disconnected"}
WORDS = {"llc": "LLC", "corporation": "Corporation", "partnership": "Partnership", "company": "Company", "person": "Individual", "joint": "Joint owners", "trust": "Trust", "estate": "Estate or heirs", "church": "Church or congregation",
         "government": "Government", "unknown": "Not known"}
STATUS = {"found": "Number found", "weak": "Only weak numbers were found", "none": "No verified number was found", "no owner": "The owner was not found", "several": "Several parcels share this address", "later": "A source did not answer"}
RULES = "Finding a number is not permission to call or text it. Calls and texts still need a check against the Do Not Call list and the owner's consent where the law asks for it."


def owner_kind(name: str, kind: str) -> str:
    if not name:
        return "unknown"
    if kind == "business":
        w = set(biz_key(name).split())
        return "llc" if w & {"LLC", "PLLC"} else "corporation" if w & {"INC", "CORP", "CO", "LTD", "PC", "PA"} else "partnership" if w & {"LP", "LLP", "LLLP"} else "company"
    if kind == "person":
        return "joint" if len(parse_owner(name.replace("; ", " & "), None).people) > 1 else "person"
    return kind if kind in WORDS else "unknown"


def compliance(s, norm: str) -> dict:
    """What is known about whether this number may be called. It never says 'clear' without a list that was really loaded."""
    x = s.scalar(select(Suppressed).where(Suppressed.kind == "phone", Suppressed.norm == norm))
    area, digits = norm[2:5], norm[2:]
    got = s.get(DncList, area) if norm.startswith("+1") else None
    dnc = "on the list" if got and s.get(DncNumber, digits) else "not on the list" if got else "not checked"
    says = {"on the list": "On the Do Not Call list. Don't call it without the owner's consent.", "not on the list": f"Not on the Do Not Call file for {area} loaded on {got.loaded[:10] if got else ''}.",
            "not checked": f"Not checked against the Do Not Call list: no file is loaded for area code {area}."}[dnc]
    if x:
        says = {"dnc": "On your own do-not-call list.", "asked": "This person asked not to be contacted.", "wrong": "Blocked by the team as a wrong number."}.get(x.reason, "Blocked by the team.") + " Don't contact it."
    return {"dnc": dnc, "blocked": x.reason if x else "", "may_contact": "no" if x or dnc == "on the list" else "not cleared", "says": says}


BLOCKS = {"source": "US phone number table", "url": "https://nanpa.com/reports/thousands-block-reports/region"}


def line(norm: str, told: str) -> tuple[str, dict]:
    """Mobile or landline, and how that is known. told: what the record itself says."""
    kind, day = told or contacts.phone(norm).get("type", ""), contacts.blocks()[0]
    says = "The record lists it as a mobile." if told else {
        "mobile": "It comes from a block of numbers that was given to a mobile company.",
        "landline or internet phone": "It comes from a block of numbers that was given to a landline or internet phone company, so a text may not arrive. Some people have taken such a number along to a mobile.",
        "pager": "It comes from a block of numbers that was given to a pager company, so nobody may answer."}.get(kind, "")
    return kind or "not known", {"says": says, **({} if told or not says else {**BLOCKS, "as_of": day})}


def first_name(top: dict) -> str:
    """The first name to write to: only when the record that ties the number to the owner names one person."""
    q = parse_owner(top.get("who") or "", False) if top.get("match") == "same" and (top.get("role") or "self") == "self" else None
    n = q.people[0].first if q and q.kind == "person" and len(q.people) == 1 else ""
    return n.title() if len(n) > 1 else ""


def number(s, x: Score) -> dict:
    """One phone or email with everything that speaks for and against it."""
    b = x.basis or {}
    mark = s.scalar(select(Mark).where(Mark.property_id == x.property_id, Mark.kind == x.kind, Mark.norm == x.subject).order_by(Mark.id.desc()))
    dead = mark or s.scalar(select(Mark).where(Mark.kind == x.kind, Mark.norm == x.subject, Mark.mark == "disconnected").order_by(Mark.id.desc()))
    claims, chk = b.get("claims", []), b.get("check", {})
    rank = {"same": 0, "home": 1, "kin": 2, "review": 3, "household": 4, "nearby": 5, "different": 6}
    claims = sorted(claims, key=lambda c: (c["crm"], rank.get(c["match"], 9), "" if not c["as_of"] else str(9999 - int(c["as_of"][:4] or 0))))
    top = claims[0] if claims else {}
    dates = [c["as_of"] for c in claims if c["as_of"] and c["match"] == top.get("match")]
    kind, how = line(x.subject, chk.get("told", "")) if x.kind == "phone" else ("", {})
    out = {"kind": x.kind, "value": x.subject, "shown": contacts.show(x.subject) if x.kind == "phone" else x.subject, "confidence": x.grade or "UNVERIFIED", "why": x.grade_why, "points": x.value,
           "belongs_to": top.get("named") or top.get("org") or "", "first": first_name(top), "fit": top.get("match", ""), "role": top.get("role", ""), "record_date": max(dates, default=""), "retrieved": top.get("seen", ""), "test": (top.get("tested") or scoring.lasting(max(dates, default=""), kind)) if top.get("match") == "same" and x.kind == "phone" else "",
           "on_lead": any(c["crm"] for c in claims), "mark": dead.mark if dead else TOLD.get(b.get("crm_verdict", ""), ""), "marked": {"by": dead.by, "at": dead.at, "note": dead.note} if dead else None,
           "verification": "confirmed by the owner" if x.grade == "VERIFIED" else "not confirmed by the owner yet",
           "sources": [{"source": c["source"], "office": c["origin"], "url": c["url"], "record_date": c["as_of"], "retrieved": c.get("seen", ""), "says": c["title"], "name": c["named"] or c.get("org") or "", "address": c["at"], "fit": c["match"], "match": "; ".join(c["why"]), "own": c["crm"]} for c in claims],
           "against": [{"source": o["source"], "name": o["name"], "record_date": o["as_of"]} for o in b.get("others", [])]}
    if x.kind == "phone":
        out["type"], out["line"] = kind, how
        out["checks"] = {"format": "valid" if chk.get("ok") else "not valid", "area": chk.get("place") or "", "carrier": "not known", "reachable": "not tested", "subscriber": "not known"}
        out["compliance"] = compliance(s, x.subject)
    return out


def doubt_words(band: str, sm: dict) -> str:
    """Why nobody is sure about the owner. sm: what the search kept about itself."""
    how = sm.get("how") or ""
    if sm.get("outcome") == "owner from the CRM":
        return "no free county list names the owner of this home, so this is the name the CRM has"
    if band == "conflicting":
        return "another record names somebody else"
    if sm.get("late"):
        return f"the better list, {sm['late']}, did not answer, so this can be an earlier owner"
    if "parcels with different owners" in how:
        return "a better list has several parcels with different owners at this address, so it can be one of the others"
    if "not where the map" in how:
        return "the county's list has this street and house number, but not where the map has it, so it can be a home in another town"
    if "more than one county" in how:
        return "the list has this street and house number but does not say the town, and this ZIP code lies in more than one county, so it can be another home"
    return "the record is old or incomplete"


def answer(e, pid: int) -> dict:
    with e.db() as s:
        p = s.get(Property, pid)
        if not p:
            raise ValueError("That property is not here any more.")
        own = s.scalar(select(Score).where(Score.property_id == pid, Score.kind == "owner"))
        recs = [{"name": v.value, "stance": v.stance, "why": v.why, "source": src.name, "office": src.origin, "url": r.url, "record_date": r.as_of, "retrieved": r.fetched[:10]}
                for v, r, src in s.execute(select(Evidence, RawRecord, Source).join(RawRecord, Evidence.raw_id == RawRecord.id).join(Source, RawRecord.source_id == Source.id).where(Evidence.property_id == pid, Evidence.field == "owner").order_by(Evidence.id))]
        found = sorted((number(s, x) for x in s.scalars(select(Score).where(Score.property_id == pid, Score.kind.in_(("phone", "email"))))), key=lambda n: (ORDER.get(n["confidence"], 9), -n["points"], n.get("type") != "mobile"))        # of two that are equally sure, the one that takes a text goes first
        firms = [l.business_id for l in s.scalars(select(Link).where(Link.property_id == pid, Link.role == "owner", Link.business_id.is_not(None), Link.current == 1))]
        behind = []
        for l in s.scalars(select(Link).where(Link.of_business_id.in_(firms), Link.current == 1)) if firms else []:
            who = s.get(Person, l.person_id) if l.person_id else s.get(Business, l.business_id)
            behind.append({"name": who.display, "title": l.title or l.role, "agent": l.role == "agent"})
        sm = p.summary or {}
    kind = owner_kind(p.owner, p.owner_kind)
    phones = [{**n, "first": "" if kind == "estate" else n["first"]} for n in found if n["kind"] == "phone" and n["mark"] not in scoring.DEAD]
    good = [n for n in phones if n["confidence"] in scoring.GOOD]
    doubt = [n for n in phones if n["confidence"] == "LOW"]
    status = "found" if good else "weak" if doubt else "several" if not p.owner and sm.get("outcome") == "several parcels" else "later" if not p.owner and sm.get("outcome") == "source did not answer" else "no owner" if not p.owner else "none"
    flag = "" if not p.owner or not own or own.band in ("verified", "probable") else "Check the owner by hand: " + doubt_words(own.band, sm)
    if kind in ("trust", "estate") and not flag:
        flag = f"The owner is {'a trust' if kind == 'trust' else 'an estate'}: the person to speak to is the {'trustee' if kind == 'trust' else 'executor or an heir'}, and the record may not name them."
    words = {"parcel": "the owner on record", "transfers": "deeds", "tax": "taxes", "entity": "the company", "contacts": "phone numbers", "prepare": "the whole list", "by_phone": "who else has the number", "owned_by": "other homes"}
    free = [{**a, "for": words.get(a["for"], a["for"])} for a in sm.get("asked", [])]
    return {"status": status, "says": STATUS[status], "property": {"id": p.id, "address": p.line, "county": p.county, "state": p.state, "parcel": p.apn, "lead_id": p.lead_id},
            "owner": {"name": p.owner, "kind": kind, "kind_words": WORDS[kind], "mailing": p.mailing, "points": own.value if own else 0, "sure": bool(own and own.band in ("verified", "probable")), "review": flag, "records": recs, "behind": behind[:12]},
            "phones": phones, "emails": [n for n in found if n["kind"] == "email" and n["mark"] not in scoring.DEAD], "ruled_out": [n for n in found if n["mark"] in scoring.DEAD],
            "asked": free, "later": list(dict.fromkeys(a["source"] for a in free if a.get("later"))), "cost": 0, "currency": "USD", "errors": sm.get("errors", []), "notes": sm.get("notes", []), "outcome": sm.get("outcome", ""), "researched": p.researched, "rules": RULES}


def clean_line(b: dict) -> dict:
    """What the page sends, in the engine's own words, with the plain mistakes said plainly."""
    out = {k: b[k] for k in ("address", "city", "state", "zip", "county", "fips", "apn", "lead_id", "crm") if b.get(k)}
    if not str(out.get("address") or "").strip() and not (out.get("apn") and out.get("county") and out.get("state")):
        raise ValueError("Type the home's address, for example 12 Oak St, Akron, OH 44306.")
    if len(str(out.get("address") or "")) > 200:
        raise ValueError("That is too long for one address. This looks up one home at a time.")
    if re.search(r"[\n\r]", str(out.get("address") or "").strip()):
        raise ValueError("Type one address at a time.")
    if not out.get("zip"):
        a = parse_line(str(out.get("address") or ""))
        if not a.state and not state2(out.get("state")):
            raise ValueError("Add the state, for example 12 Oak St, Akron, OH 44306.")
        if out.get("address") and not (a.number or a.po_box or out.get("apn")):
            raise ValueError("The address needs a house number, for example 12 Oak St, Akron, OH 44306.")
    return out
