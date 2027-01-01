"""Finds the turnkey rentals for the CRM's three "days listed" boxes: homes for sale in ten states for 30 days or more that pay
5% cash on cash, whose listing says they are turnkey, updated, rent ready or already rented.

Runs in the Composio workbench, not here: it needs run_composio_tool, which only exists there. The daily task downloads this file to
/mnt/files/tk/collect.py and runs `exec(open('/mnt/files/tk/collect.py').read(), {"run_composio_tool": run_composio_tool})`: with names of its
own, because every call to the workbench sets some names again (`datetime`, for one) under a script that is still running. It asks only
Zillow's own search connector, which is free and needs no account; it never opens a Zillow page.
  1. pull    every house, townhouse and condo with 3 beds and 1 bath or more, and every multi-family, from $75,000 up. For sale by an
             agent, the owner or a builder, so no auctions, foreclosures or bank sales; no pending or under-contract homes. A search shows
             100 homes, so a search that matches more is cut up by price until every home is seen, and the number pulled is compared with
             Zillow's own total. TOP is where a state stops: above it no home there reaches 5%, even at 15% under asking with a $5,000 fee
             (worked out with score.js for every ZIP code).
  2. score   the CRM's own calculator (score.js) says which homes can reach 5%, and what they would need for it: more units than two, or
             a lease in the listing that is above the careful rent. Where the bot can ask the county for the home's own tax (taxes.js), a home
             is kept when the lowest tax that is likely would do; the bot leaves it out again when the real one is higher. A home whose lease somebody has
             read (leases.json, next to this file, the bot writes it) is also kept when it pays with that lease in full, above the usual rent of its ZIP.
             A duplex that Zillow calls a single family or a townhouse counts as a duplex once somebody has read how many units it has (same file).
  3. look    the search also looks through the listing text. A home that needs more units is kept when its listing says it has them, or when
             it does not say how many and has the baths for them (the bot has those opened first). One that needs a lease is kept when it
             says it is rented. One side of a duplex is listed as "multi-family" like a whole one, mostly in Florida and Kansas: one_side()
             marks those, because two rents would make a bad deal look good. The HOA fee takes out some more. For the homes that are left it
             asks every word in WORDS: condition, tenants, court sales, packages, age rules. It is a loose search, so only words that proved
             right on 600 listings that were read are in the list (many others match nearly everything: "currently rented", "fully renovated",
             "half duplex", and "no wholesalers", while "wholesalers" finds only the listings that refuse them).
  4. finish  the day each home was listed and its exact county, also for the other buildings that would pay with more units or a better lease than their words
             say ("rest"): a page that shows the rents of a whole city brings those in the list, without a search for each.
What the searches found is kept from one day to the next in asked.json, next to this file, because every new sandbox starts empty and asking about all homes
again takes 50 minutes. A search misses about 1 word in 20 for no reason, so a home's words add up: each run asks about the new homes and about a seventh of the
map (TURNS), and a word that no search has found again for MEMO_DAYS is forgotten. This repository is public, so the file holds ids, days and the numbers of the
words in WORDS. It comes back inside homes.json.gz, and the bot's turnkey.py writes it here.
Every step saves its answer in /mnt/files/tk, so a run that was cut off goes on where it stopped (RESUME = True).
THE SANDBOX ONLY RUNS WHILE A CALL TO IT IS OPEN. Between two calls everything stands still and the searches that were on their way are lost.
So keep one open until status.json says done: `sleep 30; cat /tmp/tk/status.json`, again and again. When a call dies or "mb" stands still for minutes,
other work is using up the sandbox's 1 GB: start this file again with TK_RESUME = True, and it goes on from the last step that was saved.
Writes /mnt/files/tk/homes.json.gz: {"summary": {...}, "homes": [{...}], "rest": [{...}]}. The bot's turnkey.py puts them in the CRM feed.
"""
import contextlib
import ctypes
import datetime as dt
import gc
import gzip
import itertools
import json
import math
import os
import re
import shutil
import subprocess
import sys
import threading
import time
import traceback
import urllib.request
import zlib
from concurrent.futures import ThreadPoolExecutor

import requests

DIR = "/mnt/files/tk"
LOCAL = "/tmp/tk"                                   # the page's calculator, and the status while a step runs
REPO = "https://raw.githubusercontent.com/LeoMartinezQS/qs-crm/"
BRANCH = globals().get("TK_BRANCH", "main")
RESUME = globals().get("TK_RESUME", False)
RESUME_HOURS = 6
CALL_SECONDS = 15
THREADS = 16
OURS = "turnkey"                                    # what the names of our threads start with
LOW = 75_000
TOP = {  # the highest price worth asking for: houses, townhouses and condos (multi-family has no ceiling)
    "MI": ("Michigan", 280_000), "FL": ("Florida", 640_000), "AL": ("Alabama", 255_000), "TN": ("Tennessee", 340_000), "OH": ("Ohio", 300_000),
    "KS": ("Kansas", 240_000), "MO": ("Missouri", 260_000), "DE": ("Delaware", 285_000), "GA": ("Georgia", 325_000), "NV": ("Nevada", 460_000)}
