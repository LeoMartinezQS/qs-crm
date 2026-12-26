"""Is every column of an owner list what its name says?

The columns are picked by their names (arcgis.classify), and a name can mislead: OwnerSUBDV is not the owner, and ADDRESS1 can be where the tax bill goes. A search by address then finds what the people in that home own somewhere else.
better() looks at what stands in about 150 lines of a list with all its columns. tools/audit.py asks it about every list before a release, and the program asks it the first time it uses a list nobody has looked at (Parcels.look)."""
from __future__ import annotations

import re

from ..text import DIR, SUFFIX, parse_owner, parse_street, squash, unit_no, upper
from .arcgis import NO_OWNER, Layer, R, day

STATES = set("AL AK AZ AR CA CO CT DE DC FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ NM NY NC ND OH OK OR PA RI SC SD TN TX UT VT VA WA WV WI WY".split())
BOX = R(r"\bP\.? ?O\.? ?(BOX|DRAWER)\b|^BOX \d")
PLAIN = R(r"^(ST(REET)?_?)?ADDR?(ESS)?_?\d?$|^P_?ADDR|^ADDRESS|^LOCATION$|^STREET")                           # an address column whose name does not say whose address it is
MAIL, HOME = R(r"MAIL|OWN|BILL|TAXP|PSTL|^MA(?!P)|^M_"), R(r"SIT|PHY|PROP|LOC|PARC|PREM|E911|FULL|HOUSE|^S_|STREET_?N")
NOT_HOME = R(r"LEGAL(?!_?OWN)|LGL|LEGL|DESC|MAP|OLD|LINK|URL|SUBD|PLAT|ZONE|PARCEL_?(ID|N)|ASSESS|USE|CLASS|DEED|BLOCK|^LOT")
NOT_MAIL = R(r"LEGAL(?!_?OWN)|LGL|LEGL|DESC|NOTE|EDIT|LINK|URL|_ID$|^ID$")
NOT_OWNER = R(r"SELL|GRANTOR|PREV|PRIOR|OLD|SUBD|LEGAL|AGENT|BUYER|DEV|SCHOOL|ZON|DIST|CITY|DESC|USE(?!R)|PLAT|STREET|ROAD|(^|_)ST_?NAME|^SUB|EDIT|CREAT|NEIGH|NBHD|MAIL|NOTE|COMM")
LAST = R(r"^(CUR\w*_?|TAX\w*_?)?OWN\w*_?LAS|^LAST_?NA?ME?_?1?$|^OWN\w*LNAME")
FIRST = R(r"^(CUR\w*_?|TAX\w*_?)?OWN\w*_?FIR|^FIRST_?NA?ME?_?1?$|^OWN\w*FNAME")
KIND, SIDE, BEHIND = R(r"TYP|SUF|SFX|TAG|DESIG|_MD$|_S$|DESC$"), R(r"DIR|PRE(?!S)|PFX|PFIX|POST|SUF|SFX|_P$"), R(r"POS|SUF|SFX|_S$")      # ST, AVE; N, SW in front of the street's name; and behind it
NO_PART = R(r"NUM|RANGE|RNG|TOWN|TWP|TSHP|SEC|LEGAL|BLDG|BUILD|CROSS|INTER|ALT")                     # the letter in front of a house number, the range of a survey, the next corner, another address
UNIT, NO_UNIT = R(r"UNIT_?(N(O|UM|BR|UMBER)|ID)?_?1?$|(^|_|[a-z])(APT|SUITE|APARTMENT)_?(N(O|UM|BR|UMBER))?_?1?$|ADDAPT$|ADDR_?UNIT|UNIT_?(APT|LEGDAT)$"), R(r"MAIL|OWN|BILL|TAX|PSTL|^M_?UNIT|^M_|MBL|ALT|LIV|BLG|NUM_?UNIT|AREA|LOT|ECONOM|COUNT|TOTAL|^TOT|TYPE|LA?ND|PRIM|VAL|MKT|PRICE|RENT|ASK|EFFECT|PARK|DWELL|MGMT|CORNER|FULL")
LINE_DATE = R(r"UPD|EDIT|MODIF|REVIS")
HOUSE_NO, ROAD = R(r"(HOUSE|STR(EET)?|ST|SITUS|ADDR?)_?(NUM|NO|NBR)"), R(r"^(SITUS_?)?(STR(EET)?|ST|ROAD)_?NA?ME?")


