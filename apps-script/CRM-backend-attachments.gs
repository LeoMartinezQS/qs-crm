/**
 * Files attached to offers (Dec 19, 2026). To be added to the CRM backend Apps Script ("QuickSell Homes CRM").
 * The backend itself is not in this repo, so this file is the code to paste in plus the 3 small edits below.
 *
 * 1. Paste everything in this file into the backend (a new file "Attachments.gs" in the same project is fine).
 * 2. doPost fns: add  offerFilesOk: offerFilesOk
 * 3. sendOffer(k, leadId, o): where it calls GmailApp.sendEmail(...) (or GmailApp.createDraft / MailApp), add to the
 *    options object:   attachments: offerFiles_(o)
 *    and, if it writes an activity note for the offer, add  + offerFilesNote_(o)  to the end of that note.
 *    Call offerFiles_(o) BEFORE anything is written to the Sheet, so a bad file stops the send with nothing logged.
 * 4. Deploy > Manage deployments > edit the current web app > Version: New version > Deploy (same /exec link).
 *
 * The CRM page asks offerFilesOk before it sends an offer with files. If the backend does not have it yet,
 * the page says so and sends nothing, so files are never silently left off an offer.
 */
var OFFER_FILE_MAX_COUNT = 10, OFFER_FILE_MAX_BYTES = 20 * 1024 * 1024;   // Gmail takes 25 MB per email; leave room for the email itself
var OFFER_FILE_BLOCKED = /\.(ade|adp|apk|appx|bat|cab|chm|cmd|com|cpl|dll|dmg|exe|hta|ins|isp|iso|jar|js|jse|lib|lnk|mde|msc|msi|msix|msp|mst|nsh|pif|ps1|scr|sct|shb|sys|vb|vbe|vbs|vxd|wsc|wsf|wsh)$/i;

/** Read only. Tells the CRM page that this backend can send attached files, and the limits. */
function offerFilesOk(k) {
  checkKey_(k);
  return { ok: true, maxCount: OFFER_FILE_MAX_COUNT, maxBytes: OFFER_FILE_MAX_BYTES };
}

/** o.attachments = [{name, type, data (base64)}] from the CRM page or the Offer Scheduler. Returns Gmail blobs ([] when none). */
function offerFiles_(o) {
  var list = (o && o.attachments) || [];
  if (!Array.isArray(list)) throw new Error('Attached files look wrong');
  if (list.length > OFFER_FILE_MAX_COUNT) throw new Error('Attach at most ' + OFFER_FILE_MAX_COUNT + ' files');
  var total = 0;
  return list.map(function (f) {
    var name = String(f && f.name || '').trim().replace(/[\\/:*?"<>|]/g, '_');
    if (!name) throw new Error('A file has no name');
    if (OFFER_FILE_BLOCKED.test(name)) throw new Error('Gmail does not allow ' + name + ' (program files are blocked)');
    var bytes = Utilities.base64Decode(String(f.data || ''));
    if (!bytes.length) throw new Error(name + ' is empty');
    total += bytes.length;
    if (total > OFFER_FILE_MAX_BYTES) throw new Error('Files are too big together (most is 20 MB)');
    return Utilities.newBlob(bytes, String(f.type || 'application/octet-stream'), name);
  });
}

/** " (files: Proof of funds.pdf, Comps.png)" for the activity note, or "" when none. */
function offerFilesNote_(o) {
  var list = (o && o.attachments) || [];
  return list.length ? ' (files: ' + list.map(function (f) { return String(f.name); }).join(', ') + ')' : '';
}
