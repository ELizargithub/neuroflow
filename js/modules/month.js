/* ==========================================================================
   NeuroFlow · modules/month.js
   «Месяц» — трекер в духе бумажного bullet journal: сетка привычек по дням,
   график сна (часов за ночь) и график настроения. Ввод в одно касание:
   клетка привычки, день на графике или кнопки на экране «Сегодня».
   Настроение — те же пять уровней, что и в голосовом дневнике.
   ========================================================================== */
(function (NF) {
  'use strict';

  const U = NF.utils;
  const S = () => NF.store.s;
  const T = () => S().tracker;
  const MOODS = () => NF.lexicon.MOODS;
  const SLEEP_PRESETS = [5, 6, 7, 8, 9];
  const SLEEP_MAX = 14;
  const MONTHS = ['Январь', 'Февраль', 'Март', 'Апрель', 'Май', 'Июнь', 'Июль', 'Август', 'Сентябрь', 'Октябрь', 'Ноябрь', 'Декабрь'];
  const MONTHS_GEN = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'];

  /* ---------- Чистые функции (их проверяют тесты) ---------- */
  const pad = n => String(n).padStart(2, '0');
  const daysIn = (y, m) => new Date(y, m + 1, 0).getDate();
  const keyOf = (y, m, d) => `${y}-${pad(m + 1)}-${pad(d)}`;
  const monthKeys = (y, m) => Array.from({ length: daysIn(y, m) }, (_, i) => keyOf(y, m, i + 1));
  /** Часы сна: шаг полчаса, от 0 до 14. Пустое и нечисловое — null. */
  const clampSleep = v => (v == null || v === '' || !Number.isFinite(+v) ? null : Math.min(SLEEP_MAX, Math.max(0, Math.round(+v * 2) / 2)));
  const mean = a => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : null);

  /** Сводка по дням: средний сон, короткие ночи, среднее настроение и настроение после ночей от 7 часов и короче. */
  function stats(keys, sleepOf, moodOf) {
    const sl = keys.map(sleepOf).filter(v => v != null);
    const md = keys.map(moodOf).filter(v => v != null);
    const pairs = keys.map(k => [sleepOf(k), moodOf(k)]).filter(([s, m]) => s != null && m != null);
    const good = pairs.filter(p => p[0] >= 7).map(p => p[1]);
    const short = pairs.filter(p => p[0] < 7).map(p => p[1]);
    return {
      nights: sl.length, avgSleep: mean(sl), under6: sl.filter(v => v < 6).length,
      days: md.length, avgMood: mean(md),
      // сравнение показываем, только когда в обеих группах хотя бы по три дня
      link: good.length >= 3 && short.length >= 3 ? { good: mean(good), short: mean(short), n: pairs.length } : null
    };
  }

  /* ---------- Данные ---------- */
  const todayKey = () => U.todayKey();
  const fmtH = v => `${String(v).replace('.', ',')} ч`;
  const fmt1 = v => String(Math.round(v * 10) / 10).replace('.', ',');
  function dayLabel(key) {
    const [y, m, d] = key.split('-').map(Number);
    const wd = new Date(y, m - 1, d).toLocaleDateString('ru-RU', { weekday: 'short' });
    return `${d} ${MONTHS_GEN[m - 1]}, ${wd}`;
  }
  const moodByV = v => MOODS().find(x => x.v === v) || null;
  const moodName = v => { const x = moodByV(Math.round(v)); return x ? `${x.emoji} ${x.label.toLowerCase()}` : '—'; };

  const sleepOf = key => (T().sleep[key] != null ? T().sleep[key] : null);
  function journalMood(key) {
    const ms = (S().journal.entries || []).filter(e => e.mood && U.todayKey(new Date(e.ts)) === key).map(e => e.mood);
    return ms.length ? Math.round(mean(ms)) : null;
  }
  /** Настроение дня: своя отметка, а если её нет — среднее по записям дневника за этот день. */
  function moodOf(key) {
    const v = T().mood[key];
    if (v != null) return { v, src: 'mark' };
    const j = journalMood(key);
    return j != null ? { v: j, src: 'journal' } : null;
  }
  const filled = key => sleepOf(key) != null && T().mood[key] != null;
  /** Сколько часов сна предложить по умолчанию: по графику сна на сегодня. */
  function planned() {
    const m = NF.bio && NF.bio.model;
    return clampSleep(m && m.sleep ? m.sleep : 7.5) || 7.5;
  }

  function changed(key, firstFill) {
    NF.store.save();
    if (firstFill && key === todayKey()) NF.store.logActivity('tracker', 1);
    NF.bus.emit('tracker:changed', { key });
  }
  function setSleep(key, v) {
    const first = T().sleep[key] == null;
    const val = clampSleep(v);
    if (val == null) delete T().sleep[key]; else T().sleep[key] = val;
    changed(key, first && val != null);
  }
  function setMood(key, v) {
    const first = T().mood[key] == null;
    if (v == null) delete T().mood[key]; else T().mood[key] = U.clamp(Math.round(v), 1, 5);
    changed(key, first && v != null);
  }

  /* ---------- Быстрый ввод (экран «Сегодня» и верх «Месяца») ---------- */
  function quickHTML(key = todayKey()) {
    const s = sleepOf(key), m = T().mood[key];
    const other = s != null && !SLEEP_PRESETS.includes(s);
    return `<div class="trk-quick" data-trk-key="${key}">
      <div class="trk-row"><span class="trk-lab">Сон</span><div class="trk-btns">
        ${SLEEP_PRESETS.map(h => `<button class="trk-btn${s === h ? ' on' : ''}" data-trk-sleep="${h}" aria-pressed="${s === h}" aria-label="Сон ${h} ${U.plural(h, 'час', 'часа', 'часов')}">${h} ч</button>`).join('')}
        <button class="trk-btn${other ? ' on' : ''}" data-trk-sleep-more aria-label="Другое время сна">${other ? fmtH(s) : '…'}</button>
      </div></div>
      <div class="trk-row"><span class="trk-lab">Настроение</span><div class="trk-btns">
        ${MOODS().map(x => `<button class="trk-btn trk-mood${m === x.v ? ' on' : ''}" data-trk-mood="${x.v}" aria-pressed="${m === x.v}" title="${x.label}" aria-label="Настроение: ${x.label}"><span class="emo">${x.emoji}</span></button>`).join('')}
      </div></div>
    </div>`;
  }
  /** Клик внутри быстрого ввода. Возвращает true, если клик был наш. */
  function handleQuick(e) {
    const box = e.target.closest('[data-trk-key]');
    if (!box) return false;
    const key = box.dataset.trkKey;
    const s = e.target.closest('[data-trk-sleep]');
    if (s) { const v = +s.dataset.trkSleep; setSleep(key, sleepOf(key) === v ? null : v); return true; }
    if (e.target.closest('[data-trk-sleep-more]')) { openDay('sleep', key); return true; }
    const md = e.target.closest('[data-trk-mood]');
    if (md) { const v = +md.dataset.trkMood; setMood(key, T().mood[key] === v ? null : v); }
    return true;
  }

  /** Окно отметки за любой прошедший день: часы сна или настроение. */
  function openDay(kind, key) {
    if (!key || key > todayKey()) return;
    if (kind === 'mood') {
      const cur = T().mood[key];
      NF.ui.modal({
        title: 'Настроение · ' + dayLabel(key), icon: '🙂', size: 'sm',
        body: `<p class="text-sm text-muted mb-3">Каким было настроение в этот день?</p>
          <div class="pick-row">${MOODS().map(x => `<button class="pick-btn${cur === x.v ? ' on' : ''}" data-v="${x.v}" aria-pressed="${cur === x.v}"><span class="emo">${x.emoji}</span><span>${x.label}</span></button>`).join('')}</div>
          ${cur != null ? '<button class="btn btn-sm btn-ghost w-full mt-3" data-clear>Убрать отметку</button>' : ''}`,
        onMount(el, close) {
          el.addEventListener('click', e => {
            const b = e.target.closest('[data-v]');
            if (b) { setMood(key, +b.dataset.v); close(); }
            else if (e.target.closest('[data-clear]')) { setMood(key, null); close(); }
          });
        }
      });
      return;
    }
    const had = sleepOf(key) != null;
    let v = had ? sleepOf(key) : planned();
    NF.ui.modal({
      title: 'Сон · ' + dayLabel(key), icon: '😴', size: 'sm',
      body: `<p class="text-sm text-muted mb-3">Сколько часов вы спали в ночь перед этим днём? Целое число — одно касание.</p>
        <div class="pick-row">${[4, 5, 6, 7, 8, 9, 10].map(h => `<button class="pick-btn pick-num${had && v === h ? ' on' : ''}" data-h="${h}">${h}</button>`).join('')}</div>
        <div class="sleep-fine">
          <button class="icon-btn" data-step="-0.5" aria-label="На полчаса меньше">−</button>
          <output class="metric" data-val aria-live="polite">${fmtH(v)}</output>
          <button class="icon-btn" data-step="0.5" aria-label="На полчаса больше">+</button>
        </div>
        <div class="flex gap-2 mt-4">${had ? '<button class="btn btn-ghost" data-clear>Убрать</button>' : ''}<button class="btn btn-primary ml-auto" data-save>Сохранить</button></div>`,
      onMount(el, close) {
        const out = el.querySelector('[data-val]');
        el.addEventListener('click', e => {
          const h = e.target.closest('[data-h]');
          if (h) { setSleep(key, +h.dataset.h); close(); return; }
          const st = e.target.closest('[data-step]');
          if (st) { v = clampSleep(v + Number(st.dataset.step)); out.textContent = fmtH(v); return; }
          if (e.target.closest('[data-save]')) { setSleep(key, v); close(); return; }
          if (e.target.closest('[data-clear]')) { setSleep(key, null); close(); }
        });
      }
    });
  }

  /** Выбор дня без графика (для клавиатуры и экранного диктора). */
  function openPickDay(kind) {
    const keys = monthKeys(view.y, view.m).filter(k => k <= todayKey()).reverse();
    if (!keys.length) return;
    NF.ui.modal({
      title: kind === 'sleep' ? 'Отметить сон' : 'Отметить настроение', icon: '📒', size: 'sm',
      body: `<label class="pw-label" for="month-day-pick">День</label>
        <select class="nf-select mt-1" id="month-day-pick">${keys.map(k => `<option value="${k}">${dayLabel(k)}</option>`).join('')}</select>
        <div class="flex justify-end mt-4"><button class="btn btn-primary" data-next>Дальше</button></div>`,
      onMount(el, close) {
        el.querySelector('[data-next]').addEventListener('click', () => {
          const k = el.querySelector('#month-day-pick').value;
          close();
          openDay(kind, k);
        });
      }
    });
  }

  /* ---------- Вид «Месяц» ---------- */
  const now = new Date();
  const view = { y: now.getFullYear(), m: now.getMonth() };
  let keys = [];
  let wasCurrent = true;   // на экране текущий месяц: в полночь нового месяца переходим на него
  const SRC = { mood: [] };
  const charts = {};
  const isCurrent = () => { const d = new Date(); return view.y === d.getFullYear() && view.m === d.getMonth(); };

  function renderHead() {
    U.setText('month-title', `${MONTHS[view.m]} ${view.y}`);
    const ym = `${view.y}-${pad(view.m + 1)}`;
    const motto = U.byId('month-motto');
    if (document.activeElement !== motto) motto.value = T().motto[ym] || '';
    U.byId('month-next').disabled = isCurrent();
    U.byId('month-today').classList.toggle('hidden', isCurrent());
    const q = U.byId('month-quick');
    q.classList.toggle('hidden', !isCurrent());
    if (isCurrent()) U.byId('month-quick-body').innerHTML = quickHTML(todayKey());
  }

  function renderGrid() {
    const box = U.byId('month-grid');
    const list = NF.habits ? NF.habits.active() : [];
    const today = todayKey();
    if (!list.length) {
      U.setText('month-habits-sum', '—');
      box.innerHTML = '<p class="text-sm text-muted leading-relaxed">Здесь будут ваши привычки строками, а дни месяца — столбцами, как в бумажном трекере. <button class="text-accent font-semibold" data-nav="habits">Добавить привычку</button></p>';
      return;
    }
    const weekend = keys.map((k, i) => { const wd = new Date(view.y, view.m, i + 1).getDay(); return wd === 0 || wd === 6; });
    const head = keys.map((k, i) => {
      const full = new Date(view.y, view.m, i + 1).toLocaleDateString('ru-RU', { weekday: 'long', day: 'numeric', month: 'long' });
      return `<th scope="col" class="mg-d${k === today ? ' today' : ''}${weekend[i] ? ' we' : ''}" title="${full}">${i + 1}</th>`;
    }).join('');
    let doneAll = 0, cellsAll = 0;
    const rows = list.map(h => {
      let done = 0, cells = 0;
      const tds = keys.map((k, i) => {
        const future = k > today;
        const st = future ? null : NF.habits.dayState(h.id, k);
        let cls = 'none', glyph = '', text = 'нет отметки';
        if (future) { cls = 'future'; text = 'ещё впереди'; }
        else if (st == null) text = 'привычки ещё не было';
        else if (st >= 1) { cls = 'done'; glyph = '✓'; text = h.kind === 'quit' ? 'без срыва' : 'сделано'; }
        else if (st > 0) { cls = 'part'; glyph = '◐'; text = `частично, ${Math.round(st * 100)}%`; }
        else if (k < today || h.kind === 'quit') { cls = 'miss'; glyph = '✗'; text = h.kind === 'quit' ? 'срыв' : 'пропуск'; }
        if (!future && st != null) { cells++; if (st >= 1) done++; }
        return `<td class="mg-c ${cls}${k === today ? ' today' : ''}${weekend[i] ? ' we' : ''}"><button class="mg-btn" data-mg-h="${U.escape(h.id)}" data-mg-k="${k}" aria-label="${U.escape(h.name)}, ${i + 1} ${MONTHS_GEN[view.m]}: ${text}"${future ? ' disabled' : ''}>${glyph}</button></td>`;
      }).join('');
      doneAll += done; cellsAll += cells;
      return `<tr style="--hc: var(--nf-${U.escape(h.color)})"><th scope="row" class="mg-name"><span class="emo">${U.escape(h.emoji)}</span><span class="mg-title" title="${U.escape(h.name)}">${U.escape(h.name)}</span></th>${tds}<td class="mg-sum">${cells ? `${done}/${cells}` : '—'}</td></tr>`;
    }).join('');
    box.innerHTML = `<table class="mg"><thead><tr><th scope="col" class="mg-name">Привычка</th>${head}<th scope="col" class="mg-sum">Итог</th></tr></thead><tbody>${rows}</tbody></table>`;
    U.setText('month-habits-sum', cellsAll ? `${Math.round((doneAll / cellsAll) * 100)}% выполнено` : '—');
    // таблица шире экрана телефона: прокручиваем так, чтобы были видны сегодня и три дня до него
    const t = box.querySelector('th.today');
    const name = box.querySelector('th.mg-name');
    if (t && name) box.scrollLeft = Math.max(0, t.offsetLeft - name.offsetWidth - 3 * t.offsetWidth);
  }

  /* --- графики --- */
  const bandPlugin = {
    id: 'nfBand',
    beforeDatasetsDraw(chart, args, opts) {
      if (!opts || opts.from == null) return;
      const { ctx, chartArea: a, scales: { y } } = chart;
      const top = y.getPixelForValue(opts.to), bot = y.getPixelForValue(opts.from);
      ctx.save();
      ctx.fillStyle = U.color('ink', 0.05);
      ctx.fillRect(a.left, top, a.right - a.left, bot - top);
      ctx.fillStyle = U.color('muted', 0.9);
      ctx.font = '600 10px Inter, system-ui, sans-serif';
      ctx.textAlign = 'right';
      ctx.fillText(opts.label, a.right - 4, top + 12);
      ctx.restore();
    }
  };
  const todayPlugin = {
    id: 'nfToday',
    beforeDatasetsDraw(chart, args, opts) {
      if (!opts || opts.index == null) return;
      const { ctx, chartArea: a, scales: { x } } = chart;
      const px = x.getPixelForValue(opts.index);
      ctx.save();
      ctx.strokeStyle = U.color('accent', 0.35);
      ctx.setLineDash([3, 3]);
      ctx.beginPath(); ctx.moveTo(px, a.top); ctx.lineTo(px, a.bottom); ctx.stroke();
      ctx.restore();
    }
  };

  function moodTick(v, wide) {
    const x = moodByV(v);
    return x ? (wide ? `${x.emoji} ${x.label}` : x.emoji) : '';
  }

  function makeChart(kind) {
    const cv = U.byId('month-' + kind);
    if (!cv || !U.hasChart()) return null;
    const isSleep = kind === 'sleep';
    return new Chart(cv, {
      type: 'line',
      data: { labels: [], datasets: [{ data: [], borderWidth: 2, tension: 0, spanGaps: false, pointRadius: 4, pointHoverRadius: 6, pointBorderWidth: 2 }] },
      options: {
        responsive: true, maintainAspectRatio: false, animation: { duration: 300 },
        interaction: { mode: 'index', intersect: false },
        layout: { padding: { top: 6, right: 6 } },
        scales: {
          x: { ticks: { autoSkip: true, maxRotation: 0, maxTicksLimit: 11 }, grid: { display: false }, border: { display: false } },
          y: isSleep
            ? { min: 0, suggestedMax: 10, ticks: { stepSize: 2, callback: v => v + ' ч' }, border: { display: false } }
            : {
              min: 0.5, max: 5.5, border: { display: false },
              afterBuildTicks: ax => { ax.ticks = [1, 2, 3, 4, 5].map(value => ({ value })); },
              ticks: { autoSkip: false, callback(v) { return moodTick(v, this.chart.width > 460); } }
            }
        },
        plugins: {
          legend: { display: false },
          nfBand: isSleep ? { from: 7, to: 9, label: 'норма 7–9 ч' } : {},
          nfToday: {},
          tooltip: {
            displayColors: false,
            filter: item => item.parsed.y != null,
            callbacks: {
              title: items => (items.length ? dayLabel(keys[items[0].dataIndex]) : ''),
              label: item => {
                if (isSleep) return fmtH(item.parsed.y);
                const x = moodByV(item.parsed.y);
                return `${x ? x.emoji + ' ' + x.label : ''}${SRC.mood[item.dataIndex] === 'journal' ? ' · по дневнику' : ''}`;
              },
              footer: () => 'Нажмите, чтобы изменить'
            }
          }
        },
        onClick: (evt, els, chart) => {
          const i = Math.round(chart.scales.x.getValueForPixel(evt.x));
          if (keys[i]) openDay(kind, keys[i]);
        },
        onHover: (evt, els, chart) => {
          const i = Math.round(chart.scales.x.getValueForPixel(evt.x));
          chart.canvas.style.cursor = keys[i] && keys[i] <= todayKey() ? 'pointer' : 'default';
        }
      },
      plugins: [bandPlugin, todayPlugin]
    });
  }

  function applyColors(ch, kind) {
    const tick = U.color('muted', 0.9);
    ch.options.scales.x.ticks.color = tick;
    ch.options.scales.y.ticks.color = tick;
    ch.options.scales.y.grid = { color: U.color('ink', 0.06) };
    const tt = ch.options.plugins.tooltip;
    tt.backgroundColor = U.color('bg1', 0.96); tt.borderColor = U.color('ink', 0.15); tt.borderWidth = 1;
    tt.titleColor = U.color('ink'); tt.bodyColor = U.color('ink', 0.9); tt.footerColor = U.color('muted');
    const ds = ch.data.datasets[0];
    ds.borderColor = U.color('accent');
    ds.pointBorderColor = U.color('accent');
    // точка «по дневнику» — полая: настроение взято из записей, а не отмечено
    ds.pointBackgroundColor = kind === 'mood' ? c => (SRC.mood[c.dataIndex] === 'journal' ? U.color('bg1') : U.color('accent')) : U.color('accent');
  }

  function renderCharts() {
    const today = todayKey();
    const sleep = keys.map(k => (k <= today ? sleepOf(k) : null));
    const moods = keys.map(k => (k <= today ? moodOf(k) : null));
    SRC.mood = moods.map(p => (p ? p.src : null));
    const ti = keys.indexOf(today);
    U.byId('month-sleep-list').innerHTML = keys.map((k, i) => (sleep[i] != null ? `<li>${dayLabel(k)}: ${fmtH(sleep[i])}</li>` : '')).join('');
    U.byId('month-mood-list').innerHTML = keys.map((k, i) => (moods[i] ? `<li>${dayLabel(k)}: ${moodByV(moods[i].v).label}</li>` : '')).join('');
    const noChart = !U.hasChart();
    U.$$('.month-nochart').forEach(el => el.classList.toggle('hidden', !noChart));
    if (noChart) return;
    [['sleep', sleep], ['mood', moods.map(p => (p ? p.v : null))]].forEach(([kind, data]) => {
      const ch = charts[kind] || (charts[kind] = makeChart(kind));
      if (!ch) return;
      ch.data.labels = keys.map((k, i) => String(i + 1));
      ch.data.datasets[0].data = data;
      ch.options.plugins.nfToday = { index: ti >= 0 ? ti : null };
      applyColors(ch, kind);
      ch.update();
    });
  }

  function renderSummary() {
    const past = keys.filter(k => k <= todayKey());
    const st = stats(past, sleepOf, k => { const x = moodOf(k); return x ? x.v : null; });
    U.setText('month-sleep-sum', st.nights
      ? `В среднем ${fmtH(Math.round(st.avgSleep * 10) / 10)} за ночь · ночей отмечено: ${st.nights}${st.under6 ? ` · короче 6 часов: ${st.under6}` : ''}`
      : 'Пока нет отметок. Нажмите на день на графике или отметьте сон на экране «Сегодня».');
    U.setText('month-mood-sum', st.days
      ? `Среднее настроение — ${moodName(st.avgMood)} (${fmt1(st.avgMood)} из 5) · дней отмечено: ${st.days}. Полые точки — настроение из записей дневника.`
      : 'Пока нет отметок. Нажмите на день на графике или отметьте настроение на экране «Сегодня».');
    const ins = U.byId('month-insight');
    if (st.link) {
      const diff = st.link.good - st.link.short;
      ins.innerHTML = `После ночей от 7 часов настроение в среднем <b>${fmt1(st.link.good)}</b> из 5, после более коротких — <b>${fmt1(st.link.short)}</b>${Math.abs(diff) >= 0.3 ? (diff > 0 ? '. Похоже, вам сон помогает.' : '. Интересно: у вас наоборот.') : '. Заметной разницы пока нет.'} Это наблюдение по вашим ${st.link.n} ${U.plural(st.link.n, 'дню', 'дням', 'дням')}, а не закон: посмотрите, повторится ли оно в следующем месяце.`;
    } else {
      ins.textContent = 'Отметьте сон и настроение хотя бы по три дня после ночей длиннее и короче 7 часов, и здесь появится, как сон влияет на ваше настроение.';
    }
  }

  function render() {
    if (!U.byId('view-month')) return;
    keys = monthKeys(view.y, view.m);
    wasCurrent = isCurrent();
    renderHead();
    renderGrid();
    renderCharts();
    renderSummary();
  }

  function shift(delta) {
    const d = new Date(view.y, view.m + delta, 1);
    const n = new Date();
    if (d.getFullYear() > n.getFullYear() || (d.getFullYear() === n.getFullYear() && d.getMonth() > n.getMonth())) return;
    view.y = d.getFullYear();
    view.m = d.getMonth();
    render();
  }

  NF.month = {
    core: { daysIn, keyOf, monthKeys, clampSleep, stats },
    sleepOf, moodOf, filled, setSleep, setMood, quickHTML, handleQuick, openDay,

    init() {
      const root = U.byId('view-month');
      root.addEventListener('click', e => {
        if (handleQuick(e)) return;
        const c = e.target.closest('[data-mg-h]');
        if (c && !c.disabled) { NF.habits.dayAction(c.dataset.mgH, c.dataset.mgK, c); return; }
        const add = e.target.closest('[data-month-add]');
        if (add) openPickDay(add.dataset.monthAdd);
      });
      U.byId('month-prev').addEventListener('click', () => shift(-1));
      U.byId('month-next').addEventListener('click', () => shift(1));
      U.byId('month-today').addEventListener('click', () => { const d = new Date(); view.y = d.getFullYear(); view.m = d.getMonth(); render(); });
      U.byId('month-motto').addEventListener('input', e => {
        const ym = `${view.y}-${pad(view.m + 1)}`;
        const v = e.target.value.trim();
        if (v) T().motto[ym] = v.slice(0, 80); else delete T().motto[ym];
        NF.store.save();
      });
      NF.bus.on('day:changed', () => {
        if (wasCurrent) { const d = new Date(); view.y = d.getFullYear(); view.m = d.getMonth(); }
      });
      ['habits:changed', 'tracker:changed', 'journal:changed', 'day:changed', 'activity:changed', 'store:external']
        .forEach(ev => NF.bus.on(ev, () => { if (NF.app.current === 'month') render(); }));
      NF.bus.on('theme:changed', () => { Object.keys(charts).forEach(k => { if (charts[k]) { applyColors(charts[k], k); charts[k].update('none'); } }); });
    },
    onShow: render
  };
})(window.NF);
