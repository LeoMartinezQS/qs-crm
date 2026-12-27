"""Research on one property, from the address to scored owners, phones and emails.

First every source is asked, with nothing written. Then all of it is stored in one go, so a run that breaks leaves nothing half done
and running it again changes nothing that did not change at the source."""
from __future__ import annotations

import json
import re
import threading
import time
from concurrent.futures import ThreadPoolExecutor, wait
from dataclasses import dataclass, field
from datetime import date, timedelta

from sqlalchemy import delete, func, or_, select

from . import audit, contacts, scoring
from .db import (Address, Benchmark, Business, Claim, Contact, Defect, Evidence, Link, Listed, Mark, Match, Person, Property, RawRecord, Review, Score, Setting, Source, Suppressed, Transfer, connect, now, sha)
from .net import Client, SourceError
from .registry import Registry
from .resolve import name_strength, same_business, same_person, turned
from .sources.base import Ask, Connector, Found
from .sources.others import OFF_MAP, Census
from .text import Addr, Name, biz_core, biz_key, compare_addr, door, make_addr, owner_kind, parse_line, parse_owner, passed, squash, state2, upper

INHERIT = re.compile(r"EXECUT|ADMINISTRAT|\bHEIR|PROBATE|INHERIT|PERSONAL REP|\bWILL\b|DISTRIBUTION|DESCENT|\bEXED\b|DEVISE", re.I)
FORCED = re.compile(r"SHERIFF|FORECLOS|TRUSTEE'?S? DEED|TAX DEED|REFEREE|\bREFD\b|\bREF\b|LIS PENDENS|NOTICE OF DEFAULT|MARSHAL|IN LIEU", re.I)
FLAGS = {"absentee": "Absentee owner", "out_of_state": "Out-of-state owner", "llc": "Company-owned", "inherited": "Inherited (documented)", "recent": "Recently transferred", "multi": "Owns several properties", "mailing_differs": "Mailing address differs", "estate": "Estate-related", "distressed": "Possible distress"}

PROPOSE = 50                                      # a phone or email below this is shown with the research and never proposed for the CRM: the name fits, and nothing else does


def _habits(src) -> tuple[bool | None, str | None]:
    """How this list writes people: see names.read. Nothing is known of a list that serves many counties, because every county has its own way."""
    return src.s.get("last_first"), src.s.get("comma")


@dataclass
class Got:
    src: object                                   # the connector
    f: Found


@dataclass
class Case:
    """Everything found for one property before any of it is stored."""
    ask: Ask
    line: str
    lead_id: str = ""
    crm: dict = field(default_factory=dict)
    parcels: list = field(default_factory=list)
    several: list = field(default_factory=list)
    transfers: list = field(default_factory=list)
    entities: list = field(default_factory=list)
    contacts: list = field(default_factory=list)
    reverse: list = field(default_factory=list)
    taxes: list = field(default_factory=list)
    also_owns: int | None = None
    notes: list = field(default_factory=list)      # what could not be asked or found, in plain words
    errors: list = field(default_factory=list)     # sources that did not answer: worth trying again
    silent: int = 0                               # parcel lists that gave no answer, so that "not found" is never said for them
    late: str = ""                                # the better list that gave no answer before another copy named the owner
    again: bool = False                           # and it is worth asking once more
    coverage: dict | None = None
    how: str = ""
    lists: int = 0                                # owner lists that cover this home, its county's own and the state's
    quick: bool = False                            # one home, and a person is waiting for the answer
    mapped: bool = False                           # the map service was asked for this address, and once is enough
    wide: bool = False                             # nobody said the county, and the ZIP code lies in several
    asked: list = field(default_factory=list)      # every source that was asked and what came of it


