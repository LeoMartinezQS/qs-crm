// Run: node tests/county.test.js   (the backend's county reader, with Google's services faked; no internet needed)
var assert = require('assert'), fs = require('fs'), vm = require('vm'), path = require('path');
var kept = {}, asked = 0, body = { features: [{ attributes: { a: 1 }, geometry: {} }] };
var box = { checkKey_: function (k) { if (k !== 'good') throw new Error('Access denied'); }, CacheService: { getScriptCache: function () { return { get: function (k) { return kept[k] || null; }, put: function (k, v) { kept[k] = v; } }; } },
  Utilities: { DigestAlgorithm: {}, computeDigest: function (a, s) { return s; }, base64EncodeWebSafe: String },
  UrlFetchApp: { fetch: function () { asked++; return { getResponseCode: function () { return 200; }, getContentText: function () { return JSON.stringify(body); } }; } } };
vm.createContext(box); vm.runInContext(fs.readFileSync(path.join(__dirname, '../apps-script/CRM-backend-county.gs'), 'utf8'), box);
var q = '/server/rest/services/A/B/FeatureServer/0/query?f=json&where=1', go = function (u) { return box.countyGet('good', u); }, same = function (a, b) { assert.strictEqual(JSON.stringify(a), JSON.stringify(b)); };
assert.throws(function () { box.countyGet('bad', 'https://gis.indy.gov' + q); }, /Access denied/);
['https://example.com' + q, 'http://gis.indy.gov' + q, 'https://gis.indy.gov.example.com' + q, 'https://x@gis.indy.gov' + q, 'https://gis.indy.gov:8080' + q, 'https://gis.indy.gov/admin?f=json&x=1', '', null].forEach(function (u) { assert.throws(function () { go(u); }, /Not a county/, String(u)); });
assert.strictEqual(asked, 0); same(go('https://gis.indy.gov' + q), [{ attributes: { a: 1 } }]); same(go('https://gis.indy.gov' + q), [{ attributes: { a: 1 } }]); assert.strictEqual(asked, 1, 'kept');
body = { error: { message: 'no' } }; assert.throws(function () { go('https://gis.indy.gov' + q + '2'); }, /refused: no/);
// Every county the page looks up is on the backend's list.
var hosts = fs.readFileSync(path.join(__dirname, '../costs.js'), 'utf8').match(/url: 'https:\/\/[^/']+\/[^']*rest\/services/g).map(function (u) { return u.split('/')[2]; });
hosts.forEach(function (h) { assert.ok(box.COUNTY_HOSTS.indexOf(h) >= 0, h); }); assert.ok(hosts.length > 10);
// The DeKalb bill page: newest bill, everything unpaid, the flat fees
vm.runInContext(fs.readFileSync(path.join(__dirname, '../apps-script/CRM-backend-tax-bill.gs'), 'utf8'), box);
var td = function (l) { return '<tr>' + l.map(function (c) { return "<td class='DataletData' nowrap>" + c + '</td>'; }).join('') + '</tr>'; }, seen = [];
box.UrlFetchApp.fetch = function (u) { seen.push(u); return { getResponseCode: function () { return 200; }, getContentText: function () { return /pdet_parent/.test(u) ? td(['SANI', 'SAC', 'DEKALB SANI', '', '$362.30', '$0', '$0']) + td(['SANI', 'PEN', 'DEKALB SANI', '', '$9.06', '$0', '$0']) + td(['FIRE', 'TAX', 'FIRE', '0.0026', '$266.28', '$0', '$0']) : td(['Year', 'Cycle', 'Billed', 'Paid', 'Due']) + td(['2026', 'County', '5,139.39', '-1,000.00', '4,139.39']) + td(['2025', 'County', '4,907.30', '-4,900.00', '7.30']) + td(['Total:', '', '10,046.69', '', '4,146.69']); } }; };
same(box.taxBill('good', { county: 'dekalb', id: '18 021 03 041' }), { year: 2026, bill: 5139.39, due: 4146.69, fees: [['DEKALB SANI', 362.3]] });
assert.ok(seen.every(function (u) { return u.indexOf('https://publicaccess.dekalbtaxga.gov/datalets/datalet.aspx?') === 0; })); assert.ok(/taxyr=2026/.test(seen[1])); box.taxBill('good', { county: 'dekalb', id: '18 021 03 041' }); assert.strictEqual(seen.length, 2, 'kept');
assert.throws(function () { box.taxBill('bad', {}); }, /Access denied/); [{ county: 'dekalb', id: '18 021 03 041&x=1' }, { county: 'constructor', id: '1' }, null].forEach(function (q) { assert.throws(function () { box.taxBill('good', q); }, /Not a parcel/); });
// Louisville: the clerk's search, one address, no owner names
var sent = []; box.UrlFetchApp.fetch = function (u, o) { sent.push([u, JSON.parse(o.payload)]); return { getResponseCode: function () { return 200; }, getContentText: function () { return JSON.stringify({ Item: [{ TaxYear: 2025, Owners: ['SOMEONE'], DtaxBillType: 'Real Estate', BillStatus: 'Delinquent', BillLienStatus: 'None', PropertyAddress: '820 S 31ST ST\nLouisville, Kentucky', Assessments: ['$55,800.00'], Balance: 1224.49 }, { DtaxBillType: 'Tangible', PropertyAddress: 'x' }] }); } }; };
same(box.taxBill('good', { county: 'louisville', id: '820 S 31st' }), { rows: [['820 S 31ST ST', 2025, 1224.49, 'Delinquent', 'None', 55800]] }); assert.strictEqual(sent[0][0], 'https://cclix.us/api/Public/Dtax/Bills/Search'); assert.strictEqual(sent[0][1].PropertyAddress.Address1, '820 S 31ST');
box.taxBill('good', { county: 'louisville', id: '820 S 31ST' }); assert.strictEqual(sent.length, 1, 'kept'); ['', 'GRAND', '12', '1 <b>'].forEach(function (id) { assert.throws(function () { box.taxBill('good', { county: 'louisville', id: id }); }, /Not an address/, id); });
console.log('county reader tests passed');
