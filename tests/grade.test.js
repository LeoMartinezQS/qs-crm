// Run: node tests/grade.test.js   (checks the Phone Finder grading rules in apps-script/PhoneFinder.gs)
var fs = require('fs'), vm = require('vm'), assert = require('assert');
var ctx = { module: { exports: {} } }; vm.createContext(ctx);
vm.runInContext(fs.readFileSync(__dirname + '/../apps-script/PhoneFinder.gs', 'utf8'), ctx);
var G = ctx.module.exports, Y = 2026;
var t = { names: ['Tareq M Mollah'], streets: ['130 Claremont Ave', '55 Oak Street, Deer Park, Ny 11729'] };
function g(r) { return G.gradePhone(r, t, Y); }
var full = { person: 'Tareq Mollah', person_addresses: '130 Claremont Avenue, West Babylon, NY 11704', sources: 'CBC, TPS', line_type: 'mobile', valid: 'yes', last_seen: 'Oct 2026' };
assert.strictEqual(g(full).grade, 'A');
assert.strictEqual(g(Object.assign({}, full, { sources: 'CBC' })).grade, 'B', 'one source but mobile+recent = B');
assert.strictEqual(g(Object.assign({}, full, { sources: 'CBC', line_type: 'landline' })).grade, 'C');
assert.strictEqual(g(Object.assign({}, full, { last_seen: '2019' })).grade, 'B', 'old but 2 sources = B');
assert.strictEqual(g(Object.assign({}, full, { person: 'John Mollah' })).grade, 'D', 'wrong first name');
assert.strictEqual(g(Object.assign({}, full, { person_addresses: '9 Elm St, Albany, NY 12203' })).grade, 'D', 'no address tie');
assert.strictEqual(g(Object.assign({}, full, { person_addresses: '55 Oak St, Deer Park, NY 11729' })).grade, 'A', 'mailing address counts');
assert.strictEqual(g(Object.assign({}, full, { verdict: 'owner' })).grade, 'Confirmed');
assert.strictEqual(g(Object.assign({}, full, { verdict: 'wrong' })).grade, 'Wrong');
assert.strictEqual(g(Object.assign({}, full, { valid: 'no' })).grade, 'Wrong', 'invalid number');
assert.strictEqual(g(Object.assign({}, full, { line_type: '', site_type: 'Wireless', sources: 'CBC' })).checks.mobile_checked_by, 'site only');
assert.strictEqual(g(Object.assign({}, full, { person: 'Someone Else', aka: 'Tareq Cyrus Kabir | T Mollah' })).grade, 'A', 'alias matches');
assert.ok(G.nameMatch('MOLLAH TAREQ', 'Tareq Mollah'), 'LAST FIRST order');
assert.ok(!G.nameMatch('Mollah', 'Tareq Mollah'));
assert.strictEqual(G.streetKey('130 N. Claremont Avenue Apt 2'), '130 CLAREMONT');
assert.strictEqual(G.streetKey('Unit 4, 22 West Main St'), '22 MAIN');
assert.strictEqual(G.streetKey('1222 Avenue M'), '1222 AVE M');
console.log('grading tests passed');
