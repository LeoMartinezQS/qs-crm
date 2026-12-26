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
from pathlib import Path

HERE = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(HERE))
from sqlalchemy import select                                        # noqa: E402

from skiptrace.config import Config                                  # noqa: E402
from skiptrace.db import Item, Property, Score, Source               # noqa: E402
from skiptrace.engine import Engine                                  # noqa: E402
from skiptrace.jobs import Jobs                                      # noqa: E402
from skiptrace.resolve import name_strength                          # noqa: E402
from skiptrace.text import biz_core, parse_owner, upper              # noqa: E402


def main(want: int, out: Path | None, state: str = ""):
    rnd = random.Random(11)
    e = Engine(Config(tempfile.mkdtemp()))
    with e.db() as s:                                                  # Florida's license lists and Dayton's rental register do not say who owns a home, and the offices need not send them for every test
        for x in s.scalars(select(Source).where(Source.kind == "contact")):
            x.enabled = int(x.config.get("cls") not in ("StateLists", "RentalRegister"))
        s.commit()
    tested = [c for c in json.loads((HERE / "data/counties.json").read_text()) if c["status"] == "tested" and state in ("", c["state"])]
    rnd.shuffle(tested)
    if state:                                                          # one state: fewer counties and more homes in each, so that a county's voter list is fetched for a good number of them
        tested = tested[:12]
    per = max(2, -(-want * 15 // 10 // len(tested)))

    def take(c):
        try:
            for key in c["sources"]:
                layer, rows = e.reg.get(key).layer, []
                for start in (rnd.randrange(0, 3000), 0):
                    rows = layer.query(n=40, offset=start) if start else layer.query(n=60)
                    good = []
                    for r in rows:
                        d = layer.record(r)
                        if d["owners"] and d["site"].number and d["site"].name and (d["site"].zip or d["site"].city or not layer.s.get("near")):
                            good.append(({**c, "name": ""} if layer.s.get("near") else c, d["site"], d["owners"], (d["apn"], d["as_of"], layer.s["name"])))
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
    n, by, why, other = Counter(), defaultdict(Counter), Counter(), Counter()
    with e.db() as s:
        for it in s.scalars(select(Item).where(Item.job_id == j["id"])):
            c, a, own, (apn, year, name) = homes[it.row - 2]
            p = s.get(Property, it.property_id) if it.property_id else None
            n["lines"] += 1
            by[c["state"]]["homes"] += 1
            if not p or not p.owner:
                n["no owner"] += 1
                why[it.outcome or it.state] += 1
                by[c["state"]][it.outcome or it.state] += 1
                continue
            n["owner"] += 1
            by[c["state"]]["owner"] += 1
            x, y = parse_owner(own[0], None), parse_owner(p.owner, None)
            same = upper(own[0]) in upper(p.owner) or upper(p.owner) in upper(own[0]) or (x.business and biz_core(own[0]) == biz_core(p.owner)) or any(name_strength(q, r)[0] >= 0.6 for q in x.people for r in y.people)
            n["same owner"] += bool(same)
            by[c["state"]]["same owner"] += bool(same)
            if not same:                                              # what a different owner comes from, in words that name nobody
                plain = lambda x: "".join(ch for ch in str(x or "").upper() if ch.isalnum())
                srcs = p.summary.get("sources", [])
                sure = any(v.value >= 60 for v in s.scalars(select(Score).where(Score.property_id == p.id, Score.kind == "owner")))
                n["another owner, not flagged"] += sure
                n["another owner, flagged as unsure"] += not sure
                other[f"{c['state']}: {'same' if plain(apn) == plain(p.apn) else 'another'} parcel, {'same' if name in srcs else 'another'} list"] += 1
            n["with mailing address"] += bool(p.mailing)
            n["owned by a person"] += p.owner_kind == "person"
            for k in ("phone", "email"):
                sc = [v for v in s.scalars(select(Score).where(Score.property_id == p.id, Score.kind == k)) if v.value >= 50]
                n["with " + k + " 50 or more"] += bool(sc)
                n["with " + k + " 60 or more"] += any(v.value >= 60 and v.band != "conflicting" for v in sc)
    res = {"homes": len(homes), "counties": len({h[0]["fips"] for h in homes}), "states": len(by), "seconds": round(took), "homes an hour": round(n["lines"] / took * 3600), "counts": dict(n), "no owner because": dict(why), "another owner because": dict(other), "not sampled": dict(silent), "by state": {k: dict(v) for k, v in sorted(by.items())}, "at": time.strftime("%Y-%m-%d")}
    print(json.dumps(res, indent=1), flush=True)
    if out:
        out.write_text(json.dumps(res, indent=1))
    jobs.stop(5)


if __name__ == "__main__":
    main(int(sys.argv[1]) if len(sys.argv) > 1 else 600, Path(sys.argv[2]) if len(sys.argv) > 2 else None, sys.argv[3] if len(sys.argv) > 3 else "")
