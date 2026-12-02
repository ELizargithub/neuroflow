/* ==========================================================================
   NeuroFlow · sw.js — service worker: приложение открывается и без сети.
   • Свои файлы: сначала сеть (так всегда свежая версия), без сети — копия из кэша.
   • Библиотеки и шрифты с CDN: сразу копия из кэша, в фоне обновляем.
   • Запросы к бэкенду (api/…) не трогаем: там состояние и ИИ, их кэшировать нельзя.
   В кэше лежат только файлы приложения. Ваши данные (localStorage, IndexedDB)
   через service worker не проходят.
   ========================================================================== */
'use strict';

const VERSION = 'nf-5.1.0';
const SHELL = VERSION + '-shell';
const CDN = VERSION + '-cdn';
const NET_TIMEOUT = 4000;

// Если добавляете файл приложения, допишите его сюда: тогда он будет доступен офлайн сразу после установки
const FILES = [
  './', 'index.html', 'manifest.webmanifest', 'css/neuroflow.css',
  'icons/icon-192.png', 'icons/icon-512.png', 'icons/maskable-512.png', 'icons/apple-touch-icon.png',
  'js/core/utils.js', 'js/core/vault.js', 'js/core/store.js', 'js/core/api.js', 'js/core/nlp-ru.js',
  'js/core/ui.js', 'js/core/idb.js', 'js/core/pwa.js',
  'js/data/content.js', 'js/data/habit-presets.js', 'js/data/neuro-lexicon.js',
  'js/modules/gamification.js', 'js/modules/biorhythm.js', 'js/modules/telemetry.js', 'js/modules/neuroaudio.js',
  'js/modules/focus.js', 'js/modules/notebook.js', 'js/modules/feynman.js', 'js/modules/mindmap.js',
  'js/modules/recovery.js', 'js/modules/habits.js', 'js/modules/journal.js', 'js/modules/games.js',
  'js/modules/privacy.js', 'js/modules/month.js', 'js/modules/today.js', 'js/modules/dashboard.js', 'js/app.js'
];
const LIBS = [
  'https://cdn.tailwindcss.com/3.4.16',
  'https://cdn.jsdelivr.net/npm/chart.js@4.4.1/dist/chart.umd.js',
  'https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700;800&family=JetBrains+Mono:wght@400;600;700&family=Unbounded:wght@500;600;700;800&display=swap'
];
const CDN_HOSTS = ['cdn.tailwindcss.com', 'cdn.jsdelivr.net', 'fonts.googleapis.com', 'fonts.gstatic.com'];

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const shell = await caches.open(SHELL);
    // по одному: если какой-то файл не отдался, остальные всё равно попадут в кэш
    await Promise.all(FILES.map(f => shell.add(new Request(f, { cache: 'no-store' })).catch(() => null)));
    const cdn = await caches.open(CDN);
    await Promise.all(LIBS.map(u => fetch(new Request(u, { mode: 'no-cors' })).then(r => cdn.put(u, r)).catch(() => null)));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    for (const key of await caches.keys()) {
      if (key.startsWith('nf-') && key !== SHELL && key !== CDN) await caches.delete(key);
    }
    await self.clients.claim();
  })());
});

function timeout(ms) {
  return new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), ms));
}

async function networkFirst(request) {
  const cache = await caches.open(SHELL);
  try {
    const response = await Promise.race([fetch(request), timeout(NET_TIMEOUT)]);
    if (response && response.ok && response.type === 'basic') cache.put(request, response.clone());
    return response;
  } catch (e) {
    const hit = await cache.match(request, { ignoreSearch: true })
      || (request.mode === 'navigate' ? await cache.match('index.html') : null);
    return hit || Response.error();
  }
}

async function staleWhileRevalidate(request) {
  const cache = await caches.open(CDN);
  const hit = await cache.match(request);
  const fresh = fetch(request)
    .then(response => {
      if (response && (response.ok || response.type === 'opaque')) cache.put(request, response.clone());
      return response;
    })
    .catch(() => null);
  return hit || (await fresh) || Response.error();
}

self.addEventListener('fetch', event => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin === self.location.origin) {
    if (url.pathname.includes('/api/')) return;   // бэкенд: только сеть
    event.respondWith(networkFirst(request));
  } else if (CDN_HOSTS.includes(url.hostname)) {
    event.respondWith(staleWhileRevalidate(request));
  }
});

// Нажали на уведомление: открываем приложение на нужном экране
self.addEventListener('notificationclick', event => {
  event.notification.close();
  const view = (event.notification.data && event.notification.data.view) || 'today';
  event.waitUntil((async () => {
    const wins = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const w of wins) {
      if ('focus' in w) {
        w.postMessage({ type: 'nf-go', view });
        return w.focus();
      }
    }
    return self.clients.openWindow('./#' + view);
  })());
});
