/* ==========================================================================
   NeuroFlow · modules/focus.js  (Модуль 03, часть 1)
   Blackout Bio-Pomodoro: таймер сам выбирает интервалы по кривой энергии
   и нейро-индексу усталости (50/10 · 25/5 · 15/5), а BLACKOUT MODE
   превращает экран в абсолютный OLED-чёрный #000000 с одним таймером.
   ========================================================================== */
(function (NF) {
  'use strict';

  const U = NF.utils;
  const S = () => NF.store.s;

  const PLANS = {
    peak: { focus: 50, brk: 10, label: '50 / 10', name: 'Пик · Deep Work' },
    normal: { focus: 25, brk: 5, label: '25 / 5', name: 'Норма · Pomodoro' },
    low: { focus: 15, brk: 5, label: '15 / 5', name: 'Спад · спринты' }
  };
  const LONG_BREAK = 20;
  const BREAK_IDEAS = [
    '🌬️ 3 физиологических вздоха — двойной вдох носом, длинный выдох ртом.',
    '👀 Правило 20-20-20: 20 секунд смотрите на объект в 6 метрах.',
    '🚶 Пройдитесь и посмотрите в окно — дневной свет бодрит.',
    '💧 Стакан воды: даже лёгкое обезвоживание ухудшает внимание.',
    '🧘 Закройте глаза и расслабьте челюсть и плечи на минуту.'
  ];

  const T = { phase: 'idle', running: false, endAt: 0, remaining: 25 * 60e3, duration: 25 * 60e3, plan: PLANS.normal, planKey: 'normal', reason: '', interval: null, blackout: false, boFs: false, uiTimer: null };

  /* ---------- Выбор режима ---------- */
  function decide() {
    const mode = S().focus.mode;
    const e = NF.bio.energyNow();
    const f = NF.telemetry.fatigue();
    if (mode !== 'auto') {
      const p = PLANS[mode];
      return { key: mode, plan: p, reason: `Ручной режим <b>${p.label}</b>. Сейчас энергия по модели ${e == null ? '— (время сна)' : Math.round(e) + '%'}, индекс усталости ${f.value}.` };
    }
    if (e == null) {
      return { key: 'low', plan: PLANS.low, reason: '🌙 По вашему графику сейчас <b>биологическая ночь</b>. Лучшее решение — сон. Если работать необходимо — только короткие спринты <b>15/5</b>.' };
    }
    const eff = e - Math.max(0, f.value - 40) * 0.35;
    const phase = NF.bio.phaseNow();
    let key;
    if (eff >= 72) key = 'peak';
    else if (eff >= 45) key = 'normal';
    else key = 'low';
    const p = PLANS[key];
    const why = {
      peak: 'префронтальная кора в ресурсе — длинный блок экономит «стоимость переключения»',
      normal: 'ресурс средний — короткие циклы защищают от декремента бдительности',
      low: 'ресурс на спаде — короткие спринты не дают вниманию «уплыть»'
    }[key];
    return {
      key, plan: p,
      reason: `🧠 ${U.fmtClock(U.nowHours())} · <b>${phase.name}</b>: энергия ${Math.round(e)}%, усталость ${f.value}/100${eff !== e ? ` → эффективный ресурс ${Math.round(eff)}%` : ''}. Режим <b>${p.label}</b> — ${why}.`
    };
  }

  function applyPlan(force) {
    if (T.running || (T.phase !== 'idle' && !force)) return;
    const d = decide();
    T.plan = d.plan; T.planKey = d.key; T.reason = d.reason;
    T.duration = T.remaining = d.plan.focus * 60e3;
    T.phase = 'idle';
    render();
  }

  /* ---------- Управление ---------- */
  function start() {
    NF.audio.ctx(); // «разблокировать» звук жестом пользователя
    if (T.phase === 'idle') {
      const d = decide();
      T.plan = d.plan; T.planKey = d.key; T.reason = d.reason;
      T.phase = 'focus';
      T.duration = T.remaining = d.plan.focus * 60e3;
      NF.audio.chime('start');
      if (S().focus.autoSound) NF.audio.startFocusSound();
    }
    T.running = true;
    T.endAt = Date.now() + T.remaining;
    clearInterval(T.interval);
    T.interval = setInterval(tick, 250);
    render();
  }
  function pause() {
    if (!T.running) return;
    T.running = false;
    T.remaining = Math.max(0, T.endAt - Date.now());
    clearInterval(T.interval);
    render();
  }
  function toggle() { if (T.running) pause(); else start(); }
  function reset() {
    T.running = false;
    clearInterval(T.interval);
    T.phase = 'idle';
    applyPlan(true);
    document.title = 'NeuroFlow — когнитивная ОС';
    render();
  }
  function skip() {
    if (T.phase === 'idle') { start(); return; }
    complete(true);
  }

  function tick() {
    T.remaining = Math.max(0, T.endAt - Date.now());
    if (T.remaining <= 0) complete(false);
    else render();
  }

  function complete(skipped) {
    clearInterval(T.interval);
    T.running = false;
    const f = S().focus;
    if (T.phase === 'focus') {
      const minutes = Math.round((T.duration - T.remaining) / 60000);
      if (!skipped || minutes >= 5) {
        f.sessionsToday++; f.totalSessions++;
        f.minutesToday += minutes; f.totalMinutes += minutes;
        f.cycle = (f.cycle + 1) % 4;
        f.history.push({ ts: Date.now(), minutes, plan: T.planKey, label: f.label || null });
        NF.store.logActivity('focus', minutes);
        f.history = f.history.slice(-100);
        NF.store.save();
        if (T.plan.focus >= 50 && !skipped) NF.game.unlock('deep_dive');
      }
      NF.audio.chime('end');
      const longBreak = f.cycle === 0 && f.sessionsToday > 0;
      const brk = longBreak ? LONG_BREAK : T.plan.brk;
      NF.game.notify.push('focus-' + Date.now(), '⏱ Фокус-сессия завершена', `${minutes} минут глубокой работы${f.label ? ` над «${f.label}»` : ''}. Перерыв ${brk} мин: ${U.pick(BREAK_IDEAS)}`, { type: 'good', force: true });
      if (S().focus.autoSound) NF.audio.stopAll();
      T.phase = 'break';
      T.duration = T.remaining = brk * 60e3;
      T.running = true;
      T.endAt = Date.now() + T.remaining;
      T.interval = setInterval(tick, 250);
    } else {
      NF.audio.chime('start');
      U.toast('Перерыв окончен. Модель пересчитала режим под текущую энергию.', { title: 'Новый цикл', icon: '🔁' });
      T.phase = 'idle';
      applyPlan(true);
    }
    NF.bus.emit('focus:changed');
    render();
  }

  /* ---------- BLACKOUT MODE ---------- */
  function enterBlackout() {
    if (T.blackout) return;
    T.blackout = true;
    const bo = U.byId('blackout');
    bo.classList.add('on');
    document.body.classList.add('blackout-on');
    if (T.phase === 'idle' || !T.running) start();
    NF.game.unlock('blackout');
    const el = document.documentElement;
    if (el.requestFullscreen && !document.fullscreenElement) {
      el.requestFullscreen().then(() => { T.boFs = true; }).catch(() => { T.boFs = false; });
    }
    showBoUI();
    render();
  }
  function exitBlackout() {
    if (!T.blackout) return;
    T.blackout = false;
    U.byId('blackout').classList.remove('on', 'show-ui');
    document.body.classList.remove('blackout-on');
    if (document.fullscreenElement && document.exitFullscreen) document.exitFullscreen().catch(() => {});
    T.boFs = false;
  }
  function showBoUI() {
    const bo = U.byId('blackout');
    bo.classList.add('show-ui');
    clearTimeout(T.uiTimer);
    T.uiTimer = setTimeout(() => bo.classList.remove('show-ui'), 2600);
  }

  /* ---------- Отрисовка ---------- */
  function render() {
    const f = S().focus;
    const secs = Math.ceil(T.remaining / 1000);
    const time = U.fmtDur(secs);
    const frac = T.duration ? 1 - T.remaining / T.duration : 0;
    const phaseName = T.phase === 'focus' ? (T.running ? 'Фокус' : 'Пауза · фокус') : T.phase === 'break' ? (T.running ? 'Перерыв' : 'Пауза · перерыв') : 'Готов к фокусу';
    U.setText('foc-time', time);
    U.setText('foc-phase', phaseName);
    U.setText('foc-plan', `${T.plan.label} · ${T.plan.name}`);
    U.byId('foc-reason').innerHTML = T.reason || '—';
    const ring = U.byId('foc-ring');
    U.setRing(ring, T.phase === 'idle' ? 0.002 : frac);
    ring.style.stroke = T.phase === 'break' ? 'rgb(var(--nf-good))' : '';
    const btn = U.byId('foc-start');
    btn.innerHTML = T.running ? U.icon('pause') + '<span>Пауза</span>' : U.icon('play') + `<span>${T.phase === 'idle' ? 'Старт' : 'Продолжить'}</span>`;
    U.setText('foc-today-sessions', f.sessionsToday);
    U.setText('foc-today-min', f.minutesToday);
    U.setText('foc-total', f.totalSessions);
    U.byId('foc-cycles').innerHTML = [0, 1, 2, 3].map(i => `<span class="cycle-dot ${i < f.cycle || (f.cycle === 0 && f.sessionsToday > 0 && T.phase === 'break') ? 'on' : ''}" title="Цикл ${i + 1} из 4"></span>`).join('');
    U.$$('#foc-mode button').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.mode === f.mode)));
    if (T.phase !== 'idle') document.title = `${T.running ? '⏱' : '⏸'} ${time} · ${T.phase === 'focus' ? 'Фокус' : 'Перерыв'} · NeuroFlow`;

    // Blackout
    U.setText('bo-time', time);
    U.setText('bo-phase', T.phase === 'break' ? 'ПЕРЕРЫВ' : T.running ? 'ФОКУС' : 'ПАУЗА');
    U.setText('bo-task', f.label || 'Глубокая работа');
    U.byId('bo-bar').style.width = (frac * 100).toFixed(2) + '%';
    U.setText('bo-pause', T.running ? 'Пауза' : 'Продолжить');
  }

  function renderLabel() {
    const inp = U.byId('foc-label');
    if (inp && document.activeElement !== inp) inp.value = S().focus.label || '';
  }

  const focus = {
    PLANS,
    state: T,
    enterBlackout, exitBlackout,
    toggleBlackout() { if (T.blackout) exitBlackout(); else enterBlackout(); },

    init() {
      U.byId('foc-start').addEventListener('click', toggle);
      U.byId('foc-reset').addEventListener('click', reset);
      U.byId('foc-skip').addEventListener('click', skip);
      U.byId('foc-blackout').addEventListener('click', enterBlackout);
      U.byId('foc-blackout-big').addEventListener('click', enterBlackout);
      U.byId('btn-blackout').addEventListener('click', () => focus.toggleBlackout());
      U.byId('bo-exit').addEventListener('click', exitBlackout);
      U.byId('bo-pause').addEventListener('click', () => { toggle(); showBoUI(); });
      U.byId('blackout').addEventListener('mousemove', showBoUI);
      U.byId('blackout').addEventListener('touchstart', showBoUI, { passive: true });
      document.addEventListener('fullscreenchange', () => { if (!document.fullscreenElement && T.boFs && T.blackout) exitBlackout(); });
      document.addEventListener('keydown', e => {
        if (e.key === 'Escape' && T.blackout) exitBlackout();
        if (T.blackout && e.code === 'Space') { e.preventDefault(); toggle(); showBoUI(); }
      });
      U.byId('foc-mode').addEventListener('click', e => {
        const b = e.target.closest('button[data-mode]');
        if (!b) return;
        S().focus.mode = b.dataset.mode;
        NF.store.save();
        if (T.phase === 'idle') applyPlan(true);
        else { const d = decide(); T.reason = d.reason + ' <span class="text-muted">Новый режим применится со следующего цикла.</span>'; render(); }
      });
      U.byId('foc-label').addEventListener('input', e => { S().focus.label = e.target.value.trim().slice(0, 80); NF.store.save(); render(); });
      const auto = U.byId('foc-autosound');
      auto.checked = !!S().focus.autoSound;
      auto.addEventListener('change', () => {
        S().focus.autoSound = auto.checked;
        NF.store.save();
        if (auto.checked && T.phase === 'focus' && T.running) NF.audio.startFocusSound();
      });

      NF.bus.on('bio:updated', () => applyPlan(false));
      NF.bus.on('telemetry:updated', () => applyPlan(false));
      document.addEventListener('visibilitychange', () => { if (!document.hidden && T.running) tick(); });
      renderLabel();
      applyPlan(true);
    },

    onShow() { renderLabel(); if (T.phase === 'idle') applyPlan(true); else render(); }
  };

  NF.focus = focus;
})(window.NF);
