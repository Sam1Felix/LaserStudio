// LaserStudio — Design tab: a small vector editor made for the laser.
// Document units are millimetres, y grows downwards on the bed (0,0 = top-left of the work area).
// Machine coordinates: X = x - origin.x, Y = origin.y - y, origin = centre of the design (same as the Job tab).
(function () {
  const BED = 400;
  const $ = s => document.querySelector(s);
  const $$ = s => [...document.querySelectorAll(s)];
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const tr = (k, v) => (typeof t === 'function' ? t(k, v) : k);
  const uid = () => Math.random().toString(36).slice(2, 10);
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const r2 = n => Math.round(n * 100) / 100;
  const DEG = Math.PI / 180;

  const FONTS = ['Segoe UI', 'Arial', 'Arial Black', 'Bahnschrift', 'Calibri', 'Cambria', 'Candara', 'Comic Sans MS', 'Consolas',
    'Constantia', 'Corbel', 'Courier New', 'Franklin Gothic Medium', 'Gabriola', 'Georgia', 'Impact', 'Ink Free', 'Lucida Console',
    'Lucida Handwriting', 'Palatino Linotype', 'Segoe Print', 'Segoe Script', 'Sitka Text', 'Tahoma', 'Times New Roman',
    'Trebuchet MS', 'Verdana', 'Brush Script MT', 'Monotype Corsiva', 'Old English Text MT', 'Stencil'];

  const OPS = { engrave: '#ff7a3d', score: '#3ddc97', cut: '#5fa8ff' };

  // ------------------------------------------------------------------ state
  const D = {
    doc: null, sel: [], tool: 'select', undo: [], redo: [],
    view: { scale: 2, ox: 40, oy: 40 }, snap: true, drag: null, hover: null,
    clip: null, dirty: true, fileName: '', zeroSet: false, framed: false,
    cache: new Map(),
  };
  function newDoc() {
    return {
      app: 'LaserStudio', v: 1,
      layers: [
        { id: 'L1', name: tr('ds.layer.engrave'), op: 'engrave', color: OPS.engrave, materialId: '', speed: 3000, power: 20, passes: 1, lpmm: 10, visible: true },
        { id: 'L2', name: tr('ds.layer.score'), op: 'score', color: OPS.score, materialId: '', speed: 3000, power: 40, passes: 1, lpmm: 10, visible: true },
        { id: 'L3', name: tr('ds.layer.cut'), op: 'cut', color: OPS.cut, materialId: '', speed: 400, power: 100, passes: 3, lpmm: 10, visible: true },
      ],
      objects: [],
    };
  }
  const layerOf = o => D.doc.layers.find(l => l.id === o.layer) || D.doc.layers[0];
  const byId = id => D.doc.objects.find(o => o.id === id);
  const selected = () => D.sel.map(byId).filter(Boolean);

  // ------------------------------------------------------------------ history
  function snapshot() { D.undo.push(JSON.stringify(D.doc)); if (D.undo.length > 100) D.undo.shift(); D.redo = []; }
  function commit() { D.framed = false; changed(); }
  function undo() { if (!D.undo.length) return; D.redo.push(JSON.stringify(D.doc)); D.doc = JSON.parse(D.undo.pop()); D.sel = D.sel.filter(byId); changed(true); }
  function redo() { if (!D.redo.length) return; D.undo.push(JSON.stringify(D.doc)); D.doc = JSON.parse(D.redo.pop()); D.sel = D.sel.filter(byId); changed(true); }
  let statTimer;
  function changed(full = true) {
    D.dirty = true; requestDraw(); if (window.LIVE) LIVE.clear('design');
    if (full) { renderProps(); renderLayers(); }
    clearTimeout(statTimer); statTimer = setTimeout(updateStats, 250);
  }

  // ------------------------------------------------------------------ geometry
  const rot = (x, y, a) => { const c = Math.cos(a), s = Math.sin(a); return [x * c - y * s, x * s + y * c]; };
  function toWorld(o, lx, ly) { const [rx, ry] = rot(lx * (o.fx || 1), ly * (o.fy || 1), (o.rot || 0) * DEG); return [o.x + rx, o.y + ry]; }
  function toLocal(o, wx, wy) { const [lx, ly] = rot(wx - o.x, wy - o.y, -(o.rot || 0) * DEG); return [lx, ly]; } // no flip: frame of the box
  function corners(o) { const w = o.w / 2, h = o.h / 2; return [[-w, -h], [w, -h], [w, h], [-w, h]].map(([x, y]) => { const [rx, ry] = rot(x, y, (o.rot || 0) * DEG); return [o.x + rx, o.y + ry]; }); }
  function aabb(list) {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const o of list) for (const [x, y] of corners(o)) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
    return x0 === Infinity ? null : { x0, y0, x1, y1, w: x1 - x0, h: y1 - y0 };
  }

  /** Local polylines of vector shapes, centred on 0,0, size w×h. Returns [{pts, closed}]. */
  function vectorLocal(o) {
    const w = o.w, h = o.h, hw = w / 2, hh = h / 2;
    const ell = (n, f) => Array.from({ length: n }, (_, i) => f(i / n * Math.PI * 2));
    switch (o.type) {
      case 'rect': {
        const r = clamp(o.r || 0, 0, Math.min(hw, hh));
        if (r <= 0.01) return [{ pts: [[-hw, -hh], [hw, -hh], [hw, hh], [-hw, hh]], closed: true }];
        const pts = [], seg = Math.max(6, Math.ceil(r * 2));
        for (const [cx, cy, a0] of [[hw - r, -hh + r, -90], [hw - r, hh - r, 0], [-hw + r, hh - r, 90], [-hw + r, -hh + r, 180]])
          for (let k = 0; k <= seg; k++) { const a = (a0 + k * 90 / seg) * DEG; pts.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]); }
        return [{ pts, closed: true }];
      }
      case 'ellipse': return [{ pts: ell(Math.max(48, Math.ceil(Math.PI * (w + h) / 1.2)), a => [hw * Math.cos(a), hh * Math.sin(a)]), closed: true }];
      case 'polygon': { const n = clamp(Math.round(o.sides || 6), 3, 64); return [{ pts: ell(n, a => [hw * Math.cos(a - Math.PI / 2), hh * Math.sin(a - Math.PI / 2)]), closed: true }]; }
      case 'star': {
        const n = clamp(Math.round(o.points || 5), 3, 64), k = clamp(o.inner ?? 0.45, 0.05, 0.95);
        return [{ pts: Array.from({ length: n * 2 }, (_, i) => { const a = i / (n * 2) * Math.PI * 2 - Math.PI / 2, f = i % 2 ? k : 1; return [hw * f * Math.cos(a), hh * f * Math.sin(a)]; }), closed: true }];
      }
      case 'line': return [{ pts: [[-hw, -hh], [hw, hh]], closed: false }];
      case 'path': return (o.loops || []).map(l => ({ pts: l.map(([x, y]) => [x * w, y * h]), closed: true }));
    }
    return null;
  }
  const isVector = o => ['rect', 'ellipse', 'polygon', 'star', 'line', 'path'].includes(o.type);

  function tracePath(ctx, polys) {
    ctx.beginPath();
    for (const p of polys) { p.pts.forEach(([x, y], i) => i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)); if (p.closed) ctx.closePath(); }
  }

  // ------------------------------------------------------------------ text
  function fontCss(o, px) { return `${o.italic ? 'italic ' : ''}${o.bold ? 'bold ' : ''}${px}px "${o.font || 'Segoe UI'}"`; }
  const measureCtx = document.createElement('canvas').getContext('2d');
  function textBox(o) {
    measureCtx.font = fontCss(o, 100); measureCtx.textAlign = 'center'; measureCtx.textBaseline = 'alphabetic';
    const lines = String(o.text || ' ').split('\n'), LH = 120 * (o.lineH || 1);
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    lines.forEach((ln, i) => {
      const m = measureCtx.measureText(ln || ' ');
      const asc = ln.trim() ? m.actualBoundingBoxAscent : 70, des = ln.trim() ? m.actualBoundingBoxDescent : 0;
      x0 = Math.min(x0, -m.actualBoundingBoxLeft); x1 = Math.max(x1, m.actualBoundingBoxRight);
      y0 = Math.min(y0, i * LH - asc); y1 = Math.max(y1, i * LH + des);
    });
    if (!(x1 > x0)) { x0 = -10; x1 = 10; } if (!(y1 > y0)) { y0 = -70; y1 = 0; }
    return { x0, y0, w: x1 - x0, h: y1 - y0, LH, lines };
  }
  function refreshText(o, keepScale = true) {
    const old = o.tb, nb = textBox(o);
    const sx = keepScale && old ? o.w / old.w : (o.size || 10) / 70, sy = keepScale && old ? o.h / old.h : (o.size || 10) / 70;
    o.tb = { x0: nb.x0, y0: nb.y0, w: nb.w, h: nb.h };
    o.w = r2(nb.w * sx); o.h = r2(nb.h * sy);
  }
  function drawText(ctx, o) {
    const b = textBox(o);
    ctx.save();
    ctx.scale(o.w / b.w, o.h / b.h);
    ctx.translate(-(b.x0 + b.w / 2), -(b.y0 + b.h / 2));
    ctx.font = fontCss(o, 100); ctx.textAlign = 'center'; ctx.textBaseline = 'alphabetic';
    b.lines.forEach((ln, i) => ctx.fillText(ln, 0, i * b.LH));
    ctx.restore();
  }

  // ------------------------------------------------------------------ images (cached binary masks)
  const imgEls = new Map();
  function imgEl(o) {
    let e = imgEls.get(o.src);
    if (!e) { e = new Image(); e.onload = () => { D.cache.clear(); changed(false); }; e.src = o.src; imgEls.set(o.src, e); }
    return e.complete && e.naturalWidth ? e : null;
  }
  /** Canvas with burn pixels = black opaque, rest transparent, cropped to the image itself. */
  function imgMask(o) {
    const key = `m|${o.id}|${o.src.length}|${o.mode}|${o.threshold}|${o.invert}|${o.removeBg}`;
    if (D.cache.has(key)) return D.cache.get(key);
    const el = imgEl(o); if (!el) return null;
    const k = Math.min(1, 1600 / Math.max(el.naturalWidth, el.naturalHeight));
    const m = IMG.makeMask(el, el.naturalWidth * k, el.naturalHeight * k, { mode: o.mode || 'dark', threshold: o.threshold ?? 128, invert: !!o.invert, removeBg: !!o.removeBg });
    const c = document.createElement('canvas'); c.width = m.w; c.height = m.h;
    const id = c.getContext('2d').createImageData(m.w, m.h);
    for (let i = 0; i < m.w * m.h; i++) id.data[i * 4 + 3] = m.data[i] ? 255 : 0;
    c.getContext('2d').putImageData(id, 0, 0);
    D.cache.set(key, c);
    return c;
  }
  function tinted(src, color) {
    const key = `t|${color}`;
    if (src[key]) return src[key];
    const c = document.createElement('canvas'); c.width = src.width; c.height = src.height;
    const x = c.getContext('2d'); x.drawImage(src, 0, 0); x.globalCompositeOperation = 'source-in'; x.fillStyle = color; x.fillRect(0, 0, c.width, c.height);
    src[key] = c; return c;
  }

  // ------------------------------------------------------------------ drawing one object (in mm space, ctx already scaled)
  function drawContent(ctx, o, color, { outline = false, lineW = 0.3 } = {}) {
    ctx.save();
    ctx.translate(o.x, o.y); ctx.rotate((o.rot || 0) * DEG); ctx.scale(o.fx || 1, o.fy || 1);
    ctx.fillStyle = color; ctx.strokeStyle = color;
    if (isVector(o)) {
      const polys = vectorLocal(o);
      tracePath(ctx, polys);
      const fillIt = !outline && o.fill !== false && o.type !== 'line';
      if (fillIt) ctx.fill('evenodd');
      if (outline || o.stroke || o.type === 'line' || o.fill === false) { ctx.lineWidth = outline ? lineW : (o.strokeW || 0.3); ctx.lineJoin = 'round'; ctx.lineCap = 'round'; ctx.stroke(); }
    } else if (o.type === 'text') {
      drawText(ctx, o);
    } else if (o.type === 'image') {
      const m = imgMask(o);
      if (m) { ctx.imageSmoothingEnabled = color === '#000'; ctx.drawImage(color === '#000' ? m : tinted(m, color), -o.w / 2, -o.h / 2, o.w, o.h); }
    }
    ctx.restore();
  }

  // ------------------------------------------------------------------ raster tracing → polylines (for cutting text / images / outlines)
  function renderLocalMask(o, res, { dilate = 0 } = {}) {
    const pad = Math.ceil(dilate * res) + 2;
    const W = Math.ceil(o.w * res) + pad * 2, H = Math.ceil(o.h * res) + pad * 2;
    const c = document.createElement('canvas'); c.width = W; c.height = H;
    const x = c.getContext('2d', { willReadFrequently: true });
    const one = (dx, dy) => {
      x.save(); x.translate(W / 2 + dx, H / 2 + dy); x.scale(res, res);
      drawContent(x, { ...o, x: 0, y: 0, rot: 0, fill: true, stroke: false }, '#000');
      if (isVector(o) && (o.type === 'line' || o.fill === false || o.stroke)) drawContent(x, { ...o, x: 0, y: 0, rot: 0, fill: false, stroke: true }, '#000');
      x.restore();
    };
    one(0, 0);
    if (dilate > 0) { const r = dilate * res, n = 32; for (let i = 0; i < n; i++) one(r * Math.cos(i / n * 2 * Math.PI), r * Math.sin(i / n * 2 * Math.PI)); x.globalCompositeOperation = 'source-over'; }
    const a = x.getImageData(0, 0, W, H).data, m = new Uint8Array(W * H);
    for (let i = 0; i < W * H; i++) m[i] = a[i * 4 + 3] > 110 ? 1 : 0;
    return { w: W, h: H, data: m, res, ox: W / 2, oy: H / 2 };
  }
  /** Boundary loops of a binary mask (pixel-corner vertices, filled region on the right). */
  function contours(m) {
    const { w, h, data } = m, at = (x, y) => (x >= 0 && y >= 0 && x < w && y < h) ? data[y * w + x] : 0;
    const next = new Map(); const K = (x, y) => y * (w + 1) + x;
    const add = (ax, ay, bx, by) => { const k = K(ax, ay); const l = next.get(k); if (l) l.push(K(bx, by)); else next.set(k, [K(bx, by)]); };
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      if (!data[y * w + x]) continue;
      if (!at(x, y - 1)) add(x, y, x + 1, y);
      if (!at(x + 1, y)) add(x + 1, y, x + 1, y + 1);
      if (!at(x, y + 1)) add(x + 1, y + 1, x, y + 1);
      if (!at(x - 1, y)) add(x, y + 1, x, y);
    }
    const loops = [];
    for (const [start] of next) {
      while (next.has(start) && next.get(start).length) {
        const loop = []; let k = start;
        do {
          const l = next.get(k); if (!l || !l.length) break;
          const n = l.pop(); if (!l.length) next.delete(k);
          loop.push([k % (w + 1), Math.floor(k / (w + 1))]); k = n;
        } while (k !== start);
        if (loop.length > 3) loops.push(loop);
      }
    }
    return loops;
  }
  function simplify(pts, eps) { // Ramer–Douglas–Peucker on a closed loop
    if (pts.length < 5) return pts;
    const rdp = (a, b) => {
      let dm = 0, im = -1; const [ax, ay] = pts[a], [bx, by] = pts[b], dx = bx - ax, dy = by - ay, L = Math.hypot(dx, dy) || 1;
      for (let i = a + 1; i < b; i++) { const d = Math.abs(dy * pts[i][0] - dx * pts[i][1] + bx * ay - by * ax) / L; if (d > dm) { dm = d; im = i; } }
      return dm > eps ? [...rdp(a, im).slice(0, -1), ...rdp(im, b)] : [pts[a], pts[b]];
    };
    const mid = Math.floor(pts.length / 2), p2 = [...pts, pts[0]];
    const left = (() => { const sub = p2.slice(0, mid + 1); pts = sub; return rdp(0, sub.length - 1); })();
    const right = (() => { const sub = p2.slice(mid); pts = sub; return rdp(0, sub.length - 1); })();
    return [...left.slice(0, -1), ...right.slice(0, -1)];
  }
  const area = pts => { let s = 0; for (let i = 0; i < pts.length; i++) { const [x1, y1] = pts[i], [x2, y2] = pts[(i + 1) % pts.length]; s += x1 * y2 - x2 * y1; } return s / 2; };
  /** Traced local loops (mm, centred) of any object. outerOnly keeps only outside boundaries. */
  function tracedLocal(o, { dilate = 0, outerOnly = false } = {}) {
    const key = `tr|${JSON.stringify({ ...o, x: 0, y: 0, rot: 0, layer: 0, id: 0 })}|${dilate}|${outerOnly}`;
    if (D.cache.has(key)) return D.cache.get(key);
    if (D.cache.size > 80) D.cache.clear();
    const res = clamp(2400 / Math.max(o.w + dilate * 2, o.h + dilate * 2), 4, 24);
    const m = renderLocalMask(o, res, { dilate });
    let loops = contours(m).map(l => simplify(l, 0.7).map(([x, y]) => [(x - m.ox) / res, (y - m.oy) / res]));
    if (outerOnly) loops = loops.filter(l => area(l) > 0);
    const out = loops.filter(l => Math.abs(area(l)) > 0.02).map(pts => ({ pts, closed: true }));
    D.cache.set(key, out);
    return out;
  }
  /** World polylines of an object, as followed by the laser for score/cut layers. */
  function worldPolys(o) {
    const local = isVector(o) ? vectorLocal(o) : tracedLocal({ ...o, fx: 1, fy: 1 }).map(p => ({ ...p, pts: p.pts.map(([x, y]) => [x * (o.fx || 1), y * (o.fy || 1)]) }));
    const a = (o.rot || 0) * DEG;
    return local.map(p => ({ closed: p.closed, pts: p.pts.map(([x, y]) => { const lx = isVector(o) ? x * (o.fx || 1) : x, ly = isVector(o) ? y * (o.fy || 1) : y; const [rx, ry] = rot(lx, ly, a); return [o.x + rx, o.y + ry]; }) }));
  }

  // ------------------------------------------------------------------ G-code
  const f2 = n => (Math.round(n * 100) / 100).toFixed(2);
  function designBounds() { const b = aabb(D.doc.objects.filter(o => layerOf(o).visible)); return b; }
  function buildGcode() {
    const objs = D.doc.objects.filter(o => layerOf(o).visible);
    if (!objs.length) return null;
    const B = aabb(objs), ox = (B.x0 + B.x1) / 2, oy = (B.y0 + B.y1) / 2;
    const X = x => f2(x - ox), Y = y => f2(oy - y);
    const out = [`; LaserStudio Design — ${D.fileName || 'design'} ${f2(B.w)}x${f2(B.h)} mm`, 'G21 G90 G54', 'M5 S0'];
    const order = { engrave: 0, score: 1, cut: 2 };
    const layers = D.doc.layers.filter(l => l.visible && objs.some(o => o.layer === l.id)).sort((a, b) => order[a.op] - order[b.op]);
    for (const L of layers) {
      const lo = objs.filter(o => o.layer === L.id), S = GC.sOf(L.power);
      out.push(`; layer "${L.name}" ${L.op} F${L.speed} ${L.power}% x${L.passes}`);
      if (L.op === 'engrave') {
        const b = aabb(lo), lp = L.lpmm || 10;
        const W = Math.max(1, Math.ceil(b.w * lp)), H = Math.max(1, Math.ceil(b.h * lp));
        const c = document.createElement('canvas'); c.width = W; c.height = H;
        const x = c.getContext('2d', { willReadFrequently: true });
        x.setTransform(lp, 0, 0, lp, -b.x0 * lp, -b.y0 * lp);
        for (const o of lo) drawContent(x, o, '#000');
        const a = x.getImageData(0, 0, W, H).data;
        for (let p = 0; p < L.passes; p++) {
          out.push(`F${L.speed}`, 'M4 S0');
          let dir = 1;
          for (let r = 0; r < H; r++) {
            const segs = []; let st = -1;
            for (let cI = 0; cI <= W; cI++) {
              const on = cI < W && a[(r * W + cI) * 4 + 3] > 127;
              if (on && st < 0) st = cI; if (!on && st >= 0) { segs.push([st, cI]); st = -1; }
            }
            if (!segs.length) continue;
            const yy = b.y0 + (r + 0.5) / lp;
            const ord = dir > 0 ? segs : segs.slice().reverse().map(([s, e]) => [e, s]);
            for (const [s, e] of ord) out.push(`G0 X${X(b.x0 + s / lp)} Y${Y(yy)}`, `G1 X${X(b.x0 + e / lp)} S${S}`);
            dir = -dir;
          }
          out.push('M5 S0');
        }
      } else {
        let polys = lo.flatMap(worldPolys).filter(p => p.pts.length > 1);
        const ar = p => { let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity; for (const [x, y] of p.pts) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); } return (x1 - x0) * (y1 - y0); };
        polys.sort((a, b) => ar(a) - ar(b)); // inner parts first, so the piece doesn't move before its holes are cut
        for (const p of polys) {
          for (let k = 0; k < L.passes; k++) {
            out.push(`G0 X${X(p.pts[0][0])} Y${Y(p.pts[0][1])}`, `F${L.speed}`, `M3 S${S}`);
            for (const [px, py] of p.pts.slice(1)) out.push(`G1 X${X(px)} Y${Y(py)}`);
            if (p.closed) out.push(`G1 X${X(p.pts[0][0])} Y${Y(p.pts[0][1])}`);
            out.push('M5 S0');
          }
        }
      }
    }
    out.push('M5 S0', 'G0 X0 Y0');
    return { gcode: out.join('\n') + '\n', bounds: { minX: B.x0 - ox, maxX: B.x1 - ox, minY: oy - B.y1, maxY: oy - B.y0 }, w: B.w, h: B.h, center: { x: ox, y: oy } };
  }

  // ------------------------------------------------------------------ canvas & view
  let canvas, ctx, drawReq = 0;
  function requestDraw() { if (!drawReq) drawReq = requestAnimationFrame(draw); }
  const sx = x => D.view.ox + x * D.view.scale, sy = y => D.view.oy + y * D.view.scale;
  const mx = X => (X - D.view.ox) / D.view.scale, my = Y => (Y - D.view.oy) / D.view.scale;
  function fit(b) {
    const r = canvas.getBoundingClientRect(); if (!r.width) return;
    b = b || { x0: 0, y0: 0, w: BED, h: BED };
    const pad = 40;
    D.view.scale = Math.min((r.width - pad * 2) / Math.max(b.w, 5), (r.height - pad * 2) / Math.max(b.h, 5));
    D.view.ox = r.width / 2 - (b.x0 + b.w / 2) * D.view.scale; D.view.oy = r.height / 2 - (b.y0 + b.h / 2) * D.view.scale;
    requestDraw(); renderZoom();
  }
  function renderZoom() { const z = $('#dsZoom'); if (z) z.textContent = `${Math.round(D.view.scale / 3.78 * 100)}%`; }

  function draw() {
    drawReq = 0;
    if (!canvas || !canvas.isConnected) return;
    const dpr = devicePixelRatio || 1, r = canvas.getBoundingClientRect();
    if (!r.width) return;
    if (canvas.width !== Math.round(r.width * dpr) || canvas.height !== Math.round(r.height * dpr)) { canvas.width = Math.round(r.width * dpr); canvas.height = Math.round(r.height * dpr); }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, r.width, r.height);
    const s = D.view.scale;
    // bed
    ctx.fillStyle = '#10131a'; ctx.fillRect(sx(0), sy(0), BED * s, BED * s);
    const step = s > 6 ? 1 : s > 2.5 ? 5 : 10;
    ctx.lineWidth = 1;
    for (let v = 0; v <= BED; v += step) {
      ctx.strokeStyle = v % 50 === 0 ? '#ffffff1c' : v % 10 === 0 ? '#ffffff10' : '#ffffff07';
      ctx.beginPath(); ctx.moveTo(Math.round(sx(v)) + .5, sy(0)); ctx.lineTo(Math.round(sx(v)) + .5, sy(BED)); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(sx(0), Math.round(sy(v)) + .5); ctx.lineTo(sx(BED), Math.round(sy(v)) + .5); ctx.stroke();
    }
    ctx.strokeStyle = '#323a4d'; ctx.strokeRect(sx(0) + .5, sy(0) + .5, BED * s, BED * s);
    // rulers
    ctx.fillStyle = '#5c6478'; ctx.font = '10px Segoe UI'; ctx.textAlign = 'center';
    const lab = s > 2.5 ? 10 : 50;
    for (let v = 0; v <= BED; v += lab) { ctx.fillText(v, sx(v), sy(0) - 6); }
    ctx.textAlign = 'right';
    for (let v = 0; v <= BED; v += lab) { ctx.fillText(v, sx(0) - 6, sy(v) + 3); }

    // objects
    ctx.save(); ctx.translate(D.view.ox, D.view.oy); ctx.scale(s, s);
    for (const o of D.doc.objects) {
      const L = layerOf(o); if (!L.visible) continue;
      if (L.op === 'engrave') drawContent(ctx, o, L.color);
      else {
        if (!isVector(o)) { ctx.globalAlpha = 0.18; drawContent(ctx, o, L.color); ctx.globalAlpha = 1; }
        ctx.lineWidth = 1.6 / s; ctx.strokeStyle = L.color; ctx.lineJoin = 'round';
        const polys = isVector(o) ? (() => { const P = worldPolys(o); return P; })() : (D.drag ? [] : worldPolys(o));
        tracePath(ctx, polys); ctx.stroke();
      }
    }
    ctx.restore();

    // design bounds + zero mark
    const b = designBounds();
    if (b) {
      ctx.setLineDash([5, 4]); ctx.strokeStyle = '#5fa8ff88'; ctx.lineWidth = 1;
      ctx.strokeRect(sx(b.x0) - .5, sy(b.y0) - .5, b.w * s + 1, b.h * s + 1); ctx.setLineDash([]);
      const cx = sx(b.x0 + b.w / 2), cy = sy(b.y0 + b.h / 2);
      ctx.strokeStyle = '#3ddc97'; ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.moveTo(cx - 8, cy); ctx.lineTo(cx + 8, cy); ctx.moveTo(cx, cy - 8); ctx.lineTo(cx, cy + 8); ctx.stroke();
      ctx.beginPath(); ctx.arc(cx, cy, 3.5, 0, Math.PI * 2); ctx.stroke();
      ctx.fillStyle = '#8b93a7'; ctx.font = '11px Segoe UI'; ctx.textAlign = 'center';
      ctx.fillText(`${b.w.toFixed(1)} × ${b.h.toFixed(1)} mm`, cx, sy(b.y1) + 16);
    }

    // selection
    const sel = selected();
    for (const o of sel) {
      const c = corners(o).map(([x, y]) => [sx(x), sy(y)]);
      ctx.strokeStyle = '#ffffffcc'; ctx.lineWidth = 1; ctx.setLineDash([4, 3]);
      ctx.beginPath(); c.forEach(([x, y], i) => i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)); ctx.closePath(); ctx.stroke(); ctx.setLineDash([]);
    }
    if (sel.length === 1) {
      for (const h of handles(sel[0])) {
        ctx.fillStyle = h.kind === 'rot' ? '#ff7a3d' : '#fff'; ctx.strokeStyle = '#0b0d12'; ctx.lineWidth = 1.5;
        ctx.beginPath();
        if (h.kind === 'rot') ctx.arc(h.X, h.Y, 5.5, 0, Math.PI * 2); else ctx.rect(h.X - 4.5, h.Y - 4.5, 9, 9);
        ctx.fill(); ctx.stroke();
      }
    } else if (sel.length > 1) {
      const g = aabb(sel);
      ctx.strokeStyle = '#ff7a3d'; ctx.setLineDash([6, 4]); ctx.strokeRect(sx(g.x0), sy(g.y0), g.w * s, g.h * s); ctx.setLineDash([]);
    }
    // rubber band / creation preview
    const d = D.drag;
    if (d && d.kind === 'band') {
      ctx.fillStyle = '#ff7a3d14'; ctx.strokeStyle = '#ff7a3d'; ctx.lineWidth = 1;
      const x = Math.min(d.X0, d.X), y = Math.min(d.Y0, d.Y), w = Math.abs(d.X - d.X0), h = Math.abs(d.Y - d.Y0);
      ctx.fillRect(x, y, w, h); ctx.strokeRect(x + .5, y + .5, w, h);
    }
    LIVE.redraw();
  }

  function handles(o) {
    const w = o.w / 2, h = o.h / 2, out = [];
    for (const [hx, hy] of [[-1, -1], [0, -1], [1, -1], [1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0]]) {
      if (o.type === 'line' && (hx === 0 || hy === 0)) continue;
      const [rx, ry] = rot(hx * w, hy * h, (o.rot || 0) * DEG);
      out.push({ kind: 'scale', hx, hy, X: sx(o.x + rx), Y: sy(o.y + ry) });
    }
    const [rx, ry] = rot(0, -h - 24 / D.view.scale, (o.rot || 0) * DEG);
    out.push({ kind: 'rot', X: sx(o.x + rx), Y: sy(o.y + ry) });
    return out;
  }
  function hitObject(wx, wy) {
    const tol = 5 / D.view.scale;
    for (let i = D.doc.objects.length - 1; i >= 0; i--) {
      const o = D.doc.objects[i]; if (!layerOf(o).visible) continue;
      const [lx, ly] = toLocal(o, wx, wy);
      if (o.type === 'line') {
        const ax = -o.w / 2, ay = -o.h / 2, bx = o.w / 2, by = o.h / 2, L2 = (bx - ax) ** 2 + (by - ay) ** 2 || 1;
        const tt = clamp(((lx - ax) * (bx - ax) + (ly - ay) * (by - ay)) / L2, 0, 1);
        if (Math.hypot(lx - (ax + tt * (bx - ax)), ly - (ay + tt * (by - ay))) < tol) return o;
      } else if (Math.abs(lx) <= o.w / 2 + tol && Math.abs(ly) <= o.h / 2 + tol) return o;
    }
    return null;
  }

  // ------------------------------------------------------------------ creating objects
  function defaults(type) {
    const L = D.doc.layers.find(l => l.id === D.activeLayer) || D.doc.layers[0];
    return { id: uid(), type, x: 0, y: 0, w: 30, h: 30, rot: 0, fx: 1, fy: 1, layer: L.id, fill: L.op === 'engrave', stroke: false, strokeW: 0.5 };
  }
  function addObject(o, select = true) { snapshot(); D.doc.objects.push(o); if (select) D.sel = [o.id]; commit(); return o; }
  function viewCentre() { const r = canvas.getBoundingClientRect(); return [mx(r.width / 2), my(r.height / 2)]; }

  async function addText(at) {
    const r = await modal({
      title: tr('ds.text.add'),
      body: `<label class="full"><span>${tr('ds.text')}</span><textarea id="dsTextIn" rows="3">${esc(tr('ds.text.sample'))}</textarea></label>`,
      buttons: [{ id: 'no', label: tr('cancel'), cls: 'ghost' }, { id: 'ok', label: tr('ok') }],
      onOpen: f => setTimeout(() => { const a = f.querySelector('#dsTextIn'); a.focus(); a.select(); }, 50),
    });
    setTool('select');
    if (r.action !== 'ok') return;
    const txt = r.form.querySelector('#dsTextIn').value; if (!txt.trim()) return;
    const [cx, cy] = at || viewCentre();
    const o = { ...defaults('text'), text: txt, font: D.lastFont || 'Segoe UI', bold: false, italic: false, size: 10, x: r2(cx), y: r2(cy) };
    refreshText(o, false);
    addObject(o);
  }
  function fileToDataURL(file) { return new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = rej; r.readAsDataURL(file); }); }
  async function addImageFile(file, at) {
    if (!file) return;
    const isSvg = /svg/i.test(file.type) || /\.svg$/i.test(file.name);
    if (!isSvg && !file.type.startsWith('image/')) return;
    const src = await fileToDataURL(file);
    const el = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = src; });
    const nw = el.naturalWidth || 300, nh = el.naturalHeight || 300;
    const w = 60, h = r2(w * nh / nw);
    const [cx, cy] = at || viewCentre();
    const o = { ...defaults('image'), layer: (D.doc.layers.find(l => l.op === 'engrave') || D.doc.layers[0]).id, src, name: file.name, mode: 'dark', threshold: 128, invert: false, removeBg: !isSvg, w, h, x: r2(cx), y: r2(cy) };
    imgEls.set(src, el);
    // crop to what is actually burned
    const m = imgMask(o);
    if (m) {
      const k = m.width / nw, box = IMG.contentBox(el, { mode: o.mode, threshold: o.threshold, invert: false, removeBg: o.removeBg });
      if (box.sw < nw * 0.98 || box.sh < nh * 0.98) {
        const c = document.createElement('canvas'); c.width = Math.round(box.sw); c.height = Math.round(box.sh);
        c.getContext('2d').drawImage(el, box.sx, box.sy, box.sw, box.sh, 0, 0, c.width, c.height);
        o.src = c.toDataURL('image/png');
        o.h = r2(w * box.sh / box.sw);
        void k;
      }
    }
    addObject(o); setTool('select');
    toast(tr('ds.imported', { n: file.name }), 'ok');
  }

  // ------------------------------------------------------------------ actions
  function del() { if (!D.sel.length) return; snapshot(); D.doc.objects = D.doc.objects.filter(o => !D.sel.includes(o.id)); D.sel = []; commit(); }
  function duplicate(offset = 5) {
    const s = selected(); if (!s.length) return; snapshot();
    const copies = s.map(o => ({ ...JSON.parse(JSON.stringify(o)), id: uid(), x: o.x + offset, y: o.y + offset }));
    D.doc.objects.push(...copies); D.sel = copies.map(o => o.id); commit();
  }
  function copy() { const s = selected(); if (s.length) D.clip = JSON.stringify(s); }
  function paste() { if (!D.clip) return; snapshot(); const c = JSON.parse(D.clip).map(o => ({ ...o, id: uid(), x: o.x + 5, y: o.y + 5 })); D.doc.objects.push(...c); D.sel = c.map(o => o.id); D.clip = JSON.stringify(c); commit(); }
  function flip(axis) { const s = selected(); if (!s.length) return; snapshot(); s.forEach(o => { if (axis === 'x') o.fx = -(o.fx || 1); else o.fy = -(o.fy || 1); }); commit(); }
  function rotate90() { const s = selected(); if (!s.length) return; snapshot(); s.forEach(o => { o.rot = ((o.rot || 0) + 90) % 360; }); commit(); }
  function order(dir) {
    const s = selected(); if (!s.length) return; snapshot();
    const rest = D.doc.objects.filter(o => !D.sel.includes(o.id));
    D.doc.objects = dir > 0 ? [...rest, ...s] : [...s, ...rest]; commit();
  }
  function align(how) {
    const s = selected(); if (!s.length) return;
    const ref = how === 'bed' || s.length === 1 ? (how === 'bed' ? { x0: 0, y0: 0, x1: BED, y1: BED } : null) : aabb(s);
    snapshot();
    if (how === 'bed') {
      const g = aabb(s), dx = BED / 2 - (g.x0 + g.w / 2), dy = BED / 2 - (g.y0 + g.h / 2);
      s.forEach(o => { o.x = r2(o.x + dx); o.y = r2(o.y + dy); });
    } else if (ref) {
      for (const o of s) {
        const b = aabb([o]);
        if (how === 'left') o.x += ref.x0 - b.x0; if (how === 'right') o.x += ref.x1 - b.x1; if (how === 'hcenter') o.x += (ref.x0 + ref.x1) / 2 - (b.x0 + b.x1) / 2;
        if (how === 'top') o.y += ref.y0 - b.y0; if (how === 'bottom') o.y += ref.y1 - b.y1; if (how === 'vcenter') o.y += (ref.y0 + ref.y1) / 2 - (b.y0 + b.y1) / 2;
        o.x = r2(o.x); o.y = r2(o.y);
      }
    } else { // single object: centre on the others' bounds is meaningless → centre on the bed
      const o = s[0], b = aabb([o]);
      if (how === 'hcenter') o.x += BED / 2 - (b.x0 + b.x1) / 2; if (how === 'vcenter') o.y += BED / 2 - (b.y0 + b.y1) / 2;
      if (how === 'left') o.x -= b.x0; if (how === 'top') o.y -= b.y0; if (how === 'right') o.x += BED - b.x1; if (how === 'bottom') o.y += BED - b.y1;
    }
    commit();
  }
  function selectAll() { D.sel = D.doc.objects.filter(o => layerOf(o).visible).map(o => o.id); changed(); }
  function nudge(dx, dy) { const s = selected(); if (!s.length) return; snapshot(); s.forEach(o => { o.x = r2(o.x + dx); o.y = r2(o.y + dy); }); commit(); }

  /** Crop an image object to what is actually burned with its current settings. */
  async function cropImage(o) {
    const el = imgEl(o); if (!el) return;
    const nw = el.naturalWidth, nh = el.naturalHeight;
    const box = IMG.contentBox(el, { mode: o.mode || 'dark', threshold: o.threshold ?? 128, invert: !!o.invert, removeBg: !!o.removeBg });
    if (box.sw >= nw * 0.99 && box.sh >= nh * 0.99) { toast(tr('ds.crop.none')); return; }
    const c = document.createElement('canvas'); c.width = Math.max(1, Math.round(box.sw)); c.height = Math.max(1, Math.round(box.sh));
    c.getContext('2d').drawImage(el, box.sx, box.sy, box.sw, box.sh, 0, 0, c.width, c.height);
    const src = c.toDataURL('image/png');
    const ne = await new Promise(res => { const i = new Image(); i.onload = () => res(i); i.src = src; }); imgEls.set(src, ne);
    snapshot();
    const lx = ((box.sx + box.sw / 2) / nw - 0.5) * o.w, ly = ((box.sy + box.sh / 2) / nh - 0.5) * o.h;
    const [wx, wy] = toWorld(o, lx, ly);
    Object.assign(o, { src, x: r2(wx), y: r2(wy), w: r2(o.w * box.sw / nw), h: r2(o.h * box.sh / nh) });
    commit(); toast(tr('ds.crop.done'), 'ok');
  }
  /** Image/text → editable vector path (same look, can be cut). */
  function vectorize() {
    const s = selected().filter(o => !isVector(o) || o.type === 'path'); if (!s.length) { toast(tr('ds.vec.none'), 'bad'); return; }
    snapshot();
    const made = [];
    for (const o of s.filter(o => !isVector(o))) {
      const loops = tracedLocal({ ...o, rot: 0 });
      const p = { ...defaults('path'), x: o.x, y: o.y, w: o.w, h: o.h, rot: o.rot, layer: o.layer, fill: true, loops: loops.map(l => l.pts.map(([x, y]) => [x / o.w, y / o.h])) };
      D.doc.objects.splice(D.doc.objects.indexOf(o), 1, p); made.push(p.id);
    }
    D.sel = made; commit(); toast(tr('ds.vec.done'), 'ok');
  }
  /** Cut outline around the selection, with a margin (stickers, plaques). */
  async function outline() {
    const s = selected(); if (!s.length) { toast(tr('ds.sel.none'), 'bad'); return; }
    const r = await modal({
      title: tr('ds.outline'),
      body: `<p>${tr('ds.outline.sub')}</p><div class="row3"><label><span>${tr('ds.outline.margin')}</span><input type="number" id="dsMargin" value="2" min="0" max="50" step="0.5"/><em>mm</em></label></div>`,
      buttons: [{ id: 'no', label: tr('cancel'), cls: 'ghost' }, { id: 'ok', label: tr('ok') }],
    });
    if (r.action !== 'ok') return;
    makeOutline(s, Math.max(0, parseFloat(r.form.querySelector('#dsMargin').value) || 0));
  }
  function makeOutline(s, margin) {
    // render the whole selection into one local frame (axis aligned, bounds of the selection)
    const g = aabb(s), res = clamp(2400 / Math.max(g.w + margin * 2, g.h + margin * 2), 3, 20);
    const pad = Math.ceil(margin * res) + 3, W = Math.ceil(g.w * res) + pad * 2, H = Math.ceil(g.h * res) + pad * 2;
    const c = document.createElement('canvas'); c.width = W; c.height = H;
    const x = c.getContext('2d', { willReadFrequently: true });
    const once = (dx, dy) => { x.save(); x.translate(pad + dx, pad + dy); x.scale(res, res); x.translate(-g.x0, -g.y0); for (const o of s) drawContent(x, { ...o, fill: true, stroke: true, strokeW: Math.max(o.strokeW || 0.3, 0.3) }, '#000'); x.restore(); };
    once(0, 0);
    const rr = margin * res, n = margin > 0 ? 36 : 0;
    for (let i = 0; i < n; i++) once(rr * Math.cos(i / n * 2 * Math.PI), rr * Math.sin(i / n * 2 * Math.PI));
    const a = x.getImageData(0, 0, W, H).data, m = new Uint8Array(W * H);
    for (let i = 0; i < W * H; i++) m[i] = a[i * 4 + 3] > 100 ? 1 : 0;
    // fill holes: flood the outside, everything not reached is inside
    const outside = new Uint8Array(W * H), st = [];
    for (let i = 0; i < W; i++) st.push(i, (H - 1) * W + i); for (let j = 0; j < H; j++) st.push(j * W, j * W + W - 1);
    while (st.length) { const i = st.pop(); if (outside[i] || m[i]) continue; outside[i] = 1; const X = i % W, Y = (i / W) | 0; if (X > 0) st.push(i - 1); if (X < W - 1) st.push(i + 1); if (Y > 0) st.push(i - W); if (Y < H - 1) st.push(i + W); }
    for (let i = 0; i < W * H; i++) m[i] = outside[i] ? 0 : 1;
    const loops = contours({ w: W, h: H, data: m }).map(l => simplify(l, 0.8).map(([X, Y]) => [(X - pad) / res + g.x0, (Y - pad) / res + g.y0]));
    if (!loops.length) return;
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const l of loops) for (const [X, Y] of l) { x0 = Math.min(x0, X); y0 = Math.min(y0, Y); x1 = Math.max(x1, X); y1 = Math.max(y1, Y); }
    const w = x1 - x0, h = y1 - y0, cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
    const cut = D.doc.layers.find(l => l.op === 'cut') || D.doc.layers[D.doc.layers.length - 1];
    const p = { ...defaults('path'), layer: cut.id, fill: false, x: r2(cx), y: r2(cy), w: r2(w), h: r2(h), loops: loops.map(l => l.map(([X, Y]) => [(X - cx) / w, (Y - cy) / h])) };
    addObject(p);
    toast(tr('ds.outline.done'), 'ok');
  }

  // ------------------------------------------------------------------ mouse
  function onDown(e) {
    canvas.focus();
    const r = canvas.getBoundingClientRect(), X = e.clientX - r.left, Y = e.clientY - r.top, wx = mx(X), wy = my(Y);
    if (e.button === 1 || e.button === 2 || D.space || D.tool === 'pan') { D.drag = { kind: 'pan', X, Y, ox: D.view.ox, oy: D.view.oy }; return; }
    if (D.tool === 'text') { addText([wx, wy]); return; }
    if (['rect', 'ellipse', 'polygon', 'star', 'line'].includes(D.tool)) {
      snapshot();
      const o = { ...defaults(D.tool), x: wx, y: wy, w: 0.1, h: 0.1 };
      if (D.tool === 'polygon') o.sides = 6; if (D.tool === 'star') { o.points = 5; o.inner = 0.45; }
      if (D.tool === 'rect') o.r = 0;
      if (D.tool === 'line') { o.fill = false; o.stroke = true; }
      D.doc.objects.push(o); D.sel = [o.id];
      D.drag = { kind: 'create', o, wx0: snapV(wx), wy0: snapV(wy) }; return;
    }
    // select tool
    const one = selected().length === 1 ? selected()[0] : null;
    if (one) for (const h of handles(one)) if (Math.hypot(h.X - X, h.Y - Y) < 8) {
      snapshot();
      D.drag = { kind: h.kind, o: one, hx: h.hx, hy: h.hy, start: { ...one }, ratio: one.w / (one.h || 1) }; return;
    }
    const hit = hitObject(wx, wy);
    if (hit) {
      if (e.shiftKey) { D.sel = D.sel.includes(hit.id) ? D.sel.filter(i => i !== hit.id) : [...D.sel, hit.id]; changed(); return; }
      if (!D.sel.includes(hit.id)) D.sel = [hit.id];
      snapshot();
      D.drag = { kind: 'move', wx, wy, starts: selected().map(o => [o, o.x, o.y]), moved: false };
      if (e.altKey) { // alt-drag duplicates
        const copies = selected().map(o => ({ ...JSON.parse(JSON.stringify(o)), id: uid() }));
        D.doc.objects.push(...copies); D.sel = copies.map(o => o.id); D.drag.starts = copies.map(o => [o, o.x, o.y]);
      }
      changed(); return;
    }
    if (!e.shiftKey) D.sel = [];
    D.drag = { kind: 'band', X0: X, Y0: Y, X, Y, add: e.shiftKey ? [...D.sel] : [] };
    changed();
  }
  const snapV = v => D.snap ? Math.round(v) : r2(v);
  function onMove(e) {
    const r = canvas.getBoundingClientRect(), X = e.clientX - r.left, Y = e.clientY - r.top, wx = mx(X), wy = my(Y);
    $('#dsCursor').textContent = (wx >= 0 && wy >= 0 && wx <= BED && wy <= BED) ? `${wx.toFixed(1)}, ${wy.toFixed(1)} mm` : '';
    const d = D.drag;
    if (!d) {
      const one = selected().length === 1 ? selected()[0] : null;
      let cur = D.tool === 'select' ? 'default' : D.tool === 'pan' ? 'grab' : D.tool === 'text' ? 'text' : 'crosshair';
      if (one && D.tool === 'select') for (const h of handles(one)) if (Math.hypot(h.X - X, h.Y - Y) < 8) cur = h.kind === 'rot' ? 'alias' : 'nwse-resize';
      if (cur === 'default' && D.tool === 'select' && hitObject(wx, wy)) cur = 'move';
      canvas.style.cursor = cur; return;
    }
    if (d.kind === 'pan') { D.view.ox = d.ox + X - d.X; D.view.oy = d.oy + Y - d.Y; requestDraw(); return; }
    if (d.kind === 'band') {
      d.X = X; d.Y = Y;
      const x0 = mx(Math.min(d.X0, X)), x1 = mx(Math.max(d.X0, X)), y0 = my(Math.min(d.Y0, Y)), y1 = my(Math.max(d.Y0, Y));
      D.sel = [...new Set([...d.add, ...D.doc.objects.filter(o => { if (!layerOf(o).visible) return false; const b = aabb([o]); return b.x0 >= x0 && b.x1 <= x1 && b.y0 >= y0 && b.y1 <= y1; }).map(o => o.id)])];
      requestDraw(); return;
    }
    if (d.kind === 'move') {
      let dx = wx - d.wx, dy = wy - d.wy;
      if (e.shiftKey) { if (Math.abs(dx) > Math.abs(dy)) dy = 0; else dx = 0; }
      const [o0, x0, y0] = d.starts[0];
      const ndx = snapV(x0 + dx) - x0, ndy = snapV(y0 + dy) - y0; void o0;
      for (const [o, ox, oy] of d.starts) { o.x = r2(ox + ndx); o.y = r2(oy + ndy); }
      d.moved = true; changed(false); renderPropsLive(); return;
    }
    if (d.kind === 'create') {
      const o = d.o; let x1 = snapV(wx), y1 = snapV(wy);
      let w = x1 - d.wx0, h = y1 - d.wy0;
      if (e.shiftKey && o.type !== 'line') { const m = Math.max(Math.abs(w), Math.abs(h)); w = Math.sign(w || 1) * m; h = Math.sign(h || 1) * m; }
      if (o.type === 'line') { o.w = r2(Math.abs(w)); o.h = r2(Math.abs(h)); o.x = r2(d.wx0 + w / 2); o.y = r2(d.wy0 + h / 2); o.fx = w < 0 ? -1 : 1; o.fy = h < 0 ? -1 : 1; }
      else { o.w = r2(Math.max(0.1, Math.abs(w))); o.h = r2(Math.max(0.1, Math.abs(h))); o.x = r2(d.wx0 + w / 2); o.y = r2(d.wy0 + h / 2); }
      changed(false); renderPropsLive(); return;
    }
    if (d.kind === 'scale') {
      const o = d.o, s0 = d.start, [lx, ly] = toLocal(s0, wx, wy);
      const ax = -d.hx * s0.w / 2, ay = -d.hy * s0.h / 2;
      let w = d.hx ? Math.max(0.2, Math.abs(lx - ax)) : s0.w, h = d.hy ? Math.max(0.2, Math.abs(ly - ay)) : s0.h;
      const keep = (o.type === 'image' || o.type === 'text' || o.type === 'path') !== e.shiftKey;
      if (keep && d.hx && d.hy) { const k = Math.max(w / s0.w, h / s0.h); w = s0.w * k; h = s0.h * k; }
      w = D.snap && !keep ? Math.max(0.5, Math.round(w * 2) / 2) : w; h = D.snap && !keep ? Math.max(0.5, Math.round(h * 2) / 2) : h;
      const cxl = d.hx ? ax + d.hx * w / 2 : 0, cyl = d.hy ? ay + d.hy * h / 2 : 0;
      const [rx, ry] = rot(cxl, cyl, (s0.rot || 0) * DEG);
      Object.assign(o, { w: r2(w), h: r2(h), x: r2(s0.x + rx), y: r2(s0.y + ry) });
      changed(false); renderPropsLive(); return;
    }
    if (d.kind === 'rot') {
      const o = d.o; let a = Math.atan2(wy - o.y, wx - o.x) / DEG + 90;
      a = e.shiftKey ? a : Math.round(a / 15) * 15;
      o.rot = r2(((a % 360) + 360) % 360);
      changed(false); renderPropsLive(); return;
    }
  }
  function onUp() {
    const d = D.drag; D.drag = null;
    if (!d) return;
    if (d.kind === 'create') {
      const o = d.o;
      if (o.w < 1 && o.h < 1) { // simple click → default size
        Object.assign(o, { w: 30, h: o.type === 'line' ? 0 : 30, x: d.wx0 + 15, y: d.wy0 + (o.type === 'line' ? 0 : 15), fx: 1, fy: 1 });
      }
      if (!D.keepTool) setTool('select');
      commit(); return;
    }
    if (d.kind === 'move' && !d.moved) { D.undo.pop(); changed(); return; }
    if (d.kind === 'band' || d.kind === 'pan') { changed(); return; }
    commit();
  }
  function onWheel(e) {
    e.preventDefault();
    const r = canvas.getBoundingClientRect(), X = e.clientX - r.left, Y = e.clientY - r.top;
    const wx = mx(X), wy = my(Y), k = Math.exp(-e.deltaY * 0.0015);
    D.view.scale = clamp(D.view.scale * k, 0.5, 80);
    D.view.ox = X - wx * D.view.scale; D.view.oy = Y - wy * D.view.scale;
    requestDraw(); renderZoom();
  }
  function onKey(e) {
    if (!$('#tab-design')?.classList.contains('active')) return;
    if (/INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName) || $('#modal')?.open) return;
    const c = e.ctrlKey || e.metaKey, k = e.key.toLowerCase();
    if (e.key === ' ') { D.space = true; canvas.style.cursor = 'grab'; e.preventDefault(); return; }
    if (c && k === 'z' && !e.shiftKey) { undo(); e.preventDefault(); }
    else if ((c && k === 'y') || (c && e.shiftKey && k === 'z')) { redo(); e.preventDefault(); }
    else if (c && k === 'd') { duplicate(); e.preventDefault(); }
    else if (c && k === 'c') { copy(); e.preventDefault(); }
    else if (c && k === 'v') { paste(); e.preventDefault(); }
    else if (c && k === 'a') { selectAll(); e.preventDefault(); }
    else if (c && k === 's') { saveProject(); e.preventDefault(); }
    else if (c && k === 'o') { openProject(); e.preventDefault(); }
    else if (e.key === 'Delete' || e.key === 'Backspace') { del(); e.preventDefault(); }
    else if (e.key.startsWith('Arrow')) {
      const st = e.shiftKey ? 10 : e.altKey ? 0.1 : 1;
      nudge(e.key === 'ArrowLeft' ? -st : e.key === 'ArrowRight' ? st : 0, e.key === 'ArrowUp' ? -st : e.key === 'ArrowDown' ? st : 0); e.preventDefault();
    }
    else if (!c && !e.altKey) {
      const map = { v: 'select', r: 'rect', e: 'ellipse', p: 'polygon', s: 'star', l: 'line', t: 'text', h: 'pan' };
      if (map[k] && !S.running) setTool(map[k]);
      if (k === 'escape') { D.sel = []; setTool('select'); changed(); }
      if (k === '0') fit(designBounds() ? { x0: designBounds().x0 - 10, y0: designBounds().y0 - 10, w: designBounds().w + 20, h: designBounds().h + 20 } : null);
    }
  }

  // ------------------------------------------------------------------ panels
  function setTool(tl) { D.tool = tl; $$('#dsTools [data-tool]').forEach(b => b.classList.toggle('active', b.dataset.tool === tl)); }
  const field = (label, key, val, unit = '', attrs = '') => `<label><span>${label}</span><input type="number" data-k="${key}" value="${val}" step="0.1" ${attrs}/>${unit ? `<em>${unit}</em>` : ''}</label>`;
  function renderProps() {
    const box = $('#dsProps'); if (!box) return;
    const s = selected();
    if (!s.length) {
      box.innerHTML = `<h3>${tr('ds.props')}</h3><p class="ds-empty">${tr('ds.props.none')}</p>
        <div class="ds-help">${tr('ds.help')}</div>`;
      return;
    }
    const layOpts = id => D.doc.layers.map(l => `<option value="${l.id}" ${l.id === id ? 'selected' : ''}>${esc(l.name)}</option>`).join('');
    if (s.length > 1) {
      const g = aabb(s);
      box.innerHTML = `<h3>${tr('ds.props')} · ${s.length} ${tr('ds.objects')}</h3>
        <div class="ds-dims">${g.w.toFixed(1)} × ${g.h.toFixed(1)} mm</div>
        <label class="full"><span>${tr('ds.layer')}</span><select data-k="layer"><option value="">—</option>${layOpts('')}</select></label>`;
      box.insertAdjacentHTML('beforeend', `<div class="btn-row ds-actions"><button type="button" class="btn ghost" data-pact="outline">${icon('contour')} ${tr('ds.outline')}</button></div>`);
      box.querySelector('[data-pact]').onclick = outline;
      box.querySelector('[data-k=layer]').onchange = e => { if (!e.target.value) return; snapshot(); s.forEach(o => o.layer = e.target.value); commit(); };
      return;
    }
    const o = s[0], L = layerOf(o);
    let extra = '';
    if (o.type === 'rect') extra = `<div class="row3">${field(tr('ds.radius'), 'r', o.r || 0, 'mm', 'min="0"')}</div>`;
    if (o.type === 'polygon') extra = `<div class="row3">${field(tr('ds.sides'), 'sides', o.sides || 6, '', 'min="3" max="64" step="1"')}</div>`;
    if (o.type === 'star') extra = `<div class="row3">${field(tr('ds.points'), 'points', o.points || 5, '', 'min="3" max="64" step="1"')}${field(tr('ds.inner'), 'innerPct', Math.round((o.inner ?? .45) * 100), '%', 'min="5" max="95" step="1"')}</div>`;
    if (o.type === 'text') extra = `
      <label class="full"><span>${tr('ds.text')}</span><textarea data-k="text" rows="2">${esc(o.text)}</textarea></label>
      <label class="full"><span>${tr('ds.font')}</span><input list="dsFonts" data-k="font" value="${esc(o.font)}" /></label>
      <div class="ds-tog"><button type="button" data-tog="bold" class="${o.bold ? 'on' : ''}"><b>B</b></button><button type="button" data-tog="italic" class="${o.italic ? 'on' : ''}"><i>I</i></button></div>`;
    if (o.type === 'image') extra = `
      <div class="seg small ds-mode"><button type="button" data-mode="dark" class="${o.mode !== 'light' ? 'active' : ''}">${tr('img.dark')}</button><button type="button" data-mode="light" class="${o.mode === 'light' ? 'active' : ''}">${tr('img.light')}</button></div>
      <label class="slider"><span>${tr('img.threshold')}</span><input type="range" data-k="threshold" min="1" max="254" value="${o.threshold ?? 128}"/><b>${o.threshold ?? 128}</b></label>
      <label class="check"><input type="checkbox" data-c="invert" ${o.invert ? 'checked' : ''}/><span>${tr('img.invert')}</span></label>`;
    const fillable = isVector(o) && o.type !== 'line';
    box.innerHTML = `<h3>${tr('ds.props')} · ${tr('ds.t.' + o.type)}</h3>
      <div class="row3">${field('X', 'x', r2(o.x), 'mm')}${field('Y', 'y', r2(o.y), 'mm')}${field(tr('ds.rot'), 'rot', r2(o.rot || 0), '°')}</div>
      <div class="row3">${field(tr('f.width'), 'w', r2(o.w), 'mm', 'min="0.1"')}${field(tr('f.height'), 'h', r2(o.h), 'mm', 'min="0"')}
        <label class="check lock"><input type="checkbox" id="dsLock" ${D.lock ? 'checked' : ''}/><span title="1:1">${icon('link')}</span></label></div>
      ${extra}
      <label class="full"><span>${tr('ds.layer')}</span><select data-k="layer">${layOpts(o.layer)}</select></label>
      ${L.op === 'engrave' && fillable ? `<div class="ds-tog wide"><button type="button" data-fillmode="fill" class="${o.fill !== false && !o.stroke ? 'on' : ''}">${tr('ds.fill')}</button><button type="button" data-fillmode="stroke" class="${o.fill === false ? 'on' : ''}">${tr('ds.stroke')}</button><button type="button" data-fillmode="both" class="${o.fill !== false && o.stroke ? 'on' : ''}">${tr('ds.both')}</button></div>` : ''}
      ${L.op === 'engrave' && (o.stroke || o.fill === false || o.type === 'line') ? `<div class="row3">${field(tr('ds.strokeW'), 'strokeW', o.strokeW || 0.3, 'mm', 'min="0.1" step="0.1"')}</div>` : ''}
      <div class="btn-row ds-actions">${o.type === 'image' ? `<button type="button" class="btn ghost" data-pact="crop">${icon('fit')} ${tr('ds.crop')}</button>` : ''}${!isVector(o) ? `<button type="button" class="btn ghost" data-pact="vectorize">${icon('trace')} ${tr('ds.vec')}</button>` : ''}<button type="button" class="btn ghost" data-pact="outline">${icon('contour')} ${tr('ds.outline')}</button></div>`;
    box.querySelectorAll('input[type=number][data-k]').forEach(inp => inp.onchange = () => setProp(o, inp.dataset.k, parseFloat(inp.value)));
    box.querySelectorAll('[data-pact]').forEach(b => b.onclick = () => (b.dataset.pact === 'vectorize' ? vectorize() : b.dataset.pact === 'crop' ? cropImage(o) : outline()));
    box.querySelector('[data-k=layer]').onchange = e => { snapshot(); o.layer = e.target.value; if (layerOf(o).op !== 'engrave') o.stroke = false; commit(); };
    box.querySelector('#dsLock').onchange = e => { D.lock = e.target.checked; };
    const ta = box.querySelector('textarea[data-k=text]'); if (ta) ta.oninput = () => { o.text = ta.value; refreshText(o); D.cache.clear(); changed(false); renderPropsLive(); };
    if (ta) ta.onfocus = () => snapshot();
    const fi = box.querySelector('[data-k=font]'); if (fi) fi.onchange = () => { snapshot(); o.font = fi.value; D.lastFont = fi.value; refreshText(o); commit(); };
    box.querySelectorAll('[data-tog]').forEach(b => b.onclick = () => { snapshot(); o[b.dataset.tog] = !o[b.dataset.tog]; refreshText(o); commit(); });
    box.querySelectorAll('[data-fillmode]').forEach(b => b.onclick = () => { snapshot(); const m = b.dataset.fillmode; o.fill = m !== 'stroke'; o.stroke = m !== 'fill'; commit(); });
    box.querySelectorAll('.ds-mode button').forEach(b => b.onclick = () => { snapshot(); o.mode = b.dataset.mode; commit(); });
    const th = box.querySelector('[data-k=threshold]'); if (th) { th.onpointerdown = () => snapshot(); th.oninput = () => { o.threshold = +th.value; th.nextElementSibling.textContent = th.value; changed(false); }; th.onchange = commit; }
    const inv = box.querySelector('[data-c=invert]'); if (inv) inv.onchange = () => { snapshot(); o.invert = inv.checked; commit(); };
  }
  function renderPropsLive() {
    const o = selected().length === 1 ? selected()[0] : null, box = $('#dsProps'); if (!o || !box) return;
    for (const k of ['x', 'y', 'w', 'h', 'rot']) { const i = box.querySelector(`input[data-k=${k}]`); if (i && document.activeElement !== i) i.value = r2(o[k] || 0); }
  }
  function setProp(o, k, v) {
    if (!Number.isFinite(v)) return renderProps();
    snapshot();
    if (k === 'w' || k === 'h') {
      v = Math.max(k === 'h' && o.type === 'line' ? 0 : 0.1, v);
      const keep = D.lock || o.type === 'image' || o.type === 'text' || o.type === 'path';
      if (keep && o.w > 0 && o.h > 0) { const ratio = o.w / o.h; if (k === 'w') { o.w = v; o.h = r2(v / ratio); } else { o.h = v; o.w = r2(v * ratio); } }
      else o[k] = v;
    } else if (k === 'innerPct') o.inner = clamp(v / 100, 0.05, 0.95);
    else if (k === 'rot') o.rot = ((v % 360) + 360) % 360;
    else o[k] = v;
    commit();
  }

  function materialOptions(sel, op) {
    const mats = (S.data?.materials || []).filter(m => (op === 'engrave' ? m.op !== 'cut' : true));
    return `<option value="">${tr('job.custom')}</option>` + mats.map(m => `<option value="${esc(m.id)}" ${m.id === sel ? 'selected' : ''}>${esc(nm(m.name))} — ${m.speed}·${m.power}%${m.passes > 1 ? '×' + m.passes : ''}</option>`).join('');
  }
  function renderLayers() {
    const box = $('#dsLayers'); if (!box) return;
    box.innerHTML = `<div class="ds-layers-head"><h3>${tr('ds.layers')}</h3><button class="link" id="dsAddLayer">+ ${tr('ds.layer.add')}</button></div>` + D.doc.layers.map(L => {
      const n = D.doc.objects.filter(o => o.layer === L.id).length;
      return `<div class="ds-layer ${L.id === D.activeLayer ? 'active' : ''}" data-l="${L.id}">
        <div class="ds-layer-top">
          <input type="color" value="${L.color}" data-lk="color" title="${tr('ds.color')}"/>
          <input class="ds-lname" value="${esc(L.name)}" data-lk="name"/>
          <span class="ds-count">${n}</span>
          <button class="icon-btn sm ${L.visible ? '' : 'off'}" data-lact="vis" title="${tr('ds.visible')}">${icon(L.visible ? 'eye' : 'eyeOff')}</button>
          <button class="icon-btn sm" data-lact="del" title="${tr('delete')}">${icon('trash')}</button>
        </div>
        <div class="ds-layer-body">
          <select data-lk="op"><option value="engrave" ${L.op === 'engrave' ? 'selected' : ''}>${tr('ds.op.engrave')}</option><option value="score" ${L.op === 'score' ? 'selected' : ''}>${tr('ds.op.score')}</option><option value="cut" ${L.op === 'cut' ? 'selected' : ''}>${tr('ds.op.cut')}</option></select>
          <select data-lk="materialId">${materialOptions(L.materialId, L.op)}</select>
          <div class="row3">
            <label><span>${tr('f.speed')}</span><input type="number" data-lk="speed" value="${L.speed}" min="50" max="20000" step="50"/><em>mm/min</em></label>
            <label><span>${tr('f.power')}</span><input type="number" data-lk="power" value="${L.power}" min="0" max="100"/><em>%</em></label>
            <label><span>${tr('f.passes')}</span><input type="number" data-lk="passes" value="${L.passes}" min="1" max="20"/><em>×</em></label>
          </div>
        </div>
      </div>`;
    }).join('');
    box.querySelector('#dsAddLayer').onclick = () => {
      snapshot(); const id = 'L' + uid().slice(0, 4);
      D.doc.layers.push({ id, name: tr('ds.layer.new'), op: 'engrave', color: ['#ffc24b', '#c77dff', '#ff5468', '#46d4e8'][D.doc.layers.length % 4], materialId: '', speed: 3000, power: 20, passes: 1, lpmm: 10, visible: true });
      D.activeLayer = id; commit();
    };
    box.querySelectorAll('.ds-layer').forEach(el => {
      const L = D.doc.layers.find(l => l.id === el.dataset.l);
      el.onclick = e => { if (e.target.closest('input,select,button')) return; D.activeLayer = L.id; const s = selected(); if (s.length) { snapshot(); s.forEach(o => o.layer = L.id); commit(); } else renderLayers(); };
      el.querySelectorAll('[data-lk]').forEach(inp => inp.onchange = () => {
        snapshot(); const k = inp.dataset.lk;
        if (k === 'materialId') {
          L.materialId = inp.value; const m = S.data.materials.find(x => x.id === inp.value);
          if (m) { L.speed = m.speed; L.power = m.power; L.passes = m.passes || 1; L.lpmm = m.lpmm || 10; if (m.op === 'cut' && L.op === 'engrave') L.op = 'cut'; }
        } else if (['speed', 'power', 'passes'].includes(k)) { L[k] = Math.max(k === 'power' ? 0 : 1, parseFloat(inp.value) || 0); L.materialId = ''; }
        else L[k] = inp.value;
        if (k === 'op') D.doc.objects.filter(o => o.layer === L.id).forEach(o => { if (L.op !== 'engrave') o.stroke = false; });
        commit();
      });
      el.querySelector('[data-lact=vis]').onclick = () => { snapshot(); L.visible = !L.visible; D.sel = D.sel.filter(id => layerOf(byId(id)).visible); commit(); };
      el.querySelector('[data-lact=del]').onclick = async () => {
        if (D.doc.layers.length <= 1) return;
        const n = D.doc.objects.filter(o => o.layer === L.id).length;
        if (n && !(await confirmBox(tr('ds.layer.delT'), tr('ds.layer.delB', { n }), tr('delete')))) return;
        snapshot(); D.doc.objects = D.doc.objects.filter(o => o.layer !== L.id); D.doc.layers = D.doc.layers.filter(l => l !== L); commit();
      };
    });
  }

  let lastBuild = null;
  function updateStats() {
    lastBuild = null;
    const b = designBounds();
    $('#dsSize').textContent = b ? `${b.w.toFixed(1)} × ${b.h.toFixed(1)} mm` : '—';
    $('#dsCount').textContent = D.doc.objects.length;
    if (!b) { $('#dsTime').textContent = '—'; markSteps(); return; }
    try { lastBuild = buildGcode(); $('#dsTime').textContent = lastBuild ? `~${fmtTime(GC.estimate(lastBuild.gcode))}` : '—'; }
    catch (err) { console.error(err); $('#dsTime').textContent = '!'; }
    markSteps();
  }
  function markSteps() {
    const has = D.doc.objects.length > 0;
    $('#dsZero').classList.toggle('done', !!S.job.zeroSet);
    $('#dsFrame').classList.toggle('done', D.framed);
    ['#dsFrame', '#dsStart', '#dsSaveNc'].forEach(id => $(id).disabled = !has);
  }
  function build() { if (!lastBuild) lastBuild = buildGcode(); return lastBuild; }

  // ------------------------------------------------------------------ laser
  async function frameIt() { const b = build(); if (!b) return; await doFrame(b.bounds, () => { D.framed = true; markSteps(); }, 'design'); }
  async function start() {
    const b = build(); if (!b || !ready()) return;
    if (isRotary()) { toast(tr('ds.rotaryWarn'), 'bad'); return; }
    if (!D.framed && !(await confirmBox(tr('safe.title'), tr('safe.noFrame'), tr('safe.anyway'), 'ghost'))) return;
    const used = D.doc.layers.filter(l => l.visible && D.doc.objects.some(o => o.layer === l.id));
    const summary = sumBox([
      [tr('job.size'), `${b.w.toFixed(1)}×${b.h.toFixed(1)}`], [tr('job.time'), `~${fmtTime(GC.estimate(b.gcode))}`],
      ...used.map(l => [esc(l.name), `${l.speed} · ${l.power}%${l.passes > 1 ? ' ×' + l.passes : ''}`]),
    ]);
    if (!(await safetyCheck(summary))) return;
    const title = D.fileName || tr('tab.design');
    const main = used.find(l => l.materialId) || used[0];
    const mat = S.data.materials.find(m => m.id === main?.materialId);
    runGcode(b.gcode, title, j => askResult({
      date: new Date().toISOString(), kind: 'design', title, materialId: mat?.id || '', materialName: mat ? nm(mat.name) : '',
      speed: main?.speed, power: main?.power, passes: main?.passes, size: `${b.w.toFixed(1)}×${b.h.toFixed(1)} mm`,
      profile: S.activeProfile || '', seconds: Math.round(j.seconds), completed: j.ok,
      notes: used.map(l => `${l.name}: ${l.speed}/${l.power}%×${l.passes}`).join(' · '),
    }), { origin: 'design', center: b.center });
  }

  // ------------------------------------------------------------------ files
  async function saveProject() {
    const name = (D.fileName || 'design').replace(/\.\w+$/, '') + '.lsd';
    const p = await window.api.saveText({ name, text: JSON.stringify(D.doc), filters: [{ name: 'LaserStudio Design', extensions: ['lsd'] }] });
    if (p) { D.fileName = p.split(/[\\/]/).pop(); renderTitle(); toast(tr('saved'), 'ok'); }
  }
  async function openProject() {
    const f = await window.api.openText({ filters: [{ name: 'LaserStudio Design', extensions: ['lsd', 'json'] }] }); if (!f) return;
    try {
      const doc = JSON.parse(f.text); if (!doc.objects || !doc.layers) throw new Error('format');
      snapshot(); D.doc = doc; D.sel = []; D.fileName = f.name; D.cache.clear(); renderTitle(); commit();
      setTimeout(() => fit(padBox(designBounds())), 30);
    } catch { toast(tr('ds.badFile'), 'bad'); }
  }
  async function newProject() {
    if (D.doc.objects.length && !(await confirmBox(tr('ds.new'), tr('ds.newConfirm'), tr('ds.new')))) return;
    snapshot(); D.doc = newDoc(); D.sel = []; D.fileName = ''; D.activeLayer = 'L1'; renderTitle(); commit(); fit();
  }
  function svgExport() {
    const b = designBounds(); if (!b) return;
    const parts = [];
    for (const o of D.doc.objects) {
      const L = layerOf(o); if (!L.visible) continue;
      const tf = `translate(${r2(o.x)} ${r2(o.y)}) rotate(${r2(o.rot || 0)}) scale(${o.fx || 1} ${o.fy || 1})`;
      if (isVector(o)) {
        const d = vectorLocal(o).map(p => 'M' + p.pts.map(([x, y]) => `${r2(x)} ${r2(y)}`).join(' L') + (p.closed ? ' Z' : '')).join(' ');
        const fill = L.op === 'engrave' && o.fill !== false && o.type !== 'line';
        parts.push(`<path transform="${tf}" d="${d}" fill="${fill ? L.color : 'none'}" fill-rule="evenodd" stroke="${fill && !o.stroke ? 'none' : L.color}" stroke-width="${L.op === 'engrave' ? (o.strokeW || 0.3) : 0.1}"/>`);
      } else if (o.type === 'text') {
        const tb = textBox(o);
        const lines = tb.lines.map((ln, i) => `<tspan x="0" y="${i * tb.LH}">${esc(ln)}</tspan>`).join('');
        parts.push(`<text transform="${tf} scale(${o.w / tb.w} ${o.h / tb.h}) translate(${-(tb.x0 + tb.w / 2)} ${-(tb.y0 + tb.h / 2)})" font-family="${esc(o.font)}" font-size="100" font-weight="${o.bold ? 'bold' : 'normal'}" font-style="${o.italic ? 'italic' : 'normal'}" text-anchor="middle" fill="${L.color}">${lines}</text>`);
      } else if (o.type === 'image') {
        const m = imgMask(o); if (m) parts.push(`<image transform="${tf}" x="${-o.w / 2}" y="${-o.h / 2}" width="${o.w}" height="${o.h}" href="${tinted(m, L.color).toDataURL()}"/>`);
      }
    }
    const svg = `<?xml version="1.0" encoding="UTF-8"?>\n<svg xmlns="http://www.w3.org/2000/svg" width="${r2(b.w)}mm" height="${r2(b.h)}mm" viewBox="${r2(b.x0)} ${r2(b.y0)} ${r2(b.w)} ${r2(b.h)}">\n<!-- LaserStudio by Lowegate Studio -->\n${parts.join('\n')}\n</svg>\n`;
    window.api.saveText({ name: (D.fileName || 'design').replace(/\.\w+$/, '') + '.svg', text: svg, filters: [{ name: 'SVG', extensions: ['svg'] }] }).then(p => p && toast(tr('saved'), 'ok'));
  }
  async function saveNc() {
    const b = build(); if (!b) return;
    const p = await window.api.saveGcode((D.fileName || 'design').replace(/\.\w+$/, '') + '.nc', b.gcode);
    if (p) toast(tr('saved'), 'ok');
  }
  function renderTitle() { const e = $('#dsFile'); if (e) e.textContent = D.fileName || tr('ds.untitled'); }
  const padBox = b => b ? { x0: b.x0 - 15, y0: b.y0 - 15, w: b.w + 30, h: b.h + 30 } : null;

  // ------------------------------------------------------------------ init
  function wireUI() {
    canvas = $('#dsCanvas'); ctx = canvas.getContext('2d');
    canvas.tabIndex = 0;
    canvas.addEventListener('pointerdown', e => { canvas.setPointerCapture(e.pointerId); onDown(e); });
    canvas.addEventListener('pointermove', onMove);
    canvas.addEventListener('pointerup', onUp);
    canvas.addEventListener('pointercancel', onUp);
    canvas.addEventListener('wheel', onWheel, { passive: false });
    canvas.addEventListener('contextmenu', e => e.preventDefault());
    canvas.addEventListener('dblclick', e => {
      const r = canvas.getBoundingClientRect(), o = hitObject(mx(e.clientX - r.left), my(e.clientY - r.top));
      if (o?.type === 'text') { const ta = $('#dsProps textarea'); if (ta) { ta.focus(); ta.select(); } }
    });
    const wrap = $('#dsWrap');
    wrap.addEventListener('dragover', e => { e.preventDefault(); wrap.classList.add('over'); });
    wrap.addEventListener('dragleave', () => wrap.classList.remove('over'));
    wrap.addEventListener('drop', async e => {
      e.preventDefault(); wrap.classList.remove('over');
      const r = canvas.getBoundingClientRect();
      for (const f of e.dataTransfer.files) await addImageFile(f, [mx(e.clientX - r.left), my(e.clientY - r.top)]);
    });
    window.addEventListener('keydown', onKey);
    window.addEventListener('keyup', e => { if (e.key === ' ') { D.space = false; canvas.style.cursor = ''; } });
    window.addEventListener('resize', requestDraw);
    new ResizeObserver(() => requestDraw()).observe(wrap);

    $$('#dsTools [data-tool]').forEach(b => b.onclick = () => {
      if (b.dataset.tool === 'image') { $('#dsImgIn').click(); return; }
      if (b.dataset.tool === 'text') { addText(); return; }
      setTool(b.dataset.tool);
    });
    $('#dsImgIn').onchange = async e => { for (const f of e.target.files) await addImageFile(f); e.target.value = ''; };
    const act = { undo, redo, dup: () => duplicate(), del, flipx: () => flip('x'), flipy: () => flip('y'), rot90: rotate90, front: () => order(1), back: () => order(-1),
      left: () => align('left'), hcenter: () => align('hcenter'), right: () => align('right'), top: () => align('top'), vcenter: () => align('vcenter'), bottom: () => align('bottom'),
      bed: () => align('bed'), vectorize, outline, fit: () => fit(padBox(designBounds())), fitbed: () => fit(), zin: () => zoomBy(1.25), zout: () => zoomBy(0.8),
      snap: () => { D.snap = !D.snap; $('[data-act=snap]').classList.toggle('on', D.snap); },
      new: newProject, open: openProject, save: saveProject, svg: svgExport };
    $$('#tab-design [data-act]').forEach(b => b.onclick = () => act[b.dataset.act]?.());
    $('[data-act=snap]').classList.toggle('on', D.snap);
    $('#dsZero').onclick = async () => { await setZero(); markSteps(); };
    $('#dsFrame').onclick = frameIt;
    $('#dsStart').onclick = start;
    $('#dsSaveNc').onclick = saveNc;
    $('#dsSim').onclick = () => { const b = build(); if (b) simulate(b.gcode, 'design', b.center); else if (LIVE.state?.kind === 'sim') LIVE.stopSim(); };
    // live laser: design jobs sit on the design centre, Job-tab jobs on the image mirrored from the Job tab
    LIVE.view('design', $('#dsLive'), st => {
      let c = null;
      if (st.origin === 'design') c = st.center || build()?.center;
      else if (st.origin === 'job') { const o = D.doc.objects.find(o => o.link === 'job'); c = o ? { x: o.x, y: o.y } : { x: BED / 2, y: BED / 2 }; }
      if (!c) return null;
      const s = D.view.scale;
      return { A: D.view.ox + c.x * s, B: D.view.oy + c.y * s, k: s };
    }, { dim: true, plan: true, glow: true });
    $('#dsFonts').innerHTML = FONTS.map(f => `<option value="${f}">`).join('');
  }
  function zoomBy(k) {
    const r = canvas.getBoundingClientRect(), X = r.width / 2, Y = r.height / 2, wx = mx(X), wy = my(Y);
    D.view.scale = clamp(D.view.scale * k, 0.5, 80); D.view.ox = X - wx * D.view.scale; D.view.oy = Y - wy * D.view.scale; requestDraw(); renderZoom();
  }

  let firstShow = true, fitPending = false;
  window.DS = {
    init() { D.doc = newDoc(); D.activeLayer = 'L1'; wireUI(); renderTitle(); changed(); },
    show() { requestAnimationFrame(() => { if (fitPending) { fit(padBox(designBounds())); fitPending = false; firstShow = false; } else if (firstShow) { fit(); firstShow = false; } requestDraw(); markSteps(); }); },
    i18n() {
      if (!D.doc) return;
      // rename the untouched default layers in the new language
      const def = { L1: 'engrave', L2: 'score', L3: 'cut' }, names = ['it', 'en', 'de'].flatMap(l => Object.values(def).map(k => I18N[l]?.['ds.layer.' + k]));
      D.doc.layers.forEach(L => { if (def[L.id] && names.includes(L.name)) L.name = tr('ds.layer.' + def[L.id]); });
      renderTitle(); renderProps(); renderLayers(); updateStats(); requestDraw();
    },
    refreshMaterials() { renderLayers(); },
    /** the Job tab image (loaded by hand or by the assistant) shown here as an object linked to it */
    syncJobImage(p) {
      let o = D.doc.objects.find(o => o.link === 'job');
      const L = D.doc.layers.find(l => l.op === 'engrave') || D.doc.layers[0];
      const fresh = !o;
      if (fresh) {
        snapshot();
        o = { ...defaults('image'), layer: L.id, link: 'job', x: BED / 2, y: BED / 2 };
        D.doc.objects.push(o);
      } else if (o.src !== p.src) { o.x = BED / 2; o.y = BED / 2; }
      Object.assign(o, { src: p.src, name: p.name, w: r2(p.w), h: r2(p.h), mode: p.mode, threshold: p.threshold, invert: !!p.invert, removeBg: !!p.removeBg, fx: p.mirror ? -1 : 1, fy: 1, rot: 0 });
      // the engrave layer follows the Job settings while it holds only this image
      if (p.layer && D.doc.objects.every(x => x === o || x.layer !== L.id)) Object.assign(L, p.layer);
      if (!D.fileName) D.fileName = p.name;
      D.framed = false; renderTitle(); changed();
      if (fresh || o.src !== D.lastSyncSrc) { D.lastSyncSrc = o.src; fitPending = true; requestAnimationFrame(() => { if (canvas.getBoundingClientRect().width) { fit(padBox(designBounds())); fitPending = false; firstShow = false; } }); }
    },
    // developer/test hook (used by LS_JS screenshots)
    _dev: () => ({ D, makeOutline, selected, addObject, defaults, refreshText, buildGcode, changed, fit, padBox, designBounds, vectorize, imgEls }),
  };

  // design-only icons
  Object.assign(ICON_PATHS, {
    cursor: '<path d="M5 3.5l13 7.2-6 1.3-2.7 5.8z"/>',
    square: '<rect x="4.5" y="4.5" width="15" height="15" rx="2"/>',
    circle: '<circle cx="12" cy="12" r="7.5"/>',
    hexagon: '<path d="M12 3.5l7.4 4.25v8.5L12 20.5l-7.4-4.25v-8.5z"/>',
    star: '<path d="M12 3.5l2.6 5.5 6 .7-4.4 4.1 1.2 5.9L12 16.8l-5.4 2.9 1.2-5.9-4.4-4.1 6-.7z"/>',
    pen: '<path d="M4.5 19.5L19.5 4.5"/><circle cx="4.5" cy="19.5" r="1.4"/><circle cx="19.5" cy="4.5" r="1.4"/>',
    type: '<path d="M5 6.5V4.5h14v2M12 4.5v15M9 19.5h6"/>',
    image: '<rect x="3.5" y="4.5" width="17" height="15" rx="2"/><circle cx="9" cy="10" r="1.8"/><path d="M4 17.5l5-4.5 4 3.5 3-2.5 4.5 3.5"/>',
    hand: '<path d="M8 13V6.5a1.5 1.5 0 013 0V12M11 11.5V5a1.5 1.5 0 013 0v6.5M14 11.5V6.5a1.5 1.5 0 013 0v7c0 4-2.5 6.5-6 6.5-2.5 0-4-1.2-5.5-3.5L4 13.5a1.5 1.5 0 012.5-1.5L8 13.5"/>',
    undo: '<path d="M9 14.5L4.5 10 9 5.5"/><path d="M4.5 10H15a5 5 0 010 10h-3"/>',
    redo: '<path d="M15 14.5l4.5-4.5L15 5.5"/><path d="M19.5 10H9a5 5 0 000 10h3"/>',
    copy: '<rect x="8.5" y="8.5" width="11" height="11" rx="2"/><path d="M15.5 8.5V6a1.5 1.5 0 00-1.5-1.5H6A1.5 1.5 0 004.5 6v8A1.5 1.5 0 006 15.5h2.5"/>',
    trash: '<path d="M4.5 7h15M10 7V4.5h4V7M6.5 7l1 13h9l1-13M10 11v5.5M14 11v5.5"/>',
    flipH: '<path d="M12 3.5v17"/><path d="M9 7L3.5 17H9zM15 7l5.5 10H15z"/>',
    flipV: '<path d="M3.5 12h17"/><path d="M7 9L17 3.5V9zM7 15l10 5.5V15z"/>',
    rot90: '<path d="M5 12a7 7 0 1 0 2.1-5"/><path d="M4.5 3.5V8H9"/>',
    front: '<rect x="8.5" y="8.5" width="11" height="11" rx="1.5" fill="currentColor" fill-opacity=".25"/><path d="M4.5 15.5v-11h11"/>',
    back: '<rect x="4.5" y="4.5" width="11" height="11" rx="1.5"/><path d="M19.5 8.5v11h-11" stroke-dasharray="2 2"/>',
    alLeft: '<path d="M4.5 3.5v17"/><rect x="7" y="6" width="11" height="4" rx="1"/><rect x="7" y="14" width="7" height="4" rx="1"/>',
    alHC: '<path d="M12 3.5v17"/><rect x="5.5" y="6" width="13" height="4" rx="1"/><rect x="8" y="14" width="8" height="4" rx="1"/>',
    alRight: '<path d="M19.5 3.5v17"/><rect x="6" y="6" width="11" height="4" rx="1"/><rect x="10" y="14" width="7" height="4" rx="1"/>',
    alTop: '<path d="M3.5 4.5h17"/><rect x="6" y="7" width="4" height="11" rx="1"/><rect x="14" y="7" width="4" height="7" rx="1"/>',
    alVC: '<path d="M3.5 12h17"/><rect x="6" y="5.5" width="4" height="13" rx="1"/><rect x="14" y="8" width="4" height="8" rx="1"/>',
    alBottom: '<path d="M3.5 19.5h17"/><rect x="6" y="6" width="4" height="11" rx="1"/><rect x="14" y="10" width="4" height="7" rx="1"/>',
    target: '<circle cx="12" cy="12" r="7.5"/><circle cx="12" cy="12" r="2.5"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3"/>',
    trace: '<path d="M4 18c3-9 6 1 8-6s5-4 8-7"/><circle cx="4" cy="18" r="1.5"/><circle cx="12" cy="12" r="1.5"/><circle cx="20" cy="5" r="1.5"/>',
    contour: '<rect x="3.5" y="3.5" width="17" height="17" rx="5" stroke-dasharray="3 2"/><path d="M8 15.5l2.5-7 2.5 5 1.5-2.5 1.5 4.5"/>',
    fit: '<path d="M4 9V4.5h4.5M15.5 4.5H20V9M20 15v4.5h-4.5M8.5 19.5H4V15"/>',
    zoomIn: '<circle cx="10.5" cy="10.5" r="6"/><path d="M15 15l5 5M10.5 8v5M8 10.5h5"/>',
    zoomOut: '<circle cx="10.5" cy="10.5" r="6"/><path d="M15 15l5 5M8 10.5h5"/>',
    grid: '<path d="M4.5 4.5h15v15h-15zM9.5 4.5v15M14.5 4.5v15M4.5 9.5h15M4.5 14.5h15"/>',
    eye: '<path d="M2.5 12s3.5-6.5 9.5-6.5S21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z"/><circle cx="12" cy="12" r="2.8"/>',
    eyeOff: '<path d="M4 4l16 16M10 5.7a9.6 9.6 0 012-.2c6 0 9.5 6.5 9.5 6.5a17 17 0 01-2.6 3.4M6.3 7.4C3.9 9.1 2.5 12 2.5 12S6 18.5 12 18.5a9 9 0 004.4-1.1"/>',
    file: '<path d="M6 3.5h8l4 4v13H6z"/><path d="M14 3.5v4h4"/>',
    folder: '<path d="M3.5 6.5a1 1 0 011-1H9l2 2h8.5a1 1 0 011 1v10a1 1 0 01-1 1h-15a1 1 0 01-1-1z"/>',
    save: '<path d="M5 4.5h11l3.5 3.5v11.5h-14.5z"/><path d="M8 4.5v5h7v-5M8 19.5v-6h8v6"/>',
    download: '<path d="M12 4v11m0 0l-4.5-4.5M12 15l4.5-4.5M4.5 19.5h15"/>',
  });
})();
