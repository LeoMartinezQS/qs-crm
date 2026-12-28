/* Neighborhood intel for each lead (Leo, Dec 16 2026).
   Free sources only. Every figure shows its source and data date.
   - Census geocoder (JSONP): coordinates, census tract, city or town.
   - data/hood/*  (built monthly by .github/workflows/hood-data.yml):
       Census population estimates, Census ACS 5-year tract stats,
       Zillow home value and rent indexes, Realtor.com days on market.
   - City police open data, live: shootings within 0.5 mile, last 12 months.
   - FBI Crime Data Explorer, live: city police violent crime rate vs the US.
   - FEMA flood zones (Esri Living Atlas copy of the FEMA NFHL), live.
   - NCES public schools, live.
*/
(function (root) {
'use strict';

var HOOD_VER = 5;              // bump to drop old cached results
var RADIUS_MI = 0.5;
var WINDOW_MONTHS = 12;
var TTL_MS = 3 * 864e5;        // live results are cached 3 days

/* ---------- small helpers ---------- */
function miles(a, b, c, d) {
  var R = 3958.8, r = Math.PI / 180, x = (c - a) * r, y = (d - b) * r;
  var h = Math.sin(x / 2) * Math.sin(x / 2) + Math.cos(a * r) * Math.cos(c * r) * Math.sin(y / 2) * Math.sin(y / 2);
  return 2 * R * Math.asin(Math.sqrt(h));
}
function bbox(lat, lon, mi) {
  var dl = mi / 69.0, dn = mi / (69.17 * Math.cos(lat * Math.PI / 180));
  return { s: lat - dl, n: lat + dl, w: lon - dn, e: lon + dn };
}
function isoDay(d) { return d.toISOString().slice(0, 10); }
function monthsBack(n, now) { var d = new Date(now || Date.now()); d.setMonth(d.getMonth() - n); return d; }
function fmtDate(v) {
  if (v == null || v === '') return '';
  var d = typeof v === 'number' ? new Date(v) : new Date(String(v).replace(' ', 'T'));
  if (isNaN(d)) return String(v).slice(0, 10);
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}
function fmtMonth(v) {
  var s = String(v || '');
  var m = s.match(/^(\d{4})-?(\d{2})/);
  if (!m) return s;
  return new Date(+m[1], +m[2] - 1, 15).toLocaleDateString('en-US', { month: 'short', year: 'numeric' });
}
function n0(x) { return x == null || isNaN(x) ? '-' : Math.round(x).toLocaleString('en-US'); }
function usd(x) { return x == null || isNaN(x) ? '-' : '$' + Math.round(x).toLocaleString('en-US'); }
function pct1(x) { return x == null || isNaN(x) ? '-' : (Math.round(x * 10) / 10) + '%'; }
function sgn(x) { return x == null || isNaN(x) ? '-' : (x > 0 ? '+' : '') + (Math.round(x * 10) / 10) + '%'; }
function e(v) { return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
function timeout(p, ms, what) {
  return Promise.race([p, new Promise(function (_, rej) { setTimeout(function () { rej(new Error((what || 'Source') + ' did not answer in time')); }, ms); })]);
}
function getJSON(url, ms, tries) {
  tries = tries == null ? 2 : tries;
  return timeout(fetch(url).then(function (r) { if (!r.ok) { var er = new Error('HTTP ' + r.status); er.code = r.status; throw er; } return r.json(); }), ms || 20000)
    .catch(function (er) {
      // one quiet retry for busy servers (the FBI API sometimes answers 503)
      if (tries > 1 && (!er.code || er.code >= 500 || er.code === 429)) return new Promise(function (r) { setTimeout(r, 1500); }).then(function () { return getJSON(url, ms, tries - 1); });
      throw er;
    });
}
function placeName(n) {
  return String(n || '').replace(/ consolidated government \(balance\)| metropolitan government \(balance\)| metro government \(balance\)| unified government \(balance\)| \(balance\)/i, '')
    .replace(/ (city|town|village|borough|CDP|municipality|city and borough)$/i, '');
}
var JP = 0;
function jsonp(url, ms) {
  return new Promise(function (res, rej) {
    var cb = '__hoodcb' + (++JP), s = document.createElement('script'), done = false;
    var t = setTimeout(function () { fin(); rej(new Error('Census geocoder did not answer in time')); }, ms || 20000);
    function fin() { done = true; clearTimeout(t); try { delete root[cb]; } catch (x) { root[cb] = undefined; } if (s.parentNode) s.parentNode.removeChild(s); }
    root[cb] = function (d) { if (done) return; fin(); res(d); };
    s.onerror = function () { if (done) return; fin(); rej(new Error('Census geocoder could not be reached')); };
    s.src = url + (url.indexOf('?') < 0 ? '?' : '&') + 'format=jsonp&callback=' + cb;
    document.head.appendChild(s);
  });
}

/* ---------- static data files (same site, free) ---------- */
var FILES = {};
function dataFile(path) {
  if (!FILES[path]) FILES[path] = getJSON((root.HOOD_BASE || 'data/hood/') + path + '?v=' + (root.HOOD_DATA_V || ''), 30000).catch(function (er) { delete FILES[path]; throw er; });
  return FILES[path];
}

/* ---------- 1. Census geocoder ---------- */
var GEO = 'https://geocoding.geo.census.gov/geocoder/geographies/';
function geoParse(m) {
  var g = m.geographies || {}, first = function (k) { return (g[k] || [])[0] || null; };
  var inc = first('Incorporated Places'), cdp = first('Census Designated Places'), tr = first('Census Tracts'), co = first('Counties'), cs = first('County Subdivisions');
  return {
    lat: +m.coordinates.y, lon: +m.coordinates.x, matched: m.matchedAddress || '',
    state: (tr || co || {}).STATE, county: co ? co.GEOID : null, countyName: co ? co.NAME : '',
    tract: tr ? tr.GEOID : null, tractName: tr ? tr.NAME : '',
    place: inc ? { geoid: inc.GEOID, name: inc.NAME, basename: inc.BASENAME, kind: 'city' } :
           cdp ? { geoid: cdp.GEOID, name: cdp.NAME, basename: cdp.BASENAME, kind: 'cdp' } : null,
    cousub: cs ? { geoid: cs.GEOID, name: cs.NAME } : null,
    schools: ['Unified School Districts', 'Secondary School Districts', 'Elementary School Districts'].map(function (k) { return (first(k) || {}).NAME; }).filter(Boolean)
  };
}
function geocode(L) {
  var addr = [L.Address, L.City, (L.State || '') + ' ' + (L.ZIP || '')].join(', ');
  var q = GEO + 'onelineaddress?benchmark=Public_AR_Current&vintage=Current_Current&layers=all&address=' + encodeURIComponent(addr);
  return jsonp(q).then(function (d) {
    var ms = (d.result && d.result.addressMatches) || [];
    if (ms.length) return geoParse(ms[0]);
    // second try: street + ZIP only (the postal city sometimes differs from the Census name)
    var q2 = GEO + 'onelineaddress?benchmark=Public_AR_Current&vintage=Current_Current&layers=all&address=' + encodeURIComponent(L.Address + ', ' + (L.ZIP || ''));
    return jsonp(q2).then(function (d2) {
      var m2 = (d2.result && d2.result.addressMatches) || [];
      if (m2.length) return geoParse(m2[0]);
      var s = L.__lat != null ? L : null;
      if (!s) throw new Error('The Census address finder could not place this address');
      return jsonp(GEO + 'coordinates?benchmark=Public_AR_Current&vintage=Current_Current&layers=all&x=' + s.__lon + '&y=' + s.__lat).then(function (d3) {
        var gg = d3.result && d3.result.geographies;
        if (!gg) throw new Error('The Census address finder could not place this address');
        var r = geoParse({ geographies: gg, coordinates: { x: s.__lon, y: s.__lat }, matchedAddress: '' });
        r.approx = true; return r;
      });
    });
  });
}

/* ---------- 2. Shootings within 0.5 mile (city police open data) ----------
   Only datasets that mark shootings themselves. Each was checked live on Dec 16 2026.
   place = Census place GEOIDs the police department covers. */
var SHOOT = [
  { id: 'chi', city: 'Chicago', agency: 'Chicago Police Department', places: ['1714000'], kind: 'socrata',
    url: 'https://data.cityofchicago.org/resource/gumc-mgzr.json', where: "gunshot_injury_i='YES'",
    date: 'date', lat: 'latitude', lon: 'longitude', key: 'case_number', numeric: true,
    what: 'Shooting victims (fatal and non-fatal), counted once per incident',
    page: 'https://data.cityofchicago.org/d/gumc-mgzr' },
  { id: 'nyc', city: 'New York City', agency: 'NYPD', places: ['3651000'], kind: 'socrata',
    url: 'https://data.cityofnewyork.us/resource/5ucz-vwe8.json', where: '',
    date: 'occur_date', lat: 'latitude', lon: 'longitude', key: 'incident_key', numeric: true,
    what: 'Shooting incidents (NYPD, updated quarterly)', page: 'https://data.cityofnewyork.us/d/5ucz-vwe8' },
  { id: 'phl', city: 'Philadelphia', agency: 'Philadelphia Police Department', places: ['4260000'], kind: 'carto',
    url: 'https://phl.carto.com/api/v2/sql', table: 'shootings', date: 'date_', lat: 'point_y', lon: 'point_x', key: 'dc_key',
    extra: "coalesce(officer_involved,'N')<>'Y'",
    what: 'Shooting victims, not counting police shootings', page: 'https://opendataphilly.org/datasets/shooting-victims/' },
  { id: 'bal', city: 'Baltimore', agency: 'Baltimore Police Department', places: ['2404000'], kind: 'arcgis',
    url: 'https://services1.arcgis.com/UWYHeuuJISiGmgXx/arcgis/rest/services/NIBRS_GroupA_Crime_Data/FeatureServer/0',
    where: "Shooting='Y'", date: 'CrimeDateTime', key: 'CCNumber',
    what: 'Crimes the police marked as a shooting', page: 'https://data.baltimorecity.gov/' },
  { id: 'cin', city: 'Cincinnati', agency: 'Cincinnati Police Department', places: ['3915000'], kind: 'socrata',
    url: 'https://data.cincinnati-oh.gov/resource/dazd-t2f3.json', where: '',
    date: 'eventdate', lat: 'lat_x', lon: 'lon_x', key: 'reportnumber', numeric: false,
    what: 'Reported shootings (fatal and non-fatal)', page: 'https://data.cincinnati-oh.gov/d/dazd-t2f3' },
  { id: 'lou', city: 'Louisville', agency: 'Louisville Metro Police', places: ['2148006', '2148000'], counties: ['21111'], kind: 'arcgis',
    url: 'https://services1.arcgis.com/79kfd2K6fskCAkyg/arcgis/rest/services/Gun_Violence_Data_v3/FeatureServer/0',
    where: "Crime_Type='Non-Fatal Shooting' OR (Crime_Type='Homicide' AND Cause='Gun Shot Wound')", date: 'DateTime', key: 'Case_Number',
    what: 'Non-fatal shootings and gun homicides (ShotSpotter alerts not counted)', page: 'https://data.louisvilleky.gov/' },
  { id: 'roc', city: 'Rochester', agency: 'Rochester Police Department', places: ['3663000'], kind: 'arcgis',
    url: 'https://services7.arcgis.com/wMvCpnbQEKXZsPSQ/arcgis/rest/services/Rochester_NY_Shooting_Victims/FeatureServer/0',
    where: '1=1', date: 'Occurred_Date', key: 'Case_Number',
    what: 'Shooting victims', page: 'https://data-rpdny.opendata.arcgis.com/' },
  { id: 'lv', city: 'Las Vegas', agency: 'Las Vegas Metro Police (LVMPD)', places: ['3240000'], counties: ['32003'],
    notPlaces: ['3231900', '3251800', '3206500', '3246000'], kind: 'arcgis',
    url: 'https://services.arcgis.com/jjSk6t82vIntwDbs/arcgis/rest/services/Weekly_Public_Crimes/FeatureServer/0',
    where: "ShootingVictims='Y'", date: 'ReportedOn', key: 'Event_Number',
    what: 'Crimes with a shooting victim (LVMPD area: Las Vegas and unincorporated Clark County)', page: 'https://opendataportal-lasvegas.opendata.arcgis.com/' },
  { id: 'den', city: 'Denver', agency: 'Denver Police Department', places: ['0820000'], kind: 'arcgis',
    url: 'https://services1.arcgis.com/zdB7qR0BtYrg0Xpl/arcgis/rest/services/ODC_CRIME_OFFENSES_P/FeatureServer/324',
    where: "OFFENSE_TYPE_ID='agg-aslt-shoot'", date: 'FIRST_OCCURRENCE_DATE', key: 'INCIDENT_ID',
    what: 'Aggravated assaults by shooting (Denver does not mark which homicides were shootings)', page: 'https://opendata-geospatialdenver.hub.arcgis.com/' }
];
function shootSource(g) {
  if (!g) return null;
  var pg = g.place ? g.place.geoid : null;
  for (var i = 0; i < SHOOT.length; i++) {
    var s = SHOOT[i];
    if (pg && s.places.indexOf(pg) >= 0) return s;
    if (s.counties && g.county && s.counties.indexOf(g.county) >= 0 && !(pg && s.notPlaces && s.notPlaces.indexOf(pg) >= 0) && !(pg && g.place.kind === 'city' && s.places.indexOf(pg) < 0)) return s;
  }
  return null;
}
function soqlDate(d) { return isoDay(d) + 'T00:00:00'; }
function shootQuery(src, g, since) {
  var b = bbox(g.lat, g.lon, RADIUS_MI + 0.02), q, u;
  if (src.kind === 'socrata') {
    var w = [src.date + " >= '" + soqlDate(since) + "'"];
    if (src.where) w.push(src.where);
    if (src.numeric) w.push(src.lat + ' between ' + b.s + ' and ' + b.n, src.lon + ' between ' + b.w + ' and ' + b.e);
    u = src.url + '?$limit=50000&$select=' + encodeURIComponent([src.date, src.lat, src.lon, src.key].join(',')) + '&$where=' + encodeURIComponent(w.join(' AND '));
    return getJSON(u, 30000).then(function (rows) {
      return rows.map(function (r) { return { d: r[src.date], lat: +r[src.lat], lon: +r[src.lon], k: r[src.key] }; });
    });
  }
  if (src.kind === 'carto') {
    q = 'select ' + src.date + ' as d,' + src.lat + ' as lat,' + src.lon + ' as lon,' + src.key + ' as k from ' + src.table +
      " where " + src.date + " >= '" + isoDay(since) + "' and " + src.lat + ' between ' + b.s + ' and ' + b.n + ' and ' + src.lon + ' between ' + b.w + ' and ' + b.e +
      (src.extra ? ' and ' + src.extra : '');
    return getJSON(src.url + '?q=' + encodeURIComponent(q), 30000).then(function (j) {
      return (j.rows || []).map(function (r) { return { d: r.d, lat: +r.lat, lon: +r.lon, k: r.k }; });
    });
  }
  // arcgis
  var where = '(' + src.where + ") AND " + src.date + " >= TIMESTAMP '" + isoDay(since) + " 00:00:00'";
  u = src.url + '/query?f=json&outSR=4326&inSR=4326&geometryType=esriGeometryEnvelope&spatialRel=esriSpatialRelIntersects&returnGeometry=true&resultRecordCount=5000' +
    '&geometry=' + [b.w, b.s, b.e, b.n].join(',') + '&outFields=' + encodeURIComponent(src.date + ',' + src.key) + '&where=' + encodeURIComponent(where);
  return getJSON(u, 30000).then(function (j) {
    if (j.error) throw new Error(j.error.message || 'ArcGIS error');
    return (j.features || []).filter(function (f) { return f.geometry; }).map(function (f) {
      return { d: f.attributes[src.date], lat: f.geometry.y, lon: f.geometry.x, k: f.attributes[src.key] };
    });
  });
}
function shootLatest(src) {
  // newest record in the whole dataset = "data through" date, so Leo can see how fresh it is
  var u;
  if (src.kind === 'socrata') {
    u = src.url + '?$select=' + encodeURIComponent('max(' + src.date + ') as mx') + (src.where ? '&$where=' + encodeURIComponent(src.where) : '');
    return getJSON(u).then(function (r) { return r[0] && r[0].mx; });
  }
  if (src.kind === 'carto') return getJSON(src.url + '?q=' + encodeURIComponent('select max(' + src.date + ') as mx from ' + src.table)).then(function (j) { return j.rows[0].mx; });
  u = src.url + '/query?f=json&where=' + encodeURIComponent(src.where) + '&outStatistics=' + encodeURIComponent(JSON.stringify([{ statisticType: 'max', onStatisticField: src.date, outStatisticFieldName: 'mx' }]));
  return getJSON(u).then(function (j) { return j.features[0].attributes.mx; });
}
function toMs(v) { if (v == null) return NaN; if (typeof v === 'number') return v; var t = Date.parse(String(v).replace(' ', 'T')); return t; }
function shootSummarize(rows, g, since) {
  var seen = {}, list = [];
  rows.forEach(function (r) {
    if (!(r.lat && r.lon)) return;
    var dist = miles(g.lat, g.lon, r.lat, r.lon), t = toMs(r.d);
    if (dist > RADIUS_MI || isNaN(t) || t < since.getTime()) return;
    var k = r.k != null ? String(r.k) : r.lat + ',' + r.lon + ',' + r.d;
    if (seen[k]) { if (dist < seen[k].dist) seen[k].dist = dist; return; }
    seen[k] = { dist: dist, t: t, lat: r.lat, lon: r.lon };
    list.push(seen[k]);
  });
  list.sort(function (a, b) { return a.dist - b.dist; });
  var recent = list.slice().sort(function (a, b) { return b.t - a.t; })[0] || null;
  return { count: list.length, closest: list[0] || null, recent: recent, points: list };
}
function shootings(g) {
  var src = shootSource(g);
  if (!src) return Promise.resolve({ status: 'nodata' });
  var since = monthsBack(WINDOW_MONTHS);
  return Promise.all([shootQuery(src, g, since), shootLatest(src).catch(function () { return null; })]).then(function (x) {
    var s = shootSummarize(x[0], g, since);
    s.status = 'ok'; s.src = { id: src.id, agency: src.agency, what: src.what, page: src.page, city: src.city };
    s.since = since.getTime(); s.through = toMs(x[1]);
    return s;
  });
}

/* ---------- 3. FBI violent crime for the local police agency ---------- */
function fbiKey() { try { return localStorage.getItem('qs_fbi_key') || 'DEMO_KEY'; } catch (x) { return 'DEMO_KEY'; } }
var FBI = 'https://api.usa.gov/crime/fbi/cde/';
var ST_ABBR = { '01': 'AL', '02': 'AK', '04': 'AZ', '05': 'AR', '06': 'CA', '08': 'CO', '09': 'CT', '10': 'DE', '11': 'DC', '12': 'FL', '13': 'GA', '15': 'HI', '16': 'ID', '17': 'IL', '18': 'IN', '19': 'IA', '20': 'KS', '21': 'KY', '22': 'LA', '23': 'ME', '24': 'MD', '25': 'MA', '26': 'MI', '27': 'MN', '28': 'MS', '29': 'MO', '30': 'MT', '31': 'NE', '32': 'NV', '33': 'NH', '34': 'NJ', '35': 'NM', '36': 'NY', '37': 'NC', '38': 'ND', '39': 'OH', '40': 'OK', '41': 'OR', '42': 'PA', '44': 'RI', '45': 'SC', '46': 'SD', '47': 'TN', '48': 'TX', '49': 'UT', '50': 'VT', '51': 'VA', '53': 'WA', '54': 'WV', '55': 'WI', '56': 'WY' };
function cacheGet(k, ttl) {
  var cg = root.cget; if (!cg) return Promise.resolve(null);
  return cg(k).then(function (v) { return v && v.t && Date.now() - v.t < ttl ? v.v : null; }).catch(function () { return null; });
}
function cacheSet(k, v) { if (root.cset) root.cset(k, { t: Date.now(), v: v }); }
function normName(s) { return String(s || '').toLowerCase().replace(/\b(city|town|village|borough|of|the|consolidated government|metro government|unified government|balance)\b/g, ' ').replace(/[^a-z ]/g, ' ').replace(/\s+/g, ' ').trim(); }
function pickAgency(list, g) {
  var county = String(g.countyName || '').replace(/ (County|Parish|Borough|Census Area|Municipality)$/i, '').toUpperCase();
  var base = normName(g.place && g.place.kind === 'city' ? g.place.basename : '');
  var all = [];
  Object.keys(list).forEach(function (k) { (list[k] || []).forEach(function (a) { a.__ck = k; all.push(a); }); });
  if (base) {
    var city = all.filter(function (a) { return a.agency_type_name === 'City' && normName(a.agency_name.replace(/police department|department of police|police|pd/gi, '')) === base; });
    if (!city.length) city = all.filter(function (a) { return a.agency_type_name === 'City' && normName(a.agency_name).indexOf(base) === 0; });
    if (city.length) return city[0];
  }
  var cty = all.filter(function (a) { return a.agency_type_name === 'County' && String(a.counties || a.__ck).toUpperCase().indexOf(county) >= 0; });
  cty.sort(function (a, b) { return (/sheriff/i.test(b.agency_name) ? 1 : 0) - (/sheriff/i.test(a.agency_name) ? 1 : 0); });
  return cty[0] || null;
}
function mmyyyy(d) { return ('0' + (d.getMonth() + 1)).slice(-2) + '-' + d.getFullYear(); }
function fbiCrime(g) {
  var st = ST_ABBR[g.state]; if (!st) return Promise.resolve({ status: 'nodata' });
  var key = fbiKey();
  return cacheGet('fbiag_' + st, 30 * 864e5).then(function (list) {
    return list || getJSON(FBI + 'agency/byStateAbbr/' + st + '?API_KEY=' + key, 30000).then(function (l) { cacheSet('fbiag_' + st, l); return l; });
  }).then(function (list) {
    var ag = pickAgency(list || {}, g);
    if (!ag) return { status: 'nodata', why: 'No reporting police agency found for this place' };
    var to = monthsBack(1), from = monthsBack(24);
    var ck = 'fbiv_' + ag.ori + '_' + mmyyyy(to);
    return cacheGet(ck, 14 * 864e5).then(function (d) {
      return d || getJSON(FBI + 'summarized/agency/' + ag.ori + '/V?from=' + mmyyyy(from) + '&to=' + mmyyyy(to) + '&API_KEY=' + key, 30000).then(function (j) { cacheSet(ck, j); return j; });
    }).then(function (j) { return fbiSummarize(j, ag); });
  });
}
function fbiSummarize(j, ag) {
  var rates = (j.offenses && j.offenses.rates) || {}, acts = (j.offenses && j.offenses.actuals) || {};
  var ak = rates[ag.agency_name + ' Offenses'] ? ag.agency_name + ' Offenses' :
    Object.keys(acts).filter(function (k) { return /Offenses$/.test(k); })[0];
  var us = rates['United States Offenses'] || {};
  if (!ak) return { status: 'nodata', why: 'The FBI has no recent monthly reports from ' + ag.agency_name, agency: ag.agency_name };
  var ar = rates[ak], months = Object.keys(ar).filter(function (m) { return ar[m] != null; });
  months.sort(function (a, b) { var x = a.split('-'), y = b.split('-'); return (x[1] + x[0]) < (y[1] + y[0]) ? -1 : 1; });
  var last = months.slice(-12);
  if (last.length < 6) return { status: 'nodata', why: ag.agency_name + ' reported only ' + last.length + ' of the last 24 months to the FBI', agency: ag.agency_name };
  var sa = 0, su = 0, cnt = 0, act = acts[ak] || {};
  last.forEach(function (m) { sa += ar[m]; su += us[m] || 0; cnt += act[m] || 0; });
  var f = 12 / last.length;
  return { status: 'ok', agency: ag.agency_name, ori: ag.ori, rate: sa * f, us: su * f, ratio: su ? sa / su : null, count: Math.round(cnt * f),
    months: last.length, from: last[0], to: last[last.length - 1] };
}

/* ---------- 4. FEMA flood zone ---------- */
var FLOOD = 'https://services5.arcgis.com/7weheFjxuNkGGiZi/arcgis/rest/services/USA_Flood_Hazard_Areas_view/FeatureServer/0/query';
function flood(g) {
  var u = FLOOD + '?f=json&geometryType=esriGeometryPoint&inSR=4326&spatialRel=esriSpatialRelIntersects&returnGeometry=false&outFields=FLD_ZONE,ZONE_SUBTY,SFHA_TF,DFIRM_ID,VERSION_ID&geometry=' + g.lon + ',' + g.lat;
  return getJSON(u, 25000).then(function (j) {
    if (j.error) throw new Error(j.error.message);
    var fs = (j.features || []).map(function (f) { return f.attributes; });
    if (!fs.length) return { status: 'ok', zone: null };
    fs.sort(function (a, b) { return (b.SFHA_TF === 'T') - (a.SFHA_TF === 'T'); });
    var a = fs[0];
    return { status: 'ok', zone: a.FLD_ZONE, sub: a.ZONE_SUBTY, sfha: a.SFHA_TF === 'T' };
  });
}
function floodText(f) {
  if (!f || f.status !== 'ok') return '';
  if (!f.zone) return 'No FEMA flood hazard zone mapped here (most likely zone X, minimal risk)';
  if (f.sfha) return 'Zone ' + f.zone + ': high risk (1% yearly chance). Lenders require flood insurance';
  if (/0\.2/.test(f.sub || '')) return 'Zone X shaded: moderate risk (0.2% yearly chance)';
  return 'Zone ' + f.zone + (f.sub ? ' (' + String(f.sub).toLowerCase() + ')' : '') + ': not a high-risk zone';
}

/* ---------- 5. Nearby public schools (NCES) ---------- */
var SCH = 'https://services1.arcgis.com/Ua5sjt3LWTPigjyD/arcgis/rest/services/School_Characteristics_Current/FeatureServer/1/query';
function schools(g) {
  var b = bbox(g.lat, g.lon, 4);
  var u = SCH + '?f=json&inSR=4326&outSR=4326&geometryType=esriGeometryEnvelope&spatialRel=esriSpatialRelIntersects&returnGeometry=true&resultRecordCount=400' +
    '&where=' + encodeURIComponent("VIRTUAL='Not Virtual' AND SCHOOL_TYPE_TEXT='Regular School'") +
    '&outFields=SCH_NAME,SCHOOL_LEVEL,STUTERATIO,TOTAL,FRELCH,REDLCH,DIRECTCERT,CHARTER_TEXT,SURVYEAR,GSLO,GSHI&geometry=' + [b.w, b.s, b.e, b.n].join(',');
  return getJSON(u, 25000).then(function (j) {
    if (j.error) throw new Error(j.error.message);
    var best = {};
    (j.features || []).forEach(function (f) {
      var a = f.attributes, lv = /Elementary|Primary/i.test(a.SCHOOL_LEVEL) ? 'Elementary' : /Middle/i.test(a.SCHOOL_LEVEL) ? 'Middle' : /High/i.test(a.SCHOOL_LEVEL) ? 'High' : null;
      if (!lv || a.CHARTER_TEXT === 'Yes' || !f.geometry) return;
      var d = miles(g.lat, g.lon, f.geometry.y, f.geometry.x);
      if (!best[lv] || d < best[lv].dist) {
        var fl = (a.FRELCH > 0 || a.REDLCH > 0) && a.TOTAL > 0 ? 100 * ((a.FRELCH || 0) + (a.REDLCH || 0)) / a.TOTAL : null;
        best[lv] = { name: a.SCH_NAME, dist: d, ratio: a.STUTERATIO > 0 ? a.STUTERATIO : null, kids: a.TOTAL > 0 ? a.TOTAL : null, lunch: fl, year: a.SURVYEAR };
      }
    });
    return { status: 'ok', list: ['Elementary', 'Middle', 'High'].filter(function (k) { return best[k]; }).map(function (k) { best[k].level = k; return best[k]; }) };
  });
}

/* ---------- 6. Grade ---------- */
function band(x, cuts, scores) { for (var i = 0; i < cuts.length; i++) if (x <= cuts[i]) return scores[i]; return scores[scores.length - 1]; }
function letter(s) { return s >= 80 ? 'A' : s >= 68 ? 'B' : s >= 55 ? 'C' : s >= 42 ? 'D' : 'F'; }
function gradeOf(H) {
  var f = [], t = H.tract, st = H.stateRow, z = H.zip || {}, sh = H.shoot, fb = H.fbi;
  // Safety: shootings near the house first, city violent crime rate second
  var sScore = null, sWhy = '';
  if (sh && sh.status === 'ok') { sScore = band(sh.count, [0, 1, 3, 6, 12], [100, 85, 70, 50, 30, 10]); sWhy = sh.count + ' shooting' + (sh.count === 1 ? '' : 's') + ' within ' + RADIUS_MI + ' mi in 12 months'; }
  if (fb && fb.status === 'ok' && fb.ratio != null) {
    var fScore = band(fb.ratio, [0.5, 0.8, 1.1, 1.5, 2.2], [95, 80, 65, 45, 25, 10]);
    sScore = sScore == null ? fScore : Math.round(0.7 * sScore + 0.3 * fScore);
    sWhy += (sWhy ? '; ' : '') + 'city violent crime ' + (Math.round(fb.ratio * 10) / 10) + 'x the US rate';
  }
  if (sScore != null) f.push({ k: 'Safety', w: 25, s: sScore, why: sWhy });
  if (t && t[1] && st && st[2]) { var r = t[1] / st[2]; f.push({ k: 'Income', w: 15, s: 100 - band(-r, [-1.3, -1.0, -0.8, -0.6, -0.45], [5, 20, 35, 55, 75, 90]), why: 'tract median income is ' + Math.round(r * 100) + '% of the state' }); }
  if (t && t[6] != null) f.push({ k: 'Poverty', w: 10, s: band(t[6], [8, 12, 18, 25, 35], [95, 80, 60, 40, 20, 10]), why: pct1(t[6]) + ' of people below the poverty line' });
  if (t && t[4] != null) f.push({ k: 'Vacancy', w: 10, s: band(t[4], [6, 9, 13, 18, 25], [95, 80, 60, 40, 20, 10]), why: pct1(t[4]) + ' of homes vacant' });
  if (t && t[5] != null) f.push({ k: 'Owners', w: 10, s: 100 - band(-t[5], [-75, -65, -55, -45, -35], [5, 20, 35, 55, 70, 85]), why: pct1(t[5]) + ' of homes owner occupied' });
  if (z.zhvi && z.zhvi[1] != null) f.push({ k: 'Value trend', w: 10, s: 100 - band(-z.zhvi[1], [-6, -3, 0, 3, 6], [5, 15, 30, 50, 70, 85]), why: 'ZIP home values ' + sgn(z.zhvi[1]) + ' in a year' });
  if (z.rdc && z.rdc[0] != null) f.push({ k: 'Market speed', w: 10, s: band(z.rdc[0], [30, 45, 60, 80, 100, 130], [95, 85, 70, 55, 40, 25, 15]), why: 'median ' + Math.round(z.rdc[0]) + ' days on market in the ZIP' });
  if (H.flood && H.flood.status === 'ok') f.push({ k: 'Flood', w: 5, s: !H.flood.zone ? 100 : H.flood.sfha ? (/^V/.test(H.flood.zone) ? 20 : 35) : 75, why: H.flood.zone ? 'FEMA zone ' + H.flood.zone : 'no FEMA flood zone' });
  if (H.pop && H.pop.base && H.pop.pop) { var ch = 100 * (H.pop.pop / H.pop.base - 1); f.push({ k: 'Population trend', w: 5, s: 100 - band(-ch, [-5, -2, 0, 2], [5, 20, 35, 55, 75]), why: 'city ' + sgn(ch) + ' since 2020' }); }
  var tw = 0, ts = 0; f.forEach(function (x) { tw += x.w; ts += x.w * x.s; });
  if (tw < 40) return { letter: null, score: null, factors: f, used: f.length };
  var sc = Math.round(ts / tw);
  return { letter: letter(sc), score: sc, factors: f, used: f.length, weight: tw };
}

/* ---------- 7. What matters for an assignment ---------- */
function dealNotes(H, L) {
  var out = [], t = H.tract, st = H.stateRow, z = H.zip || {}, price = +L['List Price'] || 0;
  var buyer = null;
  if (t && t[2] && t[3]) {
    var yr = 1200 * t[3] / t[2];
    if (z.zori && z.zhvi) yr = 1200 * z.zori[0] / z.zhvi[0];
    var own = t[5];
    if (yr >= 7 && (own == null || own < 60)) buyer = 'Mostly a landlord area. Rent runs about ' + (Math.round(yr * 10) / 10) + '% of home value a year, so buy-and-hold investors are your likely assignees.';
    else if (own != null && own >= 65 && (!st || t[1] >= 0.9 * st[2])) buyer = 'Owner-occupant area (' + pct1(own) + ' owners). Flippers who resell to retail buyers are your best assignees.';
    else buyer = 'Mixed area (' + pct1(own) + ' owners, rent about ' + (Math.round(yr * 10) / 10) + '% of value a year). Pitch it to both flippers and landlords.';
  }
  if (buyer) out.push(['Who will buy it', buyer]);
  if (price && z.zhvi && z.zhvi[0]) {
    var d = 100 * (1 - price / z.zhvi[0]);
    out.push(['Price vs the ZIP', d > 0 ? 'Asking is ' + Math.round(d) + '% under the typical ZIP ' + e(L.ZIP) + ' home (' + usd(z.zhvi[0]) + '). Good room if repairs are not heavy.' : 'Asking is ' + Math.round(-d) + '% over the typical ZIP home (' + usd(z.zhvi[0]) + '). The spread has to come from a big discount.']);
  }
  if (z.rdc && z.rdc[0] != null) {
    var dom = z.rdc[0], cut = z.rdc[2];
    out.push(['How fast homes sell', 'Median ' + Math.round(dom) + ' days on market in this ZIP' + (cut != null ? ', and ' + Math.round(cut * 100) + '% of listings cut their price' : '') + '. ' +
      (dom > 80 ? 'Slow market: your buyer needs a bigger spread to cover holding time.' : dom <= 45 ? 'Fast market: easier to assign and resell.' : 'Normal pace.')]);
  }
  var sh = H.shoot;
  if (sh && sh.status === 'ok') {
    out.push(['Shootings nearby', sh.count ? sh.count + ' within half a mile in the last 12 months. ' + (sh.count >= 4 ? 'Many retail buyers and some lenders will walk; expect investor-only exits and lower offers.' : 'Worth a mention to your buyer.') : 'None within half a mile in the last 12 months. A selling point.']);
  }
  if (H.flood && H.flood.status === 'ok' && H.flood.sfha) out.push(['Flood zone', 'FEMA zone ' + H.flood.zone + '. Flood insurance is required with any mortgage, which shrinks the retail buyer pool. Get a quote before you assign.']);
  if (t && t[8] && t[8] < 1960) out.push(['Older homes', 'Homes here were built around ' + Math.round(t[8]) + ' on average. Budget for lead paint, old wiring, cast iron or clay sewer lines.']);
  if (t && t[4] != null && t[4] >= 18) out.push(['Vacant homes', pct1(t[4]) + ' of homes are vacant. Check the block in Street View; boarded neighbors hurt resale. (Seasonal and vacation homes also count as vacant.)']);
  if (H.pop && H.pop.base && H.pop.pop) { var ch = 100 * (H.pop.pop / H.pop.base - 1); if (Math.abs(ch) >= 2) out.push(['Population', H.pop.name + ' ' + (ch > 0 ? 'grew' : 'lost') + ' ' + Math.abs(Math.round(ch * 10) / 10) + '% since 2020. ' + (ch > 0 ? 'Growing demand helps resale.' : 'Shrinking demand: be careful with ARV.')]); }
  if (z.zori && z.zori[1] != null) out.push(['Rents', 'Typical ZIP rent ' + usd(z.zori[0]) + '/mo, ' + sgn(z.zori[1]) + ' in a year.']);
  return out;
}

/* ---------- 8. Gather everything ---------- */
function cityPop(g, H) {
  return dataFile('place/' + g.state + '.json').then(function (d) {
    var p = g.place && d[g.place.geoid];
    if (p && p[1]) H.pop = { name: placeName(g.place.name), pop: p[1], base: p[2], src: p[3], kind: g.place.kind };
    else if (g.place) H.pop = { name: placeName(g.place.name), pop: null, kind: g.place.kind };
  });
}
function countyPop(g, H) { return dataFile('county.json').then(function (d) { var c = g.county && d[g.county]; if (c) H.county = { name: c[0], pop: c[1], base: c[2] }; }); }
/* Only the population, for the panel on Zillow (panel.js): the same figure as in the Neighborhood box, without the other lookups. The county's
   where there is no count for the city, as in the box. Answers null when the address could not be placed. */
function people(L) {
  var k = 'pop_' + key(L), H = {};
  return cacheGet(k, 30 * 864e5).then(function (c) {
    return c || cacheGet(key(L), TTL_MS).then(function (h) { return h && h.v === HOOD_VER && h.meta ? h : geocode(L).then(function (g) { return Promise.all([cityPop(g, H), countyPop(g, H), dataFile('meta.json').then(function (m) { H.meta = m.sources; })]); }).then(function () { return H; }); }).then(function (h) {
      var city = h.pop && h.pop.pop ? h.pop : null, x = city || (h.county && h.county.pop ? h.county : null), M = h.meta || {}; if (!x) return null;
      var pep = !city || city.src === 'pep', o = { pop: x.pop, name: x.name, county: !city, since: pep && x.base ? sgn(100 * (x.pop / x.base - 1)) : '', from: pep ? 'Census estimate, July 1, ' + (M.pep && M.pep.year) : M.acs ? M.acs.label : 'Census ACS' };
      cacheSet(k, o); return o;
    });
  });
}
function gather(L) {
  var H = { v: HOOD_VER, at: Date.now(), errors: {} };
  return geocode(L).then(function (g) {
    H.geo = g;
    var st = g.state, z3 = String(L.ZIP || '').slice(0, 5);
    var jobs = [
      dataFile('meta.json').then(function (m) { H.meta = m.sources; H.us = m.us; H.stateRow = m.states[st] || null; }),
      dataFile('tract/' + st + '.json').then(function (d) { H.tract = g.tract ? d[g.tract] || null : null; }),
      cityPop(g, H),
      countyPop(g, H),
      z3.length === 5 ? dataFile('zip/' + z3.slice(0, 3) + '.json').then(function (d) { H.zip = d[z3] || null; }).catch(function () { H.zip = null; }) : Promise.resolve(),
      shootings(g).then(function (s) { H.shoot = s; }, function (er) { H.shoot = { status: 'error', why: er.message }; }),
      fbiCrime(g).then(function (s) { H.fbi = s; }, function (er) { H.fbi = { status: 'error', why: er.code === 429 || er.code === 403 ? 'FBI free daily limit reached. Add your own free key in Settings' : 'FBI site did not answer (' + er.message + ')' }; }),
      flood(g).then(function (s) { H.flood = s; }, function (er) { H.flood = { status: 'error', why: er.message }; }),
      schools(g).then(function (s) { H.schools = s; }, function (er) { H.schools = { status: 'error', why: er.message }; })
    ];
    return Promise.all(jobs.map(function (p, i) { return p.catch(function (er) { H.errors['file' + i] = er.message; }); }));
  }).then(function () {
    H.grade = gradeOf(H);
    // a source that failed is retried next time the lead opens instead of being kept 3 days
    H.partial = ['shoot', 'fbi', 'flood', 'schools'].some(function (k) { return H[k] && H[k].status === 'error'; });
    return H;
  });
}

/* ---------- 9. Draw ---------- */
var CUR = { id: null, map: null };
function key(L) { return 'hood_' + String(L.Address + '|' + L.ZIP).toLowerCase().replace(/\s+/g, ' '); }
function mount(L) {
  var el = document.getElementById('hoodSec'); if (!el) return;
  var id = String(L['Lead ID']); CUR.id = id;
  top(null, 'Checking...');
  el.innerHTML = head(null, true) + '<div class="hd-load"><span class="spin sm"></span> Checking Census, police, FBI, FEMA and school records for this address...</div>';
  var k = key(L);
  cacheGet(k, TTL_MS).then(function (H) {
    if (H && H.v === HOOD_VER) return H;
    return gather(L).then(function (h) { if (!h.partial) cacheSet(k, h); else cacheSet(k + '_p', h); return h; });
  }).then(function (H) { if (CUR.id === id) draw(L, H); })
    .catch(function (er) {
      if (CUR.id !== id) return;
      top(null, 'Not reached');
      el.innerHTML = head(null) + '<div class="hd-err">' + e(er.message || er) + '. <button class="btn sm" id="hdRetry">Try again</button></div>';
      var b = document.getElementById('hdRetry'); if (b) b.onclick = function () { mount(L); };
    });
}
function refresh(L) { var k = key(L); if (root.cset) root.cset(k, null); mount(L); }
function head(G, loading) {
  return '<div class="hd-head"><div><h4 style="margin:0">Neighborhood</h4><div class="hd-sub">Free public data, checked for this exact address</div></div>' +
    (G && G.letter ? '<div class="hd-grade g' + G.letter + '" title="Score ' + G.score + ' of 100"><b>' + G.letter + '</b><span>Area grade</span></div>' : '') +
    (loading ? '' : '<button class="btn sm" id="hdRef" title="Pull fresh data now">Refresh</button>') + '</div>';
}
// Small summary chips in the lead header (population, shootings, grade).
function top(H, msg) {
  var box = document.getElementById('hdTop'); if (!box) return;
  if (!H) { box.innerHTML = '<span class="hd-tc"><small>Neighborhood</small><b class="hd-na">' + e(msg || '') + '</b></span>'; return; }
  var pop = H.pop, G = H.grade || {}, sh = H.shoot || {}, popB = '-', popS = 'City population';
  if (pop && pop.pop) { popB = n0(pop.pop); popS = 'Population, ' + e(pop.name); }
  else if (H.county && H.county.pop) { popB = n0(H.county.pop); popS = 'Population, ' + e(H.county.name); }
  var shB, shC = 'hd-na', shT = '';
  if (sh.status === 'ok') {
    shB = String(sh.count); shC = sh.count >= 4 ? 'hd-bad' : sh.count ? 'hd-mid' : 'hd-good';
    shT = sh.closest ? 'Closest ' + (Math.round(sh.closest.dist * 100) / 100) + ' mi, ' + fmtDate(sh.closest.t) : 'None in the last 12 months';
  } else shB = sh.status === 'nodata' ? 'No data' : 'Not reached';
  box.innerHTML =
    '<span class="hd-tc" title="' + popS + '"><small>Population</small><b>' + popB + '</b></span>' +
    '<span class="hd-tc" title="' + e(shT) + '"><small>Shootings 0.5 mi, 12 mo</small><b class="' + shC + '">' + shB + '</b></span>' +
    '<span class="hd-tc"><small>Area grade</small><b class="hd-l g' + (G.letter || 'x') + '">' + (G.letter || '-') + '</b></span>';
  box.onclick = function () { goSec('hoodSec'); };
}
// SpotCrime map at the house (their site, opened in a new tab; counts stay on police data).
function spotLink(g) {
  if (!g || g.lat == null || g.lon == null) return '';
  return '<a class="btn sm hd-spot" href="https://spotcrime.com/map?lat=' + (+g.lat).toFixed(5) + '&lon=' + (+g.lon).toFixed(5) + '" target="_blank" rel="noopener" title="Opens SpotCrime\'s crime map at this house">SpotCrime map &#8599;</a>';
}
function srcLine(t) { return '<div class="hd-src">' + t + '</div>'; }
function draw(L, H) {
  var el = document.getElementById('hoodSec'); if (!el) return;
  var g = H.geo, M = H.meta || {}, t = H.tract, st = H.stateRow, us = H.us, z = H.zip || {}, G = H.grade || {};
  top(H);
  var h = head(G);
  if (g.approx) h += '<div class="hd-note">The Census could not match the street address, so this uses the map point from the comps search.</div>';
  // --- three headline cards ---
  var popTxt = '-', popSub = '', pop = H.pop;
  if (pop && pop.pop) {
    popTxt = n0(pop.pop);
    popSub = e(pop.name) + (pop.kind === 'cdp' ? ' (unincorporated town)' : '') + '<br>' + (pop.src === 'pep' ? 'Census estimate, July 1, ' + (M.pep && M.pep.year) : (M.acs ? M.acs.label : 'Census ACS'));
    if (pop.base && pop.src === 'pep') popSub += '<br>' + sgn(100 * (pop.pop / pop.base - 1)) + ' since 2020';
  } else if (H.county && H.county.pop) {
    popTxt = n0(H.county.pop);
    popSub = (pop ? 'No Census count for ' + e(pop.name) + '. ' : 'Not inside a city or town. ') + e(H.county.name) + ' shown<br>Census estimate, July 1, ' + (M.pep && M.pep.year);
  }
  var sh = H.shoot || {}, shTxt, shSub;
  if (sh.status === 'ok') {
    shTxt = String(sh.count);
    shSub = 'within ' + RADIUS_MI + ' mi, last 12 months' +
      (sh.closest ? '<br>Closest: <b>' + (Math.round(sh.closest.dist * 100) / 100) + ' mi</b> away on ' + fmtDate(sh.closest.t) : '') +
      (sh.recent && sh.recent !== sh.closest ? '<br>Most recent: ' + fmtDate(sh.recent.t) : '');
  } else if (sh.status === 'nodata') {
    shTxt = 'No data'; shSub = 'The local police do not publish shooting locations we can read for free. Not a guess: the count is unknown.';
  } else { shTxt = 'Not reached'; shSub = e(sh.why || 'The police data site did not answer') + '. Press Refresh to try again.'; }
  h += '<div class="hd-cards">' +
    '<div class="hd-card"><small>City population</small><b>' + popTxt + '</b><span>' + popSub + '</span></div>' +
    '<div class="hd-card"><small>Shootings near the house</small><b class="' + (sh.status === 'ok' ? (sh.count >= 4 ? 'hd-bad' : sh.count ? 'hd-mid' : 'hd-good') : 'hd-na') + '">' + shTxt + '</b><span>' + shSub + '</span>' + spotLink(g) + '</div>' +
    '<div class="hd-card"><small>Area grade</small><b class="hd-l g' + (G.letter || 'x') + '">' + (G.letter || 'Not enough data') + '</b><span>' + (G.letter ? G.score + ' of 100, from ' + G.used + ' factors below' : 'Fewer than half the factors had data') + '</span></div>' +
    '</div>';
  if (sh.status === 'ok') h += srcLine('Shootings: ' + e(sh.src.agency) + ' open data (' + e(sh.src.what) + '). Window ' + fmtDate(sh.since) + ' to today; data through ' + (sh.through ? fmtDate(sh.through) : 'unknown') + '. <a href="' + e(sh.src.page) + '" target="_blank">Source</a>');
  if (sh.status === 'ok') h += '<div class="hd-map" id="hdMap"></div>';
  // --- what matters for an assignment ---
  var notes = dealNotes(H, L);
  if (notes.length) h += '<div class="hd-block"><div class="hd-t">What affects an assignment here</div><ul class="hd-notes">' + notes.map(function (n) { return '<li><b>' + e(n[0]) + '.</b> ' + n[1] + '</li>'; }).join('') + '</ul></div>';
  // --- factor table ---
  var row = function (name, val, cmp, chip, src) {
    return '<tr><td>' + name + '</td><td class="v">' + val + '</td><td class="c">' + (cmp || '') + '</td><td>' + (chip != null ? '<span class="hd-chip g' + letter(chip) + '">' + letter(chip) + '</span>' : '') + '</td><td class="s">' + (src || '') + '</td></tr>';
  };
  var fs = {}; (G.factors || []).forEach(function (f) { fs[f.k] = f.s; });
  var acs = M.acs ? 'Census ACS ' + (M.acs.year - 4) + '-' + M.acs.year : 'Census ACS';
  var tr = '';
  var fb = H.fbi || {};
  tr += row('Shootings within 0.5 mi', sh.status === 'ok' ? sh.count + ' in 12 months' : sh.status === 'nodata' ? 'No data' : 'Not reached',
    sh.status === 'ok' && sh.closest ? 'closest ' + (Math.round(sh.closest.dist * 100) / 100) + ' mi, ' + fmtDate(sh.closest.t) : sh.status === 'nodata' ? 'City publishes no shooting locations' : '', sh.status === 'ok' ? fs.Safety : null,
    sh.status === 'ok' ? e(sh.src.agency) + ', data through ' + fmtDate(sh.through) : '');
  tr += row('Violent crime (city police)', fb.status === 'ok' ? n0(fb.rate) + ' per 100k a year' : 'No data',
    fb.status === 'ok' ? (Math.round(fb.ratio * 10) / 10) + 'x the US (' + n0(fb.us) + ')' : e(fb.why || ''), sh.status !== 'ok' && fb.status === 'ok' ? fs.Safety : null,
    fb.status === 'ok' ? 'FBI, ' + e(fb.agency) + ', ' + fb.months + ' months ' + fmtMonth(fb.from.split('-').reverse().join('-')) + ' to ' + fmtMonth(fb.to.split('-').reverse().join('-')) : 'FBI Crime Data Explorer');
  if (t) {
    tr += row('Median household income', usd(t[1]), st ? 'State ' + usd(st[2]) : '', fs.Income, acs + ', tract ' + e(g.tract));
    tr += row('Poverty rate', pct1(t[6]), st ? 'State ' + pct1(st[7]) : '', fs.Poverty, acs);
    tr += row('Vacant homes', pct1(t[4]), st ? 'State ' + pct1(st[5]) : '', fs.Vacancy, acs);
    tr += row('Owner occupied', pct1(t[5]), st ? 'State ' + pct1(st[6]) : '', fs.Owners, acs);
    tr += row('Unemployment', pct1(t[7]), st ? 'State ' + pct1(st[8]) : '', null, acs);
    tr += row('Median home value (owners say)', usd(t[2]), st ? 'State ' + usd(st[3]) : '', null, acs);
    tr += row('Median rent', usd(t[3]), st ? 'State ' + usd(st[4]) : '', null, acs);
    tr += row('Typical year built', t[8] ? Math.round(t[8]) : '-', st ? 'State ' + Math.round(st[9]) : '', null, acs);
  } else tr += row('Census tract stats', 'No data', 'Tract not found', null, acs);
  if (z.zhvi) tr += row('Typical home value, ZIP', usd(z.zhvi[0]), sgn(z.zhvi[1]) + ' in 1 yr, ' + sgn(z.zhvi[2]) + ' in 3 yrs', fs['Value trend'], 'Zillow ZHVI, ' + fmtMonth(M.zhvi && M.zhvi.month));
  else tr += row('Typical home value, ZIP', 'No data', '', null, 'Zillow ZHVI');
  if (z.zori) tr += row('Typical rent, ZIP', usd(z.zori[0]) + '/mo', sgn(z.zori[1]) + ' in 1 yr', null, 'Zillow ZORI, ' + fmtMonth(M.zori && M.zori.month));
  if (z.rdc) tr += row('Days on market, ZIP', z.rdc[0] != null ? Math.round(z.rdc[0]) + ' days' : '-', (z.rdc[2] != null ? Math.round(z.rdc[2] * 100) + '% cut price, ' : '') + (z.rdc[3] != null ? n0(z.rdc[3]) + ' for sale' : ''), fs['Market speed'], 'Realtor.com, ' + fmtMonth(M.rdc && M.rdc.month) + (z.rdc[7] ? ' (thin data)' : ''));
  else tr += row('Days on market, ZIP', 'No data', '', null, 'Realtor.com');
  var fl = H.flood || {};
  tr += row('Flood zone', fl.status === 'ok' ? (fl.zone ? 'Zone ' + e(fl.zone) : 'None mapped') : 'Not reached', fl.status === 'ok' ? floodText(fl) : e(fl.why || ''), fs.Flood, 'FEMA flood map (NFHL) via Esri Living Atlas');
  if (pop && pop.base && pop.src === 'pep') tr += row('City population trend', sgn(100 * (pop.pop / pop.base - 1)), n0(pop.base) + ' in 2020', fs['Population trend'], 'Census estimates 2020 to ' + (M.pep && M.pep.year));
  h += '<div class="hd-block"><div class="hd-t">The numbers</div><div class="hd-tw"><table class="hd-tb"><thead><tr><th>Factor</th><th>Here</th><th>Compare</th><th>Grade</th><th>Source and date</th></tr></thead><tbody>' + tr + '</tbody></table></div></div>';
  // --- schools ---
  var sc = H.schools || {};
  if (sc.status === 'ok' && sc.list.length) {
    h += '<div class="hd-block"><div class="hd-t">Nearest public schools</div><div class="hd-sch">' + sc.list.map(function (s) {
      return '<div><small>' + s.level + '</small><b>' + e(s.name) + '</b><span>' + (Math.round(s.dist * 10) / 10) + ' mi' + (s.kids ? ', ' + n0(s.kids) + ' students' : '') + (s.ratio ? ', ' + (Math.round(s.ratio * 10) / 10) + ' per teacher' : '') + (s.lunch != null ? ', ' + Math.round(s.lunch) + '% free or reduced lunch' : '') + '</span></div>';
    }).join('') + '</div>' + srcLine('NCES public school data, school year ' + e(sc.list[0].year || '') + '. Closest by straight line; the assigned school can differ. Test-score ratings are not free, so they are not shown.') + '</div>';
  } else if (sc.status === 'error') h += srcLine('Schools: ' + e(sc.why));
  // --- how the grade works ---
  h += '<details class="hd-how"><summary>How the grade works</summary><p>Each factor gets 0 to 100 points, weighted: safety 25 (shootings within half a mile first, then the city violent crime rate vs the US), income vs the state 15, poverty 10, vacancy 10, owner occupancy 10, ZIP home value trend 10, ZIP days on market 10, flood zone 5, city population trend 5. Missing factors are left out, never guessed. A is 80 and up, B 68, C 55, D 42, F below 42.</p>' +
    '<p>' + (G.factors || []).map(function (f) { return e(f.k) + ': ' + f.s + ' (' + e(f.why) + ')'; }).join('<br>') + '</p></details>';
  h += srcLine('Address matched by the Census geocoder: ' + e(g.matched || 'map point') + '. Census tract ' + e(g.tract || '-') + ', ' + e(g.countyName) + '. Checked ' + new Date(H.at).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) + '.');
  el.innerHTML = h;
  var rb = document.getElementById('hdRef'); if (rb) rb.onclick = function () { refresh(L); };
  if (sh.status === 'ok') drawMap(g, sh);
}
function drawMap(g, sh) {
  if (!root.cpLeaf) return;
  root.cpLeaf().then(function () {
    var Lf = root.L, box = document.getElementById('hdMap'); if (!Lf || !box) return;
    if (CUR.map) { try { CUR.map.remove(); } catch (x) {} }
    var m = Lf.map(box, { scrollWheelZoom: false, zoomControl: true }); CUR.map = m;
    var tone = document.documentElement.getAttribute('data-theme') === 'dark' ? 'Dark' : 'Light';
    var esri = 'https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_' + tone + '_Gray_';
    Lf.tileLayer(esri + 'Base/MapServer/tile/{z}/{y}/{x}', { maxZoom: 16, attribution: 'Tiles &copy; Esri, HERE, Garmin, OpenStreetMap' }).addTo(m);
    Lf.tileLayer(esri + 'Reference/MapServer/tile/{z}/{y}/{x}', { maxZoom: 16 }).addTo(m);
    Lf.circle([g.lat, g.lon], { radius: RADIUS_MI * 1609.34, color: '#5B7BD5', weight: 1, fillOpacity: 0.05 }).addTo(m);
    sh.points.forEach(function (p) {
      Lf.circleMarker([p.lat, p.lon], { radius: 5, color: '#C2410C', weight: 1, fillColor: '#FB923C', fillOpacity: 0.85 })
        .bindPopup(fmtDate(p.t) + '<br>' + (Math.round(p.dist * 100) / 100) + ' mi away').addTo(m);
    });
    Lf.circleMarker([g.lat, g.lon], { radius: 7, color: '#1E3A8A', weight: 2, fillColor: '#3B5BDB', fillOpacity: 1 }).bindPopup('This property').addTo(m);
    m.fitBounds(Lf.latLng(g.lat, g.lon).toBounds(RADIUS_MI * 2.3 * 1609.34));
  }).catch(function () {});
}

/* Just the flood zone, from the saved neighborhood check when there is one */
function floodOf(L) {
  var tidy = function (f) { return f && f.status === 'ok' ? { known: true, zone: f.zone || '', sfha: !!f.sfha } : { known: false }; };
  return cacheGet(key(L), TTL_MS).then(function (H) { return H && H.flood ? H : gather(L); }).then(function (H) { return tidy(H.flood); }).catch(function () { return { known: false }; });
}
var API = { people: people, geocode: geocode, floodOf: floodOf, mount: mount, refresh: refresh, gather: gather, gradeOf: gradeOf, dealNotes: dealNotes, shootSummarize: shootSummarize, shootSource: shootSource, fbiSummarize: fbiSummarize, pickAgency: pickAgency, miles: miles, letter: letter, SHOOT: SHOOT };
root.HOOD = API;
if (typeof module !== 'undefined' && module.exports) module.exports = API;
})(typeof window !== 'undefined' ? window : globalThis);
