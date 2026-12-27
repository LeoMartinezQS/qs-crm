"""The open map of businesses, read out of the middle of files that lie somewhere else. The store, its files and every business in them are invented."""
import json
import re
from datetime import date, timedelta

import duckdb
import httpx
import pytest

from skiptrace.net import SourceError
from skiptrace.registry import data_file, zip_counties
from skiptrace.sources import openmap
from skiptrace.sources.base import Ask
from skiptrace.sources.openmap import OpenMap
from skiptrace.text import Name, make_addr
from test_lookup import FIRM, HOME, d, phones  # noqa: F401
from test_sources import client
from world import COUNTIES, LAYER, SOURCES

ZIPS = {"44999": (40.9, -81.5, 3.0), "33999": (26.0, -80.2, 3.0), "33998": (26.02, -80.2, 3.0), "44888": (41.5, -83.0, 3.0)}
MAP = {"key": "map", "cls": "OpenMap", "kind": "contact", "does": ["contacts"], "name": "Open map", "url": "https://store.test/", "part": "theme=places/type=place/", "page": "https://map.test/guide", "origin": "Map makers", "reliability": 70, "license": "open", "cost": "free", "open": 1, "long": 2, "days": 30, "tested": "Two of three were right."}
SPOT = {"OH": (-81.5, 40.9), "FL": (-80.2, 26.0), "AK": (-150.0, 61.0)}
OFFICE = ("900 Harbor Blvd Ste 4", "Elsewhere", "FL", "33999")
FIRST, NEW = "2026-11-18.0", "2026-12-16.0"


def firm(name, phone, at=OFFICE, email=None, sure=.9, of=("meta",), kind="real_estate_service", status="open", off=(0, 0)):
    x, y = SPOT[at[2]]
    return dict(id=f"id-{phone}", x=x + off[0], y=y + off[1], name=name, phones=[phone] if phone else None, emails=[email] if email else None, freeform=at[0], locality=at[1], region=at[2], postcode=at[3], kind=kind, status=status, sure=sure, sources=list(of))


def file(path, rows) -> bytes:
    """A file with the columns of the real one, as far as they are read."""
    rows = rows or [firm("Nobody", "+12032629999", ("1 Empty Rd", "Nowhere", "AK", "99999"))]
    path.with_suffix(".json").write_text(json.dumps(rows))
    with duckdb.connect() as c:
        c.execute(f"""copy (select id, {{'xmin': x::float, 'xmax': x::float, 'ymin': y::float, 'ymax': y::float}} as bbox, {{'primary': name}} as names, phones::varchar[] as phones, emails::varchar[] as emails,
            [{{'freeform': freeform, 'locality': locality, 'postcode': postcode, 'region': region, 'country': 'US'}}] as addresses, kind as basic_category, status as operating_status, sure::double as confidence,
            list_transform(sources::varchar[], lambda s: {{'property': '', 'dataset': s}}) as sources from read_json('{path.with_suffix('.json')}')) to '{path}' (format parquet)""")
    return path.read_bytes()


class Store:
    """A shop window for files: it lists them, and hands out the part that is asked for."""

    def __init__(self, tmp, *files, releases=(FIRST, NEW)):
        data = [file(tmp / f"{i}.parquet", rows) for i, rows in enumerate(files)]
        self.has, self.asked, self.down = {f"release/{r}/theme=places/type=place/part-{i:05}.zstd.parquet": x for r in releases for i, x in enumerate(data)}, [], 0

    def __call__(self, r):
        p, key = r.url.params, r.url.path.strip("/")
        self.asked.append((key, r.headers.get("range", "")))
        if self.down:
            return httpx.Response(self.down)
        if not key:
            made = sorted({k.split("/")[1] for k in self.has})
            return httpx.Response(200, text="<ListBucketResult>" + ("".join(f"<CommonPrefixes><Prefix>release/{x}/</Prefix></CommonPrefixes>" for x in made) if p.get("delimiter") else "".join(
                f"<Contents><Key>{k}</Key><LastModified>2026-12-16T00:00:00.000Z</LastModified><Size>{len(v)}</Size></Contents>" for k, v in self.has.items() if k.startswith(p["prefix"]))) + "</ListBucketResult>")
        if key not in self.has:
            return httpx.Response(404)
        a, b = map(int, re.fullmatch(r"bytes=(\d+)-(\d+)", r.headers["range"]).groups())      # a file is never fetched whole
        return httpx.Response(206, content=self.has[key][a:b + 1])

    def parts(self):
        return {k for k, _ in self.asked if k}


