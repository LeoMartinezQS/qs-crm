"""What every connector gives back, and the generic reader for open-data tables (Socrata, Carto, CKAN, ArcGIS).

A connector never decides whose number something is. It hands over what a record says, the record itself and where it came from."""
from __future__ import annotations

import re
from dataclasses import dataclass, field
from datetime import date, timedelta

from ..net import Client, SourceError
from ..text import Addr, biz_core, make_addr, owner_kind, parse_line, squash, upper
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
    counties: list = field(default_factory=list)   # [(state, county)] besides the home's own where the owner may be on a list: the one the tax bill goes to

    def counties_in(self, state: str) -> list[str]:
        """The counties of this state where the owner may be on a list, the home's own first."""
        return list(dict.fromkeys(re.sub(r" (COUNTY|CO)$", "", upper(c)).title() for st, c in [(self.addr.state, self.county), *self.counties] if st == state and c))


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

    spec: type socrata|carto|ckan|arcgis, url, table (carto and ckan), and one part for each thing it does:
      entity:    {name, fields: {number, status, formed, type, ...}, people: [{first, middle, last | name | org, title, addr: [street, city, state, zip]}], addr, phone, email}
      contacts:  {by: business|person|address|lot, name | first+last, org, phone, email, addr | addrs, zips, site, as_of, since, title, role, cut, says_owner}
                 role: self (their own line) | company | agent | office. zips: the ZIP columns, so that only records from the owner's own towns come back
                 cut: what does not belong to a name. since: a date that says how long the record exists, not how old the number is
                 says_owner: the record is a register that names the owner of the home itself, a rental licence for example
                 name, person and phone can be lists: several people on one record, or several numbers
                 gone: [column, value] that marks a record as closed
      an address is [street, city, state, ZIP]. '=Fort Pierce' stands for the words themselves, ['@column'] for one column with the whole address
      transfers: {apn, date, price, deed, kind, seller, buyer} or {steps} for deeds kept in several tables
      tax:       {apn, owed, years, note}"""

    # ---------------------------------------------------------- asking
    def col(self, c: str) -> str:
        """A column the way the source wants it written: CKAN reads capitals only between quotes."""
        return f'"{c}"' if self.s["type"] == "ckan" else c

    def rows(self, where: str, *, table: str = "", limit: int = 50, order: str = "") -> list[dict]:
        if self.s["type"] in ("carto", "ckan"):
            sql = f"SELECT * FROM {self.col(table or self.s['table'])} WHERE {where}" + (f" ORDER BY {order}" if order else "") + f" LIMIT {limit}"
            if self.s["type"] == "ckan":
                return (self.http.json(self.s["url"], {"sql": sql}).get("result") or {}).get("records") or []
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
        if self.s["type"] == "ckan":
            return self.s["url"] + "?sql=" + quote(f"SELECT * FROM {self.col(self.s['table'])} WHERE {where} LIMIT 50")
        return self.s["url"] + ("?q=" if self.s["type"] == "carto" else "?$where=") + quote(where)

    @staticmethod
    def g(row: dict, cols) -> str:
        cols = [cols] if isinstance(cols, str) else cols or []
        vals = (c[1:] if c.startswith("=") else squash(row.get(c)) for c in cols)
        return squash(" ".join(v for v in vals if v and v.upper() not in ("NULL", "NONE", "N/A")))

    def addr(self, row: dict, m) -> Addr | None:
        """m = [street, city, state, ZIP]; one column that holds 'CITY ST ZIP' is given as city only."""
        if not m:
            return None
        if str(m[0]).startswith("@"):
            a = parse_line(str(row.get(m[0][1:]) or ""))                      # as it stands: the town can be in a line of its own
            return Addr(**{**a.__dict__, "state": a.state or self.s.get("home_state", "")}) if a.street else None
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
        c = f"upper({self.col(col)})"
        return f"{c} like '{q(w[0])}%'" + "".join(f" AND {c} like '%{q(x)}%'" for x in w[1:6])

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
            where = {"business": self._by_business, "person": self._by_person, "address": self._by_address, "lot": self._by_lot}[m["by"]](m, a)
            if where:
                where += f" AND ({m['where']})" if m.get("where") else ""
                for r in self.rows(where, limit=m.get("limit", 40), order=m.get("order", "")):
                    out += self._contact(r, m, where, a)
        return out

    def _by_business(self, m: dict, a: Ask) -> str:
        return self._name_where(m["name"], a.business) if a.business else ""

    def _by_person(self, m: dict, a: Ask) -> str:
        n = a.person
        if not n or not n.first or not n.last:
            return ""
        if m.get("last"):
            who = f"upper({self.col(m['last'])}) in ({', '.join(chr(39) + q(x) + chr(39) for x in _spelled(n.last))}) AND upper({self.col(m['first'])}) like '{q(n.first[:3])}%'"
        else:
            last = re.sub(r"[ -]", "%", n.last if len(_spelled(n.last)) == 1 or " " in n.last else n.last[0] + "%" + n.last[1:])
            who = " OR ".join(f"upper({c}) like '%{q(last)}%' AND upper({c}) like '%{q(n.first[:3])}%'" for c in map(self.col, _list(m["name"])))
            who = f"({who})" if len(_list(m["name"])) > 1 else who
        near = self._near(m, a)
        return who if near is None else f"{who} AND {near}" if near else ""

    def _by_address(self, m: dict, a: Ask) -> str:
        if not a.addr.number or not a.addr.name or self.s.get("states", [a.addr.state])[0] != a.addr.state:
            return ""
        w, doors = max(a.addr.name.split(), key=len), [q(n) for n in a.addr.numbers]
        if m.get("num"):
            return f"{self.col(m['num'])} in ({', '.join(f"'{n}'" for n in doors)}) AND upper({self.col(m['street'])}) like '%{q(re.sub(r'(ST|ND|RD|TH)$', '', w) if w[0].isdigit() else w)}%'"
        at = "(" + " OR ".join(f"upper({self.col(m['site'].lstrip('@'))}) like '{n} %{q(w)}%'" for n in doors) + ")"
        near = self._near(m, a)
        return at if near is None else f"{at} AND {near}" if near else ""

    def _by_lot(self, m: dict, a: Ask) -> str:
        """New York City writes the lot as borough, block and lot."""
        bbl = self._apn(a.apn)
        if not re.fullmatch(r"[1-5]\d{9}", bbl):
            return ""
        pad = lambda n, *w: ", ".join(f"'{str(int(n)).zfill(k)}'" for k in (0, *w))
        return f"{m['lot'][0]} = '{('MANHATTAN', 'BRONX', 'BROOKLYN', 'QUEENS', 'STATEN ISLAND')[int(bbl[0]) - 1]}' AND {m['lot'][1]} in ({pad(bbl[1:6], 5)}) AND {m['lot'][2]} in ({pad(bbl[6:], 4, 5)})"

    def _near(self, m: dict, a: Ask) -> str | None:
        """Only people in the owner's own towns: where the home is and where the tax bill goes. None: this table has no ZIP to ask by. '': no ZIP is known, so it is not asked."""
        if not m.get("zips"):
            return None
        zips = sorted({p.zip for p in [a.addr, *a.places] if p.zip})[:4]
        if m.get("zip_number"):                                        # kept as a number: 2138 for 02138
            return "(" + " OR ".join(f"{self.col(c)} in ({', '.join(str(int(z)) for z in zips)})" for c in m["zips"]) + ")" if zips else ""
        return "(" + " OR ".join(f"{self.col(c)} like '%{z}%'" for c in m["zips"] for z in zips) + ")" if zips else ""

    def _named(self, r: dict, m: dict, cols) -> str:
        """The person or people on the record. With several columns only the ones that hold a person count: the other can be the company."""
        cut = lambda x: squash(re.sub(m["cut"], "", x)) if m.get("cut") else x
        vals = [cut(self.g(r, c)) for c in _list(cols)]
        if len(vals) > 1:
            vals = [v for v in vals if v and owner_kind(v) == "person"]
        return " & ".join(dict.fromkeys(v for v in vals if v))

    def _contact(self, r: dict, m: dict, where: str, a: Ask) -> list[Found]:
        """One finding for every number on the record."""
        parts = squash(" ".join(self.g(r, m.get(k)) for k in ("first", "middle", "last")))
        org = self.g(r, m.get("org"))
        person = parts if m.get("last") else self._named(r, m, m.get("person") or (m.get("name") if len(_list(m.get("name"))) > 1 else None))
        name = person or org or self._named(r, m, m.get("name")) or parts
        homes = [x for x in (self.addr(r, y) for y in m.get("addrs") or [m.get("addr")]) if x]
        d = {"named": name, "org": org or (self.g(r, m["name"]) if m["by"] == "business" else ""), "address": homes[0] if homes else None, "more": homes[1:], "title": self.g(r, m.get("title_col")) or m.get("title", ""),
             "line_type": "", "order": m.get("name_order", ""), "role": m.get("role", "self"), "says_owner": bool(m.get("says_owner"))}
        if day(self.g(r, m.get("since"))):
            d["title"] += f", on file since {day(self.g(r, m['since']))[:4]}"
        if m.get("gone") and self.g(r, m["gone"][0]) == m["gone"][1]:
            d["title"] += ", not active any more"
        site = m.get("site", "")
        if site.startswith("@"):
            x = parse_line(self.g(r, site[1:]))
            d["site"] = Addr(**{**x.__dict__, "city": x.city or a.addr.city, "state": x.state or a.addr.state})
        elif site or m.get("num"):
            d["site"] = make_addr(self.g(r, site) or squash(self.g(r, m.get("num")) + " " + self.g(r, m.get("street"))), a.addr.city, a.addr.state, self.g(r, m.get("site_zip")))
        elif m["by"] == "lot":                                             # found by its lot number: the record is about this very building
            d["site"] = a.addr
        out, mail = [], self.g(r, m.get("email"))
        cells = {self.g(r, c) for c in _list(m.get("phone")) if re.search("cell|mobile", c, re.I)}         # the owner wrote it down as a mobile
        for i, c in enumerate(_list(m.get("phone")) or [None]):
            ph = self.g(r, c)
            if ph and not any(ph == f.data["phone"] for f in out) or mail and not i:
                out.append(Found("contact", r, self.g(r, m.get("ref")), self.link(where), day(self.g(r, m.get("as_of"))), {**d, "phone": ph, "email": "" if i else mail, "line_type": "mobile" if ph and ph in cells else ""}))
        return out

    def by_phone(self, digits: str) -> list[Found]:
        """Who else this source ties to a number: the check that catches a phone that moved on to somebody else."""
        m = next((x for x in self.s.get("contacts", []) if x.get("phone")), None)
        if not m or len(digits) != 10:
            return []
        a, b, c = digits[:3], digits[3:6], digits[6:]
        ways = f"('{digits}','{a}-{b}-{c}','({a}) {b}-{c}','({a}){b}-{c}','({a})  {b}-{c}','{a}.{b}.{c}','{a} {b} {c}','1{digits}','+1{digits}')"
        where = " OR ".join(f"{self.col(x)} = {digits}" if m.get("number") else f"{self.col(x)} in {ways}" for x in _list(m["phone"]))      # number: the source keeps it as a number, not as text
        return [f for r in self.rows(where, limit=15) for f in self._contact(r, m, where, Ask()) if re.sub(r"\D", "", f.data["phone"])[-10:] == digits]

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
            elif self.s["type"] == "ckan":
                have = {c["id"] for c in (self.http.json(self.s["url"].replace("datastore_search_sql", "datastore_search"), {"resource_id": self.s["table"], "limit": 0}).get("result") or {}).get("fields") or []}
            else:
                m = re.match(r"(https://[^/]+)/resource/([\w-]+)\.json", self.s["url"])
                have = {c["fieldName"] for c in self.http.json(f"{m.group(1)}/api/views/{m.group(2)}.json").get("columns", [])}
        except SourceError as e:
            return str(e)
        gone = sorted(c for c in cols if c not in have)
        return f"columns are missing: {', '.join(gone[:8])}" if gone else ""


