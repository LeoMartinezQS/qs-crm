// Run: node tests/duplicates.test.js   (the backend's one-lead-per-home step of the sync, with Google's services faked; no internet needed)
var assert = require('assert'), fs = require('fs'), vm = require('vm'), path = require('path');
var COLS = ['Lead ID', 'Status', 'Priority', 'Follow Up', 'Offer Amount', 'Assigned To', 'Last Contact', 'Last Note', 'Tier', 'Reason', 'Days on Market', 'List Price', 'Price Change', 'Address', 'City', 'ZIP', 'County', 'Beds', 'Baths', 'SqFt', 'Year Built', 'List Date',
  'Agent Name', 'Agent Phone', 'Agent Email', 'Office', 'Broker', 'Listing URL', 'Listing Status', 'First Seen', 'Last Seen', 'Description', 'Math', 'Contact Edited'];
var saved, log, acts;
function sheet(rows) { return { getLastRow: function () { return rows.length + 1; }, getMaxColumns: function () { return 26; }, insertColumnsAfter: function () {}, getMaxRows: function () { return 1000; }, insertRowsAfter: function () {},
  getRange: function (r) { return { getValues: function () { return rows; }, setValues: function (v) { v.forEach(function (x) { assert.strictEqual(x.length, COLS.length + 2); }); if (r > 1) saved = saved.concat(v); } }; } }; }
var box = { LEAD_COLS: COLS, NUM_COLS: ['Beds', 'Baths', 'SqFt', 'Year Built'], col_: function (c) { var i = COLS.indexOf(c); assert.ok(i >= 0, c); return i + 1; }, normId_: function (x) { return String(x).replace(/\D/g, ''); }, today_: function () { return '2026-12-25'; },
  num_: function (v) { return v === '' || v === undefined ? '' : isNaN(+v) ? '' : +v; }, logActivity_: function (s, id, a, t, d) { log.push(d); }, sheetOf_: function (s, n) { assert.strictEqual(n, 'Removed duplicates'); return sheet(saved); } };
