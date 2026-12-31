// LaserStudio renderer
const $ = s => document.querySelector(s);
const $$ = s => [...document.querySelectorAll(s)];
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const S = {
  data: null,
  lang: 'it',
  connected: false,
  status: null,
  activeProfile: null,       // id of profile detected/applied
  machineSettings: {},
  job: { kind: 'image', img: null, imgName: '', file: null, shape: 'rect', mode: 'dark', mirror: false, zeroSet: false, framed: false },
  agentTarget: 'job',       // what the assistant prepared last: 'job' | 'test-engrave' | 'test-cut'
  lastJob: null,            // outcome of the last finished job {ok, seconds, reason, title}
  jobWaiters: [],
  running: null,             // {title, onDone}
  paused: false,
  jogStep: 10,
};

// ------------------------------------------------------------------ i18n
function t(key, vars = {}) {
  const d = I18N[S.lang] || I18N.it;
  let s = d[key] ?? I18N.it[key] ?? I18N.en[key] ?? key;
  for (const [k, v] of Object.entries(vars)) s = s.replaceAll(`{${k}}`, v);
  return s;
}
const nm = v => (v && typeof v === 'object') ? (v[S.lang] || v.it || v.en || Object.values(v)[0] || '') : (v || '');
function setLocal(obj, key, value) {
  if (obj[key] && typeof obj[key] === 'object') obj[key][S.lang] = value; else obj[key] = value;
}
function applyI18n() {
  document.documentElement.lang = S.lang;
  $$('[data-i18n]').forEach(el => { el.innerHTML = t(el.dataset.i18n); });
  $$('[data-i18n-title]').forEach(el => { el.title = t(el.dataset.i18nTitle); });
  renderAll();
}

// ------------------------------------------------------------------ ui helpers
let toastTimer;
function toast(msg, kind = '') {
  const el = $('#toast');
  el.innerHTML = icon(kind === 'ok' ? 'checkCircle' : kind === 'bad' ? 'alert' : 'info') + `<span>${esc(msg)}</span>`; el.className = `toast show ${kind}`;
  clearTimeout(toastTimer); toastTimer = setTimeout(() => el.className = 'toast', 3200);
}
function modal({ title, body, buttons, onOpen }) {
  const dlg = $('#modal'), form = $('#modalForm');
  form.innerHTML = `<h2>${title}</h2><div class="mbody">${body || ''}</div>
    <div class="mfoot">${buttons.map(b => `<button value="${b.id}" class="btn ${b.cls || ''}" ${b.disabled ? 'disabled' : ''}>${b.label}</button>`).join('')}</div>`;
  if (onOpen) onOpen(form);
  dlg.showModal();
  return new Promise(res => dlg.addEventListener('close', () => res({ action: dlg.returnValue, form }), { once: true }));
}
async function confirmBox(title, body, okLabel, okCls = '') {
  const r = await modal({ title, body, buttons: [{ id: 'no', label: t('cancel'), cls: 'ghost' }, { id: 'ok', label: okLabel || t('ok'), cls: okCls }] });
  return r.action === 'ok';
}
const save = () => window.api.saveData(S.data);
const fmtTime = s => { s = Math.max(0, Math.round(s)); const m = Math.floor(s / 60); return m ? `${m} min ${String(s % 60).padStart(2, '0')} s` : `${s} s`; };
const num = (id, def = 0) => { const v = parseFloat($(id).value); return Number.isFinite(v) ? v : def; };
const list = s => s.split(/[,;\s]+/).map(Number).filter(n => Number.isFinite(n) && n > 0);
const profileById = id => S.data.profiles.find(p => p.id === id);
const isRotary = () => { const p = profileById(S.activeProfile); return !!p && (p.rotary || p.id.startsWith('rotary')); };

// ------------------------------------------------------------------ connection & status
async function refreshPorts() {
  const ports = await window.api.listPorts();
  const sel = $('#portSel');
  sel.innerHTML = ports.length ? ports.map(p => `<option value="${esc(p.path)}">${esc(p.path)} — ${esc(p.name)}</option>`).join('')
    : `<option value="">${t('conn.noPorts')}</option>`;
  const pref = S.data.settings.port;
  if (pref && ports.some(p => p.path === pref)) sel.value = pref;
  else { const ch = ports.find(p => /CH340|USB-SERIAL|USB Serial/i.test(p.name)); if (ch) sel.value = ch.path; }
}

async function toggleConnect() {
  if (S.connected) { await window.api.disconnect(); return; }
  const p = $('#portSel').value;
  if (!p) return toast(t('conn.noPorts'), 'bad');
  const r = await window.api.connect(p);
  if (!r.ok) {
    return modal({ title: t('conn.failTitle'), body: `<p>${esc(r.error)}</p><p>${t('conn.failHint')}</p>`, buttons: [{ id: 'ok', label: t('ok') }] });
  }
  S.data.settings.port = p; save();
  setTimeout(detectProfile, 1800);
}

async function detectProfile() {
  if (!S.connected) return;
  const st = await window.api.readSettings();
  S.machineSettings = st;
  const match = S.data.profiles.find(p => Object.entries(p.settings).every(([k, v]) => st[k] !== undefined && Math.abs(st[k] - v) < 1e-3));
  S.activeProfile = match ? match.id : null;
  if (st['32'] !== undefined && st['32'] !== 1) toast(t('conn.laserModeOff'), 'bad');
  renderProfileBadge(); renderProfiles(); updateJob();
}

function renderProfileBadge() {
  const el = $('#profileBadge');
  const p = profileById(S.activeProfile);
  el.textContent = S.connected ? (p ? nm(p.name) : t('prof.unknown')) : '—';
  el.classList.toggle('rotary', isRotary());
  $('#rotaryNote').hidden = !isRotary();
}

window.api.onConnection(c => {
  S.connected = c.connected;
  const b = $('#connectBtn');
  b.textContent = c.connected ? t('disconnect') : t('connect');
  b.classList.toggle('connected', c.connected);
  if (!c.connected) { S.status = null; S.activeProfile = null; renderStatus(); renderProfileBadge(); }
});

window.api.onStatus(st => { S.status = st; renderStatus(); });
function renderStatus() {
  const st = S.status;
  const pill = $('#statePill');
  const state = st ? st.state.split(':')[0] : '';
  pill.className = 'pill ' + ({ Idle: 'idle', Run: 'run', Jog: 'run', Home: 'run', Hold: 'hold', Door: 'hold', Alarm: 'alarm' }[state] || '');
  $('#stateText').textContent = st ? (t('state.' + state) !== 'state.' + state ? t('state.' + state) : state) : (S.connected ? '…' : t('state.offline'));
  $('#posX').textContent = st && st.wpos ? st.wpos[0].toFixed(2) : '—';
  $('#posY').textContent = st && st.wpos ? st.wpos[1].toFixed(2) : '—';
}

