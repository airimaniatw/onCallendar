'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.join(__dirname, '..');
const API_SRC = fs.readFileSync(path.join(ROOT, 'src', 'renderer', 'api.js'), 'utf8');
const VIEWS_SRC = fs.readFileSync(path.join(ROOT, 'src', 'renderer', 'views.js'), 'utf8');

function extractFunction(name, source) {
  const start = source.indexOf(`function ${name}(`);
  assert.ok(start >= 0, `缺少函数 ${name}`);
  const close = source.indexOf(')', start);
  const brace = source.indexOf('{', close);
  let depth = 0;
  for (let i = brace; i < source.length; i += 1) {
    if (source[i] === '{') depth += 1;
    else if (source[i] === '}') {
      depth -= 1;
      if (depth === 0) return source.slice(start, i + 1);
    }
  }
  throw new Error(`${name} 未闭合`);
}

const DU = {
  toDate(value) {
    if (!value) return null;
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? null : date;
  },
  startOfDay(date) {
    return new Date(date.getFullYear(), date.getMonth(), date.getDate());
  },
  addDays(date, days) {
    const next = new Date(date);
    next.setDate(next.getDate() + days);
    return next;
  },
  daysBetween(a, b) {
    return Math.round((this.startOfDay(b).getTime() - this.startOfDay(a).getTime()) / 86400000);
  },
  ymd(date) {
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
  }
};

function loadBuildIndex() {
  const ctx = { DU };
  vm.runInNewContext(`${extractFunction('buildIndex', API_SRC)}\nthis.buildIndex = buildIndex;`, ctx);
  return ctx.buildIndex;
}

function loadBuildEvents() {
  const ctx = {
    DU,
    document: {
      createElement() {
        return {
          className: '',
          children: [],
          dataset: {},
          style: { setProperty() {} },
          appendChild(el) { this.children.push(el); },
          addEventListener() {}
        };
      }
    },
    eventSpan(ev) {
      return {
        start: new Date(ev.start),
        end: new Date(ev.end),
        span: DU.daysBetween(new Date(ev.start), new Date(ev.end)) + (ev.allDay ? 0 : 1),
        multi: true
      };
    },
    eventEl(ev) {
      return { ev, dataset: {}, style: { setProperty() {} } };
    },
    showMorePopover() {},
    cancelMoreClose() {}
  };
  vm.runInNewContext(`${extractFunction('buildEvents', VIEWS_SRC)}\nthis.buildEvents = buildEvents;`, ctx);
  return ctx.buildEvents;
}

function loadBuildEventsWithSpy() {
  const calls = [];
  const ctx = {
    DU,
    document: {
      createElement() {
        return {
          className: '',
          children: [],
          dataset: {},
          listeners: {},
          style: { setProperty() {} },
          appendChild(el) { this.children.push(el); },
          addEventListener(type, fn) { this.listeners[type] = fn; }
        };
      }
    },
    eventSpan(ev) {
      return {
        start: new Date(ev.start),
        end: new Date(ev.end),
        span: DU.daysBetween(new Date(ev.start), new Date(ev.end)) + (ev.allDay ? 0 : 1),
        multi: true
      };
    },
    eventEl(ev) {
      return { ev, dataset: {}, style: { setProperty() {} } };
    },
    showMorePopover(anchor, list) { calls.push(list); },
    cancelMoreClose() {}
  };
  vm.runInNewContext(`${extractFunction('buildEvents', VIEWS_SRC)}\nthis.buildEvents = buildEvents;`, ctx);
  return { buildEvents: ctx.buildEvents, calls };
}

function loadEventEl() {
  const ctx = {
    DU,
    T: { sectionAllday: '全天' },
    colorOfEvent: () => '#5B9DD9',
    bindEventDrag() {},
    showTip() {},
    hideTip() {},
    setTimeout: () => 0,
    clearTimeout() {},
    document: {
      createElement() {
        return {
          className: '',
          dataset: {},
          style: { setProperty() {} },
          appendChild() {},
          addEventListener() {}
        };
      }
    }
  };
  vm.runInNewContext(`${extractFunction('eventEl', VIEWS_SRC)}\nthis.eventEl = eventEl;`, ctx);
  return ctx.eventEl;
}

