"""python -m skiptrace [run | open | pair | check | nc COUNTY | install (used by updates)]"""
from __future__ import annotations

import logging
import logging.handlers
import socket
import sys
import threading
import time
import webbrowser

from . import __version__
from .config import Config


def running(port: int) -> bool:
    with socket.socket() as s:
        s.settimeout(1)
        return s.connect_ex(("127.0.0.1", port)) == 0


def main():
    what = sys.argv[1] if len(sys.argv) > 1 else "run"
    cfg = Config()
    h = logging.handlers.RotatingFileHandler(cfg.home / "skiptrace.log", maxBytes=3_000_000, backupCount=3, encoding="utf-8")
    logging.basicConfig(level=logging.INFO, handlers=[h] + ([logging.StreamHandler()] if sys.stderr else []), format="%(asctime)s %(levelname)s %(name)s %(message)s")
    logging.getLogger("httpx").setLevel(logging.WARNING)                 # its lines hold full addresses of requests, which hold names
    link = f"{cfg.crm_page}#st={cfg.port}-{cfg.token}"
    if what == "pair":                                                   # opens the CRM once with the pairing code, the page keeps it
        webbrowser.open(link)
        return
    if what == "pair-link":                                              # for a computer without a browser, such as a container
        print(link)
        return
    if what == "install":                                                # this is the copy of the old version that puts the new one in place
        from .updates import install
        sys.exit(0 if install(cfg, *sys.argv[2:6]) else 1)
    if what in ("open", "run") and running(cfg.port):                    # one is enough: two would work on the same list
        logging.info("already running")
        if what == "open":
            webbrowser.open(link)
        return
    if what == "check":
        from .engine import Engine
        e = Engine(cfg)
        for c in e.reg.usable("entity", "contacts", "transfers", "tax"):
            r = e.reg.check(c.key)
            print(("ok     " if r["ok"] else "FAILED ") + c.name + ("" if r["ok"] else ": " + r["error"]))
        return
    if what == "nc":
        from .engine import Engine
        n = Engine(cfg).reg.get("nc-voters").load(" ".join(sys.argv[2:]), lambda k: print(f"{k:,}", end="\r"))
        print(f"{n:,} people loaded")
        return
    import uvicorn
    from .api import create_app
    logging.info("SkipTrace engine %s on http://%s:%s", __version__, cfg.host, cfg.port)
    if what == "open":
        def show():
            for _ in range(240):
                if running(cfg.port):
                    webbrowser.open(link)
                    return
                time.sleep(0.25)
        threading.Thread(target=show, daemon=True).start()
    try:
        app = create_app(cfg)
        server = uvicorn.Server(uvicorn.Config(app, host=cfg.host, port=cfg.port, log_config=None, access_log=False, timeout_graceful_shutdown=20))
        app.state.updates.leave = lambda: setattr(server, "should_exit", True)
        server.run()
    except Exception:
        logging.exception("the program stopped")
        raise


if __name__ == "__main__":
    main()
