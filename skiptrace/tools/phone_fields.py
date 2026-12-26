"""Two questions about free official data, answered in plain counts: which county parcel lists carry a phone column of their own, and how many people the
FCC's public licence files give with a phone. Column names and counts only: no name, address or number is printed.

    python tools/phone_fields.py parcels
    python tools/phone_fields.py fcc"""
import io
import json
import re
import sys
import zipfile
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

HERE = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(HERE))
from skiptrace.net import Client, SourceError                        # noqa: E402

PHONE = re.compile(r"phone|telephon|(^|_|\b)tel(_?n(o|um|br))?(_|\b|$)|(cell|mobile)_?(ph|no|num)?(_|\b|$)|e_?mail", re.I)
NOT = re.compile(r"cell_?(tower|id|size|count|type|site)|telecom|email?_?(date|flag)|phone_?(line|service|company|type)", re.I)


def parcels():
    c, layers = Client(gap=0.2, timeout=25), [x for x in json.loads((HERE / "data/layers.json").read_text()) if x.get("type", "arcgis") == "arcgis"]

    def one(x):
        try:
            j = c.json(x["url"], {"f": "json"}, tries=1)
        except SourceError as e:
            return x, None, str(e)[:60]
        return x, [f["name"] for f in j.get("fields") or [] if PHONE.search(f["name"] + " " + (f.get("alias") or "")) and not NOT.search(f["name"])], ""
    n = Counter()
    with ThreadPoolExecutor(24) as pool:
        for x, cols, err in pool.map(one, layers):
            n["read" if cols is not None else "no answer"] += 1
            if cols:
                filled = {}
                for f in cols[:4]:
                    try:
                        filled[f] = c.json(x["url"] + "/query", {"where": f"{f} IS NOT NULL AND {f} <> ''", "returnCountOnly": "true", "f": "json"}, tries=1).get("count")
                    except SourceError as e:
                        filled[f] = str(e)[:40]
                n["with a phone or email column"] += 1
                print(x["state"], x.get("fips", ""), x["key"], x["name"][:60], filled, flush=True)
    print(dict(n))


def fcc():
    c = Client(gap=0.2, timeout=900)
    for f in ("l_gmrs", "l_ship", "l_amat", "l_aircr", "l_coast"):
        try:
            r = c.request("GET", f"https://data.fcc.gov/download/pub/uls/complete/{f}.zip")
            z = zipfile.ZipFile(io.BytesIO(r.content))
        except (SourceError, zipfile.BadZipFile) as e:
            print(f, "not read:", e)
            continue
        live = set()
        with z.open("HD.dat") as h:                                    # the licence itself: field 6 is its status, A = active
            for line in io.TextIOWrapper(h, "latin-1"):
                p = line.split("|")
                if len(p) > 5 and p[5] == "A":
                    live.add(p[1])
        n, st = Counter(), Counter()
        with z.open("EN.dat") as h:
            for line in io.TextIOWrapper(h, "latin-1"):
                p = line.rstrip("\r\n").split("|")
                if len(p) < 20 or p[0] != "EN":
                    continue
                n["rows"] += 1
                if p[1] not in live:
                    continue
                n["active"] += 1
                person, phone, mail, street = bool(p[10].strip()), len(re.sub(r"\D", "", p[12])) >= 10, "@" in p[14], bool(re.match(r"\d", p[15].strip()))
                n["a person"] += person
                n["a phone"] += phone
                n["an email"] += mail
                if person and phone and street:
                    n["a person with a phone and a street address"] += 1
                    st[p[17]] += 1
        print(f, f"{len(r.content) / 1e6:.0f} MB", r.headers.get("last-modified", ""), dict(n), st.most_common(12), flush=True)


if __name__ == "__main__":
    {"parcels": parcels, "fcc": fcc}[sys.argv[1]]()
