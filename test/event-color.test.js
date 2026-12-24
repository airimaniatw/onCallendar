// Phase 4 集成验证：事件颜色的写入、读回、渲染映射与 Google 色号边界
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

const NAMES = [
  'unfoldIcs', 'decodeIcsText', 'tzOffsetMinutes', 'wallTimeToUtc',
  'parseIcsDate', 'parseIcsTriggerMinutes', 'parseIcsEvents', 'parseIcsCalendar',
  'icsEscape', 'icsFold', 'icsStamp', 'localDateLine', 'buildLocalIcs', 'localEventToClient',
  'isValidHexColor', 'googleColorId', 'googleColorHex', 'googleEventBody'
];

function loadApi(settings) {
  const ctx = {
    untitledEventTitle: () => '(無標題)',
    defaultCalendarColor: () => '#FFFFFF',
    customCalendarColor: () => '',
    loadSettings: () => settings || {}
  };
  vm.createContext(ctx);
  vm.runInContext(
    `${NAMES.map(extractFunction).join('\n')}
     const GOOGLE_EVENT_COLORS = ${JSON.stringify([
       { id: '1', hex: '#7986cb' }, { id: '2', hex: '#33b679' }, { id: '3', hex: '#8e24aa' },
       { id: '4', hex: '#e67c73' }, { id: '5', hex: '#f6bf26' }, { id: '6', hex: '#f4511e' },
       { id: '7', hex: '#039be5' }, { id: '8', hex: '#616161' }, { id: '9', hex: '#3f51b5' },
       { id: '10', hex: '#0b8043' }, { id: '11', hex: '#d50000' }
     ])};
     this.api = { parseIcsCalendar, buildLocalIcs, localEventToClient,
       googleColorId, googleColorHex, googleEventBody };`,
    ctx
  );
  return ctx.api;
}

const ICS = [
  'BEGIN:VCALENDAR', 'VERSION:2.0',
  'BEGIN:VEVENT', 'UID:color-1', 'DTSTART;TZID=Asia/Shanghai:20261224T090000',
  'DTEND;TZID=Asia/Shanghai:20261224T100000', 'SUMMARY:带颜色的事件', 'COLOR:#5B9DD9',
  'END:VEVENT',
  'BEGIN:VEVENT', 'UID:color-2', 'DTSTART;TZID=Asia/Shanghai:20261225T090000',
  'DTEND;TZID=Asia/Shanghai:20261225T100000', 'SUMMARY:无色事件',
  'END:VEVENT',
  'END:VCALENDAR'
].join('\r\n');

test('本地 ICS 写入 COLOR 行并可原样读回', () => {
  const api = loadApi({});
  const events = api.parseIcsCalendar(ICS).events;
  const withColor = events.find((ev) => ev.uid === 'color-1');
  assert.equal(withColor.color, '#5B9DD9');

  const output = api.buildLocalIcs(events);
  assert.ok(output.includes('COLOR:#5B9DD9'), '写出应包含 COLOR 行');

  const again = api.parseIcsCalendar(output).events;
  assert.equal(again.find((ev) => ev.uid === 'color-1').color, '#5B9DD9');
});

test('本地事件映射到客户端时保留事件色，无事件色回退日历母体色', () => {
  const api = loadApi({});
  const events = api.parseIcsCalendar(ICS).events;
  const withColor = api.localEventToClient(events.find((ev) => ev.uid === 'color-1'));
  const noColor = api.localEventToClient(events.find((ev) => ev.uid === 'color-2'));
  assert.equal(withColor.color, '#5B9DD9', '事件级颜色必须优先');
  assert.equal(noColor.color, '#FFFFFF', '缺色时应回退到日历母体色');
});

test('Google 官方色号可双向精确映射', () => {
  const api = loadApi({});
  assert.equal(api.googleColorHex('7'), '#039BE5');
  assert.equal(api.googleColorId('#039BE5'), '7');
  assert.equal(api.googleColorHex('11'), '#D50000');
});

test('非官方色码写入 Google 时落到最接近的官方色，不丢字段', () => {
  const api = loadApi({});
  const body = api.googleEventBody({ summary: 'x', color: '#5B9DD9' });
  assert.equal(body.color, undefined, 'Google payload 不应携带本地 color 字段');
  assert.ok(body.colorId, '应转成 colorId');
  assert.equal(body.colorId, api.googleColorId('#5B9DD9'));
  assert.equal(api.googleColorId('#5B9DD9'), '1', '#5B9DD9 最接近官方色 1');
});

test('无 color 的 payload 不会被注入 colorId', () => {
  const api = loadApi({});
  const body = api.googleEventBody({ summary: 'x' });
  assert.equal(body.colorId, undefined);
  assert.equal(body.color, undefined);
});