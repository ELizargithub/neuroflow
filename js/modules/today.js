/* ==========================================================================
   NeuroFlow · modules/today.js
   «Сегодня» — главный экран на телефоне: несколько коротких дел на 1–3 минуты
   и привычки дня. Задание засчитывается по журналу активности (store.logActivity):
   его отмечают сами модули, отмечать вручную ничего не нужно. Подсказки «когда
   лучше» берутся из вашей кривой энергии.
   ========================================================================== */
(function (NF) {
  'use strict';

  const U = NF.utils;
  const S = () => NF.store.s;
  const act = () => S().activity[U.todayKey()] || {};
  const val = v => (typeof v === 'function' ? v() : v);
  const game = () => NF.games.GAMES[NF.games.todayGame()];

  // min — сколько минут занимает задание (для «осталось примерно…»)
  const TASKS = [
    {
      id: 'checkin', icon: '🙂', min: 0.1, time: '5 сек',
      title: 'Как вы сейчас?',
      why: 'Отметки самочувствия подстраивают кривую энергии под вас.'
    },
    {
      id: 'tracker', icon: '📒', min: 0.2, time: '10 сек',
      title: 'Сон и настроение',
      why: 'Две отметки в день — и в трекере месяца видно, как сон влияет на настроение.',
      done: () => NF.month.filled(U.todayKey()),
      runLabel: 'Месяц',
      run: () => NF.app.go('month')
    },
    {
      id: 'games', icon: '🧩', min: 2, time: '≈ 2 мин',
      title: () => 'Тренировка: ' + game().name,
      why: () => game().skill + '.',
      run: () => NF.games.open(NF.games.todayGame())
    },
    {
      id: 'breath', icon: '🌬️', min: 1, time: '1 мин',
      title: 'Физиологический вздох',
      why: 'Двойной вдох и долгий выдох быстро снижают напряжение.',
      run: () => { NF.app.go('recovery'); NF.recovery.startBreath(); }
    },
    {
      id: 'pvt', icon: '🎯', min: 1.5, time: '1–2 мин',
      title: 'Тест бдительности',
      why: 'Время реакции честно показывает усталость и уточняет вашу кривую.',
      run: () => { NF.app.go('telemetry'); setTimeout(() => { const a = U.byId('pvt-arena'); if (a) a.scrollIntoView({ behavior: 'smooth', block: 'center' }); }, 400); }
    },
    {
      id: 'cards', icon: '🗂️', min: 3, time: '2–3 мин',
      title: 'Повторить карточки',
      why: 'Интервальное повторение закрепляет выученное надолго.',
      show: () => NF.notebook.reviewInfo().total > 0,
      run: () => NF.notebook.startBedtime()
    },
    {
      id: 'journal', icon: '🎙️', min: 1, time: '1 мин',
      title: 'Запись в дневник',
      why: 'Назвать чувства словами — уже половина работы с ними.',
      run: () => NF.journal.quickRecord()
    }
  ];

  /** Когда задание уместнее всего — по модели сна и вашим окнам дня. now: true — «самое время». */
  function hint(id) {
    const m = NF.bio && NF.bio.model;
    if (!m) return { text: '' };
    const t = NF.bio.nowOnTimeline();
    const w = m.windows || {};
    switch (id) {
      case 'checkin': {
        const n = act().checkin || 0;
        return n
          ? { text: `Сегодня ${n} ${U.plural(n, 'отметка', 'отметки', 'отметок')}. Лучше 2–3 в разное время дня.` }
          : { text: 'Утром, днём и вечером: так модель точнее.', now: true };
      }
      case 'tracker': {
        const k = U.todayKey();
        const s = NF.month.sleepOf(k), md = S().tracker.mood[k];
        if (s == null && md == null) return { text: 'Сон — за прошлую ночь, его проще отметить утром.', now: t < m.wake + 4 };
        if (s == null) return { text: 'Осталось отметить, сколько вы спали прошлой ночью.' };
        if (md == null) return { text: 'Осталось отметить настроение — честнее ближе к вечеру.', now: m.dlmo != null && t >= m.dlmo - 2 };
        return { text: 'Отмечено. Месяц целиком — в трекере.' };
      }
      case 'games': {
        const peaks = [w.peak1, w.peak2].filter(Boolean);
        if (peaks.some(p => t >= p.start && t <= p.end)) return { text: 'Сейчас пик бдительности — лучшее время.', now: true };
        const next = peaks.find(p => t < p.start);
        return { text: next ? `Лучше всего в пик, с ${U.fmtClock(next.start)}.` : 'Можно в любое время.' };
      }
      case 'breath':
        return w.dip && Math.abs(t - w.dip.t) <= 1
          ? { text: 'Сейчас послеобеденный спад — самое время.', now: true }
          : { text: 'Когда накатывает напряжение или усталость.' };
      case 'pvt':
        return { text: 'Удобнее в одно и то же время: так видна динамика.' };
      case 'cards': {
        const r = NF.notebook.reviewInfo();
        return r.open
          ? { text: 'Окно повторения перед сном открыто.', now: true }
          : { text: `${r.due} к повторению · лучше перед сном, в ${r.time}.` };
      }
      case 'journal':
        return m.dlmo != null && t >= m.dlmo - 1
          ? { text: 'Вечер — хорошее время подвести итог дня.', now: true }
          : { text: 'В любое время, но вечером проще подвести итог.' };
    }
    return { text: '' };
  }

  let shown = { day: null, done: -1 };

  function render() {
    if (!U.byId('view-today')) return;
    const a = act();
    const list = TASKS.filter(tk => !tk.show || tk.show())
      .map(tk => ({ tk, done: tk.done ? tk.done() : (a[tk.id] || 0) > 0, h: hint(tk.id) }));
    // сделанное — вниз, а из несделанного вперёд то, для чего сейчас самое время
    list.sort((x, y) => (x.done - y.done) || ((y.h.now && !y.done ? 1 : 0) - (x.h.now && !x.done ? 1 : 0)));

    const total = list.length;
    const doneN = list.filter(x => x.done).length;
    const left = Math.max(1, Math.round(list.filter(x => !x.done).reduce((s, x) => s + x.tk.min, 0)));
    U.setText('today-date', new Date().toLocaleDateString('ru-RU', { weekday: 'long', day: 'numeric', month: 'long' }));
    U.setText('today-count', `${doneN} из ${total}`);
    U.setText('today-left', doneN === total ? 'Всё на сегодня сделано 🎉' : `Осталось примерно ${left} ${U.plural(left, 'минута', 'минуты', 'минут')}`);
    const bar = U.byId('today-ring-bar');
    if (bar) bar.style.strokeDashoffset = String(169.65 * (1 - (total ? doneN / total : 0)));
    const e = NF.bio.energyNow();
    U.setText('today-energy', `Энергия ${e == null ? '—' : Math.round(e) + '%'} · ${NF.bio.phaseNow().name}`);

    U.byId('today-tasks').innerHTML = list.map(({ tk, done, h }) => `
      <li class="today-task${done ? ' done' : ''}${h.now && !done ? ' now' : ''}">
        <span class="today-ico emo" aria-hidden="true">${done ? '✅' : tk.icon}</span>
        <div class="today-body">
          <div class="today-title">${U.escape(val(tk.title))}<span class="today-time">${tk.time}</span></div>
          <div class="today-why">${U.escape(val(tk.why))}</div>
          ${h.text ? `<div class="today-hint${h.now && !done ? ' now' : ''}">${U.escape(h.text)}</div>` : ''}
          <span class="sr-only">${done ? 'Сделано.' : 'Не сделано.'}</span>
        </div>
        ${tk.run ? `<button class="btn btn-sm ${done || tk.runLabel ? '' : 'btn-primary'} today-go" data-today-run="${tk.id}">${tk.runLabel || (done ? 'Ещё раз' : 'Начать')}</button>` : ''}
        ${tk.id === 'checkin' ? `<div class="checkin-row today-checkin">${NF.bio.checkinButtons()}</div>` : ''}
        ${tk.id === 'tracker' ? `<div class="today-checkin">${NF.month.quickHTML()}</div>` : ''}
      </li>`).join('');

    // все дела дня закрыты прямо сейчас — маленький праздник, но не при каждом открытии экрана
    const day = U.todayKey();
    if (shown.day === day && shown.done >= 0 && shown.done < total && doneN === total && NF.game.confetti) NF.game.confetti();
    shown = { day, done: doneN };

    renderHabits();
    renderExtras();
  }

  function renderHabits() {
    const box = U.byId('today-habits');
    if (!box || !NF.habits) return;
    const list = NF.habits.active();
    if (!list.length) {
      U.setText('today-habits-count', '0');
      box.innerHTML = '<p class="text-sm text-muted leading-relaxed">Привычек пока нет. <button class="text-accent font-semibold" data-nav="habits">Добавить первую</button>. Фокус, дыхание и дневник отмечаются сами.</p>';
      return;
    }
    const done = list.filter(h => NF.habits.todayFrac(h) >= 1).length;
    U.setText('today-habits-count', `${done} из ${list.length}`);
    box.innerHTML = list.map(h => {
      const frac = NF.habits.todayFrac(h);
      const st = NF.habits.streak(h);
      const label = h.kind === 'quit' ? (frac >= 1 ? 'Свободен' : 'Срыв') : frac >= 1 ? 'Готово' : 'Сегодня';
      // данные привычек могли прийти из импортированного файла — экранируем всё, что из них подставляем
      return `<div class="flex items-center gap-3" style="--hc: var(--nf-${U.escape(h.color)})">
        <span class="habit-ico !w-9 !h-9 !text-lg !rounded-xl emo">${U.escape(h.emoji)}</span>
        <div class="flex-1 min-w-0"><div class="font-semibold text-sm truncate">${U.escape(h.name)}</div><div class="text-[11px] text-muted truncate">${U.escape(NF.habits.subLabel(h))}</div></div>
        <button class="today-btn !h-9 ${frac >= 1 ? 'done' : ''}" data-today-habit="${U.escape(h.id)}">${NF.ui.ring(frac)}<span>${label}</span></button>
        <span class="streak-pill !h-9 ${st > 0 ? 'on' : ''}">${U.icon('flame')}${st}</span>
      </div>`;
    }).join('');
  }

  function renderExtras() {
    const mode = NF.pwa ? NF.pwa.installMode() : null;
    U.byId('today-install').classList.toggle('hidden', !mode);
    U.byId('today-install-btn').classList.toggle('hidden', mode !== 'prompt');
    U.byId('today-install-text').innerHTML = mode === 'ios'
      ? 'На iPhone и iPad: нажмите <b>«Поделиться»</b> в Safari, затем <b>«На экран „Домой“»</b>. NeuroFlow откроется как отдельное приложение и будет работать без интернета.'
      : 'Поставьте NeuroFlow на главный экран: он откроется как отдельное приложение и будет работать без интернета.';
    U.byId('today-privacy').classList.toggle('hidden', NF.store.isEncrypted());
  }

  NF.today = {
    init() {
      const root = U.byId('view-today');
      root.addEventListener('click', e => {
        if (NF.month && NF.month.handleQuick(e)) return;
        const run = e.target.closest('[data-today-run]');
        if (run) { const tk = TASKS.find(t => t.id === run.dataset.todayRun); if (tk && tk.run) tk.run(); return; }
        const ch = e.target.closest('[data-checkin]');
        if (ch) { NF.bio.checkin(+ch.dataset.checkin); return; }
        const hb = e.target.closest('[data-today-habit]');
        if (hb) { NF.habits.todayAction(hb.dataset.todayHabit, hb); return; }
        if (e.target.closest('#today-install-btn')) { NF.pwa.install(); return; }
        if (e.target.closest('[data-today-privacy]')) {
          setTimeout(() => { const c = U.byId('privacy-card'); if (c) c.scrollIntoView({ behavior: 'smooth', block: 'start' }); }, 400);
        }
      });
      ['activity:changed', 'checkin:changed', 'habits:changed', 'bio:updated', 'cards:changed', 'journal:changed',
        'games:changed', 'day:changed', 'tick:minute', 'pwa:changed', 'privacy:changed', 'tracker:changed']
        .forEach(ev => NF.bus.on(ev, () => { if (NF.app.current === 'today') render(); }));
    },
    onShow: render
  };
})(window.NF);
