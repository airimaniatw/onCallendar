'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const SETTINGS = fs.readFileSync(path.join(__dirname, '..', 'src', 'renderer', 'settings.js'), 'utf8');
const MAIN = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8');

function extractFn(name, source = SETTINGS) {
  const start = source.indexOf(`function ${name}(`);
  assert.ok(start > 0, `找不到 ${name}`);
  const brace = source.indexOf('{', start);
  let depth = 0;
  for (let i = brace; i < source.length; i++) {
    if (source[i] === '{') depth++;
    else if (source[i] === '}') {
      depth--;
      if (depth === 0) return source.slice(start, i + 1);
    }
  }
  throw new Error(`${name} 区塊未閉合`);
}

test('事件到 accelerator 的歸一結果與策略模組一致', () => {
  const ctx = vm.createContext({});
  vm.runInContext([extractFn('accelFromEvent'), 'this.accelFromEvent = accelFromEvent;'].join('\n'), ctx);
  const accel = ctx.accelFromEvent({ key: 'c', ctrlKey: true, altKey: true, shiftKey: false, metaKey: false });
  assert.strictEqual(accel, 'Ctrl+Alt+C');
  const POLICY = require('../src/shared/hotkey-policy');
  assert.strictEqual(POLICY.normalizeAccel(accel).accel, accel);
  assert.strictEqual(POLICY.signatureOf(accel), 'ctrl+alt+c');
});

test('逐列 DOM 以 data-action 與 data-scope 標識，欄位齊全', () => {
  const pane = SETTINGS.slice(SETTINGS.indexOf('const hkStore'), SETTINGS.indexOf('panes.hotkey.append'));
  assert.ok(/dataset\.action = row\.actionKey/.test(pane), '缺少 data-action');
  assert.ok(/dataset\.scope = row\.scope/.test(pane), '缺少 data-scope');
  assert.ok(/dataset\.status = row\.status/.test(pane), '缺少 data-status');
  assert.ok(/dataset\.error = row\.errorCode/.test(pane), '缺少 data-error');
  for (const field of ['actionKey', 'scope', 'label', 'draftAccel', 'confirmedAccel', 'status', 'errorCode', 'dirty', 'lastUpdatedAt']) {
    assert.ok(new RegExp(`\\b${field}[,:]`).test(pane), `欄位缺少 ${field}`);
  }
  assert.ok(/HOTKEY_ITEMS\.forEach/.test(pane), '全域熱鍵列未渲染');
  assert.ok(/LOCAL_HOTKEY_ITEMS\.forEach/.test(pane), '一般熱鍵列未渲染');
  assert.ok(/class: 'hotkey-row'/.test(pane), '缺少逐列容器');
});

test('設定頁不再自行維護名單字串表，統一呼叫策略模組', () => {
  assert.ok(!/HK_RESERVED/.test(SETTINGS), '設定頁仍殘留名單字串表');
  assert.ok(/POLICY\.normalizeAccel\(/.test(SETTINGS), '未使用策略模組正規化');
  assert.ok(/POLICY\.signatureOf\(/.test(SETTINGS), '未使用策略模組簽章');
  assert.ok(/POLICY\.decide\(/.test(SETTINGS), '未使用策略模組判定');
  assert.ok(/showFeedback\('not_combo'\)/.test(SETTINGS), '缺少非組合鍵回饋');
  assert.ok(/showFeedback\('reserved'\)/.test(SETTINGS), '缺少黑名單回饋');
  assert.ok(/hkSetStatusHint/.test(SETTINGS), '缺少灰名單狀態列');
  assert.ok(!/refs\.err/.test(SETTINGS), '仍存在列內提示節點');
});

test('送出流程：黑名單不落盤，灰名單與衝突依 policy 判定', () => {
  const commit = SETTINGS.slice(SETTINGS.indexOf('const hkCommit = async'), SETTINGS.indexOf('const hkClear = async'));
  const blockIndex = commit.indexOf('POLICY.isBlacklisted');
  const warnIndex = commit.indexOf('POLICY.decide(accel');
  const saveIndex = commit.indexOf('window.api.hotkey.setOne');
  assert.ok(blockIndex > 0 && warnIndex > blockIndex && saveIndex > warnIndex, '判定順序應為黑名單 → policy → 送出');
  assert.ok(!/setOne/.test(commit.slice(blockIndex, warnIndex)), '黑名單分支不得送出 IPC');
  assert.ok(!/setAll/.test(commit), '送出僅作用單列');
  assert.ok(/hkStore\[row\.scope\]\[row\.actionKey\] = accel/.test(commit), '送出成功後才更新本地與落盤');
});

test('主進程 IPC 僅作用單列並回報 ipc_fail', () => {
  const handler = MAIN.slice(MAIN.indexOf("ipcMain.handle('hotkey:setOne'"), MAIN.indexOf("ipcMain.handle('hotkey:setAll'"));
  assert.ok(/hotkeyPolicy\.decide\(rawAccel/.test(handler), '主進程未走策略模組判定');
  assert.ok(/hotkeyTakenSignatures\(key\)/.test(handler), '主進程未做跨列衝突比對');
  assert.ok(/overrideWarning: payload && payload\.overrideWarning === true/.test(handler), '未接收 overrideWarning');
  assert.ok(/reason: 'graylisted'/.test(handler), '未回報 graylisted');
  assert.ok(!/setAll/.test(handler), '單列 IPC 不得改動全域表');
  const register = MAIN.slice(MAIN.indexOf('function registerActionHotkey'), MAIN.indexOf('function registerHotkey'));
  assert.ok(/reason: 'ipc_fail'/.test(register), '註冊失敗未回報 ipc_fail');
  assert.ok(/const previous = activeActionAccels\.get\(actionKey\) \|\| ''/.test(register), '缺少單列回滾基準');
});