/**
 * Real AI only: no simulator, demo models or template replies; Eval, Arena, Orchestrator, voice, remote and
 * sketch use the connected model.
 */
module.exports = ({ patch, patchEdge, patchRegex }) => {
// ---------------------------------------------------------------------------
// 6c. Real AI only: no simulator, no demo models, no keyword-template replies.
//     Connection, detection, orchestrator phases, /delegate and cron live in
//     desktop/ai/connection.js; these patches route the web app's code paths there.
// ---------------------------------------------------------------------------
patch('provider: simulator -> not connected',
"      { id: 'simulator', badge: 'SIM', protocol: 'sim', name: 'Simulator', endpoint: '', defaultModel: 'pilus-1.5-pro', fallback: 'pilus-1.5-pro, satri-4.0, sang-penjaga-r1' },",
"      { id: 'none', badge: 'OFF', protocol: 'none', name: 'Belum terhubung', endpoint: '', defaultModel: '', fallback: '' },");
patch('provider: 9Router on this computer',
"endpoint: 'https://your-9router-vps.example.com/v1/chat/completions', defaultModel: 'combo/pilus-auto', fallback: 'satri-4.0, qwen3-4b, claude-3.7-sonnet' },",
"endpoint: 'http://localhost:20128/v1/chat/completions', defaultModel: '', fallback: '' },");
patch('provider: Ollama on this computer + LM Studio',
"      { id: 'ollama', badge: 'OLL', protocol: 'openai', name: 'Ollama Local', endpoint: 'https://your-ollama-tunnel.example.com/v1/chat/completions', defaultModel: 'qwen3:4b', fallback: 'qwen3:4b, satri-4.0:latest, llama3.2:latest' },",
"      { id: 'ollama', badge: 'OLL', protocol: 'openai', name: 'Ollama Local', endpoint: 'http://localhost:11434/v1/chat/completions', defaultModel: '', fallback: '' },\n      { id: 'lmstudio', badge: 'LMS', protocol: 'openai', name: 'LM Studio', endpoint: 'http://localhost:1234/v1/chat/completions', defaultModel: '', fallback: '' },");
patchRegex('no demo model list', /    const DEFAULT_MODELS = \[\n[\s\S]*?\n    \];\n/,
  '    const DEFAULT_MODELS = []; // filled from the server that is really connected (desktop/ai/connection.js)\n');
patch('agent Architect: uses the active model', "role: 'Web & Code Systems', model: 'pilus-1.5-pro',", "role: 'Web & Code Systems', model: '',");
patch('agent Electro-IoT: uses the active model', "role: '3-Phase, ESP32 & SCADA', model: 'satri-4.0',", "role: '3-Phase, ESP32 & SCADA', model: '',");
patch('agent QA: uses the active model', "role: 'Eval, Audit & Changelog', model: 'sang-penjaga-r1',", "role: 'Eval, Audit & Changelog', model: '',");
patch('agent card: model label', "${escapeHtml(ag.role)} · ${escapeHtml(ag.model)}</div>", "${escapeHtml(ag.role)} · ${escapeHtml(ag.model || 'model aktif')}</div>");
patch('agent toast: model label', "showToast(`Agent \"${ag.name}\" aktif (${ag.model})`);", "showToast(`Agent \"${ag.name}\" aktif (${ag.model || state.config.activeModel || 'model aktif'})`);");
patch('sample cron starts disabled (cron really runs now)',
"prompt: 'Kembalikan JSON ringkas status routing 9Router dan fallback chain hari ini.', enabled: true,",
"prompt: 'Kembalikan JSON ringkas status routing 9Router dan fallback chain hari ini.', enabled: false,");
patch('default state: not connected', "          provider: 'simulator',\n          activeModel: 'pilus-1.5-pro',", "          provider: 'none',\n          activeModel: '',");
patch('default state: no demo fallback chain', "          fallbackChain: 'satri-4.0, qwen3-4b, claude-3.7-sonnet',", "          fallbackChain: '',");
patch('missing provider -> not connected', "if (!state.config.provider) state.config.provider = 'simulator';", "if (!state.config.provider) state.config.provider = 'none';");
patch('toolkit sample data: real model ids', '{ model: "satri-4.0", ms: 280, tok: 145 },', '{ model: "llama3.2:3b", ms: 280, tok: 145 },');
patch('toolkit sample data: real model ids (2)', '{ model: "pilus-1.5-pro", ms: 410, tok: 310 },', '{ model: "gemma3:4b", ms: 410, tok: 310 },');
patch('toolkit json sample', '{"brand":"PILUZERO","model":"satri-4.0","router":"9router","fallback":["qwen3-4b","claude-3.7-sonnet"],"active":true}',
  '{"brand":"PILUZERO","model":"qwen3:4b","router":"9router","fallback":["llama3.2:3b"],"active":true}');

// Static labels that claimed a simulator / demo model.
patch('label: voice model', '<div id="voice-modal-model" class="font-serif text-2xl leading-none mt-0.5 text-ink">pilus-1.5-pro</div>', '<div id="voice-modal-model" class="font-serif text-2xl leading-none mt-0.5 text-ink">-</div>');
patch('label: nav mode badge', 'border border-borderCol">SIM</span>', 'border border-borderCol">OFF</span>');
patch('label: provider chip', 'border border-borderCol text-rust">SIM</span>', 'border border-borderCol text-rust">OFF</span>');
patch('label: active model', 'max-w-[130px] sm:max-w-[190px]">pilus-1.5-pro</span>', 'max-w-[130px] sm:max-w-[190px]">Belum terhubung</span>');
patch('label: picker provider', '<span id="picker-provider-label" class="text-rust">SIMULATOR</span>', '<span id="picker-provider-label" class="text-rust">BELUM TERHUBUNG</span>');
patch('label: composer hint', '<span id="composer-endpoint-hint">Provider: Built-in Simulator</span>', '<span id="composer-endpoint-hint">Provider: belum terhubung</span>');
patch('label: orchestrator engine', 'text-ink">ENGINE: SIMULATOR</span>', 'text-ink">ENGINE: BELUM TERHUBUNG</span>');
patch('label: config mode pill', 'border border-ink bg-surfaceAlt">SIMULATOR</span>', 'border border-ink bg-surfaceAlt">BELUM TERHUBUNG</span>');
patch('label: model id input', 'class="archival-input w-full px-3 py-2 text-xs font-mono" value="pilus-1.5-pro" />', 'class="archival-input w-full px-3 py-2 text-xs font-mono" value="" placeholder="ID model dari server, mis. best-fast atau qwen2.5:3b" />');
patch('label: fallback chain placeholder', 'placeholder="satri-4.0, qwen3-4b, claude-3.7-sonnet, llama-3.3-70b"', 'placeholder="Model cadangan dipisah koma (opsional)"');
patch('label: provider family', '9Router · Ollama · Simulator', '9Router · Ollama · LM Studio');
patch('model picker: honest provider hint',
"        state.config.provider === 'simulator'\n          ? 'Provider: Built-in Simulator (Siap 9Router / Ollama / HTTPS)'\n          : `Provider: ${preset.name} · ${state.config.activeModel}`;",
"        (window.pzAI && !window.pzAI.isConnected())\n          ? 'Provider: belum terhubung - gunakan Deteksi di atas kolom chat'\n          : `Provider: ${preset.name} · ${state.config.activeModel}`;");
patch('provider grid: no "not connected" tile',
"      document.getElementById('provider-preset-grid').innerHTML = getAllProviders().map(p => {",
"      document.getElementById('provider-preset-grid').innerHTML = getAllProviders().filter(p => p.id !== 'none').map(p => {");
patch('provider tile: detect + verify a real model',
"        state.config.apiKey = (state.config.providerKeys && state.config.providerKeys[p.id]) || '';\n        safeSave(state); renderModelConfigView(); renderModelPicker(); showToast(`Provider diatur ke ${p.name}`);",
"        state.config.apiKey = (state.config.providerKeys && state.config.providerKeys[p.id]) || '';\n        safeSave(state); renderModelConfigView(); renderModelPicker(); showToast(`Provider diatur ke ${p.name}`);\n        if (window.pzAI) window.pzAI.onProviderSelected(p);");
patchRegex('sync models: full real list with capabilities',
  /            arr\.slice\(0, 24\)\.forEach\(item => \{\n[\s\S]*?\n            \}\);\n/,
  [
    "            added = window.pzAI ? window.pzAI.mergeModels(arr, state.config.provider) : 0;",
    "            if (!state.config.activeModel && window.pzAI) {",
    "              const pzRanked = window.pzAI.rankModels({ id: state.config.provider, models: arr });",
    "              if (pzRanked[0]) { state.config.activeModel = pzRanked[0]; document.getElementById('cfg-model-id').value = pzRanked[0]; }",
    "            }",
    ""
  ].join('\n'));
patch('save config: no demo model fallback', "state.config.activeModel = document.getElementById('cfg-model-id').value.trim() || 'pilus-1.5-pro';", "state.config.activeModel = document.getElementById('cfg-model-id').value.trim() || '';");
patch('save config: verify the saved model for real', "        showToast('Konfigurasi provider tersimpan');", "        showToast('Konfigurasi provider tersimpan');\n        if (window.pzAI) window.pzAI.afterSave();");

// Chat: a real model answers, or the user is told plainly that none is connected.
patch('chat: live call only when a real model is configured',
"        const useLiveApi = state.config.provider !== 'simulator' && state.config.provider !== 'webgpu' && !isDirectSlash;",
"        const useLiveApi = !isDirectSlash && (window.pzAI ? window.pzAI.httpReady() : !['simulator', 'none', 'webgpu'].includes(state.config.provider));");
patch('chat: honest reply when no model is connected',
"        } else {\n          const sim = generateSimulatedReply(userMsg.content, currentFiles, toolResults);",
"        } else if (!isDirectSlash) {\n          asstMsg.content = window.pzAI ? window.pzAI.notConnectedReply() : 'Belum ada model AI yang terhubung.';\n          if (window.pzAI) window.pzAI.showSetup();\n        } else {\n          const sim = generateSimulatedReply(userMsg.content, currentFiles, toolResults);");
patchRegex('chat: local tool results shown at once (no fake typing delay)',
  /          await new Promise\(r => setTimeout\(r, 220\)\);\n[\s\S]*?            asstMsg\.content = sim\.content;\n          \}\n/,
  '          ttftMs = Math.round(performance.now() - tStart);\n          asstMsg.content = sim.content;\n          asstMsg.pzLocal = true;\n');
