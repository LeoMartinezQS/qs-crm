"""Connectors that need their own way of asking: county parcel layers, the Census geocoder, the NPI registry, SEC EDGAR and the North Carolina voter file."""
from __future__ import annotations

import csv
import html
import io
import re
import tempfile
import threading
import time
import zipfile
import xml.etree.ElementTree as ET
from datetime import date, datetime, timedelta, timezone
from itertools import chain
from urllib.parse import urljoin

from sqlalchemy import case, delete, func, or_, select, update

from .. import contacts, tables
from ..db import Listed, Setting, roomy
from ..net import SourceError
from ..text import Name, alike, biz_core, compare_addr, make_addr, parse_line, parse_owner, parse_street, squash, upper, zip5
from .arcgis import Layer, RowsLayer, day, pick_site, sold
from .base import Ask, Connector, Found
from .columns import settle, unit_column


OFF_MAP = "the map service does not know this address, and this state's list can only be asked by place"
FIRM = r"\b(?:LLC|L\.L\.C|INC|LTD|CORP|LP|LLP|TRUST|REALTY|REAL ESTATE|PROPERT(?:Y|IES)|RENTALS?|HOMES|HOLDINGS|INVESTMENTS?|MANAGEMENT|MGMT|ENTERPRISES|GROUP)\b"       # what stands right behind a dash and is a company


class Parcels(Connector):
    kind, does = "parcel", ("parcel",)

    def __init__(self, spec, http, db=None):
        super().__init__(spec, http)
        self.table = spec.get("type") in ("socrata", "carto")
        self.layer = (RowsLayer if self.table else Layer)(spec, http)
        self.db, self.lock, self.looked = db, threading.Lock(), bool(spec.get("seen") or self.table or not db)
        self.sold = ""                                                # the firm whose product this list turned out to be

    @property
    def by_map(self) -> bool:
        """Can only a map point tell which home this list means?"""
        c = self.layer.c
        return bool(self.s.get("near") or not self.table and (not self.layer.town or not c.get("site") and not c.get("street")))

    def look(self):
        """Nobody has looked at this list yet, so the first time it is used the program does: do its columns hold what their names say (columns.py)? What comes out is kept, and looked at again after 90 days.
        A home address that turns out to be the mailing address is replaced or left out. An owner is never taken from another column that was only guessed at: then the list is not used."""
        with self.lock:
            if self.looked:
                return
            key, today, rows = f"columns {self.key}", date.today(), []
            with self.db() as s:
                x = s.get(Setting, key)
                known = dict(x.value) if x else {}
            if known.get("of") != self.s["cols"] or "sold" not in known or known.get("at", "") < (today - timedelta(90)).isoformat():
                full = Layer({**self.s, "all_fields": True}, self.http)
                for start in (400, None):                                 # not the first lines: those are often the county's own land
                    try:
                        rows = full.query(n=150, offset=start, timeout=12, tries=1)
                    except SourceError as e:
                        if e.kind in ("blocked", "limited"):               # it does not want to be asked, so it is not asked for the home either
                            raise
                        if e.kind != "bad":                                # no answer this time. The search goes on, and next time it is looked at again
                            return
                    if len(rows) > 30:
                        break

                def ask(where):
                    try:
                        return full.query(where, n=60, timeout=12, tries=1)
                    except SourceError:
                        return []
                new = settle(self.s, list(rows[0]), rows, ask) if len(rows) > 30 else None
                cols = (new or self.s)["cols"]
                door = None if cols.get("unit") or not rows else unit_column([f for f in rows[0] if f not in cols.values()], ask)
                known = {"of": self.s["cols"], "at": today.isoformat(), "cols": {**cols, "unit": door} if door else cols, "why": (new or {}).get("why", []), "sure": (new or {}).get("sure", True), "sold": sold(rows[0]) if rows else "", "lines": len(rows)}
                with self.db() as s:
                    s.merge(Setting(key=key, value=known))
                    s.commit()
            self.sold, self.looked = known["sold"], True
            self.layer.c = known["cols"] if known["sure"] and not self.sold else {k: v for k, v in known["cols"].items() if k != "owner"}

    def _found(self, row: dict, how: str) -> Found:
        d = self.layer.record(row)
        d["how"], d["dated"] = how, bool(d["as_of"] or self.s.get("as_of") or self.s.get("sales"))       # dated: the day the data are from is known. "edited" alone is only the day somebody touched the list, or put a copy online. sales: its newest sales are about as new
        return Found("parcel", row, d["apn"], self.s["url"], d["as_of"] or self.s.get("as_of") or self.s.get("edited", ""), d)

    def parcel(self, a: Ask):
        """([the parcel], how it was found). Several parcels at one address come back as several, and nobody picks one by guessing."""
        if not self.looked:
            self.look()
        cols = self.layer.c
        if self.sold:
            return [], f"this list is a product that {self.sold} sells, put online by somebody who bought it, so it is not used"
        if not cols.get("owner"):
            return [], "the owner column of this list holds no names, so the list is not used"
        if self.s.get("near"):
            if not a.lat or not a.addr.number:
                return [], OFF_MAP
            y = self.layer
            row, why, pool = pick_site(y, y.around(a.lat, a.lon, a.addr), a.addr, there=True, any_town=True)          # 140 metres: that is the home, under whichever town's name
            if not pool:                                              # the free map is more than 200 metres off for one or two homes in ten, and a kilometre for one in fifty
                rows = y.by_address(a.addr, y.box(a.lat, a.lon, 0.01))
                row, why, pool = pick_site(y, rows, a.addr)
                if rows and not pool:                                 # the township's name, or that of the county
                    row, why, pool = pick_site(y, y.by_address(a.addr, y.box(a.lat, a.lon, 0.005)), a.addr, there=True, any_town=True)
                lives = None if pool or row else self._lives(a)           # North Carolina's list has no home addresses for 11 of its 100 counties
                if lives:
                    return lives
            return ([self._found(row, why)] if row else [self._found(r, why) for r in pool[:25]] if pool and "share this address" in why else []), why
        if a.apn and cols.get("apn"):
            rows = self.layer.by_apn(a.apn)
            if rows:
                return [self._found(r, "parcel number matches") for r in rows[:5]], "parcel number matches"
        if not a.addr.number:
            return [], "no house number to search by"
        if not cols.get("site") and not cols.get("street"):
            return (self._lives(a) if a.lat else None) or ([], "this list does not say where the homes are, only where the owners get their mail, and none of them gets it at this address")
        there = bool(a.lat) and self.by_map                          # the list does not say the town: then what lies near the map point counts
        rows = self.layer.by_address(a.addr, self.layer.box(a.lat, a.lon, 0.02) if there else None)
        row, why, pool = pick_site(self.layer, rows, a.addr, there)
        if row:
            return [self._found(row, why)], why
        if pool and "share this address" in why:
            return [self._found(r, why) for r in pool[:25]], why
        if a.lat and not pool:
            return self._near(a, bool(rows), there) or ([], why)
        return [], why

    def _near(self, a: Ask, rows: bool, there: bool):
        """No record has this address the way it was asked for. What lies near the map point, and says itself that it is this home? The point alone names nobody: measured on 86 homes, the parcel right under it was another home four times out of five."""
        y, want = self.layer, a.addr
        here = y.box(a.lat, a.lon, 0.005)                              # about 500 metres: 95 of 100 homes lie that close to their point
        if rows:                                                       # the county writes the name of the township, the post office that of the next town
            row, why, pool = pick_site(y, y.by_address(want, here), want, there=True, any_town=True)
            if row or pool and "share this address" in why:
                why = f"{why}, under another town's name"
                return [self._found(r, why) for r in ([row] if row else pool[:25])], why
        hits = [r for r in y.by_point(a.lat, a.lon) if set(y.site(r).numbers) & set(want.numbers) and alike(y.site(r).name, want.name)]
        if len(hits) == 1:                                             # the roll spells the street its own way
            return self._one(hits[0], "found under the map point, house number matches")
        lives = self._lives(a)
        if lives:
            return lives
        far = pick_site(y, y.by_address(want), want)[0] if there else None
        if far:                                                        # the map can be wrong, or it is the same address in another town
            return self._one(far, "the street and the house number match, but not where the map has this address")

    def _lives(self, a: Ask):
        """A parcel close to the map point that has no home address of its own, and whose owner gets mail at the home that is looked for.
        Tried on 260 homes whose owner is known, 136 of them with the owner living there: it named somebody for 101, and that was the owner for 97."""
        y = self.layer
        mine = [r for r in y.by_mail(a.addr, y.box(a.lat, a.lon, 0.005)) if not y.site(r).number]
        if mine and len({upper(y.owner(r)) for r in mine}) == 1:
            return self._one(mine[0], "found near the map point, the record has no home address but its owner gets mail at this one")

    def _one(self, row: dict, how: str):
        return [self._found(row, how)], how

    def owned_by(self, name: str, n=100) -> list[Found]:
        return [self._found(r, "owner name search") for r in self.layer.by_owner(name, n)]

    def check(self) -> str:
        try:
            if isinstance(self.layer, RowsLayer):
                row = self.layer.query(n=1)
                return "" if row and self.layer.get(row[0], "apn") else "the table is empty or lost its parcel column"
            for y in filter(None, (self.layer, self.layer.own)):         # the table with the owners comes last, so its date counts
                meta = self.http.json(y.url, {"f": "json"})
                t = (meta.get("editingInfo") or {}).get("dataLastEditDate") or (meta.get("editingInfo") or {}).get("lastEditDate")
                if t:
                    self.s["edited"] = day(t)                        # when the county last changed the data, used where the record itself has no date
                have = {f["name"] for f in meta.get("fields", [])}
                gone = [c for c in y.fields() if c not in have]
                if gone:
                    return "columns are missing: " + ", ".join(gone[:6])
            return "" if self.layer.query(n=1) else "the layer is empty"
        except SourceError as e:
            return str(e)


