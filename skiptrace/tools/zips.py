"""Makes data/zips.txt, where each ZIP code lies and how large it is, out of the Census table of ZIP code areas:
https://www.census.gov/geographies/reference-files/time-series/geo/gazetteer-files.html (2025_Gaz_zcta_national.txt)

    python tools/zips.py 2025_Gaz_zcta_national.txt"""
import csv
import math
import sys
from pathlib import Path

rows = list(csv.DictReader(open(sys.argv[1], encoding="utf-8"), delimiter="|"))
line = lambda r: f"{r['GEOID']} {float(r['INTPTLAT']):.3f} {float(r['INTPTLONG']):.3f} {math.sqrt((int(r['ALAND']) + int(r['AWATER'])) / 1e6 / math.pi):.1f}"
out = Path(__file__).resolve().parent.parent / "data" / "zips.txt"
out.write_text("\n".join(map(line, rows)) + "\n", encoding="utf-8")
print(len(rows), "ZIP codes")
