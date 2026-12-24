/**
 * Call recorder (Dec 23, 2026). To be added to the CRM backend Apps Script ("QuickSell Homes CRM").
 *
 * 1. Paste everything in this file into the backend.
 * 2. doPost fns: add  callNow: callNow, callBook: callBook, callNames: callNames, callLog: callLog, saveCallSummary: saveCallSummary, callSummaries: callSummaries, editCallSummary: editCallSummary, decideCallSummary: decideCallSummary
 * 3. quoHook_: right after the line that puts CALL_STATE in the cache, add
 *      try { callNote_(ev, map[type]); } catch (err2) {}
 * 4. quoHook_: answer with HtmlService.createHtmlOutput('ok') instead of ContentService.createTextOutput('ok'). ContentService
 *    answers with a redirect. Quo counts that as a failure and after enough of them switches the connection off.
 *    connectQuo: where the webhook is found, switch it on again when its status is not "enabled":
 *      if (mine && mine.status !== 'enabled') { quoApi_('patch', '/webhooks/' + mine.id, { status: 'enabled' }); return 'Quo had switched off the connection. It is on again'; }
 * 5. Deploy > Manage deployments > edit the current web app > Version: New version > Deploy (same /exec link).
 *
 * The recorder on the computer asks callNow who a Quo call is with, and sends the short summary with saveCallSummary.
 * Sound and transcripts never come here. A summary goes on the timeline by itself when the recorder is sure which lead it is
 * (auto: true). Any other one waits in the "Call Summaries" tab until Add to timeline is pressed. It is added once. Nothing that
 * is already on a lead is changed: a follow-up date is only filled in when there is none, or when the old one has passed.
 */
var CALL_COLS = ['When', 'Call ID', 'Status', 'Lead ID', 'Address', 'Phone', 'Name', 'Who', 'Seconds', 'Recording OK', 'Main point', 'Summary', 'Next step', 'Label', 'Facts', 'Decided', 'Full summary', 'Follow up'];
var CALL_DECIDED = CALL_COLS.indexOf('Decided') + 1;

