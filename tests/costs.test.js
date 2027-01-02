// Run: node tests/costs.test.js   (checks the tax and insurance math in costs.js; no internet needed)
var assert = require('assert'), C = require('../costs.js');
function near(a, b, t) { assert.ok(Math.abs(a - b) <= t, a + ' is not close to ' + b); }
function lead(o) { return Object.assign({ 'Lead ID': 'x', Address: '1 Main St', City: 'Akron', State: 'OH', ZIP: '44301', County: 'Summit', 'List Price': 80000, 'Value Est': 100000, SqFt: 1200 }, o); }
var P = C.parseAddr, same = function (a, b) { return C.sameAddr(P(a), P(b)); };

// Addresses: the same home written two ways matches, a different home never does.
assert.ok(same('4001 E 177th St', '4001 E 177 ST')); assert.ok(same('1027 N 4th Ave', '1027 N FOURTH AVE')); assert.ok(same('448 Saint Louis St', '448 ST LOUIS ST'));
assert.ok(same('471-473 Oxford Ave', '471& 473  OXFORD AVE')); assert.ok(same('1320 46th Street Ensley', '1320 46TH ST')); assert.ok(same('430 South Ave SE', '430 SOUTH AVE SE'));
assert.ok(!same('12 Oak St', '12 Oak Ave')); assert.ok(!same('12 N Oak St', '12 S Oak St')); assert.ok(!same('12 Oak St', '14 Oak St')); assert.ok(!same('12 Oak St', '12 Oakland St'));

// Steel and Lothrop are streets, not suites and lots, and a real unit still comes off.
assert.ok(same('12824 Steel St', '12824 STEEL')); assert.ok(same('55 Lothrop Rd', '55 LOTHROP')); assert.ok(!same('12824 Steel St', '12824 STOEPEL'));
['12 Oak St APT4', '12 Oak St Apt 4', '12 Oak St #4', '12 Oak St Unit B', '12 Oak St STE 4', '12 Oak St Lot 7'].forEach(function (x) { assert.ok(same(x, '12 Oak St'), x); });

// Two different parcels at one address = no match, never a guess.
var s = C.SRC.filter(function (x) { return x.id === 'jeffal'; })[0], al = lead({ Address: '8300 4th Ave', City: 'Birmingham', State: 'AL', County: 'Jefferson', ZIP: '35206' });
var row = function (id, zip, v) { return { attributes: { ADDR_APR: '8300 4TH AVE', ZIP: zip, PrevParcelTotal: v, PARCELID: id } }; };
assert.strictEqual(C.choose(s, [row('A', '35206', 50000), row('B', '35206', 90000)], P(al.Address), al), null);
assert.strictEqual(C.choose(s, [row('A', '35206', 50000), row('B', '35211', 90000)], P(al.Address), al).val, 50000, 'the ZIP settles it');

// The yard next door and the parking lot carry the home's address too. Two buildings at one address are still no match.
var src = function (id) { return C.SRC.filter(function (x) { return x.id === id && x.st === 'OH'; })[0]; }, cu8 = lead({ Address: '6100 Baxter Ave', City: 'Cleveland', County: 'Cuyahoga', ZIP: '44105' });
var cp = function (addr, code, id, v) { return { attributes: { par_addr_all: addr + ', CLEVELAND, OH, 44105', parcel_zip: '44105', tax_luc: code, certified_tax_total: v, parcel_id: id } }; }, find8 = function (l, near) { return C.choose(src('cuyahoga'), l, P(cu8.Address), cu8, near); };
var got = find8([cp('6100 BAXTER AVE', '5000', 'yard', 900), cp('6100 BAXTER AVE', '5200', 'home', 76300)]); assert.strictEqual(got.id, 'home'); assert.ok(!('yard' in got)); assert.strictEqual(got.biz, false);
assert.strictEqual(find8([cp('6100 BAXTER AVE', '4010', 'a', 76300), cp('6100 BAXTER AVE', '5200', 'b', 76300)]), null); assert.strictEqual(find8([cp('6100 BAXTER AVE', '4560', 'lot', 900), cp('6100 BAXTER AVE', '4010', 'flats', 76300)]).id, 'flats'); assert.strictEqual(find8([cp('6100 BAXTER AVE', '5000', 'yard', 900)]).id, 'yard');
// Close to the home the county may call the street something else, or spell it with one letter more, less or other. The number has to be the same.
assert.strictEqual(find8([cp('6100 BAXTER ST', '5200', 'st', 76300)]), null); assert.strictEqual(find8([cp('6100 BAXTER ST', '5200', 'st', 76300), cp('6096 BAXTER ST', '5100', 'no', 1)], true).id, 'st'); assert.strictEqual(find8([cp('6100 BAXTER ST', '5200', 'st', 1), cp('6100 BAXTER CT', '5200', 'ct', 1)], true), null);
[['10100 Kimberley Ave', '10100 KIMBERLY AVE', 1], ['7200 Laumer Ave', '7200 LAUMAR AVE', 1], ['1900 Preston Ave', '1898& 1900 PRESTON AVE', 1], ['400 E 146th St', '400 E 147 ST', 0], ['12 N Oakland St', '12 S OAKLAND ST', 0], ['7200 Laumer Ave', '7200 LAUMAR RD', 0], ['7200 Laumer Ave', '7200 LAMAR AVE', 0]].forEach(function (x) {
  assert.strictEqual(!!C.choose(src('cuyahoga'), [cp(x[1], '5200', 'x', 1)], P(x[0]), lead({ ZIP: '44105' }), true), !!x[2], x[0] + ' / ' + x[1]); });
assert.ok(same('3000 Westwood Northern Blvd', '3000 WESTWOOD NORTHERN BV'));

// Each state's rule, worked out by hand.
var t = C.tax(al, { val: 50000, src: 'x' }); near(t.yr, 50000 * .2 * .0725, 1); assert.strictEqual(t.kind, 'record');
// Real 2025 bills, to the dollar: Akron 6722641, Canton 204103 and 225319, Dayton R72 16103 0048 and R72 12111 0094.
near(C.tax(lead(), { val: 49371, mills: 68.880355, nbc: .07766 }).yr, 2 * (603.39 - 46.86) + 75.76, 15);
var ca = lead({ County: 'Stark', City: 'Canton' }), dy = lead({ County: 'Montgomery', City: 'Dayton' });
near(C.tax(ca, { val: 51400, net: 45.132 }).yr, 811.92, 1); near(C.tax(ca, { val: 83000, net: 45.132 }).yr, 1311.08, 1);
near(C.tax(dy, { val: 33910, net: 58.421 }).yr, 693.28 + 22.5, 2); near(C.tax(dy, { val: 44620, net: 58.421 }).yr, 912.30 + 22.5, 2);
near(C.tax(lead({ State: 'IN', County: 'Marion', City: 'Indianapolis' }), { val: 100000, rate: 2.7291, ref: [.373, .549] }).yr, 2000 + 483, 1);
near(C.tax(lead({ State: 'IN', County: 'Marion', City: 'Indianapolis' }), { val: 100000, rate: 2.0, ref: [0, 0] }).yr, 1760, 0);
near(C.tax(lead({ State: 'MI', County: 'Ingham', City: 'Lansing' }), { sev: 40000, taxable: 15000, city: 'LANSING', school: '33020' }).yr, 40000 * .0808934, 1);
near(C.tax(lead({ State: 'KY', County: 'Jefferson', City: 'Louisville' }), null).yr, 80000 * .0126, 1);

