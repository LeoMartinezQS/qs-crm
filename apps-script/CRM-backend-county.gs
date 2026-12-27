/**
 * Reads a public county property record for the CRM page (Dec 23, 2026). To be added to the CRM backend Apps Script ("QuickSell Homes CRM").
 *
 * 1. Paste everything in this file into the backend (a new file "County.gs" in the same project is fine).
 * 2. doPost fns: add  countyGet: countyGet
 * 3. Deploy > Manage deployments > edit the current web app > Version: New version > Deploy (same /exec link).
 *
 * Why it is here: some county map servers (Cuyahoga and Lucas OH) do not answer from Egypt, and Stark OH answers slowly.
 * The page asks the county itself first and uses this only when that fails or takes too long.
 * It reads the free public map services listed below and nothing else, one lead at a time, and keeps each answer for 6 hours.
 */
var COUNTY_HOSTS = ['jccgis.jccal.org', 'gis.montgomeryal.gov', 'lcaudgis.co.lucas.oh.us', 'scgisa.starkcountyohio.gov', 'gis.cuyahogacounty.gov',
  'maps.lcauditor.com', 'maps.evansvillegis.com', 'gis.indy.gov', 'gis.southbendin.gov', 'dcgis.dekalbcountyga.gov', 'ca.dep.state.fl.us',
  'services.arcgis.com', 'services1.arcgis.com', 'services2.arcgis.com', 'mdgeodata.md.gov', 'services3.arcgis.com', 'services8.arcgis.com', 'services9.arcgis.com',
  'gis.mcassessor.maricopa.gov', 'maps2.dcgis.dc.gov', 'maps.lakecountyil.gov', 'gis.acimap.us', 'www.gis.hctx.net', 'pwgis.chattanooga.gov'];

/** url = a map service query made by costs.js. Returns the matching records: [{attributes: {...}}]. */
function countyGet(k, url) {
  checkKey_(k);
  url = String(url || '');
  var m = url.match(/^https:\/\/([a-z0-9.\-]+)\/[A-Za-z0-9_.\-\/%]*\/rest\/services\/[A-Za-z0-9_.\-\/%]+\/query\?f=json&[^\s#]+$/i);
  if (!m || url.length > 3000 || COUNTY_HOSTS.indexOf(m[1].toLowerCase()) < 0) throw new Error('Not a county record link');
  var cache = CacheService.getScriptCache(), id = 'CG' + Utilities.base64EncodeWebSafe(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, url)), hit = cache.get(id);
  if (hit) return JSON.parse(hit);
  var res = UrlFetchApp.fetch(url, { muteHttpExceptions: true, followRedirects: false });
  if (res.getResponseCode() !== 200) throw new Error('County site error ' + res.getResponseCode());
  var j = JSON.parse(res.getContentText());
  if (j.error) throw new Error('County site refused: ' + (j.error.message || j.error.code));
  var rows = (j.features || []).slice(0, 60).map(function (f) { return { attributes: f.attributes || {} }; }), out = JSON.stringify(rows);
  if (out.length < 90000) cache.put(id, out, 21600);
  return rows;
}
