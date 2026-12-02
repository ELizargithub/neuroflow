/* ==========================================================================
   NeuroFlow · core/pwa.js
   Приложение на телефоне: service worker (работа без сети), установка на главный
   экран и системные уведомления через service worker (на Android иначе нельзя).
   ========================================================================== */
(function (NF) {
  'use strict';

  const U = NF.utils;
  const pwa = { reg: null, deferred: null };

  /** Service worker работает только в защищённом контексте: https или localhost (не file://). */
  pwa.supported = () => 'serviceWorker' in navigator && window.isSecureContext && /^https?:$/.test(location.protocol);
  pwa.standalone = () => window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
  pwa.isIOS = () => /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  /** Как предложить установку: 'prompt' — системным окном, 'ios' — подсказкой «На экран „Домой“», null — никак. */
  pwa.installMode = () => {
    if (pwa.standalone()) return null;
    if (pwa.deferred) return 'prompt';
    if (pwa.isIOS() && pwa.supported()) return 'ios';
    return null;
  };

  if (pwa.supported()) {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('sw.js')
        .then(reg => { pwa.reg = reg; })
        .catch(e => console.warn('[NeuroFlow] service worker не зарегистрирован', e));
    });
    // уведомление открыли из шторки — переходим на его экран
    navigator.serviceWorker.addEventListener('message', e => {
      if (e.data && e.data.type === 'nf-go' && NF.app) NF.app.go(e.data.view);
    });
  }

  window.addEventListener('beforeinstallprompt', e => {
    e.preventDefault();          // покажем свою кнопку «Установить», а не баннер браузера
    pwa.deferred = e;
    NF.bus.emit('pwa:changed');
  });
  window.addEventListener('appinstalled', () => {
    pwa.deferred = null;
    NF.bus.emit('pwa:changed');
    U.toast('NeuroFlow на главном экране. Открывайте его оттуда, как обычное приложение.', { type: 'good', icon: '📱' });
  });

  pwa.install = async function () {
    const d = pwa.deferred;
    if (!d) return false;
    d.prompt();
    const choice = await d.userChoice.catch(() => null);
    pwa.deferred = null;
    NF.bus.emit('pwa:changed');
    return !!choice && choice.outcome === 'accepted';
  };

  /** Системное уведомление. Через service worker, если он есть (Android требует именно так), иначе напрямую. */
  pwa.notify = async function (title, { body, tag, icon, view } = {}) {
    const reg = pwa.reg || (pwa.supported() ? await navigator.serviceWorker.getRegistration().catch(() => null) : null);
    if (reg && reg.showNotification) {
      await reg.showNotification(title, { body, tag, icon, badge: icon, data: { view: view || null } });
      return;
    }
    const n = new Notification(title, { body, tag, icon });
    n.onclick = () => { window.focus(); if (view && NF.app) NF.app.go(view); n.close(); };
  };

  NF.pwa = pwa;
})(window.NF);
