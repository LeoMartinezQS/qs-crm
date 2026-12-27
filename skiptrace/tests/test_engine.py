from sqlalchemy import func, select

from skiptrace import audit
from skiptrace.db import (Audit, Business, Claim, Contact, Evidence, Link, Match, Person, Property, RawRecord, Review, Score, Source, Transfer)
from skiptrace.lookup import answer
from world import engine


def look(e, r):
    with e.db() as s:
        p = s.get(Property, r["property_id"])
        return p, {(x.kind, x.subject): x for x in s.scalars(select(Score).where(Score.property_id == p.id))}, s.scalars(select(Evidence).where(Evidence.property_id == p.id)).all()


def counts(e):
    with e.db() as s:
        return {t.__tablename__: s.scalar(select(func.count()).select_from(t)) for t in (Property, RawRecord, Person, Business, Contact, Claim, Link, Transfer, Evidence, Match, Score, Review)}


def test_person_owner(e, ask):
    p, sc, ev = look(e, e.research(ask("101 Maple Street", lead_id="1001", crm={"phones": ["330-262-0001"]})))
    assert p.owner == "EXAMPLE JOHN Q" and p.apn == "10-001" and p.assessed == 42000 and p.market == 120000
    own = sc[("owner", p.owner)]
    assert own.band == "verified" and sum(x.stance == "agrees" and x.field == "owner" for x in ev) == 2 and any(x.stance == "outdated" for x in ev)
    assert sc[("phone", "+13302624411")].band == "probable"
    assert sc[("phone", "+17402629876")].band == "uncertain"                       # another John Example, 60 miles away
    assert sc[("phone", "+13302627777")].band == "uncertain"                       # John R at John Q's home
    assert not p.flags["absentee"]["on"] and not p.flags["mailing_differs"]["on"] and "inherited" not in p.flags
    with e.db() as s:
        assert {r.field for r in s.scalars(select(Review))} >= {"owner", "mailing", "parcel", "phone"}
        raw = s.scalar(select(RawRecord))
        assert raw.url and raw.fetched and raw.body


def test_llc_owner(e, ask):
    p, sc, ev = look(e, e.research(ask("202 Oak Ave")))
    on = {k for k, v in p.flags.items() if v["on"]}
    assert on == {"llc", "absentee", "mailing_differs", "out_of_state", "recent", "multi", "distressed"} and all(v["why"] for v in p.flags.values())
    with e.db() as s:
        b = s.scalar(select(Business).where(Business.number == "L100"))
        who = s.scalars(select(Person).join(Link, Link.person_id == Person.id).where(Link.of_business_id == b.id)).all()
        assert b.status == "ACTIVE" and [x.display for x in who] == ["Drew Managerson"] and not s.scalar(select(Business).where(Business.number == "L200"))
    assert sc[("phone", "+13052621212")].band == "probable"


def test_inherited_needs_a_paper(e, ask):
    p, _, _ = look(e, e.research(ask("303 Pine Rd")))
    assert p.flags["inherited"]["on"] and "EXECUTOR" in p.flags["inherited"]["why"]
    p, _, _ = look(e, e.research(ask("404 Birch Ct")))
    assert p.flags["estate"]["on"] and "inherited" not in p.flags and "unpaid" in p.flags["distressed"]["why"]


def test_number_that_moved_on(e, ask):
    _, sc, ev = look(e, e.research(ask("303 Pine Rd")))
    assert sc[("phone", "+13302623030")].band == "conflicting" and any(x.stance == "conflicts" and "STRANGER" in x.why for x in ev)


def test_newer_deed_conflicts(e, ask):
    p, sc, ev = look(e, e.research(ask("505 Cedar Ln")))
    assert sc[("owner", p.owner)].band == "conflicting" and any(x.stance == "conflicts" and x.value == "NEWBUYER JORDAN" for x in ev)


def test_several_units_are_not_guessed(e, ask):
    r = e.research(ask("606 Elm St"))
    p, sc, ev = look(e, r)
    assert r["outcome"] == "several parcels" and p.owner == "" and sum(x.stance == "info" for x in ev) == 2
    assert look(e, e.research(ask("606 Elm St Unit 2")))[0].owner == "UNIT TWO OWNER"


