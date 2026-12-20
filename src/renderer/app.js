'use strict';

(function () {
  const DU = window.CW.dateUtils;
  const API = window.CW.api;
  const V = window.CW.views;
  const ED = window.CW.editor;
  const PK = window.CW.pickers;
  const ICONS = window.CW.icons;
  const T = window.CW.t;

  const state = {
    settings: null,
    cursor: new Date(),
    /* 將本週放在首行：只影響月檢視，切換月份或回今天即取消 */
    weekTop: false,
    selectedKey: null,
    searchKw: '',
    searchRange: 'current',
    searchHits: [],
    searchLoaded: 0,
    undoStack: []
  };

  const els = {};
  let undoBusy = false;
  /* ?????1 = ??????????? >1 ????? N ?? */
  const UNDO_MAX_ENTRIES = 1;
  state.status = { key: 'ready', args: [] };
  state.syncHint = { key: '', args: [] };
  const $ = (id) => document.getElementById(id);

  const RANGE_LABELS = {
    current: T.rangeCurrent,
    prevMonth: T.rangePrevMonth,
    halfYear: T.rangeHalfYear,
    thisYear: T.rangeThisYear,
    threeYears: T.rangeThreeYears,
    all: T.rangeAll
  };

  function setStatus(key, ...args) {
    state.status = { key: key || '', args };
    renderStatus();
  }

  function setStatusText(text) {
    state.status = { key: '__text', args: [String(text == null ? '' : text)] };
    renderStatus();
  }

  function setSyncHint(key, ...args) {
    state.syncHint = { key: key || '', args };
    renderStatus();
  }

  function setSyncHintText(text) {
    state.syncHint = { key: '__text', args: [String(text == null ? '' : text)] };
    renderStatus();
  }

  function statusTextOf(entry) {
    if (!entry || !entry.key) return '';
    if (entry.key === '__text') return String(entry.args[0] || '');
    const value = T[entry.key];
    if (typeof value === 'function') return String(value.apply(null, entry.args) || '');
    return value == null ? '' : String(value);
  }

  function setReceiptStatus(key, undo, ...args) {
    state.status = { key, args, undo: undo || null };
    renderStatus();
  }

  function pushUndo(action) {
    if (!action) return;
    if (action.key) {
      state.undoStack = state.undoStack.filter((item) => item.key !== action.key);
    }
    state.undoStack.push(action);
    if (UNDO_MAX_ENTRIES > 0 && state.undoStack.length > UNDO_MAX_ENTRIES) {
      state.undoStack.splice(0, state.undoStack.length - UNDO_MAX_ENTRIES);
    }
  }

  function undoErrorKey(err) {
    const m = String((err && (err.message || err)) || '');
    if (/OAuth Client ID|client[_ ]?id|not configured|尚未設定|未設定/i.test(m)) return 'undoFailedClientId';
    if (/Resource has been deleted|\b404\b|not found|no longer exists|已不存在/i.test(m)) return 'undoFailedNotFound';
    if (/Missing event identifier|缺少事件識別/i.test(m)) return 'undoFailedMissing';
    return 'undoFailedGeneric';
  }

  function clearSyncHintForError() {
    state.syncHint = { key: '', args: [] };
  }

  function assertApiOk(res, fallback) {
    if (res && res.ok === false) throw new Error(res.error || fallback || 'API error');
    return res;
  }

  function createdEventRef(res, fallbackCalendarId, fallbackAccountId) {
    const rawId = res && (res.eventId || res.id);
    return {
      eventId: rawId ? String(rawId) : '',
      calendarId: (res && (res.calendarId || res.key)) || fallbackCalendarId || '',
      accountId: (res && res.accountId) || fallbackAccountId || ''
    };
  }

  function eventBody(ev) {
    const body = {
      summary: ev.title || '',
      location: ev.location || '',
      description: ev.description || ''
    };
    if (ev.allDay) {
      body.start = { date: String(ev.start).slice(0, 10), dateTime: null, timeZone: null };
      body.end = { date: String(ev.end).slice(0, 10), dateTime: null, timeZone: null };
    } else {
      const tz = DU.localTimeZone();
      body.start = { dateTime: DU.toGoogleDateTime(new Date(ev.start)), timeZone: tz, date: null };
      body.end = { dateTime: DU.toGoogleDateTime(new Date(ev.end)), timeZone: tz, date: null };
    }
    if (Array.isArray(ev.recurrence) && ev.recurrence.length) body.recurrence = ev.recurrence.slice();
    return body;
  }

  async function removeCreatedEvent(ref) {
    if (!ref || !ref.eventId) throw new Error(T.undoMissingEventId || '缺少事件識別，無法復原');
    assertApiOk(await API.remove({ calendarId: ref.calendarId, accountId: ref.accountId, eventId: ref.eventId }), T.undoFailed ? T.undoFailed('') : '');
  }

  async function undoLastChange() {
    if (undoBusy) return;
    const action = state.undoStack[state.undoStack.length - 1];
    if (!action) {
      setStatus('nothingToUndo');
      return;
    }
    undoBusy = true;
    setStatus('undoing');
    try {
      await action.run();
      state.undoStack.pop();
      API.clearRangeCache();
      await refreshEvents();
      const left = state.undoStack.length;
      if (left) setReceiptStatus('undoneMore', state.undoStack[left - 1], left);
      else setStatus('undone');
    } catch (err) {
      console.error('[undo] failed', err);
      if (err && err.stack) console.error(err.stack);
      const key = undoErrorKey(err);
      clearSyncHintForError();
      if (key === 'undoFailedNotFound') {
        const idx = state.undoStack.lastIndexOf(action);
        if (idx >= 0) state.undoStack.splice(idx, 1);
        API.clearRangeCache();
        try {
          await refreshEvents();
        } catch (refreshErr) {
          console.error('[undo] refresh after missing event failed', refreshErr);
        }
        clearSyncHintForError();
        const left = state.undoStack.length;
        if (left) setReceiptStatus('undoFailedNotFoundMore', state.undoStack[left - 1], left);
        else setStatus('undoFailedNotFound');
      } else {
        setReceiptStatus(key, action);
      }
    } finally {
      undoBusy = false;
      renderStatus();
    }
  }

  function renderStatus() {
    const undo = state.status && state.status.undo;
    if (els.statusText) els.statusText.textContent = statusTextOf(state.status);
    if (els.syncHint) els.syncHint.textContent = statusTextOf(state.syncHint);
    if (els.statusUndo) {
      els.statusUndo.hidden = !undo;
      els.statusUndo.disabled = undoBusy || !undo;
      if (undo) {
        els.statusUndo.textContent = `↺ [${T.undo || '復原'}]`;
        els.statusUndo.title = T.undoTip || '';
      }
    }
    if (els.statusSep) {
      els.statusSep.hidden = !undo || !(els.syncHint && els.syncHint.textContent);
    }
  }

  async function copyStatusText() {
    const text = [els.statusText && els.statusText.textContent, els.syncHint && els.syncHint.textContent]
      .filter((x) => x && String(x).trim())
      .join(' · ');
    if (!text) return;
    let ok = false;
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(text);
        ok = true;
      }
    } catch {}
    if (!ok) {
      try {
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        ok = document.execCommand('copy');
        document.body.removeChild(ta);
      } catch {}
    }
    if (ok && els.statusCopied) {
      els.statusCopied.hidden = false;
      clearTimeout(copyStatusText._timer);
      copyStatusText._timer = setTimeout(() => { els.statusCopied.hidden = true; }, 1200);
    }
  }

  function applySettings() {
    const v = state.settings.view;
    const a = state.settings.appearance;
    const theme = a.theme === 'light' ? 'light' : 'dark';
    document.documentElement.dataset.theme = theme;
    document.documentElement.style.setProperty('--scale', String(v.scale || 1));
    document.documentElement.style.setProperty('--event-font', `${v.eventFont || 12}px`);
    document.documentElement.style.setProperty('--ui-font', `${v.uiFont || 13}px`);
    document.documentElement.style.setProperty('--title-font', `${v.titleFont || 15}px`);
    document.documentElement.style.setProperty('--toolbar-font', `${v.toolbarFont || 12}px`);
    document.documentElement.style.setProperty('--settings-font', `${v.settingsFont || 15}px`);
    document.documentElement.style.setProperty('--editor-font', `${v.settingsFont || 15}px`);
    document.documentElement.style.setProperty('--today-bg', v.todayBg || (theme === 'light' ? '#e3edf9' : '#2b2b2b'));
    document.documentElement.style.setProperty('--today-color', v.todayColor || (theme === 'light' ? '#2f6fb0' : '#5b9dd9'));
    document.getElementById('app').classList.toggle('today-off', v.highlightToday === false);
    els.btnTime.classList.toggle('on', Boolean(v.showTime));
    els.btnMode.innerHTML = ICONS.svg(v.mode === 'week' ? 'grid' : 'calendar');
    if (els.btnWeektop) els.btnWeektop.classList.toggle('on', Boolean(state.weekTop));
    els.btnPin.classList.toggle('on', Boolean(state.settings.alwaysOnTop));
    document.getElementById('app').classList.toggle('locked', Boolean(a.locked));
    document.documentElement.style.setProperty('--edge-cue-color', a.edgeCueColor || '#5b9dd9');
    document.documentElement.style.setProperty('--edge-cue-opacity', String(a.edgeCueOpacity == null ? 0.85 : a.edgeCueOpacity));
    const sw = document.getElementById('search-wrap');
    if (sw) sw.hidden = v.showSearch === false;
  }

  function visibleDays() {
    const v = state.settings.view;
    if (v.mode === 'week') return { days: DU.weekDays(state.cursor, v.weekStartsOn), rows: 1 };
    /* weeksMode=auto 時依當月實際跨越的週數自動決定列數 */
    let rows = v.weeks || 5;
    if (v.weeksMode === 'auto' || v.weeksMode === undefined) {
      const first = new Date(state.cursor.getFullYear(), state.cursor.getMonth(), 1);
      const offset = (first.getDay() - (v.weekStartsOn || 0) + 7) % 7;
      const daysInMonth = new Date(state.cursor.getFullYear(), state.cursor.getMonth() + 1, 0).getDate();
      rows = Math.ceil((offset + daysInMonth) / 7);
      rows = Math.max(4, Math.min(6, rows));
    }
    let days = DU.monthGridDays(state.cursor, rows, v.weekStartsOn);

    /* 本週首行：列數維持設定值不變，從今天所在那一週開始往後排，
       不足的週由下個月日期補滿，不必翻頁就能看到接下來幾週的行程 */
    if (state.weekTop) {
      const today = DU.startOfDay(new Date());
      const back = (today.getDay() - (v.weekStartsOn || 0) + 7) % 7;
      const weekStart = DU.addDays(today, -back);
      const list = [];
      for (let i = 0; i < rows * 7; i++) list.push(DU.addDays(weekStart, i));
      days = list;
    }

    return { days, rows };
  }

  function render() {
    const v = state.settings.view;
    const { days, rows } = visibleDays();
    if (els.btnWeektop) els.btnWeektop.classList.toggle('on', Boolean(state.weekTop));

    els.monthLabel.textContent = v.mode === 'week' ? DU.weekTitle(days) : DU.monthTitle(state.cursor);
    /* 週檢視標題較長，允許換行，不再硬擠成一行 */
    els.monthLabel.classList.toggle('wrap', v.mode === 'week');
    V.weekdayRow(els.weekdayRow, v.weekStartsOn, v.showWeekNumbers, v.mode, days);

    const index = API.buildIndex(API.store.events);
    /* 可顯示條數按實際行高計算：每條為字級×1.45 行高＋上下各 1 像素內距，日期列佔 23 像素 */
    const lineHeight = (v.eventFont || 12) * 1.45 + 2;
    const cellHeight = els.grid.clientHeight / rows;
    const maxEventsPerCell = Math.max(1, Math.floor((cellHeight - 23) / lineHeight));

    V.render({
      gridEl: els.grid,
      days,
      monthRef: state.cursor,
      index,
      settings: state.settings,
      selectedKey: state.selectedKey,
      maxEventsPerCell,
      handlers: {
        onCellClick: handleCellClick,
        onEventClick: handleEventClick,
        onEventDrop: handleEventDrop,
        onMoreClick: handleMore,
        onWeekClick: handleWeekClick
      }
    });

    renderSearchResults();
  }

  async function refreshEvents() {
    if (!API.store.connected) {
      API.store.events = [];
      render();
      return;
    }
    const { days } = visibleDays();
    setStatus('statusSyncing');
    try {
      await API.loadEvents(days);
      render();
      const errs = Array.isArray(API.store.icsErrors) ? API.store.icsErrors : [];
      if (API.store.sourceType === 'ics' && errs.length) {
        setStatus('statusSyncedWithErrors', API.store.events.length, errs.length);
        setSyncHintText(errs.map((e) => e.message).join('；'));
      } else {
        setStatus('statusSynced', API.store.events.length);
        setSyncHint(API.store.sourceType === 'ics' ? 'icsSynced' : 'googleSynced');
      }
    } catch (err) {
      setStatus('statusSyncFailed', String(err.message || err));
    }
  }

  /* --------------------------- 互動 --------------------------- */
  function showClickError(where, err) {
    const msg = `[${where}] ${(err && (err.stack || err.message)) || err}`;
    console.error(msg);
    try { setStatusText(msg); } catch { /* ignore */ }
    try {
      const root = document.getElementById('modal-root');
      if (!root) return;
      const mask = document.createElement('div');
      mask.className = 'modal-mask';
      mask.style.cssText = 'z-index:9999;display:flex;align-items:flex-end;justify-content:center;padding:16px;background:rgba(0,0,0,.35)';
      const box = document.createElement('div');
      box.className = 'modal';
      box.style.cssText = 'max-width:760px;width:100%;white-space:pre-wrap;word-break:break-all;font-size:12px;line-height:1.5';
      box.textContent = msg;
      mask.appendChild(box);
      mask.addEventListener('mousedown', (e) => { if (e.target === mask) mask.remove(); });
      root.appendChild(mask);
    } catch { /* ignore */ }
  }

  function handleCellClick(dateKey) {
    try {
      state.selectedKey = dateKey;
      render();
      openEditorForDate(dateKey);
    } catch (err) {
      showClickError('handleCellClick', err);
    }
  }

  async function openEditorForDate(dateKey) {
    try {
      if (window.api.win.armModal) window.api.win.armModal();
      if (API.store.sourceType === 'local' && !API.store.localConfigured) {
        setStatus('selectLocalFolder');
        return;
      }
      const calendars = await currentCalendars();
      ED.openEvent({
        mode: 'create',
        calendars,
        defaults: { startDate: dateKey, endDate: dateKey, startTime: '09:00', endTime: '10:00' },
        onDone: async (result) => {
          if (!result) return;
          if (result.action === 'save') await doCreate(result);
        }
      });
    } catch (err) {
      showClickError('openEditorForDate', err);
    }
  }

  async function handleEventClick(ev) {
    try {
      state.selectedKey = String(ev.start).slice(0, 10);
      const readOnly = ev.sourceType === 'ics';
      const calendars = readOnly
        ? [{ id: 'ics', key: 'ics', name: T.icsSubscription, writable: false }]
        : await currentCalendars();
      ED.openEvent({
        mode: 'edit',
        event: ev,
        calendars,
        readOnly,
        onDone: async (result) => {
          if (!result) return;
          if (result.action === 'delete') await doDelete(ev);
          else if (result.action === 'save') {
            if (result.mode === 'create') await doCreate(result, result.fromCopy ? 'copiedEvent' : 'created');
            else await doUpdate(ev, result.body);
          }
        }
      });
    } catch (err) {
      showClickError('handleEventClick', err);
    }
  }

  async function currentCalendars() {
    const base = (API.store.calendars && API.store.calendars.length) ? API.store.calendars.slice() : [];
    if (API.store.sourceType === 'local') {
      return API.store.localConfigured
        ? [{ id: 'local', key: 'local', name: T.localCalendar, writable: true }]
        : [];
    }
    if (API.store.sourceType === 'ics') {
      return [{ id: 'ics', key: 'ics', name: T.icsSubscription || 'ICS 訂閱', writable: false }];
    }
    return base.length ? base : [{ id: 'primary', key: 'primary', name: T.primaryCalendar, writable: true }];
  }

  async function doCreate(result, statusKey = 'created') {
    try {
      const calendarId = result.value ? result.value.calendarId : result.values.calendarId;
      const accountId = result.value ? result.value.accountId : result.values.accountId;
      const res = assertApiOk(await API.create({
        calendarId,
        accountId,
        event: result.body
      }), T.createFailed ? T.createFailed('') : '');
      API.clearRangeCache();
      await refreshEvents();
      const title = String((result.body && result.body.summary) || T.untitledEvent || '');
      const ref = createdEventRef(res, calendarId, accountId);
      if (ref.eventId) {
        const action = { key: `event:${calendarId}:${ref.eventId}`, run: () => removeCreatedEvent(ref) };
        pushUndo(action);
        setReceiptStatus(statusKey === 'copiedEvent' ? 'copyReceipt' : 'createdReceipt', action, title);
      } else {
        setStatus(statusKey === 'copiedEvent' ? 'copyNoUndo' : 'createNoUndo', title);
      }
      return { ok: true };
    } catch (err) {
      const m = String(err.message || err);
      setStatus(/writer access|forbidden/i.test(m)
        ? 'createFailedReadonly'
        : 'createFailed', m);
      return { ok: false, error: m };
    }
  }

  async function doUpdate(ev, body) {
    try {
      const calendarId = ev.key || ev.calendarId;
      const targetId = ev.recurringEventId || ev.id;
      const before = ev.recurringEventId
        ? await API.getOne({ calendarId, accountId: ev.accountId, eventId: ev.recurringEventId })
        : ev;
      assertApiOk(await API.update({ calendarId, accountId: ev.accountId, eventId: targetId, patch: body }), T.saveFailed ? T.saveFailed('') : '');
      API.clearRangeCache();
      await refreshEvents();
      const action = { key: `event:${calendarId}:${targetId}`, run: async () => assertApiOk(await API.update({ calendarId, accountId: ev.accountId, eventId: targetId, patch: eventBody(before) }), T.saveFailed ? T.saveFailed('') : '') };
      pushUndo(action);
      setReceiptStatus('updatedReceipt', action, String((body && body.summary) || before.title || T.untitledEvent || ''));
    } catch (err) {
      setStatus('saveFailed', String(err.message || err));
    }
  }

  async function doDelete(ev) {
    try {
      const calendarId = ev.key || ev.calendarId;
      const targetId = ev.recurringEventId || ev.id;
      const before = ev.recurringEventId
        ? await API.getOne({ calendarId, accountId: ev.accountId, eventId: ev.recurringEventId })
        : ev;
      assertApiOk(await API.remove({ calendarId, accountId: ev.accountId, eventId: targetId }), T.deleteFailed ? T.deleteFailed('') : '');
      API.clearRangeCache();
      await refreshEvents();
      const action = { key: `event:${calendarId}:${targetId}`, run: async () => assertApiOk(await API.create({ calendarId, accountId: ev.accountId, event: eventBody(before) }), T.createFailed ? T.createFailed('') : '') };
      pushUndo(action);
      setReceiptStatus('deletedReceipt', action, String(before.title || ev.title || T.untitledEvent || ''));
    } catch (err) {
      setStatus('deleteFailed', String(err.message || err));
    }
  }

  async function handleEventDrop(payload, targetKey, options = {}) {
    const ev = API.store.events.find((e) => e.id === payload.id);
    if (!ev) return;
    if (options.copy) {
      const cal = (API.store.calendars || []).find((c) => (c.key || c.id) === (ev.key || ev.calendarId));
      if (cal && cal.writable === false) {
        setStatus('copyUnsupported');
        return;
      }
    }
    if (ev.sourceType === 'ics') {
      if (options.copy) setStatus('copyUnsupported');
      return;
    }
    const oldStart = DU.toDate(ev.start, ev.allDay);
    const delta = DU.daysBetween(oldStart, DU.parseYmd(targetKey));
    if (!delta) return;

    const calendarId = ev.key || ev.calendarId;
    const title = String(ev.title || T.untitledEvent || '');
    try {
      if (options.copy) {
        const res = await copyEvent(ev, delta);
        API.clearRangeCache();
        await refreshEvents();
        const ref = createdEventRef(res, calendarId, ev.accountId);
        if (ref.eventId) {
          const action = { key: `event:${ref.calendarId}:${ref.eventId}`, run: () => removeCreatedEvent(ref) };
          pushUndo(action);
          setReceiptStatus(ev.recurringEventId ? 'copyRecurringReceipt' : 'copyReceipt', action, title, targetKey);
        } else {
          setStatus('copyNoUndo', title);
        }
        return;
      }
      if (ev.recurringEventId) {
        const answer = await window.api.ui.confirm(T.confirmMoveInstance, {
          okText: T.confirm || '確認',
          cancelText: T.cancel || '取消'
        });
        if (!answer.ok) return;
        const moved = await moveSingleInstance(ev, delta);
        API.clearRangeCache();
        await refreshEvents();
        const ref = createdEventRef(moved && moved.created, calendarId, ev.accountId);
        if (ref.eventId) {
          const action = {
            key: `event:${calendarId}:${ev.recurringEventId}`,
            run: async () => {
              await removeCreatedEvent(ref);
              assertApiOk(await API.update({
                calendarId,
                accountId: ev.accountId,
                eventId: ev.recurringEventId,
                patch: { recurrence: moved.originalRecurrence }
              }), T.saveFailed ? T.saveFailed('') : '');
            }
          };
          pushUndo(action);
          setReceiptStatus('moveReceipt', action, title, targetKey);
        } else {
          setStatus('moveNoUndo', title, targetKey);
        }
        return;
      }
      await moveWholeEvent(ev, delta);
      API.clearRangeCache();
      await refreshEvents();
      const action = { key: `event:${calendarId}:${ev.id}`, run: async () => assertApiOk(await API.update({ calendarId, accountId: ev.accountId, eventId: ev.id, patch: eventBody(ev) }), T.saveFailed ? T.saveFailed('') : '') };
      pushUndo(action);
      setReceiptStatus('moveReceipt', action, title, targetKey);
    } catch (err) {
      setStatus('saveFailed', String(err.message || err));
    }
  }

  async function moveWholeEvent(ev, delta) {
    const patch = {};
    if (ev.allDay) {
      patch.start = { date: DU.ymd(DU.addDays(DU.parseYmd(ev.start), delta)), dateTime: null, timeZone: null };
      patch.end = { date: DU.ymd(DU.addDays(DU.parseYmd(ev.end), delta)), dateTime: null, timeZone: null };
    } else {
      patch.start = { dateTime: DU.toGoogleDateTime(DU.addDays(new Date(ev.start), delta)), timeZone: DU.localTimeZone(), date: null };
      patch.end = { dateTime: DU.toGoogleDateTime(DU.addDays(new Date(ev.end), delta)), timeZone: DU.localTimeZone(), date: null };
    }
    assertApiOk(await API.update({ calendarId: ev.key || ev.calendarId, accountId: ev.accountId, eventId: ev.id, patch }), T.saveFailed ? T.saveFailed('') : '');
  }

  async function moveSingleInstance(ev, delta) {
    const series = await API.getOne({ calendarId: ev.key || ev.calendarId, accountId: ev.accountId, eventId: ev.recurringEventId });
    const recurrence = Array.isArray(series.recurrence) ? series.recurrence.slice() : [];
    const originalRecurrence = recurrence.slice();
    const base = DU.toDate(ev.start, ev.allDay);
    const ymd = DU.ymd(base).replace(/-/g, '');
    const exdate = ev.allDay
      ? `EXDATE;VALUE=DATE:${ymd}`
      : `EXDATE:${ymd}T${DU.hm(base).replace(':', '')}00`;
    if (!recurrence.includes(exdate)) recurrence.push(exdate);
    assertApiOk(await API.update({ calendarId: ev.key || ev.calendarId, accountId: ev.accountId, eventId: ev.recurringEventId, patch: { recurrence } }), T.saveFailed ? T.saveFailed('') : '');

    const body = { summary: ev.title, location: ev.location, description: ev.description };
    if (ev.allDay) {
      body.start = { date: DU.ymd(DU.addDays(base, delta)) };
      body.end = { date: DU.ymd(DU.addDays(DU.parseYmd(ev.end), delta)) };
    } else {
      body.start = { dateTime: DU.toGoogleDateTime(DU.addDays(new Date(ev.start), delta)), timeZone: DU.localTimeZone() };
      body.end = { dateTime: DU.toGoogleDateTime(DU.addDays(new Date(ev.end), delta)), timeZone: DU.localTimeZone() };
    }
    const created = assertApiOk(await API.create({ calendarId: ev.key || ev.calendarId, accountId: ev.accountId, event: body }), T.createFailed ? T.createFailed('') : '');
    return { created, originalRecurrence };
  }

  async function copyEvent(ev, delta) {
    const body = { summary: ev.title, location: ev.location, description: ev.description };
    if (ev.reminders) body.reminders = ev.reminders;
    if (ev.allDay) {
      body.start = { date: DU.ymd(DU.addDays(DU.parseYmd(ev.start), delta)), dateTime: null, timeZone: null };
      body.end = { date: DU.ymd(DU.addDays(DU.parseYmd(ev.end), delta)), dateTime: null, timeZone: null };
    } else {
      body.start = { dateTime: DU.toGoogleDateTime(DU.addDays(new Date(ev.start), delta)), timeZone: DU.localTimeZone(), date: null };
      body.end = { dateTime: DU.toGoogleDateTime(DU.addDays(new Date(ev.end), delta)), timeZone: DU.localTimeZone(), date: null };
    }
    return assertApiOk(await API.create({ calendarId: ev.key || ev.calendarId, accountId: ev.accountId, event: body }), T.createFailed ? T.createFailed('') : '');
  }

  function handleMore(rest) {
    const names = rest.map((e) => {
      const s = DU.toDate(e.start, e.allDay);
      return `· ${e.allDay ? T.allDay : DU.hm(s)} ${e.title}`;
    }).join('\n');
    window.api.ui.alert(T.moreEventsAlert(rest.length, names), {
      okText: T.close || '關閉'
    }).catch(() => {});
  }

  async function handleWeekClick(day) {
    state.settings = await window.api.settings.save({ view: { mode: 'week' } });
    state.cursor = new Date(day);
    applySettings();
    await refreshEvents();
  }

  /* --------------------------- 搜尋 --------------------------- */
  async function runSearch() {
    const kw = state.searchKw.trim();
    if (!kw) {
      els.searchPanel.hidden = true;
      els.searchResults.innerHTML = '';
      return;
    }
    els.searchPanel.hidden = false;
    els.searchResults.innerHTML = `<div class="sr-empty">${T.searching}</div>`;

    if (!API.store.connected) {
      els.searchResults.innerHTML = `<div class="sr-empty">${T.notConnectedGoogle}</div>`;
      return;
    }

    try {
      const { days } = visibleDays();
      const res = await API.searchEvents(kw, state.searchRange, days);
      state.searchHits = res.hits;
      state.searchLoaded = res.loaded;
      renderSearchResults();
    } catch (err) {
      els.searchResults.innerHTML = `<div class="sr-empty">${T.searchFailedPrefix}${escapeHtml(String(err.message || err))}</div>`;
    }
  }

  function escapeHtml(s) {
    return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }

  function renderSearchResults() {
    const kw = state.searchKw.trim();
    if (!kw) {
      els.searchPanel.hidden = true;
      return;
    }
    els.searchPanel.hidden = false;
    els.searchRangeLabel.textContent = RANGE_LABELS[state.searchRange] || T.rangeCurrent;
    els.searchTitle.textContent = `${T.searchResults}（${state.searchHits.length}）`;

    els.searchResults.innerHTML = '';
    if (!state.searchHits.length) {
      const d = document.createElement('div');
      d.className = 'sr-empty';
      d.textContent = T.searchEmpty(kw);
      els.searchResults.appendChild(d);
    } else {
      let lastGroup = '';
      state.searchHits.slice(0, 200).forEach((ev) => {
        const start = DU.toDate(ev.start, ev.allDay);
        const group = `${start.getFullYear()}/${start.getMonth() + 1}`;
        if (group !== lastGroup) {
          lastGroup = group;
          const g = document.createElement('div');
          g.className = 'sr-group';
          g.textContent = group;
          els.searchResults.appendChild(g);
        }
        const item = document.createElement('div');
        item.className = 'sr-item';
        const dateEl = document.createElement('span');
        dateEl.className = 'sr-date';
        dateEl.textContent = `${start.getMonth() + 1}/${start.getDate()} ${ev.allDay ? T.allDay : DU.hm(start)}`;
        const titleEl = document.createElement('span');
        titleEl.className = 'sr-title';
        titleEl.textContent = ev.title;
        item.append(dateEl, titleEl);
        item.addEventListener('click', () => {
          state.cursor = new Date(start.getFullYear(), start.getMonth(), 1);
          state.selectedKey = DU.ymd(start);
          refreshEvents().then(() => highlightEvent(ev.id));
        });
        els.searchResults.appendChild(item);
      });
    }

    if (state.searchRange !== 'all') {
      const more = document.createElement('button');
      more.className = 'sr-more-btn';
      more.textContent = `${T.searchExpand} ${T.searchScanned(state.searchLoaded)}`;
      more.addEventListener('click', () => {
        const order = ['current', 'prevMonth', 'halfYear', 'thisYear', 'threeYears', 'all'];
        const idx = order.indexOf(state.searchRange);
        state.searchRange = order[Math.min(idx + 1, order.length - 1)];
        runSearch();
      });
      els.searchResults.appendChild(more);
    }
  }

  function highlightEvent(id) {
    requestAnimationFrame(() => {
      const node = els.grid.querySelector(`.ev[data-id="${CSS.escape(id)}"]`);
      if (node) {
        node.classList.add('pulse');
        node.scrollIntoView({ block: 'center' });
      }
    });
  }

  /* --------------------------- 提示浮層 --------------------------- */
  /* 原生 title 的提示框位置無法控制，會蓋住日期表頭，改用自繪浮層 */
  function initTips() {
    let tip = null;
    const hide = () => {
      if (tip) { tip.remove(); tip = null; }
    };

    const show = (el, text) => {
      hide();
      if (!text) return;
      tip = document.createElement('div');
      tip.className = 'ui-tip';
      tip.textContent = text;
      document.body.appendChild(tip);

      const r = el.getBoundingClientRect();
      const tr = tip.getBoundingClientRect();
      let left;
      let top;
      if (r.top < 70) {
        /* 頂欄按鈕：放到按鈕左側，避免壓住星期列 */
        top = Math.round(r.top + (r.height - tr.height) / 2);
        left = Math.round(r.left - tr.width - 6);
        if (left < 6) left = Math.round(Math.min(r.right + 6, window.innerWidth - tr.width - 6));
      } else {
        left = Math.round(Math.min(Math.max(6, r.left + (r.width - tr.width) / 2), window.innerWidth - tr.width - 6));
        top = Math.round(r.bottom + 6);
        if (top + tr.height > window.innerHeight - 6) top = Math.round(r.top - tr.height - 6);
      }
      tip.style.left = `${left}px`;
      tip.style.top = `${top}px`;
    };

    const bind = (el) => {
      if (el.dataset.tipBound) return;
      el.dataset.tipBound = '1';
      el.addEventListener('mouseenter', () => show(el, el.dataset.tip));
      el.addEventListener('mouseleave', hide);
      el.addEventListener('click', hide);
    };

    state._hideTips = hide;
    document.querySelectorAll('[data-tip]').forEach(bind);
    state._bindTips = () => document.querySelectorAll('[data-tip]').forEach(bind);
  }

  /* --------------------------- 綁定 --------------------------- */
  function isSettingsModalOpen() {
    const settings = window.CW && window.CW.settings;
    if (settings && typeof settings.isOpen === 'function' && settings.isOpen()) return true;
    return Boolean(document.querySelector('.modal.settings'));
  }

  function bindUI() {
    /* 将 Ctrl/Alt 状态同步给主进程，边缘轮询据此判断修饰键条件 */
    let lastMods = { ctrl: null, alt: null };
    const reportModifiers = (e) => {
      const ctrl = Boolean(e.ctrlKey);
      const alt = Boolean(e.altKey);
      if (ctrl === lastMods.ctrl && alt === lastMods.alt) return;
      lastMods = { ctrl, alt };
      if (window.api.win.setModifiers) window.api.win.setModifiers({ ctrl, alt });
    };
    window.addEventListener('keydown', reportModifiers, true);
    window.addEventListener('keyup', reportModifiers, true);
    window.addEventListener('mousemove', reportModifiers, true);
    window.addEventListener('blur', () => {
      lastMods = { ctrl: false, alt: false };
      if (window.api.win.setModifiers) window.api.win.setModifiers({ ctrl: false, alt: false });
    });

    els.btnPrev.addEventListener('click', () => shift(-1));
    els.btnNext.addEventListener('click', () => shift(1));
    els.btnToday.addEventListener('click', () => {
      state.cursor = new Date();
      state.selectedKey = DU.ymd(new Date());
      state.weekTop = false;
      refreshEvents();
    });

    els.btnMode.addEventListener('click', async () => {
      const next = state.settings.view.mode === 'week' ? 'month' : 'week';
      state.settings = await window.api.settings.save({ view: { mode: next } });
      applySettings();
      await refreshEvents();
    });

    els.btnTime.addEventListener('click', async () => {
      state.settings = await window.api.settings.save({
        view: { showTime: !state.settings.view.showTime }
      });
      applySettings();
      render();
    });

    els.btnPin.addEventListener('click', async () => {
      const on = await window.api.win.alwaysOnTop(!state.settings.alwaysOnTop);
      state.settings = await window.api.settings.get();
      applySettings();
      els.btnPin.classList.toggle('on', on);
    });
    if (window.api.onPinState) {
      window.api.onPinState((on) => {
        state.settings.alwaysOnTop = Boolean(on);
        els.btnPin.classList.toggle('on', Boolean(on));
      });
    }

    els.btnSettings.addEventListener('click', () => openSettings());
    els.btnClose.addEventListener('click', () => window.api.win.close());
    els.btnWeektop.addEventListener('click', () => {
      state.weekTop = !state.weekTop;
      /* 範圍變了要重新抓行程，不能只重畫 */
      refreshEvents();
    });
    els.btnAdd.addEventListener('click', () => openEditorForDate(DU.ymd(state.cursor)));

    els.monthLabel.addEventListener('click', () => {
      PK.monthYearPicker(els.monthLabel, state.cursor,
        (d) => { state.cursor = d; state.weekTop = false; refreshEvents(); },
        () => { state.cursor = new Date(); state.selectedKey = DU.ymd(new Date()); state.weekTop = false; refreshEvents(); });
    });

    els.btnClip.addEventListener('click', openImport);
    els.btnRefresh.addEventListener('click', async () => {
      try {
        setStatus('statusSyncing');
        API.clearRangeCache();
        await API.loadCalendars();
        await refreshEvents();
        setStatus('refreshed', API.store.events.length);
      } catch (err) {
        setStatus('statusSyncFailed', String(err.message || err));
      }
    });

    /* 滑鼠滾輪在行事曆上：上下滾動即前後翻月（週檢視翻週） */
    const gridWrap = document.getElementById('grid');
    if (gridWrap) {
      let wheelAt = 0;
      gridWrap.addEventListener('wheel', (ev) => {
        if (isSettingsModalOpen()) return;
        if (ev.ctrlKey || ev.altKey || ev.metaKey) return;
        const step = Math.abs(ev.deltaY) >= Math.abs(ev.deltaX) ? ev.deltaY : ev.deltaX;
        if (Math.abs(step) < 8) return;
        ev.preventDefault();
        const now = Date.now();
        if (now < wheelAt) return;
        wheelAt = now + 240;
        shift(step > 0 ? 1 : -1);
      }, { passive: false });
    }

    els.search.addEventListener('input', () => {
      state.searchKw = els.search.value;
      els.searchClear.hidden = !state.searchKw;
      runSearch();
    });
    els.searchClear.addEventListener('click', () => {
      els.search.value = '';
      state.searchKw = '';
      els.searchClear.hidden = true;
      els.searchPanel.hidden = true;
      els.searchResults.innerHTML = '';
    });

    els.searchRangeBtn.addEventListener('click', () => {
      PK.select(els.searchRangeBtn,
        Object.entries(RANGE_LABELS).map(([v, l]) => ({ value: v, label: l })),
        state.searchRange,
        (v) => { state.searchRange = v; runSearch(); });
    });

    /* 點在浮層以外的任何地方，都先清掉殘留浮層，避免懸停判斷漏掉關不掉 */
    document.addEventListener('mousedown', (e) => {
      const t = e.target;
      if (t && t.closest && t.closest('.popover')) return;
      if (t && t.closest && t.closest('button')) return;
      if (V.closePopovers) V.closePopovers();
    }, true);

    /* 滑鼠移入變不透明；移出延遲恢復，避免在區塊之間移動時閃爍 */
    let hoverLeaveTimer = null;
    let hoverDwellTimer = null;
    let hoverInside = false;
    document.documentElement.addEventListener('mouseenter', (ev) => {
      clearTimeout(hoverLeaveTimer);
      hoverInside = true;
      const a = state.settings.appearance || {};
      if (a.revealMode !== 'hover') return;
      const mods = { ctrl: Boolean(ev.ctrlKey), alt: Boolean(ev.altKey) };
      const dwell = Math.max(0, Number(a.edgeDwellMs) || 0);
      clearTimeout(hoverDwellTimer);
      if (dwell > 0) {
        hoverDwellTimer = setTimeout(() => {
          if (hoverInside) window.api.win.reveal(true, mods);
        }, dwell);
      } else {
        window.api.win.reveal(true, mods);
      }
    });
    document.documentElement.addEventListener('mouseleave', () => {
      hoverInside = false;
      clearTimeout(hoverDwellTimer);
      clearTimeout(hoverLeaveTimer);
      const a = (state.settings && state.settings.appearance) || {};
      hoverLeaveTimer = setTimeout(() => {
        /* none 模式不在这里直接降层，交给主进程按游标位置统一收敛，避免抖动。 */
        if (a.revealMode === 'hover') {
          window.api.win.reveal(false);
          return;
        }
        if (a.revealMode === 'none'
            && !(state.settings && state.settings.alwaysOnTop)
            && window.api.win.pointerLeave) {
          window.api.win.pointerLeave();
        }
      }, 260);
    });

    bindResizeHandles();

    window.addEventListener('resize', () => {
      clearTimeout(state._rt);
      state._rt = setTimeout(render, 120);
    });

    if (window.api.win.onEdgeCue) {
      window.api.win.onEdgeCue((payload) => {
        const cue = document.getElementById('edge-cue');
        if (!cue) return;
        cue.dataset.zone = (payload && payload.zone) || '';
        const size = Math.max(4, Math.min(24, Number(payload && payload.size) || 8));
        cue.style.setProperty('--edge-cue-size', `${size}px`);
        cue.classList.toggle('on', Boolean(payload && payload.on));
      });
    }

    window.api.onOpenSettings(() => openSettings());
    window.api.onOpenNewEvent(() => openEditorForDate(DU.ymd(new Date())));
    window.api.onOpenImport(() => openImport());
    if (window.api.onOpenView) {
      window.api.onOpenView(async (view) => {
        if (view !== 'week' && view !== 'month') return;
        state.settings = await window.api.settings.save({ view: { mode: view } });
        applySettings();
        await refreshEvents();
      });
    }
    if (window.api.onFocusSearch) {
      window.api.onFocusSearch(() => {
        if (els.search) { els.search.focus(); els.search.select(); }
      });
    }
    window.api.onOpenEditor((payload) => {
      if (!payload || !payload.eventId) return;
      const ev = API.store.events.find((e) => e.id === payload.eventId);
      if (ev) handleEventClick(ev);
    });

    /* 一般热键：只在日历窗口取得焦点时生效 */
    window.addEventListener('keydown', (e) => {
      /* 設定 modal 開啟時，方向鍵與快捷鍵完全交給設定頁處理 */
      if (isSettingsModalOpen()) return;
      const focused = e.target;
      if (focused && focused.closest && focused.closest('.modal, .popover, .confirm-mask, input, textarea, select, [contenteditable="true"]')) return;
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && String(e.key).toLowerCase() === 'z') {
        if (undoBusy || state.undoStack.length) {
          e.preventDefault();
          if (!undoBusy) undoLastChange();
        }
        return;
      }
      if (e.key === 'Escape' || e.key === 'Esc') {
        if (document.querySelector('.modal, .popover, .confirm-mask')) return;
        if (state.settings.appearance.escUnpin === false) return;
        if (state.settings.alwaysOnTop) {
          window.api.win.alwaysOnTop(false).then((on) => {
            state.settings.alwaysOnTop = Boolean(on);
            applySettings();
          });
        }
        return;
      }
      /* 次級視窗（設定、編輯、匯入、確認框、次級選單）開啟時，方向鍵不穿透到背景行事曆 */
      if (document.querySelector('.modal-mask, .popover')) return;
      if (e.target && e.target.closest && e.target.closest('input, textarea, select, [contenteditable="true"]')) return;
      /* 行事曆取得焦點時，方向鍵可前後翻月／翻週 */
      if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') { e.preventDefault(); shift(-1); return; }
      if (e.key === 'ArrowRight' || e.key === 'ArrowDown') { e.preventDefault(); shift(1); return; }
      if (e.key === 'PageUp') { e.preventDefault(); shift(-1); return; }
      if (e.key === 'PageDown') { e.preventDefault(); shift(1); return; }
      const local = state.settings.hotkeyLocal || {};
      if (matchesAccel(e, local.localNewEvent)) { e.preventDefault(); openEditorForDate(DU.ymd(new Date())); return; }
      if (matchesAccel(e, local.localImportClipboard)) { e.preventDefault(); openImport(); return; }
      if (matchesAccel(e, local.localSearch)) {
        e.preventDefault();
        if (els.search) { els.search.focus(); els.search.select(); }
        return;
      }
      if (matchesAccel(e, local.localBubble)) {
        e.preventDefault();
        const n = API.store.events.filter((x) => String(x.start).slice(0, 10) === DU.ymd(new Date())).length;
        setStatus('todayEvents', n);
      }
    }, true);
  }

  /* 比对键盘事件与 Electron accelerator（例如 CommandOrControl+Alt+N） */
  function matchesAccel(e, accel) {
    if (!accel || typeof accel !== 'string') return false;
    const parts = accel.split('+').map((x) => x.trim()).filter(Boolean);
    if (!parts.length) return false;
    const rawKey = parts[parts.length - 1];
    const mods = parts.slice(0, -1).map((m) => m.toLowerCase());
    const needCtrl = mods.includes('commandorcontrol') || mods.includes('control') || mods.includes('ctrl');
    const needAlt = mods.includes('alt');
    const needShift = mods.includes('shift');
    const needMeta = mods.includes('super') || mods.includes('meta');
    if (Boolean(e.ctrlKey) !== needCtrl) return false;
    if (Boolean(e.altKey) !== needAlt) return false;
    if (Boolean(e.shiftKey) !== needShift) return false;
    if (Boolean(e.metaKey) !== needMeta) return false;
    const keyMap = { space: ' ', up: 'arrowup', down: 'arrowdown', left: 'arrowleft', right: 'arrowright', return: 'enter', esc: 'escape' };
    const want = (keyMap[rawKey.toLowerCase()] || rawKey).toLowerCase();
    return String(e.key).toLowerCase() === want;
  }

  function bindResizeHandles() {
    document.querySelectorAll('.rz').forEach((handle) => {
      handle.addEventListener('mousedown', (e) => {
        e.preventDefault();
        e.stopPropagation();
        const dir = handle.dataset.dir;
        const startX = e.screenX;
        const startY = e.screenY;
        const start = { width: window.outerWidth, height: window.outerHeight };
        const origin = window.screenX !== undefined ? { x: window.screenX, y: window.screenY } : null;

        const onMove = (ev) => {
          const dx = ev.screenX - startX;
          const dy = ev.screenY - startY;
          let w = start.width;
          let h = start.height;
          let x = origin ? origin.x : null;
          let y = origin ? origin.y : null;

          if (dir.includes('e')) w = start.width + dx;
          if (dir.includes('s')) h = start.height + dy;
          if (dir.includes('w')) { w = start.width - dx; if (x !== null) x = origin.x + dx; }
          if (dir.includes('n')) { h = start.height - dy; if (y !== null) y = origin.y + dy; }

          window.api.win.setBounds({ x, y, width: w, height: h });
        };
        const onUp = () => {
          window.removeEventListener('mousemove', onMove);
          window.removeEventListener('mouseup', onUp);
        };
        window.addEventListener('mousemove', onMove);
        window.addEventListener('mouseup', onUp);
      });
    });
  }

  function shift(dir) {
    const v = state.settings.view;
    if (v.mode === 'week') state.cursor = DU.addDays(state.cursor, 7 * dir);
    else state.cursor = new Date(state.cursor.getFullYear(), state.cursor.getMonth() + dir, 1);
    /* 換到別的月份時，「本週首行」自動失效 */
    state.weekTop = false;
    refreshEvents();
  }

  async function openSettings() {
    if (V.closePopovers) V.closePopovers();
    if (window.api.win.armModal) window.api.win.armModal();
    ED.closeModal();
    window.CW.settings.open({
      onRerender: () => render(),
      onChanged: (s) => { state.settings = s; applySettings(); refreshChromeI18n(); render(); },
      onAuthChanged: async () => {
        await API.refreshStatus();
        await API.loadCalendars();
        await refreshEvents();
      }
    });
  }

  async function openImport() {
    ED.openImport({
      calendars: await currentCalendars(),
      onDone: async (result) => {
        if (!result || result.action !== 'save') return { ok: true };
        return await doCreate(result);
      }
    });
  }

  function refreshToolbarTips() {
    const tips = {
      'btn-today': 'today',
      'btn-prev': 'prevPage',
      'btn-next': 'nextPage',
      'search-clear': 'clear',
      'btn-add': 'newEvent',
      'btn-clip': 'importClipboardShortcut',
      'btn-refresh': 'refreshTooltip',
      'btn-mode': (state.settings && state.settings.view && state.settings.view.mode === 'week') ? 'modeMonth' : 'modeWeek',
      'btn-weektop': 'weekTop',
      'btn-time': 'toggleTime',
      'btn-settings': 'settings',
      'btn-pin': 'pinTop',
      'btn-close': 'close'
    };
    Object.keys(tips).forEach((id) => {
      const el = document.getElementById(id);
      if (!el) return;
      const text = T[tips[id]];
      if (!text) {
        delete el.dataset.tip;
        el.removeAttribute('title');
        el.removeAttribute('aria-label');
        return;
      }
      el.dataset.tip = text;
      el.title = text;
      el.setAttribute('aria-label', text);
    });
  }

  function refreshChromeI18n() {
    if (state._hideTips) state._hideTips();
    document.title = T.appTitle || document.title;
    const searchTitle = document.getElementById('search-title');
    if (searchTitle) searchTitle.textContent = T.searchResults;
    const searchRangeLabel = document.getElementById('search-range-label');
    if (searchRangeLabel) searchRangeLabel.textContent = T.thisMonth;
    const search = document.getElementById('search');
    if (search) search.placeholder = T.searchPlaceholder;
    refreshToolbarTips();
    renderStatus();
  }

  async function boot() {
    els.statusText = $('status-text');
    els.monthLabel = $('month-label');
    els.weekdayRow = $('weekday-row');
    els.grid = $('grid');
    els.searchPanel = $('search-panel');
    els.searchResults = $('search-results');
    els.searchTitle = $('search-title');
    els.searchRangeBtn = $('search-range-btn');
    els.searchRangeLabel = $('search-range-label');
    els.search = $('search');
    els.searchClear = $('search-clear');
    els.btnPrev = $('btn-prev');
    els.btnNext = $('btn-next');
    els.btnToday = $('btn-today');
    els.btnMode = $('btn-mode');
    els.btnTime = $('btn-time');
    els.btnClip = $('btn-clip');
    els.btnRefresh = $('btn-refresh');
    els.syncHint = $('sync-hint');
    els.statusBar = $('statusbar');
    els.statusUndo = document.createElement('button');
    els.statusUndo.type = 'button';
    els.statusUndo.className = 'status-undo';
    els.statusUndo.hidden = true;
    els.statusUndo.addEventListener('click', undoLastChange);
    if (els.statusText) els.statusText.after(els.statusUndo);
    if (els.statusUndo && els.statusUndo.parentNode) {
      els.statusSep = document.createElement('span');
      els.statusSep.className = 'status-sep';
      els.statusSep.textContent = '*';
      els.statusSep.setAttribute('aria-hidden', 'true');
      els.statusSep.hidden = true;
      els.statusUndo.after(els.statusSep);
    }
    if (els.statusBar) {
      els.statusCopied = document.createElement('span');
      els.statusCopied.className = 'hint status-copied';
      els.statusCopied.textContent = T.copied;
      els.statusCopied.hidden = true;
      const btnCopyStatus = document.createElement('button');
      btnCopyStatus.type = 'button';
      btnCopyStatus.className = 'icon-btn tiny status-copy';
      btnCopyStatus.title = T.copyStatusTip;
      btnCopyStatus.setAttribute('aria-label', T.copyStatusTip);
      btnCopyStatus.textContent = '⧉';
      btnCopyStatus.addEventListener('click', copyStatusText);
      els.statusBar.append(btnCopyStatus, els.statusCopied);
    }
    els.btnAdd = $('btn-add');
    els.btnSettings = $('btn-settings');
    els.btnPin = $('btn-pin');
    els.btnWeektop = $('btn-weektop');
    els.btnClose = $('btn-close');

    ICONS.hydrate(document);

    state.settings = await window.api.settings.get();
    if (window.CW.i18n) {
      window.CW.i18n.setLocale(state.settings.appearance.locale || navigator.language);
    }
    state.selectedKey = DU.ymd(new Date());
    applySettings();
    refreshChromeI18n();
    initTips();
    bindUI();
    if (window.api.onTheme) {
      window.api.onTheme((theme) => {
        document.documentElement.dataset.theme = theme === 'light' ? 'light' : 'dark';
        if (state.settings) {
          state.settings.appearance.theme = theme === 'light' ? 'light' : 'dark';
          applySettings();
        }
      });
    }

    if (window.api.onCalendarChanged) {
      window.api.onCalendarChanged(async () => {
        try {
          API.clearRangeCache();
          await API.refreshStatus();
          if (!API.store.connected) {
            API.store.calendars = [];
            API.store.events = [];
            render();
            setStatus('statusNotConnected');
            return;
          }
          await API.loadCalendars();
          await refreshEvents();
        } catch (err) {
          console.error('[calendar] refresh failed', err);
        }
      });
    }

    await API.refreshStatus();
    if (API.store.connected) {
      try { await API.loadCalendars(); } catch (err) { setStatusText(String(err.message || err)); }
      await refreshEvents();
    } else {
      render();
      setStatus('statusNotConnected');
    }
  }

  document.addEventListener('DOMContentLoaded', boot);
})();
