/**
 * AI and data of the studio: saved state in a file, one memory, documents that are really read, slash commands that
 * report their errors, and no made-up numbers or rule templates where the model should answer.
 */
module.exports = ({ patch, patchBetween, edit }) => {
  // ---- saved state: a file without a size limit (src/state-store.js)
  patch('load the state from its file',
    `        const raw = localStorage.getItem(STORAGE_KEY) || localStorage.getItem('piluzero_agent_studio_v2');
        return raw ? pzMapSecrets(JSON.parse(raw), pzUnsealValue) : null;`,
    `        const d = window.piluzeroDesktop;
        const raw = (d && d.stateLoad && d.stateLoad()) || localStorage.getItem(STORAGE_KEY) || localStorage.getItem('piluzero_agent_studio_v2');
        return raw ? pzMapSecrets(JSON.parse(raw), pzUnsealValue) : null;`);
  patch('save the state to its file',
    `      try { localStorage.setItem(STORAGE_KEY, JSON.stringify(pzMapSecrets(data, pzSealValue))); } catch (e) {}
    }`,
    `      const d = window.piluzeroDesktop;
      if (!d || !d.stateSave) { try { localStorage.setItem(STORAGE_KEY, JSON.stringify(pzMapSecrets(data, pzSealValue))); } catch (e) {} return; }
      _pzSave.data = data;
      if (!_pzSave.timer) _pzSave.timer = setTimeout(pzFlushState, 250);
    }
    const _pzSave = { data: null, timer: 0 };
    function pzFlushState(closing) {
      clearTimeout(_pzSave.timer);
      _pzSave.timer = 0;
      if (!_pzSave.data) return;
      const failed = (why) => showToast('Riwayat gagal disimpan: ' + why, 'error');
      const text = JSON.stringify(pzMapSecrets(_pzSave.data, pzSealValue));
      _pzSave.data = null;
      if (closing === true) { const why = window.piluzeroDesktop.stateSaveSync(text); if (why) failed(why); } else window.piluzeroDesktop.stateSave(text).then(() => { localStorage.removeItem(STORAGE_KEY); localStorage.removeItem('piluzero_agent_studio_v2'); }, (e) => failed(e.message)); // the copy of an older version is in the file now
    }
    window.addEventListener('pagehide', () => pzFlushState(true));
    window.addEventListener('beforeunload', () => pzFlushState(true));`);

  patch('no conversations left is not a first start',
    '    if (!state.threads || !state.threads.length) state = createDefaultState();',
    "    if (!state.config) state = createDefaultState();\n    if (!state.threads || !state.threads.length) state.threads = [{ id: 'thr_' + Date.now(), title: 'Sesi Baru', updatedAt: Date.now(), pinned: false, messages: [] }]; // settings, keys and the Hub used to be lost here");

  // ---- memory: the file PILUZERO-MEMORY.md is the one store (desktop/ai/memory.js)
  patchBetween('no invented memories', '    const DEFAULT_MEMORIES = [\n', '    const DEFAULT_AGENTS = [', '    const DEFAULT_MEMORIES = []; // filled from PILUZERO-MEMORY.md (desktop/ai/memory.js)\n\n');
  patch('/remember saves to the file',
    `          state.memories.unshift({ id: 'mem_' + Date.now(), text: fact });
          updateHubBadge();`,
    `          await window.pzMemory.add(fact);
          updateHubBadge();`);
  patch('Hub: add a memory',
    `        state.memories.unshift({ id: 'mem_' + Date.now(), text: txt });
        inp.value = '';
        safeSave(state); renderHubDrawer(); updateContextMeter(); showToast('Memori ditambahkan');`,
    `        inp.value = '';
        window.pzMemory.add(txt).then(() => { renderHubDrawer(); updateContextMeter(); showToast('Memori ditambahkan'); }, (err) => { inp.value = txt; showToast('Memori gagal disimpan: ' + err.message, 'error'); });`);
  patch('Hub: delete a memory',
    `        state.memories = state.memories.filter(m => m.id !== del.getAttribute('data-del-mem'));
        safeSave(state); renderHubDrawer(); updateContextMeter();`,
    `        window.pzMemory.remove(del.getAttribute('data-del-mem')).then(() => { safeSave(state); renderHubDrawer(); updateContextMeter(); }, (err) => showToast('Memori gagal dihapus: ' + err.message, 'error'));`);

  // ---- system prompt: say what is true for this call; the agent's own block (agent/tools.js) adds tools and permissions
  patchBetween('no claim of computer access in calls without tools', "      const perms = state.permissions || { fileSystem: true, externalBrowser: true, deviceControl: true };\n      const grantedList = [];", "      if (state.tools.browserBridge && typeof window.piluzeroBrowser !== 'undefined') {", '');
  patch('browser tag only without the agent',
    "      if (state.tools.browserBridge && typeof window.piluzeroBrowser !== 'undefined') {",
    "      if (state.tools.browserBridge && typeof window.piluzeroBrowser !== 'undefined' && !(state.tools.desktopAgent !== false && window.pzAgentTools)) {");
  patch('self-learning through the studio tool',
    "        sys += '\\n\\n[Hermes Self-Learning Protocol]: Jika pengguna",
    "        if (state.tools.desktopAgent !== false && window.pzStudio) sys += '\\n\\n[Hermes Self-Learning Protocol]: Jika pengguna memberi aturan kerja berulang, preferensi format, atau alur teknis untuk sesi berikutnya, simpan sebagai skill (pz_studio action=\"skill_save\" bila alat itu tersedia).';\n        else sys += '\\n\\n[Hermes Self-Learning Protocol]: Jika pengguna");

  // ---- web pages are read on this computer (the address used to be sent to a reader service on the internet)
  patchBetween('/fetch reads the page itself', "      try {\n        const res = await fetch('https://r.jina.ai/' + url);", "      } catch (err) {\n        return { ok: false, url, error: err.message };",
    `      try {
        const r = await window.piluzeroDesktop.webFetch(url);
        if (!r.ok) throw new Error('HTTP ' + r.status);
        const text = String(r.text || '').slice(0, 24000);
        return { ok: true, url: r.url || url, title: r.title || '', chars: text.length, tokensEst: estimateTokens(text), excerpt: text.slice(0, 1200), fullText: text };
`);
  patch('http pages (localhost) can be read too',
    "      if (!/^https:\\/\\//i.test(url)) {\n        return { ok: false, url, error: 'Gunakan URL publik berawalan https://' };",
    "      if (!/^https?:\\/\\//i.test(url)) {\n        return { ok: false, url, error: 'Gunakan URL berawalan https:// atau http://' };");
  patchBetween('a page that cannot be read says so', "          try {\n            const res = await fetch('https://r.jina.ai/' + target);", '        }\n      };\n\n      // 5. Approval Gate',
    `          const r = await fetchWebUrlBridge(target);
          if (r.ok) return { url: r.url, title: r.title || '', text: r.fullText.slice(0, 6000) };
          return { url: target, title: '', text: '', error: 'Isi halaman tidak terbaca: ' + r.error };
`);
  patch('browse card: error instead of a made-up excerpt (1)',
    "output: { opened_in_drawer: true, url: pageData.url, title: pageData.title || '', excerpt: pageData.text ? pageData.text.slice(0, 2600) : 'Halaman dibuka di Browser Bawaan.' }",
    "output: { opened_in_drawer: true, url: pageData.url, title: pageData.title || '', excerpt: pageData.text.slice(0, 2600), error: pageData.error }");
  patch('browse card: error instead of a made-up excerpt (2)',
    "output: { opened_in_drawer: true, url: pageData.url, excerpt: pageData.text ? pageData.text.slice(0, 2600) : 'Halaman dibuka di Browser Bawaan.' }",
    "output: { opened_in_drawer: true, url: pageData.url, excerpt: pageData.text.slice(0, 2600), error: pageData.error }");

  patch('the agent opens pages itself',
    "} else if (state.tools.browserBridge && /\\b(buka|browse|cek web|baca halaman|lihat situs)\\b/i.test(txt)",
    "} else if (state.tools.browserBridge && !(state.tools.desktopAgent !== false && window.pzStudio) && /\\b(buka|browse|cek web|baca halaman|lihat situs)\\b/i.test(txt)");
  patch('a range or a date is not a sum ("1-100" became -99)',
    "        if (/^[0-9+\\-*/().%\\s*]+$/.test(rawExpr)) {",
    "        const plain = /^[\\d.\\s/-]+$/.test(rawExpr) && !/\\b(hitung|berapa|kalkulasi|hasil|calculate)\\b|=/i.test(text) && text.trim() !== exprMatch[1].trim();\n        if (!plain && /^[0-9+\\-*/().%\\s*]+$/.test(rawExpr)) {");

  // ---- one model request of the JavaScript engine (core/piluzero_core/llm.py does the same)
  // A caller with its own stop signal (cron, sub-agents) must not take over the Stop button of the chat.
  patch('request: own stop signal', 'async function callSingleModelRequest(url, modelName, messagesPayload, onDelta, pzNoResponseMs) {\n      streamAbortController = new AbortController();',
    'async function callSingleModelRequest(url, modelName, messagesPayload, onDelta, pzNoResponseMs, pzSignal) {\n      if (!pzSignal) streamAbortController = new AbortController();\n      const pzStop = pzSignal || streamAbortController.signal;');
  edit((html) => {
    const a = html.indexOf('      const pzStop = pzSignal || streamAbortController.signal;') + 70;
    const b = html.indexOf('    async function callLiveHttpsModel(', a);
    const body = html.slice(a, b);
    if (a < 100 || b < 0 || body.split('streamAbortController.signal').length !== 5) throw new Error('request: own stop signal (2)');
    return html.slice(0, a) + body.replaceAll('streamAbortController.signal', 'pzStop') + html.slice(b);
  });
  patch('model chain: own stop signal', 'async function callLiveHttpsModel(messagesPayload, onDelta, overrideModel) {', 'async function callLiveHttpsModel(messagesPayload, onDelta, overrideModel, pzOpts) {\n      const pzSignal = pzOpts && pzOpts.signal;');
  patch('model chain: pass the signal (1)', 'messagesPayload, onDelta, pzFuseMs);', 'messagesPayload, onDelta, pzFuseMs, pzSignal);');
  patch('model chain: pass the signal (2)', 'return await callSingleModelRequest(chatUrl, candidateModel, messagesPayload, onDelta);', 'return await callSingleModelRequest(chatUrl, candidateModel, messagesPayload, onDelta, 0, pzSignal);');
  // Cloudflare Workers AI streams pieces that look like a number as JSON numbers and loses the zeros: "127.0.0.1" arrives
  // as "127..1", "0.00" as nothing, so addresses, prices and code are silently broken. Its complete answers are right.
  patch('Cloudflare models: no streaming', "      const wantStream = !!state.config.streaming && typeof onDelta === 'function';", "      let wantStream = !!state.config.streaming && typeof onDelta === 'function' && !/@cf\\//.test(String(modelName || ''));");
  patch('waiting has an end: second attempt', "          try {\n            return await callSingleModelRequest(chatUrl, candidateModel, messagesPayload, onDelta, pzFuseMs, pzSignal);\n          } catch (pzE) {\n            if (!pzE || !pzE.pzNoResponse) throw pzE;\n            showToast(`${candidateModel} belum mulai menjawab dalam ${Math.round(pzFuseMs / 1000)} detik, dikirim ulang...`);\n            return await callSingleModelRequest(chatUrl, candidateModel, messagesPayload, onDelta, 0, pzSignal);\n          }\n",
    "          for (const pzWait of [pzFuseMs, pzFuseMs * 2, 0]) { // only the last attempt may take as long as it needs\n            try {\n              return await callSingleModelRequest(chatUrl, candidateModel, messagesPayload, onDelta, pzWait, pzSignal);\n            } catch (pzE) {\n              if (!pzE || !pzE.pzNoResponse || !pzWait) throw pzE;\n              showToast(`${candidateModel} belum mulai menjawab dalam ${Math.round(pzWait / 1000)} detik, dikirim ulang...`);\n            }\n          }\n");
  patch('waiting has an end: a stream that stops', "          const { value, done } = await reader.read();\n          if (done) break;\n          buffer += decoder.decode(value, { stream: true });", "          let pzIdle;\n          const { value, done } = await (fullContent ? Promise.race([reader.read(), new Promise((_, no) => { pzIdle = setTimeout(() => { no(new Error('timeout: server tidak mengirim data selama 120 detik')); reader.cancel().catch(() => {}); }, window.pzStreamIdleMs || 120000); })]).finally(() => clearTimeout(pzIdle)) : reader.read());\n          if (done) break;\n          buffer += decoder.decode(value, { stream: true });");
  // Behind a combo the request is sent again, streamed: a combo that rotates answers with another member, and only a
  // streamed answer shows early that nothing is coming. Cloudflare once more: without streaming, with twice the time.
  patch('Cloudflare behind a combo: how often', "      const pzPost = async () => {\n        if (!(wantStream && pzNoResponseMs > 0)) return fetch(url, {", "      let pzLossyRuns = 0;\n      const pzPost = async () => {\n        const pzLimit = wantStream ? pzNoResponseMs : pzLossyRuns > 1 ? pzNoResponseMs * 2 : 0;\n        if (!(pzLimit > 0)) return fetch(url, {");
  patch('Cloudflare behind a combo: time limit', "setTimeout(() => pzFuse.abort(), pzNoResponseMs);", "setTimeout(() => pzFuse.abort(), pzLimit);");
  patch('Cloudflare behind a combo: time limit in the message', "dalam ${Math.round(pzNoResponseMs / 1000)} detik`);\n            pzErr.pzNoResponse", "dalam ${Math.round(pzLimit / 1000)} detik`);\n            pzErr.pzNoResponse");
  patch('Cloudflare behind a combo: read again', "      const contentType = (res.headers.get('content-type') || '').toLowerCase();\n      if (wantStream && res.body && contentType.includes('text/event-stream')) {", "      while (wantStream && res.body && (res.headers.get('content-type') || '').toLowerCase().includes('text/event-stream')) {");
  patch('Cloudflare behind a combo: start over without streaming (1)', '        let pzStreamErr = null;\n\n        while (true) {', '        let pzStreamErr = null;\n        let pzLossy = false;\n\n        while (!pzLossy) {');
  patch('Cloudflare behind a combo: start over without streaming (2)', '              const choice = evt.choices && evt.choices[0];\n              const delta = choice && (choice.delta || choice.message);\n              if (delta) {',
    "              const choice = evt.choices && evt.choices[0];\n              const delta = choice && (choice.delta || choice.message);\n              if ((evt && typeof evt.model === 'string' && evt.model.includes('@cf/')) || (delta && typeof delta.content === 'number')) { pzLossy = true; break; }\n              if (delta) {");
  patch('Cloudflare behind a combo: start over without streaming (3)', "        if (pzStreamErr && !fullContent) {\n          const pzE = new Error('Stream error: '",
    "        if (pzLossy) {\n          reader.cancel().catch(() => {});\n          if (++pzLossyRuns > 1) wantStream = body.stream = false;\n          res = await pzPost();\n          if (!res.ok) { const pzE = new Error(`HTTP ${res.status}: ${(await res.text().catch(() => '')).slice(0, 180) || res.statusText}`); pzE.status = res.status; throw pzE; }\n        }\n        if (!pzLossy && pzStreamErr && !fullContent) {\n          const pzE = new Error('Stream error: '");
  patch('Cloudflare behind a combo: start over without streaming (4)', "        const parsed = parseThinkBlocks(fullContent);\n        return { content: parsed.content || fullContent, reasoning: fullReasoning || parsed.reasoning, usedModel: modelName };\n      }",
    "        if (!pzLossy) {\n          const parsed = parseThinkBlocks(fullContent);\n          return { content: parsed.content || fullContent, reasoning: fullReasoning || parsed.reasoning, usedModel: modelName };\n        }\n      }");

  // ---- slash commands: shown at once, errors are answers, Stop works while they run
  patch('slash commands start the run',
    "      const txt = userMsg.content;\n      const modeNow = state.execMode || 'auto';\n",
    `      const txt = userMsg.content;
      const modeNow = state.execMode || 'auto';
      isStreaming = true; // a slow command (/delegate, /browse, /learn) must not let a second message in
      streamCancelFlag = false;
      document.getElementById('stop-stream-btn').classList.remove('hidden');
      document.getElementById('send-btn').classList.add('hidden');
      renderChat();
      try {
`);
  patch('slash command errors are reported',
    "      const asstMsg = {\n        id: 'a_' + Date.now(),\n        role: 'assistant',\n        model: state.config.activeModel,",
    `      } catch (pzErr) {
        toolResults.push({ tool: 'slash_error', input: { command: txt.slice(0, 200) }, output: { ok: false, error: String((pzErr && pzErr.message) || pzErr).replace(/^Error invoking remote method '[^']+': (Error: )?/, '') } });
      }
      const asstMsg = {
        id: 'a_' + Date.now(),
        role: 'assistant',
        model: state.config.activeModel,`);
  patch('slash errors are local answers', "'workspace_fs_write', 'approval_gate'].includes(t.tool));", "'workspace_fs_write', 'approval_gate', 'slash_error'].includes(t.tool));");
  patch('Stop keeps its meaning after the slash part',
    "      isStreaming = true;\n      streamCancelFlag = false;\n      document.getElementById('stop-stream-btn').classList.remove('hidden');\n      document.getElementById('send-btn').classList.add('hidden');\n      setAgentMood('thinking');",
    "      setAgentMood('thinking');");
  patch('slash error text',
    "      const fsListHit = toolResults.find(t => t.tool === 'workspace_fs_list');",
    "      const errHit = toolResults.find(t => t.tool === 'slash_error');\n      if (errHit) return { reasoning, content: `**Perintah gagal:** \\`${errHit.input.command.split(' ')[0]}\\`\\n\\n> ${errHit.output.error}` };\n      const fsListHit = toolResults.find(t => t.tool === 'workspace_fs_list');");
  patch('/ls prints names', "${fsListHit.output.files.join('\\n')}", "${fsListHit.output.files.map(f => typeof f === 'string' ? f : (f.type === 'dir' ? '[DIR] ' : '      ') + f.name).join('\\n')}");
  // A skill was merged into any other one whose name it contained, and a rewritten rule that began the same was dropped
  // while the studio said "updated".
  patch('skills: same name means the same skill',
    "      const existing = state.skills.find(sk =>\n        sk.name.toLowerCase() === norm ||\n        (norm.length > 5 && (sk.name.toLowerCase().includes(norm) || norm.includes(sk.name.toLowerCase())))\n      );",
    "      const existing = state.skills.find(sk => sk.name.toLowerCase() === norm);");
  patch('skills: the new rule replaces the old one',
    "        const alreadyHas = existing.body.toLowerCase().includes(cleanBody.toLowerCase().slice(0, 32));\n        if (!alreadyHas) {\n          existing.body = existing.body.replace(/\\s+$/, '') + ' | ' + cleanBody;",
    "        if (existing.body.trim() !== cleanBody) {\n          existing.body = cleanBody;");
  patch('/learn asks the model',
    '        const res = distillSkillFromThread(hint);\n',
    '        const res = await window.pzAI.distill(hint);\n');
  patchBetween('a skill is distilled by the model, not by keyword templates', '    function inferSkillFromPromptAndTools(userText, toolResults) {', '    // ---------- MARKDOWN RENDERER', '');
  patch('no template skill after a reply',
    "          if (!learnedItems.length) {\n            const autoRes = inferSkillFromPromptAndTools(userMsg.content, toolResults);\n            if (autoRes) learnedItems.push(autoRes);\n          }\n", '');
  patch('Hub: distill button',
    `        const res = distillSkillFromThread('');
        if (!res) { showToast('Kirim minimal 1 pesan di chat agar Hermes bisa mempelajari polanya', 'error'); return; }
        showToast(\`Skill "\${res.skill.name}" (v\${res.skill.version}) berhasil dipelajari!\`);`,
    `        const btn = document.getElementById('skill-distill-btn');
        btn.disabled = true;
        showToast('Model sedang menyuling skill dari percakapan ini...');
        window.pzAI.distill('').then((res) => showToast(\`Skill "\${res.skill.name}" (v\${res.skill.version}) berhasil dipelajari!\`), (err) => showToast(err.message, 'error')).finally(() => { btn.disabled = false; });`);

  // Drawing one unbroken word of 300,000 characters (a pasted data URL) took 10 seconds at every redraw of the chat.
  patch('very long user messages are drawn shortened',
    '<div class="text-sm leading-relaxed whitespace-pre-wrap text-ink">${escapeHtml(m.content)}</div>',
    '<div class="text-sm leading-relaxed whitespace-pre-wrap text-ink">${escapeHtml(m.content.length > 12000 ? m.content.slice(0, 10000) : m.content)}${m.content.length > 12000 ? `<div class="font-mono text-[10px] text-inkMuted mt-2">… ${(m.content.length - 10000).toLocaleString(\'id-ID\')} karakter lagi tidak ditampilkan, tetapi tetap dikirim ke model.</div>` : \'\'}</div>');

  // ---- documents are converted to text (desktop/files/documents.js)
  patchBetween('attachments: documents and binary files', '          const reader = new FileReader();\n          reader.onload = () => {\n            const raw = String(reader.result || \'\').slice(0, 60000);', "      document.getElementById('file-upload-input').addEventListener('change'",
    `          let raw = '';
          try { raw = await window.pzDocs.ofFile(file); } catch (err) { showToast(\`\${file.name}: \${err.message}\`, 'error'); return; }
          const cut = raw.length > 200000;
          if (cut) raw = raw.slice(0, 200000);
          const profile = window.pzDocs.isDocument(file.name) ? null : profileStructuredData(file.name, raw);
          attachedFiles.push({ name: file.name, isImage: false, profile, content: raw + (cut ? '\\n…(dipotong di 200.000 karakter)' : '') });
          renderAttachments(); updateContextMeter();
          if (profile) showToast(\`Data Profiler: \${profile.totalRows} baris, \${profile.columns.length} kolom siap dianalisis\`);
          else if (window.pzDocs.isDocument(file.name)) showToast(\`\${file.name}: \${raw.length.toLocaleString('id-ID')} karakter teks terbaca\`);
        }
      }

`);
  patchBetween('Vault: no fake PDF reader', '    function extractReadableTextFromPdfBuffer(buf) {', '    function addDocumentToVault(name, text) {', '');
  patchBetween('Vault: files', "            if (f.name.toLowerCase().endsWith('.pdf')) {", '          } catch (err) {\n            showToast(`Gagal membaca ${f.name}`', '            addDocumentToVault(f.name, await window.pzDocs.ofFile(f));\n');
  patch('Vault: why a file failed', "            showToast(`Gagal membaca ${f.name}`, 'error');", "            showToast(`${f.name}: ${err.message}`, 'error');");
  patch('Vault: the new document is returned', "      if (!chunks.length) { showToast('Dokumen kosong atau tidak dapat dibaca teksnya', 'error'); return; }", "      if (!chunks.length) { showToast('Dokumen kosong atau tidak dapat dibaca teksnya', 'error'); return null; }");
  patch('Vault: returned after indexing', '      showToast(`"${name}" diindeks (${chunks.length} chunk) ke Knowledge Vault`);\n', '      showToast(`"${name}" diindeks (${chunks.length} chunk) ke Knowledge Vault`);\n      return doc;\n');
  patch('Vault: file types', '.pdf · .md · .txt · .csv · .json · .js · .py', '.pdf · .docx · .xlsx · .pptx · .md · .txt · .csv · .json · kode');
  patch('Vault: file picker', 'accept=".pdf,.md,.txt,.csv,.json,.js,.ts,.py,.html,.css,.xml"', 'accept=".pdf,.docx,.xlsx,.pptx,.md,.txt,.csv,.json,.js,.ts,.py,.html,.css,.xml"');

  // ---- the model knows which connection it runs on
  patch('system prompt: the connection', "      const langMap = {\n        id: 'Bahasa Indonesia',", "      if (window.pzAI) sys += window.pzAI.connectionNote();\n      const langMap = {\n        id: 'Bahasa Indonesia',");

  patch('/delegate: the files of sub-agents can be undone', "        pendingAction: consumeQueuedPendingAction(),\n", "        pendingAction: consumeQueuedPendingAction(),\n        pzRun: (toolResults.find((t) => t.output && t.output.run) || { output: {} }).output.run,\n");

  patch('Tasks: an empty field is explained', "        const inp = document.getElementById('task-new-input');\n        if (!inp.value.trim()) return;\n", "        const inp = document.getElementById('task-new-input');\n        if (!inp.value.trim()) { inp.focus(); showToast('Tulis dulu tugasnya', 'error'); return; }\n");

  // ---- Mission Orchestrator
  patch('Orchestrator: no invented speed', "telemetry: { ttftMs: 120, tokens: estimateTokens(orchState.finalWalkthrough), tps: 85 } });", 'telemetry: null });');
  patch('Orchestrator: Stop ends the running request', "addEventListener('click', () => { orchState.cancelled = true; });", "addEventListener('click', () => { orchState.cancelled = true; if (window.pzAI.stopMission) window.pzAI.stopMission(); });");

  // ---- mini chat and remote: a message sent while another reply runs is not lost
  patch('mini chat waits for the running reply',
    "        if (!txt) return;\n        inp.value = '';\n        petState.excitedUntil",
    "        if (!txt) return;\n        if (isStreaming) { showToast('Tunggu balasan yang sedang berjalan selesai dulu', 'error'); return; }\n        inp.value = '';\n        petState.excitedUntil");
  patch('remote command waits for the running reply',
    '        await sendPrompt(cmd);\n        const t = getActiveThread();\n        const last = t.messages[t.messages.length - 1];\n        reply = last',
    '        while (isStreaming) await new Promise((r) => setTimeout(r, 250));\n        await sendPrompt(cmd);\n        const t = getActiveThread();\n        const last = t.messages[t.messages.length - 1];\n        reply = last');
};
