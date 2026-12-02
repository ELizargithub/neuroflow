/* ==========================================================================
   NeuroFlow · modules/habits.js  (Модуль 08)
   Лаборатория привычек:
   • привычки «развивать» (минуты / отметка / количество) и «избавиться»
     (отсчёт свободы, деньги и время, таймлайн восстановления, срывы);
   • годовые тепловые карты по дням недели, серии, автоматизм по модели Лалли;
   • инструменты: планы «если → то», WOOP, правило 2 минут, сцепка привычек,
     связка соблазнов, «зачем мне это»;
   • SOS «сёрфинг тяги» с журналом триггеров (HALT и др.) и аналитикой.
   ========================================================================== */
(function (NF) {
  'use strict';

  const U = NF.utils;
  const S = () => NF.store.s;
  const H = () => S().habits;
  const DATA = () => NF.habitData;
  const DAY = 864e5;
  const LALLY_TAU = 22; // 1 − e^(−66/22) ≈ 95% автоматизма к 66 повторениям

  let year = new Date().getFullYear();
  let timerTick = null;

  /* ---------- Даты и форматирование ---------- */
  const keyOf = d => U.todayKey(d);
  const parseKey = k => { const [y, m, d] = k.split('-').map(Number); return new Date(y, m - 1, d); };
  const dayStart = ts => { const d = new Date(ts); d.setHours(0, 0, 0, 0); return d.getTime(); };
  const addDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
  const fmtDay = d => d.toLocaleDateString('ru-RU', { day: 'numeric', month: 'long', weekday: 'short' });
  const days = n => `${n} ${U.plural(n, 'день', 'дня', 'дней')}`;
  function fmtMin(m) {
    m = Math.round(m);
    const h = Math.floor(m / 60), mm = m % 60;
    return h ? `${h} ч ${mm} мин` : `${mm} мин`;
  }
  function fmtSpan(ms) {
    const mins = Math.floor(ms / 60000);
    const d = Math.floor(mins / 1440), h = Math.floor((mins % 1440) / 60), m = mins % 60;
    if (d >= 1) return `${days(d)}${h ? ` ${h} ч` : ''}`;
    if (h >= 1) return `${h} ч ${m} мин`;
    return `${m} мин`;
  }
  const moneyOf = (h, v) => `${Math.round(v).toLocaleString('ru-RU')} ${h.currency || '₽'}`;

  /* ---------- Модель привычки ---------- */
  const byId = id => H().list.find(h => h.id === id);
  const active = () => H().list.filter(h => !h.archived);
  const logsOf = h => H().logs[h.id] || (H().logs[h.id] = {});

  function buildValue(h, key) {
    if (h.auto) { const a = S().activity[key]; return a ? a[h.auto] || 0 : 0; }
    return (H().logs[h.id] || {})[key] || 0;
  }
  const relapseKeys = h => new Set((h.relapses || []).map(ts => keyOf(new Date(ts))));
  function isDone(h, key, rel) {
    if (h.kind === 'quit') {
      if (parseKey(key).getTime() < dayStart(h.quitAt)) return false;
      return !(rel || relapseKeys(h)).has(key);
    }
    return buildValue(h, key) > 0;
  }
  function todayFrac(h) {
    if (h.kind === 'quit') return relapseKeys(h).has(U.todayKey()) ? 0 : 1;
    const v = buildValue(h, U.todayKey());
    return h.unit === 'check' ? (v > 0 ? 1 : 0) : v / (h.goal || 1);
  }
  function fmtVal(h, v) {
    if (!v) return '—';
    if (h.unit === 'min') return fmtMin(v);
    if (h.unit === 'check') return 'выполнено';
    return `${Math.round(v * 10) / 10} ${h.unitName || 'раз'}`;
  }

  function quitStats(h) {
    const now = Date.now();
    const rel = (h.relapses || []).filter(ts => ts >= h.quitAt && ts <= now).sort((a, b) => a - b);
    const last = rel.length ? rel[rel.length - 1] : h.quitAt;
    const streakMs = Math.max(0, now - last);
    const totalMs = Math.max(0, now - h.quitAt);
    const relDays = new Set(rel.map(ts => keyOf(new Date(ts)))).size;
    const cleanDays = Math.max(0, totalMs / DAY - relDays);
    let best = 0, prev = h.quitAt;
    rel.forEach(ts => { best = Math.max(best, ts - prev); prev = ts; });
    best = Math.max(best, now - prev);
    const units = cleanDays * (h.unitsPerDay || 0);
    return { streakMs, totalMs, cleanDays, relapses: rel.length, bestMs: best, money: cleanDays * (h.costPerDay || 0), units, minutes: units * (h.minPerUnit || 0) };
  }

  function streak(h) {
    if (h.kind === 'quit') return Math.floor(quitStats(h).streakMs / DAY);
    let d = new Date(); d.setHours(12, 0, 0, 0);
    if (!isDone(h, keyOf(d))) d = addDays(d, -1);
    let n = 0;
    while (n < 4000 && isDone(h, keyOf(d))) { n++; d = addDays(d, -1); }
    return n;
  }
  function doneKeys(h) {
    const src = h.auto ? S().activity : (H().logs[h.id] || {});
    return Object.keys(src).filter(k => buildValue(h, k) > 0).sort();
  }
  function bestStreak(h) {
    if (h.kind === 'quit') return Math.floor(quitStats(h).bestMs / DAY);
    let best = 0, cur = 0, prev = null;
    doneKeys(h).forEach(k => {
      const t = parseKey(k).getTime();
      cur = prev !== null && Math.round((t - prev) / DAY) === 1 ? cur + 1 : 1;
      best = Math.max(best, cur);
      prev = t;
    });
    return best;
  }
  function totals(h) {
    let sum = 0, n = 0;
    doneKeys(h).forEach(k => { sum += buildValue(h, k); n++; });
    return { sum, days: n };
  }
  function last30(h) {
    let done = 0;
    const rel = h.kind === 'quit' ? relapseKeys(h) : null;
    for (let i = 0; i < 30; i++) if (isDone(h, keyOf(addDays(new Date(), -i)), rel)) done++;
    return done / 30;
  }
  const automaticity = h => { const reps = totals(h).days; return { reps, pct: 1 - Math.exp(-reps / LALLY_TAU) }; };

  function subLabel(h) {
    if (h.kind === 'quit') {
      const q = quitStats(h);
      const parts = [`${fmtSpan(q.streakMs)} свободы`];
      if (q.money >= 1) parts.push(`${moneyOf(h, q.money)} сэкономлено`);
      return parts.join(' · ');
    }
    const t = totals(h);
    if (h.unit === 'min') return fmtMin(t.sum);
    if (h.unit === 'check') return days(t.days);
    return `${Math.round(t.sum)} ${h.unitName || 'раз'} · ${days(t.days)}`;
  }

  /* ---------- Тепловая карта привычки ---------- */
  function levelFn(h) {
    if (h.kind === 'quit') {
      const rel = relapseKeys(h);
      const start = dayStart(h.quitAt);
      const runLen = {};
      let run = 0, d = new Date(start), guard = 0;
      const end = new Date(); end.setHours(0, 0, 0, 0);
      while (d <= end && guard++ < 7000) {
        const k = keyOf(d);
        run = rel.has(k) ? 0 : run + 1;
        runLen[k] = run;
        d = addDays(d, 1);
      }
      return (key, date) => {
        if (date.getTime() < start) return 'hm-pre';
        if (rel.has(key)) return 'hm-r';
        const r = runLen[key] || 1;
        return r >= 30 ? 'hm-4' : r >= 7 ? 'hm-3' : r >= 3 ? 'hm-2' : 'hm-1';
      };
    }
    return key => {
      const v = buildValue(h, key);
      if (!v) return 'hm-0';
      if (h.unit === 'check') return 'hm-4';
      const g = h.goal || 1;
      return v >= g * 1.5 ? 'hm-4' : v >= g ? 'hm-3' : v >= g / 2 ? 'hm-2' : 'hm-1';
    };
  }
  function titleFn(h) {
    const rel = h.kind === 'quit' ? relapseKeys(h) : null;
    const start = h.kind === 'quit' ? dayStart(h.quitAt) : 0;
    return (key, date, future) => {
      const ds = date.toLocaleDateString('ru-RU', { day: 'numeric', month: 'short' });
      if (future) return ds;
      if (h.kind === 'quit') return date.getTime() < start ? `${ds} · до старта` : rel.has(key) ? `${ds} · срыв` : `${ds} · свободен`;
      return `${ds} · ${fmtVal(h, buildValue(h, key))}`;
    };
  }

  /* ---------- Карточки ---------- */
  function todayLabel(h, frac) {
    if (h.kind === 'quit' || h.unit === 'check' || frac <= 0) return 'Сегодня';
    const v = buildValue(h, U.todayKey());
    return h.unit === 'min' ? fmtMin(v) : `${Math.round(v * 10) / 10} / ${h.goal}`;
  }
  function cardHTML(h) {
    const st = streak(h);
    const frac = todayFrac(h);
    const timerOn = H().timer && H().timer.habitId === h.id;
    const kind = h.kind === 'quit' ? 'свобода' : h.auto ? 'авто' : '';
    return `<article class="habit-card ${h.archived ? 'archived' : ''}" data-hid="${h.id}" style="--hc: var(--nf-${h.color})">
      <div class="habit-head">
        <button class="habit-ico emo" data-act="detail" aria-label="Подробнее о привычке">${h.emoji}</button>
        <div class="habit-title">
          <div class="flex items-center gap-2 flex-wrap">
            <button class="habit-name text-left" data-act="detail">${U.escape(h.name)}</button>
            ${kind ? `<span class="habit-kind">${kind}</span>` : ''}
            ${timerOn ? '<span class="chip chip-bad metric" data-timer-live>⏺ 00:00</span>' : ''}
          </div>
          <div class="habit-sub">${U.escape(subLabel(h))}</div>
        </div>
        <div class="habit-actions">
          <button class="today-btn ${frac >= 1 ? 'done' : ''}" data-act="today" title="${h.auto ? 'Отмечается автоматически' : 'Отметить сегодня'}">${NF.ui.ring(frac)}<span>${todayLabel(h, frac)}</span></button>
          <span class="streak-pill ${st > 0 ? 'on' : ''}" title="${h.kind === 'quit' ? 'Дней без срыва' : 'Дней подряд'}">${U.icon('flame')}${st}</span>
          <button class="icon-btn" data-act="detail" aria-label="Подробнее">${U.icon('more')}</button>
        </div>
      </div>
      <div class="heat-wrap">${NF.ui.heatmap({ year, levelOf: levelFn(h), titleOf: titleFn(h) })}</div>
    </article>`;
  }

  function emptyHTML(filter) {
    const text = filter === 'quit'
      ? 'Выберите привычку, от которой хотите освободиться: отсчёт свободы, деньги, таймлайн восстановления и SOS при тяге.'
      : 'Мозгу легче автоматизировать одно маленькое действие, чем пять больших. Выберите шаблон или создайте свою привычку.';
    return `<div class="card text-center py-12">
      <div class="text-5xl emo">${filter === 'quit' ? '🕊️' : '🌱'}</div>
      <div class="font-display font-bold text-xl mt-3">${filter === 'quit' ? 'Свобода начинается с решения' : 'Начните с одной привычки'}</div>
      <p class="text-muted text-sm mt-2 max-w-md mx-auto leading-relaxed">${text}</p>
      <div class="flex flex-wrap justify-center gap-2 mt-5">
        <button class="btn btn-primary" data-act="add" data-kind="${filter === 'quit' ? 'quit' : 'build'}">${U.icon('plus')}Привычка</button>
        <button class="btn" data-act="auto">🧠 Практики NeuroFlow</button>
        <button class="btn" data-act="demo">✨ Демо-год</button>
      </div>
    </div>`;
  }

  /* ---------- Отрисовка вида ---------- */
  function render() {
    const root = U.byId('habit-list');
    if (!root) return;
    const f = H().filter || 'all';
    U.$$('#habit-filter [data-filter]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.filter === f)));
    U.setText('habit-year', year);
    U.byId('habit-year-next').disabled = year >= new Date().getFullYear();
    let list = active();
    if (f === 'build') list = list.filter(h => h.kind !== 'quit');
    if (f === 'quit') list = list.filter(h => h.kind === 'quit');
    root.innerHTML = list.length ? list.map(cardHTML).join('') : emptyHTML(f);
    root.querySelectorAll('.heat-wrap').forEach(NF.ui.scrollHeatToToday);
    renderSummary();
    renderSide();
    updateSOS();
    tickTimer();
  }

  function renderSummary() {
    const box = U.byId('habit-summary');
    if (!box) return;
    const list = active();
    const build = list.filter(h => h.kind !== 'quit');
    const quits = list.filter(h => h.kind === 'quit');
    const doneToday = build.filter(h => todayFrac(h) >= 1).length;
    let best = null;
    list.forEach(h => { const s = streak(h); if (!best || s > best.s) best = { s, h }; });
    const freeDays = quits.reduce((a, h) => a + quitStats(h).cleanDays, 0);
    const money = {};
    quits.forEach(h => { const c = h.currency || '₽'; money[c] = (money[c] || 0) + quitStats(h).money; });
    const moneyStr = Object.entries(money).filter(([, v]) => v >= 1).map(([c, v]) => `${Math.round(v).toLocaleString('ru-RU')} ${c}`).join(' + ') || '—';
    const stat = (k, v, s, extra = '') => `<div class="habit-stat"><div class="k">${k}</div><div class="v">${v}</div><div class="text-[11px] text-muted mt-0.5">${s}</div>${extra}</div>`;
    box.innerHTML =
      stat('Сегодня', `${doneToday} / ${build.length}`, 'привычек развития отмечено', `<div class="progress mt-2"><span style="width:${build.length ? (doneToday / build.length) * 100 : 0}%"></span></div>`) +
      stat('Лучшая серия сейчас', best && best.s ? `🔥 ${best.s}` : '—', best && best.s ? U.escape(best.h.name) : 'начните сегодня') +
      stat('Дней свободы', quits.length ? Math.floor(freeDays) : '—', quits.length ? 'суммарно по всем зависимостям' : 'добавьте «Избавиться»') +
      stat('Сэкономлено', moneyStr, 'деньги, которые остались у вас');
  }

  function renderSide() {
    const sci = U.byId('habit-science');
    if (sci && !sci.dataset.ready) {
      sci.dataset.ready = '1';
      sci.innerHTML = DATA().SCIENCE.map(s => `
        <details class="science"><summary><span class="emo">${s.icon}</span>${U.escape(s.title)}</summary>
        <div class="science-body"><p>${U.escape(s.text)}</p><p class="src mt-2">${U.escape(s.src)}</p></div></details>`).join('');
    }
    const arch = U.byId('habit-archived');
    if (arch) {
      const list = H().list.filter(h => h.archived);
      arch.innerHTML = list.length
        ? `<div class="card"><div class="eyebrow mb-2">Архив (${list.length})</div><div class="space-y-2">${list.map(h => `<div class="flex items-center gap-2 text-sm"><span class="emo">${h.emoji}</span><span class="flex-1 truncate">${U.escape(h.name)}</span><button class="btn btn-sm" data-act="restore" data-id="${h.id}">Вернуть</button></div>`).join('')}</div></div>`
        : '';
    }
    const hasDemo = H().list.some(h => h.demo);
    const demoBtn = U.byId('habit-demo-clear');
    if (demoBtn) demoBtn.classList.toggle('hidden', !hasDemo);
  }

  function updateSOS() {
    const btn = U.byId('sos-btn');
    if (btn) btn.classList.toggle('hidden', !active().some(h => h.kind === 'quit'));
  }

  /* ---------- Значения и отметки ---------- */
  function setValue(h, key, v) {
    const L = logsOf(h);
    const prev = L[key] || 0;
    v = Math.max(0, Math.round(v * 10) / 10);
    if (v > 0) L[key] = v; else delete L[key];
    NF.store.save();
    if (key === U.todayKey() && !prev && v > 0) onDayDone(h);
    render();
    NF.bus.emit('habits:changed');
  }
  function onDayDone(h) {
    h.awarded = h.awarded || {};
    const today = U.todayKey();
    if (h.awarded[today]) return;
    h.awarded[today] = 1;
    const keys = Object.keys(h.awarded);
    if (keys.length > 400) keys.sort().slice(0, keys.length - 400).forEach(k => delete h.awarded[k]);
    NF.store.logActivity('habits', 1);
    const s = streak(h);
    if (s >= 7) NF.game.unlock('habit_streak7');
    if ([7, 21, 30, 66, 100, 365].includes(s)) {
      U.toast(s === 66 ? '66 дней — медиана формирования автоматизма по Лалли. Привычка переходит на «автопилот» базальных ганглиев.' : `Серия ${days(s)} подряд — нейронные связи этой привычки крепнут.`, { title: `🔥 ${h.name}: ${s}`, type: 'xp', icon: '🔥' });
      NF.game.confetti(70);
    }
  }

  /* ---------- Таймер привычки ---------- */
  function startTimer(h) {
    if (H().timer) stopTimer(true);
    H().timer = { habitId: h.id, start: Date.now() };
    NF.store.save();
    render();
    U.toast(`Таймер «${h.name}» запущен. Остановите его в карточке или кнопкой «Сегодня».`, { icon: '⏺' });
  }
  function stopTimer(silent) {
    const t = H().timer;
    if (!t) return;
    H().timer = null;
    const h = byId(t.habitId);
    const minutes = Math.max(1, Math.round((Date.now() - t.start) / 60000));
    if (h) {
      const key = U.todayKey();
      setValue(h, key, buildValue(h, key) + minutes);
      if (!silent) U.toast(`+${fmtMin(minutes)} к «${h.name}»`, { type: 'good', icon: '⏹' });
    }
    NF.store.save();
    render();
  }
  function tickTimer() {
    clearInterval(timerTick);
    const t = H().timer;
    if (!t) return;
    const upd = () => {
      const el = U.$(`[data-hid="${t.habitId}"] [data-timer-live]`);
      if (el) el.textContent = '⏺ ' + U.fmtDur((Date.now() - t.start) / 1000);
    };
    upd();
    timerTick = setInterval(upd, 1000);
  }

  /* ---------- Поповеры ---------- */
  function wrapPop(h, inner) {
    return `<div class="w-[262px]" style="--hc: var(--nf-${h.color})"><div class="font-semibold text-sm mb-2 flex items-center gap-2"><span class="emo">${h.emoji}</span>${U.escape(h.name)}</div>${inner}</div>`;
  }

  function logPopover(h, anchor, key) {
    const isToday = key === U.todayKey();
    const v = buildValue(h, key);
    const ds = isToday ? 'Сегодня' : fmtDay(parseKey(key));
    if (h.auto) {
      NF.ui.popover(anchor, wrapPop(h, `<div class="text-sm">${ds}: <b>${fmtVal(h, v)}</b></div><div class="text-xs text-muted mt-1 leading-relaxed">${U.escape(h.why || 'Засчитывается автоматически из модулей NeuroFlow.')}</div>`));
      return;
    }
    if (h.unit === 'check') {
      if (isToday && anchor.dataset.act === 'today') { setValue(h, key, v ? 0 : 1); return; }
      NF.ui.popover(anchor, wrapPop(h, `<div class="text-xs text-muted mb-2">${ds}</div><button class="btn btn-sm ${v ? '' : 'btn-primary'} w-full" data-toggle>${v ? 'Снять отметку' : '✓ Отметить выполненным'}</button>`), (pop, close) => {
        pop.querySelector('[data-toggle]').addEventListener('click', () => { setValue(h, key, v ? 0 : 1); close(); });
      });
      return;
    }
    const steps = h.unit === 'min' ? [5, 15, 30, 60] : [1, 2, 5];
    const timerOn = H().timer && H().timer.habitId === h.id;
    NF.ui.popover(anchor, wrapPop(h, `
      <div class="text-xs text-muted">${ds}</div>
      <div class="font-bold text-lg metric mb-2">${fmtVal(h, v)}${h.unit !== 'min' && h.goal ? ` <span class="text-xs text-muted font-normal">цель ${h.goal}</span>` : ''}</div>
      <div class="flex flex-wrap gap-1.5">${steps.map(s => `<button class="btn btn-sm" data-add="${s}">+${s}${h.unit === 'min' ? ' мин' : ''}</button>`).join('')}</div>
      <div class="flex gap-1.5 mt-2"><input class="nf-input !py-1.5 text-sm" type="number" min="0" step="1" value="${v || ''}" placeholder="${h.unit === 'min' ? 'минут' : 'количество'}" data-set aria-label="Значение"><button class="btn btn-sm btn-primary" data-save>OK</button></div>
      ${isToday && h.unit === 'min' ? `<button class="btn btn-sm w-full mt-2" data-timer>${timerOn ? '⏹ Остановить таймер' : '▶ Запустить таймер'}</button>` : ''}
      ${v ? '<button class="btn btn-sm btn-ghost w-full mt-1" data-clear>Очистить день</button>' : ''}`), (pop, close) => {
      pop.addEventListener('click', e => {
        const add = e.target.closest('[data-add]');
        if (add) { setValue(h, key, buildValue(h, key) + Number(add.dataset.add)); close(); return; }
        if (e.target.closest('[data-save]')) { setValue(h, key, Number(pop.querySelector('[data-set]').value) || 0); close(); return; }
        if (e.target.closest('[data-clear]')) { setValue(h, key, 0); close(); return; }
        if (e.target.closest('[data-timer]')) { close(); if (timerOn) stopTimer(); else startTimer(h); }
      });
      pop.querySelector('[data-set]').addEventListener('keydown', e => { if (e.key === 'Enter') { setValue(h, key, Number(e.target.value) || 0); close(); } });
    });
  }

  function quitPopover(h, anchor, key) {
    const isToday = !key || key === U.todayKey();
    key = key || U.todayKey();
    const date = parseKey(key);
    if (date.getTime() < dayStart(h.quitAt)) { NF.ui.popover(anchor, wrapPop(h, `<div class="text-sm text-muted">${fmtDay(date)} — ещё до старта.</div>`)); return; }
    const hasRel = relapseKeys(h).has(key);
    const q = quitStats(h);
    NF.ui.popover(anchor, wrapPop(h, `
      <div class="text-xs text-muted">${isToday ? 'Без срыва' : fmtDay(date)}</div>
      ${isToday ? `<div class="font-bold text-lg metric mb-2">${fmtSpan(q.streakMs)}</div>` : `<div class="text-sm mb-2">${hasRel ? 'В этот день записан срыв' : 'Свободный день'}</div>`}
      <div class="grid gap-1.5">
        ${isToday ? '<button class="btn btn-sm btn-primary" data-sos>🏄 Тяга — сёрфинг волны</button>' : ''}
        ${hasRel ? '<button class="btn btn-sm" data-undo>↩ Убрать срыв за этот день</button>' : '<button class="btn btn-sm btn-danger" data-relapse>⚠ Записать срыв</button>'}
      </div>`), (pop, close) => {
      pop.addEventListener('click', e => {
        if (e.target.closest('[data-sos]')) { close(); openSOS(h.id); }
        if (e.target.closest('[data-relapse]')) { close(); logRelapse(h, isToday ? Date.now() : date.getTime() + 20 * 3600e3); }
        if (e.target.closest('[data-undo]')) {
          close();
          h.relapses = (h.relapses || []).filter(ts => keyOf(new Date(ts)) !== key);
          h.notified = {};
          NF.store.save();
          render();
          NF.bus.emit('habits:changed');
        }
      });
    });
  }

  async function logRelapse(h, ts) {
    const ok = await NF.ui.confirm({
      title: 'Записать срыв?', icon: '🫂', ok: 'Записать срыв', danger: true,
      text: 'Серия начнётся заново, но лучшая серия, сэкономленное и опыт остаются с вами. Срыв — это данные о триггерах, а не приговор: жёсткая самокритика после срыва («эффект нарушения воздержания», Marlatt) повышает риск продолжения, а спокойный разбор — снижает.'
    });
    if (!ok) return;
    h.relapses = (h.relapses || []).concat(Math.min(ts, Date.now()));
    h.notified = {};
    NF.store.save();
    render();
    NF.bus.emit('habits:changed');
    U.toast('Посмотрите, что было триггером, и добавьте план «если → то» во вкладке «Инструменты».', { title: 'Срыв записан — продолжаем', icon: '🫂', timeout: 8000 });
  }

  /* ---------- Форма привычки ---------- */
  function formHTML(h, kind) {
    const isQuit = kind === 'quit';
    const D = DATA();
    const presets = isQuit ? D.QUIT : D.BUILD;
    const v = h || {};
    const quitLocal = new Date((v.quitAt || Date.now()) - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 16);
    return `
      ${h ? '' : `<div class="seg" data-kind-seg><button data-kind="build" aria-pressed="${!isQuit}">🌱 Развивать</button><button data-kind="quit" aria-pressed="${isQuit}">🕊️ Избавиться</button></div>
      <div class="eyebrow mt-4 mb-2">Шаблоны</div>
      <div class="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2 max-h-[220px] overflow-y-auto pr-1" data-presets>
        ${presets.map((p, i) => `<button class="preset-tile" data-preset="${i}" style="--hc: var(--nf-${p.color})"><span class="pe emo">${p.emoji}</span><span class="pn">${U.escape(p.name)}</span><span class="pd">${p.auto ? 'авто из NeuroFlow' : isQuit ? (p.costPerDay ? `≈${p.costPerDay} ₽/день` : 'без затрат') : p.unit === 'min' ? `${p.goal} мин/день` : p.unit === 'check' ? 'отметка' : `${p.goal} ${p.unitName || ''}`}</span></button>`).join('')}
      </div>`}
      <div class="grid sm:grid-cols-2 gap-4 mt-4">
        <div><label class="nf-label" for="hf-name">Название</label><input class="nf-input" id="hf-name" maxlength="40" value="${U.escape(v.name || '')}" placeholder="${isQuit ? 'Например: курение' : 'Например: чтение'}"></div>
        <div><div class="nf-label">Цвет</div><div class="flex flex-wrap gap-2" data-colors>${D.COLORS.map(c => `<button class="swatch" data-color="${c.key}" aria-pressed="${(v.color || (isQuit ? 'h6' : 'h1')) === c.key}" title="${c.name}" style="background: rgb(var(--nf-${c.key}))"></button>`).join('')}</div></div>
      </div>
      <div class="mt-4"><div class="nf-label">Иконка</div><div class="flex flex-wrap gap-1.5" data-emojis>${D.EMOJIS.map(e => `<button class="emoji-pick emo" data-emoji="${e}" aria-pressed="${(v.emoji || (isQuit ? '🚭' : '📚')) === e}">${e}</button>`).join('')}</div></div>
      ${isQuit ? `
        <div class="grid sm:grid-cols-2 lg:grid-cols-4 gap-3 mt-4">
          <div><label class="nf-label" for="hf-quit">Дата и время отказа</label><input class="nf-input" type="datetime-local" id="hf-quit" value="${quitLocal}"></div>
          <div><label class="nf-label" for="hf-cost">Тратил(а) в день</label><input class="nf-input" type="number" min="0" id="hf-cost" value="${v.costPerDay != null ? v.costPerDay : 0}"></div>
          <div><label class="nf-label" for="hf-cur">Валюта</label><input class="nf-input" id="hf-cur" maxlength="4" value="${U.escape(v.currency || '₽')}"></div>
          <div><label class="nf-label" for="hf-units">Единиц в день</label><input class="nf-input" type="number" min="0" id="hf-units" value="${v.unitsPerDay || 0}"></div>
          <div><label class="nf-label" for="hf-uname">Что считаем</label><input class="nf-input" id="hf-uname" maxlength="20" value="${U.escape(v.unitName || '')}" placeholder="сигарет, порций…"></div>
          <div><label class="nf-label" for="hf-mpu">Минут на единицу</label><input class="nf-input" type="number" min="0" id="hf-mpu" value="${v.minPerUnit || 0}"></div>
        </div>` : `
        <div class="grid sm:grid-cols-3 gap-3 mt-4" ${v.auto ? 'hidden' : ''}>
          <div><label class="nf-label" for="hf-unit">Как отмечать</label><select class="nf-select" id="hf-unit">
            <option value="min" ${(v.unit || 'min') === 'min' ? 'selected' : ''}>Минуты в день</option>
            <option value="check" ${v.unit === 'check' ? 'selected' : ''}>Отметка «сделано»</option>
            <option value="count" ${v.unit === 'count' ? 'selected' : ''}>Количество</option></select></div>
          <div><label class="nf-label" for="hf-goal">Цель в день</label><input class="nf-input" type="number" min="1" id="hf-goal" value="${v.goal || 20}"></div>
          <div><label class="nf-label" for="hf-uname">Единица (для количества)</label><input class="nf-input" id="hf-uname" maxlength="20" value="${U.escape(v.unitName || '')}" placeholder="стаканов, страниц…"></div>
        </div>`}
      <div class="mt-4"><label class="nf-label" for="hf-why">Зачем мне это? <span class="text-muted font-normal">— покажем в трудную минуту</span></label><textarea class="nf-textarea !min-h-[70px] text-sm" id="hf-why" maxlength="300" placeholder="${isQuit ? 'Хочу дышать свободно и не зависеть от…' : 'Хочу через год свободно…'}">${U.escape(v.why || '')}</textarea></div>
      <div class="flex justify-end gap-2 mt-5"><button class="btn" data-cancel>Отмена</button><button class="btn btn-primary" data-submit>${h ? 'Сохранить' : 'Создать привычку'}</button></div>`;
  }

  function bindForm(el, close, h, kind, onKindSwitch) {
    let preset = null;
    const pick = (attr, val) => U.$$(`[data-${attr}]`, el).forEach(b => b.setAttribute('aria-pressed', String(b.dataset[attr] === val)));
    const selected = attr => { const b = U.$(`[data-${attr}][aria-pressed="true"]`, el); return b ? b.dataset[attr] : null; };
    el.addEventListener('click', e => {
      const k = e.target.closest('[data-kind]');
      if (k && onKindSwitch) { onKindSwitch(k.dataset.kind); return; }
      const c = e.target.closest('[data-color]'); if (c) pick('color', c.dataset.color);
      const em = e.target.closest('[data-emoji]'); if (em) pick('emoji', em.dataset.emoji);
      const p = e.target.closest('[data-preset]');
      if (p) {
        preset = (kind === 'quit' ? DATA().QUIT : DATA().BUILD)[+p.dataset.preset];
        U.$$('[data-preset]', el).forEach(b => b.setAttribute('aria-pressed', String(b === p)));
        U.byId('hf-name').value = preset.id === 'custom' ? '' : preset.name;
        pick('color', preset.color);
        pick('emoji', preset.emoji);
        if (!U.$(`[data-emoji="${preset.emoji}"]`, el)) {
          const wrap = U.$('[data-emojis]', el);
          wrap.insertAdjacentHTML('afterbegin', `<button class="emoji-pick emo" data-emoji="${preset.emoji}" aria-pressed="true">${preset.emoji}</button>`);
          pick('emoji', preset.emoji);
        }
        if (kind === 'quit') {
          U.byId('hf-cost').value = preset.costPerDay || 0;
          U.byId('hf-units').value = preset.unitsPerDay || 0;
          U.byId('hf-uname').value = preset.unitName || '';
          U.byId('hf-mpu').value = preset.minPerUnit || 0;
        } else if (U.byId('hf-unit')) {
          U.byId('hf-unit').value = preset.unit;
          U.byId('hf-goal').value = preset.goal || 1;
          U.byId('hf-uname').value = preset.unitName || '';
        }
        if (preset.why && !U.byId('hf-why').value) U.byId('hf-why').placeholder = preset.why;
      }
      if (e.target.closest('[data-cancel]')) close();
      if (e.target.closest('[data-submit]')) {
        const name = U.byId('hf-name').value.trim();
        if (!name) { U.byId('hf-name').focus(); U.toast('Дайте привычке название.', { type: 'warn' }); return; }
        const isNew = !h;
        const obj = h || { id: U.uid('hab'), kind, created: Date.now(), archived: false, plans: [], relapses: [] };
        obj.name = name.slice(0, 40);
        obj.color = selected('color') || obj.color || 'h1';
        obj.emoji = selected('emoji') || obj.emoji || '⭐';
        obj.why = U.byId('hf-why').value.trim();
        if (kind === 'quit') {
          const qv = U.byId('hf-quit').value;
          obj.quitAt = qv ? Math.min(new Date(qv).getTime(), Date.now()) : (obj.quitAt || Date.now());
          obj.costPerDay = Math.max(0, Number(U.byId('hf-cost').value) || 0);
          obj.currency = U.byId('hf-cur').value.trim() || '₽';
          obj.unitsPerDay = Math.max(0, Number(U.byId('hf-units').value) || 0);
          obj.unitName = U.byId('hf-uname').value.trim();
          obj.minPerUnit = Math.max(0, Number(U.byId('hf-mpu').value) || 0);
        } else if (!obj.auto) {
          obj.unit = U.byId('hf-unit').value;
          obj.goal = obj.unit === 'check' ? 1 : Math.max(1, Number(U.byId('hf-goal').value) || 1);
          obj.unitName = U.byId('hf-uname').value.trim();
        }
        if (isNew && preset) {
          obj.preset = preset.id || preset.name;
          if (preset.auto) { obj.auto = preset.auto; obj.unit = preset.unit; obj.goal = preset.goal; obj.unitName = preset.unitName || ''; }
          if (preset.timeline) obj.timeline = preset.timeline;
          if (preset.warning) obj.warning = preset.warning;
          if (preset.tiny) obj.tiny = preset.tiny;
          const plans = Array.isArray(preset.ifthen) ? preset.ifthen : preset.ifthen ? [preset.ifthen] : [];
          obj.plans = plans.map(t => splitPlan(t));
          obj.hint = preset.why || '';
        }
        if (kind === 'quit' && !obj.timeline) obj.timeline = 'generic';
        if (isNew) H().list.push(obj);
        NF.store.save();
        close();
        if (isNew) {
          NF.game.unlock('habit_first');
          U.toast(kind === 'quit' ? 'Отсчёт свободы начался. Добавьте «зачем мне это» и планы «если → то» — они появятся в SOS.' : `Начните с мини-версии: ${obj.tiny || 'всего 2 минуты'}. Главное — не пропускать дважды подряд.`, { title: `${obj.emoji} ${obj.name}`, type: 'good' });
        }
        if (H().filter !== 'all' && H().filter !== (kind === 'quit' ? 'quit' : 'build')) H().filter = 'all';
        render();
        NF.bus.emit('habits:changed');
      }
    });
  }

  function splitPlan(text) {
    const m = String(text).match(/^Если\s+(.+?),\s*то\s+(.+)$/i);
    return { id: U.uid('pl'), if: m ? m[1].trim() : '', then: m ? m[2].trim().replace(/\.$/, '') : String(text).trim() };
  }

  function openAdd(kind = 'build') {
    NF.ui.modal({
      title: 'Новая привычка', icon: '🌱', size: 'lg',
      body: '<div data-form-host></div>',
      onMount(el, close) {
        const host = U.$('[data-form-host]', el);
        // при смене вкладки «развивать / избавиться» форма пересоздаётся целиком — вместе со своими обработчиками
        const mount = k => {
          host.innerHTML = `<div data-form>${formHTML(null, k)}</div>`;
          bindForm(U.$('[data-form]', host), close, null, k, mount);
        };
        mount(kind);
      }
    });
  }

  /* ---------- Подробности привычки ---------- */
  function urgeStats(h) {
    const list = H().urges.filter(u => u.habitId === h.id);
    const resisted = list.filter(u => u.outcome === 'resisted').length;
    const drops = list.filter(u => u.after != null).map(u => u.before - u.after);
    const byTrigger = {}, byHour = Array(24).fill(0);
    list.forEach(u => {
      (u.triggers || []).forEach(t => { byTrigger[t] = (byTrigger[t] || 0) + 1; });
      byHour[new Date(u.ts).getHours()]++;
    });
    return { list, total: list.length, resisted, avgDrop: drops.length ? U.avg(drops) : 0, byTrigger, byHour };
  }

  function overviewHTML(h) {
    const stat = (k, v, s = '') => `<div class="habit-stat"><div class="k">${k}</div><div class="v">${v}</div>${s ? `<div class="text-[11px] text-muted mt-0.5">${s}</div>` : ''}</div>`;
    if (h.kind === 'quit') {
      const q = quitStats(h);
      const tl = DATA().TIMELINES[h.timeline || 'generic'] || DATA().TIMELINES.generic;
      const hours = q.streakMs / 3.6e6;
      const nextIdx = tl.findIndex(it => hours < it.h);
      return `
        ${h.warning ? `<div class="callout callout-warn text-sm mb-4">⚠️ ${U.escape(h.warning)}</div>` : ''}
        <div class="grid grid-cols-2 sm:grid-cols-3 gap-2">
          ${stat('Без срыва', fmtSpan(q.streakMs))}
          ${stat('Лучшая серия', fmtSpan(q.bestMs))}
          ${stat('Чистых дней всего', Math.floor(q.cleanDays), q.relapses ? `срывов: ${q.relapses}` : 'без срывов')}
          ${stat('Сэкономлено', q.money >= 1 ? moneyOf(h, q.money) : '—')}
          ${stat(h.unitName ? `Не случилось: ${h.unitName}` : 'Не случилось', q.units >= 1 ? Math.floor(q.units).toLocaleString('ru-RU') : '—')}
          ${stat('Время возвращено', q.minutes >= 1 ? fmtMin(q.minutes) : '—')}
        </div>
        ${h.why ? `<div class="callout callout-accent text-sm mt-4"><b>Зачем мне это:</b> ${U.escape(h.why)}</div>` : ''}
        <div class="eyebrow mt-5 mb-3">Таймлайн восстановления ${nextIdx >= 0 ? `· следующий этап через ${fmtSpan((tl[nextIdx].h - hours) * 3.6e6)}` : ''}</div>
        <div>${tl.map((it, i) => `<div class="timeline-item ${hours >= it.h ? 'done' : i === nextIdx ? 'next' : ''}"><div class="timeline-dot">${hours >= it.h ? '✓' : ''}</div><div><div class="text-sm ${hours >= it.h ? '' : 'text-ink/75'}">${U.escape(it.t)}</div><div class="text-[11px] text-muted">${fmtSpan(it.h * 3.6e6)}${it.src ? ' · ' + U.escape(it.src) : ''}</div></div></div>`).join('')}</div>`;
    }
    const a = automaticity(h);
    const t = totals(h);
    const wd = Array(7).fill(0);
    doneKeys(h).forEach(k => { wd[(parseKey(k).getDay() + 6) % 7]++; });
    const wdMax = Math.max(1, ...wd);
    const names = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'];
    const bestWd = wd.indexOf(Math.max(...wd));
    return `
      <div class="grid grid-cols-2 sm:grid-cols-4 gap-2">
        ${stat('Всего', subLabel(h))}
        ${stat('Серия', `🔥 ${streak(h)}`, `лучшая: ${bestStreak(h)}`)}
        ${stat('За 30 дней', Math.round(last30(h) * 100) + '%', 'дней с практикой')}
        ${stat('Повторений', t.days)}
      </div>
      <div class="mt-4 p-4 rounded-2xl bg-ink/5 border border-ink/10">
        <div class="flex items-center justify-between gap-2"><div class="font-semibold text-sm">🧠 Автоматизм (модель Лалли)</div><div class="metric font-bold">${Math.round(a.pct * 100)}%</div></div>
        <div class="progress mt-2"><span style="width:${a.pct * 100}%; background: rgb(var(--hc))"></span></div>
        <p class="text-xs text-muted mt-2 leading-relaxed">Оценка по средней кривой: ${a.reps} повторений. В исследовании Лалли автоматизм выходил на плато в среднем к 66 дням (разброс 18–254), поэтому это ориентир, а не приговор. ${a.pct < 0.9 ? `До ~90% — ещё около ${Math.max(0, Math.ceil(-LALLY_TAU * Math.log(0.1)) - a.reps)} повторений.` : 'Привычка близка к «автопилоту».'}</p>
      </div>
      <div class="mt-4"><div class="eyebrow mb-2">Ритм по дням недели ${t.days ? `· сильный день: ${names[bestWd]}` : ''}</div>
        <div class="grid grid-cols-7 gap-1.5 items-end h-24">${wd.map((n, i) => `<div class="flex flex-col items-center gap-1 h-full justify-end"><div class="w-full rounded-md" style="height:${(n / wdMax) * 100}%; min-height:4px; background: rgb(var(--hc) / ${n ? 0.85 : 0.15})"></div><span class="text-[10px] text-muted">${names[i]}</span></div>`).join('')}</div>
      </div>
      ${h.hint ? `<div class="callout text-sm mt-4">💡 ${U.escape(h.hint)}</div>` : ''}
      ${h.why ? `<div class="callout callout-accent text-sm mt-3"><b>Зачем мне это:</b> ${U.escape(h.why)}</div>` : ''}`;
  }

  function toolsHTML(h) {
    const plans = h.plans || [];
    const w = h.woop || {};
    const preset = (h.kind === 'quit' ? DATA().QUIT : DATA().BUILD).find(p => (p.id || p.name) === h.preset);
    const sugg = preset ? (Array.isArray(preset.ifthen) ? preset.ifthen : preset.ifthen ? [preset.ifthen] : []).filter(t => !plans.some(p => t.includes(p.then))) : [];
    return `
      <div class="font-semibold flex items-center gap-2">🧭 Планы «если → то» <span class="text-xs text-muted font-normal">Gollwitzer & Sheeran, 2006 · d ≈ 0,65</span></div>
      <div class="space-y-2 mt-3" data-plans>${plans.length ? plans.map(p => `<div class="plan-row"><span class="emo">➡️</span><div class="flex-1"><b>Если</b> ${U.escape(p.if || '…')}, <b>то</b> ${U.escape(p.then)}</div><button class="text-muted hover:text-bad" data-del-plan="${p.id}" aria-label="Удалить план">✕</button></div>`).join('') : '<div class="text-xs text-muted">Планов пока нет. Привяжите действие к конкретной ситуации — мозгу проще запускать его по сигналу.</div>'}</div>
      ${sugg.length ? `<div class="flex flex-wrap gap-1.5 mt-2">${sugg.map(t => `<button class="chip chip-btn" data-sugg="${U.escape(t)}">+ ${U.escape(t.length > 60 ? t.slice(0, 58) + '…' : t)}</button>`).join('')}</div>` : ''}
      <div class="grid sm:grid-cols-2 gap-2 mt-3">
        <input class="nf-input text-sm" data-if placeholder="Если… (ситуация, время, место)">
        <div class="flex gap-2"><input class="nf-input text-sm" data-then placeholder="…то я (конкретное действие)"><button class="btn btn-primary" data-add-plan aria-label="Добавить план">${U.icon('plus')}</button></div>
      </div>
      ${h.kind === 'quit' ? '' : `
      <div class="grid sm:grid-cols-3 gap-3 mt-6">
        <div><label class="nf-label">⏱ Мини-версия (правило 2 минут)</label><input class="nf-input text-sm" data-field="tiny" value="${U.escape(h.tiny || '')}" placeholder="Прочитать одну страницу"></div>
        <div><label class="nf-label">🔗 Сцепка: после того как я…</label><input class="nf-input text-sm" data-field="stack" value="${U.escape(h.stack || '')}" placeholder="налью утренний кофе"></div>
        <div><label class="nf-label">🎧 Связка соблазнов</label><input class="nf-input text-sm" data-field="bundle" value="${U.escape(h.bundle || '')}" placeholder="любимый подкаст — только во время"></div>
      </div>
      <p class="text-[11px] text-muted mt-2">Связка соблазнов повышала посещаемость спортзала (Milkman et al., 2014). Сцепка опирается на уже автоматизированную привычку как на сигнал.</p>`}
      <div class="mt-6 p-4 rounded-2xl bg-ink/5 border border-ink/10">
        <div class="font-semibold flex items-center gap-2">🎯 WOOP <span class="text-xs text-muted font-normal">мысленное сопоставление, Oettingen</span></div>
        <div class="grid sm:grid-cols-2 gap-3 mt-3">
          <div><label class="nf-label">W — Желание</label><textarea class="nf-textarea !min-h-[60px] text-sm" data-woop="wish" placeholder="Чего я хочу добиться за месяц?">${U.escape(w.wish || '')}</textarea></div>
          <div><label class="nf-label">O — Лучший результат</label><textarea class="nf-textarea !min-h-[60px] text-sm" data-woop="outcome" placeholder="Как я почувствую себя, когда получится?">${U.escape(w.outcome || '')}</textarea></div>
          <div><label class="nf-label">O — Главное внутреннее препятствие</label><textarea class="nf-textarea !min-h-[60px] text-sm" data-woop="obstacle" placeholder="Что во мне мешает? (усталость, скука, тревога…)">${U.escape(w.obstacle || '')}</textarea></div>
          <div><label class="nf-label">P — План «если препятствие, то…»</label><textarea class="nf-textarea !min-h-[60px] text-sm" data-woop="plan" placeholder="Если почувствую…, то я…">${U.escape(w.plan || '')}</textarea></div>
        </div>
        <button class="btn btn-sm btn-primary mt-3" data-save-woop>Сохранить WOOP</button>
      </div>`;
  }

  function urgesHTML(h) {
    const st = urgeStats(h);
    if (!st.total) return `<div class="text-center py-8"><div class="text-4xl emo">🏄</div><p class="text-sm text-muted mt-2 max-w-sm mx-auto">Когда накатит тяга, нажмите SOS. Здесь появятся ваши триггеры, опасные часы и то, насколько волна ослабевает.</p><button class="btn btn-primary mt-4" data-sos-here>Открыть SOS</button></div>`;
    const T = DATA().TRIGGERS;
    const trig = Object.entries(st.byTrigger).sort((a, b) => b[1] - a[1]);
    const tMax = Math.max(1, ...trig.map(t => t[1]));
    const hMax = Math.max(1, ...st.byHour);
    const peak = st.byHour.indexOf(Math.max(...st.byHour));
    return `
      <div class="grid grid-cols-3 gap-2">
        <div class="habit-stat"><div class="k">Эпизодов тяги</div><div class="v">${st.total}</div></div>
        <div class="habit-stat"><div class="k">Устояли</div><div class="v">${Math.round((st.resisted / st.total) * 100)}%</div></div>
        <div class="habit-stat"><div class="k">Волна слабеет на</div><div class="v">${st.avgDrop.toFixed(1).replace('.', ',')}</div><div class="text-[11px] text-muted">балла из 10</div></div>
      </div>
      <div class="grid md:grid-cols-2 gap-5 mt-5">
        <div><div class="eyebrow mb-2">Триггеры</div>${trig.length ? trig.map(([id, n]) => { const t = T.find(x => x.id === id) || { label: id, emoji: '❔' }; return `<div class="emo-row !grid-cols-[22px_110px_1fr_24px]"><span class="emo">${t.emoji}</span><span>${t.label}</span><div class="emo-bar"><span style="width:${(n / tMax) * 100}%; background: rgb(var(--hc))"></span></div><span class="metric text-right">${n}</span></div>`; }).join('') : '<div class="text-xs text-muted">Триггеры не отмечались.</div>'}</div>
        <div><div class="eyebrow mb-2">Время суток · пик около ${U.pad(peak)}:00</div>
          <div class="grid gap-[3px]" style="grid-template-columns: repeat(24, 1fr)">${st.byHour.map((n, i) => `<div title="${U.pad(i)}:00 · ${n}" class="h-8 rounded" style="background: rgb(var(--hc) / ${n ? 0.2 + 0.8 * (n / hMax) : 0.07})"></div>`).join('')}</div>
          <div class="flex justify-between text-[10px] text-muted mt-1"><span>00</span><span>06</span><span>12</span><span>18</span><span>23</span></div>
          <p class="text-xs text-muted mt-3 leading-relaxed">Поставьте на опасные часы план «если → то» или фокус-сессию — заранее, пока префронтальная кора не «уставшая».</p>
        </div>
      </div>
      <div class="eyebrow mt-5 mb-2">Последние эпизоды</div>
      <div class="space-y-1.5">${st.list.slice(-6).reverse().map(u => `<div class="flex items-center gap-3 text-sm"><span class="metric text-xs text-muted w-24 shrink-0">${new Date(u.ts).toLocaleDateString('ru-RU', { day: 'numeric', month: 'short' })} ${U.timeOf(u.ts)}</span><span>${u.before} → ${u.after != null ? u.after : '?'}</span><span class="${u.outcome === 'resisted' ? 'text-good' : 'text-bad'}">${u.outcome === 'resisted' ? '💪 устоял(а)' : 'срыв'}</span></div>`).join('')}</div>`;
  }

  function openDetail(h) {
    let tab = 'overview';
    const tabs = [['overview', 'Обзор'], ['tools', 'Инструменты']].concat(h.kind === 'quit' ? [['urges', 'Тяга']] : []).concat([['settings', 'Настройки']]);
    NF.ui.modal({
      title: h.name, icon: h.emoji, size: 'lg',
      body: `<div style="--hc: var(--nf-${h.color})">
        <div class="tabbar mb-5" data-tabs>${tabs.map(([k, l]) => `<button data-tab="${k}" aria-selected="${k === tab}">${l}</button>`).join('')}</div>
        <div data-pane></div></div>`,
      onMount(el, close) {
        const pane = U.$('[data-pane]', el);
        const show = k => {
          tab = k;
          U.$$('[data-tab]', el).forEach(b => b.setAttribute('aria-selected', String(b.dataset.tab === k)));
          if (k === 'overview') pane.innerHTML = overviewHTML(h);
          if (k === 'tools') pane.innerHTML = toolsHTML(h);
          if (k === 'urges') pane.innerHTML = urgesHTML(h);
          if (k === 'settings') {
            pane.innerHTML = `<div data-form>${formHTML(h, h.kind)}</div>
              <div class="flex flex-wrap gap-2 mt-6 pt-5 border-t border-ink/10">
                ${h.kind === 'quit' ? '' : `<button class="btn btn-sm" data-export-csv>${U.icon('download')}CSV истории</button>`}
                <button class="btn btn-sm" data-archive>${h.archived ? 'Вернуть из архива' : 'В архив'}</button>
                <button class="btn btn-sm btn-danger ml-auto" data-delete>${U.icon('trash')}Удалить навсегда</button>
              </div>`;
            bindForm(U.$('[data-form]', pane), close, h, h.kind);
          }
        };
        U.$('[data-tabs]', el).addEventListener('click', e => { const b = e.target.closest('[data-tab]'); if (b) show(b.dataset.tab); });
        pane.addEventListener('click', async e => {
          if (e.target.closest('[data-add-plan]')) {
            const i = U.$('[data-if]', pane), t = U.$('[data-then]', pane);
            if (!t.value.trim()) { t.focus(); return; }
            h.plans = (h.plans || []).concat({ id: U.uid('pl'), if: i.value.trim(), then: t.value.trim() });
            NF.store.save();
            show('tools');
          }
          const sg = e.target.closest('[data-sugg]');
          if (sg) { h.plans = (h.plans || []).concat(splitPlan(sg.dataset.sugg)); NF.store.save(); show('tools'); }
          const dp = e.target.closest('[data-del-plan]');
          if (dp) { h.plans = (h.plans || []).filter(p => p.id !== dp.dataset.delPlan); NF.store.save(); show('tools'); }
          if (e.target.closest('[data-save-woop]')) {
            const w = {};
            U.$$('[data-woop]', pane).forEach(t => { w[t.dataset.woop] = t.value.trim(); });
            h.woop = w;
            NF.store.save();
            if (w.wish && w.obstacle && w.plan) NF.game.unlock('woop');
            U.toast(w.wish && w.obstacle && w.plan ? 'WOOP сохранён. Желание будет напоминанием в SOS.' : 'Сохранено. Для полного WOOP заполните желание, препятствие и план.', { type: 'good', icon: '🎯' });
          }
          if (e.target.closest('[data-sos-here]')) { close(); openSOS(h.id); }
          if (e.target.closest('[data-archive]')) { h.archived = !h.archived; NF.store.save(); close(); render(); NF.bus.emit('habits:changed'); }
          if (e.target.closest('[data-export-csv]')) {
            const rows = doneKeys(h).map(k => `${k};${buildValue(h, k)}`);
            U.download(`${h.name.replace(/[\\/:*?"<>|]+/g, '_')}.csv`, 'date;value\n' + rows.join('\n'), 'text/csv;charset=utf-8');
          }
          if (e.target.closest('[data-delete]')) {
            const ok = await NF.ui.confirm({ title: 'Удалить привычку?', icon: '🗑️', ok: 'Удалить', danger: true, text: `Привычка «${U.escape(h.name)}» и вся её история будут удалены без возможности восстановления. Можно вместо этого отправить её в архив.` });
            if (!ok) return;
            H().list = H().list.filter(x => x.id !== h.id);
            delete H().logs[h.id];
            H().urges = H().urges.filter(u => u.habitId !== h.id);
            if (H().timer && H().timer.habitId === h.id) H().timer = null;
            NF.store.save();
            close();
            render();
            NF.bus.emit('habits:changed');
          }
        });
        pane.addEventListener('change', e => {
          const f = e.target.closest('[data-field]');
          if (f) { h[f.dataset.field] = f.value.trim(); NF.store.save(); }
        });
        show(tab);
      },
      onClose() { render(); }
    });
  }

  /* ---------- SOS: сёрфинг тяги ---------- */
  const GUIDE = [
    'Заметьте, где в теле живёт тяга: горло, грудь, руки?',
    'Не боритесь с ней — просто наблюдайте, как за волной.',
    'Дыхание: вдох 4 секунды, выдох 6 — длинный выдох тормозит возбуждение.',
    'Тяга — это сигнал мозга, а не приказ. Вы — наблюдатель.',
    'Отметьте силу тяги: она меняется, она не постоянна.',
    'Волна поднимается, достигает пика — и неизбежно спадает.',
    'Каждая неподкреплённая тяга ослабляет связь «сигнал → награда».',
    'Ещё немного. Волна уже уходит.'
  ];

  function openSOS(hid) {
    const quits = active().filter(h => h.kind === 'quit');
    if (!quits.length) {
      U.toast('Добавьте привычку, от которой хотите избавиться, — и SOS будет рядом в трудную минуту.', { icon: '🕊️' });
      NF.app.go('habits');
      return;
    }
    let h = byId(hid) && byId(hid).kind === 'quit' ? byId(hid) : quits[0];
    const st = { before: 7, triggers: new Set(), dur: 180, t0: 0, raf: 0, extra: 0, startTs: Date.now() };
    NF.ui.modal({
      title: 'SOS: сёрфинг тяги', icon: '🏄', size: 'lg',
      body: '<div data-sos></div>',
      onMount(el, close) {
        const box = U.$('[data-sos]', el);
        const step1 = () => {
          const q = quitStats(h);
          box.style.setProperty('--hc', `var(--nf-${h.color})`);
          box.innerHTML = `
            <div class="grid lg:grid-cols-5 gap-5">
              <div class="lg:col-span-3 space-y-5">
                ${quits.length > 1 ? `<div class="flex flex-wrap gap-1.5">${quits.map(x => `<button class="chip chip-btn chip-toggle" data-pick="${x.id}" aria-pressed="${x.id === h.id}"><span class="emo">${x.emoji}</span>${U.escape(x.name)}</button>`).join('')}</div>` : ''}
                <div><label class="nf-label">Сила тяги сейчас <span class="val" data-bv>${st.before} / 10</span></label><input type="range" class="nf-range" min="1" max="10" value="${st.before}" data-before></div>
                <div><div class="nf-label">Что её вызвало? <span class="text-muted font-normal">HALT — голод, злость, одиночество, усталость</span></div>
                  <div class="flex flex-wrap gap-1.5">${DATA().TRIGGERS.map(t => `<button class="chip chip-btn chip-toggle" data-trig="${t.id}" aria-pressed="${st.triggers.has(t.id)}"><span class="emo">${t.emoji}</span>${t.label}</button>`).join('')}</div></div>
                <div class="flex flex-wrap items-center gap-2"><span class="text-xs text-muted">Волна:</span><div class="seg" data-durs>${[180, 300, 600].map(s => `<button data-dur="${s}" aria-pressed="${st.dur === s}">${s / 60} мин</button>`).join('')}</div></div>
                <button class="btn btn-primary btn-lg w-full" data-go>🏄 Начать сёрфинг</button>
              </div>
              <div class="lg:col-span-2 space-y-3">
                <div class="habit-stat"><div class="k">${h.emoji} ${U.escape(h.name)} · без срыва</div><div class="v">${fmtSpan(q.streakMs)}</div>${q.money >= 1 ? `<div class="text-[11px] text-muted mt-0.5">сэкономлено ${moneyOf(h, q.money)}</div>` : ''}</div>
                ${h.why || (h.woop && h.woop.wish) ? `<div class="callout callout-accent text-sm"><b>Зачем мне это:</b> ${U.escape(h.why || h.woop.wish)}</div>` : '<div class="callout text-xs text-muted">Добавьте «зачем мне это» в настройках привычки — в трудную минуту это помогает.</div>'}
                ${(h.plans || []).length ? `<div class="space-y-1.5">${h.plans.slice(0, 3).map(p => `<div class="plan-row text-xs"><span>➡️</span><div><b>Если</b> ${U.escape(p.if || '…')}, <b>то</b> ${U.escape(p.then)}</div></div>`).join('')}</div>` : ''}
              </div>
            </div>`;
          const range = U.$('[data-before]', box);
          U.paintRange(range);
          range.addEventListener('input', () => { st.before = +range.value; U.paintRange(range); U.$('[data-bv]', box).textContent = `${st.before} / 10`; });
          box.onclick = e => {
            const p = e.target.closest('[data-pick]'); if (p) { h = byId(p.dataset.pick); step1(); return; }
            const t = e.target.closest('[data-trig]'); if (t) { if (st.triggers.has(t.dataset.trig)) st.triggers.delete(t.dataset.trig); else st.triggers.add(t.dataset.trig); t.setAttribute('aria-pressed', String(st.triggers.has(t.dataset.trig))); }
            const d = e.target.closest('[data-dur]'); if (d) { st.dur = +d.dataset.dur; U.$$('[data-dur]', box).forEach(b => b.setAttribute('aria-pressed', String(b === d))); }
            if (e.target.closest('[data-go]')) step2();
          };
        };
        const step2 = () => {
          st.t0 = performance.now();
          st.extra = 0;
          box.innerHTML = `
            <div class="urge-stage">
              <svg viewBox="0 0 600 210" preserveAspectRatio="none" aria-hidden="true">
                <path data-w2 style="fill: rgb(var(--hc) / .28)"/><path data-w1 style="fill: rgb(var(--hc) / .6); stroke: rgb(var(--hc)); stroke-width: 2"/>
              </svg>
              <div class="urge-center"><div class="metric text-5xl font-bold glow-text" data-left>00:00</div><div class="font-display font-bold mt-3 max-w-md" data-guide>${GUIDE[0]}</div><div class="text-sm text-muted mt-2" data-breath>вдох…</div></div>
            </div>
            <div class="flex flex-wrap gap-2 mt-4"><button class="btn" data-extend>+2 минуты</button><button class="btn btn-primary ml-auto" data-done>Волна спала — дальше</button></div>`;
          const w1 = U.$('[data-w1]', box), w2 = U.$('[data-w2]', box);
          const left = U.$('[data-left]', box), guide = U.$('[data-guide]', box), breath = U.$('[data-breath]', box);
          let lastG = 0;
          const wave = (t, amp, phase, speed) => {
            let d = 'M0,210 ';
            for (let x = 0; x <= 600; x += 12) {
              const y = 150 - amp * (55 + 32 * Math.sin(x / 70 + t * speed + phase) + 16 * Math.sin(x / 27 - t * speed * 1.6 + phase));
              d += `L${x},${y.toFixed(1)} `;
            }
            return d + 'L600,210 Z';
          };
          const frame = now => {
            const el2 = (now - st.t0) / 1000;
            const total = st.dur + st.extra;
            const p = Math.min(1, el2 / total);
            const amp = Math.pow(p < 0.4 ? p / 0.4 : 1 - (p - 0.4) / 0.6, 1.2) * 0.85 + 0.12;
            w1.setAttribute('d', wave(el2, amp, 0, 0.9));
            w2.setAttribute('d', wave(el2, amp * 0.8, 2, 0.6));
            left.textContent = U.fmtDur(Math.max(0, total - el2));
            const gi = Math.min(GUIDE.length - 1, Math.floor(el2 / Math.max(10, total / GUIDE.length)));
            if (gi !== lastG) { lastG = gi; guide.textContent = GUIDE[gi]; }
            breath.textContent = el2 % 10 < 4 ? `вдох… ${Math.ceil(4 - (el2 % 10))}` : `выдох… ${Math.ceil(10 - (el2 % 10))}`;
            if (p >= 1) { step3(); return; }
            st.raf = requestAnimationFrame(frame);
          };
          st.raf = requestAnimationFrame(frame);
          box.onclick = e => {
            if (e.target.closest('[data-extend]')) st.extra += 120;
            if (e.target.closest('[data-done]')) step3();
          };
        };
        const step3 = () => {
          cancelAnimationFrame(st.raf);
          const elapsed = st.t0 ? Math.round((performance.now() - st.t0) / 1000) : 0;
          const after = Math.max(0, st.before - 3);
          box.innerHTML = `
            <div class="text-center"><div class="text-5xl emo">🌊</div><div class="font-display font-bold text-xl mt-2">Волна прошла</div>
              <p class="text-sm text-muted mt-2 max-w-lg mx-auto leading-relaxed">Тяга — это предсказание мозга о награде. Когда оно не подкрепляется, связь «сигнал → награда» постепенно угасает. Вы только что тренировали префронтальный контроль.</p></div>
            <div class="mt-5 max-w-md mx-auto"><label class="nf-label">Тяга сейчас <span class="val" data-av>${after} / 10</span></label><input type="range" class="nf-range" min="0" max="10" value="${after}" data-after></div>
            <div class="grid sm:grid-cols-2 gap-2 mt-6 max-w-md mx-auto"><button class="btn btn-primary btn-lg" data-out="resisted">💪 Я удержался(ась)</button><button class="btn btn-lg" data-out="slipped">Не получилось</button></div>`;
          const r = U.$('[data-after]', box);
          U.paintRange(r);
          r.addEventListener('input', () => { U.paintRange(r); U.$('[data-av]', box).textContent = `${r.value} / 10`; });
          box.onclick = e => {
            const o = e.target.closest('[data-out]');
            if (!o) return;
            H().urges.push({ id: U.uid('urge'), habitId: h.id, ts: st.startTs, before: st.before, after: +r.value, triggers: [...st.triggers], outcome: o.dataset.out, dur: elapsed });
            H().urges = H().urges.slice(-500);
            NF.store.save();
            close();
            if (o.dataset.out === 'resisted') {
              NF.game.unlock('urge_win');
              NF.game.confetti(50);
              U.toast(`Волна ослабла с ${st.before} до ${r.value}. Запишите в дневник, что помогло, — это укрепит стратегию.`, { title: '💪 Вы сильнее тяги', type: 'good', timeout: 8000, action: { label: '🎙 В дневник', onClick: () => NF.app.go('journal') } });
            } else {
              logRelapse(h, Date.now());
            }
            render();
            NF.bus.emit('habits:changed');
          };
        };
        step1();
      },
      onClose() { cancelAnimationFrame(st.raf); }
    });
  }

  /* ---------- Демо и практики NeuroFlow ---------- */
  function addAuto() {
    let n = 0;
    DATA().BUILD.filter(p => p.auto).forEach(p => {
      if (H().list.some(h => h.auto === p.auto && !h.archived)) return;
      H().list.push({ id: U.uid('hab'), kind: 'build', name: p.name, emoji: p.emoji, color: p.color, unit: p.unit, goal: p.goal, unitName: p.unitName || '', auto: p.auto, created: Date.now(), archived: false, plans: [], preset: p.name, hint: p.why });
      n++;
    });
    NF.store.save();
    render();
    NF.bus.emit('habits:changed');
    if (n) NF.game.unlock('habit_first');
    U.toast(n ? `Подключено ${n} ${U.plural(n, 'практика', 'практики', 'практик')}: фокус, дневник, дыхание, карточки и тренировки мозга теперь отмечаются сами.` : 'Практики NeuroFlow уже подключены.', { icon: '🧠', type: 'good' });
  }

  function addDemo() {
    const today = new Date(); today.setHours(12, 0, 0, 0);
    const y0 = new Date(today.getFullYear(), 0, 1, 12);
    const rnd = (a, b) => a + Math.random() * (b - a);
    const mk = (name, emoji, color, unit, goal, fromDate, prob, minV, maxV) => {
      const h = { id: U.uid('hab'), kind: 'build', name, emoji, color, unit, goal, unitName: '', created: fromDate.getTime(), archived: false, plans: [], demo: true };
      const L = {};
      for (let d = new Date(fromDate); d <= today; d = addDays(d, 1)) {
        const weekend = d.getDay() === 0 || d.getDay() === 6;
        if (Math.random() < prob * (weekend ? 0.75 : 1)) L[keyOf(d)] = unit === 'check' ? 1 : Math.round(rnd(minV, maxV));
      }
      H().logs[h.id] = L;
      return h;
    };
    const list = [
      mk('Программирование', '💻', 'h1', 'min', 60, y0, 0.62, 15, 170),
      mk('Фортепиано', '🎹', 'h3', 'min', 30, new Date(today.getFullYear(), 3, 1, 12), 0.66, 10, 60),
      mk('Японский язык', '🗣️', 'h2', 'min', 20, new Date(today.getFullYear(), 5, 1, 12), 0.6, 10, 45),
      mk('Рисование', '🎨', 'h4', 'min', 20, new Date(today.getFullYear(), 6, 15, 12), 0.8, 10, 50),
      { id: U.uid('hab'), kind: 'build', name: 'Бег', emoji: '🏃', color: 'h6', unit: 'min', goal: 30, unitName: '', created: Date.now(), archived: false, plans: [], demo: true }
    ];
    const quitAt = addDays(today, -41).getTime() - 3 * 3600e3;
    list.push({
      id: U.uid('hab'), kind: 'quit', name: 'Курение', emoji: '🚬', color: 'h6', quitAt, relapses: [addDays(today, -27).getTime()],
      costPerDay: 250, currency: '₽', unitsPerDay: 15, unitName: 'сигарет', minPerUnit: 6, timeline: 'smoking', preset: 'smoking',
      why: 'Хочу дышать свободно, бегать без одышки и не зависеть от перекуров.', created: quitAt, archived: false, demo: true,
      plans: DATA().QUIT[0].ifthen.map(splitPlan)
    });
    H().list.push(...list);
    NF.store.save();
    render();
    NF.bus.emit('habits:changed');
    U.toast('Добавлены демо-привычки с историей за год. Убрать их можно одной кнопкой «Убрать демо».', { title: '✨ Демо-год', icon: '✨' });
  }

  function clearDemo() {
    const ids = H().list.filter(h => h.demo).map(h => h.id);
    H().list = H().list.filter(h => !h.demo);
    ids.forEach(id => { delete H().logs[id]; });
    H().urges = H().urges.filter(u => !ids.includes(u.habitId));
    if (H().timer && ids.includes(H().timer.habitId)) H().timer = null;
    NF.store.save();
    render();
    NF.bus.emit('habits:changed');
  }

  /* ---------- Уведомления и вехи ---------- */
  function checkMilestones() {
    active().filter(h => h.kind === 'quit').forEach(h => {
      const tl = DATA().TIMELINES[h.timeline || 'generic'] || [];
      const hours = quitStats(h).streakMs / 3.6e6;
      h.notified = h.notified || {};
      tl.forEach((it, i) => {
        if (hours >= it.h && !h.notified[i]) {
          h.notified[i] = 1;
          NF.store.save();
          if (hours - it.h < 24) {
            NF.game.notify.push(`ms-${h.id}-${i}`, `${h.emoji} ${h.name}: ${fmtSpan(it.h * 3.6e6)} свободы`, it.t + (it.src ? ` (${it.src})` : ''), { view: 'habits', type: 'good', icon: '🎉' });
            if (it.h >= 24 * 7) NF.game.unlock('quit_week');
          }
        }
      });
      if (hours >= 24 * 7) NF.game.unlock('quit_week');
    });
  }

  /* ---------- Публичное API ---------- */
  const habits = {
    openAdd, openSOS, openDetail: id => { const h = byId(id); if (h) openDetail(h); },
    streak, todayFrac, quitStats, subLabel, fmtMin,
    active,
    /** Действие «Сегодня» (используется и на пульте). */
    todayAction(id, anchor) {
      const h = byId(id);
      if (!h) return;
      if (h.kind === 'quit') quitPopover(h, anchor);
      else if (H().timer && H().timer.habitId === h.id && anchor.dataset.act === 'today') stopTimer();
      else logPopover(h, anchor, U.todayKey());
    },
    /** Трекер месяца: доля выполнения за день (1 — сделано, 0 — нет), null — привычки в этот день ещё не было. */
    dayState(id, key) {
      const h = byId(id);
      if (!h) return null;
      const day = parseKey(key).getTime();
      if (h.kind === 'quit') return day < dayStart(h.quitAt) ? null : (isDone(h, key) ? 1 : 0);
      const v = buildValue(h, key);
      // отметки задним числом (до даты создания) тоже показываем, а пустые дни до создания — нет
      if (h.created && day < dayStart(h.created) && !v) return null;
      return h.unit === 'check' ? (v > 0 ? 1 : 0) : Math.min(1, v / (h.goal || 1));
    },
    /** Трекер месяца: касание клетки. Галочку ставим или снимаем сразу, для количества, минут и отказа — привычное окошко. */
    dayAction(id, key, anchor) {
      const h = byId(id);
      if (!h || key > U.todayKey()) return;
      if (h.kind === 'quit') quitPopover(h, anchor, key);
      else if (h.unit === 'check' && !h.auto) setValue(h, key, buildValue(h, key) ? 0 : 1);
      else logPopover(h, anchor, key);
    },
    events() {
      const m = NF.bio && NF.bio.model;
      if (!m) return [];
      const pending = active().filter(h => h.kind !== 'quit' && !h.auto && todayFrac(h) < 1);
      return pending.length ? [{ id: 'habits-evening', t: m.bed - 2.5, window: 1, view: 'habits', icon: '🌱', title: '🌱 Привычки дня', body: `Ещё не отмечено: ${pending.slice(0, 3).map(h => h.name).join(', ')}${pending.length > 3 ? '…' : ''}. Хватит и мини-версии на 2 минуты.` }] : [];
    },

    init() {
      const view = U.byId('view-habits');
      view.addEventListener('click', e => {
        const btn = e.target.closest('[data-act]');
        const cell = e.target.closest('[data-day]');
        const card = e.target.closest('[data-hid]');
        if (btn) {
          const act = btn.dataset.act;
          const h = card ? byId(card.dataset.hid) : null;
          if (act === 'add') openAdd(btn.dataset.kind || (H().filter === 'quit' ? 'quit' : 'build'));
          else if (act === 'auto') addAuto();
          else if (act === 'demo') addDemo();
          else if (act === 'demo-clear') clearDemo();
          else if (act === 'sos-open') openSOS();
          else if (act === 'restore') { const x = byId(btn.dataset.id); if (x) { x.archived = false; NF.store.save(); render(); } }
          else if (h && act === 'detail') openDetail(h);
          else if (h && act === 'today') habits.todayAction(h.id, btn);
          return;
        }
        if (cell && card) {
          const h = byId(card.dataset.hid);
          if (!h || cell.classList.contains('hm-f')) return;
          if (h.kind === 'quit') quitPopover(h, cell, cell.dataset.day);
          else logPopover(h, cell, cell.dataset.day);
        }
      });
      U.byId('habit-filter').addEventListener('click', e => {
        const b = e.target.closest('[data-filter]');
        if (!b) return;
        H().filter = b.dataset.filter;
        NF.store.save();
        render();
      });
      U.byId('habit-year-prev').addEventListener('click', () => { year--; render(); });
      U.byId('habit-year-next').addEventListener('click', () => { if (year < new Date().getFullYear()) { year++; render(); } });
      U.byId('sos-btn').addEventListener('click', () => openSOS());
      NF.bus.on('activity:changed', () => { if (NF.app.current === 'habits') render(); });
      NF.bus.on('tick:minute', () => {
        checkMilestones();
        if (NF.app.current === 'habits') { const t = new Date(); if (t.getHours() === 0 && t.getMinutes() === 0) year = t.getFullYear(); render(); }
        else updateSOS();
      });
      updateSOS();
      setTimeout(checkMilestones, 5000);
      if (H().timer) tickTimer();
    },

    onShow() { render(); }
  };

  NF.habits = habits;
})(window.NF);
