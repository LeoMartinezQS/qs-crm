"""Measures the engine on real, labelled records: North Carolina's voter file, where the state gives every person one number for life.

    python tools/benchmark.py FOLDER [cases]

FOLDER holds ncvoterN.txt (today's file, one per county) and snap2023.tsv (the state's January 2023 file, the same counties). Both are free at https://dl.ncsbe.gov.
The folder has names, homes and phones in it: it stays on this computer. Only the counts are written, to data/benchmarks.json.

How a case is made: a person from the 2023 file becomes the owner on a made-up county roll, written the way rolls write names (last name first, the middle name whole, as a letter, or missing).
The engine then does all its usual work: parcel, contacts, matching, scores. One case in five is a person taken OFF the list, so every number it gives for that owner is wrong.
What is known: the state's number for the person says who a list line belongs to. Whether the number is still theirs is read from today's file, and only for people who moved in the
county since, because a person who did not move did not fill in a new form."""
import csv
import json
import random
import shutil
import sys
import tempfile
import time
from collections import Counter, defaultdict
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

HERE = Path(__file__).resolve().parent.parent
sys.path[:0] = [str(HERE), str(HERE / "tests")]
FIPS, WORKERS = "37999", 3


def today(folder: Path, counties) -> dict:
    out = {}
    for c in counties:
        with open(folder / f"ncvoter{c}.txt", encoding="latin-1", newline="") as f:
            for r in csv.DictReader(f, delimiter="\t"):
                if r["status_cd"] in ("A", "I", "S") and r["confidential_ind"] != "Y":
                    out[r["ncid"]] = ("".join(x for x in r["full_phone_number"] if x.isdigit()), r["res_street_address"])
    return out


def then(folder: Path) -> list[dict]:
    from skiptrace.text import parse_street, upper, zip5
    out = []
    with open(folder / "snap2023.tsv", encoding="utf-8", errors="replace", newline="") as f:
        for r in csv.DictReader(f, delimiter="\t"):
            r = {k: (v or "").strip() for k, v in r.items() if k}
            if r["status_cd"] not in ("A", "I", "S") or r["confidential_ind"] == "Y" or not r["last_name"] or not r["first_name"]:
                continue
            a = parse_street(" ".join(x for x in (r["house_num"], r["half_code"], r["street_dir"], r["street_name"], r["street_type_cd"], r["street_sufx_cd"], ("# " + r["unit_num"]) if r["unit_num"] else "") if x))
            if not a.number:
                continue
            tel = "".join(x for x in r["area_cd"] + r["phone_num"] if x.isdigit())
            clean = lambda k: upper(r[k]).replace("'", "")
            out.append(dict(source="nc-voters", part=r["county_id"], state="NC", ref=r["ncid"], first=clean("first_name"), middle=clean("midl_name"), last=clean("last_name"), gen=clean("name_sufx_cd").strip("."), number=a.number,
                            street=a.street[len(a.number) + 1:][:100], city=upper(r["res_city_desc"]), zip=zip5(r["zip_code"]), mail="", phone=tel if len(tel) == 10 else "", status=r["status_cd"], as_of=r["registr_dt"][:10], snapshot="2023-01-01"))
    return out


def setup(tmp: Path, homes, db=None):
    import httpx
    import world
    from skiptrace.config import Config
    from skiptrace.engine import Engine
    from skiptrace.net import Client
    w = world.World(homes)
    e = Engine(Config(tmp), Client(gap=0, timeout=5, transport=httpx.MockTransport(w)), world.FakeMail(), seed=False)
    e.http.gaps.clear()
    voters = next(s for s in json.loads((HERE / "data/sources.json").read_text()) if s["key"] == "nc-voters")
    e.reg.seed([voters], [{**world.LAYER, "state": "NC"}], [{"fips": FIPS, "state": "NC", "name": "Sample", "status": "tested", "sources": ["gis-sample"], "checked": "2026-12-25"}])
    return e


