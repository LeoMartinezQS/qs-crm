"""Parcel layers that counties and states publish as open ArcGIS services.

classify() works out which column is the owner, the mailing address, the parcel number and so on.
probe()    checks a layer against one county: does it hold most of the county, is the owner filled in, does an address search give the same owner back.
find()     looks a property up by address, parcel number, owner name or map point.
Used by the engine and by tools/discover.py, so what was tested is what runs."""
from __future__ import annotations

import re
from dataclasses import replace
from datetime import date, datetime, timedelta, timezone

from ..net import Client, SourceError
from ..text import DIR, ORD, ROAD_KINDS, SUFFIX, WORDS, Addr, compare_addr, door, legal_units, parse_street, read_line, same_place, squash, two_lines, unit_no, upper, zip5

R = lambda p: re.compile(p, re.I)
BAD_OWNER = R(r"ADD|ADR|CITY|STATE|_ST$|ZIP|TYPE|CODE|CD$|PCT|PERC|DATE|DT$|CARE|C_?O$|NUM|(?<!R)ID$|SHIP|OCC|PHONE|EMAIL|CLASS|FLAG|COUNT|LINK|URL|YEAR|AGENCY|MANAG|INTEREST|PREV|PRIOR|OLD|CNTRY|COUNTRY|STREET|UNIT|STATUS|LAST$|FIRST$|MAIL")
COLS = {  # what -> (names that fit best first, names that never fit)
    "owner": (["^OWNER_?NAME_?1?$", "^OWNE?R?_?NA?ME?_?1?$", "^OWNER_?1?$", "^OWN_?1?$", "^OWNER_?FULL", "^(CUR|CURRENT|PRIMARY|DEED|DEEDED|TAX|LEGAL|PARCEL|PROP|PROPERTY|FULL)_?OWNER", "^OWN.*NAME", "OWNER.*LINE_?1", "OWNER", "^OWN", "TAXPAYER.*NAME", "^TAX_?PAYER_?1?$", "DEED_?HOLDER", "^GRANTEE$", "^NAME_?1$"], BAD_OWNER),
    "owner2": (["^OWNER_?NAME_?2$", "^OWNE?R?_?NA?ME?_?2$", "^OWNER_?2$", "^OWN_?2$", "OWNER.*LINE_?2", "^NAME_?2$", "CO_?OWNER"], R(r"ADD|ADR|CITY|STATE|ZIP|TYPE|CODE|DATE|MAIL")),
    "apn": (["^PARCEL_?ID$", "^PARCELNO$", "^PARCEL_?(NO|NUM|NUMBER|NBR|NUMB)$", "^APN$", "^PIN$", "^PID$", "^PARID$", "^PARCEL$", "^PIN_?NUM", "^GPIN$", "^PARNO$", "^PCN$", "^FOLIO", "^STRAP$", "^TAX_?ID", "^TAX_?MAP", "^MAP_?ID$", "^ACCOUNT", "^PROP_?ID$", "^GEO_?ID$", "PARCEL.*(ID|NO|NUM)", "^AIN$", "^UPI$", "^REID$", "^SBL$"], R(r"OBJECT|GLOBAL|PARENT|OLD|SHAPE")),
    "site": (["^SITE_?ADD", "^SITEADRESS$", "^SITUS_?(FULL|ADD)", "^SITUS$", "^SITUS_?1$", "^PHY_?ADD", "^PHYS.*ADD", "^PROP.*(ADD|ADR)", "^PROPERTY_?LOC", "^PROP_?LOC", "^LOC(ATION)?_?(ADD|ADR)", "^LOCATION$", "^PARCEL_?ADD", "^FULL_?(ADD|ADR|SITUS)", "^STREET_?ADD", "^ST_?ADD", "SITUS.*(ADD|ADR|ST)", "SITE.*(ADD|ADR)", "^E911", "^HOUSE_?ADD", "^ADDRESS_?1?$", "^ADDR$", "^PADDR"], R(r"MAIL|OWN|BILL|TAXPAY|POST|PSTL|CITY|ZIP|STATE|NUM$|_NO$|UNIT|CSZ|LINE_?2|ADD.*2$|DIR|SUF|TYPE|CONF|ID$")),
    "site_city": (["^SITE_?CITY", "^SITUS_?CITY", "^PHY_?CITY", "^PROP_?.*CITY", "^LOC_?CITY", "^SCITY$", "^P_?CITY$"], R(r"MAIL|OWN|PSTL|ZIP|CODE")),
    "site_zip": (["^SITE_?ZIP", "^SITUS_?ZIP", "^PHY_?ZIP", "^PROP_?.*ZIP", "^LOC_?ZIP", "^SZIP$", "^P_?ZIP$"], R(r"MAIL|OWN|PSTL")),
    "num": (["^SITUS_?(ST_?)?(NUM|NO|NBR|HOUSE)", "^SITE_?(ST_?)?(NUM|NO|NBR)", "^(ST|STREET|HOUSE|ADDR?|ADDRESS|PROP_?ST|LOC_?ST|PROP_?STREET)_?(NUM|NO|NUMBER|NBR|NUMB)$", "^HSE_?(NO|NUM)", "^STNO$", "^LOC_?NUM", "^SADD_?NO$", "^HOUSENO"], R(r"MAIL|OWN|BILL")),
    "street": (["^SITUS_?(ST|STREET)(_?NAME|_?NM)?$", "^SITE_?(ST|STREET)(_?NAME)?$", "^(PROP_?|LOC_?)?(ST|STREET|ROAD|RD)_?(NAME|NM)$", "^ST_?NAME", "^STNAME", "^STREET$", "^SSTREET"], R(r"MAIL|OWN|BILL|SUF|TYPE|DIR")),
    "mail": (["^(OWNER_?)?MAIL(ING)?_?(ADD?R?(ESS)?|ADR)(ESS)?_?(LINE)?_?1?$", "^PSTLADDRESS$", "^PSTLADRESS$", "^MAIL_?ST(REET)?$", "^OWN(ER|R)?_?(ADD?R?(ESS)?|ADR)(ESS)?_?(LINE)?_?1?$", "^MAIL.*(ADD|ADR).*1$", "^OWN.*(ADD|ADR).*1$", "^TAX.*(ADD|ADR).*1?$", "^BILL.*(ADD|ADR)", "MAIL.*(ADD|ADR|STREET)", "OWN.*(ADD|ADR|STREET)", "^MAIL_?1$", "^MAILING$"], R(r"CITY|ZIP|STATE|(_|S)2$|_?3$|CSZ|NAME|DATE|TYPE|UNIT|CNTRY|COUNTRY|ADD?R?E?S?S?2")),
    "mail2": (["^MAIL.*(ADD|ADR|LINE).*2$", "^OWN.*(ADD|ADR).*2$", "^PSTL.*2$", "^MAIL_?2$"], R(r"CITY|ZIP|STATE|NAME")),
    "mail_city": (["MAIL.*CITY$", "^PSTLCITY$", "OWN.*CITY$", "TAX.*CITY$", "BILL.*CITY$", "^MCITY$", "^M_?CITY$", "MAIL.*CSZ|CITY_?ST_?ZIP|OWN.*CSZ"], R(r"SITE|SITUS|PROP|LOC|CODE")),
    "mail_state": (["MAIL.*(STATE|_ST)$", "^PSTLSTATE$", "OWN.*(STATE|_ST)$", "TAX.*STATE$", "BILL.*STATE$", "^MSTATE$", "^M_?STATE$", "^MAILST$"], R(r"SITE|SITUS|PROP|ESTATE|STREET|STATUS")),
    "mail_zip": (["MAIL.*ZIP(_?CODE|5|_?1)?$", "^PSTLZIP5?$", "OWN.*ZIP(_?CODE|_?CD|5|_?1)?$", "TAX.*ZIP", "BILL.*ZIP", "^MZIP$", "^M_?ZIP$"], R(r"SITE|SITUS|PROP|ZIP_?4|EXT")),
    "use": (["^(LAND|PROP|PROPERTY|PARCEL)_?USE_?(DESC|DESCR|DESCRIPTION|TYPE)", "^USE_?(DESC|DESCR|TYPE)", "^USEDSCRP$", "^PROP(ERTY)?_?(TYPE|CLASS)", "^LAND_?USE", "^USE_?(CODE|CD)", "^CLASS_?(DESC|DSCRP|CODE|CD)?$", "^LUC", "^PARUSEDESC$", "^USECD$"], None),
    "assessed": (["^(TOTAL|TOT|CNT|CUR|CURR|CURRENT)?_?(ASSESSED|ASSD|ASD|ASMT|ASSESS|ASSMT|ASMNT)_?(VAL|VALUE|TOTAL|TOT)$", "^CNTASSDVAL$", "ASSE?SS?.*(TOTAL|TOT|VAL)", "^TOTAL_?(ASSD|ASSESS)", "^AV$", "^TOT_?AV"], R(r"LAND|BLD|IMP|YEAR|DATE|PRIOR|PREV|SCHOOL|EXEMPT")),
    "market": (["^(TOTAL|TOT|CUR|CURR|FULL|EST|JUST|JV|CNT)?_?(MARKET|MKT|APPR|APPRAISED|JUST|FAIR.*)_?(VAL|VALUE|TOTAL|TOT)?$", "MARKET.*VAL|MKT.*VAL|APPR.*VAL|JUST.*VAL", "^JV$"], R(r"LAND|BLD|IMP|YEAR|DATE|PRIOR|PREV|AREA|BY$|ER$")),
    "sale_date": (["^(LAST_?|LATEST_?|MOST_?RECENT_?)?SALE_?(DATE|DT)_?1?$", "^SALE_?1?_?DATE", "^DEED_?(DATE|DT)$", "^(LAST_?)?TRANS(FER)?_?DATE", "^DATE_?SOLD", "SALE.*DATE|DATE.*SALE", "DEED.*DATE", "^SALEDT"], R(r"PRIOR|PREV|2|3")),
    "sale_price": (["^(LAST_?|LATEST_?)?SALE_?(PRICE|PRC|AMT|AMOUNT|VAL|VALUE)_?1?$", "SALE.*(PRICE|PRC|AMT|AMOUNT)", "^SALESP", "^CONSIDERATION$"], R(r"PRIOR|PREV|2|3|DATE")),
    "deed": (["^DEED_?(BOOK|BK|REF|INST|DOC)", "^(INSTRUMENT|INSTR|DOC)_?(NO|NUM|NUMBER)", "^BOOK_?PAGE", "^OR_?BK"], R(r"DATE|DT")),
    "deed_page": (["^DEED_?(PAGE|PG)", "^OR_?PG"], None),
    "year_built": (["^(YEAR|YR)_?(BUILT|BLT|BLD)", "^RESYRBLT$", "^ACT_?YR", "^EFF_?YR"], None),
    "sqft": (["^(BLDG|BUILDING|LIVING|LIV|HEATED|TOTAL_?LIV|GROSS_?LIV|FIN|RES)_?(AREA|SQ_?FT|SF|SQFT)", "^SQ_?(FT|FEET)$", "^RESFLRAREA$", "^TOT_?LVG", "^HEATED"], R(r"LAND|LOT|PRICE")),
    "acres": (["^(CALC_?|DEED_?|GIS_?|TOTAL_?|TAX_?|LEGAL_?)?ACRE(S|AGE)?$", "ACRE"], R(r"VAL|PRICE")),
    "legal": (["^LEGAL_?(DESC|DESCR|DESCRIPTION|1)?_?1?$", "^LGL"], R(r"ACRE|DATE")),
    "county": (["^(COUNTY|CNTY|CO|CNTY)_?(NAME|NM|NAM)$", "^COUNTY$", "^CONAME$", "^CNTYNAME$"], None),
    "asof": (["^FY$", "^(FISCAL|GL|GRAND_?LIST)_?(YEAR|YR)$", "^(LAST_?|DATE_?)?(UPDATE|UPDATED|EDIT|EDITED|MODIFIED|REVISED)_?(DATE|DT|ON)?$", "^SOURCE_?DATE", "^SOURCEDATX$", "^TAX_?(YEAR|YR)$", "^ROLL_?(YEAR|YR)$", "^ASMNT_?YR$", "^(ASSESS|ASMT|APPR).*(YEAR|YR)$", "^YEAR$"], None),
    "delinquent": (["DELINQ", "^TAX_?SALE", "BACK_?TAX", "TAXES_?(DUE|OWED)"], R(r"DATE")),
    "homestead": (["HOMESTEAD|HMSTD|HX_?FLAG|^OWNER_?OCC"], R(r"VAL|AMT")),
}
_COLS = {k: ([R(x) for x in good], bad) for k, (good, bad) in COLS.items()}
RESTRICTED = R(r"not\s+(?:be\s+)?(?:for|used for|permitted for)\s+(?:any\s+)?commercial|non-?commercial|commercial (?:use|purposes?) (?:is |are )?(?:strictly )?prohibited|may not be (?:re)?distributed|not (?:be )?(?:re)?(?:sold|distributed)|internal use only|"
               r"no (?:part|portion).{0,80}(?:reproduced|copied)|license agreement|written (?:consent|permission|authorization)|by-nc|solicit|"
               r"licen[sc]ed (?:data )?product|no other use is|not authori[sz]ed for use|(?:authori[sz]ed|official|county|cadastral|project|project team) use only|(?:layer|data|service) is for internal use|"
               r"without the consent|sales lead|secondary distribution")
