"""One press, one home: which sources may be asked, what a number is called and why, and what the team can say about it. Every name, number and address is invented."""
import re
import sqlite3
import threading
import time
from datetime import date
from types import SimpleNamespace

import httpx
import pytest
from sqlalchemy import select

from skiptrace import lookup, registry, scoring
from skiptrace.db import Mark, Score, Source
from skiptrace.engine import Case
from skiptrace.net import Client, SourceError
from skiptrace.registry import cost, data_file
from skiptrace.sources.base import Ask, Table, _names
from skiptrace.text import Name, make_addr, parse_line, passed
from test_api import Crm, Door, until
from world import AD, COUNTIES, HOMES, LAYER, SOURCES, World, engine, home

HOME = "101 Maple St, Sampleton, OH 44999"
FIRM = "202 Oak Ave, Sampleton, OH 44999"


@pytest.fixture
def d(e, monkeypatch):
    x = Door(e, Crm(), monkeypatch, work=False)
    with x.c:
        yield x


def table(world, name, rows):
    cols = list(rows[0])
    world.lite.execute(f"create table {name} ({','.join(c + ' text' for c in cols)})")
    world.lite.executemany(f"insert into {name} values ({','.join('?' * len(cols))})", [[r[c] for c in cols] for r in rows])


def phones(r):
    return {p["shown"]: p for p in r["phones"]}


# ------------------------------------------------------------------ nothing that costs money
def test_a_host_that_is_not_on_the_free_list_is_never_asked(e):
    with pytest.raises(SourceError, match="not on the list of free sources"):
        e.http.json("https://phones-for-money.test/v1/search", {"q": "x"})
    assert not [u for u in e.world.asked if "money" in u]


@pytest.mark.parametrize("what,words", [("paid", "costs money"), ("unknown", "Nobody knows"), (None, "Nobody knows")])
def test_paid_and_unknown_sources_stay_off(d, what, words):
    spec = {**SOURCES[2], "key": "other", "url": "https://other.test/resource/permits.json"}
    spec.pop("cost")
    d.e.reg.seed(SOURCES + [{**spec, "cost": what} if what else spec], [LAYER], COUNTIES)
    d("POST", "/api/skiptrace/lookup", json={"address": HOME})
    assert not [u for u in d.e.world.asked if "other.test" in u]
    row = next(r for r in d("GET", "/sources?n=200")["rows"] if r["key"] == "other")
    assert row["enabled"] == 0 and row["cost"] == (what or "unknown")
    assert words in d("POST", f"/sources/{row['id']}", status=400, json={"enabled": 1})["error"]
    d.e.reg.seed(SOURCES + [spec], [LAYER], COUNTIES)                             # and a new version of the program does not switch it on either
    with d.e.db() as s:
        assert s.scalar(select(Source.enabled).where(Source.key == "other")) == 0


def test_a_state_list_that_comes_whole(d):
    """Fetched with the first home, shown in the settings, and what nobody can date never goes on a lead by itself."""
    row = ["JOHN", "Q", "EXAMPLE", "", "101 MAPLE ST", "", "SAMPLETON", "OH", "44999", "3302628800"]
    files = {"rent.csv": row, "build.csv": [*row[:9], "3302628811"], "both.csv": [*row[:9], "3302624411"]}
    spec = lambda key, file, **k: {"key": key, "cls": "StateLists", "kind": "contact", "does": ["contacts"], "name": "List " + key, "url": "https://lists.sample.test/", "origin": "Sample state", "license": "public", "cost": "free", "reliability": 70, "states": ["OH"], "near": 1, "title": "phone on a licence",
                                   "files": [{"part": "All", "url": "https://lists.sample.test/" + file}], "cols": {"people": [0, 1, 2, 3], "at": [[4, 5], 6, 7, 8], "phones": [9]}, **k}
    d.e.http.http._transport = httpx.MockTransport(lambda r: httpx.Response(200, text=",".join(files[r.url.path.strip("/")])) if r.url.host == "lists.sample.test" else d.e.world(r))
    d.e.http.http._mounts.clear()
    d.e.reg.seed([*SOURCES, spec("rent", "rent.csv"), spec("build", "build.csv", doubt="nobody knows how old it is"), spec("both", "both.csv", doubt="nobody knows how old it is")], [LAYER], COUNTIES)
    r = d("POST", "/api/skiptrace/lookup", json={"address": HOME})
    assert r["errors"] == [] and {k: (v["confidence"], v["why"]) for k, v in phones(r).items() if v["fit"] == "same"} == {
        "(330) 262-4411": ("HIGH", "separate offices give it for this owner: Sample licence office and Sample state"),
        "(330) 262-8800": ("MEDIUM", "one official record ties it to this owner by name and address. The record has no date of its own"),
        "(330) 262-8811": ("LOW", "nobody knows how old it is")}
    assert [(x["source"], x["part"], x["people"], x["phones"]) for x in d("GET", "/files")["rows"]] == [("rent", "All", 1, 1), ("build", "All", 1, 1), ("both", "All", 1, 1)]
    assert d("DELETE", "/files/rent/All") == {"ok": True, "deleted": 1} and [x["source"] for x in d("GET", "/files")["rows"]] == ["build", "both"]
    d("DELETE", "/files/permits/All", status=404), d("DELETE", "/files/build/All", "key-maker", 403)


def test_a_list_whose_mobile_numbers_are_better_than_its_landlines(d):
    """What a test found out about a list's mobile numbers says nothing about its landlines. The email of a record has nothing to do with either."""
    from test_sources import LONG, OFFICE, agent, agents
    mine = ("101 MAPLE ST", "SAMPLETON", "OH", "44999")
    web = agents(agent("A1", "John", "Example", "3302624501", "3/4/2012 12:00:00 AM", mid="Q"), agent("A2", "John", "Example", "3302627502", mid="Q", email="John@example.com"), agent("A3", "John", "Example", "3302624503", at=OFFICE, home=mine), agent("A4", "John", "Example", "3302627504", at=OFFICE, home=mine), agent("A5", "John", "Example", "3302628505", "3/4/2012 12:00:00 AM"))
    d.e.http.http._transport = httpx.MockTransport(lambda r: web(r) if r.url.host == "agents.test" else d.e.world(r))
    d.e.http.http._mounts.clear()
    lines = {"mobile": {"lasts": 1, "tested": "Most mobile numbers were right.", "office": "Also at an office."}, "landline or internet phone": {"doubt": "it is a landline", "tested": "Few landlines were right."}}
    d.e.reg.seed([*SOURCES, {**LONG, "tested": "Half of them were right.", "lines": lines}], [LAYER], COUNTIES)
    d.e.reg.fetch_long()
    r = d("POST", "/api/skiptrace/lookup", json={"address": HOME})
    assert {k: (v["type"], v["confidence"], v["why"], v["test"]) for k, v in phones(r).items() if k[10:12] in ("45", "75", "85")} == {
        "(330) 262-4501": ("mobile", "MEDIUM", "one official record ties it to this owner by name and address. It is 15 years old, but people keep a mobile number", "Most mobile numbers were right."),
        "(330) 262-4503": ("mobile", "MEDIUM", "one official record ties it to this owner by name and address", "Also at an office."),
        "(330) 262-7502": ("landline or internet phone", "LOW", "it is a landline", "Few landlines were right."),
        "(330) 262-7504": ("landline or internet phone", "LOW", "it rings at an office", "Few landlines were right."),
        "(330) 262-8505": ("not known", "LOW", "the record is this owner's own, but it is 15 years old", "Half of them were right.")}
    assert [(x["shown"], x["confidence"]) for x in r["emails"]] == [("john@example.com", "MEDIUM")]


