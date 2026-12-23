'use strict';

/* 自繪選擇器：下拉、日期、時間、年月矩陣、重複、提醒
   所有次級選單共用同一套 Popover：標題列 + X、內容區、底部（取消／確定），
   並且一律做視窗邊界偵測，空間不足時向上翻轉、水平內縮。 */
window.CW = window.CW || {};

window.CW.pickers = (function () {
  const DU = window.CW.dateUtils;
  const ICONS = window.CW.icons;
  const T = window.CW.t;

  let active = null;

  function closeAll() {
    if (!active) return;
    try { active.el.remove(); } catch { /* ignore */ }
    document.removeEventListener('mousedown', active.outside, true);
    document.removeEventListener('keydown', active.onKey, true);
    window.removeEventListener('resize', active.onResize);
    active = null;
    /* 次級選單全部關閉後，才把視窗透明度還原成使用者設定值 */
    try { window.api.win.modal(false); } catch { /* ignore */ }
  }

  function el(tag, cls, text) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined) e.textContent = text;
    return e;
  }

  /* 依可用空間決定往下或往上展開；兩邊都不夠時限制高度並讓內容區自己滾動 */
  function fit(pop, anchor, align) {
    const margin = 8;
    const gap = 4;
    const r = anchor.getBoundingClientRect();
    pop.style.maxHeight = '';
    const w = pop.offsetWidth;
    const h = pop.offsetHeight;

    let left;
    if (align === 'right') left = r.right - w;
    else if (align === 'center') left = r.left + (r.width - w) / 2;
    else left = r.left;
    left = Math.min(Math.max(margin, left), Math.max(margin, window.innerWidth - w - margin));

    const below = window.innerHeight - margin - (r.bottom + gap);
    const above = r.top - gap - margin;

    let top;
    let maxH = 0;
    if (h <= below) {
      top = r.bottom + gap;
    } else if (h <= above) {
      top = r.top - gap - h;
    } else if (below >= above) {
      top = r.bottom + gap;
      maxH = below;
    } else {
      top = margin;
      maxH = above;
    }
    if (maxH > 0) pop.style.maxHeight = `${Math.round(maxH)}px`;

    pop.style.left = `${Math.round(left)}px`;
    pop.style.top = `${Math.round(top)}px`;
  }

  function place(pop, anchor, align) {
    fit(pop, anchor, align);
    /* 剛插入時字型／圖示可能還沒完成排版，下一幀再校準一次 */
    requestAnimationFrame(() => {
      if (pop.isConnected) fit(pop, anchor, align);
    });
  }

  /* 通用 Popover：回傳 { el, body, foot, setTitle } */
  function createPopover(anchorEl, opts = {}) {
    closeAll();

    const pop = el('div', 'popover');
    if (opts.width) pop.style.width = `${opts.width}px`;
    if (opts.minWidth) pop.style.minWidth = `${opts.minWidth}px`;
    /* 字級跟隨觸發控件：下拉選單與母體物件保持一致 */
    try {
      const fs = window.getComputedStyle(anchorEl).fontSize;
      if (fs) pop.style.fontSize = fs;
    } catch { /* ignore */ }

    const head = el('div', 'pop-head');
    const titleSlot = el('div', 'pop-head-title');
    head.appendChild(titleSlot);

    const closeBtn = el('button', 'pop-x', '\u2715');
    closeBtn.type = 'button';
    closeBtn.title = T.close || '關閉';
    closeBtn.addEventListener('click', () => closeAll());
    head.appendChild(closeBtn);
    pop.appendChild(head);

    const body = el('div', 'pop-body');
    pop.appendChild(body);

    let foot = null;
    if (opts.footer) {
      foot = el('div', 'pop-foot');
      pop.appendChild(foot);
    }

    document.body.appendChild(pop);

    const outside = (e) => {
      if (pop.contains(e.target)) return;
      /* 點同一個觸發按鈕時交給該按鈕自己的 click 判斷，避免「關閉又立刻重開」 */
      if (anchorEl && anchorEl.contains(e.target)) return;
      closeAll();
    };
    const onKey = (e) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopPropagation();
      closeAll();
    };
    const onResize = () => closeAll();

    document.addEventListener('mousedown', outside, true);
    document.addEventListener('keydown', onKey, true);
    window.addEventListener('resize', onResize);

    active = { el: pop, anchor: anchorEl, outside, onKey, onResize };

    /* 開啟任一層次級選單時，視窗一律不透明（即使游標不在視窗上） */
    try { window.api.win.modal(true); } catch { /* ignore */ }

    const setTitle = (node) => {
      titleSlot.innerHTML = '';
      if (node) titleSlot.appendChild(typeof node === 'string' ? document.createTextNode(node) : node);
    };
    setTitle(opts.title || '');

    place(pop, anchorEl, opts.align);
    return { el: pop, head, body, foot, setTitle };
  }

  function cancelBtn(onClick) {
    const b = el('button', 'btn', T.cancel || '取消');
    b.type = 'button';
    b.addEventListener('click', onClick || (() => closeAll()));
    return b;
  }

  function okBtn(onClick, text) {
    const b = el('button', 'btn primary', text || T.confirm || '確定');
    b.type = 'button';
    b.addEventListener('click', onClick);
    return b;
  }

  /* ---------------- 通用下拉 ---------------- */
  function select(anchorEl, options, currentValue, onChange, opts = {}) {
    if (active && active.anchor === anchorEl) { closeAll(); return; }

    const pop = createPopover(anchorEl, {
      width: Math.max(240, anchorEl.offsetWidth),
      footer: true,
      title: opts.title || ''
    });

    const items = [];
    let idx = Math.max(0, options.findIndex((o) => String(o.value) === String(currentValue)));
    const paint = () => items.forEach((it, i) => it.classList.toggle('active', i === idx));
    const choose = (i) => {
      const opt = options[i];
      if (!opt) return;
      closeAll();
      onChange(opt.value);
    };

    options.forEach((opt, i) => {
      const item = el('div', 'rm-item');
      item.appendChild(el('span', '', opt.label));
      if (opt.hint) item.appendChild(el('span', 'rm-hint', opt.hint));
      item.addEventListener('click', () => choose(i));
      items.push(item);
      pop.body.appendChild(item);
    });
    paint();

    pop.body.tabIndex = -1;
    pop.body.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        idx = (idx + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length;
        paint();
        items[idx].scrollIntoView({ block: 'nearest' });
      } else if (e.key === 'Enter') {
        e.preventDefault();
        choose(idx);
      } else if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        closeAll();
        anchorEl.focus();
      } else if (e.key === 'Tab') {
        closeAll();
        anchorEl.focus();
      }
    });

    /* 錨點按鈕用鍵盤操作：上下鍵／Enter／空白鍵開啟並把焦點移進選單 */
    anchorEl.onkeydown = (e) => {
      if (!['ArrowDown', 'ArrowUp', 'Enter', ' '].includes(e.key)) return;
      e.preventDefault();
      if (!(active && active.anchor === anchorEl)) select(anchorEl, options, currentValue, onChange, opts);
      const body = active && active.el ? active.el.querySelector('.pop-body') : null;
      if (body) body.focus();
    };

    pop.foot.appendChild(cancelBtn());
    setTimeout(() => pop.body.focus(), 0);
    return pop.el;
  }

  /* ---------------- 內嵌日曆（供日期選擇與「重複到某天」共用） ---------------- */
  function buildCalendar(value, onPick) {
    let viewYear;
    let viewMonth;
    const base = DU.parseYmd(value) || new Date();
    viewYear = base.getFullYear();
    viewMonth = base.getMonth();

    const wrap = el('div', 'cal-wrap');
    const grid = el('div', 'cal-grid');
    wrap.appendChild(grid);

    const draw = () => {
      grid.innerHTML = '';
      /* 星期標頭固定用短名：英文 Sun–Sat、繁中 日–六，避免完整星期名撐爆彈窗 */
      const dowLabels = T.repWeekdaysShort || T.repWeekdays || ['日', '一', '二', '三', '四', '五', '六'];
      dowLabels.forEach((w) => grid.appendChild(el('div', 'cw', w)));

      const first = new Date(viewYear, viewMonth, 1);
      const offset = first.getDay();
      const start = DU.addDays(first, -offset);
      const today = new Date();
      const selected = DU.parseYmd(value);

      for (let i = 0; i < 42; i++) {
        const d = DU.addDays(start, i);
        const btn = el('button', 'cd', String(d.getDate()));
        btn.type = 'button';
        btn.dataset.date = DU.ymd(d);
        if (d.getMonth() !== viewMonth) btn.classList.add('other');
        if (DU.isSameDay(d, today)) btn.classList.add('today');
        if (selected && DU.isSameDay(d, selected)) btn.classList.add('sel');
        btn.addEventListener('click', () => onPick(DU.ymd(d)));
        grid.appendChild(btn);
      }
    };

    draw();
    return {
      el: wrap,
      setMonth(y, m) { viewYear = y; viewMonth = m; draw(); }
    };
  }

  /* ---------------- 日期選擇 ---------------- */
  function datePicker(anchorEl, value, onChange) {
    if (active && active.anchor === anchorEl) { closeAll(); return; }

    const base = DU.parseYmd(value) || new Date();
    let viewYear = base.getFullYear();
    let viewMonth = base.getMonth();
    let picked = value || DU.ymd(new Date());
    let mode = 'day';

    const pop = createPopover(anchorEl, { width: 262, footer: true });
    pop.body.tabIndex = -1;

    const focusActiveDate = () => {
      const btn = pop.body.querySelector('.cal-grid .cd.sel')
        || pop.body.querySelector('.cal-grid .cd:not(.other)')
        || pop.body.querySelector('.mtx-grid .mc.on')
        || pop.body.querySelector('.mtx-grid .mc');
      if (btn) btn.focus({ preventScroll: true });
    };

    const onPickerKey = (e) => {
      if (e.key === 'Escape' || e.key === 'Esc') {
        e.preventDefault();
        e.stopPropagation();
        closeAll();
        anchorEl.focus();
        return;
      }
      if (mode === 'day') {
        const step = e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowRight' ? 1
          : e.key === 'ArrowUp' ? -7 : e.key === 'ArrowDown' ? 7 : 0;
        if (!step) return;
        e.preventDefault();
        e.stopPropagation();
        const activeBtn = document.activeElement;
        const baseDate = (activeBtn && activeBtn.classList && activeBtn.classList.contains('cd') && activeBtn.dataset.date
          ? DU.parseYmd(activeBtn.dataset.date)
          : DU.parseYmd(picked)) || new Date();
        const nextDate = DU.addDays(baseDate, step);
        picked = DU.ymd(nextDate);
        viewYear = nextDate.getFullYear();
        viewMonth = nextDate.getMonth();
        draw();
        return;
      }
      const grid = e.target && e.target.closest ? e.target.closest('.mtx-grid') : null;
      if (!grid) return;
      const cols = grid.classList.contains('cols-3') ? 3 : 4;
      const step = e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowRight' ? 1
        : e.key === 'ArrowUp' ? -cols : e.key === 'ArrowDown' ? cols : 0;
      if (!step) return;
      e.preventDefault();
      e.stopPropagation();
      const btns = Array.from(grid.querySelectorAll('button'));
      const next = btns[btns.indexOf(e.target) + step];
      if (next) next.focus({ preventScroll: true });
    };
    pop.body.addEventListener('keydown', onPickerKey);
    anchorEl.onkeydown = (e) => {
      if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
      e.preventDefault();
      if (!(active && active.anchor === anchorEl)) datePicker(anchorEl, picked, onChange);
      focusActiveDate();
    };

    const titleBtn = el('button', 'pop-title-btn');
    titleBtn.type = 'button';
    titleBtn.addEventListener('click', () => {
      mode = mode === 'day' ? 'month' : (mode === 'month' ? 'year' : 'day');
      draw();
    });
    pop.setTitle(titleBtn);

    const navRow = () => {
      const row = el('div', 'cal-nav');
      const prev = el('button', 'nav-btn');
      prev.type = 'button';
      prev.innerHTML = ICONS.svg('chevron-left', 'sm');
      const next = el('button', 'nav-btn');
      next.type = 'button';
      next.innerHTML = ICONS.svg('chevron-right', 'sm');
      const label = el('span', 'cal-nav-label');
      row.append(prev, label, next);
      return { row, prev, next, label };
    };

    const draw = () => {
      pop.body.innerHTML = '';

      if (mode === 'day') {
        titleBtn.innerHTML = '';
        titleBtn.append(document.createTextNode(T.yearMonth ? T.yearMonth(viewYear, viewMonth + 1) : `${viewYear} 年 ${viewMonth + 1} 月 `));
        const chev = el('span', 'chev');
        chev.innerHTML = ICONS.svg('chevron-down', 'sm');
        titleBtn.appendChild(chev);

        const { row, prev, next } = navRow();
        prev.addEventListener('click', () => {
          viewMonth--;
          if (viewMonth < 0) { viewMonth = 11; viewYear--; }
          draw();
        });
        next.addEventListener('click', () => {
          viewMonth++;
          if (viewMonth > 11) { viewMonth = 0; viewYear++; }
          draw();
        });
        pop.body.appendChild(row);

        const cal = buildCalendar(picked, (d) => { picked = d; draw(); });
        cal.setMonth(viewYear, viewMonth);
        pop.body.appendChild(cal.el);
      } else if (mode === 'month') {
        titleBtn.innerHTML = '';
        titleBtn.append(document.createTextNode(T.yearLabel ? T.yearLabel(viewYear) : `${viewYear} 年 `));
        const chev = el('span', 'chev');
        chev.innerHTML = ICONS.svg('chevron-down', 'sm');
        titleBtn.appendChild(chev);

        const { row, prev, next } = navRow();
        prev.addEventListener('click', () => { viewYear--; draw(); });
        next.addEventListener('click', () => { viewYear++; draw(); });
        pop.body.appendChild(row);

        const grid = el('div', 'mtx-grid cols-3');
        for (let m = 0; m < 12; m++) {
          const b = el('button', 'mc' + (m === viewMonth ? ' on' : ''), T.monthLabel ? T.monthLabel(m + 1) : `${m + 1} 月`);
          b.type = 'button';
          b.addEventListener('click', () => { viewMonth = m; mode = 'day'; draw(); });
          grid.appendChild(b);
        }
        pop.body.appendChild(grid);
      } else {
        /* 年份層：可快速跳到明年或數月後的年份 */
        titleBtn.innerHTML = '';
        titleBtn.append(document.createTextNode(T.chooseYear || '選擇年份 '));
        const chev = el('span', 'chev');
        chev.innerHTML = ICONS.svg('chevron-down', 'sm');
        titleBtn.appendChild(chev);

        const { row, prev, next } = navRow();
        prev.addEventListener('click', () => { viewYear -= 12; draw(); });
        next.addEventListener('click', () => { viewYear += 12; draw(); });
        pop.body.appendChild(row);

        const grid = el('div', 'mtx-grid');
        const start = viewYear - 5;
        for (let i = 0; i < 12; i++) {
          const y = start + i;
          const b = el('button', 'mc' + (y === viewYear ? ' on' : ''), String(y));
          b.type = 'button';
          b.addEventListener('click', () => { viewYear = y; mode = 'month'; draw(); });
          grid.appendChild(b);
        }
        pop.body.appendChild(grid);
      }
      place(pop, anchorEl);
      focusActiveDate();
    };

    pop.foot.appendChild(cancelBtn());
    pop.foot.appendChild(okBtn(() => {
      closeAll();
      onChange(picked);
    }));
    draw();
    return pop.el;
  }

