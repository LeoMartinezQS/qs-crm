"""A log nobody can quietly change: every line carries the fingerprint of the line before it."""
from __future__ import annotations

import threading

from sqlalchemy import select

from .db import Audit, now, sha

_lock = threading.Lock()


def _print(prev: str, a) -> str:
    return sha([prev, a.at, a.who, a.what, a.on, a.detail])


def log(db, who: str, what: str, on: str = "", **detail):
    """Its own short transaction, so the chain has one writer at a time."""
    with _lock, db() as s:
        last = s.scalars(select(Audit).order_by(Audit.id.desc()).limit(1).with_for_update()).first()
        a = Audit(at=now(), who=who[:80], what=what[:60], on=str(on)[:120], detail=detail, prev=last.hash if last else "")
        a.hash = _print(a.prev, a)
        s.add(a)
        s.commit()


def verify(db) -> dict:
    with db() as s:
        prev, n = "", 0
        for a in s.scalars(select(Audit).order_by(Audit.id)).yield_per(1000):
            if a.prev != prev or a.hash != _print(prev, a):
                return {"ok": False, "lines": n, "broken_at": a.id, "at": a.at}
            prev, n = a.hash, n + 1
    return {"ok": True, "lines": n}
