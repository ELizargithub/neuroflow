/* ==========================================================================
   NeuroFlow · core/vault.js
   Шифрование данных паролем и ключом восстановления (Web Crypto API).

   Как устроено («конверт»):
   • сами данные шифрует случайный ключ данных (DEK) — AES-GCM, 256 бит;
   • DEK хранится только в зашифрованном виде, в двух «ячейках»:
       pw — ключом из пароля (PBKDF2-SHA256, 600 000 итераций, своя соль);
       rk — ключом из ключа восстановления (160 случайных бит, HKDF-SHA256);
   • смена пароля или ключа восстановления перешифровывает только свою ячейку,
     данные остаются прежними.
   Пароль и ключ восстановления нигде не сохраняются. Без них данные не открыть:
   ни NeuroFlow, ни кому-то ещё.
   ========================================================================== */
(function (NF) {
  'use strict';

  const VERSION = 1;
  const ITER = 600000;                       // рекомендация OWASP (2023) для PBKDF2-HMAC-SHA256
  const ITER_MIN = 100000, ITER_MAX = 5000000;
  const RK_BYTES = 20;                       // 160 бит → 32 символа Base32
  const B32 = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';   // алфавит Крокфорда: без I, L, O, U
  const te = new TextEncoder();
  const td = new TextDecoder();

  function fail(code, message) {
    const e = new Error(message);
    e.code = code;
    return e;
  }

  function subtle() {
    const c = globalThis.crypto;
    if (!c || !c.subtle) {
      throw fail('NO_CRYPTO', 'Браузер не дал доступ к шифрованию. Оно работает, когда приложение открыто файлом, через localhost или по https.');
    }
    return c.subtle;
  }
  const available = () => !!(globalThis.crypto && globalThis.crypto.subtle);
  const rand = n => globalThis.crypto.getRandomValues(new Uint8Array(n));

  /* ---------- Кодирование ---------- */
  function b64(bytes) {
    const u = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    let s = '';
    for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode.apply(null, u.subarray(i, i + 0x8000));
    return btoa(s);
  }
  function unb64(str) {
    const s = atob(String(str));
    const out = new Uint8Array(s.length);
    for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
    return out;
  }

  function toB32(bytes) {
    let out = '', buf = 0, bits = 0;
    for (const b of bytes) {
      buf = ((buf << 8) | b) & 0xffff;
      bits += 8;
      while (bits >= 5) { bits -= 5; out += B32[(buf >>> bits) & 31]; }
    }
    if (bits > 0) out += B32[(buf << (5 - bits)) & 31];
    return out;
  }

  // Кириллица, похожая на латиницу: ключ часто переписывают с бумаги в русской раскладке
  const LOOKALIKE = { 'А': 'A', 'В': 'B', 'Е': 'E', 'К': 'K', 'М': 'M', 'Н': 'H', 'О': 'O', 'Р': 'P', 'С': 'C', 'Т': 'T', 'Х': 'X', 'У': 'Y' };

  /** «XXXX-XXXX-…» → 20 байт или null. Регистр, пробелы и дефисы не важны, O/I/L читаются как 0/1/1. */
  function parseKey(text) {
    const s = String(text || '').toUpperCase()
      .replace(/[АВЕКМНОРСТХУ]/g, ch => LOOKALIKE[ch])
      .replace(/[\s\-_.·]+/g, '')
      .replace(/O/g, '0').replace(/[IL]/g, '1');
    if (s.length !== 32) return null;
    const out = new Uint8Array(RK_BYTES);
    let buf = 0, bits = 0, k = 0;
    for (const ch of s) {
      const v = B32.indexOf(ch);
      if (v < 0) return null;
      buf = ((buf << 5) | v) & 0xffff;
      bits += 5;
      if (bits >= 8) { bits -= 8; out[k++] = (buf >>> bits) & 255; }
    }
    return out;
  }
  const formatKey = bytes => toB32(bytes).match(/.{4}/g).join('-');

  /* ---------- Ключи ---------- */
  const aad = (...parts) => te.encode(['neuroflow', VERSION].concat(parts).join('/'));

  async function kekFromPassword(password, salt, iter) {
    const base = await subtle().importKey('raw', te.encode(String(password).normalize('NFC')), 'PBKDF2', false, ['deriveKey']);
    return subtle().deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: iter }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  }
  async function kekFromRecovery(keyBytes, salt) {
    const base = await subtle().importKey('raw', keyBytes, 'HKDF', false, ['deriveKey']);
    return subtle().deriveKey({ name: 'HKDF', hash: 'SHA-256', salt, info: te.encode('neuroflow recovery key v1') }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  }
  async function seal(key, bytes, ad) {
    const iv = rand(12);
    const ct = await subtle().encrypt({ name: 'AES-GCM', iv, additionalData: ad }, key, bytes);
    return { iv, ct: new Uint8Array(ct) };
  }
  async function unseal(key, iv, ct, ad) {
    return new Uint8Array(await subtle().decrypt({ name: 'AES-GCM', iv, additionalData: ad }, key, ct));
  }
  const importDek = raw => subtle().importKey('raw', raw, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);

  async function slotPassword(kid, raw, password) {
    const salt = rand(16);
    const kek = await kekFromPassword(password, salt, ITER);
    const { iv, ct } = await seal(kek, raw, aad('slot', 'pw', kid));
    return { kdf: 'PBKDF2-SHA256', iter: ITER, salt: b64(salt), iv: b64(iv), key: b64(ct) };
  }
  async function slotRecovery(kid, raw, keyBytes) {
    const salt = rand(16);
    const kek = await kekFromRecovery(keyBytes, salt);
    const { iv, ct } = await seal(kek, raw, aad('slot', 'rk', kid));
    return { kdf: 'HKDF-SHA256', salt: b64(salt), iv: b64(iv), key: b64(ct) };
  }

  function check(head) {
    if (!head || typeof head !== 'object' || !('nfVault' in head)) throw fail('NOT_VAULT', 'Это не зашифрованные данные NeuroFlow');
    if (head.nfVault !== VERSION) throw fail('UNSUPPORTED', 'Данные зашифрованы более новой версией NeuroFlow — обновите приложение');
    if (!head.pw || !head.rk || typeof head.kid !== 'string') throw fail('DAMAGED', 'Зашифрованные данные повреждены');
  }

  async function openPw(head, password) {
    check(head);
    const s = head.pw;
    const iter = +s.iter;
    // число итераций берём из данных, поэтому не даём подсунуть ни слишком слабое, ни вешающее браузер
    if (!(iter >= ITER_MIN && iter <= ITER_MAX)) throw fail('DAMAGED', 'Зашифрованные данные повреждены');
    const kek = await kekFromPassword(password, unb64(s.salt), iter);
    try { return await unseal(kek, unb64(s.iv), unb64(s.key), aad('slot', 'pw', head.kid)); }
    catch (e) { throw fail('WRONG_SECRET', 'Неверный пароль'); }
  }
  async function openRk(head, text) {
    check(head);
    const bytes = parseKey(text);
    if (!bytes) throw fail('BAD_FORMAT', 'Ключ восстановления — это 32 буквы и цифры (дефисы и регистр не важны)');
    const s = head.rk;
    const kek = await kekFromRecovery(bytes, unb64(s.salt));
    try { return await unseal(kek, unb64(s.iv), unb64(s.key), aad('slot', 'rk', head.kid)); }
    catch (e) { throw fail('WRONG_SECRET', 'Ключ восстановления не подошёл'); }
  }

  const slots = h => ({ nfVault: VERSION, kid: h.kid, pw: h.pw, rk: h.rk });

  /** Сессия: открытый ключ данных (неизвлекаемый CryptoKey) живёт только в памяти. */
  async function makeSession(head, raw) {
    try { return { kid: head.kid, dek: await importDek(raw), head: slots(head) }; }
    finally { raw.fill(0); }
  }

  /* ---------- Надёжность пароля (оценка, а не гарантия) ---------- */
  const COMMON = ['password', 'passw0rd', 'qwerty', 'qwertyuiop', 'asdfgh', 'zxcvbn', 'iloveyou', 'admin', 'welcome', 'letmein',
    'monkey', 'dragon', 'football', 'abc123', '1q2w3e', '1qaz2wsx', 'neuroflow', 'йцукен', 'фывапр', 'пароль', 'привет', 'любовь'];
  const SEQ = ['0123456789', '9876543210', 'abcdefghijklmnopqrstuvwxyz', 'абвгдеёжзийклмнопрстуфхцчшщъыьэюя', 'qwertyuiop', 'asdfghjkl', 'zxcvbnm', 'йцукенгшщзхъ', 'фывапролджэ', 'ячсмитьбю'];
  function strength(password) {
    const s = String(password || '');
    const chars = Array.from(s);
    const n = chars.length;
    if (!n) return { bits: 0, level: 0, label: '' };
    let pool = 0;
    if (/[a-z]/.test(s)) pool += 26;
    if (/[A-Z]/.test(s)) pool += 26;
    if (/[а-яё]/.test(s)) pool += 33;
    if (/[А-ЯЁ]/.test(s)) pool += 33;
    if (/\d/.test(s)) pool += 10;
    if (/[^a-zA-Zа-яёА-ЯЁ\d]/.test(s)) pool += 33;
    let bits = n * Math.log2(Math.max(pool, 2));
    const uniq = new Set(chars.map(c => c.toLowerCase())).size;
    if (uniq <= 2) bits = Math.min(bits, 8);
    else if (uniq <= 4) bits = Math.min(bits, 24);
    const low = s.toLowerCase();
    let tip = '';
    if (COMMON.some(w => low.includes(w))) { bits = Math.min(bits, 20); tip = 'в пароле есть очень частое слово'; }
    else if (n <= 12 && SEQ.some(q => q.includes(low.replace(/\d+$/, '')) && low.replace(/\d+$/, '').length >= 4)) { bits = Math.min(bits, 20); tip = 'это ряд клавиш или букв подряд'; }
    else if (/^\d+$/.test(s)) { bits = Math.min(bits, n * 3.32); tip = 'одни цифры подбираются быстро'; }
    const level = bits < 36 ? 0 : bits < 60 ? 1 : bits < 80 ? 2 : 3;
    return { bits: Math.round(bits), level, label: ['Слабый', 'Средний', 'Хороший', 'Надёжный'][level], tip };
  }

  /* ---------- Публичное API ---------- */
  NF.vault = {
    VERSION, ITER, available, formatKey, parseKey, strength, slots,

    /** Строка или объект из хранилища → заголовок конверта или null, если это открытые данные. */
    parse(raw) {
      let o = raw;
      if (typeof raw === 'string') {
        if (!raw.startsWith('{"nfVault"')) return null;
        try { o = JSON.parse(raw); } catch (e) { return null; }
      }
      return o && typeof o === 'object' && !Array.isArray(o) && 'nfVault' in o ? o : null;
    },

    /** Новое хранилище: случайный ключ данных, ячейки для пароля и ключа восстановления. */
    async create(password) {
      const kid = b64(rand(12));
      const raw = rand(32);
      const keyBytes = rand(RK_BYTES);
      const head = { nfVault: VERSION, kid, pw: await slotPassword(kid, raw, password), rk: await slotRecovery(kid, raw, keyBytes) };
      return { session: await makeSession(head, raw), recoveryKey: formatKey(keyBytes) };
    },
    async unlock(head, password) { return makeSession(head, await openPw(head, password)); },
    async unlockWithKey(head, key) { return makeSession(head, await openRk(head, key)); },
    async checkPassword(head, password) { (await openPw(head, password)).fill(0); return true; },
    async checkKey(head, key) { (await openRk(head, key)).fill(0); return true; },

    /** Забыли пароль: ключ восстановления → новый пароль и новый ключ (старый ключ больше не действует). */
    async resetPassword(head, key, newPassword) {
      const raw = await openRk(head, key);
      try {
        const keyBytes = rand(RK_BYTES);
        const next = { nfVault: VERSION, kid: head.kid, pw: await slotPassword(head.kid, raw, newPassword), rk: await slotRecovery(head.kid, raw, keyBytes) };
        return { head: next, session: await makeSession(next, raw.slice()), recoveryKey: formatKey(keyBytes) };
      } finally { raw.fill(0); }
    },
    async changePassword(head, oldPassword, newPassword) {
      const raw = await openPw(head, oldPassword);
      try { return Object.assign(slots(head), { pw: await slotPassword(head.kid, raw, newPassword) }); }
      finally { raw.fill(0); }
    },
    async newRecoveryKey(head, password) {
      const raw = await openPw(head, password);
      try {
        const keyBytes = rand(RK_BYTES);
        return { head: Object.assign(slots(head), { rk: await slotRecovery(head.kid, raw, keyBytes) }), recoveryKey: formatKey(keyBytes) };
      } finally { raw.fill(0); }
    },
    /** Копия из файла: пароль от неё или ключ восстановления. */
    async openWithSecret(head, secret) {
      if (parseKey(secret)) {
        try { return await NF.vault.unlockWithKey(head, secret); }
        catch (e) { if (e.code !== 'WRONG_SECRET') throw e; }
      }
      return NF.vault.unlock(head, secret);
    },

    /* --- данные --- */
    async encryptText(session, text) {
      const { iv, ct } = await seal(session.dek, te.encode(text), aad('state', session.kid));
      return { iv: b64(iv), ct: b64(ct) };
    },
    async decryptText(session, payload) {
      try { return td.decode(await unseal(session.dek, unb64(payload.iv), unb64(payload.ct), aad('state', session.kid))); }
      catch (e) { throw fail('DAMAGED', 'Не удалось расшифровать данные: они повреждены или зашифрованы другим ключом'); }
    },
    async encryptBytes(session, bytes, label) {
      const { iv, ct } = await seal(session.dek, bytes, aad('blob', session.kid, label));
      return { iv, data: ct.buffer };
    },
    async decryptBytes(session, iv, data, label) {
      try { return (await unseal(session.dek, iv, data, aad('blob', session.kid, label))).buffer; }
      catch (e) { throw fail('DAMAGED', 'Не удалось расшифровать запись'); }
    },
    /** Строка для localStorage или файла копии. Первым всегда идёт nfVault — по нему конверт узнают без разбора JSON. */
    envelope(head, payload, hint) {
      const o = slots(head);
      if (hint) o.hint = hint;
      o.iv = payload.iv;
      o.ct = payload.ct;
      return JSON.stringify(o);
    }
  };
})(window.NF);
