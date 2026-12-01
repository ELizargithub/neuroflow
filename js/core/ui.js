/* ==========================================================================
   NeuroFlow · core/ui.js
   Переиспользуемые UI-компоненты: модальные окна, подтверждение, поповеры,
   годовая тепловая карта (как в GitHub, по дням недели) и кольцо прогресса.
   ========================================================================== */
(function (NF) {
  'use strict';

  const U = NF.utils;
  const ui = {};

  /* ---------- Модальное окно ---------- */
  ui.modal = function ({ title, icon = '', body = '', size = '', onMount, onClose }) {
    const back = document.createElement('div');
    back.className = 'nf-modal-backdrop';
    back.innerHTML = `
      <div class="nf-modal ${size}" role="dialog" aria-modal="true" aria-label="${U.escape(title)}">
        <div class="nf-modal-head">
          <div class="nf-modal-title">${icon ? `<span class="emo">${icon}</span>` : ''}<span>${U.escape(title)}</span></div>
          <button class="icon-btn" data-close aria-label="Закрыть">${U.icon('x')}</button>
        </div>
        <div class="nf-modal-body">${body}</div>
      </div>`;
    document.body.appendChild(back);
    document.body.style.overflow = 'hidden';
    const el = back.querySelector('.nf-modal');
    let closed = false;
    const onKey = e => { if (e.key === 'Escape') { e.stopPropagation(); close(); } };
    function close() {
      if (closed) return;
      closed = true;
      document.removeEventListener('keydown', onKey, true);
      back.remove();
      if (!document.querySelector('.nf-modal-backdrop')) document.body.style.overflow = '';
      ui.closePopover();
      if (onClose) onClose();
    }
    document.addEventListener('keydown', onKey, true);
    back.addEventListener('mousedown', e => { if (e.target === back) close(); });
    back.querySelector('[data-close]').addEventListener('click', close);
    if (onMount) onMount(el, close);
    setTimeout(() => {
      const f = el.querySelector('[autofocus]') || el.querySelector('input:not([type=range]):not([type=hidden]), textarea');
      if (f) f.focus({ preventScroll: true });
    }, 40);
    return { el, close };
  };

  /** Подтверждение действия. Возвращает Promise<boolean>. */
  ui.confirm = function ({ title, text, ok = 'Подтвердить', danger = false, icon = '❔' }) {
    return new Promise(resolve => {
      let answered = false;
      ui.modal({
        title, icon, size: 'sm',
        body: `<p class="text-sm leading-relaxed text-ink/90">${text}</p>
               <div class="flex justify-end gap-2 mt-5">
                 <button class="btn" data-no>Отмена</button>
                 <button class="btn ${danger ? 'btn-danger' : 'btn-primary'}" data-yes>${U.escape(ok)}</button>
               </div>`,
        onMount(el, close) {
          el.querySelector('[data-no]').addEventListener('click', close);
          el.querySelector('[data-yes]').addEventListener('click', () => { answered = true; close(); resolve(true); });
          setTimeout(() => el.querySelector('[data-yes]').focus(), 50);
        },
        onClose() { if (!answered) resolve(false); }
      });
    });
  };

  /* ---------- Поповер у элемента ---------- */
  let openPop = null;
  ui.closePopover = function () {
    if (!openPop) return;
    openPop.cleanup();
    openPop.pop.remove();
    openPop = null;
  };
  ui.popover = function (anchor, html, onMount) {
    ui.closePopover();
    const pop = document.createElement('div');
    pop.className = 'nf-pop';
    pop.innerHTML = html;
    document.body.appendChild(pop);
    const place = () => {
      const r = anchor.getBoundingClientRect();
      const pw = pop.offsetWidth, ph = pop.offsetHeight;
      const left = Math.min(window.innerWidth - pw - 12, Math.max(12, r.left + r.width / 2 - pw / 2));
      let top = r.bottom + 8;
      if (top + ph > window.innerHeight - 12) top = Math.max(12, r.top - ph - 8);
      pop.style.left = left + 'px';
      pop.style.top = top + 'px';
    };
    place();
    const onDoc = e => { if (!pop.contains(e.target) && !anchor.contains(e.target)) ui.closePopover(); };
    const onKey = e => { if (e.key === 'Escape') ui.closePopover(); };
    const onScroll = e => { if (!pop.contains(e.target)) ui.closePopover(); };
    setTimeout(() => document.addEventListener('pointerdown', onDoc, true), 0);
    document.addEventListener('keydown', onKey);
    window.addEventListener('scroll', onScroll, true);
    window.addEventListener('resize', ui.closePopover);
    openPop = {
      pop,
      cleanup() {
        document.removeEventListener('pointerdown', onDoc, true);
        document.removeEventListener('keydown', onKey);
        window.removeEventListener('scroll', onScroll, true);
        window.removeEventListener('resize', ui.closePopover);
      }
    };
    if (onMount) onMount(pop, ui.closePopover, place);
    return { pop, close: ui.closePopover };
  };

  /* ---------- Годовая тепловая карта ----------
     levelOf(key, date) → CSS-класс уровня ('hm-0'…'hm-4', 'hm-r', 'hm-pre');
     titleOf(key, date, future) → подсказка. Цвет берётся из CSS-переменной --hc родителя. */
  const MONTHS = ['Янв', 'Фев', 'Мар', 'Апр', 'Май', 'Июн', 'Июл', 'Авг', 'Сен', 'Окт', 'Ноя', 'Дек'];
  ui.MONTHS = MONTHS;
  let heatSeq = 0;
  ui.heatmap = function ({ year, levelOf, titleOf }) {
    const CELL = 11, GAP = 3, STEP = CELL + GAP, LEFT = 28, TOP = 16;
    // у каждой карты свой id штриховки: ссылка на узор из скрытой вкладки не рисуется
    const pid = 'hm-rel-' + (++heatSeq);
    let hasRelapse = false;
    const jan1 = new Date(year, 0, 1);
    const offset = (jan1.getDay() + 6) % 7; // неделя начинается с понедельника
    const days = Math.round((new Date(year, 11, 31) - jan1) / 864e5) + 1;
    const weeks = Math.ceil((offset + days) / 7);
    const W = LEFT + weeks * STEP, H = TOP + 7 * STEP;
    const todayKey = U.todayKey();
    const today0 = new Date(); today0.setHours(0, 0, 0, 0);
    let cells = '', months = '', mark = '';
    for (let i = 0; i < days; i++) {
      const d = new Date(year, 0, 1 + i);
      const key = U.todayKey(d);
      const idx = offset + i;
      const x = LEFT + Math.floor(idx / 7) * STEP, y = TOP + (idx % 7) * STEP;
      const future = d > today0;
      const cls = future ? 'hm-f' : (levelOf(key, d) || 'hm-0');
      const title = titleOf ? titleOf(key, d, future) : key;
      const rel = cls === 'hm-r';
      if (rel) hasRelapse = true;
      cells += `<rect class="hm-cell ${cls}"${rel ? ` style="fill: url(#${pid})"` : ''} x="${x}" y="${y}" width="${CELL}" height="${CELL}" rx="2.5" data-day="${key}"><title>${U.escape(title)}</title></rect>`;
      if (key === todayKey) mark = `<rect class="hm-today" x="${x - 1.5}" y="${y - 1.5}" width="${CELL + 3}" height="${CELL + 3}" rx="3.5"/>`;
      if (d.getDate() === 1) months += `<text x="${x}" y="${TOP - 5}">${MONTHS[d.getMonth()]}</text>`;
    }
    const wd = [['Пн', 0], ['Ср', 2], ['Пт', 4]].map(([t, r]) => `<text x="0" y="${TOP + r * STEP + CELL - 2}">${t}</text>`).join('');
    // срыв рисуется штриховкой — его не спутать с цветом привычки
    const defs = hasRelapse ? `<defs><pattern id="${pid}" width="4" height="4" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="4" height="4" style="fill: rgb(var(--nf-bad) / .35)"/><rect width="2" height="4" style="fill: rgb(var(--nf-bad))"/></pattern></defs>` : '';
    return `<svg class="heatmap" viewBox="0 0 ${W} ${H}" role="img" aria-label="Тепловая карта за ${year} год">${defs}${months}${wd}${cells}${mark}</svg>`;
  };
  /** Прокрутить контейнер карты так, чтобы был виден сегодняшний день. */
  ui.scrollHeatToToday = function (wrap) {
    if (!wrap || wrap.scrollWidth <= wrap.clientWidth) return;
    const t = wrap.querySelector('.hm-today');
    const svg = wrap.querySelector('svg');
    if (!t || !svg) { wrap.scrollLeft = wrap.scrollWidth; return; }
    const k = svg.getBoundingClientRect().width / svg.viewBox.baseVal.width;
    wrap.scrollLeft = Math.max(0, parseFloat(t.getAttribute('x')) * k - wrap.clientWidth * 0.75);
  };

  /* ---------- Мини-кольцо прогресса (кнопка «Сегодня») ---------- */
  ui.ring = function (frac) {
    const C = 50.27, f = U.clamp(frac || 0, 0, 1);
    return `<svg viewBox="0 0 20 20" aria-hidden="true">
      <circle cx="10" cy="10" r="8" fill="none" stroke-width="2" style="stroke: rgb(var(--nf-ink) / .3)" ${f >= 1 ? '' : 'stroke-dasharray="2 2.6"'}/>
      ${f > 0 ? `<circle cx="10" cy="10" r="8" fill="none" stroke-width="2.4" stroke-linecap="round" style="stroke: rgb(var(--hc))" stroke-dasharray="${C}" stroke-dashoffset="${(C * (1 - f)).toFixed(2)}" transform="rotate(-90 10 10)"/>` : ''}
      ${f >= 1 ? '<path d="M6.5 10.3l2.3 2.3 4.7-5" fill="none" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="stroke: rgb(var(--hc))"/>' : ''}
    </svg>`;
  };

  NF.ui = ui;
})(window.NF);
