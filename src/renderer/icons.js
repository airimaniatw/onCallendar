'use strict';

/* ISO 風格線性圖示集 */
window.CW = window.CW || {};

window.CW.icons = (function () {
  const P = {
    'chevron-left': '<path d="M14.5 5.5 8 12l6.5 6.5"/>',
    'chevron-right': '<path d="M9.5 5.5 16 12l-6.5 6.5"/>',
    'chevron-down': '<path d="M5.5 9.5 12 16l6.5-6.5"/>',
    'chevron-up': '<path d="M5.5 14.5 12 8l6.5 6.5"/>',
    search: '<circle cx="10.8" cy="10.8" r="6.3"/><path d="M15.5 15.5 20.5 20.5"/>',
    x: '<path d="M6.5 6.5l11 11M17.5 6.5l-11 11"/>',
    close: '<path d="M6 6l12 12M18 6L6 18"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    calendar: '<rect x="3.5" y="5.5" width="17" height="15" rx="0"/><path d="M3.5 10h17M8 3.5v4M16 3.5v4"/>',
    clock: '<circle cx="12" cy="12" r="8.2"/><path d="M12 7.4V12l3.2 2"/>',
    clipboard: '<rect x="5" y="4.5" width="14" height="16" rx="0"/><path d="M9 4.5V3h6v1.5M8.5 10h7M8.5 13.5h7M8.5 17h4"/>',
    settings: '<circle cx="12" cy="12" r="3.1"/><path d="M19.4 13.5a7.7 7.7 0 0 0 0-3l1.7-1.3-1.9-3.3-2 .8a7.6 7.6 0 0 0-2.6-1.5L14.3 3h-4.6l-.3 2.2a7.6 7.6 0 0 0-2.6 1.5l-2-.8L2.9 9.2l1.7 1.3a7.7 7.7 0 0 0 0 3l-1.7 1.3 1.9 3.3 2-.8a7.6 7.6 0 0 0 2.6 1.5l.3 2.2h4.6l.3-2.2a7.6 7.6 0 0 0 2.6-1.5l2 .8 1.9-3.3z"/>',
    pin: '<path d="M9 4h6l-1 5 4 4v1H6v-1l4-4z"/><path d="M12 14v6"/>',
    minimize: '<path d="M5 12h14"/>',
    map: '<path d="M12 21s6.5-5.6 6.5-11a6.5 6.5 0 1 0-13 0C5.5 15.4 12 21 12 21z"/><circle cx="12" cy="10" r="2.4"/>',
    external: '<path d="M14 4h6v6M20 4l-8.5 8.5"/><path d="M18 14v5.5H4.5V6H10"/>',
    bell: '<path d="M12 3.5a5.6 5.6 0 0 0-5.6 5.6v4L4.6 16h14.8l-1.8-2.9v-4A5.6 5.6 0 0 0 12 3.5z"/><path d="M10 19a2 2 0 0 0 4 0"/>',
    repeat: '<path d="M4 9.5A3.5 3.5 0 0 1 7.5 6H18"/><path d="M15.5 3.5 18.5 6l-3 2.5"/><path d="M20 14.5a3.5 3.5 0 0 1-3.5 3.5H6"/><path d="M8.5 20.5 5.5 18l3-2.5"/>',
    trash: '<path d="M4.5 7h15M9.5 7V4h5v3"/><path d="M6.5 7l1 13h9l1-13"/>',
    check: '<path d="M5 12.5 10 17.5 19 6.5"/>',
    edit: '<path d="M4.5 19.5h4l10-10-4-4-10 10z"/><path d="M14.5 5.5l4 4"/>',
    monitor: '<rect x="3" y="5" width="18" height="12" rx="0"/><path d="M9 20h6M12 17v3"/>',
    lock: '<rect x="5" y="10.5" width="14" height="9.5" rx="0"/><path d="M8.5 10.5V7.5a3.5 3.5 0 0 1 7 0v3"/>',
    unlock: '<rect x="5" y="10.5" width="14" height="9.5" rx="0"/><path d="M8.5 10.5V7.5a3.5 3.5 0 0 1 6.6-1.6"/>',
    opacity: '<circle cx="12" cy="12" r="8.2"/><path d="M12 3.8a8.2 8.2 0 0 1 0 16.4z" fill="currentColor" stroke="none"/>',
    today: '<circle cx="12" cy="12" r="8.2"/><circle cx="12" cy="12" r="2.6" fill="currentColor" stroke="none"/>',
    eye: '<path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z"/><circle cx="12" cy="12" r="2.8"/>',
    pointer: '<path d="M6 3.5l12 8.5-5.5 1.2 3 6-2.4 1.1-3-6L6 18z"/>',
    grid: '<rect x="4" y="4" width="6.5" height="6.5" rx="0"/><rect x="13.5" y="4" width="6.5" height="6.5" rx="0"/><rect x="4" y="13.5" width="6.5" height="6.5" rx="0"/><rect x="13.5" y="13.5" width="6.5" height="6.5" rx="0"/>',
    undo: '<path d="M4.5 9.5h10a4.5 4.5 0 0 1 0 9H9.5"/><path d="M8 5.5 4.5 9.5 8 13.5"/>',
    rowtop: '<rect x="4" y="4" width="16" height="5" rx="0"/><path d="M12 20v-8"/><path d="M8.5 15.5 12 12l3.5 3.5"/>',
    refresh: '<path d="M20 12a8 8 0 1 1-2.34-5.66"/><path d="M20 4v5h-5"/>'
  };

  function svg(name, cls) {
    const body = P[name];
    if (!body) return '';
    return `<svg class="ico${cls ? ' ' + cls : ''}" viewBox="0 0 24 24" aria-hidden="true">${body}</svg>`;
  }

  /* 把 <button data-icon="xxx"> 的內容補上圖示 */
  function hydrate(root) {
    (root || document).querySelectorAll('[data-icon]').forEach((el) => {
      if (el.dataset.iconDone === '1') return;
      const cls = el.dataset.iconCls || '';
      el.innerHTML = svg(el.dataset.icon, cls);
      el.dataset.iconDone = '1';
    });
  }

  return { svg, hydrate, names: Object.keys(P) };
})();