"""Are two records the same person, business or home?

Fixed rules first. Where they cannot settle it, a measured fuzzy step gives points and the reasons for them. Anything in between goes to a
person: nothing here ever merges two people because their names look alike."""
from __future__ import annotations

import re
from dataclasses import dataclass, field

from rapidfuzz import fuzz
from rapidfuzz.distance import JaroWinkler

from .text import NICK, Addr, Name, biz_core, biz_key, compare_addr


@dataclass
class Verdict:
    decision: str                 # same | review | different
    score: int                    # 0-100: how well the two records agree. Not a probability.
    method: str                   # exact | fuzzy
    why: list = field(default_factory=list)

    def dict(self):
        return {"decision": self.decision, "score": self.score, "method": self.method, "why": self.why}


def _first(a: str, b: str) -> tuple[float, str]:
    if not a or not b:
        return 0.4, "first name missing on one side"
    if a == b:
        return 1.0, "same first name"
    if len(a) == 1 or len(b) == 1:
        return (0.6, "first name is only an initial") if a[0] == b[0] else (0.0, "different first initial")
    if b in NICK.get(a, ()):
        return 0.85, f"{a.title()} and {b.title()} are the same first name"
    if min(len(a), len(b)) >= 3 and (a.startswith(b) or b.startswith(a)):
        return 0.8, "one first name is short for the other"
    j = JaroWinkler.similarity(a, b)
    if j >= 0.92 and len(a) > 3 and len(b) > 3:
        return 0.7, f"first names are spelled almost the same ({a.title()}, {b.title()})"
    return 0.0, f"different first names ({a.title()}, {b.title()})"


def _last(a: str, b: str) -> tuple[float, str]:
    x, y = a.replace("-", " ").replace(" ", ""), b.replace("-", " ").replace(" ", "")
    if not x or not y:
        return 0.0, "last name missing"
    if x == y:
        return 1.0, "same last name"
    pa, pb = set(a.replace("-", " ").split()), set(b.replace("-", " ").split())
    if len(pa) > 1 and pb < pa or len(pb) > 1 and pa < pb:
        return 0.75, "one record has only part of a double last name"
    if len(x) > 4 and len(y) > 4 and JaroWinkler.similarity(x, y) >= 0.95:
        return 0.7, f"last names are spelled almost the same ({a.title()}, {b.title()})"
    return 0.0, f"different last names ({a.title()}, {b.title()})"


def name_strength(a: Name, b: Name) -> tuple[float, list[str], bool]:
    """(0 to 1, reasons, contradiction). A wrong middle initial or Jr against Sr is a contradiction, however alike the rest is."""
    def once(x: Name, y: Name):
        f, fw = _first(x.first, y.first)
        l, lw = _last(x.last, y.last)
        why, clash = [lw, fw], False
        s = 0.0 if not f or not l else 0.62 * l * f + 0.18 * min(l, f)
        if s:
            mx, my = x.middle.split()[:1], y.middle.split()[:1]
            if mx and my:
                m, n = mx[0], my[0]
                if m == n:
                    s += 0.2
                    why.append("same middle name" if len(m) > 1 else "same middle initial")
                elif m[0] == n[0] and (len(m) == 1 or len(n) == 1):
                    s += 0.16
                    why.append("middle initial fits")
                elif len(m) > 2 and len(n) > 2 and JaroWinkler.similarity(m, n) >= 0.9:
                    s += 0.12
                    why.append("middle names are spelled almost the same")
                else:
                    clash = True
                    why.append(f"different middle names ({m.title()}, {n.title()})")
            else:
                s += 0.02
                why.append("no middle name to compare" if not (mx or my) else "middle name on one side only")
            if x.gen and y.gen and x.gen != y.gen:
                clash = True
                why.append(f"{x.gen.title()} against {y.gen.title()}")
            elif x.gen != y.gen:
                s -= 0.05
                why.append(f"{(x.gen or y.gen).title()} on one side only")
        return max(0.0, min(1.0, s)), why, clash
    best = once(a, b)
    for x, y in ((_two(a, b), b), (a, _two(b, a))):
        if x and y:
            r = once(x, y)
            if r[0] > best[0]:
                best = r
    if best[0] < 0.6 and not (a.order_known and b.order_known):         # the roll may write First Last or Last First
        for x in ([a] if a.order_known else [a, turned(a)]):
            for y in ([b] if b.order_known else [b, turned(b)]):
                r = once(x, y)
                if r[0] > best[0]:
                    best = (r[0], r[1] + ["name order was read the other way round"], r[2])
    return best


