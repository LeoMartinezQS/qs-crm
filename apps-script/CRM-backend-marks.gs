/**
 * What has been done with every lead (Leo, Dec 28 2026: "a list on the right side with the tags showing what I have done to that lead").
 * Part of the CRM backend ("QuickSell Homes CRM"). Read only: nothing in the Sheet changes.
 *
 * 1. Paste everything in this file into the backend (a new file "Marks.gs").
 * 2. doPost fns: add  leadMarks: leadMarks
 * 3. Deploy > Manage deployments > edit the current web app > Version: New version > Deploy (same /exec link).
 *
 * The lead list beside Zillow (zlist.js) works without it, with the tags the lead's status and dates can tell.
 */

/** {lead id: {call, text, reply, offer: 'yyyy-MM-dd' of the last one, letter: 1}}. Only leads with something in the Activity, Texts or Call Summaries tab. */
function leadMarks(k) {
  checkKey_(k);
  var ss = getSpreadsheet_(false), out = {}, day = {};
  var put = function (id, what, when) {
    id = normId_(id); if (!id || !/\d/.test(id) || !(when instanceof Date) || isNaN(when)) return;
    var t = Math.floor(when.getTime() / 6e4), d = day[t] || (day[t] = Utilities.formatDate(when, TZ, 'yyyy-MM-dd')), o = out[id] || (out[id] = {});
    if (!(o[what] >= d)) o[what] = d;
  };
  marksRows_(ss.getSheetByName('Activity'), 5).forEach(function (r) {
    var type = String(r[3] || ''), txt = String(r[4] || ''), what = markOf_(type, txt);
    if (what) put(r[1], what, r[0]);
    if (what === 'offer' && /preapproval letter/i.test(txt) && out[normId_(r[1])]) out[normId_(r[1])].letter = 1;
  });
  marksRows_(ss.getSheetByName('Texts'), 5).forEach(function (r) { put(r[1], r[4] === 'incoming' ? 'reply' : 'text', r[0]); });
  /* Calls the recorder heard, once the lead is known */
  marksRows_(ss.getSheetByName('Call Summaries'), 4).forEach(function (r) { if (r[2] !== 'deleted') put(r[3], 'call', r[0]); });
  return out;
}
function marksRows_(sh, wide) { var n = sh ? sh.getLastRow() - 1 : 0; return n < 1 ? [] : sh.getRange(2, 1, n, wide).getValues(); }
/** Which tag a line of the timeline stands for, or '' */
function markOf_(type, txt) {
  if (type === 'Call' || type === 'Note' && /^Call summary, /.test(txt)) return 'call';
  if (type === 'Text') return /^Text sent /.test(txt) ? 'text' : ''; /* the Texts tab says which ones came in */
  if (type === 'Email') return /^(Reply to your offer from|Email received from) /.test(txt) ? /mailer-daemon|postmaster/i.test(txt.slice(0, 120)) ? '' : 'reply' : '';
  return type === 'Offer' && !/^Offer set to /.test(txt) ? 'offer' : ''; /* an amount typed on the lead is not a sent offer */
}
