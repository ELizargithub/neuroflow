/* ==========================================================================
   NeuroFlow · modules/recovery.js  (Модуль 07, часть 1)
   Станция био-восстановления:
   • «Физиологический вздох» 60 с — анимированная сфера (вдох 4 + 1 с, выдох 7 с)
     и звуковой гид «прибой» на Web Audio;
   • Циркадный UI-Хамелеон: утро 480 нм / изумрудный день / янтарный Bio-Night / авто;
   • протоколы дня с уровнем доказательности; экспорт/импорт данных.
   ========================================================================== */
(function (NF) {
  'use strict';

  const U = NF.utils;
  const S = () => NF.store.s;

  /* ===================================================================
     Физиологический вздох
     =================================================================== */
  const PHASES = [
    { id: 'in1', dur: 4, from: 0.55, to: 0.88, cue: 'Вдох носом', sub: 'медленно и глубоко — 4 секунды', ease: U.easeInOutSine },
    { id: 'in2', dur: 1, from: 0.88, to: 1.0, cue: 'Ещё вдох!', sub: 'короткий «добор» — расправить альвеолы', ease: U.easeOutQuad },
    { id: 'out', dur: 7, from: 1.0, to: 0.55, cue: 'Выдох ртом', sub: 'длинный и медленный — 7 секунд', ease: U.easeInOutSine }
  ];
  const CYCLE = 12, TOTAL = 60;
  const br = { running: false, t0: 0, raf: 0, phase: null, sound: null };

  function startSound() {
    if (!U.byId('br-sound').checked) return;
    const ctx = NF.audio.ctx();
    if (!ctx) return;
    const src = ctx.createBufferSource();
    src.buffer = NF.audio.noiseBuffer('brown');
    src.loop = true;
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 320;
    lp.Q.value = 0.7;
    const g = ctx.createGain();
    g.gain.value = 0;
    src.connect(lp).connect(g).connect(ctx.destination);
    src.start();
    br.sound = { src, lp, g, ctx };
  }
  function soundFollow(level) {
    if (!br.sound) return;
    const t = br.sound.ctx.currentTime;
    br.sound.g.gain.setTargetAtTime(0.04 + level * 0.34, t, 0.12);
    br.sound.lp.frequency.setTargetAtTime(280 + level * 1400, t, 0.12);
  }
  function stopSound() {
    if (!br.sound) return;
    const { src, g, ctx } = br.sound;
    br.sound = null;
    g.gain.setTargetAtTime(0, ctx.currentTime, 0.3);
    setTimeout(() => { try { src.stop(); } catch (e) { /* уже остановлен */ } }, 1500);
  }

  function frame(now) {
    if (!br.running) return;
    const el = (now - br.t0) / 1000;
    if (el >= TOTAL) { complete(); return; }
    const tc = el % CYCLE;
    let acc = 0, ph = PHASES[0], p = 0;
    for (const x of PHASES) {
      if (tc < acc + x.dur) { ph = x; p = (tc - acc) / x.dur; break; }
      acc += x.dur;
    }
    const s = ph.from + (ph.to - ph.from) * ph.ease(p);
    U.byId('br-sphere').style.setProperty('--s', s.toFixed(4));
    U.setRing(U.byId('br-ring'), el / TOTAL);
    if (ph.id !== br.phase) {
      br.phase = ph.id;
      U.setText('br-cue', ph.cue);
      U.setText('br-sub', ph.sub);
      if (navigator.vibrate) navigator.vibrate(ph.id === 'in2' ? 40 : 15);
    }
    U.setText('br-time', Math.ceil(TOTAL - el) + ' с');
    U.setText('br-cycle', `цикл ${Math.min(5, Math.floor(el / CYCLE) + 1)} / 5`);
    soundFollow((s - 0.55) / 0.45);
    br.raf = requestAnimationFrame(frame);
  }

  function startBreath() {
    if (br.running) { stopBreath(true); return; }
    br.running = true;
    br.phase = null;
    br.t0 = performance.now();
    startSound();
    U.byId('br-start').innerHTML = U.icon('x') + '<span>Остановить</span>';
    br.raf = requestAnimationFrame(frame);
  }
  function stopBreath(manual) {
    br.running = false;
    cancelAnimationFrame(br.raf);
    stopSound();
    U.byId('br-start').innerHTML = U.icon('play') + '<span>Начать</span>';
    U.byId('br-sphere').style.setProperty('--s', '0.55');
    U.setRing(U.byId('br-ring'), 0);
    U.setText('br-time', '60 с');
    if (manual) {
      U.setText('br-cue', 'Готовы?');
      U.setText('br-sub', 'двойной вдох 4+1 с · выдох 7 с');
      U.setText('br-cycle', 'цикл 0 / 5');
    }
  }
  function complete() {
    stopBreath(false);
    const g = S().game;
    g.breathSessions = (g.breathSessions || 0) + 1;
    g.protocols.sigh = true;
    NF.store.save();
    NF.store.logActivity('breath', 1);
    if (g.breathSessions >= 5) NF.game.unlock('breath5');
    U.setText('br-cue', 'Отлично!');
    U.setText('br-sub', 'повторяйте при стрессе и на спаде энергии');
    U.setText('br-cycle', 'цикл 5 / 5');
    U.toast('Длинный выдох включил парасимпатический «тормоз». Отметьте, как вы себя чувствуете теперь, — это поможет понять, что работает именно для вас.', { title: '🌬️ Сессия завершена', type: 'good' });
    renderProtocols();
  }

  /* ===================================================================
     Циркадный UI-Хамелеон
     =================================================================== */
  const MODES = {
    dawn: { name: '🌅 Утро · 480 нм', band: [455, 500], desc: 'Голубой спектр около 480 нм — область максимальной чувствительности меланопсина в светочувствительных ганглиозных клетках сетчатки (ipRGC; по CIE S 026 пик меланопической эффективности ≈ 490 нм с учётом хрусталика). Такой свет подавляет мелатонин и через супрахиазматическое ядро поддерживает утреннюю бодрость. Палитра UI — лишь напоминание: главный стимул — реальный дневной свет (1 000–10 000 лк).' },
    day: { name: '🌿 День · изумрудный', band: [495, 570], desc: 'Нейтральный изумрудный режим для дневной работы: середина видимого спектра, высокая контрастность и умеренная доля синего канала — комфортно для долгого чтения.' },
    night: { name: '🌙 Bio-Night · янтарный', band: [590, 650], desc: 'Янтарная палитра с практически выключенным синим каналом. Вечером свет короче 500 нм сильнее всего подавляет мелатонин, тёплые оттенки бережнее к циркадным часам. Дополнительно снизьте яркость экрана и комнатного света.' }
  };

  function resolveAuto() {
    const m = NF.bio.model;
    if (!m) return 'day';
    const t = NF.bio.nowOnTimeline();
    if (t < m.wake + 4) return 'dawn';
    if (t >= m.dlmo - 1) return 'night';
    return 'day';
  }

  function applyTheme(force) {
    const mode = S().theme.mode;
    const resolved = mode === 'auto' ? resolveAuto() : mode;
    const html = document.documentElement;
    if (force || html.dataset.theme !== resolved) {
      html.classList.add('theme-anim');
      html.dataset.theme = resolved;
      setTimeout(() => html.classList.remove('theme-anim'), 1000);
      S().theme.resolved = resolved;
      NF.store.save();
      const meta = document.querySelector('meta[name="theme-color"]');
      if (meta) meta.setAttribute('content', `rgb(${U.rgbVar('bg0').join(',')})`);
      NF.bus.emit('theme:changed', resolved);
    }
    renderCircadian();
  }

  function setMode(mode) {
    S().theme.mode = mode;
    NF.store.save();
    applyTheme(false);
    if (mode !== 'auto') U.toast(MODES[mode].name, { title: 'Цветовая температура', icon: mode === 'night' ? '🌙' : mode === 'dawn' ? '🌅' : '🌿', timeout: 2500 });
    else U.toast(`Сейчас по биоритму: ${MODES[resolveAuto()].name}`, { title: 'Авто-режим', icon: '🤖', timeout: 2500 });
  }

  function blueShare() {
    const lin = c => Math.pow(c / 255, 2.2);
    let b = 0, all = 0;
    [['ink', 0.5], ['accent', 0.3], ['bg0', 0.2]].forEach(([n, w]) => {
      const [r, g, bb] = U.rgbVar(n).map(lin);
      b += bb * w;
      all += (r + g + bb) * w;
    });
    return all ? b / all : 0;
  }

  function spectrumSVG(mode) {
    const W = 600, H = 132, top = 18, bh = 70;
    const x = nm => ((nm - 380) / (750 - 380)) * W;
    const stops = [[380, '#61007d'], [420, '#6a00ff'], [450, '#0046ff'], [480, '#00a8ff'], [500, '#00ff92'], [530, '#5eff00'], [570, '#e1ff00'], [590, '#ffbe00'], [620, '#ff6300'], [650, '#ff0000'], [700, '#c00000'], [750, '#6b0000']];
    let curve = '';
    for (let nm = 380; nm <= 750; nm += 5) {
      const gv = Math.exp(-Math.pow(nm - 480, 2) / (2 * 38 * 38));
      curve += `${nm === 380 ? 'M' : 'L'}${x(nm).toFixed(1)},${(top + bh - gv * (bh - 6)).toFixed(1)} `;
    }
    const band = MODES[mode].band;
    const ink = U.color('ink', 0.95), muted = U.color('muted', 0.9);
    const dim = mode === 'night' ? 0.4 : 0.9;
    return `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Видимый спектр и кривая чувствительности меланопсина">
      <defs><linearGradient id="spec-g" x1="0" x2="1">${stops.map(([nm, c]) => `<stop offset="${((nm - 380) / 370).toFixed(3)}" stop-color="${c}"/>`).join('')}</linearGradient></defs>
      <rect x="0" y="${top}" width="${W}" height="${bh}" rx="10" fill="url(#spec-g)" opacity="${dim}"/>
      <rect x="${x(band[0]).toFixed(1)}" y="${top - 6}" width="${(x(band[1]) - x(band[0])).toFixed(1)}" height="${bh + 12}" rx="8" fill="none" stroke="${ink}" stroke-width="2.5" stroke-dasharray="6 4"/>
      <path d="${curve}" fill="none" stroke="${ink}" stroke-width="2.2" stroke-linejoin="round"/>
      <text x="${(x(480) + 6).toFixed(1)}" y="${top + 12}" fill="${ink}" font-size="11" font-weight="700" font-family="Inter, sans-serif">меланопсин λmax ≈ 480 нм</text>
      ${[400, 450, 500, 550, 600, 650, 700].map(nm => `<text x="${x(nm).toFixed(1)}" y="${top + bh + 20}" text-anchor="middle" fill="${muted}" font-size="11" font-family="JetBrains Mono, monospace">${nm}</text>`).join('')}
      <text x="${W}" y="${top + bh + 36}" text-anchor="end" fill="${muted}" font-size="10" font-family="Inter, sans-serif">длина волны, нм · пунктир — активная полоса режима</text>
    </svg>`;
  }

  function renderCircadian() {
    const mode = S().theme.mode;
    const resolved = mode === 'auto' ? resolveAuto() : mode;
    U.$$('#circ-modes [data-mode]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.mode === mode)));
    U.$$('#side-theme [data-mode]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.mode === mode)));
    U.setText('circ-current', (mode === 'auto' ? 'Авто → ' : '') + MODES[resolved].name);
    const sp = U.byId('circ-spectrum');
    if (sp) sp.innerHTML = spectrumSVG(resolved);
    const share = blueShare();
    U.setText('circ-blue', Math.round(share * 100) + '%');
    const bar = U.byId('circ-blue-bar');
    if (bar) bar.style.width = Math.min(100, share * 200) + '%';
    U.setText('circ-desc', MODES[resolved].desc);
    const m = NF.bio.model;
    if (m) {
      U.byId('circ-auto-info').innerHTML = `🌅 ${U.fmtClock(m.wake)}–${U.fmtClock(m.wake + 4)} · 🌿 ${U.fmtClock(m.wake + 4)}–${U.fmtClock(m.dlmo - 1)} · 🌙 с ${U.fmtClock(m.dlmo - 1)} (за 3 ч до сна в ${U.fmtClock(m.bed)})`;
    }
  }

  /* ===================================================================
     Протоколы дня
     =================================================================== */
  function renderProtocols() {
    const done = S().game.protocols || {};
    U.byId('proto-list').innerHTML = NF.content.PROTOCOLS.map(p => `
      <div class="proto-item ${done[p.id] ? 'on' : ''}" data-proto="${p.id}" role="checkbox" aria-checked="${!!done[p.id]}" tabindex="0">
        <div class="box">${U.icon('check')}</div>
        <div class="min-w-0"><div class="font-semibold text-sm"><span class="emo">${p.icon}</span> ${U.escape(p.title)}</div><div class="text-xs text-muted mt-0.5 leading-relaxed">${U.escape(p.desc)}</div></div>
        <span class="ev ev-${p.ev}" title="Уровень доказательности">${p.ev}</span>
      </div>`).join('');
    const n = NF.content.PROTOCOLS.filter(p => done[p.id]).length;
    U.setText('proto-count', `${n} / ${NF.content.PROTOCOLS.length}`);
  }
  function toggleProtocol(id) {
    const g = S().game;
    g.protocols = g.protocols || {};
    g.protocols[id] = !g.protocols[id];
    NF.store.save();
    renderProtocols();
  }

  /* ===================================================================
     Данные
     =================================================================== */
  function initData() {
    // При включённом шифровании копия тоже зашифрована: её открывает пароль, действовавший при создании, или ключ восстановления
    U.byId('data-export').addEventListener('click', async () => {
      try {
        const text = await NF.store.exportBackup();
        U.download(`neuroflow-backup-${U.todayKey()}.json`, text, 'application/json;charset=utf-8');
        U.toast(NF.store.isEncrypted()
          ? 'Зашифрованная копия сохранена. Открыть её можно нынешним паролем или ключом восстановления. Аудио дневника в неё не входит.'
          : 'Резервная копия сохранена. Она не зашифрована, храните её в надёжном месте. Аудио дневника в неё не входит.', { type: 'good', icon: '💾', timeout: 8000 });
      } catch (err) { U.toast('Не удалось создать копию: ' + err.message, { type: 'bad' }); }
    });
    U.byId('data-import').addEventListener('change', e => {
      const f = e.target.files[0];
      e.target.value = '';
      if (!f) return;
      const fr = new FileReader();
      fr.onload = async () => {
        try {
          if (!(await NF.privacy.importBackup(JSON.parse(String(fr.result))))) return;
          U.toast('Данные импортированы — перезагружаю интерфейс…', { type: 'good' });
          setTimeout(() => location.reload(), 900);
        } catch (err) { U.toast('Не удалось импортировать: ' + err.message, { type: 'bad' }); }
      };
      fr.readAsText(f, 'utf-8');
    });
    U.byId('data-reset').addEventListener('click', () => {
      if (!window.confirm('Удалить все данные NeuroFlow в этом браузере (сон и отметки самочувствия, карточки, привычки, записи и аудио дневника, достижения, настройки, а также пароль шифрования)? Действие необратимо.')) return;
      NF.store.reset();
      const done = () => location.reload();
      if (NF.idb) NF.idb.clear().then(done, done); else done();
    });
    U.byId('data-sync-save').addEventListener('click', async () => {
      try {
        await NF.api.post('state', JSON.parse(await NF.store.exportBackup()), 15000);
        U.toast(NF.store.isEncrypted() ? 'Зашифрованная копия сохранена в backend/data/state.json.' : 'Состояние сохранено в backend/data/state.json (без шифрования).', { type: 'good', icon: '🗄️' });
      } catch (err) { U.toast('Бэкенд не ответил: ' + err.message, { type: 'bad' }); }
    });
    U.byId('data-sync-load').addEventListener('click', async () => {
      let r;
      try { r = await NF.api.get('state'); }
      catch (err) { U.toast('Бэкенд не ответил: ' + err.message, { type: 'bad' }); return; }
      if (!r || !r.state) { U.toast('На диске ещё нет сохранённого состояния.', { type: 'warn' }); return; }
      try {
        if (!(await NF.privacy.importBackup(r.state))) return;
        U.toast('Состояние загружено с диска — перезагружаю…', { type: 'good' });
        setTimeout(() => location.reload(), 900);
      } catch (err) { U.toast('Не удалось загрузить: ' + err.message, { type: 'bad' }); }
    });
    NF.bus.on('api:status', a => {
      U.byId('data-sync-save').classList.toggle('hidden', !a.online);
      U.byId('data-sync-load').classList.toggle('hidden', !a.online);
    });
  }

  const recovery = {
    applyTheme, setMode, resolveAuto, startBreath,

    init() {
      U.setRing(U.byId('br-ring'), 0);
      U.byId('br-start').addEventListener('click', startBreath);
      U.byId('circ-modes').addEventListener('click', e => { const b = e.target.closest('[data-mode]'); if (b) setMode(b.dataset.mode); });
      U.byId('side-theme').addEventListener('click', e => { const b = e.target.closest('[data-mode]'); if (b) setMode(b.dataset.mode); });
      U.byId('proto-list').addEventListener('click', e => { const it = e.target.closest('[data-proto]'); if (it) toggleProtocol(it.dataset.proto); });
      U.byId('proto-list').addEventListener('keydown', e => {
        const it = e.target.closest('[data-proto]');
        if (it && (e.key === ' ' || e.key === 'Enter')) { e.preventDefault(); toggleProtocol(it.dataset.proto); }
      });
      initData();
      NF.bus.on('tick:minute', () => applyTheme(false));
      NF.bus.on('bio:updated', () => { if (S().theme.mode === 'auto') applyTheme(false); else renderCircadian(); });
      applyTheme(true);
      renderProtocols();
    },

    onShow() { renderCircadian(); renderProtocols(); }
  };

  NF.recovery = recovery;
})(window.NF);
