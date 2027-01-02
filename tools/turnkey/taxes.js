/* The county's own tax record of the homes for sale, looked up the way the CRM does it when a lead is opened (costs.js): the free map service of the
   county auditor or assessor, and for Michigan and Georgia the Census address finder, which says whose tax rate a home pays. The averages score.js
   starts from can be off by half, so without this a home with a high bill stays in the list while the CRM hides it, and one with a low bill is missed.
   Run by the bot's turnkey.py: node tools/turnkey/taxes.js in.json out.json [minutes]
     in   homes the way score.js takes them, with lat and lng, the ones that matter most first
     out  {zpid: record}. {"none": "no-match"} = the county has no record under this address. "no-answer" = only the place is known, so the rate is right and
         the value is not. A home that is not in it got no answer, or the time was up. Ask again about both */
var fs = require('fs'), path = require('path'), CRM = path.join(__dirname, '..', '..'), score = require('./score.js');
var AT_ONCE = 3, TRIES = 5; /* searches at one county, and how many in a row may fail before that county is left for tomorrow */

/* Which town, township and school district a home is in. The CRM has only an address to go by; Zillow says where the home is, and that is quicker. */
var CENSUS = 'https://geocoding.geo.census.gov/geocoder/geographies/coordinates?benchmark=Public_AR_Current&vintage=Current_Current&format=json&layers='
  + encodeURIComponent('Incorporated Places,County Subdivisions,Counties,Unified School Districts,Secondary School Districts,Elementary School Districts');
function place(ask, h) {
  return ask(CENSUS + '&x=' + h.lng + '&y=' + h.lat).then(function (j) {
    var g = j.result.geographies, first = function (k) { return (g[k] || [])[0]; }, town = first('Incorporated Places'), part = first('County Subdivisions');
    return { lat: h.lat, lon: h.lng, countyName: first('Counties').NAME, place: town ? { kind: 'city', basename: town.BASENAME } : null, cousub: part ? { name: part.NAME } : null,
      schools: ['Unified School Districts', 'Secondary School Districts', 'Elementary School Districts'].map(function (k) { return (first(k) || {}).NAME; }).filter(Boolean) }; });
}

/* Florida: the CRM finds the parcel on a second state map, by its address. Here the tax roll's own map is asked what stands at that place, and the house number and the street have to agree. */
var ROLL = 'https://services9.arcgis.com/Gh9awoU677aKree0/arcgis/rest/services/Florida_Statewide_Cadastral/FeatureServer/0/query?f=json&returnGeometry=false&outFields=PHY_ADDR1,JV,ASMNT_YR,PARCELNO'
  + '&geometryType=esriGeometryEnvelope&inSR=4326&spatialRel=esriSpatialRelIntersects&geometry=', NEAR = 0.0004;
function florida(C, ask, h) {
  function read(address) { return C.parseAddr(String(address || '').replace(/^(\d+)\s*\/\s*(\d+)\b/, '$1-$2')); }
  return ask(ROLL + [h.lng - NEAR, h.lat - NEAR, h.lng + NEAR, h.lat + NEAR].map(function (x) { return x.toFixed(6); }).join(',')).then(function (j) {
    var hit = {}, src = 'Florida Department of Revenue tax roll'; j.features.forEach(function (f) { var a = f.attributes; if (a.JV > 0 && C.sameAddr(read(h.address), read(a.PHY_ADDR1))) hit[a.PARCELNO] = { val: a.JV, year: a.ASMNT_YR, src: src }; });
    var all = Object.keys(hit); return all.length === 1 ? hit[all[0]] : { none: 'no-match', src: src }; });
}

/* Only what the tax is worked out from is kept, nothing about the owner, a loan or what is owed */
var DROP = /^(id|deed|page|lat|lon|back.*|sale.*|sold.*|billPage|billSrc)$/;
function plain(rec) { var o = {}; Object.keys(rec).forEach(function (k) { if (!DROP.test(k) && rec[k] !== null && rec[k] !== undefined) o[k] = rec[k]; }); return o; }

/* get = fetch, end = when to stop starting new searches */
function lookup(homes, get, end, tell) {
  var c = require('../rentals/build.js').page(), C = c.COSTS, out = {}, seats = {};
  var home = {}; homes.forEach(function (h) { home[h.zpid] = h; });
  function ask(url) { return get(url).then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); }).then(function (j) { if (j.error) throw new Error(j.error.message || 'refused'); return j; }); }
  c.fetch = get; C.api.geo = function (L) { return place(ask, home[L['Lead ID']]); }; C.api.spot = function (L) { var h = home[L['Lead ID']]; return Promise.resolve({ lat: h.lat, lon: h.lng }); };
  C.api.file = function (f) { return Promise.resolve().then(function () { f = path.join(CRM, f); return fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : { d: {} }; }); };
  homes.forEach(function (h) {
    var L = score.lead(h, h.units), src = C.source(L), k = h.state === 'FL' ? 'Florida' : src ? src.name : C.placed(L) ? h.state : ''; if (!k || !h.lat) return;
    function county() { return h.state === 'FL' ? florida(C, ask, h) : C.lookup(L); }
    /* The county does not answer: the home's place still says whose rate it pays */
    function rate() { return C.api.geo(L).then(function (g) { return { none: 'no-answer', src: src.name, at: C.spotOf(g) }; }); }
    (seats[k] = seats[k] || { todo: [], bad: 0 }).todo.push({ h: h, county: county, ways: [county, county].concat(src && C.placed(L) ? rate : []) });
  });
  /* A search that failed goes to the end of the line and gets one more try */
  function work(k) {
    var s = seats[k], x = Date.now() < end && s.todo.shift(); if (!x) return null;
    var way = x.ways.filter(function (w) { return s.bad < TRIES || w !== x.county; })[0]; if (!way) return work(k);
    x.ways = x.ways.slice(x.ways.indexOf(way) + 1);
    return way().then(function (r) { if (way === x.county) s.bad = 0; out[x.h.zpid] = plain(r); }, function (e) {
      if (way === x.county && ++s.bad === TRIES) tell(k + ' does not answer: ' + (e && e.message)); if (x.ways.length) s.todo.push(x); }).then(function () { return work(k); });
  }
  return Promise.all([].concat.apply([], Object.keys(seats).map(function (k) { return Array(AT_ONCE).fill(k).map(work); }))).then(function () { return out; });
}

module.exports = { lookup: lookup, plain: plain };
if (require.main === module) lookup(JSON.parse(fs.readFileSync(process.argv[2], 'utf8')), fetch, Date.now() + (+process.argv[4] || 10) * 6e4, console.error).then(function (out) {
  fs.writeFileSync(process.argv[3], JSON.stringify(out)); process.exit(0); });
