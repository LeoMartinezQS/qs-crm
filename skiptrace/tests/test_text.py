import importlib.util
import re
import zipfile
from collections import Counter
from pathlib import Path

import pytest
from skiptrace import contacts, scoring, tables
from skiptrace.contacts import blocks as number_table                 # the real one: conftest.py gives the tests a made-up one
from skiptrace.resolve import dedupe, same_business, same_person
from skiptrace.text import Name, compare_addr, legal_units, make_addr, owner_kind, parse_line, parse_owner, parse_street, passed, read_line, two_lines, unit_no


@pytest.mark.parametrize("a,b,how", [
    ("12 North Oak Street, Akron, OH 44306", "12 N OAK ST AKRON OH 44306", "exact"), ("12 Oak St Apt 4, Akron, OH 44306", "12 OAK ST # 4, AKRON, OH 44306-1234", "exact"),
    ("12 Oak St, Akron, OH 44306", "12 Oak Ave, Akron, OH 44306", "conflict"), ("12 Oak St Apt 4, Akron, OH 44306", "12 Oak St Apt 5, Akron, OH 44306", "conflict"), ("12 Oak St, Akron, OH 44306", "12 Oak, Akron, OH 44306", "close"),
    ("12 Oak St, Akron, OH 44306", "14 Oak St, Akron, OH 44306", "different"), ("12 Oak St, Akron, OH 44306", "12 Oak St, Dayton, OH 45402", "different"), ("PO Box 9, Akron, OH 44306", "P.O. BOX 9, AKRON OH 44306", "exact"),
    ("900 County Road 9, Akron, OH 44306", "900 State Route 9, Akron, OH 44306", "different"), ("5 5th St, Akron, OH 44306", "5 Fifth Street, Akron, OH 44306", "exact")])
def test_addresses(a, b, how):
    assert compare_addr(parse_line(a), parse_line(b))[0] == how


@pytest.mark.parametrize("a,b,how", [
    ("120 132 Grove Ave, Akron, OH 44306", "120 Grove Ave, Akron, OH 44306", "close"), ("220-222 W Oak Ave, Akron, OH 44306", "222 W Oak Ave, Akron, OH 44306", "close"), ("5010-12 Oak Pl, Akron, OH 44306", "5012 Oak Pl, Akron, OH 44306", "close"),
    ("211& 213 Oak St, Akron, OH 44306", "211 213 OAK ST, AKRON, OH 44306", "exact"), ("63 61 Oak St, Akron, OH 44306", "61-63 Oak St, Akron, OH 44306", "exact"), ("61 61 Oak St, Akron, OH 44306", "61 Oak St, Akron, OH 44306", "exact"),
    ("120 132 Grove Ave, Akron, OH 44306", "126 Grove Ave, Akron, OH 44306", "different"), ("120 132 Grove Ave, Akron, OH 44306", "120 Oak Ave, Akron, OH 44306", "different"), ("10-300 Oak St, Akron, OH 44306", "300 Oak St, Akron, OH 44306", "different"),
    ("91-103 Oak St, Ewa Beach, HI 96706", "91 Oak St, Ewa Beach, HI 96706", "different"), ("41-43 45th St, Sunnyside, NY 11104", "43 45th St, Sunnyside, NY 11104", "different")])
def test_two_house_numbers(a, b, how):
    """A two-family home has two numbers in one line at the county and one of them on the listing."""
    assert compare_addr(parse_line(a), parse_line(b))[0] == compare_addr(parse_line(b), parse_line(a))[0] == how


def test_a_number_that_is_the_street():
    get = lambda t: (lambda a: (a.number, a.name))(parse_line(t + ", Akron, OH 44306"))
    assert get("123 125 Ave NE") == ("123", "125TH") and get("12 14 Mile Rd") == ("12", "14 MILE") and get("1500 1510 St") == ("1500", "1510") and get("120 132 Grove Ave") == ("120-132", "GROVE") and get("12 1/2 Oak St") == ("12 1/2", "OAK")


