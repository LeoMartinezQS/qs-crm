"""A made-up county, its registers and a made-up CRM, answering over HTTP the way the live ones do. Every name, number and address is invented:
phones use 555 with line numbers outside the reserved block only where a valid number is needed, streets do not exist."""
import json
import re
import sqlite3
import urllib.parse

import httpx

PARCEL = ["PARCEL_ID", "OWNER_NAME", "OWNER_NAME_2", "SITE_ADDRESS", "SITE_CITY", "SITE_ZIP", "MAIL_ADDRESS", "MAIL_CITY", "MAIL_STATE", "MAIL_ZIP", "LAND_USE", "ASSESSED_VALUE", "MARKET_VALUE", "SALE_DATE", "SALE_PRICE", "YEAR_BUILT", "TAX_YEAR", "ACRES", "TAX_DELINQUENT"]


def home(apn, owner, site, city="SAMPLETON", zip_="44999", mail=None, owner2="", sale="2019-05-01", price="85000", value="42000", market="120000", year="2026", bad="", use="SINGLE FAMILY"):
    m = mail or (site, city, "OH", zip_)
    return dict(zip(PARCEL, [apn, owner, owner2, site, city, zip_, *m, use, value, market, sale, price, "1955", year, "0.2", bad]))


HOMES = [
    home("10-001", "EXAMPLE JOHN Q", "101 MAPLE ST"),
    home("10-002", "SAMPLE RENTALS LLC", "202 OAK AVE", mail=("900 HARBOR BLVD STE 4", "ELSEWHERE", "FL", "33999"), sale="2026-08-10"),
    home("10-003", "SAMPLE RENTALS LLC", "204 OAK AVE", mail=("900 HARBOR BLVD STE 4", "ELSEWHERE", "FL", "33999")),
    home("10-004", "PLACEHOLDER MARIA & PLACEHOLDER CARLOS", "303 PINE RD", mail=("77 FARAWAY LN", "OTHERTOWN", "OH", "44888")),
    home("10-005", "ESTATE OF SPECIMEN HAROLD", "404 BIRCH CT", bad="Y"),
    home("10-006", "TESTER ROBERT A", "505 CEDAR LN"),
    home("10-007", "UNIT ONE OWNER", "606 ELM ST UNIT 1"),
    home("10-008", "UNIT TWO OWNER", "606 ELM ST UNIT 2"),
    home("10-009", "DUMMY WILLIAM T", "707 ASH DR", mail=("PO BOX 12", "SAMPLETON", "OH", "44999")),
    home("10-010", "FIXTURE ANN MARIE", "808 SPRUCE WAY", year="2020"),
]
DEEDS = [
    dict(pin="10-001", sale_date="2019-05-01", sale_price="85000", doc="D1", deed_type="WARRANTY DEED", seller="OLDOWNER PAT", buyer="JOHN Q EXAMPLE"),
    dict(pin="10-001", sale_date="2001-03-04", sale_price="40000", doc="D0", deed_type="WARRANTY DEED", seller="FIRSTOWNER LEE", buyer="PAT OLDOWNER"),
    dict(pin="10-002", sale_date="2026-08-10", sale_price="60000", doc="D2", deed_type="SHERIFF'S DEED", seller="DEFAULTED DANA", buyer="SAMPLE RENTALS, L.L.C."),
    dict(pin="10-004", sale_date="2025-11-20", sale_price="0", doc="D4", deed_type="EXECUTOR'S DEED", seller="ESTATE OF ROSA PLACEHOLDER", buyer="MARIA PLACEHOLDER"),
    dict(pin="10-006", sale_date="2026-10-01", sale_price="99000", doc="D6", deed_type="WARRANTY DEED", seller="ROBERT A TESTER", buyer="NEWBUYER JORDAN"),
]
FIRMS = [
    dict(name="SAMPLE RENTALS LLC", number="L100", status="ACTIVE", formed="2015-02-03", kind="LLC", street="900 HARBOR BLVD STE 4", city="ELSEWHERE", state="FL", zip="33999", phone="", email="office@sample-rentals.test", first="DREW", last="MANAGERSON", title="MANAGER"),
    dict(name="SAMPLE RENTALS 2 LLC", number="L200", status="ACTIVE", formed="2018-02-03", kind="LLC", street="1 OTHER ST", city="ELSEWHERE", state="FL", zip="33999", phone="", email="", first="ALEX", last="NOTHIM", title="MANAGER"),
]
PERMITS = [
    dict(lic="P1", person="EXAMPLE JOHN Q", biz="EXAMPLE PAINTING", phone="3305550199", tel="(330) 262-4411", street="101 MAPLE ST", city="SAMPLETON", state="OH", zip="44999", issued="2026-01-15"),
    dict(lic="P2", person="EXAMPLE JOHN", biz="EXAMPLE ROOFING", phone="", tel="(740) 262-9876", street="9 DISTANT ST", city="FARVILLE", state="OH", zip="43999", issued="2025-06-01"),     # same name, another man
    dict(lic="P3", person="MANAGERSON DREW", biz="SAMPLE RENTALS LLC", phone="", tel="305-262-1212", street="900 HARBOR BLVD STE 4", city="ELSEWHERE", state="FL", zip="33999", issued="2026-02-01"),
    dict(lic="P4", person="EXAMPLE JOHN R", biz="", phone="", tel="(330) 262-7777", street="101 MAPLE ST", city="SAMPLETON", state="OH", zip="44999", issued="2026-01-15"),                  # same home, wrong middle initial
    dict(lic="P5", person="PLACEHOLDER MARIA", biz="", phone="", tel="(330) 262-3030", street="77 FARAWAY LN", city="OTHERTOWN", state="OH", zip="44888", issued="2026-03-01"),
    dict(lic="P6", person="STRANGER KIM", biz="", phone="", tel="(330) 262-3030", street="5 LATER ST", city="SAMPLETON", state="OH", zip="44999", issued="2026-11-01"),                      # the same number, later, under another name
]


