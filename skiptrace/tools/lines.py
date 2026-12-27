"""How long does a number stay right, and does it matter whether it is a mobile or a landline? Out of two copies of North Carolina's voter file, where the state gives every person one number for life.

    python tools/lines.py FOLDER

FOLDER is the one of tools/benchmark.py: ncvoterN.txt (today's files) and snap2023.tsv (January 2023, the same counties). Counted are people who filled in a new form in between: they moved, or they stayed
and have a new name, mailing address or date on the list. Is the number on the new form the one from the old form? Only counts are printed."""
import csv
import sys
from collections import Counter
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from skiptrace import contacts                                        # noqa: E402
from skiptrace.text import squash, upper                              # noqa: E402

THEN = 2023.0
AGES = [(2, "up to 2 years"), (8, "2 to 8 years"), (99, "over 8 years")]


def digits(x: str) -> str:
    return "".join(c for c in x if c.isdigit())


def main(folder: Path):
    csv.field_size_limit(1 << 24)
    now, n, same = {}, Counter(), Counter()
    for file in sorted(folder.glob("ncvoter*.txt")):
        with open(file, encoding="latin-1", newline="") as f:
            for r in csv.DictReader(f, delimiter="\t"):
                if r["status_cd"].strip() in ("A", "I", "S") and r["confidential_ind"].strip() != "Y":
                    m, d, y = (r["registr_dt"].strip()[:10] + "//").split("/")[:3]
                    now[r["ncid"].strip()] = digits(r["full_phone_number"]), upper(squash(r["res_street_address"])), [upper(squash(r[k])) for k in ("last_name", "first_name", "middle_name", "mail_addr1")], f"{y}-{m}-{d}"
    with open(folder / "snap2023.tsv", encoding="utf-8", errors="replace", newline="") as f:
        for r in csv.DictReader(f, delimiter="\t"):
            r = {k: (v or "").strip() for k, v in r.items() if k}
            old = digits(r["area_cd"] + r["phone_num"])
            if r["status_cd"] not in ("A", "I", "S") or r["confidential_ind"] == "Y" or len(old) != 10 or r["ncid"] not in now or not r["house_num"] or not r["street_name"] or r["registr_dt"] < "1901":
                continue
            new, home, words, day = now[r["ncid"]]
            if not new or not home:
                continue
            number, street = home.split()[0] != r["house_num"], upper(squash(r["street_name"])) not in home
            was = [upper(squash(r[k])) for k in ("last_name", "first_name", "midl_name", "mail_addr1")]
            if number and street:
                who = "moved"
            elif not number and not street and (words[:3] != was[:3] or words[3] and was[3] and words[3] != was[3] or day != r["registr_dt"][:10]):
                who = "stayed"
            else:
                continue
            y, m = map(int, r["registr_dt"][:7].split("-"))
            age, line = next(w for a, w in AGES if THEN - y - (m - 1) / 12 <= a), contacts.line(old) or "not known"
            for k in ((who, line, age), (who, line, "any age"), ("both", line, age), ("both", line, "any age"), ("both", "all lines", age)):
                n[k] += 1
                same[k] += old == new
    for k in sorted(n):
        if n[k] >= 30:
            print(f"{k[0]:7} {k[1]:26} {k[2]:14} {n[k]:6,} people, the same number for {same[k]:6,}, {100 * same[k] / n[k]:.1f} of 100")


if __name__ == "__main__":
    main(Path(sys.argv[1]))
