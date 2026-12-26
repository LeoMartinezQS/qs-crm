"""Reading and writing CSV and Excel."""
from __future__ import annotations

import codecs
import csv
import io
import re
import zipfile

from openpyxl import Workbook, load_workbook
from openpyxl.styles import Font

MAX_ROWS = 50000
COLS = {  # what -> headings that mean it, best first
    "address": ["propertyaddress", "siteaddress", "situsaddress", "streetaddress", "address", "address1", "propertystreet", "street", "fulladdress", "location"],
    "city": ["propertycity", "sitecity", "situscity", "city"], "state": ["propertystate", "sitestate", "situsstate", "state", "st"], "zip": ["propertyzip", "propertyzipcode", "sitezip", "situszip", "zip", "zipcode", "postalcode"],
    "county": ["propertycounty", "county", "countyname"], "apn": ["apn", "parcelid", "parcelnumber", "parcel", "parcelno", "pin", "taxid"], "lead_id": ["leadid", "crmid", "id"], "owner": ["ownername", "owner", "owner1", "fullname", "name"],
    "first": ["firstname", "ownerfirstname", "owner1firstname", "first"], "middle": ["middlename", "middle"], "last": ["lastname", "ownerlastname", "owner1lastname", "last"], "company": ["company", "companyname", "business", "llc", "entity"],
    "phone": ["phone", "phonenumber", "phone1", "mobile", "cell", "telephone"], "email": ["email", "emailaddress", "email1"], "date": ["date", "asof", "lastseen", "updated"]}


MORE = {  # and what the heading is called in a list of people from an office: voters, dog licenses, rental homes
    "address": ["residenceaddress", "residenceaddress1", "residenceaddressline1", "residentialaddress", "resaddress", "resaddress1", "resaddressline1", "homeaddress", "owneraddress", "owneraddress1", "addressline1"],
    "city": ["residencecity", "residentialcity", "residenceaddresscity", "rescity", "ownercity"], "state": ["residencestate", "residentialstate", "residenceaddressstate", "resstate", "ownerstate"],
    "zip": ["residencezip", "residencezipcode", "residentialzip", "residenceaddresszip", "reszip", "reszipcode", "ownerzip", "ownerzipcode", "zip5"], "first": ["namefirst", "ownerfirst", "fname", "votersfirstname"],
    "middle": ["namemiddle", "ownermiddle", "mname"], "last": ["namelast", "ownerlast", "lname", "voterslastname"], "date": ["registrationdate", "dateregistered", "regdate", "licensedate", "dateissued", "issuedate", "issued"],
    "suffix": ["suffix", "namesuffix", "suffixname"], "house": ["housenumber", "houseno", "streetnumber", "streetno", "addressnumber", "stnbr"], "before": ["predir", "stdir", "streetdir", "streetdirection", "predirection"],
    "road": ["streetname", "stname"], "kind": ["streettype", "sttype", "streetsuffix"], "after": ["postdir", "postdirection"], "unit": ["unit", "unitnumber", "apt", "aptno", "aptnumber", "apartment"], "area": ["areacode", "phoneareacode", "daytimeareacode"],
    "mail": ["mailingaddress", "mailingaddress1", "mailingaddressline1", "mailaddress", "mailaddress1"], "mailcity": ["mailingcity", "mailingaddresscity", "mailcity"], "mailstate": ["mailingstate", "mailingaddressstate", "mailstate"], "mailzip": ["mailingzip", "mailingzipcode", "mailingaddresszip", "mailzip"]}
PHONE = re.compile(r"(?=.*(?:phone|cell|mobile))(?!.*(?:type|ext|fax|area|carrier|status|date|opt|source))")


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


def lines(f, filename: str = ""):
    """(heading, the lines under it, one after the other) of an open file: CSV, text with tabs, Excel, or lists packed into one file. Nothing is kept in the memory, so a list may be as long as it likes."""
    f.seek(0)
    if f.read(4) != b"PK\x03\x04" and not filename.lower().endswith((".xlsx", ".xlsm")):
        return _head(_text(f))
    try:
        z = zipfile.ZipFile(f)
        if "xl/workbook.xml" in z.namelist():
            return _head([_cell(c) for c in r] for r in load_workbook(f, read_only=True, data_only=True).active.iter_rows(values_only=True))
    except Exception as e:                                                      # noqa: BLE001  openpyxl raises many kinds for a broken file
        raise ValueError("This file can't be opened. Save it again as .xlsx or .csv.") from e
    inside = sorted((x for x in z.infolist() if x.filename.lower().endswith((".csv", ".txt", ".tsv"))), key=lambda x: -x.file_size)
    if not inside:
        raise ValueError("There is no list in this packed file.")
    head, first = _head(_text(z.open(inside[0])))

    def every():
        yield from first
        for x in inside[1:]:                                                    # one list in several files. A file that only explains the columns has another heading
            try:
                h, more = _head(_text(z.open(x)))
            except ValueError:
                continue
            if h == head:
                yield from more
    return head, every()


def _text(f):
    f.seek(0)
    start = f.read(1 << 16)
    wide = start[:2] in (b"\xff\xfe", b"\xfe\xff")
    if b"\x00" in start and not wide:
        raise ValueError("This is not a CSV or Excel file.")
    letters = "utf-16" if wide else "utf-8-sig" if utf8(f) else "cp1252"         # what is not UTF-8 is in the old Windows letters
    few = [x for x in start.decode(letters, "replace").splitlines() if x.strip()]
    few = few[:-1][:30] or few                                                  # the last one may be cut off
    for d in "\t|;,":
        n = [len(r) for r in csv.reader(few, delimiter=d)]
        if n and max(n) > 1 and n.count(max(set(n), key=n.count)) >= 0.8 * len(n) and max(set(n), key=n.count) > 1:
            break
    f.seek(0)
    return csv.reader(io.TextIOWrapper(f, letters, "replace", newline=""), delimiter=d, quoting=csv.QUOTE_NONE if d in "\t|" and '"' not in "".join(few) else csv.QUOTE_MINIMAL)


def _head(rows):
    rows = (r for r in rows if any(str(c).strip() for c in r))
    head = next(rows, None)
    first = next(rows, None) if head else None
    if first is None:
        raise ValueError("The file needs a heading row and at least one line under it.")

    def every():
        yield first
        yield from rows
    return [str(h).strip() or f"column {i + 1}" for i, h in enumerate(head)], every()


def read(data: bytes, filename: str) -> list[dict]:
    """[{heading: text}]. Every cell is text, so ZIP 07030 and parcel 0012 keep their zeros where the file has them."""
    head, rows = lines(io.BytesIO(data), filename)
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


def mapping(heads: list[str], people: bool = False) -> dict[str, str]:
    """{what: the heading that means it}. people: a list of people, where the address of the home is called other things too."""
    norm = {re.sub(r"[^a-z0-9]", "", h.lower()): h for h in reversed(heads)}
    cols = {k: MORE.get(k, []) + COLS.get(k, []) for k in {**COLS, **MORE}} if people else COLS
    return {what: norm[n] for what, names in cols.items() for n in reversed(names) if n in norm}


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
