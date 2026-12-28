// Run: node tests/notes.test.js   (what the backend gives the follow-up note on the laptop; no internet needed)
var assert = require('assert'), fs = require('fs'), path = require('path'), vm = require('vm');
var gs = fs.readFileSync(path.join(__dirname, '../apps-script/CRM-backend-notes.gs'), 'utf8'), js = fs.readFileSync(path.join(__dirname, '../flags.js'), 'utf8');
var from = "  var SKIPPED =", part = function (s, end) { return s.slice(s.indexOf(from), s.indexOf(end)); };
assert.strictEqual(part(gs, '  /* end mark */'), part(js, '  var X = { read'), 'the rules in the backend are the rules of the page');

var now = Date.parse('2026-12-28T10:00:00Z'), ago = function (h) { return now - h * 36e5; }, day = function (ms) { return new Date(ms).toISOString().slice(0, 10); };
var lead = function (id, st, more) { return Object.assign({ 'Lead ID': id, Status: st, 'Follow Up': '', Address: id + ' Oak St', City: 'Akron', State: 'OH', 'Agent Name': 'Pat Example', 'Agent Phone': '(330) 555-0100', 'Extra Phones': '3305550111' }, more); };
var out = function (h, s, n) { return [ago(h), 'Text', 'Text sent to +1' + (n || '3305550100') + ': ' + s]; }, inn = function (h, s) { return [ago(h), 'Text', 'Quo text received from +13305550111: ' + s]; };
var ctx = { module: { exports: {} } }; vm.runInNewContext(gs, ctx); var plain = function (x) { return JSON.parse(JSON.stringify(x)); };
var r = plain(ctx.module.exports.list([
  lead('1', 'Contacted Agent'), lead('2', 'Contacted Agent'), lead('3', 'New'), lead('4', 'Lead Checked'), lead('5', 'Dead'), lead('6', 'Contacted Agent', { 'Follow Up': '2026-12-30' }), lead('7', 'Lead Checked'), lead('8', 'Contacted Agent')
], { 1: [inn(1, 'Yes it is'), out(30, 'Is it available?')], 2: [out(100, 'What is the rent?')], 5: [out(50, 'Still there?')], 8: [out(2, 'Is it available?')] }, { 2: 1, 5: 1, 6: 1, 7: 1 }, {}, day, now));
assert.deepStrictEqual(r.rows.map(function (x) { return [x.id, x.kind, x.why, x.star]; }), [['1', 'dispo', 'back', false], ['2', 'ask', 'text', true], ['6', '', '', true], ['7', 'open', 'looked', true]], 'flagged and starred, never the passed or the untouched');
assert.deepStrictEqual([r.rows[0].say, r.rows[0].mine, r.rows[0].phone], ['Yes it is', 'Is it available?', '3305550111'], 'answers go to the number they wrote from');
assert.deepStrictEqual([r.rows[1].say, r.rows[1].days, r.rows[1].phone], ['What is the rent?', 4, '3305550100']);
assert.deepStrictEqual(r.sent.map(function (x) { return [x.id, x.got]; }), [['8', ''], ['1', 'answer'], ['5', ''], ['2', '']], 'newest first, with who answered');
assert.strictEqual(plain(ctx.module.exports.list([lead('9', 'Contacted Agent')], { 9: [out(100, 'Rent?', '2165550199')] }, {}, {}, day, now)).rows[0].phone, '3305550100', 'a number that is no longer on the lead is not used');

// nothing written since: only the mark comes back, and the Leads tab is not read
var reads = 0, tab = function (rows) { return { getLastRow: function () { return rows; }, getRange: function () { reads++; return { getValues: function () { return []; } }; } }; };
var G = { module: { exports: {} }, checkKey_: function (k) { assert.strictEqual(k, 'K'); }, props_: function () { return { getProperty: function () { return null; } }; }, Utilities: { formatDate: function () { return '2026-12-28 12'; } }, getSpreadsheet_: function () { return { getSheetByName: function (n) { return n === 'Activity' ? tab(5) : null; } }; } };
vm.runInNewContext(gs, G); assert.deepStrictEqual(plain(vm.runInNewContext("notes('K', '5/0/0//2026-12-28 12')", G)), { mark: '5/0/0//2026-12-28 12' }); assert.strictEqual(reads, 0);
console.log('notes: ok');
