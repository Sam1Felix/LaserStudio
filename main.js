// LaserStudio — main process: window, data storage, GRBL serial controller.
const { app, BrowserWindow, ipcMain, dialog, shell } = require('electron');
const path = require('path');
const fs = require('fs');
const { SerialPort, ReadlineParser } = require('serialport');
const AI = require('./ai');
const { createMcpServer } = require('./mcp');
const { AGENT_TOOLS } = require('./src/tools-schema.js');
let autoUpdater = null;
try { ({ autoUpdater } = require('electron-updater')); } catch (_) { /* dev checkout without the module */ }

// developer aid: run a second copy with its own data folder (LS_USERDATA=C:\some\dir)
if (process.env.LS_USERDATA) app.setPath('userData', process.env.LS_USERDATA);

let win = null;
const RX_BUFFER = 127; // GRBL serial RX buffer (128) minus one

// ---------------------------------------------------------------- data store
const dataFile = () => path.join(app.getPath('userData'), 'laserstudio-data.json');
const photoDir = () => path.join(app.getPath('userData'), 'photos');

function loadData() {
  const defaults = JSON.parse(fs.readFileSync(path.join(__dirname, 'data', 'defaults.json'), 'utf8'));
  let data = null;
  try { data = JSON.parse(fs.readFileSync(dataFile(), 'utf8')); } catch (_) { /* first run */ }
  if (!data) data = { ...defaults, log: [], settings: { lang: 'it', port: '' } };
  // add built-in presets/profiles that are new in this version (never overwrite user edits)
  for (const key of ['materials', 'profiles']) {
    data[key] = data[key] || [];
    for (const d of defaults[key]) if (!data[key].some(x => x.id === d.id)) data[key].push(d);
  }
  data.log = data.log || [];
  data.settings = { lang: 'it', port: '', ...(data.settings || {}) };
  return data;
}
// The main process owns the data; the renderer never sees API keys.
let store = null;
function getStore() { if (!store) store = loadData(); return store; }
function forRenderer() {
  const d = JSON.parse(JSON.stringify(getStore()));
  if (d.settings.ai) delete d.settings.ai.keys;
  return d;
}
function saveFromRenderer(d) {
  const { ai, mcp: mcpCfg } = getStore().settings;
  store = d;
  store.settings.ai = ai;
  store.settings.mcp = mcpCfg;
  return saveData(store);
}
function saveData(data) {
  fs.mkdirSync(path.dirname(dataFile()), { recursive: true });
  const tmp = dataFile() + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2));
  fs.renameSync(tmp, dataFile());
  return true;
}

// ---------------------------------------------------------------- GRBL
const grbl = {
  port: null,
  queue: [],        // lines waiting to be sent: {line, resolve, collect, job}
  sent: [],         // lines in GRBL buffer, waiting for ok/error
  status: null,
  wco: [0, 0, 0],
  job: null,        // {total, acked, errors, started, done, paused}
  poll: null,
  lastAlarm: null,
};

function emit(ch, payload) { if (win && !win.isDestroyed()) win.webContents.send(ch, payload); }

function bufferUsed() { return grbl.sent.reduce((a, s) => a + s.line.length + 1, 0); }

function pump() {
  if (!grbl.port || !grbl.port.isOpen) return;
  while (grbl.queue.length) {
    const next = grbl.queue[0];
    if (bufferUsed() + next.line.length + 1 > RX_BUFFER && grbl.sent.length) break;
    grbl.queue.shift();
    grbl.sent.push(next);
    grbl.port.write(next.line + '\n');
    if (!next.job) emit('grbl:console', { dir: 'out', text: next.line });
  }
}

function enqueue(line, job = false) {
  return new Promise(resolve => {
    grbl.queue.push({ line, resolve, collect: [], job });
    pump();
  });
}

