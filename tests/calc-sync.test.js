// Run: node tests/calc-sync.test.js   (one set of calculator numbers on every device: the backend with Google faked, and calc-sync.js; no internet needed)
var assert = require('assert'), fs = require('fs'), vm = require('vm'), path = require('path'), K = 'abcdef0123456789abcdef';
var B = require('./calc-backend-fake.js')([{ 'Lead ID': '9000000001', Address: '12 N Main St', City: 'Akron', State: 'OH', ZIP: '44306', 'List Price': 65000, 'Listing Status': 'Off Market' },
  { 'Lead ID': '9000000002', Address: '12 North Main Street', City: 'Akron', State: 'OH', ZIP: 44306, 'List Price': 60000, 'Listing Status': 'Active' }, { 'Lead ID': '9000000003', Address: '5 Oak Ave', City: 'Boston', State: 'MA', ZIP: 2118, 'List Price': 1 }]);
var ask = function (fn) { var r = B.run({ k: K, fn: fn, args: [].slice.call(arguments, 1) }); if (!r.ok) throw new Error(r.error); return r.data; };

// ---- the backend ----
assert.strictEqual(B.run({ k: 'bad', fn: 'calcNumbers' }).error, 'Access denied'); assert.strictEqual(B.run({ k: 'bad', fn: 'saveCalcs', args: [[{ id: '1' }]] }).error, 'Access denied'); assert.strictEqual(B.run({ k: 'bad', fn: 'calcHome', args: ['1', '2'] }).error, 'Access denied');
assert.deepStrictEqual(ask('calcNumbers', 0), { rows: [], rate: 7.78 }); assert.ok(!B.tabs['Calculator Numbers'], 'reading makes no tab');
assert.throws(function () { ask('saveCalcs', [{ id: '=1+1', n: {} }]); }, /Not a lead number/); assert.throws(function () { ask('saveCalcs', []); }, /Not a list/);
ask('saveCalcs', [{ id: '9000000002', home: '12 n main st|44306', n: { rent: 950, bad: 'x', '=a': 1, cOffer: 40000 } }]);
var one = ask('calcNumbers', 0).rows[0]; assert.deepStrictEqual(one[1], { rent: 950, cOffer: 40000 }); assert.strictEqual(one[2], null);
ask('saveCalcs', [{ id: '9000000002', c: { m: { t: 5 } } }]); var two = ask('calcNumbers', one[3]).rows[0]; assert.deepStrictEqual(two[1], { rent: 950, cOffer: 40000 }, 'saving the lookups leaves the numbers alone'); assert.ok(two[3] > one[3]);
assert.deepStrictEqual(ask('calcNumbers', two[3]).rows, []); ask('saveCalcs', [{ id: '9000000002', n: null }]); assert.strictEqual(ask('calcNumbers', 0).rows[0][1], null, 'reset'); assert.deepStrictEqual(ask('calcNumbers', 0).rows[0][2], { m: { t: 5 } });
ask('saveCalcs', [{ id: '9000000003', c: { m: { t: 6 } } }]); assert.strictEqual(ask('calcNumbers', 0).rows[1][1], false, 'never typed in');
var h = ask('calcHome', '12 n. Main St.', '44306'); assert.strictEqual(h.lead['Lead ID'], '9000000002', 'listed twice: the one on the market'); assert.strictEqual(h.calc[0], '9000000002'); assert.strictEqual(ask('calcHome', '5 oak avenue', '02118').lead['Lead ID'], '9000000003'); assert.strictEqual(ask('calcHome', '99 Oak Ave', '02118').lead, null);

