/* ==========================================================================
   NeuroFlow · core/api.js
   Клиент опционального Python-бэкенда (backend/server.py).
   Если страница открыта как файл (file://) или сервер не запущен — приложение
   работает полностью автономно; бэкенд лишь добавляет ИИ (Claude) и запись на диск.
   ========================================================================== */
(function (NF) {
  'use strict';

  const api = { online: false, ai: false, model: null, checked: false };

  async function request(path, { method = 'GET', body = null, timeout = 90000 } = {}) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeout);
    try {
      const res = await fetch('api/' + path, {
        method,
        headers: body ? { 'Content-Type': 'application/json' } : undefined,
        body: body ? JSON.stringify(body) : undefined,
        cache: 'no-store',
        signal: ctrl.signal
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || ('HTTP ' + res.status));
      return data;
    } catch (e) {
      if (e.name === 'AbortError') throw new Error('Сервер не ответил вовремя');
      throw e;
    } finally {
      clearTimeout(timer);
    }
  }

  api.detect = async function () {
    api.checked = true;
    if (!/^https?:$/.test(location.protocol)) {
      NF.bus.emit('api:status', api);
      return api;
    }
    try {
      const j = await request('health', { timeout: 2500 });
      api.online = !!j.ok;
      api.ai = !!j.ai;
      api.model = j.model || null;
    } catch (e) {
      api.online = false;
      api.ai = false;
    }
    NF.bus.emit('api:status', api);
    return api;
  };

  api.get = path => request(path);
  api.post = (path, body, timeout) => request(path, { method: 'POST', body, timeout });

  NF.api = api;
})(window.NF);
