"""On Windows: the installed program finds a newer version by itself and puts it in place, then meets a broken one and goes back.

    python tests/update.py FOLDER_FOR_INSTALLERS NUMBER_OF_THIS_VERSION"""
import hashlib
import json
import os
import shutil
import subprocess
import sys
import tempfile
import threading
import time
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent.parent
FILE, WEB, CRM, PORT, KEY = "QuickSellSkipTraceSetup.exe", 47993, 47994, 47933, "a" * 32
APP = Path(os.environ["LOCALAPPDATA"]) / "Programs/QuickSell SkipTrace"
now = {"version": "", "file": b""}


class Release(BaseHTTPRequestHandler):
    def do_GET(self):
        body = now["file"] if self.path.endswith(".exe") else json.dumps({"name": "QuickSell SkipTrace " + now["version"], "assets": [{"name": FILE, "digest": "sha256:" + hashlib.sha256(now["file"]).hexdigest(), "browser_download_url": f"http://127.0.0.1:{WEB}/files/{FILE}"}]}).encode()
        self.send_response(200)
        self.send_header("content-length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, *a):
        pass


def installer(out: Path, version: str, broken=False) -> bytes:
    app = Path(tempfile.mkdtemp()) / "app"
    shutil.copytree(ROOT / "skiptrace/dist/SkipTrace", app)
    (app / "_internal/data/version.txt").write_text(version)
    if broken:
        (app / "_internal/base_library.zip").unlink()
    to = out.resolve() / version
    subprocess.run([str(Path(os.environ["ProgramFiles(x86)"]) / "Inno Setup 6/ISCC.exe"), "/Q", f"/DApp={app}", f"/DVersion={version}", f"/O{to}", str(ROOT / "skiptrace/installer/setup.iss")], check=True)
    return (to / FILE).read_bytes()


def version() -> str:
    try:
        return json.loads(urllib.request.urlopen(f"http://127.0.0.1:{PORT}/health", timeout=3).read())["version"]
    except OSError:
        return ""


def until(what, seconds: int, text: str):
    t = time.time()
    while not what():
        assert time.time() - t < seconds, "not in time: " + text
        time.sleep(2)
    print(f"{text}: {time.time() - t:.0f} s", flush=True)


def main(out: Path, n: int):
    v = [f"1.0.{n + i}" for i in range(3)]
    tmp = Path(tempfile.mkdtemp())
    (tmp / "leads.json").write_text("[]")
    now.update(version=v[0], file=b"none")
    threading.Thread(target=ThreadingHTTPServer(("127.0.0.1", WEB), Release).serve_forever, daemon=True).start()
    fake = subprocess.Popen(["node", str(ROOT / "tests/skiptrace-fake.js"), str(CRM), str(tmp / "leads.json")])
    home = tmp / "home"
    env = {**os.environ, "ST_HOME": str(home), "ST_PORT": str(PORT), "ST_CRM_API": f"http://127.0.0.1:{CRM}/exec", "ST_ORIGINS": f"http://127.0.0.1:{CRM}",
           "ST_UPDATE_PAGE": f"http://127.0.0.1:{WEB}/release", "ST_UPDATE_FILES": f"http://127.0.0.1:{WEB}/files/", "ST_LONG": "0"}

    def ask(path, body=None):
        h = {"x-token": json.loads((home / "config.json").read_text())["token"], "x-crm-key": KEY, "origin": f"http://127.0.0.1:{CRM}", "content-type": "application/json"}
        return json.loads(urllib.request.urlopen(urllib.request.Request(f"http://127.0.0.1:{PORT}{path}", None if body is None else json.dumps(body).encode(), h), timeout=300).read())
    try:
        good = installer(out, v[1])
        subprocess.Popen([str(APP / "SkipTrace.exe"), "run"], env=env)
        until(lambda: version() == v[0], 120, f"{v[0]} runs")
        token = (home / "config.json").read_text()
        ask("/blocked", {"kind": "email", "value": "stay@example.com", "reason": "asked"})
        now.update(version=v[1], file=good)
        until(lambda: version() == v[1], 600, f"{v[1]} put itself in place, nobody touched anything")
        assert (home / "config.json").read_text() == token and "stay@example.com" in json.dumps(ask("/blocked")), "something was lost"
        assert ask("/updates", {})["said"] == "newest"

        now.update(version=v[2], file=installer(out, v[2], broken=True))
        assert ask("/updates", {})["said"] == "installs"
        until(lambda: version() == "", 60, "the program closed for the broken one")
        until(lambda: version() == v[1], 500, f"{v[2]} did not start, {v[1]} came back")
        assert v[2] in (home / "update/bad.json").read_text() and "stay@example.com" in json.dumps(ask("/blocked"))
        print("all good")
    finally:
        log = home / "skiptrace.log"
        print(log.read_text(encoding="utf-8", errors="replace")[-2500:] if log.exists() else "no log")
        subprocess.run(["taskkill", "/IM", "SkipTrace.exe", "/F"], capture_output=True)
        fake.kill()


if __name__ == "__main__":
    main(Path(sys.argv[1]), int(sys.argv[2]))