TOWNS = [("SAMPLETON", "44999", "39999", "Sample"), ("OTHERTOWN", "44888", "39997", "Other")]      # what the Census geocoder knows


class World:
    """Set down={'host': 503} to break a host, slow it with .delay, look at .asked for what was requested."""

    def __init__(self, homes=None):
        self.lite = sqlite3.connect(":memory:", check_same_thread=False)
        self.asked, self.down, self.delay = [], {}, 0
        for t, rows in (("parcels", homes or HOMES), ("deeds", DEEDS), ("firms", FIRMS), ("permits", PERMITS)):
            cols = list(rows[0])
            self.lite.execute(f"create table {t} ({','.join(c + ' text' for c in cols)})")
            self.lite.executemany(f"insert into {t} values ({','.join('?' * len(cols))})", [[r[c] for c in cols] for r in rows])
        import threading
        self.lock = threading.Lock()

    def rows(self, table, where, limit=100, offset=0, order=""):
        with self.lock:
            cur = self.lite.execute(f"select * from {table} where {where}" + (f" order by {order}" if order else "") + f" limit {int(limit)} offset {int(offset)}")
            heads = [c[0] for c in cur.description]
            return [dict(zip(heads, r)) for r in cur.fetchall()]

    def __call__(self, req: httpx.Request) -> httpx.Response:
        u, host = req.url, req.url.host
        self.asked.append(str(u))
        if self.delay:
            import time
            time.sleep(self.delay)
        if host in self.down:
            d = self.down[host]
            if callable(d):
                d = d()
            if d:
                return httpx.Response(d, headers={"retry-after": "1"} if d == 429 else {}) if isinstance(d, int) else d
        p = dict(u.params) or dict(urllib.parse.parse_qsl(req.content.decode()))
        if host == "gis.sample.test":
            if not u.path.endswith("/query"):
                return httpx.Response(200, json={"name": "Parcels", "fields": [{"name": c, "type": "esriFieldTypeString"} for c in PARCEL]})
            if p.get("geometry"):
                return httpx.Response(200, json={"features": []})
            if p.get("returnCountOnly"):
                return httpx.Response(200, json={"count": len(self.rows("parcels", p["where"], 100000))})
            return httpx.Response(200, json={"features": [{"attributes": r} for r in self.rows("parcels", p["where"], p.get("resultRecordCount", 100), p.get("resultOffset", 0))]})
        if host == "geocoding.geo.census.gov":
            m = next((x for x in TOWNS if x[0] in p["address"] or x[1] in p["address"]), None)
            return httpx.Response(200, json={"result": {"addressMatches": [{"matchedAddress": p["address"], "coordinates": {"x": -81.5, "y": 40.9}, "addressComponents": {"zip": m[1], "city": m[0], "state": "OH"}, "geographies": {"Counties": [{"GEOID": m[2], "BASENAME": m[3]}]}}] if m else []}})
        if host == "data.sample.test":
            m = re.match(r"/resource/(\w+)\.json", u.path)
            if m:
                return httpx.Response(200, json=[{k: v for k, v in r.items() if v} for r in self.rows(m.group(1), p.get("$where", "1=1"), p.get("$limit", 1000), 0, p.get("$order", ""))])
            m = re.match(r"/api/views/(\w+)\.json", u.path)
            return httpx.Response(200, json={"columns": [{"fieldName": c} for c in self.rows(m.group(1), "1=1", 1)[0]]})
        return httpx.Response(404)


