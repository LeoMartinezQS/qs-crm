/* The daily follow-up list (Leo, Dec 28 2026: "flag every lead every day that hasn't responded to my questions and still hasn't and a lead that
   I haven't provided a dispo for", "the Starred Leads has to be one of them and maybe have their own section").
   A lead is flagged again every day until the agent answers, or it gets a next date, or it is passed. One function (judge) decides, from the
   lead's own timeline, so the Follow-ups page, the dashboard and the lead's "Next step" never disagree.
   The timelines of all leads come in one go from the backend (apps-script/CRM-backend-flags.gs, leadTalk). */
(function (root) {
  var SKIPPED = 'They did not answer my question';
  var OVER = ['Dead', 'Closed', 'Under Contract'], LOOKED = ['Lead Checked', 'Lead Calculated'];
  /* A text that waits for an answer: a question, or a request without a question mark */
  function asks(s) { return /\?|\b(let me know|any updates?|(could|can|would) you|send me|i(?:'d| would)? (?:just )?need|i sent (?:you )?(?:my|the|an) offer|offer sent)\b/i.test(s); }
  /* One line of the timeline: who spoke, and what. null = nobody spoke (a status, an amount typed on the lead). */
  function line(r) {
    var at = +r[0], t = r[1], s = String(r[2] || ''), m;
    if (t === 'Text') {
      if (/^Quo text received/.test(s)) return { at: at, who: 'in', how: 'text', say: s.replace(/^[^:]*:\s*/, '') };
      m = /^(?:Quo text|Text) sent to [^:]*:\s*/.exec(s); if (!m) return null;
      s = s.slice(m[0].length); return { at: at, who: 'out', how: 'text', say: s, ask: asks(s) };
    }
    if (t === 'Email') {
      m = /^(?:Reply to your offer from|Email received from) ([^:]+):/.exec(s); if (m) return /mailer-daemon|postmaster/i.test(m[1]) ? { at: at, who: 'bounce' } : { at: at, who: 'in', how: 'email', say: '' };
      return /^Email sent to /.test(s) ? { at: at, who: 'out', how: 'email', say: '' } : null;
    }
    if (t === 'Offer') return /^Offer set to /.test(s) ? null : { at: at, who: 'out', how: 'offer', say: '', ask: true };
    if (t === 'Call' || t === 'Note' && /^Call summary, /.test(s)) { m = /answered, (\d+)m/.exec(s); return { at: at, who: 'call', talked: t === 'Note' || !!m && +m[1] > 0 }; }
    if (t === 'Follow up') return { at: at, who: 'date' };
    return t === 'Note' && s.indexOf(SKIPPED) === 0 ? { at: at, who: 'skip' } : null;
  }
  /* rows = [[ms, type, words], ...] in any order */
  function read(rows) {
    var o = { asked: 0 }, x = (rows || []).map(line).filter(Boolean).sort(function (a, b) { return b.at - a.at; });
    x.forEach(function (e) { if (!o[e.who]) o[e.who] = e; if (e.talked && !o.talk) o.talk = e; });
    /* They wrote, but not about the question: the question before it still waits */
    var from = o.in && !(o.skip && o.skip.at > o.in.at) ? o.in.at : 0;
    x.forEach(function (e) {
      if (!e.ask || e.how === 'offer' && o.bounce && e.at < o.bounce.at) return; /* that offer never arrived */
      if (!o.last) o.last = e; if (e.at > from) { if (!o.ask) o.ask = e; o.since = e; o.asked++; }
    });
    return o;
  }
  /* l = the lead, day(ms) = that moment's date, x = {today, now, queued: a text or an offer is scheduled}
     A question gets the rest of the day and at least 16 hours to be answered.
     Gives null (nothing to do) or {k: 'ask' | 'dispo' | 'open', why, say, mine, days}
       ask    he asked or sent an offer, and there is no answer
       dispo  something happened and nothing was decided: no next date, not passed
       open   he only looked at it or did the numbers */
  function judge(l, rows, day, x) {
    var st = l.Status || 'New', t = read(rows), date = l['Follow Up'] || '', any = t.in || t.out || t.call;
    if (OVER.indexOf(st) >= 0) return null;
    function ago(e) { return Math.round((Date.parse(x.today) - Date.parse(day(e.at))) / 864e5); }
    var turn = t.in && t.in.at > Math.max(t.out ? t.out.at : 0, t.call ? t.call.at : 0, t.skip ? t.skip.at : 0);
    /* A date that is still to come keeps a lead quiet, unless they wrote after it was set */
    if (date > x.today && !(turn && t.date && t.in.at > t.date.at)) return null;
    var due = date && date <= x.today || st === 'Follow Up' && !date, r;
    if (turn) r = { k: 'dispo', why: 'back', e: t.in, say: t.in.say, mine: t.last && t.last.at < t.in.at && t.last.how === 'text' ? t.last.say : '' };
    else if (x.queued) return null;
    else if (t.bounce && t.bounce.at > (t.out ? t.out.at : 0)) r = { k: 'dispo', why: 'bounce', e: t.bounce };
    else if (t.ask && !(t.talk && t.talk.at > t.ask.at)) { if (!due && (ago(t.ask) < 1 || x.now - t.ask.at < 16 * 36e5)) return null; r = { k: 'ask', why: t.ask.how, e: t.ask, say: t.ask.say, since: t.since, asked: t.asked }; }
    else if (due) r = { k: 'dispo', why: 'due' };
    else if (t.call && t.call.at > (t.out ? t.out.at : 0)) r = { k: 'dispo', why: t.call.talked ? 'talk' : 'call', e: t.call };
    else if (any || LOOKED.concat('New').indexOf(st) < 0) r = { k: 'dispo', why: 'none', e: t.out || t.in || t.call };
    else if (LOOKED.indexOf(st) >= 0) return { k: 'open', why: st === 'Lead Calculated' ? 'numbers' : 'looked', days: 0 };
    else return null;
    if (due && date) r.due = date;
    r.days = r.why === 'due' && date ? Math.round((Date.parse(x.today) - Date.parse(date)) / 864e5) : r.since ? ago(r.since) : r.e ? ago(r.e) : 0;
    return r;
  }
  var X = { read: read, judge: judge, SKIPPED: SKIPPED };
  if (typeof module !== 'undefined' && module.exports) { module.exports = X; return; }
  root.FLAGS = X;

  var talk = null, asked = 0, off = false, DAYS = {}, tab = 'star', memo = null, more = 40, did = 0;
  try { tab = localStorage.getItem('qs_fu_tab') || tab; } catch (e) {}
  function idOf(l) { return String(l['Lead ID']); }
  function day(ms) { var h = Math.floor(ms / 36e5); return DAYS[h] || (DAYS[h] = new Date(ms).toLocaleDateString('en-CA', { timeZone: 'Africa/Cairo' })); }
  function queued() {
    var q = {}; (window.TEXTS && TEXTS.sched ? TEXTS.sched.list : []).concat(OS.list).forEach(function (r) { if (r.status === 'scheduled' && !r.test) q[r.lead_id] = 1; }); return q;
  }
  function of(l, q) { return judge(l, talk[idOf(l)], day, { today: S.today, now: Date.now(), queued: (q || queued())[idOf(l)] }); }
  /* Everything that is flagged: {star, ask, dispo, open, all}. The longest wait first, a star before that. */
  function lists() {
    if (memo) return memo;
    var q = queued(), o = { star: [], ask: [], dispo: [], open: [], all: [] }, seen = {}, F = {};
    var rank = { back: 0, bounce: 1, due: 2, offer: 3 };
    /* out: the normal lead list hides it (an old short sale). It still counts once he has contacted them, or starred it. */
    function add(l, out) {
      var id = idOf(l); if (seen[id]) return; seen[id] = 1; var f = of(l, q), s = STARS.is(l); if (out && !s && (!f || f.k === 'open')) return; if (f) F[id] = f;
      if (s && OVER.indexOf(l.Status) < 0) o.star.push(l);
      if (f) o[f.k].push(l); if (f && f.k !== 'open' || s && f) o.all.push(l);
    }
    S.leads.forEach(function (l) { add(l); }); S.allLeads.forEach(function (l) { add(l, true); });
    function sort(a, b) {
      var x = F[idOf(a)], y = F[idOf(b)]; if (!x || !y) return (y ? 1 : 0) - (x ? 1 : 0); if ((x.k === 'open') !== (y.k === 'open')) return x.k === 'open' ? 1 : -1;
      var i = x.why in rank ? rank[x.why] : 4, j = y.why in rank ? rank[y.why] : 4; return i - j || STARS.is(b) - STARS.is(a) || y.days - x.days;
    }
    Object.keys(o).forEach(function (k) { o[k].sort(sort); }); o.F = F;
    memo = o; setTimeout(function () { memo = null; }, 0); return o;
  }
  function d0(ms) { var d = day(ms); return d === S.today ? 'today' : dayName(d); }
  /* What stands on the tag */
  function why(l, f) {
    if (!f) return l['Follow Up'] > S.today ? 'Next date ' + dayName(l['Follow Up']) : OVER.indexOf(l.Status) >= 0 ? l.Status : 'Waiting for them';
    var who = offM(l) ? 'owner' : 'agent', n = f.days, wait = n === 1 ? '1 day' : n + ' days';
    if (f.k === 'ask') return (f.why === 'offer' ? 'No answer to your offer' : 'No answer') + (n > 0 ? ', ' + wait : '');
    if (f.why === 'due') return !f.due ? 'Marked Follow Up, no date' : f.due < S.today ? 'Follow-up was due ' + dayName(f.due) : 'Follow-up is due today';
    return { back: 'The ' + who + ' wrote back ' + (f.e ? d0(f.e.at) : ''), bounce: 'The offer email did not arrive', talk: 'You talked ' + (f.e ? d0(f.e.at) : '') + ', no dispo', call: 'You called ' + (f.e ? d0(f.e.at) : '') + ', no dispo', none: l.Status + ', no next date', numbers: 'Numbers done, not decided', looked: 'Looked at, not decided' }[f.why];
  }
  function cut(s, n) { s = String(s || '').replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n).replace(/\s\S*$/, '') + '...' : s; }
  function words(f) {
    if (!f) return '';
    if (f.k === 'ask') return (f.say ? '<div class="city">You asked: ' + esc(cut(f.say, 120)) + '</div>' : '') + (f.asked > 1 ? '<div class="city">Asked ' + f.asked + ' times since ' + d0(f.since.at) + '</div>' : '') + (f.due ? '<div class="city">Follow-up was due ' + dayName(f.due) + '</div>' : '');
    return (f.mine ? '<div class="city">You asked: ' + esc(cut(f.mine, 90)) + '</div>' : '') + (f.why === 'back' ? '<div class="fl-in">' + (f.say ? 'They said: ' + esc(cut(f.say, 160)) : 'By email. Open the lead to read it.') + '</div>' : '');
  }
  function row(l, F) {
    var id = idOf(l), f = F[id], ph = leadPhone(l), g = f && root.gone(l), col = !f ? '' : f.k === 'open' ? '' : f.why === 'back' ? ' new' : f.k === 'ask' && f.days < 3 || f.why === 'none' ? ' warn' : ' bad';
    var b = function (k, t, tip) { return '<button class="btn sm" data-fl="' + k + '"' + (tip ? ' title="' + tip + '"' : '') + '>' + t + '</button>'; };
    return '<div class="row fl" data-id="' + esc(id) + '" tabindex="0" role="button"><div><div class="addr">' + STARS.button(l) + esc(l.Address) + '</div><div class="city">' + esc(l.City) + ', ' + esc(l.State) + (l['List Price'] ? ' &nbsp;' + money(l['List Price']) : '') + '</div><div class="city">' + (offM(l) ? 'Owner' : esc(l['Agent Name'])) + ' ' + esc(String((offM(l) ? l['Extra Phones'] : l['Agent Phone']) || '').split(',')[0]) + '</div></div>' +
      '<div class="td-w"><span class="tag' + col + '">' + esc(why(l, f)) + '</span>' + words(f) + (g ? '<div class="city">' + esc(g.charAt(0).toUpperCase() + g.slice(1)) + '</div>' : '') + '</div>' +
      '<div class="fl-b"><div>' + (ph ? b('text', f && f.k === 'ask' && f.why !== 'offer' ? 'Text again' : 'Text') + '<a class="btn sm" data-fl="call" href="tel:' + ph + '">Call</a>' : '') + b('pass', 'Pass', 'Marks the lead Dead. You can undo it.') + (f && f.why === 'back' && f.mine ? b('skip', 'Did not answer my question', 'Puts it back under Did not answer') : '') + '</div>' +
      '<div><span class="city">Next date</span>' + b('1', 'Tomorrow') + b('3', '3 days') + b('7', '1 week') + '</div></div></div>';
  }
  function wire(el, redraw) {
    $$('.row.fl', el).forEach(function (r) {
      var id = r.dataset.id, l = S.allLeads.find(function (x) { return idOf(x) === id; });
      r.onclick = function (e) { if (!e.target.closest('a,button')) openLead(id); };
      r.onkeydown = function (e) { if (e.target !== r) e.stopPropagation(); }; /* Enter on a button is not Enter on the row */
      $$('[data-fl]', r).forEach(function (b) { b.onclick = function (e) {
        e.stopPropagation(); var k = b.dataset.fl;
        if (k === 'call' || Date.now() - did < 600) return; /* a double press never lands on the lead that moved up */
        if (k === 'text') { b.disabled = true; fetchLead(id, true).then(function (L) { b.disabled = false; openText(L); }, function () { b.disabled = false; toast('The lead did not load. Try again.'); }); return; }
        var was = { Status: l.Status || 'New', 'Follow Up': l['Follow Up'] || '' }, set = k === 'skip' ? null : k === 'pass' ? { Status: 'Dead', 'Follow Up': '' } : { 'Follow Up': addDays(+k) };
        did = Date.now(); r.classList.add('fl-go'); $$('button', r).forEach(function (x) { x.disabled = true; });
        save(id, set).then(function () { snd('ok'); if (k === 'skip') toast('Back under Did not answer'); else undo(id, was, k === 'pass' ? 'Passed on ' + l.Address : l.Address + ' comes back ' + dayName(set['Follow Up'])); })
          .catch(function () { r.classList.remove('fl-go'); $$('button', r).forEach(function (x) { x.disabled = false; }); });
      }; });
    });
  }
  function save(id, set) {
    return (set ? call('updateLead', id, set) : call('addActivity', id, 'Note', SKIPPED, '')).then(function (n) { S.lc[id] = Promise.resolve(n); cset('L' + id, n); did = Date.now(); syncLocal(n); });
  }
  function undo(id, was, words) {
    toast(words, 8000); var t = $('#toast'), b = document.createElement('button'); b.className = 'fl-u'; b.textContent = 'Undo'; t.appendChild(b);
    b.onclick = function () { b.disabled = true; save(id, was).then(function () { toast('Put back'); }, function () {}); };
  }
  var NAMES = [['star', 'Starred'], ['ask', 'Did not answer'], ['dispo', 'No dispo yet'], ['open', 'Looked at, not decided'], ['next', 'Coming up']];
  var ABOUT = { star: 'Every home you starred, with where it stands. The ones that need you are first.', ask: 'You asked a question or sent an offer and nobody answered. They come back every day until they answer, you set a next date, or you pass.',
    dispo: 'You talked, or they wrote back, and nothing was decided. Set a next date or pass.', open: 'You opened these or did the numbers, and then did nothing. Contact them or pass.', next: 'These stay quiet until their date, unless the agent writes first.' };
  var NONE = { star: 'No starred homes. Tap the star next to an address to add one.', ask: 'Everyone has answered you.', dispo: 'Every lead you worked has a next step.', open: 'Nothing here.', next: 'No dates set.' };
  X.page = function (el) {
    if (!talk) return false;
    var o = lists(), next = S.leads.filter(function (l) { return l['Follow Up'] > S.today && OVER.indexOf(l.Status) < 0; }).sort(function (a, b) { return a['Follow Up'] < b['Follow Up'] ? -1 : 1; }), L = Object.assign({ next: next }, o);
    if (!L[tab]) tab = 'star'; var a = L[tab];
    el.innerHTML = '<h2>Follow-ups</h2><div class="fl-t" role="tablist">' + NAMES.map(function (n) { return '<button role="tab" data-ft="' + n[0] + '" aria-selected="' + (n[0] === tab) + '">' + n[1] + '<b>' + L[n[0]].length.toLocaleString() + '</b></button>'; }).join('') + '</div><p class="sub">' + ABOUT[tab] + '</p>' +
      (a.length ? '<div class="fu-list">' + a.slice(0, more).map(function (l) { return row(l, o.F); }).join('') + '</div>' + (a.length > more ? '<button class="btn sm qall" id="flMore">Show all ' + a.length.toLocaleString() + '</button>' : '') : '<div class="empty">' + NONE[tab] + '</div>');
    $$('[data-ft]', el).forEach(function (b) { b.onclick = function () { X.go(b.dataset.ft); }; });
    if ($('#flMore')) $('#flMore').onclick = function () { more = 1e6; X.page(el); };
    wire(el); return true;
  };
  X.go = function (k) { tab = k; more = 40; try { localStorage.setItem('qs_fu_tab', k); } catch (e) {} if (S.view === 'fu') renderFU($('#v-fu')); else show('fu'); };
  /* The dashboard: how many of each, and the six that need him most */
  X.dash = function () {
    if (!talk) return ''; var o = lists(), n = function (k, one, many) { return o[k].length ? '<button class="btn sm" data-ft="' + k + '">' + o[k].length.toLocaleString() + ' ' + (o[k].length === 1 ? one : many) + '</button>' : ''; };
    return '<div class="card"><h3>Finish these first</h3>' + (o.all.length ? '<div class="fl-n">' + n('star', 'starred', 'starred') + n('ask', 'did not answer', 'did not answer') + n('dispo', 'has no dispo yet', 'have no dispo yet') + '</div><div class="fu-list">' + o.all.slice(0, 6).map(function (l) { return row(l, o.F); }).join('') + '</div>' : '<div class="empty">Nothing is waiting on you. Start a new lead below.</div>') + '</div>';
  };
  X.wireDash = function (el) { $$('.fl-n [data-ft]', el).forEach(function (b) { b.onclick = function () { X.go(b.dataset.ft); }; }); wire(el); };
  X.ready = function () { return !!talk; };
  X.count = function () { var o = lists(); return o.all.filter(function (l) { return o.F[idOf(l)].k !== 'open'; }).length; };
  /* The lead page's "Next step", for a question or an offer that got no answer */
  X.next = function (L, call, days) {
    if (!talk || !L.activity) return null; take(L); var f = of(L); if (!f || f.k !== 'ask') return null;
    return { t: (f.why === 'offer' ? 'Your offer of ' + d0(f.e.at) + ' has no answer' : 'They have not answered what you asked ' + d0(f.since.at)) + (root.gone(L) ? ', and ' + root.gone(L) : '') + '. ' + (call.length ? 'Call or text again' : 'Write again') + ', set the next date, or pass.', b: call.concat(days, [['Pass', 'dead']]) };
  };
  /* A lead that was just changed here comes with its whole timeline */
  function take(n) { if (talk && n && n.activity) { talk[idOf(n)] = n.activity.map(function (a) { return [a.at, a.type, a.details]; }); memo = null; } }
  X.take = take;
  function load() {
    if (off || !KEY || Date.now() - asked < 60000) return; asked = Date.now();
    callQ('leadTalk').then(function (t) { talk = t || {}; memo = null; cset('talk', talk); renderShell(); render(); }, function (e) { if (/unknown (action|function)/i.test(String(e && e.message))) off = true; });
  }
  if (root.SIDE || root.ZL || root.TEAM) return;
  X.load = load;
  cget('talk').then(function (t) { if (t && !talk) { talk = t; if (S.leads.length) { renderShell(); render(); } } });
  setTimeout(load, 1500); setInterval(function () { if (document.visibilityState === 'visible') load(); }, 300000);
  document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'visible' && Date.now() - asked > 300000) load(); });
  document.addEventListener('qs-stars', function () { memo = null; if ((S.view === 'fu' || S.view === 'dash') && talk && S.leads.length) softRender(); });
})(typeof window !== 'undefined' ? window : this);
