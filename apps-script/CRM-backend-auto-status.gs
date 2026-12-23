/**
 * Lead status that moves by itself (Dec 23, 2026). To be added to the CRM backend Apps Script ("QuickSell Homes CRM").
 *
 * 1. Paste everything in this file into the backend (a new file "AutoStatus.gs" in the same project is fine).
 * 2. CFG.STATUSES: after 'New' add  'Lead Checked', 'Lead Calculated'
 * 3. doPost fns: add  autoStatus: autoStatus
 * 4. updateLead: before  range.setValues([v]);  add  ensureStatuses_(sh);
 * 5. activity_: (status === 'New' || status === 'Researching')  becomes  UNCONTACTED.indexOf(status) >= 0
 * 6. sendOffer: ['New', 'Researching', 'Contacted Agent', 'Follow Up']  becomes  UNCONTACTED.concat(['Contacted Agent', 'Follow Up'])
 * 7. addStatusColors_ colors: add  'Lead Checked': '#E3EEFD', 'Lead Calculated': '#DDF3F1'
 * 8. Deploy > Manage deployments > edit the current web app > Version: New version > Deploy (same /exec link).
 *
 * The page asks for Lead Checked when a lead is opened and Lead Calculated when its calculator is used.
 * Calls, texts and emails still set Contacted Agent, and a sent offer still sets Offer Sent, as before.
 */
var UNCONTACTED = ['New', 'Lead Checked', 'Lead Calculated', 'Researching'];
var AUTO_FROM = { 'Lead Checked': ['', 'New'], 'Lead Calculated': ['', 'New', 'Lead Checked'] };

/** Moves a lead forward to Lead Checked or Lead Calculated. Any later status, or one it does not know, is left alone. */
function autoStatus(k, id, to) {
  checkKey_(k);
  var from = AUTO_FROM.hasOwnProperty(to) && AUTO_FROM[to];
  if (!from) throw new Error('Not an automatic status');
  var lock = LockService.getScriptLock(); lock.waitLock(20000);
  try {
    var ss = getSpreadsheet_(false), sh = ss.getSheetByName('Leads'), r = findRow_(sh, id);
    if (r < 0) throw new Error('Lead not found: ' + id);
    var cell = sh.getRange(r, col_('Status')), now = String(cell.getValue() || '');
    if (from.indexOf(now) < 0) return { status: now, moved: false };
    ensureStatuses_(sh);
    cell.setValue(to);
    logActivity_(ss, normId_(id), sh.getRange(r, col_('Address')).getValue(), 'Status', (now || 'New') + ' to ' + to + ' (automatic)');
    SpreadsheetApp.flush();
    /* Forget only this lead and the lead list, so opening leads does not slow down every other lead. */
    CacheService.getScriptCache().removeAll(['L' + dataVer_() + '_' + normId_(id), 'B' + dataVer_()]);
    return { status: to, moved: true, when: Utilities.formatDate(new Date(), TZ, 'MMM d, yyyy h:mm a'), by: userEmail_() };
  } finally { lock.releaseLock(); }
}

/** Once: lets the Status column accept the two new statuses and gives them a color. */
function ensureStatuses_(sh) {
  var p = PropertiesService.getScriptProperties();
  if (p.getProperty('STATUS_LIST') === '2') return;
  var col = sh.getRange(2, col_('Status'), sh.getMaxRows() - 1, 1);
  col.setDataValidation(SpreadsheetApp.newDataValidation().requireValueInList(CFG.STATUSES, true).setAllowInvalid(false).build());
  var add = [['Lead Checked', '#E3EEFD'], ['Lead Calculated', '#DDF3F1']].map(function (x) {
    return SpreadsheetApp.newConditionalFormatRule().whenTextEqualTo(x[0]).setBackground(x[1]).setRanges([col]).build();
  });
  sh.setConditionalFormatRules(sh.getConditionalFormatRules().concat(add));
  p.setProperty('STATUS_LIST', '2');
}
