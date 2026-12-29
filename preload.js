const { contextBridge, ipcRenderer, webUtils } = require('electron');

const on = ch => cb => { const f = (_e, p) => cb(p); ipcRenderer.on(ch, f); return () => ipcRenderer.removeListener(ch, f); };

contextBridge.exposeInMainWorld('api', {
  loadData: () => ipcRenderer.invoke('data:load'),
  saveData: d => ipcRenderer.invoke('data:save', d),
  openDataFolder: () => ipcRenderer.invoke('data:folder'),
  listPorts: () => ipcRenderer.invoke('serial:list'),
  connect: p => ipcRenderer.invoke('serial:connect', p),
  disconnect: () => ipcRenderer.invoke('serial:disconnect'),
  send: line => ipcRenderer.invoke('grbl:send', line),
  realtime: b => ipcRenderer.invoke('grbl:realtime', b),
  stop: () => ipcRenderer.invoke('grbl:stop'),
  runJob: g => ipcRenderer.invoke('grbl:job', g),
  readSettings: () => ipcRenderer.invoke('grbl:settings'),
  saveGcode: (name, text) => ipcRenderer.invoke('file:saveGcode', { name, text }),
  openGcode: () => ipcRenderer.invoke('file:openGcode'),
  importPhoto: file => ipcRenderer.invoke('photo:import', webUtils.getPathForFile(file)),
  openPath: p => ipcRenderer.invoke('shell:open', p),
  aiSettings: () => ipcRenderer.invoke('ai:settings'),
  aiConfigure: c => ipcRenderer.invoke('ai:configure', c),
  aiSetKey: (provider, key) => ipcRenderer.invoke('ai:setKey', { provider, key }),
  aiChat: req => ipcRenderer.invoke('ai:chat', req),
  aiModels: provider => ipcRenderer.invoke('ai:models', provider),
  mcpConfigure: c => ipcRenderer.invoke('mcp:configure', c),
  onMcpRequest: on('mcp:request'),
  mcpRespond: (id, result) => ipcRenderer.send('mcp:response', { id, result }),
  onStatus: on('grbl:status'),
  onConsole: on('grbl:console'),
  onJob: on('grbl:job'),
  onConnection: on('grbl:connection'),
});
