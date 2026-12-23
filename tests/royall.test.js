// Run: node tests/royall.test.js   (checks the Royall buy box and calculator math in index.html)
var fs = require('fs'), vm = require('vm'), assert = require('assert');
var html = fs.readFileSync(__dirname + '/../index.html', 'utf8');
function cut(from, to) { var a = html.indexOf(from), b = html.indexOf(to, a); assert.ok(a >= 0 && b > a, from); return html.slice(a, b); }
var code = 'var window={};var S={meta:{dscrRate:7.78}},localStorage={getItem:function(){return null},setItem:function(){}};function priceOff(l){return false}\n' +
  cut('function isFresh', '/* ---------- ') + cut('function ptGroup', 'S.f=(function') + cut('function isShortSale', 'try{S.showSS') +
  cut('var RY={', 'var RANKS=') + cut('var CPMT=', '/* one DSCR') + cut('function dscrRate', 'var DSR=') + cut('function rentOf', 'function rentNow') + cut('var CBAL=', 'function cCashAt');
var c = {}; vm.createContext(c); vm.runInContext(code, c);
function near(a, b, t) { assert.ok(Math.abs(a - b) <= (t || 1), a + ' is not close to ' + b); }
function lead(o) { return Object.assign({ 'Listing Status': 'Active', Tier: 'E', Type: 'single_family', Beds: 4, SqFt: 2000, 'List Price': 300000, 'Value Est': 310000,
  'Rent Est': 2900, 'Est Loan Balance': 100000, 'Repair Est': 3000, Math: JSON.stringify({ tax_mo: 250, ins_mo: 125, hoa_mo: 0 }) }, o || {}); }
var v = c.calcDefaults(lead()), r = c.ryModel(v);
// $300,000 at 75% = $225,000. Payment by the standard formula, worked out here on its own.
var i = 0.0778 / 12, pi = 225000 * i * Math.pow(1 + i, 360) / (Math.pow(1 + i, 360) - 1);
near(r.loan, 225000); near(r.pi, pi, 0.01); near(r.dscr, 2900 / (pi + 375), 0.0001);
near(r.left, 225000 - 100000 - 60000 - 12000 - 10000 - 3000); near(r.carry, 140000);
near(r.maxFee, 50000); near(r.pay, 388); assert.ok(r.ltr >= 0);
assert.strictEqual(c.fitsRoyall(lead()), 'fit');
// The "prices that work" range really is the edge on both sides.
var bal = c.calcDefaults(lead({ 'Est Loan Balance': 140000 })), b = c.ryModel(bal);
var at = function (p, o) { return c.ryModel(Object.assign({}, bal, { ryPrice: p }, o || {})); };
assert.ok(at(b.lo).left >= 0 && at(b.lo - 1000).left < 0 || b.lo === 280000 || b.lo === 300000, 'low end');
assert.ok(b.lo >= 280000, 'seller may owe at most half');
var noCap = Object.assign({}, bal, { arv: 0 }), hi = c.ryModel(noCap).hi;
assert.ok(c.ryModel(Object.assign({}, noCap, { ryPrice: hi })).dscr >= 1.1 && c.ryModel(Object.assign({}, noCap, { ryPrice: hi + 1500 })).dscr < 1.1, 'high end');
// Changing the fee moves the money left over dollar for dollar, and the biggest fee leaves nothing over.
near(c.ryModel(Object.assign({}, v, { fee: 5000 })).left - r.left, 5000);
var m = c.ryModel(Object.assign({}, v, { fee: r.maxFee })); assert.ok(m.left >= 0 && m.left < 100);
// One miss is close, two misses is out, unknown is never counted as a pass.
assert.strictEqual(c.fitsRoyall(lead({ SqFt: 1400 })), 'close');
assert.strictEqual(c.fitsRoyall(lead({ SqFt: 1400, Beds: 2 })), '');
assert.strictEqual(c.fitsRoyall(lead({ 'Rent Est': '' })), '');
assert.strictEqual(c.fitsRoyall(lead({ 'Est Loan Balance': 200000 })), 'close', 'owing over half is one miss, not two');
assert.strictEqual(c.fitsRoyall(lead({ Type: 'condos' })), '');
assert.strictEqual(c.fitsRoyall(lead({ 'Listing Status': 'Expired' })), '');
var u = lead({ 'Est Loan Balance': '' }), uv = c.calcDefaults(u);
assert.strictEqual(c.ryChecks(u, uv, c.ryModel(uv)).filter(function (x) { return /owes half/.test(x[0]); })[0][1], null, 'unknown mortgage stays unknown');
// The lead list has no Math, mortgage or repair columns: they are worked back from DSCR and equity and must agree with the lead page.
var full = lead(), pit = 2900 / (pi + 375), slim = lead({ DSCR: Math.round(pit * 100) / 100, 'Est Equity': 210000 });
delete slim.Math; delete slim['Est Loan Balance']; delete slim['Repair Est'];
var a = c.ryModel(c.ryVals(full)), z = c.ryModel(c.ryVals(slim));
near(a.dscr, z.dscr, 0.01); near(a.owe, z.owe); assert.strictEqual(c.fitsRoyall(slim), 'fit');
assert.strictEqual(c.ryLabel(lead({ 'Est Loan Balance': '' })), 'Fits on ZIP rent, mortgage unknown');
assert.strictEqual(c.ryLabel(lead({ Tier: 'Y' })), 'Fits Royall');
// No tax or insurance on the lead: 2% of value is assumed, so DSCR is not flattered.
near(c.ryVals(lead({ Math: '{}' })).tax, 310000 * .02 / 12);
// Leads from the daily scan: the tier decides, and they stay hidden until Royall is ticked, that type is picked, or the lead is worked.
assert.strictEqual(c.fitsRoyall(lead({ Tier: 'Y', SqFt: 1400 })), 'fit'); assert.strictEqual(c.fitsRoyall(lead({ Tier: 'YC' })), 'close');
c.S.f = { royall: '', tier: '' };
assert.ok(c.ryHidden(lead({ Tier: 'Y' })) && c.ryHidden(lead({ Tier: 'YC', Status: 'New' })) && c.ryHidden(lead({ Tier: 'Y', Status: 'Lead Calculated' })));
assert.ok(!c.ryHidden(lead()) && !c.ryHidden(lead({ Tier: 'R' })) && !c.ryHidden(lead({ Tier: 'Y', Status: 'Contacted' })));
c.S.f.royall = 'fit'; assert.ok(!c.ryHidden(lead({ Tier: 'Y' }))); c.S.f = { royall: '', tier: 'YC' }; assert.ok(!c.ryHidden(lead({ Tier: 'YC' })));
// With costs.js loaded, the list and the lead page use the same taxes and insurance, not the scan's guess.
c.window.COSTS = { of: function () { return { taxMo: 300, insMo: 110, tax: {}, ins: {} }; } };
var w = c.calcDefaults(lead({ State: 'OH', 'Est Existing Payment': 1500 }));
assert.strictEqual(w.tax, 300); assert.strictEqual(w.ins, 110); assert.strictEqual(w.piti, 1500 - 375 + 410, 'takeover payment swaps in the new taxes and insurance');
var sl = lead({ State: 'OH', DSCR: 1.3 }); delete sl.Math; near(c.ryVals(sl).tax, 300, 0); near(c.ryVals(sl).ins, 110, 0);
console.log('Royall buy box: all checks passed');
