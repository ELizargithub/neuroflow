/* ==========================================================================
   NeuroFlow · modules/notebook.js  (Модуль 04)
   Neuro-Notebook в стиле NotebookLM:
   • Smart-конспект (локальный TextRank + определения, или Claude через бэкенд);
   • флеш-карточки с интервальными повторениями (Лейтнер) и пред-сонным
     повторением за 45 минут до сна (консолидация в гиппокампе);
   • аудио-подкаст: диалог двух ведущих через speechSynthesis.
   ========================================================================== */
(function (NF) {
  'use strict';

  const U = NF.utils;
  const S = () => NF.store.s;
  const NB = () => S().notebook;

  const MIN = 60e3, DAY = 24 * 3600e3;
  const INTERVALS = [10 * MIN, DAY, 3 * DAY, 7 * DAY, 16 * DAY, 35 * DAY];
  const HOST_A = 'Ника', HOST_B = 'Лев';
  const NUM = { 2: 'два', 3: 'три', 4: 'четыре', 5: 'пять' };

  let tab = 'summary';
  const study = { queue: [], idx: 0, bedtime: false, reviewed: 0, practice: false };
  const pod = { lines: [], idx: -1, playing: false, paused: false, voices: [], token: 0, rate: 1 };

  const getText = () => U.byId('nb-text').value;
  const getTitle = () => U.byId('nb-title').value.trim() || 'Без названия';
  const wordCount = t => (t.match(/[A-Za-zА-Яа-яЁё0-9]+/g) || []).length;
  const useAI = () => NF.api.ai && U.byId('nb-use-ai').checked;
  const sleep = ms => new Promise(r => setTimeout(r, ms));

  function enough(text) {
    if (wordCount(text) >= 40) return true;
    U.toast('Добавьте текст лекции (минимум ~40 слов) или выберите демо-шаблон.', { type: 'warn', icon: '📄' });
    return false;
  }

  function setLoading(btn, on) { btn.classList.toggle('loading', on); btn.disabled = on; }

  /** Красивая (и честная) анимация шагов NLP-конвейера. */
  async function pipeline(steps) {
    const box = U.byId('nb-summary');
    setTab('summary');
    box.innerHTML = `<div class="py-10 max-w-sm mx-auto space-y-2" id="nb-pipe">${steps.map((s, i) => `<div class="flex items-center gap-3 text-sm opacity-40 transition-opacity" data-step="${i}"><span class="metric text-accent">${String(i + 1).padStart(2, '0')}</span><span>${s}</span><span class="ml-auto metric text-xs text-muted">…</span></div>`).join('')}</div>`;
    for (let i = 0; i < steps.length; i++) {
      const row = box.querySelector(`[data-step="${i}"]`);
      if (!row) return;
      row.classList.remove('opacity-40');
      await sleep(140);
      row.lastElementChild.textContent = '✓';
    }
  }

  /* ===================================================================
     Smart-конспект
     =================================================================== */
  function normalizeSummary(r, text, title) {
    const arr = x => (Array.isArray(x) ? x.filter(v => typeof v === 'string' && v.trim()).map(v => v.trim()) : []);
    const defs = Array.isArray(r.definitions) ? r.definitions.filter(d => d && d.term && d.def).map(d => ({ term: String(d.term), def: U.ensurePeriod(String(d.def)), q: `Что такое «${U.lowerFirst(String(d.term))}»?` })) : [];
    const sum = { title, tldr: String(r.tldr || '').trim(), bullets: arr(r.bullets), keywords: arr(r.keywords).slice(0, 10), definitions: defs, facts: arr(r.facts), engine: 'claude' };
    if (!sum.tldr || !sum.bullets.length) throw new Error('Неполный ответ ИИ');
    const words = wordCount(text);
    const sw = wordCount([sum.tldr].concat(sum.bullets).join(' '));
    sum.stats = { words, sentences: NF.nlp.splitSentences(text).length, summaryWords: sw, ratio: words ? sw / words : 0, readMin: words / 180, savedMin: Math.max(0, (words - sw) / 180) };
    return sum;
  }

  async function doSummary() {
    const text = getText();
    if (!enough(text)) return null;
    const btn = U.byId('nb-summarize');
    setLoading(btn, true);
    let sum = null;
    try {
      if (useAI()) {
        await pipeline(['Отправка текста в Claude', 'Семантический анализ', 'Структурирование конспекта']);
        const r = await NF.api.post('ai/notebook', { mode: 'summary', title: getTitle(), text });
        sum = normalizeSummary(r.result || {}, text, getTitle());
      }
    } catch (e) {
      U.toast(`Claude недоступен (${e.message}). Переключаюсь на локальный NLP-движок.`, { type: 'warn' });
      sum = null;
    }
    if (!sum) {
      await pipeline(['Токенизация и разбиение на предложения', 'Стемминг (Snowball, русский)', 'TF-IDF: ключевые понятия и словосочетания', 'TextRank: граф близости предложений', 'Поиск определений и фактов']);
      sum = NF.nlp.summarize(text, getTitle());
    }
    setLoading(btn, false);
    if (!sum) { U.toast('Не удалось выделить предложения — проверьте текст.', { type: 'warn' }); renderSummary(); return null; }
    NB().summary = sum;
    NB().summaryTitle = getTitle();
    NF.store.save();
    renderSummary();
    NF.bus.emit('notebook:summary', sum);
    return sum;
  }

  function kwClassifier(sum) {
    const stems = [];
    sum.keywords.forEach(k => NF.nlp.tokens(k).filter(NF.nlp.isContent).forEach(t => stems.push(t.s)));
    return t => (NF.nlp.isContent(t) && stems.some(s => NF.nlp.related(s, t.s)) ? 'kw' : null);
  }

  function renderSummary() {
    const box = U.byId('nb-summary');
    const sum = NB().summary;
    if (!sum) {
      box.innerHTML = `<div class="text-center py-14 text-muted"><div class="text-5xl mb-3 emo">🧠</div><div class="font-semibold text-ink">Конспект появится здесь</div><div class="text-sm mt-1">Выберите демо-шаблон или вставьте свой текст и нажмите «Smart-конспект».</div></div>`;
      return;
    }
    const cls = kwClassifier(sum);
    const hl = s => NF.nlp.highlight(s, cls);
    const st = sum.stats || {};
    const pct = Math.round((st.ratio || 0) * 100);
    box.innerHTML = `
      <div class="flex items-start justify-between gap-3 mb-4 flex-wrap">
        <div class="min-w-0"><div class="eyebrow">Smart-конспект</div><div class="font-display font-bold text-lg leading-snug mt-1">${U.escape(sum.title)}</div></div>
        <div class="flex gap-2 flex-wrap">
          <span class="chip ${sum.engine === 'claude' ? 'chip-accent' : ''}">${sum.engine === 'claude' ? '✨ Claude' : '⚙️ локальный NLP · TextRank'}</span>
          <button class="btn btn-sm" data-sum="copy">${U.icon('file')}Копировать</button>
          <button class="btn btn-sm" data-sum="md">${U.icon('download')}.md</button>
        </div>
      </div>
      <div class="nb-section nb-tldr"><div class="eyebrow mb-1">🎯 Суть</div><p>${hl(sum.tldr)}</p></div>
      ${sum.keywords.length ? `<div class="nb-section"><div class="eyebrow mb-2">🔑 Ключевые понятия</div><div class="flex flex-wrap gap-1.5">${sum.keywords.map(k => `<span class="chip chip-accent">${U.escape(k)}</span>`).join('')}</div></div>` : ''}
      ${sum.bullets.length ? `<div class="nb-section"><div class="eyebrow">📌 Главные тезисы</div><ol class="nb-bullets">${sum.bullets.map(b => `<li>${hl(b)}</li>`).join('')}</ol></div>` : ''}
      ${sum.definitions.length ? `<div class="nb-section"><div class="eyebrow mb-1">📖 Определения</div><dl>${sum.definitions.map(d => `<div class="def-row"><dt>${U.escape(d.term)}</dt><dd>${U.escape(d.def)}</dd></div>`).join('')}</dl></div>` : ''}
      ${sum.facts.length ? `<div class="nb-section"><div class="eyebrow mb-2">🔢 Числа и факты</div><ul class="space-y-2 text-sm leading-relaxed">${sum.facts.map(f => `<li>• ${hl(f)}</li>`).join('')}</ul></div>` : ''}
      <div class="nb-section text-xs text-muted flex flex-wrap gap-x-5 gap-y-1.5">
        <span>📉 Сжатие: ${st.words || '—'} → ${st.summaryWords || '—'} слов (${pct}%)</span>
        <span>⏱ Экономия чтения ≈ ${U.round(st.savedMin || 0, 1).toString().replace('.', ',')} мин</span>
        <span>🧠 ${sum.keywords.length} опорных понятий — группируйте их по 3–4: ёмкость рабочей памяти ≈ 4 блока (Cowan, 2001)</span>
      </div>
      <div class="flex flex-wrap gap-2 mt-4">
        <button class="btn btn-sm btn-primary" data-sum="cards">${U.icon('layers')}Флеш-карточки</button>
        <button class="btn btn-sm" data-sum="podcast">${U.icon('mic')}Подкаст</button>
        <button class="btn btn-sm" data-sum="map">${U.icon('network')}Mind Map</button>
        <button class="btn btn-sm" data-sum="feynman">${U.icon('bulb')}Объяснить по Фейнману</button>
      </div>`;
  }

  function summaryMarkdown(sum) {
    let md = `# ${sum.title}\n\n**Суть:** ${sum.tldr}\n\n`;
    if (sum.keywords.length) md += `**Ключевые понятия:** ${sum.keywords.join(', ')}\n\n`;
    if (sum.bullets.length) md += `## Главные тезисы\n\n${sum.bullets.map((b, i) => `${i + 1}. ${b}`).join('\n')}\n\n`;
    if (sum.definitions.length) md += `## Определения\n\n${sum.definitions.map(d => `- **${d.term}** — ${d.def}`).join('\n')}\n\n`;
    if (sum.facts.length) md += `## Числа и факты\n\n${sum.facts.map(f => `- ${f}`).join('\n')}\n`;
    return md + `\n_Сгенерировано NeuroFlow · ${new Date().toLocaleString('ru-RU')}_\n`;
  }

  /* ===================================================================
     Флеш-карточки
     =================================================================== */
  function makeCardsLocal(sum, text) {
    const an = NF.nlp.analyze(text, sum.title);
    const phrases = NF.nlp.topKeywords(an, 10).filter(k => k.isPhrase);
    const cards = sum.definitions.map(d => ({ front: d.q, back: d.def, type: 'def' }));
    const avoid = new Set();
    const isDef = s => sum.definitions.some(d => s.toLowerCase().includes(d.def.toLowerCase().replace(/\.$/, '').slice(0, 28)));
    [sum.tldr].concat(sum.bullets).filter(s => !isDef(s)).forEach(s => {
      const c = NF.nlp.cloze(s, an, phrases, avoid);
      if (c) { c.stem.split(' ').forEach(st => avoid.add(st)); cards.push({ front: c.text, back: c.answer, ctx: s, type: 'cloze' }); }
    });
    sum.facts.forEach(s => { const c = NF.nlp.numCloze(s); if (c) cards.push({ front: c.text, back: c.answer, ctx: s, type: 'fact' }); });
    const seen = new Set();
    return cards.filter(c => { const k = c.back.toLowerCase(); if (seen.has(k)) return false; seen.add(k); return true; }).slice(0, 14);
  }

  async function doCards() {
    let sum = NB().summary;
    if (!sum || NB().summaryTitle !== getTitle()) sum = await doSummary();
    if (!sum) return;
    const btn = U.byId('nb-cards');
    setLoading(btn, true);
    let raw = null;
    try {
      if (useAI()) {
        const r = await NF.api.post('ai/notebook', { mode: 'flashcards', title: sum.title, text: getText() });
        raw = (r.result && Array.isArray(r.result.cards) ? r.result.cards : []).filter(c => c && c.front && c.back).map(c => ({ front: String(c.front), back: String(c.back), type: 'ai' }));
        if (!raw.length) raw = null;
      }
    } catch (e) {
      U.toast(`Claude недоступен (${e.message}). Карточки построит локальный движок.`, { type: 'warn' });
    }
    if (!raw) { await sleep(350); raw = makeCardsLocal(sum, getText()); }
    setLoading(btn, false);
    if (!raw.length) { U.toast('Не удалось построить карточки по этому тексту.', { type: 'warn' }); return; }
    const now = Date.now();
    const deck = sum.title;
    NB().cards = NB().cards.filter(c => c.deck !== deck).concat(raw.map(c => Object.assign({ id: U.uid('card'), deck, box: 0, due: now, created: now, reviews: 0 }, c)));
    NF.store.save();
    const m = NF.bio.model;
    U.toast(`${raw.length} ${U.plural(raw.length, 'карточка', 'карточки', 'карточек')} в колоде «${deck}». Пред-сонное повторение — в ${m ? U.fmtClock(m.review) : '—'}.`, { title: 'Карточки готовы', icon: '🃏' });
    startStudy(false);
    setTab('cards');
    NF.bus.emit('cards:changed');
  }

  function dueCount() { const now = Date.now(); return NB().cards.filter(c => c.due <= now).length; }

  function startStudy(bedtime, practice) {
    const now = Date.now();
    const cards = NB().cards;
    let q;
    if (bedtime) {
      q = cards.filter(c => c.created >= now - 20 * 3600e3 || c.due <= now);
      if (!q.length) q = cards.slice(-12);
    } else if (practice) q = cards.slice();
    else q = cards.filter(c => c.due <= now);
    study.queue = q.sort((a, b) => a.due - b.due).map(c => c.id);
    study.idx = 0;
    study.bedtime = !!bedtime;
    study.practice = !!practice;
    study.reviewed = 0;
    renderStudy();
  }

  const currentCard = () => NB().cards.find(c => c.id === study.queue[study.idx]) || null;

  function renderStudy() {
    const fc = U.byId('nb-card');
    fc.classList.remove('flipped');
    const card = currentCard();
    const rateBtns = U.$$('#nb-rate button');
    const label = study.bedtime ? '🌙 Пред-сонное повторение' : study.practice ? 'Тренировка всей колоды' : 'Повторение по расписанию';
    U.setText('nb-study-label', label);
    if (!NB().cards.length) {
      U.byId('nb-card-front').innerHTML = 'Колода пуста. Создайте карточки кнопкой «Флеш-карточки».';
      U.byId('nb-card-back').textContent = '—';
      rateBtns.forEach(b => { b.disabled = true; });
      U.setText('nb-study-progress', '—');
      return;
    }
    if (!card) {
      const next = NB().cards.reduce((a, c) => Math.min(a, c.due), Infinity);
      U.byId('nb-card-front').innerHTML = `<div class="text-3xl mb-2 emo">🎉</div>На сейчас всё повторено!<div class="text-sm text-muted mt-2">Следующее повторение ${next === Infinity ? '—' : 'через ' + U.fmtHours(Math.max(0, (next - Date.now()) / 3600e3))}.</div><div class="mt-3"><button class="btn btn-sm" data-study="practice">Тренировать всю колоду</button></div>`;
      U.byId('nb-card-back').textContent = '—';
      rateBtns.forEach(b => { b.disabled = true; });
      U.setText('nb-study-progress', `${study.reviewed} повторено`);
      return;
    }
    rateBtns.forEach(b => { b.disabled = false; });
    const front = U.escape(card.front).replace(/＿＿＿＿/g, '<span class="px-2 border-b-2 border-accent text-accent">＿＿＿＿</span>');
    U.byId('nb-card-front').innerHTML = `${front}<div class="text-[11px] text-muted mt-4">${U.escape(card.deck)} · уровень ${card.box}</div>`;
    U.byId('nb-card-back').innerHTML = `<div class="text-xl font-bold">${U.escape(card.back)}</div>${card.ctx ? `<div class="text-xs mt-3 opacity-80 leading-relaxed">${U.escape(card.ctx)}</div>` : ''}`;
    U.setText('nb-study-progress', `${study.idx + 1} / ${study.queue.length}`);
  }

  function flip() { if (currentCard()) U.byId('nb-card').classList.toggle('flipped'); }

  function rate(kind) {
    const card = currentCard();
    if (!card) return;
    if (!U.byId('nb-card').classList.contains('flipped')) { flip(); return; }
    const now = Date.now();
    if (kind === 'again') { card.box = 0; card.due = now + INTERVALS[0]; study.queue.push(card.id); }
    else if (kind === 'hard') { card.box = Math.max(1, card.box); card.due = now + INTERVALS[card.box] * 0.5; }
    else { card.box = Math.min(5, card.box + 1); card.due = now + INTERVALS[card.box]; }
    card.reviews = (card.reviews || 0) + 1;
    card.last = now;
    study.reviewed++;
    study.idx++;
    NF.store.save();
    NF.store.logActivity('cards', 1);
    if (study.idx >= study.queue.length) finishStudy(); else renderStudy();
    renderDeck();
    NF.bus.emit('cards:changed');
  }

  function inBedtimeWindow() {
    const m = NF.bio.model;
    if (!m) return false;
    const t = NF.bio.nowOnTimeline();
    return t >= m.review - 0.5 && t <= m.bed + 1;
  }

  function finishStudy() {
    if (study.bedtime) {
      if (inBedtimeWindow()) {
        NB().lastReviewDay = U.todayKey();
        NF.store.save();
        NF.game.unlock('sleep_keeper');
        U.toast('Консолидация запущена. Теперь — сон: медленные осцилляции и веретёна сделают остальное.', { title: '🌙 Хранитель сна', type: 'good', timeout: 8000 });
      } else {
        const m = NF.bio.model;
        U.toast(`Повторение засчитано как обычное. Бонус «сонной консолидации» — в окне ${U.fmtClock(m.review - 0.5)}–${U.fmtClock(m.bed + 1)}.`, { icon: '🌙', timeout: 7000 });
      }
    } else {
      U.toast(`Сессия завершена: ${study.reviewed} ${U.plural(study.reviewed, 'карточка', 'карточки', 'карточек')}. Распределённые повторения эффективнее зубрёжки (Cepeda et al., 2006).`, { type: 'good', icon: '🃏' });
    }
    study.bedtime = false;
    renderStudy();
  }

  function renderDeck() {
    const cards = NB().cards;
    U.setText('nb-card-count', cards.length);
    const box = U.byId('nb-deck');
    if (!cards.length) { box.innerHTML = '<div class="text-xs text-muted py-4">Колода пуста.</div>'; return; }
    const now = Date.now();
    box.innerHTML = [...cards].sort((a, b) => a.due - b.due).map(c => `
      <div class="deck-item" data-id="${c.id}">
        <span class="chip ${c.due <= now ? 'chip-accent' : ''}" title="Уровень Лейтнера">L${c.box}</span>
        <div class="flex-1 min-w-0"><div class="line-clamp-2">${U.escape(c.front)}</div><div class="text-[11px] text-muted mt-0.5">${U.escape(c.deck)} · ${c.due <= now ? 'к повторению' : 'через ' + U.fmtHours((c.due - now) / 3600e3)}</div></div>
        <button class="text-muted hover:text-bad" data-del-card="${c.id}" aria-label="Удалить карточку">✕</button>
      </div>`).join('');
  }

  function reviewInfo() {
    const m = NF.bio.model;
    if (!m) return { time: '--:--', text: '—', open: false };
    const t = NF.bio.nowOnTimeline();
    let text, open = false;
    if (t < m.review - 0.25) text = `через ${U.fmtHours(m.review - t)}`;
    else if (t <= m.bed + 0.5) { text = 'окно открыто!'; open = true; }
    else text = 'завтра';
    return { time: U.fmtClock(m.review), text, open, due: dueCount(), total: NB().cards.length };
  }

  function renderSleepPanel() {
    const r = reviewInfo();
    U.setText('nb-sleep-time', r.time);
    U.setText('nb-sleep-countdown', `(${r.text})`);
    U.byId('nb-sleep-panel').classList.toggle('open', r.open);
  }

  /* ===================================================================
     Аудио-подкаст
     =================================================================== */
  function buildScriptLocal(sum) {
    const L = [];
    const A = text => L.push({ speaker: HOST_A, text });
    const B = text => L.push({ speaker: HOST_B, text });
    // Для речи берём термины из определений — они в именительном падеже; ключевые слова — как запасной вариант
    const terms = sum.definitions.map(d => d.term).filter(t => !/^(цель|задача|вывод|основн|главн|результат|причин)/i.test(t));
    const kws = (terms.length >= 3 ? terms : terms.concat(sum.keywords.filter(k => !terms.some(t => t.toLowerCase() === k.toLowerCase())))).slice(0, 5).map(U.lowerFirst);
    A(`Привет! Это «НейроФлоу Подкаст» — разбираем учебный материал вслух, чтобы он лучше уложился в голове. Сегодня тема: «${sum.title}». Лев, о чём это, если в двух словах?`);
    B(`Если совсем коротко: ${U.lowerFirst(sum.tldr)}`);
    if (kws.length) {
      A('Звучит важно. Какие понятия нам нужно держать в голове?');
      B(kws.length === 1 ? `Главное понятие здесь одно: ${kws[0]}.` : `Я бы выделил ${NUM[kws.length]} ключевых ${U.plural(kws.length, 'понятие', 'понятия', 'понятий')}: ${kws.join(', ')}. Всё остальное — детали вокруг них.`);
    }
    const asksDef = [t => `Давай по-простому: что такое ${t}?`, t => `А «${t}» — это вообще что?`, t => `Проверим терминологию. Что значит «${t}»?`];
    const inTldr = d => sum.tldr.toLowerCase().includes(d.def.toLowerCase().replace(/\.$/, '').slice(0, 28));
    const defs = sum.definitions.filter(d => !inTldr(d)).slice(0, 3);
    defs.forEach((d, i) => { A(asksDef[i % 3](U.lowerFirst(d.term))); B(`${d.term} — это ${U.lowerFirst(d.def)}`); });
    const isDef = s => defs.some(d => s.toLowerCase().includes(d.def.toLowerCase().replace(/\.$/, '').slice(0, 28)));
    const asks = ['А что здесь самое важное?', 'Окей, а дальше?', 'Почему это важно на практике?', 'Хм, а в чём подвох?', 'Какую мысль стоит запомнить?'];
    const leads = ['Смотри: ', 'Тут ключевой момент: ', 'Важная деталь: ', 'Если по шагам, ', 'Вот что интересно: '];
    sum.bullets.filter(b => !isDef(b)).slice(0, 4).forEach((b, i) => { A(asks[i % asks.length]); B(leads[i % leads.length] + U.lowerFirst(b)); });
    if (sum.facts.length) { A('А есть цифры, которые стоит запомнить?'); B('Конечно. ' + sum.facts.slice(0, 2).join(' ')); }
    A('Давай подытожим для слушателей.');
    B(`Главное: ${U.lowerFirst(sum.tldr)}${kws.length ? ` Опорные слова: ${kws.slice(0, 3).join(', ')}.` : ''}`);
    A('И нейро-лайфхак напоследок?');
    B('Не перечитывайте — вспоминайте. Закройте конспект и перескажите тему своими словами, как в технике Фейнмана. А карточки по ней повторите примерно за 45 минут до сна: в медленном сне гиппокамп «проигрывает» свежие воспоминания и переносит их в кору.');
    A('Спасибо, Лев! А вам — спасибо, что слушали «НейроФлоу Подкаст». До встречи!');
    return L;
  }

  async function doPodcast() {
    let sum = NB().summary;
    if (!sum || NB().summaryTitle !== getTitle()) sum = await doSummary();
    if (!sum) return;
    stopPodcast();
    const btn = U.byId('nb-podcast');
    setLoading(btn, true);
    let lines = null;
    try {
      if (useAI()) {
        const r = await NF.api.post('ai/notebook', { mode: 'podcast', title: sum.title, text: getText() });
        lines = (r.result && Array.isArray(r.result.lines) ? r.result.lines : [])
          .filter(l => l && l.text)
          .map(l => ({ speaker: /лев|lev|b$/i.test(String(l.speaker)) ? HOST_B : HOST_A, text: String(l.text) }));
        if (lines.length < 4) lines = null;
      }
    } catch (e) {
      U.toast(`Claude недоступен (${e.message}). Сценарий напишет локальный движок.`, { type: 'warn' });
    }
    if (!lines) { await sleep(300); lines = buildScriptLocal(sum); }
    setLoading(btn, false);
    pod.lines = lines;
    pod.idx = -1;
    NB().podcast = { title: sum.title, lines };
    NF.store.save();
    renderTranscript();
    setTab('podcast');
    U.toast(`Сценарий из ${lines.length} реплик готов. Нажмите «Слушать».`, { title: '🎙️ Нейро-подкаст', icon: '🎙️' });
  }

  function loadVoices() {
    if (!('speechSynthesis' in window)) {
      U.setText('pod-voice-note', '⚠️ Браузер не поддерживает синтез речи (speechSynthesis). Сценарий можно прочитать или скачать.');
      return;
    }
    pod.voices = speechSynthesis.getVoices();
    const ru = pod.voices.filter(v => /^ru/i.test(v.lang));
    const list = ru.length ? ru : pod.voices;
    const opts = list.map(v => `<option value="${U.escape(v.name)}">${U.escape(v.name.replace(/^(Microsoft|Google)\s+/, '').replace(/\s*[-–(].*(Russian|русск).*$/i, '') || v.name)}</option>`).join('');
    const female = list.find(v => /(irina|svetlana|milena|ekaterina|dariya|alena|female|google русский)/i.test(v.name));
    const male = list.find(v => /(pavel|dmitry|maxim|yuri|male)/i.test(v.name) && v !== female);
    ['pod-voice-a', 'pod-voice-b'].forEach((id, k) => {
      const sel = U.byId(id);
      const prev = sel.value;
      sel.innerHTML = opts || '<option value="">Системный голос</option>';
      if (prev && list.some(v => v.name === prev)) sel.value = prev;
      else if (list.length) {
        const a = female || list[0];
        const b = male || list.find(v => v !== a) || a;
        sel.value = (k === 0 ? a : b).name;
      }
    });
    U.setText('pod-voice-note', ru.length
      ? `Русских голосов в системе: ${ru.length}.${ru.length < 2 ? ' Голос один — ведущие различаются высотой тона.' : ''}`
      : '⚠️ Русский голос не найден — установите его в ОС (Windows: Параметры → Время и язык → Речь; macOS: Универсальный доступ → Устная речь).');
  }

  function speakFrom(i) {
    if (!('speechSynthesis' in window)) { U.toast('Синтез речи не поддерживается этим браузером.', { type: 'bad' }); return; }
    if (!pod.lines.length) return;
    const token = ++pod.token;
    speechSynthesis.cancel();
    pod.playing = true;
    pod.paused = false;
    const say = k => {
      if (token !== pod.token) return;
      if (k >= pod.lines.length) { finishPodcast(); return; }
      pod.idx = k;
      highlightLine(k);
      const line = pod.lines[k];
      const isA = line.speaker === HOST_A;
      const u = new SpeechSynthesisUtterance(line.text);
      const va = U.byId('pod-voice-a').value, vb = U.byId('pod-voice-b').value;
      const v = pod.voices.find(x => x.name === (isA ? va : vb));
      if (v) { u.voice = v; u.lang = v.lang; } else u.lang = 'ru-RU';
      const same = va === vb;
      u.pitch = same ? (isA ? 1.3 : 0.75) : (isA ? 1.05 : 0.95);
      u.rate = pod.rate * (isA ? 1.03 : 0.97);
      u.onend = () => { if (token === pod.token && pod.playing) setTimeout(() => say(k + 1), 200); };
      u.onerror = ev => {
        if (token !== pod.token || ev.error === 'interrupted' || ev.error === 'canceled') return;
        setTimeout(() => say(k + 1), 60);
      };
      speechSynthesis.speak(u);
    };
    say(Math.max(0, i));
    renderPodControls();
  }

  function pausePodcast() {
    pod.token++;
    pod.playing = false;
    pod.paused = true;
    if ('speechSynthesis' in window) speechSynthesis.cancel();
    renderPodControls();
  }
  function stopPodcast() {
    pod.token++;
    pod.playing = false;
    pod.paused = false;
    pod.idx = -1;
    if ('speechSynthesis' in window) speechSynthesis.cancel();
    highlightLine(-1);
    renderPodControls();
  }
  function finishPodcast() {
    pod.playing = false;
    pod.paused = false;
    pod.idx = -1;
    highlightLine(-1);
    renderPodControls();
    NF.game.unlock('podcaster');
  }

  function renderPodControls() {
    const b = U.byId('pod-play');
    b.innerHTML = pod.playing ? U.icon('pause') + '<span>Пауза</span>' : U.icon('play') + `<span>${pod.paused ? 'Продолжить' : 'Слушать'}</span>`;
    U.setText('pod-progress', pod.lines.length ? `${Math.max(0, pod.idx) + (pod.idx >= 0 ? 1 : 0)} / ${pod.lines.length}` : '0 / 0');
  }

  function highlightLine(k) {
    U.$$('#pod-transcript .pod-line').forEach((el, i) => {
      el.classList.toggle('active', i === k);
      el.classList.toggle('past', k >= 0 && i < k);
    });
    const cur = U.$(`#pod-transcript .pod-line[data-i="${k}"]`);
    if (cur) cur.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    const sp = k >= 0 ? pod.lines[k].speaker : null;
    U.byId('pod-host-a').classList.toggle('speaking', sp === HOST_A && pod.playing);
    U.byId('pod-host-b').classList.toggle('speaking', sp === HOST_B && pod.playing);
    renderPodControls();
  }

  function renderTranscript() {
    const box = U.byId('pod-transcript');
    if (!pod.lines.length) {
      box.innerHTML = '<div class="text-center py-10 text-muted text-sm">Нажмите «Аудио-подкаст», чтобы сгенерировать диалог по материалу.</div>';
      renderPodControls();
      return;
    }
    box.innerHTML = pod.lines.map((l, i) => `
      <div class="pod-line ${l.speaker === HOST_A ? 'a' : 'b'}" data-i="${i}" title="Нажмите, чтобы слушать с этой реплики">
        <div class="who emo">${l.speaker === HOST_A ? '👩‍🎤' : '🧑‍🔬'}</div>
        <div><div class="name">${l.speaker}</div><div class="txt">${U.escape(l.text)}</div></div>
      </div>`).join('');
    renderPodControls();
  }

  /* ===================================================================
     Вкладки, источники, связь с бэкендом
     =================================================================== */
  function setTab(t) {
    tab = t;
    U.$$('#nb-tabs [data-tab]').forEach(b => b.setAttribute('aria-selected', String(b.dataset.tab === t)));
    ['summary', 'cards', 'podcast'].forEach(k => U.byId('nb-pane-' + k).classList.toggle('hidden', k !== t));
    if (t === 'cards') { renderSleepPanel(); renderDeck(); if (!study.queue.length) startStudy(false); }
  }

  function updateStats() {
    const w = wordCount(getText());
    U.setText('nb-stats', `${w} ${U.plural(w, 'слово', 'слова', 'слов')} · ~${Math.max(1, Math.round(w / 180))} мин чтения`);
  }

  const persist = U.debounce(() => { NB().text = getText(); NB().title = U.byId('nb-title').value; NF.store.save(); }, 400);

  function loadDemo(id) {
    const L = NF.content.LECTURES.find(x => x.id === id);
    if (!L) return;
    U.byId('nb-title').value = L.title;
    U.byId('nb-text').value = L.text;
    updateStats();
    persist();
    doSummary();
  }

  function readFile(file) {
    if (!file) return;
    if (!/\.(txt|md|markdown|csv)$/i.test(file.name) && !/^text\//.test(file.type)) {
      U.toast('Поддерживаются текстовые файлы .txt и .md (PDF/DOCX — скопируйте текст вручную).', { type: 'warn' });
      return;
    }
    if (file.size > 2 * 1024 * 1024) { U.toast('Файл больше 2 МБ — разбейте лекцию на части.', { type: 'warn' }); return; }
    const fr = new FileReader();
    fr.onload = () => {
      U.byId('nb-text').value = String(fr.result).replace(/\r\n/g, '\n');
      U.byId('nb-title').value = file.name.replace(/\.[^.]+$/, '');
      updateStats();
      persist();
      U.toast(`Загружено: ${file.name}`, { type: 'good', icon: '📄' });
    };
    fr.onerror = () => U.toast('Не удалось прочитать файл.', { type: 'bad' });
    fr.readAsText(file, 'utf-8');
  }

  function renderAIStatus() {
    const chip = U.byId('nb-ai-status');
    const chk = U.byId('nb-use-ai');
    if (NF.api.ai) {
      chip.innerHTML = `<span class="dot" style="background: rgb(var(--nf-accent))"></span>Claude подключён · ${U.escape(NF.api.model || '')}`;
      chip.className = 'chip chip-accent';
      chk.disabled = false;
      chk.checked = NB().useAI !== false;
    } else {
      chip.innerHTML = `<span class="dot" style="background: rgb(var(--nf-good))"></span>Локальный NLP-движок${NF.api.online ? ' · бэкенд онлайн' : ''}`;
      chip.className = 'chip';
      chk.disabled = true;
      chk.checked = false;
    }
  }

  const notebook = {
    reviewInfo, dueCount,
    startBedtime() { NF.app.go('notebook'); setTab('cards'); startStudy(true); },
    getSummary: () => NB().summary,
    getSource: () => ({ title: getTitle(), text: getText() }),

    init() {
      U.byId('nb-title').value = NB().title || '';
      U.byId('nb-text').value = NB().text || '';
      updateStats();
      U.byId('nb-demos').innerHTML = NF.content.LECTURES.map(L => `<button class="chip chip-btn" data-demo="${L.id}"><span class="emo">${L.emoji}</span>${U.escape(L.title.split(/[:.]/)[0].replace(/^Лабораторная работа №\d+/, 'Лабораторная: маятник'))}</button>`).join('');
      U.byId('nb-demos').addEventListener('click', e => { const b = e.target.closest('[data-demo]'); if (b) loadDemo(b.dataset.demo); });
      U.byId('nb-text').addEventListener('input', () => { updateStats(); persist(); });
      U.byId('nb-title').addEventListener('input', persist);
      U.byId('nb-file').addEventListener('change', e => { readFile(e.target.files[0]); e.target.value = ''; });
      const drop = U.byId('nb-drop');
      ['dragenter', 'dragover'].forEach(ev => [drop, U.byId('nb-text')].forEach(el => el.addEventListener(ev, e => { e.preventDefault(); drop.classList.add('drag'); })));
      ['dragleave', 'drop'].forEach(ev => [drop, U.byId('nb-text')].forEach(el => el.addEventListener(ev, e => { e.preventDefault(); drop.classList.remove('drag'); })));
      [drop, U.byId('nb-text')].forEach(el => el.addEventListener('drop', e => { const f = e.dataTransfer && e.dataTransfer.files[0]; if (f) readFile(f); }));

      U.byId('nb-summarize').addEventListener('click', doSummary);
      U.byId('nb-cards').addEventListener('click', doCards);
      U.byId('nb-podcast').addEventListener('click', doPodcast);
      U.byId('nb-use-ai').addEventListener('change', e => { NB().useAI = e.target.checked; NF.store.save(); });
      U.byId('nb-tabs').addEventListener('click', e => { const b = e.target.closest('[data-tab]'); if (b) setTab(b.dataset.tab); });

      U.byId('nb-summary').addEventListener('click', e => {
        const b = e.target.closest('[data-sum]');
        if (!b) return;
        const sum = NB().summary;
        const act = b.dataset.sum;
        if (act === 'copy' && sum) {
          const txt = summaryMarkdown(sum);
          (navigator.clipboard ? navigator.clipboard.writeText(txt) : Promise.reject(new Error('clipboard'))).then(
            () => U.toast('Конспект скопирован в буфер обмена.', { type: 'good' }),
            () => { U.download('konspekt.md', txt, 'text/markdown;charset=utf-8'); U.toast('Буфер недоступен — конспект скачан файлом.', { icon: '📄' }); }
          );
        }
        if (act === 'md' && sum) U.download(`${sum.title.replace(/[\\/:*?"<>|]+/g, '_').slice(0, 60)}.md`, summaryMarkdown(sum), 'text/markdown;charset=utf-8');
        if (act === 'cards') doCards();
        if (act === 'podcast') doPodcast();
        if (act === 'map') NF.mindmap.fromNotebook();
        if (act === 'feynman') NF.feynman.fromNotebook();
      });

      U.byId('nb-card').addEventListener('click', e => { if (e.target.closest('[data-study]')) { startStudy(false, true); return; } flip(); });
      U.byId('nb-card').addEventListener('keydown', e => { if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); flip(); } });
      U.byId('nb-rate').addEventListener('click', e => { const b = e.target.closest('[data-rate]'); if (b) rate(b.dataset.rate); });
      U.byId('nb-sleep-btn').addEventListener('click', () => {
        if (!NB().cards.length) { U.toast('Сначала создайте карточки из конспекта.', { type: 'warn' }); return; }
        startStudy(true);
        U.toast(inBedtimeWindow() ? 'Окно сонной консолидации открыто — повторяем свежие карточки.' : 'Сейчас не окно перед сном, но потренироваться можно. Бонус «Хранитель сна» — в окне перед отбоем.', { icon: '🌙' });
      });
      U.byId('nb-deck').addEventListener('click', e => {
        const b = e.target.closest('[data-del-card]');
        if (!b) return;
        NB().cards = NB().cards.filter(c => c.id !== b.dataset.delCard);
        NF.store.save();
        renderDeck();
        NF.bus.emit('cards:changed');
      });
      U.byId('nb-export').addEventListener('click', () => {
        const cards = NB().cards;
        if (!cards.length) { U.toast('Колода пуста.', { type: 'warn' }); return; }
        const q = s => `"${String(s).replace(/"/g, '""')}"`;
        U.download('neuroflow-cards.csv', cards.map(c => `${q(c.front)};${q(c.back)};${q(c.deck)}`).join('\n'), 'text/csv;charset=utf-8');
        U.toast('Файл готов: Anki → Файл → Импорт, разделитель «;».', { icon: '🃏' });
      });

      U.byId('pod-play').addEventListener('click', () => {
        if (!pod.lines.length) { doPodcast(); return; }
        if (pod.playing) pausePodcast(); else speakFrom(pod.paused && pod.idx >= 0 ? pod.idx : 0);
      });
      U.byId('pod-stop').addEventListener('click', stopPodcast);
      U.byId('pod-download').addEventListener('click', () => {
        if (!pod.lines.length) { U.toast('Сначала сгенерируйте подкаст.', { type: 'warn' }); return; }
        U.download('neuroflow-podcast.txt', `НейроФлоу Подкаст — ${NB().podcast ? NB().podcast.title : ''}\n\n` + pod.lines.map(l => `${l.speaker}: ${l.text}`).join('\n\n'));
      });
      U.byId('pod-rate').addEventListener('input', e => { pod.rate = parseFloat(e.target.value); U.setText('pod-rate-val', pod.rate.toFixed(2).replace(/0$/, '') + '×'); U.paintRange(e.target); });
      U.paintRange(U.byId('pod-rate'));
      U.byId('pod-transcript').addEventListener('click', e => { const l = e.target.closest('.pod-line'); if (l) speakFrom(+l.dataset.i); });
      if ('speechSynthesis' in window) {
        loadVoices();
        speechSynthesis.addEventListener ? speechSynthesis.addEventListener('voiceschanged', loadVoices) : (speechSynthesis.onvoiceschanged = loadVoices);
      } else loadVoices();

      if (NB().podcast && Array.isArray(NB().podcast.lines)) pod.lines = NB().podcast.lines;
      renderSummary();
      renderTranscript();
      renderDeck();
      renderAIStatus();
      NF.bus.on('api:status', renderAIStatus);
      NF.bus.on('bio:updated', renderSleepPanel);
      window.addEventListener('beforeunload', () => { if ('speechSynthesis' in window) speechSynthesis.cancel(); });
    },

    onShow() {
      renderSleepPanel();
      renderDeck();
      if (tab === 'cards' && !study.queue.length) startStudy(false);
    }
  };

  NF.notebook = notebook;
})(window.NF);
