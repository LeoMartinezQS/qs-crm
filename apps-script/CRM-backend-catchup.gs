/**
 * Nothing left out (Leo, Dec 28 2026, about the follow-up note: "I don't think it is up to date"). Added to the CRM backend ("QuickSell Homes CRM").
 *
 * What was wrong: Quo tells the CRM about each call and text once. When that one notice got lost, or the number was put on the lead only
 * after the call, the lead never heard of it. And an answer he wrote by email on an offer was left out on purpose, as if it was the offer.
 *
 * 1. Paste everything in this file into the backend. Needs CRM-backend-texting.gs, CRM-backend-calls.gs and QuoLabels.gs.
 * 2. doPost fns: add  catchUp: catchUp, whoIs: whoIs, linkNumber: linkNumber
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
  function key(l) { return l.key = l.key || street(l.address); }
  /* The home a text is about: a lead's id, 'other' for a home that is on no lead, or '' when it names none. homes = the leads with this number */
  function named(text, homes, all) {
    var w = street(text), hit = '', other = false;
    for (var i = 0; i < w.length && !hit; i++) {
      if (!/^\d{2,6}$/.test(w[i])) continue;
      var on = function (l) { var a = key(l); return a[0] === w[i] && a[1] === w[i + 1]; };
      var l = homes.filter(on)[0] || homes.filter(function (l) { return w[i].length > 2 && key(l)[0] === w[i] && !/^\d*(k|sqft|a|month|per)$/.test(w[i + 1] || ''); })[0] || (w[i + 1] ? all.filter(on)[0] : null);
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
  function mails(s) { return (String(s || '').toLowerCase().match(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g) || []).map(function (e) { return e.replace(/\.$/, ''); }); }
  /* Whose number is this? For a number that is on no lead. chat = its calls and texts, all = everybody's, both oldest first.
     x = { leads: [{id, address, city, status, name, mails: []}], homes: {number: its leads}, offers: [{at, id, to}] }
     Gives { sure: [ids], why } or { maybe: [{id, why}] }, or null when there is nothing to go by (or it is no agent). */
  function who(p, chat, all, x) {
    var texts = chat.filter(function (c) { return c.type === 'Text'; }), got = texts.filter(function (c) { return c.dir === 'incoming'; }), words = texts.map(function (c) { return c.text; }).join('\n');
    if (!texts.length || /equity\s*(&|and|n)\s*exits|county records|surplus|verification code|wrong number/i.test(words)) return null;
    var live = function (l) { return ['New', 'Lead Checked', 'Lead Calculated', 'Dead', 'Closed', ''].indexOf(l.status) < 0; };
    /* The same home can be on the CRM twice, and a street can be in two cities */
    var pick = function (list) {
      var by = {}; list.forEach(function (l) { var k = (l.address + '|' + l.city).toLowerCase(); if (!by[k] || live(l) && !live(by[k])) by[k] = l; });
      list = Object.keys(by).map(function (k) { return by[k]; }); var on = list.filter(live); return list.length > 1 && on.length === 1 ? on : list;
    };
    var tell = function (list, why) { list = pick(list); return !list.length ? null : list.length === 1 ? { sure: [list[0].id], why: why } : { maybe: list.slice(0, 4).map(function (l) { return { id: l.id, why: why }; }) }; };
    /* 1. The home is named in the texts */
    var ids = [], other = false;
    texts.forEach(function (c) {
      var id = named(c.text, [], x.leads); if (id === 'other') other = true; if (!id || id === 'other') return;
      var home = x.leads.filter(function (l) { return l.id === id; })[0], a = key(home), same = pick(x.leads.filter(function (l) { var b = key(l); return b[0] === a[0] && b[1] === a[1]; }));
      same.forEach(function (l) { if (ids.indexOf(l.id) < 0) ids.push(l.id); if (same.length > 1) other = 'two'; });
    });
    if (ids.length && other !== 'two') return { sure: ids.slice(-3), why: 'the texts name this home' };
    if (ids.length) return { maybe: ids.slice(-4).map(function (id) { return { id: id, why: 'the texts name this street' }; }) };
    if (other) return null; /* about a home that is not in the CRM */
    /* 2. Their email is the agent's, or the one an offer went to, or one that a lead's agent texted */
    var es = []; got.forEach(function (c) { es = es.concat(mails(c.text)); });
    if (es.length) {
      var hit = {}, has = function (list) { return list.some(function (e) { return es.indexOf(e) >= 0; }); };
      x.offers.forEach(function (o) { if (has(mails(o.to))) hit[o.id] = 1; });
      if (!Object.keys(hit).length) all.forEach(function (c) { var h = x.homes[ten(c.phone)]; if (h && c.type === 'Text' && c.dir === 'incoming' && has(mails(c.text)) && pick(h).length === 1) hit[pick(h)[0].id] = 1; });
      var t = tell(x.leads.filter(function (l) { return hit[l.id]; }), 'the same email') || tell(x.leads.filter(function (l) { return has(l.mails); }), 'the same email'); if (t) return t;
    }
    /* 3. An agent on a lead gave this number */
    var gave = all.filter(function (c) { return c.type === 'Text' && c.dir === 'incoming' && x.homes[ten(c.phone)] && c.text.replace(/\D/g, '').indexOf(p) >= 0; }).pop();
    if (gave) return tell(x.homes[ten(gave.phone)], 'the agent gave you this number');
    /* 4. The offer he had just sent, and the full name */
    var plain = ' ' + words.toLowerCase().replace(/[^a-z]+/g, ' ') + ' ', first = function (l) { return String(l.name || '').toLowerCase().split(/[^a-z]+/)[0]; }, just = {};
    texts.forEach(function (c) { if (c.dir === 'outgoing' && /\b(sent|submitted) (you )?(it|my|the|an|our)\b/i.test(c.text)) x.offers.forEach(function (o) { if (c.at - o.at > -6e4 && c.at - o.at < 12e5) just[o.id] = 1; }); });
    var off = x.leads.filter(function (l) { return just[l.id]; }), hi = off.filter(function (l) { return first(l).length > 2 && plain.indexOf(' ' + first(l) + ' ') >= 0; });
    if (hi.length) return tell(hi, 'the offer you had just sent, and the name');
    if (off.length) return { maybe: pick(off).slice(0, 4).map(function (l) { return { id: l.id, why: 'you had just sent an offer' }; }) };
    var full = x.leads.filter(function (l) { var n = String(l.name || '').toLowerCase().split(/[^a-z]+/).filter(function (w) { return w.length > 1; }); return n.length > 1 && n[0].length > 2 && n[n.length - 1].length > 2 && plain.indexOf(' ' + n[0] + ' ' + n[n.length - 1] + ' ') >= 0; });
    if (full.length) return tell(full, 'the same name');
    /* 5. No clue in the words: the homes he was in touch with in the day before */
    if (!got.length) return null;
    var at = chat[0].at, near = [];
    all.forEach(function (c) { var h = x.homes[ten(c.phone)]; if (!h || c.at > at || c.at < at - 864e5) return; pick(h).slice(0, 1).forEach(function (l) { near = near.filter(function (n) { return n.id !== l.id; }); near.unshift({ id: l.id, why: 'you were in touch ' + (at - c.at < 6e6 ? Math.max(1, Math.round((at - c.at) / 6e4)) + ' minutes' : Math.round((at - c.at) / 36e5) + ' hours') + ' before' }); }); });
    return { maybe: near.slice(0, 4) };
  }
  return { ten: ten, seen: seen, words: words, about: about, named: named, where: where, who: who };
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
  if (!missing().items.some(function (x) { return !nobody[x.id]; })) return { added: [], nobody: 0, unsure: [], more: 0, linked: { sure: [], ask: [] } };
  var sh = ss.getSheetByName('Leads'), book = catchBook_(ss), homes = book.homes, leads = book.leads, linked = catchStrangers_(ss, sh, items, book, days, look);
  var said = {}; items.forEach(function (x) { var p = CATCH_.ten(x.phone); if (x.type !== 'Text' || x.dir !== 'outgoing' || !homes[p]) return; var id = CATCH_.named(x.text, homes[p], leads); if (id) (said[p] = said[p] || []).push({ at: x.at, id: id }); });
  var lock = LockService.getScriptLock(), added = [], unsure = [], none = 0, more = 0; if (!lock.tryLock(20000)) return { added: [], nobody: 0, unsure: [], more: 1, linked: linked };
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
  return { added: added, nobody: none, unsure: unsure, more: more, linked: linked };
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

/** The leads by phone number, and the offers that went out. */
function catchBook_(ss) {
  var sh = ss.getSheetByName('Leads'), n = sh.getLastRow() - 1, v = {}, homes = {}, leads = [], osh = ss.getSheetByName('Offers'), on = osh ? osh.getLastRow() - 1 : 0;
  ['Lead ID', 'Agent Phone', 'Extra Phones', 'Address', 'City', 'Status', 'Agent Name', 'Agent Email', 'Extra Emails'].forEach(function (c) { v[c] = sh.getRange(2, c === 'Lead ID' ? 1 : col_(c), n, 1).getValues(); });
  for (var i = 0; i < n; i++) {
    var t = function (c) { return String(v[c][i][0] || ''); }, l = { id: normId_(t('Lead ID')), address: t('Address'), city: t('City'), status: t('Status'), name: t('Agent Name'), mails: (t('Agent Email') + ',' + t('Extra Emails')).toLowerCase().split(/[,;\s]+/).filter(String) }; leads.push(l);
    (t('Agent Phone') + ',' + t('Extra Phones')).split(/[,;\/]| or /).forEach(function (p) { p = CATCH_.ten(p); if (p.length === 10 && (homes[p] = homes[p] || []).indexOf(l) < 0) homes[p].push(l); });
  }
  return { homes: homes, leads: leads, offers: on < 1 ? [] : osh.getRange(2, 1, on, 4).getValues().map(function (o) { return { at: +new Date(o[0]), id: normId_(o[1]), to: String(o[3]) }; }) };
}

/** Agents who text from another number (Leo, Dec 28 2026). A sure match goes on the lead as an extra phone, and then its calls and texts follow.
    An unsure one goes in the bell as "Who is this?", once, and he picks the home. */
function catchStrangers_(ss, sh, items, book, days, look) {
  var chats = {}, out = { sure: [], ask: [] }, now = Date.now(); items.forEach(function (x) { var p = CATCH_.ten(x.phone); if (!book.homes[p]) (chats[p] = chats[p] || []).push(x); });
  var ps = Object.keys(chats).filter(function (p) { return chats[p].some(function (x) { return x.type === 'Text'; }); }); if (!ps.length) return out;
  if (days < 14) items = quoItems_(14);
  var asked = String(props_().getProperty('CATCH_ASKED') || ''), t1804 = null;
  ps.forEach(function (p) {
    var chat = items.filter(function (x) { return CATCH_.ten(x.phone) === p; }), w = CATCH_.who(p, chat, items, book); if (!w) return;
    var home = function (id) { return book.leads.filter(function (l) { return l.id === id; })[0]; };
    if (w.sure) { w.sure.forEach(function (id) { out.sure.push(p + ' | ' + home(id).address + ' | ' + w.why); if (!look) linkPhone_(ss, sh, id, p, w.why); (book.homes[p] = book.homes[p] || []).push(home(id)); }); return; }
    var last = chat.filter(function (x) { return x.type === 'Text' && x.dir === 'incoming'; }).pop(); if (!last || last.at < now - 3 * 864e5 || asked.indexOf(p) >= 0) return;
    t1804 = t1804 || qlTracker_(); if (t1804[p]) return;
    out.ask.push(p + ' | ' + last.text.slice(0, 60) + ' | ' + w.maybe.map(function (m) { return home(m.id).address + ' (' + m.why + ')'; }).join(', ')); if (look) return;
    asked = (p + ',' + asked).slice(0, 4000); props_().setProperty('CATCH_ASKED', asked);
    addNote_(ss, w.maybe[0] ? w.maybe[0].id : '', 'Unknown number', '(' + p.slice(0, 3) + ') ' + p.slice(3, 6) + '-' + p.slice(6), 'Who is this?', last.text);
  });
  return out;
}
function linkPhone_(ss, sh, id, p, why) {
  var r = findRow_(sh, id); if (r < 0) return false;
  var c = sh.getRange(r, col_('Extra Phones')), cur = String(c.getValue() || ''), all = cur + ',' + sh.getRange(r, col_('Agent Phone')).getValue(), show = p.slice(0, 3) + '-' + p.slice(3, 6) + '-' + p.slice(6);
  if (all.split(/[,;\/]| or /).some(function (x) { return CATCH_.ten(x) === p; })) return true;
  c.setValue("'" + (cur ? cur + ', ' : '') + show); bumpVer_();
  logActivity_(ss, id, sh.getRange(r, col_('Address')).getValue(), 'Contact', 'Extra phone added: ' + show + ' (' + why + ')');
  return true;
}
/** For the "Who is this?" window: what they wrote, and the homes it can be. */
function whoIs(k, phone) {
  checkKey_(k);
  var p = CATCH_.ten(phone), ss = getSpreadsheet_(false), items = quoItems_(14), book = catchBook_(ss), chat = items.filter(function (x) { return CATCH_.ten(x.phone) === p; }), on = book.homes[p], w = on ? null : CATCH_.who(p, chat, items, book);
  var ids = on ? [] : !w ? [] : w.sure ? w.sure.map(function (id) { return { id: id, why: w.why }; }) : w.maybe;
  return { on: on ? on[0].address : '', chat: chat.slice(-6).map(function (x) { return { at: x.at, dir: x.dir, text: x.type === 'Text' ? x.text.slice(0, 300) : 'Call' + (x.seconds ? ', ' + Math.max(1, Math.round(x.seconds / 60)) + ' min' : '') }; }),
    homes: ids.map(function (m) { var l = book.leads.filter(function (l) { return l.id === m.id; })[0]; return { id: l.id, address: l.address, city: l.city, name: l.name, why: m.why }; }) };
}
/** He picked the home for a number. */
function linkNumber(k, id, phone) {
  checkKey_(k);
  var p = CATCH_.ten(phone), ss = getSpreadsheet_(false), lock = LockService.getScriptLock(); if (!/^[2-9]\d{9}$/.test(p)) throw new Error('That is not a phone number');
  if (!lock.tryLock(20000)) throw new Error('The CRM is busy, try again in a moment');
  try { if (!linkPhone_(ss, ss.getSheetByName('Leads'), normId_(id), p, 'you picked this home')) throw new Error('This lead is not in the CRM any more'); SpreadsheetApp.flush(); } finally { lock.releaseLock(); }
  CacheService.getScriptCache().remove('CATCH_NOBODY');
  return catchUpQuo_(14, true).added.length;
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
