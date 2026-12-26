"""Names and addresses in one shape, so two records can be compared. Pure functions, no network, no database."""
from __future__ import annotations

import re
import unicodedata
from dataclasses import dataclass, field, replace
from difflib import SequenceMatcher

from .names import habits as people_habits, lean, read

SUFFIX = {
    "ALLEY": "ALY", "ALY": "ALY", "AVENUE": "AVE", "AVE": "AVE", "AV": "AVE", "AVEN": "AVE", "BEND": "BND", "BND": "BND", "BLUFF": "BLF", "BLF": "BLF",
    "BOULEVARD": "BLVD", "BLVD": "BLVD", "BLV": "BLVD", "BL": "BLVD", "BRANCH": "BR", "BYPASS": "BYP", "BYP": "BYP", "CAUSEWAY": "CSWY", "CSWY": "CSWY", "CENTER": "CTR", "CTR": "CTR",
    "CIRCLE": "CIR", "CIR": "CIR", "CR": "CIR", "COURT": "CT", "CT": "CT", "COVE": "CV", "CV": "CV", "CREEK": "CRK", "CRK": "CRK", "CRESCENT": "CRES", "CRES": "CRES",
    "CROSSING": "XING", "XING": "XING", "DRIVE": "DR", "DR": "DR", "DRV": "DR", "ESTATES": "ESTS", "ESTS": "ESTS", "EXPRESSWAY": "EXPY", "EXPY": "EXPY",
    "FREEWAY": "FWY", "FWY": "FWY", "GARDENS": "GDNS", "GDNS": "GDNS", "GLEN": "GLN", "GLN": "GLN", "GREEN": "GRN", "GRN": "GRN", "GROVE": "GRV", "GRV": "GRV",
    "HEIGHTS": "HTS", "HTS": "HTS", "HGTS": "HTS", "HIGHWAY": "HWY", "HWY": "HWY", "HILL": "HL", "HL": "HL", "HILLS": "HLS", "HLS": "HLS", "HOLLOW": "HOLW", "HOLW": "HOLW",
    "ISLAND": "IS", "JUNCTION": "JCT", "KNOLL": "KNL", "KNL": "KNL", "LAKE": "LK", "LANDING": "LNDG", "LNDG": "LNDG", "LANE": "LN", "LN": "LN", "LOOP": "LOOP", "MANOR": "MNR", "MNR": "MNR",
    "MEADOWS": "MDWS", "MDWS": "MDWS", "MILL": "ML", "PARK": "PARK", "PARKWAY": "PKWY", "PKWY": "PKWY", "PKY": "PKWY", "PASS": "PASS", "PATH": "PATH", "PIKE": "PIKE",
    "PLACE": "PL", "PL": "PL", "PLAZA": "PLZ", "PLZ": "PLZ", "POINT": "PT", "PT": "PT", "RIDGE": "RDG", "RDG": "RDG", "ROAD": "RD", "RD": "RD", "ROUTE": "RTE", "RTE": "RTE", "RT": "RTE",
    "ROW": "ROW", "RUN": "RUN", "SPRINGS": "SPGS", "SQUARE": "SQ", "SQ": "SQ", "STATION": "STA", "STREET": "ST", "ST": "ST", "STR": "ST", "SUMMIT": "SMT", "TERRACE": "TER", "TER": "TER", "TERR": "TER",
    "TRACE": "TRCE", "TRCE": "TRCE", "TRAIL": "TRL", "TRL": "TRL", "TR": "TRL", "TURNPIKE": "TPKE", "TPKE": "TPKE", "VALLEY": "VLY", "VIEW": "VW", "VW": "VW", "VILLAGE": "VLG", "WALK": "WALK", "WAY": "WAY", "WY": "WAY", "WALKWAY": "WALK",
}
SUFFIX |= {short: short for short in SUFFIX.values()}
PLAIN = {"ALY", "AVE", "BLVD", "CIR", "CT", "DR", "EXPY", "FWY", "HWY", "LN", "LOOP", "PATH", "PIKE", "PKWY", "PL", "PLZ", "RD", "ROW", "RUN", "SQ", "ST", "TER", "TPKE", "TRL", "WAY"}      # the usual kinds, no part of a name by themselves
LAST = {"LA": "LN", "LP": "LOOP", "PK": "PARK", "HW": "HWY", "CI": "CIR", "CRCL": "CIR", "CRT": "CT", "WA": "WAY", "TRC": "TRCE", "BV": "BLVD", "TL": "TRL", "HY": "HWY", "PW": "PKWY", "PY": "PKWY"}       # only as the last word: 12 OAK LA, and not LA PORTE or PK RIDGE
WORDS = {          # what one list writes in full and another one short inside a street's name: PINE RDG DR, 13TH AVE CIR, 41ST ST ENSLEY. The first form is kept
    "ALLEY": "ALY", "AVENUE": "AV AVE AVEN", "BEACH": "BCH", "BEND": "BND", "BLUFF": "BLF", "BOULEVARD": "BLVD", "BRANCH": "BR", "BRIDGE": "BRG", "BROOK": "BRK", "BYPASS": "BYP", "CANYON": "CYN", "CAUSEWAY": "CSWY",
    "CENTER": "CTR CENTRE", "CIRCLE": "CIR", "COMMON": "CMN", "CORNER": "COR", "COUNTRY": "CTRY CNTRY", "COURT": "CT CRT", "COVE": "CV", "CREEK": "CRK", "CRESCENT": "CRES", "CROSSING": "XING", "DR": "DRIVE DOCTOR",
    "ESTATE": "EST", "ESTATES": "ESTS", "EXPRESSWAY": "EXPY", "EXT": "EXTENSION EXTENDED EXTN", "FERRY": "FRY", "FORT": "FT", "FREEWAY": "FWY", "GARDEN": "GDN", "GARDENS": "GDNS", "GATEWAY": "GTWY", "GLEN": "GLN",
    "GREEN": "GRN", "GROVE": "GRV", "HARBOR": "HBR HARBOUR", "HEIGHTS": "HTS HGTS", "HIGHWAY": "HWY", "HILL": "HL", "HILLS": "HLS", "HOLLOW": "HOLW", "ISLAND": "IS ISL", "JR": "JUNIOR", "JUNCTION": "JCT", "KNOLL": "KNL",
    "LAKE": "LK", "LANDING": "LNDG", "LANE": "LN", "MANOR": "MNR", "MEADOW": "MDW", "MEADOWS": "MDWS", "MILL": "ML", "MOUNT": "MT", "MOUNTAIN": "MTN", "PARK": "PK", "PARKWAY": "PKWY PKY", "PLACE": "PL", "PLAZA": "PLZ",
    "POINT": "PT PTE", "RIDGE": "RDG", "RIVER": "RIV RVR", "ROAD": "RD", "SHORE": "SHR", "SHORES": "SHRS", "SPRING": "SPG", "SPRINGS": "SPGS", "SQUARE": "SQ", "ST": "SAINT STREET STR", "STATION": "STA", "STREAM": "STRM",
    "SUMMIT": "SMT", "TERRACE": "TER TERR", "TRACE": "TRCE TRC", "TRAIL": "TRL", "TURNPIKE": "TPKE", "VALLEY": "VLY", "VIEW": "VW", "VILLAGE": "VLG", "VISTA": "VIS", "WELLS": "WLS", "WOODS": "WDS"}
