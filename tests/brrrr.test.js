// Run: node tests/brrrr.test.js   (checks the BRRRR calculator math in index.html)
var fs = require('fs'), vm = require('vm'), assert = require('assert');
var html = fs.readFileSync(__dirname + '/../index.html', 'utf8');
function cut(from, to) { var a = html.indexOf(from), b = html.indexOf(to, a); assert.ok(a >= 0 && b > a, from); return html.slice(a, b); }
var c = {}; vm.createContext(c); vm.runInContext(cut('var CPMT=', '/* one DSCR') + cut('function atBuy', 'function calcSet') + cut('var BR={', 'var CTABS='), c);
function near(a, b, t) { assert.ok(Math.abs(a - b) <= (t || 1), a + ' is not close to ' + b); }
function V(o) { return Object.assign({ asking: 94900, arv: 140000, rent: 1700, tax: 120, ins: 90, hoa: 0, repairs: 0, fee: 0, cRate: 7.78, brPrice: 94900, brLtv: 75, brRefi: 3, brClose: 1.25, brHold: 8000, brHm: 0, brHmRate: 10.5, brHmPts: 2, brHmMo: 6 }, o || {}); }
function pmt(l) { var i = 0.0778 / 12, n = Math.pow(1 + i, 360); return l * i * n / (n - 1); }

// Worked by hand: $94,900 + 1.25% + $8,000 = $104,086. The new loan is $105,000, less 3% = $101,850. $2,236 stays in.
var r = c.cBR(V());
near(r.allIn, 104086.25); near(r.loan, 105000); near(r.left, 2236.25); near(r.pi, pmt(105000), 0.01); near(r.cfm, 1700 * .8 - pmt(105000) - 210, 0.01);
near(c.cBR(V({ arv: 125000 })).left, 104086.25 - 125000 * .75 * .97);
near(r.low, 104086.25 - 126000 * .75 * .97); near(r.ask, r.left);

// The most to pay is the real edge: every dollar comes back there, and not at $1,000 more.
var at = function (p, o) { return c.cBRat(V(o), p).left; }, m = r.max;
assert.ok(m > 0 && m % 500 === 0 && at(m) <= 0 && at(m + 1000) > 0, 'edge ' + m);
// Repairs and the fee come off the most to pay, about dollar for dollar.
near(c.cBR(V({ repairs: 20000 })).max, m - 20000 / 1.0125, 500); near(c.cBR(V({ fee: 10000 })).max, m - 10000 / 1.0125, 500);

// A rent too low for the full loan lowers the most to pay, and the loan it is based on really is carried by the rent.
var w = c.cBR(V({ rent: 1100 })); assert.ok(w.rentLoan < w.loan && w.max < m);
near(1100 * .8, pmt(w.rentLoan) + 210, 0.01); assert.ok(1100 / (pmt(w.rentLoan) + 210) >= 1.2);
assert.strictEqual(c.cBR(V({ rent: 200 })).max, 0);

// The offer starts at the most to pay, or at asking when that is lower. A typed price always wins.
assert.strictEqual(c.cBR(V({ brPrice: null })).P, m); assert.strictEqual(c.cBR(V({ brPrice: null, asking: 60000 })).P, 60000);
assert.strictEqual(c.cBR(V({ brPrice: null, asking: 0 })).P, m); assert.strictEqual(c.cBR(V({ brPrice: 70000 })).P, 70000);

// Hard money: 90% of price + repairs, 2 points and 6 months of interest on top. The refinance pays it off.
var h = c.cBR(V({ brHm: 90, repairs: 10000, brPrice: 70000 })), n = c.cBR(V({ repairs: 10000, brPrice: 70000 }));
near(h.hm, 72000); near(h.hmCost, 72000 * (.02 + .105 / 2)); near(h.allIn - n.allIn, h.hmCost); near(h.left - n.left, h.hmCost); near(h.upfront, h.allIn - 72000);
assert.ok(h.max < n.max);

// The verdict: good, one miss, more misses.
assert.strictEqual(c.cBR(V({ brPrice: null })).no.length, 0); assert.strictEqual(c.cBR(V({ brPrice: 100000 })).no.length, 1);
assert.ok(c.cBR(V({ brPrice: 130000, rent: 900 })).no.length > 2);
// Where the price sets the taxes, a higher price means higher taxes.
var ky = { tb: { per: .012, add: 0 } }; near(c.cBRat(V(ky), 80000).fixed, 80 + 90); near(c.cBRat(V(ky), 100000).fixed, 100 + 90);
// Nothing breaks with empty numbers.
var z = c.cBR(V({ arv: 0, rent: 0, asking: 0, brPrice: null })); assert.ok(!z.ready && z.max === 0 && z.P === 0);
console.log('BRRRR calculator: all checks passed');