// Ohio bills: used as they are, plus the owner discount a landlord loses. A bill with a discount or extra charges in it is not carried over.
var cu = lead({ County: 'Cuyahoga', City: 'Cleveland' });
near(C.tax(cu, { val: 50000, bill: 1170, eff: 72.138, back: 0 }).yr, 1170, 0); near(C.tax(cu, { val: 50000, bill: 1170, eff: 72.138, owner: true }).yr, 1170 * 1.025, 1);
var odd = C.tax(cu, { val: 50000, bill: 240, eff: 72.138, back: 900 }); near(odd.yr, 50000 * .072138 * .35 * .907, 2); assert.strictEqual(odd.now, 240); assert.strictEqual(odd.back, 900);

assert.ok(/2027/.test(C.tax(lead(), { val: 60000, mills: 68.88 }).note)); assert.ok(!C.tax(cu, { val: 50000, bill: 1170 }).note);

// Phoenix area: real 2026 rental bills, to the dollar.
var az = function (town, sub, schools, lpv) { return C.tax(lead({ State: 'AZ', County: 'Maricopa', City: 'Phoenix', 'List Price': 250000, 'Value Est': 250000 }), { val: 250000, lpv: lpv, town: town, sub: sub, schools: schools }); };
near(az('GLENDALE', 'INDEPENDENCE HEIGHTS', ['Glendale Union High School District', 'Glendale Elementary District'], 110627).yr, 1489.56, 1);
near(az('TEMPE', '', ['Tempe Union High School District', 'Tempe School District'], 143613).yr, 1735.80, 1); near(az('PHOENIX', '', ['Phoenix Union High School District', 'Roosevelt Elementary District'], 208097).yr, 3071.02, 1);
near(az('PHOENIX', '', ['Deer Valley Unified District'], 82565).yr, 828.10, 1); near(az('PEORIA', '', ['Peoria Unified School District'], 44445).yr, 389, 1); near(az('AVONDALE', '', ['Tolleson Union High School District', 'Littleton Elementary District'], 236224).yr, 3074.82, 1);
near(az('NO CITY/TOWN', '', ['School District Not Defined'], 62968).yr, 537.94, 2); assert.ok(az('BUCKEYE', 'TARTESSO UNIT 2A', ['Saddle Mountain Unified School District'], 153295).yr > 1737); assert.notStrictEqual(az('PHOENIX', '', [], 100000).kind, 'record', 'no school district, no record');
// DC: the city's own 2026 bills for homes with no discount. An empty home is priced at the normal rate, with a warning.
var dc = lead({ State: 'DC', County: 'District of Columbia', City: 'Washington', 'List Price': 215000, 'Value Est': 215000 }); near(C.tax(dc, { val: 262280, cls: '1B' }).yr, 2229.38, 1); near(C.tax(dc, { val: 451810, cls: '1B' }).yr, 3840.38, 1); assert.ok(/vacant at 5%/.test(C.tax(dc, { val: 401520, cls: '3' }).how));
// Philadelphia, Las Vegas, Lake County IL, California.
near(C.tax(lead({ State: 'PA', County: 'Philadelphia', City: 'Philadelphia' }), { val: 166300, off: 0 }).yr, 166300 * .013998, 1); var nv = lead({ State: 'NV', County: 'Clark', City: 'Las Vegas', 'List Price': 300000, 'Value Est': 300000 });
near(C.tax(nv, { val: 300000, av: 105000, per: 3.2782, built: 2023 }).yr, 3442, 1); assert.ok(C.tax(nv, { val: 300000, av: 105000, per: 3.2782, built: 1990 }).acc < 80);
var pick1 = function (id) { return C.SRC.filter(function (x) { return x.id === id; })[0]; }; assert.strictEqual(pick1('clark').read({ TAXDIST: '208', LYIMPVAL: 1 }).per, 3.2732); assert.strictEqual(pick1('clark').read({ TAXDIST: '254', LYIMPVAL: 1 }).per, 3.3544); assert.strictEqual(pick1('clark').read({ TAXDIST: '052', LYIMPVAL: 1 }).per, 2.6097);
near(C.tax(lead({ State: 'IL', County: 'Lake', City: 'Waukegan' }), { val: 308745, av: 102915, per: 8.208841, town: 'WAUKEGAN' }).yr, 8448, 1); near(C.tax(lead({ State: 'CA', County: 'Sacramento', City: 'Sacramento', 'List Price': 400000, 'Value Est': 400000 }), null).yr, 4620, 1);

// A side lot or split parcel is not the home, and no record is never called a record.
assert.strictEqual(C.tax(lead(), { val: 700, mills: 62 }).kind, 'rate'); assert.notStrictEqual(C.tax(lead(), null).kind, 'record'); assert.notStrictEqual(C.tax(lead(), { none: 'no-match' }).kind, 'record');

// Every state gives a sane number, also with blanks.
'AL AK AZ AR CA CO CT DE DC FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ NM NY NC ND OH OK OR PA RI SC SD TN TX UT VT VA WA WV WI WY'.split(' ').forEach(function (st) {
  [lead({ State: st, County: '', City: '' }), lead({ State: st, County: 'Nowhere', City: 'X', SqFt: '', 'Value Est': '' })].forEach(function (L) { var o = C.of(L);
    assert.ok(o.tax.yr >= 150 && o.tax.yr <= 4500, st + ' tax ' + o.tax.yr); assert.ok(o.ins.yr >= 840 && o.ins.lo >= 840 && o.ins.yr <= 6000 && o.ins.lo <= o.ins.yr && o.ins.yr <= o.ins.hi, st + ' ins ' + o.ins.yr); }); });
assert.ok(C.ins(lead({ SqFt: 2400 })).yr > C.ins(lead({ SqFt: 1200 })).yr, 'a bigger home costs more to insure');
// A building without a size, or with the size of one unit, is insured for all of its units and not as one 1,400 sqft home. The units are the ones its rent counts.
var RENTS = globalThis.RENTS; globalThis.RENTS = require('../rents.js'); globalThis.TK = { big: { u: 6 } }; globalThis.RL = { units: { rl: 3 } };
var flat = function (o) { return C.ins(lead(Object.assign({ Type: 'multi_family', 'List Price': 400000 }, o))); }, as = function (sq, o) { return flat(Object.assign({}, o, { SqFt: sq })); };
[[{ Beds: 4, Description: 'A fourplex.' }, 2640], [{ 'Lead ID': 'big', Beds: 12 }, 5520], [{ 'Lead ID': 'big', Beds: '' }, 5520], [{ 'Lead ID': 'rl', Beds: 9 }, 3540], [{ Beds: '' }, 1840]].forEach(function (x) {
  var none = flat(Object.assign({}, x[0], { SqFt: '' })), one = as(800, x[0]); assert.strictEqual(none.size, x[1]); assert.strictEqual(none.sqft, false); assert.strictEqual(none.yr, as(x[1], x[0]).yr);
  if (x[1] > 2000) { assert.strictEqual(one.size, x[1], 'the size of one unit is not the size of the building'); assert.strictEqual(one.sqft, false); } });
