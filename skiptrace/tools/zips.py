"""Makes data/zips.txt, where each ZIP code lies, how large it is and in which counties, out of two Census tables of ZIP code areas:
https://www.census.gov/geographies/reference-files/time-series/geo/gazetteer-files.html (2025_Gaz_zcta_national.txt)
https://www2.census.gov/geo/docs/maps-data/data/rel2020/zcta520/tab20_zcta520_county20_natl.txt

    python tools/zips.py 2025_Gaz_zcta_national.txt tab20_zcta520_county20_natl.txt"""
import csv
import math
import sys
from collections import defaultdict
from pathlib import Path

SHARE = .01                                       # of the ZIP code's land. Less than that is a border drawn a little differently
rows = list(csv.DictReader(open(sys.argv[1], encoding="utf-8"), delimiter="|"))
land = defaultdict(dict)
for r in csv.DictReader(open(sys.argv[2], encoding="utf-8-sig"), delimiter="|"):
    land[r["GEOID_ZCTA5_20"]][r["GEOID_COUNTY_20"]] = int(r["AREALAND_PART"]) or int(r["AREAWATER_PART"]) / 1e6


def counties(z: str) -> str:
    of = sorted(land[z], key=lambda f: -land[z][f])
    return ",".join([of[0], *(f for f in of[1:4] if land[z][f] >= SHARE * sum(land[z].values()))])


line = lambda r: f"{r['GEOID']} {float(r['INTPTLAT']):.3f} {float(r['INTPTLONG']):.3f} {math.sqrt((int(r['ALAND']) + int(r['AWATER'])) / 1e6 / math.pi):.1f} {counties(r['GEOID'])}"
out = Path(__file__).resolve().parent.parent / "data" / "zips.txt"
out.write_text("\n".join(map(line, rows)) + "\n", encoding="utf-8")
print(len(rows), "ZIP codes")
