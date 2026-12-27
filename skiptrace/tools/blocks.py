"""Makes data/blocks.bin: was a block of 1,000 US phone numbers given to a mobile company or to a landline or internet phone company? Out of the two public tables of the North American Numbering Plan Administrator (free, no account, new every day):
https://reports.nanpa.com/public/ThousandsBlockAssignment_All_Augmented.zip
https://reports.nanpa.com/public/CoCodeAssignment_Utilized_AllStates_Public.zip

    python tools/blocks.py ThousandsBlockAssignment_All_Augmented.zip CoCodeAssignment_Utilized_AllStates_Public.zip [OUT]

The tables name companies and no kinds of line, so the company's name decides. The biggest names are printed: look them through when the tables are new."""
import csv
import io
import re
import sys
import zipfile
import zlib
from collections import Counter
from pathlib import Path

MOBILE = re.compile(r"\b(WIRELESS|CELL|CELLULAR|CELLCOM|CELLCO|CELLONE|AMERICELL|MOBILE|MOBILITY|PCS|STPCS|METROPCS|GSM|RSA|CINGULAR|NEXTEL|OMNIPOINT|POWERTEL|VOICESTREAM|SUNCOM|SPRINT SPECTRUM|AERIAL COMMUNICATIONS|SOUTHERN COMMUNICATIONS SERVICES|ALLTEL|CRICKET|BOOST|DISH)\b")
PAGER = re.compile(r"\b(SPOK|AMERICAN MESSAGING|TELETOUCH|MOBILFONE)\b|PAGING\b|PAGE\b|BEEPER")
WORD = {1: "mobile", 2: "landline or internet phone", 3: "pager"}


def kind(firm: str) -> int:
    return 1 if MOBILE.search(firm) else 3 if PAGER.search(firm) else 2


def rows(file, sep):
    with zipfile.ZipFile(file) as z, z.open(z.namelist()[0]) as f:
        for r in csv.DictReader(io.TextIOWrapper(f, "latin-1", newline=""), delimiter=sep):
            yield {k.strip(): (v or "").strip().upper() for k, v in r.items() if k}


def main(blocks, codes, out=Path(__file__).resolve().parent.parent / "data" / "blocks.bin"):
    area, firm, said = {}, {}, {1: Counter(), 2: Counter(), 3: Counter()}

    def give(block, to):
        area.setdefault(block[:3], [0] * 8000)[int(block[3:]) - 2000] = kind(to)
        said[kind(to)][to] += 1
    for r in rows(codes, "\t"):
        code = r["NPA-NXX"].replace("-", "")
        firm[code] = r["Company"]
        if r["Use"] == "AS" and r["Pooled Code"] == "N":                           # all 10,000 numbers behind this code are one company's
            for x in range(10):
                give(f"{code}{x}", r["Company"])
    for r in rows(blocks, ","):
        code = r["NPA"] + r["NXX"]
        if r["Assigned To"]:
            give(code + r["X"], r["Assigned To"])
        elif r["Contaminated (Y or N)"] == "Y" and firm.get(code):                 # nobody's block, but some of its numbers were in use before and stayed with the first company
            give(code + r["X"], firm[code])
    with zipfile.ZipFile(blocks) as z:
        day = "%d-%02d-%02d" % z.infolist()[0].date_time[:3]
    pack = lambda b: bytes(b[i] | b[i + 1] << 2 | b[i + 2] << 4 | b[i + 3] << 6 for i in range(0, 8000, 4))
    Path(out).write_bytes(day.encode() + zlib.compress(b"".join(a.encode() + pack(b) for a, b in sorted(area.items())), 9))
    print(f"Table of {day}, {len(area)} area codes")
    for k, c in said.items():
        print(f"{WORD[k]}: {sum(c.values()):,} blocks. " + ", ".join(f"{f} {n:,}" for f, n in c.most_common(25)))


if __name__ == "__main__":
    main(*sys.argv[1:4])