assert.strictEqual(as(3000, { 'Lead ID': 'big' }).size, 3000); assert.strictEqual(as(3000, { 'Lead ID': 'big' }).sqft, true); assert.strictEqual(C.ins(lead({ SqFt: '' })).size, 1400); assert.strictEqual(C.ins(lead({ SqFt: 640 })).size, 640);
// Ohio taxes four or more rentals as a business: a higher rate and no state credit. Real 2025 rates and bills. The county's own kind of building goes before the units of the listing.
var oh = function (n, o) { return lead(Object.assign({ Type: 'multi_family', Beds: 2 * n, Description: n + ' units.', 'List Price': 200000, 'Value Est': 200000 }, o)); }, tx4 = function (n, o, rec) { return C.tax(oh(n, o), rec); }, ak = { val: 86686, mills: 68.880355, nbc: .07766 }, more = function (r, o) { return Object.assign({}, r, o); };
near(tx4(4, {}, ak).yr, 86686 * .35 * .092921204 + 80, 1); near(tx4(3, {}, ak).yr, 86686 * .35 * .068880355 * (1 - .07766) + 80, 1); near(tx4(4, {}, more(ak, { biz: false })).yr, tx4(3, {}, ak).yr, 0); near(tx4(2, {}, more(ak, { biz: true })).yr, tx4(4, {}, ak).yr, 0);
assert.ok(/92\.9 mills, the business rate Ohio charges on four or more units/.test(tx4(4, {}, ak).how)); assert.ok(/has it on file as one/.test(tx4(2, {}, more(ak, { biz: true })).how)); assert.ok(/less the 7\.77% state credit/.test(tx4(3, {}, ak).how));
var tl = { County: 'Lucas', City: 'Toledo' }; near(tx4(4, tl, { val: 100000 }).yr, 2970.5, 1); near(tx4(2, tl, { val: 100000 }).yr, 2013.8, 1); near(tx4(4, { County: 'Lucas', City: 'Ottawa Hills' }, { val: 100000 }).yr, 4898.6, 1);
// Cincinnati: a bill at the business rate is the bill, not one with extra charges in it. A bill of $7 is a mistake at either rate.
var ci = { County: 'Hamilton', City: 'Cincinnati' }; near(tx4(5, ci, { val: 115000, bill: 3528.21, biz: true }).yr, 3528, 0); near(tx4(2, ci, { val: 115000, bill: 3528.21 }).yr, 115000 * .0215, 1); near(tx4(4, ci, { val: 173180, bill: 7.06, biz: true }).yr, 173180 * .0291, 1); near(tx4(4, ci, { val: 173180, bill: 7.06, biz: false }).yr, 173180 * .0215, 1);
// Cleveland: the full rate on the map, without the 10% credit. Lorain and Canton have no better figure than the usual gap between the two rates.
near(tx4(4, { County: 'Cuyahoga', City: 'Cleveland' }, { val: 100000, bill: 500, eff: 103.439, biz: true }).yr, 3620, 1); near(tx4(4, { County: 'Lorain', City: 'Lorain' }, { val: 100000, biz: true }).yr, 1570 * 1.47, 1); near(tx4(4, { County: 'Stark', City: 'Canton' }, { val: 100000, net: 45.132, biz: true }).yr, 1579.6 * 1.47, 1);
// Dayton: the building's own bill. Flat fees grow with the building, so $570 on $16,603 is no special charge and $4,000 is. The note is about business values, not homes.
var dt = { County: 'Montgomery', City: 'Dayton', 'List Price': 995000, 'Value Est': 995000 }, db = { val: 364010, net: 97.627, biz: true, land: 16603.32, fees: 569.84, credit: 0, bill: 17173.16, year: 2025, next: 541330 }, dx = tx4(12, dt, db);
near(dx.yr, 17173, 0); assert.ok(/plus \$570 of flat fees\. A sale/.test(dx.how)); assert.ok(/up 49% \(business property there rose about 18%\)/.test(dx.note)); dx = tx4(12, dt, more(db, { fees: 4000 })); near(dx.yr, 16603 * 1.02, 1); assert.ok(/unpaid water\)\. A sale/.test(dx.how));
near(tx4(12, dt, { val: 364010, net: 97.627, biz: true }).yr, 364010 * .35 * .097627 + 22, 1); assert.strictEqual(C.tax(lead({ County: 'Montgomery', City: 'Dayton' }), { val: 23520, land: 480.5, fees: 310, credit: 0, src: 'x' }).yr, 503, 'for a home $310 is a special charge');
// Without a county record: what such buildings really pay there. With an older rate file everything is as it was.
near(tx4(4, tl, null).yr, 3800, 1); near(tx4(4, { County: 'Franklin', City: 'Columbus' }, null).yr / tx4(3, { County: 'Franklin', City: 'Columbus' }, null).yr, 1.15, .01); near(tx4(4, { State: 'MI', County: 'Kent', City: 'X' }, null).yr, tx4(3, { State: 'MI', County: 'Kent', City: 'X' }, null).yr, 0);
var RT = globalThis.COST_RATES, kept = RT.ohBiz; delete RT.ohBiz; near(tx4(4, {}, ak).yr, tx4(3, {}, ak).yr, 0); near(tx4(4, tl, null).yr, 1960, 1); RT.ohBiz = kept;
globalThis.RENTS = RENTS; delete globalThis.TK; delete globalThis.RL;
// Leo's minimum: never under $70 a month, in the figure or its range. Higher figures are left alone, also Steadily's.
var tiny = C.of(lead({ 'Lead ID': 'tiny', State: 'HI', County: 'Honolulu', City: 'Honolulu', SqFt: 500 })); assert.strictEqual(tiny.insMo, 70); assert.strictEqual(tiny.ins.yr, 840); assert.ok(tiny.ins.min && tiny.ins.lo === 840 && tiny.ins.hi >= 840);
var usual = C.ins(lead()); assert.ok(!usual.min && usual.yr > 840 && usual.lo >= 840);
[[600, 840, true], [1500, 1500, false]].forEach(function (x) { var L = lead({ 'Lead ID': 'q' + x[0] }); C.putIns(L, { yr: x[0], sqft: 1200, year: 1950, eligible: true, on: Date.now() }); var i = C.of(L).ins; assert.strictEqual(i.quote.yr, x[0]); assert.strictEqual(i.yr, x[1]); assert.strictEqual(i.min, x[2]); });

// The daily scan's real tax bill is used where the county has no open record.
var b = C.of(lead({ 'Lead ID': 'b', State: 'PA', County: 'Allegheny', City: 'Pittsburgh', Math: JSON.stringify({ tax_src: 'bill', tax_mo: 200, tax_how: 'tax bill on record, 2025' }) }));
assert.strictEqual(b.taxMo, 200); assert.strictEqual(b.tax.kind, 'record');
// New places: Wisconsin's state roll, DeKalb County GA (next year's value is capped at the price), Florida just value, South Bend's 2% cap.
near(C.tax(lead({ State: 'WI', County: 'Winnebago', City: 'Oshkosh' }), { val: 141803, bill: 2445.07 }).yr, 2445, 1);
near(C.tax(lead({ State: 'GA', County: 'DeKalb', City: 'Decatur', 'List Price': 174900 }), { val: 272300, mills: 44.09 }).yr, 174900 * .4 * .04409 + 494, 1);
near(C.tax(lead({ State: 'FL', County: 'Citrus', City: 'Hernando' }), { val: 97775 }).yr, 97775 * .0155066, 1);
near(C.tax(lead({ State: 'IN', County: 'St. Joseph', City: 'South Bend' }), { val: 84100, rate: 4.9445, ref: [.346, .346] }).yr, 84100 * (.02 + .00346 * .88), 1);
var W = C.SRC.filter(function (x) { return x.id === 'wi'; })[0].read; assert.strictEqual(W({ GRSPRPTA: 2515.35, NETPRPTA: 2445.07 }).bill, 2445.07); near(W({ GRSPRPTA: 4515.4, NETPRPTA: 3922.81 }).bill, 4445.4, .01);

