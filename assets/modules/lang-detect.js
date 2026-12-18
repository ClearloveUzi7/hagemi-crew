/* Language resolution for the console shell.
 *
 * An explicit pick (localStorage `stitu_lang`) always wins. Otherwise only a Chinese host
 * starts in Chinese: every other host locale falls back to English, never to Chinese.
 * A half-translated Chinese shell inside a Japanese or Russian host is worse than English,
 * and the expert roster already has an English edition (assets/agency-agents).
 *
 * Kept as a classic script so stitu_console.html can load it before i18n.js, and as a
 * side-effect-only module so core/lang-detect.test.mjs can import it under node.
 */
(function (root) {
  var SUPPORTED = ['zh', 'en'];

  function pickLang(stored, locales) {
    if (SUPPORTED.indexOf(stored) !== -1) {
      return stored;
    }
    var list = Array.isArray(locales) ? locales : [locales];
    for (var i = 0; i < list.length; i += 1) {
      var tag = String(list[i] || '').toLowerCase();
      if (!tag) {
        continue;
      }
      if (tag.indexOf('zh') === 0) {
        return 'zh';
      }
      if (tag.indexOf('en') === 0) {
        return 'en';
      }
    }
    return 'en';
  }

  root.HagemiLang = { pickLang: pickLang, SUPPORTED: SUPPORTED };
})(typeof window !== 'undefined' ? window : globalThis);
