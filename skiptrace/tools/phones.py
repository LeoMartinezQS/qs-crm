"""What one press of "Find owner's phone number" brings back for homes picked at random, place by place, against the live official sites.

    python tools/phones.py check                    does every packaged source answer, with the columns the engine needs?
    python tools/phones.py HOMES FIPS [FIPS ...]    HOMES homes from these counties. A state instead of a county, like OR, takes ten of its counties

Prints counts only: no name, no address, no phone number."""
import random
import sys
import tempfile
import time
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

HERE = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(HERE))
from sqlalchemy import select                                        # noqa: E402

from skiptrace.config import Config                                  # noqa: E402
from skiptrace.db import County, Source                              # noqa: E402
from skiptrace.engine import Engine                                  # noqa: E402


def check(e: Engine):
    with e.db() as s:
        keys = [x.key for x in s.scalars(select(Source).where(Source.kind != "parcel", Source.kind != "crm"))]
    with ThreadPoolExecutor(8) as pool:
        for k, r in zip(keys, pool.map(e.reg.check, keys)):
            print(f"{'ok    ' if r['ok'] else 'FAILED'} {k} {r['error']}", flush=True)


def homes(e: Engine, places: list[str], want: int) -> list[dict]:
    """Homes from all over each county: a few rows from a dozen places in its list."""
    rnd = random.Random(26)
    with e.db() as s:
        rows = [c for c in s.scalars(select(County)) if c.fips in places or c.state in places and c.status == "tested"]
        rnd.shuffle(rows)
        rows = [(c.fips, c.name, c.state, [k for k in c.sources or []]) for c in rows if c.fips in places] + [(c.fips, c.name, c.state, list(c.sources or [])) for c in rows if c.fips not in places][:10]
    per = -(-want // max(1, len(rows)))

    def take(c):
        fips, name, state, keys = c
        got = {}
        for key in keys[:2]:
            layer = e.reg.get(key).layer
            for _ in range(30):
                if len(got) >= per:
                    break
                try:
                    pool = layer.query(n=25, offset=rnd.randrange(0, 12000))
                except Exception:                                    # noqa: BLE001  a short list has no row 12,000
                    continue
                good = [d for d in map(layer.record, pool) if d["owners"] and d["site"].number and d["site"].name]
                for d in rnd.sample(good, min(3, len(good))):
                    got[d["site"].key] = {"address": d["site"].street, "city": d["site"].city, "state": state, "zip": d["site"].zip, "county": name, "fips": fips}
            if got:
                break
        return list(got.values())[:per]
    with ThreadPoolExecutor(6) as pool:
        out = [h for g in pool.map(take, rows) for h in g]
    print(f"{len(out)} homes from {len({h['fips'] for h in out})} of {len(rows)} counties", flush=True)
    return out[:want]


def main(want: int, places: list[str]):
    e, t = Engine(Config(tempfile.mkdtemp())), time.time()
    n, by, bad, secs = Counter(), Counter(), Counter(), []

    def one(h):
        if time.time() - t > 1200:
            return None
        try:
            return e.lookup(h)
        except Exception as x:                                       # noqa: BLE001
            return type(x).__name__
    with ThreadPoolExecutor(6) as pool:
        for r in pool.map(one, homes(e, places, want)):
            if not isinstance(r, dict):
                n["not finished" if r is None else "broke: " + r] += 1
                continue
            n["homes"] += 1
            secs.append(r["seconds"])
            kind = r["owner"]["kind"]
            n["owner found"] += bool(r["owner"]["name"])
            n["owned by people"] += kind in ("person", "joint")
            n["owned by a company"] += kind in ("llc", "corporation", "partnership", "company")
            for g in {p["confidence"] for p in r["phones"]}:
                n["with a number, " + g] += 1
            best = r["phones"][0]["confidence"] if r["phones"] else ""
            n["found"] += r["status"] == "found"
            n["found, owned by people"] += r["status"] == "found" and kind in ("person", "joint")
            n["best is " + (best or "nothing")] += 1
            for p in r["phones"]:
                for src in {x["source"] for x in p["sources"]}:
                    by[f"{src}: {p['confidence']}"] += 1
            for a in r["asked"]:
                if a["error"]:
                    bad[f"{a['source']}: {a['error'][:90]}"] += 1
    secs.sort()
    print(f"\n{' '.join(places)}")
    for k, v in sorted(n.items(), key=lambda x: -x[1]):
        print(f"  {v:5}  {k}")
    print("  seconds for one press: half under", secs[len(secs) // 2] if secs else "-", "| nine of ten under", secs[len(secs) * 9 // 10] if secs else "-")
    print("  numbers by source")
    for k, v in sorted(by.items(), key=lambda x: -x[1]):
        print(f"  {v:5}  {k}")
    print("  sources that did not answer")
    for k, v in bad.most_common(12):
        print(f"  {v:5}  {k}")


if __name__ == "__main__":
    if sys.argv[1:2] == ["check"]:
        check(Engine(Config(tempfile.mkdtemp())))
    else:
        main(int(sys.argv[1]), sys.argv[2:])
