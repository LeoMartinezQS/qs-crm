// Run: node tests/equity.test.js   (checks the seller equity math in equity.js; no internet needed)
var assert = require('assert'), E = require('../equity.js'), C = require('../costs.js'), NOW = 2026.95;
function lead(o) { return Object.assign({ 'Lead ID': 'x', Address: '1 Main St', State: 'OH', County: 'Summit', 'List Price': 100000, 'Value Est': 100000 }, o); }
function near(a, b, t) { assert.ok(Math.abs(a - b) <= t, a + ' is not close to ' + b); }
var of = function (L, rec, typed) { return E.of(L, rec, typed, NOW); };

// A payoff typed in is exact, and half is counted on the lower of asking price and value.
var o = of(lead(), null, 40000); assert.strictEqual(o.answer, 'yes'); assert.strictEqual(o.sure, 100); assert.strictEqual(o.eqLo, 60000); assert.strictEqual(o.lo, 40000);
assert.strictEqual(of(lead({ 'List Price': 70000 }), null, 40000).answer, 'no'); assert.strictEqual(of(lead(), null, 0).eqHi, 100000);

// Nothing on record is never read as nothing owed: no figure is given and the answer stays open.
o = of(lead(), null); assert.ok(o.blind); assert.strictEqual(o.answer, 'unknown'); assert.ok(o.sure <= 60); assert.ok(o.hi > 0);

// 5802 Simone Dr: a company owns it, the only sale in reach is from 1994, and the scan's value is the price after repairs.
o = of(lead({ State: 'GA', County: 'DeKalb', 'List Price': 214900, 'Value Est': 344000, 'Value Low': 214600, 'Value High': 258300, 'Last Sold Date': '1994-10-31', 'Last Sold Price': 70000 }), { val: 253400, src: 'DeKalb', deed: { own: 'firm' } });
assert.strictEqual(o.worth, 236450); assert.strictEqual(o.half, 107450); assert.ok(o.blind); assert.strictEqual(o.answer, 'unknown'); assert.ok(/Too old/.test(o.facts[1].tag));

// Bought a year ago with a normal loan: most is still owed. Bought ten years ago at half the value: likely not.
assert.strictEqual(of(lead({ 'Last Sold Date': '2025-06-01', 'Last Sold Price': 98000 }), { src: 'c', deed: { own: 'person', sold: '2025-06-01', paid: 98000 } }).answer, 'no');
assert.strictEqual(of(lead(), { src: 'c', deed: { own: 'person', sold: '2016-06-01', paid: 45000 } }).answer, 'yes');

// The county's newer sale beats the listing site's. A move for no money keeps the sale before it. A package price is not this home's price.
var s = E.lastSale(lead({ 'Last Sold Date': '1997-08-01', 'Last Sold Price': 42000 }), { deed: { sold: '2026-05-29', paid: 30300 } }, 1e5, NOW); assert.strictEqual(s.paid, 30300); assert.strictEqual(s.src, 'county');
s = E.lastSale(lead({ 'Last Sold Date': '2013-12-06', 'Last Sold Price': 15000 }), { deed: { sold: '2026-07-14', paid: 0 } }, 1e5, NOW); assert.strictEqual(s.beforePaid, 15000); assert.strictEqual(s.paid, 0);
s = E.lastSale(lead(), { deed: { sold: '2018-08-29', paid: 1460000 } }, 1e5, NOW); assert.strictEqual(s.pack, 1460000); assert.strictEqual(s.paid, 0);

// A loan company on the tax bill means there is a loan. None there makes one less likely, not impossible.
var a = E.loanOdds('person', 90000, 5, true), b = E.loanOdds('person', 90000, 5, null), c = E.loanOdds('person', 90000, 5, false); assert.ok(a > b && b > c && c > 0);

// A loan found by hand: its amount and month are read, and the balance is paid down, never above the amount.
o = of(lead({ 'List Price': 330000, 'Value Est': 330000, Reason: 'Seller owes: $161,700 loan from 11/17/2021 = 49% of price at most (original amount). County checked: yes.' }), null);
assert.strictEqual(o.kind, 'record'); near(o.mid, 144000, 4000); assert.ok(o.hi <= 162000); assert.strictEqual(o.answer, 'yes');
assert.strictEqual(E.noted({ Reason: 'Seller owes: No loan shown. Bought for $9,900 on 12/23/2015.' }), null);

// The listing's own words. "Build equity" and "subject to court order" say nothing about a loan.
assert.ok(E.said({ Description: 'The home is free and clear and ready to go.' }).clear); assert.ok(E.said({ Description: 'Assumable FHA loan for qualified buyers' }).loan);
assert.strictEqual(E.said({ Description: 'Loan is not assumable' }), null); assert.strictEqual(E.said({ Description: 'Build equity! Sold free and clear of liens at closing. Subject to court order.' }), null);
assert.strictEqual(of(lead(), { src: 'c', deed: { own: 'bank' } }).kind, 'bank');

// A standard loan: $100,000 at 3.0% from the start of 2021 has about $88,000 left after 5 years and 11 months.
near(E.left(100000, 2021, NOW), 87500, 1500);

// Owner kinds, and who counts as a loan company. Names are never kept.
assert.deepStrictEqual(C.who('PFIN II F LLC'), { own: 'firm' }); assert.deepStrictEqual(C.who('SMITH JOHN A', null), { own: 'person' }); assert.deepStrictEqual(C.who('US BANK TRUST NA TR'), { own: 'bank' });
assert.deepStrictEqual(C.who('CUYAHOGA COUNTY LAND BANK'), { own: 'firm' }); assert.deepStrictEqual(C.who(''), {});
assert.strictEqual(C.servicer('COTALITY'), true); assert.strictEqual(C.servicer('NO LENDER'), false); assert.strictEqual(C.servicer('CITY OF CLEVELAND LAND BANK'), null);
console.log('Seller equity: all checks passed');
