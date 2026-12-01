/* ==========================================================================
   NeuroFlow · core/idb.js
   Минимальная обёртка над IndexedDB для аудиозаписей голосового дневника
   (localStorage для бинарных данных слишком мал). Всё хранится только локально.
   ========================================================================== */
(function (NF) {
  'use strict';

  const DB_NAME = 'neuroflow';
  const STORE = 'audio';
  let dbPromise = null;

  function open() {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise((resolve, reject) => {
      if (!('indexedDB' in window)) { reject(new Error('IndexedDB недоступен в этом браузере')); return; }
      let req;
      try { req = indexedDB.open(DB_NAME, 1); } catch (e) { reject(e); return; }
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE);
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error || new Error('Ошибка IndexedDB'));
      req.onblocked = () => reject(new Error('IndexedDB заблокирован другой вкладкой'));
    });
    dbPromise.catch(() => { dbPromise = null; });
    return dbPromise;
  }

  function run(mode, fn) {
    return open().then(db => new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, mode);
      const req = fn(tx.objectStore(STORE));
      let result;
      if (req) req.onsuccess = () => { result = req.result; };
      tx.oncomplete = () => resolve(result);
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error || new Error('Транзакция прервана'));
    }));
  }

  NF.idb = {
    put: (key, value) => run('readwrite', s => s.put(value, key)),
    get: key => run('readonly', s => s.get(key)),
    del: key => run('readwrite', s => s.delete(key)),
    clear: () => run('readwrite', s => s.clear()),
    keys: () => run('readonly', s => s.getAllKeys())
  };
})(window.NF);
