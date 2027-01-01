"""Which homes for sale in all ten states say these words, by Zillow's own search (free, no page is read). Runs in the Composio sandbox.
One search by MAP covers all ten states (`ten` below), so it goes on when the search by state name stops answering. Works for a number ("1,495") and for a phrase ("for 850").
It sits in a module of its own (turnkey_words) and uses no shared name, because other tasks write over the names of the sandbox; every 20 seconds what was found goes to /mnt/files/tk, so a new sandbox goes on where the old one stopped.

    import sys, types, requests
    _w = sys.modules.get("turnkey_words")
    if not _w or not hasattr(_w, "Words"):                                         # a first try that failed leaves an empty module
        _w = types.ModuleType("turnkey_words"); sys.modules["turnkey_words"] = _w
        exec(requests.get("https://raw.githubusercontent.com/LeoMartinezQS/qs-crm/main/tools/turnkey/words.py", timeout=30).text, _w.__dict__); _w.g = _w.load(run_composio_tool)
    _w.g["run_composio_tool"] = run_composio_tool                                  # in every call
    _w.p = _w.Words(_w.g, [("granite", "granite"), ...], "name", houses=True).go()  # (key, words)
    ans = _w.p.wait(42)                                                            # again and again until it says done
    raise RuntimeError(str(ans)[:1500])                                            # print() shows nothing when another task has taken it over

`full` is the number of homes above which a word says nothing and is left alone (it then stands in `big` with its count). 400 is right for a rent; for a word like "granite"
ask with full=200_000, and with low and top around the prices that can pay: 17 words over 27,800 houses took 2,083 searches and 6 and a half minutes on Jan 1, 2027. Words
with more than one part are not matched as a phrase: "currently rented" finds 18,673 houses, "tenant" 2,063."""
import gzip, json, math, os, sys, threading, time, types, requests
from collections import deque
REPO, KEEP = "https://raw.githubusercontent.com/LeoMartinezQS/qs-crm/main/tools/turnkey/collect.py", "/mnt/files/tk"
def load(run):                                                  # the functions of the daily pull, without starting it
    g = {"run_composio_tool": run, "TK_START": False}
    exec(requests.get(REPO, timeout=30).text, g)
    return g
def ten(g):                                                     # shapes that touch each other time out, so neighbors are one shape
    o = g["outline"]
    return {"customPolygonWKT": "MULTIPOLYGON(" + ",".join([o("KS", "MO", "TN", "AL", "GA", "FL"), o("MI", "OH"), o("DE"), o("NV")]) + ")"}
def spoken(v): return [str(v)] if v < 1000 else [f"{v:,}"] + ([] if 1880 <= v <= 2030 else [str(v)])   # a plain 1950 is the year it was built
def common(low, high): return [v for v in range(low, high + 1) if v % 5 == 0 or v % 50 == 49]           # 93 in 100 rents end like this
class Words:
    """jobs = [(key, words)]. hit[key] = {zpid}, home[zpid] = the pull's row. go(), then wait(40) again and again, back to back: nothing moves while no call is open."""
    def __init__(s, g, jobs, name, houses=False, threads=10, low=75_000, top=2_000_000, full=400, days=30):
        s.g, s.name, s.houses, s.threads, s.low, s.top, s.full, s.days, s.region = g, name, houses, threads, low, top, full, days, ten(g)
        s.hit, s.home, s.lost, s.big, s.had, s.busy, s.calls, s.lock, s.done, s.halt, s.error, s.start, s.saved = {}, {}, [], {}, set(), 0, 0, threading.Lock(), False, False, "", time.time(), 0
        s.path = f"{KEEP}/words_{name}.json.gz"
        if os.path.exists(s.path):
            d = json.load(gzip.open(s.path, "rt")); s.hit = {(tuple(k) if isinstance(k, list) else k): set(v) for k, v in d["hit"]}; s.home, s.big, s.had = d["home"], d["big"], set(d["had"])
        s.todo = deque((k, w, low, top) for k, w in jobs if w not in s.had); s.first = len(s.todo)
    def one(s, key, words, lo, hi):
        f = {"homeTypes": ["singleFamily", "townhome", "condo"] if s.houses else ["multiFamily", "apartment"], "homeStatuses": ["fsba", "fsbo"], "salePrice": {"min": lo, "max": hi}, "daysOnZillow": {"min": s.days}, "keywords": words}
        if s.houses: f.update(bedrooms={"min": 3}, bathrooms={"min": 1})
        n, homes = s.g["ask"](f, s.region)
        with s.lock:
            for h in homes:
                kind, state = h.get("homeType"), (h.get("formattedAddress") or {}).get("stateOrProvince")
                r = s.g["row"](h, state, kind, (s.days, None), False) if kind in s.g["TYPES"] and state in s.g["TOP"] else None
                if r: s.hit.setdefault(key, set()).add(r[0]); s.home[r[0]] = r
            whole = lo == s.low and hi == s.top
            if whole: s.had.add(words)
            if n > len(homes) and hi - lo > 1000:
                if n > s.full: s.big[words] = n; return          # says nothing: too many homes
                k = min(12, max(2, math.ceil(n / 60))); e = sorted({lo, *(round(lo * (hi / lo) ** (i / k)) for i in range(1, k)), hi + 1})
                s.todo.extendleft((key, words, a, b - 1) for a, b in zip(e, e[1:]))
    def work(s):
        while not s.halt:
            with s.lock:
                job = s.todo.popleft() if s.todo else None
                if job: s.busy += 1; s.calls += 1
                elif not s.busy: return
            if not job: time.sleep(.2); continue
            try: s.one(*job)
            except Exception as e:
                s.error = repr(e)[:200]
                with s.lock: s.lost.append(job)
            finally:
                with s.lock: s.busy -= 1
    def save(s):
        with s.lock: d = {"hit": [[list(k) if isinstance(k, tuple) else k, sorted(v)] for k, v in s.hit.items()], "home": dict(s.home), "big": dict(s.big), "had": sorted(s.had)}
        os.makedirs(KEEP, exist_ok=True)
        with gzip.open(s.path + ".new", "wt") as f: json.dump(d, f, separators=(",", ":"))
        os.replace(s.path + ".new", s.path); s.saved = time.time()
    def run(s):
        with s.g["time_limit"]():
            t = [threading.Thread(target=s.work, name=f"turnkey_{i}", daemon=True) for i in range(s.threads)]
            for x in t: x.start()
            for x in t: x.join()
        s.save(); s.done = True
    def go(s): threading.Thread(target=s.run, name="turnkey", daemon=True).start(); return s
    def wait(s, seconds=40):
        end = time.time() + seconds
        while time.time() < end and not s.done:
            time.sleep(.5)
            if time.time() - s.saved > 20 and not s.done: s.save()
        return dict(done=s.done, calls=s.calls, left=len(s.todo), first=s.first, homes=len(s.home), keys=len(s.hit), big=len(s.big), lost=len(s.lost), error=s.error, seconds=round(time.time() - s.start))
