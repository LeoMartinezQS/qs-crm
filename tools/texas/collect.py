"""Reads Zillow alert emails and lists the Texas homes in them that are still for sale.

Runs in the Composio workbench, not here: it needs run_composio_tool, which only exists there. The daily task downloads this file
to /mnt/files/tx/collect.py, sets TX_ACCOUNT (the connected mailbox) and runs `exec(open('/mnt/files/tx/collect.py').read())`.
It only reads: nothing in the mailbox changes. Set TX_EMAIL_DAYS = 120 for a first run.
  1. The emails say which homes: price, last cut, beds, baths, size, address and the Zillow id inside the link.
  2. Zillow's own search connector (free) says which of them are for sale today, at what price, and gives the ZIP and type.
     A home that is pending, sold or off the market is not in that search, so it is left out.
  3. The Census county map gives the county, which the CRM needs for the tax estimate.
Writes /mnt/files/tx/out.json: {"summary": {...}, "rows": [...]}. The bot's texas_email.py puts the rows in the CRM feed.
"""
import collections
import json
import os
import re
import threading
import time
import traceback
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone

DIR = "/mnt/files/tx"
ACCOUNT = globals().get("TX_ACCOUNT", "")
EMAIL_DAYS = globals().get("TX_EMAIL_DAYS", 5)      # how far back to read; 120 fills an empty state
CALL_SECONDS = 50
KEEP = 120                                          # days a home stays on watch after its last email
BLOCK = re.compile(r"\n(For sale[^\n]*|New construction[^\n]*|Coming soon[^\n]*|[A-Z][a-z][^\n]{0,30})\s*\n\s*\$([\d,]+)\+?[ ]*(?:\|\s*([^\n]*))?\n"
                   r"([^\n]*\bbd\b[^\n]*)\n\s*([^\n]+, [A-Z]{2})\b[^\n]*\n(.*?)View (?:this listing|home details) -\s*\n(\S+)", re.S)
TYPES = {"singleFamily": "single_family", "townhome": "townhomes", "multiFamily": "multi_family", "condo": "condos",
         "apartment": "apartment", "manufactured": "mobile", "land": "land"}


def note(**fields):
    json.dump({**fields, "at": datetime.now(timezone.utc).isoformat(timespec="seconds")}, open(f"{DIR}/status.json", "w"))


def parse(message):
    """The homes in one alert email: [(zpid, fields)]."""
    text = "\n" + message["messageText"].replace("\r", "")
    out = []
    for kind, price, cut, facts, address, _, link in BLOCK.findall(text):
        zpid = re.search(r"/(\d+)_zpid", urllib.parse.unquote(link))
        line, city, state = [x.strip() for x in address.rsplit(", ", 2)] if address.count(", ") > 1 else (address, "", "")
        if zpid and state == "TX":
            m = re.search(r"\$([\d.]+)([KM]?)\s*\((\d+/\d+)\)", cut or "")
            out.append((zpid.group(1), {"kind": kind.strip(), "price": int(price.replace(",", "")), "line": line, "city": city,
                                        "cut": round(float(m.group(1)) * {"K": 1e3, "M": 1e6, "": 1}[m.group(2)]) if m else 0,
                                        "cut_on": m.group(3) if m else ""}))
    return out


def call(tool, args, **options):
    """run_composio_tool, given up after CALL_SECONDS: a call can hang for good (Dec 25 2026, Houston), and the callers try again."""
    box = []

    def run():
        try:
            box.append(run_composio_tool(tool, args, **options))  # noqa: F821
        except Exception as e:
            box.append((None, repr(e)))
    t = threading.Thread(target=run, daemon=True)
    t.start()
    t.join(CALL_SECONDS)
    return box[0] if box else (None, f"no answer in {CALL_SECONDS} seconds")


def emails(days):
    token = None
    while True:
        args = {"query": f"from:instant-updates@mail.zillow.com newer_than:{days}d", "max_results": 50, "verbose": True, "include_payload": False}
        if token:
            args["page_token"] = token
        for wait in (2, 5, 0):
            r, e = call("GMAIL_FETCH_EMAILS", args, account=ACCOUNT)
            data = (r or {}).get("data", {})
            if not e and "messages" in data:
                break
            time.sleep(wait)
        else:
            raise RuntimeError(f"mailbox: {e or r}"[:300])
        yield from data["messages"]
        token = data.get("nextPageToken")
        if not token:
            return


def search(city, price, days=None):
    f = {"bedrooms": {"min": 1}, "homeStatuses": ["fsba", "fsbo"], "exclude": ["pending", "underContract", "contingent"],
         "salePrice": {"min": int(price[0]), "max": int(price[1])}}
    if days:
        f["daysOnZillow"] = {"min": days[0], "max": days[1]}
    e = r = None
    for wait in (2, 5, 10, 0):
        r, e = call("ZILLOW_MCP_ZILLOW_PROPERTY_SEARCH", {"request": {"displayLimit": 100, "propertyFiltersRequest": f,
               "propertySearchRegionFiltersRequest": {"propertySearchRegions": [{"name": f"{city}, TX", "regionDisplayName": city}]}}})
        data = (r or {}).get("data", {})
        if not e and "resultCounts" in data:
            return data["resultCounts"].get("totalMatchingCount", 0), [x["result"] for x in data.get("results", [])]
        time.sleep(wait)
    raise RuntimeError(f"Zillow search: {e or r}"[:300])


