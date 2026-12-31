// LaserStudio — local MCP server (Streamable HTTP transport, JSON responses).
// Lets an AI assistant (Claude Code, Claude Desktop, any MCP client) see the camera and the
// machine state, prepare jobs and run them. Anything that moves the machine or fires the laser is NOT executed directly:
// the request is shown in the app and the user must confirm it there.
const http = require('http');
const crypto = require('crypto');

const { AGENT_TOOLS } = require('./src/tools-schema.js');
// same tools as the built-in agent; MCP calls them inputSchema
const TOOLS = AGENT_TOOLS.map(t => ({ name: t.name, description: t.description + (t.kind === 'machine' && t.name !== 'stop' ? ' (The user confirms in LaserStudio.)' : ''), inputSchema: t.input_schema }));

function createMcpServer({ exec, version, log }) {
  let server = null, token = '', port = 0;

  async function callTool(name, args) {
    if (!TOOLS.some(t => t.name === name)) throw Object.assign(new Error(`Unknown tool ${name}`), { code: -32602 });
    const r = await exec(name, args || {}, 'mcp');
    if (r.error) return { isError: true, content: [{ type: 'text', text: r.error }] };
    const text = r.text || (r.data !== undefined ? JSON.stringify(r.data, null, 2) : 'OK');
    if (r.image) return [{ type: 'image', data: r.image, mimeType: 'image/jpeg' }, { type: 'text', text }];
    return [{ type: 'text', text }];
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
            serverInfo: { name: 'laserstudio', version },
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