def person(v: str) -> str:
    """full = a first and last name, or a company. one = a single word. code = no name at all: no letters, an address, the book and page of a deed"""
    v = squash(v)
    q = parse_owner(v, None)
    if not re.search(r"[A-Za-z]{2}", v) or not q.business and (len(re.sub(r"\D", "", v)) > 3 or number(v)):
        return "code"
    return "full" if any(x.first and x.last for x in q.people) or q.business and " " in v else "one"


def share(n: int, of: int) -> float:
    return round(n / of, 2) if of else 0


def number(v: str) -> bool:
    """Does it start like a street address?"""
    a = parse_street(v)
    return bool(a.number and a.name and re.search(r"[A-Za-z]", v))


def boxes(vals: list[str]) -> float:
    return share(sum(bool(BOX.search(x)) for x in vals), len(vals))


def names(vals: list[str]) -> float:
    """The share of whole names in an owner column."""
    own = [x for x in vals if x and not NO_OWNER.match(x.upper())]
    return share(sum(person(x) == "full" for x in own), len(own))


def equal(homes: list[str], mails: list[str]) -> tuple[float, int]:
    """(share of homes whose tax bill goes to the home itself, out of how many). For a real pair of home address and mailing address that is far from 0 and from 1."""
    def door(v):
        a = parse_street(v.split(",")[0])
        return (a.number, a.name.split(" ")[0]) if a.number and a.name else None
    both = [(a, b) for a, b in zip(map(door, homes), map(door, mails)) if a and b]
    return share(sum(a == b for a, b in both), len(both)), len(both)


def parts(spec: dict, fields: list[str], rows: list[dict]) -> dict:
    """The direction and the kind of street, where the home addresses of a list leave them out and it has columns for them: without them 100 120TH is east or west, and 12 OAK is Oak St or Oak Ave.
    The owners who live in their home show which columns are the right ones, because their mail goes to the whole address. Without them the name of the column decides."""
    c, y = spec["cols"], Layer({"url": "", **spec}, None)
    val = {f: [upper(squash(r.get(f))) for r in rows] for f in fields}
    home, bill = [y.site(r) for r in rows], [parse_street(squash(r.get(c.get("mail")))) for r in rows]
    mine = [i for i, a in enumerate(home) if a.name]
    lives = {i for i in mine if home[i].number not in ("", "0") and home[i].number == bill[i].number and (bill[i].name + " ").startswith(home[i].name + " ")}
    out, at = {}, fields.index(c.get("street") or c["site"])
    for what, attr, words in (("type", "suffix", SUFFIX), ("dir", "pre", DIR), ("post", "post", DIR)):
        found = []
        for j, f in enumerate(fields if not c.get(what) and len(mine) > 11 else []):
            full = [i for i in mine if val[f][i] not in ("", "0")]
            new = [i for i in full if not getattr(home[i], attr)]                                       # the lines that leave it out
            if f in c.values() or f in out.values() or NO_PART.search(f) or MAIL.search(f) and not HOME.search(f) or not new:
                continue
            if sum(val[f][i] in words for i in full) < len(full) * .8 or len({val[f][i] for i in full}) < 2:
                continue
            told = [(words.get(val[f][i]), getattr(bill[i], attr)) for i in new if i in lives]
            both, same = sum(bool(y) for _, y in told), sum(x == y for x, y in told)                      # many a bill leaves out the direction as well: that says nothing about a column called STREETDIR
            named = (KIND if what == "type" else SIDE).search(f) and (what == "type" or bool(BEHIND.search(f)) == (what == "post")) and (abs(j - at) <= 8 or HOME.search(f))
            proven = both > 5 and same * 2 >= len(told)
            if (proven or named) and same >= both * .85:
                found.append((proven, bool(named), len(new), -abs(j - at), f))
        if found:
            out[what] = max(found)[-1]
    return out


