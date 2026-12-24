/**
 * One lead per home (Dec 25, 2026). To be added to the CRM backend Apps Script ("QuickSell Homes CRM"), after CRM-backend-add-lead.gs (it uses addrKey_ and byHand_).
 *
 * 1. Paste everything in this file into the backend.
 * 2. importCsv_: replace  values = mergeDuplicateLeads_(ss, values);  with
 *      values = mergeDuplicateLeads_(ss, values);
 *      var twins = oneLeadPerHome_(ss, values, feed, idx); values = twins.rows;
 * 3. importCsv_: in the line that sets Off Market, after  !byHand_(row)  add  && !twins.seen[String(row[cId])]
 * 4. importCsv_: after  var gone = purgeAuctions_(ss);  add  if (twins.gone) summary += ', ' + twins.gone + ' duplicate' + (twins.gone > 1 ? 's' : '') + ' removed';
 * 5. Deploy a new version (same /exec link).
 *
 * Runs in every sync, daily or from the Sync button. The same home = same street address (St = Street, N = North, Unit 4 = #4) and same ZIP.
 * - Two leads for one home: the one you worked on stays, the untouched one is removed. When both are untouched, the one still listed stays.
 *   When both were worked on, both stay, because each has its own history.
 * - The scan finds a home you already have under a new listing number: no second lead. Your lead takes the new price and listing status.
 * Every removed lead is first copied to the "Removed duplicates" tab.
 */
function homeOf_(address, zip) {
  var k = addrKey_(address), z = ('00000' + String(zip || '').replace(/-.*/, '')).slice(-5);
  return /^[1-9]\d*[A-Z]? .*[A-Z]/.test(k) && z !== '00000' ? k + '|' + z : ''; /* no house number (land, hidden addresses): never compared */
}
/** Two flats sold without their unit numbers share an address, so when beds and size are both known and both differ it is not the same home. */
function notSame_(a, b) {
  var off = function (x, y) { x = Number(x); y = Number(y); return x > 0 && y > 0 && x !== y; };
  return off(a.beds, b.beds) && off(a.sqft, b.sqft);
}

