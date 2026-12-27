"""Bulk runs, review, the CRM hand-over and permissions, through the same door the CRM page uses."""
import io
import threading
import time
import zipfile

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import func, select

from skiptrace import api, tables
from skiptrace import review as rv
from skiptrace.api import create_app
from skiptrace.db import Change, Contact, Evidence, Item, Job, Listed, Property, RawRecord, Review
from world import HOMES, Crm, World, engine, home

ORIGIN = "https://leomartinezqs.github.io"


class Door:
    def __init__(self, e, crm, monkeypatch, work=True):
        self.e, self.crm = e, crm
        monkeypatch.setattr(rv, "crm_call", lambda url, key, fn, args, timeout=60: (crm.ask(key), crm.call(fn, args))[1])
        self.app = create_app(e.cfg, e, crm.ask, work=work)
        self.c = TestClient(self.app, base_url=f"http://127.0.0.1:{e.cfg.port}")

    def __call__(self, how, path, who="key-owner", status=200, **k):
        r = self.c.request(how, path, headers={"x-token": self.e.cfg.token, "x-crm-key": who, "origin": ORIGIN}, **k)
        assert r.status_code == status, (path, r.status_code, r.text[:400])
        return r.json() if "json" in r.headers.get("content-type", "") else r.content


@pytest.fixture
def d(e, monkeypatch):
    x = Door(e, Crm(), monkeypatch)
    with x.c:
        yield x


def until(f, sec=60):
    end = time.time() + sec
    while time.time() < end:
        x = f()
        if x:
            return x
        time.sleep(0.05)
    raise AssertionError("took too long")


def csv(rows, head="Property Address,City,State,Zip,County"):
    return {"file": ("list.csv", io.BytesIO((head + "\n" + "\n".join(rows)).encode()), "text/csv")}


def many(n):
    return [home(f"20-{i:04}", f"MADEUP{chr(65 + i % 26)} PERSON{chr(65 + i // 26 % 26)}", f"{1000 + i} QUARRY RD") for i in range(n)]


# ------------------------------------------------------------------ the door
def test_locks(d):
    ok = {"x-token": d.e.cfg.token, "x-crm-key": "key-owner", "origin": ORIGIN}
    get = lambda path="/me", **h: d.c.get(path, headers={k: v for k, v in {**ok, **h}.items() if v}).status_code
    assert get() == 200
    assert get(**{"x-token": "wrong"}) in (401, 403) and get(**{"x-token": ""}) in (401, 403)
    assert get(**{"x-crm-key": "nope"}) in (401, 403) and get(**{"x-crm-key": ""}) in (401, 403)
    assert get(origin="https://evil.test") == 403
    assert get(host="evil.test") == 421
    assert get("/health", **{"x-token": "", "x-crm-key": ""}) == 200
    p = d.c.options("/me", headers={"origin": ORIGIN, "access-control-request-method": "GET", "access-control-request-headers": "x-token,x-crm-key", "access-control-request-private-network": "true"})
    assert p.status_code == 200 and p.headers["access-control-allow-origin"] == ORIGIN and p.headers["access-control-allow-private-network"] == "true"
    for path in ("/docs", "/openapi.json", "/redoc"):
        assert get(path) == 404


def test_every_route_is_locked(d):
    free = []
    for r in d.app.routes:
        for m in getattr(r, "methods", ()) or ():
            if m in ("HEAD", "OPTIONS"):
                continue
            x = d.c.request(m, r.path.replace("{pid}", "1").replace("{rid}", "1").replace("{jid}", "1").replace("{sid}", "1").replace("{kind}", "phone").replace("{what}", "pause").replace("{fips}", "39999").replace("{key}", "x").replace("{part}", "y"), json={})
            if x.status_code not in (401, 403):
                free.append((m, r.path, x.status_code))
    assert [f[1] for f in free] == ["/health"], free


def test_roles(d, ask):
    look = {"json": ask("101 Maple St")}
    d("POST", "/lookup", "key-viewer", 403, **look)
    r = d("POST", "/lookup", "key-maker", **look)
    ids = [x["id"] for x in r["property"]["reviews"]] or [1]
    d("POST", "/reviews/decide", "key-maker", 403, json={"ids": ids, "action": "approve"})
    d("POST", "/sync/apply", "key-maker", 403, json={"ids": ids, "confirm": "x"})
    d("DELETE", f"/properties/{r['property_id']}", "key-manager", 403)
    d("PUT", "/settings", "key-manager", 403, json={"skip_days": 1})
    d("POST", "/sources/1", "key-manager", 403, json={"enabled": False})
    assert d("GET", "/me", "key-maker")["role"] == "researcher" and d("GET", "/me", "key-viewer")["role"] == "viewer"


