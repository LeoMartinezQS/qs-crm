/* Contracts (Leo, Dec 25 2026: "rebuild the same exact setup" of autocontracts.homes in the CRM). One set of deal details makes the
   purchase contract and the assignment, the lead fills most of it in, and the Contracts page keeps every deal, its dates and its log.
   The wording, dates and PDF are in contract-docs.js, saving and signing in apps-script/CRM-backend-contracts.gs, and the page the
   other side signs on is sign.html. Nothing goes to anybody until a button here is pressed. */
(function () {
  'use strict';
  var D = CDOCS, T = { list: [], tpl: {}, setup: {}, files: [], me: { name: '', role: 'owner' }, team: null, log: null, ready: false, off: false, err: '', tab: 'list', q: '', stage: '', edit: null, bulk: null }, E = null;
  var STD = { buyer: 'QS CAPITAL LLC', signer: '', signerTitle: '', emd: '1000', emdDays: '3', emdAfter: 'insp', inspDays: '10', closeDays: '30', fee: '10000', aDeposit: '5000', aDepositDays: '2', costs: 'buyer' };
  var STAGES = ['Draft', 'Out for signature', 'Signed', 'Assigned', 'Closed', 'Cancelled'], TONE = { 'Out for signature': 'warn', Signed: 'good', Assigned: 'new', Closed: 'good' };
  function why(e) { var m = String(e && e.message || e); return /unknown (action|function)/i.test(m) ? 'Contracts are not switched on in the CRM backend yet.' : /failed to fetch|networkerror|load failed/i.test(m) ? 'The connection dropped, so this was not saved. Try again.' : m; }
  /* The same steps as in the backend, which is what really decides: 1 look, 2 make drafts, 3 sign and send, 4 the team. */
  function can(n) { return ({ viewer: 1, maker: 2, manager: 3, owner: 4 }[T.me.role] || 0) >= n; }
  var ROLE = { viewer: ['Can look', 'Sees every contract, downloads PDFs and files.'], maker: ['Can make drafts', 'Also makes and changes drafts, adds files and ticks off dates.'], manager: ['Can sign and send', 'Also signs for the company, sends links and changes templates.'] };
  function set(k) { return T.setup[k] || STD[k] || ''; }
  function today() { return S.today || new Date().toISOString().slice(0, 10); }
  function short(s) { return s ? new Date(s + 'T12:00:00').toLocaleDateString([], { month: 'short', day: 'numeric' }) : ''; }
  function put(c) { T.list = [c].concat(T.list.filter(function (x) { return x.id !== c.id; })).sort(function (a, b) { return b.created - a.created; }); T.log = null; if (E && E.c && E.c.id === c.id) E.c = c; redraw(); }
  function load() {
    if (!KEY) return Promise.resolve();
    var was = T.ready ? T.list : null;
    return callQ('contractsAll').then(function (r) { T.list = r.contracts || []; T.tpl = r.templates || {}; T.setup = r.setup || {}; T.files = r.files || []; T.me = r.me || { name: '', role: 'owner' }; Object.keys(T.tpl).forEach(function (id) { var t = T.tpl[id]; D.add(id, t.name, t.for, t.text); }); events(); T.ready = true; T.off = false; T.err = ''; redraw(); signedNow(was); }, function (e) { T.off = /unknown (action|function)/i.test(e.message); T.err = why(e); redraw(); });
  }
  /* Someone signed on their own page: show it on the lead and in the open window, unless something there is not saved yet. */
  function signedNow(was) {
    T.list.forEach(function (c) { var o = was && was.filter(function (x) { return x.id === c.id; })[0]; if (o && c.signed && !o.signed) relead(c); });
    var n = E && E.c && T.list.filter(function (x) { return x.id === E.c.id; })[0];
    if (n && E.panel.indexOf('em-') === 0 && n.sign[kind()] && allIn(n.sign[kind()])) E.panel = '';
    if (n && !E.busy && !E.panel && JSON.stringify(E.deal) === E.saved && JSON.stringify(n) !== JSON.stringify(E.c)) { got(n); form(); }
  }
  function redraw() {
    if (S.view === 'contracts' && $('#ctBody')) body();
    if (S.view === 'dash') { var el = $('#ctDash'); if (el) dash(el); }
    if (S.cur && $('#ctSec')) { leadPart(S.cur); if (S.step) nextDraw(S.cur); }
    var n = T.list.reduce(function (a, c) { return a + soon(c, 1).length; }, 0), b = $('#ctCnt'); if (b) { b.textContent = n; b.style.display = n ? '' : 'none'; }
  }
  function open(c) { return ['Closed', 'Cancelled'].indexOf(c.stage) < 0; }
  function dates(c) { return D.deadlines(c.deal, c.signed, c.assigned).map(function (x) { x.done = !!(c.done && c.done[x.k]); return x; }); }
  /* Open dates that are late or at most n days away. */
  function soon(c, n) { var lim = D.addDays(today(), n); return open(c) ? dates(c).filter(function (x) { return !x.done && x.on <= lim; }) : []; }
  function late(x) { return x.on < today(); }
  function due(x) { return x.t + (late(x) ? ' was ' : ' ') + (x.on === today() ? 'today' : short(x.on)); }
  function ofLead(L) { var id = String(L['Lead ID']); return T.list.filter(function (c) { return c.leadId === id; }); }
  function stag(c) { return '<span class="tag ' + (TONE[c.stage] || 'off') + '">' + esc(c.stage) + '</span>'; }
  /* The words of a paper: the template picked on this contract, else your version of the standard one, else the standard one. */
  function tplOf(doc, d) { if (doc === 'notice') return D.noticeText(d || {}); var id = String(doc).split(':')[0], own = d && T.tpl[doc === 'purchase' ? d.tplP : doc === 'assignment' ? d.tplA : '']; if (id === 'purchase') id = D.buyId(d); return (own || T.tpl[id] || D.DOCS[id]).text; }
  function nameOf(doc) { var n = String(doc).split(':')[1], x = D.docOf(doc); return (x ? x.name : 'Document') + (n ? ' ' + n : ''); }
  function extras(d) { return String(d.docs || '').split(',').filter(function (x) { return x && D.docOf(x); }); }
  function filesOf(c) { return c ? T.files.filter(function (f) { return f.contract === c.id; }) : []; }
  function ownTpl(f) { return Object.keys(T.tpl).filter(function (id) { return D.STD.indexOf(id) < 0 && T.tpl[id].for === f; }); }
  function deal(c) { return Object.assign({}, c.deal, { signedOn: c.signed || '' }); }

  /* ---------- a new contract from a lead ---------- */
  function fresh(L) {
    var d = { pay: 'cash', occupied: 'vacant', closeDate: D.bizDays(D.addDays(today(), (+set('closeDays') || 30) - 1), 1) };
    ['buyer', 'signer', 'signerTitle', 'buyerEmail', 'buyerPhone', 'escrow', 'emd', 'emdDays', 'emdAfter', 'inspDays', 'fee', 'aDeposit', 'aDepositDays', 'costs'].forEach(function (k) { if (set(k)) d[k] = set(k); });
    if (!L) return d;
    Object.assign(d, { address: L.Address || '', city: L.City || '', state: L.State || '', zip: L.ZIP || '', county: L.County || '', year: L['Year Built'] || '' });
    if (window.OFFM) Object.assign(d, OFFM.contract(L)); /* a home that is not listed: the owner on record and the parcel */
    ['agentName', 'agentEmail'].forEach(function (k, i) { var v = String(L[['Agent Name', 'Agent Email'][i]] || '').split(/[,;]/)[0].trim(); if (v) d[k] = v; });
    var p = D.num(L['Offer Amount']); if (p > 0) d.price = String(Math.round(p)); if (CK.v && CK.id === String(L['Lead ID']) && CK.v.fee > 0) d.fee = String(Math.round(CK.v.fee));
    return d;
  }
  /* ---------- what they accepted ----------
     The offers in the email that went out, or else the numbers in the calculator. One press puts every number of that offer in the contract. */
  var OFFER = ['pay', 'price', 'sfDown', 'sfRate', 'sfPay', 'sfYears', 'bal', 'piti', 'ryLoan'];
  function fromCalc(L) {
    var o = OF.opts, out = []; if (!CK.v || CK.id !== String(L['Lead ID']) || window.OFFM && OFFM.is(L)) return out; /* with no offer email, the price is the one the owner said yes to, typed in */
    try { OF.opts = { cash: 1, sf: 1, st: CK.v.bal > 0, hy: CK.v.bal > 0, ry: 1 }; out = D.offers(offerParts(L).parts.map(function (p) { return '<p>' + p[0] + '</p>' + p.slice(1).join('</p>'); }).join('</p>')); } catch (e) { out = []; } finally { OF.opts = o; }
    return out;
  }
  function start(L) {
    editor(null, fresh(L), L ? String(L['Lead ID']) : ''); if (!L) return;
    var id = String(L['Lead ID']), here = function () { return E && !E.c && E.leadId === id; }, sent = mailActs(L).filter(function (e) { return e.offer; })[0], calc = fromCalc(L);
    E.pick = { list: calc, from: 'the calculator', wait: !!sent }; picks();
    if (sent) callQ('getEmail', { addr: sent.addr, dir: 'out', at: sent.a.at, when: sent.a.when, subject: '', hint: L.Address }).then(function (r) { var m = r && r.found && r.messages[r.focus]; return m ? D.offers(m.html || m.body) : []; }, function () { return []; }).then(function (o) {
      if (!here()) return; E.pick = o.length ? { list: o, from: 'the offer you sent ' + String(sent.a.when || '').split(/,? \d{1,2}:/)[0] } : { list: calc, from: 'the calculator', lost: 1 }; picks(); if (o.length === 1 && !E.touched) take(0); });
    else { var i = calc.map(function (o) { return o.pay; }).indexOf(CK.tab === 'flip' || CK.tab === 'br' ? 'cash' : CK.tab); if (i >= 0) take(i); }
    if (!pfUrl()) return;
    pfCall('getOwner', id).then(function (r) { var o = r && r.owner || {}, n = o.manual_owner || o.owner_name; if (!n || !here() || E.deal.seller) return;
      E.deal.seller = n; var i = $('#ctr [data-k=seller]'); if (i) i.value = n; note('The seller name is the owner of record. Check it against the title before you send anything.'); preview(); }, function () {});
  }
  function picks() {
    var el = $('#ctPick'), p = E && E.pick; if (!el) return; if (!p || E.c || !p.list.length && !p.wait) { el.innerHTML = ''; return; }
    el.innerHTML = '<div class="ct-k"><p><b>What did they accept?</b> ' + (p.wait ? 'Reading the offer you sent...' : 'From ' + esc(p.from) + '.' + (p.lost ? ' The email you sent could not be read, so check these against it.' : '')) + '</p>' + (p.wait ? '' : '<div class="ct-c">' + p.list.map(function (o, i) { return '<button class="btn sm' + (p.on === i ? ' pri' : '') + '" aria-pressed="' + (p.on === i) + '" data-pk="' + i + '">' + D.WAYS[o.pay] + ' ' + D.usd(o.price) + '</button>'; }).join('') + '</div>') + '</div>';
    $$('[data-pk]', el).forEach(function (b) { b.onclick = function () { take(+b.dataset.pk); }; });
  }
  function take(i) {
    var o = E.pick.list[i], d = E.deal, L = (S.cur && String(S.cur['Lead ID']) === E.leadId) ? S.cur : null, say = [];
    OFFER.forEach(function (k) { delete d[k]; if (o[k] !== undefined && o[k] !== null) d[k] = String(o[k]); });
    if (o.pay === 'hy' && !d.piti && CK.v && CK.id === E.leadId && CK.v.piti > 0) d.piti = String(Math.round(CK.v.piti));
    if (o.closeIn) d.closeDate = D.addDays(today(), o.closeIn);
    E.pick.on = i; E.panel = '';
    if (o.off !== undefined) say.push('The offer promised ' + D.usd(o.off) + ' in cash to the seller, but the price less the loan is ' + D.usd(o.price - o.bal) + '. Fix one of the numbers first.');
    if ((o.pay === 'st' || o.pay === 'hy') && L) say.push('The loan balance and payment are estimates until you have the mortgage statement.');
    if (o.pay === 'sf' && L && +L['Est Loan Balance'] > o.sfDown) say.push('The seller may owe about ' + D.usd(Math.round(+L['Est Loan Balance'])) + ', more than the down payment, so the loan could not be paid off at closing. Ask the agent.');
    picks(); form(); all(); note(say.join(' ') || 'The numbers of that offer are in. Check them once.', o.off !== undefined || o.pay === 'sf' && say.length);
  }

  /* ---------- the window: boxes on the left, the contract on the right ---------- */
  var FORM = [
    ['Property', 'p', [['address', 'Address', 2], ['city', 'City'], ['state', 'State'], ['zip', 'ZIP'], ['county', 'County'], ['parcel', 'Parcel number'], ['year', 'Year built'], ['legal', 'Legal description', 2, 'Leave empty to use the one from the title company'], ['includes', 'What stays with the house', 2, 'Stove, fridge, shed'], ['occupied', 'At closing', 2, { vacant: 'Empty', tenants: 'Sold with its tenants' }]]],
    ['Seller', 'p', [['seller', 'Seller, full legal name', 2], ['sellerEmail', 'Seller email'], ['sellerPhone', 'Seller phone'], ['agentName', 'Listing agent'], ['agentEmail', 'Listing agent email'], ['seller2', 'Second owner, if there is one'], ['seller2Email', 'Second owner email']]],
    ['Price and terms', 'p', [['price', 'Purchase price'], ['pay', 'Kind of deal', 1, D.WAYS], ['sfDown', { ry: 'Cash to the seller at closing', x: 'Down payment' }, 1, '', 'sf hy ry'], ['bal', { ry: 'Seller owes on the mortgage', x: 'Still owed on their loan' }, 1, { ry: '0 if there is none', x: '' }, 'st hy ry'], ['piti', 'Their monthly payment', 1, '', 'st hy'], ['lender', 'Their mortgage company', 1, '', 'st hy'], ['behind', 'Are they behind on it?', 2, { '': 'Ask the seller or the agent', no: 'No, it is paid up to date', late: 'Yes, behind', foreclosure: 'Yes, and a foreclosure has started' }, 'st hy'], ['ryLoan', 'New first loan', 1, '', 'ry'], ['sfRate', 'Seller loan, interest %', 1, '', 'sf hy ry'], ['sfPay', 'Seller loan, monthly payment', 1, '', 'sf hy ry'], ['sfYears', 'Last payment after (years)', 1, '', 'sf hy ry'], ['closeDate', 'Close on or before', 1, 'date'], ['inspDays', 'Inspection, business days'], ['emd', 'Deposit'], ['emdDays', 'Deposit due in, business days'], ['emdAfter', 'Counted from', 2, { insp: 'The end of the inspection', sign: 'The day everyone signed' }], ['escrow', 'Title company or closing attorney', 2, 'Leave empty to pick it later'], ['costs', 'Closing costs', 2, { buyer: 'We pay both sides', each: 'Each side pays its own' }], ['extra', 'Additional terms', 2, 'area']]],
    ['Your side', 'p', [['buyer', 'Your company'], ['signer', 'Who signs, full legal name'], ['signerTitle', 'Title'], ['buyerEmail', 'Your email'], ['buyerPhone', 'Your phone']]],
    ['End buyer', 'a', [['assignee', 'End buyer or their company', 2], ['assigneeSigner', 'Who signs, if it is a company', 2], ['assigneeEmail', 'Email'], ['assigneePhone', 'Phone'], ['fee', 'Assignment fee'], ['aDeposit', 'Their deposit'], ['aDepositDays', 'Due in, business days'], ['aExtra', 'Additional terms', 2, 'area']]]
  ];
  /* What the open paper asks for on top of that. */
  function groups() {
    var g = FORM.slice(), pick = function (f, k) { var o = { '': 'The standard wording' }; ownTpl(f).forEach(function (id) { o[id] = T.tpl[id].name; }); return ['Template', k, [[k === 'p' ? 'tplP' : 'tplA', 'Wording to use', 2, o]]]; }, id = String(E.doc).split(':')[0];
    if (ownTpl('purchase').length) g.push(pick('purchase', 'p')); if (ownTpl('assignment').length) g.push(pick('assignment', 'a'));
    if (id === 'extension') g.unshift(['Extension', 'x', [['newClose', 'New closing date', 2, 'date']]]); if (id === 'cancel') g.unshift(['Cancellation', 'x', [['refund', 'The deposit goes to', 2, { buyer: 'Us', seller: 'The seller' }]]]);
    return g;
  }
  function field(f, d, off) {
    var by = function (o) { return o[d.pay] === undefined ? o.x : o[d.pay]; }, v = d[f[0]] == null ? '' : d[f[0]], x = f[3] && f[3].x !== undefined ? by(f[3]) : f[3], name = f[1].x ? by(f[1]) : f[1], a = ' data-k="' + f[0] + '"' + (off ? ' disabled' : ''), h;
    if (x && typeof x === 'object') h = '<select' + a + '>' + Object.keys(x).map(function (k) { return '<option value="' + k + '"' + (k === String(v || Object.keys(x)[0]) ? ' selected' : '') + '>' + esc(x[k]) + '</option>'; }).join('') + '</select>';
    else if (x === 'area') h = '<textarea rows="3"' + a + '>' + esc(v) + '</textarea>';
    else h = '<input' + a + (x === 'date' ? ' type="date"' : x ? ' placeholder="' + esc(x) + '"' : '') + ' value="' + esc(v) + '">';
    return '<label class="' + (f[2] === 2 ? 'full' : '') + '">' + esc(name) + h + '</label>';
  }
  function locked(side) { var c = E.c; if (!can(2)) return true; if (side === 'x') return !!c && (!open(c) || !!c.sign[kind()]); return !!c && (!open(c) || (side === 'p' ? !!(c.sign.purchase || c.signed) : !!(c.sign.assignment || c.assigned))); }
  function editor(c, d, leadId, doc) {
    var ov = $('#ofr'); if (!ov) { ov = document.createElement('div'); ov.id = 'ofr'; document.body.appendChild(ov); }
    E = { c: c, deal: Object.assign({}, d), leadId: leadId || '', doc: doc || (c && c.signed && !c.assigned && open(c) ? 'assignment' : 'purchase'), dirty: !c, saved: JSON.stringify(d), panel: '' };
    ov.innerHTML = '<div class="obox ctb" id="ctr" role="dialog" aria-label="Contract"><div class="oh"><b>Contract</b><span class="city" id="ctHead"></span><button class="btn sm" id="ctX">Close</button></div><div class="ct-top" id="ctTop"></div><div id="ctPick"></div><div class="ct-g"><div class="ct-f" id="ctForm"></div><div class="ct-r"><div class="ct-t" id="ctTabs"></div><div id="ctAct"></div><div class="ct-p" id="ctPrev"></div></div></div>' +
      '<div class="of"><span class="city" id="ctNote"></span><span id="ctMore"></span><button class="btn pri" id="ctSave">Save</button></div></div>';
    ov.classList.add('on');
    $('#ctX').onclick = close; $('#ctr').onkeydown = function (e) { if (e.key === 'Escape') { e.stopPropagation(); close(); } };
    $('#ctSave').onclick = function () { save().catch(function () {}); };
    form(); all();
  }
  function close() { if (!E || E.busy) return; if (JSON.stringify(E.deal) !== E.saved && !confirm('Close without saving your changes?')) return; E = null; var ov = $('#ofr'); ov.classList.remove('on'); ov.innerHTML = ''; redraw(); }
  function note(t, bad) { var n = $('#ctNote'); if (n) { n.textContent = t || ''; n.classList.toggle('txer', !!bad); } }
  function form() {
    var el = $('#ctForm'), y = el.scrollTop, side = E.doc !== 'files' && /^assign/.test(D.docOf(E.doc).for) ? 'a' : 'p', kd = D.docOf(E.doc) ? E.doc : 'purchase';
    el.innerHTML = (!can(2) ? '<p class="note">Your access lets you look at contracts and download them.</p>' : (kd === 'purchase' || kd === 'notice' || kd === 'loan' || kd === 'assignment') && locked(side) && open(E.c) ? '<p class="note">These words are ' + ((side === 'p' ? E.c.signed : E.c.assigned) ? 'signed' : 'out for signature') + ', so they cannot change.</p>' : '') +
      groups().sort(function (a, b) { var o = function (g) { return g[1] === 'x' ? 0 : g[1] === side ? 1 : 2; }; return o(a) - o(b); }).map(function (g) { return '<fieldset><legend>' + g[0] + '</legend><div class="form">' + g[2].filter(function (f) { return !f[4] || f[4].split(' ').indexOf(E.deal.pay) >= 0; }).map(function (f) { return field(f, E.deal, locked(g[1])); }).join('') + '</div></fieldset>'; }).join('');
    el.scrollTop = y;
    $$('[data-k]', el).forEach(function (i) { i.oninput = function () { var v = i.value, k = i.dataset.k; if (k === 'state') v = v.toUpperCase().slice(0, 2); if (v === '') delete E.deal[k]; else E.deal[k] = v; E.touched = 1; E.panel = ''; if (k === 'pay') { form(); tabs(); $('#ctForm [data-k=pay]').focus(); } if (k === 'pay' || k === 'behind') head(); preview(); act(); }; });
  }
  function all() { head(); tabs(); act(); preview(); }
  function head() {
    picks();
    var c = E.c, may = can(2); $('#ctHead').textContent = [E.deal.address, E.deal.city].filter(Boolean).join(', ') + (c ? ', ' + c.id : '');
    var ds = c ? dates(c) : [], r = issues(E.deal).map(function (t) { return { t: t }; }).concat(D.rules(E.deal));
    $('#ctTop').innerHTML = (c ? stag(c) : '<span class="tag off">Not saved yet</span>') + (c && c.signed ? '<span>Signed ' + short(c.signed) + '</span>' : '') + (c && c.assigned ? '<span>Assigned ' + short(c.assigned) + '</span>' : '') +
      ds.map(function (x) { return '<label class="chk' + (!x.done && late(x) ? ' txer' : '') + '"><input type="checkbox" data-dn="' + x.k + '"' + (x.done ? ' checked' : '') + (open(c) && may ? '' : ' disabled') + '> ' + esc(x.t) + ' ' + short(x.on) + '</label>'; }).join('') +
      (r.length ? '<ul class="owarn">' + r.map(function (x) { return '<li>' + esc(x.t) + '</li>'; }).join('') + '</ul>' : '');
    $$('[data-dn]').forEach(function (b) { b.onchange = function () { b.disabled = true; callQ('contractDone', c.id, b.dataset.dn, b.checked).then(function (n) { put(n); if (E) head(); }, function (e) { note(why(e), 1); head(); }); }; });
    var m = []; if (c && c.stage === 'Draft' && may) m.push(['del', 'Delete draft']); if (c && open(c) && c.stage !== 'Draft' && can(3)) m.push(['can', 'Cancel contract']); if (c && open(c) && c.signed && can(3)) m.push(['close', 'Mark closed']); if (c && may) m.push(['copy', 'Use as a new one']);
    $('#ctMore').innerHTML = m.map(function (x) { return '<button class="btn" data-m="' + x[0] + '">' + x[1] + '</button>'; }).join(' ');
    $$('[data-m]').forEach(function (b) { b.onclick = function () { more(b.dataset.m); }; }); $('#ctSave').style.display = c && !open(c) || !may ? 'none' : '';
  }
  function more(k) {
    var c = E.c;
    if (k === 'copy') { var d = Object.assign({}, E.deal); ['seller', 'sellerEmail', 'sellerPhone', 'seller2', 'seller2Email', 'address', 'parcel', 'legal', 'zip', 'county', 'city', 'year', 'assignee', 'assigneeSigner', 'assigneeEmail', 'assigneePhone', 'docs', 'newClose', 'refund', 'agentName', 'agentEmail', 'bal', 'piti', 'lender', 'behind'].forEach(function (x) { delete d[x]; }); d.closeDate = D.addDays(today(), +set('closeDays') || 30); editor(null, d, ''); note('The terms are copied. Fill in the new house and seller.'); return; }
    if (!confirm({ del: 'Delete this draft?', can: 'Cancel this contract in the CRM? Signing links stop working. If the seller already signed, you still have to cancel with them in writing. The Cancellation paper under Add a document does that.', close: 'Mark this deal closed?' }[k])) return;
    run(k === 'del' ? callQ('deleteContract', c.id).then(function () { T.list = T.list.filter(function (x) { return x.id !== c.id; }); E.busy = 0; E.saved = JSON.stringify(E.deal); close(); toast('Draft deleted'); }) : callQ('contractStage', c.id, k === 'can' ? 'Cancelled' : 'Closed').then(function (n) { got(n); form(); if (k === 'close') leadTo(c, 'Closed'); }));
  }
  /* A closed deal closes its lead too, unless the lead is already there. */
  function leadTo(c, st) { var l = (S.allLeads || []).filter(function (x) { return String(x['Lead ID']) === c.leadId; })[0]; if (l && l.Status !== st) call('updateLead', c.leadId, { Status: st, 'Follow Up': '' }).then(fresh2).catch(function () {}); }
  function fresh2(n) { if (!n) return; var id = String(n['Lead ID']); syncLocal(n); S.lc[id] = Promise.resolve(n); cset('L' + id, n); if (S.cur && String(S.cur['Lead ID']) === id) drawLead(n); }
  function got(n) { if (E) { E.c = n; E.deal = Object.assign({}, n.deal); E.saved = JSON.stringify(E.deal); E.busy = 0; } put(n); if (E) all(); return n; }
  /* One request at a time, so a double click never does something twice. */
  function run(p) { E.busy = 1; note('Working...'); $$('#ctr button').forEach(function (b) { b.disabled = true; }); var free = function () { if (!E) return; E.busy = 0; $$('#ctr button').forEach(function (b) { b.disabled = false; }); };
    return p.then(function (r) { free(); if (E && $('#ctNote').textContent === 'Working...') note(''); if (E) all(); return r; }, function (e) { free(); if (E) note(why(e), 1); throw e; }); }
  function save() {
    if (E.busy) return Promise.reject(new Error('busy'));
    if (E.c && JSON.stringify(E.deal) === E.saved) { note('Saved'); return Promise.resolve(E.c); }
    if (!E.deal.address) { note('Add the property address first.', 1); return Promise.reject(new Error('address')); }
    return run(callQ('saveContract', E.c ? E.c.id : '', E.leadId, E.deal).then(function (n) { got(n); note('Saved'); return n; }));
  }

  function kind() { return E.doc === 'notice' || E.doc === 'loan' || E.doc === 'files' ? 'purchase' : E.doc; }
  function tabs() {
    var x = extras(E.deal), ds = D.docsFor('purchase', E.deal).concat('assignment', x, 'files'), n = filesOf(E.c).length; if (ds.indexOf(E.doc) < 0) E.doc = 'purchase';
    var more = can(2) && (!E.c || open(E.c)) ? [['extension', 'Extension of the closing date'], ['cancel', 'Cancellation with the seller']].concat(ownTpl('seller').concat(ownTpl('assignee')).map(function (id) { return [id, T.tpl[id].name]; })).filter(function (o) { return o[0] === 'extension' || x.indexOf(o[0]) < 0; }) : [];
    $('#ctTabs').innerHTML = ds.map(function (k) { return '<button aria-pressed="' + (k === E.doc) + '" data-doc="' + esc(k) + '">' + (k === 'files' ? 'Files' + (n ? ' (' + n + ')' : '') : esc(nameOf(k))) + '</button>'; }).join('') +
      (more.length ? '<select id="ctAdd" aria-label="Add a document"><option value="">Add a document</option>' + more.map(function (o) { return '<option value="' + o[0] + '">' + esc(o[1]) + '</option>'; }).join('') + '</select>' : '');
    $$('#ctTabs [data-doc]').forEach(function (b) { b.onclick = function () { E.doc = b.dataset.doc; E.panel = ''; form(); all(); }; });
    if ($('#ctAdd')) $('#ctAdd').onchange = function () { var id = this.value, n = 1; if (!id) return; while (x.indexOf(n > 1 ? id + ':' + n : id) >= 0) n++; id = n > 1 ? id + ':' + n : id; E.deal.docs = x.concat(id).join(','); E.doc = id; E.panel = ''; form(); all(); note('Press Save to keep it on this contract.'); };
  }
  function dealNow() { return E.c ? Object.assign({}, E.deal, { signedOn: E.c.signed || '' }) : E.deal; }
  /* Numbers that cannot be right, or your own wording that says nothing about how this seller is paid. */
  function issues(d) {
    var own = function (id, need) { var t = T.tpl[id]; return t && need.some(function (k) { return t.text.indexOf('{{' + k + '}}') < 0; }) ? [t.name + ' does not cover this kind of deal. Pick the standard wording or another template of yours.'] : []; }, w = D.way(d);
    return D.problems(d).concat(w === 'cash' ? [] : own(d.tplP, { sf: ['sfcarry'], st: ['bal'], hy: ['sfcarry', 'bal'], ry: ['sfcarry'] }[w]), w === 'cash' ? [] : own(d.tplA, ['#creative']));
  }
  function filled(doc, blank) { return D.fill(tplOf(doc, E.deal), dealNow(), blank); }
  function preview() {
    var el = $('#ctPrev'); if (!el) return; el.style.display = E.doc === 'files' ? 'none' : ''; if (E.doc === 'files') return; var p = E.c && E.c.sign[kind()];
    if (p) { var key = p.batch; if (!E.texts || E.texts.key !== key) { E.texts = { key: key }; callQ('contractText', E.c.id, kind()).then(function (r) { return D.load().catch(function () {}).then(function () { if (E && E.texts && E.texts.key === key) { E.texts.docs = r; preview(); } }); }, function (e) { if (E) note(why(e), 1); }); }
      var x = (E.texts.docs || []).filter(function (y) { return y.doc === E.doc; })[0], sg = JSON.stringify(p.who);
      if (x && E.texts.sg && E.texts.sg !== sg) { E.texts = null; preview(); return; } if (x) E.texts.sg = sg;
      el.innerHTML = x ? D.html(E.doc, x.text, x.signs) : '<div class="load"><div class="spin"></div></div>'; return; }
    el.innerHTML = D.html(E.doc, filled(E.doc).text, D.signers(kind(), dealNow())); var pr = issues(E.deal).join(); if (E.pr !== pr) { E.pr = pr; head(); }
    $('#ctHead').textContent = [E.deal.address, E.deal.city].filter(Boolean).join(', ') + (E.c ? ', ' + E.c.id : '');
    if (D.docsFor('purchase', E.deal).length + 2 + extras(E.deal).length !== $$('#ctTabs button').length) { tabs(); head(); }
  }
  function missing() { var m = []; D.docsFor(kind(), dealNow()).forEach(function (x) { filled(x).missing.forEach(function (y) { if (m.indexOf(y) < 0) m.push(y); }); }); D.signers(kind(), dealNow()).forEach(function (s) { if (!s.name) { var n = s.role === 'buyer' ? 'who signs for you' : ''; if (n && m.indexOf(n) < 0) m.push(n); } }); return m; }
  /* The signing page has an address of its own (Cloudflare Pages, uploaded from this repository). Same address as CT_PAGE in the backend. */
  function link(s) { return (/^(localhost|127\.)/.test(location.hostname) ? new URL('sign.html', location.href.split('#')[0]).href : 'https://sign.qscapital.pages.dev/') + '#' + s.token; }
  function allIn(p) { return p.who.every(function (s) { return p.docs.every(function (x) { return s.signs[x]; }); }); }
  function act() {
    var el = $('#ctAct'); if (!el) return; if (E.doc === 'files') { files(el); return; } var c = E.c, k = kind(), main = k === 'purchase' || k === 'assignment', p = c && c.sign[k], done = c && (k === 'purchase' ? c.signed : k === 'assignment' ? c.assigned : p && allIn(p)), late1 = k === 'assignment' || /^(extension|cancel)/.test(k), h = '<div class="ct-a"><button class="btn" data-a="pdf">Download PDF</button>';
    if (p && !done && open(c) && can(3)) h += '<button class="btn" data-a="stop">Cancel signing</button>';
    if (!p && !done && (!c || open(c)) && can(2)) { if (!can(3)) h += '<span class="city">Somebody who can sign for the company sends this one.</span>'; else if (!late1 || c && c.signed) h += '<button class="btn pri" data-a="sign">Sign and send</button>' + (main ? '<button class="btn" data-a="paper">Signed on paper</button>' : '');  else h += '<span class="city">You can sign this one once the seller has signed the purchase contract.</span>'; }
    if (!main && !p && can(2) && (!c || open(c))) h += '<button class="btn" data-a="drop">Take this document off</button>';
    h += '</div>';
    if (p) h += '<div class="ct-w">' + p.who.map(function (s) { var ok = p.docs.every(function (x) { return s.signs[x]; }), some = p.docs.some(function (x) { return s.signs[x]; });
      return '<div><span><b>' + esc(s.name) + '</b> <span class="tag ' + (ok ? 'good' : s.bounced || s.declined ? 'bad' : s.seen ? 'warn' : 'off') + '">' + (ok ? 'Signed' : s.declined ? 'Declined to sign' : s.bounced ? 'Email bounced' : some ? 'Signed part of it' : s.read ? 'Read to the end' : s.seen ? 'Opened' : s.sent ? s.via === 'agent' ? 'Emailed to the agent' : 'Emailed' : 'Not sent yet') + '</span></span>' + (s.token && !ok && !s.declined && open(c) ? '<span><button class="btn sm" data-ln="' + s.role + '">Copy link</button> <button class="btn sm pri" data-em="' + s.role + '">Email link</button></span>' : '') + '</div>'; }).join('') + '</div>';
    el.innerHTML = h + '<div id="ctPan"></div>';
    $$('[data-a]', el).forEach(function (b) { b.onclick = function () { var a = b.dataset.a; if (a === 'pdf') pdfOne(); else if (a === 'drop') { E.deal.docs = extras(E.deal).filter(function (x) { return x !== k; }).join(','); if (!E.deal.docs) delete E.deal.docs; E.doc = 'purchase'; form(); all(); if (c) note('Press Save to keep the change.'); } else if (a === 'stop') { if (confirm('Cancel signing? The links stop working and you can change the contract again.')) run(callQ('cancelSigning', c.id, k).then(function (n) { got(n); form(); })).catch(function () {}); } else { E.panel = E.panel === a ? '' : a; panel(); } }; });
    $$('[data-ln]', el).forEach(function (b) { b.onclick = function () { navigator.clipboard.writeText(link(p.who.filter(function (s) { return s.role === b.dataset.ln; })[0])).then(function () { toast('Signing link copied. Send it only to that person'); }); }; });
    $$('[data-em]', el).forEach(function (b) { b.onclick = function () { E.panel = E.panel === 'em-' + b.dataset.em ? '' : 'em-' + b.dataset.em; panel(); }; });
    panel();
  }
  function lower(t) { return t.charAt(0).toLowerCase() + t.slice(1); }
  function panel() {
    var el = $('#ctPan'), k = kind(), c = E.c; if (!el) return; if (!E.panel) { el.innerHTML = ''; return; }
    if (E.panel === 'paper') {
      el.innerHTML = '<div class="ct-n"><p>Use this when everyone signed outside the CRM, on paper or in another program. The dates start counting from that day' + (k === 'purchase' ? ' and the lead moves to Under Contract' : '') + '.</p><div class="ofld"><label>Day the last person signed<input type="date" id="ctOn" max="' + today() + '" value="' + today() + '"></label></div><button class="btn pri" id="ctGo">Mark as signed</button></div>';
      $('#ctGo').onclick = function () { var on = $('#ctOn').value; save().then(function (n) { return run(callQ('contractStage', n.id, k === 'purchase' ? 'Signed' : 'Assigned', on).then(function (x) { E.panel = ''; got(x); form(); relead(x); })); }).catch(function () {}); }; return;
    }
    if (E.panel.indexOf('em-') === 0) {
      var s = c.sign[k].who.filter(function (x) { return x.role === E.panel.slice(3); })[0]; if (!s) { el.innerHTML = ''; return; }
      var ag = /^seller/.test(s.role) && (c.deal.agentEmail || !s.email), paper = k === 'assignment' ? 'assignment contract' : lower(nameOf(k)), about = c.deal.address + ', ' + c.deal.city, from = '\n\nThanks,\n' + firstName(c.deal.signer);
      var words = { agent: 'Hi ' + firstName(c.deal.agentName) + ',\n\nHere is the ' + paper + ' for ' + about + '. Please send this email on to ' + s.name + '. Only ' + s.name + ' may sign it, and it helps to read all of it first. They are welcome to have an attorney look at it.' + (s.email ? '' : '\n\nCould you also send me the seller\'s email address?') + from,
        self: 'Hi ' + firstName(s.name) + ',\n\nHere is the ' + paper + ' for ' + about + '. Please read all of it before you sign. You are welcome to have an attorney look at it first.' + from };
      el.innerHTML = '<div class="ct-n">' + (ag ? '<div class="ofld"><label>Send it to<select id="ctVia"><option value="agent">The listing agent, who passes it on</option><option value="self">' + esc(s.name) + '</option></select></label></div>' : '') + '<div class="ofld"><label>To<input id="ctTo" placeholder="name@email.com"></label></div><div class="ofld"><label>Subject<input id="ctSu" value="' + '"></label></div><label class="txm">Message<textarea id="ctMs" rows="7"></textarea></label><div id="ctTx"><label class="chk"><input type="checkbox" id="ctTon"> Also text the link to ' + esc(s.name) + '</label><div id="ctTb"><div class="ofld"><label>Phone<input id="ctPh" type="tel" placeholder="(937) 555-0100"></label></div><label class="txm">Text message<textarea id="ctTm" rows="3"></textarea></label><p class="city">It ends with the private link, https://sign.qscapital.pages.dev/#..., added by itself. It is sent from your Quo number and uses Quo credits, about 1 cent for every 160 characters.</p></div></div><p class="city">The private link and the PDF of the contract are added by themselves. The email goes out from the same Gmail as your offers. You get an email when it is opened, read, signed, declined or bounced, and everyone gets the signed PDF at the end.</p><button class="btn pri" id="ctGo">Send email</button></div>';
      var via = function () { return ag ? $('#ctVia').value : 'self'; }, put1 = function () { var v = via(); $('#ctTo').value = (v === 'agent' ? c.deal.agentEmail : s.email) || ''; $('#ctMs').value = words[v]; $('#ctSu').value = subj(v); $('#ctTx').hidden = v === 'agent'; $('#ctGo').textContent = go(); };
      /* The text goes only to the person who signs, never to the agent. */
      var phone = s.role === 'seller' ? c.deal.sellerPhone : s.role === 'assignee' ? c.deal.assigneePhone : '', an = /^[aeiou]/i.test(paper) ? 'an ' : 'a ', subj = function (v) { return v === 'agent' ? 'For ' + s.name + ' to sign: ' + paper + ', ' + about : c.deal.signer + ' sent you ' + an + paper + ' to sign: ' + about; };
      var go = function () { return via() === 'self' && $('#ctTon').checked ? 'Send email and text' : 'Send email'; };
      $('#ctTon').checked = !!phone; $('#ctPh').value = phone || ''; $('#ctTb').hidden = !phone; $('#ctTon').onchange = function () { $('#ctTb').hidden = !this.checked; $('#ctGo').textContent = go(); if (this.checked && !$('#ctPh').value) $('#ctPh').focus(); };
      $('#ctTm').value = 'Your ' + paper + ' for ' + c.deal.address + ' is ready to review and sign. It is in your email too.'; put1(); if (ag) $('#ctVia').onchange = put1;
      var armed = 0; $('#ctGo').onclick = function () { var b = this, to = $('#ctTo').value.trim(); if (!/^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]+$/.test(to)) { note('Add one email address first.', 1); return; }
        var tx = via() === 'self' && $('#ctTon').checked ? { to: $('#ctPh').value.trim(), text: $('#ctTm').value.trim() } : null, dg = tx ? tx.to.replace(/\D/g, '').replace(/^1(?=\d{10}$)/, '') : ''; if (tx && !/^[2-9]\d{9}$/.test(dg)) { note('Add a US phone number for the text, or untick it.', 1); $('#ctPh').focus(); return; } if (tx && !tx.text) { note('Write the text message, or untick it.', 1); return; }
        if (!armed) { armed = 1; b.textContent = 'Click again to send'; b.classList.add('warn'); setTimeout(function () { armed = 0; if (b.isConnected && !b.disabled) { b.textContent = go(); b.classList.remove('warn'); } }, 4000); return; }
        run(callQ('emailSigning', c.id, k, s.role, { to: to, subject: $('#ctSu').value.trim(), message: $('#ctMs').value.trim(), via: via(), sms: tx }).then(function (n) { var bad1 = n.smsError; delete n.smsError; E.panel = ''; got(n); snd('ok'); if (bad1) note('The email went out to ' + to + ', but the text did not: ' + bad1, 1); else toast(tx ? 'Emailed and texted to ' + s.name : 'Sent to ' + to); })).catch(function () {}); }; return;
    }
    var bad = k === 'purchase' ? issues(dealNow()) : [], m = missing(), r = k === 'purchase' || k === 'assignment' ? D.rules(dealNow()).filter(function (x) { return x.stop; }) : [];
    el.innerHTML = '<div class="ct-n">' + (bad.length ? '<p class="txer">' + esc(bad.join(' ')) + '</p>' : m.length ? '<p class="txer">Still missing: ' + esc(m.join(', ')) + '.</p>' :
      '<p>This signs ' + (D.docsFor(k, dealNow()).length > 1 ? D.docsFor(k, dealNow()).slice(0, -1).map(function (x) { return 'the ' + lower(nameOf(x)); }).join(', ') + ' and the purchase contract' : k === 'purchase' || k === 'assignment' ? 'the contract' : 'the ' + esc(lower(nameOf(k)))) + ' for ' + esc(E.deal.buyer) + ' and makes a private signing link for ' + esc(D.signers(k, dealNow()).filter(function (s) { return s.role !== 'buyer'; }).map(function (s) { return s.name; }).join(' and ')) + '. Nothing is emailed until you press Email link.</p>' +
      (k === 'cancel' ? '<p>Once everyone has signed, the contract is marked cancelled here.' + (c && c.deal.assignee ? ' ' + esc(c.deal.assignee) + ' is on this deal as the end buyer, so settle it with them first.' : '') + '</p>' : /^extension/.test(k) ? '<p>Once everyone has signed, the closing date here changes by itself.</p>' : '') +
      r.map(function (x) { return '<label class="chk"><input type="checkbox" class="ctOk"> ' + esc(x.tick || 'I checked the ' + ST_NAMES[String(E.deal.state).toUpperCase()] + ' rule above and may do this deal') + '</label>'; }).join('') +
      '<div class="ofld"><label>Type your full legal name to sign<input id="ctSig" autocomplete="off" placeholder="' + esc(E.deal.signer) + '"></label></div><button class="btn pri" id="ctGo">Sign and make the link</button>') + '</div>';
    if (!m.length && !bad.length) $('#ctGo').onclick = function () {
      var sig = $('#ctSig').value.trim(); if ($$('.ctOk').some(function (x) { return !x.checked; })) { note('Tick the box about the state rule first.', 1); return; }
      if (sig.toLowerCase() !== String(E.deal.signer).trim().toLowerCase()) { note('Type the name exactly as it is under Your side: ' + E.deal.signer, 1); return; }
      save().then(function (n) { var d = dealNow(), docs = D.docsFor(k, d).map(function (x) { return { doc: x, text: D.fill(tplOf(x, d), d).text }; });
        return run(callQ('startSigning', n.id, k, { docs: docs, signers: D.signers(k, d), sig: sig }).then(function (x) { E.panel = 'em-' + D.signers(k, d)[0].role; got(x); form(); snd('ok'); })); }).catch(function () {});
    };
  }
  function relead(c) { if (c.leadId) { delete S.lc[c.leadId]; callQ('getLead', c.leadId).then(fresh2, function () {}); } }

  /* ---------- PDF ---------- */
  function fileName(c, doc) { return (nameOf(doc) + ' - ' + (c.address || 'property')).replace(/[\\\/:*?"<>|]/g, ' ') + '.pdf'; }
  function noted(ids, doc) { callQ('contractNote', ids, nameOf(doc) + ' PDF').then(function () { T.log = null; }, function () {}); }
  function pdfOne() {
    var c = E.c, k = kind(), doc = E.doc, p = c && c.sign[k], d = dealNow();
    /* Signed by everyone: the very file that was emailed, with its certificate page. */
    if (p && p.pdf) { callQ('contractFileGet', p.pdf.fid).then(function (f) { var b = atob(f.data), a = new Uint8Array(b.length), l = document.createElement('a'); for (var i = 0; i < b.length; i++) a[i] = b.charCodeAt(i); l.href = URL.createObjectURL(new Blob([a], { type: 'application/pdf' })); l.download = f.name; l.click(); setTimeout(function () { URL.revokeObjectURL(l.href); }, 60000); noted([c.id], doc); }).catch(function (e) { note(why(e), 1); }); return; }
    if (p && !(E.texts && E.texts.docs)) { note('One moment, the signed text is still loading.'); return; }
    D.load().then(function (J) {
      var x = p && E.texts.docs.filter(function (y) { return y.doc === doc; })[0];
      D.pdf(J, [x ? { doc: doc, text: x.text, signs: x.signs, hash: x.hash } : { doc: doc, text: D.fill(tplOf(doc, d), d, true).text, signs: D.signers(k, d) }], c ? c.id : '').save(fileName(d, doc));
      if (c) noted([c.id], doc); if (!p && missing().length) note('Empty boxes are lines you can fill in by hand.');
    }).catch(function (e) { note(why(e), 1); });
  }
  function pdfMany(list) {
    return D.load().then(function (J) { var parts = []; list.forEach(function (c) { var d = deal(c); D.docsFor('purchase', d).forEach(function (x) { parts.push({ doc: x, text: D.fill(tplOf(x, d), d, true).text, signs: D.signers('purchase', d) }); }); });
      D.pdf(J, parts, '').save('Purchase contracts ' + today() + '.pdf'); noted(list.map(function (c) { return c.id; }), 'purchase'); }).catch(function (e) { toast(why(e), 5000); });
  }

  /* ---------- files kept with a contract ---------- */
  function size(n) { return n > 1048576 ? (n / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(n / 1024)) + ' KB'; }
  function files(el) {
    var c = E.c, a = filesOf(c);
    el.innerHTML = (!c ? '<p class="note">Save the contract first, then add files to it.</p>' : '<p class="note">Photos, a signed scan, the title papers. Up to 5 MB each. Only people who can open Contracts see them.</p>' + (can(2) ? '<div class="ct-a ct-dz" id="fZ"><button class="btn pri" id="fB">Add files</button><span class="city">or drop them here</span><input type="file" id="fI" multiple hidden accept=".pdf,.jpg,.jpeg,.png,.webp,.heic,.doc,.docx,.xls,.xlsx,.csv,.txt"></div>' : '')) +
      (a.length ? '<div class="ct-w">' + a.map(function (f) { return '<div><span><b>' + esc(f.name) + '</b><div class="city">' + size(f.size) + ', added ' + esc(new Date(f.at).toLocaleDateString([], { month: 'short', day: 'numeric' })) + ' by ' + esc(f.by) + '</div></span><span><button class="btn sm" data-fg="' + f.id + '">Download</button>' + (can(3) ? ' <button class="btn sm" data-fr="' + f.id + '">Remove</button>' : '') + '</span></div>'; }).join('') + '</div>' : c ? '<div class="empty">No files yet.</div>' : '');
    var of = function (id) { return a.filter(function (f) { return f.id === id; })[0]; };
    $$('[data-fg]', el).forEach(function (b) { b.onclick = function () { run(callQ('contractFileGet', b.dataset.fg).then(function (r) { var t = atob(r.data), u = new Uint8Array(t.length); for (var i = 0; i < t.length; i++) u[i] = t.charCodeAt(i); saveBlob(r.name, new Blob([u], { type: r.type })); })).catch(function () {}); }; });
    $$('[data-fr]', el).forEach(function (b) { b.onclick = function () { var f = of(b.dataset.fr); if (confirm('Remove ' + f.name + ' from this contract?')) run(callQ('contractFileRemove', f.id).then(function () { T.files = T.files.filter(function (x) { return x !== f; }); T.log = null; })).catch(function () {}); }; });
    if (!$('#fB')) return; $('#fB').onclick = function () { $('#fI').click(); }; $('#fI').onchange = function () { up([].slice.call(this.files)); };
    var z = $('#fZ'); z.ondragover = function (e) { e.preventDefault(); z.classList.add('on'); }; z.ondragleave = function () { z.classList.remove('on'); }; z.ondrop = function (e) { e.preventDefault(); z.classList.remove('on'); up([].slice.call(e.dataTransfer.files)); };
  }
  function up(fs) {
    var c = E.c, bad = [], good = fs.filter(function (f) { var w = !/\.(pdf|jpe?g|png|webp|heic|docx?|xlsx?|csv|txt)$/i.test(f.name) ? 'is not a kind of file that can be kept here' : !f.size ? 'is empty' : f.size > 5 * 1024 * 1024 ? 'is over 5 MB' : ''; if (w) bad.push(f.name + ' ' + w); return !w; });
    var say = function () { if (bad.length) note(bad.join('. ') + '.', 1); }; if (!good.length) { say(); return; }
    run(good.reduce(function (p, f, i) { return p.then(function () { if (E) note('Adding ' + (i + 1) + ' of ' + good.length + '...'); return b64(f).then(function (d) { return callQ('contractFileAdd', c.id, { name: f.name, data: d }); }).then(function (r) { T.files.push(r); }, function (e) { bad.push(f.name + ': ' + why(e)); }); }); }, Promise.resolve()).then(function () { T.log = null; if (E) note(''); })).then(say, function () {});
  }
  function b64(f) { return new Promise(function (ok, no) { var r = new FileReader(); r.onload = function () { ok(String(r.result).split(',')[1] || ''); }; r.onerror = function () { no(new Error('The file could not be read')); }; r.readAsDataURL(f); }); }

  /* ---------- news: opened, signed, dates. Shown under the bell, made from the contracts themselves. ---------- */
  var N = { list: [], seen: 0 }; try { N.seen = +localStorage.getItem('qs_ctseen') || 0; } catch (e) {}
  function events() {
    var a = [], first = !N.on; N.on = 1;
    T.list.forEach(function (c) {
      Object.keys(c.sign).forEach(function (k) { var p = c.sign[k], nm = k === 'purchase' ? 'purchase contract' : k === 'assignment' ? 'assignment' : lower(p.name || nameOf(k));
        p.who.forEach(function (w) { if (w.role === 'buyer') return; if (w.seen) a.push({ at: w.seen, c: c, t: w.name + '\'s link was opened, ' + nm }); if (w.read) a.push({ at: w.read, c: c, t: w.name + '\'s ' + nm + ' was read to the end' }); if (w.declined) a.push({ at: w.declined, c: c, t: w.name + ' declined to sign the ' + nm + (w.why ? ': ' + w.why : '') }); if (w.bounced) a.push({ at: w.bounced, c: c, t: 'The email with ' + w.name + '\'s link bounced' }); p.docs.forEach(function (d) { if (w.signs[d]) a.push({ at: w.signs[d].at, c: c, t: w.name + ' signed the ' + (d === 'notice' ? 'owner notice' : d === 'loan' ? 'mortgage notice' : nm) }); }); });
        if (open(c) && !allIn(p) && Date.now() - p.at > 3 * 864e5) a.push({ at: p.at + 3 * 864e5, c: c, t: 'The ' + nm + ' is out for 3 days and not signed by everyone' }); });
      soon(c, 1).forEach(function (x) { a.push({ at: Date.parse(D.addDays(x.on, -1) + 'T13:00:00Z'), c: c, t: due(x) }); });
    });
    a = a.filter(function (x) { return x.at <= Date.now(); }).sort(function (x, y) { return y.at - x.at; }).slice(0, 40); var had = N.list.length ? N.list[0].at : 0; N.list = a;
    if (!first && a.length && a[0].at > had) { toast(a[0].t + ', ' + a[0].c.deal.address, 5000); try { if (window.Notification && Notification.permission === 'granted') new Notification(a[0].c.deal.address, { body: a[0].t }); } catch (e) {} }
    if (window.notesBadge) notesBadge();
  }
  function unread() { return N.list.filter(function (x) { return x.at > N.seen; }).length; }
  function news(el) {
    el.innerHTML = N.list.length ? N.list.map(function (x, i) { return '<div class="bi' + (x.at > N.seen ? ' un' : '') + '" data-cn="' + i + '"><div class="bt"><b>' + esc(x.c.deal.address) + '</b><small>' + esc(new Date(x.at).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })) + '</small></div><div class="bf">' + esc(x.t) + '</div></div>'; }).join('') : '<div class="bp" style="padding:16px">Nothing yet. When somebody opens or signs a contract, or a date is close, it shows up here.</div>';
    $$('[data-cn]', el).forEach(function (b) { b.onclick = function () { $('#bpanel').classList.remove('on'); openId(N.list[+b.dataset.cn].c.id); }; });
    if (N.list.length) { N.seen = N.list[0].at; try { localStorage.setItem('qs_ctseen', N.seen); } catch (e) {} if (window.notesBadge) notesBadge(); }
  }

  /* ---------- the Contracts page ---------- */
  window.renderContracts = function (el) {
    if ($('#ctBody', el)) return;
    el.innerHTML = '<div class="lhead"><h2>Contracts</h2><div class="cl-top"><button class="btn" id="ctBulk">Make many from a sheet</button><button class="btn pri" id="ctNew">New contract</button></div></div><div class="cl-f ct-f0" role="tablist">' + [['list', 'All contracts'], ['nums', 'Numbers'], ['tpl', 'Templates'], ['set', 'Your details'], ['team', 'Team'], ['log', 'History']].map(function (x) { return '<button data-t="' + x[0] + '">' + x[1] + '</button>'; }).join('') + '</div><div id="ctBody"></div>';
    $('#ctNew').onclick = function () { start(null); }; $('#ctBulk').onclick = function () { T.tab = 'bulk'; T.bulk = null; body(true); };
    $$('.ct-f0 button', el).forEach(function (b) { b.onclick = function () { T.tab = b.dataset.t; body(true); }; });
    $('#ctBody').innerHTML = ''; roles(); body(true); load();
  };
  function roles() { var h = function (s, ok) { $$(s).forEach(function (b) { b.style.display = ok ? '' : 'none'; }); }; h('#ctNew,#ctBulk', can(2)); h('.ct-f0 [data-t=tpl],.ct-f0 [data-t=set]', can(3)); h('.ct-f0 [data-t=team]', can(4)); if (T.tab === 'team' && !can(4) || /^(tpl|set)$/.test(T.tab) && !can(3) || T.tab === 'bulk' && !can(2)) T.tab = 'list'; }
  function body(force) {
    var el = $('#ctBody'), a = document.activeElement; if (!el) return; if (!force && el.contains(a) && /INPUT|TEXTAREA|SELECT/.test(a.tagName)) return; if (!force && ['tpl', 'set', 'bulk', 'team'].indexOf(T.tab) >= 0 && T.drawn === T.tab) return; roles();
    $$('.ct-f0 button').forEach(function (b) { b.classList.toggle('on', b.dataset.t === T.tab); });
    if (!T.ready) { T.drawn = ''; el.innerHTML = T.err ? '<p class="note">' + esc(T.err) + (T.off ? ' You can still press New contract, fill one in and download the PDFs.' : '') + '</p>' : '<div class="load"><div class="spin"></div></div>'; return; }
    T.drawn = T.tab; ({ list: list, nums: nums, tpl: library, set: mine, team: team, log: history1, bulk: many })[T.tab](el);
  }
  function list(el) {
    el.innerHTML = '<div class="ct-q"><input type="search" id="ctQ" placeholder="Search address, seller or buyer" aria-label="Search contracts" value="' + esc(T.q) + '"><select id="ctSt" aria-label="Stage"><option value="">Every stage</option>' + STAGES.map(function (s) { return '<option' + (s === T.stage ? ' selected' : '') + '>' + s + '</option>'; }).join('') + '</select><select id="ctUs" aria-label="State"><option value="">Every state</option>' + T.list.map(function (c) { return String(c.deal.state || '').toUpperCase(); }).filter(function (x, i, a) { return x && a.indexOf(x) === i; }).sort().map(function (x) { return '<option' + (x === T.us ? ' selected' : '') + '>' + esc(x) + '</option>'; }).join('') + '</select><select id="ctOr" aria-label="Order">' + [['', 'Newest first'], ['date', 'Next date first'], ['price', 'Highest price first'], ['addr', 'Address A to Z']].map(function (x) { return '<option value="' + x[0] + '"' + (x[0] === (T.order || '') ? ' selected' : '') + '>' + x[1] + '</option>'; }).join('') + '</select></div><div id="ctRows"></div>';
    $('#ctUs').onchange = function () { T.us = this.value; rows(); }; $('#ctOr').onchange = function () { T.order = this.value; rows(); };
    $('#ctQ').oninput = function () { T.q = this.value; rows(); }; $('#ctSt').onchange = function () { T.stage = this.value; rows(); }; rows();
  }
  function rows() {
    var q = T.q.toLowerCase().trim(), r = T.list.filter(function (c) { return (!T.stage || c.stage === T.stage) && (!T.us || String(c.deal.state).toUpperCase() === T.us) && (!q || [c.id, D.full(c.deal), c.deal.seller, c.deal.seller2, c.deal.assignee].join(' ').toLowerCase().indexOf(q) >= 0); });
    var nx = function (c) { var n = open(c) && dates(c).filter(function (x) { return !x.done; })[0]; return n ? n.on : '9999'; };
    if (T.order) r = r.slice().sort({ date: function (a, b) { return nx(a) < nx(b) ? -1 : nx(a) > nx(b) ? 1 : 0; }, price: function (a, b) { return (D.num(b.deal.price) || 0) - (D.num(a.deal.price) || 0); }, addr: function (a, b) { return String(a.deal.address).localeCompare(b.deal.address, undefined, { numeric: true }); } }[T.order]);
    $('#ctRows').innerHTML = r.length ? '<div class="fu-list">' + r.map(function (c) { var n = open(c) && dates(c).filter(function (x) { return !x.done; })[0];
      return '<div class="row ct-i" data-ct="' + esc(c.id) + '" tabindex="0" role="button"><div><div class="addr">' + esc(c.deal.address) + '</div><div class="city">' + esc([c.deal.city, c.deal.state].filter(Boolean).join(', ')) + '</div></div><div>' + esc(c.deal.seller || 'No seller yet') + '<div class="city">' + esc(c.deal.assignee ? 'To ' + c.deal.assignee : 'No end buyer yet') + '</div></div><div><b>' + D.usd(c.deal.price) + '</b><div class="city">' + (D.num(c.deal.fee) ? D.usd(c.deal.fee) + ' fee' : '') + '</div></div><div>' + stag(c) + (n ? '<div class="city' + (late(n) ? ' txer' : '') + '">' + esc(due(n)) + '</div>' : '') + '</div></div>'; }).join('') + '</div>'
      : '<div class="empty">' + (T.list.length ? 'No contract fits.' : 'No contracts yet. Open a lead and press Make contract, or press New contract.') + '</div>';
    $$('[data-ct]', $('#ctRows')).forEach(function (b) { b.onclick = function () { openId(b.dataset.ct); }; b.onkeydown = function (e) { if (e.key === 'Enter') openId(b.dataset.ct); }; });
  }
  function openId(id, doc) { var c = T.list.filter(function (x) { return x.id === id; })[0]; if (c) editor(c, c.deal, c.leadId, doc); }
  function sum(a) { return a.reduce(function (t, c) { return t + (D.num(c.deal.fee) || 0); }, 0); }
  function history0(f) { if (T.log) { f(); return; } callQ('contractLog').then(function (r) { T.log = r || []; f(); }, function (e) { toast(why(e), 5000); }); }
  function nums(el) {
    el.innerHTML = '<div class="load"><div class="spin"></div></div>';
    history0(function () {
      if (T.tab !== 'nums' || !$('#ctBody')) return;
      var by = {}; STAGES.forEach(function (s) { by[s] = T.list.filter(function (c) { return c.stage === s; }); });
      var got1 = T.list.filter(function (c) { return c.signed; }), sent = {}, dl = {}, mon = {}, key = function (ms) { return new Date(ms).toISOString().slice(0, 7); }, add = function (m, k) { mon[m] = mon[m] || { made: 0, sent: 0, signed: 0, assigned: 0, dl: 0 }; mon[m][k]++; };
      T.log.forEach(function (x) { if (/^Purchase contract signed by you/i.test(x.what)) { if (!sent[x.id]) add(key(x.at), 'sent'); sent[x.id] = 1; } if (x.what === 'Downloaded') { dl[x.id] = 1; add(key(x.at), 'dl'); } });
      T.list.forEach(function (c) { add(key(c.created), 'made'); if (c.signed) add(c.signed.slice(0, 7), 'signed'); if (c.assigned) add(c.assigned.slice(0, 7), 'assigned'); });
      var ns = Object.keys(sent).length, back = Object.keys(sent).filter(function (id) { return got1.some(function (c) { return c.id === id; }); }).length, max = Math.max.apply(null, STAGES.map(function (s) { return by[s].length; }).concat(1));
      el.innerHTML = '<div class="kpis">' + [[T.list.length, 'Contracts made'], [ns ? Math.round(back / ns * 100) + '%' : '-', 'Sent ones that came back signed'], [money(sum(by.Signed.concat(by.Assigned))) || '$0', 'Fees in signed deals'], [money(sum(by.Closed)) || '$0', 'Fees in closed deals']].map(function (x) { return '<div class="kpi"><b class="v">' + x[0] + '</b><span class="l">' + x[1] + '</span></div>'; }).join('') + '</div>' +
        '<div class="grid2"><div class="card"><h3>Where they are</h3><div class="bars">' + STAGES.map(function (s) { return '<div class="b" data-sg="' + s + '"><div class="lbl">' + s + '</div><div class="trk"><div class="fill" style="width:' + by[s].length / max * 100 + '%"></div></div><div class="n">' + by[s].length + '</div></div>'; }).join('') + '</div></div>' +
        '<div class="card"><h3>By month</h3><table class="ct-m"><thead><tr><th>Month</th><th>Made</th><th>Sent</th><th>Signed</th><th>Assigned</th><th>Downloads</th></tr></thead><tbody>' + Object.keys(mon).sort().reverse().slice(0, 12).map(function (m) { var x = mon[m]; return '<tr><td>' + new Date(m + '-15').toLocaleDateString([], { month: 'long', year: 'numeric' }) + '</td><td>' + [x.made, x.sent, x.signed, x.assigned, x.dl].join('</td><td>') + '</td></tr>'; }).join('') + '</tbody></table></div></div>';
      $$('[data-sg]', el).forEach(function (b) { b.onclick = function () { T.stage = b.dataset.sg; T.tab = 'list'; body(true); }; });
    });
  }
  /* ---------- templates ---------- */
  var FOR = { purchase: 'Contract with the seller', assignment: 'Assignment to the end buyer', seller: 'Extra paper signed with the seller', assignee: 'Extra paper signed with the end buyer' };
  function library(el) {
    if (T.edit) { wording(el); return; }
    var own = Object.keys(T.tpl).filter(function (id) { return D.STD.indexOf(id) < 0; }).sort(function (a, b) { return T.tpl[a].name.localeCompare(T.tpl[b].name); }), row = function (id) { var std = D.STD.indexOf(id) >= 0, x = T.tpl[id] || D.DOCS[id];
      return '<div class="row ct-i ct-l"><div><div class="addr">' + esc(x.name) + '</div><div class="city">' + FOR[x.for] + '</div></div><div><span class="tag ' + (std && !T.tpl[id] ? 'off' : 'new') + '">' + (std ? T.tpl[id] ? 'Changed by you' : 'Standard' : 'Your own') + '</span></div><div class="ct-b2"><button class="btn sm" data-te="' + id + '">Edit</button><button class="btn sm" data-tc="' + id + '">Make a copy</button>' + (std ? '' : '<button class="btn sm" data-td="' + id + '">Delete</button>') + '</div></div>'; };
    el.innerHTML = '<div class="ct-q"><button class="btn pri" id="tN">New template</button></div><p class="note">The standard wording is new and no attorney has read it yet. Have one look at it before you use it on a deal. The owner notice and the mortgage notice are not here, because they have to go out as they are.</p><div class="fu-list">' + D.STD.concat(own).map(row).join('') + '</div>';
    $('#tN').onclick = function () { T.edit = { id: '', name: '', for: 'purchase', text: tplOf('purchase'), was: '' }; wording(el); };
    $$('[data-te]', el).forEach(function (b) { b.onclick = function () { var id = b.dataset.te, x = T.tpl[id] || D.DOCS[id]; T.edit = { id: id, name: x.name, for: x.for, text: x.text }; wording(el); }; });
    $$('[data-tc]', el).forEach(function (b) { b.onclick = function () { var x = T.tpl[b.dataset.tc] || D.DOCS[b.dataset.tc]; T.edit = { id: '', name: x.name + ' copy', for: x.for, text: x.text }; wording(el); }; });
    $$('[data-td]', el).forEach(function (b) { b.onclick = function () { var id = b.dataset.td; if (!confirm('Delete the template ' + T.tpl[id].name + '? Contracts that already went out keep their words.')) return; b.disabled = true; callQ('saveContractTemplate', id, null).then(function () { delete T.tpl[id]; delete D.DOCS[id]; T.log = null; toast('Template deleted'); if (T.tab === 'tpl') library(el); }, function (e) { b.disabled = false; toast(why(e), 5000); }); }; });
  }
  function wording(el) {
    var x = T.edit, std = D.STD.indexOf(x.id) >= 0, key = std ? x.id : x.for, start0 = JSON.stringify([x.name, x.for, x.text]);
    el.innerHTML = '<div class="ct-q"><button class="btn" id="wB">All templates</button>' + (std ? '<b>' + esc(x.name) + '</b>' : '<input id="wN" maxlength="60" placeholder="Name of the template" aria-label="Name of the template" value="' + esc(x.name) + '">' + '<select id="wK" aria-label="What it is for"' + (x.id ? ' disabled' : '') + '>' + Object.keys(FOR).map(function (f) { return '<option value="' + f + '"' + (f === x.for ? ' selected' : '') + '>' + FOR[f] + '</option>'; }).join('') + '</select>') + '<span class="city">A change is used on every contract you have not sent yet.</span></div>' +
      '<div class="ct-e"><textarea id="wT" spellcheck="true" aria-label="Wording">' + esc(x.text) + '</textarea><div class="ct-p" id="wP"></div></div><p class="city"># starts the title, ## starts a numbered section, ### starts a heading with a line under it, [x] and [ ] make a ticked and an empty box, and an empty line starts a new paragraph. Press a field to put it where the cursor is.</p><div class="ct-c">' + Object.keys(D.NAMES).map(function (f) { return '<button class="btn sm" data-fd="' + f + '" title="{{' + f + '}}">' + esc(D.NAMES[f]) + '</button>'; }).join('') + '</div><p class="txer" id="wE" role="alert"></p><p><button class="btn pri" id="wS">Save template</button> ' + (std && T.tpl[x.id] ? '<button class="btn" id="wD">Back to the standard wording</button>' : '') + '</p>';
    var t = $('#wT'), now = function () { return { name: std ? x.name : $('#wN').value.trim(), for: std ? x.for : $('#wK').value, text: t.value }; }, ex = Object.assign(fresh(null), { pay: D.WAYS[x.id] ? x.id : 'cash', price: '150000', sfDown: '15000', sfRate: '3', sfPay: '600', sfYears: '7', bal: '90000', piti: '800', lender: 'Sample Bank', behind: 'no', ryLoan: '112500' }, { address: '123 Sample St', city: 'Dayton', state: 'OH', zip: '45402', county: 'Montgomery', seller: 'Pat Example', sellerEmail: 'pat@example.com', escrow: 'Sample Title Company', assignee: 'Example Homes LLC', signedOn: today(), newClose: D.addDays(today(), 45) });
    var show = function () { var o = now(); key = std ? x.id : o.for; $('#wE').textContent = D.badTemplate(key, o.text); $('#wP').innerHTML = D.html(D.WAYS[key] ? 'purchase' : /^(purchase|assignment)$/.test(key) ? key : /^assign/.test(o.for) ? 'assignment' : 'purchase', D.fill(o.text, ex).text, D.signers(/^assign/.test(o.for) ? 'assignment' : 'purchase', ex)); }; show(); t.oninput = show;
    var same = function () { var o = now(); return JSON.stringify([o.name, o.for, o.text]) === start0; };
    $('#wB').onclick = function () { if (!same() && !confirm('Leave without saving your changes?')) return; T.edit = null; library(el); };
    if ($('#wK')) $('#wK').onchange = function () { var f = this.value, std1 = ['purchase', 'assignment'].map(function (k) { return tplOf(k); }).concat(BLANK); if (!t.value.trim() || std1.indexOf(t.value) >= 0) t.value = f === 'purchase' || f === 'assignment' ? tplOf(f) : BLANK; show(); };
    $$('[data-fd]', el).forEach(function (b) { b.onclick = function () { var f = '{{' + b.dataset.fd + '}}', a = t.selectionStart; t.setRangeText(f, a, t.selectionEnd, 'end'); t.focus(); show(); }; });
    var go = function (o) { $$('#ctBody button').forEach(function (b) { b.disabled = true; }); callQ('saveContractTemplate', x.id, o).then(function (id) { if (o) { T.tpl[id] = o; if (D.STD.indexOf(id) < 0) delete D.DOCS[id]; D.add(id, o.name, o.for, o.text); } else delete T.tpl[id]; T.log = null; T.edit = null; toast(o ? 'Template saved' : 'Back to the standard wording'); if (T.tab === 'tpl') library(el); }, function (e) { $$('#ctBody button').forEach(function (b) { b.disabled = false; }); $('#wE').textContent = why(e); }); };
    $('#wS').onclick = function () { var o = now(), bad = !o.name ? 'Give the template a name.' : D.badTemplate(key, o.text); if (bad) { $('#wE').textContent = bad; return; } if (std && o.text.trim() === D.DOCS[x.id].text) { if (T.tpl[x.id]) go(null); else { T.edit = null; library(el); } return; } go(o); };
    if ($('#wD')) $('#wD').onclick = function () { if (confirm('Replace your wording with the standard one?')) go(null); };
  }
  var BLANK = '# Name of the document\n\nThis document is about the property at {{fulladdress}} and is between {{sellers}} ("Seller") and {{buyerfull}} ("Buyer").\n\n## 1. First point\n\nWrite it here.';

  /* ---------- the team: people who may work on contracts and nothing else ---------- */
  function team(el, key) {
    if (!T.team) { el.innerHTML = '<div class="load"><div class="spin"></div></div>'; callQ('contractTeam').then(function (r) { T.team = r; if (T.tab === 'team') team(el); }, function (e) { el.innerHTML = '<p class="txer">' + esc(why(e)) + '</p>'; T.drawn = ''; }); return; }
    var opt = function (v) { return Object.keys(ROLE).map(function (r) { return '<option value="' + r + '"' + (r === v ? ' selected' : '') + '>' + ROLE[r][0] + '</option>'; }).join(''); };
    el.innerHTML = '<p class="note">Everyone here gets a private link that opens Contracts and nothing else. They do not see your leads, texts, calls or settings.</p>' +
      (key ? '<div class="ct-n"><p><b>The link for ' + esc(key.name) + '</b>. Copy it now, because it is not shown again. Whoever has it can get in, so send it only to them.</p><div class="ofld"><input readonly id="tmL" aria-label="Team link" value="' + esc(location.origin + location.pathname + '#t=' + key.key) + '"></div><button class="btn pri" id="tmC">Copy link</button></div>' : '') +
      '<div class="form ct-me"><label>Name<input id="tmN" maxlength="80"></label><label>Email, if you want to keep it here<input id="tmE" type="email"></label><label class="full">What they may do<select id="tmR">' + opt('viewer') + '</select><span class="city" id="tmX"></span></label><div class="full"><button class="btn pri" id="tmA">Add to the team</button> <span class="txer" id="tmW" role="alert"></span></div></div>' +
      (T.team.length ? '<div class="fu-list">' + T.team.map(function (m) { return '<div class="row ct-i ct-l"><div><div class="addr">' + esc(m.name) + '</div><div class="city">' + esc(m.email || '') + (m.email ? ', ' : '') + (m.seen ? 'last opened ' + new Date(m.seen).toLocaleDateString([], { month: 'short', day: 'numeric' }) : 'not opened yet') + '</div></div><div><select data-mr="' + m.id + '" aria-label="What ' + esc(m.name) + ' may do">' + opt(m.role) + '</select></div><div class="ct-b2"><button class="btn sm" data-mk="' + m.id + '">New link</button><button class="btn sm" data-mx="' + m.id + '">Remove</button></div></div>'; }).join('') + '</div>' : '<div class="empty">Nobody yet. You are the only one who can open Contracts.</div>');
    var tell = function () { $('#tmX').textContent = ROLE[$('#tmR').value][1]; }; tell(); $('#tmR').onchange = tell;
    var go = function (p, name) { $$('#ctBody button,#ctBody select').forEach(function (b) { b.disabled = true; }); p.then(function (r) { T.log = null; T.team = r.team || r; if (T.tab === 'team') team(el, r.key ? { name: name, key: r.key } : null); }, function (e) { if (T.tab !== 'team') return; team(el, key); $('#tmW').textContent = why(e); }); };
    var of = function (id) { return T.team.filter(function (m) { return m.id === id; })[0]; };
    if (key) $('#tmC').onclick = function () { $('#tmL').select(); navigator.clipboard.writeText($('#tmL').value).then(function () { toast('Link copied'); }, function () { toast('Press Ctrl+C to copy it'); }); };
    $('#tmA').onclick = function () { var n = $('#tmN').value.trim(); if (!n) { $('#tmW').textContent = 'Add their name first.'; return; } go(callQ('contractTeamSave', '', { name: n, email: $('#tmE').value.trim(), role: $('#tmR').value }), n); };
    $$('[data-mr]', el).forEach(function (b) { b.onchange = function () { var m = of(b.dataset.mr); go(callQ('contractTeamSave', m.id, { name: m.name, email: m.email, role: b.value })); }; });
    $$('[data-mk]', el).forEach(function (b) { b.onclick = function () { var m = of(b.dataset.mk); if (confirm('Make a new link for ' + m.name + '? The old one stops working.')) go(callQ('contractTeamSave', m.id, { name: m.name, email: m.email, role: m.role, renew: true }), m.name); }; });
    $$('[data-mx]', el).forEach(function (b) { b.onclick = function () { var m = of(b.dataset.mx); if (confirm('Remove ' + m.name + '? Their link stops working right away.')) go(callQ('contractTeamRemove', m.id)); }; });
  }
  var MINE = [['buyer', 'Your company'], ['signer', 'Who signs, full legal name'], ['signerTitle', 'Title'], ['buyerEmail', 'Email for notices'], ['buyerPhone', 'Phone'], ['escrow', 'Usual title company', 2, 'Leave empty to pick it on each deal'], ['emd', 'Deposit'], ['emdDays', 'Deposit due in, business days'], ['emdAfter', 'Counted from', 1, { insp: 'The end of the inspection', sign: 'The day everyone signed' }], ['inspDays', 'Inspection, business days'], ['closeDays', 'Close in, days'], ['costs', 'Closing costs', 1, { buyer: 'We pay both sides', each: 'Each side pays its own' }], ['fee', 'Assignment fee'], ['aDeposit', 'End buyer deposit'], ['aDepositDays', 'Due in, business days']];
  function mine(el) {
    var d = {}; MINE.forEach(function (f) { d[f[0]] = set(f[0]); });
    el.innerHTML = '<p class="note">Filled in on every new contract. You can still change them on each one.</p><div class="form ct-me">' + MINE.map(function (f) { return field(f, d); }).join('') + '<div class="full"><button class="btn pri" id="mS">Save</button> <span class="txer" id="mE"></span></div></div>';
    $('#mS').onclick = function () { var b = this, o = {}; $$('[data-k]', el).forEach(function (i) { o[i.dataset.k] = i.value.trim(); }); b.disabled = true; callQ('saveContractSetup', o).then(function (r) { T.setup = r; b.disabled = false; toast('Saved'); }, function (e) { b.disabled = false; $('#mE').textContent = why(e); }); };
  }
  function history1(el) {
    el.innerHTML = '<div class="load"><div class="spin"></div></div>';
    history0(function () { if (T.tab !== 'log' || !$('#ctBody')) return;
      el.innerHTML = '<div class="ct-q"><button class="btn sm" id="hS">Download as a sheet</button></div>' + (T.log.length ? '<table class="ct-m ct-h"><thead><tr><th>When</th><th>Contract</th><th>What happened</th><th>Who</th></tr></thead><tbody>' + T.log.slice(0, 300).map(function (x) { return '<tr><td>' + esc(new Date(x.at).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })) + '</td><td>' + esc(x.address || '-') + '<div class="city">' + esc(x.id) + '</div></td><td>' + esc(x.what) + '<div class="city">' + esc(x.more) + '</div></td><td>' + esc(x.who) + '</td></tr>'; }).join('') + '</tbody></table>' : '<div class="empty">Nothing has happened yet.</div>');
      $('#hS').onclick = function () { saveText('Contract history ' + today() + '.csv', D.csvOut([['When', 'Contract', 'Address', 'What', 'Details', 'Who']].concat(T.log.map(function (x) { return [new Date(x.at).toISOString(), x.id, x.address, x.what, x.more, x.who]; })))); }; });
  }
  function saveText(name, t) { saveBlob(name, new Blob(['\ufeff' + t], { type: 'text/csv' })); }
  function saveBlob(name, b) { var a = document.createElement('a'); a.href = URL.createObjectURL(b); a.download = name; a.click(); setTimeout(function () { URL.revokeObjectURL(a.href); }, 5000); }

  /* ---------- many at once ---------- */
  function many(el) {
    el.innerHTML = '<p class="note">One row per house, with headings in the first row. Your company, deposit and usual terms are filled in for you. It makes drafts only, so nothing is sent.</p><div class="ct-q"><button class="btn" id="bF">Choose a CSV file</button><button class="btn" id="bE">Get an example sheet</button><input type="file" id="bI" accept=".csv,.tsv,.txt,text/csv" hidden></div><textarea id="bT" class="ct-b" rows="6" placeholder="Or copy the rows from Google Sheets and paste them here" aria-label="Rows"></textarea><div id="bR"></div>';
    $('#bF').onclick = function () { $('#bI').click(); }; $('#bE').onclick = function () { saveText('Contracts example.csv', D.sample()); };
    $('#bI').onchange = function () { var f = this.files[0]; if (f) f.text().then(function (t) { $('#bT').value = t; look(); }); }; $('#bT').oninput = look;
  }
  function look() {
    var r = D.bulk($('#bT').value), el = $('#bR'), base = fresh(null), over = r.deals.length > 100; if (!$('#bT').value.trim()) { el.innerHTML = ''; return; }
    var X = window.CALLS, items = r.deals.map(function (d) { var m = X ? X.match([d.address, d.city, d.state].join(', '), S.allLeads || []) : [], l = m.length === 1 && m[0], x = Object.assign({}, base, d); if (l) { if (!x.county) x.county = l.County; if (!x.zip) x.zip = l.ZIP; if (!x.year) x.year = l['Year Built']; } return { leadId: l ? String(l['Lead ID']) : '', deal: x }; });
    el.innerHTML = (r.bad.length ? '<p class="txer">Left out: ' + r.bad.slice(0, 8).map(function (b) { return 'row ' + b.row + ' (' + esc(b.why) + ')'; }).join(', ') + (r.bad.length > 8 ? ' and ' + (r.bad.length - 8) + ' more' : '') + '.</p>' : '') + (r.skipped.length ? '<p class="city">Columns not used: ' + esc(r.skipped.join(', ')) + '.</p>' : '') + (over ? '<p class="txer">That is more than 100 rows. Split the sheet.</p>' : '') +
      (items.length ? '<table class="ct-m"><thead><tr><th>House</th><th>Seller</th><th>Price</th><th>Closing</th><th>Lead</th></tr></thead><tbody>' + items.slice(0, 100).map(function (x) { return '<tr><td>' + esc(D.full(x.deal)) + '</td><td>' + esc(x.deal.seller || '-') + '</td><td>' + D.usd(x.deal.price) + '</td><td>' + esc(short(x.deal.closeDate)) + '</td><td>' + (x.leadId ? 'Found' : 'None') + '</td></tr>'; }).join('') + '</tbody></table>' + (over ? '' : '<p><button class="btn pri" id="bG">Make ' + items.length + (items.length === 1 ? ' draft' : ' drafts') + '</button></p>') : '<p class="city">No complete rows yet. Each needs an address, city, state and price.</p>');
    if ($('#bG')) $('#bG').onclick = function () { var b = this; b.disabled = true; b.textContent = 'Working...'; callQ('saveContracts', items).then(function (n) { T.list = n.concat(T.list); T.log = null; $('#bT').value = ''; el.innerHTML = '<p>' + n.length + (n.length === 1 ? ' draft is' : ' drafts are') + ' under All contracts.</p><button class="btn" id="bP">Download them as one PDF</button>'; $('#bP').onclick = function () { pdfMany(n); }; toast('Drafts made'); }, function (e) { b.disabled = false; b.textContent = 'Try again'; toast(why(e), 5000); }); };
  }

  /* ---------- on a lead, and on the dashboard ---------- */
  function leadPart(L) {
    var el = $('#ctSec'); if (!el) return; var a = ofLead(L);
    el.innerHTML = '<h4>Contracts</h4>' + (a.length ? '<div class="ct-w">' + a.map(function (c) { var n = open(c) && dates(c).filter(function (x) { return !x.done; })[0]; return '<div><span><b>' + (D.usd(c.deal.price) || 'No price yet') + '</b> ' + stag(c) + (n ? ' <small class="' + (late(n) ? 'txer' : 'city') + '">' + esc(due(n)) + '</small>' : '') + '</span><button class="btn sm" data-co="' + esc(c.id) + '">Open</button></div>'; }).join('') + '</div>' : '<p class="city">The purchase contract and the assignment, filled in from this lead.</p>') + '<p><button class="btn' + (a.length ? '' : ' pri') + '" id="ctMk">Make contract</button></p>';
    $('#ctMk').onclick = function () { start(L); }; $$('[data-co]', el).forEach(function (b) { b.onclick = function () { openId(b.dataset.co); }; });
  }
  /* The lead's next step, when a contract decides it. */
  function next(L) {
    var c = ofLead(L).filter(open)[0], s = L.Status || 'New'; if (!c) return s === 'Under Contract' ? { t: 'Under contract. Make the contract here to keep its dates, or mark it closed once the sale goes through.', b: [['Make contract', 'contract'], ['Mark closed', 'closed']] } : null;
    if (c.stage === 'Draft') return ['Offer Sent', 'Negotiating', 'Under Contract'].indexOf(s) >= 0 ? { t: 'The contract is a draft. Finish it and send it to the seller.', b: [['Open contract', 'contract']] } : null;
    if (c.stage === 'Out for signature') return { t: 'The contract is out for signature' + (c.sign.purchase && c.sign.purchase.who.some(function (w) { return w.role !== 'buyer' && w.seen; }) ? ', and the seller has opened it' : '') + '.', b: [['Open contract', 'contract']] };
    var x = dates(c).filter(function (y) { return !y.done; })[0]; return { t: (c.stage === 'Signed' ? 'Signed. Now find the end buyer. ' : 'Assigned. ') + (x ? due(x) + '.' : 'Every date is done.'), b: [['Open contract', 'contract']] };
  }
  function dash(el) {
    var a = []; T.list.forEach(function (c) { soon(c, 3).forEach(function (x) { a.push({ c: c, x: x }); }); }); a.sort(function (p, q) { return p.x.on < q.x.on ? -1 : 1; });
    el.innerHTML = a.length ? '<div class="card"><h3>Contract dates</h3><div class="fu-list">' + a.slice(0, 8).map(function (o) { return '<div class="row" data-co="' + esc(o.c.id) + '" tabindex="0" role="button"><div><div class="addr">' + esc(o.c.deal.address) + '</div><div class="city">' + esc([o.c.deal.city, o.c.deal.state].filter(Boolean).join(', ')) + '</div></div><div class="td-w"><span class="tag ' + (late(o.x) ? 'bad' : 'warn') + '">' + esc(due(o.x)) + '</span></div><div></div></div>'; }).join('') + '</div></div>' : '';
    $$('[data-co]', el).forEach(function (b) { b.onclick = function () { openId(b.dataset.co); }; b.onkeydown = function (e) { if (e.key === 'Enter') openId(b.dataset.co); }; });
  }
  window.CONTRACTS = { state: T, load: load, lead: leadPart, next: next, dash: dash, start: start, news: news, unread: unread, open: function (L) { var c = ofLead(L).filter(open)[0]; if (c) openId(c.id); else start(L); } };
  setTimeout(load, window.TEAM ? 10 : 2500); setInterval(function () { if (!E || !E.busy) load(); }, 180000);
})();