vm.createContext(box); ['add-lead', 'no-duplicates'].forEach(function (f) { vm.runInContext(fs.readFileSync(path.join(__dirname, '../apps-script/CRM-backend-' + f + '.gs'), 'utf8'), box); });
var HEAD = ['property_id', 'address', 'zip', 'list_price', 'listing_status', 'url', 'days_on_market', 'agent_name', 'beds', 'sqft'], idx = {}; HEAD.forEach(function (h, i) { idx[h] = i; });
function lead(o) { return COLS.map(function (c) { return c in o ? o[c] : c === 'Status' ? 'New' : c === 'Listing Status' ? 'Active' : c === 'Address' ? '12 N Main St' : c === 'ZIP' ? 44306 : ''; }); }
function item(o) { return HEAD.map(function (h) { return h in o ? String(o[h]) : h === 'address' ? '12 North Main Street' : h === 'zip' ? '44306' : ''; }); }
function run(rows, feed, touched) {
  saved = []; log = []; acts = (touched || []).map(function (x) { return [x]; });
  var f = {}; Object.keys(feed || {}).forEach(function (k) { f[k] = item(feed[k]); });
  var r = box.oneLeadPerHome_({ getSheetByName: function () { return sheet(acts); } }, rows.map(lead), f, idx);
  return { ids: r.rows.map(function (x) { return x[0]; }).join(), feed: Object.keys(f).join(), seen: Object.keys(r.seen).join(), gone: r.gone, get: function (i, c) { return r.rows[i][COLS.indexOf(c)]; } };
}
var A = { 'Lead ID': '1' }, B = { 'Lead ID': '2', Address: '12 North Main Street' }, r;
/* twice in the CRM */
r = run([A, Object.assign({}, B, { Status: 'Offer Sent' })]); assert.strictEqual(r.ids, '2'); assert.strictEqual(saved.length, 1); assert.strictEqual(saved[0][1], '2'); assert.strictEqual(saved[0][2], '1'); assert.strictEqual(log.length, 1);
r = run([A, B], {}, ['2']); assert.strictEqual(r.ids, '2'); /* a text or call in the timeline counts as work */
r = run([A, B]); assert.strictEqual(r.ids, '1');
r = run([Object.assign({}, A, { 'Listing Status': 'Off Market' }), B]); assert.strictEqual(r.ids, '2');
r = run([A, B], { 2: {} }); assert.strictEqual(r.ids, '2'); assert.strictEqual(r.feed, '2');
r = run([A, B], { 1: {}, 2: {} }); assert.strictEqual(r.ids, '1'); assert.strictEqual(r.feed, '1', 'the removed one does not come back');
r = run([Object.assign({}, A, { 'Last Note': 'x' }), Object.assign({}, B, { Status: 'Dead' })]); assert.strictEqual(r.ids, '1,2'); assert.strictEqual(r.gone, 0);
r = run([A, Object.assign({}, B, { ZIP: '44307' })]); assert.strictEqual(r.ids, '1,2');
r = run([A, Object.assign({}, B, { Address: '12 N Main St Unit 2' })]); assert.strictEqual(r.ids, '1,2');
r = run([Object.assign({}, A, { Beds: 2, SqFt: 900 }), Object.assign({}, B, { Beds: 3, SqFt: 1300 })]); assert.strictEqual(r.ids, '1,2');
r = run([Object.assign({}, A, { Address: '' }), Object.assign({}, B, { Address: '' }), { 'Lead ID': '3', Address: '0 Main St' }, { 'Lead ID': '4', Address: '0 Main St' }]); assert.strictEqual(r.ids, '1,2,3,4', 'no house number is never compared');
/* added by hand, then found by the scan */
var H = { 'Lead ID': '1798000000000', Tier: 'M', Status: 'Lead Calculated', 'List Price': 65000, Math: '{"calc":{"asking":65000}}', 'Agent Name': 'Mine', 'Contact Edited': 'Yes' };
r = run([H], { 7: { list_price: 60000, url: 'u7', agent_name: 'Theirs', days_on_market: 4, beds: 3 } });
assert.strictEqual(r.ids, '1798000000000'); assert.strictEqual(r.feed, ''); assert.strictEqual(r.gone, 0); assert.strictEqual(r.get(0, 'List Price'), 60000); assert.strictEqual(r.get(0, 'Price Change'), -5000); assert.strictEqual(r.get(0, 'Agent Name'), 'Mine');
assert.strictEqual(r.get(0, 'Math'), H.Math); assert.strictEqual(r.get(0, 'Listing URL'), 'u7'); assert.strictEqual(r.get(0, 'Beds'), 3); assert.strictEqual(r.seen, H['Lead ID']);
r = run([Object.assign({}, H, { 'Listing URL': 'u7' })], { 7: { listing_status: 'Expired', url: 'u7' } }); assert.strictEqual(r.get(0, 'Listing Status'), 'Expired');
r = run([H], { 7: { listing_status: 'Expired', url: 'u7' } }); assert.strictEqual(r.get(0, 'Listing Status'), 'Active'); assert.strictEqual(r.feed, '');
/* listed again under a new number */
r = run([Object.assign({}, A, { 'Listing Status': 'Off Market' })], { 9: {} }); assert.strictEqual(r.ids, '9'); assert.strictEqual(r.feed, '9'); assert.strictEqual(r.get(0, 'First Seen'), '2026-12-25');
r = run([Object.assign({}, A, { Status: 'Offer Sent', 'Listing Status': 'Expired', 'List Price': 90000 })], { 1: { listing_status: 'Expired' }, 9: { list_price: 80000 } });
assert.strictEqual(r.ids, '1'); assert.strictEqual(r.get(0, 'Listing Status'), 'Active'); assert.strictEqual(r.get(0, 'List Price'), 80000); assert.strictEqual(r.feed, ''); assert.strictEqual(r.seen, '1');
/* ordinary days */
r = run([A], { 1: {}, 5: { address: '9 Oak Ave' } }); assert.strictEqual(r.ids, '1'); assert.strictEqual(r.feed, '1,5');
r = run([], { 5: { address: '9 Oak Ave' }, 6: { address: '9 Oak Avenue' } }); assert.strictEqual(r.feed.split(',').length, 1);
console.log('duplicate tests passed');