def test_no_key_is_kept(d, ask, tmp_path):
    d("POST", "/lookup", json=ask("101 Maple St"))
    for f in tmp_path.rglob("*"):
        if f.is_file():
            assert b"key-owner" not in f.read_bytes(), f


# ------------------------------------------------------------------ bulk
def test_bulk_list(d):
    f = csv(["101 Maple St,Sampleton,OH,44999,Sample", "202 Oak Ave,Sampleton,OH,44999,Sample", "101 MAPLE STREET,Sampleton,OH,44999,Sample", "no number here,Sampleton,OH,44999,Sample", "999 Nowhere St,Sampleton,OH,44999,Sample"])
    p = d("POST", "/jobs/preview", files=f)
    assert p["mapping"]["address"] == "Property Address" and p["lines"] == 5 and p["not_usable"] == 1
    j = d("POST", "/jobs", files=csv(["101 Maple St,Sampleton,OH,44999,Sample", "202 Oak Ave,Sampleton,OH,44999,Sample", "101 MAPLE STREET,Sampleton,OH,44999,Sample", "no number here,Sampleton,OH,44999,Sample", "999 Nowhere St,Sampleton,OH,44999,Sample"]))
    st = until(lambda: (s := d("GET", f"/jobs/{j['id']}"))["state"] == "done" and s)
    assert st["counts"] == {"queued": 0, "running": 0, "done": 3, "failed": 0, "bad": 2}, st
    assert "same property as line 2" in {r["note"] for r in st["rows"]}
    again = d("POST", "/jobs", files=csv(["101 Maple St,Sampleton,OH,44999,Sample", "202 Oak Ave,Sampleton,OH,44999,Sample", "101 MAPLE STREET,Sampleton,OH,44999,Sample", "no number here,Sampleton,OH,44999,Sample", "999 Nowhere St,Sampleton,OH,44999,Sample"]))
    assert again["again"] and again["id"] == j["id"]
    out = d("GET", f"/jobs/{j['id']}/export.csv").decode("utf-8-sig")
    assert "Maple" in out and "JOHN" in out.upper() and "SAMPLE RENTALS LLC" in out.upper()
    from openpyxl import load_workbook
    wb = load_workbook(io.BytesIO(d("GET", f"/jobs/{j['id']}/export.xlsx")))
    assert wb["Results"].max_row == 6


def test_street_and_county_only(d):
    """Many county rolls leave the city out. The state column has to count then, and the county's own record fills in the place."""
    from skiptrace.jobs import clean
    j = d("POST", "/jobs", files=csv(["101 Maple St,,OH,,Sample"]))
    st = until(lambda: (s := d("GET", f"/jobs/{j['id']}"))["state"] == "done" and s)
    assert st["counts"]["done"] == 1 and st["counts"]["bad"] == 0, st
    assert "101 MAPLE ST, SAMPLETON, OH 44999" in d("GET", f"/jobs/{j['id']}/export.csv").decode("utf-8-sig").upper()
    k = [clean({"address": "101 Maple St", "state": "OH", "county": c})[0] for c in ("Sample", "Other")]
    assert all(k) and k[0] != k[1]
    assert clean({"address": "101 Maple St", "county": "Sample"})[1] == "no state"


def test_excel_in(d):
    from openpyxl import Workbook
    wb = Workbook()
    wb.active.append(["Address", "City", "State", "ZIP"])
    wb.active.append(["101 Maple St", "Sampleton", "OH", 44999])
    b = io.BytesIO()
    wb.save(b)
    j = d("POST", "/jobs", files={"file": ("a.xlsx", b.getvalue(), "application/octet-stream")})
    assert until(lambda: (s := d("GET", f"/jobs/{j['id']}"))["state"] == "done" and s)["counts"]["done"] == 1


