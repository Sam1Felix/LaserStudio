// LaserStudio — camera, AI assistant, AI settings and MCP bridge (renderer side).
const AIS = { settings: null, chat: [], busy: false, stream: null };

// ------------------------------------------------------------------ camera
async function listCameras() {
  try { await navigator.mediaDevices.getUserMedia({ video: true }).then(s => s.getTracks().forEach(t => t.stop())); } catch (_) { /* no permission / no camera */ }
  const devs = (await navigator.mediaDevices.enumerateDevices()).filter(d => d.kind === 'videoinput');
  const sel = $('#camDevice');
  sel.innerHTML = devs.length ? devs.map(d => `<option value="${esc(d.deviceId)}">${esc(d.label || 'Camera')}</option>`).join('') : `<option value="">${t('cam.none')}</option>`;
  const cfg = S.data.settings.camera || {};
  if (cfg.deviceId && devs.some(d => d.deviceId === cfg.deviceId)) sel.value = cfg.deviceId;
  else { const sc = devs.find(d => /sculpfun|cam500/i.test(d.label)); if (sc) sel.value = sc.deviceId; }
  $('#camRotate').value = String(cfg.rotate ?? 0);
}

async function camStart() {
  if (AIS.stream) return true;
  const deviceId = $('#camDevice').value;
  try {
    AIS.stream = await navigator.mediaDevices.getUserMedia({ video: deviceId ? { deviceId: { exact: deviceId }, width: { ideal: 1920 } } : true });
  } catch (e) { toast(t('cam.error') + ' ' + e.message, 'bad'); return false; }
  const v = $('#camVideo');
  v.srcObject = AIS.stream;
  applyCamRotation();
  $('#camOff').hidden = true;
  $('#camToggle').textContent = t('cam.offBtn');
  return true;
}
function camStop() {
  if (AIS.stream) AIS.stream.getTracks().forEach(tr => tr.stop());
  AIS.stream = null; $('#camVideo').srcObject = null; $('#camOff').hidden = false;
  $('#camToggle').textContent = t('cam.on');
}
function applyCamRotation() { $('#camVideo').style.transform = `rotate(${+$('#camRotate').value}deg)`; }

/** JPEG snapshot as base64 (no data: prefix), rotated as configured, max 1280 px. */
async function camSnapshot() {
  const wasOn = !!AIS.stream;
  if (!(await camStart())) return null;
  const v = $('#camVideo');
  if (!wasOn) await new Promise(r => setTimeout(r, 2500)); // let exposure settle (first frames are dark)
  if (!v.videoWidth) await new Promise(r => v.addEventListener('loadeddata', r, { once: true }));
  const rot = +$('#camRotate').value;
  const k = Math.min(1, 1280 / Math.max(v.videoWidth, v.videoHeight));
  const w = Math.round(v.videoWidth * k), h = Math.round(v.videoHeight * k);
  const c = document.createElement('canvas');
  const swap = rot === 90 || rot === 270;
  c.width = swap ? h : w; c.height = swap ? w : h;
  const ctx = c.getContext('2d');
  ctx.translate(c.width / 2, c.height / 2); ctx.rotate(rot * Math.PI / 180);
  ctx.drawImage(v, -w / 2, -h / 2, w, h);
  return c.toDataURL('image/jpeg', 0.85).split(',')[1];
}

// ------------------------------------------------------------------ app context for the AI
function appContext() {
  const st = S.status;
  const m = selectedMaterial();
  const prof = profileById(S.activeProfile);
  const lines = [
    `Machine: ${S.connected ? 'connected' : 'not connected'}${st ? `, state ${st.state}, work position X${st.wpos?.[0]?.toFixed(2)} Y${st.wpos?.[1]?.toFixed(2)}` : ''}`,
    `Active profile: ${prof ? nm(prof.name) : 'unknown'}`,
    `Job tab: kind ${S.job.kind}${S.job.imgName ? ` (${S.job.imgName})` : ''}, material ${m ? nm(m.name) : 'custom'}, speed ${num('#jSpeed')} mm/min, power ${num('#jPower')}%, passes ${num('#jPasses', 1)}, size ${currentBounds ? `${(currentBounds.maxX - currentBounds.minX).toFixed(1)}x${(currentBounds.maxY - currentBounds.minY).toFixed(1)} mm` : '-'}, estimated ${currentGcode ? fmtTime(GC.estimate(currentGcode)) : '-'}`,
    'Material library:',
    ...S.data.materials.map(x => `- [${x.id}] ${nm(x.name)}: ${x.op} ${x.speed} mm/min ${x.power}% x${x.passes || 1}, status ${x.status}. ${nm(x.notes)}`),
    'Recent log:',
    ...S.data.log.slice(0, 8).map(e => `- ${e.date.slice(0, 10)} ${e.title || ''} ${e.materialName || ''}: ${e.speed} mm/min ${e.power}% → ${e.rating || '?'} ${e.notes || ''}`),
  ];
  return lines.join('\n');
}

