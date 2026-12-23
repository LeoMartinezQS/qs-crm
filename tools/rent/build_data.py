#!/usr/bin/env python3
"""Builds rent-rates.js: one rent level per ZIP, for a 3-bed home, from free public data.

Each level is the middle ground (geometric mean) of up to three figures:
  - Census ACS 5-year: what renters in the ZIP pay their landlord (median contract rent, B25058)
  - Census ACS 5-year: rent of 3-bed homes (B25031), with the utilities part taken out (B25058 / B25064)
  - Zillow rent index (ZORI) for the ZIP, already in data/hood/zip
ADJ and the numbers in FIT were fitted on tests/rents.json: rents that sellers stated for their own homes.
Run tools/rent/fit.py after changing that file. Runs monthly with the neighborhood data."""
import datetime, glob, json, math, os, re, sys, urllib.request

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..")
SF = "https://www2.census.gov/programs-surveys/acs/summary_file/{y}/table-based-SF/data/5YRData/acsdt5y{y}-{t}.dat"
UA = {"User-Agent": "Mozilla/5.0 (public data build)"}
COLS = {"b25058": "B25058_E001", "b25064": "B25064_E001", "b25031": "B25031_E005"}  # E005 = 3 bedrooms


def acs_year():
    now = datetime.date.today().year
    for y in range(now, now - 4, -1):
        try:
            urllib.request.urlopen(urllib.request.Request(SF.format(y=y, t="b25058"), headers=UA, method="HEAD"), timeout=60)
            return y
        except Exception as e:
            print("acs", y, "no:", repr(e)[:120], flush=True)
    sys.exit("No ACS 5-year summary file found")


def acs(y):
    out = {}
    for t, col in COLS.items():
        with urllib.request.urlopen(urllib.request.Request(SF.format(y=y, t=t), headers=UA), timeout=900) as r:
            i = None
            for line in r:
                p = line.decode("utf-8", "replace").rstrip("\n").split("|")
                if i is None:
                    i = p.index(col)
                elif p[0].startswith("860Z200US"):
                    try:
                        v = float(p[i])
                    except ValueError:
                        continue
                    if v > 0:
                        out.setdefault(p[0][9:], {})[t] = v
    return out


def zori():
    out = {}
    for f in glob.glob(os.path.join(ROOT, "data/hood/zip/*.json")):
        for z, d in json.load(open(f)).items():
            if d.get("zori"):
                out[z] = d["zori"][0]
    return out


def level(a, z):
    """(level, which sources) before the adjustment."""
    con, allr, three = a.get("b25058"), a.get("b25064"), a.get("b25031")
    x, s = [], ""
    if con:
        x.append(con); s += "c"
    if con and allr and three:
        x.append(three * con / allr); s += "g"
    if z:
        x.append(z); s += "z"
    return (math.exp(sum(map(math.log, x)) / len(x)), s) if x else (None, "")


def levels():
    y = acs_year()
    a, z = acs(y), zori()
    return y, {k: level(a.get(k, {}), z.get(k)) for k in sorted(set(a) | set(z))}


def main():
    fit = json.load(open(os.path.join(ROOT, "tools/rent/fit.json")))
    y, lv = levels()
    lv = {k: round(v * fit["adj"][s]) for k, (v, s) in lv.items() if v}
    if len(lv) < 20000:
        sys.exit(f"only {len(lv)} ZIPs, keeping the old file")
    parts = {}
    for k, v in lv.items():
        parts.setdefault(k[:3], []).append(k[3:] + str(v))
    month = json.load(open(os.path.join(ROOT, "data/hood/meta.json")))["sources"]["zori"]["month"][:7]
    data = {"built": datetime.date.today().isoformat(), "acs": y, "zori": month, "fit": {k: fit[k] for k in ("beds", "slope", "safe", "base", "n", "states")},
            "zip": {k: " ".join(v) for k, v in sorted(parts.items())}}
    with open(os.path.join(ROOT, "rent-rates.js"), "w") as f:
        f.write("/* Rent level per ZIP (3-bed, a month). Built by tools/rent/build_data.py, do not edit by hand. */\n"
                "(function(r){r.RENT_RATES=" + re.sub(r'(\d)","', r'\1",\n"', json.dumps(data, separators=(",", ":"))).replace('"zip":{', '"zip":{\n') +
                ";if(typeof module!=='undefined'&&module.exports)module.exports=r.RENT_RATES})(typeof window!=='undefined'?window:globalThis);\n")
    print(len(lv), "ZIPs, ACS", y, "ZORI", month)


if __name__ == "__main__":
    main()
