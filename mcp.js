// LaserStudio — local MCP server (Streamable HTTP transport, JSON responses).
// Lets an AI assistant (Claude Code, Claude Desktop, any MCP client) see the camera and the
// machine state. Anything that moves the machine or fires the laser is NOT executed directly:
// the request is shown in the app and the user must confirm it there.
const http = require('http');
const crypto = require('crypto');

const TOOLS = [
  { name: 'get_status', description: 'Machine connection, state (Idle/Run/Alarm…), work position, active profile (flatbed or rotary) and current job summary.', inputSchema: { type: 'object', properties: {} } },
  { name: 'camera_snapshot', description: 'Take a photo with the camera configured in LaserStudio (work area or finished piece). Returns a JPEG image.', inputSchema: { type: 'object', properties: {} } },
  { name: 'list_materials', description: 'Material library: proven speed/power/passes per material and operation, with notes.', inputSchema: { type: 'object', properties: {} } },
  { name: 'get_log', description: 'Recent jobs and tests with settings, result rating and notes.', inputSchema: { type: 'object', properties: { limit: { type: 'number', description: 'Max entries (default 10)' } } } },
  { name: 'set_job_settings', description: 'Fill the Job tab fields (does not move or fire anything). Any field may be omitted.', inputSchema: { type: 'object', properties: { material_id: { type: 'string' }, speed: { type: 'number', description: 'mm/min' }, power: { type: 'number', description: 'percent 0-100' }, passes: { type: 'number' }, width_mm: { type: 'number' }, height_mm: { type: 'number' } } } },
  { name: 'request_frame', description: 'Ask the user to run the laser-OFF frame around the current job. The user must confirm in the app.', inputSchema: { type: 'object', properties: {} } },
  { name: 'request_start', description: 'Ask the user to start the current job (laser ON). The app shows its safety checklist; nothing happens unless the user confirms.', inputSchema: { type: 'object', properties: {} } },
  { name: 'stop', description: 'Emergency stop: feed hold, soft reset, laser off. Always allowed.', inputSchema: { type: 'object', properties: {} } },
];

function createMcpServer({ askRenderer, emergencyStop, log }) {
  let server = null, token = '', port = 0;

  async function callTool(name, args) {
    if (name === 'stop') { emergencyStop(); return [{ type: 'text', text: 'STOP sent: machine halted, laser off.' }]; }
    if (!TOOLS.some(t => t.name === name)) throw Object.assign(new Error(`Unknown tool ${name}`), { code: -32602 });
    const r = await askRenderer(name, args || {});
    if (r.error) return { isError: true, content: [{ type: 'text', text: r.error }] };
    if (r.image) return [{ type: 'image', data: r.image, mimeType: 'image/jpeg' }, ...(r.text ? [{ type: 'text', text: r.text }] : [])];
    return [{ type: 'text', text: typeof r.text === 'string' ? r.text : JSON.stringify(r.data, null, 2) }];
  }

  async function handle(msg) {
    const { id, method, params } = msg;
    const ok = result => ({ jsonrpc: '2.0', id, result });
    const fail = (code, message) => ({ jsonrpc: '2.0', id, error: { code, message } });
    try {
      switch (method) {
        case 'initialize':
          return ok({
            protocolVersion: params?.protocolVersion || '2025-06-18',
            capabilities: { tools: {} },
            serverInfo: { name: 'laserstudio', version: '1.1.0' },
            instructions: 'Tools for a GRBL laser engraver driven by LaserStudio. Moving or firing always needs the user to confirm in the app; never claim a job ran unless the tool result says so.',
          });
        case 'ping': return ok({});
        case 'tools/list': return ok({ tools: TOOLS });
        case 'tools/call': {
          log(`MCP → ${params?.name}`);
          const res = await callTool(params?.name, params?.arguments);
          return ok(Array.isArray(res) ? { content: res } : res);
        }
        default:
          if (id === undefined) return null; // notification (e.g. notifications/initialized)
          return fail(-32601, `Method not found: ${method}`);
      }
    } catch (e) {
      return fail(e.code || -32603, e.message);
    }
  }

  function start(opts) {
    stop();
    port = opts.port || 8787; token = opts.token || '';
    server = http.createServer(async (req, res) => {
      const url = new URL(req.url, 'http://x');
      // only local callers; a browser page must not be able to drive the laser
      if (req.headers.origin && !/^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(req.headers.origin)) { res.writeHead(403).end(); return; }
      if (url.pathname !== '/mcp') { res.writeHead(404).end(); return; }
      if (token && req.headers.authorization !== `Bearer ${token}`) { res.writeHead(401).end(); return; }
      if (req.method === 'GET' || req.method === 'DELETE') { res.writeHead(405, { Allow: 'POST' }).end(); return; }
      if (req.method !== 'POST') { res.writeHead(405).end(); return; }
      let body = '';
      req.on('data', c => { body += c; if (body.length > 1e6) req.destroy(); });
      req.on('end', async () => {
        let msg;
        try { msg = JSON.parse(body); } catch { res.writeHead(400).end(); return; }
        const batch = Array.isArray(msg);
        const out = (await Promise.all((batch ? msg : [msg]).map(handle))).filter(Boolean);
        if (!out.length) { res.writeHead(202).end(); return; }
        res.writeHead(200, { 'Content-Type': 'application/json', 'Mcp-Session-Id': sessionId });
        res.end(JSON.stringify(batch ? out : out[0]));
      });
    });
    const sessionId = crypto.randomUUID();
    return new Promise(resolve => {
      server.once('error', e => { server = null; resolve({ ok: false, error: e.message }); });
      server.listen(port, '127.0.0.1', () => resolve({ ok: true, url: `http://127.0.0.1:${port}/mcp` }));
    });
  }

  function stop() { if (server) { server.close(); server = null; } }
  return { start, stop, running: () => !!server };
}

module.exports = { createMcpServer, TOOLS };
