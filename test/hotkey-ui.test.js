'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const SETTINGS = fs.readFileSync(path.join(__dirname, '..', 'src', 'renderer', 'settings.js'), 'utf8');
const MAIN = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8');
const CSS = fs.readFileSync(path.join(__dirname, '..', 'src', 'styles.css'), 'utf8');
const EN = fs.readFileSync(path.join(__dirname, '..', 'src', 'renderer', 'locales', 'en.js'), 'utf8');
const ZHTW = fs.readFileSync(path.join(__dirname, '..', 'src', 'renderer', 'locales', 'zh-TW.js'), 'utf8');
const APP = fs.readFileSync(path.join(__dirname, '..', 'src', 'renderer', 'app.js'), 'utf8');
const PRELOAD = fs.readFileSync(path.join(__dirname, '..', 'preload.js'), 'utf8');

test('簡短格式正規化與排序', () => {
  const POLICY = require('../src/shared/hotkey-policy');
  assert.strictEqual(POLICY.normalizeAccel('control+shift+alt+c').accel, 'Ctrl+Alt+Shift+C');
  assert.strictEqual(POLICY.normalizeAccel('super+alt+ctrl+k').accel, 'Ctrl+Alt+Super+K');
  assert.strictEqual(POLICY.normalizeAccel('ctrl+c').signature, 'ctrl+c');
});

test('黑白名單回饋與逐列狀態', () => {
  assert.ok(/const hkRefs = new Map\(\)/.test(SETTINGS), '逐列 refs');
  assert.ok(/showFeedback\('not_combo'\)/.test(SETTINGS), '非組合鍵回饋');
  assert.ok(/showFeedback\('reserved'\)/.test(SETTINGS), '黑名單回饋');
  assert.ok(/row\.errorCode = conflict !== 'none' \? conflict : \(POLICY\.isGraylisted\(normalized\.accel\) \? 'graylisted' : 'none'\)/.test(SETTINGS), '灰名單與衝突標記');
  assert.ok(/hkKeyUpHandler = \(\) => clearFeedback\(\)/.test(SETTINGS), 'keyup 還原');
  assert.ok(/if \(e\.key === 'Escape'\)/.test(SETTINGS), 'Esc 取消');
});

test('同區紅字、跨區黃字與狀態列衝突提示消長', () => {
  assert.ok(/const hkIsConflict = \(row\) => row\.errorCode === 'duplicate_same_scope'/.test(SETTINGS));
  assert.ok(/return same \? 'duplicate_same_scope' : \(cross \? 'duplicate_cross_scope' : 'none'\)/.test(SETTINGS));
  assert.ok(/row\.errorCode === 'duplicate_same_scope'\) refs\.input\.classList\.add\('set-bad'\)/.test(SETTINGS));
  assert.ok(/row\.errorCode === 'duplicate_cross_scope' \|\| hkIsGrayDraft\(row\)\)/.test(SETTINGS));
  assert.ok(/hkStatusConflictEl\.hidden = !\(hasConflict \|\| hasGray\)/.test(SETTINGS));
  assert.ok(/hkStatusConflictEl,/.test(SETTINGS), '狀態列掛載');
});

