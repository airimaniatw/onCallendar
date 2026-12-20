'use strict';

/* 日期與網格計算工具 */
window.CW = window.CW || {};

window.CW.dateUtils = (function () {
  const WEEK_CN = ['週日', '週一', '週二', '週三', '週四', '週五', '週六'];
  const WEEK_SHORT = ['日', '一', '二', '三', '四', '五', '六'];
  const MONTH_CN = ['1 月', '2 月', '3 月', '4 月', '5 月', '6 月',
                    '7 月', '8 月', '9 月', '10 月', '11 月', '12 月'];
  const WEEK_EN = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const WEEK_SHORT_EN = ['S', 'M', 'T', 'W', 'T', 'F', 'S'];
  const MONTH_EN = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
                    'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

  function isEnglish() {
    try {
      return Boolean(window.CW && window.CW.i18n && window.CW.i18n.getLocale() === 'en');
    } catch {
      return false;
    }
  }

  function weekdayLong(idx) {
    return isEnglish() ? WEEK_EN[idx] : WEEK_CN[idx];
  }

  function weekdayShort(idx) {
    return isEnglish() ? WEEK_SHORT_EN[idx] : WEEK_SHORT[idx];
  }

  const pad = (n) => String(n).padStart(2, '0');

  function startOfDay(d) {
    const x = new Date(d);
    x.setHours(0, 0, 0, 0);
    return x;
  }

  function addDays(d, n) {
    const x = new Date(d);
    x.setDate(x.getDate() + n);
    return x;
  }

  function ymd(d) {
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  }

  function parseYmd(s) {
    const m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(String(s || ''));
    if (!m) return null;
    const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
    return isNaN(d.getTime()) ? null : d;
  }

  function isSameDay(a, b) {
    return a && b
      && a.getFullYear() === b.getFullYear()
      && a.getMonth() === b.getMonth()
      && a.getDate() === b.getDate();
  }

  function daysBetween(a, b) {
    return Math.round((startOfDay(b) - startOfDay(a)) / 86400000);
  }

  /* ISO 週數 */
  function isoWeek(date) {
    const d = new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()));
    const dayNum = d.getUTCDay() || 7;
    d.setUTCDate(d.getUTCDate() + 4 - dayNum);
    const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
    return Math.ceil(((d - yearStart) / 86400000 + 1) / 7);
  }

  /* 月檢視：回傳 weeks*7 天（含首尾補位） */
  function monthGridDays(cursor, weeks, weekStartsOn) {
    const first = new Date(cursor.getFullYear(), cursor.getMonth(), 1);
    const offset = (first.getDay() - weekStartsOn + 7) % 7;
    const start = addDays(first, -offset);
    const total = (weeks || 5) * 7;
    const days = [];
    for (let i = 0; i < total; i++) days.push(addDays(start, i));
    return days;
  }

  /* 週檢視：回傳 7 天 */
  function weekDays(cursor, weekStartsOn) {
    const offset = (cursor.getDay() - weekStartsOn + 7) % 7;
    const start = addDays(startOfDay(cursor), -offset);
    const days = [];
    for (let i = 0; i < 7; i++) days.push(addDays(start, i));
    return days;
  }

  /* 判斷某週（以該週第一天代表）是否為本週 */
  function isCurrentWeek(firstDay) {
    const today = startOfDay(new Date());
    const diff = daysBetween(firstDay, today);
    return diff >= 0 && diff < 7;
  }

  /* Google 的 dateTime / date 字串 → 本地日期 */
  function toDate(value, allDay) {
    if (!value) return null;
    if (allDay || /^\d{4}-\d{2}-\d{2}$/.test(value)) return parseYmd(value.slice(0, 10));
    const d = new Date(value);
    return isNaN(d.getTime()) ? null : d;
  }

  function hm(date) {
    return `${pad(date.getHours())}:${pad(date.getMinutes())}`;
  }

  /* 本地日期 → 帶時區位移的 Google dateTime */
  function toGoogleDateTime(date) {
    const off = -date.getTimezoneOffset();
    const sign = off >= 0 ? '+' : '-';
    const abs = Math.abs(off);
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
      + `T${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`
      + `${sign}${pad(Math.floor(abs / 60))}:${pad(abs % 60)}`;
  }

  function localTimeZone() {
    try { return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'; } catch { return 'UTC'; }
  }

  function monthTitle(d) {
    if (isEnglish()) return `${MONTH_EN[d.getMonth()]} ${d.getFullYear()}`;
    return `${d.getFullYear()} 年 ${d.getMonth() + 1} 月`;
  }

  function weekTitle(days) {
    const a = days[0];
    const b = days[6];
    if (isEnglish()) {
      if (a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth()) {
        return `${MONTH_EN[a.getMonth()]} ${a.getDate()}–${b.getDate()}, ${a.getFullYear()}`;
      }
      return `${MONTH_EN[a.getMonth()]} ${a.getDate()} – ${MONTH_EN[b.getMonth()]} ${b.getDate()}, ${b.getFullYear()}`;
    }
    if (a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth()) {
      return `${a.getFullYear()} 年 ${a.getMonth() + 1} 月 ${a.getDate()}–${b.getDate()} 日`;
    }
    return `${a.getFullYear()} 年 ${a.getMonth() + 1}/${a.getDate()} – ${b.getMonth() + 1}/${b.getDate()}`;
  }

  return {
    WEEK_CN, WEEK_SHORT, MONTH_CN, pad, startOfDay, addDays, ymd, parseYmd,
    isSameDay, daysBetween, isoWeek, monthGridDays, weekDays, isCurrentWeek,
    toDate, hm, toGoogleDateTime, localTimeZone, monthTitle, weekTitle,
    weekdayLong, weekdayShort
  };
})();