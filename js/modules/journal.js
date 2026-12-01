/* ==========================================================================
   NeuroFlow · modules/journal.js  (Модуль 09)
   Голосовой нейро-дневник:
   • запись голоса (MediaRecorder) + живая расшифровка (Web Speech API, ru-RU),
     индикатор громкости; аудио хранится локально в IndexedDB;
   • нейро-разбор: эмоции (маркировка аффекта), эмоциональный баланс,
     когнитивные искажения с вопросами КПТ, фокус на себе, темп речи;
   • архив с поиском, фильтрами, тепловой картой года и прослушиванием;
   • инсайты: настроение за 30 дней, эмоции, связь энергии и настроения.
   ========================================================================== */
(function (NF) {
  'use strict';

  const U = NF.utils;
  const S = () => NF.store.s;
  const J = () => S().journal;
  const LEX = () => NF.lexicon;
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  const MAX_SEC = 600;
  const DAY = 864e5;

  const rec = { active: false, stream: null, recorder: null, chunks: [], mime: '', sr: null, srFailed: false, finalText: '', interim: '', t0: 0, timer: null, raf: 0, analyser: null, source: null };
  let draft = null; // { ts, text, duration, blob, prompt }
  let mood = null;
  let textMode = false;
  let openId = null;
  let editId = null;
  const filters = { q: '', mood: 0, tag: '' };
  const player = { audio: null, id: null, url: null };
  let moodChart = null;

  /* ===================================================================
     Нейро-разбор текста
     =================================================================== */
  function quoteAround(text, idx, len) {
    let a = idx, b = idx + len;
    while (a > 0 && idx - a < 70 && !/[.!?…\n]/.test(text[a - 1])) a--;
    while (b < text.length && b - idx < 90 && !/[.!?…\n]/.test(text[b])) b++;
    return text.slice(a, b).trim();
  }

  /* Дневники пишут от первого лица и в прошедшем времени: «поговорил», «устала», «попробую» — это не темы.
     Окончания -аю/-яю/-ую заодно отсекают прилагательные вроде «трудную». */
  const PAST_RE = /(?:[аяеиуы](?:л|ла|ли|ло)(?:ся|сь)?|[шг]л[аио](?:сь)?|[аяую]ю|[ую]сь)$/;
  // время суток и «служебные» слова дневника — фон, а не тема
  const DIARY_STOP = new Set('утром вечером днем ночью утро вечер день ночь сегодня вчера завтра время минут минуты час часа часов неделе неделю раз про это'.split(' '));
  const NOT_PAST = new Set(('канал сигнал журнал финал материал персонал вокзал скандал отдел раздел предел пробел капитал идеал портал ' +
    'интервал потенциал сериал арсенал генерал ангел пепел котел караул недели модели детали отели педали медали правила правило ' +
    'начало зеркало одеяло крыло мебели постели автомобили бокал провал завал аврал подвал загул разгул').split(' '));
  const looksPast = w => w.length >= 5 && !NOT_PAST.has(w) && PAST_RE.test(w);
  // однозначные окончания прилагательных («-ой/-ей» не берём: «командой», «семьей» — существительные)
  const ADJ_RE = /(?:ый|ая|яя|ое|ее|ые|[кгхжшщч]ие|ого|его|ому|ему|ых|их|ую|юю|ыми|ими)$/;

  /** Темы: ключевые слова без глаголов и слов-эмоций (эмоции показаны отдельно). */
  function topicsOf(text, n) {
    const E = LEX().EMOTIONS;
    const isEmo = x => E.some(em => em.exact.includes(x) || em.prefix.some(p => x.startsWith(p)));
    const isTopic = k => {
      if (k.isPhrase) return true;
      const x = k.word.toLowerCase().replace(/ё/g, 'е');
      return !DIARY_STOP.has(x) && !NF.nlp.looksLikeVerb(x) && !(x.length >= 5 && ADJ_RE.test(x)) && !looksPast(x) && !isEmo(x);
    };
    try {
      const seen = new Set();
      return NF.nlp.topKeywords(NF.nlp.analyze(text), n * 3)
        .filter(isTopic)
        .map(k => (k.word === k.word.toUpperCase() ? k.word : k.word.toLowerCase())) // аббревиатуры не трогаем
        .filter(w => !seen.has(w) && seen.add(w))
        .slice(0, n);
    } catch (e) { return []; }
  }

  function analyze(text, duration) {
    const src = String(text || '');
    const norm = src.toLowerCase().replace(/ё/g, 'е');
    const toks = norm.match(/[a-zа-я0-9]+(?:-[a-zа-я0-9]+)*/g) || [];
    const E = LEX().EMOTIONS;
    const emotions = {};
    let pos = 0, neg = 0;
    toks.forEach((w, i) => {
      const e = E.find(em => em.exact.includes(w) || em.prefix.some(p => w.startsWith(p)));
      if (!e) return;
      const p1 = toks[i - 1], p2 = toks[i - 2];
      const negated = p1 === 'не' || p1 === 'нет' || p1 === 'ни' || (p2 === 'не' && /^(очень|слишком|так|особо|совсем|сильно|особенно)$/.test(p1));
      if (negated) { if (e.valence > 0) neg += 0.6; else pos += 0.3; return; }
      emotions[e.id] = (emotions[e.id] || 0) + 1;
      if (e.valence > 0) pos++; else neg++;
    });
    E.forEach(e => (e.phrases || []).forEach(ph => {
      const n = norm.split(ph).length - 1;
      if (n) { emotions[e.id] = (emotions[e.id] || 0) + n; neg += n; }
    }));
    const distortions = [];
    LEX().DISTORTIONS.forEach(d => {
      const quotes = [];
      d.res.forEach(re => {
        re.lastIndex = 0;
        let m;
        while ((m = re.exec(norm)) && quotes.length < 3) {
          quotes.push(quoteAround(src, m.index, m[0].length));
          if (!m[0].length) re.lastIndex++;
        }
      });
      if (quotes.length) distortions.push({ id: d.id, quotes: [...new Set(quotes)] });
    });
    const selfN = toks.filter(w => LEX().SELF.has(w)).length;
    const topics = toks.length >= 25 ? topicsOf(src, 5) : [];
    return {
      words: toks.length, emotions,
      pos: Math.round(pos * 10) / 10, neg: Math.round(neg * 10) / 10,
      valence: (pos - neg) / (pos + neg + 1.5),
      distortions, crisis: LEX().CRISIS.test(norm),
      selfFocus: toks.length ? selfN / toks.length : 0,
      wpm: duration > 10 && toks.length ? Math.round(toks.length / (duration / 60)) : null,
      labels: Object.keys(emotions).length, topics
    };
  }

  const CRISIS_HTML = `<div class="callout callout-bad text-sm mb-4 leading-relaxed"><b>Вы не одни.</b> Похоже, сейчас очень тяжело. Если появляются мысли причинить себе вред — пожалуйста, прямо сейчас поговорите с близким человеком или специалистом. Экстренная помощь: <b>112</b>. Телефон доверия в вашей стране — бесплатно и анонимно.</div>`;

  function analysisHTML(a, opts = {}) {
    if (!a || !a.words) {
      return `<div class="text-center py-10 text-muted"><div class="text-5xl mb-3 emo">🧠</div><div class="font-semibold text-ink">Нейро-разбор появится здесь</div><div class="text-sm mt-1 max-w-sm mx-auto leading-relaxed">Расскажите о дне голосом или текстом — NeuroFlow найдёт эмоции, возможные когнитивные искажения и темы.</div></div>`;
    }
    const E = LEX().EMOTIONS;
    const max = Math.max(1, ...Object.values(a.emotions));
    const rows = E.filter(e => a.emotions[e.id]).sort((x, y) => a.emotions[y.id] - a.emotions[x.id])
      .map(e => `<div class="emo-row"><span class="emo">${e.emoji}</span><span>${e.label}</span><div class="emo-bar"><span style="width:${(a.emotions[e.id] / max) * 100}%; background: rgb(var(--nf-${e.color}))"></span></div><span class="metric text-right">${a.emotions[e.id]}</span></div>`).join('');
    const dist = a.distortions.map(d => {
      const D = LEX().DISTORTIONS.find(x => x.id === d.id);
      return `<div class="distortion">
        <div class="font-semibold text-sm"><span class="emo">${D.emoji}</span> ${D.label}</div>
        <div class="text-xs mt-1.5"><q>${U.escape(d.quotes[0])}</q></div>
        <div class="text-xs text-muted mt-1.5 leading-relaxed">${D.explain}</div>
        <div class="text-xs mt-1.5"><b>Вопрос себе:</b> ${D.question}</div>
        ${opts.reframe ? `<textarea class="nf-textarea !min-h-[56px] text-xs mt-2" data-reframe="${d.id}" placeholder="Более сбалансированная мысль…"></textarea>` : ''}
      </div>`;
    }).join('');
    const valPct = ((a.valence + 1) / 2) * 100;
    return `${a.crisis ? CRISIS_HTML : ''}
      <div class="grid grid-cols-3 gap-2">
        <div class="habit-stat"><div class="k">Слов</div><div class="v">${a.words}</div>${a.wpm ? `<div class="text-[11px] text-muted">${a.wpm} слов/мин речи</div>` : ''}</div>
        <div class="habit-stat"><div class="k">Названо эмоций</div><div class="v">${a.labels}</div><div class="text-[11px] text-muted">маркировка аффекта</div></div>
        <div class="habit-stat" title="Связь «я-слов» с негативной эмоциональностью статистически слабая (Tackman et al., 2019) — это ориентир, а не оценка"><div class="k">Фокус на себе</div><div class="v">${Math.round(a.selfFocus * 100)}%</div><div class="text-[11px] text-muted">слова «я / мне / меня»</div></div>
      </div>
      <div class="mt-5">
        <div class="flex justify-between text-xs text-muted mb-2"><span>😣 тяжелее</span><span class="metric">баланс ${a.valence >= 0 ? '+' : ''}${a.valence.toFixed(2)}</span><span>легче 😊</span></div>
        <div class="valence-track"><i style="left:${valPct}%"></i></div>
      </div>
      ${rows ? `<div class="mt-5 space-y-2"><div class="eyebrow mb-1">Эмоции, названные словами</div>${rows}</div>
        <p class="text-xs text-muted mt-3 leading-relaxed">🧠 Называя чувства словами, вы подключаете префронтальную кору и снижаете реакцию миндалевидного тела (Lieberman et al., 2007).</p>`
        : '<div class="callout text-xs mt-5">Эмоции явно не названы. Попробуйте добавить «я чувствую…» — называние чувств помогает их регулировать.</div>'}
      ${dist ? `<div class="mt-5"><div class="eyebrow mb-2">Возможные когнитивные искажения · подсказки, не диагноз</div><div class="grid md:grid-cols-2 gap-2">${dist}</div></div>` : ''}
      ${a.topics && a.topics.length ? `<div class="mt-5"><div class="eyebrow mb-2">Темы записи</div><div class="flex flex-wrap gap-1.5">${a.topics.map(t => `<span class="chip">${U.escape(t)}</span>`).join('')}</div></div>` : ''}`;
  }

  /* ===================================================================
     Запись голоса
     =================================================================== */
  function polish(t) {
    t = String(t).trim();
    if (!t) return '';
    t = t.charAt(0).toUpperCase() + t.slice(1);
    if (!/[.!?…]$/.test(t)) t += '.';
    return t + ' ';
  }

  function setSRNote(text, level = 'warn') {
    const chip = U.byId('jr-sr-chip');
    if (!chip) return;
    chip.className = 'chip chip-' + level;
    chip.textContent = text;
  }

  function startSR() {
    if (!SR) { rec.srFailed = true; setSRNote('⚠ Распознавание недоступно — только аудио'); return; }
    const r = new SR();
    r.lang = 'ru-RU';
    r.continuous = true;
    r.interimResults = true;
    r.onresult = e => {
      let interim = '';
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const res = e.results[i];
        if (res.isFinal) {
          const piece = polish(res[0].transcript);
          if (rec.active) rec.finalText += piece;
          else if (draft) { draft.text = (draft.text + ' ' + piece).trim(); setLiveText(draft.text); refreshAnalysis(true); }
        } else interim += res[0].transcript;
      }
      if (rec.active) { rec.interim = interim; renderLive(); }
    };
    r.onerror = e => {
      if (e.error === 'no-speech' || e.error === 'aborted') return;
      rec.srFailed = true;
      if (e.error === 'not-allowed' || e.error === 'service-not-allowed') setSRNote('⚠ Распознавание запрещено браузером — пишется только аудио');
      else if (e.error === 'network') setSRNote('⚠ Для распознавания нужен интернет — пишется только аудио');
      else setSRNote('⚠ Распознавание: ' + e.error);
    };
    r.onend = () => { if (rec.active && !rec.srFailed) { try { r.start(); } catch (err) { /* уже запущено */ } } };
    try { r.start(); rec.sr = r; setSRNote('● Распознаю речь (ru-RU)', 'good'); }
    catch (e) { rec.srFailed = true; setSRNote('⚠ Распознавание не запустилось — пишется только аудио'); }
  }

  async function toggleRecording() {
    if (rec.active) { stopRecording(); return; }
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      U.toast('Браузер не даёт доступ к микрофону. Откройте NeuroFlow в Chrome или Edge через python backend/server.py (http://127.0.0.1). Пока можно писать текстом.', { type: 'warn', timeout: 10000 });
      setTextMode(true);
      return;
    }
    let stream;
    try { stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } }); }
    catch (e) {
      U.toast(e && e.name === 'NotAllowedError' ? 'Доступ к микрофону запрещён. Разрешите его для этой страницы (значок замка в адресной строке).' : `Не удалось включить микрофон: ${e && e.message}`, { type: 'bad', timeout: 10000 });
      return;
    }
    if (player.audio) stopPlayback();
    setTextMode(false);
    Object.assign(rec, { stream, chunks: [], finalText: '', interim: '', srFailed: false });
    draft = null;
    if (window.MediaRecorder) {
      const types = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg;codecs=opus'];
      rec.mime = types.find(t => MediaRecorder.isTypeSupported && MediaRecorder.isTypeSupported(t)) || '';
      try { rec.recorder = new MediaRecorder(stream, rec.mime ? { mimeType: rec.mime, audioBitsPerSecond: 32000 } : undefined); }
      catch (e) { rec.recorder = new MediaRecorder(stream); rec.mime = rec.recorder.mimeType || ''; }
      rec.recorder.ondataavailable = ev => { if (ev.data && ev.data.size) rec.chunks.push(ev.data); };
      rec.recorder.start(1000);
    } else rec.recorder = null;
    const ctx = NF.audio.ctx();
    if (ctx) {
      rec.source = ctx.createMediaStreamSource(stream);
      rec.analyser = ctx.createAnalyser();
      rec.analyser.fftSize = 512;
      rec.source.connect(rec.analyser); // только анализ — без вывода в динамики
    }
    startSR();
    rec.active = true;
    rec.t0 = performance.now();
    rec.timer = setInterval(() => {
      const sec = (performance.now() - rec.t0) / 1000;
      U.setText('jr-timer', U.fmtDur(sec));
      if (sec >= MAX_SEC) { stopRecording(); U.toast('Достигнут лимит 10 минут — запись остановлена.', { icon: '⏹' }); }
    }, 250);
    meterLoop();
    const live = U.byId('jr-live');
    live.setAttribute('contenteditable', 'false');
    renderLive();
    renderRecorder();
  }

  function stopRecording() {
    if (!rec.active) return;
    rec.active = false;
    clearInterval(rec.timer);
    cancelAnimationFrame(rec.raf);
    const duration = (performance.now() - rec.t0) / 1000;
    if (rec.sr) { try { rec.sr.stop(); } catch (e) { /* ignore */ } }
    const finish = () => {
      if (rec.stream) rec.stream.getTracks().forEach(t => t.stop());
      if (rec.source) { try { rec.source.disconnect(); } catch (e) { /* ignore */ } }
      rec.source = null;
      rec.analyser = null;
      const blob = rec.chunks.length ? new Blob(rec.chunks, { type: rec.mime || 'audio/webm' }) : null;
      const text = (rec.finalText + (rec.interim ? polish(rec.interim) : '')).trim();
      rec.interim = '';
      draft = { ts: Date.now() - duration * 1000, text, duration, blob, prompt: currentPrompt() };
      setLiveText(text);
      U.byId('jr-live').setAttribute('contenteditable', 'true');
      renderRecorder();
      refreshAnalysis(true);
      if (!text) U.toast(rec.srFailed ? 'Аудио записано. Текст можно ввести вручную прямо в поле расшифровки.' : 'Речь не распознана — проверьте микрофон. Аудио сохранено, текст можно дописать вручную.', { icon: '🎙', timeout: 7000 });
      // распознаватель ещё ~1,5 с может прислать «хвост» фразы — он допишется в черновик
      const srRef = rec.sr;
      setTimeout(() => { if (rec.sr === srRef) rec.sr = null; }, 1500);
    };
    if (rec.recorder && rec.recorder.state !== 'inactive') { rec.recorder.onstop = finish; rec.recorder.stop(); }
    else finish();
  }

  function meterLoop() {
    const cv = U.byId('jr-level');
    const wrap = U.byId('jr-mic-wrap');
    const ctx2 = cv.getContext('2d');
    const data = new Uint8Array(256);
    const draw = () => {
      if (!rec.active) { ctx2.clearRect(0, 0, cv.width, cv.height); wrap.style.setProperty('--lv', 0.66); return; }
      const dpr = window.devicePixelRatio || 1, W = cv.clientWidth, H = cv.clientHeight;
      if (cv.width !== Math.round(W * dpr)) { cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr); }
      ctx2.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx2.clearRect(0, 0, W, H);
      let level = 0;
      if (rec.analyser) {
        rec.analyser.getByteFrequencyData(data);
        const bars = 40, step = Math.floor(data.length * 0.7 / bars);
        const bw = W / bars;
        for (let i = 0; i < bars; i++) {
          let v = 0;
          for (let j = 0; j < step; j++) v += data[i * step + j];
          v = v / step / 255;
          level += v;
          const h = Math.max(2, v * H);
          ctx2.fillStyle = U.color(i % 2 ? 'h2' : 'h5', 0.35 + v * 0.65);
          ctx2.fillRect(i * bw + 1, (H - h) / 2, bw - 2, h);
        }
        level /= bars;
      }
      wrap.style.setProperty('--lv', (0.7 + Math.min(0.45, level * 1.6)).toFixed(3));
      rec.raf = requestAnimationFrame(draw);
    };
    rec.raf = requestAnimationFrame(draw);
  }

  /* ===================================================================
     Черновик записи
     =================================================================== */
  function setLiveText(t) { U.byId('jr-live').textContent = t || ''; }
  function renderLive() {
    U.byId('jr-live').innerHTML = U.escape(rec.finalText) + (rec.interim ? `<span class="interim">${U.escape(rec.interim)}</span>` : '');
    const box = U.byId('jr-live');
    box.scrollTop = box.scrollHeight;
    refreshAnalysis(false);
  }
  function getDraftText() {
    if (textMode) return U.byId('jr-text').value.trim();
    if (rec.active) return (rec.finalText + rec.interim).trim();
    return (U.byId('jr-live').textContent || '').trim();
  }
  function hasDraft() { return !!(getDraftText() || (draft && draft.blob)); }

  function setTextMode(on) {
    textMode = on;
    U.byId('jr-text').classList.toggle('hidden', !on);
    U.byId('jr-live').classList.toggle('hidden', on);
    U.byId('jr-type-toggle').innerHTML = on ? `${U.icon('mic')}Голосом` : `${U.icon('keyboard')}Написать текстом`;
    if (on) setTimeout(() => U.byId('jr-text').focus(), 30);
    renderRecorder();
  }

  const refreshAnalysis = U.throttle(withReframe => {
    const text = getDraftText();
    const box = U.byId('jr-analysis');
    const saved = {};
    U.$$('[data-reframe]', box).forEach(t => { if (t.value) saved[t.dataset.reframe] = t.value; });
    const a = text ? analyze(text, draft ? draft.duration : (rec.active ? (performance.now() - rec.t0) / 1000 : 0)) : null;
    box.innerHTML = analysisHTML(a, { reframe: withReframe && !rec.active });
    Object.entries(saved).forEach(([id, v]) => { const t = U.$(`[data-reframe="${id}"]`, box); if (t) t.value = v; });
    U.setText('jr-words', `${a ? a.words : 0} ${U.plural(a ? a.words : 0, 'слово', 'слова', 'слов')}`);
    renderRecorder();
  }, 900);

  function renderRecorder() {
    const mic = U.byId('jr-mic');
    const wrap = U.byId('jr-mic-wrap');
    wrap.classList.toggle('recording', rec.active);
    mic.classList.toggle('rec', rec.active);
    mic.innerHTML = rec.active ? U.icon('stop') : U.icon('mic');
    mic.setAttribute('aria-label', rec.active ? 'Остановить запись' : 'Начать запись');
    const status = U.byId('jr-status');
    if (rec.active) status.innerHTML = '<span class="rec-dot"></span> Идёт запись — говорите свободно';
    else if (draft || (textMode && getDraftText())) status.textContent = 'Проверьте текст, выберите настроение и сохраните';
    else status.textContent = SR ? 'Нажмите и говорите — до 10 минут' : 'Нажмите, чтобы записать голос (текст — вручную)';
    if (!rec.active && !draft) U.setText('jr-timer', '00:00');
    const can = !rec.active && hasDraft();
    U.byId('jr-save').disabled = !can;
    U.byId('jr-discard').disabled = rec.active || !hasDraft();
    U.$$('#jr-mood [data-mood]').forEach(b => b.setAttribute('aria-pressed', String(+b.dataset.mood === mood)));
  }

  function currentPrompt() { const P = LEX().PROMPTS; return P[(J().promptIdx || 0) % P.length]; }
  function renderPrompt() { U.setText('jr-prompt', currentPrompt()); }

  async function saveDraft() {
    const text = getDraftText();
    if (!text && !(draft && draft.blob)) return;
    const id = U.uid('j');
    const e = NF.bio.energyNow();
    const duration = draft ? draft.duration : 0;
    const reframes = {};
    U.$$('#jr-analysis [data-reframe]').forEach(t => { if (t.value.trim()) reframes[t.dataset.reframe] = t.value.trim(); });
    const entry = {
      id, ts: draft ? draft.ts : Date.now(), text, duration: Math.round(duration), mood,
      tags: U.byId('jr-tags').value.split(',').map(t => t.trim().toLowerCase().replace(/^#/, '')).filter(Boolean).slice(0, 8),
      prompt: draft ? draft.prompt : currentPrompt(),
      energy: e == null ? null : Math.round(e),
      hasAudio: false, reframes,
      analysis: analyze(text, duration)
    };
    if (draft && draft.blob) {
      try { await NF.idb.put(id, draft.blob); entry.hasAudio = true; }
      catch (err) { U.toast('Аудио не сохранилось (хранилище браузера недоступно) — сохранён только текст.', { type: 'warn' }); }
    }
    J().entries.unshift(entry);
    NF.store.save();
    NF.store.logActivity('journal', 1);
    NF.game.unlock('journal_first');
    if (J().entries.length >= 7) NF.game.unlock('journal7');
    if (Object.keys(reframes).length) NF.game.unlock('reframe');
    resetDraft();
    openId = id;
    renderArchive();
    renderInsights();
    NF.bus.emit('journal:changed');
    U.toast(entry.analysis.crisis ? 'Запись сохранена. Пожалуйста, не оставайтесь с этим в одиночку — поговорите с близким или позвоните 112.' : `Запись сохранена${entry.hasAudio ? ' вместе с аудио' : ''}. Её разбор — в архиве ниже.`, { title: '📔 Дневник', type: entry.analysis.crisis ? 'warn' : 'good', timeout: entry.analysis.crisis ? 12000 : 5000 });
  }

  function resetDraft() {
    draft = null;
    mood = null;
    rec.finalText = '';
    rec.interim = '';
    setLiveText('');
    U.byId('jr-live').setAttribute('contenteditable', 'false');
    U.byId('jr-text').value = '';
    U.byId('jr-tags').value = '';
    U.setText('jr-timer', '00:00');
    U.byId('jr-analysis').innerHTML = analysisHTML(null);
    U.setText('jr-words', '0 слов');
    renderRecorder();
  }

  /* ===================================================================
     Архив
     =================================================================== */
  function filtered() {
    const q = filters.q.trim().toLowerCase();
    return J().entries.filter(e =>
      (!q || (e.text || '').toLowerCase().includes(q) || (e.tags || []).some(t => t.includes(q))) &&
      (!filters.mood || e.mood === filters.mood) &&
      (!filters.tag || (e.tags || []).includes(filters.tag)));
  }

  function dayLabel(ts) {
    const d = new Date(ts), t = new Date();
    const y = new Date(); y.setDate(y.getDate() - 1);
    if (U.todayKey(d) === U.todayKey(t)) return 'Сегодня';
    if (U.todayKey(d) === U.todayKey(y)) return 'Вчера';
    return d.toLocaleDateString('ru-RU', { weekday: 'long', day: 'numeric', month: 'long', year: d.getFullYear() !== t.getFullYear() ? 'numeric' : undefined });
  }

  function entryHTML(e) {
    const M = LEX().MOODS.find(m => m.v === e.mood);
    const open = openId === e.id;
    const first = (e.text || '').split(/(?<=[.!?…])\s+/)[0] || '';
    const title = first ? (first.length > 110 ? first.slice(0, 108) + '…' : first) : (e.hasAudio ? 'Аудиозапись без расшифровки' : 'Пустая запись');
    const playing = player.id === e.id;
    const topEmo = Object.entries((e.analysis && e.analysis.emotions) || {}).sort((a, b) => b[1] - a[1]).slice(0, 3)
      .map(([id]) => LEX().EMOTIONS.find(x => x.id === id)).filter(Boolean);
    return `<div class="j-entry ${open ? 'open' : ''}" data-jid="${e.id}">
      <div class="flex items-start gap-3">
        ${e.hasAudio ? `<button class="play-btn ${playing ? 'playing' : ''}" data-play aria-label="${playing ? 'Пауза' : 'Слушать'}">${U.icon(playing ? 'pause' : 'play')}</button>` : `<div class="play-btn opacity-50" title="Только текст">${U.icon('file')}</div>`}
        <div class="flex-1 min-w-0 cursor-pointer" data-toggle>
          <div class="flex items-center gap-x-2 gap-y-1 flex-wrap text-xs text-muted">
            <span class="metric">${U.timeOf(e.ts)}</span>${e.duration ? `<span>· ${U.fmtDur(e.duration)}</span>` : ''}${e.energy != null ? `<span title="Энергия по модели биоритма в момент записи">· ⚡ ${e.energy}%</span>` : ''}
            ${topEmo.map(x => `<span class="emo" title="${x.label}">${x.emoji}</span>`).join('')}
            ${(e.analysis && e.analysis.distortions.length) ? `<span class="chip chip-warn !py-0" title="Возможные искажения">🧩 ${e.analysis.distortions.length}</span>` : ''}
            ${(e.tags || []).map(t => `<span class="chip !py-0">#${U.escape(t)}</span>`).join('')}
          </div>
          <div class="font-semibold mt-1 leading-snug">${U.escape(title)}</div>
          ${e.hasAudio ? `<div class="audio-progress mt-2 ${playing ? '' : 'hidden'}"><span data-prog></span></div>` : ''}
        </div>
        <div class="text-2xl emo shrink-0" title="${M ? M.label : 'Без оценки настроения'}">${M ? M.emoji : '·'}</div>
      </div>
      ${open ? expandedHTML(e) : ''}
    </div>`;
  }

  function expandedHTML(e) {
    const editing = editId === e.id;
    const refr = Object.entries(e.reframes || {});
    return `<div class="mt-4 pt-4 border-t border-ink/10">
      ${e.prompt ? `<div class="text-xs text-muted mb-2">💭 ${U.escape(e.prompt)}</div>` : ''}
      ${editing
        ? `<textarea class="nf-textarea !min-h-[140px] text-sm" data-edit-text>${U.escape(e.text || '')}</textarea><div class="flex gap-2 mt-2"><button class="btn btn-sm btn-primary" data-edit-save>Сохранить</button><button class="btn btn-sm" data-edit-cancel>Отмена</button></div>`
        : `<div class="text-sm leading-relaxed whitespace-pre-wrap">${U.escape(e.text || '— без текста —')}</div>`}
      ${refr.length ? `<div class="mt-4 space-y-1.5"><div class="eyebrow">Переосмысление</div>${refr.map(([id, t]) => { const D = LEX().DISTORTIONS.find(x => x.id === id); return `<div class="plan-row text-xs"><span class="emo">${D ? D.emoji : '🧩'}</span><div><b>${D ? D.label : ''}:</b> ${U.escape(t)}</div></div>`; }).join('')}</div>` : ''}
      <div class="mt-4">${analysisHTML(e.analysis)}</div>
      <div class="flex flex-wrap gap-2 mt-4">
        ${editing ? '' : `<button class="btn btn-sm" data-edit>${U.icon('edit')}Изменить текст</button>`}
        ${e.hasAudio ? `<button class="btn btn-sm" data-dl>${U.icon('download')}Аудио</button>` : ''}
        ${NF.api.ai ? `<button class="btn btn-sm" data-ai>${U.icon('sparkles')}Разбор Claude</button>` : ''}
        <button class="btn btn-sm btn-danger ml-auto" data-del>${U.icon('trash')}Удалить</button>
      </div>
      <div data-ai-out></div>
    </div>`;
  }

  function renderArchive() {
    const list = filtered();
    const box = U.byId('jr-list');
    if (!J().entries.length) {
      box.innerHTML = '<div class="text-center py-10 text-muted text-sm"><div class="text-4xl mb-2 emo">📔</div>Записей пока нет. Нажмите на микрофон и расскажите, как прошёл день.</div>';
    } else if (!list.length) {
      box.innerHTML = '<div class="text-center py-8 text-muted text-sm">Ничего не найдено — измените фильтры.</div>';
    } else {
      let html = '', lastDay = '';
      list.forEach(e => {
        const dl = dayLabel(e.ts);
        if (dl !== lastDay) { html += `<div class="j-day">${dl}</div>`; lastDay = dl; }
        html += entryHTML(e) + '<div class="h-2"></div>';
      });
      box.innerHTML = html;
    }
    // фильтр по тегам
    const tags = {};
    J().entries.forEach(e => (e.tags || []).forEach(t => { tags[t] = (tags[t] || 0) + 1; }));
    const tagList = Object.entries(tags).sort((a, b) => b[1] - a[1]).slice(0, 14);
    U.byId('jr-tag-filter').innerHTML = tagList.length
      ? tagList.map(([t, n]) => `<button class="chip chip-btn chip-toggle" data-tag="${U.escape(t)}" aria-pressed="${filters.tag === t}">#${U.escape(t)} <span class="text-muted">${n}</span></button>`).join('')
      : '';
    U.$$('#jr-mood-filter [data-mf]').forEach(b => b.setAttribute('aria-pressed', String(+b.dataset.mf === filters.mood)));
    renderHeat();
  }

  function renderHeat() {
    const byDay = {};
    J().entries.forEach(e => {
      const k = U.todayKey(new Date(e.ts));
      const d = byDay[k] || (byDay[k] = { n: 0, moods: [] });
      d.n++;
      if (e.mood) d.moods.push(e.mood);
    });
    const yr = new Date().getFullYear();
    U.byId('jr-heat').innerHTML = NF.ui.heatmap({
      year: yr,
      levelOf: k => { const d = byDay[k]; return !d ? 'hm-0' : d.n >= 3 ? 'hm-4' : d.n === 2 ? 'hm-3' : 'hm-2'; },
      titleOf: (k, date, future) => {
        const ds = date.toLocaleDateString('ru-RU', { day: 'numeric', month: 'short' });
        const d = byDay[k];
        if (future || !d) return ds;
        const avg = d.moods.length ? U.avg(d.moods) : null;
        const M = avg ? LEX().MOODS[Math.round(avg) - 1] : null;
        return `${ds} · ${d.n} ${U.plural(d.n, 'запись', 'записи', 'записей')}${M ? ' · ' + M.emoji : ''}`;
      }
    });
    NF.ui.scrollHeatToToday(U.byId('jr-heat'));
  }

  /* ---------- Воспроизведение ---------- */
  function stopPlayback() {
    if (player.audio) { player.audio.pause(); player.audio.src = ''; }
    if (player.url) URL.revokeObjectURL(player.url);
    const prev = player.id;
    Object.assign(player, { audio: null, id: null, url: null });
    if (prev) {
      const card = U.$(`[data-jid="${prev}"]`);
      if (card) {
        const b = U.$('[data-play]', card);
        if (b) { b.classList.remove('playing'); b.innerHTML = U.icon('play'); }
        const p = U.$('.audio-progress', card);
        if (p) p.classList.add('hidden');
      }
    }
  }
  async function togglePlay(e) {
    if (player.id === e.id) { stopPlayback(); return; }
    stopPlayback();
    let blob = null;
    try { blob = await NF.idb.get(e.id); } catch (err) { blob = null; }
    if (!blob) { U.toast('Аудио не найдено — возможно, данные браузера были очищены.', { type: 'warn' }); return; }
    player.url = URL.createObjectURL(blob);
    player.audio = new Audio(player.url);
    player.id = e.id;
    const card = U.$(`[data-jid="${e.id}"]`);
    const bar = card && U.$('[data-prog]', card);
    if (card) {
      const b = U.$('[data-play]', card);
      b.classList.add('playing');
      b.innerHTML = U.icon('pause');
      U.$('.audio-progress', card).classList.remove('hidden');
    }
    player.audio.ontimeupdate = () => {
      const dur = isFinite(player.audio.duration) && player.audio.duration > 0 ? player.audio.duration : (e.duration || 1);
      if (bar) bar.style.width = Math.min(100, (player.audio.currentTime / dur) * 100) + '%';
    };
    player.audio.onended = stopPlayback;
    player.audio.play().catch(() => { U.toast('Браузер не смог воспроизвести запись.', { type: 'warn' }); stopPlayback(); });
  }

  /* ===================================================================
     Инсайты
     =================================================================== */
  function journalStreak() {
    const days = new Set(J().entries.map(e => U.todayKey(new Date(e.ts))));
    const d = new Date();
    if (!days.has(U.todayKey(d))) d.setDate(d.getDate() - 1);
    let n = 0;
    while (days.has(U.todayKey(d)) && n < 3650) { n++; d.setDate(d.getDate() - 1); }
    return n;
  }

  function renderInsights() {
    const since = Date.now() - 30 * DAY;
    const recent = J().entries.filter(e => e.ts >= since);
    // Эмоции
    const sum = {};
    recent.forEach(e => Object.entries((e.analysis && e.analysis.emotions) || {}).forEach(([k, v]) => { sum[k] = (sum[k] || 0) + v; }));
    const max = Math.max(1, ...Object.values(sum));
    const E = LEX().EMOTIONS;
    U.byId('jr-emotions-sum').innerHTML = Object.keys(sum).length
      ? '<div class="eyebrow mb-1">Эмоции за 30 дней</div>' + E.filter(e => sum[e.id]).sort((a, b) => sum[b.id] - sum[a.id]).map(e => `<div class="emo-row"><span class="emo">${e.emoji}</span><span>${e.label}</span><div class="emo-bar"><span style="width:${(sum[e.id] / max) * 100}%; background: rgb(var(--nf-${e.color}))"></span></div><span class="metric text-right">${sum[e.id]}</span></div>`).join('')
      : '<div class="text-sm text-muted">Здесь появится карта эмоций, когда наберётся несколько записей.</div>';
    // Карточки инсайтов
    const withBoth = recent.filter(e => e.mood && e.energy != null);
    const hi = withBoth.filter(e => e.energy >= 65), lo = withBoth.filter(e => e.energy < 50);
    const fmt = arr => (arr.length ? U.avg(arr.map(e => e.mood)).toFixed(1).replace('.', ',') : '—');
    const dist = {};
    recent.forEach(e => ((e.analysis && e.analysis.distortions) || []).forEach(d => { dist[d.id] = (dist[d.id] || 0) + 1; }));
    const topD = Object.entries(dist).sort((a, b) => b[1] - a[1])[0];
    const D = topD ? LEX().DISTORTIONS.find(x => x.id === topD[0]) : null;
    const all = recent.map(e => e.text || '').join('\n');
    const topics = all.split(/\s+/).length > 40 ? topicsOf(all, 6) : [];
    const card = (icon, k, v, s) => `<div class="habit-stat"><div class="k">${icon} ${k}</div><div class="v !text-base mt-1">${v}</div><div class="text-[11px] text-muted mt-1 leading-relaxed">${s}</div></div>`;
    U.byId('jr-insights').innerHTML =
      card('🔥', 'Серия записей', `${journalStreak()} ${U.plural(journalStreak(), 'день', 'дня', 'дней')}`, `${recent.length} ${U.plural(recent.length, 'запись', 'записи', 'записей')} за 30 дней`) +
      card('⚡', 'Энергия ↔ настроение', `${fmt(hi)} vs ${fmt(lo)}`, 'средняя оценка настроения при энергии ≥ 65% и < 50% (по модели биоритма)') +
      card('🧩', 'Частое искажение', D ? `${D.emoji} ${D.label}` : '—', D ? D.question : 'Пока не найдено — отлично!') +
      (topics.length ? card('🗂', 'О чём вы говорите', topics.slice(0, 4).map(U.escape).join(', '), 'частые темы последних записей') : '');
    renderMoodChart(recent);
  }

  function renderMoodChart(recent) {
    if (!U.hasChart()) return;
    const labels = [], mood = [], val = [];
    for (let i = 29; i >= 0; i--) {
      const d = new Date(); d.setDate(d.getDate() - i);
      const k = U.todayKey(d);
      const es = recent.filter(e => U.todayKey(new Date(e.ts)) === k);
      labels.push(d.toLocaleDateString('ru-RU', { day: 'numeric', month: 'short' }));
      const ms = es.filter(e => e.mood).map(e => e.mood);
      mood.push(ms.length ? U.avg(ms) : null);
      val.push(es.length ? U.avg(es.map(e => (e.analysis ? e.analysis.valence : 0))) : null);
    }
    const cv = U.byId('jr-mood-chart');
    if (!moodChart) {
      moodChart = new Chart(cv, {
        type: 'line',
        data: { labels, datasets: [
          { label: 'Настроение (1–5)', data: mood, yAxisID: 'y', tension: 0.35, borderWidth: 2.5, pointRadius: 3, spanGaps: true },
          { label: 'Эмоциональный баланс речи', data: val, yAxisID: 'y2', tension: 0.35, borderWidth: 2, borderDash: [5, 4], pointRadius: 2, spanGaps: true }
        ] },
        options: {
          responsive: true, maintainAspectRatio: false, animation: { duration: 400 },
          interaction: { mode: 'index', intersect: false },
          scales: {
            x: { grid: { display: false }, ticks: { maxTicksLimit: 8 } },
            y: { min: 1, max: 5, ticks: { stepSize: 1, callback: v => (LEX().MOODS[v - 1] || {}).emoji || v } },
            y2: { position: 'right', min: -1, max: 1, grid: { display: false }, ticks: { stepSize: 0.5 } }
          },
          plugins: { legend: { display: true, labels: { boxWidth: 10, boxHeight: 3, font: { size: 11 } } } }
        }
      });
    } else {
      moodChart.data.labels = labels;
      moodChart.data.datasets[0].data = mood;
      moodChart.data.datasets[1].data = val;
    }
    applyChartColors();
    moodChart.update();
  }

  function applyChartColors() {
    if (!moodChart) return;
    const o = moodChart.options;
    ['x', 'y', 'y2'].forEach(k => { o.scales[k].ticks.color = U.color('muted'); if (k === 'y') o.scales[k].grid = { color: U.color('ink', 0.06) }; });
    o.plugins.legend.labels.color = U.color('ink', 0.85);
    const [a, b] = moodChart.data.datasets;
    a.borderColor = U.color('h10'); a.backgroundColor = U.color('h10'); a.pointBackgroundColor = U.color('h10');
    b.borderColor = U.color('h5', 0.85); b.backgroundColor = U.color('h5'); b.pointBackgroundColor = U.color('h5');
  }

  /* ===================================================================
     Экспорт и ИИ
     =================================================================== */
  function exportMarkdown() {
    const list = [...J().entries].sort((a, b) => a.ts - b.ts);
    if (!list.length) { U.toast('Дневник пока пуст.', { type: 'warn' }); return; }
    const md = '# NeuroFlow · голосовой дневник\n\n' + list.map(e => {
      const M = LEX().MOODS.find(m => m.v === e.mood);
      const d = new Date(e.ts);
      const emo = Object.keys((e.analysis && e.analysis.emotions) || {}).map(id => (LEX().EMOTIONS.find(x => x.id === id) || {}).label).filter(Boolean);
      return `## ${d.toLocaleDateString('ru-RU', { day: 'numeric', month: 'long', year: 'numeric' })}, ${U.timeOf(e.ts)}${M ? ' ' + M.emoji : ''}\n\n` +
        (e.prompt ? `> ${e.prompt}\n\n` : '') + `${e.text || '_без текста_'}\n\n` +
        (emo.length ? `**Эмоции:** ${emo.join(', ')}  \n` : '') + ((e.tags || []).length ? `**Теги:** ${e.tags.map(t => '#' + t).join(' ')}\n` : '');
    }).join('\n---\n\n');
    U.download(`neuroflow-journal-${U.todayKey()}.md`, md, 'text/markdown;charset=utf-8');
  }

  async function aiReflect(text, out) {
    if (!NF.api.ai) return;
    out.innerHTML = '<div class="callout text-sm mt-3"><span class="typing-dots"><span></span><span></span><span></span></span> Claude читает запись…</div>';
    try {
      const r = await NF.api.post('ai/journal', { text });
      const x = r.result || {};
      out.innerHTML = `<div class="callout callout-accent text-sm mt-3 space-y-2 leading-relaxed">
        <div class="font-semibold">✨ Разбор от Claude</div>
        ${x.summary ? `<p>${U.escape(x.summary)}</p>` : ''}
        ${(x.emotions || []).length ? `<p><b>Эмоции:</b> ${x.emotions.map(U.escape).join(', ')}</p>` : ''}
        ${(x.distortions || []).map(d => `<p>🧩 <b>${U.escape(d.type)}</b>${d.quote ? `: <q>${U.escape(d.quote)}</q>` : ''}${d.reframe ? `<br><span class="text-muted">Иначе:</span> ${U.escape(d.reframe)}` : ''}</p>`).join('')}
        ${x.question ? `<p><b>Вопрос для размышления:</b> ${U.escape(x.question)}</p>` : ''}
        ${x.support ? `<p class="text-bad"><b>${U.escape(x.support)}</b></p>` : ''}
      </div>`;
    } catch (e) {
      out.innerHTML = `<div class="callout callout-warn text-sm mt-3">Claude недоступен: ${U.escape(e.message)}. Локальный разбор выше остаётся в силе.</div>`;
    }
  }

  /* ===================================================================
     Публичное API
     =================================================================== */
  const journal = {
    analyze,
    quickRecord() { NF.app.go('journal'); if (!rec.active) toggleRecording(); },
    streak: journalStreak,
    lastEntry: () => J().entries[0] || null,
    events() {
      const m = NF.bio && NF.bio.model;
      if (!m) return [];
      const today = U.todayKey();
      if (J().entries.some(e => U.todayKey(new Date(e.ts)) === today)) return [];
      return [{ id: 'journal-evening', t: m.bed - 1.25, window: 1, view: 'journal', icon: '🎙', title: '🎙 Как прошёл день?', body: 'Одна минута голосом в нейро-дневник: назовите эмоции — так мозгу легче их отпустить перед сном.' }];
    },

    init() {
      U.byId('jr-mood').innerHTML = LEX().MOODS.map(m => `<button data-mood="${m.v}" aria-pressed="false" title="${m.label}" class="emo">${m.emoji}</button>`).join('');
      U.byId('jr-mood-filter').innerHTML = `<button data-mf="0" aria-pressed="true">Все</button>` + LEX().MOODS.map(m => `<button data-mf="${m.v}" aria-pressed="false" title="${m.label}">${m.emoji}</button>`).join('');
      U.byId('jr-mic').addEventListener('click', toggleRecording);
      U.byId('jr-mood').addEventListener('click', e => { const b = e.target.closest('[data-mood]'); if (b) { mood = +b.dataset.mood === mood ? null : +b.dataset.mood; renderRecorder(); } });
      U.byId('jr-save').addEventListener('click', saveDraft);
      U.byId('jr-discard').addEventListener('click', async () => {
        if (getDraftText().length > 40 && !(await NF.ui.confirm({ title: 'Сбросить черновик?', icon: '🗑️', text: 'Текст и аудио этой записи не сохранятся.', ok: 'Сбросить', danger: true }))) return;
        resetDraft();
      });
      U.byId('jr-type-toggle').addEventListener('click', () => { if (!rec.active) setTextMode(!textMode); });
      U.byId('jr-text').addEventListener('input', () => refreshAnalysis(true));
      U.byId('jr-live').addEventListener('input', () => refreshAnalysis(true));
      U.byId('jr-prompt-next').addEventListener('click', () => { J().promptIdx = (J().promptIdx || 0) + 1; NF.store.save(); renderPrompt(); if (draft) draft.prompt = currentPrompt(); });
      U.byId('jr-search').addEventListener('input', U.debounce(e => { filters.q = e.target.value; renderArchive(); }, 250));
      U.byId('jr-mood-filter').addEventListener('click', e => { const b = e.target.closest('[data-mf]'); if (b) { filters.mood = +b.dataset.mf; renderArchive(); } });
      U.byId('jr-tag-filter').addEventListener('click', e => { const b = e.target.closest('[data-tag]'); if (b) { filters.tag = filters.tag === b.dataset.tag ? '' : b.dataset.tag; renderArchive(); } });
      U.byId('jr-export').addEventListener('click', exportMarkdown);
      U.byId('jr-ai').addEventListener('click', () => {
        const text = getDraftText();
        if (!text) { U.toast('Сначала запишите или напишите что-нибудь.', { type: 'warn' }); return; }
        let out = U.$('#jr-analysis [data-ai-out]');
        if (!out) { U.byId('jr-analysis').insertAdjacentHTML('beforeend', '<div data-ai-out></div>'); out = U.$('#jr-analysis [data-ai-out]'); }
        aiReflect(text, out);
      });
      U.byId('jr-list').addEventListener('click', async ev => {
        const card = ev.target.closest('[data-jid]');
        if (!card) return;
        const e = J().entries.find(x => x.id === card.dataset.jid);
        if (!e) return;
        if (ev.target.closest('[data-play]')) { togglePlay(e); return; }
        if (ev.target.closest('[data-toggle]')) { openId = openId === e.id ? null : e.id; editId = null; renderArchive(); return; }
        if (ev.target.closest('[data-edit]')) { editId = e.id; renderArchive(); return; }
        if (ev.target.closest('[data-edit-cancel]')) { editId = null; renderArchive(); return; }
        if (ev.target.closest('[data-edit-save]')) {
          e.text = U.$('[data-edit-text]', card).value.trim();
          e.analysis = analyze(e.text, e.duration);
          editId = null;
          NF.store.save();
          renderArchive();
          renderInsights();
          return;
        }
        if (ev.target.closest('[data-dl]')) {
          try {
            const blob = await NF.idb.get(e.id);
            if (!blob) throw new Error('нет данных');
            const ext = /mp4/.test(blob.type) ? 'm4a' : /ogg/.test(blob.type) ? 'ogg' : 'webm';
            U.download(`neuroflow-${U.todayKey(new Date(e.ts))}-${U.timeOf(e.ts).replace(':', '')}.${ext}`, blob);
          } catch (err) { U.toast('Аудио не найдено.', { type: 'warn' }); }
          return;
        }
        if (ev.target.closest('[data-ai]')) { aiReflect(e.text || '', U.$('[data-ai-out]', card)); return; }
        if (ev.target.closest('[data-del]')) {
          const ok = await NF.ui.confirm({ title: 'Удалить запись?', icon: '🗑️', ok: 'Удалить', danger: true, text: 'Текст, разбор и аудио этой записи будут удалены без возможности восстановления.' });
          if (!ok) return;
          if (player.id === e.id) stopPlayback();
          J().entries = J().entries.filter(x => x.id !== e.id);
          NF.store.save();
          try { await NF.idb.del(e.id); } catch (err) { /* аудио могло не сохраниться */ }
          renderArchive();
          renderInsights();
          NF.bus.emit('journal:changed');
        }
      });
      NF.bus.on('api:status', a => U.byId('jr-ai').classList.toggle('hidden', !a.ai));
      NF.bus.on('theme:changed', () => { applyChartColors(); if (moodChart) moodChart.update('none'); });
      setSRNote(SR ? '🗣 Распознавание речи: ru-RU' : '⚠ Распознавание недоступно — только аудио', SR ? 'good' : 'warn');
      if (!SR) U.byId('jr-sr-chip').title = 'Web Speech API поддерживают Chrome и Edge. В Firefox аудио запишется, а текст можно ввести вручную.';
      renderPrompt();
      resetDraft();
      renderArchive();
    },

    onShow() {
      renderArchive();
      renderInsights();
    }
  };

  NF.journal = journal;
})(window.NF);
