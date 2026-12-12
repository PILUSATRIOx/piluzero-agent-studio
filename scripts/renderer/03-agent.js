/**
 * Agent with real computer access: /cmd and /launch, the agent loop, sturdier model streaming, tool cards.
 */
module.exports = ({ patch, patchEdge, patchRegex }) => {
// ---------------------------------------------------------------------------
// 6. Device control slash commands (/cmd, /launch) via the native bridge.
//    (/run is already the JS sandbox command of the web app, so OS commands use /cmd.)
// ---------------------------------------------------------------------------
patch('/cmd & /launch commands',
`      if (txt === '/ls' || txt.startsWith('/ls ')) {`,
`      if (txt.startsWith('/cmd ') || txt.startsWith('/launch ')) {
        const isLaunch = txt.startsWith('/launch ');
        const arg = txt.slice(isLaunch ? 8 : 5).trim();
        const toolName = isLaunch ? 'device_launch_app' : 'device_run_command';
        const perms = getSystemPermissions();
        if (!perms.deviceControl) {
          toolResults.push({ tool: toolName, input: { target: arg }, output: { error: 'Izin Operasi & Kontrol Device dinonaktifkan di Params.' } });
        } else if (window.piluzeroDesktop && typeof window.piluzeroDesktop.runCommand === 'function') {
          try {
            const res = isLaunch ? await window.piluzeroDesktop.launchApp(arg) : await window.piluzeroDesktop.runCommand(arg);
            toolResults.push({ tool: toolName, input: { target: arg, mode: modeNow }, output: res });
          } catch (err) {
            toolResults.push({ tool: toolName, input: { target: arg }, output: { error: err.message } });
          }
        } else {
          toolResults.push({ tool: toolName, input: { target: arg }, output: { error: 'Kontrol device hanya tersedia di software desktop PILUZERO.' } });
        }
      }
      if (txt === '/ls' || txt.startsWith('/ls ')) {`);

patch('slash registry: /cmd /launch /ls /read /write',
`      { cmd: '/delegate ', usage: '/delegate Tugas A; Tugas B', desc: 'Jalankan sub-agent paralel dari daftar custom Agents.' }
    ];`,
`      { cmd: '/delegate ', usage: '/delegate Tugas A; Tugas B', desc: 'Jalankan sub-agent paralel dari daftar custom Agents.' },
      { cmd: '/ls ', usage: '/ls <folder>', desc: 'Desktop: daftar isi folder komputer (izin File & Folder).' },
      { cmd: '/read ', usage: '/read <path file>', desc: 'Desktop: baca isi file komputer (izin File & Folder).' },
      { cmd: '/write ', usage: '/write <path> | <isi>', desc: 'Desktop: tulis file ke komputer (approval sesuai mode).' },
      { cmd: '/cmd ', usage: '/cmd <perintah OS>', desc: 'Desktop: jalankan perintah OS (izin Kontrol Device, konfirmasi Tanya/Auto).' },
      { cmd: '/launch ', usage: '/launch <aplikasi | file | URL>', desc: 'Desktop: buka aplikasi, file, atau URL (izin Kontrol Device).' }
    ];`);

// WebGPU: Chromium ignores powerPreference on Windows and logs a console warning about it.
patch('webgpu adapter request (no powerPreference warning on Windows)',
  `const adapter = await navigator.gpu.requestAdapter({ powerPreference: 'high-performance' });`,
  `const adapter = await navigator.gpu.requestAdapter(/Windows/.test(navigator.userAgent) ? undefined : { powerPreference: 'high-performance' });`);

// Sketch whiteboard snapshots the canvas on every stroke (undo history) -> tell Chromium.
patch('sketch canvas willReadFrequently',
`      if (!modal || !canvas) return;
      const ctx = canvas.getContext('2d');`,
`      if (!modal || !canvas) return;
      const ctx = canvas.getContext('2d', { willReadFrequently: true });`);

// The desktop app is served from app://piluzero (not file:/localhost). It talks to 9Router / Ollama /
// any http://localhost endpoint directly (the main process removes CORS), so treat it as local.
patch('desktop counts as local runtime (ping / sync / chat to 9Router & Ollama)',
`    function isRunningLocally() {
      const p = window.location.protocol;
      const h = window.location.hostname;
      return p === 'file:' || h === 'localhost' || h === '127.0.0.1' || h === '0.0.0.0';
    }`,
`    function isRunningLocally() {
      if (window.piluzeroDesktop && window.piluzeroDesktop.isDesktop) return true;
      const p = window.location.protocol;
      const h = window.location.hostname;
      return p === 'file:' || h === 'localhost' || h === '127.0.0.1' || h === '0.0.0.0';
    }`);

patch('provider help text (desktop: no CORS, no Local Bridge needed)',
`                Endpoint <code class="font-mono">https://</code> publik langsung jalan di sini. Untuk <strong>9Router / Ollama lokal</strong> bebas CORS, unduh <strong>Local Bridge (.mjs)</strong> lalu jalankan <code class="font-mono">node run-piluzero.mjs</code>.`,
`                Software desktop PILUZERO terhubung langsung ke endpoint <code class="font-mono">https://</code> maupun <strong>9Router / Ollama lokal</strong> (<code class="font-mono">http://localhost</code>) tanpa blokir CORS — Local Bridge (.mjs) tidak diperlukan.`);

patch('connection diagnosis tip (desktop)',
`                  2) Jika diblokir CORS browser, klik <strong>Local Bridge (.mjs)</strong> di kanan atas, taruh sefolder dengan HTML ini, lalu jalankan <code>node run-piluzero.mjs</code> dan buka <code>http://localhost:3099</code>.`,
`                  2) Cek port &amp; path: 9Router <code>http://localhost:20128/v1</code>, Ollama <code>http://localhost:11434/v1</code>. Untuk Ollama, pastikan model sudah di-pull (<code>ollama pull qwen3:4b</code>).<br/>
                  3) Versi desktop tidak terkena CORS, jadi Local Bridge (.mjs) tidak diperlukan.`);

// Actionable hint on provider errors (401 = missing/wrong API key, network = server not running).
patch('provider error hint',
'        asstMsg.content = `Koneksi **${state.config.provider.toUpperCase()}** tertahan:\\n\\n> ${err.message}\\n\\nGunakan mode **Built-in Simulator** di tab **Providers & Deploy** untuk pengujian langsung di sini, atau masukkan endpoint publik \\`https://\\`.`;',
[
  "        const pzErrMsg = String(err && err.message || '');",
  '        const pzHint = /\\b(401|403)\\b|api key|unauthori[sz]ed|invalid_api_key/i.test(pzErrMsg)',
  "          ? 'Server menolak autentikasi — isi **API Key / Token** provider ini di tab **Providers & Deploy** (untuk 9Router: buat key di dashboard 9Router), lalu klik **Simpan Konfigurasi**.'",
  '          : /failed to fetch|ECONNREFUSED|ERR_CONNECTION|NetworkError|net::/i.test(pzErrMsg)',
  "            ? 'Server tidak bisa dihubungi — pastikan 9Router / Ollama sedang berjalan dan URL + port di **Providers & Deploy** benar (9Router: `http://localhost:20128/v1`, Ollama: `http://localhost:11434/v1`), lalu klik **Test Ping**.'",
  "            : /kosong|empty|stream error|api error|\\b(429|5\\d\\d)\\b|quota|rate.?limit|all (providers|models)|combo/i.test(pzErrMsg)",
  "              ? 'Semua provider di combo ini sedang gagal / habis kuota. Coba combo lain (mis. **best-fast**) atau cek status provider di dashboard 9Router, lalu kirim ulang.'",
  "              : 'Cek model / combo, URL endpoint, dan API key di tab **Providers & Deploy**, lalu klik **Test Ping**.';",
  '        asstMsg.content = `Koneksi **${state.config.provider.toUpperCase()}** tertahan:\\n\\n> ${pzErrMsg}\\n\\n${pzHint}`;'
].join('\n'));

// ---------------------------------------------------------------------------
// 6b. Desktop Agent Tools: the live model gets real computer access (agent loop in
//     desktop/agent/tools.js) + sturdier OpenAI-compatible parsing for reasoning combos.
// ---------------------------------------------------------------------------
patch('chat live call -> desktop agent loop',
"          const liveRes = await callLiveHttpsModel(payload, (partial) => {",
"          const liveRes = await (window.pzAgentTools ? (fn) => window.pzAgentTools.call(payload, asstMsg, fn) : (fn) => callLiveHttpsModel(payload, fn))((partial) => {");

// A streaming request the server takes but never starts answering (a router stuck on one provider) fails
// after pzNoResponseMs with err.pzNoResponse; callLiveHttpsModel then sends it once more without that limit
// (same as no_response_ms in core/piluzero_core/llm.py). Non-streaming answers start only once fully
// written, so they never get the limit.
patch('model request: no-response limit parameter',
"    async function callSingleModelRequest(url, modelName, messagesPayload, onDelta) {",
"    async function callSingleModelRequest(url, modelName, messagesPayload, onDelta, pzNoResponseMs) {");

patch('retry without sampling params when a reasoning model rejects them',
"      const res = await fetch(url, { method: 'POST', headers, body: JSON.stringify(body), signal: streamAbortController.signal });",
[
  "      const pzPost = async () => {",
  "        if (!(wantStream && pzNoResponseMs > 0)) return fetch(url, { method: 'POST', headers, body: JSON.stringify(body), signal: streamAbortController.signal });",
  "        const pzFuse = new AbortController();",
  "        const pzTimer = setTimeout(() => pzFuse.abort(), pzNoResponseMs);",
  "        try {",
  "          return await fetch(url, { method: 'POST', headers, body: JSON.stringify(body), signal: AbortSignal.any([streamAbortController.signal, pzFuse.signal]) });",
  "        } catch (pzE) {",
  "          if (pzFuse.signal.aborted && !streamAbortController.signal.aborted) {",
  "            const pzErr = new Error(`timeout: server belum mulai menjawab dalam ${Math.round(pzNoResponseMs / 1000)} detik`);",
  "            pzErr.pzNoResponse = true;",
  "            throw pzErr;",
  "          }",
  "          throw pzE;",
  "        } finally { clearTimeout(pzTimer); }",
  "      };",
  "      let res = await pzPost();",
  "      if (res.status === 400) {",
  "        const pzBadTxt = await res.clone().text().catch(() => '');",
  "        if (/temperature|top_p|max_tokens|unsupported|not supported/i.test(pzBadTxt)) {",
  "          delete body.temperature; delete body.top_p;",
  "          if (/max_tokens/i.test(pzBadTxt)) { body.max_completion_tokens = body.max_tokens; delete body.max_tokens; }",
  "          res = await pzPost();",
  "        }",
  "      }",
  // Images go only to models that report vision support; if the server still refuses them,
  // resend the same conversation as text instead of failing the chat.
  "      if (!res.ok && [400, 413, 415, 422].includes(res.status) && Array.isArray(body.messages) && body.messages.some((pzM) => Array.isArray(pzM.content))) {",
  "        const pzImgTxt = await res.clone().text().catch(() => '');",
  "        if (res.status === 413 || /image|vision|multimodal|image_url|content.*(type|array)|too large|payload/i.test(pzImgTxt)) {",
  "          body.messages = body.messages.map((pzM) => Array.isArray(pzM.content) ? { ...pzM, content: pzM.content.map((pzP) => pzP.type === 'text' ? pzP.text : '[gambar terlampir - model ini tidak menerima input gambar]').join('\\n') } : pzM);",
  "          res = await pzPost();",
  "        }",
  "      }"
].join('\n'));

patch('fallback chain: send again once when the server does not start answering',
"          return await callSingleModelRequest(chatUrl, candidateModel, messagesPayload, onDelta);",
[
  "          const pzFuseMs = Number(window.pzNoResponseMs) > 0 ? Number(window.pzNoResponseMs) : 90000;",
  "          try {",
  "            return await callSingleModelRequest(chatUrl, candidateModel, messagesPayload, onDelta, pzFuseMs);",
  "          } catch (pzE) {",
  "            if (!pzE || !pzE.pzNoResponse) throw pzE;",
  "            showToast(`${candidateModel} belum mulai menjawab dalam ${Math.round(pzFuseMs / 1000)} detik, dikirim ulang...`);",
  "            return await callSingleModelRequest(chatUrl, candidateModel, messagesPayload, onDelta);",
  "          }"
].join('\n'));

patch('SSE: track stream error events',
"        let fullReasoning = '';",
"        let fullReasoning = '';\n        let pzStreamErr = null;");

patch('SSE: capture error payloads',
"              const evt = JSON.parse(payload);",
"              const evt = JSON.parse(payload);\n              if (evt && evt.error && !(evt.choices && evt.choices.length)) pzStreamErr = evt.error;");

patch('SSE: accept delta.reasoning (OpenRouter / 9Router style)',
"                if (delta.reasoning_content) fullReasoning += delta.reasoning_content;",
"                if (delta.reasoning_content) fullReasoning += delta.reasoning_content;\n                else if (typeof delta.reasoning === 'string') fullReasoning += delta.reasoning;");

patch('SSE: surface stream errors instead of an empty reply',
"        const parsed = parseThinkBlocks(fullContent);",
[
  "        if (pzStreamErr && !fullContent) {",
  "          const pzE = new Error('Stream error: ' + (typeof pzStreamErr === 'string' ? pzStreamErr : (pzStreamErr.message || JSON.stringify(pzStreamErr))).slice(0, 220));",
  "          pzE.status = Number(pzStreamErr.code || pzStreamErr.status) || 502;",
  "          throw pzE;",
  "        }",
  "        const parsed = parseThinkBlocks(fullContent);"
].join('\n'));

patch('non-stream: SSE body fallback (routers that stream even when stream:false)',
"      const data = await res.json();\n      const msgObj = data.choices && data.choices[0] && data.choices[0].message;",
[
  "      const pzRawBody = await res.text();",
  "      let data;",
  "      try { data = JSON.parse(pzRawBody); } catch (pzJsonErr) {",
  "        let pzC = '', pzR = '', pzSErr = null;",
  "        pzRawBody.split('\\n').forEach((pzL) => {",
  "          pzL = pzL.trim();",
  "          if (!pzL.startsWith('data:')) return;",
  "          const pzP = pzL.slice(5).trim();",
  "          if (!pzP || pzP === '[DONE]') return;",
  "          try {",
  "            const pzE = JSON.parse(pzP);",
  "            if (pzE.error) pzSErr = pzE.error;",
  "            const pzCh = pzE.choices && pzE.choices[0];",
  "            const pzD = pzCh && (pzCh.delta || pzCh.message);",
  "            if (pzD) {",
  "              if (pzD.reasoning_content) pzR += pzD.reasoning_content; else if (typeof pzD.reasoning === 'string') pzR += pzD.reasoning;",
  "              if (pzD.content) pzC += pzD.content;",
  "            }",
  "          } catch (_) {}",
  "        });",
  "        if (!pzC && !pzR && !pzSErr) throw new Error('Respons server tidak valid: ' + pzRawBody.slice(0, 160));",
  "        data = (pzSErr && !pzC) ? { error: pzSErr } : { model: modelName, choices: [{ message: { role: 'assistant', content: pzC, reasoning_content: pzR } }] };",
  "      }",
  "      const msgObj = data.choices && data.choices[0] && data.choices[0].message;"
].join('\n'));

patch('non-stream: accept message.reasoning + error bodies',
"      const rawReasoning = (msgObj && msgObj.reasoning_content) || '';",
[
  "      if (!msgObj && data && data.error) {",
  "        const pzE = new Error('API error: ' + (typeof data.error === 'string' ? data.error : (data.error.message || JSON.stringify(data.error))).slice(0, 220));",
  "        pzE.status = Number(data.error.code || data.error.status) || 502;",
  "        throw pzE;",
  "      }",
  "      const rawReasoning = (msgObj && (msgObj.reasoning_content || (typeof msgObj.reasoning === 'string' ? msgObj.reasoning : ''))) || '';"
].join('\n'));

// Agent runs need room to write whole files in one reply: the agent loop raises the floor.
patch('max_tokens floor for agent runs (OpenAI-compatible)',
"        top_p: state.config.topP,\n        max_tokens: state.config.maxTokens,\n        stream: wantStream",
"        top_p: state.config.topP,\n        max_tokens: Math.max(Number(state.config.maxTokens) || 0, window.pzAgentMinTokens || 0) || state.config.maxTokens,\n        stream: wantStream");
patch('max_tokens floor for agent runs (Anthropic native)',
"body: JSON.stringify({ model: modelName, max_tokens: state.config.maxTokens, temperature: state.config.temperature,",
"body: JSON.stringify({ model: modelName, max_tokens: Math.max(Number(state.config.maxTokens) || 0, window.pzAgentMinTokens || 0) || state.config.maxTokens, temperature: state.config.temperature,");

// The browser permission also gates the agent's web search / page reading.
patch('perm label: Browser & Internet',
'<div class="font-mono text-[10px] font-semibold text-ink">Browser Eksternal</div>\n                  <div class="text-[10px] text-inkMuted leading-tight">Buka &amp; kendalikan browser sistem (Chrome/Edge)</div>',
'<div class="font-mono text-[10px] font-semibold text-ink">Browser &amp; Internet</div>\n                  <div class="text-[10px] text-inkMuted leading-tight">Browser sistem + web search &amp; baca halaman oleh agen</div>');
patch('perm toast label: Browser & Internet',
"bindPerm('perm-ext-browser-toggle', 'externalBrowser', 'Browser Eksternal');",
"bindPerm('perm-ext-browser-toggle', 'externalBrowser', 'Browser & Internet');");

// Tool results: one compact, collapsible "Aktivitas Agen" timeline per reply (desktop/agent/activity.js).
patch('tool results -> agent activity timeline',
"        const toolsHtml = (m.tools && m.tools.length) ? m.tools.map(tr => `",
"        const toolsHtml = (window.pzRenderTools && m.tools && m.tools.length) ? window.pzRenderTools(m) : (m.tools && m.tools.length) ? m.tools.map(tr => `");

// Tool cards: real status (OK / GAGAL / DITOLAK) instead of a fixed "OK".
patch('tool card status',
"              <span>Tool Executed // ${escapeHtml(tr.tool)}</span>\n              <span class=\"text-inkMuted\">OK</span>",
"              <span>Tool Executed // ${escapeHtml(tr.tool)}</span>\n              ${tr.output && tr.output.denied ? '<span class=\"text-rust\">DITOLAK</span>' : (tr.output && (tr.output.ok === false || tr.output.error)) ? '<span class=\"text-rust\">GAGAL</span>' : '<span class=\"text-inkMuted\">OK</span>'}");
};