test('單列確認、清除與 scope 授權', () => {
  assert.ok(/refs\.ok\.setAttribute\('aria-disabled'/.test(SETTINGS));
  assert.ok(/refs\.clear\.setAttribute\('aria-disabled'/.test(SETTINGS));
  assert.ok(/scope: row\.scope,[\s\S]*actionKey: row\.actionKey,[\s\S]*accel,/.test(SETTINGS));
  assert.ok(/const scope = payload && payload\.scope === 'local' \? 'local' : 'global'/.test(MAIN));
  assert.ok(/saveSettings\(\{ hotkeyLocal: \{ \[key\]: accel \} \}\)/.test(MAIN));
});

test('語系鍵值對齊與窄格保護', () => {
  const pairs = [
    ['pressCombo:', "'Press key combo'", "'請輸入組合鍵'"],
    ['clickThenPress:', "'Click for combo'", "'點擊後按下組合鍵'"],
    ['confirm:', "'Apply'", "'確認'"],
    ['clear:', "'Clear'", "'清除'"],
    ['hotkeyNotCombo:', "'Not a combo'", "'並非組合鍵'"],
    ['hotkeySystemConflict:', "'System conflict'", "'此組合鍵與系統衝突'"],
    ['hotkeyGrayWarn:', "'May clash with system/app keys'", "'此熱鍵可能與部份系統或軟體熱鍵發生潛在衝突'"],
    ['hotkeyDuplicateSameScope:', "'Conflict in scope'", "'熱鍵有潛在衝突'"],
    ['hotkeyDuplicateCrossScope:', "'Cross-scope clash'", "'熱鍵有潛在衝突'"],
    ['hotkeyConflictStatus:', "'Hotkey conflict'", "'熱鍵有潛在衝突'"]
  ];
  pairs.forEach(([key, enVal, zhVal]) => {
    assert.ok(EN.includes(key + ' ' + enVal), 'en 缺少 ' + key);
    assert.ok(ZHTW.includes(key + ' ' + zhVal), 'zh-TW 缺少 ' + key);
  });
  assert.ok(/\.hotkey-row input\[type="text"\] \{[\s\S]*white-space: nowrap;/.test(CSS));
  assert.ok(/\.modal\.settings \.modal-actions \.hk-conflict-status/.test(CSS));
  assert.ok(!EN.includes('hotkeyGrayHint'), 'en 仍殘留灰名單清單鍵');
  assert.ok(!ZHTW.includes('hotkeyGrayHint'), 'zh-TW 仍殘留灰名單清單鍵');
});

test('錄鍵回饋落在輸入框內，狀態列承載灰名單提示', () => {
  assert.ok(/refs\.input\.value = hkFeedbackText\(row\.feedback\)/.test(SETTINGS), '非組合鍵／黑名單未落在輸入框');
  assert.ok(/refs\.input\.value = T\.pressCombo/.test(SETTINGS), '錄製中未顯示請輸入組合鍵');
  assert.ok(/hkStatusConflictEl\.dataset\.conflict/.test(SETTINGS), '狀態列未區分衝突與灰名單');
  assert.ok(/hkIsGrayDraft\(row\) \? 'graylisted'/.test(SETTINGS), '灰名單未標記');
});

test('一般熱鍵區不再提供氣泡項，全域氣泡仍走托盤動作', () => {
  const localItems = SETTINGS.slice(SETTINGS.indexOf('const LOCAL_HOTKEY_ITEMS'), SETTINGS.indexOf('function accelFromEvent'));
  assert.ok(!/localBubble/.test(localItems), '一般熱鍵區仍殘留氣泡項');
  assert.ok(!/localHotkeyBubble/.test(EN), 'en 仍殘留一般熱鍵氣泡文案');
  assert.ok(!/localHotkeyBubble/.test(ZHTW), 'zh-TW 仍殘留一般熱鍵氣泡文案');
  const bubbleCase = MAIN.slice(MAIN.indexOf("case 'bubble'"), MAIN.indexOf("case 'search'"));
  assert.ok(/toggleBubble\(\)/.test(bubbleCase), '全域氣泡未接回托盤動作');
  const raise = MAIN.slice(MAIN.indexOf("case 'raiseOnce'"), MAIN.indexOf("case 'newEvent'"));
  assert.ok(/lowerMainWindow\(\)/.test(raise), '一次性置頂未提供下沉分支');
  assert.ok(/edgeActive = false/.test(raise), '下沉未清理邊緣喚醒旗標');
});

test('關閉設定頁會卸載錄鍵監聽並清除錄製態', () => {
  const close = SETTINGS.slice(SETTINGS.indexOf('closeSettings = () =>'), SETTINGS.indexOf('paneWrap = h('));
  assert.ok(/hkLeaveHandlers\.forEach/.test(close), '關閉時未卸載錄鍵器');
  assert.ok(/removeEventListener\('keydown', hkCaptureHandler, true\)/.test(close), '未卸載 keydown');
  assert.ok(/removeEventListener\('keyup', hkKeyUpHandler, true\)/.test(close), '未卸載 keyup');
  assert.ok(/classList\.remove\('hk-recording'\)/.test(close), '未清除錄製態 class');
});

test('新增事件入口與熱鍵回呼鏈完整', () => {
  assert.ok(/els\.btnAdd\.addEventListener\('click', \(\) => openEditorForDate/.test(APP), '工具列新增事件未綁定');
  assert.ok(/sendToRenderer\('open-new-event'\)/.test(MAIN), '主進程未發送 open-new-event');
  assert.ok(/onOpenNewEvent: \(cb\) => ipcRenderer\.on\('open-new-event'/.test(PRELOAD), '預載未暴露 open-new-event');
  assert.ok(/window\.api\.onOpenNewEvent\(\(\) => openEditorForDate/.test(APP), '渲染端未接 open-new-event');
  assert.ok(/const local = state\.settings\.hotkeyLocal \|\| \{\};/.test(APP), '一般熱鍵讀取缺失');
  assert.ok(!/local\.localBubble/.test(APP), '一般熱鍵仍引用氣泡項');
});

test('一般熱鍵含一次性置頂與置頂項，提示文案與字級同步', () => {
  assert.ok(/localRaiseOnce/.test(SETTINGS), '缺少一般熱鍵一次性置頂');
  assert.ok(/localPin/.test(SETTINGS), '缺少一般熱鍵置頂');
  assert.ok(/localHotkeyRaiseOnce/.test(EN) && /localHotkeyPin/.test(EN), 'en 缺少一般熱鍵標籤');
  assert.ok(/localHotkeyRaiseOnce/.test(ZHTW) && /localHotkeyPin/.test(ZHTW), 'zh-TW 缺少一般熱鍵標籤');
  assert.ok(EN.includes("localHotkeyHint: '* Works only when focus'"), 'en 提示文案未更新');
  assert.ok(ZHTW.includes("localHotkeyHint: '* 僅在取得焦點時生效'"), 'zh-TW 提示文案未更新');
  assert.ok(/font-size:0\.68em/.test(SETTINGS), '提示字級未再縮小');
  assert.ok(/local\.localRaiseOnce/.test(APP) && /local\.localPin/.test(APP), '渲染端未接一般熱鍵置頂');
  assert.ok(/raiseOnce: \(\) => ipcRenderer\.invoke\('win:raise-once'\)/.test(PRELOAD), '預載未暴露 raiseOnce');
});

test('全域熱鍵把氣泡項排在搜尋之後', () => {
  const block = SETTINGS.slice(SETTINGS.indexOf('const HOTKEY_ITEMS'), SETTINGS.indexOf('const LOCAL_HOTKEY_ITEMS'));
  assert.ok(block.indexOf("'search'") < block.indexOf("'bubble'"), '氣泡項未排到最後');
});
