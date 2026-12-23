/**
 * Reads a home's tax bills from the county tax office's public page for the CRM (Dec 23, 2026). To be added to the CRM backend Apps Script.
 *
 * 1. Paste everything in this file into the backend.
 * 2. doPost fns: add  taxBill: taxBill
 * 3. Deploy > Manage deployments > edit the current web app > Version: New version > Deploy (same /exec link).
 *
 * The page itself cannot read these sites because they do not let other sites in, a server can. DeKalb County, GA only for now:
 * its parcel page is open to everyone, with no sign-in, terms to accept or human check. The link is built here from the parcel
 * number, one lead at a time, and each answer is kept for 6 hours.
 */
var TAX_BILL_PAGES = { dekalb: { id: /^\d\d \d{3} [0-9A-Z]{2} \d{3}$/, url: 'https://publicaccess.dekalbtaxga.gov/datalets/datalet.aspx?usesearch=no&pin=' } };

/** q = {county: 'dekalb', id: parcel number}. Returns {year, bill, due, fees: [[name, amount]]}: the newest bill, everything unpaid on all years, the flat fees on it. */
function taxBill(k, q) {
  checkKey_(k);
  q = q || {};
  var site = Object.prototype.hasOwnProperty.call(TAX_BILL_PAGES, String(q.county)) ? TAX_BILL_PAGES[q.county] : null, id = String(q.id || '').trim();
  if (!site || !site.id.test(id)) throw new Error('Not a parcel the CRM can look up');
  var cache = CacheService.getScriptCache(), kept = cache.get('TB1' + q.county + id);
  if (kept) return JSON.parse(kept);
  var years = {}, due = 0;
  taxBillRows_(site.url + encodeURIComponent(id), 5).forEach(function (c) {
    if (!/^20\d\d$/.test(c[0])) return;
    years[c[0]] = (years[c[0]] || 0) + taxBillNum_(c[2]); /* Atlanta homes have a county and a city bill for each year */
    due += taxBillNum_(c[4]);
  });
  var year = Object.keys(years).sort().pop();
  if (!year) throw new Error('The tax page has no bills for this parcel');
  var fees = {};
  taxBillRows_(site.url + encodeURIComponent(id) + '&mode=pdet_parent&jur=000&taxyr=' + year, 7).forEach(function (c) { if (c[1] === 'SAC') fees[c[2]] = (fees[c[2]] || 0) + taxBillNum_(c[4]); });
  var out = { year: +year, bill: Math.round(years[year] * 100) / 100, due: Math.round(due * 100) / 100, fees: Object.keys(fees).map(function (n) { return [n, Math.round(fees[n] * 100) / 100]; }) };
  cache.put('TB1' + q.county + id, JSON.stringify(out), 21600);
  return out;
}
function taxBillNum_(s) { return +String(s).replace(/[$,\s]/g, '') || 0; }
/** The rows of a page that have exactly n cells, as plain text. */
function taxBillRows_(url, n) {
  var res = UrlFetchApp.fetch(url, { muteHttpExceptions: true, followRedirects: false });
  if (res.getResponseCode() !== 200) throw new Error('Tax page error ' + res.getResponseCode());
  return (res.getContentText().match(/<tr[^>]*>[\s\S]*?<\/tr>/gi) || []).map(function (r) {
    return (r.match(/<td[^>]*>[\s\S]*?<\/td>/gi) || []).map(function (c) { return c.replace(/<[^>]*>/g, '').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').trim(); });
  }).filter(function (c) { return c.length === n; });
}
