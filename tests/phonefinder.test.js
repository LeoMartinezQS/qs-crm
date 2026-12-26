// Run: node tests/phonefinder.test.js   (runs PhoneFinder.gs, the owner records, against a fake Google Sheet, no Google account needed)
var fs = require('fs'), vm = require('vm'), assert = require('assert');
function Sheet(book, d) { this.d = d || []; this.book = book; }
Sheet.prototype = {
  appendRow: function (r) { this.d.push(r.slice()); }, setFrozenRows: function () {},
  getLastRow: function () { return this.d.length; },
  getLastColumn: function () { return this.d.reduce(function (m, r) { return Math.max(m, r.length); }, 0); },
  getDataRange: function () { return this.getRange(1, 1, this.d.length, this.getLastColumn()); },
  deleteColumn: function (c) { this.d.forEach(function (r) { r.splice(c - 1, 1); }); },
  copyTo: function () { var c = new Sheet(null, this.d.map(function (r) { return r.slice(); })); return { setName: function (n) { tabs[n] = c; } }; },
  getRange: function (r, c, nr, nc) {
    var sh = this;
    if (typeof r === 'string') return { createTextFinder: function (t) { return { matchEntireCell: function () { return { findNext: function () {
      for (var i = 0; i < sh.d.length; i++) if (String(sh.d[i][0]) === t) return { getRow: function () { return i + 1; } }; return null; } }; } }; } };
    nr = nr || 1; nc = nc || 1;
    return {
      getValues: function () { var o = []; for (var i = 0; i < nr; i++) { var row = []; for (var j = 0; j < nc; j++) { var v = (sh.d[r - 1 + i] || [])[c - 1 + j]; row.push(v == null ? '' : v); } o.push(row); } return o; },
      setValues: function (v) { for (var i = 0; i < nr; i++) { sh.d[r - 1 + i] = sh.d[r - 1 + i] || []; for (var j = 0; j < nc; j++) sh.d[r - 1 + i][c - 1 + j] = v[i][j]; } },
      setValue: function (v) { sh.d[r - 1] = sh.d[r - 1] || []; sh.d[r - 1][c - 1] = v; }
    };
  }
};
var tabs = {}, props = { PF_KEY: 'secret' };
var book = { getSheetByName: function (n) { return tabs[n] || null; }, insertSheet: function (n) { return (tabs[n] = new Sheet()); }, deleteSheet: function (s) { Object.keys(tabs).forEach(function (n) { if (tabs[n] === s) delete tabs[n]; }); }, getId: function () { return 'ID'; }, getUrl: function () { return 'https://sheet'; } };
var ctx = {
  console: console, Logger: { log: function () {} },
  PropertiesService: { getScriptProperties: function () { return { getProperty: function (k) { return props[k] == null ? null : props[k]; }, setProperty: function (k, v) { props[k] = v; } }; } },
  SpreadsheetApp: { openById: function () { return book; }, create: function () { return book; } },
  LockService: { getScriptLock: function () { return { waitLock: function () {}, releaseLock: function () {} }; } },
  Utilities: { formatDate: function (d) { return d.toISOString().slice(0, 10); } },
  ContentService: { createTextOutput: function (t) { return { t: t, setMimeType: function () { return this; } }; }, MimeType: { JSON: 'json' } }
};                                                                                    // no UrlFetchApp: this script asks nobody anything
vm.createContext(ctx);
var src = fs.readFileSync(__dirname + '/../apps-script/PhoneFinder.gs', 'utf8');
vm.runInContext(src, ctx);
function call(fn, args, key) { return JSON.parse(ctx.doPost({ postData: { contents: JSON.stringify({ k: key || 'secret', fn: fn, args: args }) } }).t); }

assert.strictEqual(call('ping', [], 'bad').ok, false, 'wrong key refused');
assert.ok(call('ping', []).ok);
var r = call('importOwners', [[{ property_id: '111', address: '130 Sample Ave', city: 'Sampleton', state: 'NY', owner_name: 'Example Pat M', owner_type: 'person', owner_people: 'Pat M Example', mailing_address: '', link_old: 'x' }]]);
assert.ok(r.ok, JSON.stringify(r));
assert.strictEqual(tabs.Owners.d[0].indexOf('link_old'), -1, 'a field the bot may still send is not written');
assert.strictEqual(call('getOwner', ['111']).data.owner.owner_name, 'Example Pat M');
assert.strictEqual(call('getOwner', ['222']).data.owner, null);
// importing again keeps a typed owner and does not duplicate
call('saveOwnerManual', ['111', { owner_name: 'Pat Example', mailing_address: '9 Other Rd, Omaha, NE 68164' }]);
call('importOwners', [[{ property_id: '111', address: '130 Sample Ave', owner_name: 'Example Pat Q' }]]);
assert.strictEqual(tabs.Owners.d.length, 2, 'one header + one lead');
r = call('getOwner', ['111']).data.owner;
assert.deepStrictEqual([r.manual_owner, r.manual_mailing, r.owner_name], ['Pat Example', '9 Other Rd, Omaha, NE 68164', 'Example Pat Q']);
// a lead the bot never sent can have a typed owner too
assert.strictEqual(call('saveOwnerManual', ['333', { owner_name: 'Sam Sample' }]).data.owner.manual_owner, 'Sam Sample');
// nothing here takes, grades or checks phone numbers any more
['savePhones', 'setVerdict', 'removePhone', 'phonesForDnc', 'setDnc', 'tidy'].forEach(function (f) { assert.strictEqual(call(f, []).error, 'Unknown function ' + f); });
assert.ok(!/UrlFetchApp/.test(src), 'asks no other site');

// tidy: the old columns go, what is in the others stays, a copy is kept, and an empty Phones tab goes with them
var o = tabs.Owners, at = o.d[0].indexOf('link_assessor');
o.d.forEach(function (row, i) { row.splice(at, 0, i ? 'https://old/' + i : 'link_gone'); row.push(i ? 'y' : 'link_last'); });
tabs.Phones = new Sheet(null, [['property_id', 'number']]);
var before = JSON.stringify(call('getOwner', ['111']).data), said = ctx.tidy();
assert.strictEqual(said.columns_removed, 2); assert.strictEqual(said.phones_tab, 'was empty, removed'); assert.ok(!tabs.Phones);
assert.ok(!/link_gone|link_last|old\//.test(JSON.stringify(o.d))); assert.strictEqual(JSON.stringify(call('getOwner', ['111']).data), before, 'nothing else changed');
var copy = Object.keys(tabs).filter(function (n) { return /^Owners before /.test(n); }); assert.strictEqual(copy.length, 1); assert.ok(/link_gone/.test(JSON.stringify(tabs[copy[0]].d)), 'the copy has the old columns');
said = ctx.tidy(); assert.deepStrictEqual([said.columns_removed, said.phones_tab], [0, 'not there'], 'a second run does nothing');
tabs.Phones = new Sheet(null, [['property_id', 'number'], ['111', '1']]); assert.strictEqual(ctx.tidy().phones_tab, 'has numbers, kept'); assert.ok(tabs.Phones, 'numbers somebody saved are never deleted');
console.log('owner records tests passed');
