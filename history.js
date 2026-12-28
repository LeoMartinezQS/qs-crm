/* The leads he opened (Leo, Dec 28 2026: "a way to see the history of leads I clicked on").
   One line per lead per day, newest first, under the History button. Kept on this device at once and in the CRM's Sheet
   (apps-script/CRM-backend-history.gs), so every device and My leads on Zillow show the same list. What could not be saved
   yet waits in `wait` and is sent the next time. */
(function () {
  var HAVE = 'qs_hist', WAIT = 'qs_hist_wait', MAX = 1500, STEP = 60, rows = read(HAVE), open = '', timer = 0, sendT = 0, busy = false, asked = 0, shown = STEP, q = '';
  if (!Array.isArray(rows)) rows = [];
  function read(k) { try { return JSON.parse(localStorage.getItem(k) || '{}') || {} } catch (e) { return {} } }
  function save(k, v) { try { localStorage.setItem(k, JSON.stringify(v)) } catch (e) {} }
  function idOf(l) { return String(l['Lead ID']) }
  function dayOf(t) { var d = new Date(t), p = function (n) { return (n < 10 ? '0' : '') + n }; return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) }
  /* Two lists as one: a lead once per day, with its latest time. */
  function merge(a, b) {
    var at = {}; a.concat(b).forEach(function (r) { if (!r || !(+r[3] > 0)) return; var k = r[0] + '|' + r[2], h = at[k]; if (!h || +r[3] > +h[3]) at[k] = h && !r[1] ? [r[0], h[1], r[2], r[3], r[4]] : r });
    return Object.keys(at).map(function (k) { return at[k] }).sort(function (x, y) { return y[3] - x[3] }).slice(0, MAX);
  }
  function waiting() { var w = read(WAIT); return Object.keys(w).map(function (k) { return w[k] }) }
  function lead(id) { return (S.allLeads || []).find(function (l) { return idOf(l) === id }) }

  /* Writes one opening down. `where` is CRM or Zillow. */
  function note(id, where) {
    id = String(id); if (!KEY || TEAM || !/^[\w-]{1,40}$/.test(id)) return;
    var l = lead(id) || (S.cur && idOf(S.cur) === id ? S.cur : {}), now = Date.now(), r = [id, l.Address ? l.Address + '|' + (l.ZIP || '') : '', dayOf(now), now, where || 'CRM'], w = read(WAIT);
    w[id + '|' + r[2]] = r; save(WAIT, w); rows = merge(merge(read(HAVE).length ? read(HAVE) : rows, rows), [r]); save(HAVE, rows); draw();
    clearTimeout(sendT); sendT = setTimeout(send, 3000);
  }
  /* A lead he pressed counts at once. One he passed with Previous or Next counts once it stays open. */
  function opened(id, pressed) {
    id = String(id); clearTimeout(timer); if (open === id) return;
    if (pressed) { open = id; note(id); return }
    open = ''; timer = setTimeout(function () { if (S.navWant === id) { open = id; note(id) } }, 2500);
  }
  function closed() { clearTimeout(timer); open = '' }

  function send() {
    var w = read(WAIT), keys = Object.keys(w).slice(0, 200); if (busy || !keys.length || !KEY || TEAM) return;
    busy = true;
    callQ('saveHistory', keys.map(function (k) { return w[k] })).then(function () {
      var now = read(WAIT); keys.forEach(function (k) { if (now[k] && now[k][3] === w[k][3]) delete now[k] }); save(WAIT, now); /* opened again meanwhile: goes with the next one */
      busy = false; if (Object.keys(now).length) { clearTimeout(sendT); sendT = setTimeout(send, 3000) }
    }, function () { busy = false });
  }
  /* The Sheet's list is the truth, plus what is still on its way there. */
  function load() {
    if (!KEY || TEAM) return; send(); asked = Date.now();
    callQ('leadHistory').then(function (r) { if (!Array.isArray(r)) return; rows = merge(r, waiting()); save(HAVE, rows); draw() }, function () {});
  }

  /* ---- the list ---- */
  function name(d) {
    var n = new Date(); if (d === dayOf(n)) return 'Today'; n.setDate(n.getDate() - 1); if (d === dayOf(n)) return 'Yesterday';
    return new Date(d + 'T12:00:00').toLocaleDateString('en-US', { weekday: 'long', month: 'short', day: 'numeric', year: d.slice(0, 4) === dayOf(new Date()).slice(0, 4) ? undefined : 'numeric' });
  }
  function found() {
    var by = {}, home = {}, key = function (a, z) { return (String(a || '') + '|' + String(z || '')).toLowerCase() };
    (S.allLeads || []).forEach(function (l) { by[idOf(l)] = l; home[key(l.Address, l.ZIP)] = l });
    var word = q.trim().toLowerCase();
    return rows.map(function (r) { var h = String(r[1] || ''), i = h.lastIndexOf('|'); /* listed again under a new number: the same home */
      return { r: r, l: by[r[0]] || (i > 0 && home[h.toLowerCase()]) || null, a: i < 0 ? h : h.slice(0, i), z: i < 0 ? '' : h.slice(i + 1) } })
      .filter(function (x) { var l = x.l; return !word || (l ? [l.Address, l.City, l.State, l.ZIP, l['Agent Name'], l.Status].join(' ') : x.a + ' ' + x.z).toLowerCase().indexOf(word) >= 0 });
  }
  function row(x) {
    var l = x.l, id = l ? idOf(l) : x.r[0], a = l ? l.Address : x.a || 'Lead ' + id, p = l ? money(offM(l) ? OFFM.top(l) : l['List Price']) : '';
    return '<div class="hs-r">' + (l ? STARS.button(l) : '<i></i>') + '<button type="button" data-hs="' + esc(id) + '"><b>' + esc(a) + '</b><time>' + new Date(+x.r[3]).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }) + '</time>' +
      '<span>' + (l ? esc(l.City) + ', ' + esc(l.State) + (p ? ', ' + p : '') : 'Not on the lead list any more') + (x.r[4] === 'Zillow' ? ', on Zillow' : '') + '</span>' + (l ? '<em class="' + stCls(l.Status) + '">' + esc(l.Status || 'New') + '</em>' : '') + '</button></div>';
  }
  function panel() { return $('#hsPanel') }
  function on() { var p = panel(); return !!p && p.classList.contains('on') }
  function draw() {
    if (!on()) return; var all = found(), day = '', h = '';
    all.slice(0, shown).forEach(function (x) { if (x.r[2] !== day) { day = x.r[2]; h += '<h4>' + esc(name(day)) + '</h4>' } h += row(x) });
    $('#hsL').innerHTML = h ? h + (all.length > shown ? '<button type="button" class="btn sm" id="hsMore">Show more</button>' : '') : '<p>' + (q.trim() ? 'No opened lead matches that.' : 'No leads opened yet. Every lead you open shows up here.') + '</p>';
    if ($('#hsMore')) $('#hsMore').onclick = function () { shown += STEP; draw() };
    $$('[data-hs]', panel()).forEach(function (b) { b.onclick = function () { go(b.dataset.hs) } });
  }
  function show(yes) {
    var p = panel(); if (!p) return; p.classList.toggle('on', yes); $('#hsBtn').setAttribute('aria-expanded', yes); if (!yes) return;
    ['#bpanel', '#osPanel'].forEach(function (s) { var o = $(s); if (o) o.classList.remove('on') });
    q = ''; shown = STEP;
    p.innerHTML = '<div class="hs-h"><b>Leads you opened</b><input type="search" id="hsQ" placeholder="Search address, city or agent" aria-label="Search the leads you opened"></div><div id="hsL"></div>';
    $('#hsQ').oninput = function () { q = this.value; shown = STEP; draw() }; p.scrollTop = 0; draw();
    if (Date.now() - asked > 30000) load();
  }
  /* Previous and Next then walk through the history, in the order it was shown. */
  function go(id) {
    var ids = []; $$('[data-hs]', panel()).forEach(function (b) { if (ids.indexOf(b.dataset.hs) < 0) ids.push(b.dataset.hs) });
    var start = function () { show(false); S.nav = ids; closed(); opened(id, true); openLead(id, true) };
    if (lead(id)) { start(); return }
    /* gone from the list: it opens only if the Sheet still has it */
    ids = [id]; fetchLead(id, true).then(start, function () { toast('This lead is not in the CRM any more') });
  }
  /* this file loads before the page's own $ */
  var btn = document.getElementById('hsBtn'); if (btn) btn.onclick = function () { show(!on()) };
  document.addEventListener('click', function (e) { if (on() && e.target.isConnected && !e.target.closest('#hsW,#hsAll,[data-star]')) show(false) }, true);
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && on()) { show(false); $('#hsBtn').focus() } });
  /* Opened in another tab, or on Zillow in this browser */
  window.addEventListener('storage', function (e) { if (e.key === HAVE && e.newValue) { var r = read(HAVE); if (Array.isArray(r)) { rows = merge(rows, r); draw() } } });
  window.HIST = { opened: opened, closed: closed, note: note, load: load, send: send, show: show, list: function () { return rows } };
})();