// ---- two devices ----
B.tabs['Calculator Numbers'].rows.length = 1;
function device(local) {
  var store = Object.assign({}, local), W = { online: true, drawn: 0, store: store, setTimeout: setTimeout, clearTimeout: clearTimeout, setInterval: function () {}, addEventListener: function () {}, document: { visibilityState: 'visible', addEventListener: function () {} }, KEY: K, TEAM: '',
    localStorage: { getItem: function (k) { return k in store ? store[k] : null; }, setItem: function (k, v) { store[k] = String(v); }, removeItem: function (k) { delete store[k]; }, key: function (i) { return Object.keys(store)[i]; }, get length() { return Object.keys(store).length; } },
    S: { allLeads: [{ 'Lead ID': '9000000002', Address: '12 N Main St', ZIP: '44306' }], meta: { dscrRate: 7.78 } }, CK: {}, DSR: {}, RYC: 0, TKC: 0, $: function () { return {}; }, calcAgain: function () { W.drawn++; },
    callQ: function (fn) { var a = [].slice.call(arguments, 1); return new Promise(function (ok, no) { setImmediate(function () { if (!W.online) return no(new Error('offline')); try { ok(ask.apply(null, [fn].concat(a))); } catch (e) { no(e); } }); }); } };
  W.window = W; vm.createContext(W); vm.runInContext(fs.readFileSync(path.join(__dirname, '../calc-sync.js'), 'utf8'), W);
  W.L = W.S.allLeads[0]; W.CK.L = W.L; W.CK.v = {}; W.type = function (n) { if (n) store['qs_calc_9000000002'] = JSON.stringify(n); else delete store['qs_calc_9000000002']; W.CALCS.changed(W.L); return W.CALCS.send(); };
  W.has = function (id) { var r = store['qs_calc_' + (id || '9000000002')]; return r == null ? null : JSON.parse(r); }; return W;
}
var tick = function () { return new Promise(function (r) { setTimeout(r, 30); }); };
(async function () {
  var A = device({ 'qs_calc_9000000001': '{"rent":700}', qs_calc_draft: '{"rent":1}' }), Z = device({});
  await A.CALCS.pull(); await tick(); await Z.CALCS.pull(); await tick(); assert.deepStrictEqual(Z.has('9000000001'), { rent: 700 }, 'numbers typed before this existed reach the other device'); assert.strictEqual(B.tabs['Calculator Numbers'].rows.length, 2, 'a draft is never sent');
  await A.type({ rent: 900 }); await Z.CALCS.pull(); assert.deepStrictEqual(Z.has(), { rent: 900 }); assert.strictEqual(Z.drawn, 1, 'the open calculator is drawn again');
  await Z.type({ rent: 900, cOffer: 41000 }); await A.CALCS.pull(); assert.deepStrictEqual(A.has(), { rent: 900, cOffer: 41000 }); var n = A.drawn; await A.CALCS.pull(); assert.strictEqual(A.drawn, n, 'nothing new: nothing is drawn');
  // no internet: kept, not overwritten by the other device, and sent later
  A.online = false; await A.type({ rent: 1000 }); assert.deepStrictEqual(A.has(), { rent: 1000 }); await Z.type({ rent: 800 }); A.online = true; await A.CALCS.pull(); await tick(); assert.deepStrictEqual(A.has(), { rent: 1000 }); await Z.CALCS.pull(); assert.deepStrictEqual(Z.has(), { rent: 1000 }, 'the latest change wins');
  await Z.type(null); await A.CALCS.pull(); assert.strictEqual(A.has(), null, 'a reset reaches the other device');
  // the loan rate is one for all leads
  B.props.DSCR_RATE = '7.25'; await A.CALCS.pull(); assert.strictEqual(A.S.meta.dscrRate, 7.25);
  // a lead whose taxes were saved first does not lose the numbers typed on this device
  ask('saveCalcs', [{ id: '9000000003', c: { m: { t: 1 } } }]); var C = device({ 'qs_calc_9000000003': '{"rent":555}' }); await C.CALCS.pull(); await tick(); assert.deepStrictEqual(C.has('9000000003'), { rent: 555 }); await A.CALCS.pull(); assert.deepStrictEqual(A.has('9000000003'), { rent: 555 });
  // two devices had different numbers before: the CRM's are used, and the old ones are kept aside
  var D = device({ 'qs_calc_9000000003': '{"rent":1}' }); await D.CALCS.pull(); assert.deepStrictEqual(D.has('9000000003'), { rent: 555 }); assert.strictEqual(D.store['qs_calcwas_9000000003'], '{"rent":1}');
  console.log('calculator sync tests passed');
})().catch(function (e) { console.error(e); process.exit(1); });