NO_TOP = 60_000_000
NAMES_DOWN = "Query Understanding"                  # in Zillow's answer when it cannot look up a state by its name
# That happened twice on Jan 1, 2027, for half an hour and more, while searches by map went on. So the pull can ask by map too. BANDS: the southern edge of a state
# and the western and eastern edge of every quarter of a degree from there up, from the Census bureau's state lines and 2 km wider, so that no border town is lost.
BANDS = {
    "MI": (41.5, "-87.23,-83.35 -87.23,-83.09 -87.17,-83.09 -87.11,-82.66 -87.08,-82.45 -87.11,-82.39 -87.15,-82.27 -87.17,-82.14 -87.16,-82.1 -87.13,-82.13 "
           "-87.07,-82.19 -86.99,-82.24 -86.88,-82.3 -86.77,-82.36 -87.76,-82.42 -87.91,-82.48 -88.01,-82.82 -88.8,-83.37 -89.79,-83.41 -90.34,-84.08 "
           "-90.44,-84.09 -90.33,-84.78 -90.17,-85.06 -90.01,-85.65 -89.85,-86.24 -89.69,-86.88 -89.53,-87.51 -88.73,-88.15"),
    "FL": (24.25, "-83.09,-81.5 -83.13,-80.75 -83.07,-80.38 -81.36,-80.21 -81.42,-80.07 -81.85,-80.05 -81.97,-80.04 -82.02,-80 -82.39,-79.97 -82.47,-79.95 -82.63,-79.95 "
           "-82.78,-80 -82.94,-80.1 -83.01,-80.21 -83.04,-80.3 -83.04,-80.43 -83.04,-80.45 -82.94,-80.45 -83.24,-80.6 -83.37,-80.77 -85.44,-80.93 -85.6,-81.04 "
           "-85.88,-81.15 -87.54,-81.23 -87.54,-81.29 -87.56,-81.33 -87.65,-81.6 -87.62,-84.98"),
    "AL": (30.0, "-88.41,-87.5 -88.42,-87.35 -88.43,-87.37 -88.45,-84.98 -88.46,-84.98 -88.47,-85.02 -88.49,-85.02 -88.49,-85.03 -88.48,-84.87 -88.45,-84.87 "
           "-88.42,-84.97 -88.39,-85.09 -88.36,-85.19 -88.33,-85.24 -88.3,-85.28 -88.27,-85.33 -88.24,-85.38 -88.21,-85.43 -88.17,-85.48 -88.22,-85.54 "
           "-88.22,-85.58"),
    "TN": (34.75, "-90.33,-84.3 -90.33,-84.03 -90.2,-83.83 -90.07,-83.1 -89.97,-82.43 -89.75,-81.91 -89.73,-81.67 -89.56,-81.63"),
    "OH": (38.25, "-82.7,-82.28 -83.94,-82.15 -84.34,-81.74 -84.84,-81.55 -84.84,-81.04 -84.84,-80.81 -84.83,-80.72 -84.83,-80.6 -84.83,-80.58 -84.82,-80.5 -84.82,-80.5 "
           "-84.82,-80.5 -84.83,-80.5 -84.83,-80.5 -83.57,-80.5 -81.77,-80.5 -81.18,-80.5"),
    "KS": (36.75, "-102.06,-94.6 -102.06,-94.6 -102.06,-94.6 -102.06,-94.6 -102.06,-94.59 -102.06,-94.59 -102.07,-94.59 -102.07,-94.59 -102.07,-94.59 -102.07,-94.57 "
           "-102.07,-94.81 -102.07,-94.84 -102.07,-94.84 -102.07,-95.27"),
    "MO": (35.75, "-90.4,-89.67 -90.4,-89.51 -94.64,-89.39 -94.64,-89.1 -94.64,-89.08 -94.64,-89.09 -94.64,-89.4 -94.64,-89.46 -94.64,-89.58 -94.63,-90 -94.63,-90.24 "
           "-94.63,-90.15 -94.63,-90.09 -94.87,-90.66 -95.11,-90.7 -95.13,-91.04 -95.36,-91.34 -95.58,-91.44 -95.72,-91.4 -95.79,-91.56"),
    "DE": (38.25, "-75.72,-74.96 -75.74,-74.96 -75.76,-74.99 -75.78,-75.1 -75.8,-75.28 -75.81,-75.43 -75.79,-75.39"),
    "GA": (30.25, "-82.25,-81.99 -84.94,-81.33 -85.03,-81.28 -85.13,-81.16 -85.13,-81.08 -85.15,-80.97 -85.16,-80.76 -85.09,-80.76 -85.03,-81.1 -85.16,-81.19 "
           "-85.23,-81.38 -85.28,-81.47 -85.33,-81.81 -85.38,-81.95 -85.43,-82.22 -85.48,-82.56 -85.53,-82.72 -85.59,-82.87 -85.63,-83.08 -85.63,-83.08"),
    "NV": (34.75, "-114.68,-114.61 -114.99,-114.55 -115.3,-114.56 -115.62,-114.63 -115.94,-114.17 -116.26,-114.02 -116.59,-114.02 -116.92,-114.02 -117.25,-114.03 "
           "-117.59,-114.03 -117.93,-114.03 -118.27,-114.03 -118.62,-114.03 -118.97,-114.03 -119.33,-114.03 -119.69,-114.03 -120.02,-114.03 -120.03,-114.03 "
           "-120.03,-114.03 -120.02,-114.03 -120.02,-114.03 -120.02,-114.03 -120.02,-114.03 -120.02,-114.02 -120.02,-114.02 -120.02,-114.02 -120.02,-114.02 "
           "-120.02,-114.02 -120.02,-114.02 -120.02,-114.02"),}
