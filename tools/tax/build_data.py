"""Build the tax bill and back tax files the CRM's "Double check costs" button reads (data/tax/...).

Every source is a file the government itself offers for download, free and without a sign-in:
  - Indiana: Tax Bill files, Department of Local Government Finance (gateway.ifionline.org), once a year in the spring.
  - Montgomery County, OH: Treasurer's daily tax roll (go.mcohio.org).
  - Summit County, OH: Fiscal Office data downloads (fiscaloffice.summitoh.net), refreshed every few weeks.
  - Alabama: Department of Revenue list of land sold to the state for unpaid taxes (Jefferson and Montgomery).
  - Louisville, KY: County Clerk's legal notice of unpaid tax bills (jeffersoncountyclerk.org), once a year in the summer.

No names are kept: only the parcel number, the bill, the fees on it and what is owed. Louisville and the Indiana counties
marked "address" also keep the street address, because those places have no open map to look the parcel up on.

Usage: python tools/tax/build_data.py [in] [oh] [al] [ky]   (all when none is named)
Runs weekly in GitHub Actions (.github/workflows/tax-data.yml). needs pdftotext (poppler-utils) for Alabama and Louisville.
"""
import collections, csv, datetime, html, http.cookiejar, io, json, os, re, statistics, subprocess, sys, tempfile, urllib.parse, urllib.request, zipfile

OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..", "data", "tax")
UA = [("User-Agent", "qs-crm-tax-data/1.0")]
csv.field_size_limit(10 ** 7)


def opener():
    op = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(http.cookiejar.CookieJar()))
    op.addheaders = UA
    return op


def get(url, timeout=300):
    return opener().open(url, timeout=timeout).read()


def lines(blob, ext):
    """The one text file inside a zip, line by line."""
    z = zipfile.ZipFile(io.BytesIO(blob))
    name = next(n for n in z.namelist() if n.lower().endswith(ext))
    return io.TextIOWrapper(z.open(name), encoding="latin1", newline="")


def key(pid):
    return re.sub(r"[^A-Z0-9]", "", str(pid).upper())


def part(k):
    """Which small file a parcel is in. Same rule as partOf() in costs.js."""
    return k[-8:-6] if len(k) == 18 else k[-2:]


def money(x):
    return int(x) if x == int(x) else round(x, 2)


def save(path, data):
    path = os.path.join(OUT, path)
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "w") as f:
        json.dump(data, f, separators=(",", ":"), sort_keys=True)


def save_parts(folder, head, rows):
    parts = collections.defaultdict(dict)
    for k, v in rows.items():
        parts[part(k)][k] = v
    for p, d in parts.items():
        save("%s/%s.json" % (folder, p), dict(head, d=d))
    print(folder, len(rows), "homes in", len(parts), "files")


# ---------------------------------------------------------------- Indiana
GATE = "https://gateway.ifionline.org/public/download.aspx"
# code: (folder, which parcel number the CRM's county record carries)
INDIANA = {"82": ("in82", "state"), "49": ("in49", "local"), "02": ("in02", "state"), "20": ("in20", "address"),
           "15": ("in15", "address"), "22": ("in22", "address"), "29": ("in29", "address"), "32": ("in32", "address"), "41": ("in41", "address"), "55": ("in55", "address"),
           # St. Joseph is a year behind here and its own map has the bill, so only what was owed is kept
           "71": ("in71", "owed")}


def in_file(county, year):
    """The county's file for bills assessed in `year` and paid the year after, or None when it is not out yet."""
    op = opener()
    page = op.open(GATE, timeout=60).read().decode("utf8", "replace")
    form = {html.unescape(m[1]): html.unescape(m[2]) for m in re.finditer(r'<input type="hidden" name="([^"]+)"[^>]*?value="([^"]*)"', page)}
    q = "ctl00$ContentPlaceHolder1$"
    form.update({q + "DropDownList1": "3", q + "DropDownList2": str(year), q + "DropDownList3": county, q + "button2": "Download"})
    blob = op.open(GATE, urllib.parse.urlencode(form).encode(), timeout=600).read()
    return blob if blob[:2] == b"PK" else None


