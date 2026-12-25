/**
 * Skip tracing (Dec 25, 2026). To be added to the CRM backend Apps Script ("QuickSell Homes CRM").
 *
 * 1. Paste everything in this file into the backend. It needs CRM-backend-contracts.gs, which is live since version 37 (ctAuth_, ctCell_).
 * 2. doPost fns: add  stWho: stWho, stGet: stGet, stApply: stApply, stLog: stLog
 * 3. Deploy > Manage deployments > edit the current web app > Version: New version > Deploy (same /exec link).
 *
 * The skip trace engine finds and scores, a person approves, and only then stApply writes. Every change is checked against the value the
 * person saw: if the CRM changed in between, nothing is written and the change comes back as a conflict. The same change sent twice is
 * written once. Phones and emails are added behind the ones that are there and never replace one. The old value of every change stays in
 * the tab "Skip Trace Changes". Owner name, mailing address and parcel go to their own tab, "Owner Records", so no lead column changes.
 * Uses only Google permissions the CRM already has.
 */
var ST_LOG = ['When', 'Change', 'Lead ID', 'Address', 'Field', 'Before', 'After', 'Score', 'Status', 'Source', 'Record', 'Approved by'];
var ST_OWN = ['Lead ID', 'Address', 'Owner', 'Mailing Address', 'Parcel', 'Owner Score', 'Owner Status', 'Source', 'Record', 'Updated', 'Approved by'];
var ST_COL = { owner: 3, mailing: 4, parcel: 5 };

/** Who holds this key. The engine asks this before it does anything. */
function stWho(k) { var m = ctAuth_(k, 1); return { name: m.name || '', role: m.role }; }

function stUp_(v) { return String(v === null || v === undefined ? '' : v).replace(/\s+/g, ' ').trim().toUpperCase(); }
function stList_(v) { return String(v || '').split(/[,;]| or /).map(function (x) { return x.trim(); }).filter(String); }
function stTel_(v) { var d = String(v || '').replace(/\D/g, ''); return d.length === 11 && d[0] === '1' ? d.slice(1) : d; }
function stShow_(d) { return '(' + d.slice(0, 3) + ') ' + d.slice(3, 6) + '-' + d.slice(6); }
function stOwn_(ss) { return sheetOf_(ss, 'Owner Records', ST_OWN); }
function stRows_(sh, w) { var n = sh.getLastRow() - 1; return n < 1 ? [] : sh.getRange(2, 1, n, w).getValues(); }

/** What the CRM has for these leads now: {id: {owner, mailing, parcel, phones, emails}} */
function stGet(k, ids) {
  ctAuth_(k, 1);
  var ss = getSpreadsheet_(false), sh = ss.getSheetByName('Leads'), own = {}, out = {};
  stRows_(stOwn_(ss), ST_OWN.length).forEach(function (r) { own[normId_(r[0])] = r; });
  (ids || []).slice(0, 500).forEach(function (id) {
    var r = findRow_(sh, id), o = own[normId_(id)]; if (r < 0) return;
    out[normId_(id)] = { owner: o ? String(o[2]) : '', mailing: o ? String(o[3]) : '', parcel: o ? String(o[4]) : '', score: o ? o[5] : '', band: o ? String(o[6]) : '', source: o ? String(o[7]) : '', url: o ? String(o[8]) : '',
      phones: stList_(sh.getRange(r, col_('Extra Phones')).getValue()), emails: stList_(sh.getRange(r, col_('Extra Emails')).getValue()) };
  });
  return out;
}

/** ops: [{op, lead, field, old, new, score, band, source, url, by}]. Answers per change: applied, already, conflict or failed. */
function stApply(k, ops) {
  var me = ctAuth_(k, 3);
  if (!ops || !ops.length) throw new Error('Nothing to save');
  if (ops.length > 200) throw new Error('Send at most 200 changes at a time');
  var lock = LockService.getScriptLock(); lock.waitLock(20000);
  try {
    var ss = getSpreadsheet_(false), sh = ss.getSheetByName('Leads'), log = sheetOf_(ss, 'Skip Trace Changes', ST_LOG), done = {}, any = 0;
    stRows_(log, 7).forEach(function (r) { done[String(r[1])] = { before: String(r[5]), after: String(r[6]) }; });
    var results = ops.map(function (o) {
      try { var x = stOne_(ss, sh, log, done, o, me); if (x.result === 'applied') any++; return x; }
      catch (e) { return { op: String((o || {}).op), result: 'failed', message: String(e.message || e) }; }
    });
    SpreadsheetApp.flush(); if (any) bumpVer_();
    return { results: results };
  } finally { lock.releaseLock(); }
}