@pytest.mark.parametrize("line,cols,want", [
    ("12 OAK ST AKRON OH 44306", (), "12 OAK ST, AKRON, OH 44306"), ("12 OAK ST, AKRON, OH 44306-1234 USA", (), "12 OAK ST, AKRON, OH 44306"), ("12 OAK ST~AKRON, OH  44306", (), "12 OAK ST, AKRON, OH 44306"),
    ("12 OAK ST \r\nWEST SALEM, OH 44287", (), "12 OAK ST, WEST SALEM, OH 44287"), ("12 OAK ST WEST SALEM OH 44287", (), "12 OAK ST, WEST SALEM, OH 44287"), ("12 OAK ST W SALEM OH 44460", (), "12 OAK ST W, SALEM, OH 44460"),
    ("12 OAK AVE ST LOUIS MO 63101", (), "12 OAK AVE, ST LOUIS, MO 63101"), ("12 N ST CLAIR AVE TOLEDO OH 43604", (), "12 N ST CLAIR AVE, TOLEDO, OH 43604"), ("12 W COURT ST DAYTON OH 45402", (), "12 W COURT ST, DAYTON, OH 45402"),
    ("12 FOX RUN AKRON OH 44306", (), "12 FOX RUN, AKRON, OH 44306"), ("12 FOX RUN RD AKRON OH 44306", (), "12 FOX RUN RD, AKRON, OH 44306"), ("12 OAK ST APT 4 AKRON OH 44306", (), "12 OAK ST # 4, AKRON, OH 44306"),
    ("12 OAK ST STE GENEVIEVE MO 63670", (), "12 OAK ST, STE GENEVIEVE, MO 63670"), ("12 E 500 S OGDEN UT 84401", (), "12 E 500 S, OGDEN, UT 84401"), ("12 US HWY 90 E SEGUIN TX 78155", (), "12 US 90 E, SEGUIN, TX 78155"),
    ("12 OAK CT HARTFORD CT 06103", (), "12 OAK CT, HARTFORD, CT 06103"), ("12 OAK CT 06103", ("", "CT"), "12 OAK CT, CT 06103"), ("12 OAK ST NE 20002", ("", "DC"), "12 OAK ST NE, DC 20002"), ("12 N ELM OMAHA NE 68102", ("", "NE"), "12 N ELM OMAHA, NE 68102"),
    ("12 OAK ST AKRON", ("AKRON", "OH", "44306"), "12 OAK ST, AKRON, OH 44306"), ("12 AKRON ST", ("AKRON", "OH", "44306"), "12 AKRON ST, AKRON, OH 44306"), ("12 OAK ST AKRON, TX TX", ("AKRON", "TX"), "12 OAK ST, AKRON, TX"),
    ("12 OAK ST 44306", ("AKRON", "OH"), "12 OAK ST, AKRON, OH 44306"), ("12 COUNTY ROAD 44500", ("PARIS", "TX"), "12 CR 44500, PARIS, TX"), ("12 OAK RIDGE TRAIL TX", ("", "TX"), "12 OAK RIDGE TRL, TX"), ("12 OAK ST", ("AKRON, OH",), "12 OAK ST, AKRON, OH"),
    ("12 OAK ST", ("AKRON OH 44306", "OH"), "12 OAK ST, AKRON, OH 44306"), ("12 OAK ST", ("", "", "AKRON OH 44306"), "12 OAK ST, AKRON, OH 44306"), ("12 OAK ST", (", MI", "MI"), "12 OAK ST, MI"), ("12 OAK ST LIMA OH 45801", ("", "", "45805"), "12 OAK ST, LIMA, OH 45801"),
    ("12 BROADWAY AKRON 44306", ("", "OH", "", "Akron"), "12 BROADWAY, AKRON, OH 44306"), ("12 BROADWAY AKRON 44306", ("", "OH", "", "Dayton"), "12 BROADWAY AKRON 44306, OH"), ("12 OAK ST NONE, AKRON OH 44306", (), "12 OAK ST, AKRON, OH 44306"),
    ("ANN EXAMPLE\nFL 3\n12 OAK ST\nAKRON, OH  44306", (), "12 OAK ST, AKRON, OH 44306"), ("12 OAK ST (REAR), AKRON OH 44306", (), "12 OAK ST, AKRON, OH 44306"), ("OAK ST AKRON OH 44306", (), "OAK ST, AKRON, OH 44306"),
    ("12 NULL OAK , AKRON,  44306", ("AKRON", "OH", "44306"), "12 OAK, AKRON, OH 44306"), ("12 NULL RD, AKRON, OH 44306", (), "12 NULL RD, AKRON, OH 44306"), ("12 OAK ST, <Null>", ("", "OH"), "12 OAK ST, OH"), ("12  OAK CT , , TX 000000", ("", "TX"), "12 OAK CT, TX"),
    ("PO BOX 9 AKRON OH 44306", (), "PO BOX 9, AKRON, OH 44306"), ("BOX 9, AKRON, OH 44306", (), "PO BOX 9, AKRON, OH 44306"), ("P.O. BOX 9 12 OAK ST AKRON OH 44306", (), "PO BOX 9, AKRON, OH 44306"), ("POST OFFICE BOX 9", ("AKRON",), "PO BOX 9, AKRON"), ("12 BOX ELDER RD", ("AKRON",), "12 BOX ELDER RD, AKRON"),
    ("12 OAK ST, CITY OF AKRON", ("", "OH"), "12 OAK ST, AKRON, OH"), ("12 OAK ST CITY OF AKRON", ("AKRON", "OH", "44306"), "12 OAK ST, AKRON, OH 44306"), ("12 CITY OF GOLD RD", ("AKRON",), "12 CITY OF GOLD RD, AKRON"),
    ("12 OAK ST NE WASHINGTON DC 2", ("", "DC", "", "Washington"), "12 OAK ST NE, WASHINGTON, DC"), ("12 OAK ST AKRON OH 443", ("AKRON", "OH"), "12 OAK ST, AKRON, OH"), ("12 COUNTY ROAD CO 44", ("PARIS", "TX"), "12 COUNTY ROAD CO 44, PARIS, TX")])
