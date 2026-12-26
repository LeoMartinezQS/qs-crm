"""Where the engine keeps its things and how it may be reached. Everything can be changed with an ST_ setting in the environment."""
from __future__ import annotations

import json
import os
import secrets
import sys
from pathlib import Path

CRM_API = "https://script.google.com/macros/s/AKfycbyLiQMQ37qn7eR8nMDLAYPHvBzov_Wh6rY7MtLeNdhAWou9hW6WJOesjPCapwjnGJr3YQ/exec"
CRM_PAGE = "https://leomartinezqs.github.io/qs-crm/"
UPDATE_PAGE = "https://api.github.com/repos/LeoMartinezQS/qs-crm/releases/tags/skiptrace"
UPDATE_FILES = "https://github.com/LeoMartinezQS/qs-crm/releases/download/skiptrace/"


def home() -> Path:
    if os.getenv("ST_HOME"):
        return Path(os.environ["ST_HOME"])
    if sys.platform == "win32":
        return Path(os.environ.get("LOCALAPPDATA", Path.home())) / "QuickSell SkipTrace"
    return Path.home() / ".quicksell-skiptrace"


class Config:
    def __init__(self, folder: Path | str | None = None, **over):
        self.home = Path(folder) if folder else home()
        self.home.mkdir(parents=True, exist_ok=True)
        f = self.home / "config.json"
        saved = json.loads(f.read_text()) if f.exists() else {}
        if not saved.get("token"):
            saved["token"] = secrets.token_hex(24)
            f.write_text(json.dumps(saved, indent=1))
            try:
                f.chmod(0o600)
            except OSError:
                pass
        get = lambda k, d: over.get(k, os.getenv("ST_" + k.upper(), saved.get(k, d)))
        self.token = str(get("token", ""))                        # proves the CRM page was opened from this computer
        self.host, self.port = str(get("host", "127.0.0.1")), int(get("port", 47831))
        file = lambda name: "sqlite:///" + str(self.home / name).replace("\\", "/")
        self.db = str(get("db", file("skiptrace.db")))
        self.lists = str(get("lists", file("lists.db")))           # the public lists that take minutes to load. They can all be fetched again
        self.long = str(get("long", "1")) not in ("0", "", "False")                # 0: those lists are not fetched
        self.crm_api, self.crm_page = str(get("crm_api", CRM_API)), str(get("crm_page", CRM_PAGE))
        self.origins = [x for x in str(get("origins", "https://leomartinezqs.github.io")).split(",") if x]
        self.hosts = [x for x in str(get("hosts", f"127.0.0.1:{self.port},localhost:{self.port}")).split(",") if x]
        self.workers = int(get("workers", 12))
        self.updates = str(get("updates", "1")) not in ("0", "", "False")          # 0: the installed program does not update itself
        self.update_page, self.update_files = str(get("update_page", UPDATE_PAGE)), str(get("update_files", UPDATE_FILES))
        self.contact = str(get("contact", ""))                    # some official sites (SEC) want a contact address from programs that read them


def data_file(name: str) -> Path:
    packed = getattr(sys, "_MEIPASS", "")
    return (Path(packed) if packed else Path(__file__).resolve().parent.parent) / "data" / name