// ------------------------------------------------------------------ chat (agent)
const fmtMd = s => esc(s).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>');
function renderChat() {
  const el = $('#chat');
  if (!AIS.chat.length) { el.innerHTML = `<div class="chat-empty">${t('ai.empty')}</div>`; return; }
  el.innerHTML = AIS.chat.map(m => {
    if (m.role === 'steps') {
      if (!m.items.length) return '';
      return `<div class="agent-steps">${m.items.map(st => st.type === 'text'
        ? `<div class="astep note">${fmtMd(st.text)}</div>`
        : `<div class="astep ${st.ok === false ? 'err' : st.ok ? 'ok' : ''}">${icon(st.ok === false ? 'xCircle' : st.ok ? 'checkCircle' : 'bot')}<span>${esc(toolLabel(st.name))}${st.detail ? ' · ' + esc(st.detail) : ''}${st.image ? `<img class="step-img" src="data:image/jpeg;base64,${st.image}" />` : ''}</span></div>`).join('')}</div>`;
    }
    return `<div class="msg ${m.role}">${m.attachName ? `<div class="att">${icon('upload')} ${esc(m.attachName)}</div>` : ''}${m.image ? `<img src="data:image/jpeg;base64,${m.image}" />` : ''}${fmtMd(m.text)}</div>`;
  }).join('') + (AIS.busy ? `<div class="msg assistant typing">${t('ai.thinking')}</div>` : '');
  el.scrollTop = el.scrollHeight;
}
function toolLabel(name) { const k = 'tool.' + name; const v = t(k); return v === k ? name : v; }
function stepDetail(name, input) {
  const i = input || {};
  if (name === 'load_image') return [i.width_mm && `${i.width_mm} mm`, i.mode, i.mirror && t('img.mirror')].filter(Boolean).join(', ');
  if (name === 'prepare_cut') return `${i.shape || ''} ${i.width_mm || ''}${i.height_mm ? '×' + i.height_mm : ''} mm`;
  if (name === 'prepare_test_grid') return `${(i.speeds || []).join('/')} · ${(i.powers || []).join('/')}%`;
  if (name === 'set_job_settings') return [i.speed && `${i.speed} mm/min`, i.power !== undefined && `${i.power}%`, i.passes && `${i.passes}×`].filter(Boolean).join(' · ');
  if (name === 'jog') return `X${i.dx_mm || 0} Y${i.dy_mm || 0}`;
  return '';
}
function renderWho() {
  const s = AIS.settings; if (!s) return;
  const p = s.providers[s.provider];
  const model = s.models[s.provider] || p.defaultModel || '?';
  const ready = !p.needsKey || s.hasKey[s.provider];
  $('#aiWho').textContent = `${p.name} · ${model}`;
  $('#aiWho').className = 'badge ' + (ready ? 'ok' : 'bad');
}

/** Small JPEG of an image file so the model can see what the user attached. */
async function fileThumb(file) {
  const img = await IMG.loadImage(file);
  const k = Math.min(1, 1280 / Math.max(img.width, img.height));
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(img.width * k)); c.height = Math.max(1, Math.round(img.height * k));
  const ctx = c.getContext('2d'); ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height);
  ctx.drawImage(img, 0, 0, c.width, c.height);
  return c.toDataURL('image/jpeg', 0.88).split(',')[1];
}
function setAttachment(file) {
  if (file && !(file.type.startsWith('image/') || /\.svg$/i.test(file.name))) return toast(t('ai.attachBad'), 'bad');
  AIS.pendingFile = file || null;
  $('#chatChip').hidden = !file;
  $('#chatChipName').textContent = file ? file.name : '';
}

async function sendChat(e) {
  e?.preventDefault();
  if (AIS.busy) return;
  const text = $('#chatInput').value.trim();
  const withPhoto = $('#chatPhoto').checked;
  const file = AIS.pendingFile;
  if (!text && !withPhoto && !file) return;
  const msg = { role: 'user', text };
  if (file) {
    try { msg.image = await fileThumb(file); } catch (_) { return toast(t('ai.attachBad'), 'bad'); }
    msg.attachName = file.name; AIS.attachment = file; // stays available to load_image
  } else if (withPhoto) { msg.image = await camSnapshot(); if (!msg.image) return; }
  AIS.chat.push(msg);
  $('#chatInput').value = ''; $('#chatPhoto').checked = false; setAttachment(null);
  const steps = { role: 'steps', items: [] };
  AIS.chat.push(steps); AIS.steps = steps;
  AIS.busy = true; $('#chatStop').hidden = false; renderChat();
  // last turns as text; only the newest picture travels, older ones are replaced by a note
  const conv = AIS.chat.filter(m => m.role === 'user' || m.role === 'assistant');
  const lastImg = conv.map(m => !!m.image).lastIndexOf(true);
  const history = conv.slice(-20).map(m => {
    const keepImg = conv.indexOf(m) === lastImg;
    let tx = m.text || '';
    if (m.attachName) tx += `\n[attached file: ${m.attachName}${keepImg ? '' : ', sent earlier'}]`;
    else if (m.image && !keepImg) tx += ' [photo sent earlier]';
    if (m.actions?.length) tx += `\n[tools used in this turn: ${m.actions.join(', ')}]`;
    return { role: m.role, text: tx || '(photo)', image: keepImg ? m.image : undefined };
  });
  const r = await window.api.aiAgent({ messages: history, context: appContext() });
  AIS.busy = false; AIS.steps = null; $('#chatStop').hidden = true;
  AIS.chat.push(r.ok ? { role: 'assistant', text: r.text || '…', actions: r.actions } : { role: 'error', text: r.error });
  renderChat();
}

