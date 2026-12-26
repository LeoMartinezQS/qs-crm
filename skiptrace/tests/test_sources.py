"""The connectors that do not answer like a map layer or a plain table, against answers in the shape the live ones give. Every name, number and address is invented."""
import io
import json
import re
import zipfile
from datetime import date, timedelta

import httpx
import pytest

from skiptrace.net import Client, SourceError
from skiptrace.sources import arcgis
from skiptrace.sources.arcgis import RowsLayer
from skiptrace.sources.base import Ask
from skiptrace.sources.others import CountyLists, Edgar, FileList, Hpd, NcVoters, Npi, Parcels, RentalRegister, SmallFirms, StateLists
from skiptrace.text import Name, make_addr

HOME = make_addr("101 Maple St", "Sampleton", "NC", "27999")


def client(fn):
    c = Client(gap=0, timeout=5, transport=httpx.MockTransport(fn))
    c.gaps.clear()
    return c


def test_npi():
    asked = []

    def web(r):
        asked.append(dict(r.url.params))
        return httpx.Response(200, json={"results": [{"number": 1234567890, "basic": {"first_name": "JOHN", "middle_name": "Q", "last_name": "EXAMPLE", "last_updated": "2025-03-04"}, "addresses": [
            {"address_purpose": "LOCATION", "address_1": "5 CLINIC RD", "city": "SAMPLETON", "state": "NC", "postal_code": "279991234", "telephone_number": "919-262-4411"}, {"address_purpose": "MAILING", "address_1": "5 CLINIC RD", "city": "SAMPLETON", "state": "NC", "postal_code": "27999"}]}]})
    c = Npi({"key": "npi", "url": "https://npi.test/api/", "name": "NPI"}, client(web))
    f = c.contacts(Ask(HOME, person=Name("JOHN", "Q", "EXAMPLE"), places=[HOME]))
    assert [(x.data["named"], x.data["phone"], x.data["address"].zip, x.as_of, x.data["title"]) for x in f] == [("JOHN Q EXAMPLE", "919-262-4411", "27999", "2025-03-04", "office phone")]
    assert asked == [{"version": "2.1", "state": "NC", "limit": "50", "enumeration_type": "NPI-1", "first_name": "JOHN", "last_name": "EXAMPLE"}]
    assert c.contacts(Ask(HOME, person=Name(last="EXAMPLE"), places=[HOME])) == [] and len(asked) == 1       # a last name alone is not worth a question


def test_sec_only_with_a_contact():
    def web(r):
        assert r.headers["user-agent"] == "SkipTraceEngine office@sample.test"
        return httpx.Response(200, text='<feed xmlns="http://www.w3.org/2005/Atom"><company-info><conformed-name>SAMPLE HOMES INC</conformed-name><cik>0000000001</cik><assigned-sic-desc>REAL ESTATE</assigned-sic-desc><state-of-incorporation>DE</state-of-incorporation>'
                              '<addresses><address type="mailing"><street1>PO BOX 1</street1></address><address type="business"><street1>1 TOWER PLZ</street1><city>SAMPLETON</city><state>NC</state><zip>27999</zip><phone>9192624400</phone></address></addresses></company-info></feed>')
    spec = {"key": "sec", "url": "https://sec.test/browse", "name": "SEC"}
    assert Edgar(spec, client(lambda r: pytest.fail("asked without a contact address"))).entity(Ask(HOME, business="SAMPLE HOMES INC")) == []
    x = Edgar({**spec, "contact": "office@sample.test"}, client(web)).entity(Ask(HOME, business="SAMPLE HOMES INC"))[0].data
    assert (x["name"], x["phone"], x["address"].line()) == ("SAMPLE HOMES INC", "9192624400", "1 TOWER PLZ, SAMPLETON, NC 27999")


def test_the_directory_of_small_firms():
    """One question for each ZIP code, however many people are looked for there. A phone that the firm hides is not taken, and a number under many names is an adviser's."""
    asked, firm = [], dict(public_display=True, display_phone=True, display_email=True, sam_extract_code="A", last_update_date="1767225600", city="Sampleton", state="North Carolina", zipcode="27999", cage_code="1ABC2", current_principals=None, address_2=None, dba_name=None)
    rows = [{**firm, "uei": "A1", "legal_business_name": "SAMPLE CLEANING LLC", "contact_person": "John Example", "address_1": "101 MAPLE ST", "phone": "9192624411", "email": "john@example.com"},
            {**firm, "uei": "B2", "legal_business_name": "HIDDEN GARDENS LLC", "contact_person": "John Q Example", "address_1": "7 OTHER RD", "phone": "9192624412", "display_phone": False, "email": "garden@example.com", "sam_extract_code": "E"},
            {**firm, "uei": "C3", "legal_business_name": "STRANGER INC", "contact_person": "Kim Stranger", "address_1": "9 FAR AVE", "phone": "9192624413", "email": None},
            {**firm, "uei": "D4", "legal_business_name": "TWO BOSSES LLC", "contact_person": "Pat Office", "current_principals": "John Example - Member; Kim Stranger - Member", "address_1": "8 TRADE CT", "phone": "9192624414", "email": None},
            {**firm, "uei": "E5", "legal_business_name": "NOT FOR THE PUBLIC LLC", "contact_person": "John Example", "address_1": "101 MAPLE ST", "phone": "9192624415", "email": None, "public_display": False}]

    def web(r):
        asked.append(json.loads(r.content)["location"]["zipCodes"])
        return httpx.Response(200, json={"status": 200, "results": rows})
    c = SmallFirms({"key": "sba", "url": "https://sba.test/search", "page": "https://sba.test", "name": "SBA"}, client(web))
    got = lambda **k: [(f.ref, f.data["named"], f.data["phone"], f.data["email"], f.data["role"]) for f in c.contacts(Ask(HOME, places=[HOME], **k))]
    mine = ("A1", "John Example", "9192624411", "john@example.com", "self")
    assert got(person=Name("JOHN", "", "EXAMPLE")) == [mine, ("B2", "John Q Example", "", "garden@example.com", "self"), ("D4", "John Example", "9192624414", "", "office")]
    assert got(business="Two Bosses, L.L.C.") == [mine, ("D4", "Pat Office", "9192624414", "", "self")]          # who gets mail at the home comes along: it can be a relative
    assert [[x["value"] for x in z] for z in asked] == [["27999"]]
    f = c.contacts(Ask(HOME, person=Name("JOHN", "", "EXAMPLE"), places=[HOME]))
    assert (f[0].as_of, f[0].url, f[0].data["address"].line()) == ("2026-01-01", "https://sba.test/profile/A1/1ABC2", "101 MAPLE ST, SAMPLETON, NC 27999") and "run out" in f[1].data["title"]
    rows += [{**firm, "uei": f"X{i}", "legal_business_name": f"CLIENT {i} LLC", "contact_person": f"Client {i}", "address_1": f"{i} ELM ST", "phone": "9192624411"} for i in (1, 2)]
    c._had.clear()
    assert "3 firms with different people" in c.contacts(Ask(HOME, person=Name("JOHN", "", "EXAMPLE"), places=[HOME]))[0].data["doubt"]


