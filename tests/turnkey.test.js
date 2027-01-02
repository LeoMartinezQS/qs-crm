// The three Turnkey boxes: Zillow homes listed 30 to 60, 61 to 90 and over 90 days that pay 5% cash on cash.
// Run: node tests/turnkey.test.js
const fs = require('fs'), assert = require('assert'), R = require('../rents.js'), T = require('../tools/rentals/build.js'), score = require('../tools/turnkey/score.js');
const html = fs.readFileSync(__dirname + '/../index.html', 'utf8'), c = T.page();
const day = n => new Date(Date.now() - n * 864e5).toISOString().slice(0, 10);
const lead = o => Object.assign({ 'Lead ID': 'a', Tier: 'K', Address: '1 Main St', City: 'Toledo', State: 'OH', ZIP: '43609', County: 'Lucas', Beds: 4, Baths: 2, SqFt: 1800, Type: 'multi_family', 'Listing Status': 'Active', 'List Price': 90000,
  'Rent Source': 'Safe rent (Census and Zillow ZIP figures)', Description: '2 units.' }, o);
const see = (e, o) => { c.TK = e ? { a: Object.assign({ d: day(45), c: 't', u: 2 }, e) } : {}; c.TKC = new WeakMap(); return lead(o); };

// not in the list: in no box
assert.strictEqual(c.tkOf(see(null)), null); assert.strictEqual(c.tkBox(see(null)), '');

// the box follows the day it was listed
for (const [n, box] of [[29, ''], [30, '1'], [60, '1'], [61, '2'], [90, '2'], [91, '3'], [900, '3']]) assert.strictEqual(c.tkBox(see({ d: day(n) })), box, n + ' days');
assert.ok(c.fitsTK(see({ d: day(45) }), '13') && !c.fitsTK(see({ d: day(70) }), '13') && c.fitsTK(see({ d: day(70) }), '123'));

// both fees, and the bigger one never pays more
let l = see({}), x = c.tkOf(l), paid = x.at[0].coc;
assert.deepStrictEqual(Array.from(x.at, a => a.fee), [5000, 10000]); assert.ok(x.at[0].coc > x.at[1].coc && x.at[0].offer >= x.at[1].offer && x.at[0].coc >= 5, 'a cheap Toledo duplex pays');
// the offer shown really makes 5%, and $1,000 more does not
l = see({}, { 'List Price': 165000 }); x = c.tkOf(l); const v = c.calcDefaults(l); v.repairs = 0; v.fee = 5000;
assert.ok(x.at[0].offer < 165000 && x.at[0].offer >= .85 * 165000 && c.cCashAt(v, x.at[0].offer).coc >= .05 && c.cCashAt(v, x.at[0].offer + 1000).coc < .05);
// more than 15% off, a sold home or one under $75,000 is in no box
assert.strictEqual(c.tkOf(see({}, { 'List Price': 260000 })), null);
assert.strictEqual(c.tkOf(see({}, { 'Listing Status': 'Off Market' })), null);
assert.strictEqual(c.tkOf(see({}, { 'List Price': 74000 })), null);
// the HOA fee and a low lease bring the return down, a lease above the careful rent brings it up
assert.ok(c.tkOf(see({ h: 100 })).at[0].coc < paid);
const o = R.of(lead({}), 2), low = R.of(lead({}), 2, o.safe - 200), high = R.of(lead({}), 2, 99999);
assert.ok(low.use === o.safe - 200 && low.from === 'lease' && high.use === o.likely && o.from === 'safe' && R.of(lead({}), 2, 0).use === o.use);
assert.ok(c.tkOf(see({ l: o.safe - 50 })).at[0].coc < paid && c.tkOf(see({ l: o.likely })).at[0].coc > paid);
// one of the two units is rented: its rent and the safe rent of the other one. The units somebody read win over the ones the listing's words give
const half = o.unitSafe - 100, one = c.tkOf(see({ l: half, n: 1 })).at[0].coc; assert.ok(one < paid && c.tkOf(see({ l: half })) === null && c.rentOf(see({ l: half, n: 1 })).use === half + o.unitSafe);
c.RL.units = { a: 2 }; assert.ok(c.rentOf(see({ u: 3 })).units === 3 && c.rentOf(see(null)).units === 2); c.RL.units = {};
const house = { Type: 'single_family', Beds: 3, Description: '' };
assert.strictEqual(R.of(lead(house), 0, 900).use, 900); assert.strictEqual(R.of(lead(Object.assign({}, house, { Description: 'Currently rented for $950 a month.' })), 0, 900).use, 950, 'the listing wins');
// the order: best return at asking first, then the offers closest to it
const rank = (e, p) => c.tkRank(see(e, { 'List Price': p })); assert.ok(rank({}, 80000) > rank({}, 90000) && rank({}, 90000) > rank({}, 100000) && rank({}, 100000) > rank({}, 165000) && c.tkRank(see(null)) === -1);

