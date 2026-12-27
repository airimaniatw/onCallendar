const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const SRC = fs.readFileSync(path.join(__dirname, '..', 'src', 'renderer', 'views.js'), 'utf8');

function extractFn(name) {
  const start = SRC.indexOf(`function ${name}(`);
  assert.ok(start > 0, `views.js 缺少 ${name}`);
  const brace = SRC.indexOf('{', start);
  let depth = 0;
  for (let i = brace; i < SRC.length; i++) {
    if (SRC[i] === '{') depth++;
    else if (SRC[i] === '}') {
      depth--;
      if (depth === 0) return SRC.slice(start, i + 1);
    }
  }
  throw new Error(`${name} 函数体未闭合`);
}

const COLOR_SRC = extractFn('colorOfEvent');
const ctx = vm.createContext({});
vm.runInContext(`${COLOR_SRC}\nthis.colorOfEvent = colorOfEvent;`, ctx);

test('事件自身颜色优先', () => {
  assert.strictEqual(ctx.colorOfEvent({ color: '#ff0000', calendarColor: '#00ff00' }), '#ff0000');
});

test('事件无颜色时回退到行事历母体色', () => {
  assert.strictEqual(ctx.colorOfEvent({ calendarColor: '#123456' }), '#123456');
});

test('两者都缺失时回退到默认蓝', () => {
  assert.strictEqual(ctx.colorOfEvent({}), '#6ea8f0');
  assert.strictEqual(ctx.colorOfEvent({ color: '', calendarColor: '' }), '#6ea8f0');
});

test('dragstart 载荷包含八个必需字段', () => {
  const idx = SRC.indexOf("setData('text/plain'");
  assert.ok(idx > 0, '缺少 dragstart setData');
  const seg = SRC.slice(idx, idx + 900);
  const required = ['id', 'key', 'color', 'calendarId', 'accountId', 'sourceType', 'start', 'end'];
  for (const f of required) {
    assert.ok(new RegExp(`\\b${f}:`).test(seg), `dragstart 载荷缺少 ${f}`);
  }
});

test('事件条不再创建独立 bar 节点', () => {
  assert.ok(!/createElement\('span'\)[\s\S]{0,60}className = 'bar'/.test(SRC), '仍存在 bar 节点创建');
});

test('排序规则仅存在于 buildEvents 单一入口', () => {
  const sortCalls = SRC.match(/\.sort\(/g) || [];
  assert.strictEqual(sortCalls.length, 1, '排序点应唯一');
  const callSites = SRC.match(/buildEvents\(/g) || [];
  assert.strictEqual(callSites.length, 3, '应为一处定义加两处调用');
});

test('月视图与周视图共用 buildEvents 绘制', () => {
  const renderIdx = SRC.indexOf('function render(opts)');
  const renderSeg = SRC.slice(renderIdx);
  const calls = renderSeg.match(/buildEvents\(/g) || [];
  assert.ok(calls.length >= 2, 'render 内应同时覆盖分段与普通两条绘制路径');
  assert.ok(/week-mode/.test(SRC), '周视图以 week-mode 类区分');
});
const DRAG_START = SRC.indexOf('function bindEventDrag(');
assert.ok(DRAG_START > 0, 'views.js 缺少 bindEventDrag');
let dragBrace = SRC.indexOf('{', DRAG_START);
let dragDepth = 0;
let DRAG_END = -1;
for (let i = dragBrace; i < SRC.length; i++) {
  if (SRC[i] === '{') dragDepth++;
  else if (SRC[i] === '}') {
    dragDepth--;
    if (dragDepth === 0) { DRAG_END = i + 1; break; }
  }
}
assert.ok(DRAG_END > 0, 'bindEventDrag 未闭合');
const DRAG_SRC = SRC.slice(DRAG_START, DRAG_END);

function setupDrag(ev) {
  const handlers = {};
  const added = [];
  const el = {
    draggable: false,
    dataset: {},
    classList: { add: (...c) => added.push(...c), remove: () => {} },
    addEventListener: (t, fn) => { handlers[t] = fn; },
  };
  const sandbox = {
    window: { api: { win: { setDragging: () => {}, setModifiers: () => {} } } },
    dragCopySourceEl: null,
    dragCopyTargetEl: null,
    dragCopyX: 0,
    dragCopyY: 0,
    dragCancelled: false,
    dragTargetKey: '',
    dragTooltipEl: null,
    hideTip: () => {},
    updateDragCopyState: () => {},
    cleanupDragVisuals: () => {},
    closeMorePopover: () => {},
    setDragCopyHint: () => {},
    colorOfEvent: ctx.colorOfEvent,
  };
  vm.createContext(sandbox);
  vm.runInContext(`${DRAG_SRC}\nthis.bindEventDrag = bindEventDrag;`, sandbox);
  sandbox.bindEventDrag(el, ev);
  return { el, handlers, added, sandbox };
}

const BASE_EV = {
  id: 'ev-1',
  key: 'k-1',
  color: '#abc123',
  calendarId: 'cal-1',
  accountId: 'acc-1',
  sourceType: 'local',
  recurringEventId: null,
  allDay: false,
  start: '2026-12-26T10:00:00',
  end: '2026-12-26T11:00:00',
};

function fireDragStart(ev) {
  const { handlers } = setupDrag(ev);
  let raw = '';
  handlers.dragstart({
    dataTransfer: { effectAllowed: '', setData: (_k, v) => { raw = v; } },
    clientX: 12,
    clientY: 34,
    ctrlKey: false,
  });
  return JSON.parse(raw);
}

test('dragstart 实际产出的 JSON 含八个必需字段且值正确', () => {
  const payload = fireDragStart(BASE_EV);
  assert.strictEqual(payload.id, 'ev-1');
  assert.strictEqual(payload.key, 'k-1');
  assert.strictEqual(payload.color, '#abc123');
  assert.strictEqual(payload.calendarId, 'cal-1');
  assert.strictEqual(payload.accountId, 'acc-1');
  assert.strictEqual(payload.sourceType, 'local');
  assert.strictEqual(payload.start, '2026-12-26T10:00:00');
  assert.strictEqual(payload.end, '2026-12-26T11:00:00');
});

test('dragstart 的 color 走事件色回退链', () => {
  const fallback = fireDragStart(Object.assign({}, BASE_EV, { color: '', calendarColor: '#0f0f0f' }));
  assert.strictEqual(fallback.color, '#0f0f0f');
  const none = fireDragStart(Object.assign({}, BASE_EV, { color: '', calendarColor: '' }));
  assert.strictEqual(none.color, '#6ea8f0');
});

test('ICS 来源不参与拖曳，不注册 dragstart', () => {
  const { el, handlers } = setupDrag(Object.assign({}, BASE_EV, { sourceType: 'ics' }));
  assert.strictEqual(el.draggable, false);
  assert.strictEqual(handlers.dragstart, undefined);
});
