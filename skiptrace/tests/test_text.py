import pytest
from skiptrace import contacts, scoring, tables
from skiptrace.resolve import dedupe, same_business, same_person
from skiptrace.text import Name, compare_addr, make_addr, owner_kind, parse_line, parse_owner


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
    assert who("PRETEND FAMILY TRUST") == [] and parse_owner("PAULA PRETEND, AS TRUSTEE OF THE PAULA PRETEND TRUST").people[0].order_known is False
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
    assert p["ok"] and p["norm"] == "+19199622211" and p["ext"] == "5" and p["type"] == ""       # a US number alone does not say mobile or landline
    assert not contacts.phone("12345")["ok"] and not contacts.phone("216-555-0123")["ok"] and not contacts.phone(None)["ok"] and not contacts.phone("000-000-0000")["ok"]


def test_email():
    assert contacts.email("Office@GMAIL.com ")["norm"] == "office@gmail.com" and contacts.email("office@gmail.com")["role"]
    assert not contacts.email("no at sign")["ok"] and not contacts.email("")["ok"]


def r(**k):
    return dict(name="X", origin="assessor", source="Assessor", reliability=90, as_of="2026", stance="agrees", how="exact") | k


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


def test_two_word_last_name_on_a_roll():
    from skiptrace.resolve import same_person
    home = [make_addr("5 Test St", "Sampleton", "OH", "44999")]
    roll = parse_owner("MARTINEZ LOPEZ ANA M", True).people[0]
    assert same_person(roll, Name("ANA", "MARIA", "MARTINEZ LOPEZ"), home, home).decision == "same"
    assert same_person(roll, Name("ANA", "MARIA", "MARTINEZ-LOPEZ"), home, home).decision == "same"
    assert same_person(roll, Name("ANA", "MARIA", "MARTINEZ PEREZ"), home, home).decision != "same"
    assert parse_owner("TEMPLE JOHN A", True).kind == "person" and parse_owner("TEMPLE BETH EL", True).kind == "church" and parse_owner("CHURCH OF CHRIST", True).kind == "church"
