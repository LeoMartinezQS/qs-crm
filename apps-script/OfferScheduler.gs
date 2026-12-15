/**
 * QuickSell Offer Scheduler (free). A small separate Google Apps Script web app with its own Google Sheet.
 *
 *  - The CRM's "Schedule send" button saves the finished offer email here with the time it should go out.
 *  - Every 5 minutes a trigger checks for offers that are due and sends each one through the CRM's own
 *    "sendOffer" (the same thing the "Send offer" button does). So the email goes out from the same Gmail
 *    account, with the same signature, and the CRM logs it and sets the lead to Offer Sent exactly as today.
 *  - Nothing is sent unless Leo scheduled it in the CRM. An offer that is more than LATE_LIMIT_HOURS late
 *    (for example Google was down) is NOT sent; it is marked "missed" so Leo can decide.
 *  - Each offer is sent at most once: it is marked "sending" before the CRM is called, and a failed send is
 *    never retried by itself.
 *
 * Setup: see apps-script/README.md ("Offer schedule send").
 * Script properties: OS_KEY (required, any long random text). CRM_API and CRM_KEY are saved for you
 * when you press "Save and test" in CRM Settings.
 */

var OFFER_COLS = ['id', 'lead_id', 'address', 'to', 'cc', 'subject', 'send_at', 'send_at_text', 'status',
  'amount', 'summary', 'html', 'created', 'sent_at', 'error'];
var LATE_LIMIT_HOURS = 6;

/* ------------------------------------------------------------------ web entry */
function doPost(e) {
  var out;
  try {
    var req = JSON.parse(e.postData.contents || '{}');
    var key = PropertiesService.getScriptProperties().getProperty('OS_KEY');
    if (!key || req.k !== key) throw new Error('Access denied');
    var fns = { ping: ping, connect: connect, scheduleOffer: scheduleOffer, listOffers: listOffers,
      cancelOffer: cancelOffer, rescheduleOffer: rescheduleOffer, sendOfferNow: sendOfferNow };
    if (!fns[req.fn]) throw new Error('Unknown function ' + req.fn);
    out = { ok: true, data: fns[req.fn].apply(null, req.args || []) };
  } catch (err) {
    out = { ok: false, error: String(err && err.message || err) };
  }
  return ContentService.createTextOutput(JSON.stringify(out)).setMimeType(ContentService.MimeType.JSON);
}
function doGet() { return ContentService.createTextOutput('QuickSell Offer Scheduler is running.'); }

/* ------------------------------------------------------------------ sheet helpers */
function book_() {
  var p = PropertiesService.getScriptProperties(), id = p.getProperty('SHEET_ID'), ss;
  if (id) { try { ss = SpreadsheetApp.openById(id); } catch (e) { ss = null; } }
  if (!ss) { ss = SpreadsheetApp.create('QuickSell Offer Scheduler'); p.setProperty('SHEET_ID', ss.getId()); }
  return ss;
}
function tab_() {
  var ss = book_(), sh = ss.getSheetByName('Scheduled');
  if (!sh) { sh = ss.insertSheet('Scheduled'); sh.appendRow(OFFER_COLS); sh.setFrozenRows(1); }
  return sh;
}
function rows_(sh) {
  var v = sh.getDataRange().getValues(), h = v.shift();
  return v.map(function (r, i) { var o = { _row: i + 2 }; h.forEach(function (k, j) { o[k] = r[j]; }); return o; });
}
function set_(sh, row, fields) {
  var h = sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0];
  Object.keys(fields).forEach(function (k) { var c = h.indexOf(k); if (c >= 0) sh.getRange(row, c + 1).setValue(fields[k]); });
}
function find_(sh, id) {
  var r = rows_(sh).filter(function (x) { return String(x.id) === String(id); })[0];
  if (!r) throw new Error('That scheduled offer was not found');
  return r;
}
function lock_() { var l = LockService.getScriptLock(); l.waitLock(30000); return l; }
function now_() { return Date.now(); }
function public_(r) {
  return { id: String(r.id), lead_id: String(r.lead_id), address: r.address, to: r.to, cc: r.cc, subject: r.subject,
    send_at: Number(r.send_at), status: r.status, amount: r.amount, summary: r.summary,
    created: Number(r.created) || '', sent_at: Number(r.sent_at) || '', error: r.error };
}

