/**
 * The leads that were opened (Leo, Dec 28 2026: "a way to see the history of leads I clicked on").
 * To be added to the CRM backend Apps Script ("QuickSell Homes CRM").
 *
 * 1. Paste everything in this file into the backend (a new file "History.gs").
 * 2. doPost fns: add  leadHistory: leadHistory, saveHistory: saveHistory
 * 3. Deploy > Manage deployments > edit the current web app > Version: New version > Deploy (same /exec link).
 *
 * One line per lead per day, in its own tab "Lead History" (made the first time one is saved). The Leads tab is not touched and
 * opening a lead does not count as work on it. The days before this existed come from the Activity tab, which has the first
 * time each new lead was opened ("New to Lead Checked (automatic)").
 */
var HIST_COLS = ['Lead ID', 'Home', 'Day', 'Opened', 'Where'], HIST_MAX = 1500, HIST_TZ = 'Africa/Cairo';

/** [[lead id, 'address|zip', 'yyyy-MM-dd', time in ms, 'CRM' or 'Zillow'], ...], the last HIST_MAX lines. Read only. */
function leadHistory(k) {
  checkKey_(k);
  var ss = getSpreadsheet_(false), sh = ss.getSheetByName('Lead History');
  return sh ? histRows_(sh, HIST_MAX).map(function (r) { return r.slice(0, 5); }) : histSeed_(ss);
}
/** The last `most` lines; the sixth value is the line's row in the tab. */
function histRows_(sh, most) {
  var last = sh.getLastRow(), n = Math.min(last - 1, most), from = last - n + 1;
  return n < 1 ? [] : sh.getRange(from, 1, n, 5).getValues().map(function (r, i) {
    return [normId_(r[0]), String(r[1] || ''), String(r[2] || ''), r[3] instanceof Date ? r[3].getTime() : +r[3] || 0, String(r[4] || ''), from + i];
  });
}
/** What the Activity tab knows about leads opened before this tab existed. */
function histSeed_(ss) {
  var sh = ss.getSheetByName('Activity'), n = sh ? sh.getLastRow() - 1 : 0, at = {}, out = [];
  if (n < 1) return out;
  sh.getRange(2, 1, n, 5).getValues().forEach(function (r) {
    if (r[3] !== 'Status' || !/ to Lead (Checked|Calculated) \(automatic\)$/.test(String(r[4])) || !(r[0] instanceof Date) || isNaN(r[0])) return;
    var id = normId_(r[1]), day = Utilities.formatDate(r[0], HIST_TZ, 'yyyy-MM-dd'), key = id + '|' + day, t = r[0].getTime();
    if (at[key]) at[key][3] = Math.max(at[key][3], t); else out.push(at[key] = [id, String(r[2] || ''), day, t, 'CRM']);
  });
  return out.sort(function (a, b) { return a[3] - b[3]; }).slice(-HIST_MAX);
}
/** rows: the same lines as leadHistory gives. A lead opened again on the same day keeps its line and gets the later time. */
function saveHistory(k, rows) {
  checkKey_(k);
  if (!Array.isArray(rows) || rows.length > 500) throw new Error('Not a list of opened leads');
  rows.forEach(function (r) {
    if (!Array.isArray(r) || !/^[\w-]{1,40}$/.test(String(r[0])) || !/^\d{4}-\d\d-\d\d$/.test(String(r[2])) || !(+r[3] > 1.7e12 && +r[3] < Date.now() + 864e5)) throw new Error('Not an opened lead');
  });
  var lock = LockService.getScriptLock(); lock.waitLock(20000);
  try {
    var ss = getSpreadsheet_(false), old = ss.getSheetByName('Lead History'), seed = old ? [] : histSeed_(ss), sh = old || sheetOf_(ss, 'Lead History', HIST_COLS), at = {}, add = [];
    /* the ' keeps the number, the address and the day as text, whatever they look like */
    var line = function (r) { return ["'" + normId_(r[0]), "'" + String(r[1] || '').slice(0, 200), "'" + r[2], new Date(+r[3]), r[4] === 'Zillow' ? 'Zillow' : 'CRM']; };
    var take = function (r) { add.push(line(r)); at[normId_(r[0]) + '|' + r[2]] = { t: +r[3], i: add.length - 1 }; };
    histRows_(sh, HIST_MAX).forEach(function (r) { at[r[0] + '|' + r[2]] = { t: r[3], row: r[5] }; });
    seed.forEach(take);
    rows.forEach(function (r) {
      var had = at[normId_(r[0]) + '|' + r[2]];
      if (!had) { take(r); return; }
      if (+r[3] <= had.t) return;
      had.t = +r[3]; if (had.row) sh.getRange(had.row, 1, 1, 5).setValues([line(r)]); else add[had.i] = line(r);
    });
    if (add.length) {
      var from = sh.getLastRow() + 1, more = from + add.length - 1 - sh.getMaxRows();
      if (more > 0) sh.insertRowsAfter(sh.getMaxRows(), more);
      sh.getRange(from, 1, add.length, 5).setValues(add);
    }
    SpreadsheetApp.flush();
    return rows.length;
  } finally { lock.releaseLock(); }
}
