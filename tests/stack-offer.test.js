// Run: node tests/stack-offer.test.js   (the Royall stack offer email in index.html; nothing is sent, no internet needed)
var fs = require('fs'), vm = require('vm'), assert = require('assert');
var html = fs.readFileSync(__dirname + '/../index.html', 'utf8');
function cut(from, to) { var a = html.indexOf(from), b = html.indexOf(to, a); assert.ok(a >= 0 && b > a, from); return html.slice(a, b); }
var states = null;
var code = 'var window={};var S={meta:{dscrRate:7.78}},localStorage={getItem:function(k){return k==="qs_buy_states"?STATES():null},setItem:function(){}};function priceOff(l){return false}\n' +
  cut('function esc(v)', 'function toast') + cut('function firstName', '/* ---------- load') +
  cut('function isFresh', '/* ---------- ') + cut('function ptGroup', 'S.f=(function') + cut('function isShortSale', 'try{S.showSS') +
  cut('var RY={', 'var RANKS=') + cut('var CPMT=', '/* one DSCR') + cut('function dscrRate', 'var DSR=') + cut('function rentOf', 'function rentNow') + cut('var CBAL=', 'var CTABS=') +
  cut('function pc(x,d)', 'function tone') + 'var CK={tab:"ry",v:null,id:null};function calcMount(L){CK.id=String(L["Lead ID"]);CK.v=calcDefaults(L)}\n' + cut('var BUY_DEF=', 'function sigHtml') + cut('var OF=', 'function autoBold');
var c = { STATES: function () { return states; }, offM: function (l) { return l.Tier === "O"; }, OFFM: { first: function () { return "Pat"; } } }; vm.createContext(c); vm.runInContext(code, c);
function lead(o) { return Object.assign({ 'Lead ID': 1, Address: '12 Oak St', State: 'OH', 'Agent Name': 'Ann Lee', 'Listing Status': 'Active', Tier: 'Y', Type: 'multi_family', Beds: 7, SqFt: 3752,
  'List Price': 349900, 'Value Est': 349900, 'Rent Est': 4065, 'Repair Est': 37520, Math: JSON.stringify({ tax_mo: 211, ins_mo: 233, hoa_mo: 0 }) }, o || {}); }