function parseStatus(s) {
  // <Idle|MPos:0.000,0.000,0.000|FS:0,0|WCO:0.000,0.000,0.000|Pn:X>
  const parts = s.slice(1, -1).split('|');
  const st = { state: parts[0], mpos: null, wpos: null, fs: null, pins: '' };
  for (const p of parts.slice(1)) {
    const [k, v] = p.split(':');
    const nums = v ? v.split(',').map(Number) : [];
    if (k === 'MPos') st.mpos = nums;
    if (k === 'WPos') st.wpos = nums;
    if (k === 'WCO') grbl.wco = nums;
    if (k === 'FS') st.fs = nums;
    if (k === 'Pn') st.pins = v;
  }
  if (st.mpos && !st.wpos) st.wpos = st.mpos.map((m, i) => m - (grbl.wco[i] || 0));
  if (st.wpos && !st.mpos) st.mpos = st.wpos.map((w, i) => w + (grbl.wco[i] || 0));
  return st;
}

function onLine(raw) {
  const line = raw.trim();
  if (!line) return;
  if (line.startsWith('<')) {
    grbl.status = parseStatus(line);
    emit('grbl:status', grbl.status);
    if (grbl.job && grbl.job.allAcked && !grbl.job.done && grbl.status.state === 'Idle') finishJob(true);
    return;
  }
  if (line === 'ok' || line.startsWith('error')) {
    const item = grbl.sent.shift();
    if (item) {
      if (!item.job) emit('grbl:console', { dir: 'in', text: line });
      if (item.job && grbl.job) {
        grbl.job.acked++;
        if (line.startsWith('error')) { grbl.job.errors++; emit('grbl:console', { dir: 'in', text: `${line}  ← ${item.line}` }); }
        if (grbl.job.acked >= grbl.job.total) grbl.job.allAcked = true;
      }
      item.resolve({ ok: line === 'ok', reply: line, lines: item.collect });
    }
    pump();
    return;
  }
  // informational line: belongs to the oldest pending command ($$, $#, $I, ...)
  if (grbl.sent[0]) grbl.sent[0].collect.push(line);
  if (line.startsWith('ALARM')) { grbl.lastAlarm = line; if (grbl.job && !grbl.job.done) finishJob(false, line); }
  emit('grbl:console', { dir: 'in', text: line });
}

function finishJob(ok, reason) {
  const j = grbl.job;
  if (!j || j.done) return;
  j.done = true;
  emit('grbl:job', { done: true, ok, reason: reason || '', acked: j.acked, total: j.total, errors: j.errors, seconds: (Date.now() - j.started) / 1000 });
}

async function connect(portPath) {
  await disconnect();
  return new Promise(resolve => {
    const port = new SerialPort({ path: portPath, baudRate: 115200, autoOpen: false });
    port.open(err => {
      if (err) return resolve({ ok: false, error: err.message });
      grbl.port = port;
      grbl.queue = []; grbl.sent = [];
      const parser = port.pipe(new ReadlineParser({ delimiter: '\n' }));
      parser.on('data', onLine);
      port.on('close', () => { clearInterval(grbl.poll); grbl.port = null; emit('grbl:connection', { connected: false }); });
      port.on('error', e => emit('grbl:console', { dir: 'err', text: e.message }));
      grbl.poll = setInterval(() => { if (port.isOpen) port.write('?'); }, 250);
      emit('grbl:connection', { connected: true, port: portPath });
      resolve({ ok: true });
    });
  });
}

async function disconnect() {
  clearInterval(grbl.poll);
  if (grbl.port && grbl.port.isOpen) await new Promise(r => grbl.port.close(() => r()));
  grbl.port = null;
}

function realtime(byte) { if (grbl.port && grbl.port.isOpen) grbl.port.write(Buffer.from([byte])); }

function emergencyStop() {
  // feed hold → soft reset → laser off. Same sequence as the tested Python sender.
  realtime(0x21); // '!'
  setTimeout(() => {
    realtime(0x18);
    grbl.queue = []; grbl.sent = [];
    if (grbl.job) finishJob(false, 'STOP');
    setTimeout(() => { if (grbl.port && grbl.port.isOpen) grbl.port.write('M5\n'); }, 1200);
  }, 300);
}

