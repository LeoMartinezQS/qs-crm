/* Starred homes (Leo, Dec 26 2026: "I want to be able to star some of the properties").
   A star shows at once and is kept on this device, then saved in the CRM's Sheet (apps-script/CRM-backend-stars.gs) so it is there on
   every device. What could not be saved yet waits in `wait` and is sent the next time the CRM opens or a star changes. */
(function () {
  var KEYS = { have: 'qs_stars', wait: 'qs_stars_wait' }, have = read(KEYS.have), wait = read(KEYS.wait), busy = false, moved = {};
  function read(k) { try { return JSON.parse(localStorage.getItem(k) || '{}') || {} } catch (e) { return {} } }
  function keep() { try { localStorage.setItem(KEYS.have, JSON.stringify(have)); localStorage.setItem(KEYS.wait, JSON.stringify(wait)) } catch (e) {} }
  function idOf(l) { return String(l['Lead ID']) }
  function home(l) { return (String(l.Address || '') + '|' + String(l.ZIP || '')).toLowerCase() }
  function is(l) { var id = idOf(l); return Object.prototype.hasOwnProperty.call(have, id) || !!moved[id] }
  /* A home that is listed again can get a new lead number. The star then follows the address. */
  function follow() {
    moved = {}; var ids = {}, lost = {}, any = false;
    (S.allLeads || []).forEach(function (l) { ids[idOf(l)] = 1 });
    Object.keys(have).forEach(function (id) { if (!ids[id] && /^\d.*\|\d/.test(have[id])) { lost[have[id]] = id; any = true } });
    if (any) S.allLeads.forEach(function (l) { var old = lost[home(l)]; if (old && !have[idOf(l)]) moved[idOf(l)] = old });
  }
  function change(id, on, h) { if (on) have[id] = h; else delete have[id]; wait[id] = [on ? 1 : 0, h] }
  function set(l, on) {
    var id = idOf(l), old = moved[id];
    if (!on && old) { change(old, false, ''); delete moved[id] }
    if (on || have[id] !== undefined) change(id, on, home(l));
    keep(); send();
  }
  /* The Sheet's list is the truth, except for what is still on its way there. */
  function take(rows) {
    if (!Array.isArray(rows)) return;
    var n = {}; rows.forEach(function (r) { n[String(r[0])] = String(r[1] || '').toLowerCase() });
    Object.keys(wait).forEach(function (id) { if (wait[id][0]) n[id] = wait[id][1]; else delete n[id] });
    var was = JSON.stringify(have); have = n; keep(); follow();
    if (JSON.stringify(have) !== was) { paint(); document.dispatchEvent(new Event('qs-stars')); if (S.f.star && S.view === 'leads' && $('#fstar')) softRender() }
  }
  function send() {
    var ids = Object.keys(wait).slice(0, 500); if (busy || !ids.length) return;
    busy = true; var sent = {}; ids.forEach(function (id) { sent[id] = wait[id] });
    callQ('saveStars', ids.map(function (id) { return [id, !!sent[id][0], sent[id][1]] })).then(function (rows) {
      ids.forEach(function (id) { if (wait[id] === sent[id]) delete wait[id] }); /* changed again meanwhile: goes with the next one */
      busy = false; take(rows); document.dispatchEvent(new Event('qs-stars')); send();
    }, function () { busy = false });
  }
  function load() { if (Object.keys(wait).length) send(); else callQ('stars').then(take, function () {}) }

  var SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m12 3.2 2.7 5.6 6.1.8-4.5 4.3 1.1 6.1-5.4-3-5.4 3 1.1-6.1L3.2 9.6l6.1-.8z"/></svg>';
  function attrs(on) { return 'aria-pressed="' + on + '" title="' + (on ? 'Remove the star' : 'Star this home') + '"' }
  function button(l) { return l['Lead ID'] && !l.draft ? '<button type="button" class="star" data-star="' + esc(idOf(l)) + '" aria-label="Star ' + esc(l.Address || 'this home') + '" ' + attrs(is(l)) + '>' + SVG + '</button>' : '' }
  /* Every star on the screen, and the number next to the box. */
  function paint() {
    var by = {}; (S.allLeads || []).forEach(function (l) { by[idOf(l)] = l });
    $$('[data-star]').forEach(function (b) { var on = is(by[b.dataset.star] || { 'Lead ID': b.dataset.star }); b.setAttribute('aria-pressed', on); b.title = on ? 'Remove the star' : 'Star this home' });
    var n = $('#fstarN'); if (n) n.textContent = count();
  }
  function count() { return (S.allLeads || []).filter(is).length.toLocaleString() }
  function press(b) {
    var id = b.dataset.star, l = (S.allLeads || []).find(function (x) { return idOf(x) === id }) || (S.cur && idOf(S.cur) === id ? S.cur : null); if (!l) return;
    var on = !is(l); set(l, on);
    /* In the starred list a home stays in view after its star is taken off, so a wrong tap can be put back. */
    paint();
    toast(on ? 'Starred' : 'Star removed');
  }
  /* First in line, so a tap on a star never also opens the lead. */
  document.addEventListener('click', function (e) { var b = e.target.closest && e.target.closest('[data-star]'); if (!b) return; e.preventDefault(); e.stopPropagation(); press(b) }, true);
  document.addEventListener('keydown', function (e) { if ((e.key === 'Enter' || e.key === ' ') && e.target.closest && e.target.closest('[data-star]')) e.stopPropagation() }, true);
  window.STARS = { is: is, button: button, count: count, follow: follow, load: load, set: set, take: take };
})();
