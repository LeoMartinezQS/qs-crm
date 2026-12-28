# Owner records: setup (about 10 minutes, all free)

Shows the owner of record, their mailing address and the people behind a company on each lead. It has 3 parts:

1. **The daily bot** (repo `foreclosure-listing-bot`, file `owners.py`). Every morning, after the listing scan, it finds the owner of record and mailing address in free county records, and the people behind an LLC where the state publishes them. It sends that to part 2.
2. **The Phone Finder** (this folder, `PhoneFinder.gs`; the name is older than what it does now). A small free Google Apps Script with its own Google Sheet that keeps those owners, and an owner you typed in by hand. It holds no phone numbers and asks no other site. It does not touch the CRM's own Sheet or script.
3. **The CRM lead page** shows the **Owner** box. The button **Find owner's phone number** uses the owner from here where no free county list names one.

The owner's phone number itself comes from the program in the folder `skiptrace`, from free official records only. See `skiptrace/README.md`.

## Step 1. Create the script (Google Apps Script)
1. Sign in to the Google account that owns the CRM. Go to **script.google.com** and click **New project**.
2. Delete the sample code, then paste in everything from `apps-script/PhoneFinder.gs`. Name the project `QuickSell Phone Finder`. Click the save icon.
3. Click the gear (**Project Settings**) on the left. At the bottom, under **Script properties**, click **Add script property**: `PF_KEY` = a long random password you make up (for example 30 letters and numbers). This is the Phone Finder key.
4. Click **Deploy > New deployment**. Click the gear next to "Select type" and pick **Web app**. Set **Execute as: Me** and **Who has access: Anyone**. Click **Deploy**, then **Authorize access** and allow it.
5. Copy the **Web app URL** (it ends in `/exec`). This is the Phone Finder link.

"Anyone" is needed so the bot can reach it. Nobody can read or change anything without the `PF_KEY`.

## Step 2. Connect the CRM
1. Open the CRM, go to **Settings**, find **Owner of record**.
2. Paste the Phone Finder link and key, click **Save and test**. It should say **Connected** with a link to the sheet.

## Step 3. Connect the daily bot
In GitHub, repo `foreclosure-listing-bot`: **Settings > Secrets and variables > Actions > New repository secret**:
- `PF_URL` = the Phone Finder link
- `PF_KEY` = the Phone Finder key
The next morning's run fills the owners in. To run it now: **Actions > Owner finder > Run workflow**.

## After an update from the version that also kept phone numbers (before Dec 26, 2026)
Paste the new `PhoneFinder.gs`, deploy a new version, then pick `tidy` at the top of the editor and press **Run** once. It copies the Owners tab, takes the old link columns out of it, and removes the Phones tab if it is empty. A Phones tab with numbers in it is left alone. The script properties that start with `VERIPHONE` or `VP_` are not used any more and can be deleted.

---

# Offer schedule send: setup (about 5 minutes, free)

Write an offer in the CRM now and pick when it goes out. A small separate Apps Script (`OfferScheduler.gs`) holds the offer and, at that time, sends it through the CRM's own **Send offer**. So it goes out from the same Gmail, with the same signature, and the CRM logs it and sets the lead to Offer Sent just like pressing Send offer yourself.

1. Sign in to the Google account that owns the CRM. Go to **script.google.com**, click **New project**, delete the sample code and paste in everything from `apps-script/OfferScheduler.gs`. Name it `QuickSell Offer Scheduler` and save.
2. **Project Settings** (gear) > **Script properties** > **Add script property**: `OS_KEY` = a long random password you make up. This is the Offer Scheduler key.
3. **Deploy > New deployment** > type **Web app**, **Execute as: Me**, **Who has access: Anyone** > **Deploy** > **Authorize access** and allow it (it asks for Sheets, outside requests and triggers). Copy the **Web app URL** (ends in `/exec`).
4. In the CRM: **Settings > Offer schedule send**, paste the link and key, click **Save and test**. It should say **Connected to the CRM, 5-minute check is on**. (This hands the scheduler your CRM link and key and turns on the check that runs every 5 minutes. It does a read-only test and sends nothing.)

