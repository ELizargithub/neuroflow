/* ==========================================================================
   NeuroFlow · modules/mindmap.js  (Модуль 06)
   Neuro Mind Maps — живой граф понятий на canvas. Пузыри-узлы расталкивают
   друг друга, связи работают как пружины, а физика (как в d3-force:
   отталкивание, пружины, притяжение к центру, столкновения, затухание)
   раскладывает карту сама. Узлы можно таскать; при наведении подсвечиваются
   соседи; колесо и щипок — масштаб. Кроме веток дерева можно связывать
   любые два понятия — так карта становится сетью, как в базе заметок.
   ========================================================================== */
(function (NF) {
  'use strict';

  const U = NF.utils;
  const S = () => NF.store.s;
  const M = () => S().mindmap;
  const COLORS = ['c1', 'c2', 'c3', 'c4', 'c5', 'c6'];
  const TAU = Math.PI * 2;
  const reduceMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  /* ---------- Модель карты ---------- */
  function newMap(title) {
    const id = U.uid('n');
    return { title, root: id, nodes: { [id]: { id, label: title, parent: null, children: [], note: '', collapsed: false } }, links: [], updated: Date.now() };
  }
  function addNode(map, parentId, label, note) {
    const id = U.uid('n');
    map.nodes[id] = { id, label, parent: parentId, children: [], note: note || '', collapsed: false };
    map.nodes[parentId].children.push(id);
    return id;
  }
  function fromTree(title, branches) {
    const map = newMap(title);
    branches.forEach(b => {
      const bid = addNode(map, map.root, b.title, b.note);
      (b.children || []).forEach(c => (typeof c === 'string' ? addNode(map, bid, c) : addNode(map, bid, c.title, c.note)));
    });
    return map;
  }
  const depthOf = (map, id) => { let d = 0, n = map.nodes[id]; while (n && n.parent) { d++; n = map.nodes[n.parent]; } return d; };
  const countDesc = (map, id) => map.nodes[id].children.reduce((s, c) => s + 1 + countDesc(map, c), 0);
  const maxDepth = (map, id, d = 0) => { const n = map.nodes[id]; return n.collapsed || !n.children.length ? d : Math.max(...n.children.map(c => maxDepth(map, c, d + 1))); };
  function removeNode(map, id) {
    const n = map.nodes[id];
    if (!n || !n.parent) return;
    n.children.slice().forEach(c => removeNode(map, c));
    const p = map.nodes[n.parent];
    p.children = p.children.filter(c => c !== id);
    delete map.nodes[id];
  }
  const linksOf = map => (map.links || (map.links = []));
  const linked = (map, a, b) => linksOf(map).some(l => (l.a === a && l.b === b) || (l.a === b && l.b === a));
  // Узлы, видимые с учётом свёрнутых веток, в порядке обхода от центра
  function visibleIds(map) {
    const out = [];
    (function walk(id) { out.push(id); const n = map.nodes[id]; if (!n.collapsed) n.children.forEach(walk); })(map.root);
    return out;
  }

  /* ---------- Физика графа (без DOM — её проверяют отдельно) ---------- */
  const ALPHA_MIN = 0.002;
  const ALPHA_DECAY = 1 - Math.pow(0.001, 1 / 300);   // как в d3: ~300 шагов до покоя
  const VELOCITY_DECAY = 0.6;
  const CHARGE = 170;        // сила отталкивания
  const GRAVITY = 0.035;     // притяжение к центру, чтобы граф не расползался
  const DIST_MAX2 = 420 * 420;   // дальше отталкивания нет: у больших карт оно иначе копится и растягивает ветки
  const physics = {
    radius(map, id, depth) {
      const n = map.nodes[id];
      const base = depth === 0 ? 22 : depth === 1 ? 14 : 9;
      return base + Math.min(6, Math.sqrt(n.children.length) * 1.6) + (n.collapsed && n.children.length ? 2 : 0);
    },
    /** Узлы и связи симуляции; prev — текущие позиции, новые узлы появляются у родителя. */
    build(map, prev, rand = Math.random) {
      const ids = visibleIds(map);
      const index = {};
      const nodes = [];
      ids.forEach(id => {
        const n = map.nodes[id], depth = depthOf(map, id);
        const parent = n.parent ? nodes[index[n.parent]] : null;
        const color = depth === 0 ? 'accent' : depth === 1 ? COLORS[map.nodes[map.root].children.indexOf(id) % COLORS.length] : parent.color;
        const node = { id, depth, r: physics.radius(map, id, depth), color, x: 0, y: 0, vx: 0, vy: 0, fx: null, fy: null, w: depth === 0 ? 2 : depth === 1 ? 1.4 : 1 };
        const old = prev && prev[id];
        if (old) Object.assign(node, { x: old.x, y: old.y, vx: old.vx, vy: old.vy });
        else if (Number.isFinite(n.x) && Number.isFinite(n.y)) { node.x = n.x; node.y = n.y; }
        else if (parent) {
          // новый узел — рядом с родителем, в сторону от центра, с небольшим разбросом
          const k = map.nodes[n.parent].children.indexOf(id);
          const away = Math.atan2(parent.y, parent.x) || 0;
          const ang = parent.depth === 0 ? (k / Math.max(1, map.nodes[n.parent].children.length)) * TAU - Math.PI / 2 : away + (k - (map.nodes[n.parent].children.length - 1) / 2) * 0.55;
          const dist = parent.depth === 0 ? 120 : 70;
          node.x = parent.x + Math.cos(ang) * dist + (rand() - 0.5) * 8;
          node.y = parent.y + Math.sin(ang) * dist + (rand() - 0.5) * 8;
        }
        index[id] = nodes.length;
        nodes.push(node);
      });
      const degree = new Array(nodes.length).fill(0);
      const edges = [];
      const restLen = (s, t) => s.r + t.r + (s.depth === 0 || t.depth === 0 ? 85 : s.depth === 1 || t.depth === 1 ? 46 : 36);
      ids.forEach(id => {
        const n = map.nodes[id];
        if (!n.parent || index[n.parent] == null) return;
        edges.push({ s: index[n.parent], t: index[id], k: 0.7, cross: false });
      });
      linksOf(map).forEach(l => {
        if (index[l.a] == null || index[l.b] == null) return;
        edges.push({ s: index[l.a], t: index[l.b], k: 0.12, cross: true });
      });
      edges.forEach(e => { degree[e.s]++; degree[e.t]++; });
      edges.forEach(e => {
        const s = nodes[e.s], t = nodes[e.t];
        e.len = e.cross ? restLen(s, t) + 90 : restLen(s, t);
        e.bias = degree[e.s] / (degree[e.s] + degree[e.t]);   // лёгкий узел двигается сильнее
      });
      return { nodes, edges, index, alpha: 1, alphaTarget: 0, rand };
    },
    /** Один шаг симуляции. */
    step(st) {
      const { nodes, edges } = st;
      const a = st.alpha, n = nodes.length;
      // пружины связей
      for (const e of edges) {
        const s = nodes[e.s], t = nodes[e.t];
        let dx = t.x + t.vx - s.x - s.vx, dy = t.y + t.vy - s.y - s.vy;
        const l = Math.hypot(dx, dy) || 1e-6;
        const f = ((l - e.len) / l) * a * e.k;
        dx *= f; dy *= f;
        t.vx -= dx * e.bias; t.vy -= dy * e.bias;
        s.vx += dx * (1 - e.bias); s.vy += dy * (1 - e.bias);
      }
      // отталкивание и столкновения: каждая пара один раз
      for (let i = 0; i < n; i++) {
        const p = nodes[i];
        for (let j = i + 1; j < n; j++) {
          const q = nodes[j];
          let dx = q.x - p.x, dy = q.y - p.y;
          let d2 = dx * dx + dy * dy;
          if (d2 > DIST_MAX2) continue;
          if (d2 < 1e-6) { dx = (st.rand() - 0.5) * 1e-3; dy = (st.rand() - 0.5) * 1e-3; d2 = dx * dx + dy * dy; }
          const f = (CHARGE * a) / Math.max(d2, 25);
          p.vx -= dx * f * q.w; p.vy -= dy * f * q.w;
          q.vx += dx * f * p.w; q.vy += dy * f * p.w;
          const min = p.r + q.r + 6;
          if (d2 < min * min) {
            const d = Math.sqrt(d2);
            const push = ((min - d) / d) * 0.35;
            p.vx -= dx * push; p.vy -= dy * push;
            q.vx += dx * push; q.vy += dy * push;
          }
        }
      }
      // притяжение к центру и движение
      for (const p of nodes) {
        if (p.fx != null) { p.x = p.fx; p.y = p.fy; p.vx = 0; p.vy = 0; continue; }
        const g = GRAVITY * (p.depth === 0 ? 4 : 1) * a;
        p.vx -= p.x * g; p.vy -= p.y * g;
        p.vx *= VELOCITY_DECAY; p.vy *= VELOCITY_DECAY;
        const v = Math.hypot(p.vx, p.vy);
        if (v > 40) { p.vx *= 40 / v; p.vy *= 40 / v; }
        p.x += p.vx; p.y += p.vy;
      }
      st.alpha += (st.alphaTarget - st.alpha) * ALPHA_DECAY;
      return st.alpha;
    }
  };

  /* ---------- Состояние отрисовки ---------- */
  let canvas = null, ctx = null, W = 0, H = 0, dpr = 1;
  let sim = null;
  const view = { x: 0, y: 0, k: 1 };
  let viewTo = null;          // цель плавного перехода вида
  let followFit = 0;          // до этого времени вид следит за растущим графом
  let selected = null, hovered = null, focusMix = 0;
  let drag = null, pan = null, pinch = null, lastTap = null;
  const pointers = new Map();
  let running = false, raf = 0, settledSaved = true;
  const born = {};            // момент появления узла — для анимации «всплытия»
  let pal = {};
  const K_MIN = 0.2, K_MAX = 3;

  function readPalette() {
    pal = {};
    ['accent', 'accent2', 'ink', 'bg0', 'muted', ...COLORS].forEach(c => { pal[c] = U.rgbVar(c).join(','); });
  }
  const rgba = (c, a) => `rgba(${pal[c] || '160,160,160'},${a})`;

  function neighbors(id) {
    const map = M(), n = map.nodes[id];
    const set = new Set([id]);
    if (!n) return set;
    if (n.parent) set.add(n.parent);
    if (!n.collapsed) n.children.forEach(c => set.add(c));
    linksOf(map).forEach(l => { if (l.a === id) set.add(l.b); if (l.b === id) set.add(l.a); });
    return set;
  }

  // «Всплытие» нового пузыря: упругая кривая с небольшим перелётом (easeOutBack)
  const popEase = x => { const c1 = 1.70158, c3 = c1 + 1; return 1 + c3 * Math.pow(x - 1, 3) + c1 * Math.pow(x - 1, 2); };

  /* ---------- Пузырь ---------- */
  function bubble(c, x, y, r, col, alpha, glow, ring) {
    if (glow) {
      const g0 = c.createRadialGradient(x, y, r * 0.5, x, y, r * 2.2);
      g0.addColorStop(0, rgba(col, 0.32 * alpha));
      g0.addColorStop(1, rgba(col, 0));
      c.fillStyle = g0;
      c.beginPath(); c.arc(x, y, r * 2.2, 0, TAU); c.fill();
    }
    // тело с бликом сверху-слева, как у мыльного пузыря
    const g = c.createRadialGradient(x - r * 0.38, y - r * 0.42, r * 0.08, x, y, r);
    g.addColorStop(0, `rgba(255,255,255,${0.85 * alpha})`);
    g.addColorStop(0.28, rgba(col, 0.95 * alpha));
    g.addColorStop(1, rgba(col, 0.62 * alpha));
    c.fillStyle = g;
    c.beginPath(); c.arc(x, y, r, 0, TAU); c.fill();
    c.lineWidth = Math.max(0.6, r * 0.06);
    c.strokeStyle = `rgba(255,255,255,${0.28 * alpha})`;
    c.stroke();
    if (ring) {
      c.lineWidth = 2.5 / view.k;
      c.strokeStyle = rgba('ink', 0.95);
      c.beginPath(); c.arc(x, y, r + 4 / view.k, 0, TAU); c.stroke();
    }
  }

  /* ---------- Кадр ---------- */
  function draw(t) {
    const c = ctx;
    c.setTransform(dpr, 0, 0, dpr, 0, 0);
    c.clearRect(0, 0, W, H);
    if (!sim || !W) return;
    const map = M();
    const focus = (drag && drag.moved && drag.id) || hovered;
    const nb = focus ? neighbors(focus) : null;
    focusMix += ((focus ? 1 : 0) - focusMix) * 0.2;
    const still = reduceMotion();
    // позиции на экране кадра: лёгкое «дыхание» пузырей
    const P = sim.nodes.map((p, i) => {
      const age = born[p.id] ? Math.min(1, Math.max(0, (t - born[p.id]) / 480)) : 1;
      const pop = still || age >= 1 ? 1 : popEase(age);
      const ph = i * 1.7;
      return {
        x: p.x + (still ? 0 : Math.sin(t / 1300 + ph) * 1.4),
        y: p.y + (still ? 0 : Math.cos(t / 1700 + ph) * 1.4),
        r: p.r * Math.max(0.05, pop) * (still ? 1 : 1 + Math.sin(t / 900 + ph) * 0.025)
      };
    });
    c.setTransform(dpr * view.k, 0, 0, dpr * view.k, dpr * view.x, dpr * view.y);
    // связи
    for (const e of sim.edges) {
      const s = sim.nodes[e.s], q = sim.nodes[e.t], ps = P[e.s], pt = P[e.t];
      const lit = nb && (s.id === focus || q.id === focus);
      const a = (e.cross ? 0.55 : 0.42) * (lit ? 1.6 : nb ? 1 - 0.85 * focusMix : 1);
      c.strokeStyle = rgba(e.cross ? 'accent2' : q.color, Math.min(1, a));
      c.lineWidth = (lit ? 2.2 : e.cross ? 1.3 : 1.2) / view.k;
      c.setLineDash(e.cross ? [6 / view.k, 5 / view.k] : []);
      c.beginPath(); c.moveTo(ps.x, ps.y); c.lineTo(pt.x, pt.y); c.stroke();
    }
    c.setLineDash([]);
    // пузыри
    sim.nodes.forEach((p, i) => {
      const dim = nb && !nb.has(p.id) ? 1 - 0.78 * focusMix : 1;
      bubble(c, P[i].x, P[i].y, P[i].r, p.color, dim, p.depth <= 1 || p.id === focus || p.id === selected, p.id === selected);
    });
    // подписи — в экранных координатах, чтобы текст не расплывался при масштабе
    c.setTransform(dpr, 0, 0, dpr, 0, 0);
    c.textAlign = 'center';
    c.textBaseline = 'top';
    c.lineJoin = 'round';
    sim.nodes.forEach((p, i) => {
      const n = map.nodes[p.id];
      if (!n) return;
      const near = nb && nb.has(p.id);
      let a = p.depth === 0 ? 1 : p.depth === 1 ? U.clamp((view.k - 0.3) / 0.2, 0, 1) : U.clamp((view.k - 0.62) / 0.25, 0, 1);
      if (p.id === selected || (near && focusMix > 0.3)) a = 1;
      else if (nb) a *= 1 - 0.8 * focusMix;
      if (a < 0.03) return;
      const sx = view.x + P[i].x * view.k, sy = view.y + (P[i].y + P[i].r) * view.k + 6;
      if (sx < -150 || sx > W + 150 || sy < -40 || sy > H + 40) return;
      let label = String(n.label || '…');
      if (label.length > 30) label = label.slice(0, 29) + '…';
      if (n.collapsed && n.children.length) label += `  +${countDesc(map, p.id)}`;
      c.font = p.depth === 0 ? '700 15px Inter, sans-serif' : p.depth === 1 ? '600 13px Inter, sans-serif' : '500 12px Inter, sans-serif';
      c.globalAlpha = a;
      c.strokeStyle = rgba('bg0', 0.85);
      c.lineWidth = 4;
      c.strokeText(label, sx, sy);
      c.fillStyle = rgba('ink', p.depth <= 1 || near ? 1 : 0.86);
      c.fillText(label, sx, sy);
      c.globalAlpha = 1;
    });
  }

  function frame(t) {
    raf = 0;
    if (!running) return;
    if (sim) {
      const hot = sim.alpha > ALPHA_MIN || (drag && drag.moved);
      if (hot) {
        physics.step(sim);
        if (sim.alpha > 0.4) physics.step(sim);
        settledSaved = false;
      } else if (!settledSaved) { savePositions(); settledSaved = true; }
    }
    // пока граф раскладывается, вид следит за ним; дольше 6 секунд — нет, чтобы не спорить с пользователем
    if (followFit && t < followFit && (t < followFit - 4500 || (sim && sim.alpha > 0.02))) viewTo = fitView();
    else if (followFit) followFit = 0;
    if (viewTo) {
      const q = reduceMotion() ? 1 : 0.16;
      view.x += (viewTo.x - view.x) * q; view.y += (viewTo.y - view.y) * q; view.k += (viewTo.k - view.k) * q;
      if (Math.abs(viewTo.x - view.x) < 0.3 && Math.abs(viewTo.y - view.y) < 0.3 && Math.abs(viewTo.k - view.k) < 0.001 && !followFit) { Object.assign(view, viewTo); viewTo = null; }
    }
    draw(t);
    // при «меньше движения» после остановки физики кадры не нужны, пока нет действий
    const busy = !reduceMotion() || (sim && sim.alpha > ALPHA_MIN) || drag || pan || pinch || viewTo || Math.abs(focusMix - (hovered ? 1 : 0)) > 0.01;
    if (busy) raf = requestAnimationFrame(frame);
  }
  function kick() { if (running && !raf) raf = requestAnimationFrame(frame); }
  function start() {
    if (running) return;
    running = true;
    resize();
    kick();
  }
  function stop() { running = false; if (raf) cancelAnimationFrame(raf); raf = 0; }

  /** Устоявшиеся позиции сохраняем в карту: при следующем открытии граф не «перетряхивается». */
  function savePositions() {
    const map = M();
    if (!sim || !map) return;
    sim.nodes.forEach(p => { const n = map.nodes[p.id]; if (n) { n.x = Math.round(p.x); n.y = Math.round(p.y); } });
    NF.store.save();
  }

  function resize() {
    if (!canvas) return;
    const r = canvas.getBoundingClientRect();
    if (!r.width || !r.height) return;
    dpr = Math.min(2, window.devicePixelRatio || 1);
    const oldW = W, oldH = H;
    W = r.width; H = r.height;
    canvas.width = Math.round(W * dpr);
    canvas.height = Math.round(H * dpr);
    if (!oldW && sim) Object.assign(view, fitView());
    else if (oldW && (oldW !== W || oldH !== H)) {
      // при смене размера холста центр карты остаётся в центре
      const dx = (W - oldW) / 2, dy = (H - oldH) / 2;
      view.x += dx; view.y += dy;
      if (viewTo) { viewTo.x += dx; viewTo.y += dy; }
    }
    kick();
  }

  /* ---------- Вид: масштаб и вписывание ---------- */
  function fitView() {
    if (!sim || !sim.nodes.length || !W) return Object.assign({}, view);
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    sim.nodes.forEach(p => {
      minX = Math.min(minX, p.x - p.r - 30); maxX = Math.max(maxX, p.x + p.r + 30);
      minY = Math.min(minY, p.y - p.r - 10); maxY = Math.max(maxY, p.y + p.r + 28);
    });
    const pad = 40;
    const k = U.clamp(Math.min((W - pad * 2) / Math.max(1, maxX - minX), (H - pad * 2) / Math.max(1, maxY - minY)), K_MIN, 1.6);
    return { x: W / 2 - ((minX + maxX) / 2) * k, y: H / 2 - ((minY + maxY) / 2) * k, k };
  }
  function fit(animate = true) {
    if (!animate) { Object.assign(view, fitView()); viewTo = null; } else viewTo = fitView();
    kick();
  }
  function zoomAt(px, py, factor) {
    const base = viewTo || view;
    const nk = U.clamp(base.k * factor, K_MIN, K_MAX);
    viewTo = { x: px - (px - base.x) * (nk / base.k), y: py - (py - base.y) * (nk / base.k), k: nk };
    followFit = 0;
    kick();
  }
  /** Если узел ушёл за край сцены — плавно подвинуть вид к нему. */
  function ensureVisible(id) {
    const p = sim && sim.nodes[sim.index[id]];
    if (!p || !W) return;
    const sx = view.x + p.x * view.k, sy = view.y + p.y * view.k;
    if (sx < 60 || sy < 50 || sx > W - 60 || sy > H - 60) { viewTo = { x: W / 2 - p.x * view.k, y: H / 2 - p.y * view.k, k: view.k }; kick(); }
  }
  function nodeAt(sx, sy) {
    if (!sim) return null;
    const x = (sx - view.x) / view.k, y = (sy - view.y) / view.k;
    let best = null, bd = Infinity;
    for (const p of sim.nodes) {
      const d = Math.hypot(p.x - x, p.y - y);
      if (d <= p.r + 6 / view.k && d < bd) { best = p; bd = d; }
    }
    return best;
  }

  /* ---------- Перестроение после правок ---------- */
  function render(reheat = 0.35) {
    const map = M();
    if (!map) return;
    const prev = {};
    if (sim) sim.nodes.forEach(p => { prev[p.id] = p; });
    const next = physics.build(map, sim ? prev : null);
    const now = performance.now();
    next.nodes.forEach(p => { if (sim && !prev[p.id]) born[p.id] = now; });
    next.alpha = sim ? Math.max(sim.alpha, reheat) : 1;
    sim = next;
    if (hovered && sim.index[hovered] == null) hovered = null;
    if (selected && !map.nodes[selected]) selected = null;
    renderInspector();
    renderStats();
    renderOutline();
    kick();
  }

  /* ---------- Действия ---------- */
  function commit(reheat) { M().updated = Date.now(); NF.store.save(); render(reheat); }

  function select(id) {
    selected = id;
    renderInspector();
    kick();
  }
  function addChild(pid) {
    const map = M();
    const parent = map.nodes[pid || selected || map.root];
    if (!parent) return;
    if (parent.collapsed) parent.collapsed = false;
    const id = addNode(map, parent.id, 'Новая идея');
    countAdded();
    selected = id;
    commit(0.5);
    setTimeout(() => { const inp = U.byId('mm-sel-label'); inp.focus(); inp.select(); }, 60);
    setTimeout(() => ensureVisible(id), 600);
  }
  function addSibling() {
    const map = M();
    const n = map.nodes[selected];
    if (!n || !n.parent) return addChild(map.root);
    addChild(n.parent);
  }
  function countAdded() {
    const g = S().game;
    g.nodesAdded = (g.nodesAdded || 0) + 1;
    if (g.nodesAdded >= 10) NF.game.unlock('mapper');
  }
  function del() {
    const map = M();
    const n = map.nodes[selected];
    if (!n || !n.parent) return;
    const parent = n.parent;
    removeNode(map, selected);
    map.links = linksOf(map).filter(l => map.nodes[l.a] && map.nodes[l.b]);
    selected = parent;
    commit(0.4);
  }
  function toggleCollapse() {
    const n = M().nodes[selected];
    if (!n || !n.children.length) return;
    n.collapsed = !n.collapsed;
    commit(0.5);
  }
  function toggleLink(a, b) {
    const map = M();
    if (!map.nodes[a] || !map.nodes[b] || a === b) return;
    if (map.nodes[a].parent === b || map.nodes[b].parent === a) { U.toast('Эти понятия уже связаны веткой.', { icon: '🕸️' }); return; }
    if (linked(map, a, b)) {
      map.links = linksOf(map).filter(l => !((l.a === a && l.b === b) || (l.a === b && l.b === a)));
      U.toast(`Связь «${map.nodes[a].label}» — «${map.nodes[b].label}» удалена.`, { icon: '✂️' });
    } else {
      linksOf(map).push({ a, b });
      U.toast(`Связано: «${map.nodes[a].label}» — «${map.nodes[b].label}».`, { icon: '🔗' });
    }
    commit(0.45);
  }
  function setMap(map, focusId) {
    S().mindmap = map;
    selected = focusId || null;
    hovered = null;
    sim = null;
    Object.keys(born).forEach(k => delete born[k]);
    NF.store.save();
    render(1);
    if (W) Object.assign(view, fitView());
    followFit = performance.now() + 6000;   // вид следит за раскрывающимся графом
  }
  function loadPreset(id) {
    const p = NF.content.MINDMAPS.find(x => x.id === id) || NF.content.MINDMAPS[0];
    setMap(fromTree(p.title, p.children));
  }

  /* ---------- Экспорт в SVG ---------- */
  function exportSVG() {
    if (!sim || !sim.nodes.length) return;
    const map = M();
    const xml = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    sim.nodes.forEach(p => { minX = Math.min(minX, p.x - p.r - 90); maxX = Math.max(maxX, p.x + p.r + 90); minY = Math.min(minY, p.y - p.r - 20); maxY = Math.max(maxY, p.y + p.r + 40); });
    const w = maxX - minX, h = maxY - minY;
    const cols = [...new Set(sim.nodes.map(p => p.color))];
    const defs = cols.map(c => `<radialGradient id="g-${c}" cx="32%" cy="30%" r="75%"><stop offset="0" stop-color="#fff" stop-opacity=".85"/><stop offset=".3" stop-color="rgb(${pal[c]})" stop-opacity=".95"/><stop offset="1" stop-color="rgb(${pal[c]})" stop-opacity=".62"/></radialGradient>`).join('');
    const lines = sim.edges.map(e => {
      const s = sim.nodes[e.s], t = sim.nodes[e.t];
      return `<line x1="${s.x.toFixed(1)}" y1="${s.y.toFixed(1)}" x2="${t.x.toFixed(1)}" y2="${t.y.toFixed(1)}" stroke="rgb(${pal[e.cross ? 'accent2' : t.color]})" stroke-opacity="${e.cross ? 0.6 : 0.45}" stroke-width="1.4"${e.cross ? ' stroke-dasharray="6 5"' : ''}/>`;
    }).join('');
    const circles = sim.nodes.map(p => `<circle cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="${p.r.toFixed(1)}" fill="url(#g-${p.color})"/>`).join('');
    const texts = sim.nodes.map(p => {
      const n = map.nodes[p.id];
      const size = p.depth === 0 ? 15 : p.depth === 1 ? 13 : 12;
      return `<text x="${p.x.toFixed(1)}" y="${(p.y + p.r + 6 + size).toFixed(1)}" text-anchor="middle" font-family="Inter, sans-serif" font-size="${size}" font-weight="${p.depth === 0 ? 700 : p.depth === 1 ? 600 : 500}" fill="rgb(${pal.ink})" stroke="rgb(${pal.bg0})" stroke-width="4" stroke-opacity=".85" paint-order="stroke">${xml(n ? n.label : '')}</text>`;
    }).join('');
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${minX.toFixed(1)} ${minY.toFixed(1)} ${w.toFixed(1)} ${h.toFixed(1)}" width="${Math.round(w)}" height="${Math.round(h)}"><defs>${defs}</defs><rect x="${minX.toFixed(1)}" y="${minY.toFixed(1)}" width="${w.toFixed(1)}" height="${h.toFixed(1)}" fill="rgb(${pal.bg0})"/>${lines}${circles}${texts}</svg>`;
    const name = (map.nodes[map.root].label || 'mindmap').replace(/[\\/:*?"<>|]+/g, '_').slice(0, 50);
    U.download(`${name}.svg`, svg, 'image/svg+xml;charset=utf-8');
    U.toast('Граф сохранён в SVG — откроется в браузере, Figma или Inkscape.', { icon: '🕸️' });
  }

  /* ---------- Инспектор, статистика, текстовая версия ---------- */
  function renderInspector() {
    const map = M();
    const n = selected && map.nodes[selected];
    ['mm-sel-label', 'mm-sel-note', 'mm-add-child', 'mm-add-sibling', 'mm-collapse', 'mm-delete', 'mm-link-select', 'mm-link-add'].forEach(id => { U.byId(id).disabled = !n; });
    if (!n) {
      U.byId('mm-sel-label').value = '';
      U.byId('mm-sel-note').value = '';
      U.setText('mm-sel-depth', 'не выбран');
      U.byId('mm-links').innerHTML = '<span class="text-xs text-muted">Выберите пузырь на графе.</span>';
      U.byId('mm-link-select').innerHTML = '';
      return;
    }
    const d = depthOf(map, n.id);
    if (document.activeElement !== U.byId('mm-sel-label')) U.byId('mm-sel-label').value = n.label;
    if (document.activeElement !== U.byId('mm-sel-note')) U.byId('mm-sel-note').value = n.note || '';
    U.setText('mm-sel-depth', d === 0 ? 'центр' : `уровень ${d}`);
    U.byId('mm-delete').disabled = d === 0;
    U.byId('mm-add-sibling').disabled = d === 0;
    U.byId('mm-collapse').disabled = !n.children.length;
    U.byId('mm-collapse').querySelector('span').textContent = n.collapsed ? 'Развернуть' : 'Свернуть';
    const mine = linksOf(map).filter(l => l.a === n.id || l.b === n.id).map(l => (l.a === n.id ? l.b : l.a)).filter(id => map.nodes[id]);
    U.byId('mm-links').innerHTML = mine.length
      ? mine.map(id => `<span class="chip">${U.escape(map.nodes[id].label)}<button class="text-muted ml-1" data-unlink="${id}" aria-label="Удалить связь">✕</button></span>`).join('')
      : '<span class="text-xs text-muted">Связей с другими понятиями пока нет.</span>';
    const options = Object.values(map.nodes)
      .filter(x => x.id !== n.id && x.parent !== n.id && n.parent !== x.id && !mine.includes(x.id))
      .sort((a, b) => a.label.localeCompare(b.label, 'ru'));
    U.byId('mm-link-select').innerHTML = options.length
      ? options.map(x => `<option value="${x.id}">${U.escape(x.label)}</option>`).join('')
      : '<option value="">нет подходящих понятий</option>';
    U.byId('mm-link-add').disabled = !options.length;
  }
  function renderStats() {
    const map = M();
    const nodes = Object.values(map.nodes);
    const notes = nodes.filter(n => (n.note || '').trim()).length;
    const links = linksOf(map).length;
    U.setText('mm-stats', `${nodes.length} ${U.plural(nodes.length, 'узел', 'узла', 'узлов')} · глубина ${maxDepth(map, map.root)} · связей между понятиями: ${links} · с заметками: ${notes}`);
  }
  // Текстовая версия графа для экранных читалок: холст им недоступен
  function renderOutline() {
    const map = M();
    const box = U.byId('mm-outline');
    if (!box) return;
    box.innerHTML = visibleIds(map).map(id => {
      const n = map.nodes[id];
      return `<li>${'— '.repeat(depthOf(map, id))}${U.escape(n.label)}${n.note ? ': ' + U.escape(n.note) : ''}</li>`;
    }).join('');
  }

  /* ---------- Публичное API ---------- */
  const mindmap = {
    core: { physics, newMap, addNode, fromTree, visibleIds, ALPHA_MIN },

    /** Где узел сейчас на холсте (координаты относительно холста) — для поиска по графу и проверок. */
    screenOf(id) {
      const p = sim && sim.nodes[sim.index[id]];
      return p ? { x: view.x + p.x * view.k, y: view.y + p.y * view.k, r: p.r * view.k } : null;
    },

    fromNotebook() {
      const src = NF.notebook.getSource();
      if ((src.text.match(/[A-Za-zА-Яа-яЁё]+/g) || []).length < 40) {
        U.toast('Сначала добавьте текст лекции в Neuro-Notebook (или выберите демо-шаблон).', { type: 'warn' });
        NF.app.go('notebook');
        return;
      }
      const branches = NF.nlp.conceptGraph(src.text, 5, 3, src.title);
      if (!branches.length) { U.toast('Не удалось выделить понятия из текста.', { type: 'warn' }); return; }
      const title = src.title.split(/[:.]/)[0].slice(0, 40);
      NF.app.go('mindmap');
      setMap(fromTree(title, branches));
      U.toast(`Граф построен из конспекта: ${branches.length} ветвей. В заметках узлов — исходные предложения.`, { title: 'Mind Map × Notebook', icon: '🕸️' });
    },

    init() {
      canvas = U.byId('mm-canvas');
      ctx = canvas.getContext('2d');
      readPalette();
      U.byId('mm-preset').innerHTML = NF.content.MINDMAPS.map(m => `<option value="${m.id}">${U.escape(m.title)}</option>`).join('');
      if (!M() || !M().nodes || !M().nodes[M().root]) S().mindmap = fromTree(NF.content.MINDMAPS[0].title, NF.content.MINDMAPS[0].children);
      linksOf(M());

      U.byId('mm-load').addEventListener('click', () => loadPreset(U.byId('mm-preset').value));
      U.byId('mm-from-nb').addEventListener('click', () => mindmap.fromNotebook());
      U.byId('mm-new').addEventListener('click', () => {
        const map = newMap('Новая тема');
        setMap(map, map.root);
        setTimeout(() => { const i = U.byId('mm-sel-label'); i.focus(); i.select(); }, 60);
      });
      U.byId('mm-export').addEventListener('click', exportSVG);
      U.byId('mm-zoom-in').addEventListener('click', () => zoomAt(W / 2, H / 2, 1.25));
      U.byId('mm-zoom-out').addEventListener('click', () => zoomAt(W / 2, H / 2, 1 / 1.25));
      U.byId('mm-fit').addEventListener('click', () => fit(true));
      U.byId('mm-add-child').addEventListener('click', () => addChild());
      U.byId('mm-add-sibling').addEventListener('click', addSibling);
      U.byId('mm-delete').addEventListener('click', del);
      U.byId('mm-collapse').addEventListener('click', toggleCollapse);
      U.byId('mm-link-add').addEventListener('click', () => { const b = U.byId('mm-link-select').value; if (selected && b) toggleLink(selected, b); });
      U.byId('mm-links').addEventListener('click', e => { const b = e.target.closest('[data-unlink]'); if (b && selected) toggleLink(selected, b.dataset.unlink); });
      U.byId('mm-sel-label').addEventListener('input', e => {
        const n = M().nodes[selected];
        if (!n) return;
        n.label = e.target.value.slice(0, 60) || '…';
        if (!n.parent) M().title = n.label;
        M().updated = Date.now();
        NF.store.save();
        renderOutline();
        kick();
      });
      U.byId('mm-sel-label').addEventListener('change', () => renderInspector());
      U.byId('mm-sel-note').addEventListener('input', e => { const n = M().nodes[selected]; if (n) { n.note = e.target.value; NF.store.save(); renderStats(); } });
      U.byId('mm-sel-label').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); canvas.focus(); } });

      // Указатель: выбор, перетаскивание узлов, панорама, щипок, двойное касание
      const local = e => { const r = canvas.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
      canvas.addEventListener('pointerdown', e => {
        canvas.focus({ preventScroll: true });
        const pt = local(e);
        pointers.set(e.pointerId, pt);
        try { canvas.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
        if (pointers.size === 2) {
          if (drag) { drag.node.fx = drag.node.fy = null; sim.alphaTarget = 0; drag = null; }
          pan = null;
          const [a, b] = [...pointers.values()];
          pinch = { d0: Math.hypot(a.x - b.x, a.y - b.y) || 1, k0: view.k, x0: view.x, y0: view.y, cx: (a.x + b.x) / 2, cy: (a.y + b.y) / 2 };
          return;
        }
        const hit = nodeAt(pt.x, pt.y);
        followFit = 0;
        viewTo = null;
        if (hit) {
          if (e.shiftKey && selected && selected !== hit.id) { toggleLink(selected, hit.id); return; }
          drag = { id: hit.id, node: hit, sx: pt.x, sy: pt.y, moved: false };
        } else pan = { sx: pt.x, sy: pt.y, vx: view.x, vy: view.y, moved: false };
        kick();
      });
      canvas.addEventListener('pointermove', e => {
        const pt = local(e);
        if (pointers.has(e.pointerId)) pointers.set(e.pointerId, pt);
        if (pinch && pointers.size === 2) {
          const [a, b] = [...pointers.values()];
          const k = U.clamp(pinch.k0 * Math.hypot(a.x - b.x, a.y - b.y) / pinch.d0, K_MIN, K_MAX);
          view.x = pinch.cx - (pinch.cx - pinch.x0) * (k / pinch.k0);
          view.y = pinch.cy - (pinch.cy - pinch.y0) * (k / pinch.k0);
          view.k = k;
          kick();
          return;
        }
        if (drag) {
          if (!drag.moved && Math.hypot(pt.x - drag.sx, pt.y - drag.sy) > 4) {
            drag.moved = true;
            sim.alphaTarget = 0.3;
            sim.alpha = Math.max(sim.alpha, 0.3);
            canvas.classList.add('dragging');
          }
          if (drag.moved) { drag.node.fx = (pt.x - view.x) / view.k; drag.node.fy = (pt.y - view.y) / view.k; kick(); }
          return;
        }
        if (pan) {
          const dx = pt.x - pan.sx, dy = pt.y - pan.sy;
          if (Math.abs(dx) + Math.abs(dy) > 3) { pan.moved = true; canvas.classList.add('panning'); }
          view.x = pan.vx + dx;
          view.y = pan.vy + dy;
          kick();
          return;
        }
        const hit = nodeAt(pt.x, pt.y);
        const id = hit ? hit.id : null;
        if (id !== hovered) { hovered = id; canvas.classList.toggle('over-node', !!id); kick(); }
      });
      const up = e => {
        pointers.delete(e.pointerId);
        try { canvas.releasePointerCapture(e.pointerId); } catch (err) { /* ignore */ }
        if (pinch) { if (pointers.size < 2) pinch = null; return; }
        const now = performance.now();
        if (drag) {
          const n = drag.node;
          if (drag.moved) { n.fx = n.fy = null; sim.alphaTarget = 0; }
          else if (lastTap && lastTap.id === n.id && now - lastTap.t < 330) { lastTap = null; addChild(n.id); }
          else { lastTap = { id: n.id, t: now }; select(n.id); }
          drag = null;
          canvas.classList.remove('dragging');
        } else if (pan) {
          if (!pan.moved) {
            if (lastTap && lastTap.id === null && now - lastTap.t < 330) { lastTap = null; fit(true); }
            else { lastTap = { id: null, t: now }; if (selected) select(null); }
          }
          pan = null;
          canvas.classList.remove('panning');
        }
        kick();
      };
      canvas.addEventListener('pointerup', up);
      canvas.addEventListener('pointercancel', up);
      canvas.addEventListener('pointerleave', () => { if (!drag && !pan && hovered) { hovered = null; canvas.classList.remove('over-node'); kick(); } });
      canvas.addEventListener('wheel', e => {
        e.preventDefault();
        const pt = local(e);
        zoomAt(pt.x, pt.y, Math.exp(-e.deltaY * 0.0015));
      }, { passive: false });
      canvas.addEventListener('keydown', e => {
        if (!selected) return;
        if (e.key === 'Tab') { e.preventDefault(); addChild(); }
        else if (e.key === 'Enter') { e.preventDefault(); addSibling(); }
        else if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); del(); }
        else if (e.key === 'F2') { e.preventDefault(); U.byId('mm-sel-label').focus(); }
        else if (e.key === 'Escape') select(null);
      });

      NF.bus.on('theme:changed', () => { readPalette(); kick(); });
      NF.bus.on('view:changed', v => { if (v === 'mindmap') start(); else stop(); });
      document.addEventListener('visibilitychange', () => { if (document.hidden) stop(); else if (NF.app.current === 'mindmap') start(); });
      if (window.ResizeObserver) new ResizeObserver(() => { if (running) resize(); }).observe(canvas);
      else window.addEventListener('resize', U.debounce(() => { if (running) resize(); }, 150));
      render(1);
    },

    onShow() {
      start();
      if (!W) return;
      if (!mindmap._fitted) {
        mindmap._fitted = true;
        Object.assign(view, fitView());
        followFit = performance.now() + 6000;
      }
    }
  };

  NF.mindmap = mindmap;
})(window.NF);
