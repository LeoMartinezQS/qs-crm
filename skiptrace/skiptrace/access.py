"""Who is asking. Three locks: the request comes from this computer's own CRM page, it carries this engine's pairing code, and the CRM itself says
the person's key is good and what they may do. No password and no CRM key is ever stored here."""
from __future__ import annotations

import hashlib
import hmac
import secrets
import threading
import time

from fastapi import HTTPException, Request

from .review import CrmError, crm_call

LEVEL = {"viewer": 1, "researcher": 2, "reviewer": 3, "admin": 4}
FROM_CRM = {"owner": "admin", "manager": "reviewer", "maker": "researcher", "viewer": "viewer"}
KEEP = 600


class Access:
    def __init__(self, cfg, ask=None):
        self.cfg, self.ask = cfg, ask or (lambda key: crm_call(cfg.crm_api, key, "stWho", [], timeout=30))
        self.salt, self.known, self.bad, self._lock = secrets.token_bytes(16), {}, {}, threading.Lock()

    def _print(self, key: str) -> str:
        return hmac.new(self.salt, key.encode(), hashlib.sha256).hexdigest()

    def who(self, key: str) -> dict:
        h = self._print(key)
        with self._lock:
            hit = self.known.get(h)
            if hit and hit["until"] > time.time():
                return hit
            tries = [t for t in self.bad.get("t", []) if t > time.time() - 60]
            if len(tries) >= 10:
                raise HTTPException(429, "Too many wrong keys. Wait a minute.")
        try:
            r = self.ask(key)
        except CrmError as e:
            if "did not answer" in str(e):
                raise HTTPException(503, "The CRM did not answer, so your access can't be checked right now.") from None
            with self._lock:
                self.bad["t"] = tries + [time.time()]
            raise HTTPException(401, "The CRM does not know this key.") from None
        role = FROM_CRM.get(str(r.get("role")), "")
        if not role:
            raise HTTPException(403, "Your CRM access does not include skip tracing.")
        me = {"name": r.get("name") or ("CRM owner" if role == "admin" else "Team member"), "role": role, "level": LEVEL[role], "until": time.time() + KEEP}
        with self._lock:
            self.known[h] = me
        return me

    def need(self, role: str):
        def check(request: Request) -> dict:
            if not hmac.compare_digest(request.headers.get("x-token", ""), self.cfg.token):
                raise HTTPException(401, "This page is not connected to the skip trace engine on this computer.")
            key = request.headers.get("x-crm-key", "")
            if not key or len(key) > 300:
                raise HTTPException(401, "Sign in to the CRM first.")
            me = self.who(key)
            if me["level"] < LEVEL[role]:
                raise HTTPException(403, "Your access does not include this. It needs: " + role)
            return {**me, "key": key}
        return check