window.api.onConsole(m => {
  const c = $('#console');
  const div = document.createElement('div');
  div.className = m.dir; div.textContent = (m.dir === 'out' ? '› ' : '') + m.text;
  c.appendChild(div);
  while (c.childElementCount > 600) c.firstChild.remove();
  c.scrollTop = c.scrollHeight;
  if (m.text.startsWith('ALARM')) toast(t('alarm.toast', { a: m.text }), 'bad');
});

function ready(requireIdle = true) {
  if (!S.connected) { toast(t('need.connect'), 'bad'); return false; }
  if (S.running) { toast(t('need.idle'), 'bad'); return false; }
  const state = S.status && S.status.state.split(':')[0];
  if (state === 'Alarm') {
    modal({ title: t('alarm.title'), body: t('alarm.body'), buttons: [{ id: 'ok', label: t('ok') }] });
    return false;
  }
  if (requireIdle && state && state !== 'Idle') { toast(t('need.idle'), 'bad'); return false; }
  return true;
}

// ------------------------------------------------------------------ running jobs
async function runGcode(gcode, title, onDone, live = { origin: 'job' }) {
  const r = await window.api.runJob(gcode);
  if (!r.ok) { toast(r.error, 'bad'); return false; }
  LIVE.stopSim();
  LIVE.job(gcode, live);
  S.running = { title, onDone, total: r.total, est: GC.estimate(gcode) };
  S.paused = false;
  $('#pauseBtn').textContent = t('run.pause');
  $('#runTitle').textContent = title;
  $('#runSub').textContent = '';
  $('#runPct').textContent = '0%';
  $('#runRing').style.strokeDashoffset = 326.7;
  $('#runBox').hidden = false;
  return true;
}
window.api.onJob(j => {
  if (!S.running) return;
  LIVE.progress(j.acked);
  const pct = j.total ? j.acked / j.total : 0;
  $('#runPct').textContent = `${Math.floor(pct * 100)}%`;
  $('#runRing').style.strokeDashoffset = 326.7 * (1 - pct);
  const left = pct > 0.03 ? j.seconds / pct - j.seconds : S.running.est - j.seconds;
  $('#runSub').textContent = `${fmtTime(j.seconds)} · ${t('run.left')} ~${fmtTime(left)}`;
  if (j.done) {
    const r = S.running; S.running = null;
    LIVE.end(j.ok);
    setTimeout(() => { if (!S.running) $('#runBox').hidden = true; }, j.ok ? 2500 : 0);
    if (j.ok) toast(t('run.done', { t: fmtTime(j.seconds) }), 'ok');
    else toast(t('run.stopped', { r: j.reason }), 'bad');
    S.lastJob = { ok: j.ok, seconds: Math.round(j.seconds), reason: j.reason || '', title: r.title, errors: j.errors || 0, at: Date.now() };
    S.jobWaiters.splice(0).forEach(f => f(S.lastJob));
    if (r.onDone) r.onDone(j);
  }
});
$('#pauseBtn').onclick = () => {
  S.paused = !S.paused;
  window.api.realtime(S.paused ? 0x21 : 0x7e);
  $('#pauseBtn').textContent = S.paused ? t('run.resume') : t('run.pause');
};
$('#stopBtn').onclick = () => { window.api.stop(); toast(t('stop.sent'), 'bad'); };
window.addEventListener('keydown', e => { if (e.key === 'Escape' && S.running) { window.api.stop(); toast(t('stop.sent'), 'bad'); } });

async function setZero() {
  if (!ready()) return;
  const r = await window.api.send('G10 L20 P1 X0 Y0');
  if (r.ok) { S.job.zeroSet = true; markSteps(); toast(t('zero.done'), 'ok'); }
}

function frameGcode(minX, minY, maxX, maxY) {
  const f = n => n.toFixed(2);
  return ['; LaserStudio frame (laser OFF)', 'G21 G90 G54', 'M5 S0', 'F3000', `G0 X${f(minX)} Y${f(minY)}`, 'M3 S0',
    `G1 X${f(maxX)} Y${f(minY)}`, `G1 X${f(maxX)} Y${f(maxY)}`, `G1 X${f(minX)} Y${f(maxY)}`, `G1 X${f(minX)} Y${f(minY)}`,
    'M5 S0', 'G0 X0 Y0'].join('\n') + '\n';
}

async function doFrame(b, after, origin = 'job') {
  if (!ready()) return false;
  if (!S.job.zeroSet) {
    const go = await confirmBox(t('frame.title'), t('frame.noZero'), t('frame.go'));
    if (!go) return false;
  }
  return runGcode(frameGcode(b.minX, b.minY, b.maxX, b.maxY), t('frame.running'), j => { if (j.ok && after) after(); }, { origin });
}

async function safetyCheck(summary) {
  const items = ['safe.goggles', 'safe.focus', 'safe.present', 'safe.fire'];
  const r = await modal({
    title: t('safe.title'),
    body: `${summary}<div class="checklist">${items.map(k => `<label class="check"><input type="checkbox" class="sc" /><span>${t(k)}</span></label>`).join('')}</div>
           <div class="warnbox">${t('safe.stopInfo')}</div>`,
    buttons: [{ id: 'no', label: t('cancel'), cls: 'ghost' }, { id: 'ok', label: icon('flame') + ' ' + t('safe.fireBtn'), disabled: true }],
    onOpen: f => {
      const btn = f.querySelector('button[value=ok]');
      f.querySelectorAll('.sc').forEach(c => c.onchange = () => { btn.disabled = ![...f.querySelectorAll('.sc')].every(x => x.checked); });
    },
  });
  return r.action === 'ok';
}

function sumBox(pairs) {
  return `<div class="modal-sum">${pairs.map(([k, v]) => `<div><span>${k}</span><b>${v}</b></div>`).join('')}</div>`;
}

// ------------------------------------------------------------------ results → log
async function askResult(entry) {
  let rating = 'ok';
  const mat = S.data.materials.find(m => m.id === entry.materialId);
  const r = await modal({
    title: t('res.title'),
    body: `<p>${t('res.sub')}</p>
      <div class="stars"><button type="button" data-r="ok" class="on">${statusIcon('ok')} ${t('res.ok')}</button><button type="button" data-r="test">${statusIcon('test')} ${t('res.adjust')}</button><button type="button" data-r="bad">${statusIcon('bad')} ${t('res.bad')}</button></div>
      <label class="full"><span>${t('f.notes')}</span><textarea id="resNotes" placeholder="${t('res.notesPh')}"></textarea></label>
      <label class="full"><span>${t('res.photo')}</span><input type="file" id="resPhoto" accept="image/*" /></label>
      ${mat ? `<label class="check"><input type="checkbox" id="resUpdate" /><span>${t('res.update', { m: esc(nm(mat.name)) })}</span></label>` : ''}`,
    buttons: [{ id: 'skip', label: t('res.skip'), cls: 'ghost' }, { id: 'ok', label: t('res.save') }],
    onOpen: f => f.querySelectorAll('.stars button').forEach(b => b.onclick = () => {
      rating = b.dataset.r; f.querySelectorAll('.stars button').forEach(x => x.classList.toggle('on', x === b));
    }),
  });
  if (r.action !== 'ok') return;
  const f = r.form;
  entry.rating = rating;
  entry.notes = f.querySelector('#resNotes').value.trim();
  const file = f.querySelector('#resPhoto').files[0];
  if (file) entry.photo = await window.api.importPhoto(file);
  S.data.log.unshift(entry);
  if (mat && f.querySelector('#resUpdate')?.checked) {
    Object.assign(mat, { speed: entry.speed, power: entry.power, passes: entry.passes, status: rating });
  }
  await save(); renderLog(); renderMaterials(); fillMaterialSelect();
  toast(t('res.saved'), 'ok');
}