def test_nyc_rental_register():
    def web(r):
        if "tesw-yqqr" in r.url.path:
            assert r.url.params["$where"] == "boroid = '3' AND block = '123' AND lot = '45'"
            return httpx.Response(200, json=[{"registrationid": "9", "buildingid": "77", "lastregistrationdate": "2026-08-01T00:00:00"}])
        return httpx.Response(200, json=[{"type": "CorporateOwner", "corporationname": "SAMPLE FLATS LLC", "businesshousenumber": "8", "businessstreetname": "TEST AVE", "businesscity": "BROOKLYN", "businessstate": "NY", "businesszip": "11299"},
                                         {"type": "HeadOfficer", "firstname": "DREW", "lastname": "MANAGERSON", "businesshousenumber": "8", "businessstreetname": "TEST AVE", "businesszip": "11299"}, {"type": "Agent", "corporationname": "NO PERSON INC"}])
    c = Hpd({"key": "nyc-hpd", "url": "https://nyc.test/resource/feu5-w2e2.json", "name": "HPD"}, client(web))
    f = c.entity(Ask(apn="3-00123-0045"))[0]
    assert f.data["name"] == "SAMPLE FLATS LLC" and [(p["name"], p["title"]) for p in f.data["people"]] == [("DREW MANAGERSON", "Head officer")] and f.as_of == "2026-08-01"
    assert c.entity(Ask(apn="12-34")) == []


COLS = {"apn": "pin", "owner": "owner", "site": "site", "site_zip": "zip", "asof": "year"}


@pytest.mark.parametrize("kind", ["socrata", "carto"])
def test_parcel_table_takes_the_newest_year(kind):
    rows = [{"pin": "1", "owner": "NEW OWNER", "site": "101 MAPLE ST", "zip": "27999", "year": "2026"}, {"pin": "1", "owner": "OLD OWNER", "site": "101 MAPLE ST", "zip": "27999", "year": "2020"}]
    sent = []

    def web(r):
        sent.append(dict(r.url.params))
        return httpx.Response(200, json={"rows": rows} if kind == "carto" else rows)
    spec = {"key": "t", "cls": "Parcels", "kind": "parcel", "type": kind, "table": "homes", "url": "https://t.test/x", "name": "T", "state": "NC", "order": "year DESC", "cols": COLS}
    f, why = Parcels(spec, client(web)).parcel(Ask(HOME))
    assert len(f) == 1 and f[0].data["owners"] == ["NEW OWNER"], why
    assert ("ORDER BY year DESC" in sent[0]["q"]) if kind == "carto" else sent[0]["$order"] == "year DESC"
    assert RowsLayer(spec, client(web)).query(geom=(1, 2)) == []


HEAD = "ncid\tlast_name\tfirst_name\tmiddle_name\tname_suffix_lbl\tstatus_cd\tres_street_address\tres_city_desc\tzip_code\tfull_phone_number\tconfidential_ind\tregistr_dt\tparty_cd\tbirth_year"
VOTERS = ["Z1\tEXAMPLE\tJOHN\tQ\t\tA\t101 MAPLE ST\tSAMPLETON\t27999\t9192624411\tN\t01/02/2020\tXXX\t1900", "Z2\tHIDDEN\tPAT\t\t\tA\t103 MAPLE ST\tSAMPLETON\t27999\t9192624412\tY\t01/02/2020\tXXX\t1900",
          "Z3\tREMOVED\tLEE\t\t\tR\t105 MAPLE ST\tSAMPLETON\t27999\t9192624413\tN\t01/02/2020\tXXX\t1900", "Z4\tMARTINEZ LOPEZ\tANA\tM\t\tI\t107 MAPLE ST\tSAMPLETON\t27999\t9192624414\tN\t01/02/2020\tXXX\t1900", "Z5\tEXAMPLE\tJANE\t\t\tA\t101 MAPLE ST\tSAMPLETON\t27999\t\tN\t01/02/2020\tXXX\t1900"]


def voters(e, lines=VOTERS, status=200):
    def web(r):
        b = io.BytesIO()
        with zipfile.ZipFile(b, "w") as z:
            z.writestr("ncvoter1.txt", "\n".join([HEAD, *lines]))
        return httpx.Response(status, content=b.getvalue(), headers={"last-modified": "Sat, 19 Dec 2026 10:00:00 GMT"})
    return NcVoters({"key": "nc-voters", "url": "https://nc.test/", "name": "NC voters"}, client(web), e.db)


def test_voter_file(e):
    from sqlalchemy import select
    from skiptrace.db import Listed
    c = voters(e)
    assert c.load("Alamance") == 3 and c.load("Alamance") == 3                                        # hidden and removed voters are left out, a second load doubles nothing
    assert c.loaded() == [{"part": "Alamance", "people": 3, "phones": 2, "snapshot": "2026-12-19"}]
    with e.db() as s:
        assert not {"party", "birth", "birth_year", "race"} & set(s.scalars(select(Listed)).first().__table__.columns.keys())
    f = c.contacts(Ask(HOME, person=Name("JOHN", "", "EXAMPLE")))
    assert [(x.data["phone"], x.data["address"].key, x.as_of) for x in f] == [("9192624411", HOME.key, "2020-01-02")]
    got = c.contacts(Ask(HOME, person=Name("LOPEZ", "ANA M", "MARTINEZ")))
    assert [x.data["phone"] for x in got] == ["9192624411", "9192624414"]                              # whoever is registered at the home comes back too. Whose number it is gets decided later
    with pytest.raises(SourceError):
        voters(e, status=503).load("Alamance")
    with pytest.raises(Exception):
        voters(e, ["Z9\tBROKEN"]).load("Alamance")
    assert c.loaded()[0]["people"] == 3                                                               # a load that breaks leaves the old one


def test_own_list(e):
    c = FileList({"key": "mine", "name": "Mine"}, None, e.db)
    c.put([{"source": "mine", "part": "a", "state": "NC", "ref": "1", "org": "SAMPLE RENTALS", "phone": "9192624415", "email": "office@sample.test", "number": "1", "street": "TEST ST", "zip": "27999"}], "a")
    f = c.contacts(Ask(HOME, business="Sample Rentals, L.L.C."))
    assert len(f) == 1 and f[0].data["org"] == "SAMPLE RENTALS" and c.contacts(Ask(HOME, business="OTHER LLC")) == []


# ---------------------------------------------------------------- a state's lists of licences
RENT = {"key": "rent", "name": "Rental licences", "url": "https://state.test/", "title": "phone on a licence", "either": 1, "files": [{"part": "North", "url": "https://state.test/north.csv", "head": 1}, {"part": "South", "url": "https://state.test/south.csv", "head": 1}],
        "cols": {"name": 2, "at": [[16, 17], 19, 20, 21], "mail": [[6, 7], 9, 10, 11], "phones": [12, 24], "ref": 27, "ends": 30}}
BUILD = {"key": "build", "name": "Builders", "url": "https://state.test/", "title": "phone on an application", "files": [{"part": "Builders", "url": "https://state.test/build.csv"}], "cols": {"people": [2, 3, 4, 5], "at": [[6, 7], 9, 10, 11], "phones": [13]}}


def line(**k):
    """One licence. Only what the test names is filled in."""
    v = {"street": "101 MAPLE ST", "city": "SAMPLETON", "state": "NC", "zip": "27999", "ends": "12/01/2099", **k}
    r, at = [""] * 32, {"name": 2, "mail": 6, "mail_unit": 7, "mail_city": 9, "mail_state": 10, "mail_zip": 11, "phone": 12, "street": 16, "unit": 17, "city": 19, "state": 20, "zip": 21, "phone2": 24, "no": 27, "ends": 30}
    for key, x in v.items():
        r[at[key]] = x
    return r


