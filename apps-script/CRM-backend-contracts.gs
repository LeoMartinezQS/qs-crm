/**
 * Contracts (Dec 25, 2026). To be added to the CRM backend Apps Script ("QuickSell Homes CRM").
 *
 * 1. Paste everything in this file into the backend, and CRM-backend-contract-pdf.gs into a script file of its own (ContractPdf).
 * 2. doPost fns: add  contractsAll: contractsAll, saveContract: saveContract, saveContracts: saveContracts, startSigning: startSigning, emailSigning: emailSigning, cancelSigning: cancelSigning, contractStage: contractStage, contractDone: contractDone, contractNote: contractNote, contractLog: contractLog, contractText: contractText, deleteContract: deleteContract, saveContractTemplate: saveContractTemplate, saveContractSetup: saveContractSetup, signOpen: signOpen, signRead: signRead, signDecline: signDecline, signDoc: signDoc, signPdf: signPdf, signCheck: signCheck, contractFileAdd: contractFileAdd, contractFileGet: contractFileGet, contractFileRemove: contractFileRemove, contractTeam: contractTeam, contractTeamSave: contractTeamSave, contractTeamRemove: contractTeamRemove
 * 3. Deploy > Manage deployments > edit the current web app > Version: New version > Deploy (same /exec link).
 *
 * signOpen, signRead, signDecline and signDoc are the only ones without the CRM key: the person who signs has a link with a secret of 32 letters that opens
 * that one contract and nothing else. Every other function checks the key, or a team member's own key and what it allows (ctAuth_).
 * A team key only works for the functions in this file. All others use checkKey_, which refuses it, so a team member never sees leads.
 * Uses only Google permissions the CRM already has (mail goes through GmailApp, not MailApp). A new one would stop the whole CRM.
 * Tabs: "Contracts" (one row each), "Contract Texts" (the exact words that went out, with their fingerprint), "Contract Log"
 * (everything that happened), "Contract Templates", "Contract Files" (the list; the files themselves are in their own spreadsheet,
 * "QuickSell Contract Files", because that needs no new Google permission) and "Contract Team" (only fingerprints of the keys). An email goes out when Send is pressed in the CRM. What goes by itself: the signed PDF to
 * everyone who signed, once all have, and notes to the CRM's own mailbox: a link was opened, read, signed, declined or bounced, and the morning list of dates that are close (contractReminders).
 */
var CT_COLS = ['ID', 'Created', 'Updated', 'Lead ID', 'Address', 'Stage', 'Seller', 'Price', 'Fee', 'Deal', 'Signing', 'Signed', 'Assigned', 'Done'];
var CT_STAGES = ['Draft', 'Out for signature', 'Signed', 'Assigned', 'Closed', 'Cancelled'];
var CT_ASSIGN = ['assignee', 'assigneeSigner', 'assigneeEmail', 'assigneePhone', 'fee', 'aDeposit', 'aDepositDays', 'aExtra', 'tplA'];
/* Boxes for the extra papers. They stay open after the contract is signed. */
var CT_FREE = ['docs', 'newClose', 'refund'];
var CT_KEYS = ['address', 'city', 'state', 'zip', 'county', 'parcel', 'legal', 'year', 'includes', 'seller', 'sellerEmail', 'sellerPhone', 'seller2', 'seller2Email', 'buyer', 'buyerType', 'signer', 'signerTitle', 'buyerEmail', 'buyerPhone', 'price', 'pay', 'sfDown', 'sfRate', 'sfPay', 'sfYears', 'emd', 'emdDays', 'emdAfter', 'escrow', 'inspDays', 'closeDate', 'costs', 'occupied', 'extra', 'tplP', 'bal', 'piti', 'lender', 'behind', 'ryLoan', 'agentName', 'agentEmail'].concat(CT_ASSIGN, CT_FREE);
var CT_TZ = 'America/New_York', CT_PAGE = 'https://sign.qscapital.pages.dev/';

var CT_LEVEL = { viewer: 1, maker: 2, manager: 3, owner: 4 }, CT_ME = { name: '', role: 'owner', n: 4 };

