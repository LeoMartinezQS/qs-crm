"""The open map of businesses that the Overture Maps Foundation makes new every month, with the phone and the email of each. Free and without a key.

Its files hold the whole world, 13 GB, and nobody has to fetch them: the businesses around one ZIP code are a few megabytes in the middle of one of them, and the end of a file says what lies where.
So the ends, 51 MB together, are kept on this computer once a month, and DuckDB reads the rest where it lies. That is how its makers mean it to be used: https://docs.overturemaps.org/getting-data/cloud-sources/"""
from __future__ import annotations

import io
import json
import math
import re
import shutil
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from datetime import date, datetime, timedelta
from functools import cache
from pathlib import Path
from urllib.parse import urlsplit

import duckdb
import fsspec

from ..config import data_file
from ..net import SourceError
from ..resolve import name_strength
from ..text import Name, biz_core, compare_addr, door, make_addr, squash, upper
from .base import Ask, Connector, Found

TRADES = {"real_estate_service": "real estate", "building_or_construction_service": "building", "home_service": "home services", "rental_service": "rentals", "housing_or_property_service": "housing", "apartment": "apartments", "financial_service": "finance", "legal_service": "legal services"}
OWN = re.compile(r"['’]S?\b")                                          # PAT'S CUTS is Pat's


@cache
def zips() -> dict[str, tuple[float, float, float]]:
    """{ZIP: (latitude, longitude, km from the middle to the edge if it were round)}, made from the table of the Census by tools/zips.py. A ZIP that only has PO boxes is not in it."""
    return {z: (float(a), float(b), float(r)) for z, a, b, r, _ in (x.split() for x in data_file("zips.txt").read_text(encoding="utf-8").splitlines())}


class Far(io.RawIOBase):
    """One file of the map as if it were here: its end is read from this computer, and what comes before from where the file lies."""

    def __init__(self, size: int, end: bytes, get):
        self.size, self.end, self.get, self.at = size, end, get, 0

    def readable(self):
        return True

    seekable = readable

    def tell(self):
        return self.at

    def seek(self, to, whence=0):
        self.at = to + (0, self.at, self.size)[whence]
        return self.at

    def read(self, n=-1):
        a, end = self.at, self.size - len(self.end)
        b = self.at = self.size if n < 0 else min(a + n, self.size)
        if b <= 4:                                                     # DuckDB looks first whether it says PAR1 there, as every such file does
            return b"PAR1"[a:b]
        return (self.get(a, min(b, end) - a) if a < min(b, end) else b"") + self.end[max(a - end, 0):max(b - end, 0)]


class Shelf(fsspec.AbstractFileSystem):
    """Where DuckDB finds overture://3.parquet. files: {3: what opens it}."""
    protocol, cachable = "overture", False

    def __init__(self, files: dict):
        super().__init__()
        self.files = files

    def open(self, path, mode="rb", **_):
        return self.files[int(re.search(r"(\d+)\.parquet$", path)[1])]()

    def info(self, path, **_):
        return {"name": path, "size": self.open(path).size, "type": "file"}

    def modified(self, path):
        return datetime(2000, 1, 1)

    def exists(self, path, **_):
        return True

    def glob(self, path, **_):
        return [path]


def duck(files: dict):
    """DuckDB with these files on its shelf. It must not fetch anything from the web on its own."""
    c = duckdb.connect(config={"autoinstall_known_extensions": "false", "autoload_known_extensions": "false", "threads": 4})
    c.register_filesystem(Shelf(files))
    return c


