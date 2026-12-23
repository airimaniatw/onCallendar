const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const test = require('node:test');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const appSource = fs.readFileSync(path.join(root, 'src/renderer/app.js'), 'utf8');
const mainSource = fs.readFileSync(path.join(root, 'main.js'), 'utf8');
const apiSource = fs.readFileSync(path.join(root, 'src/renderer/api.js'), 'utf8');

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
  assert.ok(fnAt >= 0, `找不到函数 ${name}`);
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
  daysBetween: (a, b) => Math.round((new Date(b.getFullYear(), b.getMonth(), b.getDate()) - new Date(a.getFullYear(), a.getMonth(), a.getDate())) / 86400000),
  startOfDay: (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate())
};

function loadAppHelpers(names, exportName) {
  const context = {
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
