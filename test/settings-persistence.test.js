const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const MAIN = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8');
const SETTINGS = fs.readFileSync(path.join(__dirname, '..', 'src', 'renderer', 'settings.js'), 'utf8');

function extract(name) {
  const start = MAIN.indexOf(`function ${name}(`);
  assert.ok(start > 0, `main.js 缺少 ${name}`);
  const brace = MAIN.indexOf('{', start);
  let depth = 0;
  for (let i = brace; i < MAIN.length; i++) {
    if (MAIN[i] === '{') depth++;
    else if (MAIN[i] === '}') {
      depth--;
      if (depth === 0) return MAIN.slice(start, i + 1);
    }
  }
  throw new Error(`${name} 未闭合`);
}

const ctx = vm.createContext({});
vm.runInContext(`${extract('isPlainObject')}\n${extract('mergeDeep')}\nthis.mergeDeep = mergeDeep;`, ctx);

test('缺键补默认值', () => {
  const merged = ctx.mergeDeep({ a: 1, b: { c: 2, d: 3 } }, { b: { c: 9 } });
  assert.strictEqual(merged.b.c, 9);
  assert.strictEqual(merged.b.d, 3);
  assert.strictEqual(merged.a, 1);
});

test('未提供的键不被 undefined 覆盖', () => {
  const merged = ctx.mergeDeep({ a: 1, b: 2 }, { a: undefined });
  assert.strictEqual(merged.a, 1);
  assert.strictEqual(merged.b, 2);
});

test('显式空值可以覆盖，便于使用者主动清空', () => {
  const merged = ctx.mergeDeep({ alwaysOnTop: true, hotkey: { toggle: 'Ctrl+Alt+C' } }, { hotkey: { toggle: '' } });
  assert.strictEqual(merged.alwaysOnTop, true);
  assert.strictEqual(merged.hotkey.toggle, '');
});

test('设置读写走同一合并函数，读缺失文件回落 DEFAULTS', () => {
  assert.ok(/function loadSettings\(\)[\s\S]{0,200}mergeDeep\(DEFAULTS/.test(MAIN), 'loadSettings 未以 DEFAULTS 为基底');
  assert.ok(/function saveSettings\(patch\)[\s\S]{0,120}mergeDeep\(loadSettings\(\), patch/.test(MAIN), 'saveSettings 未以现有设置为基底');
});

test('OAuth 密码输入为遮罩且空值不回写', () => {
  assert.ok(/clientSecretInput = h\('input', \{ type: 'password'/.test(SETTINGS), '密碼欄位不是 password');
  assert.ok(/clientSecretInput\.value = ''/.test(SETTINGS), '密碼欄位未清空顯示值');
  assert.ok(/clientSecret \|\| undefined/.test(SETTINGS), '空密碼未以 undefined 提交');
});

test('行事历预设全显示，只尊重明确隐藏的记录', () => {
  assert.ok(/else if \(!initialized \|\| resetSelection\) c\.selected = true;/.test(MAIN), '未初始化或记录失效时未预设全显示');
  assert.ok(/else c\.selected = pickedKeys\.includes\(c\.key\);/.test(MAIN), '已初始化时未按记录显示');
  assert.ok(/if \(\(!initialized \|\| resetSelection\) && out\.length\)[\s\S]{0,200}selectedCalendars/.test(MAIN), '首次连线未写入全选');
});

test('Esc 下沉后清除 hover 与边缘抑制旗标', () => {
  const fn = extract('handleEscUnpin');
  for (const flag of ['hoverReveal = false', 'pointerInEdge = false', 'edgeActive = false', 'edgeTriggered = false', 'tempRaised = false', 'setEdgeCue(false)']) {
    assert.ok(fn.includes(flag), `下沉分支缺少 ${flag}`);
  }
});

test('Esc 互斥顺序：掉钉分支先置底冷却再返回，不退出视窗', () => {
  const fn = extract('handleEscUnpin');
  assert.ok(!/app\.quit|mainWindow\.close|mainWindow\.hide/.test(fn), 'Esc 处理中出现退出或隐藏调用');
  const unpinIdx = fn.indexOf("stage: 'unpinned'");
  const lowerIdx = fn.indexOf('lowerMainWindow()');
  assert.ok(unpinIdx > 0 && lowerIdx > unpinIdx, '掉钉分支应位于下沉分支之前');
});