_COLKEYS = {"name", "first", "middle", "last", "suffix", "org", "person", "phone", "email", "site", "num", "street", "site_zip", "as_of", "title_col", "apn", "date", "price", "deed", "kind", "seller", "buyer", "owed", "years", "ref", "key", "since"}


def _list(v) -> list:
    return [v] if isinstance(v, str) else list(v or [])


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
                    out.update(c.lstrip("@") for c in ([x] if isinstance(x, str) else x or []) if c and not c.startswith("="))
            elif k in ("zips", "lot"):
                out.update(v)
            elif k == "gone":
                out.add(v[0])
            elif k == "people":
                _names(v, out)
            elif k in _COLKEYS:
                out.update(c.lstrip("@") for c in _list(v))


def _spelled(last: str) -> list[str]:
    """The ways a register may write a last name: OBRIEN, O'BRIEN and O BRIEN, or GARCIA LOPEZ and GARCIA-LOPEZ."""
    out = [last, last.replace(" ", "-"), last.replace("-", " ")]
    if re.match(r"O[^AEIOU '-]|[DL][AEIOU]", last) and len(last) > 4:
        out += [last[0] + "'" + last[1:], last[0] + " " + last[1:]]
    return list(dict.fromkeys(out))


def _alike(a: str, b: str) -> bool:
    return biz_core(a).replace(" ", "") == biz_core(b).replace(" ", "")