def test_the_town_in_the_street_line(line, cols, want):
    """One list in six has the town, the state or the ZIP in the line of the street, also when it has columns for them."""
    assert read_line(line, *cols).line() == want


def test_two_lines_of_a_mailing_address():
    read = lambda a, b, town="": read_line(two_lines(a, b, town), town).line()
    assert read("12 OAK ST", "AKRON OH 44306 1234") == read("12 OAK ST", "12 OAK ST AKRON OH 44306") == read("12 OAK ST AKRON OH 44306", " ") == "12 OAK ST, AKRON, OH 44306"
    assert read("12 OAK ST", "APT 4", "AKRON") == read("12 OAK ST", "12 OAK ST APT 4", "AKRON") == "12 OAK ST # 4, AKRON" and read("PO BOX 9 , AKRON, OH 44306", "9", "AKRON") == "PO BOX 9, AKRON, OH 44306"


@pytest.mark.parametrize("lead,line,how", [
    ("12 13th Avenue Cir", "12 13TH AVE CIR", "exact"), ("12 41st Street Sample", "12 41ST ST SAMPLE", "exact"), ("12 Pine Ridge Dr", "12 PINE RDG DR", "exact"), ("12 Mount Sample Rd", "12 MT SAMPLE RD", "exact"), ("12 5th St", "12 05TH ST", "exact"),
    ("12 Lakeview Dr", "12 LAKE VIEW DR", "exact"), ("12 Avenue D", "12 AVE D", "exact"), ("12 Oak Rd Unit A", "12 OAK RD A", "exact"), ("12 Sample Road 9", "12 SAMPLE RD 009", "exact"), ("12 Dr Martin Luther King Jr Blvd", "12 M L KING BLVD", "exact"),
    ("12 County Road H", "12 CTH H", "exact"), ("12 Ohio Highway 9", "12 SR 9", "exact"), ("12 NW 14th Ct", "12 NW 14CT", "exact"), ("12 NW 21st St", "12 NW 21ST", "close"), ("12 N Sample Hwy", "12 N SAMPLEHWY", "exact"), ("12 W 26 Mile Rd", "12 W TWENTY SIX MILE", "close"),
    ("12 S 94th East Ave", "12 S 94 AV E", "exact"), ("12 S 94th East Ave", "12 S 94TH WEST AVE", "conflict"), ("12 S 400 E", "12 S 400 W", "conflict"), ("12 S 400 E", "12 S 400", "close"), ("12 N Oak St", "12 OAK ST N", "exact"),
    ("12 Pebble Creek Dr", "12 PEBBLE CREEK", "close"), ("12 Pebble Creek Dr", "12 PEBBLE CREEK LN", "conflict"), ("12 Pebble Creek Dr", "12 PEBBLE", "different"), ("12 N Center St", "12 N CENTER", "close"), ("12 North St", "12 N ST", "different"),
    ("12 Oak St Apt A-5", "12 OAK ST # A5", "exact"), ("12 Oak St Unit C27", "12 OAK ST # 27C", "close"), ("12 Oak St Unit 1-204", "12 OAK ST UNIT 1204", "conflict"), ("12 Oak St Unit 21", "12 OAK ST UNIT 12", "conflict"), ("12 Oak St Unit 0", "12 OAK ST", "exact")])
