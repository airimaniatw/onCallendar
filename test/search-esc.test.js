const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const APP = fs.readFileSync(path.join(__dirname, '..', 'src', 'renderer', 'app.js'), 'utf8');
const PRELOAD = fs.readFileSync(path.join(__dirname, '..', 'preload.js'), 'utf8');
const MAIN = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8');

function escBranch() {
  const start = APP.indexOf("if (e.key === 'Escape' || e.key === 'Esc')");
  assert.ok(start > 0, '未找到 Esc 分支');
  const stop = APP.indexOf('/* 次級視窗', start);
  assert.ok(stop > start, '未找到 Esc 分支结束位置');
  return APP.slice(start, stop);
}

const BLK = escBranch();

test('Esc 分支先判断弹窗，再处理搜索列', () => {
  const modalIdx = BLK.indexOf(".modal, .popover, .confirm-mask");
  const searchIdx = BLK.indexOf('searchActive');
  assert.ok(modalIdx > 0, '缺少弹窗判断');
  assert.ok(searchIdx > modalIdx, '弹窗判断应在搜索列之前');
});

test('搜索列判定覆盖焦点、有字与面板展开三种情形', () => {
  assert.ok(/document\.activeElement === els\.search/.test(BLK), '缺少焦点判定');
  assert.ok(/els\.search\.value\.trim\(\) !== ''/.test(BLK), '缺少有字判定');
  assert.ok(/els\.searchPanel && !els\.searchPanel\.hidden/.test(BLK), '缺少面板展开判定');
});

test('搜索清理分支执行清空、收合、交还焦点后返回', () => {
  const clearIdx = BLK.indexOf('if (searchActive) {');
  assert.ok(clearIdx > 0, '缺少搜索清理分支');
  const seg = BLK.slice(clearIdx, BLK.indexOf('return;', clearIdx) + 7);
  assert.ok(seg.includes("els.search.value = ''"), '未清空搜索字串');
  assert.ok(seg.includes('state.searchKw = '), '未重设关键字');
  assert.ok(seg.includes('els.searchClear.hidden = true'), '未隐藏清除钮');
  assert.ok(seg.includes('els.searchPanel.hidden = true'), '未收合面板');
  assert.ok(seg.includes("els.searchResults.innerHTML = ''"), '未清空结果');
  assert.ok(seg.includes('els.search.blur()'), '未交还焦点');
  assert.ok(!seg.includes('escUnpin'), '清理分支不得触发下沉');
  assert.ok(!seg.includes('alwaysOnTop'), '清理分支不得改动置顶');
});

test('无字且面板收合时走单一 win:esc-unpin 链路', () => {
  assert.ok(BLK.includes('window.api.win.escUnpin()'), '未调用两段式入口');
  assert.ok(!/win\.alwaysOnTop\(false\)/.test(APP), '仍存在冗余 alwaysOnTop(false) 调用');
  assert.ok(/escUnpin:\s*\(\)\s*=>\s*ipcRenderer\.invoke\('win:esc-unpin'\)/.test(PRELOAD), 'preload 未暴露 escUnpin');
  assert.ok(/ipcMain\.handle\('win:esc-unpin'/.test(MAIN), '主进程缺少 win:esc-unpin');
});

test('主进程下沉分支清空 hover 与边缘抑制旗标', () => {
  const start = MAIN.indexOf('function handleEscUnpin(');
  const end = MAIN.indexOf("ipcMain.handle('win:esc-unpin'", start);
  const fn = MAIN.slice(start, end);
  for (const flag of ['hoverReveal = false', 'pointerInside = false', 'pointerInEdge = false', 'edgeActive = false', 'edgeTriggered = false', 'tempRaised = false', 'setEdgeCue(false)']) {
    assert.ok(fn.includes(flag), `下沉分支缺少 ${flag}`);
  }
  assert.ok(!/app\.quit|mainWindow\.close|mainWindow\.hide/.test(fn), 'Esc 处理不得退出或隐藏窗口');
});

test('掉钉分支先于下沉分支且写同一冷却变量', () => {
  const start = MAIN.indexOf('function handleEscUnpin(');
  const end = MAIN.indexOf("ipcMain.handle('win:esc-unpin'", start);
  const fn = MAIN.slice(start, end);
  assert.ok(fn.indexOf("stage: 'unpinned'") < fn.indexOf('lowerMainWindow()'), '掉钉分支应在前');
  assert.ok(fn.includes('escSinkCooldownUntil = escUnpinnedUntil'), '两段未共用冷却变量');
});