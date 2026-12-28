'use strict';

/* 設定面板：頁籤分區，每個頁籤左右兩欄，面板本身不產生整頁捲軸 */
window.CW = window.CW || {};

window.CW.settings = (function () {
  const ICONS = window.CW.icons;
  const T = window.CW.t;
  /* 熱鍵黑白灰名單統一由共用策略模組判定，避免字串比對跨檔漂移 */
  const POLICY = window.CW.hotkeyPolicy;
  let settingsOpen = false;

  function normalizeRevealMode(value) {
    return String(value || '').toLowerCase() === 'hover' ? 'hover' : 'none';
  }

  function h(tag, attrs, ...children) {
    const e = document.createElement(tag);
    if (attrs) {
      Object.keys(attrs).forEach((k) => {
        const v = attrs[k];
        if (v === null || v === undefined) return;
        if (k === 'class') e.className = v;
        else if (k === 'style') e.style.cssText = v;
        else if (k === 'text') e.textContent = v;
        else if (k === 'value') e.value = v;
        else if (k === 'checked') e.checked = Boolean(v);
        else if (k.startsWith('on') && typeof v === 'function') {
          e.addEventListener(k.slice(2).toLowerCase(), v);
        } else e.setAttribute(k, v);
      });
    }
    children.flat().forEach((c) => {
      if (c === null || c === undefined || c === false) return;
      e.appendChild(typeof c === 'string' || typeof c === 'number'
        ? document.createTextNode(String(c)) : c);
    });
    return e;
  }

  function label(text, control, help) {
    return h('div', { class: 'field', 'data-help': help || text }, h('label', { text }), control);
  }

  function selectEl(options, value, onChange) {
    const sel = document.createElement('select');
    let hasAliases = false;
    options.forEach(([val, txt, aliases]) => {
      const o = document.createElement('option');
      o.value = val;
      o.textContent = txt;
      if (aliases && aliases.length) {
        o.dataset.aliases = Array.isArray(aliases) ? aliases.join(' ') : String(aliases);
        hasAliases = true;
      }
      if (String(val) === String(value)) o.selected = true;
      sel.appendChild(o);
    });
    sel.addEventListener('change', () => onChange(sel.value));
    /* 下拉自身的上下方向鍵只改變選項，不冒泡到主畫面的翻月快捷鍵 */
    sel.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowUp' || e.key === 'ArrowDown' || e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
        e.stopPropagation();
      }
    });
    if (hasAliases) bindSelectAliasSearch(sel);
    return sel;
  }

  /* 讓原生 select 的鍵盤定位同時支援顯示文字與別名（例如 tw／hant／中文／taiwan） */
  function bindSelectAliasSearch(sel) {
    let buffer = '';
    let timer = null;
    let pending = false;

    const clearBuffer = () => {
      buffer = '';
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
    };
    const commit = () => {
      if (!pending) return;
      pending = false;
      sel.dispatchEvent(new Event('change', { bubbles: true }));
    };

    sel.addEventListener('keydown', (e) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key === 'Enter') {
        if (pending) {
          e.preventDefault();
          commit();
        }
        return;
      }
      if (e.key.length !== 1) return;

      buffer += e.key.toLowerCase();
      if (timer) clearTimeout(timer);
      timer = setTimeout(clearBuffer, 900);

      const needle = buffer;
      const match = Array.from(sel.options).find((opt) => {
        const label = String(opt.textContent || '').toLowerCase();
        const aliases = String(opt.dataset.aliases || '').toLowerCase();
        if (label.startsWith(needle)) return true;
        return aliases.split(/[\s,;/|]+/).some((alias) => alias && alias.startsWith(needle));
      });
      if (!match) return;

      e.preventDefault();
      if (sel.selectedIndex !== match.index) {
        sel.selectedIndex = match.index;
        pending = true;
      }
    });

    sel.addEventListener('blur', () => {
      commit();
      clearBuffer();
    });
  }

  function checkEl(text, checked, onChange, help) {
    const input = h('input', { type: 'checkbox' });
    input.checked = Boolean(checked);
    input.addEventListener('change', () => onChange(input.checked));
    const line = h('label', { class: 'check-line', 'data-help': help || text }, input, h('span', { text }));
    line.inputEl = input;
    return line;
  }

  function colorEl(value, onChange, opts = {}) {
    const btn = h('button', {
      class: 'color-chip' + (opts.compact ? ' calendar-color-chip' : ''),
      type: 'button'
    });
    const paint = (v) => {
      const hex = window.CW.pickers.normalizeHex(v) || '#2b2b2b';
      const r = parseInt(hex.slice(1, 3), 16);
      const g = parseInt(hex.slice(3, 5), 16);
      const b = parseInt(hex.slice(5, 7), 16);
      const luma = 0.299 * r + 0.587 * g + 0.114 * b;
      btn.dataset.value = hex;
      btn.style.background = hex;
      btn.style.color = luma > 160 ? '#111111' : '#ffffff';
      btn.style.textShadow = luma > 160 ? 'none' : '0 1px 2px rgba(0, 0, 0, 0.65)';
      btn.textContent = opts.compact ? '' : hex.toUpperCase();
      btn.title = opts.label || hex.toUpperCase();
      btn.setAttribute('aria-label', opts.label || hex.toUpperCase());
    };
    paint(value);
    btn.setValue = paint;
    btn.addEventListener('click', () => {
      window.CW.pickers.colorPicker(btn, btn.dataset.value, (v) => {
        paint(v);
        onChange(v);
      });
    });
    return btn;
  }

  const ACTIONS = [
    ['none', 'actionNone'],
    ['raiseOnce', 'actionRaiseOnce'],
    ['pin', 'actionPin'],
    ['newEvent', 'actionNewEvent'],
    ['importClipboard', 'actionImportClipboard'],
    ['bubble', 'actionBubble'],
    ['search', 'actionSearch'],
    ['settings', 'actionSettings'],
    ['menu', 'actionMenu']
  ];

  const HOVER_ACTIONS = [
    ['none', 'actionNone'],
    ['raiseOnce', 'actionRaiseOnce'],
    ['pin', 'actionPin'],
    ['bubble', 'actionBubble']
  ];

  const HOTKEY_ITEMS = [
    ['raiseOnce', 'hotkeyRaiseOnce'],
    ['pin', 'hotkeyPin'],
    ['newEvent', 'hotkeyNewEvent'],
    ['importClipboard', 'hotkeyImportClipboard'],
    ['search', 'hotkeySearch'],
    ['bubble', 'hotkeyBubble'],
  ];
  const LOCAL_HOTKEY_ITEMS = [
    ['localRaiseOnce', 'localHotkeyRaiseOnce'],
    ['localPin', 'localHotkeyPin'],
    ['localNewEvent', 'localHotkeyNewEvent'],
    ['localImportClipboard', 'localHotkeyImportClipboard'],
    ['localSearch', 'localHotkeySearch']
  ];
  function accelFromEvent(e) {
    const k = e.key;
    if (['Control', 'Shift', 'Alt', 'Meta'].includes(k)) return '';
    const mods = [];
    if (e.ctrlKey) mods.push('Ctrl');
    if (e.altKey) mods.push('Alt');
    if (e.shiftKey) mods.push('Shift');
    if (e.metaKey) mods.push('Super');
    let key = '';
    if (/^[a-zA-Z]$/.test(k)) key = k.toUpperCase();
    else if (/^[0-9]$/.test(k)) key = k;
    else if (/^f\d{1,2}$/i.test(k)) key = k.toUpperCase();
    else {
      const map = {
        ' ': 'Space', ArrowUp: 'Up', ArrowDown: 'Down', ArrowLeft: 'Left', ArrowRight: 'Right',
        Enter: 'Return', Escape: 'Escape', Tab: 'Tab', Backspace: 'Backspace', Delete: 'Delete',
        Home: 'Home', End: 'End', PageUp: 'PageUp', PageDown: 'PageDown',
        '-': '-', '=': '=', ',': ',', '.': '.', '/': '/', ';': ';', "'": "'",
        '[': '[', ']': ']', '\\': '\\', '`': '`'
      };
      key = map[k] || '';
    }
    if (!key || !mods.length) return '';
    const order = ['Ctrl', 'Alt', 'Shift', 'Super'];
    const ordered = order.filter((m) => mods.includes(m));
    return ordered.concat(key).join('+');
  }

  async function open(opts) {
    opts = opts || {};
    const root = document.getElementById('modal-root');
    /* 防止非同步讀取設定期間重複開啟，導致主進程 modalDepth 只增不減 */
    if (settingsOpen || root.querySelector('.modal.settings')) return;
    settingsOpen = true;
    root.innerHTML = '';
    /* 先佔住 modal 狀態，避免非同步讀取期間跨視窗點擊把主視窗降層 */
    try { window.api.win.modal(true); } catch { /* ignore */ }

    let openedOk = false;
    let mask = null;
    let modal = null;
    let paneWrap = null;
    let tabBtns = null;
    let TABS = null;
    let activate = null;
    let selLocale = null;
    let closeSettings = null;
    let settingsKeyHandler = null;
    let authEl = null;
    let restoreAuthHint = null;

    try {
      let s = await window.api.settings.get();
      const notify = () => opts.onChanged && opts.onChanged(s);
      const save = async (patch) => {
        s = await window.api.settings.save(patch);
        notify();
        return s;
      };

      const calendarColorOf = (key, fallback) => {
        const map = s.calendarColors && typeof s.calendarColors === 'object' ? s.calendarColors : {};
        const custom = String(map[key] || '').trim();
        if (/^#[0-9a-fA-F]{6}$/.test(custom)) return custom;
        const base = String(fallback || '').trim();
        if (/^#[0-9a-fA-F]{6}$/.test(base)) return base;
        return document.documentElement.dataset.theme === 'light' ? '#000000' : '#FFFFFF';
      };

      const auth = await window.api.auth.status();

      let authStateOff = null;
      let zoneWatch = null;
      let closed = false;
      closeSettings = () => {
        if (closed) return;
        closed = true;
        settingsOpen = false;
        if (settingsKeyHandler) {
          window.removeEventListener('keydown', settingsKeyHandler, true);
          document.removeEventListener('keydown', settingsKeyHandler, true);
          settingsKeyHandler = null;
        }
        if (zoneWatch) {
          clearInterval(zoneWatch);
          zoneWatch = null;
        }
        if (authStateOff) { authStateOff(); authStateOff = null; }
        /* 關閉設定頁時強制卸載錄鍵監聽，避免 body 殘留 hk-recording 吞掉主畫面按鍵 */
        hkLeaveHandlers.forEach((fn) => { try { fn(); } catch { /* ignore */ } });
        if (hkCaptureHandler) { document.removeEventListener('keydown', hkCaptureHandler, true); hkCaptureHandler = null; }
        if (hkKeyUpHandler) { document.removeEventListener('keyup', hkKeyUpHandler, true); hkKeyUpHandler = null; }
        hkRecordingKey = '';
        document.body.classList.remove('hk-recording');
        window.CW.pickers.closeAll();
        root.innerHTML = '';
        try { window.api.win.modal(false); } catch { /* ignore */ }
      };

      /* ---------- 頁籤容器 ---------- */
      const tabsBar = h('div', { class: 'set-tabs', role: 'tablist', 'aria-label': T.tabDisplay });
      paneWrap = h('div', { class: 'set-pane', tabindex: '-1' });

      const panes = {};
      tabBtns = {};
      TABS = ['display', 'pinning', 'toolbar', 'hotkey', 'font', 'google', 'env'];
      const TAB_LABELS = {
        display: 'tabDisplay',
        pinning: 'tabPinning',
        toolbar: 'tabToolbar',
        hotkey: 'tabHotkey',
        font: 'tabFont',
        google: 'tabGoogle',
        env: 'tabEnv'
      };

      activate = (key, focusTab = false) => {
        try { window.CW.pickers.closeAll(); } catch { /* ignore */ }
        const active = document.activeElement;
        const focusWasInTabs = Boolean(active && tabsBar.contains(active));
        const focusWasInPane = Boolean(active && paneWrap.contains(active));
        Object.keys(panes).forEach((k) => { panes[k].hidden = k !== key; });
        Object.keys(tabBtns).forEach((k) => {
          const btn = tabBtns[k];
          const on = k === key;
          btn.classList.toggle('on', on);
          btn.setAttribute('aria-selected', on ? 'true' : 'false');
          btn.tabIndex = on ? 0 : -1;
        });
        paneWrap.scrollTop = 0;
        paneWrap.scrollLeft = 0;
        restoreAuthHint();
        /* 點頁籤、鍵盤切頁或內容重繪時，都把焦點留在目標頁籤 */
        if (focusTab || focusWasInTabs || focusWasInPane) {
          tabBtns[key].focus({ preventScroll: true });
        }
        if (key === 'pinning') {
          refreshZoneHint();
          if (!zoneWatch) zoneWatch = setInterval(refreshZoneHint, 800);
        } else if (zoneWatch) {
          clearInterval(zoneWatch);
          zoneWatch = null;
        }
      };

      TABS.forEach((key) => {
        const tabId = `set-tab-${key}`;
        const paneId = `set-pane-${key}`;
        const b = h('button', {
          class: 'set-tab',
          type: 'button',
          role: 'tab',
          id: tabId,
          'aria-controls': paneId,
          'aria-selected': 'false',
          tabindex: '-1',
          text: T[TAB_LABELS[key]] || key
        });
        b.dataset.tabKey = key;
        b.addEventListener('click', () => activate(key));
        tabBtns[key] = b;
        tabsBar.appendChild(b);
        const pane = h('div', { class: 'set-cols', role: 'tabpanel', id: paneId, 'aria-labelledby': tabId });
        if (key === 'pinning') pane.classList.add('pinning-pane');
        if (key === 'hotkey') pane.classList.add('hotkey-pane');
        if (key === 'font') pane.classList.add('font-pane');
        pane.hidden = true;
        panes[key] = pane;
        paneWrap.appendChild(pane);
      });

      const col = (...kids) => h('div', { class: 'set-col' }, ...kids);

      /* ================= 顯示設定 ================= */
      const localeOptions = [
        ['', T.localeSystem, ['system', 'auto', 'follow', '系統', '系统', '預設', '默认']],
        ['zh-TW', T.localeZhTW, ['tw', 'hant', 'zh-hant', '中文', '繁體', '繁体', '台灣', '台湾', 'taiwan', 'traditional', 'chinese']],
        ['en', T.localeEn, ['us', 'en', 'english', '英文', '英語', '英语']]
      ];
      const selTheme = selectEl([
        ['dark', T.themeDark || 'Dark'],
        ['light', T.themeLight || 'Light']
      ], (s.appearance.theme === 'light' ? 'light' : 'dark'), async (v) => {
        await save({ appearance: { theme: v } });
        if (opts.onRerender) opts.onRerender();
      });

      selLocale = selectEl(localeOptions, s.appearance.locale === 'auto' ? '' : (s.appearance.locale || ''), async (v) => {
        const activeTab = TABS.find((k) => tabBtns[k] && tabBtns[k].getAttribute('aria-selected') === 'true') || 'display';
        const focusLocale = document.activeElement === selLocale;
        s.appearance.locale = v;
        if (window.CW.i18n) window.CW.i18n.setLocale(v || navigator.language);
        await save({ appearance: { locale: v } });
        if (opts.onRerender) opts.onRerender();
        closeSettings();
        await open(Object.assign({}, opts, {
          initialTab: activeTab,
          focusTab: !focusLocale,
          focusLocale
        }));
      });

      /* 非語言選單的方向鍵只在本控件內切換，阻止冒泡到主畫面的換月快捷鍵 */
      paneWrap.addEventListener('keydown', (e) => {
        const sel = e.target && e.target.closest ? e.target.closest('select') : null;
        if (!sel || sel === selLocale) return;
        if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown' && e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
        e.stopPropagation();
        const atStart = sel.selectedIndex <= 0;
        const atEnd = sel.selectedIndex >= sel.options.length - 1;
        if (((e.key === 'ArrowUp' || e.key === 'ArrowLeft') && atStart)
          || ((e.key === 'ArrowDown' || e.key === 'ArrowRight') && atEnd)) {
          e.preventDefault();
        }
      });

      const selMode = selectEl([
        ['month', T.optMonth], ['week', T.optWeek]
      ], s.view.mode, (v) => save({ view: { mode: v } }).then(() => opts.onRerender && opts.onRerender()));

      const weeksOptions = [
        ['auto', T.autoWeeks],
        ['3', T.weeksN(3)], ['4', T.weeksN(4)], ['5', T.weeksN(5)], ['6', T.weeksN(6)]
      ];
      const selWeeks = selectEl(weeksOptions, String(s.view.weeksMode || 'auto'),
        (v) => save({ view: { weeksMode: v, weeks: v === 'auto' ? s.view.weeks : Number(v) } })
          .then(() => opts.onRerender && opts.onRerender()));

      const selStart = selectEl([['0', T.optSunday], ['1', T.optMonday]], s.view.weekStartsOn,
        (v) => save({ view: { weekStartsOn: Number(v) } }).then(() => opts.onRerender && opts.onRerender()));

      const chkWk = checkEl(T.chkWeekNo, s.view.showWeekNumbers,
        (v) => save({ view: { showWeekNumbers: v } }).then(() => opts.onRerender && opts.onRerender()));

      const chkHi = checkEl(T.chkHighlightWeek, s.view.highlightCurrentWeek,
        (v) => save({ view: { highlightCurrentWeek: v } }).then(() => opts.onRerender && opts.onRerender()));

      const chkTime = checkEl(T.chkShowTime, s.view.showTime,
        (v) => save({ view: { showTime: v } }).then(() => opts.onRerender && opts.onRerender()));

      const chkAutoStart = checkEl(T.autoStart, false,
        async (v) => {
          try {
            const state = await window.api.setAutoStart(v);
            chkAutoStart.inputEl.checked = Boolean(state && state.enabled);
          } catch {
            chkAutoStart.inputEl.checked = false;
          }
        }, T.autoStartHint);
      chkAutoStart.title = T.autoStartHint || '';
      chkAutoStart.inputEl.title = T.autoStartHint || '';
      try {
        const autoStart = await window.api.getAutoStart();
        chkAutoStart.inputEl.checked = Boolean(autoStart && autoStart.enabled);
      } catch { /* ignore */ }

      const chkToday = checkEl(T.markToday, s.view.highlightToday !== false,
        (v) => save({ view: { highlightToday: v } }).then(() => opts.onRerender && opts.onRerender()));

      const themeIsLight = s.appearance.theme === 'light';
      const todayBg = colorEl(s.view.todayBg || (themeIsLight ? '#e3edf9' : '#2b2b2b'), (v) => save({ view: { todayBg: v } }).then(() => opts.onRerender && opts.onRerender()));
      const todayColor = colorEl(s.view.todayColor || (themeIsLight ? '#2f6fb0' : '#5b9dd9'), (v) => save({ view: { todayColor: v } }).then(() => opts.onRerender && opts.onRerender()));

      const chkSearch = checkEl(T.showSearch, s.view.showSearch !== false,
        (v) => save({ view: { showSearch: v } }).then(() => opts.onRerender && opts.onRerender()));

      const opVal = h('span', { class: 'hint', text: `${Math.round((s.appearance.opacity || 0.9) * 100)}%` });
      const rngOp = h('input', { type: 'range', min: '0.3', max: '1', step: '0.05' });
      rngOp.value = String(s.appearance.opacity || 0.9);
      rngOp.addEventListener('input', () => {
        opVal.textContent = `${Math.round(Number(rngOp.value) * 100)}%`;
        window.api.win.setOpacity(Number(rngOp.value));
      });
      rngOp.addEventListener('change', () => save({ appearance: { opacity: Number(rngOp.value) } }));

      const chkNever = checkEl(T.neverTransparent, s.appearance.neverTransparent,
        (v) => {
          s.appearance.neverTransparent = v;
          syncEdgeState();
          return save({ appearance: { neverTransparent: v } })
            .then(() => window.api.win.setOpacity(v ? 1 : s.appearance.opacity))
            .then(() => opts.onRerender && opts.onRerender());
        });

      const syncOpacityState = (never = Boolean(s.appearance.neverTransparent)) => {
        const off = Boolean(never);
        const hint = T.neverTransparentHint || T.neverTransparent || '';
        [rngOp, selRevealA, selRevealB, dwellInput, edgeSize, cueColor, cueOpacity].forEach((control) => {
          control.disabled = off;
          if (off) control.title = hint;
          else control.removeAttribute('title');
          const field = control.closest('.field');
          if (field) {
            field.classList.toggle('is-disabled', off);
            if (off) field.title = hint;
            else field.removeAttribute('title');
          }
        });
        [chkRevealCtrl, chkRevealAlt].forEach((line) => {
          line.inputEl.disabled = off;
          if (off) line.title = hint;
          else line.removeAttribute('title');
        });
        Object.keys(zoneBtns).forEach((key) => {
          zoneBtns[key].disabled = off;
          if (off) zoneBtns[key].title = hint;
          else zoneBtns[key].removeAttribute('title');
        });
      };
      const rawRevealMode = String(s.appearance.revealMode || '').toLowerCase();
      const revealMode = normalizeRevealMode(rawRevealMode);
      s.appearance.revealMode = revealMode;
      const revealOptions = [
        ['hover', T.revealHover], ['none', T.revealNone]
      ];
      const onRevealChange = async (v) => {
        const next = normalizeRevealMode(v);
        selRevealA.value = next;
        selRevealB.value = next;
        s.appearance.revealMode = next;
        await save({ appearance: { revealMode: next } });
        syncEdgeState();
      };
      const selRevealA = selectEl(revealOptions, revealMode, onRevealChange);
      const selRevealB = selectEl(revealOptions, revealMode, onRevealChange);
      const legacyRevealHint = h('div', {
        class: 'hint',
        hidden: rawRevealMode !== 'click' && rawRevealMode !== 'disabled'
      }, T.revealLegacyClick || '');

      /* ================= 顯示與視窗 ================= */
      const displays = await window.api.win.displays();
      const dispOpts = displays.map((d) => [d.id, `${d.label}${d.primary ? T.primaryDisplaySuffix : ''}`]);
      const selDisp = selectEl(dispOpts, s.window.displayId || (displays[0] && displays[0].id),
        async (v) => {
          await save({ window: { displayId: v } });
          await window.api.win.moveToDisplay(v);
        });

      let desktopChecked = Boolean(s.window.desktopSize);
      const syncDesktopChecks = () => {
        chkDesktopDisplay.inputEl.checked = desktopChecked;
      };
      const onDesktopChange = async (v) => {
        desktopChecked = v;
        syncDesktopChecks();
        await save({ window: { desktopSize: v } });
        await window.api.win.setDesktopSize(v);
      };
      const chkDesktopDisplay = checkEl(T.desktopSize, desktopChecked, onDesktopChange);

      const chkLock = checkEl(T.allowDragResize, !s.appearance.locked, async (v) => {
        await save({ appearance: { locked: !v } });
        await window.api.win.setLocked(!v);
        document.getElementById('app').classList.toggle('locked', !v);
      });

      const chkSnap = checkEl(T.allowSnap, s.appearance.snapEdge !== false,
        async (v) => { await save({ appearance: { snapEdge: v } }); });

      /* 釘選＝常駐最上層，避免被其他視窗遮蓋；取消後回到一般層級 */
      const chkPin = checkEl(T.pinTop, Boolean(s.alwaysOnTop),
        async (v) => {
          s.alwaysOnTop = v;
          await window.api.win.alwaysOnTop(v);
          if (opts.onChanged) opts.onChanged(await window.api.settings.get());
        });

      const revealMods = Object.assign({ ctrl: false, alt: false }, s.appearance.revealMods || {});
      const modHint = h('div', { class: 'hint' }, T.modBothHint || '');
      const syncModHint = () => {
        const both = Boolean(revealMods.ctrl && revealMods.alt);
        modHint.hidden = !both;
        const bothHint = T.ctrlAltHoverHint || T.modBothHint || '';
        /* 底部藍字按實際勾選組合取文案，雙勾時明確要求同時按住 Ctrl + Alt。 */
        chkRevealCtrl.dataset.help = both ? bothHint : T.ctrlHoverHint;
        chkRevealAlt.dataset.help = both ? bothHint : T.altHoverHint;
      };
      const revealModsPrefix = T.revealModsPrefix
        ? h('span', { class: 'cue-checks-prefix', text: T.revealModsPrefix })
        : null;
      const chkRevealCtrl = checkEl(T.ctrlHover, revealMods.ctrl,
        (v) => { revealMods.ctrl = v; syncModHint(); return save({ appearance: { revealMods: { ctrl: v, alt: revealMods.alt } } }); },
        T.ctrlHoverHint);
      const chkRevealAlt = checkEl(T.altHover, revealMods.alt,
        (v) => { revealMods.alt = v; syncModHint(); return save({ appearance: { revealMods: { ctrl: v, alt: revealMods.alt } } }); },
        T.altHoverHint);
      syncModHint();

      const dwellInput = h('input', { type: 'number', min: '0', max: '2000', step: '50' });
      dwellInput.value = String(Number(s.appearance.edgeDwellMs) || 0);
      dwellInput.addEventListener('change', () => {
        const v = Math.max(0, Math.min(2000, Number(dwellInput.value) || 0));
        dwellInput.value = String(v);
        s.appearance.edgeDwellMs = v;
        save({ appearance: { edgeDwellMs: v } });
      });

      const edgeSize = h('input', { type: 'number', min: '0', max: '64', step: '1' });
      edgeSize.value = String(Number(s.appearance.edgeTriggerSize) || 0);
      edgeSize.addEventListener('change', () => {
        const v = Math.max(0, Math.min(64, Number(edgeSize.value) || 0));
        edgeSize.value = String(v);
        s.appearance.edgeTriggerSize = v;
        save({ appearance: { edgeTriggerSize: v } });
        syncEdgeState();
      });

      const cueColor = colorEl(s.appearance.edgeCueColor || '#5b9dd9',
        (v) => save({ appearance: { edgeCueColor: v } }));

      const cuePctRaw = Math.round((s.appearance.edgeCueOpacity == null ? 0.85 : s.appearance.edgeCueOpacity) * 100);
      const cuePct = Number.isFinite(cuePctRaw) ? Math.max(1, Math.min(100, cuePctRaw)) : 50;
      let lastValidCuePct = cuePct;
      let lastSavedCuePct = cuePct;
      const cueOpacity = h('input', { type: 'number', min: '1', max: '100', step: '1', class: 'cue-opacity-input' });
      cueOpacity.value = String(cuePct);

      const cuePctFromInput = () => {
        const raw = String(cueOpacity.value).trim();
        if (!raw) return null;
        const n = Number(raw);
        return Number.isFinite(n) ? Math.max(1, Math.min(100, n)) : null;
      };

      /* 輸入過程中只更新預覽，不重寫輸入框，允許先輸入 3 再補成 30 */
      const previewCueOpacity = () => {
        const pct = cuePctFromInput();
        if (pct == null) return;
        document.documentElement.style.setProperty('--edge-cue-opacity', String(pct / 100));
      };

      /* 失焦或變更時再 clamp 並儲存；空白/非數字回填上一個合法值 */
      const commitCueOpacity = () => {
        const raw = String(cueOpacity.value).trim();
        const n = raw ? Number(raw) : NaN;
        const valid = raw !== '' && Number.isFinite(n);
        const pct = valid ? Math.max(1, Math.min(100, n)) : lastValidCuePct;
        cueOpacity.value = String(pct);
        lastValidCuePct = pct;
        s.appearance.edgeCueOpacity = pct / 100;
        document.documentElement.style.setProperty('--edge-cue-opacity', String(pct / 100));
        if (!valid || pct !== lastSavedCuePct) {
          lastSavedCuePct = pct;
          save({ appearance: { edgeCueOpacity: s.appearance.edgeCueOpacity } });
        }
      };

      cueOpacity.addEventListener('input', previewCueOpacity);
      cueOpacity.addEventListener('change', commitCueOpacity);
      cueOpacity.addEventListener('blur', commitCueOpacity);

      const chkEscUnpin = checkEl(T.escUnpin, s.appearance.escUnpin !== false,
        (v) => save({ appearance: { escUnpin: v } }),
        T.escUnpinHint);

      const ZONES = [
        ['nw', T.zoneNW], ['n', T.zoneN], ['ne', T.zoneNE],
        ['w', T.zoneW], ['c', T.zoneOff], ['e', T.zoneE],
        ['sw', T.zoneSW], ['s', T.zoneS], ['se', T.zoneSE]
      ];
      const zoneGrid = h('div', { class: 'zone-grid' });
      const zoneAlert = h('div', { class: 'zone-alert', hidden: 'hidden' },
        h('div', { class: 'zone-alert-title', text: T.zoneMisfit }),
        h('div', { class: 'zone-alert-body' }));
      const zoneHint = h('div', { class: 'hint' });
      const zoneBtns = {};
      const zonesOf = (a) => {
        if (Array.isArray(a.edgeZones) && a.edgeZones.length) return a.edgeZones;
        return a.edgeZone && a.edgeZone !== 'c' ? [a.edgeZone] : [];
      };
      const paintZone = () => {
        const cur = zonesOf(s.appearance);
        Object.keys(zoneBtns).forEach((k) => {
          zoneBtns[k].classList.toggle('on', k === 'c' ? cur.length === 0 : cur.includes(k));
        });
      };
      async function refreshZoneHint() {
        const zs = zonesOf(s.appearance);
        const clearWarn = () => Object.keys(zoneBtns).forEach((k) => zoneBtns[k].classList.remove('is-warn'));
        const size = Math.max(0, Math.min(64, Number(s.appearance.edgeTriggerSize) || 0));
        if (size <= 0) {
          clearWarn();
          zoneAlert.hidden = true;
          zoneHint.hidden = false;
          zoneHint.className = 'hint set-bad';
          zoneHint.textContent = T.zoneZeroHint;
          return;
        }
        if (!zs.length) {
          clearWarn();
          zoneAlert.hidden = true;
          zoneHint.hidden = false;
          zoneHint.className = 'hint';
          zoneHint.textContent = T.zoneNoneHint;
          return;
        }
        let b = null;
        let ds = [];
        try { b = await window.api.win.getBounds(); ds = await window.api.win.displays(); } catch { /* ignore */ }
        if (!b || !ds || !ds.length) return;
        const cx = b.x + b.width / 2;
        const cy = b.y + b.height / 2;
        const disp = ds.find((x) => cx >= x.bounds.x && cx < x.bounds.x + x.bounds.width
          && cy >= x.bounds.y && cy < x.bounds.y + x.bounds.height) || ds[0];
        const wa = disp.workArea || disp.bounds;
        const threshold = 24;
        const near = {
          n: Math.abs(b.y - wa.y) <= threshold,
          s: Math.abs(b.y + b.height - (wa.y + wa.height)) <= threshold,
          w: Math.abs(b.x - wa.x) <= threshold,
          e: Math.abs(b.x + b.width - (wa.x + wa.width)) <= threshold
        };
        const zoneEdges = {
          nw: ['n', 'w'], n: ['n'], ne: ['n', 'e'], w: ['w'], e: ['e'],
          sw: ['s', 'w'], s: ['s'], se: ['s', 'e']
        };
        const spans = ds.some((x) => x !== disp
          && b.x < x.bounds.x + x.bounds.width && b.x + b.width > x.bounds.x
          && b.y < x.bounds.y + x.bounds.height && b.y + b.height > x.bounds.y);
        const warnZones = spans ? zs.slice() : zs.filter((z) => (zoneEdges[z] || []).some((e) => !near[e]));
        Object.keys(zoneBtns).forEach((k) => zoneBtns[k].classList.toggle('is-warn', warnZones.includes(k)));
        if (spans) {
          zoneAlert.hidden = false;
          zoneAlert.querySelector('.zone-alert-title').textContent = T.zoneMisfit;
          zoneAlert.querySelector('.zone-alert-body').textContent = '';
          zoneHint.hidden = true;
        } else if (warnZones.length) {
          zoneAlert.hidden = false;
          zoneAlert.querySelector('.zone-alert-title').textContent = warnZones.length === zs.length
            ? T.zoneMisfit
            : T.zoneMisfitPartial;
          zoneAlert.querySelector('.zone-alert-body').textContent = '';
          zoneHint.hidden = true;
        } else {
          zoneAlert.hidden = true;
          zoneHint.hidden = false;
          zoneHint.className = 'hint set-ok';
          zoneHint.textContent = T.zoneFit;
        }
      }
      ZONES.forEach(([key, text]) => {
        const b = h('button', { class: 'zone-btn', type: 'button', 'data-help': T.zoneHelp },
          h('span', { text }),
          h('span', { class: 'zone-mark', text: '' }));
        b.addEventListener('click', async () => {
          const cur = zonesOf(s.appearance);
          const next = key === 'c'
            ? []
            : (cur.includes(key) ? cur.filter((x) => x !== key) : [...cur, key]);
          s.appearance.edgeZones = next;
          s.appearance.edgeZone = next.length === 1 ? next[0] : 'c';
          paintZone();
          await save({ appearance: { edgeZones: next, edgeZone: s.appearance.edgeZone } });
          refreshZoneHint();
          syncEdgeState();
        });
        zoneBtns[key] = b;
        zoneGrid.appendChild(b);
      });

      function syncEdgeState() {
        const never = Boolean(s.appearance.neverTransparent);
        syncOpacityState(never);
        const off = never || zonesOf(s.appearance).length === 0
          || Math.max(0, Math.min(64, Number(s.appearance.edgeTriggerSize) || 0)) <= 0
          || s.appearance.revealMode === 'none';
        const cueHint = never ? (T.neverTransparentHint || '') : (T.cueHelp2 || '');
        [cueColor, cueOpacity].forEach((control) => {
          control.disabled = off;
          if (off) control.title = cueHint;
          else control.removeAttribute('title');
          const field = control.closest('.field');
          if (field) field.classList.toggle('is-disabled', off);
        });
      }
      syncEdgeState();

      panes.display.innerHTML = '';
      panes.display.append(
        col(
          h('div', { class: 'section-title', text: T.sectionView }),
          h('div', { class: 'theme-locale-row' },
            h('div', { class: 'theme-locale-col' }, label(T.theme, selTheme)),
            h('div', { class: 'theme-locale-col' }, label(T.localeLabel, selLocale))
          ),
          label(T.viewLabel, selMode),
          label(T.monthWeeks, selWeeks),
          label(T.weekStart, selStart),
          chkWk,
          chkHi,
          chkTime,
          chkAutoStart
        ),
        col(
          h('div', { class: 'section-title', text: T.sectionWindowSize }),
          chkDesktopDisplay,
          label(T.displayLabel, selDisp),
          chkLock,
          chkSnap,
          chkSearch,
          h('div', { class: 'section-title', text: T.markToday }),
          chkToday,
          label(T.todayBg, todayBg),
          label(T.todayColor, todayColor)
        )
      );

      /* ================= 釘選置頂與透明度 ================= */
      panes.pinning.append(
        col(
          h('div', { class: 'section-title', text: T.sectionPin }),
          h('div', { class: 'hint', text: T.pinHint }),
          chkPin,
          h('div', { class: 'section-title', text: T.sectionExitBehavior }),
          chkEscUnpin,
          h('div', { class: 'hint', text: T.exitHint }),
          h('div', { class: 'section-title', text: T.sectionOpacity }),
          label(T.opacityIdle, h('div', { class: 'row', style: 'align-items:center;gap:8px' }, rngOp, opVal)),
          chkNever,
          label(T.revealLabel, selRevealB, T.revealHintSync)
        ),
        col(
          h('div', { class: 'section-title', text: T.sectionEdgeWake }),
          label(T.triggerLabel, selRevealA, T.revealHintMode),
          legacyRevealHint,
          h('div', { class: 'cue-checks' }, revealModsPrefix, chkRevealCtrl, chkRevealAlt),
          modHint,
          h('div', { class: 'field cue-two-col' },
            h('div', { class: 'cue-two-col-item', 'data-help': T.cueHelpDwell },
              h('label', { text: T.dwellLabel }),
              dwellInput),
            h('div', { class: 'cue-two-col-item', 'data-help': T.cueHelpDistance },
              h('label', { text: T.edgeSizeLabel }),
              edgeSize)),
          h('div', { class: 'field cue-inline' },
            h('div', { class: 'cue-inline-item', 'data-help': T.cueColorHelp },
              h('label', { text: T.cueColorLabel }),
              cueColor),
            h('div', { class: 'cue-inline-item', 'data-help': T.cueOpacityHelp },
              h('label', { text: T.cueOpacityLabel }),
              cueOpacity)),
          h('div', { class: 'field zone-field' },
            h('label', { text: T.zoneTitle }),
            zoneGrid),
          zoneAlert,
          zoneHint
        )
      );
      paintZone();
      refreshZoneHint();

      /* ================= 工具列圖示設定 ================= */
      const behaviors = Object.assign({
        click: 'bubble', dblclick: 'raiseOnce', rightClick: 'menu',
        ctrlClick: 'pin', ctrlRightClick: 'menu', hover: 'bubble'
      }, s.tray.behaviors || {});

      const persistBehavior = async (patch) => {
        const next = Object.assign({}, s.tray, { behaviors: Object.assign({}, s.tray.behaviors || {}, patch) });
        await save({ tray: next });
        await window.api.tray.setBehavior({
          enabled: next.enabled, trigger: next.trigger, action: next.action, behaviors: next.behaviors
        });
      };

      const mkActionSelect = (key, list) => selectEl(
        list.map(([v, labelKey]) => [v, T[labelKey] || labelKey]),
        behaviors[key],
        (v) => persistBehavior({ [key]: v })
      );

      panes.toolbar.append(
        col(
          h('div', { class: 'section-title', text: T.mouseSection }),
          label(T.leftClick, mkActionSelect('click', ACTIONS)),
          label(T.leftDoubleClick, mkActionSelect('dblclick', ACTIONS)),
          label(T.rightClick, mkActionSelect('rightClick', ACTIONS))
        ),
        col(
          h('div', { class: 'section-title', text: T.combosHoverSection }),
          label(T.ctrlLeftDoubleClick, mkActionSelect('ctrlClick', ACTIONS)),
          label(T.ctrlRightClick, mkActionSelect('ctrlRightClick', ACTIONS)),
          label(T.mouseHover, mkActionSelect('hover', HOVER_ACTIONS)),
          checkEl(T.trayEnabled, s.tray.enabled, async (v) => {
            await save({ tray: Object.assign({}, s.tray, { enabled: v }) });
            await window.api.tray.setBehavior({
              enabled: v, trigger: s.tray.trigger, action: s.tray.action, behaviors: s.tray.behaviors
            });
          })
        )
      );

      /* Toolbar 页不显示鼠标悬停说明 */
      panes.toolbar.querySelectorAll('[data-help]').forEach((el) => el.removeAttribute('data-help'));

      /* ================= 熱鍵設定（逐列隔離） ================= */
      const hkStore = {
        global: Object.assign({}, s.hotkey),
        local: Object.assign({}, s.hotkeyLocal || {})
      };
      const hkRows = new Map();
      const hkRefs = new Map();
      let hkRecordingKey = '';
      let hkCaptureHandler = null;
      let hkKeyUpHandler = null;
      let hkStatusConflictEl = null;
      const hkLeft = [];
      const hkRight = [];

      const hkNorm = (raw) => POLICY.normalizeAccel(raw).accel;
      const hkIsConflict = (row) => row.errorCode === 'duplicate_same_scope'
        || row.errorCode === 'duplicate_cross_scope';
      const hkIsGrayDraft = (row) => Boolean(row.draftAccel) && POLICY.isGraylisted(row.draftAccel);
      const hkFeedbackText = (code) => {
        if (code === 'reserved') return T.hotkeySystemConflict || T.hotkeyReserved;
        if (code === 'ipc_fail') return T.hotkeyIpcFail;
        return T.hotkeyNotCombo || T.hotkeyInvalid;
      };
      /* 底部狀態列同時承載衝突與灰名單提示，不新增列內提示節點 */
      const hkSetStatusHint = () => {
        if (!hkStatusConflictEl) return;
        const rows = [...hkRows.values()];
        const hasConflict = rows.some(hkIsConflict);
        const hasGray = !hasConflict && rows.some(hkIsGrayDraft);
        hkStatusConflictEl.hidden = !(hasConflict || hasGray);
        hkStatusConflictEl.dataset.conflict = hasConflict ? 'true' : 'false';
        hkStatusConflictEl.className = 'hint hk-conflict-status'
          + (hasConflict ? ' set-bad' : (hasGray ? ' set-warn' : ''));
        hkStatusConflictEl.textContent = hasConflict
          ? (T.hotkeyConflictStatus || 'Hotkey conflict')
          : (hasGray ? (T.hotkeyGrayWarn || 'May clash with system/app keys') : '');
      };
      const hkRowOf = (category, key, textKey) => {
        const mapKey = category + ':' + key;
        if (!hkRows.has(mapKey)) {
          const value = hkNorm(hkStore[category][key] || '');
          hkRows.set(mapKey, {
            actionKey: key,
            scope: category,
            label: T[textKey] || textKey,
            draftAccel: value,
            confirmedAccel: value,
            status: 'idle',
            feedback: '',
            errorCode: 'none',
            dirty: false,
            lastUpdatedAt: 0
          });
        }
        return hkRows.get(mapKey);
      };
      const hkTakenByScope = (row) => {
        const same = [];
        const cross = [];
        for (const [mapKey, other] of hkRows) {
          if (mapKey === (row.scope + ':' + row.actionKey) || !other.confirmedAccel) continue;
          const sig = POLICY.signatureOf(other.confirmedAccel);
          if (other.scope === row.scope) same.push(sig);
          else cross.push(sig);
        }
        return { same: same, cross: cross };
      };
      const hkConflictOf = (row, accel) => {
        const sig = POLICY.signatureOf(accel);
        if (!sig) return 'none';
        const taken = hkTakenByScope(row);
        const same = taken.same.indexOf(sig) !== -1;
        const cross = taken.cross.indexOf(sig) !== -1;
        return same ? 'duplicate_same_scope' : (cross ? 'duplicate_cross_scope' : 'none');
      };
      const hkStopRecording = (restore) => {
        if (hkCaptureHandler) {
          document.removeEventListener('keydown', hkCaptureHandler, true);
          hkCaptureHandler = null;
        }
        if (hkKeyUpHandler) {
          document.removeEventListener('keyup', hkKeyUpHandler, true);
          hkKeyUpHandler = null;
        }
        if (hkRecordingKey) {
          const row = hkRows.get(hkRecordingKey);
          const refs = hkRefs.get(hkRecordingKey);
          if (row) {
            if (restore) row.draftAccel = row.confirmedAccel;
            if (row.status === 'recording' || row.status === 'feedback') {
              row.status = 'idle';
              row.feedback = '';
            }
            if (refs) hkRenderRow(row, refs);
          }
          hkRecordingKey = '';
        }
        document.body.classList.remove('hk-recording');
        hkSetStatusHint();
      };
      const hkRenderRow = (row, refs) => {
        const placeholder = T.clickThenPress || 'Click for combo';
        const recording = row.status === 'recording';
        const feedback = row.status === 'feedback';
        const draft = row.draftAccel || '';
        refs.input.classList.remove('rec', 'set-bad', 'set-warn');
        if (feedback) {
          refs.input.value = hkFeedbackText(row.feedback);
          refs.input.placeholder = T.pressCombo || 'Press key combo';
          refs.input.classList.add('set-bad');
        } else if (recording) {
          refs.input.value = T.pressCombo || 'Press key combo';
          refs.input.placeholder = T.pressCombo || 'Press key combo';
          refs.input.classList.add('rec');
        } else if (draft) {
          refs.input.value = draft;
          refs.input.placeholder = placeholder;
          if (row.errorCode === 'duplicate_same_scope') refs.input.classList.add('set-bad');
          else if (row.errorCode === 'duplicate_cross_scope' || hkIsGrayDraft(row)) {
            refs.input.classList.add('set-warn');
          }
        } else {
          refs.input.value = '';
          refs.input.placeholder = placeholder;
        }
        const validDraft = Boolean(POLICY.normalizeAccel(draft).ok);
        const dirty = draft !== (row.confirmedAccel || '');
        const canApply = !recording && !feedback && row.status !== 'saving' && validDraft && dirty
          && row.errorCode !== 'reserved' && row.errorCode !== 'not_combo' && row.errorCode !== 'invalid';
        const canClear = !recording && !feedback && row.status !== 'saving' && Boolean(row.confirmedAccel);
        refs.ok.disabled = !canApply;
        refs.ok.setAttribute('aria-disabled', canApply ? 'false' : 'true');
        refs.clear.disabled = !canClear;
        refs.clear.setAttribute('aria-disabled', canClear ? 'false' : 'true');
        refs.field.dataset.action = row.actionKey;
        refs.field.dataset.scope = row.scope;
        refs.field.dataset.status = row.status;
        refs.field.dataset.error = row.errorCode;
        refs.field.dataset.confirmed = row.confirmedAccel || '';
        refs.field.dataset.draft = draft;
        hkSetStatusHint();
      };
      const hkRenderAll = () => {
        for (const [mapKey, row] of hkRows) {
          const refs = hkRefs.get(mapKey);
          if (refs) hkRenderRow(row, refs);
        }
      };
      const hkSave = () => save({
        hotkey: Object.assign({}, hkStore.global),
        hotkeyLocal: Object.assign({}, hkStore.local)
      });
      const hkCommit = async (row, refs) => {
        if (row.status === 'saving' || row.status === 'recording') return;
        const normalized = POLICY.normalizeAccel(row.draftAccel);
        if (!normalized.ok || POLICY.isBlacklisted(normalized.accel)) {
          row.errorCode = 'reserved';
          row.status = 'feedback';
          row.feedback = 'reserved';
          hkRenderRow(row, refs);
          return;
        }
        const accel = normalized.accel;
        if (accel === (row.confirmedAccel || '')) return;
        const taken = hkTakenByScope(row);
        const verdict = POLICY.decide(accel, {
          taken: taken.same.concat(taken.cross),
          overrideWarning: true
        });
        if (verdict.decision !== 'allow') {
          row.errorCode = verdict.errorCode;
          row.status = 'feedback';
          row.feedback = verdict.errorCode;
          hkRenderRow(row, refs);
          return;
        }
        row.status = 'saving';
        hkRenderRow(row, refs);
        if (row.scope === 'global') {
          const r = await window.api.hotkey.setOne({
            scope: row.scope,
            actionKey: row.actionKey,
            accel: accel,
            overrideWarning: true
          });
          if (!r || !r.ok) {
            row.draftAccel = row.confirmedAccel;
            row.dirty = false;
            row.errorCode = (r && r.reason === 'reserved') ? 'reserved'
              : (r && r.reason === 'duplicate') ? 'duplicate_same_scope' : 'ipc_fail';
            row.status = 'feedback';
            row.feedback = row.errorCode;
            hkRenderRow(row, refs);
            return;
          }
        }
        hkStore[row.scope][row.actionKey] = accel;
        row.draftAccel = accel;
        row.confirmedAccel = accel;
        row.dirty = false;
        row.errorCode = hkIsGrayDraft(row) ? 'graylisted' : 'none';
        row.status = 'idle';
        row.feedback = '';
        row.lastUpdatedAt = Date.now();
        hkRenderAll();
        await hkSave();
      };
      const hkClear = async (row, refs) => {
        if (row.status === 'saving') return;
        row.status = 'saving';
        hkRenderRow(row, refs);
        if (row.scope === 'global') {
          const r = await window.api.hotkey.setOne({ scope: row.scope, actionKey: row.actionKey, accel: '' });
          if (!r || !r.ok) {
            row.status = 'feedback';
            row.feedback = 'ipc_fail';
            hkRenderRow(row, refs);
            return;
          }
        }
        hkStore[row.scope][row.actionKey] = '';
        row.draftAccel = '';
        row.confirmedAccel = '';
        row.dirty = false;
        row.errorCode = 'none';
        row.status = 'idle';
        row.feedback = '';
        row.lastUpdatedAt = Date.now();
        hkRenderAll();
        await hkSave();
      };
      const hkRecord = (row, refs) => {
        hkStopRecording(true);
        hkRecordingKey = row.scope + ':' + row.actionKey;
        row.status = 'recording';
        row.feedback = '';
        row.errorCode = 'none';
        document.body.classList.add('hk-recording');
        hkRenderRow(row, refs);
        const showFeedback = (code) => {
          row.status = 'feedback';
          row.feedback = code;
          hkRenderRow(row, refs);
        };
        const clearFeedback = () => {
          if (row.status !== 'feedback') return;
          row.status = 'recording';
          row.feedback = '';
          hkRenderRow(row, refs);
        };
        hkCaptureHandler = (e) => {
          if (e.key === 'Escape') {
            e.preventDefault(); e.stopPropagation();
            hkStopRecording(true); return;
          }
          if (['Control', 'Shift', 'Alt', 'Meta', 'CapsLock'].indexOf(e.key) !== -1) {
            e.preventDefault(); return;
          }
          if (e.isComposing || e.keyCode === 229) return;
          e.preventDefault(); e.stopPropagation();
          const fromEvent = accelFromEvent(e);
          const normalized = POLICY.normalizeAccel(fromEvent);
          if (!normalized.ok) {
            showFeedback('not_combo');
            return;
          }
          if (POLICY.isBlacklisted(normalized.accel)) {
            showFeedback('reserved');
            return;
          }
          const conflict = hkConflictOf(row, normalized.accel);
          row.draftAccel = normalized.accel;
          row.dirty = normalized.accel !== row.confirmedAccel;
          row.errorCode = conflict !== 'none' ? conflict : (POLICY.isGraylisted(normalized.accel) ? 'graylisted' : 'none');
          hkStopRecording(false);
          row.status = 'idle';
          hkRenderRow(row, refs);
        };
        hkKeyUpHandler = () => clearFeedback();
        document.addEventListener('keydown', hkCaptureHandler, true);
        document.addEventListener('keyup', hkKeyUpHandler, true);
      };
      const hkBuild = (category, key, textKey) => {
        const row = hkRowOf(category, key, textKey);
        const mapKey = category + ':' + key;
        const refs = {
          field: h('div', { class: 'field', 'data-action': row.actionKey, 'data-scope': category }),
          input: h('input', {
            type: 'text', readonly: 'readonly', placeholder: T.clickThenPress || 'Click for combo'
          }),
          ok: h('button', { class: 'btn primary sm', type: 'button', text: T.confirm || 'Apply' }),
          clear: h('button', { class: 'btn ghost sm', type: 'button', text: T.clear || 'Clear' })
        };
        hkRefs.set(mapKey, refs);
        refs.input.addEventListener('click', () => hkRecord(row, refs));
        refs.input.addEventListener('blur', () => {
          if (row.status === 'recording' || row.status === 'feedback') hkStopRecording(true);
        });
        refs.ok.addEventListener('mousedown', (e) => e.preventDefault());
        refs.clear.addEventListener('mousedown', (e) => e.preventDefault());
        refs.ok.addEventListener('click', () => hkCommit(row, refs));
        refs.clear.addEventListener('click', () => hkClear(row, refs));
        hkRenderRow(row, refs);
        refs.field.append(
          h('label', { text: row.label }),
          h('div', { class: 'hotkey-row' }, refs.input, refs.ok, refs.clear)
        );
        const stopOnLeave = () => {
          if (row.status === 'recording' || row.status === 'feedback') hkStopRecording(true);
        };
        hkLeaveHandlers.push(stopOnLeave);
        return refs.field;
      };
      const hkLeaveHandlers = [];
      if (activate) {
        const prevActivate = activate;
        activate = (key, focusTab = false) => {
          if (key !== 'hotkey') hkLeaveHandlers.forEach((fn) => fn());
          prevActivate(key, focusTab);
        };
      }
      window.addEventListener('blur', () => hkLeaveHandlers.forEach((fn) => fn()));

      HOTKEY_ITEMS.forEach(([key, textKey]) => hkLeft.push(hkBuild('global', key, textKey)));
      LOCAL_HOTKEY_ITEMS.forEach(([key, textKey]) => hkRight.push(hkBuild('local', key, textKey)));
      hkRenderAll();

      panes.hotkey.append(
        col(
          h('div', { class: 'section-title', text: T.globalHotkeys }),
          ...hkLeft
        ),
        col(
          h('div', { class: 'section-title' },
            h('span', { text: T.localHotkeys }),
            h('span', {
              text: T.localHotkeyHint,
              style: 'margin-left:8px;font-weight:400;color:var(--muted);font-size:0.68em'
            })),
          ...hkRight
        )
      );

      /* ================= 字體設定 ================= */
      const fontCardUI = h('div', { class: 'font-card', 'data-font-card': 'ui' },
        h('div', { class: 'font-card-title', text: T.fontPreviewUi }),
        h('div', { class: 'font-card-row' },
          h('span', { class: 'fs-ui fs-status', text: T.syncedCount(9) }),
          h('span', { class: 'fs-ui fs-search', text: T.searchPlaceholder })),
        h('div', { class: 'font-card-row' },
          h('span', { class: 'fs-ui fs-btn', text: T.fontPreviewOk }),
          h('span', { class: 'fs-ui fs-btn', text: T.cancel }),
          h('span', { class: 'fs-ui fs-select', text: T.fontPreviewThisMonth })));

      const fontCardSettings = h('div', { class: 'font-card', 'data-font-card': 'settings' },
        h('div', { class: 'font-card-title', text: T.fontPreviewPanel }),
        h('div', { class: 'font-card-row' },
          h('span', { class: 'fs-set fs-tab', text: T.tabFont }),
          h('span', { class: 'fs-set fs-label', text: T.fontPreviewStart }),
          h('span', { class: 'fs-set fs-input', text: '10:00' })),
        h('div', { class: 'font-card-row' },
          h('span', { class: 'fs-set fs-btn', text: T.fontPreviewOk }),
          h('span', { class: 'fs-set fs-btn', text: T.cancel }),
          h('span', { class: 'fs-set fs-check' },
            h('span', { class: 'fs-box' }), h('span', { text: T.showSearch }))));

      const fontCardCalendar = h('div', { class: 'font-card', 'data-font-card': 'calendar' },
        h('div', { class: 'font-card-title', text: T.fontPreviewCalendar }),
        h('div', { class: 'font-card-row' },
          h('span', { class: 'fs-tool', text: T.fontPreviewToolbar }),
          h('span', { class: 'fs-title', text: T.fontPreviewTitle })),
        h('div', { class: 'font-card-row' },
          h('span', { class: 'fs-daynum', text: 'W51' }),
          h('span', { class: 'fs-week', text: T.fontPreviewWeek }),
          h('span', { class: 'fs-daynum', text: '18' })),
        h('div', { class: 'font-card-row' },
          h('span', { class: 'fs-ev', text: T.fontPreviewSample }),
          h('span', { class: 'fs-ev fs-hint', text: `10:00–11:30 ${T.fontPreviewSample}` })));

      const syncSketch = () => {
        const v = s.view;
        fontCardUI.style.setProperty('--pv-ui', `${v.uiFont || 13}px`);
        fontCardSettings.style.setProperty('--pv-settings', `${v.settingsFont || 15}px`);
        fontCardCalendar.style.setProperty('--pv-title', `${v.titleFont || 15}px`);
        fontCardCalendar.style.setProperty('--pv-toolbar', `${v.toolbarFont || 12}px`);
        fontCardCalendar.style.setProperty('--pv-event', `${v.eventFont || 12}px`);
      };

      const mkFontRange = (key, cssVar, min, max, labelText, desc) => {
        const cur = Number(s.view[key]) || min;
        const val = h('span', { class: 'font-val', text: `${cur}px` });
        const rng = h('input', { type: 'range', min: String(min), max: String(max), step: '1' });
        rng.value = String(cur);
        const cardId = key === 'uiFont' ? 'ui' : key === 'settingsFont' ? 'settings' : 'calendar';
        const highlight = () => {
          document.querySelectorAll('.font-card').forEach((el) => {
            el.classList.toggle('is-active', el.getAttribute('data-font-card') === cardId);
          });
        };
        rng.addEventListener('mouseenter', highlight);
        rng.addEventListener('focus', highlight);
        rng.addEventListener('input', () => {
          val.textContent = `${rng.value}px`;
          s.view[key] = Number(rng.value);
          document.documentElement.style.setProperty(cssVar, `${rng.value}px`);
          if (key === 'settingsFont') {
            document.documentElement.style.setProperty('--editor-font', `${rng.value}px`);
          }
          syncSketch();
          highlight();
        });
        rng.addEventListener('change', () => save({ view: { [key]: Number(rng.value) } }));
        return h('div', { class: 'field' },
          h('label', { text: labelText }, val), rng,
          h('div', { class: 'hint', text: desc }));
      };

      const fontControls = h('div', { class: 'font-controls' },
        mkFontRange('uiFont', '--ui-font', 11, 22, T.fontUiText, T.fontUiDesc),
        mkFontRange('settingsFont', '--settings-font', 12, 24, T.fontSettingsText, T.fontSettingsDesc),
        mkFontRange('titleFont', '--title-font', 12, 26, T.fontTitleText, T.fontTitleDesc),
        mkFontRange('toolbarFont', '--toolbar-font', 10, 20, T.fontToolbarText, T.fontToolbarDesc),
        mkFontRange('eventFont', '--event-font', 9, 20, T.fontEventText, T.fontEventDesc)
      );

      const fontPreview = h('div', { class: 'font-preview' },
        fontCardUI, fontCardSettings, fontCardCalendar);

      panes.font.append(fontControls, fontPreview);
      syncSketch();

      /* ================= 環境偵測 ================= */
      const envBox = h('div', { class: 'env-box' });
      const envActions = h('div', { class: 'env-actions' });
      const envHint = h('div', { class: 'hint env-hint' });

      panes.env.classList.add('env-pane');
      panes.env.append(
        col(
          h('div', { class: 'section-title', text: T.envOcrTitle }),
          h('div', { class: 'hint', text: T.envOcrDesc1 }),
          h('div', { class: 'hint', text: T.envOcrDesc2 }),
          h('div', { class: 'section-title env-status-title', text: T.envTitle }),
          envBox,
          h('div', { class: 'hint', text: T.envLangNote }),
          envHint,
          envActions
        ),
        col(
          h('div', { class: 'section-title', text: T.envHowTo }),
          h('ol', { class: 'env-steps' },
            h('li', { text: T.envStep1 }),
            h('li', { text: T.envStep2 }),
            h('li', { text: T.envStep3 })
          )
        )
      );

      const mkEnvRow = (ok, detail) => h('div', { class: 'env-row' },
        h('span', { class: ok ? 'env-ok' : 'env-bad', text: ok ? T.envAvailable : T.envUnavailable }),
        (detail && detail.nodeType) ? detail : h('span', { class: 'env-detail', text: detail || '' }));

      const langBtn = h('button', { class: 'btn ghost sm', type: 'button', text: T.envOpenSettings });
      langBtn.addEventListener('click', async () => {
        try {
          const r = await window.api.openExternal('ms-settings:regionlanguage');
          if (r && r.ok === false) throw new Error('blocked');
          envHint.textContent = T.envOpenSettingsHint;
        } catch {
          envHint.textContent = T.envOpenSettingsFail;
        }
      });
      envActions.append(langBtn);

      window.api.system.ocrStatus().then((r) => {
        envBox.innerHTML = '';
        const langs = r.languages || [];
        const langDetail = h('span', { class: 'env-detail env-detail-langs' });
        langDetail.append(h('span', { class: 'env-lang-prefix', text: T.envLangsPrefix }));
        const langList = h('span', { class: 'env-lang-list' });
        (langs.length ? langs : [T.envNone]).forEach((tag, idx, arr) => {
          langList.append(h('span', {
            class: 'env-lang-token',
            text: tag + (idx < arr.length - 1 ? '、' : '')
          }));
        });
        langDetail.append(langList);
        envBox.append(
          mkEnvRow(Boolean(r.ok), r.ok ? T.envEngine : T.envEngineFail),
          mkEnvRow(langs.length > 0, langDetail)
        );
        const hasHant = langs.some((t) => /^zh-Hant/i.test(t));
        const hasEn = langs.some((t) => /^en/i.test(t));
        const missing = [];
        if (!hasHant) missing.push('zh-Hant-TW');
        if (!hasEn) missing.push('en-US');
        if (!r.ok) {
          envHint.textContent = T.envNoEngine;
        } else if (missing.length) {
          envHint.textContent = T.envMissingPrefix + missing.join('、') + '。';
        } else {
          envHint.textContent = T.envReady;
        }
      }).catch(() => { envBox.textContent = T.envDetectFailed; });

      /* ================= Google 帳號 ================= */
      const gBox = h('div', { class: 'env-box', text: T.bubbleLoading });
      const gStatus = h('div', { class: 'hint' });
      const gCals = h('div', { class: 'cal-list' });
      const gGroupFilter = h('select');
      const gGroupRow = h('div', { class: 'field' }, h('label', { text: T.accountGroup }), gGroupFilter);
      const icsList = h('div', { class: 'cal-list', style: 'max-height:150px' });

      /* ICS/本機日曆慣用色：優先 calendarColors 記憶，其次來源色，最後依主題反相 */
      const colorForIcsSource = (key, fallback) => {
        const remembered = calendarColorOf(key, fallback);
        return remembered || (document.documentElement.dataset.theme === 'light' ? '#000000' : '#FFFFFF');
      };

      const normalizeIcsKey = (sourceType, value) => {
        const v = String(value || '').trim();
        return sourceType === 'file' ? v : v.replace(/\s+/g, '');
      };
      const inferIcsLabel = (raw, isUrl) => {
        try {
          if (isUrl) {
            const u = new URL(raw);
            const last = u.pathname.split('/').filter(Boolean).pop() || '';
            return decodeURIComponent(last).replace(/\.ics$/i, '') || u.hostname || '未命名行事曆';
          }
          const last = String(raw).split(/[\\/]/).filter(Boolean).pop() || '';
          return last.replace(/\.ics$/i, '') || '未命名行事曆';
        } catch {
          return '未命名行事曆';
        }
      };
      let icsErrors = {};
      let icsSources = Array.isArray(s.icsSources) ? s.icsSources.map((src, idx) => ({
        id: String(src.id || `ics-${idx + 1}`),
        label: String(src.label || ''),
        group: String(src.group || T.icsGroupPlaceholder),
        enabled: src.enabled !== false,
        color: String(src.color || '').trim(),
        sourceType: src.sourceType === 'file' ? 'file' : 'url',
        url: String(src.url || ''),
        path: String(src.path || '')
      })) : [];
      if (!icsSources.length && (s.icsUrl || s.icsPath)) {
        icsSources = [{
          id: 'ics-legacy',
          label: '',
          group: '預設',
          enabled: true,
          sourceType: s.icsUrl ? 'url' : 'file',
          url: String(s.icsUrl || ''),
          path: String(s.icsPath || '')
        }];
      }

      let refreshCalendars = () => {};

      const persistIcsSources = async () => {
        const res = await window.api.ics.save({ sources: icsSources });
        if (res && Array.isArray(res.sources)) icsSources = res.sources;
        s.icsSources = icsSources;
        s.icsUrl = icsSources[0] && icsSources[0].sourceType === 'url' ? icsSources[0].url : '';
        s.icsPath = icsSources[0] && icsSources[0].sourceType === 'file' ? icsSources[0].path : '';
        return res;
      };

      const icsLabelInput = h('input', { type: 'text', placeholder: '自動命名' });
      const icsGroupInput = h('input', { type: 'text', placeholder: '預設', value: '預設' });
      const icsColorBtn = colorEl(colorForIcsSource('ics:ics-new'), () => {});
      const icsInput = h('input', {
        type: 'text',
        placeholder: T.icsUrlOrFile || '貼上 .ics 訂閱網址或選擇本機檔案'
      });
      icsInput.value = s.icsUrl || s.icsPath || '';
      const icsStatus = h('div', { class: 'hint' });
      let icsEditingId = null;

      const renderIcsList = () => {
        icsList.innerHTML = '';
        if (!icsSources.length) {
          icsList.append(h('div', { class: 'hint', text: '尚未加入 ICS 來源。' }));
        }
        icsSources.forEach((src) => {
          const cb = h('input', { type: 'checkbox' });
          cb.checked = src.enabled !== false;
          cb.addEventListener('change', async () => {
            src.enabled = cb.checked;
            await persistIcsSources();
            renderIcsList();
            refreshCalendars();
            if (opts.onAuthChanged) opts.onAuthChanged();
          });
          const chip = h('button', {
            class: 'color-chip ics-color-chip calendar-color-chip',
            type: 'button',
            title: '點擊改色，右鍵還原預設色',
            'aria-label': '變更來源顏色'
          });
          const paintChip = () => {
            const color = colorForIcsSource('ics:' + src.id, src.color);
            chip.dataset.value = color;
            chip.style.background = color;
            chip.textContent = '';
          };
          paintChip();
          chip.addEventListener('click', () => {
            window.CW.pickers.colorPicker(chip, colorForIcsSource('ics:' + src.id, src.color), async (v) => {
              src.color = v;
              paintChip();
              await persistIcsSources();
              refreshCalendars();
              if (opts.onAuthChanged) opts.onAuthChanged();
            });
          });
          chip.addEventListener('contextmenu', async (e) => {
            e.preventDefault();
            src.color = '';
            paintChip();
            await persistIcsSources();
            refreshCalendars();
            if (opts.onAuthChanged) opts.onAuthChanged();
          });
          const del = h('button', { class: 'btn sm icon-btn', type: 'button', title: '刪除', 'aria-label': '刪除', text: '✕' });
          del.addEventListener('click', async () => {
            icsSources = icsSources.filter((x) => x.id !== src.id);
            if (icsEditingId === src.id) icsEditingId = null;
            await persistIcsSources();
            renderIcsList();
            refreshCalendars();
            if (opts.onAuthChanged) opts.onAuthChanged();
          });
          const err = icsErrors[src.id] || '';
          const statusMatch = /\((\d{3})\)/.exec(err);
          const errText = err ? `${T.downloadFailed}${statusMatch ? ` (${statusMatch[1]})` : ''}` : '';
          const labelText = [src.label || T.unnamedCalendar, errText].filter(Boolean).join(' · ');
          const sourceText = src.sourceType === 'file' ? T.localFile : T.icsUrl;
          const detail = [labelText, sourceText, src.sourceType === 'file' ? src.path : src.url, err].filter(Boolean).join(' · ');
          icsList.append(h('div', { class: 'check-line cal-item' }, cb,
            h('span', { class: 'ics-title', title: detail, text: labelText }),
            chip, del));
        });
        icsList.append(h('div', { class: 'divider' }));
        icsList.append(h('div', { class: 'hint cal-section-label', text: T.otherCalendars || 'Other calendars' }));
        icsList.append((() => {
          const chip = colorEl(calendarColorOf('local', ''), async (v) => {
            await save({ calendarColors: { local: v } });
            if (opts.onAuthChanged) await opts.onAuthChanged();
          }, { compact: true, label: T.color || 'Color' });
          const cb = h('input', { type: 'checkbox', checked: s.local && s.local.enabled === true });
          cb.addEventListener('change', async () => {
            await save({ local: { enabled: cb.checked } });
            renderIcsList();
            refreshCalendars();
            if (opts.onAuthChanged) await opts.onAuthChanged();
          });
          return h('div', { class: 'check-line cal-item' }, chip,
            h('label', { class: 'cal-check-label' }, cb,
              h('span', { class: 'ics-title', title: T.localCalendarFile, text: T.localCalendarFile })));
        })());
      };

      const btnIcsSave = h('button', { class: 'btn primary sm', type: 'button', text: T.saveAndSync || '儲存並同步' });
      btnIcsSave.addEventListener('click', async () => {
        const raw = icsInput.value.trim();
        if (!raw) {
          icsStatus.textContent = T.icsUrlEmpty || '請填寫 ICS 網址或本機 .ics 路徑。';
          icsStatus.className = 'hint set-bad';
          return;
        }
        const isUrl = /^https?:\/\//i.test(raw);
        if (isUrl && /calendar\.google\.com\/calendar\//i.test(raw) && !/\.ics(?:$|[?#])/i.test(raw)) {
          icsStatus.textContent = T.icsUrlInvalid || '這不是 iCal (.ics) 訂閱網址，請改用整合日曆中的 iCal 網址或匯出本機 .ics 檔';
          icsStatus.className = 'hint set-bad';
          return;
        }
        const isEditing = Boolean(icsEditingId);
        const normalized = isUrl ? raw.replace(/\s+/g, '') : raw;
        const userLabel = icsLabelInput.value.trim();
        const source = {
          id: icsEditingId || `ics-${Date.now().toString(36)}`,
          label: userLabel || inferIcsLabel(normalized, isUrl),
          group: icsGroupInput.value.trim() || '預設',
          enabled: true,
          color: icsColorBtn.dataset.value || colorForIcsSource('ics:' + (icsEditingId || `ics-${Date.now().toString(36)}`)),
          sourceType: isUrl ? 'url' : 'file',
          url: isUrl ? normalized : '',
          path: isUrl ? '' : normalized
        };
        const keyOf = (x) => normalizeIcsKey(x.sourceType, x.sourceType === 'file' ? x.path : x.url);
        const sourceKey = keyOf(source);
        const existing = icsSources.find((x) => x.id !== icsEditingId && keyOf(x) === sourceKey);
        if (icsEditingId) {
          icsSources = icsSources.map((x) => (x.id === icsEditingId ? { ...x, ...source } : x));
          if (existing && existing.id !== icsEditingId) {
            icsSources = icsSources
              .filter((x) => x.id !== icsEditingId)
              .map((x) => (x.id === existing.id ? { ...x, ...source, id: existing.id } : x));
          }
        } else if (existing) {
          icsSources = icsSources.map((x) => (x.id === existing.id ? { ...x, ...source, label: userLabel || x.label || source.label, id: existing.id } : x));
        } else {
          icsSources = [...icsSources, source];
        }
        icsEditingId = null;
        btnIcsSave.textContent = T.saveAndSync || '儲存並同步';
        icsStatus.textContent = T.syncing || '同步中…';
        icsStatus.className = 'hint';
        try {
          let probeError = '';
          if (!existing) {
            try {
              const probe = await window.api.ics.sync({ sources: [source] });
              const probeErrors = Array.isArray(probe && probe.errors) ? probe.errors : [];
              const probeLabels = Array.isArray(probe && probe.labels) ? probe.labels : [];
              const inferred = probeLabels.find((x) => x.id === source.id);
              if (!userLabel && inferred && inferred.calendarName) {
                source.label = inferred.calendarName;
              }
              if (probeErrors.length) probeError = String(probeErrors[0].message || '');
            } catch (err) {
              probeError = String(err.message || err);
            }
            if (probeError && (/404/.test(probeError) || /VCALENDAR/i.test(probeError))) {
              const keep = await window.CW.dialog.confirm(
                T.icsProbeConfirm(probeError),
                { okText: T.confirm || 'OK', cancelText: T.cancel || 'Cancel' }
              );
              if (!keep) {
                icsStatus.textContent = T.icsCancelled || '已取消加入此 ICS 來源。';
                icsStatus.className = 'hint';
                return;
              }
            }
          }
          await persistIcsSources();
          const res = await window.api.ics.sync({ sources: icsSources });
          const events = Array.isArray(res) ? res : (res && Array.isArray(res.events) ? res.events : []);
          const syncErrors = Array.isArray(res && res.errors) ? res.errors : [];
          icsErrors = {};
          syncErrors.forEach((e) => { if (e.sourceId) icsErrors[e.sourceId] = String(e.message || ''); });
          const failedCount = Number(res && res.failed) || syncErrors.length;
          if (failedCount) {
            icsStatus.textContent = `已同步 ${events.length} 個行程，${failedCount} 個來源失敗：${syncErrors.map((e) => e.message).join('；')}`;
            icsStatus.className = 'hint set-bad';
            setAuthHint(events.length ? (T.statusPartial || '狀態：部分失敗') : (T.statusSyncFailedLabel || '狀態：同步失敗'), 'hint set-bad');
          } else {
            icsStatus.textContent = `已同步 ${events.length} 個行程。`;
            icsStatus.className = 'hint set-ok';
            setAuthHint(T.statusConnected || '狀態：已連線', 'hint set-ok');
          }
          if (!isEditing) {
            icsInput.value = '';
            icsLabelInput.value = '';
            icsColorBtn.setValue(colorForIcsSource('ics:ics-new'));
          }
          renderIcsList();
          refreshCalendars();
          if (opts.onAuthChanged) opts.onAuthChanged();
        } catch (err) {
          icsStatus.textContent = T.syncFailedPrefix + String(err.message || err);
          icsStatus.className = 'hint set-bad';
        }
      });

      const btnPickIcs = h('button', { class: 'btn', type: 'button', text: T.chooseIcsFile });
      btnPickIcs.addEventListener('click', async () => {
        try {
          const r = await window.api.ics.pick();
          if (!r || r.canceled) return;
          if (r.error) throw new Error(r.error);
          icsInput.value = r.path;
          icsStatus.textContent = T.icsPicked;
          icsStatus.className = 'hint';
        } catch (err) {
          icsStatus.textContent = T.readFailedPrefix + String(err.message || err);
          icsStatus.className = 'hint set-bad';
        }
      });

      const btnConnect = h('button', { class: 'btn sm', type: 'button', text: T.connectGoogle || '連線 Google 帳號' });
      btnConnect.disabled = true;
      btnConnect.title = T.checkingClientId || '正在檢查 OAuth Client ID…';
      const clientIdInput = h('input', { type: 'password', placeholder: 'xxx.apps.googleusercontent.com', autocomplete: 'off' });
      const clientSecretInput = h('input', { type: 'password', placeholder: '', autocomplete: 'off' });
      const btnSaveClientId = h('button', { class: 'btn sm', type: 'button', text: T.save || '儲存' });
      const btnCopyClientId = h('button', { class: 'btn oauth-copy', type: 'button', text: '⧉', title: T.copyClientId || '複製 OAuth Client ID' });
      const btnCopyClientSecret = h('button', { class: 'btn oauth-copy', type: 'button', text: '⧉', title: T.copyClientSecret || '複製 OAuth 用戶端密碼' });
      const copyFieldValue = async (input, btn) => {
        const value = String(input.value || '').trim();
        if (!value) return;
        try {
          await navigator.clipboard.writeText(value);
        } catch {
          const ta = document.createElement('textarea');
          ta.value = value;
          ta.style.position = 'fixed';
          ta.style.opacity = '0';
          document.body.appendChild(ta);
          ta.select();
          document.execCommand('copy');
          ta.remove();
        }
        btn.textContent = '✓';
        btn.title = T.copied || '已複製';
        setTimeout(() => { btn.textContent = '⧉'; btn.title = T.copy || '複製'; }, 1200);
      };
      const syncCopyState = (input, btn) => {
        btn.disabled = !String(input.value || '').trim();
      };
      btnCopyClientId.addEventListener('click', () => copyFieldValue(clientIdInput, btnCopyClientId));
      btnCopyClientSecret.addEventListener('click', () => copyFieldValue(clientSecretInput, btnCopyClientSecret));
      /* 以「已儲存值」為基準判斷輸入是否有變更：有變更才點亮儲存，儲存成功後才點亮連線 */
      let savedClientId = '';
      let savedHasSecret = false;
      const oauthStatusLine = h('div', { class: 'oauth-hint-line' });
      const oauthOpLine = h('div', { class: 'oauth-hint-line' });
      const oauthLink = document.createElement('a');
      oauthLink.className = 'oauth-link';
      oauthLink.href = 'https://console.cloud.google.com/apis/credentials';
      oauthLink.textContent = 'Google Cloud Console';
      oauthLink.addEventListener('click', (ev) => {
        ev.preventDefault();
        window.api.openExternal('https://console.cloud.google.com/apis/credentials');
      });
      oauthOpLine.append(
        document.createTextNode(T.oauthHintBefore || 'Create a desktop OAuth Client ID in '),
        oauthLink,
        document.createTextNode(T.oauthHintAfter || '; leave Client Secret blank if none.')
      );
      const oauthHint = h('div', { class: 'hint oauth-hint' }, oauthStatusLine, oauthOpLine);
      const syncOauthActions = () => {
        const dirty = clientIdInput.value.trim() !== savedClientId
          || Boolean(clientSecretInput.value.trim());
        btnSaveClientId.classList.toggle('primary', dirty);
        btnConnect.classList.toggle('primary', !dirty && Boolean(savedClientId));
        btnConnect.disabled = dirty || !savedClientId;
        btnConnect.title = dirty
          ? (T.saveFirstHint || '請先儲存設定')
          : (savedClientId ? '' : T.clientIdMissing);
      };
      clientIdInput.addEventListener('input', () => { syncCopyState(clientIdInput, btnCopyClientId); syncOauthActions(); });
      clientSecretInput.addEventListener('input', () => { syncCopyState(clientSecretInput, btnCopyClientSecret); syncOauthActions(); });
      syncCopyState(clientIdInput, btnCopyClientId);
      syncCopyState(clientSecretInput, btnCopyClientSecret);
      const clientIdBox = h('div', { class: 'field' },
        h('div', { class: 'oauth-row' },
          h('div', { class: 'field oauth-field' },
            h('label', { text: T.clientId || 'OAuth Client ID' }),
            h('div', { class: 'row oauth-input-row' }, clientIdInput, btnCopyClientId)
          ),
          h('div', { class: 'field oauth-field' },
            h('label', { text: T.clientSecretOptional || 'Client Secret (optional)' }),
            h('div', { class: 'row oauth-input-row' }, clientSecretInput, btnCopyClientSecret)
          )
        ),
        oauthHint,
        h('div', { class: 'row oauth-actions-row', style: 'margin-top:6px;gap:6px;flex-wrap:wrap' }, btnSaveClientId, btnConnect)
      );

      const syncAuthActions = (st) => {
        const has = Boolean(st && st.hasClientId);
        savedClientId = has ? String(st.clientId || '') : '';
        savedHasSecret = Boolean(st && st.hasSecret);
        if (has) clientIdInput.value = st.clientId || '';
        clientSecretInput.value = '';
        /* 無值時保持空白；有值時以遮罩字元示意，實際值不回填以免誤存 */
        clientSecretInput.placeholder = savedHasSecret ? '••••••••' : '';
        oauthStatusLine.textContent = T.notConnectedGoogle || 'Google account is not connected. Enter an OAuth Client ID to authorize.';
        oauthStatusLine.hidden = Boolean(st && st.connected);
        syncCopyState(clientIdInput, btnCopyClientId);
        syncCopyState(clientSecretInput, btnCopyClientSecret);
        syncOauthActions();
      };

      const authPhaseText = (st) => {
        if (!st) return '';
        if (st.phase === 'authorizing') return T.authorizing;
        if (st.phase === 'exchanging') return T.authExchanging || T.connecting;
        if (st.phase === 'validating' || st.phase === 'validated') return T.authValidating || T.connecting;
        if (st.phase === 'loadingCalendars') return T.authLoadingCalendars || T.connecting;
        return '';
      };

      btnConnect.addEventListener('click', async () => {
        if (btnConnect.disabled) return;
        let finished = false;
        let timeoutId = null;

        const finish = async (st) => {
          if (finished) return;
          finished = true;
          if (timeoutId) {
            clearTimeout(timeoutId);
            timeoutId = null;
          }
          if (authStateOff) {
            authStateOff();
            authStateOff = null;
          }
          const phase = st && st.phase;
          if (phase === 'connected') {
            btnConnect.textContent = T.reconnectGoogle || T.connectGoogle;
            btnConnect.disabled = false;
            gStatus.className = 'hint set-ok';
            gStatus.title = '';
            gStatus.textContent = T.authSuccess;
            let rendered = null;
            try {
              rendered = await renderGoogle({ keepStatus: true });
            } catch (err) {
              gStatus.textContent = T.authConnectedCalendarFailed + String(err.message || err);
              gStatus.className = 'hint set-bad';
              gStatus.title = String(err.message || err);
            }
            if (rendered && rendered.calendarLoadError) {
              gStatus.textContent = T.authConnectedCalendarFailed + rendered.calendarLoadError;
              gStatus.className = 'hint set-bad';
              gStatus.title = rendered.calendarLoadError;
            } else if (rendered) {
              gStatus.textContent = T.authSuccess;
              gStatus.className = 'hint set-ok';
            }
            if (opts.onAuthChanged) {
              try {
                await opts.onAuthChanged();
              } catch (err) {
                console.error('[settings] auth refresh failed', err);
              }
            }
            return;
          }
          const msg = String((st && st.error)
            || (phase === 'timeout' ? (T.authTimeout || '授權逾時，請重試。') : (T.authCancelled || '授權已取消。')));
          gStatus.textContent = T.connectFailedPrefix + msg;
          gStatus.className = 'hint set-bad';
          gStatus.title = msg;
          if (gBox) {
            gBox.innerHTML = '';
            gBox.append(h('div', { class: 'hint set-bad', text: T.connectFailedPrefix + msg }));
          }
          setAuthHint(T.statusConnectFailed, 'hint set-bad');
          authEl.title = msg;
          btnConnect.textContent = T.retryConnect || T.connectGoogle;
          btnConnect.disabled = false;
        };

        btnConnect.disabled = true;
        btnConnect.textContent = T.connecting;
        gStatus.textContent = T.authorizing;
        gStatus.className = 'hint';
        gStatus.title = '';
        if (authStateOff) {
          authStateOff();
          authStateOff = null;
        }
        authStateOff = window.api.auth.onState((st) => {
          if (!st || finished) return;
          if (st.phase === 'connected' || st.phase === 'failed'
            || st.phase === 'timeout' || st.phase === 'cancelled') {
            finish(st);
          } else {
            const text = authPhaseText(st);
            if (text) {
              gStatus.textContent = text;
              btnConnect.textContent = T.connecting;
            }
          }
        });
        timeoutId = setTimeout(
          () => finish({ phase: 'timeout', error: T.authTimeout || '授權逾時，請重試。' }),
          130000
        );
        try {
          const st = await window.api.auth.status();
          if (!st.hasClientId) {
            await finish({ phase: 'failed', error: T.clientIdMissing });
            return;
          }
          gStatus.textContent = T.authorizing;
          const result = await window.api.auth.connect();
          if (result && result.ok === false) throw new Error(result.error || T.connectFailedPrefix);
          await finish({ phase: 'connected' });
        } catch (err) {
          await finish({ phase: 'failed', error: String((err && (err.message || err)) || err) });
        }
      });

      btnSaveClientId.addEventListener('click', async () => {
        const clientId = clientIdInput.value.trim();
        const clientSecret = clientSecretInput.value.trim();
        try {
          const r = await window.api.auth.setClientId(clientId, clientSecret || undefined);
          if (r && r.ok === false) {
            gStatus.textContent = r.error || T.clientIdSaveFailed;
            gStatus.className = 'hint set-bad';
            return;
          }
          s.google = { ...(s.google || {}), clientId };
          savedClientId = clientId;
          savedHasSecret = Boolean(r && r.hasSecret) || Boolean(clientSecret);
          gStatus.textContent = clientId ? T.clientIdSaved : T.clientIdCleared;
          gStatus.className = 'hint';
          clientSecretInput.value = '';
          clientSecretInput.placeholder = savedHasSecret ? '••••••••' : '';
          syncOauthActions();
        } catch (err) {
          gStatus.textContent = T.saveFailedPrefix + String(err.message || err);
          gStatus.className = 'hint set-bad';
        }
      });

      gGroupFilter.addEventListener('change', () => refreshCalendars());

      const renderGoogle = async (renderOpts = {}) => {
        const st = await window.api.auth.status();
        gBox.innerHTML = '';
        gCals.innerHTML = '';
        gStatus.textContent = '';
        syncAuthActions(st);
        const accounts = st.accounts || [];
        let allCals = [];
        let calendarLoadError = '';

        if (!accounts.length) {
          gBox.append(h('div', { class: 'hint', text: T.notConnectedGoogleHint }));
        } else {
          accounts.forEach((a, idx) => {
            const enabled = a.enabled !== false;
            const row = h('div', { class: 'acct-row' + (idx === 0 ? ' on' : '') });
            row.dataset.accountId = a.id;
            const btnToggle = h('button', { class: 'btn acct-action', type: 'button', text: enabled ? T.disconnect : T.restore });
            btnToggle.addEventListener('click', async () => {
              btnToggle.disabled = true;
              try {
                const r = await window.api.auth.setAccountEnabled(a.id, !enabled);
                if (r && r.ok === false) throw new Error(r.error || T.switchFailed);
                await renderGoogle();
                if (opts.onAuthChanged) opts.onAuthChanged();
              } catch (err) {
                gStatus.textContent = T.switchFailed + String(err.message || err);
                gStatus.className = 'hint set-bad';
                gStatus.title = String(err.message || err);
              } finally {
                btnToggle.disabled = false;
              }
            });
            const btnRemove = h('button', { class: 'btn danger acct-action', type: 'button', text: T.remove });
            btnRemove.addEventListener('click', async () => {
              const labelText = a.email || a.name || T.accountFallback;
              const ok = await window.CW.dialog.confirm(T.confirmRemoveAccount(labelText), {
                okText: T.remove || 'Remove',
                cancelText: T.cancel || 'Cancel'
              });
              if (!ok) return;
              btnRemove.disabled = true;
              try {
                const r = await window.api.auth.disconnect(a.id);
                if (r && r.ok === false) throw new Error(r.error || T.removeFailed);
                await renderGoogle();
                if (opts.onAuthChanged) opts.onAuthChanged();
              } catch (err) {
                gStatus.textContent = T.removeFailed + String(err.message || err);
                gStatus.className = 'hint set-bad';
                gStatus.title = String(err.message || err);
              } finally {
                btnRemove.disabled = false;
              }
            });
            const hasName = Boolean(a.name && a.name !== a.email);
            row.append(
              h('div', { class: 'acct-main' },
                h('span', {
                  class: 'acct-dot ' + (enabled ? 'is-on' : 'is-off'),
                  title: enabled ? T.connected : T.disconnected
                }),
                h('span', { class: 'acct-text', title: hasName ? a.name : (a.email || '') },
                  hasName ? h('span', { class: 'acct-title', text: a.name }) : null,
                  h('span', { class: 'acct-email', text: a.email || T.noEmail })
                )
              ),
              h('div', { class: 'acct-ops' }, btnToggle, btnRemove)
            );
            gBox.appendChild(row);
          });

          try {
            allCals = (await window.api.gcal.calendars()) || [];
          } catch (err) {
            calendarLoadError = String((err && (err.message || err)) || err);
            allCals = [];
          }
        }

        const renderGroupFilter = () => {
          const source = s.sourceType || 'google';
          const isIcs = source === 'ics';
          const isLocal = source === 'local';
          const groups = isLocal
            ? []
            : isIcs
              ? Array.from(new Set(icsSources.map((src) => src.group || T.icsGroupPlaceholder)))
                  .map((g) => ({ key: `ics:${g}`, label: g }))
              : accounts.map((a) => ({ key: `google:${a.id}`, label: a.email || a.name || T.googleAccountFallback }));
          const current = gGroupFilter.value || 'all';
          gGroupFilter.innerHTML = '';
          gGroupFilter.append(h('option', { value: 'all', text: T.allGroups }));
          groups.forEach((g) => gGroupFilter.append(h('option', { value: g.key, text: g.label })));
          gGroupFilter.value = groups.some((g) => g.key === current) ? current : 'all';
        };

        const localCalendarRow = (checked, primary) => {
          const chip = colorEl(calendarColorOf('local', ''), async (v) => {
            await save({ calendarColors: { local: v } });
            if (opts.onAuthChanged) await opts.onAuthChanged();
          }, { compact: true, label: T.color || 'Color' });
          const cb = h('input', { type: 'checkbox', checked });
          if (primary) {
            cb.disabled = true;
          } else {
            cb.addEventListener('change', async () => {
              await save({ local: { enabled: cb.checked } });
              renderCalendars();
              if (opts.onAuthChanged) await opts.onAuthChanged();
            });
          }
          return h('div', { class: 'check-line cal-item' },
            chip,
            h('label', { class: 'cal-check-label' }, cb,
              h('span', { class: 'ics-title', title: T.localCalendarFile, text: T.localCalendarFile })));
        };

        const icsCalendarRow = (src, checked, primary) => {
          const cb = h('input', { type: 'checkbox', checked });
          cb.addEventListener('change', async () => {
            if (primary) src.enabled = cb.checked;
            else src.showInGoogle = cb.checked;
            await persistIcsSources();
            renderIcsList();
            renderCalendars();
            if (opts.onAuthChanged) await opts.onAuthChanged();
          });
          const chip = colorEl(colorForIcsSource('ics:' + src.id, src.color), async (v) => {
            src.color = v;
            await persistIcsSources();
            renderIcsList();
            renderCalendars();
            if (opts.onAuthChanged) await opts.onAuthChanged();
          }, { compact: true, label: T.color || 'Color' });
          const err = icsErrors[src.id] || '';
          const statusMatch = /\((\d{3})\)/.exec(err);
          const errText = err ? `${T.downloadFailed}${statusMatch ? ` (${statusMatch[1]})` : ''}` : '';
          const labelText = [src.label || T.unnamedCalendar, errText].filter(Boolean).join(' · ');
          const sourceText = src.sourceType === 'file' ? T.localFile : T.icsUrl;
          const detail = [labelText, sourceText, src.sourceType === 'file' ? src.path : src.url, err].filter(Boolean).join(' · ');
          return h('div', { class: 'check-line cal-item' },
            chip,
            h('label', { class: 'cal-check-label' }, cb,
              h('span', { class: 'ics-title', title: detail, text: labelText })));
        };

        const renderCalendars = () => {
          renderGroupFilter();
          gCals.innerHTML = '';
          const filter = gGroupFilter.value || 'all';
          const source = s.sourceType || 'google';
          const isIcs = source === 'ics';
          const isLocal = source === 'local';

          if (isLocal) {
            gCals.append(localCalendarRow(true, true));
            return;
          }

          if (isIcs) {
            const icsItems = icsSources.filter((src) => filter === 'all' || filter === `ics:${src.group || T.icsGroupPlaceholder}`);
            if (!icsItems.length) {
              gCals.append(h('div', { class: 'hint', text: T.noIcsSourcesHint }));
            } else {
              icsItems.forEach((src) => gCals.append(icsCalendarRow(src, src.enabled !== false, true)));
            }
            gCals.append(h('div', { class: 'divider' }));
            gCals.append(h('div', { class: 'hint cal-section-label', text: T.otherCalendars || 'Other calendars' }));
            gCals.append(localCalendarRow(s.local && s.local.enabled === true, false));
            return;
          }

          const googleList = allCals.filter((c) => filter === 'all' || filter === `google:${c.accountId || ''}`);
          if (!googleList.length) {
            gCals.append(h('div', { class: 'hint', text: T.noCalendarsToShow }));
          } else {
            googleList.forEach((c) => {
              const cb = h('input', { type: 'checkbox' });
              cb.checked = c.selected !== false;
              cb.addEventListener('change', async () => {
                const next = allCals
                  .filter((x) => (x.key === c.key ? cb.checked : x.selected !== false))
                  .map((x) => x.key);
                cb.disabled = true;
                try {
                  await window.api.gcal.selectCalendars(next);
                  c.selected = cb.checked;
                  if (opts.onAuthChanged) await opts.onAuthChanged();
                } catch (err) {
                  cb.checked = !cb.checked;
                  gStatus.textContent = T.loadFailedPrefix + String((err && (err.message || err)) || err);
                  gStatus.className = 'hint set-bad';
                } finally {
                  cb.disabled = false;
                }
              });
              const chip = colorEl(calendarColorOf(c.key, c.color), async (v) => {
                await save({ calendarColors: { [c.key]: v } });
                c.color = v;
                if (opts.onAuthChanged) await opts.onAuthChanged();
              }, { compact: true, label: T.color || 'Color' });
              gCals.appendChild(h('div', { class: 'check-line cal-item' },
                chip,
                h('label', { class: 'cal-check-label' }, cb, h('span', { text: c.name })),
                c.writable === false ? h('span', { class: 'cal-ro', text: T.readonly }) : null));
            });
          }

          gCals.append(h('div', { class: 'divider' }));
          gCals.append(h('div', { class: 'hint cal-section-label', text: T.otherCalendars || 'Other calendars' }));
          gCals.append(localCalendarRow(s.local && s.local.enabled === true, false));
          if (icsSources.length) {
            gCals.append(h('div', { class: 'divider' }));
            icsSources.forEach((src) => gCals.append(icsCalendarRow(src, src.showInGoogle === true, false)));
          }
        };

        refreshCalendars = renderCalendars;
        renderCalendars();
        const activeCount = accounts.filter((a) => a.enabled !== false).length;
        const statusText = accounts.length
          ? (activeCount
              ? T.statusConnectedAccounts(activeCount, accounts.length - activeCount)
              : T.statusAllDisconnected)
          : '';
        if (!renderOpts.keepStatus) gStatus.textContent = statusText;
        return { accounts, allCals, calendarLoadError, statusText };
      };

      const sourceField = h('div', { class: 'field', 'data-help': T.sourceHelp },
        h('div', { class: 'section-title', text: T.syncSource }),
        selectEl([
          ['google', T.googleOption],
          ['ics', T.icsOption],
          ['local', T.localOption]
        ], s.sourceType || 'google', async (v) => {
          await save({ sourceType: v });
          syncSourceUI();
          if (opts.onAuthChanged) opts.onAuthChanged();
        })
      );

      const localPath = h('div', {
        class: 'hint',
        text: s.local && s.local.dir ? T.currentFolder(s.local.dir) : T.noFolder
      });
      const localStatus = h('div', { class: 'hint' });
      const btnPickLocal = h('button', { class: 'btn', type: 'button', text: T.chooseFolder });
      btnPickLocal.addEventListener('click', async () => {
        try {
          const r = await window.api.local.pickDir();
          if (!r || r.canceled) return;
          if (r.error) throw new Error(r.error);
          s.local = { ...(s.local || {}), dir: r.dir };
          localPath.textContent = T.currentFolder(r.dir);
          localStatus.textContent = T.localCreated;
          localStatus.className = 'hint set-ok';
          if (opts.onAuthChanged) opts.onAuthChanged();
        } catch (err) {
          localStatus.textContent = T.folderFailedPrefix + String(err.message || err);
          localStatus.className = 'hint set-bad';
        }
      });
      const btnBackupLocal = h('button', { class: 'btn', type: 'button', text: T.backupLocal });
      btnBackupLocal.addEventListener('click', async () => {
        try {
          const r = await window.api.local.backup();
          if (r && r.ok) {
            localStatus.textContent = T.backedUp(r.path);
            localStatus.className = 'hint set-ok';
          } else if (r && r.error) {
            localStatus.textContent = T.backupFailedPrefix + r.error;
            localStatus.className = 'hint set-bad';
          }
        } catch (err) {
          localStatus.textContent = T.backupFailedPrefix + String(err.message || err);
          localStatus.className = 'hint set-bad';
        }
      });
      const localPane = h('div', null,
        h('div', { class: 'section-title', style: 'font-size:0.9em;margin:10px 0 4px;border-bottom:0;color:var(--muted)' }, T.localCalendar),
        h('div', { class: 'hint', text: T.localCalendarDesc }),
        localPath,
        h('div', { class: 'row', style: 'margin-top:8px;gap:6px;flex-wrap:wrap' }, btnPickLocal, btnBackupLocal),
        localStatus
      );

      const googleAccountPane = h('div', null,
        h('div', { class: 'section-title', style: 'font-size:0.9em;margin:10px 0 4px;border-bottom:0;color:var(--muted)' }, T.accountTitle),
        gBox, gStatus, clientIdBox
      );
      const icsExtra = h('div', { class: 'ics-extra', hidden: true },
        h('div', { class: 'field' }, h('label', { text: T.displayNameOptional }), icsLabelInput),
        h('div', { class: 'field' }, h('label', { text: T.icsGroupLabel }), icsGroupInput),
        h('div', { class: 'field' }, h('label', { text: T.icsColorLabel }), icsColorBtn)
      );
      const btnIcsMore = h('button', { class: 'btn sm', type: 'button', text: T.moreOptions });
      btnIcsMore.addEventListener('click', () => {
        icsExtra.hidden = !icsExtra.hidden;
        btnIcsMore.textContent = icsExtra.hidden ? T.moreOptions : T.collapseOptions;
      });
      const icsPane = h('div', null,
        h('div', { class: 'section-title', style: 'font-size:0.9em;margin:10px 0 4px;border-bottom:0;color:var(--muted)' }, T.icsSubscriptionTitle),
        h('div', { class: 'warn', text: T.icsReadonlyWarn }),
        h('div', { class: 'field' }, h('label', { text: T.icsUrlOrFile }), icsInput),
        h('div', { class: 'row', style: 'margin-top:8px;gap:6px;flex-wrap:wrap' }, btnPickIcs, btnIcsMore, btnIcsSave),
        icsExtra,
        h('div', { class: 'hint', text: T.noIcsSourcesHint }),
        icsList,
        icsStatus
      );
      const calTitle = h('div', { class: 'section-title', text: T.calendarsToShow });
      const googleCalPane = h('div', null, calTitle, gGroupRow, gCals);

      const syncSourceUI = () => {
        const source = s.sourceType || 'google';
        const isIcs = source === 'ics';
        const isLocal = source === 'local';
        googleAccountPane.hidden = isIcs || isLocal;
        icsPane.hidden = !isIcs;
        localPane.hidden = !isLocal;
        calTitle.textContent = (isIcs || isLocal) ? T.calendarsShown : T.calendarsToShow;
        refreshCalendars();
      };

      const leftPane = col(sourceField, icsPane, localPane, googleAccountPane);
      leftPane.style.overflow = 'hidden';
      leftPane.style.minHeight = '0';
      const rightPane = col(googleCalPane);
      rightPane.style.overflow = 'hidden';
      rightPane.style.minHeight = '0';
      panes.google.style.overflow = 'hidden';
      panes.google.append(leftPane, rightPane);
      syncSourceUI();
      renderIcsList();
      renderGoogle().catch(() => { gBox.textContent = T.loadFailed; });
      if (auth && auth.authState && ['failed', 'timeout', 'cancelled'].includes(auth.authState.phase)) {
        const msg = String(auth.authState.error || (auth.authState.phase === 'cancelled' ? T.authCancelled : T.authTimeout) || '');
        if (msg) {
          gStatus.textContent = T.connectFailedPrefix + msg;
          gStatus.className = 'hint set-bad';
          gStatus.title = msg;
        }
      }

      /* ================= 組裝 ================= */
      const btnDone = h('button', { class: 'btn primary', type: 'button', text: T.done });
      btnDone.addEventListener('click', () => {
        closeSettings();
      });

      const btnCancel = h('button', { class: 'btn', type: 'button', text: T.cancel });
      btnCancel.addEventListener('click', async () => {
        await window.api.settings.save(s);
        window.api.win.setOpacity(s.appearance.opacity);
        closeSettings();
        if (opts.onChanged) opts.onChanged(await window.api.settings.get());
      });

      const statusSources = Array.isArray(auth.icsSources) ? auth.icsSources : [];
      const hasUsableIcsSource = statusSources.some((src) => src && src.enabled !== false);
      const apiStore = (window.CW && window.CW.api && window.CW.api.store) || {};
      const lastIcsErrors = Array.isArray(apiStore.icsErrors) ? apiStore.icsErrors : [];
      const hasIcsEvents = Array.isArray(apiStore.events) && apiStore.events.length > 0;
      const authStatusText = (auth.sourceType === 'local')
        ? (auth.localConfigured ? T.statusLocal : T.statusLocalNoDir)
        : (auth.sourceType === 'ics' && !hasUsableIcsSource)
          ? T.statusNoIcsSource
          : (auth.sourceType === 'ics' && lastIcsErrors.length)
            ? (hasIcsEvents ? T.statusPartial : T.statusSyncFailedLabel)
            : ((auth.connected || auth.icsConfigured) ? T.statusConnected : T.statusDisconnected);
      authEl = h('span', { class: 'hint', id: 'set-auth', text: authStatusText });
      hkStatusConflictEl = h('span', {
        class: 'hint set-bad hk-conflict-status',
        id: 'set-hk-conflict',
        text: '',
        hidden: 'hidden'
      });
      hkSetStatusHint();
      let authBaseText = authEl.textContent;
      let authBaseClass = authEl.className;
      authEl.title = authBaseText;
      restoreAuthHint = () => {
        authEl.textContent = authBaseText;
        authEl.className = authBaseClass;
        authEl.title = authBaseText;
      };
      const setAuthHint = (text, cls) => {
        authBaseText = text || '';
        authBaseClass = cls || 'hint';
        restoreAuthHint();
      };

      const btnBackup = h('button', { class: 'btn', type: 'button', text: T.backupSettings, title: T.backupSettingsTitle });
      btnBackup.addEventListener('click', async () => {
        try {
          const choice = await window.CW.dialog.choose(T.backupSecretQuestion || 'Include Client Secret in backup? (Encrypted in JSON)', {
            options: [
              { value: 'clientIdOnly', label: T.backupScopeClientIdOnly || 'Client ID only' },
              { value: 'includeSecret', label: T.backupScopeIncludeSecret || 'Include Client Secret', primary: true },
              { value: 'cancel', label: T.cancel || 'Cancel' }
            ],
            cancelText: T.cancel || 'Cancel'
          });
          if (!choice || choice === 'cancel') return;
          const r = await window.api.settings.exportFile({ includeClientSecret: choice === 'includeSecret', message: T.backupDialogHint });
          if (r && r.ok) setAuthHint(T.settingsBackedUp, 'hint set-ok');
          else if (r && r.error) setAuthHint(T.backupFailed + '：' + r.error, 'hint set-bad');
        } catch (err) {
          setAuthHint(T.backupFailed + '：' + String(err.message || err), 'hint set-bad');
        }
      });

      const describeBackupIssue = (item) => {
        if (!item) return '';
        if (typeof item === 'string') return item;
        switch (item.code) {
          case 'backupRootNotObject': return T.backupIssueRootNotObject;
          case 'backupNoSchemaVersion': return T.backupIssueNoSchemaVersion;
          case 'backupUnsupportedSchemaVersion':
            return T.backupIssueUnsupportedSchemaVersion(item.version, item.supported);
          case 'backupMissingField': return T.backupIssueMissingField(item.key);
          case 'backupBadSourceType': return T.backupIssueBadSourceType;
          case 'backupBadIcsSources': return T.backupIssueBadIcsSources;
          case 'backupBadCalendars': return T.backupIssueBadCalendars;
          default: return item.code || '';
        }
      };
      const formatBackupIssues = (list) => (Array.isArray(list)
        ? list.map(describeBackupIssue).filter(Boolean).join(T.backupIssueSeparator || '; ')
        : '');
      const formatRestoreDiff = (summary) => {
        const listSep = T.restoreListSeparator || ', ';
        const labelSep = T.restoreLabelSeparator || ': ';
        const parts = [];
        if (summary && Array.isArray(summary.changed) && summary.changed.length) {
          parts.push(T.restoreChanged(summary.changed.length) + labelSep + summary.changed.join(listSep));
        }
        if (summary && Array.isArray(summary.added) && summary.added.length) {
          parts.push(T.restoreAdded(summary.added.length) + labelSep + summary.added.join(listSep));
        }
        if (summary && Array.isArray(summary.removed) && summary.removed.length) {
          parts.push(T.restoreRemoved(summary.removed.length) + labelSep + summary.removed.join(listSep));
        }
        return parts.join('\n');
      };

      const btnRestore = h('button', { class: 'btn', type: 'button', text: T.restoreSettings });
      btnRestore.addEventListener('click', async () => {
        try {
          const dry = await window.api.settings.importFile({ dryRun: true });
          if (!dry || dry.canceled) return;
          if (!dry.ok) {
            setAuthHint(T.restoreInvalid + ' ' + formatBackupIssues(dry.errors), 'hint set-bad');
            return;
          }
          const missingKeys = Array.isArray(dry.missingKeys) ? dry.missingKeys : [];
          if (missingKeys.length) {
            await window.CW.dialog.alert(T.restoreMissingKeys(missingKeys.join(T.restoreListSeparator || ', ')));
          }
          const diffText = formatRestoreDiff(dry.summary);
          const warnText = Array.isArray(dry.warnings) && dry.warnings.length
            ? T.restoreWarnings(formatBackupIssues(dry.warnings))
            : '';
          if (diffText) {
          const msg = [
            T.restoreConfirm ? T.restoreConfirm(diffText) : '即將套用以下設定變更：\n\n' + diffText + '\n\n確定要覆蓋目前設定嗎？',
            warnText
          ].filter(Boolean).join('\n\n');
          const ok = await window.CW.dialog.confirm(msg, {
            okText: T.restoreSettings || 'Restore backup',
            cancelText: T.cancel || 'Cancel'
          });
          if (!ok) return;
          const r = await window.api.settings.importFile({ apply: true, path: dry.path });
          if (r && r.ok) {
            s = r.settings;
            closeSettings();
            await open(opts);
          } else if (r && r.error) {
            setAuthHint(T.readFailed + '：' + r.error, 'hint set-bad');
          }
          }
        } catch (err) {
          setAuthHint(T.readFailed + '：' + String(err.message || err), 'hint set-bad');
        }
      });

      modal = h('div', { class: 'modal settings' },
        h('h3', { text: T.settingsTitle }),
        h('div', { class: 'modal-body' }, tabsBar, paneWrap),
        h('div', { class: 'modal-actions' },
          authEl,
          hkStatusConflictEl,
          btnBackup, btnRestore, btnCancel, btnDone));
      mask = h('div', { class: 'modal-mask' }, modal);
      mask.addEventListener('mousedown', (e) => {
        if (e.target === mask) { closeSettings(); }
      });
      openedOk = true;
    } finally {
      if (!openedOk) {
        settingsOpen = false;
        try { window.api.win.modal(false); } catch { /* ignore */ }
      }
    }

    root.appendChild(mask);
    ICONS.hydrate(mask);

    /* 滑入設定項時在底部狀態列顯示說明；移出立即復原，避免殘留 */
    const showHelp = (e) => {
      const t = e.target.closest('[data-help]');
      if (!t || !paneWrap.contains(t)) return;
      authEl.textContent = t.dataset.help;
      authEl.className = 'hint set-help';
      authEl.title = t.dataset.help;
    };
    const hideHelp = (e) => {
      const t = e.target.closest('[data-help]');
      if (!t) return;
      if (e.relatedTarget && t.contains(e.relatedTarget)) return;
      restoreAuthHint();
    };
    paneWrap.addEventListener('mouseover', showHelp);
    paneWrap.addEventListener('mouseout', hideHelp);
    modal.addEventListener('mouseleave', restoreAuthHint);

    /* 讓設定面板本身可取得焦點，Esc 才穩定收得到 */
    modal.tabIndex = -1;
    modal.focus();
    settingsKeyHandler = (e) => {
      const target = e.target;
      const tablist = target && target.closest ? target.closest('[role="tablist"]') : null;
      const tab = tablist && target.closest ? target.closest('[role="tab"]') : null;
      /* 原生 select（含語言選單）方向鍵交給瀏覽器處理，不攔截 */
      if (target && target.closest && target.closest('select')) return;
      if (tab && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
        e.preventDefault();
        e.stopPropagation();
        const cur = tab.getAttribute('data-tab-key')
          || TABS.find((k) => tabBtns[k] && tabBtns[k].getAttribute('aria-selected') === 'true')
          || 'display';
        const idx = TABS.indexOf(cur);
        const next = (idx + (e.key === 'ArrowLeft' ? -1 : 1) + TABS.length) % TABS.length;
        activate(TABS[next], true);
        return;
      }
      if (tab && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
        e.preventDefault();
        e.stopPropagation();
        paneWrap.scrollTop += e.key === 'ArrowUp' ? -48 : 48;
        return;
      }
      if (e.key !== 'Escape' && e.key !== 'Esc') return;
      /* 確認框優先自己處理；熱鍵錄製中則只取消錄製 */
      if (document.querySelector('.confirm-mask')) return;
      if (document.querySelector('input.rec, textarea.rec')) return;
      /* 次級選單展開時先收起選單，再按一次才關面板 */
      if (document.querySelector('.popover')) {
        window.CW.pickers.closeAll();
        return;
      }
      e.preventDefault();
      e.stopPropagation();
      closeSettings();
    };
    /* 同時掛在 window 與 document 的捕獲階段，焦點落在任何控件上都收得到 */
    window.addEventListener('keydown', settingsKeyHandler, true);
    document.addEventListener('keydown', settingsKeyHandler, true);
    activate(opts.initialTab || 'display', Boolean(opts.focusTab));
    if (opts.focusLocale) {
      requestAnimationFrame(() => {
        if (selLocale && selLocale.isConnected) selLocale.focus({ preventScroll: true });
      });
    } else {
      const activeKey = TABS.find((k) => tabBtns[k] && tabBtns[k].getAttribute('aria-selected') === 'true') || 'display';
      requestAnimationFrame(() => {
        if (tabBtns[activeKey] && tabBtns[activeKey].isConnected) {
          tabBtns[activeKey].focus({ preventScroll: true });
        }
      });
    }
  }

  return { open, isOpen: () => settingsOpen };
})();