LAYER = {"key": "gis-sample", "cls": "Parcels", "kind": "parcel", "name": "Sample County parcels", "url": "https://gis.sample.test/arcgis/rest/services/P/FeatureServer/0", "origin": "Sample County assessor", "reliability": 92, "license": "open", "cost": "free", "state": "OH", "last_first": True,
         "cols": {"apn": "PARCEL_ID", "owner": "OWNER_NAME", "owner2": "OWNER_NAME_2", "site": "SITE_ADDRESS", "site_city": "SITE_CITY", "site_zip": "SITE_ZIP", "mail": "MAIL_ADDRESS", "mail_city": "MAIL_CITY", "mail_state": "MAIL_STATE", "mail_zip": "MAIL_ZIP", "use": "LAND_USE",
                  "assessed": "ASSESSED_VALUE", "market": "MARKET_VALUE", "sale_date": "SALE_DATE", "sale_price": "SALE_PRICE", "year_built": "YEAR_BUILT", "asof": "TAX_YEAR", "acres": "ACRES", "delinquent": "TAX_DELINQUENT"}}
AD = ["street", "city", "state", "zip"]
SOURCES = [
    {"key": "deeds", "cls": "Table", "type": "socrata", "kind": "deeds", "does": ["transfers"], "name": "Sample County recorder", "url": "https://data.sample.test/resource/deeds.json", "origin": "Sample County recorder", "reliability": 94, "license": "open", "cost": "free", "fips": ["39999"], "bare_apn": False,
     "transfers": {"apn": "pin", "date": "sale_date", "price": "sale_price", "deed": "doc", "kind": "deed_type", "seller": "seller", "buyer": "buyer"}},
    {"key": "firms", "cls": "Table", "type": "socrata", "kind": "business", "does": ["entity"], "name": "Sample state register", "url": "https://data.sample.test/resource/firms.json", "origin": "Sample Secretary of State", "reliability": 88, "license": "open", "cost": "free", "states": ["FL", "OH"], "near": 1, "home_state": "FL",
     "entity": {"name": "name", "fields": {"number": "number", "status": "status", "formed": "formed", "type": "kind"}, "addr": AD, "email": "email", "people": [{"first": "first", "last": "last", "title_col": "title", "addr": AD}]}},
    {"key": "permits", "cls": "Table", "type": "socrata", "kind": "contact", "does": ["contacts"], "name": "Sample licences", "url": "https://data.sample.test/resource/permits.json", "origin": "Sample licence office", "reliability": 74, "license": "public", "cost": "free", "states": ["OH", "FL"], "near": 1,
     "contacts": [{"by": "person", "name": "person", "person": "person", "phone": "tel", "addr": AD, "ref": "lic", "as_of": "issued", "title": "licence holder's phone", "name_order": "last"}, {"by": "business", "name": "biz", "person": "person", "phone": "tel", "addr": AD, "ref": "lic", "as_of": "issued", "title": "business phone", "name_order": "last"}]},
]
COUNTIES = [{"fips": "39999", "state": "OH", "name": "Sample", "status": "tested", "sources": ["gis-sample"], "checked": "2026-12-25", "owner": 99, "mailing": 97, "share": 98, "gis": 1, "parcels": 1, "api": 1, "license": "open"},
            {"fips": "39998", "state": "OH", "name": "Nodata", "status": "manual", "sources": [], "assessor_url": "https://assessor.nodata.test/"}]


