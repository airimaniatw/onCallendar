'use strict';

const {
  app, BrowserWindow, ipcMain, shell, clipboard, globalShortcut,
  Tray, Menu, screen, nativeImage, nativeTheme, dialog
} = require('electron');
const path = require('node:path');
const { execFile } = require('node:child_process');
const fs = require('node:fs');
const http = require('node:http');
const crypto = require('node:crypto');

const APP_DIALOG_TITLE = 'onCallendar by AirimaniaTW';

/* 行事曆元件為輕量 UI，關閉硬體加速可避免部分受管控環境（遠端桌面／沙箱）GPU 初始化失敗導致程式直接退出 */
/* 測試時可用 DESKCAL_USER_DATA_DIR 指定隔離的 userData，避免寫入正式設定與 Token */
if (process.env.DESKCAL_USER_DATA_DIR) {
  app.setPath('userData', path.resolve(process.env.DESKCAL_USER_DATA_DIR));
}

app.disableHardwareAcceleration();
app.commandLine.appendSwitch('disable-gpu');
app.commandLine.appendSwitch('disable-gpu-compositing');
app.commandLine.appendSwitch('disable-software-rasterizer');
app.commandLine.appendSwitch('remote-debugging-port', '9333');

/* ==================================================================
 * 預設設定
 * ================================================================== */
const SCOPES = [
  'openid',
  'email',
  'profile',
  'https://www.googleapis.com/auth/calendar',
  'https://www.googleapis.com/auth/calendar.readonly'
];

/* 固定 Client ID 由使用者在下方常數填入；也可改用環境變數或本機 config.local.json。
   桌面端走 PKCE，不需要 OAuth 用戶端密碼，也不在設定頁要求使用者輸入。 */
const DEFAULT_GOOGLE_CLIENT_ID = ''; // 由使用者填入固定 OAuth Client ID

function readLocalGoogleClientId() {
  try {
    const p = path.join(__dirname, 'config.local.json');
    const j = JSON.parse(fs.readFileSync(p, 'utf8'));
    return String(j.googleClientId || '').trim();
  } catch { return ''; }
}
function readLocalGoogleClientSecret() {
  try {
    const p = path.join(__dirname, 'config.local.json');
    const j = JSON.parse(fs.readFileSync(p, 'utf8'));
    return String(j.googleClientSecret || j.clientSecret || '').trim();
  } catch { return ''; }
}
function resolveGoogleClientSecret(s) {
  const candidates = [
    process.env.DESKCAL_GOOGLE_CLIENT_SECRET,
    readLocalGoogleClientSecret(),
    s && s.google && s.google.clientSecret
  ];
  for (const value of candidates) {
    const secret = String(value || '').trim();
    if (secret) return secret;
  }
  return '';
}
function isGoogleOAuthClientId(value) {
  return /^[0-9A-Za-z_-]+\.apps\.googleusercontent\.com$/.test(String(value || '').trim());
}
function resolveGoogleClientId(s) {
  const candidates = [
    DEFAULT_GOOGLE_CLIENT_ID,
    process.env.DESKCAL_GOOGLE_CLIENT_ID,
    readLocalGoogleClientId(),
    s && s.google && s.google.clientId
  ];
  for (const value of candidates) {
    const id = String(value || '').trim();
    if (isGoogleOAuthClientId(id)) return id;
  }
  return '';
}

const DEFAULTS = {
  window: {
    bounds: { width: 940, height: 740, x: null, y: null },
    displayId: null,
    desktopSize: false,
    prevDisplayKey: null,
    screenBounds: {}
  },
  view: {
    mode: 'month',            // month | week
    weeks: 5,                 // 月檢視列數 5 / 6
    weeksMode: 'auto',        // auto | 3 | 4 | 5 | 6
    showTime: true,           // 事件前顯示起始時間
    showWeekNumbers: true,    // 左側週數欄
    highlightCurrentWeek: true,
    highlightToday: true,
    todayBg: '',
    todayColor: '',
    showSearch: true,
    weekStartsOn: 0,          // 0=週日 1=週一
    scale: 1,                 // 整體縮放
    eventFont: 12,            // 事件字級 px
    uiFont: 13,               // 介面文字字級 px
    titleFont: 15,            // 行事曆標題字級 px
    toolbarFont: 12,          // 工具列字級 px
    settingsFont: 15          // 設定面板字級 px
  },
  appearance: {
    locale: '',               // '' = 跟隨系統；zh-TW | en
    theme: 'dark',            // dark | light
    opacity: 0.9,             // 半透明程度（1 = 完全不透明）
    revealMode: 'hover',      // hover | none
    locked: false,            // 鎖定位置與尺寸
    neverTransparent: false,  // 勾選後一律不透明
    edgeZone: 'c',            // 相容舊版：單一方位
    edgeZones: [],            // 可多選：同時貼齊多個邊緣或角落
    edgeDwellMs: 0,           // 游標停在觸發區多久後才喚醒（毫秒）
    edgeTriggerSize: 8,       // 滑鼠距螢幕邊緣多少像素內算進入觸發區
    edgeCueColor: '#5b9dd9',  // 邊緣觸發提示顏色
    edgeCueOpacity: 0.85      // 邊緣觸發提示透明度
  },
  alwaysOnTop: true,          // 視窗是否置頂（桌面元件預設常駐可見，可由托盤或設定切換）
  hotkey: {
    toggle: 'Ctrl+Alt+C',
    raiseOnce: '',
    newEvent: '',
    importClipboard: '',
    bubble: '',
    search: ''
  },
  hotkeyLocal: {
    localRaiseOnce: '',
    localPin: '',
    localNewEvent: '',
    localImportClipboard: '',
    localSearch: ''
  },
  tray: {
    enabled: true,
    trigger: 'hover',         // hover | left | right | both
    action: 'bubble',         // bubble | raise | settings
    behaviors: {
      click: 'bubble',
      dblclick: 'raiseOnce',
      rightClick: 'menu',
      ctrlClick: 'pin',
      ctrlRightClick: 'menu',
      hover: 'bubble'
    }
  },
  calendars: null,            // null = 全部
  calendarColors: {},         // 日曆 key -> 自訂顏色（#RRGGBB）
  sourceType: 'google',       // google | ics
  icsUrl: '',                 // ICS 訂閱網址（相容舊版）
  icsPath: '',                // 本機 .ics 檔案路徑（相容舊版）
  icsSources: [],             // [{ id, label, group, enabled, sourceType, url, path }]
  local: { dir: '', enabled: false },         // 本地 .ics 資料夾（local.ics）
  google: { clientId: '', clientSecret: '', selectionInitialized: false }
};

let mainWindow = null;
let bubbleWindow = null;
let bubbleOpen = false;
let bubbleHovering = false;
let tray = null;
let calendarCache = [];
let authInFlight = null;
let authState = { phase: 'idle', error: '', startedAt: 0, updatedAt: Date.now() };
const AUTH_TIMEOUT_MS = 90 * 1000;
let opacityTimer = null;
let saveTimer = null;
let boundsReady = false;

/* ==================================================================
 * 設定讀寫
 * ================================================================== */
function settingsPath() { return path.join(app.getPath('userData'), 'settings.json'); }
function tokenPath() { return path.join(app.getPath('userData'), 'google-token.json'); }
function accountsPath() { return path.join(app.getPath('userData'), 'google-accounts.json'); }

/* 多帳號儲存：{ accounts: [ { id, email, name, access_token, refresh_token, expires_at, scope } ] } */
function readAccounts() {
  try {
    const j = JSON.parse(fs.readFileSync(accountsPath(), 'utf8'));
    if (Array.isArray(j.accounts)) return j.accounts;
  } catch { /* ignore */ }
  /* 相容舊版單帳號檔 */
  try {
    const old = JSON.parse(fs.readFileSync(tokenPath(), 'utf8'));
    if (old && old.access_token) {
      return [{ id: 'primary', email: old.email || '', name: old.name || '', ...old }];
    }
  } catch { /* ignore */ }
  return [];
}

function writeAccounts(list) {
  try {
    fs.mkdirSync(path.dirname(accountsPath()), { recursive: true });
    fs.writeFileSync(accountsPath(), JSON.stringify({ accounts: list }, null, 2), 'utf8');
  } catch (err) {
    console.error('[accounts] 寫入失敗', err);
  }
  return list;
}

function findAccount(accountId) {
  const list = readAccounts();
  if (!list.length) return null;
  if (!accountId) return list[0];
  return list.find((a) => a.id === accountId) || list[0];
}

function updateAccount(accountId, patch) {
  const list = readAccounts();
  const i = list.findIndex((a) => a.id === accountId);
  if (i >= 0) list[i] = { ...list[i], ...patch };
  return writeAccounts(list);
}

function isPlainObject(v) { return v && typeof v === 'object' && !Array.isArray(v); }

/* 備份 clientSecret 的 AES-256-GCM 對稱封裝：使用固定 salt 衍生金鑰，不綁機器、可跨機解密 */
const BACKUP_SECRET_ALGO = 'aes-256-gcm';
const BACKUP_SECRET_KEY = crypto.scryptSync('onCallendar', 'onCallendar.settings.backup.clientSecret.v1', 32);

