/* ==========================================================================
   NeuroFlow · modules/telemetry.js  (Модуль 02)
   Бесконтактная нейро-телеметрия:
   • Mini-PVT — психомоторная бдительность (время реакции, провалы ≥500 мс, фальстарты);
   • детектор клавиатурного почерка — WPM, доля Backspace, паузы, вариабельность
     интервалов (CV), время удержания клавиш; базовая линия и диагностика;
   • сводный Нейро-индекс усталости (PVT + клавиатура + модель биоритма).
   ========================================================================== */
(function (NF) {
  'use strict';

  const U = NF.utils;
  const S = () => NF.store.s;
  const PVT_TIMEOUT = 1500;
  const LAPSE = 500;

  let pvtChart = null, histChart = null, ksChart = null;

  /* ===================================================================
     Mini-PVT
     =================================================================== */
  const pvt = { state: 'idle', trials: 10, rts: [], falseStarts: 0, timer: null, raf: null, t0: 0 };
  const arena = () => U.byId('pvt-arena');
  const setMsg = html => { U.byId('pvt-msg').innerHTML = html; };

  function pvtStart() {
    if (['waiting', 'stim', 'feedback', 'penalty'].includes(pvt.state)) return pvtAbort();
    pvt.trials = +U.byId('pvt-trials').value;
    pvt.rts = [];
    pvt.falseStarts = 0;
    U.byId('pvt-start').innerHTML = U.icon('x') + 'Прервать';
    U.byId('pvt-verdict').innerHTML = '';
    arena().focus({ preventScroll: true });
    renderPvtStats();
    updatePvtChart();
    nextTrial();
  }

  function nextTrial() {
    clearTimeout(pvt.timer);
    if (pvt.rts.length >= pvt.trials) return pvtFinish();
    pvt.state = 'waiting';
    const a = arena();
    a.classList.remove('stim', 'false-start');
    a.classList.add('waiting');
    U.byId('pvt-counter').classList.add('hidden');
    setMsg(`<div class="text-muted text-sm">Проба ${pvt.rts.length + 1} из ${pvt.trials}</div><div class="font-display text-lg mt-1">Смотрите в центр…</div>`);
    U.byId('pvt-progress').style.width = (pvt.rts.length / pvt.trials) * 100 + '%';
    pvt.timer = setTimeout(showStim, 1500 + Math.random() * 3000);
  }

  function showStim() {
    requestAnimationFrame(() => {
      if (pvt.state !== 'waiting') return;
      const a = arena();
      a.classList.remove('waiting');
      a.classList.add('stim');
      setMsg('');
      const counter = U.byId('pvt-counter');
      counter.classList.remove('hidden');
      counter.textContent = '0';
      pvt.state = 'stim';
      pvt.t0 = performance.now();
      const tick = () => {
        if (pvt.state !== 'stim') return;
        const el = performance.now() - pvt.t0;
        counter.textContent = Math.round(el);
        if (el >= PVT_TIMEOUT) { record(PVT_TIMEOUT, true); return; }
        pvt.raf = requestAnimationFrame(tick);
      };
      pvt.raf = requestAnimationFrame(tick);
    });
  }

  function respond(e) {
    if (pvt.state === 'waiting') {
      if (e) e.preventDefault();
      clearTimeout(pvt.timer);
      pvt.falseStarts++;
      const a = arena();
      a.classList.remove('false-start');
      void a.offsetWidth;
      a.classList.add('false-start');
      setMsg('<div class="font-display text-lg text-bad">Фальстарт!</div><div class="text-sm text-muted mt-1">Дождитесь вспышки. Импульсивные ответы — тоже маркер усталости.</div>');
      pvt.state = 'penalty';
      renderPvtStats();
      pvt.timer = setTimeout(nextTrial, 1100);
      return;
    }
    if (pvt.state === 'stim') {
      if (e) e.preventDefault();
      record(performance.now() - pvt.t0, false);
    }
  }

  function record(rt, timeout) {
    cancelAnimationFrame(pvt.raf);
    pvt.state = 'feedback';
    pvt.rts.push(Math.round(rt));
    arena().classList.remove('stim');
    U.byId('pvt-counter').classList.add('hidden');
    const col = rt < 320 ? 'good' : rt < LAPSE ? 'warn' : 'bad';
    const note = timeout ? 'Пропуск — провал внимания' : rt >= LAPSE ? 'Провал внимания (lapse ≥ 500 мс)' : rt < 320 ? 'Отлично' : 'В пределах нормы';
    setMsg(`<div class="metric text-4xl font-bold text-${col}">${timeout ? '—' : Math.round(rt) + ' мс'}</div><div class="text-xs text-muted mt-1">${note}</div>`);
    renderPvtStats();
    updatePvtChart();
    pvt.timer = setTimeout(nextTrial, 750);
  }

  function pvtAbort() {
    clearTimeout(pvt.timer);
    cancelAnimationFrame(pvt.raf);
    pvt.state = 'idle';
    arena().classList.remove('stim', 'waiting');
    U.byId('pvt-counter').classList.add('hidden');
    U.byId('pvt-progress').style.width = '0';
    U.byId('pvt-start').innerHTML = U.icon('play') + 'Старт';
    setMsg('<div class="font-display text-lg">Тест прерван</div><div class="text-sm text-muted mt-1">Нажмите «Старт», чтобы начать заново.</div>');
  }

  function pvtStats(rts, fs) {
    const sorted = [...rts].sort((a, b) => a - b);
    const n = sorted.length;
    const k = Math.max(1, Math.round(n * 0.1));
    return {
      n,
      mean: U.avg(rts), median: U.median(rts), sd: U.sd(rts),
      fastest: n ? U.avg(sorted.slice(0, k)) : 0,
      slowest: n ? U.avg(sorted.slice(-k)) : 0,
      lapses: rts.filter(r => r >= LAPSE).length,
      falseStarts: fs,
      speed: n ? U.avg(rts.map(r => 1000 / r)) : 0
    };
  }

  function pvtVerdict(st) {
    const hist = S().telemetry.pvt.slice(0, -1);
    const best = hist.length ? Math.min(...hist.map(h => h.median)) : null;
    if (st.median <= 320 && st.lapses === 0) return { level: 'good', icon: '🟢', short: 'Бдительность оптимальна — префронтальная кора в ресурсе.', best };
    if (st.median <= 400 && st.lapses <= 1) return { level: 'warn', icon: '🟡', short: 'Умеренное снижение бдительности.', best };
    return { level: 'bad', icon: '🔴', short: 'Выраженные признаки усталости: замедление и провалы внимания.', best };
  }

  function pvtFinish() {
    clearTimeout(pvt.timer);
    pvt.state = 'done';
    const st = pvtStats(pvt.rts, pvt.falseStarts);
    S().telemetry.pvt.push(Object.assign({ ts: Date.now(), rts: pvt.rts.slice(), trials: pvt.trials }, st));
    S().telemetry.pvt = S().telemetry.pvt.slice(-30);
    NF.store.save();
    U.byId('pvt-start').innerHTML = U.icon('reset') + 'Ещё раз';
    U.byId('pvt-progress').style.width = '100%';
    arena().classList.remove('waiting');
    const v = pvtVerdict(st);
    setMsg(`<div class="text-4xl emo">${v.icon}</div><div class="font-display text-xl font-bold mt-2">Медиана ${Math.round(st.median)} мс</div><div class="text-sm text-muted mt-1">${v.short}</div>`);
    renderPvtStats();
    updatePvtChart();
    renderVerdict(st, v);
    NF.store.logActivity('pvt', 1);
    NF.bio.observePvt(st.median);   // объективная точка для личной подстройки кривой энергии
    NF.game.unlock('first_pvt');
    NF.bus.emit('telemetry:updated');
    if (v.level === 'bad') {
      NF.game.notify.push('pvt-' + U.todayKey() + '-' + new Date().getHours(), '🧪 Признаки усталости', 'PVT показывает замедление реакции. Сделайте физиологический вздох или короткий перерыв.', { view: 'recovery', type: 'warn' });
    }
  }

  function renderVerdict(st, v) {
    let html = `<div class="callout callout-${v.level}"><b>${v.icon} ${v.short}</b> `;
    html += `Средняя скорость ответа ${st.speed.toFixed(2)} 1/с — метрика 1/RT наиболее чувствительна к недосыпу (Basner & Dinges, 2011). `;
    if (st.lapses) html += `Провалов внимания (≥ 500 мс): <b>${st.lapses}</b>. `;
    if (st.falseStarts) html += `Фальстартов: <b>${st.falseStarts}</b>. `;
    if (v.best != null) {
      const d = st.median - v.best;
      html += `Относительно вашего лучшего результата (${Math.round(v.best)} мс): <b>${d >= 0 ? '+' : ''}${Math.round(d)} мс</b>. `;
    }
    const e = NF.bio.energyNow();
    if (e != null) html += `Модель биоритма сейчас прогнозирует ${Math.round(e)}% энергии.`;
    U.byId('pvt-verdict').innerHTML = html + '</div>';
  }

  function renderPvtStats() {
    const st = pvtStats(pvt.rts, pvt.falseStarts);
    const box = (k, v, s) => `<div class="stat-box"><div class="k">${k}</div><div class="v">${v}</div><div class="s">${s}</div></div>`;
    U.byId('pvt-stats').innerHTML = st.n
      ? box('Медиана', Math.round(st.median) + '<span class="text-sm text-muted"> мс</span>', `среднее ${Math.round(st.mean)} ± ${Math.round(st.sd)}`) +
        box('Быстрые 10%', Math.round(st.fastest) + '<span class="text-sm text-muted"> мс</span>', 'потенциал реакции') +
        box('Медленные 10%', Math.round(st.slowest) + '<span class="text-sm text-muted"> мс</span>', 'чувствительны к недосыпу') +
        box('Провалы', `${st.lapses}<span class="text-sm text-muted"> / ${st.falseStarts} ф/с</span>`, '≥500 мс / фальстарты')
      : box('Медиана', '—', 'мс') + box('Быстрые 10%', '—', 'мс') + box('Медленные 10%', '—', 'мс') + box('Провалы', '—', 'lapses / фальстарты');
  }

  function rtColor(r) { return r < 320 ? U.color('good', 0.85) : r < LAPSE ? U.color('warn', 0.85) : U.color('bad', 0.9); }

  function chartTheme(c) {
    if (!c) return;
    Object.values(c.options.scales).forEach(s => { if (s.grid) s.grid.color = U.color('ink', 0.06); if (s.ticks) s.ticks.color = U.color('muted', 0.9); });
    const tt = c.options.plugins.tooltip;
    tt.backgroundColor = U.color('bg1', 0.96); tt.borderColor = U.color('ink', 0.15); tt.titleColor = U.color('ink'); tt.bodyColor = U.color('ink', 0.9);
    if (c.options.plugins.legend.labels) c.options.plugins.legend.labels.color = U.color('ink', 0.85);
  }
  const tooltipBase = () => ({ backgroundColor: U.color('bg1', 0.96), borderColor: U.color('ink', 0.15), borderWidth: 1, titleColor: U.color('ink'), bodyColor: U.color('ink', 0.9), padding: 10, cornerRadius: 10 });

  function buildCharts() {
    if (!U.hasChart()) return;
    if (!pvtChart) {
      pvtChart = new Chart(U.byId('pvt-chart'), {
        type: 'bar',
        data: { labels: [], datasets: [{ label: 'Время реакции, мс', data: [], borderRadius: 6, maxBarThickness: 26 }] },
        options: {
          responsive: true, maintainAspectRatio: false, animation: { duration: 250 },
          scales: {
            x: { grid: { display: false }, ticks: { color: U.color('muted') } },
            y: { beginAtZero: true, suggestedMax: 600, grid: { color: U.color('ink', 0.06) }, ticks: { color: U.color('muted'), callback: v => v + ' мс' } }
          },
          plugins: { legend: { display: false }, tooltip: Object.assign(tooltipBase(), { callbacks: { title: i => 'Проба ' + i[0].label, label: i => ` ${i.parsed.y} мс` } }) }
        },
        plugins: [{
          id: 'lapseLine',
          afterDatasetsDraw(ch) {
            const { ctx, chartArea: a, scales: { y } } = ch;
            const yy = y.getPixelForValue(LAPSE);
            if (yy < a.top || yy > a.bottom) return;
            ctx.save();
            ctx.strokeStyle = U.color('bad', 0.7); ctx.setLineDash([5, 4]); ctx.lineWidth = 1;
            ctx.beginPath(); ctx.moveTo(a.left, yy); ctx.lineTo(a.right, yy); ctx.stroke();
            ctx.fillStyle = U.color('bad', 0.9); ctx.font = '600 10px Inter, sans-serif'; ctx.textAlign = 'right';
            ctx.fillText('порог провала 500 мс', a.right - 4, yy - 4);
            ctx.restore();
          }
        }]
      });
    }
    if (!histChart) {
      histChart = new Chart(U.byId('fat-history'), {
        type: 'line',
        data: { labels: [], datasets: [{ label: 'Медиана PVT', data: [], tension: 0.35, borderWidth: 2.5, pointRadius: 3, fill: 'origin' }] },
        options: {
          responsive: true, maintainAspectRatio: false, animation: { duration: 250 },
          scales: { x: { grid: { display: false }, ticks: { color: U.color('muted'), maxTicksLimit: 6 } }, y: { suggestedMin: 200, suggestedMax: 450, grid: { color: U.color('ink', 0.06) }, ticks: { color: U.color('muted') } } },
          plugins: { legend: { display: false }, tooltip: Object.assign(tooltipBase(), { callbacks: { label: i => ` медиана ${i.parsed.y} мс` } }) }
        }
      });
    }
    if (!ksChart) {
      ksChart = new Chart(U.byId('ks-chart'), {
        type: 'line',
        data: { labels: [], datasets: [
          { label: 'WPM', data: [], yAxisID: 'y', tension: 0.35, borderWidth: 2.5, pointRadius: 0 },
          { label: 'Backspace %', data: [], yAxisID: 'y2', tension: 0.35, borderWidth: 2, pointRadius: 0, borderDash: [5, 4] }
        ] },
        options: {
          responsive: true, maintainAspectRatio: false, animation: false,
          scales: {
            x: { display: false },
            y: { beginAtZero: true, suggestedMax: 60, grid: { color: U.color('ink', 0.06) }, ticks: { color: U.color('muted'), maxTicksLimit: 4 } },
            y2: { position: 'right', beginAtZero: true, suggestedMax: 25, grid: { display: false }, ticks: { color: U.color('muted'), maxTicksLimit: 4, callback: v => v + '%' } }
          },
          plugins: { legend: { display: true, labels: { boxWidth: 10, boxHeight: 3, color: U.color('ink', 0.85), font: { size: 11 } } }, tooltip: tooltipBase() }
        }
      });
    }
    applyColors();
  }

  function applyColors() {
    [pvtChart, histChart, ksChart].forEach(chartTheme);
    if (histChart) {
      const d = histChart.data.datasets[0];
      d.borderColor = U.color('accent'); d.backgroundColor = U.color('accent', 0.12); d.pointBackgroundColor = U.color('accent');
    }
    if (ksChart) {
      ksChart.data.datasets[0].borderColor = U.color('accent'); ksChart.data.datasets[0].backgroundColor = U.color('accent');
      ksChart.data.datasets[1].borderColor = U.color('bad', 0.85); ksChart.data.datasets[1].backgroundColor = U.color('bad', 0.85);
    }
    updatePvtChart();
  }

  function updatePvtChart() {
    if (!pvtChart) return;
    let rts = pvt.rts;
    if (!rts.length && S().telemetry.pvt.length) rts = S().telemetry.pvt[S().telemetry.pvt.length - 1].rts || [];
    pvtChart.data.labels = rts.map((r, i) => String(i + 1));
    pvtChart.data.datasets[0].data = rts;
    pvtChart.data.datasets[0].backgroundColor = rts.map(rtColor);
    pvtChart.update();
  }

  function updateHistChart() {
    if (!histChart) return;
    const h = S().telemetry.pvt.slice(-12);
    histChart.data.labels = h.map(x => { const d = new Date(x.ts); return `${U.pad(d.getDate())}.${U.pad(d.getMonth() + 1)} ${U.timeOf(x.ts)}`; });
    histChart.data.datasets[0].data = h.map(x => Math.round(x.median));
    histChart.update();
  }

  /* ===================================================================
     Клавиатурный почерк
     =================================================================== */
  const ks = { events: [], down: new Map(), lastChartPush: 0 };
  const typing = { phrase: '', start: null, done: false };

  function onKeyDown(e) {
    const host = e.target && e.target.closest ? e.target.closest('[data-ks]') : null;
    if (!host || e.repeat || e.isComposing) return;
    let type = null;
    if (e.key === 'Backspace' || e.key === 'Delete') type = 'back';
    else if (e.key === 'Enter' || (e.key && e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey)) type = 'char';
    if (!type) return;
    const ev = { t: performance.now(), type, field: host.dataset.ks, hold: null };
    ks.events.push(ev);
    ks.down.set(e.code || e.key, ev);
    if (ks.events.length > 6000) ks.events.splice(0, 1500);
    const tel = S().telemetry;
    tel.ksTotal = (tel.ksTotal || 0) + 1;
    if (tel.ksTotal >= 300) NF.game.unlock('typist');
    NF.store.save();
  }
  function onKeyUp(e) {
    const k = e.code || e.key;
    const ev = ks.down.get(k);
    if (ev) { ev.hold = performance.now() - ev.t; ks.down.delete(k); }
  }

  function ksStats(opts = {}) {
    const now = performance.now();
    let evs = ks.events;
    if (opts.field) evs = evs.filter(e => e.field === opts.field);
    if (opts.windowMs) evs = evs.filter(e => now - e.t <= opts.windowMs);
    if (opts.firstN) evs = evs.slice(0, opts.firstN);
    if (opts.lastN) evs = evs.slice(-opts.lastN);
    const chars = evs.filter(e => e.type === 'char').length;
    const backs = evs.filter(e => e.type === 'back').length;
    const total = chars + backs;
    const ikis = [];
    let pauses = 0, active = 0;
    for (let i = 1; i < evs.length; i++) {
      if (evs[i].field !== evs[i - 1].field) continue;
      const d = evs[i].t - evs[i - 1].t;
      if (d > 2000) { pauses++; active += 2000; } else { ikis.push(d); active += d; }
    }
    const holds = evs.map(e => e.hold).filter(h => h != null && h > 0 && h < 1000);
    const mean = U.avg(ikis);
    return {
      chars, backs, total, pauses,
      wpm: active > 0 ? chars / 5 / (active / 60000) : 0,
      backRate: total ? backs / total : 0,
      ikiMean: mean, ikiCV: mean ? U.sd(ikis) / mean : 0,
      holdMean: U.avg(holds), lastT: evs.length ? evs[evs.length - 1].t : 0
    };
  }

  function baseline() {
    const saved = S().telemetry.ksBaseline;
    if (saved) return saved;
    if (ks.events.length >= 120) return Object.assign(ksStats({ firstN: 120 }), { session: true });
    return null;
  }

  function diagnose() {
    let cur = ksStats({ windowMs: 90e3 });
    if (cur.total < 40) cur = ksStats({ lastN: 80 });
    if (cur.total < 25) return { level: 'idle', cur, flags: [] };
    const base = baseline();
    const flags = [];
    if (cur.backRate > 0.15 || (base && base.backRate > 0 && cur.backRate > base.backRate * 2 && cur.backRate > 0.08)) flags.push({ k: 'errors', t: `доля исправлений ${Math.round(cur.backRate * 100)}%${base ? ` (база ${Math.round(base.backRate * 100)}%)` : ''}` });
    if (base && base.wpm > 5 && cur.wpm < base.wpm * 0.75) flags.push({ k: 'slow', t: `скорость ниже базы на ${Math.round((1 - cur.wpm / base.wpm) * 100)}%` });
    if (base && base.ikiCV > 0 && cur.ikiCV > base.ikiCV * 1.35 && cur.ikiCV > 0.6) flags.push({ k: 'rhythm', t: `ритм неровный: CV ${cur.ikiCV.toFixed(2)} (база ${base.ikiCV.toFixed(2)})` });
    if (base && base.holdMean > 0 && cur.holdMean > base.holdMean * 1.2) flags.push({ k: 'hold', t: `удержание клавиш дольше базы на ${Math.round((cur.holdMean / base.holdMean - 1) * 100)}%` });
    const errors = flags.some(f => f.k === 'errors');
    let level = 'good';
    if ((errors && flags.length >= 2) || flags.length >= 3 || cur.backRate >= 0.2) level = 'bad';
    else if (flags.length) level = 'warn';
    return { level, cur, base, flags };
  }

  let lastFatigueNotify = 0;
  function renderKs() {
    const st = ksStats({ windowMs: 120e3 });
    const any = st.total > 0;
    U.setText('ks-wpm', any ? Math.round(st.wpm) : '--');
    U.setText('ks-back', any ? Math.round(st.backRate * 100) + '%' : '--');
    U.setText('ks-pauses', any ? st.pauses : '--');
    U.setText('ks-cv', st.ikiMean ? st.ikiCV.toFixed(2) : '--');
    U.setText('ks-hold', st.holdMean ? Math.round(st.holdMean) : '--');
    const base = baseline();
    U.byId('ks-baseline').innerHTML = base
      ? `Базовая линия${base.session ? ' (первые 120 нажатий сессии)' : ' (откалибрована вами)'}: <b>${Math.round(base.wpm)} WPM</b>, Backspace ${Math.round(base.backRate * 100)}%, CV ${base.ikiCV.toFixed(2)}, удержание ${Math.round(base.holdMean)} мс.`
      : `Базовая линия формируется: ${ks.events.length}/120 нажатий. Или нажмите «Я бодр — калибровать».`;

    const d = diagnose();
    const box = U.byId('ks-diagnosis');
    if (d.level === 'idle') {
      box.innerHTML = '<div class="diag callout"><div class="diag-icon emo">⌨️</div><div><b>Ожидаю данные.</b> <span class="text-muted">Наберите пару фраз — для анализа нужно ~25 нажатий. Можно печатать с ошибками и исправлять их: трекер измеряет именно это.</span></div></div>';
    } else if (d.level === 'bad') {
      box.innerHTML = `<div class="diag callout callout-bad"><div class="diag-icon emo">🧠</div><div><b>Обнаружена усталость префронтальной коры.</b> <span class="opacity-90">Признаки: ${d.flags.map(f => f.t).join('; ') || `доля исправлений ${Math.round(d.cur.backRate * 100)}%`}. Рост коррекций и неровный ритм отражают ослабление когнитивного контроля. Рекомендация: 60 секунд физиологического вздоха, вода, взгляд вдаль — затем режим 15/5.</span><div class="mt-2"><button class="btn btn-sm" data-go="recovery">🌬️ Физиологический вздох</button></div></div></div>`;
      if (Date.now() - lastFatigueNotify > 30 * 60e3) {
        lastFatigueNotify = Date.now();
        NF.game.notify.push('ks-' + Date.now(), '🧠 Клавиатурный детектор', 'Обнаружена усталость префронтальной коры: растут ошибки и паузы при наборе.', { view: 'recovery', type: 'warn' });
      }
    } else if (d.level === 'warn') {
      box.innerHTML = `<div class="diag callout callout-warn"><div class="diag-icon emo">⚠️</div><div><b>${d.flags.some(f => f.k === 'errors') ? 'Рост частоты исправлений' : 'Снижение психомоторного темпа'}.</b> <span class="opacity-90">${d.flags.map(f => f.t).join('; ')}. Возможна перегрузка рабочей памяти — сделайте короткую паузу.</span></div></div>`;
    } else {
      box.innerHTML = `<div class="diag callout callout-good"><div class="diag-icon emo">✅</div><div><b>Ритм печати стабилен.</b> <span class="opacity-90">${Math.round(d.cur.wpm)} WPM, исправлений ${Math.round(d.cur.backRate * 100)}% — когнитивный контроль в норме${d.base ? '' : ' (базовая линия ещё формируется)'}.</span></div></div>`;
    }

    if (ksChart && any && performance.now() - st.lastT < 15000 && Date.now() - ks.lastChartPush > 1900) {
      ks.lastChartPush = Date.now();
      const w = ksStats({ windowMs: 30e3 });
      const ds = ksChart.data;
      ds.labels.push(U.timeOf(Date.now()));
      ds.datasets[0].data.push(Math.round(w.wpm));
      ds.datasets[1].data.push(Math.round(w.backRate * 100));
      if (ds.labels.length > 45) { ds.labels.shift(); ds.datasets.forEach(x => x.data.shift()); }
      ksChart.update();
    }
  }

  function newPhrase() {
    const list = NF.content.TYPING_PHRASES;
    let p;
    do { p = U.pick(list); } while (list.length > 1 && p === typing.phrase);
    typing.phrase = p;
    typing.start = null;
    typing.done = false;
    U.byId('ks-input').value = '';
    renderTarget();
  }

  function renderTarget() {
    const typed = U.byId('ks-input').value;
    U.byId('ks-target').innerHTML = [...typing.phrase].map((ch, i) => {
      let cls = '';
      if (i < typed.length) cls = typed[i] === ch ? 'ok' : 'err';
      else if (i === typed.length) cls = 'cur';
      return `<span class="${cls}">${U.escape(ch)}</span>`;
    }).join('');
  }

  function onTypingInput() {
    const inp = U.byId('ks-input');
    if (!typing.start) typing.start = performance.now();
    renderTarget();
    if (!typing.done && inp.value.length >= typing.phrase.length) {
      typing.done = true;
      const typed = inp.value.slice(0, typing.phrase.length);
      let ok = 0;
      for (let i = 0; i < typing.phrase.length; i++) if (typed[i] === typing.phrase[i]) ok++;
      const acc = ok / typing.phrase.length;
      const minutes = (performance.now() - typing.start) / 60000;
      const wpm = typing.phrase.length / 5 / Math.max(minutes, 1e-3);
      U.setText('ks-acc', Math.round(acc * 100) + '%');
      const tel = S().telemetry;
      tel.ksHistory.push({ ts: Date.now(), wpm: Math.round(wpm), acc });
      tel.ksHistory = tel.ksHistory.slice(-50);
      NF.store.save();
      U.toast(`${Math.round(wpm)} WPM · точность ${Math.round(acc * 100)}%`, { title: 'Фраза завершена', icon: '⌨️', timeout: 2600 });
      setTimeout(newPhrase, 900);
    }
  }

  /* ===================================================================
     Нейро-индекс усталости
     =================================================================== */
  function fatigue() {
    const parts = [];
    const hist = S().telemetry.pvt;
    const last = hist[hist.length - 1];
    if (last && Date.now() - last.ts < 4 * 3600e3) {
      parts.push({ key: 'pvt', label: 'Mini-PVT', w: 0.45, v: U.clamp(((last.median - 250) / 230) * 100 + last.lapses * 8 + last.falseStarts * 3, 0, 100), note: `медиана ${Math.round(last.median)} мс · провалов ${last.lapses}` });
    }
    const st = ksStats({ windowMs: 10 * 60e3 });
    if (st.total >= 60) {
      const base = baseline();
      let v = U.clamp(((st.backRate - 0.04) / 0.16) * 100, 0, 100) * 0.6;
      v += base && base.wpm ? U.clamp(((1 - st.wpm / base.wpm) / 0.35) * 100, 0, 100) * 0.4 : U.clamp(st.ikiCV - 0.5, 0, 1) * 40;
      parts.push({ key: 'keys', label: 'Клавиатурный почерк', w: 0.25, v: U.clamp(v, 0, 100), note: `${Math.round(st.wpm)} WPM · Backspace ${Math.round(st.backRate * 100)}%` });
    }
    const e = NF.bio.energyNow();
    parts.push({ key: 'model', label: 'Модель биоритма', w: 0.3, v: e == null ? 85 : 100 - e, note: e == null ? 'время сна по графику' : `прогноз энергии ${Math.round(e)}%` });
    const wsum = U.sum(parts.map(p => p.w));
    const value = Math.round(U.sum(parts.map(p => p.v * p.w)) / wsum);
    const level = value < 30 ? 'good' : value < 55 ? 'warn' : 'bad';
    const label = value < 30 ? 'Свежий ум' : value < 55 ? 'Рабочая усталость' : value < 75 ? 'Выраженная усталость' : 'Истощение';
    return { value, level, label, parts };
  }

  function renderFatigue() {
    const f = fatigue();
    U.setText('hud-fatigue', f.value);
    if (NF.app.current !== 'telemetry') return;
    U.setText('fat-value', f.value);
    const chip = U.byId('fat-chip');
    chip.className = 'chip chip-' + f.level;
    chip.textContent = f.label;
    const g = U.byId('fat-gauge');
    g.style.stroke = `rgb(var(--nf-${f.level}))`;
    U.setRing(g, f.value / 100);
    U.byId('fat-parts').innerHTML = f.parts.map(p => `
      <div>
        <div class="flex justify-between text-xs"><span class="font-semibold">${p.label}</span><span class="metric">${Math.round(p.v)}</span></div>
        <div class="progress mt-1"><span style="width:${p.v}%; background: rgb(var(--nf-${p.v < 30 ? 'good' : p.v < 55 ? 'warn' : 'bad'}))"></span></div>
        <div class="text-[11px] text-muted mt-0.5">${p.note}</div>
      </div>`).join('') + (f.parts.length < 3 ? '<div class="text-[11px] text-muted">Пройдите PVT и наберите текст — индекс станет точнее.</div>' : '');
    const rec = {
      good: 'Можно брать сложные задачи: режим 50/10 и глубокая работа.',
      warn: 'Ресурс есть, но он тает: режим 25/5, перерывы с движением и светом.',
      bad: 'Мозгу нужен отдых: физиологический вздох, 10–20 минут NSDR или короткий сон (до 20 минут), затем спринты 15/5.'
    }[f.level];
    U.byId('fat-text').innerHTML = `<b>${f.label}.</b> ${rec}`;
    U.byId('fat-text').className = 'callout mt-4 text-sm callout-' + f.level;
  }

  /* ===================================================================
     Публичное API
     =================================================================== */
  const telemetry = {
    fatigue,
    ks: { stats: ksStats, baseline, diagnose },
    lastPVT: () => S().telemetry.pvt[S().telemetry.pvt.length - 1] || null,

    init() {
      document.addEventListener('keydown', onKeyDown, true);
      document.addEventListener('keyup', onKeyUp, true);

      U.byId('pvt-start').addEventListener('click', pvtStart);
      arena().addEventListener('pointerdown', e => {
        if (pvt.state === 'idle') { if (e.button === 0) pvtStart(); return; }
        if (pvt.state === 'done') return;
        respond(e);
      });
      document.addEventListener('keydown', e => {
        if (e.code !== 'Space' || NF.app.current !== 'telemetry' || U.isTyping(e)) return;
        if (['waiting', 'stim'].includes(pvt.state)) { e.preventDefault(); respond(e); }
        else if ((pvt.state === 'idle' || pvt.state === 'done') && document.activeElement === arena()) { e.preventDefault(); pvtStart(); }
      });

      U.byId('ks-input').addEventListener('input', onTypingInput);
      U.byId('ks-input').addEventListener('paste', e => { e.preventDefault(); U.toast('В тесте почерка вставка отключена — печатайте вручную.', { type: 'warn', timeout: 2500 }); });
      U.byId('ks-next').addEventListener('click', newPhrase);
      U.byId('ks-reset').addEventListener('click', () => {
        ks.events = [];
        if (ksChart) { ksChart.data.labels = []; ksChart.data.datasets.forEach(d => { d.data = []; }); ksChart.update(); }
        newPhrase();
        renderKs();
        U.toast('Сессия трекера очищена. Сохранённая базовая линия не тронута.', { icon: '🧹' });
      });
      U.byId('ks-calibrate').addEventListener('click', () => {
        const st = ksStats({ lastN: 200 });
        if (st.total < 80) { U.toast(`Для калибровки нужно ~80 нажатий (сейчас ${st.total}). Наберите ещё пару фраз в бодром состоянии.`, { type: 'warn' }); return; }
        S().telemetry.ksBaseline = Object.assign(st, { ts: Date.now(), session: false });
        NF.store.save();
        renderKs();
        U.toast(`Базовая линия: ${Math.round(st.wpm)} WPM, Backspace ${Math.round(st.backRate * 100)}%.`, { type: 'good', title: 'Калибровка сохранена' });
      });
      U.byId('ks-diagnosis').addEventListener('click', e => { const b = e.target.closest('[data-go]'); if (b) NF.app.go(b.dataset.go); });

      newPhrase();
      renderPvtStats();
      setInterval(() => { if (NF.app.current === 'telemetry') { renderKs(); renderFatigue(); } }, 1000);
      NF.bus.on('bio:updated', renderFatigue);
      NF.bus.on('telemetry:updated', () => { renderFatigue(); updateHistChart(); });
      NF.bus.on('theme:changed', () => { applyColors(); [pvtChart, histChart, ksChart].forEach(c => c && c.update('none')); });
      renderFatigue();
    },

    onShow() {
      buildCharts();
      updatePvtChart();
      updateHistChart();
      renderKs();
      renderFatigue();
      const last = telemetry.lastPVT();
      if (last && pvt.state === 'idle' && !U.byId('pvt-verdict').innerHTML) {
        const st = pvtStats(last.rts || [], last.falseStarts || 0);
        if (st.n) renderVerdict(st, pvtVerdict(st));
      }
    }
  };

  NF.telemetry = telemetry;
})(window.NF);