def part(args):
    """One share of the cases, on its own copy of the list."""
    base, cases, n = args
    from sqlalchemy import select
    import world
    from skiptrace.db import Match, RawRecord, Score
    tmp = Path(tempfile.mkdtemp(prefix=f"bench{n}-"))
    shutil.copytree(base, tmp, dirs_exist_ok=True)
    homes = [world.home(f"C{n}-{i}", c["owner"], c["street"], c["city"], c["zip"], mail=(c["street"], c["city"], "NC", c["zip"])) for i, c in enumerate(cases)]
    e, out, t = setup(tmp, homes), [], time.time()
    for i, c in enumerate(cases):
        r = e.research({"address": c["street"], "city": c["city"], "state": "NC", "zip": c["zip"], "fips": FIPS})
        with e.db() as s:
            m = [(x.decision, x.score, s.get(RawRecord, x.raw_id).ref) for x in s.scalars(select(Match).where(Match.property_id == r["property_id"]))]
            sc = [(x.value, x.band, x.subject) for x in s.scalars(select(Score).where(Score.property_id == r["property_id"], Score.kind == "phone"))]
        out.append({"i": c["i"], "owner": bool(r["owner"]), "m": m, "s": sc})
    took = time.time() - t
    e.eng.dispose()
    shutil.rmtree(tmp)
    return out, took