def blocks(fields: list[str], rows: list[dict], state: str) -> list[dict]:
    """Every group of columns street, city, state, ZIP, in the order of the list. bill: it holds PO boxes or other states, so it is where the tax bill goes."""
    val = {f: [squash(r.get(f)) for r in rows] for f in fields}
    some = lambda f: [v for v in val[f] if v not in ("", "0")]
    out, last = [], -1
    for i, f in enumerate(fields):
        v = some(f)
        if len(v) < len(rows) * .3 or not re.search(r"ST|PROV", f, re.I) or sum(upper(x) in STATES for x in v) < len(v) * .9:
            continue
        near = fields[max(last + 1, i - 9):i]
        streets = [x for x in near if (w := some(x)) and sum(number(y) or bool(BOX.search(y)) for y in w) >= len(w) * .5 and not (NOT_MAIL if MAIL.search(x) else NOT_HOME).search(x) and not NOT_MAIL.search(x)]
        city = next((x for x in reversed(near[-4:]) if (w := some(x)) and re.search(r"CIT|TOWN|CTY", x, re.I) and sum(bool(re.search(r"\d", y)) for y in w) < len(w) * .1), None)
        code = next((x for x in fields[i + 1:i + 5] if (w := some(x)) and sum(bool(re.match(r"\d{5}(\.0)?($|\D|\d{4}$)", y)) for y in w) >= len(w) * .8), None)
        last = i
        streets = [x for x in streets if MAIL.search(x)] or [x for x in streets if not HOME.search(x)] or streets
        streets.sort(key=lambda x: (not re.search("ADD|ADR|STR", x, re.I), len(some(x)) < len(rows) * .5))
        if streets:
            away, box = share(sum(upper(x) != state for x in v), len(v)), max(boxes(some(x)) for x in streets)
            out.append({"streets": streets, "city": city, "state": f, "zip": code, "away": away, "bill": box >= .02 or (away >= .01 or box >= .01) and not all(HOME.search(x) and not MAIL.search(x) for x in streets)})
    return out


