"""Finds the turnkey rentals for the CRM's three "days listed" boxes: homes for sale in ten states for 30 days or more that pay
5% cash on cash, whose listing says they are turnkey, updated, rent ready or already rented.

Runs in the Composio workbench, not here: it needs run_composio_tool, which only exists there. The daily task downloads this file to
/mnt/files/tk/collect.py and runs `exec(open('/mnt/files/tk/collect.py').read())`. It asks only Zillow's own search connector, which is
free and needs no account; it never opens a Zillow page.
  1. pull    every house, townhouse and condo with 3 beds and 1 bath or more, and every multi-family, from $75,000 up. For sale by an
             agent, the owner or a builder, so no auctions, foreclosures or bank sales; no pending or under-contract homes. A search shows
             100 homes, so each state is asked day by day and a day that is still too full is cut in two by price. TOP is where a state
             stops: above it no home there reaches 5%, even at 15% under asking with a $5,000 fee (worked out with score.js for every ZIP).
  2. score   the CRM's own calculator (score.js) says which homes can reach 5%, and what they would need for it: more units than two, or
             a lease in the listing that is above the careful rent.
  3. look    the search also looks through the listing text. WORDS are asked for the homes that are left, so every home gets the words its
             listing holds: condition, tenants, number of units, court sales, packages. It is a loose search, close words count too.
  4. finish  exact county, HOA fee and units, and the calculator again.
Every step saves its answer in /mnt/files/tk, so a run that was cut off goes on where it stopped (RESUME = True).
Writes /mnt/files/tk/homes.json.gz: {"summary": {...}, "homes": [{...}]}. The bot's turnkey.py puts them in the CRM feed.
"""
import contextlib
import gzip
import io
import json
import os
import re
import subprocess
import threading
import time
import traceback
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone

DIR = "/mnt/files/tk"
LOCAL = "/tmp/tk"                                   # the page's calculator, and the status while a step runs
REPO = "https://raw.githubusercontent.com/LeoMartinezQS/qs-crm/"
BRANCH = globals().get("TK_BRANCH", "main")
RESUME = globals().get("TK_RESUME", False)
CALL_SECONDS = 50
THREADS = 8
LOW = 75_000
TOP = {  # the highest price worth asking for: houses, townhouses and condos (multi-family has no ceiling)
    "MI": ("Michigan", 280_000), "FL": ("Florida", 640_000), "AL": ("Alabama", 255_000), "TN": ("Tennessee", 340_000), "OH": ("Ohio", 300_000),
    "KS": ("Kansas", 240_000), "MO": ("Missouri", 260_000), "DE": ("Delaware", 285_000), "GA": ("Georgia", 325_000), "NV": ("Nevada", 400_000)}
NO_TOP = 60_000_000
TYPES = {"singleFamily": "single_family", "townhome": "townhomes", "condo": "condos", "multiFamily": "multi_family", "apartment": "apartment"}
MULTI = ("multiFamily", "apartment")
BANDS = [(d, d) for d in range(30, 91)] + [(d, d + 6) for d in range(91, 182, 7)] + [(d, d + 27) for d in range(182, 378, 28)] + [(378, 547), (548, 730), (731, None)]
FIELDS = ("zpid", "address", "city", "state", "zip", "price", "beds", "baths", "sqft", "type", "days", "days_to", "lat", "lng", "url", "new")
Z = {k: i for i, k in enumerate(FIELDS)}

WORDS = {
    "good": ["turnkey", "turn key", "move-in ready", "rent ready", "fully renovated", "fully remodeled", "fully updated", "renovated", "remodeled",
             "updated", "new roof", "new hvac", "new furnace", "new flooring", "fresh paint", "new kitchen", "well maintained", "excellent condition"],
    "rented": ["tenant occupied", "fully occupied", "fully leased", "currently rented", "long-term tenants", "section 8 tenant"],
    "vacant": ["vacant"],
    "bad": ["needs work", "needs repairs", "TLC", "fixer upper", "handyman", "investor special", "needs updating", "needs renovation", "rehab project",
            "fire damage", "water damage", "foundation issues", "mold", "cash only", "condemned", "uninhabitable", "gutted", "unfinished renovation",
            "as-is", "sweat equity", "bring your vision", "needs roof", "tear down", "boarded up", "storm damage", "sight unseen"],
    "legal": ["auction", "foreclosure", "short sale", "bank owned", "REO", "HUD home", "court approval", "probate", "receivership", "bankruptcy",
              "third party approval", "tax deed"],
    "package": ["portfolio sale", "package deal", "sold together", "must be sold with", "assignment of contract"],
    "rules": ["55+ community", "co-op", "land lease", "no rentals allowed", "income restricted", "owner occupants only", "rented by the room", "mobile home"],
}
UNITS = {3: ["triplex", "three units", "three family"], 4: ["fourplex", "quadplex", "four units", "four family"], 5: ["five units", "5 unit building"],
         6: ["six units", "6 unit building"], 7: ["seven units"], 8: ["eight units", "8 unit building"], 9: ["nine units"], 10: ["ten units", "10 unit building"],
         11: ["eleven units"], 12: ["twelve units", "12 unit building"], 16: ["sixteen units", "16 unit building"], 20: ["twenty units", "20 unit building"]}
