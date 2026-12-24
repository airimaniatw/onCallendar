'use strict';

/* 網格渲染：月檢視 / 週檢視 */
window.CW = window.CW || {};

window.CW.views = (function () {
  const DU = window.CW.dateUtils;
  const ICONS = window.CW.icons;
  const T = window.CW.t;

  /* 週數欄寬度：跟著字級走，不再用固定像素硬撐 */
  const WEEKNO_W = 'calc(4.4em + 8px)';

  function weekColumns(showWeekNumbers, mode) {
    return showWeekNumbers || mode === 'week'
      ? `${WEEKNO_W} repeat(7, minmax(0, 1fr))`
      : 'repeat(7, minmax(0, 1fr))';
  }

  /* 週檢視的垂直時段分區：四段共用同一組列高 */
  const SECTION_RATIOS = {
    allday: 0.20,
    morning: 0.25,
    afternoon: 0.25,
    evening: 0.25
  };
  const SECTIONS = [
    { key: 'allday', labelKey: 'sectionAllday', ariaKey: 'sectionAlldayAria' },
    { key: 'morning', labelKey: 'sectionMorning', ariaKey: 'sectionMorningAria' },
    { key: 'afternoon', labelKey: 'sectionAfternoon', ariaKey: 'sectionAfternoonAria' },
    { key: 'evening', labelKey: 'sectionEvening', ariaKey: 'sectionEveningAria' }
  ];

  function weekdayRow(container, weekStartsOn, showWeekNumbers, mode, days) {
    container.innerHTML = '';
    container.style.gridTemplateColumns = weekColumns(showWeekNumbers, mode);

    if (showWeekNumbers || mode === 'week') {
      const w = document.createElement('div');
      w.className = 'wd weekno';
      /* 週檢視把週數放在表頭第一格，左側時段軸只留「全日／上午／下午／晚上」 */
      if (mode === 'week' && days && days.length) {
        w.textContent = showWeekNumbers ? `W${DU.isoWeek(days[0])}` : '';
        if (!showWeekNumbers) w.setAttribute('aria-hidden', 'true');
      } else {
        w.textContent = T.weekNo;
      }
      container.appendChild(w);
    }

    for (let i = 0; i < 7; i++) {
      const idx = (weekStartsOn + i) % 7;
      const el = document.createElement('div');
      el.className = 'wd' + (idx === 0 || idx === 6 ? ' weekend' : '');
      el.textContent = DU.weekdayShort(idx);
      container.appendChild(el);
    }
  }

  /* ---------------- 事件完整標題浮層 ---------------- */
  let tipEl = null;
  let tipTimer = null;
  let dragCopyHintEl = null;
  let dragTooltipEl = null;
  let dragCopySourceEl = null;
  let dragCopyTargetEl = null;
  let dragCopyX = 0;
  let dragCopyY = 0;
  let dragTargetKey = '';
  let dragCancelled = false;

  function setDragCopyHint(on, x, y) {
    if (!on) {
      if (dragCopyHintEl) {
        dragCopyHintEl.remove();
        dragCopyHintEl = null;
      }
      return;
    }
    if (!dragCopyHintEl) {
      dragCopyHintEl = document.createElement('div');
      dragCopyHintEl.className = 'drag-copy-hint';
      dragCopyHintEl.textContent = '+';
      dragCopyHintEl.title = T.copyEvent;
      document.body.appendChild(dragCopyHintEl);
    }
    dragCopyHintEl.style.left = `${Math.round(Number(x) || 0) + 14}px`;
    dragCopyHintEl.style.top = `${Math.round(Number(y) || 0) + 14}px`;
  }

  function positionDragTooltip(x, y) {
    if (!dragTooltipEl) return;
    const pad = 8;
    const gap = 14;
    const w = dragTooltipEl.offsetWidth;
    const h = dragTooltipEl.offsetHeight;
    let left = x + gap;
    let top = y + gap;
    if (left + w > window.innerWidth - pad) left = x - w - gap;
    if (top + h > window.innerHeight - pad) top = y - h - gap;
    left = Math.max(pad, Math.min(left, window.innerWidth - w - pad));
    top = Math.max(pad, Math.min(top, window.innerHeight - h - pad));
    dragTooltipEl.style.left = `${Math.round(left)}px`;
    dragTooltipEl.style.top = `${Math.round(top)}px`;
  }

  function updateDragTooltip(copy, x, y) {
    if (!dragCopySourceEl || !dragTargetKey) return;
    if (!dragTooltipEl) {
      dragTooltipEl = document.createElement('div');
      dragTooltipEl.className = 'drag-tooltip';
      document.body.appendChild(dragTooltipEl);
    }
    const label = copy ? (T.dragCopyTo || '複製到') : (T.dragMoveTo || '移動到');
    dragTooltipEl.textContent = `${label} ${dragTargetKey}`;
    positionDragTooltip(x, y);
  }

  function updateDragCopyState(copy, x, y) {
    if (Number.isFinite(x)) dragCopyX = x;
    if (Number.isFinite(y)) dragCopyY = y;
    setDragCopyHint(copy, dragCopyX, dragCopyY);
    if (dragCopySourceEl) dragCopySourceEl.classList.toggle('copy-drag', copy);
    if (dragCopyTargetEl) dragCopyTargetEl.classList.toggle('copy-target', copy);
    updateDragTooltip(copy, dragCopyX, dragCopyY);
  }

  function cleanupDragVisuals() {
    if (dragCopySourceEl) dragCopySourceEl.classList.remove('dragging', 'copy-drag');
    if (dragCopyTargetEl) dragCopyTargetEl.classList.remove('drop-target', 'copy-target');
    if (dragTooltipEl) {
      dragTooltipEl.remove();
      dragTooltipEl = null;
    }
    dragCopySourceEl = null;
    dragCopyTargetEl = null;
    dragTargetKey = '';
    setDragCopyHint(false);
  }

  function bindEventDrag(el, ev) {
    const canDrag = ev.sourceType !== 'ics';
    el.draggable = canDrag;
    if (!canDrag) return;

    el.addEventListener('dragstart', (e) => {
      hideTip();
      e.dataTransfer.effectAllowed = 'copyMove';
      e.dataTransfer.setData('text/plain', JSON.stringify({
        id: ev.id,
        key: ev.key || '',
        calendarId: ev.calendarId || '',
        accountId: ev.accountId || '',
        sourceType: ev.sourceType || '',
        recurringEventId: ev.recurringEventId || null,
        allDay: Boolean(ev.allDay),
        start: ev.start,
        end: ev.end
      }));
      el.classList.add('dragging');
      dragCancelled = false;
      dragTargetKey = String(ev.start).slice(0, 10);
      dragCopySourceEl = el;
      dragCopyX = e.clientX;
      dragCopyY = e.clientY;
      if (window.api.win.setDragging) window.api.win.setDragging(true);
      updateDragCopyState(Boolean(e.ctrlKey));
    });

    el.addEventListener('drag', (e) => {
      const copy = Boolean(e.ctrlKey);
      updateDragCopyState(copy, e.clientX, e.clientY);
      if (window.api.win.setModifiers) {
        window.api.win.setModifiers({ ctrl: copy, alt: Boolean(e.altKey) });
      }
      if (e.dataTransfer) e.dataTransfer.dropEffect = copy ? 'copy' : 'move';
    });

    el.addEventListener('dragend', () => {
      cleanupDragVisuals();
      closeMorePopover();
      if (window.api.win.setDragging) window.api.win.setDragging(false);
    });
  }

  function onDragModifierChange(e) {
    if (!dragCopySourceEl) return;
    if (e.key === 'Escape' || e.key === 'Esc') {
      e.preventDefault();
      e.stopImmediatePropagation();
      dragCancelled = true;
      cleanupDragVisuals();
      closeMorePopover();
      if (window.api.win.setDragging) window.api.win.setDragging(false);
      return;
    }
    if (e.key === 'Control' || e.key === 'Alt') updateDragCopyState(Boolean(e.ctrlKey));
  }
  window.addEventListener('keydown', onDragModifierChange, true);
  window.addEventListener('keyup', onDragModifierChange, true);

  function hideTip() {
    clearTimeout(tipTimer);
    tipTimer = null;
    if (tipEl) {
      tipEl.remove();
      tipEl = null;
    }
  }

  function mapUrl(loc) {
    return 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(loc);
  }

  /* 懸停浮層與 +N 彈層共用同一套行結構，避免兩邊排版分叉 */
  function eventLineEl(ev) {
    const line = document.createElement('div');
    line.className = 'ev-line';

    const timeCol = document.createElement('div');
    timeCol.className = 'ev-line-time';
    if (ev.allDay) {
      timeCol.textContent = T.sectionAllday;
    } else {
      const s = DU.toDate(ev.start, false);
      const e = DU.toDate(ev.end, false);
      timeCol.textContent = s ? (e ? `${DU.hm(s)}–${DU.hm(e)}` : DU.hm(s)) : T.sectionAllday;
    }
    line.appendChild(timeCol);

    const body = document.createElement('div');
    body.className = 'ev-line-body';

    const title = document.createElement('div');
    title.className = 'ev-line-title';
    title.textContent = ev.title;
    body.appendChild(title);

    if (ev.location) {
      const loc = document.createElement('button');
      loc.type = 'button';
      loc.className = 'ev-line-loc';
      loc.title = `在地圖中開啟：${ev.location}`;
      const pin = document.createElement('span');
      pin.className = 'ev-line-pin';
      pin.innerHTML = '<svg class="ico sm" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 21s6.5-5.6 6.5-11a6.5 6.5 0 1 0-13 0C5.5 15.4 12 21 12 21z"/><circle cx="12" cy="10" r="2.4"/></svg>';
      loc.appendChild(pin);
      loc.appendChild(document.createTextNode(ev.location));
      loc.addEventListener('click', (e2) => {
        e2.stopPropagation();
        window.api.openExternal(mapUrl(ev.location));
      });
      body.appendChild(loc);
    }

    if (ev.recurringEventId) {
      const rec = document.createElement('div');
      rec.className = 'ev-line-meta';
      rec.textContent = '重複行程';
      body.appendChild(rec);
    }

    line.appendChild(body);
    return line;
  }

  function showTip(target, ev) {
    /* 同屏只留一個浮層：滑到事件條時先收起 +N 彈層 */
    closeMorePopover();
    hideTip();
    tipEl = document.createElement('div');
    tipEl.className = 'ev-tip';
    tipEl.appendChild(eventLineEl(ev));

    document.body.appendChild(tipEl);

    /* 允許滑鼠移進浮層再點地點，不會一離開事件條就消失 */
    tipEl.addEventListener('mouseenter', () => clearTimeout(tipTimer));
    tipEl.addEventListener('mouseleave', () => {
      clearTimeout(tipTimer);
      tipTimer = setTimeout(hideTip, 360);
    });

    const r = target.getBoundingClientRect();
    const tr = tipEl.getBoundingClientRect();
    let left = Math.min(Math.max(6, r.left), Math.max(6, window.innerWidth - tr.width - 6));
    let top = r.bottom + 2;
    if (top + tr.height > window.innerHeight - 6) {
      top = Math.max(6, r.top - tr.height - 5);
    }
    tipEl.style.left = `${Math.round(left)}px`;
    tipEl.style.top = `${Math.round(top)}px`;
  }

  function eventSpan(ev) {
    const s = DU.toDate(ev.start, ev.allDay);
    let e = DU.toDate(ev.end, ev.allDay);
    if (!s) return null;
    if (!e || e < s) e = s;
    const a = DU.startOfDay(s);
    const b = DU.startOfDay(e);
    const diff = DU.daysBetween(a, b);
    /* 全天事件的結束日是排他日期，跨幾日就等於差值；定時事件含首尾兩天 */
    const span = Math.max(1, ev.allDay ? diff : diff + 1);
    return { start: a, end: b, span: span, multi: span > 1 };
  }

  function eventEl(ev, settings, handlers, dim, spanInfo) {
    const el = document.createElement('div');
    const span = spanInfo || eventSpan(ev);
    el.className = 'ev' + (ev.allDay ? ' allDay' : '') + (span && span.multi ? ' span-ev' : '') + (dim ? ' dim' : '');
    el.draggable = ev.sourceType !== 'ics';
    el.dataset.id = ev.id;
    el.dataset.cal = ev.calendarId;
    el.style.setProperty('--c', ev.color || '#6ea8f0');

    const tip = [];
    tip.push(ev.title);
    if (ev.allDay) tip.push(T.sectionAllday);
    else {
      const s = DU.toDate(ev.start, false);
      const e = DU.toDate(ev.end, false);
      if (s && e) tip.push(`${DU.hm(s)} – ${DU.hm(e)}`);
    }
    if (ev.location) tip.push(ev.location);
    if (ev.recurringEventId) tip.push('（重複行程）');
    const tipText = tip.join('　·　');

    const bar = document.createElement('span');
    bar.className = 'bar';
    el.appendChild(bar);

    if (settings.view.showTime && !ev.allDay) {
      const s = DU.toDate(ev.start, false);
      if (s) {
        const t = document.createElement('span');
        t.className = 't';
        t.textContent = DU.hm(s);
        el.appendChild(t);
      }
    }

    const name = document.createElement('span');
    name.className = 'n';
    name.textContent = ev.title;
    el.appendChild(name);

    /* 欄寬不足時用浮層顯示完整標題，避免只看得到「富鐘鐵道藝術…」 */
    el.addEventListener('mouseenter', () => {
      clearTimeout(tipTimer);
      tipTimer = setTimeout(() => showTip(el, ev), 240);
    });
    el.addEventListener('mouseleave', () => {
      clearTimeout(tipTimer);
      tipTimer = setTimeout(hideTip, 360);
    });

    el.addEventListener('click', (e) => {
      e.stopPropagation();
      hideTip();
      handlers.onEventClick(ev);
    });

    bindEventDrag(el, ev);

    return el;
  }

  function sectionOf(ev) {
    if (ev.allDay) return 'allday';
    const s = DU.toDate(ev.start, false);
    if (!s) return 'allday';
    const h = s.getHours();
    if (h < 12) return 'morning';
    if (h < 18) return 'afternoon';
    return 'evening';
  }

  /* 更多行程：與其他次級選單同一套浮層樣式，錨定在被點的 +N 上 */
  let morePop = null;
  let moreCloseTimer = null;
  let moreTrack = null;

  /* 滑鼠離開「該天格子」或「彈層」後才收起，兩者之間移動不算離開 */
  function cancelMoreClose() {
    if (moreCloseTimer) { clearTimeout(moreCloseTimer); moreCloseTimer = null; }
  }

  function scheduleMoreClose(delay) {
    if (dragCopySourceEl) return;
    cancelMoreClose();
    moreCloseTimer = setTimeout(() => { moreCloseTimer = null; closeMorePopover(); }, delay || 360);
  }

  function closeMorePopover() {
    if (dragCopySourceEl) return;
    cancelMoreClose();
    if (morePop) { morePop.remove(); morePop = null; }
    if (moreTrack) {
      document.removeEventListener('mousemove', moreTrack, true);
      moreTrack = null;
    }
    document.removeEventListener('mousedown', onMoreOutside, true);
    document.removeEventListener('keydown', onMoreKey, true);
    window.removeEventListener('scroll', closeMorePopover, true);
    window.removeEventListener('blur', closeMorePopover);
  }

  function onMoreOutside(e) {
    if (dragCopySourceEl) return;
    if (!morePop) return;
    if (e.target && e.target.closest && e.target.closest('.popover, .sub-pop, .modal-mask, .confirm-mask, .ev-tip')) return;
    if (!morePop.contains(e.target)) closeMorePopover();
  }

  function onMoreKey(e) {
    if (e.key === 'Escape') {
      e.preventDefault();
      closeMorePopover();
    }
  }

  function showMorePopover(anchor, list, handlers) {
    /* 同屏只留一個浮層：開啟 +N 彈層時先收起懸停浮層 */
    hideTip();
    closeMorePopover();

    const pop = document.createElement('div');
    pop.className = 'popover more-pop';

    const body = document.createElement('div');
    body.className = 'pop-body more-body';
    list.forEach((ev) => {
      const row = document.createElement('div');
      row.className = 'more-row';
      row.setAttribute('role', 'button');

      const grid = document.createElement('div');
      grid.className = 'tip-grid';

      const t = document.createElement('div');
      t.className = 'tip-time';
      if (ev.allDay) {
        t.textContent = T.sectionAllday;
      } else {
        const s = DU.toDate(ev.start, false);
        const e = DU.toDate(ev.end, false);
        t.textContent = s ? (e ? `${DU.hm(s)}–${DU.hm(e)}` : DU.hm(s)) : T.sectionAllday;
      }

      const cell = document.createElement('div');
      cell.className = 'tip-body';

      const n = document.createElement('div');
      n.className = 'tip-title';
      n.textContent = ev.title;
      cell.appendChild(n);

      if (ev.location) {
        const loc = document.createElement('button');
        loc.type = 'button';
        loc.className = 'tip-loc';
        loc.title = `在地圖中開啟：${ev.location}`;
        const pin = document.createElement('span');
        pin.className = 'tip-pin';
        pin.innerHTML = '<svg class="ico sm" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 21s6.5-5.6 6.5-11a6.5 6.5 0 1 0-13 0C5.5 15.4 12 21 12 21z"/><circle cx="12" cy="10" r="2.4"/></svg>';
        loc.appendChild(pin);
        loc.appendChild(document.createTextNode(ev.location));
        loc.addEventListener('click', (e2) => {
          e2.stopPropagation();
          window.api.openExternal(`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(ev.location)}`);
        });
        cell.appendChild(loc);
      }

      grid.append(t, cell);
      row.appendChild(grid);

      row.addEventListener('click', () => {
        closeMorePopover();
        handlers.onEventClick(ev);
      });
      bindEventDrag(row, ev);
      body.appendChild(row);
    });
    pop.appendChild(body);

    document.body.appendChild(pop);

    const r = anchor.getBoundingClientRect();
    const pr = pop.getBoundingClientRect();
    let left = Math.min(Math.max(6, r.right - pr.width), Math.max(6, window.innerWidth - pr.width - 6));
    let top = r.bottom + 2;
    if (top + pr.height > window.innerHeight - 6) top = Math.max(6, r.top - pr.height - 2);
    /* 彈層不得蓋住 +N 按鈕本身，否則按鈕會被擋住而按不到 */
    const hitY = top < r.bottom + 1 && top + pr.height > r.top - 1;
    const hitX = left < r.right + 1 && left + pr.width > r.left - 1;
    if (hitX && hitY) {
      const above = r.top - pr.height - 2;
      top = above >= 6 ? above : Math.min(window.innerHeight - pr.height - 6, r.bottom + 2);
    }
    pop.style.left = `${Math.round(left)}px`;
    pop.style.top = `${Math.round(top)}px`;

    morePop = pop;

    /* 只要滑鼠不在彈層、也不在 +N 按鈕上就收起，避免浮層殘留 */
    moreTrack = (e2) => {
      if (!morePop) return;
      if (pop.contains(e2.target) || anchor.contains(e2.target)) { cancelMoreClose(); return; }
      scheduleMoreClose(120);
    };
    document.addEventListener('mousemove', moreTrack, true);
    window.addEventListener('scroll', closeMorePopover, true);
    window.addEventListener('blur', closeMorePopover);
    pop.addEventListener('mouseenter', cancelMoreClose);
    pop.addEventListener('mouseleave', () => scheduleMoreClose(120));

    setTimeout(() => {
      document.addEventListener('mousedown', onMoreOutside, true);
      document.addEventListener('keydown', onMoreKey, true);
    }, 0);
  }

  function buildEvents(list, settings, handlers, limit, dim, dayKey, days) {
    const box = document.createElement('div');
    box.className = 'events';
    /* 放置順序固定：跨日行程最前，其次單日全天，最後定時行程按開始時間 */
    const rankOf = (ev) => {
      const sp = eventSpan(ev);
      if (sp && sp.multi) return 0;
      return ev.allDay ? 1 : 2;
    };
    const timeOf = (ev) => {
      const t = new Date(ev.start).getTime();
      return isNaN(t) ? 0 : t;
    };
    const filtered = (list || []).slice().sort((a, b) => {
      const ra = rankOf(a);
      const rb = rankOf(b);
      if (ra !== rb) return ra - rb;
      return timeOf(a) - timeOf(b);
    });

    const shown = filtered.filter((ev) => {
      const sp = eventSpan(ev);
      if (!sp || !sp.multi || !dayKey || !days) return true;
      const startKey = DU.ymd(sp.start);
      /* 視圖內的跨日行程只在起始日繪製一次；起始日不在本視圖時保留，避免整條消失。 */
      return days.some((d) => DU.ymd(d) === startKey) ? startKey === dayKey : true;
    }).slice(0, limit);
    for (const ev of shown) {
      const sp = eventSpan(ev);
      const el = eventEl(ev, settings, handlers, dim, sp);
      if (sp && sp.multi && dayKey && days) {
        const startIdx = days.findIndex((d) => DU.ymd(d) === DU.ymd(sp.start));
        if (startIdx >= 0) {
          el.style.setProperty('--span', String(Math.min(sp.span, days.length - startIdx)));
          el.dataset.spanStart = dayKey;
          el.dataset.spanEnd = DU.ymd(sp.end);
        }
      }
      box.appendChild(el);
    }
    if (filtered.length > shown.length) {
      const more = document.createElement('div');
      more.className = 'more';
      more.textContent = `+${filtered.length - shown.length}`;
      const open = () => {
        cancelMoreClose();
        showMorePopover(more, filtered.slice(shown.length), handlers);
      };
      more.addEventListener('mouseenter', open);
      more.addEventListener('click', (e) => { e.stopPropagation(); open(); });
      box.appendChild(more);
    }
    return box;
  }

  function renderWeekAxis() {
    const axis = document.createElement('div');
    axis.className = 'cell week-axis';

    /* 週數已移到表頭第一格；補一個與日期列同高的空白頭，讓四段列線與右側格子對齊 */
    const head = document.createElement('div');
    head.className = 'wk-axis-head';
    head.setAttribute('aria-hidden', 'true');
    axis.appendChild(head);

    const body = document.createElement('div');
    body.className = 'wk-body';
    SECTIONS.forEach((sec) => {
      const secEl = document.createElement('div');
      secEl.className = `wk-sec sec-${sec.key}`;
      const lab = document.createElement('span');
      lab.className = 'wk-lab';
      const label = T[sec.labelKey] == null ? '' : String(T[sec.labelKey]);
      const accessible = T[sec.ariaKey] == null ? (label || sec.key) : String(T[sec.ariaKey]);
      lab.textContent = label;
      lab.title = accessible;
      lab.setAttribute('aria-label', accessible);
      secEl.appendChild(lab);
      body.appendChild(secEl);
    });
    axis.appendChild(body);
    return axis;
  }

  function render(opts) {
    const {
      gridEl, days, monthRef, index, settings, selectedKey,
      maxEventsPerCell, handlers
    } = opts;

    const v = settings.view;
    const isWeek = v.mode === 'week';
    hideTip();
    closeMorePopover();
    gridEl.innerHTML = '';
    gridEl.classList.toggle('week-mode', isWeek);
    gridEl.style.gridTemplateColumns = weekColumns(v.showWeekNumbers, isWeek);

    const frag = document.createDocumentFragment();

    /* 週檢視：左側時段軸與右側 7 天格子共用同一組四段列高 */
    if (isWeek) frag.appendChild(renderWeekAxis());

    days.forEach((day, i) => {
      const key = DU.ymd(day);
      const isWeekend = day.getDay() === 0 || day.getDay() === 6;

      /* 月檢視：每列行首補上該週週數，與表頭欄位一一對應 */
      if (!isWeek && v.showWeekNumbers && i % 7 === 0) {
        const wk = document.createElement('div');
        wk.className = 'cell weekno-cell';
        if (v.highlightCurrentWeek && DU.isCurrentWeek(day)) wk.classList.add('current-week');
        wk.textContent = `W${DU.isoWeek(day)}`;
        wk.title = T.weekCellTip(DU.isoWeek(day));
        wk.addEventListener('click', (e) => {
          e.stopPropagation();
          handlers.onWeekClick(day);
        });
        frag.appendChild(wk);
      }

      const cell = document.createElement('div');
      cell.className = 'cell' + (isWeek ? ' week-col' : '');
      const isOtherMonth = !isWeek && monthRef && day.getMonth() !== monthRef.getMonth();
      if (isOtherMonth) cell.classList.add('other');
      if (isWeekend) cell.classList.add('weekend');
      if (DU.isSameDay(day, new Date())) cell.classList.add('today');
      if (key === selectedKey) cell.classList.add('selected');
      cell.dataset.date = key;

      const num = document.createElement('div');
      num.className = 'daynum';
      num.textContent = String(day.getDate());
      cell.appendChild(num);

      const list = index.get(key) || [];

      const dimOn = settings.view.dimInactive !== false;
      const isPast = key < DU.ymd(new Date());
      const dimCell = dimOn && (isOtherMonth || isPast);

      if (isWeek) {
        const body = document.createElement('div');
        body.className = 'wk-body';
        const scale = v.scale || 1;
        const headH = (v.titleFont || 15) * scale * 1.35 + 1;
        const bodyH = Math.max(0, gridEl.clientHeight - headH - 4);
        const lineH = Math.max(1, (v.eventFont || 12) * scale * 1.45 + 2);
        SECTIONS.forEach((sec) => {
          const secEl = document.createElement('div');
          secEl.className = `wk-sec sec-${sec.key}`;
          const secList = list.filter((ev) => sectionOf(ev) === sec.key);
          const sectionH = bodyH * SECTION_RATIOS[sec.key];
          let limit = Math.max(1, Math.floor((sectionH - 2) / lineH));
          /* 有溢位時保留一行給右下角的 +n 按鈕，避免按鈕被事件條擠出格子 */
          if (secList.length > limit) limit = Math.max(1, limit - 1);
          secEl.appendChild(buildEvents(secList, settings, handlers, limit, dimCell, key, days));
          body.appendChild(secEl);
        });
        cell.appendChild(body);
      } else {
        const limit = Math.max(1, maxEventsPerCell);
        cell.appendChild(buildEvents(list, settings, handlers, limit, dimCell, key, days));
      }

      cell.addEventListener('click', (e) => {
        if (e.target.closest('.ev') || e.target.closest('.more')) return;
        hideTip();
        handlers.onCellClick(key, e);
      });

      cell.addEventListener('dragover', (e) => {
        e.preventDefault();
        const copy = Boolean(e.ctrlKey);
        if (dragCopyTargetEl && dragCopyTargetEl !== cell) {
          dragCopyTargetEl.classList.remove('drop-target', 'copy-target');
        }
        dragCopyTargetEl = cell;
        dragTargetKey = key;
        cell.classList.add('drop-target');
        cell.classList.toggle('copy-target', copy);
        updateDragTooltip(copy, e.clientX, e.clientY);
        if (e.dataTransfer) e.dataTransfer.dropEffect = copy ? 'copy' : 'move';
      });
      cell.addEventListener('dragleave', () => {
        if (dragCopyTargetEl === cell) dragCopyTargetEl = null;
        cell.classList.remove('drop-target', 'copy-target');
      });
      cell.addEventListener('drop', (e) => {
        e.preventDefault();
        const copy = Boolean(e.ctrlKey);
        cleanupDragVisuals();
        closeMorePopover();
        if (window.api.win.setDragging) window.api.win.setDragging(false);
        if (dragCancelled) return;
        let payload;
        try { payload = JSON.parse(e.dataTransfer.getData('text/plain')); } catch { return; }
        if (payload && payload.id) handlers.onEventDrop(payload, key, { copy });
      });

      frag.appendChild(cell);
    });

    gridEl.appendChild(frag);
    ICONS.hydrate(gridEl);
  }

  /* 一次收掉所有浮層：標題浮層＋+N 彈層 */
  function closePopovers() {
    hideTip();
    closeMorePopover();
  }

  return { weekdayRow, render, hideTip, closePopovers };
})();