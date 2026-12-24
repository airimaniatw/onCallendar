// 拖曳复制：颜色、重复规则、提醒、全天与时间位移的载荷校验
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const test = require('node:test');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const appSource = fs.readFileSync(path.join(root, 'src', 'renderer', 'app.js'), 'utf8');
const duSource = fs.readFileSync(path.join(root, 'src', 'renderer', 'date-utils.js'), 'utf8');

function extractFunction(source, name) {
  let start = source.indexOf(`function ${name}(`);
  assert.ok(start >= 0, `找不到函数 ${name}`);
  /* 保留 async 修饰，否则函数体里的 await 会变成语法错误 */
  if (source.slice(start - 6, start) === 'async ') start -= 6;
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

function loadCopyEvent() {
  const ctx = { console, window: {} };
  vm.createContext(ctx);
  vm.runInContext(duSource, ctx);
  ctx.DU = ctx.window.CW.dateUtils;
  ctx.T = { createFailed: (m) => `failed:${m}` };
  ctx.API = {
    store: { sourceType: 'local' },
    create: async (payload) => {
      ctx.__created = payload;
      return { id: 'created' };
    }
  };
  ctx.window.api = {
    local: {
      save: async (payload) => {
        ctx.__saved = payload;
        return { ok: true, eventId: 'ics:new' };
      }
    }
  };
  vm.runInContext(
    `${extractFunction(appSource, 'assertApiOk')}\n${extractFunction(appSource, 'copyEvent')}\nthis.__copy = copyEvent;`,
    ctx
  );
  return ctx;
}

const baseEvent = {
  id: 'source',
  title: '季度评审',
  location: 'A 栋 3 楼',
  description: '带资料',
  allDay: false,
  start: '2026-12-24T01:00:00.000Z',
  end: '2026-12-24T02:00:00.000Z',
  color: '#5b9dd9',
  sourceType: 'local',
  recurringEventId: null,
  recurrence: null,
  reminders: { useDefault: false, overrides: [{ method: 'popup', minutes: 10 }] }
};

test('本地日历拖曳复制保留事件颜色，且不改动源事件', async () => {
  const ctx = loadCopyEvent();
  const src = JSON.parse(JSON.stringify(baseEvent));
  await ctx.__copy(src, 1);
  assert.equal(ctx.__saved.body.color, '#5B9DD9');
  assert.equal(ctx.__saved.body.summary, '季度评审');
  assert.equal(ctx.__saved.body.location, 'A 栋 3 楼');
  assert.equal(ctx.__saved.body.description, '带资料');
  assert.equal(src.color, '#5b9dd9');
  assert.equal(src.start, '2026-12-24T01:00:00.000Z');
});

test('复制提醒为深拷贝，后续改副本不影响源事件', async () => {
  const ctx = loadCopyEvent();
  const src = JSON.parse(JSON.stringify(baseEvent));
  await ctx.__copy(src, 1);
  assert.equal(JSON.stringify(ctx.__saved.body.reminders), JSON.stringify(src.reminders));
  assert.notEqual(ctx.__saved.body.reminders, src.reminders);
  assert.notEqual(ctx.__saved.body.reminders.overrides, src.reminders.overrides);
});

test('云端日历拖曳复制把颜色带入创建载荷', async () => {
  const ctx = loadCopyEvent();
  ctx.API.store.sourceType = 'google';
  const src = JSON.parse(JSON.stringify(baseEvent));
  src.sourceType = 'google';
  src.key = 'account::calendar';
  src.accountId = 'account';
  await ctx.__copy(src, 2);
  assert.equal(ctx.__created.event.color, '#5B9DD9');
  assert.equal(ctx.__created.calendarId, 'account::calendar');
  assert.equal(ctx.__created.accountId, 'account');
});

test('复制重复主事件保留 RRULE，复制单次实例则只产生单次行程', async () => {
  const ctx = loadCopyEvent();
  ctx.API.store.sourceType = 'google';
  const master = JSON.parse(JSON.stringify(baseEvent));
  master.sourceType = 'google';
  master.recurrence = ['RRULE:FREQ=WEEKLY;BYDAY=TH'];
  await ctx.__copy(master, 1);
  assert.equal(JSON.stringify(ctx.__created.event.recurrence), JSON.stringify(master.recurrence));

  const instance = JSON.parse(JSON.stringify(baseEvent));
  instance.sourceType = 'google';
  instance.recurringEventId = 'master';
  instance.recurrence = ['RRULE:FREQ=WEEKLY;BYDAY=TH'];
  await ctx.__copy(instance, 1);
  assert.equal('recurrence' in ctx.__created.event, false);
});

test('全天事件复制按天数位移，起止保持全天格式', async () => {
  const ctx = loadCopyEvent();
  const src = JSON.parse(JSON.stringify(baseEvent));
  src.allDay = true;
  src.start = '2026-12-24';
  src.end = '2026-12-25';
  await ctx.__copy(src, 2);
  assert.equal(JSON.stringify(ctx.__saved.body.start), JSON.stringify({ date: '2026-12-26', dateTime: null, timeZone: null }));
  assert.equal(JSON.stringify(ctx.__saved.body.end), JSON.stringify({ date: '2026-12-27', dateTime: null, timeZone: null }));
});

test('源事件没有颜色时不下发 color 字段，避免被写成白色', async () => {
  const ctx = loadCopyEvent();
  const src = JSON.parse(JSON.stringify(baseEvent));
  src.color = '';
  await ctx.__copy(src, 1);
  assert.equal('color' in ctx.__saved.body, false);
});