"""The engine's own database. SQLite by default, PostgreSQL when ST_DB says so.

What a source answered is kept as it came (raw_record) and never changed. Everything the engine worked out points back to it."""
from __future__ import annotations

import hashlib
import json
import sqlite3
from contextlib import contextmanager
from datetime import datetime, timezone

from sqlalchemy import JSON, CheckConstraint, ForeignKey, Index, Integer, String, Text, TypeDecorator, UniqueConstraint, create_engine, event, inspect, text
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column, sessionmaker


def now() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def sha(x) -> str:
    return hashlib.sha256((x if isinstance(x, str) else json.dumps(x, sort_keys=True, default=str)).encode()).hexdigest()


class Base(DeclarativeBase):
    pass


class Clip(TypeDecorator):
    """Text of at most n letters. A source can send anything: PostgreSQL would refuse a longer text or a zero byte and lose the whole row, SQLite would
    take it. Both now store the same. The full text is always in raw_record."""
    impl, cache_ok = String, True

    def process_bind_param(self, v, dialect):
        return v.replace("\x00", "")[:self.impl.length] if isinstance(v, str) else v


ID = lambda: mapped_column(Integer, primary_key=True)
FK = lambda t, **k: mapped_column(ForeignKey(t + ".id"), index=True, **k)
S = lambda n=200, **k: mapped_column(Clip(n), default="", **k)
N = lambda: mapped_column(Integer, default=0)
J = lambda f: mapped_column(JSON, default=f)
AT = lambda **k: mapped_column(String(20), default=now, **k)


class Source(Base):
    """Every place data comes from, with its terms. origin = who first wrote the record down: two sources of one origin count once."""
    __tablename__ = "source"
    id: Mapped[int] = ID()
    key: Mapped[str] = mapped_column(String(160), unique=True)
    name: Mapped[str] = S(300)
    kind: Mapped[str] = S(40, index=True)      # parcel | deeds | business | contact | geocoder | tax | crm | file
    url: Mapped[str] = S(600)
    origin: Mapped[str] = S(120)
    reliability: Mapped[int] = mapped_column(Integer, default=50)
    license: Mapped[str] = S(20)               # open | public | restricted | unknown
    license_text: Mapped[str] = mapped_column(Text, default="")
    attribution: Mapped[str] = S(300)
    enabled: Mapped[int] = mapped_column(Integer, default=1)
    health: Mapped[str] = S(20)                # ok | failing | blocked | '' (not used yet)
    fails: Mapped[int] = N()
    last_ok: Mapped[str] = S(20)
    last_error: Mapped[str] = S(300)
    config: Mapped[dict] = J(dict)


class County(Base):
    __tablename__ = "coverage"
    fips: Mapped[str] = mapped_column(String(5), primary_key=True)
    state: Mapped[str] = S(2, index=True)
    name: Mapped[str] = S(80)
    status: Mapped[str] = S(20, index=True)    # tested | not_tested | partial | manual | down | none
    assessor_url: Mapped[str] = S(300)
    recorder_url: Mapped[str] = S(300)
    gis: Mapped[int] = N()
    parcels: Mapped[int] = N()
    owner: Mapped[int] = N()                   # percent of the sampled parcels where it is filled in
    mailing: Mapped[int] = N()
    api: Mapped[int] = N()
    bulk: Mapped[int] = N()
    share: Mapped[int] = N()                   # parcels in the layer against homes in the county, percent
    restrictions: Mapped[str] = mapped_column(Text, default="")
    license: Mapped[str] = S(20)
    sources: Mapped[list] = J(list)            # keys of source rows, best first
    last_ok: Mapped[str] = S(20)
    last_checked: Mapped[str] = S(20)
    health: Mapped[str] = S(20)
    note: Mapped[str] = mapped_column(Text, default="")


class Property(Base):
    __tablename__ = "property"
    __table_args__ = (Index("ix_property_apn", "fips", "apn"),)
    id: Mapped[int] = ID()
    key: Mapped[str] = mapped_column(String(300), unique=True)
    lead_id: Mapped[str] = S(40, index=True)
    line: Mapped[str] = S(300)
    number: Mapped[str] = S(20)
    street: Mapped[str] = S(200)
    unit: Mapped[str] = S(20)
    city: Mapped[str] = S(80)
    state: Mapped[str] = S(2, index=True)
    zip: Mapped[str] = S(5)
    county: Mapped[str] = S(80)
    fips: Mapped[str] = S(5, index=True)
    apn: Mapped[str] = S(60)
    lat: Mapped[float | None]
    lon: Mapped[float | None]
    use: Mapped[str] = S(160)
    assessed: Mapped[float | None]             # the county's figure for tax, never a market value
    market: Mapped[float | None]               # the county's own market or appraised figure, when it gives one
    year_built: Mapped[str] = S(4)
    sqft: Mapped[float | None]
    acres: Mapped[float | None]
    owner: Mapped[str] = S(300, index=True)    # what the best current record says, word for word
    owner_kind: Mapped[str] = S(20)
    mailing: Mapped[str] = S(300)
    flags: Mapped[dict] = J(dict)              # {filter: {on, why, source}}
    summary: Mapped[dict] = J(dict)
    created: Mapped[str] = AT()
    researched: Mapped[str] = S(20)