def state_lists(e, files, spec=RENT):
    import csv

    def web(r):
        got = files.get(r.url.path.strip("/").removesuffix(".csv"), 404)
        if isinstance(got, int):
            return httpx.Response(got)
        f = io.StringIO()
        csv.writer(f).writerows(([["HEADING"] * 32] if spec is RENT else []) + got)
        return httpx.Response(200, content=f.getvalue().encode("utf-8"))
    return StateLists(spec, client(web), e.db)


def test_state_lists(e):
    from skiptrace.db import Listed
    from sqlalchemy import select
    north = [line(name="JOHN Q EXAMPLE", phone="919.262.4411", phone2="9192624411", no="R1"), line(name="EXAMPLE JOHN", phone="1 919 262 4412", no="R2", unit="B", ends="01/01/2020", mail="9 OFFICE RD", mail_unit="STE 4", mail_city="ELSEWHERE", mail_state="FL", mail_zip="339991234"),
             line(name="EXAMPLE, JANE & PEÑA, LUIS", phone="9192624413", no="R3", street="5 OTHER ST", unit="UNIT 7"), line(name="JOHN EXAMPLE", phone="", no="R4"), line(name="JOHN EXAMPLE", phone="000-000-0000", no="R5")]
    south = [line(name="SAMPLE STAYS, LLC", phone="9192624420", phone2="9192624421", no=f"S{i}", street=f"{i} BEACH RD") for i in range(100, 160)]
    c = state_lists(e, {"north": north, "south": south})
    who = Ask(HOME, person=Name("JOHN", "", "EXAMPLE"))
    f = c.contacts(who)
    assert c.http.count == 2 and c.contacts(who) and c.http.count == 2                                 # both lists, fetched once
    assert [(x.data["named"], x.data["phone"], x.data["address"].line(), x.data["title"], x.as_of) for x in f[:2]] == [("John Q Example", "9192624411", "101 MAPLE ST, SAMPLETON, NC 27999", "phone on a licence", ""), ("John Example", "9192624412", "101 MAPLE ST # B, SAMPLETON, NC 27999", "phone on a licence, which has run out", "2020-01-01")]
    assert f[1].data["more"][0].line() == "9 OFFICE RD # 4, ELSEWHERE, FL 33999" and not f[0].data["name"].order_known and [x.ref for x in f] == ["North R1", "North R2", "North R3"]
    with e.db() as s:
        assert {(x.first, x.last, x.ref) for x in s.scalars(select(Listed).where(Listed.phone == "9192624413"))} == {("JANE", "EXAMPLE", "North R3"), ("LUIS", "PENA", "North R3/2")}
    firm = [x for x in c.contacts(Ask(HOME, business="Sample Stays, L.L.C.")) if x.data["org"]]
    assert len(firm) == 2 * StateLists.MOST and {x.data["phone"] for x in firm} == {"9192624420", "9192624421"}      # a company with a great many homes takes up only so much room
    assert [(x["part"], x["people"]) for x in c.loaded()] == [("North", 4), ("South", 80)]
    assert c.drop("South") == 80 and [x["part"] for x in c.loaded()] == ["North"]
    old = StateLists(RENT, client(lambda r: httpx.Response(200, content="PEÑA".encode("cp1252"))), e.db)
    assert [*old.get(RENT["files"][0])] == [["PEÑA"]]                                                 # and a file in the old Windows letters is read as well
    assert c.check() == "" and state_lists(e, {}).check() and "nobody" in state_lists(e, {"south": [line(name="JOHN EXAMPLE")]}).check()


def test_state_lists_with_a_column_for_each_part_of_the_name(e):
    row = lambda first, mid, last, sfx, phone, street="101 MAPLE ST", unit="": ["06", "x", first, mid, last, sfx, street, unit, "", "SAMPLETON", "NC", "27999", "", phone]
    c = state_lists(e, {"build": [row("JOHN", "Q.", "EXAMPLE", "JR", "9192624411"), row("JOHN", "Q.", "EXAMPLE", "JR", "9192624411", "9 OFFICE RD"), row("", "", "LONELY", "", "9192624412")]}, {**BUILD, "doubt": "nobody knows how old it is"})
    f = c.contacts(Ask(HOME, person=Name("JOHN", "", "EXAMPLE")))
    assert [(x.data["named"], x.data["name"].gen, x.data["name"].order_known, x.ref, x.data["doubt"]) for x in f] == [("John Q Example Jr", "JR", True, "Builders John Q Example Jr", "nobody knows how old it is"), ("John Q Example Jr", "JR", True, "Builders John Q Example Jr/2", "nobody knows how old it is")]
    assert c.loaded()[0]["people"] == 2                                                               # a last name alone is nobody


def test_one_packed_file_for_each_state(e):
    """Only the states of the home and of the owner's mailing address are fetched, and the columns are found by their names."""
    import zipfile
    from skiptrace.db import Listed
    from sqlalchemy import update
    spec = {"key": "tax", "name": "Preparers", "url": "https://tax.test/", "title": "phone on the list", "file": "https://tax.test/list-{}.zip", "each": {"NC": "north-carolina", "FL": "florida"}, "days": 200,
            "cols": {"people": ["First_NAME", "MIDDLE", "LAST_NAME", None], "org": "DBA", "at": [["LINE1", "LINE2"], "CITY", "ST", "ZIP"], "phones": ["PHONE"]}}
    head, asked = "LAST_NAME,First_NAME,MIDDLE,NEW,DBA,LINE1,LINE2,CITY,ST,ZIP,PHONE", []
    lines = ["EXAMPLE,JOHN,Q,x,,101 MAPLE ST,,SAMPLETON,NC,27999-1234,(919) 262-4411"] * 2 + ["DOE,ANA,,x,Sample Tax Service LLC,9 OFFICE RD,STE 4,SAMPLETON,NC,27999,919-262-4412", "ROE,LEE,,x,Sample Tax Service LLC,9 OFFICE RD,STE 4,SAMPLETON,NC,27999,919-262-4412"]
    files = {"/list-north-carolina.zip": [head, *lines], "/list-florida.zip": [head, "EXAMPLE,JOHN,,x,,5 PALM RD,,FARVILLE,FL,33999,3052624413"]}

    def web(r):
        asked.append(r.url.path)
        f = io.BytesIO()
        with zipfile.ZipFile(f, "w") as z:
            z.writestr("read me.txt", "x")
            z.writestr("list.csv", "\r\n".join(files[r.url.path]))
        return httpx.Response(200, content=f.getvalue())
    c, john = StateLists(spec, client(web), e.db), Name("JOHN", "", "EXAMPLE")
    f = c.contacts(Ask(HOME, person=john))
    assert [(x.data["phone"], x.data["named"], x.data["address"].key == HOME.key) for x in f] == [("9192624411", "John Q Example", True)] and asked == ["/list-north-carolina.zip"]
    assert {(x.data["name"].display(), x.data["org"], x.data["address"].line()) for x in c.contacts(Ask(HOME, business="Sample Tax Service, L.L.C."))} >= {("Ana Doe", "SAMPLE TAX SERVICE", "9 OFFICE RD # 4, SAMPLETON, NC 27999"), ("Lee Roe", "SAMPLE TAX SERVICE", "9 OFFICE RD # 4, SAMPLETON, NC 27999")}
    away = Ask(HOME, person=john, places=[HOME, make_addr("5 Palm Rd", "Farville", "FL", "33999")])
    assert {x.data["phone"] for x in c.contacts(away)} == {"9192624411", "3052624413"} and asked == ["/list-north-carolina.zip", "/list-florida.zip"]
    assert c.contacts(Ask(make_addr("1 Far St", "Else", "OH", "44999"), person=john)) and len(asked) == 2      # a state without a file of its own asks for nothing
    with e.db() as s:
        s.execute(update(Listed).values(snapshot=(date.today() - timedelta(days=100)).isoformat()))
        s.commit()
    assert StateLists(spec, client(web), e.db).contacts(away) and len(asked) == 2                      # a list that comes out twice a year is not fetched every month
    files["/list-north-carolina.zip"][0] = head.replace("PHONE", "FAX")
    assert "no column PHONE" in StateLists({**spec, "each": {"NC": "north-carolina"}}, client(web), e.db).check()


