// Run: node tests/texts.test.js   (text templates and the backend's sendText, with Google and Quo faked; no text is sent, no internet needed)
var assert = require('assert'), fs = require('fs'), vm = require('vm'), path = require('path'), T = require('../texts.js');
var today = '2026-12-23', H = { Address: '12 Oak St', 'Agent Name': 'Ann Lee', 'Days on Market': 58, 'Last Seen': '2026-12-20', 'Agent Phone': '(330) 555-0100 ext 4, 330-555-0100', 'Extra Phones': '3305550101; 12' };
var cond = T.DEF.filter(function (t) { return t.name === 'Condition'; })[0], first = T.DEF[0];
assert.strictEqual(T.fill(first, H, today), 'Hi, I just tried to call you about 12 Oak St. Is it still available?');
assert.strictEqual(T.days(H, today), 61, 'days since the listing was last seen are added');
assert.ok(/for 61 days/.test(T.fill(cond, H, today)));
[59, '', null].forEach(function (d) { var s = T.fill(cond, { Address: 'x', 'Days on Market': d }, today); assert.strictEqual(s, cond.under60); });
assert.ok(/for 60 days/.test(T.fill(cond, { 'Days on Market': 60 }, today)));
assert.ok(/\{address\}/.test(T.fill(first, {}, today)), 'a missing address stays visible');
T.DEF.forEach(function (t) { [t.text, t.under60 || ''].forEach(function (s) { assert.ok(!T.hasPrice(T.fill({ text: s }, H, today)), t.name); assert.ok(!/thank you|\u2014/i.test(s)); }); });
['$90', 'I can do 60K', '55,000 cash'].forEach(function (s) { assert.ok(T.hasPrice(s), s); }); assert.ok(!T.hasPrice('Is 15807 Harvard Ave still available?'));
assert.deepStrictEqual(T.phones(H).map(function (p) { return p.to; }), ['+13305550100', '+13305550101']);
assert.strictEqual(T.lastText({ activity: [{ type: 'Status' }, { type: 'Text', details: 'Text sent to +1: hi', when: 'Dec 23, 2026 1:00 PM' }] }).dir, 'out');
assert.strictEqual(T.lastText({ activity: [{ type: 'Call' }, { type: 'Text', details: 'Text sent to +1: hi' }] }), null);

var COLS = ['Lead ID', 'Agent Phone', 'Extra Phones'], leads, texts, acts, cache, P, posts, reply, logFails;
var box = { props_: function () { return { getProperty: function (n) { return P[n] || null; }, setProperty: function (n, v) { P[n] = v; }, deleteProperty: function (n) { delete P[n]; } }; },
  checkKey_: function (k) { if (k !== 'good') throw new Error('Access denied'); }, normId_: String, userEmail_: function () { return 'me'; }, col_: function (c) { return COLS.indexOf(c) + 1; },
  UrlFetchApp: { fetch: function (u, o) { posts.push([u, o]); if (reply === 'timeout') throw new Error('Timeout'); return { getResponseCode: function () { return reply[0]; }, getContentText: function () { return JSON.stringify(reply[1]); } }; } },
  CacheService: { getScriptCache: function () { return { get: function (k) { return cache[k] || null; }, put: function (k, v) { cache[k] = v; }, remove: function (k) { delete cache[k]; } }; } },
  LockService: { getScriptLock: function () { return { waitLock: function () {}, releaseLock: function () {} }; } }, SpreadsheetApp: { flush: function () {} },
  Utilities: { computeDigest: function (a, s) { return s; }, base64EncodeWebSafe: String, DigestAlgorithm: {}, Charset: {}, newBlob: function (s) { return { getBytes: function () { return Buffer.from(s); } }; } },
  getSpreadsheet_: function () { return { getSheetByName: function () { return { getRange: function (r, c) { return { getValue: function () { return leads[r - 2][c - 1]; } }; } }; } }; },
  findRow_: function (s, id) { var i = leads.findIndex(function (l) { return l[0] === String(id); }); return i < 0 ? -1 : i + 2; }, getLead_: function (id) { return { 'Lead ID': id }; },
  activity_: function (ss, sh, r, id, t, d) { if (logFails) throw new Error('sheet busy'); acts.push([id, t, d]); },
  sheetOf_: function () { return { appendRow: function (v) { texts.push(v.map(function (x) { return typeof x === 'string' ? x.replace(/^'/, '') : x; })); }, getLastRow: function () { return texts.length + 1; }, getRange: function (r, c, n) { return { getValues: function () { return texts.slice(r - 2, r - 2 + n); } }; } }; } };
vm.createContext(box); vm.runInContext(fs.readFileSync(path.join(__dirname, '../apps-script/CRM-backend-texting.gs'), 'utf8'), box);
function reset() { leads = [['1', '330-555-0100', ''], ['2', '330-555-0100', '330.555.0101']]; texts = []; acts = []; cache = {}; P = { QUO_API_KEY: 'x' }; posts = []; reply = [202, { data: { id: 'AC1', status: 'queued' } }]; logFails = false; }
var ok = { to: '+13305550100', from: 'PN1', text: 'Is 12 Oak St still available?' }, send = function (id, o) { return box.sendText('good', id, Object.assign({}, ok, o)); };
reset(); assert.throws(function () { box.sendText('bad', '1', ok); }, /Access denied/);
[[{ text: ' ' }, /empty/], [{ text: 'Is {address} ok' }, /Fill in \{address\}/], [{ to: '+13305550199' }, /not saved/], [{ to: '12' }, /US phone/], [{ from: '' }, /Pick the Quo/], [{ text: 'a'.repeat(1601) }, /too long/]].forEach(function (x) { assert.throws(function () { send('1', x[0]); }, x[1]); });
assert.strictEqual(posts.length, 0, 'nothing reached Quo');
var r = send('2'); assert.ok(r.logged); assert.deepStrictEqual(JSON.parse(posts[0][1].payload), { content: ok.text, from: 'PN1', to: ['+13305550100'] }); assert.strictEqual(acts[0][2], 'Text sent to +13305550100: ' + ok.text);
assert.ok(box.textSeen_(null, 'AC1')); assert.ok(!box.textSeen_(null, 'AC2')); assert.strictEqual(box.textedRow_(null, null, '+13305550100'), 3, 'a reply goes to the lead texted last'); assert.strictEqual(box.textedRow_(null, null, '+13305550101'), -1);
assert.throws(function () { send('2'); }, /just sent/); assert.strictEqual(posts.length, 1, 'a double click sends once');
reset(); reply = [400, { message: 'A2P Registration Not Approved' }]; assert.throws(function () { send('1'); }, /A2P/); assert.strictEqual(acts.length, 0); reply = [202, { data: { id: 'AC3' } }]; send('1'); assert.strictEqual(posts.length, 2, 'can be tried again after a clear no');
reset(); reply = 'timeout'; assert.throws(function () { send('1'); }, /Check the chat in Quo/); assert.throws(function () { send('1'); }, /just sent/);
reset(); logFails = true; assert.strictEqual(send('1').logged, false, 'sent but not logged is not an error'); assert.ok(!Object.keys(cache).some(function (k) { return /^QSEEN/.test(k); }));
reset(); assert.throws(function () { box.saveTextTemplates('good', [{ name: 'a' }]); }, /name and a text/); box.saveTextTemplates('good', [{ name: 'a', text: 'b', under60: 'c' }]); assert.strictEqual(JSON.parse(P.TEXT_TEMPLATES)[0].under60, 'c'); box.saveTextTemplates('good', null); assert.ok(!P.TEXT_TEMPLATES);
console.log('text tests passed');
