/* Taxes and insurance for every lead, worked out for a buyer AFTER the sale (not the seller's bill).
   Tax:  1) the home's own county record, looked up live (free public map services), times the official rate;
         2) if the county has no open record, the official local rate times the home's value;
         3) if there is no local rate on file, the county or state average.
         A bill typed in by Leo always wins.
   Insurance is an estimate until there is a real quote. The rates live in cost-rates.js. */
(function (root) {
  'use strict';
  var R = root.COST_RATES || (typeof require === 'function' ? require('./cost-rates.js') : {});
  var P = root.TAX_PLACES || (typeof require === 'function' ? require('./tax-places.js') : {});
  function num(x) { if (x === null || x === undefined || x === '') return null; x = +String(x).replace(/[$,]/g, ''); return isFinite(x) ? x : null; }
  function up(s) { return String(s == null ? '' : s).toUpperCase().replace(/[.,'\u2019]/g, ' ').replace(/\s+/g, ' ').trim(); }
  function title(s) { return String(s || '').toLowerCase().replace(/\b[a-z]/g, function (c) { return c.toUpperCase(); }); }
  function county(L) { return String(L.County || '').replace(/\s+(county|parish)$/i, '').replace(/^Saint /i, 'St. ').replace(/^St /i, 'St. ').trim(); }
  var IDX = typeof WeakMap === 'function' ? new WeakMap() : null;
  function pick(map, key) { if (!map) return null; var ix = IDX && IDX.get(map); if (!ix) { ix = {}; Object.keys(map).forEach(function (x) { ix[up(x)] = map[x]; }); if (IDX) IDX.set(map, ix); } var v = ix[up(key)]; return v === undefined ? null : v; }

  /* ---------- address matching ---------- */
  var SUF = { STREET: 'ST', AVENUE: 'AVE', AV: 'AVE', ROAD: 'RD', DRIVE: 'DR', LANE: 'LN', COURT: 'CT', PLACE: 'PL', BOULEVARD: 'BLVD', BLV: 'BLVD', BV: 'BLVD', CIRCLE: 'CIR', TERRACE: 'TER', TERR: 'TER', PARKWAY: 'PKWY', HIGHWAY: 'HWY', TRAIL: 'TRL', TR: 'TRL', WY: 'WAY', PIKE: 'PIKE', SQUARE: 'SQ', COVE: 'CV', LOOP: 'LOOP', ALLEY: 'ALY', RUN: 'RUN', PATH: 'PATH' };
  var SUFV = {}; Object.keys(SUF).forEach(function (k) { SUFV[SUF[k]] = 1; });
  var DIR = { NORTH: 'N', SOUTH: 'S', EAST: 'E', WEST: 'W', NORTHEAST: 'NE', NORTHWEST: 'NW', SOUTHEAST: 'SE', SOUTHWEST: 'SW', N: 'N', S: 'S', E: 'E', W: 'W', NE: 'NE', NW: 'NW', SE: 'SE', SW: 'SW' };
  var ORD = { FIRST: '1ST', SECOND: '2ND', THIRD: '3RD', FOURTH: '4TH', FIFTH: '5TH', SIXTH: '6TH', SEVENTH: '7TH', EIGHTH: '8TH', NINTH: '9TH', TENTH: '10TH' };
  function parseAddr(s) {
    s = up(s).replace(/\s+(?:(?:APT|UNIT|STE|SUITE|LOT)(?:\s+|(?=\d))|#\s*)\S+$/, '').replace(/\s*#\s*\S+$/, ''); /* not Steel or Lothrop, which some counties write without the St */
    s = s.replace(/\bJUNIOR\b/g, 'JR'); s = s.replace(/^(\d+)\s*(?:&|AND|-)\s*(\d+)\s/, '$1-$2 ').replace(/\b(ST|STREET|AVE|AVENUE|PL|PLACE)\s+ENSLEY$/, '$1');
    var t = s.split(' '), rng = /^(\d+)-(\d+)$/.exec(t[0]), alt = rng ? String(+rng[2]) : null, no = rng ? (t.shift(), rng[1]) : /^\d+$/.test(t[0]) ? t.shift() : null, dir = '', suf = '';
    if (!no) return null;
    no = String(+no);
    if (t.length > 1 && DIR[t[0]] && !(t.length === 2 && (SUF[t[1]] || SUFV[t[1]]))) dir = DIR[t.shift()];
    if (t.length > 1 && DIR[t[t.length - 1]]) dir = dir || DIR[t.pop()];
    if (t.length > 1 && (SUF[t[t.length - 1]] || SUFV[t[t.length - 1]])) { suf = t.pop(); suf = SUF[suf] || suf; }
    t = t.map(function (w) { return ORD[w] || (w === 'SAINT' ? 'ST' : w); });
    return t.length ? { no: no, alt: alt, dir: dir, name: t.join(' '), suf: suf } : null;
  }
  /* "E 177th St" and the county's "E 177 ST" are the same street */
  function bare(n) { return n.replace(/\b(\d+)(ST|ND|RD|TH)\b/g, '$1').replace(/ /g, ''); }
  function sameAddr(a, b) {
    return !!a && !!b && (a.no === b.no || a.no === b.alt || !!a.alt && a.alt === b.alt) && bare(a.name) === bare(b.name) && (!a.dir || !b.dir || a.dir === b.dir) && (!a.suf || !b.suf || a.suf === b.suf);
  }
  function exact(a, b) { return a.dir === b.dir && a.suf === b.suf; }
  /* The same number on a street whose name is the same but for one letter (KIMBERLEY and KIMBERLY), whatever the county calls it (ST or AVE). Only for parcels close to the home */
  function alike(a, b) {
    var x = a && bare(a.name), y = b && bare(b.name), i = 0; if (!x || !y || a.dir && b.dir && a.dir !== b.dir || !(a.no === b.no || a.no === b.alt || a.alt && (a.alt === b.alt || a.alt === b.no))) return false;
    while (i < x.length && x[i] === y[i]) i++; var p = x.slice(i), q = y.slice(i);
    return x === y || Math.min(x.length, y.length) > 4 && a.suf === b.suf && (p.slice(1) === q || p === q.slice(1) || p.slice(1) === q.slice(1));
  }
  var WORD = {}; Object.keys(ORD).forEach(function (k) { WORD[ORD[k]] = k; });
  /* Asks the county for the first word of the street, both ways it may be spelled (5TH / FIFTH, ST / SAINT) */
  function like(field, pre, a) {
    var w = a.name.split(' ')[0].replace(/[^A-Z0-9]/g, ''), o = [w.replace(/^(\d+)(ST|ND|RD|TH)$/, '$1')]; if (WORD[w]) o.push(WORD[w]); if (w === 'ST') o = [a.name.split(' ')[1] || 'ST'];
    var q = o.map(function (x) { return field + " LIKE '" + pre + '%' + x.replace(/[^A-Z0-9]/g, '') + "%'"; }).join(' OR '); return o.length > 1 ? '(' + q + ')' : q;
  }

  /* ---------- tax bill files ---------- */
  /* Bills, fees and back taxes the governments publish as downloads, cut into small files by tools/tax/build_data.py (weekly) */
  var FILES = {};
  function key(id) { return up(id).replace(/[^A-Z0-9]/g, ''); }
  function partOf(k) { return k.length === 18 ? k.slice(-8, -6) : k.slice(-2); }
  function file(path) { if (!FILES[path]) FILES[path] = (API.file || function (u) { return fetch(u).then(function (r) { if (r.status === 404) return { d: {} }; if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); }); })('data/tax/' + path + '.json').catch(function (e) { delete FILES[path]; throw e; }); return FILES[path]; }
  function inPart(folder, x, read) { var k = key(x.id); return file(folder + '/' + partOf(k)).then(function (f) { var v = f.d[k]; return v ? read(v, f) : {}; }); }
  function inBack(folder, x, read) { return file(folder + '/back').then(function (f) { if (!f.on) throw new Error('no list'); return read(f.d[key(x.id)], f); }); }
  function day(iso) { var m = /^(\d{4})-(\d\d)-(\d\d)/.exec(iso || ''); return m ? 'Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec'.split(' ')[m[2] - 1] + ' ' + +m[3] + ', ' + m[1] : ''; }
  var GATE = 'https://gateway.ifionline.org/TaxBillLookUp/', ALPDF = 'https://www.revenue.alabama.gov/wp-content/uploads/property-tax-transcripts/WWW_TRANS_';
  /* The state's own copy of each Indiana bill */
  function inBill(v, y) { return { bill: v[0] + v[1], other: v[1], own: !!v[2], year: y, billPage: GATE, billSrc: 'Indiana Department of Local Government Finance', was: v[3], backPage: GATE }; }
  function alBack(code, ext) { return function (x) { return [inBack('al', x, function (v, f) { return { sold: v || null, soldOn: day(f.on), backPage: ALPDF + code + '.' + ext, backSrc: 'Alabama Department of Revenue' }; })]; }; }

  /* ---------- who owns it and when it last changed hands (for equity.js) ---------- */
  /* Only the kind of owner is kept. The name itself is never saved or shown. */
  var BANKS = /\b(BANK|N A|MORTGAGE|FANNIE|FREDDIE|FEDERAL NATIONAL|FEDERAL HOME LOAN|HOUSING AND URBAN|HUD|VETERANS AFFAIRS|LOAN SERVICING|REO|SAVINGS FUND)\b/;
  var FIRMS = /\b(LLC|L L C|INC|CORP|CORPORATION|CO|COMPANY|LTD|LIMITED|LP|L P|LLP|PROPERTIES|PROPERTY|INVESTMENTS?|INVESTORS|HOLDINGS?|GROUP|REALTY|HOMES|RENTALS?|ASSOCIATES|PARTNERS|PARTNERSHIP|VENTURES?|CAPITAL|ENTERPRISES?|MANAGEMENT|CHURCH|MINISTRIES|CITY OF|COUNTY|AUTHORITY|FUND|SERIES|SOLUTIONS|EQUITY)\b/;
  function who() { var n = up([].slice.call(arguments).filter(Boolean).join(' ')); return n ? { own: /\bLAND BANK\b|LAND REUTILIZATION/.test(n) ? 'firm' : BANKS.test(n) ? 'bank' : FIRMS.test(n) ? 'firm' : 'person' } : {}; }
  function iso(x) { if (x === null || x === undefined || x === '' || x === ' ') return ''; var t = isFinite(+x) ? +x : Date.parse(x); if (!isFinite(t)) return ''; t = new Date(t); return t.getUTCFullYear() > 1900 && t.getTime() < Date.now() + 864e5 ? t.toISOString().slice(0, 10) : ''; }
  /* The county mails the tax bill to a loan company: a loan with a tax escrow is on the home. Cities, land banks and managers on that list are not lenders. */
  function servicer(n) { n = up(n); return !n || n === 'NO LENDER' ? false : /\b(COTALITY|CORELOGIC|LERETA|LSTW|LAND BANK)\b|\bBANK\b|MORTGAGE|SERVICING|CREDIT UNION|\bFCU\b|SAVINGS|\bLOAN\b/.test(n) && !/LAND BANK/.test(n) ? true : null; }
  /* South Bend lists the last sale and the last transfer apart. A transfer with no sale on it is a move between names. */
  function stjoe(r) { var s = iso(r.SALESDATE), t = iso(r.TRANSFERDA); return t && (!s || Date.parse(t) - Date.parse(s) > 120 * 864e5) ? { sold: t, paid: 0, before: s, beforePaid: num(r.SALESPRICE) } : { sold: s, paid: num(r.SALESPRICE) }; }

  /* ---------- county records ---------- */
  var SRC = [
    { id: 'jeffal', st: 'AL', county: 'Jefferson', name: 'Jefferson County, AL tax assessor', url: 'https://jccgis.jccal.org/server/rest/services/Basemap/Parcels/MapServer/0', page: 'https://eringcapture.jccal.org/',
      addr: 'ADDR_APR', out: 'ADDR_APR,ZIP,PrevParcelTotal,Cls,RecordYear,PARCELID,OWNERNAME', zip: 'ZIP', deed: function (r) { return who(r.OWNERNAME); }, read: function (r) { return { val: num(r.PrevParcelTotal), id: r.PARCELID }; }, more: alBack('01', 'PDF') },
    { id: 'montal', st: 'AL', county: 'Montgomery', name: 'Montgomery County, AL revenue commissioner', url: 'https://gis.montgomeryal.gov/server/rest/services/Parcels/MapServer/0',
      addr: 'PropertyAddr1', out: 'PropertyAddr1,RecordYear,TotalValue,AssessmentClass,ParcelNo,OwnerName', deed: function (r) { return who(r.OwnerName); }, read: function (r) { return { val: num(r.TotalValue), year: r.RecordYear, lives: /^\s*0?[23]\s*$/.test(r.AssessmentClass || '') ? /3/.test(r.AssessmentClass) : undefined, id: up(r.ParcelNo) }; }, more: alBack('03', 'PDF') },
    { id: 'lucas', st: 'OH', county: 'Lucas', name: 'Lucas County, OH auditor', url: 'https://lcaudgis.co.lucas.oh.us/gisaudserver/rest/services/Hosted/Parcel_General_Land_Use_Classification_2025/FeatureServer/0', page: 'https://icare.co.lucas.oh.us/',
      addr: 'property_address', out: 'property_address,parid,owner,luc', zipIn: true, deed: function (r) { return who(r.owner); }, read: function (r) { return { id: r.parid, biz: biz(r.luc), yard: yard(r.luc) }; },
      then: { url: 'https://lcaudgis.co.lucas.oh.us/gisaudserver/rest/services/Hosted/Parcel_Values_view/FeatureServer/3', where: function (x) { return "parid='" + String(x.id).replace(/\D/g, '') + "'"; }, out: 'parid,aprtot,taxyr', read: function (r) { return { val: num(r.aprtot), year: r.taxyr }; } } },
    { id: 'summit', st: 'OH', county: 'Summit', name: 'Summit County, OH fiscal office', url: 'https://services3.arcgis.com/3Ukh5HzAdI6WZ3KP/arcgis/rest/services/TaxParcels_Viewer/FeatureServer/0', page: 'https://propertyaccess.summitoh.net/',
      addr: 'SITEADDRESS', out: 'SITEADDRESS,CVTTXCD,CVTTXDSCRP,CNTASSDVAL,USECD,PARCELID,OWNERNME1,OWNERNME2', deed: function (r) { return who(r.OWNERNME1, r.OWNERNME2); }, read: function (r) { var a = num(r.CNTASSDVAL); return { val: a === null ? null : Math.round(a / 0.35), mills: pick(R.summit, String(+r.CVTTXCD)), nbc: R.summitNbc, biz: biz(r.USECD), yard: yard(r.USECD), id: r.PARCELID }; },
      more: function (x) { return [inPart('oh77', x, function (v) { var o = v[0] ? { fees: v[0], next: v[1] } : { next: v[1] }; if (v[2]) o.deed = Object.assign({}, x.deed, { sold: v[2], paid: v[3] || 0 }, v[4] ? { before: v[4], beforePaid: v[5] } : {}); return o; }), inBack('oh77', x, function (v, f) { return { back: v || 0, backOn: day(f.on), backPage: 'https://fiscaloffice.summitoh.net/data-downloads', backSrc: 'Summit County Fiscal Office' }; })]; } },
    { id: 'stark', st: 'OH', county: 'Stark', name: 'Stark County, OH auditor', url: 'https://scgisa.starkcountyohio.gov/arcgis/rest/services/Auditor/StarkCountyParcels/MapServer/0', page: 'https://realestate.starkcountyohio.gov/',
      addr: 'SITE_ADDRESS1', out: 'SITE_ADDRESS1,SITE_ADDRESS,LAND_USE_CODE,TAX_DIXTRICT_CODE,EFFECTIVE_TAX_RATE,OWNER_OCCUPANCY_CREDIT,APPRAISED_TOTAL_VALUE,PIN,FINAL_BALANCE,CERTIFIED_DELINQUENT_YEAR,UpdatedDate,OWNER,MORTGAGE_COMPANY,MOST_RECENT_SALE_DATE,MOST_RECENT_SALE_PRICE', zipFrom: 'SITE_ADDRESS',
      /* The map's own rate is for all property, commercial included, and runs far above a home's bill, so the rate read off real bills is used */
      deed: function (r) { return Object.assign(who(r.OWNER), { sold: iso(r.MOST_RECENT_SALE_DATE), paid: num(r.MOST_RECENT_SALE_PRICE), lender: servicer(r.MORTGAGE_COMPANY) }); }, read: function (r) { var n = pick(R.net.Stark, r.TAX_DIXTRICT_CODE), g = num(r.EFFECTIVE_TAX_RATE); return { val: num(r.APPRAISED_TOTAL_VALUE), net: n || (g ? g * R.starkGis : null), acc: n ? null : 88, biz: biz(r.LAND_USE_CODE), yard: yard(r.LAND_USE_CODE), lives: /^y/i.test(r.OWNER_OCCUPANCY_CREDIT || ''), id: r.PIN, back: num(r.FINAL_BALANCE), backYear: num(r.CERTIFIED_DELINQUENT_YEAR), backOn: r.UpdatedDate ? day(new Date(+r.UpdatedDate).toISOString()) : '' }; } },
    { id: 'montoh', st: 'OH', county: 'Montgomery', name: 'Montgomery County, OH auditor', url: 'https://services8.arcgis.com/O6MENQVX63Jn4008/arcgis/rest/services/TaxParcel_public_4c6bae8992624c18b7c59a55221a9623/FeatureServer/0', page: 'https://www.mcrealestate.org/',
      where: function (a) { return like('siteaddress', a.no + ' ', a); }, no: function (n) { return "siteaddress LIKE '%" + n + " %'"; }, text: function (r) { return String(r.siteaddress || '').replace(/^(\d+)\s+(\d+)\s/, '$1-$2 '); }, out: 'siteaddress,cntassdval,cvttxcd,classcd,parcelid,ownernme1,ownernme2',
      deed: function (r) { return who(r.ownernme1, r.ownernme2); }, read: function (r) { var b = r.classcd ? /^[CI]/.test(r.classcd) : undefined, m = b ? (R.ohBiz || {}).net : R.net.Montgomery, k = String(r.cvttxcd || ''), n = pick(m, k); return { val: num(r.cntassdval), net: n || pick(m, k.slice(0, 3)), acc: n ? null : 90, biz: b, id: r.parcelid }; },
      more: function (x) { var P = 'https://go.mcohio.org/applications/treasurer/search/index.cfm', T = 'Montgomery County Treasurer';
        return [inPart('oh57', x, function (v, f) { return { val: v[3] || x.val, land: v[0], fees: v[1], credit: v[2], next: v[4], bill: Math.round((v[0] + v[1] - v[2]) * 100) / 100, year: f.y, billPage: P, billSrc: T }; }), inBack('oh57', x, function (v, f) { return { back: v || 0, backOn: day(f.on), backPage: P, backSrc: T }; })]; } },
    { id: 'cuyahoga', st: 'OH', county: 'Cuyahoga', name: 'Cuyahoga County, OH fiscal office', url: 'https://gis.cuyahogacounty.gov/server/rest/services/CCFO/Parcel_Fabric_Taxparcels/FeatureServer/0', page: 'https://myplace.cuyahogacounty.gov/',
      addr: 'par_addr_all', out: 'par_addr_all,parcel_zip,tax_luc,cur_tax_year,certified_tax_total,gross_certified_total,net_tax_total,effective_rate,homestead_flag,rollback_flag,total_net_delq_balance,parcel_id,parcel_owner,second_owner,lender,last_transfer_date,last_sales_amount', zip: 'parcel_zip', first: true,
      deed: function (r) { return Object.assign(who(r.parcel_owner, r.second_owner), { sold: iso(r.last_transfer_date), paid: num(r.last_sales_amount), lender: r.lender ? servicer(r.lender) : null }); }, read: function (r) { return { val: num(r.certified_tax_total), bill: num(r.net_tax_total), year: r.cur_tax_year, eff: num(r.effective_rate), back: num(r.total_net_delq_balance), owner: /^(y|1)/i.test(String(r.rollback_flag || r.homestead_flag || '')), biz: biz(r.tax_luc), yard: yard(r.tax_luc), id: r.parcel_id }; } },
    { id: 'lorain', st: 'OH', county: 'Lorain', name: 'Lorain County, OH auditor', url: 'https://maps.lcauditor.com/hosting/rest/services/ParcelFabric/Ownership_Parcels_ISSG/MapServer/1', page: 'https://www.lorainauditor.gov/',
      addr: 'Location_Address', out: 'Location_Address,Location_City_State_Zip,Land_Use_Code,Tax_Year,Appraised_Total_100,Current_Tax,Prior_Tax,Paid,Parcel_Number,Owner_Contact_Name,Date_Conveyed,Consideration', zipFrom: 'Location_City_State_Zip', deed: function (r) { return Object.assign(who(r.Owner_Contact_Name), { sold: iso(r.Date_Conveyed), paid: num(r.Consideration) }); }, read: function (r) { return { val: num(r.Appraised_Total_100), bill: num(r.Current_Tax), year: r.Tax_Year, biz: biz(r.Land_Use_Code), yard: yard(r.Land_Use_Code), back: r.Prior_Tax == null || r.Paid == null ? null : Math.max(0, Math.round(num(r.Current_Tax) + num(r.Prior_Tax) - num(r.Paid))), id: r.Parcel_Number }; } },
    { id: 'hamilton', st: 'OH', county: 'Hamilton', name: 'Hamilton County, OH auditor', url: 'https://services.arcgis.com/JyZag7oO4NteHGiq/arcgis/rest/services/Open_Data_Feature_Collection/FeatureServer/61', page: 'https://wedge.hcauditor.org/',
      where: function (a) { return "ADDRNO='" + a.no + "' AND " + like('ADDRST', '', a); }, no: function (n) { return "ADDRNO='" + n + "'"; }, text: function (r) { return [r.ADDRNO, r.ADDRST, r.ADDRSF].join(' '); },
      out: 'ADDRNO,ADDRST,ADDRSF,CLASS,MKT_TOTAL_VAL,ANNUAL_TAXES,DELQ_TAXES,RED_25_FLAG,PARCELID,OWNNM1,OWNNM2', deed: function (r) { return who(r.OWNNM1, r.OWNNM2); }, read: function (r) { return { val: num(r.MKT_TOTAL_VAL), bill: num(r.ANNUAL_TAXES), back: num(r.DELQ_TAXES), owner: r.RED_25_FLAG === 'Y', biz: biz(r.CLASS), yard: yard(r.CLASS), id: r.PARCELID }; } },
    { id: 'vand', st: 'IN', county: 'Vanderburgh', name: 'Vanderburgh County, IN assessor', url: 'https://maps.evansvillegis.com/arcgis_server/rest/services/PROPERTY/PARCELS/MapServer/0', page: 'https://engage.xsoftinc.com/vanderburgh',
      addr: 'prop_street', out: 'prop_street,prop_zip,tot_assess,StatePIN,TownshipName,OwnerName,LastSaleDate,LastSalePrice', zip: 'prop_zip', deed: function (r) { return Object.assign(who(r.OwnerName), { sold: iso(r.LastSaleDate), paid: num(r.LastSalePrice) }); }, read: function (r) { return { val: num(r.tot_assess), rate: pick(R.inDistrict, 'Vanderburgh ' + String(r.StatePIN || '').slice(-3)), ref: pick(R.inRef, 'Vanderburgh ' + String(r.StatePIN || '').slice(-3)), id: r.StatePIN }; }, more: function (x) { return [inPart('in82', x, function (v, f) { return inBill(v, f.y); })]; } },
    { id: 'marionin', st: 'IN', county: 'Marion', name: 'Marion County, IN assessor', url: 'https://gis.indy.gov/server/rest/services/MapIndy/MapIndyProperty/MapServer/10',
      where: function (a) { return "STNUMBER='" + a.no + "' AND " + like('FULL_STNAME', '', a); }, text: function (r) { return r.STNUMBER + ' ' + r.FULL_STNAME; },
      out: 'STNUMBER,FULL_STNAME,ZIPCODE,ASSESSORYEAR_TOTALAV,TAX_DISTRICT_ID,PARCEL_C,FULLOWNERNAME', zip: 'ZIPCODE', deed: function (r) { return who(r.FULLOWNERNAME); }, read: function (r) { return { val: num(r.ASSESSORYEAR_TOTALAV), rate: pick(R.inDistrict, 'Marion ' + r.TAX_DISTRICT_ID), ref: pick(R.inRef, 'Marion ' + r.TAX_DISTRICT_ID), id: r.PARCEL_C }; },
      /* The county's own map of homes put up for tax sale */
      more: function (x) { return [inPart('in49', x, function (v, f) { return inBill(v, f.y); }),
        getJSON(qurl(SALE, 'PARCEL_I=' + (+String(x.id).replace(/\D/g, '') || 0), 'TAXYEAR,STATUSNAME,STATUSDATE,DELTAXPEN,MINIMUMBID'), 15000).then(function (rows) { return { sale: rows.map(function (r) { return r.attributes || r; }).sort(function (a, b) { return (+b.STATUSDATE || 0) - (+a.STATUSDATE || 0); })[0] || null, salePage: 'https://maps.indy.gov/TaxSaleViewer/' }; })]; } },
    { id: 'ingham', st: 'MI', county: 'Ingham', name: 'Ingham County, MI equalization', url: 'https://services3.arcgis.com/ySzhFSJfYeginRjx/arcgis/rest/services/Ingham_County_Parcels_2025_view/FeatureServer/1',
      where: function (a) { return "PROPADDRNU='" + a.no + "' AND " + like('PROPSTREET', '', a); }, text: function (r) { return [r.PROPADDRNU, r.PROPADDRDI || '', r.PROPSTREET].join(' '); },
      out: 'PROPADDRNU,PROPADDRDI,PROPSTREET,PROPCITY,PROPZIP,SCHOOLDIST,HOMESTEAD,MBORSEV,MBORTAX_0,PARCELNUM,OWNERNAME', zip: 'PROPZIP', deed: function (r) { return who(r.OWNERNAME); }, read: function (r) { return { sev: num(r.MBORSEV), taxable: num(r.MBORTAX_0), school: String(r.SCHOOLDIST || ''), city: up(r.PROPCITY), year: 2025, lives: r.HOMESTEAD == null ? undefined : num(r.HOMESTEAD) / 100, id: r.PARCELNUM }; },
      /* A Lansing mailing address can be in Delhi or Lansing Township, which have their own rates */
      then: { geo: function (g) { return { at: spotOf(g) }; }, skip: true } },
    /* The map can be a year or more behind, so the value on the state's copy of the bill wins */
    { id: 'allen', st: 'IN', county: 'Allen', name: 'Allen County, IN assessor', url: 'https://gis.acimap.us/services/rest/services/PublicSafety/Reference_Parcel_Boundary/MapServer/3', page: 'https://www.acimap.us/',
      addr: 'LocationAddress', out: 'LocationAddress,ZipCode,TaxingUnit,TotalAV,ParcelNumber', zip: 'ZipCode',
      read: function (r) { var d = String(r.TaxingUnit || '').slice(0, 3); return { val: num(r.TotalAV), rate: pick(list(P.allen), d), ref: R.allenRef[d] || [0, 0], id: r.ParcelNumber }; }, more: function (x) { return [inPart('in02', x, function (v, f) { return Object.assign(inBill(v, f.y), v[4] > 0 ? { val: v[4] } : {}); })]; } },
    { id: 'eaton', st: 'MI', county: 'Eaton', name: 'Eaton County, MI equalization', url: 'https://services2.arcgis.com/c9l1e4fKpsCnqD7H/arcgis/rest/services/Parcels_AGO/FeatureServer/0', zipFrom: 'SITEADDRESS',
      where: function (a) { return like('SITEADDRESS', a.no + ' ', a); }, text: function (r) { return String(r.SITEADDRESS || '').split(',')[0]; }, out: 'SITEADDRESS,CNTASSDVAL,CNTTXBLVAL,CVTTXDSCRP,SCHLDSCRP,PARCELID,OWNERNME1,OWNERNME2',
      deed: function (r) { return who(r.OWNERNME1, r.OWNERNME2); }, read: function (r) { return { sev: num(r.CNTASSDVAL), taxable: num(r.CNTTXBLVAL), at: { unit: r.CVTTXDSCRP, schools: [r.SCHLDSCRP] }, id: r.PARCELID }; } },
    /* Houston: the appraisal district has the value, the map point gives the city, schools, water and fire districts */
    { id: 'harris', st: 'TX', county: 'Harris', name: 'Harris Central Appraisal District', url: 'https://www.gis.hctx.net/arcgis/rest/services/HCAD/Parcels/MapServer/0', page: 'https://hcad.org/', zip: 'site_zip',
      where: function (a) { return 'site_str_num=' + a.no + ' AND ' + like('site_str_name', '', a); }, text: function (r) { return [r.site_str_num, r.site_str_pfx, r.site_str_name, r.site_str_sfx, r.site_str_sfx_dir].join(' '); },
      out: 'site_str_num,site_str_pfx,site_str_name,site_str_sfx,site_str_sfx_dir,site_zip,total_market_val,tax_year,acct_num', read: function (r) { return { val: num(r.total_market_val), year: num(r.tax_year), id: r.acct_num }; },
      then: [{ geo: function (g) { return { at: spotOf(g), lat: g.lat, lon: g.lon }; } },
        { url: 'https://www.gis.hctx.net/arcgis/rest/services/HCAD/HCAD_MUD/MapServer/0', where: function () { return '1=1'; }, out: 'name', point: true, all: function (rows) { return { water: names(rows) }; } },
        { url: 'https://services.arcgis.com/su8ic9KbA7PYVxPS/arcgis/rest/services/ESD_FIRE/FeatureServer/0', where: function () { return '1=1'; }, out: 'name', point: true, all: function (rows) { return { fire: names(rows) }; } }] },
    /* These two list every tax unit of the home on its own record */
    { id: 'fortbend', st: 'TX', county: 'Fort Bend', name: 'Fort Bend Central Appraisal District', url: 'https://services2.arcgis.com/D4saGHECICkCeoJm/arcgis/rest/services/FBCAD_Public_Data/FeatureServer/0', page: 'https://www.fbcad.org/', zipFrom: 'SITUS',
      where: function (a) { return "SITUSSNO='" + a.no + "' AND " + like('SITUSSNM', '', a); }, text: function (r) { return String(r.SITUS || '').split(',')[0]; }, out: 'SITUS,SITUSSNO,TOTALVALUE,TAXUNITS,PROPNUMBER',
      read: function (r) { return { val: num(r.TOTALVALUE), units: unitsOf(r.TAXUNITS, P.fortBend), id: r.PROPNUMBER }; } },
    { id: 'wilco', st: 'TX', county: 'Williamson', name: 'Williamson Central Appraisal District', url: 'https://services1.arcgis.com/Xff0bbfp6vwIWmlU/arcgis/rest/services/WCAD_Tax_Parcels/FeatureServer/0', page: 'https://www.wcad.org/', zipFrom: 'SITEADDRESS',
      where: function (a) { return like('SITEADDRESS', a.no + ' ', a); }, text: function (r) { return String(r.SITEADDRESS || '').split(',')[0]; }, out: 'SITEADDRESS,PRVASSDVAL,CNTASSDVAL,CVTTXCD,PARCELID',
      read: function (r) { return { val: num(r.CNTASSDVAL) || num(r.PRVASSDVAL), units: unitsOf(r.CVTTXCD, P.williamson), id: r.PARCELID }; } },
    { id: 'stjoe', st: 'IN', county: 'St. Joseph', name: 'St. Joseph County, IN assessor', url: 'https://gis.southbendin.gov/arcgis/rest/services/LandRecords/Parcels/MapServer/1',
      addr: 'PROP_ADDR', out: 'PROP_ADDR,PROP_ZIP,REALLANDVA,REALIMPROV,PastTNetTa,TAXDIST,PARCELSTAT,TRANSFERDA,SALESDATE,SALESPRICE', zip: 'PROP_ZIP', deed: function (r) { return stjoe(r); }, read: function (r) { return { val: (num(r.REALLANDVA) || 0) + (num(r.REALIMPROV) || 0), bill: num(r.PastTNetTa), rate: /^south bend/i.test(r.TAXDIST || '') ? pick(R.inCity, 'South Bend') : null, ref: /^south bend/i.test(r.TAXDIST || '') ? pick(R.inCityRef, 'South Bend') : [0, 0], id: r.PARCELSTAT }; },
      more: function (x) { return [inBack('in71', x, function (v, f) { return { was: v || 0, wasYear: f.y, backPage: GATE, backSrc: 'Indiana Department of Local Government Finance' }; })]; } },
    { id: 'dekalb', st: 'GA', county: 'DeKalb', name: 'DeKalb County, GA tax assessor', url: 'https://dcgis.dekalbcountyga.gov/mapping/rest/services/TaxParcels/MapServer/0', page: 'https://dekalbtaxga.gov/',
      where: function (a) { return 'ADDRESS_NUMBER=' + a.no + ' AND ' + like('FULL_STREET_NAME', '', a); }, text: function (r) { return r.ADDRESS_NUMBER + ' ' + r.FULL_STREET_NAME; },
      out: 'ADDRESS_NUMBER,FULL_STREET_NAME,ZIP,TOTAPR1,CVTTXDSCRP,PARCELID,OWNERNME1,OWNERNME2', zip: 'ZIP', deed: function (r) { return who(r.OWNERNME1, r.OWNERNME2); }, read: function (r) { return { val: num(r.TOTAPR1), mills: pick(R.dekalb, r.CVTTXDSCRP) || R.dekalb.UNINCORPORATED, town: r.CVTTXDSCRP, id: r.PARCELID }; },
      /* The tax commissioner's page for this parcel, read by the CRM backend: every bill, what is owed, and the flat fees */
      more: function (x) { var u = 'https://publicaccess.dekalbtaxga.gov/datalets/datalet.aspx?pin=' + encodeURIComponent(x.id) + '&usesearch=no', at = { billPage: u, backPage: u, billSrc: 'DeKalb County Tax Commissioner', backSrc: 'DeKalb County Tax Commissioner' };
        return [Promise.resolve(at), API.bill ? API.bill('dekalb', x.id).then(function (b) { return b && b.year ? { bill: b.bill, year: b.year, back: b.due, backOn: day(new Date().toISOString()), feeList: b.fees } : {}; }) : Promise.reject(new Error('off'))]; } },
    { id: 'wi', st: 'WI', name: 'Wisconsin statewide parcel map', url: 'https://services3.arcgis.com/n6uYoouQZW75n5WI/ArcGIS/rest/services/Wisconsin_Statewide_Parcels_DB/FeatureServer/0',
      where: function (a, L) { return "CONAME='" + up(county(L)).replace(/[^A-Z ]/g, '') + "' AND " + like('SITEADRESS', a.no + ' ', a); }, text: function (r) { return r.SITEADRESS; },
      out: 'SITEADRESS,ZIPCODE,TAXROLLYEAR,CNTASSDVALUE,ESTFMKVALUE,NETPRPTA,GRSPRPTA,STATEID', zip: 'ZIPCODE',
      /* A gap over $150 between gross and net means the seller gets the owner's lottery credit, which a landlord loses */
      read: function (r) { var g = num(r.GRSPRPTA), n = num(r.NETPRPTA); return { val: num(r.ESTFMKVALUE) || num(r.CNTASSDVALUE), bill: g - n > 150 ? g - 70 : n, year: r.TAXROLLYEAR, id: r.STATEID }; } },
    /* Florida: the state's parcel map finds the home by address, the Department of Revenue copy has its value */
    { id: 'fl', st: 'FL', name: 'Florida Department of Revenue tax roll', slow: true, url: 'https://ca.dep.state.fl.us/arcgis/rest/services/Map_Direct/Boundaries/MapServer/16',
      where: function (a, L) { return 'PHY_ZIPCD=' + (+String(L.ZIP || '').slice(0, 5) || 0) + ' AND ' + like('PHY_ADDR1', a.no + ' ', a); }, text: function (r) { return r.PHY_ADDR1; },
      out: 'PHY_ADDR1,PHY_ZIPCD,PARCELNO', read: function (r) { return { id: r.PARCELNO }; },
      then: { url: 'https://services9.arcgis.com/Gh9awoU677aKree0/arcgis/rest/services/Florida_Statewide_Cadastral/FeatureServer/0', where: function (x) { return "PARCELNO='" + String(x.id).replace(/'/g, "''") + "'"; }, out: 'PARCELNO,JV,ASMNT_YR', read: function (r) { return { val: num(r.JV), year: r.ASMNT_YR }; } } },
    /* Detroit's map takes most of a minute to look for an address and a few seconds to look at a place, so the home is put on the map first */
    { id: 'detroit', st: 'MI', county: 'Wayne', city: 'Detroit', name: 'City of Detroit assessor', near: 0.0014, url: 'https://services2.arcgis.com/qvkbeam7Wirps6zC/arcgis/rest/services/parcel_file_current/FeatureServer/0',
      addr: 'address', out: 'address,zip_code,amt_assessed_value,amt_taxable_value,parcel_id,taxpayer_1,sale_date,amt_sale_price', zip: 'zip_code', deed: function (r) { return Object.assign(who(r.taxpayer_1), { sold: iso(r.sale_date), paid: num(r.amt_sale_price) }); }, read: function (r) { return { sev: num(r.amt_assessed_value), taxable: num(r.amt_taxable_value), mills: R.mi.Detroit, id: r.parcel_id }; } },
    { id: 'fulton', st: 'GA', county: 'Fulton', name: 'Fulton County, GA tax assessor', url: 'https://services1.arcgis.com/AQDHTHDrZzfsFsB5/arcgis/rest/services/Tax_Parcels_2026/FeatureServer/1',
      where: function (a) { return "AddrNumber='" + a.no + "' AND " + like('Address', '', a); }, text: function (r) { return r.Address; }, out: 'Address,TotAppr,TaxDist,TaxYear,ExCode,ParcelID,Owner',
      deed: function (r) { return who(r.Owner); }, read: function (r) { var d = String(r.TaxDist || '').slice(0, 2); return { val: num(r.TotAppr), mills: pick(R.fulton, d), acc: d === '05' ? 95 : 90, year: r.TaxYear, lives: /^H/.test(r.ExCode || ''), id: r.ParcelID }; } },
    /* Cook County: the address gives the parcel number, the parcel gives its tax code, and the 2025 assessment is the one behind the last full bill */
    { id: 'cook', st: 'IL', county: 'Cook', name: 'Cook County, IL assessor', page: 'https://www.cookcountypropertyinfo.com/', zip: 'prop_address_zipcode_1', text: function (r) { return String(r.prop_address_full || '').replace(/\b(ST|AVE|RD|DR|LN|CT|PL|BLVD|CIR|TER|PKWY|WAY)\s+(HSE|\d{1,3}[A-Z]?)$/, '$1'); },
      link: function (a) { return soda('3723-97qp', 'pin,prop_address_full,prop_address_zipcode_1', "year='2026' AND " + like('prop_address_full', a.no + ' ', a), 60); }, read: function (r) { return { id: r.pin }; },
      then: [{ link: function (x) { return soda('uzyt-m557', 'year,class,mailed_tot,certified_tot,board_tot', "pin='" + pin14(x.id) + "' AND year='2025'", 1); },
        read: function (r) { var av = num(r.board_tot) || num(r.certified_tot) || num(r.mailed_tot); return /^[239]/.test(String(r['class'] || '')) && av > 0 ? { av: av, val: av * 10, year: r.year } : {}; } },
      { link: function (x) { return soda('pabr-t5kh', 'tax_code', "pin='" + pin14(x.id) + "'", 1); }, read: function (r) { return { code: r.tax_code }; } }] },
    /* Massachusetts: the state's map is quick by place and very slow by address, so the home is put on the map first and the address is matched among its neighbors */
    { id: 'ma', st: 'MA', name: 'Massachusetts statewide parcel map', near: 0.0014, url: 'https://services1.arcgis.com/hGdibHYSPO59RG1h/ArcGIS/rest/services/Massachusetts_Property_Tax_Parcels/FeatureServer/0', page: 'https://maps.massgis.digital.mass.gov/MassMapper/MassMapper.html',
      where: function (a) { return "SITE_ADDR LIKE '" + a.no + "%'"; }, text: function (r) { return String(r.SITE_ADDR || '').replace(/^(\d+) (\d+)\s/, '$1-$2 '); }, out: 'SITE_ADDR,CITY,TOTAL_VAL,FY,LOC_ID,PROP_ID',
      read: function (r) { return { val: num(r.TOTAL_VAL), per: pick(R.ma, r.CITY), town: r.CITY, year: num(r.FY), id: r.PROP_ID || r.LOC_ID }; } },
    { id: 'md', st: 'MD', name: 'Maryland Department of Assessments and Taxation', url: 'https://mdgeodata.md.gov/imap/rest/services/PlanningCadastre/MD_PropertyData/MapServer/0', page: 'https://sdat.dat.maryland.gov/RealProperty/', zip: 'ZIPCODE',
      where: function (a, L) { var z = String(L.ZIP || '').slice(0, 5); return 'STRTNUM=' + a.no + ' AND ' + (/^\d{5}$/.test(z) ? "ZIPCODE='" + z + "' AND " : '') + like('ADDRESS', '', a); }, text: function (r) { return r.ADDRESS; }, out: 'ADDRESS,ZIPCODE,JURSCODE,DESCTOWN,NFMTTLVL,ACCTID',
      read: function (r) { return Object.assign({ val: num(r.NFMTTLVL), id: String(r.ACCTID || '').trim() }, mdRate(r.JURSCODE, String(r.DESCTOWN || '').replace(/^[A-Z]{4} /, ''))); } },
    /* Phoenix area: the parcel has the taxed value and the city, the Census address finder names the school districts, and the rates add up from there */
    { id: 'maricopa', st: 'AZ', county: 'Maricopa', name: 'Maricopa County, AZ assessor', url: 'https://gis.mcassessor.maricopa.gov/arcgis/rest/services/Parcels/MapServer/0', page: 'https://treasurer.maricopa.gov/', zip: 'PHYSICAL_ZIP',
      where: function (a) { return "PHYSICAL_STREET_NUM='" + a.no + "' AND " + like('PHYSICAL_ADDRESS', '', a); }, text: function (r) { return String(r.PHYSICAL_ADDRESS || '').split(/\s{3,}/)[0]; },
      out: 'PHYSICAL_ADDRESS,PHYSICAL_ZIP,APN,TAX_YR_PREV,LPV_PREV,FCV_PREV,LPV_CUR,FCV_CUR,JURISDICTION,SUBNAME,LATITUDE,LONGITUDE',
      /* A home finished this year still has the empty lot's value on the last roll, so the newer one is used */
      read: function (r) { var old = num(r.FCV_PREV), now = num(r.FCV_CUR), n = !old || now > old * 1.5; return { val: n ? now : old, lpv: num(n ? r.LPV_CUR : r.LPV_PREV), town: up(r.JURISDICTION), sub: up(r.SUBNAME), year: +r.TAX_YR_PREV + (n ? 1 : 0), id: r.APN, lat: num(r.LATITUDE), lon: num(r.LONGITUDE) }; },
      then: { geo: function (g) { return { schools: g.schools || [] }; } } },
    /* Las Vegas: the city's copy of the county roll. LY = the values behind this year's bills */
    /* The city's map has the county's values for Chattanooga and writes "4310 06TH AVE" */
    { id: 'chattanooga', st: 'TN', county: 'Hamilton', name: 'Hamilton County, TN assessor', url: 'https://pwgis.chattanooga.gov/arcgis/rest/services/Misc/Parcels/FeatureServer/0', page: 'https://assessor.hamiltontn.gov/',
      where: function (a) { return like('ADDRESS', a.no + ' ', a); }, text: function (r) { return String(r.ADDRESS || '').replace(/\b0(\d(ST|ND|RD|TH))\b/, '$1'); }, out: 'ADDRESS,APPVALUE,TAX_MAP_NO,OWNERNAME1,OWNERNAME2,SALE1DATE,SALE1CONSD',
      deed: function (r) { return Object.assign(who(r.OWNERNAME1, r.OWNERNAME2), { sold: iso(r.SALE1DATE), paid: num(r.SALE1CONSD) }); }, read: function (r) { return { val: num(r.APPVALUE), id: r.TAX_MAP_NO }; }, then: { geo: function (g) { return { at: spotOf(g) }; }, skip: true } },
    { id: 'davidson', st: 'TN', county: 'Davidson', name: 'Davidson County, TN assessor', url: 'https://services2.arcgis.com/HdTo6HJqh92wn4D8/arcgis/rest/services/Parcels_view/FeatureServer/0', page: 'https://www.padctn.org/',
      addr: 'PropAddr', out: 'PropAddr,PropZip,TotlAppr,ParID,Owner,OwnDate,SalePrice', zip: 'PropZip', deed: function (r) { return Object.assign(who(r.Owner), { sold: iso(r.OwnDate), paid: num(r.SalePrice) }); }, read: function (r) { return { val: num(r.TotlAppr), id: r.ParID }; },
      then: { geo: function (g) { return { at: spotOf(g) }; }, skip: true } },
    { id: 'clark', st: 'NV', county: 'Clark', name: 'Clark County, NV tax roll', url: 'https://services1.arcgis.com/F1v0ufATbBQScMtY/ArcGIS/rest/services/CC_PARCELS_SHP/FeatureServer/1', page: 'https://trweb.co.clark.nv.us/',
      where: function (a) { return 'STRNO=' + a.no + ' AND ' + like('STRNAME', '', a); }, text: function (r) { return [r.STRNO, r.STRDIR, r.STRNAME, r.STRTYPE].join(' '); }, out: 'PARCEL,TAXDIST,STRNO,STRDIR,STRNAME,STRTYPE,CONSTYR,LANDVAL1,LANDVAL2,IMPVAL,LYLNDVAL,LYIMPVAL',
      read: function (r) { var now = (num(r.LANDVAL1) || 0) + (num(r.LANDVAL2) || 0) + (num(r.IMPVAL) || 0), old = (num(r.LYLNDVAL) || 0) + (num(r.LYIMPVAL) || 0), av = !old || now > old * 1.5 ? now : old; return { av: av, val: Math.round(av / 0.35), per: nvRate(r.TAXDIST), built: num(r.CONSTYR), id: r.PARCEL }; } },
    { id: 'philly', st: 'PA', county: 'Philadelphia', name: 'Philadelphia Office of Property Assessment', page: 'https://property.phila.gov/', zip: 'zip_code',
      link: function (a) { return 'https://phl.carto.com/api/v2/sql?q=' + encodeURIComponent('select parcel_number,location,street_direction,zip_code,market_value,homestead_exemption,exempt_building,exempt_land from opa_properties_public where ' + like('location', a.no + ' ', a) + ' limit 60'); },
      text: function (r) { var d = up(r.street_direction); return String(r.location || '').replace(/^(\S+) (?![NSEW] )/, '$1 ' + (d ? d + ' ' : '')); },
      read: function (r) { return { val: num(r.market_value), off: Math.max(0, (num(r.exempt_building) || 0) + (num(r.exempt_land) || 0) - (num(r.homestead_exemption) || 0)), id: r.parcel_number }; } },
    { id: 'dc', st: 'DC', name: 'DC Office of Tax and Revenue', url: 'https://maps2.dcgis.dc.gov/dcgis/rest/services/DCGIS_DATA/Property_and_Land_WebMercator/MapServer/40', page: 'https://mytax.dc.gov/', zipFrom: 'PREMISEADD',
      where: function (a) { return like('PREMISEADD', a.no + ' ', a); }, text: function (r) { return String(r.PREMISEADD || '').replace(/ WASHINGTON.*$/, ''); }, out: 'PREMISEADD,SSL,CLASSTYPE,NEWTOTAL,ASSESSMENT,ANNUALTAX,CY1BAL,CY2BAL,PY1BAL,PY2BAL,PY3BAL',
      read: function (r) { return { val: num(r.NEWTOTAL) || num(r.ASSESSMENT), bill: num(r.ANNUALTAX), cls: String(r.CLASSTYPE || ''), back: ['CY1BAL', 'CY2BAL', 'PY1BAL', 'PY2BAL', 'PY3BAL'].reduce(function (s, k) { return s + (num(r[k]) || 0); }, 0), id: r.SSL }; } },
    { id: 'lakeil', st: 'IL', county: 'Lake', name: 'Lake County, IL assessor', url: 'https://maps.lakecountyil.gov/arcgis/rest/services/GISMapping/WABParcels/MapServer/12', page: 'https://www.lakecountyil.gov/', zip: 'situs_addr_zip_legdat',
      where: function (a) { return "situs_cmptaddr_number_legdat='" + a.no + "' AND " + like('situs_addr_line_1', '', a); }, text: function (r) { return r.situs_addr_line_1; }, out: 'PIN,situs_addr_line_1,situs_addr_zip_legdat,assess_total_taxyr,MUNI_NAME',
      read: function (r) { var av = num(r.assess_total_taxyr); return { av: av, val: av ? av * 3 : null, town: up(r.MUNI_NAME), per: pick(R.lakeil, r.MUNI_NAME), id: r.PIN }; } }
  ].concat([['Elkhart', 20], ['Dearborn', 15], ['Floyd', 22], ['Hamilton', 29], ['Hendricks', 32], ['Johnson', 41], ['Morgan', 55]].map(function (c) {
    /* No open map here, but the state's bill file has the address, the value and the bill of every home */
    return { id: c[0].toLowerCase(), st: 'IN', county: c[0], name: 'Indiana tax bill file for ' + c[0] + ' County, IN', page: GATE, zip: 'z', link: function (a) { return 'data/tax/in' + c[1] + '/' + ('0' + a.no).slice(-2) + '.json'; }, text: function (r) { return r.a; },
      read: function (r) { return Object.assign({ val: r.v, rent: r.r, id: r.id }, inBill(r.b, r.y)); } };
  }));
  var SALE = 'https://gis.indy.gov/server/rest/services/TaxSaleViewer/TaxSaleParcels_BuildingBlocks/MapServer/0';
  /* Las Vegas area: rate per $100 by tax district. The first digits name the city, a few districts differ */
  function nvRate(d) { d = String(d || ''); return R.nv[d] || R.nv[d.slice(0, 2)] || R.nv[d.slice(0, 1)] || null; }
  /* Phoenix area: county-wide + city + school districts + the bond district of some subdivisions, percent of the assessed value (10% of the limited value) */
  function azRate(rec) {
    var A = R.az, t = A.city[rec.town], sum = A.all + (t || 0), got = false, un = t === undefined, cfd = 0, none = false;
    (rec.schools || []).forEach(function (n) { var k = up(n).replace(/ (UNION HIGH |UNIFIED |ELEMENTARY )?(SCHOOL )?DISTRICT.*$/, ''), m = /HIGH/i.test(n) ? A.high : /UNIFIED/i.test(n) ? A.unified : A.elem; if (/NOT DEFINED/i.test(n)) none = true; else if (m[k]) { sum += m[k]; if (m !== A.high) got = true; } });
    if (none && un) return { r: A.suncity, acc: 93, fee: 0 };
    if (!got) return null;
    A.cfd.forEach(function (c) { if (!cfd && c[0] === rec.town && rec.sub.indexOf(c[1]) === 0) cfd = c[2]; });
    return { r: Math.round((sum + cfd) * 1e4) / 1e4, fee: A.fee[rec.town] || 0, acc: un ? 80 : cfd ? 88 : A.fee[rec.town] ? 90 : A.sure.indexOf(rec.town) >= 0 ? 98 : 94, un: un, cfd: cfd };
  }
  function soda(set, out, where, n) { return 'https://datacatalog.cookcountyil.gov/resource/' + set + '.json?$limit=' + n + '&$select=' + encodeURIComponent(out) + '&$where=' + encodeURIComponent(where); }
  function pin14(p) { return String(p).replace(/\D/g, ''); }
  /* "7.025:12001 12002;..." turned into {code: percent}, once */
  var CODES = null;
  function cookRate(code) { if (!CODES) { CODES = {}; String(R.cook || '').split(';').forEach(function (g) { var p = g.split(':'); (p[1] || '').split(' ').forEach(function (c) { CODES[c] = +p[0]; }); }); } return CODES[String(code)] || null; }
  /* ---------- rates by place (tax-places.js) ---------- */
  var LISTS = {};
  function list(s) { if (!s) return {}; if (!LISTS[s]) { var m = LISTS[s] = {}; s.split(',').forEach(function (x) { var i = x.lastIndexOf(' '); m[x.slice(0, i)] = +x.slice(i + 1); }); } return LISTS[s]; }
  function saint(s) { return up(s).replace(/-/g, ' ').replace(/\bSAINT\b/g, 'ST').replace(/\bMT\b/g, 'MOUNT'); }
  /* What the Census address finder says about where a home is */
  function spotOf(g) { return { county: String(g.countyName || '').replace(/ County$/, ''), city: g.place && g.place.kind === 'city' ? g.place.basename : '', unit: g.cousub ? g.cousub.name : '', schools: g.schools || [] }; }
  function names(rows) { var k = {}; rows.forEach(function (r) { var n = (r.attributes || r).name; if (n && String(n).trim()) k[n] = 1; }); return Object.keys(k); }
  /* The school district whose name fits best; the state shortens the names, so the longest one that fits wins */
  function schoolIn(m, schools) { var best = '', all = Object.keys(m); (schools || []).forEach(function (s) { s = ' ' + saint(s); all.forEach(function (k) { if (k.length > best.length && s.indexOf(' ' + saint(k)) >= 0) best = k; }); }); return best; }
  /* Michigan: the city or township, then the school district inside it. The bill adds a 1% collection fee. */
  function miRate(c, at) {
    var raw = at && pick(P.mi, c); if (!raw) return null;
    var U = {}, V = {}; raw.split(';').forEach(function (x) { var i = x.indexOf('='), u = saint(x.slice(0, i)), m = U[u] = {}; x.slice(i + 1).split(',').forEach(function (y) { var j = y.lastIndexOf(' '), k = y.slice(0, j); if (k.charAt(0) !== '@') { m[k] = +y.slice(j + 1); return; } k = k.slice(1).split('/'); var v = V[saint(k[0])] = V[saint(k[0])] || {}; v[k[1]] = +y.slice(j + 1); }); });
    var u = saint(at.unit).replace(/^(CITY|VILLAGE) OF (.*)$/, function (a, b, n) { at = Object.assign({}, at, { city: n }); return ''; }).replace(/( CHARTER)? TOWNSHIP$/, ' TWP'), city = saint(at.city), m = city && (U[city + ' CITY'] || U[city + ' VILLAGE CITY'] || V[city]) || U[u] || U[u.replace(/ CITY$/, '') + ' CITY'], keys = m ? Object.keys(m) : [];
    if (!keys.length) return null; var s = schoolIn(m, at.schools), v = keys.map(function (k) { return m[k]; }).sort(function (a, b) { return a - b; });
    return { mills: Math.round((s ? m[s] : v[v.length >> 1]) * 1.01 * 1e4) / 1e4, sure: !!s || keys.length === 1, where: titled(city && (U[city + ' CITY'] || V[city]) ? city : u.replace(/ TWP$/, ' Township')) + (s ? ', ' + titled(s) + ' schools' : '') };
  }
  /* Texas: a home's rate is the sum of every unit it sits in, per $100 */
  function txSchool(s) { return up(s).replace(/\b(INDEPENDENT|CONSOLIDATED|COMMON|MUNICIPAL|SCHOOL|DISTRICT|COUNTY LINE|CONS)\b/g, ' ').replace(/\bFT\b/, 'FORT').replace(/\bMT\b/, 'MOUNT').replace(/[^A-Z0-9]+/g, ' ').trim(); }
  function unitsOf(codes, rates) { var m = list(rates), sum = 0, miss = 0, school = false; String(codes || '').split(',').forEach(function (c) { c = c.trim(); if (!c || c === 'CAD') return; if (m[c] === undefined) { miss++; return; } if (/^S/.test(c)) school = true; sum += m[c]; }); return school && sum > 1 ? { per: Math.round(sum * 1e4) / 1e4, miss: miss } : null; }
  function waterKey(s) { return up(s).replace(/HARRIS COUNTY/, 'HC').replace(/\bC N P\b/, 'CNP').replace(/\b(COUNTIES|COUNTY|CNTIES|CNTY|CO|THE)\b/g, ' ').replace(/FT BEND/, 'FORT BEND').replace(/FRWY/, 'FREEWAY').replace(/CRK/, 'CREEK').replace(/[^A-Z0-9]+/g, ' ').replace(/\b0+(\d)/g, '$1').replace(/ +/g, ' ').trim(); }
  function txRate(c, at, rec) {
    if (rec && rec.units) return { per: rec.units.per, sure: !rec.units.miss, own: true, how: 'every tax unit on the home\'s own record' };
    if (!at) return null; c = at.county || c; var co = pick(list(P.txCounty), c), S = list(P.txSchool), sch = null, cn = '|' + up(c); if (co === null) return null;
    at.schools.forEach(function (x) { var k = txSchool(x); if (sch === null) sch = pick(S, k + cn) || pick(S, k); if (sch !== null && !at.k) at.k = k; }); if (sch === null) return null;
    var city = at.city ? pick(list(P.txCity), at.city + cn) || pick(list(P.txCity), at.city) : null, col = pick(list(P.txCollege), at.k) || 0, sum = co + (pick(list(P.txSpecial), c) || 0) + sch + (city || 0) + col, sure = !at.city || city !== null, extra = [];
    ((rec && rec.water) || []).forEach(function (w) { var r = pick(list(P.harrisWater), waterKey(w)); if (r === null) { r = 0.5; sure = false; } sum += r; extra.push('water district'); });
    ((rec && rec.fire) || []).forEach(function (f) { var m = /ESD (\d+)/.exec(f), r = m && pick(list(P.harrisFire), m[1]); if (r) { sum += r; extra.push('fire district'); } });
    return { per: Math.round(sum * 1e4) / 1e4, sure: sure, city: at.city, own: !!(rec && rec.water), how: 'the 2025 rates for the county, ' + (at.city ? 'the city of ' + at.city + (city === null ? ' (no rate on file)' : '') + ', ' : '') + titled(at.k) + ' schools' + (extra.length ? ' and the ' + extra.filter(function (x, i) { return extra.indexOf(x) === i; }).join(' and ') : '') };
  }
  /* Georgia: county and schools, then the city's own rate, or the county's extra rate outside the cities */
  function gaRate(c, at) {
    var g = at && pick(P.ga, at.county || c); if (!g) return null; if (g[2] === 'all') return { mills: Math.round((g[0] + g[1]) * 1e3) / 1e3, where: (at.county || c) + ' County' };
    var x = at.city ? pick(g[2], at.city) : g[1]; return x === null ? null : { mills: Math.round((g[0] + x) * 1e3) / 1e3, where: at.city || (at.county || c) + ' County, outside the cities' };
  }
  /* Tennessee: the state lists the whole rate of every town; a town that is not on the list has no tax of its own. The law taxes a building with two or
     more rental units as a business, on 40% of its value and not 25% (T.C.A. 67-5-501), and Memphis has its duplexes in the class for that */
  function tnRate(c, at) {
    var t = at && pick(P.tn, at.county || c); if (!t) return null; var town = String(at.city || '').replace(/-[a-z]+ metropolitan.*$|[\/,].*$/i, ''), x = town ? pick(t[2], town) : null;
    return { per: x || t[0], share: t[1], where: town || (at.county || c) + ' County, outside the cities' };
  }
  function many(L) { return /multi|duplex|triplex|quad|apartment|five_plus/i.test(L.Type || ''); }
  /* The units its rent counts, with their beds (rents.js; TK and RL are the page's). null for one home */
  function rentals(L) { var id = L['Lead ID']; return many(L) && root.RENTS ? root.RENTS.of(L, ((root.TK || {})[id] || {}).u || ((root.RL || {}).units || {})[id]) : null; }
  /* Ohio's code for what stands on a parcel: 5.. is a home for one to three families or a condo, 4.. and 3.. a business, which starts at four rentals (OAC 5703-25-10) */
  function biz(code) { code = String(code == null ? '' : code).trim(); return code ? /^[34]/.test(code) : undefined; }
  /* Nobody lives there: empty land, parking, a shop. Homes are 51. to 59., apartments 401 to 403 and 409 */
  function yard(code) { code = String(code == null ? '' : code).trim(); return code && !/^(5[1-9]|40[1239])/.test(code) || undefined; }
  function placed(L) { var st = up(L.State), c = county(L); return st === 'TX' ? pick(list(P.txCounty), c) !== null || !c : st === 'MI' ? !!pick(P.mi, c) : st === 'GA' ? !!pick(P.ga, c) : st === 'TN' ? !!pick(P.tn, c) : false; }
  /* Maryland: county rate (lower inside some towns) + county-wide special levies + town rate + state rate, per $100 */
  function mdRate(juris, town) { var m = pick(R.md, juris); if (!m) return {}; var t = town && pick(m[2], town), odd = !!town && !t;
    return { per: Math.round(((t ? t[0] + t[1] : m[0]) + m[1] + R.mdState) * 1e4) / 1e3, town: t ? town : '', acc: odd ? 80 : juris === 'MONT' && t ? 85 : m[1] ? 88 : 90 }; }
  function source(L) { var st = up(L.State), c = up(county(L)); return SRC.filter(function (s) { return s.st === st && (!s.county || up(s.county) === c) && (!s.city || up(s.city) === up(L.City)); })[0] || null; }
  /* Some county servers do not answer from abroad. When the county fails, or has not answered after a few seconds, the CRM backend
     asks it instead (COSTS.api.via, set by the page). A county that needed that once goes straight to the backend from then on. */
  var FAR = {}, API = {};
  function direct(url, ms) {
    return new Promise(function (ok, no) { var t = setTimeout(function () { no(new Error('timeout')); }, ms);
      fetch(url).then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); }).then(function (j) { clearTimeout(t); if (j.error) no(new Error(j.error.message || 'refused')); else ok(Array.isArray(j) ? j : j.rows || j.features || []); }, function (e) { clearTimeout(t); no(e); }); });
  }
  function getJSON(url, ms) {
    ms = ms || 15000; if (!API.via || url.indexOf('/rest/services/') < 0) return direct(url, ms); /* the backend only reads map services */
    var host = url.split('/')[2];
    return new Promise(function (ok, no) {
      var done = false, left = 2, asked = false, err = null, t = null;
      function win(rows) { if (!done) { done = true; clearTimeout(t); ok(rows); } }
      function lose(e) { err = err || e; if (!--left && !done) { done = true; no(err); } }
      function ask() { if (asked || done) return; asked = true; clearTimeout(t); API.via(url).then(function (rows) { if (!Array.isArray(rows)) throw new Error('no answer'); if (!done) FAR[host] = 1; win(rows); }).catch(lose); }
      if (FAR[host]) { left = 1; ask(); return; }
      t = setTimeout(ask, ms > 30000 ? 15000 : 5000);
      direct(url, ms).then(win, function (e) { lose(e); ask(); });
    });
  }
  function qurl(u, where, out, g) { return u + '/query?f=json&returnGeometry=false&resultRecordCount=60&outFields=' + encodeURIComponent(out) + '&where=' + encodeURIComponent(where) + (g || ''); }
  function around(g, k) { return '&geometryType=esriGeometryEnvelope&inSR=4326&spatialRel=esriSpatialRelIntersects&geometry=' + [g.lon - k * 1.35, g.lat - k, g.lon + k * 1.35, g.lat + k].map(function (x) { return x.toFixed(6); }).join(','); }
  /* Match on the address only when it is certain. Two different parcels that both fit = no match. */
  function choose(s, rows, a, L, near) {
    var zip = String(L.ZIP || '').slice(0, 5), hit = [];
    rows.forEach(function (f) { var r = f.attributes || f, t = s.text ? s.text(r) : r[s.addr]; if (s.first || s.zipIn) t = String(t || '').split(',')[0]; var b = parseAddr(t); if (!(near ? alike(a, b) : sameAddr(a, b))) return;
      var z = s.zip ? r[s.zip] : s.zipFrom ? (String(r[s.zipFrom] || '').match(/\b(\d{5})(?:[- ]\d{4})?\s*$/) || [])[1] : s.zipIn ? (String(r[s.addr]).match(/(\d{5})\s*$/) || [])[1] : null; z = String(z || '').slice(0, 5);
      if (zip && /^\d{5}$/.test(z) && z !== '00000' && z !== zip) return; hit.push({ x: s.deed ? Object.assign(s.read(r), { deed: s.deed(r) }) : s.read(r), ex: exact(a, b) }); });
    var e = hit.filter(function (h) { return h.ex; }); if (e.length) hit = e;
    hit = hit.map(function (h) { return h.x; }); if (!hit.length) return null;
    /* A yard or a parking lot with the home's address is not the home */
    var built = hit.filter(function (x) { return !x.yard; }); if (built.length) hit = built; hit.forEach(function (x) { delete x.yard; });
    var k = {}; hit.forEach(function (x) { k[x.id || ''] = x; }); return Object.keys(k).length === 1 ? hit[0] : null;
  }
  /* No record of the home itself: its address still says which city, county and schools it pays */
  function lookup(L) { return find(L).then(function (x) { if (!x.none || !placed(L) || !API.geo) return x; return API.geo(L).then(function (g) { x.at = spotOf(g); return x; }, lost(x)); }); }
  function lost(x) { return function (e) { if (/could not place/.test(e && e.message)) return x; throw e; }; }
  function point(x) { return '&geometryType=esriGeometryPoint&inSR=4326&spatialRel=esriSpatialRelIntersects&geometry=' + x.lon + ',' + x.lat; }
  function find(L) {
    var s = source(L), a = parseAddr(L.Address);
    if (!s) return Promise.resolve({ none: 'no-source' }); if (!a) return Promise.resolve({ none: 'no-match', src: s.name });
    if (!many(L) && /\b(apt|unit|ste|#)\b|#/i.test(L.Address)) return Promise.resolve({ none: 'unit', src: s.name }); /* a whole building is on one parcel, whatever unit its listing names */
    var spot = !s.near ? Promise.resolve('') : API.geo ? API.geo(L).then(function (g) { return around(g, s.near); }, function (e) { if (/could not place/.test(e && e.message)) return null; throw e; }) : Promise.reject(new Error('no address finder'));
    function ask(a) { return spot.then(function (g) { return g === null ? [] : getJSON(s.link ? s.link(a, L) : qurl(s.url, s.where ? s.where(a, L) : like(s.addr, a.no + (a.alt ? '%' : ' '), a), s.out, g), s.slow ? 40000 : 20000); }).then(function (rows) { return choose(s, rows, a, L); }); }
    /* "471-473 Oxford Ave" can sit under either number */
    return ask(a).then(function (x) { return x || !a.alt ? x : ask(Object.assign({}, a, { no: a.alt, alt: a.no })); }).then(function (x) {
      /* The county may write the street another way: Baxter St for Baxter Ave, 1925& 1927 Preston for 1927 Preston. So the parcels with this number within 300 yards are looked at too */
      var by = s.no || s.addr && function (n) { return s.addr + " LIKE '%" + n + " %'"; }; if (x || !by || !(API.spot || API.geo)) return x;
      return (API.spot || API.geo)(L).then(function (g) { return getJSON(qurl(s.url, by(a.no), s.out, around(g, 0.0025)), s.slow ? 40000 : 20000).then(function (rows) { return choose(s, rows, a, L, true); }); }, function () { return null; });
    }).then(function (x) {
      if (!x) return { none: 'no-match', src: s.name };
      return [].concat(s.then || []).reduce(function (p, h) { return p.then(function (x) { if (h.point && !x.none) return x.lat ? getJSON(qurl(h.url, h.where(x), h.out, point(x))).then(function (r) { return Object.assign(x, h.all(r)); }) : x; if (!x.none && h.geo) return (API.geo ? API.geo(Object.assign({}, L, { __lat: x.lat, __lon: x.lon })) : Promise.reject(new Error('no address finder'))).then(function (g) { return Object.assign(x, h.geo(g)); }, h.skip ? lost(x) : null); return x.none ? x : getJSON(h.link ? h.link(x) : qurl(h.url, h.where(x), h.out)).then(function (r) { if (!r.length) return { none: 'no-match', src: s.name }; return Object.assign(x, h.read(r[0].attributes || r[0])); }); }); }, Promise.resolve(x));
    }).then(function (x) { if (x.none) return x; x.src = s.name; x.page = s.page || '';
      /* Bill, fees and back taxes. The county record stands without them, so one that fails is only noted */
      return !s.more ? x : Promise.all(s.more(x).map(function (p) { return p.catch(function () { return { gap: 1 }; }); })).then(function (l) { l.forEach(function (o) { Object.assign(x, o); }); return x; }); });
  }

  /* Charges this big on an Indiana bill are liens and cleanups, not the yearly fees (fewer than 1 home in 100 has more than $300) */
  function oneTime(rec) { return rec.other > 300 ? rec.other : 0; }

  /* ---------- tax after the sale ---------- */
  function money(n) { return '$' + Math.round(n).toLocaleString('en-US'); }
  function titled(s) { return String(s || '').toLowerCase().replace(/\b[a-z]/g, function (x) { return x.toUpperCase(); }); }
  function pct(x) { return (Math.round(x * 10000) / 100) + '%'; }
  var OHC = 1 - (R.ohCredit || 0.093); /* the 10% non-business credit covers most, not all, Ohio levies */
  /* buy = the price Leo is offering, asking price when he has not set one. It only matters where a sale sets the county's value. `by` lets the calculator
     work the tax out again for any price without coming back here: (price, up to cap) x per + add */
  function tax(L, rec, buy) {
    var st = up(L.State), c = county(L), price = num(L['List Price']) || 0, est = num(L['Value Est']) || price, city = String(L.City || '').trim();
    var at = rec && rec.at; if (rec && rec.none) rec = null; price = price || est; buy = +buy > 0 ? +buy : price; var paid = buy === price ? 'price ' : 'your price of ';
    function by(o, per, cap, add) { o.by = { per: per, cap: cap || 0, add: add || 0 }; return o; }
    var v = rec && rec.val > 0 ? rec.val : rec && rec.sev > 0 ? rec.sev * 2 : null;
    if (v && v < R.partial * Math.min(price, est)) { rec = null; v = null; }
    /* With no county record, the best guess at the county's value is a share of the midpoint of asking price and value estimate */
    var mid = Math.sqrt(price * est), base = v || mid * (R.share[st] || 1), who = (v ? 'county value ' : 'likely county value ') + money(base), kind = v ? 'record' : 'rate', eff;
    /* Homes revalued this year: what this one's own new value does to the next bill. Voted levies bring in the same total, so only a rise above the county's average moves a bill much */
    /* Ohio taxes four or more rentals as a business: a higher rate and no state credit. The county's own kind of building decides; where it is not known, the units do */
    var B = R.ohBiz, flats = st === 'OH' && B && (rentals(L) || {}).units >= 4, four = st === 'OH' && !!B && (v && rec.biz !== undefined ? rec.biz : flats);
    var asBiz = four ? flats ? ', the business rate Ohio charges on four or more units' : ', the business rate, because the county has it on file as one' : '';
    var next = nextBill(rec, v, st === 'OH' && pick(R.reval, c), c, four && pick(B.grow, c));
    function out(yr, k, how, acc) {
      acc = rec && rec.acc && k === 'record' ? rec.acc : acc || 100 - (pick(R.err, st + '|' + c) || pick(R.err, st) || R.errAny); if (k === 'record' && st === 'OH' && pick(R.reval, c)) acc -= next.far ? 14 : 3;
      /* Indiana updates values every year from sales, so one far under the price is likely to be raised */
      var low = k === 'record' && st === 'IN' && v < price * 0.3; if (low) acc -= 12;
      return { yr: Math.round(yr), kind: k, how: how, acc: acc, src: k === 'record' && rec ? rec.src : '', page: rec && rec.page || '', now: rec && rec.bill > 0 ? rec.bill : null, nowYear: rec && rec.year || null, back: rec && rec.back != null ? rec.back : null, note: k === 'record' && st === 'OH' && pick(R.reval, c) ? next.note || c + ' County raised home values about ' + pick(R.reval, c) + '% on average for 2026. This is still on the older value, so the bills mailed from January 2027 can be higher.' : low ? 'The county has this home at only ' + money(v) + ', far under the asking price. Indiana updates values every year from sales, so later bills can be much higher.' : '' }; }
    if (st === 'AL') { var a = pick(R.al, c); if (a) { var m = pick(a.cities, city); if (m === null) m = a.base; return out(base * 0.2 * m / 1000, kind, who + ' x 20% (the investor class) x ' + m + ' mills', v ? 95 : 0); } }
    if (st === 'OH') {
      /* Street fees go by the length of the lot: about 2% of an apartment building's bill, so a large one can pay more than $300 every year */
      var most = four && v ? Math.max(300, v * 0.0017) : 300;
      if (v && rec.land > 0) { var extra = rec.fees > most, city2 = extra ? four ? rec.land * 0.02 : pick(R.fees, 'OH|' + city) || 22 : rec.fees || 0;
        return out(rec.land + city2, 'record', 'the ' + rec.year + ' county bill: ' + money(rec.land) + ' of tax' + (rec.credit > 1 ? ' once the live-in owner\'s discount of ' + money(rec.credit) + ' comes off' : '') + (city2 >= 1 ? ' plus ' + money(city2) + ' of flat fees' : '') + (extra ? '. The bill also had ' + money(rec.fees - city2) + ' of special charges, left out here because they are often one-time (mowing, cleanup, unpaid water)' : '') + '. A sale does not reset it', 99); }
      var usual = v && (rec.eff ? rec.eff * 0.35 / 1000 * (four ? 1 : OHC) : four ? pick(B.bill, c) || pick(R.bill, c) * B.fit : pick(R.bill, c));
      if (v && rec.bill > 0) {
        if (usual && (rec.bill < usual * v * 0.7 || rec.bill > usual * v * 1.4)) return out(usual * v, 'record', who + ' x the usual ' + pct(usual) + asBiz + '. The seller\'s own bill of ' + money(rec.bill) + ' is not used because it has a discount or extra charges in it', 80);
        var lost = rec.owner ? rec.bill * 0.025 : 0; return out(rec.bill + lost, 'record', 'the county bill of ' + money(rec.bill) + (lost ? ' plus the 2.5% owner discount a landlord loses' : '') + '. A sale does not reset it', 99);
      }
      if (v && usual) return out(usual * v, 'record', who + ' x the usual ' + pct(usual) + asBiz, 97);
      /* Akron's street fees are not in the county's file until the bills are made, so the usual amount stands when the file shows less */
      var usualFee = pick(R.fees, 'OH|' + city) || 0, own = v && rec.fees > usualFee, big = own && rec.fees > most, fee = own && !big ? rec.fees : usualFee, feeT = big ? ', plus ' + money(fee) + ' of usual street fees. The bill also carries ' + money(rec.fees - fee) + ' of special charges, left out because they are often one-time' : own ? fee >= 1 ? ', plus the ' + money(fee) + ' of flat fees on this home' : '' : fee ? ', plus about ' + money(fee) + ' of street and city fees on the bill' : '';
      if (v && rec.net) { var net = rec.net * (four && c === 'Stark' ? B.fit : 1); return out(v * 0.35 * net / 1000 + fee, 'record', who + ' x 35% x ' + net.toFixed(1) + (four ? ' mills' + asBiz : ' mills after credits, the rate on real 2025 bills') + feeT + '. A sale does not reset it', four ? 90 : 99); }
      var mills = v && rec.mills || pick(pick(R.oh, c), city), nbc = v && rec.nbc || pick(R.ohNbc, city) || R.ohCredit;
      if (four && mills) { mills = pick(B.mills, String(mills)) || mills * OHC * B.fit; nbc = 0; }
      if (v && mills) return out(v * 0.35 * mills / 1000 * (1 - nbc) + fee, 'record', who + ' x 35% x ' + mills.toFixed(1) + ' mills' + (asBiz || ', less the ' + pct(nbc) + ' state credit') + feeT + (c === 'Lucas' ? '. Street service fees on the bill are extra, and the county map does not show them' : '') + '. A sale does not reset it', c === 'Summit' ? 99 : 90);
    }
    if (st === 'WI' && rec && rec.bill > 0) return out(rec.bill, 'record', 'the ' + (rec.year || 'last') + ' bill on the state tax roll, without the owner\'s lottery credit. A sale does not reset it', 98);
    if (!v && (eff = four && pick(B.cty, c) || pick(R.cty, st + '|' + c))) return out(mid * eff, 'rate', 'what county records show for our other ' + (four ? 'buildings with four or more units' : 'leads') + ' in ' + c + ' County, ' + pct(eff) + ' of ' + money(mid) + ' (between asking price and value)');
    var inFee = v && rec.other >= 1 && !oneTime(rec) ? rec.other : 0, inText = inFee ? ', plus ' + money(inFee) + ' of flat fees on the bill' : v && oneTime(rec) ? '. The bill also had ' + money(rec.other) + ' of special charges, left out here because they are often one-time (mowing, cleanup, unpaid water).' : '';
    if (st === 'IN' && v && rec.rent) return out(v * rec.rent + inFee, 'record', who + ' x ' + pct(rec.rent) + ', what rentals in its tax district pay' + inText, 96);
    if (st === 'IN') { var r = v && rec.rate || pick(R.inCity, city), ref = v && rec.ref || pick(R.inCityRef, city) || [0, 0]; if (v || r) { r = r || 2.2;
      /* The state caps a rental at 2% of value, but school levies the voters passed are added on top of that cap */
      var kept = 1 - R.inDeduct, own = (r - ref[0]) / 100 * kept, cap = own > 0.02; eff = Math.min(0.02, own) + ref[1] / 100 * kept;
      return out(base * eff + inFee, kind, who + ' x ' + pct(eff) + (cap ? ' (the 2% state cap for rentals' : ' (the local rate after the rental deduction') + (ref[1] ? cap ? ' plus voter-approved school tax)' : ', school tax included)' : ')') + inText, v ? 96 : 0); } }
    if (st === 'MI') { var mr = v && rec.mills ? null : miRate(at && at.county || c, at), mm = v && rec.mills || (mr ? mr.mills : v ? rec.city === 'LANSING' && rec.school === '33020' ? R.mi.Lansing : null : pick(R.mi, city));
      if (mm) { var mo = out(base / 2 * mm / 1000, kind, (v ? 'assessed value ' : 'likely assessed value ') + money(base / 2) + ' x ' + mm + ' mills (the rate for rentals' + (mr ? ' in ' + mr.where : '') + '). The tax cap comes off the year after a sale', v ? mr && !mr.sure ? 88 : 96 : mr && !mr.sure ? 72 : city === 'Detroit' ? 60 : mr && c !== 'Ingham' ? 80 : 0); mo.local = !v && !!mr; return mo; } }
    if (st === 'TX') { var tr = txRate(c, at, rec), why = tr && ' x ' + tr.per + '%, ' + tr.how + '. The owner discounts come off after a sale';
      if (tr && v) return out(v * tr.per / 100, 'record', 'county value ' + money(v) + why, rec.units ? tr.sure ? 95 : 85 : tr.own ? tr.sure ? 92 : 80 : 85);
      /* Outside the cities a water district often adds a third or more and nothing on hand says which home has one, so the county average stands when it is higher */
      var usualTx = mid * (pick(pick(R.acs, st), c) || 0) * (R.investor[st] || 1) * (R.acsFit[st] || 1);
      if (tr && (tr.city || mid * tr.per / 100 >= usualTx)) { var to = out(mid * tr.per / 100, 'rate', 'likely county value ' + money(mid) + why + (tr.city ? '' : '. Water and fire districts outside the cities often add to it'), tr.city ? tr.sure ? 87 : 75 : 70); to.local = true; return to; } }
    if (st === 'KY' && price) { var k = pick(R.ky, c); if (k) return by(out(buy * k / 100, 'rate', paid + money(buy) + ' x ' + k + ' per $100, the county\'s own rate', 92), k / 100); }
    if (st === 'FL' && price) { var f = pick(R.fl, c); if (f && v) return out(v * f / 1000, 'record', 'county just value ' + money(v) + ' x ' + f + ' mills (county average). The cap and homestead come off after a sale', 88); if (f) { return out(price * 0.85 * f / 1000, 'rate', '85% of the price, ' + money(price * 0.85) + ' x ' + f + ' mills (county average). The cap and homestead come off after a sale'); } }
    if (st === 'GA' && v && rec.mills) { var gv = Math.min(v, buy); var fl = c === 'DeKalb' ? dekalbFees(rec) : { sum: 0, text: c === 'Fulton' ? '. Trash and other flat fees on the bill are extra' : '' };
      return by(out(gv * 0.4 * rec.mills / 1000 + fl.sum, 'record', (gv < v ? paid : 'county value ') + money(gv) + ' x 40% x ' + rec.mills + ' mills' + fl.text, 95), 0.4 * rec.mills / 1000, v, fl.sum); }
    var gr = st === 'GA' && price ? gaRate(c, at) : null;
    if (gr) { var go = by(out(buy * 0.4 * gr.mills / 1000, 'rate', paid + money(buy) + ' x 40% x ' + gr.mills + ' mills, the 2025 rate for ' + gr.where, 88), 0.4 * gr.mills / 1000); go.local = 'price'; return go; }
    if (st === 'GA' && price) { var g = pick(R.ga, c); if (g) return by(out(buy * 0.4 * g / 1000, 'rate', paid + money(buy) + ' x 40% x ' + g + ' mills'), 0.4 * g / 1000); }
    if (st === 'IL' && v && rec.av && cookRate(rec.code)) { var cr0 = cookRate(rec.code); return out(rec.av * R.cookEq * cr0 / 100, 'record', 'the 2025 assessment of ' + money(rec.av) + ' x ' + R.cookEq + ' (the state multiplier) x ' + cr0 + '%, the full bill without the owner discounts a landlord does not get. A sale does not reset it', 95); }
    if (st === 'MA' && v && rec.per) { var gap = rec.year ? Math.abs(2026 - rec.year) : 2; return out(v * rec.per / 1000, 'record', 'town value ' + money(v) + (rec.year ? ' for ' + rec.year : '') + ' x $' + rec.per + ' per $1,000 in ' + titled(rec.town) + '. Some towns add up to 3% for the community fund. A sale does not reset it', 96 - 4 * Math.min(gap, 4)); }
    if (st === 'MD' && v && rec.per) return out(v * rec.per / 1000, 'record', 'state assessed value ' + money(v) + ' x $' + (rec.per / 10).toFixed(4).replace(/0+$/, '') + ' per $100 (state, county' + (rec.town ? ' and ' + rec.town : '') + '). A rise in value is phased in over 3 years, so the first bills can be lower. Trash and stormwater fees are extra in some counties');
    var az = st === 'AZ' && v && rec.lpv ? azRate(rec) : null;
    if (az) return out(rec.lpv * 0.1 * az.r / 100 + az.fee, 'record', 'the limited value of ' + money(rec.lpv) + ' x 10% x ' + az.r + '%, the local rates for a rental' + (az.fee ? ', plus about ' + money(az.fee) + ' of groundwater and lighting charges' : '') + (az.cfd ? ', with the neighborhood bond district' : '') + (az.un ? '. Outside city limits a fire district can add to it' : '') + '. A sale does not reset it, and the value can rise only 5% a year', az.acc);
    var tn = st === 'TN' ? tnRate(c, at) : null, tv = tn && (v || mid * tn.share);
    if (tn) { var tt = out(tv * (many(L) ? 0.4 : 0.25) * tn.per / 100, kind, (v ? 'county value ' : 'likely county value ') + money(tv) + ' x ' + (many(L) ? '40% (two or more rentals in one building are taxed as a business)' : '25%') + ' x ' + tn.per + '%, the 2026 rate for ' + tn.where + '. A sale does not reset it', v ? 95 : 75); tt.local = !v; return tt; }
    if (st === 'NV' && v && rec.per) return out(rec.av * rec.per / 100, 'record', 'the assessed value of ' + money(rec.av) + ' x ' + rec.per + '%, the full local rate. A sale does not reset it' + (rec.built >= 2021 ? '' : '. The bill can be lower for now, because the state lets it rise only so much a year (up to 8% for a rental) until it reaches this'), rec.built >= 2021 ? 90 : 78);
    if (st === 'PA' && v && c === 'Philadelphia') return out((v - (rec.off || 0)) * R.philly / 100, 'record', who + (rec.off ? ' less a tax break on ' + money(rec.off) + ' of it' : '') + ' x ' + R.philly + '%' + (rec.off ? '. A new-building tax break stays with the home but ends 10 years after it was built' : '. The owner discount comes off after a sale'), rec.off ? 85 : 97);
    if (st === 'DC' && v) { var empty = /^[34]/.test(rec.cls || ''); return out(v * R.dc / 100 + Math.max(0, v - R.dcTop[0]) * R.dcTop[1] / 100, 'record', who + ' x ' + R.dc + '%, the rate once someone lives in it' + (empty ? '. The city taxes it as ' + (rec.cls.charAt(0) === '4' ? 'blighted at 10%' : 'vacant at 5%') + ' right now, and that stays until you show it is lived in or being fixed with a permit' : '. The owner discounts come off after a sale'), empty ? 85 : 97); }
    if (st === 'IL' && c === 'Lake' && v && rec.per) return out(rec.av * rec.per / 100, 'record', 'the 2025 assessment of ' + money(rec.av) + ' x ' + (Math.round(rec.per * 1000) / 1000) + '%, the most common rate in ' + titled(rec.town) + ', without the owner discounts a landlord does not get. A sale does not reset it', 90);
    if (st === 'CA' && price) { var ca = pick(R.ca, c); if (ca) return by(out(buy * ca / 100, 'rate', paid + money(buy) + ' x ' + ca + '%, the county average with voter-approved debt. Newer neighborhoods can add a Mello-Roos charge', 87), ca / 100); }
    var fit = (R.acsFit[st] || 1) * (four ? B.area : 1), inv = (R.investor[st] || 1) * (st === 'TN' && many(L) ? 1.6 : 1), cc = pick(R.acsCity[st], city), cr = cc || pick(pick(R.acs, st), c);
    if (cr) { eff = cr * inv * fit; return out(mid * eff, 'area', 'the average in ' + (cc ? city : c + ' County') + ' for a rental' + (four ? ' with four or more units' : '') + ', ' + pct(eff) + ' of ' + money(mid)); }
    eff = (R.state[st] || 0.012) * fit; return out(mid * eff, 'area', 'the state average for a rental, ' + pct(eff) + ' of ' + money(mid));
  }

  /* What a sale does to the tax, state by state: [a few words for the calculator, the rule in full]. Checked Dec 2026 against
     KY: jeffersonpva.ky.gov; GA: O.C.G.A. 48-5-2(3); MI: michigan.gov transfer of ownership; FL: s. 193.1554; AL: revenue.alabama.gov, 7% cap (Act 2024-344);
     OH: lsc.ohio.gov, triennial update; IN: in.gov/dlgf, annual adjustments; CA: Prop 13. Other states only say what their own line above says. */
  var AFTER = {
    KY: ['resets to your price', 'The county sets next January\'s value at the price you pay, if it accepts the sale as a fair one on the open market.'],
    GA: ['your price caps it', 'Next year\'s value cannot be more than the price you pay.'],
    CA: ['resets to your price', 'A sale resets the value to the price you pay.'],
    MI: ['resets to the county value', 'The new value is the assessor\'s, not your price.'],
    FL: ['resets next January', 'The county sets a new market value the next January.'],
    AL: ['resets to the county value', 'The seller\'s 7% cap and owner discount end, and the county\'s full value counts from the next tax year. The county does not have to use your price.'],
    OH: ['a sale does not reset it', 'Ohio updates values every 3 years. The county may use a recent sale price then, and can correct a value sooner.'],
    IN: ['a sale does not reset it', 'Indiana updates values every year from all the sales in the area, not from one sale.']
  };
  function sale(L, t) { return AFTER[up(L.State)] || (/A sale does not reset it/.test(t.how) ? ['a sale does not reset it', ''] : /discounts? comes? off after a sale/.test(t.how) ? ['owner discounts end', ''] : ['', '']); }

  function nextBill(rec, v, avg, c, shops) {
    avg = shops || avg; if (!avg || !v || !rec.next || !(v > 0)) return {}; var up1 = rec.next / v, move = up1 / (1 + avg / 100), far = move > 1.2 || move < 0.8, t = 'The county\'s new value for this home is ' + money(rec.next) + ', ' + (up1 >= 1 ? 'up ' : 'down ') + Math.round(Math.abs(up1 - 1) * 100) + '% (' + (shops ? 'business property there rose about ' : 'the county average is about ') + avg + '%). ';
    return { far: far, note: t + (move > 1.2 ? 'That is well above average, so the bill mailed from January 2027 can be about ' + Math.round((move - 1) * 100) + '% higher than this.' : move < 0.8 ? 'That is well below average, so the bill mailed from January 2027 can be lower than this.' : 'The bill mailed from January 2027 uses it and can be a little higher.') };
  }
  /* DeKalb puts trash pickup, storm water and street lights on the tax bill. The cities of Atlanta and Decatur bill their own */
  function dekalbFees(rec) {
    if (rec.feeList) { var sum = rec.feeList.reduce(function (s, f) { return s + f[1]; }, 0); return { sum: sum, text: sum ? ', plus ' + money(sum) + ' of flat fees on the bill (' + rec.feeList.map(function (f) { return titled(f[0].replace(/^DEKALB SANI$/, 'trash pickup')).toLowerCase() + ' ' + money(f[1]); }).join(', ') + ')' : '' }; }
    return /ATLANTA|DECATUR/.test(up(rec.town)) ? { sum: 0, text: '' } : { sum: R.dekalbFee, text: ', plus about ' + money(R.dekalbFee) + ' of trash pickup and storm water fees on the bill' };
  }

  /* ---------- insurance ---------- */
  /* Two honest anchors: what landlords in the state really pay (Steadily), and a full homeowner policy for this city
     (NerdWallet) plus 25% for a rental. The middle goes in the math and both ends are shown. Cost does not rise in a
     straight line with size, so both are scaled with NerdWallet's own price-by-coverage table.
     Leo's rule (Dec 23 2026): no house is insured for under $70 a month, so nothing here goes below R.ins.min a year. */
  function curve(d) { return 470 + 5.05 * d / 1000; }
  /* A building whose listing gives no size, or only the size of one unit: 660 sqft for each 1 bed unit and 260 more for every further bed, the middle
     of the 600 buildings of the turnkey list that do say it. Its units and their beds are the ones its rent counts.
     One home without a size counts as 1,400 sqft. */
  function sizeOf(L) {
    var sq = num(L.SqFt), o = rentals(L);
    if (o && o.units && !(sq >= 300 * o.units)) return { sq: o.units * (400 + 260 * o.unitBeds), known: false };
    return sq > 300 ? { sq: sq, known: true } : { sq: 1400, known: false };
  }
  function ins(L) {
    var st = up(L.State), size = sizeOf(L), sq = size.sq;
    var cover = Math.max(100000, sq * R.rebuild), I = R.ins, hv = pick(I.city[st], L.City) || I.home[st] || I.homeUS, bc = st === 'FL' && pick(I.city.FL, L.City) ? 500000 : 400000;
    var hi = hv * curve(cover) / curve(bc) * 1.25, lo = (I.landlord[st] || I.landlordUS) * curve(cover) / curve(I.landlordCover);
    var a = Math.min(lo, hi), b = Math.max(lo, hi); var m = I.min || 0, y = Math.round((a + b) / 2); return { yr: Math.max(m, y), min: y < m, acc: Math.max(50, Math.round(100 - (b - a) / (a + b) * 100)), lo: Math.max(m, Math.round(a)), hi: Math.max(m, Math.round(b)), cover: Math.round(cover), sqft: size.known, size: sq };
  }

  /* ---------- double check ---------- */
  /* Places that set a new value when a home sells, and places that give a live-in owner a big discount:
     there the seller's bill is not what a landlord will pay. Same rules as tax_bills.py in the daily scan. */
  var RESET = 'CA FL GA KY MI SC'.split(' '), HOME = 'AL AR DC HI ID IL IN LA MS MN NM NY OK TX UT WV'.split(' ');
  /* Sets a bill against our yearly figure. ok: true = agrees, false = does not, null = cannot settle it. use = accuracy when the bill can stand in for an estimate. */
  function compare(L, yr, bill, year) {
    var st = up(L.State), off = Math.abs(bill - yr) / yr, gap = Math.round(off * 100) + '% apart', age = Math.max(0, new Date().getFullYear() - 1 - (year || 0)), home = HOME.indexOf(st) >= 0;
    if (year && age > 3) return { ok: null, text: 'It is from ' + year + ', too old to settle it' };
    if (RESET.indexOf(st) >= 0) return { ok: null, text: 'This is the seller\'s bill. A sale resets the tax here, so it cannot confirm yours' };
    var use = bill < yr * 0.25 || bill > yr * 4 || home && bill < yr * 0.8 ? 0 : (home ? 88 : 93) - 3 * age;
    if (off <= 0.15) return { ok: true, use: use, text: gap === '0% apart' ? 'The same' : gap };
    if (st === 'AL' && Math.abs(bill * 2 - yr) / yr <= 0.25) return { ok: true, use: 0, text: 'It is about half, which is what a live-in owner pays in Alabama. A landlord pays double, so it fits' };
    if (home && bill < yr) return { ok: null, use: use, text: 'It is lower, most likely because a live-in owner gets a discount you will not get' };
    return { ok: false, use: use, text: gap };
  }
  /* Counties whose bill pages the CRM cannot read, and why. The box then works the bill out and says so: it never sends the person to look it up */
  var ASK = { 'AL|Jefferson': 'Jefferson County blocks automatic reading of its bills', 'AL|Montgomery': 'Montgomery County does not publish its bills', 'OH|Lucas': 'Lucas County gives its bills only to people with an account', 'OH|Summit': 'Akron\'s bills are not in the county\'s open files until January', 'OH|Stark': 'Stark County limits how many bills can be read',
    'KY|Jefferson': 'Louisville only shows bills that were paid late', 'MI|Ingham': 'The Lansing area bill site does not allow automatic lookups', 'MI|Eaton': 'The Eaton County bill site does not allow automatic lookups', 'GA|Fulton': 'Fulton County does not publish its bills', 'IN|St. Joseph': 'St. Joseph County does not publish unpaid taxes' };
  /* The bill the owner has now, worked out from the county's value and rate. null when the record cannot say */
  function guessBill(L, rec, t) {
    var st = up(L.State), yr = t.yr, own = 'If the owner lives there, their own bill is lower.';
    if (st === 'OH') { if (rec.lives) yr *= 0.975; own = ''; }
    else if (st === 'AL') { if (rec.lives) yr /= 2; own = rec.lives ? 'The owner is taxed as living there, which is half of what a landlord pays.' : rec.lives === false ? '' : 'If the owner lives there, their own bill is about half.'; }
    else if (st === 'MI') { if (!(rec.sev > 0 && rec.taxable > 0)) return null; yr = yr * rec.taxable / rec.sev - (rec.lives || 0) * 0.018 * 1.01 * rec.taxable; own = rec.lives === undefined ? own : ''; }
    else if (st === 'GA') { var g = Math.min(rec.val, price0(L)); if (!(g > 0)) return null; yr = yr * rec.val / g; own = rec.lives ? 'The owner has a live-in discount, so their own bill is lower.' : ''; }
    else return null;
    return yr > 0 ? { yr: Math.round(yr), own: own } : null;
  }
  function price0(L) { return +L['List Price'] || Infinity; }
  /* Louisville has no open map. The county clerk's public search has every tax bill that came to it late since 2012; when it does not answer, the list
     it prints before the yearly sale of unpaid bills is used, which leaves out much of the West End. Bills not late yet are at the sheriff and in neither. */
  var CLERK = 'https://cclix.us/public/DTAX/Bills/Search/5757CB5C-F99E-4B82-B827-EE99E72281C5', PRINTED = 'https://www.jeffersoncountyclerk.org/Legal-Records/Jefferson-County-Delinquent-Property-Listing';
  var UNIT = /\b(apt|unit|trlr|lot|ste)\b|#/i;
  var LISTED = { 'KY|Jefferson': function (L) {
    var a = parseAddr(L.Address); if (!a || UNIT.test(L.Address)) return Promise.resolve(null);
    function mine(ad) { return !UNIT.test(ad) && sameAddr(a, parseAddr(ad)); }
    var ask = a.no + ' ' + (a.dir ? a.dir + ' ' : '') + a.name.replace(/^ST /, 'SAINT ');
    return (API.bill ? API.bill('louisville', ask) : Promise.reject(new Error('off'))).then(function (b) {
      if (!b || !Array.isArray(b.rows)) throw new Error('no answer');
      var m = b.rows.filter(function (r) { return mine(r[0]); }), late = m.filter(function (r) { return r[2] > 0; }), top = m.reduce(function (t, r) { return r[5] > 0 && (!t || r[1] > t[1]) ? r : t; }, null);
      function years(l) { return l.map(function (r) { return r[1]; }).sort().filter(function (y, i, all) { return all.indexOf(y) === i; }); }
      return { any: m.length > 0, owed: late.reduce(function (s, r) { return s + r[2]; }, 0), years: years(late), sold: years(m.filter(function (r) { return /^sold$/i.test(r[3]) && /^assigned$/i.test(r[4]) && !(r[2] > 0); })), val: top ? top[5] : 0, valYear: top ? top[1] : 0 };
    }).catch(function () {
      return file('ky/back').then(function (f) { if (!f.y) { delete FILES['ky/back']; throw new Error('no list'); } return { y: f.y, owed: f.d.filter(function (r) { return mine(r[0]); }).reduce(function (s, r) { return s + r[1]; }, 0) }; });
    });
  } };
  function span(y) { return y.length < 3 ? y.join(' and ') : y.length === y[y.length - 1] - y[0] + 1 ? y[0] + ' to ' + y[y.length - 1] : y.slice(0, -1).join(', ') + ' and ' + y[y.length - 1]; }
  function lateRow(add, l) {
    if (l.y) return add('Back taxes', l.owed > 0 ? false : null, l.owed > 0 ? money(l.owed) + ' owed' : 'Not on the unpaid list', l.owed > 0 ? 'The county clerk listed ' + money(l.owed) + ' unpaid on this home before the July ' + (l.y + 1) + ' sale of unpaid bills. ' + PAYOFF : 'The county clerk\'s ' + (l.y + 1) + ' list of unpaid bills does not have this home. Bills held back from that sale, and bills due since, would not show.', PRINTED, 'Jefferson County Clerk');
    var sold = l.sold.length ? ' A private company bought the unpaid ' + span(l.sold) + ' bill' + (l.sold.length > 1 ? 's' : '') + ' and is still owed on top of that. The title company gets that amount.' : '', next = ' The newest bill reaches the clerk only if it is still unpaid in mid April.';
    if (l.owed > 0) add('Back taxes', false, money(l.owed) + ' owed', money(l.owed) + ' is unpaid at the county clerk today, for ' + span(l.years) + '. Have it paid off at closing.' + sold, CLERK, 'Jefferson County Clerk');
    else if (sold) add('Back taxes', false, 'Lien sold', 'Nothing is owed to the clerk, but a' + sold.slice(2).replace(' on top of that', ''), CLERK, 'Jefferson County Clerk');
    else add('Back taxes', l.any ? true : null, l.any ? 'None' : 'None found', (l.any ? 'Every late bill the county clerk has had on this home since 2012 is settled.' : 'The county clerk shows no late bill on this home since 2012.') + next, CLERK, 'Jefferson County Clerk');
  }
  /* Where the county keeps its own value: what the tax would be if it later moved to the price Leo pays */
  function ifPrice(L, t, rec, buy) {
    var v = rec && (rec.val > 0 ? rec.val : rec.sev > 0 ? rec.sev * 2 : 0), p = +buy > 0 ? +buy : num(L['List Price']) || 0;
    if (t.by || !AFTER[up(L.State)] || !(v > 0) || !(p > 0) || Math.abs(p / v - 1) < 0.1) return '';
    return ' If the county later moves its ' + money(v) + ' value to your ' + money(p) + ', it would be about ' + money(t.yr * p / v) + ' a year.';
  }
  /* Reads the county record again, right now, and tests the figure a second way. Resolves to { tax, ins, rows, level }.
     level: ok = two checks agree, one = one official source, bad = they disagree, est = no official record. */
  function recheck(L, buy) {
    var src = source(L), k = kid(L), down = false, seat = up(L.State) + '|' + county(L);
    return (src || placed(L) ? lookup(L).then(function (r) { MEM[k] = { t: Date.now(), r: r }; save(); }, function () { down = true; }) : Promise.resolve()).then(function () { return LISTED[seat] ? LISTED[seat](L).catch(function () { return null; }) : null; }).then(function (listed) {
      var o = of(L, buy), t = o.tax, rec = MEM[k] && MEM[k].r, rows = [], lb = billOf(L), oks = [], bot = {}; if (!rec || rec.none) rec = null; try { bot = JSON.parse(L.Math || '{}'); } catch (e) {}
      var county = t.kind === 'record' && !!rec && t.src === rec.src;
      function add(name, ok, tag, text, url, src) { rows.push({ name: name, ok: ok, tag: tag, text: text, url: url || '', src: src || '' }); }
      /* The three things to know before an offer come first: the last full bill, what is owed, the tax after the sale */
      var ask = ASK[seat] || '', here = !!rec && (county || rec.bill > 0);
      if (here && rec.bill > 0) add('Last full bill', true, money(rec.bill), money(rec.bill) + (rec.year ? ' for ' + (up(L.State) === 'IN' ? 'bills paid in ' : '') + rec.year : '') + (rec.other >= 1 ? ', with ' + money(rec.other) + (oneTime(rec) ? ' of special charges' : ' of flat fees') + ' in it' : rec.feeList && rec.feeList.length ? ', with ' + money(rec.feeList.reduce(function (s, f) { return s + f[1]; }, 0)) + ' of flat fees in it' : rec.land && rec.fees >= 1 ? ', with ' + money(rec.fees) + ' of flat fees and charges in it' : '') + '. ' + (rec.own || rec.owner || rec.credit > 1 ? 'The seller gets a live-in owner\'s discount that a landlord does not.' : 'This is what the owner pays today.'), rec.billPage || rec.page, rec.billSrc || rec.src);
      else if (ask || rec && rec.page) {
        var why = (rec && rec.gap ? 'The bill page did not answer this time' : ask || 'This county\'s record does not show the bill') + '.', real = lb || (bot.tax_src === 'bill' && !bot.tax_from && bot.tax_mo > 0 ? { b: bot.tax_mo * 12 } : null), g0 = county ? guessBill(L, rec, t) : null, v0 = listed && listed.valYear >= new Date().getFullYear() - 2 && listed.val * t.yr / price0(L);
        if (real) add('Last full bill', true, money(real.b), money(real.b) + (real.y ? ' for ' + real.y : '') + ', from the Realtor.com property record. ' + why);
        else if (g0) add('Last full bill', null, 'About ' + money(g0.yr), 'About ' + money(g0.yr) + ', worked out from the county\'s own value and tax rate. ' + why + (g0.own ? ' ' + g0.own : ''), rec.page, rec.src);
        else if (v0 > 0) add('Last full bill', null, 'About ' + money(v0), 'About ' + money(v0) + ', worked out from the county\'s ' + listed.valYear + ' value of ' + money(listed.val) + ' and the usual tax rate. ' + why, CLERK, 'Jefferson County Clerk');
        else add('Last full bill', null, 'Not confirmed', why + ' The yearly tax below does not depend on it.');
      }
      if (listed) lateRow(add, listed);
      else if (here || rec && (rec.back != null || rec.sold !== undefined)) backRow(add, rec, ask); else if (ask) backRow(add, {}, ask);
      if (county) add('Tax after you buy', down ? null : true, down ? 'Saved copy' : 'Read just now', rec.src + (rec.id ? ', parcel ' + rec.id : '') + '. ' + money(t.yr) + ' a year after you buy: ' + t.how + '.' + (t.sale[1] ? ' ' + t.sale[1] : '') + ifPrice(L, t, rec, buy) + (down ? ' The county site did not answer this time.' : ''), rec.page);
      else add('Tax after you buy', null, 'Estimate', (down ? 'The county site did not answer. Try again in a few minutes.' : t.by && !src ? 'The county rate is official.' : !src ? 'This county has no free record the CRM can read.' : o.none === 'unit' ? 'Units are not looked up one by one.' : rec ? 'The record found does not look like this home, so it is not used.' : 'No single record matched this address for certain.') + ' ' + money(t.yr) + ' a year is worked out from ' + t.how + '.' + (t.sale[1] ? ' ' + t.sale[1] : ''));
      function test(name, c, text) { oks.push(c.ok); add(name, c.ok, c.ok ? 'Agrees' : c.ok === false ? 'Does not agree' : 'Cannot settle it', text + ' ' + c.text + '.'); }
      if (county && rec.bill > 0) {
        var alt = rec.val > 0 ? tax(L, Object.assign({}, rec, { bill: null, land: null })) : null;
        /* The figure is the bill itself: test it with value times rate. Otherwise test value times rate with the bill */
        if (alt && alt.how !== t.how && Math.abs(rec.bill - t.yr) / t.yr <= 0.03) { if (alt && alt.kind === 'record') { var g = Math.abs(alt.yr - t.yr) / t.yr; test('Second way', { ok: g <= 0.15 ? true : rec.eff || g > 0.4 ? false : null, text: Math.round(g * 100) + '% apart' + (g > 0.15 && !rec.eff && g <= 0.4 ? ', which the average rate cannot settle because rates differ by city and school district' : '') }, 'The county value times the ' + (rec.eff ? 'local' : 'county average') + ' tax rate gives ' + money(alt.yr) + '.'); } }
        else { var less = oneTime(rec), more = rec.land && rec.credit > 1 ? rec.credit : 0, like4 = rec.bill - less + more; test('Compared with the bill', compare(L, t.yr, like4, +rec.year || 0), 'The last bill at the county is ' + money(rec.bill) + (less ? ', or ' + money(like4) + ' without the special charges' : more ? ', or ' + money(like4) + ' without the seller\'s owner discount' : '') + '.'); }
      }
      var hand = bot.tax_src === 'bill' && bot.tax_from; if (hand && t.src === hand) add('Last tax bill', null, 'Used', 'From the county record: ' + bot.tax_how + '. It is the figure in the calculator.', '', hand);
      var b = lb || (bot.tax_src === 'bill' && !hand && bot.tax_mo > 0 ? { b: bot.tax_mo * 12, y: +(String(bot.tax_how || '').match(/\b(20\d\d)\b/) || [])[1] || 0 } : null);
      if (b) { var from = 'The last bill on the Realtor.com property record is ' + money(b.b) + (b.y ? ' for ' + b.y : '') + '.'; if (t.src === 'Realtor.com property record') add('Last tax bill', null, 'Used', from + ' It is the figure in the calculator.'); else test('Last tax bill', compare(L, t.yr, b.b, b.y), from); }
      if (county) { var a = tax(L, null), x = t.yr / a.yr; add('Area check', x >= 0.4 && x <= 2.5 ? true : null, x >= 0.4 && x <= 2.5 ? 'In line' : 'Unusual', 'A typical rental here at this price pays about ' + money(a.yr) + '.' + (x >= 0.4 && x <= 2.5 ? '' : ' This home is far from that, which can mean the county has the wrong size or condition on file.')); }
      if (down && county) rows.forEach(function (x) { if (/^(Last full bill|Back taxes)$/.test(x.name) && !/^(About|Not confirmed)/.test(x.tag)) x.text += ' From the last time the county answered.'; });
      var level = oks.indexOf(false) >= 0 ? 'bad' : county && oks.indexOf(true) >= 0 ? 'ok' : county ? 'one' : t.kind === 'record' ? 'bill' : 'est';
      if (MEM[k]) { if (level === 'bad') { MEM[k].bad = 1; t.acc = Math.min(t.acc, 80); } else if (!down) delete MEM[k].bad; save(); }
      return { tax: t, ins: o.ins, rows: rows, level: level, bill: !!b || !!(rec && rec.bill > 0), note: t.note, down: down };
    });
  }

  var PAYOFF = 'It may have been paid since. The title company gets the exact payoff and has it paid at closing.';
  function backRow(add, rec, ask) {
    var wy = rec.wasYear || rec.year, url = rec.backPage || rec.page, who = rec.backSrc || rec.src, on = rec.backOn ? 'as of ' + rec.backOn : '', sale = rec.sale, bad = sale && /^(sold|sold lien|county lien|on list|pending|not sold|payment plan|bankruptcy|certificate surrendered)$/i.test(sale.STATUSNAME || '');
    if (sale !== undefined) { /* Marion County, IN: the tax sale list, plus what was owed when the bill was made */
      if (bad) add('Back taxes', false, /payment plan/i.test(sale.STATUSNAME) ? 'Payment plan' : 'Tax sale', 'On the county\'s tax sale list: ' + sale.STATUSNAME.toLowerCase() + (sale.STATUSDATE ? ' on ' + day(new Date(+sale.STATUSDATE).toISOString()) : '') + ', ' + money(+sale.DELTAXPEN || +sale.MINIMUMBID || 0) + ' of tax and penalty (' + String(sale.TAXYEAR || '').toLowerCase() + '). The title company gets the exact payoff and has it paid at closing.', rec.salePage, 'Indianapolis tax sale map');
      else add('Back taxes', rec.was > 0 ? null : true, rec.was > 0 ? 'Was owed' : 'Not on the tax sale list', (sale ? 'An older tax sale entry is closed (' + sale.STATUSNAME.toLowerCase() + ').' : 'The county has never listed this home for tax sale.') + (rec.was > 0 ? ' It owed ' + money(rec.was) + ' from earlier years when the ' + rec.year + ' bill was made. ' + PAYOFF : ' Taxes missed this year would not show yet.'), rec.salePage, 'Indianapolis tax sale map');
    } else if (rec.was !== undefined) add('Back taxes', rec.was > 0 ? false : null, rec.was > 0 ? 'Owed in ' + wy : 'None in ' + wy, (rec.was > 0 ? money(rec.was) + ' was still owed from earlier years when the ' + wy + ' bill was made. ' + PAYOFF : 'Nothing was owed from earlier years when the ' + wy + ' bill was made. Bills missed since then would not show.'), url, who);
    else if (rec.sold !== undefined) { /* Alabama: only taxes old enough to have been sold to the state */
      if (rec.sold) add('Back taxes', false, 'Sold to the state', 'The state has held this home since a tax sale in ' + rec.sold[0] + ' and lists it for sale (' + rec.soldOn + '). The seller may not own it, so this one needs a title check before an offer.', url, who);
      else add('Back taxes', null, 'Not on the state list', 'Alabama does not list this home among those sold for unpaid taxes (' + rec.soldOn + '). A bill missed in the last few years would not show there.', url, who);
    } else if (rec.back > 0) add('Back taxes', false, money(rec.back) + ' owed', money(rec.back) + ' is unpaid' + (on ? ' ' + on : '') + (rec.backYear ? ', certified as late in ' + rec.backYear : '') + '. Have it paid off at closing.', url, who);
    else if (rec.back === 0) add('Back taxes', true, 'None', 'Nothing is unpaid' + (on ? ' ' + on : '') + '.', url, who);
    else add('Back taxes', null, 'Not confirmed', (rec.gap ? 'The page did not answer this time' : ask || 'This county\'s record does not show it') + '. The title company checks for unpaid taxes before closing, and they are normally paid out of the seller\'s money.');
  }

  /* ---------- cache and what the rest of the CRM asks for ---------- */
  var MEM = {}, KEY = 'qs_taxrec3', TTL = 60 * 864e5;
  function kid(L) { return String(L['Lead ID'] || (L.Address + '|' + L.ZIP)); }
  try { root.localStorage.removeItem('qs_taxrec2'); } catch (e) {}
  try { var raw = JSON.parse(root.localStorage.getItem(KEY) || '{}'), now = Date.now(); Object.keys(raw).forEach(function (k) { if (now - raw[k].t < TTL) MEM[k] = raw[k]; }); } catch (e) { MEM = {}; }
  /* Last bills from the property record, pulled with the sold comps: {id: {t: when, y: tax year, b: bill}} */
  var BILL = {}, BKEY = 'qs_taxbill'; try { BILL = JSON.parse(root.localStorage.getItem(BKEY) || '{}') || {}; } catch (e) { BILL = {}; }
  function putBill(L, list) { var b = (list || []).filter(function (x) { return x && x.year > 0 && x.tax > 0; }).sort(function (x, y) { return y.year - x.year; })[0]; if (!b) return false;
    BILL[kid(L)] = { t: Date.now(), y: +b.year, b: +b.tax }; try { root.localStorage.setItem(BKEY, JSON.stringify(BILL)); } catch (e) {} return true; }
  function billOf(L) { var b = BILL[kid(L)]; return b && Date.now() - b.t < 180 * 864e5 ? b : null; }
  /* Steadily's own estimate for the home, asked once by "Double check costs" (backend insEstimate) */
  var QUOTE = {}, QKEY = 'qs_insest'; try { QUOTE = JSON.parse(root.localStorage.getItem(QKEY) || '{}') || {}; } catch (e) { QUOTE = {}; }
  function putIns(L, q) { if (!q || !(q.yr > 0)) return false; QUOTE[kid(L)] = q; try { root.localStorage.setItem(QKEY, JSON.stringify(QUOTE)); } catch (e) {} return true; }
  /* Steadily prices any address, also one it does not know, by filling in a typical home (2,300 sqft, built 1980).
     So its figure is used only when it priced a home of the size on the listing. */
  function insFit(L, q) { var sq = num(L.SqFt); if (q.eligible === false) return 'no'; if (!(q.sqft > 0) || q.sqft === 2300 && q.year === 1980 && !(Math.abs(sq - 2300) <= 100)) return 'unknown'; if (!(sq > 300)) return 'nosize'; return Math.abs(q.sqft - sq) / sq <= 0.25 ? 'ok' : 'size'; }
  function insOf(L) { var q = QUOTE[kid(L)]; return q && Date.now() - q.on < 180 * 864e5 ? { q: q, fit: insFit(L, q) } : null; }
  var saveT = null; function save() { clearTimeout(saveT); saveT = setTimeout(function () { try { root.localStorage.setItem(KEY, JSON.stringify(MEM)); } catch (e) {} }, 400); }
  function of(L, buy) {
    var m = MEM[kid(L)], bot = {}; try { bot = JSON.parse(L.Math || '{}'); } catch (e) {}
    var t = tax(L, m && m.r, buy), i = ins(L);
    /* The daily scan reads the real bill for Royall leads; use it where the county has no open record. */
    if (t.kind !== 'record' && bot.tax_src === 'bill' && bot.tax_mo > 0) t = { yr: bot.tax_mo * 12, kind: 'record', acc: +bot.tax_acc || 95, how: bot.tax_how || 'tax bill on record', src: bot.tax_from || 'Realtor.com property record', page: '', now: null, back: null };
    var lb = billOf(L); if (t.kind !== 'record' && lb) { var u = compare(L, t.yr, lb.b, lb.y); if (u.use) t = { yr: lb.b, kind: 'record', acc: u.use, how: 'the tax bill of ' + money(lb.b) + ' on record for ' + lb.y, src: 'Realtor.com property record', page: '', now: null, back: null }; }
    var sq = insOf(L); if (sq && sq.fit === 'ok') { i.yr = Math.max(R.ins.min || 0, sq.q.yr); i.min = i.yr > sq.q.yr; i.quote = sq.q; }
    if (m && m.bad) t.acc = Math.min(t.acc, 80); /* a double check that did not agree */
    t.sale = sale(L, t);
    return { tax: t, ins: i, taxMo: Math.round(t.yr / 12), insMo: Math.round(i.yr / 12), looked: !!m, none: m && m.r && m.r.none || '' };
  }
  var RUN = {};
  function fetchFor(L) {
    var k = kid(L), m = MEM[k]; if (m) return Promise.resolve(false); if (!source(L) && !placed(L)) return Promise.resolve(false); if (RUN[k]) return RUN[k];
    return RUN[k] = lookup(L).then(function (r) { delete RUN[k]; MEM[k] = { t: Date.now(), r: r }; save(); return true; }, function (e) { delete RUN[k]; return false; });
  }
  /* Reads the county record of the homes on the market before anyone opens them, one at a time and slowly. A county that fails 3 times in a row is left for the next day. */
  var AHEAD = 'qs_taxahead';
  function ahead(list, tell) {
    var day = new Date().toISOString().slice(0, 10), st = {}, bad = {}, got = 0;
    try { st = JSON.parse(root.localStorage.getItem(AHEAD) || '{}') || {}; } catch (e) {}
    if (st.day !== day) st = { day: day, n: 0, at: 0 };
    if (Date.now() - st.at < 90000) return; /* another tab is on it */
    var todo = list.filter(function (L) { return !MEM[kid(L)] && (source(L) || placed(L)); });
    (function next() {
      var L = todo.shift(); while (L && (MEM[kid(L)] || bad[seat(L)] >= 3)) L = todo.shift();
      if (!L || st.n >= 1500) { if (got && tell) tell(got); return; }
      st.n++; st.at = Date.now(); try { root.localStorage.setItem(AHEAD, JSON.stringify(st)); } catch (e) {}
      fetchFor(L).then(function (ok) { var s = seat(L); if (ok) { bad[s] = 0; got++; if (tell && got % 25 === 0) tell(got); } else bad[s] = (bad[s] || 0) + 1; setTimeout(next, API.pause || 1500); });
    })();
  }
  /* Reads the record again now (the button asks for it). If the county does not answer, what was saved is used. */
  function fresh(L) {
    var k = kid(L); if (!source(L) && !placed(L)) return Promise.resolve({ rec: null });
    return lookup(L).then(function (r) { MEM[k] = { t: Date.now(), r: r }; save(); return { rec: r }; }, function () { return { rec: MEM[k] && MEM[k].r || null, down: true }; });
  }
  function recOf(L) { var m = MEM[kid(L)]; return m && m.r && !m.r.none ? m.r : null; }
  /* What was looked up for one home, so every device can use the same answers (calc-sync.js). `key` changes when any of them does. */
  function pack(L) { var k = kid(L), m = MEM[k], b = billOf(L), q = QUOTE[k]; if (!m && !b && !q) return null; return { key: stamp(m, b, q), data: { m: m || null, b: b || null, q: q || null } }; }
  function stamp(m, b, q) { return [m && m.t || 0, m && m.bad ? 1 : 0, b && b.t || 0, q && q.on || 0].join('-'); }
  /* Takes only what is newer than what is here */
  function unpack(L, d) {
    var k = kid(L), any = false; if (!d) return '';
    if (d.m && d.m.t > 0 && Date.now() - d.m.t < TTL && !(MEM[k] && MEM[k].t >= d.m.t)) { MEM[k] = d.m; save(); any = true; }
    if (d.b && d.b.b > 0 && !(BILL[k] && BILL[k].t >= d.b.t)) { BILL[k] = d.b; try { root.localStorage.setItem(BKEY, JSON.stringify(BILL)); } catch (e) {} any = true; }
    if (d.q && d.q.yr > 0 && !(QUOTE[k] && QUOTE[k].on >= d.q.on)) { putIns(L, d.q); any = true; }
    return any ? stamp(MEM[k], BILL[k], QUOTE[k]) : '';
  }
  function seat(L) { return up(L.State) + '|' + county(L); }
  root.COSTS = { api: API, fresh: fresh, recOf: recOf, who: who, servicer: servicer, ahead: ahead, recheck: recheck, compare: compare, putBill: putBill, billOf: billOf, putIns: putIns, pack: pack, unpack: unpack, insOf: insOf, of: of, fetchFor: fetchFor, tax: tax, ins: ins, lookup: lookup, source: source, placed: placed, spotOf: spotOf, parseAddr: parseAddr, sameAddr: sameAddr, choose: choose, SRC: SRC, put: function (L, r) { MEM[kid(L)] = { t: Date.now(), r: r }; }, forget: function (L) { delete MEM[kid(L)]; save(); } };
  if (typeof module !== 'undefined' && module.exports) module.exports = root.COSTS;
})(typeof window !== 'undefined' ? window : globalThis);
