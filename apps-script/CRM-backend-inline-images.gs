/**
 * Signature logos built into the offer email (Dec 20, 2026). Added to the CRM backend ("QuickSell Homes CRM"), v19.
 * Why: a spam test (mail-tester, 9.5/10) flagged the offer for remote images and for being mostly images.
 * Images hosted on lh3.googleusercontent.com are fetched once (cached 6 hours) and attached inline (cid:),
 * so the email carries its own logos instead of loading them from Google's servers.
 * If a logo can't be fetched, that one stays a normal remote image, so a send never fails because of it.
 *
 * In sendOffer, after opts is built:
 *   var inl = inlineSigImages_(html); html = inl.html; opts.htmlBody = html;
 *   if (Object.keys(inl.images).length) opts.inlineImages = inl.images;
 */
function inlineSigImages_(html) {
  var images = {}, n = 0, cache = CacheService.getScriptCache();
  html = String(html || '').replace(/src="(https:\/\/lh3\.googleusercontent\.com\/d\/([\w-]+))"/g, function (all, url, id) {
    try {
      var key = 'IMG' + id, b64 = cache.get(key), type = cache.get(key + 't') || 'image/png';
      if (!b64) {
        var res = UrlFetchApp.fetch(url, { muteHttpExceptions: true, followRedirects: true });
        if (res.getResponseCode() !== 200) return all;
        var blob = res.getBlob(); type = blob.getContentType() || 'image/png';
        b64 = Utilities.base64Encode(blob.getBytes());
        if (b64.length < 95000) { cache.put(key, b64, 21600); cache.put(key + 't', type, 21600); }
      }
      var cid = 'sig' + (++n);
      images[cid] = Utilities.newBlob(Utilities.base64Decode(b64), type, cid + (/jpe?g/.test(type) ? '.jpg' : '.png'));
      return 'src="cid:' + cid + '"';
    } catch (e) { return all; }
  });
  return { html: html, images: images };
}
