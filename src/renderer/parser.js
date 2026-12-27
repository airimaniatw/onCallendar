'use strict';

/* 自然語言 → 行程草稿；以及 RRULE 產生 */
window.CW = window.CW || {};

window.CW.parser = (function () {
  const pad = (n) => String(n).padStart(2, '0');
  const CN_NUM = { 零: 0, 一: 1, 二: 2, 兩: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10 };

  function cnToNum(s) {
    if (!s) return NaN;
    if (/^\d+$/.test(s)) return Number(s);
    if (s === '十') return 10;
    if (s.length === 2 && s[0] === '十') return 10 + (CN_NUM[s[1]] || 0);
    if (s.length === 2 && s[1] === '十') return (CN_NUM[s[0]] || 0) * 10;
    if (s.length === 3 && s[1] === '十') return (CN_NUM[s[0]] || 0) * 10 + (CN_NUM[s[2]] || 0);
    return CN_NUM[s] !== undefined ? CN_NUM[s] : NaN;
  }

  /* 未解析出標題時的預設值，跟隨目前語系 */
  function defaultEventTitle() {
    const t = (typeof window !== 'undefined' && window.CW && window.CW.t) || null;
    return (t && t.defaultEventTitle) || '新行程';
  }

  function addDays(d, n) {
    const x = new Date(d);
    x.setDate(x.getDate() + n);
    return x;
  }

  /* OCR 常在中文之間插入空白；僅壓縮中日韓字元之間的空白，保留英文詞間空格。 */
  function compactOcrText(value) {
    return String(value || '')
      .replace(/([\u3400-\u9FFF])[ \t\u00A0\u3000]+(?=[\u3400-\u9FFF])/g, '$1')
      .replace(/([\u3400-\u9FFF])[ \t\u00A0\u3000]+(?=[，。、；：！？,.;:!?])/g, '$1')
      .replace(/([，。、；：！？,.;:!?])[ \t\u00A0\u3000]+(?=[\u3400-\u9FFF])/g, '$1')
      .replace(/\s+/g, ' ')
      .trim();
  }

  /* 簡體容錯表：只在 normalizeOcrText 入口轉換一次，詞庫與抽取流程一律使用繁體。
     以碼位書寫，讓原始碼本身不再出現簡體字面量。 */
  const SIMPLIFIED_MAP = [
    ['\u9910\u5385', '\u9910\u5ef3'],   /* restaurant */
    ['\u6d3b\u52a8', '\u6d3b\u52d5'],   /* activity */
    ['\u5730\u70b9', '\u5730\u9ede'],   /* location */
    ['\u65f6\u95f4', '\u6642\u9593'],   /* time */
    ['\u4e3b\u529e', '\u4e3b\u8fa6'],   /* organizer */
    ['\u534f\u529e', '\u5354\u8fa6'],   /* co-organizer */
    ['\u8d5e\u52a9', '\u8d0a\u52a9'],   /* sponsor */
    ['\u5907\u6ce8', '\u5099\u8a3b'],   /* remark */
    ['\u8bf4\u660e', '\u8aaa\u660e'],   /* note */
    ['\u7968\u4ef7', '\u7968\u50f9'],   /* ticket price */
    ['\u8d2d\u7968', '\u8cfc\u7968'],   /* ticket purchase */
    ['\u63a5\u9a73', '\u63a5\u99c1'],   /* shuttle */
    ['\u540d\u79f0', '\u540d\u7a31'],   /* name */
    ['\u6807\u9898', '\u6a19\u984c'],   /* title */
    ['\u4e3b\u9898', '\u4e3b\u984c'],   /* subject */
    ['\u573a\u9986', '\u5834\u9928'],   /* venue */
    ['\u573a\u5730', '\u5834\u5730'],   /* site */
    ['\u4f1a\u573a', '\u6703\u5834'],   /* hall */
    ['\u5c55\u573a', '\u5c55\u5834'],   /* exhibition site */
    ['\u7535\u8bdd', '\u96fb\u8a71'],   /* phone */
    ['\u5f00\u59cb', '\u958b\u59cb'],   /* begin */
    ['\u7ed3\u675f', '\u7d50\u675f'],   /* end */
    ['\u5f00\u5e55', '\u958b\u5e55'],   /* opening */
    ['\u95ed\u9986', '\u9589\u9928'],   /* closing */
    ['\u5f00\u573a', '\u958b\u5834'],   /* doors open */
    ['\u53c2\u89c2', '\u53c3\u89c0'],   /* visit */
    ['\u8425\u4e1a', '\u71df\u696d'],   /* business hours */
    ['\u4e3e\u529e', '\u8209\u8fa6'],   /* hold event */
    ['\u5f00\u653e', '\u958b\u653e'],   /* open */
    ['\u5c55\u89c8', '\u5c55\u89bd'],   /* exhibition */
    ['\u53f7', '\u865f'],               /* number suffix */
    ['\u697c', '\u6a13'],               /* floor */
    ['\u70b9', '\u9ede'],               /* o'clock */
    ['\u65f6', '\u6642']                /* hour */
  ];

  function toTraditional(value) {
    let out = String(value == null ? '' : value);
    for (const pair of SIMPLIFIED_MAP) {
      if (out.indexOf(pair[0]) !== -1) out = out.split(pair[0]).join(pair[1]);
    }
    return out;
  }

  /* 欄位標籤單一真源：繁體為主，英文保留相容；簡體由入口轉換，這裡不列簡體重複項。 */
  const LABELS = {
    date: [
      '活動日期時間', '活動日期', '活動期間', '活動時間', '展覽期間', '展出日期',
      '展覽日期', '演出日期', '舉辦日期', '開放日期', '有效日期', '展期', '期間', '日期',
      'DATE & TIME', 'EVENT DATES', 'EVENT DATE', 'DATE RANGE', 'EXHIBITION PERIOD',
      'EVENT PERIOD', 'DATES', 'DATE', 'PERIOD', 'DURATION', 'FROM', 'UNTIL', 'THROUGH'
    ],
    time: [
      '開放參觀時間', '開放時間', '營業時間', '入場時間', '開場時間', '開演時間',
      '開始時間', '結束時間', '終演時間', '閉館時間', '參觀時間', '演出時間', '活動時間', '時間',
      'CHECK-IN', 'CHECKIN', 'DOORS', 'OPENING', 'OPEN', 'START', 'END',
      'FROM', 'UNTIL', 'TIME', 'DURATION'
    ],
    location: [
      '活動展間', '活動場地', '活動地點', '展覽地點', '展覽場地', '演出地點', '演出場地',
      '舉辦地點', '地點資訊', '地點', '地址', '會場', '展場', '場館', '場地',
      'EVENT LOCATION', 'EVENT VENUE', 'EXHIBITION VENUE', 'LOCATION', 'VENUE',
      'ADDRESS', 'PLACE', 'HALL', 'ROOM', 'FLOOR', 'BUILDING'
    ],
    title: [
      '活動名稱', '活動標題', '標題', '主題', '名稱', 'MEETING',
      'EVENT NAME', 'TITLE', 'SUBJECT'
    ],
    restaurant: ['餐廳', '店名', '店家', 'ORGANIZER', 'HOST'],
    note: ['注意事項', '備註', '附註', '說明', 'NOTES', 'NOTE', 'REMARKS', 'TBD']
  };

  const DATE_LABELS = LABELS.date;
  const TIME_LABELS = LABELS.time;
  const LOCATION_LABELS = LABELS.location;
  const TITLE_LABELS = LABELS.title;
  const NOTE_LABELS = LABELS.note;
  const INLINE_TITLE_LABELS = LABELS.title;
  const INLINE_PLACE_LABELS = LABELS.location;
  const INLINE_NOTE_LABELS = LABELS.note.concat(LABELS.restaurant);
  const INLINE_RESTAURANT_LABELS = LABELS.restaurant;
  const INLINE_TIME_LABELS = LABELS.time.concat(LABELS.date);

  const VENUE_HINTS = [
    '展演館', '展演中心', '文化中心', '音樂廳', '劇院', '場館', '中心', '廳', '館',
    'venue', 'park', 'garden', 'center', 'centre', 'hall', 'museum', 'gallery',
    'theater', 'theatre', 'auditorium', 'plaza', 'building', 'room', 'floor', 'meeting', 'checkin', 'check-in'
  ];
  const LOCATION_NEGATIVE_HINTS = [
    '票價', '座位', '交通', '接駁', '售票', '購票',
    '主辦', '協辦', '贊助', '特別感謝', '公司', '電話'
  ];
  const NOTE_HINTS = ['注意事項', '附註'];
  const DATE_CORE = '(\\d{4})\\s*[.\\-/年·・]\\s*(\\d{1,2})\\s*[.\\-/月·・]\\s*(\\d{1,2})\\s*[日號]?';
  const TIME_CORE = '(\\d{1,2})\\s*[:：]\\s*(\\d{2})(?!\\d)';
  const SHORT_DATE_RE = /(?:^|[^\d])\d{1,2}\s*[\/\-.]\s*\d{1,2}\s*(?:\([^)]*\)|（[^）]*）)?/g;

  function resolveBaseDate(value) {
    if (value instanceof Date && !isNaN(value.getTime())) return new Date(value.getTime());
    if (typeof value === 'string' || typeof value === 'number') {
      const d = new Date(value);
      if (!isNaN(d.getTime())) return d;
    }
    return new Date();
  }

  function normalizeOcrText(raw) {
    const original = toTraditional(String(raw == null ? '' : raw));
    const text = original
      .replace(/\r\n?/g, '\n')
      .replace(/[：﹕]/g, ':')
      /* 中文標籤後的雙冒號折成單冒號；URL 的 :// 不受影響。 */
      .replace(/([\u3400-\u9FFF]{1,12})[ \t\u00A0\u3000]*::+[ \t\u00A0\u3000]*/g, '$1:')
      .replace(/[ \t\u00A0\u3000]+/g, ' ')
      .replace(/([\u3400-\u9FFF])[ \t\u00A0\u3000]+(?=[\u3400-\u9FFF])/g, '$1')
      .replace(/([\u3400-\u9FFF])[ \t\u00A0\u3000]+(?=[，。、；：！？,.;:!?])/g, '$1')
      .replace(/([，。、；：！？,.;:!?])[ \t\u00A0\u3000]+(?=[\u3400-\u9FFF])/g, '$1')
      .replace(/ *\n */g, '\n')
      .trim();
    return {
      text,
      lines: text.split('\n').map((s) => s.trim()).filter(Boolean),
      original
    };
  }

  function makeLocalDate(y, m, d) {
    const dt = new Date(y, m - 1, d);
    return dt.getFullYear() === y && dt.getMonth() === m - 1 && dt.getDate() === d ? dt : null;
  }

  function escapeRegExp(value) {
    return String(value || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }

  function labelKey(name) {
    return String(name || '').replace(/\s/g, '').toLowerCase();
  }

  /* 把標籤詞庫組成單一正則片段；含空白的英文標籤（EVENT NAME）允許任意空白。 */
  function labelPattern(names) {
    return (Array.isArray(names) ? names : [])
      .filter(Boolean)
      .map((name) => String(name))
      .sort((a, b) => b.length - a.length)
      .map((name) => escapeRegExp(name).replace(/\s+/g, '\\s*'))
      .join('|');
  }

  function inlineLabelPattern() {
    const all = INLINE_TITLE_LABELS
      .concat(INLINE_RESTAURANT_LABELS, INLINE_PLACE_LABELS, INLINE_NOTE_LABELS, INLINE_TIME_LABELS)
      .filter(Boolean);
    return labelPattern(all);
  }

  /* 行內欄位解析：單行與多行共用，逐行切「標籤：值」，標籤前的內容視為標題。 */
  function parseInlineFields(text) {
    const normalized = normalizeOcrText(text);
    const lines = normalized.lines;
    if (!lines.length) return null;

    const labelRe = new RegExp('(' + inlineLabelPattern() + ')\\s*(?:::|[:：｜|])\\s*', 'gi');
    const fields = {};
    const head = [];
    let labelSeen = false;
    lines.forEach((line) => {
      const hits = [...line.matchAll(labelRe)];
      if (!hits.length) {
        if (!labelSeen) head.push(line);
        return;
      }
      labelSeen = true;
      if (!head.length && hits[0].index > 0) head.push(line.slice(0, hits[0].index).trim());
      hits.forEach((hit, i) => {
        const end = i + 1 < hits.length ? hits[i + 1].index : line.length;
        const key = labelKey(hit[1]);
        const value = trimLabelValue(line.slice(hit.index + hit[0].length, end));
        if (value && !fields[key]) fields[key] = value;
      });
    });
    if (!labelSeen) return null;

    const pick = function () {
      for (let i = 0; i < arguments.length; i += 1) {
        const value = fields[labelKey(arguments[i])];
        if (value) return value;
      }
      return '';
    };
    const headText = compactOcrText(head.join(' '));
    let title = headText;
    let detail = '';
    const split = /^(.{2,20}?)為/.exec(headText);
    if (headText.length > 20 && split && split[1].length <= 12) {
      title = split[1];
      detail = headText.slice(split[1].length);
    }

    const location = compactOcrText(pick.apply(null, LABELS.location));
    const organizer = compactOcrText(pick.apply(null, LABELS.restaurant));
    const description = [detail, organizer ? '主辦單位：' + organizer : ''].filter(Boolean).join('\n');
    return { title, location, organizer, description };
  }

  /* 值裡若接了下一個標籤，只保留前段，避免「A館 備註:B館」整串被吃進地點。 */
  function trimLabelValue(value) {
    const src = String(value || '').trim();
    if (!src) return '';
    /* 只有「標籤 + 分隔符」才算下一個欄位；避免 HQ Room 3 的 Room 被當成標籤截斷。 */
    const re = new RegExp('(?:^|\\s)(?:' + inlineLabelPattern() + ')\\s*(?:::|[:：｜|])', 'i');
    const hit = re.exec(src);
    if (!hit) return src;
    if (hit.index === 0) return '';
    const head = src.slice(0, hit.index).trim();
    return head.replace(/[，,。;；\s]+$/, '');
  }

  /* 依標籤切出欄位值；遇到下一個標籤就停止，避免單行 OCR 的後續欄位被吃進前一個值。 */
  function extractLabeledSegments(text, labels) {
    const src = String(text || '');
    const pattern = labelPattern(labels);
    if (!pattern) return [];
    const re = new RegExp('(' + pattern + ')\\s*[:：]?\\s*', 'gi');
    const hits = [...src.matchAll(re)];
    return hits.map((hit, i) => {
      const end = i + 1 < hits.length ? hits[i + 1].index : src.length;
      return {
        label: labelKey(hit[1]),
        value: src.slice(hit.index + hit[0].length, end).trim()
      };
    });
  }

  /* 只做保守正規化：雙冒號與 4 位數字時間區間；不碰 1F/IF 等樓層字樣。 */
  function normalizeTimeText(value) {
    return String(value || '')
      .replace(/(\d{1,2})\s*[:：]\s*[:：]\s*(\d{2})(?!\d)/g, '$1:$2')
      .replace(/(^|[^\d])(\d{2})(\d{2})\s*[-–—~～至到－]\s*(\d{2})(\d{2})(?!\d)/g, '$1$2:$3-$4:$5');
  }

  /* 時間欄位抽取器（唯一實作）：支援「09:00-18:00」「09:00 of same day」「9:30 AM」。 */
  function extractLabeledTimeRange(text) {
    const fields = extractLabeledSegments(text, TIME_LABELS);
    if (!fields.length) return null;
    let start = null;
    let end = null;
    let explicitEnd = false;
    fields.forEach((field) => {
      const times = [];
      const re = /(\d{1,2})\s*[:：]\s*(\d{2})(?!\d)/g;
      let hit;
      const value = normalizeTimeCandidate(field.value);
      while ((hit = re.exec(value))) {
        const hm = to24Hour(null, hit[1], hit[2]);
        if (hm) times.push(hm);
      }
      if (!times.length) return;
      const isEnd = /end|結束|終演|閉館/.test(field.label);
      const isStart = /start|開始|開演|open|door|開場|check-?in/.test(field.label);
      if (times.length >= 2) {
        if (start == null) start = times[0];
        if (end == null) end = times[1];
        explicitEnd = true;
      } else if (isEnd) {
        if (end == null) end = times[0];
        explicitEnd = true;
      } else if (isStart) {
        start = times[0];
      } else if (start == null) {
        start = times[0];
      }
    });
    if (start == null && end == null) {
      return { startTime: null, endTime: null, matched: false, allDay: false, labelSeen: true, explicitEnd: false };
    }
    return { startTime: start, endTime: end, matched: true, allDay: false, labelSeen: true, explicitEnd };
  }

  /* 日期候選正規化：只在數字與日期分隔符之間壓縮空白，不碰一般文字。 */
  function normalizeDateCandidate(value) {
    return String(value || '')
      .replace(/[０-９]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xFEE0))
      .replace(/(\d)\s*([.\-/年·・])\s*/g, '$1$2')
      .replace(/([年·・.\-/])\s+(?=\d)/g, '$1')
      .replace(/[.．。·・]/g, '/')
      .replace(/(\d)\s*\|\s*(?=\d)/g, '$1/')
      .replace(/[－–—~～]/g, '-')
      .replace(/(^|[\s年月的-])(\d)\s+(\d)\s+(\d)\s+(\d)(?=$|[\s年月日-])/g, '$1$2$3$4$5')
      .replace(/(^|[\s年月的-])(\d)\s+(\d)(?=$|[\s年月日-])/g, '$1$2$3')
      .replace(/(^|[\s年月的\-\/])(\d{1,2})\s+(\d{1,2})(?=$|[\s年月日-])/g, '$1$2/$3')
      .replace(/\s*\/\s*/g, '/');
  }

  function dateTokenParts(token) {
    token = String(token || '').replace(/\s+/g, '');
    let m = /^(\d{4})年(\d{1,2})月(\d{1,2})日?$/.exec(token);
    if (m) return { y: Number(m[1]), m: Number(m[2]), d: Number(m[3]), hasYear: true };
    m = /^(\d{2,4})[-\/](\d{1,2})[-\/](\d{1,2})$/.exec(token);
    if (m) return { y: Number(m[1]), m: Number(m[2]), d: Number(m[3]), hasYear: true };
    m = /^(\d{8})$/.exec(token);
    if (m) return { y: Number(token.slice(0, 4)), m: Number(token.slice(4, 6)), d: Number(token.slice(6, 8)), hasYear: true };
    m = /^(\d{1,2})月(\d{1,2})日?$/.exec(token);
    if (m) return { y: null, m: Number(m[1]), d: Number(m[2]), hasYear: false };
    m = /^(\d{1,2})[-\/](\d{1,2})$/.exec(token);
    if (m) return { y: null, m: Number(m[1]), d: Number(m[2]), hasYear: false };
    return null;
  }

  /* 民國年依日期結構判斷：1～200 視為民國年，避免一般三位數字被誤判。 */
  function dateYear(parts, base) {
    if (!parts.hasYear) return base.getFullYear();
    let y = parts.y;
    if (y >= 1 && y <= 200) y += 1911;
    else if (y < 100) y += 2000;
    return y;
  }

  function hasTimeToken(value) {
    return new RegExp(TIME_CORE, 'i').test(value) || /(?:上午|下午|晚上|早上|中午)?\s*\d{1,2}\s*[點時]/.test(value);
  }

  function matchDateRange(text, baseDate) {
    const raw = String(text || '');
    const base = baseDate instanceof Date && !isNaN(baseDate.getTime()) ? baseDate : null;
    if (!base) return { startDate: null, endDate: null, allDay: true, matched: false };
    const masked = normalizeDateCandidate(raw);
    const allDay = !hasTimeToken(raw);
    const token = '(?:\\d{4}年\\d{1,2}月\\d{1,2}日?|\\d{2,4}[-\\/]\\d{1,2}[-\\/]\\d{1,2}|\\d{8}|\\d{1,2}月\\d{1,2}日?|\\d{1,2}[-\\/]\\d{1,2})';

    const timedRange = new RegExp('(' + token + ')\\s+\\d{1,2}:\\d{2}\\s*(?:至|到|-|－|–|—)\\s*(' + token + ')\\s+\\d{1,2}:\\d{2}').exec(masked);
    if (timedRange) {
      const a = dateTokenParts(timedRange[1]);
      const b = dateTokenParts(timedRange[2]);
      if (a && b) {
        const sy = dateYear(a, base);
        const sd = makeLocalDate(sy, a.m, a.d);
        let ey = b.hasYear ? dateYear(b, base) : sy;
        let ed = makeLocalDate(ey, b.m, b.d);
        if (sd && ed) {
          if (!b.hasYear && ed < sd) {
            ey += 1;
            ed = makeLocalDate(ey, b.m, b.d);
          }
          if (ed && ed >= sd) {
            return { startDate: ymd(sd), endDate: ymd(ed), allDay: false, matched: true };
          }
        }
      }
    }

    const range = new RegExp('(' + token + ')\\s*(?:至|到|-|－|–|—)\\s*(' + token + ')').exec(masked);
    if (range) {
      const a = dateTokenParts(range[1]);
      const b = dateTokenParts(range[2]);
      if (a && b) {
        const sy = dateYear(a, base);
        const sd = makeLocalDate(sy, a.m, a.d);
        let ey = b.hasYear ? dateYear(b, base) : sy;
        let ed = makeLocalDate(ey, b.m, b.d);
        if (sd && ed) {
          if (!b.hasYear && ed < sd) {
            ey += 1;
            ed = makeLocalDate(ey, b.m, b.d);
          }
          if (ed && ed >= sd) {
            return { startDate: ymd(sd), endDate: ymd(ed), allDay, matched: true };
          }
        }
      }
    }

    const single = new RegExp(token).exec(masked);
    if (single) {
      const a = dateTokenParts(single[0]);
      const dt = a ? makeLocalDate(dateYear(a, base), a.m, a.d) : null;
      if (dt) return { startDate: ymd(dt), endDate: ymd(dt), allDay, matched: true };
    }

    const relative = (days) => {
      const dt = addDays(base, days);
      return { startDate: ymd(dt), endDate: ymd(dt), allDay, matched: true };
    };
    if (/大後天/.test(raw)) return relative(3);
    if (/後天/.test(raw)) return relative(2);
    if (/明天|明日/.test(raw)) return relative(1);
    if (/今天|今日/.test(raw)) return relative(0);

    let m = /(下下|下|本|這)?\s*(?:週|周|星期|禮拜)\s*([一二三四五六日天1-7])/.exec(raw);
    if (m) {
      const map = { 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 日: 0, 天: 0 };
      const target = map[m[2]] !== undefined ? map[m[2]] : (Number(m[2]) % 7);
      const today = new Date(base.getTime());
      today.setHours(0, 0, 0, 0);
      let diff = (target - today.getDay() + 7) % 7;
      if (m[1] === '下') diff += 7;
      if (m[1] === '下下') diff += 14;
      if (!m[1] && diff === 0) diff = 7;
      const dt = addDays(today, diff);
      return { startDate: ymd(dt), endDate: ymd(dt), allDay, matched: true };
    }

    m = /(?:^|[^\d])(\d{1,2})\s*日/.exec(masked);
    if (m) {
      const dt = makeLocalDate(base.getFullYear(), base.getMonth() + 1, Number(m[1]));
      if (dt) return { startDate: ymd(dt), endDate: ymd(dt), allDay, matched: true };
    }

    return { startDate: null, endDate: null, allDay: true, matched: false };
  }

  function extractDateRange(text, baseDate) {
    const src = normalizeOcrText(text).text;
    const base = baseDate instanceof Date && !isNaN(baseDate.getTime()) ? baseDate : null;
    if (!base) return { startDate: null, endDate: null, allDay: true, matched: false };
    const labeled = extractLabeledSegments(src, DATE_LABELS);
    if (labeled.length) {
      for (const field of labeled) {
        const hit = matchDateRange(field.value, base);
        if (hit.matched) return hit;
      }
      /* 有日期標籤但內容無效時，回退整段再判斷，避免英文 FROM/UNTIL 標籤吃掉日期。 */
      const fallback = matchDateRange(src, base);
      if (fallback.matched) return fallback;
      return { startDate: null, endDate: null, allDay: true, matched: false };
    }
    return matchDateRange(src, base);
  }

  function parseDate(text, now) {
    const baseDate = resolveBaseDate(now);
    const range = extractDateRange(text, baseDate);
    if (!range.matched || !range.startDate) return null;
    const parts = range.startDate.split('-').map(Number);
    return makeLocalDate(parts[0], parts[1], parts[2]);
  }

  function normalizeTimeCandidate(value) {
    return String(value || '')
      .replace(/[０-９]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xFEE0))
      .replace(/(\d{1,2})\s*[:：]\s*[:：]\s*(\d{2})(?!\d)/g, '$1:$2')
      .replace(/(\d{1,2})\s*[·・.]\s*(\d{2})(?!\d)/g, '$1:$2')
      .replace(/(^|[^\d\/.\-])(\d{2})\s+(\d{2})(?!\d)/g, '$1$2:$3')
      .replace(/(^|[^\d])(\d{2})(\d{2})\s*[-~～至到－–—]\s*(\d{2})(\d{2})(?!\d)/g, '$1$2:$3-$4:$5');
  }

  /* 支援 24 小時制與 AM/PM、A.M./P.M. 標記 */
  function to24Hour(period, hour, minute) {
    let h = Number(hour);
    const mi = Number(minute);
    if (!Number.isFinite(h) || !Number.isFinite(mi) || h > 23 || mi > 59) return null;
    const tag = String(period || '').toLowerCase().replace(/\./g, '').trim();
    const isPm = period === '下午' || period === '晚上' || tag === 'pm';
    const isAm = period === '上午' || period === '早上' || tag === 'am';
    if (isPm && h < 12) h += 12;
    if (period === '中午' && h >= 1 && h < 12) h += 12;
    if (isAm && h === 12) h = 0;
    return `${pad(h)}:${pad(mi)}`;
  }

  function extractTimeRange(text) {
    const raw = normalizeOcrText(text).text;
    if (/全天|整天|all\s*day/i.test(raw)) {
      return { startTime: '00:00', endTime: '23:59', matched: true, allDay: true, explicitEnd: true };
    }

    const labeledRange = extractLabeledTimeRange(raw);
    if (labeledRange && labeledRange.matched) return labeledRange;
    /* 有時間標籤但內容無效時，不再從其他行抓時間回填。 */
    if (labeledRange && labeledRange.labelSeen) {
      return { startTime: null, endTime: null, matched: false, allDay: false, explicitEnd: false };
    }

    const src = normalizeTimeCandidate(raw);
    /* 支援「12/28 23:00～12/29 01:00」：日期與時間交錯時，先取出兩個時間。 */
    const timedRange = new RegExp('(?:\\d{2,4}[\\/\\-.]\\d{1,2}[\\/\\-.]\\d{1,2}|\\d{1,2}[\\/\\-.]\\d{1,2})\\s+(\\d{1,2}):(\\d{2})\\s*(?:-|~|～|至|到|－|–|—)\\s*(?:\\d{2,4}[\\/\\-.]\\d{1,2}[\\/\\-.]\\d{1,2}|\\d{1,2}[\\/\\-.]\\d{1,2})\\s+(\\d{1,2}):(\\d{2})').exec(src);
    if (timedRange) {
      const timedStart = to24Hour(null, timedRange[1], timedRange[2]);
      const timedEnd = to24Hour(null, timedRange[3], timedRange[4]);
      if (timedStart && timedEnd) {
        return { startTime: timedStart, endTime: timedEnd, matched: true, allDay: false, explicitEnd: true };
      }
    }
    const period = '(上午|下午|晚上|早上|中午|凌晨|a\\.?m\\.?|p\\.?m\\.?)?';
    const hm = '(\\d{1,2})\\s*:\\s*(\\d{2})(?!\\d)';
    let m = new RegExp(period + '\\s*' + hm + '\\s*(?:-|~|～|至|到|－|–|—|to)\\s*' + period + '\\s*' + hm, 'i').exec(src);
    if (m) {
      const start = to24Hour(m[1], m[2], m[3]);
      const end = to24Hour(m[4], m[5], m[6]);
      if (start && end) {
        return { startTime: start, endTime: end, matched: true, allDay: false, explicitEnd: true };
      }
    }

    /* 「9:30 AM」這類時間在前、標記在後的寫法 */
    m = new RegExp(hm + '\\s*(a\\.?m\\.?|p\\.?m\\.?)', 'i').exec(src);
    if (m) {
      const start = to24Hour(m[3], m[1], m[2]);
      if (start) return { startTime: start, endTime: null, matched: true, allDay: false, explicitEnd: false };
    }

    m = new RegExp(period + '\\s*' + hm, 'i').exec(src);
    if (m) {
      const start = to24Hour(m[1], m[2], m[3]);
      if (start) return { startTime: start, endTime: null, matched: true, allDay: false, explicitEnd: false };
    }

    return { startTime: null, endTime: null, matched: false, allDay: false, explicitEnd: false };
  }

  function buildHm(period, hourRaw, minuteRaw) {
    let h = cnToNum(hourRaw);
    if (isNaN(h) || h > 24) return null;
    let mi = 0;
    if (minuteRaw) {
      if (/半/.test(minuteRaw)) mi = 30;
      else {
        const n = Number(String(minuteRaw).replace(/[^\d]/g, ''));
        if (!isNaN(n) && n >= 0 && n < 60) mi = n;
      }
    }
    if ((period === '下午' || period === '晚上') && h < 12) h += 12;
    if (period === '中午' && h < 11) h += 12;
    if (period === '上午' || period === '早上') { if (h === 12) h = 0; }
    if (h === 24) h = 0;
    if (h > 23) h = 23;
    return `${pad(h)}:${pad(mi)}`;
  }

  function addMinutes(hm, minutes) {
    const [h, mi] = String(hm).split(':').map(Number);
    const total = Math.min(h * 60 + mi + minutes, 23 * 60 + 59);
    return pad(Math.floor(total / 60)) + ':' + pad(total % 60);
  }

  function parseTime(text, allDayHint) {
    if (allDayHint) return { start: '00:00', end: '23:59', allDay: true };
    const range = extractTimeRange(text);
    if (!range.matched) return { start: '09:00', end: '10:00', allDay: false };
    const start = range.startTime || '09:00';
    return {
      start,
      end: range.endTime || addMinutes(start, 60),
      allDay: !!range.allDay
    };
  }

  function looksLikeAddress(line) {
    const s = compactOcrText(line);
    if (!s || s.length < 4 || s.length > 80) return false;
    if (/^(地點|地址|位置|備註|說明|時間|日期)\s*[:：]/i.test(s)) return false;
    if (/^(https?:\/\/|www\.)/i.test(s)) return false;
    if (/(?:市|縣|區|里|路|街|巷|弄|大道|道).{0,40}(?:號|樓)/.test(s)) return true;
    if (/^(?:臺|台|新|桃|中|南|高|基|竹|嘉|彰|雲|屏|宜|花|東|澎|金|連).{0,12}(?:市|縣)/.test(s)) return true;
    return false;
  }

  function extractLocation(lines, text) {
    const sourceLines = (text ? String(text).split(/\r?\n/) : (Array.isArray(lines) ? lines : []))
      .map((s) => String(s || '').trim())
      .filter(Boolean);
    const candidates = [];
    const add = (value, baseScore) => {
      const raw = String(value || '')
        .trim()
        .replace(/^[\s\-–—·|,，:：\[\]\*]+|[\s\-–—·|,，:：\[\]\*]+$/g, '');
      if (!raw) return;
      /* 候選字串若自帶欄位標籤（例如「餐廳:貳樓」），先剝掉標籤再評分。 */
      const withoutLabel = raw
        .replace(new RegExp('^(?:' + inlineLabelPattern() + ')\\s*(?:::|[:：｜|])\\s*'), '')
        .trim();
      const compact = compactOcrText(withoutLabel);
      if (!compact) return;
      if (/https?:\/\//i.test(compact) || /^www\./i.test(compact)) return;
      if (compact.length > 40) return;
      const compactLower = compact.toLowerCase();
      if (LOCATION_NEGATIVE_HINTS.some((hint) => compactLower.includes(hint.toLowerCase()))) return;
      let score = baseScore;
      if (looksLikeAddress(compact)) score += 3;
      for (const hint of VENUE_HINTS) {
        if (compactLower.includes(hint.toLowerCase())) score += 3;
      }
      if (new RegExp(DATE_CORE, 'i').test(compact) || new RegExp(TIME_CORE, 'i').test(compact)) score -= 4;
      if (score > 0) candidates.push({ value: compact, score });
    };
    const labelRe = new RegExp('^(?:' + labelPattern(LOCATION_LABELS) + ')\\s*(?:::|[:：｜|])\\s*(.+)$', 'i');

    sourceLines.forEach((line) => {
      const compactLine = compactOcrText(line);
      if (/主辦|協辦|贊助|特別感謝|票價|售票|購票|交通|接駁|座位/.test(compactLine)) return;
      if (/^(?:check-?in|doors?|open|start|end)\b/i.test(compactLine)) return;
      const label = labelRe.exec(compactLine);
      /* 含完整日期的整行不作為地點候選，避免把日期區間誤判成地點。 */
      if (!label && /\d{1,4}\s*[\/\-.]\s*\d{1,2}|\d{1,2}\s*月\s*\d{1,2}/.test(compactLine)) return;
      if (label) {
        add(trimLabelValue(label[1]), 5);
        return;
      }
      if (/[\/｜|（）()]/.test(line)) {
        line.split(/\s*[\/｜|]\s*|（|）|\(|\)/).forEach((part) => add(part, 1));
      }
      const stripped = compactOcrText(line)
        .replace(new RegExp(DATE_CORE, 'gi'), ' ')
        .replace(new RegExp(TIME_CORE, 'gi'), ' ')
        .replace(/(?:DOORS?|OPEN|START|END|開場|開演|終演|開始|結束)\s*[:：]?/gi, ' ')
        .replace(/(?:時間|地點|地址|場館|場地|location)\s*[:：]\s*/gi, ' ')
        .trim();
      stripped.split(/\s*[\/｜|]\s*|（|）|\(|\)/).forEach((part) => add(part, 0));
      line.split(/\s+/).forEach((token) => add(token, 0));
    });

    if (!candidates.length) return { location: null, confidence: 0 };
    candidates.sort((a, b) => b.score - a.score || b.value.length - a.value.length);
    const best = candidates[0];
    return { location: best.value, confidence: Math.min(1, best.score / 4) };
  }

  function parseLocation(text) {
    const normalized = normalizeOcrText(text);
    return extractLocation(normalized.lines, normalized.text).location || '';
  }

  function cleanTitleResidue(value) {
    return String(value || '')
      .replace(/[（(]\s*(?:day|mon(?:day)?|tue(?:sday)?|wed(?:nesday)?|thu(?:rsday)?|fri(?:day)?|sat(?:urday)?|sun(?:day)?|週[一二三四五六日天]|周[一二三四五六日天]|星期[一二三四五六日天]|禮拜[一二三四五六日天]|月曜日|火曜日|水曜日|木曜日|金曜日|土曜日|日曜日)\s*[）)]/gi, ' ')
      .replace(/[（(]\s*[）)]/g, ' ')
      .replace(/^[\s\-–—:：,，\/｜|~～·・]+|[\s\-–—:：,，\/｜|~～·・]+$/g, '')
      .replace(/\s+/g, ' ')
      .trim();
  }

  /* 標題清洗：剝掉行內其他欄位標籤、日期、時間與「路…N號」地址片段。 */
  function stripTitleNoise(value) {
    const raw = String(value || '');
    const cut = new RegExp('\\s+(?=(?:' + inlineLabelPattern() + ')\\s*(?:::|[:：｜|]))', 'i');
    const first = raw.split(cut)[0];
    return cleanTitleResidue(normalizeDateCandidate(first))
      .replace(/\d{4}\s*[\/\-.]\s*\d{1,2}\s*[\/\-.]\s*\d{1,2}(?:\s*[-~～至到]\s*\d{4}\s*[\/\-.]\s*\d{1,2}\s*[\/\-.]\s*\d{1,2})?/g, ' ')
      .replace(/\d{4}\s*[\/\-.]\s*\d{1,2}(?:\s*[\/\-.]?\s*\d{1,2})?/g, ' ')
      .replace(/\d{1,2}\s*[:：]\s*\d{2}/g, ' ')
      .replace(/\d{1,2}\s*[\/\-.]\s*\d{1,2}/g, ' ')
      .replace(/[\u3400-\u9FFF\d]{2,}(?:路|街|大道)[\u3400-\u9FFF\d]{0,12}\d+\s*[號]/g, ' ')
      .replace(/^[\s\-–—:：,，\/｜|~～·・]+|[\s\-–—:：,，\/｜|~～·・]+$/g, '')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function extractTitleAndNotes(lines, extracted) {
    const sourceLines = (Array.isArray(lines) ? lines : String(lines || '').split(/\r?\n/))
      .map((s) => String(s || '').trim())
      .filter(Boolean);
    const location = extracted && extracted.location && extracted.location.location;
    const notes = [];
    const seen = new Set();
    const pushNote = (value) => {
      const text = String(value || '').trim();
      if (!text || seen.has(text)) return;
      seen.add(text);
      notes.push(text);
    };

    const titleLabelRe = new RegExp('^(?:' + labelPattern(LABELS.title) + ')\\s*(?:::|[:：｜|])\\s*(.+)$', 'i');
    const noteLabelRe = new RegExp('^(?:' + labelPattern(LABELS.note) + ')\\s*(?:::|[:：｜|])', 'i');
    const placeLabelRe = new RegExp('^(?:' + labelPattern(LABELS.location) + ')\\s*(?:::|[:：｜|])', 'i');
    /* 其餘「欄位：值」型的中繼資料列（主辦、參加方式、公休、票價…）一律只進備註。 */
    const metaLabelRe = new RegExp(
      '^(?:' + labelPattern(LABELS.note.concat(LABELS.location, LABELS.restaurant, [
        '地址', '電話', '傳真', '網址', '網站', '費用', '票價', '售票', '購票', '交通', '接駁',
        '座位', '參加方式', '主辦單位', '協辦單位', '贊助單位', '特別感謝', '公休時間', '公休日'
      ])) + ')\\s*(?:::|[:：｜|])',
      'i'
    );
    const restaurantLabelRe = new RegExp('^(?:' + labelPattern(LABELS.restaurant) + ')\\s*(?:::|[:：｜|])\\s*(.+)$', 'i');
    const anyLabelRe = new RegExp('(?:' + inlineLabelPattern() + ')\\s*(?:::|[:：｜|])', 'i');

    let title = '';
    for (const line of sourceLines) {
      const raw = compactOcrText(line);
      if (!raw) continue;

      const labeled = titleLabelRe.exec(raw);
      if (labeled && !title) {
        title = stripTitleNoise(labeled[1].replace(/\*\*/g, '').trim());
        continue;
      }

      /* 店名常被 OCR 寫成「餐廳:: 店名」；這種整行標籤直接當標題，值也留進備註。 */
      const restaurant = restaurantLabelRe.exec(raw);
      if (restaurant && !title) {
        title = stripTitleNoise(restaurant[1].replace(/\*\*/g, '').trim());
        pushNote(raw);
        continue;
      }

      const link = /\[([^\]]+)\]\([^)]*\)/.exec(raw);
      if (link && !title) {
        title = cleanTitleResidue(link[1].replace(/\*\*/g, '').trim());
        continue;
      }

      const heading = /^#{1,6}\s+(.+)$/.exec(raw);
      if (heading && !title) {
        title = cleanTitleResidue(heading[1].replace(/\*\*/g, '').trim());
        continue;
      }

      /* 備註與地點類標籤整行進備註，絕不拿來當標題。 */
      if (metaLabelRe.test(raw)) {
        pushNote(raw);
        continue;
      }

      const labelAt = anyLabelRe.exec(raw);
      let consumed = false;
      if (!title) {
        const head = labelAt ? raw.slice(0, labelAt.index).trim() : raw;
        const candidate = stripTitleNoise(head);
        if (candidate && candidate.length >= 2) {
          title = candidate;
          consumed = true;
        }
      }
      if (consumed) {
        if (labelAt) {
          const rest = raw.slice(labelAt.index).trim();
          if (rest) pushNote(rest);
        } else {
          pushNote(raw);
        }
      } else {
        pushNote(raw);
      }
    }

    if (title && location && title === location) title = '';
    return { title, description: notes.join('\n') };
  }

  function parseTitle(text) {
    const normalized = normalizeOcrText(text);
    const extracted = {
      dateRange: extractDateRange(normalized.text, new Date(0)),
      timeRange: extractTimeRange(normalized.text),
      location: extractLocation(normalized.lines, normalized.text),
      spans: []
    };
    return extractTitleAndNotes(normalized.lines, extracted).title;
  }

  function ymd(d) {
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  }

  /* 解析起訖日期；只找到單一日期時，結束日期等於開始日期 */
  function parseDateRange(text, now) {
    const range = extractDateRange(text, resolveBaseDate(now));
    return range.matched ? { startDate: range.startDate, endDate: range.endDate } : null;
  }

  function parse(text, now) {
    const normalized = normalizeOcrText(text);
    const baseDate = resolveBaseDate(now);
    const warnings = [];

    const dateRange = extractDateRange(normalized.text, baseDate);
    const timeRange = extractTimeRange(normalized.text);
    const allDay = timeRange.matched ? !!timeRange.allDay : (!!dateRange.matched && !!dateRange.allDay);
    if (!dateRange.matched) warnings.push('沒辨識到日期，請手動選擇日期');
    if (!timeRange.matched && !allDay) warnings.push('沒辨識到時間，請手動選擇時間');

    const locationInfo = extractLocation(normalized.lines, normalized.text);
    const inline = parseInlineFields(normalized.text);
    if (inline && inline.location) locationInfo.location = inline.location;
    const extracted = { dateRange, timeRange, location: locationInfo, spans: [] };
    const titleNotes = extractTitleAndNotes(normalized.lines, extracted);

    const startDate = dateRange.matched ? dateRange.startDate : null;
    const startTime = timeRange.matched ? (allDay ? '00:00' : (timeRange.startTime || null)) : null;
    let endTime = timeRange.matched ? (allDay ? '23:59' : (timeRange.endTime || null)) : null;
    /* 只有單一時間時，預設結束時間為開始時間加 60 分鐘。 */
    if (!allDay && startTime && !endTime) endTime = addMinutes(startTime, 60);
    return {
      title: titleNotes.title || (inline && inline.title) || defaultEventTitle(),
      date: startDate,
      startDate,
      endDate: dateRange.matched ? (dateRange.endDate || startDate) : null,
      startTime,
      endTime,
      allDay,
      dateMatched: !!startDate,
      startTimeMatched: !!(timeRange.matched && (timeRange.startTime || allDay)),
      endTimeMatched: !!(timeRange.matched && !allDay && timeRange.explicitEnd),
      location: locationInfo.location || '',
      description: titleNotes.description || (inline && inline.description) || '',
      warnings
    };
  }

  /* 解析 RRULE，讓 Google recurrence 與 Local ICS 共用同一套編輯狀態 */
  function parseRRule(input) {
    const raw = Array.isArray(input) ? input.join('\n') : String(input || '');
    const m = /(?:^|\n)RRULE:([^\r\n]+)/i.exec(raw);
    if (!m) return null;

    const bag = {};
    m[1].split(';').forEach((part) => {
      const i = part.indexOf('=');
      if (i > 0) bag[part.slice(0, i).toUpperCase()] = part.slice(i + 1).trim();
    });

    const freqRaw = String(bag.FREQ || '').toUpperCase();
    if (!freqRaw) return null;

    const byDay = String(bag.BYDAY || '')
      .toUpperCase()
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    const simpleDays = byDay.map((s) => s.replace(/^[+-]?\d+/, ''));
    const nthMatch = byDay.length === 1 ? /^(-?\d+)([A-Z]{2})$/.exec(byDay[0]) : null;
    const weekdaySet = ['MO', 'TU', 'WE', 'TH', 'FR'];
    const isWeekdays = freqRaw === 'WEEKLY' && simpleDays.length === 5
      && weekdaySet.every((d) => simpleDays.includes(d));

    let freq = 'custom';
    if (Object.prototype.hasOwnProperty.call(bag, 'INTERVAL')) freq = 'custom';
    else if (freqRaw === 'WEEKLY') freq = isWeekdays ? 'weekdays' : 'weekly';
    else if (freqRaw === 'MONTHLY') freq = nthMatch ? (Number(nthMatch[1]) === -1 ? 'monthlyLast' : 'monthlyNth') : 'monthly';
    else if (freqRaw === 'YEARLY') freq = 'yearly';
    else if (freqRaw === 'DAILY') freq = 'daily';

    /* UNTIL 若帶 Z 代表 UTC，需換算成本地日期；直接截取前 8 位會讓東八區少一天。 */
    let until = '';
    const untilRaw = String(bag.UNTIL || '').trim();
    if (untilRaw) {
      const digits = untilRaw.replace(/[^0-9]/g, '');
      if (digits.length >= 8) {
        let y = Number(digits.slice(0, 4));
        let mo = Number(digits.slice(4, 6));
        let d = Number(digits.slice(6, 8));
        if (/Z$/i.test(untilRaw)) {
          const hh = digits.length >= 10 ? Number(digits.slice(8, 10)) : 23;
          const mi = digits.length >= 12 ? Number(digits.slice(10, 12)) : 59;
          const ss = digits.length >= 14 ? Number(digits.slice(12, 14)) : 59;
          const local = new Date(Date.UTC(y, mo - 1, d, hh, mi, ss));
          y = local.getFullYear();
          mo = local.getMonth() + 1;
          d = local.getDate();
        }
        const p2 = (n) => String(n).padStart(2, '0');
        until = `${y}-${p2(mo)}-${p2(d)}`;
      }
    }

    return {
      freq,
      interval: Math.max(1, Number(bag.INTERVAL) || 1),
      byDay: simpleDays.filter((d) => /^[A-Z]{2}$/.test(d)),
      nth: nthMatch ? Number(nthMatch[1]) : 1,
      byDayNth: Boolean(nthMatch),
      weekday: nthMatch ? nthMatch[2] : (simpleDays[0] || 'MO'),
      byMonth: Number(bag.BYMONTH) || 0,
      byMonthDay: Number(bag.BYMONTHDAY) || 0,
      endType: bag.COUNT ? 'count' : (bag.UNTIL ? 'until' : 'never'),
      count: Math.max(1, Number(bag.COUNT) || 10),
      until,
      customFreq: freqRaw
    };
  }

  /* 產生 RRULE；freq:
     none|daily|weekly|weekdays|monthly|monthlyNth|monthlyLast|yearly|custom */
  function buildRRule(opts) {
    if (!opts || !opts.freq || opts.freq === 'none') return null;

    const parts = [];
    const interval = Number(opts.interval) || 1;
    const byDay = Array.isArray(opts.byDay) ? opts.byDay : [];

    if (opts.freq === 'weekdays') {
      parts.push('FREQ=WEEKLY', 'BYDAY=MO,TU,WE,TH,FR');
    } else if (opts.freq === 'weekly') {
      parts.push('FREQ=WEEKLY');
      if (byDay.length) parts.push(`BYDAY=${byDay.join(',')}`);
    } else if (opts.freq === 'monthlyNth') {
      parts.push('FREQ=MONTHLY', `BYDAY=${Number(opts.nth) || 1}${opts.weekday || 'MO'}`);
    } else if (opts.freq === 'monthlyLast') {
      parts.push('FREQ=MONTHLY', `BYDAY=-1${opts.weekday || 'MO'}`);
    } else if (opts.freq === 'monthly') {
      parts.push('FREQ=MONTHLY');
      if (opts.byMonthDay) parts.push(`BYMONTHDAY=${opts.byMonthDay}`);
    } else if (opts.freq === 'yearly') {
      parts.push('FREQ=YEARLY');
      if (opts.byMonth) parts.push(`BYMONTH=${Number(opts.byMonth)}`);
      if (opts.byMonthDay) parts.push(`BYMONTHDAY=${Number(opts.byMonthDay)}`);
    } else if (opts.freq === 'custom') {
      const unit = opts.customFreq || 'WEEKLY';
      parts.push(`FREQ=${unit}`);
      if (unit === 'WEEKLY' && byDay.length) {
        parts.push(`BYDAY=${byDay.join(',')}`);
      } else if (unit === 'MONTHLY') {
        if (byDay.length === 1 && opts.byDayNth) {
          const nth = opts.monthlyRule === 'lastWeekday' ? -1 : (Number(opts.nth) || 1);
          parts.push(`BYDAY=${nth}${opts.weekday || byDay[0]}`);
        } else if (byDay.length) {
          parts.push(`BYDAY=${byDay.join(',')}`);
        } else if (opts.byMonthDay) {
          parts.push(`BYMONTHDAY=${Number(opts.byMonthDay)}`);
        }
      } else if (unit === 'YEARLY') {
        if (opts.byMonth) parts.push(`BYMONTH=${Number(opts.byMonth)}`);
        if (opts.byMonthDay) parts.push(`BYMONTHDAY=${Number(opts.byMonthDay)}`);
      }
    } else {
      parts.push(`FREQ=${String(opts.freq).toUpperCase()}`);
    }

    /* 自訂頻率必須保留 INTERVAL（含 1），否則重開會降級成預設頻率。 */
    if (String(opts.freq).toLowerCase() === 'custom' || interval > 1) parts.push(`INTERVAL=${interval}`);
    if (opts.endType === 'count' && Number(opts.count) > 0) {
      parts.push(`COUNT=${Math.min(Number(opts.count), 999)}`);
    } else if (opts.endType === 'until' && opts.until) {
      if (opts.allDay) {
        parts.push(`UNTIL=${String(opts.until).replace(/-/g, '')}`);
      } else if (opts.floatingUntil) {
        /* 本地 ICS 的 DTSTART 是浮動本地時間，UNTIL 也必須用本地時間，不能轉成 UTC。 */
        parts.push(`UNTIL=${String(opts.until).replace(/-/g, '')}T235959`);
      } else {
        const dt = new Date(`${opts.until}T23:59:59`);
        parts.push(`UNTIL=${dt.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z')}`);
      }
    }
    return `RRULE:${parts.join(';')}`;
  }

  return { parse, parseDate, parseTime, buildRRule, parseRRule, normalizeOcrText, extractDateRange, extractTimeRange, extractLocation, extractTitleAndNotes };
})();