def test_500_lines_cut_off_and_resumed(tmp_path, db_url, monkeypatch):
    """Acceptance tests 7 and 11: 520 lines, the program is killed in the middle, a new one finishes, nothing twice."""
    from skiptrace.jobs import Jobs
    w = World(HOMES + many(520))
    w.delay = 0.004
    e1 = engine(tmp_path, w, db_url)
    rows = [{"address": h["SITE_ADDRESS"], "city": "Sampleton", "state": "OH", "zip": "44999", "county": "Sample"} for h in many(520)]
    j1 = Jobs(e1, 4)
    jid = j1.create("big", rows, "tester")["id"]
    j1.start()
    until(lambda: j1.status(jid)["counts"]["done"] > 60)
    # a power cut: the workers never get to write their result, their lines stay "running"
    monkeypatch.setattr(j1, "_done", lambda *a: None)
    monkeypatch.setattr(j1, "_again", lambda *a: None)
    time.sleep(0.3)
    j1._stop.set()
    [t.join(10) for t in j1._threads]
    cut = j1.status(jid)["counts"]
    assert cut["running"] > 0 and cut["queued"] > 0, cut
    e1.eng.dispose()
    e2 = engine(tmp_path, w, db_url)
    j2 = Jobs(e2, 4)
    assert j2.start() == cut["running"]
    st = until(lambda: (s := j2.status(jid))["state"] == "done" and s, 180)
    j2.stop()
    assert st["counts"] == {"queued": 0, "running": 0, "done": 520, "failed": 0, "bad": 0}, st
    with e2.db() as s:
        n = lambda q: s.scalar(q)
        assert n(select(func.count()).select_from(Property)) == 520
        assert n(select(func.count(func.distinct(Property.key)))) == 520
        assert n(select(func.count()).select_from(RawRecord)) == n(select(func.count()).select_from(select(RawRecord.source_id, RawRecord.hash).distinct().subquery()))
        per = s.execute(select(Evidence.property_id, func.count()).group_by(Evidence.property_id)).all()
        assert len({c for _, c in per}) == 1, "a line that ran twice kept its evidence twice"
        assert n(select(func.max(Item.tries))) <= 2
    e2.eng.dispose()


def test_pause_resume_cancel(d):
    d.e.world.delay = 0.03
    j = d("POST", "/jobs", files=csv([f"{h['SITE_ADDRESS']},Sampleton,OH,44999,Sample" for h in many(80)]))["id"]
    until(lambda: d("GET", f"/jobs/{j}")["counts"]["done"] > 3)
    d("POST", f"/jobs/{j}/pause")
    a = until(lambda: (c := d("GET", f"/jobs/{j}")["counts"])["running"] == 0 and c)["done"]      # the lines that had begun are finished first, however slow the computer is
    time.sleep(0.6)
    c = d("GET", f"/jobs/{j}")["counts"]
    assert c["done"] == a < 80 and c["running"] == 0 and c["queued"] == 80 - a, c
    d("POST", f"/jobs/{j}/resume")
    until(lambda: d("GET", f"/jobs/{j}")["counts"]["done"] > a)
    d("POST", f"/jobs/{j}/cancel")
    d("POST", f"/jobs/{j}/resume", status=400, json={})


def test_retry_then_give_up_then_retry_by_hand(d, monkeypatch):
    monkeypatch.setattr("skiptrace.jobs.WAIT", (0, 0, 0))
    monkeypatch.setattr("skiptrace.net.time.sleep", lambda *_: None)
    d.e.world.down["gis.sample.test"] = 503
    j = d("POST", "/jobs", files=csv(["101 Maple St,Sampleton,OH,44999,Sample"]))["id"]
    st = until(lambda: (s := d("GET", f"/jobs/{j}"))["state"] == "done" and s, 20)
    assert st["counts"]["failed"] == 1 and st["rows"][0]["tries"] == 4 and "503" in st["rows"][0]["note"], st
    d.e.world.down.clear()
    d.e.http._pause.clear()
    d("POST", f"/jobs/{j}/retry")
    st = until(lambda: (s := d("GET", f"/jobs/{j}"))["state"] == "done" and s, 20)
    assert st["counts"] == {"queued": 0, "running": 0, "done": 1, "failed": 0, "bad": 0}


def test_one_bad_line_does_not_stop_the_run(d, monkeypatch):
    monkeypatch.setattr("skiptrace.jobs.WAIT", (0, 0, 0))
    real = d.e.research
    monkeypatch.setattr(d.e, "research", lambda q, by: (_ for _ in ()).throw(RuntimeError("boom")) if "202" in q["address"] else real(q, by))
    j = d("POST", "/jobs", files=csv(["101 Maple St,Sampleton,OH,44999,Sample", "202 Oak Ave,Sampleton,OH,44999,Sample", "303 Pine Rd,Sampleton,OH,44999,Sample"]))["id"]
    st = until(lambda: (s := d("GET", f"/jobs/{j}"))["state"] == "done" and s, 20)
    assert st["counts"]["done"] == 2 and st["counts"]["failed"] == 1


