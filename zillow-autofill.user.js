// ==UserScript==
// @name         QuickSell CRM: Zillow rent autofill
// @namespace    https://leomartinezqs.github.io/qs-crm/
// @version      1.1
// @description  When opened from the QuickSell CRM, fills the address and email on Zillow's rent tool and presses Continue.
// @match        https://www.zillow.com/rental-manager/price-my-rental*
// @run-at       document-idle
// @grant        none
// @updateURL    https://leomartinezqs.github.io/qs-crm/zillow-autofill.user.js
// @downloadURL  https://leomartinezqs.github.io/qs-crm/zillow-autofill.user.js
// ==/UserScript==
(function () {
  'use strict';
  var h = new URLSearchParams((location.hash || '').replace(/^#/, ''));
  var addr = h.get('qsaddr'), email = h.get('qsemail');
  if (!addr) return;
  try { history.replaceState(null, '', location.pathname + location.search); } catch (e) {}

  var sleep = function (ms) { return new Promise(function (r) { setTimeout(r, ms); }); };
  var visible = function (el) { return el && el.offsetParent !== null; };
  var setVal = function (el, v) {
    var proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, v);
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  };
  var waitFor = async function (fn, ms) {
    var t = Date.now();
    while (Date.now() - t < (ms || 15000)) { var x = fn(); if (x) return x; await sleep(200); }
    return null;
  };
  var note = function (msg) {
    var d = document.getElementById('qs-note') || document.createElement('div');
    d.id = 'qs-note';
    d.style.cssText = 'position:fixed;top:12px;left:50%;transform:translateX(-50%);z-index:2147483647;background:#155EEF;color:#fff;padding:10px 16px;border-radius:10px;font:600 14px sans-serif;box-shadow:0 6px 20px rgba(0,0,0,.25)';
    d.textContent = 'QuickSell CRM: ' + msg;
    document.body.appendChild(d);
  };

  // The suggestion must be the same home: same house number, same street name, and same ZIP or city.
  // Zillow may write the street type differently (St / Street), so types and directions are not compared.
  var LOOSE = /^(n|s|e|w|ne|nw|se|sw|north|south|east|west|northeast|northwest|southeast|southwest|st|street|ave|av|avenue|rd|road|dr|drive|ln|lane|ct|court|pl|place|blvd|boulevard|ter|terrace|cir|circle|pkwy|parkway|hwy|highway|way|trl|trail)$/;
  var UNIT = /(?:\b(?:apt|unit|ste|suite|lot)\b\.?|#)\s*#?\s*([a-z0-9-]+)/i;
  var words = function (t) { return t.toLowerCase().replace(/\./g, '').split(/[^a-z0-9-]+/).filter(Boolean); };
  var parts = function (t) {
    var p = t.split(','), u = p.slice(0, 2).join(' ').match(UNIT), w = words(p[0].replace(UNIT, ' '));
    var zip = t.match(/\b(\d{5})(?:-\d{4})?\s*$/), name = w.slice(1).filter(function (x) { return !LOOSE.test(x); });
    return { num: w[0], name: (name.length ? name : w.slice(1)).join(' '), unit: u ? u[1].toLowerCase() : '', zip: zip ? zip[1] : '', text: ' ' + words(t).join(' ') + ' ' };
  };
  var want = parts(addr), city = words(addr.split(',').slice(-2)[0] || '').join(' ');
  var pick = function (opts) {
    var ok = opts.map(function (o) { return { el: o, p: parts(o.textContent) }; }).filter(function (x) {
      return x.p.num === want.num && x.p.name === want.name && (!x.p.unit || x.p.unit === want.unit) &&
        ((want.zip && x.p.zip === want.zip) || (city && x.p.text.indexOf(' ' + city + ' ') >= 0));
    });
    return (ok.filter(function (x) { return x.p.unit === want.unit; })[0] || ok[0] || {}).el;
  };
  var addressBox = function () {
    return [].slice.call(document.querySelectorAll('input[role="combobox"], input[aria-autocomplete]')).filter(visible)[0];
  };
  var options = function () { return [].slice.call(document.querySelectorAll('[role="option"]')).filter(visible); };

  (async function () {
    note('filling in ' + addr);
    if (!await waitFor(addressBox)) { note('could not find the address box. Paste the address yourself.'); return; }
    // Zillow wipes anything typed before its page has finished starting, so type again until it answers.
    var option = null, seen = false;
    for (var i = 0; i < 6 && !option; i++) {
      var input = addressBox();
      if (!input) { await sleep(500); continue; }
      input.focus();
      setVal(input, '');
      setVal(input, addr);
      input.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'a' }));
      option = await waitFor(function () { var o = options(); if (o.length) seen = true; return pick(o); }, 3000);
      if (!option && seen && i > 1) break;
    }
    if (!option) { note(seen ? 'none of Zillow\'s suggestions is this exact home. Pick it yourself.' : 'Zillow did not suggest this address. Check it and continue yourself.'); return; }
    option.click();
    await sleep(600);
    if (email) {
      var em = [].slice.call(document.querySelectorAll('input[type="email"], input[name*="mail" i], input[id*="mail" i]')).filter(visible)[0];
      if (!em) em = [].slice.call(document.querySelectorAll('input[type="text"]')).filter(function (i) {
        return visible(i) && /email/i.test((i.labels && i.labels[0] && i.labels[0].textContent) || i.getAttribute('aria-label') || '');
      })[0];
      if (em) { em.focus(); setVal(em, email); await sleep(300); }
    }
    var btn = [].slice.call(document.querySelectorAll('button')).filter(function (b) {
      return visible(b) && /^\s*continue\s*$/i.test(b.textContent);
    })[0];
    if (!btn) { note('filled in. Press Continue.'); return; }
    if (!email) { note('address filled in. Add your email (or save it in CRM Settings) and press Continue.'); return; }
    note('done, loading rent results');
    btn.click();
    setTimeout(function () { var d = document.getElementById('qs-note'); if (d) d.remove(); }, 4000);
  })();
})();
