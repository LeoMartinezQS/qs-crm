"""Bulk work. The list lives in the database, so a power cut loses nothing: what was running goes back in the queue and what was done stays done."""
from __future__ import annotations

import logging
import threading
import time
from collections import Counter
from dataclasses import replace
from datetime import datetime, timedelta, timezone

from sqlalchemy import func, select, update

from . import audit
from .db import Item, Job, Property, Score, now, sha
from .text import make_addr, parse_line, squash, state2

TRIES = 4
WAIT = (60, 300, 1200)                          # seconds before the second, third and fourth try
log = logging.getLogger("skiptrace.jobs")


def later(sec: float) -> str:
    return (datetime.now(timezone.utc) + timedelta(seconds=sec)).strftime("%Y-%m-%dT%H:%M:%SZ")


def clean(row: dict) -> tuple[str, str]:
    """(key, what is wrong)"""
    a = make_addr(row.get("address"), row.get("city"), row.get("state"), row.get("zip")) if row.get("city") or row.get("zip") else parse_line(row.get("address", ""))
    if not a.state and state2(row.get("state")):                    # a street with only the state and county beside it
        a = replace(a, state=state2(row["state"]))
    if a.number and a.name:
        if not a.state:
            return "", "no state"
        if not (a.zip or a.city or row.get("county")):
            return "", "no city, ZIP or county"
        return a.key + ("" if a.zip or a.city else "|" + squash(row.get("county")).upper()), ""
    if row.get("apn") and row.get("county") and state2(row.get("state")):
        return f"{state2(row['state'])}|{squash(row['county']).upper()}|{squash(row['apn']).upper()}", ""
    return "", "no house number and street, and no parcel number with county and state" if not a.po_box else "a PO box is not a property"


def where(row: dict) -> str:
    """The state a line is in: lines of one state mostly ask the same site."""
    return state2(row.get("state")) or parse_line(row.get("address", "")).state


