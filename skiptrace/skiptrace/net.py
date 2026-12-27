"""One polite HTTP client for every source: a gap between requests to the same host, a few retries, and it stops when a site says stop.

It also is the lock on the money: with a gate set, a request to a host that is not on the list of free sources is refused here, before anything is sent."""
from __future__ import annotations

import json
import random
import threading
import time
import urllib.parse

import httpx

from . import __version__

UA = f"SkipTraceEngine/{__version__} (public property records lookup)"


class SourceError(Exception):
    """kind: blocked | limited | down | bad"""
    def __init__(self, kind: str, message: str):
        super().__init__(message)
        self.kind = kind


OFF = 120                                      # seconds a host is left alone after it did not even pick up


class Client:
    def __init__(self, gap: float = 0.4, timeout: float = 40, per_host: int = 2, transport=None):
        self.gap, self.gaps = gap, {}
        self.gate = None                       # gate(host) -> why it may not be asked, or ''. Without one everything may be asked (the tools)
        self._off: dict[str, float] = {}
        self._next: dict[str, float] = {}
        self._pause: dict[str, float] = {}
        self._sem: dict[str, threading.Semaphore] = {}
        self._per_host = per_host
        self._lock, self._from = threading.Lock(), threading.local()
        self.count = 0
        self.http = httpx.Client(timeout=httpx.Timeout(timeout, connect=min(8, timeout)), follow_redirects=True, headers={"User-Agent": UA}, transport=transport, event_hooks={"request": [self._pass]})

    def set_gap(self, host: str, gap: float):
        self.gaps[host] = max(gap, self.gaps.get(host, 0))

    def many(self, host: str, at_once: int):
        """A store that is made for it takes several requests side by side and needs no gap between them."""
        self.gaps[host] = 0
        self._sem[host] = threading.Semaphore(at_once)

    def _pass(self, req: httpx.Request):
        """Every request goes through here, the ones a site sends us on to as well."""
        if self.gate and (why := self.gate(req.url.netloc.decode().lower(), getattr(self._from, "host", ""))):
            raise SourceError("blocked", why)

    def _slot(self, host: str):
        with self._lock:
            if self._off.get(host, 0) > time.time():
                raise SourceError("down", f"{host} did not answer a moment ago, so it is not asked again right away")
            if self._pause.get(host, 0) > time.time() + 90:
                raise SourceError("limited", f"{host} asked us to slow down. It is left alone until {time.strftime('%H:%M', time.localtime(self._pause[host]))}")
            at = max(time.time(), self._next.get(host, 0), self._pause.get(host, 0))
            self._next[host] = at + self.gaps.get(host, self.gap)
            sem = self._sem.setdefault(host, threading.Semaphore(self._per_host))
        time.sleep(max(0, at - time.time()))
        return sem

    def request(self, method: str, url: str, *, params=None, data=None, body=None, headers=None, tries: int = 3, timeout=None, into=None) -> httpx.Response:
        """into: an open file that takes the answer as it comes in. For lists too large for the memory of a small computer. body: the question as JSON."""
        host = urllib.parse.urlparse(url).netloc.lower()
        how = {"params": params, "data": data, "headers": headers, **({"json": body} if body is not None else {}), **({"timeout": httpx.Timeout(timeout, connect=8)} if timeout else {})}
        self._from.host = host
        last = None
        for n in range(tries):
            sem = self._slot(host)
            try:
                with sem:
                    self.count += 1
                    if into is None:
                        r = self.http.request(method, url, **how)
                    else:
                        with self.http.stream(method, url, **how) as r:
                            into.seek(0)
                            into.truncate()                    # what a try that broke off has left
                            for b in r.iter_bytes():
                                into.write(b)
            except httpx.HTTPError as e:
                last = SourceError("down", f"{host}: {type(e).__name__}")
                if isinstance(e, (httpx.ConnectTimeout, httpx.ConnectError)) and n:          # twice nobody at home: the other lists on this host need not wait for it too
                    with self._lock:
                        self._off[host] = time.time() + OFF
                    break
                if isinstance(e, httpx.TimeoutException) and n:                             # it takes the question and never answers: a third wait would not help either
                    break
            else:
                if r.status_code < 400:
                    return r
                if r.status_code in (401, 403):
                    raise SourceError("blocked", f"{host} does not allow this request ({r.status_code})")
                if r.status_code == 429 or r.status_code == 503 and r.headers.get("retry-after"):
                    wait = r.headers.get("retry-after", "")
                    wait = int(wait) if wait.isdigit() else 30 * (n + 1)
                    with self._lock:
                        self._pause[host] = time.time() + wait
                    last = SourceError("limited", f"{host} asked us to slow down")
                elif r.status_code >= 500:
                    last = SourceError("down", f"{host} answered {r.status_code}")
                else:
                    raise SourceError("bad", f"{host} answered {r.status_code}")
            if n + 1 < tries:
                time.sleep(min(20, 1.5 * 2 ** n + random.random()))
        raise last

    def json(self, url: str, params=None, **kw):
        long = params and sum(len(str(v)) for v in params.values()) > 1500
        r = self.request("POST" if long or kw.get("body") is not None else "GET", url, **({"data": params} if long else {"params": params}), **kw)
        try:
            j = r.json()
        except (json.JSONDecodeError, UnicodeDecodeError):
            raise SourceError("bad", f"{urllib.parse.urlparse(url).netloc} did not answer with data") from None
        if isinstance(j, dict) and isinstance(j.get("error"), dict):
            e = j["error"]
            code = e.get("code")
            raise SourceError("blocked" if code in (401, 403, 498, 499) else "limited" if code == 429 else "bad", str(e.get("message") or "error")[:200] + (" " + str(e["details"][0])[:150] if e.get("details") else ""))
        if isinstance(j, dict) and j.get("status") == "error" and "messages" in j:                  # a map server whose machines are off says so in a good answer. That is not "nothing found"
            raise SourceError("down", f"{urllib.parse.urlparse(url).netloc}: " + str((j["messages"] or ["error"])[0])[:160])
        return j
