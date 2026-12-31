// G-code generators. Work origin (X0 Y0) = centre of the design.
// Laser mode GRBL ($32=1), $30=1000 → S = power% × 10.
const SMAX = 1000;
const f2 = n => (Math.round(n * 100) / 100).toFixed(2);
const sOf = p => Math.round(Math.max(0, Math.min(100, p)) / 100 * SMAX);

function header(note) { return [`; LaserStudio — ${note}`, 'G21 G90 G54', 'M5 S0']; }
function footer() { return ['M5 S0', 'G0 X0 Y0']; }

/** mask: {w, h, data: Uint8Array (1 = burn)}, row 0 = top. Size in mm. */
function raster(mask, { widthMm, heightMm, speed, power, passes = 1, note = '' }) {
  const px = widthMm / mask.w, py = heightMm / mask.h;
  const x0 = -widthMm / 2, y0 = -heightMm / 2;
  const s = sOf(power);
  const out = header(`raster ${f2(widthMm)}x${f2(heightMm)} mm F${speed} S${s} ${note}`);
  for (let pass = 0; pass < passes; pass++) {
    out.push(`F${speed}`, 'M4 S0');
    let dir = 1;
    for (let r = 0; r < mask.h; r++) {
      const row = mask.data.subarray(r * mask.w, (r + 1) * mask.w);
      const segs = [];
      let start = -1;
      for (let c = 0; c <= mask.w; c++) {
        const on = c < mask.w && row[c];
        if (on && start < 0) start = c;
        if (!on && start >= 0) { segs.push([start, c]); start = -1; }
      }
      if (!segs.length) continue;
      const y = y0 + (mask.h - 1 - r) * py + py / 2;
      const ordered = dir > 0 ? segs : segs.slice().reverse().map(([a, b]) => [b, a]);
      for (const [a, b] of ordered) {
        out.push(`G0 X${f2(x0 + a * px)} Y${f2(y)}`, `G1 X${f2(x0 + b * px)} S${s}`);
      }
      dir = -dir;
    }
    out.push('M5 S0');
  }
  return out.concat(footer()).join('\n') + '\n';
}

/** Laser-off rectangle around the design, to check placement. */
function frame(widthMm, heightMm) {
  const w = widthMm / 2, h = heightMm / 2;
  return header(`frame ${f2(widthMm)}x${f2(heightMm)} mm (laser OFF)`).concat([
    'F3000', `G0 X${f2(-w)} Y${f2(-h)}`, 'M3 S0',
    `G1 X${f2(w)} Y${f2(-h)}`, `G1 X${f2(w)} Y${f2(h)}`, `G1 X${f2(-w)} Y${f2(h)}`, `G1 X${f2(-w)} Y${f2(-h)}`,
  ]).concat(footer()).join('\n') + '\n';
}

function rectPath(cx, cy, w, h) {
  const x0 = cx - w / 2, x1 = cx + w / 2, y0 = cy - h / 2, y1 = cy + h / 2;
  return { start: [x0, y0], moves: [[x1, y0], [x1, y1], [x0, y1], [x0, y0]] };
}
/** Rectangle with rounded corners (r mm), counter-clockwise from the bottom edge. */
function roundRectPath(cx, cy, w, h, r) {
  r = Math.max(0, Math.min(r, w / 2, h / 2));
  if (!r) return rectPath(cx, cy, w, h);
  const x0 = cx - w / 2 + r, x1 = cx + w / 2 - r, y0 = cy - h / 2 + r, y1 = cy + h / 2 - r;
  const n = Math.max(6, Math.ceil(Math.PI * r / 2 / 0.3));
  const pts = [];
  const arc = (ax, ay, a0) => { for (let i = 0; i <= n; i++) { const a = (a0 + 90 * i / n) * Math.PI / 180; pts.push([ax + r * Math.cos(a), ay + r * Math.sin(a)]); } };
  arc(x1, y0, -90); arc(x1, y1, 0); arc(x0, y1, 90); arc(x0, y0, 180);
  return { start: [x0, cy - h / 2], moves: pts.concat([[x0, cy - h / 2]]) };
}
function circlePath(cx, cy, d) {
  const r = d / 2, n = Math.max(24, Math.ceil(Math.PI * d / 0.5));
  const pts = [];
  for (let i = 1; i <= n; i++) { const a = (i / n) * 2 * Math.PI; pts.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]); }
  return { start: [cx + r, cy], moves: pts };
}
function cutPath(path, speed, power, passes) {
  const out = [];
  for (let p = 0; p < passes; p++) {
    out.push(`G0 X${f2(path.start[0])} Y${f2(path.start[1])}`, `F${speed}`, `M3 S${sOf(power)}`);
    for (const [x, y] of path.moves) out.push(`G1 X${f2(x)} Y${f2(y)}`);
    out.push('M5 S0');
  }
  return out;
}