/** After a job: the user rates it, or (job started by the assistant) the entry is saved now
 *  and the assistant completes it with log_result. */
async function finishLog(entry, fromAgent) {
  if (!fromAgent) return askResult(entry);
  entry.byAgent = true;
  S.data.log.unshift(entry);
  await save(); renderLog();
}

// ------------------------------------------------------------------ JOB tab
const stageCanvas = $('#stageCanvas');
let currentMask = null, currentGcode = '', currentBounds = null, regenTimer;

function selectedMaterial() { return S.data.materials.find(m => m.id === $('#jobMaterial').value); }

function fillMaterialSelect() {
  const sel = $('#jobMaterial'), keep = sel.value;
  sel.innerHTML = `<option value="">${t('job.custom')}</option>` + S.data.materials.map(m =>
    `<option value="${esc(m.id)}">${esc(nm(m.name))} — ${m.speed} · ${m.power}%${m.status !== 'ok' ? ' · ' + t('status.' + m.status) : ''}</option>`).join('');
  if (keep && S.data.materials.some(m => m.id === keep)) sel.value = keep;
}
function applyMaterial() {
  const m = selectedMaterial();
  $('#jobMatNote').textContent = m ? nm(m.notes) : '';
  if (!m) return updateJob();
  $('#jSpeed').value = m.speed; $('#jPower').value = m.power; $('#jPasses').value = m.passes || 1;
  if (m.op === 'cut' && S.job.kind === 'image') setKind('cut');
  if (m.profile && m.profile !== S.activeProfile && S.connected) {
    const p = profileById(m.profile);
    if (p) toast(t('job.profileWarn', { p: nm(p.name) }), 'bad');
  }
  updateJob();
}

function setKind(kind) {
  S.job.kind = kind;
  S.agentTarget = 'job';
  $$('#jobKind button').forEach(b => b.classList.toggle('active', b.dataset.kind === kind));
  $('#imgCard').hidden = kind !== 'image';
  $('#cutCard').hidden = kind !== 'cut';
  $('#fileCard').hidden = kind !== 'file';
  $('#sizeCard').hidden = kind === 'file';
  $('#dropHint').hidden = kind !== 'image' || !!S.job.img;
  S.job.framed = false;
  updateJob();
}

async function loadImageFile(file) {
  if (!file || !file.type.startsWith('image/')) return;
  S.job.img = await IMG.loadImage(file);
  S.job.imgName = file.name;
  $('#dropHint').hidden = true;
  S.job.boxKey = ''; S.job.box = null;
  S.job.framed = false;
  updateJob();
}

function jobRatio() { const b = S.job.box; return b ? b.sh / b.sw : S.job.img.height / S.job.img.width; }
function updateJob() { clearTimeout(regenTimer); regenTimer = setTimeout(regen, 120); }

function regen() {
  const k = S.job.kind;
  const speed = num('#jSpeed', 1000), power = num('#jPower', 20), passes = Math.max(1, Math.round(num('#jPasses', 1)));
  let W = num('#jW', 50), H = num('#jH', 50);
  currentMask = null; currentGcode = ''; currentBounds = null;
  LIVE.clear('job');
  if (k === 'image' && S.job.img) {
    const lpmm = selectedMaterial()?.lpmm || 10;
    const opts = { mode: S.job.mode, threshold: +$('#threshold').value, removeBg: $('#removeBg').checked, invert: $('#invert').checked };
    const key = JSON.stringify(opts);
    if (key !== S.job.boxKey) {
      // the design size refers to what is actually burned: crop to content, keep the width
      S.job.box = IMG.contentBox(S.job.img, opts); S.job.boxKey = key;
      if ($('#lockRatio').checked) { H = Math.round(W * S.job.box.sh / S.job.box.sw * 10) / 10; $('#jH').value = H; }
    }
    currentMask = IMG.makeCroppedMask(S.job.img, W * lpmm, H * lpmm, opts, S.job.box);
    if (S.job.mirror) currentMask = IMG.mirrorMask(currentMask);
    let m = currentMask, gw = W, gh = H;
    if (isRotary()) { m = IMG.rotaryTransform(currentMask); gw = H; gh = W; }
    currentGcode = GC.raster(m, { widthMm: gw, heightMm: gh, speed, power, passes, note: S.job.imgName });
    currentBounds = { minX: -gw / 2, minY: -gh / 2, maxX: gw / 2, maxY: gh / 2 };
    syncDesign(W, H, opts);
  } else if (k === 'cut') {
    if (S.job.shape === 'circle') H = W;
    currentGcode = GC.cutShape({ shape: S.job.shape, widthMm: W, heightMm: H, speed, power, passes, radius: num('#cutRadius', 0) });
    currentBounds = { minX: -W / 2, minY: -H / 2, maxX: W / 2, maxY: H / 2 };
  } else if (k === 'file' && S.job.file) {
    currentGcode = S.job.file.text;
    currentBounds = GC.bounds(currentGcode);
  }
  const est = currentGcode ? GC.estimate(currentGcode) : 0;
  $('#statSize').textContent = currentBounds ? `${(currentBounds.maxX - currentBounds.minX).toFixed(1)} × ${(currentBounds.maxY - currentBounds.minY).toFixed(1)} mm` : '—';
  $('#statTime').textContent = currentGcode ? `~${fmtTime(est)}` : '—';
  $('#statBurn').textContent = currentMask ? `${Math.round(IMG.burnRatio(currentMask) * 100)}%` : (k === 'cut' ? `${power}%` : '—');
  $('#statLines').textContent = currentGcode ? currentGcode.split('\n').length.toLocaleString() : '—';
  drawStage();
  markSteps();
}

