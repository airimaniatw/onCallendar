'use strict';

/* 行程編輯器 / 剪貼簿匯入 */
window.CW = window.CW || {};

window.CW.editor = (function () {
  const DU = window.CW.dateUtils;
  const P = window.CW.parser;
  const PK = window.CW.pickers;
  const ICONS = window.CW.icons;
  const T = window.CW.t;

  const WEEK_KEYS = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'];

  const pad2 = (n) => String(n).padStart(2, '0');
  const alertTimeText = (mins) => `${pad2(Math.floor(mins / 60))}:${pad2(mins % 60)}`;
  function eventStartMoment(v) {
    const date = String((v && v.startDate) || '').slice(0, 10);
    const time = v && !v.allDay ? String(v.startTime || '09:00') : '00:00';
    const d = new Date(`${date}T${time}:00`);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  function defaultAlert() {
    return { count: 1, unit: 'day', time: '09:00', draft: true };
  }
  function blankAlert() {
    return { count: 1, unit: 'day', time: '09:00', draft: false };
  }
  function alertFromMinutes(minutes, v) {
    const start = eventStartMoment(v);
    const total = Math.max(0, Number(minutes) || 0);
    if (!start) return { count: 0, unit: 'day', time: '09:00', draft: false };
    const at = new Date(start.getTime() - total * 60000);
    let count = Math.floor(total / 1440);
    let unit = 'day';
    if (count >= 7 && count % 7 === 0) {
      count /= 7;
      unit = 'week';
    }
    return { count, unit, time: alertTimeText(at.getHours() * 60 + at.getMinutes()), draft: false };
  }
  function alertToMinutes(alert, v) {
    const start = eventStartMoment(v);
    if (!start || !alert || alert.draft) return null;
    const count = Math.max(0, Number(alert.count) || 0);
    const days = alert.unit === 'week' ? 7 : 1;
    const at = new Date(start);
    at.setDate(at.getDate() - count * days);
    const parts = String(alert.time || '09:00').split(':').map(Number);
    at.setHours(Number.isFinite(parts[0]) ? parts[0] : 0, Number.isFinite(parts[1]) ? parts[1] : 0, 0, 0);
    return Math.max(0, Math.round((start.getTime() - at.getTime()) / 60000));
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

  /* 內建深色 Modal：取代 Windows 原生 confirm/alert，避免白框與焦點跳動 */
  const dialog = (function () {
    let active = null;
    function close(value) {
      if (!active) return;
      const current = active;
      active = null;
      document.removeEventListener('keydown', current.onKey, true);
      current.mask.remove();
      current.resolve(value);
      try { current.previous && current.previous.focus({ preventScroll: true }); } catch { /* ignore */ }
    }
    function open(message, opts = {}) {
      if (active) close(false);
      return new Promise((resolve) => {
        const card = h('div', { class: 'modal confirm-box' });
        card.appendChild(h('div', { class: 'confirm-text', text: message }));
        const actions = h('div', { class: 'modal-actions' });
        const btnNo = opts.alert ? null : h('button', {
          class: 'btn', type: 'button', text: opts.cancelText || T.cancel || '取消'
        });
        const btnYes = h('button', {
          class: 'btn primary', type: 'button', text: opts.okText || T.confirm || '確定'
        });
        if (btnNo) actions.appendChild(btnNo);
        actions.appendChild(btnYes);
        card.appendChild(actions);
        const mask = h('div', { class: 'modal-mask confirm-mask' }, card);
        const previous = document.activeElement;
        document.body.appendChild(mask);
        ICONS.hydrate(mask);
        const onKey = (e) => {
          if (e.key === 'Escape' || e.key === 'Esc') {
            if (document.querySelector('.popover')) return;
            e.preventDefault();
            e.stopPropagation();
            close(false);
          } else if (e.key === 'Enter') {
            e.preventDefault();
            close(true);
          }
        };
        if (btnNo) btnNo.addEventListener('click', () => close(false));
        btnYes.addEventListener('click', () => close(true));
        mask.addEventListener('mousedown', (e) => {
          if (e.target === mask) close(false);
        });
        document.addEventListener('keydown', onKey, true);
        active = { mask, onKey, resolve, previous };
        setTimeout(() => btnYes.focus(), 20);
      });
    }
    /* 多選項 Modal：用於「僅此行程 / 此及後續 / 全部行程」這類範圍詢問。
       回傳被點選的 value；按取消或 Esc 回傳 null。 */
    function choose(message, opts = {}) {
      if (active) close(false);
      return new Promise((resolve) => {
        const card = h('div', { class: 'modal confirm-box' });
        card.appendChild(h('div', { class: 'confirm-text', text: message }));
        const actions = h('div', { class: 'modal-actions' });
        const options = Array.isArray(opts.options) ? opts.options : [];
        const previous = document.activeElement;
        let settled = false;
        let mask = null;
        const finish = (value) => {
          if (settled) return;
          settled = true;
          active = null;
          document.removeEventListener('keydown', onKey, true);
          if (mask) mask.remove();
          resolve(value);
          try { previous && previous.focus({ preventScroll: true }); } catch { /* ignore */ }
        };
        const onKey = (e) => {
          if (e.key === 'Escape' || e.key === 'Esc') {
            if (document.querySelector('.popover')) return;
            e.preventDefault();
            e.stopPropagation();
            finish(null);
          } else if (e.key === 'Enter') {
            const primary = options.find((o) => o.primary && !o.disabled);
            if (primary) {
              e.preventDefault();
              finish(primary.value);
            }
          }
        };
        options.forEach((opt) => {
          const btn = h('button', {
            class: 'btn' + (opt.primary ? ' primary' : ''),
            type: 'button',
            text: opt.label || '',
            title: opt.hint || ''
          });
          if (opt.disabled) btn.disabled = true;
          btn.addEventListener('click', () => {
            if (!opt.disabled) finish(opt.value);
          });
          actions.appendChild(btn);
        });
        const btnCancel = h('button', { class: 'btn', type: 'button', text: opts.cancelText || T.cancel || '取消' });
        btnCancel.addEventListener('click', () => finish(null));
        actions.appendChild(btnCancel);
        card.appendChild(actions);
        mask = h('div', { class: 'modal-mask confirm-mask' }, card);
        document.body.appendChild(mask);
        ICONS.hydrate(mask);
        document.addEventListener('keydown', onKey, true);
        active = { mask, onKey, resolve: finish, previous };
        const primaryBtn = [...actions.querySelectorAll('button')].find((b) => b.classList.contains('primary') && !b.disabled);
        setTimeout(() => (primaryBtn || btnCancel).focus(), 20);
      });
    }

    return {
      confirm: (message, opts = {}) => open(message, opts).then((ok) => Boolean(ok)),
      alert: (message, opts = {}) => open(message, { ...opts, alert: true }).then(() => undefined),
      choose,
      close: () => close(false)
    };
  })();
  window.CW.dialog = dialog;

  let modalOpen = false;
  let escHandler = null;
  let modalCleanup = null;

  function closeModal() {
    PK.closeAll();
    if (modalCleanup) {
      modalCleanup();
      modalCleanup = null;
    }
    if (escHandler) {
      document.removeEventListener('keydown', escHandler, true);
      escHandler = null;
    }
    if (modalOpen) {
      modalOpen = false;
      try { window.api.win.modal(false); } catch { /* ignore */ }
    }
    const root = document.getElementById('modal-root');
    if (root) root.innerHTML = '';
  }

  /* 標題可為空：編輯行程時不再另外顯示「編輯行程」表頭 */
  function openModal(title, body, actions, opts = {}) {
    closeModal();
    const isEdBody = body.classList && body.classList.contains('ed-body');
    const modal = h('div', { class: 'modal' + (isEdBody ? ' wide editor-modal' : '') });
    if (title) modal.appendChild(h('h3', { text: title }));
    modal.appendChild(isEdBody ? body : h('div', { class: 'modal-body' }, body));
    if (actions) modal.appendChild(actions);

    const mask = h('div', { class: 'modal-mask' }, modal);
    /* 遮罩點擊與 Esc 走同一出口：先問 beforeClose，避免繞過未儲存變更的確認 */
    const tryClose = () => {
      if (document.querySelector('.confirm-mask')) return;
      if (opts.beforeClose && opts.beforeClose() === false) return;
      closeModal();
      if (opts.onClosed) opts.onClosed();
    };
    mask.addEventListener('mousedown', (e) => { if (e.target === mask) tryClose(); });
    document.getElementById('modal-root').appendChild(mask);
    ICONS.hydrate(mask);
    modalOpen = true;
    try { window.api.win.modal(true); } catch { /* ignore */ }
    escHandler = (e) => {
      if (e.key !== 'Escape') return;
      /* 次級選單優先自己處理 */
      if (document.querySelector('.popover')) return;
      tryClose();
    };
    document.addEventListener('keydown', escHandler, true);
    return { mask, modal };
  }

  /* 自繪確認框：統一走內建 Modal，維持深色主題 */
  function askConfirm(message, okText) {
    return window.CW.dialog.confirm(message, { okText: okText || T.confirm || '確定' });
  }

  function field(label, control, extra, cls) {
    return h('div', { class: 'field' + (cls ? ' ' + cls : '') },
      h('label', { text: label }),
      extra ? h('div', { class: 'row', style: 'gap:4px;align-items:stretch' }, control, extra) : control
    );
  }

  function fakeBtn(text, onClick, opts = {}) {
    const b = h('button', { class: 'fake-input' + (opts.placeholder ? ' placeholder' : ''), type: 'button' });
    b.appendChild(h('span', { class: 'val', text }));
    const chev = h('span', { class: 'chev' });
    chev.innerHTML = ICONS.svg(opts.icon || 'chevron-down', 'sm');
    b.appendChild(chev);
    if (opts.title) b.title = opts.title;
    if (opts.disabled) {
      b.disabled = true;
      b.classList.add('is-disabled');
    }
    b.addEventListener('click', (e) => {
      if (opts.disabled) { e.preventDefault(); return; }
      onClick(e);
    });
    if (opts.flex) b.style.flex = opts.flex;
    return b;
  }

  function iconBtn(icon, title, onClick) {
    const b = h('button', { class: 'icon-inline', type: 'button', title });
    b.innerHTML = ICONS.svg(icon, 'sm');
    b.addEventListener('click', onClick);
    return b;
  }

  /* ---------------- 行程編輯 ---------------- */
  function openEvent(opts) {
    try {
    const mode = opts.mode || 'create';
    const ev = opts.event || null;
    const d = opts.defaults || {};
    const calendars = (opts.calendars && opts.calendars.length
      ? opts.calendars
      : [{ id: 'primary', name: T.primaryCalendar || '主要行事曆', writable: true }]).slice();
    const calPrefix = (c) => {
      const email = String((c && c.accountEmail) || '');
      const at = email.indexOf('@');
      return at > 0 ? email.slice(0, at) : '';
    };
    const calLabel = (c) => `${(c && c.name) || ''}${calPrefix(c) ? ' - ' + calPrefix(c) : ''}`;
    calendars.sort((a, b) => calLabel(a).localeCompare(calLabel(b), 'en', { sensitivity: 'base', numeric: true }));
    /* 只讀行事曆（例如訂閱的行事曆）不能用來建立行程，預設挑第一個可寫入的 */
    const writableCals = calendars.filter((c) => c.writable !== false);
    const defaultCal = writableCals[0] || null;

    const evEndYmd = ev && ev.end ? String(ev.end).slice(0, 10) : '';
    const repeat = ev ? P.parseRRule(ev.recurrence) : null;
    const state = {
      title: ev ? ev.title : '',
      allDay: ev ? ev.allDay : Boolean(d.allDay),
      startDate: ev ? String(ev.start).slice(0, 10) : (d.startDate || DU.ymd(new Date())),
      startTime: ev && !ev.allDay ? DU.hm(new Date(ev.start)) : (d.startTime || '09:00'),
      endDate: ev
        ? (ev.allDay && evEndYmd ? DU.ymd(DU.addDays(DU.parseYmd(evEndYmd), -1)) : evEndYmd)
        : (d.endDate || d.startDate || DU.ymd(new Date())),
      endTime: ev && !ev.allDay ? DU.hm(new Date(ev.end)) : (d.endTime || '10:00'),
      location: ev ? ev.location : '',
      description: ev ? ev.description : '',
      calendarId: ev ? (ev.key || ev.calendarId) : (defaultCal ? (defaultCal.key || defaultCal.id) : ''),
      freq: repeat ? repeat.freq : 'none',
      interval: repeat ? repeat.interval : 1,
      byDay: repeat ? repeat.byDay.slice() : [],
      byDayNth: repeat ? Boolean(repeat.byDayNth) : false,
      nth: repeat ? repeat.nth : 1,
      weekday: repeat ? repeat.weekday : 'MO',
      byMonth: repeat && repeat.byMonth > 0
        ? repeat.byMonth
        : (Number(String(ev ? ev.start : (d.startDate || DU.ymd(new Date()))).slice(5, 7)) || 1),
      byMonthDay: repeat && repeat.byMonthDay > 0
        ? repeat.byMonthDay
        : (Number(String(ev ? ev.start : (d.startDate || DU.ymd(new Date()))).slice(8, 10)) || 1),
      endType: repeat ? repeat.endType : 'never',
      count: repeat ? repeat.count : 10,
      until: repeat ? repeat.until : '',
      customFreq: repeat ? repeat.customFreq : 'WEEKLY',
      recurrence: ev && ev.recurrence
        ? (Array.isArray(ev.recurrence) ? ev.recurrence.slice() : [String(ev.recurrence)])
        : null,
      repeatRemoved: false,
      recurrenceTouched: false,
      reminders: ev && ev.reminders && Array.isArray(ev.reminders.overrides)
        ? ev.reminders.overrides.map((o) => alertFromMinutes(o.minutes, ev))
        : []
    };
    /* 既有事件若沿用 Google 預設提醒，未動過就維持 useDefault；新建事件則預設不提醒 */
    state.remindersTouched = !ev || Boolean(ev.reminders && ev.reminders.useDefault === false);
    const touchRecurrence = () => { state.recurrenceTouched = true; };

    const forcedReadOnly = Boolean(opts.readOnly);
    let readOnly = forcedReadOnly;
    if (mode === 'create' && writableCals.length && !writableCals.some((c) => (c.key || c.id) === state.calendarId)) {
      state.calendarId = defaultCal.key || defaultCal.id;
    }
    const isInstance = Boolean(ev && ev.recurringEventId);
    let byDayTouched = false;
    let nthTouched = false;
    let statusErr = '';
    const statusNotice = opts.notice || '';
    if (!readOnly && mode === 'create' && !writableCals.length) {
      readOnly = true;
      statusErr = T.noWritableCalendar || '目前沒有可寫入的行事曆，請先連接帳號或切換來源';
    }

    /* 標題直接當作表頭使用，省下一行高度 */
    const titleInput = h('input', {
      type: 'text',
      class: 'ed-title',
      placeholder: mode === 'create' ? "Airi's birthday" : (T.titlePlaceholder || '標題')
    });
    titleInput.value = state.title;

    /* 全天 */
    const allDayBox = h('input', { type: 'checkbox' });
    allDayBox.checked = state.allDay;

    const startDateBtn = fakeBtn(state.startDate, () => {
      PK.datePicker(startDateBtn, state.startDate, (v) => {
        state.startDate = v;
        startDateBtn.querySelector('.val').textContent = v;
        if (state.endDate < v) {
          state.endDate = v;
          endDateBtn.querySelector('.val').textContent = v;
        }
        syncCycleFromStart();
        statusErr = '';
        refreshStatus();
      });
    }, { icon: 'calendar', flex: '1.35 1 0' });

    const startTimeField = PK.timeField(state.startTime, (v) => {
      const prev = state.startTime;
      state.startTime = v;
      if (state.startDate === state.endDate) {
        let diff = toMin(state.endTime) - toMin(prev);
        if (!(diff > 0)) diff = 60;
        state.endTime = fromMin(toMin(v) + diff);
        endTimeField.value = state.endTime;
      }
      statusErr = '';
      markDirty();
      refreshStatus();
    });
    const endTimeField = PK.timeField(state.endTime, (v) => {
      state.endTime = v;
      statusErr = '';
      markDirty();
      refreshStatus();
    });

    const endDateBtn = fakeBtn(state.endDate, () => {
      PK.datePicker(endDateBtn, state.endDate, (v) => {
        state.endDate = v;
        endDateBtn.querySelector('.val').textContent = v;
      });
    }, { icon: 'calendar', flex: '1.35 1 0' });

    const setTimeDisabled = (field, off) => {
      field.el.classList.toggle('is-off', off);
      field.el.setAttribute('aria-disabled', off ? 'true' : 'false');
      field.el.querySelectorAll('input,button').forEach((x) => { x.disabled = off; });
    };
    const syncAllDay = () => {
      const on = allDayBox.checked;
      state.allDay = on;
      setTimeDisabled(startTimeField, on);
      setTimeDisabled(endTimeField, on);
    };
    allDayBox.addEventListener('change', () => {
      syncAllDay();
      statusErr = '';
      markDirty();
      refreshStatus();
    });
    syncAllDay();

    /* 地點 + 地圖 */
    const locInput = h('input', { type: 'text', placeholder: T.locationPlaceholder || '選填' });
    locInput.value = state.location || '';
    const mapBtn = iconBtn('map', T.openMap || '在地圖中開啟', () => {
      const q = locInput.value.trim();
      if (!q) return;
      window.api.openExternal(`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(q)}`);
    });

    /* 沒有地點時地圖按鈕停用，避免拿標題去搜尋 */
    const syncMapBtn = () => {
      const has = Boolean(locInput.value.trim());
      mapBtn.disabled = !has;
      mapBtn.title = has ? (T.openMap || '在地圖中開啟') : T.noLocation || '此行程沒有地點';
      mapBtn.style.opacity = has ? '' : '0.3';
      mapBtn.style.cursor = has ? '' : 'default';
    };
    locInput.addEventListener('input', syncMapBtn);
    syncMapBtn();

    /* 備註 */
    const noteInput = h('textarea', {
      class: 'ed-note',
      rows: '5',
      placeholder: [T.notePlaceholder || '選填：議程、與會人…', T.notePlaceholderHint || '* supports hyperlinks'].join('\n')
    });
    noteInput.value = state.description || '';

    /* 行事曆 */
    const initialCal = calendars.find((c) => (c.key || c.id) === state.calendarId)
      || writableCals[0]
      || { name: T.noWritableCalendar || '' };
    const localOnly = calendars.length === 1 && Boolean(calendars[0].local);
    const localMainName = (file) => String(file || '').trim().split(/[\\/]/).pop() || String(file || '').trim();
    const calText = localOnly ? (localMainName(initialCal.title) || calLabel(initialCal)) : calLabel(initialCal);
    const calTip = localOnly ? String(initialCal.title || '') : '';
    const calBtn = fakeBtn(
      calText,
      () => {
        const pickable = mode === 'create' ? writableCals : calendars;
        if (!pickable.length) {
          statusErr = T.noWritableCalendar || '目前沒有可寫入的行事曆，請先連接 Google 帳號或切換來源';
          refreshStatus();
          return;
        }
        PK.select(calBtn, pickable.map((c) => ({
          value: c.key || c.id, label: calLabel(c), hint: c.writable === false ? T.readOnly || '唯讀' : ''
        })), state.calendarId, (v) => {
          state.calendarId = v;
          const hit = calendars.find((c) => (c.key || c.id) === v);
          calBtn.querySelector('.val').textContent = hit ? calLabel(hit) : v;
          markDirty();
          syncReadOnly();
          try { window.api.settings.save({ view: { lastCalendarId: v } }); } catch { /* ignore */ }
        }, { title: T.selectCalendar || '選擇行事曆' });
      }
    );

    /* 重複：直接內嵌在表單裡展開，不再彈次級選單 */
    calBtn.disabled = localOnly;
    calBtn.classList.toggle('is-disabled', localOnly);
    calBtn.title = calTip;
    const calSlot = h('div', { class: 'ed-cal-slot' + (localOnly ? ' is-disabled' : ''), title: calTip }, calBtn);
    const REP_KEYS = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'];
    const repLabels = () => T.repWeekdays || ['日', '一', '二', '三', '四', '五', '六'];
    const repShortLabels = () => T.repWeekdaysShort || repLabels();
    /* 每月第 N 個星期幾：英文版依 Monday..Sunday 排列，繁中版維持原順序 */
    const nthKeys = () => (document.documentElement.lang === 'en'
      ? ['MO', 'TU', 'WE', 'TH', 'FR', 'SA', 'SU']
      : REP_KEYS.slice());
    const repLongLabels = () => T.repWeekdaysLong || repLabels();
    if (!state.byDay.length && (state.freq === 'weekly'
      || (state.freq === 'custom' && state.customFreq === 'WEEKLY'))) {
      const start = new Date(`${state.startDate}T00:00:00`);
      if (!Number.isNaN(start.getTime())) state.byDay = [REP_KEYS[start.getDay()]];
    }
    if (!state.byDay.length && state.freq === 'weekdays') {
      state.byDay = ['MO', 'TU', 'WE', 'TH', 'FR'];
    }
    const UNIT_OF_FREQ = {
      daily: T.unitDay || '天', weekly: T.unitWeek || '週', weekdays: T.unitWeek || '週',
      monthly: T.unitMonth || '月', monthlyNth: T.unitMonth || '月', monthlyLast: T.unitMonth || '月', yearly: T.unitYear || '年'
    };
    const UNIT_TO_FREQ = { 天: 'DAILY', 週: 'WEEKLY', 月: 'MONTHLY', 年: 'YEARLY' };
    const UNIT_BY_CODE = { DAILY: T.unitDay, WEEKLY: T.unitWeek, MONTHLY: T.unitMonth, YEARLY: T.unitYear };
    const unitCodeOf = (u) => {
      const map = {
        [T.unitDay || '天']: 'DAILY',
        [T.unitWeek || '週']: 'WEEKLY',
        [T.unitMonth || '月']: 'MONTHLY',
        [T.unitYear || '年']: 'YEARLY'
      };
      return map[u] || 'WEEKLY';
    };

    const repWrap = h('div', { class: 'ed-repeat' });

    const repType = document.createElement('select');
    repType.className = 'rep-type';
    [
      ['daily', T.freqDaily || '每天'], ['weekly', T.freqWeekly || '每週'],
      ['weekdays', T.freqWeekdays || '平日（週一至週五）'], ['monthly', T.freqMonthly || '每月（同一天）'],
      ['monthlyNth', T.freqMonthlyNth || '每月第幾個星期幾'], ['monthlyLast', T.freqMonthlyLast || '每月最後一個星期幾'],
      ['yearly', T.freqYearly || '每年（同月日）'], ['custom', T.freqCustom || '自訂']
    ].forEach(([v, t]) => {
      const o = document.createElement('option');
      o.value = v;
      o.textContent = t;
      repType.appendChild(o);
    });
    /* 既有事件若帶 INTERVAL，改用「自訂」呈現，否則間隔值會被藏在停用欄位裡。 */
    const customRule = state.freq === 'custom'
      || (state.freq !== 'none'
        && Number(state.interval) > 1
        && ['daily', 'weekly', 'weekdays', 'monthly', 'yearly'].includes(state.freq));
    const initialRepeatFreq = customRule
      ? 'custom'
      : (state.freq && state.freq !== 'none' ? state.freq : 'daily');
    let lastRepeatFreq = initialRepeatFreq;
    repType.value = initialRepeatFreq;

    /* 自訂頻率草稿：切到其他頻率再切回「自訂」時，保留原本的間隔／單位／星期，
       避免「3 天 → 每年 → 自訂」被誤寫成「3 年」，也避免每週多選被重置成開始日的單一星期。 */
    let customDraft = null;

    const repNone = document.createElement('input');
    repNone.type = 'checkbox';
    repNone.id = 'rep-none';
    repNone.checked = (state.freq || 'none') === 'none';
    const repNoneLab = h('label', { class: 'check-line', for: 'rep-none' },
      repNone, h('span', { text: T.freqNone || '不重複' }));

    const repNum = document.createElement('input');
    repNum.type = 'number';
    repNum.min = '1';
    repNum.max = '99';
    repNum.className = 'rep-num';
    repNum.value = String(state.interval || 1);

    const repUnit = document.createElement('select');
    repUnit.className = 'rep-unit';
    [T.unitDay || '天', T.unitWeek || '週', T.unitMonth || '月', T.unitYear || '年'].forEach((u) => {
      const o = document.createElement('option');
      o.value = u;
      o.textContent = u;
      repUnit.appendChild(o);
    });
    repUnit.value = state.freq === 'custom'
      ? (UNIT_BY_CODE[state.customFreq] || UNIT_OF_FREQ.weekly)
      : (UNIT_OF_FREQ[state.freq] || UNIT_OF_FREQ.weekly);

    const repChips = h('div', { class: 'rep-chips' });
    repShortLabels().forEach((lb, i) => {
      const k = REP_KEYS[i];
      const b = h('button', { class: 'wchip' + (state.byDay.includes(k) ? ' on' : ''), type: 'button', text: lb });
      b.addEventListener('click', () => {
        if (b.disabled) return;
        touchRecurrence();
        byDayTouched = true;
        if (state.byDay.includes(k)) state.byDay = state.byDay.filter((x) => x !== k);
        else state.byDay.push(k);
        state.byDayNth = false;
        if (customDraft) customDraft.byDay = state.byDay.slice();
        b.classList.toggle('on', state.byDay.includes(k));
        statusErr = '';
        markDirty();
        refreshStatus();
      });
      repChips.appendChild(b);
    });

    const repNth = document.createElement('select');
    [1, 2, 3, 4, 5].forEach((n) => {
      const o = document.createElement('option');
      o.value = String(n);
      o.textContent = T.nthOne ? T.nthOne(n) : `第 ${n} 個`;
      o.selected = Number(state.nth) === n;
      repNth.appendChild(o);
    });
    const repWd = document.createElement('select');
    const longLabels = repLongLabels();
    nthKeys().forEach((key) => {
      const o = document.createElement('option');
      o.value = key;
      o.textContent = longLabels[REP_KEYS.indexOf(key)] || key;
      o.selected = state.weekday === key;
      repWd.appendChild(o);
    });
    repNth.addEventListener('change', () => {
      touchRecurrence();
      nthTouched = true;
      state.nth = Number(repNth.value);
      state.byDayNth = true;
      statusErr = '';
      markDirty();
      refreshStatus();
    });
    repWd.addEventListener('change', () => {
      touchRecurrence();
      nthTouched = true;
      state.weekday = repWd.value;
      statusErr = '';
      markDirty();
      refreshStatus();
    });
    const repNthRow = h('div', { class: 'rep-row' });
    repNthRow.append(repNth, repWd);

    const repUntilVal = h('span', { class: 'val', text: state.until || T.chooseDate || '選擇日期' });
    const repUntilChev = h('span', { class: 'chev' });
    repUntilChev.innerHTML = ICONS.svg('calendar', 'sm');
    const repUntil = h('button', { class: 'fake-input rep-date', type: 'button' }, repUntilVal, repUntilChev);
    repUntil.addEventListener('click', () => {
      if (repUntil.disabled) return;
      state.endType = 'until';
      repNever.checked = false;
      syncRep();
      PK.datePicker(repUntil, state.until || state.startDate, (v) => {
        touchRecurrence();
        state.until = v;
        state.endType = 'until';
        repUntilVal.textContent = v;
        repNever.checked = false;
        statusErr = '';
        markDirty();
        syncRep();
        refreshStatus();
      });
    });

    const repCount = document.createElement('input');
    repCount.type = 'number';
    repCount.min = '1';
    repCount.max = '999';
    repCount.className = 'rep-count';
    repCount.placeholder = T.count || '次數';
    repCount.addEventListener('click', () => {
      if (repCount.disabled || repNone.checked || state.endType === 'count') return;
      touchRecurrence();
      state.endType = 'count';
      state.until = '';
      repNever.checked = false;
      repCount.readOnly = false;
      syncRep();
      refreshStatus();
    });
    repCount.value = state.endType === 'count' ? String(state.count || '') : '';
    repCount.addEventListener('input', () => {
      touchRecurrence();
      if (repCount.value === '') {
        state.endType = 'never';
        state.count = 10;
        state.until = '';
        repUntilVal.textContent = T.chooseDate || '選擇日期';
        repNever.checked = true;
      } else {
        state.count = Math.max(1, Math.min(999, Number(repCount.value) || 1));
        state.endType = 'count';
        state.until = '';
        repUntilVal.textContent = T.chooseDate || '選擇日期';
        repNever.checked = false;
      }
      statusErr = '';
      markDirty();
      syncRep();
      refreshStatus();
    });

    const repNever = document.createElement('input');
    repNever.type = 'checkbox';
    repNever.id = 'rep-never';
    repNever.checked = (state.endType || 'never') === 'never';
    const repNeverLab = h('label', { class: 'check-line', for: 'rep-never' },
      repNever, h('span', { text: T.repeatForever || '不斷重複' }));
    repNever.addEventListener('change', () => {
      touchRecurrence();
      if (repNever.checked) {
        state.endType = 'never';
      } else {
        state.endType = state.until ? 'until' : 'count';
        if (state.endType === 'count') {
          state.count = Number(repCount.value) || 10;
          repCount.value = String(state.count);
        }
      }
      statusErr = '';
      markDirty();
      syncRep();
      refreshStatus();
    });

    function toMin(hm) {
      const p = String(hm || '0:0').split(':');
      return (Number(p[0]) || 0) * 60 + (Number(p[1]) || 0);
    }
    function fromMin(n) {
      const v = Math.max(0, Math.min(1439, Math.round(n)));
      return `${String(Math.floor(v / 60)).padStart(2, '0')}:${String(v % 60).padStart(2, '0')}`;
    }
    function ruleDays() {
      const start = new Date(`${state.startDate}T00:00:00`);
      const out = [];
      if (Number.isNaN(start.getTime())) return out;
      const t = state.freq;
      if (t === 'none') return [start];
      const step = Math.max(1, Number(state.interval) || 1);
      const custom = state.customFreq || 'WEEKLY';
      const byDay = state.byDay.length ? state.byDay.slice() : [REP_KEYS[start.getDay()]];
      const nth = Math.max(1, Math.min(5, Number(state.nth) || 1));
      const wd = REP_KEYS.indexOf(state.weekday);
      const until = state.until ? new Date(`${state.until}T00:00:00`) : null;
      for (let i = 0; i < 3660; i++) {
        const d = new Date(start);
        d.setDate(d.getDate() + i);
        if (until && d > until) break;
        let hit = false;
        if (t === 'daily' || (t === 'custom' && custom === 'DAILY')) {
          hit = i % step === 0;
        } else if (t === 'weekly' || (t === 'custom' && custom === 'WEEKLY')) {
          hit = Math.floor(i / 7) % step === 0 && byDay.includes(REP_KEYS[d.getDay()]);
        } else if (t === 'weekdays') {
          hit = Math.floor(i / 7) % step === 0 && d.getDay() >= 1 && d.getDay() <= 5;
        } else if (t === 'monthly' || (t === 'custom' && custom === 'MONTHLY')) {
          const months = (d.getFullYear() - start.getFullYear()) * 12 + (d.getMonth() - start.getMonth());
          const last = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
          hit = months % step === 0 && d.getDate() === Math.min(start.getDate(), last);
        } else if (t === 'monthlyNth') {
          const months = (d.getFullYear() - start.getFullYear()) * 12 + (d.getMonth() - start.getMonth());
          hit = months % step === 0 && d.getDay() === wd && Math.ceil(d.getDate() / 7) === nth;
        } else if (t === 'monthlyLast') {
          const months = (d.getFullYear() - start.getFullYear()) * 12 + (d.getMonth() - start.getMonth());
          const last = new Date(d.getFullYear(), d.getMonth() + 1, 0);
          const lastWd = last.getDate() - ((last.getDay() - wd + 7) % 7);
          hit = months % step === 0 && d.getDate() === lastWd;
        } else if (t === 'yearly' || (t === 'custom' && custom === 'YEARLY')) {
          hit = (d.getFullYear() - start.getFullYear()) % step === 0
            && d.getMonth() === start.getMonth() && d.getDate() === start.getDate();
        }
        if (hit) out.push(d);
      }
      return out;
    }
    function describeRule() {
      const d = state.startDate || '';
      const t = state.freq;
      if (t === 'none') return T.neverRepeat || '不重複';
      const step = Math.max(1, Number(repNum.value) || 1);
      const custom = state.customFreq || UNIT_TO_FREQ[repUnit.value] || 'WEEKLY';
      const longLabels = repLongLabels();
      const byDay = state.byDay.length ? state.byDay.slice() : [REP_KEYS[new Date(`${d}T00:00:00`).getDay()]];
      const dayNames = byDay.map((k) => longLabels[REP_KEYS.indexOf(k)]).join(T.listSeparator || '、');
      const nth = Math.max(1, Math.min(5, Number(state.nth) || 1));
      const weekday = longLabels[REP_KEYS.indexOf(state.weekday)] || '';
      const every = (unit) => (T.repeatEveryN ? T.repeatEveryN(step, unit) : `每 ${step} ${unit}`);
      let head = '';
      if (t === 'daily') head = step > 1 ? every(T.unitDay || '天') : (T.repeatDaily || '每天');
      else if (t === 'weekly') head = `${step > 1 ? every(T.unitWeek || '週') : (T.repeatWeekly || '每週')} · ${dayNames}`;
      else if (t === 'weekdays') head = step > 1 ? `${every(T.unitWeek || '週')} · ${T.repeatWeekdays || '週一至週五'}` : (T.repeatWeekdays || '週一至週五');
      else if (t === 'monthly') head = `${step > 1 ? every(T.unitMonth || '個月') : (T.repeatMonthly || '每月')} · ${Number(d.slice(8, 10))} ${T.unitDay || '天'}`;
      else if (t === 'monthlyNth') head = `${step > 1 ? every(T.unitMonth || '個月') : (T.repeatMonthly || '每月')} · ${T.nthOne ? T.nthOne(nth) : `第 ${nth} 個`} ${weekday}`;
      else if (t === 'monthlyLast') head = `${step > 1 ? every(T.unitMonth || '個月') : (T.repeatMonthly || '每月')} · ${T.nthLast || '最後一個'} ${weekday}`;
      else if (t === 'yearly') head = `${step > 1 ? every(T.unitYear || '年') : (T.repeatYearly || '每年')} · ${Number(d.slice(5, 7))}/${Number(d.slice(8, 10))}`;
      else if (t === 'custom') head = every(repUnit.value);
      if (state.endType === 'count' && Number(state.count) > 0) {
        const n = Math.max(1, Number(state.count) || 1);
        head += `${T.listSeparator || '、'}${T.repeatCountOnly ? T.repeatCountOnly(n) : `共 ${n} 次`}`;
      } else if (state.endType === 'until' && state.until) {
        head += `${T.listSeparator || '、'}${T.until || '至'} ${state.until}`;
      }
      if (repNone.checked) head += ` ${T.repeatNotEnabled || '(not enabled)'}`;
      return head;
    }
    function syncCycleFromStart() {
      if (!state.startDate) return;
      const dt = new Date(`${state.startDate}T00:00:00`);
      if (Number.isNaN(dt.getTime())) return;
      state.byMonth = dt.getMonth() + 1;
      state.byMonthDay = dt.getDate();
      const t = repType.value;
      if (!byDayTouched && t === 'weekly') {
        state.byDay = [REP_KEYS[dt.getDay()]];
        Array.from(repChips.children).forEach((b, i) => b.classList.toggle('on', i === dt.getDay()));
      } else if (t === 'custom' && !state.byDay.length) {
        state.byDay = [REP_KEYS[dt.getDay()]];
        Array.from(repChips.children).forEach((b, i) => b.classList.toggle('on', i === dt.getDay()));
      }
      if (!nthTouched && t === 'monthlyNth') {
        state.weekday = REP_KEYS[dt.getDay()];
        state.nth = Math.min(5, Math.ceil(dt.getDate() / 7));
        repWd.value = state.weekday;
        repNth.value = String(state.nth);
      }
      if (!nthTouched && t === 'monthlyLast') {
        state.weekday = REP_KEYS[dt.getDay()];
        repWd.value = state.weekday;
      }
    }
    function lockRepeatForInstance() {
      [repType, repNum, repUnit, repNever, repUntil, repCount, repNth, repWd]
        .forEach((el) => { el.disabled = true; });
      Array.from(repChips.children).forEach((b) => { b.disabled = true; });
      repWrap.classList.add('is-instance-locked');
    }
    function syncRep() {
      const t = repType.value || lastRepeatFreq;
      const off = repNone.checked;
      state.freq = off ? 'none' : t;
      repNone.checked = off;
      repType.disabled = off;
      repNum.disabled = off;
      repUnit.disabled = off || t !== 'custom';

      /* 頻率互斥：週→星期 chips；月第 N 個→nth+weekday；月最後一個→weekday；
         自訂→間隔與結束方式，並依自訂單位決定 chips / nth 是否可用。
         其餘（每天 / 每月同一天 / 每年）一律反灰，並清掉殘留高亮。 */
      const customLike = !off && t === 'custom';
      const customFreq = customLike ? unitCodeOf(repUnit.value) : '';
      const weeklyLike = !off && (t === 'weekly' || (customLike && customFreq === 'WEEKLY'));
      const nthLike = !off && (t === 'monthlyNth' || (customLike && customFreq === 'MONTHLY'));
      const lastLike = !off && t === 'monthlyLast';
      Array.from(repChips.children).forEach((b, i) => {
        b.disabled = !weeklyLike;
        b.classList.toggle('on', weeklyLike && state.byDay.includes(REP_KEYS[i]));
      });
      repNum.disabled = !customLike;
      repUnit.disabled = !customLike;
      repNth.disabled = !nthLike;
      repWd.disabled = !(nthLike || lastLike);
      const type = state.endType || 'never';
      const endEditable = !off && t !== 'none';
      repCustomBlock.classList.toggle('is-off', !customLike);
      repEndBlock.classList.toggle('is-off', !endEditable);
      repNth.classList.toggle('is-off', !nthLike);
      repWd.classList.toggle('is-off', !(nthLike || lastLike));
      if (!off) state.customFreq = unitCodeOf(repUnit.value);
      repNever.disabled = !endEditable;
      repNever.checked = type === 'never';
      repUntil.disabled = !endEditable;
      repCount.disabled = !endEditable;
      repUntil.classList.toggle('is-off', !endEditable || type !== 'until');
      repCount.classList.toggle('is-off', !endEditable || type !== 'count');
      repCount.readOnly = !endEditable || type !== 'count';
      repUntilVal.textContent = type === 'until' && state.until ? state.until : (T.chooseDate || '選擇日期');
      if (state.until && state.startDate && state.until < state.startDate) {
        state.until = state.startDate;
        repUntilVal.textContent = state.startDate;
      }
      /* 本地重複行程允許改規則，儲存時再詢問套用範圍；
         Google 單次例外無法改整串規則，維持鎖定。 */
      if (isInstance && ev && ev.sourceType !== 'local') lockRepeatForInstance();
    }

    repType.addEventListener('change', () => {
      touchRecurrence();
      const t = repType.value;
      const prev = lastRepeatFreq;
      lastRepeatFreq = t;
      repNone.checked = false;
      if (prev === 'custom' && t !== 'custom') {
        customDraft = {
          interval: Math.max(1, Math.min(99, Number(repNum.value) || 1)),
          unit: repUnit.value,
          byDay: state.byDay.slice(),
          byDayNth: state.byDayNth
        };
      }
      if (t === 'custom') {
        /* 沒有草稿時（例如從「每週」切到「自訂」）沿用目前間隔與已選星期，
           不要用開始日期重置，否則會殘留單一「二」。 */
        const draft = customDraft;
        repNum.value = draft ? String(draft.interval) : String(Math.max(1, Number(state.interval) || 1));
        repUnit.value = draft ? draft.unit : (repUnit.value || UNIT_OF_FREQ[prev] || T.unitWeek || '週');
        state.byDay = (draft ? draft.byDay : state.byDay).slice();
        state.byDayNth = draft ? Boolean(draft.byDayNth) : state.byDayNth;
        state.customFreq = unitCodeOf(repUnit.value);
        Array.from(repChips.children).forEach((b, i) => b.classList.toggle('on', state.byDay.includes(REP_KEYS[i])));
      } else if (UNIT_OF_FREQ[t]) {
        repUnit.value = UNIT_OF_FREQ[t];
        repNum.value = '1';
        state.interval = 1;
        state.customFreq = unitCodeOf(UNIT_OF_FREQ[t]);
      }
      syncCycleFromStart();
      markDirty();
      syncRep();
      refreshStatus();
    });

    repNum.addEventListener('input', () => {
      touchRecurrence();
      state.interval = Math.max(1, Math.min(99, Number(repNum.value) || 1));
      if (customDraft) customDraft.interval = state.interval;
      statusErr = '';
      markDirty();
      refreshStatus();
    });
    repUnit.addEventListener('change', () => {
      touchRecurrence();
      state.customFreq = unitCodeOf(repUnit.value);
      /* 自訂週期切到「週」且尚未選星期時，預設選開始日的星期，避免 chips 全暗。 */
      if (state.customFreq === 'WEEKLY' && !state.byDay.length && state.startDate) {
        const startDay = new Date(`${state.startDate}T00:00:00`);
        if (!Number.isNaN(startDay.getTime())) state.byDay = [REP_KEYS[startDay.getDay()]];
      }
      if (customDraft) customDraft.unit = repUnit.value;
      statusErr = '';
      markDirty();
      syncRep();
      refreshStatus();
    });
    repNone.addEventListener('change', () => {
      touchRecurrence();
      state.repeatRemoved = Boolean(repNone.checked);
      if (repNone.checked) {
        state.freq = 'none';
      } else {
        repType.value = lastRepeatFreq;
        if (lastRepeatFreq === 'custom') {
          repNum.value = String(Math.max(1, Number(state.interval) || 1));
          repUnit.value = UNIT_BY_CODE[state.customFreq] || UNIT_OF_FREQ.weekly;
        } else {
          repUnit.value = UNIT_OF_FREQ[lastRepeatFreq] || T.unitDay || '天';
        }
        state.freq = repType.value;
      }
      markDirty();
      syncRep();
      refreshStatus();
    });

    const repCustomBlock = h('div', { class: 'rep-custom-block' },
      h('div', { class: 'rep-line rep-line-interval' }, h('span', { class: 'rep-lbl', text: T.interval || '間隔' }), repNum, repUnit, repNoneLab),
      h('div', { class: 'rep-line rep-line-days' }, h('span', { class: 'rep-lbl', text: '' }), repChips));
    const repEndBlock = h('div', { class: 'rep-end-block' },
      h('div', { class: 'rep-line rep-line-end' },
        h('span', { class: 'rep-lbl', text: T.ends }),
        repUntil,
        h('div', { class: 'rep-end-extra' },
          repCount,
          h('span', { class: 'rep-txt', text: T.times }),
          repNeverLab)));
    repWrap.append(
      h('div', { class: 'rep-line' }, h('span', { class: 'rep-lbl', text: T.repeat || '重複' }), repType),
      repCustomBlock,
      h('div', { class: 'rep-line' }, h('span', { class: 'rep-lbl', text: '' }), repNthRow),
      repEndBlock);
    syncRep();

    /* 提醒：支援多筆新增與逐筆刪除（對齊 Google 日曆） */
    let dirty = false;
    const markDirty = () => { dirty = true; };

    /* Alert：每列固定為 count + 單位 + before + time + [+]，按 [+] 由目前列向上新增 */
    const REMIND_LIMIT = 4;
    const alertUnitOptions = () => [
      ['day', T.unitDay || '天'],
      ['week', T.unitWeek || '週']
    ];
    const alertTimeOptions = () => {
      const out = [];
      for (let mins = 0; mins < 1440; mins += 30) out.push(alertTimeText(mins));
      return out;
    };

    const remindBox = h('div', { class: 'ed-reminders' });

    const makeAlertRow = (alert, idx) => {
      const row = h('div', { class: 'remind-row' + (alert.draft ? ' is-draft' : '') });

      const count = document.createElement('input');
      count.type = 'number';
      count.min = '0';
      count.max = '99';
      count.className = 'remind-count';
      count.value = String(alert.count ?? 1);
      count.disabled = Boolean(alert.draft);
      count.addEventListener('input', () => {
        alert.count = Math.max(0, Math.min(99, Number(count.value) || 0));
        count.value = String(alert.count);
        state.remindersTouched = true;
        markDirty();
        refreshStatus();
      });

      const unit = document.createElement('select');
      unit.className = 'remind-unit';
      alertUnitOptions().forEach(([value, label]) => {
        const opt = document.createElement('option');
        opt.value = value;
        opt.textContent = label;
        unit.appendChild(opt);
      });
      unit.value = alert.unit === 'week' ? 'week' : 'day';
      unit.disabled = Boolean(alert.draft);
      unit.addEventListener('change', () => {
        alert.unit = unit.value === 'week' ? 'week' : 'day';
        state.remindersTouched = true;
        markDirty();
        refreshStatus();
      });

      const before = h('span', { class: 'remind-before', text: T.alertBefore || '前' });

      const time = document.createElement('select');
      time.className = 'remind-time';
      alertTimeOptions().forEach((value) => {
        const opt = document.createElement('option');
        opt.value = value;
        opt.textContent = value;
        time.appendChild(opt);
      });
      time.value = alert.time || '09:00';
      time.disabled = Boolean(alert.draft);
      time.addEventListener('change', () => {
        alert.time = time.value;
        state.remindersTouched = true;
        markDirty();
        refreshStatus();
      });

      const add = h('button', {
        class: 'icon-inline remind-icon remind-add',
        type: 'button',
        text: '+',
        title: T.addReminder || '+ 新增提醒'
      });
      add.disabled = state.reminders.length >= REMIND_LIMIT;
      add.addEventListener('click', () => {
        if (state.reminders.length >= REMIND_LIMIT) return;
        state.reminders[idx] = { ...alert, draft: false };
        state.reminders.splice(idx, 0, blankAlert());
        state.remindersTouched = true;
        markDirty();
        renderReminders();
        refreshStatus();
      });

      const del = h('button', {
        class: 'icon-inline remind-icon remind-del',
        type: 'button',
        text: '\u00d7',
        title: T.delete || '刪除'
      });
      del.disabled = Boolean(alert.draft);
      del.addEventListener('click', () => {
        state.reminders.splice(idx, 1);
        if (!state.reminders.length) state.reminders.push(defaultAlert());
        state.remindersTouched = true;
        markDirty();
        renderReminders();
        refreshStatus();
      });

      row.append(count, unit, before, time, add, del);
      return row;
    };

    const syncAlertDisabled = () => {
      const atLimit = state.reminders.length >= REMIND_LIMIT;
      remindBox.querySelectorAll('.remind-row').forEach((row) => {
        const isDraft = row.classList.contains('is-draft');
        row.querySelectorAll('input, select, button').forEach((el) => {
          el.disabled = el.classList.contains('remind-add') ? atLimit : isDraft;
        });
      });
    };
    const renderReminders = () => {
      if (!state.reminders.length) state.reminders.push(defaultAlert());
      remindBox.innerHTML = '';
      state.reminders.forEach((alert, idx) => remindBox.appendChild(makeAlertRow(alert, idx)));
      syncAlertDisabled();
    };
    renderReminders();

    /* 開啟時的內容快照：用來判斷使用者是否真的改過，避免只是開著就彈「放棄變更」 */
    const initialSnap = JSON.stringify({
      title: String(state.title || '').trim(),
      allDay: Boolean(state.allDay),
      startDate: state.startDate,
      startTime: state.startTime,
      endDate: state.endDate,
      endTime: state.endTime,
      location: String(state.location || '').trim(),
      description: String(state.description || '').trim(),
      reminders: state.reminders.map((a) => ({ count: a.count, unit: a.unit, time: a.time }))
    });
    const hasChanges = () => JSON.stringify({
      title: titleInput.value.trim(),
      allDay: Boolean(allDayBox.checked),
      startDate: state.startDate,
      startTime: state.startTime,
      endDate: state.endDate,
      endTime: state.endTime,
      location: locInput.value.trim(),
      description: noteInput.value.trim(),
      reminders: state.reminders.map((a) => ({ count: a.count, unit: a.unit, time: a.time }))
    }) !== initialSnap;

    const statusEl = h('div', { class: 'ed-status' });
    let statusTimer = null;
    function setStatus(msg, isError, isStrong) {
      statusEl.textContent = msg || '';
      statusEl.classList.toggle('is-error', Boolean(isError));
      statusEl.classList.toggle('is-strong', Boolean(isStrong));
    }
    function flashStatus(msg) {
      setStatus(msg, false);
      clearTimeout(statusTimer);
      statusTimer = setTimeout(refreshStatus, 2500);
    }
    function readOnlyReason() {
      if (forcedReadOnly) return T.icsReadOnlyHint || '訂閱 ICS 為唯讀，如需修改請至 Google Calendar 網頁版操作。';
      const cal = calendars.find((c) => (c.key || c.id) === state.calendarId);
      if (cal && cal.writable === false) {
        return T.readOnlyCalendarHint ? T.readOnlyCalendarHint(cal.name) : '此行事曆為唯讀，請改選可寫入的行事曆。';
      }
      if (mode === 'create' && !writableCals.length) return T.noWritableCalendar || '目前沒有可寫入的行事曆，請先連接帳號或切換來源';
      return '';
    }

    function refreshStatus() {
      if (readOnly) { setStatus(readOnlyReason(), false, true); return; }
      if (statusErr) { setStatus(statusErr, true, false); return; }
      if (statusNotice) { setStatus(statusNotice, false, true); return; }
      setStatus(`${T.repeatSummaryPrefix || 'Repeat: '}${describeRule()}`, false, true);
    }

    const pasteNoteBtn = h('button', {
      class: 'btn ghost sm', type: 'button',
      text: T.pasteFromClipboard || '從剪貼簿貼上'
    });
    /* 新增與編輯都可讀取剪貼簿；按鈕永遠保持可用 */
    pasteNoteBtn.title = T.pasteNoteHint || '讀取剪貼簿文字或圖片，並帶入行程欄位';
    pasteNoteBtn.addEventListener('click', async () => {
      pasteNoteBtn.textContent = T.bubbleLoading || '讀取中…';
      flashStatus(T.readingClipboard || '讀取剪貼簿…');
      try {
        const data = await window.api.clipboard.read();
        let text = (data.text || '').trim();
        let ocrFailure = '';
        if (!text && data.hasImage) {
          flashStatus(T.recognizingImage || '辨識圖片文字…');
          const ocr = await window.api.clipboard.ocr(data.imageDataUrl);
          if (ocr && ocr.ok && String(ocr.text || '').trim()) {
            text = String(ocr.text).trim();
          } else {
            const rawReason = (ocr && (ocr.reason || ocr.error)) || 'OCR_EMPTY';
            const codeMatch = String(rawReason).match(/^[A-Z][A-Z0-9_]*/);
            ocrFailure = codeMatch ? codeMatch[0] : 'OCR_FAILED';
            console.error('[clipboard] OCR failed', ocr);
          }
        }
        if (!text) {
          pasteNoteBtn.textContent = T.pasteFromClipboard || '從剪貼簿貼上';
          flashStatus(data.hasImage
            ? (T.importOcrFail || '圖片辨識失敗，請直接貼上文字。') + '（' + (ocrFailure || 'NO_TEXT') + '）'
            : (T.clipboardEmpty || '剪貼簿沒有可用文字'));
          return;
        }
        const r = P.parse(text);
        const filled = [];
        if (r.title && !titleInput.value.trim()) { titleInput.value = r.title; filled.push(T.title || '標題'); }
        if (r.dateMatched && r.date) {
          state.startDate = r.date;
          if (state.endDate < r.date) state.endDate = r.date;
          const sd = startDateBtn.querySelector('.val'); if (sd) sd.textContent = state.startDate;
          const edt = endDateBtn.querySelector('.val'); if (edt) edt.textContent = state.endDate;
          filled.push(T.date || '日期');
        }
        if (r.startTimeMatched && r.startTime) { state.startTime = r.startTime; startTimeField.value = r.startTime; filled.push(T.startTime || '開始時間'); }
        if (r.endTimeMatched && r.endTime) { state.endTime = r.endTime; endTimeField.value = r.endTime; filled.push(T.endTime || '結束時間'); }
        if (r.location && !locInput.value.trim()) { locInput.value = r.location; filled.push(T.location || '地點'); }
        noteInput.value = (noteInput.value.trim() ? noteInput.value.trimEnd() + '\n' : '') + text;
        markDirty();
        flashStatus(filled.length
          ? (T.filledFields ? T.filledFields(filled.join(T.listSeparator || '、')) : '已帶入：' + filled.join('、') + '（原文已放入備註）')
          : T.noFieldsRecognized || '未辨識到行程欄位，原文已放入備註');
      } catch (err) {
        console.error('[clipboard] read failed', err);
        flashStatus((T.loadFailedPrefix || '讀取失敗：') + 'CLIPBOARD_READ_FAILED');
      } finally {
        pasteNoteBtn.textContent = T.pasteFromClipboard || '從剪貼簿貼上';
      }
    });

    const leftCol = h('div', { class: 'ed-col ed-left ed-form' },
      h('div', { class: 'ed-head-row' },
        titleInput,
        calSlot),
      h('div', { class: 'field field-inline' },
        h('label', { text: T.start || '開始' }),
        h('div', { class: 'ed-pair' }, startDateBtn, startTimeField.el)),
      h('div', { class: 'field field-inline' },
        h('label', { text: T.end || '結束' }),
        h('div', { class: 'ed-pair' }, endDateBtn, endTimeField.el)),
      h('div', { class: 'field field-inline field-allday' },
        h('label', { text: T.allDay || '全天' }),
        h('label', { class: 'check-line' }, allDayBox)),
      h('div', { class: 'field field-inline' },
        h('label', { text: T.location || '地點' }),
        h('div', { class: 'loc-row' }, locInput, mapBtn)),
      h('div', { class: 'field ed-repeat-field' }, repWrap)
    );

    /* 備註：固定高度不讓使用者拖拽縮放，內容溢出時用右側滾動條＋上/下頁與頂/底端按鈕 */
    /* 顯示態把網址渲染成可點連結；點擊文字區才切回純文字編輯 */
    const noteView = h('div', { class: 'ed-note-view' });
    const NOTE_URL_RE = /https?:\/\/[^\s<>"'）)】\]]+/g;
    const renderNoteView = () => {
      noteView.innerHTML = '';
      const text = String(noteInput.value || '');
      if (!text.trim()) return;
      NOTE_URL_RE.lastIndex = 0;
      let last = 0;
      let m;
      while ((m = NOTE_URL_RE.exec(text)) !== null) {
        if (m.index > last) noteView.appendChild(document.createTextNode(text.slice(last, m.index)));
        const url = m[0];
        const a = h('button', { class: 'ed-note-link', type: 'button', text: url, title: url });
        a.addEventListener('click', (ev2) => { ev2.stopPropagation(); window.api.openExternal(url); });
        noteView.appendChild(a);
        last = m.index + url.length;
      }
      if (last < text.length) noteView.appendChild(document.createTextNode(text.slice(last)));
    };
    const syncNoteMode = () => {
      const hasText = String(noteInput.value || '').trim().length > 0;
      if (hasText) renderNoteView();
      noteView.hidden = !hasText;
      noteInput.hidden = hasText;
    };
    noteInput.addEventListener('focus', () => {
      noteInput.hidden = false;
      noteView.hidden = true;
    });
    noteInput.addEventListener('blur', syncNoteMode);
    noteView.addEventListener('click', () => {
      noteInput.hidden = false;
      noteView.hidden = true;
      noteInput.focus();
    });
    syncNoteMode();

    const noteScroller = h('div', { class: 'ed-note-scroll' }, noteInput, noteView);
    /* 備註中的網址自動辨識成可點擊的連結 */
    const noteLinks = h('div', { class: 'note-links' });
    const URL_RE = /https?:\/\/[^\s<>"'）)】\]]+/g;
    /* 備註常有多條網址：預設只列前 3 條，其餘收進「還有 N 個連結」，可展開 */
    const LINK_LIMIT = 3;
    let linksExpanded = false;
    const renderNoteLinks = () => {
      noteLinks.innerHTML = '';
      const found = String(noteInput.value || '').match(URL_RE) || [];
      const uniq = Array.from(new Set(found));
      if (!uniq.length) { noteLinks.hidden = true; return; }
      noteLinks.hidden = false;

      const shown = linksExpanded ? uniq : uniq.slice(0, LINK_LIMIT);
      shown.forEach((u) => {
        const a = h('button', { class: 'note-link', type: 'button', text: u.replace(/^https?:\/\//, ''), title: u });
        a.addEventListener('click', () => window.api.openExternal(u));
        noteLinks.appendChild(a);
      });

      if (uniq.length > LINK_LIMIT) {
        const rest = uniq.length - LINK_LIMIT;
        const more = h('button', {
          class: 'note-link more',
          type: 'button',
          text: linksExpanded ? (T.collapse || '收起') : (T.moreLinks ? T.moreLinks(rest) : '還有 ' + rest + ' 個連結')
        });
        more.addEventListener('click', () => {
          linksExpanded = !linksExpanded;
          renderNoteLinks();
        });
        noteLinks.appendChild(more);
      }
    };
    noteInput.addEventListener('input', renderNoteLinks);
    renderNoteLinks();
    const mkScrollBtn = (text, tip, fn) => {
      const b = h('button', { class: 'note-nav-btn', type: 'button', text, title: tip });
      b.addEventListener('click', fn);
      return b;
    };
    const pageStep = () => Math.max(40, noteInput.clientHeight - 40);
    const noteTools = h('div', { class: 'note-tools' },
      mkScrollBtn('⤒', T.scrollTop || '跳到最頂端', () => { noteInput.scrollTop = 0; }),
      mkScrollBtn('▲', T.prevPage || '上一頁', () => { noteInput.scrollTop -= pageStep(); }),
      mkScrollBtn('▼', T.nextPage || '下一頁', () => { noteInput.scrollTop += pageStep(); }),
      mkScrollBtn('⤓', T.scrollBottom || '跳到最底端', () => { noteInput.scrollTop = noteInput.scrollHeight; })
    );

    /* 行事曆不另加標籤：選單本身已顯示目前日曆名稱，省下標題高度留給備註 */
    const rightCol = h('div', { class: 'ed-col ed-right' },
      h('div', { class: 'field field-note' },
        h('div', { class: 'field-head' },
          h('label', { text: T.fieldNote || T.note || '備註' })),
        noteScroller),
      h('div', { class: 'field field-inline field-remind' },
        h('label', { text: T.reminder || '提醒' }),
        remindBox),
      isInstance ? h('div', {
        class: 'warn',
        text: ev.sourceType === 'local'
          ? (T.localRecurringHint || '這是本地日曆的重複行程，儲存會修改整串重複規則。')
          : (T.recurringInstanceHint || '這是重複行程中的一次，儲存只修改這一次。')
      }) : null
    );

    const body = h('div', { class: 'ed-body ed-grid' }, leftCol, rightCol);

    /* 備註與 Alert 同欄：Alert 向上擴充時，備註以 flex 讓出高度，不產生全域捲軸 */
    modalCleanup = () => {};

    [titleInput, locInput, noteInput].forEach((el) => el.addEventListener('input', () => {
      statusErr = '';
      markDirty();
      refreshStatus();
    }));

    /* 不再提供「取消」：標題列已有關閉 [x]，避免重複出口 */

    const btnCopy = h('button', { class: 'btn ghost', type: 'button', text: T.copyEvent || '複製行程' });
    btnCopy.addEventListener('click', () => {
      if (!ev) return;
      const today = DU.ymd(new Date());
      const startTime = ev.allDay ? '' : DU.hm(new Date(ev.start));
      const endTime = ev.allDay ? '' : DU.hm(new Date(ev.end));
      const copy = JSON.parse(JSON.stringify(ev));
      delete copy.id;
      delete copy.recurringEventId;
      delete copy.recurrence;
      delete copy.etag;
      delete copy.updated;
      delete copy.created;
      delete copy.sequence;
      delete copy.iCalUID;
      delete copy.originalStartTime;
      delete copy.htmlLink;
      copy.start = ev.allDay ? today : `${today}T${startTime}:00`;
      copy.end = ev.allDay ? DU.ymd(DU.addDays(DU.parseYmd(today), 1)) : `${today}T${endTime}:00`;
      copy.reminders = ev.reminders ? JSON.parse(JSON.stringify(ev.reminders)) : { useDefault: false, overrides: [] };
      closeModal();
      openEvent({ mode: 'create', calendars, event: copy, copyMode: true, onDone: opts.onDone });
    });

    const btnDelete = h('button', { class: 'btn danger', type: 'button', text: T.delete || '刪除' });
    btnDelete.addEventListener('click', async () => {
      if (ev && ev.recurringEventId && ev.sourceType === 'local') {
        const scope = await dialog.choose(T.chooseDeleteScope || '要刪除哪個範圍？', {
          options: [
            { value: 'instance', label: T.deleteInstanceOnly || '僅刪此筆', primary: true },
            { value: 'future', label: T.scopeFuture || '此及後續' },
            { value: 'series', label: T.deleteSeries || '刪除整串' }
          ]
        });
        if (!scope) return;
        closeModal();
        opts.onDone && opts.onDone({ action: 'delete', event: ev, deleteScope: scope });
        return;
      }
      const msg = ev && ev.recurringEventId
        ? T.confirmDeleteInstance
        : T.confirmDeleteEvent(ev ? ev.title : '');
      const ok = await askConfirm(msg, T.delete);
      if (!ok) return;
      closeModal();
      opts.onDone && opts.onDone({ action: 'delete', event: ev });
    });

    const btnSave = h('button', {
      class: 'btn primary', type: 'button',
      text: mode === 'create' ? (T.create || '建立') : (T.save || '儲存')
    });
    btnSave.addEventListener('click', async () => {
      state.title = titleInput.value.trim();
      state.location = locInput.value.trim();
      state.description = noteInput.value.trim();

      if (!state.title) { statusErr = T.noTitle || '請填寫標題'; refreshStatus(); return; }
      const calHit = calendars.find((c) => (c.key || c.id) === state.calendarId);
      if (!calHit || calHit.writable === false) {
        statusErr = calHit
          ? (T.readOnlyCalendarHint ? T.readOnlyCalendarHint(calHit.name) : '「' + calHit.name + '」是唯讀行事曆，請改選可寫入的行事曆')
          : (T.selectWritableCalendar || '請先選擇可寫入的行事曆');
        refreshStatus();
        return;
      }
      if (!state.allDay) {
        const s = new Date(`${state.startDate}T${state.startTime}:00`);
        const e = new Date(`${state.endDate}T${state.endTime}:00`);
        if (e <= s) { statusErr = T.badTime || '結束時間需要晚於開始時間'; refreshStatus(); return; }
      }

      /* 儲存前以 UI 目前值回寫重複規則，避免只改下拉卻沿用舊 state 造成回退。 */
      state.freq = repNone.checked ? 'none' : repType.value;
      state.interval = state.freq === 'custom'
        ? Math.max(1, Math.min(99, Number(repNum.value) || 1))
        : 1;
      state.customFreq = state.freq === 'custom' ? unitCodeOf(repUnit.value) : 'WEEKLY';

      let saveScope = 'all';
      if (ev && ev.recurringEventId && ev.sourceType === 'local') {
        saveScope = await dialog.choose(T.chooseSaveScope || '這是重複行程的一次，要套用到哪裡？', {
          options: [
            { value: 'instance', label: T.scopeInstance || '僅此行程', primary: true },
            { value: 'future', label: T.scopeFuture || '此及後續' },
            { value: 'all', label: T.scopeAll || '全部行程' }
          ]
        });
        if (!saveScope) return;
      }
      closeModal();
      opts.onDone && opts.onDone({
        action: 'save',
        mode,
        event: ev,
        values: state,
        body: toBody(state, { includeRecurrence: saveScope !== 'instance' }),
        saveScope,
        recurrenceTouched: Boolean(state.recurrenceTouched),
        fromCopy: Boolean(opts.copyMode)
      });
    });

    /* 底部左側按模式二選一：編輯既有行程顯示「刪除」，新增行程顯示「從剪貼簿貼上」 */
    /* 「取消」與 Esc 走同一出口：先確認未儲存變更，再關閉 */
    const btnCancel = h('button', { class: 'btn', type: 'button', text: T.cancel || '取消' });
    btnCancel.addEventListener('click', async () => {
      if (hasChanges()) {
        const ok = await askConfirm(T.confirmDiscard || '放棄尚未儲存的變更？', T.discardChanges || '放棄變更');
        if (!ok) return;
      }
      closeModal();
      opts.onDone && opts.onDone(null);
    });

    const copyHint = opts.copyMode
      ? h('span', { class: 'hint', text: T.copyEventHint || '請選擇要將此行程複製到的日期與時間' })
      : null;

    const actions = h('div', { class: 'ed-foot' },
      h('div', { class: 'ed-foot-left' },
        statusEl,
        copyHint || (mode === 'edit' && !readOnly ? btnCopy : null)
      ),
      h('div', { class: 'ed-foot-right' },
        mode === 'edit' ? btnDelete : pasteNoteBtn,
        btnCancel,
        btnSave
      )
    );

    const { modal } = openModal(null, body, actions, {
      beforeClose: () => {
        if (readOnly || !hasChanges()) return true;
        askConfirm(T.confirmDiscard || '放棄尚未儲存的變更？', T.discardChanges || '放棄變更').then((ok) => {
          if (!ok) return;
          closeModal();
          opts.onDone && opts.onDone(null);
        });
        return false;
      },
      onClosed: () => { opts.onDone && opts.onDone(null); }
    });
    const readOnlyHintEl = h('div', { class: 'hint set-bad', style: 'margin:0 0 8px' });
    body.insertBefore(readOnlyHintEl, body.firstChild);
    function syncReadOnly() {
      const cal = calendars.find((c) => (c.key || c.id) === state.calendarId);
      readOnly = forcedReadOnly || Boolean(cal && cal.writable === false) || (mode === 'create' && !writableCals.length);
      body.classList.toggle('ed-readonly', readOnly);
      modal.querySelectorAll('input, textarea, select, button').forEach((el) => {
        if (el.classList.contains('modal-close') || el === btnCopy || el === btnCancel || el === calBtn) return;
        if (readOnly) {
          el.disabled = true;
          el.tabIndex = -1;
        } else {
          el.removeAttribute('tabindex');
        }
      });
      if (!readOnly) {
        syncAllDay();
        syncRep();
        syncAlertDisabled();
      }
      if (btnSave) btnSave.style.display = readOnly ? 'none' : '';
      if (btnDelete) btnDelete.style.display = readOnly ? 'none' : '';
      readOnlyHintEl.hidden = !readOnly;
      if (readOnly) readOnlyHintEl.textContent = readOnlyReason();
      refreshStatus();
    }
    syncReadOnly();
    if (!readOnly) setTimeout(() => titleInput.focus(), 30);
    } catch (err) {
      console.error('[openEvent]', err);
      try {
        const root = document.getElementById('modal-root');
        if (root) {
          const mask = document.createElement('div');
          mask.className = 'modal-mask';
          mask.style.cssText = 'z-index:9999;display:flex;align-items:flex-end;justify-content:center;padding:16px;background:rgba(0,0,0,.35)';
          const box = document.createElement('div');
          box.className = 'modal';
          box.style.cssText = 'max-width:760px;width:100%;white-space:pre-wrap;word-break:break-all;font-size:12px;line-height:1.5';
          box.textContent = '[openEvent] ' + ((err && (err.stack || err.message)) || err);
          mask.appendChild(box);
          mask.addEventListener('mousedown', (e) => { if (e.target === mask) mask.remove(); });
          root.appendChild(mask);
        }
      } catch { /* ignore */ }
      return;
    }
  }

  function recurrenceExtras(input) {
    const source = Array.isArray(input) ? input : (input ? [input] : []);
    return source
      .map((line) => String(line || '').trim())
      .filter((line) => /^(EXDATE|RDATE|EXRULE)(?:;[^:]*)?:/i.test(line));
  }

  function toBody(v, opts = {}) {
    const body = {
      summary: v.title,
      location: v.location || '',
      description: v.description || ''
    };

    if (v.allDay) {
      /* PATCH 對 start/end 是合併語意，必須顯式清掉舊的 dateTime/timeZone，否則會同時存在 date 與 dateTime */
      body.start = { date: v.startDate, dateTime: null, timeZone: null };
      body.end = { date: DU.ymd(DU.addDays(DU.parseYmd(v.endDate), 1)), dateTime: null, timeZone: null };
    } else {
      const tz = DU.localTimeZone();
      /* 反向切回一般時段時，也要清掉全天事件殘留的 date */
      body.start = { dateTime: `${v.startDate}T${v.startTime}:00`, timeZone: tz, date: null };
      body.end = { dateTime: `${v.endDate}T${v.endTime}:00`, timeZone: tz, date: null };
    }

    const rule = P.buildRRule({
      freq: v.freq,
      interval: v.interval,
      byDay: v.byDay,
      nth: v.nth,
      byDayNth: v.byDayNth,
      weekday: v.weekday,
      byMonth: v.byMonth,
      byMonthDay: v.byMonthDay,
      endType: v.endType,
      count: v.count,
      until: v.until,
      customFreq: v.customFreq,
      allDay: v.allDay,
      floatingUntil: v.calendarId === 'local'
    });
    if (opts.includeRecurrence !== false) {
      const extras = recurrenceExtras(v.recurrence);
      if (rule) body.recurrence = [rule, ...extras];
      else if (Array.isArray(v.recurrence) && v.recurrence.length && !v.repeatRemoved) body.recurrence = v.recurrence.slice();
      else body.recurrence = [];
    }

    if (Array.isArray(v.reminders)) {
      const remindOverrides = v.reminders
        .filter((alert) => alert && !alert.draft)
        .map((alert) => ({ method: 'popup', minutes: alertToMinutes(alert, v) }))
        .filter((item) => Number.isFinite(item.minutes));
      /* 既有事件未動過預設提醒時維持 useDefault；其餘情況明確寫入 overrides */
      body.reminders = (!v.remindersTouched && remindOverrides.length === 0)
        ? { useDefault: true }
        : { useDefault: false, overrides: remindOverrides };
    } else {
      body.reminders = v.remindMinutes != null
        ? { useDefault: false, overrides: [{ method: 'popup', minutes: Number(v.remindMinutes) }] }
        : { useDefault: true };
    }

    return body;
  }

  /* ---------------- 剪貼簿匯入 ---------------- */
  function openImport(opts) {
    const calendars = (opts.calendars && opts.calendars.length
      ? opts.calendars
      : [{ id: 'primary', name: T.primaryCalendar || '主要行事曆', writable: true }]).slice();

    const ta = h('textarea', {
      id: 'import-text',
      placeholder: T.importPlaceholder,
      style: 'min-height:150px;height:150px;resize:vertical;'
    });
    const status = h('div', { class: 'hint', role: 'status', 'aria-live': 'polite' });
    const pv = h('div', { style: 'display:none' });

    const built = buildImportForm(calendars);
    pv.appendChild(h('div', { class: 'hint', style: 'margin-bottom:6px', text: T.importPreview }));
    pv.appendChild(built.body);

    const btnPaste = h('button', { class: 'btn primary', type: 'button', text: T.importPaste });
    const btnParse = h('button', { class: 'btn', type: 'button', text: T.importParse });
    const btnCancel = h('button', { class: 'btn', type: 'button', text: T.cancel || '取消' });
    const btnAdd = h('button', { class: 'btn', type: 'button', text: T.importConfirm });

    const setStep = (step) => {
      btnPaste.classList.toggle('primary', step === 'read');
      btnParse.classList.toggle('primary', step === 'parse');
      btnAdd.classList.toggle('primary', step === 'add');
      btnAdd.disabled = step !== 'add' || !built.hasWritable();
    };
    setStep('read');
    if (!built.hasWritable()) {
      status.textContent = T.noWritableCalendar || '目前沒有可寫入的行事曆，請先連接帳號或切換來源';
    }

    btnPaste.addEventListener('click', async () => {
      btnPaste.disabled = true;
      status.textContent = T.readingClipboard || '讀取剪貼簿…';
      try {
        const data = await window.api.clipboard.read();
        let text = String(data.text || '').trim();
        let ocrMessage = '';
        if (data.hasImage) {
          status.textContent = T.importOcrWorking;
          const ocr = await window.api.clipboard.ocr(data.imageDataUrl);
          if (ocr && ocr.ok && ocr.text) {
            text = (text ? text + '\n' : '') + String(ocr.text).trim();
            status.textContent = T.importOcrDone;
          } else {
            const rawReason = (ocr && (ocr.reason || ocr.error)) || 'OCR_EMPTY';
            const codeMatch = String(rawReason).match(/^[A-Z][A-Z0-9_]*/);
            const code = codeMatch ? codeMatch[0] : 'OCR_FAILED';
            console.error('[clipboard] OCR failed', ocr);
            ocrMessage = (code === 'NO_OCR' ? T.importOcrOff : T.importOcrFail) + '（' + code + '）';
            status.textContent = ocrMessage;
          }
        }
        if (text) {
          ta.value = text;
          setStep('parse');
          status.textContent = T.importReadDone || '已讀取剪貼簿，請按「辨識」。';
        } else if (ocrMessage) {
          setStep('read');
          status.textContent = ocrMessage;
        } else {
          setStep('read');
          status.textContent = T.importEmpty;
        }
      } catch (err) {
        console.error('[clipboard] read failed', err);
        setStep('read');
        status.textContent = (T.readFailedPrefix || '讀取失敗：') + 'CLIPBOARD_READ_FAILED';
      } finally {
        btnPaste.disabled = false;
      }
    });

    btnParse.addEventListener('click', () => {
      const text = (ta.value || '').trim();
      if (!text) {
        setStep('read');
        status.textContent = T.importEmpty;
        return;
      }
      try {
        const r = P.parse(text);
        built.fill(r);
        pv.style.display = '';
        setStep('add');
        status.textContent = r.warnings.length
          ? r.warnings.join('；')
          : (T.importParsed || '已辨識，請核對後加入行程。');
      } catch (err) {
        console.error('[import] parse failed', err);
        setStep('parse');
        status.textContent = (T.importFailed || '加入行程失敗：') + 'IMPORT_PARSE_FAILED';
      }
    });

    btnCancel.addEventListener('click', () => { closeModal(); opts.onDone && opts.onDone(null); });

    btnAdd.addEventListener('click', async () => {
      const res = built.collect();
      if (res.error) {
        status.textContent = res.error;
        setStep('add');
        return;
      }
      btnAdd.disabled = true;
      status.textContent = T.importSaving || '正在加入行程…';
      try {
        const out = opts.onDone
          ? await opts.onDone({ action: 'save', mode: 'create', values: res.value, body: toBody(res.value) })
          : { ok: true };
        if (out && out.ok === false) {
          status.textContent = out.error || (T.importFailed || '加入行程失敗：');
          setStep('add');
          return;
        }
        closeModal();
      } catch (err) {
        console.error('[import] save failed', err);
        status.textContent = (T.importFailed || '加入行程失敗：') + 'IMPORT_SAVE_FAILED';
        setStep('add');
      }
    });

    const body = h('div', {},
      field(T.importPastedLabel, ta),
      status,
      pv
    );

    openModal(T.importTitle, body, h('div', {
      class: 'modal-actions',
      style: 'display:flex;justify-content:flex-end;gap:8px;flex-wrap:nowrap'
    }, btnPaste, btnParse, btnCancel, btnAdd));
    setTimeout(() => ta.focus(), 30);
  }

  function buildImportForm(calendars) {
    const writableCals = calendars.filter((c) => c.writable !== false);
    const defaultCal = writableCals[0] || null;
    const f = {
      title: h('input', { type: 'text' }),
      date: fakeBtn(DU.ymd(new Date()), () => {}),
      endDate: fakeBtn(DU.ymd(new Date()), () => {}),
      startTime: fakeBtn('09:00', () => {}),
      endTime: fakeBtn('10:00', () => {}),
      location: h('input', { type: 'text' }),
      description: h('textarea', { rows: '2' })
    };
    let cur = {
      date: DU.ymd(new Date()), endDate: DU.ymd(new Date()),
      startTime: '09:00', endTime: '10:00', allDay: false,
      calendarId: defaultCal ? (defaultCal.key || defaultCal.id) : ''
    };

    const bind = (btn, key, isTime) => {
      btn.addEventListener('click', () => {
        const handler = (v) => {
          cur[key] = v;
          btn.querySelector('.val').textContent = v;
          if (key === 'date' && cur.endDate < v) {
            cur.endDate = v;
            f.endDate.querySelector('.val').textContent = v;
          }
          if (key === 'endDate' && v < cur.date) {
            cur.endDate = cur.date;
            f.endDate.querySelector('.val').textContent = cur.date;
          }
        };
        if (isTime) PK.timePicker(btn, cur[key], handler);
        else PK.datePicker(btn, cur[key], handler);
      });
    };
    bind(f.date, 'date', false);
    bind(f.endDate, 'endDate', false);
    bind(f.startTime, 'startTime', true);
    bind(f.endTime, 'endTime', true);

    const calLabel = (c) => {
      const email = String(c.accountEmail || '');
      const at = email.indexOf('@');
      const prefix = at > 0 ? email.slice(0, at) : '';
      return `${c.name || ''}${prefix ? ' - ' + prefix : ''}`;
    };
    const calBtn = fakeBtn(
      defaultCal ? calLabel(defaultCal) : (T.noWritableCalendar || '目前沒有可寫入的行事曆'),
      () => {
        if (!writableCals.length) return;
        PK.select(calBtn, writableCals.map((c) => ({
          value: c.key || c.id, label: calLabel(c)
        })), cur.calendarId, (v) => {
          cur.calendarId = v;
          const hit = writableCals.find((c) => (c.key || c.id) === v);
          calBtn.querySelector('.val').textContent = hit ? calLabel(hit) : v;
        }, { title: T.selectCalendar || '選擇行事曆' });
      }
    );

    const body = h('div', {},
      field(T.fieldTitle, f.title),
      h('div', { class: 'row' },
        field(T.fieldDate, f.date),
        field(T.fieldEndDate || '結束日期', f.endDate)
      ),
      h('div', { class: 'row' },
        field(T.fieldStart, f.startTime),
        field(T.fieldEnd, f.endTime)
      ),
      field(T.fieldLocation, f.location),
      field(T.fieldCalendar || '行事曆', calBtn),
      field(T.fieldNote, f.description)
    );

    return {
      body,
      hasWritable() { return writableCals.length > 0; },
      fill(r) {
        if (r.title) f.title.value = r.title;
        if (r.dateMatched && (r.startDate || r.date)) {
          cur.date = r.startDate || r.date;
          if (cur.endDate < cur.date) cur.endDate = cur.date;
          f.date.querySelector('.val').textContent = cur.date;
          f.endDate.querySelector('.val').textContent = cur.endDate;
        }
        if (r.startTimeMatched && r.startTime) {
          cur.startTime = r.startTime;
          f.startTime.querySelector('.val').textContent = cur.startTime;
        }
        if (r.endTimeMatched && r.endTime) {
          cur.endTime = r.endTime;
          f.endTime.querySelector('.val').textContent = cur.endTime;
        }
        if (r.dateMatched || r.startTimeMatched || r.endTimeMatched) cur.allDay = !!r.allDay;
        if (r.location) f.location.value = r.location;
        if (r.description) f.description.value = r.description;
      },
      collect() {
        const title = f.title.value.trim();
        if (!title) return { error: T.noTitle };
        const calHit = writableCals.find((c) => (c.key || c.id) === cur.calendarId);
        if (!calHit) return { error: T.selectWritableCalendar || '請先選擇可寫入的行事曆' };
        if (cur.endDate < cur.date) return { error: T.endBeforeStart || '結束日期不可早於日期' };
        return {
          value: {
            title,
            allDay: cur.allDay,
            startDate: cur.date,
            endDate: cur.endDate,
            startTime: cur.startTime,
            endTime: cur.endTime,
            location: f.location.value.trim(),
            description: f.description.value.trim(),
            calendarId: cur.calendarId,
            freq: 'none',
            interval: 1,
            byDay: [],
            endType: 'never',
            count: 10,
            until: '',
            remindMinutes: 30
          }
        };
      }
    };
  }

  return { openEvent, openImport, closeModal };
})();