function formatBackupStamp(d = new Date()) {
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}`;
}

function encryptBackupSecret(plain) {
  const text = String(plain || '').trim();
  if (!text) return null;
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv(BACKUP_SECRET_ALGO, BACKUP_SECRET_KEY, iv);
  const ciphertext = Buffer.concat([cipher.update(text, 'utf8'), cipher.final()]).toString('base64');
  return { algo: BACKUP_SECRET_ALGO, iv: iv.toString('base64'), tag: cipher.getAuthTag().toString('base64'), ciphertext };
}

function decryptBackupSecret(wrapped) {
  if (!isPlainObject(wrapped)) return null;
  if (String(wrapped.algo || BACKUP_SECRET_ALGO) !== BACKUP_SECRET_ALGO) return null;
  try {
    const iv = Buffer.from(String(wrapped.iv || ''), 'base64');
    const tag = Buffer.from(String(wrapped.tag || ''), 'base64');
    const data = Buffer.from(String(wrapped.ciphertext || ''), 'base64');
    if (iv.length !== 12 || tag.length !== 16 || !data.length) return null;
    const decipher = crypto.createDecipheriv(BACKUP_SECRET_ALGO, BACKUP_SECRET_KEY, iv);
    decipher.setAuthTag(tag);
    const plain = Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8').trim();
    return plain || null;
  } catch {
    return null;
  }
}

function mergeDeep(base, patch) {
  const out = isPlainObject(base) ? { ...base } : {};
  if (!isPlainObject(patch)) return out;
  for (const key of Object.keys(patch)) {
    const v = patch[key];
    if (isPlainObject(v) && isPlainObject(base[key])) out[key] = mergeDeep(base[key], v);
    else if (v !== undefined) out[key] = v;
  }
  return out;
}

const SETTINGS_SCHEMA_VERSION = 1;

const BACKUP_EXPECTED_KEYS = ['window', 'view', 'appearance', 'hotkey', 'hotkeyLocal', 'tray', 'local', 'google', 'sourceType', 'icsSources', 'calendars'];

/* 還原預覽用：比對備份檔缺少哪些預期欄位（含金鑰），供畫面提示「部分設定無法套用」 */
function collectMissingBackupKeys(data) {
  if (!isPlainObject(data)) return [];
  const missing = BACKUP_EXPECTED_KEYS.filter((key) => !(key in data));
  if (isPlainObject(data.google)) {
    if (!Object.prototype.hasOwnProperty.call(data.google, 'clientId')) missing.push('google.clientId');
    const secret = data.google.clientSecret;
    /* 加密封存物件也是有效金鑰，避免解密成功卻被誤報為缺鍵 */
    const hasSecret = (typeof secret === 'string' && Boolean(secret.trim()))
      || (isPlainObject(secret) && Boolean(decryptBackupSecret(secret)));
    if (!hasSecret) missing.push('google.clientSecret');
  } else if (!missing.includes('google')) {
    missing.push('google');
  }
  return missing;
}

function validateSettingsBackup(data) {
  const errors = [];
  const warnings = [];
  if (!isPlainObject(data)) {
    return { ok: false, errors: [{ code: 'backupRootNotObject' }], warnings };
  }
  const version = data.schemaVersion;
  if (version === undefined) {
    warnings.push({ code: 'backupNoSchemaVersion' });
  } else if (version !== SETTINGS_SCHEMA_VERSION) {
    errors.push({ code: 'backupUnsupportedSchemaVersion', version: String(version), supported: SETTINGS_SCHEMA_VERSION });
  }
  ['window', 'view', 'appearance', 'hotkey', 'hotkeyLocal', 'tray', 'local', 'google'].forEach((key) => {
    if (!isPlainObject(data[key])) errors.push({ code: 'backupMissingField', key });
  });
  if (!['google', 'ics', 'local'].includes(data.sourceType)) {
    errors.push({ code: 'backupBadSourceType' });
  }
  if (!Array.isArray(data.icsSources)) errors.push({ code: 'backupBadIcsSources' });
  if (data.calendars !== null && data.calendars !== undefined && !Array.isArray(data.calendars)) {
    errors.push({ code: 'backupBadCalendars' });
  }
  return { ok: errors.length === 0, errors, warnings, missingKeys: collectMissingBackupKeys(data) };
}

function flattenSettings(value, prefix = '', out = {}) {
  if (!isPlainObject(value)) return out;
  for (const key of Object.keys(value)) {
    const v = value[key];
    const next = prefix ? `${prefix}.${key}` : key;
    if (isPlainObject(v)) flattenSettings(v, next, out);
    else out[next] = v;
  }
  return out;
}

function diffSettings(current, next) {
  const a = flattenSettings(current);
  const b = flattenSettings(next);
  const changed = [];
  const added = [];
  const removed = [];
  for (const key of Object.keys(b)) {
    if (!(key in a)) added.push(key);
    else if (JSON.stringify(a[key]) !== JSON.stringify(b[key])) changed.push(key);
  }
  for (const key of Object.keys(a)) {
    if (!(key in b)) removed.push(key);
  }
  return { changed, added, removed };
}

/* 主進程語系：托盤選單與 tooltip 使用；渲染進程另有 locales/*.js */
const MAIN_I18N = {
  'zh-TW': {
    appName: 'onCallendar by AirimaniaTW',
    showCalendar: '顯示行事曆',
    resetWindowPosition: '重設視窗位置',
    pinCalendar: '釘選行事曆',
    unpinCalendar: '取消釘選行事曆',
    raiseOnce: '一次性置頂 / 下沉',
    newEvent: '新增活動',
    importClipboard: '讀取剪貼簿新增活動',
    settings: '設定',
    quit: '結束'
  },
  en: {
    appName: 'onCallendar by AirimaniaTW',
    showCalendar: 'Show Calendar',
    resetWindowPosition: 'Reset Window Position',
    pinCalendar: 'Pin Calendar to Top',
    unpinCalendar: 'Unpin Calendar',
    raiseOnce: 'Pin once / Sink',
    newEvent: 'New Event',
    importClipboard: 'Import from Clipboard',
    settings: 'Settings',
    quit: 'Quit'
  }
};

let mainLocale = 'zh-TW';

function normalizeMainLocale(raw) {
  const v = String(raw || '').trim().replace(/_/g, '-').toLowerCase();
  if (!v) return '';
  if (v === 'zh' || v.startsWith('zh-')) return 'zh-TW';
  if (v === 'en' || v.startsWith('en-')) return 'en';
  return '';
}

function setMainLocale(raw) {
  mainLocale = normalizeMainLocale(raw) || normalizeMainLocale(app.getLocale()) || 'zh-TW';
  return mainLocale;
}

function mainT(key) {
  const table = MAIN_I18N[mainLocale] || MAIN_I18N['zh-TW'];
  return table[key] || MAIN_I18N['zh-TW'][key] || key;
}

function normalizeRevealMode(value) {
  const mode = String(value || '').toLowerCase();
  return mode === 'hover' ? 'hover' : 'none';
}

function loadSettings() {
  try {
    return mergeDeep(DEFAULTS, JSON.parse(fs.readFileSync(settingsPath(), 'utf8')));
  } catch {
    return mergeDeep(DEFAULTS, {});
  }
}

function writeSettings(next) {
  try {
    fs.mkdirSync(path.dirname(settingsPath()), { recursive: true });
    fs.writeFileSync(settingsPath(), JSON.stringify(next, null, 2), 'utf8');
  } catch (err) {
    console.error('[settings] 寫入失敗', err);
  }
  return next;
}

/* 每螢幕視窗位置記憶：以螢幕 id + scaleFactor 為鍵，避免 DPI 變更後誤用舊座標 */
function displayKey(disp) {
  const scale = Number(disp && disp.scaleFactor) || 1;
  return `${disp.id}@${scale}`;
}

function defaultBoundsForDisplay(disp) {
  const wa = (disp && (disp.workArea || disp.bounds)) || screen.getPrimaryDisplay().workArea;
  const w = Math.min(940, Math.max(480, wa.width - 80), wa.width);
  const h = Math.min(740, Math.max(320, wa.height - 80), wa.height);
  return {
    x: Math.round(wa.x + (wa.width - w) / 2),
    y: Math.round(wa.y + (wa.height - h) / 2),
    width: Math.round(w),
    height: Math.round(h)
  };
}

function normalizeBoundsForDisplay(bounds, disp) {
  const wa = (disp && (disp.workArea || disp.bounds)) || screen.getPrimaryDisplay().workArea;
  if (!bounds || !Number.isFinite(bounds.width) || !Number.isFinite(bounds.height)) {
    return defaultBoundsForDisplay(disp);
  }
  const w = Math.min(Math.max(Math.round(bounds.width), 480), wa.width);
  const h = Math.min(Math.max(Math.round(bounds.height), 320), wa.height);
  const x = Number.isFinite(bounds.x) ? Math.round(bounds.x) : Math.round(wa.x + (wa.width - w) / 2);
  const y = Number.isFinite(bounds.y) ? Math.round(bounds.y) : Math.round(wa.y + (wa.height - h) / 2);
  const next = { x, y, width: w, height: h };
  const fits = x >= wa.x && y >= wa.y
    && x + w <= wa.x + wa.width && y + h <= wa.y + wa.height;
  return fits ? next : clampBoundsToWorkArea(next, wa);
}

function rememberScreenBounds(settings, disp, bounds) {
  const s = settings || loadSettings();
  const saved = (s.window && s.window.screenBounds) || {};
  return { ...saved, [displayKey(disp)]: normalizeBoundsForDisplay(bounds, disp) };
}

function saveSettings(patch) {
  const next = mergeDeep(loadSettings(), patch || {});
  return writeSettings(next);
}

/* 螢幕 id 漂移時的第二層匹配：取與上次矩形交集面積最大的螢幕 */
function displayForBounds(bounds) {
  if (!bounds || !Number.isFinite(bounds.x) || !Number.isFinite(bounds.y)) return null;
  const bw = Number(bounds.width) || 0;
  const bh = Number(bounds.height) || 0;
  if (!bw || !bh) return null;
  let best = null;
  let bestArea = 0;
  for (const d of screen.getAllDisplays()) {
    const wa = d.workArea || d.bounds;
    if (!wa) continue;
    const w = Math.min(bounds.x + bw, wa.x + wa.width) - Math.max(bounds.x, wa.x);
    const h = Math.min(bounds.y + bh, wa.y + wa.height) - Math.max(bounds.y, wa.y);
    const area = Math.max(0, w) * Math.max(0, h);
    if (area > bestArea) { bestArea = area; best = d; }
  }
  return bestArea > 0 ? best : null;
}

/* 位置落盤：bounds、displayId 與（非桌面尺寸模式的）screenBounds 走同一條路徑 */
function persistWindowBounds() {
  if (!mainWindow || mainWindow.isDestroyed() || !boundsReady) return;
  const bounds = mainWindow.getBounds();
  const disp = screen.getDisplayMatching(bounds);
  const s = loadSettings();
  const patch = { window: { bounds, displayId: String(disp.id) } };
  if (!s.window.desktopSize && !mainWindow.isMaximized() && !mainWindow.isFullScreen()) {
    patch.window.screenBounds = rememberScreenBounds(s, disp, bounds);
  }
  saveSettings(patch);
}

/* ==================================================================
 * 主視窗
 * ================================================================== */
/* 主題：亮色 / 暗色（預設暗色，兼容舊 settings.json） */
function themeBackground(theme) {
  return theme === 'light' ? '#f5f6f8' : '#1a1a1a';
}
function bubbleBackground(theme) {
  return theme === 'light' ? '#ffffff' : '#1f1f1f';
}
function applyTheme(theme) {
  const t = theme === 'light' ? 'light' : 'dark';
  try { nativeTheme.themeSource = t; } catch { /* ignore */ }
  if (mainWindow && !mainWindow.isDestroyed()) {
    try { mainWindow.setBackgroundColor(themeBackground(t)); } catch { /* ignore */ }
    try { mainWindow.webContents.send('app:theme', t); } catch { /* ignore */ }
  }
  if (bubbleWindow && !bubbleWindow.isDestroyed()) {
    try { bubbleWindow.setBackgroundColor(bubbleBackground(t)); } catch { /* ignore */ }
    try { bubbleWindow.webContents.send('bubble:refresh'); } catch { /* ignore */ }
  }
  /* 主題切換會觸發重繪；釘選狀態下補一次嚴格置頂，避免層級被系統重排後下沉。 */
  if (loadSettings().alwaysOnTop) reassertPinnedTopmost();
}

function createMainWindow() {
  const s = loadSettings();
  const savedBounds = s.window.bounds;
  const savedDisplay = s.window.displayId
    ? screen.getAllDisplays().find((d) => String(d.id) === String(s.window.displayId))
    : null;
  /* 螢幕 id 漂移時，改用與上次矩形交集面積最大的螢幕 */
  const restoreDisplay = savedDisplay || displayForBounds(savedBounds) || screen.getPrimaryDisplay();
  const remembered = s.window && s.window.screenBounds
    ? s.window.screenBounds[displayKey(restoreDisplay)]
    : null;
  /* screenBounds 未命中時不可讓 normalize 的預設居中吞掉有效的 window.bounds */
  const hasSavedXY = Boolean(savedBounds)
    && Number.isFinite(savedBounds.x)
    && Number.isFinite(savedBounds.y);
  const b = remembered
    ? normalizeBoundsForDisplay(remembered, restoreDisplay)
    : (hasSavedXY
      ? clampBoundsToWorkArea(savedBounds, restoreDisplay.workArea || restoreDisplay.bounds)
      : defaultBoundsForDisplay(restoreDisplay));

  const opts = {
    width: b.width || 940,
    height: b.height || 740,
    minWidth: 480,
    minHeight: 320,
    frame: false,
    transparent: false,
    backgroundColor: themeBackground(s.appearance && s.appearance.theme),
    hasShadow: true,
    resizable: !s.appearance.locked,
    movable: !s.appearance.locked,
    show: false,
    skipTaskbar: true,
    title: APP_DIALOG_TITLE,
    icon: trayIconPath(),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      spellcheck: false
    }
  };

  if (Number.isFinite(b.x) && Number.isFinite(b.y)) {
    opts.x = b.x;
    opts.y = b.y;
  }

  mainWindow = new BrowserWindow(opts);
  /* 無邊框視窗的可拖曳區域在 Windows 上會被當成標題列，右鍵彈出系統視窗選單
     （最大化／還原／關閉）。日曆不是普通視窗，直接阻止這個選單。 */
  mainWindow.on('system-context-menu', (event) => {
    event.preventDefault();
  });

  /* 釘選狀態下視窗失焦（點擊外部、Alt+Tab）後立即恢復嚴格置頂，
     不改變不透明度，也不依賴下一次滑鼠事件。 */
  mainWindow.on('blur', () => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    /* If focus moved to the toolbar popup, keep it; otherwise collapse it. */
    if (!bubbleWindow || bubbleWindow.isDestroyed() || !bubbleWindow.isFocused()) {
      collapseBubble('main-blur');
    }
    if (modalDepth > 0 || Date.now() < modalTransitionUntil) {
      applyWindowState('blur-modal-hold');
      reassertPinnedTopmost();
      modifierState = { ctrl: false, alt: false };
      return;
    }
    const s = loadSettings();
    const revealMode = normalizeRevealMode(s.appearance && s.appearance.revealMode);
    /* 「永不觸發」且未釘選時，視窗失焦後顯式壓回下層，避免點擊本體後卡在前景。 */
    if (!s.alwaysOnTop && revealMode === 'none') lowerMainWindow();
    reassertPinnedTopmost();
    modifierState = { ctrl: false, alt: false };
  });
  mainWindow.on('focus', () => collapseBubble('main-focus'));
  mainWindow.loadFile(path.join(__dirname, 'src/index.html'));

  mainWindow.once('ready-to-show', () => {
    initializeMainWindowRuntime('ready');
    showMainWindowInactive();
    setTimeout(() => { boundsReady = true; }, 800);
  });

  const remember = () => {
    if (!boundsReady) return;
    clearTimeout(saveTimer);
    saveTimer = setTimeout(persistWindowBounds, 500);
  };

  mainWindow.on('resize', remember);
  mainWindow.on('move', () => {
    if (!boundsReady) return;
    snapToEdges();
    remember();
  });

  // 點擊關閉鈕 → 結束程式（Windows 慣例）
  mainWindow.on('close', () => persistWindowBounds());
  mainWindow.on('closed', () => { mainWindow = null; mainWindowShown = false; });

  /* onCallendar 不進工作列，也不該被 Win+M / 顯示桌面最小化掉 */
  mainWindow.on('minimize', (e) => {
    e.preventDefault();
    setTimeout(() => {
      if (!mainWindow || mainWindow.isDestroyed()) return;
      mainWindow.restore();
      mainWindow.show();
    }, 0);
  });
}

/* 視窗拖到畫面邊緣時自動吸附 */
let snapGuard = false;
/* 独立热键注册：以 actionKey 为键，仅操作目标列 */
/* 熱鍵黑白灰名單與正規化統一由共用策略模組判定，避免字串比對跨檔漂移 */
const hotkeyPolicy = require('./src/shared/hotkey-policy');
const activeActionAccels = new Map();
let activeToggleAccel = '';

/* 清洗既有熱鍵表：走同一套正規化與黑名單剔除，違規列清為空字串 */
function sanitizeHotkeyMap(map) {
  return hotkeyPolicy.sanitizeHotkeyMap(map);
}

/* 收集已確認或被佔用的正規化簽章，供跨列與跨分頁衝突比對 */
function hotkeyTakenSignatures(exceptKey) {
  const signatures = [];
  if (activeToggleAccel && exceptKey !== 'toggle') {
    signatures.push(hotkeyPolicy.signatureOf(activeToggleAccel));
  }
  for (const [key, accel] of activeActionAccels) {
    if (key === exceptKey || !accel) continue;
    signatures.push(hotkeyPolicy.signatureOf(accel));
  }
  const saved = loadSettings();
  [saved.hotkey || {}, saved.hotkeyLocal || {}].forEach((map) => {
    Object.keys(map).forEach((key) => {
      if (key === exceptKey) return;
      const accel = map[key];
      if (typeof accel === 'string' && accel.trim()) {
        signatures.push(hotkeyPolicy.signatureOf(accel));
      }
    });
  });
  return signatures;
}

function registerActionHotkey(actionKey, accel) {
  const previous = activeActionAccels.get(actionKey) || '';
  if (activeActionAccels.has(actionKey)) {
    try { globalShortcut.unregister(previous); } catch { /* 忽略 */ }
    activeActionAccels.delete(actionKey);
  }
  if (!accel) return { ok: true };
  const verdict = hotkeyPolicy.decide(accel);
  if (verdict.decision === 'block') return { ok: false, reason: verdict.errorCode };
  let ok = false;
  try { ok = globalShortcut.register(accel, () => runTrayAction(actionKey)); } catch { ok = false; }
  if (!ok) {
    if (previous) {
      try {
        globalShortcut.register(previous, () => runTrayAction(actionKey));
        activeActionAccels.set(actionKey, previous);
      } catch { /* 忽略 */ }
    }
    return { ok: false, reason: 'ipc_fail' };
  }
  activeActionAccels.set(actionKey, accel);
  return { ok: true };
}
/* 顯示／隱藏熱鍵註冊：失敗時回滾舊值並回報 ipc_fail */
function registerHotkey(accelerator) {
  const previous = activeToggleAccel;
  if (activeToggleAccel) {
    try { globalShortcut.unregister(activeToggleAccel); } catch { /* 忽略 */ }
    activeToggleAccel = '';
  }
  if (!accelerator) return { ok: true };
  const verdict = hotkeyPolicy.decide(accelerator);
  if (verdict.decision === 'block') return { ok: false, reason: verdict.errorCode };
  let ok = false;
  try { ok = globalShortcut.register(accelerator, toggleMainWindow); } catch { ok = false; }
  if (!ok) {
    if (previous) {
      try {
        globalShortcut.register(previous, toggleMainWindow);
        activeToggleAccel = previous;
      } catch { /* 忽略 */ }
    }
    return { ok: false, reason: 'ipc_fail' };
  }
  activeToggleAccel = accelerator;
  return { ok: true };
}
function toggleMainWindow() {
  if (!mainWindow || mainWindow.isDestroyed()) { createMainWindow(); return; }
  if (mainWindow.isVisible() && mainWindow.isFocused() && mainWindow.isAlwaysOnTop()) {
    mainWindow.hide();
  } else {
    showMainWindow(true);
  }
}
/* 拖曳結束後的短冷卻窗：move 尾包事件可能晚到一次，避免落點被二次吸附拉走 */
let snapSettleUntil = 0;
/* Esc 兩段式冷卻：掉釘與下沉共用同一截止時間，避免 hover 立刻把視窗拉回 */
let escSinkCooldownUntil = 0;
let escUnpinnedUntil = 0;
const ESC_COOLDOWN_MS = 900;
function snapToEdges() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  if (snapGuard) return;
  /* 拖曳中或 Esc 冷卻期內不得吸附，避免覆蓋使用者正在拖曳的座標 */
  if (dragActive || Date.now() < snapSettleUntil
    || Date.now() < escSinkCooldownUntil || Date.now() < escUnpinnedUntil) return;
  const s = loadSettings();
  if (s.appearance.snapEdge === false) return;
  const b = mainWindow.getBounds();
  const wa = screen.getDisplayMatching(b).workArea;
  const T = 14;
  let x = b.x;
  let y = b.y;
  if (Math.abs(b.x - wa.x) < T) x = wa.x;
  if (Math.abs(b.x + b.width - (wa.x + wa.width)) < T) x = wa.x + wa.width - b.width;
  if (Math.abs(b.y - wa.y) < T) y = wa.y;
  if (Math.abs(b.y + b.height - (wa.y + wa.height)) < T) y = wa.y + wa.height - b.height;
  if (x !== b.x || y !== b.y) {
    snapGuard = true;
    mainWindow.setBounds({ x, y, width: b.width, height: b.height });
    setTimeout(() => { snapGuard = false; }, 150);
  }
}

function clampBoundsToWorkArea(bounds, workArea) {
  const wa = workArea;
  const width = Math.min(Math.max(Number(bounds.width) || 940, 480), wa.width);
  const height = Math.min(Math.max(Number(bounds.height) || 740, 320), wa.height);
  return {
    x: Math.round(Math.max(wa.x, Math.min(Number(bounds.x) || 0, wa.x + wa.width - width))),
    y: Math.round(Math.max(wa.y, Math.min(Number(bounds.y) || 0, wa.y + wa.height - height))),
    width: Math.round(width),
    height: Math.round(height)
  };
}

function centerOnPrimary() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  const wa = screen.getPrimaryDisplay().workArea;
  const b = mainWindow.getBounds();
  const width = Math.min(b.width, wa.width);
  const height = Math.min(b.height, wa.height);
  mainWindow.setBounds({
    x: Math.round(wa.x + (wa.width - width) / 2),
    y: Math.round(wa.y + (wa.height - height) / 2),
    width,
    height
  });
}

function resetMainWindowPosition() {
  showMainWindow(false);
  centerOnPrimary();
  if (mainWindow && !mainWindow.isDestroyed()) {
    saveSettings({ window: { bounds: mainWindow.getBounds(), displayId: String(screen.getPrimaryDisplay().id) } });
  }
}

/* 釘選/邊緣喚醒統一使用更嚴格的置頂層，避免被普通視窗或 Alt+Tab 切換覆蓋 */
const STRICT_TOPMOST_LEVEL = 'screen-saver';

let tempRaiseTimer = null;
let tempRaised = false;
/* 目前開啟中的模態／次級選單層數；>0 時視窗一律維持不透明 */
let modalDepth = 0;
/* 滑鼠是否停在行事曆視窗內（由渲染端 hover 事件同步） */
let hoverReveal = false;
/* 是否正由邊緣喚醒暫時置頂 */
let edgeActive = false;
let windowState = 'idle';
let lastWindowState = 'idle';
let pointerInside = false;
let pointerInEdge = false;
let edgeBeforeModal = false;
let noneSettleTimer = null;
let mainWindowShown = false;
let modalTransitionUntil = 0;
let modalSettleTimer = null;
let raisedForModal = false;


function broadcastAuthState() {
  const payload = { ...authState };
  [mainWindow, bubbleWindow].forEach((win) => {
    if (!win || win.isDestroyed()) return;
    try { win.webContents.send('auth:state', payload); } catch { /* ignore */ }
  });
}

function setAuthState(phase, patch = {}) {
  authState = { ...authState, ...patch, phase, updatedAt: Date.now() };
  broadcastAuthState();
  return authState;
}

function broadcastCalendarChanged(reason = '') {
  const payload = { reason, at: Date.now() };
  if (mainWindow && !mainWindow.isDestroyed()) {
    try { mainWindow.webContents.send('calendar:changed', payload); } catch { /* ignore */ }
  }
  if (bubbleWindow && !bubbleWindow.isDestroyed()) {
    try { bubbleWindow.webContents.send('bubble:refresh'); } catch { /* ignore */ }
  }
}

function broadcastPin(on) {
  if (mainWindow && !mainWindow.isDestroyed()) {
    try { mainWindow.webContents.send('win:pin-state', Boolean(on)); } catch { /* ignore */ }
  }
}

/* 統一視窗狀態：pinned > modal > edge > tempRaise > hoverReveal > idle
   任何會改動置頂或透明度的入口都只呼叫這裡，避免狀態互相覆蓋。 */
function applyWindowState(_reason) {
  if (!mainWindow || mainWindow.isDestroyed()) return windowState;
  /* Modal 開啟時優先於降層、失焦、滑鼠移出與邊緣喚醒收斂，避免設定面板被壓回底層 */
  if (modalDepth > 0) {
    mainWindow.setAlwaysOnTop(true, STRICT_TOPMOST_LEVEL);
    mainWindow.setOpacity(1);
    windowState = 'modal';
    lastWindowState = 'modal';
    return windowState;
  }
  const s = loadSettings();
  const revealMode = normalizeRevealMode(s.appearance && s.appearance.revealMode);
  /* 「永不觸發」模式先清掉所有 hover / 邊緣喚醒狀態，避免殘留不透明或臨時置頂。 */
  if (revealMode !== 'hover') {
    hoverReveal = false;
    pointerInEdge = false;
    edgeActive = false;
    clearTimeout(edgeRestoreTimer);
    edgeRestoreTimer = null;
  }
  const baseOpacity = s.alwaysOnTop || s.appearance.neverTransparent
    ? 1
    : Math.max(0.2, Math.min(1, Number(s.appearance.opacity) || 0.9));

  let next = 'idle';
  if (s.alwaysOnTop) next = 'pinned';
  else if (edgeActive) next = 'edge';
  else if (tempRaised) next = 'tempRaise';
  else if (hoverReveal) next = 'hoverReveal';

  /* modal 與 hoverReveal 也屬於前台狀態；退出時必須走下面的下沉分支，
     否則關閉設定面板或取消釘選後，視窗會停留在前景而不下沉。 */
  const wasTopmost = lastWindowState === 'pinned'
    || lastWindowState === 'edge'
    || lastWindowState === 'tempRaise'
    || lastWindowState === 'modal'
    || lastWindowState === 'hoverReveal';
  const isTopmost = next === 'pinned'
    || next === 'edge' || next === 'tempRaise';

  if (isTopmost) {
    mainWindow.setAlwaysOnTop(true, STRICT_TOPMOST_LEVEL);
    mainWindow.setOpacity(1);
  } else {
    mainWindow.setAlwaysOnTop(false, STRICT_TOPMOST_LEVEL);
    mainWindow.setOpacity(next === 'hoverReveal' ? 1 : baseOpacity);
    /* 從置頂狀態退回一般層級時，顯式把視窗壓回下層；
       hover 維持且游標仍在窗內時例外，避免設定面板關閉造成誤下沉 */
    if (wasTopmost && !(next === 'hoverReveal' && (pointerInside || pointerInEdge))) lowerMainWindow();
  }
  windowState = next;
  lastWindowState = next;
  return next;
}

/* 將視窗限制在目前螢幕 workArea 內，避免啟動時沿用舊顯示器座標 */
function syncMainWindowWorkArea() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  if (mainWindow.isMaximized() || mainWindow.isFullScreen()) return;
  /* 拖曳中或 Esc 冷卻期內不得改寫座標，避免啟動/切屏校正踩掉拖曳結果 */
  if (dragActive || Date.now() < snapSettleUntil
    || Date.now() < escSinkCooldownUntil || Date.now() < escUnpinnedUntil) return;
  const b = mainWindow.getBounds();
  const disp = screen.getDisplayMatching(b);
  const wa = (disp && (disp.workArea || disp.bounds)) || screen.getPrimaryDisplay().workArea;
  if (!wa) return;
  const next = clampBoundsToWorkArea(b, wa);
  if (next.x !== b.x || next.y !== b.y || next.width !== b.width || next.height !== b.height) {
    mainWindow.setBounds(next);
    /* 座標被修正時一併更新該螢幕的記憶，避免下次仍從舊座標算起 */
    if (!loadSettings().window.desktopSize) {
      saveSettings({
        window: {
          bounds: next,
          displayId: String(disp.id),
          screenBounds: rememberScreenBounds(null, disp, next)
        }
      });
    }
  }
}

/* 啟動時顯式跑一遍完整狀態機，確保與手動置頂一次後的視窗層級、透明度和邊緣輪詢一致 */
function initializeMainWindowRuntime(_reason = 'startup') {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  syncMainWindowWorkArea();
  startEdgeRevealPolling();
  if (loadSettings().alwaysOnTop) {
    mainWindow.setOpacity(1);
    reassertPinnedTopmost();
  }
}

function showMainWindow(raise = false) {
  clearNoneSettle();
  if (!mainWindow) createMainWindow();
  if (mainWindow.isMinimized()) mainWindow.restore();
  const s = loadSettings();
  /* Pinned: apply opacity before show() to avoid a flash. */
  if (s.alwaysOnTop) mainWindow.setOpacity(1);
  mainWindow.show();
  mainWindow.focus();
  mainWindowShown = true;
  /* 釘選＝常駐最上層且永遠不透明；未釘選＝一般層級，只有一次性置頂會短暫上浮。 */
  if (s.alwaysOnTop) {
    applyWindowState('show-pinned');
    broadcastPin(true);
    return;
  }
  if (raise) {
    tempRaised = true;
    applyWindowState('show-raise');
    clearTimeout(tempRaiseTimer);
    tempRaiseTimer = setTimeout(() => {
      if (!mainWindow || mainWindow.isDestroyed() || !tempRaised) return;
      tempRaised = false;
      applyWindowState('raise-timeout');
      broadcastPin(Boolean(loadSettings().alwaysOnTop));
    }, 6000);
  } else {
    applyWindowState('show-idle');
    broadcastPin(false);
  }
}

/* 冷啟動：托盤已建立後立即顯示主視窗，但不搶目前焦點 */
function showMainWindowInactive() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  if (mainWindowShown && mainWindow.isVisible()) return;
  clearNoneSettle();
  if (mainWindow.isMinimized()) mainWindow.restore();
  const s = loadSettings();
  /* Pinned: apply opacity before showInactive(); applyWindowState() runs once. */
  if (s.alwaysOnTop) mainWindow.setOpacity(1);
  mainWindow.showInactive();
  mainWindowShown = true;
  /* Cold start applies idle only; do not force HWND_BOTTOM,
     otherwise the window can sit behind the desktop and look tray-only. */
  applyWindowState('startup-inactive');
  if (s.alwaysOnTop) reassertPinnedTopmost();
  broadcastPin(Boolean(s.alwaysOnTop));
}

function toggleMainWindow() {
  if (mainWindow && !mainWindow.isDestroyed() && mainWindow.isVisible() && mainWindow.isFocused()) {
    mainWindow.hide();
  } else {
    showMainWindow(true);
  }
}

/* ==================================================================
 * 托盤圖示
 * ================================================================== */
function trayIconPath() {
  return path.join(__dirname, 'src', 'assets', 'tray.png');
}

function createTray() {
  const s = loadSettings();
  if (!s.tray.enabled) {
    globalShortcut.unregisterAll();
    activeToggleAccel = '';
    activeActionAccels.clear();
    Object.keys(s.hotkey || {}).forEach((actionKey) => {
      const acc = s.hotkey[actionKey];
      if (!acc) return;
      if (actionKey === 'toggle') registerHotkey(acc);
      else registerActionHotkey(actionKey, acc);
    });
    if (tray) { tray.destroy(); tray = null; }
    return;
  }
  if (tray) return;

  let img = nativeImage.createFromPath(trayIconPath());
  if (img.isEmpty()) img = nativeImage.createEmpty();

  tray = new Tray(img);
  tray.setToolTip(mainT('appName'));

  const behaviors = Object.assign({
    click: 'bubble',
    dblclick: 'raiseOnce',
    rightClick: 'menu',
    ctrlClick: 'pin',
    ctrlRightClick: 'menu',
    hover: 'bubble'
  }, s.tray.behaviors || {});

  /* 單擊與雙擊會連續觸發，延遲一點等雙擊判定，避免「點兩下變成兩次單擊」 */
  let clickTimer = null;
  tray.on('click', (e) => {
    const ctrl = Boolean(e && e.ctrlKey);
    const action = ctrl ? behaviors.ctrlClick : behaviors.click;
    if (clickTimer) { clearTimeout(clickTimer); clickTimer = null; }
    clickTimer = setTimeout(() => { clickTimer = null; runTrayAction(action); }, 230);
  });
  tray.on('double-click', () => {
    if (clickTimer) { clearTimeout(clickTimer); clickTimer = null; }
    runTrayAction(behaviors.dblclick);
  });
  tray.on('right-click', (e) => {
    const ctrl = Boolean(e && e.ctrlKey);
    runTrayAction(ctrl ? behaviors.ctrlRightClick : behaviors.rightClick);
  });
  tray.on('mouse-enter', () => {
    if (behaviors.hover === 'none') return;
    cancelHideBubble();
    /* 移入是「顯示」，不是「切換」，否則游標來回移動會讓氣泡一閃一閃 */
    if (behaviors.hover === 'bubble') showBubble();
    else runTrayAction(behaviors.hover);
  });
}

/* 托盤動作：顯示並一次性置頂 / 置頂視窗 / 新增事件 / 讀剪貼簿 / 氣泡 / 搜尋 / 設定 / 選單 */
function runTrayAction(action) {
  switch (action) {
    case 'raiseOnce': {
      const pinned = Boolean(loadSettings().alwaysOnTop);
      if (pinned || tempRaised) {
        /* 下沉：先清掉暫時置頂與邊緣喚醒旗標，再把視窗壓到最下層 */
        tempRaised = false;
        clearTimeout(tempRaiseTimer);
        hoverReveal = false;
        pointerInside = false;
        pointerInEdge = false;
        edgeActive = false;
        edgeTriggered = false;
        edgeHoverAt = 0;
        setAlwaysOnTop(false);
        if (mainWindow && !mainWindow.isDestroyed()) lowerMainWindow();
      } else {
        showMainWindow(true);
      }
      break;
    }
    case 'pin':
      showMainWindow(false);
      setAlwaysOnTop(!Boolean(loadSettings().alwaysOnTop));
      break;
    case 'newEvent':
      sendToRenderer('open-new-event');
      break;
    case 'importClipboard':
      sendToRenderer('open-import');
      break;
    case 'bubble':
      toggleBubble();
      break;
    case 'search':
      sendToRenderer('focus-search');
      break;
    case 'settings':
      sendToRenderer('open-settings');
      break;
    case 'menu':
      if (tray && !tray.isDestroyed()) tray.popUpContextMenu(buildTrayMenu());
      break;
    default:
      break;
  }
}

function buildTrayMenu() {
  const onTop = Boolean(loadSettings().alwaysOnTop);
  return Menu.buildFromTemplate([
    { label: mainT('showCalendar'), click: () => showMainWindow(false) },
    { label: mainT('resetWindowPosition'), click: () => resetMainWindowPosition() },
    { label: onTop ? mainT('unpinCalendar') : mainT('pinCalendar'), click: () => setAlwaysOnTop(!onTop) },
    { label: mainT('raiseOnce'), click: () => showMainWindow(true) },
    { type: 'separator' },
    { label: mainT('newEvent'), click: () => sendToRenderer('open-new-event') },
    { label: mainT('importClipboard'), click: () => sendToRenderer('open-import') },
    { type: 'separator' },
    { label: mainT('settings'), click: () => sendToRenderer('open-settings') },
    { label: mainT('quit'), click: () => app.quit() }
  ]);
}

function sendToRenderer(channel) {
  if (!mainWindow) createMainWindow();
  showMainWindow(true);
  const send = () => {
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send(channel);
  };
  if (mainWindow.webContents.isLoading()) mainWindow.webContents.once('did-finish-load', send);
  else send();
}

/* 把主視窗壓到所有視窗的最下層（Windows：SetWindowPos HWND_BOTTOM） */
function lowerMainWindow() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  /* modal 開啟時不得被任何滑鼠/失焦路徑壓回底層 */
  if (modalDepth > 0) return;
  try { mainWindow.setAlwaysOnTop(false, 'floating'); } catch { /* ignore */ }
  try {
    const buf = mainWindow.getNativeWindowHandle();
    const hwnd = buf.length >= 8 ? buf.readBigUInt64LE(0) : BigInt(buf.readUInt32LE(0));
    /* SWP_NOSIZE 0x1 | SWP_NOMOVE 0x2 | SWP_NOACTIVATE 0x10 = 0x13 */
    const ps = "Add-Type -Name U -Namespace W -MemberDefinition "
      + "'[DllImport(\"user32.dll\")] public static extern bool SetWindowPos(IntPtr h, IntPtr a, int x, int y, int cx, int cy, uint f);'; "
      + "[W.U]::SetWindowPos([IntPtr]" + hwnd + ", [IntPtr]1, 0, 0, 0, 0, 0x13) | Out-Null";
    execFile('powershell', ['-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-Command', ps], { windowsHide: true }, () => {});
  } catch { /* ignore */ }
}

function clearNoneSettle() {
  if (noneSettleTimer) {
    clearTimeout(noneSettleTimer);
    noneSettleTimer = null;
  }
}

function clearModalSettle() {
  if (modalSettleTimer) {
    clearTimeout(modalSettleTimer);
    modalSettleTimer = null;
  }
}

/* modal 關閉完成後的統一退場：none 模式未釘選時直接回到底層 */
function settleNoneModeAfterModal() {
  const s = loadSettings();
  if (modalDepth > 0 || s.alwaysOnTop
      || normalizeRevealMode(s.appearance && s.appearance.revealMode) !== 'none') return;
  pointerInside = false;
  pointerInEdge = false;
  hoverReveal = false;
  edgeActive = false;
  edgeTriggered = false;
  edgeHoverAt = 0;
  tempRaised = false;
  clearTimeout(tempRaiseTimer);
  clearTimeout(edgeRestoreTimer);
  applyWindowState('modal-close-settle');
  lowerMainWindow();
}

/* none 模式的唯一降層出口：只在下一次事件迴圈確認指標確實於窗外時執行一次 */
function settleNoneMode(reason = 'none-settle') {
  clearNoneSettle();
  if (!mainWindow || mainWindow.isDestroyed()) return;
  const s = loadSettings();
  if (s.alwaysOnTop || modalDepth > 0 || Date.now() < modalTransitionUntil
      || normalizeRevealMode(s.appearance && s.appearance.revealMode) !== 'none') return;
  const b = mainWindow.getBounds();
  const c = screen.getCursorScreenPoint();
  const inside = c.x >= b.x && c.x <= b.x + b.width
    && c.y >= b.y && c.y <= b.y + b.height;
  if (inside) return;
  pointerInside = false;
  pointerInEdge = false;
  hoverReveal = false;
  edgeActive = false;
  edgeTriggered = false;
  edgeHoverAt = 0;
  tempRaised = false;
  clearTimeout(tempRaiseTimer);
  clearTimeout(edgeRestoreTimer);
  applyWindowState(reason);
  lowerMainWindow();
}

function scheduleNoneSettle(reason = 'none-settle') {
  if (noneSettleTimer) return;
  noneSettleTimer = setTimeout(() => {
    noneSettleTimer = null;
    settleNoneMode(reason);
  }, 260);
}

function setAlwaysOnTop(flag) {
  clearNoneSettle();
  /* 釘選＝視窗提到最上層並保持，且一律不透明；取消釘選＝回到一般層級，
     但仍不進工作列、也不會被 Win+M 收掉（見 createMainWindow 的 minimize 處理）。
     取消釘選不改動視窗位置，避免使用者找不到視窗。 */
  saveSettings({ alwaysOnTop: Boolean(flag) });
  /* Toolbar pin or tray pin toggle collapses the toolbar popup. */
  collapseBubble('pin-toggle');
  /* 只有釘選時才重置暫時置頂來源；取消釘選保留 edge/tempRaise，交由狀態機收斂 */
  if (flag) {
    tempRaised = false;
    edgeActive = false;
    clearTimeout(tempRaiseTimer);
    clearTimeout(edgeRestoreTimer);
  }
  applyWindowState('pin-change');
  broadcastPin(Boolean(flag));
  return Boolean(flag);
}

/* 子面板開啟、失焦或焦點切換後，若仍處於釘選狀態，再補一次嚴格置頂。 */
function reassertPinnedTopmost() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  if (!loadSettings().alwaysOnTop) return;
  try {
    mainWindow.setAlwaysOnTop(true, STRICT_TOPMOST_LEVEL);
    mainWindow.moveTop();
  } catch { /* ignore */ }
}

/* ==================================================================
 * 今日行程氣泡
 * ================================================================== */
function createBubbleWindow() {
  if (bubbleWindow && !bubbleWindow.isDestroyed()) return bubbleWindow;

  bubbleWindow = new BrowserWindow({
    width: 420,
    height: 470,
    frame: false,
    transparent: false,
    backgroundColor: bubbleBackground(loadSettings().appearance && loadSettings().appearance.theme),
    resizable: false,
    movable: false,
    show: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    hasShadow: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false
    }
  });

  bubbleWindow.loadFile(path.join(__dirname, 'src/bubble.html'));
  bubbleWindow.setAlwaysOnTop(true, 'floating');
  /* Collapse toolbar popup on blur/hide and reset hover/open state. */
  bubbleWindow.on('blur', () => collapseBubble('bubble-blur'));
  bubbleWindow.on('hide', resetBubbleState);
  bubbleWindow.on('closed', () => {
    bubbleWindow = null;
    resetBubbleState();
  });
  return bubbleWindow;
}

function showBubble() {
  const win = createBubbleWindow();
  bubbleOpen = true;
  bubbleHovering = false;
  cancelHideBubble();
  const s = loadSettings();

  let anchor = null;
  try { if (tray) anchor = tray.getBounds(); } catch { anchor = null; }
  if (!anchor || (!anchor.width && !anchor.height)) {
    const wa = screen.getPrimaryDisplay().workArea;
    anchor = { x: wa.x + wa.width - 120, y: wa.y + wa.height - 60, width: 40, height: 40 };
  }

  const disp = screen.getDisplayMatching(anchor);
  const wa = disp.workArea;
  const { width: w, height: h } = win.getBounds();

  let x = Math.round(anchor.x + anchor.width / 2 - w / 2);
  /* 與圖示保留 2px 重疊當作「橋接」，滑鼠移過去不會中途觸發 mouseout */
  let y = Math.round(anchor.y - h + 2);

  x = Math.max(wa.x + 6, Math.min(x, wa.x + wa.width - w - 6));
  if (y < wa.y + 6) y = Math.min(wa.y + 6, anchor.y + anchor.height - 2);

  win.setBounds({ x, y, width: w, height: h });
  /* 今日行程氣泡是獨立提示窗，不受行事曆透明度設定影響 */
  win.setOpacity(1);
  win.showInactive();
  win.webContents.send('bubble:refresh');
}

let bubbleHideTimer = null;

function scheduleHideBubble(delay = 600) {
  clearTimeout(bubbleHideTimer);
  bubbleHideTimer = setTimeout(() => {
    if (!bubbleWindow || bubbleWindow.isDestroyed() || !bubbleWindow.isVisible()) return;
    /* 游標若仍在氣泡內（含邊緣 8px 容差），就不關閉，繼續等 */
    try {
      const b = bubbleWindow.getBounds();
      const p = screen.getCursorScreenPoint();
      const inside = p.x >= b.x - 8 && p.x <= b.x + b.width + 8
        && p.y >= b.y - 8 && p.y <= b.y + b.height + 8;
      if (inside) { scheduleHideBubble(400); return; }
      /* 游標還在托盤圖示上也不要關 */
      try {
        const tb = tray && !tray.isDestroyed() ? tray.getBounds() : null;
        if (tb && p.x >= tb.x - 4 && p.x <= tb.x + tb.width + 4
          && p.y >= tb.y - 4 && p.y <= tb.y + tb.height + 4) {
          scheduleHideBubble(400);
          return;
        }
      } catch { /* ignore */ }
    } catch { /* ignore */ }
    hideBubble();
  }, delay);
}

function cancelHideBubble() {
  clearTimeout(bubbleHideTimer);
  bubbleHideTimer = null;
}

function resetBubbleState() {
  bubbleOpen = false;
  bubbleHovering = false;
  cancelHideBubble();
}

function hideBubble(reason = 'hide') {
  resetBubbleState();
  if (bubbleWindow && !bubbleWindow.isDestroyed()) {
    try { bubbleWindow.webContents.send('bubble:collapsed', { reason }); } catch { /* ignore */ }
    if (bubbleWindow.isVisible()) bubbleWindow.hide();
  }
}

function collapseBubble(reason = 'collapse') {
  hideBubble(reason);
}

function toggleBubble() {
  if (bubbleWindow && !bubbleWindow.isDestroyed() && (bubbleOpen || bubbleWindow.isVisible())) hideBubble('toggle');
  else showBubble();
}

/* ==================================================================
 * 邊緣喚醒：全域滑鼠輪詢
 * Electron 沒有全域 mousemove 事件，只能定時讀取游標座標。
 * 只有「視窗貼齊該邊緣／角落 + 游標進入觸發距離 + 方位有勾選」才生效。
 * ================================================================== */
let edgePollTimer = null;
let edgeHoverAt = 0;
let edgeCueOn = false;
let edgeCueZone = '';
let edgeCueSize = 0;
let edgeTriggered = false;
let edgeRestoreTimer = null;
/* 主進程維護的修飾鍵狀態：由主視窗 keydown/keyup/mousemove 同步，供邊緣輪詢判定 */
let modifierState = { ctrl: false, alt: false };
/* Pause edge reveal while dragging an event to avoid Ctrl conflicts. */
let dragActive = false;

function edgeZonesOf(a) {
  const valid = ['nw', 'n', 'ne', 'w', 'e', 'sw', 's', 'se'];
  if (Array.isArray(a.edgeZones) && a.edgeZones.length) {
    return a.edgeZones.filter((z) => valid.includes(z));
  }
  return a.edgeZone && a.edgeZone !== 'c' ? [a.edgeZone] : [];
}

function edgeZoneEdges(zone) {
  return {
    nw: ['n', 'w'], n: ['n'], ne: ['n', 'e'],
    w: ['w'], e: ['e'], sw: ['s', 'w'], s: ['s'], se: ['s', 'e']
  }[zone] || [];
}

function edgeHitZones(cursor, b, wa, size, zones) {
  const inside = cursor.x >= wa.x && cursor.x <= wa.x + wa.width
    && cursor.y >= wa.y && cursor.y <= wa.y + wa.height;
  if (!inside) return [];
  const near = {
    n: cursor.y <= wa.y + size,
    s: cursor.y >= wa.y + wa.height - size,
    w: cursor.x <= wa.x + size,
    e: cursor.x >= wa.x + wa.width - size
  };
  const stick = {
    n: Math.abs(b.y - wa.y) <= 24,
    s: Math.abs(b.y + b.height - (wa.y + wa.height)) <= 24,
    w: Math.abs(b.x - wa.x) <= 24,
    e: Math.abs(b.x + b.width - (wa.x + wa.width)) <= 24
  };
  return zones.filter((z) => edgeZoneEdges(z).every((e) => near[e] && stick[e]));
}

function setEdgeCue(on, zone) {
  const nextOn = Boolean(on);
  const nextZone = nextOn ? (zone || '') : '';
  const nextSize = Math.max(4, Math.min(24, Number(loadSettings().appearance.edgeTriggerSize) || 8));
  if (edgeCueOn === nextOn && edgeCueZone === nextZone && edgeCueSize === nextSize) return;
  edgeCueOn = nextOn;
  edgeCueZone = nextZone;
  edgeCueSize = nextSize;
  if (mainWindow && !mainWindow.isDestroyed()) {
    try {
      mainWindow.webContents.send('edge:cue', { on: nextOn, zone: nextZone, size: nextSize });
    } catch { /* ignore */ }
  }
}

function revealFromEdge() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  clearNoneSettle();
  const s = loadSettings();
  if (normalizeRevealMode(s.appearance && s.appearance.revealMode) !== 'hover') return;
  if (mainWindow.isMinimized()) mainWindow.restore();
  if (!mainWindow.isVisible()) mainWindow.showInactive();
  edgeActive = true;
  clearTimeout(edgeRestoreTimer);
  applyWindowState('edge-reveal');
  try { mainWindow.moveTop(); } catch { /* ignore */ }
}

function restoreAfterEdge() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  if (modalDepth > 0 || Date.now() < modalTransitionUntil) {
    applyWindowState('edge-modal-hold');
    return;
  }
  const b = mainWindow.getBounds();
  const c = screen.getCursorScreenPoint();
  const inside = c.x >= b.x && c.x <= b.x + b.width
    && c.y >= b.y && c.y <= b.y + b.height;
  const s = loadSettings();
  const revealMode = normalizeRevealMode(s.appearance && s.appearance.revealMode);
  /* 延遲到期時若游標已回到行事曆內，且仍是 hover 模式，繼續維持 edge 臨時置頂 */
  if (inside && revealMode === 'hover' && !tempRaised && !s.alwaysOnTop && modalDepth === 0) {
    edgeActive = true;
    applyWindowState('edge-hold');
    return;
  }
  edgeActive = false;
  edgeTriggered = false;
  clearTimeout(edgeRestoreTimer);
  edgeRestoreTimer = null;
  applyWindowState('edge-restore');
}

/* 邊緣喚醒被停用、跨螢幕或顯示器切換時，立即退出臨時置頂狀態 */
function resetEdgeState(reason) {
  edgeHoverAt = 0;
  edgeTriggered = false;
  if (!edgeActive) return;
  edgeActive = false;
  clearTimeout(edgeRestoreTimer);
  applyWindowState(reason);
}

function edgeRevealTick() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  if (dragActive) {
    setEdgeCue(false);
    pointerInEdge = false;
    edgeHoverAt = 0;
    return;
  }
  const s = loadSettings();
  const a = s.appearance || {};
  const triggerMode = normalizeRevealMode(a.revealMode);
  const required = a.revealMods || {};
  const requireCtrl = Boolean(required.ctrl);
  const requireAlt = Boolean(required.alt);
  const ctrlHeld = Boolean(modifierState.ctrl);
  const altHeld = Boolean(modifierState.alt);
  const modsOk = (!requireCtrl || ctrlHeld) && (!requireAlt || altHeld);
  const b = mainWindow.getBounds();
  const cursor = screen.getCursorScreenPoint();
  const insideWindow = cursor.x >= b.x && cursor.x <= b.x + b.width
    && cursor.y >= b.y && cursor.y <= b.y + b.height;

  if (insideWindow !== pointerInside) {
    pointerInside = insideWindow;
    if (insideWindow && triggerMode === 'hover' && modsOk && !s.alwaysOnTop
        && modalDepth === 0 && !tempRaised) {
      hoverReveal = true;
      applyWindowState('pointer-inside');
    } else if (!insideWindow && !edgeActive && !tempRaised && !s.alwaysOnTop
        && Date.now() >= modalTransitionUntil) {
      hoverReveal = false;
      applyWindowState(modalDepth > 0 ? 'pointer-modal-hold' : 'pointer-leave');
    }
  }

  /* 只有「滑鼠移入」模式允許邊緣喚醒；永不觸發模式直接清空喚醒狀態。 */
  if (triggerMode !== 'hover') {
    setEdgeCue(false);
    pointerInEdge = false;
    edgeHoverAt = 0;
    const wasRevealed = edgeActive || hoverReveal;
    edgeActive = false;
    hoverReveal = false;
    clearTimeout(edgeRestoreTimer);
    edgeRestoreTimer = null;
    if (wasRevealed) applyWindowState('edge-mode-disabled');
    return;
  }

  const zones = edgeZonesOf(a);
  const rawSize = Number(a.edgeTriggerSize) || 0;
  /* 提示帶與命中帶固定在 4~24px，避免設定值與實際熱區不一致。 */
  const size = rawSize > 0 ? Math.max(4, Math.min(24, rawSize)) : 0;
  if (!zones.length || size <= 0) {
    setEdgeCue(false);
    resetEdgeState('edge-disabled');
    return;
  }
  const disp = screen.getDisplayMatching(b);
  const cursorDisp = screen.getDisplayNearestPoint(cursor);
  if (!disp || !cursorDisp || String(disp.id) !== String(cursorDisp.id)) {
    setEdgeCue(false);
    pointerInEdge = false;
    resetEdgeState('edge-display-change');
    return;
  }
  const wa = disp.workArea || disp.bounds;
  const spans = screen.getAllDisplays().some((x) => String(x.id) !== String(disp.id)
    && b.x < x.bounds.x + x.bounds.width && b.x + b.width > x.bounds.x
    && b.y < x.bounds.y + x.bounds.height && b.y + b.height > x.bounds.y);
  if (spans) {
    setEdgeCue(false);
    pointerInEdge = false;
    resetEdgeState('edge-span');
    return;
  }
  const hit = edgeHitZones(cursor, b, wa, size, zones);
  pointerInEdge = hit.length > 0;
  if (!hit.length) {
    setEdgeCue(false);
    pointerInEdge = false;
    edgeHoverAt = 0;
    /* 游標離開邊緣帶，但只要還在行事曆視窗內，就維持 edge 臨時置頂 */
    if (insideWindow && edgeActive) {
      clearTimeout(edgeRestoreTimer);
      edgeRestoreTimer = null;
      return;
    }
    if (edgeTriggered || edgeActive) {
      edgeTriggered = false;
      edgeActive = false;
      clearTimeout(edgeRestoreTimer);
      edgeRestoreTimer = setTimeout(restoreAfterEdge, 280);
    }
    return;
  }
  /* 命中熱區但修飾鍵條件未滿足：只收起提示，不喚醒。 */
  if (!modsOk) {
    setEdgeCue(false);
    pointerInEdge = false;
    edgeHoverAt = 0;
    if (process.env.DESKCAL_DEBUG_EDGE === '1') {
      console.log('[edge] modifier blocked', {
        triggerMode, requireCtrl, requireAlt, ctrlHeld, altHeld, zone: hit[0]
      });
    }
    return;
  }
  if (!edgeHoverAt) edgeHoverAt = Date.now();
  setEdgeCue(true, hit[0]);
  const dwell = Math.max(0, Number(a.edgeDwellMs) || 0);
  if (process.env.DESKCAL_DEBUG_EDGE === '1') {
    console.log('[edge] hit', {
      triggerMode, requireCtrl, requireAlt, ctrlHeld, altHeld,
      zones: zones.length, size, zone: hit[0], dwell,
      waited: Date.now() - edgeHoverAt, edgeActive
    });
  }
  if (!edgeTriggered && Date.now() - edgeHoverAt >= dwell) {
    edgeTriggered = true;
    revealFromEdge();
  }
}

function startEdgeRevealPolling() {
  if (edgePollTimer) return;
  edgePollTimer = setInterval(edgeRevealTick, 80);
}

/* ==================================================================
 * 透明度動畫
 * ================================================================== */
function animateOpacity(target) {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  clearInterval(opacityTimer);
  const from = mainWindow.getOpacity();
  const to = Math.max(0.2, Math.min(1, target));
  if (Math.abs(to - from) < 0.01) { mainWindow.setOpacity(to); return; }
  const steps = 8;
  let i = 0;
  opacityTimer = setInterval(() => {
    if (!mainWindow || mainWindow.isDestroyed()) { clearInterval(opacityTimer); return; }
    i++;
    mainWindow.setOpacity(from + ((to - from) * i) / steps);
    if (i >= steps) clearInterval(opacityTimer);
  }, 16);
}

/* ==================================================================
 * 全域熱鍵
 * ================================================================== */
/* ==================================================================
 * Google OAuth
 * ================================================================== */
function base64url(buf) {
  return Buffer.from(buf).toString('base64')
    .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function readToken() {
  try { return JSON.parse(fs.readFileSync(tokenPath(), 'utf8')); } catch { return null; }
}

function writeToken(token) {
  fs.mkdirSync(path.dirname(tokenPath()), { recursive: true });
  fs.writeFileSync(tokenPath(), JSON.stringify(token, null, 2), 'utf8');
}

const GOOGLE_HTTP_TIMEOUT_MS = 20_000;
async function googleFetch(url, options = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), GOOGLE_HTTP_TIMEOUT_MS);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } catch (err) {
    if (err && err.name === 'AbortError') {
      throw new Error('Google 請求逾時，請檢查網路後重試');
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

async function exchangeCode(code, verifier, redirectUri) {
  const s = loadSettings();
  const clientId = resolveGoogleClientId(s);
  const clientSecret = resolveGoogleClientSecret(s);
  if (!clientId) throw new Error('尚未設定 OAuth Client ID');
  if (!verifier) throw new Error('缺少 PKCE code_verifier');
  const body = new URLSearchParams({
    client_id: clientId,
    code,
    code_verifier: verifier,
    redirect_uri: redirectUri,
    grant_type: 'authorization_code'
  });
  /* 桌面端優先使用 PKCE；只有使用者填入 OAuth 用戶端密碼時才附帶 */
  if (clientSecret) body.set('client_secret', clientSecret);

  const res = await googleFetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const msg = String(data.error_description || data.error || '');
    if (/client_secret is missing/i.test(msg)) {
      throw new Error('Google 要求 OAuth 用戶端密碼：請在設定中填入對應的 OAuth 用戶端密碼後重試');
    }
    throw new Error(msg || '權杖交換失敗');
  }

  return {
    access_token: data.access_token,
    refresh_token: data.refresh_token,
    expires_at: Date.now() + (data.expires_in || 3600) * 1000,
    scope: data.scope || ''
  };
}

function normalizeEmail(value) {
  return String(value || '').trim().toLowerCase();
}

async function fetchUserProfile(accessToken) {
  const res = await googleFetch('https://www.googleapis.com/oauth2/v3/userinfo', {
    headers: { Authorization: 'Bearer ' + accessToken }
  });
  const j = await res.json().catch(() => ({}));
  if (!res.ok) {
    const msg = String(j.error_description || j.error || '');
    throw new Error(msg || `Google 帳號驗證失敗（HTTP ${res.status}）`);
  }
  const profile = {
    email: normalizeEmail(j.email),
    sub: String(j.sub || '').trim(),
    name: String(j.name || '').trim()
  };
  if (!profile.email && !profile.sub) throw new Error('Google 帳號驗證失敗：未取得帳號識別');
  return profile;
}

function connectGoogle() {
  if (authInFlight) return authInFlight;

  const s = loadSettings();
  const clientId = resolveGoogleClientId(s);
  if (!clientId) {
    const message = '尚未設定有效的 OAuth 用戶端 ID（需為 xxx.apps.googleusercontent.com）';
    setAuthState('failed', { error: message, startedAt: Date.now(), finishedAt: Date.now() });
    return Promise.reject(new Error(message));
  }

  setAuthState('authorizing', { error: '', startedAt: Date.now(), finishedAt: 0 });

  let current = null;
  current = new Promise((resolve, reject) => {
    const verifier = base64url(crypto.randomBytes(48));
    const challenge = base64url(crypto.createHash('sha256').update(verifier).digest());
    const state = base64url(crypto.randomBytes(24));

    let settled = false;
    let timer = null;
    let server = null;

    const finish = (err, value, phase) => {
      if (settled) return;
      settled = true;
      if (authInFlight === current) authInFlight = null;
      clearTimeout(timer);
      try { if (server) server.close(); } catch { /* ignore */ }
      if (err) {
        const fallbackPhase = /逾時|timed out/i.test(String(err.message || err)) ? 'timeout' : 'failed';
        setAuthState(phase || fallbackPhase, { error: String(err.message || err), finishedAt: Date.now() });
        reject(err);
      } else {
        setAuthState('validated', { error: '', finishedAt: Date.now() });
        resolve(value);
      }
    };

    server = http.createServer(async (req, res) => {
      const url = new URL(req.url, 'http://127.0.0.1');
      if (url.pathname !== '/') { res.writeHead(404); res.end(); return; }

      const page = (title, body) => `<!doctype html><meta charset="utf-8"><title>${title}</title>
        <body style="font-family:'Microsoft JhengHei',-apple-system,sans-serif;background:#1a1a1a;color:#d8d8d8;
                     display:flex;align-items:center;justify-content:center;height:100vh;margin:0">
          <div style="text-align:center">
            <h2 style="font-weight:500">${title}</h2>
            <p style="color:#8a8a8a">${body}</p>
          </div>
        </body>`;

      const err = url.searchParams.get('error');
      if (err) {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(page('授權未完成', '可以關閉此頁面，回到行事曆視窗重試。'));
        finish(new Error('授權被取消：' + err), null, err === 'access_denied' ? 'cancelled' : 'failed');
        return;
      }

      const returnedState = url.searchParams.get('state');
      if (!returnedState || returnedState !== state) {
        res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('invalid state');
        finish(new Error('授權狀態驗證失敗，請重試'), null, 'failed');
        return;
      }

      const code = url.searchParams.get('code');
      if (!code) {
        res.writeHead(400, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(page('授權失敗', '缺少授權碼，請回到行事曆視窗重試。'));
        finish(new Error('授權回應缺少 code，請重試'), null, 'failed');
        return;
      }

      try {
        setAuthState('exchanging', { error: '' });
        const token = await exchangeCode(code, verifier, `http://127.0.0.1:${server.address().port}`);
        setAuthState('validating', { error: '' });
        const profile = await fetchUserProfile(token.access_token);
        const list = readAccounts();
        const exist = list.find((a) => {
          const aEmail = normalizeEmail(a.email);
          const aId = String(a.accountId || '').trim();
          return (profile.email && aEmail === profile.email)
            || (profile.sub && aId === profile.sub);
        });
        const tokenPatch = Object.fromEntries(
          Object.entries(token).filter(([, v]) => v !== undefined)
        );
        if (exist) {
          Object.assign(exist, tokenPatch, {
            email: profile.email || exist.email || '',
            name: profile.name || exist.name || profile.email || 'Google 帳號',
            accountId: profile.sub || exist.accountId || ''
          });
        } else {
          list.push({
            id: 'acc_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
            accountId: profile.sub || '',
            email: profile.email || '',
            name: profile.name || profile.email || 'Google 帳號',
            ...tokenPatch
          });
        }
        writeAccounts(list);
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(page('授權成功', '已連線 Google 行事曆，可以關閉此頁面。'));
        finish(null, { ok: true, email: profile.email, name: profile.name });
      } catch (e) {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(page('授權失敗', String(e.message || e)));
        finish(e, null, 'failed');
      }
    });

    server.on('error', (e) => finish(new Error('授權伺服器啟動失敗：' + String(e.message || e)), null, 'failed'));

    server.listen(0, '127.0.0.1', () => {
      const redirectUri = `http://127.0.0.1:${server.address().port}`;
      const params = new URLSearchParams({
        client_id: clientId,
        redirect_uri: redirectUri,
        response_type: 'code',
        scope: SCOPES.join(' '),
        code_challenge: challenge,
        code_challenge_method: 'S256',
        access_type: 'offline',
        prompt: 'consent',
        state
      });
      shell.openExternal('https://accounts.google.com/o/oauth2/v2/auth?' + params.toString())
        .catch((e) => finish(new Error('無法開啟瀏覽器：' + String(e.message || e)), null, 'failed'));
    });

    timer = setTimeout(() => finish(new Error('授權逾時，請重試'), null, 'timeout'), AUTH_TIMEOUT_MS);
  });

  authInFlight = current;
  return current;
}

