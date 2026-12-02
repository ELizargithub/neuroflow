/* ==========================================================================
   NeuroFlow · modules/biorhythm.js  (Модуль 01)
   Сон и энергия. Двухпроцессная модель Борбели (Process S + Process C)
   с инерцией сна. Входы — график сна на будни и выходные (хронотип и
   социальный джетлаг по MCTQ), дневной сон и напитки с кофеином за сегодня.
   Отметки самочувствия и результаты PVT подстраивают фазу ритма под
   конкретного человека.
   ========================================================================== */
(function (NF) {
  'use strict';

  const U = NF.utils;
  const S = () => NF.store.s;

  /* ---------- Параметры модели ---------- */
  const P = {
    tauR: 18.2,      // ч, рост Process S в бодрствовании (Daan et al., 1984)
    tauD: 4.2,       // ч, спад Process S во сне
    acro: 16.8,      // ч, пик циркадной бдительности (Åkerstedt & Folkard, 1997)…
    refMid: 3.5,     // …при середине сна в выходные 03:30
    h12Amp: 0.45,    // амплитуда 12-часовой гармоники (послеобеденный спад)
    h12Phase: 9.5,   // фаза 12-часовой гармоники
    wC: 0.4,         // вес циркадного сигнала (калибровка)
    inAmp: 0.25,     // инерция сна сразу после пробуждения
    inTau: 0.66,     // ч, затухание инерции (~40 мин)
    ka: 4.0,         // 1/ч, всасывание кофеина (пик в крови ≈ 50 мин)
    half: 5.0,       // ч, период полувыведения кофеина
    ec50: 120,       // мг, половина наибольшего эффекта (калибровка)
    cafMax: 0.18,    // наибольшая маскировка давления сна кофеином (калибровка)
    idealSleep: 7.5, // ч
    debtK: 0.035,    // штраф за каждый час недосыпа прошлой ночью (калибровка)
    normMin: -0.8, normRange: 0.8,
    step: 1 / 6,     // шаг 10 минут
    fitMin: 8,       // наблюдений для личной подстройки…
    fitSpan: 4       // …с разбросом по времени суток не меньше 4 ч
  };

  // Кофеин в типичной порции, мг — примерно: зависит от зёрен, рецепта и объёма
  const DRINKS = [
    { id: 'espresso', icon: '☕', name: 'Эспрессо', mg: 65 },
    { id: 'filter', icon: '☕', name: 'Фильтр-кофе 250 мл', mg: 95 },
    { id: 'latte', icon: '🥛', name: 'Капучино или латте', mg: 75 },
    { id: 'tea', icon: '🍵', name: 'Чёрный чай', mg: 45 },
    { id: 'green', icon: '🍵', name: 'Зелёный чай', mg: 30 },
    { id: 'energy', icon: '🥫', name: 'Энергетик 250 мл', mg: 80 },
    { id: 'cola', icon: '🥤', name: 'Кола 330 мл', mg: 35 }
  ];

  // Шкала самочувствия для отметок
  const ALERT = [
    { v: 1, icon: '😫', name: 'Выжат' },
    { v: 2, icon: '😕', name: 'Вяло' },
    { v: 3, icon: '😐', name: 'Нормально' },
    { v: 4, icon: '🙂', name: 'Бодро' },
    { v: 5, icon: '🤩', name: 'На пике' }
  ];

  // Хронотип по середине сна в выходные: промежуточный тип — около 03:30 ± 1 ч (границы примерные)
  const CHRONO = [
    { max: 1.5, name: 'Ярко выраженный жаворонок', short: '🐦 ранний жаворонок' },
    { max: 2.75, name: 'Жаворонок', short: '🐦 жаворонок' },
    { max: 4.75, name: 'Промежуточный тип', short: '🕊️ голубь' },
    { max: 6, name: 'Сова', short: '🦉 сова' },
    { max: 99, name: 'Ярко выраженная сова', short: '🦉 поздняя сова' }
  ];
  const DAYS = [[1, 'Пн'], [2, 'Вт'], [3, 'Ср'], [4, 'Чт'], [5, 'Пт'], [6, 'Сб'], [0, 'Вс']];
  const NAP_DURS = [10, 20, 30, 45, 60, 90];

  /* ---------- Время на циферблате ---------- */
  const clock = U.fmtClock;
  const w24 = h => ((h % 24) + 24) % 24;
  const sleepLen = (bed, wake) => w24(wake - bed) || 24;
  const midOf = (bed, wake) => w24(bed + sleepLen(bed, wake) / 2);
  const circ = (a, b) => { const d = w24(a - b); return d > 12 ? d - 24 : d; };   // a − b по кругу, (−12; 12]
  const fromTime = s => { const [h, m] = String(s || '').split(':').map(Number); return Number.isFinite(h) ? h + (m || 0) / 60 : null; };
  const nowRounded = () => Math.round(U.nowHours() * 12) / 12;   // до 5 минут
  const num = (v, d = 2) => v.toFixed(d).replace('.', ',');

  /* ---------- Компоненты модели ---------- */
  // Устойчивый режим: давление сна при пробуждении, если такой график повторяется изо дня в день
  function wakeS(sleep) {
    const a = Math.exp(-(24 - sleep) / P.tauR);
    const b = Math.exp(-sleep / P.tauD);
    return (b * (1 - a)) / (1 - a * b);
  }
  function circadian(t, shift) {
    const w = (2 * Math.PI) / 24;
    return Math.cos(w * (t - P.acro - shift)) + P.h12Amp * Math.cos(2 * w * (t - P.h12Phase - shift));
  }
  // Фармакокинетика Бейтмана (однокамерная модель, F = 1); дозы складываются
  function caffeine(dose, h) {
    if (h < 0 || dose <= 0) return 0;
    const ke = Math.LN2 / P.half, ka = P.ka;
    return (dose * ka) / (ka - ke) * (Math.exp(-ke * h) - Math.exp(-ka * h));
  }
  const toPct = x => U.clamp(((x - P.normMin) / P.normRange) * 100, 0, 100);

  /* ---------- График сна, хронотип и социальный джетлаг (MCTQ) ---------- */
  function todayDay() {
    const d = S().day;
    return d && d.key === U.todayKey() ? d : { key: U.todayKey(), type: null, drinks: [], naps: [] };
  }
  function ensureDay() {
    const k = U.todayKey();
    if (!S().day || S().day.key !== k) S().day = { key: k, type: null, drinks: [], naps: [] };
    return S().day;
  }
  // Тип дня: выбранный вручную на сегодня или по календарю выходных
  function typeOf(date, p) {
    const d = S().day;
    if (d && d.type && d.key === U.todayKey(date)) return d.type;
    return p.freeDays.includes(date.getDay()) ? 'free' : 'week';
  }
  // Roenneberg et al., 2003; 2012: середина сна в выходные с поправкой на «отсыпание»
  function chronoOf(p) {
    const SDw = sleepLen(p.week.bed, p.week.wake), SDf = sleepLen(p.free.bed, p.free.wake);
    const nf = p.freeDays.length;
    const SDweek = (SDw * (7 - nf) + SDf * nf) / 7;
    const MSW = midOf(p.week.bed, p.week.wake), MSF = midOf(p.free.bed, p.free.wake);
    const MSFsc = SDf > SDw ? w24(MSF - (SDf - SDweek) / 2) : MSF;
    const v = MSFsc < 12 ? MSFsc : MSFsc - 24;
    return { SDw, SDf, SDweek, MSW, MSF, MSFsc, jet: Math.abs(circ(MSF, MSW)), shift: circ(MSFsc, P.refMid), type: CHRONO.find(c => v <= c.max) };
  }

  /* ---------- Модель дня ---------- */
  function compute(p, date = new Date()) {
    const ch = chronoOf(p);
    const pers = p.personal && p.personal.active ? p.personal.shift || 0 : 0;
    const phase = ch.shift + pers;
    const yest = new Date(date); yest.setDate(date.getDate() - 1);
    const tomo = new Date(date); tomo.setDate(date.getDate() + 1);
    const tType = typeOf(date, p), yS = p[typeOf(yest, p)], tS = p[tType], nS = p[typeOf(tomo, p)];
    const day = todayDay();

    // Ночь перед днём подчиняется графику этого дня (как в MCTQ): воскресный вечер — по будням
    const wake = tS.wake;
    const sleepLast = sleepLen(tS.bed, tS.wake);
    const bed = wake + (w24(nS.bed - wake) || 24);
    // Давление сна утром: устойчивый режим вчерашнего дня → вчерашнее бодрствование → прошлая ночь
    const awakeY = w24(tS.bed - yS.wake) || 24;
    const Sb = 1 - (1 - wakeS(sleepLen(yS.bed, yS.wake))) * Math.exp(-awakeY / P.tauR);
    const S0 = Sb * Math.exp(-sleepLast / P.tauD);
    const debt = Math.max(0, P.idealSleep - sleepLast) * P.debtK;

    const naps = (day.naps || [])
      .map(n => { const s = wake + w24(n.t - wake); return { id: n.id, s, e: s + n.dur / 60, dur: n.dur }; })
      .filter(n => n.e <= bed)
      .sort((a, b) => a.s - b.s);
    const drinks = (day.drinks || []).map(d => ({ id: d.id, kind: d.kind, mg: d.mg, t: d.t < wake - 3 ? d.t + 24 : d.t }));

    // Переходы сон ↔ бодрствование внутри окна; между ними S меняется экспоненциально
    const bedMark = { t: bed, asleep: true };
    const marks = naps.flatMap(n => [{ t: n.s, asleep: true }, { t: n.e, asleep: false, nap: n }]).concat(bedMark).sort((a, b) => a.t - b.t);
    let segT = wake, segS = S0, asleep = false, mi = 0, napEnd = null, napAmp = 0, Sbed = null;
    const Sat = t => (asleep ? segS * Math.exp(-(t - segT) / P.tauD) : 1 - (1 - segS) * Math.exp(-(t - segT) / P.tauR));

    const pts = [];
    const n = Math.round(24 / P.step);
    for (let i = 0; i <= n; i++) {
      const t = wake + i * P.step;
      while (mi < marks.length && marks[mi].t <= t + 1e-9) {
        const mk = marks[mi++];
        segS = Sat(mk.t); segT = mk.t; asleep = mk.asleep;
        if (mk === bedMark) Sbed = segS;
        // после дневного сна — своя инерция: 10 минут почти без неё, от 30 минут — как утром (Brooks & Lack, 2006)
        if (mk.nap) { napEnd = mk.t; napAmp = P.inAmp * U.clamp((mk.nap.dur - 10) / 20, 0, 1); }
      }
      const Sv = Sat(t);
      const awake = !asleep;
      const Cv = circadian(t, phase);
      const W = awake ? -P.inAmp * Math.exp(-(t - wake) / P.inTau) - (napEnd != null ? napAmp * Math.exp(-(t - napEnd) / P.inTau) : 0) : 0;
      let mg = 0;
      drinks.forEach(d => { mg += caffeine(d.mg, t - d.t); });
      const cafEff = (P.cafMax * mg) / (mg + P.ec50);
      const nc = -Sv + W - debt + cafEff;   // всё, кроме циркадного сигнала
      pts.push({
        t, i, S: Sv, C: Cv, W, mg, awake, nap: asleep && t < bed, nc,
        E: awake ? toPct(P.wC * Cv + nc) : null,
        Ebase: awake ? toPct(P.wC * Cv + nc - cafEff) : null
      });
    }

    const work = pts.filter(q => q.awake && q.t >= wake + 0.5);
    let cafAtBed = 0;
    drinks.forEach(d => { cafAtBed += caffeine(d.mg, bed - d.t); });
    const m = {
      profile: JSON.parse(JSON.stringify(p)), date: U.todayKey(date),
      type: tType, chrono: ch, phase, personalShift: pers,
      wake, bed, sleep: sleepLast, debt, step: P.step,
      S0, Sbed: Sbed == null ? 1 - (1 - S0) * Math.exp(-(bed - wake) / P.tauR) : Sbed,
      pts, naps, drinks,
      dlmo: bed - 2,           // вечерний режим: примерно с начала выработки мелатонина, за 2 ч до сна
      review: bed - 0.75,
      wmz: [bed - 3.5, bed - 2],
      jet: ch.jet,
      meanE: U.avg(work.map(q => q.E)),
      cafAtBed,
      cafCutoff: bed - 6       // за 6 ч до сна кофеин ещё заметно сокращает сон (Drake et al., 2013)
    };
    m.windows = findWindows(m);
    return m;
  }

  /* ---------- Окна дня: пики и спад ---------- */
  function findWindows(m) {
    const aw = m.pts.filter(q => q.awake && q.t >= m.wake + 1 && q.t <= m.bed - 0.75);
    if (aw.length < 12) return {};
    const sm = aw.map((q, k) => U.avg(aw.slice(Math.max(0, k - 2), k + 3).map(z => z.E)));
    const W = 6;
    const maxima = [], minima = [];
    for (let k = 1; k < aw.length - 1; k++) {
      let isMax = true, isMin = true, lo = Infinity, hi = -Infinity;
      for (let j = Math.max(0, k - W); j <= Math.min(aw.length - 1, k + W); j++) {
        lo = Math.min(lo, sm[j]); hi = Math.max(hi, sm[j]);
        if (j === k) continue;
        if (sm[j] > sm[k]) isMax = false;
        if (sm[j] < sm[k]) isMin = false;
      }
      // экстремум должен быть «выраженным», иначе плато (например, 0% при сильном недосыпе) даст ложные пики
      if (isMax && sm[k] > lo + 1.5) maxima.push(k);
      if (isMin && sm[k] < hi - 1.5 && k > W && k < aw.length - 1 - W) minima.push(k);
    }
    const dedupe = arr => arr.filter((k, i) => i === 0 || k - arr[i - 1] > 3);
    let mx = dedupe(maxima);
    const mn = dedupe(minima);
    if (!mx.length) { let bi = 0; sm.forEach((v, k) => { if (v > sm[bi]) bi = k; }); mx = [bi]; }
    const peakObj = k => {
      const v = sm[k];
      let a = k, b = k;
      while (a > 0 && sm[a - 1] >= v - 4) a--;
      while (b < aw.length - 1 && sm[b + 1] >= v - 4) b++;
      return { t: aw[k].t, E: aw[k].E, start: aw[a].t, end: aw[b].t };
    };
    const peak1 = peakObj(mx[0]);
    let peak2 = null, dip = null;
    if (mx.length > 1) {
      const k2 = mx[mx.length - 1];
      if (aw[k2].t - aw[mx[0]].t >= 3) {
        peak2 = peakObj(k2);
        const between = mn.filter(k => k > mx[0] && k < k2);
        if (between.length) { const kd = between.reduce((a, b) => (sm[b] < sm[a] ? b : a)); dip = { t: aw[kd].t, E: aw[kd].E }; }
      }
    }
    if (!dip) {
      const mid = aw.map((q, k) => k).filter(k => aw[k].t > peak1.end && aw[k].t < m.bed - 3);
      if (mid.length) {
        const kd = mid.reduce((a, b) => (sm[b] < sm[a] ? b : a));
        if (sm[kd] < peak1.E - 4) dip = { t: aw[kd].t, E: aw[kd].E };
      }
    }
    return { peak1, peak2, dip };
  }

  /* ---------- Состояние модуля ---------- */
  let model = null;
  let chart = null;
  let showCheckins = true;

  function nowOnTimeline() {
    let now = U.nowHours();
    if (model && now < model.wake) now += 24;
    return now;
  }
  function interp(t, key) {
    if (!model) return null;
    const x = (t - model.wake) / model.step;
    const i = Math.floor(x);
    const a = model.pts[i], b = model.pts[Math.min(model.pts.length - 1, i + 1)];
    if (!a || a[key] == null) return null;
    if (!b || b[key] == null) return a[key];
    return U.lerp(a[key], b[key], x - i);
  }
  const energyAt = t => interp(t, 'E');

  function phaseNow() {
    const m = model;
    if (!m) return { id: 'none', name: '—', desc: '' };
    const t = nowOnTimeline();
    const w = m.windows;
    if (t >= m.bed) return { id: 'sleep', name: 'Время сна', desc: 'По вашему графику сейчас ночь. Во сне спадает давление сна, а мозг закрепляет то, что вы узнали за день. Лучшее решение — спать.' };
    if (m.naps.some(n => t >= n.s && t < n.e)) return { id: 'nap', name: 'Дневной сон', desc: 'Короткий сон снижает давление сна. 10–20 минут бодрят почти сразу, после 30 минут и дольше нужно время, чтобы проснуться.' };
    if (t < m.wake + 0.75) return { id: 'wake', name: 'Пробуждение', desc: 'Инерция сна ещё снижает ясность: первые 30–40 минут мозг разгоняется. Свет, вода и движение ускорят разгон.' };
    if (w.peak1 && t >= w.peak1.start && t <= w.peak1.end) return { id: 'peak', name: 'Пик бдительности', desc: 'Рабочая память и контроль внимания сейчас на максимуме. Время для самой сложной задачи дня.' };
    if (w.peak2 && t >= w.peak2.start && t <= w.peak2.end) return { id: 'peak2', name: 'Второе дыхание', desc: 'Вечерний подъём циркадного сигнала. Подходит для творческих задач, обсуждений и повторения.' };
    if (w.dip && Math.abs(t - w.dip.t) <= 1) return { id: 'dip', name: 'Послеобеденный спад', desc: '12-часовая составляющая суточного ритма и накопленное давление сна дают провал. Рутина, прогулка, свет или дневной сон на 10–20 минут.' };
    if (t >= m.dlmo - 0.25) return { id: 'dlmo', name: 'Вечер: пора замедляться', desc: 'До сна около двух часов. Приглушите свет и экраны, оставьте лёгкие дела — повторение карточек хорошо закрывает день.' };
    if (t >= m.wmz[0] && t < m.wmz[1]) return { id: 'wmz', name: 'Зона поддержания бодрствования', desc: 'Циркадный сигнал бодрствования максимален — заснуть сейчас трудно, а работать ещё можно. Не тратьте её на ленту.' };
    const slope = (energyAt(t + 0.25) || 0) - (energyAt(Math.max(m.wake, t - 0.25)) || 0);
    return slope >= 0
      ? { id: 'rise', name: 'Нарастание бдительности', desc: 'Ресурс растёт. Хорошее время для разогрева: план дня, обучение, задачи средней сложности.' }
      : { id: 'fall', name: 'Плавное снижение', desc: 'Ресурс постепенно снижается. Переходите к задачам попроще и делайте перерывы чаще.' };
  }

  /** События дня для умных уведомлений. */
  function events() {
    const m = model;
    if (!m) return [];
    const w = m.windows;
    const ev = [];
    if (w.peak1) ev.push({ id: 'peak1', t: w.peak1.start - 0.25, title: '🚀 Скоро пик бдительности', body: `С ${clock(w.peak1.start)} до ${clock(w.peak1.end)} — лучшее окно для глубокой работы.`, view: 'focus', icon: '🚀' });
    if (w.dip) ev.push({ id: 'dip', t: w.dip.t - 0.5, title: '📉 Послеобеденный спад', body: 'Энергия снижается: рутинные задачи, прогулка или физиологический вздох.', view: 'recovery', icon: '📉' });
    if (w.peak2) ev.push({ id: 'peak2', t: w.peak2.start - 0.25, title: '🌤️ Второе дыхание', body: 'Вечерний подъём бдительности — подходит для творческих задач и повторения.', view: 'focus', icon: '🌤️' });
    if (todayObs().filter(o => o.v != null).length < 2) ev.push({ id: 'checkin', t: m.wake + 3, window: 1, title: '🙂 Как вы сейчас?', body: 'Одна отметка самочувствия — и модель энергии точнее подстроится под вас.', view: 'bio', icon: '🙂' });
    if (m.drinks.length) ev.push({ id: 'caf', t: m.cafCutoff - 0.25, title: '☕ Последний кофеин', body: `После ${clock(m.cafCutoff)} кофеин заметно сократит глубокий сон: до отбоя меньше 6 часов.`, view: 'bio', icon: '☕' });
    ev.push({ id: 'dlmo', t: m.dlmo - 1, title: '🌙 Скоро вечерний режим', body: `С ${clock(m.dlmo)} — приглушённый тёплый свет и меньше экранов. Bio-Night убирает синий оттенок интерфейса.`, view: 'recovery', icon: '🌙' });
    ev.push({ id: 'review', t: m.review, title: '🧠 Пред-сонное повторение', body: 'Повторите карточки сейчас — медленный сон закрепит их в долговременной памяти.', view: 'notebook', icon: '🧠', window: 0.75 });
    ev.push({ id: 'bed', t: m.bed - 0.25, title: '😴 Пора готовиться ко сну', body: `Отбой по плану в ${clock(m.bed)}. Экран — в сторону.`, icon: '😴' });
    return ev;
  }

  /* ---------- Личная подстройка по отметкам ---------- */
  const todayObs = () => (S().checkins || []).filter(o => U.todayKey(new Date(o.ts)) === U.todayKey());

  function pointAt(t) {
    if (!model) return null;
    const x = (t - model.wake) / model.step, i = Math.floor(x);
    const a = model.pts[i], b = model.pts[Math.min(model.pts.length - 1, i + 1)];
    if (!a) return null;
    if (!a.awake || !b || !b.awake) return { awake: false };
    return { awake: true, nc: U.lerp(a.nc, b.nc, x - i) };
  }

  function pearson(a, b) {
    const n = a.length;
    if (n < 3) return 0;
    const ma = U.avg(a), mb = U.avg(b);
    let sab = 0, saa = 0, sbb = 0;
    for (let i = 0; i < n; i++) { const da = a[i] - ma, db = b[i] - mb; sab += da * db; saa += da * da; sbb += db * db; }
    return saa > 1e-12 && sbb > 1e-12 ? sab / Math.sqrt(saa * sbb) : 0;
  }

  // Источник наблюдения и его значение «больше — бодрее»: отметка 1–5, PVT (мс) или тест тренажёра (k, y)
  const srcOf = o => (o.v != null ? 'v' : o.rt != null ? 'rt' : o.k || null);
  const valOf = o => (o.v != null ? o.v : o.rt != null ? -o.rt : o.y);

  /**
   * Подбор личного сдвига ритма. Для каждого наблюдения сохранено всё, кроме
   * циркадного сигнала (nc), поэтому прогноз при сдвиге d пересчитывается точно.
   * Шкалы у источников разные (отметки 1–5, реакция в мс): внутри каждого
   * источника переводим значения в z-оценки, затем ищем сдвиг с наибольшей
   * корреляцией Пирсона.
   */
  function fit() {
    const obs = (S().checkins || []).filter(o => o.nc != null && o.tl != null && srcOf(o) && Number.isFinite(valOf(o)));
    const tls = obs.map(o => o.tl);
    const res = {
      active: false, shift: 0, r: null, r0: null, n: obs.length,
      days: new Set(obs.map(o => U.todayKey(new Date(o.ts)))).size,
      span: tls.length ? Math.max(...tls) - Math.min(...tls) : 0
    };
    if (res.n < P.fitMin || res.days < 2 || res.span < P.fitSpan) return res;
    const z = new Array(obs.length).fill(null);
    const groups = {};
    obs.forEach((o, i) => { (groups[srcOf(o)] = groups[srcOf(o)] || []).push(i); });
    Object.values(groups).forEach(idx => {
      if (idx.length < 3) return;
      const vals = idx.map(i => valOf(obs[i]));
      const mu = U.avg(vals), sd = Math.sqrt(U.avg(vals.map(x => (x - mu) * (x - mu))));
      if (sd < 1e-9) return;
      idx.forEach((i, k) => { z[i] = (vals[k] - mu) / sd; });
    });
    const use = obs.map((o, i) => ({ o, z: z[i] })).filter(x => x.z != null);
    if (use.length < P.fitMin) return res;
    const ys = use.map(x => x.z);
    const rAt = d => pearson(use.map(({ o }) => toPct(P.wC * circadian(o.tl, o.sh + d) + o.nc)), ys);
    let best = { d: 0, r: rAt(0) };
    for (let d = -2; d <= 2 + 1e-9; d += 0.25) {
      const r = rAt(d);
      if (r > best.r + 1e-9) best = { d, r };
    }
    res.active = true;
    res.r0 = rAt(0);
    res.r = best.r;
    // сдвиг принимаем, только если он заметно улучшает совпадение — иначе это шум
    res.shift = best.r - res.r0 >= 0.05 ? best.d : 0;
    if (!res.shift) res.r = res.r0;
    return res;
  }

  /** Сохраняет наблюдение вместе с прогнозом модели без циркадной части. */
  function observe(o) {
    const m = model;
    if (!m) return null;
    const t = nowOnTimeline();
    const q = pointAt(t);
    const ok = !!(q && q.awake);
    const rec = Object.assign({ ts: Date.now(), tl: ok ? +t.toFixed(3) : null, nc: ok ? +q.nc.toFixed(4) : null, sh: +m.chrono.shift.toFixed(3) }, o);
    S().checkins = (S().checkins || []).concat(rec).slice(-300);
    const before = !!(S().profile.personal && S().profile.personal.active);
    S().profile.personal = fit();
    NF.store.save();
    if (S().profile.personal.active && !before) NF.game.unlock('personal');
    return rec;
  }

  function checkin(v) {
    const a = ALERT.find(x => x.v === +v);
    if (!a || !model) return;
    const rec = observe({ v: a.v });
    NF.store.logActivity('checkin', 1);
    if (S().checkins.filter(o => o.v != null).length >= 10) NF.game.unlock('checkin10');
    const e = energyNow();
    U.toast(rec && rec.tl != null
      ? `Отмечено: ${a.name.toLowerCase()}. Модель сейчас показывает ${Math.round(e)}%.`
      : `Отмечено: ${a.name.toLowerCase()}. По вашему графику сейчас время сна, поэтому отметка не пойдёт в подстройку.`, { title: 'Самочувствие', icon: a.icon });
    recompute(true);
    NF.bus.emit('checkin:changed');
  }

  /** Результат PVT как объективное наблюдение (медиана реакции, мс). */
  function observePvt(rt) {
    if (!(rt > 0)) return;
    observe({ rt: Math.round(rt) });
    recompute(false);
    NF.bus.emit('checkin:changed');
  }

  /** Результат теста тренажёра как наблюдение: k — тест, y — значение «больше — лучше». */
  function observeScore(k, y) {
    if (!k || !Number.isFinite(y)) return;
    observe({ k, y: Math.round(y * 1000) / 1000 });
    recompute(false);
    NF.bus.emit('checkin:changed');
  }

  /** Пересчитать личную поправку по всем сохранённым наблюдениям (после импорта или очистки). */
  function refit() {
    S().profile.personal = fit();
    NF.store.save();
    recompute(false);
    NF.bus.emit('checkin:changed');
    return S().profile.personal;
  }

  function checkinButtons() {
    // длинное слово получает мягкий перенос: на узком телефоне «Нормально» иначе вылезает за кнопку
    const label = n => (/^\S{8,}$/.test(n) ? n.slice(0, 3) + '­' + n.slice(3) : n);
    return ALERT.map(a => `<button class="checkin-btn" data-checkin="${a.v}" title="${a.name}"><span class="emo">${a.icon}</span><span>${label(a.name)}</span></button>`).join('');
  }

  function personalStatus() {
    const pr = S().profile.personal || {};
    if (!pr.active) {
      if ((pr.n || 0) < P.fitMin) return `Отметок для подстройки: ${pr.n || 0} из ${P.fitMin}. Отмечайтесь 3–4 раза в день в разное время — после этого модель подстроится под ваш ритм.`;
      if ((pr.days || 0) < 2) return 'Нужны отметки хотя бы за два разных дня.';
      return 'Отмечайтесь в разное время дня — утром, днём и вечером: модели нужен разброс хотя бы в 4 часа.';
    }
    const r = v => (v == null ? '—' : num(v));
    if (!pr.shift) return `Модель совпадает с вашими отметками (r = ${r(pr.r)} по ${pr.n} наблюдениям) — поправка не нужна.`;
    return `Ваш ритм сдвинут на ${U.fmtHours(Math.abs(pr.shift))} ${pr.shift > 0 ? 'позже' : 'раньше'}, чем следует из графика сна. С поправкой модель лучше совпадает с отметками: r ${r(pr.r0)} → ${r(pr.r)} по ${pr.n} наблюдениям.`;
  }

  /* ---------- Плагин Chart.js: сон, вечер, пики, отметки, «сейчас» ---------- */
  const bandsPlugin = {
    id: 'nfBands',
    beforeDatasetsDraw(ch, args, opts) {
      const m = model;
      if (!m || !ch.chartArea) return;
      const { ctx, chartArea: a, scales: { x } } = ch;
      ctx.save();
      const band = (t1, t2, al1, al2, label) => {
        const x1 = Math.max(a.left, x.getPixelForValue(t1)), x2 = Math.min(a.right, x.getPixelForValue(t2));
        if (x2 <= x1) return;
        const g = ctx.createLinearGradient(x1, 0, x2, 0);
        g.addColorStop(0, U.color('accent2', al1));
        g.addColorStop(1, U.color('accent2', al2));
        ctx.fillStyle = g;
        ctx.fillRect(x1, a.top, x2 - x1, a.bottom - a.top);
        if (label && x2 - x1 > 34) {
          ctx.font = '600 10px Inter, sans-serif';
          ctx.textBaseline = 'top';
          ctx.fillStyle = U.color('muted', 0.95);
          ctx.fillText(label, x1 + 8, a.top + 6);
        }
      };
      band(m.bed, m.wake + 24, 0.06, 0.18, 'СОН');
      m.naps.forEach(n => band(n.s, n.e, 0.16, 0.16, ''));
      if (opts && opts.full) {
        const x1 = x.getPixelForValue(m.wmz[0]), x2 = x.getPixelForValue(m.wmz[1]);
        ctx.fillStyle = U.color('c4', 0.06);
        ctx.fillRect(x1, a.top, x2 - x1, a.bottom - a.top);
        const vline = (t, col, label, row) => {
          const xx = x.getPixelForValue(t);
          ctx.strokeStyle = col; ctx.lineWidth = 1; ctx.setLineDash([3, 4]);
          ctx.beginPath(); ctx.moveTo(xx, a.top); ctx.lineTo(xx, a.bottom); ctx.stroke(); ctx.setLineDash([]);
          ctx.font = '600 10px Inter, sans-serif';
          ctx.fillStyle = col; ctx.textBaseline = 'top';
          ctx.textAlign = xx > a.right - 50 ? 'right' : 'left';
          ctx.fillText(label, xx + (ctx.textAlign === 'right' ? -4 : 4), a.top + 20 + row * 14);
          ctx.textAlign = 'left';
        };
        vline(m.dlmo, U.color('accent2', 0.9), 'вечер', 0);
        vline(m.review, U.color('c3', 0.9), 'повтор', 1);
      }
      ctx.restore();
    },
    afterDatasetsDraw(ch, args, opts) {
      const m = model;
      if (!m || !ch.chartArea) return;
      const { ctx, chartArea: a, scales: { x, y } } = ch;
      ctx.save();
      if (opts && opts.full) {
        [['peak1', 'пик'], ['peak2', '2-е дыхание'], ['dip', 'спад']].forEach(([k, label]) => {
          const w = m.windows[k];
          if (!w) return;
          const px = x.getPixelForValue(w.t), py = y.getPixelForValue(w.E);
          ctx.fillStyle = U.color(k === 'dip' ? 'warn' : 'accent');
          ctx.beginPath(); ctx.arc(px, py, 4.5, 0, Math.PI * 2); ctx.fill();
          ctx.strokeStyle = U.color('ink', 0.9); ctx.lineWidth = 1.5; ctx.stroke();
          ctx.font = '600 10px Inter, sans-serif'; ctx.textAlign = 'center';
          ctx.textBaseline = k === 'dip' ? 'top' : 'bottom';
          ctx.fillStyle = U.color('ink', 0.92);
          ctx.fillText(label, px, k === 'dip' ? py + 9 : py - 9);
        });
        // ваши отметки: 1 «выжат» → 10%, 5 «на пике» → 90%
        if (showCheckins) {
          todayObs().forEach(o => {
            if (o.v == null || o.tl == null) return;
            const px = x.getPixelForValue(o.tl), py = y.getPixelForValue(10 + (o.v - 1) * 20);
            if (px < a.left || px > a.right) return;
            ctx.fillStyle = U.color('c3');
            ctx.beginPath(); ctx.arc(px, py, 5, 0, Math.PI * 2); ctx.fill();
            ctx.strokeStyle = U.color('bg0'); ctx.lineWidth = 2; ctx.stroke();
            ctx.font = '13px sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'bottom';
            ctx.fillText(ALERT[o.v - 1].icon, px, py - 7);
          });
        }
      }
      const t = nowOnTimeline();
      const xn = x.getPixelForValue(t);
      if (xn >= a.left && xn <= a.right) {
        ctx.strokeStyle = U.color('ink', 0.7); ctx.lineWidth = 1.5;
        ctx.beginPath(); ctx.moveTo(xn, a.top); ctx.lineTo(xn, a.bottom); ctx.stroke();
        const e = energyAt(t);
        if (e != null && ch.data.datasets[0] && ch.isDatasetVisible(0)) {
          const yy = y.getPixelForValue(e);
          ctx.fillStyle = U.color('ink');
          ctx.beginPath(); ctx.arc(xn, yy, 5, 0, Math.PI * 2); ctx.fill();
          ctx.strokeStyle = U.color('accent'); ctx.lineWidth = 3; ctx.stroke();
        }
        // подпись «сейчас» — плашкой внизу графика, чтобы не спорить с подписями пиков
        const label = 'СЕЙЧАС ' + clock(U.nowHours());
        ctx.font = '700 10px "JetBrains Mono", monospace';
        const tw = ctx.measureText(label).width + 12;
        const right = xn > a.right - tw - 8;
        const bx = right ? xn - tw - 6 : xn + 6, by = a.bottom - 22;
        ctx.fillStyle = U.color('bg0', 0.85);
        ctx.strokeStyle = U.color('ink', 0.35);
        ctx.lineWidth = 1;
        ctx.beginPath();
        if (ctx.roundRect) ctx.roundRect(bx, by, tw, 17, 8); else ctx.rect(bx, by, tw, 17);
        ctx.fill(); ctx.stroke();
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillStyle = U.color('ink', 0.95);
        ctx.fillText(label, bx + tw / 2, by + 9);
      }
      ctx.restore();
    }
  };

  /* ---------- График ---------- */
  const evenHourTicks = axis => {
    const out = [];
    for (let v = Math.ceil(axis.min); v <= axis.max; v++) if (v % 2 === 0) out.push({ value: v });
    axis.ticks = out;
  };

  function buildChart() {
    if (chart || !U.hasChart() || !U.byId('bio-chart')) return;
    chart = new Chart(U.byId('bio-chart'), {
      type: 'line',
      data: {
        datasets: [
          { label: 'Энергия', data: [], borderWidth: 3, tension: 0.35, pointRadius: 0, pointHoverRadius: 4, fill: 'origin', order: 1 },
          { label: 'Без кофеина', data: [], borderWidth: 1.5, borderDash: [5, 4], tension: 0.35, pointRadius: 0, order: 2 },
          { label: 'Давление сна', data: [], borderWidth: 2, borderDash: [7, 5], tension: 0.3, pointRadius: 0, order: 3, hidden: true }
        ]
      },
      options: {
        responsive: true, maintainAspectRatio: false, parsing: false, normalized: true,
        animation: { duration: 350 },
        interaction: { mode: 'index', intersect: false },
        layout: { padding: { top: 6 } },
        scales: {
          x: { type: 'linear', min: 0, max: 24, afterBuildTicks: evenHourTicks, ticks: { callback: v => clock(v), maxRotation: 0, autoSkipPadding: 12 }, grid: { color: U.color('ink', 0.05) }, border: { display: false } },
          y: { min: 0, max: 100, ticks: { stepSize: 25, callback: v => v + '%' }, grid: { color: U.color('ink', 0.05) }, border: { display: false } }
        },
        plugins: {
          legend: { display: false },
          nfBands: { full: true },
          tooltip: {
            filter: item => item.parsed.y != null,
            padding: 10, cornerRadius: 10, borderWidth: 1,
            callbacks: {
              title: items => (items.length ? clock(items[0].parsed.x) : ''),
              label: item => ` ${['Энергия', 'Без кофеина', 'Давление сна'][item.datasetIndex]}: ${Math.round(item.parsed.y)}%`
            }
          }
        }
      },
      plugins: [bandsPlugin]
    });
    applyColors();
  }

  function applyColors() {
    if (!chart) return;
    const grid = U.color('ink', 0.05), tick = U.color('muted', 0.9);
    Object.values(chart.options.scales).forEach(s => { if (s.grid) s.grid.color = grid; if (s.ticks) s.ticks.color = tick; });
    const tt = chart.options.plugins.tooltip;
    tt.backgroundColor = U.color('bg1', 0.96); tt.borderColor = U.color('ink', 0.15); tt.titleColor = U.color('ink'); tt.bodyColor = U.color('ink', 0.9);
    const d = chart.data.datasets;
    d[0].borderColor = U.color('accent');
    d[0].backgroundColor = ctx => {
      const area = ctx.chart.chartArea;
      if (!area) return U.color('accent', 0.15);
      const g = ctx.chart.ctx.createLinearGradient(0, area.top, 0, area.bottom);
      g.addColorStop(0, U.color('accent', 0.38));
      g.addColorStop(1, U.color('accent', 0.0));
      return g;
    };
    d[1].borderColor = U.color('warn', 0.9);
    d[2].borderColor = U.color('accent2', 0.95);
  }

  function updateChart(animate = true) {
    const m = model;
    if (!m || !chart) return;
    chart.options.scales.x.min = m.wake;
    chart.options.scales.x.max = m.wake + 24;
    const d = chart.data.datasets;
    d[0].data = m.pts.map(q => ({ x: q.t, y: q.E }));
    d[1].data = m.drinks.length ? m.pts.map(q => ({ x: q.t, y: q.Ebase })) : [];
    d[2].data = m.pts.map(q => ({ x: q.t, y: q.S * 100 }));
    chart.update(animate ? undefined : 'none');
  }

  /* ---------- Отрисовка экрана ---------- */
  const typeName = t => (t === 'free' ? 'выходной' : 'будний день');

  function renderAll() {
    const m = model;
    if (!m) return;
    const p = S().profile, w = m.windows, ch = m.chrono;
    const nDr = m.drinks.length;
    U.setText('bio-chart-sub', `Сегодня ${typeName(m.type)} · подъём ${clock(m.wake)} · отбой ${clock(m.bed)} · сон прошлой ночью ${U.fmtHours(m.sleep)}` +
      (nDr ? ` · кофеин: ${nDr} ${U.plural(nDr, 'напиток', 'напитка', 'напитков')}` : '') + (m.naps.length ? ' · дневной сон' : ''));
    U.setText('bio-chrono-chip', ch.type.short);

    const chips = [
      ['☀️', 'Пробуждение', `${clock(m.wake)}–${clock(m.wake + 0.75)}`],
      w.peak1 ? ['🚀', 'Пик бдительности', `${clock(w.peak1.start)}–${clock(w.peak1.end)}`] : null,
      w.dip ? ['📉', 'Послеобеденный спад', `${clock(w.dip.t - 0.75)}–${clock(w.dip.t + 0.75)}`] : null,
      w.peak2 ? ['🌤️', 'Второе дыхание', `${clock(w.peak2.start)}–${clock(w.peak2.end)}`] : null,
      ['☕', 'Последний кофеин', `до ${clock(m.cafCutoff)}`],
      ['🌙', 'Вечерний режим', `с ${clock(m.dlmo)}`],
      ['🧠', 'Повтор карточек', clock(m.review)],
      ['😴', 'Отбой', clock(m.bed)]
    ].filter(Boolean);
    U.byId('bio-windows').innerHTML = chips.map(([i, n, v]) => `<div class="window-chip"><span class="emo">${i}</span><span class="text-muted">${n}</span><b class="ml-auto">${v}</b></div>`).join('');

    // График сна
    [['bio-week-bed', p.week.bed], ['bio-week-wake', p.week.wake], ['bio-free-bed', p.free.bed], ['bio-free-wake', p.free.wake]].forEach(([id, v]) => {
      const el = U.byId(id);
      if (el && document.activeElement !== el) el.value = clock(v);
    });
    U.setText('bio-week-len', U.fmtHours(ch.SDw));
    U.setText('bio-free-len', U.fmtHours(ch.SDf));
    U.byId('bio-free-days').innerHTML = DAYS.map(([d, n]) => `<button class="chip chip-btn" data-day="${d}" aria-pressed="${p.freeDays.includes(d)}">${n}</button>`).join('');
    const auto = p.freeDays.includes(new Date().getDay()) ? 'free' : 'week';
    const cur = todayDay().type || 'auto';
    U.byId('bio-today-type').innerHTML = [['auto', `Авто: ${auto === 'free' ? 'выходной' : 'будний'}`], ['week', 'Будний'], ['free', 'Выходной']]
      .map(([k, n]) => `<button data-type="${k}" aria-pressed="${cur === k}">${n}</button>`).join('');
    const jet = ch.jet;
    const jetNote = jet < 0.5 ? 'график почти не сдвигается — отлично' : jet < 1 ? 'небольшой сдвиг' : jet < 2 ? 'заметный: начало недели даётся тяжелее' : 'сильный: как перелёт через часовые пояса каждую неделю';
    const box = (k, v, s) => `<div class="stat-box"><div class="k">${k}</div><div class="v !text-lg">${v}</div><div class="s">${s}</div></div>`;
    U.byId('bio-sleep-stats').innerHTML = [
      box('Социальный джетлаг', jet < 0.25 ? '0 ч' : U.fmtHours(jet), jetNote),
      box('Хронотип', ch.type.name, `середина сна в выходные ${clock(ch.MSFsc)}${ch.SDf > ch.SDw ? ' с поправкой на отсыпание' : ''}`),
      box('Сон в среднем', U.fmtHours(ch.SDweek), ch.SDweek < 7 ? 'меньше 7 ч — копится недосып' : ch.SDweek > 9 ? 'больше 9 ч' : 'в норме для взрослого: 7–9 ч'),
      box('Давление сна', `${Math.round(m.S0 * 100)} → ${Math.round(m.Sbed * 100)}%`, 'утром → к отбою')
    ].join('');

    // Кофеин
    const drinks = todayDay().drinks.slice().sort((a, b) => a.t - b.t);
    U.byId('bio-drinks').innerHTML = drinks.length
      ? drinks.map(d => {
        const def = DRINKS.find(x => x.id === d.kind);
        return `<div class="flex items-center gap-3 text-sm"><span class="metric text-xs text-muted w-11 shrink-0">${clock(d.t)}</span><span class="emo">${def ? def.icon : '☕'}</span><span class="flex-1 min-w-0 truncate">${def ? def.name : 'Свой напиток'}</span><span class="metric text-xs">${d.mg} мг</span><button class="icon-btn !w-7 !h-7" data-del-drink="${d.id}" aria-label="Удалить напиток">${U.icon('x')}</button></div>`;
      }).join('')
      : '<div class="text-xs text-muted leading-relaxed">Сегодня кофеина нет. Добавьте напиток, когда выпьете его, — кривая сразу покажет эффект.</div>';
    const cafNow = interp(nowOnTimeline(), 'mg') || 0;
    U.byId('bio-caf-stats').innerHTML = nDr
      ? `В крови сейчас ≈ <b>${Math.round(cafNow)} мг</b> · к отбою ≈ <b>${Math.round(m.cafAtBed)} мг</b> · последняя чашка — до <b>${clock(m.cafCutoff)}</b>` +
        (m.cafAtBed > 50 ? '<div class="callout callout-warn mt-2 text-xs">К отбою останется больше 50 мг: сон станет короче и поверхностнее (Drake et al., 2013).</div>' : '')
      : `Последняя чашка — до <b>${clock(m.cafCutoff)}</b>: позже кофеин заметно мешает глубокому сну.`;

    // Дневной сон
    const naps = todayDay().naps.slice().sort((a, b) => a.t - b.t);
    U.byId('bio-naps').innerHTML = naps.length
      ? naps.map(n => `<div class="flex items-center gap-3 text-sm"><span class="metric text-xs text-muted w-11 shrink-0">${clock(n.t)}</span><span class="emo">😴</span><span class="flex-1">${n.dur} мин</span><button class="icon-btn !w-7 !h-7" data-del-nap="${n.id}" aria-label="Удалить дневной сон">${U.icon('x')}</button></div>`).join('')
      : '';

    renderCheckins();
  }

  function renderCheckins() {
    const all = S().checkins || [];
    const nv = all.filter(o => o.v != null).length;
    U.setText('bio-checkin-count', `${nv} ${U.plural(nv, 'отметка', 'отметки', 'отметок')}`);
    U.setText('bio-personal', personalStatus());
    const obs = todayObs();
    const what = o => (o.v != null ? `<span class="emo">${ALERT[o.v - 1].icon}</span>${ALERT[o.v - 1].name}`
      : o.rt != null ? `<span class="emo">🎯</span>PVT ${o.rt} мс`
        : o.k === 'gng' ? `<span class="emo">🚦</span>Реакция ${Math.round(-o.y)} мс` : '');
    U.byId('bio-checkins-today').innerHTML = obs.slice(-8).map(o => `<span class="chip"><span class="metric">${U.timeOf(o.ts)}</span>${what(o)}</span>`).join('');
    U.byId('bio-checkins-clear').classList.toggle('hidden', !all.length);
  }

  /* ---------- Действия ---------- */
  function addDrink(kind, mg, t) {
    if (!(mg > 0 && mg <= 1000)) { U.toast('Укажите кофеин от 1 до 1000 мг.', { type: 'warn' }); return; }
    if (t == null) { U.toast('Укажите время напитка.', { type: 'warn' }); return; }
    ensureDay().drinks.push({ id: U.uid('dr'), kind, mg: Math.round(mg), t });
    NF.store.save();
    recompute(true);
    const def = DRINKS.find(x => x.id === kind);
    U.toast(`${def ? def.name : 'Свой напиток'} в ${clock(t)}: +${Math.round(mg)} мг. К отбою останется ≈ ${Math.round(model.cafAtBed)} мг.`, { title: 'Кофеин', icon: def ? def.icon : '☕' });
  }

  function addNap(t, dur) {
    const m = model;
    if (t == null || !m) { U.toast('Укажите время дневного сна.', { type: 'warn' }); return; }
    const s = m.wake + w24(t - m.wake);
    if (s + dur / 60 > m.bed) { U.toast(`Дневной сон должен закончиться до отбоя (${clock(m.bed)}).`, { type: 'warn' }); return; }
    ensureDay().naps.push({ id: U.uid('nap'), t, dur });
    NF.store.save();
    recompute(true);
    U.toast(dur <= 20 ? 'Короткий сон бодрит почти сразу и почти не даёт инерции.' : 'После сна дольше 30 минут нужно 20–30 минут, чтобы разогнаться: кривая это учитывает.', { title: `Дневной сон в ${clock(t)} · ${dur} мин`, icon: '😴' });
  }

  function setSchedule(kind, key, v) {
    const p = S().profile;
    const s = Object.assign({}, p[kind], { [key]: v });
    const len = sleepLen(s.bed, s.wake);
    if (len < 3 || len > 14) {
      U.toast(`Сон ${U.fmtHours(len)} похож на ошибку: проверьте время отбоя и подъёма (от 3 до 14 часов).`, { type: 'warn' });
      return false;
    }
    p[kind] = s;
    NF.store.save();
    recompute(true);
    return true;
  }

  let rafPending = false;
  function recompute(animate) {
    model = compute(S().profile);
    bio.model = model;
    if (!rafPending) {
      rafPending = true;
      requestAnimationFrame(() => {
        rafPending = false;
        renderAll();
        updateChart(animate);
        NF.bus.emit('bio:updated', model);
      });
    }
  }

  function energyNow() { return energyAt(nowOnTimeline()); }

  const bio = {
    P, DRINKS, ALERT, model: null,
    compute, chronoOf, nowOnTimeline, energyAt, energyNow,
    sAt: t => interp(t, 'S'),
    cafAt: t => interp(t, 'mg'),
    phaseNow, events, bandsPlugin,
    chronoName: () => (model ? model.chrono.type.name : '—'),
    checkin, observePvt, observeScore, refit, checkinButtons, personalStatus,

    init() {
      S().profile.personal = fit();
      model = compute(S().profile);
      bio.model = model;

      U.byId('bio-checkin').innerHTML = checkinButtons();
      U.byId('bio-checkin').addEventListener('click', e => {
        const b = e.target.closest('[data-checkin]');
        if (b) checkin(+b.dataset.checkin);
      });
      U.byId('bio-checkins-clear').addEventListener('click', () => {
        if (!window.confirm('Удалить все отметки самочувствия и результаты PVT, на которых учится модель? Личная подстройка начнётся заново.')) return;
        S().checkins = [];
        refit();
      });

      [['bio-week-bed', 'week', 'bed'], ['bio-week-wake', 'week', 'wake'], ['bio-free-bed', 'free', 'bed'], ['bio-free-wake', 'free', 'wake']].forEach(([id, kind, key]) => {
        U.byId(id).addEventListener('change', e => {
          const v = fromTime(e.target.value);
          // пустое или неверное время — возвращаем прежнее значение прямо в поле
          if (v == null || !setSchedule(kind, key, v)) e.target.value = clock(S().profile[kind][key]);
        });
      });
      U.byId('bio-free-days').addEventListener('click', e => {
        const b = e.target.closest('[data-day]');
        if (!b) return;
        const d = +b.dataset.day, p = S().profile;
        p.freeDays = p.freeDays.includes(d) ? p.freeDays.filter(x => x !== d) : p.freeDays.concat(d).sort();
        NF.store.save();
        recompute(true);
      });
      U.byId('bio-today-type').addEventListener('click', e => {
        const b = e.target.closest('[data-type]');
        if (!b) return;
        ensureDay().type = b.dataset.type === 'auto' ? null : b.dataset.type;
        NF.store.save();
        recompute(true);
      });

      U.byId('bio-drink-btns').innerHTML = DRINKS.map(d => `<button class="chip chip-btn" data-drink="${d.id}"><span class="emo">${d.icon}</span>${d.name} · ${d.mg} мг</button>`).join('');
      U.byId('bio-drink-btns').addEventListener('click', e => {
        const b = e.target.closest('[data-drink]');
        if (!b) return;
        const d = DRINKS.find(x => x.id === b.dataset.drink);
        addDrink(d.id, d.mg, fromTime(U.byId('bio-drink-time').value));
      });
      U.byId('bio-drink-custom').addEventListener('click', () => addDrink('custom', +U.byId('bio-drink-mg').value, fromTime(U.byId('bio-drink-time').value)));
      U.byId('bio-drinks').addEventListener('click', e => {
        const b = e.target.closest('[data-del-drink]');
        if (!b) return;
        ensureDay().drinks = ensureDay().drinks.filter(d => d.id !== b.dataset.delDrink);
        NF.store.save();
        recompute(true);
      });
      U.byId('bio-nap-dur').innerHTML = NAP_DURS.map(d => `<option value="${d}"${d === 20 ? ' selected' : ''}>${d} мин</option>`).join('');
      U.byId('bio-nap-add').addEventListener('click', () => addNap(fromTime(U.byId('bio-nap-time').value), +U.byId('bio-nap-dur').value));
      U.byId('bio-naps').addEventListener('click', e => {
        const b = e.target.closest('[data-del-nap]');
        if (!b) return;
        ensureDay().naps = ensureDay().naps.filter(n => n.id !== b.dataset.delNap);
        NF.store.save();
        recompute(true);
      });

      U.byId('bio-legend').addEventListener('click', e => {
        const b = e.target.closest('[data-ds]');
        if (!b) return;
        let vis;
        if (b.dataset.ds === 'checkins') { showCheckins = !showCheckins; vis = showCheckins; if (chart) chart.update('none'); }
        else {
          if (!chart) return;
          const i = +b.dataset.ds;
          vis = !chart.isDatasetVisible(i);
          chart.setDatasetVisibility(i, vis);
          chart.update();
        }
        b.setAttribute('aria-pressed', String(vis));
      });

      NF.bus.on('theme:changed', () => { applyColors(); if (chart) chart.update('none'); });
      NF.bus.on('day:changed', () => recompute(false));
      NF.bus.on('tick:minute', () => {
        if (chart && NF.app.current === 'bio') chart.update('none');
        NF.bus.emit('bio:updated', model);
      });
      renderAll();
      NF.bus.emit('bio:updated', model);
    },

    onShow() {
      const t = clock(nowRounded());
      ['bio-drink-time', 'bio-nap-time'].forEach(id => { const el = U.byId(id); if (el) el.value = t; });
      buildChart();
      renderAll();
      updateChart(true);
    }
  };

  NF.bio = bio;
})(window.NF);