/* ---------------- 時間選擇 ---------------- */
  const pad2 = (n) => String(n).padStart(2, '0');

  function normalizeTime(raw) {
    const s = String(raw == null ? '' : raw).trim();
    if (!s) return '';
    let h;
    let mi = 0;
    let m = /^(\d{1,2})\s*[:：]\s*(\d{1,2})$/.exec(s);
    if (m) {
      h = Number(m[1]);
      mi = Number(m[2]);
    } else if ((m = /^(\d{1,2})\s*[點点時时]\s*(半|\d{1,2})?$/.exec(s))) {
      h = Number(m[1]);
      mi = m[2] === '半' ? 30 : Number(m[2] || 0);
    } else if (/^\d{3,4}$/.test(s)) {
      h = Number(s.slice(0, -2));
      mi = Number(s.slice(-2));
    } else if (/^\d{1,2}$/.test(s)) {
      h = Number(s);
    } else {
      return '';
    }
    if (!Number.isFinite(h) || !Number.isFinite(mi)) return '';
    h = Math.max(0, Math.min(23, h));
    mi = Math.max(0, Math.min(59, mi));
    return `${pad2(h)}:${pad2(mi)}`;
  }

  function addMinutes(value, delta) {
    const [h, m] = String(value || '09:00').split(':').map(Number);
    const base = (Number.isFinite(h) ? h : 9) * 60 + (Number.isFinite(m) ? m : 0);
    const t = ((base + delta) % 1440 + 1440) % 1440;
    return `${pad2(Math.floor(t / 60))}:${pad2(t % 60)}`;
  }

  /* 時間欄位：可直接打字，↑↓ 每次 ±1 分鐘，點時鐘開面板 */
  function timeField(value, onChange) {
    const wrap = el('div', 'time-field');
    const input = document.createElement('input');
    input.type = 'text';
    input.className = 'time-input';
    input.value = value || '09:00';
    input.placeholder = 'HH:MM';
    input.autocomplete = 'off';
    const btn = el('button', 'time-btn');
    btn.type = 'button';
    btn.title = T.chooseTime || '選擇時間';
    btn.innerHTML = ICONS.svg('clock', 'sm');

    let lastValid = normalizeTime(value) || '09:00';
    const emit = (v) => {
      const norm = normalizeTime(v) || lastValid;
      lastValid = norm;
      input.value = norm;
      onChange(norm);
    };
    const commit = () => {
      const norm = normalizeTime(input.value);
      if (norm) emit(norm);
      else input.value = lastValid;
    };
    input.addEventListener('blur', commit);
    input.addEventListener('change', commit);
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); commit(); }
      else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
        e.preventDefault();
        const cur = normalizeTime(input.value) || lastValid;
        emit(addMinutes(cur, e.key === 'ArrowUp' ? 1 : -1));
      }
    });
    btn.addEventListener('click', () => {
      commit();
      timePicker(btn, input.value, emit);
    });
    wrap.append(input, btn);
    return {
      el: wrap,
      get value() { return input.value; },
      set value(v) { input.value = v; }
    };
  }

  function timePicker(anchorEl, value, onChange) {
    if (active && active.anchor === anchorEl) { closeAll(); return; }

    const norm = normalizeTime(value) || '09:00';
    let selH = Number(norm.slice(0, 2));
    let selM = Number(norm.slice(3, 5));

    const pop = createPopover(anchorEl, { width: 252, footer: true, title: T.chooseTime || '選擇時間' });

    const preview = document.createElement('input');
    preview.type = 'text';
    preview.className = 'time-input pop-time-input';
    preview.value = `${pad2(selH)}:${pad2(selM)}`;
    preview.autocomplete = 'off';
    pop.body.appendChild(preview);

    const hourBtns = [];
    const minBtns = [];
    const markAll = () => {
      hourBtns.forEach((b, i) => { if (b) b.classList.toggle('on', i === selH); });
      minBtns.forEach((b) => b.classList.toggle('on', Number(b.textContent) === selM));
      preview.value = `${pad2(selH)}:${pad2(selM)}`;
    };

    /* 面板內手動輸入也要即時被採納：Enter、失焦、變更都同步到內部狀態 */
    const syncFromPreview = () => {
      const v = normalizeTime(preview.value);
      if (!v) return false;
      selH = Number(v.slice(0, 2));
      selM = Number(v.slice(3, 5));
      return true;
    };
    preview.addEventListener('blur', () => { if (syncFromPreview()) markAll(); });
    preview.addEventListener('change', () => { if (syncFromPreview()) markAll(); });
    preview.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter') return;
      e.preventDefault();
      syncFromPreview();
      markAll();
    });

    const addHourSection = (label, from, to) => {
      pop.body.appendChild(el('div', 'pop-title', label));
      const grid = el('div', 'mtx-grid cols-7');
      for (let h = from; h <= to; h++) {
        const b = el('button', 'mc', pad2(h));
        b.type = 'button';
        if (h === selH) b.classList.add('on');
        b.addEventListener('click', () => { selH = h; markAll(); });
        hourBtns[h] = b;
        grid.appendChild(b);
      }
      pop.body.appendChild(grid);
    };

    addHourSection(T.am || '上午', 0, 12);
    addHourSection(T.pm || '下午', 13, 23);

    pop.body.appendChild(el('div', 'pop-title', T.minute || '分'));
    const mGrid = el('div', 'mtx-grid cols-7');
    for (let m = 0; m < 60; m += 5) {
      const b = el('button', 'mc', pad2(m));
      b.type = 'button';
      if (m === selM) b.classList.add('on');
      b.addEventListener('click', () => { selM = m; markAll(); });
      minBtns.push(b);
      mGrid.appendChild(b);
    }
    const minus = el('button', 'mc step', '－1');
    minus.type = 'button';
    minus.title = T.minusOneMinute || '減 1 分鐘';
    minus.addEventListener('click', () => { syncFromPreview(); selM = (selM + 59) % 60; markAll(); });
    const plus = el('button', 'mc step', '＋1');
    plus.type = 'button';
    plus.title = T.plusOneMinute || '加 1 分鐘';
    plus.addEventListener('click', () => { syncFromPreview(); selM = (selM + 1) % 60; markAll(); });
    mGrid.append(minus, plus);
    pop.body.appendChild(mGrid);

    pop.foot.appendChild(cancelBtn());
    pop.foot.appendChild(okBtn(() => {
      closeAll();
      onChange(`${pad2(selH)}:${pad2(selM)}`);
    }));
    return pop.el;
  }

  /* ---------------- 年月選擇（月標題用） ---------------- */
  function monthYearPicker(anchorEl, current, onPick, onToday) {
    if (active && active.anchor === anchorEl) { closeAll(); return; }

    let year = current.getFullYear();
    let month = current.getMonth();
    let mode = 'month';

    const pop = createPopover(anchorEl, { width: 262, footer: true });

    const draw = () => {
      pop.body.innerHTML = '';
      const curYear = current.getFullYear();
      const curMonth = current.getMonth();

      const titleBtn = el('button', 'pop-title-btn');
      titleBtn.type = 'button';
      titleBtn.append(document.createTextNode(mode === 'month' ? T.yearLabel ? T.yearLabel(year) : `${year} 年 ` : T.chooseYear || '選擇年份 '));
      const titleChev = el('span', 'chev');
      titleChev.innerHTML = ICONS.svg('chevron-down', 'sm');
      titleBtn.appendChild(titleChev);
      titleBtn.addEventListener('click', () => {
        mode = mode === 'month' ? 'year' : 'month';
        draw();
      });
      pop.setTitle(titleBtn);

      const row = el('div', 'cal-nav');
      const prev = el('button', 'nav-btn');
      prev.type = 'button';
      prev.innerHTML = ICONS.svg('chevron-left', 'sm');
      const next = el('button', 'nav-btn');
      next.type = 'button';
      next.innerHTML = ICONS.svg('chevron-right', 'sm');
      row.append(prev, next);
      pop.body.appendChild(row);

      if (mode === 'month') {
        prev.addEventListener('click', () => { year--; draw(); });
        next.addEventListener('click', () => { year++; draw(); });

        const grid = el('div', 'mtx-grid cols-3');
        const now = new Date();
        for (let m = 0; m < 12; m++) {
          const b = el('button', 'mc', T.monthLabel ? T.monthLabel(m + 1) : `${m + 1} 月`);
          b.type = 'button';
          if (year === now.getFullYear() && m === now.getMonth()) b.classList.add('now');
          if (year === curYear && m === curMonth) b.classList.add('on');
          b.addEventListener('click', () => { closeAll(); onPick(new Date(year, m, 1)); });
          grid.appendChild(b);
        }
        pop.body.appendChild(grid);
      } else {
        prev.addEventListener('click', () => { year -= 12; draw(); });
        next.addEventListener('click', () => { year += 12; draw(); });
        const grid = el('div', 'mtx-grid');
        const start = year - 5;
        for (let i = 0; i < 12; i++) {
          const y = start + i;
          const b = el('button', 'mc', String(y));
          b.type = 'button';
          if (y === year) b.classList.add('on');
          if (y === new Date().getFullYear()) b.classList.add('now');
          b.addEventListener('click', () => { year = y; mode = 'month'; draw(); });
          grid.appendChild(b);
        }
        pop.body.appendChild(grid);
      }
      place(pop, anchorEl);
    };

    draw();

    pop.foot.appendChild(el('button', 'btn', T.thisMonth || '本月')).addEventListener('click', () => {
      closeAll();
      if (onToday) onToday();
    });
    pop.foot.appendChild(cancelBtn());
    return pop.el;
  }

