// Run: node tests/phonefinder.test.js   (runs PhoneFinder.gs against a fake Google Sheet, no Google account needed)
var fs = require('fs'), vm = require('vm'), assert = require('assert');
function Sheet() { this.d = []; }
Sheet.prototype = {
  appendRow: function (r) { this.d.push(r.slice()); }, setFrozenRows: function () {},
  getLastRow: function () { return this.d.length; },
  getLastColumn: function () { return this.d.reduce(function (m, r) { return Math.max(m, r.length); }, 0); },
  getDataRange: function () { return this.getRange(1, 1, this.d.length, this.getLastColumn()); },
  deleteRow: function (r) { this.d.splice(r - 1, 1); },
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
var tabs = {}, props = { PF_KEY: 'secret', VERIPHONE_KEY: 'vk' }, vpCalls = 0;
var book = { getSheetByName: function (n) { return tabs[n]; }, insertSheet: function (n) { return (tabs[n] = new Sheet()); }, getId: function () { return 'ID'; }, getUrl: function () { return 'https://sheet'; } };
var ctx = {
  module: { exports: {} }, console: console,
  PropertiesService: { getScriptProperties: function () { return { getProperty: function (k) { return props[k] == null ? null : props[k]; }, setProperty: function (k, v) { props[k] = v; } }; } },
  SpreadsheetApp: { openById: function () { return book; }, create: function () { return book; } },
  LockService: { getScriptLock: function () { return { waitLock: function () {}, releaseLock: function () {} }; } },
  Utilities: { formatDate: function (d) { return d.toISOString().slice(0, 7); } },
  UrlFetchApp: { fetch: function (u) { vpCalls++; var land = /5551234/.test(u);
    return { getContentText: function () { return JSON.stringify({ status: 'success', phone_valid: true, phone_type: land ? 'fixed_line' : 'mobile', carrier: 'T-Mobile' }); }, getResponseCode: function () { return 200; } }; } },
  ContentService: { createTextOutput: function (t) { return { t: t, setMimeType: function () { return this; } }; }, MimeType: { JSON: 'json' } }
};
vm.createContext(ctx);
vm.runInContext(fs.readFileSync(__dirname + '/../apps-script/PhoneFinder.gs', 'utf8'), ctx);
function call(fn, args, key) { return JSON.parse(ctx.doPost({ postData: { contents: JSON.stringify({ k: key || 'secret', fn: fn, args: args }) } }).t); }

assert.strictEqual(call('ping', [], 'bad').ok, false, 'wrong key refused');
assert.ok(call('ping', []).ok);
var r = call('importOwners', [[{ property_id: '111', address: '130 Claremont Ave', city: 'West Babylon', state: 'NY', owner_name: 'Mollah Tareq M', owner_type: 'person', owner_people: 'Tareq M Mollah', mailing_address: '' }]]);
assert.ok(r.ok, JSON.stringify(r));
// CBC save: mobile + landline
r = call('savePhones', ['111', { source: 'CBC', url: 'https://cbc/p', person: { name: 'Tareq Mollah', age: '45', addresses: ['130 Claremont Ave, West Babylon, NY 11704'] },
  phones: [{ number: '(631) 555-9876', type: 'Wireless', lastSeen: 'Nov 2026' }, { number: '631-555-1234', type: 'Landline', lastSeen: '2018' }] }]);
assert.ok(r.ok, JSON.stringify(r));
var g = {}; r.data.phones.forEach(function (p) { g[p.number] = p.grade; });
assert.strictEqual(g['6315559876'], 'B', 'one source mobile recent');
assert.strictEqual(g['6315551234'], 'C', 'landline old');
// TPS save of the same mobile -> A
r = call('savePhones', ['111', { source: 'TPS', url: 'https://tps/p', person: { name: 'Tareq M Mollah', addresses: [] }, phones: [{ number: '6315559876', type: 'Wireless', lastSeen: '2026' }] }]);
g = {}; r.data.phones.forEach(function (p) { g[p.number] = p; });
assert.strictEqual(g['6315559876'].grade, 'A');
assert.strictEqual(g['6315559876'].sources, 'CBC, TPS');
assert.strictEqual(vpCalls, 2, 'Veriphone used once per number');
// importing again keeps a typed owner and does not duplicate
call('saveOwnerManual', ['111', { owner_name: 'Tareq Mollah', mailing_address: '' }]);
call('importOwners', [[{ property_id: '111', address: '130 Claremont Ave', owner_name: 'Mollah Tareq M' }]]);
assert.strictEqual(tabs.Owners.d.length, 2, 'one header + one lead');
assert.strictEqual(call('getOwner', ['111']).data.owner.manual_owner, 'Tareq Mollah');
// verdicts, DNC
r = call('setVerdict', ['111', '6315559876', 'owner', '']);
assert.strictEqual(r.data.phones[0].grade, 'Confirmed');
assert.deepStrictEqual(call('phonesForDnc', []).data.sort(), ['6315551234', '6315559876']);
call('setDnc', [{ '6315559876': 'clear (631 list)' }]);
assert.strictEqual(call('getOwner', ['111']).data.phones[0].dnc, 'clear (631 list)');
r = call('removePhone', ['111', '6315551234']);
assert.strictEqual(r.data.phones.length, 1);
// monthly cap
props.VP_USED = '950';
call('savePhones', ['111', { source: 'FPS', person: { name: 'Tareq Mollah' }, phones: [{ number: '6465550000' }] }]);
assert.strictEqual(vpCalls, 2, 'stops at the free cap');
console.log('phone finder tests passed');
