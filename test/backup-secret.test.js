const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const crypto = require('node:crypto');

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

function loadCryptoContext() {
  const ctx = vm.createContext({ crypto, Buffer });
  vm.runInContext(
    `function isPlainObject(v) { return v && typeof v === 'object' && !Array.isArray(v); }` +
    `const BACKUP_SECRET_ALGO = 'aes-256-gcm';` +
    `const BACKUP_SECRET_KEY = crypto.scryptSync('onCallendar', 'onCallendar.settings.backup.clientSecret.v1', 32);` +
    extract('encryptBackupSecret') + '\n' + extract('decryptBackupSecret') +
    `\nthis.encryptBackupSecret = encryptBackupSecret; this.decryptBackupSecret = decryptBackupSecret;`,
    ctx
  );
  return ctx;
}

const ctx = loadCryptoContext();

test('备份二选一：仅 Client ID 不写 clientSecret；含 Client Secret 以 AES-256-GCM 加密写入', () => {
  const exportFn = MAIN.slice(MAIN.indexOf("ipcMain.handle('settings:exportFile'"), MAIN.indexOf("ipcMain.handle('settings:importFile'"));
  assert.ok(/opts\.includeClientSecret === true/.test(exportFn), '导出未区分 includeClientSecret');
  assert.ok(/delete s\.google\.clientSecret/.test(exportFn), '仅 Client ID 模式未删除 clientSecret');
  assert.ok(/encryptBackupSecret\(secret\)/.test(exportFn), '含 Client Secret 模式未加密');

  const sealed = ctx.encryptBackupSecret('cross-machine-secret');
  assert.ok(sealed && sealed.algo === 'aes-256-gcm');
  assert.ok(Buffer.from(sealed.iv, 'base64').length === 12);
  assert.ok(Buffer.from(sealed.tag, 'base64').length === 16);
  assert.ok(!JSON.stringify(sealed).includes('cross-machine-secret'), '密文包含明文密码');
  assert.strictEqual(ctx.decryptBackupSecret(sealed), 'cross-machine-secret');
});

test('AES-256-GCM 跨机还原：独立进程以固定 salt 派生相同密钥可解密', () => {
  const sealed = ctx.encryptBackupSecret('portable-secret-2026');
  const script = `
    const crypto = require('node:crypto');
    const key = crypto.scryptSync('onCallendar', 'onCallendar.settings.backup.clientSecret.v1', 32);
    const d = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(${JSON.stringify(sealed.iv)}, 'base64'));
    d.setAuthTag(Buffer.from(${JSON.stringify(sealed.tag)}, 'base64'));
    process.stdout.write(Buffer.concat([d.update(Buffer.from(${JSON.stringify(sealed.ciphertext)}, 'base64')), d.final()]).toString('utf8'));
  `;
  const { execFileSync } = require('node:child_process');
  const plain = execFileSync(process.execPath, ['-e', script], { encoding: 'utf8' });
  assert.strictEqual(plain, 'portable-secret-2026');
});

test('解密失败或缺值不得覆盖既有 clientSecret 并回报缺键', () => {
  const importFn = MAIN.slice(MAIN.indexOf("ipcMain.handle('settings:importFile'"), MAIN.indexOf("ipcMain.handle('auth:status'"));
  assert.ok(/decryptBackupSecret\(secret\)/.test(importFn), '还原未解密封存密码');
  assert.ok(/missingKeys\.push\('google\.clientSecret'\)/.test(importFn), '解密失败未回报缺键');
  assert.strictEqual(ctx.decryptBackupSecret({ algo: 'aes-256-gcm', iv: '', tag: '', ciphertext: 'AA==' }), null);
  const valid = ctx.encryptBackupSecret('real-secret');
  const tampered = { ...valid, ciphertext: Buffer.from('tampered').toString('base64') };
  assert.strictEqual(ctx.decryptBackupSecret(tampered), null, '篡改密文未解密失败');
});

test('缺值提示与 en 语系无中文，遮罩与未连线提示同步', () => {
  assert.ok(ZH.includes("restoreMissingKeys: (keys) => `此設定檔與目前版本不完全配適，部分設定無法套用。缺少項目：${keys}`"));
  assert.ok(EN.includes("restoreMissingKeys: (keys) => `Partial match; some settings skipped. Missing: ${keys}`"));
  assert.ok(EN.includes("backupSecretQuestion: 'Include Client Secret in backup? (Encrypted in JSON)'"));
  assert.ok(EN.includes("backupScopeClientIdOnly: 'Client ID only'"));
  assert.ok(EN.includes("backupScopeIncludeSecret: 'Include Client Secret'"));
  assert.ok(!/[一-鿿]/.test(EN), 'en.js 含中文字串');
  assert.ok(ZH.includes("clientSecretOptional: 'Client Secret (optional)'"));
  assert.ok(EN.includes("clientSecretOptional: 'Client Secret (optional)'"));
  assert.ok(ZH.includes("notConnectedGoogle: '尚未連線 Google 帳號，請輸入 OAuth Client ID 以授權。'"));
  assert.ok(EN.includes("notConnectedGoogle: 'Google account is not connected. Enter an OAuth Client ID to authorize.'"));
  assert.ok(!SETTINGS.includes('clientSecretSaved'), '仍残留 Saved (blank = ...) 文案');
  assert.ok(/clientSecretInput\.placeholder = savedHasSecret \? '••••••••' : '';/.test(SETTINGS), '有值未显示遮罩');
  assert.ok(/type: 'password', placeholder: '', autocomplete: 'off'/.test(SETTINGS), '无值时未清空提示');
  assert.ok(/window\.CW\.dialog\.choose\(T\.backupSecretQuestion/.test(SETTINGS), '未使用窗内三选一弹层');
  assert.ok(!/restoreNoChanges/.test(SETTINGS), '仍残留无差异提示分支');
  assert.ok(/settingsBackedUp/.test(SETTINGS), '备份完成未使用统一提示');
  assert.ok(/oauthLink\.href = 'https:\/\/console\.cloud\.google\.com\/apis\/credentials'/.test(SETTINGS));
  assert.ok(/window\.api\.openExternal\('https:\/\/console\.cloud\.google\.com\/apis\/credentials'\)/.test(SETTINGS));
});
