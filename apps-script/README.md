# Owner phone finder: setup (about 15 minutes, all free)

The phone finder has 4 parts:

1. **The daily bot** (repo `foreclosure-listing-bot`, file `owners.py`). Every morning, after the listing scan, it finds the owner of record and mailing address from free county records, finds the people behind an LLC where the state publishes it, and builds one-click search links. It sends all of that to part 2.
2. **The Phone Finder** (this folder, `PhoneFinder.gs`). A small free Google Apps Script with its own Google Sheet. It keeps the owners and the phone numbers, checks each number's line type with Veriphone, and grades it. It does not touch the CRM's own Sheet or script.
3. **The browser add-on** (`owner-phones.user.js`). When you open a CyberBackgroundCheck, TruePeopleSearch or FastPeopleSearch page yourself, it shows a small panel. Press **Save to lead** and the numbers go to part 2. It only reads the page you are on. It never opens pages, clicks for you or gets past a human check.
4. **The CRM lead page** shows an **Owner & phones** box with the owner, the search buttons and the graded numbers.

Nothing in any part calls, texts or emails an owner. Nothing costs money.

## Step 1. Create the Phone Finder (Google Apps Script)
1. Sign in to the Google account that owns the CRM. Go to **script.google.com** and click **New project**.
2. Delete the sample code, then paste in everything from `apps-script/PhoneFinder.gs`. Name the project `QuickSell Phone Finder`. Click the save icon.
3. Click the gear (**Project Settings**) on the left. At the bottom, under **Script properties**, click **Add script property**:
   - `PF_KEY` = a long random password you make up (for example 30 letters and numbers). This is the Phone Finder key.
   - `VERIPHONE_KEY` = your free Veriphone key (Step 2). You can add it later.
4. Click **Deploy > New deployment**. Click the gear next to "Select type" and pick **Web app**. Set **Execute as: Me** and **Who has access: Anyone**. Click **Deploy**, then **Authorize access** and allow it.
5. Copy the **Web app URL** (it ends in `/exec`). This is the Phone Finder link.

"Anyone" is needed so the bot and the add-on can reach it. Nobody can read or change anything without the `PF_KEY`.

## Step 2. Free Veriphone key (line type: mobile or landline)
1. Go to **veriphone.io** and sign up for the free plan. No card is needed.
2. Copy your API key from the dashboard and add it as `VERIPHONE_KEY` in Step 1.3.
The Phone Finder stops at 950 checks a month so it never goes past the free plan. Change it with a `VP_MONTHLY_CAP` script property if Veriphone's free limit is different on your account.

## Step 3. Connect the CRM
1. Open the CRM, go to **Settings**, find **Owner phone finder**.
2. Paste the Phone Finder link and key, click **Save and test**. It should say **Connected** with a link to the new Phone Finder sheet.

## Step 4. Install the browser add-on (in Chrome)
1. If you already use the Zillow autofill, Tampermonkey is installed. If not, install **Tampermonkey** from tampermonkey.net.
2. In CRM Settings click **Install the phone saver add-on**, then **Install** in Tampermonkey.
3. In Chrome, open the Tampermonkey extension details and turn on **Allow user scripts** if Chrome asks for it.
4. Open the CRM once after installing, so the add-on picks up the Phone Finder link and key.

## Step 5. Connect the daily bot
In GitHub, repo `foreclosure-listing-bot`: **Settings > Secrets and variables > Actions > New repository secret**:
- `PF_URL` = the Phone Finder link
- `PF_KEY` = the Phone Finder key
The next morning's run fills the owners in. To run it now: **Actions > Owner finder > Run workflow**.

## Optional. Do Not Call check
The National Do Not Call Registry gives free access to up to 5 area codes. It needs an organization account (telemarketing.donotcall.gov). Download the lists for your main area codes and put each in the bot repo as `data/dnc/<area code>.txt`. The bot checks every saved number against them each morning. Numbers in other area codes show "not checked".

## How to use it on a lead (about 1 minute)
1. Open the lead in the CRM. The **Owner & phones** box shows the owner of record, where they get their mail, and any people behind an LLC.
2. Click **CyberBackgroundCheck** or **TruePeopleSearch**. If the site shows a human check, do it yourself.
3. Open the person who matches the owner (age, city, relatives). On their page the QuickSell panel lists the numbers. Untick any you don't want and click **Save to lead**.
4. Do the same on the second site. A number found on both gets credit for 2 sources.
5. Back in the CRM, call **A** numbers first. After the call, press **Owner confirmed**, **Wrong person** or **Disconnected**. Only **Confirmed** is 100%.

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
