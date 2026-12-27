# SkipTrace

One press on **Find owner's phone number**, on any lead or for a typed address, looks up who owns the home and which phone numbers free public records and an open map of businesses tie to that owner. The answer opens in the CRM, with the source, the date and how sure it is. Nothing in it costs money, no people-search site is opened, linked or read, and nothing in it calls, texts or emails anyone.

## Put it on your computer (Windows 10 or 11)

1. Open the CRM, go to **Skip trace** and click **Download for Windows**. Run `QuickSellSkipTraceSetup.exe`. Windows may say the publisher is unknown, because the file is not signed: click **More info**, then **Run anyway**. No administrator password is needed.
2. The CRM opens by itself, connected. If Chrome asks whether the page may reach devices on your local network, click **Allow**: that is the CRM talking to the program on your own computer.
3. It starts with Windows from then on. To connect another browser on the same computer, open **QuickSell SkipTrace** in the Start menu.

The installer brings everything it needs. Nothing else has to be installed: no Python, no database, no browser add-on, no account and no key.

## Use it

* **On a lead:** press **Find owner's phone number**. Most homes take under half a minute. The first home in a state or county can take a minute or two, because its official lists are fetched once. The best number of High or Medium confidence goes on the lead by itself, behind the numbers that are there. A Low one waits for your click, and an Unverified one is only shown.
* **Any address:** **Skip trace > Find a phone number**.
* **Text this number** opens your own text template. Nothing is sent before you press Send.
* **A home that its owner sells alone** (FSBO): the number on such a listing is a listing service's. Without a good number for the owner, the window says whose it is and writes the text that asks the service for the owner. homecoin answers DETAILS and the address, Beycome connects a buyer with the owner. Both say so on their own help pages, which are linked.
* **A list somebody sent you**, like a county's voters or dog licenses: **Skip trace > Settings > Your own list**. CSV, text with tabs, Excel or a ZIP file of any length. Names and addresses may stand in one column or in pieces, under the headings of the office and with a title above the list. The phones of agents, managers and tenants are left out. A long list goes on loading in the background, and from then on the button finds its people with the name of the list as the proof. Load only what you have the right to use.
* **Mark as** keeps what you found out. "Correct" makes the number Verified. "Wrong person", "Incorrect" and "Disconnected" take it off the lead, and it is not brought back.

| Class | What it means |
|---|---|
| Verified by the owner | The owner confirmed it to you. No record can earn this |
| High confidence | Two separate offices give the same number for this owner, and nothing speaks against it |
| Medium confidence | One official record, or the open map of businesses, ties it to the owner by name and address, and nobody else confirms it |
| Low confidence | The record is more than eight years old and the number is no mobile one, nobody knows how old the record is, it is a landline from a list where a test showed that most landlines were not the person's own, the number is shared or an agent's, another record gives it to somebody else, the owner of record is this person's estate, the county's register of rental homes has it for this very home under another name, or it belongs to a business where the owner gets the tax bill that has a word of the owner's name in its own |
| Unverified | The number exists, but no record shows that it is this owner's: a relative or another business at the address, or only a name that fits |
| No verified number was found | None of the free records that cover the home prints a phone for the owner |

Every number also says **Mobile** or **Probably a landline**. That comes from the official US phone number table, which names the company that got each block of 1,000 numbers (`data/blocks.bin`, read on your computer, nobody is asked). A mobile number gets your text. At a landline or internet phone company's number the window puts **Call** first and says that a text may not arrive: some of these numbers are on a mobile by now, because people may take them along. The program never says that a number is active, that somebody answers it, or which company runs it today.

## What it knows and what it does not

* **Owners** come from the counties' own open records. `data/counties.json` holds every US county with its status. "Available and tested" means that homes were found by address on the day it was checked. Where a county gives nothing for free, the owner the CRM has from the daily county lookup, or the one typed in on the lead, is used and marked as such.
* **Phones and emails** are the weak side of free data. No free, lawful source covers private people across the country. What there is: North Carolina's voter list, the voter lists of two Colorado counties (Arapahoe and Boulder), Florida's insurance licenses (people in every state hold one), the IRS list of tax preparers, the federal directory of small firms (with the phone and email of a contact person), Florida's licenses for rental homes and contractors, the register of rental homes of Dayton, Ohio (Montgomery County), license, permit and rental registers of some other states and places, such as Broward County, Florida, the notaries of Texas (emails, no phones), the federal register of health professionals, the federal company census, an open map of 18 million businesses (Overture Maps, for homes that a company owns), what is already in the CRM, and any list you load that you have the right to use. `data/sources.json` names every one of them with its cost, terms and limits, and **Skip trace > More > Sources and coverage** shows it. Expect many homes with an owner and no phone.
* **Two things are fetched in the background** soon after the program starts: the table of contents of the open map of businesses (51 MB, again every month) and Florida's insurance licenses (342 MB, again when they are three months old). Until they are in, the window says that they were not looked at yet. They lie in the folder `openmap` and in a file of their own, `lists.db`, which can be deleted at any time: the program fetches them again.
* **Points** run from 0 to 100, one each for the owner, the phone and the email, with the reasons beside them. They are not a percentage of certainty. Where they were measured against known answers the page shows the result, elsewhere it says "Not measured yet".

