// The two dates of a lead in the lead list: when it came into the CRM and when the home was listed. Run: node tests/dates.test.js
var assert = require('assert'), fs = require('fs'), vm = require('vm'), path = require('path');
var html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
function cut(a, b) { var i = html.indexOf(a), j = html.indexOf(b, i); assert.ok(i >= 0 && j > i, 'index.html changed: cannot find ' + a); return html.slice(i, j); }
var c = { window: {}, TK: {}, S: { leads: [], allLeads: [], today: '2027-01-02', sort: {} }, offM: function (l) { return l.Tier === 'O'; }, OFFM: { top: function () { return 50000; } }, applyLeads: function () {}, scoreOf: function (l) { return l.s || 0; } };
vm.createContext(c); vm.runInContext(cut('var FDEF=', '/* Property type') + cut('function ptGroup', 'S.f=(function') + cut('function filtered(){', '/* The Turnkey boxes count'), c);
c.S.leads = [
  { 'Lead ID': 'a', s: 10, 'First Seen': '2026-12-14', 'Last Seen': '2027-01-02', 'Days on Market': 100 },
  { 'Lead ID': 'b', s: 20, 'First Seen': '2026-12-30', 'Last Seen': '2027-01-02', 'Days on Market': 3 },
  { 'Lead ID': 'c', s: 90, 'First Seen': '2026-12-14', 'Last Seen': '2026-12-22', 'Days on Market': 1 },   // last seen 11 days ago
  { 'Lead ID': 'd', s: 50, 'First Seen': '2027-01-02', 'Last Seen': '2027-01-02', 'Days on Market': '' },   // no listing date
  { 'Lead ID': 'o', s: 99, 'First Seen': '2026-12-26', 'Last Seen': '2027-01-02', 'Days on Market': '', Tier: 'O', 'Listing Status': 'Not listed' }];
c.S.f = { tk: '' }; var on = {}; c.S.leads.forEach(function (l) { on[l['Lead ID']] = c.listedOn(l); });
assert.deepStrictEqual(on, { a: '2026-09-24', b: '2026-12-30', c: '2026-12-21', d: '', o: '' });
function see(f, k, asc) { c.S.f = Object.assign({}, c.FDEF, { ls: '' }, f); c.S.sort = { k: k, asc: asc }; return c.filtered().map(function (l) { return l['Lead ID']; }).join(''); }
assert.strictEqual(see({}, '__added', true), 'caobd', 'oldest added first, the same day by score');
assert.strictEqual(see({}, '__added', false), 'dboca');
assert.strictEqual(see({}, '__listed', true), 'acbod', 'longest on the market first, no date last');
assert.strictEqual(see({}, '__listed', false), 'bcaod', 'no date last this way too');
assert.strictEqual(see({ addMin: '2026-12-26', addMax: '2026-12-30' }, '__added', true), 'ob', 'both ends count');
assert.strictEqual(see({ addMin: '2026-12-30', addMax: '2026-12-26' }, '__added', true), 'ob', 'the wrong way round');
assert.strictEqual(see({ addMin: '2026-12-30' }, '__added', true), 'bd'); assert.strictEqual(see({ mktMax: '2026-12-21' }, '__listed', true), 'ac');
assert.strictEqual(see({ mktMin: '2026-01-01' }, '__listed', true), 'acb', 'no listing date, in no range');
assert.strictEqual(see({ mktMin: '2026-12-01', addMax: '2026-12-20' }, '__listed', true), 'c', 'both dates together');
c.TK = { d: { d: '2026-11-05' } }; assert.strictEqual(c.listedOn(c.S.leads[3]), '2026-11-05', "the Turnkey list has Zillow's date");
c.TK.a = { d: '2026-08-01' }; assert.strictEqual(c.listedOn(c.S.leads[0]), '2026-09-24', 'the same day as the days shown'); c.S.f.tk = '3'; assert.strictEqual(c.listedOn(c.S.leads[0]), '2026-08-01');
console.log('ok: dates');
