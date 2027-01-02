// The county's own tax record for the turnkey homes (tools/turnkey/taxes.js), with made-up answers. No internet needed.
// Run: node tests/turnkey-taxes.test.js
const assert = require('assert'), T = require('../tools/turnkey/taxes.js');
const home = (zpid, address, city, state, county, zip, o) => Object.assign({ zpid, address, city, state, county, zip, lat: 41.4, lng: -81.7, price: 90000, beds: 4, baths: 2, sqft: 1800, type: 'multi_family', units: 2 }, o);
const rows = l => ({ features: l.map(attributes => ({ attributes })) }), town = (co, city, part, schools) => ({ result: { geographies: { Counties: [{ NAME: co + ' County' }], 'Incorporated Places': city ? [{ BASENAME: city }] : [],
  'County Subdivisions': [{ NAME: part || city }], 'Unified School Districts': (schools || []).map(NAME => ({ NAME })) } } });
/* answers: [a piece of the address that is asked, what comes back (an Error = it fails)] */
async function run(homes, answers, minutes) {
  const asked = [], told = [];
  const out = await T.lookup(homes, async u => { const url = decodeURIComponent(u); asked.push(url); const a = (answers.find(x => url.includes(x[0])) || [])[1], j = typeof a === 'function' ? a(url) : a; if (!j) throw new Error('not expected: ' + url); if (j instanceof Error) throw j;
    return { ok: true, status: 200, json: async () => j }; }, Date.now() + (minutes === undefined ? 1 : minutes) * 6e4, s => told.push(s));
  return { out, asked, told };
}
(async () => {
  // Cleveland: the bill comes along, and nothing about the owner, the lender or what is owed
  const cle = { par_addr_all: '2254 THURMAN ST, CLEVELAND, OH', parcel_zip: '44113', cur_tax_year: 2026, certified_tax_total: 339600, net_tax_total: 7951.6, effective_rate: 72.1, total_net_delq_balance: 1200, parcel_id: 'p1', parcel_owner: 'JOHN DOE', lender: 'SOME BANK', last_transfer_date: '2020-01-01', last_sales_amount: 5 };
  let r = await run([home('1', '2254 Thurman St', 'Cleveland', 'OH', 'Cuyahoga', '44113'), home('2', '9 Other St', 'Cleveland', 'OH', 'Cuyahoga', '44113')], [['cuyahogacounty.gov', rows([cle])]]);
  assert.strictEqual(r.out['1'].bill, 7951.6); assert.ok(!/DOE|BANK|1200|2020|p1/.test(JSON.stringify(r.out))); assert.strictEqual(r.out['2'].none, 'no-match'); assert.strictEqual(r.told.length, 0);
  // the second look goes by the place Zillow gives, so the Census is not asked for it
  assert.strictEqual(r.asked.length, 3); assert.strictEqual(r.asked.filter(u => /9 %/.test(u) && u.includes('geometry=-81.703375,41.397500,-81.696625,41.402500')).length, 1); assert.strictEqual(r.out['1'].biz, undefined);
  // Michigan and Georgia have no record to read, only the place, and Memphis the same. A home in a state without either is not asked about at all.
  r = await run([home('3', '10 Oak St', 'Grand Rapids', 'MI', 'Kent', '49507'), home('4', '11 Oak St', 'Memphis', 'TN', 'Shelby', '38107'), home('5', '12 Oak St', 'Wichita', 'KS', 'Sedgwick', '67203')],
    [['geocoding.geo.census.gov', town('Kent', 'Grand Rapids', 'Grand Rapids city', ['Grand Rapids Public Schools'])]]);
  assert.deepStrictEqual(Object.keys(r.out).sort(), ['3', '4']); assert.deepStrictEqual(JSON.parse(JSON.stringify(r.out['3'].at)), { county: 'Kent', city: 'Grand Rapids', unit: 'Grand Rapids city', schools: ['Grand Rapids Public Schools'] }); assert.strictEqual(r.asked.length, 2); assert.ok(r.asked[0].includes('x=-81.7&y=41.4'));
  // Florida: what stands at the place, when the house number and the street agree. "4712/4714" is one duplex, and two parcels at one address are not guessed.
  const fl = (a, id, v) => ({ PHY_ADDR1: a, PARCELNO: id, JV: v, ASMNT_YR: 2026 }), duplex = home('6', '4712-4714 Post St', 'Jacksonville', 'FL', 'Duval', '32205', { lat: 30.31, lng: -81.72 });
  r = await run([duplex], [['Florida_Statewide_Cadastral', rows([fl('4712/4714  POST ST', 'a', 210000), fl('4720 POST ST', 'b', 99)])]]); assert.strictEqual(r.out['6'].val, 210000); assert.ok(r.asked[0].includes('geometry=-81.720400,30.309600,-81.719600,30.310400'));
  r = await run([duplex], [['Florida_Statewide_Cadastral', rows([fl('4712 POST ST', 'a', 210000), fl('4712 POST ST', 'b', 99000)])]]); assert.strictEqual(r.out['6'].none, 'no-match');
  // a map that answers with an error is asked once more, at the end of the line
  let n = 0; r = await run([duplex], [['Florida_Statewide_Cadastral', () => n++ ? rows([fl('4712 POST ST', 'a', 5e5)]) : { error: { message: 'Cannot perform query' } }]]); assert.ok(r.out['6'].val === 5e5 && n === 2 && !r.told.length);
  // a county that does not answer is left after five tries in a row, and the other counties go on
  const many = Array.from({ length: 40 }, (_, i) => home('c' + i, i + 1 + ' Main St', 'Cleveland', 'OH', 'Cuyahoga', '44113'));
  r = await run([...many, home('7', '10 Oak St', 'Grand Rapids', 'MI', 'Kent', '49507')], [['cuyahogacounty.gov', new Error('no route')], ['geocoding.geo.census.gov', town('Kent', 'Grand Rapids')]]);
  assert.deepStrictEqual(Object.keys(r.out), ['7']); assert.ok(r.asked.length < 12, r.asked.length); assert.ok(r.told.length === 1 && /Cuyahoga.*does not answer: no route/.test(r.told[0]));
  // Chattanooga has the values, but when its map is down the place still gives the rate, marked so that it is asked again
  const chat = Array.from({ length: 9 }, (_, i) => home('t' + i, i + 1 + ' Main St', 'Chattanooga', 'TN', 'Hamilton', '37404'));
  r = await run(chat, [['pwgis.chattanooga.gov', new Error('down')], ['geocoding.geo.census.gov', town('Hamilton', 'Chattanooga')]]); assert.ok(chat.every(h => r.out[h.zpid].none === 'no-answer' && r.out[h.zpid].at.city === 'Chattanooga') && r.told.length === 1);
  // the time is up: nothing new is asked
  r = await run(many, [], 0); assert.ok(!r.asked.length && !Object.keys(r.out).length);
  console.log('turnkey taxes: ok');
})().catch(e => { console.error(e); process.exit(1); });
