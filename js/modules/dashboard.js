/* ==========================================================================
   NeuroFlow · modules/dashboard.js
   Командный центр: текущая фаза дня, энергия, отметка самочувствия,
   ближайшие окна дня, сонная консолидация, достижения и быстрый доступ к модулям.
   ========================================================================== */
(function (NF) {
  'use strict';

  const U = NF.utils;
  const S = () => NF.store.s;

  const MODULES = [
    ['bio', 'activity', '01', 'Сон и энергия', 'График сна, кофеин и личная кривая'],
    ['telemetry', 'zap', '02', 'Телеметрия', 'PVT-тест и клавиатурный почерк'],
    ['focus', 'timer', '03', 'Фокус', 'Bio-Pomodoro, BLACKOUT, нейро-аудио'],
    ['notebook', 'book', '04', 'Neuro-Notebook', 'Конспект, карточки, подкаст'],
    ['feynman', 'bulb', '05', 'Фейнман', 'Индекс понимания и ученик'],
    ['mindmap', 'network', '06', 'Mind Maps', 'Граф понятий и заметки'],
    ['recovery', 'wind', '07', 'Восстановление', 'Дыхание, свет, протоколы'],
    ['habits', 'calendar-check', '08', 'Привычки', 'Карты года, свобода от зависимостей, SOS'],
    ['journal', 'mic', '09', 'Голосовой дневник', 'Запись, расшифровка, эмоции, искажения'],
    ['games', 'puzzle', '10', 'Тренажёр мозга', 'N-back, цифры, Корси, Струп, реакция']
  ];

  let chart = null;
  let factIdx = Math.floor(Math.random() * 100);

  function greeting() {
    const h = new Date().getHours();
    if (h >= 5 && h < 12) return 'Доброе утро';
    if (h >= 12 && h < 17) return 'Добрый день';
    if (h >= 17 && h < 23) return 'Добрый вечер';
    return 'Доброй ночи';
  }

  function actionsFor(phaseId) {
    const A = {
      focus: `<button class="btn btn-primary" data-nav="focus">${U.icon('play')}Фокус-сессия</button>`,
      breath: `<button class="btn" data-nav="recovery">${U.icon('wind')}Физиологический вздох</button>`,
      sleep: `<button class="btn" data-nav="bio">${U.icon('moon')}Сон и энергия</button>`,
      pvt: `<button class="btn" data-nav="telemetry">${U.icon('target')}Проверить бдительность</button>`,
      review: `<button class="btn btn-primary" data-dash="review">${U.icon('layers')}Пред-сонное повторение</button>`,
      night: `<button class="btn" data-dash="night">${U.icon('moon')}Bio-Night</button>`,
      learn: `<button class="btn" data-nav="notebook">${U.icon('book')}Neuro-Notebook</button>`
    };
    switch (phaseId) {
      case 'peak': case 'peak2': case 'rise': return [A.focus, A.learn, A.pvt];
      case 'dip': case 'fall': return [A.breath, A.sleep, A.pvt];
      case 'wake': return [A.pvt, A.sleep, A.breath];
      case 'nap': return [A.sleep];
      case 'dlmo': case 'wmz': return [A.review, A.night, A.learn];
      case 'sleep': return [A.review, A.night];
      default: return [A.focus, A.pvt];
    }
  }

  function buildChart() {
    if (chart || !U.hasChart() || !U.byId('dash-chart')) return;
    chart = new Chart(U.byId('dash-chart'), {
      type: 'line',
      data: { datasets: [{ label: 'Энергия', data: [], borderWidth: 2.5, tension: 0.35, pointRadius: 0, fill: 'origin' }] },
      options: {
        responsive: true, maintainAspectRatio: false, parsing: false, normalized: true, animation: { duration: 500 },
        interaction: { mode: 'index', intersect: false },
        scales: {
          x: { type: 'linear', afterBuildTicks: ax => { const out = []; for (let v = Math.ceil(ax.min); v <= ax.max; v++) if (v % 3 === 0) out.push({ value: v }); ax.ticks = out; }, ticks: { callback: v => U.fmtClock(v), maxRotation: 0 }, grid: { display: false }, border: { display: false } },
          y: { min: 0, max: 100, display: false }
        },
        plugins: {
          legend: { display: false },
          nfBands: { full: false },
          tooltip: { callbacks: { title: i => (i.length ? U.fmtClock(i[0].parsed.x) : ''), label: i => ` Энергия: ${Math.round(i.parsed.y)}%` } }
        }
      },
      plugins: [NF.bio.bandsPlugin]
    });
    applyColors();
  }

  function applyColors() {
    if (!chart) return;
    chart.options.scales.x.ticks.color = U.color('muted', 0.9);
    const tt = chart.options.plugins.tooltip;
    tt.backgroundColor = U.color('bg1', 0.96); tt.titleColor = U.color('ink'); tt.bodyColor = U.color('ink', 0.9); tt.borderColor = U.color('ink', 0.15); tt.borderWidth = 1;
    const d = chart.data.datasets[0];
    d.borderColor = U.color('accent');
    d.backgroundColor = c => {
      const a = c.chart.chartArea;
      if (!a) return U.color('accent', 0.15);
      const g = c.chart.ctx.createLinearGradient(0, a.top, 0, a.bottom);
      g.addColorStop(0, U.color('accent', 0.35));
      g.addColorStop(1, U.color('accent', 0));
      return g;
    };
  }

  function updateChart() {
    const m = NF.bio.model;
    if (!chart || !m) return;
    chart.options.scales.x.min = m.wake;
    chart.options.scales.x.max = m.wake + 24;
    chart.data.datasets[0].data = m.pts.map(q => ({ x: q.t, y: q.E }));
    chart.update('none');
  }

  function render() {
    const m = NF.bio.model;
    if (!m) return;
    const now = new Date();
    U.setText('dash-date', now.toLocaleDateString('ru-RU', { weekday: 'long', day: 'numeric', month: 'long' }));
    U.setText('dash-greeting', greeting());
    const ph = NF.bio.phaseNow();
    U.byId('dash-phase-text').innerHTML = `<b class="text-ink">${ph.name}.</b> ${ph.desc}`;
    U.byId('dash-actions').innerHTML = actionsFor(ph.id).join('');
    U.setText('dash-phase-chip', ph.name);

    const e = NF.bio.energyNow();
    U.setText('dash-energy', e == null ? 'zZ' : Math.round(e));
    U.setRing(U.byId('dash-gauge'), e == null ? 0.02 : e / 100);
    const f = NF.telemetry.fatigue();
    U.setText('dash-fatigue', f.value);
    const t = NF.bio.nowOnTimeline();
    const sv = NF.bio.sAt(t);
    U.setText('dash-s', sv == null ? '—' : Math.round(sv * 100) + '%');
    const caf = NF.bio.cafAt(t);
    U.setText('dash-caf', caf == null ? '—' : Math.round(caf) + ' мг');

    U.setText('dash-personal', NF.bio.personalStatus());
    const w = m.windows;
    const next = [
      w.peak1 && ['🚀', 'Пик бдительности', w.peak1.start, w.peak1.end],
      w.dip && ['📉', 'Послеобеденный спад', w.dip.t - 0.75, w.dip.t + 0.75],
      w.peak2 && ['🌤️', 'Второе дыхание', w.peak2.start, w.peak2.end],
      m.drinks.length && ['☕', 'Последний кофеин', m.cafCutoff, null],
      ['🌙', 'Вечерний режим', m.dlmo, null],
      ['🧠', 'Повтор карточек', m.review, null],
      ['😴', 'Отбой', m.bed, null]
    ].filter(Boolean).filter(([, , s, e]) => (e != null ? e : s) > t).slice(0, 4);
    U.byId('dash-next').innerHTML = next.length
      ? next.map(([ic, name, s, e]) => `<div class="flex items-center gap-3 text-sm"><span class="metric text-xs text-muted w-11 shrink-0">${U.fmtClock(Math.max(s, t))}</span><span class="emo">${ic}</span><span class="truncate flex-1">${name}</span>${e != null ? `<span class="metric text-xs text-muted">до ${U.fmtClock(e)}</span>` : ''}</div>`).join('')
      : '<div class="text-xs text-muted">На сегодня всё — хорошего сна.</div>';

    const r = NF.notebook.reviewInfo();
    U.setText('dash-review-time', r.time);
    U.setText('dash-review-countdown', r.text);
    U.byId('dash-sleep-panel').classList.toggle('open', r.open);
    U.setText('dash-cards-due', `${r.due} к повторению · ${r.total} всего`);

    U.setText('dash-streak', NF.game.displayStreak());
    const got = S().game.achievements;
    const all = NF.content.ACHIEVEMENTS;
    const opened = all.filter(a => got[a.id]);
    U.setText('dash-ach-count', opened.length);
    U.setText('dash-ach-total', `из ${all.length} открыто`);
    U.byId('dash-ach-bar').style.width = ((opened.length / all.length) * 100).toFixed(1) + '%';
    const ach = opened.sort((a, b) => got[b.id] - got[a.id]).slice(0, 4);
    U.byId('dash-badges').innerHTML = ach.length
      ? ach.map(a => `<span class="chip chip-accent"><span class="emo">${a.icon}</span>${U.escape(a.name)}</span>`).join('')
      : '<span class="text-xs text-muted">Пока пусто — начните с отметки самочувствия 🙂 или теста реакции 🎯</span>';
    updateChart();
    renderHabits();
    renderJournal();
    renderActivity();
  }

  /* ---------- Привычки сегодня ---------- */
  function renderHabits() {
    const box = U.byId('dash-habits');
    if (!box || !NF.habits) return;
    const list = NF.habits.active().slice(0, 6);
    if (!list.length) {
      box.innerHTML = '<div class="text-sm text-muted leading-relaxed">Привычек пока нет. <button class="text-accent font-semibold" data-nav="habits">Создайте первую</button> — или подключите практики NeuroFlow: фокус, дыхание и дневник отмечаются сами.</div>';
      return;
    }
    box.innerHTML = list.map(h => {
      const frac = NF.habits.todayFrac(h);
      const st = NF.habits.streak(h);
      const label = h.kind === 'quit' ? (frac >= 1 ? 'Свободен' : 'Срыв') : frac >= 1 ? 'Готово' : 'Сегодня';
      return `<div class="flex items-center gap-3" style="--hc: var(--nf-${h.color})">
        <span class="habit-ico !w-9 !h-9 !text-lg !rounded-xl emo">${h.emoji}</span>
        <div class="flex-1 min-w-0"><div class="font-semibold text-sm truncate">${U.escape(h.name)}</div><div class="text-[11px] text-muted truncate">${U.escape(NF.habits.subLabel(h))}</div></div>
        <button class="today-btn !h-8 ${frac >= 1 ? 'done' : ''}" data-act="today" data-dash-today="${h.id}">${NF.ui.ring(frac)}<span>${label}</span></button>
        <span class="streak-pill !h-8 ${st > 0 ? 'on' : ''}">${U.icon('flame')}${st}</span>
      </div>`;
    }).join('');
  }

  /* ---------- Голосовой дневник ---------- */
  function renderJournal() {
    const box = U.byId('dash-journal-last');
    if (!box || !NF.journal) return;
    const last = NF.journal.lastEntry();
    const MOODS = NF.lexicon.MOODS;
    if (!last) {
      box.innerHTML = '<div class="font-semibold">Как прошёл день?</div><div class="text-xs text-muted mt-1 leading-relaxed">Нажмите на микрофон и расскажите голосом — NeuroFlow расшифрует запись и покажет эмоции и искажения мышления.</div>';
    } else {
      const M = MOODS.find(m => m.v === last.mood);
      const first = ((last.text || '').split(/(?<=[.!?…])\s+/)[0] || 'Аудиозапись').slice(0, 120);
      const n = NF.store.s.journal.entries.length;
      box.innerHTML = `<div class="text-xs text-muted">${new Date(last.ts).toLocaleDateString('ru-RU', { day: 'numeric', month: 'short' })}, ${U.timeOf(last.ts)} ${M ? `<span class="emo">${M.emoji}</span>` : ''}</div>
        <div class="font-semibold text-sm mt-1 line-clamp-2">${U.escape(first)}</div>
        <div class="text-[11px] text-muted mt-1">Серия записей: 🔥 ${NF.journal.streak()} · всего ${n}</div>`;
    }
    const days = [];
    for (let i = 6; i >= 0; i--) {
      const d = new Date(); d.setDate(d.getDate() - i);
      const k = U.todayKey(d);
      const es = NF.store.s.journal.entries.filter(e => U.todayKey(new Date(e.ts)) === k);
      const ms = es.filter(e => e.mood).map(e => e.mood);
      const M = ms.length ? MOODS[Math.round(U.avg(ms)) - 1] : null;
      days.push(`<div class="flex flex-col items-center gap-0.5 w-9" title="${d.toLocaleDateString('ru-RU', { day: 'numeric', month: 'short' })}${es.length ? ` · ${es.length} зап.` : ''}"><span class="text-lg emo ${es.length ? '' : 'opacity-30'}">${M ? M.emoji : es.length ? '📝' : '·'}</span><span class="text-[10px] text-muted">${d.toLocaleDateString('ru-RU', { weekday: 'short' })}</span></div>`);
    }
    U.byId('dash-journal-week').innerHTML = '<span class="text-[11px] text-muted mr-1">Неделя:</span>' + days.join('');
  }

  /* ---------- Нейро-активность за год ---------- */
  function renderActivity() {
    const wrap = U.byId('dash-activity');
    if (!wrap) return;
    const act = NF.store.s.activity || {};
    const yr = new Date().getFullYear();
    const score = a => (a.focus || 0) / 25 + (a.journal || 0) + (a.breath || 0) + (a.cards || 0) / 10 + (a.pvt || 0) + (a.habits || 0) * 0.5 + (a.checkin || 0) * 0.25 + (a.games || 0) + (a.tracker || 0) * 0.25;
    let activeDays = 0;
    Object.keys(act).forEach(k => { if (k.startsWith(yr + '-') && score(act[k]) > 0) activeDays++; });
    U.setText('dash-activity-sum', `${activeDays} ${U.plural(activeDays, 'активный день', 'активных дня', 'активных дней')} в ${yr}`);
    const NAMES = { focus: ['фокус', ' мин'], breath: ['дыхание', ''], cards: ['карточки', ''], pvt: ['PVT', ''], journal: ['дневник', ''], habits: ['привычки', ''], checkin: ['отметки', ''], games: ['тренажёр', ''], tracker: ['трекер', ''] };
    wrap.innerHTML = NF.ui.heatmap({
      year: yr,
      levelOf: k => { const a = act[k]; if (!a) return 'hm-0'; const s = score(a); return s <= 0 ? 'hm-0' : s <= 1 ? 'hm-1' : s <= 2.5 ? 'hm-2' : s <= 5 ? 'hm-3' : 'hm-4'; },
      titleOf: (k, d, future) => {
        const ds = d.toLocaleDateString('ru-RU', { day: 'numeric', month: 'short' });
        const a = act[k];
        if (future || !a) return ds;
        return ds + ' · ' + Object.entries(NAMES).filter(([key]) => a[key]).map(([key, [n, u]]) => `${n} ${a[key]}${u}`).join(' · ');
      }
    });
    NF.ui.scrollHeatToToday(wrap);
  }

  function rotateFact() {
    const el = U.byId('dash-fact');
    if (!el) return;
    el.classList.add('out');
    setTimeout(() => {
      const F = NF.content.FACTS;
      el.textContent = F[factIdx++ % F.length];
      el.classList.remove('out');
    }, 450);
  }

  const dashboard = {
    init() {
      U.byId('dash-modules').innerHTML = MODULES.map(([v, ic, num, t, d]) => `
        <button class="module-tile" data-nav="${v}"><span class="num">${num}</span>${U.icon(ic)}<span class="t">${t}</span><span class="d">${d}</span></button>`).join('');
      U.byId('dash-modules').className = 'grid sm:grid-cols-2 lg:grid-cols-3 gap-3';
      U.byId('dash-checkin').innerHTML = NF.bio.checkinButtons();
      U.byId('dash-checkin').addEventListener('click', e => {
        const b = e.target.closest('[data-checkin]');
        if (b) NF.bio.checkin(+b.dataset.checkin);
      });
      U.byId('dash-review-btn').addEventListener('click', () => NF.notebook.startBedtime());
      U.byId('dash-mic').addEventListener('click', () => NF.journal.quickRecord());
      U.byId('dash-habits').addEventListener('click', e => {
        const b = e.target.closest('[data-dash-today]');
        if (b) NF.habits.todayAction(b.dataset.dashToday, b);
      });
      U.byId('dash-actions').addEventListener('click', e => {
        const b = e.target.closest('[data-dash]');
        if (!b) return;
        if (b.dataset.dash === 'review') NF.notebook.startBedtime();
        if (b.dataset.dash === 'night') NF.recovery.setMode('night');
      });
      ['bio:updated', 'checkin:changed', 'game:changed', 'telemetry:updated', 'cards:changed', 'habits:changed', 'journal:changed', 'activity:changed'].forEach(ev => NF.bus.on(ev, () => { if (NF.app.current === 'dashboard') render(); }));
      NF.bus.on('theme:changed', () => { applyColors(); if (chart) chart.update('none'); });
      rotateFact();
      setInterval(() => { if (NF.app.current === 'dashboard' && !document.hidden) rotateFact(); }, 12000);
    },
    onShow() { buildChart(); render(); }
  };

  NF.dashboard = dashboard;
})(window.NF);
