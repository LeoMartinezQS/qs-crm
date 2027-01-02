/* Which homes for sale pay 5% cash on cash, for the "Turnkey rentals" boxes. The math is the page's own (cut out of index.html by
   tools/rentals/build.js): DSCR cash tab, careful rent, 20% down, $0 repairs, at the asking price or at an offer up to 15% under it,
   with an assignment fee of $5,000 and of $10,000.
   Run by tools/turnkey/collect.py: node tools/turnkey/score.js paper|final in.json out.json
     paper  every home from Zillow, nothing read yet. A multi-family counts as two units, one side of a duplex (half) as a townhouse.
              Comes back: only the homes that can reach 5%
              pays     it does with the careful rent
              need     it does with this many units (never more than it has beds, and up to MOST when the listing does not show its beds)
              byLease  it does if the listing states a lease at or above needRent (the CRM uses the lower of the lease and the likely rent)
              leaseUnits  it does with this many units when each of them is let at the likely rent
              known = [lease, how many units pay it (0 = all), units] as somebody read them in the listing (leases.json): what its tenants pay today counts in full,
              and a house with two units or more, which Zillow calls a single family or a townhouse, is the duplex it is
     final  the homes that are left, with units, hoa, lease, rented (how many of the units pay that lease, when not all), record (taxes.js) and bill (the tax a year
              that the listing gives) when they are known. Comes back with rent, and each = the careful rent of one unit in a building, which the CRM uses too.
              over = the usual rent of its ZIP, when the home pays only with its whole lease, which is above that (Leo, Jan 1 2027: "Add them, marked"), else 0 */
var path = require('path'), fs = require('fs'), GOAL = .05, CUT = .15, FEES = [5000, 10000], MOST = 60;
var c = require(path.join(__dirname, '..', 'rentals', 'build.js')).page();
var FIT = require('./unit-rents.json');

function multi(h) { return !h.half && (h.type === 'multi_family' || h.type === 'apartment'); }
function lead(h, units) {
  return { 'Lead ID': h.zpid, Tier: 'K', Address: h.address, City: h.city, State: h.state, ZIP: h.zip, County: h.county || '', Beds: h.beds || '', Baths: h.baths || '', SqFt: h.sqft || '', Type: multi(h) ? 'multi_family' : h.half ? 'townhomes' : h.type,
    'Listing Status': 'Active', 'List Price': h.price, 'Rent Source': 'Safe rent', Description: units ? units + ' units.' : '', Math: h.bill ? JSON.stringify({ tax_src: 'bill', tax_mo: h.bill / 12 }) : '' };
}
/* The careful rent of one unit in a building whose listing does not name its rents. The safe rent of a ZIP (rents.js) was tested on houses. Against 754 buildings in
   these ten states with known rents it was too high for 1 in 4 in Ohio, for half of them in Florida, Georgia and Tennessee, and for 4 in 5 in Nevada. What a unit
   costs says more about its rent than its ZIP does, so this goes by the price of one unit, by the ZIP, the beds and the state (unit-rents.json). */
function each(h, ro) {
  var n = ro.units, usual = ro.likely / n, k = FIT.states[h.state];
  return k ? Math.min(usual, Math.floor(FIT.base * k * Math.pow(usual, FIT.area) * Math.pow(Math.max(h.price / n, FIT.floor) / 1e5, FIT.price) * Math.pow(ro.unitBeds / 2, FIT.beds) / 5) * 5) : 0;
}
/* The calculator's numbers for a home. A lease counts up to the likely rent, as most DSCR lenders do, and in full only when h.over is set.
   h.record = what the county says about it (taxes.js), so the tax is the one the CRM shows. Florida sets a new value the January after a sale, so there a
   county value far under the price is no reason to count on a low tax. */
function numbers(h, units) {
  c.TK = {}; c.TK[h.zpid] = { l: +h.lease || 0, n: +h.rented || 0, u: units, o: +(h.over > 0) };
  var L = lead(h, units), ro = c.rentOf(L), one = multi(h) && ro && ro.units ? each(h, ro) : 0, v, usual;
  c.TK[h.zpid].s = one; c.COSTS.forget(L); v = c.calcDefaults(L); usual = v.tax;
  if (h.record) { c.COSTS.put(L, h.record); v = c.calcDefaults(L); if (h.state === 'FL') v.tax = Math.max(v.tax, usual); }
  v.repairs = 0; v.hoa = +h.hoa || 0; v.likely = ro ? ro.likely : v.rent; v.each = one;
  return v;
}
function coc(v, offer, fee, rent) { return c.cCashAt(Object.assign({}, v, { fee: fee, rent: rent || v.rent }), offer).coc; }
/* The highest offer that makes 5%, to the $500 below; 0 when it would have to be under 60% of asking. */
function offer(v, fee) {
  var hi = v.asking, lo = .6 * hi;
  if (coc(v, hi, fee) >= GOAL) return hi;
  if (coc(v, lo, fee) < GOAL) return 0;
  for (var k = 0; k < 24; k++) { var m = (lo + hi) / 2; if (coc(v, m, fee) >= GOAL) lo = m; else hi = m; }
  return Math.floor(lo / 500) * 500;
}
/* In Georgia the tax follows the price, so the tax that goes to the page is the one at the offer that makes 5%, and the page finds the same offer. */
function money(h, v) {
  var o = offer(v, FEES[0]);
  return Object.assign(h, { rent: Math.round(v.rent), each: v.each, likely: Math.round(v.likely), tax: Math.round(c.atBuy(v, o || v.asking).tax), ins: Math.round(v.ins),
    coc5: Math.round(coc(v, v.asking, FEES[0]) * 1000) / 10, coc10: Math.round(coc(v, v.asking, FEES[1]) * 1000) / 10, offer5: o, offer10: offer(v, FEES[1]) });
}