/* ------------------------------------------------------------------ API */
function ping() {
  var p = PropertiesService.getScriptProperties();
  return { sheet: book_().getUrl(), crm: !!(p.getProperty('CRM_API') && p.getProperty('CRM_KEY')), trigger: hasTrigger_() };
}

/** Called by CRM Settings "Save and test": stores the CRM link + key, checks them, and turns on the 5-minute check. */
function connect(crmApi, crmKey) {
  if (!/^https:\/\/script\.google\.com\/macros\/s\/[\w-]+\/exec$/.test(String(crmApi || ''))) throw new Error('CRM link looks wrong');
  if (!crmKey) throw new Error('CRM key missing');
  crmCall_('getNotes', [], crmApi, crmKey);   // read-only call: proves the link and key work, sends nothing
  var p = PropertiesService.getScriptProperties();
  p.setProperty('CRM_API', crmApi); p.setProperty('CRM_KEY', crmKey);
  ensureTrigger_();
  return ping();
}

/** o = {lead_id, address, to, cc, subject, html, amount, summary, send_at (ms since 1970, UTC)} */
function scheduleOffer(o) {
  o = o || {};
  if (!o.lead_id) throw new Error('Lead missing');
  if (!/@/.test(String(o.to || ''))) throw new Error('Add the agent email first');
  if (!String(o.subject || '').trim()) throw new Error('Subject is empty');
  if (!String(o.html || '').trim()) throw new Error('Email is empty');
  var at = Number(o.send_at);
  if (!at || at < now_() + 60 * 1000) throw new Error('Pick a time at least 1 minute from now');
  if (at > now_() + 60 * 24 * 3600 * 1000) throw new Error('Pick a time within the next 60 days');
  var p = PropertiesService.getScriptProperties();
  if (!p.getProperty('CRM_API') || !p.getProperty('CRM_KEY')) throw new Error('Offer Scheduler is not connected to the CRM yet (Settings, Save and test)');
  var l = lock_();
  try {
    var sh = tab_(), id = 'S' + now_().toString(36) + Math.floor(Math.random() * 1296).toString(36);
    var row = {};
    row.id = id; row.lead_id = String(o.lead_id); row.address = String(o.address || ''); row.to = String(o.to).trim();
    row.cc = String(o.cc || '').trim(); row.subject = String(o.subject).trim(); row.send_at = at;
    row.send_at_text = new Date(at).toISOString(); row.status = 'scheduled'; row.amount = o.amount || '';
    row.summary = String(o.summary || ''); row.html = String(o.html); row.created = now_(); row.sent_at = ''; row.error = '';
    sh.appendRow(OFFER_COLS.map(function (c) { return row[c]; }));
    ensureTrigger_();
    return public_(row);
  } finally { l.releaseLock(); }
}

/** All offers, newest send time first. leadId optional. Includes recent history (last 30 days). */
function listOffers(leadId) {
  var cut = now_() - 30 * 24 * 3600 * 1000;
  return rows_(tab_()).filter(function (r) {
    return r.id && (!leadId || String(r.lead_id) === String(leadId)) && (r.status === 'scheduled' || Number(r.send_at) >= cut);
  }).map(public_).sort(function (a, b) { return a.send_at - b.send_at; });
}

function cancelOffer(id) {
  var l = lock_();
  try {
    var sh = tab_(), r = find_(sh, id);
    if (r.status !== 'scheduled' && r.status !== 'missed' && r.status !== 'failed') throw new Error('This offer is already ' + r.status);
    set_(sh, r._row, { status: 'cancelled' });
    r.status = 'cancelled'; return public_(r);
  } finally { l.releaseLock(); }
}