patch('chat: not-connected reply is not a model run',
"          asstMsg.content = window.pzAI ? window.pzAI.notConnectedReply() : 'Belum ada model AI yang terhubung.';",
"          asstMsg.content = window.pzAI ? window.pzAI.notConnectedReply() : 'Belum ada model AI yang terhubung.';\n          asstMsg.pzLocal = true;");
patch('chat: WebGPU-not-loaded reply is not a model run',
"          if (!localAiState.engine) {\n            asstMsg.content = `**WebGPU Local AI** belum dimuat",
"          if (!localAiState.engine) {\n            asstMsg.pzLocal = true;\n            asstMsg.content = `**WebGPU Local AI** belum dimuat");
patch('chat: connection error is not a model run',
"        showToast('Endpoint belum dapat diakses', 'error');\n      } finally {",
"        asstMsg.pzLocal = true;\n        showToast('Endpoint belum dapat diakses', 'error');\n      } finally {");
// Stop button: the text the model already wrote stays, marked as stopped — not a "connection" error.
patch('chat: Stop keeps the partial answer (1/2)',
"        const pzErrMsg = String(err && err.message || '');",
"        if (err && err.name === 'AbortError' && streamCancelFlag) {\n" +
"          const pzSoFar = String(asstMsg.content || '').trim();\n" +
"          asstMsg.content = (pzSoFar ? pzSoFar + '\\n\\n' : '') + '_Dihentikan._';\n" +
"        } else {\n" +
"        const pzErrMsg = String(err && err.message || '');");
patch('chat: Stop keeps the partial answer (2/2)',
"        asstMsg.pzLocal = true;\n        showToast('Endpoint belum dapat diakses', 'error');\n      } finally {",
"        asstMsg.pzLocal = true;\n        showToast('Endpoint belum dapat diakses', 'error');\n        }\n      } finally {");
patch('chat: telemetry only for real model output (no 150 ms floor)',
"        const totalSec = Math.max(0.15, (performance.now() - tStart) / 1000);\n        const tokens = estimateTokens(asstMsg.content);\n        asstMsg.streaming = false;\n        asstMsg.telemetry = { ttftMs: ttftMs || Math.round(totalSec * 1000), tokens, tps: Math.round(tokens / totalSec) };\n        recordTelemetry('Chat', asstMsg.model || state.config.activeModel, asstMsg.telemetry.ttftMs, tokens, asstMsg.telemetry.tps);",
[
  "        const totalSec = Math.max(0.001, (performance.now() - tStart) / 1000);",
  "        const tokens = estimateTokens(asstMsg.content);",
  "        asstMsg.streaming = false;",
  "        if (asstMsg.pzLocal) {",
  "          asstMsg.telemetry = null; // no model ran: there is no TTFT or tok/s to report",
  "        } else {",
  "          asstMsg.telemetry = { ttftMs: ttftMs || Math.round(totalSec * 1000), tokens, tps: Math.round(tokens / totalSec) };",
  "          recordTelemetry('Chat', asstMsg.model || state.config.activeModel, asstMsg.telemetry.ttftMs, tokens, asstMsg.telemetry.tps);",
  "        }"
].join('\n'));
patch('chat: images go to vision models',
"          const liveRes = await (window.pzAgentTools ? (fn) => window.pzAgentTools.call(payload, asstMsg, fn) : (fn) => callLiveHttpsModel(payload, fn))((partial) => {",
"          if (window.pzAI) window.pzAI.withImages(payload, currentFiles);\n          const liveRes = await (window.pzAgentTools ? (fn) => window.pzAgentTools.call(payload, asstMsg, fn) : (fn) => callLiveHttpsModel(payload, fn))((partial) => {");