class RawRecord(Base):
    """Exactly what a source answered. A new answer is a new row."""
    __tablename__ = "raw_record"
    __table_args__ = (UniqueConstraint("source_id", "hash"),)
    id: Mapped[int] = ID()
    source_id: Mapped[int] = FK("source")
    ref: Mapped[str] = S(200)
    url: Mapped[str] = S(1000)
    body: Mapped[dict] = mapped_column(JSON)
    hash: Mapped[str] = S(64)
    as_of: Mapped[str] = S(20)                 # the date the source gives its own data
    fetched: Mapped[str] = AT()
    seen: Mapped[str] = AT()                   # last time the same answer came back


class Person(Base):
    __tablename__ = "person"
    id: Mapped[int] = ID()
    first: Mapped[str] = S(60)
    middle: Mapped[str] = S(60)
    last: Mapped[str] = S(80, index=True)
    gen: Mapped[str] = S(6)
    display: Mapped[str] = S(200)
    variants: Mapped[list] = J(list)
    created: Mapped[str] = AT()


class Business(Base):
    __tablename__ = "business"
    id: Mapped[int] = ID()
    key: Mapped[str] = S(250, index=True)
    display: Mapped[str] = S(250)
    kind: Mapped[str] = S(20)                  # business | trust | government | church
    state: Mapped[str] = S(2)
    number: Mapped[str] = S(60)
    status: Mapped[str] = S(60)
    formed: Mapped[str] = S(20)
    created: Mapped[str] = AT()


class Address(Base):
    __tablename__ = "address"
    id: Mapped[int] = ID()
    key: Mapped[str] = mapped_column(String(300), unique=True)
    line: Mapped[str] = S(300)
    city: Mapped[str] = S(80)
    state: Mapped[str] = S(2)
    zip: Mapped[str] = S(5)


class Link(Base):
    """Who is tied to what, and which record says so. role: owner, past_owner, mailing, officer, agent, resident, business_address"""
    __tablename__ = "link"
    id: Mapped[int] = ID()
    key: Mapped[str] = mapped_column(String(64), unique=True)
    role: Mapped[str] = S(30, index=True)
    property_id: Mapped[int | None] = FK("property", nullable=True)
    person_id: Mapped[int | None] = FK("person", nullable=True)
    business_id: Mapped[int | None] = FK("business", nullable=True)
    of_business_id: Mapped[int | None] = FK("business", nullable=True)
    address_id: Mapped[int | None] = FK("address", nullable=True)
    raw_id: Mapped[int | None] = FK("raw_record", nullable=True)
    title: Mapped[str] = S(120)
    since: Mapped[str] = S(20)
    until: Mapped[str] = S(20)
    current: Mapped[int] = mapped_column(Integer, default=1)


class Transfer(Base):
    """One sale or deed. seller and buyer are the words of the record."""
    __tablename__ = "transfer"
    __table_args__ = (UniqueConstraint("property_id", "date", "deed", "buyer"),)
    id: Mapped[int] = ID()
    property_id: Mapped[int] = FK("property")
    raw_id: Mapped[int] = FK("raw_record")
    date: Mapped[str] = S(10)
    price: Mapped[float | None]
    deed: Mapped[str] = S(80)
    kind: Mapped[str] = S(120)
    seller: Mapped[str] = S(300)
    buyer: Mapped[str] = S(300)


class Contact(Base):
    """A phone number or email. What it is and whose it is are different questions: whose it is lives in contact_claim."""
    __tablename__ = "contact"
    __table_args__ = (UniqueConstraint("kind", "norm"), CheckConstraint("kind in ('phone','email')"))
    id: Mapped[int] = ID()
    kind: Mapped[str] = S(8)
    norm: Mapped[str] = S(200)
    country: Mapped[str] = S(4)
    checks: Mapped[dict] = J(dict)             # format, line type, domain, MX: each with its source and date
    first_seen: Mapped[str] = AT()
    last_checked: Mapped[str] = S(20)