def test_how_lists_shorten_a_street(lead, line, how):
    a, b = (make_addr(x, "Akron", "OH", "44306") for x in (lead, line))
    assert compare_addr(a, b)[0] == compare_addr(b, a)[0] == how, compare_addr(a, b)
    assert all(make_addr(x.street, "Akron", "OH", "44306") == x for x in (a, b))                       # a register's line is kept in this form and read again


def test_what_stands_in_a_column_for_the_unit():
    assert [unit_no(x) for x in ("Ut 1001", "# 12", "APT 04B", "0012 ", "UNIT 1-204", "PH2", "b", 7)] == ["1001", "12", "4B", "12", "1-204", "PH2", "B", "7"]
    assert not any(unit_no(x) for x in (None, "", " ", "0", "000000", "REAR", "A-D", "1/2", "UNIT", "OAK TOWNSHIP", "34093200710000"))


def test_the_unit_in_a_legal_description():
    assert legal_units("UNIT 14 BLDG A SAMPLE CONDOS 2ND PHASE") == {"14", "A14", "14A"} and legal_units("SAMPLE CONDOS BLDG #19 UNIT NO. 3525") == {"3525", "19-3525"}
    assert legal_units("SAMPLE CREEK CONDO, UNIT 4-I") == {"4I"} and legal_units("Village Green Condo Unit 7") == {"7"} and legal_units("CONDO UNIT B") == {"B"}
    assert legal_units("SAMPLE UNIT 12 CONDO APT 121") == legal_units("LOT 5 BLK 2 SAMPLE HILLS") == legal_units("UNITED ADDITION LOT 3") == legal_units("") == legal_units(None) == set()


def test_roads_with_a_number():
    name = lambda t: parse_street(t).name
    assert name("12 COUNTY ROAD 9") == name("12 CO RD 9") == name("12 CR9") == "CR 9" and name("12 STATE HWY 9") == name("12 GA HIGHWAY 9") == name("12 SH 9") == "SR 9" and name("12 COUNTY ROAD V") == name("12 CO RD V") == "CR V"
    assert name("12 FM1050") == name("12 FARM TO MARKET RD 1050") == "FM 1050" and name("12 IH 35") == name("12 INTERSTATE 35 N") == "I 35" and name("12 ROAD 9") == "RD 9" and name("12 I ST") == "I" and name("12 OLD HWY 50") == name("12 OLD HIGHWAY 50") != "HWY 50"
    how = lambda a, b: compare_addr(*(make_addr(x, "Akron", "OH", "44306") for x in (a, b)))[0]
    assert how("12 HWY 9", "12 STATE ROUTE 9") == how("12 US 9", "12 HIGHWAY 9") == how("12 ROAD 9", "12 CR 9") == "close"                 # one side does not say which road of that number
    assert how("12 US 9", "12 SR 9") == how("12 HWY 9", "12 CR 9") == how("12 HWY 9", "12 HWY 19") == "different"
    a = parse_street("N60W13839 OAK DR")
    assert (a.number, a.name) == ("N60W13839", "OAK") and how("N4808 OAK RD", "N4808 Oak Road") == "exact"                                 # Wisconsin


