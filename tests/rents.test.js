// Run: node tests/rents.test.js   (no internet needed)
var assert = require('assert'), R = require('../rents.js'), K = require('./rents.json');
var home = function (o) { return Object.assign({ State: 'OH', ZIP: 43605, Type: 'single_family', Beds: 3, 'List Price': 82500, Description: '' }, o); };
// Known rents: the safe figure must hold for about 9 in 10, and the likely one must sit near the middle
var under = 0, was = 0, ratio = K.map(function (k) { var o = R.of(home({ State: k.state, ZIP: k.zip, Beds: k.beds, 'List Price': k.price })); if (o.safe <= k.rent) under++; if (k.was <= k.rent) was++; return o.likely / k.rent; }).sort(function (a, b) { return a - b; });
assert.ok(under / K.length >= .88, 'safe rent holds for ' + under + ' of ' + K.length); assert.ok(was / K.length < .25);
var mid = ratio[ratio.length >> 1]; assert.ok(mid > .93 && mid < 1.07, 'likely rent is centered: ' + mid);
// The lease in the listing
var v = function (s) { var x = R.lease(s); return x && x.v; };
assert.strictEqual(v('Great home. Currently rented for $1,250/mo, this clean two-story is easy.'), 1250);
assert.strictEqual(v('Currently rented for $1,250/mo, this home would make the perfect addition to your portfolio.'), 1250);
assert.strictEqual(v('Rent is $932.00 per month.'), 932); assert.strictEqual(v('Leased at $980/mo through 12/31/27'), 980);
['Previously rented for $1,200 per month.', 'Potential rent of $1,500 a month with a tenant.', 'Tenant occupied. HOA dues are $250 a month.', 'Unit 1 is rented for $900 and unit 2 is leased at $950.', 'The other 3 properties are rented, $3,390/mo in gross rent across the portfolio.',
  'Tenant in place, generating $12,000 a year.', 'Tenant in place, $9,600 annually.', 'Rooms rented at $500 each.', 'Leased solar panels at $450 a month.', 'Rent is $900 a month. Another lease is $1,500 a month.', 'Tenant occupied, estimated rent $1,300.', 'List price $950 lease', '', null].forEach(function (s) { assert.strictEqual(v(s), null, String(s)); });
// Which figure is used
var a = R.of(home()); assert.strictEqual(a.use, a.safe); assert.ok(a.safe < a.likely && a.tested);
var b = R.of(home({ Description: 'Currently rented for $900 a month.' })); assert.strictEqual(b.use, 900); assert.strictEqual(b.from, 'lease');
b = R.of(home({ Description: 'Currently rented for $1,600 a month.' })); assert.strictEqual(b.use, b.likely, 'a lease above the area does not lift the rent');
b = R.of(home({ Description: 'Tenant pays $400 a month.' })); assert.strictEqual(b.from, 'safe', 'far too low to be the whole rent');
b = R.of(home({ 'Zillow Rent': 3000 })); assert.strictEqual(b.use, b.safe); b = R.of(home({ 'Zillow Rent': 600 })); assert.strictEqual(b.use, 600);
b = R.of(home({ Type: 'multi_family', Beds: 8, Description: 'Currently rented for $900 a month.' })); assert.ok(b.multi && !b.tested && b.from === 'safe');
// A building where only some of the units are rented: what those pay, up to their likely rent, and the safe rent for the others
var four = home({ Type: 'multi_family', Beds: 8 }), all = R.of(four, 4), part = function (paid, n) { return R.of(four, 4, paid, n).use; };
assert.strictEqual(part(900, 3), 900 + all.unitSafe); assert.strictEqual(part(99999, 1), all.likely / 4 + 3 * all.unitSafe); assert.strictEqual(R.of(four, 4, 900, 3).lease.n, 3);
assert.strictEqual(part(900, 4), 900); assert.strictEqual(part(900), 900, 'the whole building unless it says how many units'); assert.strictEqual(part(0, 3), all.safe);
// A lease that is counted in full (a marked turnkey home): over = the rent that counts without the mark. A lease under the usual rent needs no mark, and neither does a home without a lease
var full = function (o, n, paid, rented) { var x = R.of(home(o), n, paid, rented, 0, 1); return [x.use, x.over]; }, dup = { Type: 'multi_family', Beds: 8 };
assert.deepStrictEqual(full({}, 0, a.likely + 300), [a.likely + 300, a.likely]); assert.deepStrictEqual(full({}, 0, a.likely - 50), [a.likely - 50, undefined]); assert.deepStrictEqual(full({}, 0, 0), [a.safe, undefined]);
assert.deepStrictEqual(full({ Description: 'Currently rented for $1,600 a month.' }, 0, 1650), [1650, a.likely], 'what somebody read wins over the words when it counts in full');
assert.deepStrictEqual(full(dup, 4, all.likely + 400), [all.likely + 400, all.likely]); assert.deepStrictEqual(full(dup, 4, 9000, 3), [9000 + all.unitSafe, 3 * all.likely / 4 + all.unitSafe]); assert.strictEqual(R.of(four, 4, all.likely + 400).over, undefined);
assert.ok(R.of(home({ Beds: 4 })).likely > a.likely && R.of(home({ Beds: 2 })).likely < a.likely); assert.strictEqual(R.of(home({ 'List Price': 9e5 })).cut, false);
assert.ok(R.of(home({ 'List Price': 55000 })).likely < a.likely); assert.strictEqual(R.of(home({ 'List Price': 20000 })).likely, R.of(home({ 'List Price': 50000 })).likely);
assert.strictEqual(R.of(home({ ZIP: '43605-1234' })).likely, a.likely); assert.strictEqual(R.of(home({ ZIP: '' })), null); assert.strictEqual(R.of(home({ ZIP: '00100' })), null); assert.ok(R.of(home({ State: 'MA', ZIP: 2790 })), 'a ZIP that lost its first zero');
console.log('rent tests passed: safe rent held for ' + under + ' of ' + K.length + ' known rents (the old figure: ' + was + ')');
