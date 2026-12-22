"""Builds data/tax/al-jefferson.json from the Alabama Department of Revenue's free weekly lists of land held by
the state for unpaid taxes (Jefferson County: 01 = Birmingham division, 68 = Bessemer division).

Only the parcel number, tax sale year and amount bid at the tax sale are kept. Needs pdftotext (poppler-utils).
Used by owner-lookup.html and by the listing bot's owners.py."""
import json
import re
import subprocess
import sys
import tempfile
import urllib.request
from datetime import datetime
from pathlib import Path

URL = "https://www.revenue.alabama.gov/wp-content/uploads/property-tax-transcripts/WWW_TRANS_{}.PDF"
OUT = Path(__file__).resolve().parents[2] / "data" / "tax" / "al-jefferson.json"
ROW = re.compile(r"\b(?:01|68)\s+(\d\d)\s+(\d{8})\s+\d\s+\S+\s+(\d{22})\b")
AMOUNT = re.compile(r"^\s*(\d+(?:\.\d+)?)(?:\s|$)")


def parse(text: str) -> tuple[str, list]:
    d = re.search(r"DATE\s*:\s*(\d\d/\d\d/\d{4})", text)
    lines, rows = text.splitlines(), []
    for i, line in enumerate(lines):
        m = ROW.search(line)
        if not m:
            continue
        yy = int(m.group(1))
        year = 2000 + yy if yy < 50 else 1900 + yy
        # state number = 2-digit division + the county's 16-digit parcel number + 4-digit suffix
        a = AMOUNT.match(next((x for x in lines[i + 1:i + 3] if x.strip()), ""))
        rows.append((m.group(3)[2:18], m.group(3)[18:], year, float(a.group(1)) if a else None))
    return (datetime.strptime(d.group(1), "%m/%d/%Y").date().isoformat() if d else ""), rows


def main():
    parcels, dates, total = {}, [], 0
    for div in ("01", "68"):
        with tempfile.NamedTemporaryFile(suffix=".pdf") as f:
            req = urllib.request.Request(URL.format(div), headers={"User-Agent": "public tax list reader"})
            f.write(urllib.request.urlopen(req, timeout=120).read())
            f.flush()
            text = subprocess.run(["pdftotext", "-layout", f.name, "-"], capture_output=True, text=True, check=True).stdout
        date, rows = parse(text)
        found = len(re.findall(r"\b\d{22}\b", text))
        if not date or len(rows) < 500 or len(rows) < found * 0.98:
            sys.exit(f"List {div} looks different ({len(rows)} rows read of {found}); the old file was kept.")
        dates.append(date)
        total += len(rows)
        for pid, _suffix, year, amount in rows:
            if pid.startswith("000000"):   # rows with no real parcel number
                continue
            parcels.setdefault(pid, []).append([year, amount])
    newest = max(y for v in parcels.values() for y, _ in v)
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(json.dumps({"source": "Alabama Department of Revenue, tax delinquent property transcripts",
                               "list_date": min(dates), "newest_year": newest, "rows": total,
                               "parcels": dict(sorted(parcels.items()))}, separators=(",", ":")))
    print(f"{total} rows, {len(parcels)} parcels, list date {min(dates)}, newest tax sale year {newest}")


if __name__ == "__main__":
    main()
