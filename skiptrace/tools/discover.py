"""Looks for free parcel layers with owner names in every US county and tests each one it finds.

    python tools/discover.py --states OH,TX --out found.json

Runs in GitHub Actions (skiptrace-sources.yml), because it needs the whole internet. It asks the public ArcGIS search for parcel layers around
each county, reads their column names, and checks the best ones with probe(). The result holds addresses of services, column names and rates.
It never holds an owner, a home or a phone number, because this repository is public."""
from __future__ import annotations

import argparse
import csv
import io
import json
import re
import sys
import threading
import time
import zipfile
from concurrent.futures import ThreadPoolExecutor, as_completed
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from skiptrace.net import Client, SourceError          # noqa: E402
from skiptrace.sources import arcgis                    # noqa: E402
from skiptrace.text import STATE_NAMES                  # noqa: E402

NAME = {v: k.title() for k, v in STATE_NAMES.items()}
SEARCH = "https://www.arcgis.com/sharing/rest/search"
WORTH = re.compile(r"parcel|cadast|propert|tax|assess|cama|land ?record|owner|appraisal|\bcad\b|lots?\b", re.I)
SKIP = re.compile(r"zoning|flood|vacant|surplus|city.?owned|county.?owned|public.?land|school|park(s|ing)|historic|fire|storm|sewer|water|survey|test|demo|copy|backup|_bak|cemetery|tif|annex|easement|sample|training|student|class ?project", re.I)
GOV = re.compile(r"\.gov|\.us(/|$|:)|county|state|assessor|appraiser|gis\.", re.I)
KNOWN = Path(__file__).with_name("known_layers.json")


def counties(c: Client) -> dict[str, dict]:
    import shapefile                                    # pyshp, only needed here
    r = c.request("GET", "https://www2.census.gov/geo/tiger/GENZ2020/shp/cb_2020_us_county_20m.zip")
    z = zipfile.ZipFile(io.BytesIO(r.content))
    part = {n.rsplit(".", 1)[1]: io.BytesIO(z.read(n)) for n in z.namelist()}
    out = {}
    for s in shapefile.Reader(shp=part["shp"], dbf=part["dbf"], shx=part["shx"]).iterShapeRecords():
        d, pts, ends = s.record.as_dict(), s.shape.points, list(s.shape.parts) + [len(s.shape.points)]
        rings = [[[round(x, 4), round(y, 4)] for x, y in pts[a:b]] for a, b in zip(ends, ends[1:])]
        out[d["GEOID"]] = {"fips": d["GEOID"], "state": d["STUSPS"], "name": d["NAME"], "full": d["NAMELSAD"], "rings": rings, "box": list(s.shape.bbox)}
    return out


def housing(c: Client) -> dict[str, int]:
    """Homes per county, to see whether a layer holds the whole county or a corner of it: people (Census 2024 estimate) divided by 2.4."""
    out = {}
    for years, col in (("2020-2021/counties/totals/co-est2021", "POPESTIMATE2021"), ("2020-2024/counties/totals/co-est2024", "POPESTIMATE2024")):      # 2021 still has Connecticut's old counties
        r = c.request("GET", f"https://www2.census.gov/programs-surveys/popest/datasets/{years}-alldata.csv")
        out.update({x["STATE"] + x["COUNTY"]: round(int(x[col]) / 2.4) for x in csv.DictReader(io.StringIO(r.content.decode("latin-1"))) if x["SUMLEV"] == "050"})
    return out