def test_a_long_list_and_the_person_at_the_button(d):
    """The first press says what was not looked at yet, and nothing failed. Later the list counts like any other, also against a number that belongs to somebody else."""
    from test_sources import LONG, OFFICE, agent, agents
    mine = ("101 MAPLE ST", "SAMPLETON", "OH", "44999")
    web = agents(agent("A1", "John", "Example", "3302628101", mid="Q"), agent("A2", "John", "Example", "3302628102", at=OFFICE, home=mine, email="John@example.com"), agent("A3", "John", "Example", "3302628103", "3/4/2012 12:00:00 AM"), agent("A4", "Lee", "Another", "3302624411", at=OFFICE))
    d.e.http.http._transport = httpx.MockTransport(lambda r: web(r) if r.url.host == "agents.test" else d.e.world(r))
    d.e.http.http._mounts.clear()
    d.e.reg.seed([*SOURCES, {**LONG, "tested": "Half of them were right."}], [LAYER], COUNTIES)
    r = d("POST", "/api/skiptrace/lookup", json={"address": HOME})
    assert r["later"] == ["Agents of every state"] and r["errors"] == [] and any("on its way" in x for x in r["notes"]) and phones(r)["(330) 262-4411"]["confidence"] == "MEDIUM"
    with d.e.db() as s:
        assert s.scalar(select(Source.fails).where(Source.key == "agents")) == 0
    d.e.reg.fetch_long()
    r = d("POST", "/api/skiptrace/lookup", json={"address": HOME})
    assert r["later"] == [] and {k: (v["confidence"], v["why"]) for k, v in phones(r).items() if k in ("(330) 262-8101", "(330) 262-8102", "(330) 262-8103", "(330) 262-4411")} == {
        "(330) 262-8101": ("MEDIUM", "one official record ties it to this owner by name and address"),
        "(330) 262-8102": ("LOW", "it rings at an office"),
        "(330) 262-8103": ("LOW", "the record is this owner's own, but it is 15 years old"),
        "(330) 262-4411": ("LOW", "another record gives the same number to somebody else: Lee Another")}
    assert [(x["shown"], x["confidence"], x["why"]) for x in r["emails"]] == [("john@example.com", "MEDIUM", "one official record ties it to this owner by name and address")]      # the office is where his phone rings. The email is his own
    n = phones(r)["(330) 262-8101"]
    assert n["test"] == "Half of them were right." and "North Carolina" in phones(r)["(330) 262-4411"]["test"]                  # what a test of this very list said counts more than how fast phones get old
    f = d("GET", "/files")
    assert [(x["name"], x["part"], x["people"]) for x in f["rows"]] == [("Agents of every state", "All", 5)] and f["fetching"] == ""


def test_the_program_fetches_the_long_lists_by_itself(e, monkeypatch):
    monkeypatch.setattr("skiptrace.api.LISTS_FIRST", 0.01)
    n = []
    monkeypatch.setattr(e.reg, "fetch_long", lambda: n.append(1))
    with Door(e, Crm(), monkeypatch).c:
        until(lambda: n)
    e.cfg.long = False                                                # switched off for a small disk
    n.clear()
    with Door(e, Crm(), monkeypatch).c:
        time.sleep(0.1)
    assert not n


def test_a_countys_register_of_rental_homes(d):
    """The register has a line for each home, with the owner or the owner's agent. What it says about this very home is shown for what it is, also when the name is another one than on the tax roll."""
    from test_sources import REG, rental
    here, late, afar = ("SAMPLETON", "OH", "44999"), "06-MAY-26", ("9", "", "DISTANT", "ST", "")
    rows = [rental("10-001", "EXAMPLE;JOHN Q", "330-262-8801", town=here, day=late), rental("10-001", "POE, ANN - POE REALTY (FOR EXAMPLE, JOHN Q)", "330-262-8802", "IN STATE AGENT", ("9", "", "OFFICE", "RD", ""), here, late),
            rental("77-001", "EXAMPLE;JOHN Q", "330-262-8803", town=here, day="01-JAN-26"), rental("77-002", "EXAMPLE;JOHN", "330-262-8804", at=afar, town=("FARVILLE", "OH", "43999"), day=late),
            rental("10-002", "", "305-262-8805", "OUT OF STATE OWNER", ("900", "", "HARBOR", "BLVD", "STE 4"), ("ELSEWHERE", "FL", "33999"), "01-JAN-26"), rental("10-003", "MANAGERSON;DREW", "305-262-8809", "OUT OF STATE OWNER", ("1", "", "OTHER", "PLZ", ""), ("ELSEWHERE", "FL", "33999"), late),
            rental("10-006", "OTHERMAN;LEE", "330-262-8806", at=afar, town=here, day="06-MAY-19"), rental("10-010", "", "330-262-8807", at=afar, town=here, day=late), rental("10-009", "POE REALTY LLC", "330-262-8808", "IN STATE AGENT", ("9", "", "OFFICE", "RD", ""), here, late)]
    text = "\n".join(",".join(f'"{x}"' for x in r) for r in [["HEADING"] * 23, *rows])
    d.e.http.http._transport = httpx.MockTransport(lambda r: (httpx.Response(200, text=text) if r.url.path == "/reg_A01.csv" else httpx.Response(404)) if r.url.host == "county.test" else d.e.world(r))
    d.e.http.http._mounts.clear()
    d.e.reg.seed([*SOURCES, {**REG, "kind": "contact", "does": ["contacts"], "origin": "Sample County auditor", "reliability": 74, "license": "public", "cost": "free", "states": ["OH"], "fips": ["39999"], "page": "https://county.test/list"}], [LAYER], COUNTIES)
    ask = lambda a: {k: (v["confidence"], v["fit"], v["why"]) for k, v in phones(d("POST", "/api/skiptrace/lookup", json={"address": a + ", Sampleton, OH 44999"})).items() if k[6:11] == "262-8"}
    one, undated, agent, reg = "one official record ties it to this owner", ". The record has no date of its own", "the line of the agent on the county's register of rental homes, who does not have to be the owner", "the county's register of rental homes gives it for the owner of this very home, "
    assert ask("101 Maple St") == {"(330) 262-8801": ("MEDIUM", "same", one + " by name and address"), "(330) 262-8803": ("MEDIUM", "same", one + " by name and address" + undated), "(330) 262-8802": ("LOW", "same", agent),
                                   "(330) 262-8804": ("UNVERIFIED", "review", "only the name fits. Nothing else ties this record to the owner")}
    assert ask("202 Oak Ave")["(305) 262-8805"] == ("MEDIUM", "same", one + ": the register gives it for the owner of this very home, at the address where the tax bill goes" + undated)
    assert ask("204 Oak Ave")["(305) 262-8809"] == ("MEDIUM", "same", one + ": the register for this very home names them as its owner, 2026-05-06, after the last sale")
    assert ask("505 Cedar Ln") == {"(330) 262-8806": ("LOW", "home", reg + "under the name Lee Otherman, which is not the name on the tax roll, so it can be an earlier owner's")}
    assert ask("808 Spruce Way") == {"(330) 262-8807": ("LOW", "home", reg + "without a name, so it can be an earlier owner's")}
    assert ask("707 Ash Dr") == {"(330) 262-8808": ("LOW", "home", agent)} and ask("303 Pine Rd") == {}
    assert [(x["source"], x["part"], x["people"]) for x in d("GET", "/files")["rows"]] == [("reg", "Sample County", 9)]


def test_a_two_family_home(e):
    """The county writes both house numbers in one line, the listing one of them. Where each half has its own parcel and owner, nobody is picked."""
    cols = list(HOMES[0])
    e.world.lite.executemany(f"insert into parcels values ({','.join('?' * len(cols))})", [[h[c] for c in cols] for h in (
        home("10-031", "TWOFOLD OWEN", "120 122 CEDAR ST"), home("10-032", "TWOFOLD OLGA", "140-142 CEDAR ST"), home("10-033", "HALF HENRY", "160 CEDAR ST"), home("10-034", "OTHERHALF OTTO", "162 CEDAR ST"), home("10-035", "WHOLE WANDA", "180 CEDAR ST"))])
    who = lambda a: (lambda r: (r["status"] in ("several", "no owner") and r["status"]) or r["owner"]["name"])(e.lookup({"address": a + ", Sampleton, OH 44999"}))
    assert [who(a) for a in ("120 Cedar St", "122 Cedar St", "120-122 Cedar St", "140 Cedar St", "142 Cedar St", "142 Cedar St Apt 2")] == ["TWOFOLD OWEN"] * 3 + ["TWOFOLD OLGA"] * 3
    assert who("160-162 Cedar St") == "several" and who("160 Cedar St") == "HALF HENRY" and who("180-182 Cedar St") == "WHOLE WANDA"
    assert who("121 Cedar St") == who("124 Cedar St") == who("22 Cedar St") == "no owner"


