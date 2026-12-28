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
assert.deepStrictEqual([r.rows[0].mineHow, r.rows[0].mineAt], ['text', ago(30)], 'what he wrote last, and when');
assert.deepStrictEqual([r.rows[1].say, r.rows[1].days, r.rows[1].phone], ['What is the rent?', 4, '3305550100']);
assert.deepStrictEqual(r.sent.map(function (x) { return [x.id, x.got]; }), [['8', ''], ['1', 'answer'], ['5', ''], ['2', '']], 'newest first, with who answered');
assert.strictEqual(plain(ctx.module.exports.list([lead('9', 'Contacted Agent')], { 9: [out(100, 'Rent?', '2165550199')] }, {}, {}, day, now)).rows[0].phone, '3305550100', 'a number that is no longer on the lead is not used');

// nothing written since: only the mark comes back, and the Leads tab is not read
var reads = 0, tab = function (rows) { return { getLastRow: function () { return rows; }, getRange: function () { reads++; return { getValues: function () { return []; } }; } }; };
var G = { module: { exports: {} }, checkKey_: function (k) { assert.strictEqual(k, 'K'); }, props_: function () { return { getProperty: function () { return null; } }; }, Utilities: { formatDate: function () { return '2026-12-28 12'; } }, getSpreadsheet_: function () { return { getSheetByName: function (n) { return n === 'Activity' ? tab(5) : null; } }; } };
vm.runInNewContext(gs, G); assert.deepStrictEqual(plain(vm.runInNewContext("notes('K', '5/0/0//2026-12-28 12')", G)), { mark: '5/0/0//2026-12-28 12' }); assert.strictEqual(reads, 0);

// the query: the right columns, the ids that were missing, dates, and newer lines of the log win
var asked = [], cols = ['Lead ID', 'Status', 'x', 'Follow Up', 'Address', 'City', 'State', 'Agent Name', 'Agent Phone', 'Extra Phones', 'Tier'];
Object.assign(G, { col_: function (n) { return n === 'Tier' ? 28 : cols.indexOf(n) + 1; }, normId_: function (x) { return String(x).replace(/\D/g, ''); }, ScriptApp: { getOAuthToken: function () { return 't'; } }, encodeURIComponent: encodeURIComponent,
  UrlFetchApp: { fetch: function (u) { var q = decodeURIComponent(u.split('tq=')[1]); asked.push(q); var id = /A = '(\d+)'/.exec(q);
    return { getResponseCode: function () { return 200; }, getContentText: function () { return '/*O_o*/\ngoogle.visualization.Query.setResponse(' + JSON.stringify({ table: { cols: [{ type: 'string' }], rows: [{ c: [{ v: id ? id[1] : '11' }, { v: 'Follow Up' }, { v: 'Date(2026,0,5,9,0,0)' }, null, { v: 'Akron' }] }] } }) + ');'; } }; } } });
var got = plain(vm.runInNewContext("noteLeads_({ getId: function () { return 'S'; } }, ['11', '12'])", G));
assert.deepStrictEqual(got.map(function (l) { return [l['Lead ID'], l.Status, l['Follow Up'], l.Address, l.City]; }), [['11', 'Follow Up', '2026-01-05', '', 'Akron'], ['12', 'Follow Up', '2026-01-05', '', 'Akron']]);
assert.ok(/^select A,B,D,E,F,G,H,AB where /.test(asked[0]) && asked.length === 2, asked[0]);
G.LS = got; G.AC = [[new Date(now - 6e4), 11, '', 'Status', 'Follow Up to Dead'], [new Date(now - 36e5), 12, '', 'Status', 'Follow Up to Dead'], [new Date(now - 6e4), 12, '', 'Follow up', 'Next date: 2026-12-31']]; G.NOW = now; G.Date = Date;
assert.deepStrictEqual(plain(vm.runInNewContext('noteNew_(LS, AC, NOW)', G)).map(function (l) { return [l.Status, l['Follow Up']]; }), [['Dead', '2026-01-05'], ['Follow Up', '2026-12-31']]);

// phones: read once, kept, and read again after an edit
var kept = {}, ranges = 0; G.CacheService = { getScriptCache: function () { return { get: function (k) { return kept[k] || null; }, put: function (k, v) { kept[k] = v; } }; } }; G.findRow_ = function (sh, id) { return +id; };
G.SS = { getSheetByName: function () { return { getLastRow: function () { return 9; }, getRange: function (r, c, n) { ranges++; return n ? { getValues: function () { return [1, 2, 3, 4, 5, 6, 7, 8].map(function (i) { return [c === 1 ? i : c === 9 ? 3305550100 + i : '']; }); } } : { getValue: function () { return c === 9 ? '3305550999' : ''; } }; } }; } };
var P = function (acts) { G.L6 = [1, 2, 3, 4, 5, 6].map(function (i) { return { 'Lead ID': String(i), Status: 'Contacted Agent' }; }); G.AC = acts; vm.runInNewContext('notePhones_(SS, L6, AC, NOW)', G); return G.L6[5]['Agent Phone']; };
assert.strictEqual(P([]), '3305550106'); assert.strictEqual(ranges, 3); assert.strictEqual(P([]), '3305550106'); assert.strictEqual(ranges, 3, 'the second time nothing is read');
assert.strictEqual(P([[new Date(now + 5), 6, '', 'Contact', 'Agent Phone: x to y']]), '3305550999');
console.log('notes: ok');