STATE_NUMBER = {"MI": "26", "FL": "12", "AL": "01", "TN": "47", "OH": "39", "KS": "20", "MO": "29", "DE": "10", "GA": "13", "NV": "32"}
OUTLINES = ("https://tigerweb.geo.census.gov/arcgis/rest/services/TIGERweb/State_County/MapServer/1/query?where=STATE%3D%27{}%27"
            "&outFields=BASENAME&returnGeometry=true&outSR=4326&geometryPrecision=5&maxAllowableOffset=0.0002&f=geojson")
TYPES = {"singleFamily": "single_family", "townhome": "townhomes", "condo": "condos", "multiFamily": "multi_family", "apartment": "apartment"}
MULTI = ("multiFamily", "apartment")
GROUPS = ((30, 60), (61, 90), (91, None))           # days listed, Leo's three boxes
FIELDS = ("zpid", "address", "city", "state", "zip", "price", "beds", "baths", "sqft", "type", "days", "lat", "lng", "url", "new")

WORDS = {  # changing a list here, or its order, makes the next run ask about every home again, for that list only
    "units": ["triplex", "three units", "three family", "fourplex", "quadplex", "four units", "four family", "five units", "six units", "seven units",
              "eight units", "eleven units", "twelve units",
              "3 units", "4 units", "4-unit", "4 unit", "4-plex", "5 units", "6 units", "7 units", "8 units",    # the search does not read a number as a word,
              "5 unit", "6 unit", "9 units", "10 units", "12 units", "14 units", "16 units", "five-unit", "six-unit", "6-unit", "7-unit", "8-unit", "12-unit"],
    # and "nine units", "ten units" and "ten-unit" find nearly every home. "sixplex", "5-plex" and the like find triplexes and fourplexes (22 of the 23 that were
    # read), and "apartment building" finds a third of all buildings, mostly duplexes.
    "sides": ["both units", "each unit", "two units", "second unit", "upper unit", "upstairs unit", "two separate units", "both sides", "each side",
              "rental income", "twin home", "villa", "attached villa", "patio home"],
    "rented": ["tenant occupied", "fully occupied", "section 8", "tenant in place", "tenants in place", "long term tenant", "performing rental"],
    "good": ["turnkey", "turn key", "move-in ready", "rent ready", "fully updated", "recently updated", "updated kitchen", "updated bathroom", "new roof",
             "new hvac", "new furnace", "new flooring", "fresh paint", "freshly painted", "new kitchen", "new windows", "new plumbing", "well maintained",
             "excellent condition"],
    "bad": ["needs work", "needs repairs", "needs TLC", "TLC", "fixer", "investor special", "needs updating", "needs renovation", "needs rehab",
            "rehab project", "full rehab", "repairs needed", "ready for renovation", "bring your vision", "bring your contractor", "blank canvas",
            "diamond in the rough", "sweat equity", "as-is", "as is condition", "fire damage", "water damage", "storm damage", "flood damage",
            "condemned", "uninhabitable"],
    "legal": ["auction", "foreclosure", "short sale", "bank owned", "HUD home", "court approval", "probate", "estate sale", "receivership", "bankruptcy",
              "third party approval", "tax deed"],
    "package": ["cash only", "sold together", "package deal", "portfolio sale", "assignment of contract"],
    "hidden": ["wholesalers", "cash offers only", "hard money"],                    # always right so far, and mostly below the first lines
    "doubt": ["assignments", "proof of funds", "package", "purchased together", "neighboring", "adjacent", "also available", "structural",
              "foundation", "roof leak", "needs a new roof", "gutted", "boarded", "winterized", "rooming house", "vacate"],  # half right: open these first
    "repairs": ["violations", "vandalized"],            # rare: work the buyer takes over ("point of sale" and "deferred maintenance" find the good homes too)
    "rules": ["55+ community", "age restricted", "senior community", "co-op", "land lease", "income restricted"],
    "park": ["mobile home", "manufactured home", "double wide", "mobile home park", "modular home", "park approval", "community approval"],
}
ASKED = ("rented", "good", "bad", "legal", "package", "hidden", "rules", "doubt", "repairs")   # the groups that every home is asked about
UNITS = {"triplex": 3, "three units": 3, "three family": 3, "fourplex": 4, "quadplex": 4, "four units": 4, "four family": 4, "five units": 5, "six units": 6,
         "seven units": 7, "eight units": 8, "eleven units": 11, "twelve units": 12, "3 units": 3, "4 units": 4, "4-unit": 4, "4 unit": 4, "4-plex": 4,
         "5 units": 5, "6 units": 6, "7 units": 7, "8 units": 8, "5 unit": 5, "6 unit": 6, "9 units": 9, "10 units": 10, "12 units": 12, "14 units": 14, "16 units": 16,
         "five-unit": 5, "six-unit": 6, "6-unit": 6, "7-unit": 7, "8-unit": 8, "12-unit": 12}