@pytest.fixture(autouse=True)
def few_zips(monkeypatch):
    monkeypatch.setattr(openmap, "zips", lambda: ZIPS)


@pytest.fixture
def shop(tmp_path):
    """(what is on the map in Florida, in Ohio) -> the connector, with its table of contents fetched, and the store."""
    (tmp_path / "store").mkdir()
    n = []

    def make(*files, fetched=True, **spec):
        n.append(1)
        s = Store(tmp_path / "store", *files)
        m = OpenMap({**MAP, **spec}, client(s), tmp_path / f"home{len(n)}")
        if fetched:
            m.fetch()
            s.asked.clear()
        return m, s
    return make


BILL = make_addr("900 Harbor Blvd Ste 4", "Elsewhere", "FL", "33999")
OAK = make_addr("202 Oak Ave", "Sampleton", "OH", "44999")
WE = Ask(OAK, business="SAMPLE RENTALS LLC", places=[OAK, BILL])


def said(found):
    return {f.data["phone"]: {k: f.data[k] for k in ("firm", "door", "doubt") if f.data.get(k) not in (None, "") or k == "door" and k in f.data} for f in found}


# ------------------------------------------------------------------ the table of contents
def test_only_the_ends_are_fetched_and_once_a_month(shop, monkeypatch):
    m, s = shop([firm("Sample Rentals", "+13052620001")], [firm("Oak Diner", "+13302620001", ("5 Oak Ave", "Sampleton", "OH", "44999"))], fetched=False)
    with pytest.raises(SourceError) as x:
        m.prepare(WE)
    assert x.value.kind == "later" and "about 2 minutes" in str(x.value) and m.contacts(WE) == [] and not s.asked      # the person at the button never waits for it
    m.fetch()
    size = sum(len(v) for k, v in s.has.items() if NEW in k)
    ends = [r for k, r in s.asked if k]
    assert s.parts() == {k for k in s.has if NEW in k} and ends[0] == f"bytes={len(s.has[min(s.parts())]) - 8}-{len(s.has[min(s.parts())]) - 1}" and m.prepare(WE) is None      # the newest release, and of each file first how long its end is
    i = m.index()
    assert (i["release"], i["day"], [f["size"] for f in i["files"]]) == (NEW, date.today().isoformat(), [len(s.has[f["key"]]) for f in i["files"]]) and sum(f["size"] for f in i["files"]) == size
    assert [[[round(v, 1) for v in b] for b in f["boxes"]] for f in i["files"]] == [[[-80.2, -80.2, 26.0, 26.0]], [[-81.5, -81.5, 40.9, 40.9]]]
    n = len(s.asked)
    m.fetch()
    assert len(s.asked) == n                                                                                            # it is there and not too old


def older(m, days=31):
    """As if the table of contents had been fetched so many days ago, by a program that has been started again since."""
    (m.folder / "index.json").write_text(json.dumps({**m.index(), "day": (date.today() - timedelta(days=days)).isoformat()}))
    m._index, m._tried = None, 0


def test_a_month_later(shop, monkeypatch):
    monkeypatch.setattr("skiptrace.net.time.sleep", lambda *_: None)
    m, s = shop([firm("Sample Rentals", "+13052620001")])
    older(m)
    s.down = 503
    m.fetch()
    assert s.asked and m.index()["release"] == NEW                                                                      # the store is down: the old one serves
    s.down = 0
    n = len(s.asked)
    m.fetch()
    assert len(s.asked) == n                                                                                            # one try an hour
    m._tried = 0
    m.fetch()
    assert (len(s.asked), m.index()["day"]) == (n + 1, date.today().isoformat())                                        # there is no newer release, so nothing else is fetched
    older(m)
    s.has.update({k.replace(NEW, "2027-01-20.0"): v for k, v in s.has.items() if NEW in k})
    m.fetch()
    assert m.index()["release"] == "2027-01-20.0" and [x.name for x in m.folder.iterdir() if x.is_dir()] == ["2027-01-20.0"] and said(m.contacts(WE)) == {"+13052620001": {}}


