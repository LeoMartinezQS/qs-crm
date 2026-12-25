"""Reads the description of public open-data tables: name, licence, columns, last update. Never prints a row, so no names, homes or phones end up in the log."""
import json
import sys
import time

import httpx

SOCRATA = """data.ny.gov n9v6-gdp6
data.colorado.gov 4ykn-tg5h
data.ct.gov n7gp-d28j
data.ct.gov ka36-64k6
data.ct.gov qh2m-n44y
data.iowa.gov ez5t-3qay
data.oregon.gov tckn-sxa6
data.texas.gov 9cir-efmm
data.texas.gov 7358-krk7
data.wa.gov m8qx-ubtq
data.cityofnewyork.us ipu4-2q9a
data.cityofnewyork.us tesw-yqqr
data.cityofnewyork.us feu5-w2e2
data.cityofnewyork.us 8h5j-fqxa
data.cityofnewyork.us 636b-3b5g
data.cityofnewyork.us bnx9-e6tj
data.cityofnewyork.us 9rz4-mjek
datacatalog.cookcountyil.gov wvhk-k5uv
datacatalog.cookcountyil.gov 3723-97qp
datacatalog.cookcountyil.gov 55ju-2fs9
data.cityofchicago.org ezma-pppn
data.cityofchicago.org r5kz-chrr"""
CARTO = ["opa_properties_public", "rtt_summary", "real_estate_tax_delinquencies"]
PLAIN = {"npi": "https://npiregistry.cms.hhs.gov/api/?version=2.1&state=OH&organization_name=clinic&limit=1",
         "census": "https://geocoding.geo.census.gov/geocoder/geographies/onelineaddress?address=1600+Pennsylvania+Ave+NW+Washington+DC+20500&benchmark=Public_AR_Current&vintage=Current_Current&layers=Counties&format=json"}
out, http = {}, httpx.Client(timeout=60, follow_redirects=True, headers={"User-Agent": "SkipTraceEngine/1.0 (public property records lookup)"})


def shape(v):
    return {k: shape(x) for k, x in v.items()} if isinstance(v, dict) else [shape(v[0])] if isinstance(v, list) and v else type(v).__name__


def ask(key, url, read, **params):
    try:
        r = http.get(url, params=params or None)
        out[key] = {"http": r.status_code, **(read(r.json()) if r.status_code == 200 else {})}
    except Exception as e:
        out[key] = {"error": type(e).__name__}
    time.sleep(1)


for line in SOCRATA.splitlines():
    host, i = line.split()
    ask(line, f"https://{host}/api/views/{i}.json", lambda j: {"name": j.get("name"), "license": (j.get("license") or {}).get("name") or j.get("licenseId"), "updated": time.strftime("%Y-%m-%d", time.gmtime(j.get("rowsUpdatedAt") or 0)), "columns": [c["fieldName"] for c in j.get("columns", [])]})
for t in CARTO:
    ask("carto " + t, "https://phl.carto.com/api/v2/sql", lambda j: {"columns": list(j["fields"])}, q=f"select * from {t} limit 0")
for k, u in PLAIN.items():
    ask(k, u, lambda j: {"shape": shape(j)})
json.dump(out, open(sys.argv[1], "w"), indent=1)
print({k: v.get("http") or v.get("error") for k, v in out.items()})