def test_a_source_that_is_switched_off_is_not_asked(d):
    row = next(r for r in d("GET", "/sources?n=200")["rows"] if r["key"] == "permits")
    d("POST", f"/sources/{row['id']}", json={"enabled": 0})
    r = d("POST", "/api/skiptrace/lookup", json={"address": HOME})
    assert r["phones"] == [] and r["status"] == "none" and r["says"] == "No verified number was found" and not [u for u in d.e.world.asked if "permits" in u]


def test_a_site_may_move_a_page_but_not_send_us_somewhere_else(e):
    go = {"/old": "https://www.sample.test/new", "/away": "https://people.test/new"}
    e.http.http._transport = httpx.MockTransport(lambda r: httpx.Response(302, headers={"location": go[r.url.path]}) if r.url.path in go else httpx.Response(200, json={"ok": r.url.host}))
    e.http.http._mounts.clear()
    assert e.http.json("https://gis.sample.test/old") == {"ok": "www.sample.test"}
    with pytest.raises(SourceError, match="people.test"):
        e.http.json("https://gis.sample.test/away")


def test_every_packaged_source_is_free_and_says_so():
    import json
    load = lambda f: json.loads(data_file(f).read_text(encoding="utf-8"))
    for x in load("sources.json"):
        assert cost(x) == "free" and x["license"] != "restricted", x["key"]
        a = x["about"]
        assert set(a) == {"page", "account", "card", "charge", "commercial", "keep", "limits", "phones", "covers"} and all(a.values()), x["key"]
        assert a["account"] == a["card"] == "None" and a["charge"].startswith("None") and a["page"].startswith("https://"), x["key"]
        if x["cls"] == "Table":
            cols = set()
            _names([x.get(k) for k in ("entity", "contacts", "transfers", "tax")], cols)
            assert cols or x["key"] == "nyc-acris", x["key"]
            assert not [c for c in cols if c.startswith(("@", "="))], x["key"]
    assert all(cost(x) == "free" for x in load("layers.json"))


# ------------------------------------------------------------------ one press
def test_one_press(e):
    r = e.lookup({"address": HOME})
    p = phones(r)["(330) 262-4411"]
    assert (r["status"], r["owner"]["name"], r["owner"]["kind"], r["cost"], r["property"]["parcel"]) == ("found", "EXAMPLE JOHN Q", "person", 0, "10-001")
    assert (p["confidence"], p["fit"], p["record_date"], p["verification"]) == ("MEDIUM", "same", "2026-01-15", "not confirmed by the owner yet")
    assert p["sources"][0]["source"] == "Sample licences" and p["sources"][0]["url"].startswith("https://data.sample.test") and "same address" in p["sources"][0]["match"]
    assert p["compliance"]["dnc"] == "not checked" and p["compliance"]["may_contact"] == "not cleared" and p["checks"]["reachable"] == "not tested" and p["checks"]["carrier"] == "not known"
    assert p["type"] == "mobile" and "given to a mobile company" in p["line"]["says"] and p["line"]["as_of"] == "2026-12-26" and p["line"]["url"].startswith("https://nanpa.com/")
    assert [x["confidence"] for x in r["phones"]] == sorted((x["confidence"] for x in r["phones"]), key=scoring.GRADES.index)          # the surest first
    q = phones(r)["(330) 262-7777"]
    assert q["type"] == "landline or internet phone" and "a text may not arrive" in q["line"]["says"]
    assert (phones(r)["(740) 262-9876"]["type"], phones(r)["(740) 262-9876"]["line"]) == ("not known", {"says": ""})                    # the table does not know this block: nothing is claimed
    assert q["confidence"] == "UNVERIFIED" and "relative" in q["why"]                                                                  # John R at John Q's home
    assert lookup.answer(e, r["property"]["id"])["phones"] == r["phones"]                                                              # read again without asking anybody


def test_mobile_or_landline(e):
    """The record's own word counts more than the number table, and of two numbers that are equally sure the one that takes a text goes first."""
    table(e.world, "trucks", [dict(no="1", who="WILLIAM T DUMMY", tel="(330) 262-7000", cell="(330) 262-7001", street="707 ASH DR", city="SAMPLETON", state="OH", zip="44999")])
    e.reg.seed(SOURCES + [{**SOURCES[2], "key": "trucks", "url": "https://data.sample.test/resource/trucks.json", "contacts": [{"by": "person", "name": "who", "person": "who", "phone": ["tel", "cell"], "addr": AD, "ref": "no", "title": "phone on a registration", "name_order": "first"}]}], [LAYER], COUNTIES)
    r = e.lookup({"address": "707 Ash Dr, Sampleton, OH 44999"})
    assert [(p["shown"], p["type"], p["line"].get("as_of")) for p in r["phones"]] == [("(330) 262-7001", "mobile", None), ("(330) 262-7000", "landline or internet phone", "2026-12-26")]
    assert r["phones"][0]["points"] == r["phones"][1]["points"] and r["phones"][0]["line"]["says"] == "The record lists it as a mobile."
    with e.db() as s:                                                  # an answer from before the program had the table
        for x in s.scalars(select(Score).where(Score.kind == "phone")):
            x.basis = {**x.basis, "check": {"ok": True, "type": "", "place": ""}}
        s.commit()
    assert [p["type"] for p in lookup.answer(e, r["property"]["id"])["phones"]] == ["landline or internet phone"] * 2


def unknown_to_the_map(e, monkeypatch, of: dict):
    """An address typed in without a county, which the map service does not know. of: the counties of each ZIP code."""
    e.http.http._transport = httpx.MockTransport(lambda r: httpx.Response(200, json={"result": {"addressMatches": []}}) if r.url.host == "geocoding.geo.census.gov" else e.world(r))
    e.http.http._mounts.clear()
    monkeypatch.setattr(registry, "zip_counties", lambda: of)


@pytest.mark.parametrize("counties", [["39999"], ["39998", "39999"], ["39998", "39999", "39998"]])
def test_the_zip_code_says_the_county(e, monkeypatch, counties):
    """The one that has the home counts, also when most of the ZIP code lies in another one."""
    unknown_to_the_map(e, monkeypatch, {"44999": counties})
    r = e.lookup({"address": HOME})
    assert r["status"] == "found" and r["owner"]["sure"] and r["property"]["county"] == "Sample" and phones(r)["(330) 262-4411"]["confidence"] == "MEDIUM"
    r = e.lookup({"address": "999 Nowhere St, Sampleton, OH 44999"})
    assert r["status"] == "no owner" and r["property"]["county"] == ("Sample" if counties[0] == "39999" else "Nodata")
    monkeypatch.setattr(registry, "zip_counties", dict)
    assert e.lookup({"address": "404 Nowhere St, Sampleton, OH 44999"})["status"] == "no owner"


@pytest.mark.parametrize("counties", [["39999"], ["39998", "39999"]])
def test_a_list_without_towns_in_a_zip_code_of_two_counties(e, monkeypatch, counties):
    """In the wrong one of two counties it would name a stranger, so the owner is not sure."""
    unknown_to_the_map(e, monkeypatch, {"44999": counties})
    e.reg.seed(SOURCES, [{**LAYER, "cols": {k: v for k, v in LAYER["cols"].items() if k not in ("site_city", "site_zip")}}], COUNTIES)
    e.world.lite.execute("update permits set street = '9 FAR RD', city = 'FARVILLE', zip = '43999'")              # no record of a number says who lives here
    r = e.lookup({"address": HOME})
    assert r["property"]["county"] == "Sample" and r["owner"]["name"] == "EXAMPLE JOHN Q"
    assert r["owner"]["sure"] == (len(counties) == 1) and ("more than one county" in r["owner"]["review"]) == (len(counties) == 2)
    assert not {x["confidence"] for x in r["phones"]} & {"HIGH", "MEDIUM"}


