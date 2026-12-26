"""Turns the results of the county search (tools/found) into the two lists the engine starts with: data/layers.json and data/counties.json.

    python tools/build_registry.py national_county2020.txt

Rules, so that the coverage page never says more than was seen:
  tested   = a layer published by a government office was read live: at least 40% of the county's homes are in it, 80% of the sampled parcels have an
             owner, and addresses taken from it were found again by address search.
  partial  = the same reading worked, but the layer holds fewer homes, or it is a copy put online by a company, not by the government.
  manual   = no free layer with owner names was found, or its terms don't allow this use. The assessor's own page has to be read by a person.

found/dates.json holds the month of the newest sales in each list (list_dates.py). Where that is a year or more before the day somebody last touched the list, it is an old copy, and that month is its date. So is the year in its name,
"Parcels 2019". A list is asked after another one of its county that is two years newer and holds at least half as many homes.

found/columns.json holds what audit.py and a person saw in the lines of each list: better columns, whether it says in which town a home is, how it writes people, and which lists are of no use because they
don't say where the homes are. A list that is not in there is looked at by the program itself, the first time it uses it."""
import csv
import glob
import hashlib
import json
import re
import sys
from collections import Counter
from datetime import date, timedelta
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent))
from skiptrace.sources.arcgis import license_of, squash                                     # noqa: E402

GOVT = re.compile(r"\b(county|counties|parish|city|cities|town|township|village|borough|state|commonwealth|department|dept|division|bureau|office of|assessors?|appraisers?|auditors?|cadastral|regional|region|council of governments|cog|mpo|metropolitan|planning|commission|district|authority|government|govt|municipal\w*|public works|university|geological|gis ?(council|consortium)|geospatial|survey|national guard|forest|usda|fema|noaa|blm|cadastre|treasurer|clerk|utilit\w+|water|fire|sheriff|emergency|911)\b", re.I)
FIRM = re.compile(r"\b(inc|llc|llp|ltd|corp|corporation|company|consult\w*|engineer\w*|solutions|technologies|associates|energy|solar|wind|pipeline|realty|real estate|group|partners|architects?|esri|surveying|title|magnasoft|gdit|hdr|bge|university|college|school of|student\w*)\b", re.I)
OLD = str(date.today() - timedelta(1280))[:7]          # three and a half years
HOST = re.compile(r"(\.gov|\.us|\.state\.\w\w\.us|county|\.org|co\.\w+\.\w\w\.us|cityof|parish)", re.I)


def office(t):
    """Many publishers use an email address as the name of their account or put one into their terms: only the part after the @ is kept"""
    return re.sub(r"[\w.+'-]+@((?:[A-Za-z0-9-]+\.)*[A-Za-z0-9-]+)\w*", r"\1", t or "")


def named_year(s: dict) -> str:
    """2019 for a copy called "Parcels 2019" that was touched later. A county's own server keeps such a name for years while the data under it are renewed, so there only the title counts."""
    name = s["title"] + " " + (s["url"].split("/services/")[-1] if re.match(r"https://services\d*\.arcgis\.com/", s["url"]) else "")
    y = max(re.findall(r"(?<!\d)(20[0-3]\d)(?=(?:[01]\d[0-3]\d)?(?!\d))", name), default="")
    return y if y and (not s["edited"] or y < s["edited"][:4]) else ""


def months(day: str) -> int:
    return int(day[:4]) * 12 + int(day[5:7] or 6)