# ---------------------------------------------------------------- voter lists that counties put online themselves
ROLL = {"key": "co", "name": "Voter lists", "url": "https://one.test/", "title": "phone the voter gave", "states": ["CO"], "near": 1,
        "files": [{"part": "Maple", "url": "https://one.test/list.zip?v=3"}, {"part": "Birch", "page": "https://two.test/lists/", "link": r"Voter-List-[A-Za-z]+-20\d\d\.xlsx"},
                  {"part": "Cedar", "url": "https://three.test/list.txt", "cols": {"people": ["FIRST", "MIDDLE", "LAST", None], "at": ["RES ADDRESS", "RES CITY", "RES STATE", "RES ZIP"], "phones": ["PHONE"]}}],
        "cols": {"people": ["FIRST_NAME", "MIDDLE_NAME", "LAST_NAME", "NAME_SUFFIX"], "at": ["RESIDENTIAL_ADDRESS", "RESIDENTIAL_CITY", "RESIDENTIAL_STATE", "RESIDENTIAL_ZIP_CODE"],
                 "mail": ["MAILING_ADDRESS_1", "MAILING_CITY", "MAILING_STATE", "MAILING_ZIP_CODE"], "phones": ["PHONE_NUM"], "ref": "VOTER_ID", "date": "EFFECTIVE_DATE", "status": "VOTER_STATUS"}}
for x in ROLL["files"]:
    x["head"] = 1


def test_voter_lists_of_single_counties(e):
    """Only the county of the home and the one where the owner gets the mail are fetched. Each county packs its list in its own way."""
    import zipfile
    from openpyxl import Workbook
    from skiptrace.db import Listed
    from sqlalchemy import select
    head = "VOTER_ID,COUNTY,LAST_NAME,FIRST_NAME,MIDDLE_NAME,NAME_SUFFIX,VOTER_STATUS,PARTY,BIRTH_YEAR,EFFECTIVE_DATE,PHONE_NUM,RESIDENTIAL_ADDRESS,RESIDENTIAL_CITY,RESIDENTIAL_STATE,RESIDENTIAL_ZIP_CODE,MAILING_ADDRESS_1,MAILING_CITY,MAILING_STATE,MAILING_ZIP_CODE".split(",")
    row = lambda no, last, first, phone, street, status="Active", mail=("", "", "", ""): [no, "Maple", last, first, "Q", "", status, "XXX", "1900", "05/06/2021", phone, street, "SAMPLETON", "CO", "80999", *mail]
    maple = [row("1", "EXAMPLE", "JOHN", "(303) 262-4411", "101 MAPLE ST"), row("2", "O'SAMPLE", "ANA", "3032624412", "103 MAPLE ST UNIT 4", "Inactive", ("PO BOX 7", "FARVILLE", "CO", "80998")), row("3", "SILENT", "PAT", "", "105 MAPLE ST")]
    asked = []

    def web(r):
        asked.append(r.url.host + r.url.path)
        f = io.BytesIO()
        if r.url.host == "one.test":
            with zipfile.ZipFile(f, "w") as z:
                z.writestr("CE-VR011B.txt", "\r\n".join(",".join(f'"{x}"' for x in y) for y in [head, *maple]))
        elif r.url.path == "/lists/":
            return httpx.Response(200, text='<a href="/files/other.xlsx">x</a> <a class="a" href="/files/12/Birch-Voter-List-Nov-2026.xlsx">Registration list</a>')
        elif r.url.path == "/files/12/Birch-Voter-List-Nov-2026.xlsx":
            wb = Workbook()
            for y in ([x.replace("_", " ") for x in head], row(9, "EXAMPLE", "JOHN", 7202624413, "5 BIRCH RD")):
                wb.active.append(y)
            wb.save(f)
        elif r.url.host == "three.test":
            f.write(b"FIRST|MIDDLE|LAST|PHONE|RES ADDRESS|RES CITY|RES STATE|RES ZIP\nLEE||CEDAR|7202624414|1 CEDAR CT|OTHERTON|CO|80997\nKIM||CEDAR|7202624415|1 CEDAR CT|OTHERTON|CO|80997\n")
        return httpx.Response(200, content=f.getvalue()) if f.getvalue() else httpx.Response(404)
    c, john, home = CountyLists(ROLL, client(web), e.db), Name("JOHN", "", "EXAMPLE"), make_addr("101 Maple St", "Sampleton", "CO", "80999")
    f = c.contacts(Ask(home, "Maple County", person=john))
    assert [(x.data["phone"], x.data["named"], x.data["address"].key == home.key, x.data["title"], x.as_of, x.ref) for x in f] == [("3032624411", "John Q Example", True, "phone the voter gave", "2021-05-06", "Maple 1")] and asked == ["one.test/list.zip"]
    ana = c.contacts(Ask(make_addr("103 Maple St", "Sampleton", "CO", "80999"), "MAPLE", person=Name("ANA", "", "OSAMPLE")))
    assert ("3032624412", "phone the voter gave, registration not active", "PO BOX 7, FARVILLE, CO 80998") in [(x.data["phone"], x.data["title"], x.data["more"][0].line()) for x in ana if x.data["more"]]
    far = Ask(home, "Maple", person=john, places=[home, make_addr("5 Birch Rd", "Farville", "CO", "80998")], counties=[("CO", "Birch"), ("NC", "Cedar")])
    assert {x.data["phone"] for x in c.contacts(far)} == {"3032624411", "7202624413"}
    assert asked == ["one.test/list.zip", "two.test/lists/", "two.test/files/12/Birch-Voter-List-Nov-2026.xlsx"]      # the same name in another state is another county
    assert c.contacts(Ask(make_addr("9 Elm St", "Elmton", "CO", "80111"), "Elm", person=john)) and len(asked) == 3       # no list of that county: nothing is fetched, what is there is searched
    cedar = c.contacts(Ask(make_addr("1 Cedar Ct", "Otherton", "CO", "80997"), "Cedar", person=Name("LEE", "", "CEDAR")))
    assert [(x.data["phone"], x.as_of) for x in cedar] == [("7202624414", ""), ("7202624415", "")]
    with e.db() as s:
        assert {x.part for x in s.scalars(select(Listed))} == {"Maple", "Birch", "Cedar"} and not {"party", "birth", "birth_year", "gender"} & set(Listed.__table__.columns.keys())
    gone = CountyLists(ROLL, client(lambda r: httpx.Response(200, text="<p>Nothing here</p>")), e.db)
    with pytest.raises(SourceError, match="does not show the list"):
        gone.get(ROLL["files"][1])
    with pytest.raises(SourceError):
        gone.get(ROLL["files"][0])