@pytest.mark.parametrize("harm", [lambda f: (f / "index.json").write_text('{"release": "2026'), lambda f: next(f.glob("*/0.end")).unlink()])
def test_a_table_of_contents_that_is_damaged(shop, harm):
    """The disk was full, or somebody tidied up: it says so, and the next look at the long lists brings it back."""
    m, s = shop([firm("Sample Rentals", "+13052620001")])
    harm(m.folder)
    m._index = None
    try:
        assert m.contacts(WE) == []
    except SourceError as x:
        assert "is damaged" in str(x)
    assert not m.index()
    m._tried = 0
    m.fetch()
    assert said(m.contacts(WE)) == {"+13052620001": {}}


def test_a_store_that_does_not_answer_or_moved(shop, monkeypatch):
    monkeypatch.setattr("skiptrace.net.time.sleep", lambda *_: None)
    m, s = shop([firm("Sample Rentals", "+13052620001")], fetched=False)
    s.down = 503
    with pytest.raises(SourceError):
        m.fetch()
    m._tried, s.down, s.has = 0, 0, {"other/2026-12-16.0/x.parquet": b""}
    with pytest.raises(SourceError, match="no files where they were"):
        m.fetch()
    assert not m.index()


def test_a_file_that_is_no_table(shop, tmp_path):
    m, s = shop([firm("Sample Rentals", "+13052620001")], fetched=False)
    s.has = {k: v[:4] + b"\0" * (len(v) - 12) + v[-8:] for k, v in s.has.items()}
    with pytest.raises(SourceError, match="can't be read"):
        m.fetch()
    assert not m.index()


def test_an_old_map_that_is_gone(shop):
    """The makers take a release away after two months. The next look at the long lists fetches the new one."""
    m, s = shop([firm("Sample Rentals", "+13052620001")])
    s.has = {k.replace(NEW, "2027-01-20.0"): v for k, v in s.has.items() if NEW in k}
    with pytest.raises(SourceError, match="404"):
        m.contacts(WE)
    assert not m.index() and m.contacts(WE) == []
    m.fetch()
    assert m.index()["release"] == "2027-01-20.0" and said(m.contacts(WE)) == {"+13052620001": {}}


def test_only_what_lies_around_the_home_is_read(shop):
    """A question to the file that covers the place, none to the others, and none for the next person who is looked for there."""
    far = firm("Sample Rentals", "+13052620009", off=(.2, 0))
    m, s = shop([firm("Sample Rentals", "+13052620001"), far], [firm("Oak Diner", "+13302620001", ("5 Oak Ave", "Sampleton", "OH", "44999"))])
    assert [r["phone"] for r in m.around("33999")] == ["+13052620001"] and len(s.parts()) == 1
    n = len(s.asked)
    assert m.around("33999") and len(s.asked) == n
    assert [r["name"] for r in m.around("44999")] == ["Oak Diner"] and len(s.parts()) == 2
    m.MOST = 2
    m.around("33998")
    assert list(m._had) == ["44999", "33998"]                                                                           # a list of many homes must not fill the memory
    m.KEEP = -1
    n = len(s.asked)
    assert m.around("44999") and len(s.asked) > n                                                                       # and not kept for ever
    assert m.contacts(Ask(make_addr("1 A St", "Nowhere", "KS", "67879"), business="SAMPLE RENTALS LLC")) == []          # a ZIP code nobody knows
    n = len(s.asked)
    assert m.contacts(Ask(OAK, places=[OAK])) == [] and len(s.asked) == n                                               # nobody to look for