def _two(n: Name, other: Name) -> Name | None:
    """A roll writes MARTINEZ LOPEZ ANA and nothing says where the last name ends. When the other record says it is two words, the roll is read that way too."""
    k = len(re.split(r"[ -]", other.last))
    w = re.split(r"[ -]", n.last) + n.first.split() + n.middle.split()
    if k < 2 or len(re.split(r"[ -]", n.last)) >= k or len(w) <= k or w[:k] != re.split(r"[ -]", other.last):
        return None
    return Name(w[k], " ".join(w[k + 1:]), other.last, n.gen, n.order_known)


def turned(n: Name) -> Name:
    if not n.first:
        return n
    w = [n.first] + n.middle.split() + [n.last]                         # First Middle Last read as Last First Middle, and back
    return Name(w[1] if len(w) > 2 else w[-1], " ".join(w[2:]) if len(w) > 2 else "", w[0], n.gen, False)


def same_person(a: Name, b: Name, places_a: list[Addr] = (), places_b: list[Addr] = (), *, rare: float | None = None, extra: list[str] = ()) -> Verdict:
    """places = every address tied to each record. extra = other ties that were found in a record (same company, same parcel).
    A name alone is never enough: without a shared address or another documented tie the most it can be is 'review'."""
    s, why, clash = name_strength(a, b)
    if s < 0.45:
        return Verdict("different", round(s * 60), "exact" if s == 0 else "fuzzy", why)
    tie = ""
    level = 0.0
    for x in places_a:
        for y in places_b:
            how, w = compare_addr(x, y)
            v = {"exact": 1.0, "close": 0.8, "conflict": 0.2}.get(how, 0)
            if v > level:
                level, tie = v, {"exact": f"same address, {x.street.title()}", "close": f"address fits, {x.street.title()} ({w})", "conflict": f"address is close but not the same ({w})"}[how]
    near = 0.0
    if level < 0.8:
        za, zb = {x.zip for x in places_a if x.zip}, {y.zip for y in places_b if y.zip}
        ca, cb = {(x.city, x.state) for x in places_a if x.city}, {(y.city, y.state) for y in places_b if y.city}
        if za & zb:
            near, tie = 0.25, tie or "same ZIP, not the same address"
        elif ca & cb:
            near, tie = 0.15, tie or "same city, not the same address"
        elif places_a and places_b:
            tie = tie or "no address in common"
        else:
            tie = "no address to compare"
    why.append(tie)
    level = max(level, near)
    for e in extra:
        level = max(level, 0.9)
        why.append(e)
    score = round(100 * (0.55 * s + 0.45 * level)) - (25 if clash else 0)
    if rare is not None and s >= 0.6 and level < 0.8:
        score += round(8 * rare)
        why.append("the name is rare in this area" if rare > 0.6 else "many people here share this name" if rare < 0.2 else "the name is not common here")
    score = max(0, min(100, score))
    if clash:
        return Verdict("review" if level >= 0.8 else "different", min(score, 60), "fuzzy", why)
    exact = s >= 0.95 and level >= 0.8
    if level >= 0.8 and s >= 0.6:
        return Verdict("same", score, "exact" if exact else "fuzzy", why)
    return Verdict("review" if s >= 0.6 else "different", min(score, 69), "fuzzy", why)