class Claim(Base):
    """One record saying this number or email belongs to this person or business."""
    __tablename__ = "contact_claim"
    __table_args__ = (UniqueConstraint("contact_id", "raw_id", "named"),)
    id: Mapped[int] = ID()
    contact_id: Mapped[int] = FK("contact")
    raw_id: Mapped[int] = FK("raw_record")
    property_id: Mapped[int | None] = FK("property", nullable=True)
    original: Mapped[str] = S(200)
    named: Mapped[str] = S(250)                # the name on the record
    at_address: Mapped[str] = S(300)
    line_type: Mapped[str] = S(30)
    verdict: Mapped[str] = S(20)               # what a person on the team found out: owner | wrong | disconnected
    as_of: Mapped[str] = S(20)
    found: Mapped[str] = AT()


class Evidence(Base):
    __tablename__ = "evidence"
    __table_args__ = (UniqueConstraint("property_id", "field", "raw_id", "value"),)
    id: Mapped[int] = ID()
    property_id: Mapped[int] = FK("property")
    raw_id: Mapped[int] = FK("raw_record")
    field: Mapped[str] = S(40, index=True)     # owner | mailing | phone | email | entity
    value: Mapped[str] = S(500)
    subject: Mapped[str] = S(300)              # which phone or email this is about
    stance: Mapped[str] = S(12)                # agrees | conflicts | outdated | repeat | info
    why: Mapped[str] = S(400)
    at: Mapped[str] = AT()


class Match(Base):
    """Every decision that two records are, or are not, the same person or business, and why."""
    __tablename__ = "identity_match"
    __table_args__ = (UniqueConstraint("property_id", "left", "right", "raw_id"),)
    id: Mapped[int] = ID()
    property_id: Mapped[int | None] = FK("property", nullable=True)
    left: Mapped[str] = S(300)
    right: Mapped[str] = S(300)
    raw_id: Mapped[int | None] = FK("raw_record", nullable=True)
    method: Mapped[str] = S(20)                # exact | fuzzy | splink | reviewer
    score: Mapped[int] = N()
    decision: Mapped[str] = S(12, index=True)  # same | review | different
    why: Mapped[list] = J(list)
    at: Mapped[str] = AT()
    ruled_by: Mapped[str] = S(80)


class Score(Base):
    __tablename__ = "score"
    __table_args__ = (UniqueConstraint("property_id", "kind", "subject"),)
    id: Mapped[int] = ID()
    property_id: Mapped[int] = FK("property")
    kind: Mapped[str] = S(8)                   # owner | phone | email
    subject: Mapped[str] = S(300)
    value: Mapped[int] = N()
    band: Mapped[str] = S(12, index=True)      # verified | probable | uncertain | conflicting | not_found
    why: Mapped[list] = J(list)
    model: Mapped[str] = S(20)
    at: Mapped[str] = AT()
    grade: Mapped[str] = S(12)                 # VERIFIED | HIGH | MEDIUM | LOW | UNVERIFIED for a phone or email, and grade_why says why
    grade_why: Mapped[str] = S(600)
    basis: Mapped[dict] = J(dict)              # what the grade was worked out from: {claims, others, check}, so that a finding of the team can change it without asking the sources again


class Mark(Base):
    """What a person on the team found out about a number or an email of one property's owner. Every ruling stays: the newest one counts."""
    __tablename__ = "contact_mark"
    __table_args__ = (Index("ix_mark_contact", "kind", "norm"),)
    id: Mapped[int] = ID()
    property_id: Mapped[int] = FK("property")
    kind: Mapped[str] = S(8)
    norm: Mapped[str] = S(200)
    mark: Mapped[str] = S(20)                  # correct | incorrect | shared | disconnected | wrong_person | unable | review
    note: Mapped[str] = S(300)
    by: Mapped[str] = S(80)
    at: Mapped[str] = AT()


class Job(Base):
    __tablename__ = "job"
    id: Mapped[int] = ID()
    name: Mapped[str] = S(200)
    kind: Mapped[str] = S(20)
    state: Mapped[str] = S(12, index=True)     # queued | running | paused | done | cancelled
    total: Mapped[int] = N()
    by: Mapped[str] = S(80)
    file_hash: Mapped[str] = S(64, index=True)
    options: Mapped[dict] = J(dict)
    report: Mapped[dict] = J(dict)
    created: Mapped[str] = AT()
    started: Mapped[str] = S(20)
    ended: Mapped[str] = S(20)


