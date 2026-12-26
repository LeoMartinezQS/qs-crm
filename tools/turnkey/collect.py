"""Lists the homes for sale in ten states that have been listed for 30 days or more, for the CRM's turnkey rental boxes.

Runs in the Composio workbench, not here: it needs run_composio_tool, which only exists there. The daily task downloads this file
to /mnt/files/tk/collect.py and runs `exec(open('/mnt/files/tk/collect.py').read())`. It asks Zillow's own search connector, which is
free and needs no account:
  * houses and townhouses with 3 beds and 1 bath or more, and multi-family homes of any size, from $75,000 up;
  * for sale by an agent or the owner only, so no auctions, foreclosures or bank sales; no pending or under-contract homes;
  * TOP is where a state stops: above that price no home there reaches 5% cash on cash, even at 15% under asking with a $5,000 fee
    (worked out with the CRM's own calculator over every ZIP code, see tools/turnkey/score.js).
A search shows 100 homes, so each state is asked day by day (30 to 90 days listed) and then by wider bands, and a band that is still
too full is cut in two by price. That also gives the day each home was listed, which the results themselves do not carry.
Writes /mnt/files/tk/out.json.gz: {"summary": {...}, "rows": [[...FIELDS]]}.
"""
import gzip
import json
import os
import re
import threading
import time
import traceback
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone

DIR = "/mnt/files/tk"
CALL_SECONDS = 50
THREADS = 8
LOW = 75_000
TOP = {  # houses, multi-family
    "MI": ("Michigan", 280_000, 1_900_000), "FL": ("Florida", 640_000, 3_200_000), "AL": ("Alabama", 255_000, 1_800_000),
    "TN": ("Tennessee", 340_000, 2_300_000), "OH": ("Ohio", 300_000, 2_000_000), "KS": ("Kansas", 240_000, 1_700_000),
    "MO": ("Missouri", 260_000, 1_800_000), "DE": ("Delaware", 285_000, 1_900_000), "GA": ("Georgia", 325_000, 2_150_000),
    "NV": ("Nevada", 400_000, 2_600_000)}
TYPES = {"singleFamily": "single_family", "townhome": "townhomes", "multiFamily": "multi_family"}
BANDS = [(d, d) for d in range(30, 91)] + [(d, d + 6) for d in range(91, 182, 7)] + [(d, d + 27) for d in range(182, 378, 28)] + [(378, 547), (548, 730), (731, None)]
FIELDS = ("zpid", "address", "city", "state", "zip", "price", "beds", "baths", "sqft", "type", "days", "days_to", "lat", "lng", "url")


def note(**fields):
    json.dump({**fields, "at": datetime.now(timezone.utc).isoformat(timespec="seconds")}, open(f"{DIR}/status.json", "w"))


def call(args):
    """run_composio_tool, given up after CALL_SECONDS: a call can hang for good."""
    box = []

    def run():
        try:
            box.append(run_composio_tool("ZILLOW_MCP_ZILLOW_PROPERTY_SEARCH", args))  # noqa: F821
        except Exception as e:
            box.append((None, repr(e)))
    t = threading.Thread(target=run, daemon=True)
    t.start()
    t.join(CALL_SECONDS)
    return box[0] if box else (None, f"no answer in {CALL_SECONDS} seconds")