HOA = [1, 25, 50, 75, 100, 125, 150, 175, 200, 250, 300, 350, 400, 500, 600, 800, 1000]
BOX = .00003                                        # half the side of the little square drawn round each home, in degrees (about 3 meters)
CHUNK, WIDE = 45, 1.0                               # homes in one search, and how far apart they may be: wider and Zillow blurs the squares

state_of_run = {}


def note(**fields):
    state_of_run.update(fields, at=datetime.now(timezone.utc).isoformat(timespec="seconds"))
    os.makedirs(LOCAL, exist_ok=True)
    with open(f"{LOCAL}/status.json", "w") as f:
        json.dump(state_of_run, f)


def save(name, data):
    with gzip.open(f"{DIR}/{name}.json.gz", "wt") as f:
        json.dump(data, f, separators=(",", ":"))


def saved(name):
    """An earlier answer of today's run, when a run that was cut off goes on."""
    path = f"{DIR}/{name}.json.gz"
    if RESUME and os.path.exists(path):
        with gzip.open(path, "rt") as f:
            return json.load(f)
    return None


# ---------- Zillow's search ----------
def call(args):
    """run_composio_tool, given up after CALL_SECONDS: a call can hang for good."""
    box = []

    def run():
        try:
            with contextlib.redirect_stdout(io.StringIO()):  # it prints every refused request in full
                box.append(run_composio_tool("ZILLOW_MCP_ZILLOW_PROPERTY_SEARCH", args))  # noqa: F821
        except Exception as e:
            box.append((None, repr(e)))
    t = threading.Thread(target=run, daemon=True)
    t.start()
    t.join(CALL_SECONDS)
    return box[0] if box else (None, f"no answer in {CALL_SECONDS} seconds")


def ask(filters, region):
    """(how many match, the homes shown)"""
    f = {"homeStatuses": ["fsba", "fsbo", "newConstruction"], **filters, "exclude": ["pending", "underContract", "contingent"] + filters.get("exclude", [])}
    r = e = None
    for wait in (1, 3, 8, 15, 0):
        r, e = call({"request": {"displayLimit": 100, "propertyFiltersRequest": f, "propertySearchRegionFiltersRequest": region}})
        data = (r or {}).get("data", {})
        if not e and "resultCounts" in data:
            return data["resultCounts"].get("totalMatchingCount", 0), [x["result"] for x in data.get("results", [])]
        time.sleep(wait)
    raise RuntimeError(f"Zillow search: {str(e or r)[:300]}")


def zpid_of(home):
    m = re.search(r"/(\d+)_zpid", home.get("homeDetailsPageUrl", ""))
    return m.group(1) if m else ""


# ---------- 1. pull ----------
def row(home, state, kind, days, new):
    a, g = home.get("formattedAddress") or {}, (home.get("geoRegion") or {}).get("latLong") or {}
    price, zpid = (home.get("price") or {}).get("filteredPrice") or 0, zpid_of(home)
    if not zpid or a.get("stateOrProvince") != state or not price:
        return None
    return (zpid, a.get("line1", ""), a.get("city", ""), state, a.get("postalCode", ""), int(price), home.get("bedroomCount") or 0,
            home.get("bathroomCount") or 0, home.get("livingAreaSquareFeet") or 0, TYPES[kind], days[0], days[1] if days[1] is not None else 9999,
            g.get("latitude") or 0, g.get("longitude") or 0, home["homeDetailsPageUrl"].split("?")[0], int(new))


