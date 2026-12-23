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
console.log('county reader tests passed');
