// The Texas emails checkbox: tier T, or a lead of another type whose id is in tx-leads.json.
// Run: node tests/texas.test.js
const fs=require('fs'),assert=require('assert');
const html=fs.readFileSync(__dirname+'/../index.html','utf8');
const m=html.match(/function fitsTX\(l\)\{[^\n]*\}/);
assert(m,'fitsTX is in the page');
const fitsTX=new Function('TX_LEADS',m[0]+';return fitsTX')({4248191537:1});
assert(fitsTX({Tier:'T'})&&fitsTX({Tier:'E','Lead ID':4248191537})&&!fitsTX({Tier:'E','Lead ID':1,State:'TX'}));
const j=JSON.parse(fs.readFileSync(__dirname+'/../tx-leads.json','utf8'));
assert(Array.isArray(j.ids)&&j.ids.every(Number.isInteger)&&Date.parse(j.at)&&j.homes>=0);
assert(/tx:false/.test(html)&&html.includes("chk('ftx',f.tx,")&&html.includes("$('#ftx').onchange")&&html.includes("if(f.tx&&!fitsTX(l))return false")&&html.includes("T:'Texas email listing'"));

// The best lists: read homes within 15% of asking, "close" adds 15% to 25% and unread estimates, ruled out homes never show, best on top.
const a=html.indexOf('var TB={'),b=html.indexOf("try{fetch('tx-best.json"),c=html.indexOf('function txWhole('),d=html.indexOf('function txLine(');
assert(a>0&&b>a&&c>b&&d>c,'the best list functions are in the page');
const p=new Function('fitsTX','RL','COC_MIN_PRICE',html.slice(a,b)+html.slice(c,d)+';return {TB,fitsTB,txRank}')(()=>true,{near:{1:75000,2:70000,9:200000}},75000);
p.TB.leads={1:{c:90000,k:1},2:{c:80000,k:1},3:{c:99000,k:0},4:{c:80000,k:0},5:{c:70000,k:1}};p.TB.noRent={2:1};
const L=(id,price)=>({'Lead ID':id,'List Price':price||100000}),ids=k=>[1,2,3,4,5,9].map(i=>L(i)).filter(l=>p.fitsTB(l,k)).sort((x,y)=>p.txRank(y,k)-p.txRank(x,k)).map(l=>l['Lead ID']).join();
assert.equal(ids('w'),'1');assert.equal(ids('wc'),'1,2,3');assert.equal(ids('d'),'9,1');
assert(p.fitsTB(L(2,94000),'w'),'a price cut brings a home in');
assert(!p.fitsTB(Object.assign(L(1),{'Listing Status':'Off Market'}),'w'));
const t=JSON.parse(fs.readFileSync(__dirname+'/../tx-best.json','utf8'));
assert(Object.values(t.leads).every(x=>x.c>0&&x.a>x.c&&x.r>=0)&&Array.isArray(t.noRent)&&!/agent|phone|@/i.test(JSON.stringify(t)),'numbers only, this repository is public');

// Only homes near 5% cash on cash may show (tx-leads.json keep); a kept home that loaded before the list comes back, the rest never do.
const k=html.slice(html.indexOf('var TX_KEEP='),html.indexOf('function dropGone('));
const g=new Function('GONE',k+';return {TX_KEEP,isGone}')({7:1});
assert(g.isGone({Tier:'T','Lead ID':1})&&!g.isGone({Tier:'E','Lead ID':1})&&g.isGone({Tier:'E','Lead ID':7}));
g.TX_KEEP[1]=1;assert(!g.isGone({Tier:'T','Lead ID':1}));
assert(Array.isArray(j.keep)&&j.keep.length===j.homes&&html.includes('TX_HELD.filter(function(l){return !isGone(l)})'));
console.log('texas: ok');
