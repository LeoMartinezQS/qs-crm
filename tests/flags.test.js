// Run: node tests/flags.test.js   (the daily follow-up list: which lead is flagged and why; no internet needed)
var assert = require('assert'), fs = require('fs'), vm = require('vm'), path = require('path'), F = require('../flags.js');
var at = function (d, h) { return Date.parse('2026-12-' + d + 'T' + (h || '12') + ':00:00Z'); }, day = function (ms) { return new Date(ms).toISOString().slice(0, 10); };
var out = function (d, s, h) { return [at(d, h), 'Text', 'Text sent to +13305550100: ' + s]; }, inn = function (d, s, h) { return [at(d, h), 'Text', 'Quo text received from +13305550100: ' + s]; };
var offer = function (d) { return [at(d), 'Offer', 'Offer emailed to a@b.co: 1 Oak | Offer. Cash $60,000']; }, call = function (d, s, h) { return [at(d, h), 'Call', s || 'Quo outgoing call, answered, 5m 48s (+1)']; };
var date = function (d, h) { return [at(d, h), 'Follow up', 'Next date: x']; }, skip = function (d) { return [at(d), 'Note', F.SKIPPED]; };
var J = function (st, rows, fu, x) { var r = F.judge({ Status: st, 'Follow Up': fu || '' }, rows, day, Object.assign({ today: '2026-12-28', now: at('28', '09') }, x)); return r && [r.k, r.why, r.days]; };
var is = function (got, want, what) { assert.deepStrictEqual(got, want, what); };

// no answer
is(J('Contacted Agent', [out('24', 'Is 1 Oak still available?')]), ['ask', 'text', 4]);
is(J('Contacted Agent', [out('24', 'Is it available?'), out('26', 'Any updates')]), ['ask', 'text', 4], 'counted from the first question they left open');
is(J('Contacted Agent', [out('24', 'Is it available?'), inn('25', 'Yes'), out('26', 'What is the rent?')]), ['ask', 'text', 2], 'answered once, then quiet');
is(J('Contacted Agent', [out('26', 'What is the rent?'), out('26', 'Merry Christmas', '13')]), ['ask', 'text', 2], 'a later text without a question does not hide the question');
is(J('Contacted Agent', [out('28', 'Is it available?')]), null, 'asked today: gets the day to answer');
is(J('Contacted Agent', [out('27', 'Is it available?', '22')]), null, 'asked late last night'); is(J('Contacted Agent', [out('27', 'Is it available?', '14')]), ['ask', 'text', 1]);
is(J('Offer Sent', [offer('20')]), ['ask', 'offer', 8]); is(J('Offer Sent', [offer('20'), [at('21'), 'Offer', 'Offer set to $5']]), ['ask', 'offer', 8]);
is(J('Contacted Agent', [out('24', 'Is it available?'), call('25', 'Quo outgoing call, answered, 0m 9s (+1)')]), ['ask', 'text', 4], 'a call that short answers nothing');
// they wrote back: his move, with the question next to it
var r = F.judge({ Status: 'Contacted Agent', 'Follow Up': '' }, [out('26', 'Do you have the rent roll?'), inn('27', 'Who is this?')], day, { today: '2026-12-28' });
is([r.k, r.why, r.mine, r.say], ['dispo', 'back', 'Do you have the rent roll?', 'Who is this?']);
is(J('Contacted Agent', [out('24', 'Rent roll?'), inn('25', 'Who is this?'), skip('26')]), ['ask', 'text', 4], 'he says it was not an answer');
is(J('Contacted Agent', [out('24', 'Rent roll?'), inn('25', 'Who?'), skip('26'), inn('27', 'Here it is')]), ['dispo', 'back', 1], 'and then they answered');
is(J('Offer Sent', [offer('20'), [at('21'), 'Email', 'Reply to your offer from a@b.co: Re: 1 Oak']]), ['dispo', 'back', 7]);
is(J('Offer Sent', [offer('20'), [at('20', '13'), 'Email', 'Reply to your offer from mailer-daemon@googlemail.com: Failure']]), ['dispo', 'bounce', 8]);
is(J('Offer Sent', [offer('20'), [at('20', '13'), 'Email', 'Reply to your offer from mailer-daemon@googlemail.com: Failure'], offer('21')]), ['ask', 'offer', 7], 'sent again to the right address');
// no dispo
is(J('Contacted Agent', [call('26')]), ['dispo', 'talk', 2]); is(J('Contacted Agent', [out('24', 'Available?'), call('26')]), ['dispo', 'talk', 2]);
is(J('Contacted Agent', [inn('24', 'Call me'), call('26', 'No answer')]), ['dispo', 'call', 2]);
is(J('Contacted Agent', [inn('24', 'I will send it'), out('24', 'Thanks', '13')]), ['dispo', 'none', 4]); is(J('Negotiating', []), ['dispo', 'none', 0]);
is(J('Follow Up', []), ['dispo', 'due', 0]); is(J('Contacted Agent', [], '2026-12-25'), ['dispo', 'due', 3]);
// a date, a pass or a scheduled text keeps it quiet
is(J('Contacted Agent', [out('24', 'Available?')], '2026-12-30'), null); is(J('Dead', [out('24', 'Available?')]), null); is(J('Under Contract', [inn('24', 'x')]), null);
is(J('Contacted Agent', [out('24', 'Available?')], '2026-12-28'), ['ask', 'text', 4], 'the date has come and there is still no answer');
is(J('Contacted Agent', [out('24', 'Available?'), date('25'), inn('26', 'Yes')], '2026-12-30'), ['dispo', 'back', 2], 'they wrote after the date was set');
is(J('Contacted Agent', [inn('24', 'Yes'), date('25')], '2026-12-30'), null); is(J('Contacted Agent', [inn('24', 'Yes')], '2026-12-30'), null, 'a date from before dates were written down');
is(J('Contacted Agent', [out('24', 'Available?')], '', { queued: 1 }), null); is(J('Contacted Agent', [inn('24', 'Yes')], '', { queued: 1 }), ['dispo', 'back', 4]);
// only looked at
is(J('Lead Checked', []), ['open', 'looked', 0]); is(J('Lead Calculated', []), ['open', 'numbers', 0]); is(J('New', []), null);

