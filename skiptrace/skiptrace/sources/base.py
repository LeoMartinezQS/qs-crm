"""What every connector gives back, and the generic reader for open-data tables (Socrata, Carto, ArcGIS).

A connector never decides whose number something is. It hands over what a record says, the record itself and where it came from."""
from __future__ import annotations

import re
from dataclasses import dataclass, field
from datetime import date, timedelta

from ..net import Client, SourceError
from ..text import Addr, biz_core, make_addr, squash, upper
from .arcgis import day, num, q


@dataclass
class Found:
    """One record. what: parcel | transfer | entity | contact | tax"""
    what: str
    raw: dict
    ref: str = ""
    url: str = ""
    as_of: str = ""
    data: dict = field(default_factory=dict)


@dataclass
class Ask:
    """What is being looked for."""
    addr: Addr = field(default_factory=Addr)
    county: str = ""
    fips: str = ""
    apn: str = ""
    lat: float | None = None
    lon: float | None = None
    business: str = ""
    person: object = None                      # text.Name
    places: list = field(default_factory=list)
    counties: list = field(default_factory=list)   # counties besides the home's own where the owner may be on a list: the one the tax bill goes to


class Connector:
    kind = ""
    does: tuple = ()                           # parcel, transfers, entity, contacts, tax

    def __init__(self, spec: dict, http: Client):
        self.s, self.http = spec, http
        self.key = spec["key"]
        self.does = tuple(spec.get("does", self.does))

    def covers(self, a: Ask) -> bool:
        """Is it any use to ask this source about this home or owner? states/fips limit property sources, 'near' limits people and companies."""
        s = self.s
        if s.get("fips"):
            return a.fips in s["fips"]
        if s.get("states"):
            where = {a.addr.state} | {p.state for p in a.places}
            return bool(where & set(s["states"])) if s.get("near") else a.addr.state in s["states"]
        return True

    def parcel(self, a: Ask) -> tuple[list[Found], str]: return [], ""
    def transfers(self, a: Ask) -> list[Found]: return []
    def entity(self, a: Ask) -> list[Found]: return []
    def contacts(self, a: Ask) -> list[Found]: return []
    def tax(self, a: Ask) -> list[Found]: return []
    def by_phone(self, digits: str) -> list[Found]: return []

    def check(self) -> str:
        """Asks the source one small question. Returns '' when it answers the way this connector needs."""
        return ""