async function getAccessToken(accountId) {
  const token = findAccount(accountId);
  if (!token || !token.access_token) throw new Error('尚未連線 Google 行事曆');

  if (token.expires_at && Date.now() < token.expires_at - 60_000) return token.access_token;
  if (!token.refresh_token) throw new Error('授權已過期，請重新連線');

  const s = loadSettings();
  const clientId = resolveGoogleClientId(s);
  const clientSecret = resolveGoogleClientSecret(s);
  if (!clientId) throw new Error('尚未設定 OAuth Client ID');
  const body = new URLSearchParams({
    client_id: clientId,
    refresh_token: token.refresh_token,
    grant_type: 'refresh_token'
  });
  /* 桌面端優先使用 PKCE；只有使用者填入 OAuth 用戶端密碼時才附帶 */
  if (clientSecret) body.set('client_secret', clientSecret);

  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const msg = String(data.error_description || data.error || '');
    if (/client_secret is missing/i.test(msg)) {
      throw new Error('Google 要求 OAuth 用戶端密碼：請在設定中填入對應的 OAuth 用戶端密碼後重試');
    }
    throw new Error(msg || '更新權杖失敗，請重新連線');
  }

  updateAccount(token.id, {
    access_token: data.access_token,
    expires_at: Date.now() + (data.expires_in || 3600) * 1000
  });
  return data.access_token;
}

