/* Which rentals pay 8% or more cash on cash at the asking price, for the "Cash on cash" boxes in the lead list.
   The lead list does not carry the listing text, the repairs or the HOA, so this reads the bot's full report and writes rental-leads.json:
     units  = how many units each multi-family lead has (read from its listing text), so the rent counts every unit
     leads  = the leads worth testing in the page (6% or more here), each with its HOA (h), a lease the listing
              states when that is lower than the area rent (l), and the cash on cash worked out here (c, in percent), the highest offer that makes 8% (o), and the monthly tax when the bot read a real bill (t)
     near   = the Texas email homes closest to 8%: the highest offer that makes it, when that is 60% of asking or more (the page's "Closest for DSCR" box)
     at     = when the lists last changed; the page syncs by itself when that is after its last sync
   The page works the figure out again with the taxes it has looked up at the county, so the box always matches the calculator.
   The math is the page's own: its functions are cut out of index.html and run here.
   Run: node tools/rentals/build.js ../foreclosure-listing-bot/output/latest.csv */
var fs = require('fs'), vm = require('vm'), path = require('path'), Q = path.join(__dirname, '..', '..') + path.sep;
var KEEP = 6, OFFER = .8, NEAR = .6; /* also kept: homes that make 8% at an offer of 80% of asking or more (the page shows those within 15%) */
/* KEEP is in percent, under the lowest box (8), because a county tax looked up in the page can move a home either way */

function page() {
  var html = fs.readFileSync(Q + 'index.html', 'utf8');
  function cut(a, b) { var i = html.indexOf(a), j = html.indexOf(b, i); if (i < 0 || j < i) throw new Error('index.html changed: cannot find ' + a); return html.slice(i, j); }
  var code = 'var window=globalThis;var S={meta:{dscrRate:7.78},f:{}},localStorage={getItem:function(){return null},setItem:function(){}};function priceOff(l){var p=+l["List Price"]||0,v=+l["Value Est"]||0;return p>0&&v>0&&p<0.4*v}\n' +
    ['rent-rates.js', 'rents.js', 'cost-rates.js', 'tax-places.js', 'costs.js'].map(function (f) { return fs.readFileSync(Q + f, 'utf8'); }).join('\n') + '\n' +
    cut('function isFresh', '/* ---------- ') + cut('function ptGroup', 'S.f=(function') + cut('function isShortSale', 'try{S.showSS') + cut('var RY={', 'var RANKS=') +
    cut('var CPMT=', '/* one DSCR') + cut('function dscrRate', 'var DSR=') + cut('var RL=', 'function robFocus') + cut('function rentOf', 'function rentNow') + cut('var CBAL=', 'function cFlip');
  var c = { console: console, require: require, module: undefined, setTimeout: setTimeout, clearTimeout: clearTimeout, fetch: function () { return Promise.reject(); } };
  vm.createContext(c); vm.runInContext(code, c); return c;
}

function parse(t) {
  var rows = [], r = [], f = '', q = false;
  for (var i = 0; i < t.length; i++) { var ch = t[i];
    if (q) { if (ch == '"') { if (t[i + 1] == '"') { f += '"'; i++; } else q = false; } else f += ch; }
    else if (ch == '"') q = true; else if (ch == ',') { r.push(f); f = ''; } else if (ch == '\n') { r.push(f); rows.push(r); r = []; f = ''; } else if (ch != '\r') f += ch; }
  if (f || r.length) { r.push(f); rows.push(r); }
  var h = rows.shift(); return rows.map(function (x) { var o = {}; h.forEach(function (k, i) { o[k] = x[i]; }); return o; });
}

