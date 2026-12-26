"""New versions of the installed program put themselves in place.

Only from this program's own releases, and only a file with the fingerprint GitHub lists for it. It waits until no list runs and nobody has used the program for a few minutes.
A copy of the old version does the work while the program is closed, and puts itself back when the new version does not start."""
from __future__ import annotations

import hashlib
import json
import logging
import os
import re
import shutil
import subprocess
import sys
import threading
import time
import urllib.request
from pathlib import Path

import httpx

from . import __version__

log = logging.getLogger("skiptrace.updates")
FILE = "QuickSellSkipTraceSetup.exe"
HELPER = "SkipTraceUpdate.exe"                   # not SkipTrace.exe: the installer closes every program of that name
FIRST, EVERY, QUIET = 60, 3600, 180              # seconds


def number(text: str) -> tuple:
    m = re.fullmatch(r"(\d+)\.(\d+)\.(\d+)", text or "")
    return tuple(map(int, m.groups())) if m else ()


def read(answer: dict, mine: str, files: str) -> dict | None:
    """The newer version in GitHub's answer, or None. Raises ValueError when something about it is not right."""
    m = re.search(r"(\d+\.\d+\.\d+)$", str(answer.get("name", "")))
    if not m or number(m[1]) <= number(mine):
        return None
    a = next((x for x in answer.get("assets", []) if x.get("name") == FILE), None)
    if not a:
        raise ValueError("the new version has no installer yet")
    d = re.fullmatch(r"sha256:([0-9a-f]{64})", str(a.get("digest", "")))
    if not d or a.get("browser_download_url") != files + FILE:
        raise ValueError("the new version is not from this program's own releases")
    return {"version": m[1], "url": a["browser_download_url"], "sha256": d[1]}


class Updates:
    def __init__(self, cfg, busy=lambda: False, leave=lambda: None, mine: str = __version__, app: Path | None = None):
        """busy: a list is running. leave: closes this program."""
        self.cfg, self.busy, self.leave, self.mine = cfg, busy, leave, mine
        self.app = app or Path(sys.executable).parent
        self.on = bool(cfg.updates and sys.platform == "win32" and getattr(sys, "frozen", False) and mine != "1.0.0")
        self.used, self.found, self.said, self.checked = time.time(), "", "", ""
        self._one, self._stop = threading.Lock(), threading.Event()

    # ---------------------------------------------------------------- finding
    def look(self) -> dict | None:
        r = httpx.get(self.cfg.update_page, timeout=30, follow_redirects=True, headers={"User-Agent": "QuickSellSkipTrace"})
        r.raise_for_status()
        new = read(r.json(), self.mine, self.cfg.update_files)
        self.found, self.checked = new["version"] if new else "", time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
        return new

    def fetch(self, new: dict) -> Path:
        to = self.cfg.home / "update"
        to.mkdir(exist_ok=True)
        path = to / f"{new['version']}-{FILE}"
        for old in to.glob("*.exe*"):
            if old != path:
                old.unlink()
        if path.exists() and self._hash(path) == new["sha256"]:
            return path
        part = path.with_suffix(".part")
        with httpx.stream("GET", new["url"], timeout=60, follow_redirects=True, headers={"User-Agent": "QuickSellSkipTrace"}) as r, part.open("wb") as f:
            r.raise_for_status()
            for b in r.iter_bytes(1 << 20):
                f.write(b)
        if self._hash(part) != new["sha256"]:
            part.unlink()
            raise ValueError("the download is not the file GitHub lists")
        part.replace(path)
        return path

    @staticmethod
    def _hash(p: Path) -> str:
        with p.open("rb") as f:
            return hashlib.file_digest(f, "sha256").hexdigest()

    def bad(self) -> list:
        """Versions that did not start here. They are not tried again."""
        f = self.cfg.home / "update" / "bad.json"
        try:
            return json.loads(f.read_text()) if f.exists() else []
        except ValueError:
            return []

    # ---------------------------------------------------------------- putting in place
    def go(self, now=False) -> str:
        """Checks, and installs when there is something new. now: somebody pressed the button, so only a running list makes it wait. Gives back what happened, in words."""
        if not self.on:
            return "off"
        with self._one:
            try:
                new = self.look()
                if not new:
                    self.said = "newest"
                elif new["version"] in self.bad() and not now:
                    self.said = "bad"
                elif self.busy() or not now and time.time() - self.used < QUIET:
                    self.said = "waits"
                else:
                    path = self.fetch(new)
                    if self.busy():
                        self.said = "waits"
                    else:
                        self._hand_over(path, new["version"])
                        self.said = "installs"
            except (httpx.HTTPError, OSError, ValueError) as x:
                log.warning("no update: %s", x)
                self.said = "failed"
            return self.said

    def _hand_over(self, installer: Path, version: str):
        keep = self.cfg.home / "previous"
        shutil.rmtree(keep, ignore_errors=True)
        shutil.copytree(self.app, keep)
        (keep / "SkipTrace.exe").rename(keep / HELPER)
        log.info("version %s goes in place of %s", version, self.mine)
        env = {**os.environ, "PYINSTALLER_RESET_ENVIRONMENT": "1"}
        subprocess.Popen([str(keep / HELPER), "install", str(installer), version, str(os.getpid()), str(self.app)], cwd=str(self.cfg.home), env=env, close_fds=True, creationflags=getattr(subprocess, "CREATE_NEW_PROCESS_GROUP", 0))
        self.leave()

    # ---------------------------------------------------------------- on its own
    def start(self):
        if self.on:
            threading.Thread(target=self._run, name="updates", daemon=True).start()

    def stop(self):
        self._stop.set()

    def _run(self):
        wait = FIRST
        while not self._stop.wait(wait):
            try:
                wait = 60 if self.go() == "waits" and self.found else EVERY
                while wait == 60 and (self.busy() or time.time() - self.used < QUIET):      # known to be there: ask GitHub again only when there is room for it
                    if self._stop.wait(30):
                        return
            except Exception:                                   # noqa: BLE001  an update must never take the program down
                log.exception("updates")
                wait = EVERY


