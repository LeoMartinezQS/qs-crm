/* Recorded calls (Leo, Dec 23 2026). The recorder program on the laptop records and writes; everything is read and decided here.
   Sound and transcripts are read straight from the program on the same computer (127.0.0.1) and open only there.
   Summaries wait in the CRM (apps-script/CRM-backend-calls.gs) until Add to timeline is pressed. */
(function (root) {
  /* ---------- which lead is it: same street number, same street name, small typing mistakes allowed ---------- */
  var SUF = { street: 'st', avenue: 'ave', av: 'ave', drive: 'dr', road: 'rd', lane: 'ln', court: 'ct', boulevard: 'blvd', place: 'pl', circle: 'cir', terrace: 'ter', parkway: 'pkwy', highway: 'hwy', trail: 'trl', way: 'way', north: 'n', south: 's', east: 'e', west: 'w', northeast: 'ne', northwest: 'nw', southeast: 'se', southwest: 'sw' };
  var ENDS = ['st', 'ave', 'dr', 'rd', 'ln', 'ct', 'blvd', 'pl', 'cir', 'ter', 'pkwy', 'hwy', 'trl', 'way'], DIR = ['n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw'];
  function parts(a) {
    var s = String(a || '').toLowerCase().split(',')[0].replace(/\b(apt|unit|ste|suite|#)\s*\S+\s*$/, '').replace(/[.#']/g, '').trim(), m = s.match(/^(\d+)[a-z]?\s+(.+)$/); if (!m) return null;
    var w = m[2].split(/[\s-]+/).map(function (x) { return SUF[x] || x; }), end = '', dir = '';
    if (w.length > 1 && DIR.indexOf(w[w.length - 1]) >= 0) dir = w.pop();
    if (w.length > 1 && ENDS.indexOf(w[w.length - 1]) >= 0) end = w.pop();
    if (w.length > 1 && DIR.indexOf(w[0]) >= 0) dir = w.shift();
    return { no: m[1], dir: dir, end: end, name: w.join(' ') };
  }
  function dist(a, b) {
    if (Math.abs(a.length - b.length) > 2) return 9;
    var p = [], c, i, j; for (j = 0; j <= b.length; j++) p[j] = j;
    for (i = 1; i <= a.length; i++) { c = [i]; for (j = 1; j <= b.length; j++) c[j] = Math.min(p[j] + 1, c[j - 1] + 1, p[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)); p = c; }
    return p[b.length];
  }
  /* Returns every lead it could be. Only exactly one may be used without asking. */
  function match(text, leads) {
    var t = parts(text); if (!t) return [];
    var rest = String(text).split(',').slice(1).map(function (x) { return x.trim(); }).filter(Boolean), st = '', city = '';
    rest.forEach(function (x) { var m = x.match(/^([A-Za-z]{2})(\s+\d{5})?$/); if (m) st = m[1].toUpperCase(); else if (!city && /[a-z]/i.test(x)) city = x.toLowerCase(); });
    var hits = leads.map(function (l) {
      var p = parts(l.Address); if (!p || p.no !== t.no) return null;
      if (st && l.State && st !== String(l.State).toUpperCase()) return null;
      if (city && l.City && dist(city, String(l.City).toLowerCase()) > 1) return null;
      if (t.dir && p.dir && t.dir !== p.dir || t.end && p.end && t.end !== p.end) return null;
      /* 12th and 13th are different streets, not a typing mistake. */
      if (/\d/.test(t.name + p.name) && t.name !== p.name) return null;
      var d = dist(t.name, p.name), most = t.name.length >= 9 ? 2 : t.name.length >= 5 ? 1 : 0;
      return d <= most ? { l: l, d: d } : null;
    }).filter(Boolean), exact = hits.filter(function (h) { return !h.d; });
    return (exact.length ? exact : hits).map(function (h) { return h.l; });
  }
  function clock(s) { s = Math.max(0, Math.round(s || 0)); var h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60, x = ('0' + s % 60).slice(-2); return h ? h + ':' + ('0' + m).slice(-2) + ':' + x : m + ':' + x; }
  function phone(p) { var d = String(p || '').replace(/\D/g, '').slice(-10); return d.length === 10 ? '(' + d.slice(0, 3) + ') ' + d.slice(3, 6) + '-' + d.slice(6) : String(p || ''); }
  /* The program's list and the CRM's list are one list. The CRM decides what is on a timeline, the program has the rest. */
  function join(pc, crm) {
    var by = {}; (pc || []).forEach(function (c) { by[c.id] = Object.assign({}, c, { at: Date.parse(c.startedAt), pc: true, address: [c.address, c.city, c.state].filter(Boolean).join(', '), facts: c.facts || [] }); });
    (crm || []).forEach(function (c) {
      var x = by[c.id];
      if (x) { x.crm = c.status; if (c.status === 'added') x.leadId = c.leadId; }
      else by[c.id] = Object.assign({}, c, { at: c.when, crm: c.status, status: 'done', pc: false, facts: (c.facts || []).map(function (f) { return { text: f }; }) });
    });
    return Object.keys(by).map(function (k) { return by[k]; }).slice().sort(function (a, b) { return b.at - a.at; });
  }
  /* What there is of a call. Only "full" means both sides of the whole call. */
  var COV = { recording: 'Recording now', full: 'Full recording', partial: 'Partial recording', consent: 'Consent required', failure: 'Technical failure', none: 'Not recorded', inside: 'In the call before it', noanswer: 'No answer', deleted: 'Deleted by you' };
  function cover(c) {
    var k = c.coverage || (c.status === 'recording' ? 'recording' : ''); if (!COV[k]) return null;
    var why = k === 'consent' ? 'Only your side was saved. Their side needs a yes.' : k === 'partial' ? c.note || 'Their side is only there for part of the call.' : k === 'failure' || k === 'none' || k === 'inside' ? c.error || '' : k === 'full' ? c.note || (c.checked ? 'Both sides, the whole call. Checked with Quo\'s call list.' : 'Both sides. Not checked with Quo\'s call list yet.') : '';
    return { k: k, name: COV[k], why: why, bad: ['partial', 'consent', 'failure', 'none'].indexOf(k) >= 0, sound: ['full', 'partial', 'consent'].indexOf(k) >= 0 };
  }
  var X = { cover: cover, parts: parts, match: match, clock: clock, phone: phone, join: join };
  if (typeof module !== 'undefined' && module.exports) { module.exports = X; return; }

  /* ---------- talking to the recorder on this computer ---------- */
  var C = { list: [], pc: [], crm: [], st: null, cur: null, full: {}, f: '', q: '', err: '', edit: false, menu: false, seen: '' }, player = null;
  function rec() { return root.REC || ''; }
  function pc(path, body) {
    var r = rec().split('-');
    return fetch('http://127.0.0.1:' + r[0] + '/' + path, { method: body ? 'POST' : 'GET', headers: Object.assign({ 'X-Token': r[1] }, body ? { 'Content-Type': 'application/json' } : {}), body: body ? JSON.stringify(body) : undefined })
      .then(function (x) { return x.json().then(function (j) { if (!x.ok) throw new Error(j.error || 'The recorder said no'); return j; }); }, function () { throw new Error('The recorder is not open on this computer'); });
  }
  function sound(id) { var r = rec().split('-'); return 'http://127.0.0.1:' + r[0] + '/calls/' + id + '/audio?t=' + r[1]; }
  function there() { return !!C.st; }
  function mix() {
    C.list = join(C.pc, C.crm);
    var s = JSON.stringify([C.list, C.st && [C.st.summaries, C.st.transcripts, C.st.setup, C.st.phase, C.st.callId, C.st.warning, C.st.update, C.st.updating], C.err]); if (s === C.seen) return; C.seen = s;
    draw();
  }
  function crmLoad() { if (!root.KEY && !KEY) return Promise.resolve(); return callQ('callSummaries').then(function (r) { C.crm = r || []; C.off = false; mix(); }, function (e) { C.off = /unknown action/i.test(e.message); }); }
  function pcLoad() {
    if (!rec()) return Promise.resolve();
    return pc('status').then(function (s) {
      note(s); C.err = '';
      if (!s.linked && KEY) pc('pair', { api: API, key: KEY }).then(function (x) { C.st = x; toast('The call recorder is connected'); mix(); }, function () {});
      return pc('calls').then(function (r) {
        var was = C.pc; C.pc = r;
        /* The program just sent a summary to the CRM. */
        if (r.some(function (c) { var w = was.filter(function (x) { return x.id === c.id; })[0]; return w && w.crm !== c.crm; })) crmLoad();
        var cur = r.filter(function (c) { return c.id === C.cur; })[0], had = C.full[C.cur];
        if (cur && had && had.stamp !== stamp(cur)) full(C.cur, true);
        mix();
      });
    }).catch(function (e) { C.st = null; C.pc = []; C.err = e.message; mix(); });
  }
  function stamp(c) { return [c.status, c.summary, c.next, c.address, c.name, c.label, c.crm].join('|'); }
  function full(id, again) {
    if (C.full[id] && !again) return;
    pc('calls/' + id).then(function (c) { var o = C.full[id] || {}; o.lines = c.lines || []; o.stamp = stamp(c); C.full[id] = o; draw();
      if (!o.peaks && c.status !== 'recording') pc('calls/' + id + '/peaks').then(function (p) { o.peaks = p; draw(); }, function () {}); }, function () {});
  }
  function lead(id) { id = String(id || ''); return id && (S.allLeads || []).filter(function (l) { return String(l['Lead ID']) === id || String(l['Lead ID']).replace(/\D/g, '') === id; })[0]; }
  /* {lead} when it is sure, or {some: [...], why} when a person has to choose. */
  function goes(c) {
    var l = lead(c.leadId); if (l) return { lead: l };
    var m = c.address ? match(c.address, S.allLeads || []) : [];
    if (m.length === 1) return { lead: m[0] };
    if (m.length > 1) return { some: m, why: m.length + ' leads have this address. Pick the right one.' };
    var same = (c.leads || []).map(function (x) { return lead(x.id); }).filter(Boolean);
    if (same.length) return { some: same, why: (same.length > 1 ? 'This number is on ' + same.length + ' leads. ' : 'This number is on a lead with another address. ') + 'Pick the right one.' };
    return { some: [], why: c.address ? 'No lead has this address. Press Edit and correct it.' : 'Nobody knows which house this was. Press Edit and type the address.' };
  }
  function day(t) { var d = new Date(t), n = new Date(), a = new Date(d).setHours(0, 0, 0, 0), b = new Date(n).setHours(0, 0, 0, 0), k = Math.round((b - a) / 864e5); return k === 0 ? 'Today' : k === 1 ? 'Yesterday' : k < 7 ? d.toLocaleDateString([], { weekday: 'long' }) : d.toLocaleDateString([], { month: 'short', day: 'numeric' }); }
  function time(t) { return new Date(t).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }); }
  function title(c) { return c.address ? c.address.split(',')[0] : c.phone ? phone(c.phone) : c.name || 'Unknown caller'; }
  function working(c) { return { recording: 'Recording now', waiting: 'Waiting for the transcript model', transcript: 'Writing the transcript' + (c.progress ? ', ' + c.progress + '%' : ''), nospeech: 'Nobody spoke', error: 'Needs a look', failed: 'Technical failure', missing: 'Not recorded', inside: 'In the call before it', noanswer: 'No answer', deleted: 'Deleted by you' }[c.status] || (c.status === 'summary' ? (c.error ? 'Transcript ready, no summary yet' : 'Writing the summary') : ''); }
  function label(c) { return c.label === 'hot' ? 'Hot. ' : c.label === 'followup' ? 'Follow up. ' : ''; }
  function shown() {
    var q = C.q.toLowerCase().trim(), d = q.replace(/\D/g, '');
    return C.list.filter(function (c) { var v = cover(c); return (!C.f || (C.f === 'gaps' ? v && v.bad : c.label === C.f)) && (!q || [c.address, c.name, c.main, c.summary, c.direction, v && v.name, when(c.at)].join(' ').toLowerCase().indexOf(q) >= 0 || d.length > 2 && String(c.phone).replace(/\D/g, '').indexOf(d) >= 0 || d.length > 2 && String(c.mine).replace(/\D/g, '').indexOf(d) >= 0); });
  }
  function when(t) { return new Date(t).toLocaleString([], { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit', second: '2-digit' }); }
  function who(c) { return c.who === 'seller' ? 'Seller' : 'Agent'; }

  /* ---------- the Calls page ---------- */
  root.renderCalls = function (el) {
    el.innerHTML = '<div class="lhead"><h2>Calls</h2><div class="cl-top"><input id="clQ" type="search" placeholder="Search name, number, date or status" aria-label="Search calls"><button class="btn" id="clRec">Record now</button></div></div><div id="clMsg"></div><div class="cl"><div class="cl-l"><div class="cl-f" role="tablist">' +
      [['', 'All'], ['hot', 'Hot'], ['followup', 'Follow up'], ['gaps', 'Not full']].map(function (x) { return '<button data-f="' + x[0] + '">' + x[1] + '</button>'; }).join('') + '</div><div id="clList"></div></div><div class="cl-r" id="clOne"></div></div>';
    $('#clQ').value = C.q; $('#clQ').oninput = function () { C.q = this.value; list(); };
    $$('.cl-f button', el).forEach(function (b) { b.onclick = function () { C.f = b.dataset.f; list(); }; });
    $('#clRec').onclick = function () { pc(C.st && C.st.phase === 'recording' ? 'stop' : 'record', {}).then(function () { setTimeout(pcLoad, 500); }, function (e) { toast(e.message, 5000); }); };
    C.drawn = ''; draw(); pcLoad(); crmLoad();
  };
  function draw() {
    if (S.view === 'calls' && $('#clList')) { msg(); list(); one(); }
    if (S.view === 'set') settings();
    if (S.cur && $('#callSec')) { leadPart(S.cur); if (root.nextDraw && S.step) nextDraw(S.cur); }
    var n = C.list.filter(function (c) { return c.crm === 'waiting' && c.summary; }).length, b = $('#clCnt'); if (b) { b.textContent = n; b.style.display = n ? '' : 'none'; }
  }
  function msg() {
    var t = '', b = '';
    if (C.off) t = 'Call summaries are not switched on in the CRM backend yet.';
    else if (!rec()) t = 'Recordings and transcripts open only on the computer that has the call recorder. Here you see the summaries.';
    else if (!there()) t = 'The call recorder is not open on this computer. Open it from the Start menu to play recordings and read transcripts.';
    else if (C.st.warning) t = C.st.warning;
    else if (C.st.setup) t = C.st.setup + '.';
    else if (C.st.summaries !== 'ready') { t = 'Summaries need Ollama, a free program. Recordings and transcripts work without it.'; b = '<button class="btn sm" id="clSet">Set up summaries</button>'; }
    $('#clMsg').innerHTML = t ? '<p class="note cl-n">' + esc(t) + ' ' + b + '</p>' : '';
    if ($('#clSet')) $('#clSet').onclick = setUp;
    var r = $('#clRec'); r.style.display = there() && !(C.st.phase === 'recording' && C.st.mayStop === false) ? '' : 'none'; r.textContent = there() && C.st.phase === 'recording' ? 'Stop recording' : 'Record now';
  }
  function setUp() { pc('summaries', {}).then(function (s) { C.st = s; C.seen = ''; mix(); }, function (e) { toast(e.message, 5000); }); }
  function list() {
    var el = $('#clList'); if (!el) return; $$('.cl-f button').forEach(function (b) { b.classList.toggle('on', b.dataset.f === C.f); });
    var rows = shown(), last = '';
    if (!C.cur && innerWidth > 900 && rows[0]) C.cur = rows[0].id;
    el.innerHTML = rows.length ? rows.map(function (c) { var d = day(c.at), h = d !== last ? '<div class="cl-d">' + d + '</div>' : ''; last = d;
      return h + '<button class="cl-i' + (c.id === C.cur ? ' on' : '') + '" data-c="' + esc(c.id) + '"><b>' + esc(title(c)) + '</b><span>' + time(c.at) + '</span><small>' + esc(row(c)) + '</small></button>'; }).join('')
      : '<p class="note">' + (C.list.length ? 'No call fits.' : 'No calls yet. Make a call in Quo and it shows up here.') + '</p>';
    $$('[data-c]', el).forEach(function (b) { b.onclick = function () { C.cur = b.dataset.c; C.edit = C.menu = false; C.drawn = ''; list(); one(); if (innerWidth <= 900) scrollTo(0, 0); }; });
  }
  function row(c) { var v = cover(c); return working(c) || (v && v.bad ? v.name + '. ' : '') + label(c) + (c.main || c.error || ''); }
  function facts(c) {
    var v = cover(c); if (!v) return '';
    var r = [['Status', v.name + (v.why ? '. ' + v.why : '')], ['Your number', c.mine ? phone(c.mine) : 'Not known yet'], [c.direction === 'incoming' ? 'Call from' : c.direction === 'outgoing' ? 'Call to' : 'Their number', c.phone ? phone(c.phone) : 'Not known'], ['Date and time', when(c.at)], ['Length', clock(c.seconds)]].concat(c.file ? [['File', c.file]] : []);
    return '<details class="cl-k"' + (v.bad ? ' open' : '') + '><summary>' + esc(v.name) + '</summary><dl>' + r.map(function (x) { return '<dt>' + x[0] + '</dt><dd>' + esc(x[1]) + '</dd>'; }).join('') + '</dl></details>';
  }
  function one() {
    var el = $('#clOne'); if (!el) return; var c = C.list.filter(function (x) { return x.id === C.cur; })[0];
    $('.cl').classList.toggle('open', !!c); if (!c) { stopSound(); C.drawn = ''; el.innerHTML = ''; return; }
    var v = cover(c), has = c.pc && (!v || v.sound || v.k === 'noanswer' && c.file);
    if (has) full(c.id);
    var f = C.full[c.id] || {}, key = JSON.stringify([c, f.lines && f.lines.length, !!f.peaks, C.edit, C.menu]); if (key === C.drawn) return; if (C.edit && C.drawn && el.querySelector('#ceS')) return; C.drawn = key;
    var g = goes(c), sub = [c.name ? c.name + (c.who ? ' (' + (c.who === 'agent' ? 'listing agent' : 'seller') + ')' : '') : '', c.address && c.phone ? phone(c.phone) : ''].filter(Boolean).join(', ');
    var y = $('.cl-t') ? $('.cl-t').scrollTop : 0;
    el.innerHTML = '<button class="btn sm cl-b" id="clBack">Back to calls</button><div class="cl-h"><div><h3>' + esc(c.address || title(c)) + '</h3><p class="city">' + esc((sub ? sub + '. ' : '') + day(c.at) + ', ' + time(c.at) + '. ' + ({ agreed: 'Agreed to be recorded.', told: 'Told about the recording.', yourside: v ? '' : 'Only your side was recorded.' }[c.consent] || '')) + '</p></div><div class="cl-a">' + acts(c, g) + '</div></div>' +
      (c.wholePc ? '<p class="note">The sound of the whole computer was recorded, not only the call.</p>' : '') +
      facts(c) +
      (!(v && v.bad && v.why === c.error) && (c.status === 'error' || c.error) ? '<p class="note">' + esc(c.error) + '</p>' : '') +
      (has ? '<div class="cl-p"><button id="clPlay" aria-label="Play"></button><div class="cl-w"><span>You</span><canvas data-k="you"></canvas><span>' + who(c) + '</span><canvas data-k="them"></canvas></div><div class="cl-c"><span id="clT">0:00</span><span>' + clock(c.seconds) + '</span></div></div>' : '') +
      (c.pc && !has && c.status !== 'recording' && !c.summary ? '' : '<div class="cl-g' + (c.pc ? '' : ' solo') + '"><div class="cl-t">' + (f.lines && f.lines.length ? f.lines.map(function (l, i) { return '<button data-t="' + l.t + '" data-e="' + l.end + '"><time>' + clock(l.t) + '</time><b>' + (l.who === 'you' ? 'You' : who(c)) + '</b><span>' + esc(l.text) + (l.unsure ? ' <i class="cl-u" title="The words were hard to hear here. Play it to check.">not sure</i>' : '') + '</span></button>'; }).join('') : '<p class="note">' + esc(working(c) || 'No transcript.') + '</p>') + '</div>' +
      '<div class="cl-s">' + (C.edit ? form(c) : sum(c, g)) + (c.pc ? '' : '<p class="city">The recording and the transcript are on the computer that recorded this call.</p>') + '</div></div>');
    if ($('.cl-t')) $('.cl-t').scrollTop = y; wire(el, c, g); waves();
  }
  function acts(c, g) {
    if (C.edit) return '';
    var v = cover(c); if (v && (v.k === 'none' || v.k === 'inside' || v.k === 'failure' || v.k === 'deleted' && !c.summary || v.k === 'noanswer' && !c.file)) return '';
    var done = c.crm === 'added', can = c.summary && !done;
    return (can ? '<button class="btn pri" data-a="add"' + (g.lead ? '' : ' disabled title="' + esc(g.why) + '"') + '>Add to timeline</button>' : done && g.lead ? '<button class="btn" data-a="open">Open lead</button>' : '') +
      (!done && c.status !== 'recording' ? '<button class="btn" data-a="edit">Edit</button>' : '') + (c.status !== 'recording' ? '<span class="cl-m"><button class="btn" data-a="more" aria-expanded="' + C.menu + '">More</button>' + (C.menu ? '<span class="cl-mm">' + (c.pc ? '<button data-a="again">' + (c.status === 'error' ? 'Try again' : 'Write summary again') + '</button><button data-a="show">Show recording file</button>' : '') + (can && g.lead ? '<button data-a="open">Open lead</button>' : '') + '<button data-a="del">' + (c.pc ? 'Delete call and recording' : 'Delete summary') + '</button></span>' : '') + '</span>' : '');
  }
  function parts2(c) { return (c.sections || []).filter(function (x) { return x[1]; }).map(function (x) { return '<h4>' + esc(x[0]) + '</h4><p class="cl-x2">' + esc(x[1]) + '</p>'; }).join(''); }
  function sum(c, g) {
    var o = c.summary && (c.sections || []).length ? '<h4>In short</h4><p>' + esc(c.summary) + '</p>' + parts2(c) : c.summary ? '<h4>Summary</h4><p>' + esc(c.summary) + '</p>' + (c.next ? '<h4>Next step</h4><p>' + esc(c.next) + '</p>' : '') + (c.facts.length ? '<h4>Facts</h4><ul>' + c.facts.map(function (f) { return '<li>' + (f.t != null && c.pc ? '<button data-t="' + f.t + '"><span>' + esc(f.text) + '</span><time>' + clock(f.t) + '</time></button>' : esc(f.text)) + '</li>'; }).join('') + '</ul>' : '') : '<h4>Summary</h4><p class="city">' + esc(working(c) || 'None.') + '</p>';
    if (c.summary) o += c.crm === 'added' ? '<p class="city">On the timeline' + (g.lead ? ' of ' + esc(g.lead.Address) : '') + '.</p>' : g.lead ? '<p class="city">Will go to ' + esc(g.lead.Address + ', ' + g.lead.City + ', ' + g.lead.State) + '.</p>' : '<p class="city">' + esc(g.why) + '</p>' + g.some.slice(0, 8).map(function (l) { return '<button class="btn sm cl-x" data-l="' + esc(l['Lead ID']) + '">' + esc(l.Address + ', ' + l.City + ', ' + l.State) + '</button>'; }).join('');
    return o;
  }
  function form(c) {
    return '<div class="form cl-e"><label class="full">Address<input id="ceA" value="' + esc(c.address) + '" placeholder="123 Main St, Akron, OH"></label><label class="full">Name<input id="ceN" value="' + esc(c.name) + '"></label><label class="full">Summary<textarea id="ceS" rows="6">' + esc(c.summary) + '</textarea></label><label class="full">Next step<textarea id="ceX" rows="2">' + esc(c.next) + '</textarea></label><label class="full">Mark as<select id="ceL">' +
      [['', 'Nothing'], ['hot', 'Hot'], ['followup', 'Follow up']].map(function (x) { return '<option value="' + x[0] + '"' + (x[0] === (c.label || '') ? ' selected' : '') + '>' + x[1] + '</option>'; }).join('') + '</select></label><div class="full"><button class="btn pri" data-a="save">Save</button> <button class="btn" data-a="cancel">Cancel</button></div></div>';
  }
  /* A change goes to both places, so it does not matter which one is read next. */
  function change(c, o) {
    var p = [];
    if (c.pc) { var a = Object.assign({}, o); if ('address' in a) { var x = a.address.split(',').map(function (s) { return s.trim(); }); a.address = x[0]; a.city = x[1] || ''; a.state = (x[2] || '').replace(/\s*\d{5}.*$/, ''); } p.push(pc('calls/' + c.id, a)); }
    if (c.crm === 'waiting') p.push(call('editCallSummary', c.id, o));
    return Promise.all(p).then(function () { return Promise.all([pcLoad(), crmLoad()]); }).then(function () { C.drawn = ''; draw(); });
  }
  function add(c, l) {
    /* The program normally sends a summary in a few seconds. If the button is faster, it is sent now. */
    var first = c.crm ? Promise.resolve() : call('saveCallSummary', { id: c.id, at: c.at, seconds: c.seconds, phone: c.phone, leadId: l['Lead ID'], address: c.address, name: c.name, who: c.who, consent: c.consent, main: c.main, summary: c.summary, next: c.next, label: c.label, facts: c.facts.map(function (f) { return f.text; }) });
    return first.then(function () { return call('decideCallSummary', c.id, 'add', String(l['Lead ID'])); }).then(function (n) {
      C.crm.forEach(function (x) { if (x.id === c.id) { x.status = 'added'; x.leadId = String(l['Lead ID']); } });
      if (c.pc) pc('calls/' + c.id, { crm: 'added' }).catch(function () {});
      if (n) { var o = lead(l['Lead ID']); if (o) S.cols.forEach(function (k) { if (k in n) o[k] = n[k]; }); S.lc[String(n['Lead ID'])] = Promise.resolve(n); cset('L' + n['Lead ID'], n); if (S.cur && String(S.cur['Lead ID']) === String(n['Lead ID'])) drawLead(n); }
      snd('ok'); toast('Added to the timeline of ' + l.Address); return crmLoad().then(function () { C.drawn = ''; draw(); });
    });
  }
  function del(c) {
    if (!confirm(c.pc ? 'Delete this call, its recording and its transcript? This cannot be undone.' + (c.crm === 'added' ? ' The note on the timeline stays.' : '') : 'Delete this summary?')) return;
    var p = c.crm === 'waiting' ? call('decideCallSummary', c.id, 'delete') : Promise.resolve();
    p.then(function () { return c.pc ? pc('calls/' + c.id + '/delete', {}) : null; }).then(function () { stopSound(); if (C.cur === c.id) C.cur = null; C.menu = false; C.crm = C.crm.filter(function (x) { return x.id !== c.id || x.status === 'added'; }); toast('Deleted'); return pcLoad(); }).then(function () { C.seen = ''; mix(); }).catch(function (e) { toast(e.message, 5000); });
  }
  function wire(el, c, g) {
    $('#clBack').onclick = function () { C.cur = null; stopSound(); draw(); };
    $$('[data-t]', el).forEach(function (b) { b.onclick = function () { play(c, +b.dataset.t); }; });
    $$('[data-l]', el).forEach(function (b) { b.onclick = function () { b.disabled = true; var l = lead(b.dataset.l); change(c, { leadId: String(l['Lead ID']), address: l.Address + ', ' + l.City + ', ' + l.State }); }; });
    if ($('#clPlay')) { $('#clPlay').onclick = function () { if (player && player.id === c.id && !player.a.paused) player.a.pause(); else play(c); }; knob(); }
    $$('canvas', el).forEach(function (v) { v.onclick = function (e) { var r = v.getBoundingClientRect(); play(c, (e.clientX - r.left) / r.width * c.seconds); }; });
    $$('[data-a]', el).forEach(function (b) { b.onclick = function () { var a = b.dataset.a;
      if (a === 'more') { C.menu = !C.menu; one(); return; } C.menu = false;
      if (a === 'edit') { C.edit = true; one(); } else if (a === 'cancel') { C.edit = false; C.drawn = ''; one(); }
      else if (a === 'open') { openLead(g.lead['Lead ID']); one(); }
      else if (a === 'add') { b.disabled = true; add(c, g.lead).catch(function () { b.disabled = false; }); }
      else if (a === 'save') { b.disabled = true; var ad = $('#ceA').value.trim(), o = { address: ad, name: $('#ceN').value.trim(), summary: $('#ceS').value.trim(), next: $('#ceX').value.trim(), label: $('#ceL').value };
        if (ad !== c.address) { var m = match(ad, S.allLeads); o.leadId = m.length === 1 ? String(m[0]['Lead ID']) : ''; }
        change(c, o).then(function () { C.edit = false; C.drawn = ''; draw(); toast('Saved'); }, function (e) { b.disabled = false; toast(e.message, 5000); }); }
      else if (a === 'again') { if (!c.summary || c.status === 'error' || confirm('Write the summary again? Your changes to it are replaced.')) pc('calls/' + c.id + '/retry', {}).then(pcLoad, function (e) { toast(e.message, 5000); }); else one(); }
      else if (a === 'show') { pc('calls/' + c.id + '/show', {}).catch(function (e) { toast(e.message, 5000); }); one(); }
      else if (a === 'del') { one(); del(c); }
    }; });
  }

  /* ---------- player ---------- */
  function play(c, t) {
    if (!player || player.id !== c.id) { stopSound(); var a = new Audio(sound(c.id)); player = { id: c.id, a: a, s: c.seconds }; ['timeupdate', 'play', 'pause', 'seeked'].forEach(function (n) { a.addEventListener(n, tick); }); a.onerror = function () { toast('The recording could not be opened', 5000); stopSound(); }; if (MP.playing) mpPause(); }
    var a2 = player.a; if (t != null) { if (a2.readyState) a2.currentTime = t; else a2.addEventListener('loadedmetadata', function () { a2.currentTime = t; }, { once: true }); }
    a2.play().catch(function () {});
  }
  function stopSound() { if (player) { player.a.pause(); player.a.removeAttribute('src'); player = null; } }
  function here() { return player && player.id === C.cur ? player.a.currentTime : 0; }
  function knob() { var b = $('#clPlay'); if (!b) return; var on = player && player.id === C.cur && !player.a.paused; b.setAttribute('aria-label', on ? 'Pause' : 'Play'); b.innerHTML = on ? '<svg viewBox="0 0 24 24"><path d="M6 4h4v16H6zM14 4h4v16h-4z"/></svg>' : '<svg viewBox="0 0 24 24"><path d="M7 4l13 8-13 8z"/></svg>'; }
  function tick() {
    knob(); if (!$('#clT')) return; var t = here(); $('#clT').textContent = clock(t); waves();
    var now = null; $$('.cl-t [data-t]').forEach(function (b) { if (+b.dataset.t <= t + .15) now = b; }); $$('.cl-t .now').forEach(function (b) { if (b !== now) b.classList.remove('now'); });
    if (now && player && !now.classList.contains('now')) { now.classList.add('now'); var box = $('.cl-t'), y = now.offsetTop - box.offsetTop; if (y < box.scrollTop || y + now.offsetHeight > box.scrollTop + box.clientHeight) box.scrollTop = y - 60; }
  }
  function waves() {
    var p = (C.full[C.cur] || {}).peaks, c = C.list.filter(function (x) { return x.id === C.cur; })[0], at = c && c.seconds ? here() / c.seconds : 0;
    $$('.cl-w canvas').forEach(function (v) {
      var w = v.clientWidth, h = v.clientHeight, r = devicePixelRatio || 1; if (!w) return; v.width = w * r; v.height = h * r; var x = v.getContext('2d'), a = p ? p[v.dataset.k] : [], css = getComputedStyle(v), n = Math.floor(w / 4); x.scale(r, r);
      for (var i = 0; i < n; i++) { var from = Math.floor(i * a.length / n), to = Math.max(from + 1, Math.floor((i + 1) * a.length / n)), m = 0; for (var j = from; j < to; j++) m = Math.max(m, a[j] || 0); var k = Math.max(1.5, m / 100 * h); x.fillStyle = i / n < at ? css.color : css.borderTopColor; x.fillRect(i * 4, (h - k) / 2, 2, k); }
    });
  }
  addEventListener('resize', function () { if (S.view === 'calls') waves(); });

  /* ---------- on the lead page ---------- */
  function mine(L) { var id = String(L['Lead ID']); return C.list.filter(function (c) { if (c.crm === 'added') return false; var g = goes(c); return g.lead && String(g.lead['Lead ID']) === id && (c.summary || ['recording', 'waiting', 'transcript', 'summary'].indexOf(c.status) >= 0); }); }
  function leadPart(L) {
    var el = $('#callSec'), m = mine(L); if (!el) return; var k = JSON.stringify(m); if (el._k === k) return; if (el.querySelector('textarea') && m.length) return; el._k = k; el.hidden = !m.length;
    el.innerHTML = m.map(function (c) { return '<div class="cl-o" data-id0="' + esc(c.id) + '"><h4>Call ' + day(c.at).replace(/^(To|Yes)/, function (x) { return x.toLowerCase(); }) + ', ' + time(c.at) + '</h4>' + (c.summary ? '<p>' + esc(c.summary) + '</p>' + (c.next ? '<p>Next: ' + esc(c.next) + '</p>' : '') + '<div class="cl-ob"><button class="btn sm pri" data-a="add">Add to timeline</button><button class="btn sm" data-a="edit">Edit</button>' + (c.pc ? '<button class="btn sm" data-a="play">Play recording</button>' : '') + '<button class="btn sm" data-a="del">Delete</button></div>' : '<p class="city">' + esc(working(c)) + '.</p>') + '</div>'; }).join('');
    $$('.cl-o', el).forEach(function (o, i) { var c = m[i]; $$('[data-a]', o).forEach(function (b) { b.onclick = function () { var a = b.dataset.a;
      if (a === 'add') { b.disabled = true; add(c, lead(L['Lead ID']) || L).catch(function () { b.disabled = false; }); } else if (a === 'del') del(c);
      else if (a === 'play') { C.cur = c.id; C.drawn = ''; closeLead(); setTimeout(function () { if (S.view !== 'calls') show('calls'); play(c, 0); }, 60); }
      else { var b2 = o.querySelector('.cl-ob'); o.querySelectorAll('p').forEach(function (p) { p.remove(); }); b2.outerHTML = '<div class="form"><label class="full">Summary<textarea rows="4">' + esc(c.summary) + '</textarea></label><label class="full">Next step<textarea rows="2">' + esc(c.next) + '</textarea></label><div class="full"><button class="btn sm pri">Save</button> <button class="btn sm">Cancel</button></div></div>';
        var t = o.querySelectorAll('textarea'), bs = o.querySelectorAll('.form button'), back = function () { el.innerHTML = ''; el._k = ''; leadPart(L); };
        bs[1].onclick = back; bs[0].onclick = function () { bs[0].disabled = true; change(c, { summary: t[0].value.trim(), next: t[1].value.trim() }).then(function () { back(); toast('Saved'); }, function () { bs[0].disabled = false; }); }; }
    }; }); });
  }
  function next(L) { var m = mine(L).filter(function (c) { return c.summary; })[0]; return m ? { t: 'Check the summary of your ' + (day(m.at) === 'Today' ? '' : day(m.at) + ' ') + time(m.at) + ' call.', b: [['Open summary', 'sum']] } : null; }

  /* ---------- in Settings ---------- */
  function settings() {
    var el = $('#recSet'); if (!el) return; var s = C.st;
    el.innerHTML = '<h3>Call recorder</h3><p class="city" style="font-size:13px;line-height:1.5">' + (s ? 'Connected on this computer. ' + (s.transcripts ? 'Transcripts are ready. ' : 'The transcript model is still being downloaded. ') + (s.setup ? esc(s.setup) + '.' : s.summaries === 'ready' ? 'Summaries are ready.' : 'Summaries still have to be set up.') : rec() ? 'The recorder is installed but not open. ' + (startable() ? 'It starts by itself when you press a phone number on a lead.' : 'Open it from the Start menu.') : 'Not connected on this computer. Install the recorder, open it and press <b>Open CRM</b> in its settings.') +
      '</p><p class="city" style="font-size:13px;line-height:1.5">Recordings and transcripts stay on that computer. Only the summary comes here. It goes on the lead by itself when it is sure which house the call was about. If not, it waits until you pick the lead.</p>' + (s && s.summaries !== 'ready' && !s.setup ? '<p><button class="btn pri" id="recSum">Set up summaries</button></p>' : '') + (s && s.update ? '<p>' + (s.updating ? esc(s.updating) + '.' : '<button class="btn pri" id="recUp">Update the recorder to ' + esc(s.update) + '</button> It also updates by itself when you have not been on a call for a few minutes.') + '</p>' : '');
    if ($('#recUp')) $('#recUp').onclick = function () { this.disabled = true; pc('update', {}).then(function (x) { C.st = x; C.seen = ''; mix(); }, function (e) { toast(e.message, 5000); }); };
    if ($('#recSum')) $('#recSum').onclick = setUp;
  }
  /* A phone number was pressed on a lead. Quo calls right away, with one click. When the recorder is closed it is started first.
     Only when it can't be reached at all does the number open in Quo as before. */
  var dialing = 0, waking = false, START = 'quicksell-recorder:start';
  document.addEventListener('click', function (e) {
    var a = e.target.closest && e.target.closest('a[href^="tel:"]'); if (!a || !S.cur || !rec() && !/Win/.test(navigator.platform)) return; var L = S.cur, link = a.getAttribute('href');
    var agent = a.dataset.log === 'Call', num = link.replace('tel:', '') || L['Agent Phone'], who = { phone: num, leadId: String(L['Lead ID']), address: L.Address || '', city: L.City || '', state: L.State || '', name: agent ? L['Agent Name'] || '' : '' };
    e.preventDefault(); callNow(who).then(function (how) { if (how === 'link') location.href = link; });
  }, true);
  /* 'quo' = the recorder is pressing Quo's call button, 'link' = the recorder can't be reached, so the number has to be opened in Quo, 'no' = it said why not. */
  function dial(who) {
    toast('Calling ' + (who.name ? who.name + ', ' : '') + phone(who.phone));
    return pc('dial', who).then(function () { watch(who.phone, 0); return 'quo'; }, function (x) { if (/not open/.test(x.message)) return 'link'; toast(x.message, 6000); return 'no'; });
  }
  /* open: how the panel on Zillow opens the link that starts the recorder. In the CRM itself this page opens it.
     When the answer is 'link', X.why says the reason: 'blocked' by the browser, 'closed', or 'setup' (this browser is not connected to the recorder). */
  function callNow(who, open) {
    if (waking || Date.now() - dialing < 4000) return Promise.resolve('no'); dialing = Date.now(); X.why = '';
    return reach().then(function (s) { return ready(s, who); }, function (e) {
      return barred().then(function (no) {
        if (no || e.setup) { X.why = no ? 'blocked' : 'setup'; if (no) toast('This browser is not allowed to reach the call recorder. Click the icon left of the address, allow apps on this device, then call again.', 12000); return 'link'; }
        X.why = 'closed'; return startable() ? wake(who, open) : 'link';
      });
    });
  }
  /* The recorder's status. A browser that is not connected yet, or has an old connection, is connected first. */
  function reach() {
    if (!rec()) return hello().then(function () { return pc('status'); });
    return pc('status').catch(function (e) { if (/not open/.test(e.message)) throw e; return hello().then(function () { return pc('status'); }); });
  }
  /* The recorder gives its link to a browser that is signed in to the same CRM. The page sends a fingerprint of its key, not the key. */
  function hello() {
    var port = rec().split('-')[0] || '47823', no = function () { var e = new Error('This browser is not connected to the call recorder'); e.setup = true; return e; };
    if (!KEY || !root.crypto || !crypto.subtle) return Promise.reject(no());
    return crypto.subtle.digest('SHA-256', new TextEncoder().encode('qs-recorder:' + KEY)).then(function (b) {
      return fetch('http://127.0.0.1:' + port + '/hello', { headers: { 'X-Token': Array.from(new Uint8Array(b)).map(function (x) { return ('0' + x.toString(16)).slice(-2); }).join('') } });
    }).then(function (r) { if (!r.ok) throw no(); return r.json(); }, function () { throw new Error('The recorder is not open on this computer'); }).then(function (j) {
      if (!/^[a-f0-9]{20,}$/.test(j.token || '')) throw no(); root.REC = port + '-' + j.token; try { localStorage.setItem('qs_rec', root.REC); } catch (e) {}
    });
  }
  function ready(s, who) { note(s); if (s.canDial) return dial(who); pc('expect', who).catch(function () {}); return 'link'; }
  /* The recorder said once that Windows knows its link. The link only starts the program: no number and no token are in it. */
  function note(s) { C.st = s; try { if (s.starts) localStorage.setItem('qs_rec_start', '1'); } catch (e) {} }
  function startable() { try { return localStorage.getItem('qs_rec_start') === '1'; } catch (e) { return false; } }
  /* Edge asks once before a page may reach a program on the computer. Unanswered counts as not allowed. */
  function barred() {
    if (!navigator.permissions) return Promise.resolve(false);
    return Promise.all(['loopback-network', 'local-network-access'].map(function (n) { return navigator.permissions.query({ name: n }).then(function (p) { return p.state; }, function () { return ''; }); })).then(function (x) { x = x.filter(Boolean); return x.length > 0 && x.indexOf('granted') < 0; });
  }
  /* Gives up after 30 seconds, so a call never starts long after the press. */
  function wake(who, open) {
    waking = true; toast('Starting the call recorder. It calls by itself in a few seconds.', 8000);
    if (open) open(); else location.href = START;
    var end = Date.now() + 30000;
    return new Promise(function (done) {
      (function again() {
        setTimeout(function () { reach().then(function (s) { done(ready(s, who)); }, function () { if (Date.now() < end) again(); else { toast('The call recorder did not start. The number is opened in Quo instead.', 8000); done('link'); } }); }, 500);
      })();
    }).then(function (how) { waking = false; dialing = Date.now(); return how; }, function (e) { waking = false; throw e; });
  }
  function watch(num, i) {
    if (i > 55 && i < 60) return; // 60 on: Quo took the press, but it may still not call
    setTimeout(function () { pc('status').then(function (s) { C.st = s; if (s.dial === 'dialing') watch(num, i + 1); else if (s.dial === 'calling') { if (i < 60) toast('Quo is calling ' + phone(num)); if (i < 72) watch(num, Math.max(i, 59) + 1); } else if (s.dial) toast(s.dial, 8000); }, function () {}); }, 800);
  }
  var n = 0; if (!root.SIDE) setInterval(function () { if (document.hidden) return; n++; if (rec() && (S.view === 'calls' && !S.cur ? n % 3 === 0 : n % 12 === 0)) pcLoad(); if (KEY && n % 90 === 0) crmLoad(); }, 1000);
  if (!root.SIDE) setTimeout(function () { if (KEY) { crmLoad(); pcLoad(); } }, 1500);
  root.CALLS = Object.assign(X, { lead: leadPart, next: next, settings: settings, state: C, load: pcLoad, mix: mix, now: callNow, expect: function (who) { return pc('expect', who); } });
})(this);
