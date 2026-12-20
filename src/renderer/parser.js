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

  function parseDate(text, now) {
    const base = now ? new Date(now) : new Date();
    const src = String(text || '');

    let m = /(?:只到|直到|截至|采暖|到)\s*(\d{4})\s*[-\/.年]\s*(\d{1,2})\s*[-\/.月]\s*(\d{1,2})\s*[日號号]?/.exec(src)
      || /(\d{4})\s*[-\/.年]\s*(\d{1,2})\s*[-\/.月]\s*(\d{1,2})\s*[日號号]?/.exec(src);
    if (m) {
      const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
      if (!isNaN(d.getTime())) return d;
    }

    m = /(\d{1,2})\s*月\s*(\d{1,2})\s*[日號号]?/.exec(src);
    if (m) {
      const d = new Date(base.getFullYear(), Number(m[1]) - 1, Number(m[2]));
      if (!isNaN(d.getTime())) return d;
    }

    m = /(?:^|[^\d])(\d{1,2})[-\/](\d{1,2})(?:[^\d]|$)/.exec(src);
    if (m) {
      const mo = Number(m[1]);
      const dd = Number(m[2]);
      if (mo >= 1 && mo <= 12 && dd >= 1 && dd <= 31) return new Date(base.getFullYear(), mo - 1, dd);
    }

    if (/大後天/.test(src)) return addDays(base, 3);
    if (/後天/.test(src)) return addDays(base, 2);
    if (/明天|明日/.test(src)) return addDays(base, 1);
    if (/今天|今日/.test(src)) return new Date(base);

    m = /(下下|下|本|這)?\s*(?:週|周|星期|禮拜)\s*([一二三四五六日天1-7])/.exec(src);
    if (m) {
      const map = { 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 日: 0, 天: 0 };
      const target = map[m[2]] !== undefined ? map[m[2]] : (Number(m[2]) % 7);
      const today = new Date(base);
      today.setHours(0, 0, 0, 0);
      let diff = (target - today.getDay() + 7) % 7;
      if (m[1] === '下') diff += 7;
      if (m[1] === '下下') diff += 14;
      if (!m[1] && diff === 0) diff = 7;
      return addDays(today, diff);
    }

    m = /(?:^|[^\d])(\d{1,2})\s*[日號号]/.exec(src);
    if (m) {
      const dd = Number(m[1]);
      if (dd >= 1 && dd <= 31) return new Date(base.getFullYear(), base.getMonth(), dd);
    }

    return null;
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

  function parseTime(text, allDayHint) {
    const src = String(text || '');
    if (/全天|整天|all\s*day/i.test(src) || allDayHint) return { start: '00:00', end: '23:59', allDay: true };

    let m = /(\d{1,2})[:：](\d{2})\s*(?:-|–|~|至|到|—)\s*(\d{1,2})[:：](\d{2})/.exec(src);
    if (m) {
      return {
        start: `${pad(Number(m[1]))}:${m[2]}`,
        end: `${pad(Number(m[3]))}:${m[4]}`,
        allDay: false
      };
    }

    m = /(上午|早上|中午|下午|晚上)?\s*(\d{1,2}|[一二三四五六七八九十]{1,3})\s*[點点時时]\s*(半|\d{1,2}\s*分?)?\s*(?:-|–|~|至|到|—)\s*(上午|早上|中午|下午|晚上)?\s*(\d{1,2}|[一二三四五六七八九十]{1,3})\s*[點点時时]\s*(半|\d{1,2}\s*分?)?/.exec(src);
    if (m) {
      const s = buildHm(m[1], m[2], m[3]);
      const e = buildHm(m[4] || m[1], m[5], m[6]);
      if (s && e) return { start: s, end: e, allDay: false };
    }

    m = /(上午|早上|中午|下午|晚上)?\s*(\d{1,2}|[一二三四五六七八九十]{1,3})\s*[點点時时]\s*(半|\d{1,2}\s*分?)?/.exec(src);
    if (m) {
      const s = buildHm(m[1], m[2], m[3]);
      if (s) {
        const [h, mi] = s.split(':').map(Number);
        const t = Math.min(h * 60 + mi + 60, 23 * 60 + 59);
        return { start: s, end: `${pad(Math.floor(t / 60))}:${pad(t % 60)}`, allDay: false };
      }
    }

    m = /(\d{1,2})[:：](\d{2})/.exec(src);
    if (m) {
      const s = `${pad(Number(m[1]))}:${m[2]}`;
      const [h, mi] = s.split(':').map(Number);
      const t = Math.min(h * 60 + mi + 60, 23 * 60 + 59);
      return { start: s, end: `${pad(Math.floor(t / 60))}:${pad(t % 60)}`, allDay: false };
    }

    return { start: '09:00', end: '10:00', allDay: false };
  }

  function looksLikeAddress(line) {
    const s = String(line || '').trim();
    if (!s || s.length < 4 || s.length > 80) return false;
    if (/^(地點|地点|地址|位置|備註|备注|說明|说明|時間|时间|日期)\s*[:：]/i.test(s)) return false;
    if (/^(https?:\/\/|www\.)/i.test(s)) return false;
    if (/(?:市|縣|县|區|区|里|路|街|巷|弄|大道|道).{0,40}(?:號|号|樓|楼)/.test(s)) return true;
    if (/^(?:臺|台|新|桃|中|南|高|基|竹|嘉|彰|雲|云|屏|宜|花|東|东|澎|金|連|连).{0,12}(?:市|縣|县)/.test(s)) return true;
    return false;
  }

  function parseLocation(text) {
    const src = String(text || '');
    let m = /(?:地點|地点|地址|位置|會議地點|location)\s*[:：]\s*(.+)/i.exec(src);
    if (m) return m[1].trim().replace(/[，,。;；]\s*$/, '');
    m = /(?:@|＠)\s*([^\s，,。;；、]{2,30})/.exec(src);
    if (m) return m[1].trim();
    m = /([^\s，,。;；]{2,20}[\s]*\d{1,2}\s*樓)/.exec(src);
    if (m) return m[1].trim();
    m = /在\s*([^\s，,。;；]{2,20}?)\s*(?:舉行|召开|召開|開會|开会|進行|集合)/.exec(src);
    if (m) return m[1].trim();
    const lines = src.split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
    for (const line of lines) {
      if (looksLikeAddress(line)) return line;
    }
    return '';
  }

  function parseTitle(text) {
    const quoted = /「([^」]{2,60})」/.exec(String(text || ''));
    if (quoted && quoted[1]) return quoted[1].trim().slice(0, 60);
    const lines = String(text || '').split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
    const clean = (line) => line
      .replace(/\d{4}\s*[-\/.年]\s*\d{1,2}\s*[-\/.月]\s*\d{1,2}\s*[日號号]?/g, '')
      .replace(/\d{1,2}\s*月\s*\d{1,2}\s*[日號号]?/g, '')
      .replace(/(?:上午|早上|中午|下午|晚上)?\s*\d{1,2}\s*[點点時时]\s*(?:半|\d{1,2}\s*分?)?/g, '')
      .replace(/\d{1,2}[:：]\d{2}\s*(?:-|–|~|至|到|—)\s*\d{1,2}[:：]\d{2}/g, '')
      .replace(/\d{1,2}[:：]\d{2}/g, '')
      .replace(/(?:週|周|星期|禮拜)[一二三四五六日天]/g, '')
      .replace(/^(在|於|于)\s*/, '')
      .replace(/^[\s\-–—·|,，:：]+|[\s\-–—·|,，:：]+$/g, '')
      .trim();
    const hint = /(店長|店长|活動|活动|會議|会议|課程|课程|講座|讲座|聚會|聚会|出差|拜訪|拜访|面試|面试|發表|发表|演出|比賽|比赛|訓練|训练|工作坊|生日|婚禮|婚礼|尾牙|春酒|說明會|说明会|研討會|研讨会|展覽|展览|博覽會|博览会)/;
    for (const line of lines) {
      if (looksLikeAddress(line)) continue;
      if (!hint.test(line)) continue;
      const t = clean(line);
      if (t && t.length >= 2) return t.slice(0, 60);
    }
    for (const line of lines) {
      if (/^(地點|地点|地址|位置|備註|备注|說明|说明|時間|时间|日期|與會|参会|參加|主持|議程|议程)\s*[:：]/.test(line)) continue;
      if (looksLikeAddress(line)) continue;
      const t = clean(line);
      if (t && t.length >= 2) return t.slice(0, 60);
    }
    return '';
  }

  function ymd(d) {
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  }

  /* 解析起訖日期；只找到單一日期時，結束日期等於開始日期 */
  function parseDateRange(text, now) {
    const src = String(text || '');
    const base = now ? new Date(now) : new Date();
    const sepLoose = '(?:至|到|~|～|–|—|-)';
    const sepStrict = '(?:至|到|~|～|–|—|\\s+-\\s+)';
    const make = (y, m, d) => {
      const dt = new Date(y, m - 1, d);
      return dt.getFullYear() === y && dt.getMonth() === m - 1 && dt.getDate() === d ? dt : null;
    };

    /* 完整日期範圍：2026-12-20 至 2026-12-22、2026/12/20 - 22 */
    let m = new RegExp(`(\\d{4})\\s*[-\\/.年]\\s*(\\d{1,2})\\s*[-\\/.月]\\s*(\\d{1,2})\\s*[日號号]?\\s*${sepStrict}\\s*(?:(\\d{4})\\s*[-\\/.年]\\s*)?(?:(\\d{1,2})\\s*[-\\/.月]\\s*)?(\\d{1,2})\\s*[日號号]?`).exec(src);
    if (m) {
      const y1 = Number(m[1]);
      const mo1 = Number(m[2]);
      const d1 = Number(m[3]);
      let y2 = m[4] ? Number(m[4]) : y1;
      const mo2 = Number(m[5] || mo1);
      const d2 = Number(m[6]);
      const start = make(y1, mo1, d1);
      let end = make(y2, mo2, d2);
      if (start && end) {
        if (!m[4] && end < start) end = make(y2 + 1, mo2, d2);
        if (end && end >= start) return { startDate: ymd(start), endDate: ymd(end) };
      }
    }

    /* 中文月日範圍：12月20日 至 12月22日、12月20日至22日 */
    m = new RegExp(`(\\d{1,2})\\s*月\\s*(\\d{1,2})\\s*[日號号]?\\s*${sepLoose}\\s*(?:(\\d{1,2})\\s*月\\s*)?(\\d{1,2})\\s*[日號号]?`).exec(src);
    if (m) {
      const mo1 = Number(m[1]);
      const d1 = Number(m[2]);
      const mo2 = Number(m[3] || mo1);
      const d2 = Number(m[4]);
      const start = make(base.getFullYear(), mo1, d1);
      let end = make(base.getFullYear(), mo2, d2);
      if (start && end) {
        if (!m[3] && end < start) end = make(base.getFullYear() + 1, mo2, d2);
        if (end && end >= start) return { startDate: ymd(start), endDate: ymd(end) };
      }
    }

    /* 斜線範圍：12/20-12/22、12/20-22 */
    m = new RegExp(`(\\d{1,2})\\s*/\\s*(\\d{1,2})\\s*${sepLoose}\\s*(?:(\\d{1,2})\\s*/\\s*)?(\\d{1,2})`).exec(src);
    if (m) {
      const mo1 = Number(m[1]);
      const d1 = Number(m[2]);
      const mo2 = Number(m[3] || mo1);
      const d2 = Number(m[4]);
      const start = make(base.getFullYear(), mo1, d1);
      let end = make(base.getFullYear(), mo2, d2);
      if (start && end) {
        if (!m[3] && end < start) end = make(base.getFullYear() + 1, mo2, d2);
        if (end && end >= start) return { startDate: ymd(start), endDate: ymd(end) };
      }
    }

    const d = parseDate(src, base);
    return d ? { startDate: ymd(d), endDate: ymd(d) } : null;
  }

  function parse(text, now) {
    const raw = String(text || '').trim();
    const base = now ? new Date(now) : new Date();
    const warnings = [];

    const range = parseDateRange(raw, base);
    if (!range) warnings.push('沒辨識到日期，已預設為今天，請手動調整');
    const time = parseTime(raw);
    const location = parseLocation(raw);
    const title = parseTitle(raw) || '新行程';

    const lines = raw.split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
    const rest = lines.filter((l) => {
      if (l === title) return false;
      if (looksLikeAddress(l)) return false;
      if (/\d{1,2}[:：]\d{2}\s*[-–~至到—]\s*\d{1,2}[:：]\d{2}/.test(l)) return false;
      if (/^(地點|地点|地址|位置|location)\s*[:：]/i.test(l)) return false;
      if (/^(時間|时间|日期)\s*[:：]/.test(l)) return false;
      return true;
    });
    const description = rest.length > 1 ? rest.join('\n') : '';

    const startDate = range ? range.startDate : ymd(base);
    return {
      title,
      date: startDate,
      startDate,
      endDate: range ? range.endDate : startDate,
      startTime: time.start,
      endTime: time.end,
      allDay: time.allDay,
      location,
      description,
      warnings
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
      if (unit === 'WEEKLY' && byDay.length) parts.push(`BYDAY=${byDay.join(',')}`);
      if (unit === 'MONTHLY' && opts.byMonthDay) parts.push(`BYMONTHDAY=${opts.byMonthDay}`);
    } else {
      parts.push(`FREQ=${String(opts.freq).toUpperCase()}`);
    }

    if (interval > 1) parts.push(`INTERVAL=${interval}`);
    if (opts.endType === 'count' && Number(opts.count) > 0) {
      parts.push(`COUNT=${Math.min(Number(opts.count), 999)}`);
    } else if (opts.endType === 'until' && opts.until) {
      if (opts.allDay) {
        parts.push(`UNTIL=${String(opts.until).replace(/-/g, '')}`);
      } else {
        const dt = new Date(`${opts.until}T23:59:59`);
        parts.push(`UNTIL=${dt.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z')}`);
      }
    }
    return `RRULE:${parts.join(';')}`;
  }

  return { parse, parseDate, parseTime, buildRRule };
})();