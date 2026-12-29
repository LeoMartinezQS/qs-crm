/* node tests/chat.test.js   The last texts and calls with one number, for the follow-up note (apps-script/CRM-backend-chat.gs) */
var fs = require('fs'), vm = require('vm'), assert = require('assert');
var asked = [], quo = {}, box = { module: { exports: {} }, checkKey_: function (k) { if (k !== 'key') throw new Error('Wrong key'); }, usPhone_: function (p) { var d = String(p).replace(/\D/g, ''); return d.length === 10 ? '+1' + d : ''; },
  quoApi_: function (how, path) { assert.strictEqual(how, 'get', 'it only reads'); asked.push(path); return { data: path.indexOf('/calls') === 0 ? quo.calls : path.indexOf('&from=') > 0 ? quo.theirs : quo.mine }; } };
vm.runInNewContext(fs.readFileSync(__dirname + '/../apps-script/CRM-backend-chat.gs', 'utf8'), box);
var at = function (m) { return new Date(Date.parse('2026-12-29T12:00:00Z') + m * 6e4).toISOString(); };
quo.theirs = [{ id: 'AC5', direction: 'incoming', text: 'See the roof', createdAt: at(50), status: 'received', media: [{ url: 'https://files.example/a', type: 'image/jpeg' }, { url: 'http://not.safe/b', type: 'image/png' }, { url: 'https://files.example/c', type: null }] }, { id: 'AC1', direction: 'incoming', text: 'Yes', createdAt: at(10), status: 'received' }];
quo.mine = [{ id: 'AC4', direction: 'outgoing', text: 'Any photos?', createdAt: at(40), status: 'delivered' }, { id: 'AC0', direction: 'outgoing', text: 'Is it available?', createdAt: at(0), status: 'failed' }];
quo.calls = [{ id: 'CL3', direction: 'incoming', createdAt: at(30), completedAt: at(31), answeredAt: null, duration: 0, voicemail: { status: 'completed', duration: 21, recordingUrl: 'https://files.example/v.mp3', transcript: 'Call me back' } }, { id: 'CL2', direction: 'outgoing', createdAt: at(20), answeredAt: at(20), completedAt: at(24), duration: 240 }, { id: 'CL9', direction: 'outgoing', createdAt: at(55), completedAt: null }, { id: 'CL1', direction: 'outgoing', createdAt: at(-30), completedAt: at(-29), duration: 5 }];
var plain = function (x) { return JSON.parse(JSON.stringify(x)); }, r = plain(box.quoChat('key', '(330) 555-0142'));
assert.deepStrictEqual(r.map(function (x) { return x.id; }), ['AC0', 'AC1', 'CL2', 'CL3', 'AC4', 'AC5'], 'the newest 6, the oldest first, and not the call that is going on');
assert.deepStrictEqual(r[5].files, [{ url: 'https://files.example/a', type: 'image/jpeg' }, { url: 'https://files.example/c', type: '' }], 'photos and files, only over https');
assert.deepStrictEqual([r[3].kind, r[3].text, r[3].seconds, r[3].files[0].url], ['voicemail', 'Call me back', 21, 'https://files.example/v.mp3']);
assert.deepStrictEqual([r[2].kind, r[2].mine, r[2].answered, r[2].seconds], ['call', true, true, 240]);
assert.strictEqual(r[0].failed, true, 'a text that did not arrive says so');
assert(asked.length === 3 && asked.every(function (p) { return p.indexOf('%2B13305550142') > 0; }), 'only this number is asked for');
assert.throws(function () { box.quoChat('no', '3305550142'); }, /Wrong key/);
assert.throws(function () { box.quoChat('key', '12'); }, /Not a phone number/);
console.log('chat ok');
