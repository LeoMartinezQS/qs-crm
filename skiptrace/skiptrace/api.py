"""The engine's door: a small JSON API on this computer. The CRM page is one user of it, anything else with the same keys can be another."""
from __future__ import annotations

import logging
import re
import shutil
import tempfile
import threading
import time
from collections import defaultdict
from contextlib import asynccontextmanager
from itertools import chain, islice
from pathlib import Path

from fastapi import Body, Depends, FastAPI, File, Form, HTTPException, Request, Response, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from sqlalchemy import String, cast, func, or_, select

from . import __version__, audit, contacts, tables
from . import lookup as answers
from .access import Access
from .db import (Address, Audit, Benchmark, Business, Change, Claim, Contact, County, Defect, DncList, DncNumber, Evidence, Item, Job, Link, Listed, Mark, Match, Person, Property, RawRecord, Review, Score, Source, Suppressed, Transfer, now, sha)
from .engine import FLAGS, Engine
from .jobs import Jobs
from .net import SourceError
from .registry import LISTS, STATUS, cost
from .review import CrmError, Reviews
from .scoring import BANDS, measured
from .sources.others import NC_COUNTIES
from .text import biz_core, last_first, parse_line, state2, upper
from .updates import Updates

MAX_BODY = 30 * 1024 * 1024
MAX_LIST = 2048 * 1024 * 1024                    # a list of people goes over the disk, so it may be a whole state's
AT_ONCE = 5 * 1024 * 1024                        # a list up to this size is loaded while the page waits. A longer one goes on in the background
LISTS_FIRST, LISTS_EVERY = 45, 900               # seconds after the start, and between two looks at the long lists
DEFAULTS = {"keep_days": 0, "skip_days": 30, "purpose": ""}


def row(x, *skip) -> dict:
    return {c.key: getattr(x, c.key) for c in x.__table__.columns if c.key not in skip}


