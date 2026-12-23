const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const test = require('node:test');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const appSource = fs.readFileSync(path.join(root, 'src/renderer/app.js'), 'utf8');
const mainSource = fs.readFileSync(path.join(root, 'main.js'), 'utf8');

function matchBrace(source, brace) {
  let depth = 0;
  for (let i = brace; i < source.length; i += 1) {
    if (source[i] === '{') depth += 1;
    else if (source[i] === '}') {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  throw new Error('花括号边界不完整');
}

function extractFunction(source, name) {
  const start = source.indexOf(`function ${name}(`);
  assert.ok(start >= 0, `找不到函数 ${name}`);
  const brace = source.indexOf('{', start);
  return source.slice(start, matchBrace(source, brace) + 1);
}

function extractArrow(source, marker) {
  const markerAt = source.indexOf(marker);
  assert.ok(markerAt >= 0, `找不到标记 ${marker}`);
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
        return {
          freq: (bag.FREQ || '').toLowerCase(),
          customFreq: bag.FREQ || 'WEEKLY',
          interval: Number(bag.INTERVAL) || 1,
          byDay: bag.BYDAY ? bag.BYDAY.split(',') : [],
          byMonthDay: Number(bag.BYMONTHDAY) || 0,
          byMonth: Number(bag.BYMONTH) || 0,
          endType: bag.COUNT ? 'count' : (bag.UNTIL ? 'until' : 'never'),
          count: Number(bag.COUNT) || 10,
          until: bag.UNTIL || ''
        };
      }
    }
  };
  vm.createContext(context);
  vm.runInContext(`${names.map((name) => extractFunction(appSource, name)).join('\n')}\nthis.fn = ${exportName};`, context);
  return context.fn;
}

test('首笔 future 判定能区分母事件起点与后续实例', () => {
  const fn = loadAppHelpers(['isFirstOccurrence'], 'isFirstOccurrence');
  assert.equal(fn({ masterStart: '2026-12-01T09:00:00', start: '2026-12-01T09:00:00' }, '2026-12-01T09:00:00'), true);
  assert.equal(fn({ masterStart: '2026-12-01T09:00:00', start: '2026-12-08T09:00:00' }, '2026-12-08T09:00:00'), false);
  assert.equal(fn({ originalStartTime: { dateTime: '2026-12-08T09:00:00' }, start: '2026-12-08T11:00:00' }, '2026-12-08T11:00:00', '2026-12-01T09:00:00'), false);
});

test('Google future 拆分在非发生日拒绝拆分', () => {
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

test('Google 例外只路由拆分点之后的实例', () => {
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

test('本地快照保留原始 ICS 时间与状态字段', () => {
  const fn = loadAppHelpers(['localEventSnapshot'], 'localEventSnapshot');
  const snap = fn({
    uid: 'local-series',
    title: '标题',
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

test('本地保存仅在时间或状态实际变化时清除 raw', async () => {
  const callback = extractArrow(mainSource, "ipcMain.handle('calendar:local:save', ");
  let captured = null;
  const context = {
    localIcsPath: () => 'C:/tmp/local.ics',
    readLocalIcs: async () => ({
      events: [{
        id: 'ics:existing',
        uid: 'existing',
        summary: '旧标题',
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
    body: { summary: '同标题', start: { date: '2026-12-10' }, end: { date: '2026-12-11' }, status: 'confirmed' }
  });
  assert.equal(captured[0].dtstartRaw, 'DTSTART;VALUE=DATE:20261210');
  assert.equal(captured[0].statusRaw, 'STATUS:CONFIRMED');
  await context.fn(null, {
    eventId: 'ics:existing',
    body: { summary: '改时间', start: { date: '2026-12-12' }, end: { date: '2026-12-13' }, status: 'tentative' }
  });
  assert.equal(captured[0].dtstartRaw, '');
  assert.equal(captured[0].dtendRaw, '');
  assert.equal(captured[0].statusRaw, '');
});