class Census:
    """US Census geocoder: address to county, ZIP and map point. Free, no key."""
    URL = "https://geocoding.geo.census.gov/geocoder/geographies/onelineaddress"

    def __init__(self, http):
        self.http, self.silent, self.until = http, 0, 0.0

    def find(self, line: str, quick=False) -> dict | None:
        """quick: a person is waiting, so it gets one try and ten seconds. After three times without an answer it is left alone for ten minutes, so that a long list does not wait for it at every home."""
        if self.until > time.time():
            raise SourceError("down", "the map service did not answer several times in a row and is asked again later")
        try:
            j = self.http.json(self.URL, {"address": line, "benchmark": "Public_AR_Current", "vintage": "Current_Current", "layers": "Counties", "format": "json"}, timeout=10 if quick else 60, tries=1 if quick else 2)
        except SourceError as e:
            if e.kind != "bad":
                self.silent += 1
                if self.silent > 2:
                    self.silent, self.until = 0, time.time() + 600
            raise
        self.silent = 0
        m = (j.get("result") or {}).get("addressMatches") or []
        if not m:
            return None
        k, c, p = ((m[0].get("geographies") or {}).get("Counties") or [{}])[0], m[0].get("coordinates") or {}, m[0].get("addressComponents") or {}
        far = lambda o: abs((o.get("y") or 0) - (c.get("y") or 0)) + abs((o.get("x") or 0) - (c.get("x") or 0)) > .003       # two spellings or both sides of one street are one place, about 300 metres
        return {"fips": k.get("GEOID", ""), "county": k.get("BASENAME", ""), "lat": c.get("y"), "lon": c.get("x"), "matched": m[0].get("matchedAddress", ""), "zip": p.get("zip", ""), "city": p.get("city", ""), "state": p.get("state", ""),
                "several": any(far(x.get("coordinates") or {}) for x in m[1:])}


