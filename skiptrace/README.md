# SkipTrace

Finds who owns a property and which phones and emails public records tie to that person. A person approves every finding before the CRM changes. It works inside the CRM, on the **Skip trace** page and on each lead. Nothing in it costs money, and nothing in it calls, texts or emails anyone.

## Put it on your computer (Windows 10 or 11)

1. Open the CRM, go to **Skip trace** and click **Download for Windows**. Run `QuickSellSkipTraceSetup.exe`. Windows may say the publisher is unknown, because the file is not signed: click **More info**, then **Run anyway**.
2. The CRM opens by itself, connected. If Chrome asks whether the page may reach devices on your local network, click **Allow**: that is the CRM talking to the program on your own computer.
3. It starts with Windows from then on. To connect another browser on the same computer, open **QuickSell SkipTrace** in the Start menu.

The computer has to be on while a list runs. Shut it down in the middle and the list goes on where it stopped.

## What it knows and what it does not

* **Owners** come from the counties' own open records. `data/counties.json` holds every US county with its status. "Available and tested" means that homes were found by address on the day it was checked. Where a county gives nothing for free, the page says so and links to the county's own site.
* **Phones and emails** are the weak side of free data. No free, lawful source covers private people across the country. What there is: licence registers, the federal register of health professionals, state company registers, New York City's rental register, North Carolina's voter list, what is already in the CRM, and any list you load that you have the right to use. A North Carolina county's voter list is fetched the first time a home there is looked up. Expect many homes with an owner and no phone.
* **Scores** run from 0 to 100, one each for the owner, the phone and the email, with the reasons beside them. A score is not a percentage of certainty. Where scores were measured against known answers the page shows the result, elsewhere it says "Not measured yet".
* Nobody is above 94 until a person on the phone confirmed it.

## Rules built in

* Only approved fields go to the CRM, after one more confirmation. The old value is kept. If the CRM changed in between, nothing is written and the finding comes back to the queue.
* Phones and emails are added behind the ones that are there. Owner, mailing address and parcel go to the tab "Owner Records".
* Each source is asked at a pace it allows, and rested when it refuses. No logins, no human checks and no people-search sites are read.
* Sources whose terms forbid this use are listed as restricted and cannot be switched on.
* The results must not be used to decide about credit, insurance, a job or a tenant (Fair Credit Reporting Act).
* The Do Not Call check works only with the files from telemarketing.donotcall.gov, which are free for five area codes and have to be loaded again every 31 days. Until then every number says "not checked".

## Who may do what

The CRM key decides: the owner may do everything, a manager may approve and write to the CRM, a maker may research, a viewer may look.

## Where things are

| | |
|---|---|
| Research, log and pairing code | `%LOCALAPPDATA%\QuickSell SkipTrace` |
| Backup | Close the program and copy that folder |
| Another database | `ST_DB=postgresql+psycopg://user:password@host/name` |
| Settings | `config.json` in that folder, or `ST_` settings: `port`, `workers`, `contact` |

SQLite and Windows folders are not encrypted by the program. Turn on BitLocker (Windows device encryption) if the computer leaves the office.

## Run it in a container instead

    echo "ST_DB_PASSWORD=$(openssl rand -hex 16)" > .env
    docker compose up -d --build
    docker compose exec engine python -m skiptrace pair-link

Open the link it prints in the browser on the same computer. The link is a key: do not share it.

## Work on it

    pip install -r requirements.txt pytest pytest-xdist playwright
    python -m pytest -n 4 tests                 # made-up county, registers and CRM
    ST_TEST_DB=postgresql+psycopg://... python -m pytest -n 4 tests
    python tests/browser.py out                 # the acceptance tests in a browser, with pictures
    node ../tests/skiptrace.test.js             # the CRM side
    python tools/live.py 600                    # a bulk run against the live county sites, counts only
    python tools/benchmark.py FOLDER            # accuracy on real voter records, see the top of the file
    python -m skiptrace check                   # asks every register if it still answers

This repository is public. No name, home, phone or key belongs in it, not in a test either.

**A new county:** add its layer to `data/layers.json` (the columns it uses are named under `cols`) and its key to the county's `sources` in `data/counties.json`. `tools/discover.py` does the looking and `tools/build_registry.py` writes both files.
**A new register:** an entry in `data/sources.json`. Tables on Socrata and Carto need no code.

## Updates

The installed program looks for a new release once an hour. It installs one by itself when no list runs and nobody has used it for three minutes: `skiptrace/updates.py`. The file must have the fingerprint GitHub lists for it. A copy of the old version does the work and comes back when the new one does not start. `ST_UPDATES=0` switches it off. A copy of the code and the container never update themselves.
