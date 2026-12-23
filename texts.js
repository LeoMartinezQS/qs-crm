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
    { name: 'Set up a call', text: 'I want to go over the terms before I send my offer. Are you able to talk today or tomorrow?' },
    { name: 'Best email', text: "I would like to submit an offer. What's your email? Also, does the seller have a preferred title company or closing date?" },
    { name: 'Offer sent', text: 'I sent my offer for {address} to your email. Let me know what the seller says.' },
    { name: 'No reply', text: 'Checking back on {address}. Is it still available?' }
  ];
  /* Days listed was right on the day the listing was last seen, so the days since then are added. */
  function days(L, today) {
    var d = L['Days on Market']; if (d === '' || d == null || isNaN(d)) return null;
    var gap = Math.round((Date.parse(today) - Date.parse(String(L['Last Seen'] || '').slice(0, 10))) / 864e5);
    return +d + (gap > 0 && (L['Listing Status'] || 'Active') === 'Active' ? gap : 0);
  }
  /* Anything the lead does not have stays in {braces}, and a text with braces is never sent. */
  function fill(t, L, today) {
    var d = days(L, today), s = t.under60 && !(d >= 60) ? t.under60 : t.text;
    var v = { address: String(L.Address || '').trim(), city: String(L.City || '').trim(), agent: String(L['Agent Name'] || '').trim().split(/\s+/)[0], days: d === null ? '' : String(d) };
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
  var X = { DEF: DEF, days: days, fill: fill, hasPrice: hasPrice, phones: phones, lastText: lastText };
  if (typeof module !== 'undefined' && module.exports) { module.exports = X; return; }
  root.TEXTS = X;

  var ST = { setup: null, pick: 0 };
  function list() { return ST.setup && ST.setup.templates || DEF; }
  function setup() { return callQ('textSetup').then(function (r) { ST.setup = r; return r; }); }
  function why(e) { var m = String(e && e.message || e); return /unknown (action|function)/i.test(m) ? 'Texting is not switched on in the CRM backend yet.' : m; }
  function line() { var ls = ST.setup ? ST.setup.lines : [], s = ''; try { s = localStorage.getItem('qs_text_line') || ''; } catch (e) {} return ls.filter(function (l) { return l.id === s; })[0] || ls[0]; }

  root.openText = function (L) {
    var ov = $('#ofr'); if (!ov) { ov = document.createElement('div'); ov.id = 'ofr'; document.body.appendChild(ov); }
    var to = phones(L), sending = false, live = function () { return ov.classList.contains('on') && $('#txBox'); };
    var close = function () { if (sending) return; ov.classList.remove('on'); ov.innerHTML = ''; };
    ov.classList.add('on');
    function shell(title, body, foot) {
      ov.innerHTML = '<div class="obox tx" id="txBox" role="dialog" aria-label="' + title + '"><div class="oh"><b>' + title + '</b><span class="city">' + esc(L.Address) + ', ' + esc(L.City) + '</span><button class="btn sm" id="txX">Close</button></div><div class="ob">' + body + '</div><div class="of">' + foot + '</div></div>';
      $('#txX').onclick = close;
      $('#txBox').onkeydown = function (e) { if (e.key === 'Escape') { e.stopPropagation(); close(); } };
    }
    function compose(text) {
      var now = tzWall(Date.now(), stateTz(L.State)), late = now.h < 8 || now.h >= 20;
      var clock = new Date().toLocaleTimeString('en-US', { timeZone: stateTz(L.State), hour: 'numeric', minute: '2-digit' });
      var past = (L.activity || []).filter(function (a) { return a.type === 'Text'; }).slice(0, 3);
      shell('Text agent',
        '<div class="ofld"><label>To<select id="txTo">' + to.map(function (p) { return '<option value="' + p.to + '">' + esc(p.label) + '</option>'; }).join('') + '</select></label><label id="txFromL">From<select id="txFrom"><option>Loading...</option></select></label></div>' +
        '<div class="txg"><div class="txl" role="listbox" aria-label="Templates"></div><div><label class="txm">Message<textarea id="txMsg" rows="6" maxlength="1600"></textarea></label><p class="txw" id="txNote"></p>' +
        '<p class="city' + (late ? ' txlate' : '') + '">It is ' + esc(clock) + ' for the agent' + (late ? ', outside 8 AM to 8 PM.' : '.') + '</p>' +
        (past.length ? '<div class="txp"><b>Last texts on this lead</b>' + past.map(function (a) { return '<p><span>' + esc(a.when) + '</span> ' + esc(a.details) + '</p>'; }).join('') + '</div>' : '') + '</div></div>',
        '<button class="btn" id="txEd">Edit templates</button><span class="city" id="txErr"></span><button class="btn pri" id="txGo" disabled>Send text</button>');
      var msg = $('#txMsg');
      function draw() {
        var t = list(); if (ST.pick >= t.length) ST.pick = 0;
        $('.txl').innerHTML = t.map(function (x, i) { return '<button role="option" aria-selected="' + (i === ST.pick) + '" data-t="' + i + '"><b>' + esc(x.name) + '</b><span>' + esc(fill(x, L, S.today)) + '</span></button>'; }).join('');
        $$('.txl button').forEach(function (b) { b.onclick = function () { ST.pick = +b.dataset.t; msg.value = fill(list()[ST.pick], L, S.today); draw(); }; });
        check();
      }
      function check() {
        var v = msg.value.trim(), gap = v.match(/\{\w+\}/), ln = line();
        $('#txNote').textContent = gap ? 'Fill in ' + gap[0] + ' before you send it.' : hasPrice(v) ? 'This text has a price in it. You send offers by email only.' : '';
        $('#txGo').disabled = sending || !v || !!gap || !to.length || !ln;
      }
      function lines() {
        var ls = ST.setup ? ST.setup.lines : [], cur = line(); $('#txFromL').style.display = ls.length ? '' : 'none';
        $('#txFrom').innerHTML = ls.map(function (l) { return '<option value="' + esc(l.id) + '"' + (cur && l.id === cur.id ? ' selected' : '') + '>' + esc((l.name ? l.name + ' ' : '') + l.number) + '</option>'; }).join('');
        if (ST.setup && !ls.length) $('#txErr').textContent = 'Quo has no phone number on this key.';
      }
      $('#txFrom').onchange = function () { try { localStorage.setItem('qs_text_line', this.value); } catch (e) {} };
      msg.oninput = check; msg.value = text == null ? fill(list()[ST.pick] || list()[0], L, S.today) : text; var start = msg.value;
      if (!to.length) $('#txErr').textContent = 'No US phone number on this lead. Add one under Contacts.';
      lines(); draw();
      setup().then(function () { if (msg.isConnected) { if (msg.value === start && text == null) msg.value = fill(list()[ST.pick] || list()[0], L, S.today); lines(); draw(); } })
        .catch(function (e) { if (msg.isConnected) { $('#txErr').textContent = why(e); if (!ST.setup) $('#txFromL').style.display = 'none'; } });
      $('#txEd').onclick = function () { edit(msg.value); };
      $('#txGo').onclick = function () {
        var b = this, v = msg.value.trim(), num = $('#txTo').value, ln = line(); if (sending || b.disabled) return;
        sending = true; b.disabled = true; b.textContent = 'Sending...'; $('#txErr').textContent = '';
        callQ('sendText', L['Lead ID'], { to: num, from: ln.id, text: v }).then(function (r) {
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
      var rows = list().map(function (t) { return { name: t.name, text: t.text, under60: t.under60 || '' }; });
      function read() { $$('.txe').forEach(function (r, i) { rows[i].name = $('input', r).value; rows[i].text = $('.t1', r).value; var u = $('.t2', r); if (u) rows[i].under60 = u.value; }); }
      function draw() {
        shell('Edit templates', '<p class="city">{address}, {city}, {agent} and {days} fill in from the lead.</p>' + rows.map(function (t, i) {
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
    compose();
  };
})(typeof window !== 'undefined' ? window : this);
