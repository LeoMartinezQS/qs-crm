"""Reading and writing CSV and Excel."""
from __future__ import annotations

import codecs
import csv
import io
import re
import zipfile
from itertools import chain, islice

from openpyxl import Workbook, load_workbook
from openpyxl.styles import Font

MAX_ROWS = 50000
TITLE = 15                    # a heading stands in one of the first lines
COLS = {  # what -> headings that mean it, best first
    "address": ["propertyaddress", "siteaddress", "situsaddress", "streetaddress", "address", "address1", "propertystreet", "street", "fulladdress", "location"],
    "city": ["propertycity", "sitecity", "situscity", "city"], "state": ["propertystate", "sitestate", "situsstate", "state", "st"], "zip": ["propertyzip", "propertyzipcode", "sitezip", "situszip", "zip", "zipcode", "postalcode"],
    "county": ["propertycounty", "county", "countyname"], "apn": ["apn", "parcelid", "parcelnumber", "parcel", "parcelno", "pin", "taxid"], "lead_id": ["leadid", "crmid", "id"], "owner": ["ownername", "owner", "owner1", "fullname", "name"],
    "first": ["firstname", "ownerfirstname", "owner1firstname", "first"], "middle": ["middlename", "middle"], "last": ["lastname", "ownerlastname", "owner1lastname", "last"], "company": ["company", "companyname", "business", "llc", "entity"],
    "phone": ["phone", "phonenumber", "phone1", "mobile", "cell", "telephone"], "email": ["email", "emailaddress", "email1"], "date": ["date", "asof", "lastseen", "updated"]}


# A list of people from an office: voters, dog licenses, rental homes, an appraiser's file. Every office has its own headings, so they are read by the words in them.
WHO = "owner|licensee|applicant|registrant|customer|taxpayer|landlord|holder|person|voter|resident"
ROLES = (("mail", "mail|postal|pstl|billing"), ("owner", WHO.replace("|voter|resident", "")), ("site", "rental|prop|prprty|site|situs|premise|parcel|physical|location|building"), ("home", "res|home|voter"))      # whose address it is
ROLE = rf"(?P<role>(?:{WHO}|mailing|mail|postal|pstl|billing|rental|property|prprty|prop|site|situs|premises?|parcel|physical|location|building|residential|residence|res|home|dog|pet|animal|kennel|primary|principal|current|legal|full|licen[sc]e|street|address|addr|s)*)"
PLACES = {k: re.compile(ROLE + f"(?:{v})") for k, v in {
    "house": "(?:house|street|st|address|addr)(?:number|num|no|nbr)", "road": "(?:street|st|road)name", "kind": "(?:street|st|road)(?:type|suffix|suf|sfx)", "before": "(?:pre|st|street|road)(?:direction|dir)", "after": "(?:post|suf)(?:direction|dir)",
    "unit": "(?:unit|apt|apartment|suite|ste)(?:id|number|num|no|nbr)?", "place": "city(?:state|st)(?:zip(?:code)?)?", "city": "city(?:name)?|town|municipality", "state": "state|st", "zip": "zip(?:code)?5?|postalcode", "address": "(?:address|addr)(?:line)?|street|location|situs"}.items()}
PEOPLE = {k: re.compile(ROLE + f"(?:{v})") for k, v in {
    "last": "(?:name)?last(?:name)?|surname|lname", "first": "(?:name)?first(?:name)?|givenname|fname", "middle": "(?:name)?middle(?:name|initial)?|mname|mi", "suffix": "(?:name)?suffix(?:name)?", "owner": f"(?:nameof)?(?:{WHO})s?|(?:full)?names?",
    "company": "(?:company|business|entity|organi[sz]ation|corporation)(?:name)?|llc", "area": "(?:(?:day|evening)(?:time)?)?(?:tele)?(?:phone)?area(?:code)?",
    "date": "date|asof|lastseen|(?:last)?updated(?:on)?|(?:date)?(?:issued?|registered|registration|received|submitted|filed|effective|start|application|purchased?)(?:date|on)?"}.items()}
PHONE = re.compile(r"(?=.*(?:phone|cell|mobile))(?!.*(?:type|ext|fax|area|carrier|status|date|opt|source|agent|manage|mgr|vet|emerg|tenant|occupant|attorney|office|clerk|seller|previous|prior))")      # the owner's, nobody else's


def utf8(f) -> bool:
    """Is everything in this file written in UTF-8, from the first letter to the last?"""
    d = codecs.getincrementaldecoder("utf-8")()
    f.seek(0)
    try:
        while b := f.read(1 << 20):
            d.decode(b)
        d.decode(b"", True)
        return True
    except UnicodeDecodeError:
        return False


