"""Who publishes each parcel layer that was found, and do the open-data connectors work on live data.

ArcGIS lets anybody publish a copy of a county's parcels. This looks up the name of the organisation behind each service, so a copy made by an
engineering company is never shown as the county's own record. Prints and saves only organisation names, rates and counts."""
import glob
import json
import re
import sys
import time
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent))
from skiptrace.net import Client, SourceError                                      # noqa: E402
from skiptrace.sources import others                                              # noqa: E402
from skiptrace.sources.arcgis import probe, verdict                                # noqa: E402
from skiptrace.sources.base import Ask, Table                                      # noqa: E402
from skiptrace.text import make_addr, parse_owner                                  # noqa: E402

http = Client(gap=0.25)
out = {"orgs": {}, "tables": {}, "parcels": {}}
ids = set()
for f in glob.glob(str(HERE / "found" / "found-*.json")):
    for r in json.load(open(f)):
        for s in r["sources"]:
            m = re.match(r"https://(?:services\d*|utility|tiles)\.arcgis\.com/([A-Za-z0-9]{10,})/", s["url"])
            if m:
                ids.add(m.group(1))
for i in sorted(ids):
    try:
        j = http.json(f"https://www.arcgis.com/sharing/rest/portals/{i}", {"f": "json"}, tries=2)
        out["orgs"][i] = {k: j.get(k) or "" for k in ("name", "urlKey")}
    except SourceError as e:
        out["orgs"][i] = {"error": str(e)[:100]}


def tries(what, n, hit, extra=""):
    out["tables"][what] = {"tried": n, "found_again": hit, **({"note": extra} if extra else {})}
    print(what, n, hit, extra, flush=True)


for spec in json.load(open(HERE.parent / "data" / "sources.json")):
    try:
        if spec["cls"] == "Table":
            c = Table(spec, http)
            bad = c.check()
            if bad:
                tries(spec["key"], 0, 0, bad)
                continue
            table = spec.get("table", "")
            rows = [r for k in (0, 5000, 90000) for r in (c.rows("1=1", limit=4) if spec["type"] == "carto" else http.json(spec["url"], {"$limit": 4, "$offset": k}))]
            for part in spec["does"]:
                n = hit = 0
                if part == "entity":
                    for r in rows[:8]:
                        name = c.g(r, spec["entity"]["name"])
                        if name:
                            n += 1
                            got = c.entity(Ask(business=name))
                            hit += any(f.data["name"] == name for f in got)
                    tries(spec["key"] + " company by name", n, hit)
                elif part == "contacts":
                    types = {c["fieldName"]: c["dataTypeName"] for c in http.json(re.sub(r"/resource/(\w{4}-\w{4})\.json", r"/api/views/\1.json", spec["url"]), {})["columns"]}
                    for m in spec["contacts"]:
                        n = hit = forms = 0
                        rows = http.json(spec["url"], {"$where": f"{m['phone']} is not null", "$limit": 12, "$offset": 300})
                        print(spec["key"], m["phone"], types.get(m["phone"]), len(rows), flush=True)
                        shapes = set()
                        for r in rows:
                            name, tel = c.g(r, m["name"]), c.g(r, m["phone"])
                            shapes.add(re.sub(r"\d", "9", tel))
                            if not name or not tel:
                                continue
                            q = parse_owner(name, m.get("name_order") == "last")
                            a = Ask(business=name) if m["by"] == "business" else Ask(person=q.people[0]) if q.kind == "person" and q.people else None
                            if not a or n == 6:
                                continue
                            n += 1
                            hit += any(f.data["phone"] == tel for f in c.contacts(a))
                            forms += any(f.data["phone"] == tel for f in c.by_phone(re.sub(r"\D", "", tel)[-10:]))
                        tries(f"{spec['key']} contact by {m['by']}", n, hit, f"{types.get(m['phone'])}, phone written as {sorted(shapes)[:4]}, found by number {forms} of {n}, names with comma {sum(',' in c.g(r, m['name']) for r in rows)} of {len(rows)}")
                elif part == "transfers" and spec["transfers"].get("steps") == "acris":
                    legal = http.json(spec["url"].replace(spec["transfers"]["master"], spec["transfers"]["legals"]), {"$limit": 5, "$offset": 100000})
                    for r in legal:
                        n += 1
                        hit += bool(c.transfers(Ask(apn=f"{r['borough']}{int(r['block']):05d}{int(r['lot']):04d}")))
                    tries(spec["key"] + " deeds by lot", n, hit)
                elif part == "transfers":
                    for r in rows[:6]:
                        apn = c.g(r, spec["transfers"]["apn"])
                        if apn:
                            n += 1
                            hit += bool(c.transfers(Ask(apn=apn)))
                    tries(spec["key"] + " deeds by parcel", n, hit)
        elif spec["cls"] == "Hpd":
            c = others.Hpd(spec, http)
            regs = http.json("https://data.cityofnewyork.us/resource/tesw-yqqr.json", {"$limit": 10, "$offset": 5000})
            got = [c.entity(Ask(apn=f"{r['boroid']}{int(r['block']):05d}{int(r['lot']):04d}")) for r in regs]
            tries(spec["key"] + " owner behind a building", len(regs), sum(bool(g) for g in got), f"with a person named: {sum(bool(g and g[0].data['people']) for g in got)}")
        elif spec["cls"] == "Npi":
            c = others.Npi(spec, http)
            got = c.contacts(Ask(addr=make_addr("1 Main St", "Columbus", "OH", ""), business="Ohio State University"))
            tries("npi company by name", 1, bool(got), f"{len(got)} phones")
    except (SourceError, KeyError, ValueError, TypeError) as e:
        tries(spec["key"], 0, 0, f"{type(e).__name__}: {str(e)[:150]}")

for spec in json.load(open(HERE / "table_parcels.json")):
    try:
        p = probe(others.Parcels(spec, http).layer, None, 2_200_000 if spec["key"].startswith("cook") else 720_000)
        out["parcels"][spec["key"]] = {"probe": p, "verdict": verdict(p)}
    except SourceError as e:
        out["parcels"][spec["key"]] = {"error": str(e)[:200]}
    print(spec["key"], out["parcels"][spec["key"]], flush=True)
geo = others.Census(http)
try:
    hits = [geo.find(x) for x in ("1600 Pennsylvania Ave NW, Washington, DC 20500", "350 5th Ave, New York, NY 10118", "1 Dr Carlton B Goodlett Pl, San Francisco, CA 94102")]
    out["census"] = [h and h["fips"] for h in hits]
except SourceError as e:
    out["census"] = str(e)[:200]
print("census", out["census"], http.count, "requests")
out["at"] = time.strftime("%Y-%m-%d")
json.dump(out, open(HERE / "found" / "publishers.json", "w"), indent=1)
