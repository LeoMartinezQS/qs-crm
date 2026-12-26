"""The connectors that do not answer like a map layer or a plain table, against answers in the shape the live ones give. Every name, number and address is invented."""
import io
import zipfile

import httpx
import pytest

from skiptrace.net import Client, SourceError
from skiptrace.sources.arcgis import RowsLayer
from skiptrace.sources.base import Ask
from skiptrace.sources.others import Edgar, FileList, Hpd, NcVoters, Npi, Parcels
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


def test_shipped_county_lists():
    import json

    from skiptrace.registry import data_file

    def load(f):
        return json.loads(data_file(f).read_text(encoding="utf-8"))
    layers = {x["key"]: x for x in load("layers.json")}
    assert not [k for k, x in layers.items() if "num" in x["cols"] and x.get("cls") == "Parcels" and not x.get("type") and "num_is_text" not in x]
    for c in load("counties.json"):
        assert all(layers[k]["state"] == c["state"] for k in c["sources"] if k in layers), c["fips"]
        assert c["status"] != "tested" or c["sources"], c["fips"]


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
