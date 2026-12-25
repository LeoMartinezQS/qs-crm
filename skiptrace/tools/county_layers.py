"""Tests the county layers that were looked up by hand (county_layers.json) the same way as the search tests its own finds, and writes found/hand.json.

    python tools/county_layers.py [FIPS,FIPS] [OUT.json]

Rates and counts only, never a name or an address. A layer that could not be reached is written down as an error, not as a result."""
import json
import re
import sys
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path[:0] = [str(HERE.parent), str(HERE)]
from discover import counties, housing                                              # noqa: E402

from skiptrace.net import Client, SourceError                                       # noqa: E402
from skiptrace.sources import arcgis                                                # noqa: E402


def one(c, x, k, homes):
    out = {"fips": x["fips"], "url": x["url"], "publisher": x["publisher"], "title": x["title"], "government": True, "statewide": x.get("statewide"), "checked": time.strftime("%Y-%m-%d", time.gmtime())}
    try:
        j = c.json(x["url"], {"f": "json"}, timeout=40)
        f = j.get("fields") or []
        if not f:
            return out | {"error": "no columns given"}
        kinds = {a["name"]: a.get("type") for a in f}
        cols = x.get("cols") or {**arcgis.classify(f), **x.get("set", {})}
        gone = [v for v in cols.values() if v not in kinds]
        if gone or "owner" not in cols:
            return out | {"error": "columns missing: " + ", ".join(gone or ["owner"]), "columns": list(kinds)}
        kind, words = arcgis.license_of(re.sub(r"\s+", " ", (j.get("copyrightText") or "") + " " + (j.get("description") or "")))
        out |= {"layer": j.get("name", ""), "cols": cols, "mail_lines": x.get("mail_lines"), "num_is_text": x.get("num_is_text", kinds.get(cols.get("num")) == "esriFieldTypeString"), "apn_is_number": bool(cols.get("apn")) and kinds[cols["apn"]] != "esriFieldTypeString",
                "edited": arcgis.day((j.get("editingInfo") or {}).get("dataLastEditDate")), "license": kind, "license_text": words[:400], "last_first": x.get("last_first")}
        ring = {"geometry": json.dumps({"rings": k["rings"], "spatialReference": {"wkid": 4326}}), "geometryType": "esriGeometryPolygon", "inSR": "4326", "spatialRel": "esriSpatialRelIntersects"} if x.get("ring") else None
        p = arcgis.probe(arcgis.Layer({**out, "state": k["state"]}, c), ring, homes)
        return out | {"probe": p, "verdict": arcgis.verdict(p)}
    except SourceError as e:
        return out | {"error": str(e)[:200]}


def main(only, path):
    c = Client(gap=0.15, timeout=40, per_host=3)
    all_, homes = counties(c), housing(c)
    todo = [x for x in json.loads((HERE / "county_layers.json").read_text()) if not only or x["fips"] in only]
    with ThreadPoolExecutor(6) as ex:
        res = list(ex.map(lambda x: one(c, x, all_[x["fips"]], homes.get(x["fips"], 0)), todo))
    for r in res:
        p = r.get("probe", {})
        print(r["fips"], all_[r["fips"]]["name"], all_[r["fips"]]["state"], r.get("verdict") or "ERROR " + r["error"], {k: p.get(k) for k in ("count", "share", "owner", "site", "mail", "lookups", "lookups_ok")} if p else r.get("columns", ""), r.get("license", ""), flush=True)
    path.write_text(json.dumps(res, indent=1))


if __name__ == "__main__":
    main([x for x in (sys.argv[1] if len(sys.argv) > 1 else "").split(",") if x], Path(sys.argv[2]) if len(sys.argv) > 2 else HERE / "found" / "hand.json")