class Npi(Connector):
    """NPI registry (US government): health professionals and clinics, with the phone and address of their practice."""
    kind, does = "contact", ("contacts",)

    def contacts(self, a: Ask):
        out, states = [], list(dict.fromkeys([p.state for p in a.places if p.state] + ([a.addr.state] if a.addr.state else [])))[:2]
        for st in states:
            p = {"version": "2.1", "state": st, "limit": 50}
            if a.business:
                p.update(enumeration_type="NPI-2", organization_name=a.business[:70])
            elif a.person and a.person.first and a.person.last:
                p.update(enumeration_type="NPI-1", first_name=a.person.first, last_name=a.person.last)
            else:
                return out
            for r in self.http.json(self.s["url"], p).get("results") or []:
                b = r.get("basic") or {}
                org = squash(b.get("organization_name"))
                name = org or squash(" ".join(b.get(k) or "" for k in ("first_name", "middle_name", "last_name", "name_suffix")))
                for x in r.get("addresses") or []:
                    if not x.get("telephone_number"):
                        continue
                    where = "office" if x.get("address_purpose") == "LOCATION" else "mailing"
                    out.append(Found("contact", {"number": r.get("number"), "basic": b, "address": x}, str(r.get("number")), f"https://npiregistry.cms.hhs.gov/provider-view/{r.get('number')}", day(b.get("last_updated")),
                                     {"named": name, "org": org, "address": make_addr(x.get("address_1"), x.get("city"), x.get("state"), x.get("postal_code")), "phone": x["telephone_number"], "email": "", "title": where + " phone", "line_type": "", "order": "first"}))
        return out

    def check(self):
        try:
            return "" if "results" in self.http.json(self.s["url"], {"version": "2.1", "state": "OH", "organization_name": "clinic", "limit": 1}) else "the answer looks different"
        except SourceError as e:
            return str(e)


class SmallFirms(Connector):
    """The directory of small firms of the US Small Business Administration: every firm that registered to do business with the government and did not ask to be left out.

    It is asked the way its own search page asks, for one ZIP code: where the home is and where the tax bill goes. The site takes no part of the question away, so the whole form is sent."""
    kind, does = "contact", ("contacts",)
    KEEP, MANY = 600, 3                                                        # seconds an answer is kept, for the next person who is looked for at the same home. MANY: a number of so many different people is an adviser's
    FORM = {"searchProfiles": {"searchTerm": ""}, "location": {"states": [], "zipCodes": [], "counties": [], "districts": [], "msas": []}, "sbaCertifications": {"activeCerts": [], "isPreviousCert": False, "operatorType": "Or"},
            "naics": {"codes": [], "isPrimary": False, "operatorType": "Or"}, "selfCertifications": {"certifications": [], "operatorType": "Or"}, "keywords": {"list": [], "operatorType": "Or"}, "lastUpdated": {"date": {"label": "Anytime", "value": "anytime"}},
            "samStatus": {"isActiveSAM": False}, "qualityAssuranceStandards": {"qas": []}, "bondingLevels": {"constructionIndividual": "", "constructionAggregate": "", "serviceIndividual": "", "serviceAggregate": ""},
            "businessSize": {"relationOperator": "at-least", "numberOfEmployees": ""}, "annualRevenue": {"relationOperator": "at-least", "annualGrossRevenue": ""}, "entityDetailId": ""}

    def __init__(self, *a):
        super().__init__(*a)
        self._had, self._one = {}, threading.Lock()

    def _firms(self, z: str) -> list[dict]:
        with self._one:                                                        # several people are looked for side by side: the first one asks, the others read along
            at, rows = self._had.get(z, (0, []))
            if time.time() - at > self.KEEP:
                word = {"label": z, "value": z, "originalLabel": z, "originalValue": z}
                j = self.http.json(self.s["url"], body={**self.FORM, "location": {**self.FORM["location"], "zipCodes": [word]}})
                if not isinstance(j, dict) or not isinstance(j.get("results"), list):
                    raise SourceError("bad", "the directory of small firms answered in another shape")
                open_ = lambda r, k: r.get(k) if r.get("display_" + k) is not False else None              # a firm can have its phone or email left out: that is kept, even if the site should send it once
                rows = [{**r, "phone": open_(r, "phone"), "email": open_(r, "email")} for r in j["results"] if r.get("public_display") is not False]
                rows = [r for r in rows if r["phone"] or r["email"]]
                self._had = {k: v for k, v in self._had.items() if time.time() - v[0] < self.KEEP} | {z: (time.time(), rows)}
            return rows

    def contacts(self, a: Ask):
        out, homes = [], [a.addr, *a.places]
        for z in list(dict.fromkeys(p.zip for p in homes if p.zip))[:3]:
            rows = self._firms(z)
            for r in rows:
                g = lambda k: squash(r.get(k))
                at = make_addr(squash(g("address_1") + " " + g("address_2")), g("city"), g("state"), g("zipcode"))
                boss = [squash(re.split(r"\s+-\s+", x)[0]) for x in g("current_principals").split(";")]       # "Jane Roe - President; John Doe - Member"
                here = any(compare_addr(at, y)[0] in ("exact", "close") for y in homes if y.number)
                firm = bool(a.business) and any(biz_core(a.business) == biz_core(g(k)) for k in ("legal_business_name", "dba_name") if g(k))
                who = next((n for n in [g("contact_person"), *boss] if a.person and self._is(a.person, n)), "")
                if not (here or firm or who):
                    continue
                person, phone = who or g("contact_person"), g("phone")
                also = {upper(x.get("contact_person")) for x in rows if phone and squash(x.get("phone")) == phone}
                d = {"named": person, "org": g("legal_business_name"), "address": at if at.street else None, "phone": phone, "email": g("email"), "line_type": "", "order": "first",
                     "role": "self" if person == g("contact_person") or firm else "office",                     # somebody else answers for the firm
                     "title": "contact of a firm in the government's directory of small firms" + (", registration has run out" if g("sam_extract_code") == "E" else ""),
                     "doubt": f"{len(also)} firms with different people give the same number there, so it can be an adviser's" if len(also) >= self.MANY else ""}
                up = g("last_update_date")
                out.append(Found("contact", {k: r.get(k) for k in ("uei", "legal_business_name", "dba_name", "contact_person", "current_principals", "address_1", "address_2", "city", "state", "zipcode", "phone", "email", "last_update_date", "sam_extract_code")},
                                 g("uei"), f"{self.s['page']}/profile/{g('uei')}/{g('cage_code')}", datetime.fromtimestamp(int(up), timezone.utc).date().isoformat() if up.isdigit() else "", d))
        return out

    @staticmethod
    def _is(n: Name, text: str) -> bool:
        """Can this be the person who is looked for? The engine decides, here only the ones who can't be are left out."""
        w = re.sub(r"[^A-Z ]", " ", upper(text)).split()
        last = re.sub(r"[^A-Z ]", " ", upper(n.last)).split()
        return bool(last and n.first) and set(last) <= set(w) and any(x[:1] == upper(n.first)[:1] for x in w if x not in last)

    def check(self):
        try:
            rows = self._firms(self.s.get("try", "05401"))
        except SourceError as e:
            return str(e)
        return "" if any(r.get("contact_person") and r.get("address_1") and r.get("zipcode") for r in rows) else "the answer looks different"


