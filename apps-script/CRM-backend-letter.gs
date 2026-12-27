/**
 * Preapproval letters from DoubleClose.com for offers (Leo, Dec 27 2026). Part of the CRM backend ("QuickSell Homes CRM").
 *
 *  - letterAsk fills in DoubleClose's own free request form (https://www.doubleclose.com/proof-of-funds-request/) with the home, the price
 *    and QS CAPITAL LLC, the way Leo does by hand. DoubleClose emails the letter to this mailbox.
 *  - letterFind looks for that email, downloads the PDF and READS it. Only a letter with the right date, address, amount and
 *    company is given back. The PDF is never changed.
 *  - The letter always carries the day it was asked for, in US Central time, whatever date is typed on the form. So a letter for an
 *    offer that goes out later is asked for on that day (OfferScheduler.gs does that).
 *  - testOffer sends the finished offer with its files to this mailbox only, never to an agent, and logs nothing on the lead.
 *
 * doPost fns: letterAsk, letterFind, testOffer.
 * Script properties (optional): LETTER_NAME, LETTER_LLC, and LETTER_PHONE (without it, the first Quo number is used).
 */
var LETTER_FORM = 'https://www.doubleclose.com/proof-of-funds-request/', LETTER_TZ = 'America/Chicago', LETTER_MAX = 40;
var LETTER_STATES = { AL: 'Alabama', AZ: 'Arizona', AR: 'Arkansas', CA: 'California', CO: 'Colorado', CT: 'Connecticut', DE: 'Delaware', DC: 'District of Columbia', FL: 'Florida', GA: 'Georgia', ID: 'Idaho', IL: 'Illinois', IN: 'Indiana', IA: 'Iowa', KS: 'Kansas', KY: 'Kentucky', LA: 'Louisiana', ME: 'Maine', MD: 'Maryland', MA: 'Massachusetts', MI: 'Michigan', MN: 'Minnesota', MS: 'Mississippi', MO: 'Missouri', MT: 'Montana', NE: 'Nebraska', NV: 'Nevada', NH: 'New Hampshire', NJ: 'New Jersey', NM: 'New Mexico', NC: 'North Carolina', ND: 'North Dakota', OH: 'Ohio', OK: 'Oklahoma', OR: 'Oregon', PA: 'Pennsylvania', RI: 'Rhode Island', SC: 'South Carolina', SD: 'South Dakota', TN: 'Tennessee', TX: 'Texas', UT: 'Utah', VT: 'Vermont', VA: 'Virginia', WA: 'Washington', WV: 'West Virginia', WI: 'Wisconsin', WY: 'Wyoming' };