# Parcel lists that are sold. Now and then somebody who bought one puts it online, and that gives nobody else the right to use it. No line of their terms says so, but the names of their columns do
SOLD = {"Regrid": R(r"parcelnumb\w*|mail_state2|state2|ll_[a-z_]+|lbcs_[a-z_]+|qoz|qoz_tract|usps_vacan\w*|recrdarea\w*|padus_\w+|cdl_\w+|mail_addst\w*|original_a\w*|unmodified_owner"),
        "ReportAll": R(r"robust_id|muni_name|census_pla\w*|addr_stree\w*|addr_str_\d|mail_recip\w*|mail_usps\w*|county_lin\w*|land_cover|crop_cover|usps_resid\w*|acreage_(ca|ad)\w*"),
        "LightBox": R(r"(parcel|assessment)_lid|(unique_)?parcel_ap\w|taxapn|use_code_[ms]\w*|aggr_\w+|cal_acreage|mail_crrt|avm_value|val_trans|date_trans|owner_all|locat_id|b_l_ratio")}
OPEN = R(r"creative ?commons|public domain|open ?data|cc0|cc-?by(?!-?nc)|no restrictions?|odbl|freely")


def tidy(name) -> str:
    """A name some lists put together from several columns, without the commas the empty ones left behind."""
    return re.sub(r"\s*,(\s*,)+", ",", re.sub(r"&\s*,", "&", squash(name))).strip(" ,&")