// the backend
var rows = [[new Date(1000), '11', 'x', 'Text', 'a'], [new Date(3000), 11, 'x', 'Call', 'c'], [new Date(2000), '11', 'x', 'Status', 'no'], ['', '11', 'x', 'Call', 'no date'], [new Date(5), '-', '', 'Call', 'no lead'], [new Date(9000), '12', 'x', 'Follow up', 'Next date: 2026-12-30']];
for (var i = 0; i < 30; i++) rows.push([new Date(i + 1), '13', 'x', 'Text', String(i)]);
var G = { checkKey_: function (k) { if (k !== 'good') throw new Error('Access denied'); }, normId_: function (x) { return String(x).trim(); }, Date: Date, getSpreadsheet_: function () { return { getSheetByName: function () { return rows && { getLastRow: function () { return rows.length + 1; }, getRange: function (a, b, n, w) { return { getValues: function () { return rows.map(function (r) { return r.slice(0, w); }); } }; } }; } }; } };
vm.createContext(G); vm.runInContext(fs.readFileSync(path.join(__dirname, '../apps-script/CRM-backend-flags.gs'), 'utf8'), G);
assert.throws(function () { G.leadTalk('bad'); }, /Access denied/); var t = JSON.parse(JSON.stringify(G.leadTalk('good')));
is(t['11'], [[3000, 'Call', 'c'], [1000, 'Text', 'a']]); is(t['12'].length, 1); is([t['13'].length, t['13'][0][2]], [15, '29'], 'the newest 15'); is(Object.keys(t).length, 3);
rows = null; is(JSON.parse(JSON.stringify(G.leadTalk('good'))), {});
console.log('flags: ok');