/* ==================================================================
 * Google Calendar API
 * ================================================================== */
async function gfetch(pathname, options = {}, accountId) {
  const token = await getAccessToken(accountId);
  const res = await googleFetch('https://www.googleapis.com/calendar/v3' + pathname, {
    ...options,
    headers: {
      Authorization: 'Bearer ' + token,
      'Content-Type': 'application/json',
      ...(options.headers || {})
    }
  });
  if (res.status === 204) return null;
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const msg = (data.error && data.error.message) || `Google API 錯誤 ${res.status}`;
    throw new Error(msg);
  }
  return data;
}

function untitledEventTitle() {
  return mainLocale === 'en' ? '(Untitled)' : '(無標題)';
}

/* Google 事件色只吃 colorId；本地色碼需對應到最接近的官方色，避免寫入失敗或掉色 */
const GOOGLE_EVENT_COLORS = [
  { id: '1', hex: '#7986cb' },
  { id: '2', hex: '#33b679' },
  { id: '3', hex: '#8e24aa' },
  { id: '4', hex: '#e67c73' },
  { id: '5', hex: '#f6bf26' },
  { id: '6', hex: '#f4511e' },
  { id: '7', hex: '#039be5' },
  { id: '8', hex: '#616161' },
  { id: '9', hex: '#3f51b5' },
  { id: '10', hex: '#0b8043' },
  { id: '11', hex: '#d50000' }
];

function googleColorId(hex) {
  const m = /^#?([0-9a-f]{6})$/i.exec(String(hex || '').trim());
  if (!m) return '';
  const target = [0, 2, 4].map((i) => parseInt(m[1].slice(i, i + 2), 16));
  let best = '';
  let bestDist = Infinity;
  for (const item of GOOGLE_EVENT_COLORS) {
    const h = item.hex.replace('#', '');
    const rgb = [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16));
    const dist = rgb.reduce((sum, v, i) => sum + (v - target[i]) * (v - target[i]), 0);
    if (dist < bestDist) { bestDist = dist; best = item.id; }
  }
  return best;
}

/* 反向對應：Google 只回 colorId 時仍能顯示事件顏色，而不是掉回日曆預設色 */
function googleColorHex(colorId) {
  const hit = GOOGLE_EVENT_COLORS.find((item) => item.id === String(colorId || '').trim());
  return hit ? hit.hex.toUpperCase() : '';
}

/* 寫入 Google 前把本地 color 轉成 colorId，未知欄位不留在 payload 內 */
function googleEventBody(body) {
  if (!body || typeof body !== 'object') return body;
  const next = { ...body };
  const hex = next.color;
  delete next.color;
  if (hex && !next.colorId) {
    const id = googleColorId(hex);
    if (id) next.colorId = id;
  }
  return next;
}

/* 本機覆寫色：與 Google 遠端 colorId 分開存放，重讀／同步不得覆蓋 */
function localColorOf(calendarId, eventId) {
  const s = loadSettings();
  const map = s.eventColorOverrides && typeof s.eventColorOverrides === 'object' ? s.eventColorOverrides : {};
  const value = map[calendarId + '::' + eventId];
  return isValidHexColor(value) ? String(value).trim().toUpperCase() : '';
}

function rememberLocalColor(calendarId, eventId, hex) {
  if (!eventId || !isValidHexColor(hex)) return;
  const s = loadSettings();
  const map = s.eventColorOverrides && typeof s.eventColorOverrides === 'object' ? { ...s.eventColorOverrides } : {};
  map[calendarId + '::' + eventId] = String(hex).trim().toUpperCase();
  saveSettings({ eventColorOverrides: map });
}

/* 清除本機覆寫色：事件改回跟隨日曆母體顏色時使用 */
function forgetLocalColor(calendarId, eventId) {
  if (!eventId) return;
  const s = loadSettings();
  const map = s.eventColorOverrides && typeof s.eventColorOverrides === 'object' ? { ...s.eventColorOverrides } : {};
  const key = calendarId + '::' + eventId;
  if (!Object.prototype.hasOwnProperty.call(map, key)) return;
  delete map[key];
  saveSettings({ eventColorOverrides: map });
}

function normalizeEvent(raw, calendarId, color, accountId, localColor) {
  const start = raw.start || {};
  const end = raw.end || {};
  return {
    id: raw.id,
    calendarId,
    accountId: accountId || '',
    key: accountId ? accountId + '::' + calendarId : calendarId,
    title: raw.summary || untitledEventTitle(),
    description: raw.description || '',
    location: raw.location || '',
    allDay: Boolean(start.date),
    start: start.dateTime || start.date,
    end: end.dateTime || end.date,
    remoteColor: googleColorHex(raw.colorId),
    color: localColor || googleColorHex(raw.colorId) || color || '#6ea8f0',
    status: raw.status || 'confirmed',
    sourceType: 'google',
    recurringEventId: raw.recurringEventId || null,
    originalStartTime: raw.originalStartTime || null,
    recurrence: raw.recurrence || null,
    reminders: raw.reminders || null,
    htmlLink: raw.htmlLink || ''
  };
}

async function fetchCalendars() {
  const accounts = readAccounts();
  const s = loadSettings();
  const rawPicked = Array.isArray(s.google.selectedCalendars) ? s.google.selectedCalendars : null;
  const pickedKeys = rawPicked || [];
  const initialized = Boolean(s.google && s.google.selectionInitialized);
  /* 已储存的空阵列代表使用者主动取消全部；其余情况若没有任何有效记录则视为未初始化。 */
  const clearedAll = initialized && pickedKeys.length === 0;
  const out = [];
  const errors = [];
  for (const acc of accounts) {
    if (acc.enabled === false) continue;
    try {
      const data = await gfetch('/users/me/calendarList?minAccessRole=reader&maxResults=250', {}, acc.id);
      (data.items || []).forEach((c) => {
        const key = acc.id + '::' + c.id;
        out.push({
          key,
          id: c.id,
          accountId: acc.id,
          accountEmail: acc.email || acc.name || '帳號',
          name: c.summaryOverride || c.summary || c.id,
          color: customCalendarColor(key) || (isValidHexColor(c.backgroundColor) ? String(c.backgroundColor).trim() : defaultCalendarColor()),
          primary: Boolean(c.primary),
          writable: c.accessRole === 'owner' || c.accessRole === 'writer',
          selected: false
        });
      });
    } catch (e) {
      errors.push(String(e.message || e));
    }
  }
  const existing = new Set(out.map((c) => c.key));
  const anyValidPicked = pickedKeys.some((k) => existing.has(k));
  /* 账号重新连线后 id 可能变更，旧 key 全部失效时视为没有明确勾选纪录，预设全选。 */
  const resetSelection = initialized && pickedKeys.length > 0 && !anyValidPicked;
  out.forEach((c) => {
    if (clearedAll) c.selected = false;
    else if (!initialized || resetSelection) c.selected = true;
    else c.selected = pickedKeys.includes(c.key);
  });
  calendarCache = out;
  /* 首次连线或旧记录全部失效时，将目前抓到的日历写回预设全选状态。 */
  if ((!initialized || resetSelection) && out.length) {
    saveSettings({ google: { selectedCalendars: out.filter((c) => c.selected).map((c) => c.key), selectionInitialized: true } });
  }
  if (!out.length && errors.length) throw new Error(errors[0]);
  return calendarCache;
}

function calendarByKey(key) {
  if (!key) return null;
  if (calendarCache.some((c) => c.key === key)) return calendarCache.find((c) => c.key === key);
  return calendarCache.find((c) => c.id === key) || null;
}

function colorOf(calendarId) {
  const custom = customCalendarColor(calendarId);
  if (custom) return custom;
  const hit = calendarCache.find((c) => c.key === calendarId || c.id === calendarId);
  return hit ? hit.color : defaultCalendarColor();
}

async function listEventsPaged(calId, timeMin, timeMax, maxPages, accountId) {
  const out = [];
  let pageToken = null;
  let incomplete = false;
  for (let i = 0; i < maxPages; i++) {
    const q = new URLSearchParams({
      timeMin,
      timeMax,
      singleEvents: 'true',
      orderBy: 'startTime',
      maxResults: '2500'
    });
    if (pageToken) q.set('pageToken', pageToken);
    const data = await gfetch(`/calendars/${encodeURIComponent(calId)}/events?${q.toString()}`, {}, accountId);
    out.push(...(data.items || []));
    pageToken = data.nextPageToken;
    if (!pageToken) {
      incomplete = false;
      break;
    }
    incomplete = i === maxPages - 1;
  }
  return { events: out, incomplete, hasMorePages: Boolean(pageToken), nextPageToken: pageToken || null };
}

/* ==================================================================
 * ICS / iCal
 * ================================================================== */
function unfoldIcs(text) {
  return String(text || '')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .replace(/\n[ \t]/g, '');
}

function decodeIcsText(value) {
  return String(value || '')
    .replace(/\\n/gi, '\n')
    .replace(/\\,/g, ',')
    .replace(/\\;/g, ';')
    .replace(/\\\\/g, '\\');
}

function tzOffsetMinutes(tzid, utcMs) {
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: tzid,
      hour12: false,
      year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', second: '2-digit'
    }).formatToParts(new Date(utcMs));
    const bag = {};
    parts.forEach((p) => { bag[p.type] = p.value; });
    const hour = Number(bag.hour) % 24;
    const asUTC = Date.UTC(Number(bag.year), Number(bag.month) - 1, Number(bag.day), hour, Number(bag.minute), Number(bag.second));
    return (asUTC - utcMs) / 60000;
  } catch {
    return null;
  }
}

function wallTimeToUtc(y, mo, d, hh, mi, ss, tzid) {
  const guess = Date.UTC(y, mo - 1, d, hh, mi, ss);
  const off1 = tzOffsetMinutes(tzid, guess);
  if (off1 == null) return new Date(guess);
  const first = guess - off1 * 60000;
  const off2 = tzOffsetMinutes(tzid, first);
  return new Date(off2 == null ? first : guess - off2 * 60000);
}

function parseIcsDate(value, tzid) {
  const v = String(value || '').trim();
  if (!v) return null;
  if (/^\d{8}$/.test(v)) {
    return {
      date: new Date(Number(v.slice(0, 4)), Number(v.slice(4, 6)) - 1, Number(v.slice(6, 8))),
      allDay: true,
      mode: 'date',
      tzid: ''
    };
  }
  const m = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})(Z?)$/.exec(v);
  if (!m) {
    const d = new Date(v);
    return isNaN(d.getTime()) ? null : { date: d, allDay: false, mode: 'floating', tzid: '' };
  }
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  const hh = Number(m[4]);
  const mi = Number(m[5]);
  const ss = Number(m[6]);
  const tz = String(tzid || '').trim().replace(/^"|"$/g, '');
  if (m[7]) {
    return { date: new Date(Date.UTC(y, mo - 1, d, hh, mi, ss)), allDay: false, mode: 'utc', tzid: '' };
  }
  if (tz && !/^UTC$/i.test(tz)) {
    /* 訂閱源的 DTSTART 可能帶 TZID；若直接按本機時間解析，跨時區會偏移。 */
    return { date: wallTimeToUtc(y, mo, d, hh, mi, ss, tz), allDay: false, mode: 'tzid', tzid: tz };
  }
  return { date: new Date(y, mo - 1, d, hh, mi, ss), allDay: false, mode: 'floating', tzid: '' };
}

