// Image → burn mask. Runs in the renderer with a canvas.
// opts: {mode: 'dark'|'light', threshold 0-255, removeBg bool, bgTolerance, invert}

async function loadImage(file) {
  if (file.type === 'image/svg+xml' || /\.svg$/i.test(file.name || '')) file = await svgSized(file);
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = reject;
    img.src = url;
  });
}

/** SVGs with width="100%" or no size have no intrinsic size in an <img>: give them one
 *  (2400 px on the long side, from the viewBox) so they rasterise sharply. */
async function svgSized(file) {
  const doc = new DOMParser().parseFromString(await file.text(), 'image/svg+xml');
  const svg = doc.documentElement;
  if (!svg || svg.nodeName.toLowerCase() !== 'svg') return file;
  const vb = (svg.getAttribute('viewBox') || '').split(/[\s,]+/).map(Number);
  let w = parseFloat(svg.getAttribute('width')), h = parseFloat(svg.getAttribute('height'));
  const pct = /%/.test(svg.getAttribute('width') || '') || /%/.test(svg.getAttribute('height') || '');
  if (vb.length === 4 && vb[2] > 0 && vb[3] > 0 && (pct || !w || !h)) { w = vb[2]; h = vb[3]; }
  if (!w || !h) return file;
  const k = 2400 / Math.max(w, h);
  svg.setAttribute('width', Math.round(w * k)); svg.setAttribute('height', Math.round(h * k));
  return new File([new XMLSerializer().serializeToString(doc)], file.name || 'image.svg', { type: 'image/svg+xml' });
}

/** Bounding box (in source pixels) of what would be burned, so the size refers to the design itself. */
function contentBox(img, opts) {
  const k = Math.min(1, 800 / Math.max(img.width, img.height));
  const m = makeMask(img, img.width * k, img.height * k, opts);
  let x0 = m.w, y0 = m.h, x1 = -1, y1 = -1;
  for (let y = 0; y < m.h; y++) for (let x = 0; x < m.w; x++) if (m.data[y * m.w + x]) {
    if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
  }
  if (x1 < 0) return { sx: 0, sy: 0, sw: img.width, sh: img.height };
  const pad = 1;
  x0 = Math.max(0, x0 - pad); y0 = Math.max(0, y0 - pad); x1 = Math.min(m.w - 1, x1 + pad); y1 = Math.min(m.h - 1, y1 + pad);
  return { sx: x0 / k, sy: y0 / k, sw: (x1 - x0 + 1) / k, sh: (y1 - y0 + 1) / k };
}

/** Mask of the crop box only, at w×h. The whole image is processed (so background removal
 *  still sees the real image border), then the box is cut out. */
function makeCroppedMask(img, w, h, opts, box) {
  w = Math.max(1, Math.round(w)); h = Math.max(1, Math.round(h));
  const sx = w / box.sw, sy = h / box.sh;
  const full = makeMask(img, img.width * sx, img.height * sy, opts);
  const ox = Math.round(box.sx * sx), oy = Math.round(box.sy * sy);
  const data = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    const fy = oy + y; if (fy < 0 || fy >= full.h) continue;
    for (let x = 0; x < w; x++) { const fx = ox + x; if (fx >= 0 && fx < full.w) data[y * w + x] = full.data[fy * full.w + fx]; }
  }
  return { w, h, data };
}

