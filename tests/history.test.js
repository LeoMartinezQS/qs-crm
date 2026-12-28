// Run: node tests/history.test.js   (leads that were opened: the backend tab with Google faked, and the page's own list; no internet needed)
var assert = require('assert'), fs = require('fs'), vm = require('vm'), path = require('path');
var read = function (f) { return fs.readFileSync(path.join(__dirname, '..', f), 'utf8'); }, plain = function (x) { return JSON.parse(JSON.stringify(x)); };
var day = function (t) { return new Date(t).toLocaleDateString('en-CA', { timeZone: 'Africa/Cairo' }); };

// ---- the backend ----
var tabs = {}, locked = 0, strip = function (v) { return typeof v === 'string' ? v.replace(/^'/, '') : v; };
function sheet(cols, max) { var rows = [cols]; max = max || 3; return { rows: rows, getLastRow: function () { return rows.length; }, getMaxRows: function () { return max; }, insertRowsAfter: function (at, n) { max += n; },
  getRange: function (r, c, n, w) { return { getValues: function () { return rows.slice(r - 1, r - 1 + n).map(function (x) { return x.slice(c - 1, c - 1 + w); }); }, setValues: function (v) { assert.ok(r - 1 + v.length <= max, 'past the end of the tab'); v.forEach(function (x, i) { rows[r - 1 + i] = x.map(strip); }); } }; } }; }
var G = { checkKey_: function (k) { if (k !== 'good') throw new Error('Access denied'); }, normId_: function (id) { var s = String(id).trim(); return s.replace(/\D/g, '') || s; }, getSpreadsheet_: function () { return { getSheetByName: function (n) { return tabs[n] || null; } }; },
  sheetOf_: function (ss, n, cols) { return tabs[n] || (tabs[n] = sheet(cols)); }, SpreadsheetApp: { flush: function () {} }, Date: Date, Utilities: { formatDate: function (d, tz) { return d.toLocaleDateString('en-CA', { timeZone: tz }); } },
  LockService: { getScriptLock: function () { return { waitLock: function () { locked++; }, releaseLock: function () { locked--; } }; } } };
vm.createContext(G); vm.runInContext(read('apps-script/CRM-backend-history.gs'), G);
var api = { leadHistory: function () { return plain(G.leadHistory('good')); }, saveHistory: function (r) { return G.saveHistory('good', r); } };
var T = Date.now() - 5 * 864e5, row = function (id, t, w) { return [id, id + ' A St|44101', day(t), t, w || 'CRM']; };
assert.throws(function () { G.leadHistory('bad'); }, /Access denied/); assert.throws(function () { G.saveHistory('bad', []); }, /Access denied/);
assert.deepStrictEqual(api.leadHistory(), []);
tabs.Activity = sheet(['When', 'Lead ID', 'Address', 'Type', 'Details'], 99);
tabs.Activity.rows.push([new Date(T), '7', '7 Old St', 'Status', 'New to Lead Checked (automatic)'], [new Date(T + 6e4), '7', '7 Old St', 'Status', 'Lead Checked to Lead Calculated (automatic)'], [new Date(T), '8', '8 Old St', 'Status', 'New to Dead'], [new Date(T), '9', '9 Old St', 'Call', 'to Lead Checked (automatic)']);
assert.deepStrictEqual(api.leadHistory(), [['7', '7 Old St', day(T), T + 6e4, 'CRM']], 'the days before come from the Activity tab'); assert.ok(!tabs['Lead History'], 'reading makes no tab');
[[['=1+1', '', day(T), T]], [['1', '', 'x', T]], [['1', '', day(T), 5]], 'x'].forEach(function (b) { assert.throws(function () { api.saveHistory(b); }, /Not a/); });
var N = Date.now() - 36e5; api.saveHistory([row('1', N), row('2', N + 1), row('1', N + 9, 'Zillow')]);
assert.deepStrictEqual(api.leadHistory().map(function (r) { return [r[0], r[3], r[4]]; }), [['7', T + 6e4, 'CRM'], ['1', N + 9, 'Zillow'], ['2', N + 1, 'CRM']]);
api.saveHistory([row('2', N + 50), row('1', N)]); assert.strictEqual(api.leadHistory().length, 3, 'one line a day'); assert.deepStrictEqual(api.leadHistory().map(function (r) { return r[3]; }), [T + 6e4, N + 9, N + 50], 'the latest time wins'); assert.strictEqual(locked, 0);

// ---- the page ----
function device(leads, online) {
  var store = {}, W = { online: online, KEY: 'k', TEAM: '', S: { allLeads: leads }, addEventListener: function () {}, document: { addEventListener: function () {}, getElementById: function () { return null; } }, $: function () { return null; }, $$: function () { return []; },
    localStorage: { getItem: function (k) { return k in store ? store[k] : null; }, setItem: function (k, v) { store[k] = v; } }, setTimeout: function (f, ms) { return setTimeout(f, ms / 100); }, clearTimeout: clearTimeout,
    callQ: function (fn, a) { return new Promise(function (ok, no) { setImmediate(function () { if (!W.online) return no(new Error('Unknown action')); ok(api[fn](plain(a || []))); }); }); } };
  W.window = W; vm.createContext(W); vm.runInContext(read('history.js'), W); W.ids = function () { return plain(W.HIST.list()).map(function (r) { return r[0]; }); }; return W;
}
var tick = function (ms) { return new Promise(function (r) { setTimeout(r, ms || 90); }); }, L = function (id) { return { 'Lead ID': id, Address: id + ' A St', ZIP: '44101' }; };
(async function () {
  tabs['Lead History'] = undefined; tabs.Activity = undefined;
  var W = device([L('11'), L('12'), L('13')], false);
  W.HIST.opened('11', true); assert.deepStrictEqual(W.ids(), ['11'], 'a pressed lead shows at once');
  W.S.navWant = '12'; W.HIST.opened('12', false); W.S.navWant = '13'; W.HIST.opened('13', false); await tick();
  assert.deepStrictEqual(W.ids(), ['13', '11'], 'a lead only passed with Next does not count');
  W.HIST.closed(); await tick(5); W.HIST.opened('11', true); await tick(); assert.deepStrictEqual(W.ids(), ['11', '13'], 'opened again: back on top, once');
  assert.ok(!tabs['Lead History'], 'backend not switched on yet: kept here'); W.online = true; W.HIST.load(); await tick();
  assert.deepStrictEqual(api.leadHistory().map(function (r) { return r[0]; }).sort(), ['11', '13'], 'and sent later');
  var X = device([L('11')], true); X.HIST.load(); await tick(); assert.deepStrictEqual(X.ids(), ['11', '13'], 'another device has the same list');
  console.log('history tests passed');
})().catch(function (e) { console.error(e); process.exit(1); });