function onAiStep(st) {
  const box = AIS.steps; if (!box) return;
  if (st.type === 'text') box.items.push({ type: 'text', text: st.text });
  else if (st.type === 'tool') box.items.push({ type: 'tool', name: st.name, detail: stepDetail(st.name, st.input) });
  else if (st.type === 'result') {
    const last = [...box.items].reverse().find(x => x.type === 'tool' && x.name === st.name && x.ok === undefined);
    if (last) { last.ok = st.ok; if (!st.ok) last.detail = st.text.replace(/^ERROR:\s*/, ''); if (st.image) last.image = st.image; }
  }
  renderChat();
}

// ------------------------------------------------------------------ settings
function fillAiSettings() {
  const s = AIS.settings;
  $('#aiProvider').innerHTML = Object.entries(s.providers).map(([k, v]) => `<option value="${k}">${esc(v.name)}</option>`).join('');
  $('#aiProvider').value = s.provider;
  showProvider();
}
function showProvider() {
  const s = AIS.settings, p = $('#aiProvider').value, info = s.providers[p];
  $('#aiKeyRow').hidden = !info.needsKey;
  $('#aiOllamaRow').hidden = p !== 'ollama';
  $('#aiOllamaUrl').value = s.ollamaUrl || '';
  $('#aiModel').value = s.models[p] || info.defaultModel || '';
  $('#aiKey').value = '';
  $('#aiKey').placeholder = s.hasKey[p] ? '••••••••••••' : t('set.keyPh');
  $('#aiKeyState').textContent = s.hasKey[p] ? t('set.keySaved') : t('set.keyMissing');
  $('#aiKeyState').className = 'keystate ' + (s.hasKey[p] ? 'ok' : '');
  $('#aiModelList').innerHTML = '';
  renderWho();
}
async function saveProviderModel() {
  const p = $('#aiProvider').value;
  AIS.settings = await window.api.aiConfigure({ provider: p, models: { [p]: $('#aiModel').value.trim() }, ollamaUrl: $('#aiOllamaUrl').value.trim() });
  renderWho();
}

// ------------------------------------------------------------------ MCP
function renderMcp(state) {
  const c = S.data.settings.mcp || {};
  const port = +$('#mcpPort').value || 8787;
  const url = `http://127.0.0.1:${port}/mcp`;
  $('#mcpState').textContent = state?.running ? t('mcp.on', { url }) : state?.error ? t('mcp.err', { e: state.error }) : t('mcp.offState');
  $('#mcpState').className = 'mat-note ' + (state?.running ? 'on' : '');
  const tok = $('#mcpToken').value.trim();
  $('#mcpCmd').textContent = state?.running
    ? `claude mcp add --transport http laserstudio ${url}${tok ? ` --header "Authorization: Bearer ${tok}"` : ''}`
    : '';
}
async function applyMcp() {
  const cfg = { enabled: $('#mcpEnabled').checked, port: +$('#mcpPort').value || 8787, token: $('#mcpToken').value.trim() };
  S.data.settings.mcp = cfg;
  renderMcp(await window.api.mcpConfigure(cfg));
}

// ------------------------------------------------------------------ tools (built-in agent and MCP)
const waitMs = ms => new Promise(r => setTimeout(r, ms));
const stateNow = () => S.status ? S.status.state.split(':')[0] : '';
async function waitIdle(maxMs = 60000) {
  const t0 = Date.now();
  await waitMs(400);
  while (Date.now() - t0 < maxMs) { if (stateNow() === 'Idle' || stateNow() === 'Alarm') return stateNow(); await waitMs(250); }
  return stateNow();
}
function waitJob(maxMs) {
  if (!S.running) return Promise.resolve(S.lastJob);
  return new Promise(res => {
    const timer = setTimeout(() => { S.jobWaiters = S.jobWaiters.filter(f => f !== done); res(null); }, maxMs);
    const done = j => { clearTimeout(timer); res(j); };
    S.jobWaiters.push(done);
  });
}
const askTitle = () => icon('bot') + ' ' + t('mcp.askTitle');
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