/** Remembers who the Quo call going on now is with, and which leads have that number. at = when it started, if known. */
function callNote_(ev, state, at) {
  if (!state) return;
  var d = ev.data || {}, res = d.resource || {}, phone = (((d.context || {}).participants || {}).external || [])[0], id = String(res.id || '');
  if (!id) return;
  var cache = CacheService.getScriptCache(), was = JSON.parse(cache.get('CALL_NOW') || 'null');
  if (was && was.id !== id && state === 'ended') return; // an older call ending does not hide the one going on
  var now = was && was.id === id ? was : { id: id, at: at || Date.now(), phone: String(phone || ''), others: ((d.context || {}).participants || {}).external || [], direction: String(res.direction || ''), leads: null };
  if (now.state === 'ended') return; // Quo sometimes tells things in the wrong order
  now.state = state;
  cache.put('CALL_NOW', JSON.stringify(now), 21600); // first the number, the leads take a second longer
  if (now.leads) return;
  now.leads = leadsByPhone_(getSpreadsheet_(false).getSheetByName('Leads'), now.phone);
  var last = JSON.parse(cache.get('CALL_NOW') || 'null');
  if (!last || last.id !== id) return;
  last.leads = now.leads;
  cache.put('CALL_NOW', JSON.stringify(last), 21600);
}
/** Every lead with this number, not only the first. An agent often has more than one listing. */
function leadsByPhone_(sh, phone) {
  var want = String(phone || '').replace(/\D/g, '').slice(-10), n = sh.getLastRow() - 1, out = [];
  if (want.length < 10 || n < 1) return out;
  var a = sh.getRange(2, col_('Agent Phone'), n, 1).getValues(), b = sh.getRange(2, col_('Extra Phones'), n, 1).getValues();
  for (var i = 0; i < n && out.length < 12; i++) {
    var has = phonesIn_(a[i][0] + ',' + b[i][0]).indexOf(want) >= 0;
    if (!has) continue;
    var v = function (c) { return String(sh.getRange(i + 2, col_(c)).getValue() || ''); };
    if (['Dead', 'Closed'].indexOf(v('Status')) >= 0) continue;
    out.push({ id: normId_(sh.getRange(i + 2, 1).getValue()), address: v('Address'), city: v('City'), state: v('State'), name: v('Agent Name') });
  }
  return out;
}
/** Read only. Every number on an open lead with its homes, so the recorder knows at once who a call is with: {'3305550142': [{id, address, city, state, name}]}. */
function callBook(k) {
  checkKey_(k);
  var sh = getSpreadsheet_(false).getSheetByName('Leads'), n = sh.getLastRow() - 1, out = {};
  if (n < 1) return out;
  var c = {}; ['Agent Phone', 'Extra Phones', 'Status', 'Address', 'City', 'State', 'Agent Name'].forEach(function (x) { c[x] = sh.getRange(2, col_(x), n, 1).getValues(); });
  var ids = sh.getRange(2, 1, n, 1).getValues();
  for (var i = 0; i < n; i++) {
    if (['Dead', 'Closed'].indexOf(String(c.Status[i][0])) >= 0) continue;
    phonesIn_(c['Agent Phone'][i][0] + ',' + c['Extra Phones'][i][0]).forEach(function (p, j, all) {
      if (p.length !== 10 || all.indexOf(p) !== j) return;
      var l = out[p] = out[p] || [];
      if (l.length < 12) l.push({ id: normId_(ids[i][0]), address: String(c.Address[i][0] || ''), city: String(c.City[i][0] || ''), state: String(c.State[i][0] || ''), name: String(c['Agent Name'][i][0] || '') });
    });
  }
  return out;
}
/** Read only. Every contact in Quo that has a name, with its numbers: {'QS 123 Sample Ave': ['3305550142']}. Quo's call card shows the name and not the number.
 *  Quo's search gives the newest 50 and has no next page, so every round asks for contacts made up to the oldest one so far. */
function callNames(k) {
  checkKey_(k);
  var out = {}, before = '', seen = {};
  for (var page = 0; page < 100; page++) {
    var a = quoApi_('get', '/contacts/search?limit=50&include=properties&createdAt%5B' + (before ? 'lte%5D=' + encodeURIComponent(before) : 'gte%5D=2015-01-01T00%3A00%3A00.000Z')).data || [], fresh = 0;
    a.forEach(function (c) {
      if (seen[c.id]) return;
      seen[c.id] = 1; fresh++;
      if (!before || c.createdAt < before) before = c.createdAt;
      var name = [c.firstName, c.lastName].filter(function (x) { return x; }).join(' ').trim(); if (!name) return;
      (c.properties || []).forEach(function (p) {
        if (p.type !== 'phone-number' || !p.value) return;
        var us = usPhone_(p.value), n = us && !/^\s*\+(?!1)/.test(p.value) ? us.slice(2) : String(p.value), l = out[name] = out[name] || [];
        if (l.indexOf(n) < 0) l.push(n);
      });
    });
    if (a.length < 50 || !fresh) break;
  }
  return out;
}
function phonesIn_(t) { return String(t).split(/[,;\/]| or /).map(function (p) { return p.replace(/\s*(?:ext|x)\.?\s*\d+\s*$/i, '').replace(/\D/g, '').slice(-10); }); }
/** Read only. The Quo call going on now, or the last one. leads is null while they are being looked up. */
function callNow(k) {
  checkKey_(k);
  var cache = CacheService.getScriptCache(), read = function () { return JSON.parse(cache.get('CALL_NOW') || 'null'); }, was = read();
  var asked = cache.get('CALL_ASKED') === (was && was.id);
  if (was && was.state !== 'ended' && !asked && Date.now() - was.at < 20000) return was;
  try { callAsk_(cache, was); } catch (e) {}
  return read();
}
/** When Quo did not tell the CRM about a call, this looks in Quo itself. At most once in 2 seconds. */
function callAsk_(cache, was) {
  if (cache.get('CALL_ASK_WAIT')) return;
  cache.put('CALL_ASK_WAIT', '1', 2);
  var c = (quoApi_('get', '/calls?limit=1&createdAt%5Bgte%5D=' + encodeURIComponent(new Date(Date.now() - 4 * 3600e3).toISOString())).data || [])[0];
  if (!c || !c.id) return;
  var state = c.completedAt ? 'ended' : { queued: 'ringing', initiated: 'ringing', ringing: 'ringing', 'in-progress': 'live' }[c.status] || 'ended';
  var mine = cache.get('QUO_MINE');
  if (!mine) { mine = quoLines_().map(function (l) { return l.number.replace(/\D/g, '').slice(-10); }).join(','); cache.put('QUO_MINE', mine, 21600); }
  var ext = callOthers_(c, mine.split(','));
  if (was && was.id === c.id && was.state === state) {
    if (JSON.stringify(ext) !== JSON.stringify(was.others)) { was.others = ext; cache.put('CALL_NOW', JSON.stringify(was), 21600); } // somebody joined
    return;
  }
  cache.put('CALL_ASKED', String(c.id), 21600);
  callNote_({ data: { resource: { id: c.id, direction: c.direction }, context: { participants: { external: ext } } } }, state, Date.parse(c.createdAt) || 0);
}