let stageMap = null;
function drawStage() {
  stageMap = null;
  const c = stageCanvas, dpr = devicePixelRatio || 1;
  const rect = c.getBoundingClientRect();
  c.width = rect.width * dpr; c.height = rect.height * dpr;
  const ctx = c.getContext('2d');
  ctx.scale(dpr, dpr);
  const w = rect.width, h = rect.height;
  ctx.clearRect(0, 0, w, h);
  const k = S.job.kind;
  let W, H;
  if (k === 'file') { if (!currentBounds) return; W = currentBounds.maxX - currentBounds.minX; H = currentBounds.maxY - currentBounds.minY; }
  else { if (k === 'image' && !S.job.img) return; W = num('#jW', 50); H = S.job.shape === 'circle' && k === 'cut' ? W : num('#jH', 50); }
  const scale = Math.min((w - 120) / Math.max(W, 1), (h - 110) / Math.max(H, 1));
  const cx = w / 2, cy = h / 2;
  const left = cx - W * scale / 2, top = cy - H * scale / 2;

  // mm grid every 10 mm across the design
  ctx.strokeStyle = '#ffffff0d'; ctx.lineWidth = 1;
  for (let x = 0; x <= W; x += 10) { ctx.beginPath(); ctx.moveTo(left + x * scale, top); ctx.lineTo(left + x * scale, top + H * scale); ctx.stroke(); }
  for (let y = 0; y <= H; y += 10) { ctx.beginPath(); ctx.moveTo(left, top + y * scale); ctx.lineTo(left + W * scale, top + y * scale); ctx.stroke(); }

  // content
  ctx.save();
  if (k === 'image' && currentMask) {
    const off = document.createElement('canvas');
    IMG.drawMask(off, currentMask);
    ctx.shadowColor = '#ff7a3d'; ctx.shadowBlur = 14;
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(off, left, top, W * scale, H * scale);
  } else if (k === 'cut') {
    ctx.strokeStyle = '#ff7a3d'; ctx.lineWidth = 2; ctx.shadowColor = '#ff7a3d'; ctx.shadowBlur = 12;
    ctx.beginPath();
    if (S.job.shape === 'circle') ctx.arc(cx, cy, W * scale / 2, 0, Math.PI * 2);
    else ctx.roundRect(left, top, W * scale, H * scale, Math.min(num('#cutRadius', 0), W / 2, H / 2) * scale);
    ctx.stroke();
  } else if (k === 'file' && currentGcode) {
    ctx.strokeStyle = '#ff7a3dcc'; ctx.lineWidth = 1;
    let x = 0, y = 0, mode = 0, laser = false;
    const px = (X, Y) => [left + (X - currentBounds.minX) * scale, top + (currentBounds.maxY - Y) * scale];
    ctx.beginPath();
    for (const raw of currentGcode.split('\n')) {
      const l = raw.replace(/;.*/, '').toUpperCase();
      const g = l.match(/G0*([01])(?!\d)/); if (g) mode = +g[1];
      if (/M[34]/.test(l)) laser = true; if (/M5/.test(l)) laser = false;
      const xm = l.match(/X(-?[\d.]+)/), ym = l.match(/Y(-?[\d.]+)/);
      if (!xm && !ym) continue;
      const nx = xm ? +xm[1] : x, ny = ym ? +ym[1] : y;
      const sm = l.match(/S([\d.]+)/);
      const burning = mode === 1 && laser && (!sm || +sm[1] > 0);
      if (burning) { ctx.moveTo(...px(x, y)); ctx.lineTo(...px(nx, ny)); }
      x = nx; y = ny;
    }
    ctx.stroke();
  }
  ctx.restore();

  // frame + dims
  ctx.setLineDash([6, 5]); ctx.strokeStyle = '#5fa8ff'; ctx.lineWidth = 1;
  ctx.strokeRect(left - 0.5, top - 0.5, W * scale + 1, H * scale + 1);
  ctx.setLineDash([]);
  ctx.fillStyle = '#8b93a7'; ctx.font = '12px Segoe UI'; ctx.textAlign = 'center';
  ctx.fillText(`${W.toFixed(1)} mm`, cx, top - 12);
  ctx.save(); ctx.translate(left - 14, cy); ctx.rotate(-Math.PI / 2); ctx.fillText(`${H.toFixed(1)} mm`, 0, 0); ctx.restore();
  // origin marker (centre = zero)
  const ox = k === 'file' ? left + (0 - currentBounds.minX) * scale : cx;
  const oy = k === 'file' ? top + currentBounds.maxY * scale : cy;
  stageMap = { A: ox, B: oy, k: scale };
  LIVE.redraw();
  ctx.strokeStyle = '#3ddc97'; ctx.lineWidth = 1.5;
  ctx.beginPath(); ctx.moveTo(ox - 9, oy); ctx.lineTo(ox + 9, oy); ctx.moveTo(ox, oy - 9); ctx.lineTo(ox, oy + 9); ctx.stroke();
  ctx.beginPath(); ctx.arc(ox, oy, 4, 0, Math.PI * 2); ctx.stroke();
  ctx.textAlign = 'left'; ctx.font = '11px Segoe UI'; ctx.lineWidth = 3; ctx.strokeStyle = '#0b0d12'; ctx.strokeText(t('job.zeroMark'), ox + 8, oy + 18); ctx.fillStyle = '#3ddc97'; ctx.fillText(t('job.zeroMark'), ox + 8, oy + 18);
}

// the image of the Job tab (also when the assistant loads it) is mirrored in the Design tab
let syncKey = '', syncSrc = '';
function syncDesign(W, H, opts) {
  if (!window.DS || !S.job.img) return;
  const key = S.job.imgName + '|' + S.job.boxKey;
  if (key !== syncKey) {
    const b = S.job.box, c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(b.sw)); c.height = Math.max(1, Math.round(b.sh));
    c.getContext('2d').drawImage(S.job.img, b.sx, b.sy, b.sw, b.sh, 0, 0, c.width, c.height);
    syncSrc = c.toDataURL('image/png'); syncKey = key;
  }
  DS.syncJobImage({ src: syncSrc, name: S.job.imgName, w: W, h: H, ...opts, mirror: S.job.mirror,
    layer: { speed: num('#jSpeed', 1000), power: num('#jPower', 20), passes: Math.max(1, Math.round(num('#jPasses', 1))), lpmm: selectedMaterial()?.lpmm || 10, materialId: $('#jobMaterial').value || '' } });
}

function simulate(gcode, origin, center) {
  if (LIVE.state && LIVE.state.kind === 'sim') { LIVE.stopSim(); return; }
  if (!gcode) return;
  if (S.running) { toast(t('need.idle'), 'bad'); return; }
  LIVE.simulate(gcode, { origin, center });
}

function markSteps() {
  $('#btnZero').classList.toggle('done', S.job.zeroSet);
  $('#btnFrame').classList.toggle('done', S.job.framed);
  const has = !!currentGcode;
  $('#btnFrame').disabled = !has; $('#btnStart').disabled = !has; $('#btnSave').disabled = !has;
}

