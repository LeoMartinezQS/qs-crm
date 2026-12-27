"""Which sources there are, what may be done with them, how they are doing, and which counties they cover."""
from __future__ import annotations

import json
import threading
import time
import urllib.parse
from functools import cache

from sqlalchemy import func, select

from .config import data_file
from .db import County, Source, now
from .net import Client, SourceError
from .sources import others
from .sources.base import Table

CRM = {"key": "crm", "cls": "FileList", "does": [], "name": "QuickSell CRM", "kind": "crm", "url": "", "origin": "CRM", "reliability": 60, "license": "open", "license_text": "your own records", "cost": "free"}
LISTS = ("NcVoters", "StateLists", "CountyLists", "RentalRegister", "FileList")      # fetched whole or loaded by the team, and kept in the database
OWN_HOSTS = {"geocoding.geo.census.gov"}        # the Census address service, free and without a key, is part of the engine and not a source of its own
# Lists that hold a whole state, asked when the county's own list is missing, silent or does not know the home
WHOLE = {"NC": ("p-9154437749", "p-9e1393f460"), "FL": ("p-05dd5a596d",), "NY": ("p-f37052d259",), "MA": ("p-8fa39b1bd3",), "WI": ("p-f21909f32d",), "WV": ("p-924a542c6b",), "VT": ("p-3ec2469b2a",), "CT": ("p-4e684f51c6",), "MS": ("p-84598f78fe",),
         "CO": ("p-4b0c5305de",), "TX": ("p-40a0d9681b",)}
STATUS = {"tested": "Available and tested", "not_tested": "Available, not tested", "partial": "Partially available", "manual": "Manual lookup required", "down": "Temporarily unavailable", "none": "Not available"}
RANK = {k: i for i, k in enumerate(("tested", "partial", "not_tested", "down", "manual", "none"))}
FAILS = 5                                      # this many failures in a row and the source rests for a while, then it is asked again
REST, REST_BLOCKED = 600, 86400                # seconds. A source that refused us is left alone for a day


def cost(d: dict) -> str:
    """free | paid | unknown. Free means: no price, no card, no account that has to be bought, and no trial that ends."""
    if d.get("cls") == "FileList":                       # a list the team loaded itself, or the CRM
        return "free"
    return d.get("cost") if d.get("cost") in ("free", "paid") else "unknown"


def _host(url: str) -> str:
    return urllib.parse.urlparse(url or "").netloc.lower()


@cache
def zip_counties() -> dict[str, list[str]]:
    """{ZIP: the FIPS codes of its counties, the one with most of its land first}, made from the tables of the Census by tools/zips.py."""
    return {r[0]: r[4].split(",") for r in map(str.split, data_file("zips.txt").read_text(encoding="utf-8").splitlines())}