/** The numbers on a call that are not yours. */
function callOthers_(c, mine) {
  return [].concat(c.participants || []).map(function (p) { return String(p && p.phoneNumber || p || ''); }).filter(function (p) { return p && mine.indexOf(p.replace(/\D/g, '').slice(-10)) < 0; });
}
/** Read only. Quo's own list of calls since then (milliseconds), at most 500, so the recorder can find calls without a recording. */
function callLog(k, since) {
  checkKey_(k);
  var lines = quoLines_(), mine = lines.map(function (l) { return l.number.replace(/\D/g, '').slice(-10); }), out = [], after = '', ms = function (t) { return t ? Date.parse(t) || 0 : 0; };
  for (var page = 0; page < 10; page++) {
    var r = quoApi_('get', '/calls?limit=50&createdAt%5Bgte%5D=' + encodeURIComponent(new Date(Number(since) || Date.now() - 864e5).toISOString()) + (after ? '&after=' + encodeURIComponent(after) : ''));
    (r.data || []).forEach(function (c) {
      var line = lines.filter(function (l) { return l.id === String(c.phoneNumberId); })[0];
      out.push({ id: String(c.id), direction: String(c.direction || ''), mine: line ? line.number : '', phone: callOthers_(c, mine)[0] || '', at: ms(c.createdAt), answered: ms(c.answeredAt), ended: ms(c.completedAt), seconds: Number(c.duration) || 0 });
    });
    after = r.nextCursor; if (!after) break;
  }
  return out;
}