/* A row of the bot's report as the page's lead. */
function lead(x) {
  return { 'Lead ID': x.property_id, Tier: x.tier, 'List Price': x.list_price, Address: x.address, City: x.city, State: x.state, ZIP: x.zip, County: x.county, Beds: x.beds, Baths: x.baths, SqFt: x.sqft, Type: x.type,
    'Listing Status': 'Active', 'Value Est': x.value_est, 'Rent Est': x.rent_est, 'Rent Source': x.rent_source, 'Repair Est': x.repair_est, 'Est Loan Balance': x.est_loan_balance, 'Est Existing Payment': x.est_existing_payment,
    Math: x.math_note, Description: x.text, HOA: x.hoa_fee, Reason: x.reason };
}

/* rows = the bot's report (its column names), turnkey = the homes of turnkey-leads.json, with the units, leases and rents somebody read. Returns what goes in rental-leads.json. */
function build(rows, day, turnkey) {
  var c = page(), units = {}, leads = {}, near = {}; c.TK = turnkey || {};
  rows.forEach(function (x) {
    if ((x.listing_status || 'Active') !== 'Active') return;
    var L = lead(x);
    var ro = c.rentOf(L); if (ro && ro.units) units[x.property_id] = ro.units;
    var v = c.calcDefaults(L); if (!(v.asking > 0) || !(v.rent > 0) || c.priceOff(L)) return;
    /* Leo, Dec 25 2026: repairs count as $0 here, and only homes in livable, good or turnkey condition belong in the list.
       The bot reads the condition from the listing's words: "heavy" and "moderate" mean real work, so those are left out. */
    if (/^(heavy|moderate)/i.test(x.condition || '')) return;
    v.repairs = 0;
    var coc = c.cCashAt(v, v.asking).coc * 100, lo = 0, hi = v.asking;
    for (var k = 0; k < 40 && coc < 8; k++) { var mid = (lo + hi) / 2; if (c.cCashAt(v, mid).coc >= .08) lo = mid; else hi = mid; }
    var offer = coc >= 8 ? v.asking : Math.floor(lo / 500) * 500; /* the highest offer that still makes 8% */
    if (x.tier === 'T' && offer >= NEAR * v.asking) near[x.property_id] = offer;
    if (!(coc >= KEEP) && !(offer >= OFFER * v.asking)) return;
    var e = { h: Math.round(v.hoa), c: Math.round(coc * 10) / 10, o: offer }, note = {};
    try { note = JSON.parse(x.math_note || '{}'); } catch (err) {}
    if (note.tax_src === 'bill' && note.tax_mo > 0) e.t = Math.round(v.tax); /* a real bill the lead list rows do not carry */
    if (ro && ro.from === 'lease') e.l = ro.use;
    leads[x.property_id] = e;
  });
  return { updated: day || new Date().toISOString().slice(0, 10), units: units, leads: leads, near: near };
}

module.exports = { page: page, lead: lead, build: build, parse: parse };
if (require.main === module) {
  var src = process.argv[2]; if (!src) { console.error('usage: node tools/rentals/build.js path/to/latest.csv'); process.exit(1); }
  var out = build(parse(fs.readFileSync(src, 'utf8')), '', JSON.parse(fs.readFileSync(Q + 'turnkey-leads.json', 'utf8')).leads), was = null, same = function (a, b) { return JSON.stringify([a.units, a.leads, a.near]) === JSON.stringify([b.units, b.leads, b.near]); };
  try { was = JSON.parse(fs.readFileSync(Q + 'rental-leads.json', 'utf8')); } catch (e) {}
  if (was && same(was, out)) console.log('rental-leads.json: nothing changed, file kept');
  else { out.at = new Date().toISOString(); fs.writeFileSync(Q + 'rental-leads.json', JSON.stringify(out) + '\n'); } /* `at` makes the page pull the feed in by itself */
  var a = Object.keys(out.leads).map(function (k) { return out.leads[k].c; });
  console.log('rental-leads.json: ' + Object.keys(out.units).length + ' multi-family leads with their units, ' + a.length + ' leads kept (' +
    a.filter(function (x) { return x >= 10; }).length + ' at 10%+, ' + a.filter(function (x) { return x >= 8 && x < 10; }).length + ' at 8 to 10%)');
}