@pytest.mark.parametrize("raw,kind,people", [
    ("EXAMPLE JOHN Q & MARY", "person", ["John Q Example", "Mary Example"]), ("DE LA CRUZ MARIA", "person", ["Maria De La Cruz"]), ("OAK TREE HOMES, L.L.C.", "business", []), ("CITY OF SAMPLETON", "government", []),
    ("EXAMPLE JOHN Q ET UX MARY", "person", ["John Q Example", "Mary Example"]), ("ESTATE OF HAROLD SPECIMEN", "estate", ["Harold Specimen"]), ("", "unknown", [])])
def test_owners(raw, kind, people):
    p = parse_owner(raw)
    assert (p.kind, [n.display() for n in p.people]) == (kind, people)


def test_kinds():
    assert owner_kind("THE EXAMPLE FAMILY TRUST") == "trust" and owner_kind("GRACE CHURCH") == "church"


J = Name("JOHN", "Q", "EXAMPLE")
HERE, THERE = make_addr("101 Maple St", "Sampleton", "OH", "44999"), make_addr("9 Distant St", "Farville", "OH", "43999")


@pytest.mark.parametrize("b,pa,pb,want", [
    (Name("JOHN", "Q", "EXAMPLE"), [HERE], [HERE], "same"), (Name("JOHN", "QUINCY", "EXAMPLE"), [HERE], [HERE], "same"), (Name("JACK", "", "EXAMPLE"), [HERE], [HERE], "same"),
    (Name("JOHN", "Q", "EXAMPLE"), [HERE], [THERE], "review"), (Name("JOHN", "Q", "EXAMPLE"), [], [], "review"),       # a name alone never makes two people one
    (Name("JOHN", "R", "EXAMPLE"), [HERE], [HERE], "review"), (Name("JOHN", "R", "EXAMPLE"), [HERE], [THERE], "different"), (Name("MARY", "", "EXAMPLE"), [HERE], [HERE], "different"), (Name("JOHN", "Q", "OTHER"), [HERE], [HERE], "different")])
def test_people(b, pa, pb, want):
    v = same_person(J, b, pa, pb)
    assert v.decision == want and v.why and 0 <= v.score <= 100


def test_the_person_in_the_name_of_a_trust():
    """The trustee is who to speak to. The trust's own name often repeats the last name and must not end up in the person's."""
    who = lambda t, lf=True: [(n.first, n.middle, n.last) for n in parse_owner(t, lf).people]
    for t in ("PRETEND PAULA TRUSTEE OF THE PRETEND FAMILY TRUST", "PAULA PRETEND TRUSTEE OF THE PRETEND FAMILY TRUST", "PRETEND FAMILY TRUST, PAULA PRETEND TRUSTEE", "PRETEND PAULA SUCCESSOR TRUSTEE", "PRETEND PAULA TTEE UTD 1/1/2001"):
        assert who(t) == [("PAULA", "", "PRETEND")], t
    assert who("PRETEND PAULA M TRUST", None) == who("PRETEND, PAULA M TR OF PRETEND FAMILY TR") == [("PAULA", "M", "PRETEND")]
    assert who("PRETEND LIVING TRUST PRETEND PAULA & PETER CO-TRUSTEES") == who("PRETEND PAULA & PETER TRS", None) == [("PAULA", "", "PRETEND"), ("PETER", "", "PRETEND")]
    assert who("PRETEND FAMILY TRUST") == [] and [parse_owner(f"{x}, AS TRUSTEE OF THE {x} TRUST").people[0].order_known for x in ("PAULA PRETEND", "JAMES THOMAS")] == [True, False]
    assert who("PRETEND PAULA & PETER", None) == [("PAULA", "", "PRETEND"), ("PETER", "", "PRETEND")] and who("PAULA & PETER PRETEND", False)[1] == ("PETER", "", "PRETEND")


def test_junior_is_not_senior():
    assert same_person(Name("JOHN", "Q", "EXAMPLE", "JR"), Name("JOHN", "Q", "EXAMPLE", "SR"), [HERE], [HERE]).decision == "review"


@pytest.mark.parametrize("a,b,want", [("Oak Tree Homes, LLC", "OAK TREE HOMES L.L.C.", "same"), ("Oak Tree Homes LLC", "Oak Tree Homes Inc", "review"), ("Main Street Homes 2 LLC", "Main Street Homes 3 LLC", "different"), ("Oak Tree Homes LLC", "Oak Tree Holdings LLC", "different"), ("LLC", "LLC", "same")])
def test_companies(a, b, want):
    if a == "LLC":
        assert same_business("LLC", "INC").decision != "same"
    else:
        assert same_business(a, b).decision == want