function callSheet_(ss) {
  var sh = sheetOf_(ss, 'Call Summaries', CALL_COLS), last = CALL_COLS.length;
  if (sh.getRange(1, last).getValue() !== CALL_COLS[last - 1]) sh.getRange(1, 1, 1, last).setValues([CALL_COLS]); // a sheet from before the full summary
  return sh;
}
function callRow_(sh, id) {
  id = String(id || '');
  if (!/^\d{8}-\d{6}(-\d+)?$/.test(id)) throw new Error('Not a call');
  var n = sh.getLastRow() - 1; if (n < 1) return -1;
  var ids = sh.getRange(2, 2, n, 1).getValues();
  for (var i = n - 1; i >= 0; i--) if (String(ids[i][0]) === id) return i + 2;
  return -1;
}
/* A text that starts with = + - @ would become a formula in the Sheet. */
function callCell_(v, max) { v = String(v === null || v === undefined ? '' : v).slice(0, max); return /^[=+\-@']/.test(v) || /^[\d\s.,\/:-]+$/.test(v) && v ? "'" + v : v; }
function callLock_(f) {
  var lock = LockService.getScriptLock(); lock.waitLock(20000);
  try { return f(getSpreadsheet_(false)); } finally { SpreadsheetApp.flush(); lock.releaseLock(); }
}
function callRead_(v) {
  var o = {}; ['when', 'id', 'status', 'leadId', 'address', 'phone', 'name', 'who', 'seconds', 'consent', 'main', 'summary', 'next', 'label', 'facts'].forEach(function (c, i) { o[c] = c === 'when' ? new Date(v[i]).getTime() : c === 'seconds' ? Number(v[i]) || 0 : String(v[i]); });
  o.sections = callSections_(v[16]); o.follow = v[17] instanceof Date ? Utilities.formatDate(v[17], TZ, 'yyyy-MM-dd') : String(v[17] || '');
  o.facts = o.facts ? o.facts.split('\n') : []; o.leadId = o.leadId ? normId_(o.leadId) : '';
  return o;
}

/* The full summary: [[heading, text], ...]. */
function callSections_(t) { try { var a = JSON.parse(String(t || '[]')); return Array.isArray(a) ? a.filter(function (x) { return Array.isArray(x) && x[1]; }).map(function (x) { return [String(x[0]), String(x[1])]; }) : []; } catch (e) { return []; } }
function callFollow_(t) { t = String(t || ''); return /^\d{4}-\d{2}-\d{2}$/.test(t) ? t : ''; }

/** From the recorder. The same call again only updates a summary that still waits; it never makes a second one. */
function saveCallSummary(k, o) {
  checkKey_(k);
  var saved = callLock_(function (ss) {
    var sh = callSheet_(ss), r = callRow_(sh, o && o.id), status = r > 0 ? String(sh.getRange(r, 3).getValue()) : 'waiting';
    if (status !== 'waiting') return { status: status };
    var v = [new Date(Number(o.at) || Date.now()), "'" + o.id, 'waiting', callCell_(o.leadId, 60), callCell_(o.address, 250), callCell_(o.phone, 30), callCell_(o.name, 100), callCell_(o.who, 10), Math.round(Number(o.seconds) || 0), callCell_(o.consent, 10),
      callCell_(o.main, 200), callCell_(o.summary, 3000), callCell_(o.next, 500), callCell_(o.label, 10), callCell_((o.facts || []).slice(0, 6).join('\n'), 1500), '',
      JSON.stringify((o.sections || []).slice(0, 12).map(function (x) { return [String(x[0]).slice(0, 40), String(x[1]).slice(0, 1200)]; })), callFollow_(o.follow)];
    sh.getRange(r > 0 ? r : sh.getLastRow() + 1, 1, 1, v.length).setValues([v]);
    return { status: 'waiting' };
  });
  if (saved.status !== 'waiting' || !o.auto || !o.leadId) return saved;
  try { decideCallSummary(k, o.id, 'add', o.leadId); return { status: 'added' }; } catch (e) { return { status: 'waiting', why: String(e.message || e) }; } // it waits for the button
}
/** Read only. The newest 300 summaries, without deleted ones. */
function callSummaries(k) {
  checkKey_(k);
  var sh = getSpreadsheet_(false).getSheetByName('Call Summaries'); if (!sh) return [];
  var n = Math.min(300, sh.getLastRow() - 1); if (n < 1) return [];
  return sh.getRange(sh.getLastRow() - n + 1, 1, n, CALL_COLS.length).getValues().map(function (v) { return callRead_(v); }).filter(function (c) { return c.status !== 'deleted'; }).reverse();
}
/** Changes a summary that still waits. */
function editCallSummary(k, id, o) {
  checkKey_(k);
  return callLock_(function (ss) {
    var sh = callSheet_(ss), r = callRow_(sh, id); if (r < 0) throw new Error('That summary is not in the CRM yet');
    if (sh.getRange(r, 3).getValue() !== 'waiting') throw new Error('That summary is already on the timeline');
    var where = { leadId: ['Lead ID', 60], address: ['Address', 250], name: ['Name', 100], summary: ['Summary', 3000], next: ['Next step', 500], label: ['Label', 10] };
    for (var f in where) if (o && f in o) sh.getRange(r, CALL_COLS.indexOf(where[f][0]) + 1).setValue(callCell_(o[f], where[f][1]));
    return callRead_(sh.getRange(r, 1, 1, CALL_COLS.length).getValues()[0]);
  });
}
/** what = 'add' puts it on the lead's timeline, once. what = 'delete' clears it. Only called when a button is pressed. */
function decideCallSummary(k, id, what, leadId) {
  checkKey_(k);
  var lead = callLock_(function (ss) {
    var sh = callSheet_(ss), r = callRow_(sh, id); if (r < 0) throw new Error('That summary is not in the CRM yet');
    var c = callRead_(sh.getRange(r, 1, 1, CALL_COLS.length).getValues()[0]);
    if (what === 'delete') {
      if (c.status === 'waiting') { sh.getRange(r, 5, 1, CALL_DECIDED - 5).setValues([['', '', '', '', '', '', '', '', '', '', '']]); sh.getRange(r, CALL_DECIDED + 1, 1, 2).setValues([['', '']]); }
      sh.getRange(r, 3).setValue(c.status === 'added' ? 'added' : 'deleted'); sh.getRange(r, CALL_DECIDED).setValue(new Date());
      return null;
    }
    if (what !== 'add') throw new Error('Unknown action');
    if (c.status === 'added') return c.leadId;
    if (c.status !== 'waiting') throw new Error('That summary was deleted');
    var leads = ss.getSheetByName('Leads'), lr = findRow_(leads, leadId); if (!leadId || lr < 0) throw new Error('Lead not found');
    var real = leads.getRange(lr, 1).getValue(), mark = '(recording ' + c.id + ')';
    /* If Google stopped halfway the last time, the note is already there and only the status is missing. */
    var acts = ss.getSheetByName('Activity'), n = Math.min(1500, acts.getLastRow() - 1);
    var there = n > 0 && acts.getRange(acts.getLastRow() - n + 1, 5, n, 1).getValues().some(function (x) { return String(x[0]).indexOf(mark) >= 0; });
    if (!there) {
      var when = Utilities.formatDate(new Date(c.when), TZ, 'MMM d, h:mm a');
      if (c.follow) {
        var today = Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd'), cell = leads.getRange(lr, col_('Follow Up')), had = cell.getValue();
        had = had instanceof Date ? Utilities.formatDate(had, TZ, 'yyyy-MM-dd') : String(had || '');
        if (c.follow >= today && (!had || had < today)) cell.setValue(c.follow);
      }
      if (c.sections.length) activity_(ss, leads, lr, real, 'Note', 'Call summary, ' + when + (c.name ? ', ' + c.name : '') + '\n' + c.summary + '\n' + c.sections.map(function (x) { return x[0] + ': ' + x[1].replace(/\n/g, ' '); }).join('\n') + '\n' + mark);
      else activity_(ss, leads, lr, real, 'Note', 'Call summary, ' + when + (c.name ? ', ' + c.name : '') + ': ' + c.summary + (c.next ? ' Next: ' + c.next : '') + (c.facts.length ? ' Facts: ' + c.facts.join('; ') + '.' : '') + ' ' + mark);
    }
    sh.getRange(r, 3, 1, 2).setValues([['added', real]]); sh.getRange(r, CALL_DECIDED).setValue(new Date());
    return real;
  });
  return lead ? getLead_(lead) : null;
}
