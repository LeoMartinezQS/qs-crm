/* The CRM backend for tests: the files in apps-script as they are, with Google's sheets faked in memory. Used by skiptrace.test.js, and as a
   small web server for the test in a browser: node tests/skiptrace-fake.js PORT  (page at /, backend at /exec, what is in the sheets at /tabs). */
const fs = require('fs'), vm = require('vm'), path = require('path'), crypto = require('crypto');
const root = path.join(__dirname, '..'), strip = v => typeof v === 'string' && v[0] === "'" ? v.slice(1) : v;
const COLS = ['Lead ID', 'First Seen', 'Last Seen', 'Tier', 'Reason', 'Address', 'City', 'State', 'ZIP', 'County', 'List Price', 'Beds', 'Baths', 'SqFt', 'Year Built', 'Type', 'Agent Name', 'Agent Phone', 'Agent Email', 'Status', 'Follow Up', 'Listing Status', 'Extra Phones', 'Extra Emails', 'Notes', 'Description', 'Cash Score', 'MAO', 'FSBO'];
const STATUSES = ['New', 'Lead Checked', 'Lead Calculated', 'Contacted Agent', 'Offer Sent', 'Negotiating', 'Under Contract', 'Closed', 'Dead'];

module.exports = function (leads) {
  const tabs = {}, acts = [], bumps = { n: 0 }, quo = [], cache = {}, lock = { held: 0 };
  const sheet = rows => ({ rows, getLastRow: () => rows.length, appendRow: v => rows.push(v.map(strip)), getRange: (r, c, n = 1, m = 1) => ({
    getValue: () => { const v = (rows[r - 1] || [])[c - 1]; return v === undefined ? '' : v; }, getValues: () => Array.from({ length: n }, (_, i) => Array.from({ length: m }, (_, j) => { const v = (rows[r - 1 + i] || [])[c - 1 + j]; return v === undefined ? '' : v; })),
    setValue(v) { rows[r - 1] = rows[r - 1] || []; rows[r - 1][c - 1] = strip(v); return this; }, setValues(vs) { vs.forEach((x, i) => x.forEach((v, j) => { rows[r - 1 + i] = rows[r - 1 + i] || []; rows[r - 1 + i][c - 1 + j] = strip(v); })); return this; } }) });
  const find = (s, id) => { const i = s.rows.findIndex((r, n) => n && String(r[0]) === String(id)); return i < 0 ? -1 : i + 1; }, props = { QUO_API_KEY: 'x' };
  tabs.Leads = sheet([COLS.slice()].concat(leads.map(l => COLS.map(c => l[c] === undefined ? '' : l[c]))));
  const box = { TZ: 'America/New_York', JSON, props, checkKey_: k => { if (k !== 'a'.repeat(32)) throw new Error('Access denied'); }, normId_: id => String(id).replace(/\D/g, '') || String(id), userEmail_: () => 'me@example.com', col_: c => { const i = COLS.indexOf(c); if (i < 0) throw new Error('No column ' + c); return i + 1; }, dataVer_: () => 1, bumpVer_: () => { bumps.n++; }, props_: () => ({ getProperty: k => props[k] || null, setProperty: (k, v) => { props[k] = v; } }),
    getSpreadsheet_: () => ({ getSheetByName: n => tabs[n] || null }), sheetOf_: (ss, n, cols) => tabs[n] = tabs[n] || sheet([cols.slice()]), findRow_: find, logActivity_: (ss, id, ad, type, t) => acts.push({ id: String(id), type, text: t, when: 'Dec 25' }),
    LockService: { getScriptLock: () => ({ waitLock: () => { if (lock.held++) throw new Error('a lock inside a lock would hang'); }, releaseLock: () => { lock.held--; } }) }, SpreadsheetApp: { flush() { } }, CacheService: { getScriptCache: () => ({ get: k => cache[k] || null, put: (k, v) => { cache[k] = v; }, remove: k => { delete cache[k]; } }) }, activity_: (ss, sh, r, id, type, t) => acts.push({ id: String(id), type, details: t, when: 'Dec 25' }), getLead_: id => lead(id),
    /* Quo: one line to send from, and every text it was handed. Nothing leaves this computer. */
    UrlFetchApp: { fetch: (u, o) => { if (o.payload) quo.push(JSON.parse(o.payload)); return { getResponseCode: () => 200, getContentText: () => JSON.stringify(o.payload ? { data: { id: 'AC' + quo.length, status: 'queued' } } : { data: [{ id: 'PN1', name: 'Test line', number: '+13305550100' }] }) }; } },
    Utilities: { base64EncodeWebSafe: b => Buffer.from(b.map(x => x & 255)).toString('base64url'), getUuid: () => crypto.randomUUID(), DigestAlgorithm: { SHA_256: 1, MD5: 2 }, Charset: { UTF_8: 1 }, computeDigest: (a, t) => [...crypto.createHash('sha256').update(t, 'utf8').digest()].map(b => b > 127 ? b - 256 : b) } };
  vm.createContext(box); ['contracts', 'skiptrace', 'texting'].forEach(f => vm.runInContext(fs.readFileSync(path.join(root, 'apps-script/CRM-backend-' + f + '.gs'), 'utf8'), box));
  const lead = id => { const r = tabs.Leads.rows[find(tabs.Leads, id) - 1], o = {}; if (!r) throw new Error('Lead not found'); COLS.forEach((c, i) => o[c] = r[i]); o.activity = acts.filter(a => a.id === String(id)).reverse(); return o; };
  const fns = { stWho: box.stWho, stGet: box.stGet, stApply: box.stApply, stLog: box.stLog, contractsAll: box.contractsAll, textSetup: box.textSetup, sendText: box.sendText, scheduledTexts: () => [],
    getBootstrap: () => ({ cols: COLS, rows: tabs.Leads.rows.slice(1), statuses: STATUSES, today: new Date().toISOString().slice(0, 10), lastSync: Date.now(), lastSyncResult: 'test' }), getLead: (k, id) => lead(id), updateLead: (k, id, ch) => { const r = find(tabs.Leads, id); Object.keys(ch).forEach(c => { tabs.Leads.rows[r - 1][COLS.indexOf(c)] = ch[c]; }); return lead(id); } };
  return { box, tabs, acts, bumps, quo, COLS, call: j => { try { if (!fns[j.fn]) throw new Error('Unknown action'); if (!/^(st|contract)/.test(j.fn)) box.checkKey_(j.k); return { ok: true, data: JSON.parse(JSON.stringify(fns[j.fn](j.k, ...(j.args || [])) ?? null)) }; } catch (e) { return { ok: false, error: String(e.message || e) }; } } };
};