def test_nothing_is_made_up(e):
    r = e.lookup({"address": "707 Ash Dr, Sampleton, OH 44999"})
    assert r["owner"]["name"] == "DUMMY WILLIAM T" and r["phones"] == [] and r["status"] == "none"
    r = e.lookup({"address": "999 Nowhere St, Sampleton, OH 44999"})
    assert r["status"] == "no owner" and r["phones"] == []
    r = e.lookup({"address": "606 Elm St, Sampleton, OH 44999"})
    assert r["status"] == "several" and r["phones"] == [] and len(r["owner"]["records"]) == 2


def test_company_owner_and_its_agent(tmp_path, db_url):
    w = World()
    table(w, "agents", [dict(number="L100", who="PAT AGENTSON", tel="305-262-9999", street="1 LAWYER PLZ", city="ELSEWHERE", state="FL", zip="33999")])
    e = engine(tmp_path, w, db_url)
    firms = {**SOURCES[1], "entity": {**SOURCES[1]["entity"], "more": [{"table": "agents", "key": "number", "on": "number", "name": "who", "title": "Registered agent", "addr": AD, "phone": "tel"}]}}
    e.reg.seed([SOURCES[0], firms, SOURCES[2]], [LAYER], COUNTIES)
    r = e.lookup({"address": FIRM})
    assert r["owner"]["kind"] == "llc" and {(b["name"], b["agent"]) for b in r["owner"]["behind"]} == {("Drew Managerson", False), ("Pat Agentson", True)}
    assert phones(r)["(305) 262-1212"]["confidence"] == "MEDIUM"
    a = phones(r)["(305) 262-9999"]
    assert a["confidence"] == "LOW" and a["role"] == "agent" and "does not have to be the owner" in a["why"]
    w.lite.execute("update agents set who = 'DREW MANAGERSON'")                                       # the manager is the agent as well: then it is the manager's own line
    assert phones(e.lookup({"address": FIRM}))["(305) 262-9999"]["role"] == "self"
    e.eng.dispose()


def test_only_doubtful_numbers_are_not_called_found(tmp_path, db_url):
    """A number in somebody else's name, or an agent's, never turns "nothing verified" into "found"."""
    w = World()
    w.lite.execute("delete from permits where lic = 'P1'")                                             # what is left: a namesake in another town, and John R at John Q's home
    e = engine(tmp_path, w, db_url)
    r = e.lookup({"address": HOME})
    assert r["status"] == "none" and r["says"] == "No verified number was found"
    assert {x["confidence"] for x in r["phones"]} == {"UNVERIFIED"} and len(r["phones"]) == 2           # they are still shown, for what they are
    w.lite.execute("insert into permits (lic, person, tel, street, city, state, zip, issued) values ('P9', 'EXAMPLE JOHN Q', '(330) 262-4412', '101 MAPLE ST', 'SAMPLETON', 'OH', '44999', '2009-01-15')")
    r = e.lookup({"address": HOME})
    assert r["status"] == "weak" and phones(r)["(330) 262-4412"]["confidence"] == "LOW" and "years old" in phones(r)["(330) 262-4412"]["why"]
    e.eng.dispose()


def test_whom_to_ask_for(e):
    """The first name for a text comes from the record that ties the number to the owner, and only when it names one person."""
    first = lambda r, n: phones(r)[n]["first"]
    r = e.lookup({"address": HOME})
    assert first(r, "(330) 262-4411") == "John" and first(r, "(330) 262-7777") == "" and first(r, "(740) 262-9876") == ""      # never the name of a relative or a namesake
    assert first(e.lookup({"address": FIRM}), "(305) 262-1212") == "Drew"                              # the person the company's own record names
    assert first(e.lookup({"address": "303 Pine Rd, Sampleton, OH 44999"}), "(330) 262-3030") == "Maria"                        # of two owners the one whose number it is
    table(e.world, "late", [dict(n="SPECIMEN HAROLD", tel="(330) 262-6161", street="404 BIRCH CT", city="SAMPLETON", state="OH", zip="44999", d="2026-01-02")])
    e.reg.seed(SOURCES + [{**SOURCES[2], "key": "late", "url": "https://data.sample.test/resource/late.json", "contacts": [{"by": "person", "name": "n", "person": "n", "phone": "tel", "addr": AD, "ref": "n", "as_of": "d", "title": "phone", "name_order": "last"}]}], [LAYER], COUNTIES)
    r = e.lookup({"address": "404 Birch Ct, Sampleton, OH 44999"})
    assert r["owner"]["kind"] == "estate" and all(p["first"] == "" for p in r["phones"]), r["phones"]   # nobody writes "Hi Harold" to the family
    assert r["status"] == "weak" and phones(r)["(330) 262-6161"]["confidence"] == "LOW" and "have probably died" in phones(r)["(330) 262-6161"]["why"]      # Harold's own number, and Harold is dead


def test_the_living_owner_next_to_an_estate(e):
    """One line for the estate, one for the owner who is alive: both are looked for, and only the first counts as dead."""
    def told(*own):
        p = e.party(SimpleNamespace(parcels=[SimpleNamespace(f=SimpleNamespace(data={"owners": list(own)}), src=SimpleNamespace(s={"last_first": True, "comma": "last"}))]))
        return p.kind, [(n.display(), passed(p, n)) for n in p.people]
    assert told("EXAMPLE,JOHN EST", "EXAMPLE,JANE") == ("estate", [("John Example", True), ("Jane Example", False)])
    assert told("EXAMPLE,JANE", "EXAMPLE,JOHN EST") == ("estate", [("Jane Example", False), ("John Example", True)])
    assert told("EXAMPLE,JOHN EST", "%PAUL LAWYER") == ("estate", [("John Example", True)]) and told("EXAMPLE,JOHN EST", "SAMPLE BANK NA") == ("estate", [("John Example", True)])
    assert told("EXAMPLE,JOHN", "EXAMPLE,JANE") == ("person", [("John Example", False), ("Jane Example", False)])


def test_a_home_held_in_a_trust(e):
    """The trustee's number is the owner's. A trust that names nobody gets none, also not the one of whoever lives there."""
    cols = list(HOMES[0])
    e.world.lite.executemany(f"insert into parcels values ({','.join('?' * len(cols))})", [[h[c] for c in cols] for h in (
        home("10-021", "PRETEND PAULA TRUSTEE OF THE PRETEND FAMILY TRUST", "909 WILLOW WAY"), home("10-022", "PRETEND FAMILY TRUST", "911 WILLOW WAY"))])
    table(e.world, "clubs", [dict(n="PRETEND PAULA", tel="(330) 262-6262", street="909 WILLOW WAY", city="SAMPLETON", state="OH", zip="44999", d="2026-01-02"),
                             dict(n="PRETEND PETER", tel="(330) 262-6363", street="911 WILLOW WAY", city="SAMPLETON", state="OH", zip="44999", d="2026-01-02")])
    e.reg.seed(SOURCES + [{**SOURCES[2], "key": "clubs", "url": "https://data.sample.test/resource/clubs.json", "contacts": [{"by": "person", "name": "n", "person": "n", "phone": "tel", "addr": AD, "ref": "n", "as_of": "d", "title": "phone", "name_order": "last"}]}], [LAYER], COUNTIES)
    r = e.lookup({"address": "909 Willow Way, Sampleton, OH 44999"})
    assert r["status"] == "found" and r["owner"]["kind"] == "trust" and "trustee" in r["owner"]["review"]
    assert phones(r)["(330) 262-6262"]["confidence"] == "MEDIUM" and phones(r)["(330) 262-6262"]["first"] == "Paula"
    r = e.lookup({"address": "911 Willow Way, Sampleton, OH 44999"})
    assert r["status"] == "none" and r["owner"]["name"] == "PRETEND FAMILY TRUST" and r["phones"] == []


def test_a_site_that_asks_to_slow_down_is_left_alone(e, monkeypatch):
    """Answer 429: it is asked a little later, and when it wants more time than that, not at all until then. Nobody else is asked in its place."""
    from skiptrace import net
    monkeypatch.setattr(net.time, "sleep", lambda s: None)
    n = lambda: sum("gis.sample.test" in x for x in e.world.asked)
    e.world.down["gis.sample.test"] = lambda: httpx.Response(429, headers={"retry-after": "3600"})
    r = e.lookup({"address": HOME})
    assert r["status"] == "later" and r["phones"] == [] and any("slow down" in a["error"] for a in r["asked"]), r["asked"]
    seen = n()
    e.world.down.clear()
    assert e.lookup({"address": FIRM})["status"] == "later" and n() == seen                      # it answers again, but the hour is not over