/* Before anyone has asked the county, a home passes on paper with the lowest tax that is likely. Where the county's record of a home can be looked up, that is a
   fifth of the average that calcDefaults starts from: 85 of 1,041 homes had a bill under half of it, most of them in Detroit, and 6 under a fifth (Jan 2 2027).
   In Georgia, where only the rate is looked up, it is 70%. In the rest of Michigan the rate of the place is hardly ever lower than the average. */
function lowest(v, h, L) {
  var k = h.record || h.state === 'FL' ? 1 : c.COSTS.source(L) ? .2 : c.COSTS.placed(L) && h.state !== 'MI' ? .7 : 1;
  return k === 1 ? v : Object.assign({}, v, { tax: v.tax * k, tb: v.tb && { per: v.tb.per * k, cap: v.tb.cap, add: v.tb.add * k } });
}
function paper(h) {
  if (!h.zip || /undisclosed|^(0+|tbd|lot)\b|\blot \d+$/i.test(h.address)) return null; /* no address, or a piece of land */
  var read = h.known || [0, 0, 0];
  if (read[2] > 1 && !multi(h)) { h.type = 'multi_family'; h.half = 0; } /* Zillow calls some duplexes a house, until somebody has read how many units there are */
  var n = multi(h) ? Math.max(2, read[2]) : 0, all = numbers(h, n), v = lowest(all, h, lead(h, n)), low;
  if (!(v.asking > 0) || !(v.rent > 0)) return null;
  low = (1 - CUT) * v.asking;
  if (read[0]) { /* without this a home that pays with nothing but its real lease would be gone again the next morning */
    var real = numbers(Object.assign({}, h, { lease: read[0], rented: read[1], over: 1 }), n);
    if (coc(lowest(real, h, lead(h, n)), low, FEES[0]) >= GOAL) { h.pays = true; h.need = h.leaseUnits = 0; h.byLease = false; return money(h, real); }
  }
  h.pays = coc(v, low, FEES[0]) >= GOAL; h.need = 0;
  h.byLease = !h.pays && coc(v, low, FEES[0], v.likely) >= GOAL; h.leaseUnits = 0;
  if (multi(h) && !h.pays) for (var u = 3; u <= Math.min(MOST, h.beds || MOST) && !h.need; u++) {
    var w = lowest(numbers(h, u), h, lead(h, u));
    if (coc(w, low, FEES[0]) >= GOAL) h.need = u;
    else if (!h.byLease && !h.leaseUnits && coc(w, low, FEES[0], w.likely) >= GOAL) h.leaseUnits = u;
  }
  if (!h.pays && !h.byLease && !h.need && !h.leaseUnits) return null;
  if (h.byLease) { var a = v.rent, b = v.likely; for (var k = 0; k < 16; k++) { var m = (a + b) / 2; if (coc(v, low, FEES[0], m) >= GOAL) b = m; else a = m; } h.needRent = Math.ceil(b); }
  return money(h, all);
}
/* The tax that the listing gives counts where the county has no open record of the home, when it is at least this share of the usual tax and not over 4 times of it.
   A low one often does not hold: in Alabama an owner who lives there pays less, in Delaware and Tennessee the city sends a bill of its own that listings leave out, and
   Nevada holds bills down for a while. In the other states a sale sets a new value, so there it never counts. */
var LEAST = { OH: .5, KS: .5, MO: .5, AL: .8, DE: 1, TN: 1, NV: 1 };
/* taxed = 1 when the tax is the home's own: the county's record, the official rate where it stands, or the listing's figure. bill stays only when that one is counted. */
function final(h) {
  var n = multi(h) ? h.units || 2 : 0, said = +h.bill || 0, v, t; h.bill = h.over = 0;
  v = numbers(h, n); t = c.COSTS.of(lead(h, n)).tax;
  if (said && t.kind !== 'record' && said >= LEAST[h.state] * t.yr && said <= 4 * t.yr) { h.bill = said; v = numbers(h, n); }
  h.taxed = +(t.kind === 'record' || !!t.local || h.bill > 0);
  if (+h.lease && offer(v, FEES[0]) < (1 - CUT) * v.asking) { /* what its tenants pay today, when nothing less is enough */
    h.over = Math.round(v.rent); t = numbers(h, n);
    if (t.rent > v.rent && offer(t, FEES[0]) >= (1 - CUT) * t.asking) v = t; else h.over = 0;
  }
  return money(h, v);
}

module.exports = { paper: paper, final: final, numbers: numbers, coc: coc, offer: offer, lead: lead };
if (require.main === module) {
  var mode = process.argv[2] === 'final' ? final : paper, homes = JSON.parse(fs.readFileSync(process.argv[3], 'utf8'));
  fs.writeFileSync(process.argv[4], JSON.stringify(homes.map(mode).filter(Boolean)));
}
