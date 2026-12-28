'use strict';

(function () {
  const DU = window.CW.dateUtils;
  const API = window.CW.api;
  const V = window.CW.views;
  const ED = window.CW.editor;
  const PK = window.CW.pickers;
  const ICONS = window.CW.icons;
  const T = window.CW.t;
  const P = window.CW.parser;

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
  const UNDO_MAX_ENTRIES = 20;
  state.status = { key: 'ready', args: [] };
  state.statusVersion = 0;
  state.loadSeq = 0;
  state.syncHint = { key: '', args: [] };
  const $ = (id) => document.getElementById(id);

  /* 範圍標籤必須每次現取：若在模組載入時快照成字串，切換語系後會殘留舊語言 */
  function rangeLabels() {
    return {
      current: T.rangeCurrent,
      prevMonth: T.rangePrevMonth,
      halfYear: T.rangeHalfYear,
      thisYear: T.rangeThisYear,
      threeYears: T.rangeThreeYears,
      all: T.rangeAll
    };
  }

  function setStatus(key, ...args) {
    state.status = { key: key || '', args };
    state.statusVersion += 1;
    renderStatus();
  }

  function setStatusText(text) {
    state.status = { key: '__text', args: [String(text == null ? '' : text)] };
    state.statusVersion += 1;
    renderStatus();
  }

  function isFailureStatus(entry) {
    const key = String((entry && entry.key) || '');
    return key === 'statusSyncFailed' || /Failed/.test(key);
  }

  function isAuthExpiredError(err) {
    const m = String((err && (err.message || err)) || '');
    return /Token has been expired or revoked|invalid_grant|Unauthorized|\b401\b/i.test(m);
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
    state.statusVersion += 1;
    renderStatus();
  }

  function pushUndo(action) {
    if (!action) return;
    /* 每次操作都保留快照，同一事件連續編輯也能逐步回退。 */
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

  function createdEventRef(res, fallbackCalendarId, fallbackAccountId, fallbackSourceType) {
    const rawId = res && (res.eventId || res.id);
    return {
      eventId: rawId ? String(rawId) : '',
      calendarId: (res && (res.calendarId || res.key)) || fallbackCalendarId || '',
      accountId: (res && res.accountId) || fallbackAccountId || '',
      sourceType: (res && res.sourceType) || fallbackSourceType || ''
    };
  }

  /* 依操作範圍選擇寫入目標：單次操作寫實例，整個系列才寫主事件。 */
  function resolveMutationEventId(ev, scope, targetId, seriesScope) {
    if (!ev) return targetId || '';
    if (ev.sourceType === 'local') {
      const uid = ev.uid || String(ev.recurringEventId || '').split('::')[0];
      return uid ? 'ics:' + uid : targetId;
    }
    return ev.recurringEventId && scope === seriesScope ? ev.recurringEventId : targetId;
  }

  function eventActionKey(ev, targetId) {
    const source = (ev && ev.sourceType) || API.store.sourceType || '';
    const calendarId = (ev && (ev.key || ev.calendarId)) || '';
    const recurringId = (ev && ev.recurringEventId) || '';
    const uid = (ev && (ev.uid || ev.iCalUID)) || '';
    const recurrenceId = (ev && (ev.recurrenceId || ev.originalStartTime?.dateTime || ev.originalStartTime?.date)) || '';
    return `event:${source}:${calendarId}:${targetId || (ev && ev.id) || ''}:${recurringId}:${recurrenceId}:${uid}`;
  }

  /* 把展開實例的開始時間轉成 ICS EXDATE token（本地時間、無時區後綴）。 */
  function exdateToken(ev) {
    if (!ev) return '';
    if (ev.allDay) return String(ev.start || '').slice(0, 10).replace(/-/g, '');
    const d = DU.toDate(ev.start, false);
    if (!d) return '';
    const pad = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}T${pad(d.getHours())}${pad(d.getMinutes())}00`;
  }

  /* 在既有重複規則後追加 EXDATE；同一時間點不重複寫入。 */
  function recurrenceWithExdate(ev) {
    const source = Array.isArray(ev.recurrence)
      ? ev.recurrence.slice()
      : (ev.recurrence ? [String(ev.recurrence)] : []);
    const token = exdateToken(ev);
    if (!token) return source;
    const exists = source.some((line) => {
      const text = String(line || '').trim();
      return /^EXDATE(?:;[^:]*)?:/i.test(text)
        && text.split(':').slice(1).join(':').split(',').some((part) => part.trim() === token);
    });
    if (!exists) source.push(`EXDATE${ev.allDay ? ';VALUE=DATE' : ''}:${token}`);
    return source;
  }

  /* 本地 ICS 的 future 拆分：只截斷母事件規則，新序列使用新 UID。 */
  function localRuleExtras(input) {
    const source = Array.isArray(input) ? input : (input ? [input] : []);
    return source
      .map((line) => String(line || '').trim())
      .filter((line) => /^(EXDATE|RDATE|EXRULE)(?:;[^:]*)?:/i.test(line));
  }

  function withLocalRule(input, rule, extras) {
    const source = Array.isArray(extras) ? extras.slice() : [];
    return rule ? [rule, ...source] : source;
  }

  function localExtraDate(token, allDay) {
    const text = String(token || '').trim();
    if (!text) return '';
    if (allDay) {
      const m = /^(\d{4})(\d{2})(\d{2})/.exec(text);
      return m ? `${m[1]}-${m[2]}-${m[3]}` : '';
    }
    const m = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})/.exec(text);
    return m ? `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}` : '';
  }

  /* 拆分點 S：EXDATE/RDATE < S 留在母序列，>= S 歸新序列。 */
  function splitLocalRuleExtras(input, cut, allDay) {
    const source = Array.isArray(input) ? input : (input ? [input] : []);
    const cutValue = String(cut || '').slice(0, allDay ? 10 : 19);
    const oldExtras = [];
    const newExtras = [];
    for (const raw of source) {
      const line = String(raw || '').trim();
      if (!line) continue;
      const m = /^(EXDATE|RDATE)(;[^:]*)?:(.*)$/i.exec(line);
      if (!m) {
        if (/^RRULE:/i.test(line)) continue;
        oldExtras.push(line);
        newExtras.push(line);
        continue;
      }
      const name = m[1].toUpperCase();
      const params = m[2] || '';
      const oldTokens = [];
      const newTokens = [];
      for (const token of m[3].split(',').map((part) => part.trim()).filter(Boolean)) {
        const date = localExtraDate(token, allDay);
        if (date && date < cutValue) oldTokens.push(token);
        else newTokens.push(token);
      }
      if (oldTokens.length) oldExtras.push(`${name}${params}:${oldTokens.join(',')}`);
      if (newTokens.length) newExtras.push(`${name}${params}:${newTokens.join(',')}`);
    }
    return { oldExtras, newExtras };
  }

  /* Google 系列拆分：舊系列 UNTIL 到拆分日前一天，新系列從拆分實例開始。 */
  function googleCutYmd(ev) {
    if (!ev) return '';
    if (ev.allDay) return String(ev.start || '').slice(0, 10);
    const d = DU.toDate(ev.start, false);
    return d ? DU.ymd(d) : String(ev.start || '').slice(0, 10);
  }

  function googleSplitOccurrence(ev, body) {
    const startObj = body && body.start && typeof body.start === 'object' ? body.start : null;
    const endObj = body && body.end && typeof body.end === 'object' ? body.end : null;
    const start = startObj
      ? String(startObj.date || startObj.dateTime || '')
      : String((body && body.start) || (ev && ev.start) || '');
    const end = endObj
      ? String(endObj.date || endObj.dateTime || '')
      : String((body && body.end) || (ev && ev.end) || '');
    if (!start || !end) return null;
    return {
      ...(ev || {}),
      start,
      end,
      allDay: startObj ? Boolean(startObj.date) : Boolean(ev && ev.allDay)
    };
  }

  function googleFutureSplit(master, occurrence) {
    const source = Array.isArray(master && master.recurrence)
      ? master.recurrence.slice()
      : (master && master.recurrence ? [String(master.recurrence)] : []);
    const rrule = source.find((line) => /^RRULE:/i.test(String(line || '').trim()));
    if (!rrule) return null;
    const body = String(rrule).trim().replace(/^RRULE:/i, '');
    const extras = source
      .map((line) => String(line || '').trim())
      .filter((line) => /^(EXDATE|RDATE|EXRULE)(?:;[^:]*)?:/i.test(line));
    const cut = googleCutYmd(occurrence);
    const cutDate = DU.parseYmd(cut);
    if (!cut || !cutDate) return null;
    const oldEnd = DU.addDays(cutDate, -1);
    const until = occurrence.allDay
      ? DU.ymd(oldEnd).replace(/-/g, '')
      : `${DU.ymd(oldEnd).replace(/-/g, '')}T235959Z`;
    const oldRule = `RRULE:${body.split(';').filter((part) => !/^(COUNT|UNTIL)=/i.test(part)).concat(`UNTIL=${until}`).join(';')}`;
    const splitExtras = splitLocalRuleExtras(extras, cut, occurrence.allDay);
    const newParts = body.split(';');
    const parsedRule = P.parseRRule(rrule);
    const countIndex = newParts.findIndex((part) => /^COUNT=/i.test(part));
    if (countIndex >= 0) {
      const originalCount = Math.max(1, Number(newParts[countIndex].split('=')[1]) || 1);
      const dates = localRuleDates(parsedRule, master.start, master.allDay, originalCount + 1);
      if (dates.length < originalCount) return null;
      const index = dates.indexOf(cut);
      if (index <= 0 || index >= originalCount) return null;
      newParts[countIndex] = 'COUNT=' + (originalCount - index);
    } else {
      const untilText = String(parsedRule.until || '').replace(/[^0-9]/g, '').slice(0, 8);
      if (untilText && untilText < cut.replace(/-/g, '')) return null;
    }
    return {
      oldRecurrence: [oldRule, ...splitExtras.oldExtras],
      newRecurrence: [`RRULE:${newParts.join(';')}`, ...splitExtras.newExtras]
    };
  }

  function googleExceptionPatch(item) {
    const patch = JSON.parse(JSON.stringify(item || {}));
    [
      'id', 'etag', 'htmlLink', 'created', 'updated', 'kind', 'iCalUID', 'sequence',
      'organizer', 'creator', 'calendarId', 'accountId', 'key', 'sourceType', 'recurringEventId'
    ].forEach((key) => delete patch[key]);
    return patch;
  }

  function googleSeriesExceptions(events, masterId) {
    const master = String(masterId || '');
    return (events || []).filter((item) => {
      if (!item || item.sourceType !== 'google') return false;
      if (String(item.recurringEventId || '') !== master) return false;
      return !String(item.id || '').startsWith(master + '_');
    });
  }

  /* 刪除此及後續時，例外不能只看目前載入視窗；查詢不完整就中止，避免破壞性刪除。 */
  async function googleSeriesExceptionsForDelete(master, masterId, calendarId) {
    const loaded = googleSeriesExceptions(API.store.events, masterId);
    const incomplete = (message) => ({
      exceptions: loaded,
      complete: false,
      error: T.deleteFailed ? T.deleteFailed(message) : message
    });
    if (!master || !calendarId || !window.api || !window.api.gcal) {
      return incomplete('無法查詢完整系列例外，已中止刪除');
    }
    const startDate = DU.toDate(master.start, Boolean(master.allDay)) || DU.parseYmd(String(master.start || "").slice(0, 10));
    if (!startDate) return incomplete('找不到系列開始時間，無法查詢完整例外');
    const rule = P.parseRRule(master.recurrence);
    if (!rule) return incomplete('無法解析重複規則，已中止刪除');

    let endTimeMax = null;
    const untilText = String(rule.until || "").replace(/\s+/g, '');
    const untilMatch = /^(\d{4})-?(\d{2})-?(\d{2})(?:T(\d{2}):?(\d{2}):?(\d{2})(?:\.\d+)?(Z|[+-]\d{2}:?\d{2})?)?$/.exec(untilText);
    if (untilMatch) {
      const [, y, mo, d, hh, mi, ss, zone] = untilMatch;
      if (!hh) {
        endTimeMax = new Date(Number(y), Number(mo) - 1, Number(d), 23, 59, 59, 999);
      } else if (zone === 'Z') {
        endTimeMax = new Date(Date.UTC(Number(y), Number(mo) - 1, Number(d), Number(hh), Number(mi), Number(ss)) + 1);
      } else if (zone) {
        const normalizedZone = zone.replace(':', '');
        const sign = normalizedZone[0] === '+' ? 1 : -1;
        const offsetMinutes = sign * (Number(normalizedZone.slice(1, 3)) * 60 + Number(normalizedZone.slice(3, 5)));
        endTimeMax = new Date(Date.UTC(Number(y), Number(mo) - 1, Number(d), Number(hh), Number(mi), Number(ss)) - offsetMinutes * 60000 + 1);
      } else {
        endTimeMax = new Date(Number(y), Number(mo) - 1, Number(d), Number(hh), Number(mi), Number(ss) + 1);
      }
    }
    if (!endTimeMax && rule.endType === 'count') {
      const count = Math.max(1, Number(rule.count) || 1);
      const dates = localRuleDates(rule, startDate, Boolean(master.allDay), count + 1);
      const last = dates[dates.length - 1];
      if (!last) return incomplete('無法計算系列結束日，已中止刪除');
      const lastDate = DU.parseYmd(String(last).slice(0, 10));
      endTimeMax = new Date(lastDate.getFullYear(), lastDate.getMonth(), lastDate.getDate(), 23, 59, 59, 999);
    }
    if (!endTimeMax) {
      return incomplete('此系列沒有可確認的結束邊界，查詢範圍無法保證涵蓋全系列例外，已中止刪除');
    }

    const maxPages = 20;
    try {
      const fetched = await window.api.gcal.events({
        timeMin: DU.startOfDay(startDate).toISOString(),
        timeMax: endTimeMax.toISOString(),
        calendarIds: [calendarId],
        maxPages,
        withMeta: true
      });
      const fetchedEvents = Array.isArray(fetched)
        ? fetched
        : (fetched && Array.isArray(fetched.events) ? fetched.events : null);
      if (!fetchedEvents) return incomplete('系列例外查詢回傳格式不完整，已中止刪除');
      const hasPageMeta = Boolean(fetched && !Array.isArray(fetched)
        && ('incomplete' in fetched || 'hasMorePages' in fetched
          || 'truncated' in fetched || 'complete' in fetched || 'nextPageToken' in fetched));
      if (!hasPageMeta) {
        return incomplete('系列例外查詢缺少分頁完成旗標，無法確認已完整，已中止刪除');
      }
      const pageIncomplete = Boolean(
        fetched.incomplete || fetched.hasMorePages || fetched.truncated
        || fetched.complete === false || fetched.nextPageToken
      );
      if (pageIncomplete) return incomplete('系列例外查詢分頁未完成，已中止刪除');
      const merged = new Map();
      [...loaded, ...fetchedEvents].forEach((item) => {
        if (item && item.id) merged.set(item.id, item);
      });
      return {
        exceptions: googleSeriesExceptions(Array.from(merged.values()), masterId),
        complete: true,
        error: ''
      };
    } catch (err) {
      return incomplete(`系列例外查詢失敗：${String(err.message || err)}，已中止刪除`);
    }
  }

  function googleSplitExceptions(exceptions, cut) {
    const before = [];
    const after = [];
    for (const item of exceptions || []) {
      const ymd = googleCutYmd(item);
      if (ymd && ymd < cut) before.push(item);
      else after.push(item);
    }
    return { before, after };
  }

  function countLocalExtraDates(input, allDay, kind) {
    const source = Array.isArray(input) ? input : (input ? [input] : []);
    const dates = new Set();
    for (const raw of source) {
      const m = /^(EXDATE|RDATE)(;[^:]*)?:(.*)$/i.exec(String(raw || '').trim());
      if (!m || m[1].toUpperCase() !== kind) continue;
      for (const token of m[3].split(',').map((part) => part.trim()).filter(Boolean)) {
        const date = localExtraDate(token, allDay);
        if (date) dates.add(date);
      }
    }
    return dates.size;
  }

  function localNthWeekday(date, nth, weekday) {
    const keys = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'];
    const target = keys.indexOf(String(weekday || '').toUpperCase());
    if (target < 0 || date.getDay() !== target) return false;
    const lastDay = new Date(date.getFullYear(), date.getMonth() + 1, 0).getDate();
    if (Number(nth) === -1) return date.getDate() + 7 > lastDay;
    const first = new Date(date.getFullYear(), date.getMonth(), 1);
    const firstHit = 1 + ((target - first.getDay() + 7) % 7);
    return date.getDate() === firstHit + (Math.max(1, Number(nth) || 1) - 1) * 7;
  }

  /* 只枚舉本地規則會產生的日期，用來把 COUNT 精準換算成截斷點。 */
  function localRuleDates(rule, masterStart, allDay, limit = 1000) {
    const base = masterStart instanceof Date ? new Date(masterStart) : DU.toDate(masterStart, allDay);
    if (!base) return [];
    const freq = String(rule.freq || '').toLowerCase();
    const unit = freq === 'custom' ? String(rule.customFreq || 'WEEKLY').toUpperCase() : freq.toUpperCase();
    const step = Math.max(1, Number(rule.interval) || 1);
    const byDay = Array.isArray(rule.byDay) ? rule.byDay.map((d) => String(d).toUpperCase()) : [];
    const keys = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'];
    const until = rule.until ? DU.parseYmd(rule.until) : null;
    if (until) until.setHours(23, 59, 59, 999);
    const maxCount = rule.endType === 'count' ? Math.max(1, Number(rule.count) || 1) : Infinity;
    const out = [];
    let cursor = new Date(base.getFullYear(), base.getMonth(), base.getDate());
    const spanDays = unit === 'YEARLY'
      ? (limit + 1) * 366 * step
      : (unit === 'MONTHLY' || unit === 'MONTHLYNTH' || unit === 'MONTHLYLAST')
        ? (limit + 1) * 31 * step
        : (unit === 'WEEKLY' || unit === 'WEEKDAYS')
          ? (limit + 1) * 7 * step
          : (limit + 1) * step;
    const hardStop = new Date(base.getTime() + Math.max(366 * 10, spanDays) * 86400000);
    while (cursor <= hardStop && out.length < limit && out.length < maxCount) {
      if (until && cursor > until) break;
      const dayDiff = DU.daysBetween(base, cursor);
      let hit = false;
      if (unit === 'DAILY') {
        hit = dayDiff % step === 0;
      } else if (unit === 'WEEKLY') {
        const key = keys[cursor.getDay()];
        const weeklyHit = byDay.length ? byDay.includes(key) : key === keys[base.getDay()];
        hit = weeklyHit && Math.floor(dayDiff / 7) % step === 0;
      } else if (unit === 'WEEKDAYS') {
        hit = cursor.getDay() >= 1 && cursor.getDay() <= 5 && Math.floor(dayDiff / 7) % step === 0;
      } else if (unit === 'MONTHLY') {
        const monthDiff = (cursor.getFullYear() - base.getFullYear()) * 12 + cursor.getMonth() - base.getMonth();
        const day = Number(rule.byMonthDay) || base.getDate();
        hit = monthDiff >= 0 && monthDiff % step === 0 && cursor.getDate() === day;
      } else if (unit === 'MONTHLYNTH' || unit === 'MONTHLYLAST') {
        const monthDiff = (cursor.getFullYear() - base.getFullYear()) * 12 + cursor.getMonth() - base.getMonth();
        hit = monthDiff >= 0 && monthDiff % step === 0
          && localNthWeekday(cursor, unit === 'MONTHLYLAST' ? -1 : (Number(rule.nth) || 1), rule.weekday || keys[base.getDay()]);
      } else if (unit === 'YEARLY') {
        const yearDiff = cursor.getFullYear() - base.getFullYear();
        const month = Number(rule.byMonth) || base.getMonth() + 1;
        const day = Number(rule.byMonthDay) || base.getDate();
        hit = yearDiff >= 0 && yearDiff % step === 0 && cursor.getMonth() + 1 === month && cursor.getDate() === day;
      } else {
        return [];
      }
      if (hit) out.push(DU.ymd(cursor));
      cursor = DU.addDays(cursor, 1);
    }
    return out;
  }

  function isFirstOccurrence(ev, occurrenceStart, masterStart) {
    if (!ev) return false;
    const originalStart = ev.originalStartTime
      ? (ev.originalStartTime.dateTime || ev.originalStartTime.date || '')
      : '';
    const base = DU.toDate(masterStart || ev.masterStart || ev.start, ev.allDay);
    const cut = DU.toDate(originalStart || occurrenceStart || ev.start, ev.allDay);
    if (!base || !cut) return false;
    return DU.startOfDay(cut).getTime() <= DU.startOfDay(base).getTime();
  }

  /* 跨日改期時，future 切點必須用原始實例日；body.start 是編輯後的新開始日。 */
  function localSeriesCut(ev, editedStart) {
    const recurrenceId = ev && ev.recurrenceId ? String(ev.recurrenceId) : '';
    const originalStart = ev && ev.originalStartTime
      ? String(ev.originalStartTime.dateTime || ev.originalStartTime.date || '')
      : '';
    const value = recurrenceId || originalStart || String(editedStart || (ev && ev.start) || '');
    const date = DU.toDate(value, Boolean(ev && ev.allDay));
    if (!date) return value;
    if (ev && ev.allDay) return DU.ymd(date);
    const pad2 = (n) => String(n).padStart(2, '0');
    return `${DU.ymd(date)}T${pad2(date.getHours())}:${pad2(date.getMinutes())}:${pad2(date.getSeconds())}`;
  }

  /* 新序列以編輯後的起日為錨點，避免 DTSTART 與 BYMONTHDAY/BYDAY 不一致。 */
  function localRuleForStart(rule, startDate) {
    if (!rule || !startDate) return rule;
    const freq = String(rule.freq || '').toLowerCase();
    if (freq === 'monthly' && Number(rule.byMonthDay)) {
      return { ...rule, byMonthDay: startDate.getDate() };
    }
    if (freq === 'monthlynth' || freq === 'monthlylast') {
      const keys = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'];
      return { ...rule, weekday: keys[startDate.getDay()] };
    }
    return rule;
  }

  function truncateLocalSeries(ev, occurrenceStart, editedStartValue) {
    const rule = P.parseRRule(ev.recurrence);
    if (!rule || rule.freq === 'none') throw new Error('此行程沒有可拆分的重複規則');
    const base = DU.toDate(ev.masterStart || ev.start, ev.allDay);
    const cut = DU.toDate(localSeriesCut(ev, occurrenceStart), ev.allDay);
    if (!base || !cut) throw new Error('缺少可拆分的開始時間');
    if (DU.startOfDay(cut).getTime() <= DU.startOfDay(base).getTime()) {
      throw new Error('第一筆無法拆分為此及後續');
    }
    const cutYmd = DU.ymd(cut);
    const cutoff = DU.ymd(DU.addDays(DU.startOfDay(cut), -1));
    const extras = splitLocalRuleExtras(ev.recurrence, cutYmd, ev.allDay);
    const editedStart = DU.toDate(editedStartValue || occurrenceStart, ev.allDay) || cut;
    let oldRule;
    let newRule;
    if (rule.endType === 'count') {
      const total = Math.max(1, Number(rule.count) || 1);
      const dates = localRuleDates(rule, base, ev.allDay, Math.max(1000, total + 1));
      const index = dates.indexOf(cutYmd);
      if (index <= 0 || index >= total) throw new Error('COUNT 無法精準對齊，已中止拆分；請改為「僅此行程」或先手動拆成兩個獨立行程');
      const excludedBefore = countLocalExtraDates(extras.oldExtras, ev.allDay, 'EXDATE');
      const excludedAfter = countLocalExtraDates(extras.newExtras, ev.allDay, 'EXDATE');
      const visibleBefore = index - excludedBefore;
      const visibleAfter = total - index - excludedAfter;
      if (visibleBefore < 1 || visibleAfter < 1) throw new Error('COUNT 無法精準對齊，已中止拆分；請改為「僅此行程」或先手動拆成兩個獨立行程');
      /* EXDATE 會在展開後被剔除，RRULE 的 COUNT 仍用實例索引，
         上面的 visibleBefore/visibleAfter 用於確認兩段都還有可見實例。 */
      oldRule = P.buildRRule({ ...rule, endType: 'count', count: index, allDay: ev.allDay, floatingUntil: true });
      newRule = P.buildRRule({ ...localRuleForStart(rule, editedStart), endType: 'count', count: total - index, allDay: ev.allDay, floatingUntil: true });
    } else if (rule.endType === 'until') {
      if (!rule.until) throw new Error('缺少 UNTIL，已中止拆分');
      if (rule.until < cutoff) throw new Error('原序列已早於拆分點結束');
      oldRule = P.buildRRule({ ...rule, endType: 'until', until: cutoff, allDay: ev.allDay, floatingUntil: true });
      newRule = P.buildRRule({ ...localRuleForStart(rule, editedStart), endType: 'until', until: rule.until, allDay: ev.allDay, floatingUntil: true });
    } else {
      oldRule = P.buildRRule({ ...rule, endType: 'until', until: cutoff, allDay: ev.allDay, floatingUntil: true });
      newRule = P.buildRRule({ ...localRuleForStart(rule, editedStart), endType: 'never', allDay: ev.allDay, floatingUntil: true });
    }
    if (!oldRule || !newRule) throw new Error('重複規則截斷失敗');
    return {
      oldRecurrence: withLocalRule(ev.recurrence, oldRule, extras.oldExtras),
      newRecurrence: withLocalRule(ev.recurrence, newRule, extras.newExtras)
    };
  }

  function newLocalUid() {
    return `local-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}@oncallendar`;
  }

  function localEventSnapshot(ev, uid, recurrence) {
    return {
      uid: String(uid || ev.uid || ''),
      title: String(ev.title || ev.summary || ''),
      description: String(ev.description || ''),
      location: String(ev.location || ''),
      allDay: Boolean(ev.allDay),
      start: String(ev.start || ''),
      end: String(ev.end || ''),
      dtstartMode: String(ev.dtstartMode || ''),
      dtstartTzid: String(ev.dtstartTzid || ''),
      dtendMode: String(ev.dtendMode || ''),
      dtendTzid: String(ev.dtendTzid || ''),
      dtstartRaw: String(ev.dtstartRaw || ''),
      dtendRaw: String(ev.dtendRaw || ''),
      status: String(ev.status || 'confirmed'),
      statusRaw: String(ev.statusRaw || ''),
      recurrenceId: ev.recurrenceId ? String(ev.recurrenceId) : null,
      recurrenceIdRaw: String(ev.recurrenceIdRaw || ''),
      extraProps: Array.isArray(ev.extraProps) ? ev.extraProps.slice() : [],
      recurrence: Array.isArray(recurrence)
        ? recurrence.slice()
        : (recurrence ? [String(recurrence)] : null),
      reminders: ev.reminders && typeof ev.reminders === 'object'
        ? JSON.parse(JSON.stringify(ev.reminders))
        : null
    };
  }

  function localMasterSnapshot(ev, uid, recurrence) {
    const snap = localEventSnapshot(ev, uid, recurrence);
    snap.start = String(ev.masterStart || ev.start || '');
    snap.end = String(ev.masterEnd || ev.end || '');
    return snap;
  }

  async function restoreLocalSnapshot(beforeEvents, afterEvents) {
    const before = Array.isArray(beforeEvents) ? beforeEvents : [];
    const after = Array.isArray(afterEvents) ? afterEvents : [];
    const beforeUids = new Set(before.map((ev) => String(ev.uid || '')).filter(Boolean));
    for (const ev of after) {
      const uid = String(ev.uid || '');
      if (uid && !beforeUids.has(uid)) {
        try { await window.api.local.remove({ eventId: `ics:${uid}` }); } catch { /* ignore */ }
      }
    }
    for (const ev of before) {
      const uid = String(ev.uid || '');
      if (!uid) continue;
      await window.api.local.save({
        eventId: `ics:${uid}`,
        body: eventBody(ev, { includeRecurrence: true, includeReminders: true, includeLocalRaw: true })
      });
    }
    API.clearRangeCache();
    await refreshEvents();
  }

  function actionLabel(verb, ev) {
    return `${verb}「${String((ev && (ev.title || ev.summary)) || T.untitledEvent || '')}」`;
  }

  function eventBody(ev, opts = {}) {
    const body = {
      summary: ev.title || '',
      location: ev.location || '',
      description: ev.description || ''
    };
    if (ev.color) body.color = String(ev.color).toUpperCase();
    /* 撤銷刪除時要沿用原 UID，否則重建後會變成另一顆事件。 */
    if (ev.uid) body.uid = String(ev.uid);
    if (ev.iCalUID) body.iCalUID = String(ev.iCalUID);
    if (opts.includeLocalRaw) {
      body.dtstartMode = String(ev.dtstartMode || '');
      body.dtstartTzid = String(ev.dtstartTzid || '');
      body.dtendMode = String(ev.dtendMode || '');
      body.dtendTzid = String(ev.dtendTzid || '');
      body.dtstartRaw = String(ev.dtstartRaw || '');
      body.dtendRaw = String(ev.dtendRaw || '');
      body.status = String(ev.status || 'confirmed').toLowerCase();
      body.statusRaw = String(ev.statusRaw || '');
      body.recurrenceId = ev.recurrenceId ? String(ev.recurrenceId) : null;
      body.recurrenceIdRaw = String(ev.recurrenceIdRaw || '');
      body.extraProps = Array.isArray(ev.extraProps) ? ev.extraProps.slice() : [];
    }
    if (ev.allDay) {
      body.start = { date: String(ev.start).slice(0, 10), dateTime: null, timeZone: null };
      body.end = { date: String(ev.end).slice(0, 10), dateTime: null, timeZone: null };
    } else {
      const tz = DU.localTimeZone();
      body.start = { dateTime: DU.toGoogleDateTime(new Date(ev.start)), timeZone: tz, date: null };
      body.end = { dateTime: DU.toGoogleDateTime(new Date(ev.end)), timeZone: tz, date: null };
    }
    /* Undo 必須能還原「原本沒有重複」與「原本沒有提醒」兩種狀態；
       但單次例外事件不可送出 recurrence，否則會誤改整串。 */
    if (opts.includeRecurrence !== false) {
      body.recurrence = Array.isArray(ev.recurrence)
        ? ev.recurrence.slice()
        : (ev.recurrence ? [String(ev.recurrence)] : []);
    }
    if (opts.includeReminders !== false) {
      body.reminders = ev.reminders && typeof ev.reminders === 'object'
        ? JSON.parse(JSON.stringify(ev.reminders))
        : { useDefault: false, overrides: [] };
    }
    return body;
  }

  async function removeCreatedEvent(ref) {
    if (!ref || !ref.eventId) throw new Error(T.undoMissingEventId || '缺少事件識別，無法復原');
    assertApiOk(await API.remove({ calendarId: ref.calendarId, accountId: ref.accountId, eventId: ref.eventId }), T.undoFailed || '復原失敗：請稍後再試');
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

  /* 「回到今天」按鈕：平常反灰不可用，顯示頁離開當月或當週時才點亮 */
  function isViewingToday() {
    const v = state.settings.view;
    const today = new Date();
    if (v.mode === 'week') {
      const tk = DU.ymd(today);
      return DU.weekDays(state.cursor, v.weekStartsOn).some((d) => DU.ymd(d) === tk);
    }
    return state.cursor.getFullYear() === today.getFullYear()
      && state.cursor.getMonth() === today.getMonth();
  }

  function updateTodayBtnState() {
    if (!els.btnToday) return;
    const onToday = isViewingToday();
    els.btnToday.disabled = onToday;
    els.btnToday.classList.toggle('is-disabled', onToday);
    els.btnToday.setAttribute('aria-disabled', onToday ? 'true' : 'false');
  }

  function render() {
    const v = state.settings.view;
    const { days, rows } = visibleDays();
    updateTodayBtnState();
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

  /* 無可用來源時，依使用者選定的來源給出可理解的提示，而不是一律說 Google 未連線 */
  function noSourceStatusKey() {
    if (API.store.sourceType === 'local') return 'statusLocalMissing';
    if (API.store.sourceType === 'ics') return 'statusIcsMissing';
    return 'statusNotConnected';
  }

  async function refreshEvents() {
    const loadSeq = ++state.loadSeq;
    const isCurrentLoad = () => state.loadSeq === loadSeq;
    if (!API.store.connected) {
      if (!isCurrentLoad()) return;
      API.store.events = [];
      render();
      setStatus(noSourceStatusKey());
      return;
    }
    const { days } = visibleDays();
    const pinnedFailure = isFailureStatus(state.status);
    if (!pinnedFailure) setStatus('statusSyncing');
    const statusVersionAtStart = state.statusVersion;
    try {
      const loaded = await API.loadEvents(days, isCurrentLoad);
      if (!isCurrentLoad() || loaded === null) return;
      render();
      /* 寫入失敗可能與本次載入並行發生；不可用「已同步」蓋掉失敗提示。 */
      if (pinnedFailure || state.statusVersion !== statusVersionAtStart) return;
      const errs = Array.isArray(API.store.icsErrors) ? API.store.icsErrors : [];
      if (errs.length) {
        setStatus('statusSyncedWithErrors', API.store.events.length, errs.length);
        setSyncHintText(errs.map((e) => (e && e.message) ? e.message : String(e)).join('；'));
      } else {
        setStatus('statusSynced', API.store.events.length);
        setSyncHint(API.store.route === 'ics'
          ? 'icsSynced'
          : (API.store.route === 'local'
            ? (API.store.sourceType === 'local' ? 'localSynced' : 'localFallbackHint')
            : 'googleSynced'));
      }
    } catch (err) {
      if (!isCurrentLoad()) return;
      const msg = String(err.message || err);
      if (isAuthExpiredError(err)) {
        setStatus('statusAuthExpired');
        setSyncHintText('');
      } else {
        setStatus('statusSyncFailed', msg);
      }
      render();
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
      if (!API.store.connected) {
        setStatus(noSourceStatusKey());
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
          if (result.action === 'delete') await doDelete(ev, result.deleteScope || 'series');
          else if (result.action === 'save') {
            if (result.mode === 'create') await doCreate(result, result.fromCopy ? 'copiedEvent' : 'created');
            else await doUpdate(ev, result.body, result.saveScope || 'all', result.recurrenceTouched, result.targetCalendarId, result.colorPicked);
          }
        }
      });
    } catch (err) {
      showClickError('handleEventClick', err);
    }
  }

  function localMainName(file) {
    const s = String(file || '').trim();
    if (!s) return '';
    return s.split(/[\\/]/).pop() || s;
  }

  async function currentCalendars() {
    const base = (API.store.calendars && API.store.calendars.length) ? API.store.calendars.slice() : [];
    if (API.store.sourceType === 'local') {
      if (!API.store.localConfigured) return [];
      if (!API.store.localFile) {
        try {
          const info = await window.api.local.list();
          API.store.localFile = (info && info.file) || '';
          API.store.localConfigured = Boolean(info && info.configured);
        } catch { /* keep fallback */ }
      }
      return [{
        id: 'local', key: 'local',
        name: localMainName(API.store.localFile) || T.localCalendar,
        title: API.store.localFile || '',
        writable: true,
        local: true
      }];
    }
    if (API.store.sourceType === 'ics') {
      return [{ id: 'ics', key: 'ics', name: T.icsSubscription || 'ICS 訂閱', writable: false }];
    }
    const extra = [];
    if (API.store.localEnabled && API.store.localConfigured) {
      extra.push({
        id: 'local', key: 'local',
        name: localMainName(API.store.localFile) || T.localCalendar,
        title: API.store.localFile || '',
        writable: true,
        local: true
      });
    }
    const visibleIcs = (API.store.icsSources || []).some((src) => src && src.enabled !== false && src.showInGoogle === true);
    if (visibleIcs) {
      extra.push({ id: 'ics', key: 'ics', name: T.icsSubscription || 'ICS 訂閱', writable: false, sourceType: 'ics' });
    }
    const all = base.concat(extra);
    return all.length ? all : [{ id: 'primary', key: 'primary', name: T.primaryCalendar, writable: true }];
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
      const ref = createdEventRef(res, calendarId, accountId, API.store.sourceType);
      if (ref.eventId) {
        const action = { key: eventActionKey(ref, ref.eventId), run: () => removeCreatedEvent(ref) };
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

  async function doUpdate(ev, body, saveScope = 'all', recurrenceTouched = false, targetCalendarId = '', colorPicked = false) {
    try {
      let calendarId = ev.key || ev.calendarId;
      const targetId = ev.id;
      const destCalendarId = String(targetCalendarId || '').trim();
      let movedFrom = '';
      if (destCalendarId && calendarId && destCalendarId !== calendarId) {
        const srcAccount = String(calendarId).includes('::') ? String(calendarId).split('::')[0] : '';
        const destAccount = String(destCalendarId).includes('::') ? String(destCalendarId).split('::')[0] : '';
        if (ev.sourceType === 'google' && !ev.recurringEventId) {
          await API.moveEvent({
            calendarId,
            eventId: ev.id,
            destination: destCalendarId,
            accountId: ev.accountId
          });
          movedFrom = calendarId;
          calendarId = destCalendarId;
        } else {
          setStatusText(T.moveUnsupported || '此行程不支援變更行事曆');
          return { ok: false };
        }
      }
      const uid = ev.uid || String(ev.recurringEventId || '').split('::')[0];
      const originalRecurrence = Array.isArray(ev.recurrence)
        ? ev.recurrence.slice()
        : (ev.recurrence ? [String(ev.recurrence)] : []);
      const title = String((body && body.summary) || ev.title || T.untitledEvent || '');
      let googleMaster = null;
      if (ev.sourceType === 'google' && ev.recurringEventId && saveScope === 'future') {
        googleMaster = await API.getOne({ calendarId, accountId: ev.accountId, eventId: ev.recurringEventId });
        if (!googleMaster) {
          const m = T.saveFailed ? T.saveFailed('找不到系列主事件') : '找不到系列主事件';
          setStatus('saveFailed', m);
          return { ok: false, error: m };
        }
      }
      const firstFuture = Boolean(ev.recurringEventId) && saveScope === 'future'
        && isFirstOccurrence(ev, body && body.start ? String(body.start.date || body.start.dateTime || '') : ev.start, googleMaster && googleMaster.start);
      const effectiveSaveScope = firstFuture ? 'all' : saveScope;
      /* 本地日曆：此及後續→截斷母序列，並以新 UID 建立後續序列。 */
      if (ev.sourceType === 'local' && ev.recurringEventId && saveScope === 'future' && !firstFuture) {
        const cut = localSeriesCut(ev, body && body.start ? String(body.start.date || body.start.dateTime || '') : String(ev.start || ''));
        const editedStart = body && body.start ? String(body.start.date || body.start.dateTime || '') : '';
        const split = truncateLocalSeries(ev, cut, editedStart);
        const newUid = newLocalUid();
        const nextBody = JSON.parse(JSON.stringify(body));
        nextBody.uid = newUid;
        delete nextBody.iCalUID;
        const editedRecurrence = Array.isArray(body.recurrence)
          ? body.recurrence.slice()
          : (body.recurrence ? [String(body.recurrence)] : []);
        nextBody.recurrence = recurrenceTouched ? editedRecurrence : split.newRecurrence;
        assertApiOk(await window.api.local.split({
          masterUid: uid,
          masterRecurrence: split.oldRecurrence,
          create: nextBody,
          cut
        }), T.saveFailed ? T.saveFailed('') : '');
        API.clearRangeCache();
        await refreshEvents();
        const before = [localMasterSnapshot(ev, uid, originalRecurrence)];
        const childStart = nextBody.start || {};
        const childEnd = nextBody.end || {};
        const after = [
          localMasterSnapshot(ev, uid, split.oldRecurrence),
          localEventSnapshot({
            title: String(nextBody.summary || ev.title || ''),
            description: String(nextBody.description || ''),
            location: String(nextBody.location || ''),
            allDay: Boolean(childStart.date),
            start: String(childStart.date || childStart.dateTime || ''),
            end: String(childEnd.date || childEnd.dateTime || ''),
            recurrence: split.newRecurrence,
            reminders: nextBody.reminders || null
          }, newUid, split.newRecurrence)
        ];
        const action = {
          key: eventActionKey(ev, targetId),
          label: actionLabel('拆分', ev),
          before,
          after,
          run: async () => restoreLocalSnapshot(before, after)
        };
        pushUndo(action);
        setReceiptStatus('updatedReceipt', action, title);
        return;
      }
      /* Google 日曆：此及後續→截斷舊系列，並建立新系列。 */
      if (ev.sourceType === 'google' && ev.recurringEventId && saveScope === 'future' && !firstFuture) {
        const masterId = ev.recurringEventId;
        const master = googleMaster;
        if (!master) {
          const m = T.saveFailed ? T.saveFailed('找不到系列主事件') : '找不到系列主事件';
          setStatus('saveFailed', m);
          return { ok: false, error: m };
        }
        const splitOccurrence = googleSplitOccurrence(ev, body);
        if (!splitOccurrence) {
          const m = T.saveFailed ? T.saveFailed('拆分後的起訖時間不完整') : '拆分後的起訖時間不完整';
          setStatus('saveFailed', m);
          return { ok: false, error: m };
        }
        const split = googleFutureSplit(master, splitOccurrence);
        if (!split) {
          const m = T.saveFailed ? T.saveFailed('此系列沒有可截斷的重複規則') : '此系列沒有可截斷的重複規則';
          setStatus('saveFailed', m);
          return { ok: false, error: m };
        }
        const exceptionRoute = googleSplitExceptions(
          googleSeriesExceptions(API.store.events, masterId),
          googleCutYmd(ev)
        );
        if (exceptionRoute.after.length) {
          const m = T.saveFailed ? T.saveFailed('拆分點後仍有例外行程，請先處理例外後再拆分') : '拆分點後仍有例外行程，請先處理例外後再拆分';
          setStatus('saveFailed', m);
          return { ok: false, error: m };
        }
        const beforeRecurrence = Array.isArray(master.recurrence)
          ? master.recurrence.slice()
          : (master.recurrence ? [String(master.recurrence)] : []);
        const masterIdToUse = master.id || masterId;
        assertApiOk(await API.update({
          calendarId,
          accountId: ev.accountId,
          eventId: masterIdToUse,
          patch: { recurrence: split.oldRecurrence }
        }), T.saveFailed ? T.saveFailed('') : '');
        let created;
        try {
          created = await API.create({
            calendarId,
            accountId: ev.accountId,
            event: { ...body, recurrence: split.newRecurrence }
          });
          assertApiOk(created, T.saveFailed ? T.saveFailed('') : '');
        } catch (createErr) {
          try {
            assertApiOk(await API.update({
              calendarId,
              accountId: ev.accountId,
              eventId: masterIdToUse,
              patch: { recurrence: beforeRecurrence }
            }), T.saveFailed ? T.saveFailed('') : '');
          } catch (rollbackErr) {
            const message = `${String(createErr.message || createErr)}；回滾母事件失敗：${String(rollbackErr.message || rollbackErr)}`;
            setStatus('saveFailed', message);
            return { ok: false, error: message };
          }
          throw createErr;
        }
        API.clearRangeCache();
        await refreshEvents();
        const action = {
          key: eventActionKey(ev, targetId),
          label: actionLabel('拆分', ev),
          run: async () => {
            if (created && created.eventId) {
              assertApiOk(await API.remove({
                calendarId,
                accountId: ev.accountId,
                eventId: created.eventId
              }), T.deleteFailed ? T.deleteFailed('') : '');
            }
            assertApiOk(await API.update({
              calendarId,
              accountId: ev.accountId,
              eventId: masterIdToUse,
              patch: { recurrence: beforeRecurrence }
            }), T.saveFailed ? T.saveFailed('') : '');
          }
        };
        pushUndo(action);
        setReceiptStatus('updatedReceipt', action, title);
        return { ok: true };
      }
      /* 本地日曆：僅此行程→主事件加 EXDATE 並另建單次事件；
         其餘→整串保存。 */
      let updatedSeriesStart = '';
      let updatedSeriesEnd = '';
      if (ev.sourceType === 'local' && ev.recurringEventId) {
        if (saveScope === 'instance') {
          const original = [localMasterSnapshot(ev, uid, originalRecurrence)];
          const exdateRecurrence = recurrenceWithExdate(ev);
          assertApiOk(await window.api.local.save({
            eventId: 'ics:' + uid,
            body: { recurrence: exdateRecurrence }
          }), T.saveFailed ? T.saveFailed('') : '');
          const single = { ...body };
          delete single.recurrence;
          delete single.uid;
          delete single.iCalUID;
          const created = await window.api.local.save({ body: single });
          assertApiOk(created, T.saveFailed ? T.saveFailed('') : '');
          API.clearRangeCache();
          await refreshEvents();
          const createdUid = String((created && created.eventId) || '').replace(/^ics:/, '');
          const singleStart = single.start || {};
          const singleEnd = single.end || {};
          const after = [
            localMasterSnapshot(ev, uid, exdateRecurrence),
            localEventSnapshot({
              title: String(single.summary || ev.title || ''),
              description: String(single.description || ''),
              location: String(single.location || ''),
              allDay: Boolean(singleStart.date),
              start: String(singleStart.date || singleStart.dateTime || ''),
              end: String(singleEnd.date || singleEnd.dateTime || ''),
              recurrence: null,
              reminders: single.reminders || null
            }, createdUid, null)
          ];
          const action = {
            key: eventActionKey(ev, targetId),
            label: actionLabel('更新', ev),
            before: original,
            after,
            run: async () => restoreLocalSnapshot(original, after)
          };
          pushUndo(action);
          setReceiptStatus('updatedReceipt', action, title);
          return;
        }
        const allDay = /^\d{4}-\d{2}-\d{2}$/.test(String(ev.masterStart));
        const occurrenceStart = String(ev.start || '');
        const occurrenceEnd = String(ev.end || '');
        const editedStart = body && body.start ? String(body.start.date || body.start.dateTime || '') : '';
        const editedEnd = body && body.end ? String(body.end.date || body.end.dateTime || '') : '';
        const startChanged = Boolean(editedStart && occurrenceStart && editedStart !== occurrenceStart);
        const endChanged = Boolean(editedEnd && occurrenceEnd && editedEnd !== occurrenceEnd);
        const masterStart = DU.toDate(ev.masterStart || occurrenceStart, allDay);
        const masterEnd = DU.toDate(ev.masterEnd || occurrenceEnd, allDay);
        const editedStartDate = DU.toDate(startChanged ? editedStart : occurrenceStart, allDay);
        const editedEndDate = DU.toDate(endChanged ? editedEnd : occurrenceEnd, allDay);
        let spanMs = masterStart && masterEnd ? masterEnd.getTime() - masterStart.getTime() : 0;
        if (endChanged && editedStartDate && editedEndDate) {
          spanMs = editedEndDate.getTime() - editedStartDate.getTime();
        }
        spanMs = Math.max(0, spanMs);
        const nextStartDate = startChanged ? editedStartDate : masterStart;
        const nextEndDate = nextStartDate ? new Date(nextStartDate.getTime() + spanMs) : null;
        const pad2 = (n) => String(n).padStart(2, '0');
        const dateTimeOf = (d) => `${DU.ymd(d)}T${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`;
        updatedSeriesStart = nextStartDate ? (allDay ? DU.ymd(nextStartDate) : dateTimeOf(nextStartDate)) : String(ev.masterStart || occurrenceStart);
        updatedSeriesEnd = nextEndDate ? (allDay ? DU.ymd(nextEndDate) : dateTimeOf(nextEndDate)) : String(ev.masterEnd || occurrenceEnd);
        body = {
          ...body,
          start: allDay
            ? { date: updatedSeriesStart, dateTime: null, timeZone: null }
            : { dateTime: updatedSeriesStart, timeZone: DU.localTimeZone(), date: null },
          end: allDay
            ? { date: updatedSeriesEnd, dateTime: null, timeZone: null }
            : { dateTime: updatedSeriesEnd, timeZone: DU.localTimeZone(), date: null }
        };
      }
      const before = JSON.parse(JSON.stringify(ev));
      const localBefore = ev.sourceType === 'local' ? [localMasterSnapshot(ev, uid, originalRecurrence)] : null;
      const seriesUpdate = Boolean(ev.recurringEventId) && effectiveSaveScope !== 'instance';
      const updateId = resolveMutationEventId(ev, effectiveSaveScope, targetId, 'all');
      let updated;
      try {
        let updatePatch = body;
        if (movedFrom && !colorPicked) {
          /* Google 不接受空 colorId；不传该字段即保留原色，界面再按新日历色显示 */
          updatePatch = { ...body };
          delete updatePatch.colorId;
        }
        updated = await API.update({ calendarId, accountId: ev.accountId, eventId: updateId, patch: updatePatch });
        assertApiOk(updated, T.saveFailed ? T.saveFailed('') : '');
      } catch (updateErr) {
        const m = String(updateErr.message || updateErr);
        setStatus('saveFailed', m);
        return { ok: false, error: m };
      }
      API.clearRangeCache();
      try {
        await refreshEvents();
      } catch (refreshErr) {
        const m = String(refreshErr.message || refreshErr);
        setStatus('saveFailed', m);
        return { ok: false, error: m };
      }
      const afterEvent = {
        ...before,
        title: String((body && body.summary) || before.title || ''),
        description: String((body && body.description) || before.description || ''),
        location: String((body && body.location) || before.location || ''),
        allDay: body && body.start ? Boolean(body.start.date) : before.allDay,
        start: body && body.start ? String(body.start.date || body.start.dateTime || before.start) : before.start,
        end: body && body.end ? String(body.end.date || body.end.dateTime || before.end) : before.end,
        recurrence: body && body.recurrence !== undefined
          ? (Array.isArray(body.recurrence) ? body.recurrence.slice() : (body.recurrence ? [String(body.recurrence)] : null))
          : before.recurrence
      };
      /* 本地重複事件是「實例」語意；寫回快照要用母事件起止，
         否則全天的 DTEND 會被 body 的 exclusive 日期再推後一天。 */
      if (ev.sourceType === 'local' && ev.recurringEventId) {
        afterEvent.start = updatedSeriesStart || String(ev.masterStart || ev.start || '');
        afterEvent.end = updatedSeriesEnd || String(ev.masterEnd || ev.end || '');
        afterEvent.allDay = /^\d{4}-\d{2}-\d{2}$/.test(afterEvent.start);
      }
      if (movedFrom) {
        afterEvent.key = calendarId;
        afterEvent.calendarId = String(calendarId).split('::').pop();
      }
      const localAfter = ev.sourceType === 'local' ? [localEventSnapshot(afterEvent, uid, afterEvent.recurrence)] : null;
      const action = {
        key: eventActionKey(ev, targetId),
        label: actionLabel('更新', ev),
        before: localBefore,
        after: localAfter,
        run: async () => {
          if (ev.sourceType === 'local') return restoreLocalSnapshot(localBefore, localAfter);
          if (movedFrom) {
            await API.moveEvent({
              calendarId,
              eventId: updateId,
              destination: movedFrom,
              accountId: ev.accountId
            });
          }
          return assertApiOk(await API.update({
            calendarId: movedFrom || calendarId,
            patch: eventBody(before, {
              includeRecurrence: !ev.recurringEventId || seriesUpdate,
              includeReminders: !ev.recurringEventId || Boolean(before.reminders)
            })
          }), T.saveFailed ? T.saveFailed('') : '');
        }
      };
      pushUndo(action);
      setReceiptStatus('updatedReceipt', action, title);
    } catch (err) {
      clearSyncHintForError();
      setStatus('saveFailed', String(err.message || err));
    }
  }

  async function doDelete(ev, deleteScope = 'series') {
    try {
      const calendarId = ev.key || ev.calendarId;
      const targetId = ev.id;
      let googleMaster = null;
      if (ev.sourceType === 'google' && ev.recurringEventId && deleteScope === 'future') {
        googleMaster = await API.getOne({ calendarId, accountId: ev.accountId, eventId: ev.recurringEventId });
        if (!googleMaster) throw new Error(T.deleteFailed ? T.deleteFailed('找不到系列主事件') : '找不到系列主事件');
      }
      const firstFuture = Boolean(ev.recurringEventId) && deleteScope === 'future'
        && isFirstOccurrence(ev, ev.start, googleMaster && googleMaster.start);
      const effectiveDeleteScope = firstFuture ? 'series' : deleteScope;
      const deleteId = resolveMutationEventId(ev, effectiveDeleteScope, targetId, 'series');
      const uid = ev.uid || String(ev.recurringEventId || '').split('::')[0];
      const originalRecurrence = Array.isArray(ev.recurrence)
        ? ev.recurrence.slice()
        : (ev.recurrence ? [String(ev.recurrence)] : []);
      const title = String(ev.title || T.untitledEvent || '');
      if (ev.sourceType === 'local' && ev.recurringEventId && deleteScope === 'future' && !firstFuture) {
        const cut = localSeriesCut(ev, ev.start);
        const split = truncateLocalSeries(ev, cut);
        assertApiOk(await window.api.local.split({
          masterUid: uid,
          masterRecurrence: split.oldRecurrence,
          cut
        }), T.deleteFailed ? T.deleteFailed('') : '');
        API.clearRangeCache();
        await refreshEvents();
        const before = [localMasterSnapshot(ev, uid, originalRecurrence)];
        const after = [localMasterSnapshot(ev, uid, split.oldRecurrence)];
        const action = {
          key: eventActionKey(ev, targetId),
          label: actionLabel('刪除', ev),
          before,
          after,
          run: async () => restoreLocalSnapshot(before, after)
        };
        pushUndo(action);
        setReceiptStatus('deletedReceipt', action, title);
        return;
      }
      /* Google 日曆：刪除此及後續→只截斷舊系列，不刪除整個系列。 */
      if (ev.sourceType === 'google' && ev.recurringEventId && deleteScope === 'future' && !firstFuture) {
        const masterId = ev.recurringEventId;
        const master = googleMaster;
        if (!master) throw new Error(T.deleteFailed ? T.deleteFailed('找不到系列主事件') : '找不到系列主事件');
        const split = googleFutureSplit(master, ev);
        if (!split) throw new Error(T.deleteFailed ? T.deleteFailed('此系列沒有可截斷的重複規則') : '此系列沒有可截斷的重複規則');
        const beforeRecurrence = Array.isArray(master.recurrence)
          ? master.recurrence.slice()
          : (master.recurrence ? [String(master.recurrence)] : []);
        const masterIdToUse = master.id || masterId;
        const exceptionQuery = await googleSeriesExceptionsForDelete(master, masterId, calendarId);
        if (!exceptionQuery.complete) {
          throw new Error(exceptionQuery.error || (T.deleteFailed ? T.deleteFailed('系列例外查詢不完整，已中止刪除') : '系列例外查詢不完整，已中止刪除'));
        }
        const exceptionRoute = googleSplitExceptions(
          exceptionQuery.exceptions,
          googleCutYmd(ev)
        );
        const cancelledExceptions = [];
        try {
          for (const item of exceptionRoute.after) {
            const exceptionId = String(item && item.id || '');
            if (!exceptionId) continue;
            assertApiOk(await API.update({
              calendarId,
              accountId: ev.accountId,
              eventId: exceptionId,
              patch: { status: 'cancelled' }
            }), T.deleteFailed ? T.deleteFailed('') : '');
            cancelledExceptions.push({ id: exceptionId, patch: googleExceptionPatch(item) });
          }
          assertApiOk(await API.update({
            calendarId,
            accountId: ev.accountId,
            eventId: masterIdToUse,
            patch: { recurrence: split.oldRecurrence }
          }), T.deleteFailed ? T.deleteFailed('') : '');
        } catch (deleteErr) {
          let restoreFailed = false;
          for (const item of cancelledExceptions.slice().reverse()) {
            try {
              assertApiOk(await API.update({
                calendarId,
                accountId: ev.accountId,
                eventId: item.id,
                patch: item.patch
              }), T.undoFailed || '復原失敗：請稍後再試');
            } catch {
              restoreFailed = true;
            }
          }
          if (restoreFailed) {
            throw new Error(`${String(deleteErr.message || deleteErr)}；部分例外還原失敗，請重新整理後確認`);
          }
          throw deleteErr;
        }
        API.clearRangeCache();
        await refreshEvents();
        const action = {
          key: eventActionKey(ev, targetId),
          label: actionLabel('刪除', ev),
          run: async () => {
            assertApiOk(await API.update({
              calendarId,
              accountId: ev.accountId,
              eventId: masterIdToUse,
              patch: { recurrence: beforeRecurrence }
            }), T.deleteFailed ? T.deleteFailed('') : '');
            for (const item of cancelledExceptions) {
              assertApiOk(await API.update({
                calendarId,
                accountId: ev.accountId,
                eventId: item.id,
                patch: item.patch
              }), T.undoFailed || '復原失敗：請稍後再試');
            }
          }
        };
        pushUndo(action);
        setReceiptStatus('deletedReceipt', action, title);
        return;
      }
      if (ev.sourceType === 'local' && ev.recurringEventId && deleteScope === 'instance') {
        const original = [localMasterSnapshot(ev, uid, originalRecurrence)];
        const exdateRecurrence = recurrenceWithExdate(ev);
        assertApiOk(await window.api.local.save({
          eventId: 'ics:' + uid,
          body: { recurrence: exdateRecurrence }
        }), T.deleteFailed ? T.deleteFailed('') : '');
        API.clearRangeCache();
        await refreshEvents();
        const after = [localMasterSnapshot(ev, uid, exdateRecurrence)];
        const action = {
          key: eventActionKey(ev, targetId),
          label: actionLabel('刪除', ev),
          before: original,
          after,
          run: async () => restoreLocalSnapshot(original, after)
        };
        pushUndo(action);
        setReceiptStatus('deletedReceipt', action, title);
        return;
      }
      const before = JSON.parse(JSON.stringify(ev));
      const googleEvent = ev.sourceType === 'google'
        || (!ev.sourceType && API.store.sourceType === 'google');
      if (googleEvent) {
        /* 以 cancelled 狀態刪除，保留事件識別與系列關係，Undo 可原地恢復。 */
        assertApiOk(await API.update({
          calendarId,
          accountId: ev.accountId,
          eventId: deleteId,
          patch: { status: 'cancelled' }
        }), T.deleteFailed ? T.deleteFailed('') : '');
      } else {
        assertApiOk(await API.remove({ calendarId, accountId: ev.accountId, eventId: deleteId }), T.deleteFailed ? T.deleteFailed('') : '');
      }
      API.clearRangeCache();
      await refreshEvents();
      const action = {
        key: eventActionKey(ev, targetId),
        label: actionLabel('刪除', ev),
        run: async () => {
          if (googleEvent) {
            return assertApiOk(await API.update({
              calendarId,
              accountId: ev.accountId,
              eventId: deleteId,
              patch: { status: 'confirmed' }
            }), T.undoFailed || '復原失敗：請稍後再試');
          }
          return assertApiOk(await API.create({
            calendarId,
            accountId: ev.accountId,
            event: eventBody(before)
          }), T.createFailed ? T.createFailed('') : '');
        }
      };
      pushUndo(action);
      setReceiptStatus('deletedReceipt', action, title);
    } catch (err) {
      clearSyncHintForError();
      setStatus('deleteFailed', String(err.message || err));
    }
  }

  async function handleEventDrop(payload, targetKey, options = {}) {
    const payloadKey = payload.key || payload.calendarId || '';
    const ev = API.store.events.find((e) => e.id === payload.id && (!payloadKey || (e.key || e.calendarId) === payloadKey))
      || API.store.events.find((e) => e.id === payload.id);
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
      if (options.copy && ev.recurringEventId) {
        const answer = await window.CW.dialog.confirm(T.confirmCopyRecurring || '這是重複行程的一次，將複製為獨立單次行程。繼續？', {
          okText: T.confirm || '確認',
          cancelText: T.cancel || '取消'
        });
        if (!answer) return;
      }
      if (options.copy) {
        const res = await copyEvent(ev, delta);
        API.clearRangeCache();
        await refreshEvents();
        const ref = createdEventRef(res, calendarId, ev.accountId, ev.sourceType || API.store.sourceType);
        if (ref.eventId) {
          const action = { key: eventActionKey(ref, ref.eventId), run: () => removeCreatedEvent(ref) };
          pushUndo(action);
          setReceiptStatus(ev.recurringEventId ? 'copyRecurringReceipt' : 'copyReceipt', action, title, targetKey);
        } else {
          setStatus('copyNoUndo', title);
        }
        return;
      }
      if (ev.recurringEventId) {
        const answer = await window.CW.dialog.confirm(T.confirmMoveInstance, {
          okText: T.confirm || '確認',
          cancelText: T.cancel || '取消'
        });
        if (!answer) return;
        if (ev.sourceType === 'local') {
          const base = DU.toDate(ev.start, ev.allDay);
          const end = DU.toDate(ev.end, ev.allDay);
          if (!base || !end) return;
          const nextStart = DU.addDays(base, delta);
          const nextEnd = DU.addDays(end, delta);
          const movedBody = eventBody({
            ...ev,
            start: ev.allDay ? DU.ymd(nextStart) : nextStart.toISOString(),
            end: ev.allDay ? DU.ymd(nextEnd) : nextEnd.toISOString()
          }, { includeRecurrence: false, includeReminders: Boolean(ev.reminders) });
          await doUpdate(ev, movedBody, 'instance');
          return;
        }
        const moved = await moveSingleInstance(ev, delta);
        API.clearRangeCache();
        await refreshEvents();
        const action = {
          key: eventActionKey(ev, ev.id),
          run: async () => assertApiOk(await API.update({
            calendarId,
            accountId: ev.accountId,
            eventId: ev.id,
            patch: eventBody(moved.before, {
              includeRecurrence: false,
              includeReminders: Boolean(moved.before.reminders)
            })
          }), T.saveFailed ? T.saveFailed('') : '')
        };
        pushUndo(action);
        setReceiptStatus('moveReceipt', action, title, targetKey);
        return;
      }
      const beforeMove = JSON.parse(JSON.stringify(ev));
      await moveWholeEvent(ev, delta);
      API.clearRangeCache();
      await refreshEvents();
      const action = { key: eventActionKey(ev, ev.id), run: async () => assertApiOk(await API.update({ calendarId, accountId: ev.accountId, eventId: ev.id, patch: eventBody(beforeMove) }), T.saveFailed ? T.saveFailed('') : '') };
      pushUndo(action);
      setReceiptStatus('moveReceipt', action, title, targetKey);
    } catch (err) {
      clearSyncHintForError();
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
    if (API.store.sourceType === 'local' || ev.sourceType === 'local') {
      assertApiOk(await window.api.local.save({ eventId: ev.id, body: patch }), T.saveFailed ? T.saveFailed('') : '');
      return;
    }
    assertApiOk(await API.update({ calendarId: ev.key || ev.calendarId, accountId: ev.accountId, eventId: ev.id, patch }), T.saveFailed ? T.saveFailed('') : '');
  }

  async function moveSingleInstance(ev, delta) {
    const calendarId = ev.key || ev.calendarId;
    const before = JSON.parse(JSON.stringify(ev));
    const base = DU.toDate(ev.start, ev.allDay);
    const patch = {};
    if (ev.allDay) {
      patch.start = { date: DU.ymd(DU.addDays(base, delta)), dateTime: null, timeZone: null };
      patch.end = { date: DU.ymd(DU.addDays(DU.parseYmd(ev.end), delta)), dateTime: null, timeZone: null };
    } else {
      patch.start = { dateTime: DU.toGoogleDateTime(DU.addDays(new Date(ev.start), delta)), timeZone: DU.localTimeZone(), date: null };
      patch.end = { dateTime: DU.toGoogleDateTime(DU.addDays(new Date(ev.end), delta)), timeZone: DU.localTimeZone(), date: null };
    }
    /* 直接修改實例本身，讓 Google 建立單次例外；不再用 EXDATE + 新事件模擬。 */
    assertApiOk(await API.update({
      calendarId,
      accountId: ev.accountId,
      eventId: ev.id,
      patch
    }), T.saveFailed ? T.saveFailed('') : '');
    return { before };
  }

  async function copyEvent(ev, delta) {
    /* Deep-copy the source before building the new payload: drag-copy must never mutate the parent event. */
    const src = JSON.parse(JSON.stringify(ev));
    const body = { summary: src.title, location: src.location, description: src.description };
    /* 顏色是事件層級欄位：拖曳複製必須一併帶入，否則本地日曆會回退成母體色、雲端會回退成日曆色 */
    if (src.color) body.color = String(src.color).toUpperCase();
    if (src.reminders) body.reminders = JSON.parse(JSON.stringify(src.reminders));
    /* 複製「重複主事件」時保留 RRULE；複製「單次實例」則刻意只產生單次行程 */
    if (!src.recurringEventId && Array.isArray(src.recurrence) && src.recurrence.length) {
      body.recurrence = src.recurrence.slice();
    }
    if (src.allDay) {
      body.start = { date: DU.ymd(DU.addDays(DU.parseYmd(src.start), delta)), dateTime: null, timeZone: null };
      body.end = { date: DU.ymd(DU.addDays(DU.parseYmd(src.end), delta)), dateTime: null, timeZone: null };
    } else {
      body.start = { dateTime: DU.toGoogleDateTime(DU.addDays(new Date(src.start), delta)), timeZone: DU.localTimeZone(), date: null };
      body.end = { dateTime: DU.toGoogleDateTime(DU.addDays(new Date(src.end), delta)), timeZone: DU.localTimeZone(), date: null };
    }
    if (API.store.sourceType === 'local' || src.sourceType === 'local') {
      return assertApiOk(await window.api.local.save({ body }), T.createFailed ? T.createFailed('') : '');
    }
    return assertApiOk(await API.create({ calendarId: src.key || src.calendarId, accountId: src.accountId, event: body }), T.createFailed ? T.createFailed('') : '');
  }

  function handleMore(rest) {
    const names = rest.map((e) => {
      const s = DU.toDate(e.start, e.allDay);
      return `· ${e.allDay ? T.allDay : DU.hm(s)} ${e.title}`;
    }).join('\n');
    window.CW.dialog.alert(T.moreEventsAlert(rest.length, names), {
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
      els.searchResults.innerHTML = `<div class="sr-empty">${escapeHtml(String(T[noSourceStatusKey()] || T.notConnectedGoogle))}</div>`;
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
    els.searchRangeLabel.textContent = rangeLabels()[state.searchRange] || T.rangeCurrent;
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
    /* 將 Ctrl/Alt 狀態同步給主進程，邊緣輪詢據此判斷修飾鍵條件 */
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
      if (els.btnToday.disabled) return;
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
        const msg = String(err.message || err);
        if (isAuthExpiredError(err)) setStatus('statusAuthExpired');
        else setStatus('statusSyncFailed', msg);
        render();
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

    /* 搜尋框自身攔截 Esc：主鍵盤處理器會對 input 提前 return，故必須在此先清理並退還焦點 */
    els.search.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape' && e.key !== 'Esc') return;
      if (document.querySelector('.modal, .popover, .confirm-mask')) return;
      e.preventDefault();
      e.stopPropagation();
      els.search.value = '';
      state.searchKw = '';
      els.searchClear.hidden = true;
      els.searchPanel.hidden = true;
      els.searchResults.innerHTML = '';
      els.search.blur();
    }, true);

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
        Object.entries(rangeLabels()).map(([v, l]) => ({ value: v, label: l })),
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
        /* none 模式不在這裡直接降層，交給主進程按游標位置統一收斂，避免抖動。 */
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

    /* 一般熱鍵：只在日曆視窗取得焦點時生效 */
    window.addEventListener('keydown', (e) => {
      /* 設定頁錄鍵中：所有按鍵只歸錄鍵器，不觸發視窗下沉或翻頁 */
      if (document.body.classList.contains('hk-recording')) return;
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
        /* 搜尋框有焦點、有字或面板展開時，Esc 只清理搜尋，不觸發下沉 */
        const searchActive = Boolean(els.search) && (
          document.activeElement === els.search
          || els.search.value.trim() !== ''
          || (els.searchPanel && !els.searchPanel.hidden)
        );
        if (searchActive) {
          e.preventDefault();
          els.search.value = '';
          state.searchKw = '';
          els.searchClear.hidden = true;
          els.searchPanel.hidden = true;
          els.searchResults.innerHTML = '';
          /* 焦點交還行事曆，避免下一次按鍵仍落在已收合的搜尋框 */
          if (els.search) els.search.blur();
          return;
        }
        if (state.settings.appearance.escUnpin === false) return;
        /* 兩段式：第一次掉釘、第二次下沉，冷卻由主進程統一管理 */
        window.api.win.escUnpin().then((r) => {
          if (!r) return;
          state.settings.alwaysOnTop = Boolean(r.pinned);
          applySettings();
        });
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
      if (matchesAccel(e, local.localRaiseOnce)) {
        e.preventDefault();
        if (window.api.win.raiseOnce) window.api.win.raiseOnce();
        return;
      }
      if (matchesAccel(e, local.localPin)) {
        e.preventDefault();
        window.api.win.alwaysOnTop(!state.settings.alwaysOnTop).then(async (on) => {
          state.settings = await window.api.settings.get();
          applySettings();
          if (els.btnPin) els.btnPin.classList.toggle('on', Boolean(on));
        });
        return;
      }
    }, true);
  }

  /* 比對鍵盤事件與 Electron accelerator（例如 Ctrl+Alt+N） */
  function matchesAccel(e, accel) {
    if (!accel || typeof accel !== 'string') return false;
    const parts = accel.split('+').map((x) => x.trim()).filter(Boolean);
    if (!parts.length) return false;
    const rawKey = parts[parts.length - 1];
    const mods = parts.slice(0, -1).map((m) => m.toLowerCase());
    const needCtrl = mods.includes('control') || mods.includes('ctrl');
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
    els.searchPanel = $('search-panel');
    els.searchResults = $('search-results');
    els.searchTitle = $('search-title');
    els.searchRangeBtn = $('search-range-btn');
    els.searchRangeLabel = $('search-range-label');
    els.search = $('search');
    els.searchClear = $('search-clear');
    els.grid = $('grid');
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
            setStatus(noSourceStatusKey());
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
      try {
        await API.loadCalendars();
      } catch (err) {
        if (isAuthExpiredError(err)) setStatus('statusAuthExpired');
        else setStatusText(String(err.message || err));
        render();
      }
      await refreshEvents();
    } else {
      render();
      setStatus(noSourceStatusKey());
    }
  }

  document.addEventListener('DOMContentLoaded', boot);
})();