function loadEventLineEl() {
  const ctx = {
    DU,
    T: { sectionAllday: '全天' },
    colorOfEvent: (ev) => ev.color || '#6ea8f0',
    document: {
      createElement() {
        return {
          className: '',
          children: [],
          style: {
            props: {},
            setProperty(name, value) { this.props[name] = value; },
            getPropertyValue(name) { return this.props[name] || ''; }
          },
          appendChild(el) { this.children.push(el); },
          addEventListener() {}
        };
      }
    }
  };
  vm.runInNewContext(`${extractFunction('eventLineEl', VIEWS_SRC)}\nthis.eventLineEl = eventLineEl;`, ctx);
  return ctx.eventLineEl;
}

test('+N 入口仍可打开剩余行程气泡', () => {
  const { buildEvents, calls } = loadBuildEventsWithSpy();
  const events = [1, 2, 3].map((n) => ({
    title: `事件${n}`,
    start: `2026-12-01T0${n}:00:00`,
    end: `2026-12-01T0${n}:30:00`,
    allDay: false
  }));
  const box = buildEvents(events, {}, {}, 2, false, '2026-12-01', [new Date(2026, 11, 1)]);
  const more = box.children[2];
  assert.equal(more.className, 'more');
  assert.equal(more.textContent, '+1');
  assert.equal(typeof more.listeners.mouseenter, 'function');
  more.listeners.mouseenter();
  assert.equal(calls.length, 1);
  assert.equal(calls[0].length, 1);
});

test('气泡内行程行带入事件颜色，便于区分日历', () => {
  const eventLineEl = loadEventLineEl();
  const line = eventLineEl({ title: '客户会议', allDay: true, color: '#ff8800' });
  assert.equal(line.style.getPropertyValue('--c'), '#ff8800');
});

test('气泡地点文字单独包裹，便于按约15个中文字截断', () => {
  const eventLineEl = loadEventLineEl();
  const line = eventLineEl({ title: '客户会议', location: '南港展覽館1館', allDay: true });
  const body = line.children[1];
  const loc = body.children[1];
  const locText = loc.children[1];
  assert.equal(locText.className, 'ev-line-loc-text');
  assert.equal(locText.textContent, '南港展覽館1館');
});

test('跨日事件按普通事件条显示，不再加边缘光棒类', () => {
  const eventEl = loadEventEl();
  const el = eventEl(
    { title: '跨日', allDay: true, sourceType: 'local', calendarId: 'local' },
    { view: { showTime: true } },
    {},
    false,
    { multi: true }
  );
  assert.equal(el.className, 'ev allDay');
});

test('跨日定时事件在活动期间每个日期都进入索引', () => {
  const buildIndex = loadBuildIndex();
  const event = { start: '2026-12-16T09:00:00', end: '2026-12-22T09:00:00', allDay: false };
  const index = buildIndex([event]);
  for (let day = 16; day <= 22; day += 1) {
    const key = `2026-12-${String(day).padStart(2, '0')}`;
    assert.equal(index.get(key) && index.get(key).length, 1, key);
  }
});

test('12/1 到 12/2 的活动在 12/1 与 12/2 都进入索引', () => {
  const buildIndex = loadBuildIndex();
  const event = { start: '2026-12-01T09:00:00', end: '2026-12-02T09:00:00', allDay: false };
  const index = buildIndex([event]);
  assert.equal(index.get('2026-12-01') && index.get('2026-12-01').length, 1);
  assert.equal(index.get('2026-12-02') && index.get('2026-12-02').length, 1);
});

test('跨日事件在每个日期格子都绘制，而不是只在起始日绘制', () => {
  const buildEvents = loadBuildEvents();
  const event = { start: '2026-12-16T09:00:00', end: '2026-12-22T09:00:00', allDay: false };
  const days = [];
  for (let day = 16; day <= 22; day += 1) days.push(new Date(2026, 11, day));
  for (const day of days) {
    const box = buildEvents([event], {}, {}, 10, false, DU.ymd(day), days);
    assert.equal(box.children.length, 1, DU.ymd(day));
  }
});