"""Connectors that need their own way of asking: county parcel layers, the Census geocoder, the NPI registry, SEC EDGAR and the North Carolina voter file."""
from __future__ import annotations

import csv
import io
import re
import zipfile
import xml.etree.ElementTree as ET

from sqlalchemy import delete, select

from ..db import Voter
from ..net import SourceError
from ..text import Name, make_addr, parse_street, squash, upper, zip5
from .arcgis import Layer, day, pick_site
from .base import Ask, Connector, Found


class Parcels(Connector):
    kind, does = "parcel", ("parcel",)

    def __init__(self, spec, http):
        super().__init__(spec, http)
        self.layer = Layer(spec, http)

    def _found(self, row: dict, how: str) -> Found:
        d = self.layer.record(row)
        d["how"] = how
        return Found("parcel", row, d["apn"], self.s["url"], d["as_of"] or self.s.get("as_of", ""), d)

    def parcel(self, a: Ask):
        """([the parcel], how it was found). Several parcels at one address come back as several, and nobody picks one by guessing."""
        if a.apn and self.layer.c.get("apn"):
            rows = self.layer.by_apn(a.apn)
            if rows:
                return [self._found(r, "parcel number matches") for r in rows[:5]], "parcel number matches"
        if not a.addr.number:
            return [], "no house number to search by"
        rows = self.layer.by_address(a.addr)
        row, why, pool = pick_site(self.layer, rows, a.addr)
        if row:
            return [self._found(row, why)], why
        if pool and "share this address" in why:
            return [self._found(r, why) for r in pool[:25]], why
        if a.lat and not rows:                                       # the roll may spell the street its own way: ask what lies under the map point
            hits = self.layer.by_point(a.lat, a.lon)
            near = [r for r in hits if self.layer.site(r).number == a.addr.number]
            if len(near) == 1:
                return [self._found(near[0], "found under the map point, house number matches")], "found under the map point, house number matches"
            if len(hits) == 1 and not self.layer.site(hits[0]).number:
                return [self._found(hits[0], "found under the map point only, the record has no address")], "found under the map point only, the record has no address"
        return [], why

    def owned_by(self, name: str, n=100) -> list[Found]:
        return [self._found(r, "owner name search") for r in self.layer.by_owner(name, n)]

    def check(self) -> str:
        try:
            have = {f["name"] for f in self.http.json(self.s["url"], {"f": "json"}).get("fields", [])}
            gone = [c for c in self.layer.c.values() if c not in have]
            if gone:
                return "columns are missing: " + ", ".join(gone[:6])
            return "" if self.layer.query(n=1) else "the layer is empty"
        except SourceError as e:
            return str(e)


class Census:
    """US Census geocoder: address to county, ZIP and map point. Free, no key."""
    URL = "https://geocoding.geo.census.gov/geocoder/geographies/onelineaddress"

    def __init__(self, http):
        self.http = http

    def find(self, line: str) -> dict | None:
        j = self.http.json(self.URL, {"address": line, "benchmark": "Public_AR_Current", "vintage": "Current_Current", "layers": "Counties", "format": "json"}, timeout=60, tries=2)
        m = (j.get("result") or {}).get("addressMatches") or []
        if not m:
            return None
        k, c, p = ((m[0].get("geographies") or {}).get("Counties") or [{}])[0], m[0].get("coordinates") or {}, m[0].get("addressComponents") or {}
        return {"fips": k.get("GEOID", ""), "county": k.get("BASENAME", ""), "lat": c.get("y"), "lon": c.get("x"), "matched": m[0].get("matchedAddress", ""), "zip": p.get("zip", ""), "city": p.get("city", ""), "state": p.get("state", ""), "several": len(m) > 1}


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
        yield dict(state="NC", county=county, ref=r["ncid"], first=upper(r["first_name"]).replace("'", ""), middle=upper(r["middle_name"]).replace("'", ""), last=upper(r["last_name"]).replace("'", ""), gen=upper(r["name_suffix_lbl"]).strip("."),
                   number=a.number, street=a.street[len(a.number) + 1:][:100], city=upper(r["res_city_desc"]), zip=zip5(r["zip_code"]), mail=mail[:200], phone=ph if len(ph) == 10 else "", status=r["status_cd"], registered=day(r.get("registr_dt")))


class NcVoters(Connector):
    """North Carolina's public voter file, loaded county by county into the engine's own database (Settings). Voters write their phone number down themselves, some of them long ago."""
    kind, does = "contact", ("contacts",)

    def __init__(self, spec, http, db=None):
        super().__init__(spec, http)
        self.db = db

    def load(self, county: str, tell=lambda n: None) -> int:
        n = NC_COUNTIES.index(county) + 1
        r = self.http.request("GET", NC_URL.format(n=n), timeout=600)
        snap = day_of(r.headers.get("last-modified", ""))
        z = zipfile.ZipFile(io.BytesIO(r.content))
        total, batch = 0, []
        with self.db() as s, z.open(next(x for x in z.namelist() if x.endswith(".txt"))) as f:
            s.execute(delete(Voter).where(Voter.state == "NC", Voter.county == county))
            for v in read_nc(f, county):
                batch.append({**v, "snapshot": snap})
                if len(batch) == 5000:
                    s.execute(Voter.__table__.insert(), batch)
                    total += len(batch)
                    batch = []
                    tell(total)
            if batch:
                s.execute(Voter.__table__.insert(), batch)
                total += len(batch)
            s.commit()
        return total

    def loaded(self) -> dict:
        from sqlalchemy import func
        with self.db() as s:
            return {c: {"people": n, "phones": p, "snapshot": d} for c, n, p, d in s.execute(select(Voter.county, func.count(), func.sum((Voter.phone != "").cast(__import__("sqlalchemy").Integer)), func.max(Voter.snapshot)).group_by(Voter.county))}

    def contacts(self, a: Ask):
        n = a.person
        if not n or not n.last or not self.db:
            return []
        with self.db() as s:
            q = select(Voter).where(Voter.last == n.last.replace("'", ""))
            if n.first:
                q = q.where(Voter.first.like(n.first[:1] + "%"))
            rows = s.scalars(q.limit(400)).all()
        out = []
        for v in rows:
            raw = {k: getattr(v, k) for k in ("ref", "first", "middle", "last", "gen", "number", "street", "city", "zip", "mail", "phone", "status", "registered", "county")}
            out.append(Found("contact", raw, v.ref, "https://www.ncsbe.gov/results-data/voter-registration-data", v.registered,
                             {"named": Name(v.first, v.middle, v.last, v.gen).display(), "name": Name(v.first, v.middle, v.last, v.gen), "org": "", "address": make_addr(v.number + " " + v.street, v.city, "NC", v.zip), "phone": v.phone, "email": "", "title": "phone the voter gave" + (", registration not active" if v.status != "A" else ""), "line_type": "", "order": "first"}))
        return out


def day_of(http_date: str) -> str:
    from email.utils import parsedate_to_datetime
    try:
        return parsedate_to_datetime(http_date).strftime("%Y-%m-%d")
    except (TypeError, ValueError):
        return ""