function rescheduleOffer(id, sendAt) {
  var at = Number(sendAt);
  if (!at || at < now_() + 60 * 1000) throw new Error('Pick a time at least 1 minute from now');
  var l = lock_();
  try {
    var sh = tab_(), r = find_(sh, id);
    if (r.status === 'sent' || r.status === 'sending') throw new Error('This offer is already ' + r.status);
    set_(sh, r._row, { send_at: at, send_at_text: new Date(at).toISOString(), status: 'scheduled', error: '' });
    r.send_at = at; r.status = 'scheduled'; r.error = ''; return public_(r);
  } finally { l.releaseLock(); }
}

/** Leo pressed "Send now" on a scheduled, missed or failed offer. */
function sendOfferNow(id) {
  var l = lock_();
  try {
    var sh = tab_(), r = find_(sh, id);
    if (r.status === 'sent' || r.status === 'sending') throw new Error('This offer is already ' + r.status);
    if (r.status === 'cancelled') throw new Error('This offer was cancelled');
    return public_(send_(sh, r));
  } finally { l.releaseLock(); }
}

/* ------------------------------------------------------------------ the 5-minute check */
function processDueOffers() {
  var l = LockService.getScriptLock();
  if (!l.tryLock(10000)) return { skipped: 'busy' };
  var done = { sent: 0, failed: 0, missed: 0 };
  try {
    var sh = tab_(), t = now_();
    rows_(sh).forEach(function (r) {
      if (r.status !== 'scheduled' || Number(r.send_at) > t) return;
      if (t - Number(r.send_at) > LATE_LIMIT_HOURS * 3600 * 1000) {
        set_(sh, r._row, { status: 'missed', error: 'Not sent: the check ran more than ' + LATE_LIMIT_HOURS + ' hours late. Press Send now or pick a new time.' });
        done.missed++; return;
      }
      var x = send_(sh, r);
      done[x.status === 'sent' ? 'sent' : 'failed']++;
    });
  } finally { l.releaseLock(); }
  return done;
}

function send_(sh, r) {
  set_(sh, r._row, { status: 'sending', error: '' });
  if (typeof SpreadsheetApp.flush === 'function') SpreadsheetApp.flush();
  try {
    crmCall_('sendOffer', [r.lead_id, { to: r.to, cc: r.cc, subject: r.subject, html: r.html, amount: r.amount, summary: r.summary }]);
    r.status = 'sent'; r.sent_at = now_(); r.error = '';
    set_(sh, r._row, { status: 'sent', sent_at: r.sent_at });
  } catch (e) {
    r.status = 'failed'; r.error = String(e && e.message || e);
    set_(sh, r._row, { status: 'failed', error: r.error });
  }
  return r;
}

/* ------------------------------------------------------------------ CRM + trigger helpers */
function crmCall_(fn, args, api, key) {
  var p = PropertiesService.getScriptProperties();
  api = api || p.getProperty('CRM_API'); key = key || p.getProperty('CRM_KEY');
  if (!api || !key) throw new Error('Not connected to the CRM');
  var res = UrlFetchApp.fetch(api, { method: 'post', contentType: 'text/plain;charset=utf-8',
    payload: JSON.stringify({ k: key, fn: fn, args: args }), muteHttpExceptions: true, followRedirects: true });
  var code = res.getResponseCode(), j;
  if (code !== 200) throw new Error('CRM error ' + code);
  try { j = JSON.parse(res.getContentText()); } catch (e) { throw new Error('CRM gave an answer that is not JSON'); }
  if (!j.ok) throw new Error(j.error || 'CRM refused');
  return j.data;
}
function hasTrigger_() {
  return ScriptApp.getProjectTriggers().some(function (t) { return t.getHandlerFunction() === 'processDueOffers'; });
}
function ensureTrigger_() {
  if (!hasTrigger_()) ScriptApp.newTrigger('processDueOffers').timeBased().everyMinutes(5).create();
}
/** Run once from the editor if you prefer (Run > setup). "Save and test" in the CRM does the same. */
function setup() { ensureTrigger_(); return ping(); }

if (typeof module !== 'undefined') module.exports = { OFFER_COLS: OFFER_COLS, LATE_LIMIT_HOURS: LATE_LIMIT_HOURS };
