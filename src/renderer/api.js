'use strict';

/* Google Calendar 資料層：快取 + 事件正規化 + 分級搜尋 + 寫入 */
window.CW = window.CW || {};

window.CW.api = (function () {
  const DU = window.CW.dateUtils;

  const store = {
    connected: false,
    clientId: '',
    calendars: [],
    events: [],
    icsErrors: [],
    localDir: '',
    localConfigured: false,
    lastSync: null,
    rangeCache: new Map()   // key -> events
  };

  async function refreshStatus() {
    const st = await window.api.auth.status();
    store.sourceType = (st && st.sourceType) || 'google';
    store.icsConfigured = Boolean(st && st.icsConfigured);
    store.localDir = (st && st.localDir) || '';
    store.localConfigured = Boolean(st && st.localConfigured);
    store.connected = Boolean(st && (st.connected || store.icsConfigured || store.localConfigured));
    store.clientId = (st && st.clientId) || '';
    return st;
  }

  async function loadCalendars() {
    if (store.sourceType === 'local') {
      store.calendars = store.localConfigured
        ? [{ id: 'local', key: 'local', name: '本地日曆', writable: true, selected: true }]
        : [];
      return store.calendars;
    }
    if (store.sourceType === 'ics') {
      store.calendars = [{ id: 'ics', key: 'ics', name: 'ICS 訂閱', writable: false, selected: true }];
      return store.calendars;
    }
    if (!store.connected) return [];
    store.calendars = (await window.api.gcal.calendars()) || [];
    return store.calendars;
  }

  function selectedIds() {
    /* 空陣列就是「全部取消勾選」，不可再 fallback 成全部顯示 */
    return store.calendars.filter((c) => c.selected !== false).map((c) => c.key || c.id);
  }

  /* 渲染前嚴格比對目前來源與勾選集合，排除殘留快取或未訂閱來源 */
  function isEventFromEnabledSource(ev) {
    if (!ev || !ev.sourceType) return true;
    if (ev.sourceType === 'google') {
      const key = ev.key || ev.calendarId;
      return store.calendars.some((c) => (c.key || c.id) === key && c.selected !== false);
    }
    if (ev.sourceType === 'ics') return store.sourceType === 'ics';
    if (ev.sourceType === 'local') return store.sourceType === 'local';
    return true;
  }

  /* 把事件攤成「日期 → 事件陣列」索引 */
  function buildIndex(events) {
    const index = new Map();
    for (const ev of events || []) {
      const start = DU.toDate(ev.start, ev.allDay);
      if (!start) continue;
      let end = DU.toDate(ev.end, ev.allDay);
      if (!end) end = new Date(start);

      let dayCount;
      if (ev.allDay) {
        dayCount = Math.max(1, DU.daysBetween(start, end));
      } else {
        dayCount = Math.max(1, DU.daysBetween(start, end) + 1);
      }
      if (dayCount > 90) dayCount = 90;

      for (let i = 0; i < dayCount; i++) {
        const key = DU.ymd(DU.addDays(start, i));
        if (!index.has(key)) index.set(key, []);
        index.get(key).push(ev);
      }
    }
    for (const arr of index.values()) {
      arr.sort((a, b) => {
        if (a.allDay !== b.allDay) return a.allDay ? -1 : 1;
        const sa = DU.toDate(a.start, a.allDay);
        const sb = DU.toDate(b.start, b.allDay);
        return (sa ? sa.getTime() : 0) - (sb ? sb.getTime() : 0);
      });
    }
    return index;
  }

  async function fetchRange(timeMin, timeMax, maxPages) {
    if (store.sourceType === 'local') {
      const res = await window.api.local.list();
      store.icsErrors = [];
      return Array.isArray(res && res.events) ? res.events : [];
    }
    if (store.sourceType === 'ics') {
      const res = await window.api.ics.sync();
      if (Array.isArray(res)) {
        store.icsErrors = [];
        return res;
      }
      store.icsErrors = Array.isArray(res && res.errors) ? res.errors : [];
      return Array.isArray(res && res.events) ? res.events : [];
    }
    if (!store.connected) return [];
    if (!store.calendars.length) await loadCalendars();
    return (await window.api.gcal.events({
      timeMin: timeMin.toISOString(),
      timeMax: timeMax.toISOString(),
      calendarIds: selectedIds(),
      maxPages: maxPages || 10
    })) || [];
  }

  /* 載入目前檢視範圍 */
  async function loadEvents(days) {
    if (!days || !days.length) return [];
    const timeMin = new Date(days[0]); timeMin.setHours(0, 0, 0, 0);
    const timeMax = new Date(days[days.length - 1]); timeMax.setHours(23, 59, 59, 999);
    const events = await fetchRange(timeMin, timeMax, 4);
    store.events = events.filter(isEventFromEnabledSource);
    store.lastSync = new Date();
    return store.events;
  }

  /* 搜尋範圍定義 */
  function rangeBounds(key, days) {
    const now = new Date();
    const y = now.getFullYear();
    const m = now.getMonth();
    const end = new Date(now);
    end.setMonth(end.getMonth() + 6);
    end.setHours(23, 59, 59, 999);

    switch (key) {
      case 'current': {
        if (!days || !days.length) return null;
        const a = new Date(days[0]); a.setHours(0, 0, 0, 0);
        const b = new Date(days[days.length - 1]); b.setHours(23, 59, 59, 999);
        return { from: a, to: b, pages: 4 };
      }
      case 'prevMonth':
        return { from: new Date(y, m - 1, 1), to: end, pages: 8 };
      case 'halfYear': {
        const a = new Date(now); a.setMonth(a.getMonth() - 6);
        return { from: a, to: end, pages: 10 };
      }
      case 'thisYear':
        return { from: new Date(y, 0, 1), to: new Date(y, 11, 31, 23, 59, 59, 999), pages: 10 };
      case 'threeYears':
        return { from: new Date(y - 3, 0, 1), to: end, pages: 14 };
      case 'all':
        return { from: new Date(2005, 0, 1), to: new Date(y + 1, 11, 31, 23, 59, 59, 999), pages: 20 };
      default:
        return null;
    }
  }

  async function searchEvents(keyword, rangeKey, days) {
    const kw = String(keyword || '').trim().toLowerCase();
    if (!kw) return { hits: [], loaded: 0 };

    const bounds = rangeBounds(rangeKey, days);
    if (!bounds) return { hits: [], loaded: 0 };

    const cacheKey = `${rangeKey}:${bounds.from.getTime()}-${bounds.to.getTime()}`;
    let pool = store.rangeCache.get(cacheKey);

    if (!pool) {
      pool = await fetchRange(bounds.from, bounds.to, bounds.pages);
      store.rangeCache.set(cacheKey, pool);
    }

    const hits = pool.filter(isEventFromEnabledSource).filter((ev) => {
      const hay = [ev.title, ev.location, ev.description].join(' ').toLowerCase();
      return hay.includes(kw);
    }).sort((a, b) => {
      const sa = DU.toDate(a.start, a.allDay);
      const sb = DU.toDate(b.start, b.allDay);
      return (sa ? sa.getTime() : 0) - (sb ? sb.getTime() : 0);
    });

    return { hits, loaded: pool.length };
  }

  function clearRangeCache() { store.rangeCache.clear(); }

  /* ---------- 寫入 ---------- */

  async function create(payload) {
    if (store.sourceType === 'ics') throw new Error('此行事曆為唯讀，無法寫入');
    if (store.sourceType === 'local') return window.api.local.save({ body: payload.event });
    const res = await window.api.gcal.createEvent({
      calendarId: payload.calendarId,
      accountId: payload.accountId,
      event: payload.event
    });
    return res;
  }

  async function update(payload) {
    if (store.sourceType === 'ics') throw new Error('此行事曆為唯讀，無法寫入');
    if (store.sourceType === 'local') {
      return window.api.local.save({ eventId: payload.eventId, body: payload.patch });
    }
    return window.api.gcal.updateEvent({
      calendarId: payload.calendarId,
      accountId: payload.accountId,
      eventId: payload.eventId,
      patch: payload.patch
    });
  }

  async function remove(payload) {
    if (store.sourceType === 'ics') throw new Error('此行事曆為唯讀，無法寫入');
    if (store.sourceType === 'local') return window.api.local.remove({ eventId: payload.eventId });
    return window.api.gcal.deleteEvent({
      calendarId: payload.calendarId,
      accountId: payload.accountId,
      eventId: payload.eventId
    });
  }

  async function getOne(payload) {
    if (store.sourceType === 'local') {
      return store.events.find((ev) => ev.id === payload.eventId) || null;
    }
    return window.api.gcal.getEvent({
      calendarId: payload.calendarId,
      accountId: payload.accountId,
      eventId: payload.eventId
    });
  }

  return {
    store, refreshStatus, loadCalendars, selectedIds, buildIndex,
    loadEvents, searchEvents, rangeBounds, clearRangeCache,
    create, update, remove, getOne
  };
})();