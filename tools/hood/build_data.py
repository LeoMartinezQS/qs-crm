"""Build the free neighborhood data files the CRM reads (data/hood/...).

All sources are free and public. Nothing here costs money.
  - Census Bureau, Population Estimates (PEP): city and county population, latest vintage.
  - Census Bureau, American Community Survey 5-year (ACS): census tract income, home value,
    rent, vacancy, owner occupancy, poverty, unemployment, year built; population of
    census designated places (unincorporated towns) that PEP does not estimate.
  - Zillow Research (free public data): ZIP home value index (ZHVI) and rent index (ZORI).
  - Realtor.com Research (free public data): ZIP days on market, price cuts, inventory.

Runs in GitHub Actions (monthly, see .github/workflows/hood-data.yml). No keys needed.
"""
import csv, io, json, os, sys, time, datetime, urllib.request, urllib.error, urllib.parse

OUT = os.path.join(os.path.dirname(__file__), "..", "..", "data", "hood")
UA = {"User-Agent": "qs-crm-hood-data/1.0"}
TODAY = datetime.date.today()

STATES = {"01":"AL","02":"AK","04":"AZ","05":"AR","06":"CA","08":"CO","09":"CT","10":"DE","11":"DC","12":"FL","13":"GA","15":"HI","16":"ID","17":"IL","18":"IN","19":"IA","20":"KS","21":"KY","22":"LA","23":"ME","24":"MD","25":"MA","26":"MI","27":"MN","28":"MS","29":"MO","30":"MT","31":"NE","32":"NV","33":"NH","34":"NJ","35":"NM","36":"NY","37":"NC","38":"ND","39":"OH","40":"OK","41":"OR","42":"PA","44":"RI","45":"SC","46":"SD","47":"TN","48":"TX","49":"UT","50":"VT","51":"VA","53":"WA","54":"WV","55":"WI","56":"WY","72":"PR"}


def get(url, tries=4, timeout=180):
    last = None
    for i in range(tries):
        try:
            req = urllib.request.Request(url, headers=UA)
            with urllib.request.urlopen(req, timeout=timeout) as r:
                return r.read()
        except urllib.error.HTTPError as e:
            if e.code in (400, 404):
                raise
            last = e
        except Exception as e:  # network hiccup
            last = e
        time.sleep(3 * (i + 1))
    raise last


def num(v):
    try:
        x = float(v)
    except (TypeError, ValueError):
        return None
    # Census uses big negative codes (-666666666 etc.) for "no estimate"
    return None if x < -1000 else x


def pct(a, b):
    a, b = num(a), num(b)
    if a is None or not b:
        return None
    return round(100.0 * a / b, 1)


def write(rel, obj):
    path = os.path.join(OUT, rel)
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "w") as f:
        json.dump(obj, f, separators=(",", ":"))


# ---------- ACS 5-year from the keyless table-based Summary File ----------
# api.census.gov now needs a key, so we read the public bulk files instead:
# https://www2.census.gov/programs-surveys/acs/summary_file/<year>/table-based-SF/data/5YRData/
SF = "https://www2.census.gov/programs-surveys/acs/summary_file/{y}/table-based-SF/data/5YRData/acsdt5y{y}-{t}.dat"
TABLES = {  # table: columns we keep
    "b01003": ["B01003_E001"], "b19013": ["B19013_E001"], "b25077": ["B25077_E001"],
    "b25064": ["B25064_E001"], "b25002": ["B25002_E001", "B25002_E003"],
    "b25003": ["B25003_E001", "B25003_E002"], "b17001": ["B17001_E001", "B17001_E002"],
    "b23025": ["B23025_E003", "B23025_E005"], "b25035": ["B25035_E001"],
}
KEEP = ("0100000US", "0400000US", "1400000US", "1600000US")


def acs_year():
    for y in range(TODAY.year, TODAY.year - 4, -1):
        try:
            req = urllib.request.Request(SF.format(y=y, t="b25035"), headers=UA, method="HEAD")
            urllib.request.urlopen(req, timeout=60)
            return y
        except Exception as e:
            print("acs", y, "no:", repr(e)[:200], flush=True)
    raise SystemExit("No ACS 5-year summary file found")


