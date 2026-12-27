'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const CSS = fs.readFileSync(path.join(__dirname, '..', 'src', 'styles.css'), 'utf8');
const APP = fs.readFileSync(path.join(__dirname, '..', 'src', 'renderer', 'app.js'), 'utf8');
const SETTINGS = fs.readFileSync(path.join(__dirname, '..', 'src', 'renderer', 'settings.js'), 'utf8');

function todayBlock() {
  const start = CSS.indexOf('.cell.today .daynum {');
  assert.ok(start >= 0, '缺少今日日期框样式');
  return CSS.slice(start, CSS.indexOf('}', start) + 1);
}

test('今日背景色接到日期外框填充', () => {
  const block = todayBlock();
  assert.ok(/background:\s*var\(--today-bg,\s*var\(--today-bg-default\)\)/.test(block), '今日背景色未接到日期外框');
  assert.ok(/border:\s*1px solid var\(--today-color,\s*var\(--today-color-default\)\)/.test(block), '今日外框未使用 1px 描边');
  assert.ok(/border-radius:\s*4px/.test(block), '今日外框圆角缺失');
});

test('今日整格背景保持透明，关闭今日标记时外框一并隐藏', () => {
  assert.ok(/\.cell\.today \{ background-color: transparent; \}/.test(CSS), '今日整格背景仍会上色');
  const off = CSS.slice(CSS.indexOf('#app.today-off .cell.today .daynum'), CSS.indexOf('\n', CSS.indexOf('#app.today-off .cell.today .daynum')));
  assert.ok(/background: transparent/.test(off), '关闭今日标记后外框填充未清除');
  assert.ok(/border-color: transparent/.test(off), '关闭今日标记后外框描边未清除');
});

test('设置页写入的今日颜色变量可被样式消费', () => {
  assert.ok(/setProperty\('--today-bg'/.test(APP), '未注入 --today-bg 变量');
  assert.ok(/setProperty\('--today-color'/.test(APP), '未注入 --today-color 变量');
  assert.ok(/view: \{ todayBg: v \}/.test(SETTINGS), '设置页未保存今日背景色');
});