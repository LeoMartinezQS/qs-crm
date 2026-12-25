/**
 * Texts to listing agents through Quo (Dec 23, 2026). To be added to the CRM backend Apps Script ("QuickSell Homes CRM").
 *
 * 1. Paste everything in this file into the backend.
 * 2. doPost fns: add  textSetup: textSetup, saveTextTemplates: saveTextTemplates, sendText: sendText
 * 3. logQuoEvent_: replace the line that starts with  var ss = getSpreadsheet_(false), sh = ss.getSheetByName('Leads'), r = findLeadByPhone_  by
 *      var ss = getSpreadsheet_(false), sh = ss.getSheetByName('Leads');
 *      if (type !== 'call.completed' && textSeen_(ss, res.id)) return;
 *      var r = res.direction === 'incoming' ? textedRow_(ss, sh, phone) : -1;
 *      if (r < 0) r = findLeadByPhone_(sh, phone);
 *    and, right after its last  activity_(ss, sh, r, id, kind, text);  add
 *      if (kind === 'Text') textSave_(ss, id, phone, res.id, res.direction, res.text, 'Quo');
 * 4. Deploy > Manage deployments > edit the current web app > Version: New version > Deploy (same /exec link).
 *
 * Scheduled texts (Dec 25, 2026), an update of the same file: paste it over the older texting code, add to doPost fns
 *   scheduleText: scheduleText, scheduledTexts: scheduledTexts, cancelText: cancelText, moveText: moveText
 * and deploy a new version. The first scheduled text turns on a check that runs every 5 minutes (sendDueTexts).
 *
 * It uses the Quo key already saved by Settings > Connect Quo. Nothing is sent unless Send text or Schedule text is pressed in the CRM.
 * The "Texts" tab keeps the Quo id of every text, so Quo telling the CRM about one text twice never logs it twice,
 * and a reply from an agent with several listings goes to the lead that was texted last.
 */
var TEXT_COLS = ['When', 'Lead ID', 'Phone', 'Quo ID', 'Direction', 'Text', 'By'], TEXT_MAX = 1600;

function quoApi_(method, path, body) {
  var key = props_().getProperty('QUO_API_KEY');
  if (!key) throw new Error('Quo is not connected. Open Settings > Connect Quo');
  var opt = { method: method, muteHttpExceptions: true, headers: { Authorization: key, 'Quo-Api-Version': '2026-03-30' } };
  if (body) { opt.contentType = 'application/json'; opt.payload = JSON.stringify(body); }
  var r = UrlFetchApp.fetch('https://api.quo.com' + path, opt), code = r.getResponseCode(), j = {};
  try { j = JSON.parse(r.getContentText()); } catch (e) {}
  if (code < 200 || code >= 300) { var err = new Error('Quo said no (' + code + '): ' + String(j.message || j.title || 'unknown error').slice(0, 200)); err.quoCode = code; throw err; }
  return j;
}
function quoLines_() {
  return (quoApi_('get', '/phone-numbers').data || []).map(function (p) { return { id: String(p.id), name: String(p.name || ''), number: String(p.phoneNumber || p.number || '') }; });
}
/** "(330) 555-0100 ext 4" -> "+13305550100". '' when it is not a US number. */
function usPhone_(p) {
  var d = String(p || '').replace(/\s*(?:ext|x)\.?\s*\d+\s*$/i, '').replace(/\D/g, '');
  if (d.length === 10) d = '1' + d;
  return /^1[2-9]\d{9}$/.test(d) ? '+' + d : '';
}