class Finder:
    def __init__(self, c: Client, homes):
        self.c, self.homes, self.meta, self.lock = c, homes, {}, threading.Lock()

    def search(self, q: str, box=None, n=40) -> list[dict]:
        p = {"q": f'{q} AND (type:"Feature Service" OR type:"Map Service")', "num": n, "f": "json"}
        if box:
            p["bbox"] = ",".join(f"{x:.3f}" for x in box)
        try:
            return self.c.json(SEARCH, p).get("results", [])
        except SourceError as e:
            print("search", q, e, file=sys.stderr)
            return []

    def layers(self, url: str) -> list[dict]:
        """Every layer of a service that has an owner column and a street address."""
        url = re.sub(r"/+$", "", url.replace("http://", "https://"))
        base = re.sub(r"/\d+$", "", url)
        with self.lock:
            if base in self.meta:
                return self.meta[base]
            self.meta[base] = []
        out = []
        try:
            j = self.c.json(base + "/layers", {"f": "json"}, tries=1, timeout=20)
            todo = j.get("layers") or []
            if not todo:
                j = self.c.json(base, {"f": "json"}, tries=1, timeout=20)
                todo = [self.c.json(f"{base}/{x['id']}", {"f": "json"}, tries=1, timeout=20) for x in (j.get("layers") or [])[:8]]
        except SourceError:
            return out
        for l in todo:
            f = l.get("fields") or []
            if not f or "Query" not in str(l.get("capabilities", "Query")) and "Map" not in str(l.get("capabilities", "")):
                continue
            cols = arcgis.classify(f)
            if "owner" in cols and ("site" in cols or "street" in cols and "num" in cols) and not arcgis.sold(x["name"] for x in f):          # a product that somebody bought is not free to use
                kinds = {x["name"]: x.get("type") for x in f}
                edit = (l.get("editingInfo") or {}).get("dataLastEditDate") or (l.get("editingInfo") or {}).get("lastEditDate")
                out.append({"url": f"{base}/{l['id']}", "layer": l.get("name", ""), "cols": cols, "num_is_text": kinds.get(cols.get("num")) == "esriFieldTypeString",
                            "apn_is_number": bool(cols.get("apn")) and kinds.get(cols["apn"]) != "esriFieldTypeString", "edited": arcgis.day(edit), "copyright": arcgis.squash(l.get("copyrightText"))[:300],
                            "geometry": l.get("geometryType", "")})
        self.meta[base] = out
        return out

    def county(self, k: dict, extra: list[dict]) -> dict:
        t0, st = time.time(), NAME.get(k["state"], k["state"])
        short = re.sub(r" (City|city)$", "", k["name"])
        hits = self.search(f'"{short}" AND "{st}" AND (parcel OR parcels OR cadastral OR "tax map")') + \
            self.search(f'"{short}" AND (parcel OR parcels OR cadastral OR assessor OR appraiser OR ownership)', k["box"]) + \
            self.search('(parcels OR "parcel data" OR "property owner") AND owner', k["box"], 25)
        items, seen = list(extra), set()
        for h in hits:
            u, title = h.get("url") or "", (h.get("title") or "") + " " + (h.get("name") or "")
            if not u or u in seen or not WORTH.search(title + " " + u) or SKIP.search(title):
                continue
            seen.add(u)
            items.append({"url": u, "title": h.get("title", ""), "owner": h.get("owner", ""), "modified": arcgis.day(h.get("modified")), "license": (h.get("licenseInfo") or "") + " " + (h.get("accessInformation") or ""),
                          "official": (h.get("contentStatus") or "").endswith("authoritative") or bool(GOV.search(u + " " + (h.get("owner") or "") + " " + (h.get("accessInformation") or "")))})
        found = []
        for it in items[:45]:
            for l in ([it] if it.get("cols") else self.layers(it["url"])):
                found.append({**{x: it.get(x) for x in ("title", "owner", "modified", "license", "official", "statewide", "last_first")}, **l})
        word = short.lower().replace(" ", "")
        def rank(f):
            c = f["cols"]
            return (bool(f.get("statewide")) * 1, word in re.sub(r"[ _-]", "", (f["url"] + str(f["title"]) + str(f["owner"])).lower()), bool(f["official"]), "mail" in c, "apn" in c, len(c), f.get("edited") or f.get("modified") or "")
        found.sort(key=rank, reverse=True)
        ring = {"geometry": json.dumps({"rings": k["rings"], "spatialReference": {"wkid": 4326}}), "geometryType": "esriGeometryPolygon", "inSR": "4326", "spatialRel": "esriSpatialRelIntersects"}
        good, tried, done = [], 0, set()
        for f in found:
            if tried >= 9 or time.time() - t0 > 420 or f["url"] in done or sum(g["verdict"] == "tested" for g in good) >= 2:
                if f["url"] in done:
                    continue
                break
            done.add(f["url"])
            kind, words = arcgis.license_of(f"{f.get('license') or ''} {f.get('copyright') or ''}")
            try:
                p = arcgis.probe(arcgis.Layer({**f, "state": k["state"]}, self.c), ring, self.homes.get(k["fips"], 0))
            except SourceError as e:
                p = {"error": e.kind}
            v = arcgis.verdict(p) if "error" not in p else "none"
            if p.get("count", 1):
                tried += 1
            if v != "none":
                good.append({**{x: f.get(x) for x in ("url", "layer", "title", "owner", "official", "statewide", "last_first", "edited", "modified", "cols", "num_is_text", "apn_is_number", "geometry")}, "license": kind, "license_text": words, "probe": p, "verdict": v})
        good.sort(key=lambda g: (g["license"] != "restricted", g["verdict"] == "tested", bool(g["official"]), g["probe"].get("mail", 0) >= .5, g["edited"] or g["modified"] or ""), reverse=True)
        return {"fips": k["fips"], "state": k["state"], "county": k["full"], "looked": len(items), "with_owner_column": len(found), "tried": tried, "sources": good[:4], "seconds": round(time.time() - t0), "checked": time.strftime("%Y-%m-%d", time.gmtime())}


