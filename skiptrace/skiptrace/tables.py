"""Reading and writing CSV and Excel."""
from __future__ import annotations

import csv
import io
import re

from openpyxl import Workbook, load_workbook
from openpyxl.styles import Font

MAX_ROWS = 50000
COLS = {  # what -> headings that mean it, best first
    "address": ["propertyaddress", "siteaddress", "situsaddress", "streetaddress", "address", "address1", "propertystreet", "street", "fulladdress", "location"],
    "city": ["propertycity", "sitecity", "situscity", "city"], "state": ["propertystate", "sitestate", "situsstate", "state", "st"], "zip": ["propertyzip", "propertyzipcode", "sitezip", "situszip", "zip", "zipcode", "postalcode"],
    "county": ["propertycounty", "county", "countyname"], "apn": ["apn", "parcelid", "parcelnumber", "parcel", "parcelno", "pin", "taxid"], "lead_id": ["leadid", "crmid", "id"], "owner": ["ownername", "owner", "owner1", "fullname", "name"],
    "first": ["firstname", "ownerfirstname", "owner1firstname", "first"], "middle": ["middlename", "middle"], "last": ["lastname", "ownerlastname", "owner1lastname", "last"], "company": ["company", "companyname", "business", "llc", "entity"],
    "phone": ["phone", "phonenumber", "phone1", "mobile", "cell", "telephone"], "email": ["email", "emailaddress", "email1"], "date": ["date", "asof", "lastseen", "updated"]}


def read(data: bytes, filename: str) -> list[dict]:
    """[{heading: text}]. Every cell is text, so ZIP 07030 and parcel 0012 keep their zeros where the file has them."""
    if filename.lower().endswith((".xlsx", ".xlsm")) or data[:4] == b"PK\x03\x04":
        try:
            ws = load_workbook(io.BytesIO(data), read_only=True, data_only=True).active
        except Exception as e:                                                  # noqa: BLE001  openpyxl raises many kinds for a broken file
            raise ValueError("This Excel file can't be opened. Save it again as .xlsx or .csv.") from e
        rows = [[_cell(c) for c in r] for r in ws.iter_rows(values_only=True)]
    else:
        for enc in ("utf-8-sig", "cp1252"):
            try:
                text = data.decode(enc)
                break
            except UnicodeDecodeError:
                continue
        else:
            raise ValueError("This file is not readable as text. Save it as CSV (UTF-8) or Excel.")
        if "\x00" in text:
            raise ValueError("This is not a CSV or Excel file.")
        try:
            dialect = csv.Sniffer().sniff(text[:4000], ",;\t|")
        except csv.Error:
            dialect = csv.excel
        rows = list(csv.reader(io.StringIO(text), dialect))
    rows = [r for r in rows if any(str(c).strip() for c in r)]
    if len(rows) < 2:
        raise ValueError("The file needs a heading row and at least one line under it.")
    if len(rows) - 1 > MAX_ROWS:
        raise ValueError(f"The file has {len(rows) - 1:,} lines. The most in one go is {MAX_ROWS:,}.")
    head = [str(h).strip() or f"column {i + 1}" for i, h in enumerate(rows[0])]
    return [dict(zip(head, [str(c).strip() for c in r] + [""] * (len(head) - len(r)))) for r in rows[1:]]


def _cell(c):
    if c is None:
        return ""
    if isinstance(c, float) and c == int(c):
        return str(int(c))
    return str(c)[:10] if hasattr(c, "year") else str(c)


def mapping(heads: list[str]) -> dict[str, str]:
    norm = {re.sub(r"[^a-z0-9]", "", h.lower()): h for h in reversed(heads)}
    return {what: norm[n] for what, names in COLS.items() for n in reversed(names) if n in norm}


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