# ------------------------------------------------------------------ which businesses count
def test_the_companys_own_name(shop):
    m, s = shop([firm("Sample Rentals", "+13052620001", email="office@sample-rentals.test"),
                 firm("The Sample Rentals, LLC", "+13052620002", ("12 Beach Rd", "Elsewhere", "FL", "33999")),
                 firm("SampleRentals", "+13052620003", ("9 Next Door Ave", "Nearby", "FL", "33998")),
                 firm("Sample Rentals 2", "+13052620004", ("12 Beach Rd", "Elsewhere", "FL", "33999")), firm("Rentals", "+13052620005", ("12 Beach Rd", "Elsewhere", "FL", "33999"))])
    f = m.contacts(WE)
    assert said(f) == {"+13052620001": {}, "+13052620002": {"firm": "a business of this name in the ZIP code where the tax bill goes"},
                       "+13052620003": {"firm": "a business of this name right around there", "doubt": "the business is near the home or the address of the tax bill, but in another ZIP code, so it can be another company with this name"}}
    x = f[0]
    assert (x.data["org"], x.data["named"], x.data["email"], x.data["address"].line(), x.data["title"], x.ref, x.url, x.as_of, x.data["tested"]) == ("Sample Rentals", "", "office@sample-rentals.test", "900 HARBOR BLVD # 4, ELSEWHERE, FL 33999", "business on the open map, real estate", "id-+13052620001", "https://map.test/guide", "", "Two of three were right.")
    m, _ = shop([], [firm("Sample Rentals LLC", "+13302620001", ("5 Oak Ave", "Sampleton", "OH", "44999"))])
    assert said(m.contacts(WE)) == {"+13302620001": {"firm": "a business of this name in the home's ZIP code"}}


def test_branches_of_a_chain(shop):
    m, _ = shop([firm("Sample Rentals", f"+1305262000{i}", (f"{i} Beach Rd", "Elsewhere", "FL", "33999")) for i in range(1, 6)])
    f = m.contacts(WE)
    assert len(f) == 3 and all("the map has 5 places of this company around there" in x.data["doubt"] for x in f)


def test_what_makes_the_map_unsure(shop):
    m, _ = shop([firm("Sample Rentals", "+13052620001", sure=.35), firm("Sample Rentals", "+13052620002", sure=.4), firm("Sample Rentals", "+13052620003", status="permanently_closed", sure=.2)])
    assert said(m.contacts(WE)) == {"+13052620001": {"doubt": "the map itself is not sure that this business exists"}, "+13052620002": {}, "+13052620003": {"doubt": "the map says that this business has closed for good"}}


def test_who_else_is_at_the_door_of_the_tax_bill(shop):
    """A word in common with the owner's name is worth something. Without one a business counts only when it is alone there, or one of two."""
    door = [firm("Sample Rentals Realty", "+13052620001", email="a@b.test"), firm("Beach Life Rentals", "+13052620002"), firm("Harbor Accounting", "+13052620003")]
    other = [firm(f"{x} Rentals", f"+1305262010{i}", (f"{i} Beach Rd", "Elsewhere", "FL", "33999")) for i, x in enumerate(("Big", "Blue", "Old", "Red"))]
    m, _ = shop(door + other)
    assert said(m.contacts(WE)) == {"+13052620001": {"door": "SAMPLE RENTALS"}}                                         # three names at the door: only the one that fits. RENTALS is on every second sign around there
    m, _ = shop(door[1:])
    f = m.contacts(WE)
    assert said(f) == {"+13052620002": {"door": "RENTALS"}, "+13052620003": {"door": ""}}
    m, _ = shop([firm("Beach Life Rentals", "+13052620002", ("900 Harbor Blvd Ste 5", "Elsewhere", "FL", "33999")), firm("Harbor Rentals", "+13052620003", ("900 Harbor Blvd", "Elsewhere", "FL", "33999"))])
    assert m.contacts(WE) == []                                                                                         # another suite, and a business that does not say which one


@pytest.mark.parametrize("owner,business,word", [
    ("SAMPLE HOMES LLC", "Sample Homes Management", "SAMPLE HOMES"), ("SAMPLE PARTNERS OF ELSEWHERE LLC", "Sample Partners", "SAMPLE PARTNERS"), ("OLD SAMPLE PARTNERS LLC", "Sample Partners", "SAMPLE PARTNERS"), ("ZEBULON LLC", "Zebulon Roofing", "ZEBULON"),
    ("QUIET ZEBULON LLC", "Loud Zebulon", "ZEBULON"), ("ELSEWHERE HOLDINGS LLC", "Elsewhere Dental", ""), ("QUIET HARBOR LLC", "Harbor Dental", ""), ("QUIET SAMPLE LLC", "Loud Dental", ""), ("7 AB LLC", "Ab Dental", "")])
def test_what_two_names_share(shop, owner, business, word):
    m, _ = shop([firm(business, "+13052620001")])
    assert [f.data["door"] for f in m.contacts(Ask(OAK, business=owner, places=[OAK, BILL]))] == [word]


