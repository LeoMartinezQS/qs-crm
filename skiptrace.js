/* Skip tracing (Leo, Dec 25 2026). One press finds the owner's phone number in free records: who owns the home, who stands behind a
   company, and which phones and emails those records tie to them. No people-search site is opened, linked or read, and nothing is paid for.
   The work is done by the skip trace program on this computer (folder skiptrace, http://127.0.0.1). This file is its pages in the CRM: the button on
   every lead, the Skip trace page and the "Owner research" part of a lead. A number is only ever added to a lead, never put over another one, and the
   CRM's own backend (apps-script/CRM-backend-skiptrace.gs) does the writing and keeps the log. */
(function () {
  'use strict';
  var LINK = '', T = { me: null, off: '', tab: 'find', jobs: {}, open: 0 };
  try { LINK = localStorage.getItem('qs_st') || ''; T.tab = sessionStorage.getItem('qs_st_tab') || 'find'; } catch (e) { }
  (function () { var m = location.hash.match(/st=(\d{4,5}-[a-f0-9]{32,})/); if (!m) return; LINK = m[1]; try { localStorage.setItem('qs_st', LINK); } catch (e) { } history.replaceState(null, '', location.pathname + '#/skip'); })();
  /* The first three are what the work needs. The rest is under More. */
  var PAGES = [['find', 'Find a phone number'], ['review', 'Human review queue'], ['set', 'Settings'], ['look', 'Property research'], ['bulk', 'Bulk research'], ['dash', 'Dashboard'], ['own', 'Owner intelligence'], ['hist', 'Property ownership history'], ['phone', 'Phone intelligence'], ['email', 'Email intelligence'], ['llc', 'LLC intelligence'],
    ['cover', 'Sources and coverage'], ['verify', 'Verification results'], ['log', 'Processing history'], ['qa', 'QA dashboard']], MAIN = 3;
  var GRADE = { VERIFIED: ['Verified by the owner', 'good'], HIGH: ['High confidence', 'good'], MEDIUM: ['Medium confidence', 'new'], LOW: ['Low confidence', 'warn'], UNVERIFIED: ['Unverified', 'off'] }, GOOD = ['VERIFIED', 'HIGH', 'MEDIUM'];      /* a good one goes on the lead by itself */
  var MARK = { correct: 'Correct, the owner confirmed it', wrong_person: 'Wrong person', disconnected: 'Disconnected', shared: 'Shared household number', incorrect: 'Incorrect', unable: 'Unable to verify', review: 'Flag for manual review' }, DEAD = ['wrong_person', 'disconnected', 'incorrect'];
  var BAND = { verified: ['Verified', 'good'], probable: ['Probable', 'new'], uncertain: ['Uncertain', 'warn'], conflicting: ['Conflicting', 'bad'], not_found: ['Not found', 'off'] };
  var COVER = { tested: ['Available and tested', 'good'], not_tested: ['Available, not tested', 'new'], partial: ['Partially available', 'warn'], manual: ['Manual lookup required', 'off'], down: ['Temporarily unavailable', 'bad'], none: ['Not available', 'off'] };
  var FLAG = { absentee: 'Absentee owner', out_of_state: 'Out-of-state owner', llc: 'Company-owned', inherited: 'Inherited (documented)', recent: 'Recently transferred', multi: 'Owns several properties', mailing_differs: 'Mailing address differs', estate: 'Estate-related', distressed: 'Possible distress' };
  var FIELD = { owner: 'Owner', mailing: 'Mailing address', parcel: 'Parcel number', phone: 'Phone', email: 'Email' };
  var STATE = { open: ['Waiting', 'warn'], approved: ['Approved', 'good'], rejected: ['Rejected', 'off'], wrong: ['Marked incorrect', 'bad'], research: ['More research asked', 'new'], conflict: ['Identity conflict', 'bad'], superseded: ['Replaced by newer result', 'off'], applied: ['In the CRM', 'good'] };
  var STATES = 'AL AK AZ AR CA CO CT DE DC FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ NM NY NC ND OH OK OR PA RI SC SD TN TX UT VT VA WA WV WI WY'.split(' ');

  /* ---------- the program on this computer ---------- */
  function port() { return LINK.split('-')[0]; }
  function ask(path, o) {
    o = o || {};
    if (!LINK) return Promise.reject(new Error('not paired'));
    var h = { 'x-token': LINK.split('-')[1], 'x-crm-key': KEY }, b = o.body;
    if (b !== undefined && !(b instanceof FormData)) { h['content-type'] = 'application/json'; b = JSON.stringify(b); }
    return fetch('http://127.0.0.1:' + port() + path, { method: o.how || (b === undefined ? 'GET' : 'POST'), headers: h, body: b }).then(function (r) {
      if (o.blob && r.ok) return r.blob();
      return r.json().catch(function () { return {}; }).then(function (j) { if (!r.ok) { var e = new Error(j.error || (Array.isArray(j.detail) ? 'Something in the form is missing.' : 'The skip trace program answered ' + r.status)); e.status = r.status; throw e; } return j; });
    }, function () { var e = new Error('The skip trace program on this computer does not answer. Start "QuickSell SkipTrace" and try again.'); e.away = 1; throw e; });
  }
  function url(path, q) { var s = Object.keys(q).filter(function (k) { return q[k] !== '' && q[k] != null; }).map(function (k) { return k + '=' + encodeURIComponent(q[k]); }).join('&'); return path + (s ? '?' + s : ''); }
  function can(n) { return !!T.me && T.me.level >= n; }           /* 1 look, 2 research, 3 decide, 4 the program itself */

  /* ---------- small pieces ---------- */
  function num(n) { return Number(n || 0).toLocaleString('en-US'); }
  function day(t) { if (!t) return ''; var d = new Date(String(t).length > 10 ? t : t + 'T12:00:00'); return /^\d{4}$/.test(t) ? String(t) : isNaN(d) ? String(t) : d.toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' }); }
  function when(t) { var d = new Date(t); return !t || isNaN(d) ? '' : d.toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }); }
  function tag(x, map) { var m = map[x] || [x || 'Not known', 'off']; return '<span class="tag ' + m[1] + '">' + esc(m[0]) + '</span>'; }
  function score(s) { return s ? '<b class="sk-n">' + (s.band === 'not_found' ? '' : s.value == null ? s.score : s.value) + '</b> ' + tag(s.band, BAND) : ''; }
  function safe(u) { return /^https?:\/\//i.test(u || '') ? u : ''; }
  function link(u, t) { return safe(u) ? '<a href="' + esc(u) + '" target="_blank" rel="noopener noreferrer">' + esc(t) + '</a>' : esc(t); }
  function src(x) { return link(x.url, x.source || 'record') + (x.as_of || x.date ? ', dated ' + esc(day(x.as_of || x.date)) : '') + (x.retrieved || x.found ? ', read ' + esc(day(x.retrieved || x.found)) : ''); }
  function empty(t) { return '<div class="empty">' + t + '</div>'; }
  function table(heads, rows, none) { return rows.length ? '<div class="sk-tw"><table class="sk-t"><thead><tr>' + heads.map(function (h) { return '<th>' + esc(h) + '</th>'; }).join('') + '</tr></thead><tbody>' + rows.join('') + '</tbody></table></div>' : empty(none); }
  function tr(cells, heads, attr) { return '<tr' + (attr || '') + '>' + cells.map(function (c, i) { return '<td data-h="' + esc(heads[i] || '') + '">' + (c === '' || c == null ? '<span class="city">-</span>' : c) + '</td>'; }).join('') + '</tr>'; }
  function opts(list, cur, first) { return (first !== undefined ? '<option value="">' + esc(first) + '</option>' : '') + list.map(function (x) { var v = Array.isArray(x) ? x : [x, x]; return '<option value="' + esc(v[0]) + '"' + (v[0] === cur ? ' selected' : '') + '>' + esc(v[1]) + '</option>'; }).join(''); }
  function bandOpts(cur) { return opts(Object.keys(BAND).map(function (k) { return [k, BAND[k][0]]; }), cur, 'Any status'); }
  function on(sel, el, ev, fn) { $$(sel, el).forEach(function (x) { x['on' + ev] = fn; }); }
  function busy(b, t) { var old = b.textContent; b.disabled = true; if (t) b.textContent = t; return function () { b.disabled = false; b.textContent = old; }; }
  function fail(e) { toast(String(e && e.message || e), 6000); }
  function pager(total, at, n) { return total > n ? '<div class="sk-pg"><button class="btn sm" data-pg="' + Math.max(0, at - n) + '"' + (at ? '' : ' disabled') + '>Previous</button><span class="city">' + num(at + 1) + ' to ' + num(Math.min(total, at + n)) + ' of ' + num(total) + '</span><button class="btn sm" data-pg="' + (at + n) + '"' + (at + n < total ? '' : ' disabled') + '>Next</button></div>' : total ? '<p class="city sk-pg">' + num(total) + (total === 1 ? ' result' : ' results') + '</p>' : ''; }
  function why(list) { return '<ul class="sk-w">' + (list || []).map(function (w) { return '<li><b>' + (w.points > 0 ? '+' : '') + w.points + '</b>' + esc(w.text) + '</li>'; }).join('') + '</ul>'; }
  function county(st, name) { return 'https://publicrecords.netronline.com/state/' + encodeURIComponent(st) + (name ? '/county/' + encodeURIComponent(String(name).toLowerCase().replace(/[^a-z0-9]+/g, '_')) : ''); }

  /* ---------- leads ---------- */
  function lead(id) { return (S.allLeads || []).filter(function (l) { return String(l['Lead ID']) === String(id); })[0]; }
  function flat(a) { return String(a || '').toUpperCase().replace(/\bSTREET\b/g, 'ST').replace(/\bAVENUE\b/g, 'AVE').replace(/\bROAD\b/g, 'RD').replace(/\bDRIVE\b/g, 'DR').replace(/\bLANE\b/g, 'LN').replace(/\bCOURT\b/g, 'CT').replace(/\bBOULEVARD\b/g, 'BLVD').replace(/[^A-Z0-9]/g, ''); }
  function leadAt(addr, zip) { var k = flat(addr); return k && (S.allLeads || []).filter(function (l) { return flat(l.Address) === k && String(l.ZIP).slice(0, 5) === String(zip || '').slice(0, 5); })[0]; }
  function list(v) { return String(v || '').split(/[,;]| or /).map(function (x) { return x.trim(); }).filter(Boolean); }
  /* What the CRM has now goes along, so the queue shows it next to what was found. */
  function pack(leads) {
    var ids = leads.map(function (l) { return String(l['Lead ID']); }), parts = []; for (var i = 0; i < ids.length; i += 500) parts.push(ids.slice(i, i + 500));
    return Promise.all(parts.map(function (p) { return callQ('stGet', p); })).then(function (rs) { return Object.assign.apply(null, [{}].concat(rs)); }, function () { return {}; }).then(function (now) {
      return leads.map(function (l) { var id = String(l['Lead ID']), c = now[id] || {};
        return { lead_id: id, address: l.Address, city: l.City, state: l.State, zip: l.ZIP, county: l.County || '', crm: { owner: c.owner || '', mailing: c.mailing || '', parcel: c.parcel || '', phones: c.phones || list(l['Extra Phones']), emails: c.emails || list(l['Extra Emails']), tier: l.Tier, people: l.Description && window.OFFM && OFFM.is(l) ? [OFFM.fact(l, 'Person to look up')].filter(Boolean) : [], mail: l.Description && window.OFFM && OFFM.is(l) ? OFFM.fact(l, 'Mail') : '' } }; });
    });
  }
  /* The owner the CRM already has, from the daily county lookup or typed in on the lead. The program uses it where no free county list names one. */
  function onFile(id) { if (typeof pfUrl !== 'function' || !pfUrl()) return Promise.resolve({}); return pfCall('getOwner', id).then(function (r) { return (r || {}).owner || {}; }).catch(function () { return {}; }); }
  function line(L) { return Promise.all([pack([L]), onFile(String(L['Lead ID']))]).then(function (r) {
    var q = r[0][0], c = q.crm, o = r[1], names = [o.manual_owner].concat(c.people || [], String(o.entity_people || '').split('|')).map(function (n) { return String(n || '').replace(/\(.*$/, '').trim(); });
    c.people = names.filter(function (n, i) { return n && names.indexOf(n) === i; }).slice(0, 2); c.file_owner = o.manual_owner || o.owner_name || ''; c.mail = o.manual_mailing || c.mail || o.mailing_address || ''; return q; }); }
  /* The list behind an off-market home names its parcel: when the address alone was not enough, the parcel number settles it. */
  function apn(L, outcome) { return ['not found', 'several parcels', 'owner from the CRM'].indexOf(outcome) >= 0 && window.OFFM && OFFM.is(L) ? OFFM.fact(L, 'Parcel') : ''; }
  function traceLead(L) { return line(L).then(function (q) { return ask('/lookup', { body: q }).then(function (x) { var n = apn(L, ((x.property || {}).summary || {}).outcome); return n ? ask('/lookup', { body: Object.assign({}, q, { apn: n }) }).catch(function () { return x; }) : x; }); }); }

  /* ================================================================ one property */
  function best(d, kind) { return (d.scores || []).filter(function (s) { return s.kind === kind; }); }
  function contactRows(d, kind) {
    var rows = best(d, kind); if (!rows.length) return empty(kind === 'phone' ? 'No public record ties a phone number to this owner.' : 'No public record ties an email address to this owner.');
    var weak = rows.filter(function (s) { return s.value < 50; }), good = rows.filter(function (s) { return s.value >= 50; });
    return (good.map(one).join('') || '<p>Nothing that is tied to this owner by more than a name.</p>') + (weak.length ? '<details class="sk-d"><summary>Weak finds (' + weak.length + '), not proposed for the CRM</summary>' + weak.map(one).join('') + '</details>' : '');
    function one(s) { var c = d.contacts[s.subject] || { checks: {}, claims: [] }, k = c.checks || {}, facts = [];
      if (kind === 'phone') { facts.push(k.line_type ? 'Line type: ' + String(k.line_type).replace(/_/g, ' ') : 'Line type not known'); if (k.place) facts.push('number from ' + k.place); if (k.ext) facts.push('extension ' + k.ext); }
      else facts.push(!k.ok ? k.why || 'not a usable address' : k.mx === 'yes' ? 'The domain takes mail. The mailbox itself is not checked' : k.mx === 'none' ? 'The domain takes no mail' : 'The domain did not answer');
      return '<div class="sk-c"><div class="sk-ch"><b>' + esc(s.shown) + '</b><span>' + score(s) + (kind === 'phone' ? ' ' + dnc(c.dnc) : '') + '</span></div><p class="city">' + esc(facts.join(', ')) + '. ' + c.claims.map(function (m) { return esc(m.named || 'No name') + ' in ' + src(m) + (m.verdict ? ', your team: ' + esc(m.verdict) : ''); }).join('. ') + '</p><details><summary>Why ' + s.value + '</summary>' + why(s.why) + '<p class="city">' + esc(s.measured) + '</p></details>' +
        (can(3) ? '<button class="btn sm" data-block="' + esc(s.subject) + '" data-kind="' + kind + '">Do not contact</button>' : '') + '</div>'; }
  }
  function dnc(v) { return v === 'on' ? '<span class="tag bad">On Do Not Call</span>' : v === 'off' ? '<span class="tag good">Not on Do Not Call</span>' : '<span class="tag off">Do Not Call not checked</span>'; }
  function detail(d, small) {
    var own = best(d, 'owner')[0], L = d.lead_id && lead(d.lead_id), n = (d.reviews || []).filter(function (r) { return r.state === 'open'; }).length, sum = d.summary || {}, cov = sum.coverage || {};
    var fl = Object.keys(d.flags || {}).filter(function (k) { return d.flags[k].on; }), H1 = ['Date', 'Kind', 'From', 'To', 'Price', 'Source'], H2 = ['What', 'Value', 'Result', 'Why', 'Source'], H3 = ['On record here', 'Compared with', 'Decision', 'Score', 'Why'];
    var DEC = { same: ['Same', 'good'], review: ['A person has to look', 'warn'], different: ['Not the same', 'off'] }, ST = { agrees: ['Agrees', 'good'], conflicts: ['Conflicts', 'bad'], outdated: ['Outdated', 'off'], repeat: ['Same office, counted once', 'off'], info: ['For information', 'off'], missing: ['Missing', 'off'] };
    var h = (small ? '' : '<h3>' + esc(d.line) + '</h3>') + '<div class="sk-o"><div><span class="sk-ow">' + (d.owner ? esc(d.owner) : 'No owner found') + '</span> ' + score(own) + '</div>' +
      (d.owner ? '' : '<p>' + esc({ 'no source here': 'There is no free owner record for this county yet.', 'not on the map': 'The free map does not know this address, and the owner list here can only be asked by place. Check how the address is written.', 'several parcels': 'Several parcels share this address, so none was picked. Add the unit number or the parcel number.', 'source did not answer': 'The county service did not answer. Try again later.' }[sum.outcome] || 'The county record has no match for this address.') + ' ' + (d.state ? link(county(d.state, cov.name || d.county), 'Open the county\'s own sites') : '') + '</p>') + '</div>';
    h += '<div class="kv">' + kv('Mailing address', d.mailing) + kv('Parcel number', d.apn) + kv('County', d.county ? d.county + ', ' + d.state : '') + kv('Assessed for tax', d.assessed ? money(d.assessed) : '') + kv('County\'s market figure', d.market ? money(d.market) : '') + kv('Use', d.use) + kv('Year built', d.year_built) + kv('Sq ft', d.sqft ? num(d.sqft) : '') + kv('Last researched', when(d.researched)) + '</div>' +
      '<p class="city sk-m">The assessed figure is what the county taxes, not what the home would sell for. No equity is worked out from it.</p>';
    if (fl.length) h += '<ul class="sk-fl">' + fl.map(function (k) { return '<li><b>' + esc(FLAG[k] || k) + '</b> ' + esc(d.flags[k].why) + ' <span class="city">(' + esc(d.flags[k].source) + ')</span></li>'; }).join('') + '</ul>';
    if (own && own.why.length) h += '<details class="sk-d"><summary>Why the owner score is ' + own.value + '</summary>' + why(own.why) + '<p class="city">' + esc(own.measured) + ' The score adds up evidence. It is not a chance of being right.</p></details>';
    if (d.businesses.length) h += '<h4>Company behind it</h4>' + d.businesses.map(firm).join('');
    h += '<h4>Phones</h4>' + contactRows(d, 'phone') + '<h4>Emails</h4>' + contactRows(d, 'email');
    if ((sum.notes || []).length + (sum.errors || []).length) h += '<h4>What could not be found or asked</h4><ul class="sk-fl">' + (sum.errors || []).concat(sum.notes || []).map(function (x) { return '<li>' + esc(x) + '</li>'; }).join('') + '</ul>';
    h += '<details class="sk-d"' + (small ? '' : ' open') + '><summary>Ownership history (' + d.transfers.length + ')</summary>' + table(H1, d.transfers.map(function (t) { return tr([esc(day(t.date)), esc(t.kind), esc(t.seller), esc(t.buyer), t.price ? money(t.price) : '', src(t)], H1); }), 'No sale or deed is on record in the sources for this county.') + '</details>';
    h += '<details class="sk-d"><summary>All evidence (' + d.evidence.length + ')</summary>' + table(H2, d.evidence.map(function (v) { return tr([esc(FIELD[v.field] || v.field), esc(v.value) + (v.subject ? '<div class="city">for ' + esc(v.subject) + '</div>' : ''), tag(v.stance, ST), esc(v.why), src(v) + ' <button class="sk-l" data-raw="' + v.raw + '">Show the record</button>'], H2); }), 'Nothing yet.') + '</details>';
    if (d.matches.length) h += '<details class="sk-d"><summary>Is it the same person or company? (' + d.matches.length + ')</summary>' + table(H3, d.matches.map(function (m) { return tr([esc(m.left), esc(m.right), tag(m.decision, DEC), String(m.score), esc((m.why || []).join('. '))], H3); }), '') + '</details>';
    h += '<div class="sk-b">' + (n ? '<button class="btn pri" data-rev="' + d.id + '">Review ' + n + (n === 1 ? ' finding' : ' findings') + '</button>' : '') + (L && !small ? '<button class="btn" data-lead="' + esc(d.lead_id) + '">Open the lead</button>' : '') +
      (!d.lead_id && !small ? '<span class="city">This home is not a lead in the CRM, so there is nothing to approve. Add it on the <a href="#/calc">Calculator</a> page first.</span>' : '') + (can(2) ? '<button class="btn" data-again="' + d.id + '">Research again</button>' : '') + (can(4) && !small ? '<button class="btn" data-del="' + d.id + '">Delete this research</button>' : '') + '</div>';
    return h;
  }
  function firm(b) {
    return '<div class="sk-c"><div class="sk-ch"><b>' + esc(b.display) + '</b><span class="city">' + esc([b.status, b.state, b.number && 'number ' + b.number, b.formed && 'since ' + day(b.formed)].filter(Boolean).join(', ') || 'Not found in a state register') + '</span></div>' +
      (b.people || []).map(function (p) { return '<p><b>' + esc(p.name) + '</b> ' + esc(p.title || p.role) + (p.address ? '<br>' + esc(p.address) : '') + '<br><span class="city">' + src(p) + '</span></p>'; }).join('') + (b.addresses || []).map(function (a) { return '<p class="city">Company address: ' + esc(a.address) + '. ' + src(a) + '</p>'; }).join('') +
      ((b.properties || []).length ? '<p class="city">Homes here under this name: ' + b.properties.map(function (p) { return '<button class="sk-l" data-prop="' + p.id + '">' + esc(p.line) + '</button>'; }).join(', ') + '</p>' : '') + '</div>';
  }
  function wire(el, d, redo) {
    on('[data-prop]', el, 'click', function () { T.prop = +this.dataset.prop; go('look'); });
    on('[data-raw]', el, 'click', function () { ask('/raw/' + this.dataset.raw).then(function (r) { box('The record as the source gave it', '<p class="city">' + esc(r.source) + ', read ' + esc(when(r.fetched)) + (safe(r.url) ? '. ' + link(r.url, 'Open the source') : '') + '</p><pre class="sk-raw">' + esc(JSON.stringify(r.body, null, 1)) + '</pre>'); }).catch(fail); });
    on('[data-rev]', el, 'click', function () { T.rev = { state: 'open', prop: +this.dataset.rev, lead: d.lead_id }; if (S.cur) closeLead(); T.tab = 'review'; S.view === 'skip' ? go('review') : show('skip'); });
    on('[data-lead]', el, 'click', function () { openLead(this.dataset.lead); });
    on('[data-del]', el, 'click', function () { if (!confirm('Delete everything the skip trace program keeps about this home? The lead in the CRM stays as it is.')) return; ask('/properties/' + this.dataset.del, { how: 'DELETE' }).then(function () { toast('Deleted'); T.prop = 0; draw(); }).catch(fail); });
    on('[data-again]', el, 'click', function () { var end = busy(this, 'Asking the sources...'), L = d.lead_id && lead(d.lead_id); (L ? traceLead(L) : ask('/lookup', { body: { address: d.line, county: d.county, apn: d.apn, fips: d.fips, state: d.state } })).then(function (r) { redo(r.property); }).catch(fail).then(end); });
    on('[data-block]', el, 'click', function () { blockBox(this.dataset.kind, this.dataset.block, function () { ask('/properties/' + d.id).then(redo).catch(fail); }); });
  }
  function box(title, html, wide) {
    var o = document.createElement('div'); o.className = 'sk-ov'; o.innerHTML = '<div class="obox" role="dialog" aria-modal="true" aria-label="' + esc(title) + '"' + (wide ? ' style="width:min(1000px,100%)"' : '') + '><div class="oh"><b>' + esc(title) + '</b><button class="btn sm" data-x style="margin-left:auto">Close</button></div><div class="sk-ob">' + html + '</div></div>';
    document.body.appendChild(o); var was = document.activeElement; function shut() { o.remove(); document.removeEventListener('keydown', key, true); if (was && was.focus) was.focus(); } function key(e) { if (/^Arrow(Left|Right)$/.test(e.key) && !/INPUT|TEXTAREA|SELECT/.test(e.target.tagName)) e.stopPropagation(); if (e.key === 'Escape') { e.stopPropagation(); shut(); } }
    document.addEventListener('keydown', key, true); o.onclick = function (e) { if (e.target === o) shut(); }; $('[data-x]', o).onclick = shut; $('[data-x]', o).focus(); o.shut = shut; return o;
  }
  function blockBox(kind, value, then, off) {
    var o = box('Do not contact', '<p>' + esc(kind === 'phone' ? tel(value) : value) + ' will never be proposed for a lead again. ' + (off ? 'It is taken off this lead too.' : 'Numbers that are in the CRM already stay there.') + '</p><div class="form"><label class="full">Why<select id="skWhy">' + opts([['asked', 'The person asked us not to'], ['dnc', 'It is on a Do Not Call list'], ['wrong', 'It belongs to somebody else'], ['deleted', 'The person asked us to delete it']], 'asked') + '</select></label><div class="full"><button class="btn pri" id="skBlk">Block it</button></div></div>');
    $('#skBlk', o).onclick = function () { ask('/blocked', { body: { kind: kind, value: value, reason: $('#skWhy', o).value } }).then(function () { toast('Blocked'); o.shut(); then(); }).catch(fail); };
  }

  /* ================================================================ the pages. Each gets its place and fills it. */
  var P = {};
  /* Any address, a lead or not: the same press and the same answer as on a lead. */
  P.find = function (el) {
    el.innerHTML = '<form class="sk-f" id="skF"><label class="w">Address of the home<input name="address" autocomplete="off" placeholder="Street, city, state and ZIP" value="' + esc(T.typed || '') + '"></label><button class="btn pri"' + (can(2) ? '' : ' disabled') + '>Find owner\'s phone number</button></form>' +
      '<p class="city sk-m">Asks the free records that cover the home: the county\'s owner list, voter lists that print a phone, license, permit and company registers, and an open map of businesses. It costs nothing and opens no other site.</p><div id="skR"></div>';
    var R = $('#skR', el), run = T.look0 = (T.look0 || 0) + 1;
    function put(a, L) { if (run !== T.look0 || !R.isConnected) return; T.last = [a, L]; R.innerHTML = '<div class="sk-r"><h3>' + esc(a.property.address) + '</h3>' + (L ? '<p><button class="sk-l" data-ol>This home is a lead. Open it</button></p>' : '') + '<div class="sk-pop0"></div></div>'; if (L) $('[data-ol]', R).onclick = function () { openLead(String(L['Lead ID'])); };
      tell($('.sk-pop0', R), a, L, { again: function () { go1(L, a.property.address); }, redraw: function (b) { put(b, L); }, leave: function () { } }); if (L) auto(L, a, function () { put(a, L); }); }
    function go1(L, line) {
      var end = busy($('#skF button', el), 'Searching...'), say = function (t) { if (R.isConnected) R.innerHTML = wait_(t); }; say('Looking in the official records for ' + (L ? L.Address : line) + '...');
      (L ? search(L, say) : find({ address: line }, say)).then(function (a) { put(a, L); badge(); }).catch(function (e) { if (e.away) { T.me = null; draw(); return; } R.innerHTML = empty(esc(e.message)); }).then(end);
    }
    $('#skF', el).onsubmit = function (e) { e.preventDefault(); var a = $('input', this).value.trim(); if (!a) return; T.typed = a; var m = a.match(/^(.*?),.*?(\d{5})(?:-\d{4})?\s*$/); go1(m && leadAt(m[1], m[2]) || null, a); };
    if (T.last) put(T.last[0], T.last[1]); else $('#skF input', el).focus({ preventScroll: true });
  };

  P.dash = function (el) {
    return ask('/dashboard').then(function (d) {
      var r = d.reviews || {}, c = d.coverage || {}, H = ['', 'Verified', 'Probable', 'Uncertain', 'Conflicting', 'Not found'], tot = Object.keys(c).reduce(function (a, k) { return a + c[k]; }, 0);
      var k = [['Homes researched', d.properties, 'verify'], ['With an owner', d.with_owner, 'own'], ['Phones', d.phones, 'phone'], ['Emails', d.emails, 'email'], ['Waiting for review', r.open || 0, 'review'], ['Written to the CRM', d.changes, 'log']];
      el.innerHTML = '<div class="kpis">' + k.map(function (x) { return '<button class="kpi' + (x[2] === 'review' && x[1] ? ' hot' : '') + '" data-go="' + x[2] + '"><b class="v">' + num(x[1]) + '</b><span class="l">' + x[0] + '</span></button>'; }).join('') + '</div>' +
        (d.properties ? '' : '<div class="card"><h3>Start here</h3><p>Type an address and find the owner\'s phone number, or press the button on any lead.</p><div class="sk-b"><button class="btn pri" data-go="find">Find a phone number</button></div></div>') +
        '<div class="card"><h3>How sure the results are</h3>' + table(H, ['owner', 'phone', 'email'].map(function (x) { return tr(['<b>' + { owner: 'Owners', phone: 'Phones', email: 'Emails' }[x] + '</b>'].concat(Object.keys(BAND).map(function (b) { return num((d.bands[x] || {})[b]); })), H); }), '') + '</div>' +
        '<div class="card"><h3>Lists</h3>' + (d.jobs.length ? d.jobs.map(jobRow).join('') : empty('No list has been run yet.')) + '</div>' +
        '<div class="card"><h3>Counties with a free owner record</h3><p>' + num(c.tested) + ' of ' + num(tot) + ' counties are tested and working, ' + num(c.partial) + ' work in part, and ' + num((c.manual || 0) + (c.none || 0)) + ' have to be looked up by hand. <button class="sk-l" data-go="cover">See them by state</button></p></div>' +
        ((d.sources.failing || []).length ? '<div class="card"><h3>Sources with a problem</h3><ul class="sk-fl">' + d.sources.failing.map(function (x) { return '<li><b>' + esc(x.name) + '</b> ' + esc(x.error) + '</li>'; }).join('') + '</ul></div>' : '');
      on('[data-go]', el, 'click', function () { go(this.dataset.go); }); jobWire(el);
    });
  };

  P.look = function (el) {
    el.innerHTML = '<form class="sk-f" id="skF"><label class="w">Address<input name="address" autocomplete="off" placeholder="Street, city, state and ZIP"></label><button class="btn pri">Look up</button></form>' +
      '<details class="sk-d" id="skMore"><summary>Search by parcel number or by owner name</summary><form class="sk-f" id="skA"><label>Parcel number<input name="apn" required></label><label>County<input name="county" required></label><label>State<select name="state" required>' + opts(STATES, '', 'State') + '</select></label><button class="btn">Find the parcel</button></form>' +
      '<form class="sk-f" id="skO"><label>Owner name<input name="name" required minlength="3"></label><label>County<input name="county"></label><label>State<select name="state" required>' + opts(STATES, '', 'State') + '</select></label><button class="btn">Find homes of this owner</button></form></details><div id="skR"></div>';
    var R = $('#skR', el);
    function showIt(d) { T.prop = d.id; R.innerHTML = '<div class="sk-r">' + detail(d) + '</div>'; wire(R, d, showIt); }
    function run(q, b) { var end = busy(b, 'Asking the sources...'); R.innerHTML = ''; return ask('/lookup', { body: q }).then(function (r) { showIt(r.property); }).catch(function (e) { R.innerHTML = empty(esc(e.message)); }).then(end); }
    function vals(f) { var o = {}; $$('input,select', f).forEach(function (x) { o[x.name] = x.value.trim(); }); return o; }
    $('#skF', el).onsubmit = function (e) { e.preventDefault(); var a = vals(this).address, b = $('button', this); if (!a) return; var m = a.match(/^(.*?),.*?(\d{5})(?:-\d{4})?\s*$/), L = m && leadAt(m[1], m[2]); if (!L) return run({ address: a }, b);
      var end = busy(b, 'Asking the sources...'); traceLead(L).then(function (r) { showIt(r.property); }).catch(function (x) { R.innerHTML = empty(esc(x.message)); }).then(end); };
    $('#skA', el).onsubmit = function (e) { e.preventDefault(); run(vals(this), $('button', this)); };
    $('#skO', el).onsubmit = function (e) { e.preventDefault(); var q = vals(this), end = busy($('button', this), 'Searching...'), H = ['Owner', 'Home', 'Mailing address', 'Parcel', 'Assessed for tax', '']; ask(url('/owners', q)).then(function (r) {
      R.innerHTML = '<div class="sk-r"><h3>Homes under ' + esc(q.name) + '</h3><p class="city">The same name is not always the same person. Compare the mailing address.</p>' + (r.notes || []).map(function (n) { return '<p>' + esc(n) + '</p>'; }).join('') + table(H, (r.rows || []).map(function (x, i) { return tr([esc(x.owner), esc(x.address), esc(x.mailing), esc(x.apn), x.assessed ? money(x.assessed) : '', '<button class="btn sm" data-i="' + i + '">Research</button>'], H); }), 'Nothing under this name.') + '</div>';
      on('[data-i]', R, 'click', function () { var x = r.rows[this.dataset.i]; run({ address: x.address, apn: x.apn, county: x.county || q.county, state: q.state, fips: x.fips }, this); });
    }).catch(function (x) { R.innerHTML = empty(esc(x.message)); }).then(end); };
    if (!can(2)) $$('button', el).forEach(function (b) { b.disabled = true; });
    if (T.prop) return ask('/properties/' + T.prop).then(showIt).catch(function () { T.prop = 0; });
    $('#skF input', el).focus({ preventScroll: true });
  };

  /* ---------- lists ---------- */
  var JOB = { queued: 'Waiting to start', running: 'Running', paused: 'Paused', done: 'Finished', cancelled: 'Stopped' };
  function jobRow(j) {
    var c = j.counts, fin = c.done + c.failed + c.bad, live = j.state === 'running' || j.state === 'queued';
    return '<div class="sk-j" data-job="' + j.id + '"><div class="sk-ch"><button class="sk-l" data-jo="' + j.id + '"><b>' + esc(j.name) + '</b></button><span>' + esc(JOB[j.state] || j.state) + '</span></div><div class="trk"><div class="fill" style="width:' + (j.total ? fin / j.total * 100 : 0) + '%"></div></div><p class="city">' + num(fin) + ' of ' + num(j.total) + ' lines. ' + num(c.done) + ' researched' + (c.failed ? ', ' + num(c.failed) + ' failed' : '') + (c.bad ? ', ' + num(c.bad) + ' not usable or double' : '') + (j.waiting ? ', ' + num(j.waiting) + ' waiting to be tried again' : '') + (live && j.left_minutes != null ? '. About ' + num(j.left_minutes) + ' minutes left' : '') + (j.per_hour && fin ? '. ' + num(j.per_hour) + ' an hour' : '') + '. Started ' + esc(when(j.created)) + (j.by ? ' by ' + esc(j.by) : '') + '</p>' +
      (can(2) ? '<div class="sk-b">' + (live ? '<button class="btn sm" data-js="pause">Pause</button>' : '') + (j.state === 'paused' ? '<button class="btn sm" data-js="resume">Go on</button>' : '') + (live || j.state === 'paused' ? '<button class="btn sm" data-js="cancel">Stop</button>' : '') + (c.failed && !live ? '<button class="btn sm" data-js="retry">Try the failed lines again</button>' : '') + (fin ? '<button class="btn sm" data-jx="csv">Download CSV</button><button class="btn sm" data-jx="xlsx">Download Excel</button>' : '') + '</div>' : '') + '</div>';
  }
  function jobWire(el) {
    $$('.sk-j', el).forEach(function (r) { var id = +r.dataset.job;
      on('[data-jo]', r, 'click', function () { T.open = id; go('bulk'); });
      on('[data-js]', r, 'click', function () { var w = this.dataset.js; if (w === 'cancel' && !confirm('Stop this list? What is done stays. The rest will not be researched.')) return; ask('/jobs/' + id + '/' + w, { body: {} }).then(draw).catch(fail); });
      on('[data-jx]', r, 'click', function () { var k = this.dataset.jx, end = busy(this); ask('/jobs/' + id + '/export.' + k, { blob: 1 }).then(function (b) { var a = document.createElement('a'); a.href = URL.createObjectURL(b); a.download = 'skip-trace-' + id + '.' + k; a.click(); setTimeout(function () { URL.revokeObjectURL(a.href); }, 5000); }).catch(fail).then(end); });
    });
    clearTimeout(T.tick); if ($$('.sk-j', el).length && /"(pause)"/.test(el.innerHTML)) T.tick = setTimeout(tick, 2500);
  }
  /* A running list moves on by itself while it is on the screen. */
  function tick() { if (S.view !== 'skip' || !$('#skB')) return; if (document.hidden) { T.tick = setTimeout(tick, 5000); return; }
    ask('/jobs').then(function (r) { var some = 0; r.rows.forEach(function (j) { var x = $('.sk-j[data-job="' + j.id + '"]'); if (!x) return; some = 1; var t = document.createElement('div'); t.innerHTML = jobRow(j); x.replaceWith(t.firstChild); }); if (some) jobWire($('#skB')); }).catch(function () { T.tick = setTimeout(tick, 8000); }); }
  P.bulk = function (el) {
    var fl = typeof filtered === 'function' ? filtered() : [], H = ['Line', 'Address', 'Result', 'Note', ''];
    return ask('/jobs').then(function (r) {
      el.innerHTML = '<div class="grid2 sk-2"><div class="card"><h3>From a file</h3><p>CSV or Excel, one home on each line, with the address, city, state and ZIP. Up to 20,000 lines.</p><label class="btn" tabindex="0">Choose a file<input type="file" id="skFile" accept=".csv,.xlsx,.txt" hidden></label><div id="skMap"></div></div>' +
        '<div class="card"><h3>From your leads</h3><p>' + (fl.length === 1 ? 'The one lead that shows' : 'The ' + num(fl.length) + ' leads that show') + ' on the Leads page with the filters set there now. Findings go to the review queue.</p><div class="form"><label>How many, best first<input id="skN" type="number" min="1" max="' + fl.length + '" value="' + Math.min(500, fl.length) + '"></label><label class="full sk-ck"><input type="checkbox" id="skAgain"> Also those researched in the last 30 days</label></div><div class="sk-b"><button class="btn pri" id="skL"' + (fl.length && can(2) ? '' : ' disabled') + '>Research these leads</button><button class="btn" id="skLf">Change the filters</button></div></div></div>' +
        '<div class="card"><h3>Lists</h3>' + (r.rows.length ? r.rows.map(jobRow).join('') : empty('No list has been run yet.')) + '</div><div id="skOne"></div>';
      jobWire(el);
      $('#skLf').onclick = function () { show('leads'); };
      $('#skL').onclick = function () { var n = Math.max(1, Math.min(fl.length, +$('#skN').value || 0)), end = busy(this, 'Sending the leads...'), ag = $('#skAgain').checked, by = S.sort && S.sort.k === '__score' && typeof scoreOf === 'function' ? fl.slice().sort(function (a, b) { return scoreOf(b, S.f.rank) - scoreOf(a, S.f.rank); }) : fl;
        pack(by.slice(0, n)).then(function (x) { return ask('/jobs/leads', { body: { leads: x, again: ag } }); }).then(function (j) { toast(j.again ? 'This list was run before. Here it is.' : 'Started. You can leave this page.'); T.open = j.id; draw(); }).catch(function (e) { fail(e); end(); }); };
      $('#skFile').onchange = function () { var f = this.files[0], M = $('#skMap'); if (!f) return; M.innerHTML = '<p class="city">Reading the file...</p>'; var b = new FormData(); b.append('file', f);
        ask('/jobs/preview', { body: b }).then(function (p) {
          var W = [['address', 'Address'], ['city', 'City'], ['state', 'State'], ['zip', 'ZIP'], ['county', 'County'], ['apn', 'Parcel number']];
          M.innerHTML = '<p>' + num(p.lines) + ' lines in ' + esc(f.name) + '.' + (p.not_usable ? ' ' + num(p.not_usable) + ' can\'t be used: ' + esc(p.why.join('; ')) + '.' : '') + '</p><div class="form">' + W.map(function (w) { return '<label>' + w[1] + '<select data-m="' + w[0] + '">' + opts(p.headings, p.mapping[w[0]] || '', 'Not in the file') + '</select></label>'; }).join('') + '</div><div class="sk-b"><button class="btn pri" id="skGo">Research ' + num(p.lines) + ' homes</button></div>';
          $('#skGo').disabled = !can(2);
          $('#skGo').onclick = function () { var m = {}, end = busy(this, 'Starting...'); $$('[data-m]', M).forEach(function (x) { if (x.value) m[x.dataset.m] = x.value; }); var q = new FormData(); q.append('file', f); q.append('mapping', JSON.stringify(m)); ask('/jobs', { body: q }).then(function (j) { toast(j.again ? 'This file was run before. Here it is.' : 'Started. You can leave this page.'); T.open = j.id; draw(); }).catch(function (e) { fail(e); end(); }); };
        }).catch(function (e) { M.innerHTML = '<p>' + esc(e.message) + '</p>'; }); };
      if (T.open) return one(0, '');
      function one(at, st) { return ask(url('/jobs/' + T.open, { at: at, n: 50, state: st })).then(function (j) {
        $('#skOne').innerHTML = '<div class="card"><div class="lhead"><h3>' + esc(j.name) + '</h3><select id="skSt" aria-label="Which lines">' + opts([['done', 'Researched'], ['failed', 'Failed'], ['bad', 'Not usable'], ['queued', 'Waiting']], st, 'All lines') + '</select></div>' +
          table(H, j.rows.map(function (i) { var q = i.input; return tr([String(i.row), esc([q.address || q.apn, q.city, q.state, q.zip].filter(Boolean).join(', ')), esc(i.outcome || { queued: 'waiting', running: 'running' }[i.state] || i.state), esc(i.note), i.property_id ? '<button class="btn sm" data-prop="' + i.property_id + '">Open</button>' : ''], H); }), 'No lines here.') + pager(j.lines, at, 50) + '</div>';
        $('#skSt').onchange = function () { one(0, this.value); }; on('[data-pg]', $('#skOne'), 'click', function () { one(+this.dataset.pg, st); }); on('[data-prop]', $('#skOne'), 'click', function () { T.prop = +this.dataset.prop; go('look'); });
      }).catch(function () { T.open = 0; }); }
    });
  };

  /* ---------- the review queue ---------- */
  P.review = function (el) {
    var R = T.rev = T.rev || { state: 'open' }, q = { state: R.state, lead: R.lead || '', at: R.at || 0, n: 60 };
    return Promise.all([ask(url('/reviews', q)), can(3) ? ask('/sync/preview', { body: {} }) : { changes: [] }]).then(function (a) {
      var r = a[0], pv = a[1], by = {}, order = [];
      r.rows.forEach(function (x) { if (!by[x.property_id]) { by[x.property_id] = []; order.push(x.property_id); } by[x.property_id].push(x); });
      if (!R.lead) { T.n = r.counts.open || 0; paint(); }
      el.innerHTML = '<div class="ct-t ct-f0">' + ['open', 'approved', 'conflict', 'research', 'rejected', 'wrong', 'applied', 'superseded'].map(function (k) { return '<button aria-pressed="' + (k === R.state) + '" data-st="' + k + '">' + STATE[k][0] + (r.counts[k] ? ' (' + num(r.counts[k]) + ')' : '') + '</button>'; }).join('') + '</div>' +
        (pv.changes.length ? '<div class="nxt"><p>' + num(pv.changes.length) + (pv.changes.length === 1 ? ' approved change is' : ' approved changes are') + ' not in the CRM yet.</p><div><button class="btn sm pri" id="skSync">Look at them and write to the CRM</button></div></div>' : '') +
        (R.lead ? '<p class="city sk-m">Only ' + esc((lead(R.lead) || {}).Address || 'one lead') + '. <button class="sk-l" id="skAll">Show all leads</button></p>' : '') +
        (order.length ? order.map(function (p) { return group(by[p]); }).join('') : empty(R.state === 'open' ? 'Nothing is waiting for you.' : 'Nothing here.')) + pager(r.total, q.at, 60);
      on('[data-st]', el, 'click', function () { R.state = this.dataset.st; R.at = 0; draw(); }); on('[data-pg]', el, 'click', function () { R.at = +this.dataset.pg; draw(); });
      if ($('#skAll')) $('#skAll').onclick = function () { T.rev = { state: 'open' }; draw(); };
      if ($('#skSync')) $('#skSync').onclick = sync;
      on('[data-open]', el, 'click', function () { T.prop = +this.dataset.open; go('look'); }); on('[data-lead]', el, 'click', function () { openLead(this.dataset.lead); });
      on('[data-act]', el, 'click', function () { var act = this.dataset.act, g = this.closest('.sk-g'), ids = this.dataset.id ? [+this.dataset.id] : $$('[data-id][data-act=approve]', g).map(function (b) { return +b.dataset.id; }), note = '';
        if (act === 'wrong') { note = prompt('What is wrong with it? This is kept with the record.', ''); if (note === null) return; }
        $$('button', g).forEach(function (b) { b.disabled = true; });
        ask('/reviews/decide', { body: { ids: ids, action: act, note: note } }).then(function () {
          if (act !== 'research') return; var x = by[g.dataset.p][0], L = lead(x.lead_id); if (!L) return; toast('Asking the sources again...'); return traceLead(L);
        }).then(function () { badge(); draw(); }).catch(function (e) { fail(e); draw(); }); });
    });
  };
  function group(rows) {
    var x = rows[0], many = rows.filter(function (r) { return r.state === 'open' && !r.blocked; }).length > 1 && can(3);
    return '<div class="sk-g" data-p="' + x.property_id + '"><div class="sk-ch"><button class="sk-l" data-open="' + x.property_id + '"><b>' + esc(x.address) + '</b></button><span>' + (many ? '<button class="btn sm" data-act="approve">Approve all of it</button> ' : '') + (lead(x.lead_id) ? '<button class="btn sm" data-lead="' + esc(x.lead_id) + '">Open the lead</button>' : '') + '</span></div>' + rows.map(function (r) {
      var act = can(3) && ['open', 'research', 'conflict', 'approved', 'rejected', 'wrong'].indexOf(r.state) >= 0, B = function (a, t, c) { return '<button class="btn sm' + (c || '') + '" data-act="' + a + '" data-id="' + r.id + '">' + t + '</button>'; };
      return '<div class="sk-v"><div><div class="city">' + esc(FIELD[r.field]) + '</div><b>' + esc(r.shown) + '</b>' + (r.state !== 'open' ? ' ' + tag(r.state, STATE) : '') + (r.field === 'phone' ? ' ' + dnc(r.dnc) : '') + (r.blocked ? ' <span class="tag bad">Do not contact</span>' : '') + '<div class="city">In the CRM now: ' + (r.old ? esc(r.old) + (r.field === 'phone' || r.field === 'email' ? '. The new one is added behind it' : '') : 'nothing') + '</div></div>' +
        '<div>' + score(r) + '<div class="city">' + src({ url: r.source_url, source: r.source, found: r.found, as_of: (r.support[0] || {}).date }) + '</div><details><summary>' + r.support.length + ' for, ' + r.against.length + ' against</summary><ul class="sk-fl">' + r.support.map(function (s) { return '<li>' + esc(s.value) + ': ' + esc(s.why) + '. ' + src(s) + '</li>'; }).join('') + r.against.map(function (s) { return '<li><span class="tag bad">Against</span> ' + esc(s.value) + ': ' + esc(s.why) + '. ' + src(s) + '</li>'; }).join('') + '</ul></details>' + (r.note ? '<p class="sk-nt">' + esc(r.note) + '</p>' : '') + '</div>' +
        '<div class="sk-b">' + (!act ? '' : r.state !== 'open' ? B('reopen', 'Put back in the queue') : (r.blocked ? '' : B('approve', 'Approve', ' pri')) + B('reject', 'Reject') + '<details class="sk-mo"><summary class="btn sm">More</summary><div>' + B('research', 'Ask for more research') + B('wrong', 'Mark as incorrect') + B('conflict', 'Flag an identity conflict') + '</div></details>') + '</div></div>'; }).join('') + '</div>';
  }
  /* The last look: before and after of every change, and one button that writes exactly this list. */
  function sync() {
    ask('/sync/preview', { body: {} }).then(function (p) {
      var H = ['Lead', 'Field', 'In the CRM now', 'After', 'Score'], o = box('Write to the CRM', '<p>These ' + num(p.changes.length) + ' changes were approved. The CRM checks each one again: if somebody changed the field in the meantime, it is left alone and comes back to the queue. Phones and emails are added and never replace one.</p>' +
        table(H, p.changes.map(function (c) { return tr([esc(c.address), FIELD[c.field], esc(c.old), '<b>' + esc(c.field === 'phone' ? tel(c['new']) : c['new']) + '</b>', c.score + ' ' + tag(c.band, BAND)], H); }), 'Nothing is approved.') + '<div class="sk-b"><button class="btn pri" id="skW">Write ' + num(p.changes.length) + (p.changes.length === 1 ? ' change' : ' changes') + ' to the CRM</button></div>', 1);
      $('#skW', o).onclick = function () { var end = busy(this, 'Writing...');
        ask('/sync/apply', { body: { ids: p.changes.map(function (c) { return c.id; }), confirm: p.confirm } }).then(function (r) { var c = r.counts, bad = r.results.filter(function (x) { return x.result === 'conflict' || x.result === 'failed'; });
          $('.sk-ob', o).innerHTML = '<p><b>' + num(c.applied) + ' written to the CRM' + (c.already ? ', ' + num(c.already) + ' already there' : '') + (c.conflict ? ', ' + num(c.conflict) + ' left alone because the CRM changed' : '') + (c.failed ? ', ' + num(c.failed) + ' not written' : '') + '.</b></p>' + (bad.length ? '<ul class="sk-fl">' + bad.map(function (x) { return '<li>' + esc((lead(x.lead) || {}).Address || x.lead) + ', ' + FIELD[x.field] + ': ' + esc(x.message || (x.result === 'conflict' ? 'the CRM has ' + (x.before || 'nothing') + ' now' : '')) + '</li>'; }).join('') + '</ul>' : '');
          badge(); draw(); if (typeof load === 'function') load().catch(function () { });
        }).catch(function (e) { fail(/unknown (action|function)/i.test(e.message) ? new Error('The CRM backend does not have skip tracing yet, so nothing was written. Your approvals are kept.') : e); end(); }); };
    }).catch(fail);
  }
  function tel(n) { var d = String(n).replace(/\D/g, '').slice(-10); return '(' + d.slice(0, 3) + ') ' + d.slice(3, 6) + '-' + d.slice(6); }

  /* ---------- what is stored, five ways to look at it ---------- */
  function propList(el, o) {
    var F = T[o.key] = T[o.key] || { q: '', state: '', county: '', band: '', flags: [], at: 0 };
    el.innerHTML = '<form class="sk-f"><label class="w">Address, owner or parcel<input name="q" value="' + esc(F.q) + '"></label><label>State<select name="state">' + opts(STATES, F.state, 'All') + '</select></label><label>County<input name="county" value="' + esc(F.county) + '"></label><label>Owner status<select name="band">' + bandOpts(F.band) + '</select></label><button class="btn pri">Search</button></form>' +
      (o.flags ? '<div class="sk-cks">' + Object.keys(FLAG).map(function (k) { return '<label class="sk-ck"><input type="checkbox" value="' + k + '"' + (F.flags.indexOf(k) >= 0 ? ' checked' : '') + '> ' + FLAG[k] + '</label>'; }).join('') + '</div><p class="city sk-m">Homes have to fit every box you tick. Each mark comes from a record, never from a guess.</p>' : '') + '<div id="skList"></div>';
    function run() { return ask(url('/properties', { q: F.q, state: F.state, county: F.county, band: F.band, flags: F.flags.join(','), at: F.at, n: 50 })).then(function (r) { var L = $('#skList'); if (!L) return; L.innerHTML = table(o.heads, r.rows.map(function (p) { return tr(o.row(p), o.heads, ' data-prop="' + p.id + '" tabindex="0" class="sk-go"'); }), 'Nothing fits. Research some homes first, or take a filter off.') + pager(r.total, F.at, 50);
      on('[data-pg]', L, 'click', function () { F.at = +this.dataset.pg; run(); }); on('.sk-go', L, 'click', function () { o.open(+this.dataset.prop); }); on('.sk-go', L, 'keydown', function (e) { if (e.key === 'Enter') o.open(+this.dataset.prop); }); }).catch(fail); }
    $('form', el).onsubmit = function (e) { e.preventDefault(); $$('input,select', this).forEach(function (x) { F[x.name] = x.value.trim(); }); F.at = 0; run(); };
    on('.sk-cks input', el, 'change', function () { F.flags = $$('.sk-cks input:checked', el).map(function (x) { return x.value; }); F.at = 0; run(); });
    return run();
  }
  function toProp(id) { T.prop = id; go('look'); }
  function top(p, k) { var s = ((p.scores || {})[k] || []).slice().sort(function (a, b) { return b.value - a.value; })[0]; return !s || s.band === 'not_found' ? tag('not_found', BAND) : (k === 'phone' ? esc(tel(s.subject)) + ' ' : k === 'email' ? esc(s.subject) + ' ' : '') + score(s); }
  P.own = function (el) { return propList(el, { key: 'fOwn', flags: 1, open: toProp, heads: ['Owner', 'Home', 'Mailing address', 'Marks', 'Owner score'], row: function (p) { return [p.owner ? '<b>' + esc(p.owner) + '</b>' : '', esc(p.line), esc(p.mailing), esc(p.flags.map(function (f) { return FLAG[f]; }).join(', ')), top(p, 'owner')]; } }); };
  P.verify = function (el) { return propList(el, { key: 'fVer', open: toProp, heads: ['Home', 'Result', 'Owner', 'Best phone', 'Best email', 'Researched'], row: function (p) { return ['<b>' + esc(p.line) + '</b>', esc(p.outcome), top(p, 'owner'), top(p, 'phone'), top(p, 'email'), esc(day(p.researched))]; } }); };
  P.hist = function (el) {
    return propList(el, { key: 'fHis', heads: ['Home', 'Owner now', 'County', 'Owner score'], row: function (p) { return ['<b>' + esc(p.line) + '</b>', esc(p.owner), esc(p.county && p.county + ', ' + p.state), top(p, 'owner')]; }, open: function (id) {
      ask('/properties/' + id).then(function (d) { var H = ['Date', 'Kind', 'From', 'To', 'Price', 'Document', 'Source'], past = d.links.filter(function (l) { return l.role === 'past_owner' || (l.role === 'owner' && !l.current); });
        var o = box('Ownership history', '<h3>' + esc(d.line) + '</h3><p>Owner now: <b>' + esc(d.owner || 'not found') + '</b> ' + score(best(d, 'owner')[0]) + '</p>' + table(H, d.transfers.map(function (t) { return tr([esc(day(t.date)), esc(t.kind), esc(t.seller), esc(t.buyer), t.price ? money(t.price) : '', esc(t.deed), src(t)], H); }), 'No sale or deed is on record in the free sources for this county.') +
          (past.length ? '<p class="city">Earlier owners seen: ' + past.map(function (l) { return esc(l.name) + (l.since ? ' (' + esc(day(l.since)) + ')' : ''); }).join(', ') + '</p>' : '') + '<div class="sk-b"><button class="btn" id="skFull">Open the whole result</button></div>', 1); $('#skFull', o).onclick = function () { o.shut(); toProp(id); }; }).catch(fail); } }); };
  function contactPage(kind) { return function (el) {
    var F = T['f' + kind] = T['f' + kind] || { q: '', band: '', at: 0 }, ph = kind === 'phone', H = [ph ? 'Phone' : 'Email', 'Owner and home', 'Score', ph ? 'Line' : 'Mail check', ph ? 'Do Not Call' : 'Dated', 'Found in', 'Last checked'];
    el.innerHTML = '<form class="sk-f" id="skChk"><label class="w">Check one ' + (ph ? 'number' : 'address') + '<input name="v" required></label><button class="btn">Check</button></form><div id="skCr"></div><p class="city sk-m">' + (ph ? 'Checked for its format, its area and your Do Not Call files. Nobody is called or texted. Mobile or landline comes from the US phone number table and says which kind of company got the number first.' : 'Checked for its format and whether the domain takes mail. No email is sent, so a good domain does not prove that the mailbox exists.') + '</p>' +
      '<form class="sk-f" id="skFl"><label class="w">' + (ph ? 'Number' : 'Email') + ' or owner<input name="q" value="' + esc(F.q) + '"></label><label>Status<select name="band">' + bandOpts(F.band) + '</select></label><button class="btn pri">Search</button></form><div id="skList"></div>';
    $('#skChk', el).onsubmit = function (e) { e.preventDefault(); ask(url('/check/' + kind, { value: $('input', this).value })).then(function (r) {
      $('#skCr').innerHTML = '<div class="sk-c"><div class="sk-ch"><b>' + esc(r.ok ? r.shown : $('#skChk input').value) + '</b><span>' + (r.ok ? '<span class="tag good">Format is valid</span>' : '<span class="tag bad">Not usable</span>') + (ph && r.ok ? ' ' + dnc(r.dnc) : '') + '</span></div><p>' + esc(ph ? [r.why, r.type && 'line type ' + r.type, r.place && 'number from ' + r.place, r.country].filter(Boolean).join(', ') : !r.ok ? r.why : { yes: 'The domain takes mail. The mailbox itself is not checked.', none: 'The domain takes no mail.' }[r.mx] || 'The domain did not answer. Try again later.') + '</p>' + ((r.seen || []).length ? '<p class="city">Seen here with: ' + r.seen.map(function (x) { return esc(x.named) + (x.property ? ', ' + esc(x.property) : ''); }).join('; ') + '</p>' : '<p class="city">Not in any of your research yet.</p>') + '</div>'; }).catch(fail); };
    function run() { return ask(url('/contacts/' + kind, { q: F.q, band: F.band, at: F.at, n: 50 })).then(function (r) { var L = $('#skList'); if (!L) return;
      L.innerHTML = table(H, r.rows.map(function (x) { var c = x.checks || {}; return tr(['<b>' + esc(x.shown) + '</b>' + (x.original && x.original !== x.shown ? '<div class="city">written as ' + esc(x.original) + '</div>' : ''), esc(x.owner) + '<div class="city">' + esc(x.property) + '</div>', score(x), ph ? esc(String(c.line_type || 'Not known').replace(/_/g, ' ')) + (c.place ? '<div class="city">' + esc(c.place) + '</div>' : '') : esc(!c.ok ? 'Not usable' : c.mx === 'yes' ? 'Domain takes mail' : c.mx === 'none' ? 'Domain takes no mail' : 'Not known'), ph ? dnc(x.dnc) : esc(day(x.as_of)), esc(x.sources.join(', ')) + (ph && x.as_of ? '<div class="city">dated ' + esc(day(x.as_of)) + '</div>' : ''), esc(day(x.last_checked))], H, ' class="sk-go" tabindex="0" data-prop="' + x.property_id + '"'); }), 'Nothing found yet.') + pager(r.total, F.at, 50);
      on('[data-pg]', L, 'click', function () { F.at = +this.dataset.pg; run(); }); on('.sk-go', L, 'click', function () { toProp(+this.dataset.prop); }); on('.sk-go', L, 'keydown', function (e) { if (e.key === 'Enter') toProp(+this.dataset.prop); }); }); }
    $('#skFl', el).onsubmit = function (e) { e.preventDefault(); F.q = $('[name=q]', this).value.trim(); F.band = $('[name=band]', this).value; F.at = 0; run().catch(fail); };
    return run();
  }; }
  P.phone = contactPage('phone'); P.email = contactPage('email');
  P.llc = function (el) {
    el.innerHTML = '<form class="sk-f" id="skReg"><label class="w">Company name<input name="name" required minlength="3"></label><label>State<select name="state">' + opts(STATES, '', 'All registers') + '</select></label><button class="btn pri">Search the state registers</button></form><div id="skRr"></div><div class="card"><h3>Companies in your research</h3><div id="skList"></div></div>';
    $('#skReg').disabled = !can(2);
    $('#skReg').onsubmit = function (e) { e.preventDefault(); var end = busy($('button', this), 'Asking the registers...'), H = ['Company', 'Status', 'People on file', 'Address', 'Name match', 'Source'], M = { same: ['Same name', 'good'], review: ['Close, a person has to look', 'warn'], different: ['Another company', 'off'] };
      ask(url('/registers', { name: $('[name=name]', this).value, state: $('[name=state]', this).value })).then(function (r) { $('#skRr').innerHTML = (r.notes || []).map(function (n) { return '<p class="city">' + esc(n) + '</p>'; }).join('') + (r.asked.length ? '<p class="city">Asked: ' + esc(r.asked.join(', ')) + '</p>' : '<p>No free register covers this state. ' + 'Use the Secretary of State\'s own search page.</p>') + table(H, r.rows.map(function (x) { return tr(['<b>' + esc(x.name) + '</b><div class="city">' + esc([x.state, x.number].filter(Boolean).join(', ')) + '</div>', esc(x.status) + (x.formed ? '<div class="city">since ' + esc(day(x.formed)) + '</div>' : ''), x.people.map(function (p) { return esc(p.name) + ' <span class="city">' + esc(p.title) + '</span>'; }).join('<br>'), esc(x.address), tag(x.match.decision, M) + '<div class="city">' + esc((x.match.why || []).join(', ')) + '</div>', link(x.url, x.source)], H); }), 'No company with this name.'); }).catch(function (x) { $('#skRr').innerHTML = empty(esc(x.message)); }).then(end); };
    var at = 0; function run() { return ask(url('/businesses', { at: at, n: 30 })).then(function (r) { var L = $('#skList'); L.innerHTML = (r.rows.length ? r.rows.map(firm).join('') : empty('No company-owned home has been researched yet.')) + pager(r.total, at, 30); on('[data-prop]', L, 'click', function () { toProp(+this.dataset.prop); }); on('[data-pg]', L, 'click', function () { at = +this.dataset.pg; run(); }); }); }
    return run();
  };

  /* ---------- coverage ---------- */
  P.cover = function (el) {
    return ask(url('/coverage', { state: T.st || '' })).then(function (r) {
      var K = Object.keys(COVER), H = ['State'].concat(K.map(function (k) { return COVER[k][0]; })), C = ['County', 'Status', 'Homes in it', 'Owner filled in', 'Mailing filled in', 'Records', 'Last checked', 'County sites'];
      if (T.st) {
        el.innerHTML = '<div class="lhead"><h3>' + esc(T.st) + '</h3><button class="btn sm" id="skBack">All states</button></div>' + table(C, r.rows.map(function (c) { var pc = function (v) { return c.gis ? v + '%' : ''; }; return tr(['<b>' + esc(c.name) + '</b><div class="city">' + c.fips + '</div>', tag(c.status, COVER) + (c.note ? '<div class="city">' + esc(c.note) + '</div>' : '') + (c.restrictions ? '<details><summary>The terms</summary><p class="city">' + esc(c.restrictions) + '</p></details>' : ''), pc(c.share), pc(c.owner), pc(c.mailing), esc((c.source_names || []).join('; ')) + (c.license ? '<div class="city">Licence: ' + esc({ open: 'open data', 'public': 'public, no licence stated', restricted: 'restricted' }[c.license] || c.license) + '</div>' : ''), esc(day(c.last_checked)), link(c.assessor_url || county(c.state, c.name), c.assessor_url ? 'Assessor' : 'Find them') + (c.recorder_url ? ', ' + link(c.recorder_url, 'Recorder') : '') + (can(4) ? '<br><button class="sk-l" data-ed="' + c.fips + '">Edit</button>' : '')], C); }), 'No counties.');
        $('#skBack').onclick = function () { T.st = ''; draw(); };
        on('[data-ed]', el, 'click', function () { var c = r.rows.filter(function (x) { return x.fips === this.dataset.ed; }, this)[0], o = box(c.name + ', ' + c.state, '<div class="form"><label class="full">Assessor page<input name="assessor_url" value="' + esc(c.assessor_url) + '"></label><label class="full">Recorder page<input name="recorder_url" value="' + esc(c.recorder_url) + '"></label><label class="full">Rules or limits<input name="restrictions" value="' + esc(c.restrictions) + '"></label><label class="full">Note<input name="note" value="' + esc(c.note) + '"></label><div class="full"><button class="btn pri">Save</button></div></div>');
          $('.pri', o).onclick = function () { var b = {}; $$('input', o).forEach(function (x) { b[x.name] = x.value.trim(); }); ask('/coverage/' + c.fips, { how: 'PUT', body: b }).then(function () { o.shut(); draw(); }).catch(fail); }; });
        return;
      }
      var t = r.total, sum = function (s) { return K.reduce(function (a, k) { return a + s[k]; }, 0); };
      el.innerHTML = '<p>' + num(t.tested) + ' of ' + num(r.counties) + ' counties are tested and working. A county counts as tested only after its own record was read and addresses from it were found again. One good county never makes its state covered.</p>' +
        table(H, Object.keys(r.states).sort().map(function (s) { var x = r.states[s]; return tr(['<b>' + s + '</b> <span class="city">' + sum(x) + '</span>'].concat(K.map(function (k) { return x[k] ? num(x[k]) : ''; })), H, ' class="sk-go" tabindex="0" data-s="' + s + '"'); }), 'The coverage list is empty.') + '<div class="card"><h3>Every other source</h3><p>Only sources marked FREE can be switched on. Anything with a price, or with a price nobody could confirm, stays off.</p><div id="skSrc"></div></div>';
      function op() { T.st = this.dataset.s; draw(); scrollTo(0, 0); } on('.sk-go', el, 'click', op); on('.sk-go', el, 'keydown', function (e) { if (e.key === 'Enter') op.call(this); });
      return srcList($('#skSrc'));
    });
  };
  var HEALTH = { ok: ['Working', 'good'], failing: ['Failing', 'bad'], blocked: ['Refused us', 'bad'], '': ['Not used yet', 'off'] };
  function srcList(el) {
    var H = ['Source', 'Cost', 'State of it', 'Licence', 'Trust', ''], COST = { free: ['FREE', 'good'], paid: ['PAID, never used', 'bad'], unknown: ['UNKNOWN, never used', 'warn'] }, ABOUT = [['phones', 'Phones in it'], ['covers', 'Covers'], ['charge', 'Charge'], ['card', 'Credit card'], ['account', 'Account'], ['commercial', 'Business use'], ['keep', 'Keeping the data'], ['limits', 'Limits']];
    function about(a) { return a ? '<details><summary>Terms and cost</summary><div class="kv">' + ABOUT.map(function (k) { return a[k[0]] ? kv(k[1], a[k[0]]) : ''; }).join('') + '</div>' + (safe(a.page) ? '<p>' + link(a.page, 'The official page') + '</p>' : '') + '</details>' : ''; }
    return ask('/sources?n=200').then(function (r) { var rows = r.rows.filter(function (x) { return x.kind !== 'parcel' && x.kind !== 'crm'; });
      el.innerHTML = table(H, rows.map(function (x) { return tr(['<b>' + link(x.url, x.name) + '</b><div class="city">' + esc(x.origin) + '</div>' + about(x.about), tag(x.cost, COST), (x.enabled ? tag(x.health, HEALTH) : '<span class="tag off">Switched off</span>') + (x.last_ok ? '<div class="city">worked ' + esc(day(x.last_ok)) + '</div>' : '') + (x.last_error ? '<div class="city">' + esc(x.last_error) + '</div>' : '') + (x.needs === 'contact' && !T.contact ? '<div class="city">Needs a contact email in Settings</div>' : ''), esc({ open: 'Open data', 'public': 'Public, no licence stated', restricted: 'Restricted' }[x.license] || 'Not known') + (x.license_text ? '<div class="city">' + (safe(x.license_text) ? link(x.license_text, 'Terms') : esc(x.license_text.slice(0, 160))) + '</div>' : ''), x.reliability + ' of 100', (can(2) ? '<button class="btn sm" data-ck="' + x.id + '">Check now</button> ' : '') + (can(4) && x.license !== 'restricted' && (x.enabled || x.cost === 'free') ? '<button class="btn sm" data-on="' + x.id + '" data-v="' + (x.enabled ? '' : 1) + '">' + (x.enabled ? 'Switch off' : 'Switch on') + '</button>' : '')], H); }), 'No sources.');
      on('[data-ck]', el, 'click', function () { var end = busy(this, 'Checking...'); ask('/sources/' + this.dataset.ck + '/check', { body: {} }).then(function (x) { toast(x.ok ? 'It works' : 'Problem: ' + x.error, 5000); srcList(el); }).catch(function (e) { fail(e); end(); }); });
      on('[data-on]', el, 'click', function () { ask('/sources/' + this.dataset.on, { body: { enabled: !!this.dataset.v } }).then(function () { srcList(el); }).catch(fail); }); });
  }

  /* ---------- history and quality ---------- */
  P.log = function (el) {
    var F = T.fLog = T.fLog || { t: 'all', at: 0, what: '' }, RES = { applied: ['Written', 'good'], already: ['Was there already', 'off'], conflict: ['Left alone, the CRM changed', 'warn'], failed: ['Not written', 'bad'] };
    var H = F.t === 'crm' ? ['When', 'Lead', 'Field', 'Before', 'After', 'Result', 'By'] : ['When', 'What', 'About', 'Details', 'By'];
    return ask(url(F.t === 'crm' ? '/changes' : '/history', { at: F.at, n: 100, what: F.t === 'crm' ? '' : F.what })).then(function (r) {
      el.innerHTML = '<div class="ct-t ct-f0"><button data-t="all" aria-pressed="' + (F.t === 'all') + '">Everything</button><button data-t="crm" aria-pressed="' + (F.t === 'crm') + '">Changes to the CRM</button></div>' + (F.t === 'all' ? '<form class="sk-f"><label class="w">Only lines with<input name="w" value="' + esc(F.what) + '" placeholder="for example: review, bulk, CRM"></label><button class="btn">Filter</button></form>' : '') +
        table(H, r.rows.map(function (x) { return tr(F.t === 'crm' ? [esc(when(x.at)), esc((lead(x.lead_id) || {}).Address || x.lead_id), FIELD[x.field], esc(x.before), esc(x.after), tag(x.result, RES) + (x.message ? '<div class="city">' + esc(x.message) + '</div>' : ''), esc(x.by)] : [esc(when(x.at)), esc(x.what), esc(x.on), esc(Object.keys(x.detail || {}).filter(function (k) { return x.detail[k] !== ''; }).map(function (k) { return k.replace(/_/g, ' ') + ': ' + (typeof x.detail[k] === 'object' ? JSON.stringify(x.detail[k]) : x.detail[k]); }).join(', ')), esc(x.who)], H); }), 'Nothing yet.') + pager(r.total, F.at, 100);
      on('[data-t]', el, 'click', function () { F.t = this.dataset.t; F.at = 0; draw(); }); on('[data-pg]', el, 'click', function () { F.at = +this.dataset.pg; draw(); }); if ($('form', el)) $('form', el).onsubmit = function (e) { e.preventDefault(); F.what = $('input', this).value.trim(); F.at = 0; draw(); };
    });
  };
  P.qa = function (el) {
    return ask('/qa').then(function (q) {
      var H = ['Test', 'Data', 'Cases', 'Result', 'When'], D = ['What went wrong', 'How bad', 'Cause', 'Fix', 'Tested again', 'State', ''], pct = function (v) { return typeof v === 'number' && v >= 0 && v <= 1 && String(v).indexOf('.') >= 0 ? (v * 100).toFixed(1) + '%' : typeof v === 'object' ? JSON.stringify(v) : String(v); }, a = q.reviewer_agreement, n = a.right + a.wrong, li = q.lines || {}, DS = { open: ['Open', 'bad'], fixed: ['Fixed', 'good'], accepted: ['Known limit', 'off'] };
      el.innerHTML = '<div class="kpis"><div class="kpi"><b class="v">' + (n ? num(a.right) + ' of ' + num(n) + (n >= 20 ? ' (' + Math.round(a.right / n * 100) + '%)' : '') : 'None yet') + '</b><span class="l">of your decisions said the finding was right</span></div><div class="kpi"><b class="v">' + num(li.done) + '</b><span class="l">list lines done, ' + num(li.failed) + ' failed</span></div><div class="kpi"><b class="v">' + num(q.sources.used) + '</b><span class="l">sources used, ' + num(q.sources.failing) + ' failing</span></div><div class="kpi"><b class="v">' + num(q.freshness.older_than_90_days) + '</b><span class="l">of ' + num(q.freshness.properties) + ' homes older than 90 days</span></div></div>' +
        '<div class="card"><h3>Measured against known answers</h3><p class="note">"Made up" tests show that the program does what it should. Only "live records" tests say something about accuracy, and only for the place and data they were run on.</p>' + table(H, q.benchmarks.map(function (b) { return tr(['<b>' + esc(b.name === 'score:phone' ? 'Phone score' : b.name) + '</b>' + (b.note ? '<div class="city">' + esc(b.note) + '</div>' : ''), b.data === 'real' ? 'Live records' : 'Made up', num(b.n), Object.keys(b.result || {}).filter(function (k) { return k !== 'ranges'; }).map(function (k) { return esc(k.replace(/_/g, ' ')) + ': <b>' + esc(typeof b.result[k] === 'number' && b.result[k] > 1000 ? num(b.result[k]) : pct(b.result[k])) + '</b>'; }).concat(((b.result || {}).ranges || []).map(function (r) { return 'score ' + r.lo + ' to ' + r.hi + ': <b>' + Math.round(100 * r.right / r.n) + '% right</b> of ' + num(r.n); })).join('<br>'), esc(day(b.at))], H); }), 'No accuracy test has been run on this computer yet, so no accuracy is claimed.') + '</div>' +
        '<div class="card"><h3>The log</h3><p>' + (q.log.ok ? 'The history has not been changed since it was written (' + num(q.log.lines) + ' lines checked).' : '<b>Line ' + esc(q.log.broken_at) + ' of the history was changed after it was written.</b>') + '</p></div>' +
        '<div class="card"><div class="lhead"><h3>Problems found and fixed</h3>' + (can(3) ? '<button class="btn sm" id="skDf">Add a problem</button>' : '') + '</div>' + table(D, q.defects.map(function (d) { return tr([esc(d.what), esc(d.severity), esc(d.cause), esc(d.fix), esc(d.retest), tag(d.state, DS), can(3) ? '<button class="sk-l" data-d="' + d.id + '">Edit</button>' : ''], D); }), 'None written down.') + '</div>' + (can(3) ? '<div class="card"><h3>People who may be in here twice</h3><p>Compares names and addresses. Nothing is joined by itself.</p><button class="btn" id="skDu">Look for doubles</button><div id="skDr"></div></div>' : '');
      function edit(d) { var o = box(d.id ? 'Problem ' + d.id : 'Add a problem', '<div class="form">' + [['what', 'What went wrong'], ['cause', 'Cause'], ['fix', 'Fix'], ['retest', 'Result of testing again']].map(function (k) { return '<label class="full">' + k[1] + '<textarea name="' + k[0] + '" rows="2">' + esc(d[k[0]] || '') + '</textarea></label>'; }).join('') + '<label>How bad<select name="severity">' + opts(['low', 'medium', 'high'], d.severity || 'medium') + '</select></label><label>State<select name="state">' + opts([['open', 'Open'], ['fixed', 'Fixed'], ['accepted', 'Known limit']], d.state || 'open') + '</select></label><div class="full"><button class="btn pri">Save</button></div></div>');
        $('.pri', o).onclick = function () { var b = d.id ? { id: d.id } : {}; $$('textarea,select', o).forEach(function (x) { b[x.name] = x.value; }); ask('/defects', { body: b }).then(function () { o.shut(); draw(); }).catch(fail); }; }
      if ($('#skDf')) $('#skDf').onclick = function () { edit({}); }; on('[data-d]', el, 'click', function () { edit(q.defects.filter(function (d) { return d.id === +this.dataset.d; }, this)[0]); });
      if ($('#skDu')) $('#skDu').onclick = function () { var end = busy(this, 'Comparing...'), X = ['One', 'The other', 'Score']; ask('/duplicates').then(function (r) { $('#skDr').innerHTML = '<p class="city">' + num(r.people) + ' people compared.</p>' + table(X, r.pairs.map(function (p) { return tr([esc(p.a.name), esc(p.b.name), String(p.score)], X); }), 'No doubles.'); }).catch(fail).then(end); };
    });
  };

  /* ---------- settings ---------- */
  P.set = function (el) {
    return Promise.all([ask('/settings'), ask('/files'), ask('/blocked'), ask('/updates').catch(function () { return null; })]).then(function (a) {
      var s = a[0], f = a[1], b = a[2], ad = can(4), up = a[3], H = ['List', 'Part', 'People', 'With a phone', 'Loaded', ''], B = ['Phone or email', 'Why', 'By', 'Since', ''], W = { asked: 'Asked us not to', dnc: 'On a Do Not Call list', wrong: 'Belongs to somebody else', deleted: 'Asked us to delete it' }; T.contact = s.contact_set;
      el.innerHTML = '<div class="card"><h3>General</h3><div class="form ct-me"><label>Do not research a home again for this many days<input type="number" id="skSk" min="0" max="3650" value="' + s.skip_days + '"></label><label>Delete research after this many days, 0 keeps it<input type="number" id="skKp" min="0" max="3650" value="' + s.keep_days + '"></label><label class="full">What you use the results for, kept with the history<input id="skPu" value="' + esc(s.purpose) + '" placeholder="for example: offers to buy a home"></label></div><div class="sk-b"><button class="btn pri" id="skSv">Save</button>' + (s.keep_days ? '<button class="btn" id="skCl">Delete what is older now</button>' : '') + '</div><p class="city">Do not use these results to decide about credit, insurance, a job or a tenant. That needs a report made for it under the Fair Credit Reporting Act, and this is not one.</p></div>' +
        '<div class="card"><h3>Do Not Call</h3><p>' + (f.dnc.length ? 'Loaded: ' + f.dnc.map(function (d) { return 'area code ' + d.area + ' (' + num(d.count) + ' numbers, ' + day(d.loaded) + ')'; }).join(', ') + '.' : 'No list is loaded, so every number says "not checked".') + ' The government gives the lists of five area codes for free at ' + link('https://telemarketing.donotcall.gov/', 'telemarketing.donotcall.gov') + '. They have to be loaded again every 31 days.</p><label class="btn">Load a Do Not Call file<input type="file" id="skDn" hidden></label></div>' +
        '<div class="card"><div class="lhead"><h3>Do not contact</h3></div><form class="sk-f" id="skBl"><label class="w">Phone or email<input name="v" required></label><label>Why<select name="r">' + opts(Object.keys(W).map(function (k) { return [k, W[k]]; }), 'asked') + '</select></label><button class="btn">Block it</button></form>' + table(B, b.rows.map(function (x) { return tr(['<b>' + esc(x.shown) + '</b>', esc(W[x.reason] || x.reason), esc(x.by), esc(day(x.at)), ad ? '<button class="sk-l" data-un="' + x.id + '">Take off</button>' : ''], B); }), 'Nobody is blocked.') + '</div>' +
        '<div class="card"><h3>Lists loaded into the program</h3>' + (f.loading.running || f.loading.text ? '<p>' + esc(f.loading.text) + (f.loading.error ? ': ' + esc(f.loading.error) : '') + '</p>' : '') + (f.fetching ? '<p>Being fetched in the background: ' + esc(f.fetching) + '</p>' : '') + table(H, f.rows.map(function (x) { return tr(['<b>' + esc(x.name) + '</b>', esc(x.part), num(x.people), num(x.phones), esc(day(x.snapshot)), ad ? '<button class="sk-l" data-fd="' + esc(x.source) + '" data-fp="' + esc(x.part) + '">Delete</button>' : ''], H); }), 'No lists are loaded.') +
        '<div class="grid2 sk-2"><div><h4>North Carolina voter list</h4><p>The state publishes it for free, with the phone numbers voters gave. A county loads by itself the first time you search a home there. You can also load one now.</p><div class="sk-f"><label>County<select id="skNc">' + opts(f.nc_counties, '') + '</select></label><button class="btn" id="skNg">Load it</button></div></div>' +
        '<div><h4>Your own list</h4><p>A list you have the right to use, like the voters or dog licenses a county sent you. CSV, text, Excel or a ZIP file of any length, with a name and a phone or email on each line.</p><form class="form" id="skCf"><label>Name of the list<input name="name" required></label><label>Date of the list<input name="date" type="date"></label><label class="full">Where it is from and why you may use it<input name="rights" required></label><label class="full">File<input name="file" type="file" accept=".csv,.xlsx,.txt,.tsv,.zip" required></label><div class="full"><button class="btn">Load it</button></div></form></div></div></div>' +
        '<div class="card"><h3>This computer</h3><p>Version ' + esc(s.version) + ', port ' + esc(port()) + ', ' + s.workers + ' homes at a time, ' + esc(s.database) + ' database' + (s.folder ? ' in ' + esc(s.folder) : '') + '. You are signed in with your CRM key as ' + esc({ admin: 'owner', reviewer: 'manager', researcher: 'maker', viewer: 'viewer' }[T.me.role] || T.me.role) + '.</p>' + (up ? '<p id="skUt">' + (up.automatic ? 'New versions install themselves when no list is running.' + (up.newer ? ' Version ' + esc(up.newer) + ' is waiting.' : '') : 'This copy does not update itself.') + '</p>' : '') + '<div class="sk-b">' + (up && up.automatic ? '<button class="btn" id="skUp">Check for an update</button>' : '') + '<button class="btn" id="skUn">Disconnect this browser</button></div></div>';
      if (!ad) $$('#skSv,#skCl,#skNg,#skCf button', el).forEach(function (x) { x.disabled = true; });
      function put(body) { return ask('/settings', { how: 'PUT', body: body }); }
      $('#skSv').onclick = function () { put({ skip_days: +$('#skSk').value, keep_days: +$('#skKp').value, purpose: $('#skPu').value }).then(function () { toast('Saved'); draw(); }).catch(fail); };
      if ($('#skCl')) $('#skCl').onclick = function () { if (confirm('Delete all research older than ' + s.keep_days + ' days? Homes that still wait for your decision stay. The CRM is not touched.')) ask('/clean', { body: {} }).then(function (r) { toast(num(r.deleted) + ' homes deleted'); }).catch(fail); };
      $('#skDn').onchange = function () { var d = new FormData(); d.append('file', this.files[0]); ask('/dnc', { body: d }).then(function (r) { toast(num(r.numbers) + ' numbers loaded'); draw(); }).catch(fail); };
      $('#skBl').onsubmit = function (e) { e.preventDefault(); var v = $('[name=v]', this).value.trim(); ask('/blocked', { body: { kind: /@/.test(v) ? 'email' : 'phone', value: v, reason: $('[name=r]', this).value } }).then(function () { draw(); }).catch(fail); };
      on('[data-un]', el, 'click', function () { ask('/blocked/' + this.dataset.un, { how: 'DELETE' }).then(draw).catch(fail); });
      on('[data-fd]', el, 'click', function () { if (confirm('Delete this list from the program?')) ask('/files/' + encodeURIComponent(this.dataset.fd) + '/' + encodeURIComponent(this.dataset.fp), { how: 'DELETE' }).then(draw).catch(fail); });
      $('#skNg').onclick = function () { ask('/files/nc/' + encodeURIComponent($('#skNc').value), { body: {} }).then(function () { toast('Loading. It takes a few minutes.'); wait(); }).catch(fail); };
      function wait() { setTimeout(function () { if (T.tab !== 'set' || !$('#skNc')) return; ask('/files').then(function (r) { if (r.loading.running) { wait(); return; } toast(r.loading.error ? 'Not loaded: ' + r.loading.error : r.loading.text, 5000); draw(); }).catch(wait); }, 3000); }
      $('#skCf').onsubmit = function (e) { e.preventDefault(); var end = busy($('button', this), 'Loading...'); ask('/files/contacts', { body: new FormData(this) }).then(function (r) { if (r.running) { toast('Loading. It takes a few minutes.'); wait(); return; } toast(num(r.loaded) + ' people loaded' + (r.skipped ? ', ' + num(r.skipped) + ' lines had no name or no usable phone or email' : ''), 6000); draw(); }).catch(function (x) { fail(x); end(); }); };
      if ($('#skUp')) $('#skUp').onclick = function () {
        var end = busy(this, 'Checking...');
        ask('/updates', { body: {} }).then(function (r) {
          end(); $('#skUt').textContent = { newest: 'You have the newest version.', waits: 'Version ' + r.newer + ' is there. It installs itself when the list that is running is done.', installs: 'Installing version ' + r.newer + '. The program is back in about two minutes, and nothing is lost.' }[r.said] || 'The check did not work. It is tried again by itself.';
        }).catch(function (x) { end(); fail(x); });
      };
      $('#skUn').onclick = function () { if (!confirm('Disconnect this browser from the skip trace program? Nothing is deleted.')) return; LINK = ''; T.me = null; try { localStorage.removeItem('qs_st'); } catch (e) { } badge(); draw(); };
    });
  };

  /* ================================================================ the page itself */
  function go(tab) { T.tab = tab; try { sessionStorage.setItem('qs_st_tab', tab); } catch (e) { } draw(); scrollTo(0, 0); }
  function setup(e) {
    return '<div class="card sk-s"><h3>' + (LINK ? 'The skip trace program is not running' : 'Connect the skip trace program') + '</h3><p>' + (LINK ? 'Start "QuickSell SkipTrace" from the Start menu on this computer, then try again.' : 'The searching is done by a small program on your computer, so your research stays with you and there is nothing to pay. Install it once. It opens the CRM by itself, connected.') + '</p>' + (e && !e.away && LINK ? '<p>' + esc(e.message) + '</p>' : '') + '<div class="sk-b">' + (LINK ? '<button class="btn pri" id="skTry">Try again</button>' : '<a class="btn pri" href="https://github.com/LeoMartinezQS/qs-crm/releases/download/skiptrace/QuickSellSkipTraceSetup.exe">Download for Windows</a>') + '</div><p class="city">If the browser asks to let this site reach apps or devices on your computer, allow it. The program answers this page only.</p></div>';
  }
  /** The program answered. A page that is already there stays: drawing it again would wipe what somebody just looked up. */
  function meet(m) { T.me = m; badge(); if (!$('#v-skip #skB')) draw(); }
  function draw() {
    var v = $('#v-skip'); if (!v || S.view !== 'skip') return;
    clearTimeout(T.tick);
    if (!T.me) {
      v.innerHTML = '<h2>Skip trace</h2>' + (LINK ? '<p class="city">Connecting...</p>' : setup());
      if (LINK) ask('/me').then(meet).catch(function (e) { v.innerHTML = '<h2>Skip trace</h2>' + setup(e); $('#skTry').onclick = draw; });
      return;
    }
    var name = PAGES.filter(function (p) { return p[0] === T.tab; })[0] || PAGES[0]; T.tab = name[0];
    function item(p) { return '<button data-g="' + p[0] + '"' + (p[0] === T.tab ? ' aria-current="page"' : '') + '>' + p[1] + (p[0] === 'review' && T.n ? ' <span class="cnt">' + num(T.n) + '</span>' : '') + '</button>'; }
    v.innerHTML = '<h2>Skip trace</h2><div class="sk"><nav class="sk-nav" aria-label="Skip trace pages">' + PAGES.slice(0, MAIN).map(item).join('') + '<details class="sk-more"' + (PAGES.indexOf(name) >= MAIN ? ' open' : '') + '><summary>More</summary>' + PAGES.slice(MAIN).map(item).join('') + '</details></nav><select class="sk-pick" aria-label="Skip trace pages">' + opts(PAGES, T.tab) + '</select><div class="sk-p"><h3 class="sk-h">' + name[1] + '</h3><div id="skB"><p class="city">Loading...</p></div></div></div>';
    on('[data-g]', v, 'click', function () { go(this.dataset.g); }); $('.sk-pick', v).onchange = function () { go(this.value); };
    var el = $('#skB'), id = T.run = (T.run || 0) + 1;
    Promise.resolve().then(function () { return P[T.tab](el); }).catch(function (e) { if (id !== T.run || !el.isConnected) return; if (e.away) { T.me = null; v.innerHTML = '<h2>Skip trace</h2>' + setup(e); $('#skTry').onclick = draw; } else el.innerHTML = empty(esc(e.message)); });
  }
  function badge() { if (!LINK || !T.me) { T.n = 0; paint(); return; } ask('/reviews?n=1').then(function (r) { T.n = r.counts.open || 0; paint(); }).catch(function () { }); }
  function paint() { var b = $('#skCnt'), m = $('.sk-nav [data-g=review]'), c = m && $('.cnt', m); if (b) { b.textContent = T.n; b.style.display = T.n ? '' : 'none'; } if (c && !T.n) c.remove(); else if (c) c.textContent = T.n; else if (m && T.n) m.insertAdjacentHTML('beforeend', ' <span class="cnt">' + T.n + '</span>'); }

  /* ---------- on a lead, in the House step ---------- */
  function mount(L) {
    var go1 = $('#skLead'), el = $('#skSec'); if (go1) { go1.onclick = function () { press(L); }; mark(String(L['Lead ID'])); } if (!el) return; if (!LINK) { el.hidden = true; return; } el.hidden = false; var id = String(L['Lead ID']); el.innerHTML = '<h4>Owner research</h4><p class="city">Loading...</p>';
    function mine() { return S.cur && String(S.cur['Lead ID']) === id && $('#skSec'); }
    function put(d) { el = mine(); if (!el) return; el.innerHTML = '<h4>Owner research</h4>' + detail(d, 1); wire(el, d, put); badge(); }
    function none() { el = mine(); if (!el) return; el.innerHTML = '<h4>Owner research</h4><p>Not looked up yet. <b>Find owner\'s phone number</b> at the top of the lead asks the free official records, and what they say about the owner shows up here.</p>'; }
    (T.me ? Promise.resolve() : ask('/me').then(function (m) { T.me = m; })).then(function () { return ask(url('/properties', { q: L.Address, state: L.State, n: 20 })); }).then(function (r) { var p = r.rows.filter(function (x) { return x.lead_id === id; })[0]; return p ? ask('/properties/' + p.id).then(put) : none(); }).catch(function (e) { el = mine(); if (el) el.innerHTML = '<h4>Owner research</h4><p class="city">' + esc(e.message) + '</p>'; });
  }

  /* ---------- "Find owner's phone number", the button on every lead: the answer pops up over the lead, and nothing else moves ---------- */
  var RUN = {}, BTN = 'Find owner\'s phone number';                                 /* lead id -> the search that is going on, so a second press joins it */
  function here(id) { return S.cur && String(S.cur['Lead ID']) === id && (!!window.SIDE || $('#drawer').classList.contains('on')); }
  function norm(p) { var d = String(p || '').replace(/\s*(?:ext|x)\.?\s*\d+\s*$/i, '').replace(/\D/g, ''); if (d.length === 11 && d[0] === '1') d = d.slice(1); return /^[2-9]\d{9}$/.test(d) ? '+1' + d : ''; }
  function mark(id) { var b = $('#skLead'); if (b && here(id)) { b.disabled = !!RUN[id]; b.textContent = RUN[id] ? 'Searching...' : BTN; } }
  function wait_(t) { return '<p role="status" class="sk-wait"><i></i>' + esc(t) + '</p>'; }
  function good(p) { return GOOD.indexOf(p.confidence) >= 0; }
  function cap(t) { t = String(t || ''); return t.charAt(0).toUpperCase() + t.slice(1); }
  function stop(p) { var c = p.compliance || {}; return !!c.blocked || c.dnc === 'on the list'; }
  function onLead(L, n) { return !!L && list(L['Extra Phones']).concat(list(L['Agent Phone'])).map(norm).indexOf(n) >= 0; }
  /* The page can be newer than the program on this computer. Then the program is told to update itself, and the search goes on by itself once it is back. */
  function find(body, say) {
    function go2() { return ask('/api/skiptrace/lookup', { body: body }); }
    return go2().catch(function (e) { if (e.status !== 404 && e.status !== 405) throw e;
      return ask('/updates', { body: {} }).then(function (r) {
        if (r.said !== 'installs') throw new Error('The program on this computer needs its newest version for this. ' + (r.said === 'waits' ? 'It installs itself when the list that is running is done.' : 'It installs itself within the hour.') + ' Press the button again after that.');
        say('The program on this computer is updating itself. The search starts when it is back, in about two minutes.'); return back(Date.now() + 36e4);
      }).then(go2); });
  }
  function back(end) { return new Promise(function (ok, no) { (function next() { setTimeout(function () { ask('/api/skiptrace/marks?n=1').then(ok, function () { if (Date.now() > end) no(new Error('The program did not come back after its update. Start "QuickSell SkipTrace" from the Start menu and press the button again.')); else next(); }); }, 4000); })(); }); }
  /* The numbers the lead has already go along too: a record may confirm one, and a mark on one is kept. */
  function search(L, say) { return line(L).then(function (q) { q.crm.contacts = q.crm.phones.map(norm).filter(function (n) { return n && n !== norm(L['Agent Phone']); }).map(function (n) { return { phone: n, source: 'on the lead' }; }); return find(q, say).then(function (a) { var n = apn(L, a.outcome); return n ? find(Object.assign({}, q, { apn: n }), say).catch(function () { return a; }) : a; }); }); }
  /* An answer from before is shown again when it had a number, or when it is less than an hour old and no list was still on its way. */
  function known(L) {
    return ask(url('/properties', { q: L.Address, state: L.State, n: 20 })).then(function (r) { var p = r.rows.filter(function (x) { return x.lead_id === String(L['Lead ID']); })[0]; return p ? ask('/api/skiptrace/result/' + p.id) : null; })
      .then(function (a) { return a && a.phones.every(function (p) { return p.sources.length; }) && (a.status === 'found' || !(a.later || []).length && Date.now() - new Date(a.researched) < 36e5) ? a : null; }, function (e) { if (e.away) throw e; return null; });
  }
  function press(L, again) {
    var id = String(L['Lead ID']), o = T.pop;
    if (o) o.shut();
    if (!LINK) { pop(L, setup()); return; }
    pop(L, wait_('Looking in the official records for ' + L.Address + '...') + '<p class="city">Most homes take under half a minute. The first home in a state or county can take a minute or two, because its official lists are fetched once. You can close this window and keep working: it opens again when the answer is there.</p>');
    if (!RUN[id]) {
      RUN[id] = (T.me ? Promise.resolve() : ask('/me').then(function (m) { T.me = m; })).then(function () { return again ? null : known(L); }).then(function (a) { return a || search(L, function (t) { if (T.pop && T.pop.lead === id) $('.sk-ob', T.pop).innerHTML = wait_(t); }).then(function (b) { badge(); return b; }); });
      RUN[id].then(function (a) { delete RUN[id]; mark(id); found(L, a); }, function (e) { delete RUN[id]; mark(id); lost(L, e); });
    }
    mark(id);
  }
  function pop(L, html) { var o = box('Owner\'s phone number: ' + L.Address, html), shut = o.shut; o.classList.add('sk-pop'); o.lead = String(L['Lead ID']); T.pop = o; o.shut = function () { if (T.pop === o) T.pop = null; window.removeEventListener('popstate', o.shut); shut(); }; window.addEventListener('popstate', o.shut); o.onclick = function (e) { if (e.target === o) o.shut(); }; $('[data-x]', o).onclick = o.shut; return o; }
  /* The window for this lead, opened again if it was closed. Never over another lead or over something being written. */
  function window_(L) { var id = String(L['Lead ID']), o = T.pop; if (o && o.isConnected && o.lead === id) return o; return here(id) && !$('.sk-ov') && !($('#ofr') && $('#ofr').classList.contains('on')) ? pop(L, '') : null; }
  function lost(L, e) {
    if (e.away) T.me = null;
    var o = window_(L); if (!o) { toast('The search for ' + L.Address + ' did not finish: ' + e.message, 6000); return; }
    $('.sk-ob', o).innerHTML = e.away ? setup(e) : '<p>' + esc(e.message) + '</p><div class="sk-b"><button class="btn pri" id="skTry">Try again</button></div>'; $('#skTry', o).onclick = function () { press(L); };
  }
  function found(L, a) {
    var id = String(L['Lead ID']), n = a.phones.filter(good).length, o = window_(L);
    if (here(id) && $('#skSec')) mount(L);
    if (!o) { toast(L.Address + ': ' + (n ? n + (n === 1 ? ' number' : ' numbers') : 'no verified number') + ' found. Open the lead and press the button to see it.', 6000); return; }
    var redraw = function (b) { if (T.pop === o) found(L, b); };
    tell($('.sk-ob', o), a, L, { again: function () { press(L, 1); }, redraw: redraw, leave: o.shut });
    auto(L, a, function () { redraw(a); }); $('[data-x]', o).focus();
  }

  /* ---------- the answer, in the window on a lead and on the page for any address ---------- */
  function card(p, i, L) {
    var c = p.compliance || {}, k = p.checks || {}, on1 = onLead(L, p.value), no = stop(p), ln = p.line || {}, cell = p.type === 'mobile', wire = /landline|pager|toll free/.test(p.type || '');
    var text = L ? '<button class="btn sm' + (wire ? '' : ' pri') + '" data-tx="' + i + '">Text this number</button>' : '', call = '<a class="btn sm' + (wire && L ? ' pri' : '') + '" href="tel:' + esc(p.value) + '" data-cl="' + i + '">Call</a>';
    return '<div class="sk-c sk-num"><div class="sk-ch"><b>' + esc(p.shown) + '</b><span>' + tag(p.confidence, GRADE) + (cell || wire ? ' <span class="tag off">' + esc(/landline/.test(p.type) ? 'Probably a landline' : cap(p.type)) + '</span>' : '') + (on1 ? ' <span class="tag good">On this lead</span>' : '') + (p.mark && p.mark !== 'correct' ? ' <span class="tag off">' + esc((MARK[p.mark] || p.mark).split(',')[0]) + '</span>' : '') + '</span></div>' +
      '<p>' + (p.belongs_to && !/^it belongs to/i.test(p.why) ? 'In the name of <b>' + esc(p.belongs_to) + '</b>: ' + esc(p.why) : esc(cap(p.why))) + '.</p>' +
      '<p class="city">' + p.sources.slice(0, 3).map(function (x) { return src({ url: x.url, source: x.source, as_of: x.record_date, retrieved: x.retrieved }); }).join('. ') + '.' + (p.test ? ' ' + esc(p.test) : '') + '</p>' + (wire && L && !no ? '<p class="city">A text may not arrive here.</p>' : '') + (c.says ? '<p class="city">' + (no ? '<span class="tag bad">Do not contact</span> ' : '') + esc(c.says) + '</p>' : '') +
      '<div class="sk-b">' + (no ? '' : (wire ? call + text : text + call) + (!L ? '' : on1 ? '<button class="btn sm" data-of="' + i + '">Take off the lead</button>' : '<button class="btn sm" data-kp="' + i + '">Save to the lead</button>')) +
      (can(2) ? '<select class="sk-mk" data-mk="' + i + '" aria-label="What did you find out about ' + esc(p.shown) + '">' + opts(Object.keys(MARK).map(function (m) { return [m, MARK[m]]; }).concat(p.mark ? [['none', 'Take the mark back']] : []), '', 'Mark as...') + '</select>' : '') + (can(3) && !c.blocked ? '<button class="btn sm" data-bk="' + i + '">Do not contact</button>' : '') + '</div>' +
      '<details><summary>Evidence and checks</summary><ul class="sk-fl">' + p.sources.map(function (x) { return '<li>' + esc(cap([x.says, x.name, x.address].filter(Boolean).join(', '))) + (x.match ? '. ' + esc(cap(x.match)) : '') + '. ' + src({ url: x.url, source: x.source, as_of: x.record_date, retrieved: x.retrieved }) + '</li>'; }).join('') + p.against.map(function (x) { return '<li><span class="tag bad">Against</span> ' + esc(x.source) + ' gives it to ' + esc(x.name) + (x.record_date ? ', dated ' + esc(day(x.record_date)) : '') + '</li>'; }).join('') + (ln.says ? '<li>' + esc(ln.says) + (ln.url ? ' ' + src(ln) : '') + '</li>' : '') + '</ul>' +
      '<div class="kv">' + kv('Number format', k.format) + kv('Area', k.area) + kv('Line type', cap(p.type || 'not known')) + kv('Carrier', k.carrier) + kv('Does it ring', k.reachable) + kv('Who answers', k.subscriber) + kv('Owner', p.verification) + kv('Points', String(p.points)) + '</div></details></div>';
  }
  /* A home its owner sells alone: the number on the listing is a listing service's. The two biggest say on their own help pages how a buyer gets to the owner through that number. */
  var ALONE = { homecoin: { is: /8884002513/, u: 'https://support.homecoin.com/hc/en-us/articles/360001115174-How-Buyers-And-Agents-Contact-You', says: 'It writes that a text with DETAILS and the address may bring back the owner\'s contact.', t: function (a) { return 'DETAILS ' + a; } },
    Beycome: { is: /8046565007|7864446706/, u: 'https://www.beycome.com/faq/knowledge-base/what-if-agent-contact-beycome-directly/', says: 'It writes that it connects whoever asks for a home with the owner right away.' } };
  function alone(L) {
    var n = L && L.FSBO === 'Yes' ? list(L['Agent Phone']).map(norm).filter(Boolean)[0] : ''; if (!n) return null;
    var k = Object.keys(ALONE).filter(function (x) { return ALONE[x].is.test(n); })[0], s = ALONE[k] || {}, a = L.Address + ', ' + L.City + ', ' + L.State + ' ' + String(L.ZIP || '').slice(0, 5);
    return { who: k || 'the listing service', say: s.t ? s.t(a) : 'Hi, I am interested in ' + a + '. Could you connect me with the owner?',
      html: '<div class="sk-c"><p><b>The owner sells this home alone.</b> The number on the listing, ' + esc(tel(n)) + ', is ' + (k ? k + '\'s, a listing service. ' + s.says : 'the listing service\'s. Ask it to connect you with the owner.') + (/^(expired|off)/i.test(L['Listing Status'] || '') ? ' This listing has ended, so it may no longer answer for this home.' : '') + (k ? ' <a href="' + s.u + '" target="_blank" rel="noopener">How ' + k + ' does it</a>' : '') +
        '</p><div class="sk-b"><button class="btn sm pri" data-al>Text ' + (k || 'the listing service') + '</button><a class="btn sm" data-cl href="tel:' + esc(n) + '">Call</a></div></div>' };
  }
  var NONE = { 'no source here': 'There is no free owner list for this county yet.', 'not on the map': 'The free map does not know this address, and the owner list here can only be asked by place. Check how the address is written.', 'several parcels': 'Several parcels share this address, so none was picked. Add the unit number.', 'source did not answer': 'The county\'s service did not answer. Try again later.' };
  function tell(el, a, L, c) {
    var w = a.owner, own = L && window.OFFM && OFFM.is(L), late = own ? OFFM.fact(L, 'Look for the family of') : '', rec = own ? OFFM.fact(L, 'Owner on record') : '', id = L ? String(L['Lead ID']) : '';
    var top = a.phones.filter(function (p) { return p.confidence !== 'UNVERIFIED' || p.mark || onLead(L, p.value); }), rest = a.phones.filter(function (p) { return top.indexOf(p) < 0; }), ps = top.concat(rest), H = ['Asked', 'For', 'Records', 'Seconds'];
    var said = a.status === 'found' ? '' : a.status === 'weak' ? '<p class="sk-none"><b>Only weak numbers were found.</b> Make sure who answers before you talk about the home.</p>' : '<p class="sk-none"><b>No verified phone number was found.</b> ' + (w.name ? 'The free records that cover this home print no phone for this owner.' : esc(NONE[a.outcome] || 'The county\'s list has no match for this address, so nobody could be looked up.')) + '</p>';
    if (a.status !== 'found' && (a.later || []).length) said += '<div class="why warn">Not looked at yet: ' + esc(a.later.join(' and ')) + '. This computer fetches such a long list once, in the background, and that takes about ten minutes. Press "Search again" after that.</div>';
    var al = a.status === 'found' ? null : alone(L);
    el.innerHTML = said + (al ? al.html : '') + top.map(function (p, i) { return card(p, i, L); }).join('') +
      (rest.length ? '<details class="sk-d"><summary>' + rest.length + (rest.length === 1 ? ' number' : ' numbers') + ' that could not be tied to the owner</summary>' + rest.map(function (p, i) { return card(p, top.length + i, L); }).join('') + '</details>' : '') +
      (a.ruled_out.length ? '<details class="sk-d"><summary>' + a.ruled_out.length + ' ruled out by you</summary>' + a.ruled_out.map(function (p, i) { return '<p>' + esc(p.shown) + ': ' + esc((MARK[p.mark] || p.mark).split(',')[0].toLowerCase()) + ' <button class="sk-l" data-un="' + i + '">Take it back</button></p>'; }).join('') + '</details>' : '') +
      '<h4>Owner</h4><p>' + (w.name ? '<b>' + esc(w.name) + '</b> <span class="tag off">' + esc(w.kind_words) + '</span>' : esc(NONE[a.outcome] || 'The county\'s list has no match for this address.')) + '</p>' + (w.review ? '<div class="why warn">' + esc(w.review) + '.</div>' : '') +
      '<div class="kv">' + kv('Mailing address', w.mailing) + w.behind.map(function (b) { return kv(b.agent ? 'Registered agent, not always the owner' : 'Behind it, ' + String(b.title || 'named on the register').toLowerCase(), b.name); }).join('') + (rec ? kv('Owner on the list behind this lead', rec) + (OFFM.fact(L, 'Mail') ? kv('Mailing address on that list', OFFM.fact(L, 'Mail')) : '') : '') +
      a.emails.filter(function (m) { return m.confidence !== 'UNVERIFIED'; }).map(function (m) { return kv('Email, ' + GRADE[m.confidence][0].toLowerCase(), m.shown); }).join('') + kv('Parcel number', a.property.parcel) + '</div>' + (late ? '<p>The owner has died. Look for the family of ' + esc(late) + '.</p>' : '') +
      (L ? '<form class="sk-f sk-ty"><label class="w">Have a number already? Type it and it goes on the lead<input inputmode="tel" placeholder="(313) 262-0100" autocomplete="off"></label><button class="btn">Save it</button></form>' : '<p class="city">This home is not a lead, so there is nothing to save the number on. Add it on the <a href="#/calc">Calculator</a> page first.</p>') +
      '<details class="sk-d"><summary>What was asked: ' + a.asked.length + (a.asked.length === 1 ? ' question' : ' questions') + ', cost $' + num(a.cost) + '</summary>' + table(H, a.asked.map(function (q) { return tr([esc(q.source) + (q.error ? '<div class="city">' + esc(q.error) + '</div>' : ''), esc(q['for']), num(q.records), String(q.seconds)], H); }), 'Nothing was asked.') + (a.errors.concat(a.notes).length ? '<ul class="sk-fl">' + a.errors.concat(a.notes).map(function (x) { return '<li>' + esc(x) + '</li>'; }).join('') + '</ul>' : '') + '</details>' +
      '<div class="sk-b">' + (L && here(id) ? '<button class="btn" data-all>See everything found</button>' : '') + (can(2) ? '<button class="btn" data-re>Search again</button>' : '') + '</div><p class="city sk-m">Searched ' + esc(when(a.researched)) + ' in free records. A number is certain only once the owner confirms it. ' + esc(a.rules) + '</p>';
    function note(p, m) { return ask('/api/skiptrace/mark', { body: { property: a.property.id, kind: p.kind, value: p.value, mark: m } }); }
    function saved(p, l) { L['Extra Phones'] = l['Extra Phones']; if (here(id)) drawLead(l); toast(p.shown + ' is saved on the lead'); c.redraw(a); }
    on('[data-tx]', el, 'click', function () { var p = ps[+this.dataset.tx]; c.leave(); openText(L, { to: p.value, name: late ? '' : p.first, keep: function () { return keep(L, a, p.value); } }); });
    on('[data-al]', el, 'click', function () { c.leave(); openText(L, al); });
    on('[data-cl]', el, 'click', function () { if (L && here(id)) { c.leave(); logFrom('Call'); } });
    on('[data-kp]', el, 'click', function () { var end = busy(this, 'Saving...'), p = ps[+this.dataset.kp]; offs(id, p.value, 1); keep(L, a, p.value, 'Saved by hand, ' + GRADE[p.confidence][0].toLowerCase()).then(function (l) { saved(p, l); }).catch(function (e) { fail(e); end(); }); });
    on('[data-of]', el, 'click', function () { var end = busy(this, 'Taking it off...'), p = ps[+this.dataset.of]; offs(id, p.value); drop(L, p.value).then(function () { toast('Taken off the lead'); c.redraw(a); }).catch(function (e) { fail(e); end(); }); });
    on('[data-bk]', el, 'click', function () { var p = ps[+this.dataset.bk], on1 = onLead(L, p.value); c.leave(); blockBox('phone', p.value, function () { (on1 ? drop(L, p.value) : Promise.resolve()).then(function () { L && here(id) ? press(L) : ask('/api/skiptrace/result/' + a.property.id).then(c.redraw); }).catch(fail); }, on1); });
    /* A number that turned out wrong or dead comes off the lead with it. The mark stays with the number, so it is not brought back. */
    on('[data-mk]', el, 'change', function () { var p = ps[+this.dataset.mk], m = this.value, dead = DEAD.indexOf(m) >= 0 && list((L || {})['Extra Phones']).map(norm).indexOf(p.value) >= 0; if (!m) return; this.disabled = true;
      note(p, m).then(function (b) { return dead ? (offs(id, p.value), drop(L, p.value)).then(function () { return b; }) : b; }).then(function (b) { toast(m === 'none' ? 'The mark is taken back' : p.shown + ': ' + MARK[m].split(',')[0].toLowerCase() + (dead ? ', and taken off the lead' : '')); c.redraw(b); }).catch(function (e) { fail(e); c.redraw(a); }); });
    on('[data-un]', el, 'click', function () { var p = a.ruled_out[+this.dataset.un]; note(p, 'none').then(c.redraw).catch(fail); });
    var f = $('form.sk-ty', el); if (f) f.onsubmit = function (e) { e.preventDefault(); var n = norm($('input', f).value), end; if (!n) { toast('That is not a US phone number'); return; } if (onLead(L, n)) { toast('It is on the lead already'); return; } end = busy($('button', f), 'Saving...'); offs(id, n, 1); keep(L, null, n).then(function (l) { saved({ shown: tel(n) }, l); }).catch(function (x) { fail(x); end(); }); };
    on('[data-all]', el, 'click', function () { c.leave(); goSec('skSec'); }); on('[data-re]', el, 'click', c.again);
  }
  /* He presses the button to get the number on the lead, so the best good one goes there by itself. It is only ever added, one he took off stays off, and nothing is added when one of them is there already. */
  function auto(L, a, then) {
    var id = String(L['Lead ID']), ps = a.phones.filter(function (p) { return good(p) && !stop(p); }), p = ps.filter(function (x) { return offs(id).indexOf(x.value) < 0; })[0];
    if (!p || a.busy || !can(2) || ps.some(function (x) { return onLead(L, x.value); })) return; a.busy = 1;
    keep(L, a, p.value, 'Saved by the button on the lead, ' + GRADE[p.confidence][0].toLowerCase()).then(function (l) { L['Extra Phones'] = l['Extra Phones']; if (here(id)) drawLead(l); toast(p.shown + ' is saved on the lead'); then(); }).catch(fail).then(function () { a.busy = 0; });
  }
  /* A number goes on the lead behind the ones that are there. One the program proposed goes through its review, so its source stays with it in the log. */
  function fresh(id) { return callQ('getLead', id).then(function (n) { syncLocal(n); S.lc[id] = Promise.resolve(n); cset('L' + id, n); return n; }); }
  function offs(id, n, back1) { var k = 'qs_sk_off', m = {}; try { m = JSON.parse(localStorage.getItem(k)) || {}; } catch (e) { } var a = m[id] || []; if (n) { a = a.filter(function (y) { return y !== n; }).concat(back1 ? [] : n); m[id] = a; try { localStorage.setItem(k, JSON.stringify(m)); } catch (e) { } } return a; }
  function keep(L, a, n, why1) {
    var id = String(L['Lead ID']);
    return (a ? ask('/properties/' + a.property.id) : Promise.resolve({})).then(function (d) {
      var r = (d.reviews || []).filter(function (x) { return x.field === 'phone' && x['new'] === n && (x.state === 'open' || x.state === 'approved'); })[0];
      if (r && can(3)) return (r.state === 'approved' ? Promise.resolve() : ask('/reviews/decide', { body: { ids: [r.id], action: 'approve', note: why1 || 'Saved from the lead' } })).then(function () { return ask('/sync/preview', { body: { ids: [r.id] } }); }).then(function (p) { return ask('/sync/apply', { body: { ids: [r.id], confirm: p.confirm } }); }).then(function (x) { x = x.results[0] || {}; if (x.result !== 'applied' && x.result !== 'already') throw new Error('The number was not saved on the lead: ' + (x.message || x.result || 'no answer')); badge(); });
      return callQ('getLead', id).then(function (l) { var was = list(l['Extra Phones']); if (was.concat(list(l['Agent Phone'])).map(norm).indexOf(n) < 0) return callQ('updateLead', id, { 'Extra Phones': was.concat(tel(n)).join(', ') }); });
    }).then(function () { return fresh(id); });
  }
  function drop(L, n) { var id = String(L['Lead ID']); return callQ('getLead', id).then(function (l) { return callQ('updateLead', id, { 'Extra Phones': list(l['Extra Phones']).filter(function (p) { return norm(p) !== n; }).join(', ') }); }).then(function () { return fresh(id); }).then(function (l) { L['Extra Phones'] = l['Extra Phones']; if (here(id)) drawLead(l); }); }

  window.SKIP = { link: function (v) { LINK = v || ''; }, render: draw, mount: mount, press: press, go: function (t) { S.view === 'skip' ? go(t) : (T.tab = t, show('skip')); } };
  if (LINK && !TEAM && !window.SIDE) setTimeout(function () { ask('/me').then(meet).catch(function () { }); }, 1500);
})();
