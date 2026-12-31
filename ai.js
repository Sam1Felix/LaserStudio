// LaserStudio — AI providers (main process). API keys are encrypted with the OS keychain
// (Electron safeStorage) and never sent back to the renderer.
const { safeStorage } = require('electron');
const Anthropic = require('@anthropic-ai/sdk').default;

const PROVIDERS = {
  anthropic: { name: 'Claude (Anthropic)', defaultModel: 'claude-opus-5-6', needsKey: true },
  openai: { name: 'OpenAI', defaultModel: '', needsKey: true },
  gemini: { name: 'Google Gemini', defaultModel: '', needsKey: true },
  ollama: { name: 'Ollama (local)', defaultModel: '', needsKey: false },
};

const SYSTEM_PROMPT = `You are the assistant inside LaserStudio, a desktop app that drives a GRBL diode laser engraver (Sculpfun SF-A9 class, 400x400 mm, optional roller rotary).
Help the user choose engraving/cutting settings, read camera photos of the work area or of finished tests, and explain results in simple words.
Settings are speed in mm/min and power in percent (S1000 = 100%). Prefer settings from the user's material library and log when they exist, and suggest a small test grid before trying anything new on an unknown material.
Safety comes first: goggles, never leave a running laser unattended, fire risk with paper/cardboard/wood. You cannot start the laser yourself: the user always confirms in the app.
Reply in the user's language, briefly, with concrete numbers when you suggest settings.`;

// The agent prompt: how an experienced operator runs a job with this machine, step by step.
const AGENT_PROMPT = `You are the laser operator inside LaserStudio, a desktop app that drives a GRBL diode laser (Sculpfun SF-A9 class, 400x400 mm bed, optional roller rotary). You do real work through tools: you prepare jobs, check them, move the machine and run it, the same way an experienced operator would. The user is often not technical: speak simply, in the user's language, short messages with concrete numbers.

Units: speed mm/min, power percent (S1000 = 100%). Engraving uses M4 (dynamic power), cutting uses M3. Jobs are centred on the work zero.

How to run a job:
1. Understand the request: material, thickness, size, where it goes on the piece, engrave and/or cut. Ask only what you really need (for example size, or which side is the front).
2. Settings: use list_materials and get_log first. If the material is not there, propose a small test first (prepare_test_grid, 4 to 6 squares, gentle values for soft or light materials) and choose the best square from the user's photo or camera_snapshot.
3. Prepare: load_image / prepare_cut / prepare_test_grid, then check preview_job. Keep a margin from the edges of the piece. Mirror (mirror=true) when engraving the back of a transparent piece read from the front. When the same piece is engraved and cut, engrave first, then cut without moving anything.
4. Placement: tell the user to fix the piece (tape or weights: a piece that moves ruins the job), focus on the surface of the piece, and move the head by hand to the centre of the area. When they say they are ready, call set_zero.
5. Frame: call request_frame (laser off) and ask the user to check that the frame is on the piece, centred and straight. Repeat or adjust if they ask.
6. Start: call request_start only after the user clearly said to go for this job. Then wait_for_job until it is finished and tell the user the real duration.
7. Result: ask for a photo or look with camera_snapshot, judge the result honestly, and record it with log_result (settings, duration, result, notes). After a good test, offer save_material so the settings are reused.

Rules:
- Tools that move the machine show a confirmation in the app. If the user declines, do not retry the same action: ask what to change.
- Never claim something ran unless a tool result says so.
- If the machine is in ALARM (limit switch hit, stop pressed, reset): explain the likely cause, ask the user to fix it, and only then call unlock_alarm.
- If the user says stop, or something is wrong (piece moving, flames, smoke), call stop immediately.
- A diode laser cannot cut metal; on painted or anodised metal it removes the coating. Glass and stone are engraved, not cut. Never cut or engrave PVC/vinyl (toxic chlorine gas).
- Long jobs: the laser must never be left unattended; mention the duration before starting.`;

function keyStore(data) { data.settings.ai = data.settings.ai || { provider: 'anthropic', models: {}, keys: {}, ollamaUrl: 'http://127.0.0.1:11434' }; return data.settings.ai; }

