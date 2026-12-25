"""python -m skiptrace [run | pair | check | nc COUNTY]"""
from __future__ import annotations

import logging
import logging.handlers
import sys
import webbrowser

from . import __version__
from .config import Config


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
    uvicorn.run(create_app(cfg), host=cfg.host, port=cfg.port, log_config=None, access_log=False)


if __name__ == "__main__":
    main()
