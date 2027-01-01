"""What collect.py remembers from one day to the next, with made-up homes and without the network. Run: python3 tools/turnkey/test_collect.py"""
import datetime as dt
import gzip
import json
import shutil
import sys
import tempfile
from collections import Counter
from pathlib import Path

SOURCE, WORK = Path(__file__).with_name("collect.py").read_text(encoding="utf-8"), Path(tempfile.mkdtemp())
DAY = dt.date(2026, 12, 29)


def home(zpid, lat, lng, *text, **more):
    return {"zpid": zpid, "address": f"{zpid} Main St", "city": "Toledo", "state": "OH", "zip": "43609", "price": 100_000, "beds": 4, "baths": 2, "sqft": 1000, "type": "multi_family", "days": 30,
            "lat": lat, "lng": lng, "url": "", "new": 0, "pays": True, "need": 0, "byLease": False, "leaseUnits": 0, "text": text, **more}


def day(n, homes, asked, goes_on=False):
    """The run of day n: (summary, with the buildings that need more than their words say under "rest", {zpid: home}, what goes in asked.json, how many homes each list
    was asked about, the script's names). `missed` are words that the search leaves out for no reason, `lost` homes whose searches get no answer."""
    n, calls = DAY + dt.timedelta(n), Counter()
    if not goes_on:
        shutil.rmtree(WORK)
        (WORK / "files").mkdir(parents=True)
    c = {"TK_START": False}
    exec(compile(SOURCE, "collect.py", "exec"), c)
    sys.stdout = sys.stdout.out

    class Clock(dt.datetime):
        @classmethod
        def now(cls, tz=None):
            return dt.datetime.combine(n, dt.time(7), tz)

    def look(some, words, what):
        calls[what] += len(some)
        return {w: [h["zpid"] for h in some if w in h["text"] and (w, h["zpid"]) not in missed] for w in words}, [[words[0], [h["zpid"] for h in some if h["zpid"] in lost]]]

    def fetch(url, path):
        if url.endswith("/main/tools/turnkey/leases.json"):
            return Path(path).write_text('{"2":[900,0,2]}')
        assert url.endswith("/main/tools/turnkey/asked.json")
        if asked is None:
            raise OSError("not there yet")
        Path(path).write_text(json.dumps(asked))
    c["dt"] = type(sys)("dt")
    vars(c["dt"]).update(date=dt.date, datetime=Clock, timezone=dt.timezone, timedelta=dt.timedelta)
    c.update(DIR=str(WORK / "files"), LOCAL=str(WORK), look=look, fetch=fetch, pull=lambda: {"checked": n.isoformat(), "zillow": 9, "homes": 9, "short": {}}, pulled=lambda: [dict(h) for h in homes],
             counties=dict, score=list, hoa=lambda some: {h["zpid"]: [0, 0] for h in some}, listed=lambda some: {h["zpid"]: h["days"] + 1 for h in some}, county_of=lambda some: {h["zpid"]: "Lucas" for h in some})
    summary = c["run"]()
    with gzip.open(WORK / "files" / "homes.json.gz", "rt") as f:
        out = json.load(f)
    return {**summary, "rest": {h["zpid"]: h for h in out["rest"]}}, {h["zpid"]: h for h in out["homes"]}, out["asked"], +calls, c


lots = {"pays": False, "need": 6, "leaseUnits": 3}       # needs six units, or three that are let at the likely rent
homes = [home("1", 41.5, -82.5, "turnkey", "fourplex", "4 units"), home("2", 30.2, -81.3, "tenant occupied"), home("3", 36.1, -115.2, "turnkey", type="single_family"),
         home("4", 41.6, -82.4, "three units", "tenant occupied", **lots), home("5", 41.6, -82.4, "tenant occupied", **lots), home("6", 41.6, -82.4, "three units", **lots),
         home("7", 41.6, -82.4, pays=False, byLease=True)]

