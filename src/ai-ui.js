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

// ------------------------------------------------------------------ chat
function renderChat() {
  const el = $('#chat');
  if (!AIS.chat.length) { el.innerHTML = `<div class="chat-empty">${t('ai.empty')}</div>`; return; }
  el.innerHTML = AIS.chat.map(m => `<div class="msg ${m.role}">${m.image ? `<img src="data:image/jpeg;base64,${m.image}" />` : ''}${esc(m.text)}</div>`).join('')
    + (AIS.busy ? `<div class="msg assistant typing">${t('ai.thinking')}</div>` : '');
  el.scrollTop = el.scrollHeight;
}
function renderWho() {
  const s = AIS.settings; if (!s) return;
  const p = s.providers[s.provider];
  const model = s.models[s.provider] || p.defaultModel || '?';
  const ready = !p.needsKey || s.hasKey[s.provider];
  $('#aiWho').textContent = `${p.name} · ${model}`;
  $('#aiWho').className = 'badge ' + (ready ? 'ok' : 'bad');
}

async function sendChat(e) {
  e?.preventDefault();
  if (AIS.busy) return;
  const text = $('#chatInput').value.trim();
  const withPhoto = $('#chatPhoto').checked;
  if (!text && !withPhoto) return;
  const msg = { role: 'user', text };
  if (withPhoto) { msg.image = await camSnapshot(); if (!msg.image) return; }
  AIS.chat.push(msg);
  $('#chatInput').value = ''; $('#chatPhoto').checked = false;
  AIS.busy = true; renderChat();
  // send the last turns; only the newest photo travels, older ones are replaced by a note
  const lastImg = AIS.chat.map(m => !!m.image).lastIndexOf(true);
  const history = AIS.chat.filter(m => m.role !== 'error').slice(-16).map((m, i, arr) => {
    const keepImg = AIS.chat.indexOf(m) === lastImg;
    return { role: m.role, text: m.text + (m.image && !keepImg ? ' [photo sent earlier]' : ''), image: keepImg ? m.image : undefined };
  });
  const r = await window.api.aiChat({ messages: history, context: appContext() });
  AIS.busy = false;
  AIS.chat.push(r.ok ? { role: 'assistant', text: r.text || '…' } : { role: 'error', text: r.error });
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

/** Requests from the MCP server: AI clients see and ask, the user decides. */
async function onMcp({ id, tool, args }) {
  const reply = result => window.api.mcpRespond(id, result);
  try {
    switch (tool) {
      case 'get_status': return reply({ text: appContext().split('\nMaterial library:')[0] });
      case 'camera_snapshot': { const img = await camSnapshot(); return reply(img ? { image: img } : { error: 'Camera not available' }); }
      case 'list_materials': return reply({ data: S.data.materials.map(m => ({ id: m.id, name: nm(m.name), op: m.op, profile: m.profile, speed: m.speed, power: m.power, passes: m.passes || 1, status: m.status, notes: nm(m.notes) })) });
      case 'get_log': return reply({ data: S.data.log.slice(0, Math.min(50, args.limit || 10)).map(({ photo, ...e }) => e) });
      case 'set_job_settings': {
        if (args.material_id) {
          if (!S.data.materials.some(m => m.id === args.material_id)) return reply({ error: 'Unknown material_id' });
          $('#jobMaterial').value = args.material_id; applyMaterial();
        }
        if (args.speed) $('#jSpeed').value = Math.max(50, Math.min(20000, args.speed));
        if (args.power !== undefined) $('#jPower').value = Math.max(0, Math.min(100, args.power));
        if (args.passes) $('#jPasses').value = Math.max(1, Math.min(20, Math.round(args.passes)));
        if (args.width_mm) { $('#jW').value = args.width_mm; $('#jW').dispatchEvent(new Event('input')); }
        if (args.height_mm) { $('#jH').value = args.height_mm; $('#jH').dispatchEvent(new Event('input')); }
        updateJob(); toast(t('mcp.changed'));
        return reply({ text: 'Job fields updated. Speed ' + $('#jSpeed').value + ' mm/min, power ' + $('#jPower').value + '%, passes ' + $('#jPasses').value + '.' });
      }
      case 'request_frame': {
        showTab('job');
        if (!currentBounds) return reply({ error: 'No job prepared in the Job tab' });
        const ok = await confirmBox(icon('bot') + ' ' + t('mcp.askTitle'), t('mcp.askFrame'), t('act.frame'));
        if (!ok) return reply({ text: 'The user declined the frame.' });
        const started = await doFrame(currentBounds, () => { S.job.framed = true; markSteps(); });
        return reply({ text: started ? 'Frame started (laser off). The user is watching it.' : 'Frame did not start (machine not ready or user cancelled).' });
      }
      case 'request_start': {
        showTab('job');
        const started = await startJob();
        return reply({ text: started ? 'The user confirmed the safety checklist and the job is running.' : 'The job was not started (user cancelled or machine not ready).' });
      }
      default: return reply({ error: 'Unknown tool' });
    }
  } catch (e) { reply({ error: e.message }); }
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
