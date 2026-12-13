/**
 * Real AI provider discovery for PILUSZERO (main process, plain Node http).
 *
 * Looks for model servers running on this computer — 9Router, Ollama, LM Studio — and
 * reports what is really there: reachable or not, the real model list with capabilities,
 * and whether the server demands an API key. Nothing here is guessed: every field comes
 * from the server's own answer.
 *
 * "No answer in time" is never reported as "not running". Every entry says what was seen:
 *   state 'ok'    the server gave its model list
 *   state 'off'   nothing accepts a connection on that port
 *   state 'busy'  the port accepts connections, but no answer came in time (slow or stuck)
 *   state 'http'  something answered, but not with a model list (an error, or another program)
 * (Seen while releasing v1.3.0: 9Router needed more than 9 s for its list and was called "not running".)
 *
 * The key check costs no tokens: it sends a chat request for a model id that cannot exist.
 * A server that wants a key rejects it with 401/403 before looking at the model; a server
 * that accepted the key answers "model not found" (400/404/422).
 */
const http = require('http');
const https = require('https');

const DEFAULT_TARGETS = [
  { id: '9router', name: '9Router', base: 'http://127.0.0.1:20128/v1', list: '/models', kind: 'openai', timeoutMs: 9000 },
  { id: 'ollama', name: 'Ollama', base: 'http://127.0.0.1:11434/v1', list: '/api/tags', kind: 'ollama', timeoutMs: 2500 },
  { id: 'lmstudio', name: 'LM Studio', base: 'http://127.0.0.1:1234/v1', list: '/models', kind: 'openai', timeoutMs: 2500 }
];
const PROBE_MODEL = 'pz-key-probe-model-that-does-not-exist';
const MAX_BODY = 8 * 1024 * 1024;
// How long a server that accepts connections but stays silent is waited for, when no other server answered. 9Router asks
// its providers for their models one after another, up to 5 s each, on every request for the list: two slow providers are
// enough to pass the 9 s of the first look.
const PATIENCE_MS = 45000;
const seconds = (ms) => Math.round(ms / 1000);

function request(url, { method = 'GET', headers = {}, body = null, timeoutMs = 4000 } = {}) {
  return new Promise((resolve) => {
    let u;
    try { u = new URL(url); } catch (e) { resolve({ ok: false, status: 0, error: 'URL tidak valid: ' + url }); return; }
    const lib = u.protocol === 'https:' ? https : http;
    const t0 = Date.now();
    let open = false; // the port accepted the connection: a program is listening there
    let late = false;
    // agent false = a connection of its own. A kept-alive one may be closed by the server just as it is used again
    // ("socket hang up", Node docs: request.reusedSocket), which would look like a server that refuses to answer.
    const req = lib.request(u, { method, agent: false, headers: { Accept: 'application/json', ...headers }, timeout: timeoutMs }, (res) => {
      const chunks = [];
      let size = 0;
      res.on('data', (c) => { size += c.length; if (size <= MAX_BODY) chunks.push(c); });
      res.on('end', () => resolve({ ok: res.statusCode >= 200 && res.statusCode < 300, open: true, status: res.statusCode, ms: Date.now() - t0, text: Buffer.concat(chunks).toString('utf8') }));
      res.on('error', () => resolve({ ok: false, open: true, status: 0, ms: Date.now() - t0, error: late ? `belum selesai menjawab dalam ${seconds(timeoutMs)} detik` : 'koneksi terputus sebelum jawabannya lengkap' }));
    });
    req.on('socket', (s) => { if (s.connecting) s.once('connect', () => { open = true; }); else open = true; });
    req.on('timeout', () => { late = true; req.destroy(new Error('timeout')); });
    req.on('error', (e) => resolve({ ok: false, open, status: 0, ms: Date.now() - t0,
      error: late && open ? `belum menjawab dalam ${seconds(timeoutMs)} detik`
        : open ? 'memutus koneksi tanpa menjawab'
        : e.code === 'ECONNREFUSED' ? 'tidak berjalan (koneksi ditolak)' : late ? 'tidak berjalan (port tidak menjawab)' : e.message }));
    if (body) req.write(typeof body === 'string' ? body : JSON.stringify(body));
    req.end();
  });
}

const parseJson = (text) => { try { return JSON.parse(text); } catch (_) { return null; } };

/** Normalises one model entry from /v1/models (OpenAI, 9Router, LM Studio) or /api/tags (Ollama). */
function normaliseModel(item, kind) {
  if (!item) return null;
  if (kind === 'ollama') {
    const id = item.model || item.name;
    if (!id) return null;
    const d = item.details || {};
    return { id, owner: 'ollama', ctx: 0, vision: /llava|vision|vl\b|-vl|bakllava|moondream|gemma3/i.test(id), tools: null, reasoning: /r1|think|qwq|reason/i.test(id), embedding: /embed/i.test(id), sizeGb: item.size ? Math.round(item.size / 1e8) / 10 : 0, params: d.parameter_size || '', quant: d.quantization_level || '' };
  }
  const id = item.id || item.name;
  if (!id) return null;
  const c = item.capabilities || {};
  return {
    id,
    owner: item.owned_by || '',
    ctx: Number(item.context_length || c.contextWindow || item.max_context_length || 0) || 0,
    vision: c.vision === true || /vision|-vl\b|vl-|llava/i.test(id),
    tools: typeof c.tools === 'boolean' ? c.tools : null,
    reasoning: c.reasoning === true || /r1\b|reason|think/i.test(id),
    audio: c.audioInput === true,
    embedding: /embed/i.test(id) || item.type === 'embeddings',
    maxOutput: Number(item.max_completion_tokens || 0) || 0
  };
}

