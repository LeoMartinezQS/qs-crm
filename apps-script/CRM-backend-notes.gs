/**
 * The follow-up note on the laptop (Leo, Dec 28 2026: "similar to how the sticky notes works ... always show you the messages sent and the
 * messages that they haven't replied to ... constant update and not laggy at all"). To be added to the CRM backend ("QuickSell Homes CRM").
 *
 * 1. Needs CRM-backend-flags.gs and CRM-backend-stars.gs. Paste everything in this file into the backend.
 * 2. doPost fns: add  notes: notes
 * 3. Deploy > Manage deployments > edit the current web app > Version: New version > Deploy (same /exec link).
 *
 * notes only reads. The note asks every 15 seconds and sends the mark it has. When nothing was written since, the answer is only that mark,
 * so the big Leads tab is read just when something changed, and once an hour because a day can pass without anything being written.
 * Offers waiting in the separate Offer Scheduler script are not known here, so such a lead can still stand in the note.
 */

/** notes(key, mark the note has) -> {mark} when nothing changed, else {mark, day, rows: [...], sent: [...]} */
function notes(k, have) {
  checkKey_(k);
  var ss = getSpreadsheet_(false), now = new Date(), last = function (n) { var s = ss.getSheetByName(n); return s ? s.getLastRow() : 0; };
  var mark = [last('Activity'), last('Starred'), last('Scheduled Texts'), props_().getProperty('TEXT_NEXT') || '', Utilities.formatDate(now, 'Africa/Cairo', 'yyyy-MM-dd HH')].join('/');
  if (String(have || '') === mark) return { mark: mark };
  var talk = leadTalk(k), star = {}, queued = {}, sh = ss.getSheetByName('Leads'), n = sh.getLastRow() - 1, c = {};
  starRows_(ss.getSheetByName('Starred')).forEach(function (r) { star[r[0]] = 1; });
  var ts = ss.getSheetByName('Scheduled Texts'); if (ts) tsRows_(ts).forEach(function (r) { if (r.status === 'scheduled') queued[r.lead_id] = 1; });
  if (n < 1) return { mark: mark, rows: [], sent: [] };
  ['Status', 'Follow Up', 'Address', 'City', 'State', 'Agent Name', 'Agent Phone', 'Extra Phones', 'Tier'].forEach(function (x) { c[x] = sh.getRange(2, col_(x), n, 1).getValues(); });
  var ids = sh.getRange(2, 1, n, 1).getValues(), leads = [];
  for (var i = 0; i < n; i++) {
    var l = { 'Lead ID': normId_(ids[i][0]) }; for (var x in c) l[x] = c[x][i][0];
    if (l['Follow Up'] instanceof Date) l['Follow Up'] = Utilities.formatDate(l['Follow Up'], TZ, 'yyyy-MM-dd');
    leads.push(l);
  }
  var days = {}, day = function (ms) { var h = Math.floor(ms / 36e5); return days[h] || (days[h] = Utilities.formatDate(new Date(ms), 'Africa/Cairo', 'yyyy-MM-dd')); };
  var out = NOTES_.list(leads, talk, star, queued, day, now.getTime()); out.mark = mark; return out;
}
var NOTES_ = (function () {
  /* From here to the end mark: word for word the rules in flags.js. tests/notes.test.js fails when they differ. */
  var SKIPPED = 'They did not answer my question';
  var OVER = ['Dead', 'Closed', 'Under Contract'], LOOKED = ['Lead Checked', 'Lead Calculated'];
  /* A text that waits for an answer: a question, or a request without a question mark */
  function asks(s) { return /\?|\b(let me know|any updates?|(could|can|would) you|send me|i(?:'d| would)? (?:just )?need|i sent (?:you )?(?:my|the|an) offer|offer sent)\b/i.test(s); }
  /* One line of the timeline: who spoke, and what. null = nobody spoke (a status, an amount typed on the lead). */
  function line(r) {
    var at = +r[0], t = r[1], s = String(r[2] || ''), m;
    if (t === 'Text') {
      if (/^Quo text received/.test(s)) return { at: at, who: 'in', how: 'text', say: s.replace(/^[^:]*:\s*/, '') };
      m = /^(?:Quo text|Text) sent to [^:]*:\s*/.exec(s); if (!m) return null;
      s = s.slice(m[0].length); return { at: at, who: 'out', how: 'text', say: s, ask: asks(s) };
    }
    if (t === 'Email') {
      m = /^(?:Reply to your offer from|Email received from) ([^:]+):/.exec(s); if (m) return /mailer-daemon|postmaster/i.test(m[1]) ? { at: at, who: 'bounce' } : { at: at, who: 'in', how: 'email', say: '' };
      return /^Email sent to /.test(s) ? { at: at, who: 'out', how: 'email', say: '' } : null;
    }
    if (t === 'Offer') return /^Offer set to /.test(s) ? null : { at: at, who: 'out', how: 'offer', say: '', ask: true };
    if (t === 'Call' || t === 'Note' && /^Call summary, /.test(s)) { m = /answered, (\d+)m/.exec(s); return { at: at, who: 'call', talked: t === 'Note' || !!m && +m[1] > 0 }; }
    if (t === 'Follow up') return { at: at, who: 'date' };
    return t === 'Note' && s.indexOf(SKIPPED) === 0 ? { at: at, who: 'skip' } : null;
  }
  /* rows = [[ms, type, words], ...] in any order */
  function read(rows) {
    var o = { asked: 0 }, x = (rows || []).map(line).filter(Boolean).sort(function (a, b) { return b.at - a.at; });
    x.forEach(function (e) { if (!o[e.who]) o[e.who] = e; if (e.talked && !o.talk) o.talk = e; });
    /* They wrote, but not about the question: the question before it still waits */
    var from = o.in && !(o.skip && o.skip.at > o.in.at) ? o.in.at : 0;
    x.forEach(function (e) {
      if (!e.ask || e.how === 'offer' && o.bounce && e.at < o.bounce.at) return; /* that offer never arrived */
      if (!o.last) o.last = e; if (e.at > from) { if (!o.ask) o.ask = e; o.since = e; o.asked++; }
    });
    return o;
  }
  /* l = the lead, day(ms) = that moment's date, x = {today, now, queued: a text or an offer is scheduled}
     A question gets the rest of the day and at least 16 hours to be answered.
     Gives null (nothing to do) or {k: 'ask' | 'dispo' | 'open', why, say, mine, days}
       ask    he asked or sent an offer, and there is no answer
       dispo  something happened and nothing was decided: no next date, not passed
       open   he only looked at it or did the numbers */
  function judge(l, rows, day, x) {
    var st = l.Status || 'New', t = read(rows), date = l['Follow Up'] || '', any = t.in || t.out || t.call;
    if (OVER.indexOf(st) >= 0) return null;
    function ago(e) { return Math.round((Date.parse(x.today) - Date.parse(day(e.at))) / 864e5); }
    var turn = t.in && t.in.at > Math.max(t.out ? t.out.at : 0, t.call ? t.call.at : 0, t.skip ? t.skip.at : 0);
    /* A date that is still to come keeps a lead quiet, unless they wrote after it was set */
    if (date > x.today && !(turn && t.date && t.in.at > t.date.at)) return null;
    var due = date && date <= x.today || st === 'Follow Up' && !date, r;
    if (turn) r = { k: 'dispo', why: 'back', e: t.in, say: t.in.say, mine: t.last && t.last.at < t.in.at && t.last.how === 'text' ? t.last.say : '' };
    else if (x.queued) return null;
    else if (t.bounce && t.bounce.at > (t.out ? t.out.at : 0)) r = { k: 'dispo', why: 'bounce', e: t.bounce };
    else if (t.ask && !(t.talk && t.talk.at > t.ask.at)) { if (!due && (ago(t.ask) < 1 || x.now - t.ask.at < 16 * 36e5)) return null; r = { k: 'ask', why: t.ask.how, e: t.ask, say: t.ask.say, since: t.since, asked: t.asked }; }
    else if (due) r = { k: 'dispo', why: 'due' };
    else if (t.call && t.call.at > (t.out ? t.out.at : 0)) r = { k: 'dispo', why: t.call.talked ? 'talk' : 'call', e: t.call };
    else if (any || LOOKED.concat('New').indexOf(st) < 0) r = { k: 'dispo', why: 'none', e: t.out || t.in || t.call };
    else if (LOOKED.indexOf(st) >= 0) return { k: 'open', why: st === 'Lead Calculated' ? 'numbers' : 'looked', days: 0 };
    else return null;
    if (due && date) r.due = date;
    r.days = r.why === 'due' && date ? Math.round((Date.parse(x.today) - Date.parse(date)) / 864e5) : r.since ? ago(r.since) : r.e ? ago(r.e) : 0;
    return r;
  }
  /* end mark */
  var DAY = 864e5;
  function phones(l) {
    return [l['Agent Phone'], l['Extra Phones']].join(',').split(/[,;\/]| or /).map(function (p) { p = p.replace(/\s*(?:ext|x)\.?\s*\d+\s*$/i, '').replace(/\D/g, ''); return p.length === 11 && p[0] === '1' ? p.slice(1) : p; }).filter(function (p) { return /^[2-9]\d{9}$/.test(p); });
  }
  /* The number they were in touch with last, when it is still on the lead */
  function phone(l, rows) {
    var all = phones(l);
    for (var i = 0; i < rows.length; i++) { var m = rows[i][1] === 'Text' && /^(?:Quo text received from|(?:Quo text|Text) sent to) \+?1?(\d{10})/.exec(rows[i][2]); if (m && all.indexOf(m[1]) >= 0) return m[1]; }
    return all[0] || '';
  }
  function cut(s) { s = String(s || '').replace(/\s+/g, ' ').trim(); return s.length > 400 ? s.slice(0, 400) : s; }
  /* rows: every lead that is flagged, or starred and not over. sent: what he sent in the last 7 days, newest first. */
  function list(leads, talk, star, queued, day, now) {
    var today = day(now), rows = [], sent = [];
    leads.forEach(function (l) {
      var id = String(l['Lead ID']), t = talk[id] || [], st = l.Status || 'New', on = !!star[id];
      if (!t.length && !on && (st === 'New' || LOOKED.indexOf(st) >= 0) && !l['Follow Up']) return;
      var f = judge(l, t, day, { today: today, now: now, queued: !!queued[id] }), over = OVER.indexOf(st) >= 0, r = read(t);
      if (f && f.k === 'open' && !on) f = null;
      var base = { id: id, address: String(l.Address || ''), city: String(l.City || ''), state: String(l.State || ''), name: String(l['Agent Name'] || ''), owner: l.Tier === 'O', phone: phone(l, t) };
      if (f || on && !over) {
        var o = Object.assign({}, base, { star: on, kind: f ? f.k : '', why: f ? f.why : '', days: f ? f.days : 0, say: cut(f && f.say), mine: cut(f && f.mine || (f && f.why === 'back' && r.last ? r.last.say : '')), asked: f && f.asked || 0,
          at: f && (f.since || f.e) ? (f.since || f.e).at : 0, status: st, due: String(l['Follow Up'] || ''), queued: !!queued[id] });
        rows.push(o);
      }
      t.map(line).forEach(function (e) {
        if (!e || e.who !== 'out' || now - e.at > 7 * DAY) return;
        var back = r.in && r.in.at > e.at || r.talk && r.talk.at > e.at, lost = e.how === 'offer' && r.bounce && r.bounce.at > e.at;
        sent.push(Object.assign({}, base, { at: e.at, how: e.how, say: cut(e.say), got: back ? 'answer' : lost ? 'bounce' : '' }));
      });
    });
    var rank = { back: 0, bounce: 1, due: 2, offer: 3 };
    rows.sort(function (a, b) { var i = a.why in rank ? rank[a.why] : 4, j = b.why in rank ? rank[b.why] : 4; return i - j || (a.why === 'back' ? b.at - a.at : (b.star ? 1 : 0) - (a.star ? 1 : 0) || b.days - a.days); });
    sent.sort(function (a, b) { return b.at - a.at; });
    return { day: today, rows: rows, sent: sent.slice(0, 60) };
  }
  return { list: list };
})();
if (typeof module !== 'undefined' && module.exports) module.exports = NOTES_;