// Detroit, Fulton GA, Cook IL, Massachusetts and Maryland. Cook: three real 2025 bills, to the dollar. 1637 Emerald Ave SW: its real 2026 bill was $19,070 on a value of $1,165,400.
var by = function (id) { return C.SRC.filter(function (x) { return x.id === id; })[0]; };
near(C.tax(lead({ State: 'MI', County: 'Wayne', City: 'Detroit' }), by('detroit').read({ amt_assessed_value: 34000, amt_taxable_value: 12947 })).yr, 2822, 1);
assert.strictEqual(C.source(lead({ State: 'MI', County: 'Wayne', City: 'Romulus' })), null, 'the Detroit file has Detroit homes only'); assert.strictEqual(C.source(lead({ State: 'MI', County: 'Wayne', City: 'Detroit' })).id, 'detroit');
var em = by('fulton').read({ TotAppr: 1165400, TaxDist: '05', ParcelID: 'p' }), emL = lead({ State: 'GA', County: 'Fulton', City: 'Atlanta', 'List Price': 519000, 'Value Est': 577000 });
near(1165400 * .4 * em.mills / 1000, 19070, 100); near(C.tax(emL, em).yr, 519000 * .4 * .04074, 1);
var ck = lead({ State: 'IL', County: 'Cook', City: 'Chicago', 'List Price': 365000 });
near(C.tax(ck, { av: 17600, val: 176000, code: '70131' }).yr, 3666.27, 1); near(C.tax(ck, { av: 19461, val: 194610, code: '77170' }).yr, 4055.83, 1); assert.notStrictEqual(C.tax(ck, { av: 17600, val: 176000, code: '00000' }).kind, 'record', 'an unknown tax code is not a record');
var ckL = lead({ State: 'IL', County: 'Cook', City: 'Chicago', Address: '848 N Lawler Ave', ZIP: '60651' }), ckR = function (id, u) { return { pin: id, prop_address_full: '848 N LAWLER AVE' + u, prop_address_zipcode_1: '60651' }; };
assert.strictEqual(C.choose(by('cook'), [ckR('1', ' HSE')], P(ckL.Address), ckL).id, '1'); assert.strictEqual(C.choose(by('cook'), [ckR('1', ' 1'), ckR('2', ' 2')], P(ckL.Address), ckL), null, 'two flats at one address are not guessed');
assert.strictEqual(by('cook').then[0].read({ 'class': '517', board_tot: '9000' }).av, undefined, 'a shop is taxed another way');
near(C.tax(lead({ State: 'MA', County: 'Suffolk', City: 'Boston' }), by('ma').read({ TOTAL_VAL: 737000, CITY: 'BOSTON', FY: 2026 })).yr, 737 * 12.4, 1);
assert.ok(C.tax(lead({ State: 'MA' }), by('ma').read({ TOTAL_VAL: 100000, CITY: 'BOSTON', FY: 2023 })).acc < C.tax(lead({ State: 'MA' }), by('ma').read({ TOTAL_VAL: 100000, CITY: 'BOSTON', FY: 2026 })).acc, 'an old value counts for less');
near(C.tax(lead({ State: 'MD', County: 'Baltimore City', City: 'Baltimore' }), by('md').read({ NFMTTLVL: 150000, JURSCODE: 'BACI', DESCTOWN: null })).yr, 1500 * 2.36, 1);
near(C.tax(lead({ State: 'MD', County: 'Wicomico', City: 'Fruitland' }), by('md').read({ NFMTTLVL: 388000, JURSCODE: 'WICO', DESCTOWN: 'WICO Fruitland' })).yr, 3880 * (.7799 + .92 + .112), 1);
near(C.tax(lead({ State: 'MD', County: "Prince George's", City: 'Bowie' }), by('md').read({ NFMTTLVL: 100000, JURSCODE: 'PRIN', DESCTOWN: null })).yr, 1486, 1);

// Tennessee: the state's own rate where the home stands. Two or more rentals in one building are taxed on 40% of the value and not 25%, as in Chattanooga's file: 4310 6th Ave is worth 167,400 there and pays on 66,960.
var tnL = function (o) { return lead(Object.assign({ State: 'TN', County: 'Shelby', City: 'Memphis', 'List Price': 100000, 'Value Est': 100000, Type: 'multi_family' }, o)); }, tn = function (o, r) { return C.tax(tnL(o), r); };
var inTown = function (co, city, val) { return Object.assign(val ? { val: val } : { none: 'no-source' }, { at: { county: co, city: city, schools: [] } }); }, sixth = tnL({ Address: '4310 6th Ave', City: 'Chattanooga', County: 'Hamilton', ZIP: '37407' });
near(tn({}, inTown('Shelby', 'Memphis')).yr, 40000 * .0527081, 1); near(tn({ Type: 'single_family' }, inTown('Shelby', 'Memphis')).yr, 25000 * .0527081, 1); near(tn({}, inTown('Shelby', '')).yr, 40000 * .02702382, 1);
near(tn({ County: 'Madison', City: 'Jackson' }, inTown('Madison', 'Jackson')).yr, 75740 * .4 * .03485, 1); near(tn({ County: 'Knox', City: 'Knoxville' }, inTown('Knox', 'Farragut')).yr, 40000 * .010158, 1);
near(tn({ County: 'Davidson', City: 'Nashville' }, inTown('Davidson', 'Nashville-Davidson metropolitan government (balance)', 343700)).yr, 343700 * .4 * .02814, 1); assert.ok(/2026 rate for Nashville\./.test(tn({ County: 'Davidson' }, inTown('Davidson', 'Nashville-Davidson metropolitan government (balance)', 1e5)).how));
assert.strictEqual(C.source(sixth).id, 'chattanooga'); var six = C.choose(by('chattanooga'), [{ attributes: { ADDRESS: '4310 06TH AVE', APPVALUE: 167400, TAX_MAP_NO: '168I J 009' } }, { attributes: { ADDRESS: '4310 16TH AVE', APPVALUE: 1, TAX_MAP_NO: 'x' } }], P(sixth.Address), sixth);
near(tn({ Address: '756 Garland St' }, inTown('Shelby', 'Memphis', 181800)).yr, 1956 + 1877, 1); /* a real 2026 bill, county and city, for a duplex that asks $165,000 */
near(C.tax(sixth, Object.assign(six, inTown('Hamilton', 'Chattanooga', six.val))).yr, 66960 * .034457, 1); assert.ok(C.placed(tnL({})) && tn({}, inTown('Shelby', 'Memphis')).local && !C.tax(sixth, six).local);
assert.strictEqual(tn({}, null).kind, 'area'); near(tn({}, null).yr / tn({ Type: 'single_family' }, null).yr, 1.6, .01); near(tn({ State: 'KY', County: 'Fayette' }, null).yr / tn({ State: 'KY', County: 'Fayette', Type: 'single_family' }, null).yr, 1, .001);

