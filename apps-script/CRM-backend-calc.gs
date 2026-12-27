/**
 * One set of calculator numbers for every device (Dec 27, 2026). To be added to the CRM backend Apps Script ("QuickSell Homes CRM").
 *
 * 1. Paste everything in this file into the backend.
 * 2. doPost fns: add  calcNumbers: calcNumbers, saveCalcs: saveCalcs
 * 3. Deploy > Manage deployments > edit the current web app > Version: New version > Deploy (same /exec link).
 *
 * What is typed in a lead's calculator used to stay on the device it was typed on. It now lives in its own tab, "Calculator Numbers"
 * (made the first time something is saved), so the CRM on every device and the Zillow Deal Assistant show the same figures.
 * The Leads tab and its sync are not touched. The latest change wins.
 */
var CALC_COLS = ['Lead ID', 'Home', 'Numbers', 'Costs', 'Saved'];

function calcRows_(sh) { var n = sh ? sh.getLastRow() - 1 : 0; return n < 1 ? [] : sh.getRange(2, 1, n, CALC_COLS.length).getValues(); }
/* [lead id, what was typed (null = back to the lead data, false = nothing was ever saved), what the county and the insurer said, when it was saved] */
function calcOut_(r) {
  var read = function (s) { try { return s ? JSON.parse(s) : null; } catch (e) { return null; } };
  return [normId_(r[0]), r[2] === '' ? false : read(r[2]), read(r[3]), +r[4] || 0];
}
function calcRate_() { return +props_().getProperty('DSCR_RATE') || 7.78; }

/** Everything saved after `since` (0 = all of it). Read only. */
function calcNumbers(k, since) {
  checkKey_(k); since = +since || 0;
  return { rows: calcRows_(getSpreadsheet_(false).getSheetByName('Calculator Numbers')).filter(function (r) { return +r[4] > since; }).map(calcOut_), rate: calcRate_() };
}

/** list: [{id, home: 'address|zip', n: {typed numbers} or null, c: {what was looked up}}, ...]. What is left out of n or c stays as it was. */
function saveCalcs(k, list) {
  checkKey_(k);
  if (!Array.isArray(list) || !list.length || list.length > 200) throw new Error('Not a list of numbers');
  list.forEach(function (x) { if (!x || !/^\d{1,40}$/.test(String(x.id))) throw new Error('Not a lead number'); });
  var lock = LockService.getScriptLock(); lock.waitLock(20000);
  try {
    var sh = sheetOf_(getSpreadsheet_(false), 'Calculator Numbers', CALC_COLS), have = calcRows_(sh), at = {}, last = 0, out = [];
    have.forEach(function (r, i) { at[normId_(r[0])] = i; last = Math.max(last, +r[4] || 0); });
    list.forEach(function (x) {
      var id = normId_(x.id), i = at[id], old = i === undefined ? ["'" + id, '', '', '', 0] : have[i].slice(), row = ["'" + id, '', old[2], old[3], 0];
      row[1] = "'" + String(x.home || old[1] || '').slice(0, 200);
      if (x.n !== undefined) row[2] = x.n === null ? 'null' : JSON.stringify(calcClean_(x.n));
      if (x.c && typeof x.c === 'object') { var c = JSON.stringify(x.c); if (c.length <= 9000) row[3] = c; }
      row[4] = last = Math.max(Date.now(), last + 1); /* always later than the one before, whatever the clock says */
      if (i === undefined) { sh.appendRow(row); at[id] = have.length; have.push(row); } else { sh.getRange(i + 2, 1, 1, CALC_COLS.length).setValues([row]); have[i] = row; }
      out.push([id, row[4]]);
    });
    SpreadsheetApp.flush();
    return out;
  } finally { lock.releaseLock(); }
}
function calcClean_(n) {
  var o = {};
  Object.keys(n || {}).slice(0, 60).forEach(function (key) { if (/^[a-z]\w{1,14}$/i.test(key) && typeof n[key] === 'number' && isFinite(n[key])) o[key] = n[key]; });
  return o;
}