class Hpd(Connector):
    """New York City's register of rental buildings: which company owns the building and which person stands behind it."""
    kind, does = "business", ("entity",)

    def entity(self, a: Ask):
        bbl = re.sub(r"\D", "", a.apn)
        if len(bbl) != 10:
            return []
        base = self.s["url"].rsplit("/", 1)[0]
        regs = self.http.json(f"{base}/tesw-yqqr.json", {"$where": f"boroid = '{bbl[0]}' AND block = '{int(bbl[1:6])}' AND lot = '{int(bbl[6:])}'", "$order": "lastregistrationdate DESC", "$limit": 1})
        if not regs:
            return []
        rows = self.http.json(self.s["url"], {"registrationid": regs[0]["registrationid"], "$limit": 50})
        ad = lambda r: make_addr(squash(f"{r.get('businesshousenumber') or ''} {r.get('businessstreetname') or ''}") + (f" # {r['businessapartment']}" if r.get("businessapartment") else ""), r.get("businesscity"), r.get("businessstate"), r.get("businesszip"))
        firm = next((r for r in rows if r.get("type") == "CorporateOwner" and r.get("corporationname")), None)
        if not firm:
            return []
        words = {"HeadOfficer": "Head officer", "Officer": "Officer", "IndividualOwner": "Owner", "Agent": "Managing agent", "SiteManager": "Site manager agent"}
        people = [{"name": squash(" ".join(r.get(k) or "" for k in ("firstname", "middleinitial", "lastname"))), "org": "", "title": words[r["type"]], "address": ad(r)} for r in rows if r.get("type") in words and r.get("lastname")]
        return [Found("entity", {"registration": regs[0], "contacts": rows}, regs[0]["registrationid"], f"https://hpdonline.nyc.gov/hpdonline/building/{regs[0].get('buildingid', '')}", day(regs[0].get("lastregistrationdate")),
                      {"name": firm["corporationname"], "number": "", "status": "registered rental owner", "formed": "", "type": "", "people": people, "address": ad(firm), "phone": "", "email": "", "state": ""})]


class Edgar(Connector):
    """SEC EDGAR: companies that file with the SEC. The SEC asks every program to say who runs it, so this stays off until Settings has a contact address."""
    kind, does = "business", ("entity",)

    def entity(self, a: Ask):
        if not a.business or not self.s.get("contact"):
            return []
        r = self.http.request("GET", self.s["url"], params={"action": "getcompany", "company": re.sub(r"\b(LLC|INC|LP|CORP|LTD)\b", "", a.business).strip(), "type": "10-K", "output": "atom", "count": 10}, headers={"User-Agent": "SkipTraceEngine " + self.s["contact"]})
        out = []
        try:
            root = ET.fromstring(r.content)
        except ET.ParseError:
            return out
        for el in root.iter():
            el.tag = el.tag.rsplit("}", 1)[-1]
        for c in root.iter("company-info"):
            t = lambda n: squash(c.findtext(n))
            ad = next((x for x in c.iter("address") if x.get("type") == "business"), None)
            g = lambda n: squash(ad.findtext(n)) if ad is not None else ""
            out.append(Found("entity", {"xml": ET.tostring(c, encoding="unicode")[:4000]}, t("cik"), f"https://www.sec.gov/cgi-bin/browse-edgar?action=getcompany&CIK={t('cik')}", "",
                             {"name": t("conformed-name"), "number": "CIK " + t("cik"), "status": "SEC filer", "formed": "", "type": t("assigned-sic-desc"), "people": [], "address": make_addr(g("street1"), g("city"), g("state"), g("zip")), "phone": g("phone"), "email": "", "state": t("state-of-incorporation")}))
        return out


NC = ("Alamance Alexander Alleghany Anson Ashe Avery Beaufort Bertie Bladen Brunswick Buncombe Burke Cabarrus Caldwell Camden Carteret Caswell Catawba Chatham Cherokee Chowan Clay Cleveland Columbus Craven Cumberland Currituck Dare Davidson Davie "
      "Duplin Durham Edgecombe Forsyth Franklin Gaston Gates Graham Granville Greene Guilford Halifax Harnett Haywood Henderson Hertford Hoke Hyde Iredell Jackson Johnston Jones Lee Lenoir Lincoln Macon Madison Martin McDowell Mecklenburg Mitchell "
      "Montgomery Moore Nash New_Hanover Northampton Onslow Orange Pamlico Pasquotank Pender Perquimans Person Pitt Polk Randolph Richmond Robeson Rockingham Rowan Rutherford Sampson Scotland Stanly Stokes Surry Swain Transylvania Tyrrell Union "
      "Vance Wake Warren Washington Watauga Wayne Wilkes Wilson Yadkin Yancey").replace("_", " ")
NC_COUNTIES = [x if x != "Hanover" else "New Hanover" for x in NC.replace("New Hanover", "Hanover").split()]
NC_URL = "https://s3.amazonaws.com/dl.ncsbe.gov/data/ncvoter{n}.zip"


def read_nc(stream, county: str):
    """Only what is needed to tell two people apart and the phone. Party, race, birth year and the rest are never read into the engine."""
    for r in csv.DictReader(io.TextIOWrapper(stream, encoding="latin-1", newline=""), delimiter="\t"):
        if r.get("confidential_ind") == "Y" or r.get("status_cd") not in ("A", "I", "S"):
            continue
        a = parse_street(r["res_street_address"])
        ph = re.sub(r"\D", "", r.get("full_phone_number") or "")
        if not a.number or not squash(r["last_name"]):
            continue
        mail = squash(", ".join(x for x in (squash(r.get("mail_addr1")), squash(r.get("mail_city")), squash((r.get("mail_state") or "") + " " + zip5(r.get("mail_zipcode")))) if x))
        yield dict(source="nc-voters", part=county, state="NC", ref=r["ncid"], first=upper(r["first_name"]).replace("'", ""), middle=upper(r["middle_name"]).replace("'", ""), last=upper(r["last_name"]).replace("'", ""), gen=upper(r["name_suffix_lbl"]).strip("."),
                   number=a.number, street=a.street[len(a.number) + 1:][:100], city=upper(r["res_city_desc"]), zip=zip5(r["zip_code"]), mail=mail[:200], phone=ph if len(ph) == 10 else "", status=r["status_cd"], as_of=day(r.get("registr_dt")))