class Engine:
    def __init__(self, cfg, http: Client | None = None, mail=None, seed=True):
        self.cfg = cfg
        self.eng, self.db = connect(cfg.db)
        self.http = http or Client()
        self.long, self.lists = connect(cfg.lists, [Listed.__table__])
        self.reg = Registry(self.db, self.http, cfg.contact, self.lists, cfg.home)
        self.census = Census(self.http)
        self.mail = mail or contacts.Mail()
        self._write = threading.Lock()
        if seed:
            self.reg.seed()
            self._shipped()
        for host, gap in {"geocoding.geo.census.gov": 0.3, "npiregistry.cms.hhs.gov": 0.6, "www.sec.gov": 0.2}.items():
            self.http.set_gap(host, gap)

    def _shipped(self):
        """The accuracy measured and the problems found while building it, so that the QA page shows them on every computer."""
        from .registry import data_file
        load = lambda f: json.loads(data_file(f).read_text(encoding="utf-8")) if data_file(f).exists() else []
        with self.db() as s:
            for b in load("benchmarks.json"):
                if not s.scalar(select(Benchmark).where(Benchmark.name == b["name"], Benchmark.at == b["at"], Benchmark.n == b["n"])):
                    s.add(Benchmark(**b))
            known = {d.what for d in s.scalars(select(Defect).where(Defect.origin == "build"))}
            s.add_all(Defect(**{"at": "2026-12-25", "state": "fixed", "origin": "build", **d}) for d in load("defects.json") if d["what"] not in known)
            s.commit()

    # ================================================================ asking
    def _try(self, case: Case, src, fn, *a, default=None):
        t, r, said, later = time.time(), None, "", False
        try:
            r = fn(*a)
            self.reg.heard(src.key)
            return r
        except SourceError as e:
            said, later = str(e), e.kind == "later"
            if e.kind in ("bad", "later"):
                case.notes.append(f"{src.name}: {e}")
            else:
                case.errors.append(f"{src.name}: {e}")
            if not later:                                                      # a long list that is on its way is nothing that went wrong
                self.reg.heard(src.key, str(e), e.kind == "blocked")
        except (KeyError, ValueError, TypeError, IndexError) as e:            # the source changed its shape: that is a finding, not a crash
            said = f"answered in a way the engine does not know ({type(e).__name__})"
            case.notes.append(f"{src.name} {said}")
            self.reg.heard(src.key, f"unknown answer: {type(e).__name__}: {e}")
        finally:
            n = r[0] if isinstance(r, tuple) else r
            case.asked.append({"key": src.key, "source": src.name, "for": fn.__name__, "records": len(n) if isinstance(n, list) else 0, "seconds": round(time.time() - t, 1), "error": said, **({"later": 1} if later else {})})
        return default if default is not None else []

    def _ask_all(self, case: Case, tasks: list[tuple], within: float) -> list[tuple]:
        """[(source, question, argument)] side by side, answers in the same order. One slow office must not hold up the others: who has not answered in time is left out, and that is said."""
        if not tasks:
            return []
        own = [Case(case.ask, case.line) for _ in tasks]                            # each question writes its notes on a sheet of its own, so a late one can't write into a finished answer
        pool = ThreadPoolExecutor(min(12, len(tasks)))
        jobs = [pool.submit(self._try, c, src, fn, a) for c, (src, fn, a) in zip(own, tasks)]
        wait(jobs, timeout=within)
        out = []
        for j, c, (src, fn, _) in zip(jobs, own, tasks):
            ok = j.done()
            if ok:
                for k in ("notes", "errors", "asked"):
                    getattr(case, k).extend(getattr(c, k))
            else:
                case.errors.append(f"{src.name}: no answer within {within:.0f} seconds")
                case.asked.append({"key": src.key, "source": src.name, "for": fn.__name__, "records": 0, "seconds": round(within, 1), "error": f"no answer within {within:.0f} seconds"})
            out.append((src, (j.result() or []) if ok else []))
        pool.shutdown(wait=False, cancel_futures=True)
        return out

    def look(self, inp: dict, quick=False) -> Case:
        """inp: {address, city, state, zip, county, apn, lead_id, crm: {owner, mailing, parcel, phones, emails, tier, contacts}}. Asks the sources, stores nothing."""
        a = make_addr(inp.get("address"), inp.get("city"), inp.get("state"), inp.get("zip")) if inp.get("city") or inp.get("zip") else parse_line(inp.get("address", ""))
        if not a.state and state2(inp.get("state")):
            a = Addr(**{**a.__dict__, "state": state2(inp["state"])})
        ask = Ask(a, squash(inp.get("county")), apn=squash(inp.get("apn")))
        case = Case(ask, a.line() or squash(inp.get("address")), str(inp.get("lead_id") or ""), inp.get("crm") or {}, quick=quick)
        ask.fips = str(inp.get("fips") or "") or self.reg.county(ask.county, a.state)
        geo = None
        if not ask.fips and a.number:
            geo = self._geo(case)
        maybe = [] if ask.fips or not a.number else self.reg.around(a.zip, a.state)         # the map service does not know one address in ten. Then the ZIP code says which counties it can be in
        case.wide, hit = len(maybe) > 1, ""
        for ask.fips in maybe or [ask.fips]:
            sources, case.coverage = self.reg.parcels(ask.fips, a.state)
            if geo is None and a.number and not ask.lat and any(s.by_map for s in sources[:3]):
                geo = self._geo(case)
            self._parcel(case, sources)
            if self._sure(case) or case.several:
                hit = ask.fips
                break
            hit = hit or (ask.fips if case.parcels else "")
        if case.wide and ask.fips != (hit or maybe[0]):                         # back to the county that has the home, or else to the one that has most of the ZIP code
            ask.fips = hit or maybe[0]
            sources, case.coverage = self.reg.parcels(ask.fips, a.state)
        if not case.parcels and not case.several and geo is None and a.number and sources and not ask.lat and not case.errors:
            if self._geo(case):                                             # try once more by map point
                case.how = ""
                self._parcel(case, sources)
        case.lists = len(sources)
        old = bool(case.parcels) and (scoring.age(case.parcels[0].f.as_of) or 0) > 2.5
        if (old or not self._sure(case)) and not case.several and a.number:     # the county is silent, does not know the home, or its list is years old: the state's own list may know more
            whole = self.reg.whole(a.state, {x.key for x in sources})
            case.lists += len(whole)
            if whole and (ask.lat or not any(x.by_map for x in whole) or self._geo(case) or not all(x.s.get("near") for x in whole)):
                self._parcel(case, whole, True)
            elif whole:
                case.how = case.how or OFF_MAP
        if not case.lists and not case.parcels:
            case.notes.append(f"No free county source for {case.coverage['name'] + ', ' + case.coverage['state'] if case.coverage else 'this address'}. The owner has to be looked up by hand" + (f": {case.coverage['assessor_url']}" if case.coverage and case.coverage["assessor_url"] else "."))
        top = case.parcels[0].f.data if case.parcels else {}
        if top.get("apn"):
            ask.apn = ask.apn or top["apn"]
        if top.get("site") and a.number and not (ask.addr.zip or ask.addr.city) and (top["site"].zip or top["site"].city):      # came with the county only: the county's own record says where it is
            ask.addr = Addr(**{**ask.addr.__dict__, "zip": top["site"].zip, "city": top["site"].city})
            case.line = ask.addr.line()
        with ThreadPoolExecutor(1) as other:                                    # the deeds and the owner's numbers are two questions to different offices
            deeds = other.submit(self._history, case)
            self._owner_side(case, top)
            deeds.result()
        return case

    def _geo(self, case: Case):
        if case.mapped:
            return None
        case.mapped = True
        try:
            g = self.census.find(case.ask.addr.line(), case.quick)
        except SourceError as e:
            case.notes.append(f"The map lookup did not answer ({e})")
            case.silent += 1
            return None
        if g and not g["several"]:
            k = case.ask
            k.fips, k.county, k.lat, k.lon = k.fips or g["fips"], k.county or g["county"], g["lat"], g["lon"]
            if not k.addr.zip or not k.addr.city:
                k.addr = Addr(**{**k.addr.__dict__, "zip": k.addr.zip or g["zip"], "city": k.addr.city or upper(g["city"]), "state": k.addr.state or g["state"]})
                case.line = k.addr.line()
            return g
        return None

    def _parcel(self, case: Case, sources, more=False):
        """more: these lists are asked although another one knows the home already"""
        missed, down = "", False
        first = {}
        if case.quick and len(sources) > 1:                                      # a person is waiting: the best lists are asked side by side, and still weighed in their order
            some = [x for x in sources[:3] if not self.reg.rests(x.key)]
            first = {x.key: r for x, r in self._ask_all(case, [(x, x.parcel, case.ask) for x in some], 25)}
        for src in sources:
            if at := self.reg.rests(src.key):
                why = f"{src.name}: it did not answer several times in a row and is asked again after {time.strftime('%H:%M', time.localtime(at))}"
                if why not in case.errors:
                    case.errors.append(why)
                missed, down = missed or src.name, True
                continue
            if src.s.get("near") and any(g.src.origin == src.origin for g in case.parcels):       # another copy of the same list proves nothing and is slow to ask
                continue
            if case.quick and case.parcels and src.key not in first and not more:
                break
            got = first[src.key] if src.key in first else self._try(case, src, src.parcel, case.ask, default=())
            case.silent += not got
            found, why = got or ([], "")
            if not case.parcels and (not got or "does not know this address" in why):
                missed, down = missed or src.name, down or not got and bool(case.errors)
            case.how = case.how or why
            if len(found) == 1 or found and len({tuple(map(upper, f.data["owners"])) for f in found}) == 1:
                if not case.parcels:
                    case.late, case.again = missed or case.late, down or case.again
                if case.several and not self._settles(case, found[0].data["site"]):
                    found[0].data["how"] += f", but {case.several[0].src.name} has {len(case.several)} parcels with different owners at this address"
                if case.wide and not (found[0].data["site"].city or found[0].data["site"].zip):
                    found[0].data["how"] += ", but this list does not say the town, and the ZIP code lies in more than one county"
                case.parcels.append(Got(src, found[0]))
                if len(self._sure(case)) == 2:
                    break
            elif found and not case.several and not (more and case.parcels):
                case.several = [Got(src, f) for f in found]
        if not case.parcels:
            case.late, case.again = missed or case.late, down or case.again      # in case the list of the whole state knows the home
        else:                                                                   # a record that can be another home says nothing next to one that is this home
            case.parcels = (self._sure(case) or case.parcels)[:2]
            self._turn(case)
            case.how = case.parcels[0].f.data["how"]

    @staticmethod
    def _settles(case: Case, at: Addr) -> bool:
        """A better list has several parcels at this address and could not say which one it is. A list with one of them only knows it when it says what the better one does not: the unit that is looked for, or the town."""
        unit, says = case.ask.addr.unit, lambda a: bool(a.city or a.zip)
        return bool(unit and at.unit and door(at.unit) == door(unit)) or says(at) and not any(says(g.f.data["site"]) for g in case.several)

    @staticmethod
    def _tie(d: dict) -> str:
        """How a list's record was tied to the home: apn | exact | close | one of (a better list has several parcels at this address) | far (the same address, but not where the map has it) | wide (the same address, in one of several counties it can be in)"""
        w = d["how"]
        return "apn" if "parcel number" in w else "one of" if "parcels with different owners" in w else "far" if "not where the map" in w else "wide" if "more than one county" in w else "close" if any(x in w for x in ("missing on one side", "the map point", "another town's name")) else "exact"

    def _turn(self, case: Case):
        """Two lists that name different owners for one home: the one that shows it at a later time goes first."""
        if len(case.parcels) == 2:
            a, b = ({"owner": g.f.data["owners"], "sale": g.f.data["sale_date"], "as_of": g.f.as_of, "dated": g.f.data["dated"], "of": _habits(g.src)} for g in case.parcels)
            if b["owner"] and self._after(b, a) and not (a["owner"] and self._same_owner(parse_owner(a["owner"][0], *a["of"]), parse_owner(b["owner"][0], *b["of"]))[0]):
                case.parcels.reverse()

    @staticmethod
    def _after(b: dict, a: dict) -> bool:
        """Does record b show a home at a later time than record a? The newer sale says so, unless the data of the other list are from well after that sale. Otherwise it is the day the data are from.
        dated: that day is known. When somebody touched the list, or put a copy online, says nothing about it."""
        when = lambda t: int(t[:4]) + (int(t[5:7] or 7) - 1) / 12 if t[:4].isdigit() else 0                # 2024 is the middle of 2024
        later = b["dated"] and a["dated"] and when(b["as_of"]) > when(a["as_of"]) + .4
        if a["sale"] and b["sale"] and a["sale"][:7] != b["sale"][:7]:
            new, old = (b, a) if b["sale"] > a["sale"] else (a, b)
            return later if old["dated"] and new["dated"] and when(old["as_of"]) > max(when(new["sale"]) + .5, when(new["as_of"]) + .4) else new is b
        return later or bool(b["sale"] and not a["sale"] and a["dated"] and when(b["sale"]) > when(a["as_of"]))

    def _sure(self, case: Case) -> list:
        return [g for g in case.parcels if self._tie(g.f.data) not in scoring.UNSURE]

    def _history(self, case: Case):
        if not case.ask.apn:
            return
        for src in self.reg.usable("transfers", "tax"):
            if not src.covers(case.ask):
                continue
            if "transfers" in src.does:
                case.transfers += [Got(src, f) for f in self._try(case, src, src.transfers, case.ask)]
            if "tax" in src.does:
                case.taxes += [Got(src, f) for f in self._try(case, src, src.tax, case.ask)]

    def _owner_side(self, case: Case, top: dict):
        """Companies behind the name, and phones and emails that public records tie to the owner."""
        party = self.party(case)
        if not party:
            return
        named, mail = self.told(case)
        places = [case.ask.addr] + ([top["mail"]] if top.get("mail") else []) + ([mail] if mail else [])
        asks, county, within = [], (case.coverage or {}).get("name") or case.ask.county, 20 if case.quick else 90
        if party.kind in ("business", "church"):
            b = Ask(case.ask.addr, county, case.ask.fips, apn=case.ask.apn, business=party.raw, places=places)
            for src, rows in self._ask_all(case, [(x, x.entity, b) for x in self.reg.usable("entity") if x.covers(b)], within):
                case.entities += [Got(src, f) for f in rows]
            asks.append(b)
            for g in case.entities:                                            # the people a state names for this exact company
                if same_business(party.raw, g.f.data["name"]).decision == "same":
                    for p in g.f.data["people"]:
                        n = parse_owner(p["name"]) if p["name"] else None
                        if n and n.kind == "person" and n.people and "agent" not in p["title"].lower():
                            asks.append(Ask(case.ask.addr, county, case.ask.fips, person=n.people[0], places=places + ([p["address"]] if p["address"] else [])))
        for n in party.people[:3] + [n for n in named if not any(name_strength(n, m)[0] >= 0.7 for m in party.people)] + [turned(n) for n in party.people[:2] if n.first and not n.order_known]:      # JAMES THOMAS: nothing says which one is the last name, so both are asked for
            asks.append(Ask(case.ask.addr, county, case.ask.fips, apn=case.ask.apn, person=n, places=places))
        if not asks:                                                           # a trust or an estate that names nobody
            return
        asks = asks[:5]
        people = [x for x in self.reg.usable("contacts") if any(x.covers(a) for a in asks)]
        more = self._mail_county(case, top, people)
        for a in asks:
            a.counties = more
        for src in people:                                                     # a county's list that has to be fetched first takes as long as it takes: it is the best source there is
            if hasattr(src, "prepare"):
                self._try(case, src, src.prepare, asks[0])
        seen = set()
        for src, rows in self._ask_all(case, [(x, x.contacts, a) for a in asks for x in people if x.covers(a)], within):
            for f in rows:
                k = (src.key, sha(f.raw), f.data["phone"], f.data["email"], f.data.get("door"))
                if k not in seen:
                    seen.add(k)
                    case.contacts.append(Got(src, f))
        case.contacts = self._closest(case.contacts)
        mine = [g for g in case.contacts if g.f.data["phone"] and self._whose(party, places, [], g.f.data)[0] == "same"]
        numbers = list(dict.fromkeys(x["norm"] for x in (contacts.phone(g.f.data["phone"]) for g in mine or ([] if case.quick else case.contacts)) if x["ok"] and x["norm"].startswith("+1")))
        for src, rows in self._ask_all(case, [(x, x.by_phone, n[2:]) for n in numbers[:4] for x in people if type(x).by_phone is not Connector.by_phone], 12 if case.quick else 60):      # who else has the same number
            case.reverse += [Got(src, f) for f in rows]
        if case.parcels and party.kind != "government" and not case.quick:
            src = case.parcels[0].src
            rows = self._try(case, src, src.owned_by, top["owners"][0], default=None) if top.get("owners") else None
            if rows:
                mine = [f for f in rows if f.data["owners"] and upper(f.data["owners"][0]) == upper(top["owners"][0]) and (party.kind in ("business", "trust") or top.get("mail") and f.data["mail"] and compare_addr(top["mail"], f.data["mail"])[0] in ("exact", "close"))]
                case.also_owns = len({f.data["apn"] or f.data["site_raw"] for f in mine})

    @staticmethod
    def _closest(rows: list[Got]) -> list[Got]:
        """A business at the owner's door can turn up for the company, for its manager and for a second owner. The record that has most in common with one of them is kept: the name itself, a word of it, nothing."""
        tie = lambda g: 0 if "door" not in g.f.data else 1 if g.f.data["door"] else 2
        one, best = lambda g: (g.src.key, g.f.data.get("org"), g.f.data["phone"]), {}
        for g in rows:
            best[one(g)] = min(tie(g), best.get(one(g), 2))
        return [g for g in rows if tie(g) in (0, best[one(g)])]

    def _mail_county(self, case: Case, top: dict, people: list) -> list[tuple[str, str]]:
        """Some states keep their voters county by county. An owner whose tax bill goes to another town there is on that county's list, not on the home's."""
        m, a = top.get("mail"), case.ask.addr
        if not m or not m.number or m.zip and m.zip == a.zip or not any(getattr(x, "by_county", False) and m.state in x.s["states"] for x in people):
            return []
        try:
            g = self.census.find(m.line(), case.quick)
        except SourceError:
            return []
        return [(m.state, g["county"])] if g and g["county"] and not g["several"] else []

    @staticmethod
    def told(case: Case):
        """People and a mailing address that the public list behind a lead names besides the owner on the roll: the person behind a company, mostly."""
        out = []
        for x in (case.crm.get("people") or [])[:2]:
            q = parse_owner(str(x), False)
            if q.kind == "person" and q.people and q.people[0].first and q.people[0].last:
                out.append(q.people[0])
        a = parse_line(str(case.crm.get("mail") or ""))
        return out, a if a.state and a.city else None

    @staticmethod
    def known(case: Case) -> str:
        """The owner the CRM already has for this home, from the daily county lookup or typed in by hand. Only used where no list names one."""
        said = [case.crm.get("owner")] + list(case.crm.get("people") or [])[:1]
        return next((x for x in map(squash, said) if x), "")[:300]

    def party(self, case: Case):
        for g in case.parcels:
            if g.f.data["owners"]:
                own = g.f.data["owners"]
                kinds = [owner_kind(x) for x in own]
                if kinds[0] != "person" and not (kinds[0] == "estate" and not {"business", "government", "church"} & set(kinds)):
                    own = own[:1]                                                   # a company or a trust, and more of its name or its address on the next line
                p = parse_owner(" & ".join(own), *_habits(g.src))
                p.lines = own
                return p
        said = "" if case.several else self.known(case)
        return parse_owner(said, None if case.crm.get("owner") else False) if said else None

    # ================================================================ storing
    def lookup(self, inp: dict, by: str = "engine") -> dict:
        """One home, with a person waiting: the owner of record and every number a free official record ties to them. See lookup.answer for the shape."""
        from .lookup import answer
        t = time.time()
        case = self.look(inp, quick=True)
        with self._write, self.db() as s:
            pid = self._store(s, case).id
            s.commit()
        return {**answer(self, pid), "seconds": round(time.time() - t, 1)}

    def research(self, inp: dict, by: str = "engine") -> dict:
        case = self.look(inp)
        with self._write:                                                       # one writer: the network part above runs side by side, this part does not
            with self.db() as s:
                p = self._store(s, case)
                s.commit()
                out = {"property_id": p.id, "outcome": p.summary["outcome"], "notes": case.notes, "retry": bool(case.errors and not case.parcels and not case.several), "better": bool(case.late and case.again), "errors": case.errors, "owner": p.owner}
        return out

    def _raw(self, s, src_id: int, f: Found) -> RawRecord:
        h = sha([f.what, f.raw])
        r = s.scalar(select(RawRecord).where(RawRecord.source_id == src_id, RawRecord.hash == h))
        if r:
            r.seen = now()
            return r
        r = RawRecord(source_id=src_id, ref=str(f.ref)[:200], url=f.url[:1000], body=f.raw, hash=h, as_of=f.as_of)
        s.add(r)
        s.flush()
        return r

    def _address(self, s, a: Addr | None) -> int | None:
        if not a or not a.street:
            return None
        x = s.scalar(select(Address).where(Address.key == a.key[:300]))
        if not x:
            x = Address(key=a.key[:300], line=a.line()[:300], city=a.city, state=a.state, zip=a.zip)
            s.add(x)
            s.flush()
        return x.id

    def _link(self, s, role: str, **k) -> None:
        title, since, cur, raw = k.pop("title", ""), k.pop("since", ""), k.pop("current", 1), k.pop("raw_id", None)
        key = sha([role, sorted((a, b) for a, b in k.items() if b)])
        x = s.scalar(select(Link).where(Link.key == key))
        if not x:
            x = Link(key=key, role=role, **k)
            s.add(x)
        x.title, x.since, x.current, x.raw_id = title[:120], since or x.since or "", cur, raw or x.raw_id
        s.flush()

    def _person(self, s, n: Name, places: list[Addr], prop_id: int, raw_id: int) -> Person:
        """The same row only when a name fits AND an address or this property ties the two. Everybody else gets a row of their own."""
        for x in s.scalars(select(Person).where(Person.last == n.last)):
            ls = s.scalars(select(Link).where(Link.person_id == x.id)).all()
            theirs = [parse_line(a.line) for a in (s.get(Address, l.address_id) for l in ls if l.address_id)]
            here = ["both are on this property's record"] if any(l.property_id == prop_id for l in ls) else []
            v = same_person(Name(x.first, x.middle, x.last, x.gen), n, theirs, places, extra=here)
            if v.decision == "same":
                if n.display() not in x.variants:
                    x.variants = x.variants + [n.display()]
                if len(n.middle) > len(x.middle) and n.first == x.first:
                    x.middle, x.display = n.middle, n.display()
                return x
        x = Person(first=n.first, middle=n.middle, last=n.last, gen=n.gen, display=n.display(), variants=[n.display()])
        s.add(x)
        s.flush()
        return x

    def _business(self, s, name: str, kind="business", state="", number="") -> Business:
        k = biz_key(name)[:250]
        for x in s.scalars(select(Business).where(Business.key == k)):
            if not (number and x.number and number != x.number) and not (state and x.state and state != x.state):
                x.state, x.number = x.state or state, x.number or number
                return x
        x = Business(key=k, display=squash(name)[:250], kind=kind, state=state, number=number)
        s.add(x)
        s.flush()
        return x

    def _match(self, s, prop_id, left: str, right: str, raw_id, v):
        m = s.scalar(select(Match).where(Match.property_id == prop_id, Match.left == left[:300], Match.right == right[:300], Match.raw_id == raw_id))
        if m and m.method == "reviewer":                                          # a person's ruling is never undone by a new run
            return m.decision, m.score, m.why
        if not m:
            m = Match(property_id=prop_id, left=left[:300], right=right[:300], raw_id=raw_id)
            s.add(m)
        m.method, m.score, m.decision, m.why, m.at = v.method, v.score, v.decision, v.why, now()
        s.flush()
        return v.decision, v.score, v.why

    def _evidence(self, s, prop_id, raw_id, field_, value, stance, why, subject=""):
        e = s.scalar(select(Evidence).where(Evidence.property_id == prop_id, Evidence.field == field_, Evidence.raw_id == raw_id, Evidence.value == str(value)[:500]))
        if not e:
            e = Evidence(property_id=prop_id, field=field_, raw_id=raw_id, value=str(value)[:500])
            s.add(e)
        e.stance, e.why, e.subject, e.at = stance, why[:400], subject[:300], now()
        s.flush()

    def _property(self, s, case: Case) -> Property:
        a = case.ask.addr
        key = a.key + ("" if a.zip or a.city else "|" + case.ask.fips) if a.number and a.name else f"{case.ask.fips}|{case.ask.apn}" if case.ask.apn else upper(case.line)
        p = s.scalar(select(Property).where(Property.lead_id == case.lead_id)) if case.lead_id else None
        if not p or p.key != key[:300]:
            p = s.scalar(select(Property).where(Property.key == key[:300])) or Property(key=key[:300])
        if not p.id:
            s.add(p)
        p.lead_id = case.lead_id or p.lead_id or ""
        p.line, p.number, p.street, p.unit, p.city, p.state, p.zip = case.line[:300], a.number, a.street[:200], a.unit, a.city, a.state, a.zip
        p.county, p.fips = (case.coverage or {}).get("name") or case.ask.county or p.county or "", case.ask.fips or p.fips or ""
        p.lat, p.lon = case.ask.lat or p.lat, case.ask.lon or p.lon
        s.flush()
        return p

    def _store(self, s, case: Case) -> Property:
        p = self._property(s, case)
        s.execute(delete(Evidence).where(Evidence.property_id == p.id))              # evidence is worked out again from the records, which stay
        s.execute(Link.__table__.update().where(Link.property_id == p.id, Link.role.in_(("owner", "mailing"))).values(current=0))
        rec, records = None, []
        for g in case.parcels:
            raw, d = self._raw(s, g.src.id, g.f), g.f.data
            if rec is None:
                rec = d
                p.apn, p.use, p.assessed, p.market = d["apn"][:60], d["use"][:160], d["assessed"], d["market"]
                p.year_built, p.sqft, p.acres = d["year_built"], d["sqft"], d["acres"]
                p.owner, p.mailing = "; ".join(d["owners"])[:300], (d["mail"].line() if d["mail"] else d["mail_raw"])[:300]
            if d["owners"]:
                records.append({"name": "; ".join(d["owners"]), "origin": g.src.origin, "source": g.src.name, "reliability": g.src.reliability, "as_of": g.f.as_of, "dated": d["dated"], "raw": raw.id, "sale": d["sale_date"],
                                "how": self._tie(d), "how_words": d["how"], "habits": _habits(g.src)})
            if d["sale_date"]:
                self._transfer(s, p, raw, {"date": d["sale_date"], "price": d["sale_price"], "deed": d["deed"], "kind": "last sale on the county record", "seller": "", "buyer": ""})
        if rec is None:
            p.owner, p.mailing = p.owner if case.errors else "", p.mailing if case.errors else ""
        told = "" if case.several or rec and p.owner else self.known(case)              # no list names the owner of this home, but the CRM does
        if told and p.owner and self._same_owner(parse_owner(p.owner, None), self.party(case))[0]:
            told = ""                                                               # the county did not answer this time, and its last word was the same person
        if told:
            p.owner, p.mailing = told, squash(case.crm.get("mailing") or case.crm.get("mail"))[:300] or (p.mailing if rec else "")
        for g in case.several:
            raw = self._raw(s, g.src.id, g.f)
            self._evidence(s, p.id, raw.id, "owner", "; ".join(g.f.data["owners"]) or "no name", "info", f"one of several parcels at this address{', unit ' + g.f.data['site'].unit if g.f.data['site'].unit else ''}")
        for g in case.transfers:
            self._transfer(s, p, self._raw(s, g.src.id, g.f), g.f.data)
        party = self.party(case)
        p.owner_kind = party.kind if party else ""
        places = [case.ask.addr] + ([rec["mail"]] if rec and rec["mail"] else [])
        owner_ids = self._owners(s, p, party, places, records, rec, case)
        deeds = [(g, self._raw(s, g.src.id, g.f)) for g in case.transfers]
        graded = self._grade_owner(s, p, party, records, deeds, rec, case)
        self._score(s, p, "owner", p.owner or "not found", scoring.owner(graded, self._ruling(s, p, "owner", p.owner), case.late, bool(told)))
        firms = self._firms(s, p, party, case, owner_ids)
        self._contacts(s, p, party, places, case, owner_ids, firms)
        self._flags(p, case, rec, party, deeds)
        p.researched = now()
        outcome = "owner from the CRM" if told else "owner found" if p.owner else "several parcels" if case.several else "source did not answer" if case.errors or case.silent else "not on the map" if case.how == OFF_MAP else "not found" if case.lists else "no source here"
        n = lambda k: s.scalar(select(func.count()).select_from(Score).where(Score.property_id == p.id, Score.kind == k, Score.band != "not_found"))
        p.summary = {"outcome": outcome, "how": case.how, "notes": case.notes, "errors": case.errors, "also_owns": case.also_owns, "phones": n("phone"), "emails": n("email"), "coverage": case.coverage, "asked": case.asked, "late": case.late, "crm": {k: v for k, v in case.crm.items() if k != "contacts"},
                     "sources": sorted({g.src.name for part in (case.parcels, case.several, case.transfers, case.entities, case.contacts, case.taxes) for g in part})}
        self._propose(s, p, case, rec)
        s.flush()
        return p

    def _transfer(self, s, p, raw, d):
        x = s.scalar(select(Transfer).where(Transfer.property_id == p.id, Transfer.date == d["date"], Transfer.deed == d["deed"][:80], Transfer.buyer == d["buyer"][:300]))
        if not x:
            s.add(Transfer(property_id=p.id, raw_id=raw.id, date=d["date"], price=d["price"], deed=d["deed"][:80], kind=d["kind"][:120], seller=d["seller"][:300], buyer=d["buyer"][:300]))
            s.flush()

    def _owners(self, s, p, party, places, records, rec, case) -> dict:
        """{'people': [(id, Name)], 'business': id}"""
        out = {"people": [], "business": None}
        if not party:
            return out
        since = rec["sale_date"] if rec else ""
        if records:
            raw = records[0]["raw"]
        else:                                                                       # no list names anybody: the name is the one the CRM has, and that is where it says it comes from
            raw = self._raw(s, self._crm().id, Found("crm", {"owner": party.raw, "lead": case.lead_id}, case.lead_id)).id
            self._evidence(s, p.id, raw, "owner", party.raw, "info", "the name the CRM has for the owner. No free county list that was asked names one")
        mail = self._address(s, rec["mail"]) if rec and rec["mail"] else None
        for n in party.people:
            x = self._person(s, n, places, p.id, raw)
            out["people"].append((x.id, n))
            self._link(s, "owner", property_id=p.id, person_id=x.id, raw_id=raw, since=since)
            if mail:
                self._link(s, "mailing", property_id=p.id, person_id=x.id, address_id=mail, raw_id=raw)
        if party.business:
            b = self._business(s, party.raw, party.kind)
            out["business"] = b.id
            self._link(s, "owner", property_id=p.id, business_id=b.id, raw_id=raw, since=since)
            if mail:
                self._link(s, "mailing", property_id=p.id, business_id=b.id, address_id=mail, raw_id=raw)
        return out

    @staticmethod
    def _same_owner(a, b) -> tuple[bool, str]:
        """Do two owner names name the same party? Only for records of the same parcel, so the home itself is the tie."""
        if a.business and b.business:
            v = same_business(a.business, b.business)
            if v.decision == "same":
                return True, "; ".join(v.why)
            return False, "; ".join(v.why)
        for x in a.people:
            for y in b.people:
                st, why, clash = name_strength(x, y)
                if st >= 0.6 and not clash:
                    return True, "; ".join(why)
        return False, "different names"

    def _grade_owner(self, s, p, party, records, deeds, rec, case) -> list[dict]:
        """Sorts every record that names an owner: agrees, conflicts, outdated or a repeat of the same office."""
        if not records or not party:
            return []
        first, out = records[0], []
        for r in records:
            r["origin"] = first["origin"]                      # every parcel list, the county's own or a statewide copy, goes back to the one tax roll of that county
            same, why = (True, r["how_words"]) if r is first else self._same_owner(party, parse_owner(r["name"].split(";")[0], *r["habits"]))
            newer = (r["as_of"] or "") >= (first["as_of"] or "") and not self._after(first, r)
            r["stance"] = "agrees" if same else "conflicts" if newer or not r["as_of"] else "outdated"
            repeat = same and r is not first
            self._evidence(s, p.id, r["raw"], "owner", r["name"], "repeat" if repeat else r["stance"], why + (", from the same tax roll, so it does not count twice" if repeat else ""))
            out.append(r)
        named = sorted((x for x in deeds if x[0].f.data["buyer"]), key=lambda x: x[0].f.data["date"], reverse=True)
        for i, (g, raw) in enumerate(named):
            d = g.f.data
            same, why = False, ""
            for one in d["buyer"].split(";"):
                same, why = self._same_owner(party, parse_owner(one, *_habits(g.src)))
                if same:
                    break
            if same:
                st, why = "agrees", f"the deed of {d['date']} went to this owner ({why})"
            elif i == 0 or any(o["stance"] != "agrees" and o.get("deed") for o in out) and all(o["stance"] != "agrees" for o in out if o.get("deed")):
                st, why = ("conflicts", f"the newest deed, {d['date']}, went to somebody else") if i == 0 else ("outdated", f"an earlier deed, {d['date']}")
            else:
                st, why = "outdated", f"an earlier deed, {d['date']}"
            if st == "agrees" and any(o.get("deed") and o["stance"] == "conflicts" for o in out):
                st, why = "outdated", why + ", but a newer deed went to somebody else"
            self._evidence(s, p.id, raw.id, "owner", d["buyer"], st, why)
            out.append({"name": d["buyer"], "origin": g.src.origin, "source": g.src.name, "reliability": g.src.reliability, "as_of": d["date"], "stance": st, "how": "apn", "deed": True})
            if st == "outdated":
                for one in d["buyer"].split(";")[:4]:
                    q = parse_owner(one, *_habits(g.src))
                    if q.business:
                        self._link(s, "past_owner", property_id=p.id, business_id=self._business(s, q.raw, q.kind).id, raw_id=raw.id, since=d["date"], current=0)
        crm = squash(case.crm.get("owner"))
        if crm:
            q = parse_owner(crm, None)
            same, why = self._same_owner(party, q)
            raw = self._raw(s, self._crm().id, Found("crm", {"owner": crm, "lead": case.lead_id}, case.lead_id))
            self._evidence(s, p.id, raw.id, "owner", crm, "info" if same else "conflicts", "what the CRM has now" + ("" if same else ", and it names somebody else"))
        if rec and rec["mail"]:
            self._evidence(s, p.id, first["raw"], "mailing", rec["mail"].line(), "agrees", "where the county sends the tax bill")
        return out

    def _crm(self):
        return self.reg.get("crm")

    def _score(self, s, p, kind, subject, r):
        x = s.scalar(select(Score).where(Score.property_id == p.id, Score.kind == kind, Score.subject == subject[:300]))
        if kind == "owner":
            s.execute(delete(Score).where(Score.property_id == p.id, Score.kind == "owner", Score.subject != subject[:300]))
        if not x:
            x = Score(property_id=p.id, kind=kind, subject=subject[:300])
            s.add(x)
        x.value, x.band, x.why, x.model, x.at = r["value"], r["band"], r["why"], scoring.MODEL, now()
        s.flush()
        return x

    def _ruling(self, s, p, field_, value) -> str:
        r = s.scalar(select(Review).where(Review.property_id == p.id, Review.field == field_, Review.new == value, Review.state.in_(("wrong", "approved", "applied"))).order_by(Review.id.desc()))
        return "" if not r else "wrong" if r.state == "wrong" else "confirmed"

    # ---------------------------------------------------------------- companies
    def _firms(self, s, p, party, case, owner_ids) -> list:
        """The registered company behind the owner. One exact company, or it goes to a reviewer."""
        if not case.entities or not party:
            return []
        good = []
        for g in case.entities:
            d = g.f.data
            v = same_business(party.raw, d["name"])
            if v.decision == "different":
                continue
            raw = self._raw(s, g.src.id, g.f)
            good.append((g, raw, v, self._ties(case, d)))
        same = [x for x in good if x[2].decision == "same"]
        out = []
        for g, raw, v, tie in good:
            d = g.f.data
            if v.decision == "same" and not tie and len(same) > 1:                  # the same name in two states and nothing to tell which
                v.decision, v.score = "review", min(v.score, 60)
                v.why = v.why + [f"{len(same)} companies carry this name and no address ties one of them to the property"]
            elif v.decision == "same":
                v.why = v.why + [tie or "the only company with this name in the registers that were asked"]
                if not tie:
                    v.score = min(v.score, 80)
            dec, _, why = self._match(s, p.id, party.raw, f"{d['name']} ({d.get('state') or '?'} {d.get('number', '')})", raw.id, v)
            self._evidence(s, p.id, raw.id, "entity", d["name"], "agrees" if dec == "same" else "info", "; ".join(why))
            if dec != "same":
                continue
            b = s.get(Business, owner_ids["business"]) if owner_ids["business"] else self._business(s, party.raw)
            b.status, b.formed, b.state, b.number = d.get("status", "")[:60] or b.status, d.get("formed", "")[:20] or b.formed, d.get("state", "")[:2] or b.state, d.get("number", "")[:60] or b.number
            ad = self._address(s, d["address"])
            if ad:
                self._link(s, "business_address", business_id=b.id, address_id=ad, raw_id=raw.id)
            for o in d["people"]:
                self._officer(s, b, o, raw)
            out.append((g, raw, d))
        return out

    @staticmethod
    def _ties(case, d) -> str:
        top = case.parcels[0].f.data if case.parcels else {}
        mine = [case.ask.addr] + ([top["mail"]] if top.get("mail") else [])
        for x in [d["address"]] + [o["address"] for o in d["people"]]:
            for y in mine:
                if x and compare_addr(x, y)[0] in ("exact", "close"):
                    return f"the register and the county both have {x.street.title()}"
        return ""

    def _officer(self, s, b, o, raw):
        ad, role = self._address(s, o["address"]), "agent" if "agent" in o["title"].lower() or "legal papers" in o["title"].lower() else "officer"
        q = parse_owner(o["name"] or o["org"], None) if (o["name"] or o["org"]) else None
        if not q:
            return
        if q.people and q.kind == "person":
            x = None
            for l in s.scalars(select(Link).where(Link.of_business_id == b.id, Link.person_id.is_not(None))):
                y = s.get(Person, l.person_id)
                if name_strength(Name(y.first, y.middle, y.last, y.gen), q.people[0])[0] >= 0.7:
                    x = y
            x = x or self._person(s, q.people[0], [o["address"]] if o["address"] else [], 0, raw.id)
            self._link(s, role, person_id=x.id, of_business_id=b.id, address_id=ad, raw_id=raw.id, title=o["title"])
        elif q.business and q.business != b.key:
            self._link(s, role, business_id=self._business(s, q.raw, q.kind).id, of_business_id=b.id, address_id=ad, raw_id=raw.id, title=o["title"])

    # ---------------------------------------------------------------- phones and emails
    def _contacts(self, s, p, party, places, case, owner_ids, firms):
        s.execute(delete(Score).where(Score.property_id == p.id, Score.kind.in_(("phone", "email"))))
        rows = list(case.contacts)
        for g, raw, d in firms:                                                    # a register that prints the company's own phone or email, or the agent's
            one = lambda title, role, name, x: rows.append(Got(g.src, Found("contact", g.f.raw, g.f.ref, g.f.url, g.f.as_of, {"named": name, "org": d["name"], "address": x["address"], "phone": x.get("phone", ""), "email": x.get("email", ""), "title": title, "line_type": "", "role": role, "firm": "the register's own entry for this company"})))
            if d.get("phone") or d.get("email"):
                one("company contact on the register", "company", d["name"], d)
            heads = [q.people[0] for q in (parse_owner(o["name"], None) for o in d["people"] if o["name"] and "agent" not in o["title"].lower()) if q.people]
            for o in d["people"]:
                if o.get("phone") or o.get("email"):
                    me = parse_owner(o["name"], None).people[:1] if o["name"] else []
                    own = "agent" not in o["title"].lower() or any(name_strength(h, n)[0] >= 0.8 for h in heads for n in me)       # the agent who also runs the company answers for it
                    one(o["title"].lower() or "person on the register", "self" if own else "agent", o["name"] or o["org"], o)
        crm = self._crm()
        for c in case.crm.get("contacts") or []:                                    # what the team already has, with where it came from
            rows.append(Got(crm, Found("contact", {**c, "lead": case.lead_id}, case.lead_id, "", str(c.get("date") or "")[:10], {"named": c.get("name", ""), "org": "", "address": None, "phone": c.get("phone", ""), "email": c.get("email", ""), "title": c.get("source", "CRM"), "line_type": c.get("type", ""), "verdict": c.get("verdict", "")})))
        if not party or not rows:
            return
        officers = []
        for g, raw, d in firms:
            for o in d["people"]:
                q = parse_owner(o["name"], None) if o["name"] else None
                if q and q.people and "agent" not in o["title"].lower():
                    officers.append((q.people[0], o["address"], (o["title"].lower() or "named") + " on the register for " + d["name"]))
        named, mail = self.told(case)
        officers += [(n, mail, "the person the public list behind this lead names") for n in named]
        places = places + ([mail] if mail else [])
        gone = {(x.kind, x.norm) for x in s.scalars(select(Suppressed).where(Suppressed.reason.in_(("asked", "deleted"))))}
        book: dict[tuple, dict] = {}
        sold = max((t.date for t in s.scalars(select(Transfer).where(Transfer.property_id == p.id))), default="")
        living: dict[str, set] = {}                                                 # who else lives at the owner's address, as far as they carry the family name
        for g in rows:
            d = g.f.data
            dec, score, why, who = self._whose(party, places, officers, d, g.f.as_of, sold)
            if g.src.key == "crm" and d.get("verdict") in ("owner", "wrong", "disconnected"):
                dec, score, why = "same", 100, ["the team's own finding: " + d["verdict"]]
            raw = None
            for kind, val in (("phone", d["phone"]), ("email", d["email"])):
                if not val:
                    continue
                chk = contacts.phone(val) if kind == "phone" else contacts.email(val)
                if not chk["norm"] or (kind, chk["norm"]) in gone:
                    continue
                if dec == "different" and g.src.key != "crm":
                    continue                                                        # somebody else's record: not this owner's contact, so it is not kept on this property
                if dec in ("household", "nearby") and (kind == "email" or len(living.setdefault(d["address"].key, set()) | {d["named"] or d["org"]}) > 4):
                    continue                                                        # five people and more: an apartment house or an office, and it says nothing
                raw = raw or self._raw(s, g.src.id, g.f)
                if dec in ("household", "nearby"):
                    living[d["address"].key].add(d["named"] or d["org"])
                elif g.src.key != "crm":
                    self._match(s, p.id, p.owner or party.raw, f"{d['named'] or d['org']}" + (f", {d['address'].line()}" if d["address"] else ""), raw.id, _V("review" if dec in ("home", "kin") else dec, score, why))
                b = book.setdefault((kind, chk["norm"]), {"check": chk, "claims": [], "verdict": "", "type": ""})
                b["claims"].append({"source": g.src.name, "origin": g.src.origin if g.src.key != "crm" else "CRM: " + (d["title"] or "typed in"), "reliability": g.src.reliability, "as_of": g.f.as_of, "match": dec, "match_score": score, "raw": raw.id, "named": d["named"], "why": why, "who": who, "original": val, "address": d["address"], "title": d["title"], "crm": g.src.key == "crm", "role": "manager" if dec == "home" and d["home"] == "agent" else d.get("role") or "self", "doubt": d.get("doubt") or kind == "phone" and d.get("away") or "", "tested": d.get("tested") or "", "url": g.f.url, "org": d.get("org") or "", "open": bool(g.src.s.get("open")), "echo": bool(d.get("echo")), "lasts": bool(d.get("lasts"))})
                b["type"] = b["type"] or d.get("line_type", "")
                if d.get("verdict"):
                    b["verdict"] = d["verdict"]
        for (kind, norm), b in book.items():
            if kind == "email" and b["check"]["ok"]:
                b["check"].update(self.mail.domain(b["check"]["domain"]))
            c = s.scalar(select(Contact).where(Contact.kind == kind, Contact.norm == norm))
            if not c:
                c = Contact(kind=kind, norm=norm)
                s.add(c)
                s.flush()
            c.country, c.checks, c.last_checked = b["check"].get("country", ""), {**b["check"], "line_type": b["type"] or b["check"].get("type", ""), "at": now()}, now()
            for m in b["claims"]:
                x = s.scalar(select(Claim).where(Claim.contact_id == c.id, Claim.raw_id == m["raw"], Claim.named == m["named"][:250]))
                if not x:
                    x = Claim(contact_id=c.id, raw_id=m["raw"], named=m["named"][:250], property_id=p.id)
                    s.add(x)
                x.original, x.at_address, x.line_type, x.verdict, x.as_of = str(m["original"])[:200], m["address"].line()[:300] if m["address"] else "", b["type"], b["verdict"], m["as_of"]
                st = "agrees" if m["match"] == "same" else "info"
                self._evidence(s, p.id, m["raw"], kind, norm, st, f"{m['title']}: {m['named'] or m['org']}. " + "; ".join(m["why"]), norm)
            s.flush()
            others = self._others(s, c, p, party, case, {biz_core(m["org"]) for m in b["claims"] if m["match"] == "same" and m["org"]})
            for o in others:
                self._evidence(s, p.id, o["raw"], kind, norm, "conflicts", f"{o['source']} gives it to {o['name']}", norm)
            verdict = self._team_verdict(s, p, kind, norm) or b["verdict"]
            x = self._score(s, p, kind, norm, scoring.contact(kind, [m for m in b["claims"] if m["match"] != "different" and not (m["crm"] and not verdict)], self._number(kind, norm, b["check"], b["type"]), others, verdict))
            x.basis = {"check": {**{k: b["check"].get(k) for k in ("ok", "why", "place", "mx")}, "told": b["type"]}, "crm_verdict": b["verdict"],
                       "claims": [{**{k: m[k] for k in ("source", "origin", "reliability", "url", "as_of", "match", "match_score", "named", "who", "title", "crm", "role", "doubt", "tested", "why", "raw", "org", "open", "echo", "lasts")}, "at": m["address"].line() if m["address"] else "", "seen": now()[:10]} for m in b["claims"] if m["match"] != "different" or m["crm"]],
                       "others": [{k: o[k] for k in ("name", "source", "origin", "as_of")} for o in others]}
            self._grade(s, p, x)

    MARKS = {"correct": "owner", "incorrect": "wrong", "wrong_person": "wrong", "disconnected": "disconnected"}
    TOLD = {"owner": "correct", "wrong": "incorrect", "disconnected": "disconnected"}                       # the CRM's own words for the same thing

    def _newest_mark(self, s, prop_id: int, kind: str, norm: str) -> Mark | None:
        """The team's last word on this number for this owner. A dead number is dead for everybody, so that one counts wherever it was found out."""
        m = s.scalar(select(Mark).where(Mark.property_id == prop_id, Mark.kind == kind, Mark.norm == norm).order_by(Mark.id.desc()))
        return m or s.scalar(select(Mark).where(Mark.kind == kind, Mark.norm == norm, Mark.mark == "disconnected").order_by(Mark.id.desc()))

    @staticmethod
    def _number(kind: str, norm: str, check: dict, told: str = "") -> dict:
        """What is known about the number itself, with the kind of line: what a record says, or else the number table of today."""
        return {**check, "line": told or check.get("told") or contacts.phone(norm).get("type", "")} if kind == "phone" else check

    def _team_verdict(self, s, p, kind, norm):
        m = self._newest_mark(s, p.id, kind, norm)
        if m:
            return self.MARKS.get(m.mark, "")
        r = s.scalar(select(Review).where(Review.property_id == p.id, Review.field == kind, Review.new == norm, Review.state == "wrong"))
        return "wrong" if r else ""

    def _grade(self, s, p, x: Score):
        """The word next to the number, from what was kept with the score and what the team has found out since."""
        b, m = x.basis or {}, self._newest_mark(s, p.id, x.kind, x.subject)
        told = m.mark if m else self.TOLD.get(b.get("crm_verdict", ""), "")
        x.grade, x.grade_why = scoring.grade(x.kind, b.get("claims", []), self._number(x.kind, x.subject, b.get("check", {})), b.get("others", []), told)
        own = s.scalar(select(Score).where(Score.property_id == p.id, Score.kind == "owner"))
        if x.grade in ("HIGH", "MEDIUM") and own and own.band not in ("verified", "probable"):                  # it is this person's number, but is this person the owner
            home = parse_line(p.line)
            lives = any(c["match"] == "same" and c["at"] and compare_addr(parse_line(c["at"]), home)[0] in ("exact", "close") for c in b.get("claims", []))
            if own.band == "conflicting" or not lives:
                x.grade, x.grade_why = "LOW", "it is this person's, but " + ("another record names somebody else as the owner of this home" if own.band == "conflicting" else "it is not sure that this person owns the home")
        s.flush()

    def mark(self, prop_id: int, kind: str, value: str, mark: str, by: str, note: str = "") -> dict:
        """What somebody on the team found out about a number. Every ruling is kept, the newest one counts."""
        if mark not in ("correct", "incorrect", "shared", "disconnected", "wrong_person", "unable", "review", "none"):
            raise ValueError("Say what you found out: correct, incorrect, shared, disconnected, wrong person, unable to verify, or flag for review.")
        norm = contacts.phone(value)["norm"] if kind == "phone" else contacts.email(value)["norm"]
        with self._write, self.db() as s:
            p = s.get(Property, prop_id)
            x = p and s.scalar(select(Score).where(Score.property_id == prop_id, Score.kind == kind, Score.subject == norm))
            if not x:
                raise ValueError("That number is not one of the numbers found for this property.")
            s.add(Mark(property_id=prop_id, kind=kind, norm=norm, mark=mark, note=note[:300], by=by))
            s.flush()
            b = x.basis or {}
            says = self._team_verdict(s, p, kind, norm) or b.get("crm_verdict", "")
            r = scoring.contact(kind, [m for m in b.get("claims", []) if says or not m["crm"]], self._number(kind, norm, b.get("check", {})), b.get("others", []), says)
            x.value, x.band, x.why, x.at = r["value"], r["band"], r["why"], now()
            self._grade(s, p, x)
            if self.MARKS.get(mark) in ("wrong", "disconnected"):                 # it is no longer waiting to go to the CRM
                for v in s.scalars(select(Review).where(Review.property_id == prop_id, Review.field == kind, Review.new == norm, Review.state.in_(("open", "approved", "research")))):
                    v.state, v.note, v.by, v.decided = "wrong", "Marked: " + mark.replace("_", " "), by, now()
            s.commit()
            out = {"grade": x.grade, "why": x.grade_why, "mark": mark}
        audit.log(self.db, by, "number marked" if kind == "phone" else "email marked", sha(norm)[:12], mark=mark, property=prop_id)
        return out

    def _others(self, s, c, p, party, case, firms=frozenset()) -> list[dict]:
        """Records, here or on other properties and lists, that give this number or email to somebody else. firms: the owner's own companies, whose other people are not somebody else."""
        out = []
        for x, r, src in s.execute(select(Claim, RawRecord, Source).join(RawRecord, Claim.raw_id == RawRecord.id).join(Source, RawRecord.source_id == Source.id).where(Claim.contact_id == c.id)):
            if x.named and not self._fits(party, x.named) and x.verdict != "wrong" and src.key != "crm":
                out.append({"name": x.named, "source": src.name, "origin": src.origin, "as_of": x.as_of, "raw": r.id})
        for g in case.reverse if c.kind == "phone" else []:
            d = g.f.data
            if contacts.phone(d["phone"])["norm"] == c.norm and d["named"] and not self._fits(party, d["named"]) and not (d["org"] and (biz_core(d["org"]) in firms or self._fits(party, d["org"]))):
                out.append({"name": d["named"], "source": g.src.name, "origin": g.src.origin, "as_of": g.f.as_of, "raw": self._raw(s, g.src.id, g.f).id})
        if c.kind == "phone" and len(c.norm) == 12:
            with self.lists() as long:
                them = [v for db in (s, long) for v in db.scalars(select(Listed).where(Listed.phone == c.norm[2:]).limit(20))]
            for v in them:
                nm = Name(v.first, v.middle, v.last, v.gen)
                if v.last and party.people and any(n.last == v.last for n in party.people):       # a shared home phone in one family is not a conflict
                    continue
                if v.last and not self._fits(party, nm.display()):
                    src = self.reg.get(v.source)
                    if src:
                        raw = self._raw(s, src.id, Found("contact", {"ref": v.ref, "name": nm.display(), "phone": v.phone}, v.ref, "", v.as_of))
                        out.append({"name": nm.display(), "source": src.name, "origin": src.origin, "as_of": v.as_of, "raw": raw.id})
        return out

    @staticmethod
    def _fits(party, named: str) -> bool:
        q = parse_owner(named, None)
        if party.business and (q.business or biz_core(named) == biz_core(party.business)):
            return same_business(party.business, named).decision != "different"
        return not party.people or any(name_strength(a, b)[0] >= 0.45 for a in party.people for b in q.people)

    def _whose(self, party, places, officers, d, as_of="", sold=""):
        """(decision, score, reasons, who): is the person or company on this record the owner? same, review, different, household, nearby, home: a register's own line for this home that names somebody else,
        or kin: a business at the door where the owner gets the tax bill, whose name has a word in common with the owner's."""
        best = ("different", 0, ["different name"], "")
        rank = {"different": 0, "review": 1, "same": 2}
        there = [x for x in [d["address"], *(d.get("more") or [])] if x]
        if d.get("site") and d["site"].number and compare_addr(d["site"], places[0])[0] in ("exact", "close"):
            there = there + [d["site"]]
        names = [d["name"]] if d.get("name") else []
        if not names and d["named"]:
            q = parse_owner(d["named"], {"last": True, "first": False}.get(d.get("order")), "last")
            names = q.people[:4] if q.kind == "person" else []
        name = names[0] if names else None
        if party.business and d["org"]:
            v = same_business(party.raw, d["org"])
            tie = d.get("firm") or next((f"same address, {x.street.title()}" for x in there for y in places if compare_addr(x, y)[0] in ("exact", "close")), "")
            if v.decision == "same" and not tie:
                v.decision, v.score, v.why = "review", 55, v.why + ["no address in common, so it may be another company with this name"]
            elif v.decision == "same":
                v.why = v.why + [tie]
            if rank[v.decision] >= rank[best[0]] and v.decision != "different":
                best = (v.decision, v.score, v.why, name.display() if name else party.raw)      # the person the record names for the company is the one to ask for
        for x in names:                                                             # two owners in one field: either of them will do
            for n in party.people:
                v = same_person(n, x, places, there)
                if (rank[v.decision], v.score) > (rank[best[0]], best[1]):
                    best = (v.decision, v.score, v.why + [scoring.PASSED] * passed(party, n), n.display())
            for n, ad, role in officers:
                v = same_person(n, x, [ad] if ad else [], there)
                if v.decision != "different" and (rank[v.decision], v.score) > (rank[best[0]], best[1]):
                    best = (v.decision, min(v.score, 85), v.why + [f"{n.display()} is {role}"], n.display())
        if best[0] != "same" and party.business and d.get("says_owner") and d.get("site") and compare_addr(d["site"], places[0])[0] in ("exact", "close") and as_of and (as_of >= sold if sold else as_of >= (date.today() - timedelta(days=1100)).isoformat()):
            return "same", 78, [f"the register for this very home names them as its owner, {as_of}" + (", after the last sale" if sold else "")], name.display() if name else squash(d["named"])      # the person who signs for the company
        if best[0] != "same" and d.get("home"):                                 # a register's own line for this home, under a name the tax roll does not have, or under none
            if d["home"] == "owner" and not d["named"] and any(compare_addr(d["address"], y)[0] in ("exact", "close") for y in places):
                return "same", 80, ["the register gives it for the owner of this very home, at the address where the tax bill goes"], party.people[0].display() if len(party.people) == 1 else ""
            return "home", 50, ["the register names them as the " + d["home"] + " for this very home" if d["named"] else "the register gives it for the owner of this very home, without a name"], name.display() if name else ""
        if best[0] == "different" and name and d["address"]:
            lives = lambda where: any(compare_addr(d["address"], y)[0] in ("exact", "close") for y in where if y.number)
            if any(set(name.last.split()) & set(n.last.split()) for n in party.people) and lives(places):
                return "household", 0, ["the same family name at the owner's address, and another first name"], name.display()
            if party.business and not d["org"] and lives([y for y in places[1:] if compare_addr(y, places[0])[0] not in ("exact", "close")]):
                return "nearby", 0, ["registered at the address where the company gets its tax bill"], name.display()
        if best[0] == "different" and "door" in d and d["address"]:                 # a business under another name
            at = lambda where: any(compare_addr(d["address"], y)[0] in ("exact", "close") for y in where if y.number)
            lone, firm = bool(party.people), squash(d["org"])
            there = f"it belongs to {firm}, a business at the address where the {'owner' if lone else 'company'} gets the tax bill"
            no = "No record says that " + ("it is the owner's" if lone else "the two belong together")
            if d["door"] and at(places[1:]):
                return "kin", 40, [f"{there}, and " + (f"it carries the name {d['door'].title()}" if lone else f"both names have {d['door'].title()} in them") + f". {no}"], ""
            if at([y for y in places[1:] if lone or compare_addr(y, places[0])[0] not in ("exact", "close")]):      # a business at the home that a company owns can be the tenant's
                return "nearby", 0, [f"{there}. {no}"], ""
        return best

    # ---------------------------------------------------------------- filters
    def _flags(self, p, case, rec, party, deeds):
        """Only what a record shows. Each one says why, and a filter with nothing to go on stays empty instead of 'no'."""
        f = {}
        put = lambda k, on, why, src="": f.__setitem__(k, {"on": bool(on), "why": why, "source": src})
        src = case.parcels[0].src.name if case.parcels else ""
        if rec and rec["mail"]:
            how, why = compare_addr(rec["mail"], case.ask.addr)
            if how != "unknown":
                differs = how in ("different", "conflict")
                put("mailing_differs", differs, "The tax bill goes to " + rec["mail"].line() if differs else "The tax bill goes to the property", src)
                put("absentee", differs and not rec["mail"].po_box, ("The tax bill goes to a PO box, which does not show where the owner lives" if rec["mail"].po_box else "The tax bill goes somewhere else: " + rec["mail"].line()) if differs else "The tax bill goes to the property", src)
            if rec["mail"].state and p.state:
                put("out_of_state", rec["mail"].state != p.state, f"The tax bill goes to {rec['mail'].state}", src)
        if party:
            put("llc", party.kind == "business", f"The owner on record is {p.owner}", src)
            docs = [(g.f.data, g.src.name) for g, _ in deeds]
            will = next(((d, n) for d, n in docs if INHERIT.search(d["kind"]) or INHERIT.search(d["seller"])), None)
            newest = max((d["date"] for d, _ in docs), default="")
            if will and will[0]["date"] == newest:
                put("inherited", True, f"The newest deed, {will[0]['date']}, is {will[0]['kind'] or 'from an estate'}", will[1])
            elif re.search(r"\bHEIRS?\b", upper(p.owner)):
                put("inherited", True, "The county record names heirs", src)
            est = party.kind == "estate" or will and will[0]["date"] > (date.today() - timedelta(days=1100)).isoformat()
            put("estate", est, "The county record names an estate or heirs" if party.kind == "estate" else f"A deed of {will[0]['date']} came from an estate" if est else "Nothing on record points to an estate", src)
        sold = max([d["date"] for d in ([rec and {"date": rec["sale_date"]}] if rec and rec["sale_date"] else []) + [g.f.data for g, _ in deeds]] or [""])
        if sold:
            put("recent", sold >= (date.today() - timedelta(days=365)).isoformat(), f"Last transfer on record: {sold}", src)
        if case.also_owns:
            put("multi", case.also_owns > 1, f"{case.also_owns} parcels in this county's record are under the same owner" + ("" if party.kind in ("business", "trust") else " and mailing address"), src)
        why = []
        for g in case.taxes:
            if g.f.data["owed"] or g.f.data["note"]:
                why.append((f"${g.f.data['owed']:,.0f} of property tax owed" if g.f.data["owed"] else g.f.data["note"]) + f" ({g.src.name})")
        if rec and rec["delinquent"] and upper(rec["delinquent"]) not in ("N", "NO", "0", "FALSE", "CURRENT", "PAID"):
            why.append(f"The county marks the taxes as unpaid ({src})")
        forced = next((g for g, _ in deeds if FORCED.search(g.f.data["kind"]) and g.f.data["date"] >= (date.today() - timedelta(days=1100)).isoformat()), None)
        if forced:
            why.append(f"A {forced.f.data['kind'].lower()} was recorded on {forced.f.data['date']} ({forced.src.name})")
        if case.crm.get("foreclosure"):
            why.append(f"The CRM has it as {case.crm['foreclosure']}")
        if why or case.taxes:
            put("distressed", bool(why), "; ".join(why) or "No unpaid tax on record", src)
        p.flags = f

    # ================================================================ proposals for the CRM
    def _propose(self, s, p, case, rec):
        """Fills the review queue. Nothing here touches the CRM."""
        if not p.lead_id:
            return
        crm = case.crm
        score = lambda kind, sub: s.scalar(select(Score).where(Score.property_id == p.id, Score.kind == kind, Score.subject == sub))
        want = []
        own = s.scalar(select(Score).where(Score.property_id == p.id, Score.kind == "owner"))
        if rec and p.owner and own:
            want.append(("owner", squash(crm.get("owner")), p.owner, own))
            if p.mailing:
                want.append(("mailing", squash(crm.get("mailing")), p.mailing, own))
            if p.apn:
                want.append(("parcel", squash(crm.get("parcel")), p.apn, own))
        have = {k: {(contacts.phone(x) if k == "phone" else contacts.email(x))["norm"] for x in crm.get(k + "s") or []} for k in ("phone", "email")}
        dead = {(x.kind, x.norm) for x in s.scalars(select(Suppressed))}
        for x in s.scalars(select(Score).where(Score.property_id == p.id, Score.kind.in_(("phone", "email")), Score.value >= PROPOSE)):
            if x.subject not in have[x.kind] and (x.kind, x.subject) not in dead:
                want.append((x.kind, ", ".join(squash(v) for v in crm.get(x.kind + "s") or []), x.subject, x))
        keep = set()
        for field_, old, new, sc in want:
            if upper(old) == upper(new):
                continue
            op = sha([p.lead_id, field_, upper(new)])[:40]
            keep.add(op)
            r = s.scalar(select(Review).where(Review.op == op))
            if r and r.state not in ("open", "superseded", "research"):
                continue                                                               # already decided by a person
            if not r:
                r = Review(op=op, property_id=p.id, lead_id=p.lead_id, field=field_, new=new[:500])
                s.add(r)
            ev = s.execute(select(Evidence, RawRecord, Source).join(RawRecord, Evidence.raw_id == RawRecord.id).join(Source, RawRecord.source_id == Source.id).where(Evidence.property_id == p.id, Evidence.field == ("owner" if field_ in ("mailing", "parcel") else field_))).all()
            if field_ in ("phone", "email"):
                ev = [x for x in ev if x[0].subject == new]
            row = lambda e, raw, src: {"source": src.name, "url": raw.url, "why": e.why, "value": e.value, "date": raw.as_of, "found": raw.fetched, "raw": raw.id}
            good = [row(*x) for x in ev if x[0].stance in ("agrees", "repeat") or field_ in ("phone", "email") and x[0].stance == "info"]
            r.property_id, r.old, r.band, r.score, r.state = p.id, old[:1000], sc.band, sc.value, "open"
            r.support, r.against = good, [row(*x) for x in ev if x[0].stance == "conflicts"]
            r.source, r.source_url, r.found = (good[0]["source"], good[0]["url"], good[0]["found"]) if good else ("", "", now())
        for r in s.scalars(select(Review).where(Review.property_id == p.id, Review.state.in_(("open", "research")))):
            if r.op not in keep and not case.errors:
                r.state, r.note = "superseded", "A newer run no longer finds it"

    # ================================================================ finding and removing
    def owned_by(self, name: str, state: str = "", fips: str = "", limit=100) -> dict:
        """Every parcel under a name: live in one county or in a state that publishes one roll, else only what the engine already knows."""
        srcs, cov = self.reg.parcels(fips, state2(state))
        out, notes = [], []
        for src in srcs[:1]:
            try:
                for f in src.owned_by(name, limit):
                    d = f.data
                    out.append({"owner": "; ".join(d["owners"]), "address": d["site"].line() or d["site_raw"], "mailing": d["mail"].line() if d["mail"] else d["mail_raw"], "apn": d["apn"], "use": d["use"], "sale_date": d["sale_date"], "assessed": d["assessed"], "fips": fips, "county": (cov or {}).get("name", ""), "source": src.name, "url": src.s["url"]})
                self.reg.heard(src.key)
            except SourceError as e:
                notes.append(str(e))
                self.reg.heard(src.key, str(e))
        if not srcs:
            notes.append("No free source with owner names for that county. Pick a county whose coverage is Available.")
        return {"rows": out, "notes": notes, "live": bool(srcs), "coverage": cov}

    def forget(self, prop_id: int, by: str) -> dict:
        """Deletes a property with everything personal that only it used. The log keeps that it happened, not what was in it."""
        with self._write, self.db() as s:
            p = s.get(Property, prop_id)
            if not p:
                return {"deleted": 0}
            raws = {r for t in (Evidence, Transfer, Claim, Match, Link) for r in s.scalars(select(t.raw_id).where(t.property_id == prop_id)) if r}
            people = {x for x in s.scalars(select(Link.person_id).where(Link.property_id == prop_id)) if x}
            firms = {x for x in s.scalars(select(Link.business_id).where(Link.property_id == prop_id)) if x}
            nums = set(s.scalars(select(Claim.contact_id).where(Claim.property_id == prop_id)))
            from .db import Change, Item
            rv = select(Review.id).where(Review.property_id == prop_id)
            s.execute(delete(Change).where(Change.review_id.in_(rv)))
            for t in (Evidence, Transfer, Claim, Match, Link, Score, Review, Mark):
                s.execute(delete(t).where(t.property_id == prop_id))
            s.execute(Item.__table__.update().where(Item.property_id == prop_id).values(property_id=None, input={}, key="deleted " + str(prop_id)))
            s.delete(p)
            s.flush()
            for b in firms:
                if not s.scalar(select(func.count()).select_from(Link).where(Link.business_id == b, Link.role != "business_address")):
                    for l in s.scalars(select(Link).where(or_(Link.of_business_id == b, Link.business_id == b))).all():
                        raws.add(l.raw_id)
                        if l.person_id:
                            people.add(l.person_id)
                        s.delete(l)
                    s.flush()
                    s.execute(delete(Business).where(Business.id == b))
            for x in people:
                if not s.scalar(select(func.count()).select_from(Link).where(Link.person_id == x)):
                    s.execute(delete(Person).where(Person.id == x))
            for x in nums:
                if not s.scalar(select(func.count()).select_from(Claim).where(Claim.contact_id == x)):
                    s.execute(delete(Contact).where(Contact.id == x))
            used = {r for t in (Evidence, Transfer, Claim, Match, Link) for r in s.scalars(select(t.raw_id).where(t.raw_id.in_(raws)))} if raws else set()
            if raws - used:
                s.execute(delete(RawRecord).where(RawRecord.id.in_(raws - used)))
            s.commit()
        audit.log(self.db, by, "property deleted", prop_id, records=len(raws - used))
        return {"deleted": 1, "records": len(raws - used)}

    def suppress(self, kind: str, value: str, reason: str, by: str, note="") -> dict:
        """Do not contact, or never store again. Open proposals for it are closed at once."""
        norm = contacts.phone(value)["norm"] if kind == "phone" else contacts.email(value)["norm"]
        if not norm:
            raise ValueError("That is not a phone number or email")
        with self._write, self.db() as s:
            if not s.scalar(select(Suppressed).where(Suppressed.kind == kind, Suppressed.norm == norm)):
                s.add(Suppressed(kind=kind, norm=norm, reason=reason, note=note[:300], by=by))
            for r in s.scalars(select(Review).where(Review.field == kind, Review.new == norm, Review.state.in_(("open", "approved", "research")))):
                r.state, r.note = "superseded", "On the do-not-contact list"
            if reason in ("asked", "deleted"):
                c = s.scalar(select(Contact).where(Contact.kind == kind, Contact.norm == norm))
                if c:
                    s.execute(delete(Claim).where(Claim.contact_id == c.id))
                    s.execute(delete(Evidence).where(Evidence.field == kind, Evidence.subject == norm))
                    s.execute(delete(Score).where(Score.kind == kind, Score.subject == norm))
                    s.delete(c)
            s.commit()
        audit.log(self.db, by, "number blocked" if kind == "phone" else "email blocked", sha(norm)[:12], reason=reason)
        return {"kind": kind, "norm": norm, "reason": reason}

    def setting(self, key: str, value=None):
        with self.db() as s:
            x = s.get(Setting, key)
            if value is None:
                return x.value if x else None
            if x:
                x.value = value
            else:
                s.add(Setting(key=key, value=value))
            s.commit()
        return value

    def calibration(self, kind: str) -> dict | None:
        """The newest measurement of this score on real, labelled records."""
        with self.db() as s:
            b = s.scalar(select(Benchmark).where(Benchmark.name == "score:" + kind, Benchmark.data == "real").order_by(Benchmark.id.desc()))
        return {**b.result, "data": b.note, "at": b.at} if b else None


@dataclass
class _V:
    decision: str
    score: int
    why: list
    method: str = "fuzzy"