_SHORT = {x: word for word, short in WORDS.items() for x in short.split()}
DIR = {"NORTH": "N", "SOUTH": "S", "EAST": "E", "WEST": "W", "NORTHEAST": "NE", "NORTHWEST": "NW", "SOUTHEAST": "SE", "SOUTHWEST": "SW",
       **{d: d for d in ("N", "S", "E", "W", "NE", "NW", "SE", "SW")}}
UNIT = r"(?:APARTMENTS?|APTS?|UNITS?|STES?|SUITES?|LOT|BLDG|BUILDING|FLOOR|FL|RM|ROOM|SPC|TRLR|#)"
UNITS = (r"\s(?:(?:APARTMENTS?|APTS?|UNITS?|STES?|SUITES?)\s*#?|#)\s*(?:[A-Z0-9]{1,4}\s*(?:&|/|\bAND\b|\bTO\b|\bTHRU\b)\s*#?\s*)+[A-Z0-9]{1,4}\s*$"      # "Units 1 & 2": the whole house, so no unit
         r"|\s(?:APARTMENTS|APTS|UNITS|STES|SUITES)\s*[A-Z0-9]{1,4}\s*-\s*[A-Z0-9]{1,4}\s*$")
ORD = {"FIRST": "1ST", "SECOND": "2ND", "THIRD": "3RD", "FOURTH": "4TH", "FIFTH": "5TH", "SIXTH": "6TH", "SEVENTH": "7TH", "EIGHTH": "8TH", "NINTH": "9TH", "TENTH": "10TH", "ELEVENTH": "11TH", "TWELFTH": "12TH",
       "THIRTEENTH": "13TH", "FOURTEENTH": "14TH", "FIFTEENTH": "15TH", "SIXTEENTH": "16TH", "SEVENTEENTH": "17TH", "EIGHTEENTH": "18TH", "NINETEENTH": "19TH", "TWENTIETH": "20TH"}
_MILE = {n: i for i, n in enumerate("ONE TWO THREE FOUR FIVE SIX SEVEN EIGHT NINE TEN ELEVEN TWELVE THIRTEEN FOURTEEN FIFTEEN SIXTEEN SEVENTEEN EIGHTEEN NINETEEN TWENTY".split(), 1)} | {"THIRTY": 30}
_MILES = re.compile(rf"^((?:(?:{'|'.join(_MILE)}) )+)(?=MILE\b)")                       # SEVEN MILE RD, TWENTY SIX MILE RD
STATES = ("AL AK AZ AR CA CO CT DE DC FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ NM NY NC ND OH OK OR PA RI SC SD TN TX UT VT VA WA WV WI WY").split()
STATE_NAMES = dict(zip(("ALABAMA|ALASKA|ARIZONA|ARKANSAS|CALIFORNIA|COLORADO|CONNECTICUT|DELAWARE|DISTRICT OF COLUMBIA|FLORIDA|GEORGIA|HAWAII|IDAHO|ILLINOIS|INDIANA|IOWA|KANSAS|KENTUCKY|LOUISIANA|MAINE|"
    "MARYLAND|MASSACHUSETTS|MICHIGAN|MINNESOTA|MISSISSIPPI|MISSOURI|MONTANA|NEBRASKA|NEVADA|NEW HAMPSHIRE|NEW JERSEY|NEW MEXICO|NEW YORK|NORTH CAROLINA|NORTH DAKOTA|OHIO|OKLAHOMA|OREGON|PENNSYLVANIA|"
    "RHODE ISLAND|SOUTH CAROLINA|SOUTH DAKOTA|TENNESSEE|TEXAS|UTAH|VERMONT|VIRGINIA|WASHINGTON|WEST VIRGINIA|WISCONSIN|WYOMING").split("|"), STATES))


def squash(s) -> str:
    return re.sub(r"\s+", " ", str("" if s is None else s)).strip()


def upper(s) -> str:
    s = unicodedata.normalize("NFKD", squash(s)).encode("ascii", "ignore").decode()
    return s.upper()


# ------------------------------------------------------------------ addresses
@dataclass(frozen=True)
class Addr:
    number: str = ""
    pre: str = ""
    name: str = ""
    suffix: str = ""
    post: str = ""
    unit: str = ""
    city: str = ""
    state: str = ""
    zip: str = ""
    po_box: str = ""

    @property
    def street(self) -> str:
        if self.po_box:
            return "PO BOX " + self.po_box
        s = " ".join(x for x in (self.number, self.pre, self.name, self.suffix, self.post) if x)
        return s + (" # " + self.unit if self.unit else "")

    @property
    def numbers(self) -> tuple[str, ...]:
        """The house numbers this address answers to. A two-family home is 120-122 on the deed and 120 or 122 on the door. What lies in between is not taken for it.
        Hawaii, Queens and Fair Lawn write a single number with a dash."""
        m = re.fullmatch(r"(\d+)-(\d+)", self.number)
        if not m or self.state == "HI" or self.zip[:3] in ("110", "111", "113", "114", "116") or self.zip == "07410":
            return (self.number,)
        a, b = m.groups()
        b = a[:max(0, len(a) - len(b))] + b                 # 5010-12
        return (a, b) if 0 < int(b) - int(a) <= 100 else (self.number,)

    @property
    def key(self) -> str:
        """The same home always gives the same key, however its address was written."""
        return "|".join((self.street, self.zip or (self.city + " " + self.state).strip()))

    def line(self) -> str:
        tail = " ".join(x for x in (self.state, self.zip) if x)
        return ", ".join(x for x in (self.street, self.city, tail) if x)


_BOX = re.compile(r"(?:\b(?:P\.?\s*O\.?\s*(?:BOX|DRAWER)|POB|POST OFFICE BOX)|^BOX(?=\s*#?\s*\d))\s*#?\s*([A-Z0-9-]+)", re.I)
_WAY = r"(?:HIGHWAY|HWY|ROUTE|RTE|RT|ROAD|RD)"
_ROADS = ((rf"(?:COUNTY|CO|CNTY)(?: TRUNK)? {_WAY}|CR|CTH", "CR"), (rf"(?:STATE|ST|{'|'.join([*STATES, *STATE_NAMES])}) {_WAY}|SR|SH", "SR"), (rf"U ?S {_WAY}|U ?S", "US"), (r"FARM TO MARKET(?: (?:ROAD|RD))?|FM(?: (?:ROAD|RD))?", "FM"),
          (rf"RANCH(?: (?:TO MARKET|{_WAY}))?|RM|RR", "RM"), (rf"(?:PRIVATE|PVT) {_WAY}|PR", "PR"), (rf"(?:TOWNSHIP|TWP) {_WAY}|TWP|TR", "TR"), (r"INTERSTATE|I ?H?", "I"), (r"HIGHWAY|HWY|ROUTE|RTE|RT", "HWY"), (r"ROAD|RD", "RD"))                             # County Road 9 and State Route 9 are two roads
ROAD_KINDS = tuple(kind for _, kind in _ROADS)