def better(spec: dict, fields: list[str], rows: list[dict], real=False) -> dict | None:
    """Other columns where those in use are not what their names say: {cols, why, sure}. sure is False where the owner would come from a column that was only guessed at, or from none.
    real: it is known that the mailing address is not a copy of the home address."""
    c, val = dict(spec["cols"]), lambda f: [squash(r.get(f)) for r in rows]
    out, why, sure = dict(c), [], True
    # 1. Where the tax bill goes
    ground = [b for b in blocks(fields, rows, spec["state"]) if b["bill"] or MAIL.search(b["state"]) and not HOME.search(b["state"]) and not all(HOME.search(x) and not MAIL.search(x) for x in b["streets"])]
    mine = next((b for b in ground if c.get("mail") in b["streets"]), None)
    wrong = next((b for b in ground if c.get("site") in b["streets"]), None)
    bill = mine or wrong or (max(ground, key=lambda b: (bool(MAIL.search(" ".join(b["streets"]))), b["away"])) if ground and not c.get("mail") else None)
    if bill and not spec.get("mail_lines"):
        first = c["mail"] if mine else bill["streets"][0]
        rest = [x for x in bill["streets"] if x != first and x != c.get("site")]
        new = {"mail": first, "mail_city": bill["city"], "mail_state": bill["state"], "mail_zip": bill["zip"], **({"mail2": rest[0]} if rest and not c.get("mail2") and not mine else {})}
        out.update({k: v for k, v in new.items() if v and (k in ("mail", "mail2") or not out.get(k))})
        if any(out.get(k) != c.get(k) for k in new):
            why.append("mailing address")
    # 2. The home address, which is not where the bill goes: nobody lives in a PO box, and some owners live somewhere else
    sent = lambda: [a if number(a) or BOX.search(a) else b for a, b in zip(val(out.get("mail")), val(out.get("mail2")))]                 # the second line where the first one is a C/O
    pair = lambda a, b: [re.sub(r"\.0+$", "", x) + " " + y if x not in ("", "0") else "" for x, y in zip(val(a), val(b))]
    home = val(c["site"]) if c.get("site") else pair(c["num"], c["street"]) if c.get("num") and c.get("street") else []
    twice, of = equal(home, sent()) if home and out.get("mail") and c.get("site") != out["mail"] else (0, 0)
    copied = twice >= .98 and of >= 60 and not real
    if copied and not any(b["away"] >= .02 for b in ground if out["mail"] in b["streets"]):       # every bill goes to the home, and none to another state: the home address was written into both
        out = {k: v for k, v in out.items() if not k.startswith("mail")}
        why = ["no mailing address"]
    elif wrong and wrong is not mine or copied or not wrong and c.get("site") and PLAIN.search(c["site"].split(".")[-1]) and boxes(val(c["site"])) >= .02:
        out.pop("site", None)
        if not out.get("mail"):
            out["mail"] = c["site"]
        bills, taken = sent(), {x for b in ground for x in b["streets"]} | {c.get("site")}
        pick = [(equal(val(f), bills), f, None) for f in fields if f not in taken and not NOT_HOME.search(f) and not re.search("MAIL|OWN", f, re.I) and sum(map(number, val(f))) >= len(rows) * .5 and not boxes(val(f))]
        door, road = c.get("num") or next((f for f in fields if HOUSE_NO.search(f) and not MAIL.search(f)), None), c.get("street") or next((f for f in fields if ROAD.search(f) and not MAIL.search(f)), None)
        if door and road and (c.get("site") or not copied):
            pick.append((equal(pair(door, road), bills), road, door))
        best = max((x for x in pick if x[0][0] < .98), default=None, key=lambda x: (x[0][0] if x[0][1] >= 10 else 0, x[0][1]))
        if best and best[0][0] >= .1:
            out.update({"num": best[2], "street": best[1]} if best[2] else {"site": best[1]})
            why.append(f"home address, {best[0][0]:.2f} of {best[0][1]} get the bill at the home")
        else:
            out = {k: v for k, v in out.items() if k not in ("num", "dir", "street", "type", "post", "unit")}
            why.append("no home address")
    else:                                                                             # 3. A column with the whole address is better than one with the street's name only, and STNAME can be the name of the state
        held = [x for x in val(c["street"]) if x] if c.get("street") else []
        if held and sum(upper(x) in STATES for x in held) >= len(held) * .9:
            out["street"] = next((f for f in fields if re.search(r"^S\w*ADD\w*ST_?(NAME|R)", f, re.I)), None)
            out, home = {k: v for k, v in out.items() if v}, home if c.get("site") else pair(c["num"], out["street"]) if c.get("num") and out["street"] else []
            why.append("the street column held the state")
        has = share(sum(map(number, home)), len(rows))
        whole = [(share(sum(map(number, v)), len(rows)), f) for f in fields if f not in c.values() and HOME.search(f) and re.search("ADD|ADR|SIT", f, re.I) and not MAIL.search(f) and not NOT_HOME.search(f) and not boxes(v := val(f))]
        whole = [(n, f) for n, f in whole if n >= max(.4, has + .1) or has and n >= has and home and share(sum(bool(a) and len(b) > len(a) + 1 and a.upper() in b.upper() for a, b in zip(home, val(f))), sum(map(bool, home))) >= .8 and n > .4 and not re.match(r"\d", next(filter(None, home)))]
        if whole:
            out["site"] = max(whole, key=lambda x: (x[0], bool(re.search("FULL", x[1], re.I))))[1]
            why.append(f"whole home address, {has:.2f} before and {max(whole)[0]:.2f} now")
    if (out.get("street") or out.get("site")) in fields and (more := parts({**spec, "cols": out}, fields, rows)):
        out.update(more)
        why.append("direction and kind of street from their own columns")
    # 4. The owner
    if c.get("owner") and any(val(c["owner"])) and names(val(c["owner"])) < .6:
        last = next((f for f in fields if LAST.search(f) and not NOT_OWNER.search(f)), None)
        given = next((f for f in fields if FIRST.search(f) and not NOT_OWNER.search(f) and f != last), None)
        two = names([a + ", " + b if b else a for a, b in zip(val(last), val(given))]) if last and given else 0
        whole = [(names(w), f) for f in fields if f != c["owner"] and not NOT_OWNER.search(f) and len(w := [x for x in val(f) if x]) >= len(rows) * .5 and len(set(w)) > len(w) * .4 and sum(map(number, w)) <= len(w) * .3]
        whole = max((x for x in whole if x[0] >= .7), default=None, key=lambda x: (bool(re.search("OWN", x[1], re.I)), bool(re.search("NAME|TAXP", x[1], re.I)), x[0]))
        if two >= .7:
            out.update(owner=last, owner_first=given)
            why.append(f"owner in two columns, {two:.2f} are full names")
        elif whole:
            out["owner"], sure = whole[1], False
            why.append(f"owner, {whole[0]:.2f} are full names")
        else:
            sure = False
            why.append("no owner's name")
    return {"cols": out, "why": why, "sure": sure} if why else None


