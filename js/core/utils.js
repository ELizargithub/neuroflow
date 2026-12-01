/* ==========================================================================
   NeuroFlow · core/utils.js
   Общие хелперы: DOM, математика, время, цвета темы, тосты, скачивание файлов.
   Все модули живут в глобальном пространстве имён window.NF, поэтому проект
   открывается двойным кликом по index.html — без сборщика и без сервера.
   ========================================================================== */
window.NF = window.NF || {};

(function (NF) {
  'use strict';

  const U = {};

  /* ---------- DOM ---------- */
  U.$ = (sel, root) => (root || document).querySelector(sel);
  U.$$ = (sel, root) => Array.from((root || document).querySelectorAll(sel));
  U.byId = id => document.getElementById(id);
  U.icon = (name, cls = '') => `<svg class="ico ${cls}"><use href="#i-${name}"/></svg>`;
  U.setText = (id, text) => { const el = U.byId(id); if (el) el.textContent = text; };

  /* ---------- Математика / статистика ---------- */
  U.clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
  U.lerp = (a, b, t) => a + (b - a) * t;
  U.round = (v, d = 0) => { const k = Math.pow(10, d); return Math.round(v * k) / k; };
  U.sum = arr => arr.reduce((s, x) => s + x, 0);
  U.avg = arr => (arr.length ? U.sum(arr) / arr.length : 0);
  U.median = arr => {
    if (!arr.length) return 0;
    const s = [...arr].sort((a, b) => a - b);
    const m = s.length >> 1;
    return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
  };
  U.sd = arr => {
    if (arr.length < 2) return 0;
    const m = U.avg(arr);
    return Math.sqrt(arr.reduce((s, x) => s + (x - m) * (x - m), 0) / (arr.length - 1));
  };
  U.uid = (p = 'id') => p + '_' + Math.random().toString(36).slice(2, 8) + Date.now().toString(36).slice(-4);
  U.pick = arr => arr[Math.floor(Math.random() * arr.length)];
  U.easeInOutSine = x => -(Math.cos(Math.PI * x) - 1) / 2;
  U.easeOutQuad = x => 1 - (1 - x) * (1 - x);
  U.easeOutCubic = x => 1 - Math.pow(1 - x, 3);

  /* ---------- Время ---------- */
  U.pad = n => String(n).padStart(2, '0');
  // Часы (дробные, могут быть > 24) → «HH:MM»
  U.fmtClock = h => {
    const x = ((h % 24) + 24) % 24;
    let hh = Math.floor(x);
    let mm = Math.round((x - hh) * 60);
    if (mm === 60) { mm = 0; hh = (hh + 1) % 24; }
    return U.pad(hh) + ':' + U.pad(mm);
  };
  U.fmtDur = sec => {
    sec = Math.max(0, Math.round(sec));
    const m = Math.floor(sec / 60), s = sec % 60;
    return U.pad(m) + ':' + U.pad(s);
  };
  U.fmtHours = h => {
    const sign = h < 0 ? '−' : '';
    h = Math.abs(h);
    let hh = Math.floor(h);
    let mm = Math.round((h - hh) * 60);
    if (mm === 60) { hh += 1; mm = 0; }
    if (!hh) return `${sign}${mm} мин`;
    return mm ? `${sign}${hh} ч ${mm} мин` : `${sign}${hh} ч`;
  };
  U.nowHours = () => { const d = new Date(); return d.getHours() + d.getMinutes() / 60 + d.getSeconds() / 3600; };
  U.todayKey = (d = new Date()) => `${d.getFullYear()}-${U.pad(d.getMonth() + 1)}-${U.pad(d.getDate())}`;
  U.timeOf = ts => { const d = new Date(ts); return U.pad(d.getHours()) + ':' + U.pad(d.getMinutes()); };
  U.plural = (n, one, few, many) => {
    const a = Math.abs(n) % 100, b = a % 10;
    if (a > 10 && a < 20) return many;
    if (b > 1 && b < 5) return few;
    if (b === 1) return one;
    return many;
  };

  /* ---------- Строки ---------- */
  U.escape = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  U.capFirst = s => (s ? s.charAt(0).toUpperCase() + s.slice(1) : s);
  // Строчная первая буква, но аббревиатуры (ДНК, LTP) не трогаем
  U.lowerFirst = s => {
    if (!s) return s;
    const first = (s.match(/^[A-Za-zА-Яа-яЁё]+/) || [''])[0];
    if (first.length > 1 && first === first.toUpperCase()) return s;
    if (/^[A-Za-z]/.test(first)) return s; // латиница: имена и термины (Adam, Python)
    return s.charAt(0).toLowerCase() + s.slice(1);
  };
  U.ensurePeriod = s => (/[.!?…]$/.test(s.trim()) ? s.trim() : s.trim() + '.');

  /* ---------- Тайминг ---------- */
  U.debounce = (fn, ms) => { let t; return function (...a) { clearTimeout(t); t = setTimeout(() => fn.apply(this, a), ms); }; };
  U.throttle = (fn, ms) => {
    let last = 0, t;
    return function (...a) {
      const now = Date.now();
      const run = () => { last = Date.now(); fn.apply(this, a); };
      if (now - last >= ms) run();
      else { clearTimeout(t); t = setTimeout(run, ms - (now - last)); }
    };
  };

  /* ---------- Цвета текущей темы (для Chart.js / Canvas / SVG) ---------- */
  U.rgbVar = name => {
    const raw = getComputedStyle(document.documentElement).getPropertyValue('--nf-' + name).trim();
    const parts = raw.split(/\s+/).map(Number);
    return parts.length === 3 && parts.every(n => !isNaN(n)) ? parts : [128, 128, 128];
  };
  U.color = (name, a = 1) => { const [r, g, b] = U.rgbVar(name); return `rgba(${r},${g},${b},${a})`; };

  /* ---------- Кольцевые индикаторы (SVG circle + dashoffset) ---------- */
  U.setRing = (circle, fraction) => {
    if (!circle) return;
    const r = parseFloat(circle.getAttribute('r'));
    const c = 2 * Math.PI * r;
    circle.style.strokeDasharray = c.toFixed(2);
    circle.style.strokeDashoffset = (c * (1 - U.clamp(fraction, 0, 1))).toFixed(2);
  };

  /* ---------- Ползунки: заливка трека ---------- */
  U.paintRange = input => {
    if (!input) return;
    const min = parseFloat(input.min || 0), max = parseFloat(input.max || 100);
    const pct = ((parseFloat(input.value) - min) / (max - min)) * 100;
    input.style.setProperty('--fill', pct + '%');
  };

  /* ---------- Тосты ---------- */
  const TOAST_ICON = { info: '💡', good: '✅', warn: '⚠️', bad: '🔥', xp: '✨' };
  U.toast = (message, opts = {}) => {
    const stack = U.byId('toast-stack');
    if (!stack) return { close() {} };
    const type = opts.type || 'info';
    const el = document.createElement('div');
    el.className = 'toast toast-' + type;
    el.setAttribute('role', 'status');
    el.innerHTML =
      `<div class="toast-icon emo">${opts.icon || TOAST_ICON[type] || '💡'}</div>` +
      `<div class="toast-body">${opts.title ? `<div class="toast-title">${U.escape(opts.title)}</div>` : ''}` +
      `<div class="toast-msg">${opts.html ? message : U.escape(message)}</div></div>`;
    const close = () => { el.classList.remove('show'); el.classList.add('hide'); setTimeout(() => el.remove(), 320); };
    if (opts.action) {
      const b = document.createElement('button');
      b.className = 'btn btn-sm btn-primary toast-action';
      b.textContent = opts.action.label;
      b.addEventListener('click', () => { try { opts.action.onClick(); } finally { close(); } });
      el.querySelector('.toast-body').appendChild(b);
    }
    const x = document.createElement('button');
    x.className = 'toast-close';
    x.setAttribute('aria-label', 'Закрыть');
    x.textContent = '×';
    x.addEventListener('click', close);
    el.appendChild(x);
    stack.appendChild(el);
    while (stack.children.length > 4) stack.firstElementChild.remove();
    requestAnimationFrame(() => el.classList.add('show'));
    let timer = setTimeout(close, opts.timeout || 5200);
    el.addEventListener('mouseenter', () => clearTimeout(timer));
    el.addEventListener('mouseleave', () => { timer = setTimeout(close, 2200); });
    return { close };
  };

  /* ---------- Скачивание файла, созданного в браузере ---------- */
  U.download = (filename, content, mime = 'text/plain;charset=utf-8') => {
    const blob = content instanceof Blob ? content : new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(url); a.remove(); }, 400);
  };

  /* ---------- Безопасный Chart.js ---------- */
  U.hasChart = () => typeof window.Chart === 'function';

  /* ---------- Текстовое поле: фокус не в поле ввода? ---------- */
  U.isTyping = e => {
    const t = e && e.target;
    if (!t) return false;
    const tag = (t.tagName || '').toLowerCase();
    return tag === 'input' || tag === 'textarea' || tag === 'select' || t.isContentEditable;
  };

  NF.utils = U;
})(window.NF);