def digits(s, dec=0):
    s = s.strip()
    return int(s) / 10 ** dec if s.isdigit() else 0.0


def indiana():
    this = datetime.date.today().year
    for county, (folder, kind) in INDIANA.items():
        for year in (this - 1, this - 2):
            blob = in_file(county, year)
            if blob:
                break
        else:
            print(folder, "no file")
            continue
        rows, homes, seen = {}, [], collections.defaultdict(list)
        for l in lines(blob, ".txt"):
            l = l.rstrip("\r\n")
            if len(l) < 779 or l.startswith("TAXDATA") or l[50] == "P":
                continue
            # value under the 1% cap (a live-in owner) and under the 2% cap (homes someone rents out)
            own = digits(l[484:496]) + digits(l[496:508])
            rent = digits(l[508:520]) + digits(l[520:532])
            av, net, other = digits(l[664:676]), digits(l[736:750], 2), digits(l[750:764], 2)
            if own + rent <= 0 or av <= 0:
                continue
            back = digits(l[406:420], 2) + digits(l[420:434], 2)
            # [bill without other charges, other charges, 1 = has the live-in owner's discount, owed from earlier years when billed]
            row = [money(net), money(other), 1 if own else 0, money(back)]
            pid = key(l[25:50] if kind == "local" else l[0:25])
            if kind == "address":
                district = l[364:367]
                if not own and av >= 30000 and abs(rent - av) < 1:
                    seen[district].append(net / av)
                homes.append((district, pid, l[264:324].strip(), l[354:359], int(av), row))
            else:
                # Allen County's own map runs behind, so its rows carry the value billed on too
                rows[pid] = row + [int(av)] if county == "02" else row
        head = {"y": year + 1}
        if kind == "owed":
            owed = {k: r[3] for k, r in rows.items() if r[3] > 0}
            assert len(rows) > 50000, "The St. Joseph file could not be read"
            save(folder + "/back.json", dict(head, on=str(year + 1), d=owed))
            print(folder, len(owed), "of", len(rows), "owed")
            continue
        if kind != "address":
            save_parts(folder, head, rows)
            continue
        # What a rental pays in each tax district, as a share of value (the 2% cap plus the voters' school levy)
        rate = {d: round(statistics.median(v), 6) for d, v in seen.items() if len(v) >= 8}
        parts = collections.defaultdict(list)
        for d, pid, addr, zc, av, row in homes:
            m = re.match(r"(\d+)\s", addr)
            if m and d in rate:
                parts[m[1].zfill(2)[-2:]].append({"a": addr, "z": zc, "id": pid, "v": av, "r": rate[d], "b": row, "y": year + 1})
        for p, v in parts.items():
            save("%s/%s.json" % (folder, p), v)
        print(folder, sum(map(len, parts.values())), "homes in", len(parts), "files")


# ---------------------------------------------------------------- Ohio
def lived_in(cls, use):
    """Homes, and apartment buildings with 4 to 19, 20 to 39 and 40 or more rentals, which Ohio taxes as a business (codes 401 to 403)."""
    return cls == "R" or cls == "C" and use[:3] in ("401", "402", "403")


DAYTON = "https://go.mcohio.org/applications/treasurer/search/"


def roll(name):
    r = csv.reader(lines(get(DAYTON + "data/Taxroll/" + name), ".csv"))
    ix = {c.strip(): i for i, c in enumerate(next(r))}
    for a in r:
        if len(a) >= len(ix):
            yield lambda c, a=a: a[ix[c]].strip()


