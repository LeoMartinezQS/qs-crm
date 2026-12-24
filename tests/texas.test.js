// The Texas emails checkbox: tier T, or a lead of another type whose id is in tx-leads.json.
// Run: node tests/texas.test.js
const fs=require('fs'),assert=require('assert');
const html=fs.readFileSync(__dirname+'/../index.html','utf8');
const m=html.match(/function fitsTX\(l\)\{[^\n]*\}/);
assert(m,'fitsTX is in the page');
const fitsTX=new Function('TX_LEADS',m[0]+';return fitsTX')({4248191537:1});
assert(fitsTX({Tier:'T'})&&fitsTX({Tier:'E','Lead ID':4248191537})&&!fitsTX({Tier:'E','Lead ID':1,State:'TX'}));
const j=JSON.parse(fs.readFileSync(__dirname+'/../tx-leads.json','utf8'));
assert(Array.isArray(j.ids)&&j.ids.every(Number.isInteger)&&Date.parse(j.at)&&j.homes>0);
assert(/tx:false/.test(html)&&html.includes("chk('ftx',f.tx,")&&html.includes("$('#ftx').onchange")&&html.includes("if(f.tx&&!fitsTX(l))return false")&&html.includes("T:'Texas email listing'"));
console.log('texas: ok');