class Jobs:
    def __init__(self, engine, workers: int = 12):
        self.e, self.db, self.workers = engine, engine.db, workers
        self.me, self._stop, self._wake, self._threads = sha(str(time.time()))[:12], threading.Event(), threading.Event(), []
        self._take = threading.Lock()

    # ------------------------------------------------------------- making and steering
    def create(self, name: str, rows: list[dict], by: str, *, options: dict | None = None, force=False, kind="list") -> dict:
        """The same list sent twice gives the first job back instead of a second one."""
        h = sha([kind, rows])
        with self.e._write, self.db() as s:
            old = s.scalar(select(Job).where(Job.file_hash == h, Job.state != "cancelled").order_by(Job.id.desc()))
            if old and not force:
                return {"id": old.id, "again": True, **self._counts(s, old.id)}
            j = Job(name=name[:200], kind=kind, state="queued", total=len(rows), by=by, file_hash=h, options=options or {})
            s.add(j)
            s.flush()
            seen, items = {}, []
            for i, r in enumerate(rows, 2):
                key, wrong = clean(r)
                if not wrong and key in seen:
                    wrong, key = f"same property as line {seen[key]}", ""
                elif not wrong:
                    seen[key] = i
                items.append({"job_id": j.id, "row": i, "key": (key or f"line {i}")[:300], "input": r, "state": "bad" if wrong else "queued", "note": wrong, "outcome": "not usable" if wrong else "", "ended": now() if wrong else ""})
            for i in range(0, len(items), 2000):
                s.execute(Item.__table__.insert(), items[i:i + 2000])
            s.commit()
            out = {"id": j.id, "again": False, **self._counts(s, j.id)}
        audit.log(self.db, by, "bulk run started", j.id, name=name, lines=len(rows))
        self._wake.set()
        return out

    def _counts(self, s, job_id) -> dict:
        c = dict(s.execute(select(Item.state, func.count()).where(Item.job_id == job_id).group_by(Item.state)).all())
        return {k: c.get(k, 0) for k in ("queued", "running", "done", "failed", "bad")}

    def status(self, job_id: int) -> dict | None:
        with self.db() as s:
            j = s.get(Job, job_id)
            if not j:
                return None
            c = self._counts(s, job_id)
            ms, n, wait = s.execute(select(func.avg(Item.ms), func.count(), func.min(Item.retry_at)).where(Item.job_id == job_id, Item.state == "done", Item.ms > 0)).one()
            out = {"id": j.id, "name": j.name, "kind": j.kind, "state": j.state, "total": j.total, "by": j.by, "created": j.created, "started": j.started, "ended": j.ended, "counts": c, "options": j.options, "average_ms": round(ms or 0),
                   "outcomes": dict(s.execute(select(Item.outcome, func.count()).where(Item.job_id == job_id, Item.outcome != "").group_by(Item.outcome)).all()),
                   "waiting": s.scalar(select(func.count()).select_from(Item).where(Item.job_id == job_id, Item.state == "queued", Item.retry_at > now()))}
            if j.started:
                t = lambda x: datetime.strptime(x, "%Y-%m-%dT%H:%M:%SZ").replace(tzinfo=timezone.utc).timestamp()
                took = max(1.0, (t(j.ended) if j.ended else time.time()) - t(j.started))
                fin = c["done"] + c["failed"]
                out["per_hour"] = round(fin / took * 3600)
                out["left_minutes"] = round(c["queued"] / fin * took / 60) if fin and not j.ended else None
            return out

    def steer(self, job_id: int, what: str, by: str) -> dict:
        with self.e._write, self.db() as s:
            j = s.get(Job, job_id)
            if not j:
                raise KeyError(job_id)
            if what == "pause" and j.state in ("queued", "running"):
                j.state = "paused"
            elif what == "resume" and j.state == "paused":
                j.state = "running" if j.started else "queued"
            elif what == "cancel" and j.state not in ("done", "cancelled"):
                j.state, j.ended = "cancelled", now()
            elif what == "retry":
                n = s.execute(update(Item).where(Item.job_id == job_id, Item.state == "failed").values(state="queued", tries=0, retry_at="", note="", outcome="")).rowcount
                if n:
                    j.state, j.ended = "running", ""
            else:
                raise ValueError(f"A run that is {j.state} can't be changed that way")
            s.commit()
        audit.log(self.db, by, "bulk run " + what, job_id)
        self._wake.set()
        return self.status(job_id)

    def busy(self) -> bool:
        """A list is being worked on, or waits for its next try."""
        with self.db() as s:
            return bool(s.scalar(select(func.count()).select_from(Job).where(Job.state.in_(("queued", "running")))))

    # ------------------------------------------------------------- working
    def start(self):
        self._stop.clear()
        with self.e._write, self.db() as s:                          # this program is the only worker: whatever is 'running' was cut off
            n = s.execute(update(Item).where(Item.state == "running", Item.lease != self.me).values(state="queued", lease="", retry_at="")).rowcount
            s.commit()
        if n:
            log.info("%s lines were cut off and go again", n)
        self._threads = [threading.Thread(target=self._run, name=f"work-{i}", daemon=True) for i in range(self.workers)]
        for t in self._threads:
            t.start()
        return n

    def stop(self, wait=30):
        self._stop.set()
        self._wake.set()
        for t in self._threads:
            t.join(wait)

    def _next(self) -> int | None:
        with self._take, self.e._write, self.db() as s:
            wait = select(Item).join(Job, Item.job_id == Job.id).where(Item.state == "queued", Item.retry_at <= now(), Job.state.in_(("queued", "running"))).order_by(Item.job_id, Item.retry_at, Item.id)
            i = s.scalar(wait.limit(1))
            busy = Counter(where(x) for x in s.scalars(select(Item.input).where(Item.state == "running")))
            if i and busy[where(i.input)] >= max(1, self.workers // 4):          # a state whose site is slow must not hold up the others
                i = next((x for x in s.scalars(wait.limit(300)) if busy[where(x.input)] < max(1, self.workers // 4)), i)
            if not i:
                return None
            i.state, i.lease, i.tries = "running", self.me, i.tries + 1
            j = s.get(Job, i.job_id)
            if j.state == "queued":
                j.state, j.started = "running", now()
            s.commit()
            return i.id

    def _run(self):
        while not self._stop.is_set():
            i = None
            try:
                i = self._next()
                if i is None:
                    self._finish()
                    self._wake.wait(1.0)
                    self._wake.clear()
                    continue
                self.work(i)
            except Exception as x:                                   # noqa: BLE001  the database can be away for a moment: keep the worker alive
                log.exception("worker")
                time.sleep(2)
                if i is not None:
                    self._unstick(i, x)

    def _unstick(self, item_id, x):
        """The result could not be saved: the line must not stay 'running' for ever."""
        try:
            with self.db() as s:
                tries = s.get(Item, item_id).tries
            why = f"the result could not be saved ({type(x).__name__})"
            self._again(item_id, tries, why, 0) if tries < TRIES else self._done(item_id, "failed", "error", None, why, 0)
        except Exception:                                            # noqa: BLE001  still away: the next start puts the line back
            log.exception("line %s stays marked as running until the next start", item_id)

    def work(self, item_id: int):
        with self.db() as s:
            i = s.get(Item, item_id)
            inp, job, tries = dict(i.input), s.get(Job, i.job_id), i.tries
            days = (job.options or {}).get("skip_days", 0)
            known = s.scalar(select(Property).where(Property.key == i.key, Property.researched > later(-86400 * days))) if days else None
            fresh = known and known.summary.get("outcome") == "owner found" and (not inp.get("lead_id") or known.lead_id == str(inp["lead_id"]))
        t = time.time()
        if fresh:
            return self._done(item_id, "done", "already known", known.id, f"researched {known.researched[:10]}", 0)
        try:
            r = self.e.research(inp, job.by)
        except Exception as x:                                       # noqa: BLE001  one bad line never stops the run
            log.exception("line %s", item_id)
            r = {"retry": True, "errors": [f"{type(x).__name__}: {str(x)[:200]}"], "property_id": None, "outcome": "error", "notes": []}
        ms = round((time.time() - t) * 1000)
        note = "; ".join(r["errors"] + r["notes"])[:500]
        if (r["retry"] or r.get("better")) and tries < TRIES:              # better: an owner was found, but the best list has not answered yet
            return self._again(item_id, tries, note, ms)
        self._done(item_id, "failed" if r["retry"] else "done", r["outcome"], r["property_id"], note, ms)

    def _again(self, item_id, tries, note, ms):
        with self.e._write, self.db() as s:
            i = s.get(Item, item_id)
            i.state, i.retry_at, i.lease, i.note, i.ms = "queued", later(WAIT[min(tries, len(WAIT)) - 1]), "", note, ms
            s.commit()

    def _done(self, item_id, state, outcome, prop, note, ms):
        with self.e._write, self.db() as s:
            i = s.get(Item, item_id)
            i.state, i.outcome, i.property_id, i.note, i.ms, i.ended, i.lease = state, outcome, prop, note, ms, now(), ""
            s.commit()

    def _finish(self):
        with self.e._write, self.db() as s:
            for j in s.scalars(select(Job).where(Job.state.in_(("running", "queued")))).all():
                c = self._counts(s, j.id)
                if not c["queued"] and not c["running"]:
                    j.state, j.ended, j.started = "done", now(), j.started or now()
                    j.report = {"counts": c, "outcomes": dict(Counter(s.scalars(select(Item.outcome).where(Item.job_id == j.id))))}
                    s.commit()
                    audit.log(self.db, "engine", "bulk run finished", j.id, **c)

    # ------------------------------------------------------------- the result as a table
    HEAD = ["Line", "Address asked", "Result", "Owner", "Owner kind", "Mailing address", "Parcel", "County", "State", "Owner score", "Owner status", "Phones (score, status)", "Emails (score, status)", "Assessed for tax", "County's market figure", "Marks", "Sources", "Retrieved", "Notes"]

    def rows(self, job_id: int):
        from .contacts import show
        from .engine import FLAGS
        with self.db() as s:
            for i in s.scalars(select(Item).where(Item.job_id == job_id).order_by(Item.row)):
                p = s.get(Property, i.property_id) if i.property_id else None
                asked = ", ".join(str(i.input.get(k)) for k in ("address", "city", "state", "zip") if i.input.get(k)) or str(i.input.get("apn", ""))
                if not p:
                    yield [i.row, asked, i.outcome or i.state] + [""] * 15 + [i.note]
                    continue
                sc = s.scalars(select(Score).where(Score.property_id == p.id).order_by(Score.value.desc())).all()
                own = next((x for x in sc if x.kind == "owner"), None)
                ls = lambda k: "; ".join(f"{show(x.subject)} ({x.value}, {x.band})" for x in sc if x.kind == k and x.band != "not_found")
                yield [i.row, asked, i.outcome or i.state, p.owner, p.owner_kind, p.mailing, p.apn, p.county, p.state, own.value if own else "", own.band.replace("_", " ") if own else "", ls("phone"), ls("email"), p.assessed, p.market, ", ".join(FLAGS[k] for k, v in p.flags.items() if v["on"]), "; ".join(p.summary.get("sources", [])), p.researched[:10], i.note]