/** Simple cut shape centred on the origin. */
function cutShape({ shape, widthMm, heightMm, speed, power, passes = 1, radius = 0 }) {
  const path = shape === 'circle' ? circlePath(0, 0, widthMm) : roundRectPath(0, 0, widthMm, heightMm, radius);
  return header(`cut ${shape} ${f2(widthMm)}x${f2(shape === 'circle' ? widthMm : heightMm)} mm${radius && shape !== 'circle' ? ` R${radius}` : ''} F${speed} ${power}% x${passes}`)
    .concat(cutPath(path, speed, power, passes)).concat(footer()).join('\n') + '\n';
}

/** Engrave test grid: rows = speeds (top→bottom), columns = powers (left→right). */
function engraveGrid({ speeds, powers, side = 8, gap = 3, lpmm = 10 }) {
  const step = 1 / lpmm;
  const totW = powers.length * side + (powers.length - 1) * gap;
  const totH = speeds.length * side + (speeds.length - 1) * gap;
  const out = header(`engrave grid speeds ${speeds.join('/')} powers ${powers.join('/')}`);
  speeds.forEach((v, ri) => {
    powers.forEach((p, ci) => {
      const x0 = -totW / 2 + ci * (side + gap), y0 = totH / 2 - side - ri * (side + gap);
      out.push(`; square F${v} ${p}%`, `F${v}`, 'M4 S0');
      const n = Math.round(side / step);
      for (let k = 0; k < n; k++) {
        const y = y0 + k * step + step / 2;
        const [a, b] = k % 2 ? [x0 + side, x0] : [x0, x0 + side];
        out.push(`G0 X${f2(a)} Y${f2(y)}`, `G1 X${f2(b)} S${sOf(p)}`);
      }
      out.push('M5 S0');
    });
  });
  return { gcode: out.concat(footer()).join('\n') + '\n', width: totW, height: totH };
}

/** Cut test: one square per speed, fastest first (safer). */
function cutTest({ speeds, power = 100, passes = 1, side = 10, gap = 4 }) {
  const sorted = speeds.slice().sort((a, b) => b - a);
  const totW = sorted.length * side + (sorted.length - 1) * gap;
  const out = header(`cut test speeds ${sorted.join('/')} ${power}% x${passes}`);
  sorted.forEach((v, i) => {
    out.push(`; cut F${v}`);
    out.push(...cutPath(rectPath(-totW / 2 + side / 2 + i * (side + gap), 0, side, side), v, power, passes));
  });
  return { gcode: out.concat(footer()).join('\n') + '\n', width: totW, height: side, order: sorted };
}

/** Rough duration estimate (s): G1 at programmed feed, G0 at ~4000 mm/min, +25% for acceleration. */
function estimate(gcode) {
  let x = 0, y = 0, f = 1000, t = 0, mode = 0;
  for (const raw of gcode.split('\n')) {
    const l = raw.replace(/;.*/, '').toUpperCase();
    if (!l.trim()) continue;
    const g = l.match(/G0*([01])(?!\d)/); if (g) mode = Number(g[1]);
    const fm = l.match(/F([\d.]+)/); if (fm) f = Number(fm[1]);
    const xm = l.match(/X(-?[\d.]+)/), ym = l.match(/Y(-?[\d.]+)/);
    if (!xm && !ym) continue;
    const nx = xm ? Number(xm[1]) : x, ny = ym ? Number(ym[1]) : y;
    const d = Math.hypot(nx - x, ny - y);
    t += d / (mode === 0 ? 4000 : f) * 60 + 0.004;
    x = nx; y = ny;
  }
  return t * 1.25;
}

/** Bounding box of all motion (for "does it fit" checks). */
function bounds(gcode) {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const l of gcode.split('\n')) {
    const xm = l.match(/X(-?[\d.]+)/), ym = l.match(/Y(-?[\d.]+)/);
    if (xm) { minX = Math.min(minX, +xm[1]); maxX = Math.max(maxX, +xm[1]); }
    if (ym) { minY = Math.min(minY, +ym[1]); maxY = Math.max(maxY, +ym[1]); }
  }
  return { minX, minY, maxX, maxY, width: maxX - minX, height: maxY - minY };
}

window.GC = { raster, frame, cutShape, engraveGrid, cutTest, estimate, bounds, sOf };