def blocks():
    """A made-up number table: which blocks of 1,000 numbers a mobile company got, and which a landline company."""
    out = {}
    for kind, all_ in ((1, ("3302624", "3052629")), (2, ("3302627", "3052621"))):
        for x in all_:
            i = int(x[3:]) - 2000
            out.setdefault(x[:3], bytearray(2000))[i // 4] |= kind << i % 4 * 2
    return "2026-12-26", {k: bytes(v) for k, v in out.items()}


class FakeMail:
    def __init__(self, dead=("dead.test",)):
        self.dead = dead

    def domain(self, d):
        return {"mx": "none" if d in self.dead else "yes", "server": "mx." + d}


def engine(tmp, world=None, db=None, **cfg):
    from skiptrace.config import Config
    from skiptrace.engine import Engine
    from skiptrace.net import Client
    world = world or World()
    c = Config(tmp, **({"db": db} if db else {}), **cfg)
    e = Engine(c, Client(gap=0, timeout=5, transport=httpx.MockTransport(world)), FakeMail(), seed=False)
    e.http.gaps.clear()
    e.reg.seed(SOURCES, [LAYER], COUNTIES)
    e.world = world
    return e


class Crm:
    """The four calls the engine makes to the CRM, with the same rules as apps-script/CRM-backend-skiptrace.gs (that file itself is run in tests/skiptrace.test.js)."""

    def __init__(self):
        self.keys = {"key-owner": ("", "owner"), "key-manager": ("Morgan", "manager"), "key-maker": ("Max", "maker"), "key-viewer": ("Vic", "viewer")}
        self.leads = {"1001": {"phones": ["(330) 262-0001"], "emails": [], "owner": "", "mailing": "", "parcel": ""}}
        self.done, self.log, self.down = {}, [], False

    def ask(self, key):
        from skiptrace.review import CrmError
        if self.down:
            raise CrmError("The CRM did not answer (test)")
        if key not in self.keys:
            raise CrmError("Access denied")
        return dict(zip(("name", "role"), self.keys[key]))

    def call(self, fn, args):
        from skiptrace.review import CrmError
        assert fn == "stApply"
        if self.down:
            raise CrmError("The CRM did not answer (test)")
        out = []
        for o in args[0]:
            L = self.leads.get(o["lead"])
            if o["op"] in self.done:
                out.append({"op": o["op"], "result": "already"})
            elif not L:
                out.append({"op": o["op"], "result": "failed", "message": "This lead is not in the CRM any more"})
            elif o["field"] in ("phone", "email"):
                b = ", ".join(L[o["field"] + "s"])
                L[o["field"] + "s"].append(o["new"])
                self.done[o["op"]] = 1
                out.append({"op": o["op"], "result": "applied", "before": b, "after": ", ".join(L[o["field"] + "s"])})
            elif L[o["field"]].upper() != o["old"].upper():
                out.append({"op": o["op"], "result": "conflict", "before": L[o["field"]]})
            else:
                b, L[o["field"]] = L[o["field"]], o["new"]
                self.done[o["op"]] = 1
                out.append({"op": o["op"], "result": "applied", "before": b, "after": o["new"]})
        self.log += out
        return json.loads(json.dumps({"results": out}))
