/* ==========================================================================
   NeuroFlow · core/store.js
   Единое состояние приложения + шина событий (NF.bus) + сохранение в localStorage,
   шифрование данных (если включено) и синхронизация открытых вкладок.
   Модули общаются через события: 'bio:updated', 'checkin:changed', 'game:changed'…
   ========================================================================== */
(function (NF) {
  'use strict';

  const U = NF.utils;
  const V = NF.vault;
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
      // Трекер месяца: часы сна за ночь перед днём и настроение дня 1–5 по ключу YYYY-MM-DD, девиз месяца по ключу YYYY-MM
      tracker: { sleep: {}, mood: {}, motto: {} },
      // Приватность: через сколько минут в фоне закрывать экран (0 — сразу, null — никогда);
      // sealPending — аудио дневника зашифровано ещё не всё (шифрование прервали, доделаем при входе)
      privacy: { autoLock: 5, sealPending: false },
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

  /* ---------- Загрузка ----------
     В localStorage лежит либо открытый JSON состояния, либо зашифрованный «конверт» (core/vault.js).
     Конверт открывают только пароль или ключ восстановления. До этого состояние пустое,
     а запись запрещена, чтобы пустое состояние не легло поверх настоящих данных. */
  const isVaultRaw = raw => typeof raw === 'string' && raw.startsWith('{"nfVault"');

  let state;
  let synced = null;       // строка в localStorage, которую эта вкладка последней прочитала или записала
  let syncedPlain = null;  // она же в открытом виде: общая версия при слиянии вкладок
  let dirty = false;       // есть правки, ещё не записанные в localStorage
  let edits = 0;           // номер правки: шифрование асинхронное, и правка во время записи не должна потеряться
  let session = null;      // открытое хранилище { kid, dek, head }: ключ данных живёт только в памяти вкладки
  let locked = false;      // данные зашифрованы и ещё не открыты
  let frozen = false;      // шифрование включили или выключили в другой вкладке: больше не пишем, ждём перезагрузки
  let markReady;
  const ready = new Promise(r => { markReady = r; });

  try {
    synced = localStorage.getItem(KEY);
    if (isVaultRaw(synced)) {
      locked = true;
      state = defaults();
    } else {
      syncedPlain = synced;
      state = migrate(merge(defaults(), synced ? JSON.parse(synced) : {}));
    }
  } catch (e) {
    console.warn('[NeuroFlow] состояние не прочитано, начинаю с чистого листа', e);
    state = defaults();
  }
  if (!locked) markReady();

  const raceError = () => Object.assign(new Error('Данные изменились в другой вкладке. Обновите страницу и попробуйте ещё раз.'), { code: 'RACE' });

  function modeChanged() {
    if (frozen) return;
    frozen = true;
    clearTimeout(saveTimer);
    NF.bus.emit('store:mode-changed');
    U.toast('Шифрование включили или выключили в другой вкладке. Перезагружаю страницу, чтобы не записать данные в старом виде.', { title: 'Режим хранения изменился', icon: '🔐', timeout: 4000 });
    setTimeout(() => location.reload(), 1500);
  }

  let saveTimer = null;
  let writing = Promise.resolve();

  /** Запись состояния. Открытый JSON пишется сразу, зашифрованный — после шифрования (доли миллисекунды). */
  function persist(opts = {}) {
    if (locked || frozen) return Promise.resolve();
    const json = JSON.stringify(state);
    const mark = edits;
    if (!session) {
      try {
        // открытая копия никогда не ложится поверх зашифрованной: значит, шифрование включили в другой вкладке
        if (!opts.overVault && isVaultRaw(localStorage.getItem(KEY))) { modeChanged(); return Promise.resolve(); }
        localStorage.setItem(KEY, json);
        synced = syncedPlain = json;
        if (mark === edits) dirty = false;
      } catch (e) { console.warn('[NeuroFlow] не удалось сохранить состояние', e); }
      NF.bus.emit('store:saved');
      return Promise.resolve();
    }
    const s = session;
    writing = writing.then(async () => {
      const payload = await V.encryptText(s, json);
      if (session !== s || frozen) return;
      const cur = V.parse(localStorage.getItem(KEY));
      // ячейки ключей берём из localStorage: пароль могли сменить в другой вкладке
      if (cur && cur.kid === s.kid) s.head = V.slots(cur);
      else if (!opts.fromPlain) { modeChanged(); return; }
      const raw = V.envelope(s.head, payload, { theme: (state.theme && state.theme.resolved) || null });
      localStorage.setItem(KEY, raw);
      synced = raw;
      syncedPlain = json;
      if (mark === edits) dirty = false;
      NF.bus.emit('store:saved');
    }).catch(e => console.warn('[NeuroFlow] не удалось зашифровать и сохранить состояние', e));
    return writing;
  }

  /* ---------- Ключи ---------- */
  function currentHead() {
    const head = V.parse(localStorage.getItem(KEY));
    if (!head) throw raceError();
    return head;
  }
  /** Расшифровать то, что сейчас лежит в localStorage, и начать работу с этим ключом. */
  async function open(s) {
    const raw = localStorage.getItem(KEY);
    const head = V.parse(raw);
    if (!head || head.kid !== s.kid) throw raceError();
    const json = await V.decryptText(s, head);
    state = migrate(merge(defaults(), JSON.parse(json)));
    session = s;
    synced = raw;
    syncedPlain = json;
    dirty = false;
    locked = false;
    markReady();
  }
  /** Новые ячейки ключей пишем сразу, сами данные не трогаем. */
  function writeHead(head) {
    const raw = localStorage.getItem(KEY);
    const env = V.parse(raw);
    if (!env || env.kid !== head.kid) throw raceError();
    const next = JSON.stringify(Object.assign(env, { pw: head.pw, rk: head.rk }));
    localStorage.setItem(KEY, next);
    if (raw === synced) synced = next;
    if (session) session.head = V.slots(head);
  }

  NF.store = {
    KEY,
    get s() { return state; },
    /** Промис: данные открыты (сразу, если шифрования нет). */
    ready,
    isLocked: () => locked,
    isEncrypted: () => locked || !!session,
    vaultSession: () => session,
    save() {
      if (locked) return;
      dirty = true;
      edits++;
      clearTimeout(saveTimer);
      saveTimer = setTimeout(persist, 250);
    },
    saveNow() { clearTimeout(saveTimer); return persist(); },
    exportJSON() { return JSON.stringify(state, null, 2); },
    /** Резервная копия. При включённом шифровании — конверт, который открывает пароль или ключ восстановления. */
    async exportBackup() {
      if (!session) return JSON.stringify(state, null, 2);
      const cur = V.parse(localStorage.getItem(KEY));
      const head = cur && cur.kid === session.kid ? cur : session.head;
      return V.envelope(head, await V.encryptText(session, JSON.stringify(state)));
    },
    /** Объект копии (из файла или с диска) → открытое состояние. Чужому конверту нужен пароль или ключ: иначе ошибка NEED_SECRET. */
    async readBackup(obj, secret) {
      const head = V.parse(obj);
      if (!head) {
        if (!isObj(obj)) throw new Error('Неверный формат файла');
        return obj;
      }
      let s = session && head.kid === session.kid ? session : null;
      if (!s) {
        if (!secret) throw Object.assign(new Error('Копия зашифрована'), { code: 'NEED_SECRET' });
        s = await V.openWithSecret(head, secret);
      }
      const plain = JSON.parse(await V.decryptText(s, head));
      if (!isObj(plain)) throw new Error('Неверный формат файла');
      return plain;
    },
    importObject(obj) {
      if (!isObj(obj)) throw new Error('Неверный формат файла');
      if (V.parse(obj)) throw new Error('Копия зашифрована: откройте её через импорт с паролем');
      state = migrate(merge(defaults(), obj));
      edits++;
      return persist();
    },
    reset() {
      clearTimeout(saveTimer);
      dirty = false;
      try { localStorage.removeItem(KEY); } catch (e) { /* ignore */ }
      synced = syncedPlain = null;
      session = null;
      locked = false;
      state = defaults();
    },

    /* --- шифрование --- */
    async unlock(password) { await open(await V.unlock(currentHead(), password)); },
    async verifyPassword(password) { return V.checkPassword(currentHead(), password); },
    async verifyKey(key) { return V.checkKey(currentHead(), key); },
    /** Забыли пароль: ключ восстановления → новый пароль. Возвращает новый ключ (старый перестаёт действовать). */
    async resetPassword(key, newPassword) {
      const r = await V.resetPassword(currentHead(), key, newPassword);
      writeHead(r.head);
      if (locked) await open(r.session);
      return r.recoveryKey;
    },
    async changePassword(oldPassword, newPassword) {
      writeHead(await V.changePassword(currentHead(), oldPassword, newPassword));
    },
    async newRecoveryKey(password) {
      const r = await V.newRecoveryKey(currentHead(), password);
      writeHead(r.head);
      return r.recoveryKey;
    },
    /** Включить шифрование: данные перезаписываются в зашифрованном виде сразу. Возвращает ключ восстановления. */
    async enableEncryption(password) {
      if (locked || session) throw new Error('Шифрование уже включено');
      if (isVaultRaw(localStorage.getItem(KEY))) { modeChanged(); throw raceError(); }
      const r = await V.create(password);
      clearTimeout(saveTimer);
      state.privacy.sealPending = true;   // аудио дневника шифруем следом; если прервут — доделаем при входе
      session = r.session;
      await persist({ fromPlain: true });
      if (session !== r.session || !isVaultRaw(localStorage.getItem(KEY))) {
        session = null;
        state.privacy.sealPending = false;
        throw new Error('Не удалось записать зашифрованные данные: возможно, в браузере не хватает места');
      }
      NF.bus.emit('privacy:changed');
      return r.recoveryKey;
    },
    /** Выключить шифрование. beforeDrop — расшифровать то, что лежит отдельно (аудио), пока ключ ещё есть. */
    async disableEncryption(password, beforeDrop) {
      if (!session) return;
      await V.checkPassword(currentHead(), password);
      if (beforeDrop) await beforeDrop();
      await writing;
      clearTimeout(saveTimer);
      session = null;
      state.privacy.sealPending = false;
      await persist({ overVault: true });
      NF.bus.emit('privacy:changed');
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
     записала бы её поверх свежих данных. Зашифрованную версию сначала расшифровываем
     ключом из памяти, поэтому события разбираем строго по очереди. */
  let pulling = Promise.resolve();
  function external(raw) {
    pulling = pulling.then(() => pull(raw)).catch(e => console.warn('[NeuroFlow] не удалось принять данные другой вкладки', e));
  }
  async function pull(raw) {
    if (raw === synced || frozen) return;
    if (locked) {
      // Экран блокировки: свежий конверт прочитаем при входе. Если же шифрование выключили
      // или данные стёрли в другой вкладке — перезапускаемся, пароль больше не нужен.
      if (!isVaultRaw(raw)) modeChanged();
      return;
    }
    const before = synced, basePlain = syncedPlain;
    let json = raw;
    if (isVaultRaw(raw)) {
      const head = V.parse(raw);
      if (!session || !head || head.kid !== session.kid) { modeChanged(); return; }
      session.head = V.slots(head);
      json = await V.decryptText(session, head);
      if (frozen || !session) return;
    } else if (session) { modeChanged(); return; }
    let theirs;
    try { theirs = migrate(merge(defaults(), json ? JSON.parse(json) : {})); } catch (e) { return; }
    // пока расшифровывали, эта вкладка могла записать свою версию — тогда сливаем и перезаписываем
    const wroteMeanwhile = synced !== before;
    if ((dirty || wroteMeanwhile) && json) {
      // Разделы, которые менялись только в другой вкладке, берём оттуда, остальные оставляем.
      // Если раздел меняли обе, остаётся наш.
      let base = {};
      try { base = merge(defaults(), basePlain ? JSON.parse(basePlain) : {}); } catch (e) { /* без общей версии всё оставляем своим */ }
      Object.keys(theirs).forEach(k => {
        if (JSON.stringify(state[k]) === JSON.stringify(base[k])) state[k] = theirs[k];
      });
      if (wroteMeanwhile) NF.store.save();
    } else {
      // Своих правок нет, или другая вкладка сбросила данные: берём её версию целиком
      clearTimeout(saveTimer);
      dirty = false;
      state = theirs;
    }
    if (!wroteMeanwhile) { synced = raw; syncedPlain = json; }
    NF.bus.emit('store:external');
  }
  window.addEventListener('storage', e => {
    if (e.storageArea === localStorage && (e.key === KEY || e.key === null)) external(e.newValue);
  });
  // Страница вернулась из кэша кнопки «Назад»: пока её не было, события storage могли не дойти
  window.addEventListener('pageshow', e => {
    if (!e.persisted) return;
    try { external(localStorage.getItem(KEY)); } catch (err) { /* хранилище недоступно */ }
  });

  // Отложенную запись делаем сразу, как только вкладку скрыли или закрыли. Браузер на телефоне
  // обычно сворачивают, а не закрывают, и beforeunload тогда не приходит.
  function flush() { if (dirty) NF.store.saveNow(); }
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') flush(); });
  window.addEventListener('pagehide', flush);
})(window.NF);
