// Run: node tests/addlead.test.js   (the backend's addLead, with Google's services faked; no internet needed)
var assert = require('assert'), fs = require('fs'), vm = require('vm'), path = require('path');
var COLS = ['Lead ID', 'Status', 'Tier', 'Reason', 'List Price', 'Address', 'City', 'State', 'ZIP', 'County', 'Beds', 'Baths', 'SqFt', 'Year Built', 'Type', 'Agent Name', 'Agent Phone', 'Agent Email',
  'Listing URL', 'Listing Status', 'First Seen', 'Last Seen', 'Description', 'Lead Type', 'Value Est', 'Rent Est', 'Rent Source', 'Repair Est', 'Est Loan Balance', 'Est Existing Payment', 'HOA', 'Math'];
var rows = [], log = [], held = 0, max = 3;
var sheet = { getLastRow: function () { return rows.length + 1; }, getMaxRows: function () { return max; }, insertRowsAfter: function (r, n) { max += n; },
  getRange: function (r, c, n, w) { return { getValues: function () { return rows.slice(r - 2, r - 2 + n); }, setValues: function (v) { assert.ok(r <= max, 'row exists'); assert.strictEqual(v[0].length, w); assert.strictEqual(r, rows.length + 2, 'only ever a new row'); rows.push(v[0]); } }; } };
var none = function () {};
var box = { LEAD_COLS: COLS, checkKey_: function (k) { if (k !== 'good') throw new Error('Access denied'); }, LockService: { getScriptLock: function () { return { waitLock: function () { held++; }, releaseLock: function () { held--; } }; } },
  SpreadsheetApp: { flush: none }, getSpreadsheet_: function () { return { getSheetByName: function () { return sheet; } }; }, migrateLeads_: none, ensureStatuses_: none, applyLeadFormats_: none, bumpVer_: none,
  col_: function (c) { var i = COLS.indexOf(c); assert.ok(i >= 0, c); return i + 1; }, normId_: String, today_: function () { return '2026-12-25'; }, num_: function (v) { return v === '' ? '' : isNaN(+v) ? '' : +v; },
  logActivity_: function (ss, id, a, t, d) { log.push(t + ': ' + d); }, getLead_: function (id) { var r = rows.filter(function (x) { return String(x[0]) === String(id); })[0], o = {}; COLS.forEach(function (c, i) { o[c] = r[i]; }); return o; } };
vm.createContext(box); vm.runInContext(fs.readFileSync(path.join(__dirname, '../apps-script/CRM-backend-add-lead.gs'), 'utf8'), box);
var home = { Address: '12 North Main Street', City: 'Akron', State: 'oh', ZIP: '44306', Beds: '3', Type: 'single_family', 'Agent Phone': '+13305550100', Description: '=HYPERLINK("x")', 'Listing URL': 'javascript:alert(1)',
  calc: { asking: 65000, rent: 950, cOffer: 48000, bad: 'text', nope: Infinity }, result: 'DSCR cash: offer $48,000' };
assert.throws(function () { box.addLead('bad', home); }, /Access denied/);
[{ Address: '' }, { City: '' }, { State: 'Ohio?' .slice(0, 1) }, { ZIP: '443' }].forEach(function (x) { assert.throws(function () { box.addLead('good', Object.assign({}, home, x)); }, /needed|needs/); });
assert.strictEqual(rows.length, 0);
var a = box.addLead('good', home), l = a.lead;
assert.strictEqual(a.existed, false); assert.strictEqual(l['Lead ID'].length, 13); assert.strictEqual(l.State, 'OH'); assert.strictEqual(l['List Price'], 65000); assert.strictEqual(l['Rent Est'], 950); assert.strictEqual(l['Value Est'], '');
assert.strictEqual(l['Agent Phone'], "'+13305550100"); assert.strictEqual(l.Description[0], "'"); assert.strictEqual(l['Listing URL'], '');
assert.deepStrictEqual(JSON.parse(l.Math), { calc: { asking: 65000, rent: 950, cOffer: 48000 } }); assert.deepStrictEqual(log, ['Note: Added from the calculator. DSCR cash: offer $48,000']);
assert.ok(box.byHand_(rows[0]));
var b = box.addLead('good', Object.assign({}, home, { Address: '12 N Main St.' })); assert.ok(b.existed); assert.strictEqual(b.lead['Lead ID'], l['Lead ID']); assert.strictEqual(rows.length, 1); assert.strictEqual(log.length, 1);
assert.ok(!box.addLead('good', Object.assign({}, home, { Address: '12 N Main St #4' })).existed); assert.ok(!box.addLead('good', Object.assign({}, home, { ZIP: '44307' })).existed);
assert.ok(!box.addLead('good', Object.assign({}, home, { Address: '14 N Main St' })).existed); assert.strictEqual(new Set(rows.map(function (r) { return r[0]; })).size, 4);
assert.strictEqual(box.addrKey_('5 Oak Ave Apt 2'), box.addrKey_('5 Oak Avenue, Unit #2')); assert.strictEqual(held, 0);
console.log('add lead tests passed');