class Item(Base):
    __tablename__ = "job_item"
    __table_args__ = (UniqueConstraint("job_id", "key"), Index("ix_item_todo", "state", "retry_at"))
    id: Mapped[int] = ID()
    job_id: Mapped[int] = FK("job")
    row: Mapped[int] = N()
    key: Mapped[str] = S(300)
    input: Mapped[dict] = J(dict)
    state: Mapped[str] = S(12)                 # queued | running | done | failed | bad
    tries: Mapped[int] = N()
    retry_at: Mapped[str] = S(20)
    lease: Mapped[str] = S(60)
    property_id: Mapped[int | None] = FK("property", nullable=True)
    outcome: Mapped[str] = S(40)
    note: Mapped[str] = S(500)
    ms: Mapped[int] = N()
    ended: Mapped[str] = S(20)


class Review(Base):
    """A proposed change to one field of one lead. The CRM is only ever changed from an approved row."""
    __tablename__ = "review"
    id: Mapped[int] = ID()
    op: Mapped[str] = mapped_column(String(64), unique=True)       # the same proposal always has the same number, so it is never applied twice
    property_id: Mapped[int] = FK("property")
    lead_id: Mapped[str] = S(40, index=True)
    field: Mapped[str] = S(20)                 # owner | mailing | phone | email | parcel
    old: Mapped[str] = S(1000)
    new: Mapped[str] = S(500)
    band: Mapped[str] = S(12)
    score: Mapped[int] = N()
    source: Mapped[str] = S(300)
    source_url: Mapped[str] = S(1000)
    found: Mapped[str] = S(20)
    support: Mapped[list] = J(list)
    against: Mapped[list] = J(list)
    state: Mapped[str] = S(12, index=True)     # open | approved | rejected | wrong | research | conflict | superseded | applied
    note: Mapped[str] = S(500)
    by: Mapped[str] = S(80)
    decided: Mapped[str] = S(20)
    created: Mapped[str] = AT()


class Change(Base):
    """What was written to the CRM, with the value that was there before."""
    __tablename__ = "crm_change"
    id: Mapped[int] = ID()
    review_id: Mapped[int] = FK("review")
    op: Mapped[str] = mapped_column(String(64), unique=True)
    lead_id: Mapped[str] = S(40)
    field: Mapped[str] = S(20)
    before: Mapped[str] = S(1000)
    after: Mapped[str] = S(1000)
    result: Mapped[str] = S(20)                # applied | already | conflict | failed
    message: Mapped[str] = S(300)
    by: Mapped[str] = S(80)
    at: Mapped[str] = AT()


class Suppressed(Base):
    __tablename__ = "suppression"
    __table_args__ = (UniqueConstraint("kind", "norm"),)
    id: Mapped[int] = ID()
    kind: Mapped[str] = S(12)                  # phone | email | person
    norm: Mapped[str] = S(300)
    reason: Mapped[str] = S(40)                # dnc | asked | wrong | deleted
    note: Mapped[str] = S(300)
    by: Mapped[str] = S(80)
    at: Mapped[str] = AT()


class DncList(Base):
    """Area codes whose Do Not Call list was loaded, and when. A number outside them is 'not checked', never 'clear'."""
    __tablename__ = "dnc_list"
    area: Mapped[str] = mapped_column(String(3), primary_key=True)
    loaded: Mapped[str] = S(20)
    count: Mapped[int] = N()


class DncNumber(Base):
    __tablename__ = "dnc_number"
    norm: Mapped[str] = mapped_column(String(10), primary_key=True)


class Listed(Base):
    """People and their contacts from a file loaded into the engine: a public voter file, or a list the team already has the right to use."""
    __tablename__ = "listed"
    __table_args__ = (Index("ix_listed_name", "last", "first"), Index("ix_listed_addr", "zip", "number"), UniqueConstraint("source", "ref"))
    id: Mapped[int] = ID()
    source: Mapped[str] = S(160)
    part: Mapped[str] = S(60, index=True)      # county of a voter file
    state: Mapped[str] = S(2)
    ref: Mapped[str] = S(64)
    first: Mapped[str] = S(60)
    middle: Mapped[str] = S(60)
    last: Mapped[str] = S(80)
    gen: Mapped[str] = S(6)
    org: Mapped[str] = S(200, index=True)      # company name in its short form
    number: Mapped[str] = S(20)
    street: Mapped[str] = S(120)
    city: Mapped[str] = S(60)
    zip: Mapped[str] = S(5)
    mail: Mapped[str] = S(200)
    phone: Mapped[str] = S(20, index=True)
    email: Mapped[str] = S(200)
    status: Mapped[str] = S(12)
    as_of: Mapped[str] = S(10)
    snapshot: Mapped[str] = S(10)


