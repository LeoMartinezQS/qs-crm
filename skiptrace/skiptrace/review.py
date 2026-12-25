"""What a person decides about each proposed change, and carrying only the approved ones over to the CRM."""
from __future__ import annotations

import httpx
from sqlalchemy import select

from . import audit
from .db import Change, Match, Property, Review, now, sha

ACTIONS = {"approve": "approved", "reject": "rejected", "wrong": "wrong", "research": "research", "conflict": "conflict", "reopen": "open"}


class Reviews:
    def __init__(self, engine):
        self.e, self.db = engine, engine.db

    def decide(self, ids: list[int], action: str, by: str, note: str = "") -> list[dict]:
        """approve | reject | wrong | research | conflict | reopen, on one field or on all fields of a result."""
        if action not in ACTIONS:
            raise ValueError("Unknown action")
        out, again = [], set()
        with self.e._write, self.db() as s:
            for r in s.scalars(select(Review).where(Review.id.in_(ids))).all():
                if r.state in ("applied", "superseded"):
                    out.append({"id": r.id, "state": r.state, "error": "already in the CRM" if r.state == "applied" else "replaced by a newer result"})
                    continue
                r.state, r.by, r.decided, r.note = ACTIONS[action], by, "" if action == "reopen" else now(), note[:500]
                out.append({"id": r.id, "state": r.state})
                if action in ("wrong", "research"):
                    again.add(r.property_id)
                if action in ("wrong", "conflict") and r.field in ("owner", "phone", "email"):
                    p = s.get(Property, r.property_id)
                    m = s.scalar(select(Match).where(Match.property_id == p.id, Match.left == (p.owner or p.line)[:300], Match.right == r.new[:300], Match.method == "reviewer"))
                    if not m:
                        m = Match(property_id=p.id, left=(p.owner or p.line)[:300], right=r.new[:300], method="reviewer")
                        s.add(m)
                    m.decision, m.why, m.ruled_by, m.at, m.score = "different" if action == "wrong" else "review", [note or ("marked wrong by a reviewer" if action == "wrong" else "identity conflict flagged by a reviewer")], by, now(), 0
            s.commit()
        for x in out:
            audit.log(self.db, by, "review: " + action, x["id"], state=x["state"], note=note[:200])
        return out if not again else [{**x, "research": sorted(again)} for x in out]

    def result(self, prop_id: int) -> list[int]:
        with self.db() as s:
            return list(s.scalars(select(Review.id).where(Review.property_id == prop_id, Review.state.in_(("open", "research", "conflict")))))

    # ------------------------------------------------------------- to the CRM
    def _ready(self, s, ids):
        q = select(Review).where(Review.state == "approved")
        return s.scalars((q.where(Review.id.in_(ids)) if ids else q).order_by(Review.lead_id, Review.id).limit(200)).all()

    @staticmethod
    def _op(r: Review) -> dict:
        return {"op": r.op, "lead": r.lead_id, "field": r.field, "old": r.old, "new": r.new, "score": r.score, "band": r.band, "source": r.source, "url": r.source_url, "found": r.found, "by": r.by}

    def preview(self, ids: list[int] | None = None) -> dict:
        """The last look before anything is written. The confirm word fits this exact list and nothing else."""
        with self.db() as s:
            rows = self._ready(s, ids)
            ops = [self._op(r) for r in rows]
            line = {r.property_id: s.get(Property, r.property_id).line for r in rows}
            return {"changes": [{**o, "id": r.id, "address": line[r.property_id]} for o, r in zip(ops, rows)], "confirm": sha(ops)[:24] if ops else ""}

    def apply(self, ids: list[int], confirm: str, key: str, by: str, call=None) -> dict:
        """call(fn, args) sends to the CRM. The CRM checks each old value again and answers per change: applied, already, conflict or failed."""
        with self.db() as s:
            rows = self._ready(s, ids)
            ops = [self._op(r) for r in rows]
        if not ops or sha(ops)[:24] != confirm:
            raise ValueError("The list changed since it was shown. Look at it again.")
        audit.log(self.db, by, "sending to the CRM", confirm, changes=len(ops))
        try:
            ans = (call or self.crm(key))("stApply", [ops])
        except CrmError as e:
            audit.log(self.db, by, "CRM did not take it", confirm, error=str(e)[:200])
            raise
        by_op, out = {x["op"]: x for x in ans.get("results", [])}, []
        with self.e._write, self.db() as s:
            for r in s.scalars(select(Review).where(Review.id.in_([r.id for r in rows]))).all():
                x = by_op.get(r.op) or {"result": "failed", "message": "the CRM gave no answer for it"}
                c = s.scalar(select(Change).where(Change.op == r.op)) or Change(review_id=r.id, op=r.op)
                if x["result"] == "already" and c.id and c.result == "applied":
                    pass
                else:
                    c.lead_id, c.field, c.before, c.after, c.result, c.message, c.by, c.at = r.lead_id, r.field, str(x.get("before", r.old))[:1000], str(x.get("after", r.new))[:1000], x["result"], x.get("message", "")[:300], by, now()
                    s.add(c)
                if x["result"] in ("applied", "already"):
                    r.state = "applied"
                elif x["result"] == "conflict":
                    r.state, r.old, r.note = "open", str(x.get("before", ""))[:1000], "The CRM changed since you approved it. Check the value there now, then decide again."
                else:
                    r.note = x.get("message", "")[:500]
                out.append({"id": r.id, "field": r.field, "lead": r.lead_id, "result": x["result"], "message": x.get("message", ""), "before": x.get("before", r.old), "after": x.get("after", "")})
            s.commit()
        n = {k: sum(o["result"] == k for o in out) for k in ("applied", "already", "conflict", "failed")}
        audit.log(self.db, by, "CRM updated", confirm, **n)
        return {"results": out, "counts": n}

    def crm(self, key: str):
        return lambda fn, args: crm_call(self.e.cfg.crm_api, key, fn, args)


class CrmError(Exception):
    pass


def crm_call(url: str, key: str, fn: str, args: list, timeout=60):
    """The CRM's own door: the same call its page makes, with the key of the person who is signed in."""
    import json
    try:
        r = httpx.post(url, content=json.dumps({"k": key, "fn": fn, "args": args}), headers={"Content-Type": "text/plain;charset=utf-8"}, timeout=timeout, follow_redirects=True)
        j = r.json()
    except (httpx.HTTPError, ValueError) as e:
        raise CrmError(f"The CRM did not answer ({type(e).__name__})") from e
    if isinstance(j, dict) and (j.get("ok") is False or j.get("error")):
        raise CrmError(str(j.get("error") or "The CRM refused it"))
    return j.get("data", j.get("result", j)) if isinstance(j, dict) else j
