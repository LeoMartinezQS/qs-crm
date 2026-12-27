/* The Calculator page: the lead page's own deal calculator for any home, without opening a lead first. "Add to CRM" saves the
   home as a new lead (backend addLead, apps-script/CRM-backend-add-lead.gs) with the numbers on the screen.
   The home being worked on is a draft, kept on this device (qs_draft, and qs_calc_draft for the calculator boxes) until it is
   added or cleared. The math, the tax, rent and insurance figures and the boxes are index.html's: this file only feeds them. */
(function () {
  'use strict';
  var HOME = ['Address', 'City', 'State', 'ZIP', 'Beds', 'Baths', 'SqFt', 'Year Built', 'Type'], MORE = ['Agent Name', 'Agent Phone', 'Agent Email', 'Listing URL', 'Description'];
  var KINDS = [['single_family', 'Single family'], ['multi_family', 'Multi family (2-4)'], ['apartment', 'Apartments (5+)'], ['townhomes', 'Townhouse'], ['condos', 'Condo'], ['mobile', 'Manufactured / mobile'], ['land', 'Land / farm']];
  var D = null, L = null, seat = '', timer = null, said = '', adding = false;

  function read() { try { D = JSON.parse(localStorage.getItem('qs_draft') || 'null'); } catch (e) {} if (!D || typeof D !== 'object') D = { Type: 'single_family' }; }
  function keep() { try { localStorage.setItem('qs_draft', JSON.stringify(D)); } catch (e) {} }
  function edits() { try { return JSON.parse(localStorage.getItem('qs_calc_draft') || '{}') || {}; } catch (e) { return {}; } }
  function t(k) { return String(D[k] == null ? '' : D[k]).trim(); }
  function stateOf(s) { s = String(s || '').trim().toUpperCase().replace(/\./g, ''); if (/^[A-Z]{2}$/.test(s)) return ST_NAMES[s] || s === 'DC' ? s : '';
    return Object.keys(ST_NAMES).filter(function (k) { return ST_NAMES[k].toUpperCase() === s; })[0] || ''; }
  /* "12 Main St, Akron, OH 44306" (a comma before the city) is split into its boxes. Anything else is left to the address finder. */
  function split(s) { var m = String(s || '').trim().replace(/,?\s*(?:USA|United States)$/i, '').match(/^(.+?)\s*,\s*([^,]+?)\s*,?\s+([A-Za-z]{2}|[A-Za-z]+(?: [A-Za-z]+)?)\.?\s*,?\s*(\d{5})?(?:-\d{4})?$/), st = m && stateOf(m[3]);
    return st && /^\d/.test(m[1]) ? { Address: m[1], City: m[2], State: st, ZIP: m[4] || '' } : null; }
  function title(s) { return String(s || '').toLowerCase().replace(/\b[a-z]/g, function (c) { return c.toUpperCase(); }).replace(/\b(Ne|Nw|Se|Sw)\b/g, function (x) { return x.toUpperCase(); }).replace(/\b(\d+)(St|Nd|Rd|Th)\b/g, function (x) { return x.toLowerCase(); }); }

  /* The draft in the shape of a lead. A new address is a new home, so nothing looked up for the last one is carried over. */
  function lead() {
    var id = (t('Address') + '|' + t('ZIP') + '|' + t('State')).toLowerCase().replace(/[^a-z0-9|]+/g, ' ').trim();
    if (!L || seat !== id) { seat = id; L = { 'Lead ID': 'calc ' + id, draft: true, activity: [], Tier: 'M' }; said = ''; D.County = D.at === id ? D.County : ''; }
    HOME.concat(['Description']).forEach(function (k) { L[k] = t(k); });
    L.County = D.County || '';
    var e = edits(); L['List Price'] = e.asking > 0 ? e.asking : ''; L['Value Est'] = e.arv > 0 ? e.arv : '';
    return L;
  }
  function empty() { CK.def.asking = 0; if (!('asking' in CK.edited)) CK.v.asking = 0; }
  function mount() { calcMount(lead()); empty(); calcRender(); }
  /* Every box Leo has not typed in follows the address, the beds, the price and so on. The box being typed in is left alone. */
  function follow() {
    if (!CK.v || !CK.L || !CK.L.draft) return;
    var x = lead(), d = calcDefaults(x), moved = CK.L !== x; CK.L = x; CK.id = String(x['Lead ID']); CK.def = d;
    Object.keys(d).forEach(function (k) { if (!(k in CK.edited)) CK.v[k] = d[k]; }); empty(); calcSet();
    $$('#cpg .cin input').forEach(function (i) { var k = i.dataset.k; if (i !== document.activeElement && !i.dataset.auto) i.value = fmtIn(k, CK.v[k]); });
    if (moved) { calcRender(); return; }
    accShow(); calcOut();
  }

  /* The address finder gives the county (which sets the taxes) and fills in a missing city, state or ZIP. */
  function find() {
    clearTimeout(timer); var x = lead(), id = seat, full = [t('City'), t('State'), t('ZIP')].filter(Boolean).length;
    if (!/^\d+\S*\s+\S/.test(t('Address')) || (!full && t('Address').split(/\s+/).length < 5)) { said = ''; status(); return; }
    if (D.at === id) { look(x, id); status(); return; }
    if (!window.HOOD || !HOOD.geocode) return;
    said = 'Looking up the address...'; status();
    HOOD.geocode(x).then(function (g) {
      if (seat !== id) return;
      var m = String(g.matched || '').split(/\s*,\s*/), st = stateOf(m[2]);
      if (m.length >= 4 && st) { if (!t('City') && !t('State')) D.Address = title(m[0]); if (!t('City')) D.City = title(m[1]); if (!t('State')) D.State = st; if (!t('ZIP')) D.ZIP = m[3].slice(0, 5); }
      D.County = String(g.countyName || '').replace(/ (County|Parish)$/i, ''); fill();
      seat = ''; var c = D.County; D.at = ''; x = lead(); D.at = seat; D.County = x.County = c; keep(); follow(); look(x, seat); status();
    }, function (e) { if (seat !== id) return; said = /could not place/.test(String(e && e.message)) ? 'That address was not found, so taxes and insurance are averages for the state.' : 'The address finder did not answer, so taxes and insurance are averages for the state.'; status(); });
  }
  function look(x, id) {
    said = x.County ? x.County + (x.State === 'LA' ? ' Parish' : ' County') + ' found. Rent, taxes and insurance are filled in as they are looked up.' : '';
    if (!(t('City') && t('State') && t('ZIP'))) return;
    costMount(x); follow();
    setTimeout(function () { if (seat === id && CK.L === x && $('#cpg')) insAsk(x); }, 1500);
  }
  function fill() { HOME.concat(MORE).forEach(function (k) { var i = $('#cpg [data-h="' + k + '"]'); if (i && i !== document.activeElement) i.value = t(k); }); }

  function unit(a) { var m = String(a || '').toUpperCase().match(/(?:\b(?:APT|UNIT|STE|SUITE|LOT)\b|#)[\s#]*(\w+)\s*$/); return m ? m[1] : ''; }
  function same() { var P = COSTS.parseAddr, a = P(t('Address')), z = t('ZIP'); if (!a || !z) return null;
    return (S.allLeads || []).filter(function (l) { var b = l.ZIP === z && P(l.Address); return b && COSTS.sameAddr(a, b) && unit(l.Address) === unit(t('Address')); })[0] || null; }
  function missing() { return [['Address', 'the street address'], ['City', 'the city'], ['State', 'the state'], ['ZIP', 'the ZIP']].filter(function (x) { return !t(x[0]); }).map(function (x) { return x[1]; }); }
  function status() {
    var a = $('#cpSaid'), b = $('#cpAdd'), n = $('#cpDup'); if (!a) return;
    a.textContent = said; var d = same(); b.disabled = adding || !!d; b.textContent = adding ? 'Adding...' : 'Add to CRM';
    n.innerHTML = d ? 'This home is already in the CRM. <button class="btn sm" id="cpOpen">Open the lead</button>' : '';
    if (d) $('#cpOpen').onclick = function () { openLead(d['Lead ID']); };
  }

  /* One line for the timeline: what the calculator said on the tab that is open. */
  function result() {
    var v = CK.v, name = CTABS.filter(function (x) { return x[0] === CK.tab; })[0][1], r;
    if (CK.tab === 'flip') { r = cFlip(v); return r.ready ? name + ': offer ' + cm(r.offer) + ', all in ' + pc(r.pa) + ' of ARV' : ''; }
    if (CK.tab === 'br') { r = cBR(v); return r.ready ? name + ': price ' + cm(r.P) + ', all in ' + pc(r.pa, 0) + ' of ARV, ' + cm(Math.max(0, r.left)) + ' left in the deal, cash flow ' + cm(r.cfm) + ' a month' : ''; }
    if (CK.tab === 'ry') { r = ryModel(v); return r.ready && r.dscr ? name + ': price ' + cm(r.P) + ', DSCR ' + r.dscr.toFixed(2) : ''; }
    r = { cash: cCash, sf: cSF, st: cST, hy: cHY }[CK.tab](v);
    return r.ready ? name + ': offer ' + cm(CK.tab === 'cash' ? r.offer : r.P) + ', cash flow ' + cm(r.cfm) + ' a month, ' + pc(r.coc) + ' cash on cash, ' + cm(r.entry) + ' to enter' : '';
  }
  function add() {
    if (adding) return; var m = missing();
    if (m.length) { toast('Add ' + m.join(', ').replace(/, ([^,]*)$/, ' and $1') + ' first'); return; }
    if (!stateOf(t('State'))) { toast('Type the state as two letters, like OH'); return; }
    if (!/^\d{5}$/.test(t('ZIP'))) { toast('The ZIP needs 5 numbers'); return; }
    var e = Object.assign({}, CK.edited), o = { calc: e, result: result(), county: D.County || '' }; delete e.cRate;
    HOME.concat(MORE).forEach(function (k) { o[k] = t(k); });
    adding = true; status();
    callQ('addLead', o).then(function (r) {
      adding = false; var n = r.lead, id = String(n['Lead ID']);
      if (!S.allLeads.some(function (l) { return String(l['Lead ID']) === id; })) { var row = {}; S.cols.forEach(function (c) { row[c] = c in n ? n[c] : ''; }); row.ZIP = fixZip(row.ZIP); S.allLeads.push(row); applyLeads(); }
      if (r.existed) { status(); toast('This home was already in the CRM. Nothing was changed.', 6000); return; }
      try { localStorage.setItem('qs_calc_' + id, JSON.stringify(e)); } catch (x) {}
      wipe(); S.lc[id] = Promise.resolve(n); cset('L' + id, n); snd('ok'); toast(n.Address + ' is in the CRM'); S.step = { id: id, k: 'numbers' }; openLead(id);
    }, function (x) { adding = false; status(); var why = String(x && x.message || x);
      toast(/unknown (function|action)/i.test(why) ? 'Not added: adding leads is not switched on yet. Your numbers are kept here.' : 'Not added: ' + why, 7000); });
  }
  function wipe() { clearTimeout(timer); D = { Type: 'single_family' }; L = null; seat = said = ''; try { localStorage.removeItem('qs_draft'); localStorage.removeItem('qs_calc_draft'); } catch (e) {} }

  function box(k, label, cls, more) { return '<label' + (cls ? ' class="' + cls + '"' : '') + '>' + label + '<input data-h="' + k + '" value="' + esc(t(k)) + '" autocomplete="off" ' + (more || '') + '></label>'; }
  function render(el) {
    if ($('#drawer').classList.contains('on')) return;
    if ($('#cpg') && CK.L && CK.L === L) { status(); return; }
    $('#drawer').innerHTML = ''; read(); var num = 'inputmode="decimal"';
    el.innerHTML = '<div class="lhead"><h2>Calculator</h2><button class="btn sm" id="cpNew">Start over</button></div><div id="cpg">' +
      '<div class="cp-p"><h3>Property</h3><div class="form cp-f">' + box('Address', 'Address', 'full', 'placeholder="12 Main St, Akron, OH 44306"') + box('City', 'City', 'full') + box('State', 'State', '', 'maxlength="20"') + box('ZIP', 'ZIP', '', 'inputmode="numeric" maxlength="10"') +
      box('Beds', 'Beds', '', num) + box('Baths', 'Baths', '', num) + box('SqFt', 'Sq ft', '', num) + box('Year Built', 'Year built', '', num) +
      '<label class="full">Type<select data-h="Type">' + KINDS.map(function (k) { return '<option value="' + k[0] + '"' + (k[0] === D.Type ? ' selected' : '') + '>' + k[1] + '</option>'; }).join('') + '</select></label></div><p class="city" id="cpSaid" aria-live="polite"></p></div>' +
      '<div class="cp-c"><div class="sec" id="calcSec"></div></div>' +
      '<div class="cp-a"><h3>Add it as a lead</h3><div class="form cp-f">' + box('Agent Name', 'Agent or seller', 'full') + box('Agent Phone', 'Phone', '', 'inputmode="tel"') + box('Agent Email', 'Email', '', 'inputmode="email"') + box('Listing URL', 'Listing link', 'full') +
      '<label class="full">Notes about the home<textarea data-h="Description" rows="3">' + esc(t('Description')) + '</textarea></label></div><p class="city" id="cpDup"></p><button class="btn pri" id="cpAdd">Add to CRM</button></div></div>';
    mount();
    $$('[data-h]', el).forEach(function (i) { var k = i.dataset.h, place = ['Address', 'City', 'State', 'ZIP'].indexOf(k) >= 0;
      i.oninput = function () { D[k] = i.value; if (/^(Beds|Baths|SqFt|Year Built)$/.test(k)) D[k] = i.value.replace(/[^\d.]/g, '');
        if (k === 'Address') { var p = split(i.value); if (p) { D.City = p.City; D.State = p.State; D.ZIP = p.ZIP || t('ZIP'); D.whole = p.Address; fill(); } else D.whole = ''; }
        if (place) { D.at = ''; clearTimeout(timer); timer = setTimeout(settle, 1200); }
        keep(); if (MORE.indexOf(k) < 0 || k === 'Description') { if (!place) follow(); } if (place) status(); };
      i.onchange = function () { if (place) settle(); else { D[k] = t(k); fill(); keep(); } }; });
    /* Asking price and ARV also drive the rent, the taxes and the insurance. The box itself is handled by calcRender first. */
    $('#calcSec').oninput = function (e) { if (/^(asking|arv)$/.test(e.target.dataset.k || '')) follow(); };
    $('#cpAdd').onclick = add; $('#cpNew').onclick = function () { wipe(); el.innerHTML = ''; render(el); $('#cpg [data-h="Address"]').focus(); };
    if (t('Address')) settle(); else status();
  }
  /* Typing in the address has stopped */
  function settle() { clearTimeout(timer); if (!$('#cpg')) return; if (D.whole) { D.Address = D.whole; D.whole = ''; var i = $('#cpg [data-h="Address"]'); i.value = D.Address; }
    var s = stateOf(t('State')); if (s) D.State = s; D.ZIP = t('ZIP').replace(/-\d{0,4}$/, ''); fill(); keep(); follow(); find(); }

  window.CALCPAGE = { render: render, split: split, result: result };
  if (S.view === 'calc' && $('#v-calc')) render($('#v-calc'));
})();
