'use strict';

/* 語系相容層：字典掛在 window.CW.locales；window.CW.t 保留為目前語系物件 */
window.CW = window.CW || {};
window.CW.locales = window.CW.locales || {};

(function () {
  const FALLBACK = 'zh-TW';
  const SUPPORTED = ['zh-TW', 'en'];

  function normalizeLocale(raw) {
    const v = String(raw || '').trim().replace(/_/g, '-').toLowerCase();
    if (!v) return '';
    if (v === 'zh' || v.startsWith('zh-')) return 'zh-TW';
    if (v === 'en' || v.startsWith('en-')) return 'en';
    return '';
  }

  function detectLocale() {
    const nav = normalizeLocale(navigator.language || (navigator.languages && navigator.languages[0]));
    return nav || FALLBACK;
  }

  let current = detectLocale();

  function dictFor(locale) {
    return window.CW.locales[locale] || window.CW.locales[FALLBACK] || {};
  }

  function t(key) {
    const args = Array.prototype.slice.call(arguments, 1);
    let value = dictFor(current)[key];
    if (value === undefined) value = (window.CW.locales[FALLBACK] || {})[key];
    if (value === undefined) return key;
    return typeof value === 'function' ? value.apply(null, args) : value;
  }

  function setLocale(locale) {
    current = normalizeLocale(locale) || FALLBACK;
    if (document.documentElement) {
      document.documentElement.lang = current === 'en' ? 'en' : 'zh-Hant';
    }
    return current;
  }

  function getLocale() {
    return current;
  }

  /* 穩定的 Proxy：讓 `const T = window.CW.t` 這類舊引用在切換語系後仍能取得最新字典 */
  const localeProxy = new Proxy({}, {
    get: function (_target, prop) {
      return dictFor(current)[prop];
    },
    has: function (_target, prop) {
      return prop in dictFor(current);
    },
    ownKeys: function () {
      return Reflect.ownKeys(dictFor(current));
    },
    getOwnPropertyDescriptor: function (_target, prop) {
      const desc = Object.getOwnPropertyDescriptor(dictFor(current), prop);
      if (!desc) return undefined;
      return { configurable: true, enumerable: desc.enumerable, value: desc.value, writable: false };
    }
  });

  Object.defineProperty(window.CW, 't', {
    configurable: true,
    enumerable: true,
    get: function () { return localeProxy; }
  });

  window.CW.i18n = {
    t: t,
    setLocale: setLocale,
    getLocale: getLocale,
    normalizeLocale: normalizeLocale,
    supported: SUPPORTED.slice(),
    fallback: FALLBACK
  };
})();