function startJob(gcode) {
  if (!grbl.port) return { ok: false, error: 'not connected' };
  if (grbl.job && !grbl.job.done) return { ok: false, error: 'job running' };
  const lines = gcode.split(/\r?\n/).map(l => l.replace(/;.*$/, '').trim()).filter(Boolean);
  grbl.job = { total: lines.length, acked: 0, errors: 0, started: Date.now(), done: false, allAcked: false };
  for (const l of lines) enqueue(l, true);
  const tick = setInterval(() => {
    const j = grbl.job;
    if (!j || j.done) return clearInterval(tick);
    emit('grbl:job', { done: false, acked: j.acked, total: j.total, errors: j.errors, seconds: (Date.now() - j.started) / 1000 });
  }, 500);
  return { ok: true, total: lines.length };
}

// ---------------------------------------------------------------- IPC
ipcMain.handle('data:load', () => forRenderer());
ipcMain.handle('data:save', (_e, data) => saveFromRenderer(data));

// ---- AI
ipcMain.handle('ai:settings', () => AI.publicSettings(getStore()));
ipcMain.handle('ai:configure', (_e, { provider, models, ollamaUrl }) => {
  const ai = AI.keyStore(getStore());
  if (provider) ai.provider = provider;
  if (models) ai.models = { ...ai.models, ...models };
  if (ollamaUrl !== undefined) ai.ollamaUrl = ollamaUrl;
  saveData(store); return AI.publicSettings(store);
});
ipcMain.handle('ai:setKey', (_e, { provider, key }) => { AI.setKey(getStore(), provider, (key || '').trim()); saveData(store); return AI.publicSettings(store); });
ipcMain.handle('ai:chat', async (_e, req) => { try { return { ok: true, text: await AI.chat(getStore(), req) }; } catch (e) { return { ok: false, error: e.message }; } });
ipcMain.handle('ai:models', async (_e, provider) => { try { return { ok: true, models: await AI.listModels(getStore(), provider) }; } catch (e) { return { ok: false, error: e.message }; } });

// ---- workspace: the folder where the assistant reads and writes files
const workspaceDir = () => {
  const d = getStore().settings.workspace || path.join(app.getPath('documents'), 'LaserStudio');
  fs.mkdirSync(d, { recursive: true });
  return d;
};
/** Relative names resolve inside the workspace; absolute paths are allowed only for reading. */
function resolvePath(p, forWrite) {
  if (!p) throw new Error('Missing path');
  const ws = workspaceDir();
  const full = path.isAbsolute(p) ? path.normalize(p) : path.resolve(ws, p);
  if (forWrite && path.relative(ws, full).startsWith('..')) throw new Error('Files can only be written inside the workspace folder ' + ws);
  return full;
}
const TEXT_EXT = ['.txt', '.md', '.csv', '.svg', '.nc', '.gcode', '.gc', '.json'];
const IMG_MIME = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.bmp': 'image/bmp', '.gif': 'image/gif', '.svg': 'image/svg+xml' };

ipcMain.handle('ws:info', () => workspaceDir());
ipcMain.handle('ws:choose', async () => {
  const r = await dialog.showOpenDialog(win, { properties: ['openDirectory', 'createDirectory'], defaultPath: workspaceDir() });
  if (r.canceled) return workspaceDir();
  getStore().settings.workspace = r.filePaths[0]; saveData(store);
  return workspaceDir();
});
ipcMain.handle('ws:open', () => shell.openPath(workspaceDir()));
ipcMain.handle('ws:write', (_e, { name, text }) => {
  const full = resolvePath(name, true);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, text);
  return full;
});
ipcMain.handle('file:readImage', (_e, p) => {
  const full = resolvePath(p, false);
  const mime = IMG_MIME[path.extname(full).toLowerCase()];
  if (!mime) throw new Error('Not an image: ' + path.basename(full));
  return { name: path.basename(full), mime, base64: fs.readFileSync(full).toString('base64') };
});