async function startJob(fromAgent = false) {
  if (!currentGcode || !ready()) return false;
  if (!S.job.framed && !fromAgent) {
    const go = await confirmBox(t('safe.title'), t('safe.noFrame'), t('safe.anyway'), 'ghost');
    if (!go) return false;
  }
  const m = selectedMaterial();
  const speed = num('#jSpeed'), power = num('#jPower'), passes = Math.round(num('#jPasses', 1));
  const b = currentBounds;
  const summary = sumBox([
    [t('job.material'), m ? esc(nm(m.name)) : t('job.custom')],
    [t('f.speed'), S.job.kind === 'file' ? '—' : `${speed}`], [t('f.power'), S.job.kind === 'file' ? '—' : `${power}%`],
    [t('job.size'), `${(b.maxX - b.minX).toFixed(1)}×${(b.maxY - b.minY).toFixed(1)}`], [t('job.time'), `~${fmtTime(GC.estimate(currentGcode))}`],
    [t('prof.title'), esc(nm(profileById(S.activeProfile)?.name) || t('prof.unknown'))],
  ]);
  if (!(await safetyCheck(summary))) return false;
  const title = S.job.kind === 'image' ? S.job.imgName : S.job.kind === 'cut' ? t('cut.' + S.job.shape) : S.job.file?.name;
  return runGcode(currentGcode, title, j => finishLog({
    date: new Date().toISOString(), kind: S.job.kind, title, materialId: m?.id || '', materialName: m ? nm(m.name) : '',
    speed, power, passes, size: `${(b.maxX - b.minX).toFixed(1)}×${(b.maxY - b.minY).toFixed(1)} mm`,
    profile: S.activeProfile || '', seconds: Math.round(j.seconds), completed: j.ok,
  }, fromAgent));
}

// ------------------------------------------------------------------ MATERIALS tab
const MAT_ICONS = ['wood', 'glass', 'stone', 'box', 'leather', 'metal', 'acrylic', 'paper', 'fabric', 'other'];
function renderMaterials() {
  const g = $('#matGrid');
  g.innerHTML = S.data.materials.map(m => {
    const prof = profileById(m.profile);
    return `<div class="card mat ${esc(m.status)}" data-id="${esc(m.id)}">
      <div class="mat-top"><div class="mat-ico">${icon(MAT_ICONS.includes(m.icon) ? m.icon : 'other')}</div>
        <div><div class="mat-name">${esc(nm(m.name))}</div><div class="mat-sub">${t('op.' + m.op)} · ${esc(m.module || '')}</div></div></div>
      <div class="mat-vals">
        <div><span>${t('f.speed')}</span><b>${m.speed}</b></div>
        <div><span>${t('f.power')}</span><b>${m.power}%</b></div>
        <div><span>${t('f.passes')}</span><b>${m.passes || 1}×</b></div>
      </div>
      <div class="mat-notes">${esc(nm(m.notes))}</div>
      <div class="mat-foot">
        <span class="badge ${esc(m.status)}">${t('status.' + m.status)}</span>
        ${prof && prof.id !== 'flatbed' ? `<span class="badge rot">${esc(nm(prof.name))}</span>` : ''}
        <span class="grow"></span>
        <button class="link" data-act="edit">${t('edit')}</button>
        <button class="btn" data-act="use">${t('mat.use')}</button>
      </div></div>`;
  }).join('') || `<div class="empty">${t('mat.empty')}</div>`;
  g.querySelectorAll('.mat').forEach(card => {
    card.querySelector('[data-act=use]').onclick = () => { $('#jobMaterial').value = card.dataset.id; applyMaterial(); showTab('job'); };
    card.querySelector('[data-act=edit]').onclick = () => editMaterial(S.data.materials.find(m => m.id === card.dataset.id));
  });
}

async function editMaterial(m) {
  const isNew = !m;
  m = m || { id: 'm' + Date.now(), name: '', icon: 'other', op: 'engrave', profile: 'flatbed', module: '20 W', speed: 3000, power: 30, passes: 1, lpmm: 10, status: 'test', notes: '' };
  const opt = (arr, cur, lab) => arr.map(v => `<option value="${esc(v)}" ${v === cur ? 'selected' : ''}>${lab(v)}</option>`).join('');
  const r = await modal({
    title: isNew ? t('mat.add') : t('edit'),
    body: `<label class="full"><span>${t('f.name')}</span><input id="mName" value="${esc(nm(m.name))}" required /></label>
      <div class="row3">
        <label><span>${t('f.icon')}</span><select id="mIcon">${opt(MAT_ICONS, m.icon, k => t('ic.' + k))}</select></label>
        <label><span>${t('f.op')}</span><select id="mOp">${opt(['engrave', 'cut'], m.op, k => t('op.' + k))}</select></label>
        <label><span>${t('f.status')}</span><select id="mStatus">${opt(['ok', 'test', 'bad'], m.status, k => t('status.' + k))}</select></label>
      </div>
      <div class="row3">
        <label><span>${t('f.speed')}</span><input type="number" id="mSpeed" value="${m.speed}" /><em>mm/min</em></label>
        <label><span>${t('f.power')}</span><input type="number" id="mPower" value="${m.power}" /><em>%</em></label>
        <label><span>${t('f.passes')}</span><input type="number" id="mPasses" value="${m.passes || 1}" /><em>×</em></label>
      </div>
      <div class="row3">
        <label><span>${t('prof.title')}</span><select id="mProfile">${opt(S.data.profiles.map(p => p.id), m.profile, id => esc(nm(profileById(id).name)))}</select></label>
        <label><span>${t('f.module')}</span><input id="mModule" value="${esc(m.module || '')}" /></label>
        <label><span>${t('f.lpmm')}</span><input type="number" id="mLpmm" value="${m.lpmm || 10}" /></label>
      </div>
      <label class="full"><span>${t('f.notes')}</span><textarea id="mNotes">${esc(nm(m.notes))}</textarea></label>`,
    buttons: [...(isNew ? [] : [{ id: 'del', label: t('delete'), cls: 'ghost' }]), { id: 'no', label: t('cancel'), cls: 'ghost' }, { id: 'ok', label: t('save') }],
  });
  if (r.action === 'del') {
    if (await confirmBox(t('delete'), t('mat.delConfirm', { m: esc(nm(m.name)) }), t('delete'))) {
      S.data.materials = S.data.materials.filter(x => x.id !== m.id);
      await save(); renderMaterials(); fillMaterialSelect();
    }
    return;
  }
  if (r.action !== 'ok') return;
  const f = r.form, v = id => f.querySelector(id).value;
  setLocal(m, 'name', v('#mName').trim() || '—');
  setLocal(m, 'notes', v('#mNotes').trim());
  Object.assign(m, { icon: v('#mIcon'), op: v('#mOp'), status: v('#mStatus'), speed: +v('#mSpeed'), power: +v('#mPower'), passes: +v('#mPasses') || 1, profile: v('#mProfile'), module: v('#mModule'), lpmm: +v('#mLpmm') || 10 });
  if (isNew) S.data.materials.push(m);
  await save(); renderMaterials(); fillMaterialSelect();
  toast(t('saved'), 'ok');
}