/** The job the assistant is working on: Job tab or one of the tests. */
function targetInfo() {
  if (S.agentTarget === 'test-engrave' || S.agentTarget === 'test-cut') {
    const kind = S.agentTarget === 'test-engrave' ? 'engrave' : 'cut';
    const d = testData(kind);
    if (!d.width || !isFinite(d.width)) return null;
    return { kind: S.agentTarget, gcode: d.gcode, width: d.width, height: d.height, est: GC.estimate(d.gcode),
      desc: kind === 'engrave' ? `engrave test grid, speeds ${$('#tgSpeeds').value} (rows top→bottom), powers ${$('#tgPowers').value}% (columns left→right)` : `cut test, speeds ${d.order.join(' → ')}, ${num('#tcPower')}% × ${num('#tcPasses', 1)}` };
  }
  regen();
  if (!currentGcode || !currentBounds) return null;
  const b = currentBounds;
  const desc = S.job.kind === 'image' ? `image ${S.job.imgName}${S.job.mirror ? ' (mirrored)' : ''}, mode ${S.job.mode}` : S.job.kind === 'cut' ? `cut ${S.job.shape}${S.job.shape === 'rect' && num('#cutRadius', 0) ? ` corner radius ${num('#cutRadius', 0)} mm` : ''}` : `G-code file ${S.job.file?.name || ''}`;
  return { kind: 'job', gcode: currentGcode, width: b.maxX - b.minX, height: b.maxY - b.minY, est: GC.estimate(currentGcode),
    desc: `${desc}, ${num('#jSpeed')} mm/min, ${num('#jPower')}%, ${num('#jPasses', 1)} pass(es)` };
}
function targetSummary() {
  const i = targetInfo();
  if (!i) return 'Nothing prepared yet.';
  return `${i.desc}. Size ${i.width.toFixed(1)} × ${i.height.toFixed(1)} mm, centred on the work zero (X ${(-i.width / 2).toFixed(1)}…${(i.width / 2).toFixed(1)}, Y ${(-i.height / 2).toFixed(1)}…${(i.height / 2).toFixed(1)}). Estimated time ${fmtTime(i.est)}.`;
}

/** Picture of what will be burned, on a dark background. The tab is switched and restored in the
 *  same frame (layout is synchronous, nothing is painted), so the user stays in the chat. */
function previewImage() {
  const tg = S.agentTarget;
  const prevTab = $$('#nav button').find(b => b.classList.contains('active'))?.dataset.tab;
  const setTab = name => { $$('#nav button').forEach(b => b.classList.toggle('active', b.dataset.tab === name)); $$('.tab').forEach(x => x.classList.toggle('active', x.id === 'tab-' + name)); };
  let src;
  if (tg === 'job') { setTab('job'); regen(); drawStage(); src = stageCanvas; }
  else { setTab('tests'); const k = tg === 'test-engrave' ? 'engrave' : 'cut'; drawTest(k); src = $(k === 'engrave' ? '#tgPreview' : '#tcPreview'); }
  const c = document.createElement('canvas');
  const k = Math.min(1, 1280 / Math.max(src.width, src.height));
  c.width = Math.max(1, Math.round(src.width * k)); c.height = Math.max(1, Math.round(src.height * k));
  const ctx = c.getContext('2d'); ctx.fillStyle = '#0d0f14'; ctx.fillRect(0, 0, c.width, c.height);
  ctx.drawImage(src, 0, 0, c.width, c.height);
  if (prevTab) setTab(prevTab);
  return c.toDataURL('image/jpeg', 0.85).split(',')[1];
}

async function fileFromPath(p) {
  const r = await window.api.readImage(p);
  const bin = atob(r.base64), bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new File([bytes], r.name, { type: r.mime });
}
function setSeg(sel, attr, value) { $$(`${sel} button`).forEach(b => b.classList.toggle('active', b.dataset[attr] === value)); }

async function toolLoadImage(a) {
  let file = null;
  if (a.path) file = await fileFromPath(a.path);
  else if (a.use_attachment || AIS.attachment) file = AIS.attachment;
  if (!file) return { error: 'No image: attach one in the chat or give a path (list_files shows the workspace).' };
  if (S.job.kind !== 'image') setKind('image');
  S.agentTarget = 'job';
  // every load starts from the defaults, so options of a previous logo never leak into this one
  S.job.mode = a.mode || 'dark'; setSeg('#imgMode', 'mode', S.job.mode);
  $('#threshold').value = clamp(Math.round(a.threshold || 128), 1, 254); $('#thresholdVal').textContent = $('#threshold').value;
  $('#removeBg').checked = !!a.remove_background;
  $('#invert').checked = !!a.invert;
  S.job.mirror = !!a.mirror; $('#mirror').checked = S.job.mirror;
  const both = a.width_mm && a.height_mm;
  $('#lockRatio').checked = !both;
  if (a.width_mm) $('#jW').value = clamp(a.width_mm, 1, 400);
  if (a.height_mm) $('#jH').value = clamp(a.height_mm, 1, 400);
  await loadImageFile(file);
  clearTimeout(regenTimer); regen();
  if (a.height_mm && !a.width_mm) { $('#jW').value = (num('#jH') / jobRatio()).toFixed(1); regen(); }
  S.job.framed = false; markSteps();
  if (!currentMask) return { error: 'The image could not be prepared' };
  const burn = Math.round(IMG.burnRatio(currentMask) * 100);
  return { text: `Loaded ${file.name}. ${targetSummary()} ${burn}% of the area is burned.${burn < 1 ? ' Almost nothing would burn: try another mode or threshold.' : burn > 85 ? ' Almost everything would burn: try mode "light"/"color" or invert.' : ''} Check it with preview_job.` };
}