// tools answered here (files, stop); everything else needs the renderer (job, camera, confirmations)
const MAIN_TOOLS = {
  async list_files({ folder }) {
    const dir = folder ? resolvePath(folder, false) : workspaceDir();
    const items = fs.readdirSync(dir, { withFileTypes: true }).slice(0, 300).map(d => {
      const st = fs.statSync(path.join(dir, d.name));
      return { name: d.name + (d.isDirectory() ? '/' : ''), kb: d.isDirectory() ? undefined : Math.round(st.size / 1024), modified: st.mtime.toISOString().slice(0, 16) };
    });
    return { data: { folder: dir, files: items } };
  },
  async read_text_file({ path: p }) {
    const full = resolvePath(p, false);
    if (!TEXT_EXT.includes(path.extname(full).toLowerCase())) return { error: 'Only text files: ' + TEXT_EXT.join(' ') };
    const buf = fs.readFileSync(full);
    const text = buf.subarray(0, 200 * 1024).toString('utf8');
    return { text: text + (buf.length > 200 * 1024 ? `\n…(cut, file is ${Math.round(buf.length / 1024)} KB)` : '') };
  },
  async save_text_file({ name, content }) {
    if (!name) return { error: 'Missing name' };
    if (!TEXT_EXT.includes(path.extname(name).toLowerCase())) return { error: 'Allowed extensions: ' + TEXT_EXT.join(' ') };
    const full = resolvePath(name, true);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, content ?? '');
    return { text: 'Saved ' + full };
  },
  async stop() { emergencyStop(); return { text: 'STOP sent: machine halted, laser off.' }; },
};

const pending = new Map();
let reqId = 0;
function askRenderer(tool, args, source) {
  return new Promise(resolve => {
    if (!win || win.isDestroyed()) return resolve({ error: 'LaserStudio window is closed' });
    const id = ++reqId;
    const timer = setTimeout(() => { pending.delete(id); resolve({ error: 'No answer from LaserStudio (timeout)' }); }, 15 * 60 * 1000);
    pending.set(id, r => { clearTimeout(timer); resolve(r); });
    win.webContents.send('mcp:request', { id, tool, args, source });
  });
}
ipcMain.on('mcp:response', (_e, { id, result }) => { const f = pending.get(id); if (f) { pending.delete(id); f(result || {}); } });

/** Single entry point for every tool call, from the built-in agent ('agent') or from MCP ('mcp'). */
async function execTool(name, args, source) {
  if (!AGENT_TOOLS.some(t => t.name === name)) return { error: `Unknown tool ${name}` };
  try {
    if (MAIN_TOOLS[name]) return await MAIN_TOOLS[name](args || {});
    return await askRenderer(name, args || {}, source);
  } catch (e) { return { error: e.message }; }
}

const mcp = createMcpServer({ exec: execTool, version: app.getVersion(), log: text => emit('grbl:console', { dir: 'in', text }) });
ipcMain.handle('mcp:configure', async (_e, { enabled, port, token }) => {
  const s = getStore().settings; s.mcp = { enabled, port, token }; saveData(store);
  if (!enabled) { mcp.stop(); return { ok: true, running: false }; }
  const r = await mcp.start({ port, token });
  return { ...r, running: mcp.running() };
});

// ---- built-in agent: one chat turn = a tool loop until the model answers
let agentAbort = null;
ipcMain.handle('ai:agent', async (_e, req) => {
  if (agentAbort) return { ok: false, error: 'The assistant is already working' };
  agentAbort = new AbortController();
  try {
    const r = await AI.agentChat(getStore(), req, {
      tools: AGENT_TOOLS,
      exec: (name, args) => execTool(name, args, 'agent'),
      onStep: step => emit('ai:step', step),
      signal: agentAbort.signal,
    });
    return { ok: true, text: r.text, actions: r.actions };
  } catch (e) {
    return { ok: false, error: agentAbort.signal.aborted ? 'Stopped' : e.message };
  } finally { agentAbort = null; }
});
ipcMain.handle('ai:cancel', () => { if (agentAbort) agentAbort.abort(); return true; });