// ------------------------------------------------------------------ TESTS tab
function testData(kind) {
  if (kind === 'engrave') return GC.engraveGrid({ speeds: list($('#tgSpeeds').value), powers: list($('#tgPowers').value), side: num('#tgSide', 8) });
  return GC.cutTest({ speeds: list($('#tcSpeeds').value), power: num('#tcPower', 100), passes: Math.round(num('#tcPasses', 1)), side: num('#tcSide', 10) });
}
function drawTest(kind) {
  const c = $(kind === 'engrave' ? '#tgPreview' : '#tcPreview');
  const dpr = devicePixelRatio || 1, r = c.getBoundingClientRect();
  if (!r.width) return;
  c.width = r.width * dpr; c.height = r.height * dpr;
  const ctx = c.getContext('2d'); ctx.scale(dpr, dpr);
  const d = testData(kind);
  const info = $(kind === 'engrave' ? '#tgInfo' : '#tcInfo');
  if (!d.width || !isFinite(d.width)) { info.textContent = ''; return; }
  info.textContent = `${d.width.toFixed(0)} × ${d.height.toFixed(0)} mm · ~${fmtTime(GC.estimate(d.gcode))}` + (kind === 'cut' ? ` · ${t('test.order')}: ${d.order.join(' → ')}` : '');
  const sc = Math.min((r.width - 70) / d.width, (r.height - 40) / d.height);
  const ox = (r.width - d.width * sc) / 2 + 20, oy = (r.height - d.height * sc) / 2 - 6;
  ctx.font = '10px Segoe UI'; ctx.fillStyle = '#8b93a7';
  if (kind === 'engrave') {
    const sp = list($('#tgSpeeds').value), pw = list($('#tgPowers').value), side = num('#tgSide', 8), gap = 3;
    sp.forEach((v, ri) => {
      ctx.fillStyle = '#8b93a7'; ctx.textAlign = 'right'; ctx.fillText(v, ox - 6, oy + (ri * (side + gap) + side / 2) * sc + 3);
      pw.forEach((p, ci) => {
        ctx.fillStyle = `rgba(255,122,61,${0.15 + 0.85 * Math.min(1, (p / 100) * (3000 / v) * 1.5)})`;
        ctx.fillRect(ox + ci * (side + gap) * sc, oy + ri * (side + gap) * sc, side * sc, side * sc);
      });
    });
    ctx.fillStyle = '#8b93a7'; ctx.textAlign = 'center';
    pw.forEach((p, ci) => ctx.fillText(p + '%', ox + (ci * (side + gap) + side / 2) * sc, oy + d.height * sc + 14));
  } else {
    const side = num('#tcSide', 10), gap = 4;
    d.order.forEach((v, i) => {
      ctx.strokeStyle = '#ff7a3d'; ctx.lineWidth = 2; ctx.shadowColor = '#ff7a3d'; ctx.shadowBlur = 8;
      ctx.strokeRect(ox + i * (side + gap) * sc, oy, side * sc, side * sc);
      ctx.shadowBlur = 0; ctx.fillStyle = '#8b93a7'; ctx.textAlign = 'center';
      ctx.fillText(v, ox + (i * (side + gap) + side / 2) * sc, oy + side * sc + 14);
    });
  }
}
async function testAction(kind, act, fromAgent = false) {
  const d = testData(kind);
  if (!d.width || !isFinite(d.width)) { toast(t('test.invalid'), 'bad'); return false; }
  const b = { minX: -d.width / 2, minY: -d.height / 2, maxX: d.width / 2, maxY: d.height / 2 };
  if (act === 'frame') return doFrame(b, () => { S.job.framed = true; }, 'test');
  if (!ready()) return false;
  const summary = sumBox([[t('job.size'), `${d.width.toFixed(0)}×${d.height.toFixed(0)}`], [t('job.time'), `~${fmtTime(GC.estimate(d.gcode))}`], [t('prof.title'), esc(nm(profileById(S.activeProfile)?.name) || t('prof.unknown'))]]);
  if (!(await safetyCheck(summary))) return false;
  const title = kind === 'engrave' ? t('test.engrave') : t('test.cut');
  return runGcode(d.gcode, title, j => finishLog({
    date: new Date().toISOString(), kind: 'test-' + kind, title, materialId: '', materialName: '',
    speed: kind === 'engrave' ? $('#tgSpeeds').value : $('#tcSpeeds').value,
    power: kind === 'engrave' ? $('#tgPowers').value : num('#tcPower'), passes: kind === 'cut' ? num('#tcPasses', 1) : 1,
    size: `${d.width.toFixed(0)}×${d.height.toFixed(0)} mm`, profile: S.activeProfile || '', seconds: Math.round(j.seconds), completed: j.ok,
  }, fromAgent), { origin: 'test' });
}

// ------------------------------------------------------------------ MACHINE tab
function renderProfiles() {
  $('#profileList').innerHTML = S.data.profiles.map(p => `
    <div class="prof ${p.id === S.activeProfile ? 'active' : ''}" data-id="${esc(p.id)}">
      <div class="prof-head"><span class="prof-name">${esc(nm(p.name))}</span>
        ${p.id === S.activeProfile ? `<span class="badge ok">${t('prof.active')}</span>` : `<button class="btn ghost" data-act="apply">${t('prof.apply')}</button>`}</div>
      <div class="prof-vals">${Object.entries(p.settings).map(([k, v]) => `$${k}=${v}`).join('  ')}</div>
      <div class="prof-note">${esc(nm(p.notes))}</div>
    </div>`).join('');
  $$('#profileList [data-act=apply]').forEach(b => b.onclick = () => applyProfile(b.closest('.prof').dataset.id));
}

async function applyProfile(id) {
  if (!ready()) return;
  const p = profileById(id);
  const ok = await confirmBox(t('prof.applyTitle', { p: esc(nm(p.name)) }), `<p>${t('prof.applyBody')}</p><div class="warnbox">${esc(nm(p.notes))}</div>`, t('prof.apply'));
  if (!ok) return;
  for (const [k, v] of Object.entries(p.settings)) {
    const r = await window.api.send(`$${k}=${v}`);
    if (!r.ok) return toast(`$${k}: ${r.reply}`, 'bad');
  }
  const st = await window.api.readSettings();
  S.machineSettings = st;
  const bad = Object.entries(p.settings).filter(([k, v]) => st[k] === undefined || Math.abs(st[k] - v) > 1e-3);
  if (bad.length) { toast(t('prof.verifyFail', { k: bad.map(([k]) => '$' + k).join(', ') }), 'bad'); return detectProfile(); }
  S.activeProfile = id; S.job.zeroSet = false;
  renderProfiles(); renderProfileBadge(); updateJob();
  toast(t('prof.verified', { p: nm(p.name) }), 'ok');
}

