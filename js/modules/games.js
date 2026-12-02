/* ==========================================================================
   NeuroFlow · modules/games.js  (Модуль 10)
   Тренажёр мозга: короткие тесты из когнитивной психологии.
   N-back — рабочая память, повтор цифр — кратковременная память,
   блоки Корси — зрительно-пространственная память, тест Струпа —
   внимание и подавление помех, «Реакция и стоп» (Go/No-Go) — скорость
   реакции и самоконтроль. Результаты копятся и сравниваются с вашей
   энергией по модели сна; время реакции уточняет личную кривую энергии.
   ========================================================================== */
(function (NF) {
  'use strict';

  const U = NF.utils;
  const S = () => NF.store.s;
  const G = () => S().games;

  /* ---------- Вспомогательное ---------- */
  const rnd = n => Math.floor(Math.random() * n);
  const shuffle = a => { for (let i = a.length - 1; i > 0; i--) { const j = rnd(i + 1); [a[i], a[j]] = [a[j], a[i]]; } return a; };
  const median = a => { if (!a.length) return null; const s = a.slice().sort((x, y) => x - y), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
  const num = (v, d = 0) => v.toFixed(d).replace('.', ',');
  const pct = v => Math.round(v * 100) + '%';

  /* ---------- Чистая логика тестов (без DOM) ---------- */
  const core = {
    // N-back: позиции 0–8; на targetsCount случайных шагах позиция повторяет ту, что была N шагов назад
    nbackSeq(n, len, targetsCount) {
      const targets = new Set(shuffle(Array.from({ length: len - n }, (_, i) => i + n)).slice(0, targetsCount));
      const seq = [];
      for (let i = 0; i < len; i++) {
        if (targets.has(i)) seq.push(seq[i - n]);
        else { let p; do { p = rnd(9); } while (i >= n && p === seq[i - n]); seq.push(p); }
      }
      return { seq, targets };
    },
    // Индекс распознавания Pr = доля попаданий − доля ложных тревог (Snodgrass & Corwin, 1988)
    nbackScore(n, len, targets, responses) {
      let hits = 0, fa = 0, tg = 0, nt = 0;
      for (let i = n; i < len; i++) {
        const t = targets.has(i), r = responses.has(i);
        if (t) { tg++; if (r) hits++; } else { nt++; if (r) fa++; }
      }
      const pr = (tg ? hits / tg : 0) - (nt ? fa / nt : 0);
      const next = pr >= 0.8 ? Math.min(5, n + 1) : pr < 0.5 ? Math.max(1, n - 1) : n;
      // целая часть индекса — пройденный уровень, дробная — качество на нём
      return { hits, targets: tg, fa, nontargets: nt, pr, next, score: n - 1 + Math.max(0, pr) };
    },
    digits(len) {
      const d = [];
      while (d.length < len) { const x = 1 + rnd(9); if (x !== d[d.length - 1]) d.push(x); }
      return d;
    },
    // Лестница объёма памяти: верно — ряд длиннее на 1; две ошибки подряд на одной длине — конец
    spanStep(st, ok) {
      if (ok) return Object.assign({}, st, { best: st.len, len: st.len + 1, fails: 0, done: st.len + 1 > st.max });
      const fails = st.fails + 1;
      return Object.assign({}, st, { fails, done: fails >= 2 });
    },
    corsiSeq(len) { return shuffle([0, 1, 2, 3, 4, 5, 6, 7, 8]).slice(0, len); },
    // Струп: половина проб — цвет совпадает со словом, половина — нет; цвета букв распределены поровну
    stroopTrials(n) {
      const t = [];
      for (let i = 0; i < n; i++) {
        const ink = i % 4, cong = i < n / 2;
        t.push({ ink, word: cong ? ink : (ink + 1 + rnd(3)) % 4, cong });
      }
      return shuffle(t);
    },
    stroopStats(tr) {
      const rts = c => tr.filter(t => t.cong === c && t.ok && t.rt != null).map(t => t.rt);
      const con = median(rts(true)), inc = median(rts(false));
      return { con, inc, interference: con != null && inc != null ? inc - con : null, acc: tr.length ? tr.filter(t => t.ok).length / tr.length : 0 };
    },
    // Go/No-Go: не больше двух «стоп» подряд, иначе задача превращается в угадывание
    gngTrials(n, nogo) {
      let t;
      do { t = shuffle(Array.from({ length: n }, (_, i) => i < nogo)); } while (t.some((x, i) => x && t[i + 1] && t[i + 2]));
      return t.map(isNogo => ({ go: !isNogo, pressed: false, rt: null }));
    },
    gngStats(tr) {
      const go = tr.filter(t => t.go), nogo = tr.filter(t => !t.go);
      const hits = go.filter(t => t.pressed && t.rt >= 100);   // быстрее 100 мс — угадывание, а не реакция
      return {
        rt: median(hits.map(t => t.rt)),
        omission: go.length ? (go.length - hits.length) / go.length : 0,
        commission: nogo.length ? nogo.filter(t => t.pressed).length / nogo.length : 0
      };
    }
  };

  /* ---------- Таймеры текущего теста ---------- */
  let timeScale = 1;   // меньше 1 — ускоренный прогон для демонстрации и проверки
  const timers = new Set();
  function later(fn, ms) {
    const id = setTimeout(() => { timers.delete(id); fn(); }, ms * timeScale);
    timers.add(id);
    return id;
  }
  function cancel(id) { clearTimeout(id); timers.delete(id); }
  function clearTimers() { timers.forEach(clearTimeout); timers.clear(); }
  const now = () => performance.now();

  let current = 'nback';   // выбранный тест
  let run = null;          // идущий тест
  let chart = null;
  const alive = id => !!run && run.id === id;
  const $ = id => U.byId(id);
  const stage = () => $('gm-stage');
  const setStage = html => { stage().innerHTML = html; };
  function flash(el, ok) {
    if (!el) return;
    el.classList.remove('gm-ok', 'gm-bad');
    void el.offsetWidth;
    el.classList.add(ok ? 'gm-ok' : 'gm-bad');
    setTimeout(() => el.classList.remove('gm-ok', 'gm-bad'), 280);
  }
  const meta = (left, right) => `<div class="gm-meta"><span class="chip chip-accent">${left}</span><span class="metric">${right}</span></div>`;

  /* ---------- N-back ---------- */
  const nback = {
    id: 'nback', icon: '🧩', name: 'N-back', skill: 'Рабочая память', time: '≈ 1 мин', better: 'higher',
    fmt: v => num(v, 2),
    keys: 'Пробел или кнопка «Совпадает» · Esc — остановить',
    rules() {
      const n = G().nbackLevel || 2;
      return [
        'Квадрат загорается в одной из девяти клеток — раз в 2,5 секунды.',
        `Нажмите «Совпадает», если клетка та же, что <b>${n} ${U.plural(n, 'шаг', 'шага', 'шагов')} назад</b>.`,
        'Уровень подстраивается сам: от 80% точности — следующий N, ниже 50% — на шаг легче.'
      ];
    },
    start() {
      const n = G().nbackLevel || 2, len = 20 + n;
      const { seq, targets } = core.nbackSeq(n, len, 6);
      run = { id: 'nback', n, len, seq, targets, responses: new Set(), i: -1 };
      setStage(`<div class="gm-center">${meta(`${n}-back`, `<span id="gm-prog">0 / ${len}</span>`)}
        <div class="nb-grid">${Array.from({ length: 9 }, (_, k) => `<div class="nb-cell" data-cell="${k}"></div>`).join('')}</div>
        <button class="btn btn-primary btn-lg mt-6 nb-match" data-gm="match">Совпадает</button>
      </div>`);
      const step = () => {
        if (!alive('nback')) return;
        run.i++;
        if (run.i >= run.len) { finish(nback.result()); return; }
        const cell = stage().querySelectorAll('.nb-cell')[run.seq[run.i]];
        cell.classList.add('on');
        U.setText('gm-prog', `${run.i + 1} / ${run.len}`);
        later(() => cell.classList.remove('on'), 500);
        later(step, 2500);
      };
      later(step, 600);
    },
    match() {
      if (!alive('nback') || run.i < 0 || run.responses.has(run.i)) return;
      run.responses.add(run.i);
      flash(stage().querySelector('.nb-match'), run.targets.has(run.i));
    },
    onKey(e) {
      if (e.code !== 'Space' && e.code !== 'KeyJ') return false;
      if (!e.repeat) nback.match();
      return true;
    },
    result() {
      const r = core.nbackScore(run.n, run.len, run.targets, run.responses);
      G().nbackLevel = r.next;
      return {
        score: r.score,
        metrics: { n: run.n, pr: +r.pr.toFixed(3), hits: r.hits, targets: r.targets, fa: r.fa, nontargets: r.nontargets, next: r.next },
        headline: `${run.n}-back · индекс`,
        summary: `Попадания: ${r.hits} из ${r.targets} · ложные нажатия: ${r.fa} из ${r.nontargets} · точность ${pct(Math.max(0, r.pr))}.`,
        note: r.next > run.n ? `Отлично — в следующий раз будет ${r.next}-back.` : r.next < run.n ? `В следующий раз — ${r.next}-back: закрепите базу.` : `Уровень ${run.n}-back сохраняется, пока точность не дойдёт до 80%.`,
        unlock: run.n >= 3 && r.pr >= 0.6 ? 'nback3' : null
      };
    }
  };

  /* ---------- Повтор цифр ---------- */
  const span = {
    id: 'span', icon: '🔢', name: 'Повтор цифр', skill: 'Кратковременная память', time: '1–3 мин', better: 'higher',
    series: [['fwd', 'вперёд'], ['bwd', 'назад']],
    fmt: v => `${Math.round(v)} ${U.plural(Math.round(v), 'цифра', 'цифры', 'цифр')}`,
    keys: 'Цифры с клавиатуры или на экране · Backspace — стереть · Esc — остановить',
    rules() {
      const bwd = (G().spanMode || 'fwd') === 'bwd';
      return [
        'Цифры появляются по одной, раз в секунду. Запомните их порядок.',
        bwd ? 'Затем введите их <b>в обратном порядке</b> — с последней до первой.' : 'Затем введите их <b>в том же порядке</b>.',
        'После верного ответа ряд удлиняется на одну цифру. Две ошибки подряд на одной длине — конец теста.'
      ];
    },
    options() {
      const mode = G().spanMode || 'fwd';
      return `<div class="seg mt-4">${[['fwd', 'Вперёд'], ['bwd', 'Назад']].map(([k, n]) => `<button data-span-mode="${k}" aria-pressed="${mode === k}">${n}</button>`).join('')}</div>`;
    },
    start() {
      const mode = G().spanMode || 'fwd';
      run = { id: 'span', mode, st: { len: mode === 'fwd' ? 3 : 2, fails: 0, best: 0, max: 12, done: false }, seq: [], input: [], phase: 'show' };
      span.next();
    },
    next() {
      if (!alive('span')) return;
      run.seq = core.digits(run.st.len);
      run.input = [];
      run.phase = 'show';
      setStage(`<div class="gm-center">${meta(run.mode === 'fwd' ? 'Вперёд' : 'Назад', `${run.st.len} ${U.plural(run.st.len, 'цифра', 'цифры', 'цифр')}`)}
        <div class="span-digit" id="span-digit"></div>
        <div class="span-input" id="span-input"></div>
        <div class="span-pad" id="span-pad" hidden>${[1, 2, 3, 4, 5, 6, 7, 8, 9].map(d => `<button data-digit="${d}">${d}</button>`).join('')}<button data-digit="back" class="col-start-3" aria-label="Стереть">⌫</button></div>
      </div>`);
      let k = 0;
      const show = () => {
        if (!alive('span')) return;
        const el = $('span-digit');
        if (k >= run.seq.length) {
          run.phase = 'input';
          el.innerHTML = `<span class="span-ask">${run.mode === 'fwd' ? 'Введите цифры по порядку' : 'Введите цифры в обратном порядке'}</span>`;
          $('span-pad').hidden = false;
          span.renderInput();
          return;
        }
        el.textContent = run.seq[k++];
        later(() => { if (alive('span')) el.textContent = ''; }, 800);
        later(show, 1050);
      };
      later(show, 500);
    },
    renderInput() {
      $('span-input').textContent = run.input.map(String).concat(Array(run.seq.length - run.input.length).fill('_')).join(' ');
    },
    press(d) {
      if (!alive('span') || run.phase !== 'input') return;
      if (d === 'back') run.input.pop();
      else if (run.input.length < run.seq.length) run.input.push(d);
      span.renderInput();
      if (run.input.length === run.seq.length) { run.phase = 'check'; later(span.check, 250); }
    },
    check() {
      if (!alive('span')) return;
      const want = run.mode === 'fwd' ? run.seq : run.seq.slice().reverse();
      const ok = want.join('') === run.input.join('');
      $('span-digit').innerHTML = ok ? '<span class="text-good">✓</span>' : `<span class="span-ask text-bad">Было: ${want.join(' ')}</span>`;
      $('span-pad').hidden = true;
      run.st = core.spanStep(run.st, ok);
      later(() => { if (!alive('span')) return; if (run.st.done) finish(span.result()); else span.next(); }, ok ? 700 : 1600);
    },
    onKey(e) {
      const m = /^(?:Digit|Numpad)([1-9])$/.exec(e.code);
      if (m) { span.press(+m[1]); return true; }
      if (e.code === 'Backspace') { span.press('back'); return true; }
      return false;
    },
    result() {
      const best = run.st.best;
      return {
        score: best,
        metrics: { mode: run.mode, span: best },
        headline: run.mode === 'fwd' ? 'Цифры по порядку' : 'Цифры в обратном порядке',
        summary: best ? `Вы верно повторили ряд из ${best} ${U.plural(best, 'цифры', 'цифр', 'цифр')}.` : 'Ни один ряд не удался — попробуйте ещё раз в спокойном темпе.',
        note: run.mode === 'fwd' ? 'Взрослые обычно повторяют по порядку 5–9 цифр — «магическое число 7 ± 2» (Miller, 1956).' : 'В обратном порядке обычно на 1–2 цифры меньше: ряд нужно не только удержать, но и перевернуть.',
        unlock: run.mode === 'fwd' && best >= 7 ? 'span7' : null
      };
    }
  };

  /* ---------- Блоки Корси ---------- */
  // неровная раскладка, как на доске Корси: глазу не за что зацепиться
  const BLOCKS = [[10, 14], [44, 6], [77, 18], [24, 42], [58, 34], [85, 50], [8, 72], [40, 76], [70, 74]];
  const corsi = {
    id: 'corsi', icon: '🟦', name: 'Блоки Корси', skill: 'Зрительно-пространственная память', time: '1–3 мин', better: 'higher',
    fmt: v => `${Math.round(v)} ${U.plural(Math.round(v), 'блок', 'блока', 'блоков')}`,
    keys: 'Мышь или касание · Esc — остановить',
    rules: () => [
      'Блоки загораются по одному. Запомните порядок.',
      'Затем нажмите на блоки в том же порядке.',
      'После верного ответа последовательность удлиняется на один блок. Две ошибки подряд на одной длине — конец теста.'
    ],
    start() {
      run = { id: 'corsi', st: { len: 3, fails: 0, best: 0, max: 9, done: false }, seq: [], input: [], phase: 'show' };
      setStage(`<div class="gm-center">${meta('<span id="corsi-len">3 блока</span>', '<span id="corsi-msg">Смотрите</span>')}
        <div class="corsi-board">${BLOCKS.map(([x, y], k) => `<button class="corsi-block" data-block="${k}" style="left:${x}%;top:${y}%" aria-label="Блок ${k + 1}"></button>`).join('')}</div>
      </div>`);
      later(corsi.next, 500);
    },
    next() {
      if (!alive('corsi')) return;
      run.seq = core.corsiSeq(run.st.len);
      run.input = [];
      run.phase = 'show';
      U.setText('corsi-len', `${run.st.len} ${U.plural(run.st.len, 'блок', 'блока', 'блоков')}`);
      U.setText('corsi-msg', 'Смотрите');
      const blocks = stage().querySelectorAll('.corsi-block');
      let k = 0;
      const show = () => {
        if (!alive('corsi')) return;
        if (k >= run.seq.length) { run.phase = 'input'; U.setText('corsi-msg', 'Повторите порядок'); return; }
        const b = blocks[run.seq[k++]];
        b.classList.add('on');
        later(() => b.classList.remove('on'), 700);
        later(show, 1000);
      };
      later(show, 400);
    },
    tap(k) {
      if (!alive('corsi') || run.phase !== 'input') return;
      const b = stage().querySelectorAll('.corsi-block')[k];
      b.classList.add('on');
      setTimeout(() => b.classList.remove('on'), 180);
      run.input.push(k);
      if (run.input.length < run.seq.length) return;
      run.phase = 'check';
      const ok = run.input.join() === run.seq.join();
      U.setText('corsi-msg', ok ? '✓ Верно' : '✗ Ошибка');
      flash(stage().querySelector('.corsi-board'), ok);
      run.st = core.spanStep(run.st, ok);
      later(() => { if (!alive('corsi')) return; if (run.st.done) finish(corsi.result()); else corsi.next(); }, 900);
    },
    onKey: () => false,
    result() {
      const best = run.st.best;
      return {
        score: best,
        metrics: { span: best },
        headline: 'Объём зрительной памяти',
        summary: best ? `Вы верно повторили последовательность из ${best} ${U.plural(best, 'блока', 'блоков', 'блоков')}.` : 'Ни одна последовательность не удалась — попробуйте ещё раз.',
        note: 'У взрослых обычно 5–7 блоков (Kessels et al., 2000). Это зрительно-пространственный «блокнот» рабочей памяти.'
      };
    }
  };

  /* ---------- Тест Струпа ---------- */
  const INKS = [
    { name: 'красный', word: 'КРАСНЫЙ', color: '#f87171' },
    { name: 'зелёный', word: 'ЗЕЛЁНЫЙ', color: '#4ade80' },
    { name: 'синий', word: 'СИНИЙ', color: '#60a5fa' },
    { name: 'жёлтый', word: 'ЖЁЛТЫЙ', color: '#facc15' }
  ];
  const STROOP_N = 32;
  const stroop = {
    id: 'stroop', icon: '🎨', name: 'Тест Струпа', skill: 'Внимание и подавление помех', time: '≈ 1 мин', better: 'lower',
    fmt: v => `${v >= 0 ? '+' : '−'}${Math.abs(Math.round(v))} мс`,
    keys: 'Клавиши 1–4 или кнопки · Esc — остановить',
    rules: () => [
      'На экране слово — название цвета, написанное каким-то цветом.',
      'Нажмите кнопку с <b>цветом букв</b>, а не со значением слова: «СИНИЙ» красными буквами — это «красный».',
      'Результат — на сколько миллисекунд несовпадение замедляет ответ. Если вы с трудом различаете цвета, результат будет неточным.'
    ],
    start() {
      run = { id: 'stroop', trials: core.stroopTrials(STROOP_N), i: -1, onset: 0, wait: false, to: null };
      setStage(`<div class="gm-center">${meta('Цвет букв', `<span id="gm-prog">0 / ${STROOP_N}</span>`)}
        <div class="stroop-word" id="stroop-word">+</div>
        <div class="stroop-keys">${INKS.map((c, k) => `<button data-ink="${k}"><span class="sw" style="background:${c.color}"></span>${k + 1} · ${c.name}</button>`).join('')}</div>
      </div>`);
      later(stroop.next, 600);
    },
    next() {
      if (!alive('stroop')) return;
      run.i++;
      if (run.i >= run.trials.length) { finish(stroop.result()); return; }
      const el = $('stroop-word');
      el.style.color = '';
      el.textContent = '+';
      U.setText('gm-prog', `${run.i + 1} / ${run.trials.length}`);
      later(() => {
        if (!alive('stroop')) return;
        const t = run.trials[run.i];
        el.textContent = INKS[t.word].word;
        el.style.color = INKS[t.ink].color;
        run.onset = now();
        run.wait = true;
        run.to = later(() => stroop.answer(null), 3000);
      }, 450);
    },
    answer(k) {
      if (!alive('stroop') || !run.wait) return;
      run.wait = false;
      if (run.to) cancel(run.to);
      const t = run.trials[run.i];
      t.rt = k == null ? null : now() - run.onset;
      t.ok = k === t.ink;
      const el = $('stroop-word');
      el.style.color = '';
      el.innerHTML = t.ok ? '<span class="text-good">✓</span>' : `<span class="text-bad">${k == null ? 'время' : '✗'}</span>`;
      later(stroop.next, t.ok ? 200 : 450);
    },
    onKey(e) {
      const m = /^(?:Digit|Numpad)([1-4])$/.exec(e.code);
      if (!m) return false;
      if (!e.repeat) stroop.answer(+m[1] - 1);
      return true;
    },
    result() {
      const s = core.stroopStats(run.trials);
      return {
        score: s.interference,
        metrics: { con: s.con && Math.round(s.con), inc: s.inc && Math.round(s.inc), acc: +s.acc.toFixed(3) },
        headline: 'Помехи от слова',
        summary: s.interference == null ? 'Слишком мало верных ответов, чтобы посчитать результат.' : `Совпадающий цвет: ${Math.round(s.con)} мс · несовпадающий: ${Math.round(s.inc)} мс · верных ответов ${pct(s.acc)}.`,
        note: s.acc < 0.75 ? 'Много ошибок — результат неточный. Попробуйте в спокойном темпе: важнее не ошибаться.' : 'Чем меньше разница, тем легче мозгу подавлять автоматическое чтение слова (MacLeod, 1991).'
      };
    }
  };

  /* ---------- Реакция и стоп (Go/No-Go) ---------- */
  const GNG_N = 40, GNG_NOGO = 10;
  const gng = {
    id: 'gng', icon: '🚦', name: 'Реакция и стоп', skill: 'Скорость реакции и самоконтроль', time: '≈ 1 мин', better: 'lower',
    fmt: v => `${Math.round(v)} мс`,
    keys: 'Пробел или касание поля · Esc — остановить',
    rules: () => [
      'В центре появляется круг или крестик.',
      'На <b>круг</b> жмите как можно быстрее, на <b>крестик</b> — не жмите.',
      'Считается скорость ответа на круг; нажатия на крестик показывают, насколько легко вам остановить уже начатое действие.'
    ],
    start() {
      run = { id: 'gng', trials: core.gngTrials(GNG_N, GNG_NOGO), i: -1, onset: 0, open: false, early: 0 };
      setStage(`<div class="gng-zone">${meta('Круг — жми, крестик — нет', `<span id="gm-prog">0 / ${GNG_N}</span>`)}
        <div class="gng-stim" id="gng-stim"></div>
      </div>`);
      later(gng.next, 900);
    },
    next() {
      if (!alive('gng')) return;
      run.i++;
      if (run.i >= run.trials.length) { finish(gng.result()); return; }
      U.setText('gm-prog', `${run.i + 1} / ${run.trials.length}`);
      const el = $('gng-stim');
      el.className = 'gng-stim';
      later(() => {
        if (!alive('gng')) return;
        el.className = 'gng-stim ' + (run.trials[run.i].go ? 'go' : 'nogo');
        run.onset = now();
        run.open = true;
        later(() => { if (!alive('gng')) return; run.open = false; el.className = 'gng-stim'; gng.next(); }, 800);
      }, 700 + rnd(700));
    },
    press() {
      if (!alive('gng') || run.i < 0) return;
      const t = run.trials[run.i];
      if (!run.open) { run.early++; flash($('gng-stim'), false); return; }
      if (t.pressed) return;
      t.pressed = true;
      t.rt = now() - run.onset;
      flash($('gng-stim'), t.go);
    },
    onKey(e) {
      if (e.code !== 'Space') return false;
      if (!e.repeat) gng.press();
      return true;
    },
    result() {
      const s = core.gngStats(run.trials);
      return {
        score: s.rt,
        metrics: { rt: s.rt && Math.round(s.rt), omission: +s.omission.toFixed(3), commission: +s.commission.toFixed(3), early: run.early },
        headline: 'Время реакции',
        summary: s.rt == null ? 'Нет ни одного ответа на круг — попробуйте ещё раз.' : `Пропущено кругов: ${pct(s.omission)} · нажатий на крестик: ${pct(s.commission)}${run.early ? ` · фальстартов: ${run.early}` : ''}.`,
        note: s.commission > 0.3 ? 'Много нажатий на крестик: скорость важна, но умение вовремя остановиться — тоже часть результата.' : 'Скорость реакции заметно меняется в течение дня и после недосыпа — сравните утро и вечер.'
      };
    }
  };

  const GAMES = { nback, span, corsi, stroop, gng };
  const ORDER = ['nback', 'span', 'corsi', 'stroop', 'gng'];

  /* ---------- Результаты ---------- */
  const modeOf = id => (id === 'span' ? G().spanMode || 'fwd' : null);
  const resultsOf = (id, mode) => G().results.filter(r => r.game === id && r.score != null && (!mode || (r.metrics || {}).mode === mode));
  function bestOf(id, mode) {
    const v = resultsOf(id, mode).map(r => r.score);
    if (!v.length) return null;
    return GAMES[id].better === 'higher' ? Math.max(...v) : Math.min(...v);
  }
  const playedToday = () => G().results.some(r => U.todayKey(new Date(r.ts)) === U.todayKey());
  function todayGame() {
    const d = new Date();
    const day = Math.floor((d - new Date(d.getFullYear(), 0, 0)) / 864e5);
    return ORDER[day % ORDER.length];
  }

  /** Сравнение результатов при высокой и низкой энергии по модели сна. */
  function insight(id, mode) {
    const g = GAMES[id];
    const rs = resultsOf(id, mode);
    const parts = [];
    const withE = rs.filter(r => r.energy != null);
    const hi = withE.filter(r => r.energy >= 65), lo = withE.filter(r => r.energy < 50);
    if (hi.length >= 3 && lo.length >= 3) {
      const a = U.avg(hi.map(r => r.score)), b = U.avg(lo.map(r => r.score));
      const gain = g.better === 'higher' ? a - b : b - a;
      const rel = Math.abs(gain) / Math.max(1e-9, Math.abs(b)) * 100;
      parts.push(`При высокой энергии (от 65%) в среднем ${g.fmt(a)}, при низкой (до 50%) — ${g.fmt(b)}. ` +
        (rel < 3 ? 'Результат почти не зависит от энергии по модели.'
          : gain > 0 ? `На подъёме вы лучше на ${Math.round(rel)}% — сложное стоит ставить на пик.`
            : 'На низкой энергии результат даже лучше: возможно, модель не угадывает ваш ритм. Отметки самочувствия помогут её подстроить.'));
    } else {
      const need = Math.max(0, 3 - hi.length) + Math.max(0, 3 - lo.length);
      parts.push(`Сыграйте ещё ${need} ${U.plural(need, 'раз', 'раза', 'раз')} при разной энергии — утром, на пике и вечером, — и здесь появится сравнение с вашей кривой энергии.`);
    }
    if (rs.length >= 10) {
      const first = U.avg(rs.slice(0, 5).map(r => r.score)), last = U.avg(rs.slice(-5).map(r => r.score));
      const gain = g.better === 'higher' ? last - first : first - last;
      parts.push(gain > 0 ? `Последние 5 игр лучше первых 5: ${g.fmt(first)} → ${g.fmt(last)}.` : `Последние 5 игр не лучше первых 5 (${g.fmt(first)} → ${g.fmt(last)}) — нормально: результат зависит от сна и времени суток.`);
    }
    return parts.join(' ');
  }

  /* ---------- Экраны ---------- */
  function stop() { clearTimers(); run = null; }
  function abort(msg) {
    if (!run) return;
    stop();
    intro(current);
    if (msg) U.toast(msg, { type: 'warn' });
  }

  function intro(id) {
    stop();
    current = id;
    const g = GAMES[id];
    setStage(`<div class="gm-center">
      <div class="text-5xl emo">${g.icon}</div>
      <div class="font-display text-2xl font-bold mt-3">${g.name}</div>
      <div class="text-sm text-muted mt-1">${g.skill} · ${g.time}</div>
      <ul class="gm-rules">${g.rules().map(r => `<li>${r}</li>`).join('')}</ul>
      ${g.options ? g.options() : ''}
      <button class="btn btn-primary btn-lg mt-6" data-gm="start">${U.icon('play')}Начать</button>
      <div class="text-xs text-muted mt-3">${g.keys}</div>
    </div>`);
    renderTiles();
    renderSide();
  }

  function begin() {
    const g = GAMES[current];
    stop();
    run = { id: '_count' };
    let n = 3;
    const tick = () => {
      if (!alive('_count')) return;
      if (!n) { run = null; g.start(); return; }
      setStage(`<div class="gm-count">${n--}</div>`);
      later(tick, 650);
    };
    tick();
  }

  function finish(res) {
    clearTimers();
    const id = run.id, g = GAMES[id];
    run = null;
    if (res.score == null || !Number.isFinite(res.score)) { showResult(id, res, null, null, false); return; }
    const mode = (res.metrics || {}).mode;
    const prevBest = bestOf(id, mode);
    const e = NF.bio.energyNow();
    const rec = { id: U.uid('gm'), game: id, ts: Date.now(), score: +res.score.toFixed(3), metrics: res.metrics, energy: e == null ? null : Math.round(e) };
    G().results = G().results.concat(rec).slice(-600);
    NF.store.save();
    NF.store.logActivity('games', 1);
    NF.game.unlock('brain_first');
    if (res.unlock) NF.game.unlock(res.unlock);
    // время реакции — объективная точка для личной подстройки кривой энергии
    if (id === 'gng') NF.bio.observeScore('gng', -rec.score);
    const record = prevBest != null && (g.better === 'higher' ? rec.score > prevBest : rec.score < prevBest);
    showResult(id, res, rec, prevBest, record);
    if (record) NF.game.confetti(50);
    NF.bus.emit('games:changed');
  }

  function showResult(id, res, rec, prevBest, record) {
    const g = GAMES[id];
    const cmp = !rec ? '' : prevBest == null ? 'Первый результат — точка отсчёта.' : record ? `Новый личный рекорд! Прежний — ${g.fmt(prevBest)}.` : `Ваш лучший — ${g.fmt(prevBest)}.`;
    setStage(`<div class="gm-center">
      <div class="text-4xl emo">${g.icon}</div>
      <div class="eyebrow mt-3">${res.headline || g.name}</div>
      <div class="gm-score ${record ? 'text-accent' : ''}">${rec ? g.fmt(rec.score) : '—'}</div>
      <div class="text-sm font-semibold mt-2">${cmp}</div>
      <p class="text-sm text-muted mt-3 leading-relaxed">${res.summary}</p>
      <p class="text-xs text-muted mt-2 leading-relaxed">${res.note || ''}</p>
      ${rec && rec.energy != null ? `<div class="chip mt-4">Энергия по модели сна: ${rec.energy}%</div>` : ''}
      <div class="flex flex-wrap justify-center gap-2 mt-5">
        <button class="btn btn-primary" data-gm="start">${U.icon('reset')}Ещё раз</button>
        <button class="btn" data-gm="intro">Правила</button>
      </div>
    </div>`);
    renderTiles();
    renderSide();
  }

  function bestText(id) {
    const g = GAMES[id];
    if (g.series) {
      const parts = g.series.map(([m, n]) => { const b = bestOf(id, m); return b == null ? null : `${n} ${Math.round(b)}`; }).filter(Boolean);
      return parts.length ? 'лучший: ' + parts.join(' · ') : 'ещё не играли';
    }
    const b = bestOf(id);
    return b == null ? 'ещё не играли' : 'лучший: ' + g.fmt(b);
  }

  function renderTiles() {
    const box = $('gm-tiles');
    if (!box) return;
    const today = todayGame();
    const done = new Set(G().results.filter(r => U.todayKey(new Date(r.ts)) === U.todayKey()).map(r => r.game));
    box.innerHTML = ORDER.map(id => {
      const g = GAMES[id];
      const chip = done.has(id) ? `<span class="chip chip-good ml-auto">${id === today ? 'сегодня ✓' : '✓'}</span>`
        : id === today ? '<span class="chip chip-accent ml-auto">сегодня</span>' : '';
      return `<button class="gm-tile" data-game="${id}" aria-pressed="${id === current}">
        <div class="flex items-center flex-wrap gap-2"><span class="text-2xl emo">${g.icon}</span>${chip}</div>
        <div class="font-bold mt-2">${g.name}</div>
        <div class="text-xs text-muted">${g.skill}</div>
        <div class="metric text-xs mt-2">${bestText(id)}</div>
      </button>`;
    }).join('');
    const tg = GAMES[today];
    U.setText('gm-today', playedToday() ? 'Тренировка сегодня уже есть ✓' : `Тренировка дня: ${tg.name}`);
  }

  function renderSide() {
    const g = GAMES[current];
    const mode = modeOf(current);
    const rs = resultsOf(current, mode);
    U.setText('gm-side-title', g.name + (mode ? (mode === 'fwd' ? ' · вперёд' : ' · назад') : ''));
    const best = bestOf(current, mode);
    U.setText('gm-best', best == null ? 'нет результатов' : 'лучший: ' + g.fmt(best));
    const last = rs[rs.length - 1];
    const box = (k, v, s) => `<div class="stat-box"><div class="k">${k}</div><div class="v !text-base">${v}</div><div class="s">${s}</div></div>`;
    $('gm-stats').innerHTML = [
      box('Последний', last ? g.fmt(last.score) : '—', last ? new Date(last.ts).toLocaleDateString('ru-RU', { day: 'numeric', month: 'short' }) + ', ' + U.timeOf(last.ts) : 'ещё не было'),
      box('Среднее за 7 игр', rs.length ? g.fmt(U.avg(rs.slice(-7).map(r => r.score))) : '—', rs.length ? `из ${Math.min(7, rs.length)}` : ''),
      box('Сыграно', String(rs.length), U.plural(rs.length, 'раз', 'раза', 'раз')),
      box('Лучше', g.better === 'higher' ? 'больше' : 'меньше', 'на графике лучше — выше')
    ].join('');
    $('gm-insight').textContent = insight(current, mode);
    updateChart();
  }

  /* ---------- График прогресса ---------- */
  function buildChart() {
    if (chart || !U.hasChart() || !$('gm-chart')) return;
    chart = new Chart($('gm-chart'), {
      type: 'line',
      data: { datasets: [] },
      options: {
        responsive: true, maintainAspectRatio: false, parsing: false, animation: { duration: 300 },
        interaction: { mode: 'nearest', intersect: false, axis: 'x' },
        scales: {
          x: { type: 'linear', min: 1, ticks: { precision: 0, maxTicksLimit: 8, callback: v => '№' + v }, grid: { display: false }, border: { display: false } },
          y: { grace: '10%', ticks: { maxTicksLimit: 5 }, border: { display: false } }
        },
        plugins: {
          legend: { display: false },
          tooltip: { callbacks: { title: items => (items.length ? `Игра №${items[0].parsed.x}` : ''), label: item => ` ${item.dataset.label}: ${GAMES[current].fmt(item.parsed.y)}` } }
        }
      }
    });
    applyColors();
  }
  function applyColors() {
    if (!chart) return;
    const ink = U.color('ink', 0.06), tick = U.color('muted', 0.9);
    chart.options.scales.x.ticks.color = tick;
    chart.options.scales.y.ticks.color = tick;
    chart.options.scales.y.grid = { color: ink };
    const tt = chart.options.plugins.tooltip;
    tt.backgroundColor = U.color('bg1', 0.96); tt.borderColor = U.color('ink', 0.15); tt.borderWidth = 1; tt.titleColor = U.color('ink'); tt.bodyColor = U.color('ink', 0.9);
  }
  function updateChart() {
    if (!chart) return;
    const g = GAMES[current];
    const series = g.series || [[null, g.name]];
    const colors = ['accent', 'accent2'];
    chart.data.datasets = series.map(([m, label], k) => ({
      label: g.series ? `Цифры ${label}` : label,
      data: resultsOf(current, m).slice(-30).map((r, i) => ({ x: i + 1, y: r.score })),
      borderColor: U.color(colors[k]), backgroundColor: U.color(colors[k]), borderWidth: 2, tension: 0.3,
      pointRadius: 3, pointHoverRadius: 5
    }));
    // «лучше — выше» для всех тестов: у времени реакции и помех ось перевёрнута
    chart.options.scales.y.reverse = g.better === 'lower';
    chart.update();
  }

  /* ---------- Пульт ---------- */
  function renderDash() {
    const box = $('dash-games');
    if (!box) return;
    const today = todayGame(), tg = GAMES[today];
    const done = playedToday();
    U.setText('dash-games-sub', done ? 'Сегодня тренировка уже есть — можно пройти ещё один тест.' : `Тренировка дня: ${tg.name} — ${tg.skill.toLowerCase()}, ${tg.time}.`);
    $('dash-games-start').innerHTML = `${U.icon('play')}<span>${done ? 'Ещё тест' : tg.name}</span>`;
    box.innerHTML = ORDER.map(id => {
      const g = GAMES[id];
      return `<button class="gm-tile !p-3" data-dash-game="${id}"><div class="flex items-center gap-2"><span class="text-xl emo">${g.icon}</span><span class="font-bold text-sm">${g.name}</span></div><div class="metric text-[11px] text-muted mt-1.5">${bestText(id)}</div></button>`;
    }).join('');
  }

  function open(id) {
    current = GAMES[id] ? id : current;
    NF.app.go('games');
    intro(current);
  }

  const games = {
    core, GAMES, ORDER,
    get timeScale() { return timeScale; },
    set timeScale(v) { timeScale = U.clamp(+v || 1, 0.05, 1); },
    open, renderDash, todayGame, playedToday,

    /** Напоминание о тренировке дня, если сегодня ещё не играли. */
    events() {
      const m = NF.bio && NF.bio.model;
      if (!m || playedToday()) return [];
      const g = GAMES[todayGame()];
      const t = m.windows.peak1 ? m.windows.peak1.start + 0.5 : m.wake + 2.5;
      return [{ id: 'games-today', t, window: 1.5, view: 'games', icon: '🧩', title: '🧩 Тренировка мозга на пару минут', body: `Сегодня: ${g.name} — ${g.skill.toLowerCase()}. На подъёме энергии результат честнее всего.` }];
    },

    init() {
      current = todayGame();
      $('gm-tiles').addEventListener('click', e => {
        const b = e.target.closest('[data-game]');
        if (b) intro(b.dataset.game);
      });
      const st = stage();
      st.addEventListener('click', e => {
        const a = e.target.closest('[data-gm]');
        if (a) {
          if (a.dataset.gm === 'start') begin();
          else if (a.dataset.gm === 'intro') intro(current);
          else if (a.dataset.gm === 'match') nback.match();
          return;
        }
        const d = e.target.closest('[data-digit]');
        if (d) { span.press(d.dataset.digit === 'back' ? 'back' : +d.dataset.digit); return; }
        const b = e.target.closest('[data-block]');
        if (b) { corsi.tap(+b.dataset.block); return; }
        const m = e.target.closest('[data-span-mode]');
        if (m) { G().spanMode = m.dataset.spanMode; NF.store.save(); intro('span'); }
      });
      // там, где важна скорость, реагируем на касание, а не на отпускание
      st.addEventListener('pointerdown', e => {
        const ink = e.target.closest('[data-ink]');
        if (ink) { e.preventDefault(); stroop.answer(+ink.dataset.ink); return; }
        if (alive('gng') && e.target.closest('.gng-zone')) { e.preventDefault(); gng.press(); }
      });
      document.addEventListener('keydown', e => {
        if (NF.app.current !== 'games' || e.altKey || e.ctrlKey || e.metaKey) return;
        if (e.key === 'Escape' && run) { e.preventDefault(); abort(null); return; }
        if (run && GAMES[run.id] && GAMES[run.id].onKey(e)) e.preventDefault();
      });
      // пробел на кнопке, получившей фокус, не должен нажимать её второй раз
      document.addEventListener('keyup', e => { if (run && NF.app.current === 'games' && e.code === 'Space') e.preventDefault(); });
      document.addEventListener('visibilitychange', () => {
        if (document.hidden && run) abort('Тест остановлен: вкладка была скрыта, и время реакции посчиталось бы неверно.');
      });
      NF.bus.on('view:changed', v => { if (v !== 'games' && run) abort(null); });

      $('dash-games-start').addEventListener('click', () => open(todayGame()));
      $('dash-games').addEventListener('click', e => {
        const b = e.target.closest('[data-dash-game]');
        if (b) open(b.dataset.dashGame);
      });
      NF.bus.on('games:changed', renderDash);
      NF.bus.on('day:changed', () => { renderDash(); renderTiles(); });
      NF.bus.on('theme:changed', () => { applyColors(); if (chart) chart.update('none'); });
      intro(current);
      renderDash();
    },

    onShow() {
      buildChart();
      if (!run) intro(current);
      else { renderTiles(); renderSide(); }
    }
  };

  NF.games = games;
})(window.NF);