class FileList(Connector):
    """People from a file kept in the engine's own database."""
    kind, does = "contact", ("contacts",)
    by_county = False                                                  # one list for each county, and only the counties that matter are fetched

    def __init__(self, spec, http, db=None):
        super().__init__(spec, http)
        self.db = db

    def put(self, rows, part: str, tell=lambda n: None, last=lambda s: 0) -> int:
        """Replaces what was loaded for this part (a county, or the whole file) in one go, so a load that breaks half way changes nothing. last: takes out what only shows once all of it is there, and says how much."""
        total, batch = 0, []
        with roomy(self.db) as s:
            s.execute(delete(Listed).where(Listed.source == self.key, Listed.part == part))
            for v in rows:
                batch.append(v)
                if len(batch) == 5000:
                    s.execute(Listed.__table__.insert(), batch)
                    total += len(batch)
                    batch = []
                    tell(total)
            if batch:
                s.execute(Listed.__table__.insert(), batch)
                total += len(batch)
            total -= last(s) if total else 0
            if not total:
                raise SourceError("bad", "The file holds nobody that can be used. What was loaded before is kept")
            s.commit()
        return total

    def drop(self, part: str) -> int:
        """Takes one part out again."""
        with self.db() as s:
            n = s.execute(delete(Listed).where(Listed.source == self.key, Listed.part == part)).rowcount
            s.commit()
        return n

    def made(self, part: str) -> str:
        """The day this part was fetched, or nothing. It goes in as a whole, so any line of it tells."""
        with self.db() as s:
            return s.scalar(select(Listed.snapshot).where(Listed.source == self.key, Listed.part == part).limit(1)) or ""

    def loaded(self) -> list[dict]:
        with self.db() as s:
            q = select(Listed.part, func.count(), func.sum(case((Listed.phone != "", 1), else_=0)), func.max(Listed.snapshot)).where(Listed.source == self.key).group_by(Listed.part)
            return [{"part": c, "people": n, "phones": int(p or 0), "snapshot": d} for c, n, p, d in s.execute(q)]

    def contacts(self, a: Ask):
        return [self.found(v) for v in self.lines(a)]

    def lines(self, a: Ask) -> list:
        """Everybody on the list at the home and where the tax bill goes, and everybody who carries the owner's name: in those towns first, then on the whole list."""
        if not self.db:
            return []
        n, asks = a.person, []
        q = select(Listed).where(Listed.source.concat("") == self.key, or_(Listed.phone != "", Listed.email != ""))      # the source on its own would make SQLite read the whole list, home by home
        places = [p for p in [a.addr, *a.places] if p.zip]
        homes = {(p.zip, n): p for p in places if p.number and p.name for n in (p.number, *p.numbers)}
        if n and n.last:
            last, first = n.last.replace("'", ""), n.first.replace("'", "")
            names = q.where(Listed.last == last, Listed.first.like(first[:1] + "%")) if first else q.where(Listed.last == last)
            asks += [names.where(Listed.zip.in_(sorted({p.zip for p in places}))).limit(400), names.limit(400)]
            if first and self.s.get("either"):                                  # the list writes Jane Doe in one line and Doe Jane in the next
                asks.append(q.where(Listed.last == first, Listed.first == last).limit(400))
            if first and n.middle:                                              # MARTINEZ LOPEZ ANA on a roll may be Ana, with a last name of two words
                asks += [q.where(Listed.last == last + x + first).limit(400) for x in (" ", "-")]      # one question each: put together, SQLite reads the whole list
        elif a.business and biz_core(a.business):
            asks.append(q.where(Listed.org == biz_core(a.business)).limit(400))
        seen = {}
        with self.db() as s:
            for z, num in homes:                                               # a nickname or a married name is found by the address, not by the name
                for v in s.scalars(q.where(Listed.zip.in_((z, "")), Listed.number == num).limit(400)):      # a list of one county often leaves the ZIP out
                    if parse_street(v.number + " " + v.street).name == homes[z, num].name:
                        seen[v.id] = v
            for x in asks:
                seen.update((v.id, v) for v in s.scalars(x))
        return list(seen.values())

    def of(self, phone: str) -> dict:
        """What a test found out about this list's mobile numbers, or about its landlines, whichever this one is."""
        return self.s.get("lines", {}).get(contacts.phone(phone).get("type", ""), {}) if phone else {}

    def found(self, v: Listed) -> Found:
        raw = {k: getattr(v, k) for k in ("ref", "first", "middle", "last", "gen", "org", "number", "street", "city", "state", "zip", "mail", "phone", "email", "status", "as_of", "part")}
        nm = Name(v.first, v.middle, v.last, v.gen, not self.s.get("either"))
        mail = parse_line(v.mail) if v.mail else None
        of = self.of(v.phone)
        return Found("contact", raw, v.ref, self.s.get("page", ""), v.as_of, {"named": nm.display() or v.org, "name": nm if v.last else None, "org": v.org, "address": make_addr(v.number + " " + v.street, v.city, v.state, v.zip), "more": [mail] if mail and mail.street else [], "phone": v.phone, "email": v.email,
                     "title": self.s.get("title", "") + {"I": ", registration not active", "S": ", registration not active", "ended": ", which has run out"}.get(v.status, ""), "line_type": "", "order": "first", "role": "self", "doubt": self.s.get("doubt", ""), "tested": of.get("tested") or self.s.get("tested", ""), "lasts": of.get("lasts", 0), **({"away": of["doubt"]} if of.get("doubt") else {})})


