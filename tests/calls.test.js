// Run: node tests/calls.test.js   (address matching, the call list and the backend's call summaries, with Google faked; no internet needed)
var assert = require('assert'), fs = require('fs'), vm = require('vm'), path = require('path'), C = require('../calls.js');
var leads = [
  { 'Lead ID': '1', Address: '123 Sample Ave', City: 'Akron', State: 'OH' }, { 'Lead ID': '2', Address: '123 Sample Ave', City: 'Canton', State: 'OH' }, { 'Lead ID': '3', Address: '1804 Maplewood Drive', City: 'Detroit', State: 'MI' },
  { 'Lead ID': '4', Address: '55 N 12th St', City: 'Erie', State: 'PA' }, { 'Lead ID': '5', Address: '55 13th St', City: 'Erie', State: 'PA' }, { 'Lead ID': '6', Address: '77 Oak St', City: 'Akron', State: 'OH' }, { 'Lead ID': '7', Address: '77 Oak Dr', City: 'Akron', State: 'OH' }, { 'Lead ID': '8', Address: '9 Elm St Unit 4', City: 'Akron', State: 'OH' }
];
var ids = function (t) { return C.match(t, leads).map(function (l) { return l['Lead ID']; }).join(); };
[['123 Sample Avenue, Akron, OH', '1'], ['123 sample ave', '1,2'], ['123 Sample Ave, Canton', '2'], ['124 Sample Ave, Akron, OH', ''], ['1804 Mapelwood Dr', '3'], ['1804 Maplewood', '3'], ['1804 Maplewood Dr, Detroit, OH', ''], ['55 North 12th Street', '4'], ['55 13th St', '5'],
  ['55 14th St', ''], ['55 S 12th St', ''], ['77 Oak', '6,7'], ['77 Oak St, Akron, OH 44305', '6'], ['77 Ash St', ''], ['9 Elm St', '8'], ['Sample Ave', ''], ['', '']].forEach(function (x) { assert.strictEqual(ids(x[0]), x[1], x[0]); });
assert.strictEqual(C.clock(65), '1:05'); assert.strictEqual(C.clock(3725), '1:02:05'); assert.strictEqual(C.phone('+13305550142'), '(330) 555-0142');
var j = C.join([{ id: 'a', startedAt: '2026-12-23T10:00:00+02:00', address: '1 A St', city: 'Akron', state: 'OH', summary: 'x', crm: 'waiting' }], [{ id: 'a', when: 1, status: 'added', leadId: '7' }, { id: 'b', when: Date.parse('2026-12-23T12:00:00+02:00'), status: 'waiting', summary: 'y', facts: ['f'], address: '2 B St' }]);
assert.strictEqual(j.map(function (c) { return c.id; }).join(), 'b,a'); assert.strictEqual(j[1].crm, 'added'); assert.strictEqual(j[1].leadId, '7'); assert.strictEqual(j[1].address, '1 A St, Akron, OH'); assert.strictEqual(j[0].pc, false); assert.strictEqual(j[0].facts[0].text, 'f');

var cv = function (o) { return C.cover(o).name + ' ' + C.cover(o).why; };
assert.strictEqual(cv({ coverage: 'consent' }), 'Consent required Only your side was saved. Their side needs a yes.'); assert(/Not checked/.test(cv({ coverage: 'full' }))); assert(/whole call/.test(cv({ coverage: 'full', checked: true })));
assert.strictEqual(cv({ coverage: 'none', error: 'x' }), 'Not recorded x'); assert.strictEqual(C.cover({ status: 'done' }), null, 'a summary from another computer has no recording status');

