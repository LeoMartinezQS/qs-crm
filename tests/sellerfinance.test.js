// The Seller finance checkbox: tier S, or a lead of another type whose reason says the seller offers terms.
// Run: node tests/sellerfinance.test.js
const fs=require('fs'),assert=require('assert');
const html=fs.readFileSync(__dirname+'/../index.html','utf8');
const m=html.match(/function fitsSF\(l\)\{[^\n]*\}/);
assert(m,'fitsSF is in the page');
const SF_LEADS={4248191537:1};
const fitsSF=new Function('SF_LEADS',m[0]+';return fitsSF')(SF_LEADS);
assert(fitsSF({Tier:'R','Lead ID':4248191537})&&!fitsSF({Tier:'R','Lead ID':1}));
const ids=JSON.parse(fs.readFileSync(__dirname+'/../sf-leads.json','utf8')).ids;
assert(Array.isArray(ids)&&ids.length&&ids.every(Number.isInteger));
assert(fitsSF({Tier:'S'}));
assert(fitsSF({Tier:'R',Reason:'Rob\'s buy box. Seller offers land contract: "Land contract available"'}));
assert(!fitsSF({Tier:'R',Reason:'Rob\'s buy box. Not interested in any owner financing.'}));
assert(!fitsSF({Tier:'A'}));
assert(/sf:false/.test(html)&&/id="'\+id\+'"/.test(html)&&html.includes("chk('fsf',f.sf,")&&html.includes("$('#fsf').onchange")&&html.includes("if(f.sf&&!fitsSF(l))return false"));
console.log('sellerfinance: ok');
