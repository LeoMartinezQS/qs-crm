// Run: node tests/letter.test.js   (the letter's date, address and form values, and the backend's reading of DoubleClose's email. Google is faked, nothing is sent.)
var assert = require('assert'), fs = require('fs'), vm = require('vm'), zlib = require('zlib'), T = require('../letter.js');
assert.strictEqual(T.day(Date.UTC(2026, 11, 28, 5, 59)), '2026-12-27'); assert.strictEqual(T.day(Date.UTC(2026, 11, 28, 6, 1)), '2026-12-28', '8 AM in Cairo is the new day');
assert.strictEqual(T.day(Date.UTC(2026, 6, 2, 4, 59)), '2026-07-01', 'summer time');
var L = { Address: '12 Oak St,', City: ' Memphis ', State: 'tn', ZIP: 38114 }, c = T.spec(L, '$80,000');
assert.deepStrictEqual(c, { address: '12 Oak St', city: 'Memphis', state: 'TN', zip: '38114', amount: 80000 }); assert.strictEqual(T.bad(c), '');
assert.strictEqual(T.spec({ ZIP: '2134' }).zip, '02134'); assert.ok(/New York/.test(T.bad(T.spec(Object.assign({}, L, { State: 'NY' }), 1e5)))); assert.ok(/full address/.test(T.bad(T.spec(Object.assign({}, L, { ZIP: '' }), 1e5)))); assert.ok(/amount/.test(T.bad(T.spec(L, ''))));
var ME = { first: 'Pat', last: 'Doe', phone: '(330) 555-0100', email: 'me@x.com', llc: 'QS CAPITAL LLC' }, f = T.fields(c, ME, '2026-12-28');
assert.strictEqual(f.street + ' ' + f.city + ' ' + f.state + ' ' + f.zip, '12 Oak St, Memphis, Tennessee 38114'); assert.strictEqual(f.price, '80000');
var noon = Date.UTC(2026, 11, 28, 18), at = [{ letter: { date: '2026-12-28' } }];
assert.strictEqual(T.stop(at, null, noon), ''); assert.ok(/dated Mon, Dec 28/.test(T.stop(at, null, noon + 864e5))); assert.strictEqual(T.stop([], c, noon), ''); assert.ok(/not attached yet/.test(T.stop([], c, 0))); assert.strictEqual(T.stop([], null, 0), '');

function pdf(day, amount, addr) {
  var z = zlib.deflateSync(Buffer.from('BT (' + day + ' To Whom it May Concern:) Tj (This letter is to inform you that QS CAPITAL LLC has been approved for a private real estate loan in the amount of $' + amount + ' for the purchase of ' + addr + ' United States.) Tj ET'));
  return Buffer.concat([Buffer.from('%PDF-1.7\n<</Filter /FlateDecode /Length ' + z.length + '>> stream\n'), z, Buffer.from('\nendstream')]);
}
var files = {}, mails = [], sent = [], gets = 0, cache = {}, D = Utilities();
function Utilities() { return { formatDate: function (d) { return T.day(d.getTime()); }, base64Encode: function (b) { return Buffer.from(b).toString('base64'); }, base64DecodeWebSafe: function (s) { return Buffer.from(s, 'base64'); }, newBlob: function (b) { return { getDataAsString: function () { return b.toString(); } }; } }; }
var box = { Utilities: D, checkKey_: function (k) { if (k !== 'good') throw new Error('Access denied'); }, props_: function () { return { getProperty: function () { return null; } }; }, quoLines_: function () { return [{ number: '+13305550100' }]; },
  Session: { getEffectiveUser: function () { return { getEmail: function () { return 'me@x.com'; } }; } }, CacheService: { getScriptCache: function () { return { get: function (k) { return cache[k] || null; }, put: function (k, v) { cache[k] = v; } }; } },
  UrlFetchApp: { fetch: function (u, o) { assert.ok(!o || !o.method || o.method === 'get', 'the backend never sends the form'); gets++; return { getResponseCode: function () { return files[u] ? 200 : 404; }, getContent: function () { return [].slice.call(files[u]).map(function (b) { return b > 127 ? b - 256 : b; }); } }; } },
  GmailApp: { search: function () { return [{ getMessages: function () { return mails; } }]; }, sendEmail: function (to, s, t, o) { sent.push([to, s, o]); } }, offerFiles_: function (o) { return o.attachments || []; }, inlineSigImages_: function (h) { return { html: h, images: {} }; } };
vm.createContext(box); vm.runInContext(fs.readFileSync(__dirname + '/../apps-script/CRM-backend-letter.gs', 'utf8'), box);
function mail(n, body, from) { files['https://la.doubleclose.com/sent/' + n + '.pdf'] = body; var j = Buffer.from(JSON.stringify({ url: 'http://la.doubleclose.com/sent/' + n + '.pdf' })).toString('base64url');
  mails.push({ getFrom: function () { return from || 'J <jlewis@doubleclose.com>'; }, getDate: function () { return new Date(noon); }, getBody: function () { return '<a href="https://send-link.email/x?a=1&amp;message=aa.' + j + '.bb">Letter</a>'; } }); }
var A = '12 Oak St, Memphis, Tennessee 38114', ask = Object.assign({ date: '2026-12-28' }, c), find = function (o) { return box.letterFind('good', Object.assign({}, ask, o)); };
assert.throws(function () { box.letterFind('bad', ask); }); assert.strictEqual(find().ready, false);
mail('Fake', pdf('December 28th, 2026', 80000, A), 'x@evil.com'); assert.strictEqual(find().ready, false, 'only DoubleClose\'s own emails');
mail('Old', pdf('December 27th, 2026', 80000, A)); assert.ok(/not dated December 28th/.test(find().near));
mail('Less', pdf('December 28th, 2026', 8000, A)); assert.strictEqual(find().ready, false);
mail('Right', pdf('December 28th, 2026', 80000, A)); var r = find(); assert.ok(r.ready); assert.strictEqual(r.name, '12 Oak St, Memphis, TN 38114 - Preapproval Letter.pdf'); assert.strictEqual(Buffer.from(r.data, 'base64').compare(files['https://la.doubleclose.com/sent/Right.pdf']), 0, 'the PDF is passed on unchanged');
assert.strictEqual(find({ address: '1 Elm St' }).ready, false); assert.strictEqual(find({ amount: 80001 }).ready, false); var g = gets; find({ amount: 80001 }); assert.strictEqual(gets, g, 'a letter read once is not downloaded again');
assert.deepStrictEqual(JSON.parse(JSON.stringify(box.letterMe('good'))), { first: 'Leo', last: 'Martinez', phone: '1 (330) 555-0100', email: 'me@x.com', llc: 'QS CAPITAL LLC' });
box.testOffer('good', 'L1', { to: 'agent@x.com', cc: 'b@x.com', subject: 'S', html: '<p>x</p>', attachments: [1] }); assert.strictEqual(sent.length, 1); assert.strictEqual(sent[0][0], 'me@x.com'); assert.strictEqual(sent[0][1], 'TEST: S'); assert.ok(!sent[0][2].cc);
var src = fs.readFileSync(__dirname + '/../letter.js', 'utf8') + fs.readFileSync(__dirname + '/../apps-script/CRM-backend-letter.gs', 'utf8'); assert.ok(!/version_hash|\d{3}\D{1,2}595/.test(src), 'no phone number and no robot mark in public code');
console.log('letter tests passed');
