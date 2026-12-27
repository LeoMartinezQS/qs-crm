import sys
from pathlib import Path

import pytest

sys.path[:0] = [str(Path(__file__).parent), str(Path(__file__).parent.parent)]


@pytest.fixture
def db_url(tmp_path):
    """SQLite unless ST_TEST_DB names a PostgreSQL server: then each test gets its own schema there."""
    import os
    import uuid
    base = os.getenv("ST_TEST_DB")
    if not base:
        yield None
        return
    from sqlalchemy import create_engine, text
    name = "t" + uuid.uuid4().hex[:12]
    adm = create_engine(base, isolation_level="AUTOCOMMIT")
    with adm.connect() as c:
        c.execute(text(f"create schema {name}"))
    yield f"{base}?options=-csearch_path%3D{name}"
    with adm.connect() as c:
        c.execute(text(f"drop schema {name} cascade"))
    adm.dispose()


@pytest.fixture
def e(tmp_path, db_url):
    from world import engine
    x = engine(tmp_path, db=db_url)
    yield x
    x.eng.dispose()


@pytest.fixture(autouse=True)
def number_table(monkeypatch):
    """The real number table is new with every version, so no test looks at what it says about a number."""
    from skiptrace import contacts
    from world import blocks
    monkeypatch.setattr(contacts, "blocks", blocks)


@pytest.fixture
def ask():
    return lambda street, **k: {"address": street, "city": "Sampleton", "state": "OH", "zip": "44999", "county": "Sample", **k}
