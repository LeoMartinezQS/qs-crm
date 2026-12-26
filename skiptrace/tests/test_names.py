"""How the people in one owner field are read: which word is the last name, who shares it, and what a comma or a slash stands for. Every name is invented."""
import json

import pytest

from skiptrace.names import habits as habits_of_fields, lean, read
from skiptrace.registry import data_file
from skiptrace.text import habits, last_first, parse_owner


def who(raw, lf=None, comma=None):
    return [" ".join(filter(None, (n.first, n.middle, n.last, n.gen))) for n in parse_owner(raw, lf, comma).people]


@pytest.mark.parametrize("raw,lf,comma,people", [
    # the names say it themselves
    ("ROE JANE A & JOHN", None, None, ["JANE A ROE", "JOHN ROE"]), ("JANE A & JOHN ROE", None, None, ["JANE A ROE", "JOHN ROE"]), ("ROE JANE M", None, None, ["JANE M ROE"]), ("JANE M ROE", None, None, ["JANE M ROE"]), ("J M ROE", None, None, ["J M ROE"]),
    ("JANE ROE & JOHN DOE", None, None, ["JANE ROE", "JOHN DOE"]), ("ROE JANE & DOE JOHN", None, None, ["JANE ROE", "JOHN DOE"]), ("DOE JOHN & ROE JANE & SAMPLE PETER", True, None, ["JOHN DOE", "JANE ROE", "PETER SAMPLE"]),
    # two people with nothing in between, and a last name that stands twice
    ("DOE JOHN A ROE JANE", True, None, ["JOHN A DOE", "JANE ROE"]), ("DOE JOHN & JANE DOE", True, None, ["JOHN DOE", "JANE DOE"]), ("DOE JOHN A & JANE ROE DOE", True, None, ["JOHN A DOE", "JANE ROE DOE"]),
    # a comma behind the last name, or between two people
    ("DOE, JOHN A & JANE", None, None, ["JOHN A DOE", "JANE DOE"]), ("DOE, JOHN A, JANE B", None, "last", ["JOHN A DOE", "JANE B DOE"]), ("DOE, JOHN, ROE, JANE", None, "last", ["JOHN DOE", "JANE ROE"]), ("DOE, JOHN & DOE, JANE", None, None, ["JOHN DOE", "JANE DOE"]),
    ("DOE JOHN A, ROE JANE", True, "people", ["JOHN A DOE", "JANE ROE"]), ("JOHN DOE, JANE ROE", False, "people", ["JOHN DOE", "JANE ROE"]), ("DOE JOHN, JR", True, None, ["JOHN DOE JR"]), ("DOE JOHN (JR) & JANE", True, None, ["JOHN DOE JR", "JANE DOE"]),
    # a slash and OR between two people, and a slash behind the last name
    ("JOHN DOE/JANE ROE", False, None, ["JOHN DOE", "JANE ROE"]), ("DOE/JOHN A & JANE", True, None, ["JOHN A DOE", "JANE DOE"]), ("DOE JOHN OR JANE", True, None, ["JOHN DOE", "JANE DOE"]),
    # last names of more than one word
    ("VAN DER EXAMPLE JOHN", True, None, ["JOHN VAN DER EXAMPLE"]), ("JOHN VAN DER EXAMPLE", False, None, ["JOHN VAN DER EXAMPLE"]), ("ST JOHN MARY", True, None, ["MARY ST JOHN"]), ("MARY ST JOHN", False, None, ["MARY ST JOHN"]),
    ("GARCIA LOPEZ MARIA", True, None, ["MARIA GARCIA LOPEZ"]), ("GARCIA-LOPEZ MARIA", True, None, ["MARIA GARCIA-LOPEZ"]), ("O'EXAMPLE JOHN", True, None, ["JOHN OEXAMPLE"]),
    # how somebody owns the home is no name
    ("DOE JOHN & JANE H/W", True, None, ["JOHN DOE", "JANE DOE"]), ("DOE JOHN & JANE JTWROS", True, None, ["JOHN DOE", "JANE DOE"]), ("DOE JOHN A LE", True, None, ["JOHN A DOE"]), ("LE JANE", True, None, ["JANE LE"]), ("EXAMPLE JANE LIFE ESTATE", True, None, ["JANE EXAMPLE"]),
    ("JOHN DOE & WF JANE ROE", False, None, ["JOHN DOE", "JANE ROE"]), ("DOE JOHN W/ROS ET AL", True, None, ["JOHN DOE"]), ("DOE JOHN TOD ROE JANE", True, None, ["JOHN DOE"]), ("DOE JOHN & JANE *TOD*", True, None, ["JOHN DOE", "JANE DOE"]), ("DOE TOD A", True, None, ["TOD A DOE"]),
    ("DOE JOHN & JANE LIVING TRUST", True, None, ["JOHN DOE", "JANE DOE"]), ("DOE", None, None, ["DOE"]), ("", None, None, [])])
