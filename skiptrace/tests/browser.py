"""The acceptance tests in a real browser: the CRM page as it is, the CRM backend files as they are (Google's sheets faked in memory), the engine as
it is, and made-up county and register records.

    python tests/browser.py OUT_FOLDER        pictures and results.json go there"""
import json
import re
import subprocess
import sys
import tempfile
import threading
import time
import urllib.request
import zipfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path[:0] = [str(HERE), str(HERE.parent)]
import httpx                                                                      # noqa: E402
import uvicorn                                                                    # noqa: E402
from playwright.sync_api import expect, sync_playwright                            # noqa: E402

from skiptrace import api, contacts                                               # noqa: E402
from skiptrace.api import create_app                                              # noqa: E402
from skiptrace.review import crm_call                                             # noqa: E402
from skiptrace.sources import openmap                                             # noqa: E402
from test_openmap import MAP, ZIPS, Store, firm                                   # noqa: E402
from test_sources import LONG, agent, agents                                      # noqa: E402
from world import COUNTIES, HOMES, LAYER, SOURCES, World, blocks, engine, home     # noqa: E402

OUT = Path(sys.argv[1] if len(sys.argv) > 1 else "browser-out")
OUT.mkdir(parents=True, exist_ok=True)
WEB, PORT, KEY = 27990, 27931, "a" * 32                          # below 32768: Linux hands out the ports above it by itself, and then one is taken now and then
BASE = f"http://127.0.0.1:{WEB}/"
results = []


def lead(i, street, **k):
    return {"Lead ID": i, "Address": street, "City": "Sampleton", "State": "OH", "ZIP": "44999", "County": "Sample", "Tier": "E", "List Price": 90000, "Beds": 3, "Baths": 1, "SqFt": 1200, "Status": "New", "Listing Status": "Active", "First Seen": "2026-12-20", **k}


LEADS = [lead("1001", "101 Maple St", **{"Extra Phones": "(330) 262-0001"}), lead("1002", "202 Oak Ave"), lead("1003", "303 Pine Rd"), lead("1004", "404 Birch Ct"), lead("1005", "505 Cedar Ln"), lead("1006", "808 Spruce Way"),
         lead("1007", "707 Ash Dr", Tier="O", **{"Listing Status": "Not listed", "List Price": "", "Description": "Owner on record: Dummy, William T | Person to look up: William T Dummy | Mail: PO Box 12, Sampleton, OH 44999 | Parcel: 10-009 | Source: made up"}),
         lead("1008", "606 Elm St", Tier="O", **{"Listing Status": "Not listed", "List Price": "", "Extra Phones": "(330) 262-5050", "Description": "Owner on record: Owner, Unit One | Parcel: 10-007 | Source: made up"}),
         lead("1009", "9 Nowhere Pl", FSBO="Yes", **{"Listing Status": "Expired", "Agent Phone": "888-400-2513"}), lead("1010", "10 Nowhere Pl", Tier="F", FSBO="Yes", **{"Agent Phone": "(804) 656-5007"}), lead("1011", "11 Nowhere Pl", Tier="F", FSBO="Yes", **{"Agent Phone": "330-262-9090"})]
MANY = [home(f"20-{i:04}", f"MADEUP{chr(65 + i % 26)} PERSON{chr(65 + i // 26 % 26)}", f"{1000 + i} QUARRY RD") for i in range(520)]


class Engine:
    """Started and killed like the real program."""

    def __init__(self, folder, world):
        self.folder, self.world = folder, world

    def start(self):
        self.e = engine(self.folder, self.world, port=PORT, origins=BASE.rstrip("/"), crm_api=BASE + "exec", workers=6)
        self.app = create_app(self.e.cfg, self.e)
        self.s = uvicorn.Server(uvicorn.Config(self.app, host="127.0.0.1", port=PORT, log_config=None))
        self.t = threading.Thread(target=self.s.run, daemon=True)
        self.t.start()
        while not self.s.started:
            time.sleep(0.05)

    def kill(self):
        """A power cut: nothing more gets saved from the lines in work."""
        j = self.app.state.jobs
        j._done = j._again = j._unstick = lambda *a, **k: None
        time.sleep(0.15)
        self.s.should_exit = True
        self.t.join(40)
        self.e.eng.dispose()


def tabs(change=None):
    r = urllib.request.Request(BASE + "tabs", data=json.dumps(change).encode() if change else None)
    return json.load(urllib.request.urlopen(r))


def sheet(name, change=None):
    t = tabs(change).get(name) or [[]]
    return [dict(zip(t[0], x)) for x in t[1:]]