/** Render the whole image at w×h (pixels = laser lines) and threshold it. */
function makeMask(img, w, h, opts) {
  w = Math.max(1, Math.round(w)); h = Math.max(1, Math.round(h));
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const ctx = c.getContext('2d', { willReadFrequently: true });
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.fillStyle = opts.mode === 'light' ? '#000' : '#fff'; // transparent pixels = not burned
  ctx.fillRect(0, 0, w, h);
  ctx.drawImage(img, 0, 0, w, h);
  const px = ctx.getImageData(0, 0, w, h).data;
  const lum = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) lum[i] = 0.299 * px[i * 4] + 0.587 * px[i * 4 + 1] + 0.114 * px[i * 4 + 2];

  const data = new Uint8Array(w * h);
  const t = opts.threshold;
  for (let i = 0; i < w * h; i++) {
    let burn;
    if (opts.mode === 'color') {
      // coloured (saturated) pixels; black, white and greys stay unburned. Threshold 128 ≈ saturation 60.
      const r = px[i * 4], g = px[i * 4 + 1], b = px[i * 4 + 2];
      burn = Math.max(r, g, b) - Math.min(r, g, b) > t * 60 / 128;
    } else burn = opts.mode === 'light' ? lum[i] > t : lum[i] < t;
    data[i] = burn ^ (opts.invert ? 1 : 0);
  }

  if (opts.removeBg) {
    // flood fill from the border through pixels close to the border colour → never burned
    const tol = (opts.bgTolerance ?? 40) ** 2;
    const bg = borderColour(px, w, h);
    const seen = new Uint8Array(w * h);
    const stack = [];
    const near = i => {
      const dr = px[i * 4] - bg[0], dg = px[i * 4 + 1] - bg[1], db = px[i * 4 + 2] - bg[2];
      return dr * dr + dg * dg + db * db <= tol;
    };
    for (let x = 0; x < w; x++) { stack.push(x, (h - 1) * w + x); }
    for (let y = 0; y < h; y++) { stack.push(y * w, y * w + w - 1); }
    while (stack.length) {
      const i = stack.pop();
      if (seen[i] || !near(i)) continue;
      seen[i] = 1; data[i] = 0;
      const x = i % w, y = (i / w) | 0;
      if (x > 0) stack.push(i - 1);
      if (x < w - 1) stack.push(i + 1);
      if (y > 0) stack.push(i - w);
      if (y < h - 1) stack.push(i + w);
    }
  }
  return { w, h, data };
}

function borderColour(px, w, h) {
  const s = [0, 0, 0]; let n = 0;
  const add = i => { s[0] += px[i * 4]; s[1] += px[i * 4 + 1]; s[2] += px[i * 4 + 2]; n++; };
  for (let x = 0; x < w; x++) { add(x); add((h - 1) * w + x); }
  for (let y = 0; y < h; y++) { add(y * w); add(y * w + w - 1); }
  return s.map(v => v / n);
}

/** Left/right mirror, for engraving the back of a transparent piece read from the front. */
function mirrorMask(m) {
  const out = new Uint8Array(m.w * m.h);
  for (let y = 0; y < m.h; y++) for (let x = 0; x < m.w; x++) out[y * m.w + x] = m.data[y * m.w + (m.w - 1 - x)];
  return { w: m.w, h: m.h, data: out };
}

/** Rotary (roller) orientation, verified on a real glass:
 *  image top → X+ (towards the rim), image left→right → Y+ (rotation).
 *  out[i][j] = in[H-1-j][W-1-i], out size = H wide × W tall. */
function rotaryTransform(m) {
  const W = m.w, H = m.h;
  const out = new Uint8Array(W * H);
  for (let i = 0; i < W; i++) for (let j = 0; j < H; j++) out[i * H + j] = m.data[(H - 1 - j) * W + (W - 1 - i)];
  return { w: H, h: W, data: out };
}

/** Draw a mask into a canvas (burn = dark ink colour). */
function drawMask(canvas, m, ink = [255, 122, 61]) {
  canvas.width = m.w; canvas.height = m.h;
  const ctx = canvas.getContext('2d');
  const id = ctx.createImageData(m.w, m.h);
  for (let i = 0; i < m.w * m.h; i++) {
    const on = m.data[i];
    id.data[i * 4] = on ? ink[0] : 0;
    id.data[i * 4 + 1] = on ? ink[1] : 0;
    id.data[i * 4 + 2] = on ? ink[2] : 0;
    id.data[i * 4 + 3] = on ? 255 : 0;
  }
  ctx.putImageData(id, 0, 0);
}

function burnRatio(m) { let n = 0; for (const v of m.data) n += v; return n / m.data.length; }

window.IMG = { loadImage, makeMask, makeCroppedMask, contentBox, rotaryTransform, mirrorMask, drawMask, burnRatio };