## Rules built in

* **Free sources only.** Every source says what it costs: free, paid or unknown. Paid and unknown ones cannot be switched on, and the program refuses to send a request to any host that no free source names (`skiptrace/net.py`).
* Only approved fields go to the CRM. The old value is kept. If the CRM changed in between, nothing is written and the finding comes back to the queue.
* Phones and emails are added behind the ones that are there. Owner, mailing address and parcel go to the tab "Owner Records".
* Each source is asked at a pace it allows, and rested when it refuses. No logins, no human checks, and no people-search sites: `tests/peoplesearch.test.js` fails when one is named anywhere in this repository.
* Sources whose terms forbid this use are listed as restricted and cannot be switched on.
* Owner lists that a company sells and a buyer put online (Regrid, ReportAll, LightBox) are never used, whoever published them. `sold` in `skiptrace/sources/arcgis.py` knows them by their columns.
* The results must not be used to decide about credit, insurance, a job or a tenant (Fair Credit Reporting Act).
* Finding a number is not permission to call or text it. The Do Not Call check works only with the files from telemarketing.donotcall.gov, which are free for five area codes and have to be loaded again every 31 days. Until then every number says "not checked".

## Start and stop

| | |
|---|---|
| Start | Start menu, **QuickSell SkipTrace**. It also opens the CRM, connected |
| Is it running? | **Skip trace > Settings** shows its version. Or open `http://127.0.0.1:47831/health` |
| Stop | Task Manager, `SkipTrace.exe`, **End task**. A list that runs goes on where it stopped at the next start |
| Do not start with Windows | Windows **Settings > Apps > Startup**, switch **QuickSell SkipTrace** off |
| Remove | Windows **Settings > Apps > Installed apps**, **QuickSell SkipTrace**, **Uninstall**. It asks whether the research should go too |

The computer has to be on while a list runs.

## Settings

The ones for daily use are on **Skip trace > Settings**. The others are in `config.json` in `%LOCALAPPDATA%\QuickSell SkipTrace`, or in the environment with `ST_` in front. Restart the program after a change.

| Name | Standard | What it does |
|---|---|---|
| `port` | 47831 | Where the CRM page finds the program, on this computer only |
| `workers` | 12 | Homes at a time when a list runs |
| `db` | SQLite file | Another database: `postgresql+psycopg://user:password@host/name` |
| `contact` | empty | An email that some official sites want from programs that read them |
| `updates` | 1 | 0 switches the automatic updates off |
| `long` | 1 | 0: the long list and the map's table of contents are not fetched in the background, for a small disk or a slow line |
| `token` | made at the first start | The pairing code. Keep it private: it works like a password |

## Database and backup

