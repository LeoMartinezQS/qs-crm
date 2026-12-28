// The CRM backend's calculator, add-lead and star functions running in Node with Google faked. Used by calc-sync.test.js and by the Zillow Deal Assistant's own tests.
var fs = require('fs'), vm = require('vm'), path = require('path');
var COLS = ['Lead ID', 'Status', 'Tier', 'Reason', 'List Price', 'Address', 'City', 'State', 'ZIP', 'County', 'Beds', 'Baths', 'SqFt', 'Year Built', 'Type', 'Agent Name', 'Agent Phone', 'Agent Email', 'Extra Phones', 'Extra Emails', 'Follow Up',
  'Listing URL', 'Listing Status', 'First Seen', 'Last Seen', 'Description', 'Lead Type', 'Value Est', 'Rent Est', 'Rent Source', 'Repair Est', 'Est Loan Balance', 'Est Existing Payment', 'HOA', 'Math'];
module.exports = function (leads) {
  var none = function () {}, plain = function (v) { return typeof v === 'string' ? v.replace(/^'/, '') : v; }, tabs = {}, props = { DSCR_RATE: '7.78' }, log = [];
  function tab(cols) {
    var rows = [cols], t = { rows: rows, getLastRow: function () { return rows.length; }, getMaxRows: function () { return 1e6; }, insertRowsAfter: none, appendRow: function (r) { rows.push(r.map(plain)); }, deleteRow: function (n) { rows.splice(n - 1, 1); },
      getRange: function (r, c, n, w) { n = n || 1; w = w || 1; return { getValues: function () { return rows.slice(r - 1, r - 1 + n).map(function (x) { return x.slice(c - 1, c - 1 + w); }); }, getValue: function () { return rows[r - 1][c - 1]; },
        setValues: function (v) { v.forEach(function (x, i) { rows[r - 1 + i] = rows[r - 1 + i] || []; x.forEach(function (y, j) { rows[r - 1 + i][c - 1 + j] = plain(y); }); }); }, setValue: function (v) { rows[r - 1][c - 1] = plain(v); } }; } };
    return t;
  }
  tabs.Leads = tab(COLS); leads.forEach(function (l) { tabs.Leads.appendRow(COLS.map(function (c) { return c in l ? l[c] : ''; })); });
  var ss = { getSheetByName: function (n) { return tabs[n] || null; } };
  var box = { LEAD_COLS: COLS, CFG: { STATUSES: ['New', 'Lead Checked', 'Lead Calculated', 'Contacted Agent', 'Offer Sent', 'Dead'] }, checkKey_: function (k) { if (k !== 'abcdef0123456789abcdef') throw new Error('Access denied'); },
    LockService: { getScriptLock: function () { return { waitLock: none, releaseLock: none }; } }, SpreadsheetApp: { flush: none }, props_: function () { return { getProperty: function (k) { return props[k] || null; } }; },
    getSpreadsheet_: function () { return ss; }, sheetOf_: function (s, n, cols) { return tabs[n] || (tabs[n] = tab(cols)); }, migrateLeads_: none, ensureStatuses_: none, applyLeadFormats_: none, bumpVer_: none,
    col_: function (c) { var i = COLS.indexOf(c); if (i < 0) throw new Error('No column ' + c); return i + 1; }, normId_: function (id) { var s = String(id == null ? '' : id).trim(); return s.replace(/\D/g, '') || s; }, today_: function () { return '2026-12-27'; }, num_: function (v) { return v === '' || isNaN(+v) ? '' : +v; },
    logActivity_: function (s, id, a, t, d) { log.push(t + ': ' + d); }, getLead_: function (id) { var r = tabs.Leads.rows.filter(function (x) { return String(x[0]) === String(id); })[0], o = { activity: [] }; if (!r) throw new Error('Lead not found'); COLS.forEach(function (c, i) { o[c] = r[i]; }); return o; } };
  vm.createContext(box);
  ['add-lead', 'stars', 'calc', 'marks', 'history'].forEach(function (f) { vm.runInContext(fs.readFileSync(path.join(__dirname, '../apps-script/CRM-backend-' + f + '.gs'), 'utf8'), box); });
  var fns = { getLead: function (k, id) { box.checkKey_(k); return box.getLead_(id); }, getBootstrap: function (k) { box.checkKey_(k); return { cols: COLS, rows: tabs.Leads.rows.slice(1), statuses: box.CFG.STATUSES, today: '2026-12-27', lastSync: '2026-12-27T05:00:00Z', dscrRate: +props.DSCR_RATE }; },
    setDscrRate: function (k, r) { box.checkKey_(k); props.DSCR_RATE = String(r); return r; }, autoStatus: function (k, id, to) { var r = tabs.Leads.rows.filter(function (x) { return String(x[0]) === String(id); })[0]; r[1] = to; return { status: to, moved: true, when: 'now', by: '' }; } };
  /* The older parts of the backend, which are not in this folder, as the page sees them. Nothing is sent: what would have gone out is kept in `sent`. */
  var sent = [], put = function (id, o) { var r = tabs.Leads.rows.filter(function (x) { return String(x[0]) === String(id); })[0]; if (!r) throw new Error('Lead not found'); Object.keys(o).forEach(function (c) { r[COLS.indexOf(c)] = o[c]; }); return box.getLead_(id); }, tel = function (p) { return String(p).replace(/\D/g, '').slice(-10); };
  fns.updateLead = function (k, id, o) { box.checkKey_(k); return put(id, o); };
  fns.addActivity = function (k, id, t, d, fu) { box.checkKey_(k); log.push(t + ': ' + d); return put(id, fu ? { 'Follow Up': fu } : {}); };
  fns.sendOffer = function (k, id, o) { box.checkKey_(k); sent.push(Object.assign({ kind: 'offer', id: String(id) }, o)); return put(id, { Status: 'Offer Sent' }); };
  fns.textSetup = function (k) { box.checkKey_(k); return { lines: [{ id: 'PN1', name: 'Leo', number: '+15550001' }], templates: null }; };
  fns.scheduledTexts = function (k) { box.checkKey_(k); return []; };
  fns.sendText = function (k, id, o) { box.checkKey_(k); var l = box.getLead_(id); if (([l['Agent Phone'], l['Extra Phones']].join(',')).split(',').map(tel).indexOf(tel(o.to)) < 0) throw new Error('That number is not saved on this lead'); sent.push(Object.assign({ kind: 'text', id: String(id) }, o)); return { lead: put(id, { Status: 'Contacted Agent' }), logged: true }; };
  ['addLead', 'stars', 'saveStars', 'calcNumbers', 'saveCalcs', 'leadMarks', 'leadHistory', 'saveHistory'].forEach(function (n) { fns[n] = box[n]; });
  return { cols: COLS, sent: sent, tabs: tabs, log: log, props: props, calls: [], run: function (req) {
    this.calls.push(req.fn);
    try { if (!fns[req.fn]) throw new Error('Unknown action'); return { ok: true, data: JSON.parse(JSON.stringify(fns[req.fn].apply(null, [req.k].concat(req.args || [])))) }; } catch (e) { return { ok: false, error: String(e && e.message || e) }; } } };
};
