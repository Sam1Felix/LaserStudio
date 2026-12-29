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

module.exports = { PROVIDERS, setKey, getKey, publicSettings, chat, listModels, keyStore };