def test_one_slow_state_does_not_hold_up_the_others(d, monkeypatch):
    gate, real = threading.Event(), d.e.research
    monkeypatch.setattr(d.e, "research", lambda q, by: (gate.wait(20) if q["state"] == "FL" else 0) and None or real(q, by))
    j = d("POST", "/jobs", files=csv([f"{n} Palm St,Slowtown,FL,33999,Slow" for n in range(100, 130)] + ["101 Maple St,Sampleton,OH,44999,Sample", "202 Oak Ave,Sampleton,OH,44999,Sample"]))["id"]
    try:
        assert until(lambda: d("GET", f"/jobs/{j}")["counts"]["done"] == 2, 10)         # Ohio is through while Florida still waits
    finally:
        gate.set()
    assert until(lambda: (s := d("GET", f"/jobs/{j}"))["state"] == "done" and s, 20)["counts"]["done"] == 32


def test_database_away_for_a_moment(d, monkeypatch):
    from sqlalchemy.exc import OperationalError
    jobs, n = d.app.state.jobs, {"n": 0}
    real = jobs._next

    def shaky():
        n["n"] += 1
        if n["n"] < 4:
            raise OperationalError("select 1", {}, Exception("the database is away"))
        return real()
    monkeypatch.setattr(jobs, "_next", shaky)
    monkeypatch.setattr("skiptrace.jobs.time.sleep", lambda *_: None)
    j = d("POST", "/jobs", files=csv(["101 Maple St,Sampleton,OH,44999,Sample"]))["id"]
    assert until(lambda: (s := d("GET", f"/jobs/{j}"))["state"] == "done" and s, 20)["counts"]["done"] == 1


def test_result_that_cannot_be_saved_does_not_hang_the_run(d, monkeypatch):
    monkeypatch.setattr("skiptrace.jobs.WAIT", (0, 0, 0))
    monkeypatch.setattr("skiptrace.jobs.time.sleep", lambda *_: None)
    jobs, real = d.app.state.jobs, d.app.state.jobs._done
    monkeypatch.setattr(jobs, "_done", lambda i, state, outcome, *a: real(i, state, outcome, *a) if outcome == "error" else (_ for _ in ()).throw(RuntimeError("value too long")))
    j = d("POST", "/jobs", files=csv(["101 Maple St,Sampleton,OH,44999,Sample"]))["id"]
    st = until(lambda: (s := d("GET", f"/jobs/{j}"))["state"] == "done" and s, 20)
    assert st["counts"]["failed"] == 1 and "could not be saved" in st["rows"][0]["note"]


# ------------------------------------------------------------------ review and the CRM
def lead(d, ask, street="101 Maple St", lead_id="1001"):
    L = d.crm.leads[lead_id]
    r = d("POST", "/lookup", json=ask(street, lead_id=lead_id, crm={"phones": L["phones"], "emails": L["emails"], "owner": L["owner"], "mailing": L["mailing"], "parcel": L["parcel"]}))
    return {x["field"] + (":" + x["new"] if x["field"] in ("phone", "email") else ""): x for x in d("GET", "/reviews?lead=" + lead_id)["rows"]}, r


def test_only_approved_fields_reach_the_crm(d, ask):
    """Acceptance tests 8, 9 and 10."""
    q, _ = lead(d, ask)
    assert {"owner", "mailing", "parcel"} <= set(q) and all(x["state"] == "open" for x in q.values())
    phones = [x for k, x in q.items() if k.startswith("phone")]
    assert phones
    before = {k: v if isinstance(v, str) else list(v) for k, v in d.crm.leads["1001"].items()}
    assert d("POST", "/sync/preview", json={})["changes"] == []
    assert d.crm.leads["1001"] == before                                       # research alone changes nothing
    d("POST", "/reviews/decide", json={"ids": [q["owner"]["id"]], "action": "approve"})
    d("POST", "/reviews/decide", json={"ids": [q["parcel"]["id"]], "action": "reject", "note": "not needed"})
    p = d("POST", "/sync/preview", json={})
    assert [c["field"] for c in p["changes"]] == ["owner"]
    d("POST", "/sync/apply", status=400, json={"confirm": "guess"})
    assert d.crm.leads["1001"] == before
    r = d("POST", "/sync/apply", json={"confirm": p["confirm"]})
    assert r["counts"]["applied"] == 1
    assert d.crm.leads["1001"]["owner"] and {k: v for k, v in d.crm.leads["1001"].items() if k != "owner"} == {k: v for k, v in before.items() if k != "owner"}
    c = d("GET", "/changes")["rows"]
    assert len(c) == 1 and c[0]["before"] == "" and c[0]["after"] == q["owner"]["new"]
    d("POST", "/sync/apply", status=400, json={"confirm": p["confirm"]})      # pressing twice sends nothing twice
    assert d("GET", "/qa")["log"]["ok"]