def zpid_of(home):
    m = re.search(r"/(\d+)_zpid", home.get("homeDetailsPageUrl", ""))
    return m.group(1) if m else ""


FIELDS = ("formattedAddress", "geoRegion", "homeDetailsPageUrl", "homeType", "bedroomCount", "bathroomCount", "livingAreaSquareFeet", "price")


def everything(pool, city, low, high, wanted):
    """The wanted homes that are for sale in the city between two prices: a search shows 100, so a full band is cut in two."""
    found, bands = {}, [(low, high)]
    prices = {z: h["price"] for z, h in wanted.items() if h["city"] == city}
    while bands:
        left = [p for z, p in prices.items() if z not in found]  # no use searching where no home still missing could be
        bands = [b for b in bands if any(.6 * p <= b[1] and b[0] <= 1.15 * p for p in left)]
        again = []
        for band, (n, homes) in zip(bands, pool.map(lambda b: search(city, b), bands)):
            found.update((zpid_of(h), {k: h.get(k) for k in FIELDS}) for h in homes if zpid_of(h) in wanted)
            if n > len(homes) and band[1] > band[0]:
                mid = (band[0] + band[1]) // 2
                again += [(band[0], mid), (mid + 1, band[1])]
        bands = again
    return found


def days_listed(city, home):
    """Days on Zillow, narrowed down with the search's own days filter (the results do not carry it)."""
    price, zpid, low, high = home["price"]["filteredPrice"], zpid_of(home), 0, 1023
    there = lambda a, b: any(zpid_of(h) == zpid for h in search(city, (price, price), (a, b))[1])
    if not there(low, high):
        return None
    while low < high:
        mid = (low + high) // 2
        low, high = (low, mid) if there(low, mid) else (mid + 1, high)
    return low


def days_sweep(pool, city):
    """Days on Zillow of every home for sale in a city, for when many are missing at once: to the day up to 120, to the week up to a year."""
    bands = [(d, d) for d in range(121)] + [(d, d + 6) for d in range(121, 366, 7)]
    out = {}
    for band, (n, homes) in zip(bands, pool.map(lambda b: search(city, (1000, 20000000), b), bands)):
        out.update((zpid_of(h), band[0]) for h in homes)
    return out


COUNTIES = ("https://tigerweb.geo.census.gov/arcgis/rest/services/TIGERweb/State_County/MapServer/1/query?where=STATE%3D%2748%27"
            "&outFields=BASENAME&returnGeometry=true&outSR=4326&geometryPrecision=5&maxAllowableOffset=0.0002&f=geojson")


def county_map():
    """The Census outline of every Texas county, downloaded once: [(name, rings)]."""
    path = f"{DIR}/counties.json"
    if not os.path.exists(path) or os.path.getsize(path) < 1e6:
        with urllib.request.urlopen(COUNTIES, timeout=120) as f, open(path, "wb") as out:
            out.write(f.read())
    out = []
    for f in json.load(open(path))["features"]:
        g = f["geometry"]
        parts = [g["coordinates"]] if g["type"] == "Polygon" else g["coordinates"]
        out.append((f["properties"]["BASENAME"], [ring for part in parts for ring in part]))
    return out


def county(home, shapes):
    """The county the home's map point is in, or by address from the Census geocoder when it has no point."""
    g, a = (home.get("geoRegion") or {}).get("latLong") or {}, home["formattedAddress"]
    if g.get("longitude"):
        x, y = g["longitude"], g["latitude"]
        for name, rings in shapes:
            inside = False
            for ring in rings:
                for (x1, y1), (x2, y2) in zip(ring, ring[1:]):
                    if (y1 > y) != (y2 > y) and x < (x2 - x1) * (y - y1) / (y2 - y1) + x1:
                        inside = not inside
            if inside:
                return name
    url = ("https://geocoding.geo.census.gov/geocoder/geographies/onelineaddress?benchmark=Public_AR_Current&vintage=Current_Current"
           "&layers=Counties&format=json&" + urllib.parse.urlencode({"address": f"{a['line1']}, {a['city']}, TX {a['postalCode']}"}))
    try:
        with urllib.request.urlopen(url, timeout=30) as f:
            return json.load(f)["result"]["addressMatches"][0]["geographies"]["Counties"][0]["BASENAME"]
    except Exception:  # not in the Census map: the CRM then uses the state average for the tax
        return ""


