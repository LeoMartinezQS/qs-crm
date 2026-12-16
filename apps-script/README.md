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

# Full reply emails: setup (about 3 minutes, free)

When you click a reply in the bell, the email opens in the middle of the page. The CRM backend only keeps the first ~220 characters of each reply. This small read-only script (`ReplyReader.gs`) reads the whole email and the conversation from the Gmail that sends your offers. It never sends, labels, moves or deletes anything.

1. Sign in to the Google account that sends your offers (the CRM's Gmail). Go to **script.google.com**, click **New project**, delete the sample code and paste in everything from `apps-script/ReplyReader.gs`. Name it `QuickSell Reply Reader` and save.
2. **Project Settings** (gear) > **Script properties** > **Add script property**: `RR_KEY` = a long random password you make up. This is the Reply Reader key.
3. **Deploy > New deployment** > type **Web app**, **Execute as: Me**, **Who has access: Anyone** > **Deploy** > **Authorize access** and allow it (it asks to read Gmail). Copy the **Web app URL** (ends in `/exec`).
4. In the CRM: **Settings > Full reply emails**, paste the link and key, click **Save and test**. It should say **Connected. Reading replies from** your offer Gmail address.

The key is needed for every request, so nobody without it can read your mail.