LONG = {"key": "agents", "cls": "StateLists", "kind": "contact", "does": ["contacts"], "name": "Agents of every state", "url": "https://agents.test/", "origin": "Other state", "reliability": 72, "license": "public", "cost": "free", "title": "phone on an insurance license",
        "files": [{"part": "All", "url": "https://agents.test/A-K_{day}.csv", "head": 1}, {"part": "All", "url": "https://agents.test/L-Z_{day}.csv", "head": 1}], "long": 1, "own": 1, "days": 90, "away": "it rings at an office",
        "cols": {"people": ["First", "Middle", "Last", None], "at": [["Business", "Business 2"], "B City", "B State", "B Zip"], "mail": [["Home", "Home 2"], "H City", "H State", "H Zip"], "phones": ["Phone"], "emails": ["Email"], "ref": "License", "date": "Issued"}}


def agent(no, first, last, phone, day="3/4/2024 12:00:00 AM", at=("101 MAPLE ST", "SAMPLETON", "OH", "44999"), home=None, mid="", email=""):
    q = lambda x: f'"=""{x}"""'
    b, h = at, home or at
    return ",".join([no, first, mid, last, day, q(phone), b[0], "", b[1], b[2], q(b[3]), h[0], "", h[1], h[2], q(h[3]), email])


AGENTS = "License,First,Middle,Last,Issued,Phone,Business,Business 2,B City,B State,B Zip,Home,Home 2,H City,H State,H Zip,Email"
OFFICE = ("9 OFFICE RD", "FARVILLE", "OH", "43999")


def agents(*lines, today=True, asked=None):
    """The state's two files. It writes the day into their names, and early in the morning only yesterday's are there."""
    from datetime import datetime, timedelta, timezone
    day = (datetime.now(timezone.utc) - timedelta(hours=5, days=0 if today else 1)).strftime("%m%d%Y")

    def web(r):
        if asked is not None:
            asked.append(r.url.path)
        rows = {f"/A-K_{day}.csv": lines, f"/L-Z_{day}.csv": [agent("Z1", "Zoe", "Zimmer", "3302628999", at=OFFICE)]}.get(r.url.path)
        return httpx.Response(404) if rows is None else httpx.Response(206 if "range" in r.headers else 200, text="\r\n".join([AGENTS, *rows]))
    return web


def test_a_long_list_is_fetched_while_nobody_waits(e):
    """It goes into a database of its own. Of several licenses the newest counts, an office's phone says that it is one, and what two families share is left out."""
    from skiptrace.db import Listed
    from sqlalchemy import func, select
    from world import COUNTIES, LAYER, SOURCES
    home, asked = make_addr("101 Maple St", "Sampleton", "OH", "44999"), []
    lines = [agent("A1", "John", "Example", "3302628101", "3/4/2012 12:00:00 AM"), agent("A2", "JOHN", "EXAMPLE", "3302628101"), agent("A3", "John", "Example", "3302628102", at=OFFICE, home=("101 MAPLE ST", "SAMPLETON", "OH", "44999"), email="John@Example.test"),
             agent("A4", "John", "Example", "8002628103", email="desk@office.test"), agent("A5", "Kim", "Another", "8002628103", at=OFFICE, email="desk@office.test"), agent("A6", "Jane", "Example", "3302628101", email="none"),
             agent("A7", "John", "Example", "8002628103", at=OFFICE, home=("101 MAPLE ST", "SAMPLETON", "OH", "44999"), email="j.example@mail.test"), agent("A8", "Kim", "Another", "", at=OFFICE, email="kim@mail.test")]
    e.http.http._transport = httpx.MockTransport(agents(*lines, today=False, asked=asked))
    e.http.http._mounts.clear()
    e.reg.seed([*SOURCES, LONG], [LAYER], COUNTIES)
    c, who = e.reg.get("agents"), Ask(home, person=Name("JOHN", "", "EXAMPLE"))
    with pytest.raises(SourceError) as x:
        c.prepare(who)
    assert x.value.kind == "later" and asked == [] and c.contacts(who) == []                            # the person at the button never waits for it
    e.reg.fetch_long()
    assert len(asked) == 4 and c.prepare(who) is None and not e.reg.loading                             # today's names are not there yet, yesterday's are
    f = {(x.data["phone"], x.data["name"].first): x for x in c.contacts(who)}
    assert {k: (x.as_of, x.data.get("away"), x.data["address"].line(), x.data["email"]) for k, x in f.items()} == {
        ("3302628101", "JOHN"): ("2024-03-04", None, "101 MAPLE ST, SAMPLETON, OH 44999", ""), ("3302628101", "JANE"): ("2024-03-04", None, "101 MAPLE ST, SAMPLETON, OH 44999", ""),
        ("3302628102", "JOHN"): ("2024-03-04", "it rings at an office", "9 OFFICE RD, FARVILLE, OH 43999", "john@example.test"), ("", "JOHN"): ("2024-03-04", "it rings at an office", "9 OFFICE RD, FARVILLE, OH 43999", "j.example@mail.test")}
    assert ["away" in x.data for x in c.contacts(Ask(home, person=Name("JOHN", "", "EXAMPLE"), places=[home, make_addr("9 Office Rd", "Farville", "OH", "43999")])) if x.data["phone"] == "3302628102"] == [False]      # his tax bill goes there, so it is his own place
    with e.db() as s, e.lists() as own:
        assert s.scalar(select(func.count()).select_from(Listed)) == 0 and own.scalar(select(func.count()).select_from(Listed)) == 7
    e.reg.fetch_long()
    assert len(asked) == 4 and c.check() == "" and len(asked) == 6 and c.loaded()[0]["people"] == 7     # nothing is fetched twice, and a check reads no more than the beginning
    c._tried, c.s["days"] = {}, -1
    e.http.http._transport = httpx.MockTransport(lambda r: httpx.Response(404))
    e.reg.fetch_long()
    assert len(c.contacts(who)) == 4 and not e.reg.loading                                              # the state does not answer: the old copy serves


def test_a_large_file_that_breaks_off_is_fetched_from_the_start():
    import tempfile
    n = []

    def web(r):
        n.append(1)

        def body():
            yield b"half a li" if len(n) == 1 else b"the whole list"
            if len(n) == 1:
                raise httpx.ReadError("gone")
        return httpx.Response(200, content=body())
    with tempfile.TemporaryFile() as t:
        client(web).request("GET", "https://state.test/list.csv", into=t)
        t.seek(0)
        assert t.read() == b"the whole list" and len(n) == 2


def test_state_lists_are_fetched_again_when_they_are_old(e):
    from skiptrace.db import Listed
    from sqlalchemy import update
    who, john = Ask(HOME, person=Name("JOHN", "", "EXAMPLE")), [line(name="JOHN EXAMPLE", phone="9192624411", no="R1")]
    with pytest.raises(SourceError):
        state_lists(e, {}).prepare(who)
    c = state_lists(e, {"north": john})                                                               # one of the two does not answer
    with pytest.raises(SourceError):
        c.prepare(who)
    assert [x.data["phone"] for x in c.contacts(who)] == ["9192624411"] and c.http.count == 2          # what did come is used, and nothing is asked for again at once
    c = state_lists(e, {"north": [line(name="JOHN EXAMPLE", phone="9192624499", no="R1")], "south": [line(name="LEE SAMPLE", phone="9192624412", no="S1", street="7 OTHER ST")]})
    assert [x.data["phone"] for x in c.contacts(who)] == ["9192624411"] and c.http.count == 1 and len(c.loaded()) == 2      # the next try asks only for the one that is missing
    with e.db() as s:
        s.execute(update(Listed).values(snapshot="2026-01-01"))
        s.commit()
    old = state_lists(e, {"north": 404, "south": 404})
    assert [x.data["phone"] for x in old.contacts(who)] == ["9192624411"] and old.http.count == 2 and old.contacts(who) and old.http.count == 2      # the state does not answer: the old copy serves
    c._tried = {}
    assert [x.data["phone"] for x in c.contacts(who)] == ["9192624499"] and c.http.count == 3


