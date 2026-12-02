/* ==========================================================================
   NeuroFlow · modules/privacy.js
   Приватность: экран блокировки, включение шифрования, ключ восстановления,
   смена пароля, автоблокировка в фоне, импорт зашифрованных копий.
   Криптография — в core/vault.js, запись зашифрованного состояния — в core/store.js.
   ========================================================================== */
(function (NF) {
  'use strict';

  const U = NF.utils;
  const S = () => NF.store.s;
  const MIN_LEN = 8;

  let lockEl = null;
  let screenLocked = false;   // экран закрыт поверх работающего приложения (данные в памяти вкладки)
  let gateDone = null;        // запуск ждёт пароля
  let inerted = [];
  let pendingKey = null;      // ключ восстановления между шагами «проверить» и «новый пароль»
  let hiddenAt = 0, hideTimer = null;

  /* ---------- Поля пароля ---------- */
  const userField = '<input type="text" name="username" value="NeuroFlow" autocomplete="username" class="sr-only" tabindex="-1" aria-hidden="true" readonly>';
  const eye = id => `<button type="button" class="pw-eye" data-eye="${id}" aria-label="Показать пароль" aria-pressed="false">${U.icon('eye')}</button>`;
  const passInput = (id, label, auto) => `
      <label class="pw-label" for="${id}">${label}</label>
      <div class="pw-field"><input class="nf-input" id="${id}" type="password" autocomplete="${auto}" required>${eye(id)}</div>`;
  const NOTE = `Не короче ${MIN_LEN} символов. Надёжнее всего фраза из 3–4 случайных слов.`;

  function newPassFields(id, label = 'Новый пароль') {
    return `${passInput(id + '-1', label, 'new-password')}
      <div class="pw-meter" id="${id}-meter" aria-hidden="true"><span></span><span></span><span></span><span></span></div>
      <p class="pw-note" id="${id}-note" aria-live="polite">${NOTE}</p>
      ${passInput(id + '-2', 'Повторите пароль', 'new-password')}`;
  }
  function wireFields(root) {
    root.querySelectorAll('[data-eye]').forEach(b => b.addEventListener('click', () => {
      const inp = root.querySelector('#' + b.dataset.eye);
      const show = inp.type === 'password';
      inp.type = show ? 'text' : 'password';
      b.setAttribute('aria-pressed', String(show));
      b.setAttribute('aria-label', show ? 'Скрыть пароль' : 'Показать пароль');
      inp.focus();
    }));
    root.querySelectorAll('.pw-meter').forEach(m => {
      const id = m.id.replace(/-meter$/, '');
      const inp = root.querySelector('#' + id + '-1');
      const note = root.querySelector('#' + id + '-note');
      inp.addEventListener('input', () => {
        const v = inp.value;
        if (!v) { m.dataset.level = ''; note.textContent = NOTE; return; }
        const st = NF.vault.strength(v);
        const short = MIN_LEN - Array.from(v).length;
        m.dataset.level = short > 0 ? 0 : st.level;
        note.textContent = short > 0 ? `Ещё ${short} ${U.plural(short, 'символ', 'символа', 'символов')}` : st.label + (st.tip ? ': ' + st.tip : '');
      });
    });
  }
  function readNewPassword(root, id) {
    const a = root.querySelector('#' + id + '-1').value, b = root.querySelector('#' + id + '-2').value;
    if (Array.from(a).length < MIN_LEN) return { error: `Пароль должен быть не короче ${MIN_LEN} символов` };
    if (NF.vault.strength(a).level < 1) return { error: 'Такой пароль легко подобрать. Добавьте слов или символов' };
    if (a !== b) return { error: 'Пароли не совпадают' };
    return { value: a };
  }
  function resetFields(root) {
    root.querySelectorAll('input').forEach(i => {
      if (i.name === 'username') return;
      if (i.type === 'checkbox') { i.checked = false; return; }
      i.value = '';
      if (i.closest('.pw-field')) i.type = 'password';
    });
    root.querySelectorAll('[data-eye]').forEach(b => { b.setAttribute('aria-pressed', 'false'); b.setAttribute('aria-label', 'Показать пароль'); });
    root.querySelectorAll('.pw-meter').forEach(m => { m.dataset.level = ''; });
    root.querySelectorAll('.pw-note').forEach(n => { n.textContent = NOTE; });
  }
  function busy(btn, text) {
    if (text) {
      btn.dataset.label = btn.innerHTML;
      btn.disabled = true;
      btn.innerHTML = `<span class="pw-spin" aria-hidden="true"></span>${U.escape(text)}`;
    } else if (btn.dataset.label != null) {
      btn.disabled = false;
      btn.innerHTML = btn.dataset.label;
      delete btn.dataset.label;
    }
  }
  function showErr(el, text) {
    el.textContent = text || '';
    el.classList.toggle('hidden', !text);
  }

  /* ---------- Ключ восстановления ---------- */
  function keyBlock(key) {
    return `
      <div class="rk-box">
        <div class="rk-key" aria-label="Ключ восстановления">${key.split('-').map(g => `<span>${g}</span>`).join('')}</div>
        <div class="rk-actions">
          <button type="button" class="btn btn-sm" data-rk-copy>${U.icon('copy')}<span>Скопировать</span></button>
          <button type="button" class="btn btn-sm" data-rk-save>${U.icon('download')}<span>Скачать .txt</span></button>
        </div>
      </div>
      <p class="rk-warn">${U.icon('alert')}<span>Ключ показывается один раз. Храните его отдельно от устройства: в менеджере паролей или на бумаге. Если забыть пароль и потерять ключ, данные не восстановит никто.</span></p>
      <label class="rk-check"><input type="checkbox" data-rk-saved> Ключ сохранён в надёжном месте</label>`;
  }
  function keyFile(key) {
    return [
      'NeuroFlow — ключ восстановления', '', key, '',
      'Ключ открывает ваши зашифрованные данные NeuroFlow, если вы забудете пароль.',
      'После использования он перестаёт действовать, и приложение выдаёт новый.',
      'Храните его отдельно от устройства и никому не показывайте.', '',
      'Создан: ' + new Date().toLocaleString('ru-RU'), ''
    ].join('\r\n');
  }
  function wireKey(root, key, onSaved) {
    const copy = root.querySelector('[data-rk-copy]');
    copy.addEventListener('click', async () => {
      const label = copy.querySelector('span');
      try { await navigator.clipboard.writeText(key); label.textContent = 'Скопировано ✓'; }
      catch (e) { label.textContent = 'Буфер недоступен — скачайте файл'; }
      setTimeout(() => { label.textContent = 'Скопировать'; }, 2500);
    });
    root.querySelector('[data-rk-save]').addEventListener('click', () => U.download('neuroflow-recovery-key.txt', keyFile(key)));
    const cb = root.querySelector('[data-rk-saved]');
    cb.addEventListener('change', () => onSaved(cb.checked));
  }

  /* ---------- Экран блокировки ---------- */
  function buildLock() {
    if (lockEl) return lockEl;
    lockEl = document.createElement('div');
    lockEl.id = 'lock';
    lockEl.className = 'hidden';
    lockEl.setAttribute('role', 'dialog');
    lockEl.setAttribute('aria-modal', 'true');
    lockEl.setAttribute('aria-labelledby', 'lock-title');
    lockEl.innerHTML = `
      <div class="lock-card">
        <div class="lock-orb">${U.icon('lock')}</div>
        <h1 class="lock-title" id="lock-title">NeuroFlow</h1>
        <p class="lock-sub" id="lock-sub"></p>

        <form class="lock-pane" data-pane="unlock" novalidate>
          ${userField}
          ${passInput('lock-pass', 'Пароль', 'current-password')}
          <p class="lock-err hidden" data-err role="alert"></p>
          <button class="btn btn-primary w-full mt-1" type="submit" data-submit>Открыть</button>
          <button type="button" class="lock-link" data-go="recover">Забыли пароль? Войти по ключу восстановления</button>
        </form>

        <form class="lock-pane hidden" data-pane="recover" novalidate>
          <label class="pw-label" for="lock-rk">Ключ восстановления</label>
          <input class="nf-input rk-input" id="lock-rk" autocomplete="off" autocapitalize="characters" spellcheck="false" placeholder="XXXX-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX">
          <p class="lock-hint">32 знака из файла или записки, которые вы сохранили при включении шифрования. Регистр и дефисы не важны.</p>
          <p class="lock-err hidden" data-err role="alert"></p>
          <button class="btn btn-primary w-full mt-1" type="submit" data-submit>Проверить ключ</button>
          <div class="lock-links"><button type="button" class="lock-link" data-go="unlock">← Назад к паролю</button><button type="button" class="lock-link" data-go="wipe">Нет ни пароля, ни ключа</button></div>
        </form>

        <form class="lock-pane hidden" data-pane="newpass" novalidate>
          <p class="lock-ok">${U.icon('check')}<span>Ключ подошёл. Придумайте новый пароль.</span></p>
          ${userField}
          ${newPassFields('lock-np')}
          <p class="lock-err hidden" data-err role="alert"></p>
          <button class="btn btn-primary w-full mt-1" type="submit" data-submit>Сохранить пароль</button>
        </form>

        <div class="lock-pane hidden" data-pane="newkey">
          <p class="lock-ok">${U.icon('check')}<span>Пароль изменён. Использованный ключ больше не действует, вот новый:</span></p>
          <div data-keyslot></div>
          <button class="btn btn-primary w-full mt-3" type="button" data-finish disabled>Продолжить</button>
        </div>

        <div class="lock-pane hidden" data-pane="wipe">
          <p class="lock-hint">Без пароля и без ключа восстановления данные не расшифровать: этого не может ни NeuroFlow, ни кто-либо ещё. Остаётся удалить их и начать с чистого листа.</p>
          <button class="btn btn-danger w-full mt-1" type="button" data-wipe>${U.icon('trash')}Удалить все данные</button>
          <button type="button" class="lock-link" data-go="recover">← Назад</button>
        </div>
      </div>`;
    document.body.appendChild(lockEl);
    // набранное в полях замка не доходит до горячих клавиш приложения
    lockEl.addEventListener('keydown', e => e.stopPropagation());
    lockEl.querySelectorAll('[data-go]').forEach(b => b.addEventListener('click', () => pane(b.dataset.go)));
    wireFields(lockEl);
    lockEl.querySelector('[data-pane="unlock"]').addEventListener('submit', onUnlock);
    lockEl.querySelector('[data-pane="recover"]').addEventListener('submit', onRecover);
    lockEl.querySelector('[data-pane="newpass"]').addEventListener('submit', onNewPass);
    lockEl.querySelector('[data-finish]').addEventListener('click', finish);
    lockEl.querySelector('[data-wipe]').addEventListener('click', onWipe);
    return lockEl;
  }

  function pane(name) {
    lockEl.querySelectorAll('.lock-pane').forEach(p => p.classList.toggle('hidden', p.dataset.pane !== name));
    lockEl.querySelectorAll('[data-err]').forEach(e => showErr(e, ''));
    U.byId('lock-sub').textContent = {
      unlock: screenLocked ? 'Экран заблокирован. Введите пароль.' : 'Данные зашифрованы. Введите пароль, чтобы открыть их.',
      recover: 'Вход по ключу восстановления',
      newpass: 'Новый пароль',
      newkey: 'Новый ключ восстановления',
      wipe: 'Начать заново'
    }[name];
    if (name === 'unlock' && !NF.vault.available()) {
      showErr(lockEl.querySelector('[data-pane="unlock"] [data-err]'), 'Браузер не дал доступ к шифрованию. Откройте приложение файлом, через localhost или по https.');
    }
    const p = lockEl.querySelector(`[data-pane="${name}"]`);
    const first = name === 'wipe' ? p.querySelector('[data-go]') : p.querySelector('input:not([tabindex="-1"]), button');
    if (first) setTimeout(() => first.focus(), 30);
  }

  function showLock() {
    buildLock();
    document.body.classList.add('nf-locked');
    inerted = Array.from(document.body.children).filter(el => el !== lockEl && !el.inert);
    inerted.forEach(el => { el.inert = true; });
    lockEl.classList.remove('hidden');
    pane('unlock');
  }
  function hideLock() {
    resetFields(lockEl);
    lockEl.querySelector('[data-keyslot]').innerHTML = '';
    lockEl.classList.add('hidden');
    document.body.classList.remove('nf-locked');
    inerted.forEach(el => { el.inert = false; });
    inerted = [];
    screenLocked = false;
    pendingKey = null;
  }
  function finish() {
    hideLock();
    if (gateDone) { const done = gateDone; gateDone = null; done(); }
    else renderCard();
  }

  async function onUnlock(e) {
    e.preventDefault();
    const form = e.currentTarget, btn = form.querySelector('[data-submit]'), err = form.querySelector('[data-err]');
    const inp = form.querySelector('#lock-pass');
    if (!inp.value) { showErr(err, 'Введите пароль'); inp.focus(); return; }
    showErr(err, '');
    busy(btn, 'Проверяю…');
    try {
      if (NF.store.isLocked()) await NF.store.unlock(inp.value);
      else await NF.store.verifyPassword(inp.value);
      busy(btn, null);
      finish();
    } catch (ex) {
      busy(btn, null);
      showErr(err, ex.message || String(ex));
      inp.select();
    }
  }
  async function onRecover(e) {
    e.preventDefault();
    const form = e.currentTarget, btn = form.querySelector('[data-submit]'), err = form.querySelector('[data-err]');
    const inp = form.querySelector('#lock-rk');
    showErr(err, '');
    busy(btn, 'Проверяю…');
    try {
      await NF.store.verifyKey(inp.value);
      pendingKey = inp.value;
      inp.value = '';
      pane('newpass');
    } catch (ex) {
      showErr(err, ex.message || String(ex));
      inp.focus();
    } finally { busy(btn, null); }
  }
  async function onNewPass(e) {
    e.preventDefault();
    const form = e.currentTarget, btn = form.querySelector('[data-submit]'), err = form.querySelector('[data-err]');
    const np = readNewPassword(form, 'lock-np');
    if (np.error) { showErr(err, np.error); return; }
    showErr(err, '');
    busy(btn, 'Сохраняю…');
    try {
      const key = await NF.store.resetPassword(pendingKey, np.value);
      pendingKey = null;
      resetFields(form);
      const slot = lockEl.querySelector('[data-keyslot]');
      const fin = lockEl.querySelector('[data-finish]');
      slot.innerHTML = keyBlock(key);
      fin.disabled = true;
      wireKey(slot, key, saved => { fin.disabled = !saved; });
      pane('newkey');
    } catch (ex) {
      showErr(err, ex.message || String(ex));
    } finally { busy(btn, null); }
  }
  function onWipe() {
    if (!window.confirm('Удалить все данные NeuroFlow в этом браузере? Восстановить их будет невозможно.')) return;
    NF.store.reset();
    const done = () => location.reload();
    if (NF.idb) NF.idb.clear().then(done, done); else done();
  }

  // Пока экран закрыт, клавиши вне замка не доходят до приложения (Alt+цифры, пробел в BLACKOUT…)
  window.addEventListener('keydown', e => {
    if (!lockEl || lockEl.classList.contains('hidden') || lockEl.contains(e.target)) return;
    e.stopImmediatePropagation();
    if (e.key === 'Tab') {
      e.preventDefault();
      const f = lockEl.querySelector('.lock-pane:not(.hidden) input:not([tabindex="-1"]), .lock-pane:not(.hidden) button');
      if (f) f.focus();
    }
  }, true);

  /** Заблокировать экран: данные остаются в памяти вкладки (таймер фокуса и запись не прерываются), интерфейс скрыт до ввода пароля. */
  function lockNow() {
    if (screenLocked || NF.store.isLocked() || !NF.store.isEncrypted()) return;
    screenLocked = true;
    if (NF.ui && NF.ui.closePopover) NF.ui.closePopover();
    document.querySelectorAll('audio, video').forEach(m => { try { m.pause(); } catch (e) { /* ignore */ } });
    showLock();
  }

  /** Запуск: если данные зашифрованы, приложение стартует только после пароля. */
  function gate() {
    if (!NF.store.isLocked()) return Promise.resolve();
    return new Promise(resolve => { gateDone = resolve; showLock(); });
  }

  function onVisibility() {
    if (!NF.store.isEncrypted() || NF.store.isLocked()) return;
    const min = S().privacy ? S().privacy.autoLock : 5;
    if (document.hidden) {
      hiddenAt = Date.now();
      clearTimeout(hideTimer);
      if (min === 0) lockNow();
      else if (min > 0) hideTimer = setTimeout(lockNow, min * 60000);
    } else {
      clearTimeout(hideTimer);
      if (hiddenAt && min != null && Date.now() - hiddenAt >= min * 60000) lockNow();
      hiddenAt = 0;
    }
  }

  /* ---------- Карточка «Приватность» (модуль 07) ---------- */
  function renderCard() {
    const on = NF.store.isEncrypted();
    const lockBtn = U.byId('btn-lock');
    if (lockBtn) lockBtn.classList.toggle('hidden', !on);
    const card = U.byId('privacy-card');
    if (!card) return;
    const chip = U.byId('priv-status');
    chip.textContent = on ? 'включено' : 'выключено';
    chip.className = 'chip ' + (on ? 'chip-good' : 'chip-warn');
    U.byId('priv-desc').textContent = on
      ? 'Всё, что NeuroFlow хранит в этом браузере, зашифровано: AES-256-GCM, ключ из пароля получается через PBKDF2-SHA256 (600 000 итераций). Пароль никуда не отправляется и нигде не хранится. Открыть данные можно паролем или ключом восстановления.'
      : 'Сейчас данные лежат в браузере открытым текстом. Их может прочитать любой, у кого есть доступ к этому устройству или к копии профиля браузера. Включите шифрование, и без пароля их не откроет никто.';
    U.byId('priv-note').textContent = on
      ? 'Шифрование защищает данные, пока приложение закрыто или заблокировано. Пока оно открыто, данные расшифрованы в памяти вкладки, поэтому, отходя от устройства, блокируйте экран (Alt+L).'
      : 'Шифрование работает прямо в браузере (Web Crypto). Пароль нельзя будет ни напомнить, ни сбросить, поэтому при включении вы получите ключ восстановления.';
    card.querySelectorAll('[data-priv-on]').forEach(el => el.classList.toggle('hidden', !on));
    card.querySelectorAll('[data-priv-off]').forEach(el => el.classList.toggle('hidden', on));
    const sel = U.byId('priv-autolock');
    if (sel) sel.value = String(S().privacy.autoLock);
  }

  /** Аудио дневника лежит отдельно (IndexedDB): шифруем его следом за состоянием. */
  async function sealAudio() {
    if (!NF.idb || !('indexedDB' in window)) { S().privacy.sealPending = false; NF.store.save(); return; }
    try {
      await NF.idb.sealAll();
      S().privacy.sealPending = false;
      NF.store.save();
    } catch (e) {
      console.warn('[NeuroFlow] аудио дневника пока не зашифровано, повторю при следующем входе', e);
    }
  }

  function formModal({ title, icon, intro = '', fields, submit, danger = false, after = '', onSubmit, onClose }) {
    return NF.ui.modal({
      title, icon, size: 'sm',
      body: `
        <div data-step="1">
          ${intro}
          <form data-form novalidate class="${intro ? 'mt-4' : ''}">
            ${userField}
            ${fields}
            <p class="lock-err hidden mt-2" data-err role="alert"></p>
            <div class="flex justify-end gap-2 mt-4"><button type="button" class="btn" data-cancel>Отмена</button><button type="submit" class="btn ${danger ? 'btn-danger' : 'btn-primary'}" data-submit>${submit}</button></div>
          </form>
        </div>
        ${after}`,
      onMount(el, close) {
        wireFields(el);
        const form = el.querySelector('[data-form]');
        el.querySelector('[data-cancel]').addEventListener('click', close);
        // первое видимое поле — пароль, а не скрытое имя для менеджера паролей (ui.modal ставит фокус через 40 мс)
        setTimeout(() => { const f = form.querySelector('.pw-field input'); if (f) f.focus({ preventScroll: true }); }, 60);
        form.addEventListener('submit', async e => {
          e.preventDefault();
          const btn = form.querySelector('[data-submit]'), err = form.querySelector('[data-err]');
          showErr(err, '');
          try { await onSubmit({ el, form, close, btn, err }); }
          catch (ex) {
            busy(btn, null);
            showErr(err, ex.message || String(ex));
            // неверный пароль: выделяем поле, чтобы сразу набрать заново
            if (ex.code === 'WRONG_SECRET') { const f = form.querySelector('.pw-field input'); if (f) f.select(); }
          }
        });
      },
      onClose
    });
  }
  const keyStep = `<div data-step="2" class="hidden"><p class="text-sm leading-relaxed mb-3">Это ключ восстановления: он откроет данные, если пароль забудется.</p><div data-keyslot></div><div class="flex justify-end mt-4"><button class="btn btn-primary" data-finish disabled>Готово</button></div></div>`;
  function showKeyStep(el, key, onFinish) {
    el.querySelector('[data-step="1"]').classList.add('hidden');
    el.querySelector('[data-step="2"]').classList.remove('hidden');
    const slot = el.querySelector('[data-keyslot]');
    const fin = el.querySelector('[data-finish]');
    slot.innerHTML = keyBlock(key);
    wireKey(slot, key, saved => { fin.disabled = !saved; });
    fin.addEventListener('click', onFinish);
    setTimeout(() => slot.querySelector('button').focus(), 30);
  }

  function openSetup() {
    if (!NF.vault.available()) { U.toast('Браузер не дал доступ к шифрованию. Откройте приложение файлом, через localhost или по https.', { type: 'bad', timeout: 9000 }); return; }
    let key = null, confirmed = false;
    formModal({
      title: 'Включить шифрование', icon: '🔐',
      intro: `<ul class="priv-points">
          <li>${U.icon('lock')}<span>Всё, что NeuroFlow хранит в этом браузере, будет зашифровано: сон и отметки самочувствия, тесты, конспекты и карточки, карты, привычки, записи и аудио дневника.</span></li>
          <li>${U.icon('key')}<span>Открыть данные можно будет только паролем. Он нигде не хранится и никуда не отправляется, поэтому ни напомнить, ни сбросить его мы не сможем.</span></li>
          <li>${U.icon('lifebuoy')}<span>На случай, если пароль забудется, на следующем шаге вы получите ключ восстановления.</span></li>
        </ul>`,
      fields: newPassFields('setup', 'Пароль'),
      submit: 'Зашифровать данные',
      after: keyStep,
      async onSubmit({ el, form, close, btn, err }) {
        const np = readNewPassword(form, 'setup');
        if (np.error) { showErr(err, np.error); return; }
        busy(btn, 'Шифрую…');
        key = await NF.store.enableEncryption(np.value);
        resetFields(form);
        await sealAudio();
        busy(btn, null);
        renderCard();
        showKeyStep(el, key, () => {
          confirmed = true;
          close();
          U.toast('Шифрование включено. При следующем запуске NeuroFlow попросит пароль.', { type: 'good', icon: '🔐' });
        });
      },
      onClose() {
        if (key && !confirmed) U.toast('Шифрование включено, но сохранение ключа восстановления не подтверждено. Если не успели его записать, создайте новый ключ в карточке «Приватность».', { type: 'warn', timeout: 12000 });
      }
    });
  }

  function openChangePassword() {
    formModal({
      title: 'Сменить пароль', icon: '🔑',
      fields: passInput('cp-old', 'Текущий пароль', 'current-password') + newPassFields('cp') + '<p class="pw-note mt-2">Ключ восстановления останется прежним.</p>',
      submit: 'Сменить пароль',
      async onSubmit({ form, close, btn, err }) {
        const old = form.querySelector('#cp-old').value;
        if (!old) { showErr(err, 'Введите текущий пароль'); return; }
        const np = readNewPassword(form, 'cp');
        if (np.error) { showErr(err, np.error); return; }
        if (np.value === old) { showErr(err, 'Новый пароль совпадает с текущим'); return; }
        busy(btn, 'Меняю…');
        await NF.store.changePassword(old, np.value);
        close();
        U.toast('Пароль изменён. Ключ восстановления прежний.', { type: 'good', icon: '🔑' });
      }
    });
  }

  function openNewKey() {
    let key = null, confirmed = false;
    formModal({
      title: 'Новый ключ восстановления', icon: '🗝️',
      intro: '<p class="text-sm leading-relaxed">Старый ключ перестанет действовать. Это нужно, если ключ потерялся или мог попасть к чужим.</p>',
      fields: passInput('nk-pass', 'Текущий пароль', 'current-password'),
      submit: 'Создать ключ',
      after: keyStep,
      async onSubmit({ el, form, close, btn, err }) {
        const pw = form.querySelector('#nk-pass').value;
        if (!pw) { showErr(err, 'Введите пароль'); return; }
        busy(btn, 'Создаю…');
        key = await NF.store.newRecoveryKey(pw);
        resetFields(form);
        busy(btn, null);
        showKeyStep(el, key, () => { confirmed = true; close(); U.toast('Новый ключ восстановления действует, старый — нет.', { type: 'good', icon: '🗝️' }); });
      },
      onClose() {
        if (key && !confirmed) U.toast('Новый ключ уже действует, а старый — нет. Если не успели записать новый, создайте ещё один.', { type: 'warn', timeout: 12000 });
      }
    });
  }

  function openDisable() {
    formModal({
      title: 'Выключить шифрование', icon: '🔓',
      intro: '<p class="text-sm leading-relaxed">Данные снова будут лежать в браузере открытым текстом, пароль и ключ восстановления перестанут действовать. Зашифрованные резервные копии по-прежнему откроются тем паролем или ключом, что действовали при их создании.</p>',
      fields: passInput('dis-pass', 'Пароль', 'current-password'),
      submit: 'Выключить шифрование',
      danger: true,
      async onSubmit({ form, close, btn, err }) {
        const pw = form.querySelector('#dis-pass').value;
        if (!pw) { showErr(err, 'Введите пароль'); return; }
        busy(btn, 'Расшифровываю…');
        await NF.store.disableEncryption(pw, () => (NF.idb && 'indexedDB' in window ? NF.idb.unsealAll() : null));
        close();
        renderCard();
        U.toast('Шифрование выключено. Данные снова хранятся открыто.', { type: 'warn', icon: '🔓' });
      }
    });
  }

  /** Импорт копии из файла или с диска. Зашифрованной копии нужен пароль или ключ. Возвращает false, если отменили. */
  async function importBackup(obj) {
    let plain;
    try { plain = await NF.store.readBackup(obj); }
    catch (e) {
      if (e.code !== 'NEED_SECRET') throw e;
      plain = await askSecret(obj);
      if (!plain) return false;
    }
    await NF.store.importObject(plain);
    return true;
  }
  function askSecret(obj) {
    return new Promise(resolve => {
      let result = null;
      formModal({
        title: 'Зашифрованная копия', icon: '🔐',
        intro: '<p class="text-sm leading-relaxed">Эта резервная копия зашифрована. Введите пароль, который действовал, когда её создавали, или ключ восстановления.</p>',
        fields: passInput('bk-secret', 'Пароль или ключ восстановления', 'off'),
        submit: 'Открыть копию',
        async onSubmit({ form, close, btn, err }) {
          const secret = form.querySelector('#bk-secret').value;
          if (!secret) { showErr(err, 'Введите пароль или ключ'); return; }
          busy(btn, 'Расшифровываю…');
          result = await NF.store.readBackup(obj, secret);
          close();
        },
        onClose() { resolve(result); }
      });
    });
  }

  NF.privacy = {
    gate, lockNow, importBackup,
    isLocked: () => screenLocked || NF.store.isLocked(),

    init() {
      U.byId('priv-enable').addEventListener('click', openSetup);
      U.byId('priv-lock').addEventListener('click', lockNow);
      U.byId('btn-lock').addEventListener('click', lockNow);
      U.byId('priv-pass').addEventListener('click', openChangePassword);
      U.byId('priv-rk').addEventListener('click', openNewKey);
      U.byId('priv-disable').addEventListener('click', openDisable);
      U.byId('priv-autolock').addEventListener('change', e => {
        S().privacy.autoLock = e.target.value === 'null' ? null : +e.target.value;
        NF.store.save();
      });
      document.addEventListener('visibilitychange', onVisibility);
      NF.bus.on('privacy:changed', renderCard);
      renderCard();
      if (NF.store.isEncrypted() && S().privacy.sealPending) sealAudio();
    },
    onShow() { renderCard(); }
  };
})(window.NF);