def settle(spec: dict, fields: list[str], rows: list[dict], ask) -> dict | None:
    """better(), with one more question before one of the two addresses is called a copy of the other: on a street where everybody lives in the own home they look the same. ask(where) gives lines of the list."""
    c, new = spec["cols"], better(spec, fields, rows)
    if new and c.get("mail") and c.get("site") and {"no mailing address", "no home address"} & set(new["why"]):
        apart = ask(f"{c['mail']} <> {c['site']}")
        same, of = equal([squash(r.get(c["site"])) for r in apart], [squash(r.get(c["mail"])) for r in apart])
        if round(of * (1 - same)) > 2:                                                # three owners who live somewhere else
            new = better(spec, fields, rows, real=True)
    out = new or {"cols": c, "why": [], "sure": True}
    if by_line(out["cols"].get("asof"), rows):
        new = {**out, "cols": {k: v for k, v in out["cols"].items() if k != "asof"}, "why": out["why"] + ["every line has its own date"]}
    return new


def by_line(col: str | None, rows: list[dict]) -> bool:
    """Is this the day a single line was last changed? Then the lines have many different dates, and an old one means that nothing happened there since, not that the list is old."""
    return bool(col and LINE_DATE.search(col)) and len({d[:7] for r in rows if (d := day(r.get(col)))}) > 5


def unit_column(fields: list[str], ask) -> str | None:
    """The column that says which home of a building a line is, where it is not in the address. ask(where) gives lines of the list.
    What stands in it decides: UNIT can also be a part of a subdivision, a township, an account or the word acres."""
    best = None
    for f in fields:
        if not UNIT.search(f) or NO_UNIT.search(f):
            continue
        rows = ask(f"{f} IS NOT NULL AND {f} <> '' AND {f} <> ' '") or ask(f"{f} > 0")
        full = [v for r in rows if (v := squash(r.get(f))) and v not in ("0", "<Null>")]
        nos = [u for u in map(unit_no, full) if u]
        clear = bool(re.search(r"SIT|PROP|LOC|PHY|STR|^ST_?U|^S_?U|ADD|CONDO|APT|APART|SUITE", f, re.I))
        if sum(len(re.sub(r"\D", "", u)) > 4 for u in nos) * 2 > len(nos):                        # 205439 is the number of an account
            continue
        if not clear and not (ask(f"{f} IS NULL OR {f} = '' OR {f} = ' '") or ask(f"{f} IS NULL OR {f} = 0")):          # most homes are houses. What every line has is the number of a township
            continue
        if len(nos) >= max(3, len(full) * (.2 if clear else .5)) and len(set(nos)) >= (2 if clear else min(10, len(full) // 2 + 1)):
            best = max(best or (False, 0, ""), (clear, len(set(nos)), f))
    return best and best[2]
