/**
 * PILUSZERO — real AI connection layer (desktop).
 *
 * There is no simulator: every answer comes from a real model, or the studio says plainly that
 * no model is connected and helps the user connect one.
 *   - auto-detects model servers on this computer (9Router / Ollama / LM Studio, main process)
 *   - syncs the real model list (with capabilities) and verifies the chosen model with a tiny
 *     real request before calling it "connected"
 *   - one completion entry point (HTTP providers or the in-browser WebGPU engine)
 *   - real Mission Orchestrator (4 chained model phases + automatic syntax checks + QA verdict)
 *   - real /delegate (parallel sub-agent model calls) and a real cron scheduler
 *   - migrates state from older builds (demo model ids, "simulator" provider, sample endpoints)
 */
(function () {
  'use strict';
  if (typeof state === 'undefined') return;
  const D = window.piluzeroDesktop || null;
  const LOCAL_IDS = ['9router', 'ollama', 'lmstudio'];
  const LOCAL_INFO = {
    '9router': { name: '9Router', port: 20128 },
    ollama: { name: 'Ollama', port: 11434 },
    lmstudio: { name: 'LM Studio', port: 1234 }
  };
  // Demo ids shipped by the web prototype: they never existed on any server.
  const DEMO_MODEL_IDS = new Set(['pilus-1.5-pro', 'satri-4.0', 'satri-4.0:latest', 'combo/pilus-auto', 'sang-penjaga-r1']);
  const DEMO_MODEL_DESC = /Penalaran kompleks, artifact|Model fine-tuned Qwen3-4B milikmu|Smart fallback chain otomatis|Multimodal cepat dengan dukungan native audio|Model lokal ringan untuk inferensi privat|Model khusus deep reasoning/;
  const DEMO_ENDPOINT = /your-9router-vps\.example\.com|your-ollama-tunnel\.example\.com/;
  const LEGACY_FALLBACKS = ['satri-4.0, qwen3-4b, claude-3.7-sonnet', 'pilus-1.5-pro, satri-4.0, sang-penjaga-r1', 'qwen3:4b, satri-4.0:latest, llama3.2:latest'];

  const status = { kind: 'idle', text: '', results: null, at: 0, needsKey: null };
  const esc = (s) => (typeof escapeHtml === 'function' ? escapeHtml(String(s == null ? '' : s)) : String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])));
  const toast = (msg, kind) => { try { showToast(msg, kind); } catch (_) {} };
  const save = () => { try { safeSave(state); } catch (_) {} };
  const textOf = (c) => (Array.isArray(c) ? c.map((p) => (p && p.type === 'text' ? p.text : '')).join('\n') : String(c == null ? '' : c));
  const provName = (id) => { const p = (typeof getAllProviders === 'function' ? getAllProviders() : []).find((x) => x.id === id); return p ? p.name : (LOCAL_INFO[id] ? LOCAL_INFO[id].name : id); };

  // ------------------------------------------------------------------ migration
  function migrate() {
    const c = state.config;
    let changed = false;
    if (!Array.isArray(state.models)) state.models = [];
    const before = state.models.length;
    state.models = state.models.filter((m) => !(m && (DEMO_MODEL_IDS.has(m.id) || DEMO_MODEL_DESC.test(m.desc || '')) && !m.pzProvider));
    if (state.models.length !== before) changed = true;
    if (!c.provider || c.provider === 'simulator') { c.provider = 'none'; changed = true; }
    if (DEMO_MODEL_IDS.has(c.activeModel)) { c.activeModel = ''; changed = true; }
    if (DEMO_ENDPOINT.test(c.endpointUrl || '')) {
      const preset = (typeof PROVIDER_PRESETS !== 'undefined' ? PROVIDER_PRESETS : []).find((p) => p.id === c.provider);
      c.endpointUrl = preset ? preset.endpoint : '';
      changed = true;
    }
    if (LEGACY_FALLBACKS.includes((c.fallbackChain || '').trim())) { c.fallbackChain = ''; changed = true; }
    else if (c.fallbackChain && c.fallbackChain.split(',').some((x) => DEMO_MODEL_IDS.has(x.trim()))) {
      c.fallbackChain = c.fallbackChain.split(',').map((x) => x.trim()).filter((x) => x && !DEMO_MODEL_IDS.has(x)).join(', ');
      changed = true;
    }
    (state.agents || []).forEach((a) => { if (a && DEMO_MODEL_IDS.has(a.model)) { a.model = ''; changed = true; } });
    if (!state.pzRealAiV1) {
      // The prototype listed demo cron jobs as "enabled" but never ran them. Now cron really runs,
      // so the two sample jobs start disabled instead of suddenly calling a model every day.
      (state.crons || []).forEach((cr) => { if (cr && (cr.id === 'crn_1' || cr.id === 'crn_2')) cr.enabled = false; });
      state.pzRealAiV1 = true;
      changed = true;
    }
    if (changed) save();
  }

  // ------------------------------------------------------------------ connection state
  function httpReady() {
    const c = state.config;
    return !['none', 'simulator', 'webgpu'].includes(c.provider) && !!String(c.endpointUrl || '').trim() && !!String(c.activeModel || '').trim();
  }
  function webgpuReady() {
    return state.config.provider === 'webgpu' && typeof localAiState !== 'undefined' && !!localAiState.engine;
  }
  function isConnected() { return state.config.provider === 'webgpu' ? webgpuReady() : httpReady(); }

  function notConnectedReason() {
    const c = state.config;
    if (c.provider === 'webgpu') return 'Model WebGPU belum dimuat ke GPU (Providers & Deploy > Local AI Runner).';
    if (!c.provider || c.provider === 'none' || c.provider === 'simulator') return 'Belum ada model AI yang terhubung.';
    if (!String(c.endpointUrl || '').trim()) return `URL endpoint ${provName(c.provider)} belum diisi.`;
    if (!String(c.activeModel || '').trim()) return `Belum ada model yang dipilih untuk ${provName(c.provider)}.`;
    return '';
  }

  function detectSummary() {
    const r = status.results;
    if (!r) return '';
    return r.map((x) => {
      const info = LOCAL_INFO[x.id] || { port: '' };
      if (!x.ok) return `- **${x.name}** (port ${info.port}): ${x.error || 'tidak ditemukan'}`;
      if (x.needsKey && !x.keyAccepted) return `- **${x.name}**: berjalan, ${x.total} model — **butuh API key**`;
      return `- **${x.name}**: berjalan, ${x.total} model`;
    }).join('\n');
  }

  function notConnectedReply() {
    const reason = notConnectedReason() || 'Belum ada model AI yang terhubung.';
    const found = detectSummary();
    return [
      `**${reason}** Pesan ini belum diproses — PILUSZERO tidak memakai balasan simulasi atau template.`,
      '',
      'Cara menghubungkan:',
      '- **Deteksi otomatis** (bar di atas kolom chat) — mencari 9Router `localhost:20128`, Ollama `localhost:11434`, dan LM Studio `localhost:1234` di komputer ini.',
      '- **Providers & Deploy** — pilih OpenAI, Gemini, OpenRouter, Groq, DeepSeek, Anthropic, atau endpoint OpenAI-compatible lain, lalu isi API key.',
      '- **Local AI Runner** — muat model WebGPU langsung di GPU komputer ini.',
      found ? '\nHasil deteksi terakhir:\n' + found : '',
      '\nSetelah terhubung, kirim ulang pesan ini.'
    ].join('\n');
  }

  // ------------------------------------------------------------------ models
  function describe(m) {
    const bits = [];
    if (m.owner === 'combo') bits.push('Combo 9Router (fallback otomatis antar provider)');
    else if (m.owner) bits.push('Provider: ' + m.owner);
    if (m.params) bits.push(m.params + (m.quant ? ' ' + m.quant : ''));
    if (m.sizeGb) bits.push(m.sizeGb + ' GB');
    if (m.ctx) bits.push('konteks ' + Math.round(m.ctx / 1000) + 'K');
    const caps = [m.vision && 'gambar', m.tools && 'tools', m.reasoning && 'reasoning', m.audio && 'audio'].filter(Boolean);
    if (caps.length) bits.push('mendukung ' + caps.join(', '));
    return bits.join(' · ') || 'Model dari server';
  }

  /** Converts raw /v1/models items (or already-normalised detect entries) into studio model entries. */
  function toEntries(arr, providerId) {
    return (arr || []).map((it) => {
      if (!it) return null;
      const n = (it.owner !== undefined && it.id) ? it : {
        id: it.id || it.name || it.model,
        owner: it.owned_by || '',
        ctx: Number(it.context_length || (it.capabilities && it.capabilities.contextWindow) || 0) || 0,
        vision: !!(it.capabilities && it.capabilities.vision),
        tools: it.capabilities ? !!it.capabilities.tools : null,
        reasoning: !!(it.capabilities && it.capabilities.reasoning),
        audio: !!(it.capabilities && it.capabilities.audioInput),
        embedding: /embed/i.test(it.id || it.name || '')
      };
      // Embedding and speech-to-text models cannot chat: keep them out of the chat model list.
      if (!n.id || n.embedding || /whisper|transcri/i.test(n.id)) return null;
      return {
        id: n.id,
        label: n.id,
        tag: n.owner === 'combo' ? 'COMBO' : String(n.owner || providerId || '').toUpperCase().slice(0, 10) || 'MODEL',
        voice: !!n.audio,
        vision: !!n.vision,
        ctx: n.ctx || 0,
        owner: n.owner || '',
        desc: describe(n),
        pzProvider: providerId
      };
    }).filter(Boolean);
  }

  const MAX_SYNC = 120;
  function mergeModels(arr, providerId) {
    const pid = providerId || state.config.provider;
    const entries = toEntries(arr, pid);
    entries.sort((a, b) => (b.owner === 'combo') - (a.owner === 'combo'));
    const keep = entries.slice(0, MAX_SYNC);
    // Make sure the active model stays listed even when it falls past the cap.
    const act = entries.find((e) => e.id === state.config.activeModel);
    if (act && !keep.includes(act)) keep.push(act);
    const prevIds = new Set((state.models || []).map((m) => m.id));
    const others = (state.models || []).filter((m) => m.pzProvider !== pid && !keep.some((k) => k.id === m.id));
    state.models = [...keep, ...others];
    status.lastSync = { provider: pid, total: entries.length, shown: keep.length };
    save();
    return keep.filter((k) => !prevIds.has(k.id)).length; // newly added ids
  }

  const KNOWN_COMBOS = ['best-reasoning', 'best-fast', 'low-latency', 'codex-best'];
  function rankModels(result) {
    const ms = toEntries(result.models, result.id);
    const combos = ms.filter((m) => m.owner === 'combo');
    if (combos.length) {
      const idx = (id) => { const i = KNOWN_COMBOS.indexOf(id); return i < 0 ? 99 : i; };
      combos.sort((a, b) => (idx(a.id) - idx(b.id)) || ((b.ctx || 0) - (a.ctx || 0)));
      return [...combos, ...ms.filter((m) => m.owner !== 'combo').slice(0, 3)].map((m) => m.id);
    }
    return ms.map((m) => m.id);
  }

  function modelInfo(id) { return (state.models || []).find((m) => m.id === id) || null; }

  // ------------------------------------------------------------------ requests
  function chatUrl() { return typeof normalizeChatUrl === 'function' ? normalizeChatUrl(state.config.endpointUrl) : state.config.endpointUrl; }

  /** One real request with a tiny output budget: proves the model answers before we call it connected. */
  async function verifyModel(modelId, timeoutMs) {
    const url = chatUrl();
    if (!url || !modelId) return { ok: false, status: 0, message: 'endpoint / model kosong' };
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), timeoutMs || 30000);
    const t0 = performance.now();
    try {
      const headers = { 'Content-Type': 'application/json' };
      const key = String(state.config.apiKey || '').trim();
      if (key) headers.Authorization = 'Bearer ' + key;
      const res = await fetch(url, { method: 'POST', headers, signal: ctl.signal, body: JSON.stringify({ model: modelId, messages: [{ role: 'user', content: 'Balas dengan satu kata: OK' }], max_tokens: 16, stream: false }) });
      const ms = Math.round(performance.now() - t0);
      const txt = await res.text().catch(() => '');
      let msg = '';
      try { const j = JSON.parse(txt); msg = (j.error && (j.error.message || j.error)) || ''; } catch (_) { msg = ''; }
      if (res.ok) return { ok: true, status: res.status, ms };
      // 400/422 = the server knows the model but disliked the probe's parameters (e.g. a reasoning
      // model that needs a bigger output budget): it exists and answers, so it is usable.
      if (res.status === 400 || res.status === 422) return { ok: true, uncertain: true, status: res.status, ms, message: String(msg).slice(0, 160) };
      return { ok: false, status: res.status, ms, message: String(msg || ('HTTP ' + res.status)).slice(0, 160) };
    } catch (e) {
      return { ok: false, status: 0, message: e.name === 'AbortError' ? 'tidak menjawab dalam ' + Math.round((timeoutMs || 30000) / 1000) + ' detik' : e.message };
    } finally { clearTimeout(timer); }
  }

  /**
   * The single completion entry point for Eval Bench, Arena, Orchestrator, /delegate and cron.
   * @returns {Promise<{content:string, reasoning?:string, usedModel?:string}>}
   */
  async function complete(messages, opts) {
    const o = opts || {};
    const c = state.config;
    if (c.provider === 'webgpu') {
      if (!webgpuReady()) throw new Error(notConnectedReason());
      const r = await localAiState.engine.chat.completions.create({
        messages: messages.map((m) => ({ role: m.role, content: textOf(m.content) })),
        temperature: c.temperature,
        max_tokens: Math.max(Number(c.maxTokens) || 1024, o.minTokens || 0)
      });
      const msg = r && r.choices && r.choices[0] && r.choices[0].message;
      return { content: (msg && msg.content) || '', usedModel: localAiState.loadedModelId || c.activeModel };
    }
    if (!httpReady()) throw new Error(notConnectedReason());
    const want = o.model || c.activeModel;
    const prevMin = window.pzAgentMinTokens;
    if (o.minTokens) window.pzAgentMinTokens = Math.max(prevMin || 0, o.minTokens);
    try {
      try {
        const r = await callLiveHttpsModel(messages, o.onDelta || null, want);
        return { ...r, usedModel: r.usedModel || want };
      } catch (e) {
        // A phase / sub-agent model that fails falls back to the model the user verified.
        if (want !== c.activeModel && e.name !== 'AbortError' && ![401, 403].includes(e.status)) {
          const r = await callLiveHttpsModel(messages, o.onDelta || null, c.activeModel);
          return { ...r, usedModel: r.usedModel || c.activeModel };
        }
        throw e;
      }
    } finally {
      if (o.minTokens) window.pzAgentMinTokens = prevMin;
    }
  }

  // ------------------------------------------------------------------ detection + connect
  function providerKeysForDetect() {
    const k = {};
    const pk = state.config.providerKeys || {};
    LOCAL_IDS.forEach((id) => { const v = pk[id] || (state.config.provider === id ? state.config.apiKey : ''); if (v && !String(v).startsWith('pzenc:')) k[id] = v; });
    return k;
  }

  let detecting = null;
  function detect() {
    if (!D || typeof D.detectAI !== 'function') return Promise.resolve([]);
    if (detecting) return detecting;
    status.kind = isConnected() ? status.kind : 'checking';
    renderBar();
    detecting = D.detectAI({ keys: providerKeysForDetect() }).then((res) => {
      status.results = Array.isArray(res) ? res : [];
      status.at = Date.now();
      window.pzLastDetect = status.results.map((r) => ({ id: r.id, ok: r.ok, total: r.total, needsKey: r.needsKey, keyAccepted: r.keyAccepted, error: r.error }));
      return status.results;
    }).catch((e) => { status.results = []; status.detectError = e.message; return []; })
      .finally(() => { detecting = null; });
    return detecting;
  }

  async function connectTo(result, opts) {
    const o = opts || {};
    const c = state.config;
    const prev = { provider: c.provider, endpointUrl: c.endpointUrl, activeModel: c.activeModel, apiKey: c.apiKey, fallbackChain: c.fallbackChain };
    c.provider = result.id;
    c.endpointUrl = result.baseUrl.replace(/\/+$/, '') + '/chat/completions';
    c.apiKey = (c.providerKeys && c.providerKeys[result.id]) || (o.key || '');
    if (o.key) { c.providerKeys = c.providerKeys || {}; c.providerKeys[result.id] = o.key; c.apiKey = o.key; }
    mergeModels(result.models, result.id);
    const ranked = rankModels(result);
    if (!ranked.length) {
      Object.assign(c, prev);
      status.kind = 'error';
      status.text = `${result.name} berjalan tetapi belum punya model chat. ${result.id === 'ollama' ? 'Unduh model dulu, mis. `ollama pull qwen2.5:3b`.' : 'Muat model di aplikasinya dulu.'}`;
      save(); refreshUi();
      return false;
    }
    status.kind = 'checking';
    status.text = `Menguji model di ${result.name}...`;
    renderBar();
    let chosen = null;
    let verdict = null;
    const preferred = o.model && ranked.includes(o.model) ? [o.model, ...ranked.filter((x) => x !== o.model)] : ranked;
    for (const id of preferred.slice(0, 4)) {
      verdict = await verifyModel(id);
      if (verdict.ok) { chosen = id; break; }
      if (verdict.status === 401 || verdict.status === 403) break;
    }
    if (!chosen) {
      Object.assign(c, prev);
      status.kind = verdict && (verdict.status === 401 || verdict.status === 403) ? 'needs-key' : 'error';
      status.needsKey = status.kind === 'needs-key' ? result.id : null;
      status.text = status.kind === 'needs-key'
        ? `${result.name} menolak API key (${verdict.message || 'HTTP ' + verdict.status}).`
        : `${result.name} terdeteksi, tetapi model tidak menjawab: ${(verdict && verdict.message) || 'tidak ada respons'}.`;
      save(); refreshUi();
      return false;
    }
    c.activeModel = chosen;
    const combos = ranked.filter((id) => id !== chosen && (modelInfo(id) || {}).owner === 'combo');
    c.fallbackChain = combos.slice(0, 2).join(', ');
    c.pzVerified = { provider: result.id, model: chosen, at: Date.now(), ms: verdict.ms || 0 };
    status.kind = 'connected';
    status.needsKey = null;
    status.text = `Terhubung ke ${result.name} · ${chosen}`;
    save(); refreshUi();
    if (!o.silent) toast(`Terhubung ke ${result.name} · ${chosen} (diuji ${((verdict.ms || 0) / 1000).toFixed(1)} dtk)`);
    return true;
  }

  async function autoConnect(opts) {
    const o = opts || {};
    const res = await detect();
    const c = state.config;
    // Already configured: only refresh the real model metadata of the current local provider.
    if (isConnected() && !o.force) {
      const cur = res.find((r) => r.id === c.provider && r.ok);
      if (cur && cur.models.length) mergeModels(cur.models, cur.id);
      status.kind = 'connected';
      refreshUi();
      return true;
    }
    const usable = res.filter((r) => r.ok && r.models.length && !(r.needsKey && !r.keyAccepted));
    usable.sort((a, b) => (b.id === c.provider) - (a.id === c.provider));
    for (const r of usable) {
      if (await connectTo(r, { silent: !!o.silent })) return true;
    }
    const keyed = res.find((r) => r.ok && r.needsKey && !r.keyAccepted);
    if (keyed) {
      status.kind = 'needs-key';
      status.needsKey = keyed.id;
      status.text = `${keyed.name} terdeteksi di komputer ini (${keyed.total} model) dan meminta API key.`;
    } else if (status.kind !== 'error') {
      status.kind = 'none';
      status.text = 'Tidak ada server model yang berjalan: 9Router (port 20128), Ollama (11434), dan LM Studio (1234) tidak menjawab.';
    }
    refreshUi();
    return false;
  }

  async function connectWithKey(providerId, key) {
    const k = String(key || '').trim();
    if (!k) { toast('Isi API key terlebih dahulu', 'error'); return false; }
    const r = (status.results || []).find((x) => x.id === providerId && x.ok);
    if (!r) { toast('Server tidak terdeteksi lagi, klik Deteksi ulang', 'error'); return false; }
    status.kind = 'checking'; status.text = `Memeriksa API key ${r.name}...`; renderBar();
    const chk = D && D.checkAIKey ? await D.checkAIKey(r.baseUrl, k) : { keyAccepted: true };
    if (!chk.keyAccepted) {
      status.kind = 'needs-key'; status.text = `API key ditolak oleh ${r.name}${chk.message ? ' (' + chk.message + ')' : ''}.`;
      renderBar(); return false;
    }
    state.config.providerKeys = state.config.providerKeys || {};
    state.config.providerKeys[providerId] = k;
    save();
    return connectTo(r, { key: k });
  }

  // Provider tile clicked in Providers & Deploy.
  async function onProviderSelected(p) {
    if (!p) return;
    if (LOCAL_IDS.includes(p.id)) {
      state.config.activeModel = '';
      const res = await detect();
      const r = res.find((x) => x.id === p.id);
      if (!r || !r.ok) {
        status.kind = 'error';
        status.text = `${p.name} tidak berjalan di komputer ini (${r ? r.error : 'tidak ditemukan'}). Jalankan ${p.name} lalu klik Deteksi ulang.`;
        toast(status.text, 'error');
        refreshUi();
        return;
      }
      if (r.needsKey && !r.keyAccepted) {
        status.kind = 'needs-key'; status.needsKey = r.id;
        status.text = `${r.name} berjalan (${r.total} model) dan meminta API key.`;
        mergeModels(r.models, r.id);
        refreshUi();
        return;
      }
      await connectTo(r);
      return;
    }
    if (p.id === 'webgpu') return;
    // Cloud preset: the user still has to supply a key; "Simpan Konfigurasi" verifies it for real.
    status.kind = isConnected() ? 'connected' : 'none';
    refreshUi();
  }

  // "Simpan Konfigurasi": prove the saved settings answer, with one tiny real request.
  async function afterSave() {
    if (!httpReady()) { status.kind = 'none'; refreshUi(); return; }
    const v = await verifyModel(state.config.activeModel);
    if (v.ok) {
      state.config.pzVerified = { provider: state.config.provider, model: state.config.activeModel, at: Date.now(), ms: v.ms || 0 };
      status.kind = 'connected'; status.text = '';
      save();
      toast(`Model ${state.config.activeModel} menjawab (${((v.ms || 0) / 1000).toFixed(1)} dtk)`);
    } else {
      status.kind = 'error';
      status.text = `${provName(state.config.provider)} · ${state.config.activeModel}: ${v.message || 'HTTP ' + v.status}`;
      toast('Konfigurasi tersimpan, tetapi model belum menjawab: ' + (v.message || 'HTTP ' + v.status), 'error');
    }
    refreshUi();
  }

  // ------------------------------------------------------------------ setup bar (above the composer)
  let bar = null;
  function ensureBar() {
    if (bar && document.body.contains(bar)) return bar;
    const strip = document.getElementById('attachment-strip');
    if (!strip || !strip.parentElement) return null;
    bar = document.createElement('div');
    bar.id = 'pz-ai-setup';
    bar.className = 'hidden mb-2 border border-ink bg-surface p-2.5 text-xs';
    strip.parentElement.insertBefore(bar, strip);
    bar.addEventListener('click', onBarClick);
    // Short windows (laptops, high Windows scaling): the bar shrinks so the conversation keeps its room.
    if (!document.getElementById('pz-ai-setup-css')) {
      const css = document.createElement('style');
      css.id = 'pz-ai-setup-css';
      css.textContent = '@media (max-height: 760px){#pz-ai-setup{padding:6px 8px!important}#pz-ai-setup .pz-ai-text{display:-webkit-box;-webkit-line-clamp:1;-webkit-box-orient:vertical;overflow:hidden}#pz-ai-setup .pz-ai-actions button{padding-top:2px;padding-bottom:2px}}@media (max-height: 620px){#pz-ai-setup .pz-ai-text{display:none}}';
      document.head.appendChild(css);
    }
    bar.addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target && e.target.id === 'pz-ai-key') { e.preventDefault(); const b = bar.querySelector('[data-pz-ai="key"]'); if (b) b.click(); } });
    return bar;
  }
  function renderBar() {
    const b = ensureBar();
    if (!b) return;
    const show = !isConnected() || status.kind === 'needs-key' || status.kind === 'error';
    b.classList.toggle('hidden', !show || status.kind === 'idle');
    if (!show) return;
    const checking = status.kind === 'checking';
    const title = checking ? 'Mencari model AI...' : status.kind === 'needs-key' ? 'API key dibutuhkan' : (isConnected() ? 'Model belum menjawab' : 'Belum ada model AI yang terhubung');
    const text = checking ? (status.text || 'Memeriksa 9Router, Ollama, dan LM Studio di komputer ini...') : (status.text || notConnectedReason());
    const keyRow = status.kind === 'needs-key' && status.needsKey
      ? `<div class="flex flex-wrap items-center gap-1.5 mt-2"><input id="pz-ai-key" type="password" autocomplete="off" spellcheck="false" placeholder="API key ${esc(provName(status.needsKey))}" class="archival-input flex-1 min-w-[160px] px-2 py-1 font-mono text-[11px]" /><button data-pz-ai="key" class="archival-btn-primary px-2.5 py-1 font-mono text-[10px] uppercase">Hubungkan</button></div>`
      : '';
    b.innerHTML = `
      <div class="flex flex-wrap items-start justify-between gap-2">
        <div class="min-w-0 flex-1 basis-[220px]">
          <div class="font-mono text-[10px] uppercase tracking-widest ${checking ? 'text-inkMuted' : 'text-rust'}">${esc(title)}</div>
          <div class="pz-ai-text text-[12px] text-ink leading-snug mt-0.5" style="overflow-wrap:anywhere" title="${esc(text)}">${esc(text)}</div>
        </div>
        <div class="pz-ai-actions flex flex-wrap items-center gap-1.5">
          <button data-pz-ai="detect" class="archival-btn px-2 py-1 font-mono text-[10px] uppercase" ${checking ? 'disabled' : ''}>${checking ? 'Memeriksa...' : 'Deteksi ulang'}</button>
          <button data-pz-ai="providers" class="archival-btn px-2 py-1 font-mono text-[10px] uppercase">Atur provider</button>
          <button data-pz-ai="webgpu" class="archival-btn px-2 py-1 font-mono text-[10px] uppercase">WebGPU lokal</button>
        </div>
      </div>${keyRow}`;
  }
  function onBarClick(e) {
    const btn = e.target.closest('[data-pz-ai]');
    if (!btn) return;
    const act = btn.getAttribute('data-pz-ai');
    if (act === 'detect') autoConnect({ force: !isConnected() });
    else if (act === 'providers' || act === 'webgpu') {
      try { switchView('model'); } catch (_) {}
      try { switchModelSubtab(act === 'webgpu' ? 'localai' : 'endpoints'); } catch (_) {}
    } else if (act === 'key') {
      const inp = document.getElementById('pz-ai-key');
      connectWithKey(status.needsKey, inp ? inp.value : '');
    }
  }
  function showSetup() {
    if (status.kind === 'connected' || status.kind === 'idle') status.kind = 'none';
    renderBar();
    if (bar) { bar.classList.remove('hidden'); bar.style.outline = '2px solid var(--rust, #B04125)'; setTimeout(() => { if (bar) bar.style.outline = ''; }, 1600); }
  }

  // ------------------------------------------------------------------ UI refresh hooks
  function refreshUi() {
    try { renderModelPicker(); } catch (_) {}
    try { if (state.activeView === 'model') renderModelConfigView(); } catch (_) {}
    try { renderOrchestratorStatus(); } catch (_) {}
    renderBar();
  }
  function wrapGlobal(name, after) {
    const orig = window[name];
    if (typeof orig !== 'function') return;
    const w = function () { const r = orig.apply(this, arguments); try { after.apply(this, arguments); } catch (_) {} return r; };
    w.pzWrapped = true;
    window[name] = w;
  }
  wrapGlobal('renderModelPicker', () => {
    const c = state.config;
    const label = document.getElementById('active-model-label');
    if (label && !c.activeModel) label.textContent = 'Belum terhubung';
    const menu = document.getElementById('model-picker-options');
    if (menu && !state.models.length) {
      menu.innerHTML = '<div class="p-2 text-[11px] text-inkMuted leading-snug">Belum ada model. PILUSZERO mengisi daftar ini dari server model yang benar-benar terhubung (9Router, Ollama, LM Studio, atau provider cloud).</div>';
    }
    const grid = document.getElementById('model-registry-grid');
    if (grid && !state.models.length) {
      grid.innerHTML = '<div class="p-3 border border-dashed border-borderCol text-xs text-inkMuted">Belum ada model tersinkron. Klik <b>Sync Models</b> setelah endpoint terhubung, atau gunakan Deteksi otomatis di halaman chat.</div>';
    }
    if (grid && status.lastSync && status.lastSync.total > status.lastSync.shown && state.models.length) {
      grid.insertAdjacentHTML('beforeend', `<div class="p-3 border border-dashed border-borderCol text-[11px] text-inkMuted">Menampilkan ${status.lastSync.shown} dari ${status.lastSync.total} model ${esc(provName(status.lastSync.provider))}. Model lain tetap bisa dipakai: ketik ID-nya di kolom Model ID.</div>`);
    }
    renderBar();
  });
  // The header dot is green while idle: only when a model is really connected.
  function paintStatusDot() {
    const dot = document.getElementById('header-status-dot');
    if (!dot) return;
    const idle = typeof agentMood === 'undefined' || agentMood === 'idle';
    if (!isConnected() && idle) { dot.style.backgroundColor = '#B04125'; dot.title = 'Belum ada model AI yang terhubung'; }
    else if (idle) { dot.style.backgroundColor = ''; dot.title = 'Model AI terhubung'; }
  }
  wrapGlobal('setAgentMood', paintStatusDot);
  wrapGlobal('renderModelPicker', paintStatusDot);
  wrapGlobal('renderOrchestratorStatus', () => {
    const eng = document.getElementById('orch-engine-badge');
    if (eng) eng.textContent = isConnected() ? `ENGINE: ${provName(state.config.provider).toUpperCase()} · ${state.config.provider === 'webgpu' ? (localAiState.loadedModelId || '') : state.config.activeModel}` : 'ENGINE: BELUM TERHUBUNG';
  });

  // ------------------------------------------------------------------ orchestrator (real phases)
  function modelForPhase(phaseId, goal) {
    const c = state.config;
    if (c.provider === 'webgpu') return (typeof localAiState !== 'undefined' && localAiState.loadedModelId) || c.activeModel;
    const active = c.activeModel;
    const mine = (state.models || []).filter((m) => m.pzProvider === c.provider);
    const combos = mine.filter((m) => m.owner === 'combo').map((m) => m.id);
    const pick = (list, rx) => list.find((id) => rx.test(id));
    const codeGoal = /kode|code|html|app|aplikasi|web|game|script|api|python|javascript|js\b|landing|dashboard/i.test(String(goal || ''));
    if (combos.length) {
      if (phaseId === 'plan') return pick(combos, /fast|latency/i) || active;
      if (phaseId === 'design' || phaseId === 'verify') return pick(combos, /reason/i) || active;
      if (phaseId === 'build') return (codeGoal && pick(combos, /codex|code/i)) || pick(combos, /reason/i) || active;
      return active;
    }
    if (phaseId === 'build' && codeGoal) return pick(mine.map((m) => m.id), /coder|code/i) || active;
    return active;
  }

  function codeBlocks(text) {
    const out = [];
    const re = /```([a-zA-Z0-9_+-]*)\n([\s\S]*?)```/g;
    let m;
    while ((m = re.exec(String(text || ''))) !== null) out.push({ lang: (m[1] || '').toLowerCase(), code: m[2] });
    return out;
  }

  /** Real automatic checks on the build output: parse HTML, compile every script (no execution). */
  function staticChecks(text) {
    const notes = [];
    const errors = [];
    const blocks = codeBlocks(text);
    if (!blocks.length) notes.push('Tidak ada blok kode; deliverable berupa teks.');
    blocks.forEach((b, i) => {
      const tag = `blok ${i + 1} (${b.lang || 'teks'})`;
      if (b.lang === 'html') {
        const doc = new DOMParser().parseFromString(b.code, 'text/html');
        const scripts = [...doc.querySelectorAll('script')].filter((s) => !s.src && !/module|json|template/i.test(s.type || ''));
        let okScripts = 0;
        scripts.forEach((s, k) => {
          try { new Function(s.textContent); okScripts++; } catch (e) { errors.push(`${tag}: script ${k + 1} gagal dikompilasi — ${e.message}`); }
        });
        const bodyLen = (doc.body && doc.body.textContent.trim().length) || 0;
        const els = doc.body ? doc.body.querySelectorAll('*').length : 0;
        if (!els && !bodyLen) errors.push(`${tag}: dokumen HTML kosong.`);
        notes.push(`${tag}: ${els} elemen, ${scripts.length} script (${okScripts} lolos kompilasi).`);
      } else if (['js', 'javascript', 'jsx'].includes(b.lang)) {
        try { new Function(b.code); notes.push(`${tag}: lolos kompilasi.`); }
        catch (e) { if (/import|export|await/.test(e.message)) notes.push(`${tag}: modul ES (tidak dikompilasi di sini).`); else errors.push(`${tag}: ${e.message}`); }
      } else if (b.lang === 'json') {
        try { JSON.parse(b.code); notes.push(`${tag}: JSON valid.`); } catch (e) { errors.push(`${tag}: JSON tidak valid — ${e.message}`); }
      } else if (b.lang === 'mermaid') {
        if (/^\s*(graph|flowchart|sequenceDiagram|classDiagram|stateDiagram|erDiagram|gantt|pie|journey|mindmap|timeline|gitGraph)/.test(b.code)) notes.push(`${tag}: header diagram Mermaid valid.`);
        else errors.push(`${tag}: baris pertama bukan jenis diagram Mermaid yang dikenal.`);
      }
      if (/\bTODO\b|lorem ipsum|\bplaceholder\b/i.test(b.code)) errors.push(`${tag}: masih ada TODO / placeholder.`);
    });
    return { notes, errors, blocks: blocks.length };
  }

  const PHASE_PROMPTS = [
    (goal, ctx) => `TAHAP 1/4 — PERENCANAAN.\nMisi: ${goal}\n${ctx.skills ? 'Skill relevan: ' + ctx.skills + '\n' : ''}${ctx.rag ? 'Referensi dari RAG Vault:\n' + ctx.rag + '\n' : ''}\nTulis implementation_plan.md yang ringkas: tujuan, ruang lingkup, langkah bernomor (maksimal 7), dan kriteria lulus yang bisa diuji. Jangan menulis kode akhir di tahap ini.`,
    (goal, ctx, out) => `TAHAP 2/4 — ARSITEKTUR.\nMisi: ${goal}\n\nRencana dari tahap 1:\n${out[0].text}\n\nSusun arsitektur: komponen/modul, alur data, struktur file, dan keputusan teknis penting. Ringkas, tanpa kode akhir.`,
    (goal, ctx, out) => `TAHAP 3/4 — IMPLEMENTASI.\nMisi: ${goal}\n\nRencana:\n${out[0].text}\n\nArsitektur:\n${out[1].text}\n\nBangun deliverable lengkap sekarang. Jika berupa halaman atau aplikasi web, tulis SATU blok \`\`\`html berisi dokumen HTML lengkap (CSS dan JS inline) yang langsung bisa dijalankan. Jika diagram, gunakan blok \`\`\`mermaid. Tanpa placeholder atau TODO.`,
    (goal, ctx, out) => `TAHAP 4/4 — VERIFIKASI QA.\nMisi: ${goal}\n\nKriteria lulus (dari rencana):\n${out[0].text.slice(0, 4000)}\n\nHasil pemeriksaan otomatis PILUSZERO pada deliverable:\n${ctx.checks}\n\nDeliverable:\n${out[2].text.slice(0, 24000)}\n\nAudit deliverable terhadap misi dan kriteria: bug, edge case, keamanan, kelengkapan. Akhiri jawaban dengan satu baris persis: "VERDICT: LULUS" atau "VERDICT: GAGAL — <alasan singkat>".`
  ];

  async function orchestratorStep(i, st, goal, outputs) {
    if (!isConnected()) {
      showSetup();
      return { failed: true, text: '', reason: notConnectedReason() + ' Hubungkan model AI dulu, lalu jalankan misi lagi.' };
    }
    const ctx = {};
    if (i === 0) {
      try { ctx.skills = (matchRelevantSkillsForPrompt(goal) || []).map((s) => s.name).join(', '); } catch (_) { ctx.skills = ''; }
      try { ctx.rag = (typeof retrieveRagChunks === 'function' ? retrieveRagChunks(goal, 3) : []).map((h) => `[${h.docName} #${h.chunkIdx + 1}] ${h.text.slice(0, 600)}`).join('\n'); } catch (_) { ctx.rag = ''; }
    }
    let checks = null;
    if (i === 3) {
      checks = staticChecks(outputs[2] ? outputs[2].text : '');
      ctx.checks = [...checks.notes, ...checks.errors.map((e) => 'GAGAL: ' + e)].map((x) => '- ' + x).join('\n') || '- (tidak ada)';
      try { appendOrchLog('QA', `Cek otomatis: ${checks.blocks} blok kode, ${checks.errors.length} masalah.`, checks.errors.length ? '#B04125' : '#39FF14'); } catch (_) {}
    }
    const sys = typeof buildEffectiveSystemPrompt === 'function' ? buildEffectiveSystemPrompt(null, null, goal) : '';
    try {
      const r = await complete([{ role: 'system', content: sys }, { role: 'user', content: PHASE_PROMPTS[i](goal, ctx, outputs) }], { model: st.model, minTokens: i === 2 ? 8192 : 2048 });
      const text = String(r.content || '').trim();
      if (r.usedModel && r.usedModel !== st.model) { st.model = r.usedModel; }
      if (!text) return { failed: true, text: '', reason: `Model ${st.model} mengembalikan jawaban kosong pada tahap ${i + 1}.` };
      if (i !== 3) return { text };
      const m = text.match(/VERDICT:\s*(LULUS|GAGAL)([^\n]*)/i);
      const modelPass = m ? m[1].toUpperCase() === 'LULUS' : false;
      const pass = modelPass && !checks.errors.length;
      orchState.qaFailed = !pass;
      const why = !m ? 'model QA tidak memberi VERDICT' : (checks.errors.length ? checks.errors[0] : (m[2] || '').replace(/^[\s:—-]+/, ''));
      const header = `**Cek otomatis:**\n${ctx.checks}\n\n**Hasil QA (${pass ? 'LULUS' : 'GAGAL'})${pass ? '' : ': ' + why}**\n\n`;
      return { text: header + text, verdict: pass ? 'pass' : 'fail' };
    } catch (e) {
      return { failed: true, text: '', reason: `Tahap ${i + 1} gagal: ${e.message || e}` };
    }
  }

  // ------------------------------------------------------------------ /delegate (real parallel sub-agents)
  async function delegate(tasks) {
    const list = (tasks || []).map((t) => String(t).trim()).filter(Boolean).slice(0, 6);
    if (!list.length) return { error: 'Tulis sub-tugas setelah /delegate, dipisah titik koma. Contoh: /delegate audit keamanan; tulis unit test', workers: [] };
    if (!isConnected()) { showSetup(); return { error: notConnectedReason(), workers: [] }; }
    const agents = state.agents || [];
    toast(`Menjalankan ${list.length} sub-agent paralel...`);
    const t0 = performance.now();
    const workers = await Promise.all(list.map(async (task, idx) => {
      const ag = agents.length ? agents[idx % agents.length] : null;
      const sys = (typeof buildEffectiveSystemPrompt === 'function' ? buildEffectiveSystemPrompt(null, null, task) : '') + (ag ? `\n\nPeran sub-agent: ${ag.name} (${ag.role}). Instruksi: ${ag.instructions}` : '');
      const t1 = performance.now();
      try {
        const r = await complete([{ role: 'system', content: sys }, { role: 'user', content: `Kerjakan sub-tugas ini secara mandiri dan laporkan hasilnya secara konkret:\n${task}` }], { model: ag && ag.model ? ag.model : undefined });
        return { subagent: ag ? ag.name : 'Sub-agent ' + (idx + 1), model: r.usedModel || state.config.activeModel, task, status: 'COMPLETED', ms: Math.round(performance.now() - t1), result: String(r.content || '').trim() };
      } catch (e) {
        return { subagent: ag ? ag.name : 'Sub-agent ' + (idx + 1), model: (ag && ag.model) || state.config.activeModel, task, status: 'FAILED', ms: Math.round(performance.now() - t1), error: e.message || String(e) };
      }
    }));
    return { workers, ms: Math.round(performance.now() - t0) };
  }
  function formatDelegate(out) {
    if (!out || out.error) return `**/delegate belum bisa dijalankan:** ${out ? out.error : 'tidak ada hasil'}`;
    const ok = out.workers.filter((w) => w.status === 'COMPLETED').length;
    const parts = out.workers.map((w) => `#### ${w.subagent} · ${w.model} · ${w.status === 'COMPLETED' ? 'SELESAI' : 'GAGAL'} · ${(w.ms / 1000).toFixed(1)} dtk\n**Tugas:** ${w.task}\n\n${w.status === 'COMPLETED' ? (w.result || '_(jawaban kosong)_') : '> ' + w.error}`);
    return `### ${out.workers.length} sub-agent berjalan paralel (${ok} selesai, ${(out.ms / 1000).toFixed(1)} dtk)\n\n${parts.join('\n\n')}`;
  }

  // ------------------------------------------------------------------ cron (real scheduler)
  function cronField(field, min, max) {
    const set = new Set();
    for (const part of String(field).split(',')) {
      const m = part.trim().match(/^(\*|(\d+)(?:-(\d+))?)(?:\/(\d+))?$/);
      if (!m) return null;
      const step = m[4] ? Number(m[4]) : 1;
      if (!step) return null;
      let lo = min; let hi = max;
      if (m[1] !== '*') { lo = Number(m[2]); hi = m[3] !== undefined ? Number(m[3]) : (m[4] ? max : lo); }
      if (lo < min || hi > max || lo > hi) return null;
      for (let v = lo; v <= hi; v += step) set.add(v);
    }
    return set;
  }
  function parseCron(expr) {
    const f = String(expr || '').trim().split(/\s+/);
    if (f.length !== 5) return null;
    const spec = [cronField(f[0], 0, 59), cronField(f[1], 0, 23), cronField(f[2], 1, 31), cronField(f[3], 1, 12), cronField(f[4].replace(/\b7\b/g, '0'), 0, 6)];
    if (spec.some((s) => !s)) return null;
    return { spec, domAny: f[2] === '*', dowAny: f[4] === '*' };
  }
  function cronMatches(p, d) {
    const [mi, h, dom, mon, dow] = p.spec;
    if (!mi.has(d.getMinutes()) || !h.has(d.getHours()) || !mon.has(d.getMonth() + 1)) return false;
    const domOk = dom.has(d.getDate());
    const dowOk = dow.has(d.getDay());
    if (p.domAny && p.dowAny) return true;
    if (p.domAny) return dowOk;
    if (p.dowAny) return domOk;
    return domOk || dowOk; // standard cron: either day field may match
  }
  function nextRun(expr, from) {
    const p = parseCron(expr);
    if (!p) return null;
    const d = new Date(from || Date.now());
    d.setSeconds(0, 0);
    for (let i = 0; i < 60 * 24 * 370; i++) { d.setMinutes(d.getMinutes() + 1); if (cronMatches(p, d)) return new Date(d); }
    return null;
  }
  const fmtTime = (d) => d.toLocaleString('id-ID', { weekday: 'short', day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });
  const running = new Set();
  async function runCron(c, how) {
    if (running.has(c.id)) return;
    running.add(c.id);
    const started = new Date();
    try {
      if (!isConnected()) throw new Error(notConnectedReason());
      const sys = typeof buildEffectiveSystemPrompt === 'function' ? buildEffectiveSystemPrompt(null, null, c.prompt) : '';
      const t0 = performance.now();
      const r = await complete([{ role: 'system', content: sys }, { role: 'user', content: c.prompt }]);
      const content = String(r.content || '').trim() || '_(jawaban kosong)_';
      let th = state.threads.find((t) => t.pzCronId === c.id);
      if (!th) {
        th = { id: 'thr_cron_' + c.id + '_' + Date.now(), title: 'Cron · ' + c.name, updatedAt: Date.now(), pinned: false, messages: [], pzCronId: c.id };
        state.threads.push(th);
      }
      th.messages.push({ id: 'u_cron_' + Date.now(), role: 'user', content: c.prompt, ts: started.getTime() });
      th.messages.push({ id: 'a_cron_' + Date.now(), role: 'assistant', content, ts: Date.now(), model: r.usedModel || state.config.activeModel, tools: [], telemetry: { ttftMs: Math.round(performance.now() - t0), tokens: typeof estimateTokens === 'function' ? estimateTokens(content) : 0, tps: 0 } });
      th.updatedAt = Date.now();
      c.lastRun = started.toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' }) + (how === 'jadwal' ? ' (otomatis)' : '');
      c.lastError = '';
      try { const n = new Notification('PILUSZERO — cron "' + c.name + '" selesai', { body: content.replace(/\s+/g, ' ').slice(0, 140) }); n.onclick = () => { try { window.focus(); state.activeThreadId = th.id; switchView('chat'); renderChat(); renderSidebarThreads(); } catch (_) {} }; } catch (_) {}
    } catch (e) {
      c.lastRun = started.toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' }) + ' (gagal)';
      c.lastError = e.message || String(e);
      try { new Notification('PILUSZERO — cron "' + c.name + '" gagal', { body: c.lastError.slice(0, 160) }); } catch (_) {}
    } finally {
      running.delete(c.id);
      save();
      try { renderHubDrawer(); } catch (_) {}
      try { renderSidebarThreads(); } catch (_) {}
    }
  }
  function tickCron(now) {
    const d = now || new Date();
    const key = `${d.getFullYear()}-${d.getMonth()}-${d.getDate()} ${d.getHours()}:${d.getMinutes()}`;
    (state.crons || []).forEach((c) => {
      if (!c || !c.enabled || c.pzLastKey === key) return;
      const p = parseCron(c.expr);
      if (!p || !cronMatches(p, d)) return;
      c.pzLastKey = key;
      runCron(c, 'jadwal');
    });
  }
  setInterval(() => tickCron(), 15000);
  wrapGlobal('renderHubDrawer', () => {
    (state.crons || []).forEach((c) => {
      const btn = document.querySelector(`[data-run-cron="${CSS.escape(c.id)}"]`);
      const card = btn && btn.closest('.space-y-1\\.5');
      if (!card || card.querySelector('.pz-cron-next')) return;
      const nx = c.enabled ? nextRun(c.expr) : null;
      const valid = !!parseCron(c.expr);
      const line = document.createElement('div');
      line.className = 'pz-cron-next font-mono text-[10px] ' + (valid ? 'text-inkMuted' : 'text-rust');
      line.textContent = !valid ? 'Ekspresi cron tidak valid (format: menit jam tanggal bulan hari)'
        : (c.enabled ? `Berikutnya: ${nx ? fmtTime(nx) : '-'} · berjalan otomatis selama aplikasi terbuka` : 'Nonaktif — centang untuk menjadwalkan')
          + (c.lastError ? ` · gagal terakhir: ${c.lastError.slice(0, 80)}` : '');
      card.appendChild(line);
    });
  });

  // ------------------------------------------------------------------ sketch geometry (for text-only models)
  const sketchGeo = [];
  function initSketchGeo() {
    const canvas = document.getElementById('sketch-canvas');
    if (!canvas || typeof sketchState === 'undefined') return;
    let cur = null;
    const pos = (e) => { const r = canvas.getBoundingClientRect(); return { x: Math.round((e.clientX - r.left) * (canvas.width / r.width)), y: Math.round((e.clientY - r.top) * (canvas.height / r.height)) }; };
    canvas.addEventListener('pointerdown', (e) => {
      const p = pos(e);
      if (sketchState.tool === 'text') {
        setTimeout(() => { const lbl = sketchState.labels[sketchState.labels.length - 1]; if (lbl) sketchGeo.push({ tool: 'text', x: p.x, y: p.y, text: lbl }); }, 0);
        return;
      }
      cur = { tool: sketchState.tool, x1: p.x, y1: p.y, x2: p.x, y2: p.y, minX: p.x, minY: p.y, maxX: p.x, maxY: p.y, color: sketchState.color };
    }, true);
    canvas.addEventListener('pointermove', (e) => {
      if (!cur) return;
      const p = pos(e);
      cur.x2 = p.x; cur.y2 = p.y;
      cur.minX = Math.min(cur.minX, p.x); cur.minY = Math.min(cur.minY, p.y); cur.maxX = Math.max(cur.maxX, p.x); cur.maxY = Math.max(cur.maxY, p.y);
    }, true);
    const end = () => { if (cur) { sketchGeo.push(cur); cur = null; } };
    canvas.addEventListener('pointerup', end, true);
    canvas.addEventListener('pointercancel', end, true);
    const undo = document.getElementById('sketch-undo-btn');
    if (undo) undo.addEventListener('click', () => { sketchGeo.pop(); }, true);
    const clear = document.getElementById('sketch-clear-btn');
    if (clear) clear.addEventListener('click', () => { sketchGeo.length = 0; }, true);
  }
  function describeSketch(canvas, mode) {
    const W = canvas.width; const H = canvas.height;
    const pct = (v, t) => Math.round((v / t) * 100);
    const lines = sketchGeo.map((g, i) => {
      if (g.tool === 'text') return `${i + 1}. label "${g.text}" di (${pct(g.x, W)}%, ${pct(g.y, H)}%)`;
      if (g.tool === 'rect') {
        const x = Math.min(g.x1, g.x2); const y = Math.min(g.y1, g.y2);
        return `${i + 1}. kotak x=${pct(x, W)}% y=${pct(y, H)}% lebar=${pct(Math.abs(g.x2 - g.x1), W)}% tinggi=${pct(Math.abs(g.y2 - g.y1), H)}%`;
      }
      if (g.tool === 'arrow') return `${i + 1}. panah dari (${pct(g.x1, W)}%, ${pct(g.y1, H)}%) ke (${pct(g.x2, W)}%, ${pct(g.y2, H)}%)`;
      if (g.tool === 'eraser') return `${i + 1}. hapus area (${pct(g.minX, W)}%-${pct(g.maxX, W)}%, ${pct(g.minY, H)}%-${pct(g.maxY, H)}%)`;
      return `${i + 1}. coretan bebas di area x ${pct(g.minX, W)}%-${pct(g.maxX, W)}%, y ${pct(g.minY, H)}%-${pct(g.maxY, H)}%`;
    });
    return `[Sketsa whiteboard ${W}x${H}px · mode ${mode} · ${sketchGeo.length} elemen, koordinat dalam % dari kiri-atas]\n${lines.join('\n') || '(kanvas kosong)'}`;
  }

  // ------------------------------------------------------------------ images for vision models
  /** Turns the newest user message into OpenAI-style multimodal content when the model accepts images. */
  function withImages(payload, files) {
    const imgs = (files || []).filter((f) => f && f.isImage && /^data:image\//.test(f.dataUrl || ''));
    if (!imgs.length) return payload;
    const info = modelInfo(state.config.activeModel);
    const preset = (typeof getAllProviders === 'function' ? getAllProviders() : []).find((p) => p.id === state.config.provider);
    if (!info || !info.vision || (preset && preset.protocol === 'anthropic')) return payload;
    for (let i = payload.length - 1; i >= 0; i--) {
      if (payload[i].role !== 'user') continue;
      payload[i] = { role: 'user', content: [{ type: 'text', text: textOf(payload[i].content) }, ...imgs.slice(0, 4).map((f) => ({ type: 'image_url', image_url: { url: f.dataUrl } }))] };
      break;
    }
    return payload;
  }

  // ------------------------------------------------------------------ boot
  migrate();
  window.pzAI = {
    isConnected, httpReady, notConnectedReason, notConnectedReply, showSetup,
    detect, autoConnect, connectTo, connectWithKey, onProviderSelected, afterSave,
    complete, verifyModel, mergeModels, rankModels, modelForPhase, orchestratorStep, staticChecks,
    delegate, formatDelegate, parseCron, cronMatches, nextRun, tickCron, runCron,
    describeSketch, withImages, textOf, status
  };
  refreshUi();
  initSketchGeo();
  // Find a real model at startup (main process probes localhost; the UI never blocks on it).
  setTimeout(() => { autoConnect({ silent: false }).catch(() => {}); }, 300);
})();
