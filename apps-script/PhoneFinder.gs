/**
 * QuickSell owner records (free). A separate Google Apps Script web app with its own Google Sheet, called "QuickSell Phone Finder" in the Google account
 * because its link and key are saved under that name in the CRM and in the bot.
 * It never touches the CRM's own Sheet or script.
 *
 *  - The daily bot sends each lead's owner of record, mailing address, the people behind a company, the agent and the links to the county's own sites.
 *  - The CRM lead page shows them, and an owner typed in by hand is kept here.
 *  - It holds no phone numbers. Those come from "Find owner's phone number" on the lead (folder skiptrace) and are saved on the lead itself.
 *  - Nothing is ever sent to an owner from here.
 *
 * Setup: see apps-script/README.md
 * Script property: PF_KEY (required, any long random text)
 */

var OWNER_COLS = ['property_id', 'address', 'city', 'state', 'zip', 'county', 'lat', 'lon',
  'owner_name', 'owner_name_2', 'owner_type', 'owner_people', 'mailing_address', 'absentee',
  'owner_source', 'owner_as_of', 'owner_note', 'entity_people', 'entity_source',
  'agent_name', 'agent_phone', 'agent_email', 'contact_note',
  'link_assessor', 'link_entity', 'looked_up', 'manual_owner', 'manual_mailing', 'updated'];

/* ------------------------------------------------------------------ web entry */
function doPost(e) {
  var out;
  try {
    var req = JSON.parse(e.postData.contents || '{}');
    var key = PropertiesService.getScriptProperties().getProperty('PF_KEY');
    if (!key || req.k !== key) throw new Error('Access denied');
    var fns = { ping: ping, importOwners: importOwners, getOwner: getOwner, saveOwnerManual: saveOwnerManual };
    if (!fns[req.fn]) throw new Error('Unknown function ' + req.fn);
    out = { ok: true, data: fns[req.fn].apply(null, req.args || []) };
  } catch (err) {
    out = { ok: false, error: String(err && err.message || err) };
  }
  return ContentService.createTextOutput(JSON.stringify(out)).setMimeType(ContentService.MimeType.JSON);
}
function doGet() { return ContentService.createTextOutput('QuickSell owner records are running.'); }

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
function writeRow_(sh, obj, row) {
  var h = sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0];
  var vals = [h.map(function (k) { var v = obj[k]; return v == null ? '' : v; })];
  if (row) sh.getRange(row, 1, 1, h.length).setValues(vals); else sh.appendRow(vals[0]);
}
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
  return getOwner(id);
}
function getOwner(id) {
  var o = ownerRow_(id);
  if (o) { delete o._row; Object.keys(o).forEach(function (k) { if (OWNER_COLS.indexOf(k) < 0) delete o[k]; }); }
  return { owner: o };
}

/* Run once from the editor after an update: takes the columns this script no longer knows out of the Owners tab, and an empty Phones tab with them.
   A copy of the Owners tab stays in the same spreadsheet. A Phones tab with numbers in it is left alone. */
function tidy() {
  var ss = book_(), sh = tab_('Owners', OWNER_COLS), h = sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0], ph = ss.getSheetByName('Phones');
  var old = h.filter(function (c) { return OWNER_COLS.indexOf(c) < 0; });
  if (old.length) {
    sh.copyTo(ss).setName('Owners before ' + Utilities.formatDate(new Date(), 'UTC', 'yyyy-MM-dd HH.mm'));
    for (var i = h.length; i > 0; i--) if (OWNER_COLS.indexOf(h[i - 1]) < 0) sh.deleteColumn(i);
  }
  var empty = !!ph && ph.getLastRow() < 2;
  if (empty) ss.deleteSheet(ph);
  var said = { columns_removed: old.length, phones_tab: !ph ? 'not there' : empty ? 'was empty, removed' : 'has numbers, kept' };
  Logger.log(JSON.stringify(said));
  return said;
}