def run():
    if not ACCOUNT:
        raise RuntimeError("set TX_ACCOUNT first")
    start, today = time.time(), datetime.now(timezone.utc).date()
    os.makedirs(DIR, exist_ok=True)
    path = f"{DIR}/state.json"
    state = json.load(open(path)) if os.path.exists(path) else {"homes": {}}
    homes, missed, mails = state["homes"], [], 0
    if state.get("emails_read") != today.isoformat() or globals().get("TX_REREAD"):
        for m in emails(EMAIL_DAYS):
            mails += 1
            found = parse(m)
            if not found:
                missed.append(m["subject"])
            day = m["messageTimestamp"][:10]
            for zpid, new in found:
                h = homes.setdefault(zpid, {"first": day, "last": ""})
                h["first"] = min(h["first"], day)
                if day >= h["last"]:
                    h.update(new, last=day)
        state["emails_read"] = today.isoformat()
        json.dump(state, open(path, "w"))
    limit = (today - timedelta(days=KEEP)).isoformat()
    watch = {z: h for z, h in homes.items() if h["last"] >= limit and not h["kind"].startswith("New construction") and h["city"]}
    cities = collections.defaultdict(list)
    for h in watch.values():
        cities[h["city"]].append(h["price"])
    live = {}
    with ThreadPoolExecutor(6) as pool:
        done = state.setdefault("live", {})  # a run that was cut short goes on where it stopped
        if done.get("on") != today.isoformat():
            done.clear()
            done["on"] = today.isoformat()
        for city, prices in cities.items():
            if city in done:
                live.update(done[city])
                continue
            note(done=False, step=f"for sale now: {city}", seconds=round(time.time() - start))
            done[city] = everything(pool, city, int(min(prices) * .75), int(max(prices) * 1.1), watch)
            live.update(done[city])
            json.dump(state, open(path, "w"))
        note(done=False, step="counties", seconds=round(time.time() - start))
        mine = [(z, watch[z], live[z]) for z in watch if z in live]
        shapes = county_map()
        for z, h, home in mine:
            if not h.get("county"):
                h["county"] = county(home, shapes)
        json.dump(state, open(path, "w"))
        todo = [x for x in mine if not x[1].get("listed")]
        for city, n in collections.Counter(h["city"] for _, h, _ in todo).items():
            if n > 15:
                note(done=False, step=f"days listed: {city}", seconds=round(time.time() - start))
                days = days_sweep(pool, city)
                for z, h, _ in todo:
                    if h["city"] == city and z in days:
                        h["listed"] = (today - timedelta(days=days[z])).isoformat()
                json.dump(state, open(path, "w"))
        todo = [x for x in todo if not x[1].get("listed")]
        for i in range(0, len(todo), 16):
            note(done=False, step=f"days listed, {i} of {len(todo)}")
            part = todo[i:i + 16]
            for (z, h, home), n in zip(part, pool.map(lambda x: days_listed(x[1]["city"], x[2]), part)):
                if n is not None:
                    h["listed"] = (today - timedelta(days=n)).isoformat()
            json.dump(state, open(path, "w"))
    del state["live"]  # the next run asks again
    json.dump(state, open(path, "w"))
    rows = []
    for z, h, home in mine:
        a = home["formattedAddress"]
        rows.append({"zpid": z, "address": a["line1"], "city": a["city"], "state": a["stateOrProvince"], "zip": a["postalCode"], "county": h.get("county", ""),
                     "list_price": home["price"]["filteredPrice"], "beds": home.get("bedroomCount") or "", "baths": home.get("bathroomCount") or "",
                     "sqft": home.get("livingAreaSquareFeet") or "", "type": TYPES.get(home.get("homeType"), home.get("homeType") or ""),
                     "list_date": h.get("listed", ""), "cut": h["cut"], "cut_on": h["cut_on"], "emailed": h["first"], "last_email": h["last"],
                     "url": home["homeDetailsPageUrl"].split("?")[0], "checked": today.isoformat()})
    summary = {"emails": mails, "unread_subjects": missed, "homes_in_emails": len(homes), "watched": len(watch), "rows": len(rows), "no_county": sum(not r["county"] for r in rows), "days_listed_still_missing": sum(not r["list_date"] for r in rows),
               "not_for_sale_now": len(watch) - len(rows), "seconds": round(time.time() - start)}
    json.dump({"summary": summary, "rows": rows}, open(f"{DIR}/out.json", "w"))
    return summary


def background():
    """A workbench call is cut off after a minute, so the work runs on its own and status.json says how it went."""
    try:
        note(done=True, summary=run())
    except Exception:
        note(done=True, error=traceback.format_exc()[-1500:])


if "run_composio_tool" in globals():
    os.makedirs(DIR, exist_ok=True)
    if os.path.exists(f"{DIR}/out.json"):
        os.remove(f"{DIR}/out.json")
    note(done=False, step="started")
    threading.Thread(target=background, daemon=True).start()
    output = "started, read /mnt/files/tx/status.json until done is true"
