/* ==========================================================================
   NeuroFlow · core/store.js
   Единое состояние приложения + шина событий (NF.bus) + сохранение в localStorage
   и синхронизация открытых вкладок.
   Модули общаются через события: 'bio:updated', 'checkin:changed', 'game:changed'…
   ========================================================================== */
(function (NF) {
  'use strict';

  const U = NF.utils;
  const KEY = 'neuroflow.state.v1';

  /* ---------- Шина событий ---------- */
  const handlers = {};
  NF.bus = {
    on(evt, fn) { (handlers[evt] = handlers[evt] || []).push(fn); return () => NF.bus.off(evt, fn); },
    off(evt, fn) { handlers[evt] = (handlers[evt] || []).filter(f => f !== fn); },
    emit(evt, data) {
      (handlers[evt] || []).slice().forEach(fn => {
        try { fn(data); } catch (e) { console.error('[NeuroFlow bus]', evt, e); }
      });
    }
  };

  /* ---------- Структура состояния по умолчанию ---------- */
  function defaults() {
    return {
      version: 2,
      meta: { day: U.todayKey(), created: Date.now(), lastView: 'dashboard' },
      // Сон (модуль 01): отбой и подъём на будни и выходные (часы на циферблате),
      // выходные дни недели (0 — воскресенье) и личная поправка ритма по отметкам
      profile: {
        week: { bed: 23.5, wake: 7 },
        free: { bed: 0.5, wake: 9 },
        freeDays: [0, 6],
        personal: { active: false, shift: 0, r: null, r0: null, n: 0, days: 0 }
      },
      // Сегодня: тип дня (null — по календарю), напитки с кофеином { id, kind, mg, t } и дневной сон { id, t, dur }
      day: { key: U.todayKey(), type: null, drinks: [], naps: [] },
      // Отметки самочувствия { ts, v 1–5 }, результаты PVT { ts, rt } и тестов { ts, k, y } для личной подстройки модели
      checkins: [],
      // Тренажёр мозга (модуль 10): результаты { id, game, ts, score, metrics, energy }, уровень N-back, режим повтора цифр
      games: { results: [], nbackLevel: 2, spanMode: 'fwd' },
      telemetry: { pvt: [], ksBaseline: null, ksHistory: [], ksTotal: 0 },
      focus: { mode: 'auto', sessionsToday: 0, minutesToday: 0, totalSessions: 0, totalMinutes: 0, history: [], label: '', autoSound: false, cycle: 0 },
      audio: { noiseType: 'pink', noiseVol: 0.35, beat: 'gamma', carrier: 220, beatVol: 0.25 },
      notebook: { title: '', text: '', summary: null, summaryTitle: '', cards: [], podcast: null, useAI: true, lastReviewDay: null },
      feynman: { topicId: 'neuroplasticity', text: '', history: [], custom: null },
      mindmap: null,
      theme: { mode: 'auto', resolved: null },
      game: { achievements: {}, breathSessions: 0, nodesAdded: 0, protocols: {} },
      notify: { enabled: false, fired: {}, log: [], seen: 0 },
      // Лаборатория привычек (модуль 08): list — привычки, logs[habitId][YYYY-MM-DD] — значения, urges — эпизоды тяги
      habits: { list: [], logs: {}, urges: [], timer: null, filter: 'all' },
      // Голосовой нейро-дневник (модуль 09): тексты и разбор; аудио лежит в IndexedDB
      journal: { entries: [], promptIdx: 0 },
      // Дневная активность всех модулей: activity[YYYY-MM-DD] = { focus, breath, cards, pvt, journal, habits }
      activity: {}
    };
  }

  const isObj = v => v && typeof v === 'object' && !Array.isArray(v);
  function merge(base, saved) {
    if (!isObj(saved)) return base;
    Object.keys(saved).forEach(k => {
      if (isObj(base[k]) && isObj(saved[k])) base[k] = merge(base[k], saved[k]);
      else if (saved[k] !== undefined) base[k] = saved[k];
    });
    return base;
  }

  /** Перенос из версии 1: прежняя песочница сна, задачи дня, бюджет ⚡ и XP. */
  function migrate(st) {
    const p = st.profile;
    if (p && p.sleepHours != null) {
      const w24 = h => ((h % 24) + 24) % 24;
      const wake = +p.wakeTime || 7, sleep = +p.sleepHours || 7.5;
      // прежний ползунок хронотипа сдвигал середину сна от 03:30 — считаем её серединой сна в выходные
      const msf = 3.5 + (+p.chronotype || 0);
      p.week = { bed: w24(wake - sleep), wake: w24(wake) };
      p.free = { bed: w24(msf - sleep / 2), wake: w24(msf + sleep / 2) };
      ['sleepHours', 'wakeTime', 'caffeineMg', 'caffeineDelay', 'chronotype'].forEach(k => delete p[k]);
    }
    ['tasks', 'restores'].forEach(k => delete st[k]);
    // ошибка здесь стёрла бы данные при загрузке, поэтому каждый раздел проверяем
    if (isObj(st.game)) ['xp', 'log', 'streak', 'lastSyncDay', 'protoAwarded'].forEach(k => delete st.game[k]);
    if (isObj(st.focus)) delete st.focus.currentTaskId;
    st.version = 2;
    return st;
  }

  let state;
  let synced = null;   // JSON, который лежит в localStorage: последнее, что эта вкладка прочитала или записала
  let dirty = false;   // есть правки, ещё не записанные в localStorage
  try {
    synced = localStorage.getItem(KEY);
    state = migrate(merge(defaults(), synced ? JSON.parse(synced) : {}));
  } catch (e) {
    console.warn('[NeuroFlow] состояние не прочитано, начинаю с чистого листа', e);
    state = defaults();
  }

  let saveTimer = null;
  function persist() {
    const json = JSON.stringify(state);
    try { localStorage.setItem(KEY, json); synced = json; dirty = false; }
    catch (e) { console.warn('[NeuroFlow] не удалось сохранить состояние', e); }
    NF.bus.emit('store:saved');
  }

  NF.store = {
    KEY,
    get s() { return state; },
    save() { dirty = true; clearTimeout(saveTimer); saveTimer = setTimeout(persist, 250); },
    saveNow() { clearTimeout(saveTimer); persist(); },
    exportJSON() { return JSON.stringify(state, null, 2); },
    importObject(obj) {
      if (!isObj(obj)) throw new Error('Неверный формат файла');
      state = migrate(merge(defaults(), obj));
      persist();
    },
    reset() {
      clearTimeout(saveTimer);
      dirty = false;
      try { localStorage.removeItem(KEY); } catch (e) { /* ignore */ }
      synced = null;
      state = defaults();
    },
    /** Учёт дневной активности модулей (фокус, дыхание, карточки, PVT, дневник, привычки). */
    logActivity(kind, amount = 1) {
      const day = U.todayKey();
      const a = state.activity[day] || (state.activity[day] = {});
      a[kind] = Math.round(((a[kind] || 0) + amount) * 10) / 10;
      this.save();
      NF.bus.emit('activity:changed', { kind, day });
    },
    /** Новый день: сбрасываем дневные счётчики, кофеин и дневной сон. */
    rollover() {
      const today = U.todayKey();
      if (state.meta.day === today) return false;
      state.meta.day = today;
      state.focus.sessionsToday = 0;
      state.focus.minutesToday = 0;
      state.focus.cycle = 0;
      state.day = { key: today, type: null, drinks: [], naps: [] };
      state.notify.fired = {};
      state.game.protocols = {};
      persist();
      return true;
    }
  };

  /* ---------- Несколько вкладок ----------
     Когда одна вкладка пишет в localStorage, браузер шлёт событие storage всем остальным
     вкладкам этого сайта. Без него вкладка со старой копией при следующем save()
     записала бы её поверх свежих данных. */
  function pull(json) {
    if (json === synced) return;
    let theirs;
    try { theirs = migrate(merge(defaults(), json ? JSON.parse(json) : {})); } catch (e) { return; }
    if (dirty && json) {
      // Здесь есть незаписанные правки. Разделы, которые менялись только в этой вкладке,
      // оставляем, остальные берём из другой. Если раздел меняли обе, остаётся наш.
      let base = {};
      try { base = merge(defaults(), synced ? JSON.parse(synced) : {}); } catch (e) { /* без общей версии всё оставляем своим */ }
      Object.keys(theirs).forEach(k => {
        if (JSON.stringify(state[k]) === JSON.stringify(base[k])) state[k] = theirs[k];
      });
    } else {
      // Своих правок нет, или другая вкладка сбросила данные: берём её версию целиком
      clearTimeout(saveTimer);
      dirty = false;
      state = theirs;
    }
    synced = json;
    NF.bus.emit('store:external');
  }
  window.addEventListener('storage', e => {
    if (e.storageArea === localStorage && (e.key === KEY || e.key === null)) pull(e.newValue);
  });
  // Страница вернулась из кэша кнопки «Назад»: пока её не было, события storage могли не дойти
  window.addEventListener('pageshow', e => {
    if (!e.persisted) return;
    try { pull(localStorage.getItem(KEY)); } catch (err) { /* хранилище недоступно */ }
  });

  // Отложенную запись делаем сразу, как только вкладку скрыли или закрыли. Браузер на телефоне
  // обычно сворачивают, а не закрывают, и beforeunload тогда не приходит.
  function flush() { if (dirty) NF.store.saveNow(); }
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') flush(); });
  window.addEventListener('pagehide', flush);
})(window.NF);
