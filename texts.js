/* Texts to listing agents through Quo (Leo, Dec 23 2026): pick a template, the address fills in, press Send text.
   The backend sends it (apps-script/CRM-backend-texting.gs). No offers or prices by text: those go by email. */
(function (root) {
  /* under60 = the wording used when the home has been listed for less than 60 days, or nobody knows how long. */
  var DEF = [
    { name: 'After a call', text: 'Hi, I just tried to call you about {address}. Is it still available?' },
    { name: 'First text', text: 'Is {address} still available?' },
    { name: 'Condition', text: "I already got pre-approved on this one, but my lender is asking why it's been on the market for {days} days. Is there anything unexpected that's been keeping buyers away? Any major repairs or anything I should be aware of?",
      under60: 'I already got pre-approved on this one. Is there anything unexpected I should know about before I walk the property?' },
    { name: 'Condition, not pre-approved yet', text: "I noticed it's been on the market for {days} days. Is there anything unexpected that's been keeping buyers away? Any major repairs or anything I should be aware of?",
      under60: 'Is there anything unexpected I should know about before I walk the property?' },
    { name: 'Mortgage', text: 'Before I send my offer, is there a mortgage or any liens on it? About how much is left?' },
    { name: 'Rent roll', text: 'Could you send me the rent roll, and what the owner pays every year for taxes, insurance and utilities? Do the tenants pay any of the utilities? Are the leases monthly or yearly?' },
    { name: 'Best email', text: 'What is the best email to send an offer to?' },
    { name: 'Offer sent', text: 'I sent my offer for {address}. Let me know what the seller says.' },
    /* A text with {owner} in it is for the owner of a home, and shows only when the owner is texted. */
    { name: 'Owner, first text', text: "Hi {owner}, is this the owner of {address}? I'm looking to buy a house in the area. Would you consider selling?" }
  ];
  function forOwner(t) { return /\{owner\}/.test(t.text); }
  function pickList(all, own) { var r = all.filter(function (t) { return forOwner(t) === !!own; }); return r.length ? r : DEF.filter(function (t) { return forOwner(t) === !!own; }); }
  /* Days listed was right on the day the listing was last seen, so the days since then are added. */
  function days(L, today) {
    var d = L['Days on Market']; if (d === '' || d == null || isNaN(d)) return null;
    var gap = Math.round((Date.parse(today) - Date.parse(String(L['Last Seen'] || '').slice(0, 10))) / 864e5);
    return +d + (gap > 0 && (L['Listing Status'] || 'Active') === 'Active' ? gap : 0);
  }
  /* Anything the lead does not have stays in {braces}, and a text with braces is never sent. */
  function fill(t, L, today, owner) {
    var d = days(L, today), s = t.under60 && !(d >= 60) ? t.under60 : t.text;
    var v = { address: String(L.Address || '').trim(), city: String(L.City || '').trim(), agent: String(L['Agent Name'] || '').trim().split(/\s+/)[0], days: d === null ? '' : String(d), owner: owner || '' };
    return s.replace(/\{(\w+)\}/g, function (m, k) { return Object.prototype.hasOwnProperty.call(v, k) && v[k] ? v[k] : m; });
  }
  function hasPrice(s) { return /\$\s*\d|\b\d{1,3}(?:,\d{3})+\b|\b\d+(?:\.\d+)?\s?k\b/i.test(s); }
  function phones(L) {
    var out = [], add = function (list, who) {
      String(list || '').split(/[,;\/]| or /).forEach(function (p) {
        var d = p.replace(/\s*(?:ext|x)\.?\s*\d+\s*$/i, '').replace(/\D/g, ''); if (d.length === 11 && d[0] === '1') d = d.slice(1);
        if (/^[2-9]\d{9}$/.test(d) && !out.some(function (x) { return x.to === '+1' + d; })) out.push({ to: '+1' + d, label: '(' + d.slice(0, 3) + ') ' + d.slice(3, 6) + '-' + d.slice(6) + (who ? ', ' + who : '') });
      });
    };
    add(L['Agent Phone'], String(L['Agent Name'] || '').trim() || 'agent'); add(L['Extra Phones'], 'extra number'); return out;
  }
  /* The last call, text or email on a lead: 'out' = you texted, 'in' = they texted back. */
  function lastText(L) {
    var a = (L.activity || []).filter(function (x) { return ['Call', 'Text', 'Email', 'Offer'].indexOf(x.type) >= 0; })[0];
    if (!a || a.type !== 'Text') return null;
    var s = String(a.details || ''), dir = /^Quo text received/.test(s) ? 'in' : /^(Quo text|Text) sent to/.test(s) ? 'out' : '';
    return dir ? { dir: dir, when: String(a.when || '').split(',')[0] } : null;
  }
  /* The standard time for a scheduled text: the next day at 4:00 PM in Egypt. Before 7 AM still counts as the evening before,
     so a text scheduled at 1 AM goes out that same afternoon. wall/toMs = the page's tzWall/wallToMs. */
  var EG = 'Africa/Cairo';
  function standardAt(now, wall, toMs) {
    var w = wall(now - 7 * 36e5, EG), d = new Date(Date.UTC(w.y, w.m - 1, w.d + 1));
    return toMs(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate(), 16, 0, EG);
  }
  var X = { pickList: pickList, standardAt: standardAt, DEF: DEF, days: days, fill: fill, hasPrice: hasPrice, phones: phones, lastText: lastText };
  if (typeof module !== 'undefined' && module.exports) { module.exports = X; return; }
  root.TEXTS = X;

  var ST = { setup: null, pick: 0 };
  function all() { return ST.setup && ST.setup.templates || DEF; }
  function setup() { return callQ('textSetup').then(function (r) { ST.setup = r; return r; }); }
  function why(e) { var m = String(e && e.message || e); return /unknown (action|function)/i.test(m) ? 'Texting is not switched on in the CRM backend yet.' : m; }
  function line() { var ls = ST.setup ? ST.setup.lines : [], s = ''; try { s = localStorage.getItem('qs_text_line') || ''; } catch (e) {} return ls.filter(function (l) { return l.id === s; })[0] || ls[0]; }

  /* ---- scheduled texts ---- */
  var Q = { list: [] }, NAMES = { scheduled: 'Scheduled', sending: 'Sending', sent: 'Sent', failed: 'Failed', missed: 'Not sent' };
  X.sched = Q;
  function eg(ms) { return tzFmt(ms, EG, 1) + ' Egypt time'; }
  function leadTz(r) { var l = (S.leads || []).filter(function (x) { return String(x['Lead ID']) === r.lead_id; })[0]; return stateTz(l ? l.State : ''); }
  function open(r) { return r.status === 'scheduled' || r.status === 'failed' || r.status === 'missed'; }
  Q.load = function () { return callQ('scheduledTexts').then(function (r) { Q.list = r || []; osBadge(); if ($('#osPanel').classList.contains('on')) osDraw(); }); };
  Q.waiting = function (L) { return Q.list.filter(function (r) { return r.status === 'scheduled' && r.lead_id === String(L['Lead ID']); }).sort(function (a, b) { return a.send_at - b.send_at; })[0]; };
  function after() { osBadge(); if ($('#osPanel').classList.contains('on')) osDraw(); if (S.cur && $('#nxt')) nextDraw(S.cur); }
  function put(r) { Q.list = Q.list.filter(function (x) { return x.id !== r.id; }).concat(r.status === 'cancelled' ? [] : [r]); after(); }
  Q.row = function (r, inLead) {
    return '<div class="osrow"><div class="bt"><b>' + esc(inLead ? eg(r.send_at) : r.address || 'Lead') + '</b><span class="ost ost-' + esc(r.status) + '">' + esc(NAMES[r.status] || r.status) + '</span></div>' +
      (inLead ? '' : '<div class="city">' + (r.status === 'sent' ? 'Sent ' + esc(eg(r.done_at)) : esc(eg(r.send_at))) + '</div>') + '<div class="city">' + esc(r.text) + '</div>' + (r.error ? '<div class="txer">' + esc(r.error) + '</div>' : '') +
      '<div class="ac">' + (inLead ? '' : '<button class="btn sm" data-tso="' + esc(r.lead_id) + '">Open lead</button>') + (open(r) ? '<button class="btn sm" data-tsm="' + esc(r.id) + '">Change time</button><button class="btn sm" data-tsc="' + esc(r.id) + '">' + (r.status === 'scheduled' ? 'Cancel text' : 'Clear') + '</button>' : '') + '</div></div>';
  };
  Q.html = function () {
    var rk = { failed: 0, missed: 0, sending: 1, scheduled: 2, sent: 3 };
    return Q.list.slice().sort(function (a, b) { return rk[a.status] - rk[b.status] || (a.status === 'sent' ? b.send_at - a.send_at : a.send_at - b.send_at); }).slice(0, 40).map(function (r) { return Q.row(r); }).join('');
  };
  Q.wire = function (box, redraw) {
    $$('[data-tso]', box).forEach(function (b) { b.onclick = function () { $('#osPanel').classList.remove('on'); openLead(b.dataset.tso); }; });
    $$('[data-tsc]', box).forEach(function (b) { b.onclick = function (e) { e.stopPropagation(); b.disabled = true;
      callQ('cancelText', b.dataset.tsc).then(function (r) { put(r); toast('It will not be sent'); redraw(); }).catch(function (x) { b.disabled = false; toast('Not changed: ' + why(x)); Q.load().then(redraw, function () {}); }); }; });
    $$('[data-tsm]', box).forEach(function (b) { b.onclick = function (e) { e.stopPropagation();
      var r = Q.list.filter(function (x) { return x.id === b.dataset.tsm; })[0], row = b.closest('.osrow'), had = $('.osch', row); if (had) { had.remove(); return; }
      var d = document.createElement('div'); d.className = 'osch txs'; row.appendChild(d); d.onclick = function (ev) { ev.stopPropagation(); };
      when(d, r.send_at > Date.now() ? r.send_at : standardAt(Date.now(), tzWall, wallToMs), leadTz(r), 'Save time', function (ms, go) {
        go.disabled = true; callQ('moveText', r.id, ms).then(function (n) { put(n); toast('Moved to ' + eg(n.send_at)); redraw(); }).catch(function (x) { go.disabled = false; toast('Not changed: ' + why(x)); });
      }); }; });
  };
  /* Day and time in Egypt time, with the agent's own time under it. done(ms, button) */
  function when(box, ms, tz, label, done) {
    var w = tzWall(ms, EG);
    box.innerHTML = '<div class="row"><b>Send on</b><input type="date" aria-label="Day" value="' + w.y + '-' + pad2(w.m) + '-' + pad2(w.d) + '"><input type="time" aria-label="Time" step="300" value="' + pad2(w.h) + ':' + pad2(w.mi) + '"><span>Egypt time</span><button class="btn sm pri">' + label + '</button></div><div class="when"></div>';
    var D = $('input[type=date]', box), T = $('input[type=time]', box), go = $('.btn', box), at = 0;
    function upd() {
      var d = D.value.split('-'), t = T.value.split(':'), el = $('.when', box); at = d.length < 3 || t.length < 2 ? 0 : wallToMs(+d[0], +d[1], +d[2], +t[0], +t[1], EG);
      var bad = !at || at < Date.now() + 60000, a = at && tzWall(at, tz); go.disabled = bad; el.className = 'when' + (bad ? ' bad' : '');
      el.textContent = !at ? 'Pick a day and time.' : bad ? 'That time has already passed.' : 'It will be ' + tzFmt(at, tz, 1) + ' for the agent' + (a.h < 8 || a.h >= 20 ? ', outside 8 AM to 8 PM.' : '.');
    }
    D.oninput = T.oninput = upd; upd(); go.onclick = function () { upd(); if (!go.disabled) done(at, go); };
    box.recheck = upd;
  }
  /* In the Zillow panel (panel.js) the scheduled texts are read when the window opens. */
  if (!root.SIDE) { setTimeout(function () { Q.load().then(after).catch(function () {}); }, 6000); setInterval(function () { Q.load().catch(function () {}); }, 600000); }

  /* o = {to, name, keep} texts the owner instead of the agent: the number that was picked, a first name when one is sure, and keep() saves the number on the lead.
     o = {say, who} writes a ready text to the number on the listing.
     o = {pick, name, keep} texts the agent on the number that was picked, which goes on the lead when it is not there yet. */
  root.openText = function (L, o) {
    var say = o && o.say, whom = o && o.who, pick = o && o.pick, keep = o && o.keep, called = pick && o.name; if (say || pick) o = null;
    var ov = $('#ofr'); if (!ov) { ov = document.createElement('div'); ov.id = 'ofr'; document.body.appendChild(ov); }
    var own = !!o, who = own ? 'owner' : whom || 'agent', name = o && o.name || '', list = function () { return pickList(all(), own); }, put1 = function (t) { return fill(t, L, S.today, name); };
    var to = own ? phones({ 'Extra Phones': [o.to, offM(L) ? L['Extra Phones'] : ''].join(',') }).map(function (p) { return { to: p.to, label: p.label.split(',')[0] }; }) : phones(whom ? Object.assign({}, L, { 'Agent Name': whom }) : L), sending = false, one = pick && phones({ 'Extra Phones': pick })[0], live = function () { return ov.classList.contains('on') && $('#txBox'); };
    if (one) to = [called ? { to: one.to, label: one.label.split(',')[0] + ', ' + called } : to.filter(function (p) { return p.to === one.to; })[0] || { to: one.to, label: one.label.split(',')[0] }].concat(to.filter(function (p) { return p.to !== one.to; }));
    var close = function () { if (sending) return; ov.classList.remove('on'); ov.innerHTML = ''; };
    ST.pick = say ? -1 : 0; ov.classList.add('on');
    function onLead(n) { return phones(L).some(function (p) { return p.to === n; }); }
    /* The backend texts only numbers that are saved on the lead. */
    function ready(n) { return onLead(n) || !own && !one ? Promise.resolve() : keep(n).then(function (l) { L = Object.assign({}, L, { 'Agent Phone': l['Agent Phone'], 'Extra Phones': l['Extra Phones'] }); }); }
    function shell(title, body, foot) {
      ov.innerHTML = '<div class="obox tx" id="txBox" role="dialog" aria-label="' + title + '"><div class="oh"><b>' + title + '</b><span class="city">' + esc(L.Address) + ', ' + esc(L.City) + '</span><button class="btn sm" id="txX">Close</button></div><div class="ob">' + body + '</div><div class="of">' + foot + '</div></div>';
      $('#txX').onclick = close;
      $('#txBox').onkeydown = function (e) { if (e.key === 'Escape') { e.stopPropagation(); close(); } };
    }
    function compose(text) {
      var now = tzWall(Date.now(), stateTz(L.State)), late = now.h < 8 || now.h >= 20;
      var clock = new Date().toLocaleTimeString('en-US', { timeZone: stateTz(L.State), hour: 'numeric', minute: '2-digit' });
      var past = (L.activity || []).filter(function (a) { return a.type === 'Text'; }).slice(0, 3);
      shell('Text ' + who,
        '<div class="ofld"><label>To<select id="txTo">' + to.map(function (p) { return '<option value="' + p.to + '">' + esc(p.label) + '</option>'; }).join('') + '</select></label><label id="txFromL">From<select id="txFrom"><option>Loading...</option></select></label></div>' +
        '<div class="txg"><div class="txl" role="listbox" aria-label="Templates"></div><div><label class="txm">Message<textarea id="txMsg" rows="6" maxlength="1600"></textarea></label><p class="txw" id="txNote"></p>' +
        '<p class="city' + (late ? ' txlate' : '') + '">It is ' + esc(clock) + (whom ? ' where the home is' : ' for the ' + who) + (late ? ', outside 8 AM to 8 PM.' : '.') + '</p>' +
        (own || one ? '<p class="city" id="txKeep"></p>' : '') + '<div id="txQ"></div>' + (past.length ? '<div class="txp"><b>Last texts on this lead</b>' + past.map(function (a) { return '<p><span>' + esc(a.when) + '</span> ' + esc(a.details) + '</p>'; }).join('') + '</div>' : '') + '</div></div>',
        '<button class="btn" id="txEd">Edit templates</button><span class="city" id="txErr"></span><button class="btn" id="txSch" disabled>Schedule</button><button class="btn pri" id="txGo" disabled>Send text</button>');
      var sb = document.createElement('div'); sb.className = 'osch txs'; sb.style.display = 'none'; $('#txBox .of').before(sb);
      var msg = $('#txMsg');
      function draw() {
        var t = list(); if (ST.pick >= t.length) ST.pick = 0;
        $('.txl').innerHTML = t.map(function (x, i) { return '<button role="option" aria-selected="' + (i === ST.pick) + '" data-t="' + i + '"><b>' + esc(x.name) + '</b><span>' + esc(put1(x)) + '</span></button>'; }).join('');
        $$('.txl button').forEach(function (b) { b.onclick = function () { ST.pick = +b.dataset.t; msg.value = put1(list()[ST.pick]); draw(); }; });
        check();
      }
      function check() {
        var v = msg.value.trim(), gap = v.match(/\{\w+\}/), ln = line();
        $('#txNote').textContent = gap ? 'Fill in ' + gap[0] + ' before you send it.' : hasPrice(v) ? 'This text has a price in it. You send offers by email only.' : '';
        $('#txGo').disabled = $('#txSch').disabled = sending || !v || !!gap || !to.length || !ln;
        if (sb.recheck) { sb.recheck(); if ($('#txGo').disabled) $('.btn', sb).disabled = true; }
      }
      function lines() {
        var ls = ST.setup ? ST.setup.lines : [], cur = line(); $('#txFromL').style.display = ls.length ? '' : 'none';
        $('#txFrom').innerHTML = ls.map(function (l) { return '<option value="' + esc(l.id) + '"' + (cur && l.id === cur.id ? ' selected' : '') + '>' + esc((l.name ? l.name + ' ' : '') + l.number) + '</option>'; }).join('');
        if (ST.setup && !ls.length) $('#txErr').textContent = 'Quo has no phone number on this key.';
      }
      $('#txFrom').onchange = function () { try { localStorage.setItem('qs_text_line', this.value); } catch (e) {} };
      if (own || one) { $('#txTo').onchange = function () { $('#txKeep').textContent = onLead(this.value) ? '' : 'Sending or scheduling this text also saves the number on the lead.'; }; $('#txTo').onchange(); }
      msg.oninput = check; msg.value = text == null ? put1(list()[ST.pick] || list()[0]) : text; var start = msg.value;
      if (!to.length) $('#txErr').textContent = 'No US phone number on this lead. Add one under Contacts.';
      function queue() {
        if (!msg.isConnected) return; var mine = Q.list.filter(function (r) { return r.lead_id === String(L['Lead ID']) && r.status !== 'sent'; }), el = $('#txQ');
        el.innerHTML = mine.length ? '<div class="txp"><b>Scheduled for this lead</b>' + mine.map(function (r) { return Q.row(r, 1); }).join('') + '</div>' : ''; Q.wire(el, queue);
      }
      queue(); Q.load().then(queue).catch(function () {});
      lines(); draw();
      setup().then(function () { if (msg.isConnected) { if (msg.value === start && text == null) msg.value = put1(list()[ST.pick] || list()[0]); lines(); draw(); } })
        .catch(function (e) { if (msg.isConnected) { $('#txErr').textContent = why(e); if (!ST.setup) $('#txFromL').style.display = 'none'; } });
      $('#txEd').onclick = function () { edit(msg.value); };
      $('#txSch').onclick = function () {
        if (sb.style.display !== 'none') { sb.style.display = 'none'; return; }
        sb.style.display = ''; when(sb, standardAt(Date.now(), tzWall, wallToMs), stateTz(L.State), 'Schedule text', function (ms, go) {
          if (sending) return; sending = true; check(); go.textContent = 'Scheduling...'; $('#txErr').textContent = '';
          var num = $('#txTo').value, ln = line(), v = msg.value.trim(), was = onLead(num), id = String(L['Lead ID']);
          ready(num).then(function () { return callQ('scheduleText', L['Lead ID'], { to: num, from: ln.id, text: v, at: ms, address: L.Address + ', ' + L.City + ', ' + L.State }); }).then(function (r) {
            sending = false; close(); if (!was && S.lc[id] && S.cur && String(S.cur['Lead ID']) === id) S.lc[id].then(drawLead); put(r); snd('ok'); toast('Text scheduled for ' + eg(r.send_at));
          }).catch(function (e) { sending = false; go.textContent = 'Schedule text'; check(); $('#txErr').textContent = /unknown (action|function)/i.test(String(e && e.message)) ? 'Scheduling is not switched on in the CRM backend yet.' : why(e); Q.load().then(queue).catch(function () {}); });
        });
        sb.scrollIntoView({ block: 'nearest' });
      };
      $('#txGo').onclick = function () {
        var b = this, v = msg.value.trim(), num = $('#txTo').value, ln = line(); if (sending || b.disabled) return;
        sending = true; check(); b.textContent = 'Sending...'; $('#txErr').textContent = '';
        ready(num).then(function () { return callQ('sendText', L['Lead ID'], { to: num, from: ln.id, text: v }); }).then(function (r) {
          sending = false; close(); var n = r.lead, id = String(L['Lead ID']);
          if (n) { syncLocal(n); S.lc[id] = Promise.resolve(n); cset('L' + id, n); if (S.cur && String(S.cur['Lead ID']) === id) { S.step = { id: id, k: 'follow' }; drawLead(n); } } else delete S.lc[id];
          snd('ok'); toast(r.logged ? 'Text sent' : 'Text sent, but it did not save to the timeline', r.logged ? 0 : 6000);
        }).catch(function (e) {
          sending = false; var net = /fetch|network|load failed|server error/i.test(String(e && e.message));
          b.textContent = 'Send text'; $('#txErr').textContent = net ? 'The connection dropped. Check the chat in Quo before you send it again.' : why(e); check();
        });
      };
      setTimeout(function () { if (msg.isConnected) msg.focus(); }, 50);
    }
    function edit(back) {
      var rows = (own && !all().some(forOwner) ? all().concat(DEF.filter(forOwner)) : all()).map(function (t) { return { name: t.name, text: t.text, under60: t.under60 || '' }; });
      function read() { $$('.txe').forEach(function (r, i) { rows[i].name = $('input', r).value; rows[i].text = $('.t1', r).value; var u = $('.t2', r); if (u) rows[i].under60 = u.value; }); }
      function draw() {
        shell('Edit templates', '<p class="city">{address}, {city}, {agent} and {days} fill in from the lead. A text with {owner} in it shows only when you text an owner, with the owner\'s first name.</p>' + rows.map(function (t, i) {
          return '<div class="txe"><input aria-label="Template name" placeholder="Name" value="' + esc(t.name) + '"><button class="btn sm" data-rm="' + i + '">Remove</button><textarea class="t1" rows="4" aria-label="Text" placeholder="Text">' + esc(t.text) + '</textarea>' +
            (t.under60 ? '<label>When listed under 60 days<textarea class="t2" rows="3">' + esc(t.under60) + '</textarea></label>' : '') + '</div>'; }).join('') + '<button class="btn sm" id="txAdd">Add a template</button>',
          '<button class="btn" id="txDef">Use the original texts</button><span class="city" id="txErr"></span><button class="btn" id="txBack">Cancel</button><button class="btn pri" id="txSave">Save templates</button>');
        $$('[data-rm]').forEach(function (b) { b.onclick = function () { read(); rows.splice(+b.dataset.rm, 1); draw(); }; });
        $('#txAdd').onclick = function () { read(); rows.push({ name: '', text: '', under60: '' }); draw(); var e = $$('.txe input'); e[e.length - 1].focus(); };
        $('#txBack').onclick = function () { compose(back); };
        var save = function (v) { return function () { if (v !== null) { read(); v = rows; } $('#txSave').disabled = $('#txDef').disabled = true;
          callQ('saveTextTemplates', v).then(function (r) { if (ST.setup) ST.setup.templates = r; ST.pick = 0; toast(r ? 'Templates saved' : 'Original texts are back'); if (live()) compose(); })
            .catch(function (e) { if ($('#txErr')) { $('#txErr').textContent = why(e); $('#txSave').disabled = $('#txDef').disabled = false; } }); }; };
        $('#txSave').onclick = save(rows); $('#txDef').onclick = save(null);
      }
      draw();
    }
    compose(say);
  };
})(typeof window !== 'undefined' ? window : this);