def test_a_lesser_list_does_not_settle_which_of_several_parcels_it_is(tmp_path, db_url, ask):
    """The county's list has two parcels at this address. A copy that knows only one of them is shown and called unsure, unless it says which unit it is."""
    import httpx

    from world import COUNTIES, HOMES, LAYER, SOURCES, World, home
    e = engine(tmp_path, World(HOMES + [home("20-001", "FIRST LAND LLC", "12 SHARED ST"), home("20-002", "SECOND PAT", "12 SHARED ST")]), db=db_url)
    copy = {**LAYER, "key": "gis-copy", "name": "Old copy", "url": "https://old.sample.test/FeatureServer/0", "origin": "OH county assessors", "reliability": 78}
    e.reg.seed(SOURCES, [LAYER, copy], [{**COUNTIES[0], "sources": ["gis-sample", "gis-copy"]}])
    row = {"PARCEL_ID": "20-002", "OWNER_NAME": "SECOND PAT", "SITE_ADDRESS": "12 SHARED ST", "SITE_CITY": "SAMPLETON", "SITE_ZIP": "44999", "TAX_YEAR": "2026"}
    e.world.down["old.sample.test"] = lambda: httpx.Response(200, json={"features": [{"attributes": row}]})
    r = e.research(ask("12 Shared St"))
    p, sc, ev = look(e, r)
    own = sc[("owner", p.owner)]
    assert p.owner == "SECOND PAT" and own.band == "uncertain" and any("several parcels with different owners" in w["text"] for w in own.why) and sum("one of several parcels" in x.why for x in ev) == 2
    assert "it can be one of the others" in answer(e, p.id)["owner"]["review"]
    row["SITE_ADDRESS"] = "12 SHARED ST UNIT 5"
    p, sc, _ = look(e, e.research(ask("12 Shared St Unit 5")))
    assert p.owner == "SECOND PAT" and sc[("owner", p.owner)].band == "probable" and answer(e, p.id)["owner"]["review"] == ""


def test_what_a_lesser_list_has_to_say_to_settle_it():
    from types import SimpleNamespace as N

    from skiptrace.engine import Engine
    from skiptrace.text import parse_line
    case = lambda want, *rows: N(ask=N(addr=parse_line(want)), several=[N(f=N(data={"site": parse_line(x)})) for x in rows])
    says = lambda want, at, *rows: Engine._settles(case(want, *rows), parse_line(at))
    A, B = "12 Shared St, Sampleton, OH 44999", "12 Shared St Unit A-5, Sampleton, OH 44999"
    assert not says(A, A, A, A) and not says(A, B, A, A) and not says(B, A, A, A) and says(B, "12 Shared St Unit A5, Sampleton, OH 44999", A, A)
    assert says(A, A, "12 Shared St", "12 Shared St") and not says(A, "12 Shared St", "12 Shared St", "12 Shared St")                  # the better list does not say the towns: its two can be in two of them


def test_po_box_is_not_absentee(e, ask):
    p, _, _ = look(e, e.research(ask("707 Ash Dr")))
    assert p.flags["mailing_differs"]["on"] and not p.flags["absentee"]["on"]


def test_not_found_and_no_source(e, ask):
    assert e.research(ask("999 Nowhere St"))["outcome"] == "not found"
    r = e.research(ask("1 Any St", county="Nodata"))
    assert r["outcome"] == "no source here" and "assessor.nodata.test" in r["notes"][0]


def test_apn_and_missing_county(e):
    assert e.research({"apn": "10-006", "county": "Sample", "state": "OH"})["owner"] == "TESTER ROBERT A"
    assert e.research({"address": "101 Maple St, Sampleton, OH 44999"})["owner"] == "EXAMPLE JOHN Q"                # county comes from the map


def test_again_changes_nothing(e, ask):
    q = ask("101 Maple St", lead_id="1001", crm={})
    e.research(q)
    one = counts(e)
    for _ in range(3):
        e.research(q)
    assert counts(e) == one


def test_source_history_is_kept(e, ask):
    e.research(ask("101 Maple St"))
    e.world.lite.execute("update parcels set OWNER_NAME='SOMEBODY NEW', TAX_YEAR='2027' where PARCEL_ID='10-001'")
    p, sc, _ = look(e, e.research(ask("101 Maple St")))
    assert p.owner == "SOMEBODY NEW" and sc[("owner", "SOMEBODY NEW")].band == "conflicting"
    with e.db() as s:
        assert len(s.scalars(select(RawRecord).join(Source, RawRecord.source_id == Source.id).where(Source.key == "gis-sample")).all()) == 2


def test_source_down(e, ask):
    e.research(ask("101 Maple St"))
    e.world.down["gis.sample.test"] = 503
    import skiptrace.net as net
    net.time.sleep, keep = (lambda s: None), net.time.sleep
    try:
        r = e.research(ask("101 Maple St"))
        assert r["retry"] and r["errors"] and r["owner"] == "EXAMPLE JOHN Q"                                          # what was known stays when a source is away
        for _ in range(5):
            r = e.research(ask("404 Birch Ct"))
        assert e.reg.summary()["total"]["down"] == 1
        e.world.down.clear()
        assert e.reg.check("gis-sample")["ok"] and e.reg.summary()["total"]["tested"] == 1
    finally:
        net.time.sleep = keep


