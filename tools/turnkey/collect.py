"""Finds the turnkey rentals for the CRM's three "days listed" boxes: homes for sale in ten states for 30 days or more that pay
5% cash on cash, whose listing says they are turnkey, updated, rent ready or already rented.

Runs in the Composio workbench, not here: it needs run_composio_tool, which only exists there. The daily task downloads this file to
/mnt/files/tk/collect.py and runs `exec(open('/mnt/files/tk/collect.py').read())`. It asks only Zillow's own search connector, which is
free and needs no account; it never opens a Zillow page.
  1. pull    every house, townhouse and condo with 3 beds and 1 bath or more, and every multi-family, from $75,000 up. For sale by an
             agent, the owner or a builder, so no auctions, foreclosures or bank sales; no pending or under-contract homes. A search shows
             100 homes, so a search that matches more is cut up by price until every home is seen, and the number pulled is compared with
             Zillow's own total. TOP is where a state stops: above it no home there reaches 5%, even at 15% under asking with a $5,000 fee
             (worked out with score.js for every ZIP code).
  2. score   the CRM's own calculator (score.js) says which homes can reach 5%, and what they would need for it: more units than two, or
             a lease in the listing that is above the careful rent.
  3. look    the search also looks through the listing text. WORDS are asked for the homes that are left, so every home gets the words its
             listing holds: condition, tenants, number of units, court sales, packages. It is a loose search, close words count too.
  4. finish  the day each home was listed, its HOA fee and its exact county.
Every step saves its answer in /mnt/files/tk, so a run that was cut off goes on where it stopped (RESUME = True).
Writes /mnt/files/tk/homes.json.gz: {"summary": {...}, "homes": [{...}]}. The bot's turnkey.py puts them in the CRM feed.
"""
import contextlib
import gzip
import io
import itertools
import json
import math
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
GROUPS = ((30, 60), (61, 90), (91, None))           # days listed, Leo's three boxes
FIELDS = ("zpid", "address", "city", "state", "zip", "price", "beds", "baths", "sqft", "type", "days", "lat", "lng", "url", "new")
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
            home.get("bathroomCount") or 0, home.get("livingAreaSquareFeet") or 0, TYPES[kind], days[0],
            g.get("latitude") or 0, g.get("longitude") or 0, home["homeDetailsPageUrl"].split("?")[0], int(new))


def smaller(job, n):
    """The same search in parts that fit in one answer: by price, and by days when the homes all have one price. None = cannot be cut."""
    state, kind, (first, last), (low, high), new = job
    if high > low:
        k = min(40, high - low + 1, max(2, math.ceil(n / 70)))
        edge = sorted({low, *(round(low * (high / low) ** (i / k)) for i in range(1, k)), high + 1})
        return [(state, kind, (first, last), (a, b - 1), new) for a, b in zip(edge, edge[1:])]
    if last is None:
        return [(state, kind, (first, 2 * first), (low, high), new), (state, kind, (2 * first + 1, None), (low, high), new)] if first < 2000 else None
    mid = (first + last) // 2
    return [(state, kind, (first, mid), (low, high), new), (state, kind, (mid + 1, last), (low, high), new)] if last > first else None


def pull():
    """Every home, and Zillow's own totals next to what was found."""
    jobs = [(s, k, g, (LOW, NO_TOP if k in MULTI else TOP[s][1]), new) for s in TOP for k in TYPES for new in (False, True) for g in GROUPS]
    found, total, calls, start, first_round = {}, {}, 0, time.time(), True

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
                state, kind, days, _, new = job
                calls += 1
                if first_round:
                    total[f"{state} {TYPES[kind]}{' new' if new else ''} {days[0]}+"] = n
                for h in homes:
                    r = row(h, state, kind, days, new)
                    if r:
                        found.setdefault(r[0], r)
                if n > len(homes):
                    again += smaller(job, n) or []
                if calls % 25 == 0:
                    note(step="pull", calls=calls, homes=len(found), of=sum(total.values()), seconds=round(time.time() - start))
            jobs, first_round = again, False
    rows, count = sorted(found.values(), key=lambda r: int(r[0])), {}
    for r in rows:
        first = max(g[0] for g in GROUPS if g[0] <= r[Z["days"]])
        k = f"{r[3]} {r[Z['type']]}{' new' if r[Z['new']] else ''} {first}+"
        count[k] = count.get(k, 0) + 1
    out = {"checked": datetime.now(timezone.utc).date().isoformat(), "calls": calls, "zillow": sum(total.values()), "fields": FIELDS, "rows": rows,
           "short": {k: [n, count.get(k, 0)] for k, n in total.items() if n - count.get(k, 0) > max(2, .005 * n)}}
    save("pull", out)
    return out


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