def test_the_people_in_one_field(raw, lf, comma, people):
    assert who(raw, lf, comma) == people


def test_a_name_that_can_be_read_both_ways():
    """JAMES THOMAS: the way the list writes its other lines decides, and where that is not known, neither is the order."""
    of = lambda *a: (who(*a), [n.order_known for n in parse_owner(*a).people])
    assert of("JAMES THOMAS", False) == (["JAMES THOMAS"], [True]) and of("JAMES THOMAS", None) == (["JAMES THOMAS"], [False]) and who("JAMES THOMAS", True) == ["THOMAS JAMES"]
    assert of("QUIRKLE ZORBANE", None)[1] == [False] and of("QUIRKLE ZORBANE", True) == (["ZORBANE QUIRKLE"], [True]) and of("QUIRKLE ZORBANE", False) == (["QUIRKLE ZORBANE"], [True])      # words that no table knows
    assert of("JOHN DOE", True) == (["JOHN DOE"], [True])                                             # a line that the list wrote the other way round than the rest
    assert read([]) == [] and lean("JANE") > 3 and lean("GARCIA") < -3 and lean("GARCIA-LOPEZ") < -3 and lean("QUIRKLE") == lean("ZORBANE") < 0


ROLL = ["DOE JAMES ALLEN", "ROE SUSAN", "SAMPLE ROBERT T JR", "MADEUP DAVID & ANN", "TESTER LINDA KAY", "PLACEHOLDER WILLIAM", "SAMPLE HOMES LLC", "SPECIMEN DEBRA"]


def test_a_list_says_itself_how_it_writes():
    turn = lambda t: " ".join(t.split()[1:] + t.split()[:1])
    assert last_first(ROLL) is True and last_first([turn(t) for t in ROLL]) is False and habits(ROLL) == (True, None)
    assert last_first(ROLL[:3]) is None and last_first(ROLL + [turn(t) for t in ROLL]) is None and last_first([]) is None
    assert last_first(ROLL[:4] * 20) is None                                                          # the same line many times says no more than once
    pairs = [f"{a} {b}, {c} {d}" for a, b, c, d in (("DOE", "JOHN", "ROE", "JANE"), ("SAMPLE", "PETER A", "TESTER", "LINDA"), ("MADEUP", "DAVID", "MADEUP", "ANN"), ("SPECIMEN", "DEBRA", "PLACEHOLDER", "WILLIAM"), ("TESTER", "ROBERT", "TESTER", "SUSAN"), ("ROE", "JAMES", "DOE", "MARY"))]
    assert habits(ROLL + pairs) == (True, "people") and habits([t.replace(" ", ", ", 1) for t in ROLL]) == (None, "last") and habits_of_fields([]) == (None, None)
    assert habits(pairs + [t.replace(" ", ", ", 1) for t in ROLL])[1] is None                          # both ways: every line has to say it for itself


def test_the_packaged_lists_know_how_they_write():
    lists = json.loads(data_file("layers.json").read_text(encoding="utf-8"))
    assert {x.get("last_first") for x in lists} == {True, False, None} and {x.get("comma") for x in lists} == {"people", "last", None}
    serves = {}
    for c in json.loads(data_file("counties.json").read_text(encoding="utf-8")):
        for k in c["sources"]:
            serves.setdefault(k, set()).add(c["fips"])
    assert max(map(len, serves.values())) > 20
    assert not [x["key"] for x in lists if len(serves.get(x["key"], ())) > 1 and (x.get("last_first") is not None or x.get("comma"))]      # every county of a state's list has its own way
