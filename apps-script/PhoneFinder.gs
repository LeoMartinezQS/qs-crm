/**
 * QuickSell Phone Finder (free). A separate Google Apps Script web app with its own Google Sheet.
 * It never touches the CRM's own Sheet or script.
 *
 *  - The daily bot sends each lead's owner of record, mailing address, LLC people, agent and search links.
 *  - The browser add-on sends phone numbers Leo saves from CyberBackgroundCheck / TruePeopleSearch / FastPeopleSearch.
 *  - Each number is checked with Veriphone (free plan, line type) and graded A to D by the checks below.
 *  - The CRM lead page shows the owner and the graded numbers.
 *  - Nothing is ever sent to an owner from here.
 *
 * Setup: see apps-script/README.md
 * Script properties: PF_KEY (required, any long random text), VERIPHONE_KEY (optional), VP_MONTHLY_CAP (optional, default 950)
 */

var OWNER_COLS = ['property_id', 'address', 'city', 'state', 'zip', 'county', 'lat', 'lon',
  'owner_name', 'owner_name_2', 'owner_type', 'owner_people', 'mailing_address', 'absentee',
  'owner_source', 'owner_as_of', 'owner_note', 'entity_people', 'entity_source',
  'agent_name', 'agent_phone', 'agent_email', 'contact_note',
  'link_cbc', 'link_tps', 'link_fps', 'link_thatsthem', 'link_cbc_mailing', 'link_tps_mailing',
  'link_assessor', 'link_entity', 'looked_up', 'manual_owner', 'manual_mailing', 'updated'];
var PHONE_COLS = ['lead_id', 'number', 'person', 'age', 'aka', 'person_addresses', 'sources', 'source_urls',
  'site_type', 'last_seen', 'reverse_match', 'line_type', 'carrier', 'valid', 'vp_checked', 'dnc', 'dnc_checked',
  'verdict', 'verdict_note', 'verdict_at', 'grade', 'checks', 'saved_at'];

/* ------------------------------------------------------------------ web entry */
function doPost(e) {
  var out;
  try {
    var req = JSON.parse(e.postData.contents || '{}');
    var key = PropertiesService.getScriptProperties().getProperty('PF_KEY');
    if (!key || req.k !== key) throw new Error('Access denied');
    var fns = { ping: ping, importOwners: importOwners, getOwner: getOwner, savePhones: savePhones,
      setVerdict: setVerdict, saveOwnerManual: saveOwnerManual, phonesForDnc: phonesForDnc, setDnc: setDnc,
      removePhone: removePhone };
    if (!fns[req.fn]) throw new Error('Unknown function ' + req.fn);
    out = { ok: true, data: fns[req.fn].apply(null, req.args || []) };
  } catch (err) {
    out = { ok: false, error: String(err && err.message || err) };
  }
  return ContentService.createTextOutput(JSON.stringify(out)).setMimeType(ContentService.MimeType.JSON);
}
function doGet() { return ContentService.createTextOutput('QuickSell Phone Finder is running.'); }

/* ------------------------------------------------------------------ sheet helpers */
function book_() {
  var p = PropertiesService.getScriptProperties(), id = p.getProperty('SHEET_ID'), ss;
  if (id) { try { ss = SpreadsheetApp.openById(id); } catch (e) { ss = null; } }
  if (!ss) { ss = SpreadsheetApp.create('QuickSell Phone Finder'); p.setProperty('SHEET_ID', ss.getId()); }
  return ss;
}
function tab_(name, cols) {
  var ss = book_(), sh = ss.getSheetByName(name);
  if (!sh) { sh = ss.insertSheet(name); sh.appendRow(cols); sh.setFrozenRows(1); }
  var head = sh.getRange(1, 1, 1, Math.max(1, sh.getLastColumn())).getValues()[0];
  cols.forEach(function (c) { if (head.indexOf(c) < 0) { head.push(c); sh.getRange(1, head.length).setValue(c); } });
  return sh;
}
function rows_(sh) {
  var v = sh.getDataRange().getValues(), h = v.shift();
  return v.map(function (r, i) { var o = { _row: i + 2 }; h.forEach(function (k, j) { o[k] = r[j]; }); return o; });
}
function writeRow_(sh, obj, row) {
  var h = sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0];
  var vals = [h.map(function (k) { var v = obj[k]; return v == null ? '' : v; })];
  if (row) sh.getRange(row, 1, 1, h.length).setValues(vals); else sh.appendRow(vals[0]);
}
function digits_(n) { var d = String(n || '').replace(/\D/g, ''); if (d.length === 11 && d[0] === '1') d = d.slice(1); return d.length === 10 ? d : ''; }
function ping() { return { sheet: book_().getUrl(), time: new Date().toISOString() }; }