NO_OWNER = R(r"^(UNAVAILABLE|UNKNOWN|NOT AVAILABLE|CONFIDENTIAL(/.*)?|UNDEFINED(:.*)?|PENDING RESEARCH|MASTER DEED.*|REDACTED|PRIVATE|WITHHELD|N/?A|NONE|NULL|OWNER|CURRENT OWNER|NAME WITHHELD.*|SEE COUNTY.*|\*+|X+|-+|0)( OWNER)?$")
HALL = R(r"\bCOMMON (AREA|ELEMENT|LAND|GROUND)|\bMASTER DEED|\b(ASSO|ASSN|ASSOC|ASSOCIATION|HOA|COA)\b|\b(UNIT|HOME|CONDO\w*) ?OWNERS|\bCONDO\w* TR(UST)?\b")                    # who owns the land and the halls of a building with condos


def classify(fields: list[dict]) -> dict[str, str]:
    """fields = a layer's own field list. Gives {what: column}."""
    strs = [f["name"] for f in fields if f.get("type") == "esriFieldTypeString"]
    alls = [f["name"] for f in fields if f.get("type") not in ("esriFieldTypeOID", "esriFieldTypeGeometry", "esriFieldTypeGlobalID")]
    out, used = {}, set()
    for what, (good, bad) in _COLS.items():
        pool = strs if what in ("owner", "owner2", "site", "street", "mail", "mail2", "mail_city", "mail_state", "site_city", "legal", "county") else alls
        for rx in good:
            hit = next((n for n in pool if n not in used and rx.search(n.split(".")[-1]) and not (bad and bad.search(n.split(".")[-1]))), None)
            if hit:
                out[what] = hit
                used.add(hit)
                break
    return out