/** Read only: is Quo connected, which numbers can text, and the saved templates (null = use the page's own). */
function textSetup(k) {
  checkKey_(k);
  var t = null;
  try { t = JSON.parse(props_().getProperty('TEXT_TEMPLATES') || 'null'); } catch (e) {}
  return { lines: quoLines_(), templates: t };
}
/** list = [{name, text, under60}] or null to go back to the page's own templates. */
function saveTextTemplates(k, list) {
  checkKey_(k);
  if (list === null) { props_().deleteProperty('TEXT_TEMPLATES'); return null; }
  if (!Array.isArray(list) || !list.length || list.length > 30) throw new Error('Keep between 1 and 30 templates');
  var out = list.map(function (t) {
    var o = { name: String(t && t.name || '').trim().slice(0, 60), text: String(t && t.text || '').trim() };
    if (!o.name || !o.text) throw new Error('Every template needs a name and a text');
    if (o.text.length > TEXT_MAX) throw new Error(o.name + ' is too long');
    if (t.under60) o.under60 = String(t.under60).trim().slice(0, TEXT_MAX);
    return o;
  }), s = JSON.stringify(out);
  if (Utilities.newBlob(s).getBytes().length > 9000) throw new Error('The templates are too long together');
  props_().setProperty('TEXT_TEMPLATES', s);
  return out;
}

/** Everything that must be right before a text can go out or be scheduled. o = {to, from (Quo number id), text} */
function textCheck_(ss, id, o) {
  o = o || {};
  var text = String(o.text || '').trim(), to = usPhone_(o.to), from = String(o.from || '');
  if (!text) throw new Error('The text is empty');
  if (text.length > TEXT_MAX) throw new Error('The text is too long (most is ' + TEXT_MAX + ' letters)');
  if (/\{\w+\}/.test(text)) throw new Error('Fill in ' + text.match(/\{\w+\}/)[0] + ' first');
  if (!to) throw new Error('That is not a US phone number');
  if (!/^PN\w+$/.test(from)) throw new Error('Pick the Quo number to send from');
  var sh = ss.getSheetByName('Leads'), r = findRow_(sh, id);
  if (r < 0) throw new Error('Lead not found: ' + id);
  var saved = [sh.getRange(r, col_('Agent Phone')).getValue(), sh.getRange(r, col_('Extra Phones')).getValue()].join(',').split(/[,;\/]| or /).map(usPhone_);
  if (saved.indexOf(to) < 0) throw new Error('That number is not saved on this lead');
  return { text: text, to: to, from: from };
}

/** Sends one text to a number saved on the lead, then logs it on that lead. */
function sendText(k, id, o) { checkKey_(k); return textOut_(id, o); }
function textOut_(id, o) {
  var ss = getSpreadsheet_(false), c = textCheck_(ss, id, o), text = c.text, to = c.to, from = c.from, sh = ss.getSheetByName('Leads'), r;

  /* The same text to the same number within 10 minutes is a double click or a retry, not a second text. */
  var cache = CacheService.getScriptCache(), lock = LockService.getScriptLock();
  var dup = 'TXT_' + Utilities.base64EncodeWebSafe(Utilities.computeDigest(Utilities.DigestAlgorithm.MD5, to + '|' + text, Utilities.Charset.UTF_8));
  lock.waitLock(20000);
  try { if (cache.get(dup)) throw new Error('This same text was just sent to this number'); cache.put(dup, '1', 600); } finally { lock.releaseLock(); }
  var m;
  try { m = quoApi_('post', '/messages', { content: text, from: from, to: [to] }).data || {}; }
  catch (e) {
    if (e.quoCode && e.quoCode < 500) { cache.remove(dup); throw e; }
    throw new Error('Quo did not confirm this text. Check the chat in Quo before you send it again');
  }

  /* It is out. A logging problem must not look like a failed send, or it would be sent twice. */
  if (m.id) cache.put('QSEEN_' + m.id + '_message.delivered', '1', 21600);
  var logged = false;
  try {
    lock.waitLock(20000);
    try {
      r = findRow_(sh, id);
      textSave_(ss, id, to, m.id, 'outgoing', text, userEmail_());
      activity_(ss, sh, r, normId_(id), 'Text', 'Text sent to ' + to + ': ' + text);
      SpreadsheetApp.flush(); logged = true;
    } finally { lock.releaseLock(); }
  } catch (e) {}
  if (!logged && m.id) cache.remove('QSEEN_' + m.id + '_message.delivered');   // let Quo's own delivery notice log it
  var lead = null; try { lead = getLead_(id); } catch (e) {}
  return { status: String(m.status || 'sent'), logged: logged, lead: lead };
}

