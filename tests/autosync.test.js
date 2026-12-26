// The page pulls the feed in by itself when one of the bot's lists is newer than the last sync, once for every new list.
// Run: node tests/autosync.test.js
const fs = require('fs'), assert = require('assert'), vm = require('vm');
const html = fs.readFileSync(__dirname + '/../index.html', 'utf8');
const code = html.match(/var FEED_AT=0;[\s\S]*?\n(?=try\{fetch\('sf-leads)/)[0];

const saved = {};  // what this device remembers
function open(lastSync) {  // the CRM page is opened
  const b = { disabled: false, presses: 0, onclick() { b.presses++; b.disabled = true; } };
  const page = vm.createContext({ S: { meta: { lastSync } }, $: () => b, localStorage: { getItem: k => k in saved ? saved[k] : null, setItem: (k, v) => { saved[k] = String(v); } } });
  vm.runInContext(code, page);
  return { b, page, lists: (...at) => at.forEach(t => page.feedAt({ at: t })) };
}

// 7:30 sync, seller finance list at 9:05: pulled in at 9:15, with the rental list that came with it in the same sync
let p = open('2026-12-27T05:30:00Z'); p.lists('2026-12-27T04:50:00Z', '2026-12-27T07:05:00Z', '2026-12-27T07:06:00Z');
assert.strictEqual(p.b.presses, 1);
// the turnkey list at 10:00 gets in too when the page is opened at 10:20 (it had to wait six hours before)
p = open('2026-12-27T07:17:00Z'); p.lists('2026-12-27T07:06:00Z', '2026-12-27T08:00:00Z'); assert.strictEqual(p.b.presses, 1);
// nothing new: no sync
p = open('2026-12-27T08:22:00Z'); p.lists('2026-12-27T07:06:00Z', '2026-12-27T08:00:00Z'); assert.strictEqual(p.b.presses, 0);
// a sync that failed is not tried again for the same list, only for the next one
p = open('2026-12-27T07:17:00Z'); p.lists('2026-12-27T08:00:00Z'); assert.strictEqual(p.b.presses, 0);
p = open('2026-12-27T07:17:00Z'); p.lists('2026-12-27T08:00:00Z', '2026-12-28T04:45:00Z'); assert.strictEqual(p.b.presses, 1);
// a list without a date, a page that never synced, and the time the older version of this page saved
p = open('2026-12-27T07:17:00Z'); p.page.feedAt({}); p.page.feedAt(null); assert.strictEqual(p.b.presses, 0);
p = open(''); p.lists('2026-12-29T08:00:00Z'); assert.strictEqual(p.b.presses, 0);
saved.qs_autosync = String(Date.parse('2026-12-29T07:10:00Z')); p = open('2026-12-29T07:12:00Z'); p.lists('2026-12-29T08:00:00Z'); assert.strictEqual(p.b.presses, 1);
console.log('autosync: ok');