function text(h) { return h.replace(/<\/(li|p|ul|ol)>/g, '\n').replace(/<[^>]+>/g, '').replace(/&#39;/g, "'"); }
function mail(L, v) { c.calcMount(L); Object.assign(c.CK.v, v || {}); c.OF.opts = { ry: 1 }; var b = c.offerBody(L); b.text = text(b.html); return b; }

// No mortgage known, default terms: $349,900 = $70,000 at closing + 120 x $777 + the last payment.
var b = mail(lead()), o = c.ryOffer(c.CK.v);
assert.strictEqual(o.cash, 70000); assert.strictEqual(o.carry, 279900); assert.strictEqual(o.pay, 777); assert.strictEqual(o.bal, 279900 - 777 * 120);
assert.strictEqual(o.cash + o.paid + o.bal, 349900, 'what the seller gets adds up to the price');
['Purchase Price: $349,900 (asking price)', 'Cash to Seller at Closing: $70,000', 'Seller Finances: $279,900 at 0% interest', 'Monthly Payment to Seller: $777', 'Final Payment to Seller: $186,660 at the end of 10 years',
  'adds up to $93,240', 'new first mortgage of about $262,400', 'second loan on the property, behind that first one', 'has to agree to it before we close', 'assume there is no mortgage', 'QS Capital, or a partner company'].forEach(function (s) { assert.ok(b.text.indexOf(s) >= 0, s + '\n' + b.text); });
assert.ok(!/royall|stack|morby|approved|\u2014|undefined/i.test(b.text) && !/NaN/.test(b.text), 'the method is not named and no approval is claimed');
assert.strictEqual(b.first, 349900); assert.strictEqual(b.n, 1); assert.strictEqual(b.sum, 'Royall (stack) $349,900');
assert.ok(b.text.indexOf("Together the two loans come to about $542,300, which is more than the purchase price. What's left after your seller's cash and the closing costs goes to the buyer.") >= 0, b.text);
// Loans under the price: the line is left out. A mortgage payoff is named when there is one.
assert.ok(!/Together the two loans/.test(mail(lead(), { ryOwe: 174000, ryCash: 30 }).text)); assert.ok(/left after the mortgage payoff, your seller's cash/.test(mail(lead(), { ryOwe: 100000 }).text));
// A mortgage is paid off at closing and comes out of what the seller finances.
b = mail(lead(), { ryOwe: 100000 }); o = c.ryOffer(c.CK.v);
assert.strictEqual(o.owe + o.cash + o.paid + o.bal, 349900); assert.ok(/Current Mortgage: paid off at closing \(about \$100,000\)/.test(b.text)); assert.ok(!/assume there is no mortgage/.test(b.text));
// With interest the total is more than the price, so the email does not say it equals the price.
b = mail(lead(), { ryCarry: 3 }); assert.ok(/at 3% interest/.test(b.text) && !/the full purchase price/.test(b.text));
// A payment that clears the balance early has no final payment.
b = mail(lead(), { ryPay: 5000 }); assert.ok(/Paid in Full: in 56 months/.test(b.text) && !/Final Payment/.test(b.text), b.text);
// No rent, or nothing left for the seller each month: no stack offer is written, and the window says why.
b = mail(lead({ 'Rent Est': '' })); assert.strictEqual(b.n, 0); assert.ok(/needs a price, the rent/.test(c.ryWarn(lead(), c.CK.v)[0]));
b = mail(lead({ 'Rent Est': 2300 })); assert.strictEqual(b.n, 0);
// Warnings in the window: mortgage not confirmed, debt over the price.
mail(lead()); var w = c.ryWarn(lead(), c.CK.v).join(' '); assert.ok(/Nobody has confirmed what the seller owes/.test(w) && /155% of the price/.test(w), w);
mail(lead(), { ryOwe: 120000 }); assert.ok(!/Nobody has confirmed/.test(c.ryWarn(lead(), c.CK.v).join(' ')));
// All five together, and the other four still write their emails without the forwarding line.
c.calcMount(lead({ 'Est Loan Balance': 100000, 'Est Existing Payment': 900 })); c.OF.opts = { cash: 1, sf: 1, st: 1, hy: 1, ry: 1 }; b = c.offerBody(lead());
assert.strictEqual(b.n, 5); assert.ok(/five options/.test(b.html) && c.offerSubject(lead(), 5) === '12 Oak St | Five Offers');
c.OF.opts = { cash: 1 }; assert.ok(!/forward it/.test(c.offerBody(lead()).html));
// The signature's list of states is checked against the home.
assert.strictEqual(c.sigMiss(lead()), 'Ohio'); assert.strictEqual(c.sigMiss(lead({ State: 'PA' })), ''); states = 'Pennsylvania and Ohio'; assert.strictEqual(c.sigMiss(lead()), '');
console.log('Stack offer: all checks passed');

/* An offer to the owner speaks to the owner (homes sold by the owner and off-market homes, Leo, Dec 27 2026) */
c.calcMount(lead({ 'Est Loan Balance': 100000, 'Est Existing Payment': 900 })); c.OF.opts = { cash: 1, sf: 1, st: 1, hy: 1, ry: 1 };
var own = text(c.offerBody(Object.assign(lead(), { owner: true })).html); if (process.env.SHOW) console.log(own);
assert.ok(!/\b(your|the) seller\b|they pick|forward it/i.test(own), 'the owner is not called "your seller"'); assert.ok(/You pick, I close/.test(own)); assert.ok(/^\s*Hi Pat,/.test(text(c.offerBody(lead({ Tier: 'O' })).html)));
assert.ok(/They pick, I close/.test(text(c.offerBody(lead()).html)), 'an agent still gets the agent wording');
