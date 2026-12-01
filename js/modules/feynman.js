/* ==========================================================================
   NeuroFlow · modules/feynman.js  (Модуль 05)
   Тренажёр техники Фейнмана с контролем когнитивной нагрузки:
   полнота по ключевым концептам, необъяснённый жаргон, простота языка
   (индекс Флеша–Оборневой), аналогии, беглость набора (Backspace из
   клавиатурной телеметрии) → «Индекс понимания Фейнмана» 0–100%
   и каверзный вопрос от лица 12-летнего ученика.
   ========================================================================== */
(function (NF) {
  'use strict';

  const U = NF.utils;
  const S = () => NF.store.s;
  const FY = () => S().feynman;

  const EXPL = /(это|то есть|т\.\s?е\.|значит|означает|называ|как бы|похож|словно|будто|напомина|например|представ|иными словами|проще говоря|[—–(:])/i;
  const ANALOGY = /(например|представь|вообрази|как будто|словно|похож|это как|как если бы|допустим|аналоги|напоминает|как\s+(?:в|у|на|с)\s)/gi;
  const GENERIC_Q = ['А зачем это нужно в реальной жизни?', 'А что будет, если это убрать или сломать?', 'Чем это отличается от похожих вещей?', 'Можешь объяснить на примере из жизни?'];

  let topic = null;
  let radar = null, hist = null;
  let lastRes = null;
  let pasted = 0;
  let qVariant = 0;

  const topics = () => NF.content.FEYNMAN_TOPICS.concat(FY().custom ? [FY().custom] : []);
  const getTopic = id => topics().find(t => t.id === id) || NF.content.FEYNMAN_TOPICS[0];

  /* ---------- Сопоставление концептов ---------- */
  const compileAlt = alt => alt.trim().toLowerCase().replace(/ё/g, 'е').split(/\s+/).filter(Boolean)
    .map(p => (p.endsWith('*') ? { prefix: p.slice(0, -1) } : { stem: NF.nlp.stem(p), raw: p }));
  function compile(t) {
    return Object.assign({}, t, {
      cConcepts: t.concepts.map(c => ({ label: c.label, alts: c.alts.map(compileAlt) })),
      cJargon: (t.jargon || []).map(j => ({ label: j.replace(/\*$/, ''), alt: compileAlt(j) }))
    });
  }
  const partMatch = (part, tok) => (part.prefix ? tok.w.startsWith(part.prefix) : tok.s === part.stem || tok.w === part.raw);
  function findAlt(alt, toks) {
    const hits = [];
    for (let i = 0; i < toks.length; i++) {
      if (!partMatch(alt[0], toks[i])) continue;
      const idxs = [i];
      let pos = i, ok = true;
      for (let p = 1; p < alt.length; p++) {
        let found = -1;
        for (let j = pos + 1; j <= Math.min(toks.length - 1, pos + 3); j++) if (partMatch(alt[p], toks[j])) { found = j; break; }
        if (found < 0) { ok = false; break; }
        idxs.push(found);
        pos = found;
      }
      if (ok) hits.push(idxs);
    }
    return hits;
  }

  /* ---------- Анализ объяснения ---------- */
  function analyze(text) {
    const toks = NF.nlp.tokens(text);
    const words = toks.filter(t => /[a-zа-я]/.test(t.w)).length;
    const spans = [];
    const re = /[^.!?…\n]+[.!?…]*/g;
    let m;
    while ((m = re.exec(text))) spans.push({ start: m.index, end: m.index + m[0].length });
    const spanOf = pos => spans.find(s => pos >= s.start && pos < s.end) || { start: 0, end: text.length };

    const concepts = topic.cConcepts.map(c => {
      const idx = [];
      c.alts.forEach(a => findAlt(a, toks).forEach(h => idx.push(...h)));
      return { label: c.label, found: idx.length > 0, idx };
    });
    const coverage = concepts.filter(c => c.found).length / Math.max(1, concepts.length);

    const byLabel = {};
    const usedTok = new Set();
    // длинные термины первыми: «рабочая память» не должна дублироваться отдельной «памятью»
    [...topic.cJargon].sort((a, b) => b.alt.length - a.alt.length).forEach(j => findAlt(j.alt, toks).forEach(h => {
      if (h.some(i => usedTok.has(i))) return;
      h.forEach(i => usedTok.add(i));
      const tok = toks[h[0]];
      const last = toks[h[h.length - 1]];
      const sp = spanOf(tok.start);
      // Объяснение обычно идёт ПОСЛЕ термина («синапс — это…», «синапсы, то есть…»);
      // перед термином засчитываем только «…называется синапсом»
      const before = text.slice(Math.max(sp.start, tok.start - 40), tok.start);
      const after = text.slice(last.end, Math.min(sp.end, last.end + 90));
      const e = byLabel[j.label] || (byLabel[j.label] = { label: j.label, word: text.slice(tok.start, last.end), explained: false, idx: [] });
      e.explained = e.explained || EXPL.test(after) || /(называ|зовут|именуют)/i.test(before);
      e.idx.push(...h);
    }));
    const jargon = Object.values(byLabel);
    const unexplained = jargon.filter(j => !j.explained);
    const conceptIdx = new Set(concepts.flatMap(c => c.idx));
    const jargonIdx = new Set(jargon.flatMap(j => j.idx));
    const longWords = [...new Set(toks.filter((t, i) => !t.stop && NF.nlp.syllables(t.w) >= 6 && !conceptIdx.has(i) && !jargonIdx.has(i)).map(t => t.orig.toLowerCase()))];
    const jScore = U.clamp((jargon.length ? 1 - unexplained.length / jargon.length : 1) - Math.min(0.3, longWords.length * 0.05), 0, 1);

    const rd = NF.nlp.readability(text);
    const simp = words ? U.clamp((rd.fre - 20) / 50, 0, 1) : 0;
    const analogyCount = (text.match(ANALOGY) || []).length;
    const analog = Math.min(1, analogyCount / 2);

    const ks = NF.telemetry.ks.stats({ field: 'feynman', windowMs: 20 * 60e3 });
    let fluency, fluNote, load = 'нет данных';
    if (text.length && pasted > text.length * 0.4) { fluency = 0.45; fluNote = 'текст в основном вставлен — Фейнман требует своих слов'; load = 'не измерена'; }
    else if (ks.total < 25) { fluency = 0.7; fluNote = 'мало данных о наборе (нужно ≥ 25 нажатий)'; }
    else {
      fluency = U.clamp(1 - (ks.backRate - 0.06) / 0.2, 0, 1);
      fluNote = `Backspace ${Math.round(ks.backRate * 100)}%, пауз > 2 с: ${ks.pauses}`;
      load = ks.backRate > 0.18 ? 'высокая' : ks.backRate > 0.1 ? 'умеренная' : 'низкая';
    }

    const lenFactor = words >= 40 ? 1 : 0.5 + words / 80;
    const index = words ? Math.round(100 * (0.4 * coverage + 0.2 * jScore + 0.2 * simp + 0.1 * analog + 0.1 * fluency) * lenFactor) : 0;
    return { text, words, concepts, coverage, jargon, unexplained, longWords, jScore, rd, simp, analogyCount, analog, ks, fluency, fluNote, load, index, lenFactor };
  }

  function level(i) {
    if (i >= 85) return ['Уровень Фейнмана 🏆', 'Вы действительно понимаете тему.'];
    if (i >= 70) return ['Хорошее понимание', 'Основа понята.'];
    if (i >= 40) return ['Частичное понимание', 'Часть идей пропущена или спрятана за терминами.'];
    return ['Пока заучено, а не понято', 'Начните с простого: что это, зачем нужно и как работает.'];
  }

  /** Советы под самые слабые компоненты индекса. */
  function advice(res) {
    const tips = [];
    const missing = res.concepts.filter(c => !c.found).length;
    if (missing) tips.push(`раскройте ${missing} ${U.plural(missing, 'пропущенный концепт', 'пропущенных концепта', 'пропущенных концептов')} (серые)`);
    if (res.unexplained.length) tips.push('объясните термины, отмеченные красным');
    if (res.simp < 0.6) {
      tips.push(res.rd.asl > 12
        ? `упростите язык: сейчас ~${Math.round(res.rd.asl)} слов в предложении, цель — до 12`
        : `замените длинные слова короткими: сейчас ${res.rd.asw.toFixed(1).replace('.', ',')} слога на слово`);
    }
    if (res.analog < 1) tips.push('добавьте сравнение из жизни («это как…», «представь…»)');
    if (res.lenFactor < 1) tips.push('напишите хотя бы 40 слов');
    return tips.length ? 'Что улучшить: ' + tips.join('; ') + '.' : 'Полно, просто и образно — так объяснял бы сам Фейнман.';
  }

  /* ---------- Вопрос ученика ---------- */
  function questionPool(res) {
    const pool = [];
    if (res) {
      res.unexplained.forEach(j => pool.push(`Подожди-подожди… ты сказал «${j.word}». А это что такое? Объясни так, будто я никогда этого слова не слышал 🤔`));
      res.concepts.filter(c => !c.found).forEach(c => pool.push(`А как сюда вписывается «${c.label}»? Учительница говорила, что это важно…`));
      if (res.words > 20 && res.analogyCount === 0) pool.push('А можешь объяснить на примере из жизни? С чем это можно сравнить?');
      if (res.rd.asl > 18) pool.push('Ой, у тебя очень длинные предложения, я запутался. Можно короче?');
      if (res.longWords.length) pool.push(`А что значит «${res.longWords[0]}»? Слово какое-то очень длинное…`);
    }
    const tricky = topic.questions && topic.questions.length ? topic.questions : GENERIC_Q;
    if (res && res.index >= 85) tricky.forEach(q => pool.push('Ого, я понял! А вот каверзный вопрос: ' + U.lowerFirst(q)));
    else tricky.forEach(q => pool.push(q));
    return pool;
  }

  function showQuestion(text) {
    const b = U.byId('fey-question');
    b.innerHTML = '<span class="typing-dots"><span></span><span></span><span></span></span>';
    setTimeout(() => { b.textContent = text; }, 650);
  }

  function speak(text) {
    if (!('speechSynthesis' in window)) { U.toast('Синтез речи недоступен в этом браузере.', { type: 'warn' }); return; }
    speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text);
    const v = speechSynthesis.getVoices().find(x => /^ru/i.test(x.lang));
    if (v) { u.voice = v; u.lang = v.lang; } else u.lang = 'ru-RU';
    u.pitch = 1.6;
    u.rate = 1.05;
    speechSynthesis.speak(u);
  }

  /* ---------- Отрисовка ---------- */
  function renderTopics() {
    U.byId('fey-topics').innerHTML = topics().map(t => `
      <button class="topic-card" data-topic="${t.id}" aria-pressed="${t.id === topic.id}">
        <div class="e emo">${t.emoji}</div><div class="t mt-1">${U.escape(t.title)}</div>
      </button>`).join('');
    U.byId('fey-prompt').innerHTML = `<b>Задание:</b> ${U.escape(topic.prompt)}`;
  }

  function renderResult(res) {
    const val = res ? res.index : 0;
    U.setText('fey-index', res && res.words ? val + '%' : '--');
    U.setRing(U.byId('fey-gauge'), val / 100);
    const [lvl, desc] = res && res.words ? level(val) : ['Ожидаю объяснение', 'Индекс = 40% полнота + 20% ясность жаргона + 20% простота (Флеш–Оборнева) + 10% аналогии + 10% беглость набора.'];
    U.setText('fey-level', lvl);
    let extra = '';
    if (res && res.words) {
      extra = ` ${U.escape(advice(res))}<span class="block mt-2">Читаемость: FRE ${Math.round(res.rd.fre)} (${res.rd.fre >= 65 ? 'легко' : res.rd.fre >= 45 ? 'средне' : 'сложно'}) · ${res.rd.asl.toFixed(1).replace('.', ',')} слов в предложении · когнитивная нагрузка при наборе: <b>${res.load}</b> (${res.fluNote}).</span>`;
    }
    U.byId('fey-level-desc').innerHTML = U.escape(desc) + extra;

    const chips = U.byId('fey-concepts');
    const cs = res ? res.concepts : topic.cConcepts.map(c => ({ label: c.label, found: false }));
    chips.innerHTML = cs.map(c => `<span class="chip ${c.found ? 'chip-good' : ''}">${c.found ? '✓' : '○'} ${U.escape(c.label)}</span>`).join('');

    const jz = U.byId('fey-jargon');
    if (!res || (!res.jargon.length && !res.longWords.length)) jz.innerHTML = `<span class="text-xs text-muted">${res && res.words ? 'Жаргона нет — отлично, так и объясняют детям.' : 'Термины, которые нужно объяснить: ' + U.escape(topic.cJargon.slice(0, 6).map(j => j.label).join(', ')) + '…'}</span>`;
    else jz.innerHTML = res.jargon.map(j => `<span class="chip ${j.explained ? 'chip-warn' : 'chip-bad'}">${j.explained ? '✓ объяснён' : '✕ без объяснения'}: ${U.escape(j.word)}</span>`).join('') +
      res.longWords.slice(0, 4).map(w => `<span class="chip">📏 длинное слово: ${U.escape(w)}</span>`).join('');

    if (radar) {
      radar.data.datasets[0].data = res && res.words ? [res.coverage, res.jScore, res.simp, res.analog, res.fluency].map(x => Math.round(x * 100)) : [0, 0, 0, 0, 0];
      radar.update();
    }
    renderPreview(res);
  }

  function renderPreview(res) {
    const box = U.byId('fey-preview');
    const text = U.byId('fey-text').value;
    if (!text.trim()) { box.innerHTML = '<span class="text-muted">Здесь появится подсветка вашего объяснения.</span>'; return; }
    const cls = new Map();
    if (res) {
      res.concepts.forEach(c => c.idx.forEach(i => cls.set(i, 'hl-concept')));
      res.jargon.forEach(j => j.idx.forEach(i => cls.set(i, j.explained ? 'hl-jok' : 'hl-jbad')));
    }
    box.innerHTML = NF.nlp.highlight(text, (t, i) => cls.get(i) || null);
  }

  function renderMeta() {
    const text = U.byId('fey-text').value;
    const w = (text.match(/[A-Za-zА-Яа-яЁё0-9]+/g) || []).length;
    U.setText('fey-words', `${w} ${U.plural(w, 'слово', 'слова', 'слов')}`);
    const ks = NF.telemetry.ks.stats({ field: 'feynman', windowMs: 20 * 60e3 });
    U.setText('fey-ks', `⌨ нажатий: ${ks.total} · Backspace: ${Math.round(ks.backRate * 100)}%${pasted ? ' · вставлено символов: ' + pasted : ''}`);
  }

  function buildCharts() {
    if (!U.hasChart()) return;
    if (!radar) {
      radar = new Chart(U.byId('fey-radar'), {
        type: 'radar',
        data: { labels: ['Полнота', 'Ясность', 'Простота', 'Аналогии', 'Беглость'], datasets: [{ label: 'Профиль', data: [0, 0, 0, 0, 0], borderWidth: 2, pointRadius: 3 }] },
        options: {
          responsive: true, maintainAspectRatio: false, animation: { duration: 400 },
          scales: { r: { min: 0, max: 100, ticks: { display: false, stepSize: 25 }, pointLabels: { font: { size: 11, weight: '600' } } } },
          plugins: { legend: { display: false } }
        }
      });
    }
    if (!hist) {
      hist = new Chart(U.byId('fey-history'), {
        type: 'line',
        data: { labels: [], datasets: [{ label: 'Индекс', data: [], tension: 0.35, borderWidth: 2.5, pointRadius: 3, fill: 'origin' }] },
        options: {
          responsive: true, maintainAspectRatio: false, animation: { duration: 300 },
          scales: { x: { grid: { display: false } }, y: { min: 0, max: 100, ticks: { stepSize: 50 } } },
          plugins: { legend: { display: false } }
        }
      });
    }
    applyColors();
  }

  function applyColors() {
    if (radar) {
      const r = radar.options.scales.r;
      r.grid = { color: U.color('ink', 0.1) };
      r.angleLines = { color: U.color('ink', 0.1) };
      r.pointLabels.color = U.color('ink', 0.85);
      const d = radar.data.datasets[0];
      d.borderColor = U.color('accent'); d.backgroundColor = U.color('accent', 0.2); d.pointBackgroundColor = U.color('accent');
      radar.update('none');
    }
    if (hist) {
      ['x', 'y'].forEach(k => { const s = hist.options.scales[k]; s.ticks = Object.assign(s.ticks || {}, { color: U.color('muted') }); if (k === 'y') s.grid = { color: U.color('ink', 0.06) }; });
      const d = hist.data.datasets[0];
      d.borderColor = U.color('accent2'); d.backgroundColor = U.color('accent2', 0.12); d.pointBackgroundColor = U.color('accent2');
      hist.update('none');
    }
  }

  function renderHistory() {
    if (!hist) return;
    const h = FY().history.filter(x => x.topicId === topic.id).slice(-10);
    hist.data.labels = h.map(x => U.timeOf(x.ts));
    hist.data.datasets[0].data = h.map(x => x.index);
    hist.update();
  }

  /* ---------- Действия ---------- */
  const liveAnalyze = U.debounce(() => {
    const text = U.byId('fey-text').value;
    lastRes = text.trim() ? analyze(text) : null;
    renderResult(lastRes);
  }, 450);

  function check() {
    const text = U.byId('fey-text').value;
    if ((text.match(/[A-Za-zА-Яа-яЁё]+/g) || []).length < 8) {
      U.toast('Напишите объяснение хотя бы в 2–3 предложения.', { type: 'warn', icon: '✍️' });
      return;
    }
    lastRes = analyze(text);
    renderResult(lastRes);
    FY().history.push({ topicId: topic.id, index: lastRes.index, ts: Date.now() });
    FY().history = FY().history.slice(-80);
    NF.store.save();
    renderHistory();
    qVariant = 0;
    showQuestion(questionPool(lastRes)[0]);
    if (lastRes.index >= 80) NF.game.unlock('feynman80');
  }

  function selectTopic(id) {
    FY().topicId = id;
    NF.store.save();
    topic = compile(getTopic(id));
    lastRes = null;
    renderTopics();
    const text = U.byId('fey-text').value;
    if (text.trim()) lastRes = analyze(text);
    renderResult(lastRes);
    renderHistory();
    qVariant = 0;
    showQuestion(lastRes ? questionPool(lastRes)[0] : 'Привет! Объяснишь мне эту тему? Только без умных слов 🙂');
    U.byId('fey-ai-q').classList.toggle('hidden', !NF.api.ai);
  }

  function makeCustom(title, concepts, jargon, questions) {
    // «Долговременная потенциация (LTP)» → «долговремен* потенциац*»: скобки и пунктуация в шаблон не попадают
    const wild = s => NF.nlp.tokens(String(s).replace(/\(.*?\)/g, ' ')).map(t => t.s + '*').join(' ');
    return {
      id: 'custom', emoji: '✍️', title,
      prompt: `Объясните тему «${title}» простыми словами — так, чтобы понял 12-летний.`,
      concepts: concepts.map(c => ({ label: c, alts: [wild(c)] })),
      jargon: jargon.map(j => wild(j)),
      questions: questions && questions.length ? questions : GENERIC_Q,
      example: ''
    };
  }

  const feynman = {
    fromNotebook() {
      const sum = NF.notebook.getSummary();
      if (!sum) { U.toast('Сначала сделайте Smart-конспект в Neuro-Notebook.', { type: 'warn' }); NF.app.go('notebook'); return; }
      const concepts = sum.keywords.slice(0, 6);
      // Термины из определений — это и есть «жаргон»: их можно упоминать, но нужно объяснить простыми словами.
      // Пересечение с концептами намеренное: концепт проверяет полноту, жаргон — наличие объяснения.
      // Короткие бытовые слова («память», «сон») жаргоном не считаем: нужен термин из 2+ слов или длинное слово
      const isTerm = t => /\s/.test(t.trim()) || NF.nlp.syllables(t) >= 3 || /[A-Z]{2}/.test(t);
      const jargon = [...new Set(sum.definitions.map(d => d.term))].filter(isTerm).slice(0, 6);
      const qs = sum.definitions.slice(0, 2).map(d => `А зачем вообще нужно «${U.lowerFirst(d.term)}»?`).concat(GENERIC_Q.slice(0, 2));
      FY().custom = makeCustom(sum.title.slice(0, 70), concepts, jargon, qs);
      NF.store.save();
      NF.app.go('feynman');
      selectTopic('custom');
      U.toast(`Тема из конспекта: ${concepts.length} концептов, ${jargon.length} терминов для объяснения.`, { title: 'Фейнман × Notebook', icon: '🔗' });
    },

    init() {
      topic = compile(getTopic(FY().topicId));
      U.byId('fey-text').value = FY().text || '';
      renderTopics();
      U.byId('fey-topics').addEventListener('click', e => { const b = e.target.closest('[data-topic]'); if (b) selectTopic(b.dataset.topic); });
      const ta = U.byId('fey-text');
      ta.addEventListener('input', () => { FY().text = ta.value; NF.store.save(); if (!ta.value) pasted = 0; renderMeta(); liveAnalyze(); });
      ta.addEventListener('paste', e => { const t = (e.clipboardData || window.clipboardData).getData('text') || ''; pasted += t.length; });
      U.byId('fey-check').addEventListener('click', check);
      U.byId('fey-clear').addEventListener('click', () => { ta.value = ''; FY().text = ''; pasted = 0; NF.store.save(); renderMeta(); lastRes = null; renderResult(null); });
      U.byId('fey-example').addEventListener('click', () => {
        if (!topic.example) { U.toast('Для своей темы примера нет — попробуйте объяснить сами!', { icon: '✍️' }); return; }
        ta.value = topic.example;
        pasted = topic.example.length;
        FY().text = ta.value;
        NF.store.save();
        renderMeta();
        lastRes = analyze(ta.value);
        renderResult(lastRes);
        U.toast('Это эталонный пример (беглость набора не засчитывается). Для честной оценки напишите своё объяснение.', { icon: '📘', timeout: 6000 });
      });
      U.byId('fey-speak').addEventListener('click', () => speak(U.byId('fey-question').textContent));
      U.byId('fey-newq').addEventListener('click', () => { const pool = questionPool(lastRes); qVariant = (qVariant + 1) % pool.length; showQuestion(pool[qVariant]); });
      U.byId('fey-ai-q').addEventListener('click', async () => {
        const btn = U.byId('fey-ai-q');
        const text = ta.value.trim();
        if (!text) { U.toast('Сначала напишите объяснение.', { type: 'warn' }); return; }
        btn.classList.add('loading');
        try {
          const res = lastRes || analyze(text);
          const r = await NF.api.post('ai/feynman', {
            topic: topic.title, concepts: topic.concepts.map(c => c.label), text,
            missing: res.concepts.filter(c => !c.found).map(c => c.label), unexplained: res.unexplained.map(j => j.word)
          });
          const q = r.result && r.result.question;
          if (!q) throw new Error('пустой ответ');
          showQuestion(q);
          if (r.result.feedback) U.toast(r.result.feedback, { title: '✨ Разбор от Claude', timeout: 12000 });
        } catch (e) {
          U.toast(`Claude недоступен (${e.message}). Вопрос задаст локальный ученик.`, { type: 'warn' });
          U.byId('fey-newq').click();
        } finally { btn.classList.remove('loading'); }
      });
      U.byId('fey-custom-save').addEventListener('click', () => {
        const title = U.byId('fey-custom-title').value.trim();
        const concepts = U.byId('fey-custom-concepts').value.split(',').map(s => s.trim()).filter(Boolean);
        const jargon = U.byId('fey-custom-jargon').value.split(',').map(s => s.trim()).filter(Boolean);
        if (!title || concepts.length < 2) { U.toast('Укажите название и хотя бы 2 ключевых концепта через запятую.', { type: 'warn' }); return; }
        FY().custom = makeCustom(title, concepts, jargon);
        NF.store.save();
        selectTopic('custom');
        U.byId('fey-custom').open = false;
        U.toast(`Своя тема «${title}» готова к тренировке.`, { type: 'good' });
      });
      U.byId('fey-from-nb').addEventListener('click', () => feynman.fromNotebook());
      NF.bus.on('api:status', () => U.byId('fey-ai-q').classList.toggle('hidden', !NF.api.ai));
      NF.bus.on('theme:changed', applyColors);
      renderMeta();
      lastRes = ta.value.trim() ? analyze(ta.value) : null;
      renderResult(lastRes);
    },

    onShow() {
      buildCharts();
      renderMeta();
      renderResult(lastRes);
      renderHistory();
    }
  };

  NF.feynman = feynman;
})(window.NF);
