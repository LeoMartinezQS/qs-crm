"""What the Texas email homes are worth, from the county appraisal districts' own free files (Tarrant and Dallas).

Runs in the Composio workbench after collect.py: `exec(open('/mnt/files/tx/value.py').read())`, then read /mnt/files/tx/value_status.json.
Texas sale prices are not public, so this uses what the county says similar homes in the same appraisal neighborhood are worth:
the middle value per square foot of 8 or more homes in good or better condition, close in size and age, times this home's size.
Against 817 homes for sale on Dec 25 2026 the asking price was 1.06 times this value in the middle, so it is a fair first screen,
but it runs high in some neighborhoods (76119 is one): a home counts as checked only after its listing and nearby sales are read.
Writes /mnt/files/tx/value.json: [{zpid, address, zip, sqft, year, condition, county_value, value, similar, deed}]. No owner names.
The county files (280 MB) are kept in /home/user/cad and downloaded again when they are missing or over 30 days old (they change about once a year). If a county
refuses the download, the copy already there is used and the refusal is named under "problems".
"""
import csv
import io
import json
import os
import re
import shutil
import sqlite3
import threading
import time
import traceback
import urllib.parse
import urllib.request
import zipfile

TX, CAD = "/mnt/files/tx/", "/home/user/cad/"
DB = CAD + "homes.db"
FILES = {"tad.zip": "https://www.tad.org/content/data-download/PropertyData(Delimited)_R.ZIP",
         "tad_more.zip": "https://www.tad.org/content/data-download/PropertyDataSupplemental_R.ZIP",
         "dcad.zip": "https://www.dallascad.org/ViewPDFs.aspx?type=3&id=" + urllib.parse.quote(
             r"\\DCAD.ORG\WEB\WEBDATA\WEBFORMS\DATA PRODUCTS\DCAD%s_CURRENT.ZIP" % globals().get("DCAD_YEAR", 2026))}
PROBLEMS = []
GOOD = {"GOOD", "VERY GOOD", "EXCELLENT"}
SUFFIX = set("ST STREET RD ROAD DR DRIVE LN LANE CT COURT AVE AVENUE AV BLVD BOULEVARD PL PLACE TRL TRAIL TR CIR CIRCLE CR WAY PKWY PARKWAY TER TERRACE "
             "PATH RUN COVE CV LOOP PT POINT UNIT APT PASS BND BEND XING PIKE HWY SQ".split())
SIDE = {"NORTH": "N", "SOUTH": "S", "EAST": "E", "WEST": "W", "SAINT": "ST"}


def note(**f):
    json.dump(f, open(TX + "value_status.json", "w"))


def num(x):
    try:
        return float(x)
    except ValueError:
        return 0.0


def table(name, part, cols, sep):
    """The wanted columns of one file inside a county zip, row by row."""
    if not os.path.exists(CAD + name):
        return
    z = zipfile.ZipFile(CAD + name)
    inner = next(i for i in z.namelist() if i.upper().startswith(part.upper()))
    r = csv.reader(io.TextIOWrapper(z.open(inner), encoding="latin1", newline=""), delimiter=sep, quoting=csv.QUOTE_NONE if sep == "|" else csv.QUOTE_MINIMAL)
    head = [h.strip() for h in next(r)]
    at = [head.index(c) for c in cols]
    for x in r:
        if len(x) > max(at):
            yield [x[i].strip() for i in at]