// ---- updates: installed copies update themselves from GitHub Releases; the portable one only shows a link
const REPO = 'Sam1Felix/LaserStudio';
const isPortable = !!process.env.PORTABLE_EXECUTABLE_DIR;
let updateState = { state: 'idle' };
function setUpdate(s) {
  if (s.error) s.error = String(s.error).split('\n')[0].slice(0, 140);
  updateState = { ...s, current: app.getVersion(), portable: isPortable }; emit('update:state', updateState);
}
const newer = (a, b) => { const pa = a.split('.').map(Number), pb = b.split('.').map(Number); for (let i = 0; i < 3; i++) { if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) > (pb[i] || 0); } return false; };

async function checkUpdates(manual) {
  if (!app.isPackaged && !process.env.LS_UPDATE_TEST) { if (manual) setUpdate({ state: 'dev' }); return; }
  if (isPortable || !autoUpdater) {
    try {
      const r = await fetch(`https://api.github.com/repos/${REPO}/releases/latest`, { headers: { Accept: 'application/vnd.github+json' } });
      const j = await r.json();
      const v = String(j.tag_name || '').replace(/^v/, '');
      if (v && newer(v, app.getVersion())) setUpdate({ state: 'available-manual', version: v, url: j.html_url });
      else setUpdate({ state: 'none' });
    } catch (e) { setUpdate({ state: 'error', error: e.message }); }
    return;
  }
  try { await autoUpdater.checkForUpdates(); } catch (e) { setUpdate({ state: 'error', error: e.message }); }
}
function initUpdates() {
  if (autoUpdater && !isPortable) {
    autoUpdater.autoDownload = getStore().settings.autoUpdate !== false;
    autoUpdater.autoInstallOnAppQuit = true;
    autoUpdater.on('checking-for-update', () => setUpdate({ state: 'checking' }));
    autoUpdater.on('update-available', i => setUpdate({ state: autoUpdater.autoDownload ? 'downloading' : 'available', version: i.version, percent: 0 }));
    autoUpdater.on('update-not-available', () => setUpdate({ state: 'none' }));
    autoUpdater.on('download-progress', p => setUpdate({ state: 'downloading', version: updateState.version, percent: Math.round(p.percent) }));
    autoUpdater.on('update-downloaded', i => setUpdate({ state: 'ready', version: i.version }));
    autoUpdater.on('error', e => setUpdate({ state: 'error', error: e.message }));
  }
  if (getStore().settings.autoUpdate === false) return;
  setTimeout(() => checkUpdates(false), 8000);
  setInterval(() => checkUpdates(false), 4 * 60 * 60 * 1000);
}
ipcMain.handle('update:get', () => ({ ...updateState, current: app.getVersion(), portable: isPortable, enabled: getStore().settings.autoUpdate !== false }));
ipcMain.handle('update:check', () => checkUpdates(true));
ipcMain.handle('update:download', () => autoUpdater && autoUpdater.downloadUpdate());
ipcMain.handle('update:setEnabled', (_e, on) => {
  getStore().settings.autoUpdate = !!on; saveData(store);
  if (autoUpdater) autoUpdater.autoDownload = !!on;
  return true;
});
ipcMain.handle('update:install', () => {
  // never restart in the middle of a job
  if (grbl.job && !grbl.job.done) return { ok: false, error: 'job running' };
  if (!autoUpdater || updateState.state !== 'ready') return { ok: false, error: 'no update ready' };
  setImmediate(() => autoUpdater.quitAndInstall(false, true));
  return { ok: true };
});
ipcMain.handle('shell:external', (_e, url) => { if (/^https:\/\/github\.com\//.test(url)) shell.openExternal(url); });
ipcMain.handle('app:version', () => app.getVersion());

ipcMain.handle('serial:list', async () => (await SerialPort.list()).map(p => ({ path: p.path, name: p.friendlyName || p.manufacturer || '' })));
ipcMain.handle('serial:connect', (_e, p) => connect(p));
ipcMain.handle('serial:disconnect', () => disconnect());
ipcMain.handle('grbl:send', (_e, line) => grbl.port ? enqueue(String(line).trim()) : { ok: false, reply: 'not connected', lines: [] });
ipcMain.handle('grbl:realtime', (_e, b) => realtime(b));
ipcMain.handle('grbl:stop', () => emergencyStop());
ipcMain.handle('grbl:job', (_e, gcode) => startJob(gcode));
ipcMain.handle('grbl:settings', async () => {
  const r = await enqueue('$$');
  const out = {};
  for (const l of r.lines) { const m = l.match(/^\$(\d+)=([-\d.]+)/); if (m) out[m[1]] = Number(m[2]); }
  return out;
});
ipcMain.handle('file:saveGcode', async (_e, { name, text }) => {
  const r = await dialog.showSaveDialog(win, { defaultPath: name, filters: [{ name: 'G-code', extensions: ['nc', 'gcode'] }] });
  if (r.canceled) return null;
  fs.writeFileSync(r.filePath, text);
  return r.filePath;
});
ipcMain.handle('file:openGcode', async () => {
  const r = await dialog.showOpenDialog(win, { filters: [{ name: 'G-code', extensions: ['nc', 'gcode', 'gc', 'txt'] }] });
  if (r.canceled) return null;
  return { name: path.basename(r.filePaths[0]), text: fs.readFileSync(r.filePaths[0], 'utf8') };
});
ipcMain.handle('file:saveText', async (_e, { name, text, filters }) => {
  const r = await dialog.showSaveDialog(win, { defaultPath: name, filters });
  if (r.canceled) return null;
  fs.writeFileSync(r.filePath, text);
  return r.filePath;
});
ipcMain.handle('file:openText', async (_e, { filters } = {}) => {
  const r = await dialog.showOpenDialog(win, { filters });
  if (r.canceled) return null;
  return { name: path.basename(r.filePaths[0]), text: fs.readFileSync(r.filePaths[0], 'utf8') };
});
ipcMain.handle('photo:import', (_e, src) => {
  fs.mkdirSync(photoDir(), { recursive: true });
  const dest = path.join(photoDir(), `${Date.now()}${path.extname(src).toLowerCase()}`);
  fs.copyFileSync(src, dest);
  return dest;
});
ipcMain.handle('shell:open', (_e, p) => shell.openPath(p));
ipcMain.handle('data:folder', () => shell.openPath(app.getPath('userData')));

// ---------------------------------------------------------------- window
function createWindow() {
  win = new BrowserWindow({
    width: 1360, height: 860, minWidth: 1100, minHeight: 700,
    backgroundColor: '#0d0f14', title: 'LaserStudio', icon: path.join(__dirname, 'src', 'icon.png'),
    autoHideMenuBar: true,
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false },
  });
  win.loadFile(path.join(__dirname, 'src', 'index.html'));
  win.webContents.on('console-message', (_e, level, message) => { if (level >= 2) console.error('[renderer]', message); });
  // developer aid: LS_JS without LS_SHOT → run it once the page is loaded (demos)
  if (process.env.LS_JS && !process.env.LS_SHOT) win.webContents.once('did-finish-load', () => setTimeout(() => win.webContents.executeJavaScript(process.env.LS_JS).catch(() => {}), 1200));
  // developer aid: LS_SHOT=out.png [LS_TAB=materials] → screenshot and quit
  if (process.env.LS_SHOT) {
    win.webContents.once('did-finish-load', () => setTimeout(async () => {
      if (process.env.LS_TAB) await win.webContents.executeJavaScript(`document.querySelector('[data-tab=${process.env.LS_TAB}]').click()`);
      if (process.env.LS_JS) await win.webContents.executeJavaScript(process.env.LS_JS);
      setTimeout(async () => {
        const img = await win.capturePage();
        fs.writeFileSync(process.env.LS_SHOT, img.toPNG());
        app.quit();
      }, +process.env.LS_SHOT_DELAY || 900);
    }, 1200));
  }
}

app.whenReady().then(async () => {
  createWindow();
  const m = getStore().settings.mcp;
  if (m && m.enabled) await mcp.start({ port: m.port, token: m.token });
  initUpdates();
});
app.on('before-quit', () => { if (grbl.job && !grbl.job.done) emergencyStop(); });
app.on('window-all-closed', async () => { await disconnect(); app.quit(); });