# A building that does not say how many units it has is kept when it has the baths for as many as it needs: five or more, and over two for each unit it does say.
missed, lost = set(), set()
some = [home("1", 41.6, -82.4, beds=6, baths=6), home("2", 41.6, -82.4, beds=3, baths=6), home("3", 41.6, -82.4, beds=0, baths=6), home("4", 41.6, -82.4, beds=8, baths=4),
        home("5", 41.6, -82.4, "4 units", beds=8, baths=8), home("6", 41.6, -82.4, "4 units", beds=9, baths=9), home("7", 41.6, -82.4, beds=0, baths=0)]
assert sorted(day(0, [{**h, "pays": False, "need": 5 if h["zpid"] != "4" else 4} for h in some], None)[1]) == ["1", "3", "6"]

# The first day everything is asked. A building that needs leases on three units is kept when its listing says it has three and that they are rented.
missed = {("turnkey", "1")}
summary, got, asked, calls, c = day(0, homes, None)
assert sorted(got) == ["1", "2", "3", "4"] and got["1"]["words"] == ["fourplex", "4 units"] and got["1"]["units"] == 4 and got["4"]["units"] == 3, got
assert {z: h["words"] for z, h in summary["rest"].items()} == {"5": [], "6": ["three units"], "7": []} and calls["good"] == 4, summary  # these wait for somebody to read them
assert all(h["days"] == 31 and h["county"] == "Lucas" for h in summary["rest"].values()), summary
assert got["2"]["known"] == [900, 0, 2] and got["1"]["known"] is None  # the lease somebody read goes to the calculator
assert got["2"]["days"] == 31 and got["2"]["county"] == "Lucas" and summary["knew"] == 0 and summary["can_pay"] == 7 and set(asked) == {h["zpid"] for h in homes} | {"lists"}, summary

# The next days only a new home is asked about, and the part of the map whose turn it is, all of it within a week. The word that was missed on the first day is found then.
missed, turns = set(), {h["zpid"]: c["turn"](h) for h in homes}
assert len(set(turns.values())) == 3 and turns["1"] == turns["4"]
for n in range(1, 8):
    summary, got, _, calls, _ = day(n, homes + [home("8", 41.1, -82.9, "turnkey")], asked)
    now = {z for z in "1234" if turns[z] == (DAY.toordinal() + n) % 7 or n == 7}
    assert calls["good"] == len(now) + 1 and summary["knew"] == 7 and got["8"]["words"] == ["turnkey"], (n, calls)
    assert got["1"]["words"] == ["turnkey"] * ("1" in now) + ["fourplex", "4 units"], (n, got["1"])

# A word that is not in the listing any more stays for two weeks, until the home is asked again.
kept, words = asked, {}
for n in range(1, 22):
    _, got, kept, _, _ = day(n, [home("1", 41.5, -82.5, "fourplex")], kept)
    words[n] = got["1"]["words"]
assert words[13] == ["fourplex", "4 units"] and words[21] == ["fourplex"] and set(kept) == {"1", "lists"}, words

# A search that gets no answer leaves the earlier answer as it is, and the home is asked again the next day.
lost, n = {"2"}, next(n for n in range(1, 8) if (DAY.toordinal() + n) % 7 == turns["2"])
summary, got, kept, _, _ = day(n, homes, asked)
assert summary["failed_searches"] and got["2"]["words"] == ["tenant occupied"] and kept["2"]["rented"][0] == DAY.toordinal() and n < 7
lost = set()

# A run that was cut off goes on with what it had, and a list of words that was changed is asked from the start.
day(0, homes, None)
assert not day(0, homes, None, goes_on=True)[3]
assert set(day(0, homes, {**asked, "lists": {**asked["lists"], "good": 1}})[3]) == {"good"}

