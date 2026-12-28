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

  /* Google 日曆官方 11 色：寫入只認 colorId，自訂色碼僅能近似對應 */
  const GOOGLE_EVENT_COLORS = [
    { id: '1', hex: '#7986cb' }, { id: '2', hex: '#33b679' }, { id: '3', hex: '#8e24aa' },
    { id: '4', hex: '#e67c73' }, { id: '5', hex: '#f6bf26' }, { id: '6', hex: '#f4511e' },
    { id: '7', hex: '#039be5' }, { id: '8', hex: '#616161' }, { id: '9', hex: '#3f51b5' },
    { id: '10', hex: '#0b8043' }, { id: '11', hex: '#d50000' }
  ];
  function googleColorIdOf(hex) {
    const m = /^#?([0-9a-f]{6})$/i.exec(String(hex || '').trim());
    if (!m) return '';
    const target = [0, 2, 4].map((i) => parseInt(m[1].slice(i, i + 2), 16));
    let best = '';
    let bestDist = Infinity;
    for (const item of GOOGLE_EVENT_COLORS) {
      const h = item.hex.replace('#', '');
      const rgb = [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16));
      const dist = rgb.reduce((sum, v, i) => sum + (v - target[i]) * (v - target[i]), 0);
      if (dist < bestDist) { bestDist = dist; best = item.id; }
    }
    return best;
  }
  function googleColorHexOf(colorId) {
    const hit = GOOGLE_EVENT_COLORS.find((item) => item.id === String(colorId || '').trim());
    return hit ? hit.hex.toUpperCase() : '';
  }

  const pad2 = (n) => String(n).padStart(2, '0');
  const alertTimeText = (mins) => `${pad2(Math.floor(mins / 60))}:${pad2(mins % 60)}`;
  function eventStartMoment(v) {
    const date = String((v && v.startDate) || '').slice(0, 10);
    const time = v && !v.allDay ? String(v.startTime || '09:00') : '00:00';
    const d = new Date(`${date}T${time}:00`);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  /* ---------------- 提醒：固定時刻 / 相對偏移 雙狀態 ----------------
     每筆提醒同時保留 fixedAllDay 與 relative，activeMode 指出目前生效的一側；
     未生效的一側永遠保留預設值（固定＝當天 09:00、相對＝1 週），切換不掉資料。 */
  const ALERT_MAX_MINUTES = 40320; /* Google 日曆提醒上限：28 天 */
  const ALERT_FIXED_PRESETS = [
    { id: 'same', days: 0 },
    { id: 'prev1', days: 1 },
    { id: 'prev2', days: 2 },
    { id: 'prev7', days: 7 },
    { id: 'custom', days: null }
  ];
  const ALERT_RELATIVE_UNITS = [
    { id: 'minute', minutes: 1 },
    { id: 'day', minutes: 1440 },
    { id: 'week', minutes: 10080 }
  ];
  function alertClampMinutes(value) {
    const n = Math.round(Number(value));
    if (!Number.isFinite(n)) return 0;
    return Math.max(0, Math.min(ALERT_MAX_MINUTES, n));
  }
  function alertPresetDays(preset) {
    const hit = ALERT_FIXED_PRESETS.find((item) => item.id === preset);
    return hit && hit.days != null ? hit.days : null;
  }
  function alertDefaultFixed() {
    return { preset: 'same', days: 0, time: '09:00' };
  }
  function alertDefaultRelative() {
    return { count: 1, unit: 'week' };
  }
  function defaultAlert() {
    return {
      activeMode: 'none',
      fixedAllDay: alertDefaultFixed(),
      relative: alertDefaultRelative(),
      draft: true
    };
  }
  function blankAlert() {
    return {
      activeMode: 'none',
      fixedAllDay: alertDefaultFixed(),
      relative: alertDefaultRelative(),
      draft: false
    };
  }
  /* 只保留可比較的欄位，供「是否有未儲存變更」與 toBody 共用 */
  function alertSnapshot(alert) {
    const fixed = (alert && alert.fixedAllDay) || {};
    const relative = (alert && alert.relative) || {};
    return {
      activeMode: alert && (alert.activeMode === 'fixed' || alert.activeMode === 'relative')
        ? alert.activeMode
        : 'none',
      fixedAllDay: {
        preset: alertPresetDays(fixed.preset) != null ? fixed.preset : 'custom',
        days: Math.max(0, Math.min(28, Math.round(Number(fixed.days) || 0))),
        time: /^\d{2}:\d{2}$/.test(String(fixed.time || '')) ? String(fixed.time) : '09:00'
      },
      relative: {
        count: Math.max(1, Math.min(99, Math.round(Number(relative.count) || 1))),
        unit: ALERT_RELATIVE_UNITS.some((item) => item.id === relative.unit) ? relative.unit : 'week'
      },
      draft: Boolean(alert && alert.draft)
    };
  }
  /* 舊格式 {count, unit, time, draft} 或殘缺的新格式，一律補成完整雙狀態 */
  function normalizeAlert(raw) {
    if (!raw || typeof raw !== 'object') return defaultAlert();
    if (raw.fixedAllDay || raw.relative || raw.activeMode) return alertSnapshot(raw);
    const count = Math.max(0, Math.round(Number(raw.count) || 0));
    const days = raw.unit === 'week' ? count * 7 : count;
    const time = /^\d{2}:\d{2}$/.test(String(raw.time || '')) ? String(raw.time) : '09:00';
    const presetHit = ALERT_FIXED_PRESETS.find((item) => item.days === days && time === '09:00');
    return {
      activeMode: time === '09:00' ? 'relative' : 'fixed',
      fixedAllDay: { preset: presetHit ? presetHit.id : 'custom', days, time },
      relative: { count: Math.max(1, count), unit: raw.unit === 'week' ? 'week' : 'day' },
      draft: Boolean(raw.draft)
    };
  }
  /* 固定時刻：全天活動以當天 00:00 起算，一般活動以開始時刻往前推 */
  function alertFixedMinutes(alert, v) {
    const start = eventStartMoment(v);
    if (!start) return null;
    const snap = alertSnapshot(alert);
    const presetDays = alertPresetDays(snap.fixedAllDay.preset);
    const days = presetDays != null ? presetDays : snap.fixedAllDay.days;
    const parts = snap.fixedAllDay.time.split(':').map(Number);
    const offset = days * 1440 + (parts[0] * 60 + parts[1]);
    const allDay = Boolean(v && v.allDay);
    const startMinutes = start.getHours() * 60 + start.getMinutes();
    return alertClampMinutes(allDay ? offset : offset - startMinutes);
  }
  function alertRelativeMinutes(alert) {
    const snap = alertSnapshot(alert);
    const unit = ALERT_RELATIVE_UNITS.find((item) => item.id === snap.relative.unit)
      || ALERT_RELATIVE_UNITS[2];
    return alertClampMinutes(snap.relative.count * unit.minutes);
  }
  /* 依 activeMode 只取生效的一側；draft 或 none 不產生提醒 */
  function alertToMinutes(alert, v) {
    if (!alert || alert.draft) return null;
    const snap = alertSnapshot(alert);
    if (snap.activeMode === 'none') return null;
    if (snap.activeMode === 'relative') return alertRelativeMinutes(alert);
    return alertFixedMinutes(alert, v);
  }
  /* 從 Google overrides[].minutes 回填：整天倍數→相對側，其餘→固定側 */
  function alertFromMinutes(minutes, v) {
    const total = alertClampMinutes(minutes);
    const start = eventStartMoment(v);
    if (!start) return blankAlert();
    if (total > 0 && total % 1440 === 0) {
      const days = total / 1440;
      const useWeek = days >= 7 && days % 7 === 0;
      return {
        activeMode: 'relative',
        fixedAllDay: alertDefaultFixed(),
        relative: { count: useWeek ? days / 7 : days, unit: useWeek ? 'week' : 'day' },
        draft: false
      };
    }
    const allDay = Boolean(v && v.allDay);
    const at = allDay
      ? new Date(start.getFullYear(), start.getMonth(), start.getDate(), 0, 0, 0, 0)
      : new Date(start.getTime());
    if (allDay) at.setMinutes(at.getMinutes() + total);
    else at.setMinutes(at.getMinutes() - total);
    const startDay = new Date(start.getFullYear(), start.getMonth(), start.getDate()).getTime();
    const atDay = new Date(at.getFullYear(), at.getMonth(), at.getDate()).getTime();
    const days = Math.max(0, Math.round((startDay - atDay) / 86400000));
    const time = alertTimeText(at.getHours() * 60 + at.getMinutes());
    const presetHit = ALERT_FIXED_PRESETS.find((item) => item.days === days && time === '09:00');
    return {
      activeMode: 'fixed',
      fixedAllDay: { preset: presetHit ? presetHit.id : 'custom', days, time },
      relative: alertDefaultRelative(),
      draft: false
    };
  }

  /* 提醒列顯示狀態：草稿列全灰、只有生效側可操作、尾端草稿是綠色 + */
  function alertRowState(alert) {
    const snap = alertSnapshot(alert);
    const draft = Boolean(snap.draft);
    const fixedOn = !draft && snap.activeMode === 'fixed';
    const relOn = !draft && snap.activeMode === 'relative';
    return {
      draft: draft,
      fixedOn: fixedOn,
      relOn: relOn,
      fixedEnabled: fixedOn,
      fixedTimeEnabled: fixedOn && snap.fixedAllDay.preset === 'custom',
      fixedCheckEnabled: !draft,
      relEnabled: relOn,
      relCheckEnabled: !draft,
      tail: draft ? 'add' : 'remove'
    };
  }

  /* ---------------- 重複狀態：單一正規化與 UI 衍生 ----------------
     repeatDraft 只保存使用者草稿；所有可寫出欄位都先經 normalizeRepeatState，
     避免各控件互相覆蓋，並確保固定頻率的 interval 永遠是 1。 */
  const REPEAT_WEEK_KEYS = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'];
  const REPEAT_FREQS = new Set(['none', 'daily', 'weekly', 'weekdays', 'monthly', 'monthlyNth', 'monthlyLast', 'yearly', 'custom']);
  const REPEAT_END_MODES = new Set(['never', 'until', 'count']);
  const REPEAT_MONTHLY_RULES = new Set(['dayOfMonth', 'nthWeekday', 'lastWeekday']);
  const REPEAT_FREQ_ALIASES = { monthlynth: 'monthlyNth', monthlylast: 'monthlyLast' };
  function repeatFreq(value) {
    const raw = String(value || 'none').toLowerCase();
    return REPEAT_FREQ_ALIASES[raw] || raw;
  }

  function repeatClampInt(value, min, max, fallback) {
    const n = Number(value);
    if (!Number.isFinite(n)) return fallback;
    return Math.max(min, Math.min(max, Math.round(n)));
  }

  function repeatDateParts(ymd) {
    const s = String(ymd || '').slice(0, 10);
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
    if (!m) return { month: 1, day: 1, weekKey: 'MO' };
    const d = new Date(`${s}T00:00:00`);
    if (Number.isNaN(d.getTime())) {
      return { month: repeatClampInt(m[2], 1, 12, 1), day: repeatClampInt(m[3], 1, 31, 1), weekKey: 'MO' };
    }
    return { month: d.getMonth() + 1, day: d.getDate(), weekKey: REPEAT_WEEK_KEYS[d.getDay()] };
  }

  function repeatUnitCode(rawState) {
    const raw = rawState && typeof rawState === 'object' ? rawState : {};
    const value = String(raw.customFreq || raw.unit || raw.intervalUnit || '').toUpperCase();
    if (value === 'DAILY' || value === 'DAY') return 'DAY';
    if (value === 'WEEKLY' || value === 'WEEK') return 'WEEK';
    if (value === 'MONTHLY' || value === 'MONTH') return 'MONTH';
    if (value === 'YEARLY' || value === 'YEAR') return 'YEAR';
    const freq = String(raw.freq || '').toLowerCase();
    if (freq === 'daily') return 'DAY';
    if (freq === 'weekly' || freq === 'weekdays' || freq === 'custom') return 'WEEK';
    if (freq === 'yearly') return 'YEAR';
    return 'MONTH';
  }

  function repeatUnitLabel(unit) {
    if (unit === 'DAY') return T.unitDay || '天';
    if (unit === 'WEEK') return T.unitWeek || '週';
    if (unit === 'YEAR') return T.unitYear || '年';
    return T.unitMonth || '月';
  }

  function repeatUnitFreq(unit) {
    if (unit === 'DAY') return 'DAILY';
    if (unit === 'WEEK') return 'WEEKLY';
    if (unit === 'YEAR') return 'YEARLY';
    return 'MONTHLY';
  }

  function repeatWeekdayLabels(long) {
    const labels = long
      ? (T.repWeekdaysLong || T.repWeekdays || [])
      : (T.repWeekdaysShort || T.repWeekdays || []);
    return REPEAT_WEEK_KEYS.map((key, index) => labels[index] || key);
  }

  function repeatNormalizeByDay(rawByDay, startWeekKey, freq, unit) {
    const source = Array.isArray(rawByDay) ? rawByDay : (rawByDay ? [rawByDay] : []);
    const days = [...new Set(source
      .map((day) => String(day || '').toUpperCase())
      .filter((day) => REPEAT_WEEK_KEYS.includes(day)))];
    if (freq === 'weekdays') return ['MO', 'TU', 'WE', 'TH', 'FR'];
    if ((freq === 'weekly' || (freq === 'custom' && unit === 'WEEK')) && !days.length) {
      return [startWeekKey];
    }
    return days;
  }

  function normalizeRepeatState(rawState) {
    const raw = rawState && typeof rawState === 'object' ? rawState : {};
    const start = repeatDateParts(raw.startDate);
    const freqRaw = repeatFreq(raw.freq);
    const repeatEnabled = REPEAT_FREQS.has(freqRaw) && freqRaw !== 'none';
    const freq = repeatEnabled ? freqRaw : 'none';
    const draftRaw = repeatFreq(raw.draftFreq || raw.selectFreq || '');
    const selectFreq = repeatEnabled
      ? freq
      : (REPEAT_FREQS.has(draftRaw) && draftRaw !== 'none'
        ? draftRaw
        : (REPEAT_FREQS.has(freqRaw) && freqRaw !== 'none' ? freqRaw : 'daily'));
    const unit = repeatEnabled
      ? (freq === 'custom' ? repeatUnitCode(raw) : repeatUnitCode({ freq }))
      : (selectFreq === 'custom' ? repeatUnitCode(raw) : repeatUnitCode({ freq: selectFreq }));
    const byDay = repeatNormalizeByDay(raw.byDay, start.weekKey, repeatEnabled ? freq : selectFreq, unit);
    const monthlyRuleRaw = String(raw.monthlyRule || '').toLowerCase();
    let monthlyRule = REPEAT_MONTHLY_RULES.has(monthlyRuleRaw) ? monthlyRuleRaw : 'dayOfMonth';
    if (freq === 'monthlyNth') monthlyRule = 'nthWeekday';
    else if (freq === 'monthlyLast') monthlyRule = 'lastWeekday';
    else if (freq === 'monthly') monthlyRule = 'dayOfMonth';
    else if (freq === 'custom' && raw.byDayNth && byDay.length === 1) {
      monthlyRule = Number(raw.nth) === -1 ? 'lastWeekday' : 'nthWeekday';
    }
    const endRaw = String(raw.endMode || raw.endType || 'never').toLowerCase();
    const endMode = REPEAT_END_MODES.has(endRaw) ? endRaw : 'never';
    const weekdayRaw = String(raw.weekday || '').toUpperCase();
    const weekday = REPEAT_WEEK_KEYS.includes(weekdayRaw) ? weekdayRaw : (byDay[0] || start.weekKey);
    const startYmd = String(raw.startDate || '').slice(0, 10);
    let until = String(raw.until || '').slice(0, 10);
    if (until && startYmd && until < startYmd) until = startYmd;
    return {
      repeatEnabled,
      freq,
      selectFreq,
      interval: repeatClampInt(raw.interval, 1, 99, 1),
      unit,
      customFreq: repeatUnitFreq(unit),
      byDay,
      byDayNth: monthlyRule === 'nthWeekday',
      nth: repeatClampInt(raw.nth, 1, 5, 1),
      weekday,
      monthlyRule,
      endMode,
      until,
      count: repeatClampInt(raw.count, 1, 999, 10),
      byMonth: repeatClampInt(raw.byMonth, 1, 12, start.month),
      byMonthDay: repeatClampInt(raw.byMonthDay, 1, 31, start.day)
    };
  }

  function describeRepeatState(state) {
    if (!state.repeatEnabled) return T.neverRepeat || '不重複';
    const unitLabel = repeatUnitLabel(state.unit);
    const every = (unit) => (T.repeatEveryN ? T.repeatEveryN(state.interval, unit) : `每 ${state.interval} ${unit}`);
    const dayLabels = repeatWeekdayLabels(true);
    const dayNames = state.byDay
      .map((key) => dayLabels[REPEAT_WEEK_KEYS.indexOf(key)] || key)
      .join(T.listSeparator || '、');
    const weekday = dayLabels[REPEAT_WEEK_KEYS.indexOf(state.weekday)] || state.weekday;
    let head = '';
    if (state.freq === 'daily') head = state.interval > 1 ? every(unitLabel) : (T.repeatDaily || '每天');
    else if (state.freq === 'weekly') head = `${state.interval > 1 ? every(unitLabel) : (T.repeatWeekly || '每週')} · ${dayNames}`;
    else if (state.freq === 'weekdays') head = state.interval > 1
      ? `${every(T.unitWeek || '週')} · ${T.repeatWeekdays || '週一至週五'}`
      : (T.repeatWeekdays || '週一至週五');
    else if (state.freq === 'monthly') head = `${state.interval > 1 ? every(unitLabel) : (T.repeatMonthly || '每月')} · ${state.byMonthDay} ${T.unitDay || '天'}`;
    else if (state.freq === 'monthlyNth') head = `${state.interval > 1 ? every(unitLabel) : (T.repeatMonthly || '每月')} · ${T.nthOne ? T.nthOne(state.nth) : `第 ${state.nth} 個`} ${weekday}`;
    else if (state.freq === 'monthlyLast') head = `${state.interval > 1 ? every(unitLabel) : (T.repeatMonthly || '每月')} · ${T.nthLast || '最後一個'} ${weekday}`;
    else if (state.freq === 'yearly') head = `${state.interval > 1 ? every(unitLabel) : (T.repeatYearly || '每年')} · ${state.byMonth}/${state.byMonthDay}`;
    else if (state.freq === 'custom') head = every(unitLabel);
    if (state.endMode === 'count' && state.count > 0) {
      head += `${T.listSeparator || '、'}${T.repeatCountOnly ? T.repeatCountOnly(state.count) : `共 ${state.count} 次`}`;
    } else if (state.endMode === 'until' && state.until) {
      head += `${T.listSeparator || '、'}${T.until || '至'} ${state.until}`;
    }
    return head;
  }

  function deriveRepeatUiState(rawState) {
    const state = normalizeRepeatState(rawState);
    const custom = state.repeatEnabled && state.freq === 'custom';
    const weeklyLike = state.repeatEnabled && (state.freq === 'weekly' || (custom && state.unit === 'WEEK'));
    const monthlyLike = state.repeatEnabled && (state.freq === 'monthly'
      || state.freq === 'monthlyNth' || state.freq === 'monthlyLast'
      || (custom && state.unit === 'MONTH'));
    const nthLike = state.repeatEnabled && state.monthlyRule === 'nthWeekday';
    const lastLike = state.repeatEnabled && state.monthlyRule === 'lastWeekday';
    return {
      ...state,
      disabled: {
        repeatType: !state.repeatEnabled,
        interval: !state.repeatEnabled,
        unit: !state.repeatEnabled || state.freq !== 'custom',
        byDay: !weeklyLike,
        monthlyRule: !monthlyLike,
        nth: !nthLike,
        weekday: !(nthLike || lastLike),
        end: !state.repeatEnabled,
        until: !state.repeatEnabled || state.endMode !== 'until',
        count: !state.repeatEnabled || state.endMode !== 'count'
      },
      visible: {
        repeatType: true,
        every: true,
        byDay: true,
        monthlyRule: true,
        end: true
      },
      summaryText: describeRepeatState(state)
    };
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
        const card = h('div', { class: 'modal confirm-box scope-box' });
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
      /* 事件層級顏色：預設取目前選定行事曆的預設色；只影響此事件（或此及後續），不回寫行事曆母體 */
      color: ev && ev.color ? String(ev.color) : (defaultCal && defaultCal.color ? String(defaultCal.color) : '#5B9DD9'),
      colorTouched: false,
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
    let repeatDraft = normalizeRepeatState({ ...state, endMode: state.endType, startDate: state.startDate });
    let lastRepeatFreq = repeatDraft.selectFreq;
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
    let colorNotice = '';
    const statusNotice = opts.notice || '';
    if (!readOnly && mode === 'create' && !writableCals.length) {
      readOnly = true;
      statusErr = T.noWritableCalendar || '目前沒有可寫入的行事曆，請先連接帳號或切換來源';
    }

    /* 標題直接當作表頭使用，省下一行高度 */
    const titleInput = h('input', {
      type: 'text',
      class: 'ed-title',
      placeholder: mode === 'create' ? "i.e. Airi's Birthday" : (T.titlePlaceholder || '標題')
    });
    titleInput.value = state.title;

    /* 全天 */
    const allDayBox = h('input', { type: 'checkbox' });
    allDayBox.checked = state.allDay;

    /* 顏色提示只借用左下角 Repeat 狀態列，不往選色面板塞文案；
       選色確認後短暫顯示，面板關閉或逾時即還原原本的 Repeat 摘要。 */
    function colorNoticeFor(hex) {
      const cal = calendars.find((c) => (c.key || c.id) === state.calendarId);
      /* 事件自带來源時以事件為準，避免行事曆清單缺少來源欄位時誤判成本機 */
      const isGoogle = Boolean((cal && cal.sourceType === 'google') || (ev && ev.sourceType === 'google'));
      const code = String(hex || '').trim().toUpperCase();
      if (!isGoogle) {
        return `${T.colorLocalOnly || '自訂色碼僅在本機行事曆有效，不會同步至 Google'}：${code}`;
      }
      const colorId = googleColorIdOf(code);
      if (!colorId) return '';
      const official = googleColorHexOf(colorId);
      if (official === code) return `${T.colorGoogleExact || 'Google 色號'} ${colorId}`;
      return `${T.colorGoogleNear || '近似 Google 色號'} ${colorId}（${official}）`;
    }
    function flashColorNotice(msg) {
      colorNotice = msg || '';
      refreshStatus();
      clearTimeout(statusTimer);
      statusTimer = setTimeout(() => { colorNotice = ''; refreshStatus(); }, 2500);
    }

    /* 單則事件顏色：顯示色碼並以 PK.colorPicker 選色；僅寫回此事件，不動行事曆預設色 */
    const colorBtn = fakeBtn(String(state.color || '#5B9DD9').toUpperCase(), () => {
      colorNotice = colorNoticeFor(state.color);
      refreshStatus();
      PK.colorPicker(colorBtn, state.color || '#5B9DD9', (v) => {
        state.colorTouched = true;
        state.color = String(v || '').toUpperCase();
        const val = colorBtn.querySelector('.val');
        if (val) val.textContent = state.color;
        colorBtn.style.setProperty('--swatch', state.color);
        markDirty();
        flashColorNotice(colorNoticeFor(state.color));
      }, {
        onClose: () => {
          colorNotice = '';
          refreshStatus();
        }
      });
    });
    colorBtn.classList.add('ed-color-btn');
    colorBtn.style.setProperty('--swatch', String(state.color || '#5B9DD9'));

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
    /* 切換全天／定時時，固定時刻提醒要保持同一個絕對提醒時刻：
       定時以「開始時刻」為基準，全天以「當天 00:00」為基準，換算時互相補償。 */
    function shiftFixedAlert(alert, fromAllDay, startTime) {
      const snap = alertSnapshot(alert);
      if (snap.activeMode !== 'fixed') return alert;
      const presetDays = alertPresetDays(snap.fixedAllDay.preset);
      const days = presetDays != null ? presetDays : snap.fixedAllDay.days;
      const parts = snap.fixedAllDay.time.split(':').map(Number);
      const m = /^(\d{1,2}):(\d{2})$/.exec(String(startTime || ''));
      const startMinutes = m ? (Number(m[1]) * 60 + Number(m[2])) : 540;
      const base = fromAllDay ? 0 : startMinutes;
      const target = fromAllDay ? startMinutes : 0;
      let total = days * 1440 + (parts[0] * 60 + parts[1]) - base + target;
      if (!Number.isFinite(total) || total < 0) total = 0;
      const nextDays = Math.floor(total / 1440);
      const mins = total - nextDays * 1440;
      const hit = ALERT_FIXED_PRESETS.find((item) => item.days === nextDays && mins === 540);
      return {
        ...alert,
        fixedAllDay: {
          preset: hit ? hit.id : 'custom',
          days: Math.max(0, Math.min(28, nextDays)),
          time: alertTimeText(mins)
        }
      };
    }

    const syncAllDay = () => {
      const on = allDayBox.checked;
      if (on !== state.allDay) {
        state.reminders = state.reminders.map((alert) => shiftFixedAlert(alert, state.allDay, state.startTime));
        state.remindersTouched = true;
        state.allDay = on;
      }
      setTimeDisabled(startTimeField, on);
      setTimeDisabled(endTimeField, on);
    };
    allDayBox.addEventListener('change', () => {
      syncAllDay();
      renderReminders();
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
          if (!state.colorTouched) {
            state.color = (hit && hit.color) ? String(hit.color).toUpperCase() : '#5B9DD9';
            const swatchVal = colorBtn.querySelector('.val');
            if (swatchVal) swatchVal.textContent = state.color;
            colorBtn.style.setProperty('--swatch', state.color);
          }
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
    repType.value = repeatDraft.selectFreq || repeatDraft.freq;

    const repeatDrafts = Object.create(null);
    function rememberRepeatDraft(freq) {
      const key = freq || repeatDraft.selectFreq || repeatDraft.freq;
      if (!key || key === 'none') return;
      repeatDrafts[key] = {
        interval: repeatClampInt(repeatDraft.interval, 1, 99, 1),
        unit: repeatDraft.unit,
        customFreq: repeatDraft.customFreq,
        byDay: repeatDraft.byDay.slice(),
        byDayNth: Boolean(repeatDraft.byDayNth),
        nth: repeatClampInt(repeatDraft.nth, 1, 5, 1),
        weekday: repeatDraft.weekday,
        monthlyRule: repeatDraft.monthlyRule
      };
    }
    function restoreRepeatDraft(freq) {
      const saved = repeatDrafts[freq];
      if (!saved) return false;
      repeatDraft.interval = saved.interval;
      repeatDraft.unit = saved.unit;
      repeatDraft.customFreq = saved.customFreq;
      repeatDraft.byDay = saved.byDay.slice();
      repeatDraft.byDayNth = saved.byDayNth;
      repeatDraft.nth = saved.nth;
      repeatDraft.weekday = saved.weekday;
      repeatDraft.monthlyRule = saved.monthlyRule;
      return true;
    }

    const repNone = document.createElement('input');
    repNone.type = 'checkbox';
    repNone.id = 'rep-none';
    repNone.checked = !repeatDraft.repeatEnabled;
    const repNoneLab = h('label', { class: 'check-line', for: 'rep-none' },
      repNone, h('span', { text: T.freqNone || '不重複' }));

    const repNum = document.createElement('input');
    repNum.type = 'number';
    repNum.min = '1';
    repNum.max = '99';
    repNum.className = 'rep-num';
    repNum.value = String(repeatDraft.interval || 1);

    const repUnit = document.createElement('select');
    repUnit.className = 'rep-unit';
    [T.unitDay || '天', T.unitWeek || '週', T.unitMonth || '月', T.unitYear || '年'].forEach((u) => {
      const o = document.createElement('option');
      o.value = u;
      o.textContent = u;
      repUnit.appendChild(o);
    });
    repUnit.value = repeatUnitLabel(repeatDraft.unit);

    const repChips = h('div', { class: 'rep-chips' });
    repShortLabels().forEach((lb, i) => {
      const k = REP_KEYS[i];
      const b = h('button', { class: 'wchip' + (repeatDraft.byDay.includes(k) ? ' on' : ''), type: 'button', text: lb });
      b.addEventListener('click', () => {
        if (b.disabled) return;
        touchRecurrence();
        byDayTouched = true;
        const days = repeatDraft.byDay.slice();
        if (days.includes(k)) repeatDraft.byDay = days.filter((x) => x !== k);
        else repeatDraft.byDay = [...days, k];
        repeatDraft.byDayNth = false;
        rememberRepeatDraft();
        statusErr = '';
        markDirty();
        syncRep();
        refreshStatus();
      });
      repChips.appendChild(b);
    });

    const repNth = document.createElement('select');
    [1, 2, 3, 4, 5].forEach((n) => {
      const o = document.createElement('option');
      o.value = String(n);
      o.textContent = T.nthOne ? T.nthOne(n) : `第 ${n} 個`;
      o.selected = repeatDraft.nth === n;
      repNth.appendChild(o);
    });
    const repWd = document.createElement('select');
    const longLabels = repLongLabels();
    nthKeys().forEach((key) => {
      const o = document.createElement('option');
      o.value = key;
      o.textContent = longLabels[REP_KEYS.indexOf(key)] || key;
      o.selected = repeatDraft.weekday === key;
      repWd.appendChild(o);
    });
    repNth.addEventListener('change', () => {
      touchRecurrence();
      nthTouched = true;
      repeatDraft.nth = Number(repNth.value);
      repeatDraft.byDayNth = true;
      repeatDraft.monthlyRule = 'nthWeekday';
      rememberRepeatDraft();
      statusErr = '';
      markDirty();
      syncRep();
      refreshStatus();
    });
    repWd.addEventListener('change', () => {
      touchRecurrence();
      nthTouched = true;
      repeatDraft.weekday = repWd.value;
      rememberRepeatDraft();
      statusErr = '';
      markDirty();
      syncRep();
      refreshStatus();
    });
    const repNthRow = h('div', { class: 'rep-row' });
    repNthRow.append(repNth, repWd);

    const repUntilVal = h('span', { class: 'val', text: repeatDraft.until || T.chooseDate || '選擇日期' });
    const repUntilChev = h('span', { class: 'chev' });
    repUntilChev.innerHTML = ICONS.svg('calendar', 'sm');
    const repUntil = h('button', { class: 'fake-input rep-date', type: 'button' }, repUntilVal, repUntilChev);
    repUntil.addEventListener('click', () => {
      if (repUntil.disabled) return;
      repeatDraft.endMode = 'until';
      syncRep();
      PK.datePicker(repUntil, repeatDraft.until || state.startDate, (v) => {
        touchRecurrence();
        repeatDraft.until = v;
        repeatDraft.endMode = 'until';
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
      if (repCount.disabled || repeatDraft.endMode === 'count') return;
      touchRecurrence();
      repNone.checked = false;
      state.repeatRemoved = false;
      repeatDraft.endMode = 'count';
      syncRep();
      refreshStatus();
    });
    repCount.value = repeatDraft.endMode === 'count' ? String(repeatDraft.count || '') : '';
    repCount.addEventListener('input', () => {
      touchRecurrence();
      if (repCount.value === '') {
        repeatDraft.endMode = 'never';
        repeatDraft.count = 10;
      } else {
        repeatDraft.count = Math.max(1, Math.min(999, Number(repCount.value) || 1));
        repeatDraft.endMode = 'count';
      }
      statusErr = '';
      markDirty();
      syncRep();
      refreshStatus();
    });

    const repNever = document.createElement('input');
    repNever.type = 'checkbox';
    repNever.id = 'rep-never';
    repNever.checked = repeatDraft.endMode === 'never';
    const repNeverLab = h('label', { class: 'check-line', for: 'rep-never' },
      repNever, h('span', { text: T.repeatForever || '不斷重複' }));
    repNever.addEventListener('change', () => {
      touchRecurrence();
      repeatDraft.endMode = repNever.checked ? 'never' : (repeatDraft.until ? 'until' : 'count');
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
          if (t === 'custom' && state.monthlyRule === 'nthWeekday') {
            hit = months % step === 0 && d.getDay() === wd && Math.ceil(d.getDate() / 7) === nth;
          } else if (t === 'custom' && state.monthlyRule === 'lastWeekday') {
            const last = new Date(d.getFullYear(), d.getMonth() + 1, 0);
            const lastWd = last.getDate() - ((last.getDay() - wd + 7) % 7);
            hit = months % step === 0 && d.getDate() === lastWd;
          } else {
            const last = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
            hit = months % step === 0 && d.getDate() === Math.min(start.getDate(), last);
          }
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
      return deriveRepeatUiState(state).summaryText;
    }
    function syncCycleFromStart(keepByDay) {
      if (!state.startDate) return;
      const dt = new Date(`${state.startDate}T00:00:00`);
      if (Number.isNaN(dt.getTime())) return;
      repeatDraft.byMonth = dt.getMonth() + 1;
      repeatDraft.byMonthDay = dt.getDate();
      const t = repType.value || repeatDraft.selectFreq || repeatDraft.freq;
      if (!byDayTouched && !keepByDay && (t === 'weekly'
        || (t === 'custom' && repeatDraft.customFreq === 'WEEKLY'))) {
        repeatDraft.byDay = [REP_KEYS[dt.getDay()]];
      }
      if (!nthTouched && t === 'monthlyNth') {
        repeatDraft.weekday = REP_KEYS[dt.getDay()];
        repeatDraft.nth = Math.min(5, Math.ceil(dt.getDate() / 7));
      }
      if (!nthTouched && t === 'monthlyLast') {
        repeatDraft.weekday = REP_KEYS[dt.getDay()];
      }
      syncRep();
    }
    function lockRepeatForInstance() {
      [repType, repNum, repUnit, repNever, repUntil, repCount, repNth, repWd]
        .forEach((el) => { el.disabled = true; });
      Array.from(repChips.children).forEach((b) => { b.disabled = true; });
      repWrap.classList.add('is-instance-locked');
    }
    function syncRep() {
      const ui = deriveRepeatUiState({
        ...repeatDraft,
        freq: repNone.checked ? 'none' : (repType.value || repeatDraft.freq),
        interval: Math.max(1, Number(repNum.value) || repeatDraft.interval || 1),
        customFreq: repeatDraft.customFreq,
        byDay: repeatDraft.byDay.slice(),
        byDayNth: repeatDraft.byDayNth,
        nth: Math.max(1, Math.min(5, Number(repNth.value) || repeatDraft.nth || 1)),
        weekday: repWd.value || repeatDraft.weekday || 'MO',
        endMode: repeatDraft.endMode,
        until: repeatDraft.until,
        count: repeatDraft.count,
        startDate: state.startDate
      });
      state.freq = ui.freq;
      state.interval = ui.interval;
      state.byDay = ui.byDay.slice();
      state.byDayNth = ui.byDayNth;
      state.nth = ui.nth;
      state.weekday = ui.weekday;
      state.monthlyRule = ui.monthlyRule;
      state.byMonth = ui.byMonth;
      state.byMonthDay = ui.byMonthDay;
      state.customFreq = ui.customFreq;
      state.endType = ui.endMode;
      state.until = ui.until;
      state.count = ui.count;
      repeatDraft = {
        ...repeatDraft,
        repeatEnabled: ui.repeatEnabled,
        freq: ui.repeatEnabled ? ui.selectFreq : 'none',
        selectFreq: ui.selectFreq,
        interval: ui.interval,
        unit: ui.unit,
        customFreq: ui.customFreq,
        byDay: ui.byDay.slice(),
        byDayNth: ui.byDayNth,
        nth: ui.nth,
        weekday: ui.weekday,
        monthlyRule: ui.monthlyRule,
        byMonth: ui.byMonth,
        byMonthDay: ui.byMonthDay,
        count: ui.count,
        until: ui.until
      };
      repType.value = ui.selectFreq;
      repType.disabled = !ui.repeatEnabled;
      repNone.checked = !ui.repeatEnabled;
      repNum.value = String(ui.interval);
      repNum.disabled = !ui.repeatEnabled;
      repNum.classList.toggle('is-off', !ui.repeatEnabled);
      repUnit.value = repeatUnitLabel(ui.unit);
      repUnit.disabled = !ui.repeatEnabled || ui.freq !== 'custom';
      repUnit.classList.toggle('is-off', !ui.repeatEnabled || ui.freq !== 'custom');
      Array.from(repChips.children).forEach((b, i) => {
        b.disabled = !(ui.repeatEnabled && (ui.freq === 'weekly' || (ui.freq === 'custom' && ui.unit === 'WEEK')));
        b.classList.toggle('on', ui.byDay.includes(REP_KEYS[i]));
      });
      repNth.value = String(ui.nth);
      repNth.disabled = ui.disabled.nth;
      repNth.classList.toggle('is-off', ui.disabled.nth);
      repWd.value = ui.weekday;
      repWd.disabled = ui.disabled.weekday;
      repWd.classList.toggle('is-off', ui.disabled.weekday);
      repCustomBlock.classList.remove('is-off');
      repEndBlock.hidden = false;
      repEndBlock.classList.toggle('is-off', !ui.repeatEnabled);
      repNever.disabled = !ui.repeatEnabled;
      repNever.checked = ui.repeatEnabled && ui.endMode === 'never';
      repUntil.disabled = ui.disabled.until;
      repCount.disabled = ui.disabled.count;
      repCount.readOnly = ui.disabled.count;
      repUntil.classList.toggle('is-off', ui.endMode !== 'until');
      repCount.classList.toggle('is-off', ui.endMode !== 'count');
      repUntilVal.textContent = ui.until || (T.chooseDate || '選擇日期');
      repCount.value = String(ui.count);
      if (isInstance && ev && ev.sourceType !== 'local') lockRepeatForInstance();
    }

    function changeRepeatFrequency(t) {
      touchRecurrence();
      repType.value = t;
      const prev = lastRepeatFreq;
      if (prev && prev !== 'none') rememberRepeatDraft(prev);
      lastRepeatFreq = t;
      repNone.checked = false;
      state.repeatRemoved = false;
      repeatDraft.freq = t;
      repeatDraft.selectFreq = t;
      if (!restoreRepeatDraft(t)) {
        const dt = new Date(`${state.startDate}T00:00:00`);
        const startKey = Number.isNaN(dt.getTime()) ? 'MO' : REP_KEYS[dt.getDay()];
        repeatDraft.interval = 1;
        repeatDraft.byDay = (t === 'weekly'
          || (t === 'custom' && repeatDraft.customFreq === 'WEEKLY')) ? [startKey] : [];
        repeatDraft.byDayNth = false;
        repeatDraft.nth = 1;
        repeatDraft.weekday = startKey;
        repeatDraft.monthlyRule = t === 'monthlyNth'
          ? 'nthWeekday'
          : (t === 'monthlyLast' ? 'lastWeekday' : 'dayOfMonth');
        if (t === 'custom') {
          repeatDraft.customFreq = 'WEEKLY';
          repeatDraft.unit = 'WEEK';
        } else {
          repeatDraft.unit = repeatUnitCode({ freq: t });
          repeatDraft.customFreq = repeatUnitFreq(repeatDraft.unit);
        }
      }
      syncCycleFromStart(true);
      markDirty();
      refreshStatus();
    }
    repType.addEventListener('change', () => changeRepeatFrequency(repType.value));

    repNum.addEventListener('input', () => {
      touchRecurrence();
      repeatDraft.interval = Math.max(1, Math.min(99, Number(repNum.value) || 1));
      rememberRepeatDraft();
      statusErr = '';
      markDirty();
      syncRep();
      refreshStatus();
    });
    repUnit.addEventListener('change', () => {
      touchRecurrence();
      const code = unitCodeOf(repUnit.value);
      repeatDraft.customFreq = code;
      repeatDraft.unit = repeatUnitCode({ customFreq: code });
      rememberRepeatDraft('custom');
      statusErr = '';
      markDirty();
      syncRep();
      refreshStatus();
    });
    repNone.addEventListener('change', () => {
      touchRecurrence();
      state.repeatRemoved = Boolean(repNone.checked);
      syncRep();
      markDirty();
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

    /* Alert：每列 = 固定時刻下拉 ＋ 相對偏移（勾選／數值／單位）＋ 尾端 [+] 或 [×] */
    const REMIND_LIMIT = 4;
    const alertFixedOptions = () => [
      ['same', T.alertSameDay || '當天 09:00'],
      ['prev1', T.alertPrev1Day || '前一天 09:00'],
      ['prev2', T.alertPrev2Day || '2 天前 09:00'],
      ['prev7', T.alertPrev7Day || '1 週前 09:00'],
      ['custom', T.alertCustom || '自訂…']
    ];
    const alertUnitOptions = () => [
      ['minute', T.alertUnitMinute || '分鐘'],
      ['day', T.alertUnitDay || '天'],
      ['week', T.alertUnitWeek || '週']
    ];

    const remindBox = h('div', { class: 'ed-reminders' });
    const usedAlertCount = () => state.reminders.filter((item) => !item.draft).length;

    /* 右上角無框 +：沒有生效列時反灰不可點，有生效列時轉綠並可再增一列 */
    const addRemindBtn = h('button', {
      class: 'icon-inline remind-head-add',
      type: 'button',
      text: '+',
      title: T.addReminder || '+ 新增提醒'
    });
    addRemindBtn.addEventListener('click', () => {
      if (usedAlertCount() >= REMIND_LIMIT) {
        setStatus(T.alertLimit || '提醒最多 4 筆', true);
        return;
      }
      const draft = state.reminders.find((item) => item.draft);
      if (!draft) return;
      draft.activeMode = 'relative';
      draft.relative = alertDefaultRelative();
      draft.fixedAllDay = alertDefaultFixed();
      draft.draft = false;
      state.remindersTouched = true;
      markDirty();
      renderReminders();
      refreshStatus();
    });

    const makeAlertRow = (alert, idx) => {
      const snap = alertSnapshot(alert);
      const row = h('div', { class: 'remind-row' });

      /* 左側固定時刻：勾選框決定這側是否生效，選單提供 5 個預設（含自訂） */
      const fixedChk = document.createElement('input');
      fixedChk.type = 'checkbox';
      fixedChk.className = 'remind-fixed-chk';
      fixedChk.title = T.alertFixed || '固定時刻';

      const fixedSel = document.createElement('select');
      fixedSel.className = 'remind-fixed';
      alertFixedOptions().forEach(([value, label]) => {
        const opt = document.createElement('option');
        opt.value = value;
        opt.textContent = label;
        fixedSel.appendChild(opt);
      });
      fixedSel.value = snap.fixedAllDay.preset;

      /* 自訂時間改用 PK.timeField（HH:MM ＋ 時鐘鈕），避免原生 time 控制項在窄欄被裁切 */
      const fixedTime = PK.timeField(snap.fixedAllDay.time, (v) => {
        alert.fixedAllDay.time = v || '09:00';
        alert.fixedAllDay.preset = 'custom';
        alert.activeMode = 'fixed';
        alert.draft = false;
        syncRow();
        touch();
      });
      fixedTime.el.classList.add('remind-time');
      fixedTime.el.hidden = snap.fixedAllDay.preset !== 'custom';

      /* 右側相對偏移 */
      const relChk = document.createElement('input');
      relChk.type = 'checkbox';
      relChk.className = 'remind-relative';
      relChk.title = T.alertRelative || '相對偏移';

      const relNum = document.createElement('input');
      relNum.type = 'number';
      relNum.min = '1';
      relNum.max = '99';
      relNum.className = 'remind-count';
      relNum.inputMode = 'numeric';
      relNum.setAttribute('pattern', '[0-9]*');
      relNum.value = String(snap.relative.count);

      const relUnit = document.createElement('select');
      relUnit.className = 'remind-unit';
      alertUnitOptions().forEach(([value, label]) => {
        const opt = document.createElement('option');
        opt.value = value;
        opt.textContent = label;
        relUnit.appendChild(opt);
      });
      relUnit.value = snap.relative.unit;

      const tail = h('button', { class: 'icon-inline remind-icon remind-del', type: 'button', text: '\u00d7' });

      /* 相對偏移（勾選框＋數值＋單位）包成一組，與自訂時間佔同一格軌道，二選一顯示；
         「前」的語意改由 aria-label 承載，不再輸出文字節點 */
      const relGroup = h('div', { class: 'remind-rel-group', role: 'group' });
      relGroup.append(relChk, relNum, relUnit);

      /* 單一 syncRow 同時決定 disabled、checked、反灰 class 與尾端按鈕顏色，避免出現「尾端是 × 卻整列反灰」 */
      const syncRow = () => {
        const s = alertSnapshot(alert);
        const st = alertRowState(alert);
        const capped = st.tail === 'add' && usedAlertCount() >= REMIND_LIMIT;
        fixedChk.checked = st.fixedOn;
        fixedChk.disabled = !st.fixedCheckEnabled;
        fixedSel.disabled = !st.fixedEnabled;
        /* Custom 自訂時間只在「固定側生效 + 選了 Custom…」時出現，以浮層覆蓋相對區塊 */
        fixedTime.el.hidden = !st.fixedTimeEnabled;
        fixedTime.el.classList.toggle('is-off', !st.fixedTimeEnabled);
        fixedTime.el.querySelectorAll('input,button').forEach((el) => { el.disabled = !st.fixedTimeEnabled; });
        if (st.fixedTimeEnabled) fixedTime.value = s.fixedAllDay.time;
        /* 自訂時間顯示時，相對偏移整組退出排版流，避免兩個控件疊在同一行 */
        relGroup.hidden = st.fixedTimeEnabled;
        relChk.checked = st.relOn;
        relChk.disabled = !st.relCheckEnabled;
        relNum.disabled = !st.relEnabled;
        relUnit.disabled = !st.relEnabled;
        const unitText = relUnit.selectedOptions && relUnit.selectedOptions[0]
          ? relUnit.selectedOptions[0].textContent
          : '';
        relGroup.setAttribute('aria-label', `${relNum.value} ${unitText} ${T.alertBefore || '前'}`.trim());
        row.classList.toggle('is-draft', st.draft);
        row.classList.toggle('is-fixed', st.fixedOn);
        row.classList.toggle('is-relative', st.relOn);
        row.classList.toggle('is-capped', capped);
        tail.classList.toggle('remind-add', st.tail === 'add');
        tail.classList.toggle('remind-del', st.tail === 'remove');
        tail.textContent = st.tail === 'add' ? '+' : '\u00d7';
        tail.title = st.tail === 'add'
          ? (capped ? (T.alertLimit || '提醒最多 4 筆') : (T.addReminder || '+ 新增提醒'))
          : (T.delete || '刪除');
      };

      const touch = () => {
        state.remindersTouched = true;
        markDirty();
        refreshStatus();
      };

      fixedChk.addEventListener('change', () => {
        /* 點擊固定側 checkbox＝切到 fixed；取消勾選不切走，避免兩側同時熄滅 */
        alert.activeMode = 'fixed';
        alert.draft = false;
        syncRow();
        touch();
      });

      fixedSel.addEventListener('change', () => {
        alert.fixedAllDay.preset = fixedSel.value;
        if (fixedSel.value !== 'custom') alert.fixedAllDay.time = '09:00';
        alert.activeMode = 'fixed';
        alert.draft = false;
        syncRow();
        touch();
      });
      relChk.addEventListener('change', () => {
        /* 點擊相對側 checkbox＝切回 relative，Custom 浮層立即收起；兩側設定值各自保留 */
        alert.activeMode = 'relative';
        alert.draft = false;
        syncRow();
        touch();
      });
      relNum.addEventListener('input', () => {
        alert.relative.count = Math.max(1, Math.min(99, Number(relNum.value) || 1));
        relNum.value = String(alert.relative.count);
        alert.activeMode = 'relative';
        alert.draft = false;
        syncRow();
        touch();
      });
      relUnit.addEventListener('change', () => {
        alert.relative.unit = relUnit.value;
        alert.activeMode = 'relative';
        alert.draft = false;
        syncRow();
        touch();
      });

      tail.addEventListener('click', () => {
        const st = alertRowState(alert);
        if (st.tail === 'add') {
          if (usedAlertCount() >= REMIND_LIMIT) {
            setStatus(T.alertLimit || '提醒最多 4 筆', true);
            return;
          }
          /* 由草稿列啟用：預設相對偏移 1 週，並在它上方補一列新草稿（向上堆疊） */
          alert.activeMode = 'relative';
          alert.relative = alertDefaultRelative();
          alert.fixedAllDay = alertDefaultFixed();
          alert.draft = false;
          state.reminders.splice(idx, 0, defaultAlert());
          state.remindersTouched = true;
          markDirty();
          renderReminders();
          refreshStatus();
          return;
        }
        state.reminders.splice(idx, 1);
        state.remindersTouched = true;
        markDirty();
        renderReminders();
        refreshStatus();
      });

      row.append(fixedChk, fixedSel, fixedTime.el, relGroup, tail);
      syncRow();
      return row;
    };

    const renderReminders = () => {
      /* 固定「頂端一列草稿 + 下面全部生效列」：新增提醒往上堆疊，尾端永遠是綠色 + */
      const active = state.reminders
        .map((item) => normalizeAlert(item))
        .filter((alert) => !alert.draft);
      state.reminders = [defaultAlert(), ...active];
      remindBox.innerHTML = '';
      state.reminders.forEach((alert, idx) => remindBox.appendChild(makeAlertRow(alert, idx)));
      addRemindBtn.disabled = active.length >= REMIND_LIMIT;
      addRemindBtn.classList.toggle('is-ready', active.length > 0 && active.length < REMIND_LIMIT);
      addRemindBtn.classList.toggle('is-capped', active.length >= REMIND_LIMIT);
    };
    renderReminders();

    /* 開啟時的內容快照：用來判斷使用者是否真的改過，避免只是開著就彈「放棄變更」 */
    /* 重複規則快照：以 UI 草稿為準，避免只改下拉卻沿用舊 state */
    const repeatSnapshot = () => ({
      freq: repeatDraft.selectFreq || repeatDraft.freq || 'none',
      interval: Math.max(1, Number(repeatDraft.interval) || 1),
      byDay: (repeatDraft.byDay || []).slice().sort(),
      endType: repeatDraft.endMode || 'never',
      count: Number(repeatDraft.count) || 0,
      until: repeatDraft.until || '',
      removed: Boolean(state.repeatRemoved)
    });

    const initialSnap = JSON.stringify({
      title: String(state.title || '').trim(),
      allDay: Boolean(state.allDay),
      calendarId: state.calendarId,
      color: String(state.color || '').toUpperCase(),
      repeat: repeatSnapshot(),
      startDate: state.startDate,
      startTime: state.startTime,
      endDate: state.endDate,
      endTime: state.endTime,
      location: String(state.location || '').trim(),
      description: String(state.description || '').trim(),
      reminders: state.reminders.filter((a) => !a.draft).map((a) => alertSnapshot(a))
    });
    const hasChanges = () => JSON.stringify({
      title: titleInput.value.trim(),
      allDay: Boolean(allDayBox.checked),
      calendarId: state.calendarId,
      color: String(state.color || '').toUpperCase(),
      repeat: repeatSnapshot(),
      startDate: state.startDate,
      startTime: state.startTime,
      endDate: state.endDate,
      endTime: state.endTime,
      location: locInput.value.trim(),
      description: noteInput.value.trim(),
      reminders: state.reminders.filter((a) => !a.draft).map((a) => alertSnapshot(a))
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
      const locked = T.colorLockedHint || '顏色無法覆寫';
      if (forcedReadOnly) {
        return `${T.icsReadOnlyHint || '訂閱 ICS 為唯讀，如需修改請至 Google Calendar 網頁版操作。'}（${locked}）`;
      }
      const cal = calendars.find((c) => (c.key || c.id) === state.calendarId);
      if (cal && cal.writable === false) {
        const base = T.readOnlyCalendarHint ? T.readOnlyCalendarHint(cal.name) : '此行事曆為唯讀，請改選可寫入的行事曆。';
        return `${base}（${locked}）`;
      }
      if (mode === 'create' && !writableCals.length) return T.noWritableCalendar || '目前沒有可寫入的行事曆，請先連接帳號或切換來源';
      return '';
    }

    function refreshStatus() {
      if (readOnly) { setStatus(readOnlyReason(), false, true); return; }
      if (statusErr) { setStatus(statusErr, true, false); return; }
      if (colorNotice) { setStatus(colorNotice, false, true); return; }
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
        h('label', { class: 'ed-allday-label' }),
        h('div', { class: 'allday-row' },
          colorBtn,
          h('label', { class: 'check-line' },
            allDayBox,
            h('span', { class: 'check-text', text: T.allDay || '全天' })))),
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
      h('div', { class: 'field field-remind' },
        h('div', { class: 'remind-head' },
          h('label', { text: T.fieldReminder || T.reminder || '提醒' }),
          addRemindBtn),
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
      syncRep();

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
        targetCalendarId: state.calendarId,
        body: toBody(state, { includeRecurrence: saveScope !== 'instance', includeColor: mode === 'create' || Boolean(state.colorTouched) }),
        saveScope,
        recurrenceTouched: Boolean(state.recurrenceTouched),
        colorPicked: Boolean(state.colorTouched),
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
        renderReminders();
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
    const repeat = typeof normalizeRepeatState === 'function'
      ? normalizeRepeatState({ ...v, endMode: v.endMode || v.endType, startDate: v.startDate })
      : { ...v, endMode: v.endMode || v.endType, byDay: Array.isArray(v.byDay) ? v.byDay : [] };
    const body = {
      summary: v.title,
      location: v.location || '',
      description: v.description || ''
    };
    /* 事件顏色只隨事件本身寫入，不改動行事曆母體預設色 */
    if (v.color) body.color = String(v.color).toUpperCase();
    if (opts.includeColor === false) delete body.color;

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
      freq: repeat.freq,
      interval: repeat.interval,
      byDay: repeat.byDay,
      nth: repeat.nth,
      byDayNth: repeat.byDayNth,
      weekday: repeat.weekday,
      byMonth: repeat.byMonth,
      byMonthDay: repeat.byMonthDay,
      endType: repeat.endMode,
      count: repeat.count,
      until: repeat.until,
      customFreq: repeat.customFreq,
      monthlyRule: repeat.monthlyRule,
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

    const jumpToEditor = (text) => {
      let r;
      try {
        r = P.parse(text);
      } catch (err) {
        console.error('[import] parse failed', err);
        setStep('parse');
        status.textContent = (T.importFailed || '加入行程失敗：') + 'IMPORT_PARSE_FAILED';
        return;
      }
      /* 解析成功：直接進入新增事件編輯器，原文放備註，其餘欄位預填 */
      const startDate = r.startDate || r.date || DU.ymd(new Date());
      const endDate = (r.endDate && r.endDate >= startDate) ? r.endDate : startDate;
      const allDay = !r.startTime || Boolean(r.allDay);
      const startAt = allDay ? startDate : `${startDate}T${r.startTime}:00`;
      const endAt = allDay
        ? DU.ymd(DU.addDays(DU.parseYmd(endDate), 1))
        : `${endDate}T${(r.endTime || r.startTime)}:00`;
      closeModal();
      openEvent({
        mode: 'create',
        calendars,
        event: {
          title: r.title || '',
          allDay,
          start: startAt,
          end: endAt,
          location: r.location || '',
          description: text,
          recurrence: null,
          reminders: { useDefault: false, overrides: [] }
        },
        notice: (r.warnings && r.warnings.length) ? r.warnings.join('；') : '',
        onDone: opts.onDone
      });
    };

    btnParse.addEventListener('click', () => {
      const text = (ta.value || '').trim();
      if (!text) {
        setStep('read');
        status.textContent = T.importEmpty;
        return;
      }
      jumpToEditor(text);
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

  /* 匯入表單補足結束時間：缺值、或同日不晚於開始時，以開始 +60 分鐘推算。
     23:xx 起算若越過當日 23:59，改為次日 00:30 並回報 rollDay，由呼叫端把結束日期推到次日。 */
  function importEndTime(startTime, endTime, sameDay) {
    const m = /^(\d{1,2}):(\d{2})$/.exec(String(startTime || '').trim());
    if (!m) return { time: endTime || '', rollDay: false };
    const startMinutes = Number(m[1]) * 60 + Number(m[2]);
    const needFallback = !endTime || (sameDay && String(endTime) <= String(startTime));
    if (!needFallback) return { time: endTime, rollDay: false };
    const next = startMinutes + 60;
    if (next <= 23 * 60 + 59) {
      const hh = String(Math.floor(next / 60)).padStart(2, '0');
      const mm = String(next % 60).padStart(2, '0');
      return { time: `${hh}:${mm}`, rollDay: false };
    }
    return { time: '00:30', rollDay: true };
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
          /* 開始時間變動後，若同日結束已不晚於開始，自動順延 60 分鐘（23:xx 推到次日） */
          if (key === 'startTime') {
            const picked = importEndTime(v, cur.endTime, cur.endDate === cur.date);
            if (picked.time && picked.time !== cur.endTime) {
              cur.endTime = picked.time;
              f.endTime.querySelector('.val').textContent = picked.time;
            }
            if (picked.rollDay && cur.endDate === cur.date) {
              cur.endDate = DU.ymd(DU.addDays(DU.parseYmd(cur.date), 1));
              f.endDate.querySelector('.val').textContent = cur.endDate;
            }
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
          /* 多日活動保留 parser 的 endDate；單日活動仍以開始日期為結束日期。 */
          const parsedEnd = r.endDate || cur.date;
          cur.endDate = parsedEnd >= cur.date ? parsedEnd : cur.date;
          f.date.querySelector('.val').textContent = cur.date;
          f.endDate.querySelector('.val').textContent = cur.endDate;
        }
        const allDay = Boolean(r.allDay);
        if (!allDay && r.startTimeMatched && r.startTime) {
          cur.startTime = r.startTime;
          f.startTime.querySelector('.val').textContent = cur.startTime;
        }
        /* 原文只有單一時間時 parser 會推算結束時間，endTimeMatched 仍為 false；
           缺值或同日不晚於開始時，以開始 +60 分鐘補足，避免沿用預設 10:00 造成結束早於開始。 */
        if (!allDay) {
          const picked = importEndTime(cur.startTime, r.endTime, cur.endDate === cur.date);
          if (picked.time && picked.time !== cur.endTime) {
            cur.endTime = picked.time;
            f.endTime.querySelector('.val').textContent = picked.time;
          }
          if (picked.rollDay && cur.endDate === cur.date) {
            cur.endDate = DU.ymd(DU.addDays(DU.parseYmd(cur.date), 1));
            f.endDate.querySelector('.val').textContent = cur.endDate;
          }
        }
        if (r.dateMatched || r.startTimeMatched || r.endTimeMatched) cur.allDay = allDay;
        if (r.location) f.location.value = r.location;
        if (r.description) f.description.value = r.description;
      },
      collect() {
        const title = f.title.value.trim();
        if (!title) return { error: T.noTitle };
        const calHit = writableCals.find((c) => (c.key || c.id) === cur.calendarId);
        if (!calHit) return { error: T.selectWritableCalendar || '請先選擇可寫入的行事曆' };
        if (cur.endDate < cur.date) return { error: T.endBeforeStart || '結束日期不可早於日期' };
        /* 非全天活動必須有完整且遞增的起訖日期時間；跨日活動允許，同日結束必須晚於開始。 */
        if (!cur.allDay) {
          const startAt = new Date(`${cur.date}T${cur.startTime}:00`);
          const endAt = new Date(`${cur.endDate}T${cur.endTime}:00`);
          if (Number.isNaN(startAt.getTime()) || Number.isNaN(endAt.getTime())) {
            return { error: T.invalidDateTime || '開始或結束時間格式不正確' };
          }
          if (endAt <= startAt) {
            return { error: T.endBeforeStartTime || '結束時間必須晚於開始時間' };
          }
        }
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
            color: cur.color || '',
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
