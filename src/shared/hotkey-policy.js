'use strict';

/*
 * 熱鍵策略模組（純函式，不依賴 Electron）。
 * 供主進程、設定頁與單元測試共用，避免各檔自行以字串比對造成判定漂移。
 * 修飾鍵只認 Ctrl／Control、Alt、Shift、Super，排序固定為 Ctrl → Alt → Shift → Super。
 * 全案統一使用 Ctrl 寫法，不使用其他平台的修飾鍵名稱。
 */

/* 修飾鍵別名表：僅接受下列五種寫法，其餘一律視為不支援的修飾鍵 */
const MODIFIER_ALIASES = {
  ctrl: 'Ctrl',
  control: 'Ctrl',
  alt: 'Alt',
  shift: 'Shift',
  super: 'Super'
};

/* 修飾鍵固定排序 */
const MODIFIER_ORDER = ['Ctrl', 'Alt', 'Shift', 'Super'];

/* 主鍵別名表：統一為 Electron accelerator 可辨識的名稱 */
const KEY_ALIASES = {
  space: 'Space',
  spacebar: 'Space',
  up: 'Up',
  arrowup: 'Up',
  down: 'Down',
  arrowdown: 'Down',
  left: 'Left',
  arrowleft: 'Left',
  right: 'Right',
  arrowright: 'Right',
  enter: 'Return',
  return: 'Return',
  escape: 'Escape',
  esc: 'Escape',
  tab: 'Tab',
  backspace: 'Backspace',
  delete: 'Delete',
  del: 'Delete',
  insert: 'Insert',
  home: 'Home',
  end: 'End',
  pageup: 'PageUp',
  pagedown: 'PageDown',
  '-': '-',
  '=': '=',
  ',': ',',
  '.': '.',
  '/': '/',
  ';': ';',
  "'": "'",
  '[': '[',
  ']': ']',
  '\\': '\\',
  '`': '`'
};

/* 黑名單（硬攔截）：作業系統與桌面殼層保留鍵，以正規化簽章比對 */
const BLACKLIST_SIGNATURES = new Set([
  'ctrl+alt+delete',
  'ctrl+shift+escape',
  'alt+tab',
  'alt+shift+tab',
  'alt+escape',
  'alt+f4'
]);

/* 灰名單（警示／需二次確認） */
const GRAYLIST_SIGNATURES = new Set([
  'ctrl+c',
  'ctrl+v',
  'ctrl+x',
  'ctrl+z',
  'ctrl+y',
  'ctrl+a',
  'ctrl+f',
  'ctrl+s',
  'ctrl+w',
  'ctrl+t',
  'ctrl+n',
  'ctrl+shift+t',
  'ctrl+tab',
  'ctrl+shift+tab',
  'alt+space',
  'f1',
  'f5',
  'f11',
  'f12'
]);

/* 功能鍵：允許單獨存在，但仍屬灰名單風險區間 */
function isFunctionKey(key) {
  return /^f([1-9]|1[0-9]|2[0-4])$/i.test(String(key || '').toUpperCase());
}

/* 主鍵正規化：無法辨識時回傳空字串 */
function normalizeKey(rawKey) {
  const key = String(rawKey === null || rawKey === undefined ? '' : rawKey).trim();
  if (!key) return '';
  if (/^[a-z]$/i.test(key)) return key.toUpperCase();
  if (/^[0-9]$/.test(key)) return key;
  if (isFunctionKey(key.toUpperCase())) return key.toUpperCase();
  const alias = KEY_ALIASES[key.toLowerCase()];
  return alias || '';
}

/*
 * 正規化單一組合鍵。
 * 回傳 { ok, accel, signature, reason }：
 *   reason 'ok'                   合法且通過修飾鍵檢查
 *   reason 'empty'                空輸入
 *   reason 'invalid'              主鍵無法辨識
 *   reason 'unsupported-modifier' 出現 Ctrl／Control／Alt／Shift／Super 以外的修飾鍵
 *   reason 'no-modifier'          無修飾鍵（單鍵或純修飾鍵），由呼叫端歸入黑名單
 */
function normalizeAccel(raw) {
  const parts = String(raw === null || raw === undefined ? '' : raw)
    .split('+')
    .map((piece) => piece.trim())
    .filter(Boolean);
  if (!parts.length) return { ok: false, accel: '', signature: '', reason: 'empty' };

  const lastPiece = parts[parts.length - 1];
  if (parts.length === 1 && Object.prototype.hasOwnProperty.call(MODIFIER_ALIASES, lastPiece.toLowerCase())) {
    /* 純修飾鍵（Ctrl／Alt／Shift／Super）不可作為熱鍵，歸入黑名單 */
    return { ok: false, accel: '', signature: '', reason: 'pure-modifier' };
  }

  const key = normalizeKey(lastPiece);
  if (!key) return { ok: false, accel: '', signature: '', reason: 'invalid' };

  const mods = new Set();
  for (const piece of parts.slice(0, -1)) {
    const low = piece.toLowerCase();
    if (low === 'ctrl' || low === 'control') mods.add('Ctrl');
    else if (low === 'alt') mods.add('Alt');
    else if (low === 'shift') mods.add('Shift');
    else if (low === 'super') mods.add('Super');
    else if (low.indexOf('ctrl') !== -1 || low.indexOf('control') !== -1) {
      /* 存量設定遷移：舊平台修飾鍵寫法一律歸一為 Ctrl，避免既有熱鍵被清空 */
      mods.add('Ctrl');
    } else {
      return { ok: false, accel: '', signature: '', reason: 'unsupported-modifier' };
    }
  }

  const ordered = MODIFIER_ORDER.filter((mod) => mods.has(mod));
  const accel = ordered.concat(key).join('+');
  const signature = accel.toLowerCase();

  if (!ordered.length && !isFunctionKey(key)) {
    return { ok: false, accel, signature, reason: 'no-modifier' };
  }
  return { ok: true, accel, signature, reason: 'ok' };
}