def search(state, kind, days, price, words=None):
    """(how many match, the homes shown). `words` is Zillow's search in the listing text: loose, good for a hint and not for proof."""
    f = {"homeTypes": [kind], "homeStatuses": ["fsba", "fsbo"], "exclude": ["pending", "underContract", "contingent"],
         "salePrice": {"min": int(price[0]), "max": int(price[1])},
         "daysOnZillow": {"min": days[0], **({"max": days[1]} if days[1] is not None else {})}}
    if kind != "multiFamily":
        f.update(bedrooms={"min": 3}, bathrooms={"min": 1})
    if words:
        f["keywords"] = words
    name, r, e = TOP[state][0], None, None
    for wait in (1, 3, 8, 15, 0):
        r, e = call({"request": {"displayLimit": 100, "propertyFiltersRequest": f,
                                 "propertySearchRegionFiltersRequest": {"propertySearchRegions": [{"name": name, "regionDisplayName": name}]}}})
        data = (r or {}).get("data", {})
        if not e and "resultCounts" in data:
            return data["resultCounts"].get("totalMatchingCount", 0), [x["result"] for x in data.get("results", [])]
        time.sleep(wait)
    raise RuntimeError(f"Zillow search: {e or r}"[:300])


def row(home, state, kind, days):
    a, m = home.get("formattedAddress") or {}, re.search(r"/(\d+)_zpid", home.get("homeDetailsPageUrl", ""))
    g = (home.get("geoRegion") or {}).get("latLong") or {}
    price = (home.get("price") or {}).get("filteredPrice") or 0
    if not m or a.get("stateOrProvince") != state or not price:
        return None
    return (m.group(1), a.get("line1", ""), a.get("city", ""), state, a.get("postalCode", ""), int(price), home.get("bedroomCount") or 0,
            home.get("bathroomCount") or 0, home.get("livingAreaSquareFeet") or 0, TYPES[kind], days[0], days[1] if days[1] is not None else 9999,
            g.get("latitude") or 0, g.get("longitude") or 0, home["homeDetailsPageUrl"].split("?")[0])


def sweep(jobs, words=None, step="searching"):
    """Every home of the jobs [(state, kind, days, price)]. A full band is cut in two by price until all of it is shown."""
    found, calls, missed, start = {}, 0, 0, time.time()
    with ThreadPoolExecutor(THREADS) as pool:
        while jobs:
            again = []
            for job, (n, homes) in zip(jobs, pool.map(lambda j: search(*j, words=words), jobs)):
                state, kind, days, (low, high) = job
                calls += 1
                for h in homes:
                    r = row(h, state, kind, days)
                    if r:
                        found.setdefault(r[0], r)
                if n > len(homes):
                    if high > low:
                        mid = (low + high) // 2
                        again += [(state, kind, days, (low, mid)), (state, kind, days, (mid + 1, high))]
                    else:
                        missed += n - len(homes)
                if calls % 25 == 0:
                    note(done=False, step=step, calls=calls, homes=len(found), seconds=round(time.time() - start))
            jobs = again
    return found, calls, missed


def everything():
    return [(s, k, b, (LOW, TOP[s][2 if k == "multiFamily" else 1])) for s in TOP for k in TYPES for b in BANDS]


def run():
    start = time.time()
    found, calls, missed = sweep(everything())
    rows = sorted(found.values(), key=lambda r: int(r[0]))
    count = {}
    for r in rows:
        k = f"{r[3]} {r[9]}"
        count[k] = count.get(k, 0) + 1
    summary = {"checked": datetime.now(timezone.utc).date().isoformat(), "homes": len(rows), "calls": calls, "not_shown": missed, "by": count,
               "seconds": round(time.time() - start)}
    with gzip.open(f"{DIR}/out.json.gz", "wt") as f:
        json.dump({"summary": summary, "fields": FIELDS, "rows": rows}, f, separators=(",", ":"))
    return summary


def background():
    """A workbench call is cut off after three minutes, so the work runs on its own and status.json says how it went."""
    try:
        note(done=True, summary=run())
    except Exception:
        note(done=True, error=traceback.format_exc()[-1500:])


if "run_composio_tool" in globals():
    os.makedirs(DIR, exist_ok=True)
    if os.path.exists(f"{DIR}/out.json.gz"):
        os.remove(f"{DIR}/out.json.gz")
    note(done=False, step="started")
    threading.Thread(target=background, daemon=True).start()
    output = "started, read /mnt/files/tk/status.json until done is true"
