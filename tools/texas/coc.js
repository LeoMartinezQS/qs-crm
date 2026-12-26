/* Cash on cash of the Texas email homes at the asking price, the DSCR cash tab's way: safe rent, tax after the sale, repairs $0, $10,000 fee, every unit counted.
   The bot runs this before a home may go on the CRM (texas_email.py publish; Leo, Dec 26 2026: nothing from the Texas emails unless it is close to 5%).
   Run: node tools/texas/coc.js report.csv   prints {"lead id": percent}, null when it cannot be worked out */
var fs = require('fs'), b = require('../rentals/build.js'), c = b.page(), out = {};
b.parse(fs.readFileSync(process.argv[2], 'utf8')).forEach(function (x) {
  var v = c.calcDefaults(b.lead(x)); v.repairs = 0;
  out[x.property_id] = v.asking > 0 && v.rent > 0 ? Math.round(c.cCashAt(v, v.asking).coc * 1000) / 10 : null;
});
console.log(JSON.stringify(out));