def test_company_in_two_states_is_for_a_person():
    assert same_business("Oak Tree Homes LLC", "Oak Tree Homes LLC", "OH", "FL").decision == "review"


def test_dedupe_finds_the_planted_pairs():
    import random
    rnd, F, L, S = random.Random(4), "ANN BEN CARA DAN EVE FAY GUS HAL IDA JAY KIM LEO MIA NED OLA PAM".split(), "ABBOT BAKER COLE DRAKE ELLIS FROST GRANT HAYES IRWIN JOYCE KNOX LANE MOSS NASH OTIS PAGE".split(), "OAK ELM ASH PINE FIR YEW".split()
    recs = [{"id": i, "first": rnd.choice(F), "middle": rnd.choice("ABCDEFG"), "last": rnd.choice(L), "number": str(rnd.randint(1, 900)), "street": rnd.choice(S), "zip": rnd.choice(["44999", "44888"])} for i in range(300)]
    twins = [{**recs[i], "id": 1000 + i, "last": recs[i]["last"] + ("S" if i % 2 else "")} for i in range(20)]
    got = {tuple(sorted((r["a"], r["b"]))) for r in dedupe(recs + twins)}
    hit = sum((i, 1000 + i) in got for i in range(20))
    assert hit >= 16 and len(got) - hit <= 6


def test_phone():
    p = contacts.phone("(919) 962-2211 x5")
    assert p["ok"] and p["norm"] == "+19199622211" and p["ext"] == "5" and p["type"] == ""       # a US number alone does not say mobile or landline, and the number table of the tests does not know this one
    assert [contacts.phone(x)["type"] for x in ("330-262-4411", "330-262-7777", "330-262-5050", "800-262-4411")] == ["mobile", "landline or internet phone", "", "toll free"]
    assert not contacts.phone("12345")["ok"] and not contacts.phone("216-555-0123")["ok"] and not contacts.phone(None)["ok"] and not contacts.phone("000-000-0000")["ok"]


def test_the_number_table(tmp_path, monkeypatch):
    """tools/blocks.py packs the two official tables, and the program reads what it packed."""
    m = importlib.util.spec_from_file_location("number_blocks", Path(__file__).resolve().parents[1] / "tools" / "blocks.py")
    tool = importlib.util.module_from_spec(m)
    m.loader.exec_module(tool)

    def pack(name, sep, heads, *lines):
        with zipfile.ZipFile(tmp_path / name, "w") as z:
            z.writestr(zipfile.ZipInfo("t.txt", (2027, 3, 4, 1, 2, 2)), "\r\n".join(sep.join(x) for x in (heads, *lines)).encode("latin-1"))
        return tmp_path / name
    blocks = pack("blocks.zip", ",", ["NPA", "NXX", "X", "STATUS", "Contaminated (Y or N)", "Assigned To"], ["330", "262", "4", "AS", "", '"SAMPLE WIRELESS, LLC"'], ["330", "262", "7", "RT", "", "SAMPLE BELL TEL CO"],
                  ["330", "262", "8", "AV", "y", ""], ["330", "262", "9", "AV", "N", ""], ["330", "263", "0", "AV", "Y", ""])
    codes = pack("codes.zip", "\t", ["State", "NPA-NXX ", "Company ", "Use", "Pooled Code"], ["OH", "330-262", "SAMPLE CELLULAR ", "AS", "Y"], ["OH", "330-777", "SAMPLE PAGING", "AS", "N"], ["OH", "330-778", "SAMPLE PAGING", "UA", "N"], ["OH", "614-999", "T-MOBILE SAMPLE", "AS", "N"])
    tool.main(blocks, codes, tmp_path / "blocks.bin")
    monkeypatch.setattr(contacts, "data_file", lambda name: tmp_path / name)
    monkeypatch.setattr(contacts, "blocks", number_table.__wrapped__)
    assert contacts.blocks()[0] == "2027-03-04" and set(contacts.blocks()[1]) == {"330", "614"}
    assert [contacts.line(x + "111") for x in ("3302624", "3302627", "3302628", "3302629", "3302630", "3307770", "3307779", "3307780", "6149999", "2162624")] == \
        ["mobile", "landline or internet phone", "mobile", "", "", "pager", "pager", "", "mobile", ""]
    monkeypatch.setattr(contacts, "data_file", lambda name: tmp_path / "missing")
    assert contacts.line("3302624111") == ""                         # a copy without the table claims nothing