class NcVoters(FileList):
    """North Carolina's public voter file. A county is fetched the first time a home there is looked up, then kept. Voters wrote the phone number down themselves, some of them long ago."""
    by_county = True

    def __init__(self, spec, http, db=None):
        super().__init__(spec, http, db)
        self._lock, self._tried = threading.Lock(), {}

    def load(self, county: str, tell=lambda n: None) -> int:
        with self._lock:
            return self._load(county, tell)

    def _load(self, county: str, tell=lambda n: None) -> int:
        r = self.http.request("GET", NC_URL.format(n=NC_COUNTIES.index(county) + 1), timeout=600)
        snap, z = day_of(r.headers.get("last-modified", "")), zipfile.ZipFile(io.BytesIO(r.content))
        with z.open(next(x for x in z.namelist() if x.endswith(".txt"))) as f:
            return self.put(({**v, "snapshot": snap} for v in read_nc(f, county)), county, tell)

    def ready(self, county: str):
        """The county's list is there and not older than half a year. One that cannot be fetched is asked for again after an hour, and an old copy serves until then."""
        name = next((c for c in NC_COUNTIES if c.upper() == re.sub(r" (COUNTY|CO)$", "", upper(county))), "")
        if not name:
            return
        with self._lock:                                               # homes looked up side by side: the first one fetches the list, the others wait for it
            with self.db() as s:
                had = s.scalar(select(func.max(Listed.snapshot)).where(Listed.source == self.key, Listed.part == name))
            if had is not None and had >= (date.today() - timedelta(days=183)).isoformat() or self._tried.get(name, 0) > time.time() - 3600:
                return
            self._tried[name] = time.time()
            try:
                self._load(name)
            except SourceError:
                if had is None:
                    raise

    def prepare(self, a: Ask):
        """The lists of the counties where this owner may be registered: the home's own and the one the tax bill goes to."""
        for c in a.counties_in("NC"):
            if self.db and c:
                self.ready(c)

    def contacts(self, a: Ask):
        self.prepare(a)
        return super().contacts(a)