def test_a_person_and_the_businesses_around(shop):
    pat, there = Name("PAT", "", "SAMPLE"), ("12 Beach Rd", "Elsewhere", "FL", "33999")
    m, _ = shop([firm("Pat Sample Painting", "+13052620001", there), firm("Sample, Patricia MD", "+13052620002", there), firm("Kim Sample Painting", "+13052620003", there), firm("Sample Pat's Bar", "+13052620004", ("9 Next Door Ave", "Nearby", "FL", "33998")), firm("Pat's Sample Shop", "+13052620005", there),
                 firm("The Sample Law Firm", "+13052620006"), firm("Pat's Cuts", "+13052620007"), firm("Loud Dental", "+13052620008")])
    f = {x.data["phone"]: x for x in m.contacts(Ask(OAK, person=pat, places=[OAK, BILL]))}
    assert {k: (x.data["named"], x.data.get("door")) for k, x in f.items()} == {"+13052620001": ("Pat Sample", None), "+13052620002": ("Patricia Sample", None), "+13052620005": ("Pat Sample", None), "+13052620006": ("", "SAMPLE"), "+13052620007": ("", "PAT")}
    m, _ = shop([firm("Loud Dental", "+13052620008")], [firm("Oak Diner", "+13302620001", ("202 Oak Ave", "Sampleton", "OH", "44999"))])
    assert said(m.contacts(Ask(OAK, person=pat, places=[OAK, BILL]))) == {"+13052620008": {"door": ""}}                  # a business at the home itself can be the tenant's
    assert said(m.contacts(Ask(OAK, person=pat, places=[OAK, OAK]))) == {"+13302620001": {"door": ""}}                   # unless the owner gets the tax bill there


# ------------------------------------------------------------------ what the person at the button sees
@pytest.fixture
def lead(d, tmp_path):                                                                                                  # noqa: F811
    """Puts businesses on the map and presses the button."""
    (tmp_path / "store").mkdir()

    def press(*rows, home=FIRM, fetch=True, **spec):
        s = Store(tmp_path / "store", *([r for r in rows if r["region"] == x] for x in ("FL", "OH")))
        d.e.http.http._transport = httpx.MockTransport(lambda r: s(r) if r.url.host == "store.test" else d.e.world(r))
        d.e.http.http._mounts.clear()
        d.e.reg.seed([*SOURCES, {**MAP, **spec}], [LAYER], COUNTIES)
        if fetch:
            d.e.reg.fetch_long()
        return d("POST", "/api/skiptrace/lookup", json={"address": home})
    return press


def test_a_company_found_on_the_map(lead):
    r = lead(firm("Sample Rentals", "+13052620001", email="hello@example.com"), firm("Sample Rentals", "+13052620002", ("12 Beach Rd", "Elsewhere", "FL", "33999")), firm("Sample Rentals", "+13052621212"))
    assert r["errors"] == [] and r["later"] == []
    p = phones(r)
    assert {k: (v["confidence"], v["why"]) for k, v in p.items()} == {
        "(305) 262-0001": ("MEDIUM", "it is on the open map of businesses under this owner's name, at the same address. The map does not say how old it is"),
        "(305) 262-0002": ("MEDIUM", "it is on the open map of businesses under this owner's name, in the same ZIP code. The map does not say how old it is"),
        "(305) 262-1212": ("HIGH", "separate offices give it for this owner: Map makers and Sample licence office")}
    n = p["(305) 262-0001"]
    assert (n["belongs_to"], n["first"], n["fit"], n["test"], n["sources"][0]["url"], n["sources"][0]["name"]) == ("Sample Rentals", "", "same", "Two of three were right.", "https://map.test/guide", "Sample Rentals")
    assert len(n["sources"]) == 1 and [(x["shown"], x["confidence"]) for x in r["emails"] if "hello" in x["shown"]] == [("hello@example.com", "MEDIUM")]      # the manager, who is looked for as well, does not bring it a second time


def test_a_company_of_this_name_in_the_next_town(lead):
    p = phones(lead(firm("Sample Rentals", "+13052620003", ("9 Next Door Ave", "Nearby", "FL", "33998"))))["(305) 262-0003"]
    assert (p["confidence"], p["why"]) == ("LOW", "the business is near the home or the address of the tax bill, but in another ZIP code, so it can be another company with this name")


