/**
 * Reference copy of the code added to the CRM backend Apps Script ("QuickSell Homes CRM") on Dec 16, 2026 (deployment versions 16 and 17).
 * The backend itself is not in this repo. Also changed in the backend:
 *  - doPost fns: + getEmail, getSentOffers
 *  - readLead_: each activity also returns `at` (ms)
 *  - sendOffer: thread id lookup retried up to 6 times, subject searched with subjQ_()
 *  - syncGmail_: oid = offers[tid] || offerSubjects_()[subjKey_(subject)]; replies on offer threads also call rememberEmail_()
 */

/* ---------- full emails in the CRM (read only) ---------- */
/** "Re: 2212 Gail Ave | Two Offers" -> "2212 gail ave | two offers" (same key for an offer and its replies). */
function subjQ_(s) { return String(s || '').replace(/[|"(){}\[\]<>]/g, ' ').replace(/\s+/g, ' ').trim(); }
function subjKey_(s) { return String(s || '').replace(/^\s*((re|fw|fwd|aw)\s*:\s*)+/i, '').replace(/\s+/g, ' ').trim().toLowerCase(); }
/** Offer subject -> Lead ID, for replies whose thread id was not saved when the offer went out. */
function offerSubjects_() {
  var sh = sheetOf_(getSpreadsheet_(false), 'Offers', ['Sent', 'Lead ID', 'Thread ID', 'To', 'Subject', 'Offer Amount']), n = sh.getLastRow() - 1, out = {};
  if (n > 0) sh.getRange(2, 2, n, 4).getValues().forEach(function (r) { var s = subjKey_(r[3]); if (s && r[0]) out[s] = String(r[0]); });
  return out;
}
/** Saves a reply's new address on the lead (Extra Emails) so later emails from it are matched too. */
function rememberEmail_(sh, r, addr) {
  addr = String(addr || '').toLowerCase(); if (!/@/.test(addr)) return;
  var c = sh.getRange(r, col_('Extra Emails')), cur = String(c.getValue() || ''), ag = String(sh.getRange(r, col_('Agent Email')).getValue() || '');
  if ((cur + ',' + ag).toLowerCase().split(/[,;\s]+/).indexOf(addr) >= 0) return;
  c.setValue(cur ? cur + ', ' + addr : addr);
}
function mailMsg_(m) {
  var body = String(m.getPlainBody() || '');
  if (body.length > 40000) body = body.slice(0, 40000) + '\n\n[cut: the email is longer than the CRM shows]';
  var mine = String(m.getFrom()).toLowerCase().indexOf(Session.getEffectiveUser().getEmail().toLowerCase()) >= 0, html = mine ? String(m.getBody() || '') : '';
  if (html.length > 150000) html = '';
  return { from: m.getFrom(), to: m.getTo(), cc: m.getCc(), date: m.getDate().getTime(), subject: m.getSubject(), body: body, html: html,
           files: m.getAttachments().map(function (a) { return a.getName(); }) };
}
/**
 * Read only. Finds one email (an offer you sent or a reply you got) and returns it with its whole conversation.
 * q = { addr, dir: 'out' | 'in', at (ms) or when ('MMM d, yyyy h:mm a'), subject, hint }
 */
function getEmail(k, q) {
  checkKey_(k); q = q || {};
  var at = Number(q.at) || 0;
  if (!at && q.when) try { at = Utilities.parseDate(String(q.when), TZ, 'MMM d, yyyy h:mm a').getTime(); } catch (e) {}
  if (!at) at = Date.now();
  var me = Session.getEffectiveUser().getEmail().toLowerCase(), out = q.dir === 'out';
  var addr = (String(q.addr || '').toLowerCase().match(/[\w.+-]+@[\w.-]+/) || [''])[0];
  var day = 86400000, win = ' after:' + Math.floor((at - 3 * day) / 1000) + ' before:' + Math.floor((at + 3 * day) / 1000);
  var tries = [];
  if (addr) tries.push((out ? 'in:sent to:' : 'from:') + addr + win);
  [q.subject, q.hint].forEach(function (s) { s = subjQ_(subjKey_(s)); if (s) tries.push('subject:"' + s + '"' + win, 'subject:"' + s + '" newer_than:365d'); });
  for (var i = 0; i < tries.length; i++) {
    var best = null;
    GmailApp.search(tries[i] + ' -in:chats', 0, 10).forEach(function (t) {
      t.getMessages().forEach(function (m, j) {
        var f = (m.getFrom().match(/[\w.+-]+@[\w.-]+/) || [''])[0].toLowerCase();
        if (out ? f !== me : (f === me || (addr && i === 0 && f !== addr))) return;
        if (out && addr && (m.getTo() + ',' + m.getCc()).toLowerCase().indexOf(addr) < 0) return;
        var d = Math.abs(m.getDate().getTime() - at);
        if (!best || d < best.d) best = { d: d, t: t, j: j };
      });
    });
    if (best) return { found: true, focus: best.j, tid: best.t.getId(), link: 'https://mail.google.com/mail/#all/' + best.t.getId(), messages: best.t.getMessages().map(mailMsg_) };
  }
  return { found: false };
}
/** The offers you sent, newest first (for the bell's Sent tab). */
function getSentOffers(k) {
  checkKey_(k);
  var sh = sheetOf_(getSpreadsheet_(false), 'Offers', ['Sent', 'Lead ID', 'Thread ID', 'To', 'Subject', 'Offer Amount']), n = sh.getLastRow() - 1;
  if (n < 1) return [];
  var s = Math.max(1, n - 49);
  return sh.getRange(s + 1, 1, n - s + 1, 6).getValues().map(function (v) {
    var t = new Date(v[0]);
    return { at: t.getTime(), when: Utilities.formatDate(t, TZ, 'MMM d, h:mm a'), id: normId_(v[1]), tid: String(v[2] || ''), to: String(v[3] || ''), subject: String(v[4] || ''), amount: Number(v[5]) || 0 };
  }).reverse();
}
/**
 * One-time catch-up (safe to run again): finds replies to your offers from the last 14 days that never reached the
 * bell (sent from another address, or the offer's thread id was not saved) and adds them. Also fills missing thread ids.
 */
function catchUpOfferReplies() {
  var ss = getSpreadsheet_(false), sh = ss.getSheetByName('Leads'), osh = ss.getSheetByName('Offers'), n = osh.getLastRow() - 1;
  if (n < 1) return 'No offers';
  var me = Session.getEffectiveUser().getEmail().toLowerCase(), since = Date.now() - 14 * 86400000;
  var nsh = sheetOf_(ss, 'Notifications', NOTE_COLS), nn = nsh.getLastRow() - 1, have = {};
  if (nn > 0) nsh.getRange(2, 2, nn, 4).getValues().forEach(function (r) {
    var key = normId_(r[0]) + '|' + ((String(r[2]).match(/[\w.+-]+@[\w.-]+/) || [''])[0].toLowerCase()) + '|' + subjKey_(r[3]);
    have[key] = (have[key] || 0) + 1;
  });
  var rows = osh.getRange(2, 1, n, 5).getValues(), added = [], filled = 0, seen = {};
  rows.forEach(function (o, i) {
    var sent = new Date(o[0]).getTime(), id = normId_(o[1]), subj = subjKey_(o[4]);
    if (!(sent > since) || !subj || seen[id + '|' + subj]) return; seen[id + '|' + subj] = 1;
    var r = findRow_(sh, id); if (r < 0) return;
    var ths = GmailApp.search('subject:"' + subjQ_(subj) + '" after:' + Math.floor((sent - 60000) / 1000) + ' -in:chats', 0, 10);
    ths.forEach(function (t) {
      if (subjKey_(t.getFirstMessageSubject()) !== subj) return;
      if (!o[2]) { osh.getRange(i + 2, 3).setValue(t.getId()); o[2] = t.getId(); filled++; }
      var cnt = {};
      t.getMessages().forEach(function (m) {
        var f = (m.getFrom().match(/[\w.+-]+@[\w.-]+/) || [''])[0].toLowerCase();
        if (f === me || m.getDate().getTime() < sent) return;
        var key = id + '|' + f + '|' + subjKey_(m.getSubject()); cnt[key] = (cnt[key] || 0) + 1;
        if (cnt[key] <= (have[key] || 0)) return;
        var addr = sh.getRange(r, col_('Address')).getValue();
        activity_(ss, sh, r, id, 'Email', 'Reply to your offer from ' + f + ': ' + m.getSubject());
        var pv = String(m.getPlainBody() || '').split(/\n\s*On .{5,120}wrote:|\n>|\n-- ?\n/)[0].replace(/\s+/g, ' ').trim().slice(0, 220);
        nsh.appendRow([m.getDate(), id, addr, m.getFrom(), m.getSubject(), pv, '']);
        rememberEmail_(sh, r, f);
        added.push(addr + ' from ' + f);
      });
    });
  });
  CacheService.getScriptCache().remove('NOTES');
  var msg = 'Added ' + added.length + ' missed repl' + (added.length === 1 ? 'y' : 'ies') + (added.length ? ': ' + added.join('; ') : '') + '. Filled ' + filled + ' missing thread id(s).';
  Logger.log(msg);
  return msg;
}
