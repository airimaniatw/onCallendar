'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const CSS = fs.readFileSync(path.join(__dirname, '..', 'src', 'styles.css'), 'utf8');
const APP = fs.readFileSync(path.join(__dirname, '..', 'src', 'renderer', 'app.js'), 'utf8');

test('回到今天按鈕平常反灰、離開當月或當週才點亮', () => {
  assert.ok(/function updateTodayBtnState\(\)/.test(APP), '缺少按鈕狀態更新函式');
  assert.ok(/els\.btnToday\.disabled = onToday;/.test(APP), '未設定禁用狀態');
  assert.ok(/function isViewingToday\(\)/.test(APP), '缺少是否顯示今天的判斷');
  assert.ok(/DU\.weekDays\(state\.cursor/.test(APP), '週檢視未按週判斷');
  assert.ok(/updateTodayBtnState\(\);\s*\n\s*if \(els\.btnWeektop\)/.test(APP), '渲染時未更新按鈕狀態');
  assert.ok(/if \(els\.btnToday\.disabled\) return;/.test(APP), '點擊未做禁用防護');
});

test('禁用態的圖示按鈕有反灰樣式', () => {
  assert.ok(/\.icon-btn:disabled/.test(CSS), '缺少禁用樣式');
  assert.ok(/\.icon-btn:disabled:hover/.test(CSS), '禁用態 hover 未還原');
});