# -------------------------------------------------------------------- in the copy
def opens(cfg, app: Path, version: str = "", seconds=120) -> bool:
    env = {**os.environ, "PYINSTALLER_RESET_ENVIRONMENT": "1"}
    p = subprocess.Popen([str(app / "SkipTrace.exe"), "run"], cwd=str(app), env=env, close_fds=True)
    end = time.time() + seconds
    while time.time() < end:
        try:
            with urllib.request.urlopen(f"http://127.0.0.1:{cfg.port}/health", timeout=3) as r:
                said = json.loads(r.read())["version"]
            return not version or said == version
        except (OSError, ValueError, KeyError):
            if p.poll() is not None:
                return False
            time.sleep(1)
    p.kill()
    return False


def close(pid: int, seconds=60):
    """Waits until the old program is gone."""
    import ctypes
    k = ctypes.windll.kernel32
    h = k.OpenProcess(0x00100001, False, pid)                   # wait for it, end it
    if h:
        if k.WaitForSingleObject(h, seconds * 1000):
            k.TerminateProcess(h, 1)
            k.WaitForSingleObject(h, 10000)
        k.CloseHandle(h)


def install(cfg, installer: str, version: str, pid: str, app: str) -> bool:
    """Runs in the copy of the old version."""
    app, wrong = Path(app), ""
    close(int(pid))
    try:
        code = subprocess.run([installer, "/VERYSILENT", "/SUPPRESSMSGBOXES", "/NORESTART"], timeout=600).returncode
        wrong = f"the installer stopped with code {code}" if code else ""
    except (OSError, subprocess.SubprocessError) as x:
        wrong = f"the installer did not run ({type(x).__name__})"
    if not wrong and opens(cfg, app, version):
        log.info("version %s is in place", version)
        Path(installer).unlink(missing_ok=True)
        return True
    log.error("version %s did not work: %s. The version before it comes back", version, wrong or "it did not start")
    f = cfg.home / "update" / "bad.json"
    f.write_text(json.dumps(sorted({*(json.loads(f.read_text()) if f.exists() else []), version})))
    subprocess.run(["taskkill", "/IM", "SkipTrace.exe", "/F"], capture_output=True)
    time.sleep(2)
    here = Path(sys.executable).parent
    shutil.rmtree(app / "_internal", ignore_errors=True)
    for x in here.rglob("*"):
        if x.is_file():
            t = app / x.relative_to(here)
            t = t.with_name("SkipTrace.exe") if x.name == HELPER else t
            t.parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(x, t)
    opens(cfg, app)
    return False