// Local tools keep their real results; every keyword template after them is removed.
patch('local tool formatter heading', '    // ---------- BUILT-IN SIMULATOR ENGINE ----------', '    // ---------- LOCAL TOOL RESULT FORMATTER (real local tool output only; no simulated replies) ----------');
patch('local tool reasoning line',
"        `Routing aktif: ${state.config.provider.toUpperCase()} -> ${model} (temp=${state.config.temperature}).`,",
"        'Alat lokal dijalankan langsung di perangkat ini (tanpa model AI).',");
patchRegex('/delegate result: real sub-agent answers',
  /        if \(hitTool\.tool === 'delegate_task'\) \{\n[\s\S]*?\n        \}\n/,
  "        if (hitTool.tool === 'delegate_task') {\n          return { reasoning, content: window.pzAI ? window.pzAI.formatDelegate(hitTool.output) : JSON.stringify(hitTool.output) };\n        }\n");
patchRegex('remove keyword-template replies',
  /\n      if \(forceJson && !lower\.includes\('html'\) && !lower\.includes\('komponen'\)\) \{[\s\S]*?\n    \}\n\n    \/\/ ---------- 9ROUTER \/ OLLAMA \/ OPENAI-COMPATIBLE CLIENT ----------/,
  [
    '',
    '      // No keyword templates: anything that is not a local tool result needs a real model.',
    "      return { reasoning, content: toolResults.length ? '### Hasil alat lokal\\n\\n```json\\n' + JSON.stringify(toolResults.map(t => ({ tool: t.tool, input: t.input, output: t.output })), null, 2).slice(0, 8000) + '\\n```' : (window.pzAI ? window.pzAI.notConnectedReply() : 'Belum ada model AI yang terhubung.') };",
    '    }',
    '',
    '    // ---------- 9ROUTER / OLLAMA / OPENAI-COMPATIBLE CLIENT ----------'
  ].join('\n'));