function parseIcsTriggerMinutes(value) {
  const v = String(value || '').trim();
  if (!v) return null;
  /* 只處理事件開始前的負向觸發，例如 -PT15M、-P1D、-P1W */
  const m = /^-P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?)?$/.exec(v);
  if (!m) return null;
  const total = Number(m[1] || 0) * 10080
    + Number(m[2] || 0) * 1440
    + Number(m[3] || 0) * 60
    + Number(m[4] || 0);
  return total >= 0 ? total : null;
}

function parseIcsEvents(icsText) {
  const lines = unfoldIcs(icsText).split('\n');
  const out = [];
  let cur = null;
  let alarm = null;

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (line === 'BEGIN:VEVENT') { cur = { extraProps: [] }; alarm = null; continue; }
    if (line === 'BEGIN:VALARM') { alarm = {}; continue; }
    if (line === 'END:VALARM') {
      if (cur && alarm && alarm.minutes != null) {
        if (!cur.reminders) cur.reminders = { useDefault: false, overrides: [] };
        cur.reminders.overrides.push({ method: 'popup', minutes: alarm.minutes });
      }
      alarm = null;
      continue;
    }
    if (line === 'END:VEVENT') {
      if (cur && cur.dtstart) {
        const start = cur.dtstart.date;
        const end = cur.dtend
          ? cur.dtend.date
          : (cur.dtstart.allDay
            ? new Date(start.getFullYear(), start.getMonth(), start.getDate() + 1)
            : start);
        const uid = cur.uid || `${start.getTime()}-${out.length}`;
        const ymd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
        out.push({
          id: 'ics:' + uid,
          calendarId: 'ics',
          accountId: 'ics',
          key: 'ics',
          title: cur.summary || untitledEventTitle(),
          description: cur.description || '',
          location: cur.location || '',
          allDay: Boolean(cur.dtstart.allDay),
          start: cur.dtstart.allDay ? ymd(start) : start.toISOString(),
          end: cur.dtend && cur.dtend.allDay ? ymd(end) : end.toISOString(),
          color: cur.color || defaultCalendarColor(),
          status: cur.status || 'confirmed',
          recurringEventId: null,
          recurrenceId: cur.recurrenceId ? cur.recurrenceId.date.toISOString() : null,
          recurrenceIdRaw: cur.recurrenceIdRaw || '',
          recurrence: cur.recurrence && cur.recurrence.length ? cur.recurrence.slice() : null,
          reminders: cur.reminders || null,
          htmlLink: '',
          sourceType: 'ics',
          uid,
          dtstartMode: cur.dtstart.mode || 'floating',
          dtstartTzid: cur.dtstart.tzid || '',
          dtendMode: cur.dtend ? (cur.dtend.mode || 'floating') : '',
          dtendTzid: cur.dtend ? (cur.dtend.tzid || '') : '',
          dtstartRaw: cur.dtstartRaw || '',
          dtendRaw: cur.dtendRaw || '',
          statusRaw: cur.statusRaw || '',
          extraProps: (cur.extraProps || []).slice()
        });
      }
      cur = null;
      continue;
    }
    if (!cur) continue;

    const i = line.indexOf(':');
    if (i < 0) continue;
    const left = line.slice(0, i);
    const value = line.slice(i + 1);
    const name = left.split(';')[0].toUpperCase();
    const tzParam = left.split(';').map((s) => s.trim()).find((s) => /^TZID=/i.test(s));
    const tzid = tzParam ? tzParam.slice(5).replace(/^"|"$/g, '') : '';

    if (alarm) {
      if (name === 'TRIGGER') {
        const minutes = parseIcsTriggerMinutes(value);
        if (minutes != null) alarm.minutes = minutes;
      }
      continue;
    }

    if (name === 'UID') cur.uid = value.trim();
    else if (name === 'SUMMARY') cur.summary = decodeIcsText(value);
    else if (name === 'DESCRIPTION') cur.description = decodeIcsText(value);
    else if (name === 'LOCATION') cur.location = decodeIcsText(value);
    else if (name === 'DTSTART') {
      cur.dtstart = parseIcsDate(value, tzid);
      cur.dtstartRaw = line;
    } else if (name === 'DTEND') {
      cur.dtend = parseIcsDate(value, tzid);
      cur.dtendRaw = line;
    } else if (name === 'RECURRENCE-ID') {
      cur.recurrenceId = parseIcsDate(value, tzid);
      cur.recurrenceIdRaw = line;
    } else if (name === 'STATUS') {
      cur.status = value.trim().toLowerCase();
      cur.statusRaw = line;
    } else if (name === 'COLOR') {
      cur.color = value.trim();
    } else if (name === 'RRULE' || name === 'EXDATE' || name === 'RDATE' || name === 'EXRULE') {
      if (!cur.recurrence) cur.recurrence = [];
      cur.recurrence.push(line);
    } else if (!['DTSTAMP', 'CREATED', 'LAST-MODIFIED', 'SEQUENCE', 'TRANSP', 'CLASS', 'PRIORITY', 'URL', 'ORGANIZER', 'ATTENDEE', 'GEO'].includes(name)) {
      cur.extraProps.push(line);
    }
  }

  return out;
}

function normalizeIcsKey(sourceType, value) {
  const v = String(value || '').trim();
  return sourceType === 'file' ? v : v.replace(/\s+/g, '');
}

function maskIcsUrl(raw) {
  const u = String(raw || '').trim();
  if (!u) return '';
  try {
    const parsed = new URL(u);
    const path = parsed.pathname.length > 16 ? parsed.pathname.slice(0, 16) + '…' : parsed.pathname;
    return `${parsed.protocol}//${parsed.host}${path}${parsed.search ? '?…' : ''}`;
  } catch {
    return u.length > 40 ? u.slice(0, 40) + '…' : u;
  }
}

/* ICS 預設色依目前主題反相：dark -> #FFFFFF，light -> #000000 */
function isValidHexColor(value) {
  return /^#[0-9a-fA-F]{6}$/.test(String(value || '').trim());
}

function defaultCalendarColor() {
  const s = loadSettings();
  return (s.appearance && s.appearance.theme === 'light') ? '#000000' : '#FFFFFF';
}

function customCalendarColor(key) {
  const s = loadSettings();
  const map = s.calendarColors && typeof s.calendarColors === 'object' ? s.calendarColors : {};
  const value = map[key];
  return isValidHexColor(value) ? String(value).trim() : '';
}

function colorForIcsSource(src) {
  const override = customCalendarColor('ics:' + (src && src.id ? src.id : ''));
  if (override) return override;
  if (src && isValidHexColor(src.color)) return String(src.color).trim();
  return defaultCalendarColor();
}

function normalizeIcsSources(s, allowLegacy = true) {
  const list = Array.isArray(s && s.icsSources) ? s.icsSources : [];
  const out = [];
  const seen = new Map();
  list.forEach((src, idx) => {
    const url = String(src.url || src.icsUrl || '').trim();
    const file = String(src.path || src.icsPath || '').trim();
    const sourceType = (src.sourceType === 'file' || (!url && file)) && file ? 'file' : 'url';
    const key = normalizeIcsKey(sourceType, sourceType === 'file' ? file : url);
    if (!key) return;
    const item = {
      id: String(src.id || `ics-${idx + 1}`),
      label: String(src.label || '').trim(),
      group: String(src.group || '預設').trim() || '預設',
      enabled: src.enabled !== false,
      showInGoogle: src.showInGoogle === true,
      color: isValidHexColor(src.color) ? String(src.color).trim().toUpperCase() : (() => { const cid = String(src.id || `ics-${idx + 1}`); return String(customCalendarColor('ics:' + cid) || '').trim(); })(),
      sourceType,
      url: sourceType === 'url' ? url : '',
      path: sourceType === 'file' ? file : ''
    };
    const hit = seen.get(key);
    if (hit) {
      if (!hit.label && item.label) hit.label = item.label;
      hit.enabled = hit.enabled || item.enabled;
      hit.showInGoogle = hit.showInGoogle || item.showInGoogle;
      if (!hit.color && item.color) hit.color = item.color;
      return;
    }
    seen.set(key, item);
    out.push(item);
  });
  if (out.length || !allowLegacy) return out;

  const url = String((s && s.icsUrl) || '').trim();
  const file = String((s && s.icsPath) || '').trim();
  if (!url && !file) return [];
  return [{
    id: 'ics-legacy',
    label: '',
    group: '預設',
    enabled: true,
    sourceType: url ? 'url' : 'file',
    url,
    path: file
  }];
}

function parseIcsCalendar(text) {
  const raw = String(text || '');
  const m = /^X-WR-CALNAME(?:;[^:]*)?:(.+)$/im.exec(raw);
  return { events: parseIcsEvents(raw), calendarName: m ? m[1].trim() : '' };
}

