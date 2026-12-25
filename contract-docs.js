/* Contracts (Leo, Dec 25 2026): the wording, the state rules, the dates and the PDF. Used by the CRM (contracts.js) and by the
   page a seller or buyer signs on (sign.html). Nothing here talks to the internet.
   The wording was written for the CRM. The one exception is the Ohio notice, which is the form printed in the law itself
   (Ohio Revised Code 5301.95) because the law says the notice has to follow that form.

   There is one contract for each way of paying (WAYS): cash, seller finance, subject to the seller's loan, hybrid (both), and seller
   finance with cash at closing (a new first loan with the seller in second place). They share most sections, so buy() puts them together.
   "| Name | value" lines are the filled in facts, two next to each other when they fit. "### " is a heading with a line under it, "[x] " and
   "[ ] " are ticked and empty boxes. A template is plain text: "# " is the title, "## " a heading, an empty line starts a new paragraph, {{price}} is filled in,
   and {{#key}}...{{/key}} is kept only when key is filled in ({{^key}}...{{/key}} when it is not). */
(function (root) {
  'use strict';

  /* ---------- the purchase contracts ---------- */
  var MONEY = {
    purchase: ['## Price and payment',
'The purchase price is {{price}}. Buyer pays it in cash at closing, less the deposit and any credits. Buyer\'s duty to close does not depend on getting a loan.'],
    sf: ['## Price and payment',
'The purchase price is {{price}}. Buyer pays {{sfdown}} of it in cash at closing, including the deposit. Seller finances the other {{sfcarry}} (the "Seller Loan").',
'Seller\'s present mortgages and liens are paid off at closing from the money Seller receives. If that is not enough and Seller does not bring the difference, either side may cancel and Buyer gets the deposit back.'],
    st: ['## Price and payment',
'The purchase price is {{price}}. Buyer pays about {{bal}} of it by taking the Property with Seller\'s present loan still on it, and pays Seller the other {{stcash}} in cash at closing, including the deposit.',
'If the lender\'s statement shows a different balance on the day of closing, the cash to Seller goes up or down by the difference. The price stays the same.'],
    hy: ['## Price and payment',
'The purchase price is {{price}}. Buyer pays {{sfdown}} of it in cash at closing, including the deposit. Buyer pays about {{bal}} more by taking the Property with Seller\'s present loan still on it. Seller finances the other {{sfcarry}} (the "Seller Loan").',
'If the lender\'s statement shows a different balance on the day of closing, the Seller Loan goes up or down by the difference. The price and the cash at closing stay the same.'],
    ry: ['## Price and payment',
'The purchase price is {{price}}. At closing Buyer pays Seller {{sfdown}} in cash, including the deposit{{#owes}}, and pays off Seller\'s present mortgage of about {{bal}}{{/owes}}. Seller finances the other {{sfcarry}} (the "Seller Loan"). The real estate commission and anything else owed on the Property, such as back taxes, come out of Seller\'s cash.',
'{{#owes}}If the lender\'s payoff letter shows a different amount, the Seller Loan goes up or down by the difference.{{/owes}}{{^owes}}These numbers assume there is no mortgage on the Property. If there is one, it is paid off at closing and the Seller Loan goes down by the same amount.{{/owes}} The price and Seller\'s cash stay the same.',
'## New first loan',
'Buyer will pay the cash part with a new first mortgage of about {{ryloan}} from a lender (the "First Loan"). The Seller Loan is a second mortgage, which means the First Loan is paid first if the Property is ever sold in a foreclosure. {{#overprice}}The First Loan and the Seller Loan together are more than the price. {{/overprice}}Seller understands this risk.',
'The lender must be told about the Seller Loan and must approve it in writing before closing. If the lender does not approve it, or does not make the First Loan, by the closing date, either side may cancel and Buyer gets the deposit back.',
'Before closing Buyer will give Seller the lender\'s name and the amount, rate and term of the First Loan. Seller will sign the lender\'s usual paper that puts the Seller Loan in second place. The full price, the Seller Loan and any assignment fee are shown to the lender and on the settlement statement. There are no side agreements.']
  };
  var EXISTING = ['## Seller\'s present loan',
'The Property has a loan from {{lender}}, with about {{bal}} still owed and a monthly payment of about {{piti}} (the "Existing Loan"). It is not paid off at closing. It stays in Seller\'s name. Buyer takes title subject to it, and does not formally take the loan over with the lender.',
'From closing on, Buyer promises Seller to make every payment on the Existing Loan on time, with its taxes and insurance, until it is paid off. Payments go through a loan servicing company, or another way that gives both sides a record, at Buyer\'s cost. Buyer will send Seller proof of payment whenever Seller asks.',
'Within 5 business days after the Effective Date, Seller will give Buyer the latest mortgage statement and the loan papers Seller has, and will sign the lender\'s form that lets Buyer get information about the loan. Seller will make every payment due before closing and will not borrow more on the loan. Any payment still past due at closing is paid from Seller\'s cash. Money in the lender\'s escrow account stays with the loan as part of the price.',
'## If the lender asks for the full balance',
'Most mortgages have a due-on-sale clause. It lets the lender ask for the full balance when the Property changes hands without its approval. Neither side can promise what the lender will do. Neither side will hide the sale from the lender or give it false information.',
'If the lender asks for the full balance after closing, Buyer will pay it off, refinance it, get the lender\'s approval, or sell the Property, within the time the lender allows.',
'## Seller\'s protection on the present loan',
'At closing Buyer signs a mortgage or deed of trust to Seller that secures Buyer\'s promises about the Existing Loan. If a payment is more than 15 days late, Seller may tell Buyer in writing. If Buyer does not catch up within 15 days after that, Seller may make the payment and collect it from Buyer, and may use that mortgage or deed of trust to take the Property back the way the law allows.'];
  var NOTE = ['## Seller Loan',
'At closing whoever buys the Property signs a promissory note to Seller for the Seller Loan. It carries {{sfrate}} interest per year and is paid at {{sfpay}} per month, starting one month after closing. {{#early}}The payments continue until the loan is paid in full, which takes about {{paidin}}.{{/early}}{{^early}}Whatever is still owed is due in one last payment {{sfyears}} years after closing. If every payment is made on time, that last payment is about {{sfballoon}}, on top of the last monthly payment.{{/early}}',
'It may be paid early without a penalty. A payment more than 10 days late carries a late fee of 5% of that payment, or the most the law allows if that is less. If a payment is missed, Seller must give written notice and 30 days to catch up before asking for the full balance.',
'A {{#second}}second {{/second}}mortgage or deed of trust on the Property secures the Seller Loan and is recorded at closing.{{#hy}} It comes behind the Existing Loan.{{/hy}} The owner pays the property taxes and keeps the Property insured, with Seller named on the policy, and sends Seller proof once a year if asked.'];
  var CARE = ['## Who will owe the payments',
'If Buyer assigns this agreement, the new buyer signs {{#note}}the note and {{/note}}the mortgage or deed of trust, and owes Seller every payment and promise after closing. {{buyer}} does not. At least 5 business days before closing, Buyer will tell Seller in writing who that is and show proof of the money needed at closing.',
'Buyer, and anyone Buyer assigns this agreement to, is buying for business or investment and will not live in the Property.'];
  /* The top of every paper: who, and which house. */
  var WHO = '| Date | {{today}}\n| State | {{state}}\n| Seller | {{sellers}}\n| Buyer | {{buyerfull}}',
    PLACE = '### Property description\n\n| Street address | {{street}}\n| City, state, ZIP | {{cityline}}\n{{#parcel}}| Parcel number | {{parcel}}{{/parcel}}\n{{#county}}| County | {{countyname}}{{/county}}';
  function buy(way, title) {
    var loan = way === 'st' || way === 'hy', note = way === 'sf' || way === 'hy' || way === 'ry', n = 0;
    var rows = ['### Price and terms\n\n| Purchase price | {{price}}'].concat({
      purchase: ['| Paid | In cash at closing'],
      sf: ['| Cash at closing | {{sfdown}}', '| Seller finances | {{sfcarry}}'],
      st: ['| Seller\'s loan that stays | About {{bal}}, {{piti}} per month', '| Cash to Seller at closing | {{stcash}}'],
      hy: ['| Cash at closing | {{sfdown}}', '| Seller\'s loan that stays | About {{bal}}, {{piti}} per month', '| Seller finances | {{sfcarry}}'],
      ry: ['| Cash to Seller at closing | {{sfdown}}', '{{#owes}}| Seller\'s mortgage paid off | About {{bal}}{{/owes}}', '| Seller finances | {{sfcarry}}, in second place']
    }[way], note ? ['| Payments to Seller | {{sfpay}} per month at {{sfrate}} interest', '{{#early}}| Paid in full | In about {{paidin}}{{/early}}{{^early}}| Last payment | About {{sfballoon}} after {{sfyears}} years{{/early}}'] : [],
      ['| Deposit | {{emd}}', '| Inspection period | {{inspdays}} business days', '| Closing | On or before {{closedate}}', '| Closing costs | {{#buyerpays}}Buyer pays both sides, except commission{{/buyerpays}}{{^buyerpays}}Each side pays its own{{/buyerpays}}']).join('\n');
    var t = ['# ' + title, WHO,
'This agreement is between {{sellers}} ("Seller") and {{buyerfull}} ("Buyer"). It takes effect on the date the last of them signs it (the "Effective Date").',
PLACE, rows,
'## Property',
'Seller agrees to sell and Buyer agrees to buy the property at {{fulladdress}}{{#county}}, {{county}}{{/county}}{{#parcel}}, parcel number {{parcel}}{{/parcel}}, with its land, buildings and permanently attached fixtures (the "Property"). {{#legal}}Legal description: {{legal}}. {{/legal}}{{^legal}}The legal description in the title commitment is part of this agreement. {{/legal}}{{#includes}}The sale also includes: {{includes}}.{{/includes}}'
].concat(MONEY[way], loan ? EXISTING : [], note ? NOTE : [], way === 'purchase' ? [] : CARE, [
'## Deposit',
'Buyer will deposit {{emd}} with {{escrow}} within {{emddays}} business days after {{emdfrom}}. The deposit counts toward the price at closing.',
'## Inspection period',
'Buyer has {{inspdays}} business days after the Effective Date to inspect the Property and to review title, value and repairs' + (loan ? ' and the papers of the Existing Loan' : '') + '. During this period Buyer may cancel for any reason by telling Seller in writing. Buyer then gets back any deposit already paid, and neither side owes the other anything more under this agreement.',
'## Access',
'Until closing, Seller will give Buyer reasonable access to the Property with at least 24 hours\' notice. Buyer may bring contractors, inspectors, lenders, partners and people who may take over this agreement. Buyer will repair any damage these visits cause.',
'## Condition',
'Buyer accepts the Property in its present condition, and Seller does not have to make repairs. Seller will keep the Property in the same condition until closing, normal wear excepted, and will tell Buyer in writing about any serious defect Seller knows of. Nothing in this section replaces a disclosure that the law requires Seller to give.',
'## Title',
'Seller will transfer marketable title by the type of warranty deed that is customary where the Property is located, free of mortgages, liens, judgments and unpaid taxes' + (loan ? ', except the Existing Loan. The others are paid from Seller\'s money at closing.' : way === 'ry' ? '. The mortgage is paid as described above, and the rest from Seller\'s cash at closing.' : '. Those are paid from Seller\'s money at closing.') + (loan ? ' Buyer may buy title insurance.' : '') + ' If title has a problem that Seller cannot fix by the closing date, Buyer may accept title as it is, extend closing by up to 30 days, or cancel and get the deposit back.',
'## Closing',
'Closing takes place on or before {{closedate}} at {{escrow}}, or another title company or closing attorney both sides agree on. Property taxes, rents and association dues are split as of the day of closing.',
'{{#buyerpays}}Buyer pays the closing costs of both sides. Seller pays any real estate commission Seller has agreed to, and Seller\'s own ' + (loan ? 'other loans, liens' : way === 'ry' ? 'liens' : 'mortgage payoffs, liens') + ' and past-due taxes.{{/buyerpays}}{{^buyerpays}}Each side pays the closing costs that are customary for it where the Property is located. Seller pays any real estate commission Seller has agreed to.{{/buyerpays}}',
'## Possession',
'{{#vacant}}[x]{{/vacant}}{{^vacant}}[ ]{{/vacant}} Seller hands over the Property empty of people and personal belongings at closing.',
'{{#tenants}}[x]{{/tenants}}{{^tenants}}[ ]{{/tenants}} The Property is sold with its present tenants.',
'{{#tenants}}Before the inspection period ends, Seller will give Buyer every lease and a record of rents and security deposits, and will transfer the leases and deposits to Buyer at closing.{{/tenants}}',
'## Assignment',
'Buyer may assign this agreement, or its interest in it, to another person or company without Seller\'s consent. Buyer intends to do so, may market its interest in this agreement, and may be paid a fee by the new buyer that Seller does not share in. The new buyer must meet every promise Buyer makes here. An assignment does not change the price or the terms Seller receives.',
'## Who Buyer is',
'Buyer is acting for itself and not as Seller\'s agent, broker or attorney. The person signing for Buyer states that Buyer has given them the authority to sign. The price may be below what the Property could sell for on the open market. Seller may talk to an attorney, an agent or another adviser before signing, and has had the chance to do so.',
'## Seller\'s statements',
'Seller states that everyone who owns the Property is signing this agreement, that Seller has the right to sell it, that no one else has a contract, option or right to buy it, and that Seller has told Buyer about every mortgage, lien, lawsuit and government notice Seller knows of. Seller will not sell, rent or put a new loan on the Property while this agreement is in effect.',
'## Damage before closing',
'If the Property is seriously damaged before closing, Buyer may cancel and get the deposit back, or close and receive the insurance money for the damage.',
'## If someone does not perform',
'If Buyer does not close when this agreement requires it, Seller\'s only remedy is to keep the deposit, which both sides accept as a fair estimate of Seller\'s loss.' + (way === 'purchase' ? '' : ' This limit ends at closing and does not apply to ' + (note ? 'the Seller Loan' : '') + (note && loan ? ' or ' : '') + (loan ? 'the promises about the Existing Loan' : '') + '.') + ' If Seller does not perform, Buyer may cancel and get the deposit back, or ask a court to order the sale.',
'## Notices',
'Notices must be in writing and may be sent by email or delivery. To Seller: {{selleremail}}{{#sellerphone}}, {{sellerphone}}{{/sellerphone}}. To Buyer: {{buyeremail}}{{#buyerphone}}, {{buyerphone}}{{/buyerphone}}.',
'## General terms',
'This is the whole agreement between Seller and Buyer about the Property, and it can only be changed in writing signed by both.' + (way === 'purchase' ? '' : ' It stays in effect after closing where it speaks about payments and promises due after closing.') + ' The law of the state where the Property is located applies. If one part cannot be enforced, the rest still stands. It binds the heirs, successors and assigns of both sides. It may be signed in separate copies and electronically, and those signatures count the same as ink. Business days are Monday to Friday, except federal holidays.',
'{{#oldhome}}## Homes built before 1978\n\nThis home may contain lead-based paint. Seller must give Buyer the federal lead-based paint disclosure and the EPA booklet "Protect Your Family From Lead in Your Home" before Buyer is bound by this agreement.{{/oldhome}}',
'{{#extra}}## Additional terms\n\n{{extra}}{{/extra}}']);
    return t.join('\n\n').replace(/(^|\}\})## (?!Additional)/gm, function (m, b) { return b + '## ' + (++n) + '. '; });
  }
  /* The way the seller is paid. The key is what the deal keeps in pay (cash = the plain purchase contract). */
  var WAYS = { cash: 'Cash', sf: 'Seller finance', st: 'Sub2', hy: 'Hybrid', ry: 'Royall stack' };
  function way(d) { return WAYS[d && d.pay] ? d.pay : 'cash'; }
  function buyId(d) { var w = way(d); return w === 'cash' ? 'purchase' : w; }

  /* Signed by the seller before a contract that leaves the seller's loan in place. */
  var LOAN = [
'# Notice About Your Mortgage',
'| Property | {{fulladdress}}',
'You are selling the Property to {{buyerfull}} or the company it assigns the contract to ("Buyer"), and your loan from {{lender}} stays in place. About {{bal}} is still owed on it. Please read this before you sign the contract.',
'## 1. The loan stays in your name',
'Your loan is not paid off at closing. You stay responsible for it to the lender, even though you no longer own the Property. It stays on your credit report and can make it harder to get another loan. If it is a VA loan, the part of your VA benefit used for it stays tied up until it is paid off.',
'## 2. The lender can ask for the full balance',
'Most mortgages have a due-on-sale clause. It lets the lender ask for the full balance because the Property was sold without its approval. Nobody can promise that the lender will not do this. If the balance is not paid then, the lender can foreclose.',
'## 3. You depend on Buyer to pay',
'Buyer promises to make the payments. If Buyer pays late or stops paying, your credit is hurt, the lender can foreclose, and you may still owe money. The contract gives you proof of payment when you ask, and a mortgage or deed of trust from Buyer that lets you act if Buyer does not pay.',
'## 4. Someone else may take over the contract',
'{{buyer}} may assign the contract for a fee. The new buyer then makes the payments and keeps the promises in the contract, and {{buyer}} does not. You will be told in writing who that is before closing.',
'## 5. Where your loan stands today',
'Seller states that the payments on this loan are {{loanstate}}.',
'## 6. Your choices',
'You do not have to sell this way. You may ask your lender what it thinks, and you may talk to an attorney, a real estate agent, a tax adviser or a HUD-approved housing counselor before you sign anything.',
'By signing below, Seller confirms reading this notice and choosing to leave the loan in place.'
  ].join('\n\n');

  var ASSIGN = [
'# Assignment of Real Estate Purchase Agreement',
'| Date | {{today}}\n| State | {{state}}\n| Assignor | {{buyerfull}}\n| Assignee | {{assignee}}',
'This assignment is between {{buyerfull}} ("Assignor") and {{assignee}} ("Assignee"). It takes effect on the date the last of them signs it.', PLACE,
'### Price and terms\n\n| Purchase price | {{price}}\n{{#cash}}| Paid | In cash at closing{{/cash}}{{#creative}}{{#st}}| Seller\'s loan that stays | About {{bal}}, {{piti}} per month\n| Cash to Seller at closing | {{stcash}}{{/st}}{{#note}}| Cash to Seller at closing | {{sfdown}}\n{{#hy}}| Seller\'s loan that stays | About {{bal}}, {{piti}} per month\n{{/hy}}{{#owes}}| Seller\'s mortgage paid off | About {{bal}}\n{{/owes}}| Seller finances | {{sfcarry}}\n| Payments to Seller | {{sfpay}} per month at {{sfrate}} interest\n{{#early}}| Paid in full | In about {{paidin}}{{/early}}{{^early}}| Last payment | About {{sfballoon}} after {{sfyears}} years{{/early}}{{/note}}{{/creative}}\n| Assignment fee | {{fee}}\n| Assignee\'s deposit | {{adeposit}}\n| Closing | On or before {{closedate}}',
'## 1. The original agreement',
'Assignor is the buyer in a purchase and sale agreement with {{sellers}} ("Seller"){{#signedon}} dated {{signedon}}{{/signedon}} for the property at {{fulladdress}}{{#county}}, {{county}}{{/county}}{{#parcel}}, parcel number {{parcel}}{{/parcel}} (the "Original Agreement"). The price in the Original Agreement is {{price}}. Assignee has received a copy of it and has read it.',
'## 2. What is assigned',
'Assignor transfers all of its rights and interest in the Original Agreement to Assignee. Assignee accepts them and takes over every duty the buyer has under the Original Agreement from now on, including paying the price and closing on time.',
'{{#creative}}Assignee, and not Assignor, {{#note}}signs the note and {{/note}}{{^note}}signs {{/note}}the mortgage or deed of trust to Seller and makes every payment after closing. Assignee is buying for business or investment and will not live in the Property. {{#loan}}Assignee has read what the Original Agreement says about Seller\'s present loan, and knows that the lender can ask for the full balance because of the sale. {{/loan}}{{#ry}}The lender of the new first loan must be told about the Seller Loan and this assignment fee, and must approve the Seller Loan in writing. {{/ry}}{{/creative}}',
'## 3. Assignment fee',
'Assignee pays Assignor an assignment fee of {{fee}}. The fee is on top of the price in the Original Agreement{{#cash}}, so Assignee pays {{total}} in total, plus the buyer\'s closing costs{{/cash}}{{#creative}}. Assignee pays it in cash at closing, together with the cash due to Seller and the buyer\'s closing costs{{/creative}}. The title company or closing attorney pays the fee to Assignor at closing and shows it on the settlement statement.',
'## 4. Assignee\'s deposit',
'Assignee will deposit {{adeposit}} with {{escrow}} within {{adepositdays}} business days after this assignment takes effect. The deposit counts toward what Assignee pays at closing. It is not refundable, unless Seller does not perform or Seller\'s title cannot be transferred as the Original Agreement requires{{#ry}}, or the Original Agreement is cancelled because the lender does not approve the Seller Loan{{/ry}}.',
'## 5. Closing',
'Assignee will close on or before {{closedate}}. {{#emdback}}At closing Assignee also pays back the {{emd}} deposit Assignor made under the Original Agreement, if Assignor has already made it.{{/emdback}}',
'## 6. What Assignor is selling',
'Assignor is a wholesaler and does not own the Property. Assignor holds only an equitable interest, which is a contract to buy the Property, and is selling that interest to make a profit. Assignor may not be able to transfer title to the Property itself. Assignor is acting for itself and not as anyone\'s agent or broker.',
'## 7. Assignee\'s own review',
'Assignee has checked the Property, its title, its value and the cost of repairs, or had the chance to, and relies on its own review. Assignor makes no promise about the condition or the value of the Property. Assignor does state that the Original Agreement is in effect, that Assignor has not assigned it to anyone else, and that Assignor knows of no default under it.',
'## 8. If someone does not perform',
'If Assignee does not make the deposit or does not close on time, Assignor may end this assignment in writing, keep the deposit, and take back every right under the Original Agreement. If Assignor breaks this assignment, Assignee gets the deposit back.',
'## 9. No second assignment',
'Assignee may not assign the Original Agreement again without Assignor\'s written consent. Assignee may close in the name of a company it controls.',
'## 10. General terms',
'This assignment and the Original Agreement are the whole agreement between Assignor and Assignee, and this assignment can only be changed in writing signed by both. The law of the state where the Property is located applies. It may be signed in separate copies and electronically, and those signatures count the same as ink.',
'{{#aextra}}## Additional terms\n\n{{aextra}}{{/aextra}}'
  ].join('\n\n');

  /* The form in Ohio Revised Code 5301.95(B)(1), read at codes.ohio.gov on Dec 25 2026. It has to be its own document, bold, 12 point
     or larger, and signed and dated by both sides before the contract. It is not editable. */
  var OHIO = [
'# Ohio Wholesaler Disclosure Statement',
'| Property | {{fulladdress}}',
'Ohio law requires a wholesaler acting as a grantee, before entering into a contract or agreement that conveys an interest in residential real property, to provide certain information to the record owner in a conspicuous manner printed in boldface type in a font size not less than twelve points. Failure by a wholesaler to present or complete this form is an unfair or deceptive act or practice. Any person who enters into an agreement that conveys an interest in residential real property to a wholesaler acting as a grantee without receiving this disclosure has a cause of action against the wholesaler. A wholesaler acting as a grantee is prohibited from entering into a binding contract to acquire an interest in residential real property unless this statement is signed and dated by the record owner of the property.',
'The owner acknowledges that the person presenting this document is a wholesaler, as defined by section 5301.95 of the Revised Code, and that all buyers and sellers of real estate are entitled to seek legal or professional advice before entering into any agreement or contract regarding the purchase or sale of property, including an agreement with a wholesaler. A wholesaler is acting on the wholesaler\'s own behalf and does not represent the owner in this transaction. A wholesaler enters assignable contracts with owners and seeks to sell or assign the wholesaler\'s interest for a profit. The wholesaler may assign the wholesaler\'s interest in the purchase contract to a third party without the owner\'s consent before closing. The wholesaler may charge a fee to the third-party buyer separately for profit. The agreed purchase price between the owner and wholesaler may be below market value and is conveyed voluntarily.',
'The owner acknowledges disclosure of the information provided in this form by signing and dating below:'
  ].join('\n\n');

  /* For the other states that want the owner told in writing. Our own words: what each of those laws asks for, in one notice. */
  var OWNER = [
'# Notice to the Property Owner',
'| Property | {{fulladdress}}',
'{{buyerfull}} ("Wholesaler") wants to sign a contract to buy this property. Please read this notice before you sign that contract.',
'Wholesaler is a wholesale buyer. After the contract is signed, Wholesaler does not own the property. It holds only an equitable interest, which is the right to buy the property under the contract, and it may not be able to transfer title to anyone else.',
'Wholesaler may assign the contract to another person or company without your consent. Wholesaler intends to market its interest in the contract before closing, and to make a profit from it that you do not share in.',
'Wholesaler acts for itself. It is not your agent, broker or attorney. The price may be below what the property could sell for on the open market. You may talk to an attorney or a real estate agent before you sign anything.',
'By signing below, the owner confirms receiving this notice before signing the contract.'
  ].join('\n\n');
  var TELL = 'If Wholesaler assigns the contract, it will tell you in writing, at least 3 business days ahead, the date the assignment takes effect.';

  var EXTEND = [
'# Extension of the Closing Date', WHO,
'This extension is between {{sellers}} ("Seller") and {{buyerfull}} ("Buyer"). It takes effect on the date the last of them signs it.', PLACE,
'## 1. The agreement',
'Seller and Buyer have a Real Estate Purchase and Sale Agreement{{#signedon}} dated {{signedon}}{{/signedon}} for the property at {{fulladdress}} (the "Agreement").',
'## 2. New closing date',
'Closing now takes place on or before {{newclose}}. Before this extension the date was {{closedate}}.',
'## 3. Everything else',
'All other terms of the Agreement stay the same, and the Agreement stays in effect. This extension may be signed in separate copies and electronically, and those signatures count the same as ink.'
  ].join('\n\n');

  var CANCEL = [
'# Cancellation and Release', WHO,
'This cancellation is between {{sellers}} ("Seller") and {{buyerfull}} ("Buyer"). It takes effect on the date the last of them signs it.', PLACE,
'## 1. The agreement',
'Seller and Buyer have a Real Estate Purchase and Sale Agreement{{#signedon}} dated {{signedon}}{{/signedon}} for the property at {{fulladdress}} (the "Agreement"). Both sides now cancel it.',
'## 2. The deposit',
'{{#refundbuyer}}Any deposit that has been paid goes back to Buyer.{{/refundbuyer}}{{#refundseller}}Any deposit that has been paid goes to Seller.{{/refundseller}} Seller and Buyer tell the title company or closing attorney who holds it to pay it out this way.',
'## 3. Release',
'Neither side owes the other anything more under the Agreement, and each side gives up its claims against the other under the Agreement. Seller is free to sell the Property to someone else.',
'## 4. Signatures',
'This cancellation may be signed in separate copies and electronically, and those signatures count the same as ink.'
  ].join('\n\n');

  var ROLES = { purchase: { seller: 'Seller', seller2: 'Seller', buyer: 'Buyer' }, seller: { seller: 'Seller', seller2: 'Seller', buyer: 'Buyer' }, assignment: { buyer: 'Assignor', assignee: 'Assignee' }, assignee: { buyer: 'Assignor', assignee: 'Assignee' } };
  /* for = which contract the wording is for, or who signs it when it is an extra paper: 'seller' or 'assignee' (the end buyer). */
  var DOCS = {
    notice: { name: 'Owner notice', for: 'notice', text: OHIO, bold: true, size: 12, atLeast: 12, roles: { seller: 'Property owner', seller2: 'Property owner', buyer: 'Wholesaler' } },
    loan: { name: 'Mortgage notice', for: 'notice', text: LOAN, size: 11, roles: ROLES.purchase },
    purchase: { name: 'Purchase contract', for: 'purchase', text: buy('purchase', 'Real Estate Purchase and Sale Agreement'), size: 9.5, roles: ROLES.purchase },
    sf: { name: 'Seller finance contract', for: 'purchase', text: buy('sf', 'Purchase and Sale Agreement With Seller Financing'), size: 9.5, roles: ROLES.purchase },
    st: { name: 'Sub2 contract', for: 'purchase', text: buy('st', 'Purchase and Sale Agreement Subject to Seller\'s Loan'), size: 9.5, roles: ROLES.purchase },
    hy: { name: 'Hybrid contract', for: 'purchase', text: buy('hy', 'Purchase and Sale Agreement Subject to Seller\'s Loan, With Seller Financing'), size: 9.5, roles: ROLES.purchase },
    ry: { name: 'Stack contract', for: 'purchase', text: buy('ry', 'Purchase and Sale Agreement With Cash at Closing and Seller Financing'), size: 9.5, roles: ROLES.purchase },
    assignment: { name: 'Assignment', for: 'assignment', text: ASSIGN, size: 9.5, roles: ROLES.assignment },
    extension: { name: 'Extension', for: 'seller', text: EXTEND, size: 9.5, roles: ROLES.seller },
    cancel: { name: 'Cancellation', for: 'seller', text: CANCEL, size: 9.5, roles: ROLES.seller }
  };
  /* The second extension on one contract is extension:2. Your own templates are added with add(). */
  function docOf(k) { return DOCS[String(k).split(':')[0]]; }
  function add(id, name, f, text) { id = String(id).split(':')[0]; if (ROLES[f] && (!DOCS[id] || DOCS[id].own)) DOCS[id] = { own: true, name: String(name), for: f, text: text || '', size: 9.5, roles: ROLES[f] }; return DOCS[id]; }

  /* [field, what the preview and the missing list call it]. Every {{field}} a template may use. */
  var NAMES = { sellers: 'seller name', today: 'date', state: 'state', street: 'property address', cityline: 'city, state and ZIP', countyname: 'county', buyerfull: 'your company', buyer: 'your company', fulladdress: 'property address', county: 'county', parcel: 'parcel number', legal: 'legal description', includes: 'what is included', price: 'purchase price', emd: 'deposit', emddays: 'days for the deposit', emdfrom: 'when the deposit days start', escrow: 'title company', inspdays: 'inspection days', closedate: 'closing date', sfdown: 'down payment', sfcarry: 'amount the seller finances', sfrate: 'interest rate', sfpay: 'monthly payment', sfyears: 'years until the last payment', sfballoon: 'last payment', paidin: 'time until it is paid', bal: 'what is owed on the seller\'s loan', piti: 'monthly payment on the seller\'s loan', stcash: 'cash to the seller', lender: 'seller\'s mortgage company', loanstate: 'if the seller is behind on the loan', ryloan: 'new first loan', selleremail: 'seller email', sellerphone: 'seller phone', buyeremail: 'your email', buyerphone: 'your phone', extra: 'additional terms', assignee: 'end buyer name', fee: 'assignment fee', total: 'price plus fee', adeposit: 'end buyer deposit', adepositdays: 'days for the end buyer deposit', signedon: 'date of the purchase contract', aextra: 'additional terms for the assignment', newclose: 'new closing date' };
  var FLAGS = ['cash', 'sf', 'st', 'hy', 'ry', 'creative', 'note', 'loan', 'second', 'early', 'owes', 'overprice', 'buyerpays', 'vacant', 'tenants', 'oldhome', 'emdback', 'refundbuyer', 'refundseller'];
  /* A contract without one of these is not a contract, so an edited template has to keep them. */
  var MUST = { purchase: ['sellers', 'buyerfull', 'fulladdress', 'price', 'closedate'], sf: ['sellers', 'buyerfull', 'fulladdress', 'price', 'closedate', 'sfdown', 'sfcarry', 'sfrate', 'sfpay'], st: ['sellers', 'buyerfull', 'fulladdress', 'price', 'closedate', 'bal', 'lender'], hy: ['sellers', 'buyerfull', 'fulladdress', 'price', 'closedate', 'bal', 'lender', 'sfcarry', 'sfrate', 'sfpay'], ry: ['sellers', 'buyerfull', 'fulladdress', 'price', 'closedate', 'sfdown', 'sfcarry', 'sfrate', 'sfpay'], assignment: ['buyerfull', 'assignee', 'sellers', 'fulladdress', 'price', 'fee'], extension: ['sellers', 'buyerfull', 'fulladdress', 'newclose'], cancel: ['sellers', 'buyerfull', 'fulladdress'], seller: [], assignee: [] };

  /* ---------- states ----------
     Checked on Dec 25 2026 in the law, the bill or the state's own page, except Tennessee (its real estate commission's newsletter), Indiana (summaries of HB 1068),
     and NC, CA and NM (only DealMachine's list, dealmachine.com/blog/wholesaling-laws-by-state). stop = a license, a registration or a paper the CRM does not have, so signing asks for a tick first. */
  var LAWS = {
    AL: ['Alabama also wants the seller told the assignment date in writing at least 3 business days ahead. Breaking its notice rules is a crime there.'],
    AZ: ['Arizona lets the seller, and the end buyer, cancel until closing if they were not told in writing first.'],
    CT: ['Connecticut makes wholesalers register first, give the state\'s own disclosure report before the contract, and close within 90 days. The seller has 3 business days to cancel. The CRM does not have that report.', 1],
    DE: ['Delaware wants its own approved wording in the contract, which the CRM does not have. The seller can cancel for 21 days or until closing, whichever comes first. A license is needed from about February 26, 2027.', 1],
    IL: ['Illinois wants a license from the second deal within 12 months.', 1],
    IN: ['Indiana wants every letter, ad or call asking to buy a single family home to say: This solicitation is not from a licensed real estate professional.'],
    IA: ['Iowa wants a broker license or a licensed broker who represents you, and everyone in the deal named in writing before the contract.', 1],
    KY: ['Kentucky wants a license to advertise your interest in a contract.', 1],
    LA: ['Louisiana wants a written disclosure before the contract, the state\'s cancellation form, and at least 1% of the price held in escrow. The seller has 5 days to cancel. The CRM does not have those papers.', 1],
    MD: ['Maryland lets the seller, and the end buyer, cancel until closing if they were not told in writing first.'],
    MO: ['Missouri wants its own bold notice signed by the seller and by you at least 14 days before the contract. Without it the seller can cancel until closing. The CRM does not make that notice.', 1],
    NE: ['Nebraska wants a license to advertise your interest in a contract.', 1],
    ND: ['North Dakota lets the seller, and the end buyer, cancel until closing if they were not told in writing.'],
    OK: ['Oklahoma wants a license to market deals, a written disclosure and the state\'s cancellation form with the contract, and the deposit held in Oklahoma. The seller has 2 business days to cancel. The CRM does not have those papers.', 1],
    OR: ['Oregon makes wholesalers register first and give a bold disclosure, also in every ad. The seller and the buyer each have 3 business days to cancel. The CRM does not have that disclosure.', 1],
    PA: ['Pennsylvania wants a real estate license to wholesale homes, even for yourself. The contract must say so, and the seller can cancel for 30 days or until closing, whichever comes first. Philadelphia has its own license too.', 1],
    RI: ['Rhode Island wants a license from the second deal within 12 months, starting January 1, 2027. Both sides have 3 business days to cancel.', 1],
    SC: ['South Carolina does not let you market a home you only have under contract and assign it for pay without a license.', 1],
    TN: ['Tennessee also wants the seller told at least 3 days before you assign.'],
    TX: ['Texas treats you as an unlicensed broker if the seller or the end buyer was not told in writing.'],
    VA: ['Virginia wants a license from the second deal within 12 months.', 1],
    WI: ['Wisconsin lets the seller, and the end buyer, cancel until closing if they were not told in writing.'],
    NC: ['North Carolina has no wholesaling law, but it treats advertising the house itself as brokerage without a license.'],
    CA: ['California has no wholesaling law, but it treats advertising the house itself as brokerage without a license.'],
    NM: ['New Mexico has no wholesaling law, but you cannot advertise the house itself without a license.']
  };
  /* The owner is told in writing before the contract. Ohio has its own form, the others take plain words. The backend keeps the same list (CT_NOTICE). */
  var NOTICE = { OH: 'Ohio', AL: 'Alabama', AZ: 'Arizona', MD: 'Maryland', ND: 'North Dakota', TN: 'Tennessee', TX: 'Texas', WI: 'Wisconsin' };
  function noticeText(d) { var s = stateOf(d); return s === 'OH' ? OHIO : s === 'AL' || s === 'TN' ? OWNER + '\n\n' + TELL : OWNER; }
  function stateOf(d) { return String(d.state || '').trim().toUpperCase(); }
  /* {t: text, stop: needs a tick before anyone signs} */
  function rules(d) {
    var s = stateOf(d), out = [], x = LAWS[s];
    if (NOTICE[s]) out.push({ t: NOTICE[s] + ' wants the owner told in writing that you may assign the contract. That notice is added for you, and the seller signs it before the contract.' });
    if (x) out.push({ t: x[0] + ' Check this with an attorney before anyone signs.', stop: !!x[1] });
    var w = way(d), keeps = w === 'st' || w === 'hy';
    if (keeps && s === 'TX') out.push({ t: 'Texas wants the seller to tell the buyer and the lender in writing, at least 7 days before the contract, that the loan stays. A sale with title insurance for the buyer does not need it, so get title insurance on this one. Check this with an attorney before anyone signs.' });
    if (keeps && (d.behind === 'late' || d.behind === 'foreclosure')) out.push({ t: 'The seller is behind on the loan. Many states have extra rules for buying from an owner in or near foreclosure, and Florida and Maryland want their own cancellation papers. Do not send this until an attorney in ' + (s || 'that state') + ' has checked it.', stop: true, tick: 'An attorney checked this deal for this state' });
    var y = parseInt(d.year, 10);
    if (y > 1700 && y < 1978) out.push({ t: 'Built in ' + y + ', so federal law wants the seller to fill in the lead paint disclosure before the contract. The form is at epa.gov/lead.' });
    return out;
  }
  function docsFor(kind, d) { var w = way(d); return kind !== 'purchase' ? [kind] : (NOTICE[stateOf(d)] ? ['notice'] : []).concat(w === 'st' || w === 'hy' ? ['loan'] : [], ['purchase']); }

  /* ---------- numbers and dates ---------- */
  function num(v) { var n = parseFloat(String(v == null ? '' : v).replace(/[^\d.\-]/g, '')); return isNaN(n) ? null : n; }
  function usd(v) { var n = num(v); return n === null ? '' : '$' + n.toLocaleString('en-US', n % 1 ? { minimumFractionDigits: 2, maximumFractionDigits: 2 } : {}); }
  function iso(t) { return t.toISOString().slice(0, 10); }
  function utc(s) { var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(s || '')); return m ? new Date(Date.UTC(+m[1], m[2] - 1, +m[3])) : null; }
  function day(s) { var t = utc(s); return t ? t.toLocaleDateString('en-US', { timeZone: 'UTC', year: 'numeric', month: 'long', day: 'numeric' }) : ''; }
  function addDays(s, n) { var t = utc(s); t.setUTCDate(t.getUTCDate() + n); return iso(t); }
  /* Federal holidays, moved to Friday or Monday when they fall on a weekend. The backend has the same list (contractHoliday_). */
  function holiday(s) {
    var t = utc(s), y = t.getUTCFullYear(), m = t.getUTCMonth() + 1, d = t.getUTCDate(), w = t.getUTCDay(), nth = Math.ceil(d / 7);
    if (w === 1 && (m === 1 && nth === 3 || m === 2 && nth === 3 || m === 9 && nth === 1 || m === 10 && nth === 2 || m === 5 && d > 24)) return true;
    if (w === 4 && m === 11 && nth === 4) return true;
    return [[1, 1], [6, 19], [7, 4], [11, 11], [12, 25]].some(function (h) {
      return [y, y + 1].some(function (yy) { var x = new Date(Date.UTC(yy, h[0] - 1, h[1])), k = x.getUTCDay(); x.setUTCDate(x.getUTCDate() + (k === 6 ? -1 : k === 0 ? 1 : 0)); return iso(x) === s; });
    });
  }
  function bizDays(s, n) { n = Math.round(n); while (n > 0) { s = addDays(s, 1); var w = utc(s).getUTCDay(); if (w && w < 6 && !holiday(s)) n--; } return s; }
  /* What has to happen by when. signed and assigned are dates (2026-12-25), '' while nobody has signed. */
  function deadlines(d, signed, assigned) {
    var out = [], insp = '';
    if (signed) {
      insp = bizDays(signed, num(d.inspDays) || 0);
      out.push({ k: 'insp', t: 'Inspection period ends', on: insp });
      if (num(d.emd)) out.push({ k: 'emd', t: 'Deposit of ' + usd(d.emd) + ' due', on: bizDays(d.emdAfter === 'sign' ? signed : insp, num(d.emdDays) || 0) });
      if (assigned && num(d.aDeposit)) out.push({ k: 'adep', t: 'End buyer\'s deposit of ' + usd(d.aDeposit) + ' due', on: bizDays(assigned, num(d.aDepositDays) || 0) });
      if (utc(d.closeDate)) out.push({ k: 'close', t: 'Closing', on: d.closeDate });
    }
    return out.sort(function (a, b) { return a.on < b.on ? -1 : a.on > b.on ? 1 : 0; });
  }

  /* ---------- filling in ---------- */
  /* The seller's loan to the buyer: what is financed, and what is left for the last payment. */
  function carry(d) {
    var w = way(d), p = num(d.price), down = num(d.sfDown), bal = num(d.bal) || 0, rate = num(d.sfRate), pay = num(d.sfPay), n = Math.round((num(d.sfYears) || 0) * 12), o = { amount: null, left: null, months: 0 };
    if (['sf', 'hy', 'ry'].indexOf(w) < 0 || !(p > 0) || down === null || w === 'hy' && !bal) return o;
    o.amount = p - down - (w === 'sf' ? 0 : bal); if (!(o.amount > 0) || rate === null || !(pay > 0)) return o;
    var i = rate / 1200, b = o.amount, k = 0; o.low = pay < b * i - .5; if (o.low) return o;
    while (k < (n || 1200) && b > .5) { b = b * (1 + i) - pay; k++; }
    o.months = k; o.early = b <= .5; o.left = o.early ? 0 : Math.round(b); return o;
  }
  /* Numbers that cannot be right. Nothing goes out while there is one. */
  function problems(d) {
    var w = way(d), p = num(d.price), bal = num(d.bal), c = carry(d), out = [];
    if (w === 'st' && p > 0 && bal !== null && bal > p) out.push('The seller owes more than the price, so there is no cash for the seller and somebody has to bring money. Change the price or the loan balance.');
    if (c.amount !== null && !(c.amount > 0)) out.push('Nothing is left for the seller to finance. The cash' + (w === 'sf' ? '' : ' and the loan') + ' already add up to the price or more.');
    if (c.low) out.push('The monthly payment is less than the interest, so the seller loan would grow every month. Raise the payment or lower the rate.');
    return out;
  }
  function span(n) { var y = n / 12; return n % 12 ? n + ' months' : y + (y === 1 ? ' year' : ' years'); }
  function full(d) { return [d.address, d.city, [String(d.state || '').toUpperCase(), d.zip].filter(Boolean).join(' ')].filter(Boolean).join(', '); }
  function values(d) {
    var p = num(d.price), down = num(d.sfDown), y = parseInt(d.year, 10), w = way(d), c = carry(d), bal = num(d.bal), rl = num(d.ryLoan), fee = num(d.fee);
    return {
      sellers: [d.seller, d.seller2].filter(Boolean).join(' and '), today: day(d.madeOn || new Date().toLocaleDateString('en-CA', { timeZone: zone(d.state, d.zip) })), state: String(d.state || '').trim().toUpperCase(), street: d.address, cityline: [d.city, [String(d.state || '').trim().toUpperCase(), d.zip].filter(Boolean).join(' ')].filter(Boolean).join(', '), countyname: String(d.county || '').replace(/ county$/i, ''),
      buyer: d.buyer, buyerfull: d.buyer, fulladdress: d.address && d.city && d.state ? full(d) : '',
      county: d.county ? (/\b(county|parish|borough)\b/i.test(d.county) ? d.county : d.county + (stateOf(d) === 'LA' ? ' Parish' : ' County')) : '', parcel: d.parcel, legal: d.legal, includes: d.includes,
      price: p > 0 ? usd(p) : '', emd: num(d.emd) === null ? '' : usd(d.emd), emddays: d.emdDays, emdfrom: d.emdAfter === 'sign' ? 'the Effective Date' : 'the inspection period ends', escrow: d.escrow || 'a title company or closing attorney that ' + (d.buyer || 'Buyer') + ' names in writing', inspdays: d.inspDays, closedate: day(d.closeDate),
      sfdown: usd(down), sfcarry: c.amount > 0 ? usd(c.amount) : '', sfrate: num(d.sfRate) === null ? '' : num(d.sfRate) + '%', sfpay: usd(d.sfPay), sfyears: d.sfYears, sfballoon: c.left ? usd(c.left) : '', paidin: c.early ? span(c.months) : '', early: !!c.early,
      bal: bal > 0 ? usd(bal) : '', piti: usd(d.piti), stcash: p > 0 && bal > 0 && p >= bal ? usd(p - bal) : '', lender: d.lender, loanstate: { no: 'up to date', late: 'behind', foreclosure: 'behind, and that a foreclosure has started' }[d.behind], ryloan: rl > 0 ? usd(rl) : '', owes: w === 'ry' && bal > 0, overprice: rl > 0 && c.amount > 0 && rl + c.amount > p,
      selleremail: d.sellerEmail || (d.agentEmail ? d.agentEmail + (d.agentName ? ' (' + d.agentName + ', Seller\'s agent)' : ' (Seller\'s agent)') : ''), sellerphone: d.sellerPhone, buyeremail: d.buyerEmail, buyerphone: d.buyerPhone, extra: d.extra,
      assignee: d.assignee, fee: fee > 0 ? usd(fee) : '', total: p > 0 && fee > 0 ? usd(p + fee) : '', adeposit: num(d.aDeposit) === null ? '' : usd(d.aDeposit), adepositdays: d.aDepositDays, signedon: day(d.signedOn), aextra: d.aExtra,
      cash: w === 'cash', creative: w !== 'cash', sf: w === 'sf', st: w === 'st', hy: w === 'hy', ry: w === 'ry', note: w === 'sf' || w === 'hy' || w === 'ry', loan: w === 'st' || w === 'hy', second: w === 'hy' || w === 'ry', buyerpays: d.costs !== 'each', vacant: d.occupied !== 'tenants', tenants: d.occupied === 'tenants', oldhome: y > 1700 && y < 1978, emdback: true, newclose: day(d.newClose), refundbuyer: d.refund !== 'seller', refundseller: d.refund === 'seller'
    };
  }
  /* {text, missing: [names]}. A missing value becomes [seller name] in the preview, or a line to write on when blank is set. */
  function fill(tpl, d, blank) {
    var v = values(d), miss = [], has = function (k) { return !(v[k] === undefined || v[k] === null || v[k] === '' || v[k] === false); };
    /* A kept part may hold another one, so go on until none is left. */
    var t = String(tpl), was; do { was = t; t = t.replace(/\{\{([#^])(\w+)\}\}([\s\S]*?)\{\{\/\2\}\}/g, function (m, c, k, body) { return (c === '#') === has(k) ? body : ''; }); } while (t !== was);
    t = t.replace(/\{\{(\w+)\}\}/g, function (m, k) { if (has(k) && v[k] !== true) return String(v[k]).replace(/\s*\n\s*/g, k === 'extra' || k === 'aextra' ? '\n\n' : ' ').trim(); if (miss.indexOf(NAMES[k] || k) < 0) miss.push(NAMES[k] || k); return blank ? '____________________' : '\u27e6' + (NAMES[k] || k) + '\u27e7'; });
    return { text: t.replace(/ +$/gm, '').replace(/\n+(?=\| )/g, function (m, i, all) { var b = all.lastIndexOf('\n', i - 1); return all.slice(b + 1, b + 3) === '| ' ? '\n' : m; }).replace(/\n{3,}/g, '\n\n').trim(), missing: miss };
  }
  /* What is wrong with an edited template, or ''. */
  function badTemplate(kind, t) {
    var left = String(t), was, bad = ''; do { was = left; left = left.replace(/\{\{([#^])(\w+)\}\}([\s\S]*?)\{\{\/\2\}\}/g, function (m, c, k, b) { return NAMES[k] || FLAGS.indexOf(k) >= 0 ? b : '{{' + k + '}}'; }); } while (left !== was);
    (left.match(/\{\{[^}]*\}\}/g) || []).forEach(function (x) { if (!bad && !NAMES[x.slice(2, -2)]) bad = x; });
    if (bad) return bad + ' is not a field. Check the spelling, or that every {{#...}} has its {{/...}}.';
    if (!String(t).trim()) return 'The template is empty.';
    var gone = (MUST[kind] || MUST[docOf(kind).for]).filter(function (k) { return t.indexOf('{{' + k + '}}') < 0; });
    return gone.length ? 'The wording needs ' + gone.map(function (k) { return '{{' + k + '}}'; }).join(', ') + '.' : t.length > 45000 ? 'The template is too long.' : '';
  }
  function blocks(text) {
    return String(text).split(/\n\s*\n/).map(function (p) { p = p.trim(); return !p ? null : /^# /.test(p) ? { k: 'title', t: p.slice(2) } : /^### /.test(p) ? { k: 'part', t: p.slice(4) } : /^\[( |x)\] /i.test(p) ? { k: 'check', on: /^\[x/i.test(p), t: p.slice(4).replace(/\s*\n\s*/g, ' ') } : /^## /.test(p) ? { k: 'head', t: p.slice(3) } : /^\| /.test(p) ? { k: 'rows', r: p.split('\n').filter(function (l) { return /^\| /.test(l); }).map(function (l) { var i = l.indexOf(' | ', 2); return i < 0 ? [l.slice(2).trim(), ''] : [l.slice(2, i).trim(), l.slice(i + 3).trim()]; }) } : { k: 'p', t: p.replace(/\s*\n\s*/g, ' ') }; }).filter(Boolean);
  }
  /* Who signs. One line per person: {role, name, title, email}. */
  /* titles print with capitals: Co-Partner */
  function capital(t) { return String(t || '').replace(/(^|[\s-])(?!(?:of|the|and|for|in)\b)([a-z])/g, function (m, a, b) { return a + b.toUpperCase(); }); }
  function signers(kind, d) {
    var me = { role: 'buyer', name: d.signer || '', title: capital(d.signerTitle), of: d.buyer || '', email: d.buyerEmail || '' };
    if (/^assign/.test(docOf(kind).for)) return [{ role: 'assignee', name: d.assigneeSigner || d.assignee || '', of: d.assigneeSigner && d.assigneeSigner !== d.assignee ? d.assignee : '', email: d.assigneeEmail || '' }, me];
    return [{ role: 'seller', name: d.seller || '', email: d.sellerEmail || '' }].concat(d.seller2 ? [{ role: 'seller2', name: d.seller2, email: d.seller2Email || '' }] : [], [me]);
  }

  function esc(v) { return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  /* The time zone of the property, which is the one a contract is dated in. A state with two goes by the ZIP code. */
  var ZONES = { 'America/Chicago': 'AL AR IL IA KS LA MN MS MO NE ND OK SD TN TX WI', 'America/Denver': 'CO ID MT NM UT WY', 'America/Los_Angeles': 'CA NV OR WA', 'America/Phoenix': 'AZ', 'America/Anchorage': 'AK', 'Pacific/Honolulu': 'HI' },
    ZIPS = [[/^(324|325|42[0-4]|427|46[34]|47[67])/, 'America/Chicago'], [/^(37[346789])/, 'America/New_York'], [/^(79[89]|693|586|577|979)/, 'America/Denver'], [/^(835|838)/, 'America/Los_Angeles']];
  function zone(state, zip) {
    var s = String(state || '').trim().toUpperCase(), z = String(zip || '').trim(), out = 'America/New_York'; for (var k in ZONES) if (ZONES[k].split(' ').indexOf(s) >= 0) out = k;
    if (/^(FL|KY|IN|TN|TX|NE|ND|SD|OR|ID)$/.test(s)) ZIPS.forEach(function (r) { if (r[0].test(z)) out = r[1]; }); return out;
  }
  function stamp(ms, tz, sec) { return new Date(ms).toLocaleString('en-US', { timeZone: tz || 'America/New_York', year: 'numeric', month: sec ? 'short' : 'long', day: 'numeric', hour: 'numeric', minute: '2-digit', second: sec ? '2-digit' : undefined, timeZoneName: 'short' }); }
  /* Is the typed name the person on the contract? The first name has to be right. Typos, nicknames that start the same, a middle name and another last
     name are fine. A company, trust or estate is signed by a person with a name of their own, so there is nothing to compare. */
  function near(a, b) {
    if (a === b) return true; if (Math.min(a.length, b.length) >= 3 && (a.indexOf(b) === 0 || b.indexOf(a) === 0)) return true; if (b.length < 3) return false;
    var row = []; for (var j = 0; j <= b.length; j++) row[j] = j;
    for (var i = 1; i <= a.length; i++) { var old = row[0]; row[0] = i; for (j = 1; j <= b.length; j++) { var t = row[j]; row[j] = Math.min(row[j] + 1, row[j - 1] + 1, old + (a[i - 1] === b[j - 1] ? 0 : 1)); old = t; } }
    return row[b.length] <= (b.length < 5 ? 1 : b.length < 7 ? 2 : 3);
  }
  function plainName(t) { return String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[.'\u2019`]/g, '').replace(/[^\p{L}\p{N},;&\/ -]/gu, ' ').replace(/\b(mr|mrs|ms|miss|dr|jr|sr|ii|iii|iv)\b/g, ' ').replace(/\s+/g, ' ').trim(); }
  function nameOk(typed, name) {
    if (/\b(llc|l\.l\.c|inc|corp|corporation|company|co|lp|llp|ltd|trust|trustees?|estate|bank|association|church|heirs)\b/i.test(name)) return true;
    var got = plainName(typed).split(/[ ,-]+/).filter(Boolean); if (!got.length) return false; if (got.length > 1) got = got.slice(0, -1);
    return plainName(name).split(/ and | or |[&;\/]/).some(function (p) { var c = p.split(',').map(function (x) { return x.trim(); }).filter(Boolean), w = (c.length > 1 ? c[1] + ' ' + c[0] : c[0] || '').split(/[ -]+/).filter(Boolean); if (!w.length) return true;
      return got.some(function (g) { return near(g, w[0]) || w.length > 2 && w[0].length === 1 && near(g, w[1]); }); });
  }
  function sameName(a, b) { return plainName(a) === plainName(b); }
  /* signs = [{role, name, of, title, sig, at, look, sid}] */
  /* The buyer's side is on the left, everybody else on the right. */
  function sides(signs) { return [signs.filter(function (g) { return g.role === 'buyer'; }), signs.filter(function (g) { return g.role !== 'buyer'; })]; }
  function dated(ms, tz) { return new Date(ms).toLocaleDateString('en-US', { timeZone: tz || 'America/New_York' }); }
  /* Two lines, so the time never breaks in the middle. */
  function record(g) { return ['Signed electronically' + (g.email ? ' by ' + g.email : ''), stamp(g.at, g.tz)]; }
  function shout(b) { var t = b.t.toUpperCase(); return b.k === 'head' && !/[.?!:]$/.test(t) ? t + '.' : t; }

  /* ---------- how a signature looks ----------
     g.look is '0' to '3' (the name in one of the handwriting styles of vendor/sign-fonts.js) or 'd300x100:12,40 13,44;...' (drawn by hand: lines of
     points). A signature from before Dec 25, 2026 has no look and prints in italics. */
  var LOOK = /^(?:[0-3]|d\d{2,4}x\d{2,4}:[\d ,;]{5,3000})$/, FONTS = null;
  function fonts() { if (!FONTS) { if (root.CSIG) FONTS = root.CSIG; else if (typeof module !== 'undefined' && module.exports && typeof require === 'function') try { FONTS = require('./vendor/sign-fonts.js'); } catch (e) {} } return FONTS; }
  /* The path of one signature with y going down, as [[letter, x, y, ...]] in absolute points, and the box it fills. null = show it in italics. */
  function mark(g) {
    if (!g || !LOOK.test(String(g.look || ''))) return null; var out = [], b = [1e9, 1e9, -1e9, -1e9], see = function (x, y) { b = [Math.min(b[0], x), Math.min(b[1], y), Math.max(b[2], x), Math.max(b[3], y)]; };
    if (g.look[0] === 'd') {
      g.look.slice(g.look.indexOf(':') + 1).split(';').forEach(function (l) { l.trim().split(' ').forEach(function (p, i) { p = p.split(','); if (p.length !== 2 || p[1] === '') return; see(+p[0], +p[1]); out.push([i ? 'L' : 'M', +p[0], +p[1]]); }); });
      return out.length < 2 ? null : { pen: 1, p: out, box: b };
    }
    var F = fonts(), at = 0, cx = 0, cy = 0, sx = 0, sy = 0, seen = 0; if (!F) return null; F = F[+g.look];
    String(g.sig || '').replace(/[\u2018\u2019]/g, "'").split('').forEach(function (c) {
      var q = F[c] || F[c.normalize('NFD').charAt(0)]; if (!q) { if (c !== ' ') seen = -1e9; return; } if (q[1]) seen++; cx = cy = 0;
      q[1].replace(/([mlqcz])([^mlqcz]*)/g, function (m, k, n) {
        if (k === 'z') { out.push(['Z']); cx = sx; cy = sy; return; } n = (n.match(/-?\d+/g) || []).map(Number); var o = [k.toUpperCase()];
        for (var i = 0; i < n.length; i += 2) { var x = cx + n[i], y = cy + n[i + 1]; o.push(at + x, -y); see(at + x, -y); } cx += n[n.length - 2]; cy += n[n.length - 1]; if (k === 'm') { sx = cx; sy = cy; } out.push(o);
      }); at += q[0]; });
    return seen > 0 ? { p: out, box: b } : null; // letters the styles do not have (another alphabet): italics
  }
  /* A drawing cannot be read by a program, so the name that was typed for it stands above it. */
  function by(g) { return g.look && g.look[0] === 'd' ? 'Signed by hand by ' + g.sig : 'Signed by:'; }
  function markSvg(g) {
    var m = mark(g); if (!m) return ''; var b = m.box, pad = m.pen ? 4 : 2, w = b[2] - b[0] + 2 * pad, h = b[3] - b[1] + 2 * pad;
    return '<svg class="mk" role="img" aria-label="' + esc(g.sig) + '" viewBox="' + (b[0] - pad) + ' ' + (b[1] - pad) + ' ' + w + ' ' + h + '" preserveAspectRatio="xMinYMid meet"><path d="' + m.p.map(function (c) { return c[0] + c.slice(1).join(' '); }).join('') + '" ' + (m.pen ? 'fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"' : 'fill="currentColor"') + '/></svg>';
  }
  /* Draws it into a box on a page, left, as big as fits. */
  function markPdf(P, g, X, Y, w, h) {
    var m = mark(g); if (!m) return false; var b = m.box, k = Math.min(w / Math.max(1, b[2] - b[0]), h / Math.max(1, b[3] - b[1]), m.pen ? 1 : .085), ox = X - b[0] * k, oy = Y + (h - (b[3] - b[1]) * k) / 2 - b[1] * k, lx = 0, ly = 0;
    m.p.forEach(function (c) { var v = c.slice(1).map(function (n, i) { return (i % 2 ? oy : ox) + n * k; });
      if (c[0] === 'M') P.moveTo(v[0], v[1]); else if (c[0] === 'L') P.lineTo(v[0], v[1]); else if (c[0] === 'C') P.curveTo(v[0], v[1], v[2], v[3], v[4], v[5]); else if (c[0] === 'Q') { P.curveTo(lx + (v[0] - lx) * 2 / 3, ly + (v[1] - ly) * 2 / 3, v[2] + (v[0] - v[2]) * 2 / 3, v[3] + (v[1] - v[3]) * 2 / 3, v[2], v[3]); } else { P.close(); return; } lx = v[v.length - 2]; ly = v[v.length - 1]; });
    if (m.pen) { P.setLineCap('round').setLineJoin('round').setLineWidth(1.1).setDrawColor(0); P.stroke(); P.setLineCap('butt').setLineJoin('miter'); } else { P.setFillColor(0); P.fill(); } return true;
  }

  function html(doc, text, signs) {
    var D = docOf(doc), see = function (x) { return esc(x).replace(/\u27e6(.*?)\u27e7/g, '<mark>$1</mark>'); };
    return '<div class="cd' + (D.bold ? ' cd-b' : '') + '">' + blocks(text).map(function (b) {
      if (b.k === 'rows') return '<div class="cd-f">' + b.r.map(function (r) { return '<div' + ((r[0] + r[1]).length > 40 ? ' class="w"' : '') + '><b>' + see(r[0]) + ':</b> ' + see(r[1]) + '</div>'; }).join('') + '</div>';
      if (b.k === 'title') return '<h1>' + see(shout(b)) + '</h1>'; if (b.k === 'head') return '<h2>' + see(shout(b)) + '</h2>'; if (b.k === 'part') return '<h2 class="r">' + see(shout(b)) + '</h2>';
      return b.k === 'check' ? '<p class="k"><i role="img" aria-label="' + (b.on ? 'Ticked' : 'Not ticked') + '">' + (b.on ? 'x' : '') + '</i>' + see(b.t) + '</p>' : '<p>' + see(b.t) + '</p>'; }).join('') +
      '<div class="cd-s">' + sides(signs).map(function (side) { return '<div>' + side.map(function (g) {
        return '<div class="g"><b>' + esc(D.roles[g.role].toUpperCase()) + ':</b>' + (g.at && mark(g) ? '<div class="l m">Signature: <span data-role="' + g.role + '"><small>' + esc(by(g)) + '</small>' + markSvg(g) + '<small>' + esc(g.sid || '') + '</small></span></div>' : '<div class="l">Signature: <span data-role="' + g.role + '">' + (g.at ? esc(g.sig) : '') + '</span></div>') + 'Print Name: ' + esc(g.name) + (g.title ? '<br>Title: ' + esc(g.title) : '') + (g.of ? '<br>Company: ' + esc(g.of) : '') + '<br>Date: ' + (g.at ? esc(dated(g.at, g.tz)) : '____________________') + (g.at ? '<br><small>' + record(g).map(esc).join('<br>') + '</small>' : '') + '</div>'; }).join('') + '</div>'; }).join('') + '</div></div>';
  }

  /* ---------- PDF (vendor/jspdf.umd.min.js, loaded the first time it is needed) ---------- */
  var lib = null;
  function load() {
    if (root.jspdf && root.CSIG) return Promise.resolve(root.jspdf);
    var get = function (f) { return new Promise(function (ok, no) { var s = document.createElement('script'); s.src = 'vendor/' + f; s.onload = ok; s.onerror = function () { lib = null; no(new Error('The PDF part did not load. Check the internet and try again')); }; document.head.appendChild(s); }); };
    if (!lib) lib = Promise.all([get('jspdf.umd.min.js'), get('sign-fonts.js')]).then(function () { return root.jspdf; });
    return lib;
  }
  /* The built-in PDF fonts have no letters outside Western European ones. */
  function plain(t) { return String(t).replace(/[\u2018\u2019]/g, "'").replace(/[\u201c\u201d]/g, '"').replace(/[\u2013\u2014]/g, '-').replace(/\u2026/g, '...').replace(/\u27e6.*?\u27e7/g, '____________________').replace(/[\u00a0\u2000-\u200b]/g, ' ')
    .replace(/[^\x00-\xff]/g, function (c) { var b = c.normalize('NFD').replace(/[\u0300-\u036f]/g, ''); return /^[\x00-\xff]+$/.test(b) ? b : '?'; }); }
  /* parts = [{doc, text, signs, hash}], one after the other in the same file. id goes at the top of every page.
     Notes on each part how it came out: size, full (how much of each page is used) and cut (sections that had to run on).
     How a paper is laid out: a section never runs over to the next page, and the signatures are the last thing on a page that also holds
     text. To get there with any amount of text, every letter size and line height around the usual one is tried with every way to deal the
     sections out over the pages, and the one that leaves the least empty paper wins. What is left goes between the sections. */
  function pdf(J, parts, id, cert) {
    var P = new J.jsPDF({ unit: 'pt', format: 'letter', compress: true }), W = 612, H = 792, M = 42.5, TOP = 40, END = H - 38, C = END - TOP, F = 'helvetica', first = true;
    var font = function (st, s) { P.setFont(F, st).setFontSize(s); }, cut = function (t, st, s, w) { font(st, s); return P.splitTextToSize(plain(t), w); }, wide = function (t, st, s) { font(st, s); return P.getTextWidth(plain(t)); };
    /* One block at one letter size: the pieces to draw, each {h: height, lines, ...}. after = the space under it. */
    var measure = function (b, D, s, f) {
      var lh = s * f, st = D.bold ? 'bold' : 'normal', full = W - 2 * M - 3;
      if (b.k === 'title') return { k: 'title', s: s * 1.37, ls: cut(shout(b), 'bold', s * 1.37, full), lh: s * 1.75, after: s * .8 };
      if (b.k === 'head' || b.k === 'part') return { k: b.k, s: s, ls: cut(shout(b), 'bold', s, full), lh: lh, pad: b.k === 'part' ? s * .3 : 0, after: b.k === 'part' ? s * .35 : 0 };
      if (b.k === 'check') return { k: 'check', on: b.on, s: s, ls: cut(b.t, st, s, full - 24), lh: lh, after: s * .2 };
      if (b.k === 'p') return { k: 'p', st: st, s: s, ls: cut(b.t, st, s, full), lh: lh, after: s * .3 };
      var out = [], half = full / 2 - 10, left = null;
      b.r.forEach(function (r) {
        var n = plain(r[0]) + ': ', nw = wide(n, 'bold', s) + 1.5, one = nw + wide(r[1], st, s) <= half, c = { n: n, nw: nw, ls: one ? [plain(r[1])] : cut(r[1], st, s, full - nw) };
        if (one && left) { left.push(c); left = null; } else { out.push([c]); left = one ? out[out.length - 1] : null; }
      });
      return { k: 'rows', st: st, s: s, rows: out, lh: lh * 1.08, n: out.reduce(function (a, r) { return a + Math.max.apply(null, r.map(function (c) { return c.ls.length; })); }, 0), after: s * .4 };
    };
    var tall = function (i) { return (i.k === 'rows' ? i.n : i.ls.length) * i.lh + (i.pad || 0); };
    var sum = function (items) { return items.reduce(function (a, i, n) { return a + tall(i) + (n < items.length - 1 ? i.after : 0); }, 0); };
    var draw = function (i, y) {
      var base = i.s * .95, x = M;
      if (i.k === 'rows') { i.rows.forEach(function (r) { r.forEach(function (c, n) { var x0 = M + (n ? (W - 2 * M) / 2 : 0); font('bold', i.s); P.text(c.n, x0, y + base); font(i.st, i.s); c.ls.forEach(function (l, k) { P.text(l, x0 + c.nw, y + base + k * i.lh); }); }); y += Math.max.apply(null, r.map(function (c) { return c.ls.length; })) * i.lh; }); return; }
      if (i.k === 'check') { P.setDrawColor(0).setLineWidth(.8).rect(M + 8, y + base - i.s * .78, i.s * .85, i.s * .85); if (i.on) { font('bold', i.s); P.text('x', M + 8 + i.s * .425, y + base - i.s * .1, { align: 'center' }); } x = M + 24; }
      font(i.k === 'p' || i.k === 'check' ? i.st || 'normal' : 'bold', i.s); i.ls.forEach(function (l, k) { P.text(l, i.k === 'title' ? W / 2 : x, y + base + k * i.lh, i.k === 'title' ? { align: 'center' } : undefined); });
      if (i.k === 'part') P.setDrawColor(190).setLineWidth(.6).line(M, y + i.ls.length * i.lh + i.pad * .6, W - M, y + i.ls.length * i.lh + i.pad * .6);
    };
    /* The signatures. Drawn the same height before and after signing, so the pages do not change. */
    var X2 = M + (W - 2 * M) / 2 + 6, CW = (W - 2 * M) / 2 - 22;
    var fields = function (g, s) { return [['Print Name: ', g.name], ['Title: ', g.title], ['Company: ', g.of]].filter(function (r, n) { return !n || r[1]; }).map(function (r) { return cut(r[0] + (r[1] || ''), 'normal', s, CW); }).reduce(function (a, l) { return a.concat(l); }, []); };
    var signH = function (g, s) { return s * 1.35 * (fields(g, s).length + 1) + s * 6.2 + 21; };
    var signers1 = function (x, s) { return Math.max.apply(null, sides(x.signs).map(function (c) { return c.reduce(function (a, g) { return a + signH(g, s); }, 0); })); };
    var sign = function (x, D, s, y0) {
      sides(x.signs).forEach(function (side, n) { var X = n ? X2 : M, y = y0, lh = s * 1.35;
        side.forEach(function (g) {
          font('bold', s); P.text(plain(D.roles[g.role].toUpperCase()) + ':', X, y + s); var ly = y + s * 5.3, top = y + s * 1.9; font('normal', s); P.text('Signature:', X, ly - 2); var w = P.getTextWidth('Signature: ') + 2;
          x.spots.push({ role: g.role, page: P.getNumberOfPages() - x.from, x: X + w, y: top, w: CW - w, h: ly - top });
          if (g.at && mark(g)) {
            var fx = X + w + 1; P.setDrawColor(63, 95, 191).setLineWidth(1).line(fx, top, fx, ly).line(fx, top, fx + 7, top).line(fx, ly, fx + 7, ly); P.setFont(F, 'bold').setFontSize(5.5); P.text(P.splitTextToSize(plain(by(g)), CW - w - 14)[0], fx + 10, top + 2); if (g.sid) { P.setFont(F, 'normal'); P.text(g.sid, fx + 10, ly + 2); }
            markPdf(P, g, fx + 9, top + 4, CW - w - 14, ly - top - 9); P.setDrawColor(60).setLineWidth(.6);
          } else P.setDrawColor(60).setLineWidth(.6).line(X + w, ly, X + CW, ly);
          if (g.at && !mark(g)) { P.setFont('times', 'italic').setFontSize(17); while (P.getTextWidth(plain(g.sig)) > CW - w - 6 && P.getFontSize() > 7) P.setFontSize(P.getFontSize() - 1); P.text(plain(g.sig), X + w + 4, ly - 4); }
          var yy = ly + lh; fields(g, s).forEach(function (l) { font('normal', s); P.text(l, X, yy); yy += lh; }); P.text('Date:', X, yy); if (g.at) P.text(dated(g.at, g.tz), X + P.getTextWidth('Date: ') + 1, yy); else P.line(X + w, yy + 1, X + CW, yy + 1);
          if (g.at) { font('normal', 6.5); P.setTextColor(90); record(g).map(function (t) { return P.splitTextToSize(plain(t), CW)[0]; }).forEach(function (l, k) { P.text(l, X, yy + 9 + k * 7.5); }); P.setTextColor(0); }
          y += signH(g, s); }); });
    };
    var plan = function (x, D) {
      var bl = blocks(x.text), low = D.atLeast || D.size - 1, best = null, units = [];
      bl.forEach(function (b, n) { if (!n || b.k === 'head' || b.k === 'part') units.push([]); units[units.length - 1].push(b); });
      for (var s = low; s <= D.size + 2.51; s += .25) {
        var one = units.map(function (u) { return u.map(function (b) { return measure(b, D, s, 1.35); }); }), sg = signers1(x, s) + s;
        [1.22, 1.35, 1.48].forEach(function (f) {
          var gap = s * .55, U = [];
          one.forEach(function (u, n) {
            var items = u.map(function (i) { return Object.assign({}, i, i.k === 'title' ? {} : { lh: s * f * (i.k === 'rows' ? 1.08 : 1) }); }), h = sum(items);
            /* Longer than a page can hold: only then a section runs on, between two paragraphs, or inside one that is itself too long. */
            if (h <= (n === units.length - 1 ? C - sg - gap : C)) { U.push({ items: items, h: h, gap: gap }); return; }
            var bits = []; items.forEach(function (i) { if (i.k !== 'p' || i.ls.length < 9) { bits.push(i); return; } for (var a = 0; a < i.ls.length; a += 4) { var e = i.ls.length - a < 8 ? i.ls.length : a + 4; bits.push(Object.assign({}, i, { ls: i.ls.slice(a, e), after: e < i.ls.length ? 0 : i.after })); if (e === i.ls.length) break; } });
            bits.forEach(function (i, k) { if (k === 1 && /^(head|part)$/.test(bits[0].k)) { var l = U[U.length - 1]; l.items.push(i); l.h = sum(l.items); } else U.push({ items: [i], h: tall(i), gap: k ? bits[k - 1].after : gap, tight: k > 0 }); });
          });
          /* cost[n] = the best way to put the first n units on whole pages */
          var N = U.length, cost = [0], from = [0], few = N > 1 ? 1 : 0;
          for (var n = 1; n <= N; n++) { cost[n] = Infinity; var h = n === N ? sg + gap : 0, loose = n === N ? 1 : 0;
            for (var a = n - 1; a >= 0; a--) {
              h += U[a].h + (a < n - 1 ? U[a + 1].gap : 0); if (h > C + .01) break; if (a < n - 1 && !U[a + 1].tight) loose++;
              var free = C - h, left = Math.max(0, free - loose * 13) / C, c = cost[a] + left * left * 60 + free * free / C / C + .02 + (a && U[a].tight ? 1 : 0); if (c < cost[n]) { cost[n] = c; from[n] = a; }
            } }
          if (cost[N] === Infinity) return; var t = cost[N] + Math.pow((s - D.size) / 2.5, 2) * .08 + (s < D.size - .5 ? .3 : 0) + (f === 1.35 ? 0 : .004);
          if (!best || t < best.t - 1e-9) best = { t: t, s: s, U: U, from: from, N: N, sg: sg, gap: gap };
        });
      }
      var pages = [], e = best.N; while (e > 0) { pages.unshift([best.from[e], e]); e = best.from[e]; } best.pages = pages; return best;
    };
    parts.forEach(function (x) {
      var D = docOf(x.doc), B = plan(x, D); if (!first) P.addPage(); first = false; x.from = P.getNumberOfPages(); x.full = []; x.spots = [];
      B.pages.forEach(function (pg, n) {
        if (n) P.addPage(); var last = n === B.pages.length - 1, U = B.U.slice(pg[0], pg[1]), h = last ? B.sg + B.gap : 0, loose = last ? 1 : 0;
        U.forEach(function (u, k) { h += u.h + (k ? u.gap : 0); if (k && !u.tight) loose++; }); var more = loose ? Math.min((C - h) / loose, B.pages.length > 1 ? 16 : 22) : 0, y = TOP;
        U.forEach(function (u, k) { if (k) y += u.gap + (u.tight ? 0 : more); u.items.forEach(function (i, m) { draw(i, y); y += tall(i) + (m < u.items.length - 1 ? i.after : 0); }); });
        if (last) { y += B.gap + more + B.s; sign(x, D, B.s, y); y += B.sg - B.s; }
        x.full.push((y - TOP) / C);
      });
      x.to = P.getNumberOfPages(); x.size = B.s; x.cut = B.U.filter(function (u) { return u.tight; }).length;
    });
    parts.forEach(function (x) { for (var i = x.from; i <= x.to; i++) { P.setPage(i); font('normal', 7); P.setTextColor(60); if (id) P.text('Contract ID: ' + id, 17, 17); P.text(plain(docOf(x.doc).name) + ', page ' + (i - x.from + 1) + ' of ' + (x.to - x.from + 1), W - 17, 17, { align: 'right' }); if (i === x.to && x.hash && x.signs.length && x.signs.every(function (g) { return g.at; })) { font('normal', 6); P.text('Fingerprint of the signed text (SHA-256): ' + x.hash, W / 2, H - 15, { align: 'center' }); } P.setTextColor(0); } });
    if (cert) certificate(P, cert, id, first);
    return P;
  }

  function device(u) { u = String(u || ''); var d = /iPhone/.test(u) ? 'iPhone' : /iPad/.test(u) ? 'iPad' : /Android/.test(u) ? 'Android' : /Windows/.test(u) ? 'Windows computer' : /Mac OS X/.test(u) ? 'Mac' : /Linux|CrOS/.test(u) ? 'Computer' : '', b = /Edg/.test(u) ? 'Edge' : /SamsungBrowser/.test(u) ? 'Samsung Internet' : /CriOS|Chrome/.test(u) ? 'Chrome' : /FxiOS|Firefox/.test(u) ? 'Firefox' : /Safari/.test(u) ? 'Safari' : ''; return [d, b].filter(Boolean).join(', '); }
  /* The last page of a signed PDF: who signed, from where, and everything that happened, in the time zone of the property.
     c = {address, tz, at, site, docs: [{doc, hash}], who: [{role, name, of, title, email, via, sentTo, sent, textedTo, texted, seen, read, device, ip, land, look, sid, sig, signs: [{doc, at}]}]} */
  function certificate(P, c, id, first) {
    var W = 612, M = 42.5, F = 'helvetica', from, y = 0, S = 9, LH = 12.6, t = function (ms) { return stamp(ms, c.tz, 1); }, name = function (d) { return docOf(d).name; }, low = function (s) { return s.charAt(0).toLowerCase() + s.slice(1); };
    var set = function (st, s) { P.setFont(F, st).setFontSize(s || S); }, room = function (h) { if (y + h > 748) { P.addPage(); y = 46; } };
    var row = function (a, b, x, w, kw) { set('normal'); var ls = P.splitTextToSize(plain(b), w - kw); room(ls.length * LH); set('bold'); P.text(plain(a), x, y + S); set('normal'); ls.forEach(function (l, i) { P.text(l, x + kw, y + S + i * LH); }); y += ls.length * LH; };
    var part = function (s) { room(70); y += 12; set('bold', 9.5); P.text(s, M, y + 9); P.setDrawColor(190).setLineWidth(.6).line(M, y + 14, W - M, y + 14); y += 21; };
    if (!first) P.addPage(); from = P.getNumberOfPages(); y = 40; set('bold', 14); P.text('SIGNING CERTIFICATE', W / 2, y + 13, { align: 'center' }); y += 30;
    row('Contract ID', id, M, W - 2 * M, 96); row('Property', c.address, M, W - 2 * M, 96); row('Status', 'Signed by everyone on ' + t(c.at), M, W - 2 * M, 96); row('Time zone', 'All times are in the time zone of the property (' + c.tz.replace(/_/g, ' ') + ')', M, W - 2 * M, 96);
    part('DOCUMENTS'); c.docs.forEach(function (d) { row(name(d.doc), 'Fingerprint of the text (SHA-256): ' + d.hash, M, W - 2 * M, 96); y += 1; });
    part('WHO SIGNED'); c.who.forEach(function (w) {
      var X = M + 190, wide = W - M - X, mail = w.via === 'agent' ? w.sentTo + ' (listing agent, who passed it on)' : w.sentTo || w.email, top, L = [['Name', w.name + (w.title ? ', ' + w.title : '') + (w.of ? ', ' + w.of : '')], w.sig && !sameName(w.sig, w.name) ? ['Signed as', w.sig] : null, ['Role', docOf(c.docs[c.docs.length - 1].doc).roles[w.role]], mail ? ['Email', mail] : null, w.textedTo ? ['Phone', w.textedTo] : null, ['Signed', t(w.signs[w.signs.length - 1].at)], w.role === 'buyer' ? ['Where', 'In the company\'s own system'] : ['Internet address', w.ip ? w.ip + (w.land ? ' (' + w.land + ')' : '') : 'Not recorded'], device(w.device) ? ['Device', device(w.device)] : null, w.role === 'buyer' ? null : ['Agreed', 'To use electronic records and signatures']].filter(Boolean);
      room(L.length * LH + 30); top = y; L.forEach(function (l) { row(l[0], l[1], X, wide, 88); }); var b = Math.max(y, top + 58);
      P.setDrawColor(63, 95, 191).setLineWidth(1).line(M, top + 4, M, top + 50).line(M, top + 4, M + 7, top + 4).line(M, top + 50, M + 7, top + 50); set('bold', 5.5); P.text(P.splitTextToSize(plain(by(w)), 170)[0], M + 10, top + 6); if (w.sid) { set('normal', 5.5); P.text(w.sid, M + 10, top + 52); }
      if (!markPdf(P, { sig: w.sig, look: w.look }, M + 9, top + 9, 160, 36)) { P.setFont('times', 'italic').setFontSize(17); P.text(plain(w.sig), M + 11, top + 34); } y = b + 9; });
    part('HISTORY'); var H = [];
    c.who.forEach(function (w) {
      if (w.sent) H.push([w.sent, w.name, 'Signing link and PDF emailed to ' + w.sentTo + (w.via === 'agent' ? ' (listing agent)' : '')]); if (w.texted) H.push([w.texted, w.name, 'Signing link texted to ' + w.textedTo]); if (w.seen) H.push([w.seen, w.name, 'Opened the link']); if (w.read) H.push([w.read, w.name, 'Read to the end']);
      w.signs.forEach(function (s) { H.push([s.at, w.name, 'Signed the ' + low(name(s.doc)) + (w.role === 'buyer' ? ' for ' + (w.of || 'the buyer') : '')]); }); });
    H.push([c.at + .5, '', 'Everyone has signed']); H.sort(function (a, b) { return a[0] - b[0]; });
    H.forEach(function (h) { set('normal', 8.5); var ls = P.splitTextToSize(plain(h[2]), W - 2 * M - 300), n = P.splitTextToSize(plain(h[1]), 128), k = Math.max(ls.length, n.length, 1); room(k * 11.5 + 2); set('normal', 8.5); P.text(t(Math.floor(h[0])), M, y + 8.5); n.forEach(function (l, i) { P.text(l, M + 166, y + 8.5 + i * 11.5); }); ls.forEach(function (l, i) { P.text(l, M + 300, y + 8.5 + i * 11.5); }); y += k * 11.5 + 2; });
    if (c.site) { part('IS THIS FILE THE ORIGINAL?'); set('normal'); P.splitTextToSize(plain('Open ' + c.site.replace(/^https?:\/\//, '') + ' and choose this PDF file. The page says if anything in the file was changed after everyone signed. Printing the file or saving it again in another program makes a new file, so keep the one you got by email.'), W - 2 * M).forEach(function (l) { P.text(l, M, y + S); y += LH; }); }
    for (var i = from, e = P.getNumberOfPages(); i <= e; i++) { P.setPage(i); set('normal', 7); P.setTextColor(60); P.text('Contract ID: ' + id, 17, 17); P.text('Signing certificate, page ' + (i - from + 1) + ' of ' + (e - from + 1), W - 17, 17, { align: 'right' }); P.setTextColor(0); }
  }

  /* The same pages as pictures (SVG), for the page somebody signs on. Letters are measured with the PDF's own font, so every line ends in the same place.
     Returns [{svg}] in order; parts get the same notes as in pdf(), and spots = where each person signs, in points on a 612 x 792 page. */
  function pages(J, parts, id, cert) {
    function Rec(o) { this.P = new J.jsPDF(o); this.out = [[]]; this.at = 0; this.f = ['helvetica', 'normal', 10]; this.d = '#000'; this.t = '#000'; this.lw = 1; this.path = ''; }
    var c = function (a) { var h = function (n) { return ('0' + Math.round(n).toString(16)).slice(-2); }; return '#' + (a.length > 2 ? h(a[0]) + h(a[1]) + h(a[2]) : h(a[0]) + h(a[0]) + h(a[0])); }, r = function (n) { return Math.round(n * 100) / 100; }, R = Rec.prototype;
    var put = function (k, t) { k.out[k.at].push(t); return k; };
    R.setFont = function (a, b) { this.f[0] = a; this.f[1] = b; this.P.setFont(a, b); return this; }; R.setFontSize = function (s) { this.f[2] = s; this.P.setFontSize(s); return this; }; R.getFontSize = function () { return this.f[2]; };
    R.splitTextToSize = function (t, w) { return this.P.splitTextToSize(t, w); }; R.getTextWidth = function (t) { return this.P.getTextWidth(t); };
    R.setDrawColor = function () { this.d = c(arguments); return this; }; R.setTextColor = function () { this.t = c(arguments); return this; }; R.setFillColor = function () { return this; }; R.setLineWidth = function (w) { this.lw = w; return this; }; R.setLineCap = R.setLineJoin = function () { return this; };
    R.text = function (t, x, y, o) { t = String(t); if (!t.trim()) return this; var a = o && o.align, w = this.getTextWidth(t), bold = this.f[1] === 'bold'; x = a === 'center' ? x - w / 2 : a === 'right' ? x - w : x;
      return put(this, '<text x="' + r(x) + '" y="' + r(y) + '" font-size="' + this.f[2] + '"' + (bold ? ' font-weight="700"' : '') + (this.f[0] === 'times' ? ' font-family="Times New Roman,Times,serif" font-style="italic"' : '') + (this.t === '#000000' || this.t === '#000' ? '' : ' fill="' + this.t + '"') + (t.length > 1 ? ' textLength="' + r(w) + '" lengthAdjust="spacingAndGlyphs"' : '') + '>' + esc(t) + '</text>'); };
    R.line = function (a, b, x, y) { return put(this, '<path d="M' + r(a) + ' ' + r(b) + 'L' + r(x) + ' ' + r(y) + '" stroke="' + this.d + '" stroke-width="' + this.lw + '"/>'); }; R.rect = function (x, y, w, h) { return put(this, '<rect x="' + r(x) + '" y="' + r(y) + '" width="' + r(w) + '" height="' + r(h) + '" fill="none" stroke="' + this.d + '" stroke-width="' + this.lw + '"/>'); };
    ['moveTo', 'lineTo', 'curveTo'].forEach(function (k, i) { R[k] = function () { this.path += 'MLC'[i] + [].map.call(arguments, r).join(' '); return this; }; }); R.close = function () { this.path += 'Z'; return this; };
    R.fill = function () { put(this, '<path d="' + this.path + '"/>'); this.path = ''; return this; }; R.stroke = function () { put(this, '<path d="' + this.path + '" fill="none" stroke="#000" stroke-width="' + this.lw + '" stroke-linecap="round" stroke-linejoin="round"/>'); this.path = ''; return this; };
    R.addPage = function () { this.out.push([]); this.at = this.out.length - 1; return this; }; R.getNumberOfPages = function () { return this.out.length; }; R.setPage = function (n) { this.at = n - 1; return this; };
    return pdf({ jsPDF: Rec }, parts, id, cert).out.map(function (o) { return '<svg class="pg" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 612 792" font-family="Helvetica,Arial,Liberation Sans,sans-serif" text-rendering="geometricPrecision">' + o.join('') + '</svg>'; });
  }

  /* ---------- the offers in an offer email ----------
     Reads the numbers back out of the email the CRM wrote (offerParts in index.html), so the contract carries what was really sent, also after it was changed by hand.
     [{pay, price, sfDown, sfRate, sfPay, sfYears, bal, piti, ryLoan, closeIn}]. What the email does not say is left out. */
  function offers(mail) {
    var t = String(mail || '').replace(/<(br|\/p|\/li|\/ul|\/ol|\/div|\/tr|\/h\d)\b[^>]*>/gi, '\n').replace(/<[^>]+>/g, '').replace(/&nbsp;|\u00a0/g, ' ').replace(/&#39;|&rsquo;/g, "'").replace(/&amp;/g, '&'), out = [], cur = null;
    var d = function (re, l) { var m = re.exec(l); return m ? num(m[1]) : null; }, put = function (k, v) { if (v !== null && cur[k] === undefined) cur[k] = v; };
    t.split('\n').forEach(function (l) {
      l = l.replace(/\s+/g, ' ').trim(); var h = /^(?:\*?OPTION \d+: )?(CASH OFFER|SELLER FINANCE OFFER WITH CASH AT CLOSING|SELLER FINANCE OFFER|MORTGAGE TAKEOVER OFFER|HYBRID OFFER)\b/.exec(l);
      if (h) { cur = { pay: { 'CASH OFFER': 'cash', 'SELLER FINANCE OFFER': 'sf', 'MORTGAGE TAKEOVER OFFER': 'st', 'HYBRID OFFER': 'hy' }[h[1]] || 'ry' }; out.push(cur); return; }
      if (!cur) return;
      put('price', d(/^Purchase Price: \$([\d,.]+)/i, l)); put('sfDown', d(/^(?:Down Payment|Cash to Seller at Closing): \$([\d,.]+)/i, l)); put('sfPay', d(/^Monthly Payment(?: to Seller)?: \$([\d,.]+)/i, l)); put('sfRate', d(/^Interest Rate: ([\d.]+)%/i, l));
      put('sfYears', d(/^Balloon Payment: due at ([\d.]+) years?/i, l)); put('bal', d(/^(?:Existing Loan|Current Mortgage): .*?\(about \$([\d,.]+)\)/i, l)); if (/^Existing Loan/i.test(l)) put('piti', d(/payments of about \$([\d,.]+)/i, l));
      if (/^Seller Carries/i.test(l)) { put('carry', d(/^Seller Carries: \$([\d,.]+)/i, l)); put('sfPay', d(/at \$([\d,.]+)\/mo/i, l)); put('sfRate', d(/([\d.]+)% interest/i, l)); }
      if (/^Seller Finances/i.test(l)) { put('carry', d(/^Seller Finances: \$([\d,.]+)/i, l)); put('sfRate', d(/at ([\d.]+)% interest/i, l)); }
      var y = /^(?:Final Payment to Seller: .* at the end of|Paid in Full: in) ([\d.]+) (year|month)/i.exec(l); if (y) put('sfYears', y[2].toLowerCase() === 'year' ? +y[1] : Math.round(y[1] / 12 * 100) / 100);
      put('ryLoan', d(/new first mortgage of about \$([\d,.]+)/i, l)); put('closeIn', d(/^Closing: (?:\d+ to )?(\d+) days/i, l));
    });
    return out.filter(function (o) { return o.price > 0; }).map(function (o) {
      if (o.pay === 'sf' && o.sfRate === undefined) o.sfRate = 0; // the email leaves the rate out when it is 0%
      /* The email rounds, and calls the loan balance "about". The exact price and cash win, and the balance takes the rounding. */
      var b = o.pay === 'st' ? o.price - o.sfDown : o.pay === 'hy' ? o.price - o.sfDown - o.carry : null; if (b > 0 && (o.bal === undefined || Math.abs(b - o.bal) <= 500)) o.bal = b; // hybrid emails before Dec 25 left the balance out
      if (o.pay === 'st') { if (o.bal > 0 && Math.abs(o.price - o.bal - o.sfDown) > 1) o.off = o.sfDown; delete o.sfDown; } delete o.carry; return o;
    });
  }

  /* ---------- a sheet of deals (CSV) ---------- */
  function csv(t) {
    var rows = [], row = [], c = '', q = false; t = String(t).replace(/^\ufeff/, '');
    var sep = (t.split(/\r?\n/)[0].match(/\t/g) || []).length ? '\t' : ',';
    for (var i = 0; i < t.length; i++) { var x = t[i];
      if (q) { if (x === '"') { if (t[i + 1] === '"') { c += '"'; i++; } else q = false; } else c += x; }
      else if (x === '"') q = true; else if (x === sep) { row.push(c); c = ''; } else if (x === '\n' || x === '\r') { if (x === '\r' && t[i + 1] === '\n') i++; row.push(c); rows.push(row); row = []; c = ''; } else c += x; }
    if (c || row.length) { row.push(c); rows.push(row); }
    return rows.filter(function (r) { return r.some(function (v) { return v.trim(); }); }).map(function (r) { return r.map(function (v) { return v.trim(); }); });
  }
  function csvOut(rows) { return rows.map(function (r) { return r.map(function (v) { v = String(v == null ? '' : v); if (/^[=+\-@\t]/.test(v) && !/^-?\d+(\.\d+)?$/.test(v)) v = "'" + v; return /[",\n\r]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; }).join(','); }).join('\r\n'); }
  var BULK = [['address', 'Address', /^(property )?(street )?address$|^property$/], ['city', 'City', /^city$/], ['state', 'State', /^state$/], ['zip', 'ZIP', /^zip( ?code)?$|^postal/], ['county', 'County', /^county$/], ['parcel', 'Parcel number', /parcel|^apn$/], ['seller', 'Seller name', /^(seller|owner)( name)?( 1)?$/], ['seller2', 'Second seller', /^(second|co)[ -]?(seller|owner)|^(seller|owner)( name)? 2$/], ['sellerEmail', 'Seller email', /^(seller|owner) email$|^email$/], ['sellerPhone', 'Seller phone', /^(seller|owner) phone$|^phone$/], ['price', 'Purchase price', /^(purchase |contract |offer )?(price|amount)$|^offer$/], ['closeDate', 'Closing date', /^clos(e|ing)( date)?$/], ['escrow', 'Title company', /title|escrow/], ['year', 'Year built', /^year/], ['assignee', 'End buyer', /^(end buyer|assignee|cash buyer)( name)?$/], ['assigneeEmail', 'End buyer email', /^(end buyer|assignee|cash buyer) email$/], ['fee', 'Assignment fee', /fee/]];
  function anyDate(s) { s = String(s || '').trim(); if (!s || utc(s)) return s; var m = /^(\d{1,2})\/(\d{1,2})\/(\d{4}|\d{2})$/.exec(s); if (!m || +m[1] > 12 || +m[2] > 31) return ''; return (m[3].length === 2 ? '20' : '') + m[3] + '-' + ('0' + m[1]).slice(-2) + '-' + ('0' + m[2]).slice(-2); }
  /* {deals: [{...}], skipped: [headings nobody uses], bad: [{row, why}]} */
  function bulk(text) {
    var r = csv(text), out = { deals: [], skipped: [], bad: [] }; if (r.length < 2) return out;
    var cols = r[0].map(function (h) { var x = h.toLowerCase().replace(/[_\s]+/g, ' ').trim(), f = BULK.filter(function (b) { return b[2].test(x); })[0]; if (!f && x) out.skipped.push(h); return f && f[0]; });
    r.slice(1).forEach(function (row, i) {
      var d = {}, why = []; cols.forEach(function (k, j) { if (k && row[j]) d[k] = row[j]; });
      if (!d.address) why.push('no address'); if (!d.city || !d.state) why.push('no city or state'); if (!(num(d.price) > 0)) why.push('no price');
      if (d.closeDate) { var c = anyDate(d.closeDate); if (!c) why.push('closing date not readable'); d.closeDate = c; }
      ['price', 'fee'].forEach(function (k) { if (d[k]) d[k] = num(d[k]); }); if (d.state) d.state = d.state.toUpperCase();
      if (why.length) out.bad.push({ row: i + 2, why: why.join(', ') }); else out.deals.push(d);
    });
    return out;
  }
  function sample() { return csvOut([BULK.map(function (b) { return b[1]; }), ['123 Sample St', 'Dayton', 'OH', '45402', 'Montgomery', '', 'Pat Example', '', 'pat@example.com', '', '65000', '', '', '1950', '', '', '10000']]); }

  var X = { DOCS: DOCS, docOf: docOf, add: add, STD: ['purchase', 'sf', 'st', 'hy', 'ry', 'assignment', 'extension', 'cancel'], WAYS: WAYS, way: way, buyId: buyId, carry: carry, problems: problems, offers: offers, NAMES: NAMES, FLAGS: FLAGS, LAWS: LAWS, NOTICE: NOTICE, noticeText: noticeText, rules: rules, docsFor: docsFor, num: num, usd: usd, day: day, addDays: addDays, holiday: holiday, bizDays: bizDays, deadlines: deadlines, full: full, values: values, fill: fill, badTemplate: badTemplate, blocks: blocks, signers: signers, html: html, stamp: stamp, zone: zone, nameOk: nameOk, sameName: sameName, load: load, pdf: pdf, pages: pages, LOOK: LOOK, mark: mark, markSvg: markSvg, setFonts: function (f) { FONTS = f; }, plain: plain, csv: csv, csvOut: csvOut, bulk: bulk, sample: sample };
  if (typeof module !== 'undefined' && module.exports) module.exports = X; else root.CDOCS = X;
})(typeof window === 'undefined' ? this : window);
