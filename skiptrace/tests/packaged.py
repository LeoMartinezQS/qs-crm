"""Tries the program the way it is installed, from outside, with the CRM backend faked by tests/skiptrace-fake.js.

    python tests/packaged.py COMMAND...        the program and its words, for example: SkipTrace.exe run

One home is looked up at the live source: Philadelphia's city hall, owned by the city. And the open map of businesses is read."""
import io
import json
import os
import socket
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent.parent
WEB, PORT, KEY = 47991, 47931, "a" * 32


def main(cmd):
    tmp = Path(tempfile.mkdtemp())
    (tmp / "leads.json").write_text("[]")
    fake, t = subprocess.Popen(["node", str(ROOT / "tests/skiptrace-fake.js"), str(WEB), str(tmp / "leads.json")]), time.time()
    while True:                                                                      # Node can take longer to start than the program, which asks the CRM who is there right away
        try:
            socket.create_connection(("127.0.0.1", WEB), 2).close()
            print(f"the CRM's stand-in is up after {time.time() - t:.0f} s")
            break
        except OSError:
            assert fake.poll() is None and time.time() - t < 120, "the CRM's stand-in did not start"
            time.sleep(0.3)
    env = {**os.environ, "ST_HOME": str(tmp / "home"), "ST_PORT": str(PORT), "ST_CRM_API": f"http://127.0.0.1:{WEB}/exec", "ST_ORIGINS": f"http://127.0.0.1:{WEB}", "ST_LONG": "0"}

    def start():
        p, t = subprocess.Popen(cmd, env=env), time.time()
        while True:
            try:
                urllib.request.urlopen(f"http://127.0.0.1:{PORT}/health", timeout=2)
                print(f"started in {time.time() - t:.0f} s")
                return p
            except OSError:
                assert p.poll() is None and time.time() - t < 120, "did not start"
                time.sleep(0.5)

    def ask(path, body=None, form=None, raw=False, key=KEY):
        h = {"x-token": token, "x-crm-key": key, "origin": f"http://127.0.0.1:{WEB}"}
        data = None
        if form:
            h["content-type"] = "multipart/form-data; boundary=XX"
            data = b"".join(b'--XX\r\nContent-Disposition: form-data; name="%s"%s\r\n\r\n%s\r\n' % (k.encode(), (b'; filename="%s"' % v[0].encode()) if isinstance(v, tuple) else b"", v[1] if isinstance(v, tuple) else v.encode()) for k, v in form.items()) + b"--XX--\r\n"
        elif body is not None:
            h["content-type"], data = "application/json", json.dumps(body).encode()
        r = urllib.request.urlopen(urllib.request.Request(f"http://127.0.0.1:{PORT}{path}", data, h), timeout=120).read()
        return r if raw else json.loads(r)
    p = start()
    try:
        token = json.loads((tmp / "home/config.json").read_text())["token"]
        assert ask("/me")["role"] == "admin"
        for bad in (dict(key="b" * 32),):
            try:
                ask("/me", **bad)
                raise AssertionError("a wrong key got in")
            except urllib.error.HTTPError as e:
                assert e.code in (401, 403), e.code
        r = ask("/check/phone?value=2024561111")                                    # the White House, on its own website
        assert r["ok"] and r["type"] == "landline or internet phone", r              # the US number table is in the package
        cov = ask("/coverage")
        print("coverage", json.dumps(cov)[:200])
        qa = ask("/qa")
        assert len(qa["benchmarks"]) >= 3 and len(qa["defects"]) >= 10 and qa["log"]["ok"]
        r = ask("/lookup", {"address": "1400 John F Kennedy Blvd", "city": "Philadelphia", "state": "PA", "zip": "19107"})
        print("city hall, live:", r.get("outcome"), "| owner:", r.get("owner"), "| notes:", r.get("notes"), r.get("errors"))
        assert ask("/duplicates") is not None                                       # Splink and DuckDB are in the package
        r = ask(f"/sources/{next(x['id'] for x in ask('/sources?q=overture')['rows'] if x['key'] == 'us-openmap')}/check", {})
        print("the open map of businesses, live:", r)
        assert r["ok"] or "can't be read" not in r["error"]                         # DuckDB reads it from inside the package. A store that does not answer is no mistake of the program
        csv = "Address,City,State,Zip\n" + "\n".join(f"{i} Nowhere Test Rd,Tribune,KS,67879" for i in range(1, 31))
        j = ask("/jobs/preview", form={"file": ("homes.csv", csv.encode())})
        assert j, j
        print("list read:", json.dumps(j)[:160])
        second = subprocess.run(cmd, env=env, timeout=90)                           # a second start finds the first and leaves
        assert second.returncode == 0
        p.kill()
        p.wait()
        p = start()
        assert ask("/qa")["log"]["ok"] and any(ask("/history")["rows"])
        size = (tmp / "home/skiptrace.log").stat().st_size
        assert KEY not in (tmp / "home/skiptrace.log").read_text(encoding="utf-8", errors="replace"), "the CRM key is in the log"
        print(f"all good, log {size} bytes")
    finally:
        p.kill()
        fake.kill()
        log = tmp / "home/skiptrace.log"
        if log.exists():
            print(log.read_text(encoding="utf-8", errors="replace")[-1500:])


if __name__ == "__main__":
    main(sys.argv[1:])