def parse_street(s: str) -> Addr:
    t = upper(s)
    if m := _BOX.search(t):
        return Addr(po_box=m.group(1))
    t = re.sub(UNITS, "", re.sub(r"[.,;]", " ", t))
    t = re.sub(r"^\s*(\d{2,})\s*(?:-|&|/|AND\b)\s*(\d{2,})(?=\s)", r"\1-\2", t)             # 211 & 213 Oak St
    unit = ""
    m = re.search(r"(?:\s|^)" + UNIT + r"\s*#?\s*([A-Z0-9-]+)\s*$", t)
    if m and any(x not in DIR for x in t[:m.start()].split()[1:]):                          # and not 1200 N RM 620, a road in Texas
        unit, t = m.group(1), t[:m.start()]
    w = t.split()
    while w and not re.match(r"\d|[NSEW]\d+(?:[NSEW]\d+)?$", w[0]):          # C/O lines, building names. Wisconsin has house numbers like N4808 and N60W13839
        w = w[1:]
    if not w:
        return Addr(name=" ".join(t.split()), unit=unit)
    num = w.pop(0).lstrip("0") or "0"
    if w and re.fullmatch(r"\d/\d", w[0]):
        num += " " + w.pop(0)
    elif w and _two_doors(num, w):                   # 120 122 GROVE AVE: Ohio's rolls write the two numbers of a two-family home side by side
        num = "-".join(sorted({num, w.pop(0)}, key=int))
    w = re.sub(r"\b(\d+)(AVE?|CIR|CT|DR|LN|PL|RD|ST|TER|WAY)\b|([A-Z]{4,})(BLVD|HWY)\b", _unglue, " ".join(w)).split()
    if len(w) > 1 and w[-1] not in SUFFIX and (m := re.fullmatch(r"(?!STE$|STN$)(AVE|BLVD|CIR|CT|DR|LN|PKWY|RD|STR?)([NEW]|[NS][EW])", w[-1])):       # CIRN is Cir N in Adams County
        w[-1:] = m.groups()
    pre = suf = post = ""
    if len(w) > 1 and w[0] in DIR and not (len(w) == 2 and SUFFIX.get(w[1]) in PLAIN):       # "12 North St": North is the name. In "12 N Park" it is Park
        pre = DIR[w.pop(0)]
    if len(w) > 1 and w[-1] in DIR and len(w) > 1:
        post = DIR[w.pop()]
    lettered = len(w) > 2 and w[-2] in ("RD", "ROAD", "AVE", "AVENUE") and re.fullmatch("[A-Z]", w[-1]) and w[-3] not in ("COUNTY", "CO", "CNTY", "CTY", "STATE", "ST", "TOWNSHIP", "TWP", "TOWN", "PRIVATE", "PVT", "ACCESS")       # OAK RD A, and not COUNTY RD A
    if len(w) > 1 and (w[-1] in SUFFIX or w[-1] in LAST):
        suf = SUFFIX.get(w[-1]) or LAST[w[-1]]
        w.pop()
    elif len(w) > 2 and w[-2] in SUFFIX and re.fullmatch(r"[A-Z]?\d*[A-Z]?", w[-1]) and (lettered or w[-2] not in ("HWY", "HIGHWAY", "RT", "RTE", "ROUTE", "CR", "RD", "ROAD", "AVE", "AVENUE", "LOOP")) and not unit:
        unit = w.pop()
        suf = SUFFIX[w.pop()]
    w = [ORD.get(x, x) for x in w]
    name = re.sub(r"[^A-Z0-9' /-]", "", " ".join(w)).replace("'", "").replace("-", " ")
    name = re.sub(r"^0*(\d+)(?=$| (?:AVE?|AVENUE|ST|STREET|CT|COURT|PL|PLACE|TER|TERR|TERRACE|LN|LANE)\b)", _ordinal, name)                       # 134 AVE RD
    name = re.sub(r"\b0+(?=\d+(?:ST|ND|RD|TH)?\b)", "", name)                                   # 05TH ST, LEE RD 0599
    name = _MILES.sub(lambda m: f"{sum(_MILE[x] for x in m.group(1).split())} ", name)
    if not post and (m := re.match(rf"(\d+(?:ST|ND|RD|TH)) ({'|'.join(DIR)})$", name)):          # Tulsa's 194TH EAST AVE is 194 AVE E on the county's list
        name, post = m.group(1), DIR[m.group(2)]
    name = re.sub(r"^(?:DR |REV )?(?:MARTIN (?:LUTHER|L)|M ?L) ?KING(?: JR| JUNIOR)?$|^MLK(?: JR)?$", "MARTIN LUTHER KING", name)
    for pat, kind in _ROADS:
        if m := re.match(rf"(?:{pat})(?: ?(\d+\w?)| ([A-Z]{{1,2}}))$", name):
            name = f"{kind} {m.group(1) or m.group(2)}"
            break
    else:
        name = " ".join(_SHORT.get(x, x) for x in name.split())
    return Addr(num, pre, squash(name), suf, post, unit.lstrip("0"))                                # "Unit 0" is what a listing form writes for none


def _unglue(m) -> str:
    """14CT and 16ST are 14 CT and 16 ST in Broward County, and 21ST is the 21st."""
    n, kind, word, road = m.groups()
    return f"{word} {road}" if word else m.group(0) if _ordinal(m) == m.group(0) else f"{n} {kind}"


def _two_doors(num: str, w: list[str]) -> bool:
    """Is the word behind the house number the house number of the second door? Not in 123 125 AVE NE or 12 14 MILE RD, where it is the street."""
    if not (num.isdigit() and w[0].isdigit() and len(num) == len(w[0]) > 1 and abs(int(num) - int(w[0])) <= 100 and (int(num) - int(w[0])) % 2 == 0):
        return False
    rest = w[1:-1] if w[-1] in DIR else w[1:]
    rest = rest[:-1] if rest and rest[-1] in SUFFIX else rest
    return bool(rest) and rest[0] != "MILE"


def _ordinal(m) -> str:
    n = int(m.group(1))
    if not 0 < n < 400:
        return m.group(1)
    return f"{n}{'TH' if 10 <= n % 100 <= 20 else {1: 'ST', 2: 'ND', 3: 'RD'}.get(n % 10, 'TH')}"


def zip5(z) -> str:
    d = re.sub(r"[^\d-]", "", re.sub(r"\.0+$", "", str("" if z is None else z))).split("-")[0]
    if 0 < len(d) < 5 and len(d) >= 3:
        d = d.zfill(5)
    return d[:5] if len(d) in (5, 9) and int(d or 0) else ""


def state2(s) -> str:
    t = re.sub(r"[^A-Z ]", "", upper(s)).strip()
    return t if t in STATES else STATE_NAMES.get(t, "")


def make_addr(street, city="", state="", zipc="") -> Addr:
    a = parse_street(street)
    c = re.sub(r"[^A-Z0-9 ]", " ", upper(city))
    c = re.sub(r"^(CITY|TOWN|VILLAGE|TOWNSHIP) OF ", "", squash(c))
    c = re.sub(r"^SAINT ", "ST ", re.sub(r"^FORT ", "FT ", re.sub(r"^MOUNT ", "MT ", c)))
    return Addr(a.number, a.pre, a.name, a.suffix, a.post, a.unit, c, state2(state), zip5(zipc), a.po_box)


_NAMED = re.compile(r"[,\s]+(" + "|".join(sorted(STATE_NAMES, key=len, reverse=True)) + r")\.?(?:[,\s]+(\d{5}(?:-?\d{4})?))?\s*$", re.I)


