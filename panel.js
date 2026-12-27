/* The CRM's own deal calculator inside the Zillow Deal Assistant (Leo, Dec 27 2026: "Deal Calculator needs to replicate what the CRM shows").
   The extension opens this page in its side panel with #side=<the listing>. Nothing is worked out twice: the boxes, the taxes, rent and
   insurance, the seven tabs and the results are index.html's. This file finds the lead at that address, puts the calculator on the screen and
   tells the panel its height, its messages and the offer figures. A home that is not in the CRM is a draft until "Add to CRM" is pressed. */
(function () {
  'use strict';
  if (!SIDE) return;
  var H = SIDE, L = null, P = { shown: !!H.shown, asked: false, saved: '', adding: false }, HOST = 'https://www.zillow.com', drew = calcOut, wide = 0;
  function tell(o) { o.qsPanel = 1; try { parent.postMessage(o, HOST); } catch (e) {} }
  function size() { var h = Math.ceil($('#sd').getBoundingClientRect().height); if (h !== wide) { wide = h; tell({ height: h }); } }
  function round(n, to) { return Math.round(n / to) * to; }
  function esc1(s) { return esc(s == null ? '' : s); }

  toast = function (t, ms) { tell({ toast: String(t), ms: ms || 0 }); };
  /* The size is also told right after drawing, because a browser does not watch sizes in a page that is out of sight. */
  calcOut = function () { drew(); figures(); setTimeout(size, 0); };

  /* The two offers, rounded the way the CRM's emails are. Typed amounts are left as typed. */
  function figures() {
    var v = CK.v, e = CK.edited, c = cCash(v), s = cSF(v), offer = e.cOffer != null ? c.offer : round(c.offer, 500), price = e.sfPrice != null ? s.P : round(s.P, 500), down = round(price * v.sfDown / 100, 100), pay = e.sfPay != null ? s.pay : round(s.pay, 25);
    var q = cSF(Object.assign({}, v, { sfPrice: price, sfDown: price ? down / price * 100 : 0, sfPay: pay })), d = v.asking ? price / v.asking - 1 : 0, p = Math.round(Math.abs(d) * 100);
    tell({ offers: { cash: c.ready ? offer : 0, sf: price > 0 && pay > 0 ? { price: price, down: down, pay: pay, rate: v.sfRate, carry: q.carry, years: q.carry / pay / 12, balloon: q.yrs, balance: q.bal, tag: p ? p + '% ' + (d > 0 ? 'above' : 'below') + ' asking' : 'asking price' } : null } });
  }

  function wait(t, more) { $('#sdTop').innerHTML = ''; $('#calcSec').innerHTML = '<div class="sdw">' + t + (more || '') + '</div>'; setTimeout(size, 0); }
  function spin(t) { wait('<div class="spin"></div>' + t); }

  /* ---- the key: the extension hands over the one this browser already has from the CRM ---- */
  function start() {
    try { KEY = localStorage.getItem('qs_key') || ''; } catch (e) { KEY = ''; }
    if (!KEY) { wait('<b>Open your CRM once in this browser.</b><p>This calculator is the CRM\'s own, so it needs to be signed in. It loads here by itself as soon as the CRM has opened.</p>', '<a class="btn pri" href="https://leomartinezqs.github.io/qs-crm/" target="_blank" rel="noopener">Open the CRM</a>'); return; }
    var mine = P.run = (P.run || 0) + 1; spin('Opening the calculator...');
    cget('boot').then(function (b) { return b && b.rows ? b : fresh(); }).then(function (b) {
      if (P.run !== mine) return; S.meta = { dscrRate: b.dscrRate }; S.statuses = b.statuses || []; S.today = new Date().toLocaleDateString('en-CA'); S.allLeads = []; S.leads = [];
      var id = find(b), had = id && cget('L' + id); /* a lead opened here before is there at once, and what changed since is filled in */
      return Promise.resolve(had).then(function (c) {
        if (c) ready(c, mine);
        return Promise.all([id ? callA('getLead', [id], true) : null, CALCS.pull(), lists()]).then(function (r) { if (r[0]) cset('L' + id, r[0]); ready(r[0], mine); });
      }).then(function () { if (Date.now() - (b.got || 0) > 60000) return fresh().then(function (n) { var now = find(n); if (P.run === mine && now && L && L.draft && !P.adding) start(); }, function () {}); });
    }).catch(function (e) {
      if (P.run !== mine) return;
      if (/Lead not found/.test(String(e && e.message))) { cset('boot', null).then(start); return; } /* deleted since the list was read */
      if (L) return;
      if (/Access denied/.test(String(e && e.message || e))) { try { localStorage.removeItem('qs_key'); } catch (x) {} start(); return; }
      wait('<b>The CRM did not answer.</b><p>Check the internet connection, then try again.</p>', '<button class="btn pri" id="sdTry">Try again</button>'); $('#sdTry').onclick = start; });
  }
  askKey = function () {};
  /* The CRM's list of leads. It is kept in this panel, so only the first listing waits for it. */
  function fresh() { return callA('getBootstrap', [], true).then(function (b) { b.got = Date.now(); cset('boot', b); return b; }); }
  /* The rent of a home with several units comes from two small lists, which have to be here first */
  function lists() { return Promise.race([Promise.all([RL.got, TKGOT]), new Promise(function (ok) { setTimeout(ok, 4000); })]).catch(function () {}); }

  /* The lead at this address: the same street written any way (St = Street, N = North, Unit 4 = #4, as in the backend's addrKey_) and the same ZIP. Listed twice: the one still on the market. */
  var SHORT = { STREET: 'ST', AVENUE: 'AVE', AV: 'AVE', ROAD: 'RD', DRIVE: 'DR', LANE: 'LN', COURT: 'CT', PLACE: 'PL', BOULEVARD: 'BLVD', CIRCLE: 'CIR', TERRACE: 'TER', PARKWAY: 'PKWY', HIGHWAY: 'HWY', TRAIL: 'TRL', SQUARE: 'SQ',
    NORTH: 'N', SOUTH: 'S', EAST: 'E', WEST: 'W', NORTHEAST: 'NE', NORTHWEST: 'NW', SOUTHEAST: 'SE', SOUTHWEST: 'SW', APARTMENT: '#', APT: '#', UNIT: '#', SUITE: '#', STE: '#' };
  function street(a) { return String(a || '').toUpperCase().replace(/#/g, ' # ').replace(/[^A-Z0-9# ]+/g, ' ').trim().split(/\s+/).map(function (w) { return SHORT.hasOwnProperty(w) ? SHORT[w] : w; }).join(' ').replace(/(# )+/g, '#'); }
  function zip5(z) { return ('00000' + String(z || '').replace(/-.*/, '')).slice(-5); }
  function find(b) {
    var at = function (c) { return b.cols.indexOf(c); }, a = at('Address'), z = at('ZIP'), t = at('Listing Status'), want = street(H.street), zip = zip5(H.zip); if (!/\d/.test(want)) return '';
    var hit = b.rows.filter(function (r) { return zip5(r[z]) === zip && street(r[a]) === want; }), on = hit.filter(function (r) { return (r[t] || 'Active') === 'Active'; });
    return String(((on[0] || hit[0] || [])[at('Lead ID')]) || '');
  }

  /* n: the lead, or null for a home that is not in the CRM. The second time it only fills in what changed. */
  function ready(n, mine) {
    if (P.run !== mine) return;
    if (n && L && !L.draft && String(L['Lead ID']) === String(n['Lead ID'])) { Object.assign(L, n, { ZIP: fixZip(n.ZIP), activity: n.activity || [] }); calcAgain(); top(); costMount(L); return; }
    if (n) { again(n); }
    else { L = { 'Lead ID': 'calc ' + H.zpid, draft: true, side: true, key: 'qs_calc_z' + H.zpid, activity: [], Tier: 'M', County: H.county || '' }; listed();
      try { if (H.typed && localStorage.getItem(L.key) == null) localStorage.setItem(L.key, JSON.stringify(H.typed)); } catch (e) {}
      calcMount(L); top(); costMount(L); quote(); if (!L.County) place(); }
    if (!S.calcs) { S.calcs = 1; CALCS.start(); }
  }
  /* A home that is not a lead yet, in the shape of one */
  function listed() {
    [['Address', 'street'], ['City', 'city'], ['State', 'state'], ['ZIP', 'zip'], ['Beds', 'beds'], ['Baths', 'baths'], ['SqFt', 'sqft'], ['Year Built', 'year'], ['Type', 'type'], ['Description', 'text'], ['Agent Name', 'agent'], ['Agent Phone', 'phone'], ['Listing URL', 'url'], ['List Price', 'asking'], ['Value Est', 'value'], ['HOA', 'hoa']].forEach(function (x) { L[x[0]] = H[x[1]] || ''; });
  }
  /* The county sets the taxes */
  function place() {
    var me = L; if (!window.HOOD || !HOOD.geocode) return;
    HOOD.geocode(L).then(function (g) { if (L !== me) return; L.County = String(g.countyName || '').replace(/ (County|Parish)$/i, ''); COSTS.forget(L); calcAgain(); costMount(L); }, function () {});
  }
  function quote() { if (P.shown && L && !P.asked) { P.asked = true; setTimeout(function () { insAsk(L); }, 1500); } }

  function top() {
    var el = $('#sdTop'), h, now = +H.asking, had = L.draft ? 0 : +L['List Price'];
    if (L.draft) h = '<span class="tag">Not in the CRM yet</span><span>Your numbers stay on this computer until you add it.</span><button class="btn sm pri" id="sdAdd"' + (P.adding ? ' disabled' : '') + '>' + (P.adding ? 'Adding...' : 'Add to CRM') + '</button>';
    else h = '<span class="tag good">In the CRM</span><span id="sdSaved">' + esc1(P.saved || 'The same numbers as on the lead.') + '</span><a class="btn sm" target="_blank" rel="noopener" href="https://leomartinezqs.github.io/qs-crm/#/lead/' + esc1(L['Lead ID']) + '">Open the lead</a>';
    if (now > 0 && had > 0 && now !== had && CK.v.asking !== now) h += '<p>Zillow asks ' + cm(now) + ' now. The CRM has ' + cm(had) + '. <button class="btn sm" id="sdAsk">Use ' + cm(now) + '</button></p>';
    el.innerHTML = h;
    if ($('#sdAdd')) $('#sdAdd').onclick = add; if ($('#sdAsk')) $('#sdAsk').onclick = function () { cSetV('asking', now); used(); top(); };
  }
  function add() {
    if (P.adding) return; var e = Object.assign({}, CK.edited), o; ['asking', 'arv', 'hoa'].forEach(function (k) { if (!(k in e) && CK.v[k] > 0) e[k] = CK.v[k]; }); delete e.cRate;
    o = { calc: e, result: window.CALCPAGE ? CALCPAGE.result() : '', county: L.County || '' };
    ['Address', 'City', 'State', 'ZIP', 'Beds', 'Baths', 'SqFt', 'Year Built', 'Type', 'Agent Name', 'Agent Phone', 'Listing URL', 'Description'].forEach(function (k) { o[k] = L[k]; });
    P.adding = true; top();
    callQ('addLead', o).then(function (r) { P.adding = false; var n = r.lead, id = String(n['Lead ID']);
      if (!r.existed) { try { localStorage.setItem('qs_calc_' + id, JSON.stringify(e)); } catch (x) {} CALCS.changed(n); }
      toast(r.existed ? 'This home was already in the CRM. Its own numbers are shown now.' : n.Address + ' is in the CRM', 5000); again(n); CALCS.pull();
      cset('L' + id, n); cget('boot').then(function (b) { if (b && !find(b)) { b.rows.push(b.cols.map(function (c) { return n[c] == null ? '' : n[c]; })); cset('boot', b); } }); },
    function (x) { P.adding = false; top(); toast('Not added: ' + (x && x.message || x), 7000); });
  }
  function again(n) { L = n; L.ZIP = fixZip(L.ZIP); L.activity = L.activity || []; S.cur = L; S.allLeads = [L]; P.asked = false; calcMount(L); top(); costMount(L); quote(); }
  /* Using the calculator marks the lead Lead Calculated, the same as in the CRM */
  function used() { if (L && !L.draft) stAuto(L, 'Lead Calculated'); }

  document.body.classList.add('side'); $('#app').innerHTML = '<div id="sd"><div id="sdTop"></div><div class="sec" id="calcSec"></div></div>';
  if (H.theme) applyTheme(H.theme);
  $('#calcSec').addEventListener('input', used); $('#calcSec').addEventListener('click', function (e) { if (e.target.closest('[data-chip],#wAp,#cReset')) used(); });
  new ResizeObserver(size).observe($('#sd'));
  addEventListener('message', function (e) { var m = e.data; if (e.source !== parent || e.origin !== HOST || !m || !m.qsPanel) return;
    if (m.theme === 'dark' || m.theme === 'light') applyTheme(m.theme);
    if (m.home && String(m.home.zpid) === String(H.zpid)) { Object.assign(H, m.home); if (L && L.draft) { listed(); if (CK.L === L) calcAgain(); } if (L && CK.v) top(); }
    if ('shown' in m) { P.shown = !!m.shown; if (P.shown && L) { quote(); CALCS.look(); } } });
  document.addEventListener('qs-key', function () { if (!L && !KEY) start(); });
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape') tell({ close: 1 }); });

  window.PANEL = { shown: function () { return P.shown; }, saved: function (t) { P.saved = t; var s = $('#sdSaved'); if (s) s.textContent = t; } };
  start();
})();