async function backupSettings() {
  if (!ready()) return;
  const st = await window.api.readSettings();
  const text = Object.entries(st).map(([k, v]) => `$${k}=${v}`).join('\n') + '\n';
  const p = await window.api.saveGcode(`grbl-settings-${new Date().toISOString().slice(0, 10)}.nc`, text);
  if (p) toast(t('saved') + ' · ' + p, 'ok');
}

async function calMove() {
  if (!ready()) return;
  if (!isRotary()) return toast(t('cal.needRotary'), 'bad');
  const d = num('#calCmd', 40);
  if (!(await confirmBox(t('cal.title'), t('cal.moveConfirm', { d }), t('cal.move')))) return;
  runGcode(`M5 S0\nG91\nG1 Y${d} F1000\nG90\n`, t('cal.title'), null, { origin: 'cal' });
}
async function calApply() {
  if (!ready()) return;
  const cmd = num('#calCmd', 40), meas = num('#calMeas', 0);
  if (!(meas > 0)) return toast(t('cal.needMeas'), 'bad');
  const st = await window.api.readSettings();
  const cur = st['101'];
  const nv = Math.round(cur * cmd / meas * 1000) / 1000;
  const ok = await confirmBox(t('cal.title'), t('cal.applyConfirm', { cur, nv }), t('cal.apply'));
  if (!ok) return;
  const r = await window.api.send(`$101=${nv}`);
  if (!r.ok) return toast(r.reply, 'bad');
  const p = profileById(S.activeProfile);
  if (p) { p.settings['101'] = nv; await save(); }
  $('#calResult').textContent = t('cal.done', { nv });
  renderProfiles();
}

function jog(dx, dy) {
  if (!ready(false)) return;
  const st = S.status && S.status.state.split(':')[0];
  if (st && st !== 'Idle' && st !== 'Jog') return;
  const s = S.jogStep;
  window.api.send(`$J=G91 G21 X${(dx * s).toFixed(2)} Y${(dy * s).toFixed(2)} F${s >= 10 ? 3000 : 1000}`);
}

// ------------------------------------------------------------------ LOG tab
function renderLog() {
  const el = $('#logList');
  if (!S.data.log.length) { el.innerHTML = `<div class="empty">${t('log.empty')}</div>`; return; }
  el.innerHTML = S.data.log.map((e, i) => `
    <div class="card log">
      ${e.photo ? `<img src="file:///${esc(e.photo.replace(/\\/g, '/'))}" data-photo="${esc(e.photo)}" />` : `<div class="noimg">${statusIcon(e.rating)}</div>`}
      <div>
        <div class="log-title">${e.rating ? statusIcon(e.rating) : ''} ${esc(e.title || '')} ${e.materialName ? '· ' + esc(e.materialName) : ''}</div>
        <div class="log-meta">${new Date(e.date).toLocaleString(S.lang)} · ${esc(e.speed)} mm/min · ${esc(e.power)}% · ${esc(e.passes || 1)}× · ${esc(e.size || '')}${e.seconds ? ' · ' + fmtTime(e.seconds) : ''}${e.completed === false ? ' · ' + icon('ban') + ' ' + t('log.interrupted') : ''}</div>
        <div class="log-notes">${esc(e.notes || '')}</div>
      </div>
      <button class="link" data-del="${i}">${t('delete')}</button>
    </div>`).join('');
  el.querySelectorAll('[data-del]').forEach(b => b.onclick = async () => {
    if (!(await confirmBox(t('delete'), t('log.delConfirm'), t('delete')))) return;
    S.data.log.splice(+b.dataset.del, 1); await save(); renderLog();
  });
  el.querySelectorAll('img[data-photo]').forEach(img => img.onclick = () => window.api.openPath(img.dataset.photo));
}

async function addLogManual() {
  const r = await modal({
    title: t('log.add'),
    body: `<label class="full"><span>${t('f.name')}</span><input id="lTitle" /></label>
      <label class="full"><span>${t('job.material')}</span><select id="lMat"><option value=""></option>${S.data.materials.map(m => `<option value="${esc(m.id)}">${esc(nm(m.name))}</option>`).join('')}</select></label>
      <div class="row3">
        <label><span>${t('f.speed')}</span><input id="lSpeed" /></label>
        <label><span>${t('f.power')}</span><input id="lPower" /></label>
        <label><span>${t('f.status')}</span><select id="lRating"><option value="ok">${t('res.ok')}</option><option value="test">${t('res.adjust')}</option><option value="bad">${t('res.bad')}</option></select></label>
      </div>
      <label class="full"><span>${t('f.notes')}</span><textarea id="lNotes"></textarea></label>
      <label class="full"><span>${t('res.photo')}</span><input type="file" id="lPhoto" accept="image/*" /></label>`,
    buttons: [{ id: 'no', label: t('cancel'), cls: 'ghost' }, { id: 'ok', label: t('save') }],
  });
  if (r.action !== 'ok') return;
  const f = r.form, v = id => f.querySelector(id).value;
  const mat = S.data.materials.find(m => m.id === v('#lMat'));
  const e = { date: new Date().toISOString(), kind: 'manual', title: v('#lTitle'), materialId: mat?.id || '', materialName: mat ? nm(mat.name) : '', speed: v('#lSpeed'), power: v('#lPower'), passes: 1, rating: v('#lRating'), notes: v('#lNotes') };
  const file = f.querySelector('#lPhoto').files[0];
  if (file) e.photo = await window.api.importPhoto(file);
  S.data.log.unshift(e); await save(); renderLog();
}

// ------------------------------------------------------------------ tabs & wiring
function showTab(name) {
  $$('#nav button').forEach(b => b.classList.toggle('active', b.dataset.tab === name));
  $$('.tab').forEach(s => s.classList.toggle('active', s.id === 'tab-' + name));
  if (name === 'job') requestAnimationFrame(drawStage);
  if (name === 'design') DS.show();
  if (name === 'tests') requestAnimationFrame(() => { drawTest('engrave'); drawTest('cut'); });
}

function renderAll() {
  fillMaterialSelect(); renderMaterials(); renderProfiles(); renderProfileBadge(); renderLog(); renderStatus();
  $('#connectBtn').textContent = S.connected ? t('disconnect') : t('connect');
  updateJob(); drawTest('engrave'); drawTest('cut');
  DS.i18n();
}