def acs_tables(y):
    vals = {}
    for t, cols in TABLES.items():
        url = SF.format(y=y, t=t)
        req = urllib.request.Request(url, headers=UA)
        with urllib.request.urlopen(req, timeout=900) as r:
            lines = io.TextIOWrapper(r, encoding="utf-8", errors="replace")
            head = next(lines).rstrip("\n").split("|")
            idx = [head.index(c) for c in cols]
            n = 0
            for line in lines:
                if not line.startswith(KEEP):
                    continue
                parts = line.rstrip("\n").split("|")
                d = vals.setdefault(parts[0], {})
                for c, i in zip(cols, idx):
                    d[c] = parts[i]
                n += 1
        print("acs table", t, n, "rows", flush=True)
    return vals


def acs_row(d):
    g = lambda c: d.get(c)
    return [
        num(g("B01003_E001")), num(g("B19013_E001")), num(g("B25077_E001")), num(g("B25064_E001")),
        pct(g("B25002_E003"), num(g("B25002_E001"))), pct(g("B25003_E002"), num(g("B25003_E001"))),
        pct(g("B17001_E002"), num(g("B17001_E001"))), pct(g("B23025_E005"), num(g("B23025_E003"))),
        num(g("B25035_E001")),
    ]


def build_acs(year):
    vals = acs_tables(year)
    us = acs_row(vals.get("0100000US", {}))
    states, tracts, places = {}, {}, {}
    for gid, d in vals.items():
        if gid.startswith("0400000US"):
            st = gid[9:11]
            states[st] = [STATES.get(st, st)] + acs_row(d)
        elif gid.startswith("1400000US"):
            g = gid[9:]
            tracts.setdefault(g[:2], {})[g] = acs_row(d)
        elif gid.startswith("1600000US"):
            g = gid[9:]
            places[g] = [None, num(d.get("B01003_E001"))]
    for st, d in tracts.items():
        write(f"tract/{st}.json", d)
    print("tract states", len(tracts), "places", len(places), flush=True)
    return us, states, places


# ---------- PEP: city and county population ----------
def build_pep():
    for y in range(TODAY.year, TODAY.year - 4, -1):
        url = f"https://www2.census.gov/programs-surveys/popest/datasets/2020-{y}/cities/totals/sub-est{y}.csv"
        try:
            raw = get(url)
        except Exception:
            continue
        text = raw.decode("latin-1")
        rows = list(csv.DictReader(io.StringIO(text)))
        places, counties = {}, {}
        for r in rows:
            lev = r["SUMLEV"]
            pop = num(r.get(f"POPESTIMATE{y}"))
            base = num(r.get("POPESTIMATE2020")) or num(r.get("ESTIMATESBASE2020"))
            if lev in ("162", "170", "172") and r["PLACE"] != "00000":
                gid = r["STATE"].zfill(2) + r["PLACE"].zfill(5)
                # keep the whole-city row (162/170); 172 is the consolidated-city balance
                if gid not in places or lev in ("162", "170"):
                    places[gid] = [r["NAME"], pop, base]
            elif lev == "050":
                counties[r["STATE"].zfill(2) + r["COUNTY"].zfill(3)] = [r["NAME"], pop, base]
        print("pep", y, len(places), "places", len(counties), "counties", flush=True)
        return y, places, counties
    raise SystemExit("No PEP city file found")


# ---------- Zillow ZHVI / ZORI and Realtor.com ZIP metrics ----------
def zillow(url):
    text = get(url, timeout=600).decode("utf-8")
    rd = csv.reader(io.StringIO(text))
    head = next(rd)
    dates = [i for i, h in enumerate(head) if len(h) == 10 and h[4] == "-"]
    last = dates[-1]
    out = {}
    for r in rd:
        z = r[head.index("RegionName")].zfill(5)
        def at(i):
            try:
                return float(r[i])
            except (ValueError, IndexError):
                return None
        v = at(last)
        if v is None:
            continue
        y1 = at(last - 12) if last - 12 >= dates[0] else None
        y3 = at(last - 36) if last - 36 >= dates[0] else None
        out[z] = [round(v), round(100 * (v / y1 - 1), 1) if y1 else None, round(100 * (v / y3 - 1), 1) if y3 else None]
    return head[last], out