/* ---------- backend ---------- */
var COLS = ['Lead ID', 'Address', 'City', 'State', 'Agent Name', 'Agent Phone', 'Extra Phones', 'Status', 'Follow Up'], tabs, cache, acts = 0;
function sheet(name, rows) {
  return { rows: rows, getLastRow: function () { return rows.length; }, getRange: function (r, c, n, m) { n = n || 1; m = m || 1;
    return { getValue: function () { return (rows[r - 1] || [])[c - 1]; }, getValues: function () { var o = []; for (var i = 0; i < n; i++) o.push((rows[r - 1 + i] || []).slice(c - 1, c - 1 + m)); return o; }, setValue: function (v) { this.setValues([[v]]); },
      setValues: function (v) { assert.strictEqual(v.length, n); v.forEach(function (row, i) { assert.strictEqual(row.length, m); while (rows.length < r + i) rows.push([]); row.forEach(function (x, k) { rows[r - 1 + i][c - 1 + k] = typeof x === 'string' && x[0] === "'" ? x.slice(1) : x; }); }); } }; } };
}
var box = { checkKey_: function (k) { if (k !== 'good') throw new Error('Access denied'); }, normId_: function (id) { return String(id).replace(/\D/g, '') || String(id); }, col_: function (c) { return COLS.indexOf(c) + 1; }, TZ: 'Africa/Cairo',
  CacheService: { getScriptCache: function () { return { get: function (k) { return cache[k] || null; }, put: function (k, v) { cache[k] = v; } }; } }, LockService: { getScriptLock: function () { return { waitLock: function () {}, releaseLock: function () {} }; } }, SpreadsheetApp: { flush: function () {} },
  Utilities: { formatDate: function (d, z, f) { return f === 'yyyy-MM-dd' ? new Date(d).toISOString().slice(0, 10) : 'Dec 23, 2:14 PM'; } }, getSpreadsheet_: function () { return { getSheetByName: function (n) { return tabs[n] || null; } }; }, sheetOf_: function (ss, n, cols) { return tabs[n] = tabs[n] || sheet(n, [cols.slice()]); },
  findRow_: function (s, id) { for (var i = 1; i < s.rows.length; i++) if (String(s.rows[i][0]) === String(id)) return i + 1; return -1; }, getLead_: function (id) { return { 'Lead ID': id }; },
  activity_: function (ss, sh, r, id, type, text) { acts++; tabs.Activity.rows.push([new Date(), id, '', type, text, 'me']); } };
vm.createContext(box); vm.runInContext(fs.readFileSync(path.join(__dirname, '../apps-script/CRM-backend-calls.gs'), 'utf8'), box);
tabs = { Leads: sheet('Leads', [COLS, ['101', '123 Sample Ave', 'Akron', 'OH', 'Pat', '(330) 555-0142', '', 'New'], ['102', '9 Elm St', 'Akron', 'OH', 'Pat', '', '216 555 0100; 330.555.0142 ext 5', 'New'], ['103', 'x', '', '', '', '330-555-0142', '', 'Dead']]), Activity: sheet('Activity', [['When', 'Lead ID', 'Address', 'Type', 'Details', 'By']]) }; cache = {};
var ev = function (id, p) { return { data: { resource: { id: id, direction: 'outgoing' }, context: { participants: { external: [p || '+13305550142'] } } } }; };
box.callNote_(ev('AC1'), 'ringing'); var n = box.callNow('good');
assert.strictEqual(n.state, 'ringing'); assert.deepStrictEqual(JSON.parse(JSON.stringify(n.leads.map(function (l) { return l.id; }))), ['101', '102'], 'every open lead with this number');
assert.deepStrictEqual(JSON.parse(JSON.stringify(box.callBook('good'))), { 3305550142: [{ id: '101', address: '123 Sample Ave', city: 'Akron', state: 'OH', name: 'Pat' }, { id: '102', address: '9 Elm St', city: 'Akron', state: 'OH', name: 'Pat' }], 2165550100: [{ id: '102', address: '9 Elm St', city: 'Akron', state: 'OH', name: 'Pat' }] }, 'the phone book has open leads only');
assert.throws(function () { box.callBook('bad'); }, /Access denied/);
var at = n.at; box.callNote_(ev('AC1'), 'live'); assert.strictEqual(box.callNow('good').state, 'live'); assert.strictEqual(box.callNow('good').at, at);
box.callNote_(ev('AC0'), 'ended'); assert.strictEqual(box.callNow('good').id, 'AC1', 'an older call ending hides nothing');
box.callNote_(ev('AC1'), 'ended'); box.callNote_(ev('AC1'), 'live'); assert.strictEqual(box.callNow('good').state, 'ended', 'wrong order is ignored');
box.callNote_(ev('AC2', '+12165559999'), 'ringing'); assert.strictEqual(box.callNow('good').leads.length, 0); box.callNote_({}, 'live'); box.callNote_(ev('AC3'), undefined); assert.strictEqual(box.callNow('good').id, 'AC2');
assert.throws(function () { box.callNow('bad'); }, /Access denied/);
/* Quo said nothing: the CRM looks in Quo itself. */
var quo = null, looks = 0; box.quoLines_ = function () { return [{ number: '+15705550100' }]; }; box.quoApi_ = function (m, u) { looks++; assert(/^\/calls\?limit=1&createdAt%5Bgte%5D=2/.test(u)); if (!quo) throw new Error('down'); return { data: quo === 'none' ? [] : [quo] }; };
var look = function () { delete cache.CALL_ASK_WAIT; return box.callNow('good'); }, began = new Date(Date.now() - 5000).toISOString();
cache = {}; assert.strictEqual(look(), null, 'Quo is down'); quo = 'none'; assert.strictEqual(look(), null);
quo = { id: 'Q1', status: 'ringing', direction: 'outgoing', participants: ['+15705550100', '+13305550142'], createdAt: began, completedAt: null };
n = look(); assert.strictEqual([n.id, n.phone, n.state, n.at, n.leads.length].join(), ['Q1', '+13305550142', 'ringing', Date.parse(began), 2].join());
quo.status = 'in-progress'; assert.strictEqual(look().state, 'live'); quo.status = 'completed'; quo.completedAt = began; assert.strictEqual(look().state, 'ended');
looks = 0; box.callNow('good'); box.callNow('good'); assert.strictEqual(looks, 0, 'not more than once in 2 seconds');
box.callNote_(ev('W1'), 'ringing'); looks = 0; assert.strictEqual(look().id, 'W1'); assert.strictEqual(looks, 0, 'Quo told the CRM itself');
var stuck = JSON.parse(cache.CALL_NOW); stuck.at -= 60000; cache.CALL_NOW = JSON.stringify(stuck); quo = { id: 'Q2', status: 'ringing', participants: ['+13035550111'], createdAt: began }; assert.strictEqual(look().phone, '+13035550111', 'an old call that never ended hides nothing');

