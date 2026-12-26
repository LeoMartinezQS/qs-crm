// Homes that are not listed for sale, for Chris and Frank (lead type O). The names and addresses here are made up.
// Run: node tests/offmarket.test.js
const fs=require('fs'),vm=require('vm'),assert=require('assert');
const html=fs.readFileSync(__dirname+'/../index.html','utf8'),src=fs.readFileSync(__dirname+'/../offmarket.js','utf8');
const S={f:{},today:'2026-12-26',allLeads:[]},box={S,window:{},fetch:()=>Promise.reject(),encodeURIComponent,
  esc:s=>String(s==null?'':s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/"/g,'&quot;'),money:n=>n?'$'+Math.round(n).toLocaleString('en-US'):'',kv:(k,v)=>'<div>'+k+'<b>'+(v||'-')+'</b></div>',
  isFresh:l=>['New','Lead Checked','Lead Calculated'].includes(l.Status||'New'),isDue:l=>!!l['Follow Up']&&l['Follow Up']<=S.today,offerOut:l=>['Offer Sent','Negotiating'].includes(l.Status),dayName:d=>d};
vm.runInNewContext(src,box);const O=box.window.OFFM;
const text=(o)=>Object.entries(o).flatMap(([k,v])=>[].concat(v).map(x=>k+': '+x)).join(' | ');
const lead=(over,facts)=>Object.assign({'Lead ID':9900010001,Tier:'O',Status:'New',Address:'12 Sample St',City:'Detroit',State:'MI',ZIP:'48227','Best Strategy':'Chris and Frank','Cash Score':78,'Value Est':197600,'Value Low':57600,'Value High':70400,'Repair Est':63000,MAO:70300,
  Reason:'Strength 78 of 100. Signs: The city\'s tax roll lists the owner as deceased; $1,250 in unpaid city fines on the house.',
  Description:text(Object.assign({'Owner on record':'Doe, John (deceased)','Look for the family of':'John Doe',Mail:'12 Sample St, Detroit, MI 48227',Parcel:'01234567.','Sold nearby':['14 Sample, $200,000, Apr 2026, 1,500 sqft, 0.06 miles','20 Sample, $190,000, May 2026, 1,400 sqft, 0.10 miles'],'How sure':'High, from 15 similar sales nearby in the last 12 months','People within 5 miles':'256,000',Source:'City of Detroit open data. Not for sale on Zillow on Dec 25, 2026'},facts))},over);
const L=lead();

// Who a home fits, and when these homes show: only when somebody asks for them or the lead is being worked.
assert(O.fits(L,'Chris')&&O.fits(L,'Frank')&&!O.fits(lead({'Best Strategy':'Frank'}),'Chris')&&!O.fits(lead({Tier:'E'}),'Chris'));
assert(O.strong(L)&&!O.strong(lead({'Cash Score':69})));
assert(O.hidden(L)&&!O.hidden(lead({Status:'Contacted Agent'}))&&!O.hidden(lead({Tier:'E'})));
for(const f of [{chris:true},{frank:true},{tier:'O'},{ls:'Not listed'},{q:'sample'}]){S.f=f;assert(!O.hidden(L),JSON.stringify(f))}
let f={chris:true,ls:'Active'};O.sync(f);assert.equal(f.ls,'Not listed');f.chris=false;f.strong=true;O.sync(f);assert(f.ls==='Active'&&!f.strong);
f={chris:true,ls:''};O.sync(f);assert.equal(f.ls,'','any listing status stays as it is');

// The most we can pay follows the ticked buyer, with our $5,000 inside his maximum.
O.state.leads={9900010001:{c:70300,f:45000,v:64000,g:['deceased','fines']}};
S.f={};assert.equal(O.top(L),70300);S.f={frank:true};assert.equal(O.top(L),45000);S.f={chris:true,frank:true};assert.equal(O.top(L),70300);S.f={};
assert.equal(O.top(lead({'Lead ID':1})),70300,'the lead\'s own figure when the json has not loaded');
assert(/Owner deceased, unpaid city fines/.test(O.tags(L))&&/\$64,000 as it stands/.test(O.value(L))&&/\$70,300/.test(O.price(L)));
const n=O.numbers(L);assert(/Chris's buy box/.test(n)&&/Frank's buy box/.test(n)&&/70% of it<b>\$138,320/.test(n)&&/Most we can pay the owner<b>\$70,300/.test(n)&&/Most we can pay the owner<b>\$45,000/.test(n)&&/110% of \$64,000/.test(n)&&/14 Sample, \$200,000/.test(n));
assert.equal((n.match(/id="omSec"/g)||[]).length,1);

// Why they may sell, and what to settle first.
const w=O.why(L);assert(/Strongest signs, 78 of 100/.test(w)&&/<li>The city's tax roll lists the owner as deceased<\/li>/.test(w)&&/person the probate court named/.test(w)&&/owed \$1,250 in fines/.test(w)&&!/still owed/.test(w));
assert(/If it is more than \$70,300, the sale cannot pay the loan off/.test(O.why(lead({Reason:'Strength 60 of 100. Signs: A lender has filed on the owner (Zillow shows it as pre-foreclosure).'}))));
const by=(owner,signs)=>O.why(lead({Reason:'Strength 60 of 100. Signs: '+signs+'.'},{'Owner on record':owner,'Look for the family of':[]}));
assert(!/has died/.test(by('Sample Real Estate LLC','A company owns it'))&&/has died/.test(by('Doe Jane, personal representative','The county\'s tax roll lists the owner as a personal representative of the estate'))&&/has died/.test(by('Doe Rick','The town\'s tax roll lists the owner as heirs')));
assert(!/short sale/i.test(src),'these words would drop the lead in the backend if they ever reached it');

// The owner: a relative when he died, the company search when a company holds it, one person's pages when he is known.
let o=O.owner(L);assert(o.owner_type==='estate'&&/people\/john-doe\/mi\/detroit#qslead=9900010001$/.test(o.link_kin)&&!o.link_cbc&&!o.link_entity&&o.absentee==='');
const own=(owner,x)=>lead({},Object.assign({'Owner on record':owner,'Look for the family of':[]},x));
o=O.owner(own('Sample Homes LLC',{Mail:'PO Box 12, Detroit, MI 48227'}));assert(o.owner_type==='business'&&/michigan\.gov\/corpentitysearch/.test(o.link_entity)&&!o.link_mail&&!o.link_cbc);
o=O.owner(own('Sample Homes LLC',{'Second name on record':'Doe, Jane','Person to look up':'Jane Q Doe',Mail:'9 Other Rd, Omaha, NE 68164'}));
assert(o.entity_people==='Jane Q Doe'&&/jane-doe\/mi\/detroit/.test(o.link_cbc)&&/jane-doe\/ne\/omaha/.test(o.link_cbc_mailing)&&o.absentee==='yes'&&/streetaddress=9%20Other%20Rd&citystatezip=Omaha%2C%20NE%2068164/.test(o.link_mail)&&!o.link_entity&&o.entity_source==='named on the same record');
assert(O.owner(own('Sample Homes LLC',{'Person to look up':'Jane Q Doe','Name source':'city tickets sent to the company'})).entity_source==='city tickets sent to the company','a name found elsewhere says where');
o=O.owner(own('Doe, Jane',{'Person to look up':'Jane Doe'}),{owner_name:'Someone Else',link_cbc:'x'});assert(o.owner_name==='Someone Else'&&o.link_cbc==='x','what the owner finder found wins');
S.allLeads=[lead({'Lead ID':7,Address:'5 Second <St>'})];assert(/#\/lead\/7">5 Second &lt;St></.test(O.more(own('Sample Homes LLC',{'Same mailing address on this list':'5 Second <St>, 9 Third St'}))));S.allLeads=[];

// What to do next, never above our top price.
const call=[['Call owner','call']],days=[['Tomorrow','d1']],step=(l,s,c)=>O.next(l,s||'house',c||[],days);
let x=step(L);assert(/^The owner has died\. Find a number for the family, .*no higher than \$70,300\.$/.test(x.t)&&x.b[0][1]==='phone'&&x.b[1][1]==='numbers');
assert(/^Find a number for Jane Doe, /.test(step(own('Doe, Jane',{'Person to look up':'Jane Doe'})).t)&&/Find who runs it/.test(step(own('Sample Homes LLC')).t));
assert(/worth about \$64,000 as it stands, so start below that and go no higher than \$70,300\.$/.test(x.t)&&/would sell\. Go no higher than \$45,000\.$/.test(step(lead({MAO:45000})).t),'a house worth less than our top price is not worth our top price');
x=step(L,'numbers',call);assert(/^Call the owner/.test(x.t)&&x.b[0][1]==='call'&&!x.b.some(b=>b[1]==='numbers'));
assert(step(lead({Status:'Contacted Agent'})).b[0][1]==='contract'&&/If they agree, write the contract/.test(step(lead({Status:'Offer Sent'})).t)&&/due/.test(step(lead({'Follow Up':'2026-12-25'})).t)&&step(lead({'Follow Up':'2026-12-30'})).b[0][1]==='next');
assert.equal(O.signed(L,'Signed. Now find the end buyer.'),'Signed. Now send it to Chris or Frank.');

// A contract gets the seller's name only when one living person or one company holds the home.
const ct=(owner,x)=>O.contract(own(owner,x));
assert(!O.contract(L).seller&&O.contract(L).parcel==='01234567.'&&ct('Doe, Jane',{'Person to look up':'Jane Doe'}).seller==='Jane Doe'&&ct('Sample Homes LLC').seller==='Sample Homes LLC'&&!ct('Doe, Jane & Roe, Rick',{'Person to look up':'Jane Doe'}).seller&&!ct('Doe Jane').seller);
// A company is the seller under its own name, also with a comma in it or "Real Estate", and nobody has died there.
assert(ct('Sample Homes, LLC.',{'Person to look up':'Jane Doe'}).seller==='Sample Homes, LLC.'&&ct('Sample Real Estate LLC').seller==='Sample Real Estate LLC'&&!ct('Doe Jane, personal representative',{'Person to look up':'Jane Doe'}).seller);
assert.deepEqual(Object.keys(O.contract({Tier:'E'})),[]);

// The page: names, boxes, filters and the places an agent would be. The scripts load before the page's own.
for(const t of ["O:'Off-market owner'","chris:false,frank:false,strong:false","chk('fchris',f.chris,","chk('ffrank',f.frank,","chk('fstrong',f.strong,","'Not listed':'Not listed for sale'","OFFM.next(L,step,call,days)","!(offM(l)&&OFFM.hidden(l))","'chris','frank','strong','sf'",".lt-O{background","main .lt-O,.drawer .lt-O"])assert(html.includes(t),t);
assert(html.indexOf('src="offmarket.js?v=')>0&&html.indexOf('src="offmarket.js?v=')<html.indexOf('var API ='));
assert.equal((html.match(/if\(e\.target\.checked\)onMarket\(\);apply\(\)/g)||[]).length,5,'the boxes for homes on the market put the owner homes away');
assert(fs.readFileSync(__dirname+'/../contracts.js','utf8').includes('OFFM.contract(L)')&&/lender has filed/.test(fs.readFileSync(__dirname+'/../equity.js','utf8')));

// owner-leads.json is public: ids, numbers and codes only.
const j=JSON.parse(fs.readFileSync(__dirname+'/../owner-leads.json','utf8')),ids=Object.keys(j.leads),codes=new Set(src.match(/var SIGN = \{(.*?)\};/)[1].match(/'?(\w+)'?: '/g).map(k=>k.replace(/\W/g,'')));
assert(Date.parse(j.at)&&ids.length>0&&Object.keys(j).join()==='at,leads'&&ids.every(i=>/^99000\d{5}$/.test(i)));
for(const i of ids){const v=j.leads[i];assert(Object.keys(v).every(k=>'cfvg'.includes(k))&&(v.c>0||v.f>0)&&(v.c===undefined||v.c%100===0)&&(v.f===undefined||v.f===45000)&&v.v>0&&v.g.length>0&&v.g.every(g=>codes.has(g)),i)}
console.log('off-market: ok, '+ids.length+' homes');
