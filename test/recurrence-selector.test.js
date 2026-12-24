const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const test = require('node:test');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const editorSource = fs.readFileSync(path.join(root, 'src/renderer/editor.js'), 'utf8');
const parserSource = fs.readFileSync(path.join(root, 'src/renderer/parser.js'), 'utf8');
const appSource = fs.readFileSync(path.join(root, 'src/renderer/app.js'), 'utf8');

function matchBrace(source, brace) {
  let depth = 0;
  for (let i = brace; i < source.length; i += 1) {
    if (source[i] === '{') depth += 1;
    else if (source[i] === '}') {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  throw new Error('brace boundary incomplete');
}

function extractFunction(source, name) {
  const marker = `function ${name}(`;
  const at = source.indexOf(marker);
  assert.ok(at >= 0, `missing function ${name}`);
  const paramsAt = source.indexOf('(', at);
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
  return source.slice(at, matchBrace(source, brace) + 1);
}

function makeClassList() {
  const values = new Set();
  return {
    toggle(name, force) {
      if (force === undefined) {
        if (values.has(name)) values.delete(name);
        else values.add(name);
      } else if (force) values.add(name);
      else values.delete(name);
    },
    add(name) { values.add(name); },
    remove(name) { values.delete(name); },
    contains(name) { return values.has(name); }
  };
}

function makeHarness() {
  const weekKeys = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'];
  const chips = weekKeys.map((key) => ({ key, disabled: false, classList: makeClassList() }));
  const T = {
    unitDay: '天', unitWeek: '週', unitMonth: '月', unitYear: '年',
    repWeekdays: ['日', '一', '二', '三', '四', '五', '六'],
    repWeekdaysShort: ['日', '一', '二', '三', '四', '五', '六'],
    repWeekdaysLong: ['星期日', '星期一', '星期二', '星期三', '星期四', '星期五', '星期六'],
    repeatDaily: '每天', repeatWeekly: '每週', repeatWeekdays: '週一至週五',
    repeatMonthly: '每月', repeatYearly: '每年', nthLast: '最後一個',
    nthOne: (n) => `第 ${n} 個`, repeatCountOnly: (n) => `共 ${n} 次`,
    until: '至', chooseDate: '選擇日期', freqNone: '不重複',
    repeatForever: '不斷重複', interval: '間隔', count: '次數', times: '次', ends: '結束',
    listSeparator: '、'
  };
  const parserContext = { window: {} };
  vm.createContext(parserContext);
  vm.runInContext(parserSource, parserContext);
  const P = parserContext.window.CW.parser;
  const dateUtils = {
    parseYmd: (s) => new Date(Number(s.slice(0, 4)), Number(s.slice(5, 7)) - 1, Number(s.slice(8, 10))),
    ymd: (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`,
    addDays: (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n),
    toDate: (v) => (v instanceof Date ? new Date(v) : new Date(v)),
    localTimeZone: () => 'Asia/Taipei',
    daysBetween: (a, b) => Math.round((new Date(b.getFullYear(), b.getMonth(), b.getDate()) - new Date(a.getFullYear(), a.getMonth(), a.getDate())) / 86400000)
  };
  const baseState = {
    startDate: '2026-12-23', startTime: '09:00', endDate: '2026-12-23', endTime: '10:00',
    calendarId: 'local', allDay: true, freq: 'none', selectFreq: 'daily',
    byDay: [], byDayNth: false, nth: 1, weekday: 'MO',
    monthlyRule: 'dayOfMonth', byMonth: 12, byMonthDay: 23,
    endMode: 'never', until: '', count: 10, customFreq: 'WEEKLY'
  };
  const ctx = {
    state: { ...baseState },
    repeatDraft: null,
    repeatDrafts: Object.create(null),
    lastRepeatFreq: 'daily',
    byDayTouched: false,
    nthTouched: false,
    isInstance: false,
    ev: null,
    repType: { value: 'daily', disabled: false },
    repNone: { checked: true },
    repNum: { value: '1', disabled: false, classList: makeClassList() },
    repUnit: { value: '天', disabled: false, classList: makeClassList() },
    repChips: { children: chips },
    repNth: { value: '1', disabled: false, classList: makeClassList() },
    repWd: { value: 'MO', disabled: false, classList: makeClassList() },
    repUntil: { disabled: false, classList: makeClassList() },
    repUntilVal: { textContent: '' },
    repCount: { value: '10', disabled: false, readOnly: false, classList: makeClassList() },
    repNever: { checked: false, disabled: false },
    repEndBlock: { hidden: true, classList: makeClassList() },
    repCustomBlock: { classList: makeClassList() },
    repWrap: { classList: makeClassList() },
    markDirty() {},
    refreshStatus() {},
    touchRecurrence() { ctx.state.recurrenceTouched = true; },
    T, DU: dateUtils, P,
    REP_KEYS: weekKeys,
    REPEAT_WEEK_KEYS: weekKeys,
    REPEAT_FREQ_ALIASES: { monthlynth: 'monthlyNth', monthlylast: 'monthlyLast' },
    REPEAT_FREQS: new Set(['none', 'daily', 'weekly', 'weekdays', 'monthly', 'monthlyNth', 'monthlyLast', 'yearly', 'custom']),
    REPEAT_END_MODES: new Set(['never', 'until', 'count']),
    REPEAT_MONTHLY_RULES: new Set(['dayOfMonth', 'nthWeekday', 'lastWeekday'])
  };
  const names = [
    'repeatClampInt', 'repeatDateParts', 'repeatFreq', 'repeatUnitCode', 'repeatUnitLabel',
    'repeatUnitFreq', 'repeatWeekdayLabels', 'repeatNormalizeByDay',
    'normalizeRepeatState', 'describeRepeatState', 'deriveRepeatUiState',
    'rememberRepeatDraft', 'restoreRepeatDraft', 'changeRepeatFrequency',
    'syncCycleFromStart', 'lockRepeatForInstance', 'syncRep',
    'recurrenceExtras', 'toBody'
  ];
  vm.createContext(ctx);
  vm.runInContext(`${names.map((name) => extractFunction(editorSource, name)).join('\n')}\n`, ctx);
  ctx.repeatDraft = ctx.normalizeRepeatState(ctx.state);

  function reset(overrides = {}) {
    ctx.state = { ...baseState, ...overrides };
    ctx.repeatDrafts = Object.create(null);
    ctx.byDayTouched = false;
    ctx.nthTouched = false;
    ctx.isInstance = false;
    ctx.ev = null;
    ctx.repeatDraft = ctx.normalizeRepeatState(ctx.state);
    ctx.lastRepeatFreq = ctx.repeatDraft.selectFreq;
    ctx.repNone.checked = !ctx.repeatDraft.repeatEnabled;
    ctx.repType.value = ctx.repeatDraft.selectFreq;
    ctx.repNum.value = String(ctx.repeatDraft.interval);
    ctx.repUnit.value = ctx.repeatUnitLabel(ctx.repeatDraft.unit);
    ctx.repNth.value = String(ctx.repeatDraft.nth);
    ctx.repWd.value = ctx.repeatDraft.weekday;
    ctx.repCount.value = String(ctx.repeatDraft.count);
    ctx.repNever.checked = ctx.repeatDraft.endMode === 'never';
    ctx.syncRep();
    return ctx;
  }

  function ruleFromDraft() {
    const d = ctx.repeatDraft;
    return ctx.P.buildRRule({
      freq: d.freq,
      interval: d.interval,
      byDay: d.byDay,
      nth: d.nth,
      byDayNth: d.byDayNth,
      weekday: d.weekday,
      byMonth: d.byMonth,
      byMonthDay: d.byMonthDay,
      endType: d.endMode,
      count: d.count,
      until: d.until,
      customFreq: d.customFreq,
      allDay: true,
      floatingUntil: true
    });
  }

  function bodyFromState(overrides = {}) {
    return ctx.toBody({ ...baseState, ...overrides }, { includeRecurrence: true });
  }

  return { ctx, reset, ruleFromDraft, bodyFromState };
}

const { ctx, reset, ruleFromDraft, bodyFromState } = makeHarness();

test('T01 新事件默认 No repeat，所有重複控件反灰且不输出 RRULE', () => {
  reset();
  assert.equal(ctx.repeatDraft.repeatEnabled, false);
  assert.equal(ctx.repNone.checked, true);
  assert.equal(ctx.repType.value, 'daily');
  assert.equal(ctx.repType.disabled, true);
  assert.equal(ctx.repNum.disabled, true);
  assert.equal(ctx.repUnit.disabled, true);
  assert.equal(ctx.repChips.children.every((b) => b.disabled), true);
  assert.equal(ctx.repNever.disabled, true);
  assert.equal(ctx.repUntil.disabled, true);
  assert.equal(ctx.repCount.disabled, true);
  assert.equal(ctx.repEndBlock.hidden, false);
  assert.equal(ruleFromDraft(), null);
});

test('T02 取消 No repeat 后恢复原频率、星期与 Ends 草稿', () => {
  reset({ freq: 'none', selectFreq: 'weekly', byDay: ['MO', 'WE', 'FR'], endMode: 'until', until: '2026-12-31', count: 6 });
  assert.equal(ctx.repNone.checked, true);
  assert.equal(ctx.repType.value, 'weekly');
  assert.equal(ctx.repUntilVal.textContent, '2026-12-31');
  assert.equal(ctx.repCount.value, '6');
  ctx.repNone.checked = false;
  ctx.syncRep();
  assert.equal(ctx.repeatDraft.repeatEnabled, true);
  assert.equal(ctx.repeatDraft.freq, 'weekly');
  assert.equal(JSON.stringify(ctx.repeatDraft.byDay), JSON.stringify(['MO', 'WE', 'FR']));
  assert.equal(ctx.repChips.children.find((b) => b.key === 'MO').disabled, false);
  assert.equal(ruleFromDraft(), 'RRULE:FREQ=WEEKLY;BYDAY=MO,WE,FR;UNTIL=20261231');
});

test('T03 Weekly 选择星期一、三、五并输出正确 BYDAY', () => {
  reset({ freq: 'weekly', byDay: ['MO', 'WE', 'FR'] });
  assert.equal(JSON.stringify(ctx.repeatDraft.byDay), JSON.stringify(['MO', 'WE', 'FR']));
  assert.equal(JSON.stringify(ctx.repChips.children.filter((b) => b.classList.contains('on')).map((b) => b.key)), JSON.stringify(['MO', 'WE', 'FR']));
  assert.equal(ruleFromDraft(), 'RRULE:FREQ=WEEKLY;BYDAY=MO,WE,FR');
});

test('T04 Weekly 切 Daily 再切回 Weekly，星期选择保留', () => {
  reset({ freq: 'weekly', byDay: ['MO', 'WE', 'FR'] });
  ctx.changeRepeatFrequency('daily');
  assert.equal(ctx.repeatDraft.freq, 'daily');
  assert.equal(JSON.stringify(ctx.repeatDraft.byDay), JSON.stringify([]));
  ctx.changeRepeatFrequency('weekly');
  assert.equal(ctx.repeatDraft.freq, 'weekly');
  assert.equal(JSON.stringify(ctx.repeatDraft.byDay), JSON.stringify(['MO', 'WE', 'FR']));
  assert.equal(ruleFromDraft(), 'RRULE:FREQ=WEEKLY;BYDAY=MO,WE,FR');
});

test('T05 Weekly 切 Monthly 后只启用日期模式控件', () => {
  reset({ freq: 'weekly', byDay: ['MO', 'WE', 'FR'] });
  ctx.changeRepeatFrequency('monthly');
  assert.equal(ctx.repeatDraft.freq, 'monthly');
  assert.equal(ctx.repeatDraft.unit, 'MONTH');
  assert.equal(ctx.repNum.disabled, false);
  assert.equal(ctx.repUnit.disabled, true);
  assert.equal(ctx.repChips.children.every((b) => b.disabled), true);
  assert.equal(ctx.repNth.disabled, true);
  assert.equal(ctx.repWd.disabled, true);
  assert.equal(ruleFromDraft(), 'RRULE:FREQ=MONTHLY;BYMONTHDAY=23');
});

test('T06 Monthly 日期模式与第 N 个星期模式互不污染', () => {
  reset({ freq: 'monthly', monthlyRule: 'dayOfMonth', byMonthDay: 15, byDay: [] });
  assert.equal(ctx.repNth.disabled, true);
  assert.equal(ctx.repWd.disabled, true);
  assert.equal(ruleFromDraft(), 'RRULE:FREQ=MONTHLY;BYMONTHDAY=15');

  reset({ freq: 'monthlyNth', monthlyRule: 'nthWeekday', nth: 2, weekday: 'TU', byDay: ['TU'], byDayNth: true });
  assert.equal(ctx.repNth.disabled, false);
  assert.equal(ctx.repWd.disabled, false);
  assert.equal(ctx.repChips.children.every((b) => b.disabled), true);
  assert.equal(ruleFromDraft(), 'RRULE:FREQ=MONTHLY;BYDAY=2TU');
});

test('T07 每月第 5 个与最后一个星期几必须是不同规则', () => {
  reset({ freq: 'monthlyNth', monthlyRule: 'nthWeekday', nth: 5, weekday: 'MO', byDay: ['MO'], byDayNth: true });
  const fifth = ruleFromDraft();
  reset({ freq: 'monthlyLast', monthlyRule: 'lastWeekday', nth: 1, weekday: 'MO', byDay: ['MO'], byDayNth: false });
  const last = ruleFromDraft();
  assert.equal(fifth, 'RRULE:FREQ=MONTHLY;BYDAY=5MO');
  assert.equal(last, 'RRULE:FREQ=MONTHLY;BYDAY=-1MO');
  assert.notEqual(fifth, last);

  const fifthParsed = ctx.P.parseRRule('RRULE:FREQ=MONTHLY;INTERVAL=2;BYDAY=5MO');
  const lastParsed = ctx.P.parseRRule('RRULE:FREQ=MONTHLY;INTERVAL=2;BYDAY=-1MO');
  assert.equal(ctx.normalizeRepeatState({ ...fifthParsed, startDate: '2026-12-01' }).monthlyRule, 'nthWeekday');
  assert.equal(ctx.normalizeRepeatState({ ...lastParsed, startDate: '2026-12-01' }).monthlyRule, 'lastWeekday');
});

test('T08 Ends Never 时日期与次数反灰，切 On 后日期启用', () => {
  reset({ freq: 'weekly', byDay: ['MO'], endMode: 'never' });
  assert.equal(ctx.repNever.checked, true);
  assert.equal(ctx.repUntil.classList.contains('is-off'), true);
  assert.equal(ctx.repCount.classList.contains('is-off'), true);
  assert.equal(ctx.repCount.readOnly, true);
  ctx.repeatDraft.endMode = 'until';
  ctx.repeatDraft.until = '2026-12-31';
  ctx.syncRep();
  assert.equal(ctx.repNever.checked, false);
  assert.equal(ctx.repUntil.classList.contains('is-off'), false);
  assert.equal(ctx.repUntilVal.textContent, '2026-12-31');
  assert.equal(ruleFromDraft(), 'RRULE:FREQ=WEEKLY;BYDAY=MO;UNTIL=20261231');
});

test('T09 Ends On 切 After 后次数启用且不输出 UNTIL', () => {
  reset({ freq: 'weekly', byDay: ['MO'], endMode: 'until', until: '2026-12-31', count: 8 });
  ctx.repeatDraft.endMode = 'count';
  ctx.syncRep();
  assert.equal(ctx.repCount.classList.contains('is-off'), false);
  assert.equal(ctx.repCount.readOnly, false);
  assert.equal(ctx.repUntil.classList.contains('is-off'), true);
  assert.equal(ctx.repCount.value, '8');
  assert.equal(ruleFromDraft(), 'RRULE:FREQ=WEEKLY;BYDAY=MO;COUNT=8');
});

test('T10 After 切 Never 再切回 After，次数保留', () => {
  reset({ freq: 'weekly', byDay: ['MO'], endMode: 'count', count: 8 });
  ctx.repeatDraft.endMode = 'never';
  ctx.syncRep();
  assert.equal(ctx.repCount.value, '8');
  assert.equal(ctx.repCount.classList.contains('is-off'), true);
  ctx.repeatDraft.endMode = 'count';
  ctx.syncRep();
  assert.equal(ctx.repCount.value, '8');
  assert.equal(ctx.repCount.classList.contains('is-off'), false);
  assert.equal(ruleFromDraft(), 'RRULE:FREQ=WEEKLY;BYDAY=MO;COUNT=8');
});

test('T11 勾选 No repeat 后所有重複栏位反灰且值保留', () => {
  reset({ freq: 'weekly', selectFreq: 'weekly', byDay: ['MO', 'WE'], endMode: 'count', count: 6 });
  ctx.repNone.checked = true;
  ctx.syncRep();
  assert.equal(ctx.repeatDraft.repeatEnabled, false);
  assert.equal(ctx.repType.disabled, true);
  assert.equal(ctx.repNum.disabled, true);
  assert.equal(ctx.repUnit.disabled, true);
  assert.equal(ctx.repChips.children.every((b) => b.disabled), true);
  assert.equal(ctx.repNever.disabled, true);
  assert.equal(ctx.repUntil.disabled, true);
  assert.equal(ctx.repCount.disabled, true);
  assert.equal(JSON.stringify(ctx.repeatDraft.byDay), JSON.stringify(['MO', 'WE']));
  assert.equal(ctx.repeatDraft.count, 6);
  assert.equal(ruleFromDraft(), null);
});

test('T12 取消 No repeat 后完整恢复频率、星期与 Ends', () => {
  reset({ freq: 'weekly', selectFreq: 'weekly', byDay: ['MO', 'WE'], endMode: 'count', count: 6 });
  ctx.repNone.checked = true;
  ctx.syncRep();
  ctx.repNone.checked = false;
  ctx.syncRep();
  assert.equal(ctx.repeatDraft.repeatEnabled, true);
  assert.equal(ctx.repeatDraft.freq, 'weekly');
  assert.equal(JSON.stringify(ctx.repeatDraft.byDay), JSON.stringify(['MO', 'WE']));
  assert.equal(ctx.repeatDraft.endMode, 'count');
  assert.equal(ctx.repeatDraft.count, 6);
  assert.equal(ctx.repChips.children.find((b) => b.key === 'WE').disabled, false);
});

test('T13 已手动选择星期时，改起始日期不覆盖选择', () => {
  reset({ freq: 'weekly', byDay: ['MO', 'WE', 'FR'] });
  ctx.byDayTouched = true;
  ctx.state.startDate = '2026-12-24';
  ctx.syncCycleFromStart();
  assert.equal(JSON.stringify(ctx.repeatDraft.byDay), JSON.stringify(['MO', 'WE', 'FR']));
});

test('T14 未手动选择星期时，改起始日期同步默认星期', () => {
  reset({ freq: 'weekly', byDay: ['WE'] });
  ctx.byDayTouched = false;
  ctx.state.startDate = '2026-12-24';
  ctx.syncCycleFromStart();
  assert.equal(JSON.stringify(ctx.repeatDraft.byDay), JSON.stringify(['TH']));
});

test('T15 单纯同步 DOM 不应标记 recurrenceTouched', () => {
  reset({ freq: 'weekly', byDay: ['MO'] });
  ctx.state.recurrenceTouched = false;
  ctx.syncRep();
  assert.equal(ctx.state.recurrenceTouched, false);
  const syncBody = extractFunction(editorSource, 'syncRep');
  const cycleBody = extractFunction(editorSource, 'syncCycleFromStart');
  assert.equal(syncBody.includes('touchRecurrence'), false);
  assert.equal(cycleBody.includes('touchRecurrence'), false);
});

test('T16 切换多种频率后只输出目前有效的 RRULE', () => {
  reset({ freq: 'weekly', byDay: ['MO', 'WE'] });
  assert.equal(ruleFromDraft(), 'RRULE:FREQ=WEEKLY;BYDAY=MO,WE');
  ctx.changeRepeatFrequency('daily');
  assert.equal(ruleFromDraft(), 'RRULE:FREQ=DAILY');
  ctx.changeRepeatFrequency('monthlyNth');
  ctx.repNth.value = '3';
  ctx.repWd.value = 'TH';
  ctx.repeatDraft.nth = 3;
  ctx.repeatDraft.weekday = 'TH';
  ctx.repeatDraft.byDay = ['TH'];
  ctx.repeatDraft.byDayNth = true;
  ctx.syncRep();
  assert.equal(ruleFromDraft(), 'RRULE:FREQ=MONTHLY;BYDAY=3TH');
  assert.equal(ruleFromDraft().includes('WEEKLY'), false);
});

test('T17 重新开启既有每週与每月规则可正确还原', () => {
  const weekly = ctx.P.parseRRule('RRULE:FREQ=WEEKLY;BYDAY=MO,WE,FR;UNTIL=20261231T235959');
  reset({ ...weekly, startDate: '2026-12-23', endMode: weekly.endType });
  assert.equal(ctx.repeatDraft.freq, 'weekly');
  assert.equal(JSON.stringify(ctx.repeatDraft.byDay), JSON.stringify(['MO', 'WE', 'FR']));
  assert.equal(ctx.repeatDraft.endMode, 'until');
  assert.equal(ctx.repeatDraft.until, '2026-12-31');

  const monthly = ctx.P.parseRRule('RRULE:FREQ=MONTHLY;BYDAY=5MO;COUNT=5');
  reset({ ...monthly, startDate: '2026-12-01', endMode: monthly.endType, monthlyRule: 'nthWeekday' });
  assert.equal(ctx.repeatDraft.freq, 'monthlyNth');
  assert.equal(ctx.repeatDraft.nth, 5);
  assert.equal(ctx.repeatDraft.weekday, 'MO');
  assert.equal(ctx.repeatDraft.endMode, 'count');
  assert.equal(ruleFromDraft(), 'RRULE:FREQ=MONTHLY;BYDAY=5MO;COUNT=5');
});

test('T18 储存后重新开启，UI 状态与实际 RRULE 一致', () => {
  const body = bodyFromState({
    freq: 'monthlyNth', monthlyRule: 'nthWeekday', nth: 5, weekday: 'MO',
    byDay: ['MO'], byDayNth: true, endMode: 'count', count: 5
  });
  assert.equal(body.recurrence[0], 'RRULE:FREQ=MONTHLY;BYDAY=5MO;COUNT=5');
  const parsed = ctx.P.parseRRule(body.recurrence[0]);
  reset({ ...parsed, startDate: '2026-12-23', endMode: parsed.endType, monthlyRule: 'nthWeekday' });
  assert.equal(ctx.repType.value, 'monthlyNth');
  assert.equal(ctx.repNth.value, '5');
  assert.equal(ctx.repWd.value, 'MO');
  assert.equal(ctx.repCount.value, '5');
  assert.equal(ruleFromDraft(), body.recurrence[0]);
});

test('T19 非本地重复实例锁定重複控件，本地实例保持可编辑', () => {
  reset({ freq: 'weekly', byDay: ['MO'] });
  assert.equal(ctx.repType.disabled, false);
  assert.equal(ctx.repWrap.classList.contains('is-instance-locked'), false);
  ctx.lockRepeatForInstance();
  assert.equal(ctx.repType.disabled, true);
  assert.equal(ctx.repNum.disabled, true);
  assert.equal(ctx.repUnit.disabled, true);
  assert.equal(ctx.repNever.disabled, true);
  assert.equal(ctx.repUntil.disabled, true);
  assert.equal(ctx.repCount.disabled, true);
  assert.equal(ctx.repNth.disabled, true);
  assert.equal(ctx.repWd.disabled, true);
  assert.equal(ctx.repChips.children.every((b) => b.disabled), true);
  assert.equal(ctx.repWrap.classList.contains('is-instance-locked'), true);
});

test('T20 instance 范围储存不输出 RRULE，future/all 保留 RRULE', () => {
  const base = {
    startDate: '2026-12-23', startTime: '09:00', endDate: '2026-12-23', endTime: '10:00',
    calendarId: 'local', allDay: true, freq: 'weekly', byDay: ['MO'], endMode: 'never'
  };
  const instanceBody = ctx.toBody(base, { includeRecurrence: false });
  assert.equal(instanceBody.recurrence, undefined);
  const seriesBody = ctx.toBody(base, { includeRecurrence: true });
  assert.equal(seriesBody.recurrence[0], 'RRULE:FREQ=WEEKLY;BYDAY=MO');
});


test('T21 Ends 三態的 disabled 與可互動狀態一致', () => {
  reset({ freq: 'weekly', byDay: ['MO'], endMode: 'never' });
  assert.equal(ctx.repUntil.disabled, true);
  assert.equal(ctx.repCount.disabled, true);

  ctx.repeatDraft.endMode = 'until';
  ctx.repeatDraft.until = '2026-12-31';
  ctx.syncRep();
  assert.equal(ctx.repUntil.disabled, false);
  assert.equal(ctx.repCount.disabled, true);

  ctx.repeatDraft.endMode = 'count';
  ctx.repeatDraft.count = 5;
  ctx.syncRep();
  assert.equal(ctx.repUntil.disabled, true);
  assert.equal(ctx.repCount.disabled, false);
  assert.equal(ctx.repCount.readOnly, false);
});

test('T22 自訂模式 Ends 三態的 disabled 與一般模式一致', () => {
  reset({ freq: 'custom', selectFreq: 'custom', customFreq: 'WEEKLY', byDay: ['MO'], endMode: 'never' });
  assert.equal(ctx.repUntil.disabled, true);
  assert.equal(ctx.repCount.disabled, true);

  ctx.repeatDraft.endMode = 'until';
  ctx.repeatDraft.until = '2026-12-31';
  ctx.syncRep();
  assert.equal(ctx.repUntil.disabled, false);
  assert.equal(ctx.repCount.disabled, true);

  ctx.repeatDraft.endMode = 'count';
  ctx.repeatDraft.count = 4;
  ctx.syncRep();
  assert.equal(ctx.repUntil.disabled, true);
  assert.equal(ctx.repCount.disabled, false);
});

test('T23 切換 Ends 不清空未啟用欄位的草稿值', () => {
  reset({ freq: 'weekly', byDay: ['MO'], endMode: 'until', until: '2026-12-31', count: 7 });
  ctx.repeatDraft.endMode = 'count';
  ctx.syncRep();
  assert.equal(ctx.repeatDraft.until, '2026-12-31');

  ctx.repeatDraft.endMode = 'never';
  ctx.syncRep();
  assert.equal(ctx.repeatDraft.until, '2026-12-31');
  assert.equal(ctx.repeatDraft.count, 7);
});

test('T24 doUpdate 本地 instance 分支不走 split，future 分支才走 split', () => {
  const body = extractFunction(appSource, 'doUpdate');
  assert.equal(body.includes("saveScope === 'instance'"), true);
  assert.equal(body.includes("saveScope === 'future'"), true);
  assert.equal(body.includes('window.api.local.split'), true);
  assert.equal(body.includes('window.api.local.save'), true);

  const deleteBody = extractFunction(appSource, 'doDelete');
  assert.equal(deleteBody.includes('window.api.local.split'), true);
});