/* Quo's own call list, over more than one page. */
box.quoLines_ = function () { return [{ id: 'PN1', number: '+15705550100' }]; };
box.quoApi_ = function (m, u) { assert(/limit=50/.test(u)); return /after=N2/.test(u) ? { data: [{ id: 'L2', phoneNumberId: 'PN1', direction: 'incoming', participants: [{ phoneNumber: '+12165550100' }, { phoneNumber: '+15705550100' }], createdAt: began, duration: 0 }], nextCursor: null } : { data: [{ id: 'L1', phoneNumberId: 'PN1', direction: 'outgoing', participants: ['+15705550100', '+13305550142'], createdAt: began, answeredAt: began, completedAt: began, duration: 7 }], nextCursor: 'N2' }; };
var lg = box.callLog('good', 1); assert.strictEqual(lg.map(function (x) { return [x.id, x.mine, x.phone, x.answered > 0, x.seconds].join(); }).join(' '), 'L1,+15705550100,+13305550142,true,7 L2,+15705550100,+12165550100,false,0'); assert.throws(function () { box.callLog('bad'); }, /Access denied/);
/* The names on Quo's call card. */
box.usPhone_ = box.usPhone_ || function (p) { var d = String(p).replace(/\D/g, ''); if (d.length === 10) d = '1' + d; return /^1[2-9]\d{9}$/.test(d) ? '+' + d : ''; };
var pn = function (v) { return { type: 'phone-number', value: v }; };
var people = [{ id: '3', firstName: 'Pat', properties: [pn('+13305550199')] }, { id: '4', firstName: 'Lee', properties: [pn('+6512345678')] }, { id: '1', firstName: 'QS 1 Test St', lastName: null, properties: [pn('+13305550142'), { type: 'email', value: 'a@example.com' }] }, { id: '2', firstName: 'Pat', properties: [pn('+13305550143')] }, { id: '5', properties: [pn('+13305550144')] }];
for (var i = 6; i < 130; i++) people.splice(1, 0, { id: String(i), firstName: 'P' + i, properties: [] });
people.forEach(function (p, n) { p.createdAt = new Date(17e11 - Math.floor(n / 2) * 1000).toISOString(); }); // two in the same moment
box.quoApi_ = function (m, u) { var q = /^\/contacts\/search\?limit=50&include=properties&createdAt%5B(gte|lte)%5D=(.+)$/.exec(u); assert(m === 'get' && q, u); var d = decodeURIComponent(q[2]); return { data: people.filter(function (p) { return q[1] === 'gte' ? p.createdAt >= d : p.createdAt <= d; }).slice(0, 50), nextCursor: null }; };
assert.deepStrictEqual(JSON.parse(JSON.stringify(box.callNames('good'))), { 'QS 1 Test St': ['3305550142'], Pat: ['3305550199', '3305550143'], Lee: ['+6512345678'] }); assert.throws(function () { box.callNames('bad'); }, /Access denied/);
/* Somebody joins a call that is going on. */
box.quoLines_ = function () { return [{ number: '+15705550100' }]; }; cache = {}; quo = { id: 'Q9', status: 'in-progress', participants: ['+15705550100', '+13305550142'], createdAt: began }; box.quoApi_ = function () { return { data: [quo] }; };
assert.strictEqual(look().others.length, 1); quo.participants = quo.participants.concat('+12135550100'); assert.strictEqual(look().others.join(), '+13305550142,+12135550100');

