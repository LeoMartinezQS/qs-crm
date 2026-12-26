/* What the seller likely owes and what is left for them (equity = what the home is worth now minus the debt).
   No free record gives today's balance on a loan, so the answer is a range with how sure it is, and it says what is on record and what is worked out.
   In order: 1) a payoff amount the seller or agent gave, typed in by Leo; 2) a loan on record, found when the lead was researched;
   3) what the listing says; 4) worked out from the last sale, who owns it and whether a loan company gets the tax bill.
   Nothing found is never read as "nothing owed". */
(function (root) {
  'use strict';
  function num(x) { if (x === null || x === undefined || x === '') return null; x = +String(x).replace(/[$,]/g, ''); return isFinite(x) ? x : null; }
  function money(n) { return '$' + Math.round(n).toLocaleString('en-US'); }
  function day(iso) { var m = /^(\d{4})-(\d\d)-(\d\d)/.exec(iso || ''); return m ? 'Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec'.split(' ')[m[2] - 1] + ' ' + +m[3] + ', ' + m[1] : ''; }
  function k1(n) { return Math.round(n / 1000) * 1000; }

  /* US home prices (FHFA all-transactions index, first quarter) and the average 30-year mortgage rate (Freddie Mac), both from 1985. Add one number to each every year. */
  var HPI = [124.86, 132.73, 142.48, 149.61, 157.46, 165.26, 167.71, 172.83, 175.71, 181.42, 184.04, 193.56, 197.87, 207.94, 217.5, 230.12, 247.78, 262.71, 279.72, 300.28, 333.68, 368.59, 380.68, 372.2, 350.69, 326.12, 314.96, 309.85, 316.54, 331.15, 349.01, 365.87, 384.94, 408.53, 427.28, 449.03, 483.12, 576.84, 619.91, 657.59, 688.12, 711.92];
  var RATE = [12.4, 10.2, 10.2, 10.3, 10.3, 10.1, 9.2, 8.4, 7.3, 8.4, 7.9, 7.8, 7.6, 6.9, 7.4, 8.1, 7, 6.5, 5.8, 5.8, 5.9, 6.4, 6.3, 6, 5, 4.7, 4.4, 3.7, 4, 4.2, 3.9, 3.7, 4, 4.5, 3.9, 3.1, 3, 5.3, 6.8, 6.7, 6.6, 6.6];
  function at(list, y) { return list[Math.max(0, Math.min(list.length - 1, Math.floor(y) - 1985))]; }

  /* How often a loan company gets the tax bill, by price paid (under $50K, $50K to $100K, above) and years since the sale (under 3, 8, 15, 25, more).
     Counted Dec 23, 2026 on 17,100 houses in Cuyahoga County, OH. The first years are read from sales 1 to 3 years old, because the list runs months behind. */
  var SEEN = { person: [[.15, .30, .23, .35, .31], [.62, .80, .80, .73, .43], [.86, .88, .81, .67, .43]], firm: [[.23, .24, .11, .11, .11], [.51, .41, .23, .23, .23], [.58, .37, .19, .16, .16]] };
  /* Not every loan pays the taxes through the lender: assumed 92% for people and 65% for companies */
  var ESCROW = { person: .92, firm: .65 };

  function left(loan, y0, now) { /* what remains of a 30-year loan taken in year y0 */
    var i = at(RATE, y0) / 1200, n = Math.round((now - y0) * 12); if (n <= 0) return loan; if (n >= 360) return 0;
    return loan * (Math.pow(1 + i, 360) - Math.pow(1 + i, n)) / (Math.pow(1 + i, 360) - 1);
  }
  function yearOf(iso) { return +iso.slice(0, 4) + (+iso.slice(5, 7) - 1) / 12; }

  /* What the home is worth as it stands. The scan's value on wholesale and rental leads is the price after repairs, so the estimate range wins when the value sits above it. */
  function worthOf(L, rec) {
    var v = num(L['Value Est']), lo = num(L['Value Low']), hi = num(L['Value High']), ask = num(L['List Price']) || 0, c = rec && (rec.val || rec.sev * 2) || 0;
    if (lo > 0 && hi >= lo) return v >= lo && v <= hi ? { v: v, how: 'the value estimate' } : { v: Math.round((lo + hi) / 2), how: 'the middle of the as-is estimate, ' + money(lo) + ' to ' + money(hi) };
    if (v > 0) return { v: v, how: 'the value estimate' };
    if (ask > 0) return { v: ask, how: 'the asking price' };
    return c > 0 ? { v: c, how: 'the county\'s value' } : null;
  }

  /* A loan written down when the lead was researched by hand ("Seller owes: $228,352 loan ...") */
  function noted(L) {
    var m = /Seller owes:\s*(?:Only loan shown is )?\$([\d,]+)\s+(loan|mortgage|credit line)\b([^.]*)/i.exec(String(L.Reason || '')); if (!m) return null;
    var d = /(\d{1,2})\/(?:\d{1,2}\/)?((?:19|20)\d\d)/.exec(m[3]); return { amt: num(m[1]), line: /credit/i.test(m[2]), y: d ? +d[2] + (+d[1] - 1) / 12 : null, when: d ? d[0] : '' };
  }
  function said(L) {
    var t = String(L.Description || L.Text || L['Listing Text'] || ''), m;
    if (/\b(?:owned|home is|house is|property is|currently)\s+free (?:and|&) clear\b|\bno (?:existing )?mortgage on (?:the )?(?:home|property|house)\b/i.test(t)) return { clear: true };
    m = /\b(?:loan|mortgage|payoff)(?: balance| amount)?(?: is| of|:)?(?: about| around| approximately| approx\.?)?\s*\$\s?(\d{2,3},\d{3})\b/i.exec(t); if (m && /balance|payoff|assum/i.test(t.slice(Math.max(0, m.index - 60), m.index + m[0].length))) return { amt: num(m[1]) };
    if (/\bassumable\b/i.test(t) && !/\b(?:not|non|no)[ -]+assumable\b/i.test(t)) return { loan: true };
    return null;
  }

  /* The newest sale we know of. County first; the listing site's own date is often an older owner's. */
  function lastSale(L, rec, worth, now) {
    var d = rec && rec.deed || {}, rs = String(L['Last Sold Date'] || '').slice(0, 10), rp = num(L['Last Sold Price']) || 0, o = { own: d.own || '', lender: d.lender };
    if (!/^\d{4}-\d\d-\d\d$/.test(rs)) rs = '';
    if (d.sold && (!rs || Date.parse(d.sold) > Date.parse(rs) - 90 * 864e5)) { o.date = d.sold; o.paid = d.paid || 0; o.src = 'county'; if (!(o.paid >= 1000)) { if (d.before && d.beforePaid >= 1000) { o.before = d.before; o.beforePaid = d.beforePaid; } else if (rs && rp >= 1000) { o.before = rs; o.beforePaid = rp; } } }
    else if (rs) { o.date = rs; o.paid = rp; o.src = 'listing'; }
    /* "Same day" from both: the listing site sometimes has the price the county leaves out */
    if (o.src === 'county' && !(o.paid >= 1000) && rs && rp >= 1000 && Math.abs(Date.parse(rs) - Date.parse(o.date)) < 90 * 864e5) { o.paid = rp; delete o.before; }
    if (o.date && o.paid > 0) { var then = worth * at(HPI, yearOf(o.date)) / at(HPI, now); if (o.paid > Math.max(3 * worth, 4 * then)) { o.pack = o.paid; o.paid = 0; } }
    /* The listing site misses later sales. Checked Dec 23, 2026 on 227 leads against five counties: a newer sale or transfer was missing on 87% of the sales
       over 12 years old, 31% at 5 to 12, 17% at 2 to 5 and none under 2. The oldest ones are not used, the others are weighed with that doubt. */
    if (o.src === 'listing') { var age = now - yearOf(o.date); if (age >= 12) { o.old = o.date; o.date = ''; o.paid = 0; } else o.stale = age < 2 ? 0 : age < 5 ? .17 : .31; }
    return o;
  }

  function loanOdds(own, paid, age, lender) {
    var g = own === 'firm' ? 'firm' : 'person', seen = SEEN[g][paid < 5e4 ? 0 : paid < 1e5 ? 1 : 2][age < 3 ? 0 : age < 8 ? 1 : age < 15 ? 2 : age < 25 ? 3 : 4], p = Math.min(.95, seen / ESCROW[g]);
    if (lender === true) return .99;
    if (lender === false && age > 1) p = p * (1 - ESCROW[g]) / (1 - p * ESCROW[g]);
    return p;
  }
  /* Every way the debt could look, each with a weight: [[amount, weight]] */
  function ways(s, worth, now, foreclosing) {
    var out = [], firm = s.own === 'firm', then = function (y) { return worth * at(HPI, y) / at(HPI, now); };
    function add(d, w) { out.push([Math.max(0, d), w]); }
    function later(from, w) { [.2, .5, .8].forEach(function (f) { var y = from + (now - from) * f; [[.5, .3], [.65, .35], [.75, .35]].forEach(function (l) { add(left(then(y) * l[0], y, now), w / 3 * l[1]); }); }); }
    var d = s.date ? yearOf(s.date) : null, known = s.paid >= 1000, y = known ? d : s.before ? yearOf(s.before) : null, paid = known ? s.paid : s.beforePaid || 0, p;
    if (y !== null) {
      p = loanOdds(s.own, paid, now - y, s.lender); if (!known) p *= s.lender === true ? 1 : .85; if (foreclosing) p = Math.max(p, .93);
      /* A home bought cheap and fixed up is often borrowed against again at its new value */
      var again = Math.min(.65, (firm ? .35 : .22) + (worth > 2 * paid ? .25 : 0) + (known ? 0 : .15)) * (now - y < 1 ? .4 : 1);
      add(0, 1 - p); (firm ? [[.7, .4], [.75, .3], [.8, .3]] : [[.8, .35], [.9, .3], [.965, .35]]).forEach(function (l) { add(left(paid * l[0], y, now), p * (1 - again) * l[1]); });
      later(y, p * again);
      if (s.stale) out = out.map(function (x) { return [x[0], x[1] * (1 - s.stale)]; }).concat(ways({ own: s.own, lender: s.lender }, worth, now, foreclosing).map(function (x) { return [x[0], x[1] * s.stale]; }));
    } else {
      p = s.lender === true ? .99 : s.lender === false ? .3 : foreclosing ? .93 : .61; /* 39% of US owner homes have no mortgage (Census 2020 to 2024) */
      add(0, 1 - p); if (d !== null) { [[.5, .3], [.65, .35], [.75, .35]].forEach(function (l) { add(left(then(d) * l[0], d, now), p * .6 * l[1]); }); later(d, p * .4); } else later(now - 12, p);
    }
    return out;
  }
  function at100(list, q) { var a = list.slice().sort(function (x, y) { return x[0] - y[0]; }), t = a.reduce(function (s, x) { return s + x[1]; }, 0), c = 0; for (var i = 0; i < a.length; i++) { c += a[i][1]; if (c >= q * t - 1e-9) return a[i][0]; } return a.length ? a[a.length - 1][0] : 0; }

  /* rec = the county record from costs.js (or null), typed = the payoff Leo typed in */
  function of(L, rec, typed, when) {
    var w = worthOf(L, rec); if (!w) return null;
    var now = when || new Date().getFullYear() + new Date().getMonth() / 12, ask = num(L['List Price']) || 0, line = ask > 0 ? Math.min(ask, w.v) : w.v, half = line / 2, facts = [], s = lastSale(L, rec, w.v, now), n = noted(L), t = said(L);
    var o = { worth: w.v, how: w.how, ask: ask, line: line, facts: facts, sale: s }, county = rec && rec.src || 'County record', page = rec && rec.page || '', list, bank = s.own === 'bank';
    function fact(name, tag, text, ok, src) { facts.push({ name: name, tag: tag, text: text, ok: ok === undefined ? null : ok, url: src ? page : '', src: src ? county : '' }); }
    var foreclosing = L.Tier === 'A' || /pre-foreclosure|lis pendens|lender has filed/i.test(String(L.Reason || ''));

    if (typed !== null && typed !== undefined && typed !== '' && isFinite(+typed) && +typed >= 0) { list = [[+typed, 1]]; o.kind = 'typed'; fact('Loan', 'Payoff given', money(+typed) + ' is the payoff you typed in.', true); }
    else if (n) {
      o.kind = 'record'; var bal = n.line ? n.amt : n.y ? left(n.amt, n.y, now) : n.amt;
      /* Most likely this loan, paid down on schedule; it may have been paid off, or another taken since */
      list = [[0, .08], [bal, .62], [n.line ? n.amt * .5 : bal * .95, .1], [n.amt, .15], [Math.max(n.amt * 1.3, w.v * .7), .05]];
      fact('Loan', 'On record', 'A ' + money(n.amt) + (n.line ? ' credit line' : ' loan') + (n.when ? ' from ' + n.when : '') + ' was found when this lead was researched. That is the amount borrowed, not what is left today.', true);
    } else if (t && t.amt) { o.kind = 'listing'; list = [[t.amt, .9], [t.amt * 1.2, .1]]; fact('Loan', 'In the listing', 'The listing gives a loan of about ' + money(t.amt) + '.', true); }
    else if (t && t.clear) { o.kind = 'listing'; list = [[0, .92], [w.v * .3, .08]]; fact('Loan', 'In the listing', 'The listing says the home is owned free and clear.', true); }
    else if (bank) { o.kind = 'bank'; list = [[0, .97], [w.v * .5, .03]]; fact('Loan', 'Bank owned', 'A bank or government agency owns it, so there is no homeowner loan to pay off.', true, 1); }
    else { if (t && t.loan) s.lender = true; o.kind = 'worked'; list = ways(s, w.v, now, foreclosing);
      if (t && t.loan) fact('Loan', 'In the listing', 'The listing says the loan can be taken over, so there is one. It does not give the amount.', false);
      else if (s.lender === true) fact('Loan', 'There is one', 'The county sends the tax bill to a loan company, so the home has a loan. The amount is not in a free record.', false, 1);
      else if (s.lender === false) fact('Loan', 'No loan company', 'No loan company gets the tax bill. That makes a normal mortgage less likely, but private and investor loans do not show there.', null, 1);
      else fact('Loan', 'Not found', 'No free record the CRM can read shows a loan on this home. That does not mean nothing is owed.');
      if (foreclosing) fact('Foreclosure', 'Behind', 'The lead is marked pre-foreclosure, so a loan is very likely, and missed payments and fees come on top of it.', false);
    }
    if (bank) { /* how the bank got it says nothing about debt */ }
    else if (s.pack) fact('Last sale', 'Package deal', 'Sold on ' + day(s.date) + ' for ' + money(s.pack) + ', far more than this home, so several homes were sold together. One loan may cover all of them.', null, s.src === 'county');
    else if (s.date && s.paid >= 1000) fact('Last sale', money(s.paid), 'Bought on ' + day(s.date) + ' for ' + money(s.paid) + (s.src === 'county' ? '.' : ', from the Realtor.com record. A newer sale can be missing there.'), null, s.src === 'county');
    else if (s.date) fact('Last transfer', 'No price', 'Changed names on ' + day(s.date) + ' with no price on record, often within a family or into the owner\'s company.' + (s.before ? ' Before that it sold on ' + day(s.before) + ' for ' + money(s.beforePaid) + ', and that loan may still be there.' : ''), null, s.src === 'county');
    else if (s.old) fact('Last sale', 'Too old to use', 'The only sale the CRM can see is from ' + s.old.slice(0, 4) + '. ' + (s.own === 'firm' ? 'A company owns the home now, so a later sale is missing.' : 'Sales that old usually turn out to have a newer one after them.'));
    else fact('Last sale', 'Not found', 'No sale date is on record, so when they bought and for how much is not known.');
    if (s.own === 'firm') fact('Owner', 'A company', 'Company loans often cover several homes and rarely show in free records.', null, 1);
    if (rec && rec.back > 0) fact('Back taxes', money(rec.back), 'Owed on top of any loan, and paid from the seller\'s money at closing.', false, 1);

    var back = rec && rec.back > 0 && o.kind !== 'typed' ? rec.back : 0;
    list = list.map(function (x) { return [x[0] + back, x[1]]; });
    o.lo = at100(list, .1); o.mid = at100(list, .5); o.hi = at100(list, .9);
    var tot = list.reduce(function (a, x) { return a + x[1]; }, 0), pHalf = list.reduce(function (a, x) { return a + (x[0] <= half ? x[1] : 0); }, 0) / tot;
    o.exact = o.kind === 'typed';
    if (!o.exact) { o.lo = k1(o.lo); o.mid = k1(o.mid); o.hi = k1(o.hi); }
    /* With no purchase to work from there is no middle figure worth showing */
    o.blind = o.kind === 'worked' && !(s.paid >= 1000) && !s.before;
    o.eqLo = w.v - o.hi; o.eqHi = w.v - o.lo; if (!o.exact) { o.eqLo = k1(o.eqLo); o.eqHi = k1(o.eqHi); } o.half = half; o.odds = pHalf;
    o.sure = o.exact ? 100 : Math.min(o.kind !== 'worked' ? 95 : o.blind ? 60 : s.src === 'listing' ? 80 : 85, Math.round(Math.max(pHalf, 1 - pHalf) * 20) * 5);
    o.answer = o.exact ? (pHalf ? 'yes' : 'no') : o.sure < 65 ? 'unknown' : pHalf > .5 ? 'yes' : 'no';
    return o;
  }
  root.EQUITY = { of: of, ways: ways, left: left, worthOf: worthOf, lastSale: lastSale, noted: noted, said: said, loanOdds: loanOdds };
  if (typeof module !== 'undefined' && module.exports) module.exports = root.EQUITY;
})(typeof window !== 'undefined' ? window : globalThis);