def main():
    a = argparse.ArgumentParser()
    a.add_argument("--states", default="")
    a.add_argument("--limit", type=int, default=0)
    a.add_argument("--minutes", type=int, default=300)
    a.add_argument("--workers", type=int, default=10)
    a.add_argument("--out", default="found.json")
    a = a.parse_args()
    c = Client(gap=0.15, timeout=40, per_host=4)
    all_, homes = counties(c), housing(c)
    want = [s for s in a.states.split(",") if s]
    todo = [k for k in all_.values() if k["state"] in NAME and (not want or k["state"] in want)]
    if a.limit:
        todo = todo[:a.limit]
    known = json.loads(KNOWN.read_text()) if KNOWN.exists() else {}
    f, out, stop = Finder(c, homes), [], time.time() + a.minutes * 60
    lay = {}
    for st in {k["state"] for k in todo}:                    # whole-state layers first: they are tried in every county of the state
        lay[st] = []
        for x in known.get(st, []):
            for l in ([x] if x.get("cols") else f.layers(x["url"])):
                lay[st].append({"title": x.get("name", ""), "owner": "", "license": x.get("license", ""), "official": True, "statewide": True, "last_first": x.get("last_first"), **l, **({"cols": {**l["cols"], **x["set"]}} if x.get("set") else {})})
    with ThreadPoolExecutor(a.workers) as ex:
        jobs = {ex.submit(f.county, k, lay[k["state"]]): k for k in todo}
        for n, j in enumerate(as_completed(jobs), 1):
            k = jobs[j]
            try:
                r = j.result()
            except Exception as e:                            # noqa: BLE001  one county never stops the rest
                r = {"fips": k["fips"], "state": k["state"], "county": k["full"], "error": f"{type(e).__name__}: {str(e)[:120]}", "sources": []}
            out.append(r)
            print(f"{n}/{len(todo)} {r['state']} {r['county']}: " + (", ".join(f"{s['verdict']} {s['probe']['share']:.0%} {s['license']}" for s in r["sources"]) or r.get("error") or "nothing"), flush=True)
            if time.time() > stop:
                for x in jobs:
                    x.cancel()
                print("Out of time", flush=True)
                break
            if n % 20 == 0:
                Path(a.out).write_text(json.dumps(out))
    Path(a.out).write_text(json.dumps(out, separators=(",", ":")))
    print(f"{len(out)} counties, {sum(any(s['verdict'] == 'tested' for s in r['sources']) for r in out)} tested, {c.count} requests")


if __name__ == "__main__":
    main()