// Fort Wayne: 2% cap plus the Fort Wayne school levy. A home outside the city pays the plain local rate.
var alL = lead({ State: 'IN', County: 'Allen', City: 'Fort Wayne', 'List Price': 100000, 'Value Est': 100000 }), alr = function (u) { return by('allen').read({ TaxingUnit: u, TotalAV: 100000, ParcelNumber: 'p' }); };
near(C.tax(alL, alr('074 FT WAYNE WAYNE (91-95)')).yr, 2000 + 266.3 * .88, 1); near(C.tax(alL, alr('070 FORT WAYNE ADAMS EACS (65)')).yr, 2000, 1); near(C.tax(alL, alr('049 LAKE (18)')).yr, 1752.9 * .88, 1);
// Michigan by city or township and school district, plus the 1% collection fee. The state's own estimator says 80.8934 for Lansing and 83.0062 for Detroit.
var mi = function (c, at) { return Math.round(C.tax(lead({ State: 'MI', County: c, City: 'X', 'List Price': 200000, 'Value Est': 200000 }), { sev: 100000, at: at }).yr) / 100; };
near(mi('Ingham', { city: 'Lansing', unit: 'Lansing city', schools: ['Lansing Public School District'] }), 80.89, .01); near(mi('Wayne', { city: 'Detroit', unit: 'Detroit city', schools: ['Detroit City School District'] }), 83.01, .01);
near(mi('Ingham', { city: '', unit: 'Delhi charter township', schools: ['Holt Public Schools'] }), 68.5646 * 1.01, .01); near(mi('Ingham', { city: 'Webberville', unit: 'Leroy township', schools: ['Webberville Community Schools'] }), 76.2024 * 1.01, .01);
near(mi('Eaton', { unit: 'Delta Charter Township', schools: ['Waverly Community Schools'] }), 59.3419 * 1.01, .01); near(mi('Eaton', { unit: 'Village of Bellevue', schools: ['Bellevue Community Schools'] }), 61.4579 * 1.01, .01); near(mi('Eaton', { unit: 'City of Lansing', schools: ['Holt Public Schools'] }), 80.234 * 1.01, .01);
near(mi('Ingham', { city: '', unit: 'Lansing charter township', schools: ['East Lansing School District'] }), 69.2418 * 1.01, .01);
near(mi('Macomb', { city: 'St. Clair Shores', unit: 'St. Clair Shores city', schools: ['Lakeview Public Schools (Macomb)'] }), 65.6075 * 1.01, .01); near(mi('Macomb', { city: 'Warren', unit: 'Warren city', schools: ['Warren Woods Public Schools'] }), 71.1489 * 1.01, .01);
// Texas: county + county-wide districts + city + schools (+ college, water and fire district). Units on the home's own record add up the same way.
var tx = function (c, rec) { return C.tax(lead({ State: 'TX', County: c, City: 'X', 'List Price': 200000, 'Value Est': 200000 }), rec); }, sa = { none: 'no-source', at: { county: 'Bexar', city: 'San Antonio', unit: '', schools: ['Northside Independent School District'] } };
assert.strictEqual(tx('Bexar', sa).kind, 'rate'); assert.ok(tx('Bexar', sa).yr > 4200 && tx('Bexar', sa).yr < 5200, tx('Bexar', sa).yr); assert.strictEqual(tx('Bexar', null).kind, 'area');
var fbx = by('fortbend').read({ TOTALVALUE: 249254, TAXUNITS: 'C09,D01,G01,J07,M27,S07,CAD' }); near(tx('Fort Bend', fbx).yr, 2492.54 * (.570825 + .01 + .412 + .096183 + .127 + .9869), 2); assert.strictEqual(tx('Fort Bend', fbx).acc, 95);
assert.ok(tx('Fort Bend', by('fortbend').read({ TOTALVALUE: 249254, TAXUNITS: 'C09,D01,G01,M999,S07' })).acc < 90); assert.strictEqual(by('fortbend').read({ TOTALVALUE: 1, TAXUNITS: 'CAD' }).units, null);
near(tx('Williamson', by('wilco').read({ PRVASSDVAL: 300000, CNTASSDVAL: 0, CVTTXCD: 'CAD,GWI,RFM,CRR,SRR,J01,W09' })).yr, 3000 * (.369447 + .044329 + .372 + .8931 + .1034 + .017), 2);
var hs = { val: 200000, at: { county: 'Harris', city: '', unit: '', schools: ['Cypress-Fairbanks Independent School District'] }, water: ['HARRIS COUNTY MUD 044'], fire: ['HC ESD 9 (FIRE)'] }, hs0 = Object.assign({}, hs, { water: [], fire: [] }); near(tx('Harris', hs).yr - tx('Harris', hs0).yr, 2000 * (.28 + .0388), 2); assert.ok(tx('Harris', Object.assign({}, hs, { water: ['NOT A KNOWN MUD'] })).acc <= 80);
// Georgia: the sale price times the rate of the city, or of the county outside the cities.
var gx = function (c, city) { return C.tax(lead({ State: 'GA', County: c, City: 'X', 'List Price': 200000, 'Value Est': 250000 }), { none: 'no-source', at: { county: c, city: city, unit: '', schools: [] } }); };
near(gx('Chatham', 'Savannah').yr, 80 * (28.789 + 11.749), 1); near(gx('Chatham', '').yr, 80 * (28.789 + 6.502), 1); near(gx('Muscogee', 'Columbus').yr, 80 * 39.145, 1); assert.strictEqual(gx('Gwinnett', 'Duluth').kind, 'area', 'a city whose rate is not on file is not guessed low');
assert.strictEqual(tx('Montgomery', { none: 'x', at: { county: 'Montgomery', city: '', unit: '', schools: ['Conroe Independent School District'] } }).acc <= 75, true, 'outside a city the water district is unknown');

// Every figure says how accurate it is: high with a county record, lower without one, never 100 unless Leo typed it.
[C.tax(ca, { val: 51400, net: 45.132 }), C.tax(ca, null), C.tax(lead({ State: 'TX', County: 'Bexar', City: 'San Antonio' }), null)].forEach(function (x) { assert.ok(x.acc >= 50 && x.acc < 100, 'acc ' + x.acc); });
assert.ok(C.tax(ca, { val: 51400, net: 45.132 }).acc > C.tax(ca, null).acc); assert.ok(C.ins(lead()).acc >= 50 && C.ins(lead()).acc < 100);