class StateLists(FileList):
    """Lists an office gives to everybody as plain CSV files: who holds a license, with the address and the phone they gave. All of them are fetched the first time an owner in that state is looked up,
    and again when they are a month old.

    spec: files: [{part, url, head, states}], and cols, the place of each column in a line, counted from 0, or its name in the heading:
      name, or people: [first, middle, last, suffix]; org: the name of the business; at and mail: [street, city, state, ZIP], where street can be [street, unit]; phones: [...]; emails: [...], the first good one counts; ref; ends: the day the license runs out
      date: the day it was issued. How old the phone is nobody can say, so this is taken for its age.  status: a voter whose registration is inactive has a word there that starts with I
      part, file and of, in place of files: one list in many files, their address with {} in it, and what goes there for each of them
      file and each, in place of files: one file for each state, {state: what goes into the address}. Only the states of the home and of the owner's mailing address are fetched
      url: with {day} in it when the list carries the day it was made in its name, 12262026
      days: how old a copy may get, 30 when it does not say.  either: the list writes Jane Doe in one line and Doe Jane in the next.  doubt: why its numbers are never more than Low on their own
      away: the same, only for a phone at an office, when the owner's home is no more than the place where the license holder gets the mail. The email is the holder's own wherever the phone rings
      own: 1, a phone or an email that people of two family names gave is left out. It belongs to an office
      tested: what a test said about its phones, for the line below the number
      lines: what tests said about its mobile numbers and its landlines, each on its own, {mobile: {tested, doubt, lasts, office}, "landline or internet phone": {...}}. doubt: why such a phone is never more than Low on its own
        lasts: 1, old ones were right about as often as new ones, so their age does not count.  office: 1 of those tests was about phones at an office: what it said, and away is not for them
      long: about how many minutes it takes, when that is too long for somebody to wait. It is fetched in the background (Registry.fetch_long), and has a database of its own"""
    MOST = 40                                                          # lines kept for one name with one phone: a company that looks after 2,000 homes for other people says nothing about any of them

    def __init__(self, spec, http, db=None):
        files = spec.get("files") or [{"part": st, "url": spec["file"].format(x), "head": 1, "states": [st]} for st, x in spec.get("each", {}).items()]
        super().__init__({**spec, "files": files or [{"part": spec["part"], "url": spec["file"].format(x), "head": 1, "no": x} for x in spec["of"].split()]}, http, db)
        self._lock, self._tried = threading.Lock(), {}

    @staticmethod
    def place(r: list[str], c) -> tuple:
        """(street with its unit, city, state, ZIP) from the columns c."""
        g = lambda i: squash(r[i]) if i < len(r) else ""
        first, more = (g(c[0][0]), g(c[0][1])) if isinstance(c[0], list) else (g(c[0]), "")
        unit = more if re.match(r"#|(?:UNIT|APT|STE|SUITE|LOT)\b", upper(more)) else "# " + more if re.fullmatch(r"[A-Za-z]|(?=.*\d)[\w-]{1,6}", more) else ""
        return squash(first + " " + unit), g(c[1]), upper(g(c[2]))[:2], zip5(g(c[3]))

    def places(self, head: list[str], cols: dict | None = None) -> dict:
        """Where each column stands. Columns given by name are looked for in the heading, so a new column in between does no harm, and one that is gone is not taken for another."""
        word = lambda x: re.sub(r"[^A-Z0-9]", "", upper(x))
        at = {word(x): i for i, x in reversed(list(enumerate(head)))}

        def put(c):
            if isinstance(c, list):
                return [put(x) for x in c]
            if isinstance(c, str) and word(c) not in at:
                raise SourceError("bad", f"The list has no column {c} any more")
            return at[word(c)] if isinstance(c, str) else c
        return {k: put(v) for k, v in (cols or self.s["cols"]).items()}

    def read(self, f: dict, rows):
        c, seen, many, had, today = self.s["cols"], {}, {}, set(), date.today().isoformat()
        for n, r in enumerate(rows):
            if not n and f.get("head"):
                c = self.places(r, f.get("cols"))
                continue
            g = lambda i: squash(r[i]) if i is not None and i < len(r) else ""
            phones = list(dict.fromkeys(p for p in (re.sub(r"\D", "", g(i))[-10:] for i in c["phones"]) if re.fullmatch(r"[2-9]\d\d[2-9]\d{6}", p)))
            email = next((x for x in (g(i).lower() for i in c.get("emails", [])) if re.fullmatch(r"[^@\s,;]+@[^@\s,;]+\.[a-z]{2,}", x)), "")[:200]
            if not phones and not email:
                continue
            if c.get("people"):
                who, org = [Name(*(upper(g(i)).strip(".").replace("'", "") for i in c["people"]))], biz_core(g(c.get("org")))
            else:
                q = parse_owner(g(c["name"]), None, "last")                             # DOE, JANE M is plain. JANE DOE and DOE JANE are told apart by the names themselves
                who, org = q.people[:3], "" if q.people else biz_core(q.raw)
            who = [x for x in who if x.first and x.last]
            key = (" ".join([org, *(x.display() for x in who)]).strip(), phones[0] if phones else email)
            k = hash(key)                                              # the names themselves would take three times the memory
            many[k] = many.get(k, 0) + 1
            if not key[0] or many[k] > self.MOST:
                continue
            street, city, state, z = self.place(r, c["at"])
            m = self.place(r, c["mail"]) if c.get("mail") else ("", "", "", "")
            ends, made = day(g(c.get("ends"))), day(g(c.get("date")))
            ended = bool(ends) and ends < today
            same = hash((*key, *phones[1:], email, street, city, z, *m, ended, made))
            if same in had:                                            # one line for each kind of license, and nothing new in the second
                continue
            had.add(same)
            a = parse_street(street)
            ref = f"{f['part']} {g(c.get('ref')) or key[0]}"[:50]
            for x in who or [Name()]:
                for p in phones or [""]:
                    k = seen[ref] = seen.get(ref, 0) + 1
                    yield dict(source=self.key, part=f["part"], state=state, ref=ref + (f"/{k}" if k > 1 else ""), first=x.first[:60], middle=x.middle[:60], last=x.last[:80], gen=x.gen[:6], org=org[:200], number=a.number[:20], street=a.street[len(a.number):].strip()[:120], city=upper(city)[:60], zip=z,
                               mail=squash(", ".join(v for v in (m[0], m[1], squash(m[2] + " " + m[3])) if v))[:200] if m[0] else "", phone=p, email=email, status="ended" if ended else "I" if upper(g(c.get("status"))).startswith("I") else "", as_of=ends if ended else made, snapshot=today)

    def get(self, f: dict, first: int = 0):
        """The lines of one file, packed or not. first: only so many letters of it, to see what it looks like."""
        t = self.file(f, first)
        if t.read(2) == b"PK":
            z = zipfile.ZipFile(t)
            t = z.open(max(z.infolist(), key=lambda x: x.file_size))
        letters = "utf-8-sig" if tables.utf8(t) else "cp1252"                 # what is not UTF-8 is in the old Windows letters
        t.seek(0)
        return csv.reader(io.TextIOWrapper(t, letters, "replace", newline=""))

    def file(self, f: dict, first: int = 0):
        """The file itself. It goes over the disk and not through the memory, because some are larger than 100 MB."""
        t = tempfile.TemporaryFile()                                   # gone from the disk as soon as nobody reads it any more
        for back in (0, 1) if "{day}" in f["url"] else (1,):           # today's list, and yesterday's until today's is out. In the winter time of the east coast
            made = datetime.now(timezone.utc) - timedelta(hours=5, days=back)
            try:
                self.http.request("GET", f["url"].replace("{day}", made.strftime("%m%d%Y")), timeout=300, into=t, headers={"Range": f"bytes=0-{first}"} if first else None)
                break
            except SourceError as e:
                if back or e.kind != "bad":
                    raise
        t.seek(0)
        return t

    def prepare(self, a: Ask):
        """Every list that can name this owner is there and not too old."""
        where = {a.addr.state, *(p.state for p in a.places)}
        files = [f for f in self.s["files"] if not f.get("states") or where & set(f["states"])]
        if not self.s.get("long"):
            self.fetch(files)
        elif not any(self.made(p) for p in {f["part"] for f in files}):
            raise SourceError("later", f"this long list is still on its way. The computer fetches it in the background, once, and that takes about {self.s['long']} minutes")

    def fetch(self, files: list | None = None):
        """What is missing or too old. A list that cannot be fetched is asked for again after an hour, and an old copy serves until then."""
        files = files or self.s["files"]
        with self._lock:                                               # homes looked up side by side: the first one fetches the lists, the others wait for it
            had = {p: self.made(p) for p in dict.fromkeys(f["part"] for f in files)}
            old, failed = (date.today() - timedelta(days=self.s.get("days", 30))).isoformat(), None
            for part in [p for p, d in had.items() if d < old and self._tried.get(p, 0) < time.time() - 3600]:
                self._tried[part] = time.time()
                try:
                    here = [(f, self.get(f)) for f in files if f["part"] == part]          # fetched before the database is touched: nobody else can write there while a list goes in
                    self.put((v for f, rows in here for v in self.read(f, rows)), part, last=lambda s: self.offices(s, part) if self.s.get("own") else 0)
                except SourceError as e:
                    failed = failed or e
            if failed and not any(had.values()):
                raise failed

    def offices(self, s, part: str) -> int:
        """Takes out every phone and every email that people of two family names gave, and the people who have nothing else."""
        mine, quick = (Listed.source == self.key, Listed.part == part), {"synchronize_session": False}
        for x in (Listed.phone, Listed.email):
            s.execute(update(Listed).where(*mine, x.in_(select(x).where(*mine, x != "").group_by(x).having(func.count(func.distinct(Listed.last)) > 1))).values({x: ""}).execution_options(**quick))
        return s.execute(delete(Listed).where(*mine, Listed.phone == "", Listed.email == "").execution_options(**quick)).rowcount

    def contacts(self, a: Ask):
        if not self.s.get("long"):
            self.prepare(a)
        out, homes = {}, [p for p in [a.addr, *a.places] if p.number]
        for f in super().contacts(a):
            d = f.data
            if self.s.get("away") and not any(compare_addr(d["address"], p)[0] in ("exact", "close") for p in homes):
                own = self.of(d["phone"]).get("office")                # a mobile number is often the person's own, wherever the office is
                d.update({"tested": own} if own else {"away": self.s["away"]})
            k = (d["named"], d["org"], d["phone"], d["address"].key, *(x.key for x in d["more"]))
            if k not in out or out[k].as_of < f.as_of:                 # one person has several licenses with the same phone: the newest one says how old it is
                out[k] = f
        return list(out.values())

    def check(self) -> str:
        """Reads the last list, which is the shortest one."""
        try:
            f = self.s["files"][-1]
            return "" if next(self.read(f, self.get(f, 200000) if self.s.get("long") else self.get(f)), None) else "the list holds nobody with a phone"
        except SourceError as e:
            return str(e)