def license_of(text: str) -> tuple[str, str]:
    """(open | public | restricted, the words themselves). 'public' = published for everyone with no stated limit on use."""
    t = squash(re.sub(r"<[^>]+>|&nbsp;", " ", text or ""))
    m = RESTRICTED.search(t)
    if m:
        return "restricted", t[max(0, m.start() - 120):m.end() + 160]
    return ("open" if OPEN.search(t) else "public"), t[:400]


def sold(names) -> str:
    """The product that is sold with these columns, or nothing."""
    n = {str(x).split(".")[-1].lower() for x in names}
    return "Regrid" if {"parcelnumb", "saddno"} <= n else next((k for k, rx in SOLD.items() if sum(bool(rx.fullmatch(x)) for x in n) >= 4), "")


def q(v: str) -> str:
    return str(v).replace("'", "''")


class Layer:
    """One parcel layer. spec = {url, cols: {what: column}, last_first, where, oid, max}. A column can be a list of columns that make up one line together.
    join = {url, on, cols}: the owners stand in a table of their own (Honolulu), tied to the homes by the parcel number in the column on."""

    def __init__(self, spec: dict, client: Client):
        self.s, self.c, self.own = spec, spec["cols"], None
        self.http = client
        self.url = spec["url"].rstrip("/")
        if j := spec.get("join"):
            self.own = Layer({"url": j["url"], "cols": {**j["cols"], "key": j["on"]}, "all_fields": spec.get("all_fields")}, client)

    def fields(self) -> list[str]:
        """The columns this list is asked for."""
        away = self.own.c if self.own else {}
        cols = [v for k, v in self.c.items() if k not in away] + [away.get("key"), self.s.get("mail_lines")]
        return list(dict.fromkeys(c for col in cols if col for c in (col if isinstance(col, list) else [col])))

    def query(self, where="1=1", *, geom=None, count=False, n=25, offset=None, shape=False, timeout=None, tries=3):
        if self.s.get("where"):
            where = f"({where}) AND ({self.s['where']})"
        p = {"f": "json", "where": where, "returnGeometry": "false"}
        if count:
            p["returnCountOnly"] = "true"
        else:
            p.update(outFields="*" if self.s.get("all_fields") else ",".join(self.fields()), resultRecordCount=n)
            if offset is not None:
                p["resultOffset"] = offset
            if shape:
                p["returnCentroid"] = "true"
                p["outSR"] = "4326"
        p.update(geom or {})
        j = self.http.json(self.url + "/query", p, timeout=timeout, tries=tries)
        if not isinstance(j, dict) or ("count" if count else "features") not in j:
            raise SourceError("bad", f"{self.url.split('/')[2]} did not answer with a list")
        if count:
            return j.get("count", 0)
        rows = [f.get("attributes") or {} for f in j.get("features", [])]
        if self.own:
            key, more = self.s["join"]["on"], {}
            ids = list(dict.fromkeys(str(r[key]) for r in rows if r.get(key)))
            for i in range(0, len(ids), 50):
                for r in self.own.query(self._among(ids[i:i + 50]), n=500, timeout=timeout, tries=tries):
                    more.setdefault(str(r[key]), r)
            rows = [{**more.get(str(r.get(key)), {}), **r} for r in rows]
        return rows

    def _among(self, ids: list[str]) -> str:
        return f"{self.s['join']['on']} IN (" + ", ".join(f"'{q(x)}'" for x in ids) + ")"

    def get(self, row: dict, what: str) -> str:
        def cell(col):
            v = row.get(col)
            if v is None:
                v = next((x for k, x in row.items() if k.lower() == col.lower()), None)
            return "" if v is None else squash(v)
        col = self.c.get(what)
        return squash(" ".join(map(cell, col))) if isinstance(col, list) else cell(col) if col else ""

    def owner(self, row: dict) -> str:
        """The owner as one text. Some lists keep the last and the first name in two columns."""
        last, first = self.get(row, "owner"), self.get(row, "owner_first")
        return f"{last}, {first}" if last and first else last

    @property
    def town(self) -> bool:
        """Does this list say in which town a home is? Where it does not, 12 Oak St can be the Oak St of another town in the same county."""
        return self.s.get("town", bool(self.c.get("site_city") or self.c.get("site_zip") or self.s.get("home_city")))

    def site(self, row: dict, maybe: str = "") -> Addr:
        """Where the home is. maybe: the town that is looked for, which some lists write behind the street without a column for it."""
        st = self.s.get("state", "")
        street = self.get(row, "site")
        if self.s.get("num_last"):                                                                              # CEDAR ST 120
            street = re.sub(r"^(\D.*\S)\s+(\d+)$", r"\2 \1", street)
        if (not street or not re.match(r"^\s*(?:\d|[NSEW]\d+(?:[NSEW]\d+)?\s)", street)) and self.c.get("street"):       # S66W14584 JANESVILLE RD is a whole address in Wisconsin
            num, road, kind = re.sub(r"^0+(?=\d)|\.0+$", "", self.get(row, "num")), self.get(row, "street"), self.get(row, "type")
            if " " in road and upper(kind) in SUFFIX and SUFFIX.get(upper(road.split()[-1])) == SUFFIX[upper(kind)]:                 # OAK ST and then ST once more
                kind = ""
            street = " ".join(x for x in (num, self.get(row, "dir"), road, kind, self.get(row, "post")) if x and x != "0")
        a = read_line(street, self.get(row, "site_city") or self.s.get("home_city", ""), st, self.get(row, "site_zip"), maybe)
        if a.name and not a.suffix and a.name.split()[0] not in ROAD_KINDS:                                      # the whole address leaves out the kind of street, which has its own column
            a = replace(a, suffix=SUFFIX.get(upper(self.get(row, "type")), ""))
        if a.name and not (a.pre or a.post):
            a = replace(a, pre=DIR.get(upper(self.get(row, "dir")), ""), post=DIR.get(upper(self.get(row, "post")), ""))
        return a if a.unit else replace(a, unit=unit_no(self.get(row, "unit")))

    # -------------------------------------------------------------- searches
    @staticmethod
    def box(lat: float, lon: float, d: float) -> dict:
        """Everything within d degrees of a map point. 0.01 is about 1.1 km."""
        return {"geometry": f"{lon - d * 1.3:.6f},{lat - d:.6f},{lon + d * 1.3:.6f},{lat + d:.6f}", "geometryType": "esriGeometryEnvelope", "inSR": "4326", "spatialRel": "esriSpatialRelIntersects"}

    @staticmethod
    def _like(col: str, a: Addr, start: str = "", end: str = "") -> str:
        """The question for lines that begin with start, end with end and hold the word that says most about the street, in the ways lists write it."""
        words = [w for w in a.name.split() if w not in ROAD_KINDS] or [a.name]
        word = max((w for w in words if w not in WORDS), key=len, default="")
        kind = max((w for w in words if w in WORDS), key=len, default="")
        short = [kind, *WORDS.get(kind, "").split()]
        if a.name.startswith("MARTIN LUTHER KING"):                                     # M L KING, MLK
            ways = ["%M%L%K%"]
        elif re.fullmatch(r"\d+(ST|ND|RD|TH)", word):                                   # 5 ST, 5TH ST and FIFTH ST
            ways = [f"%{x}%" for x in (word[:-2], *(x for x, n in ORD.items() if n == word))]
        elif len(word) > 4:                                                             # LAKEVIEW and LAKE VIEW, OBRIEN and O'BRIEN, MCDONALD and MC DONALD, KINGS and KING'S
            ways = [f"%{word[0]}%{word[1]}%" + re.sub("S$", "%S", word[-3:]) + "%"]
        elif len(word) == 1 and word == words[-1] and not word.isdigit():               # AVENUE Z and AVE Z, N ST and 'N' ST
            front = f"%{'%'.join(min(short, key=len))}%" if kind else "%"
            ways = [f"{front} {word}", f"{front} {word} %", f"{front}'{word}'%", f'{front}"{word}"%', *([] if kind else [word, f"{word} %"])]
        elif len(word) > 2 or word.isdigit() or not kind:
            ways = [f"%{word}%"]
        else:                                                                           # VALLEY VIEW and VLY VW
            ways = [f"%{x}%" for x in short if not any(y != x and y in x for y in short)]
        return " OR ".join(f"UPPER({col}) LIKE '{start}{q(w)}{end}'" for w in ways)

    def _tower(self, rows: list[dict], a: Addr, ask, full: int) -> list[dict]:
        """A list gives a part of a tower with hundreds of homes, and the one that is looked for may not be in it: then it is asked for this one too, by its number in the address, in its own column or where its owner gets mail."""
        no, ways = re.search(r"\d+", a.unit), []
        for what in ("site", "unit", "mail"):
            if no and self.c.get(what) and not (self.own and what in self.own.c):
                ways.append(f"UPPER({self.c[what]}) LIKE '{'' if what == 'unit' else q(a.number) + ' '}%{no[0]}%'")
        if len(rows) < full or not ways:
            return rows
        try:
            return rows + [r for r in ask(" OR ".join(ways)) if r not in rows]
        except SourceError:
            return rows

    def by_address(self, a: Addr, geom: dict | None = None) -> list[dict]:
        """geom: only homes that lie there (see box)."""
        if not a.number or not a.name:
            return []
        rows, doors = [], [q(n) for n in a.numbers]
        if self.c.get("site") and self.s.get("num_last"):                               # num_last: CEDAR ST 120
            rows = self.query(" OR ".join(self._like(self.c["site"], a, end=" " + n) for n in doors), geom=geom, n=200)
        elif self.c.get("site"):
            s = self.c["site"]
            like = lambda pats: " OR ".join(self._like(s, a, x) for x in pats)
            ask = lambda pats, **k: self.query(like(pats), geom=geom, n=200, **k)
            here = [n + x for n in doors for x in " -/&"]                               # 120 CEDAR ST, and both doors of a two-family home: 120 122, 120-122, 120/122, 120& 122
            rows = self._tower(ask(here), a, lambda one: self.query(f"({like(here)}) AND ({one})", geom=geom, n=200), 100)
            if not rows and self.s.get("padded"):
                rows = ask(["%" + n + " " for n in doors])
            if not rows and not self.s.get("statewide"):                                # its second door is in the middle of the line, which is slow to look for: once, and not for long
                try:
                    rows = ask(["%" + x + doors[-1] + " " for x in " -/&"], timeout=10, tries=1)
                except SourceError:                                                     # the first question was answered, so the county works. The map point is asked next
                    rows = []
        if not rows and self.c.get("street") and self.c.get("num"):
            quote, pad = self.s.get("num_is_text", True), self.s.get("num_pad") or 0          # num_pad: 6 where 120 is written 000120, -6 where blanks stand in front of it
            num = ", ".join(f"'{n.zfill(pad) if pad > 0 else n.rjust(-pad)}'" if quote else n for n in doors if quote or n.isdigit()) or "0"
            here = f"{self.c['num']} IN ({num}) AND ({self._like(self.c['street'], a)})"
            rows = self._tower(self.query(here, geom=geom, n=200), a, lambda one: self.query(f"{here} AND ({one})", geom=geom, n=200), 100)
        return rows

    def by_mail(self, a: Addr, geom: dict) -> list[dict]:
        """The parcels in a place whose tax bill goes to this address."""
        col = self.c.get("mail")
        if not col or self.own or not a.number or not a.name:
            return []
        rows = self.query(" OR ".join(self._like(col, a, q(n) + " ") for n in a.numbers), geom=geom, n=50)
        return [r for r in rows if (m := self.record(r)["mail"]) and compare_addr(m, a)[0] in ("exact", "close")]

    def by_apn(self, apn: str) -> list[dict]:
        col = self.c.get("apn")
        if not col:
            return []
        rows = self.query(f"{col} = '{q(apn)}'", n=10) if not self.s.get("apn_is_number") else self.query(f"{col} = {re.sub(r'[^0-9]', '', apn) or 0}", n=10)
        bare = re.sub(r"[^A-Za-z0-9]", "", apn)
        if not rows and bare != apn and not self.s.get("apn_is_number"):
            rows = self.query(f"{col} = '{q(bare)}'", n=10)
        return rows

    def by_owner(self, name: str, n: int = 100) -> list[dict]:
        cols = [self.c[k] for k in ("owner", "owner_first") if self.c.get(k)]
        words = [w for w in re.sub(r"[^A-Z0-9 ]", " ", upper(name)).split() if len(w) > 1 and w not in ("LLC", "INC", "THE", "AND", "TRUST")][:4]
        if not cols or not words:
            return []
        rows = (self.own or self).query(" AND ".join("(" + " OR ".join(f"UPPER({c}) LIKE '%{q(w)}%'" for c in cols) + ")" for w in words), n=n)
        return self.query(self._among([str(r[self.s["join"]["on"]]) for r in rows]), n=n) if self.own and rows else rows

    def by_point(self, lat: float, lon: float) -> list[dict]:
        return self.query(geom={"geometry": f"{lon},{lat}", "geometryType": "esriGeometryPoint", "inSR": "4326", "spatialRel": "esriSpatialRelIntersects"}, n=10)

    def around(self, lat: float, lon: float, a: Addr) -> list[dict]:
        """Every parcel within about 140 metres of a map point. For whole-state layers of millions of rows, where a search by address text takes a minute and a search by place a second.
        Which of them is the home is still decided by its address, never by the point."""
        box = self.box(lat, lon, 0.0013)
        rows = self.query(geom=box, n=500, timeout=60)
        if len(rows) >= 500 and self.c.get("site") and a.number:      # a tower with hundreds of units: only those with this house number
            here = f"{self.c['site']} LIKE '{q(a.number)} %'"
            rows = self._tower(self.query(here, geom=box, n=500, timeout=60), a, lambda one: self.query(f"{here} AND ({one})", geom=box, n=500, timeout=60), 500)
        return rows

    def record(self, row: dict) -> dict:
        """The row in the engine's own words. Nothing is guessed: what the county did not fill in stays empty."""
        g = lambda k: self.get(row, k)
        own = [x for x in (tidy(self.owner(row)), tidy(g("owner2"))) if x and not NO_OWNER.match(x.upper())]
        mail_street, mail_city = two_lines(g("mail"), g("mail2"), g("mail_city")), g("mail_city")
        if self.s.get("mail_lines"):                       # loose lines, the last one filled is city, state and ZIP
            ls = [x for x in (squash(row.get(c)) for c in self.s["mail_lines"]) if x and not re.match(r"C/O|%|ATTN", x, re.I)]
            mail_street, mail_city = (ls[-2], ls[-1]) if len(ls) > 1 else ("", "")
        mail = read_line(mail_street, mail_city, g("mail_state"), g("mail_zip"))
        return {"owners": own, "site": self.site(row), "site_raw": g("site") or squash(g("num") + " " + g("street")), "mail": mail if mail.street else None, "mail_raw": squash(", ".join(x for x in (mail_street, mail_city, squash(g("mail_state") + " " + g("mail_zip"))) if x)),
                "apn": g("apn"), "use": g("use"), "assessed": num(g("assessed")), "market": num(g("market")), "sale_date": sale if (sale := day(g("sale_date"))) <= str(date.today()) else "", "sale_price": num(g("sale_price")),
                "deed": "/".join(x for x in (g("deed"), g("deed_page")) if x and x != "0"), "year_built": year(g("year_built")), "sqft": num(g("sqft")), "acres": num(g("acres")), "legal": g("legal"),
                "delinquent": g("delinquent"), "homestead": g("homestead"), "as_of": day(g("asof")) or year(g("asof"))}