def test_a_rejected_value_is_not_proposed_again(d, ask):
    q, _ = lead(d, ask)
    d("POST", "/reviews/decide", json={"ids": [q["parcel"]["id"]], "action": "reject"})
    q2, _ = lead(d, ask)
    assert "parcel" not in {k for k, x in q2.items() if x["state"] == "open"}


def test_crm_changed_in_between(d, ask):
    q, _ = lead(d, ask)
    d("POST", "/reviews/decide", json={"ids": [q["owner"]["id"]], "action": "approve"})
    p = d("POST", "/sync/preview", json={})
    d.crm.leads["1001"]["owner"] = "SOMEONE TYPED THIS"
    r = d("POST", "/sync/apply", json={"confirm": p["confirm"]})
    assert r["counts"]["conflict"] == 1 and d.crm.leads["1001"]["owner"] == "SOMEONE TYPED THIS"
    x = next(x for x in d("GET", "/reviews?lead=1001")["rows"] if x["field"] == "owner")
    assert x["state"] == "open" and x["old"] == "SOMEONE TYPED THIS"


def test_answer_lost_on_the_way_back(d, ask, monkeypatch):
    """The CRM wrote it but the answer got lost: sending again must not write twice."""
    q, _ = lead(d, ask)
    tel = next(x for k, x in q.items() if k.startswith("phone"))
    d("POST", "/reviews/decide", json={"ids": [tel["id"]], "action": "approve"})
    p = d("POST", "/sync/preview", json={})
    real = d.crm.call
    monkeypatch.setattr(d.crm, "call", lambda fn, a: (real(fn, a), (_ for _ in ()).throw(rv.CrmError("lost")))[1])
    d("POST", "/sync/apply", status=502, json={"confirm": p["confirm"]})
    monkeypatch.setattr(d.crm, "call", real)
    r = d("POST", "/sync/apply", json={"confirm": d("POST", "/sync/preview", json={})["confirm"]})
    assert r["counts"]["already"] == 1 and d.crm.leads["1001"]["phones"].count(tel["new"]) == 1


def test_crm_down(d, ask):
    q, _ = lead(d, ask)
    d("POST", "/reviews/decide", json={"ids": [q["owner"]["id"]], "action": "approve"})
    p = d("POST", "/sync/preview", json={})
    d.crm.down = True
    d("POST", "/sync/apply", status=502, json={"confirm": p["confirm"]})
    d.crm.down = False
    assert d("POST", "/sync/apply", json={"confirm": d("POST", "/sync/preview", json={})["confirm"]})["counts"]["applied"] == 1


def test_whole_result_wrong_and_conflict(d, ask):
    q, r = lead(d, ask)
    tel = next(x for k, x in q.items() if k.startswith("phone"))
    d("POST", "/reviews/decide", json={"ids": [tel["id"]], "action": "wrong", "note": "asked, not him"})
    d("POST", "/reviews/decide", json={"property": r["property_id"], "action": "approve"})
    st = {x["field"] + x["new"]: x["state"] for x in d("GET", "/reviews?state=all&lead=1001")["rows"]}
    assert st["phone" + tel["new"]] == "wrong" and st["owner" + q["owner"]["new"]] == "approved"
    q2, r2 = lead(d, ask)                                                     # a number marked wrong stays wrong after new research
    s = next(x for x in r2["property"]["scores"] if x["subject"] == tel["new"])
    assert s["band"] not in ("verified", "probable"), s
    assert not [x for x in d("GET", "/reviews?lead=1001")["rows"] if x["new"] == tel["new"]]