/* ---------------- 重複設定 ---------------- */
  const WEEK_KEYS = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'];
  const weekLabels = () => T.repWeekdays || ['日', '一', '二', '三', '四', '五', '六'];

  /* 次級面板一律優先往右展開，右側不夠才往左；上下也做邊界收斂 */
  function placeSub(fly, anchor) {
    const r = anchor.getBoundingClientRect();
    const w = fly.offsetWidth || 262;
    const h = fly.offsetHeight || 300;
    let left = r.right + 8;
    if (left + w > window.innerWidth - 8) left = r.left - w - 8;
    left = Math.max(8, Math.min(left, window.innerWidth - w - 8));
    let top = r.top;
    if (top + h > window.innerHeight - 8) top = Math.max(8, window.innerHeight - h - 8);
    fly.style.left = `${Math.round(left)}px`;
    fly.style.top = `${Math.round(top)}px`;
  }

  function repeatPicker(anchorEl, state, onChange) {
    if (active && active.anchor === anchorEl) { closeAll(); return; }

    const startDate = state.startDate || '';
    const s = {
      freq: state.freq || 'none',
      interval: state.interval || 1,
      byDay: Array.isArray(state.byDay) ? state.byDay.slice() : [],
      nth: state.nth || 1,
      weekday: state.weekday || 'MO',
      byMonth: state.byMonth || (startDate ? Number(startDate.slice(5, 7)) : 1),
      byMonthDay: state.byMonthDay || (startDate ? Number(startDate.slice(8, 10)) : 1),
      endType: state.endType || 'never',
      count: state.count || 10,
      until: state.until || ''
    };

    const pop = createPopover(anchorEl, { width: 340, footer: true, title: T.repeatSettings || '重複設定' });
    let fly = null;

    const freqs = [
      ['none', T.freqNone || '不重複'],
      ['daily', T.freqDaily || '每天'],
      ['weekly', T.freqWeekly || '每週'],
      ['weekdays', T.freqWeekdays || '平日（週一至週五）'],
      ['monthlyNth', T.freqMonthlyNth || T.monthlyNth || '每月第幾個星期幾'],
      ['monthlyLast', T.freqMonthlyLast || T.monthlyLast || '每月最後一個星期幾'],
      ['monthly', T.freqMonthly || '每月（同一天）'],
      ['yearly', T.freqYearly || '每年'],
      ['custom', T.freqCustom || '自訂']
    ];

    const render = () => {
      pop.body.innerHTML = '';
      if (fly) { fly.remove(); fly = null; }

      const grid = el('div', 'repeat-grid');
      freqs.forEach(([key, label]) => {
        const b = el('button', 'rchip' + (s.freq === key ? ' on' : ''), label);
        b.type = 'button';
        b.addEventListener('click', () => {
          s.freq = key;
          if (key === 'weekly' && !s.byDay.length && startDate) {
            const dow = new Date(`${startDate}T00:00:00`).getDay();
            s.byDay = [WEEK_KEYS[dow]];
          }
          render();
        });
        grid.appendChild(b);
      });
      pop.body.appendChild(grid);

      if (s.freq === 'none') {
        pop.body.appendChild(el('div', 'hint', T.noRepeatHint || '這個行程不會重複。'));
        return;
      }

      /* 重複間隔：只有「自訂」能改，其餘固定為 1 並以灰色呈現 */
      const unitMap = {
        daily: T.unitDay || '天', weekly: T.unitWeek || '週', weekdays: T.unitWeek || '週', monthly: T.unitMonth || '個月',
        monthlyNth: T.unitMonth || '個月', monthlyLast: T.unitMonth || '個月', yearly: T.unitYear || '年', custom: T.unitWeek || '週'
      };
      const iRow = el('div', 'remind-row');
      iRow.appendChild(el('span', '', T.every || '每'));
      const num = document.createElement('input');
      num.type = 'number';
      num.min = '1';
      num.max = '99';
      num.value = String(s.interval);
      num.disabled = s.freq !== 'custom';
      num.style.width = '62px';
      num.addEventListener('change', () => {
        s.interval = Math.max(1, Math.min(99, Number(num.value) || 1));
        num.value = String(s.interval);
      });
      iRow.append(num, el('span', '', unitMap[s.freq] || ''));
      pop.body.appendChild(iRow);

      /* 重複星期：每週／自訂（每週）時才亮起可點 */
      if (s.freq === 'weekly' || s.freq === 'custom') {
        pop.body.appendChild(el('div', 'pop-title', T.repeatWeekdays || '重複星期'));
        const chips = el('div', 'weekday-chips');
        WEEK_LABELS.forEach((label, i) => {
          const b = el('button', 'wchip' + (s.byDay.includes(WEEK_KEYS[i]) ? ' on' : ''), label);
          b.type = 'button';
          b.addEventListener('click', () => {
            const k = WEEK_KEYS[i];
            if (s.byDay.includes(k)) s.byDay = s.byDay.filter((x) => x !== k);
            else s.byDay.push(k);
            b.classList.toggle('on');
          });
          chips.appendChild(b);
        });
        pop.body.appendChild(chips);
      }

      /* 每月第 N 個星期X */
      if (s.freq === 'monthlyNth') {
        pop.body.appendChild(el('div', 'pop-title', T.monthlyNth || '每月第幾個星期幾'));
        const row = el('div', 'remind-row');
        const nthSel = document.createElement('select');
        [1, 2, 3, 4, 5].forEach((n) => {
          const o = document.createElement('option');
          o.value = String(n);
          o.textContent = T.nthOne ? T.nthOne(n) : `第 ${n} 個`;
          o.selected = Number(s.nth) === n;
          nthSel.appendChild(o);
        });
        nthSel.addEventListener('change', () => { s.nth = Number(nthSel.value); });
        const wdSel = document.createElement('select');
        WEEK_LABELS.forEach((label, i) => {
          const o = document.createElement('option');
          o.value = WEEK_KEYS[i];
          o.textContent = `${T.weekdayPrefix ?? '星期'}${label}`;
          o.selected = s.weekday === WEEK_KEYS[i];
          wdSel.appendChild(o);
        });
        wdSel.addEventListener('change', () => { s.weekday = wdSel.value; });
        row.append(nthSel, wdSel);
        pop.body.appendChild(row);
      }

      if (s.freq === 'monthlyLast') {
        pop.body.appendChild(el('div', 'pop-title', T.monthlyLast || '每月最後一個星期幾'));
        const wdSel = document.createElement('select');
        WEEK_LABELS.forEach((label, i) => {
          const o = document.createElement('option');
          o.value = WEEK_KEYS[i];
          o.textContent = `${T.weekdayPrefix ?? '星期'}${label}`;
          o.selected = s.weekday === WEEK_KEYS[i];
          wdSel.appendChild(o);
        });
        wdSel.addEventListener('change', () => { s.weekday = wdSel.value; });
        pop.body.appendChild(wdSel);
      }

      if (s.freq === 'yearly') {
        pop.body.appendChild(el('div', 'pop-title', T.yearlyDate || '每年日期'));
        const row = el('div', 'remind-row');
        const mon = document.createElement('input');
        mon.type = 'number';
        mon.min = '1';
        mon.max = '12';
        mon.value = String(s.byMonth);
        mon.style.width = '58px';
        mon.addEventListener('change', () => {
          s.byMonth = Math.max(1, Math.min(12, Number(mon.value) || 1));
          mon.value = String(s.byMonth);
        });
        const day = document.createElement('input');
        day.type = 'number';
        day.min = '1';
        day.max = '31';
        day.value = String(s.byMonthDay);
        day.style.width = '58px';
        day.addEventListener('change', () => {
          s.byMonthDay = Math.max(1, Math.min(31, Number(day.value) || 1));
          day.value = String(s.byMonthDay);
        });
        row.append(el('span', '', T.every || '每年'), mon, el('span', '', T.monthUnit || '月'), day, el('span', '', T.dayUnit || '日'));
        pop.body.appendChild(row);
      }

      /* 結束方式 */
      pop.body.appendChild(el('div', 'pop-title', T.endMode || '結束方式'));
      const endRow = el('div', 'remind-row');
      const mkEnd = (val, label) => {
        const b = el('button', 'rchip' + (s.endType === val ? ' on' : ''), label);
        b.type = 'button';
        b.style.cssText = 'flex:1 1 0;padding:6px 2px;font-size:11px;';
        b.addEventListener('click', () => { s.endType = val; render(); });
        return b;
      };
      endRow.append(mkEnd('never', T.repeatForever || '一直重複'), mkEnd('count', T.count || '次數'), mkEnd('until', T.until || '到某天'));
      pop.body.appendChild(endRow);

      if (s.endType === 'count') {
        const row = el('div', 'remind-row');
        row.appendChild(el('span', '', T.repeat || '重複'));
        const n = document.createElement('input');
        n.type = 'number';
        n.min = '1';
        n.max = '999';
        n.value = String(s.count);
        n.style.width = '74px';
        n.addEventListener('change', () => {
          s.count = Math.max(1, Math.min(999, Number(n.value) || 1));
          n.value = String(s.count);
        });
        row.append(n, el('span', '', T.times || '次'));
        pop.body.appendChild(row);
      } else if (s.endType === 'until') {
        const row = el('div', 'remind-row');
        const btn = el('button', 'fake-input');
        btn.type = 'button';
        btn.style.cssText = 'flex:1 1 auto;';
        btn.appendChild(el('span', 'val', s.until || T.chooseDate || '選擇日期'));
        const chev = el('span', 'chev');
        chev.innerHTML = ICONS.svg('chevron-down', 'sm');
        btn.appendChild(chev);
        row.appendChild(btn);
        pop.body.appendChild(row);

        fly = el('div', 'sub-pop');
        const cal = buildCalendar(s.until, (d) => {
          s.until = d;
          btn.querySelector('.val').textContent = d;
          fly.hidden = true;
        });
        fly.appendChild(cal.el);
        fly.hidden = true;
        pop.body.appendChild(fly);

        btn.addEventListener('click', () => {
          fly.hidden = !fly.hidden;
          if (!fly.hidden) placeSub(fly, btn);
        });
      }
    };

    render();

    pop.foot.appendChild(cancelBtn());
    pop.foot.appendChild(okBtn(() => {
      closeAll();
      onChange({ ...s, byDay: s.byDay.slice() });
    }));
    return pop.el;
  }

  /* ---------------- 顏色選擇（HEX + RGB + 色板 + 滴管） ---------------- */
  const PRESET_COLORS = [
    '#000000', '#1f1f1f', '#2b2b2b', '#3a3a3a', '#555555', '#7a7a7a', '#a0a0a0', '#ffffff',
    '#e5484d', '#f76b15', '#f5a623', '#f2e34c', '#46a238', '#12a594', '#0091ff', '#6e56cf',
    '#c026d3', '#e93d82'
  ];

  function normalizeHex(v) {
    if (!v) return '';
    let t = String(v).trim().replace(/^#/, '');
    if (/^[0-9a-fA-F]{3}$/.test(t)) t = t.split('').map((c) => c + c).join('');
    if (!/^[0-9a-fA-F]{6}$/.test(t)) return '';
    return `#${t.toLowerCase()}`;
  }

  function hexToRgb(hex) {
    const n = parseInt(hex.slice(1), 16);
    return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255 };
  }

  function rgbToHex(r, g, b) {
    const c = (v) => Math.max(0, Math.min(255, Math.round(Number(v) || 0)));
    return `#${[c(r), c(g), c(b)].map((x) => x.toString(16).padStart(2, '0')).join('')}`;
  }

  function colorPicker(anchorEl, value, onChange) {
    if (active && active.anchor === anchorEl) { closeAll(); return; }

    const pop = createPopover(anchorEl, { width: 252, footer: true, title: T.chooseColor || '選擇顏色' });

    let hex = normalizeHex(value) || '#2b2b2b';
    const preview = el('div', 'color-preview');
    const hexInput = document.createElement('input');
    hexInput.type = 'text';
    hexInput.className = 'color-hex';
    hexInput.placeholder = '#RRGGBB';
    hexInput.autocomplete = 'off';
    const mkNum = () => {
      const i = document.createElement('input');
      i.type = 'number';
      i.min = '0';
      i.max = '255';
      i.step = '1';
      return i;
    };
    const rIn = mkNum();
    const gIn = mkNum();
    const bIn = mkNum();
    const swatches = el('div', 'color-swatches');

    const markHexInvalid = (bad) => {
      hexInput.style.borderColor = bad ? '#e5484d' : '';
      hexInput.title = bad ? (T.hexInvalid || '請輸入 6 碼 HEX，例如 #FFFFFF') : '';
    };

    const paint = (skip) => {
      markHexInvalid(false);
      const rgb = hexToRgb(hex);
      preview.style.background = hex;
      if (skip !== 'hex') hexInput.value = hex.toUpperCase();
      if (skip !== 'rgb') {
        rIn.value = String(rgb.r);
        gIn.value = String(rgb.g);
        bIn.value = String(rgb.b);
      }
      Array.prototype.forEach.call(swatches.children, (b) => {
        b.classList.toggle('on', b.dataset.color === hex);
      });
    };

    /* HEX 草稿驗證：只有完整 6 碼才更新預覽，其餘保留現狀、不拋錯 */
    hexInput.addEventListener('input', () => {
      const raw = String(hexInput.value || '').trim().replace(/^#/, '');
      const n = /^[0-9a-fA-F]{6}$/.test(raw) ? normalizeHex(raw) : '';
      if (n) {
        hex = n;
        markHexInvalid(false);
        paint('hex');
      } else {
        markHexInvalid(true);
      }
    });
    [rIn, gIn, bIn].forEach((inp) => {
      inp.addEventListener('change', () => {
        hex = rgbToHex(rIn.value, gIn.value, bIn.value);
        paint('rgb');
      });
    });

    const rowHex = el('div', 'color-row');
    rowHex.append(el('span', 'color-key', 'HEX'), hexInput);
    const rowRgb = el('div', 'color-row');
    rowRgb.append(el('span', 'color-key', 'RGB'), rIn, gIn, bIn);

    PRESET_COLORS.forEach((c) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'color-swatch';
      b.dataset.color = c;
      b.style.background = c;
      b.title = c.toUpperCase();
      b.addEventListener('click', () => { hex = c; paint(); });
      swatches.appendChild(b);
    });

    /* 註：螢幕滴管只能在行事曆視窗內取色，跨視窗無效，故不提供 */
    pop.body.append(preview, rowHex, rowRgb, swatches);
    pop.foot.appendChild(cancelBtn());
    pop.foot.appendChild(okBtn(() => {
      const raw = String(hexInput.value || '').trim().replace(/^#/, '');
      const n = /^[0-9a-fA-F]{6}$/.test(raw) ? normalizeHex(raw) : '';
      if (!n) {
        markHexInvalid(true);
        hexInput.focus();
        return;
      }
      hex = n;
      closeAll();
      onChange(hex);
    }));
    paint();
    return pop.el;
  }

  /* ---------------- 提醒 ---------------- */
  const REMIND_OPTIONS = [
    [null, () => T.noReminder],
    [0, () => T.onTime],
    [5, () => `5 ${T.minutesBefore}`], [10, () => `10 ${T.minutesBefore}`], [15, () => `15 ${T.minutesBefore}`],
    [30, () => `30 ${T.minutesBefore}`], [60, () => `1 ${T.hoursBefore}`], [120, () => `2 ${T.hoursBefore}`], [1440, () => `1 ${T.daysBefore}`]
  ];

  function reminderPicker(anchorEl, minutes, onChange) {
    if (active && active.anchor === anchorEl) { closeAll(); return; }

    /* 已是下拉選單：不再放 X 與「取消」，點選即生效，Esc／點外部關閉 */
    const pop = createPopover(anchorEl, {
      width: Math.max(268, anchorEl.offsetWidth),
      footer: false,
      title: T.reminder || '提醒'
    });
    const xBtn = pop.head.querySelector('.pop-x');
    if (xBtn) xBtn.remove();

    pop.body.classList.add('rm-grid');
    const items = [];
    let idx = Math.max(0, REMIND_OPTIONS.findIndex(([v]) => String(v) === String(minutes)));

    REMIND_OPTIONS.forEach(([val, label], i) => {
      const item = el('div', 'rm-item' + (i === idx ? ' active' : ''));
      const labelText = typeof label === 'function' ? label() : label;
      item.appendChild(el('span', '', labelText));
      item.addEventListener('click', () => {
        closeAll();
        onChange(val);
      });
      items.push(item);
      pop.body.appendChild(item);
    });

    const paint = () => items.forEach((b, i) => b.classList.toggle('active', i === idx));
    pop.body.tabIndex = -1;
    pop.body.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        idx = (idx + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length;
        paint();
        items[idx].scrollIntoView({ block: 'nearest' });
      } else if (e.key === 'Enter') {
        e.preventDefault();
        closeAll();
        onChange(REMIND_OPTIONS[idx][0]);
      } else if (e.key === 'Escape' || e.key === 'Esc') {
        e.preventDefault();
        e.stopPropagation();
        closeAll();
        anchorEl.focus();
      } else if (e.key === 'Tab') {
        closeAll();
        anchorEl.focus();
      }
    });
    setTimeout(() => pop.body.focus(), 20);
    return pop.el;
  }

  function labelOfMinutes(m) {
    if (m === null || m === undefined) return T.noReminder || '不提醒';
    const hit = REMIND_OPTIONS.find(([v]) => String(v) === String(m));
    if (hit) return typeof hit[1] === 'function' ? hit[1]() : hit[1];
    if (m % 1440 === 0) return `${m / 1440} ${T.daysBefore || '天前'}`;
    if (m % 60 === 0) return `${m / 60} ${T.hoursBefore || '小時前'}`;
    return `${m} ${T.minutesBefore || '分鐘前'}`;
  }

  return {
    closeAll, select, datePicker, timePicker, timeField, monthYearPicker,
    repeatPicker, reminderPicker, labelOfMinutes, colorPicker, normalizeHex
  };
})();