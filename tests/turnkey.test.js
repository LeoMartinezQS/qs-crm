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
const house = { Type: 'single_family', Beds: 3, Description: '' };
assert.strictEqual(R.of(lead(house), 0, 900).use, 900); assert.strictEqual(R.of(lead(Object.assign({}, house, { Description: 'Currently rented for $950 a month.' })), 0, 900).use, 950, 'the listing wins');
// the order: best return at asking first, then the offers closest to it
const rank = (e, p) => c.tkRank(see(e, { 'List Price': p })); assert.ok(rank({}, 80000) > rank({}, 90000) && rank({}, 90000) > rank({}, 100000) && rank({}, 100000) > rank({}, 165000) && c.tkRank(see(null)) === -1);

// the row says the same as the bot's report, which comes from score.js
const h = score.final({ zpid: '1', address: '1 Main St', city: 'Toledo', state: 'OH', zip: '43609', county: 'Lucas', beds: 4, baths: 2, sqft: 1800, type: 'multi_family', price: 165000, units: 2, hoa: 0, lease: 0 }); x = c.tkOf(see({}, { 'List Price': 165000 }));
assert.ok(h.offer5 === x.at[0].offer && h.offer10 === x.at[1].offer && Math.abs(h.coc5 - x.at[0].coc) < .06, 'same math');
c.esc = String; c.money = n => '$' + Number(n).toLocaleString('en-US');
const line = c.tkLine(see({ r: 1 }, { 'List Price': 165000 })); assert.ok(line.includes('$5K fee: 5% at $') && line.includes('% under') && line.includes('Turnkey, listing read') && !/\u2014/.test(line));
assert.ok(c.tkLine(see({ c: 'r' })).includes('% at asking') && c.tkLine(see({ c: 'r' })).includes('Rented now, not read yet'));

// they come without a value or a mortgage, so they stay out of Royall's box
const big = { 'List Price': 250000, Beds: 8, SqFt: 3200, Description: '4 units.', 'Rent Est': 4000 };
assert.ok(c.fitsRoyall(lead(Object.assign({ Tier: 'R' }, big))) && !c.fitsRoyall(lead(big)) && c.fitsRoyall(lead(Object.assign({ 'Value Est': 260000 }, big))));

// the file: ids, numbers and codes only, because this repository is public
const j = JSON.parse(fs.readFileSync(__dirname + '/../turnkey-leads.json', 'utf8')), ids = Object.keys(j.leads);
assert.ok(/^\d{4}-\d\d-\d\d$/.test(j.updated) && Date.parse(j.at) && ids.length);
assert.ok(ids.every(i => /^\w+$/.test(i) && /^\d{4}-\d\d-\d\d$/.test(j.leads[i].d) && /^[tur]$/.test(j.leads[i].c) && Object.keys(j.leads[i]).every(k => 'dcuhlr'.includes(k)) && ['u', 'h', 'l', 'r'].every(k => j.leads[i][k] === undefined || Number.isInteger(j.leads[i][k]))));

// the page's wiring
for (const s of ["tk:''", "K:'Turnkey rental'", "if(f.tk&&!fitsTK(l,f.tk))return false;", "'coc','tk','newOnly']", "fetch('turnkey-leads.json?d='", "&&!S.f.tk&&S.f.tier!=='Y'", ".lt-K", "main .lt-K"]) assert.ok(html.includes(s), s);
assert.ok((html.match(/RYC=new WeakMap\(\)/g) || []).length === (html.match(/TKC=new WeakMap\(\)/g) || []).length - 1, 'what clears the Royall numbers clears these too');
console.log('turnkey: ok, ' + ids.length + ' homes');
