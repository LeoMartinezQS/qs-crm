"""From when are the data in an owner list? The day it was last edited only says when somebody put the copy online or touched it. Its newest sales tell the truth.

    python tools/list_dates.py [KEY,KEY]            (all the lists of data/layers.json that say when a home was last sold; about ten minutes)

Asks each list how many homes were sold in each year, nothing else, and writes the month of the newest sales to found/dates.json: {"p-1a2b3c4d5e": "2023-04"}. 1,800 sales in 2022 and 600 in 2023 make it April 2023.
A list that does not answer this time keeps what is there. Nothing is written for a list with hardly any sales, or with dates that can't be read. tools/build_registry.py uses the file."""
import json
import sys
import time
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import date
from pathlib import Path

HERE = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(HERE))
from skiptrace.net import Client, SourceError                             # noqa: E402
from skiptrace.sources.arcgis import Layer                                # noqa: E402


def newest(sales, homes: int, today: date) -> str:
    """The month of the newest sales. sales(year) = how many homes were sold in that year. A few slips of the pen ("sold in 2062") don't count as a year, and neither does a year with a handful of sales after years with thousands."""
    for y in range(today.year, 2004, -1):
        n = sales(y)
        if n < 3:
            continue
        usual = max(sales(y - 1), sales(y - 2))
        if n < .05 * usual:
            continue
        if usual < .006 * homes:                                          # one home in 170 a year: this column does not hold the sales, or it is not read right
            return ""
        return f"{y}-{max(1, min(12 if y < today.year else today.month, round(12 * n / usual))):02d}"
    return ""


def counter(layer: Layer, col: str, kind: str):
    """sales(year) for this list, each year asked once"""
    known = {}

    def sales(y):
        if y not in known:
            w = f"{col} >= DATE '{y}-01-01' AND {col} < DATE '{y + 1}-01-01'" if "Date" in kind else f"{col} LIKE '%{y}%'" if "String" in kind else f"({col} >= {y}0000 AND {col} < {y + 1}0000) OR {col} = {y}"
            known[y] = layer.query(w, count=True, tries=2)
        return known[y]
    return sales


def main(only: list[str]):
    p = HERE / "tools" / "found" / "dates.json"
    out = json.loads(p.read_text()) if p.exists() else {}
    hosts = defaultdict(list)
    for x in json.loads((HERE / "data" / "layers.json").read_text(encoding="utf-8")):
        if isinstance(x["cols"].get("sale_date"), str) and not x.get("type") and not x.get("join") and (not only or x["key"] in only):
            hosts[x["url"].split("/")[2]].append(x)
    todo = [x for i in range(max(map(len, hosts.values()), default=0)) for h in hosts.values() for x in h[i:i + 1]]      # one of each host in turn
    http, t = Client(gap=.12, timeout=20, per_host=5), time.time()

    def ask(x):
        try:
            col = x["cols"]["sale_date"]
            kind = next((f["type"] for f in http.json(x["url"].rstrip("/"), {"f": "json"}, tries=2).get("fields") or [] if f["name"].lower() == col.lower()), "")
            layer = Layer(x, http)
            return x["key"], newest(counter(layer, col, kind), layer.query(count=True, tries=2), date.today()) if kind else ""
        except (SourceError, ValueError, KeyError) as e:
            return x["key"], e
    with ThreadPoolExecutor(30) as pool:
        for i, job in enumerate(as_completed([pool.submit(ask, x) for x in todo]), 1):
            k, said = job.result()
            if isinstance(said, str):
                out.pop(k, None)
                if said:
                    out[k] = said
            else:
                print("no answer", k, str(said)[:90], flush=True)
            if i % 25 == 0 or i == len(todo):                              # it takes some minutes, so what is known is kept
                p.write_text("{\n" + ",\n".join(f"{json.dumps(k)}: {json.dumps(v)}" for k, v in sorted(out.items())) + "\n}\n", encoding="utf-8")
    print(len(todo), "lists asked,", len(out), "with a date,", http.count, "questions,", round(time.time() - t), "s")


if __name__ == "__main__":
    main(sys.argv[1].split(",") if len(sys.argv) > 1 else [])
