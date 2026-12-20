'use strict';

/* 本週行程氣泡視窗 */
(function () {
  const listEl = document.getElementById('list');
  const headDate = document.getElementById('head-date');
  const headTitle = document.getElementById('head-title');

  const T = (window.CW && window.CW.t) || {};
  let hoverOpen = false;
  let hideTimer = null;

  function resetPopupState() {
    hoverOpen = false;
    if (hideTimer) {
      clearTimeout(hideTimer);
      hideTimer = null;
    }
  }
  const WEEK_CN = ['週日', '週一', '週二', '週三', '週四', '週五', '週六'];
  const WEEK_EN = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

  function weekdayLabel(idx) {
    const labels = (T && T.repWeekdays) || WEEK_CN;
    return labels[idx] || WEEK_CN[idx];
  }
  const MAP_SVG = '<svg class="ico" viewBox="0 0 24 24"><path d="M12 21s6.5-5.6 6.5-11a6.5 6.5 0 1 0-13 0C5.5 15.4 12 21 12 21z"/><circle cx="12" cy="10" r="2.4"/></svg>';
  const EDIT_SVG = '<svg class="ico" viewBox="0 0 24 24"><path d="M4.5 19.5h4l10-10-4-4-10 10z"/><path d="M14.5 5.5l4 4"/></svg>';

  function pad(n) { return String(n).padStart(2, '0'); }
  function hm(d) { return pad(d.getHours()) + ':' + pad(d.getMinutes()); }
  function ymd(d) { return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); }

  function reportHeight() {
    requestAnimationFrame(() => {
      const h = Math.ceil(document.documentElement.scrollHeight);
      try { window.api.bubble.resize(h); } catch (e) { /* ignore */ }
    });
  }

  function renderEmpty(text) {
    listEl.innerHTML = '';
    const d = document.createElement('div');
    d.className = 'empty';
    d.textContent = text;
    listEl.appendChild(d);
    reportHeight();
  }

  function startOfWeek(base, weekStartsOn) {
    const d = new Date(base.getFullYear(), base.getMonth(), base.getDate());
    const diff = (d.getDay() - (Number(weekStartsOn) || 0) + 7) % 7;
    d.setDate(d.getDate() - diff);
    return d;
  }

  function startOfDay(d) {
    return new Date(d.getFullYear(), d.getMonth(), d.getDate());
  }

  function addDays(d, n) {
    const x = new Date(d);
    x.setDate(x.getDate() + n);
    return x;
  }

  function evDate(ev) {
    if (ev.allDay && typeof ev.start === 'string') return new Date(ev.start.slice(0, 10) + 'T00:00:00');
    return new Date(ev.start);
  }

  function fmtDate(d) {
    return (d.getMonth() + 1) + '/' + d.getDate();
  }

  function eventSpan(ev) {
    const s = evDate(ev);
    if (!s || isNaN(s.getTime())) return null;
    let e = (ev.allDay && typeof ev.end === 'string')
      ? new Date(ev.end.slice(0, 10) + 'T00:00:00')
      : new Date(ev.end);
    if (!e || isNaN(e.getTime()) || e < s) e = new Date(s);
    const start = startOfDay(s);
    const end = startOfDay(e);
    const dayCount = ev.allDay
      ? Math.max(1, Math.round((end - start) / 86400000))
      : Math.max(1, Math.round((end - start) / 86400000) + 1);
    return {
      start,
      endInclusive: addDays(start, dayCount - 1),
      dayCount,
      multi: dayCount > 1
    };
  }

  function occursOn(ev, day) {
    const span = eventSpan(ev);
    if (!span) return false;
    const d = startOfDay(day);
    return d >= span.start && d < addDays(span.start, span.dayCount);
  }

  function buildRow(ev, day) {
    const row = document.createElement('div');
    row.className = 'row';
    const span = eventSpan(ev);
    const d = startOfDay(day);
    const outside = span && (d < span.start || d > span.endInclusive);
    if (outside) row.classList.add('dim');

    const time = document.createElement('div');
    time.className = 'time';
    if (ev.allDay) {
      time.textContent = T.allDay || '全天';
    } else {
      const s = new Date(ev.start);
      const e = new Date(ev.end);
      time.textContent = isNaN(e.getTime()) ? hm(s) : hm(s) + '–' + hm(e);
    }
    row.appendChild(time);

    const body = document.createElement('div');
    body.className = 'body';
    body.style.setProperty('--c', ev.color || '#5b9dd9');

    const title = document.createElement('div');
    title.className = 'title';
    title.textContent = ev.title;
    body.appendChild(title);

    if (span && span.multi) {
      const range = document.createElement('div');
      range.className = 'range';
      range.textContent = fmtDate(span.start) + '–' + fmtDate(span.endInclusive);
      body.appendChild(range);
    }

    if (ev.location) {
      const sub = document.createElement('div');
      sub.className = 'sub';
      sub.textContent = ev.location;
      body.appendChild(sub);
    }
    row.appendChild(body);

    const acts = document.createElement('div');
    acts.className = 'acts';

    const bMap = document.createElement('button');
    bMap.className = 'icon-btn';
    bMap.innerHTML = MAP_SVG;
    if (ev.location) {
      bMap.title = T.openInMaps || '在地圖中開啟地點';
      bMap.addEventListener('click', () => {
        window.api.openExternal('https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(ev.location));
      });
    } else {
      bMap.title = T.noLocation || '此行程沒有地點';
      bMap.disabled = true;
      bMap.style.opacity = '0.3';
      bMap.style.cursor = 'default';
    }
    acts.appendChild(bMap);

    const bEdit = document.createElement('button');
    bEdit.className = 'icon-btn';
    bEdit.title = T.editEvent || '編輯行程';
    bEdit.innerHTML = EDIT_SVG;
    bEdit.addEventListener('click', () => {
      window.api.bubble.edit({ eventId: ev.id, calendarId: ev.calendarId });
    });
    acts.appendChild(bEdit);

    row.appendChild(acts);
    return row;
  }

  async function load() {
    let s = null;
    let st = null;
    try { s = await window.api.settings.get(); } catch (e) { /* ignore */ }
    try { st = await window.api.auth.status(); } catch (e) { /* ignore */ }

    if (window.CW && window.CW.i18n) {
      window.CW.i18n.setLocale((s && s.appearance && s.appearance.locale) || navigator.language);
    }
    document.documentElement.dataset.theme = (s && s.appearance && s.appearance.theme === 'light') ? 'light' : 'dark';

    document.title = T.bubbleWeek;
    const btnNew = document.getElementById('btn-new');
    const btnImport = document.getElementById('btn-import');
    const btnOpen = document.getElementById('btn-open');
    const btnSettings = document.getElementById('btn-settings');
    const btnClose = document.getElementById('btn-close');
    if (btnNew) { btnNew.title = T.newEvent; btnNew.setAttribute('aria-label', T.newEvent); }
    if (btnImport) { btnImport.title = T.importFromClipboard; btnImport.setAttribute('aria-label', T.importFromClipboard); }
    if (btnOpen) { btnOpen.title = T.openCalendar; btnOpen.setAttribute('aria-label', T.openCalendar); }
    if (btnSettings) { btnSettings.title = T.settings; btnSettings.setAttribute('aria-label', T.settings); }
    if (btnClose) { btnClose.title = T.close; btnClose.setAttribute('aria-label', T.close); }
    const now = new Date();
    const today = startOfDay(now);
    const weekStartsOn = (s && s.view && s.view.weekStartsOn) || 0;
    const start = startOfWeek(now, weekStartsOn);
    const end = new Date(start);
    end.setDate(end.getDate() + 7);
    end.setMilliseconds(-1);
    /* 氣泡只列今天起、到本週末為止的剩餘行程，昨天以前不再顯示 */
    const remainingStart = today > start ? today : start;

    headTitle.textContent = T.bubbleWeek || '本週行程';
    const fmt = (d) => (d.getMonth() + 1) + '/' + d.getDate();
    headDate.textContent = fmt(remainingStart) + ' – ' + fmt(end);

    renderEmpty(T.bubbleLoading || '讀取中…');

    try {
      const sourceType = (s && s.sourceType) || (st && st.sourceType) || 'google';
      let events = [];

      if (sourceType === 'local') {
        const res = await window.api.local.list();
        events = Array.isArray(res && res.events) ? res.events : [];
      } else if (sourceType === 'ics') {
        const res = await window.api.ics.sync();
        events = Array.isArray(res) ? res : (Array.isArray(res && res.events) ? res.events : []);
      } else {
        if (!st || !st.connected) { renderEmpty(T.notConnected || '尚未連線 Google 行事曆'); return; }
        const cals = await window.api.gcal.calendars();
        const ids = (cals || []).filter((c) => c.selected !== false).map((c) => c.key || c.id);
        events = (await window.api.gcal.events({
          timeMin: start.toISOString(),
          timeMax: end.toISOString(),
          calendarIds: ids.length ? ids : (cals || []).map((c) => c.key || c.id),
          maxPages: 4
        })) || [];
      }

      if (s && s.view && s.view.toolbarFont) {
        document.documentElement.style.setProperty('--ui-font', (s.view.uiFont || 13) + 'px');
      }

      const list = (events || []).filter((ev) => ev.status !== 'cancelled');

      listEl.innerHTML = '';
      let shown = 0;

      for (let i = 0; i < 7; i++) {
        const day = new Date(start);
        day.setDate(day.getDate() + i);
        if (day < today) continue;
        const key = ymd(day);
        const dayEvents = list.filter((ev) => occursOn(ev, day))
          .sort((a, b) => {
            if (a.allDay !== b.allDay) return a.allDay ? -1 : 1;
            return new Date(a.start) - new Date(b.start);
          });
        if (!dayEvents.length) continue;

        const isToday = key === ymd(now);
        const wrap = document.createElement('div');
        wrap.className = 'day';

        const hd = document.createElement('div');
        hd.className = 'day-hd' + (isToday ? ' today' : '');
        const lab = document.createElement('span');
        lab.textContent = weekdayLabel(day.getDay()) + ' · ' + (day.getMonth() + 1) + '/' + day.getDate();
        hd.appendChild(lab);
        if (isToday) {
          const tag = document.createElement('span');
          tag.className = 'day-tag';
          tag.textContent = T.today || '今天';
          hd.appendChild(tag);
        }
        wrap.appendChild(hd);

        dayEvents.forEach((ev) => { wrap.appendChild(buildRow(ev, day)); shown += 1; });
        listEl.appendChild(wrap);
      }

      if (!shown) { renderEmpty(T.bubbleWeekEmpty || '本週沒有行程'); return; }
      reportHeight();
    } catch (err) {
      renderEmpty((T.loadFailedPrefix || '讀取失敗：') + String(err.message || err));
    }
  }

  document.getElementById('btn-close').addEventListener('click', () => window.api.bubble.hide());
  document.getElementById('btn-open').addEventListener('click', () => window.api.bubble.openMain('today'));
  document.getElementById('btn-new').addEventListener('click', () => window.api.bubble.newEvent());
  document.getElementById('btn-import').addEventListener('click', () => window.api.bubble.importClipboard());
  document.getElementById('btn-settings').addEventListener('click', () => window.api.bubble.openSettings());
  window.api.bubble.onRefresh(load);

  /* 滑鼠移入小窗時取消托盤 mouse-leave 的延遲關閉，避免「移過去就消失」 */
  function keepOpen() {
    hoverOpen = true;
    if (hideTimer) {
      clearTimeout(hideTimer);
      hideTimer = null;
    }
    window.api.bubble.keep();
  }
  document.addEventListener('mouseenter', keepOpen);
  document.addEventListener('mousemove', keepOpen);
  document.addEventListener('mouseleave', () => {
    hoverOpen = false;
    if (hideTimer) clearTimeout(hideTimer);
    hideTimer = setTimeout(() => {
      hideTimer = null;
      if (!hoverOpen) window.api.bubble.hide();
    }, 220);
  });
  if (window.api.bubble.onCollapsed) {
    window.api.bubble.onCollapsed(resetPopupState);
  }
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) resetPopupState();
  });

  load();
})();