OLD_DUPLEXES = ("OH", "MI")                         # where a small duplex is an old house with two floors, sold as a whole
TWIN_HOMES = ("KS", "FL")                           # where one side is often sold on its own, and its text talks about "each side" too
MEMO_DAYS, TURNS = 14, 7
HOA = [1, 25, 50, 75, 100, 125, 150, 175, 200, 250, 300, 350, 400, 500, 600, 800, 1000]
BOX = .00003                                        # half the side of the little square drawn round each home, in degrees (about 3 meters)
CHUNK, WIDE = 45, 1.0                               # homes in one search, and how far apart they may be: wider and Zillow blurs the squares

state_of_run = {}


def note(**fields):
    with open("/proc/self/statm") as f:
        memory = int(f.read().split()[1]) * os.sysconf("SC_PAGE_SIZE") >> 20
    state_of_run.update(fields, at=dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds"), mb=memory)
    os.makedirs(LOCAL, exist_ok=True)
    with open(f"{LOCAL}/status.json", "w") as f:
        json.dump(state_of_run, f)


def save(name, data):
    with gzip.open(f"{DIR}/{name}.json.gz", "wt") as f:
        json.dump(data, f, separators=(",", ":"))


def saved(name, after=None):
    """An earlier answer of today's run, when a run that was cut off goes on. One from before the step it builds on does not count."""
    path = f"{DIR}/{name}.json.gz"
    if not RESUME or not os.path.exists(path) or time.time() - os.path.getmtime(path) > RESUME_HOURS * 3600:
        return None
    if after and os.path.getmtime(path) < os.path.getmtime(f"{DIR}/{after}.json.gz"):
        return None
    with gzip.open(path, "rt") as f:
        return json.load(f)


def give_back():
    """Hands the memory of finished searches back. Python keeps it, and the sandbox has 1 GB for everything: without this a run died after the pull."""
    gc.collect()
    ctypes.CDLL(None).malloc_trim(0)


# ---------- Zillow's search ----------
def call(args):
    """run_composio_tool. It waits for ever when an answer gets lost, and a lost call keeps one of the few places Composio gives us, so
    after a while nothing moves. A search takes about a second: give up after CALL_SECONDS and let ask() try again."""
    try:
        return run_composio_tool("ZILLOW_MCP_ZILLOW_PROPERTY_SEARCH", args)  # noqa: F821
    except Exception as e:
        return None, repr(e)


class Quiet:
    """The workbench's output without what our own threads print: run_composio_tool prints every refused request in full. It stays in place after
    a run, and the next run empties this script's names first to free the memory, so it keeps what it needs itself."""
    def __init__(self, out):
        self.out, self.thread, self.ours = out, threading.current_thread, OURS

    def write(self, text):
        return len(text) if self.thread().name.startswith(self.ours) else self.out.write(text)

    def __getattr__(self, name):
        return getattr(self.out, name)


@contextlib.contextmanager
def time_limit():
    """Every request that names no time limit gets CALL_SECONDS while the run lasts. A run that is started over leaves this in place with its names emptied,
    so it keeps the number itself."""
    plain, seconds = requests.sessions.Session.request, CALL_SECONDS

    def request(self, method, url, **kw):
        return plain(self, method, url, **{**kw, "timeout": kw.get("timeout") or seconds})
    requests.sessions.Session.request = request
    try:
        yield
    finally:
        requests.sessions.Session.request = plain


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


def outline(*states):
    """These states as one shape for a search by map: their bands on top of each other like stairs, with a little of the neighbors in it."""
    band = {}
    for s in states:
        for i, edges in enumerate(BANDS[s][1].split()):
            (w, e), y = map(float, edges.split(",")), BANDS[s][0] + i / 4
            band[y] = min(w, band.get(y, (w, e))[0]), max(e, band.get(y, (w, e))[1])
    up = [(band[y][1], n) for y in sorted(band) for n in (y, y + .25)]
    down = [(band[y][0], n) for y in sorted(band, reverse=True) for n in (y + .25, y)]
    return "((" + ",".join(f"{x:g} {y:g}" for (x, y), _ in itertools.groupby([down[-1], *up, *down])) + "))"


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
        edge = sorted({low, *(max(low + 1, round(low * (high / low) ** (i / k))) for i in range(1, k)), high + 1})  # two neighboring prices have to part too
        return [(state, kind, (first, last), (a, b - 1), new) for a, b in zip(edge, edge[1:])]
    if last is None:
        return [(state, kind, (first, 2 * first), (low, high), new), (state, kind, (2 * first + 1, None), (low, high), new)] if first < 2000 else None
    mid = (first + last) // 2
    return [(state, kind, (first, mid), (low, high), new), (state, kind, (mid + 1, last), (low, high), new)] if last > first else None


def pull():
    """Every home, one a line in pulled.jsonl.gz, and Zillow's own totals next to what was found. The homes themselves are too much for the memory,
    and /tmp is memory too. Zillow takes homes off while this runs (on the first day of a year whole groups end), so a group that comes out short
    is asked once more, with a fresh total: what is missing then was really missed. When Zillow stops finding states by their name the rest is asked by map. Homes of
    the neighbor states that are in such a shape are in Zillow's total too, so they are counted (beside), not kept."""
    everything = [(s, k, g, (LOW, NO_TOP if k in MULTI else TOP[s][1]), new) for s in TOP for k in TYPES for new in (False, True) for g in GROUPS]
    found, total, count, calls, start = set(), {}, {}, 0, time.time()
    by_map, drawn, beside, mixed = threading.Event(), {}, {}, set()
    note(step="pull", calls=0)

    def group(job):
        state, kind, days, _, new = job
        return f"{state} {TYPES[kind]}{' new' if new else ''} {max(g[0] for g in GROUPS if g[0] <= days[0])}+"

    def one(job):
        state, kind, days, price, new = job
        f = {"homeTypes": [kind], "homeStatuses": ["newConstruction"] if new else ["fsba", "fsbo"], "salePrice": {"min": price[0], "max": price[1]},
             "daysOnZillow": {"min": days[0], **({"max": days[1]} if days[1] is not None else {})}}
        if kind not in MULTI:
            f.update(bedrooms={"min": 3}, bathrooms={"min": 1})
        if not by_map.is_set():
            try:
                return False, *ask(f, {"propertySearchRegions": [{"name": TOP[state][0], "regionDisplayName": TOP[state][0]}]})
            except RuntimeError as e:
                if NAMES_DOWN not in str(e):
                    raise
                by_map.set()
                note(by_map=True)
        return True, *ask(f, {"customPolygonWKT": f"MULTIPOLYGON({outline(state)})"})

    def go(jobs, seen):
        """Asks these groups, in parts until each part fits in one answer. `seen` holds the homes that are counted, so that none counts twice."""
        nonlocal calls
        for job in jobs:
            count[group(job)] = 0
        first_round = True
        while jobs:
            again = []
            for job, (mapped, n, homes) in zip(jobs, pool.map(one, jobs)):
                state, kind, days, _, new = job
                calls += 1
                if first_round:
                    total[group(job)], drawn[group(job)], beside[group(job)] = n, mapped, set()
                elif mapped != drawn[group(job)]:
                    mixed.add(group(job))
                for h in homes:
                    r = row(h, state, kind, days, new)
                    if mapped and not r:
                        beside[group(job)].add(zpid_of(h))
                    if r and int(r[0]) not in seen:
                        if seen is found or int(r[0]) not in found:
                            f.write(json.dumps(r, separators=(",", ":")) + "\n")
                            found.add(int(r[0]))
                        seen.add(int(r[0]))
                        count[group(job)] += 1
                if n > len(homes):
                    again += smaller(job, n) or []
                if calls % 25 == 0:
                    note(step="pull", calls=calls, homes=len(found), of=sum(total.values()), seconds=round(time.time() - start))
            jobs, first_round = again, False
            give_back()

    def missing():
        ours = {k: n - len(beside[k]) for k, n in total.items()}
        return {k: [n, count[k]] for k, n in ours.items() if n - count[k] > max(2, .005 * n) or k in mixed}
    with ThreadPoolExecutor(THREADS, OURS) as pool, gzip.open(f"{LOCAL}/pulled.jsonl.gz", "wt") as f:
        go(everything, found)
        once = missing()
        mixed.clear()
        go([job for job in everything if group(job) in once], set())
    shutil.copyfile(f"{LOCAL}/pulled.jsonl.gz", f"{DIR}/pulled.jsonl.gz")  # DIR refuses files over about 20 MB
    os.remove(f"{LOCAL}/pulled.jsonl.gz")
    out = {"checked": dt.datetime.now(dt.timezone.utc).date().isoformat(), "calls": calls, "zillow": sum(total.values()) - sum(map(len, beside.values())),
           "homes": len(found), "asked_again": once, "short": missing(), "by_map": by_map.is_set()}
    save("pull", out)
    return out


def pulled():
    """The homes of the pull, one by one."""
    with gzip.open(f"{DIR}/pulled.jsonl.gz", "rt") as f:
        for line in f:
            yield dict(zip(FIELDS, json.loads(line)))


# ---------- 2. score ----------
def fetch(url, path):
    """Downloads a file, whole or not at all: between two calls to the sandbox a download can stop halfway and never go on."""
    os.makedirs(os.path.dirname(path), exist_ok=True)
    for tries in range(4, 0, -1):
        try:
            with urllib.request.urlopen(url, timeout=30) as r, open(path + ".part", "wb") as f:
                shutil.copyfileobj(r, f)
                if r.length:
                    raise OSError(f"{url} stopped {r.length} bytes early")
            return os.replace(path + ".part", path)
        except OSError:
            if tries == 1:
                raise
            time.sleep(3)


def counties():
    """ZIP code -> county, the one that covers most of its land (Census file). The homes that are kept get their exact county later."""
    path, best = f"{LOCAL}/zcta.txt", {}
    if not os.path.exists(path):
        fetch("https://www2.census.gov/geo/docs/maps-data/data/rel2020/zcta520/tab20_zcta520_county20_natl.txt", path)
    with open(path, encoding="utf-8-sig") as f:
        next(f)
        for line in f:
            c = line.rstrip("\n").split("|")
            if c[1] and int(c[16]) > best.get(c[1], (-1,))[0]:
                best[c[1]] = (int(c[16]), re.sub(r" (County|Parish|city)$", "", c[10]))
    return {z: v[1] for z, v in best.items()}


def leases():
    """{zpid: [the lease a month, how many units pay it (0 = all), the units]} of the homes whose listing somebody has read."""
    try:
        fetch(REPO + BRANCH + "/tools/turnkey/leases.json", f"{LOCAL}/leases.json")
        with open(f"{LOCAL}/leases.json") as f:
            return json.load(f)
    except (OSError, ValueError):
        return {}


def score(homes):
    """The homes that can reach 5% cash on cash, by the CRM's own calculator (score.js). Takes them one by one: the sandbox is short of memory."""
    for p in ("index.html", "rent-rates.js", "rents.js", "cost-rates.js", "tax-places.js", "costs.js", "tools/rentals/build.js", "tools/turnkey/score.js", "tools/turnkey/unit-rents.json"):
        if not os.path.exists(f"{LOCAL}/crm/{p}"):
            fetch(REPO + BRANCH + "/" + p, f"{LOCAL}/crm/{p}")
    out, homes = [], iter(homes)
    while part := list(itertools.islice(homes, 10_000)):
        with open(f"{LOCAL}/in.json", "w") as f:
            json.dump(part, f, separators=(",", ":"))
        subprocess.run(["node", "--max-old-space-size=200", f"{LOCAL}/crm/tools/turnkey/score.js", "paper", f"{LOCAL}/in.json", f"{LOCAL}/out.json"], check=True, capture_output=True,
                       text=True, start_new_session=True)  # on its own, because the workbench stops everything it started when a call runs out of time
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
    with ThreadPoolExecutor(THREADS, OURS) as pool:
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
        with ThreadPoolExecutor(THREADS, OURS) as pool:
            for i, ((w, c), got) in enumerate(zip(left, pool.map(one, left)), 1):
                if got is None:
                    failed.append((w, c))
                else:
                    out[w] += sorted(got)
                if i % 20 == 0:
                    note(step=what, calls=i, of=len(left), seconds=round(time.time() - start))
    return out, [[w, [h["zpid"] for h in c]] for w, c in failed]


def hoa(homes):
    """{zpid: [from, to]} monthly HOA fee; None when the listing gives no HOA data, [0, 0] when there is no fee."""
    out, start = {h["zpid"]: None for h in homes}, time.time()
    out.update((z, [0, 0]) for z in matches(homes, {"exclude": ["noHoaData"]}))
    left = [h for h in homes if out[h["zpid"]]]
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


def unit_address(address):
    """"one": '101 Lake Hunter Drive #11' is a unit in a building. "whole": '30-32 Main St', '30 Main St #A & B' and '514 Bucyrus St #516' are not."""
    address = address.lower()
    two = re.match(r"(\d+)\b.*\s#(\d{2,})$", address)
    if (re.match(r"\d+\s*(?:[-&/]|and)\s*\d+", address) or re.search(r"(#|unit)\s*\w+\s*(?:[-&/,]|and)\s*\w+$", address)
            or two and any(str(int(two[1]) + k).endswith(two[2]) for k in (-4, -3, -2, -1, 1, 2, 3, 4))):
        return "whole"
    return "one" if re.search(r"(#|\bunit|\bapt|\bste|\bsuite)\s*\w+$|\s[a-z]\d{2,}$", address) else ""


def may_be_one_side(h):
    return h["beds"] <= 5 and unit_address(h["address"]) != "whole"


def one_side(h, said, units):
    """Is this "multi-family" only one side of a duplex, or one unit in a building? Its text rarely says so, but the text of a whole one nearly
    always names the other unit, or its address has two numbers. Right for all 12 single sides that were read and wrong for 3 of 256 whole ones.
    A listing without its number of beds has to name the other unit too, except in the states with old duplexes."""
    said = set(said) - ({"both sides", "each side"} if h["state"] in TWIN_HOMES else set())
    if not may_be_one_side(h) or said - {"rental income", "twin home", "villa", "attached villa", "patio home"}:
        return False
    if unit_address(h["address"]) == "one" or h["new"] and h["beds"] <= 4 or h["state"] == "KS":
        return True
    if units or h["state"] in OLD_DUPLEXES or said == {"rental income"}:
        return False
    return h["beds"] < 4 or h["beds"] == 4 and bool(said & {"villa", "attached villa"})


def county_of(homes):
    """{zpid: county} from where each home is on the map. The outlines are the Census Bureau's, right to about 20 meters."""
    out = {}
    for state, number in STATE_NUMBER.items():
        some = [h for h in homes if h["state"] == state and h["lat"]]
        if not some:
            continue
        shapes = []  # when the map does not load, the ZIP code's county stays and tomorrow's run asks again
        for _ in range(3):
            try:
                with urllib.request.urlopen(OUTLINES.format(number), timeout=20) as r:
                    shapes = json.load(r)["features"]
                break
            except Exception:
                time.sleep(2)
        for shape in shapes:
            g = shape["geometry"]
            rings = [ring for part in ([g["coordinates"]] if g["type"] == "Polygon" else g["coordinates"]) for ring in part]
            west, east = min(x for ring in rings for x, _ in ring), max(x for ring in rings for x, _ in ring)
            south, north = min(y for ring in rings for _, y in ring), max(y for ring in rings for _, y in ring)
            for h in some:
                x, y = h["lng"], h["lat"]
                if west <= x <= east and south <= y <= north and sum(
                        (y1 > y) != (y2 > y) and x < (x2 - x1) * (y - y1) / (y2 - y1) + x1 for ring in rings for (x1, y1), (x2, y2) in zip(ring, ring[1:])) % 2:
                    out[h["zpid"]] = shape["properties"]["BASENAME"]
    return out


# ---------- what earlier runs found ----------
LISTS = {group: zlib.crc32("|".join(some).encode()) for group, some in WORDS.items()}


def remembered():
    """{zpid: {what: [the day it was asked, the answer]}}, days as numbers. A list of words that has changed since is asked from the start."""
    path = f"{DIR}/memo.json.gz"
    try:
        if os.path.exists(path):
            with gzip.open(path, "rt") as f:
                memo = json.load(f)
        else:
            fetch(REPO + BRANCH + "/tools/turnkey/asked.json", f"{LOCAL}/asked.json")
            with open(f"{LOCAL}/asked.json") as f:
                memo = json.load(f)
    except (OSError, ValueError):
        return {}
    lists = memo.pop("lists")
    old = [group for group in WORDS if lists.get(group) != LISTS[group]]
    for answers in memo.values():
        for group in old:
            answers.pop(group, None)
    return memo


def turn(h):
    """The day, 0 to 6, on which this part of the map is asked again. Whole parts, because homes far apart take a search each."""
    return (3 * math.floor(h["lat"]) + math.floor(h["lng"])) % TURNS


def by_lease(h):
    """Could it pay with the leases that are on it? A building with three or more units needs its listing to say it has them."""
    return h["byLease"] or h["leaseUnits"] and h["units"] >= h["leaseUnits"]


def by_baths(h):
    """Could it have the units it needs, when its listing does not say that it has so many? Every unit has a bath, and with five baths or more it is worth
    opening. A fourplex with two baths in each unit is not."""
    said = h["units"] * (2 if h["units"] < 5 else 1)
    return h["need"] and h["baths"] > max(4, said) and min(h["baths"], h["beds"] or h["baths"]) >= h["need"]


# ---------- the whole run ----------
def run():
    start, today = time.time(), dt.datetime.now(dt.timezone.utc).date()
    p, homes = saved("pull") or pull(), saved("paper", "pull")
    if homes is None:
        give_back()
        note(step="score")
        where, known = counties(), leases()
        homes = score({**h, "county": where.get(h["zip"], ""), "known": known.get(h["zpid"])} for h in pulled())
        save("paper", homes)
        give_back()
    on_paper, memo, now, failed = {h["zpid"] for h in homes}, remembered(), today.toordinal(), []
    knew = len(on_paper & memo.keys())

    def know(some, what, find, stale=lambda h, day: day <= now - MEMO_DAYS):
        """memo[zpid][what] = [the day it was asked, the answer] for every home in `some` that has no answer yet or a stale one; find(homes) -> {zpid: answer}"""
        todo = [h for h in some if what not in memo.get(h["zpid"], {}) or stale(h, memo[h["zpid"]][what][0])]
        note(step=what, homes=len(todo), of=len(some), seconds=round(time.time() - start))
        for z, answer in find(todo).items():
            memo.setdefault(z, {})[what] = [now, answer]
        save("memo", {"lists": LISTS, **memo})

    def words(some, group):
        """The answer is {the number of the word in its list: the last day it was found}."""
        def find(todo):
            got, lost = look(todo, WORDS[group], group)
            failed.extend(lost)
            again, has, out = {z for _, zs in lost for z in zs}, {str(i): set(got[w]) for i, w in enumerate(WORDS[group])}, {}
            for z in {h["zpid"] for h in todo} - again:  # the lost ones are asked tomorrow
                before = memo.get(z, {}).get(group, [0, {}])[1]
                out[z] = {**{i: day for i, day in before.items() if day > now - MEMO_DAYS}, **{i: now for i, zs in has.items() if z in zs}}
            return out
        know(some, group, find, lambda h, day: day < now and (turn(h) == now % TURNS or day <= now - TURNS))

    def said(h, what, nothing=()):
        answer = memo.get(h["zpid"], {}).get(what, [0, nothing])[1]
        return [w for i, w in enumerate(WORDS[what]) if str(i) in answer] if what in WORDS else answer

    def ready(some):
        """The homes that still pay once their units and their HOA fee are counted (the low end of the fee), or could with the leases on them, or with
        as many units as they have baths: those are on the bot's list of listings to open and in no box before that."""
        for h in some:
            h["units"] = max([UNITS[w] for w in said(h, "units")], default=0)
        return [h for h in some if h["pays"] or h["need"] and h["units"] >= h["need"] or by_lease(h) and said(h, "rented") or by_baths(h)]
    buildings = [h for h in homes if KIND[h["type"]] in MULTI]
    words(buildings, "units")
    homes = [h for h in homes if ready([h]) or by_lease(h)]
    words([h for h in homes if by_lease(h)], "rented")
    homes = ready(homes)
    words([h for h in homes if KIND[h["type"]] in MULTI and may_be_one_side(h)], "sides")
    half = {h["zpid"] for h in homes if KIND[h["type"]] in MULTI and one_side(h, said(h, "sides"), h["units"])}
    know([h for h in homes if KIND[h["type"]] not in MULTI or h["zpid"] in half], "hoa", hoa)
    for h in homes:
        h["hoa"] = (said(h, "hoa") or [0])[0]
    homes = ready(score(homes))
    for group in ASKED:
        words(homes, group)
    words([h for h in homes if KIND[h["type"]] not in MULTI], "park")

    def day(todo):
        return {z: now - n for z, n in listed(todo).items()}

    def since(h):
        return now - said(h, "listed")
    kept = {h["zpid"] for h in homes}
    rest = [h for h in buildings if h["zpid"] not in kept]  # they pay with more units or a better lease than their words say: only a page with their whole text can tell
    for h in homes + rest:  # a home that was taken off and listed again starts over
        if said(h, "listed") and max(g[0] for g in GROUPS if g[0] <= max(GROUPS[0][0], since(h))) != h["days"]:
            del memo[h["zpid"]]["listed"]
    know(homes + rest, "listed", day)
    know(homes + rest, "county", county_of)
    for h in homes + rest:
        h.update(words=[w for g in (*ASKED, "park", "units") for w in said(h, g)] if h["zpid"] in kept else said(h, "units"), hoa=said(h, "hoa", None),
                 half=int(h["zpid"] in half),
                 days=since(h) if said(h, "listed") else h["days"], county=said(h, "county") or h["county"], county_exact=bool(said(h, "county")))
    summary = {"checked": p["checked"], "zillow": p["zillow"], "pulled": p["homes"], "short": p["short"], "asked_again": p.get("asked_again", {}), "by_map": p.get("by_map", False),
               "can_pay": len(on_paper),
               "knew": knew, "kept": len(homes), "rest": len(rest), "failed_searches": len(failed), "seconds": round(time.time() - start)}
    save("homes", {"summary": summary, "homes": homes, "rest": rest, "asked": {"lists": LISTS, **{z: m for z, m in memo.items() if z in on_paper}}})
    return summary


def background():
    """A workbench call is cut off after three minutes, so the work runs on its own and /tmp/tk/status.json says how it goes."""
    try:
        with time_limit():
            summary = run()
        note(done=True, summary=summary)
    except Exception:
        note(done=True, error=traceback.format_exc()[-1500:])


while type(sys.stdout).__name__ == "Quiet":        # yesterday's
    sys.stdout = sys.stdout.out
sys.stdout = Quiet(sys.stdout)
if "run_composio_tool" in globals() and globals().get("TK_START", True):
    os.makedirs(DIR, exist_ok=True)
    note(done=False, step="started")
    threading.Thread(target=background, name=OURS, daemon=True).start()
    output = "started, read /tmp/tk/status.json until done is true"
