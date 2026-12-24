const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const test = require('node:test');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const parserSource = fs.readFileSync(path.join(root, 'src/renderer/parser.js'), 'utf8');
const editorSource = fs.readFileSync(path.join(root, 'src/renderer/editor.js'), 'utf8');
const apiSource = fs.readFileSync(path.join(root, 'src/renderer/api.js'), 'utf8');
const dateUtilsSource = fs.readFileSync(path.join(root, 'src/renderer/date-utils.js'), 'utf8');
const cssSource = fs.readFileSync(path.join(root, 'src/styles.css'), 'utf8');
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
  throw new Error('brace boundary incomplete');
}

function extractFunction(source, name) {
  const marker = `function ${name}(`;
  const at = source.indexOf(marker);
  assert.ok(at >= 0, `missing function ${name}`);
  let depth = 0;
  let i = source.indexOf('(', at);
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

function extractMethod(source, marker) {
  const at = source.indexOf(marker);
  assert.ok(at >= 0, `missing method ${marker}`);
  const brace = source.indexOf('{', at + marker.length - 1);
  return source.slice(brace, matchBrace(source, brace) + 1);
}

const pctx = { window: {} };
vm.createContext(pctx);
vm.runInContext(parserSource, pctx);
const P = pctx.window.CW.parser;
const NOW = vm.runInContext('new Date(2026, 11, 24)', pctx);
const parse = (text) => P.parse(text, NOW);

const dctx = { window: {} };
vm.createContext(dctx);
vm.runInContext(dateUtilsSource, dctx);
const DU = dctx.window.CW.dateUtils;

const collect = new Function(
  'cur', 'f', 'writableCals', 'T',
  extractMethod(editorSource, 'collect() {').slice(1, -1)
);
const toBody = new Function(
  'DU', 'P', 'normalizeRepeatState', 'recurrenceExtras',
  `return (${extractFunction(editorSource, 'toBody')});`
)(DU, P, (v) => ({ ...v, freq: 'none', endMode: v.endMode || 'never', byDay: [] }), () => []);

const T = {
  noTitle: 'no title',
  selectWritableCalendar: 'no cal',
  endBeforeStart: 'end before start',
  endBeforeStartTime: 'end time must be later',
  invalidDateTime: 'invalid datetime'
};
const fields = () => ({ title: { value: '測試' }, location: { value: '' }, description: { value: '' } });
const cals = [{ key: 'local' }];
const cur = (over) => ({
  date: '2026-12-28', endDate: '2026-12-28',
  startTime: '09:00', endTime: '10:00',
  allDay: false, calendarId: 'local', ...over
});

test('A 單一時間：18:30 推算為 19:30，且不冒充原文辨識結果', () => {
  const r = parse('日期:12/28 18:30');
  assert.equal(r.startDate, '2026-12-28');
  assert.equal(r.startTime, '18:30');
  assert.equal(r.endTime, '19:30');
  assert.equal(r.endTimeMatched, false);
  const out = collect(cur({ startTime: r.startTime, endTime: r.endTime }), fields(), cals, T);
  assert.ok(out.value);
  assert.equal(out.value.startTime, '18:30');
  assert.equal(out.value.endTime, '19:30');
});

test('B 明確時間區間：18:30-20:00 完整保留', () => {
  const r = parse('日期:12/28 18:30-20:00');
  assert.equal(r.startTime, '18:30');
  assert.equal(r.endTime, '20:00');
  assert.equal(r.endTimeMatched, true);
  const out = collect(cur({ startTime: r.startTime, endTime: r.endTime }), fields(), cals, T);
  assert.ok(out.value);
  assert.equal(out.value.startTime, '18:30');
  assert.equal(out.value.endTime, '20:00');
});

test('C 多日全天：完整保留起訖日期', () => {
  const r = parse('2027/01/01～2027/04/06');
  assert.equal(r.startDate, '2027-01-01');
  assert.equal(r.endDate, '2027-04-06');
  assert.equal(r.allDay, true);
  const out = collect(cur({ date: r.startDate, endDate: r.endDate, allDay: true }), fields(), cals, T);
  assert.ok(out.value);
  assert.equal(out.value.startDate, '2027-01-01');
  assert.equal(out.value.endDate, '2027-04-06');
});

test('D 跨日活動：12/28 23:00 至 12/29 01:00 允許建立', () => {
  const r = parse('12/28 23:00～12/29 01:00');
  assert.equal(r.startDate, '2026-12-28');
  assert.equal(r.endDate, '2026-12-29');
  assert.equal(r.startTime, '23:00');
  assert.equal(r.endTime, '01:00');
  const out = collect(cur({
    date: r.startDate, endDate: r.endDate,
    startTime: r.startTime, endTime: r.endTime
  }), fields(), cals, T);
  assert.ok(out.value);
  assert.equal(out.value.startDate, '2026-12-28');
  assert.equal(out.value.endDate, '2026-12-29');
});

test('E 無效時間：同日結束早於開始時阻止送出', () => {
  const r = parse('12/28 18:30～12/28 10:00');
  assert.equal(r.startTime, '18:30');
  assert.equal(r.endTime, '10:00');
  const out = collect(cur({ startTime: r.startTime, endTime: r.endTime }), fields(), cals, T);
  assert.equal(out.value, undefined);
  assert.equal(out.error, T.endBeforeStartTime);
});

test('E2 空時間：非全天活動阻止送出', () => {
  const out = collect(cur({ startTime: '', endTime: '' }), fields(), cals, T);
  assert.equal(out.value, undefined);
  assert.equal(out.error, T.invalidDateTime);
});

test('F 全天活動：只輸出 start.date / end.date 且結束為次日', () => {
  const body = toBody({
    title: '測試', allDay: true,
    startDate: '2027-01-01', endDate: '2027-04-06',
    startTime: '', endTime: '',
    calendarId: 'local', freq: 'none', reminders: null
  }, { includeRecurrence: true });
  assert.equal(body.start.date, '2027-01-01');
  assert.equal(body.start.dateTime, null);
  assert.equal(body.end.date, '2027-04-07');
  assert.equal(body.end.dateTime, null);
  assert.deepEqual(body.recurrence, []);
});

test('G UI 層級：popover 高於 modal-mask 且低於 confirm-mask', () => {
  const popover = /\.popover\s*\{[^}]*z-index:\s*(\d+)/.exec(cssSource);
  const mask = /\.modal-mask\s*\{[^}]*z-index:\s*(\d+)/.exec(cssSource);
  const confirm = /\.modal-mask\.confirm-mask\s*\{[^}]*z-index:\s*(\d+)/.exec(cssSource);
  assert.ok(popover && mask && confirm, 'missing z-index rules');
  assert.ok(Number(popover[1]) > Number(mask[1]), 'popover must be above modal-mask');
  assert.ok(Number(popover[1]) < Number(confirm[1]), 'popover must stay below confirm-mask');
});

test('G2 fill 會填入推算結束時間並保留 endDate', () => {
  assert.ok(editorSource.includes('importEndTime(cur.startTime, r.endTime, cur.endDate === cur.date)'), 'fill must accept inferred end time');
  assert.ok(editorSource.includes('const parsedEnd = r.endDate || cur.date;'), 'fill must keep parsed endDate');
  assert.ok(editorSource.includes('cur.endDate = parsedEnd >= cur.date ? parsedEnd : cur.date;'));
});

test('H 建立事件分流：local 走 local.save，其餘走 gcal.createEvent', () => {
  assert.ok(apiSource.includes("store.route === 'local' || (payload && payload.calendarId === 'local')"));
  assert.ok(apiSource.includes('window.api.local.save({ body: event })'));
  assert.ok(apiSource.includes('window.api.gcal.createEvent'));
});

test('I 既有重複規則輸出不受影響', () => {
  assert.equal(P.buildRRule({ freq: 'weekly', byDay: ['MO', 'WE'], interval: 1, endType: 'never', allDay: true }), 'RRULE:FREQ=WEEKLY;BYDAY=MO,WE');
  assert.equal(P.buildRRule({ freq: 'none' }), null);
  const rule = P.parseRRule('RRULE:FREQ=MONTHLY;BYDAY=-1FR');
  assert.equal(rule.freq, 'monthlyLast');
});

/* ---------------- 提醒雙狀態（固定時刻 / 相對偏移） ---------------- */
const alertModule = (() => {
  const src = [
    extractFunction(editorSource, 'eventStartMoment'),
    "const pad2 = (n) => String(n).padStart(2, '0');",
    "const alertTimeText = (mins) => pad2(Math.floor(mins / 60)) + ':' + pad2(mins % 60);",
    "const ALERT_MAX_MINUTES = 40320;",
    "const ALERT_FIXED_PRESETS = [{ id: 'same', days: 0 }, { id: 'prev1', days: 1 }, { id: 'prev2', days: 2 }, { id: 'prev7', days: 7 }, { id: 'custom', days: null }];",
    "const ALERT_RELATIVE_UNITS = [{ id: 'minute', minutes: 1 }, { id: 'day', minutes: 1440 }, { id: 'week', minutes: 10080 }];",
    extractFunction(editorSource, 'alertClampMinutes'),
    extractFunction(editorSource, 'alertPresetDays'),
    extractFunction(editorSource, 'alertDefaultFixed'),
    extractFunction(editorSource, 'alertDefaultRelative'),
    extractFunction(editorSource, 'defaultAlert'),
    extractFunction(editorSource, 'blankAlert'),
    extractFunction(editorSource, 'alertSnapshot'),
    extractFunction(editorSource, 'alertRowState'),
    extractFunction(editorSource, 'normalizeAlert'),
    extractFunction(editorSource, 'alertFixedMinutes'),
    extractFunction(editorSource, 'alertRelativeMinutes'),
    extractFunction(editorSource, 'alertToMinutes'),
    extractFunction(editorSource, 'alertFromMinutes'),
    'return { alertFromMinutes, alertToMinutes, alertSnapshot, alertRowState, normalizeAlert, defaultAlert, blankAlert };'
  ].join('\n');
  return new Function(src)();
})();

const endTimeModule = (() => {
  const src = [extractFunction(editorSource, 'importEndTime'), 'return { importEndTime };'].join('\n');
  return new Function(src)();
})();

test('J1 雙狀態：一筆提醒同時保留 fixedAllDay 與 relative', () => {
  const a = alertModule.normalizeAlert({ count: 1, unit: 'week', time: '09:00', draft: false });
  assert.equal(a.activeMode, 'relative');
  /* 舊格式「1 週前 09:00」在固定側要保留同一語意，不可退化成當天 */
  assert.deepEqual(a.fixedAllDay, { preset: 'prev7', days: 7, time: '09:00' });
  assert.deepEqual(a.relative, { count: 1, unit: 'week' });
  const b = alertModule.normalizeAlert(a);
  assert.deepEqual(b, a, '重開後雙狀態不得流失');
});

test('J2 Google 回填整天倍數：寫入相對側，固定側留預設', () => {
  const v = { startDate: '2026-12-28', startTime: '09:00', allDay: false };
  const a = alertModule.alertFromMinutes(10080, v);
  assert.equal(a.activeMode, 'relative');
  assert.deepEqual(a.relative, { count: 1, unit: 'week' });
  assert.deepEqual(a.fixedAllDay, { preset: 'same', days: 0, time: '09:00' });
  assert.equal(a.draft, false);
});

test('J3 Google 回填非整天倍數：寫入固定側，相對側留預設', () => {
  const v = { startDate: '2026-12-28', startTime: '09:00', allDay: false };
  const a = alertModule.alertFromMinutes(30, v);
  assert.equal(a.activeMode, 'fixed');
  assert.deepEqual(a.fixedAllDay, { preset: 'custom', days: 0, time: '08:30' });
  assert.deepEqual(a.relative, { count: 1, unit: 'week' });
});

test('J4 activeMode 決定 toBody 換算哪一側，none 不輸出提醒', () => {
  const v = { startDate: '2026-12-28', startTime: '09:00', allDay: false };
  const fixed = alertModule.normalizeAlert({
    activeMode: 'fixed',
    fixedAllDay: { preset: 'prev1', days: 1, time: '09:00' },
    relative: { count: 3, unit: 'day' }
  });
  assert.equal(alertModule.alertToMinutes(fixed, v), 1440);
  const relative = alertModule.normalizeAlert({
    activeMode: 'relative',
    fixedAllDay: { preset: 'prev1', days: 1, time: '09:00' },
    relative: { count: 2, unit: 'week' }
  });
  assert.equal(alertModule.alertToMinutes(relative, v), 20160);
  const none = alertModule.normalizeAlert({
    activeMode: 'none',
    fixedAllDay: { preset: 'same', days: 0, time: '09:00' },
    relative: { count: 1, unit: 'week' }
  });
  assert.equal(alertModule.alertToMinutes(none, v), null);
});

test('J5 全天活動的固定時刻以當天 00:00 起算', () => {
  const v = { startDate: '2027-01-01', startTime: '', allDay: true };
  const a = alertModule.normalizeAlert({
    activeMode: 'fixed',
    fixedAllDay: { preset: 'same', days: 0, time: '09:00' },
    relative: { count: 1, unit: 'week' }
  });
  assert.equal(alertModule.alertToMinutes(a, v), 540);
  const prev = alertModule.normalizeAlert({
    activeMode: 'fixed',
    fixedAllDay: { preset: 'prev1', days: 1, time: '09:00' },
    relative: { count: 1, unit: 'week' }
  });
  assert.equal(alertModule.alertToMinutes(prev, v), 1980);
});

test('J6 固定時刻五個選項、相對單位與上限提示都存在', () => {
  for (const id of ['alertSameDay', 'alertPrev1Day', 'alertPrev2Day', 'alertPrev7Day', 'alertCustom']) {
    assert.ok(editorSource.includes(id), `missing ${id}`);
  }
  assert.ok(editorSource.includes("['minute', T.alertUnitMinute"));
  assert.ok(editorSource.includes("['week', T.alertUnitWeek"));
  assert.ok(editorSource.includes('REMIND_LIMIT'));
  assert.ok(editorSource.includes('T.alertLimit'));
});

test('J7 提醒列單列不換行、尾端按鈕不掉行、子元素 min-width 為 0', () => {
  assert.ok(/\.ed-body\s+\.remind-row\s*\{[^}]*flex-wrap:\s*nowrap/.test(cssSource), 'remind-row must not wrap');
  assert.ok(/\.ed-body\s+\.remind-row\s*>\s*\*\s*\{[^}]*min-width:\s*0/.test(cssSource), 'children need min-width:0');
  assert.ok(/\.modal\.editor-modal\s+\.ed-right\s*\{[^}]*overflow:\s*visible/.test(cssSource), 'right column must not clip');
});

test('J8 Alert 區塊直向排列、標籤與 before 不折行、欄寬受限', () => {
  assert.ok(/\.modal\.editor-modal\s+\.ed-right\s+\.field-remind\s*\{[^}]*flex-direction:\s*column/.test(cssSource), 'Alert block must stack');
  assert.ok(/\.modal\.editor-modal\s+\.ed-right\s+\.field-remind\s*>\s*label\s*\{[^}]*white-space:\s*nowrap/.test(cssSource), 'Alert label must not wrap');
  assert.ok(/\.ed-body\s+\.remind-row\s+\.remind-before\s*\{[^}]*white-space:\s*nowrap/.test(cssSource), 'before must not wrap');
  assert.ok(/\.modal\.editor-modal\s+\.ed-grid\s*>\s*\.ed-left[\s\S]{0,300}min-width:\s*0/.test(cssSource), 'grid columns need min-width:0');
  assert.ok(/grid-template-columns:\s*minmax\(0,\s*1fr\)\s+minmax\(0,\s*1\.05fr\)/.test(cssSource), '双栏比例应为 1fr / 1.05fr，右栏略宽');
});

test('J9 提醒尾端：頂端固定草稿列，達上限有明確提示', () => {
  assert.ok(editorSource.includes('state.reminders = [defaultAlert(), ...active]'), 'top draft row');
  assert.ok(editorSource.includes("setStatus(T.alertLimit || '提醒最多 4 筆', true)"), 'limit status hint');
  assert.ok(editorSource.includes("T.alertLimit || '提醒最多 4 筆'"), 'limit title hint');
  assert.ok(/\.remind-row\s+\.remind-add\s*\{[^}]*color:\s*var\(--ok/.test(cssSource), 'add button green');
  assert.ok(/\.remind-row\s+\.remind-del\s*\{[^}]*color:\s*var\(--danger/.test(cssSource), 'delete button red');
});

test('J10 提醒列三態：草稿全灰、相對側可操作、固定側可操作', () => {
  const draft = alertModule.alertRowState({ draft: true, activeMode: 'none' });
  assert.equal(draft.tail, 'add');
  assert.equal(draft.fixedEnabled, false);
  assert.equal(draft.relEnabled, false);
  assert.equal(draft.fixedCheckEnabled, false);
  assert.equal(draft.relCheckEnabled, false);

  const relative = alertModule.alertRowState({
    draft: false,
    activeMode: 'relative',
    fixedAllDay: { preset: 'same', days: 0, time: '09:00' },
    relative: { count: 1, unit: 'week' }
  });
  assert.equal(relative.tail, 'remove');
  assert.equal(relative.relOn, true);
  assert.equal(relative.relEnabled, true);
  assert.equal(relative.relCheckEnabled, true);
  assert.equal(relative.fixedEnabled, false);
  assert.equal(relative.fixedTimeEnabled, false);
  assert.equal(relative.fixedCheckEnabled, true);
  assert.equal(relative.relCheckEnabled, true);

  const fixed = alertModule.alertRowState({
    draft: false,
    activeMode: 'fixed',
    fixedAllDay: { preset: 'custom', days: 0, time: '08:30' },
    relative: { count: 1, unit: 'week' }
  });
  assert.equal(fixed.tail, 'remove');
  assert.equal(fixed.fixedOn, true);
  assert.equal(fixed.fixedEnabled, true);
  assert.equal(fixed.fixedTimeEnabled, true);
  assert.equal(fixed.relEnabled, false);
  assert.equal(fixed.fixedCheckEnabled, true);
  assert.equal(fixed.relCheckEnabled, true);
});

test('J12 雙側 checkbox 可切換、Custom 時間浮層與數字框箭頭', () => {
  /* 點固定側 checkbox 一律切 fixed；點相對側一律切 relative，不被 disabled 鎖死 */
  assert.ok(editorSource.includes("alert.activeMode = 'fixed';"), 'fixed checkbox switches to fixed');
  assert.ok(editorSource.includes("alert.activeMode = 'relative';"), 'relative checkbox switches to relative');
  assert.ok(editorSource.includes('fixedChk.disabled = !st.fixedCheckEnabled'), 'fixed checkbox stays clickable when active');
  assert.ok(editorSource.includes('relChk.disabled = !st.relCheckEnabled'), 'relative checkbox stays clickable when active');
  /* Custom 時間只在固定側生效且 preset 為 custom 時顯示，切換 preset / relative 立即隱藏 */
  assert.ok(editorSource.includes('fixedTime.el.hidden = !st.fixedTimeEnabled'), 'custom time overlay hides automatically');
  assert.ok(/\.remind-row\s*\{[^}]*position:\s*relative/.test(cssSource), 'row anchors the overlay');
  assert.ok(/\.remind-row\s+\.remind-time\s*\{[^}]*position:\s*absolute/.test(cssSource), 'custom time is an overlay');
  assert.ok(/\.remind-row\s+\.remind-time\s*\{[^}]*right:\s*calc\(var\(--ctl-h\)/.test(cssSource), 'overlay keeps clear of the trailing x');
  assert.ok(/\.remind-time\[hidden\]\s*\{[^}]*display:\s*none/.test(cssSource), 'hidden overlay is not rendered');
  /* 數字框移除上下箭頭並限制整數輸入 */
  assert.ok(editorSource.includes("relNum.inputMode = 'numeric'"), 'numeric input mode');
  assert.ok(/\.remind-count\s*\{[^}]*appearance:\s*textfield/.test(cssSource), 'no spin buttons');
  assert.ok(/\.remind-count::-webkit-inner-spin-button\s*\{[^}]*appearance:\s*none/.test(cssSource), 'webkit spin button removed');
});

test('J11 Alert 標題列右上角 + 與向上堆疊結構存在', () => {
  assert.ok(editorSource.includes('remind-head-add'), 'header add button');
  assert.ok(editorSource.includes('remind-fixed-chk'), 'fixed side checkbox');
  assert.ok(editorSource.includes('state.reminders.splice(idx, 0, defaultAlert())'), 'insert above current row');
  assert.ok(/\.field-remind\s*>\s*\.remind-head\s*\{[^}]*flex-wrap:\s*nowrap/.test(cssSource), 'header row must not wrap');
  assert.ok(/\.remind-head-add\.is-ready\s*\{[^}]*var\(--ok/.test(cssSource), 'header add turns green when ready');
});

test('K1 單一時間 18:30 解析出結束時間 19:30', () => {
  const r = P.parse('日期:12/28 18:30');
  assert.equal(r.startTime, '18:30');
  assert.equal(r.endTime, '19:30');
  /* endTimeMatched 仍代表「原文是否明確給出結束時間」 */
  assert.equal(r.endTimeMatched, false);
});

test('K2 明確區間 18:30-20:00 不被推算覆蓋', () => {
  const r = P.parse('日期:12/28 18:30-20:00');
  assert.equal(r.startTime, '18:30');
  assert.equal(r.endTime, '20:00');
  assert.equal(r.endTimeMatched, true);
});

test('K3 23:xx 邊界：同日夾到 23:59，23:59 起算推到次日 00:30', () => {
  const late = P.parse('日期:12/28 23:30');
  assert.equal(late.endTime, '23:59');
  const edge = endTimeModule.importEndTime('23:59', '', true);
  assert.deepEqual(edge, { time: '00:30', rollDay: true });
  const same = endTimeModule.importEndTime('23:59', '23:59', true);
  assert.deepEqual(same, { time: '00:30', rollDay: true });
});

test('K4 匯入填值：缺結束時間補 +60 分鐘，跨日與合理值不動', () => {
  const missing = endTimeModule.importEndTime('18:30', '', true);
  assert.deepEqual(missing, { time: '19:30', rollDay: false });
  const earlier = endTimeModule.importEndTime('18:30', '10:00', true);
  assert.deepEqual(earlier, { time: '19:30', rollDay: false });
  const keep = endTimeModule.importEndTime('18:30', '20:00', true);
  assert.deepEqual(keep, { time: '20:00', rollDay: false });
  /* 跨日（結束日期大於開始日期）時，較小的結束時間是合法的，不可改寫 */
  const crossDay = endTimeModule.importEndTime('23:00', '01:00', false);
  assert.deepEqual(crossDay, { time: '01:00', rollDay: false });
  const invalidStart = endTimeModule.importEndTime('', '', true);
  assert.deepEqual(invalidStart, { time: '', rollDay: false });
});

test('L1 新增事件的標題 placeholder 對齊 target 文案', () => {
  assert.ok(editorSource.includes("i.e. Airi's Birthday"), 'placeholder 應為 i.e. Airi\'s Birthday');
  assert.ok(!editorSource.includes('"Airi\'s birthday"'), '舊 placeholder 不應保留');
});

test('L2 左欄標籤共用同一寬度基準，星期 chips 保留佔位', () => {
  assert.ok(/\.ed-left \{ --ed-label-w: 76px; \}/.test(cssSource), '應定義 --ed-label-w 變數');
  const labelRule = /\.ed-left > \.field-inline > label,[\s\S]{0,120}\.rep-lbl \{[\s\S]{0,200}flex: 0 0 var\(--ed-label-w\)/;
  assert.ok(labelRule.test(cssSource), 'field-inline label 與 rep-lbl 應共用 var(--ed-label-w)');
  const chipsRule = /\.rep-line-days > \.rep-lbl \{[\s\S]{0,160}display: block/;
  assert.ok(chipsRule.test(cssSource), '星期 chips 列的 label 應保留佔位而非 display:none');
});

test('L3 全天 / No repeat / perpetual / 提醒列勾選框使用同一自繪樣式', () => {
  assert.ok(/\.field-allday > \.allday-row > label\.check-line input\[type="checkbox"\] \{[\s\S]{0,260}appearance: none/.test(cssSource), '全天勾選框應自繪');
  assert.ok(/\.remind-fixed-chk,[\s\S]{0,90}\.remind-relative \{[\s\S]{0,260}appearance: none/.test(cssSource), '提醒列勾選框應自繪');
  assert.ok(/\.remind-fixed-chk::after,[\s\S]{0,90}\.remind-relative::after \{/.test(cssSource), '提醒列勾選框應有自繪勾');
  assert.ok(!/\.ed-color-btn[^{]*checkbox/.test(cssSource), '色票不得與勾選框共用選擇器');
});

test('L4 事件顏色只隨事件寫入，不污染行事曆預設色', () => {
  assert.ok(editorSource.includes('color: ev && ev.color ? String(ev.color)'), '編輯器應帶入事件層級顏色');
  assert.ok(editorSource.includes('if (v.color) body.color = String(v.color).toUpperCase();'), 'toBody 應輸出 color');
  assert.ok(!editorSource.includes('customCalendarColor'), '編輯器不得回寫行事曆母體預設色');
  assert.ok(mainSource.includes('function googleColorId'), 'Google 後端應有色碼對應');
  assert.ok(mainSource.includes('body: JSON.stringify(googleEventBody(event))'), 'create 應清洗 color 欄位');
  assert.ok(mainSource.includes('body: JSON.stringify(googleEventBody(patch))'), 'update 應清洗 color 欄位');
  assert.ok(mainSource.includes('color: body.color === undefined'), '本地 ICS 應保留事件顏色');
});

test('L5 Custom 自訂時間覆蓋層使用 timeField 且可隱藏', () => {
  assert.ok(editorSource.includes('PK.timeField(snap.fixedAllDay.time'), 'Custom 應改用 PK.timeField');
  assert.ok(editorSource.includes('fixedTime.el.hidden = !st.fixedTimeEnabled'), '切回預設或相對側時應隱藏覆蓋層');
  assert.ok(editorSource.includes('relGroup.hidden = st.fixedTimeEnabled'), '自訂時間顯示時相對偏移應退出排版流');
  assert.ok(/\.time-field\.remind-time \{[\s\S]{0,220}grid-column: 3/.test(cssSource), '自訂時間與相對偏移應共用同一格軌道');
  assert.ok(!/\.time-field\.remind-time \{[\s\S]{0,220}position: absolute/.test(cssSource), '自訂時間不得絕對定位壓住相對偏移');
  assert.ok(/\.remind-row \[hidden\] \{ display: none !important; \}/.test(cssSource), '隱藏側必須真正退出排版流');
});

test('M1 色票與 All day 勾選框 DOM／樣式分離', () => {
  assert.ok(editorSource.includes("h('label', { class: 'ed-allday-label' })"), '全天列標籤改為佔位，讓色票落在同一左緣');
  assert.ok(editorSource.includes('colorBtn,'), '全天列需插入色票按鈕');
  assert.ok(/\.ed-color-btn \{[\s\S]{0,260}background: var\(--swatch/.test(cssSource), '色票以整塊填色呈現');
  assert.ok(!/\.ed-color-btn::before/.test(cssSource), '色票不得再用小方塊，避免被誤讀成第二個勾選框');
});

test('M2 提醒列改為 grid 軌道，互斥兩側各佔一格', () => {
  assert.ok(/grid-template-columns: auto minmax\(96px, 1fr\) minmax\(0, 1\.25fr\) auto/.test(cssSource), '提醒列需有明確欄位軌道');
  assert.ok(/\.remind-row \.remind-fixed \{ grid-column: 2/.test(cssSource), '固定時刻下拉佔第 2 欄');
  assert.ok(/\.remind-row \.remind-rel-group \{/.test(cssSource), '相對偏移整組佔一格');
  assert.ok(/\.remind-icon,[\s\S]{0,120}grid-column: 4/.test(cssSource), '列尾按鈕固定在第 4 欄');
});

test('M3 hasChanges 覆蓋 color / calendarId / repeat', () => {
  assert.ok(editorSource.includes("color: String(state.color || '').toUpperCase()"), '顏色需納入比對');
  assert.ok(editorSource.includes('calendarId: state.calendarId'), '行事曆需納入比對');
  assert.ok(editorSource.includes('repeat: repeatSnapshot()'), '重複規則需納入比對');
  assert.ok(editorSource.includes('removed: Boolean(state.repeatRemoved)'), '移除重複需納入比對');
});

test('M4 全天／定時切換維持同一絕對提醒時刻', () => {
  const shift = new Function(
    'alertSnapshot', 'alertPresetDays', 'ALERT_FIXED_PRESETS', 'alertTimeText',
    `return (${extractFunction(editorSource, 'shiftFixedAlert')});`
  )(
    (a) => ({
      activeMode: a.activeMode,
      fixedAllDay: { preset: a.fixedAllDay.preset, days: a.fixedAllDay.days, time: a.fixedAllDay.time },
      relative: a.relative,
      draft: Boolean(a.draft)
    }),
    (p) => ({ same: 0, prev1: 1, prev2: 2, prev7: 7, custom: null }[p] ?? null),
    [{ id: 'same', days: 0 }, { id: 'prev1', days: 1 }, { id: 'prev2', days: 2 }, { id: 'prev7', days: 7 }, { id: 'custom', days: null }],
    (m) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`
  );
  const timedToAllDay = shift(
    { activeMode: 'fixed', fixedAllDay: { preset: 'prev1', days: 1, time: '09:00' }, relative: { count: 1, unit: 'week' }, draft: false },
    false,
    '14:00'
  );
  assert.equal(timedToAllDay.fixedAllDay.preset, 'custom');
  assert.equal(timedToAllDay.fixedAllDay.days, 0);
  assert.equal(timedToAllDay.fixedAllDay.time, '19:00');
  const allDayToTimed = shift(
    { activeMode: 'fixed', fixedAllDay: { preset: 'custom', days: 0, time: '19:00' }, relative: { count: 1, unit: 'week' }, draft: false },
    true,
    '14:00'
  );
  assert.equal(allDayToTimed.fixedAllDay.preset, 'prev1');
  assert.equal(allDayToTimed.fixedAllDay.days, 1);
  assert.equal(allDayToTimed.fixedAllDay.time, '09:00');
  const relativeKept = shift(
    { activeMode: 'relative', fixedAllDay: { preset: 'same', days: 0, time: '09:00' }, relative: { count: 2, unit: 'day' }, draft: false },
    false,
    '14:00'
  );
  assert.equal(relativeKept.fixedAllDay.time, '09:00');
  assert.equal(relativeKept.activeMode, 'relative');
});
