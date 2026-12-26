// Runs the real Zillow autofill script on a small copy of Zillow's form.
// Run: node tests/zillow-autofill.test.js
const { chromium } = require('playwright'), fs = require('fs'), path = require('path'), assert = require('assert');
const src = fs.readFileSync(path.join(__dirname, '..', 'zillow-autofill.user.js'), 'utf8');
const page$ = (list, readyAfter) => `<form><input role="combobox" id="a"></form><div id="l"></div>
<label for="e">Email address</label><input type="text" id="e"><button type="button" id="c">Continue</button><script>
window.pressed=0;var a=document.getElementById('a'),l=document.getElementById('l');
document.getElementById('c').onclick=function(){window.pressed++};
setTimeout(function(){a.value='';a.addEventListener('input',function(){l.innerHTML='';if(!a.value)return;setTimeout(function(){
 l.innerHTML=${JSON.stringify(list)}.map(function(x){return '<div role="option">'+x+'</div>'}).join('');
 [].forEach.call(l.children,function(o){o.onclick=function(){a.value=window.picked=o.textContent;l.innerHTML=''}})},200)})},${readyAfter});</script>`;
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
  const b = await chromium.launch();
  for (const [name, addr, list, late, expect] of cases) {
    const p = await b.newPage();
    await p.route('**/*', r => r.fulfill({ contentType: 'text/html', body: page$(list, late) }));
    await p.goto('https://www.zillow.com/rental-manager/price-my-rental/#qsaddr=' + encodeURIComponent(addr) + '&qsemail=' + encodeURIComponent('test@example.com'));
    await p.evaluate(src);
    if (expect) await p.waitForFunction('window.pressed===1', null, { timeout: 15000 });
    else await p.waitForFunction(() => /Pick it yourself/.test((document.getElementById('qs-note') || {}).textContent), null, { timeout: 25000 });
    const r = await p.evaluate(() => ({ picked: window.picked, pressed: window.pressed, email: document.getElementById('e').value }));
    assert.strictEqual(r.picked, expect, name);
    assert.strictEqual(r.pressed, expect ? 1 : 0, name);
    if (expect) assert.strictEqual(r.email, 'test@example.com', name);
    console.log('ok', name); await p.close();
  }
  await b.close();
})().catch(e => { console.error(e); process.exit(1); });