def score(homes):
    """The homes that can reach 5% cash on cash, by the CRM's own calculator (score.js). Takes them one by one: the sandbox is short of memory."""
    for p in ("index.html", "rent-rates.js", "rents.js", "cost-rates.js", "tax-places.js", "costs.js", "tools/rentals/build.js", "tools/turnkey/score.js"):
        if not os.path.exists(f"{LOCAL}/crm/{p}"):
            fetch(p)
    out, homes = [], iter(homes)
    while part := list(itertools.islice(homes, 10_000)):
        with open(f"{LOCAL}/in.json", "w") as f:
            json.dump(part, f, separators=(",", ":"))
        subprocess.run(["node", f"{LOCAL}/crm/tools/turnkey/score.js", "paper", f"{LOCAL}/in.json", f"{LOCAL}/out.json"], check=True, capture_output=True, text=True)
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


def matches(homes, filters):
    """match() for any number of homes."""
    with ThreadPoolExecutor(THREADS) as pool:
        return set().union(*pool.map(lambda c: match(c, filters), chunks(homes)))


def look(homes, words, what):
    """({word: [zpids]}, [searches Zillow would not answer, asked twice])"""
    groups, out, start = chunks(homes), {w: [] for w in words}, time.time()
    jobs, failed = [(w, c) for w in words for c in groups], []

    def one(job):
        try:
            return match(job[1], {"keywords": job[0]})
        except RuntimeError:
            return None
    for left in (jobs, failed):
        failed = []
        with ThreadPoolExecutor(THREADS) as pool:
            for i, ((w, c), got) in enumerate(zip(left, pool.map(one, left)), 1):
                if got is None:
                    failed.append((w, c))
                else:
                    out[w] += sorted(got)
                if i % 20 == 0:
                    note(step=what, calls=i, of=len(left), seconds=round(time.time() - start))
    return out, [[w, [h["zpid"] for h in c]] for w, c in failed]


def hoa(homes):
    """{zpid: [from, to]} monthly HOA fee. A home whose listing gives no HOA data is not in it; no fee is [0, 0]."""
    out, start = {z: [0, 0] for z in matches(homes, {"exclude": ["noHoaData"]})}, time.time()
    left = [h for h in homes if h["zpid"] in out]
    for i, low in enumerate(HOA):
        note(step="HOA fees", fee=low, homes=len(left), seconds=round(time.time() - start))
        got = matches(left, {"exclude": ["noHoaData"], "hoaFeesPerMonth": {"min": low}})
        out.update((z, [low, HOA[i + 1] - 1 if i + 1 < len(HOA) else 9999]) for z in got)
        left = [h for h in left if h["zpid"] in got]
    return out


def listed(homes):
    """{zpid: days listed}: to the day up to 90 days, to the week up to half a year, then to the month and to three months."""
    out, todo = {}, [(g[0], g[1] or 1023, [h for h in homes if h["days"] == g[0] and h["lat"]]) for g in GROUPS]
    while todo:
        low, high, some = todo.pop()
        if not some:
            continue
        if high - low < (1 if low <= 90 else 7 if low <= 180 else 28 if low <= 365 else 90):
            out.update((h["zpid"], low) for h in some)
            continue
        mid = 180 if low <= 180 < high else 365 if low <= 365 < high else (low + high) // 2
        note(step="days listed", days=[low, high], homes=len(some))
        got = matches(some, {"daysOnZillow": {"min": low, "max": mid}})
        todo += [(low, mid, [h for h in some if h["zpid"] in got]), (mid + 1, high, [h for h in some if h["zpid"] not in got])]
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
    p = saved("pull") or pull()
    homes = saved("paper")
    if homes is None:
        note(step="score")
        where = counties()
        homes = score(dict(zip(FIELDS, r), county=where.get(r[Z["zip"]], "")) for r in p["rows"])
        save("paper", homes)
    t = saved("words")
    if t is None:
        t = {"words": {}, "failed": []}

        def more(some, words, what):
            got, failed = look(some, words, what)
            for w, ids in got.items():
                t["words"][w] = sorted(set(t["words"].get(w, [])) | set(ids))
            t["failed"] += failed
        more([h for h in homes if KIND[h["type"]] in MULTI], ["duplex", "two units"] + [w for ws in UNITS.values() for w in ws], "units")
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
    ids = set(t["keep"])
    keep, by = [h for h in homes if h["zpid"] in ids], {}
    for w, zs in t["words"].items():
        for z in zs:
            by.setdefault(z, []).append(w)
    fees, days = saved("hoa"), saved("days")
    if fees is None:
        fees = hoa(keep)
        save("hoa", fees)
    if days is None:
        days = listed(keep)
        save("days", days)
    note(step="counties")
    with ThreadPoolExecutor(THREADS) as pool:
        exact = list(pool.map(county, keep))
    for h, c in zip(keep, exact):
        h.update(words=by.get(h["zpid"], []), hoa=fees.get(h["zpid"]), days=days.get(h["zpid"], h["days"]), county=c or h["county"], county_exact=bool(c))
    summary = {"checked": p["checked"], "zillow": p["zillow"], "pulled": len(p["rows"]), "short": p["short"], "can_pay": len(homes), "kept": len(keep),
               "failed_searches": len(t["failed"]), "seconds": round(time.time() - start)}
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