def test_the_number_table_that_is_shipped():
    day, areas = number_table()
    n = Counter(x >> i & 3 for b in areas.values() for x in b for i in (0, 2, 4, 6))
    assert re.fullmatch(r"20\d\d-\d\d-\d\d", day) and len(areas) > 350 and {len(b) for b in areas.values()} == {2000}
    assert n[1] > 500_000 and n[2] > 900_000 and 5_000 < n[3] < 60_000, n


def test_email():
    assert contacts.email("Office@GMAIL.com ")["norm"] == "office@gmail.com" and contacts.email("office@gmail.com")["role"]
    assert not contacts.email("no at sign")["ok"] and not contacts.email("")["ok"]


def r(**k):
    return dict(name="X", origin="assessor", source="Assessor", reliability=90, as_of="2026", stance="agrees", how="exact") | k


def test_whose_estate_it_is():
    """Only the person the word stands with counts as dead, not the other owners of the home."""
    late = lambda raw: [(n.display(), passed(p, n)) for p in [parse_owner(raw, True, "last")] for n in p.people]
    assert late("EXAMPLE,JOHN EST") == [("John Example", True)] and late("ESTATE OF HAROLD SPECIMEN") == [("Harold Specimen", True)]
    assert late("EXAMPLE,JOHN EST; EXAMPLE,JANE") == [("John Example", True), ("Jane Example", False)]
    assert late("EXAMPLE,JOHN") == [("John Example", False)] and late("EXAMPLE JANE LIFE ESTATE") == [("Jane Example", False)]


def test_owner_score_bands():
    one, two = scoring.owner([r()]), scoring.owner([r(), r(origin="recorder")])
    assert one["band"] == "probable" and two["band"] == "verified" and two["value"] > one["value"]
    assert scoring.owner([r(), r(source="Copy")])["value"] == one["value"]                         # a copy of the same office is not a second witness
    assert scoring.owner([r(), r(origin="recorder", stance="conflicts")])["band"] == "conflicting" and scoring.owner([])["band"] == "not_found"
    assert scoring.owner([r(as_of="2018")])["value"] < one["value"] and scoring.owner([r()], "wrong")["value"] == 0
    assert sum(w["points"] for w in one["why"]) == pytest.approx(one["value"], abs=2)               # the points on the screen add up to the score


def c(**k):
    return dict(source="L", origin="L", reliability=74, as_of="2026-05-01", match="same", match_score=95) | k


def test_contact_score_bands():
    ok = {"ok": True}
    one = scoring.contact("phone", [c()], ok)
    assert one["band"] == "probable" and scoring.contact("phone", [c(), c(origin="M")], ok)["value"] > one["value"]
    assert scoring.contact("phone", [c(), c(origin="M"), c(origin="N")], ok)["band"] == "probable"        # records alone never make it verified
    assert scoring.contact("phone", [c()], ok, verdict="owner")["band"] == "verified" and scoring.contact("phone", [c()], ok, verdict="wrong")["value"] == 0
    assert scoring.contact("phone", [c(match="review", match_score=60)], ok)["band"] == "uncertain" and scoring.contact("phone", [c()], {"ok": False})["value"] == 0
    assert scoring.contact("phone", [c(as_of="2020-01-01")], ok, [{"name": "Other", "source": "M", "origin": "M", "as_of": "2026-01-01"}])["band"] == "conflicting"
    assert scoring.contact("email", [c()], {"ok": True, "mx": "none"})["band"] == "uncertain" and scoring.contact("phone", [], ok)["band"] == "not_found"


