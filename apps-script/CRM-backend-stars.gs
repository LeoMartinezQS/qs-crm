/**
 * Starred homes (Dec 26, 2026). To be added to the CRM backend Apps Script ("QuickSell Homes CRM").
 *
 * 1. Paste everything in this file into the backend.
 * 2. doPost fns: add  stars: stars, saveStars: saveStars
 * 3. Deploy > Manage deployments > edit the current web app > Version: New version > Deploy (same /exec link).
 *
 * Stars live in their own tab, "Starred" (made the first time one is saved). The Leads tab and its sync are not touched,
 * and a star does not count as work on a lead.
 */
var STAR_COLS = ['Lead ID', 'Home', 'Starred'];

/** Every starred home: [[lead id, 'address|zip'], ...]. Read only. */
function stars(k) {
  checkKey_(k);
  return starRows_(getSpreadsheet_(false).getSheetByName('Starred'));
}
function starRows_(sh) {
  var n = sh ? sh.getLastRow() - 1 : 0;
  return n < 1 ? [] : sh.getRange(2, 1, n, 2).getValues().map(function (r) { return [normId_(r[0]), String(r[1] || '')]; });
}
/** changes: [[lead id, on, 'address|zip'], ...]. Saying the same thing twice changes nothing. Gives back every star. */
function saveStars(k, changes) {
  checkKey_(k);
  if (!Array.isArray(changes) || changes.length > 1000) throw new Error('Not a list of stars');
  changes.forEach(function (c) { if (!Array.isArray(c) || !/^[\w-]{1,40}$/.test(String(c[0]))) throw new Error('Not a lead number'); });
  var lock = LockService.getScriptLock(); lock.waitLock(20000);
  try {
    var sh = sheetOf_(getSpreadsheet_(false), 'Starred', STAR_COLS);
    changes.forEach(function (c) {
      var id = normId_(c[0]), have = starRows_(sh);
      if (c[1]) {
        /* the ' keeps the number and the address as text, whatever they look like */
        if (!have.some(function (r) { return r[0] === id; })) sh.appendRow(["'" + id, "'" + String(c[2] || '').slice(0, 200), new Date()]);
      } else {
        for (var i = have.length - 1; i >= 0; i--) if (have[i][0] === id) sh.deleteRow(i + 2);
      }
    });
    SpreadsheetApp.flush();
    return starRows_(sh);
  } finally { lock.releaseLock(); }
}