patchRegex('/delegate: real parallel sub-agent model calls',
  /      \} else if \(txt\.startsWith\('\/delegate '\)\) \{\n[\s\S]*?toolResults\.push\(\{ tool: 'delegate_task', input: \{ parallel_workers: workers\.length \}, output: \{ workers \} \}\);/,
  [
    "      } else if (txt.startsWith('/delegate ')) {",
    "        const pzSubtasks = txt.slice(10).split(';').map(x => x.trim()).filter(Boolean);",
    "        const pzDel = window.pzAI ? await window.pzAI.delegate(pzSubtasks) : { error: 'Modul AI belum siap.', workers: [] };",
    "        toolResults.push({ tool: 'delegate_task', input: { parallel_workers: pzSubtasks.length, subtasks: pzSubtasks }, output: pzDel });"
  ].join('\n'));

// Eval Bench + A/B Arena: real model calls and real latency only.
patchRegex('arena: real model calls only',
  /        if \(state\.config\.provider !== 'simulator' && \(isRunningLocally\(\) \|\| !isLocalOrPlainHttp\(state\.config\.endpointUrl\)\)\) \{\n          try \{\n            const res = await callLiveHttpsModel\(\[[\s\S]*?\n        const ms = Math\.max\(60, Math\.round\(performance\.now\(\) - t0\)\);/,
  [
    '        try {',
    '          const res = await window.pzAI.complete([',
    "            { role: 'system', content: buildEffectiveSystemPrompt(persona.prompt) },",
    "            { role: 'user', content: prompt }",
    '          ], { model: modelId });',
    "          content = res.content || '';",
    "        } catch (e) { content = 'ERROR: ' + e.message; }",
    '        const ms = Math.max(1, Math.round(performance.now() - t0));'
  ].join('\n'));
patchRegex('eval: real model calls only',
  /      if \(state\.config\.provider !== 'simulator' && \(isRunningLocally\(\) \|\| !isLocalOrPlainHttp\(state\.config\.endpointUrl\)\)\) \{\n        try \{\n          const evalRes[\s\S]*?\n      const ms = Math\.max\(80, Math\.round\(performance\.now\(\) - t0\)\);/,
  [
    '      try {',
    '        const evalRes = await window.pzAI.complete([',
    "          { role: 'system', content: buildEffectiveSystemPrompt() },",
    "          { role: 'user', content: ev.prompt }",
    '        ]);',
    "        out = evalRes.content || '';",
    "      } catch (e) { out = 'ERROR: ' + e.message; }",
    '      const ms = Math.max(1, Math.round(performance.now() - t0));'
  ].join('\n'));
patch('arena selectors: no crash without models',
"      const prevA = mA.value || state.models[0].id;\n      const prevB = mB.value || (state.models[1] ? state.models[1].id : state.models[0].id);\n      const modelOpts = state.models.map(m => `<option value=\"${escapeHtml(m.id)}\">${escapeHtml(m.id)}</option>`).join('');",
"      const pzArenaModels = state.models.length ? state.models : [{ id: state.config.activeModel || '' }];\n      const prevA = mA.value || pzArenaModels[0].id;\n      const prevB = mB.value || (pzArenaModels[1] ? pzArenaModels[1].id : pzArenaModels[0].id);\n      const modelOpts = pzArenaModels.map(m => `<option value=\"${escapeHtml(m.id)}\">${escapeHtml(m.id || 'Belum ada model terhubung')}</option>`).join('');");

// Mission Orchestrator: four real model phases (plan -> design -> build -> QA) with automatic checks.
patch('orchestrator: phase models from the connected server',
"    function selectBestModelForPhase(phaseId, goal) {\n",
"    function selectBestModelForPhase(phaseId, goal) {\n      if (window.pzAI) return window.pzAI.modelForPhase(phaseId, goal);\n");
patch('orchestrator: reset failure flags', "      orchState.cancelled = false;\n", "      orchState.cancelled = false;\n      orchState.failed = false;\n      orchState.qaFailed = false;\n");
patchRegex('orchestrator: every phase is a real model call',
  /          let stepOut = '';\n          if \(state\.config\.provider === 'webgpu' && localAiState\.engine && i === 2\) \{[\s\S]*?\n          outputs\.push\(\{ title: st\.title, agent: st\.agent, text: stepOut \}\);\n          st\.status = 'VERIFIED';\n          renderOrchSteps\(\);\n          appendOrchLog\('VERIFIED', /,
  [
    '          const pzStep = await window.pzAI.orchestratorStep(i, st, goal, outputs);',
    '          if (orchState.cancelled) break;',
    "          const stepOut = pzStep.text || '';",
    '          if (pzStep.failed) {',
    "            st.status = 'FAILED';",
    '            renderOrchSteps();',
    "            appendOrchLog('GAGAL', pzStep.reason, '#B04125');",
    '            orchState.failed = true;',
    '            orchState.cancelled = true;',
    '            break;',
    '          }',
    '          outputs.push({ title: st.title, agent: st.agent, text: stepOut });',
    "          st.status = pzStep.verdict === 'fail' ? 'FAILED' : 'VERIFIED';",
    '          renderOrchSteps();',
    "          appendOrchLog(pzStep.verdict === 'fail' ? 'QA GAGAL' : 'VERIFIED', "
  ].join('\n'));
patch('orchestrator: honest completion badge',
"          document.getElementById('orch-phase-badge').textContent = 'MISSION COMPLETE';\n          appendOrchLog('DONE', 'Seluruh tahap misi berhasil diverifikasi. Walkthrough & Artifact siap!', '#39FF14');",
"          document.getElementById('orch-phase-badge').textContent = orchState.qaFailed ? 'QA: PERLU PERBAIKAN' : 'MISSION COMPLETE';\n          appendOrchLog(orchState.qaFailed ? 'QA' : 'DONE', orchState.qaFailed ? 'Misi selesai, tetapi Verification Gate menemukan masalah - lihat catatan QA di walkthrough.' : 'Seluruh tahap lulus verifikasi. Walkthrough & Artifact siap!', orchState.qaFailed ? '#B04125' : '#39FF14');");
patch('orchestrator: failed vs stopped',
"          document.getElementById('orch-phase-badge').textContent = 'STOPPED';\n          appendOrchLog('STOPPED', 'Eksekusi misi dihentikan pengguna.', '#B04125');",
"          document.getElementById('orch-phase-badge').textContent = orchState.failed ? 'MISSION FAILED' : 'STOPPED';\n          if (!orchState.failed) appendOrchLog('STOPPED', 'Eksekusi misi dihentikan pengguna.', '#B04125');\n          setAgentMood('idle');");
patch('orchestrator: FAILED step style',
"          : (st.status === 'RUNNING' ? 'bg-rust text-surface border-ink' : 'bg-surfaceAlt text-inkMuted border-borderCol');",
"          : (st.status === 'RUNNING' ? 'bg-rust text-surface border-ink' : (st.status === 'FAILED' ? 'bg-surface text-rust border-rust' : 'bg-surfaceAlt text-inkMuted border-borderCol'));");

// Telegram: the in-app command runner is real (same handler as the bot), so call it that.
patch('remote: local command runner title', 'Uji Simulasi Perintah Telegram (Tanpa Token)', 'Jalankan Perintah Remote di Aplikasi Ini (Tanpa Telegram)');
patch('remote: local command runner button', 'uppercase">Simulasikan</button>', 'uppercase">Jalankan</button>');
patch('remote: listener hint', '(atau gunakan tombol Simulasikan)', '(atau jalankan perintah langsung di aplikasi)');
patch('remote: local run label + toast',
"        await handleIncomingRemoteCommand(cmd, 'TG-SIM');\n        showToast('Perintah simulasi Telegram dieksekusi');",
"        await handleIncomingRemoteCommand(cmd, 'LOKAL');\n        showToast('Perintah remote dijalankan di aplikasi ini');");
patch('remote: empty log text', 'Uji perintah simulasi atau aktifkan Telegram Listener.', 'Jalankan perintah lokal atau aktifkan Telegram Listener.');

// LAN remote (desktop/remote/remote-lan.js + src/remote-server.js): a real server, a strong token, honest card text.
patchRegex('remote: 96-bit pairing token (was 6 chars of Math.random)',
  /'PZ-' \+ Math\.random\(\)\.toString\(36\)\.slice\(2, 8\)\.toUpperCase\(\)/g,
  "('PZ-' + Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => b.toString(16).padStart(2, '0')).join('').toUpperCase())");
patch('remote: reset token updates the LAN server, token not shown in full',
  "        renderRemoteQR();\n        pushRemoteLog('QR', `Token pairing diperbarui: ${state.remote.pairToken}`, 'OK');\n        showToast(`Token baru: ${state.remote.pairToken}`);",
  "        renderRemoteQR();\n        if (window.pzRemote) window.pzRemote.tokenChanged();\n        pushRemoteLog('QR', `Token pairing baru (...${state.remote.pairToken.slice(-4)}); HP yang lama harus scan ulang QR`, 'OK');\n        showToast('Token pairing baru dibuat. HP yang sudah terhubung harus scan ulang QR.');");
patch('remote: preview toast without token',
  "        showToast(`Mode Remote Chat aktif (Pair: ${state.remote.pairToken})`);",
  "        showToast('Mode Remote Chat aktif');");
patch('remote: tunnel field label', 'mb-1">Host URL (LAN IP / Tunnel HTTPS)</label>', 'mb-1">URL Tunnel HTTPS (opsional)</label>');
patch('remote: tunnel field placeholder',
  'placeholder="https://piluzero.domain-anda.com atau http://192.168.1.10:3099"',
  'placeholder="Kosongkan untuk Wi-Fi yang sama; isi bila memakai tunnel ke port server LAN"');
patch('remote: LAN server status line',
  '                    <div>\n                      <div class="font-mono text-[10px] uppercase tracking-widest text-inkMuted mb-1">Direct Remote Chat URL</div>',
  '                    <div id="qr-lan-status" class="font-mono text-[10px] uppercase tracking-widest text-inkMuted">Server LAN mati</div>\n                    <div>\n                      <div class="font-mono text-[10px] uppercase tracking-widest text-inkMuted mb-1">Direct Remote Chat URL</div>');
patch('remote: LAN server toggle button',
  '                      <button id="qr-copy-link-btn" class="archival-btn px-2.5 py-1.5 font-mono text-[10px] uppercase">Salin Link</button>',
  '                      <button id="qr-lan-toggle-btn" class="archival-btn-ink px-2.5 py-1.5 font-mono text-[10px] uppercase">Aktifkan Server LAN</button>\n                      <button id="qr-copy-link-btn" class="archival-btn px-2.5 py-1.5 font-mono text-[10px] uppercase">Salin Link</button>');
patch('remote: preview button is secondary',
  'class="archival-btn-ink px-2.5 py-1.5 font-mono text-[10px] uppercase">Preview Remote Chat</button>',
  'class="archival-btn px-2.5 py-1.5 font-mono text-[10px] uppercase">Preview Remote Chat</button>');
patch('remote: honest pairing instructions',
  'dalam tampilan remote minimalis. Jalankan <code class="font-mono">node run-piluzero.mjs</code> agar link LAN lokal otomatis bisa diakses dari HP satu Wi-Fi.',
  'dalam tampilan remote minimalis. Klik <strong>Aktifkan Server LAN</strong>, lalu scan dari HP yang terhubung ke Wi-Fi yang sama. Perintah dari HP dijalankan agen di komputer ini (kartu persetujuan tetap muncul di sini) dan jawabannya dikirim balik ke HP. Saat pertama aktif, Windows bisa meminta izin firewall: pilih jaringan <em>Private</em>. Pakai hanya di Wi-Fi pribadi.');
// Boot intro: it is drawn with requestAnimationFrame, which Windows pauses while the window is covered by
// another window or minimised. Once the app is ready, never keep the studio locked behind a paused intro.
patch('intro: finish even when the window is covered (rAF paused)',
  "          pzIntroState.stageText = 'PILUZERO STUDIO SIAP!';\n",
  "          pzIntroState.stageText = 'PILUZERO STUDIO SIAP!';\n          const pzReadyAt = Date.now();\n          const pzIntroGuard = setInterval(() => {\n            if (!pzIntroState.active) { clearInterval(pzIntroGuard); return; }\n            if (document.visibilityState === 'hidden' || Date.now() - pzReadyAt > 9000) { clearInterval(pzIntroGuard); finishPzIntro(); }\n          }, 400);\n");
// Voice dictation (desktop/chat/voice.js): microphone -> Whisper / audio model of the connected server.
patch('voice: mic button title', 'title="Dikte Suara (Web Speech API)"', 'title="Dikte suara: rekam mikrofon lalu transkripsi dengan model Whisper / audio dari server yang terhubung"');
patch('voice: studio hint', 'Klik "Mulai Bicara" atau kirim uji suara di bawah.', 'Klik "Mulai Bicara", bicara, lalu klik "Selesai Bicara". Atau ketik di kolom bawah.');
patch('remote: no placeholder LAN address in the web fallback',
  "          base = 'http://192.168.1.10:3099/';",
  "          return ''; // desktop: desktop/remote/remote-lan.js builds the real LAN link");
patch('remote: no fake QR pattern when the QR library is missing',
  "      // Deterministic offline visual fallback matrix when CDN unavailable\n",
  "      box.innerHTML = '<div class=\"px-3 text-center font-mono text-[10px] uppercase text-inkMuted\">Pustaka QR tidak termuat</div>';\n      return;\n");

// Auto-Spec: real RAM / CPU / GPU / VRAM from Windows (browsers cap RAM at 8 GB and hide VRAM).
patch('hardware: real spec from the OS',
"      hw.cores = navigator.hardwareConcurrency || 4;\n      if (typeof navigator.deviceMemory === 'number' && navigator.deviceMemory > 0) {\n        hw.ramGb = navigator.deviceMemory;\n        hw.ramExact = true;\n      } else {",
[
  "      hw.cores = navigator.hardwareConcurrency || 4;",
  "      let pzSpec = null;",
  "      try { pzSpec = window.piluzeroDesktop && window.piluzeroDesktop.systemSpec ? await window.piluzeroDesktop.systemSpec() : null; } catch (_) { pzSpec = null; }",
  "      if (pzSpec && pzSpec.ramGb) {",
  "        hw.ramGb = Math.round(pzSpec.ramGb);",
  "        hw.ramExactGb = pzSpec.ramGb;",
  "        hw.ramExact = true;",
  "        hw.cores = pzSpec.cpuThreads || hw.cores;",
  "        hw.cpuModel = pzSpec.cpuShort || pzSpec.cpuModel || '';",
  "        hw.osGpuName = pzSpec.gpuName || '';",
  "        hw.vramGb = pzSpec.vramGb || 0;",
  "        hw.discreteGpu = !!pzSpec.discreteGpu;",
  "        hw.gpus = pzSpec.gpus || [];",
  "      } else if (typeof navigator.deviceMemory === 'number' && navigator.deviceMemory > 0) {",
  "        hw.ramGb = navigator.deviceMemory;",
  "        hw.ramExact = false;",
  "      } else {"
].join('\n'));
patch('hardware: OS GPU name + VRAM',
"      // Classify Device Tier & Auto-Select Best Model\n      const isDiscrete = /rtx|gtx|radeon rx|apple m[1-4]|arc a|quadro/i.test(hw.gpuName);\n      if (hw.webgpuAvailable && (hw.ramGb >= 16 || (isDiscrete && hw.maxBufferGb >= 1.5))) {",
[
  "      if (hw.osGpuName) hw.gpuName = hw.osGpuName + (hw.vramGb ? ` · ${hw.vramGb} GB VRAM` : '') + (hw.webgpuAvailable ? '' : ' (tanpa WebGPU)');",
  "      // Classify Device Tier & Auto-Select Best Model (real VRAM when the OS reports it)",
  "      const isDiscrete = hw.discreteGpu === true || /rtx|gtx|radeon rx|apple m[1-4]|arc a|quadro/i.test(hw.gpuName);",
  "      if (hw.webgpuAvailable && (hw.ramGb >= 16 || (isDiscrete && (hw.vramGb ? hw.vramGb >= 6 : hw.maxBufferGb >= 1.5)))) {"
].join('\n'));
patch('hardware: exact RAM label',
"      if (rcEl) rcEl.textContent = `${hw.ramExact ? '' : '~'}${hw.ramGb} GB RAM · ${hw.cores} Threads`;",
"      if (rcEl) { rcEl.textContent = `${hw.ramExact ? (hw.ramExactGb || hw.ramGb) : '~' + hw.ramGb} GB RAM · ${hw.cores} Threads`; rcEl.title = hw.cpuModel || ''; }");

// Sketch-to-Code: real image analysis + exact shape geometry for the model.
patch('sketch send: async',
"      document.getElementById('sketch-send-btn').addEventListener('click', () => {",
"      document.getElementById('sketch-send-btn').addEventListener('click', async () => {");
patch('sketch send: real geometry + real image analysis',
"          content: `[Whiteboard Sketch PNG · mode=${mode} · strokes=${sketchState.shapes.length} · labels=${sketchState.labels.join(', ') || 'none'}]`,\n          isImage: true,\n          dataUrl,\n          vision: { width: canvas.width, height: canvas.height, sceneHint: `Whiteboard sketch (${mode})`, brightnessPct: 92, contrast: 'High', dominantColors: ['#FAF5EC', sketchState.color], brightestRegion: 'Canvas Paper', darkestRegion: 'Ink Strokes' }",
"          content: window.pzAI ? window.pzAI.describeSketch(canvas, mode) : `[Whiteboard Sketch PNG · mode=${mode}]`,\n          isImage: true,\n          dataUrl,\n          vision: await analyzeImageDataUrl(dataUrl, fname)");

// Built-in browser tags: <browser_open> only shows a page to the user (nothing is read back to the model),
// so the prompt says exactly that, and a reply made only of an action tag never leaves an empty bubble.
patch('browser tags: honest prompt',
'Kamu bebas membuka atau membaca halaman dengan menyertakan <browser_open url="https://..." /> atau <browser_read url="https://..." />.',
'Kamu bisa menampilkan halaman ke pengguna di browser bawaan dengan <browser_open url="https://..." />. Tag ini hanya membuka halaman untuk dilihat pengguna; isinya tidak dikirim balik kepadamu${state.tools.desktopAgent !== false && window.pzAgentTools ? \' (untuk membaca isi halaman, pakai alat pz_fetch)\' : \'\'}.');
patch('browser tags: remember the opened url',
"        if (!isDirectSlash && asstMsg.content && window.piluzeroBrowser) {",
"        let pzOpenedUrl = '';\n        if (!isDirectSlash && asstMsg.content && window.piluzeroBrowser) {");
patch('browser tags: opened url',
"            window.piluzeroBrowser.open(boMatch[1]);",
"            window.piluzeroBrowser.open(boMatch[1]);\n            pzOpenedUrl = boMatch[1];");
patch('reply made only of action tags: say what was done',
"        registerArtifactsFromContent(asstMsg.content, thread.title);",
[
  "        // A reply that was only an action tag (<browser_open>, <skill_create>) would otherwise leave an empty bubble.",
  "        if (!isDirectSlash && !String(asstMsg.content || '').trim()) {",
  "          const pzDid = [];",
  "          if (pzOpenedUrl) pzDid.push(`membuka ${pzOpenedUrl} di browser bawaan`);",
  "          (asstMsg.tools || []).filter((t) => t && t.tool === 'hermes_auto_skill' && t.output).forEach((t) => pzDid.push(`skill \"${t.output.skill}\" ${t.output.action === 'created' ? 'dibuat' : 'diperbarui'} (Hermes Auto-Learn)`));",
  "          asstMsg.content = pzDid.length ? '_Sang Penjaga ' + pzDid.join(', ') + '._' : '_Model tidak mengirim jawaban teks._';",
  "        }",
  "        registerArtifactsFromContent(asstMsg.content, thread.title);"
].join('\n'));
};
