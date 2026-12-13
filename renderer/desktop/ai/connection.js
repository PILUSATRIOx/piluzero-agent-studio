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

  /** What the model cannot know by itself: without it, asked "is 9Router connected?", it looked around and said no. */
  function connectionNote() {
    if (!isConnected()) return '';
    const c = state.config;
    if (c.provider === 'webgpu') return `\n\n[Koneksi AI]: Kamu berjalan lokal di GPU komputer pengguna lewat WebGPU (model ${c.activeModel}), tanpa server.`;
    let host = '';
    try { host = ' di ' + new URL(normalizeChatUrl(c.endpointUrl)).host; } catch (_) {}
    return `\n\n[Koneksi AI]: Aplikasi terhubung ke ${provName(c.provider)}${host}; model chat yang dipilih pengguna: ${c.activeModel}. Koneksi itu sedang berfungsi, karena pesan ini sampai kepadamu lewat sana.`;
  }

  function notConnectedReason() {
    const c = state.config;
    if (c.provider === 'webgpu') return 'Model WebGPU belum dimuat ke GPU (Providers & Deploy > Local AI Runner).';
    if (!c.provider || c.provider === 'none' || c.provider === 'simulator') return 'Belum ada model AI yang terhubung.';
    if (!String(c.endpointUrl || '').trim()) return `URL endpoint ${provName(c.provider)} belum diisi.`;
    if (!String(c.activeModel || '').trim()) return `Belum ada model yang dipilih untuk ${provName(c.provider)}.`;
    return '';
  }

  const portOf = (r) => { try { return new URL(r.baseUrl).port; } catch (_) { return (LOCAL_INFO[r.id] || {}).port || ''; } };
  const wantsKey = (r) => r.needsKey === true && r.keyAccepted === false;

  /** One sentence about a server that answered wrongly, not at all, or without models. An open port proves a program, not which one. */
  function sayServer(r) {
    if (r.ok) return `${r.name} berjalan, tetapi belum punya model.`;
    if (r.state === 'off') return `${r.name} tidak berjalan.`;
    if (r.state === 'busy') return `${r.name} ${r.error}, padahal port ${portOf(r)} terbuka. Mungkin sedang sibuk atau macet: klik Deteksi ulang, atau mulai ulang ${r.name}.`;
    return `${r.name} (port ${portOf(r)}): ${r.error}.`;
  }
  /** Why no server could be used. Only what was really seen: refused, silent, an error, or no models. */
  function whyNoServer(res) {
    if (!res.length) return status.detectError ? `Pemeriksaan server model gagal: ${status.detectError}` : 'Tidak ada server model yang ditemukan.';
    const there = res.filter((r) => r.state !== 'off');
    const off = res.filter((r) => r.state === 'off').map((r) => r.name);
    if (!there.length) return 'Tidak ada server model yang berjalan: 9Router (port 20128), Ollama (11434), dan LM Studio (1234) tidak menjawab.';
    const said = there.map(sayServer);
    if (off.length) said.push(`${off.join(' dan ')} tidak berjalan.`);
    return said.join(' ');
  }

  function detectSummary() {
    const r = status.results;
    if (!r) return '';
    return r.map((x) => {
      if (!x.ok) return `- **${x.name}** (port ${portOf(x)}${x.state === 'busy' ? ' terbuka' : ''}): ${x.error || 'tidak ditemukan'}`;
      if (wantsKey(x)) return `- **${x.name}**: berjalan, ${x.total} model — **butuh API key**`;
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

  function mergeModels(arr, providerId) {
    const pid = providerId || state.config.provider;
    const entries = toEntries(arr, pid);
    entries.sort((a, b) => (b.owner === 'combo') - (a.owner === 'combo'));
    const keep = entries.filter((e, i) => entries.findIndex((x) => x.id === e.id) === i);
    const prevIds = new Set((state.models || []).map((m) => m.id));
    const others = (state.models || []).filter((m) => m.pzProvider !== pid && !keep.some((k) => k.id === m.id));
    state.models = [...keep, ...others];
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
  /** opts.mustAnswer: an empty reply (some combo members do that) is asked for once more, then from the chat's model. */
  async function complete(messages, opts) {
    if (opts && opts.mustAnswer) {
      const { mustAnswer, ...rest } = opts;
      for (const model of [rest.model, rest.model, state.config.activeModel]) {
        const r = await complete(messages, { ...rest, model });
        if (String(r.content || '').trim() || (rest.signal && rest.signal.aborted)) return r;
      }
      throw new Error('model tiga kali membalas kosong. Coba combo atau model lain.');
    }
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
        const r = await callLiveHttpsModel(messages, o.onDelta || null, want, { signal: o.signal });
        return { ...r, usedModel: r.usedModel || want };
      } catch (e) {
        // A phase / sub-agent model that fails falls back to the model the user verified.
        if (want !== c.activeModel && e.name !== 'AbortError' && ![401, 403].includes(e.status)) {
          const r = await callLiveHttpsModel(messages, o.onDelta || null, c.activeModel, { signal: o.signal });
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

  // Every search, connection or provider choice gets a number. A search that waited for a slow server only goes on when
  // nothing newer was started meanwhile: it must never overwrite what the user chose while it was waiting.
  let turn = 0;

  const PATIENT = 45; // seconds (PATIENCE_MS in src/ai-detect.js)
  /**
   * The quick look found no usable server, but some accept connections and stay silent: those are waited for, and the bar
   * says so. Returns the results with the new answers filled in.
   */
  async function waitForSlow(res, ids) {
    const slow = res.filter((r) => r.state === 'busy' && (!ids || ids.includes(r.id)));
    if (!slow.length || !D || typeof D.detectAI !== 'function') return res;
    const mine = turn;
    if (!isConnected()) status.kind = 'checking';
    status.text = `${slow.map((r) => `${r.name} lambat menjawab (port ${portOf(r)} terbuka)`).join(', ')}. Masih ditunggu, paling lama ${PATIENT} detik...`;
    renderBar();
    const late = await D.detectAI({ keys: providerKeysForDetect(), only: slow.map((r) => r.id), patient: true }).catch(() => []);
    if (mine !== turn) return res;
    status.results = (status.results || res).map((r) => late.find((x) => x.id === r.id) || r);
    status.at = Date.now();
    rememberDetect();
    return status.results;
  }
  function rememberDetect() {
    window.pzLastDetect = status.results.map((r) => ({ id: r.id, ok: r.ok, state: r.state, total: r.total, needsKey: r.needsKey, keyAccepted: r.keyAccepted, error: r.error }));
  }

  let detecting = null;
  function detect() {
    if (!D || typeof D.detectAI !== 'function') return Promise.resolve([]);
    if (detecting) return detecting;
    status.kind = isConnected() ? status.kind : 'checking';
    if (status.kind === 'checking') status.text = '';
    status.detectError = '';
    renderBar();
    detecting = D.detectAI({ keys: providerKeysForDetect() }).then((res) => {
      status.results = Array.isArray(res) ? res : [];
      status.at = Date.now();
      rememberDetect();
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
    const mine = turn;
    const preferred = o.model && ranked.includes(o.model) ? [o.model, ...ranked.filter((x) => x !== o.model)] : ranked;
    for (const id of preferred.slice(0, 4)) {
      verdict = await verifyModel(id);
      if (mine !== turn) return false; // the user chose something else meanwhile: that choice stays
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
    const mine = ++turn;
    let res = await detect();
    if (mine !== turn) return isConnected();
    const c = state.config;
    // Already configured: only refresh the real model metadata of the current local provider.
    if (isConnected() && !o.force) {
      const find = () => res.find((r) => r.id === c.provider);
      // "Refresh" in the model menu: a slow server is waited for, and a list that could not be refreshed is said.
      if (o.refresh && find() && find().state === 'busy') res = await waitForSlow(res, [c.provider]);
      if (mine !== turn) return isConnected();
      const cur = find();
      if (cur && cur.ok && cur.models.length) mergeModels(cur.models, cur.id);
      else if (o.refresh && cur) toast(`Daftar model belum diperbarui: ${cur.name} ${cur.ok ? 'belum punya model' : cur.error}`, 'error');
      status.kind = 'connected';
      if (o.refresh) status.text = '';
      refreshUi();
      return true;
    }
    // keyAccepted null = the key check was not answered in time: the real test request below decides.
    const usableIn = (list) => list.filter((r) => r.ok && r.models.length && !wantsKey(r));
    let usable = usableIn(res);
    if (!usable.length) {
      res = await waitForSlow(res);
      if (mine !== turn) return isConnected();
      usable = usableIn(res);
    }
    usable.sort((a, b) => (b.id === c.provider) - (a.id === c.provider));
    for (const r of usable) {
      if (await connectTo(r, { silent: !!o.silent })) return true;
      if (mine !== turn) return isConnected();
    }
    const keyed = res.find((r) => r.ok && wantsKey(r));
    if (keyed) {
      status.kind = 'needs-key';
      status.needsKey = keyed.id;
      status.text = `${keyed.name} terdeteksi di komputer ini (${keyed.total} model) dan meminta API key.`;
    } else if (!usable.length) {
      status.kind = 'none';
      status.text = whyNoServer(res);
    }
    refreshUi();
    return false;
  }

  async function connectWithKey(providerId, key) {
    const k = String(key || '').trim();
    if (!k) { toast('Isi API key terlebih dahulu', 'error'); return false; }
    const r = (status.results || []).find((x) => x.id === providerId && x.ok);
    if (!r) { toast('Server tidak terdeteksi lagi, klik Deteksi ulang', 'error'); return false; }
    const mine = ++turn;
    status.kind = 'checking'; status.text = `Memeriksa API key ${r.name}...`; renderBar();
    const chk = D && D.checkAIKey ? await D.checkAIKey(r.baseUrl, k) : { reachable: true, keyAccepted: true };
    if (mine !== turn) return isConnected();
    if (!chk.reachable) {
      // No answer says nothing about the key: it stays in the field, ready for another try.
      status.kind = 'needs-key'; status.needsKey = providerId;
      status.text = `API key belum sempat diperiksa: ${r.name} ${chk.error || 'belum menjawab'}. Klik Hubungkan untuk mencoba lagi.`;
      renderBar();
      const inp = document.getElementById('pz-ai-key');
      if (inp) inp.value = k;
      return false;
    }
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
    const mine = ++turn;
    if (LOCAL_IDS.includes(p.id)) {
      state.config.activeModel = '';
      let res = await detect();
      if (mine !== turn) return;
      res = await waitForSlow(res, [p.id]);
      if (mine !== turn) return;
      const r = res.find((x) => x.id === p.id);
      if (!r || !r.ok) {
        status.kind = 'error';
        status.text = !r ? `${p.name} tidak ditemukan di komputer ini.`
          : r.state === 'off' ? `${p.name} tidak berjalan di komputer ini. Jalankan ${p.name} lalu klik Deteksi ulang.`
          : sayServer(r);
        toast(status.text, 'error');
        refreshUi();
        return;
      }
      if (wantsKey(r)) {
        status.kind = 'needs-key'; status.needsKey = r.id;
        status.text = `${r.name} berjalan (${r.total} model) dan meminta API key.`;
        mergeModels(r.models, r.id);
        refreshUi();
        return;
      }
      await connectTo(r);
      return;
    }
    // WebGPU: the model is loaded in Local AI Runner. Cloud preset: the user still has to supply a key; "Simpan
    // Konfigurasi" verifies it for real. Either way a search that was still waiting ends here, and so does its text.
    status.text = '';
    status.kind = isConnected() ? 'connected' : 'none';
    refreshUi();
  }

  // "Simpan Konfigurasi": prove the saved settings answer, with one tiny real request.
  async function afterSave() {
    turn++;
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
    isConnected, httpReady, connectionNote, notConnectedReason, notConnectedReply, showSetup,
    detect, autoConnect, connectTo, connectWithKey, onProviderSelected, afterSave,
    complete, verifyModel, mergeModels, rankModels, modelInfo, withImages, textOf, status,
    kit: { esc, toast, save, provName, wrapGlobal } // shared by the other modules of this folder
  };
  refreshUi();
  // Find a real model at startup (main process probes localhost; the UI never blocks on it).
  setTimeout(() => { autoConnect({ silent: false }).catch(() => {}); }, 300);
})();
