// Run: node tests/status.test.js   (the backend's automatic lead status, with Google's services faked; no internet needed)
var assert = require('assert'), fs = require('fs'), vm = require('vm'), path = require('path');
var COLS = ['Lead ID', 'Status', 'Address'], rows, log, dropped, P = {}, rules = ['old rule'], valid = 0;
var rule = function () { var o = {}; ['whenTextEqualTo', 'setBackground', 'setRanges', 'requireValueInList', 'setAllowInvalid', 'build'].forEach(function (m) { o[m] = function () { return o; }; }); return o; };
var sheet = { getMaxRows: function () { return 9; }, getConditionalFormatRules: function () { return rules; }, setConditionalFormatRules: function (r) { rules = r; },
  getRange: function (r, c) { return { getValue: function () { return rows[r - 2][c - 1]; }, setValue: function (v) { rows[r - 2][c - 1] = v; }, setDataValidation: function () { valid++; } }; } };
var box = { TZ: 'UTC', CFG: { STATUSES: [] }, checkKey_: function (k) { if (k !== 'good') throw new Error('Access denied'); },
  LockService: { getScriptLock: function () { return { waitLock: function () {}, releaseLock: function () {} }; } }, Utilities: { formatDate: function () { return 'now'; } },
  PropertiesService: { getScriptProperties: function () { return { getProperty: function (n) { return P[n] || null; }, setProperty: function (n, v) { P[n] = v; } }; } },
  SpreadsheetApp: { flush: function () {}, newConditionalFormatRule: rule, newDataValidation: rule }, CacheService: { getScriptCache: function () { return { removeAll: function (k) { dropped = k; } }; } },
  getSpreadsheet_: function () { return { getSheetByName: function () { return sheet; } }; }, dataVer_: function () { return '7'; }, normId_: String, userEmail_: function () { return 'me'; },
  col_: function (c) { return COLS.indexOf(c) + 1; }, findRow_: function (s, id) { var i = rows.findIndex(function (r) { return r[0] === id; }); return i < 0 ? -1 : i + 2; },
  logActivity_: function (ss, id, a, t, d) { log.push(t + ': ' + d); } };
vm.createContext(box); vm.runInContext(fs.readFileSync(path.join(__dirname, '../apps-script/CRM-backend-auto-status.gs'), 'utf8'), box);
function go(now, to) { rows = [['1', now, '1 A St']]; log = []; var r = box.autoStatus('good', '1', to); assert.strictEqual(rows[0][1], r.status || now); return r; }
assert.throws(function () { box.autoStatus('bad', '1', 'Lead Checked'); }, /Access denied/);
assert.throws(function () { go('New', 'Dead'); }, /Not an automatic/); assert.throws(function () { go('New', 'constructor'); }, /Not an automatic/);
assert.ok(go('New', 'Lead Checked').moved); assert.deepStrictEqual(log, ['Status: New to Lead Checked (automatic)']); assert.deepStrictEqual(Array.from(dropped), ['L7_1', 'B7']);
assert.ok(go('', 'Lead Checked').moved); assert.ok(go('New', 'Lead Calculated').moved); assert.ok(go('Lead Checked', 'Lead Calculated').moved);
assert.ok(!go('Lead Calculated', 'Lead Checked').moved, 'never backwards');
['Researching', 'Contacted Agent', 'Follow Up', 'Offer Sent', 'Negotiating', 'Under Contract', 'Closed', 'Dead'].forEach(function (s) { ['Lead Checked', 'Lead Calculated'].forEach(function (t) { assert.strictEqual(go(s, t).status, s); assert.strictEqual(log.length, 0); }); });
assert.strictEqual(valid, 1, 'the list is updated once'); assert.strictEqual(rules.length, 3); assert.strictEqual(rules[0], 'old rule');
console.log('automatic status tests passed');