def test_the_crm_names_the_owner_where_no_free_list_does(e):
    table(e.world, "clubs", [dict(n="PRETEND PAUL", tel="(330) 262-8181", street="12 HOLLOW RD", city="NOWHERETON", state="OH", zip="44777", d="2026-01-02")])
    e.reg.seed(SOURCES + [{**SOURCES[2], "key": "clubs", "url": "https://data.sample.test/resource/clubs.json", "contacts": [{"by": "person", "name": "n", "person": "n", "phone": "tel", "addr": AD, "ref": "n", "as_of": "d", "title": "phone", "name_order": "last"}]}], [LAYER], COUNTIES)
    home = {"address": "12 Hollow Rd", "city": "Nowhereton", "state": "OH", "zip": "44777", "county": "Nodata"}
    r = e.lookup(home)
    assert r["status"] == "no owner" and r["phones"] == []                                             # nobody knows the owner: nobody is guessed
    r = e.lookup({**home, "crm": {"people": ["Paul Pretend"], "mail": "PO Box 9, Nowhereton, OH 44777"}})
    p = phones(r)["(330) 262-8181"]
    assert (r["outcome"], r["owner"]["name"], p["confidence"], p["first"]) == ("owner from the CRM", "Paul Pretend", "MEDIUM", "Paul") and "PO Box 9" in r["owner"]["mailing"]
    assert not r["owner"]["sure"] and "this is the name the CRM has" in r["owner"]["review"]           # and it is said that no list confirms it
    r = e.lookup({"address": HOME, "crm": {"people": ["Paul Pretend"]}})
    assert r["owner"]["name"] == "EXAMPLE JOHN Q" and r["outcome"] == "owner found"                    # a list that names the owner wins
    r = e.lookup({"address": "606 Elm St, Sampleton, OH 44999", "crm": {"people": ["Paul Pretend"]}})
    assert r["status"] == "several" and not r["owner"]["name"]                                         # two homes share the address: the CRM's name does not settle which
    e.world.down["gis.sample.test"] = 503                                                             # the county does not answer: its last word stays, unless the CRM names somebody else
    r = e.lookup({"address": HOME, "crm": {"people": ["John Example"]}})
    assert r["owner"]["name"] == "EXAMPLE JOHN Q" and "(330) 262-4411" in phones(r)
    r = e.lookup({"address": HOME, "crm": {"people": ["Paul Pretend"], "mail": ""}})
    assert (r["owner"]["name"], r["owner"]["mailing"]) == ("Paul Pretend", "") and "(330) 262-4411" not in phones(r)       # and then John's numbers are not shown as Paul's
    assert phones(r)["(330) 262-8181"]["confidence"] == "UNVERIFIED"                                   # Paul's own number belongs to another address, so nothing ties it to this home


def test_a_relative_and_whoever_shares_the_office_are_not_the_owner(e):
    e.reg.seed(SOURCES + [{"key": "people", "cls": "FileList", "kind": "file", "does": ["contacts"], "name": "Sample register of people", "url": "", "origin": "Sample register", "reliability": 70, "license": "public"}], [LAYER], COUNTIES)
    who = lambda first, last, num, street, zip_, tel: dict(source="people", part="all", state="OH", ref=first, first=first, last=last, number=num, street=street, zip=zip_, phone=tel, as_of="2026-01-01")
    e.reg.get("people").put([who("JANE", "EXAMPLE", "101", "MAPLE ST", "44999", "3302628001"), who("KIM", "STRANGER", "101", "MAPLE ST", "44999", "3302628002"), who("LEE", "OFFICEMATE", "900", "HARBOR BLVD # 4", "33999", "3052628003")], "all")
    r = e.lookup({"address": HOME})
    p = phones(r)["(330) 262-8001"]
    assert (p["fit"], p["confidence"], p["belongs_to"]) == ("household", "UNVERIFIED", "Jane Example") and "No record says the owner uses it" in p["why"]
    assert "(330) 262-8002" not in phones(r)                                                           # another family name at the address: not even shown


def test_a_list_says_which_name_comes_first(e):
    """JAMES THOMAS is Mr. Thomas on one county's list and Mr. James on another's. Where nothing says which, both are asked for."""
    cols = list(HOMES[0])
    e.world.lite.executemany(f"insert into parcels values ({','.join('?' * len(cols))})", [[h[c] for c in cols] for h in (home("10-031", "JAMES THOMAS", "31 WILLOW WAY"), home("10-032", "TESTER LINDA, ROE JANE", "32 WILLOW WAY"))])
    reg = {"key": "people", "cls": "FileList", "kind": "file", "does": ["contacts"], "name": "Sample register of people", "url": "", "origin": "Sample register", "reliability": 70, "license": "public"}
    who = lambda first, last, num, tel, zip_="44999", street="WILLOW WAY": dict(source="people", part="all", state="OH", ref=first, first=first, last=last, number=num, street=street, city="SAMPLETON", zip=zip_, phone=tel, as_of="2026-01-01")

    def ask(line, **habit):
        e.reg.seed(SOURCES + [reg], [{**{k: v for k, v in LAYER.items() if k != "last_first"}, **habit}], COUNTIES)
        e.reg.get("people").put([who("JAMES", "THOMAS", "5", "3302628001", street="LATER ST"), who("THOMAS", "JAMES", "7", "3302628002", street="LATER ST"), who("LINDA", "TESTER", "32", "3302628003"), who("JANE", "ROE", "32", "3302628004")], "all")
        return {n[-4:]: p["confidence"] for n, p in phones(e.lookup({"address": line})).items()}
    first, second = "31 Willow Way, Sampleton, OH 44999", "32 Willow Way, Sampleton, OH 44999"
    assert set(ask(first, last_first=False)) == {"8001"} and set(ask(first)) == {"8001", "8002"}
    assert ask(second, last_first=True, comma="people") == {"8003": "MEDIUM", "8004": "MEDIUM"}


def test_the_voter_list_of_the_town_where_the_tax_bill_goes(e):
    """Voter lists are kept county by county. An owner who lives in another county of the state is on that one."""
    heads = "FIRST,MIDDLE,LAST,ADDRESS,CITY,STATE,ZIP,PHONE,ID,SINCE\n"
    roll = {"key": "rolls", "cls": "CountyLists", "kind": "contact", "does": ["contacts"], "name": "Sample voters", "url": "https://one.sample.test/", "hosts": ["two.sample.test"], "origin": "Sample clerks", "reliability": 80, "license": "public", "cost": "free", "states": ["OH"], "title": "phone the voter gave",
            "files": [{"part": "Sample", "url": "https://one.sample.test/v.csv", "head": 1}, {"part": "Other", "url": "https://two.sample.test/v.csv", "head": 1}], "cols": {"people": ["FIRST", "MIDDLE", "LAST", None], "at": ["ADDRESS", "CITY", "STATE", "ZIP"], "phones": ["PHONE"], "ref": "ID", "date": "SINCE"}}
    e.world.down["one.sample.test"] = lambda: httpx.Response(200, text=heads + "JOHN,Q,EXAMPLE,101 MAPLE ST,SAMPLETON,OH,44999,3302625050,1,01/02/2024\n")
    e.world.down["two.sample.test"] = lambda: httpx.Response(200, text=heads + "MARIA,,PLACEHOLDER,77 FARAWAY LN,OTHERTOWN,OH,44888,3302625151,2,01/02/2024\n")
    e.reg.seed([roll], [LAYER], COUNTIES)
    asked = lambda: [x for x in e.world.asked if "sample.test/v.csv" in x]
    assert phones(e.lookup({"address": HOME}))["(330) 262-5050"]["confidence"] == "MEDIUM" and asked() == ["https://one.sample.test/v.csv"]      # John's bill goes to his home: one list is enough
    p = phones(e.lookup({"address": "303 Pine Rd, Sampleton, OH 44999"}))["(330) 262-5151"]
    assert (p["confidence"], p["first"]) == ("MEDIUM", "Maria") and asked() == ["https://one.sample.test/v.csv", "https://two.sample.test/v.csv"]
    e.world.down["geocoding.geo.census.gov"] = 503                                                    # nobody says which county the other town is in: the home's own list is asked all the same
    r = e.lookup({"address": "303 Pine Rd", "city": "Sampleton", "state": "OH", "zip": "44999", "county": "Sample"})
    assert r["owner"]["name"].startswith("PLACEHOLDER MARIA") and "(330) 262-5151" in phones(r)


