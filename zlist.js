/* The lead list beside Zillow (Leo, Dec 28 2026: "star the property ... search button to be able to select all the filters ... when I scroll to a
   lead it just automatically go to that zillow page ... a list on the right side with the tags showing what I have done to that lead").
   The Zillow Deal Assistant shows this page with #list= in a box under its buttons on the listing (Dec 28: "I like B"), and as the tab My leads of its
   panel. The box shows only the top of this page, Previous, Pass and Next, until he presses Show.
   Every lead he presses is a new Zillow page, so this page starts again each time: it is quick, asks the CRM at most every ten minutes, and comes
   back at the same place. The leads, the filters, the scores and the stars are the CRM's
   own (index.html, stars.js). This file draws them as a list, adds what was done with each lead, and says which Zillow page to open.
   His picks: only the CRM's leads, best score first, passed leads left out until he asks for them. */
(function () {
  'use strict';
  if (!ZL) return;
  var HOST = String(location.ancestorOrigins && location.ancestorOrigins[0] || ''); if (HOST !== 'https://www.zillow.com' && !/^chrome-extension:\/\/[a-p]{32}$/.test(HOST) || location.ancestorOrigins.length !== 1) return;
  function tell(o) { o.qsList = 1; try { parent.postMessage(o, HOST); } catch (e) {} }

  /* ---- what was done with a lead ---- */
  var DONE = { none: 'Nothing yet', looked: 'Looked at', numbers: 'Numbers done', called: 'Called', texted: 'Texted', replied: 'Agent replied', sched: 'Offer scheduled', offer: 'Offer sent', letter: 'Letter attached', due: 'Follow up due', passed: 'Passed' };
  var MK = {}, HAVE = false, by = { note: {}, os: {}, tx: {} }, KEEP = read('qs_zl_marks'); /* KEEP: calls, texts and offers made beside this list, until the CRM's own list of them has them too */
  function read(k) { try { return JSON.parse(localStorage.getItem(k) || '{}') || {}; } catch (e) { return {}; } }
  function save(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} }
  function idOf(l) { return String(l['Lead ID']); }
  function group() {
    by = { note: {}, os: {}, tx: {} };
    NT.list.forEach(function (r) { if (bounced(r.from)) return; var h = by.note[r.id]; if (!h || r.at > h.at) by.note[r.id] = r; });
    OS.list.forEach(function (r) { if (!r.test) (by.os[r.lead_id] = by.os[r.lead_id] || []).push(r); });
    txQ().forEach(function (r) { (by.tx[r.lead_id] = by.tx[r.lead_id] || []).push(r); });
  }
  function late(a, b) { return !a ? b || '' : !b ? a : a > b ? a : b; }
  function iso(t) { return new Date(t).toLocaleDateString('en-CA'); }
  var DAYS = {}; function day(d) { return DAYS[d + S.today] || (DAYS[d + S.today] = day1(d)); } /* the browser is slow at writing dates */
  function day1(d) { return !d ? '' : d === S.today ? ' today' : ' ' + new Date(d + 'T12:00:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: d.slice(0, 4) === S.today.slice(0, 4) ? undefined : 'numeric' }); }
  /* [[key, words, color], ...], the most important first */
  function tags(l) {
    var id = idOf(l), m = MK[id] || {}, k = KEEP[id] || {}, st = l.Status || 'New', o = [], call = late(m.call, k.call), text = late(m.text, k.text), offer = late(m.offer, k.offer), note = by.note[id], os = by.os[id] || [], amt = +String(l['Offer Amount'] || '').replace(/[^\d.]/g, '');
    if (st === 'Dead') o.push(['passed', 'Passed', 'r']);
    var rep = late(note ? iso(note.at) : '', m.reply); if (rep) o.push(['replied', (offM(l) ? 'Owner' : 'Agent') + ' replied' + day(rep), 'g']);
    if (isDue(l)) o.push(['due', 'Follow up' + (l['Follow Up'] ? day(l['Follow Up']) : ' due'), 'a']);
    if (/^(Negotiating|Under Contract|Closed)$/.test(st)) o.push(['stage', st, 'g']);
    os.filter(function (r) { return r.status === 'scheduled'; }).forEach(function (r) { o.push(['sched', 'Offer scheduled' + day(iso(r.send_at)), 'p']); });
    if (offer || /^(Offer Sent|Negotiating|Under Contract)$/.test(st)) o.push(['offer', 'Offer sent' + (amt > 0 ? ' ' + money(amt) : day(offer)), 'g']);
    if (m.letter || k.letter || os.some(function (r) { return /^(scheduled|sent)$/.test(r.status) && (r.files || []).some(function (f) { return /preapproval letter/i.test(f && f.name || f); }); })) o.push(['letter', 'Letter attached', 'p']);
    if (call) o.push(['called', 'Called' + day(call), 'b']);
    if (text) o.push(['texted', 'Texted' + day(text), 'b']);
    (by.tx[id] || []).filter(function (r) { return r.status === 'scheduled'; }).forEach(function (r) { o.push(['textsched', 'Text scheduled' + day(iso(r.send_at)), 'p']); });
    if (st === 'Contacted Agent' && !call && !text) o.push(['contact', offM(l) ? 'Owner contacted' : 'Agent contacted', 'b']);
    if (st === 'Lead Calculated') o.push(['numbers', 'Numbers done', 't']); else if (st === 'Lead Checked' && !o.length) o.push(['looked', 'Looked at', '']);
    if (l['First Seen'] === S.today) o.push(['new', 'New', '']);
    return o;
  }
  /* The filter: any of the picked ones. Passed leads stay out unless he asks for them, searches or looks at his stars. */
  function ok(l) {
    var f = S.f, d = f.done || [];
    if (l.Status === 'Dead' && !f.q && !f.star && f.status !== 'Dead' && d.indexOf('passed') < 0) return false;
    if (!d.length) return true;
    var t = tags(l).map(function (x) { return x[0]; });
    return d.some(function (k) { return k === 'none' ? !t.some(function (x) { return x !== 'new'; }) : t.indexOf(k) >= 0 || t.indexOf('contact') >= 0 && !HAVE && (k === 'called' || k === 'texted'); });
  }
  window.ZLIST = { DONE: DONE, ok: ok, tags: tags };

  /* ---- the list: only the rows in sight are in the page, however many leads there are ---- */
  var rows = [], tops = [0], high = [], tg = [], saved = read('qs_zl'), cur = saved.cur || '', auto = saved.auto !== false, near = -1, moved = false, timer = 0, sheet = null, want = '', going = '', drawn = {}, ix = {}, last = 0, S0 = null, C0 = null;
  /* top: the lead at the top of the list and how far it is out of sight (as last drawn: a page that is closing says 0), so the next page starts exactly here */
  function keep() { var y = draw.y || 0, i = rows.length ? first(y) : -1; if (i >= 0) saved.top = [idOf(rows[i]), Math.round(y - tops[i])]; save('qs_zl', { cur: cur, auto: auto, top: saved.top, pos: saved.pos }); }
  function at(id) { return ix[id] === undefined ? -1 : ix[id]; }
  function first(y) { var a = 0, b = rows.length; while (a < b) { var m = (a + b) >> 1; if (tops[m + 1] <= y) a = m + 1; else b = m; } return Math.min(a, rows.length - 1); }
  function setRows(r) {
    var t = r.map(tags), same = r.length > 0 && r.length === rows.length, i, k, h = [], had = drawn;
    for (i = 0; i < r.length; i++) { h[i] = t[i].length > 2 ? 119 : t[i].length ? 91 : 64; if (same && (h[i] !== high[i] || idOf(r[i]) !== idOf(rows[i]))) same = false; }
    rows = r; tg = t;
    /* The same leads at the same places: only the rows whose words changed are drawn again, and nothing moves. */
    if (same) { for (k in had) { var d = row(+k); if (d.innerHTML !== had[k].innerHTML) { had[k].replaceWith(d); drawn[k] = d; } } return; }
    high = h; tops = [0]; ix = {}; drawn = {}; C0.textContent = '';
    for (i = 0; i < r.length; i++) { ix[idOf(r[i])] = i; tops[i + 1] = tops[i] + high[i]; }
    /* Room under the last lead, so it can come to the top too */
    C0.style.height = r.length ? tops[r.length] + Math.max(0, S0.clientHeight - high[r.length - 1]) + 'px' : 'auto';
    if (!r.length) { var on = activeFilters(S.f); C0.innerHTML = '<div class="zl-e">' + (S.allLeads && S.allLeads.length ? '<b>No leads match.</b>' + (on.length ? 'Take a filter off above, or open Search.' : '') : '<div class="spin"></div>') + '</div>'; }
  }
  function draw() {
    if (!rows.length) { near = -1; heads(); return; }
    /* Two screens of rows wait in the direction he scrolls, one behind, so a fast scroll never shows an empty list. */
    var y = S0.scrollTop, H = S0.clientHeight, down = y >= (draw.y || 0), i, k, c = at(cur); draw.y = y;
    var a = first(Math.max(0, y - H * (down ? 1 : 2))), b = first(y + H * (down ? 3 : 2)), add = null; near = first(y + high[first(y)] * .45);
    for (k in drawn) if (+k < a - 6 || +k > b + 6) { drawn[k].remove(); delete drawn[k]; }
    for (i = a; i <= b; i++) if (!drawn[i]) { (add = add || document.createDocumentFragment()).appendChild(drawn[i] = row(i)); }
    if (add) C0.appendChild(add);
    for (k in drawn) { var n = 'zl-r' + (+k === c ? going ? ' now going' : ' now' : '') + (moved && auto && +k === near ? ' near' : ''); if (drawn[k].className !== n) drawn[k].className = n; }
    heads();
  }
  function row(i) {
    var l = rows[i], d = document.createElement('div'), sz = [l.Beds ? l.Beds + ' bd' : '', l.Baths ? l.Baths + ' ba' : ''].filter(Boolean).join(', ') || (l.SqFt ? Number(l.SqFt).toLocaleString() + ' sqft' : '');
    d.className = 'zl-r'; d.dataset.i = i; d.style.top = tops[i] + 'px'; d.style.height = high[i] + 'px'; d.title = 'Open on Zillow';
    d.innerHTML = STARS.button(l) + '<b>' + esc(l.Address) + '</b><b class="p">' + (offM(l) ? money(OFFM.top(l)) : money(l['List Price'])) + '</b><span class="c">' + esc(l.City) + ', ' + esc(l.State) + ' ' + esc(l.ZIP) + '</span><span class="c p">' + esc(sz) + '</span>' +
      (tg[i].length ? '<div class="zl-g">' + tg[i].map(function (t) { return '<i class="' + t[2] + '">' + esc(t[1]) + '</i>'; }).join('') + '</div>' : '');
    return d;
  }
  function heads() {
    if (at(cur) >= 0) saved.pos = at(cur); bar();
    var i = moved && auto ? near : at(cur), k = i + '|' + rows.length + '|' + !!S.f.star; if (heads.k === k) return; heads.k = k;
    $('#zlN').textContent = rows.length.toLocaleString() + (rows.length === 1 ? ' lead' : ' leads'); $('#zlP').textContent = rows.length && i >= 0 ? (i + 1).toLocaleString() + ' of ' + rows.length.toLocaleString() : '';
    $('#zlStar').setAttribute('aria-pressed', !!S.f.star);
  }
  function chips() {
    var on = activeFilters(S.f), el = $('#zlOn'); el.innerHTML = on.length ? on.map(function (x, i) { return '<button data-x="' + i + '" title="Remove this filter">' + esc(x[0]) + '<span aria-hidden="true">&times;</span></button>'; }).join('') + '<button class="all" data-x="all">Clear all</button>' : '';
    $$('button', el).forEach(function (b) { b.onclick = function () {
      if (b.dataset.x === 'all') S.f = Object.assign({}, FDEF);
      else { var x = on[+b.dataset.x]; if (x[2]) S.f[x[1][0]] = S.f[x[1][0]].filter(function (k) { return k !== x[2]; }); else x[1].forEach(function (k) { S.f[k] = FDEF[k]; }); if (/^(ls|star)$/.test(x[1][0]) || x[1][0] === 'done' && !S.f.done.length) S.f.ls = 'Active'; }
      if (window.OFFM) OFFM.sync(S.f); saveF(); fill(filtered(), true); if (sheet) sheet = null; }; });
  }
  /* New results. fresh: other filters, so it starts at the top. Else the lead at the top stays where it is. */
  function fill(r, fresh) {
    var i = near, hold = rows[i] && idOf(rows[i]), off = i >= 0 ? S0.scrollTop - tops[i] : 0; setRows(r);
    if (fresh) { stop(); S0.scrollTop = 0; } else if (hold) { var n = at(hold); if (n >= 0) S0.scrollTop = tops[n] + off; }
    draw(); chips();
  }
  function stop() { moved = false; clearTimeout(timer); }
  function refresh() { if (!S.allLeads || !S0) return; group(); fill(filtered(), false); }
  /* Never in the middle of a scroll or a press: the list waits until he has stopped for half a second. */
  var soonT, held = false; function soon() { clearTimeout(soonT); soonT = setTimeout(function () { if (Date.now() - last < 500 || held) soon(); else refresh(); }, 250); }
  /* ---- Previous, Pass and Next ---- */
  function lead(id) { return (S.allLeads || []).find(function (l) { return idOf(l) === id; }); }
  /* A lead that has just left the list (passed, or no longer in the filter) left its place behind: the one that took it is the next one. */
  function nextTo(by) { var i = at(cur), p = Math.min(saved.pos || 0, rows.length); return i >= 0 ? i + by : by > 0 ? p : p - 1; }
  function go(by) { var i = nextTo(by); if (rows[i]) { open(i, 'click'); if (tops[i] < S0.scrollTop || tops[i + 1] > S0.scrollTop + S0.clientHeight) toRow(i, false); } }
  function bar() {
    var l = cur ? lead(cur) : null, p = $('#zlPass'), gone = !!l && l.Status === 'Dead', k = [!!rows[nextTo(-1)], !!rows[nextTo(1)], !!l, gone, UND.id].join(); if (bar.k === k) return; bar.k = k;
    $('#zlPrev').disabled = !rows[nextTo(-1)]; $('#zlNext').disabled = !rows[nextTo(1)]; p.disabled = !l || gone; p.lastChild.textContent = gone ? 'Passed' : 'Pass';
    p.title = gone ? 'You passed on this one' : l ? 'Not for me: off the list, and on to the next one' : 'This home is not one of your CRM leads';
    $('#zlU').hidden = !UND.id; $('#zlT').hidden = !!UND.id; $('#zlU span').textContent = UND.id ? UND.name + ' passed' : '';
  }
  /* Passed the way the CRM does it. The CRM hears of it once Undo is gone, so a wrong press never leaves a trace. Until it has answered, the press is kept
     in this browser and sent again on the next page. */
  var DEAD = { Status: 'Dead', 'Follow Up': '' }, OUT = read('qs_zl_out'), UND = read('qs_zl_und'), sending = {};
  function pass() {
    var l = lead(cur), i = at(cur), n; if (!l || l.Status === 'Dead') return; n = rows[nextTo(1)] || rows[nextTo(-1)]; n = n ? idOf(n) : ''; clearTimeout(look.t);
    UND = { id: cur, name: String(l.Address), was: { Status: l.Status || 'New', 'Follow Up': l['Follow Up'] || '' }, at: Date.now() }; save('qs_zl_und', UND); OUT[cur] = Date.now(); save('qs_zl_out', OUT);
    if (i >= 0) saved.pos = i; Object.assign(l, DEAD); patch(cur, DEAD); undoable(); refresh(); flush(); if (n && at(n) >= 0) open(at(n), 'click');
  }
  function undoable() { clearTimeout(undoable.t); if (UND.id && Date.now() - UND.at > 12e4) UND = {}; if (UND.id) undoable.t = setTimeout(function () { UND = {}; save('qs_zl_und', UND); bar(); flush(); }, 8000); bar(); }
  function undo() { var u = UND, l = lead(u.id); if (!l) return; clearTimeout(undoable.t); UND = {}; save('qs_zl_und', UND); delete OUT[u.id]; save('qs_zl_out', OUT); Object.assign(l, u.was); patch(u.id, u.was); refresh(); if (at(u.id) >= 0) { cur = ''; open(at(u.id), 'click'); toRow(at(u.id), false); } bar(); }
  function flush() {
    Object.keys(OUT).forEach(function (id) { if (id === UND.id || sending[id]) return; sending[id] = 1; patch(id, DEAD);
      callQ('updateLead', id, DEAD).then(function () { delete sending[id]; delete OUT[id]; save('qs_zl_out', OUT); patch(id, DEAD); }, function () { delete sending[id]; toast('The CRM has not saved your pass yet. It is sent again by itself.', 5000); }); });
  }
  /* ---- opening a lead on Zillow ---- */
  /* Straight to the home's own page when its Zillow number is known: from the lead's number (Zillow's own homes: 88 and ten digits), or from an earlier
     visit. Else Zillow looks the address up first, which takes it longer. */
  var ZP = read('qs_zl_zp');
  function url(l) {
    var u = String(l['Listing URL'] || ''); if (/^https:\/\/www\.zillow\.com\/homedetails\//.test(u)) return u;
    var id = idOf(l), z = ZP[id] || (/^88\d{10}$/.test(id) ? String(+id.slice(2)) : ''); if (z) return 'https://www.zillow.com/homedetails/' + [l.Address, l.City, l.State, l.ZIP].join(' ').replace(/[^A-Za-z0-9 -]/g, '').trim().replace(/\s+/g, '-') + '/' + z + '_zpid/';
    return 'https://www.zillow.com/homes/' + encodeURIComponent([l.Address, l.City, (l.State + ' ' + l.ZIP).trim()].filter(Boolean).join(', ').replace(/#\s*/g, 'APT ').replace(/\b(apt|unit) APT /gi, '$1 ').replace(/[^A-Za-z0-9 ,-]/g, '').replace(/\s+/g, '-')).replace(/%2C/g, ',') + '_rb/';
  }
  function open(i, how) { var l = rows[i]; if (!l) return; stop(); if (idOf(l) === cur && how === 'scroll') { draw(); return; } cur = idOf(l); want = going = cur; clearTimeout(open.g); open.g = setTimeout(function () { going = ''; draw(); }, 12000); open.t = Date.now(); keep(); draw(); tell({ open: { url: url(l), how: how, id: cur, l: { street: l.Address, city: l.City, state: l.State, zip: l.ZIP, asking: l['List Price'] } } }); }
  /* The page has been open for a few seconds: looked at, the same as opening it in the CRM */
  function look() { var id = cur; if (look.id === id) return; look.id = id; clearTimeout(look.t); look.t = setTimeout(function () { var l = S.allLeads.find(function (x) { return idOf(x) === id; }); if (!l || cur !== id || document.visibilityState !== 'visible') return; if (window.HIST) HIST.note(id, 'Zillow'); stAuto(l, 'Lead Checked'); if (!ST.run[id]) return;
    /* kept at once, because the next lead may be pressed before the CRM has answered */
    if ((l.Status || 'New') === 'New') patch(id, { Status: 'Lead Checked' }); ST.run[id].then(function () { if (OUT[id]) { Object.assign(l, DEAD); return; } patch(id, { Status: l.Status || 'New' }); }); }, 4000); }
  function toRow(i, smooth) { S0.scrollTo({ top: tops[i], behavior: smooth && !matchMedia('(prefers-reduced-motion:reduce)').matches ? 'smooth' : 'auto' }); }
  function step(by) { var i = at(cur); i = i < 0 ? Math.max(0, near) : Math.max(0, Math.min(rows.length - 1, i + by)); if (!rows[i]) return; stop(); cur = idOf(rows[i]); if (tops[i] < S0.scrollTop || tops[i + 1] > S0.scrollTop + S0.clientHeight) toRow(i, false); draw(); clearTimeout(step.t); step.t = setTimeout(function () { open(i, 'key'); }, 450); }
  /* Only his own scrolling opens pages, never the list moving by itself. */
  function mine() { moved = true; clearTimeout(step.t); }
  function scrolled() { last = Date.now(); if (!scrolled.f) scrolled.f = requestAnimationFrame(function () { scrolled.f = 0; draw(); }); if (!moved) return; clearTimeout(timer); if (auto) timer = setTimeout(function () { if (moved && !hand) { var i = near; open(i, 'scroll'); } }, 900); }
  var hand = false;

  /* The page that is open on Zillow, also when he got there without this list */
  function home(h) {
    var k = homeKey(h.street, h.zip); if (!k) return; var sure = h.lead && S.allLeads.find(function (l) { return idOf(l) === String(h.lead); }), hit = sure || rows.concat(S.allLeads || []).find(function (l) { return homeKey(l.Address, l.ZIP) === k; }), id = hit ? idOf(hit) : '';
    if (id && /^\d+$/.test(h.zpid) && ZP[id] !== String(h.zpid)) { ZP[id] = String(h.zpid); save('qs_zl_zp', ZP); }
    /* the page he is leaving may still say its own name */
    if (want && id !== want && Date.now() - open.t < 1500) return; want = ''; if (going) { going = ''; draw(); } if (id === cur) { if (id) look(); return; } cur = id; keep(); if (!moved && id) { var i = at(id); if (i >= 0 && (tops[i] < S0.scrollTop || tops[i + 1] > S0.scrollTop + S0.clientHeight)) toRow(i, true); } draw(); if (id) look();
  }

  /* ---- Search: the CRM's own filters, in one sheet ---- */
  var plain = renderLeads;
  table = function (r) { table.r = r; return ''; };
  bindRows = function () { fill(table.r || [], !bindRows.quiet); table.r = null; };
  renderLeads = function (el) {
    var y = el.scrollTop; plain(el); sheet = el; el.scrollTop = y;
    var h = document.createElement('div'); h.className = 'zl-sh'; h.innerHTML = '<b>Search leads</b><button class="btn sm" id="zlX">Close</button>'; el.prepend(h); $('#zlX').onclick = shut;
    var d = document.createElement('div'); d.className = 'zl-d'; d.innerHTML = '<h3>What I have done</h3><div>' + Object.keys(DONE).map(function (k) { return '<button type="button" data-k="' + k + '" aria-pressed="' + (S.f.done.indexOf(k) >= 0) + '">' + DONE[k] + '</button>'; }).join('') + '</div>'; $('.fbar .q', el).after(d);
    $$('button', d).forEach(function (b) { b.onclick = function () { var k = b.dataset.k, on = S.f.done.indexOf(k) < 0, was = S.f.done.length; S.f.done = on ? S.f.done.concat(k) : S.f.done.filter(function (x) { return x !== k; });
      /* What he did with a lead that has expired since counts too */
      if (!was && S.f.ls === 'Active') S.f.ls = ''; else if (!S.f.done.length && !S.f.ls) S.f.ls = 'Active'; saveF(); b.setAttribute('aria-pressed', on); $('#fl').value = S.f.ls; var r = filtered(), n = r.length; fill(r, true); $('#fpok').textContent = 'Show ' + n.toLocaleString() + (n === 1 ? ' lead' : ' leads'); }; });
    var t = document.createElement('h3'); t.className = 'zl-k'; t.textContent = 'Lists and buyers'; $('.fbar2', el).prepend(t); $('#fpok').onclick = shut;
  };
  function find() { S.page = 0; bindRows.quiet = true; renderLeads($('#v-leads')); bindRows.quiet = false; $('#v-leads').scrollTop = 0; document.body.classList.add('zl-find'); setTimeout(function () { var q = $('#fq'); if (q) q.focus(); }, 60); }
  function shut() { document.body.classList.remove('zl-find'); $('#zlFind').focus(); }
  goLeads = function (f) { S.f = Object.assign({}, FDEF); saveF(); S.page = 0; renderLeads($('#v-leads')); };

  /* ---- the parts of the CRM page that have no place here ---- */
  S.view = 'leads'; S.per = 1e9; S.calcs = 1; renderShell = route = function () {}; openLead = function () {}; softRender = function () { soon(); };
  render = function () { soon(); };
  askKey = function () { $('#zlN').textContent = 'Open your CRM once'; say('<b>Open your CRM once in this browser.</b>The list is the CRM\'s own, so it needs to be signed in. It loads here by itself as soon as the CRM has opened.<br><a class="btn pri" href="https://leomartinezqs.github.io/qs-crm/" target="_blank" rel="noopener">Open the CRM</a>'); try { localStorage.removeItem('qs_key'); } catch (e) {} KEY = ''; };
  function say(h) { C0.style.height = 'auto'; C0.innerHTML = '<div class="zl-e">' + h + '</div>'; rows = []; high = []; ix = {}; drawn = {}; heads.k = ''; }
  function start() {
    try { KEY = localStorage.getItem('qs_key') || ''; } catch (e) { KEY = ''; } if (!KEY) { askKey(); return; } if (start.on) return; start.on = true; say('<div class="spin"></div>Opening your leads...');
    Promise.all([cget('boot'), cget('marks'), cget('zlmore'), styled]).then(function (x) {
      if (x[1]) { MK = x[1]; HAVE = true; } var m = x[2] || {}; NT.list = m.nt || []; OS.list = m.os || []; if (window.TEXTS && TEXTS.sched) TEXTS.sched.list = m.tx || [];
      if (x[0] && x[0].rows) { applyBoot(x[0]); first1(); setTimeout(again, 4000); return; }
      return pull().then(function () { first1(); marks(); });
    }).catch(function (e) { start.on = false; if (/Access denied/.test(String(e && e.message || e))) { askKey(); return; } if (!KEY || S.allLeads && S.allLeads.length) return; say('<b>The CRM did not answer.</b>Check the internet connection, then try again.<br><button class="btn pri" id="zlTry">Try again</button>'); $('#zlTry').onclick = start; });
  }
  /* Back where he was on the last page */
  function first1() {
    refresh(); clearTimeout(soonT); var t = saved.top || [], i = at(t[0]), c = at(cur);
    if (i >= 0) S0.scrollTop = tops[i] + t[1]; else if (c >= 0) toRow(c, false);
    near = first(S0.scrollTop + 30); draw(); drain(); undoable(); flush(); if (window.HIST) HIST.send(); tell({ ready: 1 });
  }
  /* What changed on this computer since the CRM's list was read: on top of the list until the CRM's own has it */
  var PATCH = read('qs_zl_patch');
  function patch(id, set) { PATCH[id] = Object.assign(PATCH[id] || {}, set, { _at: Date.now() }); save('qs_zl_patch', PATCH); }
  function patched() { S.allLeads.forEach(function (l) { var p = PATCH[idOf(l)]; if (p) for (var c in p) if (c !== '_at') l[c] = p[c]; }); }
  /* Calls, texts, offers and new homes from the calculator's page (panel.js), which is another page of the same panel */
  function drain() { var q = read('qs_zl_did').q; if (!q || !q.length || !S.allLeads) return; save('qs_zl_did', {}); q.forEach(did); }
  addEventListener('storage', function (e) { if (e.key === 'qs_zl_did' && e.newValue) drain(); });
  var AGE = 6e5;
  function old() { return !(Date.now() - (read('qs_zl_t').at || 0) < AGE); }
  /* The CRM's list over the internet. What was changed here before it was read is in it by then. */
  function pull() {
    var t0 = Date.now(); return callQ('getBootstrap').then(function (b) {
      cset('boot', b); save('qs_zl_t', { at: t0 }); Object.keys(PATCH).forEach(function (id) { if (PATCH[id]._at < t0 - 30000) delete PATCH[id]; }); save('qs_zl_patch', PATCH); applyBoot(b); soon(); });
  }
  var plainBoot = applyBoot; applyBoot = function (b) { plainBoot(b); patched(); };
  /* Every ten minutes at most, and only when he stays on a home: going through the leads never waits for this. */
  function again() { if (KEY && S.allLeads) flush(); if (!KEY || document.visibilityState !== 'visible' || Date.now() - last < 3000 || document.body.classList.contains('zl-find')) return; if (old()) pull().catch(function () {}); if (!(Date.now() - (read('qs_zl_m').at || 0) < AGE)) marks(); }
  function marks() {
    callQ('leadMarks').then(function (m) { MK = m || {}; HAVE = true; cset('marks', MK); save('qs_zl_m', { at: Date.now() }); Object.keys(KEEP).forEach(function (id) { var a = KEEP[id], b = MK[id] || {}; if (['call', 'text', 'offer'].every(function (k) { return !a[k] || b[k] >= a[k]; })) delete KEEP[id]; }); save('qs_zl_marks', KEEP); soon(); }, function () {});
    callQ('getNotes').then(function (r) { NT.list = r || []; more(); soon(); }, function () {}); osTick(); if (window.TEXTS && TEXTS.sched) TEXTS.sched.load().then(more, function () {}); STARS.load();
  }
  var badge = osBadge, osHad = ''; osBadge = function () { badge(); var k = JSON.stringify([OS.list, txQ()]); if (k !== osHad) { osHad = k; more(); soon(); } };
  function more() { cset('zlmore', { nt: NT.list, os: OS.list, tx: txQ() }); }
  /* What was done on the listing just now shows here at once. */
  function did(m) {
    var l = S.allLeads.find(function (x) { return idOf(x) === String(m.id); });
    if (!l && m.lead) { l = {}; S.cols.forEach(function (c) { l[c] = m.lead[c] == null ? '' : m.lead[c]; }); l.ZIP = fixZip(l.ZIP); S.allLeads.push(l); want = ''; if (!cur) cur = idOf(l); cget('boot').then(function (b) { if (b && b.rows) { b.rows.push(b.cols.map(function (c) { return l[c]; })); cset('boot', b); } }); }
    if (l && m.set) { for (var c in m.set) l[c] = m.set[c]; patch(String(m.id), m.set); }
    if (m.mark) { var k = KEEP[m.id] = KEEP[m.id] || {}; ['call', 'text', 'offer'].forEach(function (x) { if (m.mark[x]) k[x] = late(k[x], m.mark[x]); }); if (m.mark.letter) k.letter = 1; save('qs_zl_marks', KEEP); }
    soon();
  }

  /* ---- the screen ---- */
  var css = document.createElement('link'); css.rel = 'stylesheet'; css.href = 'zlist.css?v=4'; var styled = new Promise(function (ok) { css.onload = css.onerror = ok; }); document.head.appendChild(css);
  document.documentElement.classList.add('zl'); document.body.classList.add('zl');
  $('#app').innerHTML = '<div id="zl"><div class="zl-h"><div class="zl-t" id="zlU" hidden><span role="status"></span><button class="btn sm" id="zlUndo">Undo</button></div><div class="zl-t" id="zlT"><b id="zlN">Leads</b><span id="zlP"></span></div><div class="zl-w"><button class="btn" id="zlPrev" aria-label="Previous lead" title="Previous lead"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 5l-7 7 7 7"/></svg></button><button class="btn" id="zlPass"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="8.500"/><path d="M6 18 18 6"/></svg><span>Pass</span></button><button class="btn pri" id="zlNext" title="Next lead">Next</button><button class="btn" id="zlShow" aria-expanded="false">Show</button></div><div class="zl-a"><button class="btn" id="zlFind"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="6.5"/><path d="m16 16 4.500 4.500"/></svg>Search</button><button class="btn" id="zlStar" aria-pressed="false"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m12 3.200 2.700 5.600 6.100.8-4.500 4.300 1.100 6.100-5.400-3-5.400 3 1.100-6.100L3.200 9.600l6.100-.8z"/></svg>Starred</button></div><div class="zl-on" id="zlOn"></div></div>' +
    '<div id="zlS" tabindex="0" aria-label="Leads"><div id="zlC"></div></div><div class="zl-f"><label class="chk"><input type="checkbox" id="zlAuto"> Open the page when I stop scrolling</label></div></div><section class="view" id="v-leads"></section>';
  S0 = $('#zlS'); C0 = $('#zlC'); $('#zlAuto').checked = auto;
  $('#zlAuto').onchange = function () { auto = this.checked; stop(); keep(); draw(); };
  $('#zlFind').onclick = find; $('#zlPrev').onclick = function () { go(-1); }; $('#zlNext').onclick = function () { go(1); }; $('#zlPass').onclick = pass; $('#zlUndo').onclick = undo; $('#zlShow').onclick = function () { tell({ toggle: 1 }); };
  $('#zlStar').onclick = function () { S.f.star = !S.f.star; S.f.ls = S.f.star ? '' : 'Active'; saveF(); fill(filtered(), true); };
  S0.addEventListener('scroll', scrolled, { passive: true });
  ['wheel', 'touchmove'].forEach(function (k) { S0.addEventListener(k, mine, { passive: true }); });
  /* Dragging the scroll bar: wait until it is let go */
  S0.addEventListener('pointerdown', function (e) { if (e.target === S0) { mine(); hand = true; } }); addEventListener('pointerup', function () { if (hand) { hand = false; scrolled(); } });
  C0.addEventListener('pointerdown', function () { held = true; }); ['pointerup', 'pointercancel', 'blur'].forEach(function (k) { addEventListener(k, function () { held = false; }); });
  C0.addEventListener('click', function (e) { var r = e.target.closest('.zl-r'); if (!r) return; if (rows[+r.dataset.i] && window.HIST) HIST.note(idOf(rows[+r.dataset.i]), 'Zillow'); open(+r.dataset.i, 'click'); });
  document.addEventListener('keydown', function (e) {
    if (document.body.classList.contains('zl-find')) { if (e.key === 'Escape') shut(); return; } if (/INPUT|SELECT|TEXTAREA/.test(e.target.tagName)) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); step(e.key === 'ArrowDown' ? 1 : -1); } else if (/^(PageDown|PageUp|Home|End| )$/.test(e.key) && e.target === S0) mine(); else if (e.key === '/') { e.preventDefault(); find(); }
  });
  addEventListener('resize', function () { if (rows.length) { C0.style.height = tops[rows.length] + Math.max(0, S0.clientHeight - high[rows.length - 1]) + 'px'; draw(); } });
  document.addEventListener('qs-stars', function () { tell({ stars: 1 }); });
  document.addEventListener('qs-key', function () { if (!KEY) start(); });
  addEventListener('message', function (e) {
    var m = e.data; if (e.source !== parent || e.origin !== HOST || !m || !m.qsList) return;
    if (m.box) { var bx = m.box === 'box', off = bx && !m.open; document.body.classList.toggle('zl-box', bx); $('#zlShow').textContent = m.open ? 'Hide' : 'Show'; $('#zlShow').setAttribute('aria-expanded', !!m.open); ['.zl-a', '#zlOn', '#zlS', '.zl-f'].forEach(function (q) { $(q).inert = off; }); if (off) document.body.classList.remove('zl-find'); }
    if (m.theme === 'dark' || m.theme === 'light') applyTheme(m.theme); if (m.home && S.allLeads) home(m.home); if (m.did && S.allLeads) did(m.did); if (m.stars) STARS.load(); if (m.say) toast(String(m.say), 5000); if (m.missed) { cur = want = going = ''; draw(); }
  });
  /* Homes that came in, and what was done elsewhere */
  setInterval(again, 60000); addEventListener('pagehide', function () { if (rows.length) keep(); });
  tell({ hello: 1 }); start();
})();
