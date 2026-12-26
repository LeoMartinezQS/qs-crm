// Run: node tests/skiptrace.test.js   (the skip trace part of the CRM backend with Google faked; no internet needed)
const assert = require('assert'), fs = require('fs'), path = require('path'), G = 'a'.repeat(32), op = n => String(n).padStart(40, '0');
const g = require('./skiptrace-fake.js')([{ 'Lead ID': '1001', Address: '101 Maple St', City: 'Sampleton', State: 'OH', ZIP: '44999', 'Extra Phones': '(330) 262-0001' }, { 'Lead ID': '1002', Address: '202 Oak Ave', City: 'Sampleton', State: 'OH', ZIP: '44999' }]);
const B = g.box, ok = x => JSON.parse(JSON.stringify(x)), send = (ops, k) => ok(B.stApply(k || G, ops)).results, cell = (id, c) => g.tabs.Leads.rows.find(r => r[0] === id)[g.COLS.indexOf(c)];

/* every function asks who is calling, and doPost gets all of them */
const src = fs.readFileSync(path.join(__dirname, '../apps-script/CRM-backend-skiptrace.gs'), 'utf8'), fns = /doPost fns: add {2}(.*)/.exec(src)[1].split(', ').map(x => x.split(':')[0]); assert.deepStrictEqual(fns, ['stWho', 'stGet', 'stApply', 'stLog']);
fns.forEach(f => { assert.ok(new RegExp('function ' + f + '\\(k[^{]*\\{[^}]{0,60}ctAuth_\\(k, [13]\\)').test(src), f); assert.throws(() => B[f]('bad', []), /Access denied|denied/); assert.throws(() => B[f]('', []), /denied/); });
assert.ok(!/MailApp|DriveApp|UrlFetchApp/.test(src), 'no new Google permission');
assert.deepStrictEqual(ok(B.stWho(G)), { name: '', role: 'owner' });
assert.deepStrictEqual(ok(B.stGet(G, ['1001', '9999'])), { 1001: { owner: '', mailing: '', parcel: '', score: '', band: '', source: '', url: '', phones: ['(330) 262-0001'], emails: [] } });

/* owner, mailing and parcel go to their own tab. No column of the lead changes */
const lead0 = JSON.stringify(g.tabs.Leads.rows), o1 = { op: op(1), lead: '1001', field: 'owner', old: '', new: 'EXAMPLE JOHN Q', score: 88, band: 'verified', source: 'Sample County', url: 'https://x.test/1', by: 'Max' };
let r = send([o1, { op: op(2), lead: '1001', field: 'parcel', old: '', new: '=1+1', source: 'Sample County' }]); assert.deepStrictEqual(r.map(x => x.result), ['applied', 'applied']); assert.strictEqual(JSON.stringify(g.tabs.Leads.rows), lead0);
let w = ok(B.stGet(G, ['1001']))['1001']; assert.strictEqual(w.owner, 'EXAMPLE JOHN Q'); assert.strictEqual(w.band, 'verified'); assert.strictEqual(w.parcel, '=1+1', 'kept as text'); assert.strictEqual(g.tabs['Owner Records'].rows.length, 2, 'one line for a lead');
/* the same change again writes nothing */
const n = g.tabs['Skip Trace Changes'].rows.length; r = send([o1]); assert.strictEqual(r[0].result, 'already'); assert.strictEqual(g.tabs['Skip Trace Changes'].rows.length, n);
/* somebody changed it in between: left alone */
g.tabs['Owner Records'].rows[1][2] = 'TYPED BY HAND'; r = send([{ op: op(3), lead: '1001', field: 'owner', old: 'EXAMPLE JOHN Q', new: 'SOMEBODY ELSE' }]); assert.strictEqual(r[0].result, 'conflict'); assert.strictEqual(r[0].before, 'TYPED BY HAND'); assert.strictEqual(ok(B.stGet(G, ['1001']))['1001'].owner, 'TYPED BY HAND');
r = send([{ op: op(4), lead: '1001', field: 'owner', old: 'typed by  hand', new: 'EXAMPLE JOHN Q' }]); assert.strictEqual(r[0].result, 'applied'); assert.strictEqual(r[0].before, 'TYPED BY HAND', 'the old value is kept');
/* phones and emails are added and never replace */
r = send([{ op: op(5), lead: '1001', field: 'phone', old: 'whatever', new: '+13302624411', source: 'Licences' }, { op: op(6), lead: '1001', field: 'phone', new: '330-262-0001' }, { op: op(7), lead: '1002', field: 'email', new: 'Pat@Example.com' }]);
assert.deepStrictEqual(r.map(x => x.result), ['applied', 'already', 'applied']); assert.strictEqual(cell('1001', 'Extra Phones'), '(330) 262-0001, (330) 262-4411'); assert.strictEqual(cell('1002', 'Extra Emails'), 'pat@example.com');
/* bad input: that line fails, the others go on */
r = send([{ op: op(8), lead: '1001', field: 'phone', new: '123' }, { op: op(9), lead: '777', field: 'owner', new: 'A' }, { op: 'x', lead: '1001', field: 'owner', new: 'A' }, { op: op(10), lead: '1001', field: 'Status', new: 'Dead' }, { op: op(11), lead: '1001', field: 'email', new: 'a@b.co, c@d.co' }, { op: op(12), lead: '1001', field: 'owner', new: '  ' }, null, { op: op(13), lead: '1002', field: 'mailing', old: '', new: '1 A ST' }]);
assert.deepStrictEqual(r.map(x => x.result), ['failed', 'failed', 'failed', 'failed', 'failed', 'failed', 'failed', 'applied']); assert.strictEqual(cell('1001', 'Status'), '');
assert.throws(() => B.stApply(G, []), /Nothing/); assert.throws(() => B.stApply(G, Array(201).fill(o1)), /at most 200/);
/* the log: before and after of everything that was written, and the lead's own timeline */
const log = ok(B.stLog(G, '1001')); assert.strictEqual(log[0].field, 'phone'); assert.ok(log.some(x => x.before === 'TYPED BY HAND' && x.after === 'EXAMPLE JOHN Q')); assert.ok(ok(B.stLog(G)).length > log.length); assert.ok(g.acts.some(a => a.type === 'Skip trace' && /Approved phone: \(330\) 262-4411/.test(a.text)));
assert.ok(g.bumps.n >= 4, 'open pages see the change');

/* the page: calls only what exists, and never puts a stranger's words in as HTML */
const page = fs.readFileSync(path.join(__dirname, '../skiptrace.js'), 'utf8'); (page.match(/callQ?\('(\w+)'/g) || []).map(x => x.replace(/.*'(\w+)'/, '$1')).forEach(f => assert.ok(fns.concat('getLead', 'updateLead').includes(f), f));
assert.ok(!/\u2014|\u2013/.test(page), 'no long dashes'); assert.ok(!/\son(click|error|load)=/.test(page), 'no handlers in HTML');
console.log('skip trace: all good');
