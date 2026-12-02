/* ==========================================================================
   NeuroFlow · core/idb.js
   Минимальная обёртка над IndexedDB для аудиозаписей голосового дневника
   (localStorage для бинарных данных слишком мал). Всё хранится только локально,
   а при включённом шифровании — в зашифрованном виде.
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

  const rawPut = (key, value) => run('readwrite', s => s.put(value, key));
  const rawGet = key => run('readonly', s => s.get(key));

  /* ---------- Шифрование аудио ----------
     Если шифрование включено, запись лежит как { nfEnc, kid, iv, type, data }: её шифрует тот же
     ключ данных, что и остальное состояние, а id записи вшит в шифр, поэтому записи нельзя
     незаметно поменять местами. Модулям это не видно: put и get принимают и отдают обычный Blob. */
  const isSealed = v => !!(v && typeof v === 'object' && v.nfEnc === 1);
  const session = () => (NF.store && NF.store.vaultSession && NF.store.vaultSession()) || null;

  async function seal(key, value) {
    const s = session();
    if (!s || !(value instanceof Blob)) return value;
    const { iv, data } = await NF.vault.encryptBytes(s, new Uint8Array(await value.arrayBuffer()), 'audio/' + key);
    return { nfEnc: 1, kid: s.kid, iv, type: value.type || '', data };
  }
  async function unseal(key, value) {
    if (!isSealed(value)) return value;
    const s = session();
    if (!s || s.kid !== value.kid) throw new Error('Запись зашифрована, а ключ сейчас недоступен');
    const plain = await NF.vault.decryptBytes(s, value.iv, value.data, 'audio/' + key);
    return new Blob([plain], { type: value.type || 'audio/webm' });
  }
  async function transform(test, fn) {
    let n = 0;
    const keys = await run('readonly', s => s.getAllKeys());
    for (const k of keys) {
      const v = await rawGet(k);
      if (test(v)) { await rawPut(k, await fn(k, v)); n++; }
    }
    return n;
  }

  NF.idb = {
    put: async (key, value) => rawPut(key, await seal(key, value)),
    get: async key => unseal(key, await rawGet(key)),
    del: key => run('readwrite', s => s.delete(key)),
    clear: () => run('readwrite', s => s.clear()),
    keys: () => run('readonly', s => s.getAllKeys()),
    /** Зашифровать записи, которые ещё лежат открыто (после включения шифрования). Возвращает их число. */
    sealAll: () => (session() ? transform(v => v instanceof Blob, seal) : Promise.resolve(0)),
    /** Расшифровать все записи (перед выключением шифрования). */
    unsealAll: () => transform(isSealed, unseal)
  };
})(window.NF);
