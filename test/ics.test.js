const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const test = require('node:test');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const source = fs.readFileSync(path.join(root, 'main.js'), 'utf8');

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

const names = [
  'unfoldIcs', 'decodeIcsText', 'tzOffsetMinutes', 'wallTimeToUtc',
  'parseIcsDate', 'parseIcsTriggerMinutes', 'parseIcsEvents', 'parseIcsCalendar',
  'icsEscape', 'icsFold', 'icsStamp', 'localDateLine', 'buildLocalIcs', 'localEventToClient'
];

function loadIcs() {
  const context = {
    untitledEventTitle: () => '未命名行程',
    defaultCalendarColor: () => '#FFFFFF',
    customCalendarColor: () => ''
  };
  vm.createContext(context);
  vm.runInContext(`${names.map(extractFunction).join('\n')}\nthis.api = { parseIcsCalendar, buildLocalIcs, localEventToClient };`, context);
  return context.api;
}

const ics = `BEGIN:VCALENDAR
VERSION:2.0
BEGIN:VEVENT
UID:single-1
DTSTART;TZID=Asia/Shanghai:20261202T090000
DTEND;TZID=Asia/Shanghai:20261202T100000
SUMMARY:单次会议
STATUS:CONFIRMED
X-CUSTOM:keep-me
END:VEVENT
BEGIN:VEVENT
UID:daily-1
DTSTART;TZID=Asia/Shanghai:20261203T090000
DTEND;TZID=Asia/Shanghai:20261203T093000
SUMMARY:每日站会
RRULE:FREQ=DAILY;COUNT=5
EXDATE;TZID=Asia/Shanghai:20261205T090000
RDATE;TZID=Asia/Shanghai:20261206T090000
END:VEVENT
BEGIN:VEVENT
UID:weekly-1
DTSTART;TZID=Asia/Shanghai:20261204T140000
DTEND;TZID=Asia/Shanghai:20261204T150000
SUMMARY:每周复盘
RRULE:FREQ=WEEKLY;UNTIL=20261231T235959Z
END:VEVENT
BEGIN:VEVENT
UID:monthly-1
DTSTART;TZID=Asia/Shanghai:20261207T100000
DTEND;TZID=Asia/Shanghai:20261207T110000
SUMMARY:每月例会
RRULE:FREQ=MONTHLY;BYMONTHDAY=7
END:VEVENT
BEGIN:VEVENT
UID:exception-1
DTSTART;TZID=Asia/Shanghai:20261209T090000
DTEND;TZID=Asia/Shanghai:20261209T100000
SUMMARY:每日站会（改期）
RECURRENCE-ID;TZID=Asia/Shanghai:20261209T090000
STATUS:TENTATIVE
END:VEVENT
BEGIN:VEVENT
UID:allday-1
DTSTART;VALUE=DATE:20261210
DTEND;VALUE=DATE:20261211
SUMMARY:全天活动
END:VEVENT
BEGIN:VEVENT
UID:crossday-1
DTSTART;TZID=Asia/Shanghai:20261211T220000
DTEND;TZID=Asia/Shanghai:20261212T020000
SUMMARY:跨日活动
END:VEVENT
BEGIN:VEVENT
UID:utc-1
DTSTART:20261212T010000Z
DTEND:20261212T020000Z
SUMMARY:UTC 活动
END:VEVENT
BEGIN:VEVENT
UID:floating-1
DTSTART:20261213T090000
DTEND:20261213T100000
SUMMARY:浮動活动
END:VEVENT
END:VCALENDAR
`;

test('解析单次、重复、例外、全天、跨日与三种时间模式', () => {
  const api = loadIcs();
  const parsed = api.parseIcsCalendar(ics);
  assert.equal(parsed.events.length, 9);
  const byUid = Object.fromEntries(parsed.events.map((ev) => [ev.uid, ev]));
  assert.equal(byUid['single-1'].title, '单次会议');
  assert.equal(byUid['single-1'].dtstartMode, 'tzid');
  assert.equal(byUid['single-1'].dtstartTzid, 'Asia/Shanghai');
  assert.equal(JSON.stringify(byUid['single-1'].extraProps), JSON.stringify(['X-CUSTOM:keep-me']));
  assert.ok(byUid['daily-1'].recurrence.some((line) => line.startsWith('RRULE:FREQ=DAILY')));
  assert.ok(byUid['daily-1'].recurrence.some((line) => line.startsWith('EXDATE')));
  assert.ok(byUid['daily-1'].recurrence.some((line) => line.startsWith('RDATE')));
  assert.equal(byUid['exception-1'].recurrenceId, '2026-12-09T01:00:00.000Z');
  assert.equal(byUid['exception-1'].status, 'tentative');
  assert.equal(byUid['allday-1'].allDay, true);
  assert.equal(byUid['crossday-1'].start, '2026-12-11T14:00:00.000Z');
  assert.equal(byUid['crossday-1'].end, '2026-12-11T18:00:00.000Z');
  assert.equal(byUid['utc-1'].dtstartMode, 'utc');
  assert.equal(byUid['floating-1'].dtstartMode, 'floating');
});

test('输出后再次解析，UID、时间、重复规则与例外关系保持一致', () => {
  const api = loadIcs();
  const first = api.parseIcsCalendar(ics).events;
  const output = api.buildLocalIcs(first);
  const second = api.parseIcsCalendar(output).events;
  assert.equal(second.length, first.length);
  const fields = ['uid', 'title', 'allDay', 'start', 'end', 'recurrenceId', 'status', 'dtstartMode', 'dtstartTzid'];
  for (let i = 0; i < first.length; i += 1) {
    for (const field of fields) {
      assert.equal(JSON.stringify(second[i][field]), JSON.stringify(first[i][field]), `${first[i].uid} 的 ${field} 不一致`);
    }
    assert.equal(JSON.stringify(second[i].recurrence), JSON.stringify(first[i].recurrence), `${first[i].uid} 的 recurrence 不一致`);
    assert.equal(JSON.stringify(second[i].extraProps), JSON.stringify(first[i].extraProps), `${first[i].uid} 的 extraProps 不一致`);
  }
});

test('客户端映射保留状态与 RECURRENCE-ID', () => {
  const api = loadIcs();
  const events = api.parseIcsCalendar(ics).events;
  const exception = api.localEventToClient(events.find((ev) => ev.uid === 'exception-1'));
  assert.equal(exception.status, 'tentative');
  assert.equal(exception.recurrenceId, '2026-12-09T01:00:00.000Z');
  assert.equal(exception.uid, 'exception-1');
});

test('未知 VEVENT 属性在重新保存后仍存在', () => {
  const api = loadIcs();
  const events = api.parseIcsCalendar(ics).events;
  const output = api.buildLocalIcs(events);
  assert.ok(output.includes('X-CUSTOM:keep-me'));
});