// Run: node tests/scheduler.test.js   (runs OfferScheduler.gs against a fake Google Sheet and a fake CRM. Nothing is emailed.)
var fs = require('fs'), vm = require('vm'), assert = require('assert');
function Sheet() { this.d = []; }
Sheet.prototype = {
  appendRow: function (r) { this.d.push(r.slice()); }, setFrozenRows: function () {},
  getLastRow: function () { return this.d.length; },
  getLastColumn: function () { return this.d.reduce(function (m, r) { return Math.max(m, r.length); }, 0); },
  getDataRange: function () { return this.getRange(1, 1, this.d.length, this.getLastColumn()); },
  getRange: function (r, c, nr, nc) {
    var sh = this; nr = nr || 1; nc = nc || 1;
    return {
      getValues: function () { var o = []; for (var i = 0; i < nr; i++) { var row = []; for (var j = 0; j < nc; j++) { var v = (sh.d[r - 1 + i] || [])[c - 1 + j]; row.push(v == null ? '' : v); } o.push(row); } return o; },
      setValue: function (v) { sh.d[r - 1] = sh.d[r - 1] || []; sh.d[r - 1][c - 1] = v; }
    };
  }
};
var letterAns = { ready: false }, tabs = {}, props = { OS_KEY: 'secret' }, triggers = [], crmCalls = [], crmFail = false, NOW = Date.UTC(2026, 11, 15, 22, 0);
var book = { getSheetByName: function (n) { return tabs[n]; }, insertSheet: function (n) { return (tabs[n] = new Sheet()); }, getId: function () { return 'ID'; }, getUrl: function () { return 'https://sheet'; } };
var ctx = {
  module: { exports: {} }, console: console, JSON: JSON, Math: Math, String: String, Number: Number, Object: Object,
  Date: (function () { function D(x) { return arguments.length ? new Date(x) : new Date(NOW); } D.now = function () { return NOW; }; D.UTC = Date.UTC; return D; })(),
  PropertiesService: { getScriptProperties: function () { return { getProperty: function (k) { return props[k] == null ? null : props[k]; }, setProperty: function (k, v) { props[k] = v; } }; } },
  SpreadsheetApp: { openById: function () { return book; }, create: function () { return book; }, flush: function () {} },
  LockService: { getScriptLock: function () { return { waitLock: function () {}, tryLock: function () { return true; }, releaseLock: function () {} }; } },
  ScriptApp: { getProjectTriggers: function () { return triggers; },
    newTrigger: function (h) { return { timeBased: function () { return { everyMinutes: function (m) { return { create: function () { triggers.push({ getHandlerFunction: function () { return h; }, m: m }); } }; } }; } }; } },
  Utilities: { formatDate: function (d, tz) { var o = {}; new Intl.DateTimeFormat('en-US', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date(d.getTime())).forEach(function (p) { o[p.type] = p.value; }); return o.year + '-' + o.month + '-' + o.day; } },
  UrlFetchApp: { fetch: function (u, o) { var b = JSON.parse(o.payload); crmCalls.push({ url: u, body: b });
    var ok = b.k === 'crmkey' && !(crmFail && b.fn === 'sendOffer');
    return { getResponseCode: function () { return 200; }, getContentText: function () { return JSON.stringify(ok ? { ok: true, data: b.fn === 'letterFind' ? letterAns : b.fn === 'sendOffer' ? { 'Lead ID': b.args[0] } : [] } : { ok: false, error: b.k === 'crmkey' ? 'Gmail quota' : 'Access denied' }); } }; } },
  ContentService: { createTextOutput: function (t) { return { t: t, setMimeType: function () { return this; } }; }, MimeType: { JSON: 'json' } }
};
vm.createContext(ctx);
vm.runInContext(fs.readFileSync(__dirname + '/../apps-script/OfferScheduler.gs', 'utf8'), ctx);
function call(fn, args, key) { return JSON.parse(ctx.doPost({ postData: { contents: JSON.stringify({ k: key || 'secret', fn: fn, args: args }) } }).t); }
var API = 'https://script.google.com/macros/s/AKfyc_test/exec', H = 3600 * 1000;
var offer = { lead_id: 'L1', address: '1303 Marks Church Rd', to: 'agent@example.com', cc: '', subject: '1303 Marks Church Rd | Offer', html: '<p>Hi</p>', amount: 82500, summary: 'Cash $82,500', send_at: NOW + 11 * H };

assert.strictEqual(call('ping', [], 'bad').ok, false, 'wrong key refused');
assert.strictEqual(call('scheduleOffer', [offer]).error, 'Offer Scheduler is not connected to the CRM yet (Settings, Save and test)');
assert.strictEqual(call('connect', [API, 'wrong']).ok, false, 'bad CRM key refused');
assert.strictEqual(props.CRM_KEY, undefined, 'bad key not saved');
var c = call('connect', [API, 'crmkey']);
assert.ok(c.ok && c.data.crm && c.data.trigger, 'connected and trigger on');
assert.strictEqual(crmCalls.filter(function (x) { return x.body.fn === 'sendOffer'; }).length, 0, 'connect never sends');
assert.strictEqual(triggers.length, 1); assert.strictEqual(triggers[0].m, 5);
call('connect', [API, 'crmkey']); assert.strictEqual(triggers.length, 1, 'trigger not doubled');

