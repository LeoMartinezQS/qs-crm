/**
 * QuickSell Reply Reader (free). A small separate Google Apps Script web app.
 *
 * The CRM's reply alerts only keep the first ~220 characters of each agent reply. This script runs under
 * the Google account that sends the offers (the CRM's Gmail), finds the reply in that inbox and returns
 * the whole email plus the rest of the conversation, so the CRM popup can show everything.
 *
 *  - Read only. It never sends, labels, moves or deletes anything.
 *  - It only answers requests that carry the RR_KEY you set.
 *
 * Setup: see apps-script/README.md ("Full reply emails").
 * Script properties: RR_KEY (required, any long random text).
 */

var RR_MAX_BODY = 40000; // characters per message, so one huge email can't break the popup

function doPost(e) {
  var out;
  try {
    var req = JSON.parse(e.postData.contents || '{}');
    var key = PropertiesService.getScriptProperties().getProperty('RR_KEY');
    if (!key || req.k !== key) throw new Error('Access denied');
    var fns = { ping: ping, getReply: getReply };
    if (!fns[req.fn]) throw new Error('Unknown function ' + req.fn);
    out = { ok: true, data: fns[req.fn].apply(null, req.args || []) };
  } catch (err) {
    out = { ok: false, error: String(err && err.message || err) };
  }
  return ContentService.createTextOutput(JSON.stringify(out)).setMimeType(ContentService.MimeType.JSON);
}
function doGet() { return ContentService.createTextOutput('QuickSell Reply Reader is running.'); }

function ping() { return { account: Session.getEffectiveUser().getEmail() }; }

/**
 * Find one reply and its conversation.
 * q = { subject, from, at }  (at = when the CRM saw the reply, in ms)
 */
function getReply(q) {
  q = q || {};
  var from = String(q.from || ''), addr = ((from.match(/<([^>]+)>/) || [])[1] || from).trim().toLowerCase();
  var subj = String(q.subject || '').replace(/^\s*((re|fw|fwd)\s*:\s*)+/i, '').replace(/"/g, '').trim();
  var at = Number(q.at) || 0;
  var parts = [];
  if (addr && /@/.test(addr)) parts.push('from:' + addr);
  if (subj) parts.push('subject:"' + subj + '"');
  if (!parts.length) throw new Error('Nothing to search for');
  var threads = GmailApp.search(parts.join(' ') + ' newer_than:365d', 0, 10);
  if (!threads.length && addr) threads = GmailApp.search('from:' + addr + ' newer_than:365d', 0, 10);
  if (!threads.length) return { found: false };

  // Pick the message from that sender whose time is closest to when the CRM saw it.
  var best = null;
  threads.forEach(function (t) {
    t.getMessages().forEach(function (m, i) {
      if (addr && String(m.getFrom()).toLowerCase().indexOf(addr) < 0) return;
      var d = Math.abs(m.getDate().getTime() - (at || Date.now()));
      if (!best || d < best.d) best = { d: d, t: t, i: i };
    });
  });
  if (!best) return { found: false };

  var msgs = best.t.getMessages().map(function (m) {
    var body = String(m.getPlainBody() || '');
    if (body.length > RR_MAX_BODY) body = body.slice(0, RR_MAX_BODY) + '\n\n[cut: the email is longer than the CRM shows]';
    return {
      from: m.getFrom(), to: m.getTo(), cc: m.getCc(), date: m.getDate().getTime(), subject: m.getSubject(), body: body,
      files: m.getAttachments().map(function (a) { return a.getName(); })
    };
  });
  return { found: true, focus: best.i, link: 'https://mail.google.com/mail/#all/' + best.t.getId(), messages: msgs };
}