How it behaves:
- In **Send offer**, press **Schedule send**, pick the day and time in the agent's time zone (from the lead's state; your own time is shown next to it), then **Schedule offer**.
- The clock button at the top lists scheduled, sent, failed and missed offers, with **Change time**, **Send now** and **Cancel**. A lead with a scheduled offer shows it at the top of the lead page.
- Offers go out up to 5 minutes after their time. If the check runs more than 6 hours late, the offer is held as **Missed** and nothing goes out until you press Send now. A failed send is never retried by itself. Each offer is sent at most once.
- Nothing is ever sent unless you scheduled it.

# Preapproval letters with offers (one update of both backends)

In **Send offer**, **Add preapproval letter** gets a free letter from DoubleClose.com for the home and the amount. The same button is in the Zillow tool.
- **Goes out today**: press **Get the letter**. DoubleClose's form opens, filled in by the browser extension (1.18.0 or newer; without it the values are there to copy). Check it and press **Get My Letter**. The CRM finds the email, checks the letter's date, company, amount and address, and attaches it.
- **Goes out on a later day**: DoubleClose dates a letter the day it is asked for (US Central time), so pick the day and schedule the offer. On that day the clock button shows a red mark: press **Get the letter** in its list, once. The offer waits for the letter. No letter within 6 hours of its time, or before the US day ends, and it is held as **Missed**. Nothing goes out without its letter.
- **Email me a test** and **Test: send it to me only** send the finished email to the CRM's own mailbox, never to the agent.
- A person has to press DoubleClose's button: their form refuses automatic requests, and that is not worked around.

Go live: add `apps-script/CRM-backend-letter.gs` to the CRM backend as its own file, add `letterMe`, `letterFind` and `testOffer` to the list in `doPost`, deploy a new version. Paste the new `apps-script/OfferScheduler.gs` over the old one and deploy a new version. Until then the button says the backend has not been updated.

# Full emails and offer replies (in the CRM backend, no setup)

The CRM backend ("QuickSell Homes CRM" Apps Script, deployed as version 17 on Dec 16, 2026) now does this itself, read only, from the Gmail that sends the offers. The code added to it is kept in `apps-script/CRM-backend-emails.gs` for reference.

- `getEmail(k, q)`: finds one email (an offer you sent or a reply) and returns it in full with the whole conversation. Used by the email popup, the lead's **Emails** list, the **View email** links in the Timeline and the bell's **Sent** tab.
- `getSentOffers(k)`: the last 50 offers you sent (Offers sheet), for the bell's **Sent** tab.
- Reply fix: `syncGmail_` now also matches a reply to an offer by the offer's subject, so a reply still reaches the bell when the agent answers from a different address or the offer's Gmail thread id was not saved. The new address is added to the lead's Extra Emails. `sendOffer` now retries the thread id lookup for up to 9 seconds.
- `catchUpOfferReplies()`: run once from the editor to bring in replies from the last 14 days that were missed. Safe to run again (it skips replies already in the bell).

# Files attached to offers (one backend update)

In **Send offer** there is now an **Attach files** button (or drop files on the window). Up to 10 files, 20 MB in all. Program files (.exe, .bat and so on) are refused because Gmail blocks them.

The files go out with the email only after the backends are updated once:
1. **CRM backend** ("QuickSell Homes CRM" Apps Script): paste `apps-script/CRM-backend-attachments.gs` and make the 3 small edits listed at its top, then deploy a new version (same /exec link).
2. **Offer Scheduler** (only for Schedule send with files): paste the new `apps-script/OfferScheduler.gs` over the old one and deploy a new version. It keeps the files in a new "Files" tab until the offer goes out.

Until then, an offer with files is not sent: the CRM says the backend has not been updated yet. Offers without files work exactly as before.

# Texts to agents through Quo (one backend update)

On a lead, **Text agent** opens a list of templates with the address already filled in. Pick one, change it if you like, press **Send text**. It goes out from your Quo number and is logged on the lead. **Edit templates** in the same window changes the wording for every device.

1. The CRM must be connected to Quo (Settings > Connect Quo). It uses the same key.
2. **CRM backend** ("QuickSell Homes CRM" Apps Script): add `apps-script/CRM-backend-texting.gs`, make the small edits listed at its top, then deploy a new version (same /exec link).