/** o = {address, city, state (TN), zip, amount, date (yyyy-MM-dd)}. Checked and cleaned, or an error that says what is missing. */
function letterClean_(o) {
  o = o || {};
  var t = function (x) { return String(x == null ? '' : x).replace(/\s+/g, ' ').trim().replace(/[ ,]+$/, ''); }, p = props_();
  var c = { address: t(o.address), city: t(o.city), state: t(o.state).toUpperCase(), zip: ('00000' + t(o.zip).replace(/-.*/, '')).slice(-5), amount: Math.round(Number(o.amount)), date: t(o.date),
    llc: p.getProperty('LETTER_LLC') || 'QS CAPITAL LLC', name: p.getProperty('LETTER_NAME') || 'Leo Martinez', phone: p.getProperty('LETTER_PHONE') || '' };
  if (!/\d/.test(c.address) || !c.city || !/^\d{5}$/.test(c.zip) || c.zip === '00000') throw new Error('The letter needs the full address: street, city, state and ZIP');
  if (/^(AK|HI|NY)$/.test(c.state)) throw new Error('DoubleClose does not fund homes in Alaska, Hawaii or New York, so there is no letter for this one');
  if (!LETTER_STATES[c.state]) throw new Error('The letter needs the state of the home');
  if (!(c.amount >= 1000 && c.amount <= 20000000)) throw new Error('The letter needs an amount');
  if (!/^\d{4}-\d\d-\d\d$/.test(c.date)) throw new Error('The letter needs a date');
  return c;
}
function letterToday_() { return Utilities.formatDate(new Date(), LETTER_TZ, 'yyyy-MM-dd'); }
function letterFile_(c) { return (c.address + ', ' + c.city + ', ' + c.state + ' ' + c.zip + ' - Preapproval Letter.pdf').replace(/[\\\/:*?"<>|]/g, '_'); }

/** Asks DoubleClose for the letter, once. Gives back the letter when a right one is already in the mailbox, or {asked: true}. */
function letterAsk(k, o) {
  checkKey_(k);
  var c = letterClean_(o), today = letterToday_();
  if (c.date !== today) throw new Error('A letter gets the date of the day it is asked for, and it is ' + today + ' in the US now');
  var l = LockService.getScriptLock(); l.waitLock(30000);
  try {
    var had = letterLook_(c); if (had.ready) return had;
    var cache = CacheService.getScriptCache(), key = 'LET' + Utilities.base64EncodeWebSafe(Utilities.computeDigest(Utilities.DigestAlgorithm.MD5, letterKey_(c)));
    if (cache.get(key)) return { ready: false, asked: true, again: true };   // asked a moment ago, the email is on its way
    var p = props_(), used = String(p.getProperty('LETTER_USED') || '').split(':'), n = used[0] === today ? +used[1] : 0;
    if (n >= LETTER_MAX) throw new Error('Already ' + LETTER_MAX + ' letters asked for today, so this one was held back');
    cache.put(key, '1', 600);
    try { letterPost_(c); } catch (e) { cache.remove(key); throw e; }
    p.setProperty('LETTER_USED', today + ':' + (n + 1));
    return { ready: false, asked: true };
  } finally { l.releaseLock(); }
}
/** Read only. {ready: true, name, type, data (base64), size, date} or {ready: false}. */
function letterFind(k, o) { checkKey_(k); return letterLook_(letterClean_(o)); }
function letterKey_(c) { return [c.address, c.city, c.state, c.zip, c.amount, c.llc, c.date].join('|').toUpperCase(); }

/** The form is read first, so its own hidden boxes go back exactly as the page gives them. */
function letterPost_(c) {
  var page = UrlFetchApp.fetch(LETTER_FORM, { muteHttpExceptions: true });
  if (page.getResponseCode() !== 200) throw new Error('DoubleClose did not answer (' + page.getResponseCode() + ')');
  var html = page.getContentText(), f = (/<form[^>]*id=['"]gform_11['"][\s\S]*?<\/form>/i.exec(html) || [''])[0];
  if (!f) throw new Error('DoubleClose changed its form, so no letter was asked for');
  if (/g-recaptcha|h-captcha|cf-turnstile/i.test(f)) throw new Error('DoubleClose now asks for a person to fill in its form, so ask for this letter by hand');
  var body = {}, at = function (tag, n) { var m = new RegExp('\\s' + n + '\\s*=\\s*(?:"([^"]*)"|\'([^\']*)\')', 'i').exec(tag); return m ? (m[1] != null ? m[1] : m[2]) : ''; };
  (f.match(/<input[^>]*>/gi) || []).forEach(function (tag) { var n = at(tag, 'name'); if (n && !/^(submit|button)$/i.test(at(tag, 'type'))) body[n] = at(tag, 'value').replace(/&quot;/g, '"').replace(/&#0?39;/g, "'").replace(/&amp;/g, '&'); });
  ['input_1', 'input_2.3', 'input_2.6', 'input_3', 'input_4', 'input_5.1', 'input_5.3', 'input_5.5', 'input_7', 'input_8'].forEach(function (n) { if (!(n in body)) throw new Error('DoubleClose changed its form, so no letter was asked for'); });
  var nm = c.name.split(' ');
  body['input_1'] = c.date;   // the page turns this box into a date picker, which sends yyyy-MM-dd
  body['input_2.3'] = nm[0]; body['input_2.6'] = nm.slice(1).join(' ');
  var tel = c.phone || String((quoLines_()[0] || {}).number || '').replace(/^\+1(\d{3})(\d{3})(\d{4})$/, '1 ($1) $2-$3');   // his Quo line, written the way the form's own box writes it (without the 1 it is refused)
  if (!tel) throw new Error('The letter needs your phone number: script property LETTER_PHONE');
  body['input_3'] = tel; body['input_4'] = Session.getEffectiveUser().getEmail();
  body['input_5.1'] = c.address + ','; body['input_5.3'] = c.city + ',';   // the commas are printed, Leo wants the address written like on Zillow
  body['input_5.4'] = LETTER_STATES[c.state]; body['input_5.5'] = c.zip;
  body['input_8'] = String(c.amount); body['input_7'] = c.llc;
  var res = UrlFetchApp.fetch(LETTER_FORM, { method: 'post', payload: body, muteHttpExceptions: true, followRedirects: true }), out = res.getContentText();
  if (res.getResponseCode() >= 400) throw new Error('DoubleClose did not take the request (' + res.getResponseCode() + ')');
  if (!/Thanks for filling out the form/i.test(out)) {
    var why = (/<\w+[^>]*class=['"][^'"]*\bvalidation_message\b[^>]*>([^<]{3,200})</i.exec(out.replace(/<(style|script)[\s\S]*?<\/\1>/gi, ' ')) || [])[1];
    throw new Error('DoubleClose did not take the request' + (why ? ': ' + why.replace(/\s+/g, ' ').trim() : ''));
  }
}

/** Goes through DoubleClose's emails of the last 2 days, newest first, until a letter says exactly what this one has to say. */
function letterLook_(c) {
  var seen = {}, tries = 0, hit = null, near = '';
  GmailApp.search('from:doubleclose.com newer_than:2d', 0, 20).forEach(function (t) {
    if (hit) return;
    t.getMessages().slice().reverse().forEach(function (m) {
      if (hit || tries >= 25 || !/@doubleclose\.com>?\s*$/i.test(m.getFrom()) || Utilities.formatDate(m.getDate(), LETTER_TZ, 'yyyy-MM-dd') < c.date) return;
      letterLinks_(m.getBody()).forEach(function (u) {
        if (hit || seen[u]) return; seen[u] = 1; tries++;
        var r = UrlFetchApp.fetch(u, { muteHttpExceptions: true }); if (r.getResponseCode() !== 200) return;
        var b = r.getContent(), text = letterText_(b), bad = letterWrong_(c, text);
        if (!bad) hit = { ready: true, name: letterFile_(c), type: 'application/pdf', data: Utilities.base64Encode(b), size: b.length, date: c.date };
        else if (text.toUpperCase().indexOf(c.address.toUpperCase()) >= 0) near = near || bad;
      });
    });
  });
  return hit || { ready: false, near: near };
}
/** The letter's own address inside the email's click-counting link, always over https. */
function letterLinks_(html) {
  var out = [], add = function (u) { var m = /^https?:\/\/la\.doubleclose\.com\/sent\/([\w.%-]+\.pdf)$/i.exec(u); if (m) out.push('https://la.doubleclose.com/sent/' + m[1]); };
  (String(html || '').match(/href\s*=\s*["'][^"']+["']/gi) || []).forEach(function (h) {
    var u = h.replace(/^[^"']*["']|["']$/g, '').replace(/&amp;/g, '&'), j = /[?&]message=[\w-]+\.([\w-]+)\./.exec(u);
    add(u);
    if (j) try { var s = j[1]; while (s.length % 4) s += '='; add(decodeURIComponent(JSON.parse(Utilities.newBlob(Utilities.base64DecodeWebSafe(s)).getDataAsString()).url)); } catch (e) {}
  });
  return out;
}
/** '' when the letter is right, or what is wrong with it. */
function letterWrong_(c, text) {
  var flat = function (s) { return String(s).toUpperCase().replace(/\s+/g, ' ').trim(); }, t = flat(text), d = c.date.split('-').map(Number), th = d[2] % 100 > 10 && d[2] % 100 < 14 ? 'th' : ['th', 'st', 'nd', 'rd'][d[2] % 10] || 'th';
  var day = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'][d[1] - 1] + ' ' + d[2] + th + ', ' + d[0];
  if (t.indexOf(flat(day) + ' TO WHOM') < 0) return 'it is not dated ' + day;
  if (t.indexOf(flat('that ' + c.llc + ' has been approved')) < 0) return 'it is not for ' + c.llc;
  if (!new RegExp('AMOUNT OF \\$' + c.amount + '(\\.00)? FOR').test(t.replace(/(\d),(?=\d{3})/g, '$1'))) return 'the amount is not $' + c.amount;
  if (t.indexOf(flat('purchase of ' + c.address + ', ' + c.city + ', ' + LETTER_STATES[c.state] + ' ' + c.zip)) < 0) return 'the address is written differently';
  return '';
}
/** The words of the letter: its text is one packed (deflate) piece of the PDF. */
function letterText_(bytes) {
  var s = '', i, out = '', re = /\/FlateDecode[^>]*\/Length (\d+)[^>]*>>\s*stream\r?\n/g, m;
  for (i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i] & 255);
  if (s.slice(0, 5) !== '%PDF-') return '';
  while ((m = re.exec(s))) {
    var raw = ''; try { raw = letterUnpack_(s.substr(m.index + m[0].length + 2, +m[1] - 2)); } catch (e) { continue; }
    (raw.match(/\((?:\\[\s\S]|[^\\()])*\)\s*Tj/g) || []).forEach(function (x) { out += ' ' + x.replace(/\)\s*Tj$/, '').slice(1).replace(/\\([()\\])/g, '$1'); });
  }
  return out;
}
/** Plain deflate unpacking (RFC 1951), because Apps Script can only open zip and gzip files. */
function letterUnpack_(s) {
  var p = 0, bit = 0, hold = 0, out = [], LB = [3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258], LX = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0],
    DB = [1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577], DX = [0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13];
  function bits(n) { var v = 0, i; for (i = 0; i < n; i++) { if (!bit) { if (p >= s.length) throw new Error('short'); hold = s.charCodeAt(p++); bit = 8; } v |= (hold & 1) << i; hold >>= 1; bit--; } return v; }
  function tree(len) { var n = [], next = [], code = 0, t = {}, i; for (i = 0; i < 16; i++) n[i] = 0; len.forEach(function (l) { if (l) n[l]++; }); for (i = 1; i < 16; i++) { code = (code + (i > 1 ? n[i - 1] : 0)) << 1; next[i] = code; } len.forEach(function (l, v) { if (l) t[l + ':' + next[l]++] = v; }); return t; }
  function sym(t) { var c = 0, l; for (l = 1; l < 16; l++) { c = c << 1 | bits(1); if (t[l + ':' + c] !== undefined) return t[l + ':' + c]; } throw new Error('code'); }
  var last, i, j;
  do {
    last = bits(1); var kind = bits(2), lt, dt, len = [];
    if (kind === 0) { bit = 0; var n = s.charCodeAt(p) | s.charCodeAt(p + 1) << 8; p += 4; for (i = 0; i < n; i++) out.push(s.charCodeAt(p++)); continue; }
    if (kind === 1) { for (i = 0; i < 288; i++) len.push(i < 144 ? 8 : i < 256 ? 9 : i < 280 ? 7 : 8); lt = tree(len); len = []; for (i = 0; i < 30; i++) len.push(5); dt = tree(len); }
    else if (kind === 2) {
      var hl = bits(5) + 257, hd = bits(5) + 1, hc = bits(4) + 4, cl = []; for (i = 0; i < 19; i++) cl[i] = 0;
      for (i = 0; i < hc; i++) cl[[16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15][i]] = bits(3);
      var ct = tree(cl); while (len.length < hl + hd) { var y = sym(ct), r = y === 16 ? 3 + bits(2) : y === 17 ? 3 + bits(3) : y === 18 ? 11 + bits(7) : 1, v = y === 16 ? len[len.length - 1] : y > 16 ? 0 : y; for (j = 0; j < r; j++) len.push(v); }
      lt = tree(len.slice(0, hl)); dt = tree(len.slice(hl));
    } else throw new Error('kind');
    for (;;) { var z = sym(lt); if (z < 256) { out.push(z); continue; } if (z === 256) break; z -= 257; var L = LB[z] + bits(LX[z]), e = sym(dt), D = DB[e] + bits(DX[e]); for (i = 0; i < L; i++) out.push(out[out.length - D]); }
  } while (!last);
  return out.map(function (c) { return String.fromCharCode(c); }).join('');
}

/** The finished offer, with its files, to this mailbox only. Nothing is logged on the lead and nobody else gets it. */
function testOffer(k, leadId, o) {
  checkKey_(k); o = o || {};
  var files = offerFiles_(o), inl = inlineSigImages_(String(o.html || '')), me = Session.getEffectiveUser().getEmail(), opts = { name: 'Leo Martinez', htmlBody: inl.html };
  if (!inl.html) throw new Error('Email is empty');
  if (files.length) opts.attachments = files; if (Object.keys(inl.images).length) opts.inlineImages = inl.images;
  GmailApp.sendEmail(me, ('TEST: ' + String(o.subject || 'Offer')).slice(0, 200), 'Test of an offer email. Nobody else got it.', opts);
  return { to: me, files: files.length };
}
