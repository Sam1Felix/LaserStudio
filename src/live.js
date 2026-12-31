// LaserStudio — live laser view (LaserGRBL style).
// Shows the laser head moving over the drawing while a job runs, painting what has been burned so far,
// and can simulate a job without the machine. Views (Job stage, Design canvas, the small window of the
// running-job box) register an overlay canvas and a mapping G-code mm → screen px: px = A + X·k, py = B − Y·k.
(function () {
  const BURN = '#ffe7a3', HEAD = '#ff3b30';
  const L = {
    st: null,          // { segs, cum, total, bounds, origin, kind:'job'|'sim', done, partial, head, shown, finished, layer, plan, drawn }
    views: new Map(),
    raf: 0,
    simMul: 10,
    onSim: null,
  };

  // ---------------------------------------------------------------- parse
  // Lines are counted like main.js counts them (comments stripped, blank lines dropped), so `acked` matches.
  function parse(gcode) {
    const lines = gcode.split(/\r?\n/).map(l => l.replace(/;.*$/, '').trim()).filter(Boolean);
    const segs = [];
    let x = 0, y = 0, mode = 0, laser = false, s = 0, F = 1000, rel = false;
    let bx0 = Infinity, by0 = Infinity, bx1 = -Infinity, by1 = -Infinity;
    for (let i = 0; i < lines.length; i++) {
      const l = lines[i].toUpperCase();
      if (/G91(?!\d)/.test(l)) rel = true;
      if (/G90(?!\d)/.test(l)) rel = false;
      const g = l.match(/G0*([0123])(?!\d)/); if (g) mode = +g[1] > 1 ? 1 : +g[1];
      if (/M0*[34](?!\d)/.test(l)) laser = true;
      if (/M0*5(?!\d)/.test(l)) laser = false;
      const sm = l.match(/S(-?[\d.]+)/); if (sm) s = +sm[1];
      const fm = l.match(/F([\d.]+)/); if (fm) F = +fm[1] || F;
      const xm = l.match(/X(-?[\d.]+)/), ym = l.match(/Y(-?[\d.]+)/);
      if (!xm && !ym) continue;
      let nx = xm ? +xm[1] : (rel ? 0 : x), ny = ym ? +ym[1] : (rel ? 0 : y);
      if (rel) { nx += x; ny += y; }
      if (nx === x && ny === y) continue;
      const burn = mode === 1 && laser && s > 0;
      segs.push({ x0: x, y0: y, x1: nx, y1: ny, burn, line: i, f: mode === 0 ? 6000 : F, len: Math.hypot(nx - x, ny - y) });
      for (const [a, b] of [[x, y], [nx, ny]]) { bx0 = Math.min(bx0, a); by0 = Math.min(by0, b); bx1 = Math.max(bx1, a); by1 = Math.max(by1, b); }
      x = nx; y = ny;
    }
    if (!segs.length) { bx0 = by0 = -1; bx1 = by1 = 1; }
    // time at the start of each segment (for the simulation)
    const cum = new Float64Array(segs.length + 1);
    for (let i = 0; i < segs.length; i++) cum[i + 1] = cum[i] + segs[i].len / (segs[i].f / 60);
    return { segs, cum, total: cum[segs.length], lines: lines.length, bounds: { x0: bx0, y0: by0, x1: bx1, y1: by1 } };
  }

  // ---------------------------------------------------------------- layers (drawn once / incrementally, in G-code mm)
  function makeLayer(b) {
    const w = Math.max(b.x1 - b.x0, 1), h = Math.max(b.y1 - b.y0, 1);
    const res = Math.min(12, 3200 / Math.max(w, h));
    const c = document.createElement('canvas');
    c.width = Math.ceil(w * res) + 4; c.height = Math.ceil(h * res) + 4;
    const x = c.getContext('2d');
    x.setTransform(res, 0, 0, -res, 2 - b.x0 * res, 2 + b.y1 * res);
    x.lineCap = 'round';
    return { c, x, res, x0: b.x0 - 2 / res, y1: b.y1 + 2 / res };
  }
  function strokeSegs(layer, segs, from, to, color, width) {
    const x = layer.x; x.strokeStyle = color; x.lineWidth = width; x.beginPath();
    for (let i = from; i < to; i++) { const s = segs[i]; if (!s.burn) continue; x.moveTo(s.x0, s.y0); x.lineTo(s.x1, s.y1); }
    x.stroke();
  }
  function lineW(st) { return Math.max(1.2 / st.layer.res, 0.25); }

  // ---------------------------------------------------------------- state
  function begin(gcode, kind, opts = {}) {
    const p = parse(gcode);
    const st = { ...p, kind, origin: opts.origin || 'job', center: opts.center || null, done: 0, partial: null,
      head: [0, 0], shown: null, finished: false, finishedAt: 0, t: 0, paused: false, acked: 0 };
    st.layer = makeLayer(p.bounds);
    st.plan = makeLayer(p.bounds);
    strokeSegs(st.plan, p.segs, 0, p.segs.length, '#ffffff', lineW(st));
    st.drawn = 0;
    L.st = st;
    loop();
    return st;
  }
  function advanceLayer(st) {
    if (st.done > st.drawn) { strokeSegs(st.layer, st.segs, st.drawn, st.done, BURN, lineW(st)); st.drawn = st.done; }
  }

  // real job: find where the head is among the lines GRBL has already accepted
  function trackJob(st) {
    const sp = typeof S !== 'undefined' && S.status && S.status.wpos;
    if (!sp) return;
    st.head = [sp[0], sp[1]];
    const segs = st.segs; let best = -1, bd = Infinity, bt = 0;
    for (let i = st.done; i < segs.length && segs[i].line < Math.max(st.acked, 1); i++) {
      const s = segs[i], dx = s.x1 - s.x0, dy = s.y1 - s.y0, L2 = dx * dx + dy * dy || 1;
      const tt = Math.max(0, Math.min(1, ((sp[0] - s.x0) * dx + (sp[1] - s.y0) * dy) / L2));
      const d = Math.hypot(s.x0 + dx * tt - sp[0], s.y0 + dy * tt - sp[1]);
      if (d < bd - 1e-6) { bd = d; best = i; bt = tt; }
      if (d < 0.02 && tt < 0.999) break; // on this one: don't jump to a later segment that overlaps it
    }
    if (best < 0 || bd > 3) return;
    if (bt >= 0.999) { st.done = best + 1; st.partial = null; }
    else { st.done = best; st.partial = { i: best, t: bt }; }
  }

  function trackSim(st, dt) {
    if (st.paused || st.finished) return;
    st.t = Math.min(st.total, st.t + dt * L.simMul);
    // binary search in cum
    let lo = 0, hi = st.segs.length;
    while (lo < hi) { const m = (lo + hi + 1) >> 1; if (st.cum[m] <= st.t) lo = m; else hi = m - 1; }
    const i = lo;
    if (i >= st.segs.length) { st.done = st.segs.length; st.partial = null; const s = st.segs[st.segs.length - 1]; if (s) st.head = [s.x1, s.y1]; finish(true); return; }
    const s = st.segs[i], seg = st.cum[i + 1] - st.cum[i], tt = seg > 0 ? (st.t - st.cum[i]) / seg : 1;
    st.done = i; st.partial = { i, t: tt };
    st.head = [s.x0 + (s.x1 - s.x0) * tt, s.y0 + (s.y1 - s.y0) * tt];
    L.onSim && L.onSim(st);
  }

  function finish(ok) {
    const st = L.st; if (!st || st.finished) return;
    st.finished = true; st.finishedAt = performance.now();
    if (ok) { st.done = st.segs.length; st.partial = null; advanceLayer(st); }
    L.onSim && st.kind === 'sim' && L.onSim(st);
  }

  // ---------------------------------------------------------------- render
  let last = 0;
  function loop() { if (!L.raf) { last = performance.now(); L.raf = requestAnimationFrame(frame); } }
  function frame(now) {
    L.raf = 0;
    const st = L.st;
    const dt = Math.min(0.1, (now - last) / 1000); last = now;
    if (st) {
      if (st.kind === 'sim') trackSim(st, dt); else if (!st.finished) trackJob(st);
      advanceLayer(st);
      // smooth head (status arrives every 250 ms)
      if (!st.shown || st.kind === 'sim') st.shown = st.head.slice();
      else { st.shown[0] += (st.head[0] - st.shown[0]) * 0.3; st.shown[1] += (st.head[1] - st.shown[1]) * 0.3; }
    }
    for (const v of L.views.values()) drawView(v);
    // keep the finished picture for a while, then fade it away
    if (st && st.kind === 'job' && st.finished && now - st.finishedAt > 20000) { L.st = null; for (const v of L.views.values()) drawView(v); return; }
    if (st) L.raf = requestAnimationFrame(frame);
  }

  function fitCanvas(c) {
    const dpr = devicePixelRatio || 1, r = c.getBoundingClientRect();
    if (!r.width || !r.height) return null;
    const W = Math.round(r.width * dpr), H = Math.round(r.height * dpr);
    if (c.width !== W || c.height !== H) { c.width = W; c.height = H; }
    const x = c.getContext('2d'); x.setTransform(dpr, 0, 0, dpr, 0, 0); x.clearRect(0, 0, r.width, r.height);
    return { x, w: r.width, h: r.height };
  }

  function drawView(v) {
    const c = v.canvas; if (!c.isConnected || !c.offsetParent) return;
    const f = fitCanvas(c); if (!f) return;
    const st = L.st;
    if (!st || (v.accept && !v.accept(st))) return;
    const m = v.map(st, f.w, f.h); if (!m) return;
    const { x } = f, b = st.bounds;
    const P = (X, Y) => [m.A + X * m.k, m.B - Y * m.k];
    const lay = l => [m.A + l.x0 * m.k, m.B - l.y1 * m.k, l.c.width / l.res * m.k, l.c.height / l.res * m.k];
    // dim what is still to do, then the burned part on top
    if (v.dim) { const [l0, t0] = P(b.x0, b.y1), [l1, t1] = P(b.x1, b.y0); x.fillStyle = '#0b0d12a8'; x.fillRect(l0 - 4, t0 - 4, l1 - l0 + 8, t1 - t0 + 8); }
    if (v.plan) { x.globalAlpha = 0.22; x.drawImage(st.plan.c, ...lay(st.plan)); x.globalAlpha = 1; }
    x.save(); x.shadowColor = '#ff9a3d'; x.shadowBlur = v.glow ? 8 : 0; x.drawImage(st.layer.c, ...lay(st.layer)); x.restore();
    // current segment, burned up to the head
    if (st.partial && !st.finished) {
      const s = st.segs[st.partial.i];
      if (s && s.burn) {
        x.strokeStyle = BURN; x.lineWidth = Math.max(1, lineW(st) * m.k); x.lineCap = 'round';
        x.beginPath(); x.moveTo(...P(s.x0, s.y0)); x.lineTo(...P(s.x0 + (s.x1 - s.x0) * st.partial.t, s.y0 + (s.y1 - s.y0) * st.partial.t)); x.stroke();
      }
    }
    if (st.finished || !st.shown) return;
    // laser head: crosshair across the view + glowing dot when firing
    const [hx, hy] = P(st.shown[0], st.shown[1]);
    const cur = st.partial ? st.segs[st.partial.i] : st.segs[Math.min(st.done, st.segs.length - 1)];
    const firing = !!(cur && cur.burn);
    x.strokeStyle = '#ff3b3055'; x.lineWidth = 1; x.setLineDash([4, 4]);
    x.beginPath(); x.moveTo(0, hy + .5); x.lineTo(f.w, hy + .5); x.moveTo(hx + .5, 0); x.lineTo(hx + .5, f.h); x.stroke(); x.setLineDash([]);
    const r = v.small ? 4 : 6;
    x.save();
    if (firing) { x.shadowColor = HEAD; x.shadowBlur = v.small ? 10 : 18; x.fillStyle = '#fff'; x.beginPath(); x.arc(hx, hy, r * 0.55, 0, Math.PI * 2); x.fill(); }
    x.restore();
    x.strokeStyle = HEAD; x.lineWidth = 2; x.beginPath(); x.arc(hx, hy, r + 3, 0, Math.PI * 2); x.stroke();
    x.beginPath(); x.moveTo(hx - r - 8, hy); x.lineTo(hx - r - 1, hy); x.moveTo(hx + r + 1, hy); x.lineTo(hx + r + 8, hy);
    x.moveTo(hx, hy - r - 8); x.lineTo(hx, hy - r - 1); x.moveTo(hx, hy + r + 1); x.lineTo(hx, hy + r + 8); x.stroke();
  }

  // fit the whole job inside a view
  function fitMap(st, w, h, pad = 10) {
    const b = st.bounds, bw = Math.max(b.x1 - b.x0, 1), bh = Math.max(b.y1 - b.y0, 1);
    const k = Math.min((w - pad * 2) / bw, (h - pad * 2) / bh);
    return { A: w / 2 - (b.x0 + b.x1) / 2 * k, B: h / 2 + (b.y0 + b.y1) / 2 * k, k };
  }

  // ---------------------------------------------------------------- public
  window.LIVE = {
    /** a real job started on the machine */
    job(gcode, opts) { return begin(gcode, 'job', opts); },
    progress(acked) { if (L.st && L.st.kind === 'job') L.st.acked = acked; },
    end(ok) { if (L.st && L.st.kind === 'job') finish(ok); },
    /** play a job on screen only, the machine is not touched */
    simulate(gcode, opts) { const st = begin(gcode, 'sim', opts); L.onSim && L.onSim(st); return st; },
    stopSim() { if (L.st && L.st.kind === 'sim') { L.st = null; L.onSim && L.onSim(null); for (const v of L.views.values()) drawView(v); } },
    pauseSim(p) { if (L.st && L.st.kind === 'sim') { L.st.paused = p ?? !L.st.paused; L.onSim && L.onSim(L.st); } },
    set speed(m) { L.simMul = m; }, get speed() { return L.simMul; },
    set onSim(f) { L.onSim = f; },
    get state() { return L.st; },
    clear(origin) { if (L.st && L.st.finished && (!origin || L.st.origin === origin)) { L.st = null; for (const v of L.views.values()) drawView(v); } },
    /** register an overlay canvas: map(st, w, h) → {A, B, k} or null */
    view(name, canvas, map, opts = {}) { L.views.set(name, { canvas, map, ...opts }); },
    redraw() { if (L.st) loop(); else for (const v of L.views.values()) drawView(v); },
    fitMap, parse,
  };
})();