async function toolSetJob(a) {
  S.agentTarget = 'job';
  if (a.material_id) {
    if (!S.data.materials.some(m => m.id === a.material_id)) return { error: 'Unknown material_id' };
    $('#jobMaterial').value = a.material_id; applyMaterial();
  }
  if (a.speed) $('#jSpeed').value = clamp(a.speed, 50, 20000);
  if (a.power !== undefined) $('#jPower').value = clamp(a.power, 0, 100);
  if (a.passes) $('#jPasses').value = clamp(Math.round(a.passes), 1, 20);
  if (a.mirror !== undefined) { S.job.mirror = !!a.mirror; $('#mirror').checked = S.job.mirror; }
  if (a.width_mm) { $('#jW').value = clamp(a.width_mm, 1, 400); $('#jW').dispatchEvent(new Event('input')); }
  if (a.height_mm) { $('#jH').value = clamp(a.height_mm, 1, 400); $('#jH').dispatchEvent(new Event('input')); }
  S.job.framed = false;
  clearTimeout(regenTimer); regen();
  return { text: 'Job updated. ' + targetSummary() };
}

async function toolPrepareCut(a) {
  setKind('cut');
  const shape = a.shape === 'circle' ? 'circle' : 'rect';
  S.job.shape = shape; setSeg('#cutShape', 'shape', shape);
  $('#radiusRow').hidden = shape === 'circle';
  $('#lockRatio').checked = false;
  $('#jW').value = clamp(a.width_mm, 1, 400);
  $('#jH').value = clamp(shape === 'circle' ? a.width_mm : (a.height_mm || a.width_mm), 1, 400);
  $('#cutRadius').value = shape === 'rect' ? clamp(a.corner_radius_mm || 0, 0, 100) : 0;
  $('#jobMaterial').value = '';
  if (a.speed) $('#jSpeed').value = clamp(a.speed, 50, 20000);
  if (a.power !== undefined) $('#jPower').value = clamp(a.power, 0, 100);
  if (a.passes) $('#jPasses').value = clamp(Math.round(a.passes), 1, 20);
  S.job.framed = false;
  clearTimeout(regenTimer); regen();
  return { text: 'Cut prepared. ' + targetSummary() };
}

async function toolPrepareTest(kind, a) {
  const ok = v => Array.isArray(v) && v.length && v.every(n => Number.isFinite(n) && n > 0);
  if (!ok(a.speeds)) return { error: 'speeds must be a list of positive numbers' };
  if (kind === 'engrave') {
    if (!ok(a.powers)) return { error: 'powers must be a list of positive numbers' };
    if (a.speeds.length * a.powers.length > 30) return { error: 'Too many squares (max 30)' };
    $('#tgSpeeds').value = a.speeds.join(', ');
    $('#tgPowers').value = a.powers.map(p => clamp(p, 1, 100)).join(', ');
    $('#tgSide').value = clamp(a.side_mm || 8, 3, 30);
  } else {
    if (a.speeds.length > 8) return { error: 'Too many squares (max 8)' };
    $('#tcSpeeds').value = a.speeds.join(', ');
    $('#tcPower').value = clamp(a.power ?? 100, 1, 100);
    $('#tcPasses').value = clamp(Math.round(a.passes || 1), 1, 20);
    $('#tcSide').value = clamp(a.side_mm || 10, 3, 40);
  }
  S.agentTarget = 'test-' + kind; S.job.framed = false;
  await waitMs(30); drawTest(kind);
  return { text: 'Test prepared. ' + targetSummary() };
}

async function toolLogResult(a) {
  const last = S.data.log[0];
  const mat = a.material_id ? S.data.materials.find(m => m.id === a.material_id) : null;
  let e;
  if (last && last.byAgent && !last.rating && Date.now() - new Date(last.date).getTime() < 6 * 3600e3) e = last;
  else { e = { date: new Date().toISOString(), kind: 'agent', passes: 1 }; S.data.log.unshift(e); }
  if (a.title) e.title = a.title;
  if (mat) { e.materialId = mat.id; e.materialName = nm(mat.name); } else if (a.material_name) e.materialName = a.material_name;
  if (a.speed !== undefined) e.speed = String(a.speed);
  if (a.power !== undefined) e.power = String(a.power);
  if (a.passes) e.passes = a.passes;
  e.rating = a.rating || 'ok';
  e.notes = a.notes || e.notes || '';
  if (mat && a.update_material) Object.assign(mat, { speed: +e.speed || mat.speed, power: +e.power || mat.power, passes: e.passes || mat.passes, status: e.rating });
  await save(); renderLog(); renderMaterials(); fillMaterialSelect();
  return { text: `Saved in the log: ${e.title || ''} → ${e.rating}${mat && a.update_material ? ', material updated' : ''}.` };
}