function oneLeadPerHome_(ss, rows, feed, idx) {
  var C = {}, seen = {}, groups = {}, drop = {}, saved = [], worked = null;
  ['Status', 'Priority', 'Follow Up', 'Offer Amount', 'Assigned To', 'Last Contact', 'Last Note', 'Address', 'ZIP', 'Beds', 'SqFt', 'Listing Status', 'First Seen', 'Last Seen', 'List Price', 'Price Change', 'Days on Market',
    'Listing URL', 'Agent Name', 'Agent Phone', 'Agent Email', 'Office', 'Broker', 'List Date', 'Description', 'Contact Edited', 'Baths', 'Year Built', 'County'].forEach(function (n) { C[n] = col_(n) - 1; });
  var facts = function (r) { return { beds: r[C.Beds], sqft: r[C.SqFt] }; };
  var isWorked = function (r) {
    if (byHand_(r)) return true;
    if (r[C.Status] && r[C.Status] !== 'New') return true;
    if (['Priority', 'Follow Up', 'Offer Amount', 'Assigned To', 'Last Contact', 'Last Note', 'Contact Edited'].some(function (n) { return r[C[n]] !== '' && r[C[n]] !== null; })) return true;
    if (!worked) {
      worked = {}; var act = ss.getSheetByName('Activity'), n = act ? act.getLastRow() - 1 : 0;
      if (n > 0) act.getRange(2, 2, n, 1).getValues().forEach(function (x) { worked[normId_(x[0])] = 1; });
    }
    return !!worked[normId_(r[0])];
  };
  var find = function (home, f) { return (groups[home] || []).filter(function (r) { return !drop[r[0]] && !notSame_(facts(r), f); }); };

  rows.forEach(function (r) { var h = homeOf_(r[C.Address], r[C.ZIP]); if (h) (groups[h] = groups[h] || []).push(r); });

  /* 1. homes that are in the CRM twice */
  Object.keys(groups).forEach(function (h) {
    if (groups[h].length < 2) return;
    var rank = function (r) { return (isWorked(r) ? 100 : 0) + (r[C['Listing Status']] === 'Active' ? 10 : 0) + (feed[String(r[0])] ? 1 : 0); };
    var by = groups[h].map(function (r, i) { return { r: r, i: i, k: rank(r) }; }).sort(function (a, b) { return b.k - a.k || (String(b.r[C['Last Seen']]) > String(a.r[C['Last Seen']]) ? 1 : 0) - (String(a.r[C['Last Seen']]) > String(b.r[C['Last Seen']]) ? 1 : 0) || a.i - b.i; });
    by.forEach(function (x, i) {
      if (!i || x.k >= 100) return;
      var stay = by.slice(0, i).filter(function (y) { return !drop[y.r[0]] && !notSame_(facts(y.r), facts(x.r)); })[0];
      if (stay) { drop[x.r[0]] = 1; saved.push([new Date(), String(stay.r[0])].concat(x.r)); }
    });
  });
  if (saved.length) {
    var keepIn = sheetOf_(ss, 'Removed duplicates', ['Removed', 'Kept lead'].concat(LEAD_COLS)), at = keepIn.getLastRow() + 1, wide = LEAD_COLS.length + 2;
    if (keepIn.getMaxColumns() < wide) keepIn.insertColumnsAfter(keepIn.getMaxColumns(), wide - keepIn.getMaxColumns());
    if (keepIn.getMaxRows() < at + saved.length) keepIn.insertRowsAfter(keepIn.getMaxRows(), saved.length + 50);
    keepIn.getRange(1, 1, 1, wide).setValues([['Removed', 'Kept lead'].concat(LEAD_COLS)]);
    keepIn.getRange(at, 1, saved.length, wide).setValues(saved);
    logActivity_(ss, '-', '', 'System', 'Removed ' + saved.length + ' duplicate lead' + (saved.length > 1 ? 's' : '') + '. Copies are in the "Removed duplicates" tab.');
    rows = rows.filter(function (r) { return !drop[r[0]]; });
  }

  /* 2. listings from the scan whose home is already here under another number */
  var have = {}, fresh = {}; rows.forEach(function (r) { have[String(r[0])] = 1; });
  var src = function (id, n) { return idx[n] === undefined ? '' : feed[id][idx[n]]; }, active = function (id) { return (src(id, 'listing_status') || 'Active') === 'Active'; };
  Object.keys(feed).filter(function (id) { return !have[id]; }).sort(function (a, b) { return active(b) - active(a); }).forEach(function (id) {
    var h = homeOf_(src(id, 'address'), src(id, 'zip')), f = { beds: src(id, 'beds'), sqft: src(id, 'sqft') }; if (!h) return;
    var r = find(h, f)[0];
    if (!r) { /* a new home, unless the scan itself lists it twice */
      if ((fresh[h] || []).some(function (x) { return !notSame_(x, f); })) delete feed[id]; else (fresh[h] = fresh[h] || []).push(f);
      return;
    }
    var own = String(r[0]), same = seen[own] || (r[C['Listing URL']] && String(r[C['Listing URL']]) === String(src(id, 'url')));
    if (feed[own] && (seen[own] || !active(id) || active(own))) { delete feed[id]; return; }
    if (!active(id) && !same) { delete feed[id]; return; } /* an old, ended listing says nothing new */
    if (!isWorked(r)) { /* nothing was done on it: it simply becomes the new listing */
      delete feed[own]; r[0] = id; r[C['First Seen']] = today_(); return;
    }
    var now = num_(src(id, 'list_price')), was = num_(r[C['List Price']]);
    if (now !== '') { if (was !== '' && was !== now) r[C['Price Change']] = now - was; r[C['List Price']] = now; }
    r[C['Listing Status']] = src(id, 'listing_status') || 'Active'; r[C['Last Seen']] = today_(); r[C['Days on Market']] = num_(src(id, 'days_on_market')); r[C['Listing URL']] = src(id, 'url') || r[C['Listing URL']];
    [['Agent Name', 'agent_name'], ['Agent Phone', 'agent_phone'], ['Agent Email', 'agent_email'], ['Office', 'office_name'], ['Broker', 'broker_name'], ['List Date', 'list_date'], ['County', 'county'], ['Description', 'text'],
      ['Beds', 'beds'], ['Baths', 'baths'], ['SqFt', 'sqft'], ['Year Built', 'year_built']].forEach(function (p) {
      var v = src(id, p[1]); if (r[C[p[0]]] !== '' && r[C[p[0]]] !== null || v === '' || (r[C['Contact Edited']] === 'Yes' && /^Agent/.test(p[0]))) return;
      r[C[p[0]]] = NUM_COLS.indexOf(p[0]) >= 0 ? num_(v) : String(v).slice(0, 4000);
    });
    seen[own] = 1; delete feed[id]; delete feed[own];
  });
  return { rows: rows, seen: seen, gone: saved.length };
}
