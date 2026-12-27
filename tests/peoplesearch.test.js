// Run: node tests/peoplesearch.test.js
/* Owners' numbers come from free public records and open data only (Leo, Dec 26 2026). No people-search or background-check site is opened, linked, embedded or
   asked anywhere in the CRM, and the browser add-on that read them is gone. This looks through every file, so that none of it comes back by accident. */
const assert = require('assert'), fs = require('fs'), path = require('path'), root = path.join(__dirname, '..');
const SITES = /cyber\s?background|true\s?people\s?search|fast\s?people\s?search|thatsthem|spokeo|whitepages|beenverified|truth\s?finder|instant\s?checkmate|intelius|people\s?finders|people\s?looker|us\s?search\.com|radaris|nuwber|clustrmaps|smart\s?background|search\s?people\s?free|family\s?tree\s?now|people\s?smart|zaba\s?search|any\s?who\.com|cocofinder|veripages|unmask\.com/i;
const PARTS = /qslead|qs_sk_seen|link_(cbc|tps|fps|thatsthem|kin|mail)\b|owner-phones|veriphone|savePhones|setVerdict|phonesForDnc|pfBoth|data-pfv/i;      // the add-on, its links and what it saved
const SKIP = new Set(['.git', 'node_modules', 'vendor', '__pycache__', '.pytest_cache']), here = path.basename(__filename);
const files = []; (function walk(d) { fs.readdirSync(d, { withFileTypes: true }).forEach(f => { if (SKIP.has(f.name)) return; const p = path.join(d, f.name); if (f.isDirectory()) walk(p); else if (/\.(js|html|css|gs|py|json|md|yml|yaml|toml|txt|iss|bat|ps1|cs|csproj|xaml)$/i.test(f.name) && f.name !== here) files.push(p); }); })(root);
assert(files.length > 80, 'looked at too little: ' + files.length);
/* The owner script is told which old names it must not answer to, and the update guide names the old settings. */
const MAY = { 'tests/phonefinder.test.js': /savePhones|setVerdict|phonesForDnc/g, 'apps-script/README.md': /VERIPHONE/g };
const bad = []; files.forEach(p => { const r = path.relative(root, p).split(path.sep).join('/'); let t = fs.readFileSync(p, 'utf8'); if (MAY[r]) t = t.replace(MAY[r], ''); [SITES, PARTS].forEach(re => { const m = re.exec(t); if (m) bad.push(r + ': ' + m[0]); }); });
assert.deepStrictEqual(bad, [], 'people-search parts are back');

/* What the page may open: the button asks only the program on this computer, and a found number is a link to call, not to another site. The two listing services
   are the proof for homes that the owner sells alone: their own help pages on how a buyer gets to the owner. */
const page = fs.readFileSync(path.join(root, 'skiptrace.js'), 'utf8'), hosts = [...new Set((page.match(/https?:\/\/[a-z0-9.-]+/gi) || []).map(u => u.toLowerCase()))].sort();
assert.deepStrictEqual(hosts, ['http://127.0.0.1', 'https://github.com', 'https://publicrecords.netronline.com', 'https://support.homecoin.com', 'https://telemarketing.donotcall.gov', 'https://www.beycome.com']);
assert(!/window\.open|<iframe/i.test(page), 'nothing opens another window or puts another site in this one');

/* Every source of the program is free and says so. */
const S = JSON.parse(fs.readFileSync(path.join(root, 'skiptrace/data/sources.json'))), L = JSON.parse(fs.readFileSync(path.join(root, 'skiptrace/data/layers.json')));
assert(S.length > 20 && S.concat(L).every(x => x.cost === 'free'), 'a source without "cost": "free"');

/* The page's own script must be readable by a browser. */
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8'); (html.match(/<script>[\s\S]*?<\/script>/g) || []).forEach(s => new (require('vm').Script)(s.slice(8, -9)));
console.log('people-search: none in ' + files.length + ' files');
