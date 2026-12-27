/**
 * Leads added by hand from the CRM's Calculator page (Dec 25, 2026). To be added to the CRM backend Apps Script ("QuickSell Homes CRM").
 *
 * 1. Paste everything in this file into the backend.
 * 2. doPost fns: add  addLead: addLead
 * 3. importCsv_: the daily sync marks every Active lead that is not in the bot's list as Off Market. Leads added by hand are never in
 *    that list, so   if (!feed[String(row[cId])] && row[cLS] === 'Active')   becomes
 *                    if (!feed[String(row[cId])] && row[cLS] === 'Active' && !byHand_(row))
 * 4. purgeAuctions_: the same sync deletes leads whose text mentions an auction or a government owner. Notes typed by hand must not do
 *    that, so in  var keep = vals.filter(function (r) {  add  if (byHand_(r)) return true;  as the first thing inside.
 * 5. Deploy > Manage deployments > edit the current web app > Version: New version > Deploy (same /exec link).
 *
 * It only ever adds a row. When the home is already a lead, that lead is returned as it is and nothing is written.
 */
var HAND_TIER = 'M';
function byHand_(row) { return row[col_('Tier') - 1] === HAND_TIER; }

/** o = {Address, City, State, ZIP, Beds, ..., calc: {what was typed in the calculator}, result: one line for the timeline, looked: added by a star, a call, a text or an offer on Zillow, no numbers typed}. Returns {lead, existed}. */
function addLead(k, o) {
  checkKey_(k);
  o = o || {};
  var txt = function (n, max) { return String(o[n] === null || o[n] === undefined ? '' : o[n]).replace(/\s+/g, ' ').trim().slice(0, max || 120); };
  var address = txt('Address'), city = txt('City', 60), state = txt('State', 2).toUpperCase(), zip = txt('ZIP', 5), calc = {}, given = o.calc || {};
  if (!/[A-Za-z0-9]/.test(address) || !city) throw new Error('The address and city are needed');
  if (!/^[A-Z]{2}$/.test(state)) throw new Error('The state needs two letters');
  if (!/^\d{5}$/.test(zip)) throw new Error('The ZIP needs 5 numbers');
  Object.keys(given).slice(0, 60).forEach(function (n) { if (/^[a-z]\w{1,14}$/i.test(n) && typeof given[n] === 'number' && isFinite(given[n])) calc[n] = given[n]; });
  var pos = function (n) { return calc[n] > 0 ? calc[n] : ''; }, url = txt('Listing URL', 500);

  var lock = LockService.getScriptLock(); lock.waitLock(20000);
  try {
    var ss = getSpreadsheet_(false), sh = ss.getSheetByName('Leads');
    migrateLeads_(sh);
    var n = sh.getLastRow() - 1, had = n > 0 ? sh.getRange(2, 1, n, LEAD_COLS.length).getValues() : [], ids = {}, want = addrKey_(address), at = -1;
    var cA = col_('Address') - 1, cZ = col_('ZIP') - 1;
    had.forEach(function (r, i) { ids[normId_(r[0])] = 1; if (at < 0 && ('00000' + String(r[cZ]).replace(/-.*/, '')).slice(-5) === zip && addrKey_(r[cA]) === want) at = i; });
    if (at >= 0) return { lead: getLead_(had[at][0]), existed: true };

    /* 13 digits, so it can never be a listing's own 10-digit number */
    var id = Date.now(); while (ids[String(id)]) id++; id = String(id);
    var today = today_(), row = LEAD_COLS.map(function () { return ''; }), set = function (c, v) { row[col_(c) - 1] = typeof v === 'string' ? handText_(v) : v; };
    set('Lead ID', id); set('Status', o.looked ? 'Lead Checked' : 'Lead Calculated'); set('Tier', HAND_TIER); set('Lead Type', 'Added by you'); set('Reason', o.looked ? 'Added from its Zillow page' : 'Added from the calculator'); set('Listing Status', 'Active');
    set('First Seen', today); set('Last Seen', today);
    set('Address', address); set('City', city); set('State', state); set('ZIP', zip); set('County', txt('county', 60)); set('Type', txt('Type', 30));
    ['Beds', 'Baths', 'SqFt', 'Year Built'].forEach(function (c) { set(c, num_(txt(c, 12))); });
    set('List Price', pos('asking')); set('Value Est', pos('arv')); set('Repair Est', pos('repairs')); set('HOA', pos('hoa')); set('Est Loan Balance', pos('bal')); set('Est Existing Payment', pos('piti'));
    set('Rent Est', pos('rent')); set('Rent Source', calc.rent > 0 ? 'Typed in the calculator' : '');
    ['Agent Name', 'Agent Phone', 'Agent Email'].forEach(function (c) { set(c, txt(c)); });
    set('Listing URL', /^https?:\/\//i.test(url) ? url : ''); set('Description', String(o.Description || '').trim().slice(0, 4000));
    set('Math', JSON.stringify({ calc: calc }));

    ensureStatuses_(sh);
    if (n + 2 > sh.getMaxRows()) { sh.insertRowsAfter(sh.getMaxRows(), 200); applyLeadFormats_(sh); }
    sh.getRange(n + 2, 1, 1, LEAD_COLS.length).setValues([row]);
    logActivity_(ss, id, handText_(address), 'Note', (o.looked ? 'Added from its Zillow page.' : 'Added from the calculator.') + (o.result ? ' ' + txt('result', 300) : ''));
    SpreadsheetApp.flush(); bumpVer_();
    return { lead: getLead_(id), existed: false };
  } finally { lock.releaseLock(); }
}
/** Text that starts like a formula stays text in the Sheet. */
function handText_(v) { return /^[=+\-@']/.test(v) ? "'" + v : v; }
/** "12 North Main Street, Unit 4" and "12 N Main St #4" are the same home. */
function addrKey_(a) {
  var W = { STREET: 'ST', AVENUE: 'AVE', AV: 'AVE', ROAD: 'RD', DRIVE: 'DR', LANE: 'LN', COURT: 'CT', PLACE: 'PL', BOULEVARD: 'BLVD', CIRCLE: 'CIR', TERRACE: 'TER', PARKWAY: 'PKWY', HIGHWAY: 'HWY', TRAIL: 'TRL', SQUARE: 'SQ',
    NORTH: 'N', SOUTH: 'S', EAST: 'E', WEST: 'W', NORTHEAST: 'NE', NORTHWEST: 'NW', SOUTHEAST: 'SE', SOUTHWEST: 'SW', APARTMENT: '#', APT: '#', UNIT: '#', SUITE: '#', STE: '#' };
  return String(a || '').toUpperCase().replace(/#/g, ' # ').replace(/[^A-Z0-9# ]+/g, ' ').trim().split(/\s+/).map(function (w) { return W.hasOwnProperty(w) ? W[w] : w; }).join(' ').replace(/(# )+/g, '#');
}
