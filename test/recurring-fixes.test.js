const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const test = require('node:test');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const appSource = fs.readFileSync(path.join(root, 'src/renderer/app.js'), 'utf8');
const mainSource = fs.readFileSync(path.join(root, 'main.js'), 'utf8');
const apiSource = fs.readFileSync(path.join(root, 'src/renderer/api.js'), 'utf8');
const editorSource = fs.readFileSync(path.join(root, 'src/renderer/editor.js'), 'utf8');

function matchBrace(source, brace) {
  let depth = 0;
  for (let i = brace; i < source.length; i += 1) {
    if (source[i] === '{') depth += 1;
    else if (source[i] === '}') {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  throw new Error('花括號邊界不完整');
}

function extractFunction(source, name) {
  const marker = `function ${name}(`;
  const fnAt = source.indexOf(marker);
  assert.ok(fnAt >= 0, `找不到函式 ${name}`);
  const asyncAt = source.lastIndexOf('async ', fnAt);
  const start = asyncAt >= 0 && asyncAt + 6 === fnAt ? asyncAt : fnAt;
  const brace = source.indexOf('{', start);
  return source.slice(start, matchBrace(source, brace) + 1);
}

function extractArrow(source, marker) {
  const markerAt = source.indexOf(marker);
  assert.ok(markerAt >= 0, `找不到標記 ${marker}`);
  const start = source.indexOf('async (', markerAt);
  const arrow = source.indexOf('=>', start);
  const brace = source.indexOf('{', arrow);
  return source.slice(start, matchBrace(source, brace) + 1);
}

const dateUtils = {
  parseYmd: (s) => new Date(Number(s.slice(0, 4)), Number(s.slice(5, 7)) - 1, Number(s.slice(8, 10))),
  ymd: (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`,
  addDays: (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n),
  toDate: (v) => (v instanceof Date ? new Date(v) : new Date(v)),
  localTimeZone: () => 'Asia/Taipei',
  daysBetween: (a, b) => Math.round((new Date(b.getFullYear(), b.getMonth(), b.getDate()) - new Date(a.getFullYear(), a.getMonth(), a.getDate())) / 86400000),
  startOfDay: (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate())
};

function loadAppHelpers(names, exportName, extra = {}) {
  const context = {
    ...extra,
    DU: dateUtils,
    P: {
      parseRRule: (line) => {
        const body = String(line).replace(/^RRULE:/i, '');
        const bag = Object.fromEntries(body.split(';').map((part) => part.split('=')));
        const freqRaw = String(bag.FREQ || '').toUpperCase();
        const byDay = bag.BYDAY ? bag.BYDAY.split(',') : [];
        const nthMatch = byDay.length === 1 ? /^(-?\d+)([A-Z]{2})$/.exec(byDay[0]) : null;
        return {
          freq: freqRaw === 'MONTHLY' && nthMatch
            ? (Number(nthMatch[1]) === -1 ? 'monthlylast' : 'monthlynth')
            : freqRaw.toLowerCase(),
          customFreq: freqRaw || 'WEEKLY',
          interval: Number(bag.INTERVAL) || 1,
          byDay,
          nth: nthMatch && Number(nthMatch[1]) > 0 ? Number(nthMatch[1]) : 1,
          weekday: nthMatch ? nthMatch[2] : (byDay[0] || 'MO'),
          byMonthDay: Number(bag.BYMONTHDAY) || 0,
          byMonth: Number(bag.BYMONTH) || 0,
          endType: bag.COUNT ? 'count' : (bag.UNTIL ? 'until' : 'never'),
          count: Number(bag.COUNT) || 10,
          until: bag.UNTIL || ''
        };
      },
      buildRRule: (opts) => {
        const parts = [];
        const freq = String(opts.freq || '').toUpperCase();
        if (freq === 'WEEKLY') {
          parts.push('FREQ=WEEKLY');
          if (opts.byDay && opts.byDay.length) parts.push(`BYDAY=${opts.byDay.join(',')}`);
        } else if (freq === 'MONTHLYNTH') {
          parts.push('FREQ=MONTHLY', `BYDAY=${Number(opts.nth) || 1}${opts.weekday || 'MO'}`);
        } else if (freq === 'MONTHLYLAST') {
          parts.push('FREQ=MONTHLY', `BYDAY=-1${opts.weekday || 'MO'}`);
        } else if (freq === 'MONTHLY') {
          parts.push('FREQ=MONTHLY');
          if (opts.byMonthDay) parts.push(`BYMONTHDAY=${opts.byMonthDay}`);
        } else if (freq === 'YEARLY') {
          parts.push('FREQ=YEARLY');
          if (opts.byMonth) parts.push(`BYMONTH=${opts.byMonth}`);
          if (opts.byMonthDay) parts.push(`BYMONTHDAY=${opts.byMonthDay}`);
        } else {
          parts.push(`FREQ=${freq}`);
        }
        if (Number(opts.interval) > 1) parts.push(`INTERVAL=${opts.interval}`);
        if (opts.endType === 'count') parts.push(`COUNT=${opts.count}`);
        else if (opts.endType === 'until') parts.push(`UNTIL=${String(opts.until).replace(/-/g, '')}`);
        return `RRULE:${parts.join(';')}`;
      }
    }
  };
  vm.createContext(context);
  vm.runInContext(`${names.map((name) => extractFunction(appSource, name)).join('\n')}\nthis.fn = ${exportName};`, context);
  return context.fn;
}

function extractEditorFunction(source, name) {
  const marker = `function ${name}(`;
  const fnAt = source.indexOf(marker);
  assert.ok(fnAt >= 0, `找不到函式 ${name}`);
  const paramsAt = source.indexOf('(', fnAt);
  let depth = 0;
  let i = paramsAt;
  for (; i < source.length; i += 1) {
    if (source[i] === '(') depth += 1;
    else if (source[i] === ')') {
      depth -= 1;
      if (depth === 0) {
        i += 1;
        break;
      }
    }
  }
  const brace = source.indexOf('{', i);
  return source.slice(fnAt, matchBrace(source, brace) + 1);
}

function loadEditorHelpers(names, exportName) {
  const parser = {
    buildRRule: (opts) => {
      if (!opts || !opts.freq || opts.freq === 'none') return null;
      const parts = [];
      const freq = String(opts.freq).toUpperCase();
      if (freq === 'WEEKLY') {
        parts.push('FREQ=WEEKLY');
        if (opts.byDay && opts.byDay.length) parts.push(`BYDAY=${opts.byDay.join(',')}`);
      } else if (freq === 'MONTHLYNTH') {
        parts.push('FREQ=MONTHLY', `BYDAY=${Number(opts.nth) || 1}${opts.weekday || 'MO'}`);
      } else if (freq === 'MONTHLYLAST') {
        parts.push('FREQ=MONTHLY', `BYDAY=-1${opts.weekday || 'MO'}`);
      } else if (freq === 'MONTHLY') {
        parts.push('FREQ=MONTHLY');
        if (opts.byMonthDay) parts.push(`BYMONTHDAY=${opts.byMonthDay}`);
      } else if (freq === 'YEARLY') {
        parts.push('FREQ=YEARLY');
        if (opts.byMonth) parts.push(`BYMONTH=${Number(opts.byMonth)}`);
        if (opts.byMonthDay) parts.push(`BYMONTHDAY=${Number(opts.byMonthDay)}`);
      } else {
        parts.push(`FREQ=${freq}`);
      }
      if (Number(opts.interval) > 1) parts.push(`INTERVAL=${opts.interval}`);
      if (opts.endType === 'count' && Number(opts.count) > 0) {
        parts.push(`COUNT=${Math.min(Number(opts.count), 999)}`);
      } else if (opts.endType === 'until' && opts.until) {
        parts.push(`UNTIL=${String(opts.until).replace(/-/g, '')}`);
      }
      return `RRULE:${parts.join(';')}`;
    }
  };
  const context = { DU: dateUtils, P: parser };
  vm.createContext(context);
  vm.runInContext(`${names.map((name) => extractEditorFunction(editorSource, name)).join('\n')}\nthis.fn = ${exportName};`, context);
  return context.fn;
}

test('首筆 future 判定能區分母事件起點與後續實例', () => {
  const fn = loadAppHelpers(['isFirstOccurrence'], 'isFirstOccurrence');
  assert.equal(fn({ masterStart: '2026-12-01T09:00:00', start: '2026-12-01T09:00:00' }, '2026-12-01T09:00:00'), true);
  assert.equal(fn({ masterStart: '2026-12-01T09:00:00', start: '2026-12-08T09:00:00' }, '2026-12-08T09:00:00'), false);
  assert.equal(fn({ originalStartTime: { dateTime: '2026-12-08T09:00:00' }, start: '2026-12-08T11:00:00' }, '2026-12-08T11:00:00', '2026-12-01T09:00:00'), false);
});

test('Google future 拆分在非發生日拒絕拆分', () => {
  const fn = loadAppHelpers(
    ['localExtraDate', 'splitLocalRuleExtras', 'localNthWeekday', 'localRuleDates', 'googleCutYmd', 'googleSeriesExceptions', 'googleSplitExceptions', 'googleFutureSplit'],
    'googleFutureSplit'
  );
  const split = fn({
    start: '2026-12-01T09:00:00',
    allDay: false,
    recurrence: ['RRULE:FREQ=WEEKLY;BYDAY=TU;COUNT=10']
  }, { start: '2026-12-09T09:00:00', allDay: false });
  assert.equal(split, null);
});

test('Google 例外只路由拆分點之後的實例', () => {
  const seriesFn = loadAppHelpers(['googleSeriesExceptions'], 'googleSeriesExceptions');
  const splitFn = loadAppHelpers(['googleCutYmd', 'googleSplitExceptions'], 'googleSplitExceptions');
  const exceptions = splitFn(seriesFn([
    { id: 'master', sourceType: 'google', recurringEventId: null, start: '2026-12-01T09:00:00' },
    { id: 'master_20261210T090000Z', sourceType: 'google', recurringEventId: 'master', start: '2026-12-10T09:00:00' },
    { id: 'exception-one', sourceType: 'google', recurringEventId: 'master', start: '2026-12-12T10:00:00' }
  ], 'master'), '2026-12-10');
  assert.equal(exceptions.after.length, 1);
  assert.equal(exceptions.after[0].id, 'exception-one');
});

test('本地快照保留原始 ICS 時間與狀態欄位', () => {
  const fn = loadAppHelpers(['localEventSnapshot'], 'localEventSnapshot');
  const snap = fn({
    uid: 'local-series',
    title: '標題',
    allDay: true,
    start: '2026-12-10',
    end: '2026-12-11',
    dtstartMode: 'date',
    dtstartRaw: 'DTSTART;VALUE=DATE:20261210',
    dtendRaw: 'DTEND;VALUE=DATE:20261211',
    status: 'tentative',
    statusRaw: 'STATUS:TENTATIVE',
    extraProps: ['X-KEEP:1']
  }, 'local-series', ['RRULE:FREQ=DAILY;COUNT=3']);
  assert.equal(snap.dtstartRaw, 'DTSTART;VALUE=DATE:20261210');
  assert.equal(snap.statusRaw, 'STATUS:TENTATIVE');
  assert.equal(snap.extraProps[0], 'X-KEEP:1');
});

test('本地保存僅在時間或狀態實際變化時清除 raw', async () => {
  const callback = extractArrow(mainSource, "ipcMain.handle('calendar:local:save', ");
  let captured = null;
  const context = {
    localIcsPath: () => 'C:/tmp/local.ics',
    readLocalIcs: async () => ({
      events: [{
        id: 'ics:existing',
        uid: 'existing',
        summary: '舊標題',
        allDay: true,
        start: '2026-12-10',
        end: '2026-12-11',
        dtstartMode: 'date',
        dtstartRaw: 'DTSTART;VALUE=DATE:20261210',
        dtendRaw: 'DTEND;VALUE=DATE:20261211',
        status: 'confirmed',
        statusRaw: 'STATUS:CONFIRMED',
        extraProps: ['X-KEEP:1']
      }]
    }),
    fs: { promises: { mkdir: async () => {}, writeFile: async () => {} } },
    path: { dirname: () => 'C:/tmp' },
    buildLocalIcs: (events) => { captured = events; return 'BEGIN:VCALENDAR\nEND:VCALENDAR\n'; },
    Date,
    Math,
    String,
    Number,
    Boolean,
    Array,
    JSON
  };
  vm.createContext(context);
  vm.runInContext(`this.fn = ${callback};`, context);
  await context.fn(null, {
    eventId: 'ics:existing',
    body: { summary: '同標題', start: { date: '2026-12-10' }, end: { date: '2026-12-11' }, status: 'confirmed' }
  });
  assert.equal(captured[0].dtstartRaw, 'DTSTART;VALUE=DATE:20261210');
  assert.equal(captured[0].statusRaw, 'STATUS:CONFIRMED');
  await context.fn(null, {
    eventId: 'ics:existing',
    body: { summary: '改時間', start: { date: '2026-12-12' }, end: { date: '2026-12-13' }, status: 'tentative' }
  });
  assert.equal(captured[0].dtstartRaw, '');
  assert.equal(captured[0].dtendRaw, '');
  assert.equal(captured[0].statusRaw, '');
});

test('舊刷新回應不覆蓋較新事件與同步狀態', async () => {
  const callback = extractFunction(appSource, 'refreshEvents');
  const store = { connected: true, events: [{ title: 'new' }], icsErrors: [], sourceType: 'google', route: 'google' };
  const state = { status: { key: 'ready', args: [] }, statusVersion: 0, loadSeq: 0 };
  const statuses = [];
  let call = 0;
  const context = {
    state,
    API: {
      store,
      loadEvents: async (days, isCurrent) => {
        call += 1;
        const mine = call;
        await new Promise((resolve) => setTimeout(resolve, mine === 1 ? 30 : 5));
        if (!isCurrent()) return null;
        store.events = [{ title: mine === 1 ? 'old' : 'new' }];
        return store.events;
      }
    },
    visibleDays: () => ({ days: [new Date('2026-12-10')] }),
    isFailureStatus: (entry) => String(entry.key || '') === 'statusSyncFailed',
    setStatus: (key) => {
      state.status = { key, args: [] };
      state.statusVersion += 1;
      statuses.push(key);
    },
    render: () => {},
    setSyncHint: () => {},
    setSyncHintText: () => {},
    T: {},
    noSourceStatusKey: () => 'statusNotConnected',
    Date
  };
  vm.createContext(context);
  vm.runInContext(`this.fn = ${callback};`, context);
  const first = context.fn();
  const second = context.fn();
  await Promise.all([first, second]);
  assert.equal(store.events[0].title, 'new');
  assert.equal(statuses[statuses.length - 1], 'statusSynced');
});

test('Google 拆分切點採用編輯後的起訖與全天語意', () => {
  const fn = loadAppHelpers(['googleSplitOccurrence'], 'googleSplitOccurrence');
  const timed = fn(
    { start: '2026-12-01T09:00:00', end: '2026-12-01T10:00:00', allDay: false },
    { start: { dateTime: '2026-12-10T11:00:00' }, end: { dateTime: '2026-12-10T12:00:00' } }
  );
  assert.equal(timed.start, '2026-12-10T11:00:00');
  assert.equal(timed.end, '2026-12-10T12:00:00');
  assert.equal(timed.allDay, false);
  const allDay = fn(
    { start: '2026-12-01', end: '2026-12-02', allDay: true },
    { start: { date: '2026-12-10' }, end: { date: '2026-12-11' } }
  );
  assert.equal(allDay.start, '2026-12-10');
  assert.equal(allDay.allDay, true);
});

test('Google 例外快照保留完整可還原欄位', () => {
  const fn = loadAppHelpers(['googleExceptionPatch'], 'googleExceptionPatch');
  const snap = fn({
    id: 'exception-one',
    etag: 'etag-one',
    summary: '例外標題',
    description: '例外說明',
    location: '例外地點',
    start: { dateTime: '2026-12-12T10:00:00' },
    end: { dateTime: '2026-12-12T11:00:00' },
    recurrenceId: '2026-12-12T10:00:00.000Z',
    status: 'tentative',
    recurrence: ['RRULE:FREQ=DAILY'],
    recurringEventId: 'master-one'
  });
  assert.equal(snap.summary, '例外標題');
  assert.equal(snap.start.dateTime, '2026-12-12T10:00:00');
  assert.equal(snap.end.dateTime, '2026-12-12T11:00:00');
  assert.equal(snap.recurrenceId, '2026-12-12T10:00:00.000Z');
  assert.equal(snap.status, 'tentative');
  assert.equal(snap.id, undefined);
  assert.equal(snap.etag, undefined);
  assert.equal(snap.recurringEventId, undefined);
});

test('本地例外事件保留同 UID 系列關聯', () => {
  const callback = extractFunction(mainSource, 'localEventToClient');
  const context = {
    customCalendarColor: () => '#111111',
    defaultCalendarColor: () => '#222222',
    untitledEventTitle: () => '未命名',
    String,
    Number,
    Math,
    Array
  };
  vm.createContext(context);
  vm.runInContext(`this.fn = ${callback};`, context);
  const master = context.fn({
    id: 'ics:series-one',
    uid: 'series-one',
    title: '母事件',
    start: '2026-12-01T09:00:00',
    end: '2026-12-01T10:00:00'
  });
  assert.equal(master.id, 'ics:series-one');
  assert.equal(master.recurringEventId, null);
  const exception = context.fn({
    id: 'ics:series-one',
    uid: 'series-one',
    title: '例外事件',
    recurrenceId: '2026-12-10T09:00:00.000Z',
    start: '2026-12-10T11:00:00',
    end: '2026-12-10T12:00:00'
  });
  assert.equal(exception.recurringEventId, 'series-one');
  assert.equal(exception.recurrenceId, '2026-12-10T09:00:00.000Z');
  assert.ok(exception.id.startsWith('ics:series-one::'));
});
test('本地 future 拆分用原始實例日校準 COUNT，跨日改期不中止', () => {
  const fn = loadAppHelpers(
    ['localSeriesCut', 'localRuleForStart', 'withLocalRule', 'splitLocalRuleExtras', 'countLocalExtraDates', 'localNthWeekday', 'localRuleDates', 'truncateLocalSeries'],
    'truncateLocalSeries'
  );
  const split = fn({
    start: '2026-12-29T09:00:00',
    masterStart: '2026-11-30T09:00:00',
    allDay: false,
    recurrenceId: '2026-12-30T09:00:00.000Z',
    recurrence: ['RRULE:FREQ=MONTHLY;BYMONTHDAY=30;COUNT=10']
  }, '2026-12-29T09:00:00');
  assert.equal(split.oldRecurrence[0], 'RRULE:FREQ=MONTHLY;BYMONTHDAY=30;COUNT=1');
  assert.equal(split.newRecurrence[0], 'RRULE:FREQ=MONTHLY;BYMONTHDAY=29;COUNT=9');
});

test('本地 future 拆分支持每月最後星期三跨日改期', () => {
  const fn = loadAppHelpers(
    ['localSeriesCut', 'localRuleForStart', 'withLocalRule', 'splitLocalRuleExtras', 'countLocalExtraDates', 'localNthWeekday', 'localRuleDates', 'truncateLocalSeries'],
    'truncateLocalSeries'
  );
  const split = fn({
    start: '2026-12-29T09:00:00',
    masterStart: '2026-11-25T09:00:00',
    allDay: false,
    recurrenceId: '2026-12-30T09:00:00.000Z',
    recurrence: ['RRULE:FREQ=MONTHLY;BYDAY=-1WE;COUNT=6']
  }, '2026-12-29T09:00:00');
  assert.equal(split.oldRecurrence[0], 'RRULE:FREQ=MONTHLY;BYDAY=-1WE;COUNT=1');
  assert.equal(split.newRecurrence[0], 'RRULE:FREQ=MONTHLY;BYDAY=-1TU;COUNT=5');
});

test('本地 future 拆分在切點無法反算時給出明確中止提示', () => {
  const fn = loadAppHelpers(
    ['localSeriesCut', 'localRuleForStart', 'withLocalRule', 'splitLocalRuleExtras', 'countLocalExtraDates', 'localNthWeekday', 'localRuleDates', 'truncateLocalSeries'],
    'truncateLocalSeries'
  );
  assert.throws(() => fn({
    start: '2026-12-29T09:00:00',
    masterStart: '2026-11-30T09:00:00',
    allDay: false,
    recurrenceId: '2026-12-29T09:00:00',
    recurrence: ['RRULE:FREQ=MONTHLY;BYMONTHDAY=30;COUNT=10']
  }, '2026-12-29T09:00:00'), /COUNT 無法精準對齊/);
});

test('Editor toBody 與 doUpdate future 拆分整合：保留 BYMONTHDAY=29 與剩餘 COUNT', async () => {
  const toBody = loadEditorHelpers(['recurrenceExtras', 'toBody'], 'toBody');
  const body = toBody({
    title: '#5',
    location: '',
    description: '',
    allDay: false,
    startDate: '2026-12-29',
    startTime: '09:00',
    endDate: '2026-12-29',
    endTime: '10:00',
    calendarId: 'local',
    freq: 'monthly',
    interval: 1,
    byDay: [],
    nth: 1,
    weekday: 'MO',
    byMonth: 12,
    byMonthDay: 29,
    endType: 'count',
    count: 10,
    until: '',
    customFreq: 'WEEKLY',
    recurrenceTouched: false
  }, { includeRecurrence: true });
  assert.equal(body.recurrence[0], 'RRULE:FREQ=MONTHLY;BYMONTHDAY=29;COUNT=10');

  const captured = [];
  const doUpdate = loadAppHelpers([
    'isFirstOccurrence', 'localSeriesCut', 'localRuleForStart', 'withLocalRule',
    'splitLocalRuleExtras', 'countLocalExtraDates', 'localNthWeekday', 'localRuleDates',
    'truncateLocalSeries', 'newLocalUid', 'localEventSnapshot', 'localMasterSnapshot',
    'eventActionKey', 'actionLabel', 'assertApiOk', 'doUpdate'
  ], 'doUpdate', {
    window: { api: { local: { split: async (payload) => { captured.push(payload); return { ok: true }; } } } },
    API: { store: { events: [], sourceType: 'local' }, clearRangeCache: () => {} },
    refreshEvents: async () => {},
    pushUndo: () => {},
    setStatus: () => {},
    setReceiptStatus: () => {},
    clearSyncHintForError: () => {},
    T: {}
  });

  await doUpdate({
    sourceType: 'local',
    key: 'local',
    id: 'ics:local-series',
    uid: 'local-series',
    recurringEventId: 'local-series',
    title: '#5',
    allDay: false,
    start: '2026-12-29T09:00:00',
    end: '2026-12-29T10:00:00',
    masterStart: '2026-11-30T09:00:00',
    masterEnd: '2026-11-30T10:00:00',
    recurrenceId: '2026-12-30T09:00:00.000Z',
    recurrence: ['RRULE:FREQ=MONTHLY;BYMONTHDAY=30;COUNT=10']
  }, body, 'future', false);

  assert.equal(captured.length, 1);
  assert.equal(captured[0].masterRecurrence[0], 'RRULE:FREQ=MONTHLY;BYMONTHDAY=30;COUNT=1');
  assert.equal(captured[0].create.recurrence[0], 'RRULE:FREQ=MONTHLY;BYMONTHDAY=29;COUNT=9');
});

function loadGoogleDelete(events, master, updates, statuses) {
  return loadAppHelpers([
    'localExtraDate', 'splitLocalRuleExtras', 'localNthWeekday', 'localRuleDates',
    'googleCutYmd', 'googleFutureSplit', 'googleSeriesExceptions',
    'googleSeriesExceptionsForDelete', 'googleSplitExceptions', 'googleExceptionPatch',
    'assertApiOk', 'resolveMutationEventId', 'isFirstOccurrence',
    'eventActionKey', 'actionLabel', 'doDelete'
  ], 'doDelete', {
    window: { api: { gcal: { events }, local: {} } },
    API: {
      store: {
        events: [{
          id: 'loaded-exception',
          sourceType: 'google',
          recurringEventId: 'master-one',
          start: '2026-12-12T10:00:00'
        }],
        sourceType: 'google'
      },
      getOne: async () => master,
      update: async (payload) => { updates.push(payload); return { ok: true }; },
      clearRangeCache: () => {}
    },
    refreshEvents: async () => {},
    pushUndo: () => {},
    setReceiptStatus: () => {},
    setStatus: (key, message) => statuses.push({ key, message }),
    clearSyncHintForError: () => {},
    T: {}
  });
}

const googleMasterFixture = {
  id: 'master-one',
  sourceType: 'google',
  start: '2026-11-30T09:00:00',
  allDay: false,
  recurrence: ['RRULE:FREQ=MONTHLY;BYMONTHDAY=30;COUNT=10']
};

const googleOccurrenceFixture = {
  sourceType: 'google',
  key: 'cal-one',
  id: 'instance-one',
  recurringEventId: 'master-one',
  start: '2026-12-30T09:00:00',
  allDay: false,
  title: '#5'
};

test('Google 系列例外查詢失敗時中止刪除，不退回 loaded 繼續刪除', async () => {
  const updates = [];
  const statuses = [];
  const doDelete = loadGoogleDelete(async () => {
    throw new Error('network down');
  }, googleMasterFixture, updates, statuses);

  await doDelete(googleOccurrenceFixture, 'future');
  assert.equal(updates.length, 0);
  assert.equal(statuses.length, 1);
  assert.equal(statuses[0].key, 'deleteFailed');
  assert.match(statuses[0].message, /系列例外查詢失敗/);
});

test('第 20 頁不足 2500 筆但仍有 nextPageToken 時中止刪除', async () => {
  const updates = [];
  const statuses = [];
  const doDelete = loadGoogleDelete(async () => ({
    events: [{
      id: 'page-20-item',
      sourceType: 'google',
      recurringEventId: 'master-one',
      start: '2026-12-30T09:00:00'
    }],
    nextPageToken: 'next-page',
    incomplete: true
  }), googleMasterFixture, updates, statuses);

  await doDelete(googleOccurrenceFixture, 'future');
  assert.equal(updates.length, 0);
  assert.equal(statuses.length, 1);
  assert.equal(statuses[0].key, 'deleteFailed');
  assert.match(statuses[0].message, /分頁未完成/);
});

test('IPC 缺少分頁完成旗標時中止刪除', async () => {
  const updates = [];
  const statuses = [];
  const doDelete = loadGoogleDelete(async () => ([{
    id: 'legacy-item',
    sourceType: 'google',
    recurringEventId: 'master-one',
    start: '2026-12-30T09:00:00'
  }]), googleMasterFixture, updates, statuses);

  await doDelete(googleOccurrenceFixture, 'future');
  assert.equal(updates.length, 0);
  assert.equal(statuses.length, 1);
  assert.equal(statuses[0].key, 'deleteFailed');
  assert.match(statuses[0].message, /缺少分頁完成旗標/);
});

test('Google UNTIL 含 UTC 時區時 timeMax 不提早截斷', async () => {
  const calls = [];
  const updates = [];
  const statuses = [];
  const doDelete = loadGoogleDelete(async (payload) => {
    calls.push(payload);
    return {
      events: [],
      incomplete: false,
      hasMorePages: false,
      nextPageToken: null
    };
  }, {
    ...googleMasterFixture,
    recurrence: ['RRULE:FREQ=DAILY;UNTIL=20261230T235959Z']
  }, updates, statuses);

  await doDelete(googleOccurrenceFixture, 'future');
  assert.equal(calls.length, 1);
  assert.equal(calls[0].timeMax, '2026-12-30T23:59:59.001Z');
  assert.equal(updates.length, 1);
});

test('Editor toBody recurrenceTouched=true 保留使用者自訂規則', async () => {
  const toBody = loadEditorHelpers(['recurrenceExtras', 'toBody'], 'toBody');
  const body = toBody({
    title: '#5',
    location: '',
    description: '',
    allDay: false,
    startDate: '2026-12-29',
    startTime: '09:00',
    endDate: '2026-12-29',
    endTime: '10:00',
    calendarId: 'local',
    freq: 'monthly',
    interval: 1,
    byDay: [],
    nth: 1,
    weekday: 'MO',
    byMonth: 12,
    byMonthDay: 28,
    endType: 'count',
    count: 8,
    until: '',
    customFreq: 'WEEKLY',
    recurrenceTouched: true
  }, { includeRecurrence: true });
  assert.equal(body.recurrence[0], 'RRULE:FREQ=MONTHLY;BYMONTHDAY=28;COUNT=8');

  const captured = [];
  const doUpdate = loadAppHelpers([
    'isFirstOccurrence', 'localSeriesCut', 'localRuleForStart', 'withLocalRule',
    'splitLocalRuleExtras', 'countLocalExtraDates', 'localNthWeekday', 'localRuleDates',
    'truncateLocalSeries', 'newLocalUid', 'localEventSnapshot', 'localMasterSnapshot',
    'eventActionKey', 'actionLabel', 'assertApiOk', 'doUpdate'
  ], 'doUpdate', {
    window: { api: { local: { split: async (payload) => { captured.push(payload); return { ok: true }; } } } },
    API: { store: { events: [], sourceType: 'local' }, clearRangeCache: () => {} },
    refreshEvents: async () => {},
    pushUndo: () => {},
    setStatus: () => {},
    setReceiptStatus: () => {},
    clearSyncHintForError: () => {},
    T: {}
  });

  await doUpdate({
    sourceType: 'local',
    key: 'local',
    id: 'ics:local-series',
    uid: 'local-series',
    recurringEventId: 'local-series',
    title: '#5',
    allDay: false,
    start: '2026-12-29T09:00:00',
    end: '2026-12-29T10:00:00',
    masterStart: '2026-11-30T09:00:00',
    masterEnd: '2026-11-30T10:00:00',
    recurrenceId: '2026-12-30T09:00:00.000Z',
    recurrence: ['RRULE:FREQ=MONTHLY;BYMONTHDAY=30;COUNT=10']
  }, body, 'future', true);

  assert.equal(captured.length, 1);
  assert.equal(captured[0].masterRecurrence[0], 'RRULE:FREQ=MONTHLY;BYMONTHDAY=30;COUNT=1');
  assert.equal(captured[0].create.recurrence[0], 'RRULE:FREQ=MONTHLY;BYMONTHDAY=28;COUNT=8');
});


test('parseRRule 保留自訂 1 天/1 週並解析完整欄位', () => {
  const context = { window: {} };
  vm.createContext(context);
  vm.runInContext(fs.readFileSync(path.join(root, 'src/renderer/parser.js'), 'utf8'), context);
  const P = context.window.CW.parser;

  const full = P.parseRRule('RRULE:FREQ=MONTHLY;INTERVAL=2;BYDAY=MO,TU;BYMONTHDAY=15;BYMONTH=3;COUNT=5;UNTIL=20261231T235959');
  assert.equal(full.freq, 'custom');
  assert.equal(full.customFreq, 'MONTHLY');
  assert.equal(full.interval, 2);
  assert.equal(full.byDay.join(','), 'MO,TU');
  assert.equal(full.byMonthDay, 15);
  assert.equal(full.byMonth, 3);
  assert.equal(full.endType, 'count');
  assert.equal(full.count, 5);
  assert.equal(full.until, '2026-12-31');

  assert.equal(P.parseRRule('RRULE:FREQ=DAILY;INTERVAL=1').freq, 'custom');
  assert.equal(P.parseRRule('RRULE:FREQ=WEEKLY;INTERVAL=1;BYDAY=MO').freq, 'custom');
  assert.equal(P.parseRRule('RRULE:FREQ=WEEKLY;BYDAY=MO').freq, 'weekly');
});

test('本地 Custom 重複規則可展開為實例', () => {
  const parserContext = { window: {} };
  vm.createContext(parserContext);
  vm.runInContext(fs.readFileSync(path.join(root, 'src/renderer/parser.js'), 'utf8'), parserContext);

  const context = {
    window: { CW: { parser: parserContext.window.CW.parser } },
    DU: {
      ...dateUtils,
      hm: (d) => `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
    },
    Date,
    Math,
    Number,
    Array,
    String
  };
  vm.createContext(context);
  vm.runInContext(`const MAX_LOCAL_INSTANCES = 500;
${extractFunction(apiSource, 'localOccurrenceStarts')}
${extractFunction(apiSource, 'expandLocalEvents')}
this.fn = expandLocalEvents;`, context);

  const events = context.fn([{
    id: 'ics:custom-series',
    uid: 'custom-series',
    title: 'Custom repeat',
    allDay: false,
    start: '2026-12-01T09:00:00',
    end: '2026-12-01T10:00:00',
    recurrence: ['RRULE:FREQ=DAILY;INTERVAL=1;COUNT=3']
  }], new Date('2026-12-01T00:00:00'), new Date('2026-12-05T23:59:59'));

  assert.equal(events.length, 3);
  assert.equal(events[1].id, 'ics:custom-series::2026-12-02T09:00');
  assert.equal(events[2].start, '2026-12-03T09:00:00');
});


test('buildRRule -> parseRRule 往返保留自訂與預設頻率', () => {
  const context = { window: {} };
  vm.createContext(context);
  vm.runInContext(fs.readFileSync(path.join(root, 'src/renderer/parser.js'), 'utf8'), context);
  const P = context.window.CW.parser;

  const customDay = P.buildRRule({ freq: 'custom', customFreq: 'DAILY', interval: 1, byDay: [], endType: 'never' });
  assert.equal(customDay, 'RRULE:FREQ=DAILY;INTERVAL=1');
  const customDayParsed = P.parseRRule(customDay);
  assert.equal(customDayParsed.freq, 'custom');
  assert.equal(customDayParsed.customFreq, 'DAILY');
  assert.equal(customDayParsed.interval, 1);

  const customWeek = P.buildRRule({ freq: 'custom', customFreq: 'WEEKLY', interval: 1, byDay: ['MO'], endType: 'never' });
  assert.equal(customWeek, 'RRULE:FREQ=WEEKLY;BYDAY=MO;INTERVAL=1');
  const customWeekParsed = P.parseRRule(customWeek);
  assert.equal(customWeekParsed.freq, 'custom');
  assert.equal(customWeekParsed.customFreq, 'WEEKLY');
  assert.equal(customWeekParsed.interval, 1);
  assert.equal(customWeekParsed.byDay.join(','), 'MO');

  const daily = P.buildRRule({ freq: 'daily', interval: 1, byDay: [], endType: 'never' });
  assert.equal(daily, 'RRULE:FREQ=DAILY');
  assert.equal(P.parseRRule(daily).freq, 'daily');

  const weekly = P.buildRRule({ freq: 'weekly', interval: 1, byDay: ['MO'], endType: 'never' });
  assert.equal(weekly, 'RRULE:FREQ=WEEKLY;BYDAY=MO');
  assert.equal(P.parseRRule(weekly).freq, 'weekly');

  const count = P.buildRRule({ freq: 'custom', customFreq: 'DAILY', interval: 1, byDay: [], endType: 'count', count: 5 });
  assert.equal(count, 'RRULE:FREQ=DAILY;INTERVAL=1;COUNT=5');
  const countParsed = P.parseRRule(count);
  assert.equal(countParsed.endType, 'count');
  assert.equal(countParsed.count, 5);
});


test('OCR 解析：日期标签优先、未匹配不回填、12/51 不硬改、时间保守正规化', () => {
  const context = { window: {} };
  vm.createContext(context);
  vm.runInContext(fs.readFileSync(path.join(root, 'src/renderer/parser.js'), 'utf8'), context);
  const P = context.window.CW.parser;

  const labeled = P.parse('12/31 專案會議\n日期：2026/12/25\n時間：13 : : 00-14:30\n地點：1F會議室');
  assert.equal(labeled.date, '2026-12-25');
  assert.equal(labeled.dateMatched, true);
  assert.equal(labeled.startTime, '13:00');
  assert.equal(labeled.endTime, '14:30');
  assert.equal(labeled.startTimeMatched, true);
  assert.equal(labeled.endTimeMatched, true);
  assert.equal(labeled.location, '1F會議室');

  const noDateNoTime = P.parse('討論事情');
  assert.equal(noDateNoTime.dateMatched, false);
  assert.equal(noDateNoTime.date, null);
  assert.equal(noDateNoTime.startTimeMatched, false);
  assert.equal(noDateNoTime.endTimeMatched, false);
  assert.equal(noDateNoTime.startTime, null);
  assert.equal(noDateNoTime.endTime, null);

  const dateOnly = P.parse('明天討論');
  assert.equal(dateOnly.dateMatched, true);
  assert.equal(dateOnly.startTimeMatched, false);
  assert.equal(dateOnly.endTimeMatched, false);
  assert.equal(dateOnly.startTime, null);
  assert.equal(dateOnly.endTime, null);

  const invalidDate = P.parse('日期：12/51\n12/31 會議');
  assert.equal(invalidDate.dateMatched, false);
  assert.equal(invalidDate.date, null);

  const noColon = P.parse('明天 0000-2359 值班');
  assert.equal(noColon.startTime, '00:00');
  assert.equal(noColon.endTime, '23:59');

  assert.equal(P.parse('地點：1F').location, '1F');
  assert.equal(P.parse('地點：IF').location, 'IF');
});