class RowsLayer(Layer):
    """A parcel table on an open-data site (Socrata or Carto) read the same way as a map layer. order: newest first, so of several years only the newest counts."""

    def query(self, where="1=1", *, geom=None, count=False, n=25, offset=None, shape=False, timeout=None, tries=3):
        if geom:
            return []
        if self.s.get("where"):
            where = f"({where}) AND ({self.s['where']})"
        by, carto = self.s.get("order", ""), self.s["type"] == "carto"
        if carto:
            j = self.http.json(self.url, {"q": f"SELECT {'count(*) AS n' if count else '*'} FROM {self.s['table']} WHERE {where}" + ("" if count else (f" ORDER BY {by}" if by else "") + f" LIMIT {n} OFFSET {offset or 0}")}, timeout=timeout, tries=tries)
            rows = j.get("rows", [])
        else:
            rows = self.http.json(self.url, {"$where": where, **({"$select": "count(*) as n"} if count else {"$limit": n, "$offset": offset or 0, **({"$order": by} if by else {})})}, timeout=timeout, tries=tries)
        if count:
            return int(rows[0]["n"]) if rows else 0
        if by:
            seen, keep = set(), []
            for r in rows:
                if self.get(r, "apn") not in seen:
                    seen.add(self.get(r, "apn"))
                    keep.append(r)
            rows = keep
        return rows