# ---------------------------------------------------------------- a county's register of its rental homes
REG = {"key": "reg", "cls": "RentalRegister", "name": "Register", "url": "https://county.test/", "title": "the county's register of rental homes", "either": 1, "part": "Sample County", "file": "https://county.test/reg_{}.csv", "of": "A01 B02 C03", "undated": "2026-01-01",
       "cols": {"lot": 2, "says": 9, "name": 10, "at": [[11, 12, 13, 14, 15], 16, 17, 18], "phone": 19, "date": 21}, "owner": ["SAME AS OWNER", "OUT OF STATE OWNER"], "agent": ["IN STATE AGENT"]}


def rental(lot, name, phone, says="SAME AS OWNER", at=(" 101", "", "MAPLE", "ST", ""), town=("SAMPLETON", "NC", "27999"), day="06-MAY-25"):
    return ["A01", "SAMPLE", lot, "", "", "", "", "", "", says, name, *at, *town, phone, "     1", day, ""]


def register(e, files):
    import csv

    def web(r):
        got = files.get(r.url.path.strip("/").removeprefix("reg_").removesuffix(".csv"), 404)
        f = io.StringIO()
        csv.writer(f).writerows([] if isinstance(got, int) else [["HEADING"] * 23, *got])
        return httpx.Response(got) if isinstance(got, int) else httpx.Response(200, content=f.getvalue().encode("utf-8"))
    return RentalRegister(REG, client(web), e.db)


@pytest.mark.parametrize("text,people,org,agent", [
    ("EXAMPLE;JOHN Q", ["John Q Example"], "", ""), ("EXAMPLE, JOHN Q - SAMPLE RENTALS LLC", ["John Q Example"], "SAMPLE RENTALS LLC", ""), ("EXAMPLE, JOHN-SAMPLE RENTALS", ["John Example"], "SAMPLE RENTALS", ""), ("EXAMPLE;JOHN & MARY", ["John Example", "Mary Example"], "", ""),
    ("POE, ANN - POE REALTY (FOR EXAMPLE, JOHN Q)", ["John Q Example"], "", "Ann Poe"), ("SAMPLE HOMES INC FOR OAK TREE HOLDINGS LLC", [], "OAK TREE HOLDINGS LLC", "SAMPLE HOMES INC"), ("POE, ANN (FOR EXAMPLE, JOHN OF OAK TREE HOLDINGS LLC)", ["John Example"], "OAK TREE HOLDINGS LLC", "Ann Poe"),
    ("DOE-POE;ANN", ["Ann Doe-Poe"], "", ""), ("OAK TREE HOLDINGS LLC", [], "OAK TREE HOLDINGS LLC", ""), ("", [], "", "")])
def test_names_on_a_rental_register(text, people, org, agent):
    who, firm, answers = RentalRegister.names(text)
    assert ([x.display() for x in who], firm, answers) == (people, org, agent)


def test_rental_register(e):
    """The home's own line is found by its parcel number, whoever it names. The owner's other homes are found by the name."""
    a01 = [rental("A01 00101 0001", "EXAMPLE;JOHN Q", "919-262-4411"), rental("A01 00101 0001", "POE, ANN - POE REALTY (FOR EXAMPLE, JOHN Q)", "919-262-4412", "IN STATE AGENT", ("9", "", "OFFICE", "RD", "")), rental("A01 00101 0002", "", "919-262-4413", at=("", "", "P.O. BOX 77", "", "")),
           rental("A01 00101 0003", "EXAMPLE;JOHN", "", day="01-JAN-26"), rental("A01 00101 0003", "EXAMPLE;JOHN", "919-262-4419", "VACANT"), rental("", "EXAMPLE;JOHN", "919-262-4419")]
    c03 = [rental(f"C03 00{i} 0001", "EXAMPLE;JOHN Q", "919-262-4414", at=(" 5", "N", "OTHER", "ST", ""), day="01-JAN-26") for i in range(100, 140)]
    c = register(e, {"A01": a01, "C03": c03})                                                          # B02 has no list any more
    f = c.contacts(Ask(HOME, apn="A01-00101-0001", person=Name("JOHN", "Q", "EXAMPLE")))
    look = [(x.data["phone"], x.data["named"], x.data["name"].display(), x.data["title"], x.data["role"], x.data.get("home"), x.as_of) for x in f]
    assert look == [("9192624411", "John Q Example", "John Q Example", "owner on the county's register of rental homes", "self", "owner", "2025-05-06"),
                    ("9192624412", "Ann Poe", "John Q Example", "agent on the county's register of rental homes", "manager", "agent", "2025-05-06"),
                    ("9192624414", "John Q Example", "John Q Example", "owner on the county's register of rental homes", "self", None, "")]      # forty homes, one line, and no date where the whole list was moved
    assert f[0].data["says_owner"] and not f[1].data["says_owner"] and f[2].data["address"].line() == "5 N OTHER ST, SAMPLETON, NC 27999" and c.http.count == 3
    f = c.contacts(Ask(HOME, apn="A0100101 0002", business="Unknown Homes LLC"))
    assert [(x.data["phone"], x.data["named"], x.data["name"], x.data["address"].po_box) for x in f if x.data.get("home") == "owner"] == [("9192624413", "", None, "77")] and c.http.count == 3
    there = make_addr("9 Distant St", "Farville", "NC", "27888")
    assert c.contacts(Ask(there, apn="A01 00101 0003", person=Name("LEE", "", "NOBODY"))) == [] and c.contacts(Ask(there, person=Name("LEE", "", "NOBODY"))) == []      # no phone, another kind of line, no parcel number
    assert [(x["part"], x["people"]) for x in c.loaded()] == [("Sample County", 43)] and c.check() == ""


def test_rental_register_keeps_the_old_copy(e):
    from skiptrace.db import Listed
    from sqlalchemy import update
    who, john = Ask(HOME, apn="A01 00101 0001", person=Name("JOHN", "Q", "EXAMPLE")), [rental("A01 00101 0001", "EXAMPLE;JOHN Q", "919-262-4411")]
    with pytest.raises(SourceError):
        register(e, {"A01": john, "B02": 403}).prepare(who)                                            # a district that is refused is not taken for an empty one
    assert [x.data["phone"] for x in register(e, {"A01": john}).contacts(who)] == ["9192624411"]
    with e.db() as s:
        s.execute(update(Listed).values(snapshot="2026-01-01"))
        s.commit()
    new = [rental("A01 00101 0001", "EXAMPLE;JOHN Q", "919-262-4499")]
    assert [x.data["phone"] for x in register(e, {"A01": new, "B02": 403}).contacts(who)] == ["9192624411"]
    assert [x.data["phone"] for x in register(e, {"A01": new}).contacts(who)] == ["9192624499"]


def test_shipped_results(tmp_path, db_url):
    """The measured accuracy and the problem log come with the program, once."""
    from skiptrace.config import Config
    from skiptrace.db import Benchmark, Defect
    from skiptrace.engine import Engine
    from sqlalchemy import func, select
    for _ in range(2):
        x = Engine(Config(tmp_path, **({"db": db_url} if db_url else {})), client(lambda r: httpx.Response(404)))
        with x.db() as s:
            n = s.scalar(select(func.count()).select_from(Benchmark)), s.scalar(select(func.count()).select_from(Defect)), s.scalar(select(func.count()).select_from(Defect).where(Defect.state == "open", Defect.at == "2026-12-26"))
        t = x.calibration("phone")
        x.eng.dispose()
    assert n[0] == 5 and n[1] >= 25 and n[2] == 1 and t["ranges"] and x.calibration("email") is None