**Schedule** in the same window sends it later. The day and time are in Egypt time and start at the next day, 4:00 PM (before 7 AM counts as the evening before). Scheduled texts show in the same window and under the clock button at the top, where the time can be changed or the text cancelled. They go out within about 5 minutes of the time picked. A text that fails, or that would go out more than 3 hours late, is not sent again by itself: it shows there in red. This part needs the extra steps listed under "Scheduled texts" at the top of the file.

Until then the window says texting is not switched on, and nothing can be sent. Quo charges its own small fee for each text sent this way, from the prepaid credits on the Quo account. Texts with a price in them show a reminder that offers go by email.

# Call recorder (CRM-backend-calls.gs)

Who a Quo call is with (`callNow`) and the short call summaries (`Call Summaries` tab). The steps are at the top of the file. Sound and transcripts never reach Google.

The program itself is in `recorder/`:

- `Core`: start and stop rules, ask-first states, WAV files, echo removal, transcript (sherpa-onnx with Parakeet TDT 0.6B v2), summary (Ollama), and the small web part on 127.0.0.1 that the CRM page reads.
- `App`: the Windows program (tray icon, recording window, settings).
- `Tests`, `FakeCall`: `dotnet run --project recorder/Tests` checks the rules. The "Call recorder" workflow also builds the installer and runs the real program on Windows against a pretend Quo and a pretend sound card.

# Leads added from the Calculator page (one backend update)

**Calculator** in the top bar is the lead page's calculator for any home, no lead needed. Type or paste the address and it fills in the county, taxes, rent and insurance the same way. **Add to CRM** saves the home as a lead (type "Added by you") with every number that was typed, and opens it. A home that is already a lead is opened instead of added twice.

**CRM backend** ("QuickSell Homes CRM" Apps Script): add `apps-script/CRM-backend-add-lead.gs`, make the small edits listed at its top, then deploy a new version (same /exec link). Until then the calculator works, and Add to CRM says it is not switched on yet and keeps the numbers.

The daily scan does not know about homes added by hand, so the sync never marks them off market.

**One lead per home:** also add `apps-script/CRM-backend-no-duplicates.gs` (edits at its top). Every sync then removes a second lead for the same address and ZIP. The lead you worked on stays, the untouched one goes, and a copy is kept in the Sheet's "Removed duplicates" tab. When both were worked on, both stay. If the scan finds a home you added by hand, or a home is listed again under a new number, your lead takes the new price and status instead of a second lead appearing.

# Contracts (one backend update)

**Contracts** in the top bar makes the purchase contract and the assignment from one set of details. On a lead it is in the Offer step, filled in from that lead. Each contract can be downloaded as a PDF, signed online, or marked as signed on paper. The tabs hold all contracts, the numbers, the wording, your own details and the history. **Make many from a sheet** turns a CSV into drafts.

**CRM backend** ("QuickSell Homes CRM" Apps Script): add `apps-script/CRM-backend-contracts.gs`, make the small edits listed at its top, then deploy a new version (same /exec link). Until then the page says contracts are not switched on. Do this before merging.

- **Signing:** you sign first, then the seller or end buyer gets a private link to `sign.html`. Nothing is emailed until **Send email** is pressed. The words are frozen when signing starts, and any change after that needs **Cancel signing** and a new link.
- **Owner notice:** added by itself in Ohio (the form in R.C. 5301.95), Alabama, Arizona, Maryland, North Dakota, Tennessee, Texas and Wisconsin, and signed before the contract. The list is in contract-docs.js (NOTICE) and in the backend (CT_NOTICE); keep them the same.
- **Other states:** the warnings in `contract-docs.js` (`LAWS`) come from one published list and are not legal advice. The contract wording has not been read by an attorney.
- **Dates:** inspection, deposit and closing dates start when everyone has signed. A daily check at 9 AM Eastern emails only the CRM's own mailbox about dates that are close or late, and papers still unsigned after 3 and 7 days. It is set up by itself the first time something is sent for signature.
- **Templates:** edit the four standard ones (purchase, assignment, extension, cancellation), copy them, or write your own. An extra paper is put on a contract with **Add a document** and is signed the same way. A signed extension moves the closing date, a signed cancellation closes the contract as cancelled.
- **Files:** PDF, pictures, Word, Excel, CSV and text, up to 5 MB each and 40 per contract. They are kept in a separate private spreadsheet, "QuickSell Contract Files", because that needs no new Google permission. **Remove** takes a file off the contract but leaves it in that spreadsheet.
- **Team:** each person gets a private link that opens Contracts and nothing else, with one of three levels: look, make drafts, sign and send. The backend checks the level on every request, and only a fingerprint of the link is stored. **New link** or **Remove** stops the old link right away.
- **News** about opened and signed contracts and close dates is under the bell, in the Contracts tab.