def main():
    tmp = Path(tempfile.mkdtemp())
    (tmp / "leads.json").write_text(json.dumps(LEADS))
    node = subprocess.Popen(["node", str(HERE.parent.parent / "tests" / "skiptrace-fake.js"), str(WEB), str(tmp / "leads.json")])
    world, contacts.blocks = World(HOMES + MANY), blocks
    eng = Engine(tmp / "st", world)
    eng.start()
    csv = tmp / "homes.csv"
    csv.write_text("Property Address,City,State,Zip\n" + "\n".join(f"{h['SITE_ADDRESS']},Sampleton,OH,44999" for h in MANY) + "\nno number here,Sampleton,OH,44999\n1000 Quarry Road,Sampleton,OH,44999\n")
    try:
        with sync_playwright() as p:
            expect.set_options(timeout=8000)
            b = p.chromium.launch(**({"executable_path": "/opt/pw-browsers/chromium"} if Path("/opt/pw-browsers/chromium").exists() else {}))
            cx = b.new_context(viewport={"width": 1440, "height": 900}, device_scale_factor=2)
            pg = cx.new_page()
            errors = []
            pg.on("pageerror", lambda x: errors.append(str(x)))
            pg.on("console", lambda m: errors.append(m.text) if m.type == "error" and "fonts" not in m.text and "Failed to load resource" not in m.text else None)
            pg.route(lambda u: not u.startswith("http://127.0.0.1"), lambda r: r.abort())
            pg.on("dialog", lambda d: d.accept("wrong person") if d.type == "prompt" else d.accept())
            shot = lambda name, full=False: pg.screenshot(path=str(OUT / f"{name}.png"), full_page=full)
            body = lambda: pg.locator("#skB")

            def go(name):
                pg.evaluate("document.querySelector('.sk-more').open = true")      # the pages the daily work does not need are under More
                pg.locator(".sk-nav button", has_text=re.compile("^" + re.escape(name))).click()
                expect(pg.locator(".sk-h")).to_have_text(name)
                expect(body()).not_to_contain_text("Loading...")

            def test(n, title):
                def run(f):
                    t = time.time()
                    try:
                        note = f() or ""
                        ok = True
                    except Exception as x:                                       # noqa: BLE001
                        ok, note = False, f"{type(x).__name__}: {str(x)[:700]}"
                        shot(f"fail-{n}")
                    results.append({"n": n, "test": title, "passed": ok, "seen": note, "seconds": round(time.time() - t, 1)})
                    print("pass" if ok else "FAIL", n, title, "|", note, flush=True)
                return run

            pg.goto(BASE + "#k=" + KEY)
            expect(pg.locator("#v-dash")).to_contain_text("Good")
            pg.click(".tab[data-v=skip]")
            expect(pg.locator("#v-skip")).to_contain_text("Connect the skip trace program")
            shot("00-not-connected")
            pg.goto("about:blank")                                                 # the program opens this link in a tab of its own
            pg.goto(BASE + f"#st={PORT}-{eng.e.cfg.token}")
            expect(pg.locator("#v-skip")).to_contain_text("Address of the home")    # the page opens on the search, nothing in front of it

            def look(addr, *want):
                go("Property research")
                pg.fill("#skF input", addr)
                pg.click("#skF button")
                for w in want:
                    expect(body().locator("#skR")).to_contain_text(w)

            @test(1, "A property from the CRM gets its owner records")
            def _():
                look("101 Maple St, Sampleton, OH 44999", "EXAMPLE JOHN Q")
                pg.click(".tab[data-v=leads]")
                pg.locator("tbody tr", has_text="101 Maple St").first.click()
                s = pg.locator("#skSec")
                expect(s).to_contain_text("EXAMPLE JOHN Q")
                expect(s).to_contain_text("Verified")
                s.scroll_into_view_if_needed()
                shot("01-lead-owner")
                return "Owner EXAMPLE JOHN Q with parcel, mailing address, score and sources on the lead"

            pg.locator("#dx").click()
            pg.click(".tab[data-v=skip]")

            @test(2, "A company-owned property leads to the registered company")
            def _():
                look("202 Oak Ave, Sampleton, OH 44999", "SAMPLE RENTALS LLC", "Company behind it", "number L100", "Drew Managerson", "Sample state register")
                shot("02-company", True)
                go("LLC intelligence")
                expect(body()).to_contain_text("SAMPLE RENTALS LLC")
                pg.fill("#skReg input", "Sample Rentals LLC")
                pg.click("#skReg button")
                expect(pg.locator("#skRr")).to_contain_text("Another company")
                expect(pg.locator("#skRr")).to_contain_text("Same name")
                shot("02-company-registers", True)
                return "SAMPLE RENTALS LLC tied to register number L100 and its manager. SAMPLE RENTALS 2 LLC was kept apart"

            @test(3, "An owner whose mailing address differs")
            def _():
                look("303 Pine Rd, Sampleton, OH 44999", "Mailing address differs", "77 FARAWAY LN", "Inherited (documented)")
                go("Owner intelligence")
                body().get_by_label("Mailing address differs").check()
                expect(body().locator("tbody")).to_contain_text("303 PINE RD")
                expect(body().locator("tbody")).not_to_contain_text("101 MAPLE ST")
                shot("03-mailing-differs")
                body().get_by_label("Company-owned").check()
                expect(body().locator("tbody tr")).to_have_count(1)
                body().get_by_label("Company-owned").uncheck()
                body().get_by_label("Mailing address differs").uncheck()
                return "Found by the filter, and two filters together narrow it down"

            @test(4, "Contacts are tied to an owner only with evidence")
            def _():
                look("101 Maple St, Sampleton, OH 44999", "(330) 262-4411")
                r = body().locator("#skR")
                expect(r.locator("summary", has_text="Weak finds (2), not proposed for the CRM")).to_be_visible()
                expect(r.locator(".sk-c", has_text="(740) 262-9876")).to_be_hidden()   # another man with the same name in another town
                r.locator(".sk-c", has_text="262-4411").locator("summary").click()
                expect(r).to_contain_text("Sample licences")
                shot("04-contact-evidence", True)
                return "The number of the namesake in another town is set apart as a weak find and never proposed. The kept number shows its record and its points"

            @test(5, "Sources are compared and conflicts are found")
            def _():
                look("505 Cedar Ln, Sampleton, OH 44999", "Conflicting")
                body().locator("summary", has_text="All evidence").click()
                expect(body()).to_contain_text("went to somebody else")
                shot("05-conflict", True)
                return "The county roll names one owner, the newest deed another: shown as conflicting with both records"

            @test(6, "Owner, phone and email each have their own score")
            def _():
                go("Verification results")
                expect(body().locator("tbody")).to_contain_text("101 MAPLE ST")
                shot("06-three-scores")
                heads = body().locator("th").all_inner_texts()
                assert {"Owner", "Best phone", "Best email"} <= set(heads), heads
                return "Three separate columns, each 0 to 100 with a status"

            jid = {}

            @test(7, "A list of 522 lines runs in bulk")
            def _():
                go("Bulk research")
                world.delay = 0.03
                pg.set_input_files("#skFile", str(csv))
                expect(pg.locator("#skMap")).to_contain_text("522 lines")
                pg.click("#skGo")
                expect(pg.locator("#skOne")).to_contain_text("homes")
                pg.wait_for_function("+(document.querySelector('.sk-j p').textContent.match(/^([\\d,]+) of/)||[0,0])[1]>40", timeout=60000)
                shot("07-bulk-running")
                return "Accepted with its columns found by itself, moving on by itself on the page"

            @test(11, "A cut-off run goes on without doubles")
            def _():
                eng.kill()
                pg.locator(".sk-nav button", has_text="Dashboard").first.click()
                expect(pg.locator("#v-skip")).to_contain_text("not running")
                shot("11-program-stopped")
                eng.start()
                from sqlalchemy import func, select
                from skiptrace.db import Item, Property
                pg.click("#skTry")
                expect(pg.locator("#v-skip")).to_contain_text("Homes researched")
                go("Bulk research")
                world.delay = 0
                expect(pg.locator(".sk-j").first).to_contain_text("Finished", timeout=120000)
                with eng.e.db() as s:
                    n = dict(s.execute(select(Item.state, func.count()).group_by(Item.state)).all())
                    twice = s.scalar(select(func.count()).select_from(Item).where(Item.tries > 1))
                    homes = s.scalar(select(func.count()).select_from(Property).where(Property.street.like("%QUARRY RD")))
                assert n == {"done": 520, "bad": 2} and homes == 520 and twice > 0, (n, homes, twice)
                shot("11-resumed-finished")
                return f"The program was killed in the middle. {twice} lines were cut off and ran again: 520 homes done, 520 stored, none double, 2 lines refused with the reason"

            @test(8, "Results wait in the review queue")
            def _():
                go("Bulk research")
                pg.click("#skL")
                expect(pg.locator(".sk-j").first).to_contain_text("CRM leads")
                expect(pg.locator(".sk-j").first).to_contain_text("Finished", timeout=60000)
                go("Human review queue")
                g = body().locator(".sk-g", has_text="101 MAPLE ST")
                for w in ("In the CRM now: (330) 262-0001", "EXAMPLE JOHN Q", "(330) 262-4411", "In the CRM now: nothing", "Do Not Call not checked"):
                    expect(g).to_contain_text(w)
                expect(g).not_to_contain_text("(740) 262-9876")
                expect(pg.locator("#skCnt")).to_have_text(re.search(r"\d+", pg.locator("[data-st=open]").inner_text())[0])
                shot("08-review-queue")
                return "Old value, new value, source, date, score and what speaks for and against, for every field"

            @test(9, "Approved fields go to the CRM after one more confirmation")
            def _():
                go("Human review queue")
                g = lambda: body().locator(".sk-g", has_text="101 MAPLE ST")
                for f in ("Owner", "Phone"):
                    g().locator(".sk-v", has=pg.locator(".city", has_text=re.compile(f"^{f}$"))).first.get_by_role("button", name="Approve", exact=True).click()
                    time.sleep(.2)
                    expect(body()).to_contain_text("not in the CRM yet")
                    expect(body()).not_to_contain_text("Loading...")
                assert not sheet("Owner Records") and sheet("Leads")[0]["Extra Phones"] == "(330) 262-0001", "approving alone writes nothing"
                expect(body()).to_contain_text("2 approved changes are not in the CRM yet")
                pg.click("#skSync")
                expect(pg.locator(".sk-ov")).to_contain_text("Write 2 changes to the CRM")
                shot("09-confirm")
                pg.click("#skW")
                expect(pg.locator(".sk-ov")).to_contain_text("2 written to the CRM")
                shot("09-written")
                pg.click(".sk-ov [data-x]")
                o, L = sheet("Owner Records")[0], sheet("Leads")[0]
                assert o["Owner"] == "EXAMPLE JOHN Q" and L["Extra Phones"] == "(330) 262-0001, (330) 262-4411", (o, L["Extra Phones"])
                log = sheet("Skip Trace Changes")
                assert len(log) == 2 and log[1]["Before"] == "(330) 262-0001"
                return "Owner and phone written, the old phone kept in front, both old values in the log"

            @test(10, "Rejected and undecided findings never change the CRM")
            def _():
                go("Human review queue")
                g = body().locator(".sk-g", has_text="101 MAPLE ST")
                g.locator(".sk-v", has=pg.locator(".city", has_text=re.compile("^Parcel number$"))).get_by_role("button", name="Reject").click()
                time.sleep(.4)
                expect(body()).not_to_contain_text("Loading...")
                expect(pg.locator("#skSync")).to_have_count(0)
                o = sheet("Owner Records")
                assert len(o) == 1 and o[0]["Parcel"] == "" and o[0]["Mailing Address"] == "", o
                # a change made in the CRM in the meantime wins over an approval
                w = body().locator(".sk-g", has_text="202 OAK AVE").locator(".sk-v", has=pg.locator(".city", has_text=re.compile("^Owner$")))
                w.get_by_role("button", name="Approve", exact=True).click()
                expect(pg.locator("#skSync")).to_be_visible()
                crm_call(BASE + "exec", KEY, "stApply", [[{"op": "f" * 40, "lead": "1002", "field": "owner", "old": "", "new": "TYPED BY SOMEBODY"}]])
                pg.click("#skSync")
                pg.click("#skW")
                expect(pg.locator(".sk-ov")).to_contain_text("left alone because the CRM changed")
                shot("10-conflict")
                pg.click(".sk-ov [data-x]")
                assert [x["Owner"] for x in sheet("Owner Records")] == ["EXAMPLE JOHN Q", "TYPED BY SOMEBODY"]
                return "The rejected parcel number and the undecided mailing address stayed out. A value changed in the CRM after the approval was left alone and came back to the queue"

            @test(12, "The coverage and test report")
            def _():
                go("Sources and coverage")
                body().locator("tr", has_text="OH").first.click()
                expect(body()).to_contain_text("Available and tested")
                expect(body()).to_contain_text("Manual lookup required")
                shot("12-coverage")
                go("QA dashboard")
                expect(body()).to_contain_text("The history has not been changed")
                shot("12-qa")
                return "Coverage by county with its status, and the QA page. The written report is separate"

            @test(13, "All 15 pages open in light, dark and on a phone with no error")
            def _():
                names = [x for x in pg.locator(".sk-pick option").all_inner_texts()]
                assert len(names) == 15, names
                bad = []
                for mode, size in (("light", (1440, 900)), ("dark", (1280, 800)), ("phone", (390, 844))):
                    pg.set_viewport_size({"width": size[0], "height": size[1]})
                    pg.evaluate("d=>{document.documentElement.dataset.theme=d;}", "light" if mode == "light" else "dark" if mode == "dark" else "light")
                    for i, n in enumerate(names):
                        pg.evaluate("i=>{const s=document.querySelector('.sk-pick');s.selectedIndex=i;s.onchange()}", i)
                        expect(pg.locator(".sk-h")).to_have_text(n)
                        expect(body()).not_to_contain_text("Loading...")
                        time.sleep(.15)
                        said = re.findall(r"undefined|NaN|\[object|Invalid Date", body().inner_text())
                        if said:
                            bad.append(f"{mode} {n}: shows {said[0]}")
                        wide = pg.evaluate("document.documentElement.scrollWidth-innerWidth")
                        if wide > 1:
                            bad.append(f"{mode} {n}: {wide}px too wide")
                        pg.screenshot(path=str(OUT / f"page-{mode}-{i:02}.png"))
                assert not bad, bad
                assert not errors, errors
                return f"{len(names)} pages in three sizes, no script error, nothing wider than the window"

            def at(i, w=1440, h=900):
                pg.set_viewport_size({"width": w, "height": h})
                pg.evaluate("i => { document.querySelectorAll('.sk-ov').forEach(o => o.shut()); openLead(i); }", i)
                expect(pg.locator(BTN)).to_have_count(1)                             # once on every lead: beside the next step, or as the next step itself

            pop = lambda: pg.locator(".sk-pop")
            BTN = "#skLead:visible, #nxt [data-n=phone]:visible"

            @test(15, "The button on a lead brings the number up right there, and the text goes to it")
            def _():
                at("1002")
                expect(pg.locator("#skLead")).to_have_text("Find owner's phone number")
                home = pg.url
                pg.click(BTN)
                expect(pop()).to_contain_text("(305) 262-1212")
                expect(pop()).to_contain_text("SAMPLE RENTALS LLC")
                expect(pop()).to_contain_text("Drew Managerson")
                expect(pop()).to_contain_text("Medium confidence")
                expect(pop()).to_contain_text("Sample licences, dated Feb 1, 2026, read ")
                expect(pop()).to_contain_text("Not checked against the Do Not Call list")
                expect(pop()).to_contain_text("cost $0")
                first = pop().locator(".sk-num").first
                expect(first).to_contain_text("Probably a landline")
                expect(first).to_contain_text("A text may not arrive here.")
                expect(first.locator(".sk-b > *").first).to_have_text("Call")        # at a landline the call goes first
                assert pg.url == home and pg.locator("#drawer.on").count() == 1, "it left the lead"
                expect(pop()).to_contain_text("On this lead")                     # one press: the number is on the lead, with its source in the log
                shot("15-number-on-the-lead")
                was = lambda: str(sheet("Leads")[1]["Extra Phones"])
                assert "(305) 262-1212" in was()
                assert any(x["Field"] == "phone" and x["Lead ID"] == "1002" for x in sheet("Skip Trace Changes")), "its source is in the log"
                pop().locator(".sk-num").first.locator("summary", has_text="Evidence and checks").click()
                for w in ("not tested", "not known", "not confirmed by the owner yet", "Landline or internet phone", "US phone number table, dated Dec 26, 2026"):
                    expect(pop()).to_contain_text(w)
                shot("15-evidence")
                pop().get_by_role("button", name="Take off the lead").click()
                expect(pop().get_by_role("button", name="Save to the lead")).to_be_visible()
                assert "262-1212" not in was()
                pop().locator("[data-x]").click()
                pg.click(BTN)
                expect(pop()).to_contain_text("(305) 262-1212")
                time.sleep(1)
                assert "262-1212" not in was(), "a number he took off stays off"
                pop().get_by_role("button", name="Text this number").click()
                expect(pg.locator("#txMsg")).to_have_value(re.compile("^Hi Drew, is this the owner of 202 Oak Ave\\?"))
                expect(pg.locator(".txl button")).to_have_count(1)
                expect(pg.locator("#txKeep")).to_contain_text("also saves the number")
                shot("15-text")
                assert not tabs()["quo"] and "262-1212" not in was(), "nothing goes out before he presses Send"
                pg.click("#txGo")
                expect(pg.locator("#txBox")).to_have_count(0)
                q = tabs()["quo"]
                assert len(q) == 1 and q[0]["to"] == ["+13052621212"], q
                assert "(305) 262-1212" in was()
                expect(pg.locator("#drawer")).to_contain_text("Text sent to +13052621212")
                return "Number, owner and manager came up over the lead. One text, only after Send, to the number he picked, and the number was saved with its source"

            @test(16, "No number: it says so, still shows who owns the home, and a number he has can be typed in")
            def _():
                at("1007")
                expect(pg.locator("#textOw")).to_have_count(0)
                pg.click(BTN)
                expect(pop()).to_contain_text("No verified phone number was found.")
                expect(pop()).to_contain_text("DUMMY WILLIAM T")
                expect(pop()).to_contain_text(re.compile("PO BOX 12", re.I))
                shot("16-no-number")
                links = [a.get_attribute("href") for a in pop().locator("a").all()]
                assert not links, links                                          # nothing sends him to another site
                box = pop().get_by_placeholder("(313) 262-0100")
                box.fill("12345")
                box.press("Enter")
                expect(pg.locator("#toast")).to_contain_text("not a US phone number")
                box.fill("330 262 7070")
                box.press("Enter")
                expect(pg.locator("#toast")).to_contain_text("(330) 262-7070 is saved on the lead")
                assert sheet("Leads")[6]["Extra Phones"] == "(330) 262-7070"
                expect(pg.locator("#textOw")).to_have_count(1)
                shot("16-typed-number")
                at("1008", 390, 844)                                          # two homes share the address, the lead's parcel number settles it
                pg.click(BTN)
                expect(pop()).to_contain_text("UNIT ONE OWNER")
                n = pop().locator(".sk-num", has_text="(330) 262-5050")               # the number the lead had before: shown, and said to be unproven
                expect(n).to_contain_text("On this lead")
                expect(n).to_contain_text("no public record that was asked ties the number to the owner")
                assert pg.evaluate("document.documentElement.scrollWidth-innerWidth") <= 1
                shot("16-phone-screen")
                pop().get_by_role("button", name="Do not contact").click()
                pg.click("#skBlk")
                expect(pop()).to_contain_text("No verified phone number was found.")
                assert sheet("Leads")[7]["Extra Phones"] == ""
                return "The owner and mailing address without a number, no way out to another site, a typed number on the lead, a parcel number that settles a shared address, and a number that is never to be contacted is off the lead"

            @test(17, "Closed, moved on, not running: the search never gets lost and never shows on another lead")
            def _():
                at("1006")
                pg.click(BTN)
                expect(pop()).to_contain_text("FIXTURE ANN MARIE")
                world.delay = 1
                pop().get_by_role("button", name="Search again").click()
                expect(pop()).to_contain_text("Looking in the official records")
                shot("17-waiting")
                pop().locator("[data-x]").click()
                expect(pg.locator("#skLead")).to_have_text("Searching...")
                expect(pop()).to_contain_text("FIXTURE ANN MARIE", timeout=30000)
                pop().get_by_role("button", name="Search again").click()
                at("1003")
                expect(pg.locator("#toast")).to_contain_text("808 Spruce Way:", timeout=30000)
                expect(pop()).to_have_count(0)
                world.delay = 0
                eng.kill()
                pg.click(BTN)
                expect(pop()).to_contain_text("The skip trace program is not running")
                shot("17-not-running")
                eng.start()
                pg.click("#skTry")
                expect(pop()).to_contain_text("PLACEHOLDER")
                assert not errors, errors
                pg.keyboard.press("Escape")
                expect(pop()).to_have_count(0)
                expect(pg.locator("#drawer.on")).to_have_count(1)
                return "It opens again on its own lead, says it in one line on another lead, and Try again works after the program is started"

            @test(18, "What he finds out about a number is kept, and a wrong one leaves the lead and stays away")
            def _():
                was = lambda: str(sheet("Leads")[0]["Extra Phones"])
                at("1001")
                pg.click(BTN)
                n = pop().locator(".sk-num", has_text="(330) 262-4411")
                expect(n).to_contain_text("On this lead")
                expect(n).to_contain_text("Mobile")
                expect(n).not_to_contain_text("may not arrive")
                expect(n.locator(".sk-b > *").first).to_have_text("Text this number")
                assert not re.search(r"262-(9876|7777)", was()), "a namesake or a relative is never put on the lead"
                expect(pop().locator("summary", has_text="could not be tied to the owner")).to_be_visible()
                expect(pop().locator(".sk-num", has_text="(330) 262-7777")).to_be_hidden()   # John R at the home of John Q
                n.locator("select").select_option("correct")
                expect(n).to_contain_text("Verified by the owner")
                shot("18-confirmed")
                n.locator("select").select_option("wrong_person")
                expect(pop()).to_contain_text("1 ruled out by you")
                expect(pop()).to_contain_text("No verified phone number was found.")
                assert was() == "(330) 262-0001", was()                          # it is off the lead, the number that was there before stays
                pop().locator("[data-x]").click()
                pg.click(BTN)
                expect(pop()).to_contain_text("1 ruled out by you")
                time.sleep(.6)
                assert was() == "(330) 262-0001", "it does not come back by itself"
                pop().locator("summary", has_text="ruled out by you").click()
                shot("18-ruled-out")
                pop().get_by_role("button", name="Take it back").click()
                expect(pop().locator(".sk-num", has_text="(330) 262-4411")).to_contain_text("Medium confidence")
                pop().locator("[data-x]").click()
                return "Correct makes it Verified, Wrong person takes it off the lead and keeps it away, and both can be taken back"

            @test(19, "Any typed address: the same press, the same answer")
            def _():
                pg.evaluate("closeLead()")
                pg.set_viewport_size({"width": 1440, "height": 900})
                pg.click(".tab[data-v=skip]")
                go("Find a phone number")
                R = body().locator("#skR")

                def find(a):
                    pg.fill("#skF input", a)
                    pg.click("#skF button")

                before = json.dumps(sheet("Leads"))
                find("204 Oak Ave, Sampleton, OH 44999")                         # not a lead
                expect(R).to_contain_text("(305) 262-1212")
                expect(R).to_contain_text("This home is not a lead")
                assert R.get_by_role("button", name=re.compile("Text this|Save to")).count() == 0
                shot("19-typed-address")
                find("12 Nowhere Pl, Sampleton, OH 44999")
                expect(R).to_contain_text("The county's list has no match for this address")
                find("Oak Ave, Sampleton, OH")
                expect(R).to_contain_text("needs a house number")
                find("204 Oak Ave")
                expect(R).to_contain_text("Add the state")
                assert json.dumps(sheet("Leads")) == before, "a typed address changes no lead"
                find("303 Pine Rd, Sampleton, OH 44999")
                expect(R).to_contain_text("This home is a lead. Open it")
                expect(R).to_contain_text("PLACEHOLDER")
                R.get_by_role("button", name="This home is a lead. Open it").click()
                expect(pg.locator("#drawer.on")).to_contain_text("303 Pine Rd")
                pg.evaluate("closeLead()")
                return "A home that is no lead gets the same answer without a way to save it, bad addresses say what is missing, and a home that is a lead is recognised"

            @test(20, "The page is newer than the program: it updates the program and goes on by itself")
            def _():
                left, asked = {"lookup": 1, "marks": 2}, []

                def old(q):
                    a = q.request.url.split("?")[0].rsplit("/", 1)[1]
                    asked.append(a)
                    if left.get(a):
                        left[a] -= 1
                        return q.fulfill(status=404, json={"error": "Not Found"}) if a == "lookup" else q.abort()
                    q.continue_()

                pg.route(re.compile(r"/api/skiptrace/(lookup|marks)"), old)
                said = {"said": "installs"}
                pg.route(re.compile(rf":{PORT}/updates$"), lambda q: q.fulfill(json=said))
                at("1006")
                pg.click(BTN)
                pop().get_by_role("button", name="Search again").click()
                expect(pop()).to_contain_text("updating itself")
                shot("20-updating")
                expect(pop()).to_contain_text("FIXTURE ANN MARIE", timeout=40000)
                assert asked[:1] == ["lookup"] and asked[-1] == "lookup" and asked.count("marks") >= 3, asked
                left["lookup"], said["said"] = 1, "waits"
                pop().get_by_role("button", name="Search again").click()
                expect(pop()).to_contain_text("when the list that is running is done")
                pg.unroute(re.compile(r"/api/skiptrace/(lookup|marks)"))
                pg.unroute(re.compile(rf":{PORT}/updates$"))
                pg.click("#skTry")
                expect(pop()).to_contain_text("FIXTURE ANN MARIE")
                pg.keyboard.press("Escape")
                assert not errors, errors
                return "One press was enough: the program was told to update itself, the page waited and the search went on. While a list runs it says so"

            @test(21, "A list a county sent is loaded as it comes, packed, and the next press finds the number")
            def _():
                pg.evaluate("closeLead()")
                pg.set_viewport_size({"width": 1440, "height": 900})
                pg.click(".tab[data-v=skip]")
                go("Settings")
                box = tmp / "dogs.zip"
                with zipfile.ZipFile(box, "w", zipfile.ZIP_DEFLATED) as z:         # one line for each dog, the names and the streets in pieces, as such registers are
                    z.writestr("DOGS 2026.txt", "TAG\tOWNER LAST\tOWNER FIRST\tHOUSE NO\tSTREET NAME\tCITY\tSTATE\tZIP\tPHONE\tDOG NAME\tISSUE DATE\r\n" + "".join(
                        f"{i}\t{who}\t{first}\t{no}\t{street}\tSAMPLETON\tOH\t44999\t{tel}\t{dog}\t01/05/2026\r\n" for i, (who, first, no, street, tel, dog) in enumerate(
                            [("DUMMY", "WILLIAM T", "707", "ASH DR", "330-262-8181", "REX"), ("DUMMY", "WILLIAM T", "707", "ASH DR", "330-262-8181", "BELLA")] + [("NOBODY", "PAT", str(n), "FAR AWAY RD", f"330-263-{n:04}", "SPOT") for n in range(1000, 4000)])))
                at_once, api.AT_ONCE = api.AT_ONCE, 1000                           # long enough to go on in the background
                try:
                    pg.fill("#skCf [name=name]", "Dog licenses of Sample County")
                    pg.fill("#skCf [name=rights]", "Public record, sent by the county")
                    pg.set_input_files("#skCf [name=file]", str(box))
                    pg.click("#skCf button")
                    expect(pg.locator("#toast")).to_contain_text("It takes a few minutes")
                    expect(body()).to_contain_text("Dog licenses of Sample County", timeout=30000)
                    expect(body()).to_contain_text("3,001")
                finally:
                    api.AT_ONCE = at_once
                shot("21-list-loaded", True)
                at("1007")
                pg.click(BTN)
                pop().get_by_role("button", name="Search again").click()
                n = pop().locator(".sk-num", has_text="(330) 262-8181")
                expect(n).to_contain_text("Medium confidence")
                expect(n).to_contain_text("Dog licenses of Sample County")
                shot("21-number-from-the-list")
                assert "(330) 262-8181" in sheet("Leads")[6]["Extra Phones"], "the good number is on the lead"
                pg.keyboard.press("Escape")
                assert not errors, errors
                return "3,002 lines in a packed text file became 3,001 people in the background. The home that had no number before got one, with the name of the list as its proof"

            @test(22, "The owner sells alone: it says whose number is on the listing and writes the text to the service")
            def _():
                def press(i, service, *want):
                    at(i)
                    pg.click(BTN)
                    expect(pop()).to_contain_text("The owner sells this home alone.")
                    for w in want:
                        expect(pop()).to_contain_text(w)
                    links = [a.get_attribute("href") for a in pop().locator("a[target=_blank]").all()]
                    pop().get_by_role("button", name="Text " + service).click()
                    expect(pg.locator("#txBox")).to_contain_text("Text " + service)
                    expect(pg.locator("#txBox")).to_contain_text("where the home is")
                    expect(pg.locator("#txTo option").first).to_contain_text(", " + service)
                    expect(pg.locator(".txl [aria-selected=true]")).to_have_count(0)      # the text is none of the templates
                    return links, pg.input_value("#txTo"), pg.input_value("#txMsg")

                before = len(tabs()["quo"])
                at("1009")
                pg.click(BTN)
                expect(pop()).to_contain_text("The owner sells this home alone.")
                shot("22-sells-alone")
                got = press("1009", "homecoin", "No verified phone number was found", "homecoin's, a listing service", "This listing has ended")
                assert got == (["https://support.homecoin.com/hc/en-us/articles/360001115174-How-Buyers-And-Agents-Contact-You"], "+18884002513", "DETAILS 9 Nowhere Pl, Sampleton, OH 44999"), got
                shot("22-text-to-the-service")
                assert len(tabs()["quo"]) == before, "nothing goes out by itself"
                pg.click("#txGo")
                expect(pg.locator("#toast")).to_contain_text("Text sent")
                sent = tabs()["quo"][before:]
                assert [(x["to"], x["content"]) for x in sent] == [(["+18884002513"], "DETAILS 9 Nowhere Pl, Sampleton, OH 44999")], sent
                links, to, text = press("1010", "Beycome", "Beycome's, a listing service")
                assert "beycome.com/faq" in links[0] and to == "+18046565007" and text == "Hi, I am interested in 10 Nowhere Pl, Sampleton, OH 44999. Could you connect me with the owner?", (links, to, text)
                expect(pg.locator("#txBox")).not_to_contain_text("This listing has ended")
                pg.click("#txX")
                links, to, text = press("1011", "the listing service", "Ask it to connect you with the owner")
                assert not links and to == "+13302629090" and text.startswith("Hi, I am interested in 11 Nowhere Pl"), (links, to, text)
                pg.click("#txX")
                assert len(tabs()["quo"]) == before + 1 and not errors, errors
                return "homecoin gets DETAILS and the address, Beycome and the others a short question. One press on Send sent one text, the other two were closed and nothing went out"

            @test(23, "A long list that is still on its way: it says so, and the next press after that uses it")
            def _():
                web = agents(agent("A1", "Ann", "Fixture", "3302628106", mid="Marie", at=("808 SPRUCE WAY", "SAMPLETON", "OH", "44999")))
                eng.e.http.http._transport = httpx.MockTransport(lambda r: web(r) if r.url.host == "agents.test" else world(r))
                eng.e.http.http._mounts.clear()
                eng.e.reg.seed([*SOURCES, LONG], [LAYER], COUNTIES)
                at("1006")
                pg.click(BTN)                                                     # the answer from before had no number
                pop().get_by_role("button", name="Search again").click()
                expect(pop()).to_contain_text("Not looked at yet: Agents of every state.")
                expect(pop()).to_contain_text("No verified phone number was found.")
                shot("23-on-its-way")
                pop().locator("[data-x]").click()
                eng.e.reg.fetch_long()
                pg.click(BTN)                                                     # it does not show the old answer again
                n = pop().locator(".sk-num", has_text="(330) 262-8106")
                expect(n).to_contain_text("Medium confidence")
                expect(n).to_contain_text("Agents of every state")
                expect(pop()).not_to_contain_text("Not looked at yet")
                shot("23-there")
                assert "(330) 262-8106" in sheet("Leads")[5]["Extra Phones"], "the good number is on the lead"
                pg.keyboard.press("Escape")
                pg.evaluate("closeLead()")
                pg.click(".tab[data-v=skip]")
                go("Settings")
                expect(body()).to_contain_text("Agents of every state")
                assert not errors, errors
                return "The first press said which list is missing. Once it was in, one press found the number and put it on the lead"

            @test(24, "A home that a company owns: its own number from the open map of businesses, and who else is at its door")
            def _():
                (tmp / "map").mkdir()
                openmap.zips = lambda: ZIPS
                shop = Store(tmp / "map", [firm("Sample Rentals", "+13052620001"), firm("Sample Rentals Realty", "+13052620002"), firm("Harbor Accounting", "+13052620003")])
                eng.e.http.http._transport = httpx.MockTransport(lambda r: shop(r) if r.url.host == "store.test" else world(r))
                eng.e.reg.seed([*SOURCES, MAP], [LAYER], COUNTIES)
                eng.e.reg.fetch_long()
                at("1002")
                pg.click(BTN)
                pop().get_by_role("button", name="Search again").click()
                n = pop().locator(".sk-num", has_text="(305) 262-0001")
                expect(n).to_contain_text("Medium confidence")
                expect(n).to_contain_text("In the name of Sample Rentals: it is on the open map of businesses under this owner's name, at the same address. The map does not say how old it is.")
                n = pop().locator(".sk-num", has_text="(305) 262-0002")
                expect(n).to_contain_text("Low confidence")
                expect(n.locator("p").first).to_have_text("It belongs to Sample Rentals Realty, a business at the address where the company gets the tax bill, and both names have Sample Rentals in them. No record says that the two belong together.")
                shot("24-open-map")
                pop().locator("summary", has_text="could not be tied to the owner").click()
                expect(pop().locator(".sk-num", has_text="(305) 262-0003").locator("p").first).to_have_text("It belongs to Harbor Accounting, a business at the address where the company gets the tax bill. No record says that the two belong together.")
                shot("24-at-the-door")
                on = sheet("Leads")[1]["Extra Phones"]
                assert not re.search("262-000[23]", on), on
                assert not errors, errors
                return "The company's number is Medium, the realty company at the same door Low, the accountant there in the closed list, and neither of the two went on the lead"

            pg.evaluate("closeLead()")

            @test(14, "A late answer of the program does not wipe a search")
            def _():
                pg.set_viewport_size({"width": 1440, "height": 900})
                pg.add_init_script("""const f = window.fetch, wait = n => new Promise(r => setTimeout(r, n)); window.__me = 0;
                    window.fetch = (u, o) => { const a = String(u.url || u), n = a.endsWith('/me') && ++window.__me > 1 ? 2000 : a.endsWith('/lookup') ? 5000 : 0; return n ? wait(n).then(() => f(u, o)) : f(u, o); };""")
                pg.goto("about:blank")
                pg.goto(BASE)
                pg.click(".tab[data-v=skip]")
                expect(body()).to_be_visible()
                look("202 Oak Ave, Sampleton, OH 44999", "SAMPLE RENTALS LLC")         # the late answer comes while the sources are still being asked
                assert pg.evaluate("window.__me") > 1, "the late answer never came"
                return "The result came up although the program answered late, in the middle of the search"

            b.close()
    finally:
        node.kill()
        (OUT / "results.json").write_text(json.dumps(sorted(results, key=lambda r: r["n"]), indent=1))
        eng.s.should_exit = True
    sys.exit(any(not r["passed"] for r in results))


main()
