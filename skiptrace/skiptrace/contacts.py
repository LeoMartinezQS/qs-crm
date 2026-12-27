"""Phone numbers and emails: is it written right, what kind is it, does the domain take mail. Whose it is, is never answered here."""
from __future__ import annotations

import re
import zlib
from functools import lru_cache

import dns.exception
import dns.resolver
import phonenumbers
from email_validator import EmailNotValidError, validate_email

from .config import data_file

FREE = {"gmail.com", "yahoo.com", "hotmail.com", "outlook.com", "aol.com", "icloud.com", "msn.com", "comcast.net", "att.net", "live.com", "me.com", "sbcglobal.net", "verizon.net", "bellsouth.net", "proton.me", "protonmail.com", "ymail.com", "cox.net", "charter.net"}
ROLE = {"info", "admin", "office", "sales", "support", "contact", "billing", "hello", "team", "webmaster", "noreply", "no-reply", "postmaster", "accounting", "leasing", "help"}
THROWAWAY = {"mailinator.com", "guerrillamail.com", "10minutemail.com", "tempmail.com", "yopmail.com", "trashmail.com", "sharklasers.com", "maildrop.cc", "getnada.com", "dispostable.com"}
KIND = {phonenumbers.PhoneNumberType.FIXED_LINE: "landline", phonenumbers.PhoneNumberType.MOBILE: "mobile", phonenumbers.PhoneNumberType.FIXED_LINE_OR_MOBILE: "", phonenumbers.PhoneNumberType.TOLL_FREE: "toll free", phonenumbers.PhoneNumberType.PREMIUM_RATE: "premium", phonenumbers.PhoneNumberType.VOIP: "internet phone"}
LINES = ("", "mobile", "landline or internet phone", "pager")


@lru_cache(1)
def blocks() -> tuple[str, dict[str, bytes]]:
    """The official US number table, made by tools/blocks.py: the day it is from, and for each area code two bits for every block of 1,000 numbers."""
    f = data_file("blocks.bin")
    b = f.read_bytes() if f.exists() else b""
    t = zlib.decompress(b[10:]) if b else b""
    return b[:10].decode(), {t[i:i + 3].decode(): t[i + 3:i + 2003] for i in range(0, len(t), 2003)}


def line(nat: str) -> str:
    """The kind of company that got this number. People can take a number along to another company: a landline's may be on a mobile by now, the other way round is rare. Who runs it today, no free table says."""
    b, i = blocks()[1].get(nat[:3], b""), int(nat[3:7]) - 2000
    return LINES[b[i // 4] >> i % 4 * 2 & 3] if b and i >= 0 else ""


def phone(raw: str) -> dict:
    """{ok, norm, area, country, type, place, why}. A US number alone does not tell a mobile from a landline, so its type comes from the number table, and stays empty when that does not know it."""
    try:
        n = phonenumbers.parse(str(raw or ""), "US")
    except phonenumbers.NumberParseException:
        return {"ok": False, "norm": "", "why": "not a phone number"}
    nat = str(n.national_number)
    if not phonenumbers.is_valid_number(n):
        return {"ok": False, "norm": phonenumbers.format_number(n, phonenumbers.PhoneNumberFormat.E164), "why": "no such number range"}
    if n.country_code == 1 and (nat[3:6] == "555" and nat[6:8] == "01" or len(set(nat)) == 1 or nat[3:] in ("0000000", "9999999", "1234567")):
        return {"ok": False, "norm": phonenumbers.format_number(n, phonenumbers.PhoneNumberFormat.E164), "why": "a placeholder number"}
    from phonenumbers import geocoder
    return {"ok": True, "norm": phonenumbers.format_number(n, phonenumbers.PhoneNumberFormat.E164), "area": nat[:3] if n.country_code == 1 else "", "country": phonenumbers.region_code_for_number(n) or "",
            "type": KIND.get(phonenumbers.number_type(n), "") or (line(nat) if n.country_code == 1 else ""), "place": geocoder.description_for_number(n, "en"), "ext": n.extension or "", "why": "format is valid"}


def show(norm: str) -> str:
    m = re.fullmatch(r"\+1(\d{3})(\d{3})(\d{4})", norm or "")
    return f"({m.group(1)}) {m.group(2)}-{m.group(3)}" if m else norm


def email(raw: str) -> dict:
    """{ok, norm, domain, free, role, throwaway, why}: the way it is written only."""
    try:
        v = validate_email(str(raw or "").strip(), check_deliverability=False)
    except EmailNotValidError as e:
        return {"ok": False, "norm": str(raw or "").strip().lower(), "why": str(e)[:160]}
    d = v.ascii_domain or v.domain
    return {"ok": True, "norm": v.normalized.lower(), "domain": d, "free": d in FREE, "role": v.local_part.lower() in ROLE, "throwaway": d in THROWAWAY, "why": "written correctly"}


class Mail:
    """Asks DNS whether a domain takes mail. No message is ever sent, so a mailbox is never called verified."""

    def __init__(self, resolver=None):
        self.known, self.r = {}, resolver
        if not resolver:
            try:
                self.r = dns.resolver.Resolver()
                self.r.lifetime = 6
            except dns.resolver.NoResolverConfiguration:
                self.r = None

    def domain(self, d: str) -> dict:
        if d in self.known:
            return self.known[d]
        try:
            if not self.r:
                raise dns.exception.DNSException
            mx = [str(x.exchange).rstrip(".") for x in sorted(self.r.resolve(d, "MX"), key=lambda x: x.preference)]
            out = {"mx": "none" if mx in ([""], []) else "yes", "server": mx[0] if mx else ""}
        except dns.resolver.NXDOMAIN:
            out = {"mx": "no domain", "server": ""}
        except dns.resolver.NoAnswer:
            out = {"mx": "none", "server": ""}
        except dns.exception.DNSException:
            return {"mx": "not checked", "server": ""}          # DNS did not answer: that says nothing about the domain, so it is not remembered
        self.known[d] = out
        return out