def parse_line(line: str) -> Addr:
    """'12 Oak St, Akron, OH 44306', '12 OAK ST AKRON OH 44306' as many rolls write it, and what people type: no ZIP, or the state in full."""
    t = squash(re.sub(r"\s*[;\r\n]+\s*", ", ", line)).strip(" ,")                    # two lines in one cell of a sheet
    t = re.sub(r"[,\s]+(?:USA|U\.S\.A\.?|United States(?: of America)?)$", "", t, flags=re.I)
    if (m := _NAMED.search(t)) and (m.group(2) or "," in t[:m.start()]):                                             # Ohio 44306. Without a ZIP or a comma it is a street: 12 Virginia
        t = f"{t[:m.start()]}, {STATE_NAMES[upper(m.group(1))]} {m.group(2) or ''}".strip()
    m = re.search(r"[,\s]+([A-Za-z]{2})[.,\s]+(\d{5})(?:-?\d{4})?\s*$", t)
    st, z = (state2(m.group(1)), m.group(2)) if m else ("", "")
    if m and st:
        t = t[:m.start()]
    else:
        z, w = "", t.split()
        m = re.search(r"[,\s]+([A-Za-z]{2})\.?$", t)
        if m and state2(m.group(1)) and ("," in t[:m.start() + 1] or any(upper(x) in SUFFIX for x in w[2:-2])):      # no ZIP: 12 Oak St, Akron, OH
            st, t = state2(m.group(1)), t[:m.start()]
    parts = [p.strip() for p in t.split(",") if p.strip()]
    if len(parts) >= 2:
        return make_addr(" ".join(parts[:-1]), parts[-1], st, z)
    if st:                                           # no commas: the city is what follows the street suffix or the unit
        w = t.split()
        for i in range(len(w) - 1, 1, -1):
            if upper(w[i - 1]).strip(".") in SUFFIX or re.fullmatch(r"(?i)(?:n|s|e|w|ne|nw|se|sw)", w[i - 1]) and i > 2:
                return make_addr(" ".join(w[:i]), " ".join(w[i:]), st, z)
        m = re.match(r"(?i)(p\.?\s*o\.?\s*box\s+\S+)\s+(.+)$", t)
        if m:
            return make_addr(m.group(1), m.group(2), st, z)
    return make_addr(t, "", st, z)


_ANY_STATE = re.compile(r"[\s,]+(" + "|".join(sorted(STATE_NAMES, key=len, reverse=True)) + r"|[A-Z]{2})\.?$", re.I)
_ANY_ZIP = re.compile(r"[\s,]+(\d{5})(?:[- ]?\d{4})?$")
_PLACE = re.compile(r"\D*?[A-Z]{3}\D*[\s,]+[A-Z]{2}[\s,.]+\d{5}(?:-?\d{4})?(?: \d{4})?", re.I)          # AKRON OH 44306
_ENDS = {"ST", "AVE", "RD", "DR", "LN", "CT", "BLVD", "CIR", "PL", "WAY", "TRL", "PKWY", "TER", "HWY", "LOOP", "SQ", "CV", "XING"}      # words that end a street and hardly ever begin the name of a town
_NUMBERED = {"CR", "RD", "ROAD", "HWY", "HIGHWAY", "FM", "RM", "RR", "SH", "SR", "US", "ROUTE", "RTE", "RT", "I", "IH", "INTERSTATE"}         # 12 COUNTY ROAD 39
_UNIT = re.compile(UNIT)
_UNIT_NO = re.compile(r"#?(?:\d[A-Z0-9-]*|[A-Z]\d*|[A-Z]-\d+)")


def _street_end(w: list[str]) -> int:
    """How many words of 12 OAK ST NW APT 4 NEW PARIS are the street? 0 when nothing says so."""
    end = lambda i: i < len(w) and SUFFIX.get(w[i].strip(".")) in _ENDS
    weak = lambda i: w[i] in SUFFIX and i + 1 < len(w) and not any(end(j) for j in range(i + 1, i + 4))            # 12 FOX RUN AKRON, and not 12 FOX RUN RD AKRON
    way = lambda i: i < len(w) and w[i] in DIR
    unit = lambda i: i < len(w) and (w[i][0] == "#" and len(w[i]) > 1 or i + 1 < len(w) and _UNIT.fullmatch(w[i]) and _UNIT_NO.fullmatch(w[i + 1]) is not None)      # APT 4, and not STE GENEVIEVE
    road = lambda i: w[i - 1] in _NUMBERED and re.fullmatch(r"\d+[A-Z]?", w[i]) or len(w[i]) < 3 and (w[i - 1] in ("HWY", "HIGHWAY") or w[i - 1] in ("RD", "ROAD") and w[i - 2] in ("COUNTY", "CO", "CNTY"))      # CR 39, HWY F
    saint = lambda i: w[i] == "ST" and i + 1 < len(w) and not (end(i + 1) or way(i + 1) or unit(i + 1))
    first = 2 if w and re.match(r"[NSEW]?\d", w[0]) else 1                                                                    # the word behind the house number is not the end of the street yet
    for i in range(1, len(w)):
        if i >= first and (end(i) or weak(i)) and not (w[i - 1] in DIR and (end(i + 1) or saint(i) and any(end(j) and w[j] != "ST" for j in (i + 2, i + 3)))) \
                or i > 1 and way(i) and (w[i - 1].isdigit() or i > 2 and w[i] in ("NW", "SW", "SE")) or road(i) or w[i - 1] in ("AVENUE", "AVE") and len(w[i]) == 1:       # OAK ST and neither W COURT ST nor N ST CLAIR AVE, 1400 S in Utah, AVENUE D
            break
        if i > 1 and unit(i):                                                                                      # 12 BROADWAY APT 4
            i -= 1
            break
    else:
        return 0
    i += 1
    while i < len(w) and (end(i) and not saint(i) or road(i) or way(i) and (len(w[i]) < 3 or i + 1 == len(w) or end(i + 1) or way(i + 1) or unit(i + 1))):      # PARK PLACE DR, US HWY 90 E, OAK ST NW. OAK ST WEST SALEM is in West Salem, OAK AVE ST PAUL in St Paul
        i += 1
    return i + (0 if not unit(i) else 1 if w[i][0] == "#" and len(w[i]) > 1 else 2)


