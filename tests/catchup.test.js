/* node tests/catchup.test.js   Which Quo calls and texts are on a lead already (apps-script/CRM-backend-catchup.gs) */
var fs = require('fs'), vm = require('vm'), assert = require('assert');
var box = { module: { exports: {} } }; vm.runInNewContext(fs.readFileSync(__dirname + '/../apps-script/CRM-backend-catchup.gs', 'utf8'), box);
var C = box.module.exports, T = Date.parse('2026-12-27T12:00:00Z'), min = 6e4;
var row = function (m, type, s) { return [new Date(T + m * min), '1', '1 Sample Ave', type, s]; };
var is = C.seen([
  row(0, 'Text', 'Quo text received from +13305550142: Yes, it is: call me'),
  row(5, 'Text', 'Text sent to +13305550142: Is it still available?'),
  row(30, 'Call', 'Quo outgoing call, answered, 5m 1s (+13305550143)'),
], { AC1: 1 });
var text = function (o) { return Object.assign({ type: 'Text', id: 'ACx', dir: 'incoming', phone: '+13305550142', text: 'Yes, it is: call me', at: T }, o); };
var call = function (o) { return Object.assign({ type: 'Call', id: 'ACy', dir: 'outgoing', phone: '+13305550143', answered: true, seconds: 301, from: T + 25 * min, at: T + 30 * min }, o); };
assert(is(text({})), 'a text that is on the timeline');
assert(is(text({ id: 'AC1', text: 'anything', phone: '+13305550199' })), 'a text whose Quo id is known');
assert(!is(text({ text: 'Another one' })), 'another text of the same number');
assert(!is(text({ dir: 'outgoing' })), 'the same words the other way');
assert(is(text({ dir: 'outgoing', text: 'Is it still available?', at: T + 4 * min })), 'a text he sent from the CRM');
assert(!is(text({ phone: '+13305550143' })), 'another number');
assert(is(call({})), 'a call that is on the timeline');
assert(is(call({ from: T - 600 * min, at: T - 595 * min })), 'a call whose notice came hours later');
assert(!is(call({ seconds: 60, from: T + 90 * min, at: T + 91 * min })), 'a second call to that number');
assert.strictEqual(C.words(call({})), 'Quo outgoing call, answered, 5m 1s (+13305550143)');
assert.strictEqual(C.words(call({ answered: false, seconds: 0 })), 'Quo outgoing call, no-answer (+13305550143)');
assert.strictEqual(C.words(text({ text: 'Hi' })), 'Quo text received from +13305550142: Hi');
/* The timeline line is read by the follow-up rules */
var F = require('../flags.js');
assert.strictEqual(C.about([[new Date(T), '7', '+13305550142', '', 'outgoing'], [new Date(T + 9 * min), '8', '+13305550142', '', 'outgoing']], text({ at: T + 5 * min })), '7', 'the home he had asked about at that time');
assert.strictEqual(C.about([], text({})), '');
console.log('catch-up: all passed');