class Setting(Base):
    __tablename__ = "setting"
    key: Mapped[str] = mapped_column(String(60), primary_key=True)
    value: Mapped[dict] = mapped_column(JSON)


class Audit(Base):
    __tablename__ = "audit"
    id: Mapped[int] = ID()
    at: Mapped[str] = AT(index=True)
    who: Mapped[str] = S(80)
    what: Mapped[str] = S(60, index=True)
    on: Mapped[str] = S(120)
    detail: Mapped[dict] = J(dict)
    prev: Mapped[str] = S(64)
    hash: Mapped[str] = S(64)                  # every line holds the fingerprint of the line before it, so a missing or changed line shows


class Defect(Base):
    __tablename__ = "defect"
    id: Mapped[int] = ID()
    at: Mapped[str] = AT()
    what: Mapped[str] = mapped_column(Text, default="")
    severity: Mapped[str] = S(10)
    cause: Mapped[str] = mapped_column(Text, default="")
    fix: Mapped[str] = mapped_column(Text, default="")
    retest: Mapped[str] = mapped_column(Text, default="")
    state: Mapped[str] = S(10)
    origin: Mapped[str] = S(20)


class Benchmark(Base):
    __tablename__ = "benchmark"
    id: Mapped[int] = ID()
    at: Mapped[str] = AT()
    name: Mapped[str] = S(60)
    data: Mapped[str] = S(20)                  # real | made_up
    n: Mapped[int] = N()
    result: Mapped[dict] = J(dict)
    note: Mapped[str] = mapped_column(Text, default="")


def connect(url: str, tables=None):
    """tables: only these are made there, and not all of them."""
    lite = url.startswith("sqlite")
    if lite and ":memory:" not in url:
        from pathlib import Path
        Path(url[10:]).parent.mkdir(parents=True, exist_ok=True)
    eng = create_engine(url, hide_parameters=True, **({"connect_args": {"check_same_thread": False, "timeout": 180}} if lite else {"pool_pre_ping": True, "pool_size": 12}))
    if lite:
        @event.listens_for(eng, "connect")
        def _on(c, _):
            for p in ("journal_mode=WAL", "synchronous=NORMAL", "foreign_keys=ON", "busy_timeout=180000"):
                c.execute("PRAGMA " + p)
    _grow(eng, "" if tables else url)
    Base.metadata.create_all(eng, tables=tables)
    return eng, sessionmaker(eng, expire_on_commit=False)


@contextmanager
def roomy(db):
    """For a long list that goes in: its index fits into the memory meanwhile, which takes a third of the time. Afterwards the memory and the disk get their room back."""
    with db() as s:
        lite = s.bind.dialect.name == "sqlite"
        if lite:
            s.execute(text("PRAGMA cache_size=-200000"))
        try:
            yield s
        finally:
            s.rollback()                                       # whatever was not said to be good
            for p in ("cache_size=-2000", "shrink_memory", "wal_checkpoint(TRUNCATE)") if lite else ():
                s.execute(text("PRAGMA " + p))


def _grow(eng, url: str):
    """A database made by an earlier version gets the columns that came later. Columns are only ever added, so the version before can still read it, and a copy is kept first."""
    have = inspect(eng)
    todo = [(t, c) for t in Base.metadata.sorted_tables if have.has_table(t.name) for c in t.columns if c.name not in {x["name"] for x in have.get_columns(t.name)}]
    if not todo:
        return
    if url.startswith("sqlite") and ":memory:" not in url:
        _copy(url[10:])
    with eng.begin() as c:
        for t, col in todo:
            empty = "0" if isinstance(col.type, Integer) else "'{}'" if isinstance(col.type, JSON) else "''"
            c.execute(text(f"ALTER TABLE {t.name} ADD COLUMN {col.name} {col.type.compile(eng.dialect)} DEFAULT {empty}"))


def _copy(file: str):
    """Everything but the big public lists, which can be fetched again, goes to backup-DATE.db in the same folder. The three newest are kept."""
    from pathlib import Path
    f = Path(file)
    to = f.with_name(f"backup-{now()[:16].replace(':', '')}.db")
    to.unlink(missing_ok=True)
    c = sqlite3.connect(f, timeout=180)
    try:
        c.execute("ATTACH DATABASE ? AS b", (str(to),))
        for n, in c.execute("SELECT name FROM main.sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT IN ('listed', 'dnc_number')").fetchall():
            c.execute(f'CREATE TABLE b."{n}" AS SELECT * FROM main."{n}"')
        c.commit()
    finally:
        c.close()
    for old in sorted(f.parent.glob("backup-*.db"))[:-3]:
        old.unlink(missing_ok=True)
