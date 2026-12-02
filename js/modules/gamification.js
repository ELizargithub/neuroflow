/* ==========================================================================
   NeuroFlow · modules/gamification.js  (Модуль 07, часть 2)
   Достижения за реальные действия, серия дней с практикой, конфетти
   и умные уведомления (внутренние тосты + системные Notification API).
   ========================================================================== */
(function (NF) {
  'use strict';

  const U = NF.utils;
  const S = () => NF.store.s;
  const ICON = 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><circle cx="32" cy="32" r="30" fill="#0b1630"/><circle cx="32" cy="32" r="11" fill="#38bdf8"/><path d="M32 32 14 14M32 32l18-18M32 32 16 50M32 32l17 17" stroke="#38bdf8" stroke-width="4" stroke-linecap="round"/></svg>');

  /** Дней подряд хотя бы с одной практикой (фокус, дыхание, карточки, PVT, дневник, привычки, отметки). */
  function displayStreak() {
    const act = S().activity || {};
    const has = d => { const a = act[U.todayKey(d)]; return !!a && Object.values(a).some(v => v > 0); };
    const d = new Date();
    if (!has(d)) d.setDate(d.getDate() - 1);   // сегодня ещё не начинали — серия не прерывается до конца дня
    let n = 0;
    while (n < 3660 && has(d)) { n++; d.setDate(d.getDate() - 1); }
    return n;
  }

  function confetti(n = 90) {
    const cv = U.byId('confetti');
    if (!cv || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const ctx = cv.getContext('2d');
    const dpr = window.devicePixelRatio || 1;
    const W = window.innerWidth, H = window.innerHeight;
    cv.width = W * dpr; cv.height = H * dpr;
    ctx.scale(dpr, dpr);
    const colors = ['accent', 'accent2', 'c3', 'c4', 'c5', 'c6'].map(c => U.color(c));
    const ps = Array.from({ length: n }, () => ({
      x: W / 2 + (Math.random() - 0.5) * 220, y: H * 0.38,
      vx: (Math.random() - 0.5) * 13, vy: -Math.random() * 12 - 4,
      r: 3 + Math.random() * 4, c: U.pick(colors), rot: Math.random() * 6, vr: (Math.random() - 0.5) * 0.3
    }));
    const t0 = performance.now();
    (function frame(t) {
      ctx.clearRect(0, 0, W, H);
      ps.forEach(p => {
        p.vy += 0.32; p.x += p.vx; p.y += p.vy; p.vx *= 0.99; p.rot += p.vr;
        ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(p.rot);
        ctx.fillStyle = p.c; ctx.fillRect(-p.r, -p.r / 2, p.r * 2, p.r);
        ctx.restore();
      });
      if (t - t0 < 2600) requestAnimationFrame(frame); else ctx.clearRect(0, 0, W, H);
    })(t0);
  }

  /* ---------- Умные уведомления ---------- */
  const notify = {
    supported: () => 'Notification' in window,

    async enable(on) {
      const n = S().notify;
      if (!on) { n.enabled = false; NF.store.save(); return false; }
      if (!notify.supported()) {
        U.toast('Этот браузер не поддерживает системные уведомления — останутся внутренние.', { type: 'warn' });
        n.enabled = false; NF.store.save(); return false;
      }
      let p = Notification.permission;
      if (p === 'default') { try { p = await Notification.requestPermission(); } catch (e) { p = 'denied'; } }
      n.enabled = p === 'granted';
      NF.store.save();
      if (n.enabled) U.toast('Системные push-уведомления включены.', { type: 'good' });
      else U.toast(location.protocol === 'file:'
        ? 'Браузер не выдаёт разрешение на уведомления для локального файла. Запустите NeuroFlow через python backend/server.py или Live Server. Внутренние уведомления работают всегда.'
        : 'Разрешение на уведомления не выдано. Внутренние уведомления продолжат работать.', { type: 'warn', timeout: 9000 });
      return n.enabled;
    },

    push(id, title, body, opts = {}) {
      const n = S().notify;
      if (opts.oncePerDay) {
        if (n.fired[id]) return false;
        n.fired[id] = Date.now();
      }
      n.log.unshift({ id, title, body, ts: Date.now(), view: opts.view || null });
      n.log = n.log.slice(0, 40);
      NF.store.save();
      U.toast(body, {
        title, type: opts.type || 'info', icon: opts.icon, timeout: 8000,
        action: opts.view ? { label: opts.actionLabel || 'Открыть', onClick: () => NF.app.go(opts.view) } : null
      });
      if (n.enabled && notify.supported() && Notification.permission === 'granted' && (opts.force || !document.hasFocus())) {
        // через service worker: на Android обычный new Notification() запрещён
        const icon = /^https?:$/.test(location.protocol) ? 'icons/icon-192.png' : ICON;
        Promise.resolve()
          .then(() => NF.pwa.notify(title, { body, tag: 'nf-' + id, icon, view: opts.view }))
          .catch(() => { /* системное уведомление не показалось — тост уже на экране */ });
      }
      NF.bus.emit('notify:new');
      return true;
    },

    /** Проверка расписания: события дня берутся из модели биоритмов. */
    check() {
      if (!NF.bio || !NF.bio.model) return;
      const t = NF.bio.nowOnTimeline();
      const extra = [NF.habits, NF.journal, NF.games].filter(m => m && m.events).flatMap(m => m.events());
      NF.bio.events().concat(extra).forEach(e => {
        if (t >= e.t && t < e.t + (e.window || 0.5)) notify.push(e.id, e.title, e.body, { oncePerDay: true, view: e.view, icon: e.icon });
      });
    }
  };

  /* ---------- Публичное API ---------- */
  const game = {
    displayStreak,
    confetti,
    notify,

    unlock(id) {
      const g = S().game;
      if (g.achievements[id]) return false;
      const a = NF.content.ACHIEVEMENTS.find(x => x.id === id);
      if (!a) return false;
      g.achievements[id] = Date.now();
      NF.store.save();
      U.toast(a.desc, { type: 'xp', title: `Достижение: ${a.name}`, icon: a.icon });
      confetti(45);
      NF.bus.emit('game:changed');
      return true;
    },

    init() {
      U.byId('btn-notif').addEventListener('click', e => { e.stopPropagation(); togglePanel(); });
      U.byId('notif-close').addEventListener('click', () => togglePanel(false));
      document.addEventListener('click', e => {
        const p = U.byId('notif-panel');
        if (!p.classList.contains('hidden') && !p.contains(e.target)) togglePanel(false);
      });
      U.byId('notif-list').addEventListener('click', e => {
        const row = e.target.closest('.notif-row');
        if (!row) return;
        const item = S().notify.log[+row.dataset.i];
        if (item && item.view) { togglePanel(false); NF.app.go(item.view); }
      });
      const chk = U.byId('notif-enable');
      chk.checked = !!S().notify.enabled && notify.supported() && Notification.permission === 'granted';
      chk.addEventListener('change', async () => { chk.checked = await notify.enable(chk.checked); });
      U.byId('notif-test').addEventListener('click', () => {
        notify.push('test-' + Date.now(), '🧠 NeuroFlow на связи', 'Так будут выглядеть умные напоминания: пик энергии, спад, последний кофе, вечерний режим и повторение перед сном.', { force: true, view: 'bio' });
      });

      NF.bus.on('game:changed', render);
      NF.bus.on('activity:changed', () => {
        if (displayStreak() >= 3) game.unlock('streak3');
        render();
      });
      NF.bus.on('notify:new', renderNotifDot);
      render();
      renderNotifDot();
    },

    onShow() { render(); },

    startScheduler() {
      setTimeout(() => notify.check(), 4000);
      setInterval(() => notify.check(), 30000);
    }
  };

  function togglePanel(force) {
    const p = U.byId('notif-panel');
    const open = force === undefined ? p.classList.contains('hidden') : force;
    p.classList.toggle('hidden', !open);
    if (open) {
      renderNotifList();
      S().notify.seen = Date.now();
      NF.store.save();
      renderNotifDot();
    }
  }

  function renderNotifList() {
    const log = S().notify.log;
    U.byId('notif-list').innerHTML = log.length
      ? log.map((x, i) => `<div class="notif-row" data-i="${i}"><div><div class="nt">${U.escape(x.title)}</div><div class="nb">${U.escape(x.body)}</div></div><time class="text-[10px] text-muted metric">${U.timeOf(x.ts)}</time></div>`).join('')
      : '<div class="text-sm text-muted p-3">Пока тихо. Умные напоминания появятся по вашему биоритму.</div>';
  }

  function renderNotifDot() {
    const n = S().notify;
    U.byId('notif-dot').classList.toggle('hidden', !(n.log.length && n.log[0].ts > (n.seen || 0)));
  }

  function render() {
    const streak = displayStreak();
    const got = S().game.achievements;
    const all = NF.content.ACHIEVEMENTS;
    const n = all.filter(a => got[a.id]).length;
    U.setText('hud-streak', streak);
    U.setText('game-streak', streak);
    U.setText('game-summary', `Открыто ${n} из ${all.length}. Достижения даются за реальные действия: тест реакции, неделю привычки, записи в дневнике.`);
    const grid = U.byId('ach-grid');
    if (grid) {
      grid.innerHTML = all.map(a => `
        <div class="badge-tile ${got[a.id] ? 'unlocked' : 'locked'}" title="${U.escape(a.desc)}">
          <div class="b-ico emo">${a.icon}</div><div class="b-name">${U.escape(a.name)}</div><div class="b-desc">${U.escape(a.desc)}</div>
        </div>`).join('');
    }
  }

  NF.game = game;
})(window.NF);