class Registry:
    def __init__(self, db, http: Client, contact: str = "", lists=None, home=None):
        """lists: a database of its own for the long lists. While one of them goes in, nobody else can write there, and a home that is looked up meanwhile must not wait for it. home: the folder for what is kept as files."""
        self.db, self.http, self.contact, self.lists, self.home = db, http, contact, lists or db, home
        self._made: dict[str, object] = {}
        self._lock = threading.Lock()
        self._rest: dict[str, float] = {}
        self._hosts: set | None = None
        self.loading = ""                      # the long list that is being fetched
        http.gate = self.gate

    # ------------------------------------------------------------- the lock on the money
    def gate(self, host: str, start: str = "") -> str:
        """Why a host may not be asked: no free source that is switched on lives there. start is the host that was asked first and now sends us on:
        that is fine within its own site, so a county can move a page, and nowhere else."""
        if self._hosts is None:
            with self.db() as s:
                self._hosts = OWN_HOSTS | {h for x in s.scalars(select(Source).where(Source.enabled == 1)) if cost(x.config) == "free" for h in [_host(x.url), *x.config.get("hosts", [])] if h}
        near = lambda h: ".".join(h.split(":")[0].split(".")[-2:])
        if host in self._hosts or start in self._hosts and near(host) == near(start):
            return ""
        return f"{host} is not on the list of free sources, so it is never asked"

    def changed(self):
        """A source was added, or switched on or off."""
        self._hosts = None

    def rests(self, key: str) -> float:
        """When a source that kept failing may be asked again. 0: now."""
        at = self._rest.get(key, 0)
        return at if at > time.time() else 0

    # ------------------------------------------------------------- setting up
    def seed(self, sources: list | None = None, layers: list | None = None, counties: list | None = None):
        """Reads the packaged lists. What the user changed (on or off, health) is kept."""
        load = lambda f: json.loads(data_file(f).read_text(encoding="utf-8")) if data_file(f).exists() else []
        sources, layers, counties = load("sources.json") if sources is None else sources, load("layers.json") if layers is None else layers, load("counties.json") if counties is None else counties
        with self.db() as s:
            have = {x.key: x for x in s.scalars(select(Source))}
            for d in [CRM] + sources + layers:
                x = have.get(d["key"])
                if not x:
                    x = have[d["key"]] = Source(key=d["key"])
                    x.enabled = 0 if d.get("license") == "restricted" else 1
                    s.add(x)
                if "gone" in (x.config or {}):                                                   # it is back, on or off as it was
                    x.enabled = x.config["gone"]
                if d.get("license") == "restricted" or cost(d) != "free":                    # paid, or nobody knows: off, and it can't be switched on
                    x.enabled = 0
                x.name, x.kind, x.url, x.origin = d["name"][:300], d.get("kind", "parcel"), d["url"], d.get("origin", "")
                x.reliability, x.license, x.license_text, x.attribution, x.config = d.get("reliability", 90), d.get("license", "unknown"), d.get("license_text", d.get("terms", "")), d.get("attribution", d["name"])[:300], d
            for k in set(have) - {d["key"] for d in layers}:                                    # a county list this version no longer has, because its terms forbid our use, or a newer one took its place. Its records stay
                if have[k].kind == "parcel" and "gone" not in (have[k].config or {}):
                    have[k].enabled, have[k].config = 0, {**(have[k].config or {}), "gone": have[k].enabled}
            seen = {x.fips: x for x in s.scalars(select(County))}
            for c in counties:
                x = seen.get(c["fips"])
                if not x:
                    x = seen[c["fips"]] = County(fips=c["fips"])
                    s.add(x)
                    x.health, x.last_ok = "", c.get("checked", "") if c["status"] in ("tested", "partial") else ""
                for k in ("state", "name", "assessor_url", "recorder_url", "gis", "parcels", "owner", "mailing", "api", "bulk", "share", "restrictions", "license", "sources", "note"):
                    if k in c:
                        setattr(x, k, c[k])
                x.status, x.last_checked = c["status"], c.get("checked", "")
            s.commit()
        self._made.clear()
        self.changed()

    def make(self, spec: dict):
        cls = spec.get("cls", "Parcels")
        if cls == "Table":
            c = Table(spec, self.http)
        elif cls in LISTS:
            c = getattr(others, cls)(spec, self.http, self.lists if spec.get("long") else self.db)
        elif cls == "Parcels":
            c = others.Parcels(spec, self.http, self.db)
        elif cls == "OpenMap":
            from .sources.openmap import OpenMap                       # it brings DuckDB along, which is large
            c = OpenMap(spec, self.http, self.home)
        else:
            c = getattr(others, cls)({**spec, "contact": self.contact}, self.http)
        return c

    def get(self, key: str):
        with self._lock:
            if key not in self._made:
                with self.db() as s:
                    x = s.scalar(select(Source).where(Source.key == key))
                if not x:
                    return None
                c = self._made[key] = self.make(x.config)
                c.id, c.name, c.origin, c.reliability, c.license = x.id, x.name, x.origin or x.name, x.reliability, x.license
            return self._made[key]

    def usable(self, *does: str) -> list:
        """Every connector that is switched on, not resting, and does one of these things."""
        with self.db() as s:
            keys = [x.key for x in s.scalars(select(Source).where(Source.enabled == 1, Source.kind != "parcel")) if x.config.get("cls") and not self.rests(x.key)]
        return [c for c in map(self.get, keys) if set(c.does) & set(does) and not (c.s.get("needs") == "contact" and not self.contact)]

    def fetch_long(self):
        """The lists that take minutes, one after the other, the quickest first, while nobody waits for them. Costs nothing when they are there and not too old."""
        for c in sorted((c for c in self.usable("contacts") if c.s.get("long")), key=lambda c: c.s["long"]):
            self.loading = c.name
            try:
                c.fetch()
                self.heard(c.key)
            except SourceError as e:
                self.heard(c.key, str(e), e.kind == "blocked")
            finally:
                self.loading = ""

    def parcels(self, fips: str, state: str) -> tuple[list, dict | None]:
        """Parcel sources for a county, best first, resting ones too (see rests), and its row in the coverage list. With no county known: the statewide layers."""
        with self.db() as s:
            c = s.get(County, fips) if fips else None
            if c:
                keys = list(c.sources or [])
            else:
                keys = [x.key for x in s.scalars(select(Source).where(Source.kind == "parcel", Source.enabled == 1)) if x.config.get("statewide") and x.config.get("state") == state]
            on = {x.key for x in s.scalars(select(Source).where(Source.key.in_(keys), Source.enabled == 1))} if keys else set()
        return [x for x in (self.get(k) for k in keys if k in on) if x], ({"fips": c.fips, "name": c.name, "state": c.state, "status": c.status, "assessor_url": c.assessor_url} if c else None)

    def whole(self, state: str, but: set) -> list:
        """The list that holds the whole state, where one is published."""
        with self.db() as s:
            on = {x.key for x in s.scalars(select(Source).where(Source.key.in_(WHOLE.get(state, ())), Source.enabled == 1))}
        return [x for x in (self.get(k) for k in WHOLE.get(state, ()) if k in on and k not in but) if x]

    def around(self, z: str, state: str) -> list[str]:
        """The counties that a ZIP code lies in, the one with most of its land first."""
        all_ = zip_counties().get(z, [])
        with self.db() as s:
            ours = {c.fips for c in s.scalars(select(County).where(County.fips.in_(all_))) if c.state == (state or c.state)}
        return [f for f in all_ if f in ours]

    def county(self, name: str, state: str) -> str:
        """FIPS code from a county name."""
        import re
        k = lambda n: re.sub(r"[^a-z]", "", re.sub(r"\b(county|parish|borough|census area|municipality|municipio)\b", "", n.lower()).replace("saint", "st"))
        if not name or not state:
            return ""
        with self.db() as s:
            hit = [c.fips for c in s.scalars(select(County).where(County.state == state)) if k(c.name) == k(name)]
        if len(hit) > 1:                         # Baltimore city and Baltimore County
            with self.db() as s:
                full = [c.fips for c in s.scalars(select(County).where(County.fips.in_(hit))) if ("city" in c.name.lower()) == ("city" in name.lower())]
            hit = full or hit
        return hit[0] if len(hit) == 1 else ""

    # ------------------------------------------------------------- health
    def heard(self, key: str, error: str = "", blocked=False):
        with self.db() as s:
            x = s.scalar(select(Source).where(Source.key == key))
            if not x:
                return
            if error:
                x.fails, x.last_error, x.health = x.fails + 1, error[:300], "blocked" if blocked else "failing"
            elif x.health == "ok" and x.last_ok[:13] == now()[:13]:
                return
            else:
                x.fails, x.health, x.last_ok, x.last_error = 0, "ok", now(), ""
            if x.fails >= FAILS:
                self._rest[key] = time.time() + (REST_BLOCKED if blocked else REST)
            elif not x.fails:
                self._rest.pop(key, None)
            if x.fails in (0, FAILS):                       # a county whose only source stopped answering is shown that way, and comes back with it
                rows = [c for c in s.scalars(select(County).where(County.state == x.config.get("state", ""))) if x.key in (c.sources or [])]
                for c in rows:
                    if x.fails and c.status in ("tested", "partial") and c.sources[0] == x.key and len(c.sources) == 1:
                        c.health, c.status = c.status, "down"
                    elif not x.fails:
                        c.last_ok = now()
                        if c.status == "down":
                            c.status, c.health = c.health or "partial", ""
            s.commit()

    def check(self, key: str) -> dict:
        c = self.get(key)
        if not c:
            return {"ok": False, "error": "unknown source"}
        try:
            e = c.check()
        except SourceError as x:
            e = str(x)
        self.heard(key, e)
        if not e and c.s.get("edited"):
            with self.db() as s:
                x = s.scalar(select(Source).where(Source.key == key))
                x.config = {**x.config, "edited": c.s["edited"]}
                s.commit()
        return {"ok": not e, "error": e, "at": now()}

    def summary(self) -> dict:
        with self.db() as s:
            by = {}
            for st, status, n in s.execute(select(County.state, County.status, func.count()).group_by(County.state, County.status)):
                by.setdefault(st, {k: 0 for k in STATUS})[status] = n
        total = {k: sum(v[k] for v in by.values()) for k in STATUS}
        return {"states": by, "total": total, "counties": sum(total.values()), "words": STATUS}
