"""Looks for free official tables that print a phone next to a person's name, everywhere the two big open-data catalogs reach.

    python tools/phone_tables.py socrata OUT.json
    python tools/phone_tables.py arcgis OUT.json

Runs in GitHub Actions, because it needs the whole internet. It reads column names and counts rows. It never reads or prints a name, an address or a number,
because this repository is public. What it finds is a list of candidates: whether a table may be used is decided by reading its terms, not here."""
from __future__ import annotations

import json
import re
import sys
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from skiptrace.net import Client, SourceError          # noqa: E402

PHONE = re.compile(r"phone|telephon|(^|_|\b)tel(_?n(o|um|br))?(_|\b|$)|(cell|mobile)_?(ph|no|num)?(_|\b|$)", re.I)
NOT_PHONE = re.compile(r"cell_?(tower|id|size|count|type|site)|telecom|type|ext(ension)?$|has_|_flag|payphone|smartphone|phone_?(line|service|company|use)", re.I)
WHO = re.compile(r"owner|landlord|tax_?payer|last_?name|lname|licensee|applicant|registrant|proprietor|principal|permittee|grantee|resident|full_?name|holder|operator", re.I)
STRONG = re.compile(r"(own|landlord|tax_?payer|proprietor|resident|applic|permittee|licensee|registr|holder|princip|operator).{0,14}(phone|telephon|tel|cell|mobile)|(phone|telephon|tel|cell|mobile).{0,6}(own|landlord|applic)", re.I)
SKIP = re.compile(r"school|librar|hospital|nursing|shelter|restaurant|food|wifi|polling|precinct|council|senator|representative|legislator|park|police|fire stat|311|facilit|provider|pharmac|clinic|agency|agencies|directory of|farmers|museum|cemeter|church|vendor|procure|contract award|bid", re.I)
SEARCHES = ["building permits", "permits issued", "residential permits", "rental registration", "rental license", "rental property registration", "rental inspection", "landlord registration", "landlord", "rental registry", "vacant property registration", "vacant building registration",
            "foreclosure registration", "short term rental", "short term rentals permits", "vacation rental", "business license", "business licenses active", "business tax receipt", "contractor license", "licensed contractors", "home occupation permit", "septic permits", "onsite wastewater", "well permits",
            "water wells owner", "code enforcement cases", "code violations owner", "certificate of occupancy", "demolition permits", "burn permits", "parcel owner phone", "property owner phone", "owner contact phone", "property contact", "special permits applicant phone", "zoning cases applicant",
            "variance applicant", "land use applications", "planning applications", "tree permit", "fence permit", "pool permit", "roof permit", "driveway permit", "sign permit", "lead rental registry", "multi family license", "apartment license", "homeowner association contacts", "livestock owners",
            "voter registration", "registered voters", "sales real estate agents", "real estate licensees", "childcare homes", "family child care", "farm owners", "kennel license", "boat dock permits", "shoreline permits", "encroachment permits", "right of way permits"]


def cols(names) -> tuple[list[str], list[str], bool]:
    ph = [c for c in names if PHONE.search(c) and not NOT_PHONE.search(c)]
    return ph, [c for c in names if WHO.search(c) and c not in ph][:10], any(STRONG.search(c) for c in ph)


