"""Is every column of an owner list what its name says? Reads up to 240 lines of each list with all their columns and compares (skiptrace/sources/columns.py).

    python tools/audit.py OUT.json [all | new | KEY,KEY]        new = the lists that are not in found/columns.json yet

OUT.json gets one line for each list, in the form of found/columns.json: the day, better columns and why, the share of lines with a whole mailing address, whether the list says the town, how it writes people
(last_first: true = DOE JOHN, false = JOHN DOE; comma: "people" when it stands between two owners, "last" when it stands behind the last name), the column that tells the homes of one building apart, or why it is of no use.
Read the ones with a reason before you copy them over, and correct them by hand where the machine is wrong. tools/build_registry.py then puts them into the program's data.
Prints and writes shares and names of columns only: no name, address or phone."""
import json
import random
import sys
import time
from collections import Counter, defaultdict
from concurrent.futures import ThreadPoolExecutor
from datetime import date
from pathlib import Path

HERE = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(HERE))
from skiptrace.net import Client, SourceError                             # noqa: E402
from skiptrace.sources.arcgis import Layer                                # noqa: E402
from skiptrace.sources.columns import better, boxes, equal, names, settle, share, unit_column  # noqa: E402
from skiptrace.text import habits                                     # noqa: E402

NO_HOME = "it does not say where the homes are, only where the owners get their mail"
NOT_DATA = ("esriFieldTypeOID", "esriFieldTypeGeometry", "esriFieldTypeGlobalID")


def sample(spec: dict, http: Client) -> tuple[list[str], list[dict]]:
    """(columns, lines from two places of the list)"""
    full, rnd, rows = Layer({**spec, "all_fields": True}, http), random.Random(spec["key"]), []
    fields = [f["name"] for f in http.json(spec["url"].rstrip("/"), {"f": "json"}, tries=2).get("fields") or [] if f.get("type") not in NOT_DATA]
    try:
        n = full.query(count=True, tries=2)
    except SourceError:                                                    # some lists don't let anybody count
        n = 3000
    for start in [n // 4 + rnd.randrange(50), 3 * n // 4 - rnd.randrange(100)] if n > 400 else []:
        try:
            rows += full.query(n=120, offset=start, tries=2)
        except SourceError:
            pass
    rows = rows or full.query(n=240, tries=2)
    if not rows:
        raise SourceError("bad", "no lines")
    return fields, rows


def entry(spec: dict, fields: list[str], rows: list[dict], cols: dict | None = None, why: str = "", ask=None) -> tuple[dict, dict]:
    """(the line for found/columns.json, what stands in the columns that are used then). cols: columns a person chose. ask: asks the list for more lines (columns.settle)."""
    out, new = {"seen": date.today().isoformat()}, None if cols or len(rows) < 10 else settle(spec, fields, rows, ask) if ask else better(spec, fields, rows)
    if new and "no home address" in new["why"]:                             # of use for homes whose owner lives there, when it says where the owners get their mail (Parcels._lives)
        y = Layer({**spec, "cols": new["cols"]}, None)
        if not new["sure"] or share(sum(bool(m and m.number and m.name) for m in (y.record(r)["mail"] for r in rows)), len(rows)) < .5:
            return {**out, "drop": NO_HOME}, {}
    if new and not new["sure"]:
        return {**out, "drop": "it gives no owner names", "maybe": new["cols"].get("owner")}, {}
    c = {k: v for k, v in (cols or (new or spec)["cols"]).items() if v}
    y = Layer({**spec, "cols": c}, None)
    recs = [y.record(r) for r in rows]
    homes = [r for r in recs if r["site"].number and r["site"].name]
    town = share(sum(bool(r["site"].zip or r["site"].city) for r in homes), len(homes))
    mail = share(sum(bool(r["mail"] and (r["mail"].number or r["mail"].po_box) and (r["mail"].city or r["mail"].zip)) for r in recs), len(rows))
    if c != spec["cols"]:
        out.update(cols=c, why=why or ", ".join(new["why"]), mail=mail)
    if (town >= .9) != y.town:
        out["town"] = town >= .9
    if ask and not c.get("unit") and (door := unit_column([f for f in fields if f not in c.values()], ask)):
        out["unit"] = door
    out.update({k: v for k, v in zip(("last_first", "comma"), habits(o for r in recs for o in r["owners"])) if v is not None})
    now = {"lines": len(rows), "home": share(len(homes), len(rows)), "town": town, "mail": mail, "names": names([y.owner(r) for r in rows]), "boxes": boxes([r["site_raw"] for r in recs]), "same": equal([r["site_raw"] for r in recs], [r["mail_raw"] for r in recs])}
    return out, now


def odd(now: dict) -> bool:
    """A person should look at it: no names, hardly any homes, PO boxes among the homes, or every home and mailing address the same."""
    return bool(now) and (now["names"] < .7 or now["home"] < .1 or now["boxes"] >= .02 or now["same"][1] >= 60 and now["same"][0] >= .98)


def main(out: Path, which: str):
    p = HERE / "tools" / "found" / "columns.json"
    known = json.loads(p.read_text(encoding="utf-8")) if p.exists() else {}
    used = {k for c in json.loads((HERE / "data" / "counties.json").read_text(encoding="utf-8")) for k in c["sources"]}
    todo = [x for x in json.loads((HERE / "data" / "layers.json").read_text(encoding="utf-8")) if x["key"] in used and x.get("cls") == "Parcels" and not x.get("type") and (which == "all" or x["key"] in which.split(",") or which == "new" and x["key"] not in known)]
    hosts = defaultdict(list)
    for x in todo:
        hosts[x["url"].split("/")[2]].append(x)
    order = [x for i in range(max(map(len, hosts.values()), default=0)) for h in hosts.values() for x in h[i:i + 1]]      # one of each host in turn, so that no host is kept busy
    http, t, got = Client(timeout=45), time.time(), {}

    def look(x):
        try:
            return x, *entry(x, *sample(x, http), cols=x["cols"] if x.get("join") else None, ask=lambda where: Layer({**x, "all_fields": True}, http).query(where, n=60, tries=2))
        except (SourceError, ValueError, KeyError, IndexError) as e:
            return x, None, str(e)[:90]
    with ThreadPoolExecutor(16) as pool:
        for x, line, now in pool.map(look, order):
            if line is None:
                print("no answer", x["key"], x["name"][:60], now, flush=True)
                continue
            got[x["key"]] = line
            if line.get("drop") or line.get("cols") or odd(now):
                print(x["key"], x["name"][:60], {k: v for k, v in line.items() if k not in ("seen", "cols")}, {k: [x["cols"].get(k), v] for k, v in line.get("cols", {}).items() if x["cols"].get(k) != v}, now, "LOOK AT IT" if odd(now) else "", flush=True)
    out.write_text("{\n" + ",\n".join(json.dumps(k) + ": " + json.dumps(v, separators=(",", ":")) for k, v in sorted(got.items())) + "\n}\n", encoding="utf-8")
    print(len(got), "of", len(todo), "lists,", Counter("of no use" if v.get("drop") else "other columns" if v.get("cols") else "fine" for v in got.values()), round(time.time() - t), "s")


if __name__ == "__main__":
    main(Path(sys.argv[1]), sys.argv[2] if len(sys.argv) > 2 else "new")