/* ------------------------------------------------------------------ owners from the daily bot */
function importOwners(list) {
  var lock = LockService.getScriptLock(); lock.waitLock(30000);
  try {
    var sh = tab_('Owners', OWNER_COLS), vals = sh.getDataRange().getValues(), h = vals[0], idx = {}, now = new Date().toISOString();
    var keep = { manual_owner: 1, manual_mailing: 1 };
    for (var i = 1; i < vals.length; i++) idx[String(vals[i][0])] = i;
    (list || []).forEach(function (o) {
      var id = String(o.property_id), i = idx[id], row = i != null ? vals[i] : h.map(function () { return ''; });
      h.forEach(function (k, j) { if (!keep[k] && o[k] != null) row[j] = o[k]; });
      row[h.indexOf('updated')] = now;
      if (i == null) { idx[id] = vals.length; vals.push(row); }
    });
    sh.getRange(1, 1, vals.length, h.length).setValues(vals);   // one write for the whole tab
    return { saved: (list || []).length };
  } finally { lock.releaseLock(); }
}
function ownerRow_(id) {
  var sh = tab_('Owners', OWNER_COLS), f = sh.getRange('A:A').createTextFinder(String(id)).matchEntireCell(true).findNext();
  if (!f) return null;
  var h = sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0], v = sh.getRange(f.getRow(), 1, 1, h.length).getValues()[0], o = { _row: f.getRow() };
  h.forEach(function (k, j) { o[k] = v[j]; });
  return o;
}
function saveOwnerManual(id, data) {
  var sh = tab_('Owners', OWNER_COLS), o = ownerRow_(id) || { property_id: String(id) };
  o.manual_owner = data.owner_name || ''; o.manual_mailing = data.mailing_address || ''; o.updated = new Date().toISOString();
  writeRow_(sh, o, o._row);
  regrade_(id);
  return getOwner(id);
}
function targets_(o) {
  if (!o) return { names: [], streets: [] };
  var names = [];
  [o.manual_owner, o.owner_people, o.entity_people].forEach(function (s) {
    String(s || '').split('|').forEach(function (p) { p = p.replace(/\(.*$/, '').trim(); if (p) names.push(p); });
  });
  if (o.owner_name && o.owner_type === 'person' && !o.owner_people) names.push(o.owner_name);
  var streets = [o.address, o.manual_mailing || o.mailing_address].filter(Boolean).map(String);
  return { names: names, streets: streets };
}

/* ------------------------------------------------------------------ phones from the browser add-on */
function savePhones(id, p) {
  id = String(id); if (!id) throw new Error('No lead picked');
  var lock = LockService.getScriptLock(); lock.waitLock(30000);
  try {
    var sh = tab_('Phones', PHONE_COLS), all = rows_(sh), now = new Date().toISOString();
    var person = p.person || {}, src = String(p.source || 'Other');
    (p.phones || []).forEach(function (ph) {
      var num = digits_(ph.number); if (!num) return;
      var cur = all.filter(function (r) { return String(r.lead_id) === id && String(r.number) === num; })[0];
      var o = cur || { lead_id: id, number: num, saved_at: now };
      var srcs = splitList_(o.sources); if (srcs.indexOf(src) < 0) srcs.push(src); o.sources = srcs.join(', ');
      var urls = splitList_(o.source_urls, ' | '); if (p.url && urls.indexOf(p.url) < 0) urls.push(p.url); o.source_urls = urls.join(' | ');
      if (person.name && !p.reverse) o.person = person.name;
      if (person.age && !p.reverse) o.age = person.age;
      if (person.aka && person.aka.length) o.aka = mergeList_(o.aka, person.aka);
      if (person.addresses && person.addresses.length) o.person_addresses = mergeList_(o.person_addresses, person.addresses);
      if (p.reverse) o.reverse_match = person.name || 'saved from reverse search';
      if (ph.type) o.site_type = ph.type;
      if (ph.lastSeen && (!o.last_seen || yearOf_(ph.lastSeen) >= yearOf_(o.last_seen))) o.last_seen = ph.lastSeen;
      if (!o.vp_checked) veriphone_(o);
      writeRow_(sh, o, cur && cur._row);
      if (!cur) all.push(Object.assign({ _row: sh.getLastRow() }, o));
    });
  } finally { lock.releaseLock(); }
  regrade_(id);
  return getOwner(id);
}
function splitList_(s, sep) { return String(s || '').split(sep || /\s*,\s*|\s*\|\s*/).map(function (x) { return String(x).trim(); }).filter(Boolean); }
function mergeList_(s, add) { var a = splitList_(s, ' | '); (add || []).forEach(function (x) { x = String(x).trim(); if (x && a.indexOf(x) < 0) a.push(x); }); return a.slice(0, 12).join(' | '); }
function yearOf_(s) { var m = String(s || '').match(/(19|20)\d\d/); return m ? +m[0] : 0; }

function veriphone_(o) {
  var p = PropertiesService.getScriptProperties(), key = p.getProperty('VERIPHONE_KEY');
  if (!key) return;
  var month = Utilities.formatDate(new Date(), 'UTC', 'yyyy-MM'), cap = +(p.getProperty('VP_MONTHLY_CAP') || 950);
  if (p.getProperty('VP_MONTH') !== month) { p.setProperty('VP_MONTH', month); p.setProperty('VP_USED', '0'); }
  var used = +(p.getProperty('VP_USED') || 0);
  if (used >= cap) { o.line_type = 'not checked (free monthly limit reached)'; return; }
  try {
    var r = UrlFetchApp.fetch('https://api.veriphone.io/v2/verify?default_country=US&phone=' + encodeURIComponent(o.number),
      { headers: { Authorization: 'Bearer ' + key }, muteHttpExceptions: true });
    var j = JSON.parse(r.getContentText() || '{}');
    p.setProperty('VP_USED', String(used + 1));
    if (j.status === 'success') {
      o.line_type = j.phone_type || ''; o.carrier = j.carrier || ''; o.valid = j.phone_valid ? 'yes' : 'no';
      o.vp_checked = new Date().toISOString();
    } else { o.line_type = 'check failed: ' + (j.message || r.getResponseCode()); }
  } catch (e) { o.line_type = 'check failed'; }
}

function setVerdict(id, number, verdict, note) {
  var sh = tab_('Phones', PHONE_COLS), num = digits_(number);
  var r = rows_(sh).filter(function (x) { return String(x.lead_id) === String(id) && String(x.number) === num; })[0];
  if (!r) throw new Error('Number not found on this lead');
  r.verdict = verdict || ''; r.verdict_note = note || ''; r.verdict_at = verdict ? new Date().toISOString() : '';
  writeRow_(sh, r, r._row);
  regrade_(id);
  return getOwner(id);
}
function removePhone(id, number) {
  var sh = tab_('Phones', PHONE_COLS), num = digits_(number);
  var r = rows_(sh).filter(function (x) { return String(x.lead_id) === String(id) && String(x.number) === num; })[0];
  if (r) sh.deleteRow(r._row);
  return getOwner(id);
}

/* ------------------------------------------------------------------ Do Not Call (checked by the daily bot) */
function phonesForDnc() {
  var cut = Date.now() - 30 * 864e5;
  return rows_(tab_('Phones', PHONE_COLS)).filter(function (r) { return !r.dnc_checked || new Date(r.dnc_checked).getTime() < cut; })
    .map(function (r) { return String(r.number); });
}
function setDnc(map) {
  var sh = tab_('Phones', PHONE_COLS), now = new Date().toISOString(), ids = {};
  rows_(sh).forEach(function (r) { var s = map[String(r.number)]; if (s) { r.dnc = s; r.dnc_checked = now; writeRow_(sh, r, r._row); ids[r.lead_id] = 1; } });
  Object.keys(ids).forEach(regrade_);
  return Object.keys(map).length;
}

/* ------------------------------------------------------------------ grading */
function regrade_(id) {
  var sh = tab_('Phones', PHONE_COLS), all = rows_(sh).filter(function (r) { return String(r.lead_id) === String(id); });
  var t = targets_(ownerRow_(id));
  all.forEach(function (r) {
    var g = gradePhone(r, t, new Date().getFullYear());
    r.grade = g.grade; r.checks = JSON.stringify(g.checks);
    writeRow_(sh, r, r._row);
  });
}
function getOwner(id) {
  var o = ownerRow_(id), phones = rows_(tab_('Phones', PHONE_COLS)).filter(function (r) { return String(r.lead_id) === String(id); });
  var order = { Confirmed: 0, A: 1, B: 2, C: 3, D: 4, Wrong: 5 };
  phones.sort(function (a, b) { return (order[a.grade] == null ? 9 : order[a.grade]) - (order[b.grade] == null ? 9 : order[b.grade]); });
  phones.forEach(function (p) { delete p._row; try { p.checks = JSON.parse(p.checks || '{}'); } catch (e) { p.checks = {}; } });
  if (o) delete o._row;
  return { owner: o, phones: phones };
}

/* ---------- pure functions below: also run by tests/grade.test.js in Node ---------- */
var STREET_ABBR = { AVENUE: 'AVE', AV: 'AVE', STREET: 'ST', ROAD: 'RD', DRIVE: 'DR', LANE: 'LN', COURT: 'CT', PLACE: 'PL',
  BOULEVARD: 'BLVD', CIRCLE: 'CIR', TERRACE: 'TER', PARKWAY: 'PKWY', HIGHWAY: 'HWY', NORTH: 'N', SOUTH: 'S', EAST: 'E', WEST: 'W' };
function streetKey(s) {
  var w = String(s || '').toUpperCase().replace(/\b(UNIT|APT|STE|SUITE|LOT|BLDG)\s*[A-Z0-9-]+|#\s*[A-Z0-9-]+/g, ' ').replace(/[.,#]/g, ' ').split(/\s+/).filter(Boolean).map(function (x) { return STREET_ABBR[x] || x; });
  var i = 0; while (i < w.length && !/^\d+[A-Z]?$/.test(w[i])) i++;
  if (i >= w.length) return '';
  var num = w[i], rest = w.slice(i + 1).filter(function (x) { return !/^(N|S|E|W|NE|NW|SE|SW)$/.test(x); });
  if (!rest.length) return '';
  // "1222 Avenue M", "10138 NC 35 Hwy": the first word is not the name, so keep the next one too
  if (rest.length > 1 && /^(AVE|ST|RD|DR|LN|CT|PL|BLVD|CIR|TER|PKWY|HWY|ROUTE|RT|WAY|NC|SR|US|CR|STATE|COUNTY|OLD)$/.test(rest[0])) return num + ' ' + rest[0] + ' ' + rest[1];
  return num + ' ' + rest[0];
}
function nameParts(s) {
  var w = String(s || '').toUpperCase().replace(/[^A-Z\s'-]/g, ' ').split(/\s+/).filter(function (x) { return x && !/^(JR|SR|II|III|IV|MR|MRS|MS|DR)$/.test(x); });
  return w.length ? { first: w[0], last: w[w.length - 1] } : null;
}
function nameMatch(a, b) {
  var x = nameParts(a), y = nameParts(b);
  if (!x || !y || x.last.length < 2) return false;
  var lastOk = x.last === y.last, firstOk = x.first === y.first || (x.first.length === 1 && x.first === y.first[0]) || (y.first.length === 1 && y.first === x.first[0]);
  // tax rolls sometimes keep LAST FIRST order
  var swapped = x.first === y.last && x.last === y.first;
  return (lastOk && firstOk) || swapped;
}
/**
 * Grade one saved number.
 *  name:    the person the number belongs to matches the owner (or the person behind the LLC/trust)
 *  address: that person is tied to the property address or the owner's mailing address
 *  sources: the same number was saved from 2+ different sites
 *  mobile:  Veriphone says it is a valid mobile (or, if not checked, the site said wireless)
 *  recent:  last seen 2 years ago or later
 *  reverse: a reverse search of the number came back to the owner
 *  cbc_tps: the number is on BOTH CyberBackgroundCheck and TruePeopleSearch for this owner (the main cross-check)
 *  A = name + address + 2 sources + mobile + recent  (call first)
 *    or name + address + on BOTH CBC and TPS + recent (unless it is a known landline)
 *  B = name + address + (2 sources or reverse, or mobile + recent)
 *  C = name + address
 *  D = anything less
 *  Confirmed / Wrong = Leo's verdict after the call or text. Only Confirmed is 100%.
 */
function gradePhone(r, t, year) {
  var names = [r.person].concat(String(r.aka || '').split('|')).concat([r.reverse_match]).filter(function (x) { return x && String(x).trim(); });
  var nm = (t.names || []).some(function (tn) { return names.some(function (n) { return nameMatch(n, tn); }); });
  var keys = (t.streets || []).map(streetKey).filter(Boolean);
  var pa = String(r.person_addresses || '').split('|').map(streetKey).filter(Boolean);
  var addr = keys.some(function (k) { return pa.indexOf(k) >= 0; });
  var srcList = String(r.sources || '').split(',').map(function (s) { return s.trim().toUpperCase(); }).filter(Boolean)
    .filter(function (s, i, a) { return a.indexOf(s) === i; });
  var srcCount = srcList.length;
  var cbcTps = srcList.indexOf('CBC') >= 0 && srcList.indexOf('TPS') >= 0;   // the cross-check Leo relies on
  var lt = String(r.line_type || '').toLowerCase(), st = String(r.site_type || '').toLowerCase();
  var mobile = lt ? (lt === 'mobile' && r.valid !== 'no') : /wireless|mobile|cell/.test(st);
  var ly = yearOf_(r.last_seen), recent = ly >= year - 1;
  var rev = !!(r.reverse_match && (t.names || []).some(function (tn) { return nameMatch(r.reverse_match, tn); }));
  var landline = /fixed|land/.test(lt) || (!lt && /landline/.test(st));
  var checks = { name: nm, address: addr, sources: srcCount, two_sources: srcCount >= 2, cbc_tps: cbcTps, mobile: mobile,
    mobile_checked_by: lt ? 'Veriphone' : (st ? 'site only' : 'not checked'), recent: recent, last_seen_year: ly || '', reverse: rev,
    dnc: String(r.dnc || 'not checked') };
  var v = String(r.verdict || '').toLowerCase(), grade;
  if (v === 'owner') grade = 'Confirmed';
  else if (v === 'wrong' || v === 'disconnected' || r.valid === 'no') grade = 'Wrong';
  else if (nm && addr && srcCount >= 2 && mobile && recent) grade = 'A';
  else if (nm && addr && cbcTps && recent && !landline) grade = 'A';   // on BOTH CBC and TPS for the owner, seen lately
  else if (nm && addr && (srcCount >= 2 || rev || (mobile && recent))) grade = 'B';
  else if (nm && addr) grade = 'C';
  else grade = 'D';
  return { grade: grade, checks: checks };
}
if (typeof module !== 'undefined') module.exports = { gradePhone: gradePhone, nameMatch: nameMatch, streetKey: streetKey };
