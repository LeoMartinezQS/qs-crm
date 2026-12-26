"""Lists whose columns are not what their names say, lists that do not say the town, and the program that looks at a list before it trusts it. Every name, number and address is invented."""
import importlib.util
import re
from datetime import date, timedelta
from pathlib import Path
from types import SimpleNamespace

import httpx
import pytest
from sqlalchemy import select

from skiptrace import scoring
from skiptrace.db import Property, Score, Setting
from skiptrace.engine import Case
from skiptrace.net import SourceError
from skiptrace.sources.arcgis import Layer
from skiptrace.sources.base import Ask, Found
from skiptrace.sources.columns import better, equal, names, person, unit_column
from skiptrace.sources.others import Census, Parcels
from skiptrace.text import make_addr
from test_sources import client

LAST = ["EXAMPLE", "SAMPLE", "TESTER", "SPECIMEN", "FIXTURE", "DUMMY", "PLACEHOLDER", "MOCKUP"]
FIRST = ["JOHN", "MARIA", "DREW", "ANN", "ROBERT", "LEE", "PAT", "ROSA", "KIM"]
ROAD = ["MAPLE ST", "OAK AVE", "PINE RD", "BIRCH CT", "ELM ST"]


def roll(n=60):
    """(last name, first name, home, where the bill goes): every third owner lives somewhere else"""
    out = []
    for i in range(n):
        home = f"{100 + i} {ROAD[i % 5]}"
        bill = (home, "SAMPLETON", "OH", "44999") if i % 3 else (f"PO BOX {i + 1}", "ELSEWHERE", "FL", "33999") if i % 2 else (f"{i + 7} HARBOR BLVD", "OTHERTOWN", "OH", "44888")
        out.append((LAST[i % 8], FIRST[i % 9], home, *bill))
    return out


def rows(make, n=60):
    return [make(i, *x) for i, x in enumerate(roll(n))]


def fix(cols, make, state="OH", **k):
    rr = rows(make, **k)
    return better({"cols": cols, "state": state}, list(rr[0]), rr)


def test_what_is_a_name():
    assert [person(x) for x in ("EXAMPLE, JOHN Q", "SAMPLE HOMES LLC", "EXAMPLE", "22 MAPLE ST", "LR22/000537", "1204")] == ["full", "full", "one", "code", "code", "code"]
    assert names(["EXAMPLE JOHN", "UNKNOWN", "", "EXAMPLE"]) == .5
    assert equal(["12 Oak St", "9 ELM ST", "LOT 4"], ["12 OAK STREET, AKRON", "PO BOX 4", "4 ELM ST"]) == (1.0, 1)


def test_right_columns_stay():
    whole = {"owner": "OWNER", "site": "SITE_ADDRESS", "mail": "MAIL_ADDRESS", "mail_city": "MAIL_CITY", "mail_state": "MAIL_STATE", "mail_zip": "MAIL_ZIP"}
    assert fix(whole, lambda i, last, first, home, m, c, s, z: {"OWNER": f"{last} {first}", "SITE_ADDRESS": home, "MAIL_ADDRESS": m, "MAIL_CITY": c, "MAIL_STATE": s, "MAIL_ZIP": z}) is None


def test_where_the_bill_goes_is_not_the_home():
    cols = {"owner": "OWNER", "site": "ADDRESS1"}
    b = fix(cols, lambda i, last, first, home, m, c, s, z: {"OWNER": f"{last} {first}", "ADDRESS1": m, "CITY": c, "STATE": s, "ZIP": z, "LOC": home})
    assert b["cols"] == {"owner": "OWNER", "site": "LOC", "mail": "ADDRESS1", "mail_city": "CITY", "mail_state": "STATE", "mail_zip": "ZIP"} and b["sure"]
    b = fix(cols, lambda i, last, first, home, m, c, s, z: {"OWNER": f"{last} {first}", "ADDRESS1": m, "CITY": c, "STATE": s, "ZIP": z, "HOUSE_NO": float(home.split()[0]), "STREET_NAME": home.split(" ", 1)[1]})
    assert (b["cols"].get("site"), b["cols"]["num"], b["cols"]["street"]) == (None, "HOUSE_NO", "STREET_NAME")
    b = fix(cols, lambda i, last, first, home, m, c, s, z: {"OWNER": f"{last} {first}", "ADDRESS1": m, "CITY": c, "STATE": s, "ZIP": z, "LEGAL": f"{i} ACRES LOT {i}"})
    assert "site" not in b["cols"] and "no home address" in b["why"]
    b = fix({**cols, "site": "SITUS", "mail": "MAILADDR"}, lambda i, last, first, home, m, c, s, z: {"OWNER": f"{last} {first}", "SITUS": m, "MAILADDR": m, "MAILCITY": c, "MAILSTATE": s, "MAILZIP": z}, n=120)
    assert "site" not in b["cols"] and "no home address" in b["why"]                                                          # the mailing address copied into both
    b = fix({**cols, "site": "SITUS", "mail": "MAILADDR"}, lambda i, last, first, home, m, c, s, z: {"OWNER": f"{last} {first}", "SITUS": home, "MAILADDR": home}, n=120)
    assert b["cols"] == {"owner": "OWNER", "site": "SITUS"}                                                                   # the home address copied into both: where the bill goes stays unknown


def test_whole_home_address_and_street_that_is_the_state():
    b = fix({"owner": "OWNER", "site": "SitusStreetName"}, lambda i, last, first, home, m, c, s, z: {"OWNER": f"{last} {first}", "SitusNumber": home.split()[0], "SitusStreetName": home.split()[1], "SitusFullAddress": home})
    assert b["cols"]["site"] == "SitusFullAddress"
    b = fix({"owner": "OWNER", "num": "SADDNO", "street": "STNAME"}, lambda i, last, first, home, m, c, s, z: {"OWNER": f"{last} {first}", "SADDNO": home.split()[0], "SADDSTNAME": home.split(" ", 1)[1], "STNAME": "NC"}, state="NC")
    assert b["cols"]["street"] == "SADDSTNAME"