def load():
    os.makedirs(CAD, exist_ok=True)
    for name, url in FILES.items():
        note(done=False, step="downloading " + name)
        if os.path.exists(CAD + name) and time.time() - os.path.getmtime(CAD + name) < 30 * 86400:
            continue
        try:
            with urllib.request.urlopen(url, timeout=180) as r, open(CAD + "part", "wb") as f:
                shutil.copyfileobj(r, f, 1 << 20)
            os.replace(CAD + "part", CAD + name)
        except OSError as e:  # the county refused or is down: an older copy still serves, and without one that county is skipped
            PROBLEMS.append(f"{name}: {e}")
    tmp = DB + ".new"
    if os.path.exists(tmp):
        os.remove(tmp)
    db = sqlite3.connect(tmp)
    db.executescript("create table h(county,addr,zip,deed,value real,year int,sf real,cond,hood);create table a(id primary key,x,y,z,w);create table b(id primary key,x,y,z);")
    note(done=False, step="reading Tarrant")
    db.executemany("insert or ignore into a(id,x,y) values(?,?,?)", ((v[0].lstrip("0"), v[1].upper(), v[2]) for v in
                   table("tad_more.zip", "PropertyDataSupplemental_R", ("AccountNumber", "Condition", "NBHD"), "|")))
    db.execute("create temp table t(id,addr,deed,value real,year int,sf real)")
    db.executemany("insert into t values(?,?,?,?,?,?)", ((v[0].lstrip("0"), v[1].upper(), v[2][:10], num(v[3]), int(num(v[4])), num(v[5])) for v in
                   table("tad.zip", "PropertyData", ("Account_Num", "Situs_Address", "Deed_Date", "Total_Value", "Year_Built", "Living_Area"), "|") if num(v[5]) > 400))
    db.execute("insert into h select 'Tarrant',addr,'',deed,value,year,sf,a.x,a.y from t join a on a.id=t.id")
    db.execute("delete from a")
    note(done=False, step="reading Dallas")
    db.executemany("insert or ignore into a values(?,?,?,?,?)", ((v[0], num(v[1]), int(num(v[2])), v[3].upper(), "") for v in
                   table("dcad.zip", "RES_DETAIL", ("ACCOUNT_NUM", "TOT_LIVING_AREA_SF", "YR_BUILT", "CDU_RATING_DESC"), ",") if num(v[1]) > 400))
    db.executemany("insert or ignore into b(id,x) values(?,?)", ((v[0], num(v[1])) for v in
                   table("dcad.zip", "ACCOUNT_APPRL_YEAR", ("ACCOUNT_NUM", "TOT_VAL", "DIVISION_CD"), ",") if v[2] == "RES"))
    db.execute("create temp table i(id,addr,zip,deed,hood)")
    db.executemany("insert into i values(?,?,?,?,?)", ((v[0], (v[1] + " " + v[2]).upper(), v[3][:5], v[4], v[5]) for v in
                   table("dcad.zip", "ACCOUNT_INFO", ("ACCOUNT_NUM", "STREET_NUM", "FULL_STREET_NAME", "PROPERTY_ZIPCODE", "DEED_TXFR_DATE", "NBHD_CD", "DIVISION_CD"), ",") if v[6] == "RES"))
    db.execute("insert into h select 'Dallas',addr,zip,deed,b.x,a.y,a.x,a.z,hood from i join a on a.id=i.id join b on b.id=i.id")
    db.executescript("drop table a;drop table b;create index h1 on h(addr);create index h2 on h(county,hood);")
    db.commit()
    db.close()
    os.replace(tmp, DB)


def core(address):
    """House number and street name without the ending: '12 N Lea Crest Drive' and '12 N LEACREST DR' are the same."""
    t = [SIDE.get(w, w) for w in re.sub(r"[^A-Z0-9 ]", "", address.upper()).split()]
    return (t[0], "".join([w for w in t[1:] if w not in SUFFIX] or t[1:])) if t else ("", "")


def middle(v):
    v = sorted(v)
    n = len(v)
    return v[n // 2] if n % 2 else (v[n // 2 - 1] + v[n // 2]) / 2


def values():
    if not os.path.exists(DB) or time.time() - os.path.getmtime(DB) > 30 * 86400:
        load()
    db, out, hoods = sqlite3.connect(DB), [], {}
    rows = json.load(open(TX + "out.json"))["rows"]
    for r in rows:
        if r["county"] not in ("Tarrant", "Dallas"):
            continue
        no, street = core(r["address"])
        found = [x for x in db.execute("select addr,zip,deed,value,year,sf,cond,hood from h where county=? and addr>=? and addr<?", (r["county"], no + " ", no + "!"))
                 if core(x[0])[1] == street and (not x[1] or x[1] == r["zip"])]
        size = r["sqft"] or 0
        found.sort(key=lambda x: abs(x[5] - size) if size else 0)
        if not found or (len(found) > 1 and (not size or abs(found[0][5] - size) > .2 * size)):
            continue
        _, _, deed, value, year, sf, cond, hood = found[0]
        key = r["county"], hood
        if key not in hoods:
            hoods[key] = db.execute("select sf,year,value,cond from h where county=? and hood=? and value>20000", key).fetchall()
        for wide, years in ((.15, 12), (.25, 20), (.4, 40)):
            like = [x[2] / x[0] for x in hoods[key] if abs(x[0] / sf - 1) <= wide and abs(x[1] - year) <= years and x[3] in GOOD]
            if len(like) >= 8:
                out.append({"zpid": r["zpid"], "address": r["address"], "zip": r["zip"], "sqft": round(sf), "year": year, "condition": (cond or "").title(),
                            "county_value": round(value), "value": round(middle(like) * sf), "similar": len(like), "deed": deed})
                break
    fresh, ids = {x["zpid"] for x in out}, {r["zpid"] for r in rows}
    if os.path.exists(TX + "value.json"):  # a home whose county file is missing today keeps the value it had
        out += [x for x in json.load(open(TX + "value.json")) if "similar" in x and x["zpid"] in ids - fresh]
    json.dump(out, open(TX + "value.json", "w"))
    note(done=True, homes=len(rows), valued=len(out), new_values=len(fresh), problems=PROBLEMS)


def background_value():
    try:
        values()
    except Exception:
        note(done=True, error=traceback.format_exc()[-1500:])


note(done=False, step="started")
threading.Thread(target=background_value, daemon=True).start()
output = "started, read /mnt/files/tx/value_status.json until done is true"