def read_line(line: str, town: str = "", state: str = "", zipc: str = "", maybe: str = "") -> Addr:
    """An address as a county's list writes it. town, state and zipc come from the columns the list has for them. Many lists write them into the street line too, or only there: 12 OAK ST AKRON OH 44306.
    maybe: the town that is looked for. It counts only where the line itself ends with it."""
    t = re.sub(r'\s*[;~"|\r\n]+\s*', ", ", str("" if line is None else line))
    t = re.sub(r"(\s*,)+", ",", squash(re.sub(r"\([^)]*\)", " ", t))).strip(" ,")                 # 12 OAK ST (REAR)
    t = re.sub(r"[\s,]+(USA|UNITED STATES( OF AMERICA)?)$", "", t, flags=re.I)
    t = re.sub(r"\b([A-Z]{2})[\s,]+\1(?=$|[\s,]+\d{5})", r"\1", t)                              # LAREDO, TX TX
    t = re.sub(r"[\s,]+0{3,}(-0*)?$", "", t)                                                     # 12 OAK ST, TX 000000
    t = re.sub(r"[\s,]+NONE(?=$|,)|(?<=[A-Z])[\s,]+<?NULL>?(?=$|,)", "", t, flags=re.I)
    if (m := re.match(r"(\d\S*)\s+<?NULL>?\s+([^,]*)", t, re.I)) and set(upper(m.group(2)).split()) - set(SUFFIX):        # 12 NULL OAK ST, but also 12 NULL RD
        t = m.group(1) + " " + t[m.start(2):]
    if (m := re.match(r"(\d\S*\s+[^,]*?[A-Za-z][^,]*?)[\s,]+(?:CITY|TOWN|VILLAGE|TOWNSHIP|TWP|BOROUGH|BORO) OF\s+([^\d,]+)$", t, re.I)):       # 12 OAK ST, CITY OF AKRON
        t, town = m.group(1), town or m.group(2)
    if re.search(r"[A-Za-z]{3}.*[\s,]\d{5}(-?\d{4})?$", zipc):                                 # the column of the ZIP has the town too
        town, zipc = zipc, ""
    if re.search(r"[A-Za-z]{2}[\s,.]+\d{5}(-?\d{4})?$", town):                                # one column with town, state and ZIP
        p = parse_line("1 X ST, " + town)
        town, state, zipc = p.city, state2(state) or p.state, zip5(zipc) or p.zip
    elif (m := re.search(r"[\s,]+([A-Za-z]{2})[\s,]*$", town)) and state2(m.group(1)) and state2(state) in ("", state2(m.group(1))):      # AKRON OH
        town, state = town[:m.start()], m.group(1)
    c, st, z = upper(town), "", ""
    if not c and maybe and re.search(rf"[\s,]{re.escape(upper(maybe))}([\s,]+[A-Z]{{2}}[\s,]+\d{{1,4}}|([\s,]+[A-Z]{{2}})?([\s,]+\d{{5}}(-?\d{{4}})?)?)$", upper(t)):
        c = upper(maybe)
    ends = lambda x: bool(c) and re.search(rf"[\s,]{re.escape(c)}$", upper(x)) is not None
    words = lambda x: upper(x).replace(",", " ").split()
    split = lambda x: 0 < _street_end(words(x)) < len(words(x))                                # a street, and more words behind it
    whole = lambda x: len(words(x)) > 2 and _street_end(words(x)) == len(words(x))
    town = upper(maybe)
    if not c:                                                                                  # a column too short for it: 12 OAK ST OCEAN SHOR. North Miami is not a short North Miami Beach
        n = next((n for n in range(len(town) - 1, max(4, len(town) // 2), -1) if town[n] != " " and re.search(rf"[\s,]{re.escape(town[:n])}$", upper(t)) and whole(t[:-n].strip(" ,"))), 0)
        t, c = (t[:-n].strip(" ,"), town) if n else (t, c)
    if (m := re.search(r"[\s,]+([A-Z]{2})[\s,]+\d{1,4}$", upper(t))) and state2(m.group(1)) == (state2(state) or st or state2(m.group(1))) and ends(t[:m.start()]):
        t = t[:m.end(1)]                                                                        # a column that is too short cuts the ZIP off: 12 OAK ST AKRON OH 44
    is_state = lambda m, x: bool(state2(m.group(1))) and (upper(m.group(1)) not in ("CT", "NE") or ends(x) or "," in m.group(0) or split(x) or re.search(r"\d.*,[^\d,]+$", x) is not None)       # 12 OAK CT and 12 OAK ST NE are streets
    if m := _ANY_ZIP.search(t):
        head = t[:m.start()]
        w, s = upper(head).split(), _ANY_STATE.search(head)
        behind_street = whole(head) and (w[-1] not in _NUMBERED or w[-1] in ("RD", "ROAD") and w[-2] not in ("COUNTY", "CO", "CNTY", "STATE", "PRIVATE"))       # 12 OAK ST 44306, and not 12 COUNTY ROAD 44500
        if s and (is_state(s, head[:s.start()]) or upper(s.group(1)) == "NE" == state2(state)) or m.group(1) == zip5(zipc) or "," in m.group(0) or ends(head) or behind_street or not c and not zip5(zipc) and (split(head) or _BOX.match(head)):
            t, z = head, m.group(1)
    m = _ANY_STATE.search(t)
    if m and (is_state(m, t[:m.start()]) or z and upper(m.group(1)) == "NE" == state2(state)) and (z or state2(m.group(1)) == state2(state) or ends(t[:m.start()]) or "," in m.group(0) or split(t[:m.start()])):
        t, st = t[:m.start()], state2(m.group(1))
    w = upper(t).split()
    if ends(t):
        head = t[:-len(c)]
        w = upper(head).strip(" ,").split()
        if re.search(r"\d\S*\s+\S", head) and (z or st or "," in head[-2:] or whole(head.strip(" ,"))):
            t = head.rstrip(" ,")
    elif (z or st) and "," in t and not re.search(rf"\d|^\s*{UNIT}\b", upper(t.rsplit(",", 1)[1])):                 # the line names the town, under the name of the column or another one
        t, x = (y.strip() for y in t.rsplit(",", 1))
        c = c or upper(x)
    elif (z or st) and not c:
        i = _street_end(w)
        box = _BOX.match(t)
        if box and t[box.end():].strip():
            t, w = t[:box.end()], w[len(t[:box.end()].split()):]
            c = " ".join(w[_street_end(w) if w[0][0].isdigit() else 0:])                         # PO BOX 9 12 OAK ST AKRON
        elif 0 < i < len(w):
            t, c = " ".join(w[:i]), " ".join(w[i:])
    if z or zip5(zipc):
        t = re.sub(rf"(?<=\D)[\s,]+{z or zip5(zipc)}(-?\d{{4}})?$", "", t)                          # 12 OAK ST 44306, AKRON OH 44306
    first = [x.strip() for x in t.split(",")]                                                    # JOE DOE, 2ND FLOOR, 12 OAK ST
    i = next((i for i, x in enumerate(first) if re.match(rf"\d\S*\s+(?!{UNIT}$)\S", upper(x))), 0)
    if i and not re.search(r"\bBOX\b", upper(t)):
        t = ", ".join(first[i:])
    return make_addr(t, c, *((st, z) if st and z else (state2(state) or st, zip5(zipc) or z)))    # what stands behind the town belongs to it, and some lists have another ZIP in the column


def two_lines(first: str, second: str, town: str = "") -> str:
    """One line out of the two that a list has for a mailing address. In many lists one of them has all of it, and the other the street once more or the town."""
    a, b = (re.sub(r"(\s*,)+", ",", re.sub(r'\s*[;~"|]+\s*', ", ", squash(x))).strip(" ,") for x in (first, second))
    if not a or not b:
        return a or b
    for x, y in ((a, b), (b, a)):
        at = y.upper().rfind(x.upper())
        if at >= 0 and re.search(r"\d", x):                                                     # 12 OAK ST, and 12 OAK ST AKRON OH 44306
            rest = y[at + len(x):].strip(" ,")
            return f"{x}, {rest}" if _PLACE.fullmatch(rest) and re.search(r"\d\S*\s+\S|BOX", upper(x)) else y
    return f"{a}, {b}" if _PLACE.fullmatch(b) or town and upper(b).startswith(upper(town)) else f"{a} {b}"


def unit_no(v) -> str:
    """What stands in a list's column for the unit, as the bare number: 1001 for 'Ut 1001' and '# 1001'. Empty for whatever else is written there (REAR, A-D, 0)."""
    t = re.sub(r"^(?:(?:APARTMENT|APT|UNIT|UT|STE|SUITE|CONDO|LOT|NO|SPC|TRLR)\b\.?|#)\s*#?\s*", "", squash(upper(v))).lstrip("0")
    return t if re.fullmatch(r"(?=.*\d)[A-Z0-9][A-Z0-9-]{0,7}|[A-Z]{1,2}", t) else ""


def door(u: str) -> str:
    """The number of a unit in one way of writing: A-5 is A5. 1-204 stays as it is: in building 1, and not the 1204."""
    return re.sub(r"(?<=[A-Z])-(?=\d)|(?<=\d)-(?=[A-Z])", "", u)


def _turned(a: str, b: str) -> bool:
    """Some rolls write 27C for the unit with C27 on its door."""
    m = re.fullmatch(r"(\d+|[A-Z]+)(\d+|[A-Z]+)", a)
    return bool(m) and m[1].isdigit() != m[2].isdigit() and m[2] + m[1] == b


_UNIT_IN = re.compile(r"\b(?:UNIT|APT|UT)\s*(?:NO\b\.?|NUMBER)?\s*#?\s*((?=[A-Z]{0,2}-?\d|[A-Z]\b)[A-Z0-9]+(?:-[A-Z0-9]+)?)\b")
_HOUSE_IN = re.compile(r"\b(?:BLDG|BLD|BUILDING)\s*(?:NO\b\.?)?\s*#?\s*([A-Z]{1,2}|\d{1,3})\b")


def legal_units(v) -> set[str]:
    """The doors a legal description can mean: UNIT 7 BLDG E is 7, E7 or 7E on the door. Nothing where it names several, as in UNIT 12 CONDO APT 121."""
    units = {door(unit_no(x)) for x in _UNIT_IN.findall(upper(v))} - {""}
    if len(units) != 1:
        return set()
    u, house = units.pop(), _HOUSE_IN.search(upper(v))
    h = house[1].lstrip("0") if house else ""
    return {u} | ({f"{h}-{u}"} if h.isdigit() and u.isdigit() else {h + u, u + h} if h else set())


def compare_addr(a: Addr, b: Addr) -> tuple[str, str]:
    """('exact' | 'close' | 'conflict' | 'different' | 'unknown', why). 'close' = the same unless one side left something out."""
    if not (a.street and b.street):
        return "unknown", "one address is empty"
    if a.po_box or b.po_box:
        same = a.po_box == b.po_box and same_place(a, b) is not False
        return ("exact", "same PO box") if same else ("different", "different PO box or a PO box against a street")
    doors = a.number != b.number                             # one record covers both doors of a two-family home, the other names one of them
    if doors and not set(a.numbers) & set(b.numbers):
        return "different", f"house number {a.number or 'missing'} against {b.number or 'missing'}"
    if _bare(a, b):
        b = replace(b, name=a.name, suffix="")
    elif _bare(b, a):
        a = replace(a, name=b.name, suffix="")
    loose = a.name.replace(" ", "") != b.name.replace(" ", "")
    if loose and not _same_road(a.name, b.name):
        return "different", f"street {a.name} against {b.name}"
    if same_place(a, b) is False:
        return "different", "another ZIP and city"
    ways = [(a.pre, b.pre), (a.post, b.post)] if a.pre and b.pre or a.post and b.post else [(a.pre or a.post, b.pre or b.post)]       # 12 N OAK ST and 12 OAK ST N are one home, 12 S 400 E and 12 S 400 W are two
    one, two = door(a.unit), door(b.unit)
    turned = _turned(one, two)
    pairs = [("street type", a.suffix, b.suffix), *(("direction", x, y) for x, y in ways), ("unit", one, one if turned else two)]
    for what, x, y in pairs:
        if x and y and x != y:
            return "conflict", f"{what} {x} against {y}"
    miss = ["kind of road"] * loose + list(dict.fromkeys(w for w, x, y in pairs if x != y))
    if same_place(a, b) is None:
        miss.append("ZIP or city")
    why = [f"{max(a.number, b.number, key=len)} is one building with {min(a.number, b.number, key=len)}"] * doors + [f"unit {a.unit} is also written {b.unit}"] * turned + [", ".join(miss) + " missing on one side"] * bool(miss)
    return ("close", ", ".join(why)) if why else ("exact", "same address")


def _bare(a: Addr, b: Addr) -> bool:
    """Is b from a list that leaves out the kinds of streets? Its 12 PEBBLE CREEK reads like a creek called Pebble, and is Pebble Creek Dr."""
    x, y = a.name.replace(" ", ""), b.name.replace(" ", "")
    return bool(b.suffix) and len(x) > len(y) and x.startswith(y) and SUFFIX.get(x[len(y):]) == b.suffix


def _same_road(a: str, b: str) -> bool:
    """HWY 9 can be State Route 9 or US 9, and RD 9 County Road 9."""
    (x, _, n), (y, _, m) = a.partition(" "), b.partition(" ")
    return n == m and n[:1].isdigit() and any(x != y and {x, y} <= kinds and {x, y} & {"HWY", "RD"} for kinds in ({"HWY", "SR", "US"}, {"RD", "CR"}))


def alike(a: str, b: str) -> bool:
    """Can two street names be one street, spelt in two ways? 12 and COUNTY ROAD 12, GEN SAMPLE and GENERAL SAMPLE."""
    return bool(set(a.split()) & set(b.split())) or SequenceMatcher(None, a, b).ratio() >= 0.5


def same_place(a: Addr, b: Addr):
    if a.state and b.state and a.state != b.state:
        return False
    if a.zip and b.zip:
        return True if a.zip == b.zip or (a.city and a.city == b.city) else False
    if a.city and b.city:
        return a.city == b.city
    return None


# ------------------------------------------------------------------ names
LEGAL = {"LLC": "LLC", "LC": "LLC", "LLP": "LLP", "LLLP": "LLLP", "LP": "LP", "INC": "INC", "INCORPORATED": "INC", "CORP": "CORP", "CORPORATION": "CORP",
         "CO": "CO", "COMPANY": "CO", "LTD": "LTD", "LIMITED": "LTD", "PLLC": "PLLC", "PC": "PC", "PA": "PA"}
_BIZ = (r"\b(L\s?L\s?C|L\s?L\s?P|LLLP|L\s?P|INC|INCORPORATED|CORP|CORPORATION|LTD|LIMITED|COMPANY|PLLC|HOLDINGS?|PROPERTIES|INVESTMENTS?|INVESTORS|VENTURES?|GROUP|PARTNERS(?:HIP)?|ENTERPRISES?|REALTY|"
        r"CAPITAL|ASSOCIATES|ASSOCIATION|ASSN|ASSOC|FUND|BANK|MORTGAGE|LENDING|RENTALS?|HOMES|APARTMENTS|DEVELOPMENT|DEVELOPERS|DEV|BUILDERS|CONSTRUCTION|MANAGEMENT|MGMT|SERVICES|SOLUTIONS|CONDOMINIUMS?|HOA|"
        r"HOMEOWNERS|OWNERS|LAND CO|REAL ESTATE|CREDIT UNION|SAVINGS|NATIONAL|FEDERAL|FARMS?|RANCH|FOUNDATION|CLUB|ACQUISITIONS?|ASSETS?|SOCIETY|COOPERATIVE|INDUSTRIES|HOSPITAL|CEMETERY|INSTITUTE|CONSERVANCY|"
        r"RAILROAD|RAILWAY)\b|(?<=[A-Z]{2} )CO$")
_GOV = (r"\b(CITY OF|COUNTY OF|STATE OF|TOWN OF|VILLAGE OF|TOWNSHIP|COUNTY|BOARD OF|SCHOOLS?|ISD|COLLEGE|UNIVERSITY|HOUSING AUTH\w*|AUTHORITY|AUTH|LAND BANK|UNITED STATES|USA|U S A|DEPT|DEPARTMENT|SECRETARY OF|HUD|"
        r"REDEVELOPMENT|DISTRICT|DIST|COMMISSION|ADMINISTRATION|AGENCY|GOVERNMENT|WILDLIFE)\b")
_CHURCH = r"\b(CHURCH|MINISTR(?:Y|IES)|TEMPLE|SYNAGOGUE|MOSQUE|DIOCESE|PARISH OF|TABERNACLE|CONGREGATION|METHODIST|CATHOLIC|BAPTIST|LUTHERAN|PRESBYTERIAN|ASSEMBLY OF GOD)\b"
_TRUSTEE = r"(?:TRUSTEES?|TRUSTE|TRSTEES?|TRTEES?|TTEES?|TTE|TRS)"
_TRUST = rf"\b(TRUSTS?|{_TRUSTEE}|TRST|TRT|TST|REV(?:OCABLE)?\s+(?:LIVING\s+)?TR|LIVING TR|FAMILY TR|TR|REVTR|RLT|IRREVOCABLE|REVOCABLE|LIVING(?=$)|TR[EU](?=$| [&+]|,)|TRUS(?=$))\b"
_ESTATE = r"\b(ESTATE OF|EST OF|EST|(?<!LIFE )(?<!REAL )ESTATE|HEIRS?(?: OF)?|HRS|DECEASED|DECD|DEC'D)\b"
GEN = {"JR": "JR", "SR": "SR", "II": "II", "III": "III", "IV": "IV", "2ND": "II", "3RD": "III"}
NICK = {}
for grp in ("ROBERT BOB ROB BOBBY ROBBIE BERT", "WILLIAM BILL WILL BILLY WILLIE LIAM", "RICHARD RICK DICK RICH RICKY", "JAMES JIM JIMMY JAMIE", "JOHN JOHNNY JACK JON", "JOSEPH JOE JOEY", "MICHAEL MIKE MICKEY MICK",
            "CHARLES CHARLIE CHUCK CHAS", "THOMAS TOM TOMMY THOS", "CHRISTOPHER CHRIS", "DANIEL DAN DANNY", "MATTHEW MATT", "ANTHONY TONY", "DONALD DON DONNIE", "STEVEN STEVE STEPHEN", "ANDREW ANDY DREW", "KENNETH KEN KENNY",
            "JOSHUA JOSH", "EDWARD ED EDDIE TED NED", "RONALD RON RONNIE", "TIMOTHY TIM", "JEFFREY JEFF GEOFFREY", "GREGORY GREG", "SAMUEL SAM SAMMY", "BENJAMIN BEN", "PATRICK PAT", "ALEXANDER ALEX", "FRANCIS FRANK", "LAWRENCE LARRY LAURENCE",
            "NICHOLAS NICK", "RAYMOND RAY", "GERALD JERRY GERRY", "WALTER WALT", "HENRY HANK HARRY", "PHILLIP PHILIP PHIL", "DAVID DAVE", "ALBERT AL BERT", "FREDERICK FRED FREDDY", "LEONARD LEN LENNY", "ELIZABETH LIZ BETH BETTY LIZZIE ELIZA BETSY",
            "MARGARET PEGGY MAGGIE MEG MARGE", "PATRICIA PAT PATTY TRICIA PATTI", "JENNIFER JEN JENNY", "BARBARA BARB", "SUSAN SUE SUSIE SUZANNE", "KATHERINE KATHY KATE CATHERINE KATIE CATHY KATHRYN", "DEBORAH DEBBIE DEB DEBRA", "REBECCA BECKY",
            "CYNTHIA CINDY", "PAMELA PAM", "VIRGINIA GINNY", "THERESA TERRY TERESA TERI", "DOROTHY DOT DOTTIE", "CHRISTINE CHRIS CHRISTINA TINA", "JUDITH JUDY", "SANDRA SANDY", "KIMBERLY KIM", "VICTORIA VICKI VICKY", "JACQUELINE JACKIE", "ABIGAIL ABBY", "SAMANTHA SAM"):
    names = grp.split()
    for n in names:
        NICK.setdefault(n, set()).update(names)


@dataclass(frozen=True)
class Name:
    first: str = ""
    middle: str = ""
    last: str = ""
    gen: str = ""
    order_known: bool = True      # False when the record could be read First Last or Last First

    def display(self) -> str:
        return " ".join(x.title() if len(x) > 1 and x not in ("II", "III", "IV") else x for x in (self.first, self.middle, self.last, self.gen) if x)


@dataclass
class Party:
    raw: str
    kind: str                     # person | business | trust | estate | government | church | unknown
    people: list = field(default_factory=list)
    business: str = ""            # normalized business name
    care_of: str = ""
    lines: list = field(default_factory=list)     # the owner lines of the roll, when it has more than one


def owner_kind(raw: str) -> str:
    t = re.sub(r"[.,]", "", upper(raw))
    if not t:
        return "unknown"
    if re.search(_GOV, t):
        return "government"
    if re.search(_BIZ, t) and not re.search(r"\b(ESTATE OF|EST OF)\b", t):
        return "trust" if re.search(r"\bTRUST\b", t) and not re.search(r"\b(LLC|INC|CORP|BANK|NATIONAL)\b", t) else "business"
    if re.search(_CHURCH, t) and not (re.match(r"(CHURCH|TEMPLE)\b[, ]+([A-Z]+)( [A-Z]+){0,2}$", t) and t.replace(",", " ").split()[1] in set(NICK) - {"BETH"}):      # Temple John A is a man
        return "church"
    if re.search(_ESTATE, t):
        return "estate"
    if re.search(_TRUST, t):
        return "trust"
    return "person"


def passed(party: Party, who: Name) -> bool:
    """The roll writes "estate" or "heirs" next to this very name, so the person has probably died. Of owners on lines of their own it is only the one it stands with."""
    if party.kind != "estate":
        return False
    parts = [upper(x) for x in party.lines or party.raw.split(";") if x.strip()]
    mine = [x for x in parts if {who.first, who.last} <= set(re.findall(r"[A-Z0-9'-]+", x))] or parts
    return any(re.search(_ESTATE, x) for x in mine)


def biz_key(raw: str) -> str:
    """'Oak Tree Homes, L.L.C.' and 'OAK TREE HOMES LLC' give the same key."""
    t = re.sub(r"\bL\.?\s?L\.?\s?C\b\.?", "LLC", upper(raw))
    t = re.sub(r"\bL\.?\s?P\b\.?", "LP", t)
    t = re.sub(r"&", " AND ", t)
    t = re.sub(r"[^A-Z0-9 ]", "", re.sub(r"[-/]", " ", t))
    w = [LEGAL.get(x, x) for x in t.split()]
    while w and w[0] in ("THE", "A"):
        w = w[1:]
    return " ".join(w)


def biz_core(raw: str) -> str:
    return " ".join(x for x in biz_key(raw).split() if x not in set(LEGAL.values()))


def _fields(t: str) -> tuple[list[list[list[str]]], list[list[str]]]:
    """(the people of one owner field for names.read: split at & and the like, at commas and into words, the JR or III of each piece)"""
    parts, gens = [], []
    for part in re.split(r"\s*(?:&|;|\+|\b(?:AND|OR)\b)\s*", t):
        head, _, more = part.partition("/")
        if "," not in part and len(head.split()) == 1 and more.split() and lean(head.strip()) < 1.5 and lean(head.strip()) <= lean(more.split()[0]):
            part = part.replace("/", ",")                                    # DOE/JOHN A
        for one in part.split("/"):
            pieces, tails = [], []
            for piece in one.split(","):
                w = re.sub(r"[^A-Z0-9 -]", " ", piece.replace("'", "")).split()
                gen = next((GEN[x] for x in w if x in GEN), "")
                w = [x for x in (re.sub(r"[^A-Z-]", "", x).strip("-") for x in w if x not in GEN) if x]
                if w[-1:] == ["LE"] and sum(len(x) > 1 for x in w) > 2:         # a life estate, not Mr. Le
                    w.pop()
                if w:
                    pieces.append(w)
                    tails.append(gen)
                elif gen and pieces:                                         # DOE JOHN, JR
                    tails[-1] = tails[-1] or gen
            if pieces:
                parts.append(pieces)
                gens.append(tails)
    return parts, gens


def last_first(names) -> bool | None:
    """Does a list write Doe Jane or Jane Doe? Its names say it, where there are enough of them. None = nothing says it."""
    return habits(names)[0]


def habits(names) -> tuple[bool | None, str | None]:
    """(last_first, comma) of a list, from many of its owner fields: see names.read."""
    return people_habits([f for f in (_fields(_plain(upper(t)))[0] for t in dict.fromkeys(names) if owner_kind(t) == "person") if f])


_TTEE = rf"(?:AS\s+)?(?:(?:CO|SUCCESSOR)[\s-]+)?(?:{_TRUSTEE}|TRE?)"


def _trustee(t: str, last_first: bool | None) -> tuple[str, bool | None]:
    """The person in the name of a trust, without the trust's own name, which often repeats the last name: "DOE JANE TRUSTEE OF THE DOE FAMILY TRUST",
    "DOE FAMILY TRUST, JANE DOE TRUSTEE". The second value says how that person is written; None = it cannot be told."""
    m, back = re.match(rf"(.*?[A-Z].*?)(,?)\s+{_TTEE}\s+(?:OF|FOR|UNDER)\b(.*)$", t), False
    if m:
        who, own = m.group(1), m.group(3)
    else:
        m, back = re.match(rf"(.*?)\bTRUST\b[\s,;-]+(\S+\s+.+?)(,?)\s+{_TTEE}\s*$", t), True
        if not m:
            return re.sub(rf"\bAS\s+(?={_TTEE}\b)", " ", t), last_first
        who, own = m.group(2), m.group(1)
    w, own = who.replace("&", " ").split(), set(re.findall(r"[A-Z']+", own))
    if "," not in who and len(w) > 1 and (w[0] in own) != (w[-1] in own):     # the word the trust is named after is the last name
        last_first = w[0] in own
    elif "," not in who and (back or m.group(2) == ","):                     # written like a sentence, not like the rest of the roll
        last_first = None
    return who + " TRUSTEE", last_first


_HELD = re.compile(r"(?<![A-Z])[A-Z]/[A-Z](?![A-Z])|\b(?:H&W|AS\b[^&;,]*|(?:OR )?SURV(?:IVORS?|IVORSHIP)?|JTW?ROS|JTW?RS|JT(?: TEN)?|TEN COM|TENANTS?|TIC|TBE|CP/?W?ROS|CP/?RS|CP|W/?ROS|RS|ET\s?ALS?|ET\s?UX|ET\s?VIR|OTHERS|"
                   r"LIFE EST(?:ATE)?|LIFE|RLE|REMAINDERMAN|REM|HUSBAND|WIFE|SPOUSE|WF|HWS?|A (?:SINGLE|MARRIED) (?:MAN|WOMAN|PERSON)|UND(?:IV(?:IDED)?)?|INT(?:EREST)?|MR|MRS|MS|DR|MD|DDS|PHD|ESQ|FKA|AKA|NKA)\b")


def _plain(t: str) -> str:
    """An owner field without the words that say how somebody owns it."""
    t = re.sub(r"\b(?:ET\s?UX|ET\s?VIR)\b(?=\s+[A-Z])", " & ", t)
    t = re.sub(r"((?:^|[&;]\s*)(?:[^\s&;]+\s+){2,}?|(?=[*(]))[*(]*TOD\b[^&;]*", r"\1", t)      # DOE JOHN TOD ROE JANE: Jane gets the home when John dies. But DOE TOD A is a man called Tod
    t = re.sub(r"\((JR|SR|II|III|IV)\)", r" \1 ", t)
    return _HELD.sub(" ", re.sub(r"\(.*?\)|\d+(?:\.\d+)?%|\b\d+/\d+\b", " ", t))


def parse_owner(raw: str, last_first: bool | None = None, comma: str | None = None) -> Party:
    """One owner field from a tax roll. last_first and comma say how that roll writes people (names.read); None = not known."""
    t = upper(raw)
    care = ""
    m = re.search(r"(?:\bC/O|%|\bATTN:?)\s*(.+)$", t)
    if m:
        care, t = m.group(1).strip(), t[:m.start()].strip()
    kind = owner_kind(t)
    p = Party(squash(raw), kind, care_of=care)
    if kind in ("business", "government", "church"):
        p.business = biz_key(t)
        return p
    if kind == "unknown":
        return p
    if kind == "trust":
        p.business = biz_key(t)
        named = re.sub(r"\b(U/?A(?:/?D)?|DTD|DATED|UTD|AGMT)\b.*$", " ", t)
        named, last_first = _trustee(named, last_first)
        for_trustee = re.search(rf"\b(?:{_TRUSTEE}|TRE)\b", named)
        named = re.sub(rf"\b(THE|REVOCABLE|IRREVOCABLE|REV|LIVING|FAMILY|FAM|TRUSTS?|{_TRUSTEE}|TRST|TRT|TST|TR[EU]?|TRUS|REVTR|RLT|DECLARATION OF|SUCCESSOR|CO)\b", " ", named)
        named = squash(re.sub(r"\d[\d/-]*", " ", named))
        if len(named.replace("&", " ").split()) < 2:
            return p
        t = named
        if not for_trustee and "," not in t:
            last_first = None                      # "John A Smith Revocable Trust" and "Smith John A Trust" are both common
    if kind == "estate":
        given = re.search(r"\b(?:ESTATE|EST|HEIRS?) OF\b", t)
        t = re.sub(r"\b(?:OR |AND )?(?:DEVISEES?|LEGATEES?|ASSIGNS)\b", " ", t)
        t = re.sub(r"\b(THE|ESTATE OF|EST OF|EST|HEIRS? OF|HEIRS?|DECEASED|DECD|DEC'D|ESTATE|UNKNOWN|ETAL|ET AL|AND)\b", " ", t)
        if given and "," not in t:
            last_first = None
    parts, gens = _fields(_plain(t))
    for (i, j), first, middle, last, sure in read(parts, last_first, comma) if parts else []:
        n = Name(first, middle, last, next(filter(None, gens[i]), "") if j is None else gens[i][j], sure)
        if j is not None:
            gens[i][j] = ""                                                  # DOE JOHN JR ROE JANE: one JR for one person
        if n not in p.people:
            p.people.append(n)
    if not p.people and kind == "person":
        p.kind = "unknown"
    return p


