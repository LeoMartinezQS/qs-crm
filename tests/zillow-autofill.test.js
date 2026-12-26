// Runs the real Zillow autofill script on a small stand-in for Zillow's form (no browser needed).
// Run: node tests/zillow-autofill.test.js
const fs = require('fs'), path = require('path'), vm = require('vm'), assert = require('assert');
const src = fs.readFileSync(process.argv[2] || path.join(__dirname, '..', 'zillow-autofill.user.js'), 'utf8');

function page(addr, list, readyAfter) {
  class El {
    constructor(text) { this._v = ''; this.text = text || ''; this.on = {}; this.offsetParent = {}; this.style = {}; }
    get value() { return this._v; } set value(v) { this._v = v; }
    get textContent() { return this.text; } set textContent(t) { this.text = t; }
    focus() {} remove() {} getAttribute() { return null; }
    click() { if (this.on.click) this.on.click(); }
    dispatchEvent(e) { if (this.on[e.type]) this.on[e.type](); }
  }
  const S = { pressed: 0, picked: undefined, note: null }, box = new El(), email = new El(), go = new El('Continue');
  email.labels = [new El('Email address')];
  let opts = [];
  go.on.click = () => S.pressed++;
  const start = () => {           // Zillow's page has started: typed text is wiped, and only now is typing heard
    box.value = '';
    box.on.input = () => {
      opts = []; if (!box.value) return;
      setTimeout(() => { opts = list.map(t => { const o = new El(t); o.on.click = () => { S.picked = box.value = t; opts = []; }; return o; }); }, 200);
    };
  };
  if (readyAfter) setTimeout(start, readyAfter); else start();
  const document = {
    body: { appendChild: n => { S.note = n; } }, createElement: () => new El(), getElementById: () => S.note,
    querySelectorAll: q => /combobox/.test(q) ? [box] : /option/.test(q) ? opts : /type="text"/.test(q) ? [box, email] : q === 'button' ? [go] : []
  };
  class Ev { constructor(type) { this.type = type; } }
  vm.runInNewContext(src, { document, setTimeout, Date, URLSearchParams, HTMLInputElement: El, HTMLTextAreaElement: El, Event: Ev, KeyboardEvent: Ev,
    history: { replaceState() {} }, location: { pathname: '/', search: '', hash: '#qsaddr=' + encodeURIComponent(addr) + '&qsemail=' + encodeURIComponent('test@example.com') } });
  return { S, email };
}
const HOME = '3271 W 32nd St, Cleveland, OH 44109';
const cases = [
  ['page ready at once', HOME, [HOME], 0, HOME],
  ['page starts late and wipes the first typing', HOME, [HOME], 1500, HOME],
  ['street type written differently', '12 Main Street, Dayton, OH 45402', ['12 Main St, Dayton, OH 45402'], 0, '12 Main St, Dayton, OH 45402'],
  ['right home is second', HOME, ['3271 W 33rd St, Cleveland, OH 44109', HOME], 0, HOME],
  ['the unit that was asked for', '5 Oak Ave APT 2, Akron, OH 44301', ['5 Oak Ave APT 1, Akron, OH 44301', '5 Oak Ave APT 2, Akron, OH 44301'], 0, '5 Oak Ave APT 2, Akron, OH 44301'],
  ['only wrong homes: picks nothing', HOME, ['3271 W 32nd St, Erie, PA 16506', '327 W 32nd St, Cleveland, OH 44109'], 0, undefined],
];
(async () => {
  for (const [name, addr, list, late, expect] of cases) {
    const { S, email } = page(addr, list, late), end = Date.now() + 15000;
    const done = () => S.pressed || (S.note && /yourself/.test(S.note.textContent));
    while (!done() && Date.now() < end) await new Promise(r => setTimeout(r, 50));
    assert.strictEqual(S.picked, expect, name);
    assert.strictEqual(S.pressed, expect ? 1 : 0, name);
    if (expect) assert.strictEqual(email.value, 'test@example.com', name);
    console.log('ok', name);
  }
  process.exit(0);
})().catch(e => { console.error(e.message); process.exit(1); });