def test_the_state_list_helps_when_the_county_has_none(e, monkeypatch):
    monkeypatch.setitem(registry.WHOLE, "OH", ("gis-state",))
    e.reg.seed(SOURCES, [LAYER, {**LAYER, "key": "gis-state", "name": "The whole state", "url": LAYER["url"].replace("/P/", "/STATE/")}], COUNTIES)
    r = e.lookup({"address": "101 Maple St", "city": "Sampleton", "state": "OH", "zip": "44999", "county": "Nodata"})
    assert r["owner"]["name"] == "EXAMPLE JOHN Q" and r["owner"]["records"][0]["source"] == "The whole state"


def test_why_nobody_was_found(e, monkeypatch):
    """No list, a list that does not know the home, and a list that can only be asked by place when the free map does not know the address: three different things to do for the person who asks."""
    home, why = {"address": "101 Maple St", "city": "Sampleton", "state": "OH", "zip": "44999", "county": "Nodata"}, lambda h: e.lookup(h)["outcome"]
    assert why(home) == "no source here"
    monkeypatch.setitem(registry.WHOLE, "OH", ("gis-state",))
    e.reg.seed(SOURCES, [LAYER, {**LAYER, "key": "gis-state", "name": "The whole state", "url": LAYER["url"].replace("/P/", "/STATE/"), "near": True}], COUNTIES)
    assert why({**home, "city": "Nomapville", "zip": "44000"}) == "not on the map" and why({**home, "address": "999 Nowhere St"}) == "not found"


def test_a_list_that_a_new_version_leaves_out(e):
    """Its terms turned out to forbid our use. The next version does not have it any more, and then it is not asked on a computer that knew it either, not even where nobody knows the county."""
    other = {**LAYER, "key": "gis-other", "name": "Another list", "url": LAYER["url"].replace("/P/", "/OTHER/"), "statewide": True}
    on = lambda: {x.key for x in e.reg.parcels("", "OH")[0]}
    e.reg.seed(SOURCES, [LAYER, other], COUNTIES)
    assert on() == {"gis-other"}
    for _ in range(2):                                                                                  # every start of the program reads the lists
        e.reg.seed(SOURCES, [LAYER], COUNTIES)
        assert on() == set()
    e.reg.seed(SOURCES, [LAYER, other], COUNTIES)                                                     # and back again
    assert on() == {"gis-other"}
    with e.db() as s:
        s.scalar(select(Source).where(Source.key == "gis-other")).enabled = 0                         # the team switched it off
        s.commit()
    for lists in ([LAYER], [LAYER, other]):
        e.reg.seed(SOURCES, lists, COUNTIES)
        assert on() == set()


def test_a_silent_map_is_not_an_unknown_home(e, monkeypatch):
    monkeypatch.setitem(registry.WHOLE, "OH", ("gis-state",))
    e.reg.seed(SOURCES, [LAYER, {**LAYER, "key": "gis-state", "name": "The whole state", "url": LAYER["url"].replace("/P/", "/STATE/"), "near": True}], COUNTIES)
    e.world.down["geocoding.geo.census.gov"] = 503
    assert e.lookup({"address": "101 Maple St", "city": "Sampleton", "state": "OH", "zip": "44999", "county": "Nodata"})["outcome"] == "source did not answer"


def test_an_old_list_gets_a_second_opinion(e, monkeypatch):
    """The county's copy is of 2020, so the state's own list is asked too. A list of this year is enough on its own."""
    monkeypatch.setitem(registry.WHOLE, "OH", ("gis-state",))
    state, layer = lambda: sum("/STATE/" in x for x in e.world.asked), {**LAYER, "cols": {k: v for k, v in LAYER["cols"].items() if k != "asof"}}
    for as_of, asked in (("2020-03", True), (date.today().isoformat()[:7], False)):
        e.world.asked.clear()
        e.reg.seed(SOURCES, [{**layer, "as_of": as_of}, {**layer, "key": "gis-state", "name": "The whole state", "url": LAYER["url"].replace("/P/", "/STATE/"), "as_of": date.today().isoformat()[:7]}], COUNTIES)
        r = e.lookup({"address": "101 Maple St", "city": "Sampleton", "state": "OH", "zip": "44999", "county": "Sample"})
        assert r["owner"]["name"] == "EXAMPLE JOHN Q" and bool(state()) == asked, as_of


def test_one_slow_office_does_not_hold_up_the_rest(e):
    free = threading.Event()                                          # the slow office answers only when it is let go, so the speed of the computer decides nothing here

    class Src:
        def __init__(self, key, sec):
            self.key, self.name, self.sec = key, key, sec

        def contacts(self, a):
            free.wait(self.sec)
            return [self.key]
    case = Case(Ask(), "")
    fast, slow = Src("fast", 0), Src("slow", 60)
    out = e._ask_all(case, [(slow, slow.contacts, None), (fast, fast.contacts, None)], 2)
    free.set()
    assert [(s.key, r) for s, r in out] == [("slow", []), ("fast", ["fast"])]
    assert case.errors == ["slow: no answer within 2 seconds"] and [a["error"] for a in case.asked if a["key"] == "fast"] == [""]


# ------------------------------------------------------------------ what a number is called
def claim(**k):
    return {"match": "same", "match_score": 90, "origin": "Office A", "as_of": "2026-01-01", "role": "self", "crm": False, "named": "JOHN EXAMPLE", "why": [], **k}


OTHER = [{"name": "STRANGER KIM", "as_of": "2026-05-05", "origin": "Office B"}]


@pytest.mark.parametrize("want,claims,others,mark", [
    ("VERIFIED", [], (), "correct"),
    ("HIGH", [claim(), claim(origin="Office B")], (), ""),
    ("MEDIUM", [claim()], (), ""),
    ("MEDIUM", [claim(), claim(as_of="2025-01-01")], (), ""),                       # the same office twice is one office
    ("MEDIUM", [claim(), claim(origin="Office B", role="agent")], (), ""),
    ("MEDIUM", [claim(as_of="")], (), ""),
    ("LOW", [claim(as_of="2011-01-01")], (), ""),
    ("LOW", [claim(role="office")], (), ""),
    ("LOW", [claim(role="agent")], (), ""),
    ("LOW", [claim(doubt="nobody knows how old it is", as_of="")], (), ""),
    ("MEDIUM", [claim(doubt="nobody knows how old it is"), claim()], (), ""),       # the same office has it in a better list as well
    ("HIGH", [claim(doubt="nobody knows how old it is"), claim(origin="Office B")], (), ""),
    ("LOW", [claim(), claim(origin="Office B")], OTHER, ""),
    ("LOW", [claim(match="review", match_score=66)], (), ""),
    ("LOW", [claim()], (), "shared"),
    ("UNVERIFIED", [claim(match="review", match_score=55)], (), ""),
    ("UNVERIFIED", [claim(match="review", match_score=60, why=["different middle names (Q, R)"])], (), ""),
    ("UNVERIFIED", [claim(match="review", match_score=60, why=["Jr against Sr"])], (), ""),
    ("LOW", [claim(match="home", match_score=50, named="LEE OTHERMAN")], (), ""),   # the register's own line for this home, under another name
    ("LOW", [claim(match="home", match_score=50, named="")], (), ""),
    ("LOW", [claim(match="home", match_score=50, role="manager"), claim(match="review", match_score=55)], (), ""),
    ("MEDIUM", [claim(match="home", match_score=50, named=""), claim()], (), ""),
    ("UNVERIFIED", [claim(match="home", match_score=50)], (), "wrong_person"),
    ("UNVERIFIED", [claim(match="household")], (), ""),
    ("UNVERIFIED", [claim(match="nearby")], (), ""),
    ("UNVERIFIED", [claim(match="different", crm=True)], (), ""),
    ("UNVERIFIED", [claim()], (), "incorrect"),
    ("UNVERIFIED", [claim()], (), "wrong_person"),
    ("UNVERIFIED", [claim()], (), "disconnected"),
])
def test_grades(want, claims, others, mark):
    g, why = scoring.grade("phone", claims, {"ok": True}, others, mark)
    assert g == want and why