var c = { id: '20261223-141403', at: 1798000000000, seconds: 62.4, phone: '+13305550142', leadId: '101', address: '123 Sample Ave, Akron, OH', name: 'Pat', consent: 'agreed', summary: '=1+1 is not a formula.', next: 'Email an offer.', label: 'hot', facts: ['Roof from 2021', 'Tenant out in January'] };
assert.deepStrictEqual(JSON.parse(JSON.stringify(box.callSummaries('good'))), []);
assert.strictEqual(box.saveCallSummary('good', c).status, 'waiting'); assert.strictEqual(box.saveCallSummary('good', Object.assign({}, c, { summary: 'The roof is from 2021.' })).status, 'waiting');
var l = box.callSummaries('good'); assert.strictEqual(l.length, 1, 'sending twice makes one'); assert.strictEqual(l[0].summary, 'The roof is from 2021.'); assert.strictEqual(l[0].facts.length, 2); assert.strictEqual(l[0].phone, '+13305550142'); assert.strictEqual(l[0].when, c.at);
assert.strictEqual(acts, 0, 'nothing reaches a lead by itself');
assert.strictEqual(box.editCallSummary('good', c.id, { summary: 'The roof is new.', status: 'added' }).summary, 'The roof is new.'); assert.strictEqual(box.callSummaries('good')[0].status, 'waiting');
assert.throws(function () { box.decideCallSummary('good', c.id, 'add', '999'); }, /Lead not found/); assert.throws(function () { box.decideCallSummary('good', c.id, 'add', ''); }, /Lead not found/); assert.strictEqual(acts, 0);
assert.strictEqual(box.decideCallSummary('good', c.id, 'add', '101')['Lead ID'], '101'); box.decideCallSummary('good', c.id, 'add', '102'); assert.strictEqual(acts, 1, 'added once');
assert.strictEqual(tabs.Activity.rows[1][4], 'Call summary, Dec 23, 2:14 PM, Pat: The roof is new. Next: Email an offer. Facts: Roof from 2021; Tenant out in January. (recording 20261223-141403)');
assert.strictEqual(box.saveCallSummary('good', c).status, 'added'); assert.throws(function () { box.editCallSummary('good', c.id, { summary: 'x' }); }, /already/); assert.strictEqual(box.callSummaries('good')[0].summary, 'The roof is new.');
tabs['Call Summaries'].rows[1][2] = 'waiting'; box.decideCallSummary('good', c.id, 'add', '101'); assert.strictEqual(acts, 1, 'a stop halfway does not add it twice');
var d = Object.assign({}, c, { id: '20261223-150000' }); box.saveCallSummary('good', d); box.decideCallSummary('good', d.id, 'delete'); assert.strictEqual(box.callSummaries('good').length, 1); assert.strictEqual(tabs['Call Summaries'].rows[2][11], ''); assert.strictEqual(box.saveCallSummary('good', d).status, 'deleted', 'a deleted one does not come back'); assert.throws(function () { box.decideCallSummary('good', d.id, 'add', '101'); }, /deleted/);
assert.throws(function () { box.saveCallSummary('good', { id: '../x' }); }, /Not a call/); assert.throws(function () { box.saveCallSummary('bad', c); }, /Access denied/);
/* The recorder knows the lead for sure: it goes on by itself, once, with the full summary. A follow-up date that is already there stays. */
var row = tabs.Leads.rows.filter(function (x) { return String(x[0]) === '102'; })[0], before = acts, soon = new Date(Date.now() + 5 * 864e5).toISOString().slice(0, 10), later = new Date(Date.now() + 40 * 864e5).toISOString().slice(0, 10);
var full = Object.assign({}, c, { id: '20261224-090000', leadId: '102', auto: true, summary: 'They want $125,000.', sections: [['Call outcome', 'Qualified Lead'], ['Objections', ''], ['Price expectations', 'They want $125,000.']], follow: soon });
assert.strictEqual(box.saveCallSummary('good', full).status, 'added'); assert.strictEqual(acts, before + 1); assert.strictEqual(row[8], soon, 'follow-up date filled in');
assert(/\nCall outcome: Qualified Lead\nPrice expectations: They want \$125,000\.\n\(recording/.test(tabs.Activity.rows[tabs.Activity.rows.length - 1][4])); assert.strictEqual(box.callSummaries('good')[0].sections.length, 2); assert.strictEqual(box.callSummaries('good')[0].follow, soon);
assert.strictEqual(box.saveCallSummary('good', full).status, 'added'); assert.strictEqual(acts, before + 1, 'once');
assert.strictEqual(box.saveCallSummary('good', Object.assign({}, full, { id: '20261224-100000', follow: later })).status, 'added'); assert.strictEqual(row[8], soon, 'a date that is still ahead stays');
assert.strictEqual(box.saveCallSummary('good', Object.assign({}, full, { id: '20261224-110000', leadId: '999' })).status, 'waiting', 'an unknown lead waits'); assert.strictEqual(box.saveCallSummary('good', Object.assign({}, full, { id: '20261224-120000', auto: false })).status, 'waiting', 'not sure: waits for the button');
console.log('calls: all passed');