def test_do_not_call(d, ask):
    q, _ = lead(d, ask)
    tel = next(x for k, x in q.items() if k.startswith("phone"))["new"]
    assert d("GET", "/check/phone?value=" + tel.replace("+", "%2B"))["dnc"] == "not checked"
    n = tel[-10:]
    d("POST", "/dnc", files={"file": ("dnc.txt", f"{n[:3]},{n[3:]}\n{n[:3]}5559999\n".encode())})
    assert d("GET", "/check/phone?value=" + tel.replace("+", "%2B"))["dnc"] == "on"
    assert next(x for x in d("GET", "/reviews?lead=1001")["rows"] if x["new"] == tel)["dnc"] == "on"


def test_pages_have_data(d, ask):
    r = lead(d, ask)[1]
    lead(d, ask, "202 Oak Ave")
    d("POST", "/lookup", json=ask("303 Pine Rd"))
    b = d("GET", "/dashboard")
    assert b["properties"] == 3 and b["with_owner"] == 3 and b["coverage"]
    assert d("GET", "/properties?q=maple")["total"] == 1 and d("GET", "/properties?flags=llc")["total"] == 1, d("GET", "/properties")["rows"][0]["flags"]
    assert d("GET", "/properties?flags=llc,absentee")["total"] == 1 and d("GET", "/properties?flags=llc,inherited")["total"] == 0
    assert d("GET", "/contacts/phone")["total"] >= 1 and d("GET", "/contacts/email")["rows"][0]["sources"]
    line = lambda: [(d("GET", "/check/phone?value=3302624411")["type"],), *{(x["checks"]["line_type"],) for x in d("GET", "/contacts/phone?q=2624411")["rows"]}, (d("GET", f"/properties/{r['property_id']}")["contacts"]["+13302624411"]["checks"]["line_type"],)]
    assert line() == [("mobile",)] * 3
    with d.e.db() as s:                                                # found before the program had the number table
        for c in s.scalars(select(Contact)):
            c.checks = {k: v for k, v in c.checks.items() if k not in ("line_type", "type")}
        s.commit()
    assert line() == [("mobile",)] * 3
    f = d("GET", "/businesses?q=sample")["rows"]
    assert f and f[0]["people"] and f[0]["properties"]
    assert d("GET", "/registers?name=Sample Rentals LLC&state=FL")["rows"]
    p = d("GET", f"/properties/{r['property_id']}")
    assert p["transfers"] and p["evidence"] and p["scores"] and p["matches"]
    assert d("GET", f"/raw/{p['evidence'][0]['raw']}")["source"]
    assert d("GET", "/coverage?state=OH")["rows"] and d("GET", "/sources")["rows"]
    assert d("GET", "/duplicates")["people"] > 0 and d("GET", "/history")["total"] > 3
    assert d("GET", "/owners?name=example&state=OH&county=Sample")
    x = d("POST", "/defects", json={"what": "Test line", "severity": "low"})
    assert d("POST", "/defects", json={"id": x["id"], "state": "fixed", "retest": "passed"})["state"] == "fixed"
    assert d("GET", "/qa")["defects"] and d("GET", "/settings")["workers"]
    s = next(x for x in d("GET", "/sources")["rows"] if x["key"] == "permits")
    assert d("POST", f"/sources/{s['id']}/check")["ok"] is True
    d("POST", f"/sources/{s['id']}", json={"enabled": False})
    assert not d("GET", "/sources?q=licences")["rows"][0]["enabled"]


def test_clean_old_keeps_what_waits(d, ask):
    d("POST", "/clean", status=400, json={})
    lead(d, ask)
    r = d("POST", "/lookup", json=ask("606 Elm St Unit 1"))
    with d.e.db() as s:
        for p in s.scalars(select(Property)):
            p.researched = "2020-01-01T00:00:00Z"
        s.commit()
    d("PUT", "/settings", json={"keep_days": 30})
    assert d("POST", "/clean", json={})["deleted"] == 1
    d("GET", f"/properties/{r['property_id']}", status=404)


def test_bad_input_is_said_plainly(d):
    for b in ({}, {"address": "12 Oak St"}, {"address": "   "}):
        assert "error" in d("POST", "/lookup", status=400, json=b)
    d("POST", "/jobs", status=400, files={"file": ("x.csv", b"\x00\x01garbage", "text/csv")})
    d("POST", "/jobs", status=400, files={"file": ("x.xlsx", b"PKnotreally", "application/octet-stream")})
    d("GET", "/properties?q=%27;drop table property;--")
    d("GET", "/properties/99999", status=404)