def dayton():
    page = get(DAYTON + "fdpopup.cfm?dtype=TR").decode("latin1")
    names = sorted(set(re.findall(r"TAXROLL_\d{8}\.zip", page)))
    newest = names[-1]
    owe, value = {}, {}
    for r in roll(newest):
        k, d = key(r("PARCELID")), float(r("NETDELQ") or 0)
        if lived_in(r("CLS"), r("LUC")):
            value[k] = int(float(r("ASMTTOTAL") or 0))
        if d >= 1:
            owe[k] = money(d)
    on = "%s-%s-%s" % (newest[8:12], newest[12:14], newest[14:16])
    save("oh57/back.json", {"on": on, "d": owe})
    print("oh57 back", len(owe))
    # The bills are loaded each January and cleared from the roll late in the year, so they come from the first file of March
    year = int(newest[8:12])
    spring = [n for n in names if n[8:12] == str(year) and n[12:14] == "03"] or [n for n in names if n[8:14] == "%d03" % (year - 1)]
    if not spring:
        return
    rows = {}
    for r in roll(spring[0]):
        if not lived_in(r("CLS"), r("LUC")):
            continue
        f = lambda c: float(r(c) or 0)
        # charges after the state's reductions and the 10% credit every home gets (an apartment building gets none); the live-in owner's credits are left out
        bill = f("HLF1ADJ") + f("HLF2ADJ") + f("HLF1RLBK") + f("HLF2RLBK")
        if bill <= 0:
            continue
        credit = -(f("HLF1HMRB") + f("HLF2HMRB") + f("HLF1HMSD") + f("HLF2HMSD"))
        k = key(r("PARCELID"))
        # [a landlord's bill, fees on it, what the live-in owner's credits took off, value it was billed on, value now]
        rows[k] = [money(round(bill, 2)), money(round(f("HLF1SPASMTS") + f("HLF2SPASMTS"), 2)), money(round(credit, 2)), int(f("ASMTTOTAL")), value.get(k, 0)]
    save_parts("oh57", {"y": int(spring[0][8:12]) - 1}, rows)


AKRON = "https://fiscaloffice.summitoh.net/sites/default/files/assets/forms/"


def akron_file(stem):
    page = get("https://fiscaloffice.summitoh.net/data-downloads").decode("utf8", "replace")
    m = re.search(r"assets/forms/(%s_\d+\.zip)" % stem, page)
    r = csv.reader(lines(get(AKRON + m[1]), ".csv"))
    ix = {c.strip(): i for i, c in enumerate(next(r))}
    for a in r:
        if len(a) >= len(ix) - 1:
            yield lambda c, a=a: a[ix[c]].strip()


def akron():
    owe, on = {}, ""
    for r in akron_file("SC717_CHARGE"):
        on, d = r("TAPE CREATE DATE"), float(r("NETDELQ") or 0)
        if d >= 1:
            owe[key(r("PARCEL"))] = money(d)
    on = datetime.datetime.strptime(on.title(), "%d-%b-%Y").date().isoformat()
    save("oh77/back.json", {"on": on, "d": owe})
    print("oh77 back", len(owe))
    fees, year = collections.defaultdict(float), 0
    charges = [(key(r("PARCEL")), int(r("TAXYR") or 0), sum(float(r(c) or 0) for c in ("1STHLFEE", "2NDHLFEE", "FEE1", "FEE2"))) for r in akron_file("SC714_SASMT") if not r("DEACTIVATE")]
    year = max(y for _, y, v in charges if v)
    for k, y, v in charges:
        if y == year:
            fees[k] += v
    value = collections.defaultdict(int)
    for r in akron_file("SC703_ASMT"):
        if lived_in(r("CLASS"), r("LUC")) and not r("DEACTIVATE"):
            value[key(r("PARCEL"))] += int(float(r("APRLAND") or 0) + float(r("APRBLDG") or 0))
    # The last time each home changed hands. A price of 0 is a move between names (family, trust, own company).
    last, paid = {}, {}
    for r in akron_file("SC706_SALES"):
        k = key(r("PARCEL"))
        if k in value and r("SALEDATE"):
            d = datetime.datetime.strptime(r("SALEDATE").title(), "%d-%b-%Y").date().isoformat()
            p = int(float(r("PRICE") or 0))
            last[k] = max(last.get(k, ("", 0)), (d, p))
            if p >= 1000:
                paid[k] = max(paid.get(k, ("", 0)), (d, p))
    # [fees on the coming bill, value now, last transfer, price paid then, the sale before it if that one was for no money, its price]
    save_parts("oh77", {"y": year}, {k: [money(round(fees.get(k, 0), 2)), v, *last.get(k, ()), *(paid.get(k, ()) if k in last and last[k][1] < 1000 else ())] for k, v in value.items() if v > 0})