function isLikelyIcsWebPage(url) {
  const u = String(url || '').trim();
  if (!/^https?:\/\//i.test(u)) return false;
  if (/\.ics(?:$|[?#])/i.test(u)) return false;
  if (/calendar\.google\.com\/calendar\/u\//i.test(u)) return true;
  if (/calendar\.google\.com\/calendar\/r(?:[/?#]|$)/i.test(u)) return true;
  return /calendar\.google\.com\/calendar\//i.test(u) && /[?&]cid=/i.test(u);
}

async function fetchIcsSource(source = {}) {
  const src = typeof source === 'string'
    ? (/^https?:\/\//i.test(source) ? { icsUrl: source } : { icsPath: source })
    : source;
  const url = String(src.url || src.icsUrl || '').trim();
  const file = String(src.path || src.icsPath || '').trim();

  if (url) {
    if (isLikelyIcsWebPage(url)) {
      throw new Error('這不是 iCal (.ics) 訂閱網址，請改用整合日曆中的 iCal 網址或匯出本機 .ics 檔');
    }
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 15_000);
    try {
      const res = await fetch(url, { signal: ctrl.signal, redirect: 'follow' });
      const finalUrl = res.url || url;
      const redirectHint = res.redirected ? `，已重導向至 ${maskIcsUrl(finalUrl)}` : '';
      if (!res.ok) throw new Error(`ICS 下載失敗 (${res.status})${redirectHint}`);
      const text = await res.text();
      if (!/BEGIN:VCALENDAR/i.test(text)) {
        throw new Error(`ICS 內容不是 VCALENDAR (${res.status})${redirectHint}`);
      }
      return parseIcsCalendar(text);
    } finally {
      clearTimeout(timer);
    }
  }

  if (file) {
    return parseIcsCalendar(await fs.promises.readFile(file, 'utf8'));
  }

  throw new Error('請先填寫 ICS 網址或本機 .ics 路徑');
}

async function fetchIcsEvents(source = {}) {
  const { events } = await fetchIcsSource(source);
  return events;
}

/* ==================================================================
 * IPC
 * ================================================================== */
ipcMain.handle('settings:get', () => {
  const s = loadSettings();
  if (s.google) s.google.clientSecret = '';
  return s;
});
ipcMain.handle('app:getAutoStart', () => getAutoStartState());
ipcMain.handle('app:setAutoStart', (_e, enabled) => setAutoStartState(enabled));
ipcMain.handle('settings:save', (_e, patch) => {
  const cleanPatch = patch && typeof patch === 'object' ? { ...patch } : {};
  if (cleanPatch.google && typeof cleanPatch.google === 'object') {
    cleanPatch.google = { ...cleanPatch.google };
    delete cleanPatch.google.clientSecret;
  }
  const next = saveSettings(cleanPatch);
  if (cleanPatch.hotkey && cleanPatch.hotkey.toggle !== undefined) registerHotkey(next.hotkey.toggle);
  if (cleanPatch.appearance && Object.prototype.hasOwnProperty.call(cleanPatch.appearance, 'locale')) {
    setMainLocale(next.appearance && next.appearance.locale);
    if (tray && !tray.isDestroyed()) tray.setToolTip(mainT('appName'));
    if (bubbleWindow && !bubbleWindow.isDestroyed()) {
      bubbleWindow.webContents.send('bubble:refresh');
    }
  }
  if (cleanPatch.appearance && Object.prototype.hasOwnProperty.call(cleanPatch.appearance, 'theme')) {
    applyTheme(next.appearance && next.appearance.theme);
  }
  if (cleanPatch.tray) createTray();
  if (cleanPatch.appearance && cleanPatch.appearance.locked !== undefined && mainWindow) {
    mainWindow.setResizable(!next.appearance.locked);
    mainWindow.setMovable(!next.appearance.locked);
  }
  if (next.google) next.google.clientSecret = '';
  return next;
});

function dialogParentWindow(event) {
  const senderWindow = event && event.sender ? BrowserWindow.fromWebContents(event.sender) : null;
  if (senderWindow && !senderWindow.isDestroyed()) return senderWindow;
  if (mainWindow && !mainWindow.isDestroyed()) return mainWindow;
  return null;
}

/* Auto-start uses the current-user login item; prefer the bundled onCallendar.vbs. */
function isExistingFile(filePath) {
  try {
    return fs.statSync(filePath).isFile();
  } catch {
    return false;
  }
}

function autoStartLaunchSpec() {
  if (process.platform !== 'win32') return { path: '', args: [] };
  const appPath = app.getAppPath();
  const vbsPath = path.join(appPath, 'onCallendar.vbs');
  const wscriptPath = path.join(process.env.WINDIR || 'C:\\Windows', 'System32', 'wscript.exe');
  if (isExistingFile(vbsPath) && isExistingFile(wscriptPath)) {
    return { path: wscriptPath, args: ['//B', vbsPath] };
  }
  return { path: process.execPath, args: app.isPackaged ? [] : [appPath] };
}

function getAutoStartState() {
  const spec = autoStartLaunchSpec();
  if (!spec.path) return { enabled: false, path: '', args: [] };
  try {
    const state = app.getLoginItemSettings({ path: spec.path, args: spec.args });
    return {
      enabled: Boolean(state.openAtLogin || state.executableWillLaunchAtLogin),
      path: spec.path,
      args: spec.args
    };
  } catch {
    return { enabled: false, path: spec.path, args: spec.args };
  }
}

function setAutoStartState(enabled) {
  const spec = autoStartLaunchSpec();
  if (!spec.path) return { enabled: false, path: '', args: [] };
  try {
    app.setLoginItemSettings({ openAtLogin: Boolean(enabled), path: spec.path, args: spec.args });
  } catch (err) {
    console.error('[autostart] set failed', err);
  }
  return getAutoStartState();
}


ipcMain.handle('settings:exportFile', async (event, payload) => {
  const opts = isPlainObject(payload) ? payload : {};
  const s = loadSettings();
  if (s.google) {
    if (opts.includeClientSecret === true) {
      const secret = resolveGoogleClientSecret(s);
      const sealed = encryptBackupSecret(secret);
      if (sealed) s.google.clientSecret = sealed;
      else delete s.google.clientSecret;
    } else {
      delete s.google.clientSecret;
    }
  }
  const options = {
    title: APP_DIALOG_TITLE,
    message: typeof opts.message === 'string' && opts.message
      ? opts.message
      : 'The backup includes the OAuth client ID and ICS source URLs (which may contain private links). Whether to include the Client Secret is chosen in-app and sealed with AES-256-GCM. After you pick a path, the Windows native overwrite confirmation is an OS-level dialog and cannot use the app theme. Do not share the backup.',
    defaultPath: `onCallendar-settings-${formatBackupStamp(new Date())}.json`,
    filters: [{ name: 'JSON', extensions: ['json'] }]
  };
  const parent = dialogParentWindow(event);
  const r = parent ? await dialog.showSaveDialog(parent, options) : await dialog.showSaveDialog(options);
  if (r.canceled || !r.filePath) return { ok: false, canceled: true };
  try {
    fs.writeFileSync(r.filePath, JSON.stringify(s, null, 2), 'utf8');
    return { ok: true, path: r.filePath };
  } catch (err) {
    return { ok: false, error: String(err.message || err) };
  }
});

ipcMain.handle('settings:importFile', async (event, payload) => {
  const opts = isPlainObject(payload) ? payload : {};
  let filePath = typeof opts.path === 'string' ? opts.path : '';
  if (!filePath) {
    const options = {
      title: APP_DIALOG_TITLE,
      properties: ['openFile'],
      filters: [{ name: 'JSON', extensions: ['json'] }]
    };
    const parent = dialogParentWindow(event);
    const r = parent ? await dialog.showOpenDialog(parent, options) : await dialog.showOpenDialog(options);
    if (r.canceled || !r.filePaths || !r.filePaths.length) return { ok: false, canceled: true };
    filePath = r.filePaths[0];
  }
  try {
    const data = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    const check = validateSettingsBackup(data);
    if (!check.ok) {
      return { ok: false, error: check.errors.map((e) => (e && e.code) || String(e)).join('; '), errors: check.errors, warnings: check.warnings };
    }
    const missingKeys = collectMissingBackupKeys(data);
    const incoming = { ...data };
    delete incoming.schemaVersion;
    /* clientSecret 與 clientId 分開處理：僅解密成功的封存值才寫回，其餘保留現有值並回報未套用 */
    if (isPlainObject(incoming.google)) {
      const secret = incoming.google.clientSecret;
      const plain = isPlainObject(secret) ? decryptBackupSecret(secret) : null;
      if (typeof secret === 'string' && secret.trim()) incoming.google.clientSecret = secret.trim();
      else if (plain) incoming.google.clientSecret = plain;
      else if (!missingKeys.includes('google.clientSecret')) missingKeys.push('google.clientSecret');
      delete incoming.google.clientSecretEncrypted;
    }
    if (incoming.hotkey) incoming.hotkey = sanitizeHotkeyMap(incoming.hotkey);
    if (incoming.hotkeyLocal) incoming.hotkeyLocal = sanitizeHotkeyMap(incoming.hotkeyLocal);
    const current = loadSettings();
    const next = mergeDeep(current, incoming);
    const summary = diffSettings(current, next);
    if (!opts.apply) {
      return { ok: true, dryRun: true, path: filePath, summary, warnings: check.warnings, missingKeys };
    }
    const saved = saveSettings(incoming);
    if (saved.google) saved.google.clientSecret = '';
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.setOpacity(saved.alwaysOnTop || saved.appearance.neverTransparent ? 1 : saved.appearance.opacity);
      mainWindow.setAlwaysOnTop(Boolean(saved.alwaysOnTop), 'floating');
      mainWindow.setResizable(!saved.appearance.locked);
      mainWindow.setMovable(!saved.appearance.locked);
    }
    broadcastPin(Boolean(saved.alwaysOnTop));
    createTray();
    return { ok: true, settings: saved, summary, warnings: check.warnings, missingKeys };
  } catch (err) {
    return { ok: false, error: String(err.message || err) };
  }
});

ipcMain.handle('auth:status', () => {
  const allAccounts = readAccounts();
  const seen = new Set();
  const accounts = allAccounts.filter((a) => {
    const key = String(a.accountId || '').trim() || normalizeEmail(a.email) || String(a.id || '');
    if (!key) return true;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  const s = loadSettings();
  const activeAccounts = accounts.filter((a) => a.enabled !== false);
  return {
    connected: activeAccounts.length > 0,
    authState: { ...authState },
    accounts: accounts.map((a) => ({
      id: a.id,
      accountId: a.accountId || '',
      email: a.email || '',
      name: a.name || '',
      enabled: a.enabled !== false
    })),
    clientId: resolveGoogleClientId(s),
    hasClientId: Boolean(resolveGoogleClientId(s)),
    hasSecret: Boolean(resolveGoogleClientSecret(s)),
    sourceType: ['google', 'ics', 'local'].includes(s.sourceType) ? s.sourceType : 'google',
    icsUrl: s.icsUrl || '',
    icsPath: s.icsPath || '',
    icsSources: normalizeIcsSources(s),
    icsConfigured: normalizeIcsSources(s).some((src) => src.enabled !== false),
    localDir: String((s.local || {}).dir || '').trim(),
    localEnabled: Boolean((s.local || {}).enabled),
    localConfigured: Boolean(String((s.local || {}).dir || '').trim() && fs.existsSync(path.join(String((s.local || {}).dir || '').trim(), 'local.ics')))
  };
});

ipcMain.handle('auth:state', () => ({ ...authState }));

ipcMain.handle('auth:setClientId', (_e, payload = {}) => {
  const clientId = String(payload.clientId || '').trim();
  if (clientId && !isGoogleOAuthClientId(clientId)) {
    return { ok: false, error: 'Client ID 格式不正確，應為 xxx.apps.googleusercontent.com' };
  }
  const s = loadSettings();
  const nextGoogle = { ...(s.google || {}), clientId };
  if (payload.clientSecret !== undefined) {
    /* 非空即落盘；清空输入框则以空字符串覆盖，维持“空值等同未设置”的既有规则 */
    nextGoogle.clientSecret = String(payload.clientSecret || '').trim();
  }
  saveSettings({ google: nextGoogle });
  return { ok: true, hasClientId: Boolean(clientId), hasSecret: Boolean(resolveGoogleClientSecret(loadSettings())) };
});

ipcMain.handle('auth:connect', async () => {
  await connectGoogle();
  setAuthState('loadingCalendars', { error: '' });
  let calendarError = '';
  try {
    await fetchCalendars();
  } catch (e) {
    calendarError = String(e.message || e);
  }
  broadcastCalendarChanged('oauth-connected');
  const accounts = readAccounts().map((a) => ({ id: a.id, email: a.email || '', name: a.name || '' }));
  setAuthState('connected', { error: calendarError, calendarError, finishedAt: Date.now() });
  return { ok: true, accounts, calendarError, authState: { ...authState } };
});

ipcMain.handle('auth:disconnect', (_e, payload = {}) => {
  const id = payload && payload.accountId;
  if (id) {
    const list = readAccounts();
    const target = list.find((a) => a.id === id);
    if (!target) return { ok: false, error: '找不到指定帳號' };
    const key = String(target.accountId || '').trim() || normalizeEmail(target.email);
    const next = key
      ? list.filter((a) => (String(a.accountId || '').trim() || normalizeEmail(a.email)) !== key)
      : list.filter((a) => a.id !== id);
    writeAccounts(next);
  } else {
    writeAccounts([]);
    try { fs.unlinkSync(tokenPath()); } catch { /* ignore */ }
  }
  calendarCache = [];
  if (!readAccounts().length) setAuthState('idle', { error: '' });
  broadcastCalendarChanged('auth-disconnected');
  return { ok: true };
});

ipcMain.handle('auth:setAccountEnabled', (_e, payload = {}) => {
  const id = String(payload.accountId || '');
  if (!id) return { ok: false, error: '缺少帳號識別' };
  const list = readAccounts();
  const hit = list.find((a) => a.id === id);
  if (!hit) return { ok: false, error: '找不到指定帳號' };
  const enabled = payload.enabled !== false;
  const key = String(hit.accountId || '').trim() || normalizeEmail(hit.email);
  list.forEach((a) => {
    if (a.id === id || (key && (String(a.accountId || '').trim() || normalizeEmail(a.email)) === key)) {
      a.enabled = enabled;
    }
  });
  writeAccounts(list);
  calendarCache = [];
  broadcastCalendarChanged('account-enabled');
  return { ok: true, enabled };
});

ipcMain.handle('gcal:calendars', () => fetchCalendars());

ipcMain.handle('gcal:selectCalendars', (_e, keys) => {
  const list = Array.isArray(keys) ? keys : [];
  /* 使用者手动勾选/取消后即建立明确记录，后续不再套用「预设全选」 */
  saveSettings({ google: { selectedCalendars: list, selectionInitialized: true } });
  /* 立即同步記憶體快取，避免取消全部勾選後仍以舊 selected 狀態渲染 */
  calendarCache.forEach((c) => {
    c.selected = list.includes(c.key || c.id);
  });
  /* 勾選變更不依賴設定視窗是否仍開著，立即通知主畫面重新同步。 */
  broadcastCalendarChanged('calendar-selection');
  return { ok: true };
});

ipcMain.handle('gcal:events', async (_e, payload = {}) => {
  const { timeMin, timeMax, calendarIds, maxPages, withMeta } = payload;
  if (!calendarCache.length) await fetchCalendars();

  /* 空陣列代表使用者主動取消全部勾選，不可 fallback 成全顯示 */
  const wanted = Array.isArray(calendarIds)
    ? calendarIds.map((k) => calendarByKey(k)).filter(Boolean)
    : calendarCache.filter((c) => c.selected !== false);

  const pages = await Promise.all(wanted.map(async (cal) => {
    const page = await listEventsPaged(cal.id, timeMin, timeMax, maxPages || 10, cal.accountId);
    return {
      events: page.events
        .filter((it) => it.status !== 'cancelled')
        .map((it) => normalizeEvent(it, cal.id, cal.color, cal.accountId)),
      incomplete: Boolean(page.incomplete),
      hasMorePages: Boolean(page.hasMorePages),
      nextPageToken: page.nextPageToken || null
    };
  }));

  const events = pages.flatMap((page) => page.events);
  if (withMeta) {
    const next = pages.find((page) => page.nextPageToken);
    return {
      events,
      incomplete: pages.some((page) => page.incomplete),
      hasMorePages: pages.some((page) => page.hasMorePages),
      nextPageToken: next ? next.nextPageToken : null
    };
  }
  return events;
});

/* 事件寫入：前端傳複合 key（accountId::calendarId）或舊式 calendarId */
function resolveTarget(calendarId, accountId) {
  if (accountId) return { accountId, calId: String(calendarId).split('::').pop() };
  const hit = calendarByKey(calendarId);
  if (hit) return { accountId: hit.accountId, calId: hit.id };
  const parts = String(calendarId || '').split('::');
  if (parts.length === 2) return { accountId: parts[0], calId: parts[1] };
  return { accountId: undefined, calId: calendarId || 'primary' };
}

ipcMain.handle('gcal:event:get', async (_e, { calendarId, eventId, accountId }) => {
  const t = resolveTarget(calendarId, accountId);
  const raw = await gfetch(`/calendars/${encodeURIComponent(t.calId)}/events/${encodeURIComponent(eventId)}`, {}, t.accountId);
  return normalizeEvent(raw, t.calId, colorOf(calendarId), t.accountId, localColorOf(t.calId, raw.id));
});

ipcMain.handle('gcal:event:create', async (_e, { calendarId, event, accountId }) => {
  const t = resolveTarget(calendarId, accountId);
  const raw = await gfetch(`/calendars/${encodeURIComponent(t.calId)}/events`, {
    method: 'POST',
    body: JSON.stringify(googleEventBody(event))
  }, t.accountId);
  rememberLocalColor(t.calId, raw.id, event && event.color);
  return normalizeEvent(raw, t.calId, colorOf(calendarId), t.accountId, localColorOf(t.calId, raw.id));
});

ipcMain.handle('gcal:event:update', async (_e, { calendarId, eventId, patch, accountId }) => {
  const t = resolveTarget(calendarId, accountId);
  const raw = await gfetch(`/calendars/${encodeURIComponent(t.calId)}/events/${encodeURIComponent(eventId)}`, {
    method: 'PATCH',
    body: JSON.stringify(googleEventBody(patch))
  }, t.accountId);
  rememberLocalColor(t.calId, raw.id, patch && patch.color);
  if (patch && (patch.colorId === null || patch.colorId === '')) forgetLocalColor(t.calId, raw.id);
  return normalizeEvent(raw, t.calId, colorOf(calendarId), t.accountId, localColorOf(t.calId, raw.id));
});

/* 跨行事曆移動：Google 僅支援同一帳號內 move，跨帳號由前端改用建立＋刪除 */
ipcMain.handle('gcal:event:move', async (_e, { calendarId, eventId, destination, accountId }) => {
  const t = resolveTarget(calendarId, accountId);
  const d = resolveTarget(destination, accountId);
  const raw = await gfetch(
    `/calendars/${encodeURIComponent(t.calId)}/events/${encodeURIComponent(eventId)}/move?destination=${encodeURIComponent(d.calId)}`,
    { method: 'POST' },
    t.accountId
  );
  /* 换日历后本机显示跟随新日历母体颜色；未手动选过色时写入本地覆写表 */
  if (!localColorOf(d.calId, raw.id)) rememberLocalColor(d.calId, raw.id, colorOf(destination));
  return normalizeEvent(raw, d.calId, colorOf(destination), t.accountId, localColorOf(d.calId, raw.id));
});

ipcMain.handle('calendar:pick-ics', async (event) => {
  const parent = dialogParentWindow(event);
  const options = {
    title: APP_DIALOG_TITLE,
    properties: ['openFile'],
    filters: [{ name: 'iCalendar', extensions: ['ics'] }]
  };
  const r = parent ? await dialog.showOpenDialog(parent, options) : await dialog.showOpenDialog(options);
  if (r.canceled || !r.filePaths || !r.filePaths.length) return { canceled: true };
  return { ok: true, path: r.filePaths[0] };
});

ipcMain.handle('calendar:save-ics', (_e, payload = {}) => {
  const current = loadSettings();
  const explicit = Array.isArray(payload.sources);
  const sources = normalizeIcsSources(
    explicit ? { ...current, icsSources: payload.sources } : current,
    !explicit
  );
  const first = sources[0] || {};
  saveSettings({
    sourceType: 'ics',
    icsSources: sources,
    icsUrl: first.sourceType === 'url' ? first.url : '',
    icsPath: first.sourceType === 'file' ? first.path : ''
  });
  return { ok: true, sources };
});


/* ==================================================================
 * 本地 .ics：直接讀寫資料夾下的 local.ics（RFC 5545）
 * ================================================================== */
function localIcsDir() {
  return String((loadSettings().local || {}).dir || '').trim();
}
function localIcsPath() {
  const dir = localIcsDir();
  return dir ? path.join(dir, 'local.ics') : '';
}
function icsEscape(value) {
  return String(value == null ? '' : value)
    .replace(/\\/g, '\\\\')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,')
    .replace(/\r?\n/g, '\\n');
}
function icsFold(line) {
  const text = String(line);
  const out = [];
  let rest = text;
  while (rest.length > 73) {
    out.push(rest.slice(0, 73));
    rest = ' ' + rest.slice(73);
  }
  out.push(rest);
  return out.join('\r\n');
}
function icsStamp() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getUTCFullYear()}${p(d.getUTCMonth() + 1)}${p(d.getUTCDate())}T${p(d.getUTCHours())}${p(d.getUTCMinutes())}${p(d.getUTCSeconds())}Z`;
}
function localDateLine(name, value, allDay, mode, tzid) {
  const p = (n) => String(n).padStart(2, '0');
  if (allDay || mode === 'date') {
    const ymd = String(value).replace(/-/g, '').slice(0, 8);
    return `${name};VALUE=DATE:${ymd}`;
  }
  const d = value instanceof Date ? value : new Date(value);
  if (mode === 'utc') {
    return `${name}:${d.getUTCFullYear()}${p(d.getUTCMonth() + 1)}${p(d.getUTCDate())}T${p(d.getUTCHours())}${p(d.getUTCMinutes())}${p(d.getUTCSeconds())}Z`;
  }
  if (mode === 'tzid' && tzid) {
    const offset = tzOffsetMinutes(tzid, d.getTime());
    const wall = new Date(d.getTime() + (offset == null ? 0 : offset * 60000));
    return `${name};TZID=${tzid}:${wall.getUTCFullYear()}${p(wall.getUTCMonth() + 1)}${p(wall.getUTCDate())}T${p(wall.getUTCHours())}${p(wall.getUTCMinutes())}${p(wall.getUTCSeconds())}`;
  }
  return `${name}:${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}T${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}
function buildLocalIcs(events) {
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//onCallendar by AirimaniaTW//Local ICS//EN',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH'
  ];
  for (const ev of events || []) {
    lines.push('BEGIN:VEVENT');
    const uid = String(ev.uid || ev.id || '').replace(/^ics:/, '');
    lines.push(`UID:${icsEscape(uid)}`);
    lines.push(`DTSTAMP:${icsStamp()}`);
    lines.push(ev.dtstartRaw || localDateLine('DTSTART', ev.start, ev.allDay, ev.dtstartMode, ev.dtstartTzid));
    if (ev.dtendRaw) lines.push(ev.dtendRaw);
    else if (ev.end) lines.push(localDateLine('DTEND', ev.end, ev.allDay, ev.dtendMode || ev.dtstartMode, ev.dtendTzid || ev.dtstartTzid));
    lines.push(`SUMMARY:${icsEscape(ev.summary || ev.title || '')}`);
    if (ev.description) lines.push(`DESCRIPTION:${icsEscape(ev.description)}`);
    if (ev.location) lines.push(`LOCATION:${icsEscape(ev.location)}`);
    if (ev.color) lines.push(`COLOR:${icsEscape(ev.color)}`);
    if (ev.recurrenceIdRaw) lines.push(ev.recurrenceIdRaw);
    else if (ev.recurrenceId) lines.push(localDateLine('RECURRENCE-ID', ev.recurrenceId, ev.allDay, ev.dtstartMode, ev.dtstartTzid));
    if (ev.statusRaw) lines.push(ev.statusRaw);
    else if (ev.status && ev.status !== 'confirmed') lines.push(`STATUS:${String(ev.status).toUpperCase()}`);
    const recurrence = Array.isArray(ev.recurrence) ? ev.recurrence : (ev.recurrence ? [ev.recurrence] : []);
    recurrence.forEach((rule) => {
      const line = String(rule || '').trim();
      if (!line) return;
      lines.push(/^(RRULE|EXDATE|RDATE|EXRULE)(?:;[^:]*)?:/i.test(line) ? line : `RRULE:${line}`);
    });
    const extras = Array.isArray(ev.extraProps) ? ev.extraProps : [];
    extras.forEach((line) => {
      const text = String(line || '').trim();
      if (text) lines.push(text);
    });
    const reminders = ev.reminders && Array.isArray(ev.reminders.overrides) ? ev.reminders.overrides : [];
    reminders.forEach((item) => {
      const minutes = Number(item && item.minutes);
      if (!Number.isFinite(minutes) || minutes < 0) return;
      lines.push('BEGIN:VALARM');
      lines.push('ACTION:DISPLAY');
      lines.push(`DESCRIPTION:${icsEscape(ev.summary || ev.title || '')}`);
      lines.push(`TRIGGER:-PT${Math.round(minutes)}M`);
      lines.push('END:VALARM');
    });
    lines.push('END:VEVENT');
  }
  lines.push('END:VCALENDAR');
  return lines.map(icsFold).join('\r\n') + '\r\n';
}
async function readLocalIcs() {
  const file = localIcsPath();
  if (!file) return { ok: true, configured: false, file: '', events: [] };
  try {
    const text = await fs.promises.readFile(file, 'utf8');
    return { ok: true, configured: true, file, ...parseIcsCalendar(text) };
  } catch (err) {
    if (err && err.code === 'ENOENT') return { ok: true, configured: false, file, events: [] };
    throw err;
  }
}
function localEventToClient(ev) {
  const uid = ev.uid || String(ev.id || '').replace(/^ics:/, '');
  const recurrenceId = ev.recurrenceId ? String(ev.recurrenceId) : null;
  /* 本地 ICS 以 UID 作為系列鍵，例外事件與母事件共用 UID。
     現有模型沒有獨立 instance id，這裡用 recurringEventId 標記系列關聯，
     並在客戶端 id 加上 RECURRENCE-ID 以避免與母事件碰撞；
     不新增持久化欄位，避免破壞既有 ICS 讀寫路徑。 */
  const baseId = ev.id || `ics:${uid}`;
  return {
    id: recurrenceId ? `${baseId}::${recurrenceId}` : baseId,
    calendarId: 'local',
    accountId: 'local',
    key: 'local',
    title: ev.title || ev.summary || untitledEventTitle(),
    description: ev.description || '',
    location: ev.location || '',
    allDay: Boolean(ev.allDay),
    start: ev.start,
    end: ev.end,
    /* 事件级 COLOR 优先：本地 ICS 已写入 COLOR 行，读回时不可被日历母体色覆盖。
       这里用内联正则而非外部校验函数，保持本函数可被既有单测独立装载。 */
    color: /^#[0-9a-fA-F]{6}$/.test(String(ev.color || '').trim())
      ? String(ev.color).trim().toUpperCase()
      : (customCalendarColor('local') || defaultCalendarColor()),
    status: ev.status || 'confirmed',
    sourceType: 'local',
    uid,
    recurringEventId: recurrenceId ? uid : null,
    recurrenceId,
    recurrence: Array.isArray(ev.recurrence) ? ev.recurrence.slice() : (ev.recurrence ? [ev.recurrence] : null),
    reminders: ev.reminders && Array.isArray(ev.reminders.overrides)
      ? {
        useDefault: false,
        overrides: ev.reminders.overrides
          .filter((item) => item && Number.isFinite(Number(item.minutes)))
          .map((item) => ({ method: 'popup', minutes: Math.max(0, Number(item.minutes)) }))
      }
      : null,
    htmlLink: ''
  };
}

ipcMain.handle('calendar:pick-local-dir', async (event) => {
  const parent = dialogParentWindow(event);
  const options = {
    title: APP_DIALOG_TITLE,
    properties: ['openDirectory']
  };
  const r = parent ? await dialog.showOpenDialog(parent, options) : await dialog.showOpenDialog(options);
  if (r.canceled || !r.filePaths || !r.filePaths.length) return { canceled: true };
  const dir = r.filePaths[0];
  const file = path.join(dir, 'local.ics');
  try {
    await fs.promises.access(file);
  } catch {
    await fs.promises.writeFile(file, buildLocalIcs([]), 'utf8');
  }
  saveSettings({ local: { dir } });
  return { ok: true, dir, file };
});

ipcMain.handle('calendar:local:list', async () => {
  const res = await readLocalIcs();
  return {
    ok: true,
    configured: Boolean(res.configured),
    dir: localIcsDir(),
    file: res.file || localIcsPath(),
    events: (res.events || []).map(localEventToClient)
  };
});

ipcMain.handle('calendar:local:save', async (_e, payload = {}) => {
  const file = localIcsPath();
  if (!file) return { ok: false, error: '請先選擇本地 .ics 資料夾' };
  const body = payload.body || {};
  const current = await readLocalIcs();
  const events = current.events || [];
  const rawId = payload.eventId
    ? String(payload.eventId).replace(/^local:/, '').replace(/^ics:/, '')
    : '';
  /* 展開後的實例 id 形如 uid::stamp，寫回時只更新主事件。 */
  const uid = rawId
    ? rawId.split('::')[0]
    : (body.uid ? String(body.uid) : `local-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}@oncallendar`);
  const idx = events.findIndex((ev) => ev.id === `ics:${uid}`);
  const existing = idx >= 0 ? events[idx] : null;
  const startObj = body.start || {};
  const endObj = body.end || {};
  const hasStart = Boolean(startObj.date || startObj.dateTime);
  const hasEnd = Boolean(endObj.date || endObj.dateTime);
  const allDay = hasStart ? Boolean(startObj.date) : Boolean(existing && existing.allDay);
  const start = hasStart ? (allDay ? startObj.date : startObj.dateTime) : (existing && existing.start);
  const end = hasEnd ? (allDay ? endObj.date : endObj.dateTime) : (existing && existing.end);
  if (!start || !end) return { ok: false, error: '缺少開始或結束時間' };
  /* 拖曳或局部更新只帶 start/end 時保留既有 SUMMARY；新建事件才使用空標題。 */
  const summary = body.summary === undefined
    ? (existing ? String(existing.summary || existing.title || '') : '')
    : String(body.summary || '');
  const sameLocalInstant = (nextValue, previousValue, isAllDay) => {
    if (!previousValue) return false;
    if (isAllDay) return String(nextValue || '').slice(0, 10) === String(previousValue).slice(0, 10);
    const a = new Date(nextValue);
    const b = new Date(previousValue);
    return !Number.isNaN(a.getTime()) && !Number.isNaN(b.getTime()) && a.getTime() === b.getTime();
  };
  const startChanged = hasStart && (!existing || allDay !== Boolean(existing.allDay) || !sameLocalInstant(start, existing.start, allDay));
  const endChanged = hasEnd && (!existing || allDay !== Boolean(existing.allDay) || !sameLocalInstant(end, existing.end, allDay));
  const statusChanged = body.status !== undefined
    && (!existing || String(body.status || 'confirmed').toLowerCase() !== String(existing.status || 'confirmed').toLowerCase());
  const nextStartMode = allDay
    ? 'date'
    : (existing && existing.dtstartMode && existing.dtstartMode !== 'date' ? existing.dtstartMode : 'floating');
  const nextEndMode = allDay
    ? 'date'
    : (existing && existing.dtendMode && existing.dtendMode !== 'date' ? existing.dtendMode : 'floating');
  const next = {
    uid,
    summary,
    description: body.description === undefined ? String(existing && existing.description || '') : String(body.description || ''),
    location: body.location === undefined ? String(existing && existing.location || '') : String(body.location || ''),
    color: body.color === undefined
      ? String(existing && existing.color || '')
      : String(body.color || ''),
    allDay,
    start,
    end,
    dtstartMode: body.dtstartMode !== undefined ? String(body.dtstartMode || '') : nextStartMode,
    dtstartTzid: body.dtstartTzid !== undefined ? String(body.dtstartTzid || '') : String(existing && existing.dtstartTzid || ''),
    dtendMode: body.dtendMode !== undefined ? String(body.dtendMode || '') : nextEndMode,
    dtendTzid: body.dtendTzid !== undefined ? String(body.dtendTzid || '') : String(existing && existing.dtendTzid || ''),
    dtstartRaw: body.dtstartRaw !== undefined ? String(body.dtstartRaw || '') : (startChanged ? '' : String(existing && existing.dtstartRaw || '')),
    dtendRaw: body.dtendRaw !== undefined ? String(body.dtendRaw || '') : (endChanged ? '' : String(existing && existing.dtendRaw || '')),
    status: body.status === undefined
      ? String(existing && existing.status || 'confirmed')
      : String(body.status || 'confirmed').toLowerCase(),
    statusRaw: body.statusRaw !== undefined ? String(body.statusRaw || '') : (statusChanged ? '' : String(existing && existing.statusRaw || '')),
    recurrenceId: body.recurrenceId !== undefined ? (body.recurrenceId ? String(body.recurrenceId) : null) : (existing && existing.recurrenceId ? existing.recurrenceId : null),
    recurrenceIdRaw: body.recurrenceIdRaw !== undefined ? String(body.recurrenceIdRaw || '') : (existing && existing.recurrenceIdRaw ? existing.recurrenceIdRaw : ''),
    extraProps: Array.isArray(body.extraProps) ? body.extraProps.slice() : (existing && Array.isArray(existing.extraProps) ? existing.extraProps.slice() : []),
    recurrence: body.recurrence === undefined
      ? (existing && Array.isArray(existing.recurrence) ? existing.recurrence.slice() : (existing && existing.recurrence ? [existing.recurrence] : null))
      : (Array.isArray(body.recurrence)
        ? (body.recurrence.length ? body.recurrence.slice() : null)
        : (body.recurrence ? [String(body.recurrence)] : null)),
    reminders: body.reminders === undefined
      ? (existing && existing.reminders ? existing.reminders : null)
      : (body.reminders && Array.isArray(body.reminders.overrides)
        ? {
          useDefault: false,
          overrides: body.reminders.overrides
            .filter((item) => item && Number.isFinite(Number(item.minutes)))
            .map((item) => ({ method: 'popup', minutes: Math.max(0, Number(item.minutes)) }))
        }
        : null)
  };
  if (idx >= 0) events[idx] = next;
  else events.push(next);
  await fs.promises.mkdir(path.dirname(file), { recursive: true });
  await fs.promises.writeFile(file, buildLocalIcs(events), 'utf8');
  return { ok: true, eventId: `ics:${uid}` };
});

function localRuleTokenDate(token, allDay) {
  const text = String(token || '').trim();
  if (!text) return '';
  if (allDay) {
    const m = /^(\d{4})(\d{2})(\d{2})/.exec(text);
    return m ? `${m[1]}-${m[2]}-${m[3]}` : '';
  }
  const m = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})/.exec(text);
  return m ? `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}` : '';
}

function splitLocalRuleExtras(source, cut, allDay) {
  const list = Array.isArray(source) ? source : (source ? [source] : []);
  const cutValue = String(cut || '').slice(0, allDay ? 10 : 19);
  const oldExtras = [];
  const newExtras = [];
  for (const raw of list) {
    const line = String(raw || '').trim();
    if (!line) continue;
    const m = /^(EXDATE|RDATE)(;[^:]*)?:(.*)$/i.exec(line);
    if (!m) {
      if (/^RRULE:/i.test(line)) continue;
      oldExtras.push(line);
      newExtras.push(line);
      continue;
    }
    const name = m[1].toUpperCase();
    const params = m[2] || '';
    const oldTokens = [];
    const newTokens = [];
    for (const token of m[3].split(',').map((part) => part.trim()).filter(Boolean)) {
      const date = localRuleTokenDate(token, allDay);
      if (date && date < cutValue) oldTokens.push(token);
      else newTokens.push(token);
    }
    if (oldTokens.length) oldExtras.push(`${name}${params}:${oldTokens.join(',')}`);
    if (newTokens.length) newExtras.push(`${name}${params}:${newTokens.join(',')}`);
  }
  return { oldExtras, newExtras };
}

function withLocalRuleExtras(source, extras) {
  const list = Array.isArray(source) ? source : (source ? [source] : []);
  const extraList = Array.isArray(extras) ? extras : [];
  const out = [];
  const seen = new Set();
  const add = (line) => {
    const value = String(line || '').trim();
    if (!value || seen.has(value)) return;
    seen.add(value);
    out.push(value);
  };
  const sourceRule = list.find((line) => /^RRULE:/i.test(String(line || '').trim()));
  const extraRule = extraList.find((line) => /^RRULE:/i.test(String(line || '').trim()));
  add(sourceRule || extraRule);
  for (const line of extraList) {
    if (!/^RRULE:/i.test(String(line || '').trim())) add(line);
  }
  for (const line of list) {
    const value = String(line || '').trim();
    if (/^(RRULE|EXDATE|RDATE):/i.test(value)) continue;
    add(value);
  }
  return out;
}

ipcMain.handle('calendar:local:split', async (_e, payload = {}) => {
  const file = localIcsPath();
  if (!file) return { ok: false, error: '請先選擇本地 .ics 資料夾' };
  const masterUid = String(payload.masterUid || '').replace(/^local:/, '').replace(/^ics:/, '').split('::')[0];
  if (!masterUid) return { ok: false, error: '缺少母事件識別' };
  const current = await readLocalIcs();
  const events = (current.events || []).slice();
  const idx = events.findIndex((ev) => ev.id === `ics:${masterUid}`);
  if (idx < 0) return { ok: false, error: '找不到母事件' };

  const cut = String(payload.cut || '');
  const routed = cut ? splitLocalRuleExtras(events[idx].recurrence, cut, Boolean(events[idx].allDay)) : null;

  if (Object.prototype.hasOwnProperty.call(payload, 'masterRecurrence')) {
    const source = payload.masterRecurrence;
    const recurrence = Array.isArray(source) ? source.slice() : (source ? [String(source)] : null);
    const routedRecurrence = routed ? withLocalRuleExtras(recurrence, routed.oldExtras) : recurrence;
    events[idx] = { ...events[idx], recurrence: routedRecurrence && routedRecurrence.length ? routedRecurrence : null };
  }

  let createdUid = '';
  if (payload.create) {
    const body = payload.create;
    const uid = body.uid ? String(body.uid) : `local-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}@oncallendar`;
    if (events.some((ev) => ev.id === `ics:${uid}`)) return { ok: false, error: '新序列識別已存在' };
    const startObj = body.start || {};
    const endObj = body.end || {};
    const allDay = Boolean(startObj.date);
    const start = allDay ? startObj.date : startObj.dateTime;
    const end = allDay ? endObj.date : endObj.dateTime;
    if (!start || !end) return { ok: false, error: '缺少開始或結束時間' };
    const sourceRecurrence = Array.isArray(body.recurrence)
      ? body.recurrence.slice()
      : (body.recurrence ? [String(body.recurrence)] : null);
    const recurrence = routed ? withLocalRuleExtras(sourceRecurrence, routed.newExtras) : sourceRecurrence;
    events.push({
      id: `ics:${uid}`,
      uid,
      summary: String(body.summary || ''),
      description: String(body.description || ''),
      location: String(body.location || ''),
      allDay,
      start,
      end,
      recurrence: recurrence && recurrence.length ? recurrence : null,
      reminders: body.reminders && Array.isArray(body.reminders.overrides)
        ? {
          useDefault: false,
          overrides: body.reminders.overrides
            .filter((item) => item && Number.isFinite(Number(item.minutes)))
            .map((item) => ({ method: 'popup', minutes: Math.max(0, Number(item.minutes)) }))
        }
        : null
    });
    createdUid = uid;
  }

  if (payload.deleteUid) {
    const deleteUid = String(payload.deleteUid).replace(/^local:/, '').replace(/^ics:/, '').split('::')[0];
    const filtered = events.filter((ev) => ev.id !== `ics:${deleteUid}`);
    if (filtered.length === events.length) return { ok: false, error: '找不到要刪除的序列' };
    events.length = 0;
    events.push(...filtered);
  }

  await fs.promises.mkdir(path.dirname(file), { recursive: true });
  await fs.promises.writeFile(file, buildLocalIcs(events), 'utf8');
  return { ok: true, eventId: createdUid ? `ics:${createdUid}` : '' };
});

ipcMain.handle('calendar:local:delete', async (_e, payload = {}) => {
  const file = localIcsPath();
  if (!file) return { ok: false, error: '請先選擇本地 .ics 資料夾' };
  const uid = String(payload.eventId || '').replace(/^local:/, '').replace(/^ics:/, '').split('::')[0];
  const current = await readLocalIcs();
  const events = (current.events || []).filter((ev) => ev.id !== `ics:${uid}`);
  await fs.promises.writeFile(file, buildLocalIcs(events), 'utf8');
  return { ok: true };
});

ipcMain.handle('calendar:local:backup', async () => {
  const file = localIcsPath();
  if (!file) return { ok: false, error: '請先選擇本地 .ics 資料夾' };
  try {
    await fs.promises.access(file);
  } catch {
    return { ok: false, error: 'local.ics 尚未建立' };
  }
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  const stamp = `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}`;
  let target = path.join(path.dirname(file), `local_${stamp}.ics`);
  if (fs.existsSync(target)) {
    target = path.join(
      path.dirname(file),
      `local_${stamp}_${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}.ics`
    );
  }
  await fs.promises.copyFile(file, target);
  return { ok: true, path: target };
});

ipcMain.handle('calendar:sync-ics', async (_e, payload = {}) => {
  const s = loadSettings();
  const sources = (Array.isArray(payload.sources) ? payload.sources : normalizeIcsSources(s))
    .filter((src) => src.enabled !== false);
  if (!sources.length) {
    return { ok: true, events: [], errors: [], total: 0, succeeded: 0, failed: 0 };
  }

  const out = [];
  const errors = [];
  const labels = [];
  for (const src of sources) {
    try {
      const { events, calendarName } = await fetchIcsSource(src);
      const label = String(src.label || calendarName || '').trim();
      labels.push({ id: String(src.id || ''), calendarName: String(calendarName || '').trim() });
      for (const ev of events) {
        out.push({
          ...ev,
          icsSourceId: src.id,
          icsGroup: src.group || '預設',
          icsLabel: label,
          /* 订阅源内若单笔事件自带 COLOR，优先保留，其次才回退到源级颜色 */
          color: isValidHexColor(ev.color) ? String(ev.color).trim().toUpperCase() : colorForIcsSource(src)
        });
      }
    } catch (err) {
      errors.push({
        sourceId: String(src.id || ''),
        label: String(src.label || '').trim(),
        message: String(err && err.message ? err.message : err)
      });
    }
  }
  return {
    ok: errors.length === 0 || out.length > 0,
    events: out,
    errors,
    labels,
    total: sources.length,
    succeeded: sources.length - errors.length,
    failed: errors.length
  };
});

ipcMain.handle('gcal:event:delete', async (_e, { calendarId, eventId, accountId }) => {
  const t = resolveTarget(calendarId, accountId);
  await gfetch(`/calendars/${encodeURIComponent(t.calId)}/events/${encodeURIComponent(eventId)}`, {
    method: 'DELETE'
  }, t.accountId);
  return { ok: true };
});

/* 剪貼簿 */
ipcMain.handle('clipboard:read', () => {
  const text = clipboard.readText() || '';
  const image = clipboard.readImage();
  return {
    text,
    hasImage: !image.isEmpty(),
    imageDataUrl: image.isEmpty() ? null : image.toDataURL()
  };
});

/* 系統 OCR（Windows.Media.Ocr）：不裝任何套件，繁中／英文由系統語言包提供 */
let ocrScriptPath = null;
function ensureOcrScript() {
  const fs = require('fs');
  const os = require('os');
  if (ocrScriptPath && fs.existsSync(ocrScriptPath)) return ocrScriptPath;
  const p = path.join(os.tmpdir(), 'oncallendar-win-ocr.ps1');
  const lines = [
    'param([string]$Path)',
    '$ErrorActionPreference = "Stop"',
    '[Console]::OutputEncoding = [System.Text.Encoding]::UTF8',
    'Add-Type -AssemblyName System.Runtime.WindowsRuntime',
    '$asTaskGeneric = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq "AsTask" -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -like "IAsyncOperation*" })[0]',
    'if (-not $asTaskGeneric) { Write-Output "NO_ASYNC"; exit 3 }',
    'function Await($op, $type) {',
    '  $m = $asTaskGeneric.MakeGenericMethod($type)',
    '  $t = $m.Invoke($null, @($op))',
    '  $t.Wait(-1) | Out-Null',
    '  $t.Result',
    '}',
    '[Windows.Storage.StorageFile,Windows.Storage,ContentType=WindowsRuntime] | Out-Null',
    '[Windows.Graphics.Imaging.BitmapDecoder,Windows.Graphics.Imaging,ContentType=WindowsRuntime] | Out-Null',
    '[Windows.Media.Ocr.OcrEngine,Windows.Media.Ocr,ContentType=WindowsRuntime] | Out-Null',
    '[Windows.Globalization.Language,Windows.Globalization,ContentType=WindowsRuntime] | Out-Null',
    '$file = Await ([Windows.Storage.StorageFile]::GetFileFromPathAsync($Path)) ([Windows.Storage.StorageFile])',
    '$stream = Await ($file.OpenAsync([Windows.Storage.FileAccessMode]::Read)) ([Windows.Storage.Streams.IRandomAccessStream])',
    '$decoder = Await ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($stream)) ([Windows.Graphics.Imaging.BitmapDecoder])',
    '$bitmap = Await ($decoder.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap])',
    '$engine = $null',
    'foreach ($tag in @("zh-Hant-TW","zh-Hant","zh-Hans-CN","en-US")) {',
    '  try {',
    '    $lang = New-Object Windows.Globalization.Language $tag',
    '    $e = [Windows.Media.Ocr.OcrEngine]::TryCreateFromLanguage($lang)',
    '    if ($e) { $engine = $e; break }',
    '  } catch {}',
    '}',
    'if (-not $engine) { $engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromUserProfileLanguages() }',
    'if (-not $engine) { Write-Output "NO_ENGINE"; exit 2 }',
    '$result = Await ($engine.RecognizeAsync($bitmap)) ([Windows.Media.Ocr.OcrResult])',
    'Write-Output $result.Text'
  ];
  fs.writeFileSync(p, lines.join('\r\n'), 'utf8');
  ocrScriptPath = p;
  return p;
}

function logOcrDiagnostics() {
  const ps = [
    '$ErrorActionPreference = "SilentlyContinue"',
    'Write-Output ("PSVersion:" + $PSVersionTable.PSVersion.ToString())',
    'Add-Type -AssemblyName System.Runtime.WindowsRuntime -ErrorAction SilentlyContinue',
    'try { [Windows.Media.Ocr.OcrEngine,Windows.Media.Ocr,ContentType=WindowsRuntime] | Out-Null; Write-Output "WinRT_OCR:OK" } catch { Write-Output "WinRT_OCR:FAIL" }',
    'try { [Windows.Globalization.Language,Windows.Globalization,ContentType=WindowsRuntime] | Out-Null; Write-Output "WinRT_Language:OK" } catch { Write-Output "WinRT_Language:FAIL" }',
    'try { $langs = [Windows.Media.Ocr.OcrEngine]::AvailableRecognizerLanguages; if ($langs) { $langs | ForEach-Object { "OCR_LANG:" + $_.LanguageTag } } else { Write-Output "OCR_LANG:NONE" } } catch { Write-Output "OCR_LANG:FAIL" }',
    'try { Get-WinUserLanguageList | ForEach-Object { "USER_LANG:" + $_.LanguageTag } } catch { Write-Output "USER_LANG:FAIL" }'
  ].join('\r\n');
  execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], {
    maxBuffer: 1024 * 1024,
    timeout: 5000,
    windowsHide: true
  }, (err, stdout, stderr) => {
    if (stdout) console.log('[OCR diagnostics]\n' + String(stdout).trim());
    if (stderr) console.error('[OCR diagnostics stderr]\n' + String(stderr).trim());
    if (err) console.error('[OCR diagnostics error]', err.message || err);
  });
}

ipcMain.handle('clipboard:ocr', async (_e, dataUrl) => {
  const fs = require('fs');
  const os = require('os');
  let png = null;
  try {
    const base64 = String(dataUrl).replace(/^data:image\/[a-zA-Z+]+;base64,/, '');
    png = path.join(os.tmpdir(), 'oncallendar-ocr-' + Date.now() + '.png');
    fs.writeFileSync(png, Buffer.from(base64, 'base64'));
    const raw = await new Promise((resolve, reject) => {
      execFile(
        'powershell.exe',
        ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', ensureOcrScript(), '-Path', png],
        { maxBuffer: 8 * 1024 * 1024, timeout: 30000, windowsHide: true },
        (err, stdout) => { if (err) reject(err); else resolve(String(stdout || '')); }
      );
    });
    const text = raw.trim();
    if (!text || text === 'NO_ENGINE') {
      logOcrDiagnostics();
      return { ok: false, reason: 'NO_OCR', text: '' };
    }
    return { ok: true, text };
  } catch (err) {
    console.error('[OCR] failed', err);
    if (err && err.stdout) console.error('[OCR] stdout:', String(err.stdout).trim());
    if (err && err.stderr) console.error('[OCR] stderr:', String(err.stderr).trim());
    logOcrDiagnostics();
    return { ok: false, reason: 'OCR_FAILED', text: '' };
  } finally {
    if (png) { try { fs.unlinkSync(png); } catch { /* ignore */ } }
  }
});

/* 視窗控制 */
ipcMain.handle('win:minimize', () => { if (mainWindow) mainWindow.minimize(); });
ipcMain.handle('win:hide', () => {
  pointerInside = false;
  if (mainWindow) mainWindow.hide();
});
ipcMain.handle('win:close', () => { app.quit(); });
ipcMain.handle('win:setOpacity', (_e, v) => {
  saveSettings({ appearance: { opacity: v } });
  /* 透明度設定只影響 idle；釘選、模態、邊緣喚醒期間仍由狀態機維持不透明 */
  applyWindowState('opacity-change');
  return v;
});
ipcMain.handle('win:reveal', (_e, on, mods, explicit) => {
  if (modalDepth > 0) return windowState;
  const s = loadSettings();
  const revealMode = normalizeRevealMode(s.appearance && s.appearance.revealMode);
  /* 「永不觸發」模式不允許任何 hover / 修飾鍵路徑把視窗上浮。 */
  if (revealMode === 'none') {
    clearTimeout(edgeRestoreTimer);
    edgeRestoreTimer = null;
    edgeActive = false;
    hoverReveal = false;
    pointerInEdge = false;
    applyWindowState('reveal-disabled');
    /* 不在滑鼠事件裡直接降層，交給 pointer-leave 做一次確認後的收斂 */
    if (!on) scheduleNoneSettle('reveal-disabled');
    return windowState;
  }
  if (on) {
    /* 修飾鍵統一由主進程判定；Ctrl 與 Alt 同時勾選時為 AND 條件 */
    const required = s.appearance.revealMods || {};
    const held = mods && typeof mods === 'object' ? mods : {};
    if ((required.ctrl && !held.ctrl) || (required.alt && !held.alt)) return windowState;
  }
  if (!on) {
    /* 點擊明確關閉時，立即退出邊緣喚醒，不再等待 280ms 的移出延遲 */
    if (explicit) {
      clearTimeout(edgeRestoreTimer);
      edgeRestoreTimer = null;
      edgeActive = false;
      tempRaised = false;
      clearTimeout(tempRaiseTimer);
    }
    /* hover 模式下，若游標仍在視窗內，忽略誤判的 leave，維持不透明 */
    if (mainWindow && !mainWindow.isDestroyed()) {
      const b = mainWindow.getBounds();
      const c = screen.getCursorScreenPoint();
      const inside = c.x >= b.x && c.x <= b.x + b.width
        && c.y >= b.y && c.y <= b.y + b.height;
      if (inside) {
        hoverReveal = true;
        applyWindowState('reveal-off-inside');
        return windowState;
      }
    }
    hoverReveal = false;
    if (tempRaised && !s.alwaysOnTop && modalDepth === 0) {
      tempRaised = false;
      clearTimeout(tempRaiseTimer);
    }
    /* 若正處於 edge 臨時置頂，先延遲再退回，避免離開邊緣的瞬間就打斷 */
    if (edgeActive) {
      clearTimeout(edgeRestoreTimer);
      edgeRestoreTimer = setTimeout(restoreAfterEdge, 280);
      return windowState;
    }
    clearTimeout(edgeRestoreTimer);
    applyWindowState('reveal-off');
    return windowState;
  }
  if (explicit) {
    clearTimeout(edgeRestoreTimer);
    edgeRestoreTimer = null;
    edgeActive = false;
  }
  /* 下沉後的冷卻期內，滑鼠移動不立刻把視窗重新拉回前景 */
  if (!explicit && Date.now() < escSinkCooldownUntil) return windowState;
  hoverReveal = true;
  applyWindowState('reveal-on');
  return windowState;
});
ipcMain.on('win:pointer-leave', () => scheduleNoneSettle('pointer-leave'));
ipcMain.handle('win:modal-arm', () => {
  clearNoneSettle();
  clearModalSettle();
  modalTransitionUntil = Date.now() + 450;
  return true;
});
/* 放大到桌面尺寸 / 還原 */
ipcMain.handle('win:setDesktopSize', (_e, flag) => {
  if (!mainWindow || mainWindow.isDestroyed()) return null;
  const disp = screen.getDisplayMatching(mainWindow.getBounds());
  const wa = disp.workArea || disp.bounds;
  const s = loadSettings();
  if (flag) {
    /* 記住進入佔滿前的非填滿尺寸與位置，取消時按螢幕還原 */
    const cur = mainWindow.getBounds();
    saveSettings({
      window: {
        desktopSize: true,
        prevBounds: cur,
        prevDisplayKey: displayKey(disp),
        screenBounds: rememberScreenBounds(s, disp, cur),
        bounds: { x: wa.x, y: wa.y, width: wa.width, height: wa.height }
      }
    });
    mainWindow.setBounds({ x: wa.x, y: wa.y, width: wa.width, height: wa.height });
  } else {
    const key = displayKey(disp);
    const saved = s.window && s.window.screenBounds ? s.window.screenBounds[key] : null;
    const legacy = s.window && s.window.prevBounds;
    const legacyKey = s.window && s.window.prevDisplayKey;
    const fallback = !saved && legacy && (!legacyKey || legacyKey === key) ? legacy : null;
    const restored = normalizeBoundsForDisplay(saved || fallback, disp);
    saveSettings({ window: { desktopSize: false, bounds: restored, displayId: String(disp.id) } });
    mainWindow.setBounds(restored);
  }
  return mainWindow.getBounds();
});
ipcMain.handle('win:modal', (_e, on) => {
  modalDepth = Math.max(0, modalDepth + (on ? 1 : -1));
  let lowerAfter = false;
  if (on && modalDepth === 1) {
    edgeBeforeModal = edgeActive;
    escUnpinnedUntil = 0;
    clearNoneSettle();
    clearModalSettle();
    modalTransitionUntil = Date.now() + 450;
    const s = loadSettings();
    /* 記錄進場前是否為未釘選 + none；退場仍以目前設定為準 */
    raisedForModal = !s.alwaysOnTop
      && normalizeRevealMode(s.appearance && s.appearance.revealMode) === 'none';
    if (mainWindow && !mainWindow.isDestroyed()) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      if (!mainWindow.isVisible()) mainWindow.show();
      try {
        mainWindow.moveTop();
        mainWindow.focus();
      } catch { /* ignore */ }
    }
  }
  if (!on && modalDepth === 0) {
    clearTimeout(edgeRestoreTimer);
    const s = loadSettings();
    const a = s.appearance || {};
    const revealMode = normalizeRevealMode(a.revealMode);
    /* 關閉後的短寬限內不降層，避免跨視窗點擊的 blur/pointer-leave 搶先下沉 */
    if (Date.now() < modalTransitionUntil) {
      clearModalSettle();
      const wait = Math.max(0, modalTransitionUntil - Date.now()) + 20;
      modalSettleTimer = setTimeout(() => {
        modalSettleTimer = null;
        if (modalDepth === 0) settleNoneModeAfterModal();
      }, wait);
      edgeBeforeModal = false;
      applyWindowState('modal-close-grace');
      return modalDepth > 0;
    }
    if (mainWindow && !mainWindow.isDestroyed()) {
      const b = mainWindow.getBounds();
      const c = screen.getCursorScreenPoint();
      const inside = c.x >= b.x && c.x <= b.x + b.width
        && c.y >= b.y && c.y <= b.y + b.height;
      const rawSize = Number(a.edgeTriggerSize) || 0;
      const size = rawSize > 0 ? Math.max(4, Math.min(24, rawSize)) : 0;
      const zones = edgeZonesOf(a);
      const disp = screen.getDisplayMatching(b);
      const wa = disp && (disp.workArea || disp.bounds);
      const inEdge = Boolean(size > 0 && zones.length && wa
        && edgeHitZones(c, b, wa, size, zones).length > 0);
      pointerInside = inside;
      pointerInEdge = inEdge;
      if (inside && mainWindow.isFocused()) {
        if (edgeBeforeModal) edgeActive = true;
        else hoverReveal = true;
      } else {
        edgeActive = false;
        edgeTriggered = false;
        edgeHoverAt = 0;
        hoverReveal = false;
        tempRaised = false;
        clearTimeout(tempRaiseTimer);
        lowerAfter = !s.alwaysOnTop;
      }
      /* none 模式未釘選：關完即下沉，不要求滑鼠先移出視窗 */
      if (raisedForModal && !s.alwaysOnTop && revealMode === 'none') lowerAfter = true;
    }
    edgeBeforeModal = false;
    raisedForModal = false;
  }
  applyWindowState(on ? 'modal-open' : 'modal-close');
  if (lowerAfter) lowerMainWindow();
  if (on) reassertPinnedTopmost();
  return modalDepth > 0;
});
ipcMain.handle('win:setLocked', (_e, locked) => {
  saveSettings({ appearance: { locked } });
  if (mainWindow) {
    mainWindow.setResizable(!locked);
    mainWindow.setMovable(!locked);
  }
  return locked;
});
ipcMain.handle('win:setBounds', (_e, { x, y, width, height }) => {
  if (!mainWindow) return null;
  const cur = mainWindow.getBounds();
  const next = {
    x: Number.isFinite(x) ? Math.round(x) : cur.x,
    y: Number.isFinite(y) ? Math.round(y) : cur.y,
    width: Math.max(480, Math.round(width || cur.width)),
    height: Math.max(320, Math.round(height || cur.height))
  };
  const disp = screen.getDisplayMatching(next);
  const workArea = (disp && (disp.workArea || disp.bounds)) || screen.getPrimaryDisplay().workArea;
  const clamped = workArea ? clampBoundsToWorkArea(next, workArea) : next;
  mainWindow.setBounds(clamped);
  return clamped;
});
ipcMain.handle('win:getBounds', () => (mainWindow ? mainWindow.getBounds() : null));
ipcMain.handle('win:alwaysOnTop', (_e, flag) => setAlwaysOnTop(flag));
/* 一般熱鍵（僅在行事曆取得焦點時生效）觸發一次性置頂／下沉 */
ipcMain.handle('win:raise-once', () => {
  runTrayAction('raiseOnce');
  return true;
});
/* Esc 兩段式：第一次掉釘、第二次下沉 */
/* Esc 兩段式：釘選中先掉釘，未釘選則下沉；兩段都寫入同一冷卻變數 */
function handleEscUnpin() {
  if (!mainWindow || mainWindow.isDestroyed()) return { stage: 'none' };
  if (loadSettings().alwaysOnTop) {
    setAlwaysOnTop(false);
    escUnpinnedUntil = Date.now() + ESC_COOLDOWN_MS;
    escSinkCooldownUntil = escUnpinnedUntil;
    return { stage: 'unpinned', pinned: false };
  }
  lowerMainWindow();
  escSinkCooldownUntil = Date.now() + ESC_COOLDOWN_MS;
  /* 下沉後清掉 hover／邊緣喚醒旗標，否則下一次滑到邊緣會被舊狀態擋住 */
  hoverReveal = false;
  pointerInside = false;
  pointerInEdge = false;
  edgeActive = false;
  edgeTriggered = false;
  edgeHoverAt = 0;
  tempRaised = false;
  clearTimeout(tempRaiseTimer);
  clearTimeout(edgeRestoreTimer);
  setEdgeCue(false);
  return { stage: 'lowered', pinned: false };
}
ipcMain.handle('win:esc-unpin', () => handleEscUnpin());
/* 渲染端同步目前 Ctrl/Alt 狀態，供主進程邊緣輪詢使用 */
ipcMain.on('win:modifiers', (_e, mods) => {
  modifierState = {
    ctrl: Boolean(mods && mods.ctrl),
    alt: Boolean(mods && mods.alt)
  };
});
ipcMain.on('win:dragging', (_e, on) => {
  dragActive = Boolean(on);
  if (dragActive) {
    setEdgeCue(false);
    pointerInEdge = false;
    edgeHoverAt = 0;
  }
  else {
    /* 放開滑鼠後 250ms 內不吸附，讓 move 尾包事件不再改寫落點 */
    snapSettleUntil = Date.now() + 250;
  }
});
ipcMain.handle('win:displays', () => screen.getAllDisplays().map((d) => ({
  id: String(d.id),
  label: d.label || `螢幕 ${d.id}`,
  bounds: d.bounds,
  workArea: d.workArea,
  primary: d.id === screen.getPrimaryDisplay().id
})));
ipcMain.handle('win:moveToDisplay', (_e, displayId) => {
  if (!mainWindow || mainWindow.isDestroyed()) return null;
  const target = screen.getAllDisplays().find((x) => String(x.id) === String(displayId))
    || screen.getPrimaryDisplay();
  const currentBounds = mainWindow.getBounds();
  const currentDisplay = screen.getDisplayMatching(currentBounds);
  const s = loadSettings();
  const patch = { window: { displayId: String(target.id) } };

  if (!s.window.desktopSize && !mainWindow.isMaximized() && !mainWindow.isFullScreen()) {
    patch.window.screenBounds = rememberScreenBounds(s, currentDisplay, currentBounds);
  }

  let nextBounds;
  if (s.window.desktopSize) {
    const wa = target.workArea || target.bounds;
    nextBounds = { x: wa.x, y: wa.y, width: wa.width, height: wa.height };
  } else {
    const saved = s.window.screenBounds ? s.window.screenBounds[displayKey(target)] : null;
    nextBounds = normalizeBoundsForDisplay(saved, target);
  }

  mainWindow.setBounds(nextBounds);
  patch.window.bounds = nextBounds;
  saveSettings(patch);
  return mainWindow.getBounds();
});

ipcMain.handle('shell:open', (_e, url) => {
  if (typeof url !== 'string') return { ok: false };
  /* 允許 https/http 與 Windows 設定頁（ms-settings:），避免「點了沒反應」 */
  if (/^(https?:\/\/|ms-settings:|ms-windows-store:)/i.test(url)) {
    shell.openExternal(url).catch(() => {});
    return { ok: true };
  }
  return { ok: false };
});

/* 環境偵測：Windows 內建 OCR 語言包 + PowerToys 是否安裝（本程式不依賴 PowerToys） */
ipcMain.handle('system:ocrStatus', async () => {
  const ps = [
    '$ProgressPreference = "SilentlyContinue"',
    'Add-Type -AssemblyName System.Runtime.WindowsRuntime -ErrorAction SilentlyContinue',
    'try {',
    '  [Windows.Media.Ocr.OcrEngine,Windows.Media.Ocr,ContentType=WindowsRuntime] | Out-Null',
    '  $langs = [Windows.Media.Ocr.OcrEngine]::AvailableRecognizerLanguages',
    '  $langs | ForEach-Object { "LANG:" + $_.LanguageTag }',
    '} catch { Write-Output "NO_OCR" }',
    '$cands = @(',
    '  "C:\\Program Files\\PowerToys\\PowerToys.exe",',
    '  "C:\\Program Files (x86)\\PowerToys\\PowerToys.exe",',
    '  "C:\\Program Files (x86)\\[3rdParty]\\System\\Powertoys\\PowerToys.exe",',
    '  "C:\\Program Files\\[3rdParty]\\System\\Powertoys\\PowerToys.exe",',
    '  (Join-Path $env:LOCALAPPDATA "PowerToys\\PowerToys.exe"),',
    '  (Join-Path $env:LOCALAPPDATA "Microsoft\\PowerToys\\PowerToys.exe")',
    ')',
    '$pt = $cands | Where-Object { Test-Path -LiteralPath $_ } | Select-Object -First 1',
    'if (-not $pt) {',
    '  try { $p = (Get-ItemProperty "HKLM:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\App Paths\\PowerToys.exe" -ErrorAction Stop)."(default)"; if ($p -and (Test-Path -LiteralPath $p)) { $pt = $p } } catch {}',
    '}',
    'if (-not $pt) {',
    '  try {',
    '    $ws = New-Object -ComObject WScript.Shell',
    '    $lnks = Get-ChildItem (Join-Path $env:ProgramData "Microsoft\\Windows\\Start Menu\\Programs") -Recurse -Filter "*PowerToys*.lnk" -ErrorAction Stop',
    '    foreach ($l in $lnks) { $tp = $ws.CreateShortcut($l.FullName).TargetPath; if ($tp -and (Test-Path -LiteralPath $tp)) { $pt = $tp; break } }',
    '  } catch {}',
    '}',
    'if (-not $pt) {',
    '  try { $p = (Get-ItemProperty "HKCU:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\App Paths\\PowerToys.exe" -ErrorAction Stop)."(default)"; if ($p -and (Test-Path $p)) { $pt = $p } } catch {}',
    '}',
    'if (-not $pt) {',
    '  try { $q = Get-Process -Name "PowerToys" -ErrorAction Stop | Select-Object -First 1; if ($q -and $q.Path) { $pt = $q.Path } } catch {}',
    '}',
    'if ($pt) { Write-Output ("PT:" + $pt) }',
    'try {',
    '  $k = Get-ItemProperty "HKLM:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\PowerToys*" -ErrorAction Stop',
    '  if ($k.DisplayVersion) { Write-Output ("PTVER:" + $k.DisplayVersion) }',
    '} catch {}',
    'if (-not $k) {',
    '  try {',
    '    $k = Get-ItemProperty "HKCU:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\PowerToys*" -ErrorAction Stop',
    '    if ($k.DisplayVersion) { Write-Output ("PTVER:" + $k.DisplayVersion) }',
    '  } catch {}',
    '}'
  ].join('\r\n');
  try {
    const raw = await new Promise((resolve, reject) => {
      execFile('powershell.exe',
        ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', ps],
        { timeout: 15000, windowsHide: true, maxBuffer: 1024 * 1024 },
        (err, stdout) => { if (err) reject(err); else resolve(String(stdout || '')); });
    });
    const lines = raw.split(/\r?\n/).map((x) => x.trim()).filter(Boolean);
    const languages = lines.filter((x) => x.startsWith('LANG:')).map((x) => x.slice(5));
    const ptPath = (lines.find((x) => x.startsWith('PT:')) || '').slice(3) || '';
    const ptVer = (lines.find((x) => x.startsWith('PTVER:')) || '').slice(6) || '';
    return {
      ok: languages.length > 0,
      languages,
      engine: 'WinRT OcrEngine',
      powerToys: { installed: Boolean(ptPath), path: ptPath, version: ptVer }
    };
  } catch (err) {
    return { ok: false, languages: [], message: String(err.message || err) };
  }
});

ipcMain.handle('tray:setBehavior', (_e, payload) => {
  const patch = { tray: {} };
  if (payload && typeof payload.enabled === 'boolean') patch.tray.enabled = payload.enabled;
  if (payload && payload.trigger) patch.tray.trigger = payload.trigger;
  if (payload && payload.action) patch.tray.action = payload.action;
  if (payload && payload.behaviors && typeof payload.behaviors === 'object') {
    patch.tray.behaviors = payload.behaviors;
  }
  const next = saveSettings(patch);
  createTray();
  return next.tray;
});

/* 单列热键：仅注册或解除目标 actionKey，确认成功后才写盘返回 */
/* 單列熱鍵：僅變更目標 actionKey，衝突與名單判定走共用策略模組 */
ipcMain.handle('hotkey:setOne', (_e, payload) => {
  const key = payload && payload.actionKey;
  if (!key || typeof key !== 'string') return { ok: false, reason: 'invalid' };
  const rawAccel = payload && typeof payload.accel === 'string' ? payload.accel : '';
  const scope = payload && payload.scope === 'local' ? 'local' : 'global';
  if (!rawAccel.trim()) {
    const cleared = key === 'toggle' ? registerHotkey('') : registerActionHotkey(key, '');
    if (!cleared.ok) return cleared;
    saveSettings({ [scope === 'local' ? 'hotkeyLocal' : 'hotkey']: { [key]: '' } });
    return { ok: true, accel: '', scope };
  }
  const verdict = hotkeyPolicy.decide(rawAccel, {
    taken: hotkeyTakenSignatures(key),
    overrideWarning: payload && payload.overrideWarning === true
  });
  if (verdict.decision === 'block') {
    return { ok: false, reason: verdict.errorCode, requiresConfirm: false };
  }
  if (verdict.decision === 'warn') {
    return { ok: false, reason: 'graylisted', requiresConfirm: true };
  }
  const accel = verdict.accel;
  if (scope === 'local') {
    saveSettings({ hotkeyLocal: { [key]: accel } });
    return { ok: true, accel, scope };
  }
  const result = key === 'toggle' ? registerHotkey(accel) : registerActionHotkey(key, accel);
  if (!result.ok) return result;
  saveSettings({ hotkey: { [key]: accel } });
  return { ok: true, accel, scope };
});

ipcMain.handle('hotkey:setAll', (_e, map) => {
  const clean = sanitizeHotkeyMap(map);
  const saved = saveSettings({ hotkey: clean });
  globalShortcut.unregisterAll();
  activeToggleAccel = '';
  activeActionAccels.clear();
  const failed = [];
  Object.keys(saved.hotkey || {}).forEach((actionKey) => {
    const acc = saved.hotkey[actionKey];
    if (!acc) return;
    const r = actionKey === 'toggle' ? registerHotkey(acc) : registerActionHotkey(actionKey, acc);
    if (!r.ok) failed.push({ key: actionKey, reason: r.reason });
  });
  return { ok: failed.length === 0, failed };
});

ipcMain.handle('hotkey:set', (_e, accelerator) => registerHotkey(accelerator));

ipcMain.on('bubble:open-main', (_e, payload) => {
  showMainWindow(true);
  hideBubble();
  const view = payload && payload.view;
  if (view && mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('open-view', view);
  }
});

/* 氣泡窗「新增行程」：開啟主視窗並直接進新增表單 */
ipcMain.on('bubble:new-event', () => {
  showMainWindow(true);
  hideBubble();
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('open-new-event');
});

/* 氣泡窗依內容回報高度：貼合事件數量，並維持底邊貼齊托盤圖示 */
/* 氣泡窗「從剪貼簿匯入」：開啟主視窗並直接進匯入表單 */
ipcMain.on('bubble:import', () => {
  showMainWindow(true);
  hideBubble();
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('open-import');
});

ipcMain.on('bubble:resize', (_e, height) => {
  if (!bubbleWindow || bubbleWindow.isDestroyed()) return;
  const h = Math.max(96, Math.min(640, Math.round(Number(height) || 0)));
  if (!h) return;
  const b = bubbleWindow.getBounds();
  if (Math.abs(b.height - h) < 2) return;

  let x = b.x;
  let y = b.y;
  try {
    if (tray && !tray.isDestroyed()) {
      const a = tray.getBounds();
      if (a && a.width) {
        x = Math.round(a.x + a.width / 2 - b.width / 2);
        y = Math.round(a.y - h + 2);
      }
    }
  } catch { /* ignore */ }

  const wa = screen.getDisplayMatching({ x, y, width: b.width, height: h }).workArea;
  x = Math.max(wa.x + 6, Math.min(x, wa.x + wa.width - b.width - 6));
  y = Math.max(wa.y + 6, Math.min(y, wa.y + wa.height - h - 6));
  bubbleWindow.setBounds({ x, y, width: b.width, height: h });
});

ipcMain.on('bubble:open-settings', () => {
  showMainWindow(true);
  hideBubble();
  if (mainWindow) mainWindow.webContents.send('open-settings');
});

/* 氣泡 → 主視窗編輯事件 */
ipcMain.on('bubble:edit', (_e, payload) => {
  showMainWindow(true);
  hideBubble();
  if (mainWindow) mainWindow.webContents.send('open-editor', payload);
});
ipcMain.on('bubble:hide', () => hideBubble('renderer-hide'));

/* 一般熱鍵：顯示／隱藏今日行程氣泡 */
ipcMain.on('bubble:keep', () => {
  bubbleOpen = true;
  bubbleHovering = true;
  cancelHideBubble();
});

/* ==================================================================
 * 生命週期
 * ================================================================== */
/* 單實例鎖：重複點擊圖示時只把既有視窗叫出來，不再開第二個行程 */
/* 受管控環境可能因權限被拒（Error code 5）而拿不到鎖，此時照常啟動，不可直接退出 */
let singleInstance = true;
try {
  singleInstance = app.requestSingleInstanceLock() !== false; /* false: secondary instance; undefined: no lock available, continue */
} catch {
  singleInstance = true;
}
if (!singleInstance) {
  app.quit();
} else {
  app.on('second-instance', () => showMainWindow(true));
}

app.whenReady().then(() => {
  if (!singleInstance) return;
  const s = loadSettings();
  nativeTheme.themeSource = (s.appearance && s.appearance.theme === 'light') ? 'light' : 'dark';
  setMainLocale(s.appearance && s.appearance.locale);
  createMainWindow();
  screen.on('display-metrics-changed', () => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    if (mainWindow.isMaximized() || mainWindow.isFullScreen()) return;
    const b = mainWindow.getBounds();
    const disp = screen.getDisplayMatching(b);
    const next = clampBoundsToWorkArea(b, disp.workArea || disp.bounds);
    if (next.x !== b.x || next.y !== b.y || next.width !== b.width || next.height !== b.height) {
      mainWindow.setBounds(next);
      /* 座標修正時同步更新該螢幕的 screenBounds，避免只改 bounds 造成下次回到預設位置 */
      if (!loadSettings().window.desktopSize) {
        saveSettings({
          window: {
            bounds: next,
            displayId: String(disp.id),
            screenBounds: rememberScreenBounds(null, disp, next)
          }
        });
      }
    }
  });
  const savedHotkeys = sanitizeHotkeyMap(loadSettings().hotkey || {});
  Object.keys(savedHotkeys).forEach((actionKey) => {
    const acc = savedHotkeys[actionKey];
    if (!acc) return;
    if (actionKey === 'toggle') registerHotkey(acc);
    else registerActionHotkey(actionKey, acc);
  });
  createTray();
  initializeMainWindowRuntime('startup');
  /* ready-to-show 正常會立即顯示；若渲染進程延遲或視窗未映射，1.5 秒後兜底顯示 */
  setTimeout(() => {
    if (!mainWindowShown && mainWindow && !mainWindow.isDestroyed()) showMainWindowInactive();
  }, 1500);
  /* 其他托盤動作熱鍵（可留空） */
});

app.on('window-all-closed', () => app.quit());
app.on('will-quit', () => {
  /* 退出前同步補寫一次，避免 500ms 防抖窗口內關機丟失最後位置 */
  persistWindowBounds();
  clearTimeout(saveTimer);
  globalShortcut.unregisterAll();
  clearInterval(edgePollTimer);
  clearTimeout(edgeRestoreTimer);
  if (tray) { tray.destroy(); tray = null; }
});