def realtor():
    text = get("https://econdata.s3-us-west-2.amazonaws.com/Reports/Core/RDC_Inventory_Core_Metrics_Zip.csv", timeout=600).decode("utf-8")
    out, month = {}, None
    for r in csv.DictReader(io.StringIO(text)):
        if not r.get("postal_code"):
            continue
        month = r["month_date_yyyymm"]
        f = lambda k: num(r.get(k)) if r.get(k) not in ("", None) else None
        out[r["postal_code"].zfill(5)] = [
            f("median_days_on_market"), f("median_days_on_market_yy"),
            f("price_reduced_share"), f("active_listing_count"), f("active_listing_count_yy"),
            f("median_listing_price"), f("pending_ratio"), r.get("quality_flag") == "1",
        ]
    return month, out


def main():
    os.makedirs(OUT, exist_ok=True)
    meta = {"built": TODAY.isoformat(), "sources": {}}

    y = acs_year()
    acs_us, acs_states, acs_places = build_acs(y)
    meta["sources"]["acs"] = {"label": f"Census ACS 5-year {y-4}-{y}", "year": y,
                              "fields": ["pop", "inc", "val", "rent", "vacPct", "ownPct", "povPct", "unempPct", "yearBuilt"]}
    meta["us"] = acs_us
    meta["states"] = acs_states

    pep_y, pep_places, pep_counties = build_pep()
    meta["sources"]["pep"] = {"label": f"Census Population Estimates, July 1, {pep_y} (Vintage {pep_y})", "year": pep_y}

    by_state = {}
    for gid, (name, pop) in acs_places.items():
        by_state.setdefault(gid[:2], {})[gid] = [name, pop, None, "acs"]  # name comes from the geocoder
    for gid, (name, pop, base) in pep_places.items():
        by_state.setdefault(gid[:2], {})[gid] = [name, pop, base, "pep"]
    for st, d in by_state.items():
        write(f"place/{st}.json", d)
    write("county.json", {k: v for k, v in pep_counties.items()})

    zips = {}
    try:
        m, zh = zillow("https://files.zillowstatic.com/research/public_csvs/zhvi/Zip_zhvi_uc_sfrcondo_tier_0.33_0.67_sm_sa_month.csv")
        meta["sources"]["zhvi"] = {"label": "Zillow Home Value Index (ZHVI), ZIP", "month": m}
        for z, v in zh.items():
            zips.setdefault(z, {})["zhvi"] = v
    except Exception as e:
        print("zhvi failed", e, file=sys.stderr)
    try:
        m, zr = zillow("https://files.zillowstatic.com/research/public_csvs/zori/Zip_zori_uc_sfrcondomfr_sm_month.csv")
        meta["sources"]["zori"] = {"label": "Zillow Observed Rent Index (ZORI), ZIP", "month": m}
        for z, v in zr.items():
            zips.setdefault(z, {})["zori"] = v
    except Exception as e:
        print("zori failed", e, file=sys.stderr)
    try:
        m, rd = realtor()
        meta["sources"]["rdc"] = {"label": "Realtor.com Research, ZIP inventory metrics", "month": m}
        for z, v in rd.items():
            zips.setdefault(z, {})["rdc"] = v
    except Exception as e:
        print("realtor failed", e, file=sys.stderr)
    shards = {}
    for z, v in zips.items():
        shards.setdefault(z[:3], {})[z] = v
    for k, d in shards.items():
        write(f"zip/{k}.json", d)
    print("zip shards", len(shards), "zips", len(zips))

    write("meta.json", meta)


if __name__ == "__main__":
    main()
