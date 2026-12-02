/* ==========================================================================
   NeuroFlow · app.js
   Точка входа: инициализация модулей, навигация между видами, HUD,
   часы и минутный «тик», горячие клавиши, фоновая нейросеть на Canvas.
   ========================================================================== */
(function (NF) {
  'use strict';

  const U = NF.utils;
  // Порядок важен для Alt+1…9 и Alt+0, поэтому новые виды добавляем в конец
  const VIEWS = ['dashboard', 'bio', 'telemetry', 'focus', 'notebook', 'feynman', 'mindmap', 'recovery', 'habits', 'journal', 'games', 'today', 'month'];
  // Какие модули «оживают» при показе вида
  const HOOKS = {
    dashboard: ['dashboard'], bio: ['bio'], telemetry: ['telemetry'], focus: ['focus', 'audio'],
    notebook: ['notebook'], feynman: ['feynman'], mindmap: ['mindmap'], recovery: ['recovery', 'game', 'privacy'],
    habits: ['habits'], journal: ['journal'], games: ['games'], today: ['today'], month: ['month']
  };
  const INIT_ORDER = ['bio', 'game', 'telemetry', 'audio', 'focus', 'notebook', 'feynman', 'mindmap', 'recovery', 'habits', 'journal', 'games', 'privacy', 'month', 'today', 'dashboard'];
  // Вкладки нижней панели на телефоне; остальные разделы — в листе «Ещё»
  const TABS = ['today', 'month', 'games', 'journal'];
  const PHONE = '(max-width: 1023.98px)';

  const app = { current: null, VIEWS };

  app.go = function (view, opts = {}) {
    if (!VIEWS.includes(view)) view = 'dashboard';
    U.$$('.view').forEach(v => v.classList.toggle('hidden', v.dataset.view !== view));
    U.$$('[data-nav]').forEach(b => {
      const on = b.dataset.nav === view;
      if (b.matches('.nav-btn, .tab-btn, .more-item')) {
        b.classList.toggle('active', on);
        if (on) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
      }
    });
    const more = U.byId('tab-more');
    if (more) more.classList.toggle('active', !TABS.includes(view));
    const changed = app.current !== view;
    app.current = view;
    NF.store.s.meta.lastView = view;
    NF.store.save();
    if (!opts.noHash && location.hash.slice(1) !== view) history.replaceState(null, '', '#' + view);
    if (changed) window.scrollTo({ top: 0, behavior: opts.smooth === false ? 'auto' : 'smooth' });
    (HOOKS[view] || []).forEach(k => {
      try { if (NF[k] && NF[k].onShow) NF[k].onShow(); } catch (e) { console.error(`[NeuroFlow] onShow ${k}`, e); }
    });
    NF.bus.emit('view:changed', view);
  };

  /* ---------- HUD ---------- */
  function renderHUD() {
    const e = NF.bio.energyNow();
    U.setText('hud-energy', e == null ? 'zZ' : Math.round(e));
    U.setText('hud-phase', NF.bio.phaseNow().name);
  }

  let lastMinute = -1;
  function tickClock() {
    const d = new Date();
    U.setText('hud-clock', U.pad(d.getHours()) + ':' + U.pad(d.getMinutes()));
    if (d.getMinutes() !== lastMinute) {
      const first = lastMinute === -1;
      lastMinute = d.getMinutes();
      if (!first) {
        if (NF.store.rollover()) {
          U.toast('Новый день: дневные счётчики и протоколы обнулены, кофеин и дневной сон — с чистого листа.', { title: '🌅 Новые сутки', icon: '🌅' });
          NF.bus.emit('day:changed');
        }
        NF.bus.emit('tick:minute');
      }
    }
  }

  function renderBackend(a) {
    const dot = U.byId('side-backend-dot');
    const txt = U.byId('side-backend');
    if (a.online) {
      dot.style.background = a.ai ? 'rgb(var(--nf-accent))' : 'rgb(var(--nf-good))';
      txt.textContent = a.ai ? `Python-бэкенд · Claude (${a.model})` : 'Python-бэкенд онлайн · без ИИ-ключа';
    } else {
      dot.style.background = 'rgb(var(--nf-muted))';
      txt.textContent = location.protocol === 'file:' ? 'Автономный режим (файл)' : 'Автономный режим (браузер)';
    }
  }

  /* ---------- Другая вкладка ---------- */
  // store.js уже подхватил чужие данные, но экраны этой вкладки нарисованы по старым.
  // Сами не перезагружаем: здесь может идти фокус-сессия или запись дневника.
  let externalPending = false, externalWarnedAt = 0;
  function warnExternal() {
    if (!externalPending || document.hidden || Date.now() - externalWarnedAt < 60000) return;
    externalPending = false;
    externalWarnedAt = Date.now();
    U.toast('В другой вкладке изменились данные. Они уже здесь и не потеряются, но экран нарисован по старым — обновите страницу.', {
      title: 'NeuroFlow открыт в двух вкладках', icon: '🔄', timeout: 15000,
      action: { label: 'Обновить', onClick: () => location.reload() }
    });
  }

  /* ---------- Телефон: нижняя панель и лист «Ещё» ---------- */
  function initTabbar() {
    const sheet = U.byId('more-sheet'), more = U.byId('tab-more');
    if (!sheet || !more) return;
    const open = on => {
      sheet.classList.toggle('hidden', !on);
      more.setAttribute('aria-expanded', String(on));
      if (on) { const f = sheet.querySelector('.more-item'); if (f) f.focus({ preventScroll: true }); }
    };
    more.addEventListener('click', () => open(sheet.classList.contains('hidden')));
    sheet.addEventListener('click', e => { if (e.target.closest('[data-more-close]')) open(false); });
    document.addEventListener('keydown', e => { if (e.key === 'Escape' && !sheet.classList.contains('hidden')) open(false); });
    NF.bus.on('view:changed', () => open(false));
  }

  // Цвет строки состояния и шапки браузера на телефоне — по фону текущей темы
  function syncThemeColor() {
    const meta = U.$('meta[name="theme-color"]');
    const v = getComputedStyle(document.documentElement).getPropertyValue('--nf-bg0').trim();
    if (meta && v) meta.setAttribute('content', `rgb(${v.split(/\s+/).join(', ')})`);
  }

  /* ---------- Фоновая «нейросеть» ---------- */
  function initBackground() {
    const cv = U.byId('neural-bg');
    if (!cv || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const ctx = cv.getContext('2d');
    let W = 0, H = 0, pts = [], color = U.rgbVar('accent');
    const resize = () => {
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      W = window.innerWidth; H = window.innerHeight;
      cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr);
      cv.style.width = W + 'px'; cv.style.height = H + 'px';
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      const n = Math.min(70, Math.round((W * H) / 22000));
      pts = Array.from({ length: n }, () => ({ x: Math.random() * W, y: Math.random() * H, vx: (Math.random() - 0.5) * 0.25, vy: (Math.random() - 0.5) * 0.25, r: 1 + Math.random() * 1.6, ph: Math.random() * 6.28 }));
    };
    resize();
    window.addEventListener('resize', U.debounce(resize, 200));
    NF.bus.on('theme:changed', () => { color = U.rgbVar('accent'); });
    let last = 0;
    const frame = t => {
      requestAnimationFrame(frame);
      if (document.hidden || document.body.classList.contains('blackout-on') || t - last < 33) return;
      last = t;
      ctx.clearRect(0, 0, W, H);
      const [r, g, b] = color;
      pts.forEach(p => {
        p.x += p.vx; p.y += p.vy;
        if (p.x < 0 || p.x > W) p.vx *= -1;
        if (p.y < 0 || p.y > H) p.vy *= -1;
      });
      ctx.lineWidth = 0.8;
      for (let i = 0; i < pts.length; i++) {
        for (let j = i + 1; j < pts.length; j++) {
          const a = pts[i], c = pts[j];
          const dx = a.x - c.x, dy = a.y - c.y, d2 = dx * dx + dy * dy;
          if (d2 < 19600) {
            ctx.strokeStyle = `rgba(${r},${g},${b},${((1 - Math.sqrt(d2) / 140) * 0.32).toFixed(3)})`;
            ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(c.x, c.y); ctx.stroke();
          }
        }
      }
      pts.forEach(p => {
        const pulse = 0.6 + 0.4 * Math.sin(t / 900 + p.ph);
        ctx.fillStyle = `rgba(${r},${g},${b},${(0.45 * pulse + 0.2).toFixed(3)})`;
        ctx.beginPath(); ctx.arc(p.x, p.y, p.r * (0.8 + pulse * 0.4), 0, Math.PI * 2); ctx.fill();
      });
    };
    requestAnimationFrame(frame);
  }

  /* ---------- Старт ---------- */
  function boot() {
    if ('scrollRestoration' in history) history.scrollRestoration = 'manual';
    if (U.hasChart()) {
      Chart.defaults.font.family = "'Inter', system-ui, sans-serif";
      Chart.defaults.font.size = 11;
      Chart.defaults.color = U.color('muted');
    }
    NF.store.rollover();
    INIT_ORDER.forEach(k => {
      try { if (NF[k] && NF[k].init) NF[k].init(); }
      catch (e) { console.error(`[NeuroFlow] модуль «${k}» не инициализирован`, e); }
    });

    document.addEventListener('click', e => {
      const b = e.target.closest('[data-nav]');
      if (!b) return;
      e.preventDefault();
      app.go(b.dataset.nav);
    });
    window.addEventListener('hashchange', () => {
      const v = location.hash.slice(1);
      if (VIEWS.includes(v) && v !== app.current) app.go(v, { noHash: true });
    });
    document.addEventListener('keydown', e => {
      if (NF.privacy && NF.privacy.isLocked()) return;   // под замком горячие клавиши не работают
      if (e.altKey && !e.ctrlKey && !e.metaKey) {
        // e.code — физическая клавиша, а не символ: на Mac Option+1 печатает «¡», а B в русской раскладке — «и»
        const digit = /^Digit(\d)$/.exec(e.code);
        if (digit) {
          const n = +digit[1];
          e.preventDefault();
          app.go(VIEWS[n === 0 ? 9 : n - 1]);   // Alt+1 — пульт … Alt+9 — привычки, Alt+0 — дневник
          return;
        }
        if (e.code === 'KeyB') { e.preventDefault(); NF.focus.toggleBlackout(); }
        if (e.code === 'KeyG') { e.preventDefault(); app.go('games'); }
        if (e.code === 'KeyT') { e.preventDefault(); app.go('today'); }
        if (e.code === 'KeyM') { e.preventDefault(); app.go('month'); }
        if (e.code === 'KeyL' && NF.store.isEncrypted()) { e.preventDefault(); NF.privacy.lockNow(); }
      }
    });

    NF.bus.on('bio:updated', renderHUD);
    NF.bus.on('api:status', renderBackend);
    NF.bus.on('store:external', () => { externalPending = true; warnExternal(); });
    document.addEventListener('visibilitychange', warnExternal);
    NF.bus.on('theme:changed', syncThemeColor);
    renderHUD();
    tickClock();
    setInterval(tickClock, 1000);
    initBackground();
    initTabbar();
    syncThemeColor();

    // На телефоне приложение открывается на «Сегодня», на компьютере — там, где вы остановились
    const fromHash = location.hash.slice(1);
    const start = VIEWS.includes(fromHash) ? fromHash
      : window.matchMedia(PHONE).matches ? 'today' : NF.store.s.meta.lastView || 'dashboard';
    app.go(start, { noHash: !VIEWS.includes(fromHash), smooth: false });
    NF.game.startScheduler();
    NF.api.detect();

    setTimeout(() => U.byId('boot').classList.add('done'), 350);
    if (!U.hasChart()) {
      U.toast('Chart.js не загрузился — графики недоступны. Проверьте подключение к интернету (библиотеки берутся с CDN).', { type: 'warn', timeout: 12000 });
    }
  }

  // Зашифрованные данные сначала открываются паролем, и только потом запускаются модули
  function start() {
    const gate = NF.privacy ? NF.privacy.gate() : Promise.resolve();
    gate.then(boot);
  }

  NF.app = app;
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
})(window.NF);