@pytest.mark.parametrize("want,line,claims,others", [
    ("MEDIUM", scoring.MOBILE, [claim(as_of="2011-01-01", lasts=1)], ()),            # people keep a mobile number
    ("MEDIUM", scoring.MOBILE, [claim(as_of="2010-01-01"), claim(as_of="2011-01-01", lasts=1)], ()),
    ("LOW", scoring.MOBILE, [claim(as_of="2011-01-01")], ()),                        # a list whose old mobile numbers nobody tested
    ("LOW", scoring.LANDLINE, [claim(as_of="2011-01-01", lasts=1)], ()),
    ("LOW", "", [claim(as_of="2011-01-01", lasts=1)], ()),
    ("LOW", scoring.MOBILE, [claim(as_of="2011-01-01", lasts=1, role="office")], ()),
    ("LOW", scoring.MOBILE, [claim(as_of="2011-01-01", lasts=1)], OTHER),
])
def test_old_mobile_numbers(want, line, claims, others):
    g, why = scoring.grade("phone", claims, {"ok": True, "line": line}, others)
    assert g == want and why.endswith("years old, but people keep a mobile number") == (want == "MEDIUM")


def test_what_the_kind_of_line_does_to_the_points():
    """Of two numbers from the same record the mobile one goes first, and its age costs next to nothing."""
    new, old = "2026-06-01", "2012-06-01"
    points = lambda line, day: scoring.contact("phone", [claim(as_of=day, reliability=80, source="Office A")], {"ok": True, "line": line})["value"]
    assert points(scoring.MOBILE, new) == points("", new) > points("", old) == points(scoring.LANDLINE, old) == points(scoring.LANDLINE, new)
    assert 0 <= points(scoring.MOBILE, new) - points(scoring.MOBILE, old) <= 2
    said = [scoring.lasting(day, line) for line in (scoring.MOBILE, scoring.LANDLINE, "") for day in (new, "2020-06-01", old)]
    assert [re.search(r"(\d+) of 100 (.+) this old", x).groups() for x in said] == [(n, w) for w, v in (("mobile numbers", "86 81 80"), ("landlines", "64 58 59"), ("numbers", "85 79 72")) for n in v.split()]
    assert scoring.lasting("", scoring.MOBILE) == ""


def test_a_number_that_cannot_exist():
    assert scoring.grade("phone", [claim()], {"ok": False, "why": "too short"})[0] == "UNVERIFIED"


# ------------------------------------------------------------------ what the team found out
def test_marks(d):
    r = d("POST", "/api/skiptrace/lookup", json={"address": HOME})
    pid = r["property"]["id"]
    say = lambda mark, value="(330) 262-4411", status=200, who="key-maker": d("POST", "/api/skiptrace/mark", who, status, json={"property": pid, "kind": "phone", "value": value, "mark": mark})
    assert phones(say("correct"))["(330) 262-4411"]["confidence"] == "VERIFIED"
    out = say("incorrect")
    assert "(330) 262-4411" not in phones(out) and [(x["shown"], x["confidence"], x["mark"]) for x in out["ruled_out"]] == [("(330) 262-4411", "UNVERIFIED", "incorrect")]
    again = d("POST", "/api/skiptrace/lookup", json={"address": HOME})
    assert "(330) 262-4411" not in phones(again) and again["ruled_out"]                                 # a new search does not bring it back
    assert phones(say("none"))["(330) 262-4411"]["confidence"] == "MEDIUM"
    assert phones(say("shared"))["(330) 262-4411"]["confidence"] == "LOW"
    say("review")
    m = d("GET", "/api/skiptrace/marks")
    assert m["total"] == 1 and m["rows"][0]["address"].startswith("101 MAPLE ST") and m["rows"][0]["by"] == "Max"
    say("disconnected")
    assert d("GET", "/api/skiptrace/marks")["total"] == 0
    assert "not one of the numbers" in say("correct", "(330) 262-0000", 400)["error"] and "Say what you found out" in say("maybe", status=400)["error"]
    say("correct", status=403, who="key-viewer")
    with d.e.db() as s:
        assert len(s.scalars(select(Mark)).all()) == 6                                                  # every ruling is kept


def test_a_dead_number_is_dead_everywhere(e):
    r = e.lookup({"address": "303 Pine Rd, Sampleton, OH 44999"})
    n = next(iter(r["phones"]))
    e.mark(r["property"]["id"], "phone", n["value"], "disconnected", "Max")
    e.world.lite.execute("update permits set street = '101 MAPLE ST', city = 'SAMPLETON', zip = '44999', person = 'EXAMPLE JOHN Q' where lic = 'P5'")
    r = e.lookup({"address": HOME})
    assert "(330) 262-3030" in {x["shown"] for x in r["ruled_out"]} and "(330) 262-3030" not in phones(r)


def test_what_the_crm_already_knows(e):
    crm = {"phones": ["(330) 262-0001"], "contacts": [{"phone": "(330) 262-0001", "name": "", "verdict": "wrong", "source": "typed in", "date": "2026-12-01"}]}
    r = e.lookup({"address": HOME, "lead_id": "1001", "crm": crm})
    assert [(x["shown"], x["mark"]) for x in r["ruled_out"]] == [("(330) 262-0001", "incorrect")]
    r = e.lookup({"address": HOME, "lead_id": "1001", "crm": {**crm, "contacts": [{**crm["contacts"][0], "verdict": "owner"}]}})
    assert phones(r)["(330) 262-0001"]["confidence"] == "VERIFIED"


# ------------------------------------------------------------------ typed by hand
@pytest.mark.parametrize("line", ["101 Maple St, Sampleton, OH 44999", "101 maple street sampleton oh 44999", "101 Maple St, Sampleton, Ohio", "101 Maple St, Sampleton, OH, USA"])
def test_typed_addresses(e, line):
    assert e.lookup(lookup.clean_line({"address": line}))["owner"]["name"] == "EXAMPLE JOHN Q"


@pytest.mark.parametrize("b,words", [({}, "Type the home's address"), ({"address": "  "}, "Type the home's address"), ({"address": "101 Maple St"}, "Add the state"), ({"address": "Maple St, Sampleton, OH"}, "house number"),
                                     ({"address": "1 A St, X, OH\n2 B St, X, OH"}, "one address at a time"), ({"address": "1 " + "A" * 220}, "too long")])
def test_bad_addresses(d, b, words):
    assert words in d("POST", "/api/skiptrace/lookup", status=400, json=b)["error"]


# ------------------------------------------------------------------ how a register is read
def ask_table(spec, rows, a):
    sent = []

    def web(r):
        sent.append(dict(r.url.params))
        if "records" in str(spec.get("type")) or spec["type"] == "ckan":
            return httpx.Response(200, json={"success": True, "result": {"records": rows}})
        return httpx.Response(200, json={"features": [{"attributes": x} for x in rows]} if spec["type"] == "arcgis" else rows)
    c = Client(gap=0, timeout=5, transport=httpx.MockTransport(web))
    c.gaps.clear()
    return Table({"key": "t", "name": "T", "url": "https://t.test/resource/t.json", **spec}, c), sent


JOHN = Ask(make_addr("101 Maple St", "Sampleton", "OH", "04499"), person=Name("JOHN", "", "OBRIEN"), places=[make_addr("PO Box 7", "Othertown", "OH", "44888")])