if (require.main === module) {
  const http = require('http'), leads = JSON.parse(fs.readFileSync(process.argv[3], 'utf8')), g = module.exports(leads), TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.json': 'application/json' };
  http.createServer((q, r) => {
    const u = new URL(q.url, 'http://x'); let b = ''; q.on('data', d => b += d); q.on('end', () => {
      if (u.pathname === '/exec') { r.setHeader('Access-Control-Allow-Origin', '*'); r.setHeader('content-type', 'application/json'); return r.end(JSON.stringify(g.call(JSON.parse(b)))); }
      if (u.pathname === '/tabs') { if (b) { const x = JSON.parse(b); g.tabs[x.tab].rows[x.row][x.col] = x.value; } r.setHeader('content-type', 'application/json'); return r.end(JSON.stringify(Object.assign({ quo: g.quo }, Object.fromEntries(Object.keys(g.tabs).map(k => [k, g.tabs[k].rows]))))); }
      const f = path.join(root, path.normalize(u.pathname === '/' ? '/index.html' : decodeURIComponent(u.pathname))); if (!f.startsWith(root) || !fs.existsSync(f)) { r.statusCode = 404; return r.end(); }
      r.setHeader('content-type', TYPES[path.extname(f)] || 'application/octet-stream'); let t = fs.readFileSync(f); if (/index\.html$/.test(f)) t = String(t).replace(/var API = '[^']+'/, "var API = '/exec'"); r.end(t); });
  }).listen(+process.argv[2], '127.0.0.1');
}