class OpenMap(Connector):
    """The businesses that carry the owner's name, and the ones at the very door where the owner gets the tax bill. The engine decides what fits, from the facts that come along:

    firm: this business has the company's name in the ZIP code of the home or of the tax bill, but the county does not have its address
    door: what a business at the owner's door has in its name of the owner's: the beginning, or a word that hardly any other around has. Of a person the family name or the first name. "" when there is nothing
    echo: the map has it from a firm that collects what offices publish. It is no second opinion on what an office says"""
    kind, does = "contact", ("contacts",)
    KEEP, MOST = 600, 12                                               # an answer is kept for so many seconds, for the next person who is looked for at the same home, and no more ZIP codes than this
    WIDE = 1.5                                                         # a circle this much wider than a round ZIP code of the same size holds 98 of 100 of its businesses
    RARE, FEW = 3, 2                                                   # a word that only so many names around have ties two of them together. More businesses than this at one door are an office building
    CHAIN = 3                                                          # more phones than this under one name are branches
    ECHO = {"BrightQuery"}

    def __init__(self, spec, http, folder):
        super().__init__(spec, http)
        self.folder = Path(folder) / "openmap"
        self._had, self._one, self._index, self._tried = {}, {}, None, 0.0
        self._lock, self._fetching, self._few = threading.Lock(), threading.Lock(), threading.Semaphore(3)
        self.host = urlsplit(spec["url"]).netloc.lower()
        http.many(self.host, 6)

    # ---------------------------------------------------------- what lies where
    def index(self) -> dict:
        """{release, day, files: [{key, size, boxes: [[west, east, south, north] of each piece of the file]}]}, or nothing yet. The end of file 3 is in the folder with the name of the release, 3.end."""
        if self._index is None:
            try:
                self._index = json.loads((self.folder / "index.json").read_text())
            except (OSError, ValueError):                              # not there yet, or damaged
                return {}
        return self._index

    def _listed(self, what: str, **p) -> list:
        """What the store has, in the words of its list."""
        return re.findall(what, self.http.request("GET", self.s["url"], params={"list-type": 2, **p}).text, re.S)

    def _part(self, key: str, a: int, n: int) -> bytes:
        r = self.http.request("GET", self.s["url"] + key, headers={"Range": f"bytes={a}-{a + n - 1}"}, timeout=60)
        if len(r.content) != n:
            raise SourceError("bad", f"{self.host} sent another part of the file than the one asked for")
        return r.content

    def fetch(self):
        """The ends of the newest files, once a month. Old ones serve until the new ones are there."""
        with self._fetching:
            had = self.index()
            if had and had["day"] >= (date.today() - timedelta(days=self.s.get("days", 30))).isoformat() or self._tried > time.time() - 3600:
                return
            self._tried = time.time()
            try:
                self._take()
            except (SourceError, duckdb.Error, OSError) as e:
                if not had:
                    raise e if isinstance(e, SourceError) else SourceError("bad", f"the open map can't be {'read' if isinstance(e, duckdb.Error) else 'kept on this computer'}: {str(e)[:150]}") from e

    def _keep(self, index: dict | None):
        """From now on this is the table of contents. None: there is none, and the next look at the long lists fetches one."""
        with self._lock:
            f = self.folder / "index.json"
            if index:
                f.with_suffix(".new").write_text(json.dumps(index))
                f.with_suffix(".new").replace(f)                       # in one go, so that nobody ever reads half of it
            else:
                f.unlink(missing_ok=True)
                self._tried = 0.0
            self._index = index

    def _take(self):
        made = max(self._listed(r"<Prefix>release/(\d{4}-\d\d-\d\d\.\d+)/</Prefix>", prefix="release/", delimiter="/"), default="", key=lambda x: (x[:10], int(x[11:])))
        if made and made == self.index().get("release"):
            return self._keep({**self.index(), "day": date.today().isoformat()})
        files = made and self._listed(r"<Key>([^<]+\.parquet)</Key>.*?<Size>(\d+)</Size>", prefix=f"release/{made}/{self.s['part']}")
        if not files:
            raise SourceError("bad", "the open map has no files where they were")
        new, out = self.folder / made, []
        new.mkdir(parents=True, exist_ok=True)
        for n, (key, size) in enumerate(files):
            size = int(size)
            long = int.from_bytes(self._part(key, size - 8, 8)[:4], "little") + 8
            end = self._part(key, size - long, long)
            (new / f"{n}.end").write_bytes(end)
            with duck({n: lambda: Far(size, end, lambda a, k: self._part(key, a, k))}) as c:
                rows = c.execute(f"select row_group_id, path_in_schema, stats_min, stats_max from parquet_metadata('overture://{n}.parquet') where path_in_schema in ('bbox, xmin', 'bbox, ymin')").fetchall()
            box = {(g, p[-4:]): (float(lo), float(hi)) for g, p, lo, hi in rows if lo is not None and hi is not None}
            out.append({"key": key, "size": size, "boxes": [[*box[g, "xmin"], *box[g, "ymin"]] for g, side in sorted(box) if side == "xmin" and (g, "ymin") in box]})
        self._keep({"release": made, "day": date.today().isoformat(), "files": out})
        for old in self.folder.iterdir():
            if old.is_dir() and old != new:
                shutil.rmtree(old, ignore_errors=True)

    # ---------------------------------------------------------- reading
    def _ask(self, cols: str, where: str, box: tuple) -> list[tuple]:
        """Rows of the map between west, east, south and north."""
        (w, e, s, n), wrong = box, []

        def part(key, a, k):
            try:
                return self._part(key, a, k)
            except SourceError as x:                                   # DuckDB stands in between and would only pass on its words
                wrong.append(x)
                raise
        with self._lock:
            files = {i: f for i, f in enumerate(self.index().get("files", [])) if any(b[0] <= e + .0001 and b[1] >= w - .0001 and b[2] <= n + .0001 and b[3] >= s - .0001 for b in f["boxes"])}      # their sides are rounded
            try:
                ends = {i: (self.folder / self.index()["release"] / f"{i}.end").read_bytes() for i in files}
            except OSError:
                ends = None
        if not files:
            return []
        if ends is None:
            self._keep(None)
            raise SourceError("bad", "this map's table of contents is damaged. The computer fetches it again in the background")
        try:
            with self._few, duck({i: lambda f=f, end=ends[i]: Far(f["size"], end, lambda a, k: part(f["key"], a, k)) for i, f in files.items()}) as c:
                return c.execute(f"select {cols} from read_parquet([{', '.join(f"'overture://{i}.parquet'" for i in files)}]) where bbox.xmin between {w} and {e} and bbox.ymin between {s} and {n} and {where}").fetchall()
        except duckdb.Error as x:
            if wrong and str(wrong[0]).endswith("answered 404"):       # an old map is taken away after a while. The next look at the long lists fetches the new one
                self._keep(None)
            raise (wrong or [SourceError("bad", f"the open map can't be read: {str(x)[:150]}")])[0] from x

    def around(self, z: str) -> list[dict]:
        """Every business with a phone in this ZIP code and right around it."""
        with self._lock:
            one = self._one.setdefault(z, threading.Lock())
        with one:                                                      # several people are looked for side by side: the first one asks, the others read along
            at, rows = self._had.get(z, (0, []))
            if time.time() - at > self.KEEP:
                y, x, km = zips()[z]
                up = max(self.WIDE * km, 1) / 111.2
                side = up / max(math.cos(math.radians(y)), .1)
                keys = ("name", "phone", "street", "city", "state", "zip", "kind", "closed", "x", "y")
                rows = [dict(zip(keys, r)) for r in self._ask("names.primary, phones[1], addresses[1].freeform, addresses[1].locality, right(addresses[1].region, 2), left(addresses[1].postcode, 5), basic_category, operating_status = 'permanently_closed', bbox.xmin, bbox.ymin",
                                                              "phones[1] is not null and names.primary is not null", (x - side, x + side, y - up, y + up))]
                with self._lock:
                    self._had = dict([(k, v) for k, v in self._had.items() if k != z and time.time() - v[0] < self.KEEP][1 - self.MOST:] + [(z, (time.time(), rows))])
            return rows

    def more(self, rows: list[dict]):
        """What is only worth reading for the few that count: the email, how sure the map is of the business, and where it has it from."""
        spots, sides = [f"bbox.xmin = {r['x']}::float and bbox.ymin = {r['y']}::float" for r in rows], [sorted(r[k] for r in rows) for k in "xy"]
        got = {(x, y, n, p): v for x, y, n, p, *v in self._ask("bbox.xmin, bbox.ymin, names.primary, phones[1], id, emails[1], confidence, list_transform(sources, lambda s: s.dataset)", f"({' or '.join(spots)})", (*(sides[0][i] for i in (0, -1)), *(sides[1][i] for i in (0, -1))))}
        for r in rows:
            r["id"], r["email"], r["sure"], r["from"] = got.get((r["x"], r["y"], r["name"], r["phone"]), ("", None, None, None))

    # ---------------------------------------------------------- who is looked for
    def prepare(self, a: Ask):
        if not self.index():
            raise SourceError("later", f"this map's table of contents is still on its way. The computer fetches it in the background, once a month, and that takes about {self.s['long']} minutes")

    def contacts(self, a: Ask):
        homes = [p for p in [a.addr, *a.places] if p.number]
        near = list(dict.fromkeys(p.zip for p in [a.addr, *a.places] if p.zip in zips()))[:3]
        if not self.index() or not near or not (a.business or a.person):
            return []
        with ThreadPoolExecutor(len(near)) as pool:
            rows = list({(r["x"], r["y"], r["name"], r["phone"]): r for some in pool.map(self.around, near) for r in some}.values())
        numbers, read = {n for p in homes for n in (p.number, *p.numbers)}, {}
        at = lambda r: read.get(id(r)) or read.setdefault(id(r), make_addr(squash(r["street"]), squash(r["city"]), r["state"] or "", r["zip"] or ""))

        def stands(r, where, unit=False) -> bool:
            m = re.match(r"\s*(\d+)", r["street"] or "")
            return bool(m) and m[1] in numbers and any(compare_addr(at(r), p)[0] in ("exact", "close") and (not unit or door(at(r).unit) == door(p.unit)) for p in where)
        out = []
        if a.business:
            core = biz_core(a.business).replace(" ", "")
            mine = [r for r in rows if len(core) > 2 and upper(r["name"])[:1] in (core[0], "T", "A") and biz_core(r["name"]).replace(" ", "") == core]      # The Oak Tree and A Oak Tree as well
            mine.sort(key=lambda r: (not stands(r, homes), r["zip"] not in near))
            chain = len({r["phone"] for r in mine}) > self.CHAIN
            for r in mine[:self.CHAIN] if chain else mine:
                here, doubt = stands(r, homes), ""
                if chain:
                    doubt = f"the map has {len(mine)} places of this company around there, and this can be a branch that knows nothing about the home"
                elif not here and r["zip"] not in near:
                    doubt = "the business is near the home or the address of the tax bill, but in another ZIP code, so it can be another company with this name"
                out.append(self._found(r, at(r), doubt=doubt, firm="" if here else "a business of this name " + ("in the home's ZIP code" if r["zip"] == a.addr.zip else "in the ZIP code where the tax bill goes" if r["zip"] in near else "right around there")))
        else:
            mine = [r for r in rows if (who := self._person(a.person, r["name"])) and (r["zip"] in near or stands(r, homes)) and not out.append(self._found(r, at(r), who=who))]
        doors = [p for p in a.places[1:] if p.number]                  # where the owner gets the tax bill. Without it nobody knows whether a business at the home is the owner's or the tenant's
        there = [r for r in rows if not any(r is x for x in mine) and stands(r, doors, True)]
        for r in there:
            word = self._word(a, r["name"], rows, doors)
            if word or len({biz_core(x["name"]) for x in there}) <= self.FEW:
                out.append(self._found(r, at(r), door=word))
        best = [f for f in out if f.data.get("door") != ""]
        if best:
            self.more([f.raw for f in best])
        for f in best:
            f.ref, f.data["email"], f.data["echo"] = f.raw["id"], f.raw["email"] or "", bool(self.ECHO & set(f.raw["from"] or []))
            if (f.raw["sure"] or 1) < .4:
                f.data["doubt"] = f.data["doubt"] or "the map itself is not sure that this business exists"
        return out

    @staticmethod
    def _person(n: Name, business: str) -> Name | None:
        """The owner's name inside the name of a business, first and last side by side, in the words of the business: JANE DOE PAINTING, DOE JANE MD."""
        words = lambda t: re.sub(r"[^A-Z ]", " ", OWN.sub("", upper(t))).split()
        w, last = words(business), words(n.last)
        if not last or len(n.first) < 2 or len(w) > 9:
            return None
        for i in range(len(w) - len(last) + 1):
            if w[i:i + len(last)] == last:
                tries = [Name(*x, n.last) for x in ((w[i - 1:i] + [""], w[i - 2:i], w[i + len(last):i + len(last) + 1] + [""])) if len(x) == 2 and len(x[0]) > 1]
                best = max(tries, key=lambda x: name_strength(n, x)[0], default=None)
                if best and name_strength(n, best)[0] >= .6:
                    return best
        return None

    def _word(self, a: Ask, name: str, rows: list[dict], doors: list) -> str:
        """What the name of a business at the owner's door has in common with the owner's. Tried on Florida companies and Colorado voters, 35 to 54 of 100 phones of such a business were the owner's too, and 11 to 16 of the others."""
        if a.person:
            n, w = a.person, set(biz_core(OWN.sub("", upper(name))).split())
            return next((x for x in (n.last, n.first) if len(x) > 2 and set(re.split(r"[ -]", x.replace("'", ""))) <= w), "")
        w, own = biz_core(name).split(), biz_core(a.business).split()
        first = own[:2]
        if w[:len(first)] == first and len(" ".join(first)) > 2:
            return " ".join(first)
        if len(w) > 1 and any(own[i:i + len(w)] == w for i in range(len(own))):
            return " ".join(w)
        no = {x for p in doors for x in f"{p.name} {upper(p.city)}".split()}
        both = {x for x in own if len(x) > 2} & set(w) - no
        has = lambda x: len({biz_core(r["name"]) for r in rows if x in upper(r["name"]) and x in biz_core(r["name"]).split()})
        many, word = min(((has(x), x) for x in both), default=(0, ""))
        return word if many <= self.RARE else ""

    def _found(self, r: dict, at, who: Name | None = None, **facts) -> Found:
        kind = TRADES.get(r["kind"] or "", (r["kind"] or "").replace("_", " "))
        d = {"named": who.display() if who else "", "org": squash(r["name"])[:200], "address": at if at.street else None, "phone": r["phone"], "email": "", "line_type": "", "order": "first", "role": "self", "title": "business on the open map" + (f", {kind}" if kind else ""),
             "tested": self.s.get("tested", ""), **facts}
        d["doubt"] = d.get("doubt") or ("the map says that this business has closed for good" if r["closed"] else "")
        return Found("contact", dict(r), "", self.s["page"], "", {**d, **({"name": who} if who else {})})

    def check(self) -> str:
        try:
            self.fetch()
            return "" if self.around(self.s.get("try", "05401")) else "the map shows no business where many are"
        except SourceError as e:
            return str(e)