def create_app(cfg, engine: Engine | None = None, ask_crm=None, work=True) -> FastAPI:
    e = engine or Engine(cfg)
    jobs, reviews, access = Jobs(e, cfg.workers), Reviews(e), Access(cfg, ask_crm)
    db, load, done = e.db, {"running": False, "text": ""}, threading.Event()

    def long_lists():
        """The lists that take minutes are fetched while nobody waits for them: soon after the start, and looked at again every quarter of an hour."""
        wait = LISTS_FIRST
        while not done.wait(wait):
            wait = LISTS_EVERY
            try:
                e.reg.fetch_long()
            except Exception:                                           # noqa: BLE001  a list must never take the program down
                logging.getLogger("skiptrace").exception("long lists")

    @asynccontextmanager
    async def life(_):
        if work:
            n = jobs.start()
            audit.log(db, "engine", "engine started", __version__, lines_picked_up=n)
            updates.start()
            if cfg.long:
                threading.Thread(target=long_lists, name="lists", daemon=True).start()
        yield
        done.set()
        updates.stop()
        jobs.stop()

    app = FastAPI(title="SkipTrace engine", version=__version__, lifespan=life, docs_url=None, redoc_url=None, openapi_url=None)
    updates = Updates(cfg, lambda: jobs.busy() or load["running"])
    app.state.engine, app.state.jobs, app.state.access, app.state.updates = e, jobs, access, updates
    app.add_middleware(CORSMiddleware, allow_origins=cfg.origins, allow_methods=["GET", "POST", "PUT", "DELETE"], allow_headers=["x-token", "x-crm-key", "content-type"], allow_private_network=True, max_age=600)
    see, do, judge, admin = (Depends(access.need(r)) for r in ("viewer", "researcher", "reviewer", "admin"))

    @app.middleware("http")
    async def door(req: Request, go):
        """Only this computer's own name in Host (stops a web page that points its own name at 127.0.0.1), only the CRM page as Origin."""
        if req.headers.get("host", "") not in cfg.hosts:
            return JSONResponse({"error": "Unknown host name"}, 421)
        o = req.headers.get("origin")
        if o and o not in cfg.origins:
            return JSONResponse({"error": "This page may not use the engine"}, 403)
        if req.method in ("POST", "PUT") and "content-length" not in req.headers:
            return JSONResponse({"error": "The size of the request is missing"}, 411)
        most = MAX_LIST if req.url.path == "/files/contacts" else MAX_BODY
        if int(req.headers.get("content-length") or 0) > most:
            return JSONResponse({"error": f"That file is too big. The most is {most >> 20:,} MB."}, 413)
        counts = req.url.path not in ("/health", "/updates")               # somebody is using the program
        if counts:
            updates.used = time.time()
        r = await go(req)
        if counts:
            updates.used = time.time()
        r.headers["Cache-Control"], r.headers["X-Content-Type-Options"] = "no-store", "nosniff"
        return r

    @app.exception_handler(HTTPException)
    async def said(_, x):
        return JSONResponse({"error": x.detail}, x.status_code)

    @app.exception_handler(ValueError)
    async def wrong(_, x):
        return JSONResponse({"error": str(x)[:300]}, 400)

    @app.exception_handler(CrmError)
    async def crm(_, x):
        return JSONResponse({"error": str(x)[:300]}, 502)

    @app.exception_handler(Exception)
    async def broke(_, x):
        logging.getLogger("skiptrace").exception("request failed", exc_info=x)
        return JSONResponse({"error": "The engine hit a problem with this request. It is in the log file."}, 500)

    def page(s, q, at: int, n: int, model):
        n = max(1, min(n, 200))
        return s.scalar(select(func.count()).select_from(q.with_only_columns(model.id).order_by(None).subquery())), s.scalars(q.offset(max(0, at)).limit(n)).all()

    def settings() -> dict:
        return {**DEFAULTS, **(e.setting("general") or {})}

    # ================================================================ basics
    @app.get("/health")
    def health():
        return {"ok": True, "name": "SkipTrace engine", "version": __version__}

    @app.get("/me")
    def me(u=see):
        return {"name": u["name"], "role": u["role"], "level": u["level"], "version": __version__}

    @app.get("/updates")
    def update_state(u=see):
        return {"version": __version__, "automatic": updates.on, "newer": updates.found, "said": updates.said, "checked": updates.checked}

    @app.post("/updates")
    def update_now(u=do):
        """Looks for a new version and installs it, unless a list is running."""
        said = updates.go(now=True)
        audit.log(db, u["name"], "looked for an update", updates.found or __version__, said=said)
        return {"version": __version__, "newer": updates.found, "said": said}

    @app.get("/dashboard")
    def dashboard(u=see):
        with db() as s:
            n = lambda q: s.scalar(q) or 0
            out = {"properties": n(select(func.count()).select_from(Property)), "with_owner": n(select(func.count()).select_from(Property).where(Property.owner != "")),
                   "phones": n(select(func.count()).select_from(Contact).where(Contact.kind == "phone")), "emails": n(select(func.count()).select_from(Contact).where(Contact.kind == "email")),
                   "bands": {k: {b: 0 for b in BANDS} for k in ("owner", "phone", "email")}, "reviews": dict(s.execute(select(Review.state, func.count()).group_by(Review.state)).all()),
                   "changes": n(select(func.count()).select_from(Change).where(Change.result == "applied")), "flags": {},
                   "sources": {"on": n(select(func.count()).select_from(Source).where(Source.enabled == 1)), "failing": [{"name": x.name, "error": x.last_error} for x in s.scalars(select(Source).where(Source.enabled == 1, Source.fails > 0).limit(8))]},
                   "suppressed": n(select(func.count()).select_from(Suppressed))}
            for k, b, c in s.execute(select(Score.kind, Score.band, func.count()).group_by(Score.kind, Score.band)):
                out["bands"][k][b] = c
            ids = list(s.scalars(select(Job.id).order_by(Job.id.desc()).limit(4)))
        return {**out, "jobs": [jobs.status(i) for i in ids], "coverage": e.reg.summary()["total"], "words": STATUS}

    # ================================================================ one property
    @app.post("/lookup")
    def lookup(b: dict = Body(), u=do):
        a = parse_line(b.get("address", "")) if not (b.get("city") or b.get("zip")) else None
        if not str(b.get("address") or "").strip() and not (b.get("apn") and b.get("county") and state2(b.get("state"))):
            raise ValueError("Type an address, or a parcel number with its county and state.")
        if a is not None and not a.state and not state2(b.get("state")) and not b.get("apn"):
            raise ValueError("Add the state, for example 12 Oak St, Akron, OH 44306.")
        if a is not None and b.get("state") and not a.state:
            b = {**b, "city": a.city}
        r = e.research({k: b[k] for k in ("address", "city", "state", "zip", "county", "fips", "apn", "lead_id", "crm") if k in b}, u["name"])
        audit.log(db, u["name"], "property researched", r["property_id"], outcome=r["outcome"])
        return {**r, "property": detail(r["property_id"], u)}

    # ---------------------------------------------------------------- one press: the owner's phone number
    @app.post("/api/skiptrace/lookup")
    def find_number(b: dict = Body(), u=do):
        """One home, a lead or a typed address. Every free source that covers it is asked, and nothing is written to the CRM."""
        r = e.lookup(answers.clean_line(b), u["name"])
        audit.log(db, u["name"], "owner's phone looked up", r["property"]["id"], status=r["status"], phones=len(r["phones"]))
        return r

    @app.get("/api/skiptrace/result/{pid}")
    def last_answer(pid: int, u=see):
        return answers.answer(e, pid)

    @app.post("/api/skiptrace/mark")
    def mark_number(b: dict = Body(), u=do):
        """What the team found out about a number: correct, incorrect, shared, disconnected, wrong_person, unable, review, or none to take it back."""
        try:
            pid = int(b.get("property"))
        except (TypeError, ValueError):
            raise ValueError("Say which property the number was found for.") from None
        e.mark(pid, "email" if b.get("kind") == "email" else "phone", str(b.get("value") or ""), str(b.get("mark") or ""), u["name"], str(b.get("note") or ""))
        return answers.answer(e, pid)

    @app.get("/api/skiptrace/marks")
    def marks(mark: str = "review", at: int = 0, n: int = 50, u=see):
        """The numbers somebody flagged, newest first. Only the newest word on each number counts."""
        with db() as s:
            last = select(func.max(Mark.id)).group_by(Mark.property_id, Mark.kind, Mark.norm)
            total, rows = page(s, select(Mark).where(Mark.id.in_(last), Mark.mark == mark).order_by(Mark.id.desc()), at, n, Mark)
            homes = {p.id: p for p in s.scalars(select(Property).where(Property.id.in_([m.property_id for m in rows])))}
            return {"total": total, "rows": [{"property": m.property_id, "address": homes[m.property_id].line if m.property_id in homes else "", "lead_id": homes[m.property_id].lead_id if m.property_id in homes else "", "kind": m.kind, "value": m.norm, "mark": m.mark, "note": m.note, "by": m.by, "at": m.at} for m in rows]}

    @app.get("/owners")
    def owners(name: str, state: str = "", county: str = "", u=do):
        """Live search by owner name in one county, or in a state that publishes one roll."""
        if len(re.sub(r"[^A-Za-z0-9]", "", name)) < 3:
            raise ValueError("Type at least three letters of the name.")
        fips = e.reg.county(county, state2(state)) if county else ""
        if county and not fips:
            raise ValueError(f"No county called {county} in {state or 'that state'}.")
        audit.log(db, u["name"], "owner name searched", fips or state)
        return e.owned_by(name, state, fips)

    @app.get("/properties")
    def properties(q: str = "", state: str = "", county: str = "", flags: str = "", band: str = "", at: int = 0, n: int = 50, u=see):
        with db() as s:
            x = select(Property)
            for w in upper(q).split()[:6]:
                like = "%" + w.replace("%", "") + "%"
                x = x.where(or_(func.upper(Property.line).like(like), func.upper(Property.owner).like(like), Property.apn.like(like), func.upper(Property.mailing).like(like)))
            if state:
                x = x.where(Property.state == state2(state))
            if county:
                x = x.where(func.upper(Property.county).like(upper(county) + "%"))
            for f in [f for f in flags.split(",") if f in FLAGS]:
                x = x.where(Property.flags[f]["on"].as_boolean().is_(True))
            if band in BANDS:
                x = x.where(select(Score.id).where(Score.property_id == Property.id, Score.kind == "owner", Score.band == band).exists())
            total, rows = page(s, x.order_by(Property.researched.desc(), Property.id.desc()), at, n, Property)
            sc = {}
            for y in s.scalars(select(Score).where(Score.property_id.in_([p.id for p in rows]))):
                sc.setdefault(y.property_id, {}).setdefault(y.kind, []).append({"subject": y.subject, "value": y.value, "band": y.band})
            return {"total": total, "rows": [{**row(p, "flags", "summary", "key"), "flags": [k for k, v in p.flags.items() if v["on"]], "outcome": p.summary.get("outcome"), "scores": sc.get(p.id, {})} for p in rows], "words": FLAGS}

    @app.get("/properties/{pid}")
    def detail(pid: int, u=see):
        with db() as s:
            p = s.get(Property, pid)
            if not p:
                raise HTTPException(404, "That property is not here any more.")
            rec = {}
            def src(raw_id):
                if raw_id and raw_id not in rec:
                    r, x = s.execute(select(RawRecord, Source).join(Source, RawRecord.source_id == Source.id).where(RawRecord.id == raw_id)).one()
                    rec[raw_id] = {"raw": raw_id, "source": x.name, "origin": x.origin, "url": r.url, "as_of": r.as_of, "retrieved": r.fetched, "seen": r.seen, "license": x.license}
                return rec.get(raw_id, {})
            links = []
            firms = set()
            for l in s.scalars(select(Link).where(Link.property_id == pid)):
                x = s.get(Person, l.person_id) if l.person_id else s.get(Business, l.business_id) if l.business_id else None
                if l.business_id:
                    firms.add(l.business_id)
                links.append({"role": l.role, "current": l.current, "name": x.display if x else "", "kind": "person" if l.person_id else "business", "id": l.person_id or l.business_id, "address": s.get(Address, l.address_id).line if l.address_id else "", "since": l.since, "variants": x.variants if l.person_id else [], **src(l.raw_id)})
            sc = [{**row(x, "property_id"), "shown": contacts.show(x.subject) if x.kind == "phone" else x.subject, "measured": measured(x.kind, x.value, e.calibration(x.kind))} for x in s.scalars(select(Score).where(Score.property_id == pid).order_by(Score.value.desc()))]
            info = {}
            for c in s.scalars(select(Contact).where(Contact.norm.in_([x["subject"] for x in sc if x["kind"] != "owner"]))):
                info[c.norm] = {"checks": checks(c), "first_seen": c.first_seen, "last_checked": c.last_checked, "claims": [{"named": m.named, "at": m.at_address, "original": m.original, "as_of": m.as_of, "found": m.found, "verdict": m.verdict, "line_type": m.line_type, **src(m.raw_id)} for m in s.scalars(select(Claim).where(Claim.contact_id == c.id, Claim.property_id == pid))], "dnc": dnc(s, c)}
            return {**row(p, "key"), "words": FLAGS, "links": links, "businesses": [firm(s, b, src) for b in firms], "transfers": [{**row(t, "property_id", "raw_id"), **src(t.raw_id)} for t in s.scalars(select(Transfer).where(Transfer.property_id == pid).order_by(Transfer.date.desc()))],
                    "scores": sc, "contacts": info, "evidence": [{**row(v, "property_id", "raw_id"), **src(v.raw_id)} for v in s.scalars(select(Evidence).where(Evidence.property_id == pid).order_by(Evidence.id))],
                    "matches": [{**row(m, "property_id", "raw_id"), **src(m.raw_id)} for m in s.scalars(select(Match).where(Match.property_id == pid).order_by(Match.score.desc()))],
                    "reviews": [row(r, "property_id") for r in s.scalars(select(Review).where(Review.property_id == pid).order_by(Review.id))]}

    def checks(c) -> dict:
        """A number that was found before the program had the number table gets its kind of line now."""
        return c.checks if c.kind != "phone" or c.checks.get("line_type") else {**c.checks, "line_type": contacts.phone(c.norm).get("type", "")}

    def dnc(s, c) -> str:
        """on | off | not checked"""
        if c.kind != "phone":
            return ""
        x = s.scalar(select(Suppressed).where(Suppressed.kind == "phone", Suppressed.norm == c.norm))
        if x:
            return "on"
        d = c.norm[2:]
        return "on" if s.get(DncNumber, d) else "off" if s.get(DncList, d[:3]) else "not checked"

    def firm(s, bid, src=lambda r: {}) -> dict:
        b = s.get(Business, bid)
        ls = s.scalars(select(Link).where(or_(Link.of_business_id == bid, (Link.business_id == bid) & (Link.role == "business_address")))).all()
        who = lambda l: s.get(Person, l.person_id) if l.person_id else s.get(Business, l.business_id)
        return {**row(b), "people": [{"role": l.role, "title": l.title, "name": who(l).display, "address": s.get(Address, l.address_id).line if l.address_id else "", **src(l.raw_id)} for l in ls if l.of_business_id],
                "addresses": [{"address": s.get(Address, l.address_id).line, **src(l.raw_id)} for l in ls if l.role == "business_address"], "properties": [{"id": p.id, "line": p.line} for p in s.scalars(select(Property).where(Property.id.in_(select(Link.property_id).where(Link.business_id == bid, Link.role == "owner"))).order_by(Property.line).limit(100))]}

    @app.get("/raw/{rid}")
    def raw(rid: int, u=see):
        with db() as s:
            r = s.get(RawRecord, rid)
            if not r:
                raise HTTPException(404, "That record is not here any more.")
            return {**row(r), "source": s.get(Source, r.source_id).name}

    @app.delete("/properties/{pid}")
    def drop(pid: int, u=admin):
        return e.forget(pid, u["name"])

    # ================================================================ people, numbers, companies
    @app.get("/contacts/{kind}")
    def contact_list(kind: str, q: str = "", band: str = "", at: int = 0, n: int = 50, u=see):
        if kind not in ("phone", "email"):
            raise HTTPException(404, "phone or email")
        with db() as s:
            x = select(Score).where(Score.kind == kind, Score.band != "not_found")
            if q:
                d = re.sub(r"\D", "", q)
                x = x.join(Property, Score.property_id == Property.id).where(or_(Score.subject.like(f"%{d}%") if kind == "phone" and len(d) > 2 else Score.subject.like(f"%{q.lower()}%"), func.upper(Property.owner).like(f"%{upper(q)}%")))
            if band in BANDS:
                x = x.where(Score.band == band)
            total, rows = page(s, x.order_by(Score.value.desc(), Score.id), at, n, Score)
            out = []
            for r in rows:
                p, c = s.get(Property, r.property_id), s.scalar(select(Contact).where(Contact.kind == kind, Contact.norm == r.subject))
                m = s.scalars(select(Claim).where(Claim.contact_id == c.id, Claim.property_id == p.id)).all() if c else []
                out.append({"value": r.value, "band": r.band, "why": r.why, "norm": r.subject, "shown": contacts.show(r.subject), "owner": p.owner, "property": p.line, "property_id": p.id, "checks": checks(c) if c else {}, "found": c.first_seen if c else "", "last_checked": c.last_checked if c else "", "dnc": dnc(s, c) if c else "",
                            "original": m[0].original if m else "", "as_of": max((y.as_of for y in m), default=""), "sources": sorted({s.get(Source, s.get(RawRecord, y.raw_id).source_id).name for y in m}), "measured": measured(kind, r.value, e.calibration(kind))})
            return {"total": total, "rows": out}

    @app.get("/check/{kind}")
    def check_one(kind: str, value: str, u=see):
        """Format, and for an email whether the domain takes mail. Nothing is dialled and nothing is sent."""
        if kind == "phone":
            r = contacts.phone(value)
        else:
            r = contacts.email(value)
            if r["ok"]:
                r.update(e.mail.domain(r["domain"]))
        with db() as s:
            seen = s.execute(select(Claim.named, Property.line, Property.id).join(Contact, Claim.contact_id == Contact.id).outerjoin(Property, Claim.property_id == Property.id).where(Contact.kind == kind, Contact.norm == r["norm"]).distinct().limit(30)).all()
            c = Contact(kind=kind, norm=r["norm"])
            return {**r, "shown": contacts.show(r["norm"]), "dnc": dnc(s, c) if r["ok"] else "", "seen": [{"named": a, "property": b, "id": i} for a, b, i in seen]}

    @app.get("/businesses")
    def businesses(q: str = "", at: int = 0, n: int = 50, u=see):
        with db() as s:
            x = select(Business)
            if q:
                x = x.where(Business.key.like("%" + biz_core(q).replace("%", "") + "%"))
            total, rows = page(s, x.order_by(Business.display), at, n, Business)
            return {"total": total, "rows": [firm(s, b.id) for b in rows]}

    @app.get("/registers")
    def registers(name: str, state: str = "", u=do):
        """Asks the state registers for a company by name, live."""
        from .resolve import same_business
        from .sources.base import Ask
        from .text import Addr
        if len(biz_core(name)) < 3:
            raise ValueError("Type the company's name.")
        out, notes, asked = [], [], []
        for c in e.reg.usable("entity"):
            if state and c.s.get("states") and state2(state) not in c.s["states"]:
                continue
            asked.append(c.name)
            try:
                for f in c.entity(Ask(addr=Addr(state=state2(state)), business=name)):
                    v = same_business(name, f.data["name"])
                    if v.decision != "different" or biz_core(name) in biz_core(f.data["name"]):
                        out.append({**{k: x for k, x in f.data.items() if k not in ("people", "address")}, "address": f.data["address"].line() if f.data["address"] else "", "people": [{**p, "address": p["address"].line() if p["address"] else ""} for p in f.data["people"]], "match": v.dict(), "source": c.name, "url": f.url})
                e.reg.heard(c.key)
            except SourceError as x:
                notes.append(f"{c.name}: {x}")
                e.reg.heard(c.key, str(x))
        audit.log(db, u["name"], "company searched", state)
        return {"rows": sorted(out, key=lambda r: -r["match"]["score"])[:60], "asked": asked, "notes": notes}

    @app.get("/duplicates")
    def duplicates(u=judge):
        """People who may be the same person under two rows. Nothing is merged: a reviewer looks."""
        from .resolve import dedupe
        with db() as s:
            recs, name = [], {}
            for p, a in s.execute(select(Person, Address).outerjoin(Link, (Link.person_id == Person.id) & Link.address_id.is_not(None)).outerjoin(Address, Link.address_id == Address.id).limit(20000)):
                if p.id not in name:
                    x = parse_line(a.line) if a else None
                    name[p.id] = p.display
                    recs.append({"id": p.id, "first": p.first, "middle": p.middle, "last": p.last, "number": x.number if x else "", "street": x.name if x else "", "zip": x.zip if x else ""})
        pairs = sorted(dedupe(recs), key=lambda r: -r["score"])[:200]
        return {"people": len(recs), "pairs": [{**r, "a": {"id": r["a"], "name": name[r["a"]]}, "b": {"id": r["b"], "name": name[r["b"]]}} for r in pairs]}

    # ================================================================ bulk
    @app.get("/jobs")
    def job_list(u=see):
        with db() as s:
            ids = list(s.scalars(select(Job.id).order_by(Job.id.desc()).limit(50)))
        return {"rows": [jobs.status(i) for i in ids]}

    @app.post("/jobs/preview")
    async def job_preview(file: UploadFile = File(), u=do):
        rows = tables.read(await file.read(), file.filename or "")
        m = tables.mapping(list(rows[0]))
        from .jobs import clean
        bad = [c for c in (clean(tables.pick(r, m))[1] for r in rows) if c]
        return {"lines": len(rows), "headings": list(rows[0]), "mapping": m, "sample": rows[:3], "not_usable": len(bad), "why": sorted(set(bad))[:5], "known": list(tables.COLS)}

    @app.post("/jobs")
    async def job_new(file: UploadFile = File(), mapping: str = Form(""), again: str = Form(""), u=do):
        import json
        rows = tables.read(await file.read(), file.filename or "")
        m = {k: v for k, v in (json.loads(mapping) if mapping else tables.mapping(list(rows[0]))).items() if k in tables.COLS and v in rows[0]}
        if not ("address" in m or "apn" in m):
            raise ValueError("No address or parcel column was found. Say which column holds the address.")
        return jobs.create(re.sub(r"[^\w .()-]", "", file.filename or "list"), [tables.pick(r, m) for r in rows], u["name"], options={"skip_days": settings()["skip_days"]}, force=bool(again))

    @app.post("/jobs/leads")
    def job_leads(b: dict = Body(), u=do):
        """Leads picked in the CRM: [{lead_id, address, city, state, zip, county, crm}]"""
        rows = [{k: r.get(k) for k in ("lead_id", "address", "city", "state", "zip", "county", "apn", "crm") if r.get(k)} for r in b.get("leads", [])][:tables.MAX_ROWS]
        if not rows:
            raise ValueError("No leads were picked.")
        return jobs.create(b.get("name") or f"{len(rows)} CRM leads", rows, u["name"], options={"skip_days": 0 if b.get("again") else settings()["skip_days"]}, kind="leads", force=bool(b.get("again")))

    @app.get("/jobs/{jid}")
    def job_one(jid: int, state: str = "", at: int = 0, n: int = 100, u=see):
        st = jobs.status(jid)
        if not st:
            raise HTTPException(404, "That run is not here any more.")
        with db() as s:
            x = select(Item).where(Item.job_id == jid)
            if state:
                x = x.where(Item.state == state)
            total, rows = page(s, x.order_by(Item.row), at, n, Item)
            return {**st, "lines": total, "rows": [{**row(i, "job_id", "lease", "key"), "input": {k: v for k, v in i.input.items() if k != "crm"}} for i in rows]}

    @app.post("/jobs/{jid}/{what}")
    def job_steer(jid: int, what: str, u=do):
        try:
            return jobs.steer(jid, what, u["name"])
        except KeyError:
            raise HTTPException(404, "That run is not here any more.") from None

    @app.get("/jobs/{jid}/export.{kind}")
    def job_export(jid: int, kind: str, u=do):
        st = jobs.status(jid)
        if not st or kind not in ("csv", "xlsx"):
            raise HTTPException(404, "Nothing to export.")
        rows = list(jobs.rows(jid))
        audit.log(db, u["name"], "bulk run exported", jid, lines=len(rows), kind=kind)
        about = [["Run", st["name"]], ["Exported", now()], ["Lines", len(rows)], ["Scores", "0 to 100, a sum of evidence points. Not a chance of being right."], ["Assessed for tax", "The county's figure for tax. It is not a market value."], ["Do Not Call", "Check every number before calling."]]
        body = tables.to_csv(jobs.HEAD, rows) if kind == "csv" else tables.to_xlsx({"Results": (jobs.HEAD, rows), "About": (["What", "Meaning"], about)})
        return Response(body, media_type="text/csv" if kind == "csv" else "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", headers={"Content-Disposition": f'attachment; filename="skip-trace-{jid}.{kind}"'})

    # ================================================================ review and the CRM
    @app.get("/reviews")
    def review_list(state: str = "open", field: str = "", lead: str = "", at: int = 0, n: int = 60, u=see):
        with db() as s:
            x = select(Review)
            x = x if state == "all" else x.where(Review.state == state)
            x = x.where(Review.field == field) if field else x
            x = x.where(Review.lead_id == lead) if lead else x
            total, rows = page(s, x.order_by(Review.property_id.desc(), Review.id), at, n, Review)
            info = {p.id: {"line": p.line, "owner": p.owner} for p in s.scalars(select(Property).where(Property.id.in_({r.property_id for r in rows})))}
            sup = {x_.norm for x_ in s.scalars(select(Suppressed).where(Suppressed.norm.in_([r.new for r in rows])))}
            return {"total": total, "counts": dict(s.execute(select(Review.state, func.count()).group_by(Review.state)).all()), "rows": [{**row(r), "shown": contacts.show(r.new) if r.field == "phone" else r.new, "address": info[r.property_id]["line"], "owner": info[r.property_id]["owner"], "blocked": r.new in sup,
                     "dnc": dnc(s, Contact(kind="phone", norm=r.new)) if r.field == "phone" else ""} for r in rows]}

    @app.post("/reviews/decide")
    def decide(b: dict = Body(), u=judge):
        """{ids, action, note} or {property, action} for everything still open on one result."""
        ids = [int(i) for i in b.get("ids") or []] or (reviews.result(int(b["property"])) if b.get("property") else [])
        if not ids:
            raise ValueError("Nothing was picked.")
        return {"results": reviews.decide(ids, b.get("action", ""), u["name"], b.get("note", ""))}

    @app.post("/sync/preview")
    def sync_preview(b: dict = Body(default={}), u=judge):
        return reviews.preview(b.get("ids") or None)

    @app.post("/sync/apply")
    def sync_apply(b: dict = Body(), u=judge):
        return reviews.apply([int(i) for i in b.get("ids") or []], b.get("confirm", ""), u["key"], u["name"])

    @app.get("/changes")
    def changes(at: int = 0, n: int = 100, u=see):
        with db() as s:
            total, rows = page(s, select(Change).order_by(Change.id.desc()), at, n, Change)
            return {"total": total, "rows": [row(c) for c in rows]}

    # ================================================================ sources and coverage
    @app.get("/coverage")
    def coverage(state: str = "", u=see):
        out = e.reg.summary()
        if state:
            with db() as s:
                names = {x.key: x.name for x in s.scalars(select(Source).where(Source.kind == "parcel"))}
                out["rows"] = [{**row(c), "source_names": [names.get(k, k) for k in c.sources or []]} for c in s.scalars(select(County).where(County.state == state2(state)).order_by(County.name))]
        return out

    @app.put("/coverage/{fips}")
    def coverage_edit(fips: str, b: dict = Body(), u=admin):
        """What a person knows about a county: its web pages, rules, a note, or a status set by hand."""
        with db() as s:
            c = s.get(County, fips)
            if not c:
                raise HTTPException(404, "No such county.")
            for k in ("assessor_url", "recorder_url", "restrictions", "note"):
                if k in b:
                    v = str(b[k])[:300]
                    if k.endswith("_url") and v and not re.match(r"https?://", v):
                        raise ValueError("A web address starts with https://")
                    setattr(c, k, v)
            if b.get("status") in ("manual", "none", "down"):
                c.status = b["status"]
            s.commit()
            audit.log(db, u["name"], "coverage edited", fips, **{k: str(v)[:80] for k, v in b.items()})
            return row(c)

    @app.get("/sources")
    def sources(kind: str = "", q: str = "", at: int = 0, n: int = 100, u=see):
        with db() as s:
            x = select(Source)
            x = x.where(Source.kind == kind) if kind else x
            x = x.where(func.lower(Source.name).like(f"%{q.lower()}%")) if q else x
            total, rows = page(s, x.order_by(Source.kind == "parcel", Source.fails.desc(), Source.name), at, n, Source)
            return {"total": total, "rows": [{**row(r, "config"), "needs": r.config.get("needs", ""), "cost": cost(r.config), "about": r.config.get("about") or {}} for r in rows], "kinds": dict(s.execute(select(Source.kind, func.count()).group_by(Source.kind)).all())}

    @app.post("/sources/{sid}/check")
    def source_check(sid: int, u=do):
        with db() as s:
            x = s.get(Source, sid)
        if not x:
            raise HTTPException(404, "No such source.")
        r = e.reg.check(x.key)
        audit.log(db, u["name"], "source checked", x.key, ok=r["ok"])
        return r

    @app.post("/sources/{sid}")
    def source_set(sid: int, b: dict = Body(), u=admin):
        with db() as s:
            x = s.get(Source, sid)
            if not x:
                raise HTTPException(404, "No such source.")
            if b.get("enabled") and x.license == "restricted":
                raise ValueError("The terms of this source don't allow this use, so it can't be switched on.")
            if b.get("enabled") and cost(x.config) != "free":
                raise ValueError("Only free sources may be used. " + ("This one costs money" if cost(x.config) == "paid" else "Nobody knows what this one costs") + ", so it can't be switched on.")
            x.enabled = 1 if b.get("enabled") else 0
            s.commit()
        e.reg.changed()
        audit.log(db, u["name"], "source " + ("on" if b.get("enabled") else "off"), x.key)
        return {"id": sid, "enabled": x.enabled}

    # ================================================================ files loaded into the engine
    def in_background(what: str, fn):
        if load["running"]:
            raise ValueError("Another file is still loading.")
        load.update(running=True, text=what + ": starting", error="")

        def go():
            try:
                n = fn(lambda k: load.update(text=f"{what}: {k:,} people so far"))
                load.update(text=f"{what}: {n:,} people loaded")
            except Exception as x:                                      # noqa: BLE001  shown to the person who started it
                load.update(text=f"{what}: not loaded", error=str(x)[:200] or type(x).__name__)
            finally:
                load["running"] = False
        threading.Thread(target=go, daemon=True).start()
        return load

    @app.get("/files")
    def files(u=see):
        out = []
        with db() as s:
            keys = [(x.key, x.name, x.config.get("cls")) for x in s.scalars(select(Source).where(Source.kind.in_(("contact", "file")))) if x.config.get("cls") in LISTS]
        for k, name, cls in keys:
            out += [{"source": k, "name": name, **r} for r in e.reg.get(k).loaded()]
        with db() as s:
            return {"rows": out, "loading": load, "fetching": e.reg.loading, "nc_counties": NC_COUNTIES, "dnc": [row(x) for x in s.scalars(select(DncList).order_by(DncList.area))]}

    @app.post("/files/nc/{county}")
    def nc(county: str, u=admin):
        if county not in NC_COUNTIES:
            raise HTTPException(404, "No such county in North Carolina.")
        audit.log(db, u["name"], "voter file loaded", county)
        return in_background(county + " County voter file", lambda tell: e.reg.get("nc-voters").load(county, tell))

    @app.post("/files/contacts")
    def contact_file(file: UploadFile = File(), name: str = Form(), rights: str = Form(""), origin: str = Form(""), date: str = Form(""), u=admin):
        """A list the team already has the right to use, however long it is. Who made it and what it may be used for is asked for and kept."""
        if len(name.strip()) < 3 or len(rights.strip()) < 5:
            raise ValueError("Name the list, and write where it is from and why you may use it.")
        t = tempfile.TemporaryFile()                                     # the upload itself is gone as soon as this request is answered
        shutil.copyfileobj(file.file, t)
        big = t.tell() > AT_ONCE
        good = lambda head: bool(tables.phones(head) or "email" in tables.people(head)) and bool({"last", "owner", "company"} & set(tables.people(head)))
        head, rows = tables.lines(t, file.filename or "", good)
        if not good(head):
            raise ValueError("The file needs a name column and a phone or email column.")
        m, calls = tables.people(head), tables.phones(head)
        few = list(islice(rows, 200))
        rows = chain(few, rows)
        whole = [r[head.index(m["owner"])] for r in few if len(r) > head.index(m["owner"])] if "owner" in m and "last" not in m else []
        order = last_first(whole)
        key = "file-" + (re.sub(r"[^a-z0-9]+", "-", name.lower()).strip("-")[:60] or sha(name)[:8])
        spec = {"key": key, "cls": "FileList", "kind": "file", "does": ["contacts"], "name": name.strip()[:200], "url": "file:" + (file.filename or ""), "origin": origin.strip()[:100] or name.strip()[:100], "license": "public", "license_text": rights.strip()[:500], "reliability": 55, "title": "listed in " + name.strip()[:100], "cost": "free",
                "either": order is None and bool(whole) and sum("," in x for x in whole) < len(whole) / 2}         # JANE DOE in one column, and nothing says which half is the last name
        with db() as s:
            x = s.scalar(select(Source).where(Source.key == key)) or Source(key=key)
            x.name, x.kind, x.url, x.origin, x.license, x.license_text, x.reliability, x.config, x.enabled = spec["name"], "file", spec["url"], spec["origin"], "public", spec["license_text"], 55, spec, 1
            s.add(x)
            s.commit()
        e.reg._made.pop(key, None)
        e.reg.changed()
        left = [0]

        def fill(tell=lambda n: None):
            n = e.reg.get(key).put(_listed(head, rows, m, calls, key, date, left, order), "all", tell)
            audit.log(db, u["name"], "contact list loaded", key, lines=n, rights=rights[:200])
            return n
        if big:
            return {"source": key, "mapping": m, "phones": calls, **in_background(spec["name"], fill)}
        try:
            return {"source": key, "loaded": fill(), "skipped": left[0], "mapping": m, "phones": calls}
        except SourceError as x:
            raise ValueError(str(x)) from x

    def _listed(head, rows, m, calls, key, date, left, order):
        """One row for each person and phone. left counts the lines that have no name, or nothing to reach anybody with."""
        from .sources.arcgis import day
        from .text import Name, make_addr, parse_owner
        had, today, made = set(), now()[:10], day(date)
        for i, r in enumerate(rows, 2):
            r = tables.record(head, r)
            x = defaultdict(str, tables.pick(r, m))
            nums = list(dict.fromkeys(filter(None, (tables.number(r[c], x["area"]) for c in calls))))
            em = contacts.email(x["email"]) if "@" in x["email"] else {"ok": False}
            q = parse_owner(x["owner"], order) if not x["last"] and x["owner"] else None
            who = [Name(upper(x["first"]), upper(x["middle"]), upper(x["last"]), upper(x["suffix"]).strip("."))] if x["last"] else [n for n in q.people[:3] if n.last] if q else []
            org = biz_core(x["company"] or (q.raw if q and q.business else ""))
            if not (nums or em["ok"]) or not (who or org):
                left[0] += 1
                continue
            street = x["address"] or " ".join(filter(None, (x[k] for k in ("house", "before", "road", "kind", "after"))))
            unit = x["unit"] and (" " if re.match(r"#|(?:UNIT|APT|STE|SUITE|LOT)\b", upper(x["unit"])) else " # ") + x["unit"]
            a = make_addr(street + unit, x["city"], x["state"], x["zip"]) if x["city"] or x["zip"] else parse_line(", ".join(filter(None, (street + unit, x["place"]))))
            mail = ", ".join(filter(None, (x["mail"], x["mailcity"] or x["mailplace"], (x["mailstate"] + " " + x["mailzip"]).strip()))) if x["mail"] else ""
            when, k = day(x["date"]) or made, 0
            for n in who or [Name()]:
                for ph in nums or [""]:
                    v = (n.first, n.middle, n.last, n.gen, org, ph, "" if k else em["norm"] if em["ok"] else "", a.number, a.street, a.zip, when)
                    if hash(v) in had:                                   # one line for each dog, and nothing new in the second
                        continue
                    had.add(hash(v))
                    k += 1
                    yield dict(source=key, part="all", state=a.state, ref=f"line {i}" + (f"/{k}" if k > 1 else ""), first=n.first[:60], middle=n.middle[:60], last=n.last.replace("'", "")[:80], gen=n.gen[:6], org=org[:200], number=a.number[:20], street=a.street[len(a.number) + 1:][:120], city=a.city[:60], zip=a.zip,
                               mail=mail[:200], phone=ph, email=v[6][:200], status="", as_of=when, snapshot=today)

    @app.delete("/files/{key}/{part}")
    def file_drop(key: str, part: str, u=admin):
        c = e.reg.get(key)
        if not hasattr(c, "drop"):
            raise HTTPException(404, "No such list.")
        n = c.drop(part)
        audit.log(db, u["name"], "list deleted", key, part=part, lines=n)
        return {"ok": True, "deleted": n}

    # ================================================================ do not contact
    @app.get("/blocked")
    def blocked(u=see):
        with db() as s:
            return {"rows": [{**row(x), "shown": contacts.show(x.norm)} for x in s.scalars(select(Suppressed).order_by(Suppressed.id.desc()).limit(500))]}

    @app.post("/blocked")
    def block(b: dict = Body(), u=judge):
        if b.get("kind") not in ("phone", "email") or b.get("reason") not in ("dnc", "asked", "wrong", "deleted"):
            raise ValueError("Say if it is a phone or an email, and why.")
        return e.suppress(b["kind"], b.get("value", ""), b["reason"], u["name"], b.get("note", ""))

    @app.delete("/blocked/{sid}")
    def unblock(sid: int, u=admin):
        with db() as s:
            x = s.get(Suppressed, sid)
            if x:
                s.delete(x)
                s.commit()
        audit.log(db, u["name"], "unblocked", sid)
        return {"ok": True}

    @app.post("/dnc")
    async def dnc_load(file: UploadFile = File(), u=admin):
        """The Do Not Call file the government gives per area code: one number a line, or area code and number with a comma between."""
        nums = {re.sub(r"\D", "", l) for l in (await file.read()).decode("latin-1").splitlines()}
        nums = {x for x in nums if len(x) == 10}
        if not nums:
            raise ValueError("No phone numbers were found in this file.")
        by = {}
        for x in nums:
            by.setdefault(x[:3], []).append(x)
        with e._write, db() as s:
            for area, xs in by.items():
                s.execute(DncNumber.__table__.delete().where(DncNumber.norm.like(area + "%")))
                for i in range(0, len(xs), 5000):
                    s.execute(DncNumber.__table__.insert(), [{"norm": x} for x in xs[i:i + 5000]])
                s.merge(DncList(area=area, loaded=now(), count=len(xs)))
            s.commit()
        audit.log(db, u["name"], "do not call list loaded", ",".join(sorted(by))[:100], numbers=len(nums))
        return {"areas": sorted(by), "numbers": len(nums)}

    # ================================================================ quality, log, settings
    @app.get("/qa")
    def qa(u=see):
        with db() as s:
            last = {}
            for b in s.scalars(select(Benchmark).order_by(Benchmark.id)):
                last[(b.name, b.data)] = row(b)
            n = lambda t: s.scalar(select(func.count()).select_from(t))
            old = s.scalar(select(func.count()).select_from(Property).where(Property.researched != "", Property.researched < _ago(90)))
            it = dict(s.execute(select(Item.state, func.count()).group_by(Item.state)).all())
            src = s.execute(select(func.count(), func.sum(Source.fails > 0)).where(Source.last_ok != "")).one() if e.eng.dialect.name == "sqlite" else (n(Source), s.scalar(select(func.count()).select_from(Source).where(Source.fails > 0)))
            rv = dict(s.execute(select(Review.state, func.count()).group_by(Review.state)).all())
            good, bad = rv.get("approved", 0) + rv.get("applied", 0), rv.get("wrong", 0)
            return {"benchmarks": list(last.values()), "defects": [row(d) for d in s.scalars(select(Defect).order_by(Defect.id.desc()))], "log": audit.verify(db), "lines": it, "reviews": rv, "reviewer_agreement": {"right": good, "wrong": bad},
                    "freshness": {"properties": n(Property), "older_than_90_days": old}, "sources": {"used": src[0], "failing": int(src[1] or 0)}, "counts": {"records kept": n(RawRecord), "pieces of evidence": n(Evidence), "identity decisions": n(Match)},
                    "decisions": dict(s.execute(select(Match.decision, func.count()).group_by(Match.decision)).all())}

    def _ago(days):
        from .jobs import later
        return later(-86400 * days)

    @app.post("/defects")
    def defect(b: dict = Body(), u=judge):
        with db() as s:
            d = s.get(Defect, int(b["id"])) if b.get("id") else Defect(origin="team", state="open", severity="medium")
            if not d:
                raise HTTPException(404, "No such line.")
            for k in ("what", "severity", "cause", "fix", "retest", "state"):
                if k in b:
                    setattr(d, k, str(b[k])[:2000])
            if not d.what.strip():
                raise ValueError("Write what went wrong.")
            s.add(d)
            s.commit()
            out = row(d)
        audit.log(db, u["name"], "defect saved", out["id"], state=out["state"])
        return out

    @app.get("/history")
    def history(at: int = 0, n: int = 100, what: str = "", u=see):
        with db() as s:
            x = select(Audit)
            x = x.where(Audit.what.like(f"%{what}%")) if what else x
            total, rows = page(s, x.order_by(Audit.id.desc()), at, n, Audit)
            return {"total": total, "rows": [row(a, "prev", "hash") for a in rows]}

    @app.get("/settings")
    def settings_get(u=see):
        return {**settings(), "contact_set": bool(cfg.contact), "database": e.eng.dialect.name, "folder": str(cfg.home) if u["level"] == 4 else "", "workers": cfg.workers, "version": __version__}

    @app.put("/settings")
    def settings_put(b: dict = Body(), u=admin):
        v = settings()
        for k in ("keep_days", "skip_days"):
            if k in b:
                x = int(b[k])
                if not 0 <= x <= 3650:
                    raise ValueError("Days have to be between 0 and 3650.")
                v[k] = x
        if "purpose" in b:
            v["purpose"] = str(b["purpose"])[:300]
        e.setting("general", v)
        audit.log(db, u["name"], "settings changed", "", **{k: v[k] for k in b if k in v})
        return settings_get(u)

    @app.post("/clean")
    def clean_old(u=admin):
        """Deletes what is older than the days set in Settings. Leads that still wait for a decision stay."""
        days = settings()["keep_days"]
        if not days:
            raise ValueError("Set how many days to keep first. 0 means keep everything.")
        with db() as s:
            ids = list(s.scalars(select(Property.id).where(Property.researched != "", Property.researched < _ago(days), ~select(Review.id).where(Review.property_id == Property.id, Review.state.in_(("open", "approved"))).exists())))
        for i in ids:
            e.forget(i, u["name"])
        return {"deleted": len(ids)}

    return app