// a lease above the usual rent, in a home that pays only with it: counted in full and marked, with what it pays at the usual rent. Without the mark in the file the home is in no box
const sf = (e, p) => see(Object.assign({ u: 0, c: 'r' }, e), Object.assign({ 'List Price': p }, house)), normal = R.of(lead(Object.assign({ 'List Price': 130000 }, house))).likely, marked = c.tkOf(sf({ l: normal + 500, o: 1 }, 130000));
assert.ok(c.tkOf(sf({ l: normal + 500 }, 130000)) === null && marked.at[0].coc > 5 && marked.over.rent === normal + 500 && marked.over.usual === normal && marked.over.coc < marked.at[0].coc - 5 && c.rentOf(sf({ l: normal + 500, o: 1 }, 130000)).over === normal);
assert.ok(!c.tkOf(sf({ l: 1000, o: 1 }, 80000)).over && !x.over, 'a lease under the usual rent, and a home without one, carry no mark');

// the county's own tax, which the bot sends with the home, counts until this device has looked the home up itself
const mo = c.calcDefaults(lead({})).tax, at = e => c.tkOf(see(e)).at[0].coc; assert.ok(at({ t: mo + 60 }) < paid && at({ t: mo - 60 }) > paid && Math.abs(at({ t: mo }) - paid) < .01 && c.tkOf(see({ t: 900 })) === null);
c.COSTS.put(lead({}), { val: 60000, src: 'Lucas County, OH auditor' }); const own = at({}); assert.ok(own !== paid && at({ t: 900 }) === own, 'its own lookup wins'); c.COSTS.forget(lead({}));

// the row says the same as the bot's report, which comes from score.js
const h = score.final({ zpid: '1', address: '1 Main St', city: 'Toledo', state: 'OH', zip: '43609', county: 'Lucas', beds: 4, baths: 2, sqft: 1800, type: 'multi_family', price: 165000, units: 2, hoa: 0, lease: 0 }); x = c.tkOf(see({ s: h.each }, { 'List Price': 165000 }));
assert.ok(h.each > 0 && h.rent === 2 * h.each && h.offer5 === x.at[0].offer && h.offer10 === x.at[1].offer && Math.abs(h.coc5 - x.at[0].coc) < .06, 'same math');
for (const e of [{ l: 1100 }, { l: 99999 }, { l: half, n: 1 }, { l: 99999, n: 1 }]) { const f = score.final({ zpid: '1', address: '1 Main St', city: 'Toledo', state: 'OH', zip: '43609', county: 'Lucas', beds: 4, baths: 2, sqft: 1800, type: 'multi_family', price: 90000, units: 2, hoa: 0, lease: e.l, rented: e.n || 0 });
  assert.ok(Math.abs(f.coc5 - c.tkOf(see(Object.assign({ s: f.each }, e))).at[0].coc) < .06, 'same rent ' + JSON.stringify(e)); }
c.esc = String; c.money = n => '$' + Number(n).toLocaleString('en-US');
const line = c.tkLine(see({ r: 1 }, { 'List Price': 165000 })); assert.ok(line.includes('$5K fee: 5% at $') && line.includes('% under') && line.includes('Turnkey, listing read') && !/\u2014/.test(line));
const mark = c.tkLine(sf({ l: normal + 500, o: 1 }, 130000)); assert.ok(mark.includes('Rent ' + c.money(normal + 500) + ', above the usual ' + c.money(normal)) && mark.includes('A lender may count only the usual rent') && !/above the usual/.test(line) && !/\u2014/.test(mark));
assert.ok(c.tkLine(see({ c: 'r' })).includes('% at asking') && c.tkLine(see({ c: 'r' })).includes('Rented now, not read yet'));