function wire() {
  $$('#nav button').forEach(b => b.onclick = () => showTab(b.dataset.tab));
  $('#lang').onchange = e => { S.lang = e.target.value; S.data.settings.lang = S.lang; save(); applyI18n(); };
  $('#openData').onclick = () => window.api.openDataFolder();
  $('#aboutBtn').onclick = async () => modal({ title: `<img src="icon.png" class="about-logo" />LaserStudio v${await window.api.appVersion()}`, body: `<p>${t('about.body')}</p>`, buttons: [{ id: 'ok', label: t('ok') }] });
  $('#refreshPorts').onclick = refreshPorts;
  $('#connectBtn').onclick = toggleConnect;

  // job
  $$('#jobKind button').forEach(b => b.onclick = () => setKind(b.dataset.kind));
  $$('#imgMode button').forEach(b => b.onclick = () => {
    S.job.mode = b.dataset.mode; $$('#imgMode button').forEach(x => x.classList.toggle('active', x === b)); updateJob();
  });
  $$('#cutShape button').forEach(b => b.onclick = () => {
    S.job.shape = b.dataset.shape; $$('#cutShape button').forEach(x => x.classList.toggle('active', x === b));
    $('#radiusRow').hidden = S.job.shape === 'circle'; S.job.framed = false; updateJob();
  });
  $('#threshold').oninput = e => { $('#thresholdVal').textContent = e.target.value; updateJob(); };
  ['#removeBg', '#invert', '#jSpeed', '#jPower', '#jPasses'].forEach(id => $(id).oninput = updateJob);
  $('#mirror').oninput = e => { S.job.mirror = e.target.checked; S.job.framed = false; updateJob(); };
  $('#cutRadius').oninput = () => { S.job.framed = false; updateJob(); };
  $('#jW').oninput = () => {
    if ($('#lockRatio').checked && S.job.img && S.job.kind === 'image') $('#jH').value = (num('#jW') * jobRatio()).toFixed(1);
    S.job.framed = false; updateJob();
  };
  $('#jH').oninput = () => {
    if ($('#lockRatio').checked && S.job.img && S.job.kind === 'image') $('#jW').value = (num('#jH') / jobRatio()).toFixed(1);
    S.job.framed = false; updateJob();
  };
  $('#jobMaterial').onchange = applyMaterial;
  $('#pickImage').onclick = () => $('#imageInput').click();
  $('#imageInput').onchange = e => loadImageFile(e.target.files[0]);
  const drop = $('#drop');
  drop.ondragover = e => { e.preventDefault(); drop.classList.add('over'); };
  drop.ondragleave = () => drop.classList.remove('over');
  drop.ondrop = e => { e.preventDefault(); drop.classList.remove('over'); if (S.job.kind !== 'image') setKind('image'); loadImageFile(e.dataTransfer.files[0]); };
  drop.ondblclick = () => { if (S.job.kind === 'image') $('#imageInput').click(); };
  $('#openFile').onclick = async () => {
    const f = await window.api.openGcode(); if (!f) return;
    S.job.file = f; $('#fileInfo').textContent = f.name; S.job.framed = false; updateJob();
  };
  $('#btnZero').onclick = setZero;
  $('#btnFrame').onclick = () => currentBounds && doFrame(currentBounds, () => { S.job.framed = true; markSteps(); });
  $('#btnStart').onclick = startJob;
  // live laser view + simulation
  LIVE.view('job', $('#stageLive'), st => st.origin === 'job' ? stageMap : null, { dim: true, glow: true });
  LIVE.view('run', $('#runLive'), (st, w, h) => LIVE.fitMap(st, w, h, 8), { plan: true, small: true, accept: st => st.kind === 'job' });
  $('#btnSim').onclick = () => simulate(currentGcode, 'job');
  $$('#simSpeed button').forEach(b => b.onclick = () => { LIVE.speed = +b.dataset.m; $$('#simSpeed button').forEach(x => x.classList.toggle('active', x === b)); });
  $('#simPause').onclick = () => LIVE.pauseSim();
  $('#simStop').onclick = () => LIVE.stopSim();
  LIVE.onSim = st => {
    const on = !!(st && st.kind === 'sim');
    $('#simBar').hidden = !on;
    $$('.sim-btn').forEach(b => { b.classList.toggle('on', on); b.querySelector('.sim-ico').textContent = on ? '■' : '▶'; });
    if (!on) return;
    const pct = st.total ? st.t / st.total : 1;
    $('#simPct').textContent = `${Math.floor(pct * 100)}%`;
    $('#simTime').textContent = `${fmtTime(st.t)} / ${fmtTime(st.total)}`;
    $('#simPause').textContent = st.paused ? t('run.resume') : t('run.pause');
    $('#simPause').disabled = st.finished;
  };
  $('#btnSave').onclick = async () => {
    if (!currentGcode) return;
    const base = (S.job.kind === 'image' ? S.job.imgName.replace(/\.\w+$/, '') : S.job.kind) || 'laserstudio';
    const p = await window.api.saveGcode(`${base}_${num('#jSpeed')}_${num('#jPower')}.nc`, currentGcode);
    if (p) toast(t('saved'), 'ok');
  };

  // materials / log
  $('#addMaterial').onclick = () => editMaterial(null);
  $('#addLog').onclick = addLogManual;

  // tests
  ['#tgSpeeds', '#tgPowers', '#tgSide'].forEach(id => $(id).oninput = () => { S.agentTarget = 'test-engrave'; S.job.framed = false; drawTest('engrave'); });
  ['#tcSpeeds', '#tcPower', '#tcPasses', '#tcSide'].forEach(id => $(id).oninput = () => { S.agentTarget = 'test-cut'; S.job.framed = false; drawTest('cut'); });
  $$('[data-test]').forEach(b => b.onclick = () => testAction(b.dataset.test, b.dataset.act));

  // machine
  $$('[data-jog]').forEach(b => b.onclick = () => { const [x, y] = b.dataset.jog.split(',').map(Number); jog(x, y); });
  $$('#jogStep button').forEach(b => b.onclick = () => { S.jogStep = +b.dataset.step; $$('#jogStep button').forEach(x => x.classList.toggle('active', x === b)); });
  $('#goZero').onclick = () => ready() && window.api.send('G0 X0 Y0');
  $('#macZero').onclick = setZero;
  $('#macHome').onclick = async () => { if (S.connected && await confirmBox(t('mac.home'), t('mac.homeConfirm'), t('mac.home'))) window.api.send('$H'); };
  $('#macUnlock').onclick = () => S.connected && window.api.send('$X');
  $('#backupBtn').onclick = backupSettings;
  $('#calMove').onclick = calMove;
  $('#calApply').onclick = calApply;
  $('#consoleForm').onsubmit = e => {
    e.preventDefault();
    const v = $('#consoleInput').value.trim(); if (!v || !S.connected) return;
    if (v === '?') window.api.realtime(0x3f); else window.api.send(v);
    $('#consoleInput').value = '';
  };

  window.addEventListener('resize', () => { drawStage(); drawTest('engrave'); drawTest('cut'); });
}

(async function init() {
  S.data = await window.api.loadData();
  S.lang = S.data.settings.lang || 'it';
  $('#lang').value = S.lang;
  hydrateIcons();
  wire();
  DS.init();
  applyI18n();
  setKind('image');
  await refreshPorts();
  await initAI();
})();