def same_business(a: str, b: str, state_a="", state_b="") -> Verdict:
    ka, kb = biz_key(a), biz_key(b)
    if not ka or not kb:
        return Verdict("different", 0, "exact", ["a name is missing"])
    where = [] if not (state_a and state_b) else ["same state"] if state_a == state_b else [f"registered in {state_b}, not {state_a}"]
    if ka == kb:
        return Verdict("same" if not where or state_a == state_b else "review", 100 if not where or state_a == state_b else 65, "exact", ["same name and same kind of company"] + where)
    ca, cb = biz_core(a), biz_core(b)
    if not ca or not cb:
        return Verdict("different", 0, "exact", ["nothing but a company type to compare"])
    if ca.replace(" ", "") == cb.replace(" ", ""):
        ta, tb = set(ka.split()) - set(ca.split()), set(kb.split()) - set(cb.split())
        if ta and tb and ta != tb:
            return Verdict("review", 60, "fuzzy", [f"same name but {'/'.join(sorted(ta))} against {'/'.join(sorted(tb))}, which can be two companies"] + where)
        return Verdict("same", 90, "exact", ["same name, the company type is left out or spaced differently on one side"] + where)
    wa, wb = ca.split(), cb.split()
    nums = lambda w: {x for x in w if any(c.isdigit() for c in x) or x in ("I", "II", "III", "IV", "V", "VI", "VII", "VIII", "IX", "X")}
    if nums(wa) != nums(wb):                                             # Main Street Homes 2 LLC is not Main Street Homes 3 LLC
        return Verdict("different", 20, "fuzzy", ["the number in the name is different"])
    r = min(fuzz.ratio(ca, cb), fuzz.token_sort_ratio(ca, cb) + 0)
    if r >= 93 and min(len(ca), len(cb)) >= 8:
        return Verdict("review", round(r * 0.75), "fuzzy", [f"the names are {r:.0f}% the same letter for letter"] + where)
    return Verdict("different", round(r * 0.4), "fuzzy", ["different company names"])


def dedupe(records: list[dict], threshold: float = 0.95) -> list[dict]:
    """Splink on a list of people ({id, first, middle, last, number, street, zip}): pairs that may be the same person, for a reviewer to look at.
    It never merges anything. Below 50 records its model has nothing to learn from, so the fixed rules are used instead."""
    if len(records) < 50:
        out = []
        for i, a in enumerate(records):
            for b in records[i + 1:]:
                v = same_person(Name(a["first"], a.get("middle", ""), a["last"]), Name(b["first"], b.get("middle", ""), b["last"]),
                                [Addr(a.get("number", ""), "", a.get("street", ""), zip=a.get("zip", ""))], [Addr(b.get("number", ""), "", b.get("street", ""), zip=b.get("zip", ""))])
                if v.decision != "different":
                    out.append({"a": a["id"], "b": b["id"], "score": v.score, "method": "rules", "why": v.why})
        return out
    import duckdb
    import warnings
    from splink import DuckDBAPI, Linker, SettingsCreator, block_on
    import splink.comparison_library as cl
    cols, con = ("first", "middle", "last", "number", "street", "zip"), duckdb.connect()
    con.execute("create table people (unique_id bigint, " + ", ".join(c + " varchar" for c in cols) + ")")
    con.executemany("insert into people values (?,?,?,?,?,?,?)", [[r["id"]] + [((r.get(c) or "")[:1] if c == "middle" else r.get(c)) or None for c in cols] for r in records])
    api = DuckDBAPI(con)
    rules = [block_on("last", "first"), block_on("last", "number"), block_on("number", "street"), block_on("first", "zip")]
    st = SettingsCreator(link_type="dedupe_only", unique_id_column_name="unique_id", blocking_rules_to_generate_predictions=rules,
                         comparisons=[cl.JaroWinklerAtThresholds("first", [0.92]), cl.ExactMatch("middle"), cl.JaroWinklerAtThresholds("last", [0.95]), cl.ExactMatch("number"), cl.JaroWinklerAtThresholds("street", [0.92]), cl.ExactMatch("zip")])
    with warnings.catch_warnings():
        warnings.simplefilter("ignore")
        lk = Linker(api.register("people"), st, log_level=40)
        lk.training.estimate_probability_two_random_records_match([block_on("last", "first", "number")], recall=0.8)
        lk.training.estimate_u_using_random_sampling(max_pairs=2e5, seed=1) if len(records) > 200 else lk.training.estimate_u_using_random_sampling(max_pairs=2e5)
        for r in (block_on("last", "first"), block_on("number", "street")):
            try:
                lk.training.estimate_parameters_using_expectation_maximisation(r)
            except Exception:                                            # noqa: BLE001  too few pairs in one block: the other block still trains the model
                pass
        p = lk.inference.predict(threshold_match_probability=threshold).as_record_list()
    return [{"a": r["unique_id_l"], "b": r["unique_id_r"], "score": round(100 * r["match_probability"]), "method": "splink", "why": [f"Splink match weight {r['match_weight']:.1f}"]} for r in p]