/** Who is asking. need: 1 look, 2 make drafts and add files, 3 sign, send and change templates, 4 the team. The CRM key can do everything. */
function ctAuth_(k, need) {
  CT_ME = { name: '', role: 'owner', n: 4 };
  if (!/^t[0-9a-f]{64}$/.test(String(k || ''))) { checkKey_(k); return CT_ME; }
  CT_ME = { name: '', role: '', n: 0 };
  var h = ctHash_(k), m = ctMembers_().filter(function (x) { return x.hash === h && !x.removed; })[0];
  if (!m) throw new Error('This team link no longer works. Ask for a new one');
  CT_ME = { name: m.name, role: m.role, n: CT_LEVEL[m.role] || 0, row: m.row, seen: m.seen };
  if (CT_ME.n < need) throw new Error('Your access does not include this. Ask the owner of the CRM');
  return CT_ME;
}
function ctCell_(v) { v = String(v === null || v === undefined ? '' : v); if (v.length > 49000) throw new Error('That is too long to save'); return /^[=+\-@']/.test(v) || /^[\d\s.,\/:-]+$/.test(v) ? "'" + v : v; }
function ctSheet_(ss) { return sheetOf_(ss, 'Contracts', CT_COLS); }
function ctDay_(v) { return v instanceof Date ? Utilities.formatDate(v, TZ, 'yyyy-MM-dd') : String(v || ''); }
function ctToday_(tz) { return Utilities.formatDate(new Date(), tz || CT_TZ, 'yyyy-MM-dd'); }
function ctJson_(t) { try { return JSON.parse(String(t || '{}')) || {}; } catch (e) { return {}; } }
function ctRows_(sh) {
  var n = sh.getLastRow() - 1;
  return n < 1 ? [] : sh.getRange(2, 1, n, CT_COLS.length).getValues().map(function (v, i) {
    return { row: i + 2, id: String(v[0]), created: Number(v[1]) || 0, updated: Number(v[2]) || 0, leadId: v[3] ? String(normId_(v[3])) : '', stage: String(v[5]), deal: ctJson_(v[9]), sign: ctJson_(v[10]), signed: ctDay_(v[11]), assigned: ctDay_(v[12]), done: ctJson_(v[13]) };
  });
}
function ctFind_(sh, id) { var c = ctRows_(sh).filter(function (x) { return x.id === String(id); })[0]; if (!c) throw new Error('That contract was not found'); return c; }
function ctPut_(sh, c) {
  c.updated = Date.now(); var d = c.deal;
  var v = [c.id, c.created, c.updated, c.leadId ? "'" + c.leadId : '', ctCell_([d.address, d.city, d.state].filter(String).join(', ')), c.stage, ctCell_(d.seller), Number(d.price) || '', Number(d.fee) || '', ctCell_(JSON.stringify(d)), ctCell_(JSON.stringify(c.sign)), c.signed ? "'" + c.signed : '', c.assigned ? "'" + c.assigned : '', ctCell_(JSON.stringify(c.done))];
  if (!c.row) c.row = sh.getLastRow() + 1;
  sh.getRange(c.row, 1, 1, v.length).setValues([v]);
  return c;
}
function ctLog_(ss, c, what, more, by) { sheetOf_(ss, 'Contract Log', ['When', 'Contract', 'Address', 'What', 'Details', 'Who']).appendRow([Date.now(), c.id, ctCell_(c.deal.address), what, ctCell_(more), ctCell_(by || CT_ME.name || userEmail_())]); }
function ctLock_(f) { var lock = LockService.getScriptLock(); lock.waitLock(20000); try { return f(getSpreadsheet_(false)); } finally { SpreadsheetApp.flush(); lock.releaseLock(); } }
/** Runs f(contract, sheet) alone and saves the contract after it. */
function ctChange_(id, f) { return ctLock_(function (ss) { var sh = ctSheet_(ss), c = ctFind_(sh, id); f(c, ss); return ctView_(ctPut_(sh, c)); }); }
function ctView_(c) {
  var o = JSON.parse(JSON.stringify(c)); delete o.row;
  if (CT_ME.n < 3) for (var x in o.sign) o.sign[x].who.forEach(function (w) { delete w.token; }); // a signing link is as good as a signature
  return o;
}
/** Only known boxes, as short text. */
function ctDeal_(o) {
  var d = {}; o = o || {};
  CT_KEYS.forEach(function (k) { var v = o[k]; if (v === null || v === undefined || v === '') return; d[k] = String(v).trim().slice(0, k === 'extra' || k === 'aExtra' || k === 'legal' ? 6000 : 300); });
  if (!d.address) throw new Error('The contract needs the property address');
  return d;
}
function ctNew_(ss, leadId, deal) { return { id: 'QS-' + Utilities.formatDate(new Date(), CT_TZ, 'yyMMdd') + '-' + Utilities.getUuid().replace(/-/g, '').slice(0, 5).toUpperCase(), created: Date.now(), leadId: leadId ? String(normId_(leadId)) : '', stage: 'Draft', deal: ctDeal_(deal), sign: {}, signed: '', assigned: '', done: {} }; }

/** Read only. Every contract, the saved templates (null = the page's own wording) and your company details. */
function contractsAll(k) {
  ctAuth_(k, 1);
  var ss = getSpreadsheet_(false), sh = ss.getSheetByName('Contracts'), me = { name: CT_ME.name, role: CT_ME.role };
  if (CT_ME.row && Date.now() - CT_ME.seen > 3600000) ss.getSheetByName('Contract Team').getRange(CT_ME.row, 7).setValue(Date.now());
  return { contracts: sh ? ctRows_(sh).map(ctView_).reverse() : [], templates: ctTpls_(ss), setup: ctJson_(props_().getProperty('CONTRACT_SETUP')), files: ctFiles_(ss).filter(function (f) { return !f.removed; }).map(function (f) { return { id: f.id, contract: f.contract, name: f.name, type: f.type, size: f.size, at: f.at, by: f.by }; }), me: me };
}
/** id = '' makes a new one. What somebody has been asked to sign, or has signed, cannot be changed any more. */
function saveContract(k, id, leadId, deal) {
  ctAuth_(k, 2);
  if (!id) return ctLock_(function (ss) { var c = ctPut_(ctSheet_(ss), ctNew_(ss, CT_ME.row ? '' : leadId, deal)); ctLog_(ss, c, 'Made'); return ctView_(c); });
  return ctChange_(id, function (c, ss) {
    var d = ctDeal_(deal), diff = CT_KEYS.filter(function (x) { return String(d[x] || '') !== String(c.deal[x] || ''); }), as = diff.filter(function (x) { return CT_ASSIGN.indexOf(x) >= 0; }), free = diff.filter(function (x) { return CT_FREE.indexOf(x) >= 0; });
    if (['Closed', 'Cancelled'].indexOf(c.stage) >= 0) throw new Error('This contract is ' + c.stage.toLowerCase());
    if (free.indexOf('docs') >= 0) Object.keys(c.sign).forEach(function (x) { if (CT_MAIN.indexOf(x) < 0 && String(d.docs || '').split(',').indexOf(x) < 0) throw new Error('That document is already out or signed, so it stays on the contract'); });
    if (diff.length > as.length + free.length && (c.sign.purchase || c.signed)) throw new Error('The purchase contract is already out or signed. Cancel the signing first');
    if (as.length && (c.sign.assignment || c.assigned)) throw new Error('The assignment is already out or signed. Cancel the signing first');
    c.deal = d; if (diff.length) ctLog_(ss, c, 'Changed', diff.join(', '));
  });
}
/** Many drafts at once. list = [{leadId, deal}] */
function saveContracts(k, list) {
  ctAuth_(k, 2);
  if (!Array.isArray(list) || !list.length || list.length > 100) throw new Error('Make between 1 and 100 at a time');
  return ctLock_(function (ss) { var sh = ctSheet_(ss); return list.map(function (x) { return ctNew_(ss, CT_ME.row ? '' : x.leadId, x.deal); }).map(function (c) { ctPut_(sh, c); ctLog_(ss, c, 'Made', 'from a list'); return ctView_(c); }); });
}
function deleteContract(k, id) {
  ctAuth_(k, 2);
  return ctLock_(function (ss) { var sh = ctSheet_(ss), c = ctFind_(sh, id); if (c.stage !== 'Draft' || Object.keys(c.sign).length) throw new Error('Only a draft can be deleted. Cancel this one instead'); ctLog_(ss, c, 'Deleted'); sh.deleteRow(c.row); return true; });
}

/* ------------------------------------------------------------------ signing */
function ctHash_(t) { return Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, t, Utilities.Charset.UTF_8).map(function (b) { return ('0' + (b & 255).toString(16)).slice(-2); }).join(''); }
function ctToken_() { return (Utilities.getUuid() + Utilities.getUuid()).replace(/-/g, ''); }
/** 32 letters for a signing link: far too many to guess, and short enough for a text message. Links from before have 64. */
function ctLink_() { return Utilities.getUuid().replace(/-/g, ''); }
function ctTexts_(ss) { return sheetOf_(ss, 'Contract Texts', ['Contract', 'Batch', 'Document', 'Text', 'SHA-256', 'Saved']); }
function ctBatch_(ss, batch) {
  var sh = ss.getSheetByName('Contract Texts'), n = sh ? sh.getLastRow() - 1 : 0; if (n < 1) return [];
  return sh.getRange(2, 1, n, 5).getValues().filter(function (v) { return String(v[1]) === batch; }).map(function (v) { return { doc: String(v[2]), text: String(v[3]), hash: String(v[4]) }; });
}
var CT_MAIN = ['purchase', 'assignment'];
/* States where the owner is told in writing before the contract. Same list as NOTICE in contract-docs.js. */
var CT_NOTICE = ['OH', 'AL', 'AZ', 'MD', 'ND', 'TN', 'TX', 'WI'];
/** What kind of paper this is: {name, for}. A second extension on the same contract is called extension:2. */
function ctKind_(ss, kind) {
  var x = String(kind || ''), id = x.split(':')[0], std = ctOwn_({ purchase: ['Purchase contract', 'purchase'], assignment: ['Assignment', 'assignment'], extension: ['Extension', 'seller'], cancel: ['Cancellation', 'seller'] }, x === id || id === 'extension' ? id : '');
  if (!/^[A-Za-z0-9]+(:\d{1,2})?$/.test(x)) throw new Error('Unknown contract');
  if (std) return { name: std[0], for: std[1] };
  var t = ctOwn_(ctTpls_(ss), id); if (!t || CT_MAIN.indexOf(t.for) >= 0) throw new Error('Unknown contract');
  return { name: t.name, for: t.for };
}
function ctOwn_(o, k) { return Object.prototype.hasOwnProperty.call(o, k) ? o[k] : null; }
function ctAll_(p) { return p.who.every(function (w) { return p.docs.every(function (x) { return w.signs[x]; }); }); }
/**
 * Keeps the exact words, signs them for the buyer (that is what the button says) and makes a private link for everyone else.
 * kind = 'purchase' | 'assignment' | 'extension' | 'cancel' | the id of your own template. o = {docs: [{doc, text}], signers: [{role, name, email, title, of}], sig: the buyer's typed name}
 */
function startSigning(k, id, kind, o) {
  ctAuth_(k, 3); o = o || {};
  var res = ctChange_(id, function (c, ss) {
    var K = ctKind_(ss, kind), own = CT_MAIN.indexOf(kind) < 0;
    if (c.sign[kind]) throw new Error('This is already out for signature');
    if (['Closed', 'Cancelled'].indexOf(c.stage) >= 0) throw new Error('This contract is ' + c.stage.toLowerCase());
    if (kind === 'purchase' && c.signed || kind === 'assignment' && c.assigned) throw new Error('This is already signed');
    if ((kind === 'assignment' || /^(extension|cancel)/.test(kind)) && !c.signed) throw new Error('The seller has to sign the purchase contract first');
    if (own && String(c.deal.docs || '').split(',').indexOf(kind) < 0) throw new Error('That document is not on this contract');
    if (/^extension/.test(kind) && !/^\d{4}-\d{2}-\d{2}$/.test(c.deal.newClose || '')) throw new Error('Pick the new closing date first');
    var docs = o.docs || [], want = own || kind === 'assignment' ? [kind] : (CT_NOTICE.indexOf(String(c.deal.state).trim().toUpperCase()) >= 0 ? ['notice'] : []).concat(['st', 'hy'].indexOf(c.deal.pay) >= 0 ? ['loan'] : [], ['purchase']);
    if (docs.map(function (x) { return x.doc; }).join() !== want.join()) throw new Error('The documents do not fit this contract. Refresh the page');
    docs.forEach(function (x) { if (!String(x.text || '').trim() || /\{\{|\u27e6|_{5}/.test(x.text)) throw new Error('Something in the contract is still empty'); });
    var sig = String(o.sig || '').trim().slice(0, 100); if (!sig) throw new Error('Type your name to sign'); var look = ctLook_(o.look);
    var who = (o.signers || []).map(function (s) { return { role: String(s.role), name: String(s.name || '').trim().slice(0, 150), title: String(s.title || '').slice(0, 100), of: String(s.of || '').slice(0, 150), email: String(s.email || '').trim().slice(0, 150), signs: {} }; });
    var roles = who.map(function (s) { return s.role; }).join();
    if (roles !== (K.for === 'assignment' || K.for === 'assignee' ? 'assignee,buyer' : c.deal.seller2 ? 'seller,seller2,buyer' : 'seller,buyer') || who.some(function (s) { return !s.name; })) throw new Error('The names of the people who sign are missing');
    var batch = Utilities.getUuid(), sh = ctTexts_(ss), now = Date.now();
    docs.forEach(function (x) { sh.appendRow([c.id, batch, x.doc, ctCell_(x.text), ctHash_(x.text), now]); });
    who.forEach(function (s) { if (s.role !== 'buyer') { s.token = ctLink_(); return; } s.look = look; s.sid = ctSid_(); docs.forEach(function (x) { s.signs[x.doc] = { sig: sig, at: now }; }); });
    c.sign[kind] = { batch: batch, docs: want, at: now, who: who, name: K.name, for: K.for, tz: ctPdfLib_().docs.zone(c.deal.state, c.deal.zip) };
    if (/^extension/.test(kind)) c.sign[kind].close = c.deal.newClose;
    if (kind === 'purchase') c.stage = 'Out for signature';
    ctLog_(ss, c, K.name + ' signed by you, links made', sig);
  });
  try { ctTrigger_(); } catch (e) {}
  return res;
}
/** Texts the private link to the person who signs, from the first Quo number (CRM-backend-texting.gs). A seller on a lead can answer: the reply lands on that lead. */
function ctSms_(c, to, text, link) {
  to = usPhone_(to); if (!to) throw new Error('That is not a US phone number'); text = String(text || '').trim().slice(0, 600); if (!text) throw new Error('The text is empty');
  var line = quoLines_()[0]; if (!line) throw new Error('Quo has no number to text from');
  var m; text += '\n' + link; try { m = quoApi_('post', '/messages', { content: text, from: line.id, to: [to] }).data || {}; } catch (e) { throw e.quoCode && e.quoCode < 500 ? e : new Error('Quo did not confirm it. Check the chat in Quo before you send it again'); }
  try { if (m.id) CacheService.getScriptCache().put('QSEEN_' + m.id + '_message.delivered', '1', 21600); if (c.leadId) ctLock_(function (ss) { textSave_(ss, c.leadId, to, m.id, 'outgoing', text.replace(link, '(signing link)'), 'CRM'); }); } catch (e) {}
  return to;
}
/** Emails one person their own link. o = {to, subject, message, via: 'agent' when the listing agent passes it on, sms: {to, text} to text it as well}. The link is added here, so it is always the right one. */
function emailSigning(k, id, kind, role, o) {
  ctAuth_(k, 3); o = o || {};
  var to = String(o.to || '').trim(); if (!/^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]+$/.test(to)) throw new Error('That email address does not look right');
  var c = ctFind_(ctSheet_(getSpreadsheet_(false)), id), s = ctWho_(c, kind, role), link = CT_PAGE + '#' + s.token, msg = String(o.message || '').slice(0, 5000), agent = o.via === 'agent' && /^seller/.test(role);
  var e = function (t) { return String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); };
  var pdf; try { pdf = ctPdf_(getSpreadsheet_(false), c, kind); } catch (x) { throw new Error('The PDF could not be made, so nothing was sent. ' + x.message); }
  var who = [c.deal.signer, c.deal.buyer].filter(String), nm = c.sign[kind].name || 'Contract', foot = agent ? 'Only ' + s.name + ' may sign with this link.' : 'This link is only for you. Please do not forward it.';
  GmailApp.sendEmail(to, String(o.subject || 'Contract to sign').slice(0, 200), msg + '\n\nReview and sign it here: ' + link + '\n\nThe PDF is attached so you can read it first. ' + foot, { name: String(who[0] || ''), attachments: [pdf],
    htmlBody: ctBox_(e(who.join(', ')) + ' sent you a document to review and sign', '<p style="margin:0 0 4px;text-align:center;font-weight:bold">' + e(nm) + '</p><p style="margin:0 0 20px;text-align:center">' + e([c.deal.address, c.deal.city, c.deal.state].filter(String).join(', ')) + '</p><p style="margin:0 0 24px;text-align:center"><a href="' + link + '" style="display:inline-block;background:#ffd23f;color:#1b2430;padding:14px 30px;border-radius:4px;text-decoration:none;font-weight:bold">Review and sign</a></p>' + e(msg).replace(/\n/g, '<br>') + '<p style="margin:20px 0 0;font-size:13px;line-height:19px;color:#5d6b82">The PDF is attached so you can read it first. ' + e(foot) + '</p>') });
  try { if (!ScriptApp.getProjectTriggers().some(function (t) { return t.getHandlerFunction() === 'contractBounces'; })) ScriptApp.newTrigger('contractBounces').timeBased().everyMinutes(15).create(); } catch (x) {}
  var texted = '', smsError = ''; if (o.sms && !agent) try { texted = ctSms_(c, o.sms.to, o.sms.text, link); } catch (x) { smsError = x.message; }
  var out = ctChange_(id, function (x, ss) { var p = x.sign[kind], w = p && p.who.filter(function (y) { return y.role === role; })[0]; if (w) { w.sent = Date.now(); w.sentTo = to; delete w.bounced; if (agent) w.via = 'agent'; else { delete w.via; w.email = to; } } ctLog_(ss, x, 'Signing link emailed', s.name + ', ' + (agent ? 'through the agent, ' : '') + to); if (texted) { if (w) { w.texted = Date.now(); w.textedTo = texted; } ctLog_(ss, x, 'Signing link texted', s.name + ', ' + texted); } });
  if (smsError) out.smsError = smsError; return out;
}
function ctWho_(c, kind, role) { var p = c.sign[kind], s = p && p.who.filter(function (x) { return x.role === role && x.token; })[0]; if (!s) throw new Error('There is no signing link for that person'); return s; }
/** The links stop working. Only possible while the other side has not signed everything. */
function cancelSigning(k, id, kind) {
  ctAuth_(k, 3);
  return ctChange_(id, function (c, ss) {
    if (!c.sign[kind]) throw new Error('Nothing is out for signature');
    if (ctAll_(c.sign[kind])) throw new Error('Everyone has signed, so this cannot be taken back');
    var nm = c.sign[kind].name || kind; delete c.sign[kind]; if (kind === 'purchase') c.stage = 'Draft'; ctLog_(ss, c, 'Signing cancelled', nm);
  });
}
/** How a signature looks: one of 4 handwriting styles ('0' to '3') or lines drawn by hand. Kept once per person. Same rule as LOOK in contract-docs.js. */
function ctLook_(v) { v = String(v === undefined || v === null ? '' : v); return v.length <= 3000 && /^(?:[0-3]|d\d{2,4}x\d{2,4}:[\d ,;]{5,3000})$/.test(v) ? v : '0'; }
function ctSid_() { return Utilities.getUuid().replace(/-/g, '').slice(0, 16).toUpperCase(); }
/** Finds the one contract a link belongs to. */
function ctOpen_(sh, token) {
  token = String(token || ''); if (!/^([0-9a-f]{32}){1,2}$/.test(token)) throw new Error('This link is not complete. Open it again from the email');
  var all = ctRows_(sh);
  for (var i = 0; i < all.length; i++) for (var kind in all[i].sign) { var s = all[i].sign[kind].who.filter(function (x) { return x.token === token; })[0]; if (s) return { c: all[i], kind: kind, p: all[i].sign[kind], s: s }; }
  throw new Error('This link no longer works. Ask the person who sent it for a new one');
}
function ctPublic_(ss, f) {
  return { id: f.c.id, tz: f.p.tz || CT_TZ, pdf: !!f.p.pdf, cert: ctCert_(ss, f), address: [f.c.deal.address, f.c.deal.city, f.c.deal.state].filter(String).join(', '), kind: f.kind, role: f.s.role, name: f.s.name, from: f.c.deal.buyer || '', sender: f.c.deal.signer || '', declined: f.s.declined || 0, mail: !!(f.s.sentTo || f.s.email), reply: f.c.deal.buyerEmail || '', cancelled: f.c.stage === 'Cancelled' && !ctAll_(f.p), name2: f.p.name || '', for: f.p.for || f.kind,
    docs: ctBatch_(ss, f.p.batch).map(function (x) { return { doc: x.doc, text: x.text, hash: x.hash, signs: f.p.who.map(function (w) { var g = w.signs[x.doc] || {}; return { role: w.role, name: w.name, title: w.title, of: w.of, sig: g.sig || '', at: g.at || 0, look: g.at && w.look || '', sid: g.at && w.sid || '', tz: f.p.tz || CT_TZ, email: g.at ? w.email : '' }; }) }; }) };
}
/** No CRM key: for the page a seller or an end buyer signs on. */
function signOpen(k, token, net) {
  var ss = getSpreadsheet_(false), f = ctOpen_(ctSheet_(ss), token);
  if (!f.s.seen) ctMark_(token, 'seen', 'Opened the signing page', 'link was opened', 'opened the link to sign the ', net);
  return ctPublic_(ss, f);
}
/** No CRM key. The page says that the person scrolled to the end of the last document. */
function signRead(k, token, net) { ctMark_(token, 'read', 'Read to the end', 'contract was read', 'opened the link and scrolled to the end of the ', net); return true; }
/** Notes the first time something happened to a link and tells the CRM's own mailbox. A mail program that checks links can open one too, so the note says so. */
function ctMark_(token, what, log, subject, text, net) {
  var c = null, s = null, nm = '';
  ctLock_(function (ss) { var sh = ctSheet_(ss), g = ctOpen_(sh, token); if (g.s[what] || g.c.stage === 'Cancelled' || g.p.docs.every(function (x) { return g.s.signs[x]; })) return; g.s[what] = Date.now(); ctNet_(g.s, net); if (what === 'read' && !g.s.seen) g.s.seen = g.s.read; ctPut_(sh, g.c); nm = g.p.name || g.kind; ctLog_(ss, g.c, log, nm, g.s.name); c = g.c; s = g.s; });
  if (c) ctTell_(c, what === 'read' ? 'READ' : 'OPENED', s.name + '\'s ' + subject, (s.via === 'agent' ? 'Somebody with ' + s.name + '\'s link (it went to the agent, ' + s.sentTo + ')' : s.name) + ' ' + text + ctLow_(nm) + '.' + (what === 'seen' ? '\n\nNow and then a mail program opens a link by itself to check it. The next note, that it was read to the end, is the surer sign.' : ''));
}
/** The internet address, as the signing page got it from Cloudflare. It comes from the signer's browser, so it is a record and no proof on its own. */
function ctNet_(s, net) { net = net || {}; if (/^[0-9a-f.:]{3,45}$/i.test(String(net.ip || ''))) { s.ip = String(net.ip); s.land = /^[A-Z]{2}$/.test(String(net.land || '')) ? String(net.land) : ''; } }
/** What the certificate page shows. Only once everybody has signed. */
function ctCert_(ss, f) {
  if (!ctAll_(f.p)) return null; var hash = {}, at = 0; ctBatch_(ss, f.p.batch).forEach(function (x) { hash[x.doc] = x.hash; }); f.p.who.forEach(function (w) { f.p.docs.forEach(function (d) { at = Math.max(at, w.signs[d].at); }); });
  return { address: [f.c.deal.address, f.c.deal.city, [f.c.deal.state, f.c.deal.zip].filter(String).join(' ')].filter(String).join(', '), tz: f.p.tz || CT_TZ, at: at, site: CT_PAGE + 'check', docs: f.p.docs.map(function (d) { return { doc: d, hash: hash[d] }; }),
    who: f.p.who.map(function (w) { var l = w.signs[f.p.docs[f.p.docs.length - 1]]; return { role: w.role, name: w.name, of: w.of, title: w.title, email: w.email, via: w.via || '', sentTo: w.sentTo || '', sent: w.sent || 0, textedTo: w.textedTo || '', texted: w.texted || 0, seen: w.seen || 0, read: w.read || 0, device: l.device || '', ip: w.ip || '', land: w.land || '', look: w.look || '', sid: w.sid || '', sig: l.sig, signs: f.p.docs.map(function (d) { return { doc: d, at: w.signs[d].at }; }) }; }) };
}
/** No CRM key. The signed PDF exactly as it was emailed. */
function signPdf(k, token) { var f = ctOpen_(ctSheet_(getSpreadsheet_(false)), token); return f.p.pdf ? ctFileData_(f.p.pdf.fid) : null; }
/** No CRM key. Is this the fingerprint of a PDF that was made when everyone had signed? Whoever asks already has the file. */
function signCheck(k, hash) {
  hash = String(hash || '').toLowerCase(); if (!/^[0-9a-f]{64}$/.test(hash)) throw new Error('That is not a fingerprint'); var hit = null;
  ctRows_(ctSheet_(getSpreadsheet_(false))).some(function (c) { for (var x in c.sign) { var p = c.sign[x]; if (p.pdf && p.pdf.sha === hash) hit = { id: c.id, name: p.name || 'Contract', address: [c.deal.address, c.deal.city, c.deal.state].filter(String).join(', '), at: p.pdf.at, tz: p.tz || CT_TZ }; } return !!hit; });
  return hit;
}
function ctLow_(t) { return t.charAt(0).toLowerCase() + t.slice(1); }
/** A note to the CRM's own mailbox and to nobody else: a colored bar with what happened in big bold letters, then who, which house and which contract. */
function ctNote_(tag, color, subject, text, c, pdf) {
  var e = function (t) { return String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }, p = String(text).split('\n\n'), f = 'font-family:Arial,sans-serif;color:#0b1220;',
    house = c ? [c.deal.address, c.deal.city, c.deal.state].filter(String).join(', ') : '', end = 'Everything is in the CRM under Contracts.';
  GmailApp.sendEmail(Session.getEffectiveUser().getEmail(), tag + ': ' + subject, text + (c ? '\n\nHouse: ' + house + '\nContract: ' + c.id : '') + '\n\n' + end, { name: 'QuickSell CRM', attachments: pdf ? [pdf] : [],
    htmlBody: '<div style="max-width:560px;' + f + '"><div style="background:' + color + ';color:#ffffff;padding:16px 20px;font-size:28px;line-height:34px;font-weight:bold">' + e(tag) + '</div><div style="border:2px solid ' + color + ';padding:18px 20px">'
      + '<p style="margin:0 0 14px;font-size:20px;line-height:28px;font-weight:bold">' + e(p[0]).replace(/\n/g, '<br>') + '</p>' + (c ? '<p style="margin:0 0 14px;font-size:18px;line-height:26px;font-weight:bold">House: ' + e(house) + '<br>Contract: ' + e(c.id) + '</p>' : '')
      + p.slice(1).map(function (t) { return '<p style="margin:0 0 14px;font-size:15px;line-height:22px">' + e(t) + '</p>'; }).join('') + '<p style="margin:0;font-size:15px;line-height:22px">' + end + '</p></div></div>' });
}
function ctTell_(c, tag, subject, text) { try { ctNote_(tag, { OPENED: '#1D4ED8', READ: '#1D4ED8', SIGNED: '#15803D' }[tag] || '#B91C1C', subject + ', ' + c.deal.address, text, c); } catch (e) {} }
/**
 * Every 15 minutes while a link is waiting to be opened: looks in the CRM's own mailbox for "could not be delivered". Takes its own timer away
 * when nothing sent in the last 3 days is still unopened.
 */
function contractBounces() {
  var sh = getSpreadsheet_(false).getSheetByName('Contracts'), wait = [], day = 864e5;
  if (sh) ctRows_(sh).forEach(function (c) { if (['Closed', 'Cancelled'].indexOf(c.stage) >= 0) return; for (var k in c.sign) c.sign[k].who.forEach(function (w) { if (w.token && w.sent && !w.seen && !w.bounced && Date.now() - w.sent < 3 * day) wait.push({ id: c.id, kind: k, role: w.role, to: w.sentTo || w.email, sent: w.sent, token: w.token }); }); });
  if (!wait.length) { ScriptApp.getProjectTriggers().forEach(function (t) { if (t.getHandlerFunction() === 'contractBounces') ScriptApp.deleteTrigger(t); }); return; }
  wait.forEach(function (x) {
    var hit = GmailApp.search('from:(mailer-daemon OR postmaster) "' + x.to + '" after:' + Math.floor(x.sent / 1000), 0, 5).some(function (t) { return t.getMessages().some(function (m) { return m.getDate().getTime() >= x.sent && /mailer-daemon|postmaster/i.test(m.getFrom()) && !/delay|temporary/i.test(m.getSubject()) && String(m.getPlainBody()).toLowerCase().indexOf(String(x.to).toLowerCase()) >= 0; }); });
    if (!hit) return; var c = null, name = '';
    ctLock_(function (ss) { var s2 = ctSheet_(ss), g; try { g = ctOpen_(s2, x.token); } catch (e) { return; } if (g.s.bounced || g.s.sent !== x.sent) return; g.s.bounced = Date.now(); ctPut_(s2, g.c); name = g.s.name; ctLog_(ss, g.c, 'Email bounced', name + ', ' + x.to, 'CRM'); c = g.c; });
    if (c) ctTell_(c, 'BOUNCED', 'the link for ' + name, 'The email with the signing link could not be delivered to ' + x.to + '. Check the address and send it again.');
  });
}
/** No CRM key. The person does not want to sign: their link stops taking a signature and the CRM's own mailbox gets a note. */
function signDecline(k, token, why) {
  var c = null, s = null, nm = ''; why = String(why || '').replace(/\s+/g, ' ').trim().slice(0, 500);
  var out = ctLock_(function (ss) {
    var sh = ctSheet_(ss), g = ctOpen_(sh, token); if (g.c.stage === 'Cancelled') throw new Error('This contract was cancelled');
    if (g.p.docs.every(function (x) { return g.s.signs[x]; })) throw new Error('You have already signed this');
    if (!g.s.declined) { g.s.declined = Date.now(); if (why) g.s.why = why; ctPut_(sh, g.c); nm = g.p.name || g.kind; ctLog_(ss, g.c, 'Declined to sign', nm + (why ? ': ' + why : ''), g.s.name); c = g.c; s = g.s; }
    return ctPublic_(ss, g);
  });
  if (c) ctTell_(c, 'DECLINED', s.name + ' will not sign', s.name + ' declined to sign the ' + ctLow_(nm) + '.' + (why ? '\n\nThe reason they gave: ' + why : '\n\nThey gave no reason.') + '\n\nTo send it again, cancel the signing in the CRM and make a new link.');
  return out;
}
/** The papers of one signing as a PDF file, with every signature so far. The layout and the PDF part are in CRM-backend-contract-pdf.gs. */
function ctPdf_(ss, c, kind) {
  var L = ctPdfLib_(), p = c.sign[kind], o = ctPublic_(ss, { c: c, kind: kind, p: p, s: p.who[0] });
  o.docs.forEach(function (d) { if (!L.docs.docOf(d.doc)) L.docs.add(d.doc, p.name || 'Document', p.for); });
  var b = new Int8Array(L.docs.pdf(L.jspdf, o.docs, c.id, o.cert).output('arraybuffer')), a = []; for (var i = 0; i < b.length; i++) a.push(b[i]);
  return Utilities.newBlob(a, 'application/pdf', ((p.name || 'Contract') + ' - ' + c.deal.address).replace(/[\\\/:*?"<>|]/g, ' ') + '.pdf');
}
/** Everybody who signed gets the signed PDF, each in an email of their own, at the address their link went to. The buyer's copy is on the note to the CRM's mailbox, or goes to the buyer's email when that is a different one. */
function ctCopies_(c, kind, name, pdf) {
  var e = function (t) { return String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }, me = String(Session.getEffectiveUser().getEmail()).toLowerCase(), did = {}, house = [c.deal.address, c.deal.city, c.deal.state].filter(String).join(', '), sent = [];
  c.sign[kind].who.forEach(function (w) {
    var to = String(w.role === 'buyer' ? w.email : w.sentTo || w.email || '').trim(), low = to.toLowerCase(); if (!/^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]+$/.test(to) || did[low] || low === me) return; did[low] = 1;
    var hi = w.via === 'agent' ? 'Hello' : 'Hi ' + w.name.split(' ')[0], t = 'Everyone has signed the ' + name + ' for ' + house + '. The signed PDF is attached. Please keep it.' + (w.via === 'agent' ? ' Please pass it on to ' + w.name + '.' : '');
    try { GmailApp.sendEmail(to, 'Signed by everyone: ' + name + ' for ' + c.deal.address, hi + ',\n\n' + t + '\n\nThanks,\n' + (c.deal.signer || c.deal.buyer || ''), { name: String(c.deal.signer || c.deal.buyer || ''), attachments: [pdf],
      htmlBody: ctBox_('Everyone has signed', '<p style="margin:0 0 14px">' + e(hi) + ',</p><p style="margin:0 0 14px">' + e(t) + '</p><p style="margin:0">Thanks,<br>' + e(c.deal.signer || '') + '<br>' + e(c.deal.buyer || '') + '</p>') }); sent.push(to); } catch (x) {}
  });
  if (sent.length) try { ctLock_(function (ss) { ctLog_(ss, c, 'Signed PDF emailed', name + ', ' + sent.join(', '), 'CRM'); }); } catch (x) {}
}
/** The frame of an email that goes to somebody who signs. */
function ctBox_(title, html) { return '<div style="max-width:600px;font-family:Arial,sans-serif;font-size:15px;line-height:23px;color:#1b2430"><div style="background:#2f55c8;color:#ffffff;padding:26px 24px;font-size:22px;line-height:29px;font-weight:bold;text-align:center">' + title + '</div><div style="border:1px solid #d5dae3;border-top:0;padding:24px">' + html + '</div></div>'; }
/** No CRM key. o = {doc, hash, sig, look, agree, device, net: {ip, land}} */
function signDoc(k, token, o) {
  o = o || {}; var told = null, one = null;
  var out = ctLock_(function (ss) {
    var sh = ctSheet_(ss), f = ctOpen_(sh, token), c = f.c, sig = String(o.sig || '').replace(/\s+/g, ' ').trim().slice(0, 100);
    if (c.stage === 'Cancelled') throw new Error('This contract was cancelled');
    if (c.stage === 'Closed' && !f.s.signs[o.doc]) throw new Error('This deal is already closed');
    if (f.p.docs.indexOf(o.doc) < 0) throw new Error('That document is not part of this contract');
    if (f.s.signs[o.doc]) return ctPublic_(ss, f); // pressed twice
    if (f.s.declined) throw new Error('You declined to sign this. Ask the person who sent it for a new link');
    if (o.agree !== true) throw new Error('Tick the box to sign electronically');
    if (sig.length < 2) throw new Error('Type your full name');
    var N = ctPdfLib_().docs; if (!N.nameOk(sig, f.s.name)) throw new Error('This contract is for ' + f.s.name + ', so the first name has to match. If the name on the contract is wrong, do not sign it and ask for a new one');
    var other = N.sameName(sig, f.s.name) ? '' : '\n\nThey signed as "' + sig + '". The contract says "' + f.s.name + '".';
    if (/^d/.test(String(o.look || ''))) other += '\n\nThe signature was drawn by hand. A program cannot read a drawing, so look at it in the signed PDF. The name typed for it: "' + sig + '".';
    var t = ctBatch_(ss, f.p.batch).filter(function (x) { return x.doc === o.doc; })[0];
    if (!t || t.hash !== o.hash || ctHash_(t.text) !== t.hash) throw new Error('The document changed. Open the link again');
    /* The owner notice has to be signed by everyone before anybody else signs the contract. */
    if (o.doc === 'purchase' && f.p.docs[0] === 'notice') f.p.who.forEach(function (w) { if (!w.signs.notice) throw new Error(w === f.s ? 'Sign the notice first' : w.name + ' has to sign the notice first. Open this link again after that'); });
    if (f.p.docs.slice(0, f.p.docs.indexOf(o.doc)).some(function (x) { return !f.s.signs[x]; })) throw new Error('Sign the document above first');
    ctNet_(f.s, o.net); f.s.look = ctLook_(o.look); f.s.sid = f.s.sid || ctSid_();
    f.s.signs[o.doc] = { sig: sig, at: Date.now(), device: String(o.device || '').slice(0, 200) };
    ctLog_(ss, c, 'Signed', (o.doc === 'notice' ? 'Owner notice' : o.doc === 'loan' ? 'Mortgage notice' : f.p.name || o.doc) + ', signed as "' + sig + '"', f.s.name);
    var all = ctAll_(f.p);
    if (all && f.kind === 'purchase') { c.signed = ctToday_(f.p.tz); c.stage = 'Signed'; }
    if (all && f.kind === 'assignment') { c.assigned = ctToday_(f.p.tz); c.stage = 'Assigned'; }
    if (all && f.p.close) { c.deal.closeDate = f.p.close; delete c.done.close; }
    if (all && f.kind === 'cancel') c.stage = 'Cancelled';
    ctPut_(sh, c);
    if (all) { ctLog_(ss, c, 'Everyone signed', f.p.name || f.kind, 'CRM'); told = { c: c, kind: f.kind, name: f.p.name || 'contract', other: other }; }
    else if (f.p.docs.every(function (x) { return f.s.signs[x]; })) one = [c, f.s.name + ' signed', f.s.name + ' signed the ' + ctLow_(f.p.name || 'contract') + '. Somebody else still has to sign.' + other];
    return ctPublic_(ss, f);
  });
  if (told) { out.pdf = ctAfter_(told.c, told.kind, told.name, told.other); } else if (one) ctTell_(one[0], 'SIGNED', one[1], one[2]);
  return out;
}
/** Everyone signed: the lead moves on and the CRM's own mailbox gets a note. A problem here never undoes a signature. */
function ctAfter_(c, kind, name, other) {
  name = ctLow_(name); var pdf = null; try { pdf = ctPdf_(getSpreadsheet_(false), c, kind); } catch (e) {}
  var kept = false; if (pdf) try { ctKeep_(c.id, kind, pdf); kept = true; } catch (e) {}
  try { ctLead_(kind === 'purchase' ? c : { leadId: c.leadId }, 'Everyone signed the ' + name + ' ' + c.id); } catch (e) {}
  try { ctNote_('SIGNED BY EVERYONE', '#15803D', name + ', ' + c.deal.address, 'Everyone signed the ' + name + '.' + (other || '') + '\n\n' + (pdf ? 'The signed PDF is attached, and a copy goes to everyone who signed.' : 'The signed PDF could not be made for this email. Download it in the CRM and send it to the others.'), c, pdf); } catch (e) {}
  if (pdf) ctCopies_(c, kind, name, pdf);
  return kept;
}
/** Keeps the signed PDF with the contract, and its fingerprint, so anybody can check later that a copy was not changed (signCheck). */
function ctKeep_(id, kind, pdf) {
  var b = pdf.getBytes(), sha = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, b).map(function (x) { return ('0' + (x & 255).toString(16)).slice(-2); }).join('');
  ctLock_(function (ss) { var sh = ctSheet_(ss), c = ctFind_(sh, id), f = ctFileSave_(ss, c, pdf.getName().replace(/\.pdf$/i, ' - signed.pdf'), 'application/pdf', Utilities.base64Encode(b), b.length, 'CRM'); c.sign[kind].pdf = { fid: f.id, sha: sha, at: Date.now() }; ctPut_(sh, c); });
}
/** Writes on the lead's timeline, and moves an open lead to Under Contract. */
function ctLead_(c, text) {
  if (!c.leadId) return;
  ctLock_(function (ss) {
    var sh = ss.getSheetByName('Leads'), r = findRow_(sh, c.leadId); if (r < 0) return;
    var cell = sh.getRange(r, col_('Status')), now = String(cell.getValue() || '');
    if (c.signed && ['Under Contract', 'Closed'].indexOf(now) < 0) { cell.setValue('Under Contract'); sh.getRange(r, col_('Follow Up')).setValue(''); text += '. Status: ' + (now || 'New') + ' to Under Contract'; }
    logActivity_(ss, normId_(c.leadId), sh.getRange(r, col_('Address')).getValue(), 'Status', text);
    CacheService.getScriptCache().removeAll(['L' + dataVer_() + '_' + normId_(c.leadId), 'B' + dataVer_()]);
  });
}

/* ------------------------------------------------------------------ stages, dates, log */
/** Moves a contract by hand: signed on paper or elsewhere, assigned, closed, cancelled. on = the day it was signed. */
function contractStage(k, id, stage, on) {
  ctAuth_(k, 3);
  if (['Signed', 'Assigned', 'Closed', 'Cancelled'].indexOf(stage) < 0) throw new Error('Unknown stage');
  on = String(on || ctToday_()); if (!/^\d{4}-\d{2}-\d{2}$/.test(on) || on > ctToday_()) throw new Error('Pick the day it was signed');
  var note = '', c = ctChange_(id, function (c, ss) {
    var was = c.stage; if (['Closed', 'Cancelled'].indexOf(was) >= 0) throw new Error('This contract is already ' + was.toLowerCase());
    if (stage === 'Signed') { if (c.signed) throw new Error('It is already signed'); if (c.sign.purchase) throw new Error('It is out for signature. Cancel the signing first'); c.signed = on; }
    if (stage === 'Assigned') { if (!c.signed) throw new Error('The seller has to sign the purchase contract first'); if (c.assigned) throw new Error('It is already assigned'); if (c.sign.assignment) throw new Error('It is out for signature. Cancel the signing first'); c.assigned = on; }
    if (stage === 'Closed' && !c.signed) throw new Error('A contract nobody signed cannot be closed');
    c.stage = stage; note = 'Contract ' + c.id + ': ' + stage.toLowerCase() + (stage === 'Signed' || stage === 'Assigned' ? ' on ' + on + ' (outside the CRM)' : '');
    ctLog_(ss, c, stage, 'from ' + was + (stage === 'Signed' || stage === 'Assigned' ? ', outside the CRM, on ' + on : ''));
  });
  if (stage === 'Signed') try { ctTrigger_(); } catch (e) {}
  try { if (stage !== 'Cancelled' || c.signed) ctLead_(stage === 'Signed' ? c : { leadId: c.leadId }, note); } catch (e) {}
  return c;
}
/** Ticks a date off, or back on. what = insp | emd | adep | close */
function contractDone(k, id, what, yes) { ctAuth_(k, 2); if (['insp', 'emd', 'adep', 'close'].indexOf(what) < 0) throw new Error('Unknown date'); return ctChange_(id, function (c, ss) { if (yes) c.done[what] = Date.now(); else delete c.done[what]; ctLog_(ss, c, yes ? 'Date done' : 'Date open again', what); }); }
/** Downloads happen on the page, so the page says so here. */
function contractNote(k, ids, what) { ctAuth_(k, 1); if (!/^[^<>=]{2,80} PDF$/.test(String(what))) throw new Error('Unknown note'); return ctLock_(function (ss) { var all = ctRows_(ctSheet_(ss)); [].concat(ids).slice(0, 100).forEach(function (id) { var c = all.filter(function (x) { return x.id === String(id); })[0]; if (c) ctLog_(ss, c, 'Downloaded', what); }); return true; }); }
/** Read only. The newest 2,000 lines. */
function contractLog(k) {
  ctAuth_(k, 1);
  var sh = getSpreadsheet_(false).getSheetByName('Contract Log'), n = sh ? sh.getLastRow() - 1 : 0, m = Math.min(n, 2000); if (m < 1) return [];
  return sh.getRange(n - m + 2, 1, m, 6).getValues().map(function (v) { return { at: Number(v[0]), id: String(v[1]), address: String(v[2]), what: String(v[3]), more: String(v[4]), who: String(v[5]) }; }).reverse();
}
/** Read only. The exact words that went out, for the signed PDF. */
function contractText(k, id, kind) { ctAuth_(k, 1); var ss = getSpreadsheet_(false), c = ctFind_(ctSheet_(ss), id), p = c.sign[kind]; if (!p) return null; return ctPublic_(ss, { c: c, kind: kind, p: p, s: p.who[0] }).docs; }

/** {id: {name, for, text}}. The page has the standard wording; a row here with the same id replaces it. */
function ctTpls_(ss) {
  var sh = ss.getSheetByName('Contract Templates'), n = sh ? sh.getLastRow() - 1 : 0, out = {};
  if (n > 0) sh.getRange(2, 1, n, 4).getValues().forEach(function (v) { if (v[0] && v[3]) out[String(v[0])] = { name: String(v[1]), for: String(v[2]), text: String(v[3]) }; });
  return out;
}
/**
 * id = '' makes a new template, o = null takes one away (for the four standard ones: back to the page's own wording). Returns the id.
 * o = {name, for: 'purchase' | 'assignment' | 'seller' | 'assignee', text}. The last two are extra papers signed with the seller or the end buyer.
 */
function saveContractTemplate(k, id, o) {
  ctAuth_(k, 3); id = String(id || ''); var std = { purchase: 'purchase', sf: 'purchase', st: 'purchase', hy: 'purchase', ry: 'purchase', assignment: 'assignment', extension: 'seller', cancel: 'seller' };
  return ctLock_(function (ss) {
    var sh = sheetOf_(ss, 'Contract Templates', ['Template', 'Name', 'For', 'Text', 'Saved']), have = ctTpls_(ss), n = sh.getLastRow() - 1, r = -1, name = '', f = '', text = '';
    if (id && !ctOwn_(std, id) && !ctOwn_(have, id)) throw new Error('That template is gone. Refresh the page');
    if (o) {
      name = String(o.name || '').replace(/\s+/g, ' ').trim().slice(0, 60); f = std[id] || (have[id] && have[id].for) || String(o.for); text = String(o.text || '').trim();
      if (!name) throw new Error('Give the template a name'); if (!text) throw new Error('The template is empty'); if (['purchase', 'assignment', 'seller', 'assignee'].indexOf(f) < 0) throw new Error('Pick what the template is for');
      if (Object.keys(have).some(function (x) { return x !== id && have[x].name.toLowerCase() === name.toLowerCase(); })) throw new Error('There is already a template with that name');
    } else if (!std[id]) {
      var c = ss.getSheetByName('Contracts'), used = c ? ctRows_(c).filter(function (x) { return ['Closed', 'Cancelled'].indexOf(x.stage) < 0 && (x.deal.tplP === id || x.deal.tplA === id || String(x.deal.docs || '').split(',').some(function (y) { return y.split(':')[0] === id; })); }) : [];
      if (used.length) throw new Error('It is still used on ' + used[0].deal.address + '. Pick another template there first');
    }
    if (!id) id = 'T' + Utilities.getUuid().replace(/-/g, '').slice(0, 8);
    if (n > 0) sh.getRange(2, 1, n, 1).getValues().forEach(function (v, i) { if (String(v[0]) === id) r = i + 2; });
    if (o) sh.getRange(r > 0 ? r : sh.getLastRow() + 1, 1, 1, 5).setValues([[id, ctCell_(name), f, ctCell_(text), Date.now()]]); else if (r > 0) sh.deleteRow(r);
    ctLog_(ss, { id: '', deal: {} }, o ? 'Template saved' : std[id] ? 'Template back to standard' : 'Template deleted', name || (have[id] ? have[id].name : id)); return id;
  });
}

/* ------------------------------------------------------------------ files kept with a contract */
var CT_FILE_COLS = ['File', 'Contract', 'Name', 'Type', 'Bytes', 'Added', 'By', 'Kept in', 'Removed'], CT_FILE_MAX = 5 * 1024 * 1024;
var CT_TYPES = { pdf: 'application/pdf', jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', heic: 'image/heic', doc: 'application/msword', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', xls: 'application/vnd.ms-excel', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', csv: 'text/csv', txt: 'text/plain' };
function ctFiles_(ss) {
  var sh = ss.getSheetByName('Contract Files'), n = sh ? sh.getLastRow() - 1 : 0;
  return n < 1 ? [] : sh.getRange(2, 1, n, CT_FILE_COLS.length).getValues().map(function (v, i) { return { row: i + 2, id: String(v[0]), contract: String(v[1]), name: String(v[2]), type: String(v[3]), size: Number(v[4]) || 0, at: Number(v[5]) || 0, by: String(v[6]), store: String(v[7]), removed: v[8] }; });
}
/** The spreadsheet that holds the files. A new one is started after about 60 MB, so none of them gets slow. */
function ctStore_(chars) {
  var s = ctJson_(props_().getProperty('CONTRACT_FILE_STORE'));
  if (!s.id || s.used + chars > 80000000) { var ss = SpreadsheetApp.create('QuickSell Contract Files'); s = { id: ss.getId(), used: 0 }; }
  s.used += chars; props_().setProperty('CONTRACT_FILE_STORE', JSON.stringify(s));
  return s.id;
}
/** o = {name, data: base64} */
function contractFileAdd(k, id, o) {
  ctAuth_(k, 2); o = o || {};
  var name = String(o.name || '').replace(/[\\\/:*?"<>|\x00-\x1f]/g, ' ').replace(/^[.\s]+/, '').trim().slice(-120), type = ctOwn_(CT_TYPES, name.split('.').pop().toLowerCase()), b = String(o.data || '');
  if (!type || name.indexOf('.') < 1) throw new Error('Only PDF, pictures, Word, Excel, CSV and text files can be kept here');
  if (!b || b.length % 4 || !/^[A-Za-z0-9+\/]+={0,2}$/.test(b)) throw new Error('The file did not arrive complete. Try again');
  var size = b.length / 4 * 3 - (/==$/.test(b) ? 2 : /=$/.test(b) ? 1 : 0); if (size > CT_FILE_MAX) throw new Error('That file is over 5 MB');
  return ctLock_(function (ss) {
    var c = ctFind_(ctSheet_(ss), id); if (ctFiles_(ss).filter(function (f) { return f.contract === c.id && !f.removed; }).length >= 40) throw new Error('A contract can hold 40 files');
    return ctFileSave_(ss, c, name, type, b, size, CT_ME.name || userEmail_());
  });
}
/** Inside the lock. */
function ctFileSave_(ss, c, name, type, b, size, by) {
    var fid = 'F' + Utilities.getUuid().replace(/-/g, '').slice(0, 12), store = ctStore_(b.length), sh = sheetOf_(SpreadsheetApp.openById(store), 'Parts', ['File', 'Part', 'Data']), rows = [];
    for (var i = 0; i * 45000 < b.length; i++) rows.push([fid, i, "'" + b.substr(i * 45000, 45000)]);
    for (i = 0; i < rows.length; i += 40) { var part = rows.slice(i, i + 40); sh.getRange(sh.getLastRow() + 1, 1, part.length, 3).setValues(part); }
    var row = [fid, c.id, ctCell_(name), type, size, Date.now(), ctCell_(by), store, '']; sheetOf_(ss, 'Contract Files', CT_FILE_COLS).appendRow(row);
    ctLog_(ss, c, 'File added', name); return { id: fid, contract: c.id, name: name, type: type, size: size, at: row[5], by: by };
}
function contractFileGet(k, fid) {
  ctAuth_(k, 1); return ctFileData_(fid);
}
function ctFileData_(fid) {
  var f = ctFiles_(getSpreadsheet_(false)).filter(function (x) { return x.id === String(fid) && !x.removed; })[0]; if (!f) throw new Error('That file was not found');
  var sh = SpreadsheetApp.openById(f.store).getSheetByName('Parts'), n = sh ? sh.getLastRow() - 1 : 0, ids = n > 0 ? sh.getRange(2, 1, n, 2).getValues() : [], from = -1, m = 0;
  ids.forEach(function (v, i) { if (String(v[0]) === f.id) { if (from < 0) from = i; m++; } });
  if (from < 0) throw new Error('That file was not found');
  return { name: f.name, type: f.type, data: sh.getRange(from + 2, 3, m, 1).getValues().map(function (v) { return String(v[0]); }).join('') };
}
/** Takes it off the contract. The file itself stays in the spreadsheet, so a mistake can be put right there. */
function contractFileRemove(k, fid) {
  ctAuth_(k, 3);
  return ctLock_(function (ss) { var f = ctFiles_(ss).filter(function (x) { return x.id === String(fid) && !x.removed; })[0]; if (!f) throw new Error('That file was not found'); var c = ctFind_(ctSheet_(ss), f.contract); for (var x in c.sign) if (c.sign[x].pdf && c.sign[x].pdf.fid === f.id) throw new Error('This is the signed original, so it stays on the contract'); ss.getSheetByName('Contract Files').getRange(f.row, 9).setValue(Date.now()); ctLog_(ss, ctFind_(ctSheet_(ss), f.contract), 'File removed', f.name); return true; });
}

/* ------------------------------------------------------------------ the team */
var CT_TEAM_COLS = ['Member', 'Name', 'Email', 'Access', 'Key fingerprint', 'Added', 'Last opened', 'Removed'];
function ctMembers_() {
  var sh = getSpreadsheet_(false).getSheetByName('Contract Team'), n = sh ? sh.getLastRow() - 1 : 0;
  return n < 1 ? [] : sh.getRange(2, 1, n, CT_TEAM_COLS.length).getValues().map(function (v, i) { return { row: i + 2, id: String(v[0]), name: String(v[1]), email: String(v[2]), role: String(v[3]), hash: String(v[4]), at: Number(v[5]) || 0, seen: Number(v[6]) || 0, removed: v[7] }; });
}
function ctTeamList_() { return ctMembers_().filter(function (m) { return !m.removed; }).map(function (m) { return { id: m.id, name: m.name, email: m.email, role: m.role, at: m.at, seen: m.seen }; }); }
function contractTeam(k) { ctAuth_(k, 4); return ctTeamList_(); }
/** id = '' adds somebody. o = {name, email, role, renew}. The key is in the answer once, when it is made. Only its fingerprint is kept. */
function contractTeamSave(k, id, o) {
  ctAuth_(k, 4); o = o || {};
  var name = String(o.name || '').replace(/\s+/g, ' ').trim().slice(0, 80), email = String(o.email || '').trim().slice(0, 150), role = String(o.role);
  if (!name) throw new Error('Add their name'); if (email && !/^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]+$/.test(email)) throw new Error('That email address does not look right'); if (['viewer', 'maker', 'manager'].indexOf(role) < 0) throw new Error('Pick what they may do');
  return ctLock_(function (ss) {
    var sh = sheetOf_(ss, 'Contract Team', CT_TEAM_COLS), all = ctMembers_(), m = id ? all.filter(function (x) { return x.id === String(id) && !x.removed; })[0] : null, key = '';
    if (id && !m) throw new Error('That person is no longer on the team');
    if (all.some(function (x) { return !x.removed && x !== m && x.name.toLowerCase() === name.toLowerCase(); })) throw new Error('Somebody on the team already has that name');
    if (!m && all.filter(function (x) { return !x.removed; }).length >= 50) throw new Error('The team can have 50 people');
    if (!m || o.renew) key = 't' + ctToken_();
    sh.getRange(m ? m.row : sh.getLastRow() + 1, 1, 1, 8).setValues([[m ? m.id : 'M' + Utilities.getUuid().slice(0, 8), ctCell_(name), ctCell_(email), role, key ? ctHash_(key) : m.hash, m ? m.at : Date.now(), m ? m.seen : '', '']]);
    ctLog_(ss, { id: '', deal: {} }, m ? (o.renew ? 'New team link made' : 'Team member changed') : 'Team member added', name + ', ' + role); SpreadsheetApp.flush();
    return { team: ctTeamList_(), key: key };
  });
}
function contractTeamRemove(k, id) {
  ctAuth_(k, 4);
  return ctLock_(function (ss) { var m = ctMembers_().filter(function (x) { return x.id === String(id) && !x.removed; })[0]; if (!m) throw new Error('That person is no longer on the team'); ss.getSheetByName('Contract Team').getRange(m.row, 8).setValue(Date.now()); ctLog_(ss, { id: '', deal: {} }, 'Team member removed', m.name); SpreadsheetApp.flush(); return ctTeamList_(); });
}

/** Your company details and usual terms, filled in on every new contract. */
function saveContractSetup(k, o) {
  ctAuth_(k, 3); var s = {}; ['buyer', 'buyerType', 'signer', 'signerTitle', 'buyerEmail', 'buyerPhone', 'escrow', 'emd', 'emdDays', 'emdAfter', 'inspDays', 'closeDays', 'fee', 'aDeposit', 'aDepositDays', 'costs'].forEach(function (x) { if (o && o[x] !== undefined && o[x] !== null && o[x] !== '') s[x] = String(o[x]).trim().slice(0, 200); });
  props_().setProperty('CONTRACT_SETUP', JSON.stringify(s)); return s;
}

/* ------------------------------------------------------------------ the morning list of dates (same rules as contract-docs.js) */
function ctUtc_(s) { var p = String(s).split('-'); return new Date(Date.UTC(+p[0], p[1] - 1, +p[2])); }
function ctAdd_(s, n) { var t = ctUtc_(s); t.setUTCDate(t.getUTCDate() + n); return t.toISOString().slice(0, 10); }
function contractHoliday_(s) {
  var t = ctUtc_(s), y = t.getUTCFullYear(), m = t.getUTCMonth() + 1, d = t.getUTCDate(), w = t.getUTCDay(), nth = Math.ceil(d / 7);
  if (w === 1 && (m === 1 && nth === 3 || m === 2 && nth === 3 || m === 9 && nth === 1 || m === 10 && nth === 2 || m === 5 && d > 24)) return true;
  if (w === 4 && m === 11 && nth === 4) return true;
  return [[1, 1], [6, 19], [7, 4], [11, 11], [12, 25]].some(function (h) { return [y, y + 1].some(function (yy) { var x = new Date(Date.UTC(yy, h[0] - 1, h[1])), k = x.getUTCDay(); x.setUTCDate(x.getUTCDate() + (k === 6 ? -1 : k === 0 ? 1 : 0)); return x.toISOString().slice(0, 10) === s; }); });
}
function ctBiz_(s, n) { n = Math.round(n); while (n > 0) { s = ctAdd_(s, 1); var w = ctUtc_(s).getUTCDay(); if (w && w < 6 && !contractHoliday_(s)) n--; } return s; }
function ctDates_(c) {
  var d = c.deal, out = [], insp; if (!c.signed) return out;
  insp = ctBiz_(c.signed, Number(d.inspDays) || 0); out.push(['insp', 'Inspection period ends', insp]);
  if (Number(d.emd)) out.push(['emd', 'Deposit due', ctBiz_(d.emdAfter === 'sign' ? c.signed : insp, Number(d.emdDays) || 0)]);
  if (c.assigned && Number(d.aDeposit)) out.push(['adep', 'End buyer\'s deposit due', ctBiz_(c.assigned, Number(d.aDepositDays) || 0)]);
  if (/^\d{4}-\d{2}-\d{2}$/.test(d.closeDate || '')) out.push(['close', 'Closing', d.closeDate]);
  return out;
}
function ctTrigger_() { if (!ScriptApp.getProjectTriggers().some(function (t) { return t.getHandlerFunction() === 'contractReminders'; })) ScriptApp.newTrigger('contractReminders').timeBased().everyDays(1).atHour(9).inTimezone(CT_TZ).create(); }
/** Every morning at about 9 Eastern: dates 3 days away, tomorrow, today, or missed yesterday. Goes only to the CRM's own mailbox. */
function contractReminders() {
  var sh = getSpreadsheet_(false).getSheetByName('Contracts'), today = ctToday_(), say = {}, lines = [];
  say[ctAdd_(today, 3)] = 'in 3 days'; say[ctAdd_(today, 1)] = 'tomorrow'; say[today] = 'today'; say[ctAdd_(today, -1)] = 'yesterday, and not ticked off';
  if (!sh) return;
  /* Out for 3 or 7 days and somebody has not signed. Nothing goes to them by itself. */
  ctRows_(sh).forEach(function (c) { if (['Closed', 'Cancelled'].indexOf(c.stage) >= 0) return; for (var x in c.sign) { var p = c.sign[x], left = p.who.filter(function (w) { return !p.docs.every(function (y) { return w.signs[y]; }); }), sent = Utilities.formatDate(new Date(p.at), CT_TZ, 'yyyy-MM-dd'); if (left.length && (sent === ctAdd_(today, -3) || sent === ctAdd_(today, -7))) lines.push(c.deal.address + ', ' + c.deal.city + ': ' + left.map(function (w) { return w.name; }).join(' and ') + ' has not signed the ' + (p.name || x).toLowerCase() + ' yet (made ' + sent + ')'); } });
  ctRows_(sh).forEach(function (c) { if (c.stage !== 'Signed' && c.stage !== 'Assigned') return; ctDates_(c).forEach(function (x) { if (!c.done[x[0]] && say[x[2]]) lines.push(c.deal.address + ', ' + c.deal.city + ': ' + x[1] + ' ' + say[x[2]] + ' (' + x[2] + ')'); }); });
  if (lines.length) ctNote_('CONTRACT DATES', '#B45309', lines.length + (lines.length === 1 ? ' thing' : ' things') + ' to look at', lines.join('\n'));
}