def pull():
    """Every home. A band with more homes than one search shows is cut in two by price until all of it is seen."""
    jobs = [(s, k, b, (LOW, NO_TOP if k in MULTI else TOP[s][1]), new) for s in TOP for k in TYPES for new in (False, True)
            for b in (BANDS if k != "apartment" else [(30, 60), (61, 90), (91, None)])]
    found, calls, missed, start = {}, 0, 0, time.time()

    def one(job):
        state, kind, days, price, new = job
        f = {"homeTypes": [kind], "homeStatuses": ["newConstruction"] if new else ["fsba", "fsbo"], "salePrice": {"min": price[0], "max": price[1]},
             "daysOnZillow": {"min": days[0], **({"max": days[1]} if days[1] is not None else {})}}
        if kind not in MULTI:
            f.update(bedrooms={"min": 3}, bathrooms={"min": 1})
        return ask(f, {"propertySearchRegions": [{"name": TOP[state][0], "regionDisplayName": TOP[state][0]}]})
    with ThreadPoolExecutor(THREADS) as pool:
        while jobs:
            again = []
            for job, (n, homes) in zip(jobs, pool.map(one, jobs)):
                state, kind, days, (low, high), new = job
                calls += 1
                for h in homes:
                    r = row(h, state, kind, days, new)
                    if r:
                        found.setdefault(r[0], r)
                if n > len(homes):
                    if high > low:
                        mid = (low + high) // 2 if high < NO_TOP else max(2 * low, 400_000)
                        again += [(state, kind, days, (low, mid), new), (state, kind, days, (mid + 1, high), new)]
                    else:
                        missed += n - len(homes)
                if calls % 25 == 0:
                    note(step="pull", calls=calls, homes=len(found), seconds=round(time.time() - start))
            jobs = again
    rows = sorted(found.values(), key=lambda r: int(r[0]))
    save("pull", {"checked": datetime.now(timezone.utc).date().isoformat(), "calls": calls, "not_shown": missed, "fields": FIELDS, "rows": rows})
    return rows


def totals():
    """Zillow's own count for the same homes, to compare with what was pulled: {"MI single_family 30-60": n}."""
    jobs = [(s, k, new, g) for s in TOP for k in TYPES for new in (False, True) for g in ((30, 60), (61, 90), (91, None))]

    def one(job):
        s, k, new, days = job
        f = {"homeTypes": [k], "homeStatuses": ["newConstruction"] if new else ["fsba", "fsbo"], "salePrice": {"min": LOW, "max": NO_TOP if k in MULTI else TOP[s][1]},
             "daysOnZillow": {"min": days[0], **({"max": days[1]} if days[1] else {})}}
        if k not in MULTI:
            f.update(bedrooms={"min": 3}, bathrooms={"min": 1})
        return ask(f, {"propertySearchRegions": [{"name": TOP[s][0], "regionDisplayName": TOP[s][0]}]})[0]
    with ThreadPoolExecutor(THREADS) as pool:
        return [[*j[:3], j[3][0], n] for j, n in zip(jobs, pool.map(one, jobs))]


# ---------- 2. score ----------
def fetch(path):
    os.makedirs(os.path.dirname(f"{LOCAL}/crm/{path}"), exist_ok=True)
    with urllib.request.urlopen(REPO + BRANCH + "/" + path, timeout=60) as r, open(f"{LOCAL}/crm/{path}", "wb") as f:
        f.write(r.read())


def counties():
    """ZIP code -> county, the one that covers most of its land (Census file). The homes that are kept get their exact county later."""
    path, best = f"{LOCAL}/zcta.txt", {}
    if not os.path.exists(path):
        urllib.request.urlretrieve("https://www2.census.gov/geo/docs/maps-data/data/rel2020/zcta520/tab20_zcta520_county20_natl.txt", path)
    with open(path, encoding="utf-8-sig") as f:
        next(f)
        for line in f:
            c = line.rstrip("\n").split("|")
            if c[1] and int(c[16]) > best.get(c[1], (-1,))[0]:
                best[c[1]] = (int(c[16]), re.sub(r" (County|Parish|city)$", "", c[10]))
    return {z: v[1] for z, v in best.items()}