// score.js with the county's record: the CRM's own tax, so the same return as on the page
const home = o => Object.assign({ zpid: 'a', address: '1 Main St', city: 'Toledo', state: 'OH', zip: '43609', county: 'Lucas', beds: 4, baths: 2, sqft: 1800, type: 'multi_family', price: 90000, units: 2, hoa: 0, lease: 0 }, o);
const plain = score.final(home()), rec = score.final(home({ record: { val: 60000, src: 'Lucas County, OH auditor' } })); c.COSTS.put(lead({}), { val: 60000, src: 'Lucas County, OH auditor' }); const mine = at({ s: rec.each }); c.COSTS.forget(lead({}));
assert.ok(!plain.taxed && rec.taxed === 1 && rec.tax !== plain.tax && Math.abs(rec.coc5 - mine) < .06);
assert.strictEqual(score.final(home()).tax, plain.tax, 'one home\'s record does not stay for the next');
// The tax that the listing gives counts where the county has no record of the home. A county record wins, a figure far off the usual tax is no reason to count on it, and where a sale sets a new
// value it never counts. The bot hands it to the calculator, and the page finds the same return with it
const told = score.final(home({ bill: 2700 })), note = b => ({ Math: JSON.stringify({ tax_src: 'bill', tax_mo: b / 12 }) }); assert.ok(told.taxed === 1 && told.bill === 2700 && told.tax === 225 && told.coc5 < plain.coc5);
c.TK = { a: { d: day(45), c: 't', u: 2, s: told.each } }; c.TKC = new WeakMap(); const paidBy = c.tkOf(lead(note(2700))).at[0].coc; assert.ok(Math.abs(paidBy - told.coc5) < .06 && Math.abs(c.tkOf(see({ t: told.tax, s: told.each })).at[0].coc - paidBy) < .06, 'the same with the note as with the file');
const both = score.final(home({ bill: 2700, record: { val: 60000, src: 'Lucas County, OH auditor' } })); assert.ok(both.bill === 0 && both.tax === rec.tax && both.taxed === 1, 'the county wins');
const year = 12 * plain.tax, kept = o => score.final(home(o)).bill; assert.ok(kept({ bill: year * .6 }) && !kept({ bill: year * .4 }) && !kept({ bill: year * 5 }) && kept({ bill: 2700, record: { none: 'no-match' } }) === 2700);
for (const [o, low, high] of [[{ city: 'Wilmington', state: 'DE', zip: '19801', county: 'New Castle' }, false, true], [{ city: 'Birmingham', state: 'AL', zip: '35208', county: 'Jefferson' }, false, true], [{ city: 'Saint Louis', state: 'MO', zip: '63116', county: 'Saint Louis City' }, true, true],
  [{ city: 'Detroit', state: 'MI', zip: '48205', county: 'Wayne' }, false, false], [{ city: 'Jacksonville', state: 'FL', zip: '32209', county: 'Duval' }, false, false], [{ city: 'Atlanta', state: 'GA', zip: '30310', county: 'Fulton' }, false, false]]) {
  const y = 12 * score.final(home(o)).tax; assert.deepStrictEqual([kept(Object.assign({ bill: y * .7 }, o)) > 0, kept(Object.assign({ bill: y * 1.3 }, o)) > 0], [low, high], o.state); }