def num(v):
    try:
        x = float(re.sub(r"[$,\s]", "", str(v)))
        return None if x == 0 else (int(x) if x == int(x) else round(x, 2))
    except (ValueError, OverflowError):
        return None


def year(v):
    m = re.fullmatch(r"\s*((?:1[789]|20)\d\d)(?:\.0+)?\s*", str(v or ""))
    return m.group(1) if m else ""


def day(v) -> str:
    """Dates come as milliseconds, 20240131, 1/31/2024, Jan 31 2024 or 2024-01-31."""
    s = str(v or "").strip()
    if not s:
        return ""
    if re.fullmatch(r"-?\d{10,14}", s):
        d = datetime(1970, 1, 1, tzinfo=timezone.utc) + timedelta(milliseconds=int(s))
    else:
        d = None
        for pat, fmt in ((r"\d{4}-\d\d-\d\d", "%Y-%m-%d"), (r"\d{1,2}/\d{1,2}/\d{4}", "%m/%d/%Y"), (r"\d{1,2}/ +/\d{4}", "%m/ /%Y"), (r"\d{8}", "%Y%m%d"), (r"\d{4}/\d\d/\d\d", "%Y/%m/%d"), (r"\d{1,2}-[A-Za-z]{3}-\d{2}(?!\d)", "%d-%b-%y"), (r"[A-Z][a-z]{2} +\d{1,2} \d{4}", "%b %d %Y"), (r"\d{1,2}/\d{1,2}/\d{2}(?!\d)", "%m/%d/%y")):
            m = re.match(pat, s)
            if m:
                try:
                    d = datetime.strptime(m.group(0), fmt)
                    break
                except ValueError:
                    pass
        if not d:
            return ""
    return d.strftime("%Y-%m-%d") if 1800 < d.year <= datetime.now().year + 1 else ""