def parcels(spec, fn):
    return Parcels({"key": "p", "name": "Sample parcels", "url": "https://gis.test/0", "state": "NC", **spec}, client(fn))


def test_a_map_server_that_is_off_is_not_an_empty_list():
    """It says so in an answer that looks good (200). That is no answer, and not "this home is not on the list"."""
    off = parcels({"cols": {"owner": "O", "apn": "P", "site": "S"}}, lambda r: httpx.Response(200, json={"status": "error", "messages": ["Could not access any server machines."]}))
    with pytest.raises(SourceError, match="any server machines") as x:
        off.parcel(Ask(HOME))
    assert x.value.kind == "down"
    with pytest.raises(SourceError, match="did not answer with a list"):
        parcels({"cols": {"owner": "O", "apn": "P", "site": "S"}}, lambda r: httpx.Response(200, json={"currentVersion": 11.5})).parcel(Ask(HOME))


def test_city_state_zip_in_one_column():
    p = parcels({"cols": {"owner": "O", "apn": "P", "site": "S1", "site_city": "S3", "mail": "M1", "mail_city": "M3"}}, lambda r: httpx.Response(200, json={"features": [{"attributes": {"O": "EXAMPLE JOHN", "P": "1", "S1": "101 MAPLE ST", "S3": "SAMPLETON, NC 27999", "M1": "7 OAK AVE", "M3": "TESTVILLE NC 27998"}}]}))
    d = p.parcel(Ask(HOME))[0][0].data
    assert (d["site"].line(), d["mail"].line()) == ("101 MAPLE ST, SAMPLETON, NC 27999", "7 OAK AVE, TESTVILLE, NC 27998")


def test_mailing_address_in_loose_lines():
    row = {"O": "EXAMPLE JOHN", "N": 101, "D": "N", "S": "MAPLE", "T": "ST", "Z": 27999, "A1": "C/O SAMPLE TRUSTEE", "A2": "7 OAK AVE", "A3": "TESTVILLE NC 27998-1111", "A4": None}
    p = parcels({"cols": {"owner": "O", "num": "N", "dir": "D", "street": "S", "type": "T", "site_zip": "Z"}, "mail_lines": ["A1", "A2", "A3", "A4"], "num_is_text": False}, lambda r: httpx.Response(200, json={"features": [{"attributes": row}]}))
    d = p.parcel(Ask(make_addr("101 N Maple St", "Sampleton", "NC", "27999")))[0][0].data
    assert d["site"].line().startswith("101 N MAPLE ST") and d["mail"].line() == "7 OAK AVE, TESTVILLE, NC 27998"


def test_whole_state_list_is_asked_by_place_but_matched_by_address():
    asked = []

    def web(r):
        asked.append(dict(r.url.params))
        return httpx.Response(200, json={"features": [{"attributes": {"O": o, "P": n, "S": s, "Z": 27999}} for o, n, s in (("EXAMPLE JOHN", "1", "101 MAPLE ST"), ("NEIGHBOR ANN", "2", "103 MAPLE ST"), ("OTHER SAM", "3", "101 OAK ST"))]})
    p = parcels({"cols": {"owner": "O", "apn": "P", "site": "S", "site_zip": "Z"}, "near": True}, web)
    assert p.parcel(Ask(HOME))[0] == [] and not asked                       # no map point, no question
    f, _ = p.parcel(Ask(HOME, lat=35.1, lon=-78.2))
    assert [x.data["apn"] for x in f] == ["1"] and asked[0]["geometryType"] == "esriGeometryEnvelope" and asked[0]["where"] == "1=1"
    away = make_addr("999 Maple St", "Sampleton", "NC", "27999")
    assert p.parcel(Ask(away, lat=35.1, lon=-78.2))[0] == []                # near the point is never enough


def test_a_state_list_without_home_addresses():
    """North Carolina's list has none for 11 of its 100 counties. There the owner's own mail tells, when the owner lives there."""
    line = {"O": "EXAMPLE JOHN", "P": "1", "S": "", "M": "101 MAPLE ST", "C": "SAMPLETON", "T": "NC", "Z": "27999"}
    p = parcels({"cols": {"owner": "O", "apn": "P", "site": "S", "mail": "M", "mail_city": "C", "mail_state": "T", "mail_zip": "Z"}, "near": True}, lambda r: httpx.Response(200, json={"features": [{"attributes": line}]}))
    f, why = p.parcel(Ask(HOME, lat=35.1, lon=-78.2))
    assert [x.data["apn"] for x in f] == ["1"] and "its owner gets mail at this one" in why
    line["M"] = "77 FARAWAY LN"
    assert p.parcel(Ask(HOME, lat=35.1, lon=-78.2))[0] == []


def test_a_whole_state_list_names_the_county_for_a_town():
    """Texas writes 101 MAPLE ST, SAMPLE COUNTY, TX where a home is in no town. Close to the map point that is the home. A kilometre away it can be the Maple St of the next town."""
    line = {"O": "EXAMPLE JOHN", "P": "1", "S": "101 MAPLE ST, SAMPLE COUNTY, NC"}
    find = lambda reach: parcels({"cols": {"owner": "O", "apn": "P", "site": "S"}, "near": True}, lambda r: httpx.Response(200, json={"features": [{"attributes": line}] if width(r) >= reach else []})).parcel(Ask(HOME, lat=35.1, lon=-78.2))
    width = lambda r: round(float(r.url.params["geometry"].split(",")[3]) - 35.1, 4)
    assert [[x.data["apn"] for x in find(reach)[0]] for reach in (0, .005, .01)] == [["1"], ["1"], []]
    line["S"] = "101 MAPLE ST , , NC 000000"
    assert find(0)[1].startswith("address matches") and find(.01)[0][0].data["apn"] == "1"               # no town at all says nothing against it


@pytest.mark.parametrize("spec,want", [({}, "N IN ('120')"), ({"num_pad": 6}, "N IN ('000120')"), ({"num_pad": -6}, "N IN ('   120')"), ({"num_is_text": False}, "N IN (120)"), ({"num_pad": None}, "N IN ('120')")])
def test_house_numbers_as_each_county_writes_them(spec, want):
    """Padded with zeros, or with blanks in front (Tennessee)."""
    asked = []

    def web(r):
        asked.append(r.url.params["where"])
        return httpx.Response(200, json={"features": [{"attributes": {"O": "EXAMPLE JOHN", "N": {6: "000120", -6: "   120"}.get(spec.get("num_pad"), "120"), "S": "CEDAR ST"}}]})
    f, why = parcels({"cols": {"owner": "O", "num": "N", "street": "S"}, **spec}, web).parcel(Ask(make_addr("120 Cedar St", "Sampleton", "NC", "27999"), lat=35.1, lon=-78.2))
    assert asked[0].startswith(want) and f[0].data["site"].line().startswith("120 CEDAR ST"), why


