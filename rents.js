/* Rent for every lead, on the careful side.
   likely = the middle figure for this ZIP and number of beds (Census + Zillow), lowered when the asking price is low for that rent.
   safe   = likely cut so that 9 in 10 of the real rents it was tested on came out at or above it (tests/rents.json).
   When the listing states the home's own lease, the lower of that lease and the likely rent is used, as most DSCR lenders do. Only the turnkey homes that
   pay with nothing but their real lease count it in full, and the page marks them (Leo, Jan 1 2027).
   A multi-family home counts every unit: one unit's safe rent times the number of units.
   A Zillow rent on the lead can only bring the figure down. The numbers live in rent-rates.js (tools/rent). */
(function (root) {
  'use strict';
  var R = root.RENT_RATES || (typeof require === 'function' ? require('./rent-rates.js') : null), CACHE = {}, F = R && R.fit;
  function num(x) { x = +String(x == null ? '' : x).replace(/[$,]/g, ''); return isFinite(x) ? x : 0; }
  function r5(x) { return Math.floor(x / 5) * 5; }
  function area(z3) {
    if (!CACHE[z3]) { var m = {}, a = []; (R.zip[z3] || '').split(' ').forEach(function (s) { if (s) { m[s.slice(0, 2)] = +s.slice(2); a.push(+s.slice(2)); } });
      a.sort(function (x, y) { return x - y; }); CACHE[z3] = { m: m, low: a.length > 3 ? a[Math.floor(a.length / 4)] : 0 }; }
    return CACHE[z3];
  }

  /* ---------- the lease in the listing's own words ---------- */
  var NOW = /\b(?:currently|current|presently|tenant[- ]occupied|tenants?|occupied|leased|lease|in[- ]place|rented|rents? (?:is|for|at))\b/i,
    /* wishes, other homes, part of a home, and anything that is not this home's rent today */
    NOT = /potential|estimat|project|could|would|should|market|average|comparable|comps?\b|similar|area rents|pro ?forma|anticipat|expected|up to|previous|formerly|recently|last rented|had been|\bwas\b|\bwere\b|used to|vacant|available (?:for|as)|portfolio|package|combined|propert(?:y|ies) are|other (?:home|propert)|\bunits?\b|duplex|upstairs|downstairs|basement|\brooms?\b|by the room|per (?:side|room|night|week|sq)|each|both|in-law|\badu\b|apartment|garage|solar|panel|\bhoa\b|\bdues\b|association|\bfees?\b|deposit|mortgage|assum|furnished|short[- ]term|airbnb|tenant'?s? (?:portion|share)|paid by the tenant|voucher portion|lease[- ]option|option to|rent[- ]to[- ]own|land lease|lot rent|list price|asking price|for sale|expansion|raise|increase[ds]? to|\b[NSEW]?\s?side is/i,
    AMT = /\$\s?(\d,\d{3}|\d{3,4})(?![\d,])(?:\.\d\d)?(?!\s?(?:k\b|\/?\s?(?:sq|yr|year)|(?:a|per) (?:year|sq)|annual|yearly))/ig;
  function lease(text) {
    var found = [];
    String(text || '').split(/(?:[.!;](?=\s|$)|\n|\*\*)/).forEach(function (s) {
      var w = s.replace(/\b(?:your|their|his|her|any|every|an? \w+'s)(?: [\w-]+){0,3} portfolios?\b|\bwould (?:make|love|like|prefer|be (?:a|an|the|happy|perfect|great))\b/ig, ''); /* "would make a great addition to your portfolio" says nothing about the rent */
      if (!NOW.test(s) || !/rent|leas|tenant|occupied/i.test(s) || NOT.test(w)) return;
      var m; AMT.lastIndex = 0;
      while ((m = AMT.exec(s))) { var v = num(m[1]), t = s.slice(m.index + m[0].length, m.index + m[0].length + 40); if (v < 400 || v > 9000) continue;
        if (/^\s*(?:(?:in|of) )?(?:gross |annual|yearly|a year|per year)/i.test(t)) continue; found.push({ v: v, s: s.trim() }); }
    });
    if (!found.length) return null;
    found.sort(function (a, b) { return a.v - b.v; });
    if (found[found.length - 1].v > found[0].v * 1.3) return null; /* two different stories: not safe to read */
    return found[0];
  }

  /* ---------- how many units a multi-family home has, from the listing's own words (2 when it does not say) ---------- */
  function units(text) {
    var T = String(text || '').toLowerCase(), m;
    if (/\b(four[\s-]?plex|quad[\s-]?plex|quad\b|4[\s-]?plex|four[\s-]units?|4[\s-]units?|four[\s-]family|4[\s-]family)/.test(T)) return 4;
    if (/\b(tri[\s-]?plex|3[\s-]?plex|three[\s-]units?|3[\s-]units?|three[\s-]family|3[\s-]family)/.test(T)) return 3;
    if ((m = T.match(/\b(\d{1,2})[\s-]units?\b/)) && +m[1] >= 2 && +m[1] <= 12) return +m[1];
    return 2;
  }

  function one(L) {
    if (!R || !L) return null;
    var zip = String(L.ZIP == null ? '' : L.ZIP).replace(/-.*/, '').trim(); if (!/^\d{3,5}$/.test(zip)) return null; while (zip.length < 5) zip = '0' + zip;
    var a = area(zip.slice(0, 3)), lv = a.m[zip.slice(3)], near = !lv; if (near) lv = a.low; if (!lv) return null;
    var multi = /multi|duplex|triplex|fourplex/i.test(L.Type || ''), beds = Math.round(num(L.Beds)), b = Math.min(5, Math.max(1, beds || 3));
    var level = lv * F.beds[b], price = num(L['List Price']) || num(L['Value Est']), raw = level / F.base;
    var t = price ? Math.max(-1.2, Math.min(0, Math.log(Math.max(price, 50000) / (raw * 100)))) : 0;
    var likely = level * Math.exp(F.slope * t), o = { likely: r5(likely), safe: r5(likely * F.safe), near: near, multi: multi, beds: b, bedsKnown: beds > 0, cut: t < -0.05, cheap: price > 0 && price < 50000,
      tested: !near && !multi && price >= 50000 && F.states.indexOf(String(L.State || '').toUpperCase()) >= 0, lease: null, zillow: num(L['Zillow Rent']) || 0 };
    o.use = o.safe; o.from = 'safe';
    if (!multi) { var le = lease(L.Description); if (le && le.v >= likely * .45 && le.v <= likely * 2) { o.lease = le; o.use = Math.min(le.v, o.likely); o.from = 'lease'; } }
    if (o.zillow && !multi && o.zillow < o.use) { o.use = o.zillow; o.from = 'zillow'; }
    return o;
  }

  /* A multi-family home is rented by the unit: the safe rent of one unit (its share of the beds and of the price) times the units.
     n = the number of units when the caller knows it (rental-leads.json, turnkey-leads.json), else it is read from the listing text, which can say up to 12.
     paid = what the home is rented for today, when someone read that in its listing (turnkey-leads.json). It counts like any lease.
     rented = how many of the units pay that together, when it is not all of them. The other units count the safe rent.
     each = the careful rent of one unit, when it was worked out before from buildings with known rents (turnkey-leads.json). It counts instead of this ZIP's safe rent, and
     the middle figure is 7% above it.
     whole = count that lease in full, also above the likely rent (turnkey-leads.json). Then over = the rent that would count without this, for the mark on the page. */
  function of(L, n, paid, rented, each, whole) {
    var o = one(L); if (!o) return o; paid = num(paid); rented = Math.round(num(rented));
    function count(usual, rest) { var low = Math.min(paid, usual) + rest; o.use = low; o.from = 'lease'; if (whole && paid > usual) { o.use = paid + rest; o.over = low; } return o; }
    function leased() { if (!(paid > 0) || o.lease && !whole) return o; o.lease = { v: paid, s: '' }; return count(o.likely, 0); }
    if (!o.multi) return leased();
    var beds = Math.round(num(L.Beds)), price = num(L['List Price']) || num(L['Value Est']);
    n = Math.round(num(n)) || units(L.Description); if (!(n >= 2 && (n <= 12 || n <= 99 && price >= 10000 * n))) n = 2; /* over 12 units only at a price that can be one of a building */
    var u = one({ ZIP: L.ZIP, State: L.State, Type: 'single_family', Beds: Math.max(1, Math.round((beds || n * 2) / n)), 'List Price': price / n });
    if (!u) return o;
    each = Math.min(r5(num(each)), u.likely); if (each > 0) { u.safe = each; o.known = true; if (!(paid > 0)) u.likely = Math.min(u.likely, r5(each * 1.07)); }
    o.units = n; o.unitBeds = u.beds; o.unitSafe = u.safe; o.likely = u.likely * n; o.safe = u.safe * n; o.cut = u.cut; o.cheap = u.cheap; o.use = o.safe; o.from = 'safe';
    if (!(paid > 0 && rented > 0 && rented < n)) return leased();
    o.lease = { v: paid, s: '', n: rented }; return count(u.likely * rented, u.safe * (n - rented));
  }
  root.RENTS = { of: of, lease: lease, units: units, rates: R };
  if (typeof module !== 'undefined' && module.exports) module.exports = root.RENTS;
})(typeof window !== 'undefined' ? window : globalThis);
