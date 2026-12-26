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
var ow = T.pickList(T.DEF, 1); assert.ok(ow.length && ow.every(function (t) { return /\{owner\}/.test(t.text); })); assert.ok(!T.pickList(T.DEF).some(function (t) { return /\{owner\}/.test(t.text); }), 'agents never get the owner text');
assert.strictEqual(T.fill(ow[0], H, today, 'Pat').indexOf('Hi Pat, is this the owner of 12 Oak St?'), 0); assert.ok(/\{owner\}/.test(T.fill(ow[0], H, today)), 'no name is never guessed'); assert.deepStrictEqual(T.pickList([{ name: 'a', text: 'b' }], 1), ow, 'saved agent texts keep the owner text there');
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

/* Scheduled texts: the standard time, then the backend against a small fake Sheet and a clock we move. */
var page = fs.readFileSync(path.join(__dirname, '../index.html'), 'utf8'), tz = {}; vm.createContext(tz);
vm.runInContext(page.match(/^function tzWall[\s\S]*?^function wallToMs.*$/m)[0], tz);
var std = function (iso) { return new Date(T.standardAt(Date.parse(iso), tz.tzWall, tz.wallToMs)).toISOString().slice(0, 16); };
assert.strictEqual(std('2026-12-25T18:15:00+02:00'), '2026-12-26T14:00', '4 PM in Egypt the next day (winter, UTC+2)');
assert.strictEqual(std('2026-12-26T01:30:00+02:00'), '2026-12-26T14:00', 'after midnight it is still the evening before');
assert.strictEqual(std('2026-12-26T07:00:00+02:00'), '2026-12-27T14:00'); assert.strictEqual(std('2026-12-31T20:00:00+02:00'), '2027-01-01T14:00');
assert.strictEqual(std('2027-07-01T20:00:00+03:00'), '2027-07-02T13:00', 'summer time, UTC+3');

var NOW = Date.parse('2026-12-25T16:00:00Z'), AT = Date.parse('2026-12-26T14:00:00Z'), H1 = 36e5, tabs, trig = [], baseSheets = box.getSpreadsheet_, unq = function (x) { return typeof x === 'string' ? x.replace(/^'/, '') : x; };
box.Date = (function () { function D(x) { return arguments.length ? new Date(x) : new Date(NOW); } D.now = function () { return NOW; }; return D; })();
box.ScriptApp = { getProjectTriggers: function () { return trig; }, newTrigger: function (h) { return { timeBased: function () { return { everyMinutes: function (m) { return { create: function () { trig.push({ m: m, getHandlerFunction: function () { return h; } }); } }; } }; } }; } };
box.Utilities.formatDate = function (d, z) { return d.toISOString() + z; };
var textsTab = box.sheetOf_, held = 0;
box.LockService = { getScriptLock: function () { return { waitLock: function () { assert.strictEqual(held, 0, 'the lock is never taken twice'); held = 1; }, releaseLock: function () { held = 0; } }; } };
box.sheetOf_ = function (ss, n, cols) { if (n === 'Texts') return textsTab(); return tabs[n] = tabs[n] || grid(cols); };
box.getSpreadsheet_ = function () { return { getSheetByName: function (n) { return n === 'Leads' ? baseSheets().getSheetByName(n) : tabs[n] || null; } }; };
function grid(cols) { var g = [cols.slice()]; return { g: g, getLastRow: function () { return g.length; }, appendRow: function (v) { g.push(v.map(unq)); },
  getRange: function (r, c, nr, nc) { return { getValues: function () { return g.slice(r - 1, r - 1 + nr).map(function (x) { return x.slice(c - 1, c - 1 + nc); }); }, setValue: function (v) { g[r - 1][c - 1] = unq(v); }, setValues: function (vs) { vs.forEach(function (v, i) { v.forEach(function (x, j) { g[r - 1 + i][c - 1 + j] = unq(x); }); }); } }; } }; }
var fresh = function () { reset(); tabs = {}; NOW = Date.parse('2026-12-25T16:00:00Z'); }, sch = function (o) { return box.scheduleText('good', '1', Object.assign({ at: AT, address: '12 Oak St' }, ok, o)); }, state = function () { return tabs['Scheduled Texts'].g.slice(1).map(function (r) { return r[8]; }).join(); };
fresh(); assert.strictEqual(box.scheduledTexts('good').length, 0); [['scheduleText', '1', {}], ['scheduledTexts'], ['cancelText', 'x'], ['moveText', 'x', AT]].forEach(function (a) { assert.throws(function () { box[a[0]].apply(null, ['bad'].concat(a.slice(1))); }, /Access denied/); });
[[{ at: NOW }, /at least 1 minute/], [{ at: NOW + 61 * 24 * H1 }, /60 days/], [{ to: '+13305550199' }, /not saved/], [{ text: '{address}?' }, /Fill in/]].forEach(function (x) { assert.throws(function () { sch(x[0]); }, x[1]); });
var q = sch(); sch({ text: 'two' }); assert.strictEqual(q.send_at, AT); assert.strictEqual(q.status, 'scheduled'); assert.strictEqual(trig.length, 1, 'one check, turned on once'); assert.strictEqual(trig[0].m, 5); assert.throws(function () { sch(); }, /already scheduled/);
box.sendDueTexts(); NOW = AT - 1; box.sendDueTexts(); assert.strictEqual(posts.length, 0, 'nothing goes out early');
NOW = AT + 4 * 60000; box.sendDueTexts(); box.sendDueTexts(); assert.strictEqual(posts.length, 2, 'each goes out once'); assert.strictEqual(state(), 'sent,sent'); assert.deepStrictEqual(JSON.parse(posts[0][1].payload), { content: ok.text, from: 'PN1', to: ['+13305550100'] }); assert.strictEqual(acts.length, 2, 'logged on the lead when it goes out'); assert.ok(!P.TEXT_NEXT); assert.throws(function () { box.cancelText('good', q.id); }, /already sent/);
fresh(); q = sch(); box.cancelText('good', q.id); NOW = AT + 1; box.sendDueTexts(); assert.strictEqual(posts.length, 0, 'a cancelled text never goes out'); assert.strictEqual(box.scheduledTexts('good').length, 0);
fresh(); q = sch(); box.moveText('good', q.id, AT + H1); NOW = AT + 1; box.sendDueTexts(); assert.strictEqual(posts.length, 0); NOW = AT + H1; box.sendDueTexts(); assert.strictEqual(posts.length, 1, 'a moved text goes out at the new time');
fresh(); sch(); NOW = AT + 4 * H1; box.sendDueTexts(); assert.strictEqual(posts.length, 0, 'too late is held'); assert.strictEqual(state(), 'missed'); q = box.scheduledTexts('good')[0]; box.moveText('good', q.id, NOW + H1); assert.strictEqual(state(), 'scheduled');
[[400, { message: 'No credits' }], 'timeout'].forEach(function (bad) { fresh(); reply = bad; sch(); NOW = AT; box.sendDueTexts(); NOW += 6 * 60000; box.sendDueTexts(); assert.strictEqual(posts.length, 1, 'a failed text is not tried again by itself'); assert.strictEqual(state(), 'failed'); assert.ok(/No credits|Check the chat/.test(box.scheduledTexts('good')[0].error)); });
fresh(); sch(); tabs['Scheduled Texts'].g[1][8] = 'sending'; tabs['Scheduled Texts'].g[1][10] = AT; NOW = AT + 16 * 60000; box.sendDueTexts(); assert.strictEqual(state(), 'failed', 'stopped halfway is never sent twice'); assert.strictEqual(posts.length, 0);
console.log('text tests passed');