async function keyCheck(base, key, timeoutMs = 30000) {
  const headers = { 'Content-Type': 'application/json' };
  if (key) headers.Authorization = 'Bearer ' + key;
  const r = await request(base.replace(/\/+$/, '') + '/chat/completions', {
    method: 'POST', headers, timeoutMs,
    body: { model: PROBE_MODEL, messages: [{ role: 'user', content: 'ping' }], max_tokens: 1, stream: false }
  });
  if (!r.status) return { reachable: false, keyAccepted: null, error: r.error };
  const j = parseJson(r.text || '') || {};
  const msg = (j.error && (j.error.message || j.error)) || j.message || '';
  if (r.status === 401 || r.status === 403) return { reachable: true, keyAccepted: false, status: r.status, message: String(msg).slice(0, 160) };
  return { reachable: true, keyAccepted: true, status: r.status, message: String(msg).slice(0, 160) };
}

/** @param {number} [patience] wait this long for every answer instead of the target's own, short limit */
async function probeTarget(t, keys, patience) {
  const base = t.base.replace(/\/+$/, '');
  const listUrl = t.kind === 'ollama' ? base.replace(/\/v1$/, '') + t.list : base + t.list;
  const out = { id: t.id, name: t.name, baseUrl: base, ok: false, state: 'off', status: 0, ms: 0, models: [], total: 0, needsKey: null, keyAccepted: null, error: '' };
  const key = (keys && keys[t.id]) || '';
  const headers = key ? { Authorization: 'Bearer ' + key } : {};
  const r = await request(listUrl, { headers, timeoutMs: patience || t.timeoutMs || 4000 });
  out.ms = r.ms || 0;
  out.status = r.status;
  if (!r.ok) {
    out.state = r.status ? 'http' : r.open ? 'busy' : 'off';
    out.error = r.status === 401 || r.status === 403 ? (key ? 'menolak API key yang tersimpan' : 'meminta API key untuk daftar modelnya')
      : r.status ? `menjawab HTTP ${r.status}, bukan daftar model` : r.error;
    return out;
  }
  const j = parseJson(r.text || '');
  // Any web server answers 200 on an unknown path if it wants to: without a list it is not a model server.
  if (!j || typeof j !== 'object' || !('data' in j || 'models' in j)) {
    out.state = 'http';
    out.error = 'portnya dipakai program lain (jawabannya bukan daftar model)';
    return out;
  }
  const arr = Array.isArray(j.data) ? j.data : Array.isArray(j.models) ? j.models : [];
  out.ok = true;
  out.state = 'ok';
  out.models = arr.map((m) => normaliseModel(m, t.kind)).filter(Boolean);
  out.total = out.models.length;
  // Auth: Ollama never asks for a key; 9Router, LM Studio (server auth option) and other
  // OpenAI-compatible routers may, so they are asked with the zero-token probe.
  if (t.id === 'ollama') { out.needsKey = false; out.keyAccepted = true; return out; }
  const anon = await keyCheck(base, '', patience || 6000);
  out.needsKey = anon.reachable ? anon.keyAccepted === false : null;
  // null = not answered in time: neither accepted nor rejected.
  if (out.needsKey && key) out.keyAccepted = (await keyCheck(base, key, patience || 6000)).keyAccepted;
  else out.keyAccepted = out.needsKey === false ? true : (out.needsKey ? false : null);
  return out;
}

/**
 * @param {{ targets?: Array, keys?: Record<string,string>, only?: string[], patience?: number }} [opts]
 *   only: ask just these servers; patience: wait this many ms for each answer
 * @returns {Promise<Array>} one entry per target, in target order
 */
async function detectProviders(opts = {}) {
  const all = Array.isArray(opts.targets) && opts.targets.length ? opts.targets : DEFAULT_TARGETS;
  const targets = Array.isArray(opts.only) ? all.filter((t) => opts.only.includes(t.id)) : all;
  return Promise.all(targets.map((t) => probeTarget(t, opts.keys || {}, opts.patience).catch((e) => ({ id: t.id, name: t.name, baseUrl: t.base, ok: false, state: 'off', status: 0, models: [], total: 0, needsKey: null, keyAccepted: null, error: e.message }))));
}

/** E2E hook: PILUZERO_DETECT_TARGETS='9router=http://127.0.0.1:5555/v1;ollama=off' */
function targetsFromEnv(spec) {
  if (!spec) return null;
  const map = {};
  String(spec).split(';').forEach((p) => { const [k, v] = p.split('='); if (k && v) map[k.trim()] = v.trim(); });
  // Only the targets named in the spec are probed, so a test never sees servers of the host machine.
  return DEFAULT_TARGETS.filter((t) => map[t.id] && map[t.id] !== 'off').map((t) => ({ ...t, base: map[t.id], timeoutMs: 3000 }));
}

module.exports = { detectProviders, keyCheck, normaliseModel, targetsFromEnv, DEFAULT_TARGETS, PROBE_MODEL, PATIENCE_MS };