async function toolSaveMaterial(a) {
  let m = a.id ? S.data.materials.find(x => x.id === a.id) : null;
  if (a.id && !m) return { error: 'Unknown id' };
  const isNew = !m;
  if (isNew) {
    if (!a.name || !a.speed || a.power === undefined) return { error: 'name, speed and power are needed for a new material' };
    m = { id: 'm' + Date.now(), name: a.name, icon: 'other', op: a.op || 'engrave', profile: S.activeProfile || 'flatbed', module: '', speed: a.speed, power: a.power, passes: a.passes || 1, lpmm: 10, status: a.status || 'test', notes: a.notes || '' };
    S.data.materials.push(m);
  } else {
    if (a.name) setLocal(m, 'name', a.name);
    if (a.notes !== undefined) setLocal(m, 'notes', a.notes);
    for (const k of ['op', 'speed', 'power', 'passes', 'status']) if (a[k] !== undefined) m[k] = a[k];
  }
  await save(); renderMaterials(); fillMaterialSelect();
  toast(t('mcp.changed'));
  return { text: `${isNew ? 'Added' : 'Updated'} material [${m.id}] ${nm(m.name)}: ${m.op} ${m.speed} mm/min ${m.power}% ×${m.passes || 1} (${m.status}).` };
}

async function toolFrame() {
  const i = targetInfo();
  if (!i) return { error: 'Nothing prepared to frame' };
  if (!ready()) return { error: 'Machine not ready: ' + (S.connected ? `state ${stateNow() || '?'}` : 'not connected (press Connect)') };
  const ok = await confirmBox(askTitle(), t('mcp.askFrame') + sumBox([[t('job.size'), `${i.width.toFixed(1)}×${i.height.toFixed(1)} mm`]]), t('act.frame'));
  if (!ok) return { text: 'The user declined the frame.' };
  const started = i.kind === 'job'
    ? await doFrame(currentBounds, () => { S.job.framed = true; markSteps(); })
    : await testAction(i.kind === 'test-engrave' ? 'engrave' : 'cut', 'frame');
  if (!started) return { text: 'The frame did not start (machine not ready or the user cancelled).' };
  const j = await waitJob(120000);
  return { text: j && j.ok ? `Frame finished (laser off, ${i.width.toFixed(1)} × ${i.height.toFixed(1)} mm). Ask the user if it sits correctly on the piece.` : `Frame interrupted${j?.reason ? ': ' + j.reason : ''}.` };
}

async function toolStart() {
  const i = targetInfo();
  if (!i) return { error: 'Nothing prepared to start' };
  if (!S.job.framed) return { error: 'Run request_frame for this job first and let the user check it.' };
  if (!ready()) return { error: 'Machine not ready: ' + (S.connected ? `state ${stateNow() || '?'}` : 'not connected') };
  const started = i.kind === 'job' ? await startJob(true) : await testAction(i.kind === 'test-engrave' ? 'engrave' : 'cut', 'start', true);
  return { text: started ? `The user confirmed the safety checklist: the job is running (estimated ${fmtTime(i.est)}). Call wait_for_job.` : 'The job was not started (the user cancelled or the machine is not ready).' };
}

async function toolWait(a) {
  const max = clamp(a.timeout_s || 300, 5, 600) * 1000;
  if (!S.running) return S.lastJob ? { text: `No job running. Last job "${S.lastJob.title}": ${S.lastJob.ok ? 'completed' : 'stopped (' + S.lastJob.reason + ')'} in ${fmtTime(S.lastJob.seconds)}.` } : { text: 'No job running.' };
  const j = await waitJob(max);
  if (!j) return { text: `Still running: ${$('#runPct').textContent} done, ${$('#runSub').textContent}. Call wait_for_job again.` };
  return { text: `Job "${j.title}" ${j.ok ? 'completed' : 'stopped (' + j.reason + ')'} in ${fmtTime(j.seconds)}${j.errors ? `, ${j.errors} G-code errors` : ''}.` };
}

async function confirmMachine(body, okLabel) {
  if (!S.connected) return 'Machine not connected (the user must press Connect).';
  if (S.running) return 'A job is running.';
  return (await confirmBox(askTitle(), body, okLabel)) ? '' : 'The user declined.';
}