def lines(f, filename: str = "", good=lambda head: True):
    """(heading, the lines under it, one after the other) of an open file: CSV, text with tabs, Excel, or lists packed into one file. Nothing is kept in the memory, so a list may be as long as it likes.
    good says whether a line can be the heading: many offices write a title above it."""
    f.seek(0)
    start = f.read(8)
    if start[:4] == b"\xd0\xcf\x11\xe0":
        raise ValueError("This is an Excel file of the old kind. Open it in Excel and save it as .xlsx.")
    if start[:4] != b"PK\x03\x04" and not filename.lower().endswith((".xlsx", ".xlsm")):
        return _together([lambda: _text(f, good)], good)
    try:
        z = zipfile.ZipFile(f)
        if "xl/workbook.xml" in z.namelist():
            return _together(_sheets(f), good)
        inside = sorted((x for x in z.infolist() if x.filename.lower().endswith((".csv", ".txt", ".tsv", ".xlsx"))), key=lambda x: -x.file_size)
        parts = [p for x in inside for p in (_sheets(io.BytesIO(z.read(x))) if x.filename.lower().endswith(".xlsx") else [lambda x=x: _text(z.open(x), good)])]
    except Exception as e:                                                      # noqa: BLE001  openpyxl raises many kinds for a broken file
        raise ValueError("This file can't be opened. Save it again as .xlsx or .csv.") from e
    if not parts:
        raise ValueError("There is no list in this packed file.")
    return _together(parts, good)


def _sheets(f) -> list:
    return [lambda s=s: ([_cell(c) for c in r] for r in s.iter_rows(values_only=True)) for s in load_workbook(f, read_only=True, data_only=True).worksheets]


def _together(parts, good):
    """One list in several files or sheets. One that only explains the columns has another heading, and is left out."""
    every, first = [], None
    for p in parts:
        try:
            every.append((*_head(p(), good), p))
        except ValueError as e:
            first = first or e
    if not every:
        raise first
    main = next((x for x in every if good(x[0])), every[0])

    def rows():
        yield from main[1]
        for h, more, _ in every:
            if h == main[0] and more is not main[1]:
                yield from more
    return main[0], rows()


def _text(f, good):
    f.seek(0)
    start = f.read(1 << 16)
    wide = start[:2] in (b"\xff\xfe", b"\xfe\xff")
    if b"\x00" in start and not wide:
        raise ValueError("This is not a CSV or Excel file.")
    letters = "utf-16" if wide else "utf-8-sig" if utf8(f) else "cp1252"         # what is not UTF-8 is in the old Windows letters
    few = [x for x in start.decode(letters, "replace").splitlines() if x.strip()]
    few = few[:-1][:30] or few                                                  # the last one may be cut off
    even = {}
    for d in "\t|;,":
        r = list(csv.reader(few, delimiter=d))
        n = [len(x) for x in r]
        most = max(set(n), key=n.count)
        if most > 1 and n.count(most) >= 0.8 * len(n):
            even[d] = any(len(x) == most and good(x) for x in r[:TITLE])
    d = next((d for d in even if even[d]), next(iter(even), ","))
    f.seek(0)
    return csv.reader(io.TextIOWrapper(f, letters, "replace", newline=""), delimiter=d, quoting=csv.QUOTE_NONE if d in "\t|" and '"' not in "".join(few) else csv.QUOTE_MINIMAL)


def _head(rows, good):
    rows = (r for r in rows if any(str(c).strip() for c in r))
    few = list(islice(rows, TITLE))
    at = next((i for i, r in enumerate(few) if good([str(c).strip() for c in r])), 0)
    if len(few) < at + 2:
        raise ValueError("The file needs a heading row and at least one line under it.")
    head = [str(h).strip() or f"column {i + 1}" for i, h in enumerate(few[at])]
    return [h + f" ({head[:i].count(h) + 1})" * (h in head[:i]) for i, h in enumerate(head)], chain(few[at + 1:], rows)      # the owner's City behind the home's City


def read(data: bytes, filename: str) -> list[dict]:
    """[{heading: text}]. Every cell is text, so ZIP 07030 and parcel 0012 keep their zeros where the file has them."""
    head, rows = lines(io.BytesIO(data), filename, lambda h: "address" in mapping(h))
    rows = list(rows)
    if len(rows) > MAX_ROWS:
        raise ValueError(f"The file has {len(rows):,} lines. The most in one go is {MAX_ROWS:,}.")
    return [record(head, r) for r in rows]


