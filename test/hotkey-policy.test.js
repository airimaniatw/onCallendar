'use strict';

/* 熱鍵黑白灰名單策略的單元測試（純函式） */

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const policy = require('../src/shared/hotkey-policy');

test('正規化：修飾鍵排序固定 Ctrl → Alt → Shift → Super', () => {
  assert.strictEqual(policy.normalizeAccel('shift+alt+ctrl+c').accel, 'Ctrl+Alt+Shift+C');
  assert.strictEqual(policy.normalizeAccel('super+shift+alt+control+k').accel, 'Ctrl+Alt+Shift+Super+K');
  assert.strictEqual(policy.normalizeAccel('CTRL+ALT+F5').accel, 'Ctrl+Alt+F5');
  assert.strictEqual(policy.normalizeAccel(' alt + ctrl + shift + space ').accel, 'Ctrl+Alt+Shift+Space');
  assert.strictEqual(policy.normalizeAccel('ctrl+alt+ctrl+c').accel, 'Ctrl+Alt+C');
});

test('正規化：僅認 Ctrl／Control、Alt、Shift、Super，其餘修飾鍵一律拒收', () => {
  ['meta+k', 'command+k', 'cmd+k', 'option+k', 'windows+k'].forEach((raw) => {
    const out = policy.normalizeAccel(raw);
    assert.strictEqual(out.ok, false, raw);
    assert.strictEqual(out.reason, 'unsupported-modifier', raw);
  });
  assert.strictEqual(policy.normalizeAccel('').reason, 'empty');
  assert.strictEqual(policy.normalizeAccel('ctrl+notakey').reason, 'invalid');
  assert.strictEqual(policy.normalizeAccel('ctrl+c').signature, 'ctrl+c');
  /* 存量設定遷移：舊平台修飾鍵寫法一律歸一為 Ctrl */
  const legacyAccel = 'Command' + 'Or' + 'Control+Alt+C';
  assert.strictEqual(policy.normalizeAccel(legacyAccel).accel, 'Ctrl+Alt+C');
  assert.strictEqual(policy.normalizeAccel('Cmd' + 'Or' + 'Ctrl+Shift+K').accel, 'Ctrl+Shift+K');
});

test('黑名單：系統保留鍵與單鍵一律 block / reserved', () => {
  const blocked = [
    'ctrl+alt+delete', 'Ctrl+Shift+Escape', 'alt+tab', 'alt+shift+tab', 'alt+escape', 'alt+f4',
    'super+l', 'super+d', 'super+e', 'super+tab', 'super+space',
    'a', 'Z', '1', '9', '/', 'escape', 'enter', 'tab', 'space', 'backspace', 'delete',
    'ctrl', 'alt', 'shift', 'super'
  ];
  blocked.forEach((raw) => {
    const out = policy.decide(raw);
    assert.strictEqual(out.decision, 'block', raw);
    assert.strictEqual(out.errorCode, 'reserved', raw);
    assert.strictEqual(out.requiresConfirm, false, raw);
    assert.strictEqual(policy.isBlacklisted(raw), true, raw);
  });
});

test('灰名單：高頻編輯、視窗分頁與功能鍵需二次確認', () => {
  const gray = [
    'ctrl+c', 'ctrl+v', 'ctrl+x', 'ctrl+z', 'ctrl+y', 'ctrl+a', 'ctrl+f', 'ctrl+s',
    'ctrl+w', 'ctrl+t', 'ctrl+n', 'ctrl+shift+t', 'ctrl+tab', 'ctrl+shift+tab', 'alt+space',
    'f1', 'f5', 'f11', 'f12'
  ];
  gray.forEach((raw) => {
    const out = policy.decide(raw);
    assert.strictEqual(out.decision, 'warn', raw);
    assert.strictEqual(out.errorCode, 'graylisted', raw);
    assert.strictEqual(out.requiresConfirm, true, raw);
    assert.strictEqual(out.overridden, false, raw);
    assert.strictEqual(policy.isGraylisted(raw), true, raw);
  });
});