def pick_site(layer: Layer, rows: list[dict], want: Addr, there=False, any_town=False) -> tuple[dict | None, str, list[dict]]:
    """The one row that is this address. Several units, or a street type that does not fit, is never settled by guessing.
    there: the rows lie where the map has the address that is looked for, so a home whose town is not on the list is in that town. any_town: they lie so close that the name of the town does not count."""
    exact, unit, close, clash = [], [], [], []
    here = lambda a: Addr(**{**a.__dict__, "city": want.city, "zip": want.zip})
    fits = lambda a: a and compare_addr(a, want)[0] in ("exact", "close")
    doors = lambda a: a.unit or a.post
    mine = [a for a in (layer.site(r, want.city) for r in rows) if a.number == want.number and a.name == want.name] if re.fullmatch("[NSEW]", want.unit) and not want.post else []
    lettered = len({doors(a) for a in mine if re.fullmatch("[A-Z]", doors(a))}) > 1       # 12 OAK AVE A, B, C, D, E: this E is a door and no east
    for r in rows:
        at = layer.site(r, want.city)
        if lettered and at.post == want.unit and not at.unit:
            at = Addr(**{**at.__dict__, "post": "", "unit": at.post})
        if there and (any_town or not at.city and not at.zip):
            at = here(at)
        how, why = compare_addr(at, want)
        (exact if how == "exact" else unit if how == "close" and at.unit and want.unit else close if how == "close" else clash if how == "conflict" else []).append((r, why))
    pool = exact or unit or close
    if want.unit and pool and pool is close:                        # nothing here says that it is this unit
        bills = [(r, compare_addr(m, want)) for r, _ in pool if (m := layer.record(r)["mail"]) and m.unit]
        home = [r for r, (how, _) in bills if how in ("exact", "close")]
        if home and len({upper(layer.owner(r)) for r in home}) == 1:
            return home[0], "address matches, and its owner gets mail at this very unit", home
        told = [(r, legal_units(layer.get(r, "legal"))) for r, _ in pool]
        home = [r for r, doors in told if door(want.unit) in doors]
        if home and len({upper(layer.owner(r)) for r in home}) == 1 and sum(bool(doors) for _, doors in told) > len(home):       # and the others are other units, so it is no unit of a subdivision
            return home[0], "address matches, and the legal description names this unit", home
        away = [(r, why) for r, (how, why) in bills if how == "conflict" and why.startswith("unit ")]
        if len(away) == len(pool):
            return None, "only a different " + away[0][1], [r for r, _ in away]
        others = [x for x in clash if x[1].startswith("unit ")]
        if others:                                                  # the other homes of the building say which one they are, so what says nothing is the land, the hall or the garage
            pool += others
            return None, f"{len(pool)} parcels share this address, and none of them says that it is unit {want.unit}", [r for r, _ in pool]
        if all(HALL.search(layer.owner(r)) for r, _ in pool):
            return None, f"the list has only the land of the building, which belongs to all its owners, and not unit {want.unit}", [r for r, _ in pool]
    if not pool and not clash and (want.city or want.zip):          # the county writes the name of the township, the post office that of the next town. An owner who gets mail at this very address settles it
        lives = lambda r: fits(here(layer.site(r))) and fits(m := layer.record(r)["mail"]) and same_place(m, want)
        pool = [(r, "under another town's name, and its owner gets mail there") for r in rows if lives(r)]
    if not pool:
        return None, ("only a different " + clash[0][1]) if clash else "no parcel with this address", [r for r, _ in clash]
    owners = {upper(layer.owner(r)) for r, _ in pool}
    if len(pool) > 1 and len(owners) > 1:
        return None, f"{len(pool)} parcels share this address (units or a split lot)", [r for r, _ in pool]
    return pool[0][0], ("address matches" if exact else "address matches, " + pool[0][1]), [r for r, _ in pool]