class CountyLists(StateLists):
    """Voter lists that counties of one state put online on their own, each in a shape of its own: packed, with tabs, or an Excel file. A county's list is fetched the first time a home there is looked up, or a home whose owner gets the mail there.

    spec: files: [{part: the county, url}], and cols like above, for all of them or for one
      page and link, in place of url: the address of the list has its month in it. The page has the newest one, and link is what to look for there"""
    by_county = True

    def prepare(self, a: Ask):
        here = [f for st in self.s["states"] for c in a.counties_in(st) for f in self.s["files"] if f["part"] == c]
        if here:
            self.fetch(here)

    def get(self, f: dict, first: int = 0):
        """The heading and the lines under it. first: the whole file is read all the same, a packed one shows nothing in part."""
        if f.get("page"):
            page = self.http.request("GET", f["page"]).text
            at = re.search(r"""href=["']([^"']*(?:""" + f["link"] + r""")[^"']*)["']""", page)
            if not at:
                raise SourceError("bad", "The page of this county does not show the list any more")
            f = {**f, "url": urljoin(f["page"], html.unescape(at[1]))}
        t = self.file(f)
        try:
            head, rows = tables.lines(t, f["url"].split("?")[0], lambda h: bool(tables.phones(h)))
        except ValueError as e:
            raise SourceError("bad", str(e)) from e
        return chain([head], rows)


def lot(apn: str) -> str:
    """A parcel number without the spaces and dashes every office puts somewhere else."""
    return re.sub(r"[^A-Z0-9]", "", upper(apn))


class RentalRegister(StateLists):
    """A county's register of its rental homes, with one line for each home: its owner, or the agent who answers for the owner, and the address and phone they gave. Ohio law has the owners of its larger counties fill it in.
    The home's own line is found by the parcel number. The owner's other homes are found by the name, and there the address has to fit as well.

    spec, besides part, file and of: cols: lot, name, says, at, phone, date.  owner and agent: what the column says holds for each of them; a line that says something else is left out
      undated: a day on so many lines that it is the day the whole list was moved, and not the day of the form"""

    def get(self, f: dict):
        try:
            return super().get(f)
        except SourceError as e:
            if str(e).endswith("answered 404"):                        # a district without a list of its own any more: the others still count
                return []
            raise

    @staticmethod
    def names(text: str) -> tuple[list, str, str]:
        """(people, company, who answers for them) from what a clerk wrote: DOE;JANE - or DOE, JANE - SAMPLE RENTALS LLC - or POE, ANN - POE REALTY (FOR DOE, JANE OF SAMPLE RENTALS LLC)."""
        def take(t: str, of: bool):
            people, org = [], ""
            for bit in re.split(r"\s-\s|[()/]|-(?=[^-,]*" + FIRM + ")" + (r"|\sOF\s" if of else ""), t):
                q = parse_owner(bit, True, "last")
                people += [x for x in q.people if x.first and x.last]
                org = org or (q.raw if not q.people and " " in q.raw else "")
            return people[:3], org
        t = upper(text).replace(";", ",")
        m = re.search(r"\(?\bFOR\s+(.+?)\)*$", t)
        who, org = take(t[:m.start()] if m else t, False)
        owner = take(m[1], True) if m else ([], "")
        return (*owner, who[0].display() if who else org) if any(owner) else (who, org, "")

    def read(self, f: dict, rows):
        c, seen, today = self.s["cols"], {}, date.today().isoformat()
        for n, r in enumerate(rows):
            g = lambda i: squash(r[i]) if i < len(r) else ""
            key, says, phone = lot(g(c["lot"])), g(c["says"]), re.sub(r"\D", "", g(c["phone"]))[-10:]
            if not n or not key or says not in self.s["owner"] + self.s["agent"] or not re.fullmatch(r"[2-9]\d\d[2-9]\d{6}", phone):
                continue
            who, org, answers = self.names(g(c["name"]))
            street, city, state, z = squash(" ".join(g(i) for i in c["at"][0])), *(upper(g(i)) for i in c["at"][1:])
            a, when = parse_street(street), day(g(c["date"]))
            for x in who or [Name()]:
                k = seen[key] = seen.get(key, 0) + 1
                yield dict(source=self.key, part=f["part"], state=state[:2], ref=f"{key[:40]}/{f['no']}.{k}", first=x.first[:60], middle=x.middle[:60], last=x.last[:80], gen=x.gen[:6], org=biz_core(org)[:200], number=a.number[:20], street=a.street[len(a.number):].strip()[:120], city=city[:60], zip=zip5(z),
                           mail=answers[:200], phone=phone, email="", status="for" if answers else "agent" if says in self.s["agent"] else "", as_of="" if when == self.s.get("undated") else when, snapshot=today)

    def contacts(self, a: Ask):
        self.prepare(a)
        key, rows, out, had = lot(a.apn), self.lines(a), [], set()
        if key and self.db:
            with self.db() as s:
                rows = s.scalars(select(Listed).where(Listed.source == self.key, Listed.ref.like(key + "/%")).order_by(Listed.ref)).all() + rows
        for v in rows:
            who = (v.first, v.last, v.org, v.phone, v.number, v.street, v.mail)
            if who in had:                                             # one owner writes the same line for each of forty homes
                continue
            had.add(who)
            f = self.found(v)
            agent = v.status in ("agent", "for")
            f.data.update(more=[], title=("agent" if agent else "owner") + " on " + self.s["title"], role="manager" if v.status == "for" else "self")
            if v.mail:
                f.data["named"] = v.mail
            if v.ref.startswith(key + "/") and key:
                f.data.update(home="agent" if agent else "owner", site=a.addr, says_owner=not agent)
            out.append(f)
        return out


def day_of(http_date: str) -> str:
    from email.utils import parsedate_to_datetime
    try:
        return parsedate_to_datetime(http_date).strftime("%Y-%m-%d")
    except (TypeError, ValueError):
        return ""