def main(names):
    orgs = {}
    p = HERE / "found" / "publishers.json"
    pub = json.loads(p.read_text()) if p.exists() else {}
    orgs = pub.get("orgs", {})
    found = {}
    for f in sorted(glob.glob(str(HERE / "found" / "found-*.json"))):
        for r in json.load(open(f)):
            found[r["fips"]] = r
    hand, latest = {}, {}
    for f in sorted(glob.glob(str(HERE / "found" / "hand*.json")), key=lambda f: ("-" in Path(f).stem, f)):        # layers looked up by hand (county_layers.py): the newest answer counts, an error never replaces a result
        for r in json.load(open(f)):
            k = (r["fips"], r["url"])
            if r.get("verdict") or k not in latest:
                latest[k] = r
    for (fips, _), r in latest.items():
        if r.get("verdict") in ("tested", "partial"):
            hand.setdefault(fips, []).append({**r, "official": True, "by": r["publisher"]})
    plain = {r["url"].lower() for r in latest.values() if r.get("verdict") == "tested" and not r.get("near")}      # seen to answer a search by address text
    one = {}
    for r in found.values():                                                # the same service is written with /ArcGIS/ and /arcgis/
        for x in r["sources"]:
            x["url"] = one.setdefault(x["url"].lower(), x["url"])
        r["sources"] = list({x["url"]: x for x in reversed(r["sources"])}.values())[::-1]
    named = {r["url"].lower(): (r["publisher"], r.get("government", True)) for r in latest.values()}
    for r in found.values():
        for x in r["sources"]:
            if x["url"].lower() in named:
                x["by"], x["government"] = named[x["url"].lower()]
    for fips, ss in hand.items():
        r = found.setdefault(fips, {"fips": fips, "sources": []})
        r["sources"] = ss + [s for s in r["sources"] if s["url"] not in {x["url"] for x in ss}]
        r["checked"] = max(r.get("checked", ""), *(s["checked"] for s in ss))
    for c in csv.DictReader(open(names, encoding="utf-8"), delimiter="|"):
        r = found.get(c["STATEFP"] + c["COUNTYFP"])
        if r:
            r.setdefault("state", c["STATE"])
            r.setdefault("county", c["COUNTYNAME"])
    # A list that serves 20 counties or more holds millions of homes. Unless county_layers.py saw it answer a search by address text, it is asked by map place.
    home = {}                                                                  # a list belongs to the state where most of it is used; a neighbour across the border is only a stray edge
    for r in found.values():
        for x in r["sources"]:
            home.setdefault(x["url"], Counter())[r["state"]] += max(.01, x["probe"].get("share") or 0)
    for r in found.values():
        r["sources"] = [x for x in r["sources"] if home[x["url"]].most_common(1)[0][0] == r["state"]]
    p = HERE / "found" / "columns.json"
    looked = json.loads(p.read_text(encoding="utf-8")) if p.exists() else {}
    p = HERE / "found" / "dates.json"
    sales = json.loads(p.read_text()) if p.exists() else {}
    layers, uses = {}, Counter(s["url"] for r in found.values() for s in r["sources"])

    def who(s):
        """(name of the publisher, is it a government office)"""
        if s.get("by"):
            return s["by"], s.get("government", True)                          # looked up by hand. A copy that a firm or a student put online says so ("copy" in county_layers.json)
        m = re.match(r"https://(?:services\d*|utility|tiles)\.arcgis\.com/([A-Za-z0-9]{10,})/", s["url"])
        if m:
            o = orgs.get(m.group(1), {})
            n = o.get("name") or ""
            return n or f"ArcGIS user {office(s['owner'])}", bool(n and GOVT.search(n) and not FIRM.search(n)) or bool(s.get("statewide") and s.get("official"))
        h = s["url"].split("/")[2]
        return h, bool(HOST.search(h)) and not re.search(r"\.com$", h) or bool(s.get("statewide") and s.get("official"))

    def layer(r, s):
        own = s.get("where") if not s.get("near") else ""          # asked by map place, the whole list is one source; otherwise each county asks its own part
        k = "p-" + hashlib.sha1((s["url"] + (own or "")).encode()).hexdigest()[:10]
        if k not in layers:
            by, gov = who(s)
            many = uses[s["url"]] > 1 and not own
            place = r["county"] + ", " + r["state"] if not many else r["state"]
            kind, words = license_of(s.get("license_text") or "") if s["license"] != "restricted" else ("restricted", s["license_text"])
            layers[k] = {"key": k, "cls": "Parcels", "kind": "parcel", "name": f"{place} parcels ({by})"[:200], "title": s["title"], "url": s["url"], "state": r["state"], "cols": s["cols"],
                         "origin": f"{r['state']} county assessors" if many else f"{r['county']} {r['state']} assessor", "publisher": by, "government": gov, "reliability": 90 if gov else 78, "license": kind, "license_text": office(words)[:400], "cost": "free", "edited": s["edited"] or "",
                         "statewide": bool(s.get("statewide") and not own) or uses[s["url"]] >= 20 and not own, "where": own, "near": s.get("near") or uses[s["url"]] >= 20 and s["url"].lower() not in plain, "mail_lines": s.get("mail_lines"), "last_first": s.get("last_first"), "num_is_text": s["num_is_text"], "num_pad": s.get("num_pad"), "num_last": s.get("num_last"), "join": s.get("join"), "apn_is_number": s["apn_is_number"]}
            layers[k] = {a: b for a, b in layers[k].items() if b not in (None, "", False) or a in ("license_text", "num_is_text")}
            layers[k].update({a: b for a, b in looked.get(k, {}).items() if a in ("cols", "town", "seen", "as_of") + (("last_first", "comma") if not many else ())})      # a list of many counties writes people in many ways
            if more := {a: looked[k][a] for a in ("unit", "legal", "asof") if a in looked.get(k, {})}:          # columns that came later than the look at the whole list. Empty: the list has none
                layers[k]["cols"] = {a: b for a, b in {**layers[k]["cols"], **more}.items() if b}
            x = layers[k]
            if not x.get("as_of") and not x["cols"].get("asof"):                   # no line of it says from when it is
                if (new := sales.get(k)) and x.get("edited") and months(x["edited"]) - months(new) < 12:
                    x["sales"] = new                                          # the day it was last touched is right: its newest sales are about as new
                elif old := new or named_year(s):
                    x["as_of"] = old
        return layers[k]

    when = lambda a: a.get("as_of") or a.get("edited") or ""                    # nothing in a list is from after the day it was last touched
    held = lambda s: s["probe"].get("share") or 0
    mailed = lambda a, s: looked.get(a["key"], {}).get("mail", s["probe"].get("mail", 0))          # how many lines have the owner's mailing address

    tables = {}
    for spec in json.loads((HERE / "table_parcels.json").read_text()):
        got = pub.get("parcels", {}).get(spec["key"], {})
        layers[spec["key"]] = {**spec, "government": True, "publisher": spec["origin"]}
        tables[spec["fips"]] = (spec, got)

    counties = []
    for c in csv.DictReader(open(names, encoding="utf-8"), delimiter="|"):
        fips = c["STATEFP"] + c["COUNTYFP"]
        if int(c["STATEFP"]) > 56:
            continue
        name = re.sub(r" (County|Parish)$", "", c["COUNTYNAME"])
        out = {"fips": fips, "state": c["STATE"], "name": name, "status": "manual", "sources": []}
        r = found.get(fips)
        if not r:
            out["note"] = "Not searched yet"
            counties.append(out)
            continue
        out["checked"] = r.get("checked", "")
        good = [s for s in r["sources"] if s["license"] != "restricted"]
        ls = sorted(((layer(r, s), s) for s in good), key=lambda x: (x[1]["verdict"] == "tested" and bool(x[0].get("government")), x[1]["verdict"] == "tested", bool(x[0].get("government")), mailed(*x) >= .5, x[1]["edited"] or ""), reverse=True)
        of_no_use = [looked[a["key"]]["drop"] for a, _ in ls if looked.get(a["key"], {}).get("drop")]
        ls = [(a, s) for a, s in ls if not looked.get(a["key"], {}).get("drop")]
        lives = lambda a: not a["cols"].get("site") and not a["cols"].get("street")      # it says only where the owners get their mail, so it finds a home when its owner lives there: asked last, and not where a good list covers the county
        if max((held(s) for a, s in ls if s["license"] != "restricted"), default=0) >= .5:                  # a few homes along the border, in the list of the next county or town
            ls = [(a, s) for a, s in ls if held(s) > .02 or s["probe"].get("uncounted")]
        covered = fips in tables and tables[fips][1].get("verdict") == "tested" or any(s["verdict"] == "tested" and a.get("government") and not lives(a) for a, s in ls)
        ls = [x for x in ls if not lives(x[0])] + [x for x in ls if lives(x[0]) and not covered]
        if ls and (top := when(ls[0][0])):                                              # a list of years ago stands behind a newer one that holds at least half as many homes
            half = .5 * held(ls[0][1])
            ls.sort(key=lambda x: held(x[1]) >= half and (months(when(x[0])) - months(top) >= 24 if when(x[0]) else top < OLD and bool(x[0].get("government"))), reverse=True)      # an office's own list without a date is one it keeps up. A copy without a date can be from any year
        for a, s in ls:
            if not s["probe"].get("uncounted"):
                a.setdefault("share", {})[fips] = min(1, round(s["probe"].get("share", 0), 3))                 # of the homes of this county
        out["sources"] = [a["key"] for a, _ in ls]
        if fips in tables and tables[fips][1].get("verdict") in ("tested", "partial"):
            spec, got = tables[fips]
            pr = got["probe"]
            out["sources"].insert(0, spec["key"])
            ls.insert(0, (spec | {"government": True}, {"verdict": got["verdict"], "probe": pr, "license": spec["license"], "edited": ""}))
        if ls:
            a, s = ls[0]
            pr = s["probe"]
            out.update(status="tested" if s["verdict"] == "tested" and a.get("government") and not lives(a) else "partial", gis=1, parcels=1, api=1, share=min(100, round(100 * pr.get("share", 0))), owner=round(100 * pr.get("owner", 0)), mailing=round(100 * mailed(a, s)), license=a["license"])
            out["bulk"] = 1
            if not a.get("government"):
                out["note"] = ("The publisher of this layer gives no name" if a["publisher"].startswith("ArcGIS user") else f"This layer was put online by {a['publisher']}, not by a government office") + ". Compare it with the assessor's page."
            elif s["verdict"] == "partial":
                out["note"] = s.get("note") or "How many homes this list holds could not be counted." if s.get("note") or pr.get("uncounted") else f"The layer holds about {out['share']}% of the homes in the county, or its owner names are not complete."
            if when(a) and when(a) < OLD:
                out["note"] = squash(out.get("note", "") + f" Its data are from {when(a)[:4]}, so homes sold since then show an earlier owner.")
            if any(lives(a) and s["probe"].get("share", 0) >= .4 for a, s in ls):
                out["note"] = squash(out.get("note", "") + f" {'This' if lives(a) else 'Another'} list only says where the owners get their mail, so it finds a home when its owner lives there.")
        else:
            bad = [s for s in r["sources"] if s["license"] == "restricted"]
            if bad:
                out["restrictions"] = bad[0]["license_text"][:400]
                out["note"] = "A parcel layer with owner names exists, but its terms don't allow this use. It is switched off."
                layer(r, bad[0])
            elif of_no_use:
                out["note"] = f"A free list with owner names was found, but it is of no use here: {of_no_use[0]}."
            elif r.get("with_owner_column"):
                out["note"] = "A layer with an owner column was found, but the test look-ups in this county failed."
            else:
                out["note"] = "No free parcel layer with owner names was found."
        counties.append(out)
    layers = [x for x in layers.values() if not looked.get(x["key"], {}).get("drop")]
    d = HERE.parent / "data"
    (d / "layers.json").write_text("[\n" + ",\n".join(json.dumps(x, ensure_ascii=False, separators=(",", ":")) for x in layers) + "\n]\n", encoding="utf-8")
    (d / "counties.json").write_text("[\n" + ",\n".join(json.dumps(x, ensure_ascii=False, separators=(",", ":")) for x in counties) + "\n]\n", encoding="utf-8")
    print(len(layers), "layers,", len(counties), "counties", Counter(c["status"] for c in counties), "not searched yet:", sum(c.get("note") == "Not searched yet" for c in counties))
    print("not government:", Counter(x["publisher"] for x in layers if not x.get("government")).most_common(60))
    print("government:", [x["publisher"] for x in layers if x.get("government")][::12])


if __name__ == "__main__":
    main(sys.argv[1])
