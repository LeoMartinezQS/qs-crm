/**
 * What was said on every lead, for the daily list under Follow-ups (Leo, Dec 28 2026: "flag every lead every day that hasn't responded
 * to my questions ... and a lead that I haven't provided a dispo for"). To be added to the CRM backend ("QuickSell Homes CRM").
 *
 * 1. Paste everything in this file into the backend.
 * 2. doPost fns: add  leadTalk: leadTalk
 * 3. updateLead: after the line  if (k === 'Status') logActivity_(...);  add
 *      if (k === 'Follow Up' && val) logActivity_(ss, id, address, 'Follow up', 'Next date: ' + changes[k]);
 *    so the list knows whether an agent wrote before or after a date was set.
 * 4. addActivity: inside  if (nextFollowUp) , after the date is set, add
 *      logActivity_(ss, id, sh.getRange(r, col_('Address')).getValue(), 'Follow up', 'Next date: ' + nextFollowUp);
 * 5. Deploy > Manage deployments > edit the current web app > Version: New version > Deploy (same /exec link).
 *
 * leadTalk only reads. flags.js decides what is flagged, from the same lines the lead's own timeline shows.
 */
var TALK_MAX = 15;

/** {lead id: [[time in ms, type, words], ...]}, newest first, at most TALK_MAX lines a lead. */
function leadTalk(k) {
  checkKey_(k);
  return talkOf_(talkRows_(getSpreadsheet_(false)));
}
function talkRows_(ss) { var sh = ss.getSheetByName('Activity'), n = sh ? sh.getLastRow() - 1 : 0; return n < 1 ? [] : sh.getRange(2, 1, n, 5).getValues(); }
function talkOf_(rows) {
  var out = {};
  rows.forEach(function (r) {
    var type = String(r[3] || ''), id = normId_(r[1]), at = r[0] instanceof Date ? r[0].getTime() : NaN;
    if (isNaN(at) || !/\d/.test(id) || ['Call', 'Text', 'Email', 'Offer', 'Note', 'Follow up'].indexOf(type) < 0) return;
    (out[id] = out[id] || []).push([at, type, String(r[4] || '').slice(0, 400)]);
  });
  Object.keys(out).forEach(function (id) { out[id] = out[id].sort(function (a, b) { return b[0] - a[0]; }).slice(0, TALK_MAX); });
  return out;
}