def test_measured_only_speaks_with_enough_cases():
    assert "Not measured" in scoring.measured("phone", 70, None) and "Not measured" in scoring.measured("phone", 70, {"ranges": [{"lo": 60, "hi": 79, "n": 12, "right": 12}], "data": "x"})
    assert "Of 400 known cases" in scoring.measured("phone", 70, {"ranges": [{"lo": 60, "hi": 79, "n": 400, "right": 300}], "data": "x"})


def test_csv_and_excel(tmp_path):
    rows = tables.read("Property Address,City,State,Zip,Notes\n\"1 A St, Unit 2\",Akron,OH,07030,=1+1\n\n".encode("utf-8-sig"), "a.csv")
    m = tables.mapping(list(rows[0]))
    assert tables.pick(rows[0], m) == {"address": "1 A St, Unit 2", "city": "Akron", "state": "OH", "zip": "07030"}
    x = tables.to_xlsx({"S": (["Address", "Zip"], [["1 A St", "07030"], ["=cmd()", 5]])})
    back = tables.read(x, "a.xlsx")
    assert back[0]["Zip"] == "07030" and back[1]["Address"] == "'=cmd()"
    for bad, name in ((b"", "a.csv"), (b"only,heads", "a.csv"), (b"PK\x03\x04junk", "a.xlsx"), (b"\x00\x01\x02,\n\x00", "a.csv")):
        with pytest.raises(ValueError):
            tables.read(bad, name)
    with pytest.raises(ValueError, match="old kind"):
        tables.read(b"\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1rest", "a.xls")


@pytest.mark.parametrize("heads, want, phones", [
    ("Tag,Dog Owner,Owner Street,City,Zip Code,Home Phone,Dog Name,Vet Phone,Expiration Date,Issue Date", dict(owner="Dog Owner", address="Owner Street", city="City", zip="Zip Code", date="Issue Date"), "Home Phone"),
    ("Rental Property Address,Owner Name,Owner Address,Owner City,Owner State,Owner Zip,Owner Phone,Agent Name,Agent Phone", dict(owner="Owner Name", address="Rental Property Address", mail="Owner Address", mailcity="Owner City", mailstate="Owner State", mailzip="Owner Zip"), "Owner Phone"),
    ("Residential Address,Residence City State Zip,Licensee Name,Mailing Address,E-mail Address,Daytime Area Code,Daytime Phone", dict(owner="Licensee Name", address="Residential Address", place="Residence City State Zip", mail="Mailing Address", email="E-mail Address", area="Daytime Area Code"), "Daytime Phone"),
    ("BIZ_NAME,OWNER_NAME1,OWNER_NAME2,OWNER_ADDRESS_LINE1,OWNER_CITY,STREET_NUM,FULL_STREET_NAME,UNIT_ID,PROPERTY_CITY,PROPERTY_ZIPCODE,DEED_TXFR_DATE,PHONE_NUM",
     dict(owner="OWNER_NAME1", house="STREET_NUM", road="FULL_STREET_NAME", unit="UNIT_ID", city="PROPERTY_CITY", zip="PROPERTY_ZIPCODE", mail="OWNER_ADDRESS_LINE1", mailcity="OWNER_CITY"), "PHONE_NUM"),
    ("Kennel Name,Real Estate,Owner Occupied,Owner ID,Situs,Birth Date", dict(address="Situs"), "")])
def test_every_office_has_its_own_headings(heads, want, phones):
    assert tables.people(heads.split(",")) == want and ",".join(tables.phones(heads.split(","))) == phones


def test_two_word_last_name_on_a_roll():
    from skiptrace.resolve import same_person
    home = [make_addr("5 Test St", "Sampleton", "OH", "44999")]
    roll = parse_owner("MARTINEZ LOPEZ ANA M", True).people[0]
    assert same_person(roll, Name("ANA", "MARIA", "MARTINEZ LOPEZ"), home, home).decision == "same"
    assert same_person(roll, Name("ANA", "MARIA", "MARTINEZ-LOPEZ"), home, home).decision == "same"
    assert same_person(roll, Name("ANA", "MARIA", "MARTINEZ PEREZ"), home, home).decision != "same"
    assert parse_owner("TEMPLE JOHN A", True).kind == "person" and parse_owner("TEMPLE BETH EL", True).kind == "church" and parse_owner("CHURCH OF CHRIST", True).kind == "church"