// Florida sets a new value after the sale, so the higher of the record and the average counts
const fl = o => home(Object.assign({ city: 'Jacksonville', state: 'FL', zip: '32209', county: 'Duval', price: 150000 }, o)), flat = score.final(fl()).tax; assert.ok(score.final(fl({ record: { val: 20000 } })).tax === flat && score.final(fl({ record: { val: 400000 } })).tax > flat);
// Georgia: the tax follows the price, so the list gives the tax at the offer, and the page finds the same offer and keeps the home. No size here: both insure it for its two units
const ga = score.final(home({ city: 'Conyers', state: 'GA', zip: '30013', county: 'Rockdale', beds: 6, sqft: 0, price: 150000, record: { none: 'no-source', at: { county: 'Rockdale', city: '', unit: 'Conyers CCD', schools: ['Rockdale County School District'] } } }));
const gl = see({ t: ga.tax, s: ga.each }, { City: 'Conyers', State: 'GA', ZIP: '30013', County: 'Rockdale', Beds: 6, SqFt: '', 'List Price': 150000 }); assert.ok(ga.taxed === 1 && ga.offer5 < 150000 && ga.offer5 >= .85 * 150000 && Math.abs(c.tkOf(gl).at[0].offer - ga.offer5) <= 500, 'same offer in Georgia');
// Memphis: the state's rate for a duplex, once the place is known
const mem = score.final(home({ city: 'Memphis', state: 'TN', zip: '38107', county: 'Shelby', record: { none: 'no-source', at: { county: 'Shelby', city: 'Memphis', schools: [] } } })); assert.ok(mem.taxed === 1 && Math.abs(mem.tax - 90000 * .4 * .0527081 / 12) < 1, mem.tax);
// before the county was asked, a home stays when the lowest tax that is likely lets it pay; the record then decides, and where a bill is never that low there is no such room
const edge = (o, r) => { for (let p = 80000; p < 400000; p += 1000) if (!score.paper(home(Object.assign({ price: p, beds: 2 }, o, r)))) return p; };
const cle = { city: 'Cleveland', zip: '44109', county: 'Cuyahoga' }, usual = { record: { none: 'no-match' } }; assert.ok(edge(cle) > edge(cle, usual) + 5000, 'room for a low bill');
assert.strictEqual(edge(cle, { record: { val: 200000, bill: 9000, year: 2026 } }) < edge(cle, usual), true, 'a high bill takes it out'); assert.strictEqual(edge(fl()), edge(fl(), usual));
// Detroit's own records are often far under the average too, so its homes get the same room. Elsewhere in Michigan only the rate is known, and that is hardly ever lower
const town = (city, zip, county) => ({ city, state: 'MI', zip, county }), det = town('Detroit', '48224', 'Wayne'), flint = town('Flint', '48504', 'Genesee');
assert.ok(edge(det) > edge(det, usual) + 5000, 'room for a low bill in Detroit'); assert.strictEqual(edge(flint), edge(flint, usual));
assert.strictEqual(score.paper(home(Object.assign({ price: 100000 }, cle))).tax, score.final(home(Object.assign({ price: 100000 }, cle))).tax, 'the figures it shows stay on the usual tax');

// a building whose listing does not name its rents: the careful rent of one unit comes from buildings with known rents. It goes up with the price of a unit, it is lower in Nevada than in Ohio
// for the same unit, never above the usual rent of the ZIP, and houses and one side of a duplex keep the safe rent of their ZIP
const unit = o => score.final(home(o)).each; assert.ok(unit({ price: 90000 }) < unit({ price: 120000 }) && unit({ price: 120000 }) < unit({ price: 160000 }) && unit({ price: 5e6 }) === R.of(lead({ 'List Price': 5e6 }), 2).likely / 2);
assert.ok(unit({ price: 60000 }) > 400 && unit({ price: 240000, city: 'Las Vegas', state: 'NV', zip: '89106', county: 'Clark' }) < .85 * R.of(lead({ State: 'NV', ZIP: '89106', 'List Price': 240000 }), 2).unitSafe, 'a unit in Las Vegas rents for less than the ZIP says');
assert.ok(unit({ type: 'single_family', units: 0, beds: 3 }) === 0 && unit({ half: 1 }) === 0 && score.final(home({ type: 'single_family', units: 0, beds: 3 })).rent === R.of(lead(house)).safe);
// score.js counts a lease in full, and says so, only when the home does not pay without that; the page then finds the same return. over = the rent that would count otherwise
const let_ = (p, rent, o) => score.final(home(Object.assign({ type: 'single_family', units: 0, beds: 3, price: p, lease: rent }, o))), top = let_(130000, normal + 500), plainly = let_(80000, normal + 500);
assert.ok(top.over === normal && top.rent === normal + 500 && top.offer5 === 130000 && Math.abs(top.coc5 - marked.at[0].coc) < .06 && plainly.over === 0 && plainly.rent < normal + 500 && plainly.offer5 === 80000);
assert.ok(let_(250000, normal + 500).over === 0 && let_(130000, 0).over === 0 && let_(130000, normal - 100).over === 0, 'not when even that is not enough, without a lease, or with a low one');
const two = { type: 'multi_family', units: 2, beds: 4 }, side = let_(220000, 1500, Object.assign({ rented: 1 }, two)); assert.ok(side.over > 0 && side.rent === 1500 + side.each && Math.abs(c.tkOf(see({ l: 1500, n: 1, s: side.each, o: 1 }, { 'List Price': 220000 })).at[0].coc - side.coc5) < .06, 'one side with a high rent');
// the morning's pull keeps such a home when somebody has read its lease, and drops it when nobody has
const pull = o => score.paper(home(Object.assign({ type: 'single_family', units: 0, beds: 3, price: 150000 }, o))); assert.ok(pull({}) === null && pull({ known: [1100, 0, 0] }) === null && pull({ known: [1700, 0, 0] }).pays === true && pull({ known: [1700, 0, 0] }).rent === 1700);
// the page counts it for every unit, or for the ones whose rent is not said, and a lease on the whole building stays the lease
const known = R.of(lead({}), 2, 0, 0, 600), some = R.of(lead({}), 2, 700, 1, 600); assert.ok(known.use === 1200 && known.unitSafe === 600 && known.known && known.likely === 1280 && known.from === 'safe' && some.use === 1300 && some.likely === o.likely);
assert.ok(R.of(lead({}), 2, 1100, 0, 600).use === 1100 && !R.of(lead({}), 2, 0, 0, 0).known && R.of(lead({}), 2, 0, 0, 99999).use === o.likely && c.rentOf(see({ s: 600 })).use === 1200 && c.rentOf(see({ s: 600, l: 700, n: 1 })).use === 1300);
see(null);

