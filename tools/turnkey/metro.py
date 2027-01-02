"""ONE CITY AFTER THE OTHER, SEARCHED TO THE BOTTOM, by Zillow's own search (free, no page is read). Runs in the Composio sandbox.

Leo, Jan 2 2027: "Can we focus on everday we get listing from Jacksonville, Memphis, Detroit". The daily pull (collect.py) keeps only homes that can pay with the USUAL rent of their ZIP, from
30 days on. In these three cities every home for sale is asked about, new ones too: how many days it is listed, which words about its condition and its tenant stand in its text, and every
number that could be a rent. Rents with a voucher are often odd ($1,487), so all numbers are asked and not only the round ones.

Zillow cuts "$1,487" into 1 and 487: one search for "487" finds $487, $1,487 and $2,487 at once. "$1487" is one word and is asked as "1487" (one wrong digit is forgiven there, so the
house number 14087 answers too: compare it). Each search leaves out about 1 match in 20 by chance.

    import sys, types, requests
    m = sys.modules.get("turnkey_metro")
    if not m or not hasattr(m, "City"):
        m = types.ModuleType("turnkey_metro"); sys.modules["turnkey_metro"] = m
        exec(requests.get("https://raw.githubusercontent.com/LeoMartinezQS/qs-crm/main/tools/turnkey/metro.py", timeout=30).text, m.__dict__)
        m.begin(run_composio_tool, ["jacksonville", "memphis", "detroit"])
    m.g["run_composio_tool"] = run_composio_tool                                    # in every call
    raise RuntimeError(str(m.run.wait(44)))                                         # again and again, back to back, until it says done: 2 to 3 minutes a city

It saves by itself: then upload_local_file("/mnt/files/tk/metro.json.gz"). For every city: home (zpid -> the pull's row; its days are the real ones under 30, else 30), word (word -> zpids), num (the
number as it was asked -> zpids). tools/city.py of the shared folder works with that file."""
import gzip, json, math, os, threading, time, requests
from collections import deque
REPO, KEEP = "https://raw.githubusercontent.com/LeoMartinezQS/qs-crm/main/tools/turnkey/collect.py", "/mnt/files/tk"
CITIES = {"jacksonville": ("FL", ["Duval County, FL", "Clay County, FL"]), "memphis": ("TN", ["Shelby County, TN"]), "detroit": ("MI", ["Wayne County, MI"])}
KINDS = ["singleFamily", "townhome", "multiFamily", "apartment"]
LOW, TOP = 75_000, 450_000                                                          # above that only buildings can pay, and the pull has all of those
GROUPS = ("rented", "good", "bad", "legal", "package", "hidden", "rules", "doubt", "repairs", "sides")
MORE = ("tenant", "tenant in place", "tenants in place", "tenant occupied", "currently rented", "rented", "leased", "section 8", "voucher", "month to month", "long term tenant", "occupied",
        "rental income", "gross rent", "cash flow", "income producing", "per month", "portfolio", "package", "certificate of compliance", "new roof", "fresh paint", "new flooring", "new kitchen")
SHAPES = ("units",)                                                                 # unit words: only buildings answer usefully


def load(run):                                                                      # the functions of the daily pull, without starting it
    g = {"run_composio_tool": run, "TK_START": False}
    exec(requests.get(REPO, timeout=30).text, g)
    return g


def jobs(g, only=None):
    """(what, name, filters). only = the newest days: a daily look at new homes alone"""
    words = list(dict.fromkeys([w for k in GROUPS for w in g["WORDS"][k]] + list(MORE) + [w for k in SHAPES for w in g["WORDS"][k]]))
    near = {} if only is None else {"daysOnZillow": {"min": 0, "max": only}}
    yield from (("day", d, {"daysOnZillow": {"min": d, "max": d}}) for d in range(30 if only is None else only + 1))
    yield from (("word", w, {"keywords": w, **near}) for w in words)
    yield from (("num", f"{n:03d}", {"keywords": f"{n:03d}", **near}) for n in range(1000))
    yield from (("num", str(n), {"keywords": str(n), **near}) for n in range(1000, 2601) if not 1880 <= n <= 2030)      # a plain 1950 is the year it was built


