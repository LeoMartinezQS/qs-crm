/* Opens a lead on the laptop that was sent from the tablet (Leo, Dec 30 2026: "click on tablet, it would open the lead on the CRM on the laptop").
   The tablet's button saves one row with the calculator numbers (calc-sync.js, saveCalcs) under lead number 1, which is no lead: which lead, and when.
   The CRM that is open on a computer reads that row every few seconds and opens the lead. Nothing is written from here. */
(function () {
  'use strict';
  if (window.top !== window || window.SIDE || window.qsTablet || typeof callQ !== 'function') return;
  var DONE = 'qs_laptop', ROW = '1', FRESH = 600000, busy = false, asked = 0, since = Date.now() - FRESH;
  /* A computer: a wide window and a mouse. Phones and the tablet itself never jump. */
  function here() { return innerWidth >= 900 && matchMedia('(hover: hover) and (pointer: fine)').matches; }
  function seen() { try { return +localStorage.getItem(DONE) || 0; } catch (e) { return 0; } }
  function team() { return typeof TEAM !== 'undefined' && TEAM; }
  function look() {
    if (busy || !KEY || team() || document.visibilityState === 'hidden' || !here()) return;
    busy = true; asked = Date.now();
    callQ('calcNumbers', Math.max(since, seen())).then(function (r) { busy = false; (r && r.rows || []).forEach(take); }, function () { busy = false; });
  }
  function take(r) {
    var at = +r[3] || 0; since = Math.max(since, at); if (String(r[0]) !== ROW || !r[1] || !r[1].lead || at <= seen()) return;
    try { localStorage.setItem(DONE, String(at)); } catch (e) {} /* one tab of the CRM opens it, once */
    var id = String(r[1].lead); if (!/^\d+$/.test(id)) return;
    /* An offer, a text or something typed is never thrown away */
    var a = document.activeElement, typing = a && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName) && a.type !== 'checkbox' || a && a.isContentEditable;
    if ($('#ofr') && $('#ofr').classList.contains('on') || typing) offer(id); else open(id);
  }
  function open(id) { if (S.cur && String(S.cur['Lead ID']) === id) { toast('This lead was sent from your tablet.'); return; } openLead(id); toast('Opened from your tablet.'); }
  function offer(id) {
    var b = $('#lapGo') || document.createElement('button'); b.id = 'lapGo'; b.className = 'btn pri'; b.textContent = 'Open the lead from your tablet'; b.style.cssText = 'position:fixed;left:50%;bottom:24px;z-index:999;transform:translateX(-50%);box-shadow:0 6px 24px rgba(0,0,0,.35)';
    b.onclick = function () { if ($('#ofr') && $('#ofr').classList.contains('on')) { toast('Close this window first. Nothing was sent.'); return; } b.remove(); open(id); }; document.body.appendChild(b);
  }
  /* Every 5 seconds while the tablet is in use (a lead was sent in the last 12 hours), else every 10 seconds */
  setInterval(function () { if (Date.now() - asked >= (Date.now() - seen() < 432e5 ? 5000 : 10000)) look(); }, 1000);
  document.addEventListener('visibilitychange', look); addEventListener('focus', look); setTimeout(look, 3000);
})();