assert.ok(/at least 1 minute/.test(call('scheduleOffer', [Object.assign({}, offer, { send_at: NOW + 1000 })]).error), 'past time refused');
assert.ok(/agent email/.test(call('scheduleOffer', [Object.assign({}, offer, { to: '' })]).error));
var s = call('scheduleOffer', [offer]); assert.ok(s.ok); var id = s.data.id;
assert.strictEqual(s.data.status, 'scheduled');
assert.strictEqual(call('listOffers', ['L1']).data.length, 1);
assert.strictEqual(call('listOffers', ['L2']).data.length, 0);

// not due yet: nothing goes out
ctx.processDueOffers(); assert.strictEqual(crmCalls.filter(function (x) { return x.body.fn === 'sendOffer'; }).length, 0, 'not due, not sent');
// due: goes out once through the CRM's own sendOffer, with the exact email
NOW += 11 * H + 2 * 60000;
var d = ctx.processDueOffers(); assert.strictEqual(d.sent, 1);
var sent = crmCalls.filter(function (x) { return x.body.fn === 'sendOffer'; });
assert.strictEqual(sent.length, 1); assert.strictEqual(sent[0].url, API);
assert.deepStrictEqual(sent[0].body.args, ['L1', { to: 'agent@example.com', cc: '', subject: '1303 Marks Church Rd | Offer', html: '<p>Hi</p>', amount: 82500, summary: 'Cash $82,500' }]);
assert.strictEqual(call('listOffers', []).data[0].status, 'sent');
ctx.processDueOffers(); assert.strictEqual(crmCalls.filter(function (x) { return x.body.fn === 'sendOffer'; }).length, 1, 'never sent twice');
assert.ok(/already sent/.test(call('cancelOffer', [id]).error));
assert.ok(/already sent/.test(call('sendOfferNow', [id]).error));

// cancel
var s2 = call('scheduleOffer', [Object.assign({}, offer, { lead_id: 'L2', send_at: NOW + 2 * H })]).data;
assert.strictEqual(call('cancelOffer', [s2.id]).data.status, 'cancelled');
NOW += 3 * H; ctx.processDueOffers(); assert.strictEqual(crmCalls.filter(function (x) { return x.body.fn === 'sendOffer'; }).length, 1, 'cancelled not sent');

// reschedule
var s3 = call('scheduleOffer', [Object.assign({}, offer, { lead_id: 'L3', send_at: NOW + H })]).data;
assert.strictEqual(call('rescheduleOffer', [s3.id, NOW + 5 * H]).data.send_at, NOW + 5 * H);
NOW += 2 * H; ctx.processDueOffers(); assert.strictEqual(crmCalls.filter(function (x) { return x.body.fn === 'sendOffer'; }).length, 1, 'moved later, not sent yet');

// too late = missed, not sent; Send now sends it
NOW += 3 * H + 7 * H; var m = ctx.processDueOffers(); assert.strictEqual(m.missed, 1); assert.strictEqual(m.sent, 0);
var l3 = call('listOffers', ['L3']).data[0]; assert.strictEqual(l3.status, 'missed');
assert.strictEqual(call('sendOfferNow', [s3.id]).data.status, 'sent');

// CRM failure = failed, not retried by itself
crmFail = true;
var s4 = call('scheduleOffer', [Object.assign({}, offer, { lead_id: 'L4', send_at: NOW + H })]).data;
NOW += H + 60000; assert.strictEqual(ctx.processDueOffers().failed, 1);
var n = crmCalls.length; ctx.processDueOffers(); assert.strictEqual(crmCalls.length, n, 'failed not retried');
var f4 = call('listOffers', ['L4']).data[0]; assert.strictEqual(f4.status, 'failed'); assert.strictEqual(f4.error, 'Gmail quota');
crmFail = false; assert.strictEqual(call('sendOfferNow', [s4.id]).data.status, 'sent');
// attached files: saved in pieces in the Files tab, put back together and sent with the offer
crmCalls.length = 0;
var big = Buffer.alloc(100000, 7).toString('base64'), small = Buffer.from('PDF').toString('base64');
assert.ok(/at most 10/.test(call('scheduleOffer', [Object.assign({}, offer, { lead_id: 'L5', send_at: NOW + H, files: new Array(11).fill({ name: 'a.pdf', type: 'application/pdf', data: small }) })]).error), '11 files refused');
assert.ok(/broken/.test(call('scheduleOffer', [Object.assign({}, offer, { lead_id: 'L5', send_at: NOW + H, files: [{ name: 'a.pdf', data: 'not base64!' }] })]).error), 'bad data refused');
var s5 = call('scheduleOffer', [Object.assign({}, offer, { lead_id: 'L5', send_at: NOW + H, files: [{ name: 'Proof of funds.pdf', type: 'application/pdf', data: big }, { name: 'Comps.png', type: 'image/png', data: small }] })]).data;
assert.deepStrictEqual(s5.files, ['Proof of funds.pdf', 'Comps.png']);
assert.ok(tabs.Files.d.length > 4, 'big file cut into pieces');
assert.ok(tabs.Files.d.every(function (r) { return String(r[4] || '').length <= 40000; }), 'no piece over a cell');
NOW += H + 60000; assert.strictEqual(ctx.processDueOffers().sent, 1);
var a5 = crmCalls.filter(function (x) { return x.body.fn === 'sendOffer'; })[0].body.args[1].attachments;
assert.deepStrictEqual(a5, [{ name: 'Proof of funds.pdf', type: 'application/pdf', data: big }, { name: 'Comps.png', type: 'image/png', data: small }], 'files sent whole');
// files lost from the sheet: not sent without them
var s6 = call('scheduleOffer', [Object.assign({}, offer, { lead_id: 'L6', send_at: NOW + H, files: [{ name: 'x.pdf', type: 'application/pdf', data: small }] })]).data;
tabs.Files.d = tabs.Files.d.filter(function (r) { return r[0] !== s6.id; });
NOW += H + 60000; var n6 = crmCalls.length; assert.strictEqual(ctx.processDueOffers().failed, 1);
assert.strictEqual(crmCalls.length, n6, 'CRM not called when files are missing');
assert.ok(call('ping', []).data.files, 'ping says files work');