Everything is in `%LOCALAPPDATA%\QuickSell SkipTrace`: `skiptrace.db` (homes, owners, numbers, sources, marks, reviews, history), `lists.db` and the folder `openmap` (the long public list and the map's table of contents, which need no backup), `skiptrace.log` (what the program did, without the requests it sent, because those hold names) and `config.json`. To back it up, stop the program and copy the folder. When a new version changes the database it first puts a copy beside it, `backup-DATE.db`, and keeps the three newest.

SQLite and Windows folders are not encrypted by the program. Turn on BitLocker (Windows device encryption) if the computer leaves the office.

## When something does not work

| What you see | What to do |
|---|---|
| "The skip trace program is not running" | Start **QuickSell SkipTrace** from the Start menu, then **Try again** |
| It runs, but the page still says so | Chrome may be blocking the connection. Click the icon left of the address, allow the page to reach your local network or apps on this device, and reload |
| "Connect the skip trace program" | This browser is not paired. Open **QuickSell SkipTrace** from the Start menu once |
| "The program needs its newest version" | It installs itself within the hour. **Settings > Check for an update** does it at once |
| "The county's service did not answer" | The county's site is down or slow. Press **Search again** later |
| "The free map does not know this address" | The list of this state can only be asked by place. Check how the address is written |
| "Several parcels share this address" | Add the unit number to the address. Some counties never say which unit is whose, then look it up by hand |
| "A better list has several parcels with different owners at this address" | Another list has only one of them, and that one is shown. It can be one of the others: check it before you call. A number for such an owner is Low, unless its own record shows that this person lives there |
| A source shows **Failing** or **Refused us** | **More > Sources and coverage**, **Check**. It is left alone for a while and asked again by itself |
| Anything else | The last lines of `skiptrace.log` say what happened |

## Who may do what

The CRM key decides: the owner may do everything, a manager may approve and write to the CRM, a maker may research, a viewer may look.

## For programs

`POST http://127.0.0.1:47831/api/skiptrace/lookup` with the headers `x-token` (the pairing code) and `x-crm-key`, one home at a time:

    {"address": "12 Oak St, Akron, OH 44306"}
    {"lead_id": "1001", "address": "12 Oak St", "city": "Akron", "state": "OH", "zip": "44306", "county": "Summit", "apn": "", "crm": {"people": ["Pat Sample"], "mailing": "", "phones": []}}

The answer holds `status`, `property`, `owner`, `phones` (each with `confidence`, `why`, `sources`, `against`, `checks`, `compliance`), `emails`, `ruled_out`, `asked`, `cost` (always 0) and `errors`. `GET /api/skiptrace/result/{property}` gives the last answer again without asking anybody, and `POST /api/skiptrace/mark` keeps what the team found out.

## Run it in a container instead

    echo "ST_DB_PASSWORD=$(openssl rand -hex 16)" > .env
    docker compose up -d --build
    docker compose exec engine python -m skiptrace pair-link

Open the link it prints in the browser on the same computer. The link is a key: do not share it. `docker compose stop` stops it.

## Work on it

Python 3.12 or newer. What it needs is in `requirements.txt`, all open source.

    pip install -r requirements.txt pytest pytest-xdist playwright
    python -m skiptrace run                     # start it from the code. Ctrl+C stops it
    python -m pytest -n 4 tests                 # made-up county, registers and CRM
    ST_TEST_DB=postgresql+psycopg://... python -m pytest -n 4 tests
    python tests/browser.py out                 # the acceptance tests in a browser, with pictures
    node ../tests/skiptrace.test.js             # the CRM side
    python tools/phones.py check                # does every packaged source answer
    python tools/phones.py 50 OR                # one press each on 50 random homes in Oregon, counts only
    python tools/live.py 600                    # a bulk run against the live county sites, counts only
    python tools/audit.py out.json              # are the columns of the county lists what their names say
    python tools/list_dates.py                  # from when the data in the county lists are
    python tools/zips.py FILE COUNTIES          # where each ZIP code lies and in which counties, from two tables of the Census
    python tools/blocks.py BLOCKS.zip CODES.zip # which phone numbers a mobile company got, from the two tables of the US number office
    python tools/benchmark.py FOLDER            # accuracy on real voter records, see the top of the file
    python tools/lines.py FOLDER                # the same records: do people keep a mobile number longer than a landline, and does the age of the record count

This repository is public. No name, home, phone or key belongs in it, not in a test either.

**Lists of a whole state:** `WHOLE` in `skiptrace/registry.py` names them. They are asked when no list of the county knows the home, or when what it says is more than two and a half years old. The one of Texas answers questions about a place only, so it needs the point of the free Census map.
**A new county:** add its layer to `data/layers.json` (the columns it uses are named under `cols`) and its key to the county's `sources` in `data/counties.json`. `tools/discover.py` does the looking and `tools/build_registry.py` writes both files.
**Columns that are not what their names say:** in many county lists the column that sounds like the home's address holds the owner's mailing address, or the mailing address is only its street. `tools/audit.py` reads 240 lines of a list and compares, with the rules in `skiptrace/sources/columns.py`. What came out, with corrections by hand, is in `tools/found/columns.json`, and `tools/build_registry.py` puts it into the data (`seen` = the day somebody looked). A list without that day is looked at by the program itself the first time it is used, and again after 90 days.
**House numbers and owners that stand somewhere else:** some lists fill the number up with zeros or blanks (`num_pad`, below zero for blanks), write it behind the street (`num_last`), or keep the owners in a second table (`join`: its address, the column both have, and its columns). `tools/county_layers.json` says so for a list that was added by hand.
**How old a list is:** the day it was last edited says when somebody put a copy online or touched it, not from when the owners in it are. Its newest sales do. `tools/list_dates.py` asks each list how many homes were sold in each year, and nothing else, and writes the month of the newest sales to `tools/found/dates.json`. Where that is a year or more before the last edit, `tools/build_registry.py` gives the list that month as its date (`as_of`). So does the year in the name of a copy ("Parcels 2019"). Where it is about as new, the last edit is confirmed (`sales`). A date column that changes from line to line says when a line was touched, not when the owner was checked, so it is not used (`by_line` in `skiptrace/sources/columns.py`).
**When two lists name different owners:** the later record goes first and the other one counts as an earlier owner (`_after` in `skiptrace/engine.py`). Later is the newer sale, unless the other list's data are from well after that sale, and otherwise the later date of the data. A list whose date nobody knows never wins by its last edit. An owner from data of more than two and a half years ago gets a second opinion from the list of the whole state, where there is one. From data of more than four years ago the owner is "not sure", and then a number can only be Low.
**DOE JOHN or JOHN DOE:** almost half of the county lists write the last name first, about one in fourteen the first name, and the rest use commas, do both or were not measured. `skiptrace/names.py` weighs every way to read an owner's name. Two things count: how often each word is a first or a last name (`data/names.txt`, made from the Census Bureau's tables of 1990, which are in the public domain), and how the list writes its other lines. The second is measured by `tools/audit.py` on 240 lines and kept with the list: `last_first`, and `comma`, which says whether a comma stands behind the last name or between two owners. A list that serves many counties gets neither, because every county has its own way. Where a name can be read both ways, like JAMES THOMAS, the phone lists are asked for both.
**The kind of street and the direction in columns of their own:** a list says `12 OAK` and keeps `AVE` and `N` somewhere else. `parts` in `skiptrace/sources/columns.py` finds these columns (`type`, `dir` and `post`): the owners who live in their home get their mail at the whole address. Without such owners the name of the column decides.
**The town in the line of the street:** one list in eight writes `12 OAK ST AKRON OH 44306` there, with or without columns for the town. `read_line` in `skiptrace/text.py` takes such a line apart, for homes and for mailing addresses. A new way to write it belongs into `test_the_town_in_the_street_line`.
**One home of a building:** many lists write one address for a whole building with condos. Which line is the home that is looked for is settled by the unit in the address or in a column of its own (`unit` in the columns, found by `unit_column` in `skiptrace/sources/columns.py`), by the tax bill that goes to this very unit, or by the legal description (`UNIT 7 BLDG E` is E7 on the door), in this order in `pick_site` of `skiptrace/sources/arcgis.py`. When none of them says it, nobody picks one. The association of a building is never called the owner of a unit, and a tower with more homes than a list gives at once is asked for the one unit.

