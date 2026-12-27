// Run: node tests/marks.test.js   (what was done with every lead, for the list beside Zillow; Google faked, no internet needed)
var assert = require('assert'), fs = require('fs'), vm = require('vm'), path = require('path');
var tab = function (rows) { return { getLastRow: function () { return rows.length + 1; }, getRange: function (r, c, n, w) { return { getValues: function () { return rows.slice(r - 2, r - 2 + n).map(function (x) { return x.slice(c - 1, c - 1 + w); }); } }; } }; };
var D = function (s) { return new Date(s + 'T12:00:00Z'); }, tabs = {
  Activity: tab([[D('2026-12-20'), '11', 'x', 'Call', 'No answer'], [D('2026-12-26'), '11', 'x', 'Call', 'Talked'], [D('2026-12-22'), '11', 'x', 'Call', 'older, written later'], [D('2026-12-24'), 12, 'x', 'Offer', 'Offer emailed to a@b.co: 12 Oak | Offer. Files: 12 Oak - Preapproval Letter.pdf'],
    [D('2026-12-25'), 12, 'x', 'Email', 'Reply to your offer from a@b.co: Re: 12 Oak'], [D('2026-12-25'), '13', 'x', 'Email', 'Reply to your offer from mailer-daemon@googlemail.com: failed'], [D('2026-12-25'), '14', 'x', 'Status', 'New to Lead Checked (automatic)'],
    [D('2026-12-25'), '15', 'x', 'Note', 'Call summary, Dec 25, 1:00 PM: he said yes'], [D('2026-12-23'), '16', 'x', 'Text', 'Text sent to +1: hello'], ['', '17', 'x', 'Call', 'no date'], ['', '17', 'x', 'Offer', 'no date, Preapproval Letter'], [D('2026-12-23'), '20', 'x', 'Offer', 'Offer set to $50,000'], [D('2026-12-23'), '-', '', 'System', 'Removed 2']]),
  Texts: tab([[D('2026-12-24'), '16', '+1', 'q', 'incoming', 'hi', ''], [D('2026-12-24'), '18', '+1', 'q', 'outgoing', 'hi', '']]),
  'Call Summaries': tab([[D('2026-12-27'), 'c1', 'waiting', '18'], [D('2026-12-27'), 'c2', 'deleted', '19'], [D('2026-12-27'), 'c3', 'waiting', '']]) };
var G = { TZ: 'UTC', checkKey_: function (k) { if (k !== 'good') throw new Error('Access denied'); }, normId_: function (x) { return String(x == null ? '' : x).trim(); }, getSpreadsheet_: function () { return { getSheetByName: function (n) { return tabs[n] || null; } }; }, Utilities: { formatDate: function (d) { return d.toISOString().slice(0, 10); } }, Date: Date };
vm.createContext(G); vm.runInContext(fs.readFileSync(path.join(__dirname, '../apps-script/CRM-backend-marks.gs'), 'utf8'), G);
assert.throws(function () { G.leadMarks('bad'); }, /Access denied/);
assert.deepStrictEqual(JSON.parse(JSON.stringify(G.leadMarks('good'))), { 11: { call: '2026-12-26' }, 12: { offer: '2026-12-24', letter: 1, reply: '2026-12-25' }, 15: { call: '2026-12-25' }, 16: { text: '2026-12-23', reply: '2026-12-24' }, 18: { text: '2026-12-24', call: '2026-12-27' } });
tabs = {}; G.getSpreadsheet_ = function () { return { getSheetByName: function () { return null; } }; }; assert.deepStrictEqual(JSON.parse(JSON.stringify(G.leadMarks('good'))), {}, 'no tabs yet');
console.log('marks: ok');