def score(mode, homes):
    """Runs the CRM's calculator on the homes [{...}]: see score.js for what comes back."""
    for p in ("index.html", "rent-rates.js", "rents.js", "cost-rates.js", "tax-places.js", "costs.js", "tools/rentals/build.js", "tools/turnkey/score.js"):
        if not os.path.exists(f"{LOCAL}/crm/{p}"):
            fetch(p)
    out = []
    for i in range(0, len(homes), 20_000):  # in parts: the sandbox has 1 GB of memory
        with open(f"{LOCAL}/in.json", "w") as f:
            json.dump(homes[i:i + 20_000], f, separators=(",", ":"))
        subprocess.run(["node", f"{LOCAL}/crm/tools/turnkey/score.js", mode, f"{LOCAL}/in.json", f"{LOCAL}/out.json"], check=True, capture_output=True, text=True)
        with open(f"{LOCAL}/out.json") as f:
            out += json.load(f)
    return out


# ---------- 3. look ----------
def square(h):
    a, b, c, d = h["lng"] - BOX, h["lat"] - BOX, h["lng"] + BOX, h["lat"] + BOX
    return f"(({a:.6f} {b:.6f},{c:.6f} {b:.6f},{c:.6f} {d:.6f},{a:.6f} {d:.6f},{a:.6f} {b:.6f}))"


def apart(homes):
    """One square per spot: squares that touch make Zillow refuse the whole search."""
    keep = []
    for h in homes:
        if all(abs(h["lat"] - k["lat"]) > 2.2 * BOX or abs(h["lng"] - k["lng"]) > 2.2 * BOX for k in keep):
            keep.append(h)
    return keep


def chunks(homes):
    """Groups of up to CHUNK homes that lie close together."""
    out, todo = [], [[h for h in homes if h["lat"]]]
    while todo:
        c = todo.pop()
        if not c:
            continue
        spread = {k: max(h[k] for h in c) - min(h[k] for h in c) for k in ("lat", "lng")}
        if len(c) == 1 or len(c) <= CHUNK and max(spread.values()) <= WIDE:
            out.append(c)
            continue
        k = max(spread, key=spread.get)
        c = sorted(c, key=lambda h: h[k])
        cut = len(c) // 2 if len(c) > CHUNK else max(range(1, len(c)), key=lambda i: c[i][k] - c[i - 1][k])
        todo += [c[:cut], c[cut:]]
    return out


KIND = {v: k for k, v in TYPES.items()}