class City:
    def __init__(s, g, names, only=None, threads=12):
        s.g, s.names, s.threads, s.lock, s.start, s.calls, s.busy, s.done, s.error, s.lost, s.saved = g, names, threads, threading.Lock(), time.time(), 0, 0, False, "", [], 0
        s.out = {c: {"home": {}, "day": {}, "word": {}, "num": {}} for c in names}; s.sec = {}
        s.todo = deque((c, what, name, f, LOW, TOP, 0) for c in names for what, name, f in jobs(g, only)); s.first = len(s.todo)

    def one(s, job):
        city, what, name, f, lo, hi, again = job; state, near = CITIES[city]
        n, got = s.g["ask"]({"homeTypes": KINDS, "homeStatuses": ["fsba", "fsbo"], "salePrice": {"min": lo, "max": hi}, **f}, {"propertySearchRegions": [{"name": x, "regionDisplayName": x} for x in near]})
        o = s.out[city]; days = (name, name) if what == "day" else (30, None)
        with s.lock:
            for h in got:
                kind = h.get("homeType"); r = s.g["row"](h, state, kind, days, False) if kind in s.g["TYPES"] else None
                if not r: continue
                if what == "day" or r[0] not in o["home"]: o["home"][r[0]] = r if r[0] not in o["day"] else (*r[:10], o["day"][r[0]], *r[11:])
                if what == "day": o["day"][r[0]] = name
                else: o[what].setdefault(name, set()).add(r[0])
            if n > len(got) and hi - lo > 500:                                      # more than one answer holds: in parts, by price
                k = min(20, max(2, math.ceil(n / 60))); e = sorted({lo, *(round(lo * (hi / lo) ** (i / k)) for i in range(1, k)), hi + 1})
                s.todo.extendleft((city, what, name, f, a, b - 1, 0) for a, b in zip(e, e[1:]))

    def work(s):
        while True:
            with s.lock:
                job = s.todo.popleft() if s.todo else None
                if job: s.busy += 1; s.calls += 1
                elif not s.busy: return
            if not job: time.sleep(.1); continue
            try: s.one(job)
            except Exception as e:
                with s.lock:
                    if job[6] < 3: s.todo.append((*job[:6], job[6] + 1))            # a search that failed is asked again at the end
                    else: s.lost.append(job[:6]); s.error = repr(e)[:200]
            finally:
                with s.lock: s.busy -= 1

    def all(s):
        with s.g["time_limit"]():
            t = [threading.Thread(target=s.work, name=f"turnkey{i}", daemon=True) for i in range(s.threads)]
            for x in t: x.start()
            for x in t: x.join()
        s.save(); s.done = True

    def go(s): threading.Thread(target=s.all, name="turnkey", daemon=True).start(); return s

    def save(s):
        with s.lock: d = {c: {"home": o["home"], "word": {k: sorted(v) for k, v in o["word"].items()}, "num": {k: sorted(v) for k, v in o["num"].items()}} for c, o in s.out.items()}
        os.makedirs(KEEP, exist_ok=True)
        with gzip.open(f"{KEEP}/metro.json.gz.new", "wt") as f: json.dump(d, f, separators=(",", ":"))
        os.replace(f"{KEEP}/metro.json.gz.new", f"{KEEP}/metro.json.gz"); s.saved = time.time()

    def wait(s, seconds=44):
        end = time.time() + seconds
        while time.time() < end and not s.done: time.sleep(.5)
        return dict(done=s.done, calls=s.calls, left=len(s.todo), first=s.first, lost=len(s.lost), error=s.error, seconds=round(time.time() - s.start),
                    homes={c: (len(o["home"]), len(o["day"]), len(o["num"])) for c, o in s.out.items()})


def begin(run_composio_tool, names, only=None):
    global g, run
    g = load(run_composio_tool); run = City(g, names, only).go()