def test_a_house_number_behind_the_street():
    asked = []

    def web(r):
        asked.append(r.url.params["where"])
        return httpx.Response(200, json={"features": [{"attributes": {"O": o, "S": s}} for o, s in (("EXAMPLE JOHN", "CEDAR ST 120"), ("NEIGHBOR ANN", "CEDAR ST 1120"))]})
    f, why = parcels({"cols": {"owner": "O", "site": "S"}, "num_last": True}, web).parcel(Ask(make_addr("120 Cedar St", "Sampleton", "NC", "27999"), lat=35.1, lon=-78.2))
    assert [x.data["owners"] for x in f] == [["EXAMPLE JOHN"]] and asked[0].endswith(" 120'") and " LIKE '%" in asked[0], (why, asked)


def test_owners_in_a_table_of_their_own():
    """Honolulu keeps the homes in one table and the owners in another. The parcel number ties them."""
    asked, gone = [], []

    def web(r):
        own, p = "/owners" in r.url.path, r.url.params
        if not r.url.path.endswith("/query"):
            return httpx.Response(200, json={"editingInfo": {"dataLastEditDate": 1793000000000}, "fields": [{"name": n} for n in (("PARID", "OWNED_BY", "BILL") if own else ("PARID", "SITUS")) if n not in gone]})
        asked.append(("owners" if own else "homes", p["where"], p["outFields"]))
        rows = [{"PARID": "7", "OWNED_BY": "EXAMPLE JOHN", "BILL": "7 OAK AVE"}] if own else [{"PARID": "7", "SITUS": "101 MAPLE ST"}]
        return httpx.Response(200, json={"features": [{"attributes": x} for x in rows]})
    p = parcels({"cols": {"owner": "OWNED_BY", "mail": "BILL", "apn": "PARID", "site": "SITUS"}, "join": {"url": "https://gis.test/owners/1", "on": "PARID", "cols": {"owner": "OWNED_BY", "mail": "BILL"}}}, web)
    d = p.parcel(Ask(HOME, lat=35.1, lon=-78.2))[0][0].data
    assert d["owners"] == ["EXAMPLE JOHN"] and d["mail"].line().startswith("7 OAK AVE") and d["site"].line().startswith("101 MAPLE ST")
    assert asked[-1][:2] == ("owners", "PARID IN ('7')") and "OWNED_BY" not in asked[0][2]
    asked.clear()
    assert [x.data["site"].line().split(",")[0] for x in p.owned_by("Example John")] == ["101 MAPLE ST"] and [x[0] for x in asked][:2] == ["owners", "homes"]
    assert p.check() == "" and p.s["edited"] == "2026-10-26"                                       # the day of the table with the owners
    gone.append("OWNED_BY")
    assert p.check() == "columns are missing: OWNED_BY"


def test_dates_as_lists_write_them():
    assert {arcgis.day(x) for x in ("Jan 31 2024", "1/31/2024", "20240131", 1706659200000, "2024-01-31T00:00:00")} == {"2024-01-31"} and arcgis.day("Sample 31 2024") == "" and arcgis.day("9/ /2017") == "2017-09-01"
    sold = lambda when: arcgis.Layer({"url": "", "cols": {"owner": "O", "sale_date": "D"}}, None).record({"O": "EXAMPLE JOHN", "D": when})["sale_date"]
    assert sold("20240131") == "2024-01-31" and sold(str(date.today() + timedelta(40))) == ""                       # nobody has sold a home next month
    assert arcgis.classify([{"name": n, "type": "esriFieldTypeString"} for n in ("LAST_EDIT", "FY", "OWNER1")])["asof"] == "FY"          # the year the owners are of, not the day somebody moved a line on the map


@pytest.mark.parametrize("words", ["The DMP parcel data is a licensed product.", "For project use only.", "This layer is for internal use by staff", "may not be used to find sales leads", "No other use is allowed", "Not authorized for use by others", "not without the consent of the county"])
def test_terms_that_forbid_our_use(words):
    assert arcgis.license_of("Sample County parcels. " + words)[0] == "restricted" and arcgis.license_of("Sample County parcels, provided as is")[0] == "public"


def test_a_list_that_is_sold():
    """Somebody bought it and put it online. Its terms say nothing, its columns do."""
    regrid, plain = ["parcelnumb", "saddno", "owner", "address"], ["PARCELNUMB", "OWNER", "SITUS", "MAIL_STATE", "ACRES", "USE_CODE"]
    assert arcgis.sold(regrid) == "Regrid" and arcgis.sold(["ROBUST_ID", "MUNI_NAME", "CENSUS_PLACE", "LAND_COVER", "OWNER"]) == "ReportAll" and arcgis.sold(["PARCEL_LID", "PARCEL_APN", "USE_CODE_MUNI", "AGGR_ACREAGE", "OWNER"]) == "LightBox"
    assert arcgis.sold(plain) == "" and arcgis.sold([]) == ""


def test_shipped_county_lists():
    import json

    from skiptrace.registry import data_file

    def load(f):
        return json.loads(data_file(f).read_text(encoding="utf-8"))
    layers = {x["key"]: x for x in load("layers.json")}
    assert not [k for k, x in layers.items() if "num" in x["cols"] and x.get("cls") == "Parcels" and not x.get("type") and "num_is_text" not in x]
    for c in load("counties.json"):
        assert all(layers[k]["state"] == c["state"] for k in c["sources"]), c["fips"]
        assert c["status"] != "tested" or c["sources"], c["fips"]
    assert not [k for k, x in layers.items() if not x["cols"].get("owner") or not x.get("near") and not any(x["cols"].get(c) for c in ("site", "street", "mail"))]           # who owns it, and where it is or where its owner gets mail
    looked = json.loads((data_file("layers.json").parent.parent / "tools" / "found" / "columns.json").read_text(encoding="utf-8"))
    for k, x in looked.items():                                                                                     # what somebody read in a list is what the program uses, and a list of no use is gone
        assert (k not in layers) if x.get("drop") else k not in layers or layers[k]["seen"] == x["seen"] and layers[k]["cols"] == {a: b for a, b in {**x.get("cols", layers[k]["cols"]), **{a: x[a] for a in ("unit", "legal", "asof") if a in x}}.items() if b} and layers[k].get("as_of") == x.get("as_of", layers[k].get("as_of")) and layers[k].get("town") == x.get("town"), k
    dated = [x for x in layers.values() if x.get("as_of") and x.get("edited")]                                                                            # nothing in a list is from after the day it was last touched
    assert dated and not [x["key"] for x in dated if not re.fullmatch(r"20\d\d(-\d\d(-\d\d)?)?", x["as_of"]) or x["as_of"][:4] > x["edited"][:4]]


def test_a_county_list_is_fetched_when_a_home_there_is_looked_up(e):
    from dataclasses import replace
    from skiptrace.db import Listed
    from sqlalchemy import update
    c, who = voters(e), Name("JOHN", "", "EXAMPLE")
    ask = Ask(replace(HOME, state="NC"), "Alamance County", person=who)
    assert [x.data["phone"] for x in c.contacts(ask)] == ["9192624411"] and c.http.count == 1
    assert c.contacts(ask) and c.http.count == 1                                                      # kept, not fetched again
    assert c.contacts(Ask(replace(HOME, state="VA"), "Wake", person=who)) and c.contacts(Ask(replace(HOME, state="NC"), "Nowhere", person=who)) and c.http.count == 1
    with e.db() as s:
        s.execute(update(Listed).values(snapshot="2024-01-01"))
        s.commit()
    old = voters(e, status=404)
    assert [x.data["phone"] for x in old.contacts(ask)] == ["9192624411"] and old.contacts(ask) and old.http.count == 1      # the state does not answer: the old copy serves, and it is not asked again at once
    with pytest.raises(SourceError):
        old.contacts(Ask(replace(HOME, state="NC"), "Durham", person=who))