def main(folder: Path, size: int):
    from skiptrace.contacts import phone
    from skiptrace.db import Listed
    rnd = random.Random(7)
    counties = sorted(int(p.stem[7:]) for p in folder.glob("ncvoter*.txt"))
    new, old = today(folder, counties), then(folder)
    by = {v["ref"]: v for v in old}
    moved = [r for r, v in by.items() if v["phone"] and r in new and new[r][0] and new[r][1].split()[:1] != [v["number"]]]         # another house number: the two files do not write every street alike
    some = rnd.sample([r for r, v in by.items() if v["phone"]], size)
    pick = [("any", r) for r in some[: size * 4 // 5]] + [("off", r) for r in some[size * 4 // 5:]] + [("moved", r) for r in rnd.sample(sorted(set(moved) - set(some)), min(size // 2, len(moved) - size // 10))]
    off = {r for k, r in pick if k == "off"}
    cases = []
    for i, (kind, ref) in enumerate(pick):
        v = by[ref]
        mid = rnd.choices([v["middle"], v["middle"][:1], ""], [3, 5, 2])[0]
        cases.append({"i": i, "kind": kind, "ref": ref, "owner": " ".join(x for x in (v["last"], v["first"], mid, v["gen"]) if x), "street": v["number"] + " " + v["street"], "city": v["city"], "zip": v["zip"]})
    homes = Counter((c["street"], c["zip"]) for c in cases)                       # a roll has one owner line per home
    cases = [c for c in cases if homes[(c["street"], c["zip"])] == 1]
    rnd.shuffle(cases)
    base = Path(tempfile.mkdtemp(prefix="bench-"))
    e = setup(base, None)
    rows = [v for v in by.values() if v["ref"] not in off]
    with e.db() as s:
        for k in range(0, len(rows), 5000):
            s.execute(Listed.__table__.insert(), rows[k:k + 5000])
        s.commit()
    e.eng.dispose()
    try:
        with ProcessPoolExecutor(WORKERS) as pool:
            got = list(pool.map(part, [(base, cases[n::WORKERS], n) for n in range(WORKERS)]))
    finally:
        shutil.rmtree(base)
    res, took = {x["i"]: x for g, _ in got for x in g}, max(t for _, t in got)
    c, sent, ranges = Counter(), Counter(), defaultdict(Counter)
    for q in cases:
        r, v = res[q["i"]], by[q["ref"]]
        if q["kind"] != "moved":
            mine = next((d for d, _, ref in r["m"] if ref == q["ref"]), "different")
            for d, _, ref in r["m"]:
                if ref != q["ref"]:
                    c["others " + d] += 1
            if q["kind"] == "any":
                c["mine " + mine] += 1
            for val, band, _ in r["s"]:
                sent[("off " if q["kind"] == "off" else "on ") + band] += 1
            if q["kind"] == "off":
                c["off"] += 1
                c["off with a probable number"] += any(b in ("probable", "verified") for _, b, _ in r["s"])
        else:
            now_ = phone(new[q["ref"]][0])["norm"]
            for val, band, num in r["s"]:
                lo = 80 if val >= 80 else 70 if val >= 70 else 60 if val >= 60 else 50 if val >= 50 else 0
                ranges[lo]["n"] += 1
                ranges[lo]["right"] += num == now_
                if band == "probable":
                    ranges["probable"]["n"] += 1
                    ranges["probable"]["right"] += num == now_
            old_ = phone(v["phone"])["norm"]
            c["moved"] += 1
            c["moved kept"] += old_ == now_
    same, alien = c["mine same"], c["others same"]
    asked = sum(c["mine " + d] for d in ("same", "review", "different"))
    for q in cases:                                                              # what kind of case goes wrong, without a name
        if q["kind"] != "moved":
            v = by[q["ref"]]
            for d, _, ref in res[q["i"]]["m"]:
                w = by[ref]
                if ref != q["ref"] and d == "same":
                    c["wrong person: " + ", ".join(k for k in ("first", "middle", "last", "gen", "number", "phone") if v[k] == w[k]) + " the same"] += 1
            if q["kind"] == "any" and all(ref != q["ref"] for _, _, ref in res[q["i"]]["m"]):
                words = [len(v[k].split()) for k in ("first", "last")]
                c["missed: " + ("no owner read" if not res[q["i"]]["owner"] else f"first name of {words[0]}, last name of {words[1]}, phone {'usable' if phone(v['phone'])['ok'] else 'not usable'}")] += 1
    print(dict(c), dict(sent), {k: dict(v) for k, v in ranges.items()}, f"{len(cases)} cases, {took:.0f} s", sep="\n")
    hi, day = {0: 49, 50: 59, 60: 69, 70: 79, 80: 94}, time.strftime("%Y-%m-%d")
    where = f"NC voter files of {len(counties)} counties, January 2023 against December 2026"
    out = [
        {"name": "The right person on a list", "data": "real", "at": day, "n": asked + c["off"], "note": f"{where}. {c['off']:,} of the owners were taken off the list on purpose. Owner names and homes came from the same file, so a county roll with an old or misspelled name does worse.",
         "result": {"precision": same / max(1, same + alien), "recall": same / asked, "false positive rate": c["off with a probable number"] / c["off"], "false negative rate": 1 - same / asked, "left for a person": c["mine review"] / asked}},
        {"name": "score:phone", "data": "real", "at": day, "n": sum(r["n"] for k, r in ranges.items() if k != "probable"), "note": f"{where}, people who gave another house number on a newer form: was the number still the one they gave",
         "result": {"ranges": [{"lo": k, "hi": hi[k], "n": ranges[k]["n"], "right": ranges[k]["right"]} for k in sorted(hi) if ranges[k]["n"]], "right among probable": ranges["probable"]["right"] / max(1, ranges["probable"]["n"])}},
        {"name": "Speed of the program itself", "data": "made_up", "at": day, "n": len(cases), "note": "Without waiting for county sites, which set the real pace.", "result": {"homes an hour": round(len(cases) / took * 3600 / WORKERS)}}]
    f, new = HERE / "data/benchmarks.json", {x["name"]: x for x in out}
    f.write_text(json.dumps([new.pop(x["name"], x) for x in json.loads(f.read_text())] + list(new.values()), indent=1))           # what other tests found stays as it is


if __name__ == "__main__":
    main(Path(sys.argv[1]), int(sys.argv[2]) if len(sys.argv) > 2 else 2500)
