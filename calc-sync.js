/* One set of calculator numbers everywhere (Leo, Dec 27 2026: "They both need to reflect the same figures, any changes will reflect on the
   CRM"). What is typed in a lead's calculator, and the county record, tax bill and insurance estimate looked up for it, are saved in the
   CRM's Sheet (apps-script/CRM-backend-calc.gs). Every device and the Zillow Deal Assistant read them from there.
   This device keeps its own copy (qs_calc_<lead>), so the calculator works at once and without internet. What could not be saved yet waits
   in `wait` and goes out the next time. The latest change wins. */
(function () {
  'use strict';
  var STORE = 'qs_calc_sync', M = read(), timer = null, busy = false, pulling = null, pulled = 0, EVERY = 20000, LIMIT = 100;
  /* at: {lead: when its saved numbers were made}, wait: {lead: {n: 1, c: 1}} still to send, cs: {lead: which lookups are saved}, since: read up to here */
  function read() { var m = {}; try { m = JSON.parse(localStorage.getItem(STORE) || '{}') || {}; } catch (e) {} return { at: m.at || {}, wait: m.wait || {}, cs: m.cs || {}, since: +m.since || 0, first: !!m.first }; }
  /* Another tab of the CRM may have written since, so its marks are kept. */
  function keep() { try { localStorage.setItem(STORE, JSON.stringify(M)); } catch (e) {} }
  function numbers(id) { try { var r = localStorage.getItem('qs_calc_' + id); return r == null ? null : JSON.parse(r) || null; } catch (e) { return null; } }
  function put(id, n) { try { if (n) localStorage.setItem('qs_calc_' + id, JSON.stringify(n)); else localStorage.removeItem('qs_calc_' + id); } catch (e) {} }
  function idOf(L) { return String(L['Lead ID']); }
  function lead(id) { return CK.L && idOf(CK.L) === id ? CK.L : (S.allLeads || []).filter(function (l) { return idOf(l) === id; })[0] || null; }
  function on() { return document.visibilityState !== 'hidden' && !(window.PANEL && !PANEL.shown()); }

  /* ---- saving ---- */
  function changed(L) { if (!L || L.draft) return; mark(idOf(L), 'n'); clearTimeout(timer); timer = setTimeout(send, 700); say('Saving...'); }
  function mark(id, k) { if (!/^\d+$/.test(id)) return; (M.wait[id] = M.wait[id] || {})[k] = Date.now(); keep(); }
  /* What was looked up for the lead that is open, once per new answer */
  function costs(L) {
    if (!L || L.draft || !window.COSTS || !COSTS.pack) return; var p = COSTS.pack(L), id = idOf(L);
    if (!p || M.cs[id] === p.key || M.wait[id] && M.wait[id].c) return; mark(id, 'c'); clearTimeout(timer); timer = setTimeout(send, 1500);
  }
  function item(id) {
    var w = M.wait[id], l = lead(id), o = { id: id, home: l ? (String(l.Address || '') + '|' + String(l.ZIP || '')).toLowerCase() : '' };
    if (w.n) { var n = numbers(id), q = {}; if (n) Object.keys(n).forEach(function (k) { if (typeof n[k] === 'number' && isFinite(n[k])) q[k] = n[k]; }); o.n = n ? q : null; }
    if (w.c && l && window.COSTS) { var p = COSTS.pack(l); if (p) { o.c = p.data; M.cs[id] = p.key; } }
    return o;
  }
  function send() {
    clearTimeout(timer); var ids = Object.keys(M.wait).slice(0, LIMIT); if (busy || !ids.length) return Promise.resolve();
    busy = true; var was = {}; ids.forEach(function (id) { was[id] = Object.assign({}, M.wait[id]); });
    return callQ('saveCalcs', ids.map(item)).then(function (rows) {
      rows.forEach(function (r) { M.at[r[0]] = r[1]; });
      ids.forEach(function (id) { var w = M.wait[id]; if (!w) return; ['n', 'c'].forEach(function (k) { if (w[k] === was[id][k]) delete w[k]; }); if (!w.n && !w.c) delete M.wait[id]; }); /* changed again meanwhile: goes with the next one */
      busy = false; keep(); if (Object.keys(M.wait).length) return send(); say('Saved in the CRM');
    }, function () { busy = false; ids.forEach(function (id) { delete M.cs[id]; }); say('Not saved in the CRM yet. It is kept here and tried again.'); });
  }

  /* ---- reading ---- */
  function take(rows, rate) {
    var open = false;
    (rows || []).forEach(function (r) {
      var id = String(r[0]), at = +r[3] || 0, w = M.wait[id] || {}, l = lead(id); if (!(at > (M.at[id] || 0))) return;
      M.at[id] = at;
      if (r[2] && window.COSTS && COSTS.unpack && !w.c) { var key = COSTS.unpack(l || { 'Lead ID': id }, r[2]); if (key) { M.cs[id] = key; RYC = new WeakMap(); TKC = new WeakMap(); open = open || !!CK.L && idOf(CK.L) === id; } }
      if (w.n) return; /* this device has something newer on its way */
      if (r[1] === false) { if (numbers(id)) mark(id, 'n'); return; } /* only its taxes were saved so far, so the numbers typed here go in */
      if (!M.first && numbers(id) && JSON.stringify(numbers(id)) !== JSON.stringify(r[1])) try { localStorage.setItem('qs_calcwas_' + id, JSON.stringify(numbers(id))); } catch (e) {}
      if (JSON.stringify(numbers(id)) !== JSON.stringify(r[1])) { put(id, r[1]); open = open || !!CK.L && idOf(CK.L) === id; }
    });
    if (rate > 0 && S.meta && +S.meta.dscrRate !== rate && !DSR.busy) { S.meta.dscrRate = rate; try { localStorage.setItem('qs_dscr', String(rate)); } catch (e) {} RYC = new WeakMap(); TKC = new WeakMap(); open = open || !!CK.v; }
    keep(); if (open && CK.L && CK.v && $('#calcSec')) calcAgain();
  }
  function pull() {
    if (pulling) return pulling; if (!KEY_()) return Promise.resolve(); pulled = Date.now(); var rate = !DSR.busy;
    return pulling = callQ('calcNumbers', M.since).then(function (r) {
      pulling = null; if (!r || !Array.isArray(r.rows)) return; take(r.rows, rate ? r.rate : 0);
      r.rows.forEach(function (x) { M.since = Math.max(M.since, +x[3] || 0); });
      if (!M.first) { M.first = true; before(); } keep(); return send();
    }, function () { pulling = null; });
  }
  function KEY_() { return typeof KEY !== 'undefined' && KEY && !(typeof TEAM !== 'undefined' && TEAM); }
  /* The first time: numbers typed on this device before they were shared are sent in, unless another device already saved that lead. */
  function before() {
    try { for (var i = 0; i < localStorage.length; i++) { var m = (localStorage.key(i) || '').match(/^qs_calc_(\d+)$/); if (!m || M.at[m[1]]) continue; var n = numbers(m[1]); if (n && Object.keys(n).length) (M.wait[m[1]] = M.wait[m[1]] || {}).n = Date.now(); } } catch (e) {}
  }
  function look() { if (on() && Date.now() - pulled > 3000) pull(); }
  function say(t) { if (window.PANEL) PANEL.saved(t); }

  function start() {
    pull();
    setInterval(function () { if (on() && CK.v && CK.L && !CK.L.draft && $('#calcSec') && Date.now() - pulled >= EVERY) pull(); }, 4000);
    setInterval(function () { if (Object.keys(M.wait).length) send(); }, EVERY); /* what could not be sent before */
    document.addEventListener('visibilitychange', look); addEventListener('focus', look);
    addEventListener('pagehide', function () { var ids = Object.keys(M.wait).slice(0, LIMIT); if (!ids.length || !KEY_()) return;
      try { fetch(API, { method: 'POST', keepalive: true, headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify({ k: KEY, fn: 'saveCalcs', args: [ids.map(item)] }) }); } catch (e) {} });
  }
  window.CALCS = { changed: changed, costs: costs, take: take, pull: pull, send: send, start: start, look: look };
})();
