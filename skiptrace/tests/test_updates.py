import hashlib
import json
import time

import httpx
import pytest

from skiptrace import updates
from skiptrace.config import UPDATE_FILES, Config

BODY = b"a new installer"
SUM = hashlib.sha256(BODY).hexdigest()


def answer(version="1.0.30", **asset):
    return {"name": f"QuickSell SkipTrace {version}", "assets": [{"name": updates.FILE, "digest": "sha256:" + SUM, "browser_download_url": UPDATE_FILES + updates.FILE} | asset]}


def test_which_answers_count():
    r = lambda a, mine="1.0.9": updates.read(a, mine, UPDATE_FILES)
    assert r(answer("1.0.10"))["version"] == "1.0.10"                                 # ten is more than nine
    assert r(answer("1.0.9")) is None and r(answer("1.0.8")) is None and r({"name": "QuickSell SkipTrace"}) is None
    for wrong in ({"digest": ""}, {"digest": "sha256:12"}, {"browser_download_url": "https://github.com/somebody/else/releases/download/skiptrace/" + updates.FILE}, {"name": "other.exe"}):
        with pytest.raises(ValueError):
            r(answer(**wrong))


@pytest.fixture
def up(tmp_path, monkeypatch):
    app = tmp_path / "app"
    (app / "_internal").mkdir(parents=True)
    (app / "SkipTrace.exe").write_text("old program")
    (app / "_internal/lib").write_text("old part")
    web = {"answer": answer(), "body": BODY}

    def get(req):
        return httpx.Response(200, json=web["answer"]) if "api.github.com" in str(req.url) else httpx.Response(200, content=web["body"])
    client = httpx.Client(transport=httpx.MockTransport(get))
    monkeypatch.setattr(updates.httpx, "get", client.get)
    monkeypatch.setattr(updates.httpx, "stream", client.stream)
    ran = []
    monkeypatch.setattr(updates.subprocess, "Popen", lambda cmd, **k: ran.append(cmd))
    u = updates.Updates(Config(tmp_path / "home"), mine="1.0.19", app=app)
    u.on, u.web, u.ran, u.left = True, web, ran, []
    u.leave = lambda: u.left.append(1)
    return u


def test_waits_for_a_quiet_moment_then_installs(up):
    busy = [True]
    up.busy = lambda: busy[0]
    up.used = 0
    assert up.go() == "waits" and up.go(now=True) == "waits" and up.found == "1.0.30" and not up.ran     # never in the middle of a list
    busy[0], up.used = False, time.time()
    assert up.go() == "waits" and not up.ran                                                             # somebody is using it
    up.used = 0
    assert up.go() == "installs" and up.left
    keep = up.cfg.home / "previous"
    helper, what, installer, version, _, app = up.ran[0]
    assert helper == str(keep / updates.HELPER) and what == "install" and version == "1.0.30" and app == str(up.app)
    assert open(installer, "rb").read() == BODY and (keep / "_internal/lib").exists() and not (keep / "SkipTrace.exe").exists()


def test_a_wrong_download_is_thrown_away(up):
    up.web["body"], up.used = b"something else", 0
    assert up.go() == "failed" and not up.ran and not list((up.cfg.home / "update").iterdir())


def test_a_version_that_did_not_start_is_left_alone(up):
    (up.cfg.home / "update").mkdir()
    (up.cfg.home / "update/bad.json").write_text(json.dumps(["1.0.30"]))
    up.used = 0
    assert up.go() == "bad" and not up.ran
    up.web["answer"] = answer("1.0.31")
    assert up.go() == "installs"


def test_off_for_a_copy_of_the_code(tmp_path):
    u = updates.Updates(Config(tmp_path))
    assert not u.on and u.go(now=True) == "off"