/* 取正規化簽章，供比對是否重複佔用 */
function signatureOf(raw) {
  return normalizeAccel(raw).signature;
}

/* 黑名單命中原因，未命中回傳空字串 */
function blacklistReason(raw) {
  const norm = normalizeAccel(raw);
  if (norm.reason === 'no-modifier' || norm.reason === 'pure-modifier') return 'single-key';
  if (!norm.ok) return '';
  if (BLACKLIST_SIGNATURES.has(norm.signature)) return 'system-reserved';
  if (norm.signature.split('+').indexOf('super') !== -1) return 'super-combo';
  return '';
}

function isBlacklisted(raw) {
  return Boolean(blacklistReason(raw));
}

function isGraylisted(raw) {
  const norm = normalizeAccel(raw);
  return norm.ok && GRAYLIST_SIGNATURES.has(norm.signature);
}

/*
 * 綜合判定，順序由高到低：
 *   1) 正規化失敗            -> block / invalid
 *   2) 黑名單                -> block / reserved
 *   3) 已確認或同頁佔用簽章   -> block / duplicate
 *   4) 灰名單                -> warn / graylisted（需二次確認）；帶 overrideWarning 才轉 allow
 *   5) 其餘                  -> allow / none
 * options：{ taken: string[], overrideWarning: boolean }
 */
function decide(raw, options) {
  const opt = options && typeof options === 'object' ? options : {};
  const norm = normalizeAccel(raw);
  const base = { accel: norm.accel, signature: norm.signature, requiresConfirm: false, overridden: false };

  if (!norm.ok) {
    /* 無修飾鍵（單鍵或純修飾鍵）歸入黑名單硬攔截，其餘視為格式無效 */
    const errorCode = (norm.reason === 'no-modifier' || norm.reason === 'pure-modifier') ? 'reserved' : 'invalid';
    return Object.assign(base, { decision: 'block', errorCode, reason: norm.reason });
  }

  const blackReason = blacklistReason(norm.accel);
  if (blackReason) {
    return Object.assign(base, { decision: 'block', errorCode: 'reserved', reason: blackReason });
  }

  const taken = Array.isArray(opt.taken) ? opt.taken : [];
  const duplicated = taken.some((sig) => String(sig || '').toLowerCase() === norm.signature);
  if (duplicated) {
    return Object.assign(base, { decision: 'block', errorCode: 'duplicate', reason: 'duplicate' });
  }

  if (GRAYLIST_SIGNATURES.has(norm.signature)) {
    if (opt.overrideWarning === true) {
      return Object.assign(base, { decision: 'allow', errorCode: 'graylisted', reason: 'graylisted', overridden: true });
    }
    return Object.assign(base, { decision: 'warn', errorCode: 'graylisted', reason: 'graylisted', requiresConfirm: true });
  }

  return Object.assign(base, { decision: 'allow', errorCode: 'none', reason: 'none' });
}

/*
 * 匯入／還原清洗：逐列走同一套正規化與黑名單剔除。
 * 違規列清為空字串且不中斷其餘列；灰名單列保留原值但標記需提示；重複簽章只保留首見列。
 * 回傳 { map, blocked, warnings }
 */
function sanitizeHotkeyMapDetailed(map) {
  const source = map && typeof map === 'object' ? map : {};
  const out = {};
  const blocked = [];
  const warnings = [];
  const seen = new Set();

  Object.keys(source).forEach((actionKey) => {
    const raw = source[actionKey];
    if (typeof raw !== 'string' || !raw.trim()) {
      out[actionKey] = '';
      return;
    }
    const norm = normalizeAccel(raw);
    if (!norm.ok) {
      out[actionKey] = '';
      blocked.push({ actionKey, accel: norm.accel, reason: norm.reason });
      return;
    }
    const blackReason = blacklistReason(norm.accel);
    if (blackReason) {
      out[actionKey] = '';
      blocked.push({ actionKey, accel: norm.accel, reason: blackReason });
      return;
    }
    if (seen.has(norm.signature)) {
      out[actionKey] = '';
      blocked.push({ actionKey, accel: norm.accel, reason: 'duplicate' });
      return;
    }
    seen.add(norm.signature);
    out[actionKey] = norm.accel;
    if (GRAYLIST_SIGNATURES.has(norm.signature)) {
      warnings.push({ actionKey, accel: norm.accel, reason: 'graylisted' });
    }
  });

  return { map: out, blocked, warnings };
}

/* 只取清洗後的熱鍵表 */
function sanitizeHotkeyMap(map) {
  return sanitizeHotkeyMapDetailed(map).map;
}

/* 瀏覽器端掛到 window.CW，Node 端以 module.exports 匯出，兩邊共用同一份判定 */
const hotkeyPolicy = {
  MODIFIER_ORDER,
  BLACKLIST_SIGNATURES,
  GRAYLIST_SIGNATURES,
  normalizeKey,
  normalizeAccel,
  signatureOf,
  blacklistReason,
  isBlacklisted,
  isGraylisted,
  decide,
  sanitizeHotkeyMapDetailed,
  sanitizeHotkeyMap
};

if (typeof window !== 'undefined') {
  window.CW = window.CW || {};
  window.CW.hotkeyPolicy = hotkeyPolicy;
}

if (typeof module === 'object' && module.exports) {
  module.exports = hotkeyPolicy;
}