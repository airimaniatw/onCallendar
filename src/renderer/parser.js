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

  function addDays(d, n) {
    const x = new Date(d);
    x.setDate(x.getDate() + n);
    return x;
  }

  /* OCR 常在中文之间插入空白；仅压缩中日韩字符之间的空白，保留英文词间空格。 */
  function compactOcrText(value) {
    return String(value || '')
      .replace(/([\u3400-\u9FFF])\s+(?=[\u3400-\u9FFF])/g, '$1')
      .replace(/([\u3400-\u9FFF])\s+(?=[，。、；：！？,.;:!?])/g, '$1')
      .replace(/([，。、；：！？,.;:!?])\s+(?=[\u3400-\u9FFF])/g, '$1')
      .replace(/\s+/g, ' ')
      .trim();
  }

  /* 單行 OCR 可能把時間、地點、主辦單位全部串在同一行。 */
  function parseInlineFields(text) {
    const src = String(text || '').trim();
    if (!src || /[\r\n]/.test(src)) return null;
    const labelRe = /(?:演\s*出\s*地\s*點|活\s*動\s*地\s*點|會\s*議\s*地\s*點|地\s*點|地\s*址|位\s*置|時\s*間|日\s*期|主\s*辦\s*單\s*位|location)\s*[:：｜|]/gi;
    const hits = [...src.matchAll(labelRe)];
    if (!hits.length) return null;

    const fields = {};
    hits.forEach((hit, i) => {
      const key = hit[0].replace(/\s/g, '').replace(/[:：｜|]/g, '').toLowerCase();
      const end = i + 1 < hits.length ? hits[i + 1].index : src.length;
      const value = src.slice(hit.index + hit[0].length, end).trim().replace(/[，,。;；]\s*$/, '');
      if (!fields[key]) fields[key] = value;
    });

    const head = compactOcrText(src.slice(0, hits[0].index));
    let title = head;
    let detail = '';
    const split = /^(.{2,20}?)為/.exec(head);
    if (head.length > 20 && split && split[1].length <= 12) {
      title = split[1];
      detail = head.slice(split[1].length);
    }

    const location = compactOcrText(fields['地點'] || fields['地点'] || fields['地址'] || fields['位置'] || fields['location']
      || fields['演出地點'] || fields['活動地點'] || fields['會議地點'] || '');
    const organizer = compactOcrText(fields['主辦單位'] || fields['主办单位'] || '');
    const description = [detail, organizer ? '主辦單位：' + organizer : ''].filter(Boolean).join('\n');
    return { title, location, organizer, description };
  }

  const VENUE_HINTS = ['展演館', '展演中心', '文化中心', '音樂廳', '劇院', '場館', '中心', '廳', '館', 'venue', '会場'];
  const LOCATION_NEGATIVE_HINTS = ['票價', '票价', '座位', '交通', '接駁', '接驳', '售票', '購票', '购票'];
  const NOTE_HINTS = ['注意事項', '附註'];
  const DATE_CORE = '(\\d{4})\\s*[.\\-/年·・]\\s*(\\d{1,2})\\s*[.\\-/月·・]\\s*(\\d{1,2})\\s*[日號号]?';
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
    const original = String(raw == null ? '' : raw);
    const text = original
      .replace(/\r\n?/g, '\n')
      .replace(/[：﹕]/g, ':')
      .replace(/[ \t\u00A0\u3000]+/g, ' ')
      .replace(/([\u3400-\u9FFF])\s+(?=[\u3400-\u9FFF])/g, '$1')
      .replace(/([\u3400-\u9FFF])\s+(?=[，。、；：！？,.;:!?])/g, '$1')
      .replace(/([，。、；：！？,.;:!?])\s+(?=[\u3400-\u9FFF])/g, '$1')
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

  /* 依標籤切出欄位值；遇到下一個標籤就停止，避免單行 OCR 的後續欄位被吃進前一個值。 */
  function extractLabeledSegments(text, labels) {
    const src = String(text || '');
    const names = (Array.isArray(labels) ? labels : [])
      .filter(Boolean)
      .sort((a, b) => String(b).length - String(a).length);
    if (!names.length) return [];
    const re = new RegExp('(' + names.map(escapeRegExp).join('|') + ')\\s*[:：]?\\s*', 'gi');
    const hits = [...src.matchAll(re)];
    return hits.map((hit, i) => {
      const end = i + 1 < hits.length ? hits[i + 1].index : src.length;
      return {
        label: hit[1].replace(/\s/g, '').toLowerCase(),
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

  function extractLabeledTimeRange(text) {
    const fields = extractLabeledSegments(text, [
      '開始時間', '开始时间', '結束時間', '结束时间', '時間', '时间',
      'START', 'END', 'DOORS', 'DOOR', 'OPEN', '開場', '开场',
      '開演', '开演', '開始', '开始', '終演', '結束', '结束'
    ]);
    if (!fields.length) return null;
    let start = null;
    let end = null;
    fields.forEach((field) => {
      const times = [];
      const re = /(\d{1,2})\s*[:：]\s*(\d{2})(?!\d)/g;
      let hit;
      while ((hit = re.exec(field.value))) {
        const hour = Number(hit[1]);
        const minute = Number(hit[2]);
        if (hour <= 23 && minute <= 59) times.push(`${pad(hour)}:${pad(minute)}`);
      }
      if (!times.length) return;
      const isEnd = /end|結束|结束|終演/.test(field.label);
      const isStart = /start|開始|开始|開演|开演|open|door|開場|开场/.test(field.label);
      if (times.length >= 2) {
        if (start == null) start = times[0];
        if (end == null) end = times[1];
      } else if (isEnd) {
        if (end == null) end = times[0];
      } else if (isStart) {
        start = times[0];
      } else if (start == null) {
        start = times[0];
      }
    });
    if (start == null && end == null) {
      return { startTime: null, endTime: null, matched: false, allDay: false };
    }
    return { startTime: start, endTime: end, matched: true, allDay: false };
  }

  function hasTimeToken(value) {
    return new RegExp(TIME_CORE, 'i').test(value) || /(?:上午|下午|晚上|早上|中午)?\s*\d{1,2}\s*[點点時时]/.test(value);
  }

  function matchDateRange(text, baseDate) {
    const src = String(text || '');
    const base = baseDate instanceof Date && !isNaN(baseDate.getTime()) ? baseDate : null;
    if (!base) return { startDate: null, endDate: null, allDay: true, matched: false };
    const masked = src.replace(/(^|[^\d月])(\d{1,3})\s*[號号]/g, '$1 ');
    const allDay = !hasTimeToken(src);
    const single = (y, m, d) => {
      const dt = makeLocalDate(y, m, d);
      return dt ? { startDate: ymd(dt), endDate: ymd(dt), allDay, matched: true } : null;
    };

    const rangeRe = new RegExp(DATE_CORE + '\\s*(?:\\d{1,2}\\s*[:：]\\s*\\d{2}(?!\\d))?\\s*(?:至|到|~|～|–|—|-|－)\\s*' + DATE_CORE, 'i');
    let m = rangeRe.exec(masked);
    if (m) {
      const start = makeLocalDate(Number(m[1]), Number(m[2]), Number(m[3]));
      const end = makeLocalDate(Number(m[4]), Number(m[5]), Number(m[6]));
      if (start && end && end >= start) {
        return { startDate: ymd(start), endDate: ymd(end), allDay, matched: true };
      }
    }

    m = new RegExp(DATE_CORE, 'i').exec(masked);
    if (m) {
      const hit = single(Number(m[1]), Number(m[2]), Number(m[3]));
      if (hit) return hit;
    }

    m = /(\d{1,2})\s*月\s*(\d{1,2})\s*[日號号]?/.exec(masked);
    if (m) {
      const hit = single(base.getFullYear(), Number(m[1]), Number(m[2]));
      if (hit) return hit;
    }

    m = /(?:^|[^\d])(\d{1,2})\s*[\/\-.]\s*(\d{1,2})(?:[^\d]|$)/.exec(masked);
    if (m) {
      const hit = single(base.getFullYear(), Number(m[1]), Number(m[2]));
      if (hit) return hit;
    }

    const relative = (days) => {
      const dt = addDays(base, days);
      return { startDate: ymd(dt), endDate: ymd(dt), allDay, matched: true };
    };
    if (/大後天/.test(src)) return relative(3);
    if (/後天/.test(src)) return relative(2);
    if (/明天|明日/.test(src)) return relative(1);
    if (/今天|今日/.test(src)) return relative(0);

    m = /(下下|下|本|這)?\s*(?:週|周|星期|禮拜)\s*([一二三四五六日天1-7])/.exec(src);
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
      const hit = single(base.getFullYear(), base.getMonth() + 1, Number(m[1]));
      if (hit) return hit;
    }

    return { startDate: null, endDate: null, allDay: true, matched: false };
  }

  function extractDateRange(text, baseDate) {
    const src = String(text || '');
    const base = baseDate instanceof Date && !isNaN(baseDate.getTime()) ? baseDate : null;
    if (!base) return { startDate: null, endDate: null, allDay: true, matched: false };
    const labeled = extractLabeledSegments(src, ['日期', 'date']);
    if (labeled.length) {
      for (const field of labeled) {
        const hit = matchDateRange(field.value, base);
        if (hit.matched) return hit;
      }
      /* 有日期標籤但內容無效時，不再拿標題/地點裡的日期樣式回填。 */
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

  function extractTimeRange(text) {
    const src = normalizeTimeText(String(text || ''));
    if (/全天|整天|all\s*day/i.test(src)) {
      return { startTime: '00:00', endTime: '23:59', matched: true, allDay: true };
    }

    const labeled = [];
    const labelRe = /(DOORS?|OPEN|START|END|開場|開演|終演|開始|开始|結束|结束)\s*[:：]?\s*(\d{1,2})\s*[:：]\s*(\d{2})(?!\d)/gi;
    let lm;
    while ((lm = labelRe.exec(src))) {
      const hour = Number(lm[2]);
      const minute = Number(lm[3]);
      if (hour <= 23 && minute <= 59) {
        labeled.push({ label: lm[1].toUpperCase(), hour, minute });
      }
    }
    const labeledRange = extractLabeledTimeRange(src);
    if (labeledRange) return labeledRange;

    let m = new RegExp(TIME_CORE + '\\s*(?:-|–|~|～|至|到|—|－)\\s*' + TIME_CORE, 'i').exec(src);
    if (m) {
      return { startTime: pad(Number(m[1])) + ':' + m[2], endTime: pad(Number(m[3])) + ':' + m[4], matched: true, allDay: false };
    }

    m = new RegExp(TIME_CORE, 'i').exec(src);
    if (m) {
      return { startTime: pad(Number(m[1])) + ':' + m[2], endTime: null, matched: true, allDay: false };
    }

    return { startTime: null, endTime: null, matched: false, allDay: false };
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
    if (/^(地點|地点|地址|位置|備註|备注|說明|说明|時間|时间|日期)\s*[:：]/i.test(s)) return false;
    if (/^(https?:\/\/|www\.)/i.test(s)) return false;
    if (/(?:市|縣|县|區|区|里|路|街|巷|弄|大道|道).{0,40}(?:號|号|樓|楼)/.test(s)) return true;
    if (/^(?:臺|台|新|桃|中|南|高|基|竹|嘉|彰|雲|云|屏|宜|花|東|东|澎|金|連|连).{0,12}(?:市|縣|县)/.test(s)) return true;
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
        .replace(/^[\s\-–—·|,，:：]+|[\s\-–—·|,，:：]+$/g, '');
      if (!raw) return;
      const compact = compactOcrText(raw);
      if (!compact) return;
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
    const labelRe = /^(?:演\s*出\s*地\s*點|活\s*動\s*地\s*點|會\s*議\s*地\s*點|地\s*點|地\s*址|場\s*館|場\s*地|location)\s*[:：]\s*(.+)$/i;

    sourceLines.forEach((line) => {
      const compactLine = compactOcrText(line);
      const label = labelRe.exec(compactLine);
      if (label) {
        const value = label[1].split(/\s*(?:主\s*辦\s*單\s*位|時\s*間|日\s*期|地\s*點|地\s*址|location)\s*[:：]/i)[0];
        value.split(/\s*[\/｜|]\s*|（|）|\(|\)/).forEach((part) => add(part, 4));
        return;
      }
      if (/[\/｜|（）()]/.test(line)) {
        line.split(/\s*[\/｜|]\s*|（|）|\(|\)/).forEach((part) => add(part, 1));
      }
      const stripped = compactOcrText(line)
        .replace(new RegExp(DATE_CORE, 'gi'), ' ')
        .replace(new RegExp(TIME_CORE, 'gi'), ' ')
        .replace(/(?:DOORS?|OPEN|START|END|開場|開演|終演|開始|开始|結束|结束)\s*[:：]?/gi, ' ')
        .replace(/(?:時間|时间|地點|地点|地址|場館|場地|location)\s*[:：]\s*/gi, ' ')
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
    return extractLocation(normalized.original.split(/\r?\n/), normalized.original).location || '';
  }

  function cleanTitleResidue(value) {
    return String(value || '')
      .replace(/[（(]\s*(?:day|mon(?:day)?|tue(?:sday)?|wed(?:nesday)?|thu(?:rsday)?|fri(?:day)?|sat(?:urday)?|sun(?:day)?|週[一二三四五六日天]|周[一二三四五六日天]|星期[一二三四五六日天]|禮拜[一二三四五六日天]|月曜日|火曜日|水曜日|木曜日|金曜日|土曜日|日曜日)\s*[）)]/gi, ' ')
      .replace(/[（(]\s*[）)]/g, ' ')
      .replace(/^[\s\-–—:：,，\/｜|~～·・]+|[\s\-–—:：,，\/｜|~～·・]+$/g, '')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function extractTitleAndNotes(lines, extracted) {
    const sourceLines = (Array.isArray(lines) ? lines : String(lines || '').split(/\r?\n/))
      .map((s) => String(s || '').trim())
      .filter(Boolean);
    const location = extracted && extracted.location && extracted.location.location;
    const organizerRe = /主\s*辦\s*單\s*位\s*[:：]\s*([^\n]+)/i;
    const source = compactOcrText(sourceLines.join('\n'));
    const organizerMatch = organizerRe.exec(source);
    const organizerNote = organizerMatch ? '主辦單位：' + organizerMatch[1].trim() : '';
    const notes = [];
    const cleaned = [];

    for (const line of sourceLines) {
      let s = compactOcrText(line);
      s = s.replace(new RegExp(DATE_CORE, 'gi'), ' ');
      s = s.replace(SHORT_DATE_RE, ' ');
      s = s.replace(new RegExp(TIME_CORE, 'gi'), ' ');
      s = s.replace(/(?:DOORS?|OPEN|START|END|開場|開演|終演|開始|开始|結束|结束)\s*[:：]?/gi, ' ');
      s = s.replace(/(?:時間|时间|地點|地点|地址|場館|場地|location)\s*[:：]\s*/gi, ' ');
      if (location) s = s.split(location).join(' ');
      s = s.replace(/\s*[\/｜|~～·・]+\s*$/g, '').replace(/^\s*[\/｜|~～·・]+\s*/g, '');
      s = s.replace(/^(?:標籤|标签|名稱|名称)\s*[:：]\s*/i, '');
      const org = organizerRe.exec(s);
      if (org) s = s.slice(0, org.index);
      s = s.replace(/\s+/g, ' ').trim();
      if (s) cleaned.push(s);
    }

    let title = '';
    for (const line of cleaned) {
      let candidate = line;
      const noteIndex = NOTE_HINTS
        .map((hint) => candidate.indexOf(hint))
        .filter((i) => i >= 0)
        .sort((a, b) => a - b)[0];
      if (typeof noteIndex === 'number' && noteIndex > 0) {
        notes.push(candidate.slice(noteIndex).trim());
        candidate = candidate.slice(0, noteIndex).trim();
      }
      candidate = cleanTitleResidue(candidate);
      if (!candidate) continue;
      const negativeIndex = LOCATION_NEGATIVE_HINTS
        .map((hint) => candidate.indexOf(hint))
        .filter((i) => i > 0)
        .sort((a, b) => a - b)[0];
      if (typeof negativeIndex === 'number') {
        notes.push(candidate.slice(negativeIndex).trim());
        candidate = candidate.slice(0, negativeIndex).trim();
      }
      if (!candidate) continue;
      const demand = /^(.{2,20}?)為(.+)$/.exec(candidate);
      if (candidate.length > 20 && demand && demand[1].length <= 12) {
        title = demand[1];
        notes.push(demand[2]);
        break;
      }
      const clause = candidate.split(/[。！？!?；;]/)[0].trim();
      title = clause || candidate;
      if (clause && clause.length < candidate.length) notes.push(candidate.slice(clause.length).trim());
      break;
    }

    if (!title && cleaned.length) {
      let fallback = cleaned[0];
      const fallbackNoteIndex = NOTE_HINTS
        .map((hint) => fallback.indexOf(hint))
        .filter((i) => i > 0)
        .sort((a, b) => a - b)[0];
      if (typeof fallbackNoteIndex === 'number') fallback = fallback.slice(0, fallbackNoteIndex);
      title = cleanTitleResidue(fallback);
    }
    if (organizerNote) notes.push(organizerNote);
    let description = notes.filter(Boolean).join('\n');
    if (title.length > 60) {
      const overflow = title.slice(60).trim();
      title = title.slice(0, 60).trim();
      if (overflow) description = [overflow, description].filter(Boolean).join('\n');
    }
    return { title, description };
  }

  function parseTitle(text) {
    const normalized = normalizeOcrText(text);
    const extracted = {
      dateRange: extractDateRange(normalized.text, new Date(0)),
      timeRange: extractTimeRange(normalized.text),
      location: extractLocation(normalized.original.split(/\r?\n/), normalized.original),
      spans: []
    };
    return extractTitleAndNotes(normalized.original.split(/\r?\n/), extracted).title;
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

    const locationInfo = extractLocation(normalized.original.split(/\r?\n/), normalized.original);
    const inline = parseInlineFields(normalized.text);
    if (inline && inline.location) locationInfo.location = inline.location;
    const extracted = { dateRange, timeRange, location: locationInfo, spans: [] };
    const titleNotes = extractTitleAndNotes(normalized.original.split(/\r?\n/), extracted);

    const startDate = dateRange.matched ? dateRange.startDate : null;
    const startTime = timeRange.matched ? (allDay ? '00:00' : (timeRange.startTime || null)) : null;
    const endTime = timeRange.matched ? (allDay ? '23:59' : (timeRange.endTime || null)) : null;
    return {
      title: titleNotes.title || (inline && inline.title) || '新行程',
      date: startDate,
      startDate,
      endDate: dateRange.matched ? (dateRange.endDate || startDate) : null,
      startTime,
      endTime,
      allDay,
      dateMatched: !!startDate,
      startTimeMatched: !!(timeRange.matched && (timeRange.startTime || allDay)),
      endTimeMatched: !!(timeRange.matched && (timeRange.endTime || allDay)),
      location: locationInfo.location || '',
      description: titleNotes.description || (inline && inline.description) || '',
      warnings
    };
  }

  /* 產生 RRULE；freq:
     none|daily|weekly|weekdays|monthly|monthlyNth|monthlyLast|yearly|custom */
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
          parts.push(`BYDAY=${Number(opts.nth) || 1}${opts.weekday || byDay[0]}`);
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