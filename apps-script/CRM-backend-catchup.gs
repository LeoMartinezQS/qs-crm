/**
 * Nothing left out (Leo, Dec 28 2026, about the follow-up note: "I don't think it is up to date"). Added to the CRM backend ("QuickSell Homes CRM").
 *
 * What was wrong: Quo tells the CRM about each call and text once. When that one notice got lost, or the number was put on the lead only
 * after the call, the lead never heard of it. And an answer he wrote by email on an offer was left out on purpose, as if it was the offer.
 *
 * 1. Paste everything in this file into the backend. Needs CRM-backend-texting.gs and CRM-backend-calls.gs.
 * 2. doPost fns: add  catchUp: catchUp
 * 3. Replace syncGmail_ with the one at the end of this file.
 * 4. readLead_: sort the activity rows by time before .reverse(), because a row that is added later can be older.
 * 5. Deploy a new version, then call catchUp with 14 days until "more" is 0. It also turns on the check every 10 minutes.
 *
 * It only reads Quo and Gmail and only adds rows to the timeline. It never sends, changes or deletes anything there.
 */

var CATCH_ = (function () {
  function ten(p) { return String(p || '').replace(/\D/g, '').slice(-10); }
  function spent(s) { return Math.floor(s / 60) + 'm ' + (s % 60) + 's'; }
  /* rows = Activity rows [when, lead, address, type, words]. Gives a function: is this call or text on some lead already? */
  function seen(rows, ids) {
    var by = {};
    rows.forEach(function (r) {
      if (r[3] !== 'Text' && r[3] !== 'Call') return;
      var s = String(r[4] || ''), m = r[3] === 'Text' ? /^(Quo text received from|Quo text sent to|Text sent to) ([^:]+): ?([\s\S]*)$/.exec(s) : /\(([^()]*)\)\s*$/.exec(s); if (!m) return;
      var p = ten(r[3] === 'Text' ? m[2] : m[1]);
      (by[p] = by[p] || []).push({ at: +new Date(r[0]), type: r[3], dir: r[3] === 'Text' ? (/received/.test(m[1]) ? 'incoming' : 'outgoing') : '', say: r[3] === 'Text' ? m[3].trim().slice(0, 60) : s });
    });
    return function (x) {
      if (x.type === 'Text' && ids[x.id]) return true;
      return (by[ten(x.phone)] || []).some(function (a) {
        if (a.type !== x.type) return false;
        if (x.type === 'Text') return a.dir === x.dir && Math.abs(a.at - x.at) < 6e5 && a.say === x.text.trim().slice(0, 60);
        /* Quo's notice comes when the call ends, sometimes hours later. Then the length tells. */
        return a.at > x.from - 6e4 && a.at < x.at + 18e4 || x.seconds > 0 && Math.abs(a.at - x.at) < 2 * 864e5 && a.say.indexOf(', ' + spent(x.seconds) + ' (') > 0;
      });
    };
  }
  function words(x) {
    if (x.type === 'Text') return 'Quo text ' + (x.dir === 'incoming' ? 'received from ' : 'sent to ') + x.phone + ': ' + x.text.slice(0, 500);
    return 'Quo ' + x.dir + ' call, ' + (x.answered ? 'answered' : 'no-answer') + (x.seconds ? ', ' + spent(x.seconds) : '') + ' (' + x.phone + ')';
  }
  /* The lead this number was texted about last, before that moment. texts = Texts rows [when, lead, phone, id, direction] */
  function about(texts, x) {
    var best = null;
    texts.forEach(function (r) { var at = +new Date(r[0]); if (r[4] === 'outgoing' && ten(r[2]) === ten(x.phone) && at <= x.at && (!best || at >= best.at)) best = { at: at, id: String(r[1]) }; });
    return best ? best.id : '';
  }
  function street(s) { return String(s || '').toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').split(/\s+/).filter(function (w) { return w && !/^(n|s|e|w|ne|nw|se|sw|north|south|east|west)$/.test(w); }); }
  /* The home a text is about: a lead's id, 'other' for a home that is on no lead, or '' when it names none. homes = the leads with this number */
  function named(text, homes, all) {
    var w = street(text), hit = '', other = false;
    for (var i = 0; i < w.length && !hit; i++) {
      if (!/^\d{2,6}$/.test(w[i])) continue;
      var on = function (l) { var a = street(l.address); return a[0] === w[i] && a[1] === w[i + 1]; };
      var l = homes.filter(on)[0] || homes.filter(function (l) { return w[i].length > 2 && street(l.address)[0] === w[i] && !/^\d*(k|sqft|a|month|per)$/.test(w[i + 1] || ''); })[0] || (w[i + 1] ? all.filter(on)[0] : null);
      if (l) hit = l.id; else if (/^(st|street|ave|avenue|rd|road|dr|drive|ln|lane|ct|court|blvd|pl|place|ter|terrace|way|cir|circle|hwy|trl|trail)$/.test(w[i + 2] || w[i + 3] || '') && /^[a-z]/.test(w[i + 1] || '') || /^(st|street|ave|avenue|rd|dr|ln|ct|blvd|pl)$/.test(w[i + 2] || '')) other = true;
    }
    return hit || (other ? 'other' : '');
  }
  /* The lead this call or text belongs to. '' = no home fits for sure. said = what his texts to this number named: [{at, id}], oldest first */
  function where(x, said, homes, last) {
    var id = '', next = '';
    said.forEach(function (s) { if (s.at <= x.at + 1000) id = s.id; else if (!next && s.at < x.at + 18e5) next = s.id; });
    /* He calls about a home first and names it in the text right after. */
    if (x.type === 'Call' && x.dir === 'outgoing' && next) id = next;
    id = id || next || last;
    if (id) return id === 'other' ? '' : id;
    var by = {}; homes.forEach(function (h) { by[h.address.toLowerCase()] = by[h.address.toLowerCase()] || h; });
    var one = Object.keys(by).map(function (k) { return by[k]; }); if (one.length === 1) return one[0].id;
    one = one.filter(function (h) { return ['New', 'Lead Checked', 'Dead', ''].indexOf(h.status) < 0; }); return one.length === 1 ? one[0].id : '';
  }
  return { ten: ten, seen: seen, words: words, about: about, named: named, where: where };
})();

/** catchUp(key, days, look): once by hand after going live. With look = true it only says what it would add. */
function catchUp(k, days, look) {
  checkKey_(k);
  days = Math.min(30, Math.max(1, Number(days) || 1));
  if (look) return { quo: catchUpQuo_(days, true, true), emails: catchUpEmails_(days, true) };
  var on = {}, old = {}; ScriptApp.getProjectTriggers().forEach(function (t) { on[t.getHandlerFunction()] = 1; if (t.getHandlerFunction() === 'syncGmail_') old[t.getUniqueId()] = 1; });
  if (!on.catchUpQuo) ScriptApp.newTrigger('catchUpQuo').timeBased().everyMinutes(10).create();
  ScriptApp.newTrigger('syncGmail_').timeBased().everyMinutes(5).create();
  ScriptApp.getProjectTriggers().filter(function (t) { return t.getHandlerFunction() === 'syncGmail_'; }).forEach(function (t) { if (t.getUniqueId() in old) ScriptApp.deleteTrigger(t); });
  return { quo: catchUpQuo_(days, true), emails: catchUpEmails_(days) };
}
function catchUpQuo() { catchUpQuo_(1, false); }

/** Calls and texts of the last days that are on no lead yet, although their number is. */
function catchUpQuo_(days, all, look) {
  var ss = getSpreadsheet_(false), items = quoItems_(days);
  var missing = function () { var ids = {}, texts = textRows_(ss); texts.forEach(function (r) { ids[String(r[3])] = 1; }); var is = CATCH_.seen(talkRows_(ss), ids); return { texts: texts, items: items.filter(function (x) { return !is(x); }) }; };
  var cache = CacheService.getScriptCache(), nobody = JSON.parse(all ? '{}' : cache.get('CATCH_NOBODY') || '{}');
  /* Numbers that are on no lead are looked up again once an hour, because reading the phones takes Google 15 seconds. */
  if (!missing().items.some(function (x) { return !nobody[x.id]; })) return { added: [], nobody: 0, unsure: [], more: 0 };
  var sh = ss.getSheetByName('Leads'), n = sh.getLastRow() - 1, col = function (c) { return sh.getRange(2, col_(c), n, 1).getValues(); };
  var ids = sh.getRange(2, 1, n, 1).getValues(), a = col('Agent Phone'), b = col('Extra Phones'), ad = col('Address'), st = col('Status'), homes = {}, leads = [];
  for (var i = 0; i < n; i++) {
    var l = { id: normId_(ids[i][0]), address: String(ad[i][0] || ''), status: String(st[i][0] || '') }; leads.push(l);
    (a[i][0] + ',' + b[i][0]).split(/[,;\/]| or /).forEach(function (p) { p = CATCH_.ten(p); if (p.length === 10 && (homes[p] = homes[p] || []).indexOf(l) < 0) homes[p].push(l); });
  }
  var said = {}; items.forEach(function (x) { var p = CATCH_.ten(x.phone); if (x.type !== 'Text' || x.dir !== 'outgoing' || !homes[p]) return; var id = CATCH_.named(x.text, homes[p], leads); if (id) (said[p] = said[p] || []).push({ at: x.at, id: id }); });
  var lock = LockService.getScriptLock(), added = [], unsure = [], none = 0, more = 0; if (!lock.tryLock(20000)) return { added: [], nobody: 0, unsure: [], more: 1 };
  try {
    var left = missing();
    left.items.forEach(function (x) {
      var p = CATCH_.ten(x.phone); if (!homes[p]) { nobody[x.id] = 1; none++; return; }
      var id = CATCH_.where(x, said[p] || [], homes[p], CATCH_.about(left.texts, x)), what = [x.type, x.dir, new Date(x.at).toISOString(), CATCH_.words(x).slice(0, 80)].join(' | ');
      if (!id) { nobody[x.id] = 1; unsure.push(homes[p].map(function (h) { return h.address; }).join(' / ') + ' | ' + what); return; }
      /* 40 at a time, so that the CRM and Quo's notices never wait long. The next check goes on. */
      if (!look && added.length >= 40) { more++; return; }
      var r = findRow_(sh, id); if (r < 0) { nobody[x.id] = 1; none++; return; }
      added.push([sh.getRange(r, col_('Address')).getValue(), what].join(' | ')); if (look) return;
      activityAt_(ss, sh, r, sh.getRange(r, 1).getValue(), x.type, CATCH_.words(x), x.at);
      if (x.type === 'Text') textSave_(ss, id, x.phone, x.id, left.texts.some(function (t) { return t[4] === 'outgoing' && CATCH_.ten(t[2]) === p && +new Date(t[0]) > x.at; }) ? x.dir + ' (late)' : x.dir, x.text, 'Quo');
    });
    SpreadsheetApp.flush();
  } finally { lock.releaseLock(); }
  try { cache.put('CATCH_NOBODY', JSON.stringify(nobody), 3600); } catch (e) {}
  return { added: added, nobody: none, unsure: unsure, more: more };
}

/** Every call and text of the last days with someone outside, oldest first. */
function quoItems_(days) {
  var now = Date.now(), from = new Date(now - days * 864e5).toISOString(), mine = quoLines_().map(function (l) { return CATCH_.ten(l.number); }), items = [];
  var ms = function (t) { return t ? Date.parse(t) || 0 : 0; }, other = function (p) { return p && mine.indexOf(CATCH_.ten(p)) < 0; };
  var pages = function (path, take) {
    for (var i = 0, after = ''; i < 20; i++) { var r = quoApi_('get', path + (after ? '&after=' + encodeURIComponent(after) : '')); (r.data || []).forEach(take); after = r.nextCursor; if (!after) return; }
  };
  pages('/messages?limit=50&createdAt%5Bgt%5D=' + encodeURIComponent(from), function (m) {
    var phone = m.direction === 'incoming' ? m.from : [].concat(m.to || []).filter(other)[0];
    if (!other(phone) || ['failed', 'undelivered', 'queued'].indexOf(m.status) >= 0) return;
    items.push({ type: 'Text', id: String(m.id), dir: String(m.direction), phone: String(phone), text: String(m.text || ''), at: ms(m.createdAt) });
  });
  pages('/calls?limit=50&createdAt%5Bgte%5D=' + encodeURIComponent(from), function (c) {
    var phone = callOthers_(c, mine)[0], end = ms(c.completedAt); if (!phone || !end) return;
    items.push({ type: 'Call', id: String(c.id), dir: String(c.direction), phone: phone, answered: !!ms(c.answeredAt), seconds: Number(c.duration) || 0, from: ms(c.createdAt), at: end });
  });
  /* Quo's own notice gets 3 minutes */
  return items.filter(function (x) { return CATCH_.ten(x.phone).length === 10 && x.at < now - 18e4; }).sort(function (a, b) { return a.at - b.at; });
}

/** Numbers of the last days that are on no lead: their texts and calls. Only reads. */
function quoStrangers(k, days) {
  checkKey_(k);
  var ss = getSpreadsheet_(false), sh = ss.getSheetByName('Leads'), n = sh.getLastRow() - 1, on = {}, out = {};
  var a = sh.getRange(2, col_('Agent Phone'), n, 1).getValues(), b = sh.getRange(2, col_('Extra Phones'), n, 1).getValues();
  for (var i = 0; i < n; i++) (a[i][0] + ',' + b[i][0]).split(/[,;\/]| or /).forEach(function (p) { on[CATCH_.ten(p)] = 1; });
  quoItems_(Math.min(60, Math.max(1, Number(days) || 1))).forEach(function (x) {
    var p = CATCH_.ten(x.phone); if (on[p]) return;
    (out[p] = out[p] || []).push(x.type === 'Text' ? [x.at, x.dir === 'incoming' ? 'in' : 'out', x.text.slice(0, 400)] : [x.from, x.dir === 'incoming' ? 'call in' : 'call out', x.answered ? x.seconds : 0]);
  });
  return out;
}

/** His own answers in the email threads of his offers. */
function catchUpEmails_(days, look) {
  var ss = getSpreadsheet_(false), sh = ss.getSheetByName('Leads'), osh = ss.getSheetByName('Offers'), n = osh ? osh.getLastRow() - 1 : 0, since = Date.now() - days * 864e5, me = Session.getEffectiveUser().getEmail().toLowerCase(), done = {}, added = []; if (n < 1) return added;
  var sent = {}; talkRows_(ss).forEach(function (r) { if (r[3] === 'Email' && /^Email sent to /.test(String(r[4]))) (sent[normId_(r[1])] = sent[normId_(r[1])] || []).push(+new Date(r[0])); });
  osh.getRange(2, 1, n, 3).getValues().forEach(function (o) {
    var id = normId_(o[1]), tid = String(o[2] || ''), t = null; if (!tid || done[tid]) return; done[tid] = 1;
    try { t = GmailApp.getThreadById(tid); } catch (e) {} if (!t || t.getLastMessageDate().getTime() < since) return;
    t.getMessages().forEach(function (m, j) {
      var at = m.getDate().getTime(); if (!j || at < since || mailFrom_(m) !== me || (sent[id] || []).some(function (s) { return s > at - 6e4 && s < at + 18e5; })) return;
      var r = findRow_(sh, id); if (r < 0) return;
      added.push([sh.getRange(r, col_('Address')).getValue(), new Date(at).toISOString()].join(' | ')); if (look) return;
      activityAt_(ss, sh, r, id, 'Email', 'Email sent to ' + ((String(m.getTo()).match(/[\w.+-]+@[\w.-]+/) || ['the agent'])[0]) + ': ' + m.getSubject(), at);
    });
  });
  return added;
}
function mailFrom_(m) { return (String(m.getFrom()).match(/[\w.+-]+@[\w.-]+/) || [''])[0].toLowerCase(); }

/** Like activity_, with the time it really happened. */
function activityAt_(ss, sh, r, id, type, details, at) {
  bumpVer_();
  var address = sh.getRange(r, col_('Address')).getValue(), last = sh.getRange(r, col_('Last Contact')), was = last.getValue(), sc = sh.getRange(r, col_('Status')), st = sc.getValue();
  ss.getSheetByName('Activity').appendRow([new Date(at), String(id), address || '', type, details, userEmail_()]);
  if (!(was instanceof Date) || was.getTime() < at) { last.setValue(new Date(at)); sh.getRange(r, col_('Last Note')).setValue(type + ': ' + String(details).slice(0, 300)); }
  if (UNCONTACTED.indexOf(st) >= 0) { sc.setValue('Contacted Agent'); logActivity_(ss, id, address, 'Status', st + ' to Contacted Agent'); }
}

/** Emails with the agents, every 5 minutes. Nothing new in Gmail: it stops before it reads the leads. */
function syncGmail_() {
  var lock = LockService.getScriptLock(); if (!lock.tryLock(5000)) return;
  try {
    var since = +props_().getProperty('GMAIL_SINCE') || (Date.now() - 86400000), newest = since;
    var threads = GmailApp.search('after:' + Math.floor(since / 1000) + ' -in:chats', 0, 100).filter(function (t) { return t.getLastMessageDate().getTime() > since; });
    if (!threads.length) return;
    var ss = getSpreadsheet_(false), sh = ss.getSheetByName('Leads'), n = sh.getLastRow() - 1; if (n < 1) return;
    var cE = col_('Agent Email'), cX = col_('Extra Emails');
    var a = sh.getRange(2, cE, n, 1).getValues(), b = sh.getRange(2, cX, n, 1).getValues(), map = {};
    for (var i = 0; i < n; i++) (String(a[i][0]) + ',' + String(b[i][0])).split(/[,;\s]+/).forEach(function (e) { e = e.toLowerCase(); if (e.indexOf('@') > 0) map[e] = i + 2; });
    var offers = offerThreads_(), subs = offerSubjects_(), me = Session.getEffectiveUser().getEmail().toLowerCase();
    threads.forEach(function (t) {
      var tid = t.getId(), oid = offers[tid] || subs[subjKey_(t.getFirstMessageSubject())] || '';
      t.getMessages().forEach(function (m, j) {
        var at = m.getDate().getTime(); if (at <= since) return; if (at > newest) newest = at;
        var from = mailFrom_(m), outgoing = from === me, others = outgoing ? (m.getTo() + ',' + m.getCc()).match(/[\w.+-]+@[\w.-]+/g) || [] : [from];
        /* The first email of an offer's thread is the offer, which is on the timeline already. Everything after it is his answer. */
        if (outgoing && oid && !j) return;
        var done = {}, r2 = oid ? findRow_(sh, oid) : -1;
        /* In an offer's thread it is about that lead, also when the agent has more homes. */
        if (outgoing && r2 > 0) { activityAt_(ss, sh, r2, oid, 'Email', 'Email sent to ' + (others[0] || 'the agent') + ': ' + m.getSubject(), at); return; }
        others.forEach(function (e) {
          var r = map[e.toLowerCase()]; if (!r || done[r]) return; done[r] = 1;
          var id = sh.getRange(r, 1).getValue();
          activityAt_(ss, sh, r, id, 'Email', (outgoing ? 'Email sent to ' : 'Email received from ') + e + ': ' + m.getSubject(), at);
          if (!outgoing) addNote_(ss, id, sh.getRange(r, col_('Address')).getValue(), m.getFrom(), m.getSubject(), m.getPlainBody());
        });
        if (!outgoing && r2 > 0 && !done[r2]) {
          activityAt_(ss, sh, r2, oid, 'Email', 'Reply to your offer from ' + from + ': ' + m.getSubject(), at);
          addNote_(ss, oid, sh.getRange(r2, col_('Address')).getValue(), m.getFrom(), m.getSubject(), m.getPlainBody());
          rememberEmail_(sh, r2, from);
        }
      });
    });
    props_().setProperty('GMAIL_SINCE', String(newest));
  } finally { lock.releaseLock(); }
}
if (typeof module !== 'undefined' && module.exports) module.exports = CATCH_;