def test_two_people_press_approve_at_once(d, ask):
    q, _ = lead(d, ask)
    d("POST", "/reviews/decide", json={"ids": [q["owner"]["id"]], "action": "approve"})
    c = d("POST", "/sync/preview", json={})["confirm"]
    got = []
    ts = [threading.Thread(target=lambda: got.append(d.c.post("/sync/apply", json={"confirm": c}, headers={"x-token": d.e.cfg.token, "x-crm-key": "key-owner"}).status_code)) for _ in range(5)]
    [t.start() for t in ts], [t.join() for t in ts]
    with d.e.db() as s:
        assert s.scalar(select(func.count()).select_from(Change)) == 1
    assert [x["result"] for x in d.crm.log].count("applied") == 1 and got.count(200) >= 1


# ------------------------------------------------------------------ lists from an office
HERE = {"address": "101 Maple St", "city": "Sampleton", "state": "OH", "zip": "44999"}


def said(d, who=HERE):
    return {p["shown"]: p for p in d("POST", "/api/skiptrace/lookup", json=who)["phones"]}


def test_a_register_with_a_line_for_each_dog(d):
    """Two phones on a line, the street in pieces, two dogs in one house, and people who left no phone."""
    head = "Tag,Owner First Name,Owner Last Name,STNBR,STDIR,STNAME,Apt,City,State,Zip,Home Phone,Cell Phone,Phone Type,Date Issued"
    john = "John,Example,101,,Maple St,,Sampleton,OH,44999,(330) 262-7001,1-330-262-7002 x5,cell,01/15/2026"
    r = d("POST", "/files/contacts", files=csv([f"1,{john}", f"2,{john}", "3,,,5,,Oak St,,Sampleton,OH,44999,3302627003,,,", "4,Kim,Silent,6,,Oak St,2,Sampleton,OH,44999,,n/a,,"], head), data={"name": "Dog licenses of Sample County", "rights": "Public record, sent by the county auditor"})
    assert (r["loaded"], r["skipped"], r["phones"]) == (2, 2, ["Home Phone", "Cell Phone"])
    p = said(d)
    assert [(p[n]["confidence"], p[n]["record_date"]) for n in ("(330) 262-7001", "(330) 262-7002")] == [("MEDIUM", "2026-01-15")] * 2


def test_a_long_packed_list_goes_on_in_the_background(d, monkeypatch):
    """A county's voters as they come: tabs, old Windows letters, no state, the date of the form, the mailing address, and a file next to them that explains the columns."""
    monkeypatch.setattr(api, "AT_ONCE", 1000)
    monkeypatch.setattr(tables, "MAX_ROWS", 10)
    head = "Voter ID\tName Last\tName Suffix\tName First\tName Middle\tResidence Address Line 1\tResidence City\tResidence Zip Code\tMailing Address Line 1\tMailing City\tMailing State\tMailing Zip\tBirth Date\tRegistration Date\tArea Code\tTelephone Number"
    rows = [f"{i}\tMu\u00f1oz\t\tAna \"Nita\"\tB\t{i} Test Rd\tSampleton\t44999\t\t\t\t\t\t02/03/2020\t330\t262{i:04}" for i in range(1000, 1400)]
    rows.append("9\tExample\tJr.\tPaula\t\t7 Far Rd\tElsewhere\t43999\tPO Box 12\tSampleton\tOH\t44999\t\t02/03/2025\t330\t262-7009")
    b = io.BytesIO()
    with zipfile.ZipFile(b, "w") as z:
        z.writestr("readme.txt", "Column,Meaning\nVoter ID,the number\n")
        z.writestr("SAM_1.txt", "\r\n".join([head, *rows[:300]]).encode("cp1252"))
        z.writestr("SAM_2.txt", "\r\n".join([head, *rows[300:]]).encode("cp1252"))
    r = d("POST", "/files/contacts", files={"file": ("sample.zip", b.getvalue(), "application/zip")}, data={"name": "Voters of Sample County", "rights": "Public record, sent by the elections office"})
    assert r["running"] and r["phones"] == ["Telephone Number"]
    f = until(lambda: (lambda x: not x["loading"]["running"] and x)(d("GET", "/files")))
    assert f["loading"]["error"] == "" and "401 people loaded" in f["loading"]["text"]
    with d.e.db() as s:
        one, last = s.scalars(select(Listed).where(Listed.phone.in_(("3302621000", "3302627009"))).order_by(Listed.phone)).all()
    assert (one.last, one.first, one.middle, one.number, one.street, one.city, one.zip, one.as_of) == ("MUNOZ", 'ANA "NITA"', "B", "1000", "TEST RD", "SAMPLETON", "44999", "2020-02-03")
    assert (last.gen, last.mail, last.as_of) == ("JR", "PO Box 12, Sampleton, OH 44999", "2025-02-03")


