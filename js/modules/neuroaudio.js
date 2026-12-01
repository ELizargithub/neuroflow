/* ==========================================================================
   NeuroFlow · modules/neuroaudio.js  (Модуль 03, часть 2)
   Синтезатор нейро-аудио на Web Audio API — без внешних файлов:
   • шум-маскер: белый / розовый (фильтр Пола Келлета) / коричневый (броуновский);
   • бинауральные биения: левое ухо — f, правое — f + Δ (γ 40, β 18, α 10, θ 6 Гц);
   • осциллограф суммарного сигнала (огибающая = частота биения);
   • мягкий колокольчик для таймера и источник «прибоя» для дыхательного гида.
   ========================================================================== */
(function (NF) {
  'use strict';

  const U = NF.utils;
  const S = () => NF.store.s;

  const BEATS = {
    gamma: { hz: 40, name: 'Gamma 40 Гц', desc: 'γ-ритм (30–80 Гц) связан с интеграцией информации и вниманием; 40 Гц сенсорная стимуляция активно изучается (Iaccarino et al., 2016). Режим для сфокусированной работы.' },
    beta: { hz: 18, name: 'Beta 18 Гц', desc: 'β-ритм (13–30 Гц) характерен для активного бодрствования и вовлечённости. Режим для рутинной продуктивности.' },
    alpha: { hz: 10, name: 'Alpha 10 Гц', desc: 'α-ритм (8–12 Гц) — спокойная бдительность, расслабленное внимание. Режим для чтения и перерывов.' },
    theta: { hz: 6, name: 'Theta 6 Гц', desc: 'θ-ритм (4–8 Гц) связан с медитативными состояниями и гиппокампальной активностью. Режим для отдыха и креативных блужданий.' }
  };
  const NOISE_NAMES = { white: 'белый шум', pink: 'розовый шум', brown: 'коричневый шум' };

  const A = { ctx: null, master: null, analyser: null, buffers: {}, noise: null, beat: null, viz: null };

  function ensure() {
    if (!A.ctx) {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      if (!Ctx) { U.toast('Web Audio API не поддерживается этим браузером.', { type: 'bad' }); return null; }
      A.ctx = new Ctx();
      A.master = A.ctx.createGain();
      A.master.gain.value = 0.9;
      A.analyser = A.ctx.createAnalyser();
      A.analyser.fftSize = 2048;
      A.master.connect(A.analyser);
      A.analyser.connect(A.ctx.destination);
    }
    if (A.ctx.state === 'suspended') A.ctx.resume();
    return A.ctx;
  }

  /* ---------- Генерация шума (стерео, бесшовная петля) ---------- */
  function noiseBuffer(type) {
    if (A.buffers[type]) return A.buffers[type];
    const ctx = A.ctx;
    const len = Math.floor(ctx.sampleRate * 4);
    const F = Math.floor(ctx.sampleRate * 0.08);
    const buf = ctx.createBuffer(2, len, ctx.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const raw = new Float32Array(len + F);
      if (type === 'white') {
        for (let i = 0; i < raw.length; i++) raw[i] = (Math.random() * 2 - 1) * 0.5;
      } else if (type === 'pink') {
        let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
        for (let i = 0; i < raw.length; i++) {
          const w = Math.random() * 2 - 1;
          b0 = 0.99886 * b0 + w * 0.0555179; b1 = 0.99332 * b1 + w * 0.0750759;
          b2 = 0.969 * b2 + w * 0.153852; b3 = 0.8665 * b3 + w * 0.3104856;
          b4 = 0.55 * b4 + w * 0.5329522; b5 = -0.7616 * b5 - w * 0.016898;
          raw[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362) * 0.11;
          b6 = w * 0.115926;
        }
      } else {
        let last = 0;
        for (let i = 0; i < raw.length; i++) {
          const w = Math.random() * 2 - 1;
          last = (last + 0.02 * w) / 1.02;
          raw[i] = last * 3.5;
        }
      }
      // кроссфейд хвоста в начало — петля без щелчков
      for (let i = 0; i < F; i++) { const a = i / F; raw[i] = raw[i] * a + raw[len + i] * (1 - a); }
      buf.getChannelData(ch).set(raw.subarray(0, len));
    }
    A.buffers[type] = buf;
    return buf;
  }

  function startNoise() {
    if (!ensure()) return;
    stopNoise(true);
    const st = S().audio;
    const src = A.ctx.createBufferSource();
    src.buffer = noiseBuffer(st.noiseType);
    src.loop = true;
    const g = A.ctx.createGain();
    g.gain.value = 0;
    src.connect(g).connect(A.master);
    src.start();
    g.gain.setTargetAtTime(st.noiseVol * 0.8, A.ctx.currentTime, 0.35);
    A.noise = { src, g };
    afterChange();
  }
  function stopNoise(immediate) {
    if (!A.noise) return;
    const { src, g } = A.noise;
    A.noise = null;
    const t = A.ctx.currentTime;
    g.gain.cancelScheduledValues(t);
    g.gain.setTargetAtTime(0, t, immediate ? 0.02 : 0.3);
    setTimeout(() => { try { src.stop(); src.disconnect(); g.disconnect(); } catch (e) { /* уже остановлен */ } }, immediate ? 120 : 1400);
    afterChange();
  }

  function startBeat() {
    if (!ensure()) return;
    stopBeat(true);
    const st = S().audio;
    const hz = BEATS[st.beat].hz;
    const merger = A.ctx.createChannelMerger(2);
    const oL = A.ctx.createOscillator(), oR = A.ctx.createOscillator();
    oL.type = 'sine'; oR.type = 'sine';
    oL.frequency.value = st.carrier;
    oR.frequency.value = st.carrier + hz;
    oL.connect(merger, 0, 0);
    oR.connect(merger, 0, 1);
    const g = A.ctx.createGain();
    g.gain.value = 0;
    merger.connect(g).connect(A.master);
    oL.start(); oR.start();
    g.gain.setTargetAtTime(st.beatVol * 0.45, A.ctx.currentTime, 0.4);
    A.beat = { oL, oR, g, merger };
    afterChange();
  }
  function stopBeat(immediate) {
    if (!A.beat) return;
    const { oL, oR, g, merger } = A.beat;
    A.beat = null;
    const t = A.ctx.currentTime;
    g.gain.cancelScheduledValues(t);
    g.gain.setTargetAtTime(0, t, immediate ? 0.02 : 0.3);
    setTimeout(() => { try { oL.stop(); oR.stop(); merger.disconnect(); g.disconnect(); } catch (e) { /* уже остановлен */ } }, immediate ? 120 : 1400);
    afterChange();
  }

  function retune() {
    if (!A.beat) return;
    const st = S().audio;
    const t = A.ctx.currentTime;
    A.beat.oL.frequency.setTargetAtTime(st.carrier, t, 0.08);
    A.beat.oR.frequency.setTargetAtTime(st.carrier + BEATS[st.beat].hz, t, 0.08);
    A.beat.g.gain.setTargetAtTime(st.beatVol * 0.45, t, 0.1);
  }

  /* ---------- Колокольчик (конец фазы таймера) ---------- */
  function chime(kind = 'end') {
    if (!ensure()) return;
    const t = A.ctx.currentTime;
    const base = kind === 'start' ? 660 : 528;
    [1, 2.76, 5.4].forEach((mult, i) => {
      const o = A.ctx.createOscillator();
      const g = A.ctx.createGain();
      o.type = 'sine';
      o.frequency.value = base * mult;
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(0.22 / (i + 1), t + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 2.2 - i * 0.4);
      o.connect(g).connect(A.ctx.destination);
      o.start(t);
      o.stop(t + 2.4);
    });
  }

  /* ---------- Осциллограф ---------- */
  function drawViz() {
    const cv = U.byId('aud-viz');
    if (!cv) return;
    const ctx2 = cv.getContext('2d');
    const dpr = window.devicePixelRatio || 1;
    const W = cv.clientWidth, H = cv.clientHeight;
    if (cv.width !== Math.round(W * dpr) || cv.height !== Math.round(H * dpr)) { cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr); }
    ctx2.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx2.clearRect(0, 0, W, H);
    // сетка
    ctx2.strokeStyle = U.color('ink', 0.06);
    ctx2.lineWidth = 1;
    for (let x = 0; x < W; x += 28) { ctx2.beginPath(); ctx2.moveTo(x, 0); ctx2.lineTo(x, H); ctx2.stroke(); }
    ctx2.beginPath(); ctx2.moveTo(0, H / 2); ctx2.lineTo(W, H / 2); ctx2.stroke();
    const playing = A.noise || A.beat;
    if (!A.analyser || !playing) {
      ctx2.fillStyle = U.color('muted', 0.8);
      ctx2.font = '12px Inter, sans-serif';
      ctx2.textAlign = 'center';
      ctx2.fillText('Осциллограф появится при включении звука', W / 2, H / 2 - 8);
      return;
    }
    const data = new Float32Array(A.analyser.fftSize);
    A.analyser.getFloatTimeDomainData(data);
    let peak = 0.02;
    for (let i = 0; i < data.length; i++) peak = Math.max(peak, Math.abs(data[i]));
    const k = (H * 0.42) / peak;
    const grad = ctx2.createLinearGradient(0, 0, W, 0);
    grad.addColorStop(0, U.color('accent'));
    grad.addColorStop(1, U.color('accent2'));
    ctx2.strokeStyle = grad;
    ctx2.lineWidth = 2;
    ctx2.shadowColor = U.color('accent', 0.8);
    ctx2.shadowBlur = 12;
    ctx2.beginPath();
    const stepX = W / data.length;
    for (let i = 0; i < data.length; i++) {
      const x = i * stepX, y = H / 2 - data[i] * k;
      if (i === 0) ctx2.moveTo(x, y); else ctx2.lineTo(x, y);
    }
    ctx2.stroke();
    ctx2.shadowBlur = 0;
  }
  function vizLoop() {
    drawViz();
    if ((A.noise || A.beat) && NF.app.current === 'focus') A.viz = requestAnimationFrame(vizLoop);
    else A.viz = null;
  }
  function kickViz() {
    if (!A.viz) A.viz = requestAnimationFrame(vizLoop);
  }

  /* ---------- UI ---------- */
  function afterChange() {
    const st = S().audio;
    const nb = U.byId('aud-noise-btn'), bb = U.byId('aud-beat-btn');
    if (nb) {
      nb.innerHTML = A.noise ? U.icon('pause') + '<span>Выключить шум</span>' : U.icon('play') + '<span>Включить шум</span>';
      nb.classList.toggle('btn-primary', !!A.noise);
    }
    if (bb) {
      bb.innerHTML = A.beat ? U.icon('pause') + '<span>Выключить биения</span>' : U.icon('headphones') + '<span>Включить биения</span>';
      bb.classList.toggle('btn-primary', !!A.beat);
    }
    const parts = [];
    if (A.noise) parts.push(`${NOISE_NAMES[st.noiseType]} · ${Math.round(st.noiseVol * 100)}%`);
    if (A.beat) parts.push(`L ${st.carrier} Гц · R ${st.carrier + BEATS[st.beat].hz} Гц → биение ${BEATS[st.beat].hz} Гц`);
    U.setText('aud-readout', parts.length ? '▶ ' + parts.join('  |  ') : 'Звук выключен');
    kickViz();
    NF.bus.emit('audio:changed', audio.isPlaying());
  }

  function syncControls() {
    const st = S().audio;
    U.$$('#aud-noise-type button').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.type === st.noiseType)));
    U.$$('#aud-beat button').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.beat === st.beat)));
    const nv = U.byId('aud-noise-vol'), bv = U.byId('aud-beat-vol'), car = U.byId('aud-carrier');
    nv.value = st.noiseVol; bv.value = st.beatVol; car.value = st.carrier;
    [nv, bv, car].forEach(U.paintRange);
    U.setText('aud-noise-vol-val', Math.round(st.noiseVol * 100) + '%');
    U.setText('aud-beat-vol-val', Math.round(st.beatVol * 100) + '%');
    U.setText('aud-carrier-val', st.carrier + ' Гц');
    U.setText('aud-beat-desc', BEATS[st.beat].desc);
  }

  const audio = {
    BEATS,
    ctx: () => ensure(),
    master: () => (ensure(), A.master),
    noiseBuffer: type => (ensure(), noiseBuffer(type)),
    chime,
    isPlaying: () => !!(A.noise || A.beat),
    startFocusSound() { if (!A.noise) startNoise(); if (!A.beat) startBeat(); },
    stopAll() { stopNoise(false); stopBeat(false); },

    init() {
      syncControls();
      U.byId('aud-noise-btn').addEventListener('click', () => (A.noise ? stopNoise(false) : startNoise()));
      U.byId('aud-beat-btn').addEventListener('click', () => (A.beat ? stopBeat(false) : startBeat()));
      U.byId('aud-noise-type').addEventListener('click', e => {
        const b = e.target.closest('button[data-type]');
        if (!b) return;
        S().audio.noiseType = b.dataset.type;
        NF.store.save();
        syncControls();
        if (A.noise) startNoise(); else afterChange();
      });
      U.byId('aud-beat').addEventListener('click', e => {
        const b = e.target.closest('button[data-beat]');
        if (!b) return;
        S().audio.beat = b.dataset.beat;
        NF.store.save();
        syncControls();
        retune();
        afterChange();
      });
      U.byId('aud-noise-vol').addEventListener('input', e => {
        S().audio.noiseVol = parseFloat(e.target.value);
        NF.store.save();
        syncControls();
        if (A.noise) A.noise.g.gain.setTargetAtTime(S().audio.noiseVol * 0.8, A.ctx.currentTime, 0.08);
        afterChange();
      });
      U.byId('aud-beat-vol').addEventListener('input', e => {
        S().audio.beatVol = parseFloat(e.target.value);
        NF.store.save();
        syncControls();
        retune();
        afterChange();
      });
      U.byId('aud-carrier').addEventListener('input', e => {
        S().audio.carrier = parseInt(e.target.value, 10);
        NF.store.save();
        syncControls();
        retune();
        afterChange();
      });
      NF.bus.on('theme:changed', drawViz);
      afterChange();
    },

    onShow() { drawViz(); kickViz(); }
  };

  NF.audio = audio;
})(window.NF);
