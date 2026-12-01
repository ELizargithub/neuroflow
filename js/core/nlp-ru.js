/* ==========================================================================
   NeuroFlow · core/nlp-ru.js
   Локальный NLP-движок для русского языка — работает офлайн, без ИИ-сервисов:
   • стеммер Snowball (Портер) для русского;
   • разбиение на предложения с защитой сокращений («т. е.», инициалы);
   • TF-IDF ключевые слова и биграммы;
   • TextRank (PageRank по графу косинусной близости предложений);
   • поиск определений («X — это Y», «… называется X»), клоуз-карточки;
   • индекс читаемости Флеша для русского (адаптация Обороневой).
   ========================================================================== */
(function (NF) {
  'use strict';

  const U = NF.utils;

  /* ---------- Стоп-слова ---------- */
  const STOP = new Set((
    'а без более бы был была были было быть в вам вас весь во вот все всё всего всех вы где да даже для до его ее её если есть еще ещё же за здесь и из или им их к как ко когда кто ли либо мне может мы на надо наш не него нее неё нет ни них но ну о об однако он она они оно от очень по под при с со так также такой там те тем то того тоже той только том ты у уже хотя чего чей чем что чтобы чье чья эта эти это этот я ей ему нему нём нем ним ними ней себя себе свой своя свои своё свое своих своим который которая которые которое которых которым котором которого которой которую можно нужно этой этого этих этим этом тот та тех тому такие такая такое таких лишь всем всеми всю вся тут потом теперь сейчас тогда поэтому потому почему зачем будет будут бывает является являются являться самый самая самое самые сам сама само сами раз уж вообще именно например через между после перед около над вокруг против вместо кроме среди внутри вне ради много мало несколько каждый каждая каждое каждые другой другая другое другие других любой часто иногда всегда никогда очень почти совсем также ещё затем поскольку если чтобы хотя пока либо нибудь кое мой моя моё мои твой наша наши ваш ваша ваши их своему свою свои своей один одна одно одни одной одного одним одну одном два две три четыре пять первый второй третий то есть т е д др п см т.е т.д т.п насколько слишком сколько столько примерно особенно далее весьма довольно сегодня обычно каждом каждой каждого каждым каждую двух трех трёх четырех четырёх пяти обеих обоих всей всему даёт дает дают происходит происходят приводит приводят протекает составляет составило составила называют показал показали вносят делает служит ' +
    'the a an of to in is are and or for on with as by at be this that it from was were has have had not but which their its'
  ).split(/\s+/).filter(Boolean));

  /* ---------- Стеммер Snowball для русского ---------- */
  const RX = {
    perfGerund: /((?:ив|ивши|ившись|ыв|ывши|ывшись)|(?<=[ая])(?:в|вши|вшись))$/,
    reflexive: /(?:ся|сь)$/,
    adjective: /(?:ее|ие|ые|ое|ими|ыми|ей|ий|ый|ой|ем|им|ым|ом|его|ого|ему|ому|их|ых|ую|юю|ая|яя|ою|ею)$/,
    participle: /((?:ивш|ывш|ующ)|(?<=[ая])(?:ем|нн|вш|ющ|щ))$/,
    verb: /((?:ила|ыла|ена|ейте|уйте|ите|или|ыли|ей|уй|ил|ыл|им|ым|ен|ило|ыло|ено|ят|ует|уют|ит|ыт|ены|ить|ыть|ишь|ую|ю)|(?<=[ая])(?:ла|на|ете|йте|ли|й|л|ем|н|ло|но|ет|ют|ны|ть|ешь|нно))$/,
    noun: /(?:а|ев|ов|ие|ье|е|иями|ями|ами|еи|ии|и|ией|ей|ой|ий|й|иям|ям|ием|ем|ам|ом|о|у|ах|иях|ях|ы|ь|ию|ью|ю|ия|ья|я)$/,
    rv: /^(.*?[аеиоуыэюя])(.*)$/,
    derivational: /[^аеиоуыэюя][аеиоуыэюя]+[^аеиоуыэюя]+[аеиоуыэюя].*ость?$/,
    der: /ость?$/,
    superlative: /(?:ейше|ейш)$/,
    i: /и$/, soft: /ь$/, nn: /нн$/
  };

  function stemRu(word) {
    const m = RX.rv.exec(word);
    if (!m) return word;
    const pre = m[1];
    let rv = m[2];
    let tmp = rv.replace(RX.perfGerund, '');
    if (tmp === rv) {
      rv = rv.replace(RX.reflexive, '');
      tmp = rv.replace(RX.adjective, '');
      if (tmp !== rv) {
        rv = tmp.replace(RX.participle, '');
      } else {
        tmp = rv.replace(RX.verb, '');
        rv = tmp === rv ? rv.replace(RX.noun, '') : tmp;
      }
    } else {
      rv = tmp;
    }
    rv = rv.replace(RX.i, '');
    if (RX.derivational.test(rv)) rv = rv.replace(RX.der, '');
    tmp = rv.replace(RX.soft, '');
    if (tmp === rv) rv = rv.replace(RX.superlative, '').replace(RX.nn, 'н');
    else rv = tmp;
    return pre + rv;
  }

  function stemEn(w) {
    if (w.length <= 4) return w;
    return w.replace(/(?:ing|ed|es|s)$/, '') || w;
  }

  const stemCache = new Map();
  function stem(word) {
    const w = String(word).toLowerCase().replace(/ё/g, 'е');
    if (stemCache.has(w)) return stemCache.get(w);
    let s;
    if (/[а-я]/.test(w)) s = stemRu(w);
    else if (/^[a-z]+$/.test(w)) s = stemEn(w);
    else s = w;
    if (stemCache.size > 20000) stemCache.clear();
    stemCache.set(w, s);
    return s;
  }

  /* ---------- Токенизация ---------- */
  const WORD_RE = /[A-Za-zА-Яа-яЁё0-9]+(?:[-‐][A-Za-zА-Яа-яЁё0-9]+)*/g;

  function tokens(text) {
    const out = [];
    const src = String(text || '');
    WORD_RE.lastIndex = 0;
    let m;
    while ((m = WORD_RE.exec(src))) {
      const orig = m[0];
      const w = orig.toLowerCase().replace(/ё/g, 'е');
      out.push({ orig, w, s: stem(w), start: m.index, end: m.index + orig.length, stop: STOP.has(w) });
    }
    return out;
  }

  const isContent = t => !t.stop && !/^\d+([.,]\d+)?$/.test(t.w) && (t.w.length >= 3 || /[A-ZА-ЯЁ]{2}/.test(t.orig));

  // Грубая эвристика «похоже на глагол» — такие слова реже бывают терминами
  const VERB_RE = /(ться|тся|ать|ять|еть|ить|уть|ыть|ают|яют|ует|уют|ает|яет|ится|ется|ются|ятся|ешь|ишь)$/;
  const NOT_VERBS = new Set(['сеть', 'нейросеть', 'часть', 'память', 'печать', 'мать', 'власть', 'смерть', 'треть', 'медь', 'нить', 'ответ', 'бюджет', 'предмет', 'объект', 'свет', 'совет', 'скелет', 'цитоскелет', 'выход', 'спуск']);
  const looksLikeVerb = w => { w = w.replace(/ё/g, 'е'); return w.length > 4 && !NOT_VERBS.has(w) && VERB_RE.test(w); };
  // …и «похоже на прилагательное/причастие» (для листьев карты знаний нужны существительные)
  const looksLikeAdj = w => {
    w = w.toLowerCase().replace(/ё/g, 'е');
    if (/(ние|тие|ний|тий|ций|зий|сий|ием|ии|ия)$/.test(w)) return false;
    return /(ый|ой|ая|яя|ое|ее|ые|ие|ого|его|ому|ему|ым|им|ых|их|ую|юю|ыми|ими|ный|ной)$/.test(w) || /ло$/.test(w);
  };
  // Общие «академические» слова: не стоп-слова, но плохие ключевые понятия
  const GENERIC = new Set(['значительная', 'часть', 'части', 'помощью', 'современным', 'оценкам', 'образом', 'основной', 'используют', 'позволяет', 'году', 'год', 'ход', 'вид', 'целом', 'случае', 'является', 'процесс', 'например', 'способ', 'место', 'роль'].map(w => stem(w)));
  // Основы-«родственники» (Snowball режет «память»→«памя», «памяти»→«памят»)
  const related = (a, b) => a === b || (Math.min(a.length, b.length) >= 4 && (a.startsWith(b) || b.startsWith(a)));

  /* ---------- Разбиение на предложения ---------- */
  const DOT = '․';
  const ABBR_RE = /(^|[\s(«"])(т\.\s?е\.|т\.\s?д\.|т\.\s?п\.|т\.\s?к\.|т\.\s?н\.|др\.|см\.|рис\.|табл\.|им\.|проф\.|акад\.|напр\.|англ\.|лат\.|греч\.|тыс\.|млн\.|млрд\.|e\.g\.|i\.e\.|et al\.|etc\.|vs\.|Dr\.|Mr\.|Fig\.)/gi;

  function protect(text) {
    return text
      .replace(ABBR_RE, (m, pre, ab) => pre + ab.replace(/\./g, DOT))
      .replace(/(^|[\s(])([А-ЯЁA-Z])\.(?=\s?[А-ЯЁA-Z])/g, (m, pre, ch) => pre + ch + DOT);
  }

  function splitSentences(text) {
    const out = [];
    if (!text) return out;
    const lines = protect(String(text).replace(/\r/g, '')).split(/\n+/);
    const dotRe = new RegExp(DOT, 'g');
    lines.forEach(line => {
      let l = line.trim();
      if (!l) return;
      const bullet = /^([-•*–—]|\d{1,2}[.)])\s+/.test(l);
      l = l.replace(/^([-•*–—]|\d{1,2}[.)])\s+/, '').replace(/^#+\s*/, '');
      const parts = l.split(/(?<=[.!?…])\s+(?=[«"„(\[]?[А-ЯЁA-Z0-9])/);
      parts.forEach(p => {
        const t = p.replace(dotRe, '.').trim();
        if (!t) return;
        const nWords = (t.match(WORD_RE) || []).length;
        const heading = nWords <= 7 && !/[.!?…:;,]$/.test(t) && parts.length === 1;
        out.push({ text: t, heading, bullet, nWords });
      });
    });
    return out;
  }

  /* ---------- Лучшая форма слова для отображения ---------- */
  function bestForm(map) {
    const agg = new Map();
    map.forEach((c, f) => {
      const low = f.toLowerCase();
      let e = agg.get(low);
      if (!e) agg.set(low, (e = { c: 0, v: new Map() }));
      e.c += c;
      e.v.set(f, (e.v.get(f) || 0) + c);
    });
    let best = null;
    agg.forEach((e, low) => {
      if (!best || e.c > best.c || (e.c === best.c && low.length < best.low.length)) best = { low, c: e.c, v: e.v };
    });
    if (!best) return '';
    if (best.v.has(best.low)) return best.low;
    let bv = '', bc = -1;
    best.v.forEach((c, f) => { if (c > bc) { bc = c; bv = f; } });
    return bv;
  }

  /* ---------- Анализ текста ---------- */
  function analyze(text, title) {
    const raw = splitSentences(text);
    const sents = raw.map((r, i) => {
      const toks = tokens(r.text);
      return { i, text: r.text, heading: r.heading, short: toks.length < 4, toks, content: toks.filter(isContent) };
    });
    const body = sents.filter(s => !s.heading && !s.short);
    const tf = new Map(), df = new Map(), forms = new Map();
    body.forEach(s => {
      const seen = new Set();
      s.content.forEach(t => {
        tf.set(t.s, (tf.get(t.s) || 0) + 1);
        if (!seen.has(t.s)) { seen.add(t.s); df.set(t.s, (df.get(t.s) || 0) + 1); }
        let f = forms.get(t.s);
        if (!f) forms.set(t.s, (f = new Map()));
        f.set(t.orig, (f.get(t.orig) || 0) + 1);
      });
    });
    const N = Math.max(1, body.length);
    const titleStems = tokens(title || '').filter(isContent).map(t => t.s);
    const inTitle = st => titleStems.some(ts => related(ts, st));
    const keywords = [];
    tf.forEach((f, st) => {
      const idf = Math.log(1 + N / df.get(st));
      const word = bestForm(forms.get(st));
      const lenBonus = Math.min(1.35, 0.75 + word.length / 14);
      const capsBonus = /^[A-ZА-ЯЁ0-9-]{2,}$/.test(word) ? 1.25 : 1;
      const generic = GENERIC.has(st) ? 0.35 : 1;
      const verb = looksLikeVerb(word.toLowerCase()) ? 0.5 : 1;
      const title = inTitle(st) ? 1.35 : 1;
      keywords.push({ stem: st, word, tf: f, parts: [st], score: Math.pow(f, 0.85) * (0.6 + idf) * lenBonus * capsBonus * generic * verb * title });
    });
    keywords.sort((a, b) => b.score - a.score);
    const kwScore = new Map(keywords.map(k => [k.stem, k.score]));

    // Устойчивые словосочетания из 2–3 слов: «долговременная потенциация», «ускорение свободного падения»
    const grams = new Map();
    const okTok = t => isContent(t) && !/^\d/.test(t.w) && !looksLikeVerb(t.w) && !GENERIC.has(t.s);
    body.forEach(s => {
      for (let k = 0; k < s.toks.length - 1; k++) {
        for (const len of [2, 3]) {
          const seq = s.toks.slice(k, k + len);
          if (seq.length < len || !seq.every(okTok)) continue;
          let adjacent = true;
          for (let j = 1; j < len; j++) if (!/^\s+$/.test(s.text.slice(seq[j - 1].end, seq[j].start))) adjacent = false;
          if (!adjacent) continue;
          const key = seq.map(t => t.s).join(' ');
          let e = grams.get(key);
          if (!e) grams.set(key, (e = { key, count: 0, forms: new Map(), parts: seq.map(t => t.s) }));
          e.count++;
          const f = s.text.slice(seq[0].start, seq[len - 1].end);
          e.forms.set(f, (e.forms.get(f) || 0) + 1);
        }
      }
    });
    const phrases = [...grams.values()].filter(e => e.count >= 2).map(e => ({
      stem: e.key, parts: e.parts, word: bestForm(e.forms), tf: e.count, isPhrase: true,
      score: e.parts.reduce((acc, p) => acc + (kwScore.get(p) || 0), 0) * (e.parts.length === 3 ? 0.5 : 0.62) * Math.min(1.5, 0.8 + e.count * 0.2)
    }));
    return { sents, body, keywords, phrases, kwScore, df, N, titleStems, inTitle };
  }

  function topKeywords(an, n) {
    const out = [];
    const takenParts = [];  // основы, уже вошедшие в словосочетания
    const takenUni = [];    // основы, уже взятые как отдельные слова
    const hit = (arr, st) => arr.some(x => related(x, st));
    const cands = [...an.phrases, ...an.keywords].sort((a, b) => b.score - a.score);
    for (const c of cands) {
      if (out.length >= n) break;
      if (c.isPhrase) {
        if (c.parts.some(p => hit(takenParts, p) || hit(takenUni, p))) continue;
        out.push(c);
        takenParts.push(...c.parts);
      } else {
        if (c.word.length < 3 || hit(takenUni, c.stem)) continue;
        if (hit(takenParts, c.stem)) {
          const ph = out.find(o => o.isPhrase && o.parts.some(p => related(p, c.stem)));
          if (ph && c.tf < ph.tf * 2 + 2) continue;
        }
        out.push(c);
        takenUni.push(c.stem);
      }
    }
    return out;
  }

  /* ---------- TextRank ---------- */
  function rankSentences(an) {
    const S = an.body;
    const n = S.length;
    if (!n) return [];
    const idf = st => Math.log(1 + n / (an.df.get(st) || 1));
    const vecs = S.map(s => {
      const v = new Map();
      s.content.forEach(t => v.set(t.s, (v.get(t.s) || 0) + 1));
      v.forEach((c, k) => v.set(k, c * idf(k)));
      return v;
    });
    const norms = vecs.map(v => Math.sqrt([...v.values()].reduce((a, x) => a + x * x, 0)) || 1);
    const W = S.map(() => new Float64Array(n));
    for (let i = 0; i < n; i++) {
      for (let j = i + 1; j < n; j++) {
        const [a, b] = vecs[i].size < vecs[j].size ? [vecs[i], vecs[j]] : [vecs[j], vecs[i]];
        let dot = 0;
        a.forEach((x, k) => { const y = b.get(k); if (y) dot += x * y; });
        W[i][j] = W[j][i] = dot / (norms[i] * norms[j]);
      }
    }
    const outSum = W.map(r => r.reduce((acc, x) => acc + x, 0) || 1);
    let pr = new Float64Array(n).fill(1 / n);
    for (let it = 0; it < 40; it++) {
      const nx = new Float64Array(n).fill(0.15 / n);
      for (let j = 0; j < n; j++) {
        const share = (0.85 * pr[j]) / outSum[j];
        for (let i = 0; i < n; i++) if (W[j][i]) nx[i] += share * W[j][i];
      }
      pr = nx;
    }
    const maxPr = Math.max(...pr) || 1;
    const kd = S.map(s => s.content.reduce((acc, t) => acc + (an.kwScore.get(t.s) || 0), 0) / Math.sqrt(s.content.length + 1));
    const maxKd = Math.max(...kd) || 1;
    return S.map((s, k) => {
      const words = s.toks.length;
      let score = 0.55 * (pr[k] / maxPr) + 0.35 * (kd[k] / maxKd) + 0.1 * (1 - k / n);
      if (words < 6) score -= 0.2;
      if (words > 45) score -= 0.1;
      return { s, score };
    });
  }

  /* ---------- Именительный падеж для «…называется X» (творительный → именительный) ---------- */
  function toNominative(phrase) {
    const clean = String(phrase).replace(/[.!?…]+$/, '').trim();
    const m = clean.match(/^([^()]+?)(\s*\(.+\))?$/);
    const main = m ? m[1].trim() : clean;
    const tail = m && m[2] ? m[2] : '';
    const words = main.split(/\s+/);
    if (words.length > 4) return clean;
    const ni = words.length - 1;
    const rules = [
      [/ией$/, 'ия', 'f'], [/ьей$/, 'ья', 'f'], [/ей$/, 'я', 'f'], [/ой$/, 'а', 'f'], [/ью$/, 'ь', 'f'],
      [/ием$/, 'ие', 'n'], [/ьем$/, 'ье', 'n'], [/ом$/, '', 'm'], [/ами$/, 'ы', 'p'], [/ями$/, 'и', 'p']
    ];
    let gender = 'm';
    for (const [re, rep, g] of rules) {
      if (re.test(words[ni].toLowerCase())) { words[ni] = words[ni].replace(re, rep); gender = g; break; }
    }
    for (let i = 0; i < ni; i++) {
      const w = words[i], lw = w.toLowerCase();
      if (/ыми$/.test(lw)) words[i] = w.slice(0, -3) + 'ые';
      else if (/ими$/.test(lw)) words[i] = w.slice(0, -3) + 'ие';
      else if (/ой$/.test(lw)) words[i] = w.slice(0, -2) + 'ая';
      else if (/ей$/.test(lw)) words[i] = w.slice(0, -2) + 'яя';
      else if (/ым$/.test(lw)) words[i] = w.slice(0, -2) + (gender === 'n' ? 'ое' : 'ый');
      else if (/им$/.test(lw)) words[i] = w.slice(0, -2) + (gender === 'n' ? 'ее' : 'ий');
    }
    return words.join(' ') + tail;
  }

  /* ---------- Определения ---------- */
  function cleanTerm(t) {
    return String(t)
      .replace(/^(итак|таким образом|следовательно|однако|также|кроме того|в частности|при этом|здесь|сегодня|сейчас|теперь|ныне|обычно|часто|иногда|в биологии|в физике|в химии|в информатике)[,\s]+/i, '')
      .replace(/^[«"„]+|[»"“]+$/g, '')
      .trim();
  }

  function findDefinitions(sents) {
    const out = [];
    const seen = new Set();
    sents.forEach(s => {
      const t = s.text.replace(/\s+/g, ' ').trim().replace(/[.!…]+$/, '');
      let m, term = null, def = null, q = null;
      if ((m = t.match(/^([^,;:—–]{2,70}?)\s+[—–]\s+(?:это\s+)?(.{8,})$/))) { term = m[1]; def = m[2]; }
      else if ((m = t.match(/^([^,;:()]{2,70}?)\s+-\s+это\s+(.{8,})$/))) { term = m[1]; def = m[2]; }
      else if ((m = t.match(/^Под\s+(.{2,60}?)\s+(?:понимают|понимается|подразумевают)\s+(.{8,})$/i))) { term = toNominative(m[1]); def = m[2]; }
      else if ((m = t.match(/^(.{10,}?)\s+(?:называется|называют|называются|именуется|именуют)\s+(.{2,70})$/i))) {
        term = toNominative(m[2]); def = m[1];
        q = `Как называется ${U.lowerFirst(def.trim())}?`;
      }
      else if ((m = t.match(/^([^,;:()]{2,50}?)\s+(?:представляет собой|является)\s+(.{8,})$/i))) { term = m[1]; def = m[2]; }
      if (!term) return;
      term = cleanTerm(term);
      if (!term || term.split(/\s+/).length > 6) return;
      // «Градиент вращает АТФ-синтазу — мотор…» — это не термин, а предложение с глаголом
      if (!q && tokens(term).some(t => looksLikeVerb(t.w))) return;
      const key = term.toLowerCase();
      if (seen.has(key)) return;
      seen.add(key);
      const short = term.replace(/\(.*?\)/g, '').trim().split(/\s+/).length <= 3 && !/^(цель|задача|вывод|основн|главн|результат|причин)/i.test(term);
      out.push({
        term: U.capFirst(term),
        def: U.ensurePeriod(U.capFirst(def.trim())),
        q: q || (short ? `Что такое «${U.lowerFirst(term)}»?` : `«${U.capFirst(term)}» — это…?`),
        sentIndex: s.i
      });
    });
    return out;
  }

  /* ---------- Клоуз-карточки ---------- */
  const BLANK = '＿＿＿＿';
  function cloze(sentence, an, phrases, avoid) {
    const toks = tokens(sentence);
    // 1) сначала устойчивые словосочетания
    for (const ph of phrases || []) {
      for (let k = 0; k < toks.length - 1; k++) {
        if (toks[k].s === ph.parts[0] && toks[k + 1].s === ph.parts[1] && !(avoid && ph.parts.some(p => avoid.has(p)))) {
          const a = toks[k], b = toks[k + 1];
          return { text: sentence.slice(0, a.start) + BLANK + sentence.slice(b.end), answer: sentence.slice(a.start, b.end), stem: ph.stem };
        }
      }
    }
    // 2) затем самое «весомое» слово
    let best = null;
    toks.filter(isContent).filter(t => !/^\d/.test(t.w) && t.orig.length >= 4).forEach(t => {
      const sc = (an.kwScore.get(t.s) || 0) * (avoid && avoid.has(t.s) ? 0.25 : 1);
      if (!best || sc > best.sc) best = { t, sc };
    });
    if (!best || best.sc <= 0) return null;
    const t = best.t;
    return { text: sentence.slice(0, t.start) + BLANK + sentence.slice(t.end), answer: t.orig, stem: t.s };
  }

  const NUM_RE = /\d+(?:[.,]\d+)?(?:\s?[–—-]\s?\d+(?:[.,]\d+)?)?(?:\s?(?:%|°C|°|мс|Гц|кГц|мг|кг|м\/с²|м\/с|см|мм|нм|лк|ч|мин|с|м|г)(?![А-Яа-яЁёA-Za-z]))?/;
  function numCloze(sentence) {
    const m = sentence.match(NUM_RE);
    if (!m) return null;
    return { text: sentence.slice(0, m.index) + BLANK + sentence.slice(m.index + m[0].length), answer: m[0].trim() };
  }

  /* ---------- Подсветка ---------- */
  function highlight(text, classify) {
    const toks = tokens(text);
    let out = '', last = 0;
    toks.forEach((t, idx) => {
      const cls = classify(t, idx, toks);
      if (!cls) return;
      out += U.escape(text.slice(last, t.start)) + `<mark class="${cls}">` + U.escape(text.slice(t.start, t.end)) + '</mark>';
      last = t.end;
    });
    return out + U.escape(text.slice(last));
  }

  /* ---------- Читаемость (Флеш для русского, Оборнева 2006) ---------- */
  const syllables = w => (w.match(/[аеёиоуыэюяaeiouy]/gi) || []).length;
  function readability(text) {
    const sents = splitSentences(text).filter(s => s.nWords > 0);
    const words = (String(text || '').match(WORD_RE) || []).filter(w => /[A-Za-zА-Яа-яЁё]/.test(w));
    if (!words.length) return { fre: 0, asl: 0, asw: 0, longShare: 0, words: 0, sentences: 0 };
    const syl = words.reduce((s, w) => s + Math.max(1, syllables(w)), 0);
    const asl = words.length / Math.max(1, sents.length);
    const asw = syl / words.length;
    return {
      fre: 206.835 - 1.3 * asl - 60.1 * asw,
      asl, asw,
      longShare: words.filter(w => syllables(w) >= 5).length / words.length,
      words: words.length,
      sentences: sents.length
    };
  }

  /* ---------- Smart-конспект ---------- */
  function summarize(text, title) {
    const an = analyze(text, title);
    if (!an.body.length) return null;
    const ranked = rankSentences(an);
    const defs = findDefinitions(an.body);
    const defIdx = new Set(defs.map(d => d.sentIndex));
    // Насколько термин определения совпадает с темой из заголовка («Память — это…» в лекции о памяти)
    const subject = new Map(defs.map(d => {
      const ts = tokens(d.term).filter(isContent);
      return [d.sentIndex, ts.length ? ts.filter(t => an.inTitle(t.s)).length / ts.length : 0];
    }));
    const n = an.body.length;
    ranked.forEach((r, pos) => {
      if (defIdx.has(r.s.i)) r.score += 0.12;
      const titleHits = an.titleStems.length ? r.s.content.filter(t => an.inTitle(t.s)).length / an.titleStems.length : 0;
      r.score += 0.15 * Math.min(1, titleHits);
      // «Суть» — ближе к началу, определение главного предмета, без сырых чисел
      r.tldrScore = r.score + 0.4 * (1 - pos / n) + (defIdx.has(r.s.i) ? 0.1 : 0) + 0.2 * (subject.get(r.s.i) || 0) - (/\d/.test(r.s.text) ? 0.2 : 0);
    });
    const k = U.clamp(Math.round(n * 0.32), Math.min(3, n), 8);
    const byScore = [...ranked].sort((a, b) => b.score - a.score);
    const tldrR = [...ranked].sort((a, b) => b.tldrScore - a.tldrScore)[0];
    const chosen = byScore.filter(r => r !== tldrR).slice(0, k).sort((a, b) => a.s.i - b.s.i);
    const chosenIdx = new Set(chosen.map(r => r.s.i).concat([tldrR.s.i]));
    const facts = ranked
      .filter(r => /\d/.test(r.s.text) && !defIdx.has(r.s.i) && !chosenIdx.has(r.s.i))
      .sort((a, b) => b.score - a.score).slice(0, 4)
      .sort((a, b) => a.s.i - b.s.i).map(r => r.s.text);
    const kws = topKeywords(an, 14).filter(k => k.isPhrase || !looksLikeAdj(k.word)).slice(0, 8);
    const words = tokens(text).length;
    const sumWords = tokens([tldrR.s.text].concat(chosen.map(r => r.s.text)).join(' ')).length;
    return {
      title: title || 'Без названия',
      tldr: tldrR.s.text,
      bullets: chosen.map(r => r.s.text),
      keywords: kws.map(x => x.word),
      definitions: defs.map(d => ({ term: d.term, def: d.def, q: d.q })),
      facts,
      headings: an.sents.filter(s => s.heading).map(s => s.text),
      stats: { words, sentences: an.sents.length, summaryWords: sumWords, ratio: words ? sumWords / words : 0, readMin: words / 180, savedMin: Math.max(0, (words - sumWords) / 180) },
      engine: 'local'
    };
  }

  /* ---------- Граф понятий для Mind Map ---------- */
  function conceptGraph(text, nBranches = 5, nLeaves = 3, title) {
    const an = analyze(text, title);
    const kws = topKeywords(an, 34).filter(k => k.isPhrase || (k.tf >= 2 && !looksLikeVerb(k.word.toLowerCase()) && !looksLikeAdj(k.word) && !GENERIC.has(k.stem) && k.word.length >= 4));
    const occ = new Map(kws.map(k => [k.stem, new Set()]));
    an.body.forEach(s => {
      const stems = new Set(s.content.map(t => t.s));
      kws.forEach(k => { if (k.parts.every(p => stems.has(p))) occ.get(k.stem).add(s.i); });
    });
    const firstSent = st => { const set = occ.get(st); const s = an.body.find(x => set && set.has(x.i)); return s ? s.text : ''; };
    const branches = kws.slice(0, nBranches);
    const used = new Set(branches.map(b => b.stem));
    return branches.map(b => {
      const cands = kws.filter(k => !used.has(k.stem)).map(k => {
        let co = 0;
        occ.get(k.stem).forEach(i => { if (occ.get(b.stem).has(i)) co++; });
        return { k, co };
      }).filter(x => x.co > 0).sort((x, y) => y.co - x.co || y.k.score - x.k.score).slice(0, nLeaves);
      cands.forEach(c => used.add(c.k.stem));
      return { title: U.capFirst(b.word), note: firstSent(b.stem), children: cands.map(c => ({ title: U.capFirst(c.k.word), note: firstSent(c.k.stem) })) };
    });
  }

  NF.nlp = { STOP, stem, tokens, isContent, looksLikeVerb, related, splitSentences, analyze, topKeywords, rankSentences, summarize, findDefinitions, toNominative, cloze, numCloze, highlight, readability, syllables, conceptGraph, BLANK };
})(window.NF);