function stOne_(ss, sh, log, done, o, me) {
  var op = String(o.op || ''), field = String(o.field || ''), next = String(o['new'] === undefined ? '' : o['new']).replace(/\s+/g, ' ').trim();
  if (!/^[0-9a-f]{20,64}$/.test(op)) throw new Error('This change has no number');
  if (done[op]) return { op: op, result: 'already', before: done[op].before, after: done[op].after };
  if (!next || next.length > 500) throw new Error('The new value is empty or too long');
  var r = findRow_(sh, o.lead); if (r < 0) throw new Error('This lead is not in the CRM any more');
  var addr = String(sh.getRange(r, col_('Address')).getValue() || ''), before, after, cell;
  if (field === 'phone' || field === 'email') {
    cell = sh.getRange(r, col_(field === 'phone' ? 'Extra Phones' : 'Extra Emails')); before = String(cell.getValue() || '');
    var list = stList_(before), same = field === 'phone' ? stTel_ : stUp_, v = same(next);
    if (field === 'phone' ? !/^[2-9]\d{9}$/.test(v) : !/^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]+$/.test(next)) throw new Error('That is not a usable ' + field);
    if (list.some(function (x) { return same(x) === v; })) { stNote_(log, done, o, op, addr, before, before, me); return { op: op, result: 'already', before: before, after: before }; }
    after = list.concat([field === 'phone' ? stShow_(v) : next.toLowerCase()]).join(', ');   /* added behind what is there: nothing is replaced */
    cell.setValue(ctCell_(after));
  } else if (ST_COL[field]) {
    var own = stOwn_(ss), rows = stRows_(own, 1), at = -1; rows.forEach(function (x, i) { if (normId_(x[0]) === normId_(o.lead)) at = i + 2; });
    before = at > 0 ? String(own.getRange(at, ST_COL[field]).getValue() || '') : ''; after = next;
    if (stUp_(before) === stUp_(next)) { stNote_(log, done, o, op, addr, before, before, me); return { op: op, result: 'already', before: before, after: before }; }
    if (stUp_(before) !== stUp_(o.old)) return { op: op, result: 'conflict', before: before, after: before, message: 'The CRM has another value now' };
    if (at < 0) { own.appendRow(["'" + normId_(o.lead), ctCell_(addr)].concat(ST_OWN.slice(2).map(function () { return ''; }))); at = own.getLastRow(); }
    own.getRange(at, ST_COL[field]).setValue(ctCell_(next));
    if (field === 'owner') own.getRange(at, 6, 1, 4).setValues([[Number(o.score) || 0, ctCell_(o.band), ctCell_(o.source), ctCell_(String(o.url || '').slice(0, 1000))]]);
    own.getRange(at, 10, 1, 2).setValues([[Date.now(), ctCell_(me.name || o.by || 'CRM owner')]]);
  } else throw new Error('This field can not be changed from here');
  stNote_(log, done, o, op, addr, before, after, me);
  logActivity_(ss, normId_(o.lead), addr, 'Skip trace', 'Approved ' + { owner: 'owner', mailing: 'mailing address', parcel: 'parcel number', phone: 'phone', email: 'email' }[field] + ': ' + (field === 'phone' ? stShow_(stTel_(next)) : next) + '. Source: ' + String(o.source || 'not given').slice(0, 200));
  return { op: op, result: 'applied', before: before, after: after };
}
function stNote_(log, done, o, op, addr, before, after, me) {
  log.appendRow([Date.now(), op, "'" + normId_(o.lead), ctCell_(addr), String(o.field), ctCell_(before), ctCell_(after), Number(o.score) || 0, ctCell_(o.band), ctCell_(String(o.source || '').slice(0, 300)), ctCell_(String(o.url || '').slice(0, 1000)), ctCell_(me.name || o.by || 'CRM owner')]);
  done[op] = { before: before, after: after };
}

/** The last changes, newest first, for one lead or for all. */
function stLog(k, id) {
  ctAuth_(k, 1);
  return stRows_(sheetOf_(getSpreadsheet_(false), 'Skip Trace Changes', ST_LOG), ST_LOG.length).reverse().filter(function (r) { return !id || normId_(r[2]) === normId_(id); }).slice(0, 200).map(function (r) {
    return { at: Number(r[0]) || 0, lead: String(r[2]), address: String(r[3]), field: String(r[4]), before: String(r[5]), after: String(r[6]), score: r[7], band: String(r[8]), source: String(r[9]), by: String(r[11]) };
  });
}
