/* The CRM's own deal calculator inside the Zillow Deal Assistant (Leo, Dec 27 2026: "Deal Calculator needs to replicate what the CRM shows").
   The extension opens this page in its side panel with #side=<the listing>. Nothing is worked out twice: the boxes, the taxes, rent and
   insurance, the seven tabs and the results are index.html's. This file finds the lead at that address, puts the calculator on the screen and
   tells the panel its height, its messages and the offer figures. A home that is not in the CRM is a draft until "Add to CRM" is pressed, or until
   he sends an offer, texts or calls from the listing. */
/* A home, whichever way its street is written (St = Street, N = North, Unit 4 = #4, as in the backend's addrKey_), with its ZIP */
var homeKey = (function () {
  var SHORT = { STREET: 'ST', AVENUE: 'AVE', AV: 'AVE', ROAD: 'RD', DRIVE: 'DR', LANE: 'LN', COURT: 'CT', PLACE: 'PL', BOULEVARD: 'BLVD', CIRCLE: 'CIR', TERRACE: 'TER', PARKWAY: 'PKWY', HIGHWAY: 'HWY', TRAIL: 'TRL', SQUARE: 'SQ',
    NORTH: 'N', SOUTH: 'S', EAST: 'E', WEST: 'W', NORTHEAST: 'NE', NORTHWEST: 'NW', SOUTHEAST: 'SE', SOUTHWEST: 'SW', APARTMENT: '#', APT: '#', UNIT: '#', SUITE: '#', STE: '#' };
  return function (address, zip) {
    var a = String(address || '').toUpperCase().replace(/#/g, ' # ').replace(/[^A-Z0-9# ]+/g, ' ').trim().split(/\s+/).map(function (w) { return SHORT.hasOwnProperty(w) ? SHORT[w] : w; }).join(' ').replace(/(# )+/g, '#');
    return /\d/.test(a) ? a + '|' + ('00000' + String(zip || '').replace(/-.*/, '')).slice(-5) : '';
  };
})();
(function () {
  'use strict';
  if (!SIDE) return;
  var H = SIDE, L = null, P = { shown: !!H.shown, asked: false, saved: '', adding: null, win: false, job: 0 }, HOST = 'https://www.zillow.com', drew = calcOut, wide = 0;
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

  P.ready = new Promise(function (ok) { P.go = ok; });
  function wait(t, more) { $('#sdTop').innerHTML = ''; $('#calcSec').innerHTML = '<div class="sdw">' + t + (more || '') + '</div>'; setTimeout(size, 0); }
  function spin(t) { wait('<div class="spin"></div>' + t); }

  /* ---- the key: the extension hands over the one this browser already has from the CRM ---- */
  function start() {
    try { KEY = localStorage.getItem('qs_key') || ''; } catch (e) { KEY = ''; }
    if (!KEY) { wait('<b>Open your CRM once in this browser.</b><p>This calculator is the CRM\'s own, so it needs to be signed in. It loads here by itself as soon as the CRM has opened.</p>', '<a class="btn pri" href="https://leomartinezqs.github.io/qs-crm/" target="_blank" rel="noopener">Open the CRM</a>'); return; }
    var mine = P.run = (P.run || 0) + 1; spin('Opening the calculator...');
    quick(mine).then(function (done) { return done || P.run !== mine ? null : full(mine); }).catch(function (e) {
      if (P.run !== mine) return;
      if (/Lead not found/.test(String(e && e.message))) { cset('boot', null).then(start); return; } /* deleted since the list was read */
      if (L) return;
      if (/Access denied/.test(String(e && e.message || e))) { try { localStorage.removeItem('qs_key'); } catch (x) {} start(); return; }
      wait('<b>The CRM did not answer.</b><p>Check the internet connection, then try again.</p>', '<button class="btn pri" id="sdTry">Try again</button>'); $('#sdTry').onclick = start; });
  }
  function meta(b) { S.meta = { dscrRate: b.dscrRate }; S.statuses = b.statuses || []; S.today = new Date().toLocaleDateString('en-CA'); S.allLeads = []; S.leads = []; }
  function same(n) { return !!n && homeKey(n.Address, n.ZIP) === homeKey(H.street, H.zip); }
  /* The lead is known already: he pressed it in the lead list, or this home was open here in the last day. Reading the whole list of 15,000 leads for each home made
     everything beside it stutter, so that is left out. Answers false when the long way is needed. */
  function quick(mine) {
    var k = 'I' + homeKey(H.street, H.zip), day = Date.now() - 864e5;
    return Promise.all([cget(k), cget('meta')]).then(function (x) {
      var id = String(H.lead || '') || (x[0] && x[0].at > day ? x[0].id : ''), m = x[1]; if (P.run !== mine || !id || !m || !(m.at > day)) return false;
      meta(m);
      return cget('L' + id).then(function (c) {
        if (same(c)) ready(c, mine);
        return Promise.all([callA('getLead', [id], true).catch(function (e) { if (/Lead not found/.test(String(e && e.message))) return null; throw e; }), CALCS.pull(), lists()]);
      }).then(function (r) { if (!same(r[0])) { cset(k, null); if (P.run === mine) L = null; return false; } cset('L' + id, r[0]); cset(k, { id: id, at: Date.now() }); ready(r[0], mine); return true; });
    });
  }
  function full(mine) {
    return cget('boot').then(function (b) { return b && b.rows ? b : fresh(); }).then(function (b) {
      if (P.run !== mine) return; meta(b); cset('meta', { at: Date.now(), dscrRate: b.dscrRate, statuses: b.statuses });
      var id = find(b); if (id) cset('I' + homeKey(H.street, H.zip), { id: id, at: Date.now() }); var had = id && cget('L' + id); /* a lead opened here before is there at once, and what changed since is filled in */
      return Promise.resolve(had).then(function (c) {
        if (c) ready(c, mine);
        return Promise.all([id ? callA('getLead', [id], true) : null, CALCS.pull(), lists()]).then(function (r) { if (r[0]) cset('L' + id, r[0]); ready(r[0], mine); });
      }).then(function () { /* a home that is not in it may have been added since, the others only need the list to be of today */
        if (Date.now() - (b.got || 0) > (id ? 216e5 : 60000)) return fresh().then(function (n) { var now = find(n); if (P.run === mine && now && L && L.draft && !P.adding) start(); }, function () {}); });
    });
  }
  askKey = function () {};
  /* The CRM's list of leads. It is kept in this panel, so only the first listing waits for it. */
  function fresh() { return callA('getBootstrap', [], true).then(function (b) { b.got = Date.now(); cset('boot', b); return b; }); }
  /* The rent of a home with several units comes from two small lists, which have to be here first */
  function lists() { return Promise.race([Promise.all([RL.got, TKGOT]), new Promise(function (ok) { setTimeout(ok, 4000); })]).catch(function () {}); }

  /* The lead at this address. Listed twice: the one still on the market. */
  function find(b) {
    var at = function (c) { return b.cols.indexOf(c); }, a = at('Address'), z = at('ZIP'), t = at('Listing Status'), want = homeKey(H.street, H.zip); if (!want) return '';
    var zip = want.slice(-5), hit = b.rows.filter(function (r) { return ('00000' + String(r[z] || '').replace(/-.*/, '')).slice(-5) === zip && homeKey(r[a], r[z]) === want; }), on = hit.filter(function (r) { return (r[t] || 'Active') === 'Active'; });
    return String(((on[0] || hit[0] || [])[at('Lead ID')]) || '');
  }

  /* n: the lead, or null for a home that is not in the CRM. The second time it only fills in what changed. */
  function ready(n, mine) {
    if (P.run !== mine) return;
    if (n && L && !L.draft && String(L['Lead ID']) === String(n['Lead ID'])) { Object.assign(L, n, { ZIP: fixZip(n.ZIP), activity: n.activity || [] }); calcAgain(); top(); costMount(L); emit(); return; }
    if (n) { again(n); }
    else { L = { 'Lead ID': 'calc ' + H.zpid, draft: true, side: true, key: 'qs_calc_z' + H.zpid, activity: [], Tier: 'M', County: H.county || '' }; listed();
      try { if (H.typed && localStorage.getItem(L.key) == null) localStorage.setItem(L.key, JSON.stringify(H.typed)); } catch (e) {}
      calcMount(L); top(); costMount(L); quote(); if (!L.County) place(); }
    if (!S.calcs) { S.calcs = 1; CALCS.start(); STARS.load(); }
    P.go(); emit(); people();
  }
  /* How many people live there, on top of the panel, so it is in sight with the rent as well */
  function people() {
    if (!window.HOOD || !HOOD.people) return;
    HOOD.people(L).then(function (x) { tell({ pop: x || {} }); }, function () { tell({ pop: {} }); });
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
    else h = '<span class="tag good">In the CRM</span><span id="sdSaved">' + esc1(P.saved || 'The same numbers as on the lead.') + '</span><a class="btn sm" target="_blank" rel="noopener" href="https://leomartinezqs.github.io/qs-crm/#/lead/' + esc1(L['Lead ID']) + '">Open the lead</a>' + dispoBar(L);
    if (now > 0 && had > 0 && now !== had && CK.v.asking !== now) h += '<p>Zillow asks ' + cm(now) + ' now. The CRM has ' + cm(had) + '. <button class="btn sm" id="sdAsk">Use ' + cm(now) + '</button></p>';
    el.innerHTML = h;
    if ($('#sdAdd')) $('#sdAdd').onclick = function () { add().catch(function () {}); }; if ($('#sdAsk')) $('#sdAsk').onclick = function () { cSetV('asking', now); used(); top(); };
    if (!L.draft) wireDispo(L);
  }
  /* quiet: a button on the listing needed it, so only a problem is worth a message */
  function add(quiet) {
    if (P.adding) return P.adding; var e = Object.assign({}, CK.edited), o; ['asking', 'arv', 'hoa'].forEach(function (k) { if (!(k in e) && CK.v[k] > 0) e[k] = CK.v[k]; }); delete e.cRate;
    o = { calc: e, result: window.CALCPAGE ? CALCPAGE.result() : '', county: L.County || '' };
    if (quiet && !Object.keys(CK.edited).length) { o.looked = 1; o.result = ''; }
    ['Address', 'City', 'State', 'ZIP', 'Beds', 'Baths', 'SqFt', 'Year Built', 'Type', 'Agent Name', 'Agent Phone', 'Listing URL', 'Description'].forEach(function (k) { o[k] = L[k]; });
    if (H.off && !H.asking) o.Description = ('Off the market on Zillow when it was added. ' + (o.Description || '')).trim();
    P.adding = callQ('addLead', o).then(function (r) { P.adding = null; var n = r.lead, id = String(n['Lead ID']);
      if (!r.existed) { try { localStorage.setItem('qs_calc_' + id, JSON.stringify(e)); } catch (x) {} CALCS.changed(n); }
      if (!quiet || !r.existed) toast(r.existed ? 'This home was already in the CRM. Its own numbers are shown now.' : n.Address + ' is in the CRM', 5000); again(n); CALCS.pull(); emit(); if (!r.existed) did(true);
      cset('L' + id, n); cget('boot').then(function (b) { if (b && !find(b)) { b.rows.push(b.cols.map(function (c) { return n[c] == null ? '' : n[c]; })); cset('boot', b); } }); },
    function (x) { P.adding = null; top(); if (!quiet) toast('Not added: ' + (x && x.message || x), 7000); throw x; });
    top(); return P.adding;
  }
  function again(n) { L = n; L.ZIP = fixZip(L.ZIP); L.activity = L.activity || []; S.cur = L; S.allLeads = [L]; P.asked = false; calcMount(L); top(); costMount(L); quote(); }
  /* ---- Send offer, Text and Call from the listing (Leo, Dec 27 2026: "exactly like the CRM"). The windows, templates, signature, files,
     schedules and the one-click call are the CRM's own. The buttons are the extension's. Their messages come through the extension
     (crm.js in it), never through Zillow's page, so nothing on Zillow can press them. ---- */
  function out(o) { o.zpid = String(H.zpid); document.dispatchEvent(new CustomEvent('qs-out', { detail: JSON.stringify(o) })); }
  function digits(p) { var d = String(p || '').replace(/\s*(?:ext|x)\.?\s*\d+\s*$/i, '').replace(/\D/g, ''); if (d.length === 11 && d[0] === '1') d = d.slice(1); return /^[2-9]\d{9}$/.test(d) ? d : ''; }
  function split(list) { return String(list || '').split(/[,;\/]| or /).map(digits).filter(Boolean); }
  function saved(l) { return split(l['Agent Phone']).concat(split(l['Extra Phones'])); }
  /* Sold by the owner, or off the market with nobody listing it: the person at the other end is the owner. */
  function byOwner() { return !!L && (offM(L) || !!H.fsbo || L.FSBO === 'Yes' || !!H.off && !digits(L['Agent Phone'])); }
  function emit() {
    var nums = [], own = byOwner(), add1 = function (n, name, role) { if (!nums.some(function (x) { return x.n === n; })) nums.push({ n: n, name: name, role: role }); };
    if (L && !L.draft) {
      if (!offM(L)) split(L['Agent Phone']).forEach(function (n, i) { add1(n, i ? '' : String(L['Agent Name'] || '').trim(), own ? 'owner' : 'agent'); });
      split(L['Extra Phones']).forEach(function (n) { add1(n, offM(L) ? OFFM.first(L) : '', offM(L) || own && !digits(L['Agent Phone']) ? 'owner' : 'extra'); });
    }
    out({ state: { ready: !!L, key: !!KEY, crm: !!L && !L.draft, owner: own, nums: nums, find: !!window.SKIP, star: !!L && !L.draft && STARS.is(L) } });
  }
  function win() { var o = $('#ofr'), on = !!(o && o.classList.contains('on') || $('.sk-ov')); if (on !== P.win) { P.win = on; tell({ win: on }); if (!on) emit(); } }
  /* A window of the CRM that only says something while the home is being looked up or added */
  function hold(h) { var o = $('#ofr'); if (!o) { o = document.createElement('div'); o.id = 'ofr'; document.body.appendChild(o); } o.innerHTML = '<div class="obox"><div class="oh"><b>' + esc1(H.street) + '</b><span class="city">' + esc1(H.city) + '</span><button class="btn sm" id="sdX">Close</button></div><div class="sdf">' + h + '</div></div>'; o.classList.add('on'); $('#sdX').onclick = function () { P.job = 0; shut(); }; win(); }
  function shut() { var o = $('#ofr'); if (o) { o.classList.remove('on'); o.innerHTML = ''; } win(); }
  /* The lead for this home. One that is not in the CRM yet is added first. */
  function lead() {
    return P.ready.then(function () { if (!L.draft) return L; if (P.shown) hold('<div class="spin"></div><b>Adding this home to the CRM</b>'); return add(true).then(function () { return L; }); });
  }
  /* A number from Zillow goes on the lead, behind the ones that are there. The listing agent's goes in the agent's box when that is empty. */
  function keep(n, name, role) {
    var id = String(L['Lead ID']);
    return callQ('getLead', id).then(function (l) {
      if (saved(l).indexOf(digits(n)) >= 0) return l; var d = digits(n), nice = '(' + d.slice(0, 3) + ') ' + d.slice(3, 6) + '-' + d.slice(6), ch = {}, was = String(l['Extra Phones'] || '').trim();
      if (!offM(L) && !String(l['Agent Phone'] || '').trim() && (role === 'agent' || role === 'owner')) { ch['Agent Phone'] = nice; if (name && !String(l['Agent Name'] || '').trim()) ch['Agent Name'] = name; }
      else ch['Extra Phones'] = was ? was + ', ' + nice : nice;
      return callQ('updateLead', id, ch).then(function (x) { return x && x['Lead ID'] ? x : callQ('getLead', id); });
    }).then(function (l) { drawLead(l); return l; });
  }
  function act(m) {
    if (m.do === 'state') { emit(); return; }
    if (m.do === 'call') { ring(m); return; }
    if (m.do === 'star') { star(m.on); return; }
    if (m.do === 'stars') { if (KEY) STARS.load(); return; }
    var job = P.job = Date.now(); if (!KEY) { hold('<b>Open your CRM once in this browser.</b><p>These buttons are the CRM\'s own, so it needs to be signed in.</p><a class="btn pri" href="https://leomartinezqs.github.io/qs-crm/" target="_blank" rel="noopener">Open the CRM</a>'); return; }
    hold('<div class="spin"></div><b>Opening the lead</b>');
    lead().then(function () {
      if (P.job !== job) return; L.owner = byOwner(); S.cur = L;
      if (m.do === 'find') { shut(); SKIP.press(L); }
      else if (m.do === 'offer') openOffer(L);
      else if (m.do === 'text') { var own = L.owner && m.role !== 'agent' && m.role !== 'broker', k = function (n) { return keep(n || m.n, m.name, m.role); }; openText(L, !m.n ? null : own ? { to: m.n, name: offM(L) ? OFFM.first(L) : person(m.name), keep: k } : { pick: m.n, name: m.name, keep: k }); }
      win();
    }).catch(function (e) { if (P.job !== job) return; hold('<b>That did not work.</b><p>' + esc1(e && e.message || e) + '</p><button class="btn pri" id="sdAgain">Try again</button>'); $('#sdAgain').onclick = function () { act(m); }; });
  }
  /* The same stars as in the CRM. A home that is not in the CRM yet is added first. */
  function star(on) {
    if (!KEY) { toast('Open your CRM once in this browser, then press the star again.', 7000); out({ star: 'no' }); return; }
    if (!on && L && L.draft) { emit(); return; }
    lead().then(function () { STARS.set(L, !!on); emit(); }).catch(function (e) { toast('Not starred: ' + (e && e.message || e), 7000); out({ star: 'no' }); });
  }
  document.addEventListener('qs-stars', function () { out({ stars: 1 }); emit(); });
  /* What changed on this lead, for the list beside the page */
  function did(added, called) {
    if (!L || L.draft) return; var m = {}, o = { id: String(L['Lead ID']), set: { Status: L.Status || 'New', 'Follow Up': L['Follow Up'] || '', 'Offer Amount': L['Offer Amount'] || '' }, mark: m }, iso = function (t) { return isNaN(t) ? '' : t.toLocaleDateString('en-CA'); };
    (L.activity || []).forEach(function (a) {
      var k = a.type === 'Call' ? 'call' : a.type === 'Text' && /^Text sent/.test(a.details) ? 'text' : a.type === 'Offer' && !/^Offer set to /.test(a.details) ? 'offer' : '', d = k && iso(a.at ? new Date(+a.at) : new Date(a.when)); if (d && !(m[k] >= d)) m[k] = d;
      if (k === 'offer' && /preapproval letter/i.test(a.details)) m.letter = 1;
    });
    if (called) m.call = iso(new Date());
    if (added) { o.lead = {}; Object.keys(L).forEach(function (c) { if (/^[A-Z]/.test(c) && !/Description|Math/.test(c)) o.lead[c] = L[c]; }); }
    /* for My leads, which is another page of the same panel and may not be there right now */
    try { var w = JSON.parse(localStorage.getItem('qs_zl_did') || '{}').q || []; localStorage.setItem('qs_zl_did', JSON.stringify({ q: w.concat(o).slice(-40) })); } catch (e) {}
    out({ did: o });
  }
  /* A first name for the owner's text. Zillow often says only "Property Owner". */
  function person(n) { n = String(n || '').trim(); return /owner|seller|llc|inc\b|trust|propert|homes?\b|zillow/i.test(n) || !/^[A-Za-z][A-Za-z'.-]+(\s|$)/.test(n) ? '' : n.split(/\s+/)[0]; }
  /* The call starts at once. Adding the home and saving the number happen while it rings. */
  function ring(m) {
    var who = function () { var l = L && !L.draft ? L : null; return { phone: m.n, leadId: l ? String(l['Lead ID']) : '', address: H.street || '', city: H.city || '', state: H.state || '', name: m.name || '' }; };
    out({ got: m.id }); CALLS.now(who(), function () { out({ call: 'start', id: m.id }); }).then(function (how) {
      out({ call: how, why: CALLS.why || '', id: m.id }); if (how === 'no' || !KEY) return; var had = who().leadId;
      return lead().then(function () { if (!had && how === 'quo') CALLS.expect(who()).catch(function () {}); return saved(L).indexOf(digits(m.n)) < 0 ? keep(m.n, m.name, m.role) : null; }).then(function () { emit(); did(false, how === 'quo'); });
    }).catch(function (e) { toast('The call is not affected, but the home was not saved in the CRM: ' + (e && e.message || e), 8000); });
  }
  document.addEventListener('qs-do', function (e) { var m; try { m = JSON.parse(e.detail); } catch (x) { return; } if (m && String(m.zpid) === String(H.zpid)) act(m); });
  /* What the CRM's windows do to the page behind them when they are done */
  syncLocal = function () {}; goSec = function () {};
  drawLead = function (n) { if (!n || !L || L.draft || String(n['Lead ID']) !== String(L['Lead ID'])) return; Object.assign(L, n, { ZIP: fixZip(n.ZIP), activity: n.activity || L.activity || [] }); S.cur = L; if (CK.L === L) calcAgain(); top(); emit(); did(); };
  logFrom = function () { setTimeout(function () { var w = $('#dpw'); if (w) { w.classList.add('on'); $('#dNote').focus(); } }, 60); };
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
  document.addEventListener('qs-key', function () { try { REC = localStorage.getItem('qs_rec') || ''; if (window.SKIP) SKIP.link(localStorage.getItem('qs_st')); } catch (e) {} if (!L && !KEY) start(); });
  new MutationObserver(win).observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['class'] });
  document.addEventListener('keydown', function (e) { if (e.key !== 'Escape') return; if ($('#ofr') && $('#ofr').classList.contains('on')) { toast('Press Close or Cancel to leave this window. Nothing was sent.'); return; } tell({ close: 1 }); });

  window.PANEL = { shown: function () { return P.shown; }, saved: function (t) { P.saved = t; var s = $('#sdSaved'); if (s) s.textContent = t; } };
  emit(); start();
})();