# The pull: 500 condos in Ohio, 100 to a search. A group that comes out short is asked once more, because Zillow takes homes off while the pull runs.
# The homes the first round did not see come in, and only what the second round does not see either is short.
def pull(off=(), hidden=(), for_good=False):
    """`off` are taken off Zillow after the first search, `hidden` are counted but not shown, in the second round too when it is for good."""
    c, asked = {"TK_START": False}, Counter()
    exec(compile(SOURCE, "collect.py", "exec"), c)
    sys.stdout = sys.stdout.out

    def ask(f, region):
        if f["homeTypes"] != ["condo"] or f["homeStatuses"] == ["newConstruction"] or f["daysOnZillow"]["min"] < 91:
            return 0, []
        low, high = f["salePrice"]["min"], f["salePrice"]["max"]
        asked["all"] += low == c["LOW"] and high == c["TOP"]["OH"][1]
        there = [i for i in range(500) if low <= 80_000 + 300 * i <= high and not (i in off and sum(asked.values()) > 1)]
        asked["parts"] += 1
        show = [i for i in there if i not in hidden or asked["all"] > 1 and not for_good]
        return len(there), [{"formattedAddress": {"line1": f"{i} Main St", "city": "Toledo", "stateOrProvince": "OH", "postalCode": "43609"}, "price": {"filteredPrice": 80_000 + 300 * i},
                             "homeDetailsPageUrl": f"https://www.zillow.com/homedetails/x/{i + 1}_zpid/"} for i in show[:100]]
    c.update(DIR=str(WORK / "files"), LOCAL=str(WORK), ask=ask, TOP={"OH": c["TOP"]["OH"]})
    out = c["pull"]()
    with gzip.open(WORK / "files" / "pulled.jsonl.gz", "rt") as f:
        ids = [json.loads(line)[0] for line in f]
    assert len(ids) == len(set(ids)) == out["homes"]
    return out["zillow"], out["homes"], out["asked_again"], out["short"]


assert pull() == (500, 500, {}, {})
assert pull(off=range(200, 240)) == (460, 460, {"OH condos 91+": [500, 460]}, {})
assert pull(hidden=range(200, 230)) == (500, 500, {"OH condos 91+": [500, 470]}, {})
assert pull(hidden=range(200, 230), for_good=True) == (500, 470, {"OH condos 91+": [500, 470]}, {"OH condos 91+": [500, 470]})

# The sandbox starts empty, so the files that score() fetches must be all that the calculator needs.
box, c = Path(tempfile.mkdtemp()), {"TK_START": False}
exec(compile(SOURCE, "collect.py", "exec"), c)
sys.stdout = sys.stdout.out


def copied(url, path):
    Path(path).parent.mkdir(parents=True, exist_ok=True)
    shutil.copy(Path(__file__).resolve().parents[2] / url.split("/main/")[1], path)


c.update(LOCAL=str(box), fetch=copied)
assert [h["pays"] for h in c["score"]([home("1", 41.6, -82.4)])] == [True]

# A home that pays with nothing but its real lease, above the usual rent, stays when somebody has read that lease.
dear = home("1", 41.6, -82.4, type="single_family", beds=3, price=150_000)
assert c["score"]([dear]) == c["score"]([{**dear, "known": [1100, 0, 0]}]) == [] and [(h["pays"], h["rent"]) for h in c["score"]([{**dear, "known": [1700, 0, 0]}])] == [(True, 1700)]

# A duplex that Zillow calls a single house is a duplex once somebody has read how many units it has: it pays with the careful rent of both.
both = c["score"]([{**dear, "beds": 6, "baths": 2, "type": "townhomes", "known": [0, 0, 2]}])
assert [(h["pays"], h["type"]) for h in both] == [(True, "multi_family")] and c["score"]([{**dear, "beds": 6, "baths": 2, "known": [0, 0, 1]}]) == [], both
assert [(h["pays"], h["rent"], h["type"]) for h in c["score"]([{**dear, "known": [1700, 0, 2]}])] == [(True, 1700, "multi_family")]
print("collect: ok")
