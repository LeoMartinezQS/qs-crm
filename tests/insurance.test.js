// Run: node tests/insurance.test.js   (the backend's Steadily lookup, with Google's services faked; no internet needed)
var assert = require('assert'), fs = require('fs'), vm = require('vm'), path = require('path');
var P = {}, asked = [], reply = { estimate: { annual_premium: 1624.4, sqft: 1170, year_built: 1956, coverages: { dwelling_limit: 249000, all_other_perils_deductible: '2500' } }, check_eligibility: { eligible: true, reasons: [] } }, code = 200;
var box = { console: console, JSON: JSON, Math: Math, Date: Date, String: String, Object: Object,
  checkKey_: function (k) { if (k !== 'good') throw new Error('Access denied'); },
  LockService: { getScriptLock: function () { return { waitLock: function () {}, releaseLock: function () {} }; } },
  Utilities: { formatDate: function () { return '20261223'; } },
  PropertiesService: { getScriptProperties: function () { return { getProperty: function (n) { return n in P ? P[n] : null; }, setProperty: function (n, v) { P[n] = v; }, deleteProperty: function (n) { delete P[n]; }, getProperties: function () { return Object.assign({}, P); } }; } },
  UrlFetchApp: { fetch: function (u, o) { var b = JSON.parse(o.payload); asked.push(b); return { getResponseCode: function () { return code; }, getContentText: function () { return 'event: message\ndata: ' + JSON.stringify({ result: { isError: false, structuredContent: reply[b.params.name] } }) + '\n\n'; } }; } } };
vm.createContext(box); vm.runInContext(fs.readFileSync(path.join(__dirname, '../apps-script/CRM-backend-insurance.gs'), 'utf8'), box);
var home = { address: '4097 E 150th St', city: 'Cleveland', state: 'oh', zip: '44128-1234', name: 'Leo', price: 5 }, go = function (a) { return box.insEstimate('good', a); };
assert.throws(function () { box.insEstimate('bad', home); }, /Access denied/); assert.strictEqual(asked.length, 0);
var a = go(home); assert.strictEqual(a.yr, 1624); assert.strictEqual(a.sqft, 1170); assert.strictEqual(a.eligible, true); assert.strictEqual(asked.length, 2);
assert.deepStrictEqual(Object.keys(asked[1].params.arguments).sort(), ['city', 'state', 'street_address', 'zip_code'], 'only the address is sent');
go(home); go(Object.assign({}, home, { address: '4097 e 150th st.' })); assert.strictEqual(asked.length, 2, 'the same home is asked once');
assert.strictEqual(go({ address: 'Main St', state: 'OH', zip: '44128' }).none, 'address');
code = 500; assert.strictEqual(go(Object.assign({}, home, { address: '1 A St' })).none, 'busy'); code = 200; assert.strictEqual(go(Object.assign({}, home, { address: '1 A St' })).yr, 1624, 'a failure is not saved');
P.INSN_20261223 = '40'; assert.strictEqual(go(Object.assign({}, home, { address: '2 A St' })).none, 'limit'); assert.strictEqual(go(home).yr, 1624);
P = { INSN_20261222: '9', 'INS_old|1': JSON.stringify({ yr: 1, on: 5 }) }; go(home); assert.ok(!('INSN_20261222' in P) && !('INS_old|1' in P));
console.log('insurance lookup tests passed');