# ---------------------------------------------------------------- Alabama
def alabama():
    out, on = {}, ""
    for code in ("01", "03"):
        blob = b""
        for ext in ("PDF", "pdf"):
            try:
                blob = get("https://www.revenue.alabama.gov/wp-content/uploads/property-tax-transcripts/WWW_TRANS_%s.%s" % (code, ext))
                break
            except urllib.error.HTTPError:
                pass
        with tempfile.TemporaryDirectory() as t:
            p = os.path.join(t, "a.pdf")
            open(p, "wb").write(blob)
            text = subprocess.run(["pdftotext", "-layout", p, "-"], check=True, capture_output=True).stdout.decode("utf8", "replace")
        m = re.search(r"DATE :\s+(\d\d)/(\d\d)/(\d{4})", text)
        on, cur, n = "%s-%s-%s" % (m[3], m[1], m[2]), None, 0
        for l in text.split("\n"):
            m = re.match(r"^\S.*?\s%s\s+(\d\d)\s+\d{8}\s+\d\s+\S+\s+%s(\d{16})\d{4}\b" % (code, code), l)
            if m:
                y = int(m[1])
                cur = out.setdefault(m[2], [0, 0])
                cur[0] = max(cur[0], y + (1900 if y > 60 else 2000))
                n += 1
                wait = True
                continue
            m = re.match(r"^\s+([\d,.]+)(\s|$)", l)
            if m and cur and wait:
                cur[1] = money(round(cur[1] + float(m[1].replace(",", "")), 2))
                wait = False
        print("al", code, n)
        assert n > 50, "The Alabama list could not be read"
    # parcel: [year of the last tax sale to the state, amount bid at the sales]
    save("al/back.json", {"on": on, "d": out})


# ---------------------------------------------------------------- Kentucky
CLERK = "https://www.jeffersoncountyclerk.org"


def louisville():
    """Unpaid bills the clerk advertises before the yearly sale. A few kinds of bill are held back from it, so a home that is not listed is not proven clear."""
    local = os.environ.get("KY_LIST")  # a saved copy of the same PDF
    if local:
        blob = open(local, "rb").read()
    else:
        page = get(CLERK + "/Legal-Records/Jefferson-County-Delinquent-Property-Listing", 60).decode("utf8", "replace")
        link = re.search(r'href="([^"]*eligible-bills-real-estate[^"]*\.pdf)"', page)
        assert link, "The Louisville list is not on the clerk's page"
        blob = get(urllib.parse.urljoin(CLERK, html.unescape(link[1])))
    with tempfile.NamedTemporaryFile(suffix=".pdf") as f:
        f.write(blob)
        f.flush()
        text = subprocess.run(["pdftotext", "-layout", f.name, "-"], capture_output=True, text=True, check=True).stdout
    homes, years = collections.defaultdict(float), collections.Counter()
    for l in text.splitlines():
        m = re.match(r"\s*([0-9A-Z]{14})\s+(\d{10,15})\s+(.*?)\s+(20\d\d)\s+\$([\d,]+\.\d\d)\s*$", l)
        if not m:
            continue
        a = re.search(r"\s{2,}(\d+ \S.*)$", m[3])
        if a:
            homes[re.sub(r"\s+", " ", a[1])] += float(m[5].replace(",", ""))
            years[m[4]] += 1
    print("ky", len(homes), dict(years))
    assert len(homes) > 1000, "The Louisville list could not be read"
    # [street address, unpaid]
    save("ky/back.json", {"y": int(years.most_common(1)[0][0]), "d": [[a, money(v)] for a, v in sorted(homes.items())]})


if __name__ == "__main__":
    want = sys.argv[1:] or ["in", "oh", "al", "ky"]
    jobs = [f for k, f in (("in", indiana), ("oh", dayton), ("oh", akron), ("al", alabama), ("ky", louisville)) if k in want]
    failed = 0
    for job in jobs:
        try:
            job()
        except Exception as e:  # one county being down must not hold back the others
            failed += 1
            print(job.__name__, "failed:", repr(e))
    sys.exit(1 if failed == len(jobs) else 0)
