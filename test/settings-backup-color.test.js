// 备份档名、本机/ICS 颜色记忆、密码落盘与还原行为回归
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.join(__dirname, '..');
const MAIN = fs.readFileSync(path.join(ROOT, 'main.js'), 'utf8');
const SETTINGS = fs.readFileSync(path.join(ROOT, 'src', 'renderer', 'settings.js'), 'utf8');
const ZH = fs.readFileSync(path.join(ROOT, 'src', 'renderer', 'locales', 'zh-TW.js'), 'utf8');
const EN = fs.readFileSync(path.join(ROOT, 'src', 'renderer', 'locales', 'en.js'), 'utf8');

function extract(name, source = MAIN) {
  const start = source.indexOf(`function ${name}(`);
  assert.ok(start > 0, `未找到函数 ${name}`);
  const brace = source.indexOf('{', start);
  let depth = 0;
  for (let i = brace; i < source.length; i++) {
    if (source[i] === '{') depth++;
    else if (source[i] === '}') {
      depth--;
      if (depth === 0) return source.slice(start, i + 1);
    }
  }
  throw new Error(`${name} 未闭合`);
}

test('备份预设档名使用 YYYYMMDD-HHmm 时间戳', () => {
  const ctx = vm.createContext({});
  vm.runInContext(`${extract('formatBackupStamp')}\nthis.formatBackupStamp = formatBackupStamp;`, ctx);
  assert.strictEqual(ctx.formatBackupStamp(new Date(2026, 11, 27, 11, 24)), '20261227-1124');
  assert.strictEqual(ctx.formatBackupStamp(new Date(2026, 0, 5, 9, 7)), '20260105-0907');
  assert.ok(MAIN.includes('onCallendar-settings-${formatBackupStamp(new Date())}.json'));
});

test('备份流程先在应用内选择范围，原生存档框仅一次', () => {
  const exportFn = MAIN.slice(MAIN.indexOf("ipcMain.handle('settings:exportFile'"), MAIN.indexOf("ipcMain.handle('settings:importFile'"));
  assert.strictEqual((exportFn.match(/showSaveDialog/g) || []).length, 2, '父窗口与无父窗口各一次，均复用系统存档框');
  assert.ok(!/showMessageBox/.test(exportFn), '不应在系统存档框后再弹应用内覆盖确认');
  assert.ok(exportFn.includes('formatBackupStamp(new Date())'), '预设档名未带 HHmm 时间戳');
  const backupBlock = SETTINGS.slice(SETTINGS.indexOf('btnBackup.addEventListener'), SETTINGS.indexOf('describeBackupIssue'));
  assert.ok(backupBlock.indexOf('dialog.choose(') >= 0, '缺少应用内范围选择');
  assert.ok(backupBlock.indexOf('dialog.choose(') < backupBlock.indexOf('settings.exportFile('), '范围选择应先于原生存档框');
  assert.ok(/includeClientSecret: choice === 'includeSecret'/.test(SETTINGS));
});

test('Accounts 储存将非空 clientSecret 落盘，清空则以空字符串覆盖', () => {
  const fn = MAIN.slice(MAIN.indexOf("ipcMain.handle('auth:setClientId'"), MAIN.indexOf("ipcMain.handle('auth:connect'"));
  assert.ok(/nextGoogle\.clientSecret = String\(payload\.clientSecret \|\| ''\)\.trim\(\)/.test(fn));
  assert.ok(/saveSettings\(\{ google: nextGoogle \}\)/.test(fn));
  assert.ok(!/saveSettings\(\{ google: \{ clientId \} \}\)/.test(fn));
});

test('首次连线预设全选，仅在已初始化时沿用储存的勾选纪录', () => {
  assert.ok(/const clearedAll = initialized && pickedKeys\.length === 0;/.test(MAIN));
  assert.ok(/const anyValidPicked = pickedKeys\.some\(\(k\) => existing\.has\(k\)\);/.test(MAIN));
  assert.ok(/const resetSelection = initialized && pickedKeys\.length > 0 && !anyValidPicked;/.test(MAIN));
  assert.ok(/selectedCalendars: out\.filter\(\(c\) => c\.selected\)\.map\(\(c\) => c\.key\), selectionInitialized: true/.test(MAIN));
});

test('旧账号 id 的勾选记录全部失效时预设全选，手动取消全部仍保持全不选', () => {
  assert.ok(/const clearedAll = initialized && pickedKeys\.length === 0;/.test(MAIN));
  assert.ok(/const resetSelection = initialized && pickedKeys\.length > 0 && !anyValidPicked;/.test(MAIN));
  assert.ok(/else if \(!initialized \|\| resetSelection\) c\.selected = true;/.test(MAIN));
  assert.ok(/if \(clearedAll\) c\.selected = false;/.test(MAIN));
});
test('本机日历与 ICS 项目颜色具备记忆与读回路径', () => {
  assert.ok(/customCalendarColor\('local'\)/.test(MAIN));
  assert.ok(/customCalendarColor\('ics:' \+ cid\)/.test(MAIN));
  assert.ok(/calendarColorOf\('local', ''\)/.test(SETTINGS));
  assert.ok(/save\(\{ calendarColors: \{ local: v \} \}\)/.test(SETTINGS));
  assert.ok(/colorForIcsSource\('ics:' \+ src\.id, src\.color\)/.test(SETTINGS));
  assert.ok(/colorForIcsSource\('ics:ics-new'\)/.test(SETTINGS));
});

test('还原时明文或解密成功的 clientSecret 写回，失败保留原值并回报缺键', () => {
  const importFn = MAIN.slice(MAIN.indexOf("ipcMain.handle('settings:importFile'"), MAIN.indexOf("ipcMain.handle('auth:status'"));
  assert.ok(/typeof secret === 'string' && secret\.trim\(\)/.test(importFn));
  assert.ok(/else if \(plain\) incoming\.google\.clientSecret = plain/.test(importFn));
  assert.ok(/missingKeys\.push\('google\.clientSecret'\)/.test(importFn));
  assert.ok(/saved\.google\.clientSecret = ''/.test(importFn));
});

test('备份提示明示 AES-256-GCM 与作业系统层覆盖框限制', () => {
  assert.ok(ZH.includes('AES-256-GCM'));
  assert.ok(ZH.includes('作業系統層限制'));
  assert.ok(EN.includes('AES-256-GCM'));
  assert.ok(EN.includes('OS-level dialog'));
});