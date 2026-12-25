/* Puts the wording and layout (contract-docs.js), the signature styles and the PDF part into one file for the CRM backend, so the PDF in an email is
   the same as the one in the CRM. vendor/jspdf.apps-script.js is vendor/jspdf.umd.min.js written in older JavaScript, because Apps Script does not
   read the newest kind (esbuild vendor/jspdf.umd.min.js --target=es2018 --minify --legal-comments=inline). Run it after changing any of the three: node tools/contract-pdf.js. tests/contracts.test.js checks that it was done. */
const fs = require('fs'), path = require('path'), at = f => path.join(__dirname, '..', f), read = f => fs.readFileSync(at(f), 'utf8').trim();
/* Apps Script has no atob, btoa and TextEncoder, and the PDF part looks for them when it starts. */
const B64 = "var ABC = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/', global = { console: console, btoa: function (s) { var o = ''; for (var i = 0; i < s.length; i += 3) { var n = s.charCodeAt(i) << 16 | (s.charCodeAt(i + 1) || 0) << 8 | (s.charCodeAt(i + 2) || 0); o += ABC[n >> 18 & 63] + ABC[n >> 12 & 63] + (i + 1 < s.length ? ABC[n >> 6 & 63] : '=') + (i + 2 < s.length ? ABC[n & 63] : '='); } return o; }, atob: function (s) { var o = '', b = 0, n = 0; s.replace(/[^A-Za-z0-9+\\/]/g, '').split('').forEach(function (c) { n = n << 6 | ABC.indexOf(c); b += 6; if (b >= 8) { b -= 8; o += String.fromCharCode(n >> b & 255); n &= (1 << b) - 1; } }); return o; } }; function TextEncoder() {} TextEncoder.prototype.encode = function (s) { return new Uint8Array(unescape(encodeURIComponent(s)).split('').map(function (c) { return c.charCodeAt(0); })); }; function TextDecoder() {} TextDecoder.prototype.decode = function (b) { return decodeURIComponent(escape(Array.prototype.map.call(b || [], function (x) { return String.fromCharCode(x); }).join(''))); };";
const wrap = (f, more) => `(function () { var window, self, define, module = { exports: {} }, exports = module.exports; ${more || ''}\n${read(f)}\n; return module.exports; }).call({})`;
const out = `/** Made by tools/contract-pdf.js from contract-docs.js, vendor/sign-fonts.js and vendor/jspdf.apps-script.js. Do not edit here. Nothing in it runs until a PDF is needed. */
var CT_PDF_LIB = null;
function ctPdfLib_() {
  if (CT_PDF_LIB) return CT_PDF_LIB;
  var docs = ${wrap('contract-docs.js')};
  docs.setFonts(${wrap('vendor/sign-fonts.js')});
  return CT_PDF_LIB = { docs: docs, jspdf: ${wrap('vendor/jspdf.apps-script.js', B64)} };
}
`;
if (require.main === module) { fs.writeFileSync(at('apps-script/CRM-backend-contract-pdf.gs'), out); console.log(out.length); }
module.exports = out;
