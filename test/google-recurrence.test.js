const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const test = require('node:test');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const source = fs.readFileSync(path.join(root, 'src/renderer/app.js'), 'utf8');

function extractFunction(name) {
  const start = source.indexOf(`function ${name}(`);
  assert.ok(start >= 0, `找不到函数 ${name}`);
  const brace = source.indexOf('{', start);
  let depth = 0;
  for (let i = brace; i < source.length; i += 1) {
    if (source[i] === '{') depth += 1;
    else if (source[i] === '}') {
      depth -= 1;
      if (depth === 0) return source.slice(start, i + 1);
    }
  }
  throw new Error(`函数 ${name} 边界不完整`);
}

function loadSplitter() {
  const context = {
    DU: {
      parseYmd: (s) => new Date(Number(s.slice(0, 4)), Number(s.slice(5, 7)) - 1, Number(s.slice(8, 10))),
      ymd: (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`,
      addDays: (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n),
      toDate: (v) => (v instanceof Date ? new Date(v) : new Date(v)),
      daysBetween: (a, b) => Math.round((new Date(b.getFullYear(), b.getMonth(), b.getDate()) - new Date(a.getFullYear(), a.getMonth(), a.getDate())) / 86400000)
    },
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
  const names = ['localExtraDate', 'splitLocalRuleExtras', 'localNthWeekday', 'localRuleDates', 'googleCutYmd', 'googleFutureSplit'];
  vm.runInContext(`${names.map(extractFunction).join('\n')}\nthis.fn = googleFutureSplit;`, context);
  return context.fn;
}

test('每日 COUNT 系列从拆分实例起保留剩余次数', () => {
  const split = loadSplitter()({
    start: '2026-12-01T09:00:00',
    allDay: false,
    recurrence: ['RRULE:FREQ=DAILY;COUNT=10']
  }, { start: '2026-12-05T09:00:00', allDay: false });
  assert.ok(split.oldRecurrence[0].includes('UNTIL=20261204T235959Z'));
  assert.ok(split.newRecurrence[0].includes('COUNT=6'));
});

test('每周 UNTIL 系列保留原结束日，只截断旧系列', () => {
  const split = loadSplitter()({
    start: '2026-12-01T09:00:00',
    allDay: false,
    recurrence: ['RRULE:FREQ=WEEKLY;BYDAY=MO;UNTIL=20261231T235959Z']
  }, { start: '2026-12-14T09:00:00', allDay: false });
  assert.ok(split.oldRecurrence[0].includes('UNTIL=20261213T235959Z'));
  assert.ok(split.newRecurrence[0].includes('UNTIL=20261231T235959Z'));
});

test('EXDATE 按拆分日期分配到新旧系列', () => {
  const split = loadSplitter()({
    start: '2026-12-01T09:00:00',
    allDay: false,
    recurrence: [
      'RRULE:FREQ=DAILY;COUNT=20',
      'EXDATE;TZID=Asia/Shanghai:20261207T090000',
      'EXDATE;TZID=Asia/Shanghai:20261214T090000'
    ]
  }, { start: '2026-12-10T09:00:00', allDay: false });
  assert.ok(split.oldRecurrence.some((line) => line.includes('20261207T090000')));
  assert.ok(split.newRecurrence.some((line) => line.includes('20261214T090000')));
  assert.ok(!split.newRecurrence.some((line) => line.includes('20261207T090000')));
});