def test_direction_and_kind_of_street_in_their_own_columns():
    """100 OAK is east or west, street or avenue. The mail of the owners who live there shows which columns say it."""
    side = lambda i: "EW"[i % 2]
    line = lambda i, last, first, home, m, c, s, z: {"OWNER": f"{last} {first}", "ROLLTYPE": "S", "POOL": "NY"[i % 2], "NO": home.split()[0], "FLAG": side(i // 2), "PFX": side(i), "ROAD": home.split()[1], "KIND": home.split()[2], "STYLE": ("CT", "ST")[i % 2],
                                                     "MAIL_ADDRESS": home.replace(" ", f" {side(i)} ", 1) if m == home else m, "MAIL_CITY": c, "MAIL_STATE": s, "MAIL_ZIP": z}
    cols = {"owner": "OWNER", "num": "NO", "street": "ROAD", "mail": "MAIL_ADDRESS", "mail_city": "MAIL_CITY", "mail_state": "MAIL_STATE", "mail_zip": "MAIL_ZIP"}
    b = fix(cols, line)
    assert b["cols"] == {**cols, "dir": "PFX", "type": "KIND"} and b["sure"]
    y = Layer({**SPEC, "cols": b["cols"]}, None)
    assert [y.site(r).street for r in rows(line)[:3]] == ["100 E MAPLE ST", "101 W OAK AVE", "102 E PINE RD"] and y.site({"NO": "9", "ROAD": "SAMPLE STREET", "KIND": "ST"}).street == "9 SAMPLE ST"
    assert fix(b["cols"], line) is None                                                                # and nothing more to find
    bare = lambda i, last, first, home, *m: {"OWNER": f"{last} {first}", "MAIL_ST_TYPE": "DR", "ST_NO": home.split()[0], "ST_DIR": side(i), "ST_NAME": home.split()[1], "ST_TYPE": home.split()[2], "ST_NUM_PREFIX": "N"}
    assert fix({"owner": "OWNER", "num": "ST_NO", "street": "ST_NAME"}, bare)["cols"] == {"owner": "OWNER", "num": "ST_NO", "dir": "ST_DIR", "street": "ST_NAME", "type": "ST_TYPE"}      # no mail to compare with: the names of the columns say it


def test_a_whole_address_without_the_kind_of_street():
    """12 OAK on the line and AVE in a column of its own. Columns that only look right (N for no, the direction to the next corner) are left alone."""
    side = lambda i: "EW"[i % 2]
    line = lambda i, last, first, home, m, c, s, z: {"OWNER": f"{last} {first}", "SITUS": home.rsplit(" ", 1)[0] if i % 3 else home, "SITUS_SUFF": home.split()[-1], "SITUS_DIR": side(i), "CROSS_DIR": side(i // 2), "PRESENTVAL": "NNNNNY"[i % 6], "STYLEDIR": "NS"[i // 2 % 2],
                                                     "MAIL_ADDRESS": home if m == home else m, "MAIL_CITY": c, "MAIL_STATE": s, "MAIL_ZIP": z}
    cols = {"owner": "OWNER", "site": "SITUS", "mail": "MAIL_ADDRESS", "mail_city": "MAIL_CITY", "mail_state": "MAIL_STATE", "mail_zip": "MAIL_ZIP"}
    assert fix(cols, line)["cols"] == {**cols, "type": "SITUS_SUFF", "dir": "SITUS_DIR"}                 # the mail leaves the direction out, and that is no reason against SITUS_DIR
    y = Layer({**SPEC, "cols": {"owner": "OWNER", "site": "SITUS", "type": "KIND", "dir": "PRE", "post": "POST"}}, None)
    read = lambda situs, kind="", pre="", post="": y.site({"SITUS": situs, "KIND": kind, "PRE": pre, "POST": post}).street
    assert [read("12 OAK", "AVE"), read("12 OAK ST", "ST", "N"), read("12 OAK", "AVENUE", "", "NW"), read("12 N OAK ST", "ST", "N"), read("12 OAK CIRN", "CIR")] == ["12 OAK AVE", "12 N OAK ST", "12 OAK AVE NW", "12 N OAK ST", "12 OAK CIR N"]
    assert [read("12 COUNTY ROAD 5", "RD"), read("12 OAK", "77"), read("", "ST", "N")] == ["12 CR 5", "12 OAK", ""]


def test_owner_columns():
    b = fix({"owner": "OWN_FIRST_NAME", "site": "SITUS"}, lambda i, last, first, home, *m: {"OWN_LAST_NAME": last, "OWN_FIRST_NAME": first, "SITUS": home})
    assert (b["cols"]["owner"], b["cols"]["owner_first"], b["sure"]) == ("OWN_LAST_NAME", "OWN_FIRST_NAME", True)
    b = fix({"owner": "OwnerSUBDV", "site": "SITUS"}, lambda i, last, first, home, *m: {"OwnerSUBDV": f"BK{i} PG{i}00", "TAXPAYER": f"{last} {first}", "SITUS": home})
    assert b["cols"]["owner"] == "TAXPAYER" and not b["sure"]
    b = fix({"owner": "OWN_ID", "site": "SITUS"}, lambda i, last, first, home, *m: {"OWN_ID": f"{i}001", "SITUS": home})
    assert b["why"] == ["no owner's name"] and not b["sure"]


class Web:
    """A list of homes that answers like a map layer. It keeps what it was asked."""

    def __init__(self, homes):
        self.homes, self.asked, self.fail = homes, [], 0

    def __call__(self, r):
        p = dict(r.url.params)
        self.asked.append(p)
        if self.fail:
            return httpx.Response(self.fail)
        out = self.homes
        if p["outFields"] == "*":
            out = [] if int(p.get("resultOffset", 0)) else [h for h in out if len(set(map(h.get, p["where"].split(" <> ")))) > 1] if "<>" in p["where"] else out
        elif "LIKE" in p["where"]:
            col, asked = p["where"].split("UPPER(")[1].split(")")[0], re.findall(r"LIKE '([^']+)'", p["where"])
            out = [h for h in out if any(re.fullmatch(re.escape(x).replace("%", ".*"), str(h[col])) for x in asked)]
        elif "=" in p["where"] and p["where"] != "1=1":
            col, v = p["where"].split(" = ")
            out = [h for h in out if str(h[col]) == v.strip("'")]
        if p.get("geometry"):
            x0, y0, x1, y1 = (list(map(float, p["geometry"].split(","))) * 2)[:4]        # a box or a point
            out = [h for h in out if x0 <= h["X"] <= x1 and y0 <= h["Y"] <= y1]
        return httpx.Response(200, json={"features": [{"attributes": h} for h in out[:int(p["resultRecordCount"])]]})


SPEC = {"key": "p-1", "cls": "Parcels", "name": "Sample parcels", "url": "https://gis.test/0", "state": "OH", "cols": {"owner": "OWNER", "apn": "PIN", "site": "ADDRESS1"}}
BILLS = [{"PIN": str(i), "OWNER": f"{last} {first}", "ADDRESS1": m, "CITY": c, "STATE": s, "ZIP": z, "LOC": home, "X": -81.5, "Y": 40.9} for i, (last, first, home, m, c, s, z) in enumerate(roll())]


def ask(street, town="Sampleton", zip_="44999", **k):
    return Ask(make_addr(street, town, "OH", zip_), fips="39999", **k)


def test_a_list_nobody_looked_at_is_looked_at_once(e):
    web = Web(BILLS)
    away = BILLS[6]                                                                    # its owner lives at 13 HARBOR BLVD and gets the bill there
    assert (away["LOC"], away["ADDRESS1"]) == ("106 OAK AVE", "13 HARBOR BLVD")
    f, why = Parcels(SPEC, client(web), e.db).parcel(ask("106 Oak Ave", lat=40.9, lon=-81.5))
    assert [x.data["apn"] for x in f] == ["6"] and f[0].data["mail"].line() == "13 HARBOR BLVD, OTHERTOWN, OH 44888", why
    assert [p["outFields"] == "*" for p in web.asked] == [True, True, False]            # once from the middle of the list, once from its start as it is a short one, then the question itself
    with e.db() as s:
        kept = s.get(Setting, "columns p-1").value
    assert kept["cols"]["site"] == "LOC" and kept["of"] == SPEC["cols"] and "home address" in kept["why"][1] and kept["lines"] == 60
    n = len(web.asked)
    c = Parcels(SPEC, client(web), e.db)                                                # the next start of the program
    assert c.parcel(ask("13 Harbor Blvd", lat=40.9, lon=-81.5))[0] == []                # where the owner lives is not what the owner owns here
    assert all(p["outFields"] != "*" for p in web.asked[n:])
    with e.db() as s:
        s.merge(Setting(key="columns p-1", value={**kept, "at": (date.today() - timedelta(91)).isoformat()}))
        s.commit()
    n = len(web.asked)
    Parcels(SPEC, client(web), e.db).parcel(ask("106 Oak Ave", lat=40.9, lon=-81.5))
    assert web.asked[n]["outFields"] == "*"                                             # looked at again after three months
    n = len(web.asked)
    Parcels({**SPEC, "seen": "2026-12-26"}, client(web), e.db).parcel(ask("106 Oak Ave", lat=40.9, lon=-81.5))
    assert all(p["outFields"] != "*" for p in web.asked[n:])                            # a person has looked at it


def test_a_street_where_everybody_lives_at_home_is_no_copy(e):
    """Every bill of the first 150 lines goes to the home itself, which looks like a mailing address somebody only copied. The list is asked for lines where the two differ."""
    def line(i, bill):
        return {"PIN": str(i), "OWNER": f"{LAST[i % 8]} {FIRST[i % 9]}", "SITUS": f"{100 + i} MAPLE ST", "MAILADD": bill or f"{100 + i} MAPLE ST", "MAILCITY": "SAMPLETON", "MAILSTATE": "OH", "MAILZIP": "44999", "X": -81.5, "Y": 40.9}
    spec = {**SPEC, "cols": {"owner": "OWNER", "apn": "PIN", "site": "SITUS", "mail": "MAILADD", "mail_city": "MAILCITY", "mail_state": "MAILSTATE", "mail_zip": "MAILZIP"}}
    street, others = [line(i, "") for i in range(160)], [line(i, f"{i} HARBOR BLVD") for i in range(160, 180)]
    web = Web(street + others)
    f, _ = Parcels(spec, client(web), e.db).parcel(ask("265 Maple St", lat=40.9, lon=-81.5))
    assert f[0].data["mail"].line() == "165 HARBOR BLVD, SAMPLETON, OH 44999" and [p["where"] for p in web.asked][2] == "MAILADD <> SITUS"
    f, _ = Parcels({**spec, "key": "p-2"}, client(Web(street)), e.db).parcel(ask("105 Maple St", lat=40.9, lon=-81.5))
    assert f[0].data["owners"] == ["DUMMY LEE"] and f[0].data["mail"] is None                      # nobody lives elsewhere in the whole list: that is a copy


def test_no_owner_names_no_use(e):
    web = Web([{**h, "OWNER": f"BK{i} PG{i}00", "TAXPAYER": h["OWNER"]} for i, h in enumerate(BILLS)])
    c = Parcels({**SPEC, "cols": {**SPEC["cols"], "site": "LOC"}}, client(web), e.db)
    f, why = c.parcel(ask("106 Oak Ave", lat=40.9, lon=-81.5))
    assert f == [] and "holds no names" in why and all(p["outFields"] == "*" for p in web.asked)


def test_a_list_without_homes_is_only_asked_by_parcel_number(e):
    web = Web([{k: v for k, v in h.items() if k != "LOC"} for h in BILLS])
    c = Parcels(SPEC, client(web), e.db)
    f, why = c.parcel(ask("13 Harbor Blvd", lat=40.9, lon=-81.5))
    assert f == [] and "does not say where the homes are" in why
    assert [x.data["apn"] for x in c.parcel(ask("106 Oak Ave", apn="6"))[0]] == ["6"]


def test_a_list_that_refuses_is_not_asked_twice(e):
    web = Web(BILLS)
    web.fail = 403
    c = Parcels(SPEC, client(web), e.db)
    with pytest.raises(SourceError):
        c.parcel(ask("106 Oak Ave"))
    assert len(web.asked) == 1
    web.fail = 0
    assert c.parcel(ask("106 Oak Ave", lat=40.9, lon=-81.5))[0]                         # and it is looked at when it answers again


TWINS = [{"PIN": "1", "OWNER": "EXAMPLE JOHN", "SITUS": "12 OAK ST", "X": -81.5, "Y": 40.9}, {"PIN": "2", "OWNER": "TESTER ANN", "SITUS": "12 OAK ST", "X": -81.1, "Y": 40.7}]
PLAIN = {**SPEC, "seen": "2026-12-26", "cols": {"owner": "OWNER", "apn": "PIN", "site": "SITUS"}}


def test_the_same_street_in_two_towns():
    """The list does not say the town. The map does."""
    c = Parcels(PLAIN, client(Web(TWINS)))
    f, why = c.parcel(ask("12 Oak St", lat=40.901, lon=-81.501))
    assert [x.data["owners"] for x in f] == [["EXAMPLE JOHN"]] and why == "address matches"            # as good as a list that names the town
    assert [x.data["owners"] for x in c.parcel(ask("12 Oak St", "Farville", "43999", lat=40.7, lon=-81.1))[0]] == [["TESTER ANN"]]
    f, why = c.parcel(ask("12 Oak St", "Farville", "43999", lat=41.5, lon=-80.5))
    assert f == [], why                                                                                # neither of them, and nobody picks one
    f, why = Parcels(PLAIN, client(Web(TWINS[:1]))).parcel(ask("12 Oak St", "Farville", "43999", lat=41.5, lon=-80.5))
    assert [x.data["owners"] for x in f] == [["EXAMPLE JOHN"]] and "not where the map has this address" in why      # only one on the whole list: kept, and marked as unsure
    f, why = c.parcel(ask("12 Oak St"))
    assert len(f) == 2 and "2 parcels share this address" in why                                       # no map point: nobody picks one


def test_without_a_map_point():
    f, why = Parcels(PLAIN, client(Web(TWINS[:1]))).parcel(ask("12 Oak St"))
    assert len(f) == 1 and "ZIP or city missing" in why                                                # used, and said that the town is missing
    c = Parcels({**PLAIN, "town": True, "cols": {**PLAIN["cols"], "site_zip": "ZIP"}}, client(Web([{**TWINS[0], "ZIP": "44999"}])))
    assert not c.by_map and c.parcel(ask("12 Oak St"))[0] and c.parcel(ask("12 Oak St", "Farville", "43999"))[0] == []  # the list says the town, so it needs no map


def test_what_lies_under_the_map_point():
    """The list spells the street its own way. Or it has another home there, or a record that does not say its address: then nobody is called the owner, because the free map is a house or two off."""
    at = lambda street, **more: Parcels({**PLAIN, "cols": {**PLAIN["cols"], "mail": "MAIL"}}, client(Web([{**TWINS[0], "SITUS": street, "MAIL": None, **more}]))).parcel(ask("12 General Sample Dr", lat=40.9, lon=-81.5))
    assert at("12 GEN SAMPLE DR")[1] == "found under the map point, house number matches"
    for street in ("12 OAK ST", "14 GEN SAMPLE DR", None):
        assert at(street) == ([], "no parcel with this address")
    f, why = at(None, MAIL="12 GENERAL SAMPLE DR")                                                # it lies there and its tax bill goes there
    assert [x.data["owners"] for x in f] == [["EXAMPLE JOHN"]] and "its owner gets mail at this one" in why
    assert at("14 OAK ST", MAIL="12 GENERAL SAMPLE DR")[0] == []                                   # another home of the same owner


def test_the_county_has_another_name_for_the_town():
    """The post office says Sampleton, the county's list says Loudon Township. It is the same home when it lies where the map has it."""
    spec = {**PLAIN, "cols": {**PLAIN["cols"], "site_city": "TOWN"}}
    both = [{**TWINS[0], "TOWN": "LOUDON TOWNSHIP"}, {**TWINS[1], "TOWN": "FARVILLE"}]
    c = Parcels(spec, client(Web(both)))
    assert not c.by_map and c.parcel(ask("12 Oak St")) == ([], "no parcel with this address")                          # without a map nobody can tell
    f, why = c.parcel(ask("12 Oak St", lat=40.901, lon=-81.501))
    assert [x.data["owners"] for x in f] == [["EXAMPLE JOHN"]] and why == "address matches, under another town's name"
    assert c.parcel(ask("12 Oak St", lat=40.93, lon=-81.5))[0] == []                                   # three kilometres away it can be the Oak St of the next town
    twice = Parcels(spec, client(Web([both[0], {**both[0], "PIN": "3", "OWNER": "SAMPLE PAT"}])))
    assert len(twice.parcel(ask("12 Oak St", lat=40.9, lon=-81.5))[0]) == 2                            # two owners there: nobody picks one
    bills = {**spec, "cols": {**spec["cols"], "mail": "MAIL", "mail_zip": "MAILZIP"}}
    look = lambda street, zipc: Parcels(bills, client(Web([{**both[0], "MAIL": street, "MAILZIP": zipc}, both[1]]))).parcel(ask("12 Oak St"))
    f, why = look("12 OAK ST", "44999")                                                                # no map point, but the tax bill goes to this very address
    assert [x.data["owners"] for x in f] == [["EXAMPLE JOHN"]] and why == "address matches, under another town's name, and its owner gets mail there"
    assert look("12 OAK ST", "43999")[0] == look("14 OAK ST", "44999")[0] == look("12 OAK ST", None)[0] == []


def test_town_and_zip_in_the_street_line():
    """As many Texas lists write it: one column with the whole address of the home, one with that of its owner."""
    spec = {**SPEC, "seen": "2026-12-26", "town": True, "cols": {"owner": "OWNER", "apn": "PIN", "site": "SITUS", "mail": "MAILADD"}}
    homes = [{"PIN": "1", "OWNER": "EXAMPLE JOHN", "SITUS": "12 OAK ST SAMPLETON OH 44999", "MAILADD": "7 HARBOR BLVD OTHERTOWN OH 44888"}, {"PIN": "2", "OWNER": "TESTER ANN", "SITUS": "12 OAK ST FARVILLE OH 43999", "MAILADD": "12 OAK ST FARVILLE OH 43999"}]
    f, why = Parcels(spec, client(Web(homes))).parcel(ask("12 Oak St"))
    assert ([x.data["owners"] for x in f], why, f[0].data["mail"].line()) == ([["EXAMPLE JOHN"]], "address matches", "7 HARBOR BLVD, OTHERTOWN, OH 44888")
    assert Parcels(spec, client(Web(homes))).parcel(ask("12 Oak St", "Farville", "43999"))[0][0].data["owners"] == ["TESTER ANN"]
    f, why = Parcels(spec, client(Web([{**homes[0], "SITUS": "12 BROADWAY SAMPLETON 44999"}]))).parcel(ask("12 Broadway"))
    assert len(f) == 1 and why == "address matches"                                                    # nothing says where this street ends but the town that is looked for
    cut = lambda line, town="Sampleton": Parcels(PLAIN, client(Web([{**TWINS[0], "SITUS": line}]))).parcel(ask("12 Oak St", town, ""))
    assert [cut(x)[1] for x in ("12 OAK ST, SAMPLET", "12 OAK ST SAMPL")] == ["address matches"] * 2    # the column is too short for the name of the town
    assert cut("12 OAK ST SAMPLETON", "Sampleton Beach")[0] == cut("12 OAK ST SAMP")[0] == []           # and here it can be another town


def test_a_list_that_only_says_where_the_owners_get_their_mail():
    """It names the owner of a home when somebody with a parcel close to the map point gets mail there. Nobody else is called the owner."""
    spec = {**SPEC, "seen": "2026-12-26", "cols": {"owner": "OWNER", "apn": "PIN", "mail": "MAILADD", "mail_city": "MAILCITY", "mail_zip": "MAILZIP"}}
    lives = {"PIN": "1", "OWNER": "EXAMPLE JOHN", "MAILADD": "12 OAK ST", "MAILCITY": "SAMPLETON", "MAILZIP": "44999", "X": -81.5, "Y": 40.9}
    look = lambda *homes, **at: Parcels(spec, client(Web(list(homes)))).parcel(ask("12 Oak St", **(at or {"lat": 40.901, "lon": -81.501})))
    f, why = look(lives, {**lives, "PIN": "2", "OWNER": "SAMPLE PAT", "MAILADD": "14 OAK ST"})
    assert [x.data["owners"] for x in f] == [["EXAMPLE JOHN"]] and "its owner gets mail at this one" in why
    for homes in ([{**lives, "MAILADD": "12 OAK AVE"}], [{**lives, "Y": 40.95}], [lives, {**lives, "PIN": "3", "OWNER": "TESTER ANN"}]):      # another street, a parcel five kilometres away, two owners with mail at this home
        f, why = look(*homes)
        assert f == [] and "none of them gets it at this address" in why
    assert look(lives, lat=0, lon=0)[0] == []                                                          # no map point


def test_one_street_in_every_way_a_list_writes_it():
    """A lead says 2nd St or Lakeside Dr. A list says 2ND ST, 2 ST or SECOND ST, and LAKE SIDE DR."""
    spec = {**SPEC, "seen": "2026-12-26", "cols": {"owner": "OWNER", "apn": "PIN", "site": "SITUS", "site_city": "TOWN", "mail": "MAILADD", "mail_city": "TOWN"}}
    homes = [{"PIN": x, "OWNER": "EXAMPLE JOHN", "SITUS": x, "MAILADD": x, "TOWN": "SAMPLETON", "X": -81.5, "Y": 40.9} for x in
             ("203 SECOND ST", "204 2 ST", "205 2ND ST", "206 E TWELFTH AVE", "207 MC SAMPLE RD", "208 MCSAMPLE RD", "209 2ND ST", "209 SECOND AVE", "210 COUNTY ROAD 9",
              "211 LAKE SIDE DR", "212 O'SAMPLE ST", "213 SAMPLE'S CT", "214 AVE Z", "215 VLY VW DR", "216 MLK BLVD", "217 CTH H", "218 N ST", "219 E SEVEN MILE", "220 PEBBLE CREEK", "221 \"B\" ST")]
    look = lambda street, spec=spec: [x.data["apn"] for x in Parcels(spec, client(Web(homes))).parcel(ask(street, lat=40.901, lon=-81.501))[0]]
    for street, pin in (("203 2nd St", 0), ("204 Second St", 1), ("205 Second St", 2), ("206 E 12th Ave", 3), ("207 McSample Rd", 4), ("208 McSample Rd", 5), ("209 Second St", 6), ("209 2nd Ave", 7),
                        ("211 Lakeside Dr", 9), ("212 OSample St", 10), ("213 Samples Ct", 11), ("214 Avenue Z", 12), ("215 Valley View Dr", 13), ("216 Martin Luther King Jr Blvd", 14), ("217 County Rd H", 15), ("218 N St", 16), ("219 E 7 Mile Rd", 17), ("220 Pebble Creek Dr", 18), ("221 B St", 19)):
        assert look(street) == [homes[pin]["PIN"]], street
    bills = {**spec, "cols": {k: v for k, v in spec["cols"].items() if not k.startswith("site")}}      # where the owners get their mail is asked the same way
    assert [look(x, bills) for x in ("203 2nd St", "207 McSample Rd", "210 County Rd 9", "210 2nd St")] == [["203 SECOND ST"], ["207 MC SAMPLE RD"], ["210 COUNTY ROAD 9"], []]
    web = Web([])
    Parcels({**spec, "cols": {"owner": "OWNER", "num": "NO", "street": "NAME", "site_city": "TOWN"}}, client(web)).parcel(ask("203 2nd St"))
    assert "NO IN ('203') AND (UPPER(NAME) LIKE '%2%' OR UPPER(NAME) LIKE '%SECOND%')" in [p["where"] for p in web.asked]


class Tower(Web):
    """A list that can be asked for one unit of a building."""

    def __call__(self, r):
        p = dict(r.url.params)
        self.asked.append(p)
        one = re.search(r" AND \(UPPER\(SITUS\) LIKE '12 %(\d+)%'(?: OR UPPER\(DOOR\) LIKE '%\1%')?(?: OR UPPER\(BILL\) LIKE '12 %\1%')?\)", p["where"])
        out = [h for h in self.homes if not one or one[1] in f"{h['SITUS'][3:]} {h['DOOR']} {h.get('BILL')}"]
        return httpx.Response(200, json={"features": [{"attributes": h} for h in out[:int(p["resultRecordCount"])]]})


def test_one_home_of_a_tower():
    """The list says which unit a home is in a column of its own, in its own way, and never gives a whole tower at once."""
    home = lambda i, door: {"PIN": str(i), "OWNER": f"{LAST[i % 8]} {FIRST[i % 9]}", "SITUS": "12 OAK ST", "DOOR": door, "X": -81.5, "Y": 40.9}
    spec, tower = {**PLAIN, "cols": {**PLAIN["cols"], "unit": "DOOR"}}, [home(i, f"Ut {i}") for i in range(1, 601)]

    def look(street, homes, **more):
        f, why = Parcels({**spec, **more}, client(Tower(homes))).parcel(ask(street, lat=40.9, lon=-81.5))
        return [x.data["apn"] for x in f], why
    for more in ({}, {"near": True}):
        found, why = look("12 Oak St Apt 588", tower, **more)
        assert found == ["588"] and why.startswith("address matches"), more
        found, why = look("12 Oak St Apt 1588", tower, **more)                                       # there is no such unit
        assert found == [] and why.startswith("only a different unit"), why
    line = [{**h, "SITUS": f"12 OAK ST {h['PIN']}", "DOOR": ""} for h in tower]                       # the unit stands in the address, and there is no column for it
    assert look("12 Oak St Apt 588", line, cols=PLAIN["cols"]) == (["588"], "address matches")
    assert len(look("12 Oak St", tower)[0]) == 25                                                    # the lead does not say which unit: nobody picks one
    cols, said = {**PLAIN["cols"], "mail": "BILL"}, [{**h, "DOOR": "", "BILL": f"12 OAK ST # {h['PIN']}" if int(h["PIN"]) % 2 else "77 FARAWAY LN"} for h in tower]
    assert look("12 Oak St Apt 587", said, cols=cols) == (["587"], "address matches, and its owner gets mail at this very unit")          # the list never says the unit, but the bill goes there
    assert len(look("12 Oak St Apt 588", said, cols=cols)[0]) == 25                                  # its owner lives somewhere else
    assert look("12 Oak St Apt 5", said[2:3], cols=cols) == ([], "only a different unit 3 against 5")
    cols, text = {**PLAIN["cols"], "legal": "LEGAL"}, lambda *t: [{**home(i, ""), "LEGAL": x} for i, x in enumerate(t, 1)]
    assert look("12 Oak St Unit E7", text("UNIT 7 BLDG A", "UNIT 7 BLDG E", "UNIT 8 BLDG E"), cols=cols) == (["2"], "address matches, and the legal description names this unit")
    for unsure in (("UNIT 7 BLDG A", "UNIT 7 BLDG E", "UNIT 8 BLDG E"), ("LOT 1 SAMPLE HILLS UNIT 7", "LOT 2 SAMPLE HILLS UNIT 7"), ("LOT 1 SAMPLE HILLS UNIT 7", "LOT 2")):
        assert len(look("12 Oak St Unit 7", text(*unsure), cols=cols)[0]) == len(unsure), unsure             # two buildings, or a part of a subdivision
    found, why = look("12 Oak St # 5", [home(1, ""), home(2, "4")])                                  # the hall of the building, and another home
    assert found == ["1", "2"] and why == "2 parcels share this address, and none of them says that it is unit 5"
    assert look("12 Oak St # 5", [home(1, "")])[0] == ["1"]                                          # a list that never says the unit, and only one home there
    hall = {**home(1, ""), "OWNER": "SAMPLE TOWERS CONDO ASSN INC"}
    assert look("12 Oak St # 5", [hall]) == ([], "the list has only the land of the building, which belongs to all its owners, and not unit 5") and look("12 Oak St", [hall])[0] == ["1"]
    assert look("12 Oak St Unit C27", [home(1, "27C"), home(2, "C2"), home(3, None)]) == (["1"], "address matches, unit 27C is also written C27")
    assert look("12 Oak St Unit A1", [home(1, "1A"), home(2, "A-1")]) == (["2"], "address matches")


def test_a_door_that_reads_like_a_direction():
    """12 OAK ST E is Oak Street East, unless the homes at number 12 are A, B, C, D and E."""
    def look(street, *homes):
        f, why = Parcels(PLAIN, client(Web([{**TWINS[0], "PIN": h, "OWNER": f"{h or 'X'}EXAMPLE JOHN", "SITUS": f"12 OAK ST {h}".strip()} for h in homes]))).parcel(ask(street, lat=40.9, lon=-81.5))
        return [x.data["apn"] for x in f], why
    assert look("12 Oak St Unit E", *"ABCDE")[0] == ["E"] and look("12 Oak St Apt N", *"KLMN")[0] == ["N"]
    assert look("12 Oak St E", "E", "")[0] == ["E"] and look("12 Oak St Unit E", "E", "")[1].startswith("2 parcels share")


def test_house_numbers_on_a_grid():
    """Waukesha, Wisconsin: S77W18475 is the number of the house."""
    web = Web([{**TWINS[0], "SITUS": "S77W18475 JANESVILLE RD"}, {**TWINS[0], "PIN": "2", "SITUS": "W184S7700 RACINE AVE"}])
    f, why = Parcels(PLAIN, client(web)).parcel(ask("S77W18475 Janesville Rd", lat=40.9, lon=-81.5))
    assert [x.data["apn"] for x in f] == ["1"] and f[0].data["site"].number == "S77W18475", why


def test_which_column_says_the_unit():
    """UNIT can be the unit, a part of a subdivision, a township, an account or acres. What stands in it tells."""
    def find(houses=True, **cols):
        asked = []

        def lines(where):
            asked.append(f := where.split()[0])
            return [{f: v} for v in cols[f]] if "IS NOT NULL" in where else [{f: None}] if houses and "IS NULL" in where else []
        return unit_column(list(cols), lines), list(dict.fromkeys(asked))
    many = [f"# {i}" for i in range(1, 40)]
    assert find(UNIT=many)[0] == "UNIT" and find(UNIT=["1", "2"] * 20)[0] is None and find(UNIT=["OAK TOWNSHIP"] * 20)[0] is None and find(SITUS_UNIT=["1", "APT 2", "REAR"] * 5)[0] == "SITUS_UNIT"
    assert find(UNIT=many, SITUSAPT=["A", "B", "C"])[0] == "SITUSAPT"                                 # its name says that it is the home's
    assert find(MAIL_UNIT=many, munit=many, TOTAL_UNIT=many, LGL_AREA_UNIT=many, APRLNDUNIT=many, PRIM_UNIT=many, OWNER=many) == (None, [])      # not the owner's own flat, and not a number of units
    assert find(houses=False, UNIT=many)[0] is None and find(houses=False, SITUS_UNIT=many)[0] == "SITUS_UNIT"          # most homes are houses. What every line has is the number of a township
    assert find(UNIT=[str(205400 + i) for i in range(40)])[0] is None                                 # an account


def test_a_date_of_every_line_says_nothing_about_the_list(e):
    """Nothing happened to this home since 2009, and the list is of last week."""
    homes = [{**h, "LAST_EDIT": f"{2009 + i % 15}-0{1 + i % 9}-15"} for i, h in enumerate(BILLS)]
    spec, find = {**SPEC, "edited": "2026-12-20", "cols": {**SPEC["cols"], "site": "LOC", "asof": "LAST_EDIT"}}, lambda s, rows: Parcels(s, client(Web(rows)), e.db).parcel(ask("106 Oak Ave", lat=40.9, lon=-81.5))[0][0].as_of
    assert find(spec, homes) == "2026-12-20"
    with e.db() as s:
        assert s.get(Setting, "columns p-1").value["why"][-1] == "every line has its own date"
    assert find({**spec, "key": "p-2"}, [{**h, "LAST_EDIT": "2019-03-15"} for h in homes]) == "2019-03-15"          # one day for all of them: that is when the list was made
    assert find({**spec, "key": "p-3", "cols": {**spec["cols"], "asof": "TAX_YEAR"}}, [{**h, "TAX_YEAR": 2010 + i % 15} for i, h in enumerate(homes)]) == "2016"
    assert find({**spec, "key": "p-4", "seen": "2026-12-26", "as_of": "2020-02-02", "cols": {**SPEC["cols"], "site": "LOC"}}, homes) == "2020-02-02"          # its newest line is much older than the last touch of the list


def test_a_list_that_is_sold_is_not_used(e):
    """A list nobody looked at turns out to be a product that somebody bought."""
    web = Web([{**h, "parcelnumb": h["PIN"], "saddno": h["LOC"].split()[0]} for h in BILLS])
    c = Parcels({**SPEC, "cols": {**SPEC["cols"], "site": "LOC"}}, client(web), e.db)
    f, why = c.parcel(ask("106 Oak Ave", lat=40.9, lon=-81.5))
    assert f == [] and why.startswith("this list is a product that Regrid sells") and all(p["outFields"] == "*" for p in web.asked)
    c = Parcels({**SPEC, "cols": {**SPEC["cols"], "site": "LOC"}}, client(web), e.db)                 # and the next start of the program knows it
    n = len(web.asked)
    assert "Regrid" in c.parcel(ask("106 Oak Ave", lat=40.9, lon=-81.5))[1] and len(web.asked) == n


def test_what_the_audit_keeps():
    """tools/audit.py: a list without home addresses stays when it says where the owners get their mail, and goes when it does not."""
    m = importlib.util.spec_from_file_location("list_audit", Path(__file__).resolve().parents[1] / "tools" / "audit.py")
    audit = importlib.util.module_from_spec(m)
    m.loader.exec_module(audit)
    spec = {"key": "p", "url": "https://gis.test/0", "state": "OH", "cols": {"owner": "OWNER", "site": "ADDRESS1"}}
    line = lambda i, last, first, home, mail, c, s, z: {"OWNER": f"{last} {first}", "ADDRESS1": mail, "CITY": c, "STATE": s, "ZIP": z, "LEGAL": f"{i} ACRES LOT {i}"}
    rr = rows(line)
    kept = audit.entry(spec, list(rr[0]), rr)[0]
    assert "drop" not in kept and kept["cols"]["mail"] == "ADDRESS1" and not kept["cols"].get("site")
    rr = [{**r, "ADDRESS1": f"PO BOX {i + 1}"} for i, r in enumerate(rr)]
    assert audit.entry(spec, list(rr[0]), rr)[0].get("drop") == audit.NO_HOME


def test_the_state_list_looks_wider_when_nothing_is_close():
    spec = {**PLAIN, "near": True}
    f, why = Parcels(spec, client(Web([{**TWINS[0], "Y": 40.906}]))).parcel(ask("12 Oak St", lat=40.9, lon=-81.5))         # 670 metres off
    assert [x.data["owners"] for x in f] == [["EXAMPLE JOHN"]] and "address matches" in why
    assert Parcels(spec, client(Web([{**TWINS[0], "Y": 40.93}]))).parcel(ask("12 Oak St", lat=40.9, lon=-81.5))[0] == []
    assert Parcels(spec, client(Web([{**TWINS[0], "SITUS": "14 OAK ST"}]))).parcel(ask("12 Oak St", lat=40.9, lon=-81.5))[0] == []


def test_owner_in_two_columns():
    web = Web([{"PIN": "1", "LAST": "EXAMPLE", "FIRST": "JOHN & MARIA", "SITUS": "12 OAK ST", "X": -81.5, "Y": 40.9}, {"PIN": "2", "LAST": "SAMPLE HOMES LLC", "FIRST": None, "SITUS": "14 OAK ST", "X": -81.5, "Y": 40.9}])
    c = Parcels({**PLAIN, "cols": {"owner": "LAST", "owner_first": "FIRST", "apn": "PIN", "site": "SITUS"}}, client(web))
    assert [c.parcel(ask(a, lat=40.9, lon=-81.5))[0][0].data["owners"] for a in ("12 Oak St", "14 Oak St")] == [["EXAMPLE, JOHN & MARIA"], ["SAMPLE HOMES LLC"]]
    c.layer.by_owner("Example John")
    assert web.asked[-1]["where"] == "(UPPER(LAST) LIKE '%EXAMPLE%' OR UPPER(FIRST) LIKE '%EXAMPLE%') AND (UPPER(LAST) LIKE '%JOHN%' OR UPPER(FIRST) LIKE '%JOHN%')"


def test_the_map_is_asked_once(e):
    """The Sample County list says the town. Where a list does not, the map is asked before it, and only once."""
    points = lambda: sum("geocoding" in a for a in e.world.asked)
    home = {"address": "101 Maple St", "city": "Sampleton", "state": "OH", "zip": "44999", "county": "Sample"}
    assert e.look(home, quick=True).parcels and points() == 0
    e.reg.get("gis-sample").layer.s["town"] = False
    e.world.asked.clear()
    case = e.look({**home, "address": "999 Nowhere St"}, quick=True)
    assert not case.parcels and points() == 1


def test_a_hit_that_can_be_another_home_never_wins(e):
    """Two lists know this street and number. One has it somewhere else than the map, the other has it here, under another owner."""
    def lst(key, who, how):
        row = {"owners": [who], "apn": key, "how": how, "mail": None, "sale_date": "", "dated": False}
        return SimpleNamespace(key=key, name=key, origin="Sample County", s={}, by_map=False, parcel=lambda a: ([Found("parcel", row, key, "", "2026", row)], how))
    far, near = "the street and the house number match, but not where the map has this address", "address matches"

    def owners(*lists, quick=False):
        c = Case(ask("12 Oak St"), "12 Oak St", "", {}, quick=quick)
        e._parcel(c, [lst(*x) for x in lists])
        return [g.f.data["owners"][0] for g in c.parcels], c.how
    a, b, c = ("a", "TESTER ANN", far), ("b", "EXAMPLE JOHN", near), ("c", "SAMPLE PAT", far)
    for quick in (False, True):
        assert owners(a, b, c, quick=quick) == (["EXAMPLE JOHN"], near) and owners(c, b, b, quick=quick) == (["EXAMPLE JOHN", "EXAMPLE JOHN"], near)
        assert owners(a, c, quick=quick) == (["TESTER ANN", "SAMPLE PAT"], far)                            # nothing better: kept, and marked
    r = {"name": "TESTER ANN", "origin": "county", "source": "a", "reliability": 90, "as_of": date.today().isoformat(), "stance": "agrees"}
    say = lambda how: (scoring.owner([{**r, "how": how}])["band"], scoring.owner([{**r, "how": how}])["why"][1]["text"])
    assert say("far") == ("uncertain", far) and say("close")[0] == say("exact")[0] == "probable"
    assert [e._tie({"how": w}) for w in (far, near, "address matches, under another town's name", "found under the map point, house number matches", "parcel number matches")] == ["far", "exact", "close", "close", "apn"]


def test_a_number_is_only_as_good_as_the_owner(e):
    """John Q's number comes from a record at this very home. It stays good when nobody is sure about the owner, but not when a newer record names somebody else, and not when the record is from another address."""
    pid = e.research({"address": "101 Maple St", "city": "Sampleton", "state": "OH", "zip": "44999", "county": "Sample"})["property_id"]
    with e.db() as s:
        p = s.get(Property, pid)
        own, x = s.scalar(select(Score).where(Score.property_id == pid, Score.kind == "owner")), s.scalar(select(Score).where(Score.property_id == pid, Score.subject == "+13302624411"))
        assert (own.band in ("verified", "probable"), x.grade) == (True, "MEDIUM")

        def grade(band, at=None):
            own.band = band
            if at:
                x.basis = {**x.basis, "claims": [{**c, "at": at} for c in x.basis["claims"]]}
            s.flush()
            e._grade(s, p, x)
            return x.grade, x.grade_why
        assert grade("uncertain")[0] == "MEDIUM"
        assert grade("conflicting") == ("LOW", "it is this person's, but another record names somebody else as the owner of this home")
        assert grade("uncertain", "77 FARAWAY LN, OTHERTOWN, OH 44888") == ("LOW", "it is this person's, but it is not sure that this person owns the home")
        assert grade("probable")[0] == "MEDIUM"


def test_the_map_service_is_left_alone_when_it_is_silent():
    asked = []
    c = Census(client(lambda r: asked.append(1) or httpx.Response(500)))
    for _ in range(5):
        with pytest.raises(SourceError):
            c.find("12 Oak St, Sampleton, OH 44999", quick=True)
    assert len(asked) == 3
    c.until = 0                                                                                        # ten minutes later
    c.http = client(lambda r: httpx.Response(200, json={"result": {"addressMatches": []}}))
    assert c.find("12 Oak St, Sampleton, OH 44999") is None and c.silent == 0


def test_the_later_record_decides(e):
    """Two lists name different owners. What counts is from when their data are, and never the day somebody put a copy online."""
    def lst(key, who, as_of="", dated=True, sale=""):
        row = {"owners": [who], "apn": key, "how": "address matches", "mail": None, "sale_date": sale, "dated": dated}
        return SimpleNamespace(key=key, name=key, origin="Sample County", s={}, by_map=False, parcel=lambda a: ([Found("parcel", row, key, "", as_of, row)], "address matches"))

    def first(*lists):
        c = Case(ask("12 Oak St"), "12 Oak St", "", {}, quick=True)
        e._parcel(c, [lst(*x) for x in lists])
        return c.parcels[0].f.data["owners"][0]
    ann, john = "TESTER ANN", "EXAMPLE JOHN"
    assert first(("a", ann, "2020-03"), ("b", john, "2026-04")) == john and first(("a", ann, "2026-04"), ("b", john, "2020-03")) == ann
    assert first(("a", ann, "2024"), ("b", john, "2024-10")) == ann                                    # both of 2024: the better list stays first
    assert first(("a", ann, "2024-05"), ("b", john, "2026-04", False)) == ann                          # touched in 2026. From when its data are, nobody knows
    assert first(("a", ann, "2026-04", False, "2015-06-01"), ("b", john, "2024-02", True, "2023-05-09")) == john          # sold in 2023, and list a does not know it
    assert first(("a", ann, "2026-04", True, "2015-06-01"), ("b", john, "2023-02", True, "2022-05-09")) == ann          # list a is from well after that sale and still names her
    assert first(("a", ann, "2020-03"), ("b", john, "2026-04", False, "2024-05-09")) == john and first(("a", ann, "2024-03"), ("b", john, "2026-04", False, "2019-05-09")) == ann
    assert first(("a", "EXAMPLE JOHN Q", "2020-03"), ("b", john, "2026-04")) == "EXAMPLE JOHN Q"      # the same owner


def test_how_old_a_list_is():
    """tools/list_dates.py reads it off the newest sales, tools/build_registry.py off the name of a copy."""
    def tool(name):
        m = importlib.util.spec_from_file_location("list_" + name, Path(__file__).resolve().parents[1] / "tools" / f"{name}.py")
        t = importlib.util.module_from_spec(m)
        m.loader.exec_module(t)
        return t
    new, today = tool("list_dates").newest, date(2026, 12, 26)
    say = lambda homes, **sold: new(lambda y: sold.get(f"y{y}", 0), homes, today)
    assert say(100000, y2023=600, y2022=1800, y2021=1700) == "2023-04" and say(100000, y2022=1800, y2021=1700) == "2022-12" and say(100000, y2026=1800, y2025=1800, y2024=1700) == "2026-12"
    assert say(35000, y2026=2, y2021=3, y2020=1, y2019=3181, y2018=2717) == "2019-12"                   # slips of the pen
    assert say(500000, y2024=226, y2023=109, y2022=98) == "" == say(9000)                               # that column does not hold the sales
    year = tool("build_registry").named_year
    copy = {"title": "Parcels", "url": "https://services1.arcgis.com/abc/arcgis/rest/services/Parcels2019/FeatureServer/0", "edited": "2026-02-01"}
    assert year(copy) == "2019" and year({**copy, "edited": "2019-05-01"}) == "" and year({**copy, "edited": ""}) == "2019" and year({**copy, "title": "Sample_20150529"}) == "2019"
    own = {**copy, "url": "https://gis.sample.test/rest/services/Parcels_2019/MapServer/0"}
    assert year(own) == "" and year({**own, "title": "Tax Parcels 2021"}) == "2021" and year({**own, "title": "Lot 120193"}) == ""         # a county's own server keeps the name and renews the data