def test_source_that_keeps_failing_is_never_called_missing(e, ask):
    import skiptrace.net as net
    import skiptrace.registry as reg
    e.world.down["gis.sample.test"] = 522
    net.time.sleep, keep = (lambda s: None), net.time.sleep
    try:
        for _ in range(reg.FAILS):
            e.research(ask("404 Birch Ct"))
        n = len(e.world.asked)
        r = e.research(ask("101 Maple St"))
        assert not any("gis.sample.test" in x for x in e.world.asked[n:])                         # it is left alone
        assert r["outcome"] == "source did not answer" and r["retry"] and "asked again after" in r["errors"][0] and "No free county source" not in " ".join(r["notes"])
        e.world.down.clear()
        assert e.research(ask("101 Maple St"))["outcome"] == "source did not answer"              # still resting
        e.reg._rest["gis-sample"] = 1                                                             # the rest is over: it comes back without anybody's help
        assert e.research(ask("101 Maple St"))["outcome"] == "owner found" and e.reg.summary()["total"]["tested"] == 1
    finally:
        net.time.sleep = keep


def test_source_that_changed_its_columns(e, ask):
    import httpx
    e.world.down["gis.sample.test"] = lambda: httpx.Response(200, json={"error": {"code": 400, "message": "Invalid field"}})
    r = e.research(ask("101 Maple St"))
    assert not r["retry"] and "Invalid field" in " ".join(r["notes"]) and r["outcome"] == "source did not answer"
    e.world.down["gis.sample.test"] = lambda: httpx.Response(200, text="<html>maintenance</html>")
    assert "did not answer with data" in " ".join(e.research(ask("101 Maple St"))["notes"])


def test_blocked_source_is_not_retried(e, ask):
    e.world.down["gis.sample.test"] = 403
    n = len(e.world.asked)
    e.research(ask("101 Maple St"))
    assert sum("gis.sample.test" in x for x in e.world.asked[n:]) == 1


def test_crm_contacts_and_team_findings(e, ask):
    crm = {"contacts": [{"phone": "330-262-8080", "name": "John", "verdict": "owner", "source": "Phone Finder"}, {"phone": "330-262-4411", "name": "", "verdict": "wrong", "source": "Phone Finder"}]}
    _, sc, _ = look(e, e.research(ask("101 Maple St", lead_id="1001", crm=crm)))
    assert sc[("phone", "+13302628080")].band == "verified" and sc[("phone", "+13302624411")].value == 0


def test_the_person_the_list_behind_a_lead_names(e, ask):
    """An off-market lead comes with a person to look up and a mailing address: both are asked for, and the wrong place is not enough."""
    crm = {"people": ["Maria Placeholder"], "mail": "77 Faraway Ln, Othertown, OH 44888"}
    d, sc, _ = look(e, e.research(ask("202 Oak Ave", lead_id="1002", crm=crm)))
    x = sc[("phone", "+13302623030")]
    assert x.value >= 50, x.why
    _, sc, _ = look(e, e.research(ask("202 Oak Ave", lead_id="1002", crm={**crm, "mail": "5 Nowhere St, Elsetown, OH 43001"})))
    assert getattr(sc.get(("phone", "+13302623030")), "value", 0) < 50
    assert e.told(type("C", (), {"crm": {"people": ["Sample Homes LLC", ""], "mail": "nothing"}})) == ([], None)


def test_forget_and_suppress(e, ask):
    e.suppress("phone", "330-262-4411", "asked", "t")
    r = e.research(ask("101 Maple St", lead_id="1001"))
    assert ("phone", "+13302624411") not in look(e, r)[1]
    e.research(ask("202 Oak Ave"))
    e.research(ask("204 Oak Ave"))
    with e.db() as s:
        ids = list(s.scalars(select(Property.id)))
    e.forget(ids[1], "t")
    with e.db() as s:
        assert s.scalar(select(Business).where(Business.number == "L100"))                                      # still used by the other home
    for i in (ids[0], ids[2]):
        e.forget(i, "t")
    left = counts(e)
    assert not any(left.values()), left
    assert audit.verify(e.db)["ok"]


def test_log_shows_a_change(e):
    for i in range(5):
        audit.log(e.db, "t", "x", i)
    assert audit.verify(e.db) == {"ok": True, "lines": 5}
    with e.db() as s:
        s.get(Audit, 3).detail = {"changed": 1}
        s.commit()
    assert audit.verify(e.db)["broken_at"] == 3
    with e.db() as s:
        s.delete(s.get(Audit, 3))
        s.commit()
    assert not audit.verify(e.db)["ok"]