def probe(layer: Layer, ring: dict | None, housing: int, geo=None) -> dict:
    """Checks a layer for one county. Returns only rates and counts, never a name or an address.
    geo(line) gives (lat, lon) or None: layers that are asked by map point are tested with the same map service the engine uses."""
    out = {"count": 0, "share": 0.0, "sampled": 0}
    try:
        count = layer.query(geom=ring, count=True, timeout=60)
    except SourceError as e:                                  # some states don't let anybody count: then the share of homes stays unknown
        if e.kind != "bad":
            raise
        count, out["uncounted"] = 1, True
    out["count"], out["share"] = count, round(count / housing, 3) if housing and not out.get("uncounted") else 0
    if not count:
        return out
    rows = []
    for frac in (0.03, 0.4, 0.8):                 # three places in the table, so one odd corner does not decide
        try:
            rows += layer.query(geom=ring, n=40, offset=int(count * frac), timeout=60)
        except SourceError:
            if not rows:
                rows = layer.query(geom=ring, n=100, timeout=60)
            break
    recs = [(r, layer.record(r)) for r in rows]
    n = out["sampled"] = len(recs)
    if not n:
        return out
    rate = lambda f: round(sum(1 for r, x in recs if f(r, x)) / n, 3)
    out["owner"] = rate(lambda r, x: bool(x["owners"]))
    out["owners_differ"] = round(len({upper(x["owners"][0]) for _, x in recs if x["owners"]}) / n, 3)
    out["site"] = rate(lambda r, x: bool(x["site"].number and x["site"].name and x["site"].number != "0"))
    out["mail"] = rate(lambda r, x: bool(x["mail"] and (x["mail"].number or x["mail"].po_box)))
    for k in ("apn", "assessed", "market", "sale_date", "sale_price", "year_built", "sqft", "deed", "use"):
        out[k] = rate(lambda r, x, k=k: bool(x[k]))
    dates = sorted(x["sale_date"] for _, x in recs if x["sale_date"])
    out["newest_sale_seen"] = dates[-1] if dates else ""
    # Look three of them up again by address, the way the engine does it. The same owner has to come back.
    tried = ok = 0
    for r, x in recs[:: max(1, n // 8)]:
        if tried == 3:
            break
        if not x["owners"] or not x["site"].number or not x["site"].name or x["site"].number == "0":
            continue
        at = geo(x["site"].line()) if layer.s.get("near") and geo else None
        if layer.s.get("near") and not at:                    # the map service does not know this address: says nothing about the layer
            out["no_point"] = out.get("no_point", 0) + 1
            continue
        tried += 1
        try:
            hit, _, pool = pick_site(layer, layer.around(*at, x["site"]) if at else layer.by_address(x["site"]), x["site"])
            ok += bool(any(upper(layer.owner(p)) == upper(layer.owner(r)) for p in pool))
        except SourceError:
            pass
    out["lookups"], out["lookups_ok"] = tried, ok
    return out


def verdict(p: dict) -> str:
    """Coverage status from a probe: tested | partial | none"""
    if p.get("owner", 0) < 0.5 or p.get("owners_differ", 0) < 0.15 or p.get("site", 0) < 0.3 or not p.get("lookups_ok"):
        return "none"
    return "tested" if p["share"] >= 0.4 and p["owner"] >= 0.8 and p["lookups_ok"] >= max(1, p["lookups"] - 1) else "partial"
