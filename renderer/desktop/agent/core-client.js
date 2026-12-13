/**
 * PILUSZERO Desktop — the agent's brain runs in the Python core (core/piluzero_core), headless behind
 * Electron (src/core-host.js). This window stays the interface and the hands:
 *
 *   - every model call of the studio (chat, Orchestrator, /delegate, Eval / Arena, cron) goes through
 *     callLiveHttpsModel -> core `llm.chat` (fallback chain, streaming, reasoning, retries of bad params);
 *   - every agent run goes through pzAgentTools.call -> core `agent.run` (the autonomous loop and its
 *     guards); the core asks for each tool with `tool.exec` and the tool runs HERE, through the OS bridge,
 *     with the approval cards (Tanya / Auto / Turbo) and file checkpoints, exactly as before.
 *
 * If the core cannot start (no runtime), the JavaScript engine of agent-tools.js takes over, with one
 * notice, so the studio never stops working. window.pzCore reports which engine answered.
 */
(function () {
  const D = window.piluzeroDesktop;
  const T = window.pzAgentTools;
  if (!D || !D.core || !T || typeof window.callLiveHttpsModel !== 'function') return;

  const jsLive = window.callLiveHttpsModel; // reserve engine (direct fetch from this window)
  const jsCall = T.call;
  const live = new Map(); // callId -> handler
  let seq = 0;
  let warned = false;

  const pzCore = {
    lastEngine: null,
    calls: { python: 0, javascript: 0 },
    lastFallbackReason: null,
    status: () => D.core.status(),
    ensure: () => D.core.ensure()
  };
  window.pzCore = pzCore;

  D.core.onEvent((ev) => {
    const h = ev && live.get(ev.callId);
    if (h) { h(ev); return; }
    if (ev && ev.kind === 'tool') D.core.toolResult(ev.reqId, { error: 'Panggilan agen ini sudah selesai.' });
  });

  function toError(err) {
    const e = new Error((err && err.message) || 'Core Python error');
    if (err && err.code === -32001) e.name = 'AbortError';
    if (err && err.data && err.data.status != null) e.status = err.data.status;
    e.code = err && err.code;
    return e;
  }
  const unavailable = (e) => e && (e.code === 'CORE_UNAVAILABLE' || e.code === 'CORE_EXITED');

  function useJavascript(e) {
    pzCore.lastEngine = 'javascript';
    pzCore.calls.javascript++;
    pzCore.lastFallbackReason = e ? e.message : null;
    if (!warned) {
      warned = true;
      try { showToast('Core Python belum berjalan — memakai mesin cadangan JavaScript.', 'error'); } catch (_) {}
    }
  }
  function usedPython() {
    pzCore.lastEngine = 'python';
    pzCore.calls.python++;
  }

  /** One call to the core. opts: { signal, onNotify(method, params), onTool(call) -> {model, card} } */
  function run(method, params, opts) {
    const o = opts || {};
    const callId = 'pz' + Date.now().toString(36) + '-' + (++seq);
    return new Promise((resolve, reject) => {
      const done = () => {
        live.delete(callId);
        if (o.signal) o.signal.removeEventListener('abort', onAbort);
      };
      const onAbort = () => D.core.cancel(callId);
      live.set(callId, (ev) => {
        if (ev.kind === 'notify') {
          try { if (o.onNotify) o.onNotify(ev.method, ev.params || {}); } catch (_) {}
        } else if (ev.kind === 'tool') {
          Promise.resolve()
            .then(() => (o.onTool ? o.onTool(ev.call) : { error: 'Alat tidak tersedia.' }))
            .then((r) => D.core.toolResult(ev.reqId, r && typeof r === 'object'
              ? { model: typeof r.model === 'string' ? r.model : undefined, card: r.card, error: r.error }
              : { error: 'Jawaban alat tidak valid.' }),
            (err) => D.core.toolResult(ev.reqId, { error: (err && err.message) || String(err) }));
        } else if (ev.kind === 'result') {
          done();
          resolve(ev.result);
        } else if (ev.kind === 'error') {
          done();
          reject(toError(ev.error));
        }
      });
      if (o.signal) {
        if (o.signal.aborted) { live.delete(callId); reject(toError({ code: -32001, message: 'Dibatalkan pengguna.' })); return; }
        o.signal.addEventListener('abort', onAbort);
      }
      D.core.request(callId, method, params);
    });
  }

  // ------------------------------------------------------------------ connection from Providers & Deploy
  function connection() {
    const c = state.config;
    const url = normalizeChatUrl(c.endpointUrl);
    if (!url) throw new Error('URL endpoint belum diisi. Buka tab Providers & Deploy untuk mengatur URL 9Router / Ollama / API.');
    if (isLocalOrPlainHttp(url) && !isRunningLocally()) {
      throw new Error('Pratinjau ini berjalan di HTTPS sehingga koneksi langsung ke server lokal diblokir browser. Buka file HTML ini langsung di komputermu atau gunakan endpoint https://.');
    }
    const prov = getAllProviders().find((p) => p.id === c.provider);
    return {
      url,
      protocol: (prov && prov.protocol === 'anthropic') || url.includes('api.anthropic.com') ? 'anthropic' : 'openai',
      apiKey: String(c.apiKey || '').trim(),
      model: c.activeModel,
      fallbackChain: c.fallbackChain || '',
      temperature: c.temperature,
      topP: c.topP,
      maxTokens: c.maxTokens,
      streaming: !!c.streaming,
      // Tests shorten the 90 s no-response limit (window.pzNoResponseMs); unset = core default.
      noResponseMs: Number(window.pzNoResponseMs) > 0 ? Number(window.pzNoResponseMs) : undefined
    };
  }
  const fallbackToast = (model) => { try { showToast(`Fallback otomatis ke ${model}...`); } catch (_) {} };
  const noResponseToast = (p) => { try { showToast(`${p.model} belum mulai menjawab dalam ${p.seconds} detik, dikirim ulang...`); } catch (_) {} };

  // ------------------------------------------------------------------ model calls -> core llm.chat
  // opts.signal: the caller has its own way to stop (cron, sub-agents); the Stop button then leaves this call alone.
  window.callLiveHttpsModel = async function (messagesPayload, onDelta, overrideModel, opts) {
    const conn = connection();
    const own = opts && opts.signal;
    // The Stop button aborts streamAbortController; this call listens to it (a fresh one per call, as before).
    const ctrl = new AbortController();
    if (!own) streamAbortController = ctrl;
    const wantDeltas = typeof onDelta === 'function';
    try {
      const r = await run('llm.chat', {
        conn,
        messages: messagesPayload,
        model: overrideModel || null,
        minTokens: window.pzAgentMinTokens || 0,
        stream: !!state.config.streaming && wantDeltas,
        wantDeltas
      }, {
        signal: own || ctrl.signal,
        onNotify: (method, p) => {
          if (method === 'llm.delta' && wantDeltas) onDelta({ content: p.content || '', reasoning: p.reasoning || '', usedModel: p.usedModel });
          else if (method === 'llm.fallback') fallbackToast(p.model);
          else if (method === 'llm.noresponse') noResponseToast(p);
        }
      });
      usedPython();
      return { content: r.content || '', reasoning: r.reasoning || '', usedModel: r.usedModel };
    } catch (e) {
      if (!unavailable(e)) throw e;
      useJavascript(e);
      return jsLive(messagesPayload, onDelta, overrideModel, opts);
    }
  };

  // ------------------------------------------------------------------ agent runs -> core agent.run
  const agentOn = () => { try { return state.tools.desktopAgent !== false; } catch (_) { return true; } };
  const permsNow = () => { try { return getSystemPermissions(); } catch (_) { return { fileSystem: true, externalBrowser: true, deviceControl: true }; } };
  const modeNow = () => { try { return state.execMode || 'auto'; } catch (_) { return 'auto'; } };
  const userStopped = () => typeof streamCancelFlag !== 'undefined' && !!streamCancelFlag;
  const within = (p, ms, fallback) => Promise.race([p, new Promise((r) => setTimeout(() => r(fallback), ms))]);

  T.call = async function (payload, asstMsg, onDelta, opts) {
    const o = opts || {};
    if (!agentOn()) return window.callLiveHttpsModel(payload, onDelta, undefined, o);
    const st = await D.core.ensure().catch(() => null);
    if (!st || st.state !== 'ready') {
      useJavascript(new Error((st && st.error) || 'Core Python tidak tersedia.'));
      return jsCall(payload, asstMsg, onDelta, opts);
    }
    const conn = connection();
    if (o.model) conn.model = o.model;
    const info = await within(T.ready, 1500, null);
    let memoryText = '';
    try { memoryText = ((await within(D.memRead(), 1500, null)) || {}).text || ''; } catch (_) {}
    if (window.pzMemory) memoryText = window.pzMemory.missingFrom(payload[0] && payload[0].content, memoryText);

    // Checkpoint run: every file the agent writes / edits / deletes is recorded so it can be undone.
    const startedAt = Date.now();
    let runId = null;
    try { runId = o.run || (D.agentBegin ? await D.agentBegin() : null); } catch (_) {} // o.run: see agent/follow-up.js
    if (asstMsg) { asstMsg.pzRun = runId; asstMsg.pzStarted = startedAt; }
    if (!o.background) window.pzAgentMinTokens = T.AGENT_MIN_TOKENS;
    const ctx = { plan: null, instructions: new Set(), background: !!o.background, sub: !!o.sub };
    const ctrl = new AbortController();
    if (o.signal) o.signal.addEventListener('abort', () => ctrl.abort(), { once: true }); else streamAbortController = ctrl;
    const poll = o.signal ? 0 : setInterval(() => { if (userStopped() && !ctrl.signal.aborted) ctrl.abort(); }, 150);
    let r;
    try {
      r = await run('agent.run', {
        conn,
        messages: payload,
        agent: { enabled: true, permissions: permsNow(), mode: modeNow(), info, memoryText, retryWaitMs: window.pzAgentRetryWait, surface: 'desktop' }
      }, {
        signal: ctrl.signal,
        onNotify: (method, p) => {
          if (method === 'agent.delta') onDelta({ content: p.content || '', reasoning: p.reasoning || '' });
          else if (method === 'agent.cards') {
            if (asstMsg && Array.isArray(asstMsg.tools)) (p.cards || []).forEach((card) => asstMsg.tools.push(card));
            try { renderChat(); } catch (_) {}
          } else if (method === 'llm.fallback') fallbackToast(p.model);
          else if (method === 'llm.noresponse') noResponseToast(p);
        },
        onTool: (call) => T.execCall(call, ctx)
      });
      usedPython();
    } finally {
      clearInterval(poll);
      if (!o.background) window.pzAgentMinTokens = 0;
      if (runId && !o.run) { try { await D.agentEnd(runId); } catch (_) {} }
      if (asstMsg) asstMsg.pzDurationMs = Date.now() - startedAt;
    }
    if (!o.background && !o.run) T.notifyDone(r.steps, Date.now() - startedAt, asstMsg);
    return { content: r.content, reasoning: r.reasoning, usedModel: r.usedModel, steps: r.steps };
  };
})();
