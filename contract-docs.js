/* Contracts (Leo, Dec 25 2026): the wording, the state rules, the dates and the PDF. Used by the CRM (contracts.js) and by the
   page a seller or buyer signs on (sign.html). Nothing here talks to the internet.
   The wording was written for the CRM. The one exception is the Ohio notice, which is the form printed in the law itself
   (Ohio Revised Code 5301.95) because the law says the notice has to follow that form.

   There is one contract for each way of paying (WAYS): cash, seller finance, subject to the seller's loan, hybrid (both), and seller
   finance with cash at closing (a new first loan with the seller in second place). They share most sections, so buy() puts them together.
   "| Name | value" lines make the summary table. A template is plain text: "# " is the title, "## " a heading, an empty line starts a new paragraph, {{price}} is filled in,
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
  function buy(way, title) {
    var loan = way === 'st' || way === 'hy', note = way === 'sf' || way === 'hy' || way === 'ry', n = 0;
    var rows = ['| Property | {{fulladdress}}', '| Seller | {{sellers}}', '| Buyer | {{buyerfull}}', '| Purchase price | {{price}}'].concat({
      purchase: ['| Paid | In cash at closing'],
      sf: ['| Cash at closing | {{sfdown}}', '| Seller finances | {{sfcarry}}'],
      st: ['| Seller\'s loan that stays | About {{bal}}, {{piti}} per month', '| Cash to Seller at closing | {{stcash}}'],
      hy: ['| Cash at closing | {{sfdown}}', '| Seller\'s loan that stays | About {{bal}}, {{piti}} per month', '| Seller finances | {{sfcarry}}'],
      ry: ['| Cash to Seller at closing | {{sfdown}}', '{{#owes}}| Seller\'s mortgage paid off | About {{bal}}{{/owes}}', '| Seller finances | {{sfcarry}}, in second place']
    }[way], note ? ['| Payments to Seller | {{sfpay}} per month at {{sfrate}} interest', '{{#early}}| Paid in full | In about {{paidin}}{{/early}}{{^early}}| Last payment | About {{sfballoon}} after {{sfyears}} years{{/early}}'] : [],
      ['| Deposit | {{emd}}', '| Inspection period | {{inspdays}} business days', '| Closing | On or before {{closedate}}', '| Closing costs | {{#buyerpays}}Buyer pays both sides, except commission{{/buyerpays}}{{^buyerpays}}Each side pays its own{{/buyerpays}}']).join('\n');
    var t = ['# ' + title,
'This agreement is between {{sellers}} ("Seller") and {{buyerfull}} ("Buyer"). It takes effect on the date the last of them signs it (the "Effective Date").',
rows,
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
'{{#vacant}}Seller will hand over the Property empty of people and personal belongings at closing.{{/vacant}}{{#tenants}}The Property is sold with its present tenants. Before the inspection period ends, Seller will give Buyer every lease and a record of rents and security deposits, and will transfer the leases and deposits to Buyer at closing.{{/tenants}}',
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
    return t.join('\n\n').replace(/## (?!Additional)/g, function () { return '## ' + (++n) + '. '; });
  }
  /* The way the seller is paid. The key is what the deal keeps in pay (cash = the plain purchase contract). */
  var WAYS = { cash: 'Cash', sf: 'Seller finance', st: 'Sub2', hy: 'Hybrid', ry: 'Royall stack' };
  function way(d) { return WAYS[d && d.pay] ? d.pay : 'cash'; }
  function buyId(d) { var w = way(d); return w === 'cash' ? 'purchase' : w; }

  /* Signed by the seller before a contract that leaves the seller's loan in place. */
  var LOAN = [
'# Notice About Your Mortgage',
'Property: {{fulladdress}}',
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
'This assignment is between {{buyerfull}} ("Assignor") and {{assignee}} ("Assignee"). It takes effect on the date the last of them signs it.',
'## 1. The original agreement',
'Assignor is the buyer in a purchase and sale agreement with {{sellers}} ("Seller"){{#signedon}} dated {{signedon}}{{/signedon}} for the property at {{fulladdress}}{{#county}}, {{county}}{{/county}}{{#parcel}}, parcel number {{parcel}}{{/parcel}} (the "Original Agreement"). The price in the Original Agreement is {{price}}. Assignee has received a copy of it and has read it.',
'{{#creative}}| Purchase price | {{price}}\n{{#st}}| Seller\'s loan that stays | About {{bal}}, {{piti}} per month\n| Cash to Seller at closing | {{stcash}}{{/st}}{{#note}}| Cash to Seller at closing | {{sfdown}}\n{{#hy}}| Seller\'s loan that stays | About {{bal}}, {{piti}} per month\n{{/hy}}{{#owes}}| Seller\'s mortgage paid off | About {{bal}}\n{{/owes}}| Seller finances | {{sfcarry}}\n| Payments to Seller | {{sfpay}} per month at {{sfrate}} interest\n{{#early}}| Paid in full | In about {{paidin}}{{/early}}{{^early}}| Last payment | About {{sfballoon}} after {{sfyears}} years{{/early}}{{/note}}\n| Assignment fee | {{fee}}{{/creative}}',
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
'Property: {{fulladdress}}',
'Ohio law requires a wholesaler acting as a grantee, before entering into a contract or agreement that conveys an interest in residential real property, to provide certain information to the record owner in a conspicuous manner printed in boldface type in a font size not less than twelve points. Failure by a wholesaler to present or complete this form is an unfair or deceptive act or practice. Any person who enters into an agreement that conveys an interest in residential real property to a wholesaler acting as a grantee without receiving this disclosure has a cause of action against the wholesaler. A wholesaler acting as a grantee is prohibited from entering into a binding contract to acquire an interest in residential real property unless this statement is signed and dated by the record owner of the property.',
'The owner acknowledges that the person presenting this document is a wholesaler, as defined by section 5301.95 of the Revised Code, and that all buyers and sellers of real estate are entitled to seek legal or professional advice before entering into any agreement or contract regarding the purchase or sale of property, including an agreement with a wholesaler. A wholesaler is acting on the wholesaler\'s own behalf and does not represent the owner in this transaction. A wholesaler enters assignable contracts with owners and seeks to sell or assign the wholesaler\'s interest for a profit. The wholesaler may assign the wholesaler\'s interest in the purchase contract to a third party without the owner\'s consent before closing. The wholesaler may charge a fee to the third-party buyer separately for profit. The agreed purchase price between the owner and wholesaler may be below market value and is conveyed voluntarily.',
'The owner acknowledges disclosure of the information provided in this form by signing and dating below:'
  ].join('\n\n');

  /* For the other states that want the owner told in writing. Our own words: what each of those laws asks for, in one notice. */
  var OWNER = [
'# Notice to the Property Owner',
'Property: {{fulladdress}}',
'{{buyerfull}} ("Wholesaler") wants to sign a contract to buy this property. Please read this notice before you sign that contract.',
'Wholesaler is a wholesale buyer. After the contract is signed, Wholesaler does not own the property. It holds only an equitable interest, which is the right to buy the property under the contract, and it may not be able to transfer title to anyone else.',
'Wholesaler may assign the contract to another person or company without your consent. Wholesaler intends to market its interest in the contract before closing, and to make a profit from it that you do not share in.',
'Wholesaler acts for itself. It is not your agent, broker or attorney. The price may be below what the property could sell for on the open market. You may talk to an attorney or a real estate agent before you sign anything.',
'By signing below, the owner confirms receiving this notice before signing the contract.'
  ].join('\n\n');
  var TELL = 'If Wholesaler assigns the contract, it will tell you in writing, at least 3 business days ahead, the date the assignment takes effect.';

  var EXTEND = [
'# Extension of the Closing Date',
'This extension is between {{sellers}} ("Seller") and {{buyerfull}} ("Buyer"). It takes effect on the date the last of them signs it.',
'## 1. The agreement',
'Seller and Buyer have a Real Estate Purchase and Sale Agreement{{#signedon}} dated {{signedon}}{{/signedon}} for the property at {{fulladdress}} (the "Agreement").',
'## 2. New closing date',
'Closing now takes place on or before {{newclose}}. Before this extension the date was {{closedate}}.',
'## 3. Everything else',
'All other terms of the Agreement stay the same, and the Agreement stays in effect. This extension may be signed in separate copies and electronically, and those signatures count the same as ink.'
  ].join('\n\n');

  var CANCEL = [
'# Cancellation and Release',
'This cancellation is between {{sellers}} ("Seller") and {{buyerfull}} ("Buyer"). It takes effect on the date the last of them signs it.',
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
    notice: { name: 'Owner notice', for: 'notice', text: OHIO, bold: true, size: 12, roles: { seller: 'Property owner', seller2: 'Property owner', buyer: 'Wholesaler' } },
    loan: { name: 'Mortgage notice', for: 'notice', text: LOAN, size: 12, roles: ROLES.purchase },
    purchase: { name: 'Purchase contract', for: 'purchase', text: buy('purchase', 'Real Estate Purchase and Sale Agreement'), size: 11, roles: ROLES.purchase },
    sf: { name: 'Seller finance contract', for: 'purchase', text: buy('sf', 'Purchase and Sale Agreement With Seller Financing'), size: 11, roles: ROLES.purchase },
    st: { name: 'Sub2 contract', for: 'purchase', text: buy('st', 'Purchase and Sale Agreement Subject to Seller\'s Loan'), size: 11, roles: ROLES.purchase },
    hy: { name: 'Hybrid contract', for: 'purchase', text: buy('hy', 'Purchase and Sale Agreement Subject to Seller\'s Loan, With Seller Financing'), size: 11, roles: ROLES.purchase },
    ry: { name: 'Stack contract', for: 'purchase', text: buy('ry', 'Purchase and Sale Agreement With Cash at Closing and Seller Financing'), size: 11, roles: ROLES.purchase },
    assignment: { name: 'Assignment', for: 'assignment', text: ASSIGN, size: 11, roles: ROLES.assignment },
    extension: { name: 'Extension', for: 'seller', text: EXTEND, size: 11, roles: ROLES.seller },
    cancel: { name: 'Cancellation', for: 'seller', text: CANCEL, size: 11, roles: ROLES.seller }
  };
  /* The second extension on one contract is extension:2. Your own templates are added with add(). */
  function docOf(k) { return DOCS[String(k).split(':')[0]]; }
  function add(id, name, f, text) { id = String(id).split(':')[0]; if (ROLES[f] && (!DOCS[id] || DOCS[id].own)) DOCS[id] = { own: true, name: String(name), for: f, text: text || '', size: 11, roles: ROLES[f] }; return DOCS[id]; }

  /* [field, what the preview and the missing list call it]. Every {{field}} a template may use. */
  var NAMES = { sellers: 'seller name', buyerfull: 'your company', buyer: 'your company', fulladdress: 'property address', county: 'county', parcel: 'parcel number', legal: 'legal description', includes: 'what is included', price: 'purchase price', emd: 'deposit', emddays: 'days for the deposit', emdfrom: 'when the deposit days start', escrow: 'title company', inspdays: 'inspection days', closedate: 'closing date', sfdown: 'down payment', sfcarry: 'amount the seller finances', sfrate: 'interest rate', sfpay: 'monthly payment', sfyears: 'years until the last payment', sfballoon: 'last payment', paidin: 'time until it is paid', bal: 'what is owed on the seller\'s loan', piti: 'monthly payment on the seller\'s loan', stcash: 'cash to the seller', lender: 'seller\'s mortgage company', loanstate: 'if the seller is behind on the loan', ryloan: 'new first loan', selleremail: 'seller email', sellerphone: 'seller phone', buyeremail: 'your email', buyerphone: 'your phone', extra: 'additional terms', assignee: 'end buyer name', fee: 'assignment fee', total: 'price plus fee', adeposit: 'end buyer deposit', adepositdays: 'days for the end buyer deposit', signedon: 'date of the purchase contract', aextra: 'additional terms for the assignment', newclose: 'new closing date' };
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
      sellers: [d.seller, d.seller2].filter(Boolean).join(' and '), buyer: d.buyer, buyerfull: [d.buyer, d.buyerType].filter(Boolean).join(', '), fulladdress: d.address && d.city && d.state ? full(d) : '',
      county: d.county ? (/county|parish|borough/i.test(d.county) ? d.county : d.county + (stateOf(d) === 'LA' ? ' Parish' : ' County')) : '', parcel: d.parcel, legal: d.legal, includes: d.includes,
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
    return String(text).split(/\n\s*\n/).map(function (p) { p = p.trim(); return !p ? null : /^# /.test(p) ? { k: 'title', t: p.slice(2) } : /^## /.test(p) ? { k: 'head', t: p.slice(3) } : /^\| /.test(p) ? { k: 'rows', r: p.split('\n').filter(function (l) { return /^\| /.test(l); }).map(function (l) { var i = l.indexOf(' | ', 2); return i < 0 ? [l.slice(2).trim(), ''] : [l.slice(2, i).trim(), l.slice(i + 3).trim()]; }) } : { k: 'p', t: p.replace(/\s*\n\s*/g, ' ') }; }).filter(Boolean);
  }
  /* Who signs. One line per person: {role, name, title, email}. */
  function signers(kind, d) {
    var me = { role: 'buyer', name: d.signer || '', title: d.signerTitle || '', of: d.buyer || '', email: d.buyerEmail || '' };
    if (/^assign/.test(docOf(kind).for)) return [{ role: 'assignee', name: d.assigneeSigner || d.assignee || '', of: d.assigneeSigner && d.assigneeSigner !== d.assignee ? d.assignee : '', email: d.assigneeEmail || '' }, me];
    return [{ role: 'seller', name: d.seller || '', email: d.sellerEmail || '' }].concat(d.seller2 ? [{ role: 'seller2', name: d.seller2, email: d.seller2Email || '' }] : [], [me]);
  }

  function esc(v) { return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function stamp(ms) { return new Date(ms).toLocaleString('en-US', { timeZone: 'America/New_York', year: 'numeric', month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit' }) + ' Eastern'; }
  /* signs = [{role, name, of, title, sig, at}] */
  function html(doc, text, signs) {
    var D = docOf(doc);
    return '<div class="cd' + (D.bold ? ' cd-b' : '') + '">' + blocks(text).map(function (b) { var see = function (x) { return esc(x).replace(/\u27e6(.*?)\u27e7/g, '<mark>$1</mark>'); }, t; if (b.k === 'rows') return '<table class="cd-t"><tbody>' + b.r.map(function (r) { return '<tr><th scope="row">' + see(r[0]) + '</th><td>' + see(r[1]) + '</td></tr>'; }).join('') + '</tbody></table>'; t = see(b.t); return b.k === 'title' ? '<h1>' + t + '</h1>' : b.k === 'head' ? '<h2>' + t + '</h2>' : '<p>' + t + '</p>'; }).join('') +
      '<div class="cd-s">' + signs.map(function (s) { return '<div><div class="cd-l">' + (s.at ? '<span>' + esc(s.sig) + '</span>' : '') + '</div><b>' + esc(D.roles[s.role]) + '</b> ' + esc([s.name, s.title, s.of].filter(Boolean).join(', ')) + '<br><small>' + (s.at ? 'Signed electronically ' + esc(stamp(s.at)) : 'Date') + '</small></div>'; }).join('') + '</div></div>';
  }

  /* ---------- PDF (vendor/jspdf.umd.min.js, loaded the first time it is needed) ---------- */
  var lib = null;
  function load() {
    if (root.jspdf) return Promise.resolve(root.jspdf);
    if (!lib) lib = new Promise(function (ok, no) { var s = document.createElement('script'); s.src = 'vendor/jspdf.umd.min.js'; s.onload = function () { ok(root.jspdf); }; s.onerror = function () { lib = null; no(new Error('The PDF part did not load. Check the internet and try again')); }; document.head.appendChild(s); });
    return lib;
  }
  /* The built-in PDF fonts have no letters outside Western European ones. */
  function plain(t) { return String(t).replace(/[\u2018\u2019]/g, "'").replace(/[\u201c\u201d]/g, '"').replace(/[\u2013\u2014]/g, '-').replace(/\u2026/g, '...').replace(/\u27e6.*?\u27e7/g, '____________________').replace(/[\u00a0\u2000-\u200b]/g, ' ')
    .replace(/[^\x00-\xff]/g, function (c) { var b = c.normalize('NFD').replace(/[\u0300-\u036f]/g, ''); return /^[\x00-\xff]+$/.test(b) ? b : '?'; }); }
  /* parts = [{doc, text, signs, hash}], one after the other in the same file. id goes in the footer. */
  function pdf(J, parts, id) {
    var P = new J.jsPDF({ unit: 'pt', format: 'letter', compress: true }), W = 612, H = 792, M = 72, y = M, first = true;
    var page = function () { P.addPage(); y = M; }, room = function (h) { if (y + h > H - M) page(); };
    var write = function (t, size, style, gap, center) {
      P.setFont('times', style).setFontSize(size); var lh = size * 1.32, ls = P.splitTextToSize(plain(t), W - 2 * M);
      ls.forEach(function (l, i) { room(i === 0 && ls.length > 1 ? 2 * lh : lh); P.setFont('times', style).setFontSize(size); P.text(l, center ? W / 2 : M, y + size, center ? { align: 'center' } : undefined); y += lh; }); y += gap;
    };
    /* The summary: thin black lines, the name on the left and the value on the right. */
    var grid = function (rows, size, style) {
      var lh = size * 1.32, L = 165, line = function () { P.setDrawColor(0).setLineWidth(.5).line(M, y, W - M, y); }; line();
      rows.forEach(function (r) {
        P.setFont('times', 'bold').setFontSize(size); var a = P.splitTextToSize(plain(r[0]), L - 10); P.setFont('times', style); var b = P.splitTextToSize(plain(r[1]), W - 2 * M - L - 6), h = Math.max(a.length, b.length) * lh + 7;
        if (y + h > H - M) { page(); line(); } P.setFontSize(size); P.setFont('times', 'bold'); a.forEach(function (l, i) { P.text(l, M + 4, y + size + 2 + i * lh); }); P.setFont('times', style); b.forEach(function (l, i) { P.text(l, M + L, y + size + 2 + i * lh); }); y += h; line();
      }); y += 10;
    };
    parts.forEach(function (x) {
      var D = docOf(x.doc), s = D.size, st = D.bold ? 'bold' : 'normal'; if (!first) page(); first = false;
      x.from = P.getNumberOfPages();
      blocks(x.text).forEach(function (b) { if (b.k === 'title') write(b.t, 16, 'bold', 12, true); else if (b.k === 'rows') grid(b.r, s, st); else if (b.k === 'head') { room(s * 5); y += 3; write(b.t, s, 'bold', 2); } else write(b.t, s, st, 7); });
      y += 12; room(74 + 76 * (x.signs.length - 1)); // the signatures stay together on one page
      x.signs.forEach(function (g) {
        room(74);
        if (g.at) { P.setFont('times', 'italic').setFontSize(17); P.text(plain(g.sig), M + 4, y + 24); }
        P.setDrawColor(60).setLineWidth(.7).line(M, y + 30, M + 270, y + 30).line(M + 300, y + 30, W - M, y + 30);
        P.setFont('times', st).setFontSize(s); if (g.at) P.text(new Date(g.at).toLocaleDateString('en-US', { timeZone: 'America/New_York' }), M + 304, y + 25);
        P.text(plain(D.roles[g.role] + ': ' + [g.name, g.title, g.of].filter(Boolean).join(', ')), M, y + 44, { maxWidth: 290 }); P.text('Date', M + 300, y + 44); y += 76;
      });
      if (x.signs.length && x.signs.every(function (g) { return g.at; })) {
        room(60 + 26 * x.signs.length); write('Signing record', 10, 'bold', 2);
        x.signs.forEach(function (g) { write(g.name + (g.email ? ' (' + g.email + ')' : '') + ' typed "' + g.sig + '" and agreed to sign electronically on ' + stamp(g.at) + '.', 9, 'normal', 1); });
        if (x.hash) write('Fingerprint of the text (SHA-256): ' + x.hash, 8, 'normal', 0);
      }
      x.to = P.getNumberOfPages();
    });
    parts.forEach(function (x) { for (var i = x.from; i <= x.to; i++) { P.setPage(i); P.setFont('times', 'normal').setFontSize(9).setTextColor(90); P.text(docOf(x.doc).name + (id ? ', ' + id : ''), M, H - 36); P.text('Page ' + (i - x.from + 1) + ' of ' + (x.to - x.from + 1), W - M, H - 36, { align: 'right' }); P.setTextColor(0); } });
    return P;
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

  var X = { DOCS: DOCS, docOf: docOf, add: add, STD: ['purchase', 'sf', 'st', 'hy', 'ry', 'assignment', 'extension', 'cancel'], WAYS: WAYS, way: way, buyId: buyId, carry: carry, problems: problems, offers: offers, NAMES: NAMES, FLAGS: FLAGS, LAWS: LAWS, NOTICE: NOTICE, noticeText: noticeText, rules: rules, docsFor: docsFor, num: num, usd: usd, day: day, addDays: addDays, holiday: holiday, bizDays: bizDays, deadlines: deadlines, full: full, values: values, fill: fill, badTemplate: badTemplate, blocks: blocks, signers: signers, html: html, stamp: stamp, load: load, pdf: pdf, plain: plain, csv: csv, csvOut: csvOut, bulk: bulk, sample: sample };
  if (typeof module !== 'undefined' && module.exports) module.exports = X; else root.CDOCS = X;
})(typeof window === 'undefined' ? this : window);
