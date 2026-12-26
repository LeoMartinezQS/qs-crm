"""Tests the county layers that were looked up by hand (county_layers.json) the same way as the search tests its own finds, and writes found/hand.json.

    python tools/county_layers.py [FIPS,ST] [OUT.json]

Rates and counts only, never a name or an address. A layer that could not be reached is written down as an error, not as a result."""
import io
import json
import re
import sys
import time
import zipfile
from concurrent.futures import ThreadPoolExecutor, as_completed
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path[:0] = [str(HERE.parent), str(HERE)]
from discover import counties, housing                                              # noqa: E402

from skiptrace.net import Client, SourceError                                       # noqa: E402
from skiptrace.sources import arcgis, others                                                # noqa: E402


def one(c, x, k, homes):
    t0 = time.time()
    return {**_one(c, x, k, homes), "seconds": round(time.time() - t0)}


def _one(c, x, k, homes):
    out = {"fips": x["fips"], "url": x["url"], "publisher": x["publisher"], "title": x["title"], "government": not x.get("copy"), "statewide": x.get("statewide"), "checked": time.strftime("%Y-%m-%d", time.gmtime())}
    try:
        j = c.json(x["url"], {"f": "json"}, timeout=40)
        f = j.get("fields") or []
        if not f:
            return out | {"error": "no columns given"}
        kinds = {a["name"]: a.get("type") for a in f}
        if firm := arcgis.sold(kinds):
            return out | {"error": f"it is a product that {firm} sells, put online by somebody who bought it"}
        cols = x.get("cols") or {**arcgis.classify(f), **x.get("set", {})}
        if x.get("join"):                                  # the owners stand in a table of their own
            cols = {**cols, **x["join"]["cols"]}
            own = c.json(x["join"]["url"], {"f": "json"}, timeout=40)
            j["editingInfo"] = own.get("editingInfo")
        y = arcgis.Layer({**x, "cols": cols}, c)
        gone = [v for v in y.fields() if v not in kinds] + [v for v in (y.own.fields() if y.own else []) if v not in {f["name"] for f in own.get("fields") or []}]
        if gone or "owner" not in cols:
            return out | {"error": "columns missing: " + ", ".join(gone or ["owner"]), "columns": list(kinds)}
        kind, words = arcgis.license_of(re.sub(r"\s+", " ", x.get("terms") or (j.get("copyrightText") or "") + " " + (j.get("description") or "")))     # terms: what the publisher's own page says, when the list itself says nothing
        out |= {"layer": j.get("name", ""), "cols": cols, "note": x.get("note"), "mail_lines": x.get("mail_lines"), "where": x.get("where"), "near": x.get("near"), "num_pad": x.get("num_pad"), "num_last": x.get("num_last"), "join": x.get("join"), "num_is_text": x.get("num_is_text", kinds.get(cols.get("num")) == "esriFieldTypeString"), "apn_is_number": bool(cols.get("apn")) and kinds[cols["apn"]] != "esriFieldTypeString",
                "edited": arcgis.day((j.get("editingInfo") or {}).get("dataLastEditDate")), "license": kind, "license_text": words[:400], "last_first": x.get("last_first")}
        ring = {"geometry": json.dumps({"rings": k["rings"], "spatialReference": {"wkid": 4326}}), "geometryType": "esriGeometryPolygon", "inSR": "4326", "spatialRel": "esriSpatialRelIntersects"} if x.get("ring") else None
        map_ = others.Census(c)

        def geo(line):
            try:
                g = map_.find(line)
            except SourceError:
                return None
            return (g["lat"], g["lon"]) if g and g["fips"] == x["fips"] else None
        p = arcgis.probe(arcgis.Layer({**out, "state": k["state"]}, c), ring, homes, geo)
        if x.get("statewide") and not x.get("near") and p.get("lookups") and not p["lookups_ok"]:          # too big to search by address text: ask it by place
            p = arcgis.probe(arcgis.Layer({**out, "near": True, "state": k["state"]}, c), ring, homes, geo)
            out["near"] = True
        return out | {"probe": p, "verdict": arcgis.verdict(p)}
    except SourceError as e:
        return out | {"error": str(e)[:200]}


def each(x, all_, c):
    """A whole-state layer is tested county by county, cut by its county column (where) or by the county's outline (ring)."""
    if "state" not in x:
        return [x]
    ks = sorted((k for k in all_.values() if k["state"] == x["state"]), key=lambda k: "12025" if k["fips"] == "12086" else k["fips"])
    out, towns = [], {}
    if "{towns}" in x.get("where", ""):             # Massachusetts numbers its 351 towns by the alphabet
        import shapefile
        z = zipfile.ZipFile(io.BytesIO(c.request("GET", "https://www2.census.gov/geo/tiger/GENZ2020/shp/cb_2020_25_cousub_500k.zip").content))
        d = [r.as_dict() for r in shapefile.Reader(dbf=io.BytesIO(z.read(next(n for n in z.namelist() if n.endswith(".dbf"))))).iterRecords()]
        for n, t in enumerate(sorted(d, key=lambda t: re.sub(r" Town$", "", t["NAME"])), 1):
            f = t["STATEFP"] + t["COUNTYFP"]
            towns[f] = f"{towns[f]},{n}" if f in towns else str(n)
    for n, k in enumerate(ks):                      # Florida numbers its counties 11 to 77 in this order, Miami-Dade under its old place
        short = re.sub(r" (County|Parish)$", "", k["name"]).upper()
        out.append({**x, "fips": k["fips"], **({"where": x["where"].format(fl=11 + n, fips=k["fips"], NAME=short.replace("'", "''"), towns=towns.get(k["fips"], "0"))} if x.get("where") else {})})
    return out


def main(only, path):
    c = Client(gap=0.15, timeout=40, per_host=3)
    all_, homes = counties(c), housing(c)
    todo = [y for x in json.loads((HERE / "county_layers.json").read_text()) for y in each(x, all_, c) if not only or y["fips"] in only or x.get("state") in only]
    res = []
    with ThreadPoolExecutor(9) as ex:
        for j in as_completed([ex.submit(one, c, x, all_[x["fips"]], homes.get(x["fips"], 0)) for x in todo]):
            r = j.result()
            p = r.get("probe", {})
            res.append(r)
            print(r["fips"], all_[r["fips"]]["name"], all_[r["fips"]]["state"], r.get("verdict") or "ERROR " + r["error"], {k: p.get(k) for k in ("count", "share", "owner", "site", "mail", "lookups", "lookups_ok")} if p else r.get("columns", ""), r.get("license", ""), r["seconds"], "s", flush=True)
            path.write_text(json.dumps(sorted(res, key=lambda r: (r["fips"], r["url"])), indent=1))


if __name__ == "__main__":
    main([x for x in (sys.argv[1] if len(sys.argv) > 1 else "").split(",") if x], Path(sys.argv[2]) if len(sys.argv) > 2 else HERE / "found" / "hand.json")