def test_owner_name_search(e):
    r = e.owned_by("Sample Rentals", "OH", "39999")
    assert {x["apn"] for x in r["rows"]} == {"10-002", "10-003"} and e.owned_by("Sample Rentals", "OH", "39998")["notes"]


def test_very_long_and_odd_text_is_kept(tmp_path, db_url):
    from world import World, engine, home
    e = engine(tmp_path, World([home("9" * 90, "LONGNAME " * 60, "101 MAPLE ST", use="ZERO" * 100)]), db_url)
    r = e.research({"address": "101 Maple St", "city": "Sampleton", "state": "OH", "zip": "44999"}, "t")
    assert r["outcome"] == "owner found", r
    e.eng.dispose()


def test_two_lists_of_one_tax_roll_count_once(e, ask):
    from world import COUNTIES, LAYER, SOURCES
    copy = {**LAYER, "key": "gis-copy", "name": "OH parcels", "url": LAYER["url"].replace("/P/", "/COPY/"), "origin": "OH county assessors", "reliability": 78}
    e.reg.seed(SOURCES, [LAYER, copy], [{**COUNTIES[0], "sources": ["gis-sample", "gis-copy"]}])
    with e.db() as s:
        s.scalar(select(Source).where(Source.key == "deeds")).enabled = 0                 # no recorder here: only the tax roll speaks
        s.commit()
    p, sc, ev = look(e, e.research(ask("101 Maple Street")))
    own = sc[("owner", p.owner)]
    said = [x for x in ev if x.field == "owner"]
    assert len({x.raw_id for x in said}) == 2 and {x.stance for x in said} == {"agrees", "repeat"}
    assert own.band == "probable" and any("only one office" in w["text"] for w in own.why) and not any("separate offices" in w["text"] for w in own.why)


def test_owner_name_without_the_commas_of_empty_columns():
    from skiptrace.sources.arcgis import tidy
    assert [tidy(x) for x in ("DOE, JOHN &, JANE DOE, ,", "DOE, JOHN Q", " , ,", "ACME CO., INC.", "SMITH & SONS LLC", None)] == ["DOE, JOHN & JANE DOE", "DOE, JOHN Q", "", "ACME CO., INC.", "SMITH & SONS LLC", ""]


def test_older_copy_says_so_until_the_better_list_answers(e, ask, tmp_path):
    import httpx

    import skiptrace.net as net
    from skiptrace.db import Item
    from skiptrace.jobs import Jobs
    from world import COUNTIES, LAYER, SOURCES
    copy = {**LAYER, "key": "gis-copy", "name": "Old copy", "url": "https://old.sample.test/FeatureServer/0", "origin": "OH county assessors", "reliability": 78}
    e.reg.seed(SOURCES, [LAYER, copy], [{**COUNTIES[0], "sources": ["gis-sample", "gis-copy"]}])
    old = {"PARCEL_ID": "20-002", "OWNER_NAME": "FORMER PAT", "SITE_ADDRESS": "404 BIRCH CT", "SITE_CITY": "SAMPLETON", "SITE_ZIP": "44999"}
    e.world.down["old.sample.test"] = lambda: httpx.Response(200, json={"features": [{"attributes": old}]})
    e.world.down["gis.sample.test"] = 503
    net.time.sleep, keep = (lambda s: None), net.time.sleep
    try:
        r = e.research(ask("404 Birch Ct"))
        p, sc, _ = look(e, r)
        own = sc[("owner", p.owner)]
        assert p.owner == "FORMER PAT" and r["better"] and not r["retry"] and own.value < 60 and any("gave no answer" in w["text"] for w in own.why)
        jobs = Jobs(e)
        j = jobs.create("x", [ask("404 Birch Ct")], "test")
        jobs.work(jobs._next())
        with e.db() as s:
            i = s.scalar(select(Item).where(Item.job_id == j["id"]))
            assert i.state == "queued" and i.retry_at
            i.retry_at = ""
            s.commit()
        e.world.down.pop("gis.sample.test")
        jobs.work(jobs._next())
        with e.db() as s:
            assert s.scalar(select(Item).where(Item.job_id == j["id"])).state == "done"
        q = e.research(ask("404 Birch Ct"))
        p, sc, _ = look(e, q)
        assert p.owner != "FORMER PAT" and not q["better"] and not any("gave no answer" in w["text"] for x in sc.values() for w in x.why)
    finally:
        net.time.sleep = keep
