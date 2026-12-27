// Run: node tests/stars.test.js   (starred homes: the backend tab with Google faked, and the page's own list; no internet needed)
var assert = require('assert'), fs = require('fs'), vm = require('vm'), path = require('path');
var read = function (f) { return fs.readFileSync(path.join(__dirname, '..', f), 'utf8'); };

// ---- the backend ----
var tab = null, locked = 0;
var strip = function (v) { return typeof v === 'string' ? v.replace(/^'/, '') : v; };
var sheet = function (cols) { var rows = [cols]; return { rows: rows, getLastRow: function () { return rows.length; }, appendRow: function (r) { rows.push(r.map(strip)); }, deleteRow: function (n) { rows.splice(n - 1, 1); },
  getRange: function (r, c, n, w) { return { getValues: function () { return rows.slice(r - 1, r - 1 + n).map(function (x) { return x.slice(c - 1, c - 1 + w); }); } }; } }; };
var G = { checkKey_: function (k) { if (k !== 'good') throw new Error('Access denied'); }, normId_: String, getSpreadsheet_: function () { return { getSheetByName: function () { return tab; } }; },
  sheetOf_: function (ss, n, cols) { assert.strictEqual(n, 'Starred'); return tab || (tab = sheet(cols)); }, SpreadsheetApp: { flush: function () {} },
  LockService: { getScriptLock: function () { return { waitLock: function () { locked++; }, releaseLock: function () { locked--; } }; } } };
vm.createContext(G); vm.runInContext(read('apps-script/CRM-backend-stars.gs'), G);
var plain = function (x) { return JSON.parse(JSON.stringify(x)); };
var api = { stars: function () { return plain(G.stars('good')); }, saveStars: function (c) { return plain(G.saveStars('good', c)); } };
assert.throws(function () { G.stars('bad'); }, /Access denied/); assert.throws(function () { G.saveStars('bad', []); }, /Access denied/);
assert.deepStrictEqual(api.stars(), [], 'reading makes no tab'); assert.strictEqual(tab, null);
assert.throws(function () { api.saveStars([['=1+1', 1, '']]); }, /Not a lead number/); assert.throws(function () { api.saveStars('x'); }, /Not a list/);
assert.deepStrictEqual(api.saveStars([['11', true, '1 a st|44101'], ['22', true, '2 b st|44102'], ['11', true, '1 a st|44101']]), [['11', '1 a st|44101'], ['22', '2 b st|44102']]);
assert.deepStrictEqual(api.saveStars([['11', false, ''], ['99', false, '']]), [['22', '2 b st|44102']]); assert.strictEqual(locked, 0);

// ---- the page ----
function device(leads, online) {
  var store = {}, W = { online: online, sent: 0, localStorage: { getItem: function (k) { return k in store ? store[k] : null; }, setItem: function (k, v) { store[k] = v; } }, Event: function () {}, document: { addEventListener: function () {}, dispatchEvent: function () {} },
    S: { allLeads: leads, f: {}, view: 'dash' }, $: function () { return null; }, $$: function () { return []; }, esc: String, toast: function () {}, softRender: function () {},
    callQ: function (fn, a) { return new Promise(function (ok, no) { setImmediate(function () { if (!W.online) return no(new Error('Unknown action')); if (fn === 'saveStars') W.sent++; ok(api[fn](a)); }); }); } };
  W.window = W; vm.createContext(W); vm.runInContext(read('stars.js'), W); W.STARS.follow(); return W;
}
var L = function (id, a, z) { return { 'Lead ID': id, Address: a, ZIP: z }; }, tick = function () { return new Promise(function (r) { setTimeout(r, 30); }); };
(async function () {
  var a = L('1', '5 Oak St', '43605'), b = L('22', '2 B St', '44102'), c = L('3', '7 Elm St', '43605');
  var W = device([a, b, c], true); W.STARS.load(); await tick();
  assert.ok(W.STARS.is(b) && !W.STARS.is(a), 'a star made on another device shows here');
  W.STARS.set(a, true); W.STARS.set(c, true); W.STARS.set(c, false); assert.ok(W.STARS.is(a), 'at once'); await tick();
  assert.deepStrictEqual(api.stars().map(function (r) { return r[0]; }).sort(), ['1', '22'], 'the last tap wins'); assert.strictEqual(W.STARS.count(), '2');
  // backend not switched on yet, or no internet: kept here, sent later
  W.online = false; W.STARS.set(c, true); W.STARS.set(b, false); await tick(); assert.ok(W.STARS.is(c) && !W.STARS.is(b)); assert.strictEqual(api.stars().length, 2);
  W.online = true; W.STARS.load(); await tick(); assert.deepStrictEqual(api.stars().map(function (r) { return r[0]; }).sort(), ['1', '3']);
  // listed again under a new number: the star follows the address, and can be taken off
  var again = L('777', '5 OAK ST', '43605'), X = device([again, c], true); X.STARS.load(); await tick();
  assert.ok(X.STARS.is(again)); X.STARS.set(again, false); await tick(); assert.ok(!X.STARS.is(again)); assert.deepStrictEqual(api.stars(), [['3', '7 elm st|43605']]);
  console.log('star tests passed');
})().catch(function (e) { console.error(e); process.exit(1); });