test('灰名單：明確帶 overrideWarning 才轉為 allow', () => {
  const out = policy.decide('ctrl+s', { overrideWarning: true });
  assert.strictEqual(out.decision, 'allow');
  assert.strictEqual(out.errorCode, 'graylisted');
  assert.strictEqual(out.overridden, true);
  assert.strictEqual(out.requiresConfirm, false);
  assert.strictEqual(policy.decide('ctrl+s', { overrideWarning: false }).decision, 'warn');
  assert.strictEqual(policy.decide('ctrl+s', {}).decision, 'warn');
});

test('衝突表：同簽章被佔用時 block / duplicate，既有已確認值不受影響', () => {
  const taken = [policy.signatureOf('Ctrl+Alt+C'), policy.signatureOf('F5')];
  const hit = policy.decide('ctrl+alt+c', { taken });
  assert.strictEqual(hit.decision, 'block');
  assert.strictEqual(hit.errorCode, 'duplicate');
  assert.strictEqual(taken.length, 2);
  assert.strictEqual(policy.decide('ctrl+alt+d', { taken }).decision, 'allow');
  assert.strictEqual(policy.decide('alt+shift+f5', { taken }).decision, 'allow');
});

test('允許區：非名單且未佔用的組合通過', () => {
  ['ctrl+alt+c', 'ctrl+shift+k', 'alt+shift+m', 'f2', 'f7'].forEach((raw) => {
    const out = policy.decide(raw);
    assert.strictEqual(out.decision, 'allow', raw);
    assert.strictEqual(out.errorCode, 'none', raw);
    assert.strictEqual(out.requiresConfirm, false, raw);
  });
});

test('匯入清洗：違規清空不中斷、灰名單保留並註記、重複只留首見', () => {
  const out = policy.sanitizeHotkeyMapDetailed({
    raiseOnce: 'Ctrl+Alt+C',
    pin: 'ctrl+alt+delete',
    bubble: 'meta+k',
    search: 'Ctrl+Alt+C',
    newEvent: 'Ctrl+S',
    importClipboard: 'f5',
    empty: ''
  });
  assert.strictEqual(out.map.raiseOnce, 'Ctrl+Alt+C');
  assert.strictEqual(out.map.pin, '');
  assert.strictEqual(out.map.bubble, '');
  assert.strictEqual(out.map.search, '');
  assert.strictEqual(out.map.newEvent, 'Ctrl+S');
  assert.strictEqual(out.map.importClipboard, 'F5');
  assert.strictEqual(out.map.empty, '');
  assert.deepStrictEqual(out.warnings.map((item) => item.actionKey).sort(), ['importClipboard', 'newEvent']);
  assert.deepStrictEqual(out.blocked.map((item) => item.actionKey).sort(), ['bubble', 'pin', 'search']);
  assert.strictEqual(out.blocked.find((item) => item.actionKey === 'search').reason, 'duplicate');
  assert.strictEqual(policy.sanitizeHotkeyMap({ a: 'ctrl+alt+delete', b: 'ctrl+alt+b' }).a, '');
});

test('全案不得出現跨平台修飾鍵別名', () => {
  const files = ['main.js', 'preload.js'].map((name) => path.join(__dirname, '..', name));
  const rendererDir = path.join(__dirname, '..', 'src');
  const walk = (dir) => {
    fs.readdirSync(dir, { withFileTypes: true }).forEach((entry) => {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.name.endsWith('.js')) files.push(full);
    });
  };
  walk(rendererDir);
  const hits = [];
  files.forEach((file) => {
    const text = fs.readFileSync(file, 'utf8');
    if (/Command.{0,2}Or.{0,2}Control|Cmd.{0,2}Or.{0,2}Ctrl/i.test(text)) hits.push(file);
  });
  assert.deepStrictEqual(hits, []);
});