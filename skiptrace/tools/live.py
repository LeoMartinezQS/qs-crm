"""A real bulk run against the real county, state and city sites. It takes homes from the counties marked as tested, hands the engine nothing but their addresses, and compares.

    python tools/live.py [homes] [OUT.json] [STATE]

Prints and writes counts only: no name, address or phone. "Same owner" means the engine, starting from the address alone, came back with the owner that stands on the county's own row."""
import json
import random
import sys
import tempfile
import time
from collections import Counter, defaultdict
from concurrent.futures import ThreadPoolExecutor
from dataclasses import replace
from pathlib import Path

HERE = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(HERE))
from sqlalchemy import select                                        # noqa: E402

from skiptrace.config import Config                                  # noqa: E402
from skiptrace.db import Evidence, Item, Property, RawRecord, Score, Source      # noqa: E402
from skiptrace.engine import Engine                                  # noqa: E402
from skiptrace.jobs import Jobs                                      # noqa: E402
from skiptrace.resolve import name_strength                          # noqa: E402
from skiptrace.text import biz_core, parse_owner, upper              # noqa: E402


def main(want: int, out: Path | None, state: str = ""):
    rnd = random.Random(11)
    e = Engine(Config(tempfile.mkdtemp()))
    with e.db() as s:                                                  # Florida's license lists and Dayton's rental register do not say who owns a home, and the offices need not send them for every test
        for x in s.scalars(select(Source).where(Source.kind == "contact")):
            x.enabled = int(x.config.get("cls") not in ("StateLists", "CountyLists", "RentalRegister"))
        s.commit()
    tested = [c for c in json.loads((HERE / "data/counties.json").read_text()) if c["status"] == "tested" and state in ("", c["state"])]
    rnd.shuffle(tested)
    if state:                                                          # one state: fewer counties and more homes in each, so that a county's voter list is fetched for a good number of them
        tested = tested[:12]
    per = max(2, -(-want * 15 // 10 // len(tested)))

    def take(c):
        try:
            for key in c["sources"]:
                src = e.reg.get(key)
                src.look()                                             # as at its first use: is every column what its name says
                layer, good, bare = src.layer, [], []
                for start in (rnd.randrange(0, 3000), 0):
                    for r in layer.query(n=40, offset=start) if start else layer.query(n=60):
                        d = layer.record(r)
                        a, m = d["site"], d["mail"]
                        if not d["owners"] or not a.number or not a.name:
                            continue
                        if not a.city and not a.zip and m and (m.number, m.name, m.state) == (a.number, a.name, c["state"]):     # the list does not say the town, but this owner gets the bill at home, so the bill does
                            a = replace(a, city=m.city, zip=m.zip)
                        (good if a.city or a.zip else bare).append(({**c, "name": ""} if layer.s.get("near") else c, a, d["owners"], (d["apn"], d["as_of"], layer.s["name"], layer.town)))
                    if good:
                        break
                if not good and not layer.s.get("near"):
                    good = bare                                        # no town anywhere: asked with the county alone
                if good:
                    return rnd.sample(good, min(per, len(good)))
        except Exception as x:
            return [(c, None, type(x).__name__, None)]
        return [(c, None, "no whole address in the sample", None)]
    with ThreadPoolExecutor(12) as pool:
        got = [x for g in pool.map(take, tested) for x in g]
    silent = Counter(x[2] for x in got if x[1] is None)
    homes = {}
    for c, a, own, row in got:
        if a:
            homes.setdefault(a.key, (c, a, own, row))
    homes = list(homes.values())[:want]
    print(f"{len(homes)} homes from {len({h[0]['fips'] for h in homes})} counties in {len({h[0]['state'] for h in homes})} states. Not sampled: {dict(silent)}", flush=True)
    jobs = Jobs(e)
    jobs.start()
    t = time.time()
    j = jobs.create("live", [{"address": a.street, "city": a.city, "state": c["state"], "zip": a.zip, "county": c["name"]} for c, a, *_ in homes], "live test")
    while time.time() - t < 1500:
        time.sleep(5)
        s = jobs.status(j["id"])
        if s["state"] not in ("queued", "running"):
            break
    took = time.time() - t
    n, by, why, other, special = Counter(), defaultdict(Counter), Counter(), Counter(), defaultdict(Counter)
    with e.db() as s:
        for it in s.scalars(select(Item).where(Item.job_id == j["id"])):
            c, a, own, (apn, year, name, town) = homes[it.row - 2]
            p = s.get(Property, it.property_id) if it.property_id else None
            n["lines"] += 1
            by[c["state"]]["homes"] += 1
            kind = "asked without a town" if not a.city and not a.zip else "" if town else "the list does not say the town"
            special[kind]["homes"] += 1
            if not p or not p.owner:
                n["no owner"] += 1
                why[it.outcome or it.state] += 1
                by[c["state"]][it.outcome or it.state] += 1
                continue
            n["owner"] += 1
            by[c["state"]]["owner"] += 1
            special[kind]["owner"] += 1
            x, y = parse_owner(own[0], None), parse_owner(p.owner, None)
            same = upper(own[0]) in upper(p.owner) or upper(p.owner) in upper(own[0]) or (x.business and biz_core(own[0]) == biz_core(p.owner)) or any(name_strength(q, r)[0] >= 0.6 for q in x.people for r in y.people)
            n["same owner"] += bool(same)
            by[c["state"]]["same owner"] += bool(same)
            special[kind]["same owner"] += bool(same)
            tie = "home found by " + {"exact": "its address", "close": "its address, a part is missing", "apn": "its parcel number", "far": "its address at another place than the map, marked as unsure", "one of": "its address, where a better list has several parcels, marked as unsure", "wide": "its address, in one of the counties of its ZIP code, marked as unsure"}[e._tie({"how": (p.summary or {}).get("how") or ""})]
            special[tie]["homes"] += 1
            special[tie]["same owner"] += bool(same)
            if not same:                                              # what a different owner comes from, in words that name nobody
                plain = lambda x: "".join(ch for ch in str(x or "").upper() if ch.isalnum())
                told = {n for v, n in s.execute(select(Evidence.value, Source.name).join(RawRecord, Evidence.raw_id == RawRecord.id).join(Source, RawRecord.source_id == Source.id).where(Evidence.property_id == p.id, Evidence.field == "owner")) if upper(v) == upper(p.owner)}
                sure = any(v.value >= 60 for v in s.scalars(select(Score).where(Score.property_id == p.id, Score.kind == "owner")))
                n["another owner, not flagged"] += sure
                n["another owner, flagged as unsure"] += not sure
                other[f"{c['state']}: {'same' if plain(apn) == plain(p.apn) else 'another'} parcel, {'two owners in the same' if name in told else 'a later record in another'} list"] += 1
            n["with mailing address"] += bool(p.mailing)
            n["owned by a person"] += p.owner_kind == "person"
            for k in ("phone", "email"):
                words = set(s.scalars(select(Score.grade).where(Score.property_id == p.id, Score.kind == k)))
                n["with a usable " + k] += bool(words & {"VERIFIED", "HIGH", "MEDIUM"})
                n["with only a weak " + k] += "LOW" in words and not words & {"VERIFIED", "HIGH", "MEDIUM"}
    res = {"homes": len(homes), "counties": len({h[0]["fips"] for h in homes}), "states": len(by), "seconds": round(took), "homes an hour": round(n["lines"] / took * 3600), "counts": dict(n), "no owner because": dict(why), "another owner because": dict(other), "not sampled": dict(silent), **{k: dict(v) for k, v in special.items() if k}, "by state": {k: dict(v) for k, v in sorted(by.items())}, "at": time.strftime("%Y-%m-%d")}
    print(json.dumps(res, indent=1), flush=True)
    if out:
        out.write_text(json.dumps(res, indent=1))
    jobs.stop(5)


if __name__ == "__main__":
    main(int(sys.argv[1]) if len(sys.argv) > 1 else 600, Path(sys.argv[2]) if len(sys.argv) > 2 else None, sys.argv[3] if len(sys.argv) > 3 else "")