// they come without a value or a mortgage, so they stay out of Royall's box
const big = { 'List Price': 250000, Beds: 8, SqFt: 3200, Description: '4 units.', 'Rent Est': 4000 };
assert.ok(c.fitsRoyall(lead(Object.assign({ Tier: 'R' }, big))) && !c.fitsRoyall(lead(big)) && c.fitsRoyall(lead(Object.assign({ 'Value Est': 260000 }, big))));

// the file: ids, numbers and codes only, because this repository is public
const j = JSON.parse(fs.readFileSync(__dirname + '/../turnkey-leads.json', 'utf8')), ids = Object.keys(j.leads);
assert.ok(/^\d{4}-\d\d-\d\d$/.test(j.updated) && Date.parse(j.at) && ids.length);
assert.ok(ids.every(i => /^\w+$/.test(i) && /^\d{4}-\d\d-\d\d$/.test(j.leads[i].d) && /^[tur]$/.test(j.leads[i].c) && Object.keys(j.leads[i]).every(k => 'dcuhlnorst'.includes(k)) && ['u', 'h', 'l', 'n', 'o', 'r', 's', 't'].every(k => j.leads[i][k] === undefined || Number.isInteger(j.leads[i][k]))));
assert.ok(ids.every(i => { const e = j.leads[i]; return e.n === undefined || e.l > 0 && e.n > 0 && e.n < e.u; }), 'rented units are fewer than all of them');
assert.ok(ids.every(i => { const e = j.leads[i]; return e.s === undefined || e.s > 0 && e.u > 1; }), 'only a building has a careful rent of one unit');
assert.ok(ids.every(i => { const e = j.leads[i]; return e.o === undefined || e.o === 1 && e.l > 0 && e.r === 1; }), 'only a lease that somebody read counts in full');
// leases.json: the leases somebody read, and how many units a home has, which the morning's pull goes by
const read = JSON.parse(fs.readFileSync(__dirname + '/../tools/turnkey/leases.json', 'utf8')); assert.ok(Object.keys(read).every(z => /^\d+$/.test(z) && read[z].length === 3 && read[z].every(Number.isInteger) && (read[z][0] > 0 || read[z][1] === 0 && read[z][2] > 1)));

// the page's wiring
for (const s of ["tk:''", "K:'Turnkey rental'", "if(f.tk&&!fitsTK(l,f.tk))return false;", "'coc','tk','newOnly']", "fetch('turnkey-leads.json?d='", "&&!S.f.tk&&S.f.tier!=='Y'", ".lt-K", "main .lt-K"]) assert.ok(html.includes(s), s);
assert.ok((html.match(/RYC=new WeakMap\(\)/g) || []).length === (html.match(/TKC=new WeakMap\(\)/g) || []).length - 1, 'what clears the Royall numbers clears these too');
console.log('turnkey: ok, ' + ids.length + ' homes');
