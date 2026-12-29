/**
 * The last messages with one number, for the follow-up note on the laptop (Leo, Dec 29 2026: "see the past 5 messages on the sticky note",
 * and play recordings and show photos, files and links there). To be added to the CRM backend ("QuickSell Homes CRM").
 *
 * 1. Needs CRM-backend-texting.gs. Paste everything in this file into the backend.
 * 2. doPost fns: add  quoChat: quoChat
 * 3. Deploy > Manage deployments > edit the current web app > Version: New version > Deploy (same /exec link).
 *
 * quoChat only reads, from Quo itself. Nothing is saved in the sheet. Photos, files and voicemails come as links that Quo made.
 */

/** quoChat(key, phone) -> the newest 6 texts and calls with that number, the oldest first:
    {id, kind: text | call | voicemail, mine, at, text, seconds, answered, files: [{url, type}]} */
function quoChat(k, phone) {
  checkKey_(k);
  var to = usPhone_(phone); if (!to) throw new Error('Not a phone number');
  var n = encodeURIComponent(to), get = function (path) { return quoApi_('get', path).data || []; };
  return CHAT_.list(get('/messages?limit=6&from=' + n).concat(get('/messages?limit=6&to=' + n)), get('/calls?limit=6&include=voicemail&participant=' + n));
}
var CHAT_ = {
  list: function (texts, calls) {
    var ms = function (t) { return t ? Date.parse(t) || 0 : 0; }, web = function (u) { return /^https:\/\//.test(String(u || '')); }, seen = {}, out = [];
    texts.forEach(function (m) {
      if (seen[m.id]) return; seen[m.id] = 1;
      out.push({ id: String(m.id), kind: 'text', mine: m.direction === 'outgoing', at: ms(m.createdAt), text: String(m.text || ''), failed: m.status === 'failed' || m.status === 'undelivered', seconds: 0, answered: false,
        files: (m.media || []).filter(function (f) { return f && web(f.url); }).map(function (f) { return { url: String(f.url), type: String(f.type || '') }; }) });
    });
    calls.forEach(function (c) {
      if (seen[c.id] || !c.completedAt) return; seen[c.id] = 1;
      var v = c.voicemail, mine = c.direction === 'outgoing';
      out.push({ id: String(c.id), kind: v ? 'voicemail' : 'call', mine: mine, at: ms(c.createdAt), text: v ? String(v.transcript || '') : '', failed: false, seconds: Number(v ? v.duration : c.duration) || 0, answered: !!ms(c.answeredAt),
        files: v && web(v.recordingUrl) ? [{ url: String(v.recordingUrl), type: 'audio/mpeg' }] : [] });
    });
    return out.sort(function (a, b) { return a.at - b.at; }).slice(-6);
  }
};
if (typeof module !== 'undefined') module.exports = CHAT_;