def socrata(c: Client) -> list[dict]:
    out, last, seen = {}, "", 0
    while True:
        j = c.json("https://api.us.socrata.com/api/catalog/v1", {"only": "datasets", "limit": 1000, "scroll_id": last or "0"}, timeout=120)
        rs = j.get("results") or []
        if not rs:
            break
        for x in rs:
            r = x["resource"]
            seen, last = seen + 1, r["id"]
            ph, who, strong = cols(r.get("columns_field_name") or [])
            if ph and (who or strong) and not SKIP.search(r["name"]):
                out[r["id"]] = {"at": x["metadata"]["domain"], "id": r["id"], "name": r["name"][:110], "phones": ph[:8], "who": who, "strong": strong, "updated": (r.get("data_updated_at") or "")[:10], "license": (x["metadata"].get("license") or "")[:60], "by": (r.get("attribution") or "")[:80]}
        print(seen, "tables read,", len(out), "with a phone and a person", flush=True)
    print(seen, "tables in all")

    def count(x):
        try:
            j = c.json(f"https://{x['at']}/resource/{x['id']}.json", {"$select": "count(*) as n, " + ", ".join(f"count({p}) as p{i}" for i, p in enumerate(x["phones"]))}, tries=1, timeout=30)[0]
            x["rows"], x["filled"] = int(j["n"]), {p: int(j[f"p{i}"]) for i, p in enumerate(x["phones"])}
        except Exception as e:                                          # noqa: BLE001  a table that does not count is still a candidate
            x["rows"], x["error"] = None, str(e)[:80]
        return x
    with ThreadPoolExecutor(12) as pool:
        return list(pool.map(count, [x for x in out.values() if x["updated"] >= "2019"]))


def arcgis(c: Client) -> list[dict]:
    items = {}

    def find(q):
        start = 1
        while 0 < start <= 900:
            try:
                j = c.json("https://www.arcgis.com/sharing/rest/search", {"f": "json", "num": 100, "start": start, "sortField": "numViews", "sortOrder": "desc", "q": f'({q}) AND (type:"Feature Service" OR type:"Map Service") AND access:public'}, timeout=60)
            except SourceError as e:
                print("search:", q, e)
                return
            for x in j.get("results") or []:
                if x.get("url") and not SKIP.search(x["title"]):
                    items.setdefault(x["url"].rstrip("/"), {"title": x["title"][:110], "owner": x["owner"], "org": x.get("orgId", ""), "item": x["id"], "modified": time.strftime("%Y-%m-%d", time.gmtime(x["modified"] / 1000)), "extent": x.get("extent")})
            start = j.get("nextStart", -1)
    with ThreadPoolExecutor(4) as pool:
        list(pool.map(find, SEARCHES))
    print(len(items), "services to read", flush=True)
    out, done = [], [0, time.time()]

    def read(it):
        url, x = it
        done[0] += 1
        if done[0] % 1000 == 0:
            print(done[0], "read,", len(out), "with a phone and a person,", round(time.time() - done[1]), "s", flush=True)
        if time.time() - done[1] > 2400:
            return
        base = re.sub(r"/\d+$", "", url)
        try:
            j = c.json(base + "/layers", {"f": "json"}, tries=1, timeout=25)
        except Exception:                                               # noqa: BLE001
            return
        for l in (j.get("layers") or []) + (j.get("tables") or []):
            ph, who, strong = cols([f["name"] for f in l.get("fields") or []] + [f.get("alias") or "" for f in l.get("fields") or [] if False])
            if not ph or not (who or strong):
                continue
            row = {"url": f"{base}/{l['id']}", "layer": str(l.get("name"))[:80], **x, "phones": ph[:8], "who": who, "strong": strong}
            try:
                row["rows"] = c.json(row["url"] + "/query", {"f": "json", "where": "1=1", "returnCountOnly": "true"}, tries=1, timeout=25).get("count")
                row["filled"] = {p: c.json(row["url"] + "/query", {"f": "json", "where": f"{p} IS NOT NULL", "returnCountOnly": "true"}, tries=1, timeout=25).get("count") for p in ph[:3]}
            except Exception as e:                                      # noqa: BLE001
                row["error"] = str(e)[:80]
            out.append(row)
    with ThreadPoolExecutor(40) as pool:
        list(pool.map(read, items.items()))
    return out


if __name__ == "__main__":
    found = {"socrata": socrata, "arcgis": arcgis}[sys.argv[1]](Client(gap=0.12, per_host=4))
    found.sort(key=lambda x: (not x["strong"], -(max([v or 0 for v in (x.get("filled") or {}).values()] or [0]))))
    Path(sys.argv[2]).write_text(json.dumps(found, indent=0))
    print(len(found), "candidates,", sum(x["strong"] for x in found), "with an owner's or applicant's phone")