/** Tool calls from the built-in agent or from MCP: the assistant sees and asks, the user decides. */
async function onMcp({ id, tool, args, source }) {
  const reply = result => window.api.mcpRespond(id, result);
  const a = args || {};
  try {
    switch (tool) {
      case 'get_status': {
        const st = S.status;
        return reply({ text: appContext().split('\nMaterial library:')[0]
          + `\nWork zero set in this session: ${S.job.zeroSet ? 'yes' : 'no'}. Frame run for the prepared job: ${S.job.framed ? 'yes' : 'no'}.`
          + (st && st.pins ? `\nLimit/input pins active: ${st.pins}` : '')
          + (S.running ? `\nRUNNING: ${S.running.title}, ${$('#runPct').textContent}, ${$('#runSub').textContent}` : '')
          + `\nPrepared for the assistant: ${targetSummary()}` });
      }
      case 'camera_snapshot': { const img = await camSnapshot(); return reply(img ? { image: img, text: 'Camera photo' } : { error: 'Camera not available' }); }
      case 'list_materials': return reply({ data: S.data.materials.map(m => ({ id: m.id, name: nm(m.name), op: m.op, profile: m.profile, speed: m.speed, power: m.power, passes: m.passes || 1, status: m.status, notes: nm(m.notes) })) });
      case 'get_log': return reply({ data: S.data.log.slice(0, clamp(a.limit || 10, 1, 50)).map(({ photo, ...e }) => e) });
      case 'preview_job': {
        if (!targetInfo()) return reply({ error: 'Nothing prepared yet' });
        return reply({ image: previewImage(), text: targetSummary() });
      }
      case 'simulate_job': {
        const i = targetInfo(); if (!i) return reply({ error: 'Nothing prepared yet' });
        if (i.kind !== 'job') return reply({ error: 'Simulation is available for Job/Design jobs, not for test grids' });
        if (S.running) return reply({ error: 'A job is running on the machine' });
        const m = clamp(Math.round(a.speed || 10), 1, 200); LIVE.speed = m;
        $$('#simSpeed button').forEach(x => x.classList.toggle('active', +x.dataset.m === m));
        LIVE.stopSim(); LIVE.simulate(i.gcode, { origin: 'job' });
        showTab(S.job.kind === 'image' ? 'design' : 'job');
        return reply({ text: `Simulation playing on screen at ${m}× (real job ~${Math.round(i.est)} s). The user can pause or close it from the bar at the bottom.` });
      }
      case 'load_image': return reply(await toolLoadImage(a));
      case 'set_job_settings': return reply(await toolSetJob(a));
      case 'prepare_cut': return reply(await toolPrepareCut(a));
      case 'prepare_test_grid': return reply(await toolPrepareTest('engrave', a));
      case 'prepare_cut_test': return reply(await toolPrepareTest('cut', a));
      case 'save_gcode': {
        const i = targetInfo(); if (!i) return reply({ error: 'Nothing prepared' });
        let name = (a.name || `laserstudio_${Date.now()}.nc`).replace(/[\\/:*?"<>|]/g, '_');
        if (!/\.(nc|gcode)$/i.test(name)) name += '.nc';
        return reply({ text: 'Saved ' + await window.api.wsWrite(name, i.gcode) });
      }
      case 'log_result': return reply(await toolLogResult(a));
      case 'save_material': return reply(await toolSaveMaterial(a));
      case 'set_zero': {
        const no = await confirmMachine(t('agent.askZero'), t('act.zero'));
        if (no) return reply({ text: no });
        if (stateNow() === 'Alarm') return reply({ error: 'Machine in ALARM: unlock first' });
        const r = await window.api.send('G10 L20 P1 X0 Y0');
        if (r.ok) { S.job.zeroSet = true; S.job.framed = false; markSteps(); toast(t('zero.done'), 'ok'); }
        return reply(r.ok ? { text: 'Work zero set at the current head position.' } : { error: r.reply });
      }
      case 'jog': {
        const dx = clamp(+a.dx_mm || 0, -100, 100), dy = clamp(+a.dy_mm || 0, -100, 100);
        if (!dx && !dy) return reply({ error: 'Give dx_mm and/or dy_mm' });
        const no = await confirmMachine(t('agent.askJog', { x: dx, y: dy }), t('agent.move'));
        if (no) return reply({ text: no });
        const r = await window.api.send(`$J=G91 G21 X${dx.toFixed(2)} Y${dy.toFixed(2)} F2000`);
        if (!r.ok) return reply({ error: r.reply + ' (maybe outside the machine travel)' });
        const st = await waitIdle(60000);
        return reply({ text: `Moved X${dx} Y${dy} mm. State ${st}. Note: the work zero did not move.` });
      }
      case 'go_to_zero': {
        const no = await confirmMachine(t('agent.askGoZero'), t('agent.move'));
        if (no) return reply({ text: no });
        const r = await window.api.send('G90 G0 X0 Y0');
        if (!r.ok) return reply({ error: r.reply });
        return reply({ text: `Head at the work zero. State ${await waitIdle(60000)}.` });
      }
      case 'unlock_alarm': {
        if (!S.connected) return reply({ error: 'Not connected' });
        if (!(await confirmBox(askTitle(), t('agent.askUnlock'), t('mac.unlock')))) return reply({ text: 'The user declined.' });
        const r = await window.api.send('$X');
        await waitMs(500);
        return reply(r.ok ? { text: `Alarm cleared. State ${stateNow() || '?'}. The position may be lost: set the zero again before a job.` } : { error: r.reply });
      }
      case 'request_frame': return reply(await toolFrame());
      case 'request_start': return reply(await toolStart());
      case 'wait_for_job': return reply(await toolWait(a));
      default: return reply({ error: 'Unknown tool' });
    }
  } catch (e) { reply({ error: e.message }); }
}

// ------------------------------------------------------------------ workspace & updates
async function renderWorkspace() { $('#wsPath').textContent = await window.api.wsInfo(); }
let updHidden = '';
function renderUpdate(u) {
  if (!u) return;
  AIS.update = u;
  const st = $('#updState');
  const msg = {
    checking: t('upd.checking'), none: t('upd.none', { v: u.current }), downloading: t('upd.downloading', { v: u.version || '', p: u.percent || 0 }),
    ready: t('upd.ready', { v: u.version }), available: t('upd.available', { v: u.version }), 'available-manual': t('upd.available', { v: u.version }),
    error: t('upd.error', { e: u.error || '' }), dev: t('upd.dev'),
  }[u.state] || t('upd.current', { v: u.current || '' });
  st.textContent = msg;
  const banner = $('#updBanner');
  const show = ['ready', 'available', 'available-manual'].includes(u.state) && updHidden !== u.state + u.version;
  banner.hidden = !show;
  if (!show) return;
  $('#updText').textContent = msg;
  $('#updAction').textContent = u.state === 'ready' ? t('upd.install') : t('upd.download');
  $('#updAction').onclick = async () => {
    if (u.state === 'ready') {
      if (S.running) return toast(t('upd.busy'), 'bad');
      const r = await window.api.updateInstall();
      if (!r.ok) toast(r.error === 'job running' ? t('upd.busy') : r.error, 'bad');
    } else if (u.state === 'available-manual') window.api.openExternal(u.url);
    else { window.api.updateDownload(); banner.hidden = true; }
  };
  $('#updLater').onclick = () => { updHidden = u.state + u.version; banner.hidden = true; };
}

// ------------------------------------------------------------------ init
async function initAI() {
  AIS.settings = await window.api.aiSettings();
  fillAiSettings(); renderChat();
  await listCameras();
  const m = S.data.settings.mcp || {};
  $('#mcpEnabled').checked = !!m.enabled; $('#mcpPort').value = m.port || 8787; $('#mcpToken').value = m.token || '';
  renderMcp({ running: !!m.enabled });

  $('#chatForm').onsubmit = sendChat;
  window.api.onAiStep(onAiStep);
  $('#chatStop').onclick = () => window.api.aiCancel();
  $('#chatFileBtn').onclick = () => $('#chatFile').click();
  $('#chatFile').onchange = e => { setAttachment(e.target.files[0]); e.target.value = ''; };
  $('#chatChipX').onclick = () => setAttachment(null);
  const chatEl = $('.chat-card');
  chatEl.ondragover = e => e.preventDefault();
  chatEl.ondrop = e => { e.preventDefault(); if (e.dataTransfer.files[0]) setAttachment(e.dataTransfer.files[0]); };
  // workspace & updates
  renderWorkspace();
  $('#wsChoose').onclick = async () => { await window.api.wsChoose(); renderWorkspace(); };
  $('#wsOpen').onclick = () => window.api.wsOpen();
  const u = await window.api.updateGet();
  $('#updEnabled').checked = u.enabled;
  $('#updEnabled').onchange = e => window.api.updateSetEnabled(e.target.checked);
  $('#updCheck').onclick = () => window.api.updateCheck();
  renderUpdate(u);
  window.api.onUpdate(renderUpdate);
  const v = await window.api.appVersion();
  $('#brandVer').textContent = 'v' + v; $('#creditVer').textContent = 'LaserStudio v' + v;
  $('#chatInput').onkeydown = e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); sendChat(); } };
  $('#camToggle').onclick = () => AIS.stream ? camStop() : camStart();
  $('#camShot').onclick = async () => { $('#chatPhoto').checked = true; await camStart(); $('#chatInput').focus(); };
  $('#camDevice').onchange = () => { S.data.settings.camera = { ...(S.data.settings.camera || {}), deviceId: $('#camDevice').value }; save(); if (AIS.stream) { camStop(); camStart(); } };
  $('#camRotate').onchange = () => { S.data.settings.camera = { ...(S.data.settings.camera || {}), rotate: +$('#camRotate').value }; save(); applyCamRotation(); };
  $('#aiProvider').onchange = async () => { await saveProviderModel(); showProvider(); };
  $('#aiModel').onchange = saveProviderModel;
  $('#aiOllamaUrl').onchange = saveProviderModel;
  $('#aiKeySave').onclick = async () => {
    const k = $('#aiKey').value.trim(); if (!k) return;
    AIS.settings = await window.api.aiSetKey($('#aiProvider').value, k);
    showProvider(); toast(t('set.keySaved'), 'ok');
  };
  $('#aiLoadModels').onclick = async () => {
    const r = await window.api.aiModels($('#aiProvider').value);
    if (!r.ok) return toast(r.error, 'bad');
    $('#aiModelList').innerHTML = r.models.map(m => `<option value="${esc(m)}">`).join('');
    toast(t('set.modelsLoaded', { n: r.models.length }), 'ok');
    $('#aiModel').focus();
  };
  $('#aiTest').onclick = async () => {
    await saveProviderModel();
    const r = await window.api.aiChat({ messages: [{ role: 'user', text: 'Reply with one short sentence: are you ready to help with laser engraving?' }], context: '' });
    modal({ title: t('set.test'), body: r.ok ? `<p>${statusIcon('ok')} ${esc(r.text)}</p>` : `<div class="warnbox">${esc(r.error)}</div>`, buttons: [{ id: 'ok', label: t('ok') }] });
  };
  ['#mcpEnabled', '#mcpPort', '#mcpToken'].forEach(id => $(id).onchange = applyMcp);
  window.api.onMcpRequest(onMcp);
}