**One street, several spellings:** a list says `2 ST`, `2ND ST` or `SECOND ST`, `MCDONALD` or `MC DONALD`, `LAKEVIEW` or `LAKE VIEW`, `VLY VW` or `VALLEY VIEW`. The words with their short forms are `WORDS` in `skiptrace/text.py`. `Layer._like` in `skiptrace/sources/arcgis.py` asks for all of them at once, and `parse_street` in `skiptrace/text.py` makes them the same when the answers are compared.
**Lists that do not say the town:** 12 Oak St can be the Oak St of another town in the same county. In such a list the home within about 2 km of the map point counts (US Census geocoder). One with the same street and number somewhere else is kept only when nothing better turns up, and marked as not sure. The point alone never names an owner: of 86 homes with a parcel right under it, that was another home's for 67.
**Lists that only say where the owners get their mail**, such as San Antonio's: asked last, close to the map point, and only for the parcel whose owner gets mail at the home that is looked for (`Parcels._lives`). Owners who live elsewhere are not found there.
**An owner who is not sure:** a number is never better than Low then, unless its record is from this very home (`_grade` in `skiptrace/engine.py`).
**A new register:** an entry in `data/sources.json`, with `"cost": "free"` and its terms under `about`. Without a cost it stays switched off. Tables on Socrata, Carto, CKAN and ArcGIS need no code, and neither do whole CSV files (`"cls": "StateLists"`, `"CountyLists"` for lists that single counties put online, each in its own shape, or `"RentalRegister"` for a county's list with one line for each rental home). Such a file may be packed, and there can be one for each state. The columns are given by their place or, better, by their name in the heading.
**The open map of businesses:** `skiptrace/sources/openmap.py`. The map's files hold the whole world, 13 GB, in a store that is open to everybody. Only the end of each file is kept here, which says what lies where. DuckDB then reads the businesses with a phone around the home's ZIP code and the one of the tax bill (`data/zips.txt`), about 3 MB each. What counts, and how often it was right in tests on Florida companies whose phone the state knows, and on Colorado voters: a business with the company's name at an address of the owner (69 of 100 phones) or in the same ZIP code (65) is Medium, in a ZIP code next to it (49), one of many branches, or one the map is not sure of, Low. So is another business at the door where the owner gets the tax bill, when the names begin alike or share a word that hardly any other business around has (35 to 54). Without such a word it is Unverified (11 to 16), and it is only shown when no more than two businesses are at that door. The phones that the map has from a firm that collects what offices publish are no second opinion on what an office says (`ECHO`).

## Updates

The installed program looks for a new release once an hour. It installs one by itself when no list runs and nobody has used it for three minutes: `skiptrace/updates.py`. The file must have the fingerprint GitHub lists for it. A copy of the old version does the work and comes back when the new one does not start. `ST_UPDATES=0` switches it off. A copy of the code and the container never update themselves.
