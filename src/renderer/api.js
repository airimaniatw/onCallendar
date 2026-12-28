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
    localFile: '',
    localConfigured: false,
    localEnabled: false,
    icsSources: [],
    lastSync: null,
    rangeCache: new Map(),  // key -> events
    rangeRequestSeq: 0
  };

  /* 來源路由：只有選定來源不可用時才降級到本地日曆；本地也不可用即視為無來源 */
  function resolveRoute(s) {
    if (s.sourceType === 'local') return s.localConfigured ? 'local' : 'none';
    if (s.sourceType === 'ics') return s.icsConfigured ? 'ics' : 'none';
    if (s.googleConnected) return 'google';
    return s.localConfigured ? 'local' : 'none';
  }

  async function refreshStatus() {
    const st = await window.api.auth.status();
    const nextSourceType = (st && st.sourceType) || 'google';
    /* 來源切換後，舊的搜尋範圍快取屬於另一個來源，必須失效 */
    if (store.sourceType !== nextSourceType) store.rangeCache.clear();
    store.sourceType = nextSourceType;
    store.icsConfigured = Boolean(st && st.icsConfigured);
    store.localDir = (st && st.localDir) || '';
    store.localConfigured = Boolean(st && st.localConfigured);
    store.localEnabled = Boolean(st && st.localEnabled);
    store.icsSources = Array.isArray(st && st.icsSources) ? st.icsSources : [];
    store.googleConnected = Boolean(st && st.connected);
    store.route = resolveRoute(store);
    /* connected 保留原語意（是否有可用來源）；是否已登入 Google 另以 googleConnected 判斷 */
    store.connected = store.route !== 'none';
    store.clientId = (st && st.clientId) || '';
    return st;
  }

  async function loadCalendars() {
    if (store.route === 'local') {
      if (store.localConfigured) {
        try {
          const info = await window.api.local.list();
          if (info) {
            store.localDir = info.dir || store.localDir;
            store.localFile = info.file || store.localFile;
            store.localConfigured = Boolean(info.configured);
          }
        } catch { /* keep last known state */ }
      }
      const localCal = {
        id: 'local', key: 'local', title: store.localFile, writable: true, selected: true, local: true
      };
      /* 名稱跟隨目前語系，避免英文介面出現中文行事曆名 */
      Object.defineProperty(localCal, 'name', {
        enumerable: true,
        configurable: true,
        get: () => (window.CW && window.CW.t && window.CW.t.localCalendar) || '本地日曆'
      });
      store.calendars = store.localConfigured ? [localCal] : [];
      return store.calendars;
    }
    if (store.route === 'ics') {
      store.calendars = [{ id: 'ics', key: 'ics', name: 'ICS 訂閱', writable: false, selected: true }];
      return store.calendars;
    }
    if (store.route !== 'google') {
      store.calendars = [];
      return store.calendars;
    }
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
    if (ev.sourceType === 'ics') {
      if (store.route === 'ics') return true;
      return store.icsSources.some((src) => src && src.id === ev.icsSourceId && src.enabled !== false && src.showInGoogle === true);
    }
    if (ev.sourceType === 'local') return store.route === 'local' || store.localEnabled;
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

  const MAX_LOCAL_INSTANCES = 500;

  function localOccurrenceStarts(ev, from, to) {
    const base = DU.toDate(ev.start, ev.allDay);
    if (!base) return [];
    const rule = window.CW.parser.parseRRule(ev.recurrence);
    if (!rule || rule.freq === 'none') return [base];
    /* parseRRule 會把含 INTERVAL 的規則標成 custom；展開時仍須使用實際 FREQ。 */
    const freq = rule.freq === 'custom'
      ? String(rule.customFreq || '').toLowerCase()
      : rule.freq;
    const until = rule.until ? DU.parseYmd(rule.until) : null;
    if (until) until.setHours(23, 59, 59, 999);
    const limit = rule.endType === 'count' ? Math.max(1, Number(rule.count) || 1) : Infinity;
    const step = Math.max(1, Number(rule.interval) || 1);
    const byDay = Array.isArray(rule.byDay) ? rule.byDay : [];
    /* EXDATE 逐日剔除；帶 Z 的日期先換算成本地日期再比對。 */
    const exdates = new Set();
    (Array.isArray(ev.recurrence) ? ev.recurrence : (ev.recurrence ? [ev.recurrence] : [])).forEach((line) => {
      const m = /^EXDATE(?:;[^:]*)?:([^\r\n]+)/i.exec(String(line || '').trim());
      if (!m) return;
      m[1].split(',').forEach((token) => {
        const dm = /^(\d{4})(\d{2})(\d{2})(?:T\d{6})?(Z?)$/.exec(token.trim());
        if (!dm) return;
        let y = Number(dm[1]);
        let mo = Number(dm[2]);
        let d = Number(dm[3]);
        if (dm[4]) {
          const utc = new Date(Date.UTC(y, mo - 1, d));
          y = utc.getFullYear();
          mo = utc.getMonth() + 1;
          d = utc.getDate();
        }
        exdates.add(`${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`);
      });
    });
    const weekKeys = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'];
    const out = [];
    const cursor = new Date(base.getFullYear(), base.getMonth(), base.getDate());
    const hardStop = new Date(base.getTime() + 366 * 10 * 86400000);
    let emitted = 0;
    while (cursor <= hardStop && out.length < MAX_LOCAL_INSTANCES) {
      if (until && cursor > until) break;
      if (cursor > to) break;
      const dayDiff = DU.daysBetween(base, cursor);
      let hit = false;
      if (freq === 'daily') {
        hit = dayDiff % step === 0;
      } else if (freq === 'weekdays') {
        const wd = cursor.getDay();
        hit = wd >= 1 && wd <= 5 && Math.floor(dayDiff / 7) % step === 0;
      } else if (freq === 'weekly') {
        const key = weekKeys[cursor.getDay()];
        const inSet = byDay.length ? byDay.includes(key) : cursor.getDay() === base.getDay();
        hit = inSet && Math.floor(dayDiff / 7) % step === 0;
      } else if (freq === 'monthly') {
        const monthDiff = (cursor.getFullYear() - base.getFullYear()) * 12 + (cursor.getMonth() - base.getMonth());
        hit = cursor.getDate() === base.getDate() && monthDiff % step === 0;
      } else if (freq === 'monthlyNth' || freq === 'monthlyLast') {
        const monthDiff = (cursor.getFullYear() - base.getFullYear()) * 12 + (cursor.getMonth() - base.getMonth());
        const key = weekKeys[cursor.getDay()];
        const dim = new Date(cursor.getFullYear(), cursor.getMonth() + 1, 0).getDate();
        const nth = Math.ceil(cursor.getDate() / 7);
        const want = freq === 'monthlyLast' ? -1 : Math.min(5, Number(rule.nth) || 1);
        hit = monthDiff % step === 0 && key === (rule.weekday || 'MO')
          && (want === -1 ? cursor.getDate() + 7 > dim : nth === want);
      } else if (freq === 'yearly') {
        const yearDiff = cursor.getFullYear() - base.getFullYear();
        const mo = Number(rule.byMonth) || (base.getMonth() + 1);
        const day = Number(rule.byMonthDay) || base.getDate();
        hit = yearDiff % step === 0 && cursor.getMonth() + 1 === mo && cursor.getDate() === day;
      }
      if (hit) {
        emitted += 1;
        if (emitted > limit) break;
        if (cursor >= from && !exdates.has(DU.ymd(cursor))) out.push(new Date(cursor));
      }
      cursor.setDate(cursor.getDate() + 1);
    }
    return out;
  }

  /* 本地 ICS 沒有服務端展開，需在客戶端把 RRULE 攤成實例；實例 id 為 uid::stamp。 */
  function expandLocalEvents(events, timeMin, timeMax) {
    const out = [];
    for (const ev of events || []) {
      const rule = window.CW.parser.parseRRule(ev.recurrence);
      if (!rule || rule.freq === 'none') { out.push(ev); continue; }
      const base = DU.toDate(ev.start, ev.allDay);
      if (!base) { out.push(ev); continue; }
      const baseEnd = DU.toDate(ev.end, ev.allDay) || base;
      const spanMs = Math.max(0, baseEnd.getTime() - base.getTime());
      const allDay = Boolean(ev.allDay);
      const baseDay = new Date(base.getFullYear(), base.getMonth(), base.getDate()).getTime();
      for (const d of localOccurrenceStarts(ev, timeMin, timeMax)) {
        if (d.getTime() === baseDay) {
          out.push({ ...ev, recurringEventId: ev.uid || String(ev.id).replace(/^ics:/, ''), masterStart: ev.start, masterEnd: ev.end });
          continue;
        }
        const occ = allDay ? d : new Date(d.getFullYear(), d.getMonth(), d.getDate(), base.getHours(), base.getMinutes(), base.getSeconds());
        const stamp = allDay ? DU.ymd(occ) : `${DU.ymd(occ)}T${DU.hm(occ)}`;
        const endD = new Date(occ.getTime() + spanMs);
        out.push({
          ...ev,
          id: `${ev.id}::${stamp}`,
          recurringEventId: ev.uid || String(ev.id).replace(/^ics:/, ''),
          originalStartTime: allDay ? { date: DU.ymd(occ) } : { dateTime: `${DU.ymd(occ)}T${DU.hm(occ)}:00` },
          masterStart: ev.start,
          masterEnd: ev.end,
          start: allDay ? DU.ymd(occ) : `${DU.ymd(occ)}T${DU.hm(occ)}:00`,
          end: allDay ? DU.ymd(endD) : `${DU.ymd(endD)}T${DU.hm(endD)}:00`
        });
      }
    }
    return out;
  }

  async function fetchRange(timeMin, timeMax, maxPages, isCurrent) {
    const routeAtStart = store.route;
    const wantGoogle = routeAtStart === 'google';
    const wantLocal = routeAtStart === 'local' || (routeAtStart !== 'local' && store.localEnabled);
    const icsSources = (store.icsSources || []).filter((src) => src && src.enabled !== false
      && (routeAtStart === 'ics' || src.showInGoogle === true));
    if (!wantGoogle && !wantLocal && !icsSources.length) return [];

    let requestSeq = 0;
    let calendarLoadError = '';
    if (wantGoogle) {
      requestSeq = isCurrent ? ++store.rangeRequestSeq : 0;
      if (!store.calendars.length) {
        try { await loadCalendars(); }
        catch (e) { calendarLoadError = String((e && (e.message || e)) || 'CALENDAR_LOAD_FAILED'); }
      }
      if (isCurrent && (!isCurrent() || requestSeq !== store.rangeRequestSeq || store.route !== routeAtStart)) return null;
    }

    const jobs = [];
    if (wantGoogle && !calendarLoadError) {
      jobs.push(window.api.gcal.events({
        timeMin: timeMin.toISOString(),
        timeMax: timeMax.toISOString(),
        calendarIds: selectedIds(),
        maxPages: maxPages || 10
      }).then((events) => ({ events: events || [], errors: [] })));
    }
    if (icsSources.length) {
      jobs.push(window.api.ics.sync({ sources: icsSources }).then((res) => {
        if (Array.isArray(res)) return { events: res, errors: [] };
        return {
          events: Array.isArray(res && res.events) ? res.events : [],
          errors: Array.isArray(res && res.errors) ? res.errors : []
        };
      }));
    }
    if (wantLocal) {
      jobs.push(window.api.local.list().then((res) => ({
        events: expandLocalEvents(Array.isArray(res && res.events) ? res.events : [], timeMin, timeMax),
        errors: []
      })));
    }

    const results = await Promise.allSettled(jobs);
    if (isCurrent && (!isCurrent() || store.route !== routeAtStart)) return null;
    const errors = calendarLoadError ? [{ message: calendarLoadError }] : [];
    const events = [];
    results.forEach((r) => {
      if (r.status === 'fulfilled') {
        const v = r.value || {};
        if (Array.isArray(v.errors)) errors.push(...v.errors);
        if (Array.isArray(v.events)) events.push(...v.events);
      } else {
        const reason = r.reason;
        errors.push({ message: String((reason && (reason.message || reason)) || 'SOURCE_FAILED') });
      }
    });
    store.icsErrors = errors;
    if (!events.length && errors.length) {
      const first = errors[0];
      throw new Error(String((first && first.message) || first));
    }
    return events;
  }

  /* 載入目前檢視範圍 */
  async function loadEvents(days, isCurrent) {
    if (!days || !days.length) return [];
    const timeMin = new Date(days[0]); timeMin.setHours(0, 0, 0, 0);
    const timeMax = new Date(days[days.length - 1]); timeMax.setHours(23, 59, 59, 999);
    const events = await fetchRange(timeMin, timeMax, 4, isCurrent);
    if (events === null || (isCurrent && !isCurrent())) return null;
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

  /* Local ICS and Google share one recurrence format: RRULE:... */
  function normalizeWriteBody(body) {
    if (!body || !Object.prototype.hasOwnProperty.call(body, 'recurrence')) return body;
    const source = Array.isArray(body.recurrence) ? body.recurrence : (body.recurrence ? [body.recurrence] : []);
    const recurrence = source
      .map((item) => String(item || '').trim())
      .filter(Boolean)
      .map((item) => (/^(RRULE|EXDATE|RDATE|EXRULE)(?:;[^:]*)?:/i.test(item) ? item : `RRULE:${item}`));
    return { ...body, recurrence };
  }

  async function create(payload) {
    if (store.route === 'ics') throw new Error('此行事曆為唯讀，無法寫入');
    const event = normalizeWriteBody(payload && payload.event);
    if (store.route === 'local' || (payload && payload.calendarId === 'local')) {
      return window.api.local.save({ body: event });
    }
    const res = await window.api.gcal.createEvent({
      calendarId: payload.calendarId,
      accountId: payload.accountId,
      event
    });
    return res;
  }

  async function update(payload) {
    if (store.route === 'ics' || (payload && payload.calendarId === 'ics')) throw new Error('此行事曆為唯讀，無法寫入');
    const patch = normalizeWriteBody(payload && payload.patch);
    if (store.route === 'local' || (payload && payload.calendarId === 'local')) {
      return window.api.local.save({ eventId: payload.eventId, body: patch });
    }
    return window.api.gcal.updateEvent({
      calendarId: payload.calendarId,
      accountId: payload.accountId,
      eventId: payload.eventId,
      patch
    });
  }

  async function remove(payload) {
    if (store.route === 'ics' || (payload && payload.calendarId === 'ics')) throw new Error('此行事曆為唯讀，無法寫入');
    if (store.route === 'local' || (payload && payload.calendarId === 'local')) {
      return window.api.local.remove({ eventId: payload.eventId });
    }
    return window.api.gcal.deleteEvent({
      calendarId: payload.calendarId,
      accountId: payload.accountId,
      eventId: payload.eventId
    });
  }

  async function moveEvent(payload) {
    if (store.route === 'ics' || (payload && (payload.calendarId === 'ics' || payload.destination === 'ics'))) {
      throw new Error('此行事曆為唯讀，無法寫入');
    }
    if (store.route === 'local' || (payload && (payload.calendarId === 'local' || payload.destination === 'local'))) {
      throw new Error('此行程不支援變更行事曆');
    }
    return window.api.gcal.moveEvent({
      calendarId: payload.calendarId,
      destination: payload.destination,
      accountId: payload.accountId,
      eventId: payload.eventId
    });
  }

  async function getOne(payload) {
    if (store.route === 'local') {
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
    create, update, remove, moveEvent, getOne
  };
})();