`node tests/contracts.test.js` checks the wording, dates, sheet import, PDF and the whole backend with Google faked.

---

# Skip tracing: backend part (about 5 minutes, free)

1. Open the CRM backend script and add a file with everything from `apps-script/CRM-backend-skiptrace.gs`.
2. In `doPost`, add to the list of functions: `stWho: stWho, stGet: stGet, stApply: stApply, stLog: stLog`.
3. **Deploy > Manage deployments > edit > Version: New version > Deploy**. The link stays the same.

It adds two tabs when first used: **Owner Records** and **Skip Trace Changes**. The program itself is described in `skiptrace/README.md`.

---

# Starred homes: backend part (one backend update)

The star next to an address marks a home, and **Starred** above the lead list shows only those. Add `apps-script/CRM-backend-stars.gs` to the CRM backend, add `stars: stars, saveStars: saveStars` to the functions in `doPost`, then deploy a new version (same /exec link). It adds one tab when first used: **Starred**. Until then stars work, but stay on the device they were made on. They are sent to the Sheet by themselves once the backend is updated.

---

# One set of calculator numbers everywhere: backend part (one backend update)

What is typed in a lead's calculator, and the taxes and insurance looked up for it, are saved in the Sheet, so every device and the Zillow Deal Assistant (the browser extension) show the same figures. Add `apps-script/CRM-backend-calc.gs` to the CRM backend, add `calcNumbers: calcNumbers, saveCalcs: saveCalcs` to the functions in `doPost`, then deploy a new version (same /exec link). It adds one tab when first used: **Calculator Numbers**. Until then the calculator works as before, and what was typed is sent in by itself once the backend is updated.

The extension shows this page's own calculator in its side panel (`panel.js`, opened with `#side=`). Test: `node tests/calc-sync.test.js`.

---

# Daily follow-up list: backend part (one backend update)

**Follow-ups** lists every lead that needs a decision, again every day until it has one: Starred, Did not answer, No dispo yet, Looked at. The rules are in `flags.js` (`judge`). Add `apps-script/CRM-backend-flags.gs` to the CRM backend, make the small edits listed at its top, then deploy a new version (same /exec link). `leadTalk` only reads the Activity tab. Until then Follow-ups shows the dates only, as before. Test: `node tests/flags.test.js`.

`apps-script/CRM-backend-notes.gs` feeds the follow-up note on the laptop (part of the call recorder app). Paste it after the file above, add `notes: notes` to the doPost fns and deploy. It only reads. The rules in it are a word for word copy of `judge` in `flags.js`: change both together. Test: `node tests/notes.test.js`.

`apps-script/CRM-backend-catchup.gs` finds the Quo calls and texts that the timeline missed (a lost notice, or a number that was added to the lead after the call) every 10 minutes, and puts his own email answers on offers on the timeline. The steps are at its top. After deploying, call `catchUp(key, 14, true)` to only see what it would add, then `catchUp(key, 14)` until `more` is 0. When an agent has several homes it goes by the home named in the texts, and leaves out what is not clear. Test: `node tests/catchup.test.js`.

---

# History of opened leads: backend part (one backend update)

**History** (top bar, and above the lead list) shows the leads that were opened, newest first, one line per lead per day. My leads on Zillow writes to the same list. Add `apps-script/CRM-backend-history.gs` to the CRM backend, add `leadHistory: leadHistory, saveHistory: saveHistory` to the functions in `doPost`, then deploy a new version (same /exec link). It adds one tab when first used: **Lead History**, started with the first openings the Activity tab already knows. Until then the history works, but stays on the device and is sent in by itself once the backend is updated. Test: `node tests/history.test.js`.