function textSave_(ss, id, phone, quoId, dir, text, by) {
  text = String(text || '');
  sheetOf_(ss, 'Texts', TEXT_COLS).appendRow([new Date(), normId_(id), "'" + phone, String(quoId || ''), String(dir || ''), (/^[=+\-@']/.test(text) ? "'" : '') + text, by]);
}
function textRows_(ss) {
  var sh = sheetOf_(ss, 'Texts', TEXT_COLS), n = sh.getLastRow() - 1, s = Math.max(0, n - 2000);
  return n > 0 ? sh.getRange(s + 2, 1, n - s, 5).getValues() : [];
}
function textSeen_(ss, quoId) { return !!quoId && textRows_(ss).some(function (v) { return String(v[3]) === String(quoId); }); }
/** The row of the lead this number was texted about last, or -1. */
function textedRow_(ss, sh, phone) {
  var want = usPhone_(phone), rows = textRows_(ss);
  if (want) for (var i = rows.length - 1; i >= 0; i--) if (rows[i][4] === 'outgoing' && usPhone_(rows[i][2]) === want) return findRow_(sh, rows[i][1]);
  return -1;
}

/* ------------------------------------------------------------------ scheduled texts
   Each text goes out at most once: it is marked "sending" before Quo is called, and a failed one is never tried again by itself.
   One that is more than TEXT_LATE_HOURS late (Google was down) is held as "missed" instead of going out at a wrong time. */
var TSCHED_COLS = ['ID', 'Lead ID', 'Address', 'To', 'From', 'Text', 'Send At', 'Send At (Egypt)', 'Status', 'Created', 'Done At', 'Error'];
var TEXT_LATE_HOURS = 3;

function tsSheet_(ss) { return sheetOf_(ss, 'Scheduled Texts', TSCHED_COLS); }
function tsRows_(sh) {
  var n = sh.getLastRow() - 1;
  return n < 1 ? [] : sh.getRange(2, 1, n, TSCHED_COLS.length).getValues().map(function (v, i) {
    return { row: i + 2, id: String(v[0]), lead_id: String(v[1]), address: String(v[2]), to: usPhone_(v[3]), from: String(v[4]), text: String(v[5]), send_at: Number(v[6]), status: String(v[8]), created: Number(v[9]), done_at: Number(v[10]) || 0, error: String(v[11] || '') };
  });
}
function tsSet_(sh, r, status, error, at) {
  if (at) { sh.getRange(r.row, 7, 1, 2).setValues([[at, tsWhen_(at)]]); r.send_at = at; }
  r.status = status; r.error = error || ''; r.done_at = status === 'scheduled' || status === 'sending' ? 0 : Date.now();
  sh.getRange(r.row, 9).setValue(status); sh.getRange(r.row, 11, 1, 2).setValues([[r.done_at || (status === 'sending' ? Date.now() : ''), r.error]]);
}
function tsWhen_(ms) { return Utilities.formatDate(new Date(ms), 'Africa/Cairo', 'EEE MMM d yyyy, h:mm a'); }
function tsTime_(at) {
  at = Number(at);
  if (!at || at < Date.now() + 60000) throw new Error('Pick a time at least 1 minute from now');
  if (at > Date.now() + 60 * 864e5) throw new Error('Pick a time within the next 60 days');
  return at;
}
/** Runs fn(sheet) alone, then remembers when the 5 minute check next has work, so it can stop at once when there is none. */
function tsLock_(fn) {
  var lock = LockService.getScriptLock(); lock.waitLock(20000);
  try {
    var sh = tsSheet_(getSpreadsheet_(false)), out = fn(sh);
    SpreadsheetApp.flush();
    var next = tsRows_(sh).filter(function (r) { return r.status === 'scheduled' || r.status === 'sending'; }).reduce(function (m, r) { return Math.min(m, r.send_at); }, Infinity);
    if (next < Infinity) props_().setProperty('TEXT_NEXT', String(next)); else props_().deleteProperty('TEXT_NEXT');
    return out;
  } finally { lock.releaseLock(); }
}
function tsFind_(sh, tid) {
  var r = tsRows_(sh).filter(function (x) { return x.id === String(tid); })[0];
  if (!r) throw new Error('That scheduled text was not found');
  if (['scheduled', 'failed', 'missed'].indexOf(r.status) < 0) throw new Error('That text is already ' + r.status);
  return r;
}
/** o = {to, from, text, at (ms), address}. Saves the text; sendDueTexts sends it. */
function scheduleText(k, id, o) {
  checkKey_(k);
  var c = textCheck_(getSpreadsheet_(false), id, o), at = tsTime_(o.at), lead = String(normId_(id));
  if (!ScriptApp.getProjectTriggers().some(function (t) { return t.getHandlerFunction() === 'sendDueTexts'; })) ScriptApp.newTrigger('sendDueTexts').timeBased().everyMinutes(5).create();
  return tsLock_(function (sh) {
    if (tsRows_(sh).some(function (r) { return r.status === 'scheduled' && r.to === c.to && r.text === c.text; })) throw new Error('This same text is already scheduled for this number');
    sh.appendRow(['T' + Date.now().toString(36) + Math.floor(Math.random() * 1296).toString(36), lead, "'" + String(o.address || '').slice(0, 200), "'" + c.to, c.from, "'" + c.text, at, tsWhen_(at), 'scheduled', Date.now(), '', '']);
    var all = tsRows_(sh); return all[all.length - 1];
  });
}
/** Read only: what is waiting or needs a look, plus what went out in the last 7 days. */
function scheduledTexts(k) {
  checkKey_(k);
  var sh = getSpreadsheet_(false).getSheetByName('Scheduled Texts'), cut = Date.now() - 7 * 864e5;
  return sh ? tsRows_(sh).filter(function (r) { return r.status !== 'cancelled' && (r.status === 'scheduled' || r.status === 'sending' || r.done_at > cut); }) : [];
}
function cancelText(k, tid) { checkKey_(k); return tsLock_(function (sh) { var r = tsFind_(sh, tid); tsSet_(sh, r, 'cancelled'); return r; }); }
function moveText(k, tid, at) { checkKey_(k); at = tsTime_(at); return tsLock_(function (sh) { var r = tsFind_(sh, tid); tsSet_(sh, r, 'scheduled', '', at); return r; }); }

/** The 5 minute check. */
function sendDueTexts() {
  var next = Number(props_().getProperty('TEXT_NEXT'));
  if (!next || next > Date.now()) return;
  var due = tsLock_(function (sh) {
    return tsRows_(sh).filter(function (r) {
      if (r.status === 'sending' && Date.now() - r.done_at > 15 * 60000) { tsSet_(sh, r, 'failed', 'Google stopped halfway. Check the chat in Quo before you send it again'); return false; }
      if (r.status !== 'scheduled' || r.send_at > Date.now()) return false;
      if (Date.now() - r.send_at > TEXT_LATE_HOURS * 36e5) { tsSet_(sh, r, 'missed', 'Not sent: the check ran more than ' + TEXT_LATE_HOURS + ' hours late. Pick a new time'); return false; }
      return true;
    });
  }), stop = Date.now() + 4 * 60000;
  due.forEach(function (d) {
    if (Date.now() > stop) return;   // the next check takes the rest
    /* Taken one at a time, so a text cancelled or moved a second ago is left alone. */
    var mine = tsLock_(function (sh) {
      var r = tsRows_(sh).filter(function (x) { return x.id === d.id; })[0];
      if (!r || r.status !== 'scheduled' || r.send_at > Date.now()) return null;
      tsSet_(sh, r, 'sending'); return r;
    });
    if (!mine) return;
    var err = '';
    try { textOut_(mine.lead_id, mine); } catch (e) { err = String(e && e.message || e); }
    tsLock_(function (sh) { var r = tsRows_(sh).filter(function (x) { return x.id === d.id; })[0]; if (r) tsSet_(sh, r, err ? 'failed' : 'sent', err); });
  });
}
