// The Cash on cash boxes: multi-family rent counts every unit, and rental-leads.json feeds the lead list.
// Run: node tests/rentals.test.js
const fs = require('fs'), assert = require('assert'), R = require('../rents.js'), T = require('../tools/rentals/build.js');
const html = fs.readFileSync(__dirname + '/../index.html', 'utf8');
const zip = Object.keys(R.rates.zip).map(z3 => { const s = R.rates.zip[z3].split(' ').filter(Boolean)[0]; return s ? z3 + s.slice(0, 2) : ''; }).filter(Boolean)[0];
const home = o => Object.assign({ ZIP: zip, State: 'OH', Beds: 4, Type: 'multi_family', 'List Price': 120000 }, o);

// units from the listing's own words, 2 when it does not say
assert.strictEqual(R.units('Great fourplex near downtown'), 4);
assert.strictEqual(R.units('Solid tri-plex, all rented'), 3);
assert.strictEqual(R.units('This 6 unit building has a new roof'), 6);
assert.strictEqual(R.units('Up and down duplex'), 2);
assert.strictEqual(R.units(''), 2);

// a duplex is two units of half the beds at half the price each
const one = R.of({ ZIP: zip, State: 'OH', Beds: 2, Type: 'single_family', 'List Price': 60000 }), two = R.of(home({}));
assert.ok(two.multi && two.units === 2 && !two.tested && two.from === 'safe');
assert.strictEqual(two.safe, one.safe * 2); assert.strictEqual(two.use, two.safe); assert.strictEqual(two.likely, one.likely * 2);
// the number of units the bot read wins over the text; a wild number falls back to 2
assert.strictEqual(R.of(home({ Description: 'duplex' }), 4).units, 4);
assert.strictEqual(R.of(home({ Beds: 8, Description: 'Four unit building' })).units, 4);
assert.strictEqual(R.of(home({}), 40).units, 2);
// a big building counts every unit, when its price can be one of a big building
assert.strictEqual(R.of(home({ Beds: '', 'List Price': 1275000 }), 40).units, 40);
// single-family homes are untouched
assert.strictEqual(R.of({ ZIP: zip, State: 'OH', Beds: 3, Type: 'single_family', 'List Price': 90000 }, 4).units, undefined);

// the builder runs the page's own calculator
const row = o => Object.assign({ property_id: '1', listing_status: 'Active', tier: 'A', list_price: '70000', value_est: '90000', address: '1 Main St', city: 'Toledo', state: 'OH', zip: zip, county: 'Lucas', beds: '8', baths: '4', sqft: '3000',
  type: 'multi_family', rent_est: '900', rent_source: 'Safe rent (Census and Zillow ZIP figures)', repair_est: '5000', hoa_fee: '', math_note: '{}', text: 'Fourplex, all four units rented.', reason: '' }, o);
const out = T.build([row({}), row({ property_id: '2', listing_status: 'Expired' }), row({ property_id: '3', type: 'single_family', beds: '3', list_price: '900000', value_est: '900000', text: '' })], '2026-12-24');
assert.strictEqual(out.units['1'], 4); assert.ok(!out.units['2'] && !out.units['3']);
assert.ok(out.leads['1'] && out.leads['1'].c >= 8 && out.leads['1'].o === 70000 && out.leads['1'].h === 0, 'a cheap fourplex pays');
assert.ok(!T.build([row({ condition: 'heavy (listing mentions major repairs)' })], '2026-12-24').leads['1'], 'a home that needs real work is left out');
assert.ok(!out.leads['2'] && !out.leads['3']);
// what somebody read about a turnkey home counts here too: its units, its lease, or the careful rent of its units
const by = tk => T.build([row({})], '2026-12-24', { 1: Object.assign({ d: '2026-11-01', c: 't', u: 4 }, tk) }).leads['1'];
assert.ok(by({ l: 1700 }).c < by({}).c && by({ l: 1700 }).l === 1700 && by({ s: 300 }).c < by({}).c && by({ s: 100 }) === undefined && by({ u: 2 }).c < by({}).c);

// the file the page reads, and the page's wiring
const j = JSON.parse(fs.readFileSync(__dirname + '/../rental-leads.json', 'utf8'));
assert.ok(/^\d{4}-\d\d-\d\d$/.test(j.updated) && Object.keys(j.units).length && Object.keys(j.leads).every(k => j.leads[k].o > 0));
assert.ok(/coc:''/.test(html) && html.includes("chk('fcoc',f.coc,") && html.includes("$('#fcoc').onchange") && html.includes("$('#fcoc8').onchange") && html.includes("if(f.coc&&!(f.coc==='o'?fitsCoc(l,8)||fitsOffer(l):fitsCoc(l,+f.coc)))return false") && html.includes("RENTS.of(L,t.u||RL.units[L['Lead ID']],"));
console.log('rentals: ok');
// deleted leads are dropped from the page, and nothing under $75,000 shows in the boxes
const gone = JSON.parse(fs.readFileSync(__dirname + '/../removed-leads.json', 'utf8')).ids;
assert.ok(Array.isArray(gone) && gone.every(Number.isInteger));
assert.ok(html.includes("filter(function(l){return !isGone(l)});applyLeads()") && html.includes('var COC_MIN_PRICE=75000;'));
assert.ok(html.includes("chk('fcoco',f.coc==='o',") && html.includes('function fitsOffer(l)') && html.includes('v.repairs=0;') && html.includes("C:'Rental (cash on cash)'"));