class Table(Connector):
    """Open-data tables described in data/sources.json.

    spec: type socrata|carto|arcgis, url, table (carto), and one part for each thing it does:
      entity:    {name, fields: {number, status, formed, type, ...}, people: [{first, middle, last | name | org, title, addr: [street, city, state, zip]}], addr, phone, email}
      contacts:  {by: business|person|address|lot, name | first+last, phone, email, addr | addrs, zips, site, as_of, title, role}
                 role: self (their own line) | company | agent | office. zips: the ZIP columns, so that only records from the owner's own towns come back
      transfers: {apn, date, price, deed, kind, seller, buyer} or {steps} for deeds kept in several tables
      tax:       {apn, owed, years, note}"""

    # ---------------------------------------------------------- asking
    def rows(self, where: str, *, table: str = "", limit: int = 50, order: str = "") -> list[dict]:
        if self.s["type"] == "carto":
            sql = f"SELECT * FROM {table or self.s['table']} WHERE {where}" + (f" ORDER BY {order}" if order else "") + f" LIMIT {limit}"
            return self.http.json(self.s["url"], {"q": sql}).get("rows", [])
        if self.s["type"] == "arcgis":
            p = {"where": where, "outFields": "*", "returnGeometry": "false", "resultRecordCount": limit, "f": "json", **({"orderByFields": order} if order else {})}
            return [f["attributes"] for f in self.http.json(self.s["url"] + "/query", p).get("features") or []]
        url = self.s["url"] if not table else re.sub(r"/resource/[^/]+$", f"/resource/{table}.json", self.s["url"])
        p = {"$where": where, "$limit": limit}
        if order:
            p["$order"] = order
        r = self.http.json(url, p)
        return r if isinstance(r, list) else []

    def link(self, where: str) -> str:
        from urllib.parse import quote
        if self.s["type"] == "arcgis":
            return self.s["url"] + "/query?outFields=*&returnGeometry=false&f=html&where=" + quote(where)
        return self.s["url"] + ("?q=" if self.s["type"] == "carto" else "?$where=") + quote(where)

    @staticmethod
    def g(row: dict, cols) -> str:
        cols = [cols] if isinstance(cols, str) else cols or []
        return squash(" ".join(squash(row.get(c)) for c in cols if squash(row.get(c)) and squash(row.get(c)).upper() not in ("NULL", "NONE", "N/A")))

    def addr(self, row: dict, m) -> Addr | None:
        """m = [street, city, state, ZIP]; one column that holds 'CITY ST ZIP' is given as city only."""
        if not m:
            return None
        street, city, state, z = (list(m) + ["", "", "", ""])[:4]
        c, st, zp = self.g(row, city), self.g(row, state), self.g(row, z)
        if c and not st:
            x = re.match(r"^(.*?)[,\s]+([A-Za-z]{2})[.,\s]+(\d{5})(?:-?\d{4})?$", c)
            if x:
                c, st, zp = x.groups()
        a = make_addr(self.g(row, street), c, st or self.s.get("home_state", ""), zp)
        return a if a.street else None

    # ---------------------------------------------------------- companies
    def _name_where(self, col: str, name: str) -> str:
        """The first words of the name, so 'OAK TREE HOMES, LLC' is found under any way of writing LLC. What fits is decided later."""
        w = biz_core(name).split()
        if not w:
            return ""
        return f"upper({col}) like '{q(w[0])}%'" + "".join(f" AND upper({col}) like '%{q(x)}%'" for x in w[1:6])

    def entity(self, a: Ask) -> list[Found]:
        m = self.s.get("entity")
        where = m and a.business and self._name_where(m["name"], a.business)
        if not where:
            return []
        out = {}
        for r in self.rows(where, limit=m.get("limit", 60)):
            num_ = self.g(r, m["fields"].get("number", ""))
            f = out.get(num_ or id(r))
            if not f:
                d = {"name": self.g(r, m["name"]), **{k: (day(self.g(r, c)) or self.g(r, c)) if k == "formed" else self.g(r, c) for k, c in m["fields"].items()},
                     "people": [], "address": self.addr(r, m.get("addr")), "phone": self.g(r, m.get("phone")), "email": self.g(r, m.get("email")), "state": self.s.get("home_state", "")}
                f = out[num_ or id(r)] = Found("entity", {"rows": []}, num_, self.link(where), day(self.g(r, m.get("as_of"))), d)
            f.raw["rows"].append(r)
            for p in m.get("people", []):
                if p.get("only") and not re.search(p["only"][1], self.g(r, p["only"][0]), re.I):
                    continue
                n = {"name": self.g(r, p.get("name")) or squash(" ".join(self.g(r, p.get(k)) for k in ("first", "middle", "last", "suffix"))), "org": self.g(r, p.get("org")), "title": p.get("title") or self.g(r, p.get("title_col")), "address": self.addr(r, p.get("addr"))}
                if (n["name"] or n["org"]) and n not in f.data["people"]:
                    f.data["people"].append(n)
        for f in out.values():                          # people kept in a second table
            for p in m.get("more", []):
                k = self.g(f.raw["rows"][0], p["key"])
                if k and _alike(f.data["name"], a.business):
                    more = self.rows(f"{p['on']} = '{q(k)}'", table=p["table"], limit=20)
                    f.raw.setdefault("more", []).extend(more)
                    for r in more:
                        n = {"name": self.g(r, p.get("name")), "org": self.g(r, p.get("org")), "title": self.g(r, p.get("title_col")) or p.get("title", ""), "address": self.addr(r, p.get("addr")), "phone": self.g(r, p.get("phone")), "email": self.g(r, p.get("email"))}
                        if (n["name"] or n["org"]) and n not in f.data["people"]:
                            f.data["people"].append(n)
        return list(out.values())

    # ---------------------------------------------------------- phones and emails
    def contacts(self, a: Ask) -> list[Found]:
        out = []
        for m in self.s.get("contacts", []):
            where = ""
            if m["by"] == "business" and a.business:
                where = self._name_where(m["name"], a.business)
            elif m["by"] == "person" and a.person and a.person.first and a.person.last:
                where = f"upper({m['last']}) = '{q(a.person.last)}' AND upper({m['first']}) like '{q(a.person.first[:3])}%'" if m.get("last") else \
                    f"upper({m['name']}) like '%{q(a.person.last)}%' AND upper({m['name']}) like '%{q(a.person.first[:3])}%'"
                near = self._near(m, a)
                if where and near is not None:
                    where = near and f"{where} AND {near}"
            elif m["by"] == "address" and a.addr.number and a.addr.name and self.s.get("states", [a.addr.state])[0] == a.addr.state:
                w = max(a.addr.name.split(), key=len)
                where = f"{m['num']} = '{q(a.addr.number)}' AND upper({m['street']}) like '%{q(re.sub(r'(ST|ND|RD|TH)$', '', w) if w[0].isdigit() else w)}%'" if m.get("num") else f"upper({m['site']}) like '{q(a.addr.number)} %{q(w)}%'"
            elif m["by"] == "lot" and re.fullmatch(r"[1-5]\d{9}", self._apn(a.apn)):           # New York City writes the lot as borough, block and lot
                bbl = self._apn(a.apn)
                pad = lambda n, *w: ", ".join(f"'{str(int(n)).zfill(k)}'" for k in (0, *w))
                where = f"{m['lot'][0]} = '{('MANHATTAN', 'BRONX', 'BROOKLYN', 'QUEENS', 'STATEN ISLAND')[int(bbl[0]) - 1]}' AND {m['lot'][1]} in ({pad(bbl[1:6], 5)}) AND {m['lot'][2]} in ({pad(bbl[6:], 4, 5)})"
            if not where:
                continue
            if m.get("where"):
                where += f" AND ({m['where']})"
            out += [f for f in (self._contact(r, m, where, a) for r in self.rows(where, limit=m.get("limit", 40), order=m.get("order", ""))) if f]
        return out

    @staticmethod
    def _near(m: dict, a: Ask) -> str | None:
        """Only people in the owner's own towns: where the home is and where the tax bill goes. None: this table has no ZIP to ask by. '': no ZIP is known, so it is not asked."""
        if not m.get("zips"):
            return None
        zips = sorted({p.zip for p in [a.addr, *a.places] if p.zip})[:4]
        return "(" + " OR ".join(f"{c} like '%{z}%'" for c in m["zips"] for z in zips) + ")" if zips else ""

    def _contact(self, r: dict, m: dict, where: str, a: Ask) -> Found | None:
        name = self.g(r, m.get("org")) or self.g(r, m.get("name")) or squash(" ".join(self.g(r, m.get(k)) for k in ("first", "middle", "last")))
        person = squash(" ".join(self.g(r, m.get(k)) for k in ("first", "middle", "last"))) if m.get("last") else self.g(r, m.get("person"))
        homes = [x for x in (self.addr(r, y) for y in m.get("addrs") or [m.get("addr")]) if x]
        d = {"named": person or name, "org": self.g(r, m.get("org")) or (name if m["by"] == "business" else ""), "address": homes[0] if homes else None, "more": homes[1:], "title": self.g(r, m.get("title_col")) or m.get("title", ""),
             "phone": self.g(r, m.get("phone")), "email": self.g(r, m.get("email")), "line_type": "", "order": m.get("name_order", ""), "role": m.get("role", "self")}
        if m.get("site") or m.get("num"):
            d["site"] = make_addr(self.g(r, m.get("site")) or squash(self.g(r, m.get("num")) + " " + self.g(r, m.get("street"))), a.addr.city, a.addr.state, self.g(r, m.get("site_zip")))
        elif m["by"] == "lot":                                             # found by its lot number: the record is about this very building
            d["site"] = a.addr
        return Found("contact", r, self.g(r, m.get("ref")), self.link(where), day(self.g(r, m.get("as_of"))), d) if d["phone"] or d["email"] else None

    def by_phone(self, digits: str) -> list[Found]:
        """Who else this source ties to a number: the check that catches a phone that moved on to somebody else."""
        m = next((x for x in self.s.get("contacts", []) if x.get("phone")), None)
        if not m or len(digits) != 10:
            return []
        a, b, c = digits[:3], digits[3:6], digits[6:]
        where = f"{m['phone']} in ('{digits}','{a}-{b}-{c}','({a}) {b}-{c}','({a}){b}-{c}','{a}.{b}.{c}','1{digits}','+1{digits}')"
        if m.get("number"):                                          # the source keeps it as a number, not as text
            where = f"{m['phone']} = {digits}"
        return [f for f in (self._contact(r, m, where, Ask()) for r in self.rows(where, limit=15)) if f]

    # ---------------------------------------------------------- deeds and taxes
    def _apn(self, apn: str) -> str:
        return re.sub(r"[^A-Za-z0-9]", "", apn) if self.s.get("bare_apn", True) else apn

    def transfers(self, a: Ask) -> list[Found]:
        m = self.s.get("transfers")
        if not m or not a.apn:
            return []
        if m.get("steps") == "acris":
            return self._acris(a, m)
        where = f"{m['apn']} = '{q(self._apn(a.apn))}'" + (f" AND ({m['where']})" if m.get("where") else "")
        return [Found("transfer", r, self.g(r, m.get("deed")), self.link(where), "", {"date": day(self.g(r, m["date"])), "price": num(self.g(r, m.get("price"))), "deed": self.g(r, m.get("deed")), "kind": self.g(r, m.get("kind")), "seller": self.g(r, m.get("seller")), "buyer": self.g(r, m.get("buyer"))})
                for r in self.rows(where, limit=60, order=m["date"] + " DESC") if day(self.g(r, m["date"]))]

    def _acris(self, a: Ask, m) -> list[Found]:
        """New York City keeps the lot, the paper and the people on it in three tables."""
        bbl = self._apn(a.apn)
        if not re.fullmatch(r"\d{10}", bbl):
            return []
        ids = [r["document_id"] for r in self.rows(f"borough = {bbl[0]} AND block = {int(bbl[1:6])} AND lot = {int(bbl[6:])}", table=m["legals"], limit=300)]
        if not ids:
            return []
        inn = lambda x: "document_id in (" + ",".join(f"'{q(i)}'" for i in x) + ")"
        out = []
        for i in range(0, len(ids), 60):
            deeds = self.rows(inn(ids[i:i + 60]) + " AND doc_type in ('DEED','DEEDO','DEED, LE','DEEDP','EXED','ADED','REFD','CTOR','CORRD','DEED, RC','DEED, TS')", table=m["master"], limit=200)
            if not deeds:
                continue
            by = {}
            for p in self.rows(inn([d["document_id"] for d in deeds]), table=m["parties"], limit=800):
                by.setdefault(p["document_id"], []).append(p)
            for d in deeds:
                side = lambda t: "; ".join(dict.fromkeys(squash(p.get("name")) for p in by.get(d["document_id"], []) if str(p.get("party_type")) == t))
                out.append(Found("transfer", {"paper": d, "people": by.get(d["document_id"], [])}, d["document_id"], f"https://a836-acris.nyc.gov/DS/DocumentSearch/DocumentDetail?doc_id={d['document_id']}", day(d.get("recorded_datetime")),
                                 {"date": day(d.get("document_date")) or day(d.get("recorded_datetime")), "price": num(d.get("document_amt")), "deed": d["document_id"], "kind": d.get("doc_type", ""), "seller": side("1"), "buyer": side("2")}))
        return [f for f in out if f.data["date"]]

    def tax(self, a: Ask) -> list[Found]:
        m = self.s.get("tax")
        if not m or not a.apn:
            return []
        where = f"{m['apn']} = '{q(self._apn(a.apn))}'" + (f" AND ({m['where'].replace('{SINCE}', (date.today() - timedelta(days=730)).isoformat())})" if m.get("where") else "")
        return [Found("tax", r, a.apn, self.link(where), day(self.g(r, m.get("as_of"))), {"owed": num(self.g(r, m.get("owed"))), "years": self.g(r, m.get("years")), "note": m.get("note", "")}) for r in self.rows(where, limit=20)]

    def check(self) -> str:
        cols = set()
        for part in ("entity", "contacts", "transfers", "tax"):
            _names(self.s.get(part), cols)
        try:
            if self.s["type"] == "carto":
                rows = self.http.json(self.s["url"], {"q": f"SELECT * FROM {self.s['table']} LIMIT 1"}).get("rows", [])
                have = set(rows[0]) if rows else set()
            elif self.s["type"] == "arcgis":
                have = {c["name"] for c in self.http.json(self.s["url"], {"f": "json"}).get("fields") or []}
            else:
                m = re.match(r"(https://[^/]+)/resource/([\w-]+)\.json", self.s["url"])
                have = {c["fieldName"] for c in self.http.json(f"{m.group(1)}/api/views/{m.group(2)}.json").get("columns", [])}
        except SourceError as e:
            return str(e)
        gone = sorted(c for c in cols if c not in have)
        return f"columns are missing: {', '.join(gone[:8])}" if gone else ""


_COLKEYS = {"name", "first", "middle", "last", "suffix", "org", "person", "phone", "email", "site", "num", "street", "site_zip", "as_of", "title_col", "apn", "date", "price", "deed", "kind", "seller", "buyer", "owed", "years", "ref", "key"}


def _names(m, out: set):
    if isinstance(m, list):
        for x in m:
            _names(x, out)
    elif isinstance(m, dict):
        if m.get("steps"):
            return
        for k, v in m.items():
            if k == "more":
                for x in v:
                    out.add(x["key"])
            elif k == "fields":
                out.update(v.values())
            elif k in ("addr", "addrs"):
                for x in v if k == "addr" else [y for z in v for y in z]:
                    out.update([x] if isinstance(x, str) and x else x or [])
            elif k in ("zips", "lot"):
                out.update(v)
            elif k == "people":
                _names(v, out)
            elif k in _COLKEYS and v:
                out.update([v] if isinstance(v, str) else v)


def _alike(a: str, b: str) -> bool:
    return biz_core(a).replace(" ", "") == biz_core(b).replace(" ", "")