// a preapproval letter: the offer waits for the letter of that US day, then goes out once with it
function sends(fn) { return crmCalls.filter(function (x) { return x.body.fn === fn; }); }
var home = { address: '12 Oak St', city: 'Memphis', state: 'TN', zip: '38114', amount: 80000 }, T9 = Date.UTC(2026, 11, 28, 15, 0);   // 9 AM Central
NOW = Date.UTC(2026, 11, 27, 22, 0); crmCalls.length = 0; assert.ok(call('ping', []).data.letters);
assert.ok(/full address/.test(call('scheduleOffer', [Object.assign({}, offer, { send_at: T9, letter: { address: 'x' } })]).error));
var s7 = call('scheduleOffer', [Object.assign({}, offer, { lead_id: 'L7', send_at: T9, letter: home, files: [{ name: 'Comps.png', type: 'image/png', data: small }] })]).data;
assert.deepStrictEqual(s7.letter, home); assert.strictEqual(s7.test, false);
ctx.processDueOffers(); assert.strictEqual(crmCalls.length, 0, 'before its time nothing is looked for');
assert.ok(/not here yet/.test(call('sendOfferNow', [s7.id]).error)); assert.strictEqual(sends('letterFind')[0].body.args[0].date, '2026-12-27');
NOW = T9 + 60000; var w7 = ctx.processDueOffers(); assert.strictEqual(w7.waiting, 1); assert.strictEqual(sends('sendOffer').length, 0, 'no letter, nothing goes out');
var l7 = call('listOffers', ['L7']).data[0]; assert.strictEqual(l7.status, 'scheduled'); assert.ok(/Waiting for today's letter/.test(l7.error));
assert.strictEqual(sends('letterFind').pop().body.args[0].date, '2026-12-28', 'the letter has to carry the day it goes out');
letterAns = { ready: false, near: 'the amount is not $80000' }; ctx.processDueOffers(); assert.ok(/amount is not/.test(call('listOffers', ['L7']).data[0].error));
letterAns = { ready: true, name: '12 Oak St - Preapproval Letter.pdf', type: 'application/pdf', data: small };
NOW += 40 * 60000; assert.strictEqual(ctx.processDueOffers().sent, 1);
assert.deepStrictEqual(sends('sendOffer')[0].body.args[1].attachments.map(function (f) { return f.name; }), ['Comps.png', '12 Oak St - Preapproval Letter.pdf']);
assert.strictEqual(call('listOffers', ['L7']).data[0].error, ''); ctx.processDueOffers(); assert.strictEqual(sends('sendOffer').length, 1, 'once');
// the US day is over before any letter came: held, even though the offer is less than 6 hours late
letterAns = { ready: false }; var T8 = Date.UTC(2026, 11, 30, 3, 0);   // 9 PM Central on Dec 29
var s8 = call('scheduleOffer', [Object.assign({}, offer, { lead_id: 'L8', send_at: T8, letter: home })]).data;
NOW = T8 + 60000; assert.strictEqual(ctx.processDueOffers().waiting, 1);
letterAns = { ready: true, name: 'late.pdf', type: 'application/pdf', data: small }; NOW = Date.UTC(2026, 11, 30, 6, 5);
assert.strictEqual(ctx.processDueOffers().missed, 1); assert.strictEqual(sends('sendOffer').length, 1, 'a letter of another day never goes');
// a test goes to the CRM's own mailbox and never through sendOffer
var s9 = call('scheduleOffer', [Object.assign({}, offer, { lead_id: 'L9', send_at: NOW + H, letter: home, test: 1 })]).data; assert.strictEqual(s9.test, true);
NOW += H + 60000; assert.strictEqual(ctx.processDueOffers().sent, 1); assert.strictEqual(sends('testOffer').length, 1); assert.strictEqual(sends('sendOffer').length, 1);
console.log('scheduler tests passed');