def test_the_federal_company_list():
    row = {"LEGAL_NAME": "SAMPLE HAULING LLC", "COMPANY_OFFICER_1": "JOHN OBRIEN", "COMPANY_OFFICER_2": "MARY SAMPLE", "PHONE": "3302624411", "CELL_PHONE": "3302624412", "EMAIL_ADDRESS": "J@SAMPLE.TEST", "PHY_STREET": "101 MAPLE ST", "PHY_CITY": "SAMPLETON", "PHY_STATE": "OH", "PHY_ZIP": "04499-1234",
           "CARRIER_MAILING_STREET": "", "CARRIER_MAILING_CITY": "", "CARRIER_MAILING_STATE": "", "CARRIER_MAILING_ZIP": "", "MCS150_DATE": "20240501", "ADD_DATE": "20100203", "STATUS_CODE": "I", "DOT_NUMBER": "1"}
    import json
    spec = next(x for x in json.loads(data_file("sources.json").read_text(encoding="utf-8")) if x["key"] == "us-dot")
    t, sent = ask_table(spec, [row], JOHN)
    f = t.contacts(JOHN)
    assert [(x.data["phone"], x.data["email"]) for x in f] == [("3302624411", "J@SAMPLE.TEST"), ("3302624412", "")] and f[0].as_of == "2024-05-01"
    assert [x.data["line_type"] for x in f] == ["", "mobile"]                                          # the owner wrote the second one down as a cell phone
    assert f[0].data["named"] == "JOHN OBRIEN & MARY SAMPLE" and f[0].data["org"] == "SAMPLE HAULING LLC" and f[0].data["address"].key == JOHN.addr.key
    assert f[0].data["title"].endswith("on file since 2010, not active any more")
    q = sent[0]["sql"]
    assert q.startswith('SELECT * FROM "0316abfd') and 'upper("COMPANY_OFFICER_1") like \'%O%BRIEN%\'' in q and '"PHY_ZIP" like \'%04499%\'' in q and '"CARRIER_MAILING_ZIP" like \'%44888%\'' in q and len(sent) == 1
    assert len(t.by_phone("3302624412")) == 1 and '"CELL_PHONE" in (\'3302624412\'' in sent[-1]["sql"]


def test_addresses_and_names_as_registers_write_them():
    spec = {"type": "socrata", "home_state": "OH", "contacts": [{"by": "person", "name": "who", "person": "who", "cut": r"\s+-\s+[^-]*$", "phone": "tel", "addrs": [["@mail"], ["street", "=Sampleton", None, None]], "since": "begun", "title": "licence"}]}
    t, sent = ask_table(spec, [{"who": "O'BRIEN, JOHN - Managing Member", "tel": "(330)262-4411", "mail": "PO Box 7, Othertown, OH", "street": "101 MAPLE ST", "begun": "2019-02-03T00:00:00"}], JOHN)
    d = t.contacts(JOHN)[0].data
    assert d["named"] == "O'BRIEN, JOHN" and [x.line() for x in [d["address"], *d["more"]]] == ["PO BOX 7, OTHERTOWN, OH", "101 MAPLE ST, SAMPLETON, OH"] and d["title"] == "licence, on file since 2019"
    assert sent[0]["$where"] == "upper(who) like '%O%BRIEN%' AND upper(who) like '%JOH%'"


def test_a_whole_address_in_one_field_of_two_lines(e):
    """Texas writes its notaries like this. There is an email and no phone, and only people from the owner's own town are asked for."""
    table(e.world, "notaries", [dict(no="1", first="Johnny", last="Example", at="101 Maple Street\nSampleton, OH 44999", mail="john@example.com", since="10/18/2024"), dict(no="2", first="John", last="Example", at="C/O Somebody\n9 Distant St\nFarville, OH 43999", mail="other@example.com", since="10/18/2024"),
                                dict(no="3", first="Kim", last="Stranger", at="101 Maple St\nSampleton, OH 44999", mail="kim@example.com", since="10/18/2024")])
    same = dict(first="first", last="last", zips=["at"], email="mail", addr=["@at"], as_of="since", ref="no", title="email on a notary commission")
    e.reg.seed(SOURCES + [{**SOURCES[2], "key": "notaries", "name": "Sample notaries", "url": "https://data.sample.test/resource/notaries.json", "contacts": [{"by": "person", **same}, {"by": "address", "site": "@at", **same}]}], [LAYER], COUNTIES)
    r = e.lookup({"address": HOME})
    assert [(x["shown"], x["confidence"], x["record_date"]) for x in r["emails"]] == [("john@example.com", "MEDIUM", "2024-10-18")]
    asked = [x for x in e.world.asked if "notaries.json" in x]
    assert len(asked) == 2 and all("44999" in x for x in asked)


def test_zip_kept_as_a_number_and_a_last_name_with_an_apostrophe():
    spec = {"type": "arcgis", "url": "https://t.test/0", "contacts": [{"by": "person", "first": "F", "last": "L", "phone": "P", "zips": ["Z"], "zip_number": 1}]}
    t, sent = ask_table(spec, [{"F": "John", "L": "O'Brien", "P": 3302624411, "Z": 4499}], JOHN)
    assert t.contacts(JOHN)[0].data["phone"] == "3302624411"
    assert sent[0]["where"] == "upper(L) in ('OBRIEN', 'O''BRIEN', 'O BRIEN') AND upper(F) like 'JOH%' AND (Z in (4499, 44888))"


def test_a_register_that_names_the_owner_of_this_very_home(tmp_path, db_url):
    """A rental licence for the home gives the owner's phone, also when the owner is a company and a person signed for it. A licence from before the last sale does not count."""
    w = World()
    table(w, "rentals", [dict(site="202 OAK AVE", who="DREW MANAGERSON", tel="3052627000", street="1 ANYWHERE LN", city="ELSEWHERE", state="FL", zip="33999", issued="2026-09-01"),
                         dict(site="204 OAK AVE", who="PAST LANDLORD", tel="3052627001", street="2 ANYWHERE LN", city="ELSEWHERE", state="FL", zip="33999", issued="2018-01-01")])
    e = engine(tmp_path, w, db_url)
    reg = {"key": "rentals", "cls": "Table", "type": "socrata", "kind": "contact", "does": ["contacts"], "name": "Sample rental licences", "url": "https://data.sample.test/resource/rentals.json", "origin": "City of Sampleton", "reliability": 80, "license": "open", "cost": "free", "states": ["OH"], "fips": ["39999"],
           "contacts": [{"by": "address", "site": "site", "name": "who", "person": "who", "phone": "tel", "addr": AD, "as_of": "issued", "title": "owner on the rental licence", "says_owner": 1}]}
    e.reg.seed([SOURCES[0], SOURCES[2], reg], [LAYER], COUNTIES)                                          # without the company register, so that only the licence ties the person to the home
    p = phones(e.lookup({"address": FIRM}))["(305) 262-7000"]
    assert p["confidence"] == "MEDIUM" and "names them as its owner" in p["sources"][0]["match"]
    assert "(305) 262-7001" not in phones(e.lookup({"address": "204 Oak Ave, Sampleton, OH 44999"}))
    e.eng.dispose()


def test_heirs_and_several_people_in_one_field():
    from skiptrace.text import parse_owner
    p = parse_owner("LOREN ROBERT A HEIRS OR DEVISEES")
    assert p.kind == "estate" and [n.display() for n in p.people] == ["Robert A Loren"]
    assert parse_line("12 Oak St, Akron, OH").state == "OH"


# ------------------------------------------------------------------ an older database
def test_an_older_database_gets_the_new_columns_and_a_copy_is_kept(tmp_path):
    e = engine(tmp_path)
    pid = e.lookup({"address": HOME})["property"]["id"]
    file = e.eng.url.database
    e.eng.dispose()
    with sqlite3.connect(file) as c:                                              # the way version 1.0.38 made it
        c.execute("drop table contact_mark")
        for col in ("grade", "grade_why", "basis"):
            c.execute(f"alter table score drop column {col}")
    c.close()
    e = engine(tmp_path)
    with e.db() as s:
        rows = s.scalars(select(Score).where(Score.property_id == pid)).all()
        assert rows and all(x.grade == "" and x.basis == {} for x in rows)
    r = lookup.answer(e, pid)
    assert r["owner"]["name"] == "EXAMPLE JOHN Q" and r["phones"] and all(p["confidence"] == "UNVERIFIED" for p in r["phones"])      # an answer from before says nothing about how sure it is
    assert phones(e.lookup({"address": HOME}))["(330) 262-4411"]["confidence"] == "MEDIUM"
    e.eng.dispose()
    old = list(tmp_path.glob("backup-*.db"))
    assert len(old) == 1 and sqlite3.connect(old[0]).execute("select count(*) from score").fetchone()[0] == len(rows)
