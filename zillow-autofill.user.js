// ==UserScript==
// @name         QuickSell CRM: Zillow rent autofill
// @namespace    https://leomartinezqs.github.io/qs-crm/
// @version      1.0
// @description  When opened from the QuickSell CRM, fills the address and email on Zillow's rent tool and presses Continue.
// @match        https://www.zillow.com/rental-manager/price-my-rental*
// @run-at       document-idle
// @grant        none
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

  (async function () {
    note('filling in ' + addr);
    var input = await waitFor(function () {
      return [].slice.call(document.querySelectorAll('input[role="combobox"], input[aria-autocomplete]')).filter(visible)[0];
    });
    if (!input) { note('could not find the address box. Paste the address yourself.'); return; }
    input.focus();
    setVal(input, addr);
    input.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'a' }));
    var street = addr.split(',')[0].toLowerCase();
    var option = await waitFor(function () {
      var opts = [].slice.call(document.querySelectorAll('[role="option"]')).filter(visible);
      return opts.filter(function (o) { return o.textContent.toLowerCase().indexOf(street) >= 0; })[0] || opts[0];
    }, 10000);
    if (!option) { note('Zillow did not suggest this address. Check it and continue yourself.'); return; }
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