def match(homes, filters):
    """The zpids of these homes that a search with `filters` finds. Neighbors can fill the answer, so it is cut in two when it is full."""
    region = {"customPolygonWKT": "MULTIPOLYGON(" + ",".join(square(h) for h in apart(homes)) + ")"}
    f = {"homeTypes": sorted({KIND[h["type"]] for h in homes}), "salePrice": {"min": min(h["price"] for h in homes), "max": max(h["price"] for h in homes)}, **filters}
    n, shown = ask(f, region)
    want = {h["zpid"] for h in homes}
    got = {zpid_of(h) for h in shown} & want
    if n > len(shown) and len(homes) > 1 and len(got) < len(want):
        k = "lat" if len({round(h["lat"], 3) for h in homes}) >= len({round(h["lng"], 3) for h in homes}) else "lng"
        c = sorted(homes, key=lambda h: h[k])
        got |= match(c[:len(c) // 2], filters) | match(c[len(c) // 2:], filters)
    return got


def look(homes, words, what):
    """{word: [zpids]} for these homes. A word that Zillow would not answer is in "failed"."""
    groups, out, failed, done, start = chunks(homes), {w: [] for w in words}, [], 0, time.time()
    jobs = [(w, c) for w in words for c in groups]

    def one(job):
        try:
            return match(job[1], job[0] if isinstance(job[0], dict) else {"keywords": job[0]})
        except RuntimeError as e:
            return e
    with ThreadPoolExecutor(THREADS) as pool:
        for (w, c), got in zip(jobs, pool.map(one, jobs)):
            done += 1
            if isinstance(got, RuntimeError):
                failed.append([w, [h["zpid"] for h in c], str(got)[:120]])
            else:
                out[w] += sorted(got)
            if done % 20 == 0:
                note(step=what, calls=done, of=len(jobs), seconds=round(time.time() - start))
    return out, failed


def hoa(homes):
    """{zpid: (from, to)} monthly HOA fee band. A home whose listing gives no HOA data is not in it; no fee is (0, 0)."""
    known, start = set(), time.time()
    for c in chunks(homes):
        known |= match(c, {"exclude": ["noHoaData"]})
    out, left = {z: [0, 0] for z in known}, [h for h in homes if h["zpid"] in known]
    for i, low in enumerate(HOA):
        note(step="HOA fees", fee=low, homes=len(left), seconds=round(time.time() - start))
        with ThreadPoolExecutor(THREADS) as pool:
            got = set().union(*pool.map(lambda c: match(c, {"exclude": ["noHoaData"], "hoaFeesPerMonth": {"min": low}}), chunks(left))) if left else set()
        for z in got:
            out[z] = [low, (HOA[i + 1] - 1) if i + 1 < len(HOA) else 9999]
        left = [h for h in left if h["zpid"] in got]
    return out


def county(h):
    """The exact county of a home, from its place on the map (FCC, free)."""
    url = f"https://geo.fcc.gov/api/census/block/find?latitude={h['lat']}&longitude={h['lng']}&format=json"
    for wait in (1, 3, 0):
        try:
            with urllib.request.urlopen(url, timeout=20) as r:
                name = json.load(r)["County"]["name"]
            return re.sub(r" (County|Parish|city)$", "", name) if name else None
        except Exception:
            time.sleep(wait)
    return None


# ---------- the whole run ----------
def run():
    start = time.time()
    p = saved("pull")
    rows = p["rows"] if p else pull()
    checked = p["checked"] if p else datetime.now(timezone.utc).date().isoformat()
    s = saved("paper")
    if not s:
        note(step="score")
        where = counties()
        homes = [dict(zip(FIELDS, r), county=where.get(r[Z["zip"]], "")) for r in rows]
        s = {"scored": len(homes), "homes": score("paper", homes)}
        save("paper", s)
    homes = s["homes"]
    t = saved("words")
    if not t:
        t = {"words": {}, "failed": []}

        def more(some, words, what):
            got, failed = look(some, words, what)
            for w, ids in got.items():
                t["words"][w] = sorted(set(t["words"].get(w, [])) | set(ids))
            t["failed"] += failed
        units = [w for ws in UNITS.values() for w in ws]
        more([h for h in homes if h["type"] in ("multi_family", "apartment")], ["duplex", "two units"] + units, "units")
        # A home that pays only with a lease in its listing is worth a look only when the listing says it is rented.
        more([h for h in homes if h["byLease"]], WORDS["rented"], "rented")
        many = {z for ws in UNITS.values() for w in ws for z in t["words"][w]}
        rented = {z for w in WORDS["rented"] for z in t["words"][w]}
        keep = [h for h in homes if h["pays"] or h["need"] and h["zpid"] in many or h["byLease"] and h["zpid"] in rented]
        t["keep"] = [h["zpid"] for h in keep]
        more([h for h in keep if not h["byLease"]], WORDS["rented"], "rented")
        for group in ("good", "vacant", "bad", "legal", "package", "rules"):
            more(keep, WORDS[group], group)
        save("words", t)
    keep = [h for h in homes if h["zpid"] in set(t["keep"])]
    for h in keep:
        h["words"] = []
    by = {h["zpid"]: h for h in keep}
    for w, ids in t["words"].items():
        for z in ids:
            if z in by:
                by[z]["words"].append(w)
    fees = saved("hoa")
    if not fees:
        fees = hoa(keep)
        save("hoa", fees)
    note(step="counties")
    with ThreadPoolExecutor(THREADS) as pool:
        for h, c in zip(keep, pool.map(county, keep)):
            h["county"], h["county_exact"] = c or h["county"], bool(c)
    for h in keep:
        h["hoa"] = fees.get(h["zpid"])
    summary = {"checked": checked, "pulled": len(rows), "can_pay": len(homes), "kept": len(keep), "failed_searches": len(t["failed"]), "seconds": round(time.time() - start)}
    save("homes", {"summary": summary, "homes": keep})
    return summary


def background():
    """A workbench call is cut off after three minutes, so the work runs on its own and /tmp/tk/status.json says how it goes."""
    try:
        note(done=True, summary=run())
    except Exception:
        note(done=True, error=traceback.format_exc()[-1500:])


if "run_composio_tool" in globals() and globals().get("TK_START", True):
    os.makedirs(DIR, exist_ok=True)
    note(done=False, step="started")
    threading.Thread(target=background, daemon=True).start()
    output = "started, read /tmp/tk/status.json until done is true"
