#!/usr/bin/env python3
"""Works out tools/rent/fit.json from tests/rents.json (needs numpy). Prints how well it does on ZIPs it was not shown.

likely rent = ZIP level x beds x (price / (100 x level x beds)) ^ slope, the last part only when the price is LOW for the rent
              (prices under $50,000 count as $50,000: below that the price says more about repairs than about rent).
safe rent   = likely x safe, set so that 9 in 10 of the known rents are at or above it on ZIPs left out of the fit."""
import json, os
import numpy as np
from build_data import ROOT, levels

BEDS = {"1": .82, "2": .90, "3": 1.0, "4": 1.10, "5": 1.18}
rows = json.load(open(os.path.join(ROOT, "tests/rents.json")))
y, lv = levels()
rows = [r for r in rows if lv.get(r["zip"], (None,))[0]]
rent = np.array([r["rent"] for r in rows], float)
zips = np.array([r["zip"] for r in rows])


def base(use):
    out = []
    for r in rows:
        out.append((use(r)) * BEDS[str(min(max(r["beds"], 1), 5))])
    return np.array(out)


def fit(l, m):
    t = np.clip(np.log(np.maximum([r["price"] for r in rows], 50000) / (l * 100)), -1.2, 0)
    w = np.linalg.lstsq(np.c_[np.ones(m.sum()), t[m]], np.log(rent[m] / l[m]), rcond=None)[0]
    return w, l * np.exp(w[0] + w[1] * t)


l = base(lambda r: lv[r["zip"]][0])
everything = np.ones(len(rows), bool)
w, _ = fit(l, everything)
pred = np.zeros(len(rows))
for z in set(zips):
    m = zips != z
    pred[~m] = fit(l, m)[1][~m]
e = pred / rent
safe = float(1 / np.quantile(e, .9))
# ZIPs with fewer sources: the same kind of figure read on the same homes
import build_data
a, zo = build_data.acs(y), build_data.zori()
adj = {}
for s in ("cgz", "cg", "cz", "c", "z"):
    k = [i for i, r in enumerate(rows) if set(s) <= set(lv[r["zip"]][1])]
    x = []
    for i in k:
        q, zz = a.get(rows[i]["zip"], {}), zo.get(rows[i]["zip"])
        if "c" not in s: q = {}
        elif "g" not in s: q = {"b25058": q["b25058"]}
        x.append(lv[rows[i]["zip"]][0] / build_data.level(q, zz if "z" in s else None)[0])
    adj[s] = round(float(np.exp(w[0]) * np.median(x)), 4)
json.dump({"beds": BEDS, "slope": round(float(w[1]), 3), "safe": round(safe, 3), "base": adj["cgz"], "adj": adj, "n": len(rows),
           "states": sorted({r["state"] for r in rows if sum(x["state"] == r["state"] for x in rows) >= 5})},
          open(os.path.join(ROOT, "tools/rent/fit.json"), "w"), indent=1)
print(open(os.path.join(ROOT, "tools/rent/fit.json")).read())
print(f"{len(rows)} homes, ZIPs left out in turn: likely rent off by {np.median(abs(e-1)):.1%} (middle home), safe rent at or under the real one in {np.mean(e*safe<=1):.0%}, "
      f"typically {np.median(e*safe):.0%} of it")
