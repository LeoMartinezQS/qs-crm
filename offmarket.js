/* Homes that are NOT listed for sale, for two cash buyers, Chris and Frank (Leo, Dec 25 2026: "I want Off-Market but always point out
   the ones that would have the higher signals of sellings"). The bot's owner_leads.py picks them from free public records and sends them
   in the feed as lead type O: no list price and no agent, Best Strategy = who the home fits, Cash Score = how strong the signs of selling
   are, Reason = the signs in words, MAO = the most we can pay the owner, Description = one fact after another with " | " between them.
   owner-leads.json has what the lead list does not carry: c and f = the most we can pay for Chris and for Frank, v = worth as it stands,
   g = the top signs. This repository is public, so that file holds ids, numbers and codes, never a name or an address. */
(function () {
  'use strict';
  var FEE = 5000, SHARE = .7, FRANK = 50000, STRONG = 70, X = { leads: {} };
  var SIGN = { lender: 'lender has filed', taxes: 'unpaid taxes', presale: 'asked for a pre-sale inspection', deceased: 'owner deceased', estate: 'estate or heirs', inherited: 'inherited', empty: 'empty', away: 'owner out of state', fines: 'unpaid city fines', tickets: 'city tickets', fire: 'fire', elsewhere: 'owner elsewhere', several: 'owner has several homes', 'long': 'owned a long time', company: 'company owner', recent: 'bought recently', violation: 'city housing violation', contact: 'contact on record' };
  var ABOUT = {
    Chris: 'Cash, as-is, any condition, and he can close in 30 days. Get the signed agreement with the owner first, then send him the address, the value with sold homes, the repairs, the price and the terms. He also takes creative deals when everything he pays to get in is 20% of the price or less and it makes 20% cash on cash.',
    Frank: 'Cash, single homes in seven Detroit ZIPs. He pays $50,000 at most.'
  };
  function is(l) { return !!l && l.Tier === 'O'; }
  function buyers(l) { return is(l) ? String(l['Best Strategy'] || '').split(' and ').filter(function (x) { return ABOUT[x]; }) : []; }
  function fits(l, who) { return buyers(l).indexOf(who) >= 0; }
  function strong(l) { return is(l) && +l['Cash Score'] >= STRONG; }
  /* They stay out of the other lists until a buyer's box, this lead type or this listing status is picked, or the lead is being worked. */
  function hidden(l) { var f = S.f; return is(l) && isFresh(l) && !(f.chris || f.frank || f.tier === 'O' || f.ls === 'Not listed' || f.q); }
  /* A buyer's box shows "Not listed for sale", and taking the last one off goes back to active listings. */
  function sync(f) {
    var on = f.chris || f.frank || f.tier === 'O';
    if (on && f.ls && f.ls !== 'Not listed') f.ls = 'Not listed';
    if (!on) { f.strong = false; if (f.ls === 'Not listed') f.ls = 'Active'; }
  }

  /* ---------- the lead list ---------- */
  /* The most we can pay the owner: for the buyer whose box is ticked, else for the one that lets us pay more. */
  function top(l) {
    var x = X.leads[l['Lead ID']] || {}, f = S.f || {};
    if (f.chris && !f.frank && x.c) return x.c; if (f.frank && !f.chris && x.f) return x.f;
    return Math.max(x.c || 0, x.f || 0) || +l.MAO || 0;
  }
  function price(l) { var t = top(l); return t ? '<b title="The most we can pay the owner, with our ' + money(FEE) + ' fee already taken off">' + money(t) + '</b><div class="city">our top price</div>' : ''; }
  function value(l) { var x = X.leads[l['Lead ID']]; return '<span title="What it should sell for once fixed up, an estimate">' + money(l['Value Est']) + '</span>' + (x && x.v ? '<div class="city">' + money(x.v) + ' as it stands</div>' : ''); }
  function tags(l) { var g = ((X.leads[l['Lead ID']] || {}).g || []).map(function (k) { return SIGN[k]; }).filter(Boolean).join(', '); return g ? '<div class="city om-t">' + esc(g.charAt(0).toUpperCase() + g.slice(1)) + '</div>' : ''; }

  /* ---------- the lead page ---------- */
  function facts(L) { var o = {}; String(L.Description || '').split(' | ').forEach(function (x) { var i = x.indexOf(': '), k = x.slice(0, i); if (i > 0) (o[k] = o[k] || []).push(x.slice(i + 2)); }); return o; }
  function one(f, k) { return (f[k] || [''])[0]; }
  function signs(L) { var m = String(L.Reason || '').match(/Signs: ([\s\S]*?)\.?$/); return m ? m[1].split('; ') : []; }
  function now(L) { return Math.round(((+L['Value Low'] || 0) + (+L['Value High'] || 0)) / 2); }
  function list(a) { return '<ul class="om-w">' + a.map(function (x) { return '<li>' + esc(x) + '</li>'; }).join('') + '</ul>'; }
  /* What each buyer lets us pay the owner, the same way owner_leads.py works it out. */
  function deals(L) {
    return buyers(L).map(function (w) { return { who: w, top: w === 'Frank' ? FRANK - FEE : Math.floor((+L['Value Est'] * SHARE - (+L['Repair Est'] || 0) - FEE + 1e-6) / 100) * 100 }; });
  }
  function best(L) { return +L.MAO || Math.max.apply(null, [0].concat(deals(L).map(function (d) { return d.top; }))); }
  function head(L) { return '<div>Our top price <b>' + money(best(L)) + '</b></div><div>Worth now <b>' + money(now(L)) + '</b></div><div>Fixed up <b>' + money(L['Value Est']) + '</b></div>'; }
  /* What to settle before a price is agreed: the notes on the lead, then what the signs themselves call for. */
  function checks(L, f) {
    var all = signs(L).join(' '), fine = all.match(/\$[\d,]+(?= in unpaid city fines)/), a = (f['Check first'] || []).slice(), most = money(best(L));
    if (/lender has filed/i.test(all)) a.push('A lender has filed, so ask what is still owed. If it is more than ' + most + ', the sale cannot pay the loan off and there is no deal');
    if (one(f, 'Look for the family of') || /(lists|marks) the owner as (an estate|heirs|deceased|a personal representative)/.test(all)) a.push('The owner has died. Ask who can sign: the person the probate court named, or all the heirs');
    if (fine) a.push('The city is owed ' + fine[0] + ' in fines. Agree on who pays it before anyone signs');
    return a;
  }
  function why(L) {
    var f = facts(L), c = checks(L, f), s = +L['Cash Score'] || 0, t = s >= STRONG ? ['good', 'Strongest signs'] : s >= 58 ? ['new', 'Strong signs'] : ['off', 'Some signs'];
    return '<h4>Why the owner may sell<span class="tag ' + t[0] + '" title="The score adds up the signs on public record. It is not a promise that the owner will sell.">' + t[1] + ', ' + s + ' of 100</span></h4>' + list(signs(L)) +
      (c.length ? '<div class="why warn om-c"><b>Check first</b></div>' + list(c) : '') +
      '<div class="kv">' + kv('Beds', L.Beds) + kv('Baths', L.Baths) + kv('Sq ft', L.SqFt ? Number(L.SqFt).toLocaleString() : '') + kv('Year built', L['Year Built']) +
      kv('Last recorded sale', L['Last Sold Date'] ? L['Last Sold Date'] + (L['Last Sold Price'] ? ' for ' + money(L['Last Sold Price']) : '') : '') + kv('People within 5 miles', one(f, 'People within 5 miles')) + '</div>' +
      '<p class="city om-s">Source: ' + esc(one(f, 'Source')) + '.</p>';
  }
  function numbers(L) {
    var f = facts(L), n = now(L), near = f['Sold nearby'] || [];
    return deals(L).map(function (d) {
      return '<div class="sec"' + (d.who === buyers(L)[0] ? ' id="omSec"' : '') + '><h4>' + d.who + '\'s buy box</h4><div class="kv">' +
        (d.who === 'Chris' ? kv('Fixed-up value', money(L['Value Est'])) + kv('70% of it', money(Math.round(+L['Value Est'] * SHARE))) + kv('Repairs, our guess', '-' + money(L['Repair Est'] || 0)) : kv('His maximum', money(FRANK))) +
        kv('Our fee', '-' + money(FEE)) + kv('Most we can pay the owner', money(d.top)) + (n ? kv('Next to today\'s value', Math.round(d.top / n * 100) + '% of ' + money(n)) : '') + '</div><p class="city om-s">' + ABOUT[d.who] + '</p></div>';
    }).join('') + '<div class="sec"><h4>Sold nearby</h4>' + (near.length ? list(near) : '<p>No close match is on record.</p>') +
      '<p class="city om-s">How sure we are of the value: ' + esc(one(f, 'How sure')) + '. The repairs are a guess until someone walks the house.</p></div>';
  }
  /* People-search pages for the add-on that saves numbers to the lead, with the same addresses the bot's owners.py writes. */
  function slug(s) { return String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, ''); }
  function people(L, name, city, st) {
    var w = String(name || '').split(' '), a = w[0], b = w[w.length - 1], tag = '#qslead=' + L['Lead ID']; if (w.length < 2 || !city || !st) return {};
    return { cbc: 'https://www.cyberbackgroundchecks.com/people/' + slug(a) + '-' + slug(b) + '/' + st.toLowerCase() + '/' + slug(city) + tag, tps: 'https://www.truepeoplesearch.com/results?name=' + encodeURIComponent(a + ' ' + b) + '&citystatezip=' + encodeURIComponent(city + ', ' + st) + tag };
  }
  var FIRM = /\b(llc|inc|corp|co|lp|llp|lllp|ltd|company|properties|property|investments?|holdings?|group|homes|realty|enterprises|solutions|landscaping|furniture|fund)\b/i;
  /* Until the owner finder has read these homes, the public record behind the list fills in the owner box. */
  function owner(L, o) {
    o = o || {}; if (!is(L)) return o;
    var f = facts(L), late = one(f, 'Look for the family of'), mail = one(f, 'Mail'), m = mail.match(/^(.+), ([^,]+), ([A-Z]{2})(?: (\d{5}))?$/) || [], who = one(f, 'Person to look up'), name = one(f, 'Owner on record'), box = /^(p\.? ?o\.? box|c\/o)\b/i.test(m[1] || '');
    var home = people(L, who, L.City, L.State), far = m[2] && slug(m[1]) !== slug(L.Address) ? people(L, who, m[2], m[3]) : {}, kin = people(L, late, L.City, L.State), trust = /\btrust\b/i.test(name);
    var seen = { link_mail: m[1] && !box ? 'https://www.truepeoplesearch.com/resultaddress?streetaddress=' + encodeURIComponent(m[1]) + '&citystatezip=' + encodeURIComponent((m[2] + ', ' + m[3] + ' ' + (m[4] || '')).trim()) + '#qslead=' + L['Lead ID'] : '' };
    seen.link_kin = kin.cbc; seen.link_kin_tps = kin.tps;
    if (!who && !late && !trust) seen.link_entity = L.State === 'MI' ? 'https://www.michigan.gov/corpentitysearch' : L.State === 'FL' ? 'https://search.sunbiz.org/Inquiry/CorporationSearch/ByName' : 'https://opencorporates.com/companies?q=' + encodeURIComponent(name);
    if (o.owner_name || o.manual_owner) return Object.assign(seen, o);
    return Object.assign(seen, { owner_name: name, mailing_address: mail, absentee: far.cbc ? 'yes' : '', owner_type: late ? 'estate' : trust ? 'trust' : who && !FIRM.test(name) ? 'person' : 'business',
      entity_people: who && FIRM.test(name) ? who : '', entity_source: one(f, 'Name source') || 'named on the same record', owner_source: 'the public record behind this lead', link_cbc: home.cbc, link_tps: home.tps, link_cbc_mailing: far.cbc, link_tps_mailing: far.tps }, o.link_assessor ? { link_assessor: o.link_assessor } : {});
  }
  /* The rest of what the record says about the owner, with the owner's other homes on this list. */
  function more(L) {
    if (!is(L)) return ''; var f = facts(L), also = one(f, 'Same mailing address on this list').split(', ').filter(Boolean);
    return '<div class="kv om-k">' + ['Second name on record', 'Contact on record', 'Person to look up', 'Look for the family of', 'Parcel'].map(function (k) { return one(f, k) ? kv(k, one(f, k)) : ''; }).join('') + '</div>' +
      (also.length ? '<p class="om-s">The same mailing address is on ' + also.map(function (a) { var l = (S.allLeads || []).filter(function (x) { return is(x) && x.Address === a; })[0]; return l ? '<a href="#/lead/' + esc(l['Lead ID']) + '">' + esc(a) + '</a>' : esc(a); }).join(', ') + '. One call could cover them all.</p>' : '');
  }
  /* What to do next when there is no agent: find the owner's number, call, agree on a price, write the contract, then send it to the buyer. */
  function next(L, step, call, days) {
    var f = facts(L), who = one(f, 'Person to look up'), late = one(f, 'Look for the family of'), n = now(L), most = money(best(L)), low = n && n < best(L), ask = ' and ask if they would sell. ' + (low ? 'It is worth about ' + money(n) + ' as it stands, so start below that and go' : 'Go') + ' no higher than ' + most + '.', pass = [['Pass', 'dead']], run = step === 'house' ? [['Run the numbers', 'numbers']] : [], paper = [['Write the contract', 'contract']];
    if (isDue(L)) return { t: (L['Follow Up'] && L['Follow Up'] < S.today ? 'Follow-up was due ' + dayName(L['Follow Up']) : 'Follow-up is due today') + '. Call the owner, then set the next date.', b: call.concat(days) };
    if (L['Follow Up']) return { t: 'Nothing to do until ' + dayName(L['Follow Up']) + '. It will show under Follow-ups that day.', b: [['Next lead', 'next']].concat(call) };
    if (offerOut(L)) return { t: 'The owner has a price from you. If they agree, write the contract. If not, when should you follow up?', b: paper.concat(days) };
    if (L.Status === 'Contacted Agent') return { t: 'You have talked to the owner. If they agree to ' + most + ' or less, write the contract.', b: paper.concat(days, pass) };
    if (!call.length) return { t: (who ? 'Find a number for ' + who : late ? 'The owner has died. Find a number for the family' : 'A company or trust owns it. Find who runs it') + ', then call' + ask, b: [['Find the phone', 'phone']].concat(run, pass) };
    return { t: 'Call the owner' + ask, b: call.concat(run, pass) };
  }
  function signed(L, t) { var b = buyers(L); return b.length ? t.replace('Now find the end buyer.', 'Now send it to ' + b.join(' or ') + '.') : t; }
  /* The seller's name goes in a contract by itself only when one living person or one company holds the home. A company is the seller under its own name,
     whoever signs for it. An estate signs through whoever can act for it. */
  function contract(L) {
    if (!is(L)) return {}; var f = facts(L), name = one(f, 'Owner on record'), who = one(f, 'Person to look up'), d = { parcel: one(f, 'Parcel') };
    var firm = /\b(llc|inc|corp|lp|llp|lllp)\b/i.test(name);
    if ((!firm && /\b(estate|heirs?|deceased|dec|representative|agent|executor)\b/i.test(name)) || /[&;]/.test(name) || f['Second name on record']) return d;
    d.seller = firm ? name : /,/.test(name) && who ? who : /\btrust\b/i.test(name) ? name : ''; return d;
  }
  /* The first name for a text to the owner: only when one living person owns the home. */
  function first(L) { var f = facts(L), n = one(f, 'Person to look up').split(' ')[0]; return n.length > 1 && !one(f, 'Look for the family of') && !f['Second name on record'] && !FIRM.test(one(f, 'Owner on record')) ? n[0].toUpperCase() + n.slice(1).toLowerCase() : ''; }
  function load(then) { return fetch('owner-leads.json?d=' + new Date().toISOString().slice(0, 13)).then(function (r) { return r.ok ? r.json() : {}; }).then(function (j) { X.leads = j.leads || {}; then(j); }).catch(function () {}); }
  window.OFFM = { is: is, fact: function (L, k) { return one(facts(L), k); }, first: first, people: people, fits: fits, strong: strong, hidden: hidden, sync: sync, top: top, price: price, value: value, tags: tags, head: head, why: why, numbers: numbers, owner: owner, more: more, next: next, signed: signed, contract: contract, load: load, state: X };
})();
