/* Preapproval letters from DoubleClose.com in the Send offer window (Leo, Dec 28 2026). The same window opens in the Zillow tool.
   Leo asks for the letter himself, on DoubleClose's own free form: their form is checked to keep out automatic requests, so nothing here sends it.
   With the browser extension (crm.js and dclose.js there) their page is open inside this window, filled in, and only their own button of it shows:
   he presses that once and stays where he is ("I don't want to go to the website", Leo, Dec 28). Without it, the values are here to copy.
   DoubleClose dates every letter the day it is asked for, in US Central time. So: an offer that goes out today gets today's letter as a file, and an offer
   for a later day is scheduled with the letter, and waits on that day until the letter is there (apps-script/OfferScheduler.gs).
   The backend finds the letter in the mailbox and checks its date, company, amount and address (apps-script/CRM-backend-letter.gs). */
(function (root) {
  'use strict';
  var FORM = 'https://www.doubleclose.com/proof-of-funds-request/', TZ = 'America/Chicago', NO = /^(AK|HI|NY)$/;
  var ST = { AL: 'Alabama', AZ: 'Arizona', AR: 'Arkansas', CA: 'California', CO: 'Colorado', CT: 'Connecticut', DE: 'Delaware', DC: 'District of Columbia', FL: 'Florida', GA: 'Georgia', ID: 'Idaho', IL: 'Illinois', IN: 'Indiana', IA: 'Iowa', KS: 'Kansas', KY: 'Kentucky', LA: 'Louisiana', ME: 'Maine', MD: 'Maryland', MA: 'Massachusetts', MI: 'Michigan', MN: 'Minnesota', MS: 'Mississippi', MO: 'Missouri', MT: 'Montana', NE: 'Nebraska', NV: 'Nevada', NH: 'New Hampshire', NJ: 'New Jersey', NM: 'New Mexico', NC: 'North Carolina', ND: 'North Dakota', OH: 'Ohio', OK: 'Oklahoma', OR: 'Oregon', PA: 'Pennsylvania', RI: 'Rhode Island', SC: 'South Carolina', SD: 'South Dakota', TN: 'Tennessee', TX: 'Texas', UT: 'Utah', VT: 'Vermont', VA: 'Virginia', WA: 'Washington', WV: 'West Virginia', WI: 'Wisconsin', WY: 'Wyoming' };
  function p2(n) { return (n < 10 ? '0' : '') + n; }
  /** The day it is for DoubleClose at that moment, yyyy-MM-dd. */
  function day(ms) { var o = {}; new Intl.DateTimeFormat('en-US', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date(ms)).forEach(function (p) { o[p.type] = p.value; }); return o.year + '-' + o.month + '-' + o.day; }
  function say(d) { var x = d.split('-'); return new Date(Date.UTC(+x[0], x[1] - 1, +x[2])).toLocaleDateString('en-US', { timeZone: 'UTC', weekday: 'short', month: 'short', day: 'numeric' }); }
  function spec(L, amount) {
    var t = function (v) { return String(v == null ? '' : v).replace(/\s+/g, ' ').trim().replace(/[ ,]+$/, ''); }, z = t(L.ZIP).replace(/-.*/, '');
    return { address: t(L.Address), city: t(L.City), state: t(L.State).toUpperCase(), zip: z ? ('00000' + z).slice(-5) : '', amount: Math.round(Number(String(amount == null ? '' : amount).replace(/[$,\s]/g, ''))) || 0 };
  }
  /** '' or why there can be no letter. */
  function bad(c) {
    if (NO.test(c.state)) return 'DoubleClose does not fund homes in Alaska, Hawaii or New York, so it gives no letter for this one.';
    if (!/\d/.test(c.address) || !c.city || !ST[c.state] || !/^\d{5}$/.test(c.zip)) return 'The letter needs the full address: street, city, state and ZIP. Something is missing on this lead.';
    if (!(c.amount >= 1000 && c.amount <= 20000000)) return 'Type the amount for the letter.';
    return '';
  }
  /** What is typed on the form. The commas print on the letter, so the address reads like on Zillow. */
  function fields(c, me, d) { return { date: d, first: me.first, last: me.last, phone: me.phone, email: me.email, street: c.address + ',', city: c.city + ',', state: ST[c.state], zip: c.zip, price: String(c.amount), llc: me.llc }; }
  /** Why the offer may not go out at ms (0 = now), or ''. files = attached, plan = a letter still to come. */
  function stop(files, plan, ms) {
    var f = (files || []).filter(function (x) { return x.letter; })[0], d = day(ms || Date.now());
    if (f && f.letter.date !== d) return 'The attached letter is dated ' + say(f.letter.date) + ', but the offer goes out ' + say(d) + '. Remove it and add a new one.';
    if (!f && plan && !ms) return 'The letter is not attached yet. Get the letter, or remove it.';
    return '';
  }
  if (typeof module !== 'undefined') { module.exports = { day: day, spec: spec, bad: bad, fields: fields, stop: stop, say: say, ST: ST }; return; }

  var ME = null, poll = 0, hasExt = false, inside = false, FR = null, SENT = null; /* FR: their form in this window. SENT: asked for, and the email is on its way */
  document.addEventListener('qs-letter-ok', function (e) { hasExt = true; if (e.detail === 'inside') inside = true; });
  var me = function () { return ME || (ME = callQ('letterMe').catch(function (e) { ME = null; throw /unknown function|not a function/i.test(String(e && e.message)) ? new Error('The CRM backend has not been updated for letters yet.') : e; })); };
  /** Hands the form's values to the browser extension. */
  function hand(f) { document.dispatchEvent(new CustomEvent('qs-letter', { detail: JSON.stringify(f) })); }
  function byHand(f) {
    return '<details class="lt-man"' + (hasExt ? '' : ' open') + '><summary>' + (hasExt ? 'Form not filled in? Copy it from here' : 'Copy these onto the form') + '</summary>' +
      [['Date', f.date.slice(5, 7) + '/' + f.date.slice(8) + '/' + f.date.slice(0, 4)], ['First name', f.first], ['Last name', f.last], ['Phone', f.phone], ['Email', f.email], ['Street', f.street], ['City', f.city], ['State', f.state], ['ZIP', f.zip], ['Price', f.price], ['LLC', f.llc]].map(function (r) { return '<div><span>' + r[0] + '</span><b>' + esc(r[1]) + '</b><button class="btn sm" data-ltc="' + esc(r[1]) + '">Copy</button></div>'; }).join('') + '</details>';
  }
  function wireCopy(el) { $$('[data-ltc]', el).forEach(function (b) { b.onclick = function () { navigator.clipboard.writeText(b.dataset.ltc).then(function () { b.textContent = 'Copied'; setTimeout(function () { b.textContent = 'Copy'; }, 1200); }).catch(function () { toast('Could not copy'); }); }; }); }
  /** The link that opens the form, then waits up to 6 minutes for the letter. el gets the words; done(letter) when it is right. */
  function ask(el, c, done) {
    var d = day(Date.now()), my = ++poll;
    if (!$('.lt-fr', el)) el.innerHTML = '<span class="city">One moment...</span>';
    me().then(function (m) {
      if (my !== poll || !el.isConnected) return;
      var f = fields(c, m, d);
      hand({ ping: 1 });   // the extension answers at once when it is there
      if (SENT && SENT.k === JSON.stringify([c, d]) && Date.now() - SENT.at < 360000) { el.innerHTML = '<span class="city" id="ltSay"></span>'; hunt(el, c, d, done, SENT.at); return; }
      if (inside) { here(el, c, d, f, done); return; }
      el.innerHTML = '<div class="row"><a class="btn pri" id="ltGo" href="' + FORM + '" target="_blank" rel="noopener">Get the letter</a><span class="city" id="ltSay">Opens DoubleClose\'s form' + (hasExt ? ', filled in' : '') + '. Check it and press <b>Get My Letter</b> there, once.</span></div>' + byHand(f);
      wireCopy(el);
      $('#ltGo', el).onclick = function () {
        hand(f); hunt(el, c, d, done, Date.now(), 'Press <b>Get My Letter</b> on their page. Waiting for their email...');
      };
    }).catch(function (e) { if (el.isConnected) el.innerHTML = '<span class="lt-bad">' + esc(e.message || e) + '</span>'; });
  }
  /** Looks in the mailbox until the letter is there, 6 minutes at most. */
  function hunt(el, c, d, done, t0, words) {
    var my = ++poll, say2 = $('#ltSay', el); say2.innerHTML = words || '<span class="lt-wait"></span>Asked for. Their email takes about a minute, then the letter attaches itself.';
    var look = function () {
      if (my !== poll || !el.isConnected) return;
      callQ('letterFind', Object.assign({ date: d }, c)).then(function (r) {
        if (my !== poll || !el.isConnected) return;
        if (r && r.ready) { poll++; SENT = null; done(r); return; }
        if (r && r.near) say2.textContent = 'A letter came, but ' + r.near + '. Check the form and ask again.';
        again();
      }).catch(function (e) { if (my !== poll || !el.isConnected) return; say2.textContent = 'Could not look for the letter: ' + (e.message || e); again(); });
    }, again = function () { if (Date.now() - t0 < 360000) setTimeout(look, 7000); else { SENT = null; say2.textContent = 'No letter after 6 minutes. Close this box, open it again and press once more.'; } };
    setTimeout(look, Math.max(500, 9000 - (Date.now() - t0)));
  }
  /* Their form, inside this window. It says how it is doing through the extension (dclose.js): ready, pressed, sent or bad. */
  function here(el, c, d, f, done) {
    var fr = $('.lt-fr', el), id = Math.random().toString(36).slice(2, 12);
    if (fr && FR && FR.fr === fr) { FR.c = c; FR.d = d; FR.f = f; FR.done = done; hand(Object.assign({ to: FR.id }, f)); return; }
    el.innerHTML = '<div class="lt-in1"><div class="lt-box wait"><iframe class="lt-fr" title="DoubleClose, Get My Letter" src="' + FORM + '#qs=' + id + '"></iframe><span class="lt-cov"><span class="lt-wait"></span>Filling in the form...</span></div><span class="city" id="ltSay">Press it once. The letter comes by email and attaches itself.</span></div>';
    fr = $('.lt-fr', el); FR = { fr: fr, id: id, el: el, c: c, d: d, f: f, done: done }; hand(Object.assign({ to: id }, f));
    var me1 = FR; setTimeout(function () { if (FR === me1 && !me1.up && fr.isConnected) by2(me1, 'Their page is slow or down. You can wait, or <a href="' + FORM + '" target="_blank" rel="noopener">open it yourself</a>.'); }, 30000);
  }
  function by2(x, h) { var s = $('#ltSay', x.el); if (s) s.innerHTML = h; }
  addEventListener('message', function (e) {
    var x = FR, m = e.data && e.data.qsLetter; if (!m || !x || e.origin !== 'https://www.doubleclose.com' || !x.fr.isConnected || e.source !== x.fr.contentWindow) return;
    var box = x.fr.parentNode;
    if (m === 'ready' && !SENT) { x.up = true; box.classList.remove('wait'); by2(x, 'Press it once. The letter comes by email and attaches itself.'); }
    if (m === 'start' && !SENT) box.classList.add('wait');
    if (m === 'empty' && !SENT) hand(Object.assign({ to: x.id }, x.f)); /* the window was drawn again, so their page started over */
    if (m === 'pressed') { SENT = { k: JSON.stringify([x.c, x.d]), at: Date.now() }; box.classList.remove('full'); box.classList.add('wait'); $('.lt-cov', box).lastChild.textContent = 'Asking for the letter...'; $$('#ltD,#ltA').forEach(function (i) { i.disabled = true; }); hunt(x.el, x.c, x.d, x.done, SENT.at); }
    if (m === 'sent') box.remove();
    /* Something is missing or they turned it down: their whole form shows, with their own words */
    if (m === 'bad') { poll++; SENT = null; x.up = true; box.classList.remove('wait'); box.classList.add('full'); $$('#ltD,#ltA').forEach(function (i) { i.disabled = false; }); by2(x, 'Their form needs something. Put it right here, then press <b>Get My Letter</b>.'); }
  });

  /* ---- Send offer window ---- */
  function reset() { poll++; SENT = null; OF.letter = null; OF.letOpen = 0; }
  function btn() { return '<button class="btn sm" id="oLetB" title="Add a DoubleClose preapproval letter to this offer">Add preapproval letter</button>'; }
  function has() { return (OF.files || []).filter(function (f) { return f.letter; })[0]; }
  function draw() {
    var el = $('#oLet'), L = OF.lead; if (!el || !L) return;
    var b = $('#oLetB'); if (b) b.onclick = function () { OF.letOpen = !OF.letOpen; draw(); };
    if (!OF.letOpen) { poll++; el.innerHTML = OF.letter ? chip() : ''; wireChip(el); return; }
    var now = day(Date.now()), d = OF.letDay && OF.letDay >= now ? OF.letDay : now, amt = OF.letAmt || Math.round(OF.first || 0) || '';
    el.innerHTML = '<div class="plet"><div class="row"><b>Preapproval letter</b><label>Date <input type="date" id="ltD" min="' + now + '" value="' + d + '"></label><label>Amount <input id="ltA" inputmode="numeric" value="' + (amt ? '$' + Number(amt).toLocaleString('en-US') : '') + '"></label><button class="btn sm" id="ltX">Close</button></div><div id="ltB"></div><div id="ltW"></div></div>';
    $('#ltX').onclick = function () { OF.letOpen = 0; draw(); };
    var body = function () {
      poll++; var box = $('#ltB'), c = spec(L, $('#ltA').value), v = $('#ltD').value, w = bad(c); OF.letDay = v; OF.letAmt = c.amount;
      /* Their form stays loaded behind the words while an amount is being typed. */
      $('#ltW').innerHTML = w ? '<span class="lt-bad">' + esc(w) + '</span>' : ''; box.style.display = w ? 'none' : ''; if (w) return;
      if (!v || v < now) { box.innerHTML = '<span class="lt-bad">Pick today (' + say(now) + ' in the US) or a later day.</span>'; return; }
      if (v === now) { if (has()) { box.innerHTML = '<span class="city">Today\'s letter is attached. Remove it below to get another one.</span>'; return; } ask(box, c, function (r) { add(r, c); }); return; }
      box.innerHTML = '<div class="row"><button class="btn pri" id="ltS">Schedule the offer with its letter</button><span class="city">DoubleClose dates a letter the day it is asked for. So on <b>' + esc(say(v)) + '</b> press <b>Get the letter</b> in the clock list, once. The offer waits for it.</span></div>';
      $('#ltS').onclick = function () { OF.letter = c; OF.files = OF.files.filter(function (f) { return !f.letter; }); OF.letOpen = 0; ofDraw(); plan(L, v); };
    };
    $('#ltD').oninput = body; $('#ltA').oninput = body; body();   // while typing, not when the box is left: that would swallow the press on the button below
  }
  function chip() { return '<div class="ofiles"><span class="fchip"><b>Preapproval letter, ' + cm(OF.letter.amount) + '</b><small>joins on the day the offer goes out</small><button id="ltR" title="Remove the letter">&times;</button></span></div>'; }
  function wireChip(el) { var r = $('#ltR', el); if (r) r.onclick = function () { OF.letter = null; draw(); note(); }; }
  function add(r, c) {
    OF.files = OF.files.filter(function (f) { return !f.letter; }); OF.files.push({ name: r.name, type: r.type, size: r.size, data: r.data, letter: { date: r.date, amount: c.amount, c: c } });
    OF.letter = null; OF.letOpen = 0; ofDraw(); snd('ok'); toast('Letter attached, dated ' + say(r.date));
  }
  /** Opens Schedule send on the letter's day, 9 AM for the agent. */
  function plan(L, d) {
    var box = $('#oSchBox'); if (box.style.display !== 'none') box.style.display = 'none'; osPicker(L);
    var i = $('#osD'), t = $('#osT'); if (!i) { toast('Set up schedule send first (Settings)'); return; }
    i.value = d; t.value = '09:00'; i.oninput(); note(); box.scrollIntoView({ block: 'nearest' });
  }
  /** A line in the schedule picker, and the test box. */
  function note() { var n = $('#osLet'); if (n) n.innerHTML = OF.letter ? '<b>With a preapproval letter for ' + cm(OF.letter.amount) + '.</b> It carries the day the offer goes out. On that day, press Get the letter once. <label class="chk"><input type="checkbox" id="osTest"> Test: send it to me only</label>' : ''; }
  /** Before sending. '' = go. Says once when the email never names the letter's amount. */
  function check(ms) {
    var w = stop(OF.files, OF.letter, ms); if (w) return w;
    var f = has(), a = f ? f.letter.amount : OF.letter && OF.letter.amount, t = ($('#oEd') || {}).textContent || '';
    if (a && t.indexOf(cm(a)) < 0 && OF.letSaid !== a + t.length) { OF.letSaid = a + t.length; return 'The letter says ' + cm(a) + ', but the email does not. Press again to go on anyway.'; }
    return '';
  }
  /** The finished offer, to his own mailbox only. */
  function test(L, b) {
    var o = { subject: $('#oSub').value.trim(), html: offerHtml(), attachments: ofPayload() }; b.disabled = true;
    call('testOffer', L['Lead ID'], o).then(function (r) { toast('Test sent to ' + r.to + ' only', 5000); }).catch(function () {}).then(function () { if (b.isConnected) b.disabled = false; });
  }

  /* ---- scheduled offers ---- */
  function need(r) { return !!(r.letter && r.status === 'scheduled' && day(r.send_at) === day(Date.now()) && !r.gotLetter); }
  function row(r) {
    if (!r.letter || !/^(scheduled|missed|failed)$/.test(r.status)) return '';
    var today = day(r.send_at) === day(Date.now());
    return '<div class="lt-row" data-ltr="' + esc(r.id) + '"><div class="city">With a preapproval letter for ' + cm(r.letter.amount) + '. ' + (today ? 'Today is the day to ask for it.' : r.status === 'scheduled' ? 'Ask for it on ' + esc(say(day(r.send_at))) + '.' : 'Pick a new time, then ask for it on that day.') + '</div>' + (today ? '<button class="btn sm pri" data-ltg="' + esc(r.id) + '">Get the letter</button>' : '') + '<div class="lt-in"></div></div>';
  }
  /* The lists of scheduled offers are drawn again every now and then. A letter being waited for stays as it is. */
  function keep(rootEl) { return $$('.lt-row', rootEl).map(function (x) { return [x.dataset.ltr, $('.lt-in', x)]; }).filter(function (x) { return x[1].firstChild; }); }
  /* Drawing it again now would stop their page while it is sending. */
  function hold(rootEl) { return !!(SENT && $('.lt-box', rootEl)); }
  function put(rootEl, had) { had.forEach(function (h) { var x = $$('.lt-row', rootEl).filter(function (y) { return y.dataset.ltr === h[0]; })[0], b = x && $('[data-ltg]', x); if (b) { x.replaceChild(h[1], $('.lt-in', x)); b.style.display = 'none'; } }); }
  function wire(rootEl) {
    $$('[data-ltg]', rootEl).forEach(function (b) { b.onclick = function (e) {
      e.stopPropagation(); var r = OS.list.filter(function (x) { return x.id === b.dataset.ltg; })[0], inn = $('.lt-in', b.parentNode); if (!r) return;
      b.style.display = 'none'; inn.onclick = function (ev) { ev.stopPropagation(); };
      ask(inn, r.letter, function () { GOT[r.id] = day(Date.now()); inn.innerHTML = '<span class="city"><b>The letter is here and right.</b> It goes with the offer.</span>'; snd('ok'); osBadge(); });
    }; });
  }
  var GOT = {};
  root.LETTER = { reset: reset, btn: btn, draw: draw, note: note, check: check, test: test, has: has, row: row, wire: wire, need: function (r) { return need(r) && GOT[r.id] !== day(Date.now()); }, keep: keep, put: put, hold: hold };
})(typeof window !== 'undefined' ? window : this);
