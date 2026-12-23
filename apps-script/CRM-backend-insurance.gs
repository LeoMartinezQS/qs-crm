/**
 * Steadily landlord insurance estimate for one home (Dec 23, 2026). To be added to the CRM backend Apps Script ("QuickSell Homes CRM").
 *
 * 1. Paste everything in this file into the backend (a new file "Insurance.gs" in the same project is fine).
 * 2. doPost fns: add  insEstimate: insEstimate
 * 3. Deploy > Manage deployments > edit the current web app > Version: New version > Deploy (same /exec link).
 *
 * Why it is here: Steadily's public tool (https://mcp.steadily.com/mcp, no sign-in, free) does not answer a web page directly.
 * Rules it keeps: one home per press of "Double check costs", never a list; the answer is saved, so the same home is not asked again
 * for 180 days; at most 40 new homes a day. Only the property address is sent. No name, email, phone or price.
 * The price is the premium before fees and taxes. It is an estimate, not a quote.
 */
var INS_URL = 'https://mcp.steadily.com/mcp', INS_DAYS = 180, INS_DAILY = 40, INS_KEEP = 1200;

/** a = { address, city, state, zip }. Returns { yr, sqft, year, cover, ded, eligible, why, on } or { none: reason }. */
function insEstimate(k, a) {
  checkKey_(k);
  a = a || {};
  var street = String(a.address || '').trim().slice(0, 120), city = String(a.city || '').trim().slice(0, 60),
      state = String(a.state || '').trim().toUpperCase(), zip = String(a.zip || '').slice(0, 5);
  if (!/^\d+\S*\s+\S/.test(street) || !/^[A-Z]{2}$/.test(state) || !/^\d{5}$/.test(zip)) return { none: 'address' };
  var props = PropertiesService.getScriptProperties(), id = 'INS_' + (street + '|' + zip).toLowerCase().replace(/[^a-z0-9|]+/g, ' ').replace(/ *\| */, '|');
  var lock = LockService.getScriptLock(); lock.waitLock(30000);
  try {
    var had = JSON.parse(props.getProperty(id) || 'null');
    if (had && Date.now() - had.on < INS_DAYS * 864e5) return had;
    var day = 'INSN_' + Utilities.formatDate(new Date(), 'UTC', 'yyyyMMdd'), used = +props.getProperty(day) || 0;
    if (used >= INS_DAILY) return { none: 'limit' };
    if (!used) insTidy_(props, day);
    props.setProperty(day, String(used + 1));
    var where = { street_address: street, city: city, state: state, zip_code: zip };
    var ok = insAsk_('check_eligibility', where), est = insAsk_('estimate', where);
    if (est.error === 'service_error' || ok.error === 'rate_limited' || ok.error === 'service_error') return { none: 'busy' };
    var out = est.annual_premium > 0
      ? { yr: Math.round(est.annual_premium), sqft: est.sqft || null, year: est.year_built || null, cover: (est.coverages || {}).dwelling_limit || null,
          ded: (est.coverages || {}).all_other_perils_deductible || null, eligible: ok.eligible === null || ok.eligible === undefined ? null : !!ok.eligible,
          why: (ok.reasons || []).map(function (r) { return r.message; }).join(' ').slice(0, 300), on: Date.now() }
      : { none: est.error || 'no_estimate', on: Date.now() };
    props.setProperty(id, JSON.stringify(out));
    return out;
  } finally { lock.releaseLock(); }
}

/** One call to the public tool. The answer comes as a single "data:" line. */
function insAsk_(tool, args) {
  var res = UrlFetchApp.fetch(INS_URL, { method: 'post', contentType: 'application/json', muteHttpExceptions: true,
    headers: { Accept: 'application/json, text/event-stream' },
    payload: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: tool, arguments: args } }) });
  if (res.getResponseCode() !== 200) return { error: res.getResponseCode() === 429 ? 'rate_limited' : 'service_error' };
  var text = res.getContentText(), line = text.split('\n').filter(function (l) { return l.indexOf('data:') === 0; }).pop();
  var j; try { j = JSON.parse(line ? line.slice(5) : text); } catch (e) { return { error: 'service_error' }; }
  return j.result && !j.result.isError && j.result.structuredContent || { error: 'service_error' };
}

/** Once a day: drops old day counters, expired answers and, past INS_KEEP homes, the oldest ones. */
function insTidy_(props, today) {
  var all = props.getProperties(), rows = [];
  Object.keys(all).forEach(function (n) {
    if (n.indexOf('INSN_') === 0 && n !== today) props.deleteProperty(n);
    else if (n.indexOf('INS_') === 0) { var on = 0; try { on = JSON.parse(all[n]).on || 0; } catch (e) {} rows.push([n, on]); }
  });
  rows.sort(function (x, y) { return y[1] - x[1]; }).forEach(function (r, i) { if (i >= INS_KEEP || Date.now() - r[1] > INS_DAYS * 864e5) props.deleteProperty(r[0]); });
}