// Double check: a bill confirms, contradicts or cannot settle the figure, by state rule.
var cmp = C.compare, y = new Date().getFullYear() - 1;
assert.strictEqual(cmp(lead(), 1000, 1050, y).ok, true); assert.strictEqual(cmp(lead(), 1000, 1500, y).ok, false); assert.strictEqual(cmp(lead(), 1000, 1050, y - 6).ok, null);
assert.strictEqual(cmp(lead({ State: 'AL' }), 1000, 460, y).ok, true, 'an Alabama owner pays half'); assert.strictEqual(cmp(lead({ State: 'IN' }), 1000, 460, y).ok, null);
assert.strictEqual(cmp(lead({ State: 'MI' }), 1000, 1000, y).ok, null, 'a sale resets it'); assert.ok(!cmp(lead({ State: 'MI' }), 1000, 1000, y).use);
// A pulled bill replaces an estimate only where it holds after a sale.
var pa = lead({ 'Lead ID': 'pa', State: 'PA', County: 'Allegheny', City: 'Pittsburgh' }), est = C.of(pa).tax; assert.notStrictEqual(est.kind, 'record');
assert.ok(C.putBill(pa, [{ year: y - 1, tax: 10 }, { year: y, tax: Math.round(est.yr * 1.3) }])); assert.strictEqual(C.of(pa).tax.yr, Math.round(est.yr * 1.3)); assert.strictEqual(C.of(pa).tax.acc, 93);
var ky = lead({ 'Lead ID': 'ky', State: 'KY', County: 'Jefferson', City: 'Louisville' }), k0 = C.of(ky).tax.yr; C.putBill(ky, [{ year: y, tax: 300 }]); assert.strictEqual(C.of(ky).tax.yr, k0); assert.ok(!C.putBill(ky, []));
// Steadily's estimate is used only when it priced this home, and never for one it will not insure.
var si = lead({ 'Lead ID': 'si' }), q = { yr: 1500, sqft: 1250, year: 1920, eligible: true, on: Date.now() }, ins0 = C.of(si).ins.yr;
[[{ sqft: 1900 }, 'size'], [{ sqft: 2300, year: 1980 }, 'unknown'], [{ eligible: false }, 'no'], [{ sqft: null }, 'unknown']].forEach(function (x) { C.putIns(si, Object.assign({}, q, x[0])); assert.strictEqual(C.insOf(si).fit, x[1]); assert.strictEqual(C.of(si).ins.yr, ins0); });
assert.ok(C.putIns(si, q)); assert.strictEqual(C.of(si).ins.yr, 1500); assert.strictEqual(C.of(si).insMo, 125); assert.ok(!C.putIns(si, { none: 'busy' }));
C.putIns(si, Object.assign({}, q, { on: Date.now() - 200 * 864e5 })); assert.strictEqual(C.insOf(si), null, 'too old');
var feed = function (rows) { global.fetch = rows ? function () { return Promise.resolve({ ok: true, json: function () { return Promise.resolve({ features: rows.map(function (a) { return { attributes: a }; }) }); } }); } : function () { return Promise.reject(new Error('down')); }; };
var ch = lead({ 'Lead ID': 'ch', Address: '4134 E 142nd St', City: 'Cleveland', County: 'Cuyahoga', ZIP: '44128' }), cr = { par_addr_all: '4134 E 142 ST', parcel_zip: '44128', certified_tax_total: 50000, net_tax_total: 1170, effective_rate: 72.138, total_net_delq_balance: 0, parcel_id: '1' };
(async function () {
  feed([cr]); var a = await C.recheck(ch); assert.strictEqual(a.level, 'ok'); assert.ok(a.rows.some(function (x) { return x.name === 'Back taxes' && x.ok; }));
  feed([Object.assign({}, cr, { net_tax_total: 240 })]); a = await C.recheck(ch); assert.strictEqual(a.level, 'bad', 'an odd bill is never called confirmed'); assert.ok(C.of(ch).tax.acc <= 80);
  feed([cr]); await C.recheck(ch); feed(null); a = await C.recheck(ch); assert.ok(a.down); assert.ok(a.rows.some(function (x) { return x.name === 'Tax after you buy' && x.tag === 'Saved copy'; }));
  feed([]); a = await C.recheck(lead({ 'Lead ID': 'nm' })); assert.strictEqual(a.level, 'est');
  a = await C.recheck(ky); assert.strictEqual(a.level, 'est');
  console.log('Taxes and insurance: all checks passed');
})().catch(function (e) { console.error(e); process.exit(1); });
// When the county does not answer, the CRM backend is asked instead, and from then on asked first.
(async function () {
  await new Promise(function (r) { setTimeout(r, 300); });
  var L = lead({ 'Lead ID': 'via', Address: '4097 E 150th St', City: 'Cleveland', State: 'OH', ZIP: '44128', County: 'Cuyahoga' }), direct = 0, via = [], old = global.fetch;
  global.fetch = function () { direct++; return Promise.reject(new Error('down')); };
  C.api.via = function (u) { via.push(u); return Promise.resolve([]); };
  assert.strictEqual((await C.lookup(L)).none, 'no-match'); assert.strictEqual(direct, 1); assert.strictEqual(via.length, 1); assert.ok(/^https:\/\/gis\.cuyahogacounty\.gov\/.*\/query\?f=json&/.test(via[0]));
  await C.lookup(L); assert.strictEqual(direct, 1, 'straight to the backend'); assert.strictEqual(via.length, 2);
  C.api.via = function () { return Promise.reject(new Error('Unknown action')); };
  await assert.rejects(C.lookup(L)); await assert.rejects(C.lookup(Object.assign({}, L, { County: 'Summit' })), /down/);
  C.api.via = null; global.fetch = old; console.log('county fallback checks passed');
})().catch(function (e) { console.error(e); process.exit(1); });
// An address the county does not know: what carries its number near the home is asked for next, and a building is looked up whatever unit its listing names.
(async function () {
  await new Promise(function (r) { setTimeout(r, 600); });
  var old = global.fetch, asked = [], L = lead({ 'Lead ID': 'rng', Address: '1900 Preston Ave #2', Type: 'multi_family', ZIP: '44305', 'List Price': 215000 });
  global.fetch = function (u) { u = decodeURIComponent(u); asked.push(u); return Promise.resolve({ ok: true, json: function () { return Promise.resolve({ features: /esriGeometryEnvelope/.test(u) ? [{ attributes: { SITEADDRESS: '1898& 1900  PRESTON AVE', CVTTXCD: '530', CNTASSDVAL: 32680, USECD: '520', PARCELID: '1' } }] : [] }); } }); };
  C.api.file = function () { return Promise.resolve({ d: {} }); }; C.api.spot = function () { return Promise.resolve({ lat: 41.06, lon: -81.46 }); };
  var x = await C.lookup(L); assert.strictEqual(x.val, 93371); assert.strictEqual(x.biz, false); assert.strictEqual(asked.length, 2); assert.ok(asked[1].includes("where=SITEADDRESS LIKE '%1900 %'") && asked[1].includes('geometry=-81.463375,41.057500,-81.456625,41.062500'));
  assert.strictEqual((await C.lookup(Object.assign({}, L, { Type: 'condo' }))).none, 'unit'); assert.strictEqual(asked.length, 2);
  C.api.spot = function () { return Promise.reject(new Error('no answer')); }; assert.strictEqual((await C.lookup(L)).none, 'no-match', 'no place, no second look');
  delete C.api.spot; C.api.file = null; global.fetch = old; console.log('second look checks passed');
})().catch(function (e) { console.error(e); process.exit(1); });
// Tax files (tools/tax/build_data.py), the DeKalb bill page and the three rows Leo asked for: last full bill, back taxes, tax after the sale.
(async function () {
  await new Promise(function (r) { setTimeout(r, 900); });
  var old = global.fetch, rows = [], files = {}, row = function (a, n) { return a.rows.filter(function (x) { return x.name === n; })[0]; };
  global.fetch = function (u) { return Promise.resolve({ ok: true, json: function () { return Promise.resolve({ features: (/TaxSaleParcels/.test(u) ? files.sale || [] : rows).map(function (a) { return { attributes: a }; }) }); } }); };
  C.api.file = function (p) { return files[p] ? Promise.resolve(files[p]) : /back\.json$/.test(p) ? Promise.reject(new Error('HTTP 404')) : Promise.resolve({ d: {} }); };
  // Dayton: the bill without the live-in owner's credit, its fees, the new value, and what is owed
  var L = lead({ 'Lead ID': 'dy1', Address: '1210 Superior Ave', City: 'Dayton', State: 'OH', ZIP: '45402', County: 'Montgomery', 'List Price': 30000 });
  rows = [{ siteaddress: '1210 SUPERIOR AVE', cntassdval: 23520, cvttxcd: 'R72', classcd: 'R', parcelid: 'R72 07711 0103' }];
  files['data/tax/oh57/03.json'] = { y: 2025, d: { R72077110103: [480.5, 22.5, 12, 23520, 62340] } };
  var a = await C.recheck(L); assert.strictEqual(a.tax.yr, 503); assert.ok(/491 for 2025/.test(row(a, 'Last full bill').text)); assert.strictEqual(a.level, 'ok');
  assert.strictEqual(row(a, 'Back taxes').tag, 'Not confirmed', 'a list that did not load never reads as nothing owed');
  assert.ok(/up 165%/.test(a.note)); assert.strictEqual(a.tax.acc, 85);
  files = Object.assign({}, files); files['data/tax/oh57/back.json'] = { on: '2026-12-22', d: { R72077110103: 812.4 } };
  a = await C.recheck(L); assert.strictEqual(row(a, 'Back taxes').ok, false); assert.ok(/\$812 is unpaid as of Dec 22, 2026/.test(row(a, 'Back taxes').text));
  C.api.file = function (p) { return files[p] ? Promise.resolve(files[p]) : Promise.resolve({ d: {} }); };
  // One-time charges stay out of the yearly figure and are named
  assert.ok(/special charges/.test(C.tax(L, { val: 23520, land: 480.5, fees: 4000, credit: 0, bill: 4480.5, year: 2025, src: 'x' }).how)); assert.strictEqual(C.tax(L, { val: 23520, land: 480.5, fees: 4000, credit: 0, src: 'x' }).yr, 503);
  // DeKalb: flat fees come from the home's own bill, or the usual amount when the page does not answer; not inside Atlanta or Decatur
  var dk = lead({ 'Lead ID': 'dk1', Address: '5802 Simone Dr', City: 'Stone Mountain', State: 'GA', ZIP: '30087', County: 'DeKalb', 'List Price': 214900 });
  rows = [{ ADDRESS_NUMBER: 5802, FULL_STREET_NAME: 'Simone Drive', ZIP: '30087', TOTAPR1: 253400, CVTTXDSCRP: 'UNINCORPORATED', PARCELID: '18 021 03 041' }];
  a = await C.recheck(dk); assert.strictEqual(a.tax.yr, 4284); assert.ok(/^About \$/.test(row(a, 'Last full bill').tag)); assert.strictEqual(row(a, 'Back taxes').tag, 'Not confirmed');
  C.api.bill = function (c, id) { assert.deepStrictEqual([c, id], ['dekalb', '18 021 03 041']); return Promise.resolve({ year: 2026, bill: 5139.39, due: 0, fees: [['DEKALB SANI', 362.3], ['STREET LIGHT', 54], ['STORM WATER', 132]] }); };
  a = await C.recheck(dk); assert.strictEqual(a.tax.yr, 4338); assert.ok(/5,139 for 2026, with \$548 of flat fees/.test(row(a, 'Last full bill').text)); assert.strictEqual(row(a, 'Back taxes').tag, 'None');
  assert.strictEqual(C.tax(dk, { val: 253400, mills: 43.5, town: 'ATLANTA-ANNEX', src: 'x' }).yr, Math.round(214900 * .4 * .0435));
  // Alabama: only homes sold to the state are on the list
  var al = lead({ 'Lead ID': 'al1', Address: '7233 Naples Ave', City: 'Birmingham', State: 'AL', ZIP: '35206', County: 'Jefferson' });
  rows = [{ ADDR_APR: '7233 NAPLES AVE', ZIP: 35206, PrevParcelTotal: 60000, PARCELID: '2300143018004000' }]; files['data/tax/al/back.json'] = { on: '2026-12-18', d: { '2300143018004000': [2000, 125.53] } };
  a = await C.recheck(al); assert.strictEqual(row(a, 'Back taxes').tag, 'Sold to the state');
  files['data/tax/al/back.json'].d = {}; a = await C.recheck(al); assert.strictEqual(row(a, 'Back taxes').ok, null, 'not on the list is not proof that nothing is owed');
  // Indianapolis: the bill from the state, the tax sale list from the county
  var mi = lead({ 'Lead ID': 'in1', Address: '4461 N Delaware St', City: 'Indianapolis', State: 'IN', ZIP: '46205', County: 'Marion', 'List Price': 300000 });
  rows = [{ STNUMBER: '4461', FULL_STNAME: 'N DELAWARE ST', ZIPCODE: '46205', ASSESSORYEAR_TOTALAV: 323000, TAX_DISTRICT_ID: '801', PARCEL_C: '8014934' }]; files['data/tax/in49/34.json'] = { y: 2026, d: { '8014934': [7592.52, 0, 0, 0] } };
  files.sale = [{ TAXYEAR: '2025 PAYABLE 2026', STATUSNAME: 'Sold', STATUSDATE: 1797811200000, DELTAXPEN: 4380, MINIMUMBID: 5898 }]; a = await C.recheck(mi); assert.strictEqual(row(a, 'Back taxes').tag, 'Tax sale'); assert.ok(/7,593 for bills paid in 2026/.test(row(a, 'Last full bill').text));
  files.sale = []; a = await C.recheck(mi); assert.strictEqual(row(a, 'Back taxes').tag, 'Not on the tax sale list');
  // A lien on the bill is not a yearly fee
  files['data/tax/in49/34.json'].d['8014934'] = [7592.52, 5364, 0, 2535]; a = await C.recheck(mi); assert.ok(a.tax.yr < 8300 && /5,364 of special charges, left out/.test(a.tax.how)); assert.strictEqual(row(a, 'Compared with the bill').ok, true);
  // Fort Wayne: the map runs behind, so the value on the bill counts
  rows = [{ LocationAddress: '739 POPLAR ST', ZipCode: '46802', TaxingUnit: '074 FT WAYNE WAYNE (91-95)', TotalAV: 51700, ParcelNumber: '02-12-11-308-001.000-074' }]; files['data/tax/in02/01.json'] = { y: 2026, d: { '021211308001000074': [1802.52, 0, 0, 935.51, 80100] } };
  a = await C.recheck(lead({ 'Lead ID': 'al9', Address: '739 Poplar St', City: 'Fort Wayne', State: 'IN', ZIP: '46802', County: 'Allen', 'List Price': 64900 })); assert.strictEqual(a.tax.yr, Math.round(80100 * (.02 + .002663 * .88))); assert.strictEqual(a.level, 'ok');
  // Lorain: this bill plus earlier years, less what was paid
  var lo = by('lorain').read({ Appraised_Total_100: 90000, Current_Tax: 1433.86, Prior_Tax: 704.57, Paid: 1412.77, Tax_Year: 2025 }); assert.strictEqual(lo.back, 726); assert.strictEqual(by('lorain').read({ Current_Tax: 50, Prior_Tax: 0, Paid: 60 }).back, 0);
  // Counties that share no bills: the box works it out and never sends the person to look
  var af = lead({ 'Lead ID': 'mg1', Address: '212 Burgwyn Rd', City: 'Montgomery', State: 'AL', ZIP: '36104', County: 'Montgomery' }), par = { PropertyAddr1: '212 BURGWYN RD', TotalValue: 60000, AssessmentClass: '3   ', ParcelNo: 'x' };
  rows = [par]; a = await C.recheck(af); assert.strictEqual(row(a, 'Last full bill').tag, 'About $' + Math.round(a.tax.yr / 2)); par.AssessmentClass = '2   '; a = await C.recheck(af); assert.strictEqual(row(a, 'Last full bill').tag, 'About $' + a.tax.yr);
  C.api.geo = function () { return Promise.resolve({ countyName: 'Ingham County', place: { kind: 'city', basename: 'Lansing' }, cousub: { name: 'Lansing city' }, schools: ['Lansing Public School District'], lat: 42, lon: -84 }); };
  rows = [{ PROPADDRNU: '2905', PROPSTREET: 'FIELDING DR', PROPCITY: 'LANSING', PROPZIP: '48911', SCHOOLDIST: '33020', HOMESTEAD: 100, MBORSEV: 50000, MBORTAX_0: 40000, PARCELNUM: 'p' }]; a = await C.recheck(lead({ 'Lead ID': 'in9', Address: '2905 Fielding Dr', City: 'Lansing', State: 'MI', ZIP: '48911', County: 'Ingham' }));
  assert.strictEqual(row(a, 'Last full bill').tag, 'About $' + Math.round(a.tax.yr * .8 - .018 * 1.01 * 40000).toLocaleString()); assert.strictEqual(row(a, 'Back taxes').tag, 'Not confirmed');
  C.api.geo = C.api.bill = null; files['data/tax/ky/back.json'] = { y: 2025, d: [['1104 BARRET AVE', 3619.24], ['2123 DOROTHY AVE Apt 2', 3346.28]] };
  var ky = function (id, ad) { return lead({ 'Lead ID': id, Address: ad, City: 'Louisville', State: 'KY', ZIP: '40204', County: 'Jefferson' }); };
  a = await C.recheck(ky('ky1', '1104 Barret Avenue')); assert.strictEqual(row(a, 'Back taxes').tag, '$3,619 owed'); assert.strictEqual(row(a, 'Last full bill').tag, 'Not confirmed');
  a = await C.recheck(ky('ky2', '2123 Dorothy Ave')); assert.strictEqual(row(a, 'Back taxes').ok, null, 'a unit is not the house, and not on the list is not proof');
  // Louisville: the clerk's own search comes first, one address at a time
  var askd = '', late = []; C.api.bill = function (c, id) { askd = c + ' ' + id; return Promise.resolve({ rows: late }); };
  late = [['820 S 31ST ST', 2023, 1592.58, 'Delinquent', 'None', 55800], ['820 S 31ST ST', y - 1, 1224.49, 'Delinquent', 'None', 55800], ['820 S 31ST ST', 2014, 0, 'Paid', 'None', 26330], ['1820 S 31ST ST', 2020, 999, 'Delinquent', 'None', 1], ['820 R S 31ST ST', 2020, 999, 'Delinquent', 'None', 1], ['820 S 31ST ST', 2012, 0, 'Sold', 'Assigned', 9]];
  a = await C.recheck(ky('ky3', '820 S 31st St')); assert.strictEqual(askd, 'louisville 820 S 31ST'); assert.strictEqual(row(a, 'Back taxes').tag, '$2,817 owed'); assert.ok(/for 2023 and .*bought the unpaid 2012 bill/.test(row(a, 'Back taxes').text)); assert.strictEqual(row(a, 'Last full bill').tag, 'About $703');
  late = late.slice(5); a = await C.recheck(ky('ky4', '820 S 31st St')); assert.strictEqual(row(a, 'Back taxes').tag, 'Lien sold'); assert.ok(/but a private company bought the unpaid 2012 bill and is still owed\. The/.test(row(a, 'Back taxes').text));
  late = [['2523 SAINT XAVIER ST', 2024, 0, 'Paid', 'None', 0]]; a = await C.recheck(ky('ky5', '2523 St Xavier St')); assert.strictEqual(askd, 'louisville 2523 SAINT XAVIER'); assert.strictEqual(row(a, 'Back taxes').tag, 'None');
  late = []; a = await C.recheck(ky('ky6', '3026 Grand Ave')); assert.strictEqual(row(a, 'Back taxes').tag, 'None found'); assert.strictEqual(row(a, 'Last full bill').tag, 'Not confirmed');
  C.api.bill = function () { return Promise.reject(new Error('down')); }; a = await C.recheck(ky('ky7', '1104 Barret Ave')); assert.strictEqual(row(a, 'Back taxes').tag, '$3,619 owed', 'falls back to the printed list'); C.api.bill = null;
  assert.ok(!/by hand|look up|ask the/i.test(require('fs').readFileSync(require('path').join(__dirname, '../costs.js'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')), 'no chores');
  // Elkhart comes from the state's bill file alone
  global.fetch = function (u) { assert.strictEqual(u, 'data/tax/in20/23.json'); return Promise.resolve({ ok: true, json: function () { return Promise.resolve([{ a: '223 W BEARDSLEY', z: '46514', id: '200605132009000012', v: 177400, r: 0.020198, b: [3583.18, 0, 0, 0], y: 2026 }]); } }); };
  a = await C.recheck(lead({ 'Lead ID': 'el1', Address: '223 W Beardsley Ave', City: 'Elkhart', State: 'IN', ZIP: '46514', County: 'Elkhart' })); assert.strictEqual(a.tax.yr, 3583);
  global.fetch = old; C.api.file = C.api.bill = null; // The price paid sets the tax in KY, GA and CA, and nowhere else
  var K = lead({ 'Lead ID': 'k1', Address: '3026 Grand Ave', City: 'Louisville', State: 'KY', County: 'Jefferson', 'List Price': 100000 }), k1 = C.of(K).tax, k2 = C.of(K, 70000).tax;
  assert.strictEqual(k1.yr, 1260); assert.strictEqual(k2.yr, 882); assert.ok(/your price of \$70,000/.test(k2.how)); assert.deepStrictEqual(k2.sale[0], 'resets to your price'); assert.strictEqual(Math.round(70000 * k1.by.per + k1.by.add), k2.yr);
  var G = lead({ 'Lead ID': 'g1', State: 'GA', County: 'DeKalb', City: 'Stone Mountain', 'List Price': 214900 }), rg = { val: 180000, mills: 43.5, town: 'UNINCORPORATED', src: 'x' };
  [150000, 214900, 400000].forEach(function (p) { var t = C.tax(G, rg, p); assert.ok(Math.abs(Math.min(p, t.by.cap) * t.by.per + t.by.add - t.yr) < 1, 'the calculator and the tax agree at ' + p); });
  assert.strictEqual(C.tax(L, { val: 23520, land: 480.5, fees: 0, credit: 0, src: 'x' }, 9000).yr, C.tax(L, { val: 23520, land: 480.5, fees: 0, credit: 0, src: 'x' }).yr, 'a price does not move an Ohio bill');
  // Reading ahead: active homes one at a time, once
  var asked = []; C.api.pause = 1; C.api.file = null; rows = []; global.fetch = (function (f) { return function (u) { asked.push(u); return f(u); }; })(global.fetch);
  var ahead = [1, 2, 3].map(function (i) { return lead({ 'Lead ID': 'ah' + i, Address: i + ' Elm St', City: 'Canton', State: 'OH', County: 'Stark', ZIP: '44702' }); });
  C.ahead(ahead); await new Promise(function (r) { setTimeout(r, 200); }); assert.strictEqual(asked.length, 3); assert.ok(ahead.every(function (l) { return C.of(l).looked; }));
  console.log('Bill, fee and back tax checks passed');
})().catch(function (e) { console.error(e); process.exit(1); });

/* A tax read by hand at the county names the county, and is never tested against itself as if it were a Realtor.com bill */
(function () {
  var C = globalThis.COSTS || require('../costs.js'), L = { 'Lead ID': 'hand1', Address: '317 Kearsarge St', City: 'Pittsburgh', State: 'PA', ZIP: '15211', County: 'Allegheny', 'List Price': 350000, SqFt: 2040, Math: JSON.stringify({ tax_src: 'bill', tax_mo: 379, tax_acc: 85, tax_how: 'tax bill worked out by hand', tax_from: 'Allegheny County record' }) };
  var t = C.of(L).tax; if (t.src !== 'Allegheny County record' || t.yr !== 4548 || t.acc !== 85) throw new Error('hand-read tax not used');
  C.recheck(L).then(function (r) { var x = JSON.stringify(r); if (/Realtor\.com|"Agrees"/.test(x) || !/From the county record/.test(x)) throw new Error('hand-read tax shown wrongly: ' + x); console.log('Hand-read tax checks passed'); });
})();