OTHERS = ["DOE JAMES ALLEN", "ROE SUSAN KAY", "MADEUP DAVID PAUL", "TESTING ROBERT DALE", "SAMPLE THOMAS RAY", "NOBODY DEBRA LYNN"]
HEAD = ["Owner Name", "Situs", "Phone"]
FULL = [[n, f"{i} WILLOW ST", 3302628000 + i] for i, n in enumerate(OTHERS, 10)]


def book(**sheets):
    b = io.BytesIO(tables.to_xlsx({k: (v[0], v[1:]) for k, v in sheets.items()}))
    return b.getvalue()


def packed(files):
    b = io.BytesIO()
    with zipfile.ZipFile(b, "w") as z:
        for n, x in files.items():
            z.writestr(n, x)
    return b.getvalue()


@pytest.mark.parametrize("name, body", [
    ("a.csv", "Sample County,,\nPrinted 12/28/2026,,\n" + "\n".join(",".join(map(str, r)) for r in [HEAD, *FULL, ["EXAMPLE JOHN QUINCY", "101 MAPLE ST", "330-262-7001"]])),
    ("a.csv", "Name;Address;City State Zip;Phone\nJOHN QUINCY EXAMPLE;101 MAPLE ST;SAMPLETON OH 44999;330.262.7001"),
    ("a.csv", 'Owner,Address,Phone\n' + "\n".join(f'{n},"{a}; SAMPLETON; OH",{p}' for n, a, p in [*FULL, ["EXAMPLE JOHN QUINCY", "101 MAPLE ST", "3302627001"]])),
    ("a.xlsx", book(Notes=[["Phones of owners"], ["for", "you"]], A=[HEAD, *FULL], B=[HEAD, ["EXAMPLE JOHN QUINCY", "101 MAPLE ST", 3302627001]])),
    ("a.zip", packed({"columns.txt": "Column,Meaning\nOwner Name,who owns it\n", "list.xlsx": book(A=[["Sample County"], HEAD, *FULL, ["EXAMPLE JOHN QUINCY", "101 MAPLE ST\nSAMPLETON, OH 44999", 3302627001]])})),
    ("a.csv", "Property Address,City,State,Zip,Owner,Address,City,State,Zip,Phone,Agent Phone\n101 MAPLE ST,SAMPLETON,OH,44999,EXAMPLE JOHN QUINCY,1 NEW HOME RD,OTHERTOWN,OH,44888,3302627001,3302629999")])
def test_a_list_as_the_office_sends_it(d, name, body):
    """A title above the heading, the last name first or not, no town and no ZIP, two sheets, Excel in a ZIP, two addresses under the same headings, the agent's phone next to the owner's."""
    d("POST", "/files/contacts", files={"file": (name, body, "x")}, data={"name": "Owners of Sample County", "rights": "Public record, sent by the county", "date": "2026-12-28"})
    p = said(d)
    assert p["(330) 262-7001"]["confidence"] == "MEDIUM" and "(330) 262-9999" not in p


def test_what_is_not_a_list(d):
    ask = lambda name, body, **k: d("POST", "/files/contacts", status=400, files={"file": (name, body, "x")}, data={"name": "Sample list", "rights": "it is ours", **k})["error"]
    assert "heading row" in ask("a.csv", b"only,heads") and "not a CSV" in ask("a.csv", b"\x00\x01,\n\x00") and "can't be opened" in ask("a.zip", b"PK\x03\x04junk")
    assert "name column" in ask("a.csv", b"Tag,Phone\n1,3302627001") and "why you may use it" in ask("a.csv", b"Name,Phone\nJane Doe,3302627001", rights="")
    b = io.BytesIO()
    with zipfile.ZipFile(b, "w") as z:
        z.writestr("picture.png", b"x")
    assert "no list in this packed file" in ask("a.zip", b.getvalue())
    assert "holds nobody" in ask("a.csv", b"Name,Phone\nJane Doe,12")