def test_what_a_collector_copied_is_no_second_opinion(lead):
    """The map has this one from a firm that collects what offices publish, so the office and the map are one voice."""
    p = phones(lead(firm("Sample Rentals", "+13052621212", of=("BrightQuery", "meta"))))["(305) 262-1212"]
    assert p["confidence"] == "MEDIUM" and p["why"].startswith("one official record ties it to this owner")


def test_another_business_at_the_door(lead):
    r = lead(firm("Sample Rentals Realty", "+13052620001"), firm("Harbor Accounting", "+13052620002", email="x@harbor.test"))
    assert {k: (v["confidence"], v["fit"], v["belongs_to"], v["why"]) for k, v in phones(r).items() if k != "(305) 262-1212"} == {
        "(305) 262-0001": ("LOW", "kin", "Sample Rentals Realty", "it belongs to Sample Rentals Realty, a business at the address where the company gets the tax bill, and both names have Sample Rentals in them. No record says that the two belong together"),
        "(305) 262-0002": ("UNVERIFIED", "nearby", "Harbor Accounting", "it belongs to Harbor Accounting, a business at the address where the company gets the tax bill. No record says that the two belong together")}
    assert not [x for x in r["emails"] if "harbor" in x["shown"]]


def test_a_person_with_a_business(lead):
    home = ("101 Maple St", "Sampleton", "OH", "44999")
    r = lead(firm("John Example Painting", "+13302620001", home), firm("Example Family Farm", "+13302620002", home), firm("Example John", "+13302620003", ("5 Oak Ave", "Sampleton", "OH", "44999")), home=HOME)
    p = phones(r)
    assert (p["(330) 262-0001"]["confidence"], p["(330) 262-0001"]["belongs_to"], p["(330) 262-0001"]["first"]) == ("MEDIUM", "John Example", "John")
    assert (p["(330) 262-0002"]["confidence"], p["(330) 262-0002"]["why"]) == ("LOW", "it belongs to Example Family Farm, a business at the address where the owner gets the tax bill, and it carries the name Example. No record says that it is the owner's")
    assert p["(330) 262-0003"]["confidence"] == "UNVERIFIED"


def test_the_first_press_says_what_was_not_looked_at_yet(lead):
    r = lead(firm("Sample Rentals", "+13052620001"), fetch=False)
    assert r["later"] == ["Open map"] and r["errors"] == [] and "(305) 262-0001" not in phones(r) and any("about 2 minutes" in x for x in r["notes"])


def test_the_quick_list_is_fetched_first(d, monkeypatch):                                                                # noqa: F811
    from test_sources import LONG
    d.e.reg.seed([*SOURCES, {**LONG, "long": 10}, MAP], [LAYER], COUNTIES)
    asked = []
    for k in ("agents", "map"):
        monkeypatch.setattr(d.e.reg.get(k), "fetch", lambda k=k: asked.append((k, d.e.reg.loading)))
    d.e.reg.fetch_long()
    assert asked == [("map", "Open map"), ("agents", "Agents of every state")] and d.e.reg.loading == ""


def test_a_check_of_the_map(shop):
    m, s = shop([firm("Sample Rentals", "+13052620001")], fetched=False, **{"try": "33999"})
    assert m.check() == ""
    m.s["try"] = "44888"
    assert m.check() == "the map shows no business where many are"


def test_where_the_zip_codes_lie():
    rows = [x.split() for x in data_file("zips.txt").read_text(encoding="utf-8").splitlines()]
    at = {z: (float(a), float(b), float(r)) for z, a, b, r, _ in rows}
    assert len(at) == len(rows) > 33000 and all(-15 < a < 72 and (-180 < b < -64 or 144 < b < 180) and 0 <= r < 200 for a, b, r in at.values())
    assert at["10001"][:2] == pytest.approx((40.75, -74.0), abs=.02)
    of = zip_counties()                                       # and in which counties, the main one first
    assert set(of) == set(at) and all(1 <= len(v) <= 4 and all(re.fullmatch(r"\d{5}", f) for f in v) for v in of.values())
    assert of["10001"] == ["36061"] and of["30339"][0] == "13067" and "13121" in of["30339"]
