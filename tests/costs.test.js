// Run: node tests/costs.test.js   (checks the tax and insurance math in costs.js; no internet needed)
var assert = require('assert'), C = require('../costs.js');
function near(a, b, t) { assert.ok(Math.abs(a - b) <= t, a + ' is not close to ' + b); }
function lead(o) { return Object.assign({ 'Lead ID': 'x', Address: '1 Main St', City: 'Akron', State: 'OH', ZIP: '44301', County: 'Summit', 'List Price': 80000, 'Value Est': 100000, SqFt: 1200 }, o); }
var P = C.parseAddr, same = function (a, b) { return C.sameAddr(P(a), P(b)); };

// Addresses: the same home written two ways matches, a different home never does.
assert.ok(same('4001 E 177th St', '4001 E 177 ST')); assert.ok(same('1027 N 4th Ave', '1027 N FOURTH AVE')); assert.ok(same('448 Saint Louis St', '448 ST LOUIS ST'));
assert.ok(same('471-473 Oxford Ave', '471& 473  OXFORD AVE')); assert.ok(same('1320 46th Street Ensley', '1320 46TH ST')); assert.ok(same('430 South Ave SE', '430 SOUTH AVE SE'));
assert.ok(!same('12 Oak St', '12 Oak Ave')); assert.ok(!same('12 N Oak St', '12 S Oak St')); assert.ok(!same('12 Oak St', '14 Oak St')); assert.ok(!same('12 Oak St', '12 Oakland St'));

// Two different parcels at one address = no match, never a guess.
var s = C.SRC.filter(function (x) { return x.id === 'jeffal'; })[0], al = lead({ Address: '8300 4th Ave', City: 'Birmingham', State: 'AL', County: 'Jefferson', ZIP: '35206' });
var row = function (id, zip, v) { return { attributes: { ADDR_APR: '8300 4TH AVE', ZIP: zip, PrevParcelTotal: v, PARCELID: id } }; };
assert.strictEqual(C.choose(s, [row('A', '35206', 50000), row('B', '35206', 90000)], P(al.Address), al), null);
assert.strictEqual(C.choose(s, [row('A', '35206', 50000), row('B', '35211', 90000)], P(al.Address), al).val, 50000, 'the ZIP settles it');

// Each state's rule, worked out by hand.
var t = C.tax(al, { val: 50000, src: 'x' }); near(t.yr, 50000 * .2 * .0725, 1); assert.strictEqual(t.kind, 'record');
near(C.tax(lead(), { val: 60000, mills: 68.880355 }).yr, 60000 * .35 * .068880355 * .907, 1);
near(C.tax(lead({ State: 'IN', County: 'Marion', City: 'Indianapolis' }), { val: 100000, rate: 2.7291 }).yr, 2000, 0);
near(C.tax(lead({ State: 'IN', County: 'Marion', City: 'Indianapolis' }), { val: 100000, rate: 2.0 }).yr, 1760, 0);
near(C.tax(lead({ State: 'MI', County: 'Ingham', City: 'Lansing' }), { sev: 40000, taxable: 15000, city: 'LANSING', school: '33020' }).yr, 40000 * .0808934, 1);
near(C.tax(lead({ State: 'KY', County: 'Jefferson', City: 'Louisville' }), null).yr, 80000 * .0126, 1);

// Ohio bills: used as they are, plus the owner discount a landlord loses. A bill with a discount or extra charges in it is not carried over.
var cu = lead({ County: 'Cuyahoga', City: 'Cleveland' });
near(C.tax(cu, { val: 50000, bill: 1170, eff: 72.138, back: 0 }).yr, 1170, 0); near(C.tax(cu, { val: 50000, bill: 1170, eff: 72.138, owner: true }).yr, 1170 * 1.025, 1);
var odd = C.tax(cu, { val: 50000, bill: 240, eff: 72.138, back: 900 }); near(odd.yr, 50000 * .072138 * .35 * .907, 2); assert.strictEqual(odd.now, 240); assert.strictEqual(odd.back, 900);

assert.ok(/2027/.test(C.tax(lead(), { val: 60000, mills: 68.88 }).note)); assert.ok(!C.tax(cu, { val: 50000, bill: 1170 }).note);

// A side lot or split parcel is not the home, and no record is never called a record.
assert.strictEqual(C.tax(lead(), { val: 700, mills: 62 }).kind, 'rate'); assert.notStrictEqual(C.tax(lead(), null).kind, 'record'); assert.notStrictEqual(C.tax(lead(), { none: 'no-match' }).kind, 'record');

// Every state gives a sane number, also with blanks.
'AL AK AZ AR CA CO CT DE DC FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ NM NY NC ND OH OK OR PA RI SC SD TN TX UT VT VA WA WV WI WY'.split(' ').forEach(function (st) {
  [lead({ State: st, County: '', City: '' }), lead({ State: st, County: 'Nowhere', City: 'X', SqFt: '', 'Value Est': '' })].forEach(function (L) { var o = C.of(L);
    assert.ok(o.tax.yr >= 150 && o.tax.yr <= 4500, st + ' tax ' + o.tax.yr); assert.ok(o.ins.yr >= 500 && o.ins.yr <= 6000 && o.ins.lo <= o.ins.yr && o.ins.yr <= o.ins.hi, st + ' ins ' + o.ins.yr); }); });
assert.ok(C.ins(lead({ SqFt: 2400 })).yr > C.ins(lead({ SqFt: 1200 })).yr, 'a bigger home costs more to insure');

// The daily scan's real tax bill is used where the county has no open record.
var b = C.of(lead({ 'Lead ID': 'b', State: 'PA', County: 'Allegheny', City: 'Pittsburgh', Math: JSON.stringify({ tax_src: 'bill', tax_mo: 200, tax_how: 'tax bill on record, 2025' }) }));
assert.strictEqual(b.taxMo, 200); assert.strictEqual(b.tax.kind, 'record');
console.log('Taxes and insurance: all checks passed');
