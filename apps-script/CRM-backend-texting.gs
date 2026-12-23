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
 * It uses the Quo key already saved by Settings > Connect Quo. Nothing is sent unless Send text is pressed in the CRM.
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

/** Sends one text to a number saved on the lead, then logs it on that lead. o = {to, from (Quo number id), text} */
function sendText(k, id, o) {
  checkKey_(k);
  o = o || {};
  var text = String(o.text || '').trim(), to = usPhone_(o.to), from = String(o.from || '');
  if (!text) throw new Error('The text is empty');
  if (text.length > TEXT_MAX) throw new Error('The text is too long (most is ' + TEXT_MAX + ' letters)');
  if (/\{\w+\}/.test(text)) throw new Error('Fill in ' + text.match(/\{\w+\}/)[0] + ' first');
  if (!to) throw new Error('That is not a US phone number');
  if (!/^PN\w+$/.test(from)) throw new Error('Pick the Quo number to send from');
  var ss = getSpreadsheet_(false), sh = ss.getSheetByName('Leads'), r = findRow_(sh, id);
  if (r < 0) throw new Error('Lead not found: ' + id);
  var saved = [sh.getRange(r, col_('Agent Phone')).getValue(), sh.getRange(r, col_('Extra Phones')).getValue()].join(',').split(/[,;\/]| or /).map(usPhone_);
  if (saved.indexOf(to) < 0) throw new Error('That number is not saved on this lead');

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
