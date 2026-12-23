const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const test = require('node:test');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const appSource = fs.readFileSync(path.join(root, 'src/renderer/app.js'), 'utf8');
const editorSource = fs.readFileSync(path.join(root, 'src/renderer/editor.js'), 'utf8');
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
  let paren = source.indexOf('(', start);
  let depth = 0;
  let i = paren;
  for (; i < source.length; i += 1) {
    if (source[i] === '(') depth += 1;
    else if (source[i] === ')') {
      depth -= 1;
      if (depth === 0) break;
    }
  }
  const brace = source.indexOf('{', i);
  return source.slice(start, matchBrace(source, brace) + 1);
}

function extractArrow(source, marker) {
  const markerAt = source.indexOf(marker);
  assert.ok(markerAt >= 0, `找不到标记 ${marker}`);
  const start = source.indexOf('async (', markerAt);
  assert.ok(start >= 0, `找不到回调 ${marker}`);
  const arrow = source.indexOf('=>', start);
  const brace = source.indexOf('{', arrow);
  return source.slice(start, matchBrace(source, brace) + 1);
}

function loadHelper() {
  const context = {};
  vm.createContext(context);
  vm.runInContext(`${extractFunction(appSource, 'resolveMutationEventId')}\nthis.fn = resolveMutationEventId;`, context);
  return context.fn;
}

test('单次 Google 事件写实例，整个系列才写主事件', () => {
  const resolve = loadHelper();
  const occurrence = {
    sourceType: 'google',
    id: 'occurrence-20261202',
    recurringEventId: 'series-master'
  };
  assert.equal(resolve(occurrence, 'instance', occurrence.id, 'all'), occurrence.id);
  assert.equal(resolve(occurrence, 'all', occurrence.id, 'all'), occurrence.recurringEventId);
});

test('本地事件写入主 UID，不把展开实例时间戳当 UID', () => {
  const resolve = loadHelper();
  assert.equal(resolve({
    sourceType: 'local',
    uid: 'local-series',
    recurringEventId: 'local-series::20261202',
    id: 'ics:local-series::20261202'
  }, 'instance', 'ics:local-series::20261202', 'all'), 'ics:local-series');
});

test('未主动移除重复时保留原 RRULE，主动移除时清空', () => {
  const context = {
    DU: {
      ymd: (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`,
      addDays: (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n),
      parseYmd: (s) => new Date(Number(s.slice(0, 4)), Number(s.slice(5, 7)) - 1, Number(s.slice(8, 10))),
      localTimeZone: () => 'Asia/Shanghai'
    },
    P: { buildRRule: (v) => v.freq === 'none' ? null : 'RRULE:FREQ=DAILY;COUNT=10' },
    alertToMinutes: () => 10
  };
  vm.createContext(context);
  vm.runInContext(`${extractFunction(editorSource, 'recurrenceExtras')}\n${extractFunction(editorSource, 'toBody')}\nthis.fn = toBody;`, context);
  const base = {
    title: '测试',
    allDay: false,
    startDate: '2026-12-02',
    startTime: '09:00',
    endDate: '2026-12-02',
    endTime: '10:00',
    freq: 'none',
    recurrence: ['RRULE:FREQ=DAILY;COUNT=10'],
    reminders: [],
    calendarId: 'local'
  };
  assert.equal(context.fn({ ...base, repeatRemoved: false }).recurrence.join('|'), 'RRULE:FREQ=DAILY;COUNT=10');
  assert.equal(context.fn({ ...base, repeatRemoved: true }).recurrence.length, 0);
});

test('本地保存新增与更新路径可执行且无 ReferenceError', async () => {
  const callback = extractArrow(mainSource, "ipcMain.handle('calendar:local:save', ");
  let written = '';
  const context = {
    localIcsPath: () => 'C:/tmp/local.ics',
    readLocalIcs: async () => ({ events: [] }),
    fs: { promises: { mkdir: async () => {}, writeFile: async (_file, text) => { written = text; } } },
    path: { dirname: () => 'C:/tmp' },
    buildLocalIcs: () => 'BEGIN:VCALENDAR\nEND:VCALENDAR\n',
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
  const createResult = await context.fn(null, {
    body: {
      summary: '新增',
      start: { dateTime: '2026-12-01T09:00:00' },
      end: { dateTime: '2026-12-01T10:00:00' }
    }
  });
  assert.equal(createResult.ok, true);
  assert.ok(written.includes('BEGIN:VCALENDAR'));

  context.readLocalIcs = async () => ({
    events: [{
      id: 'ics:existing',
      uid: 'existing',
      summary: '旧标题',
      allDay: false,
      start: '2026-12-01T09:00:00.000Z',
      end: '2026-12-01T10:00:00.000Z',
      recurrence: ['RRULE:FREQ=DAILY;COUNT=3']
    }]
  });
  const updateResult = await context.fn(null, {
    eventId: 'ics:existing',
    body: { summary: '新标题' }
  });
  assert.equal(updateResult.ok, true);
});