def record(head: list[str], r: list[str]) -> dict[str, str]:
    return dict(zip(head, [str(c).strip() for c in r] + [""] * (len(head) - len(r))))


def _cell(c):
    if c is None:
        return ""
    if isinstance(c, float) and c == int(c):
        return str(int(c))
    return str(c)[:10] if hasattr(c, "year") else str(c)


def mapping(heads: list[str]) -> dict[str, str]:
    """{what: the heading that means it}"""
    norm = {re.sub(r"[^a-z0-9]", "", h.lower()): h for h in reversed(heads)}
    return {what: norm[n] for what, names in COLS.items() for n in reversed(names) if n in norm}


def people(heads: list[str]) -> dict[str, str]:
    """The same for a list of people from an office. A town behind an address belongs to that address, and the home comes before the place where its owner gets the mail."""
    m, places, here = {}, {}, ""
    for h in heads:
        n = re.sub(r"[^a-z0-9]|(?<!\d)1(?!\d)", "", re.sub(r"\(.*?\)", "", h.lower()))             # OWNER_NAME1, Owner's Name (Last, First)
        if "email" in n:
            m.setdefault("email", h)
            continue
        what, x = next(((k, x) for k, p in [*PLACES.items(), *PEOPLE.items()] if (x := p.fullmatch(n))), ("", None))
        if what in PLACES:
            r = next((r for r, w in ROLES if re.search(w, x["role"])), "")
            here = r if what in ("address", "house", "road") else here
            places.setdefault(r or here, {}).setdefault(what, h)
        elif what == "owner" and not re.search(WHO, n) and not re.fullmatch("(?:legal|full|primary|current)*names?", n):
            continue                                                            # a dog has a name too
        elif what and (what not in m or what == "owner" and "name" in n and "name" not in m[what].lower()):
            m[what] = h
    has = lambda r: places.get(r, {}).keys() & {"address", "road"}
    home = next((r for r in ("site", "home", "", "owner", "mail") if has(r)), "")
    town = {} if {"city", "zip", "place"} & places.get(home, {}).keys() else next((places[r] for r in ("site", "home", "") if r in places and not has(r)), {})      # STREET_NUM, FULL_STREET_NAME, PROPERTY_CITY
    mail = next((places[r] for r in ("mail", "owner", "") if r != home and "address" in places.get(r, {})), {})
    return {**town, **places.get(home, {}), **{"mail" + k.replace("address", ""): h for k, h in mail.items() if k in ("address", "city", "state", "zip", "place")}, **m}


def phones(heads: list[str]) -> list[str]:
    """Every column that holds a phone number."""
    return [h for h in heads if PHONE.match(re.sub(r"[^a-z0-9]", "", h.lower()))]


def number(t: str, area: str = "") -> str:
    """The ten digits of an American phone number, or nothing. What stands behind them is an extension."""
    d = re.sub(r"\D", "", t)
    d = d[1:] if d[:1] == "1" else d
    d = re.sub(r"\D", "", area) + d if len(d) == 7 else d
    return d[:10] if re.match(r"[2-9]\d\d[2-9]\d{6}", d) else ""


def pick(row: dict, m: dict) -> dict:
    return {what: row.get(col, "") for what, col in m.items()}


def safe(v):
    """A cell that starts with = + - @ would run as a formula in Excel."""
    v = "" if v is None else v
    return "'" + v if isinstance(v, str) and v[:1] in ("=", "+", "-", "@", "\t", "\r") else v


def to_csv(head: list[str], rows) -> bytes:
    f = io.StringIO()
    w = csv.writer(f, lineterminator="\r\n")
    w.writerow(head)
    w.writerows([[safe(c) for c in r] for r in rows])
    return ("\ufeff" + f.getvalue()).encode()


def to_xlsx(sheets: dict[str, tuple[list[str], list]]) -> bytes:
    wb = Workbook()
    wb.remove(wb.active)
    for name, (head, rows) in sheets.items():
        ws = wb.create_sheet(name[:31])
        ws.append(head)
        for c in ws[1]:
            c.font = Font(bold=True)
        for r in rows:
            ws.append([safe(c) for c in r])
        ws.freeze_panes = "A2"
        for i, h in enumerate(head):
            ws.column_dimensions[ws.cell(1, i + 1).column_letter].width = min(48, max(12, len(h) + 2, *(len(str(r[i] or "")) + 2 for r in rows[:200]))) if rows else 14
    f = io.BytesIO()
    wb.save(f)
    return f.getvalue()
