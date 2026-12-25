"""Shows what every whole-state layer in known_layers.json answers: its columns, how many rows, and which columns the engine would read. No rows are printed.

    python tools/statewide.py [ST,ST]"""
import json
import re
import sys
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent))
from skiptrace.net import Client, SourceError                                       # noqa: E402
from skiptrace.sources import arcgis                                                # noqa: E402


def look(c, st, x):
    out, base = [], x["url"].rstrip("/")
    try:
        j = c.json(base, {"f": "json"}, timeout=40)
        urls = [f"{base}/{l['id']}" for l in j.get("layers") or []][:90] if not j.get("fields") else [base]
        for n, u in enumerate(urls):
            l = j if u == base else c.json(u, {"f": "json"}, timeout=40)
            f = l.get("fields") or []
            cols = arcgis.classify(f)
            if n and "owner" not in cols:
                continue
            try:
                rows = c.json(u + "/query", {"where": "1=1", "returnCountOnly": "true", "f": "json"}, timeout=60).get("count")
            except SourceError as e:
                rows = f"error {e}"
            out.append(f"{st} {u}\n   {l.get('name')} rows={rows} max={l.get('maxRecordCount')} cap={l.get('capabilities')} edited={arcgis.day((l.get('editingInfo') or {}).get('dataLastEditDate'))}\n   columns={' '.join(a['name'] for a in f)[:1500]}\n   reads={cols}\n   terms={re.sub(r'<[^>]+>|\\s+', ' ', (l.get('copyrightText') or '') + ' ' + (l.get('description') or ''))[:300]}")
            if len(out) >= 3:
                break
    except SourceError as e:
        out.append(f"{st} {base}\n   ERROR {str(e)[:200]}")
    return "\n".join(out) or f"{st} {base}\n   no columns"


if __name__ == "__main__":
    want = [s for s in (sys.argv[1] if len(sys.argv) > 1 else "").split(",") if s]
    c = Client(gap=0.15, timeout=40, per_host=3)
    todo = [(s, x) for s, v in json.loads((HERE / "known_layers.json").read_text()).items() for x in v if not want or s in want]
    with ThreadPoolExecutor(8) as ex:
        for r in ex.map(lambda a: look(c, *a), todo):
            print(r, flush=True)