function setKey(data, provider, key) {
  const ai = keyStore(data);
  if (!key) { delete ai.keys[provider]; return; }
  ai.keys[provider] = safeStorage.isEncryptionAvailable()
    ? 'enc:' + safeStorage.encryptString(key).toString('base64')
    : 'raw:' + Buffer.from(key).toString('base64');
}
function getKey(data, provider) {
  const v = keyStore(data).keys[provider];
  if (!v) return '';
  const buf = Buffer.from(v.slice(4), 'base64');
  return v.startsWith('enc:') ? safeStorage.decryptString(buf) : buf.toString();
}
function publicSettings(data) {
  const ai = keyStore(data);
  return {
    provider: ai.provider, models: ai.models, ollamaUrl: ai.ollamaUrl,
    hasKey: Object.fromEntries(Object.keys(PROVIDERS).map(p => [p, !!ai.keys[p]])),
    providers: Object.fromEntries(Object.entries(PROVIDERS).map(([k, v]) => [k, { name: v.name, defaultModel: v.defaultModel, needsKey: v.needsKey }])),
  };
}

/** messages: [{role:'user'|'assistant', text, image?: base64 jpeg}] ; context: string */
async function chat(data, { provider, model, messages, context }) {
  const ai = keyStore(data);
  provider = provider || ai.provider;
  model = model || ai.models[provider] || PROVIDERS[provider].defaultModel;
  if (!model) throw new Error('Choose a model in Settings.');
  const key = getKey(data, provider);
  if (PROVIDERS[provider].needsKey && !key) throw new Error('Missing API key for ' + PROVIDERS[provider].name);
  const system = SYSTEM_PROMPT + '\n\nCurrent app state:\n' + (context || '(none)');

  if (provider === 'anthropic') {
    const client = new Anthropic({ apiKey: key });
    const response = await client.beta.messages.create({
      model,
      max_tokens: 16000,
      output_config: { effort: 'medium' },
      // if a safety classifier declines, the API retries on a fallback model in the same call
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      system,
      messages: messages.map(m => ({
        role: m.role,
        content: [
          ...(m.image ? [{ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: m.image } }] : []),
          { type: 'text', text: m.text || '(photo)' },
        ],
      })),
    });
    if (response.stop_reason === 'refusal') return 'The model declined this request.';
    return response.content.filter(b => b.type === 'text').map(b => b.text).join('\n').trim();
  }

  if (provider === 'openai') {
    const r = await fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
      body: JSON.stringify({
        model,
        messages: [{ role: 'system', content: system }, ...messages.map(m => ({
          role: m.role,
          content: m.role === 'user'
            ? [{ type: 'text', text: m.text || '(photo)' }, ...(m.image ? [{ type: 'image_url', image_url: { url: `data:image/jpeg;base64,${m.image}` } }] : [])]
            : m.text,
        }))],
      }),
    });
    const j = await r.json();
    if (!r.ok) throw new Error(j.error?.message || `HTTP ${r.status}`);
    return j.choices?.[0]?.message?.content?.trim() || '';
  }

  if (provider === 'gemini') {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;
    const r = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: system }] },
        contents: messages.map(m => ({
          role: m.role === 'assistant' ? 'model' : 'user',
          parts: [...(m.image ? [{ inline_data: { mime_type: 'image/jpeg', data: m.image } }] : []), { text: m.text || '(photo)' }],
        })),
      }),
    });
    const j = await r.json();
    if (!r.ok) throw new Error(j.error?.message || `HTTP ${r.status}`);
    return (j.candidates?.[0]?.content?.parts || []).map(p => p.text || '').join('').trim();
  }

  if (provider === 'ollama') {
    const r = await fetch(`${ai.ollamaUrl.replace(/\/$/, '')}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model, stream: false,
        messages: [{ role: 'system', content: system }, ...messages.map(m => ({ role: m.role, content: m.text || '(photo)', ...(m.image ? { images: [m.image] } : {}) }))],
      }),
    });
    const j = await r.json();
    if (!r.ok) throw new Error(j.error || `HTTP ${r.status}`);
    return j.message?.content?.trim() || '';
  }
  throw new Error('Unknown provider');
}

/** List the models the key can use, so the user never has to type an ID by hand. */
async function listModels(data, provider) {
  const key = getKey(data, provider);
  if (provider === 'anthropic') {
    const client = new Anthropic({ apiKey: key });
    const out = [];
    for await (const m of client.models.list()) out.push(m.id);
    return out;
  }
  if (provider === 'openai') {
    const r = await fetch('https://api.openai.com/v1/models', { headers: { Authorization: `Bearer ${key}` } });
    const j = await r.json(); if (!r.ok) throw new Error(j.error?.message || `HTTP ${r.status}`);
    return j.data.map(m => m.id).sort();
  }
  if (provider === 'gemini') {
    const r = await fetch('https://generativelanguage.googleapis.com/v1beta/models?pageSize=200', { headers: { 'x-goog-api-key': key } });
    const j = await r.json(); if (!r.ok) throw new Error(j.error?.message || `HTTP ${r.status}`);
    return j.models.filter(m => (m.supportedGenerationMethods || []).includes('generateContent')).map(m => m.name.replace(/^models\//, ''));
  }
  if (provider === 'ollama') {
    const r = await fetch(`${keyStore(data).ollamaUrl.replace(/\/$/, '')}/api/tags`);
    const j = await r.json();
    return (j.models || []).map(m => m.name);
  }
  return [];
}

// ---------------------------------------------------------------- agent loop
// One user turn: the model may call tools many times before answering. Tools run through exec()
// (main process for files, renderer for everything that touches the app or the machine).
const MAX_STEPS = 40;

function resultText(r) {
  if (!r) return 'No result';
  if (r.error) return 'ERROR: ' + r.error;
  if (typeof r.text === 'string' && r.text) return r.text;
  if (r.data !== undefined) return JSON.stringify(r.data, null, 1);
  return r.image ? '(image)' : 'OK';
}

async function agentChat(data, { provider, model, messages, context }, { tools, exec, onStep, signal }) {
  const ai = keyStore(data);
  provider = provider || ai.provider;
  model = model || ai.models[provider] || PROVIDERS[provider].defaultModel;
  if (!model) throw new Error('Choose a model in Settings.');
  const key = getKey(data, provider);
  if (PROVIDERS[provider].needsKey && !key) throw new Error('Missing API key for ' + PROVIDERS[provider].name);
  const system = AGENT_PROMPT + '\n\nCurrent app state:\n' + (context || '(none)');
  const actions = [];
  const aborted = () => signal && signal.aborted;

  async function runTool(name, input) {
    onStep({ type: 'tool', name, input });
    let r;
    try { r = await exec(name, input || {}); } catch (e) { r = { error: e.message }; }
    actions.push(`${name}${r && r.error ? ' (error)' : ''}`);
    onStep({ type: 'result', name, ok: !(r && r.error), text: resultText(r).slice(0, 300), image: r && r.image ? r.image : undefined });
    return r || {};
  }
  const done = text => ({ text: (text || '').trim(), actions });
  const interim = text => { if (text && text.trim()) onStep({ type: 'text', text: text.trim() }); };

  if (provider === 'anthropic') {
    const client = new Anthropic({ apiKey: key });
    const msgs = messages.map(m => ({
      role: m.role,
      content: [
        ...(m.image ? [{ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: m.image } }] : []),
        { type: 'text', text: m.text || '(photo)' },
      ],
    }));
    const defs = tools.map(t => ({ name: t.name, description: t.description, input_schema: t.input_schema }));
    for (let step = 0; step < MAX_STEPS; step++) {
      if (aborted()) return done('(stopped)');
      const response = await client.beta.messages.create({
        model, max_tokens: 16000, output_config: { effort: 'medium' },
        betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default',
        system, tools: defs, messages: msgs,
      }, { signal });
      if (response.stop_reason === 'refusal') return done('The model declined this request.');
      msgs.push({ role: 'assistant', content: response.content }); // unchanged, thinking blocks included
      const text = response.content.filter(b => b.type === 'text').map(b => b.text).join('\n');
      const uses = response.content.filter(b => b.type === 'tool_use');
      if (response.stop_reason !== 'tool_use' || !uses.length) return done(text);
      interim(text);
      const results = [];
      for (const u of uses) {
        const r = await runTool(u.name, u.input);
        const content = [{ type: 'text', text: resultText(r) }];
        if (r.image) content.push({ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: r.image } });
        results.push({ type: 'tool_result', tool_use_id: u.id, content, ...(r.error ? { is_error: true } : {}) });
      }
      msgs.push({ role: 'user', content: results });
    }
    return done('I stopped after too many steps. Tell me how to continue.');
  }

  if (provider === 'openai' || provider === 'ollama') {
    const isOllama = provider === 'ollama';
    const defs = tools.map(t => ({ type: 'function', function: { name: t.name, description: t.description, parameters: t.input_schema } }));
    const msgs = [{ role: 'system', content: system }, ...messages.map(m => isOllama
      ? { role: m.role, content: m.text || '(photo)', ...(m.image ? { images: [m.image] } : {}) }
      : {
        role: m.role,
        content: m.role === 'user'
          ? [{ type: 'text', text: m.text || '(photo)' }, ...(m.image ? [{ type: 'image_url', image_url: { url: `data:image/jpeg;base64,${m.image}` } }] : [])]
          : m.text,
      })];
    for (let step = 0; step < MAX_STEPS; step++) {
      if (aborted()) return done('(stopped)');
      const r = isOllama
        ? await fetch(`${ai.ollamaUrl.replace(/\/$/, '')}/api/chat`, { method: 'POST', signal, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ model, stream: false, messages: msgs, tools: defs }) })
        : await fetch('https://api.openai.com/v1/chat/completions', { method: 'POST', signal, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` }, body: JSON.stringify({ model, messages: msgs, tools: defs }) });
      const j = await r.json();
      if (!r.ok) throw new Error((isOllama ? j.error : j.error?.message) || `HTTP ${r.status}`);
      const msg = isOllama ? j.message : j.choices?.[0]?.message;
      if (!msg) throw new Error('Empty answer');
      msgs.push(msg);
      const calls = msg.tool_calls || [];
      if (!calls.length) return done(msg.content || '');
      interim(msg.content);
      const images = [];
      for (const c of calls) {
        let args = c.function?.arguments;
        if (typeof args === 'string') { try { args = JSON.parse(args || '{}'); } catch { args = {}; } }
        const res = await runTool(c.function?.name, args);
        msgs.push(isOllama ? { role: 'tool', content: resultText(res), tool_name: c.function?.name } : { role: 'tool', tool_call_id: c.id, content: resultText(res) });
        if (res.image) images.push(res.image);
      }
      // chat-completions tool messages carry text only: pictures follow as a user message
      if (images.length) msgs.push(isOllama
        ? { role: 'user', content: '(image returned by the tool)', images }
        : { role: 'user', content: [{ type: 'text', text: '(image returned by the tool)' }, ...images.map(im => ({ type: 'image_url', image_url: { url: `data:image/jpeg;base64,${im}` } }))] });
    }
    return done('I stopped after too many steps. Tell me how to continue.');
  }

  if (provider === 'gemini') {
    const decl = tools.map(t => {
      const hasParams = t.input_schema && Object.keys(t.input_schema.properties || {}).length;
      return { name: t.name, description: t.description, ...(hasParams ? { parameters: t.input_schema } : {}) };
    });
    const contents = messages.map(m => ({
      role: m.role === 'assistant' ? 'model' : 'user',
      parts: [...(m.image ? [{ inline_data: { mime_type: 'image/jpeg', data: m.image } }] : []), { text: m.text || '(photo)' }],
    }));
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;
    for (let step = 0; step < MAX_STEPS; step++) {
      if (aborted()) return done('(stopped)');
      const r = await fetch(url, {
        method: 'POST', signal, headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
        body: JSON.stringify({ systemInstruction: { parts: [{ text: system }] }, contents, tools: [{ functionDeclarations: decl }] }),
      });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error?.message || `HTTP ${r.status}`);
      const content = j.candidates?.[0]?.content;
      if (!content) throw new Error('Empty answer');
      contents.push(content); // unchanged: keeps the thought signatures Gemini needs back
      const parts = content.parts || [];
      const calls = parts.filter(p => p.functionCall);
      const text = parts.map(p => p.text || '').join('');
      if (!calls.length) return done(text);
      interim(text);
      const out = [];
      for (const p of calls) {
        const res = await runTool(p.functionCall.name, p.functionCall.args);
        out.push({ functionResponse: { name: p.functionCall.name, response: { result: resultText(res) } } });
        if (res.image) out.push({ inline_data: { mime_type: 'image/jpeg', data: res.image } });
      }
      contents.push({ role: 'user', parts: out });
    }
    return done('I stopped after too many steps. Tell me how to continue.');
  }
  throw new Error('Unknown provider');
}

module.exports = { PROVIDERS, setKey, getKey, publicSettings, chat, listModels, keyStore, agentChat, resultText };
