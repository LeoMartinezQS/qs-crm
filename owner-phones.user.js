// ==UserScript==
// @name         QuickSell CRM: save owner phones
// @namespace    https://leomartinezqs.github.io/qs-crm/
// @version      1.0
// @description  On a CyberBackgroundCheck, TruePeopleSearch or FastPeopleSearch page that YOU opened, shows a small panel to save the person's phone numbers to the lead in the QuickSell Phone Finder. It only reads the page you are looking at. It never opens pages, clicks, searches or solves checks for you.
// @match        https://leomartinezqs.github.io/qs-crm/*
// @match        https://www.cyberbackgroundchecks.com/*
// @match        https://www.truepeoplesearch.com/*
// @match        https://www.fastpeoplesearch.com/*
// @run-at       document-idle
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_xmlhttpRequest
// @connect      script.google.com
// @connect      script.googleusercontent.com
// ==/UserScript==
(function () {
  'use strict';
  var host = location.hostname;

  /* ---------- on the CRM page: copy the Phone Finder link/key and remember the lead Leo clicks from ---------- */
  if (/github\.io$/.test(host)) {
    var sync = function () {
      try {
        var u = localStorage.getItem('qs_pf_url'), k = localStorage.getItem('qs_pf_key');
        if (u) GM_setValue('pfUrl', u);
        if (k) GM_setValue('pfKey', k);
      } catch (e) {}
    };
    sync(); setInterval(sync, 5000);
    document.addEventListener('click', function (e) {
      var a = e.target.closest && e.target.closest('a[data-qslead]');
      if (a) GM_setValue('lead', { id: a.dataset.qslead, label: a.dataset.qslabel || '', at: Date.now() });
    }, true);
    return;
  }

  /* ---------- on a people-search page ---------- */
  var SOURCE = /cyberbackground/.test(host) ? 'CBC' : /truepeople/.test(host) ? 'TPS' : 'FPS';
  var m = (location.hash || '').match(/qslead=(\d+)/);
  if (m) {
    var prev = GM_getValue('lead', {}) || {};
    if (prev.id !== m[1]) GM_setValue('lead', { id: m[1], label: '', at: Date.now() });
  }

  var PHONE = /\(?\b([2-9]\d{2})\)?[\s.\-]?([2-9]\d{2})[\s.\-]?(\d{4})\b/g;
  var PHONE_ONE = /\(?\b[2-9]\d{2}\)?[\s.\-]?[2-9]\d{2}[\s.\-]?\d{4}\b/g;
  var txt = function (el) { return (el && (el.innerText || el.textContent) || '').replace(/\s+/g, ' ').trim(); };
  var esc = function (v) { return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); };

  function isReversePage() { return /\/(phone|reverse|find\/phone)/i.test(location.pathname) || /phoneno=|phone=/i.test(location.search); }
  function isResultsList() { return /\/(results|name|people)\b/i.test(location.pathname) && document.querySelectorAll('h1, h2, h3').length > 8; }

  function personName() {
    var h = document.querySelector('h1');
    var n = txt(h).replace(/\b(age|born)\b.*$/i, '').replace(/,.*$/, '').trim();
    return n.length > 2 && n.length < 60 ? n : '';
  }
  function personAge() { var x = txt(document.body).match(/\bAge[:\s]+(\d{2,3})\b/i); return x ? x[1] : ''; }
  function akaNames() {
    var el = [].slice.call(document.querySelectorAll('div,section,li,p,span,td,dd'))
      .filter(function (e) { return /^(Also Known As|AKA|Aliases?)\b/i.test(txt(e)) && txt(e).length < 400; })
      .sort(function (a, b) { return txt(a).length - txt(b).length; })[0];
    var t = el ? txt(el) : '';
    if (!t) { var sib = [].slice.call(document.querySelectorAll('h2,h3,h4,dt,strong')).filter(function (e) { return /^(Also Known As|AKA|Aliases?)\b/i.test(txt(e)); })[0];
      t = sib && sib.nextElementSibling ? txt(sib.nextElementSibling) : ''; }
    t = t.replace(/^(Also Known As|AKA|Aliases?)[:\s]*/i, '');
    return t.split(/,|\s{2,}|•|\||\n/).map(function (s) { return s.trim(); })
      .filter(function (s) { return /^[A-Z][a-zA-Z'\-]+(\s[A-Z][a-zA-Z'.\-]*){1,3}$/.test(s); }).slice(0, 8);
  }
  function addresses() {
    var t = (document.body.innerText || ''), out = [];
    var re = /\b\d{1,6}\s+[A-Za-z0-9.'\- ]{2,40}?,?\s*\n?\s*[A-Za-z.'\- ]{2,30},\s*[A-Z]{2}\s+\d{5}\b/g, x;
    while ((x = re.exec(t)) && out.length < 15) { var a = x[0].replace(/\s+/g, ' ').trim(); if (out.indexOf(a) < 0) out.push(a); }
    return out;
  }
  function phones() {
    var found = {}, order = [];
    var walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT, null);
    var node;
    while ((node = walker.nextNode())) {
      if (node.parentElement && node.parentElement.closest('#qs-pf')) continue;
      var s = node.nodeValue, mm;
      PHONE.lastIndex = 0;
      while ((mm = PHONE.exec(s))) {
        var num = mm[1] + mm[2] + mm[3];
        // widen the text around the number until it has the type/date, but never so far that it holds another number
        var box = node.parentElement, ctx = txt(box);
        for (var i = 0; i < 4 && box && box.parentElement; i++) {
          var up = txt(box.parentElement), nums = {};
          (up.match(PHONE_ONE) || []).forEach(function (x) { nums[x.replace(/\D/g, '')] = 1; });
          if (Object.keys(nums).length > 1 || up.length > 600) break;
          box = box.parentElement; ctx = up;
          if (/wireless|mobile|cell|landline|voip/i.test(ctx) && /(19|20)\d{2}/.test(ctx)) break;
        }
        ctx = ctx.slice(0, 400);
        var type = /wireless|mobile|cell/i.test(ctx) ? 'Wireless' : /landline/i.test(ctx) ? 'Landline' : /voip/i.test(ctx) ? 'VoIP' : '';
        var seen = (ctx.match(/(?:last (?:reported|seen|updated)|reported)[^0-9A-Za-z]{0,5}((?:[A-Za-z]{3,9}\.?\s+)?(?:\d{1,2}[\/\s,]+)?(?:19|20)\d{2})/i) || [])[1] || '';
        var primary = /primary|current/i.test(ctx);
        if (!found[num]) { found[num] = { number: num, type: type, lastSeen: seen, primary: primary }; order.push(num); }
        else { if (!found[num].type) found[num].type = type; if (!found[num].lastSeen) found[num].lastSeen = seen; }
      }
    }
    return order.map(function (n) { return found[n]; }).slice(0, 25);
  }

  function post(fn, args) {
    return new Promise(function (res, rej) {
      var url = GM_getValue('pfUrl', ''), key = GM_getValue('pfKey', '');
      if (!url || !key) return rej(new Error('Open the CRM once (with the Phone Finder link saved in Settings) so this add-on can connect.'));
      GM_xmlhttpRequest({
        method: 'POST', url: url, data: JSON.stringify({ k: key, fn: fn, args: args }),
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        onload: function (r) { try { var j = JSON.parse(r.responseText); j.ok ? res(j.data) : rej(new Error(j.error)); } catch (e) { rej(new Error('Phone Finder did not answer')); } },
        onerror: function () { rej(new Error('Network error')); }
      });
    });
  }

  function panel() {
    if (document.getElementById('qs-pf')) return;
    var lead = GM_getValue('lead', null);
    var d = document.createElement('div');
    d.id = 'qs-pf';
    d.style.cssText = 'position:fixed;right:14px;bottom:14px;z-index:2147483647;width:360px;max-height:75vh;overflow:auto;background:#fff;color:#101828;border:2px solid #155EEF;border-radius:12px;box-shadow:0 10px 30px rgba(0,0,0,.25);font:13px/1.4 -apple-system,Segoe UI,sans-serif;padding:12px';
    document.body.appendChild(d);
    var collapsed = false;
    function draw() {
      if (collapsed) { d.style.width = 'auto'; d.innerHTML = '<button id="qs-open" style="background:#155EEF;color:#fff;border:0;border-radius:8px;padding:8px 12px;font-weight:600;cursor:pointer">QuickSell: save phones</button>'; d.querySelector('#qs-open').onclick = function () { collapsed = false; d.style.width = '360px'; draw(); }; return; }
      var ph = phones(), name = personName(), rev = isReversePage();
      var head = '<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px"><b style="color:#155EEF">QuickSell: save phones (' + SOURCE + ')</b><button id="qs-min" style="border:0;background:none;font-size:18px;cursor:pointer">&minus;</button></div>';
      if (!lead || !lead.id) {
        d.innerHTML = head + '<div>Open this page from a lead in the CRM (the CBC / TPS / FPS buttons) so I know which lead to save to.</div>';
      } else if (isResultsList() && !rev) {
        d.innerHTML = head + '<div><b>Lead:</b> ' + esc(lead.label || lead.id) + '</div><div style="margin-top:6px">This is a list of several people. Open the one that matches the owner (age, city, relatives), then save from their own page.</div>';
      } else {
        d.innerHTML = head +
          '<div><b>Lead:</b> ' + esc(lead.label || lead.id) + '</div>' +
          '<label style="display:block;margin-top:6px">Person on this page<input id="qs-name" value="' + esc(name) + '" style="width:100%;box-sizing:border-box;padding:5px;border:1px solid #D0D5DD;border-radius:6px"></label>' +
          (rev ? '<div style="margin-top:6px;color:#B54708">Reverse phone page: saving marks whether this number comes back to the owner.</div>' : '') +
          '<div style="margin-top:8px"><b>Numbers found (' + ph.length + ')</b>. Tick the ones to save:</div>' +
          (ph.length ? ph.map(function (p, i) {
            return '<label style="display:flex;gap:6px;align-items:center;margin:3px 0"><input type="checkbox" data-i="' + i + '" ' + (p.type !== 'Landline' || p.primary ? 'checked' : '') + '>' +
              '<span style="font-family:monospace">' + p.number.replace(/(\d{3})(\d{3})(\d{4})/, '($1) $2-$3') + '</span> <span style="color:#475467">' + esc(p.type || 'type?') + (p.lastSeen ? ', ' + esc(p.lastSeen) : '') + '</span></label>';
          }).join('') : '<div style="color:#B42318">No phone numbers found on this page. If the page is still loading or shows a check, finish it and press Refresh.</div>') +
          '<div style="display:flex;gap:6px;margin-top:10px"><button id="qs-save" style="flex:1;background:#155EEF;color:#fff;border:0;border-radius:8px;padding:8px;font-weight:600;cursor:pointer">Save to lead</button><button id="qs-ref" style="border:1px solid #D0D5DD;background:#fff;border-radius:8px;padding:8px;cursor:pointer">Refresh</button></div>' +
          '<div id="qs-msg" style="margin-top:8px"></div>';
        d.querySelector('#qs-ref').onclick = draw;
        var save = d.querySelector('#qs-save');
        if (save) save.onclick = function () {
          var pick = [].slice.call(d.querySelectorAll('input[data-i]:checked')).map(function (c) { return ph[+c.dataset.i]; });
          if (!pick.length) { d.querySelector('#qs-msg').textContent = 'Tick at least one number.'; return; }
          save.disabled = true; save.textContent = 'Saving...';
          post('savePhones', [lead.id, { source: SOURCE, url: location.href.split('#')[0], reverse: rev,
            person: { name: d.querySelector('#qs-name').value.trim(), age: personAge(), aka: akaNames(), addresses: addresses() }, phones: pick }])
            .then(function (r) {
              var g = (r.phones || []).filter(function (x) { return pick.some(function (p) { return p.number === String(x.number); }); });
              d.querySelector('#qs-msg').innerHTML = '<b style="color:#067647">Saved.</b> ' + g.map(function (x) { return String(x.number).replace(/(\d{3})(\d{3})(\d{4})/, '($1) $2-$3') + ': grade <b>' + esc(x.grade) + '</b>'; }).join('<br>');
              save.textContent = 'Saved';
            })
            .catch(function (e) { d.querySelector('#qs-msg').innerHTML = '<span style="color:#B42318">' + esc(e.message) + '</span>'; save.disabled = false; save.textContent = 'Save to lead'; });
        };
      }
      d.querySelector('#qs-min').onclick = function () { collapsed = true; draw(); };
    }
    draw();
    if (lead && lead.id && !lead.label) {
      post('getOwner', [lead.id]).then(function (r) {
        var o = r && r.owner; if (!o) return;
        lead.label = o.address + ', ' + o.city + (o.owner_name || o.manual_owner ? ' (owner: ' + (o.manual_owner || o.owner_name) + ')' : '');
        GM_setValue('lead', lead); draw();
      }).catch(function () {});
    }
  }
  // wait for the page (and any human check YOU complete) to finish, then show the panel
  var tries = 0, t = setInterval(function () {
    tries++;
    if (document.querySelector('h1') || tries > 40) { clearInterval(t); panel(); }
  }, 500);
})();
