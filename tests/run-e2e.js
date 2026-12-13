/**
 * PILUSZERO desktop — end-to-end runtime verification (Playwright + Electron).
 *
 *   node tests/run-e2e.js              # against the dev tree (electron .)
 *   node tests/run-e2e.js --packaged   # against dist/win-unpacked/PILUZERO.exe
 *
 * Fails (exit 1) when any check fails OR any console error / uncaught page error occurs.
 */
const { _electron: electron } = require('playwright-core');
const http = require('http');
const path = require('path');
const fs = require('fs');
const { watchWindow, tellOutside } = require('./ui/lib');
const os = require('os');

const root = path.resolve(__dirname, '..');
const packaged = process.argv.includes('--packaged');
const outDir = path.join(root, 'tests', 'artifacts');
fs.mkdirSync(outDir, { recursive: true });

const results = [];
const consoleErrors = [];
const consoleWarnings = [];

// --- Mock OpenAI-compatible runtime that behaves like Ollama on CORS (rejects foreign Origin, no CORS headers) ---
const mockLog = { lastSystem: '' };
function startMockRuntime() {
  return new Promise((resolve) => {
    const srv = http.createServer((req, res) => {
      if (req.method === 'OPTIONS') { res.writeHead(404); res.end(); return; }
      if (req.headers.origin) { res.writeHead(403, { 'Content-Type': 'text/plain' }); res.end('origin not allowed'); return; }
      let body = '';
      req.on('data', (c) => { body += c; });
      req.on('end', () => {
        // Web pages for the agent's pz_fetch / pz_search tools.
        if (req.url.startsWith('/slow')) {
          (mockLog.slowStarts = mockLog.slowStarts || []).push(Date.now());
          setTimeout(() => { res.writeHead(200, { 'Content-Type': 'text/plain' }); res.end('SLOW-OK ' + req.url); }, 900);
          return;
        }
        if (req.url.startsWith('/page.html')) {
          res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
          res.end('<!doctype html><html><head><title>Halaman Uji PILUSZERO</title><style>.x{color:red}</style><script>alert(1)</script></head><body><h1>Judul Utama</h1><p>Paragraf &amp; isi.</p><ul><li>Poin satu</li><li>Poin dua</li></ul><a href="/docs">Dokumentasi</a><script>alert(2)</script></body></html>');
          return;
        }
        if (req.url.startsWith('/search') && /ACAK/.test(req.url)) {
          // A throttling search engine: random pages that have nothing to do with the query.
          res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
          res.end('<html><body><ol id="b_results"><li class="b_algo"><h2><a href="https://lirik.example/">Lirik Lagu A sampai Z</a></h2><p>ribuan lirik</p></li><li class="b_algo"><h2><a href="https://game.example/">Game Online Gratis</a></h2><p>main sekarang</p></li><li class="b_algo"><h2><a href="https://pdf.example/">Alat PDF Online</a></h2><p>gabung pdf</p></li></ol></body></html>');
          return;
        }
        if (req.url.startsWith('/search')) {
          const enc ='a1' + Buffer.from('https://kopi.example/harga').toString('base64').replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_');
          res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
          res.end('<html><body><ol id="b_results"><li class="b_algo"><h2><a href="https://www.bing.com/ck/a?!&amp;&amp;p=abc&amp;u=' + enc + '&amp;ntb=1">Kopi <strong>Nusantara</strong> Resmi</a></h2><div class="b_caption"><p>Harga mulai Rp 25.000 per cangkir. Baca selengkapnya</p></div></li><li class="b_algo"><h2><a href="https://kedua.example/">Hasil Kedua</a></h2><p>cuplikan dua</p></li></ol></body></html>');
          return;
        }
        // A second server that demands an API key (like 9Router with auth on) — the model list is public.
        if (req.url.startsWith('/keyed/')) {
          if (req.url.startsWith('/keyed/v1/models')) {
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ data: [{ id: 'keyed-model', owned_by: 'keyed' }] }));
            return;
          }
          const auth = String(req.headers.authorization || '');
          if (auth !== 'Bearer pz-e2e-test-key') {
            res.writeHead(401, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ error: { message: auth ? 'Invalid API key' : 'Missing API key', type: 'authentication_error' } }));
            return;
          }
          let kj = {};
          try { kj = JSON.parse(body || '{}'); } catch (_) {}
          if (kj.model !== 'keyed-model') { res.writeHead(404, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ error: { message: 'model not found' } })); return; }
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ choices: [{ index: 0, message: { role: 'assistant', content: 'KEYED-OK' } }] }));
          return;
        }
        // Speech-to-text, Whisper-style multipart upload (like 9Router's /v1/audio/transcriptions).
        if (req.url.startsWith('/v1/audio/transcriptions')) {
          const model = ((body.split('name="model"')[1] || '').trim().split(String.fromCharCode(13))[0] || '').trim();
          const hasWav = body.toLowerCase().includes('content-type: audio/wav') && body.includes('RIFF') && body.includes('WAVE');
          (mockLog.stt = mockLog.stt || []).push({ model, hasWav, multipart: String(req.headers['content-type'] || '').startsWith('multipart/form-data; boundary=') });
          res.writeHead(mockLog.sttFail ? 503 : (hasWav && model === 'mock-whisper-large-v3') ? 200 : 400, { 'Content-Type': 'application/json' });
          if (mockLog.sttFail) { res.end(JSON.stringify({ error: { message: 'whisper offline' } })); return; }
          if (!hasWav || model !== 'mock-whisper-large-v3') { res.end(JSON.stringify({ error: { message: 'Invalid multipart form data' } })); return; }
          res.end(JSON.stringify({ text: 'TRANSKRIP-MOCK nyalakan lampu teras' }));
          return;
        }
        if (req.url.startsWith('/v1/models') || req.url.startsWith('/api/tags')) {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({
            data: [
              { id: 'mock-llama', owned_by: 'mock', context_length: 32000 },
              { id: 'mock-vision', owned_by: 'mock', context_length: 32000, capabilities: { vision: true, tools: true } },
              { id: 'mock-vision-reject', owned_by: 'mock', capabilities: { vision: true } },
              { id: 'mock-embed-text', owned_by: 'mock' },
              { id: 'mock-whisper-large-v3', owned_by: 'mock' },
              { id: 'mock-audio', owned_by: 'mock', capabilities: { audioInput: true } }
            ],
            models: [{ name: 'mock-llama' }]
          }));
          return;
        }
        let wantStream = false;
        let reqJson = {};
        try { reqJson = JSON.parse(body || '{}'); wantStream = !!reqJson.stream; } catch (_) {}
        mockLog.requests = (mockLog.requests || 0) + 1;
        // Zero-token key probe from PILUSZERO's detector: an unknown model id.
        if (reqJson.model === 'pz-key-probe-model-that-does-not-exist') {
          res.writeHead(404, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: { message: 'model not found' } }));
          return;
        }
        const textOfMsg = (m) => (Array.isArray(m.content) ? m.content.map((p) => (p.type === 'text' ? p.text : '[' + p.type + ']')).join('\n') : String(m.content || ''));
        const reply = (text) => {
          if (wantStream) return sse(text.match(/[\s\S]{1,9}/g).map((c) => ({ content: c })));
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ choices: [{ index: 0, message: { role: 'assistant', content: text } }] }));
        };
        const sse = (deltas, tail) => {
          res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' });
          for (const d of deltas) res.write('data: ' + JSON.stringify({ id: 'x', object: 'chat.completion.chunk', model: reqJson.model, choices: [{ index: 0, delta: d }] }) + '\n\n');
          if (tail) res.write('data: ' + JSON.stringify(tail) + '\n\n');
          res.end('data: [DONE]\n\n');
        };
        const msgs = Array.isArray(reqJson.messages) ? reqJson.messages : [];
        const allText = msgs.map(textOfMsg).join('\n');
        // Audio-input chat model: used for dictation when no Whisper model answers.
        if (reqJson.model === 'mock-audio') {
          const aud = msgs.flatMap((m) => (Array.isArray(m.content) ? m.content.filter((p) => p.type === 'input_audio') : []));
          mockLog.audioChat = { parts: aud.length, format: aud[0] ? aud[0].input_audio.format : '', riff: aud[0] ? Buffer.from(aud[0].input_audio.data, 'base64').slice(0, 4).toString() : '' };
          // audioDrop: like 9Router routing the combo to a text-only model, which never gets the recording
          if (mockLog.audioDrop) return reply('PZ_NO_SPEECH[audio omitted: model has no audio support]');
          return reply(aud.length ? 'TRANSKRIP-AUDIO halo dari model audio' : 'MOCK-OK dari runtime lokal');
        }
        // Vision model: records the image parts it received and answers with an HTML artifact.
        if (reqJson.model === 'mock-vision' || reqJson.model === 'mock-vision-reject') {
          const imgParts = msgs.flatMap((m) => (Array.isArray(m.content) ? m.content.filter((p) => p.type === 'image_url') : []));
          if (reqJson.model === 'mock-vision-reject' && imgParts.length) {
            mockLog.visionRejected = (mockLog.visionRejected || 0) + 1;
            res.writeHead(400, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ error: { message: 'This model does not support image input (image_url).' } }));
            return;
          }
          mockLog.vision = { model: reqJson.model, images: imgParts.length, firstUrl: imgParts[0] ? String(imgParts[0].image_url.url).slice(0, 22) : '', userText: textOfMsg([...msgs].reverse().find((m) => m.role === 'user') || {}) };
          return reply('Dari sketsa: halaman dengan kotak utama.\n\n```html\n<!doctype html><html><body><header>Header</header><section class="kartu">Fitur</section><button>Daftar</button></body></html>\n```');
        }
        // Orchestrator model: answers each phase and proves it received the previous phases.
        if (reqJson.model === 'mock-orch') {
          const user = textOfMsg([...msgs].reverse().find((m) => m.role === 'user') || {});
          const phase = Number((user.match(/TAHAP (\d)\/4/) || [])[1] || 0);
          (mockLog.orch = mockLog.orch || []).push({ phase, hasPlan: /PLAN-MARK-1/.test(user), hasDesign: /DESIGN-MARK-2/.test(user), hasBuild: /Kalkulator Daya 3 Fasa/.test(user), checks: (user.match(/Hasil pemeriksaan otomatis PILUSZERO pada deliverable:\n([\s\S]*?)\n\nDeliverable:/) || [])[1] || '' });
          const broken = /BROKEN-BUILD/.test(user);
          const out = phase === 1 ? '## implementation_plan.md PLAN-MARK-1\n1. Form input V, I, cos phi\n2. Hitung P = sqrt(3) V I pf\nKriteria lulus: tombol Hitung menampilkan daya dalam watt.'
            : phase === 2 ? 'Arsitektur DESIGN-MARK-2: satu file index.html, input -> fungsi hitung -> elemen hasil.'
              : phase === 3 ? '```html\n<!doctype html><html><head><title>Kalkulator Daya 3 Fasa</title></head><body><h1>Kalkulator Daya 3 Fasa</h1><input id="v" value="380"><button id="b">Hitung</button><p id="o"></p><script>' + (broken ? 'function rusak( {' : "document.getElementById('b').onclick = () => { document.getElementById('o').textContent = (Math.sqrt(3) * 380 * 15 * 0.85).toFixed(0) + ' W'; };") + '</script></body></html>\n```'
                : 'Audit: input divalidasi, rumus benar.\nVERDICT: LULUS';
          return reply(out);
        }
        // Scripted agent: prompt carries SCRIPT=<base64 JSON array of replies>; after the script
        // runs out it echoes every tool result it received (concrete data for assertions).
        if (reqJson.model === 'mock-script') {
          mockLog.lastSystem = String((msgs[0] || {}).content || '');
          if (Array.isArray(mockLog.maxTokens)) mockLog.maxTokens.push(reqJson.max_tokens);
          const rounds = msgs.filter((m) => m.role === 'user' && /^\[HASIL ALAT PILUSZERO/.test(String(m.content || ''))).length;
          const script = JSON.parse(Buffer.from(([...allText.matchAll(/SCRIPT=([A-Za-z0-9+/=]+)/g)].pop() || [])[1] || 'W10=', 'base64').toString('utf8'));
          const out = rounds < script.length ? script[rounds] : 'FINAL\n' + msgs.filter((m) => m.role === 'user' && /^\[HASIL ALAT PILUSZERO/.test(String(m.content || ''))).map((m) => m.content).join('\n#####\n');
          return sse(out.match(/[\s\S]{1,9}/g).map((c) => ({ content: c })));
        }
        // Agent model: asks for real computer tools, then answers from their results.
        if (reqJson.model === 'mock-agent') {
          const rounds = msgs.filter((m) => m.role === 'user' && /^\[HASIL ALAT PILUSZERO/.test(String(m.content || ''))).length;
          const dir = ([...allText.matchAll(/PROBE_DIR=(\S+)/g)].pop() || [])[1] || '.';
          const hasTools = /\[PILUSZERO DESKTOP AGENT/.test(String((msgs[0] || {}).content || ''));
          let out;
          if (!hasTools) out = 'Maaf, saya tidak punya akses ke komputer Anda.';
          else if (rounds === 0) out = `Saya cek foldernya dulu.\n<pz_ls path="${dir}"/>\n<pz_read path="${dir}\\probe.txt"/>`;
          else if (rounds === 1) out = '<pz_cmd>echo PZ_AGENT_CMD_OK</pz_cmd>';
          else {
            const lastTool = msgs.filter((m) => m.role === 'user').map((m) => String(m.content)).join('\n');
            const sawFile = /probe\.txt/.test(lastTool) && /ISI-RAHASIA-PROBE/.test(lastTool);
            const sawCmd = /PZ_AGENT_CMD_OK/.test(lastTool);
            out = `AGENT-FINAL file=${sawFile} cmd=${sawCmd}`;
          }
          if (wantStream) return sse(out.match(/[\s\S]{1,7}/g).map((c) => ({ content: c })));
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ choices: [{ index: 0, message: { role: 'assistant', content: out } }] }));
          return;
        }
        // Reasoning model like best-reasoning: rejects sampling params, streams reasoning first.
        if (reqJson.model === 'mock-reasoning') {
          if (reqJson.temperature !== undefined || reqJson.top_p !== undefined) {
            res.writeHead(400, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ error: { message: "Unsupported parameter: 'temperature' is not supported with this model.", type: 'invalid_request_error' } }));
            return;
          }
          return sse([{ reasoning: 'Menimbang ' }, { reasoning: 'pertanyaan.' }, { content: 'REASONING-OK ' }, { content: 'jawaban akhir' }]);
        }
        // Router that answers in SSE even when stream:false, labelled application/json (seen with 9Router + MiniMax).
        if (reqJson.model === 'mock-ssebody') {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          const chunk = (d) => 'data: ' + JSON.stringify({ choices: [{ index: 0, delta: d }] }) + String.fromCharCode(10, 10);
          res.end(chunk({ reasoning_content: 'hitung dulu' }) + chunk({ content: 'SSEBODY-OK ' }) + chunk({ content: 'tanpa stream' }) + 'data: [DONE]' + String.fromCharCode(10, 10));
          return;
        }
        // Lazy model: guesses computer facts without tools until PILUSZERO's guard asks it to verify.
        if (reqJson.model === 'mock-lazy') {
          mockLog.lazyCalls = (mockLog.lazyCalls || 0) + 1;
          const nudged = msgs.some((m) => m.role === 'user' && String(m.content || '').startsWith('[PILUSZERO VERIFIKASI]'));
          const toolRes = msgs.filter((m) => m.role === 'user' && /^\[HASIL ALAT PILUSZERO/.test(String(m.content || '')));
          const lastUser = [...msgs].reverse().find((m) => m.role === 'user' && !/^\[(HASIL ALAT|PILUSZERO VERIFIKASI)/.test(String(m.content || '')));
          const q = String((lastUser || {}).content || '');
          let out;
          if (/NOTOOLQ/.test(q)) out = 'Jawaban umum tanpa alat.';
          else if (/SAYNOTOOL/.test(q)) out = nudged ? 'PZ_NO_TOOL' : 'Jawaban awal asli.';
          else if (!nudged) out = 'Ruang kosong drive C: kamu 999.99 GB.';
          else if (!toolRes.length) out = '<pz_cmd>echo PZ_NUDGE_OK</pz_cmd>';
          else out = 'FINAL-NUDGE cmd=' + /PZ_NUDGE_OK/.test(toolRes.map((m) => m.content).join('\n'));
          return sse(out.match(/[\s\S]{1,9}/g).map((c) => ({ content: c })));
        }
        // Planner: writes a plan, stops early, finishes after PILUSZERO's "plan not done" guard.
        if (reqJson.model === 'mock-plan') {
          mockLog.planCalls = (mockLog.planCalls || 0) + 1;
          const res2 = msgs.filter((m) => m.role === 'user' && /^\[HASIL ALAT PILUSZERO/.test(String(m.content || '')));
          const pushed = msgs.some((m) => m.role === 'user' && /Rencana kerjamu masih/.test(String(m.content || '')));
          let out;
          if (!res2.length) out = '<pz_todo>\n- [ ] langkah a\n- [ ] langkah b\n</pz_todo>';
          else if (res2.length === 1 && !pushed) out = 'SELESAI-PREMATUR';
          else if (res2.length === 1) out = '<pz_todo>\n- [x] langkah a\n- [x] langkah b\n</pz_todo>';
          else out = 'PLAN-FINAL done=' + ((String(res2[res2.length - 1].content).match(/(\d+\/\d+) selesai/) || [])[1]);
          return sse(out.match(/[\s\S]{1,9}/g).map((c) => ({ content: c })));
        }
        // Forgetful model: says "noted" but never saves, until PILUSZERO's memory guard asks it to.
        if (reqJson.model === 'mock-forget') {
          mockLog.forgetCalls = (mockLog.forgetCalls || 0) + 1;
          const asked = msgs.some((m) => m.role === 'user' && /^\[PILUSZERO VERIFIKASI\][\s\S]*pz_remember/.test(String(m.content || '')));
          const toolRes = msgs.filter((m) => m.role === 'user' && /^\[HASIL ALAT PILUSZERO/.test(String(m.content || '')));
          const tag = ([...allText.matchAll(/FORGET=(\S+)/g)].pop() || [])[1] || 'x';
          let out;
          if (!asked) out = 'Siap, bro. Sudah kuingat.';
          else if (!toolRes.length) out = `<pz_remember>Pengguna ingin dipanggil bro (${tag})</pz_remember>`;
          else out = 'MEM-SAVED ' + /pz_remember -> tersimpan \(\d+ catatan/.test(toolRes.map((m) => m.content).join('\n'));
          return sse(out.match(/[\s\S]{1,9}/g).map((c) => ({ content: c })));
        }
        // Model that says "noted" without saving, then answers PILUSZERO's memory check with a bare "</final>" (seen in the
        // v1.1.4 release run, best-reasoning) until the empty-answer check asks again; then it really saves.
        if (reqJson.model === 'mock-forget-junk') {
          mockLog.junkCalls = (mockLog.junkCalls || 0) + 1;
          const start = msgs.map((m) => m.role === 'user' && !/^\[(HASIL ALAT|PILUSZERO VERIFIKASI)/.test(String(m.content || ''))).lastIndexOf(true);
          const turn = msgs.slice(Math.max(0, start));
          const memAsked = turn.some((m) => m.role === 'user' && /^\[PILUSZERO VERIFIKASI\][\s\S]*pz_remember/.test(String(m.content || '')));
          const emptyAsked = turn.some((m) => m.role === 'user' && /tag kosong seperti <\/final>/.test(String(m.content || '')));
          const toolRes = turn.filter((m) => m.role === 'user' && /^\[HASIL ALAT PILUSZERO/.test(String(m.content || '')));
          const tag = ([...allText.matchAll(/FORGET=(\S+)/g)].pop() || [])[1] || 'x';
          let out;
          if (!memAsked) out = 'Siap, bro. Sudah kuingat.';
          else if (!emptyAsked) out = '</final>';
          else if (!toolRes.length) out = `<pz_remember>Pengguna ingin dipanggil bro (${tag})</pz_remember>`;
          else out = 'MEM-SAVED ' + /pz_remember -> tersimpan \(\d+ catatan/.test(toolRes.map((m) => m.content).join('\n'));
          return sse(out.match(/[\s\S]{1,9}/g).map((c) => ({ content: c })));
        }
        // Model that "calls" a tool in its own format until asked for the tag: chat-template tokens (seen on a real 9Router
        // combo) or, with LEAK_FMT=xml in the prompt, an XML <invoke name="pz_ls"> call (seen in the v1.1.3 real chat probe).
        if (reqJson.model === 'mock-leak') {
          mockLog.leakCalls = (mockLog.leakCalls || 0) + 1;
          // Only this turn counts (from the last real user prompt on), not an earlier turn's nudge or tool result.
          const start = msgs.map((m) => m.role === 'user' && !/^\[(HASIL ALAT|PILUSZERO VERIFIKASI)/.test(String(m.content || ''))).lastIndexOf(true);
          const turn = msgs.slice(Math.max(0, start));
          const asked = turn.some((m) => m.role === 'user' && /format pemanggilan alat internal/.test(String(m.content || '')));
          const toolRes = turn.filter((m) => m.role === 'user' && /^\[HASIL ALAT PILUSZERO/.test(String(m.content || '')));
          const dir = ([...allText.matchAll(/LEAK_DIR=(\S+)/g)].pop() || [])[1] || '.';
          const fmt = ([...allText.matchAll(/LEAK_FMT=(\w+)/g)].pop() || [])[1] || 'token';
          let out;
          if (!asked && fmt === 'xml') out = `<mz_facsimile>\n<invoke name="pz_ls" path="${dir}"></invoke>\n</mz_facsimile>`;
          else if (!asked) out = `<|start|>assistant<|channel|>commentary to=pz_ls <|constrain|>json<|message|>{"path":"${dir.replace(/\\/g, '\\\\')}"}<|call|>`;
          else if (!toolRes.length) out = `<pz_ls path="${dir}"/>`;
          else out = 'LEAK-FIXED ' + /bocor\.txt/.test(toolRes.map((m) => m.content).join('\n'));
          return sse(out.match(/[\s\S]{1,9}/g).map((c) => ({ content: c })));
        }
        // Over-confident model (seen on a real 9Router combo): claims the bug is fixed right after the test failed,
        // until PILUSZERO's claim guard asks for proof; then really fixes the file and re-runs the test.
        if (reqJson.model === 'mock-claim') {
          mockLog.claimCalls = (mockLog.claimCalls || 0) + 1;
          const asked = msgs.some((m) => m.role === 'user' && /masih GAGAL dan belum disusul/.test(String(m.content || '')));
          const toolRes = msgs.filter((m) => m.role === 'user' && /^\[HASIL ALAT PILUSZERO/.test(String(m.content || '')));
          const dir = ([...allText.matchAll(/CLAIM_DIR=(\S+)/g)].pop() || [])[1] || '.';
          let out;
          if (!toolRes.length) out = `<pz_cmd cwd="${dir}">node test.js</pz_cmd>`;
          else if (!asked) out = 'Berhasil memperbaiki bug. Semua tes kini lulus.';
          else if (toolRes.length === 1) out = `<pz_edit path="${dir}\\src\\diskon.js">\n<<<<<<< SEARCH\n  return harga - harga * persen;\n=======\n  return harga - (harga * persen) / 100;\n>>>>>>> REPLACE\n</pz_edit>`;
          else if (toolRes.length === 2) out = `<pz_cmd cwd="${dir}">node test.js</pz_cmd>`;
          else out = 'CLAIM-FIXED ' + /SEMUA TES PASS/.test(String(toolRes[toolRes.length - 1].content));
          return sse(out.match(/[\s\S]{1,9}/g).map((c) => ({ content: c })));
        }
        // Model that answers as if the file existed without writing it (seen in the v1.1.3 release runs: "Ringkasan telah
        // dibuat", and "File `ringkasan.txt` berisi tepat ... hasil telah diverifikasi" with no write verb at all, both with no
        // pz_write) until PILUSZERO's file guard asks it to really write the file.
        if (reqJson.model === 'mock-fakewrite') {
          mockLog.fakeWriteCalls = (mockLog.fakeWriteCalls || 0) + 1;
          const start = msgs.map((m) => m.role === 'user' && !/^\[(HASIL ALAT|PILUSZERO VERIFIKASI)/.test(String(m.content || ''))).lastIndexOf(true);
          const turn = msgs.slice(Math.max(0, start));
          const asked = turn.some((m) => m.role === 'user' && /BELUM terjadi di komputer ini/.test(String(m.content || '')));
          const toolRes = turn.filter((m) => m.role === 'user' && /^\[HASIL ALAT PILUSZERO/.test(String(m.content || '')));
          const dir = ([...allText.matchAll(/WRITE_DIR=(\S+)/g)].pop() || [])[1] || '.';
          let out;
          if (!toolRes.length) out = `<pz_read path="${dir}\\data.csv"/>`;
          else if (!asked) out = 'File `ringkasan.txt` berisi tepat: `rata-rata = 84.33`. Proses selesai, hasil telah diverifikasi.';
          else if (toolRes.length === 1) out = `<pz_write path="${dir}\\ringkasan.txt">rata-rata = 84.33</pz_write>`;
          else if (toolRes.length === 2) out = `<pz_read path="${dir}\\ringkasan.txt"/>`;
          else out = 'WRITE-FIXED ' + /rata-rata = 84\.33/.test(String(toolRes[toolRes.length - 1].content));
          return sse(out.match(/[\s\S]{1,9}/g).map((c) => ({ content: c })));
        }
        // Model that writes the file, then reports a check it never ran (seen while recording the v1.1.3 explainer:
        // "`node --check game.js` reported no syntax errors" with no pz_cmd) until PILUSZERO's command guard asks it to
        // really run it.
        if (reqJson.model === 'mock-fakecheck') {
          mockLog.fakeCheckCalls = (mockLog.fakeCheckCalls || 0) + 1;
          const start = msgs.map((m) => m.role === 'user' && !/^\[(HASIL ALAT|PILUSZERO VERIFIKASI)/.test(String(m.content || ''))).lastIndexOf(true);
          const turn = msgs.slice(Math.max(0, start));
          const asked = turn.some((m) => m.role === 'user' && /BUKAN hasil nyata dari komputer ini/.test(String(m.content || '')));
          const toolRes = turn.filter((m) => m.role === 'user' && /^\[HASIL ALAT PILUSZERO/.test(String(m.content || '')));
          const dir = ([...allText.matchAll(/RUN_DIR=(\S+)/g)].pop() || [])[1] || '.';
          let out;
          if (!toolRes.length) out = `<pz_write path="${dir}\\game.js">const skor = 1;\nconsole.log(skor);\n</pz_write>`;
          else if (!asked) out = 'game.js created. `node --check game.js` reported no syntax errors.';
          else if (toolRes.length === 1) out = `<pz_cmd cwd="${dir}">node --check game.js && echo CHECK-OK</pz_cmd>`;
          else out = 'RUN-FIXED ' + /CHECK-OK/.test(String(toolRes[toolRes.length - 1].content));
          return sse(out.match(/[\s\S]{1,9}/g).map((c) => ({ content: c })));
        }
        // Model that only announces its plan without calling a tool (seen on a real 9Router model) until PILUSZERO's
        // intent guard asks it to act. INTENTNOTOOL: the announcement was itself the answer, so it replies PZ_NO_TOOL.
        if (reqJson.model === 'mock-intent') {
          mockLog.intentCalls = (mockLog.intentCalls || 0) + 1;
          const asked = msgs.some((m) => m.role === 'user' && /hanya menyebutkan apa yang AKAN kamu kerjakan/.test(String(m.content || '')));
          const toolRes = msgs.filter((m) => m.role === 'user' && /^\[HASIL ALAT PILUSZERO/.test(String(m.content || '')));
          const lastUser = [...msgs].reverse().find((m) => m.role === 'user' && !/^\[(HASIL ALAT|PILUSZERO VERIFIKASI)/.test(String(m.content || '')));
          let out;
          if (/INTENTNOTOOL/.test(String((lastUser || {}).content || ''))) out = asked ? 'PZ_NO_TOOL' : 'Oke, saya akan buatkan contohnya: print(1) mencetak angka 1.';
          else if (!asked) out = 'Saya akan memeriksa folder proyeknya terlebih dahulu untuk menemukan catatannya.';
          else if (!toolRes.length) out = `<pz_ls path="${mockLog.intentDir}"/>`;
          else out = 'INTENT-DONE ' + /niat\.txt/.test(toolRes.map((m) => m.content).join('\n'));
          return sse(out.match(/[\s\S]{1,9}/g).map((c) => ({ content: c })));
        }
        // Model that writes its tool tags with a space after "<" / "</" (seen from a real 9Router combo in run-all:
        // `< pz_edit …>` used to end up as the final answer and the file stayed unchanged).
        if (reqJson.model === 'mock-spaced') {
          mockLog.spacedCalls = (mockLog.spacedCalls || 0) + 1;
          const toolRes = msgs.filter((m) => m.role === 'user' && /^\[HASIL ALAT PILUSZERO/.test(String(m.content || '')));
          const f = mockLog.spacedFile;
          let out;
          if (!toolRes.length) out = `< pz_read path="${f}"/>`;
          else if (toolRes.length === 1) out = `< pz_edit path="${f}">\n<<<<<<< SEARCH\nharga = 0\n=======\nharga = 42\n>>>>>>> REPLACE\n</ pz_edit>`;
          else out = 'SPACED-DONE';
          return sse(out.match(/[\s\S]{1,9}/g).map((c) => ({ content: c })));
        }
        // Stuck model: repeats the very same tool call forever.
        if (reqJson.model === 'mock-repeat') {
          mockLog.repeatCalls = (mockLog.repeatCalls || 0) + 1;
          return sse([{ content: '<pz_todo>\n- [ ] ulang terus\n</pz_todo>' }]);
        }
        // Flaky provider: every other request fails with 503 (like a combo member hitting a limit).
        if (reqJson.model === 'mock-flaky') {
          mockLog.flakyCalls = (mockLog.flakyCalls || 0) + 1;
          if (mockLog.flakyCalls % 2 === 1) {
            res.writeHead(503, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ error: { message: 'Service temporarily unavailable (503)', code: 503 } }));
            return;
          }
          const rounds = msgs.filter((m) => m.role === 'user' && /^\[HASIL ALAT PILUSZERO/.test(String(m.content || ''))).length;
          const dir = ([...allText.matchAll(/FLAKY_DIR=(\S+)/g)].pop() || [])[1] || '.';
          return sse([{ content: rounds === 0 ? `<pz_ls path="${dir}"/>` : 'FLAKY-FINAL ' + /flaky\.txt/.test(allText) }]);
        }
        // A router stuck on one provider (seen on a real 9Router combo): the first request for each MUTE_ID
        // gets nothing at all, not even headers; the request sent again is answered.
        if (reqJson.model === 'mock-mute') {
          const id = ([...allText.matchAll(/MUTE_ID=(\S+)/g)].pop() || [])[1] || '-';
          mockLog.mute = mockLog.mute || {};
          mockLog.mute[id] = (mockLog.mute[id] || 0) + 1;
          if (mockLog.mute[id] === 1) {
            res.on('close', () => { if (!res.writableEnded) mockLog.muteClosed = (mockLog.muteClosed || 0) + 1; });
            setTimeout(() => { if (!res.writableEnded && !res.destroyed) { res.writeHead(503); res.end(); } }, 30000);
            return;
          }
          return sse([{ content: 'MUTE-RETRY-OK ' + mockLog.mute[id] }]);
        }
        // A model that starts answering and then hangs: only the Stop button can end it.
        if (reqJson.model === 'mock-slow') {
          mockLog.slowCalls = (mockLog.slowCalls || 0) + 1;
          res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' });
          res.write('data: ' + JSON.stringify({ id: 'x', object: 'chat.completion.chunk', model: 'mock-slow', choices: [{ index: 0, delta: { content: 'Mulai menjawab SLOW-PARTIAL ' } }] }) + '\n\n');
          res.on('close', () => { if (!res.writableEnded) mockLog.slowClosed = (mockLog.slowClosed || 0) + 1; });
          setTimeout(() => { try { res.end('data: [DONE]\n\n'); } catch (_) {} }, 60000);
          return;
        }
        // Combo whose providers all fail mid-stream.
        if (reqJson.model === 'mock-comboerr') {
          return sse([], { error: { message: 'All providers in combo failed', code: 503 } });
        }
        mockLog.lastChat = allText;
        (mockLog.chatTimes = mockLog.chatTimes || []).push(Date.now());
        if (wantStream) {
          res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' });
          for (const piece of ['MOCK-OK ', 'dari ', 'runtime lokal']) {
            res.write('data: ' + JSON.stringify({ id: 'x', object: 'chat.completion.chunk', model: 'mock-llama', choices: [{ index: 0, delta: { content: piece } }] }) + '\n\n');
          }
          res.end('data: [DONE]\n\n');
          return;
        }
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ id: 'x', object: 'chat.completion', model: 'mock-llama', choices: [{ index: 0, message: { role: 'assistant', content: 'MOCK-OK dari runtime lokal' }, finish_reason: 'stop' }] }));
      });
    });
    srv.listen(0, () => resolve(srv));
  });
}

let onCheckStart = () => {};
async function check(name, fn) {
  onCheckStart(name);
  const t0 = Date.now();
  try {
    const detail = await fn();
    results.push({ name, ok: true, detail: detail == null ? '' : String(detail), ms: Date.now() - t0 });
    console.log(`  PASS  ${name}${detail ? '  — ' + detail : ''}`);
  } catch (err) {
    results.push({ name, ok: false, detail: err && err.message ? err.message : String(err), ms: Date.now() - t0 });
    console.log(`  FAIL  ${name}  — ${err && err.message ? err.message : err}`);
  }
}
const assert = (cond, msg) => { if (!cond) throw new Error(msg); };

(async () => {
  const mock = await startMockRuntime();
  const mockPort = mock.address().port;
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'piluzero-e2e-'));
  const exe = packaged ? path.join(root, 'dist', 'win-unpacked', 'PILUZERO.exe') : require('electron');
  console.log(`\nPILUSZERO E2E — ${packaged ? 'PACKAGED ' + exe : 'DEV tree'}\n`);

  const app = await electron.launch({
    executablePath: exe,
    args: packaged ? [`--user-data-dir=${userData}`, '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', '--disable-backgrounding-occluded-windows'] : [root, `--user-data-dir=${userData}`, '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', '--disable-backgrounding-occluded-windows'],
    env: { ...process.env, PILUZERO_E2E: '1', PILUZERO_SEARCH_URL: `http://127.0.0.1:${mockPort}/search?q=`, PILUZERO_DETECT_TARGETS: `9router=http://127.0.0.1:${mockPort}/v1;lmstudio=http://127.0.0.1:${mockPort}/keyed/v1` }
  });
  const win = await app.firstWindow();
  win.on('console', (m) => {
    if (m.type() === 'error') consoleErrors.push(m.text());
    if (m.type() === 'warning') consoleWarnings.push(m.text());
  });
  let currentCheck = '';
  // Where the error came from (first stack lines: script URL + line), so a one-off error can be traced to its source.
  win.on('pageerror', (e) => consoleErrors.push('pageerror: ' + e.message + ' [saat: ' + currentCheck.slice(0, 40) + ']'
    + (' @ ' + String(e.stack || '').split(/\r?\n/).slice(1, 4).map((l) => l.trim()).filter(Boolean).join(' | ')).slice(0, 400)));
  onCheckStart = (n) => { currentCheck = n; };
  win.on('crash', () => { console.log(`  !! RENDERER CRASH saat: ${currentCheck}`); });
  await app.evaluate(({ app: a }) => { global.__pzGone = []; a.on('render-process-gone', (_e, wc, d) => { global.__pzGone.push({ reason: d.reason, exitCode: d.exitCode, url: wc.getURL().slice(0, 60) }); }); a.on('child-process-gone', (_e, d) => { global.__pzGone.push({ child: d.type, reason: d.reason, exitCode: d.exitCode }); }); });
  // No viewport emulation: the page must lay out exactly in the window that is on screen (an emulated
  // 1440x900 page inside a smaller window looks cut off to anyone watching the run).
  await win.waitForLoadState('domcontentloaded');
  await win.waitForFunction(() => typeof state !== 'undefined' && document.querySelector('header'), null, { timeout: 20000 });
  await watchWindow(app);
  const shot = (n) => win.screenshot({ path: path.join(outDir, n + '.png') }).catch(() => {});
  const ev = (fn, arg) => win.evaluate(fn, arg);
  const b64 = (arr) => Buffer.from(JSON.stringify(arr), 'utf8').toString('base64');
  const withProvider = async (model, fn) => {
    const prev = await ev(([port, m]) => {
      const keep = JSON.parse(JSON.stringify(state.config));
      state.config.provider = '9router';
      state.config.endpointUrl = `http://localhost:${port}/v1`;
      state.config.activeModel = m;
      state.config.fallbackChain = '';
      state.config.streaming = true;
      safeSave(state);
      switchView('chat');
      return keep;
    }, [mockPort, model]);
    try { return await fn(); } finally { await ev((keep) => { state.config = keep; safeSave(state); renderModelPicker(); }, prev); }
  };
  // Resize the REAL window (content area), capped to the monitor's work area. Returns the page size.
  const sizeWindow = async (w, h) => {
    await app.evaluate(({ BrowserWindow, screen }, [cw, ch]) => {
      const bw = BrowserWindow.getAllWindows().sort((a, b) => b.getBounds().width - a.getBounds().width)[0];
      const wa = screen.getDisplayMatching(bw.getBounds()).workArea;
      if (bw.isMaximized()) bw.unmaximize();
      bw.setMinimumSize(Math.min(cw, 640), Math.min(ch, 400));
      bw.setContentSize(Math.min(cw, wa.width), Math.min(ch, wa.height - 40));
    }, [w, h]);
    await win.waitForTimeout(350);
    return ev(() => ({ w: window.innerWidth, h: window.innerHeight }));
  };
  const windowState = () => app.evaluate(({ BrowserWindow }) => { const bw = BrowserWindow.getAllWindows().sort((a, b) => b.getBounds().width - a.getBounds().width)[0]; return { bounds: bw.getBounds(), min: bw.getMinimumSize() }; });
  const restoreWindow = async (st) => {
    await app.evaluate(({ BrowserWindow }, x) => { const bw = BrowserWindow.getAllWindows().sort((a, b) => b.getBounds().width - a.getBounds().width)[0]; bw.setBounds(x.bounds); bw.setMinimumSize(x.min[0], x.min[1]); }, st);
    await win.waitForTimeout(350);
  };
  const chatOnce = async (text, timeout) => {
    const before = await ev(() => getActiveThread().messages.length);
    // Do not await sendPrompt itself: it lives as long as the whole agent run, with no timeout.
    await ev((t) => { window.__pzSendErr = null; Promise.resolve(sendPrompt(t)).catch((e) => { window.__pzSendErr = String(e); }); }, text);
    try {
      await win.waitForFunction((n) => getActiveThread().messages.length >= n + 2 && !isStreaming, before, { timeout: timeout || 30000 });
    } catch (e) {
      const st = await ev(() => ({ pending: window.pzApproval ? window.pzApproval.pending() : -1, err: window.__pzSendErr, last: String((getActiveThread().messages.slice(-1)[0] || {}).content || '').slice(-160) })).catch(() => ({}));
      throw new Error('chat belum selesai: ' + JSON.stringify(st));
    }
    return ev(() => { const m = getActiveThread().messages.slice(-1)[0]; return { content: m.content, reasoning: m.reasoning, tools: (m.tools || []).map(t => t.tool) }; });
  };

  // The Python core first: without it every check would silently run on the JavaScript engine.
  if (process.env.PILUZERO_CORE !== 'off') {
    const core = await ev(async () => { await window.piluzeroDesktop.core.ensure().catch(() => {}); return window.piluzeroDesktop.core.status(); });
    if (core.state !== 'ready') { console.log('  FAIL  core Python tidak jalan, E2E dihentikan: ' + JSON.stringify(core)); await app.close(); process.exit(1); }
    console.log(`  mesin: Python ${core.info.python} (${core.info.runtime})`);
  } else console.log('  mesin: JavaScript (PILUZERO_CORE=off)');

  // ---------------------------------------------------------------- 0. Shell
  await check('Shell: app:// origin, desktop bridge, offline assets', async () => {
    const r = await ev(() => ({
      url: location.href,
      bridge: !!(window.piluzeroDesktop && window.piluzeroDesktop.isDesktop),
      api: ['listDir', 'readFile', 'writeFile', 'openExternal', 'runCommand', 'launchApp', 'encryptSecret', 'decryptSecret'].every(k => typeof window.piluzeroDesktop[k] === 'function'),
      cdn: [...document.querySelectorAll('script[src],link[href]')].map(e => e.src || e.href).filter(u => /^https?:/.test(u)),
      tw: getComputedStyle(document.querySelector('header')).height,
      lucide: typeof lucide !== 'undefined',
      qr: typeof qrcode !== 'undefined'
    }));
    assert(r.url.startsWith('app://piluzero/'), 'origin ' + r.url);
    assert(r.bridge && r.api, 'bridge incomplete');
    assert(r.cdn.length === 0, 'CDN references: ' + r.cdn.join(', '));
    assert(r.tw === '56px' && r.lucide && r.qr, 'tailwind/lucide/qrcode not loaded');
    return 'bridge OK · 0 CDN refs · tailwind/lucide/qrcode lokal';
  });

  // ---------------------------------------------------------------- 1. Boot Intro
  await check('01 Boot Intro Signal: mascot + 4-stage loading card, no skip, finishes', async () => {
    const r0 = await ev(() => {
      const ov = document.getElementById('pz-intro-overlay');
      return {
        exists: !!ov,
        canvas: !!document.getElementById('pz-intro-canvas'),
        stages: ['pz-boot-chk-fonts', 'pz-boot-chk-hw', 'pz-boot-chk-vault', 'pz-boot-chk-mascot'].filter(id => document.getElementById(id)).length,
        skip: [...ov.querySelectorAll('button')].filter(b => /skip|lewati/i.test(b.textContent)).length,
        brandLocked: ov.getAttribute('data-no-i18n') === 'true'
      };
    });
    assert(r0.exists && r0.canvas && r0.stages === 4, 'intro structure ' + JSON.stringify(r0));
    assert(r0.skip === 0, 'skip button present');
    await win.waitForFunction(() => document.getElementById('pz-intro-overlay').classList.contains('is-hidden'), null, { timeout: 20000 });
    const r1 = await ev(() => ({
      done: ['pz-boot-chk-fonts', 'pz-boot-chk-hw', 'pz-boot-chk-vault', 'pz-boot-chk-mascot'].every(id => document.getElementById(id).className.includes('bg-ink')),
      hw: document.getElementById('pz-intro-hw-tag').textContent
    }));
    assert(r1.done, 'not all 4 boot stages completed');
    await shot('01-studio-after-intro');
    return `4/4 tahap selesai · ${r1.hw}`;
  });

  // ---------------------------------------------------------------- 2. Mascot & Pets
  // ---------------------------------------------------------------- 1b. Real AI only (no simulator)
  await check('01 Model AI asli: deteksi otomatis + uji model, tanpa simulator / model demo', async () => {
    await win.waitForFunction(() => window.pzAI && window.pzAI.status.kind === 'connected', null, { timeout: 20000 }).catch(() => {});
    const r = await ev(() => ({
      kind: pzAI.status.kind, provider: state.config.provider, model: state.config.activeModel, endpoint: state.config.endpointUrl,
      verified: state.config.pzVerified, detect: window.pzLastDetect,
      models: state.models.map((m) => m.id), vision: (state.models.find((m) => m.id === 'mock-vision') || {}).vision,
      presets: PROVIDER_PRESETS.map((p) => p.id), agentModels: state.agents.map((a) => a.model),
      bar: !document.getElementById('pz-ai-setup').classList.contains('hidden')
    }));
    assert(r.kind === 'connected' && r.provider === '9router' && r.model === 'mock-llama', 'tidak terhubung otomatis: ' + JSON.stringify(r).slice(0, 400));
    assert(r.verified && r.verified.model === 'mock-llama', 'model tidak diuji dengan request nyata');
    assert(!r.models.includes('mock-embed-text') && !r.models.includes('mock-whisper-large-v3') && r.vision === true, 'daftar model / kemampuan salah: ' + r.models.join(','));
    const lm = (r.detect || []).find((d) => d.id === 'lmstudio');
    assert(lm && lm.ok && lm.needsKey === true && lm.keyAccepted === false, 'deteksi server ber-API key salah: ' + JSON.stringify(r.detect));
    assert(!r.presets.includes('simulator') && r.presets.includes('lmstudio'), 'preset: ' + r.presets.join(','));
    const fakeIds = /pilus-1\.5-pro|satri-4\.0|sang-penjaga-r1|combo\/pilus-auto|your-9router-vps|Built-in Simulator/i;
    const dom = await ev(() => document.body.innerText + ' ' + [...document.querySelectorAll('input,textarea')].map((i) => i.value + ' ' + (i.placeholder || '')).join(' '));
    assert(!fakeIds.test(dom) && !fakeIds.test(JSON.stringify(r)), 'masih ada nama palsu: ' + (dom.match(fakeIds) || JSON.stringify(r).match(fakeIds) || [])[0]);
    assert(!r.bar, 'bar setup tampil padahal sudah terhubung');
    // Server that needs an API key: wrong key refused (zero-token check), right key connects + verifies.
    await ev(() => { switchView('model'); switchModelSubtab('endpoints'); renderModelConfigView(); });
    await win.click('[data-select-provider="lmstudio"]');
    await win.waitForFunction(() => pzAI.status.kind === 'needs-key', null, { timeout: 10000 });
    await ev(() => switchView('chat'));
    await win.fill('#pz-ai-key', 'kunci-salah');
    await win.click('[data-pz-ai="key"]');
    await win.waitForFunction(() => pzAI.status.kind === 'needs-key' && /ditolak/i.test(pzAI.status.text), null, { timeout: 10000 });
    await shot('01-ai-needs-key');
    await win.fill('#pz-ai-key', 'pz-e2e-test-key');
    await win.click('[data-pz-ai="key"]');
    await win.waitForFunction(() => pzAI.status.kind === 'connected' && state.config.activeModel === 'keyed-model', null, { timeout: 15000 });
    const keyed = await chatOnce('halo server ber-key');
    // Back to the first server through its provider tile (detect + verify again).
    await ev(() => { switchView('model'); renderModelConfigView(); });
    await win.click('[data-select-provider="9router"]');
    await win.waitForFunction(() => pzAI.status.kind === 'connected' && state.config.provider === '9router' && state.config.activeModel === 'mock-llama', null, { timeout: 15000 });
    await ev(() => switchView('chat'));
    assert(/KEYED-OK/.test(keyed.content), 'chat ke server ber-key: ' + keyed.content);
    return `auto: 9Router mock · ${r.models.length} model asli (embedding disaring) · model diuji · LM Studio ber-key: salah ditolak, benar terhubung + chat · kembali ke 9Router`;
  });
  await check('01 Tanpa model terhubung: jawaban jujur + bar setup (bukan balasan simulasi)', async () => {
    const keep = await ev(() => { const k = JSON.parse(JSON.stringify(state.config)); state.config.provider = 'none'; state.config.activeModel = ''; state.config.endpointUrl = ''; renderModelPicker(); return k; });
    try {
      const reqBefore = mockLog.requests || 0;
      const c = await chatOnce('buat game snake dong');
      const ui = await ev(() => ({ bar: !document.getElementById('pz-ai-setup').classList.contains('hidden'), barText: document.getElementById('pz-ai-setup').innerText, hint: document.getElementById('composer-endpoint-hint').textContent, label: document.getElementById('active-model-label').textContent, arts: state.artifacts.length }));
      const ev1 = await ev(async () => { await runSingleEval(state.evalSuite[0].id); return state.evalSuite[0].lastOutput; });
      await shot('01-not-connected');
      assert(/Belum ada model AI yang terhubung/.test(c.content) && !/```html|<canvas/i.test(c.content), 'balasan: ' + c.content.slice(0, 200));
      assert(ui.bar && /Deteksi ulang/i.test(ui.barText) && /belum terhubung/i.test(ui.hint) && /Belum terhubung/.test(ui.label), 'UI: ' + JSON.stringify(ui));
      assert(/^ERROR: Belum ada model AI/.test(ev1), 'eval tanpa model: ' + ev1);
      assert((mockLog.requests || 0) === reqBefore, 'ada request ke model padahal tidak terhubung');
      return 'balasan jujur + bar Deteksi/Atur provider/WebGPU · Eval: ERROR jujur · 0 request';
    } finally {
      await ev((k) => { state.config = k; safeSave(state); pzAI.status.kind = 'connected'; renderModelPicker(); }, keep);
    }
  });

  await check('02 Sang Penjaga: 3 wujud (Automaton/Astrolabe/Tek-CRT)', async () => {
    const r = await ev(async () => {
      const seen = [];
      for (const sk of GUARDIAN_SKINS) { setGuardianSkin(sk); await new Promise(r => setTimeout(r, 120)); seen.push(localStorage.getItem('piluzero_guardian_skin')); }
      setGuardianSkin('automaton');
      return seen;
    });
    assert(r.join(',') === 'automaton,astrolabe,crt', 'skins ' + r.join(','));
    return r.join(' · ');
  });
  await check('02 Sang Penjaga: 5 ekspresi reaktif', async () => {
    const r = await ev(() => {
      const src = document.documentElement.innerHTML;
      const moods = ['idle', 'thinking', 'speaking', 'happy', 'error'].filter(m => src.includes(`'${m}'`));
      return moods;
    });
    assert(r.length === 5, 'expressions found: ' + r.join(','));
    return r.join(' · ');
  });
  await check('02 Companion Pet: 12 wujud, default OFF, aktifkan + Sembunyikan App (pet di desktop) + Mini Chat', async () => {
    const r0 = await ev(() => ({ forms: document.querySelectorAll('[data-pet-form]').length, visible: petState.visible }));
    assert(r0.forms === 12, 'pet forms ' + r0.forms);
    assert(r0.visible === false, 'pet should be OFF by default');
    await win.click('#toggle-pet-panel-btn');
    await win.waitForTimeout(250);
    await win.click('#pet-visibility-btn');
    await win.waitForTimeout(400);
    const forms = await ev(() => [...document.querySelectorAll('[data-pet-form]')].map(b => b.getAttribute('data-pet-form')));
    await win.click(`[data-pet-form="${forms[5]}"]`);
    const r1 = await ev(() => ({ visible: petState.visible, form: petState.form }));
    assert(r1.visible, 'pet not enabled');
    // drag the pet actor
    const box = await win.locator('#pet-actor').boundingBox();
    if (box) {
      await win.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      await win.mouse.down();
      await win.mouse.move(box.x - 180, box.y - 120, { steps: 8 });
      await win.mouse.up();
    }
    const windows = () => app.evaluate(({ BrowserWindow }) => Object.fromEntries(BrowserWindow.getAllWindows().map((w) => [w.webContents.getURL().split('/').pop(), w.isVisible()])));
    await win.evaluate(() => setWebHiddenMode(true));
    let seen = {};
    for (let i = 0; i < 50 && !(seen['pet.html'] && seen['pet.html#chat']); i++) { await win.waitForTimeout(150); seen = await windows(); }
    const r2 = { hidden: seen['index.html'] === false && seen['pet.html'] && seen['pet.html#chat'] };
    await win.evaluate(() => setWebHiddenMode(false));
    for (let i = 0; i < 30 && !((await windows())['index.html'] && !(await ev(() => petState.away))); i++) await win.waitForTimeout(150);
    await ev(() => { petState.desktop = false; pzPet.changed(); }); // below: the pet inside the window, also when another program is in front
    await win.evaluate(() => openPetMiniChat(true));
    await win.waitForTimeout(250);
    const mini = await ev(() => !document.getElementById('pet-mini-chat').classList.contains('hidden'));
    assert(r2.hidden && mini, 'sembunyikan app / mini chat: ' + JSON.stringify({ seen, mini }));
    await ev(() => { const c = document.getElementById('pet-minichat-close-btn'); if (c) c.click(); });
    return `${r0.forms} wujud · aktif=${r1.form} · drag · jendela tersembunyi, pet tetap di desktop · Mini Chat`;
  });
  await check('02 Mini Chat tersinkron ke sesi utama', async () => {
    await ev(() => openPetMiniChat(true));
    const before = await ev(() => getActiveThread().messages.length);
    await win.fill('#pet-minichat-input', 'Halo dari Mini Chat pet');
    await win.click('#pet-minichat-send-btn');
    await win.waitForFunction((n) => getActiveThread().messages.length >= n + 2 && !isStreaming, before, { timeout: 30000 });
    const r = await ev(() => { const m = getActiveThread().messages; return { n: m.length, user: m[m.length - 2].content, reply: (m[m.length - 1].content || '').slice(0, 60) }; });
    assert(r.user.includes('Mini Chat pet'), 'message not in main thread');
    await ev(() => { const c = document.getElementById('pet-minichat-close-btn'); if (c) c.click(); });
    return `thread utama ${before} -> ${r.n} pesan`;
  });

  // ---------------------------------------------------------------- 3. Skills
  await check('03 Skill Market: 80 skill, install & uninstall', async () => {
    const r = await ev(() => {
      const item = SKILL_ENCYCLOPEDIA.find(x => !isCatalogSkillInstalled(x));
      return { total: SKILL_ENCYCLOPEDIA.length, id: item && item.id };
    });
    assert(r.total === 80, 'catalog size ' + r.total);
    await ev(() => { switchView('toolkit'); switchToolkitTab('catalog'); });
    await win.waitForTimeout(300);
    await shot('03-skill-catalog');
    const btn = win.locator(`[data-catalog-toggle="${r.id}"]`);
    await btn.scrollIntoViewIfNeeded().catch(() => {});
    await btn.click();
    const inst = await ev((id) => isCatalogSkillInstalled(SKILL_ENCYCLOPEDIA.find(x => x.id === id)), r.id);
    await btn.click();
    const uninst = await ev((id) => isCatalogSkillInstalled(SKILL_ENCYCLOPEDIA.find(x => x.id === id)), r.id);
    assert(inst && !uninst, `install=${inst} uninstall=${!uninst}`);
    await ev(() => switchView('chat'));
    return `80 skill · install/uninstall ${r.id}`;
  });

  async function promptAndWait(text) {
    const before = await ev(() => ({ n: getActiveThread().messages.length, a: state.artifacts.length }));
    await ev((t) => sendPrompt(t), text);
    await win.waitForFunction((n) => getActiveThread().messages.length >= n + 2 && !isStreaming, before.n, { timeout: 60000 });
    await win.waitForTimeout(600);
    return before;
  }
  // Auto-Context Skill + artifacts through a REAL model call (scripted mock server): the skill rules
  // must reach the model's system prompt and the model's HTML must become a working Live Artifact.
  const gameHtml = '```html\n<!doctype html><html><body><canvas id="snake" width="200" height="200"></canvas><script>const c=document.getElementById("snake").getContext("2d");let x=20;function loop(){c.fillStyle="#111";c.fillRect(0,0,200,200);c.fillStyle="#0f0";c.fillRect(x%200,100,10,10);x+=10;}setInterval(loop,120);document.addEventListener("keydown",()=>{x+=20;});</script></body></html>\n```';
  const motionHtml = '```html\n<!doctype html><html><body><canvas id="cv" width="320" height="180"></canvas><button id="rec">Rekam WebM</button><p id="recStat"></p><script>const cv=document.getElementById("cv");document.getElementById("rec").onclick=()=>{const r=new MediaRecorder(cv.captureStream(30),{mimeType:"video/webm"});r.start();setTimeout(()=>r.stop(),500);};</script></body></html>\n```';
  async function skillArtifactCheck(prompt, html, wantSkill, wantCode) {
    const before = await ev(() => ({ a: state.artifacts.length }));
    const r = await withProvider('mock-script', () => chatOnce(prompt + ' SCRIPT=' + b64([html])));
    const art = await ev(() => ({ a: state.artifacts.length, code: state.artifacts[0] && state.artifacts[0].code, skills: ((getActiveThread().messages.slice(-1)[0].tools || []).find((t) => t.tool === 'auto_context_skill') || { output: { selected_skills: [] } }).output.selected_skills }));
    assert(art.skills.some((s) => wantSkill.test(s)), 'skill tidak dipilih otomatis: ' + JSON.stringify(art.skills));
    assert(art.skills.some((s) => mockLog.lastSystem.includes(s)), 'aturan skill tidak masuk system prompt model');
    assert(art.a > before.a && wantCode.test(art.code || ''), 'artifact dari jawaban model tidak dibuat');
    await ev(() => { const d = document.getElementById('artifact-drawer'); if (d.classList.contains('hidden')) openRightDrawer('artifact'); renderArtifactDrawer(); });
    await win.waitForTimeout(1200);
    return { art, r };
  }
  await check('03 Auto-Context Skill: "buat game snake" -> skill ke model asli -> game di Artifact', async () => {
    const { art } = await skillArtifactCheck('buat game snake', gameHtml, /game|snake|arcade/i, /<canvas/i);
    const canvasOk = await win.frameLocator('#artifact-iframe').locator('canvas').count();
    await shot('03-snake-artifact');
    assert(canvasOk > 0, 'canvas game tidak tampil di iframe artifact');
    return `skill: ${art.skills.join(', ')} · artifact #${art.a} · canvas tampil`;
  });
  await check('03 Auto-Context Skill: "buat video motion intro" -> Live Artifact + rekam WebM', async () => {
    const { art } = await skillArtifactCheck('buat video motion intro', motionHtml, /video|motion/i, /MediaRecorder/);
    const rec = await win.frameLocator('#artifact-iframe').locator('text=/rekam|record/i').count();
    await shot('03-motion-artifact');
    assert(rec > 0, 'kontrol rekam tidak tampil');
    return `skill: ${art.skills.join(', ')} · MediaRecorder + tombol rekam tampil`;
  });
  await check('03 Hermes Auto-Learn: /learn menyuling SKILL.md lewat model (tanpa template)', async () => {
    const off = await ev(async () => { const k = JSON.parse(JSON.stringify(state.config)); state.config.provider = 'none'; state.config.activeModel = ''; const n = state.skills.length; const r = await window.pzAI.distill('game').then(() => 'ok', (e) => e.message); state.config = k; return { r, same: state.skills.length === n }; });
    assert(off.same && /model AI/i.test(off.r), 'tanpa model: ' + JSON.stringify(off));
    const rule = 'Setiap game memakai requestAnimationFrame, skor di localStorage, dan kontrol keyboard.';
    await withProvider('mock-script', () => promptAndWait('/learn game SCRIPT=' + b64([JSON.stringify({ name: 'Aturan Game Uji', rule })])));
    const r = await ev(() => ({ s: state.skills.find((x) => x.name === 'Aturan Game Uji'), last: getActiveThread().messages.slice(-1)[0].content.slice(0, 300) }));
    assert(r.s && r.s.body === rule && r.last.includes('Aturan Game Uji'), JSON.stringify(r));
    return 'aturan dari model tersimpan utuh · tanpa model: pesan jelas, tidak ada skill karangan';
  });

  // ---------------------------------------------------------------- 4. Local AI & Providers
  await check('04 Local AI Runner: Auto-Spec asli dari Windows (RAM/CPU/GPU/VRAM) + 30 model', async () => {
    const r = await ev(async () => {
      await detectDeviceHardwareSpecs();
      return { models: LOCAL_AI_MODELS.length, hw: { ...localAiState.hw, gpus: undefined }, label: (document.getElementById('hw-ram-cpu-val') || {}).textContent || '' };
    });
    const realGb = os.totalmem() / 1073741824;
    assert(r.models === 30, 'models ' + r.models);
    assert(r.hw.ramExact === true && Math.abs(r.hw.ramExactGb - realGb) < 0.15, `RAM ${r.hw.ramExactGb} GB vs OS ${realGb.toFixed(1)} GB`);
    assert(r.hw.cores === os.cpus().length, `threads ${r.hw.cores} vs ${os.cpus().length}`);
    assert(r.hw.tier && r.hw.gpuName && !/^~/.test(r.label), 'hw ' + JSON.stringify(r.hw).slice(0, 300));
    return `${r.hw.tier} · ${r.label} · ${r.hw.gpuName} · CPU ${r.hw.cpuModel}`;
  });
  await check('04 HuggingFace Search (online)', async () => {
    const r = await ev(async () => {
      const res = await fetch('https://huggingface.co/api/models?search=qwen2.5&limit=3');
      const j = await res.json();
      return Array.isArray(j) ? j.length : -1;
    });
    assert(r > 0, 'HF API returned ' + r);
    return `${r} hasil dari huggingface.co/api`;
  });
  await check('04 Koneksi runtime lokal (mock Ollama/9Router, CORS desktop)', async () => {
    const r = await ev(async (port) => {
      const res = await fetch(`http://127.0.0.1:${port}/v1/chat/completions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer test-key' },
        body: JSON.stringify({ model: 'mock-llama', messages: [{ role: 'user', content: 'hi' }], stream: false })
      });
      const j = await res.json();
      return { status: res.status, text: j.choices[0].message.content };
    }, mockPort);
    assert(r.status === 200 && r.text.includes('MOCK-OK'), JSON.stringify(r));
    return `HTTP ${r.status} · "${r.text}"`;
  });
  await check('04 UI Providers: Test Ping + Sync /v1/models ke 9Router/Ollama lokal (http://localhost)', async () => {
    await ev(() => switchView('model'));
    await win.waitForSelector('#cfg-endpoint', { state: 'visible', timeout: 5000 });
    const filled = await ev(() => ({ model: document.getElementById('cfg-model-id').value, rel: document.getElementById('cfg-release-ver').value }));
    await win.fill('#cfg-endpoint', `http://localhost:${mockPort}/v1`);
    // Toasts auto-dismiss: counting them races with a dismissal, so mark the ones already shown.
    const markToasts = () => ev(() => document.querySelectorAll('#toast-container > *').forEach((t) => { t.dataset.seen = '1'; }));
    const freshToasts = () => ev(() => [...document.querySelectorAll('#toast-container > *:not([data-seen])')].map((t) => t.textContent).join(' | '));
    await markToasts();
    await win.click('#test-conn-btn');
    await win.waitForFunction(() => [...document.querySelectorAll('#toast-container > *:not([data-seen])')].some(t => /Koneksi OK|Gagal|Buka file HTML/.test(t.textContent)), null, { timeout: 15000 });
    const ping = await freshToasts();
    assert(/Koneksi OK/.test(ping), 'Test Ping: ' + ping);
    await markToasts();
    await win.click('#sync-models-btn');
    await win.waitForFunction(() => [...document.querySelectorAll('#toast-container > *:not([data-seen])')].some(t => /Sync OK|Gagal|Buka file HTML/.test(t.textContent)), null, { timeout: 15000 });
    const sync = await freshToasts();
    const hasModel = await ev(() => state.models.some(m => m.id === 'mock-llama'));
    await shot('04-providers-ping-sync');
    assert(/Sync OK/.test(sync) && hasModel, 'Sync: ' + sync);
    return `field model="${filled.model}" · ${ping.trim()} · ${sync.trim()}`;
  });
  await check('04 Chat streaming via provider 9Router -> http://localhost (bukan simulator)', async () => {
    const prev = await ev((port) => {
      const keep = JSON.parse(JSON.stringify(state.config));
      state.config.provider = '9router';
      state.config.endpointUrl = `http://localhost:${port}/v1`;
      state.config.activeModel = 'mock-llama';
      state.config.fallbackChain = '';
      state.config.streaming = true;
      safeSave(state);
      switchView('chat');
      return keep;
    }, mockPort);
    const before = await ev(() => getActiveThread().messages.length);
    await ev(() => sendPrompt('halo runtime lokal'));
    await win.waitForFunction((n) => getActiveThread().messages.length >= n + 2 && !isStreaming, before, { timeout: 30000 });
    const r = await ev(() => getActiveThread().messages.slice(-1)[0].content);
    await shot('04-chat-local-runtime');
    await ev((keep) => { state.config = keep; safeSave(state); renderModelPicker(); }, prev);
    assert(/MOCK-OK dari runtime lokal/.test(r), 'reply: ' + String(r).slice(0, 200));
    return 'balasan streaming dari runtime lokal diterima';
  });
  await check('04 Agent Desktop: AI mengakses folder, file & perintah komputer (bahasa natural)', async () => {
    const probeDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pz-agent-probe-'));
    fs.writeFileSync(path.join(probeDir, 'probe.txt'), 'ISI-RAHASIA-PROBE');
    await win.click('#exec-mode-btn'); await win.click('[data-exec-opt="turbo"]');
    try {
      const r = await withProvider('mock-agent', () => chatOnce(`tolong lihat isi folder ini di komputerku PROBE_DIR=${probeDir}`));
      await shot('04-agent-desktop-tools');
      assert(/AGENT-FINAL file=true cmd=true/.test(r.content), 'reply: ' + String(r.content).slice(0, 300));
      assert(!/<pz_/.test(r.content), 'raw tool tags leaked into reply');
      assert(['pc_list_folder', 'pc_read_file', 'pc_run_command'].every(t => r.tools.includes(t)), 'tools: ' + r.tools.join(','));
      return 'ls + read + cmd dijalankan otomatis dari chat · ' + r.tools.join(', ');
    } finally {
      await win.click('#exec-mode-btn'); await win.click('[data-exec-opt="auto"]');
      fs.rmSync(probeDir, { recursive: true, force: true });
    }
  });
  const setMode = async (m) => { await win.click('#exec-mode-btn'); await win.click(`[data-exec-opt="${m}"]`); };
  // Native confirm dialog stub: answers in order (0 = Izinkan, 1 = Tolak), records what was asked.
  // Approvals: the in-app card (Antigravity-style) is answered by clicking its real buttons
  // (0 = Izinkan, 1 = Tolak, 2 = Selalu izinkan). Any native dialog would be recorded as NATIVE and fail the checks.
  const stubDialog = async (answers) => {
    await ev((ans) => { window.pzApprovalTest = { queue: ans.slice(), log: [], cards: [] }; }, answers);
    await app.evaluate(({ dialog }) => {
      if (!global.__pzOrigSMB) global.__pzOrigSMB = dialog.showMessageBox;
      global.__pzNative = [];
      dialog.showMessageBox = async (_w, o) => { global.__pzNative.push('NATIVE ' + o.message); return { response: 1 }; };
    });
  };
  const dialogCalls = async () => [...(await ev(() => (window.pzApprovalTest ? window.pzApprovalTest.log : []))), ...(await app.evaluate(() => global.__pzNative || []))];
  const approvalCards = () => ev(() => (window.pzApprovalTest ? window.pzApprovalTest.cards : []));
  const unstubDialog = async () => {
    await ev(() => { window.pzApprovalTest = null; });
    await app.evaluate(({ dialog }) => { if (global.__pzOrigSMB) dialog.showMessageBox = global.__pzOrigSMB; });
  };
  await ev(() => { window.pzAgentRetryWait = 60; });

  await check('04 Agent mode AUTO: baca folder tanpa dialog, perintah minta konfirmasi (Tolak lalu Izinkan)', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pz-auto-'));
    fs.writeFileSync(path.join(dir, 'data-auto.csv'), 'a,b\n1,2\n');
    fs.mkdirSync(path.join(dir, 'subfolder'));
    await setMode('auto');
    await stubDialog([1, 0]);
    try {
      const script = [`<pz_ls path="${dir}"/>`, '<pz_cmd>echo PZ_DENY_TEST</pz_cmd>', '<pz_cmd>echo PZ_ALLOW_TEST</pz_cmd>'];
      const r = await withProvider('mock-script', () => chatOnce('uji mode auto SCRIPT=' + b64(script)));
      const calls = await dialogCalls();
      assert(/\[DIR\] subfolder/.test(r.content) && /data-auto\.csv\s+\(8 B\)/.test(r.content), 'listing salah: ' + r.content.slice(0, 400));
      assert(calls.length === 2 && calls.every(c => /menjalankan perintah OS/.test(c)), 'dialog: ' + JSON.stringify(calls));
      assert(/PZ_DENY_TEST -> DITOLAK pengguna/.test(r.content), 'deny tidak dihormati: ' + r.content.slice(0, 600));
      assert(/echo PZ_ALLOW_TEST -> exit 0[\s\S]*PZ_ALLOW_TEST/.test(r.content), 'allow tidak jalan: ' + r.content.slice(0, 600));
      return 'ls tanpa dialog (subfolder + data-auto.csv 8 B) · dialog #1 Tolak -> DITOLAK · dialog #2 Izinkan -> exit 0';
    } finally { await unstubDialog(); fs.rmSync(dir, { recursive: true, force: true }); }
  });
  await check('04 Agent tulis file nyata (Auto + konfirmasi) -> isi file di disk persis', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pz-write-'));
    const target = path.join(dir, 'laporan', 'hasil.md');
    const body = '# Laporan PILUSZERO\nbaris kedua: 123\nakhir';
    await setMode('auto');
    await stubDialog([0]);
    try {
      const r = await withProvider('mock-script', () => chatOnce('uji tulis SCRIPT=' + b64([`<pz_write path="${target}">\n${body}\n</pz_write>`])));
      const calls = await dialogCalls();
      const disk = fs.existsSync(target) ? fs.readFileSync(target, 'utf8') : null;
      assert(disk === body, 'isi disk: ' + JSON.stringify(disk));
      assert(calls.length === 1 && /menulis file/.test(calls[0]) && /file baru/.test(calls[0]), 'dialog: ' + JSON.stringify(calls));
      const cards = await approvalCards();
      assert(cards.length === 1 && cards[0].kind === 'write' && cards[0].text.includes(target) && /# Laporan PILUSZERO/.test(cards[0].text) && cards[0].text.includes(Buffer.byteLength(body) + ' byte') && /File baru/.test(cards[0].text), 'kartu: ' + JSON.stringify(cards));
      assert(new RegExp(`OK, ${Buffer.byteLength(body)} byte`).test(r.content), r.content.slice(0, 300));
      return `${target.replace(os.tmpdir(), '%TEMP%')} · ${Buffer.byteLength(body)} byte persis · folder dibuat otomatis`;
    } finally { await unstubDialog(); fs.rmSync(dir, { recursive: true, force: true }); }
  });
  await check('04 Agent mode TANYA: buka aplikasi ditolak -> tidak ada yang dibuka', async () => {
    await setMode('ask');
    await stubDialog([1]);
    try {
      const r = await withProvider('mock-script', () => chatOnce('uji tanya SCRIPT=' + b64(['<pz_launch target="notepad"/>'])));
      const calls = await dialogCalls();
      assert(calls.length === 1 && /membuka aplikasi/.test(calls[0]), 'dialog: ' + JSON.stringify(calls));
      assert(/pz_launch notepad -> GAGAL: Dibatalkan oleh pengguna/.test(r.content), r.content.slice(0, 300));
      return 'dialog konfirmasi muncul · Tolak -> notepad tidak dibuka';
    } finally { await unstubDialog(); await setMode('auto'); }
  });
  await check('04 Penjaga anti-tebak: AI menjawab data komputer tanpa alat -> dipaksa verifikasi', async () => {
    await setMode('turbo');
    try {
      mockLog.lazyCalls = 0;
      const r = await withProvider('mock-lazy', () => chatOnce('Berapa GB ruang kosong di drive C: komputerku?'));
      assert(/FINAL-NUDGE cmd=true/.test(r.content), 'reply: ' + r.content.slice(0, 300));
      assert(!/999\.99/.test(r.content) && !/PZ_NO_TOOL/.test(r.content), 'tebakan bocor: ' + r.content.slice(0, 300));
      assert(r.tools.includes('pc_run_command'), 'tools: ' + r.tools.join(','));
      const c1 = mockLog.lazyCalls;
      mockLog.lazyCalls = 0;
      const g = await withProvider('mock-lazy', () => chatOnce('Jelaskan singkat apa itu fotosintesis NOTOOLQ'));
      assert(g.content === 'Jawaban umum tanpa alat.' && mockLog.lazyCalls === 1, 'pertanyaan umum terganggu: ' + JSON.stringify({ c: g.content, calls: mockLog.lazyCalls }));
      mockLog.lazyCalls = 0;
      const n = await withProvider('mock-lazy', () => chatOnce('lihat folder ini SAYNOTOOL'));
      assert(n.content === 'Jawaban awal asli.' && mockLog.lazyCalls === 2, 'PZ_NO_TOOL: ' + JSON.stringify({ c: n.content, calls: mockLog.lazyCalls }));
      return 'tebakan 999.99 GB dibuang -> pz_cmd dijalankan (' + c1 + ' request) · pertanyaan umum 1 request · PZ_NO_TOOL -> jawaban awal dipertahankan';
    } finally { await setMode('auto'); }
  });
  await check('04 Agent patuh izin: Akses File OFF -> alat ditolak + AI diberi tahu', async () => {
    const dir = os.tmpdir();
    await ev(() => { const t = document.getElementById('perm-fs-toggle'); t.checked = false; t.dispatchEvent(new Event('change')); });
    try {
      const r = await withProvider('mock-script', () => chatOnce('uji izin SCRIPT=' + b64([`<pz_ls path="${dir}"/>`])));
      assert(/Akses File & Folder DINONAKTIFKAN/.test(mockLog.lastSystem), 'system prompt tidak memberi tahu izin OFF');
      assert(!/<pz_ls/.test(mockLog.lastSystem), 'alat file masih ditawarkan saat izin OFF');
      assert(/ERROR: Izin Akses File & Folder dinonaktifkan/.test(r.content), r.content.slice(0, 300));
      return 'pz_ls -> ERROR izin dinonaktifkan · alat file tidak ditawarkan ke AI';
    } finally {
      await ev(() => { const t = document.getElementById('perm-fs-toggle'); t.checked = true; t.dispatchEvent(new Event('change')); });
    }
  });
  await check('04 Agent tahu folder nyata pengguna (Desktop/Downloads/drive) + tag dalam code block tetap jalan', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pz-fence-'));
    fs.writeFileSync(path.join(dir, 'fence.txt'), 'x');
    try {
      const r = await withProvider('mock-script', () => chatOnce('uji fence SCRIPT=' + b64(["Baik.\n```xml\n<pz_ls path='" + dir + "'></pz_ls>\n```"])));
      const sys = mockLog.lastSystem;
      const real = await app.evaluate(({ app: a }) => ({ downloads: a.getPath('downloads'), desktop: a.getPath('desktop') }));
      assert(sys.includes('Downloads: ' + real.downloads) && sys.includes('Desktop: ' + real.desktop) && /Drive: C:\\/.test(sys), 'paths tidak ada di prompt');
      assert(/fence\.txt/.test(r.content) && !/```xml\s*```/.test(r.content), r.content.slice(0, 300));
      return `Downloads=${real.downloads} · Desktop=${real.desktop} · tag dalam \`\`\`xml dieksekusi`;
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  });
  // ------------------------------------------------------------ Agen otonom (v1.1)
  const toolResults = (content) => String(content || '');
  await check('04 Agen otonom: pz_edit SEARCH/REPLACE (unik, CRLF, ambigu, tidak ketemu) -> isi disk persis', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pz-edit-'));
    const f1 = path.join(dir, 'app.js');
    const f2 = path.join(dir, 'win.txt');
    fs.writeFileSync(f1, 'const a = 1;\nconst b = 2;\nconsole.log(a + b);\n');
    fs.writeFileSync(f2, 'baris satu\r\nbaris dua\r\nbaris tiga\r\n');
    await setMode('turbo');
    try {
      const script = [
        `<pz_edit path="${f1}">\n<<<<<<< SEARCH\nconst b = 2;\n=======\nconst b = 40;\nconst c = 1;\n>>>>>>> REPLACE\n<<<<<<< SEARCH\nconsole.log(a + b);\n=======\nconsole.log(a + b + c);\n>>>>>>> REPLACE\n</pz_edit>`,
        `<pz_edit path="${f2}">\n<<<<<<< SEARCH\nbaris dua\nbaris tiga\n=======\nbaris DUA\n>>>>>>> REPLACE\n</pz_edit>`,
        `<pz_edit path="${f1}">\n<<<<<<< SEARCH\nconst\n=======\nlet\n>>>>>>> REPLACE\n</pz_edit>`,
        `<pz_edit path="${f1}">\n<<<<<<< SEARCH\ntidak ada di file\n=======\nx\n>>>>>>> REPLACE\n</pz_edit>`,
        `<pz_edit path="${f1}" all="true">\n<<<<<<< SEARCH\nconst \n=======\nlet \n>>>>>>> REPLACE\n</pz_edit>`
      ];
      const r = await withProvider('mock-script', () => chatOnce('uji edit SCRIPT=' + b64(script)));
      const d1 = fs.readFileSync(f1, 'utf8');
      const d2 = fs.readFileSync(f2, 'utf8');
      assert(d1 === 'let a = 1;\nlet b = 40;\nlet c = 1;\nconsole.log(a + b + c);\n', 'app.js: ' + JSON.stringify(d1));
      assert(d2 === 'baris satu\r\nbaris DUA\r\n', 'win.txt (CRLF): ' + JSON.stringify(d2));
      assert(/OK, 2 penggantian/.test(r.content) && /ditemukan 3 kali/.test(r.content) && /tidak ditemukan persis/.test(r.content) && /OK, 3 penggantian/.test(r.content), r.content.slice(0, 900));
      assert(r.tools.filter((t) => t === 'pc_edit_file').length === 5, 'tools: ' + r.tools.join(','));
      return '2 blok sekaligus · CRLF dipertahankan · ambigu (3x) ditolak · tidak ketemu ditolak · all="true" 3 ganti · isi disk persis';
    } finally { await setMode('auto'); fs.rmSync(dir, { recursive: true, force: true }); }
  });

  await check('04 Agen otonom: pz_find + pz_grep rekursif (lewati node_modules)', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pz-find-'));
    fs.mkdirSync(path.join(dir, 'src', 'deep', 'er'), { recursive: true });
    fs.mkdirSync(path.join(dir, 'node_modules', 'pkg'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'src', 'main.js'), 'import x from "y";\n// TODO_PZ: rapikan\n');
    fs.writeFileSync(path.join(dir, 'src', 'deep', 'er', 'util.js'), 'export const z = 1;\n\n\n// TODO_PZ: tes\n');
    fs.writeFileSync(path.join(dir, 'src', 'notes.md'), 'TODO_PZ di markdown\n');
    fs.writeFileSync(path.join(dir, 'node_modules', 'pkg', 'index.js'), '// TODO_PZ: jangan muncul\n');
    try {
      const script = [`<pz_find path="${dir}" pattern="*.js"/>`, `<pz_grep path="${dir}" query="TODO_PZ" glob="*.js"/>`, `<pz_grep path="${dir}" query="TODO_PZ:\\s+\\w+" regex="true"/>`];
      const r = await withProvider('mock-script', () => chatOnce('uji cari SCRIPT=' + b64(script)));
      const c = r.content;
      assert(/-> 2 hasil/.test(c) && /main\.js/.test(c) && /util\.js/.test(c), 'find: ' + c.slice(0, 600));
      assert(!/node_modules/.test(c), 'node_modules ikut: ' + c.slice(0, 900));
      assert(/-> 2 baris cocok dari 2 file/.test(c) && /main\.js:2: \/\/ TODO_PZ: rapikan/.test(c) && /util\.js:4: \/\/ TODO_PZ: tes/.test(c), 'grep: ' + c.slice(0, 900));
      assert(/-> 2 baris cocok dari 3 file/.test(c), 'grep regex: ' + c.slice(0, 900));
      return 'find *.js = 2 (main.js, deep/er/util.js) · grep baris 2 & 4 tepat · regex · node_modules dilewati';
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  });

  await check('04 Agen otonom: PowerShell + proses latar belakang (start -> output -> stop)', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pz-proc-'));
    fs.writeFileSync(path.join(dir, 'server.js'), "let n=0;console.log('SERVER-SIAP');setInterval(()=>console.log('tick '+(++n)),300);");
    await setMode('turbo');
    try {
      const script = [
        '<pz_cmd shell="powershell">$x = 6 * 7; Write-Output "PS-HASIL=$x"; (Get-Item .).FullName</pz_cmd>',
        // wait 4 s (the bridge default): with wait="2" a node start slowed down by other load on the PC once gave
        // "(belum ada output)" before SERVER-SIAP (v1.1.3, JS engine run while another Chromium was rendering)
        `<pz_cmd background="true" cwd="${dir}" wait="4">node server.js</pz_cmd>`,
        '<pz_proc/>',
        '<pz_proc id="1" action="stop"/>',
        '<pz_proc id="1"/>'
      ];
      const r = await withProvider('mock-script', () => chatOnce('uji proses SCRIPT=' + b64(script), 60000));
      const c = r.content;
      assert(/PS-HASIL=42/.test(c), 'powershell: ' + c.slice(0, 500));
      assert(/proses #\d+ \(pid \d+\) BERJALAN[\s\S]*SERVER-SIAP/.test(c), 'background: ' + c.slice(0, 900) + ' … ' + c.slice(-900));
      const id = (c.match(/proses #(\d+)/) || [])[1];
      assert(id === '1', 'id proses: ' + id);
      assert(/#1 pid \d+ BERJALAN/.test(c) && /-> dihentikan/.test(c) && /pz_proc #1 berhenti/.test(c), 'stop: ' + c.slice(-1200));
      const ticks = (c.match(/tick \d+/g) || []).length;
      return `PowerShell 6*7=42 · node server.js latar BERJALAN (SERVER-SIAP + ${ticks} tick) · dihentikan & status berhenti`;
    } finally { await setMode('auto'); fs.rmSync(dir, { recursive: true, force: true }); }
  });

  await check('04 Agen otonom: pz_trash -> Recycle Bin dengan konfirmasi (Auto: Tolak lalu Izinkan)', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pz-trash-'));
    const f = path.join(dir, 'buang-aku.txt');
    fs.writeFileSync(f, 'sampah');
    await setMode('auto');
    await stubDialog([1, 0]);
    try {
      const r = await withProvider('mock-script', () => chatOnce('uji hapus SCRIPT=' + b64([`<pz_trash path="${f}"/>`, `<pz_trash path="${f}"/>`])));
      const calls = await dialogCalls();
      assert(calls.length === 2 && calls.every((x) => /Recycle Bin/.test(x)), 'dialog: ' + JSON.stringify(calls));
      assert(/DITOLAK pengguna/.test(r.content) && /dipindahkan ke Recycle Bin/.test(r.content), r.content.slice(0, 500));
      assert(!fs.existsSync(f), 'file masih ada');
      return 'Tolak -> file tetap ada · Izinkan -> dipindah ke Recycle Bin (bukan dihapus permanen)';
    } finally { await unstubDialog(); fs.rmSync(dir, { recursive: true, force: true }); }
  });

  await check('04 Agen otonom: web search + baca halaman (mock, deterministik)', async () => {
    const script = ['<pz_search>harga kopi PILUSZERO</pz_search>', `<pz_fetch url="http://127.0.0.1:${mockPort}/page.html"/>`];
    const r = await withProvider('mock-script', () => chatOnce('uji web SCRIPT=' + b64(script)));
    const c = r.content;
    assert(/-> 2 hasil/.test(c) && /Kopi Nusantara Resmi\n\s+https:\/\/kopi\.example\/harga/.test(c) && /Rp 25\.000 per cangkir/.test(c), 'search: ' + c.slice(0, 700));
    assert(/HTTP 200 · Halaman Uji PILUSZERO/.test(c) && /# Judul Utama/.test(c) && /- Poin satu/.test(c) && !/alert\(/.test(c), 'fetch: ' + c.slice(0, 1200));
    assert(/Dokumentasi -> http:\/\/127\.0\.0\.1:\d+\/docs/.test(c), 'links: ' + c.slice(-600));
    assert(r.tools.includes('web_search') && r.tools.includes('web_fetch'), r.tools.join(','));
    return 'Bing-redirect di-decode ke URL asli · HTML -> teks (judul, list, tanpa script) · link absolut';
  });

  await check('04 Web search: hasil acak dari mesin pencari yang membatasi akses ditolak, agen diberi tahu apa adanya', async () => {
    const script = ['<pz_search>jadwal kereta bandung ACAK</pz_search>'];
    const r = await withProvider('mock-script', () => chatOnce('uji web SCRIPT=' + b64(script)));
    const c = r.content;
    assert(/Tidak ada hasil yang cocok dengan "jadwal kereta bandung ACAK"/.test(c) && /pz_fetch/.test(c), 'model menerima: ' + c.slice(0, 500));
    assert(!/lirik\.example|game\.example|pdf\.example/.test(c), 'hasil acak sampai ke model: ' + c.slice(0, 500));
    return 'hasil acak (lirik / game / pdf) tidak diteruskan · model diminta pz_fetch ke situs resmi';
  });

  await check('04 Agen otonom: rencana pz_todo + penjaga "rencana belum tuntas"', async () => {
    mockLog.planCalls = 0;
    const r = await withProvider('mock-plan', () => chatOnce('kerjakan tugas berencana'));
    assert(/PLAN-FINAL done=2\/2/.test(r.content), r.content.slice(0, 400));
    assert(!/SELESAI-PREMATUR/.test(r.content), 'jawaban prematur bocor');
    assert(r.tools.filter((t) => t === 'agent_plan').length === 2, r.tools.join(','));
    return `rencana 0/2 -> model berhenti prematur -> didorong lanjut -> 2/2 -> jawaban akhir (${mockLog.planCalls} request)`;
  });

  await check('04 Agen otonom: memori jangka panjang tersimpan & dipakai di chat berikutnya', async () => {
    const note = 'Pengguna suka laporan dalam tabel MEM-' + Date.now();
    const r = await withProvider('mock-script', () => chatOnce('uji memori SCRIPT=' + b64([`<pz_remember>${note}</pz_remember>`, `<pz_remember>${note}</pz_remember>`])));
    assert(/tersimpan \(\d+ catatan/.test(r.content) && /sudah ada di memori/.test(r.content), r.content.slice(0, 400));
    const file = path.join(userData, 'PILUZERO-MEMORY.md');
    const disk = fs.readFileSync(file, 'utf8');
    assert(disk.split(note).length === 2, 'memori disk: ' + disk);
    await withProvider('mock-script', () => chatOnce('chat baru SCRIPT=' + b64([])));
    const times = mockLog.lastSystem.split(note).length - 1; // in the Hub list part of the prompt, and not a second time from the file
    assert(times === 1, `memori ${times}x di system prompt (harus tepat 1x)`);
    return 'tersimpan 1x (duplikat diabaikan) di userData/PILUZERO-MEMORY.md · tepat 1x di system prompt chat berikutnya';
  });

  await check('04 Agen otonom: penjaga memori — "tolong ingat" benar-benar disimpan, bukan hanya diiyakan', async () => {
    mockLog.forgetCalls = 0;
    const tag = 'MEMG-' + Date.now();
    const r = await withProvider('mock-forget', () => chatOnce(`Tolong ingat untuk seterusnya: panggil aku bro. FORGET=${tag}`));
    assert(/MEM-SAVED true/.test(r.content) && !/Sudah kuingat/.test(r.content), r.content.slice(0, 300));
    assert(r.tools.includes('agent_memory'), r.tools.join(','));
    const disk = fs.readFileSync(path.join(userData, 'PILUZERO-MEMORY.md'), 'utf8');
    assert(disk.includes(tag), 'memori disk: ' + disk.slice(-300));
    assert(mockLog.forgetCalls === 3, 'request ke model: ' + mockLog.forgetCalls);
    return `model bilang "Sudah kuingat" tanpa menyimpan -> penjaga meminta pz_remember -> tertulis di PILUZERO-MEMORY.md (${mockLog.forgetCalls} request)`;
  });

  await check('04 Agen otonom: penjaga memori — balasan "</final>" saja bukan jawaban -> diminta lagi, lalu benar-benar disimpan', async () => {
    mockLog.junkCalls = 0;
    const tag = 'MEMJ-' + Date.now();
    const r = await withProvider('mock-forget-junk', () => chatOnce(`Tolong ingat untuk seterusnya: panggil aku bro. FORGET=${tag}`));
    assert(/MEM-SAVED true/.test(r.content) && !/<\/final>/.test(r.content), r.content.slice(0, 300));
    assert(r.tools.includes('agent_memory'), r.tools.join(','));
    const disk = fs.readFileSync(path.join(userData, 'PILUZERO-MEMORY.md'), 'utf8');
    assert(disk.includes(tag), 'memori disk: ' + disk.slice(-300));
    assert(mockLog.junkCalls === 4, 'request ke model: ' + mockLog.junkCalls);
    return `"Sudah kuingat" tanpa menyimpan -> penjaga memori -> model membalas "</final>" saja -> diminta jawaban lagi -> pz_remember -> tertulis di PILUZERO-MEMORY.md (${mockLog.junkCalls} request)`;
  });

  await check('04 Agen otonom: alat ditulis dalam format internal model (<|...|> to=pz_ls, XML <invoke name="pz_ls">) -> diminta tulis ulang, alat tetap jalan', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pz-leak-'));
    fs.writeFileSync(path.join(dir, 'bocor.txt'), 'x');
    const done = [];
    for (const fmt of ['token', 'xml']) {
      mockLog.leakCalls = 0;
      const r = await withProvider('mock-leak', () => chatOnce(`apa isi folder ini LEAK_DIR=${dir} LEAK_FMT=${fmt}`));
      assert(/LEAK-FIXED true/.test(r.content) && !/<\||<invoke|mz_facsimile/.test(r.content), fmt + ': ' + r.content.slice(0, 300));
      assert(r.tools.includes('pc_list_folder'), fmt + ': ' + r.tools.join(','));
      assert(mockLog.leakCalls === 3, fmt + ': request ke model: ' + mockLog.leakCalls);
      done.push(`${fmt} ${mockLog.leakCalls} request`);
    }
    return `token template & XML <invoke> tidak tampil ke pengguna · model diminta tulis ulang -> pz_ls jalan di folder nyata (${done.join(', ')})`;
  });

  await check('04 Agen otonom: model hanya menyebut rencana ("Saya akan memeriksa…") tanpa alat -> diminta langsung mengerjakan, alat jalan', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pz-intent-'));
    fs.writeFileSync(path.join(dir, 'niat.txt'), 'x');
    mockLog.intentDir = dir;
    await setMode('turbo');
    try {
      mockLog.intentCalls = 0;
      // No "computer" words in the request, so the anti-guess guard stays quiet: only the intent guard acts.
      const r = await withProvider('mock-intent', () => chatOnce('temukan catatan niat di proyek ini'));
      assert(/INTENT-DONE true/.test(r.content) && !/Saya akan memeriksa/.test(r.content), r.content.slice(0, 300));
      assert(r.tools.includes('pc_list_folder'), r.tools.join(','));
      assert(mockLog.intentCalls === 3, 'request ke model: ' + mockLog.intentCalls);
      const c1 = mockLog.intentCalls;
      mockLog.intentCalls = 0;
      const n = await withProvider('mock-intent', () => chatOnce('beri contoh print di python INTENTNOTOOL'));
      assert(n.content === 'Oke, saya akan buatkan contohnya: print(1) mencetak angka 1.' && mockLog.intentCalls === 2, 'PZ_NO_TOOL: ' + JSON.stringify({ c: n.content, calls: mockLog.intentCalls }));
      return `"Saya akan memeriksa…" tanpa alat -> diminta mengerjakan -> pz_ls jalan di folder nyata (${c1} request) · PZ_NO_TOOL -> jawaban awal dipertahankan (2 request)`;
    } finally { await setMode('auto'); fs.rmSync(dir, { recursive: true, force: true }); }
  });

  await check('04 Agen otonom: tag alat ditulis dengan spasi ("< pz_edit …>") tetap dijalankan, file benar-benar berubah', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pz-spaced-'));
    const f = path.join(dir, 'harga.txt');
    fs.writeFileSync(f, 'harga = 0\n');
    mockLog.spacedFile = f;
    await setMode('turbo');
    try {
      mockLog.spacedCalls = 0;
      const r = await withProvider('mock-spaced', () => chatOnce('ubah harga di catatan itu jadi 42'));
      assert(r.content === 'SPACED-DONE', r.content.slice(0, 300));
      assert(r.tools.includes('pc_read_file') && r.tools.includes('pc_edit_file'), r.tools.join(','));
      const now = fs.readFileSync(f, 'utf8');
      assert(now === 'harga = 42\n', 'isi file: ' + JSON.stringify(now));
      assert(mockLog.spacedCalls === 3, 'request ke model: ' + mockLog.spacedCalls);
      return `< pz_read/> lalu < pz_edit>…</ pz_edit> -> keduanya dijalankan, isi file nyata "harga = 42" (${mockLog.spacedCalls} request)`;
    } finally { await setMode('auto'); fs.rmSync(dir, { recursive: true, force: true }); }
  });

  await check('04 Jawaban yang hanya berisi tag <browser_open> -> halaman dibuka + pesan jelas (bukan gelembung kosong)', async () => {
    const url = `http://127.0.0.1:${mockPort}/page.html`;
    const prev = await ev(() => window.piluzeroBrowser.getCurrentUrl());
    let r;
    let shown;
    try {
      r = await withProvider('mock-script', () => chatOnce('uji tag browser SCRIPT=' + b64([`<browser_open url="${url}" />`])));
      shown = await ev(() => document.getElementById('hdr-br-url').value);
    } finally {
      // The browser checks in section 07 start from the default page: put the browser back as it was.
      await ev((u) => { window.piluzeroBrowser.open(u); closeAllRightDrawers(); }, prev);
    }
    assert(r.content === `_Sang Penjaga membuka ${url} di browser bawaan._`, JSON.stringify(r.content));
    assert(shown === url, 'browser bawaan: ' + shown);
    // With the agent tools on, the model gets the action that really sends the page back; without them it is told it only shows a page.
    const prompt = mockLog.lastSystem;
    assert(/<pz_studio action="browser_open"/.test(prompt) && !/\[Built-in Browser Access\]/.test(prompt), 'prompt dengan alat agen tidak menawarkan aksi browser');
    const plain = await ev(() => { const keep = state.tools.desktopAgent; state.tools.desktopAgent = false; try { return buildEffectiveSystemPrompt(); } finally { state.tools.desktopAgent = keep; } });
    assert(/isinya tidak dikirim balik kepadamu/.test(plain) && !/browser_read/.test(plain), 'prompt tanpa alat agen: ' + (plain.match(/\[Built-in Browser Access\][^\n]*/) || [''])[0]);
    return `halaman terbuka di browser bawaan · jawaban: "${r.content}" · prompt: aksi browser asli bila alat agen aktif, tanpa janji membaca bila tidak`;
  });

  await check('04 Agen otonom: klaim "berhasil" padahal tes masih GAGAL -> diminta perbaiki & verifikasi, tes nyata lulus', async () => {
    mockLog.claimCalls = 0;
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pz-claim-'));
    fs.mkdirSync(path.join(dir, 'src'));
    fs.writeFileSync(path.join(dir, 'src', 'diskon.js'), 'function hargaDiskon(harga, persen) {\n  return harga - harga * persen;\n}\nmodule.exports = { hargaDiskon };\n');
    fs.writeFileSync(path.join(dir, 'test.js'), "const { hargaDiskon } = require('./src/diskon');\nconst ok = hargaDiskon(100000, 10) === 90000 && hargaDiskon(80000, 0) === 80000;\nconsole.log(ok ? 'SEMUA TES PASS' : 'TES GAGAL');\nprocess.exitCode = ok ? 0 : 1;\n");
    await setMode('turbo');
    try {
      const r = await withProvider('mock-claim', () => chatOnce(`perbaiki bug sampai node test.js lulus CLAIM_DIR=${dir}`, 60000));
      assert(/CLAIM-FIXED true/.test(r.content) && !/Semua tes kini lulus/.test(r.content), r.content.slice(0, 300));
      assert(r.tools.filter((t) => t === 'pc_run_command').length === 2 && r.tools.includes('pc_edit_file'), r.tools.join(','));
      assert(mockLog.claimCalls === 5, 'request ke model: ' + mockLog.claimCalls);
      let real;
      try { real = require('child_process').execFileSync(process.execPath.includes('electron') ? 'node' : process.execPath, ['test.js'], { cwd: dir, encoding: 'utf8' }).trim(); } catch (e) { real = 'GAGAL ' + String(e.stdout || '').trim(); }
      assert(real === 'SEMUA TES PASS', 'tes nyata: ' + real);
      return `tes exit 1 lalu model mengklaim "Berhasil... semua tes lulus" -> penjaga meminta bukti -> edit + tes ulang -> node test.js nyata: ${real} (${mockLog.claimCalls} request)`;
    } finally { await setMode('auto'); fs.rmSync(dir, { recursive: true, force: true }); }
  });

  await check('04 Agen otonom: jawaban "file berisi ..." tanpa pz_write -> diminta menulis sungguhan, file nyata ada & isinya benar', async () => {
    mockLog.fakeWriteCalls = 0;
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pz-fakewrite-'));
    fs.writeFileSync(path.join(dir, 'data.csv'), 'nama,nilai\nAni,90\nBudi,75\nCitra,88\n');
    await setMode('turbo');
    try {
      const r = await withProvider('mock-fakewrite', () => chatOnce(`Baca data.csv, hitung rata-rata kolom nilai, lalu tulis hasilnya ke file ringkasan.txt WRITE_DIR=${dir}`, 60000));
      assert(/WRITE-FIXED true/.test(r.content) && !/hasil telah diverifikasi/.test(r.content), r.content.slice(0, 300));
      assert(r.tools.includes('pc_write_file') && r.tools.filter((t) => t === 'pc_read_file').length === 2, r.tools.join(','));
      assert(mockLog.fakeWriteCalls === 5, 'request ke model: ' + mockLog.fakeWriteCalls);
      const disk = fs.readFileSync(path.join(dir, 'ringkasan.txt'), 'utf8');
      assert(disk === 'rata-rata = 84.33', 'isi file: ' + JSON.stringify(disk));
      return `model membaca data.csv lalu menjawab "File ringkasan.txt berisi ..." tanpa pz_write -> penjaga meminta menulis -> ringkasan.txt nyata: "${disk}" (${mockLog.fakeWriteCalls} request)`;
    } finally { await setMode('auto'); fs.rmSync(dir, { recursive: true, force: true }); }
  });

  await check('04 Agen otonom: hasil "node --check" tanpa pz_cmd -> diminta menjalankan sungguhan, perintah nyata jalan', async () => {
    mockLog.fakeCheckCalls = 0;
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pz-fakecheck-'));
    await setMode('turbo');
    try {
      const r = await withProvider('mock-fakecheck', () => chatOnce(`Create game.js, then check your work: run node --check game.js RUN_DIR=${dir}`, 60000));
      assert(/RUN-FIXED true/.test(r.content) && !/reported no syntax errors/.test(r.content), r.content.slice(0, 300));
      assert(r.tools.includes('pc_write_file') && r.tools.includes('pc_run_command'), r.tools.join(','));
      assert(mockLog.fakeCheckCalls === 4, 'request ke model: ' + mockLog.fakeCheckCalls);
      const disk = fs.readFileSync(path.join(dir, 'game.js'), 'utf8');
      assert(/console\.log\(skor\)/.test(disk), 'isi file: ' + JSON.stringify(disk));
      return `model menulis game.js lalu mengaku "node --check … no syntax errors" tanpa pz_cmd -> penjaga meminta menjalankan -> node --check nyata: CHECK-OK (${mockLog.fakeCheckCalls} request)`;
    } finally { await setMode('auto'); fs.rmSync(dir, { recursive: true, force: true }); }
  });

  await check('04 Agen otonom: max_tokens >= 8192 · tag terpotong dipulihkan · loop macet dihentikan', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pz-trunc-'));
    const target = path.join(dir, 'besar.txt');
    const prevTok = await ev(() => state.config.maxTokens);
    await setMode('turbo');
    try {
      mockLog.maxTokens = [];
      const r = await withProvider('mock-script', () => chatOnce('uji potong SCRIPT=' + b64([`<pz_write path="${target}">baris 1\nbaris 2 (balasan habis di sini`, `<pz_write path="${target}">utuh</pz_write>`])));
      assert(/tag pz_write terpotong/.test(r.content) && /OK, 4 byte/.test(r.content), r.content.slice(0, 600));
      assert(fs.readFileSync(target, 'utf8') === 'utuh', 'file');
      assert(mockLog.maxTokens.length && mockLog.maxTokens.every((t) => t >= 8192), 'max_tokens: ' + JSON.stringify(mockLog.maxTokens));
      assert((await ev(() => state.config.maxTokens)) === prevTok, 'setelan Max Tokens pengguna berubah');
      mockLog.repeatCalls = 0;
      const s = await withProvider('mock-repeat', () => chatOnce('uji macet'));
      assert(/alat yang sama dipanggil berulang/.test(s.content) && mockLog.repeatCalls === 5, JSON.stringify({ c: s.content.slice(0, 300), calls: mockLog.repeatCalls }));
      return `tag terpotong -> ERROR ke model -> ditulis ulang utuh · max_tokens dikirim ${mockLog.maxTokens[0]} (setelan pengguna ${prevTok} tetap) · loop sama 5x -> dihentikan + peringatan`;
    } finally { await setMode('auto'); fs.rmSync(dir, { recursive: true, force: true }); }
  });

  await check('04 Agen otonom: tugas 9 langkah — rencana, buat proyek, jalankan, error, perbaiki, verifikasi', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pz-proj-'));
    const file = path.join(dir, 'hitung.js');
    await setMode('turbo');
    try {
      const script = [
        '<pz_todo>\n- [ ] buat hitung.js\n- [ ] jalankan\n- [ ] perbaiki bila error\n</pz_todo>',
        `<pz_write path="${file}">\nconst primes = [];\nfor (let n = 2; n < 1000; n++) if (isPrime(n)) primes.push(n);\nconsole.log('JUMLAH=' + primes.reduce((a, b) => a + b, 0));\n</pz_write>`,
        `<pz_cmd cwd="${dir}">node hitung.js</pz_cmd>`,
        `<pz_grep path="${file}" query="isPrime"/>`,
        `<pz_edit path="${file}">\n<<<<<<< SEARCH\nconst primes = [];\n=======\nconst isPrime = (n) => { for (let d = 2; d * d <= n; d++) if (n % d === 0) return false; return n > 1; };\nconst primes = [];\n>>>>>>> REPLACE\n</pz_edit>`,
        `<pz_cmd cwd="${dir}">node hitung.js</pz_cmd>`,
        `<pz_read path="${file}" from="1" to="2"/>`,
        '<pz_todo>\n- [x] buat hitung.js\n- [x] jalankan\n- [x] perbaiki bila error\n</pz_todo>'
      ];
      const r = await withProvider('mock-script', () => chatOnce('buat dan jalankan proyek SCRIPT=' + b64(script), 60000));
      const c = r.content;
      assert(/isPrime is not defined/.test(c), 'error pertama tidak tertangkap: ' + c.slice(0, 1500));
      assert(/node hitung\.js -> exit 0[\s\S]*JUMLAH=76127/.test(c), 'hasil akhir salah: ' + c.slice(-1500));
      assert(/baris 1-2 dari \d+\n\s+1\| const isPrime/.test(c), 'read range: ' + c.slice(-900));
      assert(r.tools.filter((t) => t !== 'auto_context_skill').length === 8, 'tools: ' + r.tools.join(','));
      const real = require('child_process').execFileSync(process.execPath.includes('electron') ? 'node' : process.execPath, [file], { encoding: 'utf8' }).trim();
      assert(real === 'JUMLAH=76127', 'verifikasi independen: ' + real);
      return '8 alat berurutan · error "isPrime is not defined" -> pz_edit -> JUMLAH=76127 (dicek ulang independen) · rencana 3/3';
    } finally { await setMode('auto'); fs.rmSync(dir, { recursive: true, force: true }); }
  });

  await check('04 Tampilan agen rapi: panel "Aktivitas agen" ringkas + kolom chat tidak terpotong (teks panjang)', async () => {
    const tl = await ev(() => {
      const m = getActiveThread().messages.slice(-1)[0];
      const el = document.querySelector('[data-pz-timeline="' + m.id + '"]');
      return el ? { open: el.open, head: el.querySelector('summary').innerText, rows: el.querySelectorAll('.pz-tl-row').length, plan: (el.querySelector('.pz-tl-plan') || {}).textContent || '', sums: [...el.querySelectorAll('.pz-tl-sum')].map((x) => x.textContent), bigCards: document.querySelectorAll('#chat-container .border-ink.bg-paper.p-2\\.5').length } : null;
    });
    assert(tl, 'panel aktivitas tidak ada');
    assert(!tl.open && /Aktivitas agen/i.test(tl.head) && /8 alat/.test(tl.head) && /rencana 3\/3/.test(tl.head), 'header: ' + JSON.stringify(tl));
    assert(tl.rows === 9 && tl.sums.some((x) => /node hitung\.js · exit 0/.test(x)) && tl.sums.some((x) => /hitung\.js · 1 penggantian/.test(x)), 'baris: ' + JSON.stringify(tl.sums));
    assert(/buat hitung\.js/.test(tl.plan), 'rencana: ' + tl.plan);
    // Open one row: the full input/output is there, and the state survives a re-render.
    const lastId = await ev(() => getActiveThread().messages.slice(-1)[0].id);
    const tlSel = `[data-pz-timeline="${lastId}"]`;
    await win.click(tlSel + ' > summary');
    await win.click(tlSel + ' .pz-tl-row:nth-of-type(4) > summary');
    await ev(() => renderChat());
    const kept = await ev((sel) => { const el = document.querySelector(sel); const row = el.querySelectorAll('.pz-tl-row')[3]; return { group: el.open, row: row.open, pre: row.querySelector('pre').textContent.length }; }, tlSel);
    assert(kept.group && kept.row && kept.pre > 20, 'status buka/tutup hilang: ' + JSON.stringify(kept));
    // Long unbreakable text must not widen the chat column.
    const long = 'C:\\' + 'folder-sangat-panjang-'.repeat(30) + '\\file.txt ' + 'https://contoh.example/' + 'Z'.repeat(400) + ' `' + 'kode'.repeat(120) + '`';
    const r = await withProvider('mock-script', () => chatOnce('uji panjang ' + long + ' SCRIPT=' + b64(['Jawaban panjang: ' + long + '\n\n| kolom | isi |\n|---|---|\n| ' + long + ' | x |'])));
    const lay = await ev(() => { const sc = document.getElementById('chat-scroll'); return { sw: sc.scrollWidth, cw: sc.clientWidth }; });
    assert(lay.sw <= lay.cw + 1, 'kolom chat melebar: ' + JSON.stringify(lay));
    await shot('04-agent-timeline');
    return `panel tertutup "8 alat · rencana 3/3" · 9 baris ringkas · buka/tutup bertahan saat render ulang · teks 1000+ karakter tanpa spasi: scrollWidth ${lay.sw} = lebar kolom ${lay.cw}`;
  });

  await check('04 Checkpoint: "Batalkan perubahan file" mengembalikan file yang ditulis & diedit agen', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pz-undo-'));
    const existing = path.join(dir, 'config.txt');
    const created = path.join(dir, 'baru', 'dibuat-agen.txt');
    fs.writeFileSync(existing, 'versi=1\nmode=aman\n');
    await setMode('turbo');
    try {
      const script = [
        `<pz_edit path="${existing}">\n<<<<<<< SEARCH\nversi=1\n=======\nversi=2\n>>>>>>> REPLACE\n</pz_edit>\n<pz_write path="${created}">isi baru</pz_write>`,
        `<pz_write path="${existing}">ditimpa total</pz_write>`
      ];
      await withProvider('mock-script', () => chatOnce('uji undo SCRIPT=' + b64(script)));
      assert(fs.readFileSync(existing, 'utf8') === 'ditimpa total' && fs.existsSync(created), 'agen tidak mengubah file');
      const foot = await ev(() => { const b = [...document.querySelectorAll('[data-pz-undo]')].pop(); return b ? b.closest('.pz-tl-foot').textContent : ''; });
      assert(/3 perubahan file/.test(foot), 'tombol undo: ' + foot);
      await win.click('[data-pz-timeline]:last-of-type > summary').catch(() => {});
      await ev(() => { const b = [...document.querySelectorAll('[data-pz-undo]')].pop(); b.click(); });
      await win.waitForFunction(() => { const m = getActiveThread().messages.slice(-1)[0]; return !!m.pzUndone; }, null, { timeout: 10000 });
      const after = { existing: fs.readFileSync(existing, 'utf8'), created: fs.existsSync(created) };
      assert(after.existing === 'versi=1\nmode=aman\n' && !after.created, 'undo: ' + JSON.stringify(after));
      const again = await ev(async () => { try { await window.piluzeroDesktop.agentUndo(getActiveThread().messages.slice(-1)[0].pzRun); return 'boleh'; } catch (e) { return String(e.message); } });
      assert(/sudah dibatalkan/.test(again), 'undo ganda: ' + again);
      const label = await ev(() => { const f = [...document.querySelectorAll('.pz-tl-foot')].pop(); return f ? f.innerText : ''; });
      assert(/sudah dibatalkan/.test(label), 'label: ' + label);
      return 'edit + tulis ulang + file baru -> 1 klik: config.txt kembali "versi=1" (versi asli, bukan versi tengah) · file baru dihapus · undo ganda ditolak';
    } finally { await setMode('auto'); fs.rmSync(dir, { recursive: true, force: true }); }
  });

  // v1.1.4 release run: the model computed and wrote ringkasan.txt in one PowerShell command, so undo had nothing to
  // restore. New files a command creates are now recorded; changed files and new folders are left alone.
  await check('04 Checkpoint: file baru yang dibuat perintah agen ikut dibatalkan (file lama & folder baru tidak disentuh)', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pz-undo-cmd-'));
    const old = path.join(dir, 'lama.txt');
    const made = path.join(dir, 'ringkasan.txt');
    const inNewDir = path.join(dir, 'folderbaru', 'x.txt');
    fs.writeFileSync(old, 'asli');
    await setMode('turbo');
    try {
      const script = [`<pz_cmd cwd="${dir}" shell="powershell">Set-Content -Path ringkasan.txt -Value 'rata-rata = 84.33'; New-Item -ItemType Directory -Force folderbaru | Out-Null; Set-Content -Path folderbaru\\x.txt -Value x; Set-Content -Path lama.txt -Value diubah</pz_cmd>`];
      await withProvider('mock-script', () => chatOnce('uji undo perintah SCRIPT=' + b64(script)));
      assert(fs.existsSync(made) && fs.existsSync(inNewDir) && fs.readFileSync(old, 'utf8').trim() === 'diubah', 'perintah tidak berjalan');
      const card = await ev(() => { const m = getActiveThread().messages.slice(-1)[0]; const c = (m.tools || []).find((t) => t.tool === 'pc_run_command'); return c ? c.output : null; });
      assert(card && JSON.stringify(card.newFiles) === JSON.stringify([made]), 'newFiles: ' + JSON.stringify(card));
      const foot = await ev(() => { const b = [...document.querySelectorAll('[data-pz-undo]')].pop(); return b ? b.closest('.pz-tl-foot').textContent : ''; });
      assert(/1 perubahan file/.test(foot), 'tombol undo: ' + foot);
      await ev(() => { const b = [...document.querySelectorAll('[data-pz-undo]')].pop(); b.click(); });
      await win.waitForFunction(() => { const m = getActiveThread().messages.slice(-1)[0]; return !!m.pzUndone; }, null, { timeout: 10000 });
      const res = await ev(() => getActiveThread().messages.slice(-1)[0].pzUndoResult);
      const after = { made: fs.existsSync(made), old: fs.readFileSync(old, 'utf8').trim(), inNewDir: fs.existsSync(inNewDir) };
      assert(!after.made && after.old === 'diubah' && after.inNewDir, 'undo: ' + JSON.stringify(after));
      assert(res.length === 1 && res[0].action === 'dihapus (file baru dari agen)', 'hasil undo: ' + JSON.stringify(res));
      return 'perintah PowerShell membuat ringkasan.txt + folder baru + mengubah lama.txt -> kartu newFiles = [ringkasan.txt] · "1 perubahan file" · undo menghapus ringkasan.txt saja';
    } finally { await setMode('auto'); fs.rmSync(dir, { recursive: true, force: true }); }
  });

  await check('04 Notifikasi Windows saat tugas agen selesai di latar (jendela tidak fokus)', async () => {
    await ev(() => {
      window.__pzNotes = [];
      window.__pzOrigNotification = window.Notification;
      window.Notification = function (title, opts) { window.__pzNotes.push({ title, body: opts && opts.body }); };
      window.__pzOrigFocus = document.hasFocus;
      document.hasFocus = () => false;
    });
    try {
      await setMode('turbo');
      await withProvider('mock-script', () => chatOnce('uji notif SCRIPT=' + b64(['<pz_cmd>echo PZ_NOTIF</pz_cmd>'])));
      const notes = await ev(() => window.__pzNotes);
      assert(notes.length === 1 && /tugas agen selesai/.test(notes[0].title) && /1 alat dijalankan/.test(notes[0].body), JSON.stringify(notes));
      await ev(() => { document.hasFocus = window.__pzOrigFocus; window.__pzNotes = []; });
      await withProvider('mock-script', () => chatOnce('uji notif fokus SCRIPT=' + b64(['<pz_cmd>echo PZ_NOTIF2</pz_cmd>'])));
      assert((await ev(() => window.__pzNotes.length)) === 0, 'notifikasi muncul padahal jendela fokus');
      // Auto mode + window in the background: the agent needs approval -> "menunggu persetujuan".
      await setMode('auto');
      await ev(() => { document.hasFocus = () => false; window.__pzNotes = []; });
      await stubDialog([0]);
      await withProvider('mock-script', () => chatOnce('uji notif izin SCRIPT=' + b64(['<pz_cmd>echo PZ_NOTIF3</pz_cmd>'])));
      const wait = await ev(() => window.__pzNotes.filter((x) => /menunggu persetujuan/.test(x.title)));
      await unstubDialog();
      assert(wait.length === 1 && /echo PZ_NOTIF3/.test(wait[0].body), 'notifikasi persetujuan: ' + JSON.stringify(wait));
      return '"' + notes[0].title + '" — ' + notes[0].body + ' · "' + wait[0].title + '" saat agen butuh izin di latar · tidak muncul saat jendela sedang dipakai';
    } finally {
      await ev(() => { window.Notification = window.__pzOrigNotification; if (window.__pzOrigFocus) document.hasFocus = window.__pzOrigFocus; });
      await setMode('auto');
    }
  });

  await check('04 Kartu persetujuan in-app (ala Antigravity): Esc = Tolak, Ctrl+Enter = Jalankan, Selalu izinkan (sesi)', async () => {
    await setMode('turbo'); await setMode('auto');
    await app.evaluate(({ dialog }) => { if (!global.__pzOrigSMB) global.__pzOrigSMB = dialog.showMessageBox; global.__pzNative = []; dialog.showMessageBox = async (_w, o) => { global.__pzNative.push(o.message); return { response: 1 }; }; });
    const script = ['<pz_cmd>echo PZ_CARD_A</pz_cmd>', '<pz_cmd>echo PZ_CARD_B</pz_cmd>', '<pz_cmd shell="powershell">Write-Output PZ_CARD_C</pz_cmd>', '<pz_cmd>echo PZ_CARD_D</pz_cmd>'];
    try {
      const out = await withProvider('mock-script', async () => {
        const before = await ev(() => getActiveThread().messages.length);
        await ev((t) => { sendPrompt(t); }, 'uji kartu SCRIPT=' + b64(script));
        const cardHas = (txt) => win.waitForFunction((t) => { const c = document.querySelector('#pz-approval-dock [data-pz-approval]'); return !!c && c.innerText.includes(t); }, txt, { timeout: 20000 });
        await cardHas('PZ_CARD_A');
        const geo = await ev(() => { const c = document.querySelector('#pz-approval-dock'); const i = document.getElementById('prompt-input'); const a = c.getBoundingClientRect(); const b = i.getBoundingClientRect(); return { above: a.bottom <= b.top + 2, text: c.innerText }; });
        await shot('04-approval-card');
        await win.keyboard.press('Escape');
        await cardHas('PZ_CARD_B');
        await win.keyboard.press('Control+Enter');
        await cardHas('PZ_CARD_C');
        const psCard = await ev(() => document.querySelector('#pz-approval-dock').innerText);
        await win.click('#pz-approval-dock [data-pz-decide="always"]');
        await win.waitForFunction((n) => getActiveThread().messages.length >= n + 2 && !isStreaming, before, { timeout: 30000 });
        const m = await ev(() => getActiveThread().messages.slice(-1)[0].content);
        return { geo, psCard, m, left: await ev(() => document.querySelectorAll('#pz-approval-dock [data-pz-approval]').length) };
      });
      const native = await app.evaluate(() => global.__pzNative || []);
      assert(native.length === 0, 'dialog Windows masih muncul: ' + JSON.stringify(native));
      assert(out.geo.above, 'kartu tidak di atas kolom chat');
      assert(/JALANKAN PERINTAH/i.test(out.geo.text) && /echo PZ_CARD_A/.test(out.geo.text) && /PILUZERO Workspace/.test(out.geo.text) && /cmd\.exe/.test(out.geo.text) && /tolak/i.test(out.geo.text) && /jalankan/i.test(out.geo.text), 'isi kartu: ' + out.geo.text);
      assert(/PS>/.test(out.psCard) && /powershell/i.test(out.psCard), 'kartu PowerShell: ' + out.psCard);
      assert(/echo PZ_CARD_A -> DITOLAK pengguna/.test(out.m), 'Esc: ' + out.m.slice(0, 500));
      assert(/echo PZ_CARD_B -> exit 0/.test(out.m) && /PZ_CARD_C/.test(out.m) && /echo PZ_CARD_D -> exit 0/.test(out.m), 'allow: ' + out.m.slice(0, 900));
      assert(out.left === 0, 'kartu tertinggal');
      return 'kartu di atas kolom chat · Esc -> DITOLAK · Ctrl+Enter -> jalan · Selalu izinkan -> perintah ke-4 tanpa kartu · 0 dialog Windows';
    } finally {
      await app.evaluate(({ dialog }) => { if (global.__pzOrigSMB) dialog.showMessageBox = global.__pzOrigSMB; });
      await setMode('turbo'); await setMode('auto'); // switching mode clears "Selalu izinkan"
    }
  });

  await check('04 Agen otonom: alat baca berjalan paralel · retry otomatis saat provider 503 · instruksi AGENTS.md dimuat', async () => {
    mockLog.slowStarts = [];
    const t0 = Date.now();
    const r = await withProvider('mock-script', () => chatOnce('uji paralel SCRIPT=' + b64([`<pz_fetch url="http://127.0.0.1:${mockPort}/slow?a"/>\n<pz_fetch url="http://127.0.0.1:${mockPort}/slow?b"/>\n<pz_fetch url="http://127.0.0.1:${mockPort}/slow?c"/>`])));
    const ms = Date.now() - t0;
    const spread = Math.max(...mockLog.slowStarts) - Math.min(...mockLog.slowStarts);
    assert(mockLog.slowStarts.length === 3 && spread < 400, 'tidak paralel: ' + JSON.stringify(mockLog.slowStarts.map((x) => x - mockLog.slowStarts[0])));
    assert(/SLOW-OK \/slow\?a/.test(r.content) && /SLOW-OK \/slow\?c/.test(r.content), r.content.slice(0, 400));
    assert(r.content.indexOf('slow?a') < r.content.indexOf('slow?b') && r.content.indexOf('slow?b') < r.content.indexOf('slow?c'), 'urutan hasil berubah');

    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pz-flaky-'));
    fs.writeFileSync(path.join(dir, 'flaky.txt'), 'x');
    fs.writeFileSync(path.join(dir, 'AGENTS.md'), '# Aturan\nSelalu pakai tab. ATURAN-PROYEK-XYZ\n');
    try {
      mockLog.flakyCalls = 0;
      const errMark = consoleErrors.length;
      const f = await withProvider('mock-flaky', () => chatOnce('uji flaky FLAKY_DIR=' + dir));
      // The deliberate 503 responses are logged by Chromium itself — expected here.
      for (let i = consoleErrors.length - 1; i >= errMark; i--) if (/status of 503/.test(consoleErrors[i])) consoleErrors.splice(i, 1);
      assert(/FLAKY-FINAL true/.test(f.content) && mockLog.flakyCalls === 4, JSON.stringify({ c: f.content.slice(0, 300), calls: mockLog.flakyCalls }));
      const a = await withProvider('mock-script', () => chatOnce('uji agents SCRIPT=' + b64([`<pz_ls path="${dir}"/>`])));
      assert(/\[Instruksi proyek dari AGENTS\.md/.test(a.content) && /ATURAN-PROYEK-XYZ/.test(a.content), a.content.slice(0, 600));
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
    return `3 fetch @900ms selesai bersamaan (selisih mulai ${spread}ms, total ${ms}ms) · urutan hasil terjaga · 503 -> retry -> lanjut (${mockLog.flakyCalls} request) · AGENTS.md otomatis dibaca`;
  });

  await check('04 Model diam (router macet di satu provider): dibatalkan setelah batas tunggu, dikirim ulang, jawaban tetap datang', async () => {
    const id = 'm' + Date.now();
    mockLog.muteClosed = 0;
    // The real limit is 90 s; the test shortens it (same knob for the core and the JavaScript engine).
    await ev(() => {
      window.pzNoResponseMs = 1500;
      window.__pzToasts = [];
      window.__pzToastObs = new MutationObserver((ms) => ms.forEach((m) => m.addedNodes.forEach((n) => window.__pzToasts.push(n.textContent || ''))));
      window.__pzToastObs.observe(document.getElementById('toast-container'), { childList: true });
    });
    const t0 = Date.now();
    try {
      const r = await withProvider('mock-mute', () => chatOnce('uji model diam MUTE_ID=' + id, 30000));
      const ms = Date.now() - t0;
      const toasts = await ev(() => window.__pzToasts.slice());
      const toast = toasts.find((t) => /belum mulai menjawab/.test(t)) || '';
      assert(/MUTE-RETRY-OK 2/.test(r.content), r.content.slice(0, 300));
      assert(mockLog.mute[id] === 2, 'request: ' + mockLog.mute[id]);
      assert(mockLog.muteClosed === 1, 'request pertama tidak ditutup: ' + mockLog.muteClosed);
      assert(toast === 'mock-mute belum mulai menjawab dalam 2 detik, dikirim ulang...', JSON.stringify(toasts));
      assert(ms >= 1400 && ms < 15000, 'durasi ' + ms);
      return `request 1 diam -> ditutup setelah 1,5 dtk -> dikirim ulang -> "${r.content.trim().slice(0, 40)}" (${ms}ms) · toast: "${toast}"`;
    } finally {
      await ev(() => { delete window.pzNoResponseMs; if (window.__pzToastObs) window.__pzToastObs.disconnect(); });
    }
  });

  await check('04 Agen otonom: atribut tanpa kutip tetap jalan · tag rusak dilaporkan "format tidak valid" (bukan "terpotong")', async () => {
    await setMode('turbo');
    try {
      const r = await withProvider('mock-script', () => chatOnce('uji format SCRIPT=' + b64(['<pz_cmd shell=powershell timeout=30>Write-Output PZ_UNQUOTED_OK</pz_cmd>', '<pz_cmd shell="powershell>Write-Output rusak</pz_cmd>'])));
      assert(/PZ_UNQUOTED_OK/.test(r.content) && /pz_cmd Write-Output PZ_UNQUOTED_OK -> exit 0/.test(r.content), 'unquoted: ' + r.content.slice(0, 500));
      assert(/format tag pz_cmd tidak valid/.test(r.content) && !/terpotong/.test(r.content), 'malformed: ' + r.content.slice(-700));
      return 'shell=powershell timeout=30 (tanpa kutip) -> exit 0 · shell="powershell> (rusak) -> ERROR format, model diminta tulis ulang';
    } finally { await setMode('auto'); }
  });

  await check('04 Web search NYATA (Bing) + baca halaman NYATA (online)', async () => {
    await app.evaluate(() => { global.__pzSearchUrl = process.env.PILUZERO_SEARCH_URL; delete process.env.PILUZERO_SEARCH_URL; });
    const live = await ev(async () => {
      try {
        const s = await window.piluzeroDesktop.webSearch('electron shell trashItem');
        const f = await window.piluzeroDesktop.webFetch('https://example.com/');
        return { n: s.results.length, first: s.results[0], fetchTitle: f.title, status: f.status, text: f.text.slice(0, 120) };
      } catch (e) { return { error: String(e && e.message || e) }; }
    });
    await app.evaluate(() => { process.env.PILUZERO_SEARCH_URL = global.__pzSearchUrl; });
    assert(!live.error, 'online: ' + live.error);
    assert(live.n >= 3 && /^https?:\/\//.test(live.first.url) && !/bing\.com\/ck/.test(live.first.url), JSON.stringify(live));
    assert(live.status === 200 && /Example Domain/.test(live.fetchTitle), JSON.stringify(live));
    return `${live.n} hasil, #1 "${live.first.title.slice(0, 50)}" -> ${live.first.url.slice(0, 60)} · example.com HTTP 200 "${live.fetchTitle}"`;
  });
  await check('04 Model reasoning (best-reasoning): tolak temperature -> retry, jejak penalaran + jawaban', async () => {
    const mark = consoleErrors.length;
    const r = await withProvider('mock-reasoning', () => chatOnce('uji model reasoning'));
    // The first, deliberately rejected request (HTTP 400) is logged by Chromium itself — expected here.
    for (let i = consoleErrors.length - 1; i >= mark; i--) if (/status of 400/.test(consoleErrors[i])) consoleErrors.splice(i, 1);
    assert(/REASONING-OK jawaban akhir/.test(r.content), 'reply: ' + String(r.content).slice(0, 300));
    return 'HTTP 400 temperature -> retry tanpa sampling params · konten diterima';
  });
  await check('04 Streaming OFF + server membalas SSE berlabel JSON -> tetap terbaca', async () => {
    await ev(() => { state.config.streaming = false; });
    try {
      const r = await withProvider('mock-ssebody', async () => { await ev(() => { state.config.streaming = false; }); return chatOnce('uji sse body'); });
      assert(/SSEBODY-OK tanpa stream/.test(r.content), 'reply: ' + String(r.content).slice(0, 300));
      return 'balasan SSE di body JSON diparse: "' + r.content + '"';
    } finally { await ev(() => { state.config.streaming = true; safeSave(state); }); }
  });
  await check('04 Combo gagal di tengah stream -> pesan error jelas (bukan balasan kosong)', async () => {
    const r = await withProvider('mock-comboerr', () => chatOnce('uji combo gagal'));
    assert(/All providers in combo failed/.test(r.content) && /combo lain/.test(r.content), 'reply: ' + String(r.content).slice(0, 300));
    return 'error stream ditampilkan + saran ganti combo';
  });
  await check('04 API Key terenkripsi (safeStorage/DPAPI) di disk lokal', async () => {
    // A random secret generated for this run only (nothing hardcoded in the repo): it must be
    // sealed by the real Windows DPAPI path and never appear in plain text on disk.
    const secret = require('crypto').randomBytes(24).toString('base64url');
    const r = await ev((k) => {
      state.config.providerKeys = state.config.providerKeys || {};
      state.config.providerKeys.openai = k;
      state.config.apiKey = k;
      safeSave(state);
      pzFlushState(true);
      const raw = window.piluzeroDesktop.stateLoad();
      const back = safeLoad();
      state.config.apiKey = ''; delete state.config.providerKeys.openai; safeSave(state);
      return { leaked: raw.includes(k), sealed: raw.includes('pzenc:'), roundtrip: back.config.apiKey === k && back.config.providerKeys.openai === k };
    }, secret);
    assert(!r.leaked && r.sealed && r.roundtrip, JSON.stringify(r));
    return 'plaintext tidak tersimpan · decrypt roundtrip OK';
  });

  // ---------------------------------------------------------------- 5. RAG Vault
  await check('05 Local RAG Vault: unggah TXT/MD, chunking, BM25, injeksi kutipan', async () => {
    const txtPath = path.join(outDir, 'vault-sample.md');
    fs.writeFileSync(txtPath, '# Trafo Distribusi\n\nTrafo PLN 20kV/400V wajib diperiksa suhu minyaknya setiap bulan. Batas aman suhu minyak trafo adalah 85 derajat Celsius.\n\n' + 'Paragraf pengisi tentang jaringan listrik. '.repeat(80));
    const txt2 = path.join(outDir, 'vault-sample.txt');
    fs.writeFileSync(txt2, 'Kopi arabika Gayo dipanen pada ketinggian 1200 mdpl. ' + 'Catatan kebun. '.repeat(60));
    await ev(() => { switchView('chat'); openRightDrawer('hub'); });
    await ev(() => { const t = document.querySelector('[data-hub-tab="vault"]'); if (t) t.click(); });
    await win.setInputFiles('#vault-file-input', [txtPath, txt2]);
    await win.waitForFunction(() => document.getElementById('vault-stats-badge') && /2|3|4/.test(document.getElementById('vault-stats-badge').textContent), null, { timeout: 15000 }).catch(() => {});
    const r = await ev(() => {
      const hits = retrieveRagChunks('berapa batas suhu minyak trafo', 3);
      return { hits: hits.length, top: hits[0] && (hits[0].text || hits[0].chunk || ''), src: hits[0] && (hits[0].docName || hits[0].name || hits[0].source) };
    });
    assert(r.hits > 0 && /85 derajat/.test(r.top) && /vault-sample\.md/.test(r.src), 'BM25 top hit wrong: ' + JSON.stringify(r).slice(0, 300));
    const c = await chatOnce('Berapa batas aman suhu minyak trafo?');
    const sent = mockLog.lastChat || '';
    await shot('05-rag-vault');
    assert(c.tools.includes('local_rag_vault') && /85 derajat/.test(sent) && /vault-sample\.md/.test(sent), 'kutipan RAG tidak dikirim ke model: ' + sent.slice(-300));
    await ev(() => openRightDrawer('hub'));
    return `top hit "${r.src}" · kutipan 85 derajat ikut dikirim ke model`;
  });

  // ---------------------------------------------------------------- 6. Sketch
  await check('06 Sketch-to-Code: geometri sketsa + gambar asli ke model vision -> Artifact (fallback teks bila gambar ditolak)', async () => {
    const sketchOnce = async (model) => withProvider(model, async () => {
      await ev(() => { const b = [...document.querySelectorAll('button')].find(x => /Sketch/.test(x.textContent) && x.offsetParent); b.click(); });
      await win.waitForSelector('#sketch-modal:not(.hidden)', { timeout: 5000 });
      await win.click('#sketch-clear-btn');
      await win.click('[data-sketch-tool="rect"]');
      const c = await win.locator('#sketch-canvas').boundingBox();
      await win.mouse.move(c.x + 60, c.y + 60); await win.mouse.down();
      await win.mouse.move(c.x + 300, c.y + 200, { steps: 8 });
      await win.mouse.up();
      await win.fill('#sketch-note-input', 'Landing page dengan header, kartu fitur, tombol daftar');
      const z = await ev(() => ({ z: getComputedStyle(document.getElementById('sketch-modal')).zIndex, sidebarZ: getComputedStyle(document.getElementById('sidebar')).zIndex }));
      await shot('06-sketch-modal');
      const before = await ev(() => ({ n: getActiveThread().messages.length, a: state.artifacts.length }));
      await win.click('#sketch-send-btn');
      await win.waitForFunction((n) => getActiveThread().messages.length >= n + 2 && !isStreaming, before.n, { timeout: 60000 });
      await win.waitForTimeout(400);
      const r = await ev(() => { const u = getActiveThread().messages.slice(-2)[0]; const f = (u.files || [])[0] || {}; return { a: state.artifacts.length, lang: state.artifacts[0] && state.artifacts[0].lang, file: f.content || '', vision: f.vision || {}, reply: getActiveThread().messages.slice(-1)[0].content.slice(0, 120) }; });
      return { z, before, r };
    });
    mockLog.vision = null;
    const v = await sketchOnce('mock-vision');
    assert(Number(v.z.z) >= 70 && Number(v.z.z) > Number(v.z.sidebarZ), 'z-index ' + JSON.stringify(v.z));
    assert(/kotak x=\d+% y=\d+% lebar=\d+% tinggi=\d+%/.test(v.r.file), 'geometri sketsa tidak dikirim: ' + v.r.file.slice(0, 200));
    assert(v.r.vision.brightnessPct !== 92 && typeof v.r.vision.brightnessPct === 'number', 'analisis gambar bukan hasil hitung: ' + JSON.stringify(v.r.vision).slice(0, 200));
    assert(mockLog.vision && mockLog.vision.images === 1 && /^data:image\/png/.test(mockLog.vision.firstUrl) && /kotak x=/.test(mockLog.vision.userText), 'gambar tidak sampai ke model vision: ' + JSON.stringify(mockLog.vision));
    assert(v.r.a > v.before.a && v.r.lang === 'html', 'artifact dari jawaban model tidak dibuat');
    mockLog.visionRejected = 0;
    const rejMark = consoleErrors.length;
    const t = await sketchOnce('mock-vision-reject');
    // The model that refuses images answers HTTP 400 on purpose (Chromium logs the failed request).
    for (let i = consoleErrors.length - 1; i >= rejMark; i--) if (/status of 400/.test(consoleErrors[i])) consoleErrors.splice(i, 1);
    assert(mockLog.visionRejected === 1 && /Dari sketsa/.test(t.r.reply), 'fallback teks saat gambar ditolak gagal: ' + JSON.stringify({ rej: mockLog.visionRejected, reply: t.r.reply }));
    return `z ${v.z.z} > sidebar ${v.z.sidebarZ} · geometri + PNG ke model vision · brightness ${v.r.vision.brightnessPct}% (dihitung) · model tanpa gambar -> kirim ulang teks`;
  });

  await check('06 Dikte suara nyata: mikrofon -> WAV 16 kHz -> Whisper /audio/transcriptions -> kolom chat · fallback model audio · senyap / tanpa model = jujur', async () => {
    // 1) Real recording path from the composer mic (Chromium fake microphone device).
    mockLog.stt = [];
    const rec = await withProvider('mock-llama', async () => {
      await ev(() => { switchView('chat'); document.getElementById('prompt-input').value = ''; window.pzLastTranscript = null; });
      await win.click('#voice-input-btn');
      await win.waitForTimeout(1600);
      const during = await ev(() => ({ rec: pzVoice.isRecording(), cls: document.getElementById('voice-input-btn').classList.contains('pz-rec-on') }));
      await win.click('#voice-input-btn');
      try { await win.waitForFunction(() => !!window.pzLastTranscript, null, { timeout: 20000 }); } catch (_) {}
      const t = await ev(() => ({ tr: window.pzLastTranscript, input: document.getElementById('prompt-input').value }));
      await ev(() => { document.getElementById('prompt-input').value = ''; });
      return { during, ...t };
    });
    assert(rec.during.rec && rec.during.cls, 'mikrofon tidak merekam: ' + JSON.stringify(rec.during));
    assert(rec.tr && rec.tr.model === 'mock-whisper-large-v3' && rec.tr.route === 'audio/transcriptions' && /TRANSKRIP-MOCK/.test(rec.input), 'transkripsi Whisper tidak masuk kolom chat: ' + JSON.stringify({ tr: rec.tr, input: rec.input, stt: mockLog.stt }));
    assert(mockLog.stt[0] && mockLog.stt[0].hasWav && mockLog.stt[0].multipart, 'unggahan bukan WAV multipart: ' + JSON.stringify(mockLog.stt));
    const toneWav = 'const n = 16000; const a = new Float32Array(n); for (let i = 0; i < n; i++) a[i] = 0.3 * Math.sin(2 * Math.PI * 440 * i / 16000);';
    // 2) Whisper route down -> a chat model that accepts audio (input_audio, WAV).
    mockLog.sttFail = true;
    const sttMark = consoleErrors.length;
    const fb = await withProvider('mock-llama', () => ev(async (code) => {
      // eslint-disable-next-line no-new-func
      const a = new Function(code + ' return a;')();
      try { return await pzVoice.transcribe(pzVoice.encodeWav(a, 16000)); } catch (e) { return { err: e.message, code: e.code }; }
    }, toneWav));
    // 2b) The server drops the recording before the model (v1.1.4 release run, 9Router best-fast -> text-only model):
    // a server error with the real reason, not "no clear speech, move closer to the microphone".
    mockLog.audioDrop = true;
    const drop = await withProvider('mock-llama', () => ev(async (code) => {
      // eslint-disable-next-line no-new-func
      const a = new Function(code + ' return a;')();
      try { return { ok: await pzVoice.transcribe(pzVoice.encodeWav(a, 16000)) }; } catch (e) { return { err: e.message, code: e.code }; }
    }, toneWav));
    mockLog.audioDrop = false;
    mockLog.sttFail = false;
    for (let i = consoleErrors.length - 1; i >= sttMark; i--) if (/status of 503/.test(consoleErrors[i])) consoleErrors.splice(i, 1);
    assert(fb.route === 'input_audio' && fb.model === 'mock-audio' && /TRANSKRIP-AUDIO/.test(fb.text) && mockLog.audioChat && mockLog.audioChat.format === 'wav' && mockLog.audioChat.riff === 'RIFF', 'fallback model audio gagal: ' + JSON.stringify({ fb, audio: mockLog.audioChat }));
    assert(drop.code === 'server' && /mock-audio: model ini tidak menerima audio/.test(drop.err) && /whisper offline/.test(drop.err), 'audio dibuang server harus dilaporkan jujur: ' + JSON.stringify(drop));
    // 3) Silence: an honest message, nothing sent to the server.
    const sttBefore = mockLog.stt.length;
    const silent = await withProvider('mock-llama', () => ev(async () => { try { await pzVoice.transcribe(pzVoice.encodeWav(new Float32Array(16000), 16000)); return { ok: true }; } catch (e) { return { code: e.code, msg: e.message }; } }));
    assert(silent.code === 'silent' && mockLog.stt.length === sttBefore, 'rekaman senyap tetap dikirim: ' + JSON.stringify(silent));
    // 4) No server connected: no made-up transcript.
    const off = await ev(async () => {
      const k = JSON.parse(JSON.stringify(state.config));
      state.config.provider = 'none'; state.config.activeModel = '';
      let r;
      try { await pzVoice.transcribe(new Blob([new Uint8Array(64)])); r = { ok: true }; } catch (e) { r = { code: e.code, msg: e.message }; }
      state.config = k; safeSave(state); renderModelPicker();
      return r;
    });
    assert(off.code === 'not-connected', 'tanpa model harus jujur: ' + JSON.stringify(off));
    // 5) Voice Studio: speak -> transcript -> real agent answer.
    const studio = await withProvider('mock-llama', async () => {
      const before = await ev(() => getActiveThread().messages.length);
      await ev(() => { voiceAutoSpeak = false; openVoiceStudioModal(); });
      await win.click('#voice-live-toggle-btn');
      await win.waitForTimeout(1400);
      const lbl = await ev(() => document.getElementById('voice-live-btn-label').textContent);
      await win.click('#voice-live-toggle-btn');
      await win.waitForFunction((n) => getActiveThread().messages.length >= n + 2 && !isStreaming, before, { timeout: 30000 });
      await win.waitForTimeout(300);
      const r = await ev(() => { const t = getActiveThread(); return { user: t.messages[t.messages.length - 2].content, reply: t.messages[t.messages.length - 1].content }; });
      await ev(() => { voiceAutoSpeak = true; closeVoiceStudioModal(); });
      return { lbl, ...r };
    });
    assert(/Selesai/.test(studio.lbl) && /TRANSKRIP-MOCK/.test(studio.user) && /MOCK-OK/.test(studio.reply), 'Voice Studio: ' + JSON.stringify(studio));
    return `rekam mic ${rec.tr.seconds.toFixed(1)} dtk -> WAV multipart -> ${rec.tr.model} -> kolom chat · Whisper mati -> ${fb.model} (input_audio) · audio dibuang server -> error jujur · senyap tidak dikirim · tanpa model jujur · Voice Studio -> jawaban agen`;
  });

  // ---------------------------------------------------------------- 7. Browser & Layout
  await check('07 Browser Bawaan <webview>: pilusprofile.web.app tampil tanpa blokir', async () => {
    await ev(() => { closeAllRightDrawers(); });
    await win.click('#toggle-browser-btn');
    await win.waitForSelector('#hdr-br-viewport webview', { timeout: 8000 });
    await win.waitForFunction(() => pzWv.ready && !pzGetWebview().isLoading(), null, { timeout: 30000 });
    const r = await ev(async () => { const wv = pzGetWebview(); return { url: wv.getURL(), title: await wv.executeJavaScript('document.title') }; });
    await win.waitForTimeout(1500);
    await shot('07-browser-pilusprofile');
    assert(/pilusprofile\.web\.app/.test(r.url), 'url ' + r.url);
    return `${r.url} · "${r.title}"`;
  });
  await check('07 Browser: situs X-Frame-Options (github.com) tampil di webview', async () => {
    await win.fill('#hdr-br-url', 'https://github.com/');
    await win.click('#hdr-br-go');
    await win.waitForFunction(() => /github\.com/.test(pzGetWebview().getURL()) && !pzGetWebview().isLoading(), null, { timeout: 30000 });
    const r = await ev(async () => pzGetWebview().executeJavaScript('({ t: document.title, n: document.body.innerText.length })'));
    await win.waitForTimeout(1000);
    await shot('07-browser-github');
    assert(r.n > 200, 'github body empty');
    return `"${r.t.slice(0, 50)}" · ${r.n} karakter DOM`;
  });
  await check('07 Browser: tombol "Baca ke AI" membaca DOM aktif', async () => {
    const before = await ev(() => getActiveThread().messages.length);
    await win.click('#hdr-br-read-ai');
    await win.waitForFunction((n) => getActiveThread().messages.length >= n + 2 && !isStreaming, before, { timeout: 60000 });
    const r = await ev(() => {
      const m = getActiveThread().messages.slice(-1)[0];
      const s = JSON.stringify(m);
      return { hasTool: s.includes('builtin_browser_navigate'), github: /github/i.test(s), len: s.length };
    });
    assert(r.hasTool && r.github, 'read-to-AI did not include page DOM ' + JSON.stringify(r));
    return 'tool builtin_browser_navigate + excerpt DOM github.com';
  });
  await check('07 Browser: back / forward / reload memakai riwayat webview', async () => {
    await win.click('#hdr-br-back');
    await win.waitForFunction(() => /pilusprofile/.test(pzGetWebview().getURL()), null, { timeout: 20000 });
    await win.click('#hdr-br-fwd');
    await win.waitForFunction(() => /github\.com/.test(pzGetWebview().getURL()), null, { timeout: 20000 });
    await win.click('#hdr-br-reload');
    await win.waitForTimeout(500);
    return 'back -> pilusprofile · forward -> github';
  });
  await check('07 Layout: drawer resize, chat min 360px, Ctrl+B sidebar', async () => {
    const handle = await ev(() => { const h = document.querySelector('#browser-drawer [data-resize-handle], #browser-drawer .drawer-resize-handle, [data-resize-target="browser-drawer"]'); if (!h) return null; const b = h.getBoundingClientRect(); return { x: b.x + b.width / 2, y: b.y + b.height / 2 }; });
    if (handle) {
      await win.mouse.move(handle.x, handle.y); await win.mouse.down();
      await win.mouse.move(80, handle.y, { steps: 10 }); await win.mouse.up();
    }
    const r = await ev(() => ({ chat: document.querySelector('#view-chat main').getBoundingClientRect().width, drawer: document.getElementById('browser-drawer').getBoundingClientRect().width }));
    await win.keyboard.press('Control+B');
    await win.waitForTimeout(400);
    const collapsed = await ev(() => document.body.classList.contains('sidebar-collapsed'));
    await win.keyboard.press('Control+B');
    await win.waitForTimeout(300);
    const restored = await ev(() => !document.body.classList.contains('sidebar-collapsed'));
    assert(r.chat >= 359, 'chat column narrower than 360px: ' + r.chat);
    assert(collapsed && restored, 'Ctrl+B sidebar toggle failed');
    return `drawer ${Math.round(r.drawer)}px · chat ${Math.round(r.chat)}px (>=360) · Ctrl+B OK${handle ? '' : ' (handle tidak ditemukan)'}`;
  });

  await check('07 Layout tidak terpotong: sidebar kiri bawah, header & kolom chat di layar pendek/sempit + kembali normal', async () => {
    const orig = await ev(() => ({ w: window.innerWidth, h: window.innerHeight }));
    const origWin = await windowState();
    const clipped = () => ev(() => {
      const vw = window.innerWidth; const vh = window.innerHeight; const out = [];
      const vis = (el) => { if (!el) return false; const cs = getComputedStyle(el); const r = el.getBoundingClientRect(); return cs.display !== 'none' && cs.visibility !== 'hidden' && r.width > 0 && r.height > 0; };
      const sb = document.getElementById('sidebar');
      if (vis(sb) && sb.getBoundingClientRect().left >= -1) {
        const sr = sb.getBoundingClientRect();
        sb.querySelectorAll('button, input, #sidebar-token-bar').forEach((el) => { if (vis(el) && el.getBoundingClientRect().bottom > Math.min(sr.bottom, vh) + 1) out.push('sidebar ' + (el.id || el.textContent.trim().slice(0, 14))); });
        if (document.getElementById('thread-list').getBoundingClientRect().height < 50) out.push('daftar sesi < 50px');
      }
      const header = document.querySelector('header');
      if (window.pzLayoutGuard && window.pzLayoutGuard.headerOverlaps().length) out.push('header bertumpuk ' + window.pzLayoutGuard.headerOverlaps()[0].join('/'));
      header.querySelectorAll('button').forEach((b) => { if (vis(b) && !b.closest('#model-picker-menu') && b.getBoundingClientRect().right > vw + 1) out.push('header ' + (b.id || 'btn') + ' keluar layar'); });
      const main = document.querySelector('#view-chat > main'); const mw = main.getBoundingClientRect().width;
      if (mw < 340) out.push('chat ' + Math.round(mw) + 'px');
      const sc = document.getElementById('chat-scroll');
      if (sc.scrollWidth > sc.clientWidth + 1) {
        const sr = sc.getBoundingClientRect();
        const scrolls = (el) => { for (let p = el.parentElement; p && p !== sc; p = p.parentElement) { const o = getComputedStyle(p).overflowX; if (o === 'auto' || o === 'scroll' || o === 'hidden') return true; } return false; };
        const culprit = [...sc.querySelectorAll('*')].filter((el) => vis(el) && el.getBoundingClientRect().right > sr.right + 1 && !scrolls(el)).map((el) => `${el.tagName.toLowerCase()}${el.id ? '#' + el.id : ''}.${String(el.className).split(' ').slice(0, 3).join('.')} w${Math.round(el.getBoundingClientRect().width)}`).slice(0, 3);
        out.push(`chat melebar ${sc.scrollWidth}/${sc.clientWidth} oleh ${culprit.join(' > ') || '?'}`);
      }
      if (document.getElementById('prompt-input').getBoundingClientRect().bottom > vh + 1) out.push('kolom ketik di bawah layar');
      return { out, chat: Math.round(mw) };
    });
    const toggle = async (id, want) => { const open = await ev((i) => { const d = document.getElementById(i); return !!d && !d.classList.contains('hidden') && d.getBoundingClientRect().width > 0; }, id); if (open !== want) { await win.click({ 'artifact-drawer': '#toggle-artifact-btn', 'params-drawer': '#toggle-params-btn', 'browser-drawer': '#toggle-browser-btn' }[id]).catch(() => {}); await win.waitForTimeout(250); } };
    const bad = []; let n = 0;
    for (const [w, h] of [[1024, 520], [1280, 600], [1100, 700]]) {
      await sizeWindow(w, h);
      for (const combo of [[], ['artifact-drawer'], ['params-drawer', 'artifact-drawer']]) {
        for (const d of ['artifact-drawer', 'params-drawer', 'browser-drawer']) await toggle(d, combo.includes(d));
        await win.waitForTimeout(120);
        const m = await clipped(); n++;
        if (m.out.length) bad.push(`${w}x${h}[${combo.join('+') || '-'}]: ${m.out.join(', ')}`);
      }
    }
    for (const d of ['artifact-drawer', 'params-drawer', 'browser-drawer']) await toggle(d, false);
    await restoreWindow(origWin);
    const back = await clipped();
    const hdr = await ev(() => [...document.querySelector('header').classList].filter((c) => c.startsWith('pz-hdr')).length + [...document.getElementById('sidebar').classList].filter((c) => c.startsWith('pz-sb')).length);
    assert(!bad.length, bad.slice(0, 3).join(' | '));
    assert(!back.out.length, 'tidak kembali normal: ' + back.out.join(', '));
    return `${n} kondisi rapi (1024x520 / 1280x600 / 1100x700 × panel) · kembali normal ${orig.w}x${orig.h}, chat ${back.chat}px, level kompak aktif: ${hdr}`;
  });

  await check('07 Tanpa emoji: semua view, panel & Command Palette memakai ikon kustom · emoji dari jawaban model disaring (kode utuh)', async () => {
    const scan = (where) => ev((w) => {
      const GLYPH = /[←-⇿⌀-⏿■-➿⬀-⯿]/u;
      const bad = [];
      const vis = (el) => { const cs = getComputedStyle(el); const r = el.getBoundingClientRect(); return cs.display !== 'none' && cs.visibility !== 'hidden' && r.width > 0 && r.height > 0; };
      const tw = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      let n;
      while ((n = tw.nextNode())) {
        const p = n.parentElement; const v = n.nodeValue;
        if (!p || !v.trim() || p.closest('pre, code, textarea, input, script, style, webview') || !vis(p)) continue;
        if (window.pzEmoji.hasEmoji(v) || GLYPH.test(v)) bad.push(`${w}: "${v.trim().slice(0, 40)}"`);
      }
      document.querySelectorAll('[title], [placeholder], [aria-label]').forEach((el) => {
        ['title', 'placeholder', 'aria-label'].forEach((a) => { const v = el.getAttribute(a); if (v && (window.pzEmoji.hasEmoji(v) || GLYPH.test(v)) && vis(el)) bad.push(`${w} @${a}: "${v.slice(0, 40)}"`); });
      });
      return bad;
    }, where);
    assert(await ev(() => !!(window.pzIcon && window.pzEmoji)), 'icons.js tidak dimuat');
    const bad = [];
    const navs = await ev(() => document.querySelectorAll('#sidebar .nav-view-btn').length);
    for (let i = 0; i < navs; i++) {
      await ev((k) => document.querySelectorAll('#sidebar .nav-view-btn')[k].click(), i);
      await win.waitForTimeout(250);
      bad.push(...await scan('view ' + (i + 1)));
    }
    await ev(() => document.querySelectorAll('#sidebar .nav-view-btn')[0].click());
    await win.waitForTimeout(200);
    for (const btn of ['#toggle-hub-btn', '#toggle-params-btn', '#toggle-artifact-btn', '#toggle-browser-btn']) {
      await win.click(btn).catch(() => {}); await win.waitForTimeout(250);
      bad.push(...await scan(btn.slice(8, -4)));
      await win.click(btn).catch(() => {}); await win.waitForTimeout(150);
    }
    await win.keyboard.press('Control+K'); await win.waitForTimeout(250);
    bad.push(...await scan('cmd-palette'));
    await win.keyboard.press('Escape'); await win.waitForTimeout(150);
    const icons = await ev(() => ['hdr-br-back', 'hdr-br-fwd', 'hdr-br-reload', 'sketch-send-btn'].filter((id) => document.querySelector('#' + id + ' svg.pz-ic')).length);
    // A model reply full of emoji: the chat shows clean text, the code block keeps its bytes.
    const guard = await ev(async () => {
      const t = getActiveThread();
      t.messages.push({ id: 'emo1', role: 'assistant', ts: Date.now(), model: 'mock', content: 'Selesai \u{1F680}✅ semua beres \u{1F44D}\u{1F3FD} \u{1F1EE}\u{1F1E9} keluarga \u{1F468}‍\u{1F469}‍\u{1F467} © 2026\n\n```js\nconst ok = "✅";\n```' });
      renderChat();
      await new Promise((r) => setTimeout(r, 150));
      const box = [...document.querySelectorAll('#chat-container [data-message-id], #chat-container > div')].reverse().find((d) => d.textContent.includes('semua beres'));
      const prose = box ? [...box.querySelectorAll('p')].map((p) => p.textContent).join(' ') : '';
      const code = box && box.querySelector('pre, code') ? box.querySelector('pre, code').textContent : '';
      return { prose, code, emo: window.pzEmoji.hasEmoji(prose) };
    });
    assert(!bad.length, `${bad.length} glyph/emoji: ${bad.slice(0, 4).join(' | ')}`);
    assert(icons === 4, 'ikon SVG kustom hanya ' + icons + '/4');
    assert(guard.prose.includes('semua beres') && !guard.emo, 'emoji lolos di balasan: ' + guard.prose);
    assert(guard.prose.includes('© 2026'), '© ikut terhapus: ' + guard.prose);
    assert(guard.code.includes('✅'), 'isi kode ikut diubah: ' + guard.code);
    return `${navs} view + 4 panel + Command Palette: 0 emoji/glyph · ikon SVG kustom 4/4 · balasan "${guard.prose.trim().slice(0, 48)}" · kode tetap utuh`;
  });

  // ---------------------------------------------------------------- 8. Modes & Orchestrator
  await check('08 Mode Tanya / Auto / Turbo + approval gate (Tanya)', async () => {
    await ev(() => closeAllRightDrawers());
    await win.click('#exec-mode-btn');
    await win.click('[data-exec-opt="ask"]');
    const mode = await ev(() => state.execMode);
    assert(mode === 'ask', 'mode ' + mode);
    await promptAndWait('/write e2e-approval-test.txt | halo dari uji approval');
    const r = await ev(() => { const m = getActiveThread().messages.slice(-1)[0]; return { pending: !!m.pendingAction, html: document.querySelectorAll('[data-approve-action]').length }; });
    assert(r.pending && r.html > 0, 'approval gate not shown ' + JSON.stringify(r));
    await win.locator('[data-approve-action]').last().click();
    await win.waitForTimeout(800);
    const info = await ev(() => window.piluzeroDesktop.getAppInfo());
    const written = fs.existsSync(path.join(info.workspace, 'e2e-approval-test.txt'));
    for (const m of ['auto', 'turbo', 'auto']) { await win.click('#exec-mode-btn'); await win.click(`[data-exec-opt="${m}"]`); }
    assert(written, 'approved file not written to ' + info.workspace);
    try { fs.unlinkSync(path.join(info.workspace, 'e2e-approval-test.txt')); } catch (_) {}
    return 'Tanya -> approval card -> Izinkan -> file tertulis via bridge · Auto/Turbo OK';
  });
  await check('08 Native bridge: listDir / readFile / writeFile / runCommand (Turbo)', async () => {
    await win.click('#exec-mode-btn'); await win.click('[data-exec-opt="turbo"]');
    const r = await ev(async () => {
      const d = window.piluzeroDesktop;
      const w = await d.writeFile('e2e-bridge.txt', 'bridge-ok');
      const txt = await d.readFile('e2e-bridge.txt');
      const ls = await d.listDir('.');
      const cmd = await d.runCommand('echo PILUZERO_CMD_OK');
      return { w: w.ok, txt, ls: ls.some(f => f.name === 'e2e-bridge.txt'), cmd: cmd.stdout.trim(), code: cmd.exitCode };
    });
    const info = await ev(() => window.piluzeroDesktop.getAppInfo());
    try { fs.unlinkSync(path.join(info.workspace, 'e2e-bridge.txt')); } catch (_) {}
    await win.click('#exec-mode-btn'); await win.click('[data-exec-opt="auto"]');
    assert(r.w && r.txt === 'bridge-ok' && r.ls && r.cmd === 'PILUZERO_CMD_OK' && r.code === 0, JSON.stringify(r));
    return 'write/read/list OK · cmd.exe exit 0';
  });
  await check('08 Izin Params dipatuhi main process (fileSystem OFF -> ditolak)', async () => {
    const r = await ev(async () => {
      const t = document.getElementById('perm-fs-toggle');
      t.checked = false; t.dispatchEvent(new Event('change'));
      let denied = false;
      try { await window.piluzeroDesktop.listDir('.'); } catch (e) { denied = /dinonaktifkan/.test(e.message); }
      t.checked = true; t.dispatchEvent(new Event('change'));
      const okAgain = Array.isArray(await window.piluzeroDesktop.listDir('.'));
      return { denied, okAgain };
    });
    assert(r.denied && r.okAgain, JSON.stringify(r));
    return 'OFF -> IPC ditolak · ON -> diizinkan';
  });
  await check('08 Mission Orchestrator: 4 tahap model asli berantai + cek sintaks otomatis + QA bisa GAGAL', async () => {
    const runMission = async (goal) => {
      await ev(() => switchView('orchestrator'));
      await win.waitForSelector('#orch-goal-input', { state: 'visible', timeout: 5000 });
      await win.fill('#orch-goal-input', goal);
      await win.click('#orch-run-btn');
      await win.waitForFunction(() => !orchState.running && /MISSION COMPLETE|QA: PERLU|MISSION FAILED/.test(document.getElementById('orch-phase-badge').textContent), null, { timeout: 120000 });
      return ev(() => ({ badge: document.getElementById('orch-phase-badge').textContent.trim(), steps: orchState.steps.map((s) => s.status), models: orchState.steps.map((s) => s.model), log: document.getElementById('orch-terminal-log').textContent, walk: orchState.finalWalkthrough || '', art: orchState.lastArtifactContent || '' }));
    };
    mockLog.orch = [];
    const ok = await withProvider('mock-orch', () => runMission('Buat halaman kalkulator daya listrik 3 fasa'));
    const calls = mockLog.orch.slice();
    await shot('08-orchestrator');
    assert(ok.badge === 'MISSION COMPLETE' && ok.steps.every((s) => s === 'VERIFIED'), 'misi: ' + JSON.stringify({ b: ok.badge, s: ok.steps }));
    assert(calls.map((c) => c.phase).join(',') === '1,2,3,4', 'tahap yang memanggil model: ' + calls.map((c) => c.phase).join(','));
    assert(calls[1].hasPlan && calls[2].hasPlan && calls[2].hasDesign && calls[3].hasBuild, 'tahap tidak berantai: ' + JSON.stringify(calls));
    assert(/lolos kompilasi/.test(calls[3].checks) && /Kalkulator Daya 3 Fasa/.test(ok.art), 'cek otomatis / artifact: ' + calls[3].checks);
    mockLog.orch = [];
    const badMark = consoleErrors.length;
    const bad = await withProvider('mock-orch', () => runMission('Buat halaman kalkulator BROKEN-BUILD'));
    // The deliberately broken artifact ("function rusak( {") throws inside its own preview frame — expected.
    assert(bad.badge === 'QA: PERLU PERBAIKAN' && bad.steps[3] === 'FAILED' && /gagal dikompilasi/.test(bad.walk), 'QA harus gagal untuk script rusak: ' + JSON.stringify({ b: bad.badge, s: bad.steps }));
    const keep = await ev(() => { const k = JSON.parse(JSON.stringify(state.config)); state.config.provider = 'none'; state.config.activeModel = ''; return k; });
    const off = await runMission('Misi tanpa model');
    await ev((k) => { state.config = k; safeSave(state); renderModelPicker(); }, keep);
    await ev(() => switchView('chat'));
    assert(off.badge === 'MISSION FAILED' && off.steps[0] === 'FAILED' && /Belum ada model AI/.test(off.log), 'tanpa model: ' + JSON.stringify({ b: off.badge, s: off.steps }));
    await ev(() => { state.artifacts = state.artifacts.filter((a) => !String(a.code || '').includes('function rusak(')); if (state.activeArtifactId && !state.artifacts.some((a) => a.id === state.activeArtifactId)) state.activeArtifactId = state.artifacts[0] ? state.artifacts[0].id : null; safeSave(state); });
    await win.waitForTimeout(300);
    // "function rusak( {" -> SyntaxError "Unexpected end of input" inside that artifact's own preview: expected.
    for (let i = consoleErrors.length - 1; i >= badMark; i--) if (/Unexpected end of input/.test(consoleErrors[i])) consoleErrors.splice(i, 1);
    return `4 request nyata berantai (rencana -> arsitektur -> build -> QA) · script rusak -> QA GAGAL · tanpa model -> MISSION FAILED jujur`;
  });
  await check('08 Fitur nyata: Eval Bench & A/B Arena (latensi asli), /delegate paralel, Cron terjadwal', async () => {
    const evalR = await ev(async () => { const e = state.evalSuite[3]; const t0 = performance.now(); await runSingleEval(e.id); return { out: e.lastOutput, ms: e.latencyMs, wall: Math.round(performance.now() - t0), status: e.status }; });
    assert(/MOCK-OK dari runtime lokal/.test(evalR.out) && evalR.status === 'fail' && evalR.ms <= evalR.wall + 5, 'eval: ' + JSON.stringify(evalR));
    const arena = await ev(async () => {
      switchView('eval');
      document.getElementById('arena-prompt-input').value = 'Bandingkan jawaban singkat';
      await runArenaComparison();
      return { a: document.getElementById('arena-out-a').textContent, meta: document.getElementById('arena-meta-a').textContent };
    });
    assert(/MOCK-OK/.test(arena.a) && /\d+ms/.test(arena.meta), 'arena: ' + JSON.stringify(arena));
    mockLog.chatTimes = [];
    const del = await chatOnce('/delegate audit keamanan; tulis unit test; ringkas changelog', 60000);
    const spread = Math.max(...mockLog.chatTimes) - Math.min(...mockLog.chatTimes);
    assert(mockLog.chatTimes.length === 3 && spread < 1500, 'sub-agent tidak paralel: ' + JSON.stringify(mockLog.chatTimes));
    assert((del.content.match(/SELESAI/g) || []).length === 3 && (del.content.match(/MOCK-OK dari runtime lokal/g) || []).length === 3, '/delegate: ' + del.content.slice(0, 300));
    const cron = await ev(async () => {
      const p = pzAI.parseCron('*/15 8-17 * * 1-5');
      const at = new Date(2026, 11, 7, 9, 30); // Monday 09:30
      const job = { id: 'crn_e2e', name: 'E2E Cron', expr: '30 9 * * 1', prompt: 'Laporan cron E2E', enabled: true, lastRun: null };
      state.crons.unshift(job);
      pzAI.tickCron(at);
      for (let i = 0; i < 100 && !(state.threads.find((t) => t.pzCronId === 'crn_e2e')); i++) await new Promise((r) => setTimeout(r, 100));
      const th = state.threads.find((t) => t.pzCronId === 'crn_e2e');
      pzAI.tickCron(at); // same minute: must not run twice
      await new Promise((r) => setTimeout(r, 300));
      const runs = th ? th.messages.length : 0;
      state.crons = state.crons.filter((c) => c.id !== 'crn_e2e');
      state.threads = state.threads.filter((t) => t.pzCronId !== 'crn_e2e');
      safeSave(state); renderHubDrawer(); renderSidebarThreads();
      return { valid: !!p, match: pzAI.cronMatches(p, at), noMatch: pzAI.cronMatches(p, new Date(2026, 11, 6, 9, 30)), bad: pzAI.parseCron('61 * * * *'), next: String(pzAI.nextRun('0 8 * * *', new Date(2026, 11, 5, 9, 0))), runs, reply: th ? th.messages[1].content : '', last: job.lastRun };
    });
    assert(cron.valid && cron.match && !cron.noMatch && cron.bad === null && /Dec 06 2026 08:00/.test(cron.next), 'parser cron: ' + JSON.stringify(cron));
    assert(cron.runs === 2 && /MOCK-OK/.test(cron.reply) && /otomatis/.test(cron.last), 'cron tidak berjalan sekali: ' + JSON.stringify(cron));
    await ev(() => switchView('chat'));
    return `eval ${evalR.ms}ms nyata · arena ${arena.meta} · /delegate 3 sub-agent paralel (selisih ${spread}ms) · cron jalan 1x tepat jadwal -> thread "Cron · ..."`;
  });

  await check('08 Remote HP via LAN: server nyata + token pairing 96-bit + jawaban agen dikirim balik ke HP', async () => {
    const st = await ev(async () => {
      const s = await pzRemote.start();
      return { s, url: pzRemote.url(), token: state.remote.pairToken, qr: !!document.querySelector('#remote-qr-svg'), status: document.getElementById('qr-lan-status').textContent, btn: document.getElementById('qr-lan-toggle-btn').textContent, lanOn: state.remote.lanOn };
    });
    assert(st.s.running && st.s.port >= 3099 && /^PZ-[0-9A-F]{24}$/.test(st.token) && /Matikan/.test(st.btn) && st.lanOn === true, 'server LAN tidak aktif: ' + JSON.stringify(st));
    const routeIp = await require('../src/remote-server').routeAddress();
    if (routeIp) assert(st.s.ip === routeIp, `QR memakai ${st.s.ip}, padahal adapter jaringan aktif ${routeIp}: ` + JSON.stringify(st.s.ips));
    if (st.s.ip) assert(st.qr && st.url === `http://${st.s.ip}:${st.s.port}/?pair=${st.token}` && st.status.includes(st.s.ip), 'QR / link LAN salah: ' + JSON.stringify(st));
    const base = `http://127.0.0.1:${st.s.port}`;
    const req = (method, p, token, body) => new Promise((resolve, reject) => {
      const r = http.request(base + p, { method, headers: { 'Content-Type': 'application/json', ...(token ? { 'X-PZ-Token': token } : {}) } }, (res) => {
        let d = '';
        res.on('data', (c) => { d += c; });
        res.on('end', () => resolve({ status: res.statusCode, body: d }));
      });
      r.setTimeout(60000, () => r.destroy(new Error('timeout')));
      r.on('error', reject);
      if (body) r.write(JSON.stringify(body));
      r.end();
    });
    const page = await req('GET', '/');
    assert(page.status === 200 && /PILUSZERO Remote/.test(page.body), 'halaman HP: ' + page.status);
    const noTok = await req('POST', '/api/chat', '', { text: 'halo' });
    const badTok = await req('GET', '/api/status', 'PZ-000000000000000000000000');
    assert(noTok.status === 401 && badTok.status === 401, 'tanpa token / token salah harus 401: ' + noTok.status + '/' + badTok.status);
    const r = await withProvider('mock-llama', async () => {
      const before = await ev(() => getActiveThread().messages.length);
      const stat = JSON.parse((await req('GET', '/api/status', st.token)).body);
      const chat = await req('POST', '/api/chat', st.token, { text: 'Halo dari HP, jawab singkat' });
      const after = await ev(() => { const t = getActiveThread(); return { n: t.messages.length, user: t.messages[t.messages.length - 2].content, last: t.messages[t.messages.length - 1].content, log: state.remote.logs.slice(0, 3).map((l) => l.source + ' ' + l.status) }; });
      return { before, stat, chat, after };
    });
    const j = JSON.parse(r.chat.body || '{}');
    assert(r.stat.model === 'mock-llama', 'status HP tidak menampilkan model aktif: ' + JSON.stringify(r.stat));
    assert(r.chat.status === 200 && /MOCK-OK dari runtime lokal/.test(j.reply) && j.reply === r.after.last && r.after.n >= r.before + 2 && /Halo dari HP/.test(r.after.user), 'jawaban agen tidak sampai ke HP: ' + JSON.stringify({ s: r.chat.status, j, after: r.after }));
    await ev(() => document.getElementById('qr-regen-token-btn').click());
    await win.waitForTimeout(400);
    const newTok = await ev(() => state.remote.pairToken);
    const oldRes = await req('GET', '/api/status', st.token);
    const newRes = await req('GET', '/api/status', newTok);
    assert(newTok !== st.token && oldRes.status === 401 && newRes.status === 200, 'Reset Token tidak memutus HP lama: ' + JSON.stringify({ old: oldRes.status, neu: newRes.status }));
    await ev(() => pzRemote.stop());
    const gone = await req('GET', '/').then(() => 'masih hidup', (e) => e.code || e.message);
    const off = await ev(() => ({ url: pzRemote.url(), qr: !!document.querySelector('#remote-qr-svg'), lanOn: state.remote.lanOn }));
    assert(gone === 'ECONNREFUSED' && off.url === '' && !off.qr && off.lanOn === false, 'server tidak benar-benar mati: ' + JSON.stringify({ gone, off }));
    return `port ${st.s.port}${st.s.ip ? ' · QR -> ' + st.s.ip : ''} · tanpa/ salah token 401 · HP -> agen -> "${j.reply.slice(0, 26)}" · reset token memutus HP lama · stop = port tertutup`;
  });

  // ---------------------------------------------------------------- 9. Languages
  await check('09 12 bahasa global + brand PILUSZERO / POWERED BY PILUSATRIO terkunci', async () => {
    const langs = await ev(() => [...document.querySelectorAll('#param-language option')].map(o => o.value));
    const seen = [];
    for (const l of langs) {
      const r = await ev((code) => {
        applyLanguage(code, true);
        const brand = document.querySelector('#sidebar [data-no-i18n="true"]');
        return { lang: state.lang, brand: brand ? brand.textContent.replace(/\s+/g, ' ').trim() : '', send: (document.querySelector('#send-btn') || {}).textContent };
      }, l);
      if (!/PILUSZERO/.test(r.brand) || !/POWERED BY PILUSATRIO/i.test(r.brand)) throw new Error(`brand changed in ${l}: ${r.brand}`);
      seen.push(r.lang);
      if (l === 'ja') await shot('09-lang-ja');
    }
    await ev(() => applyLanguage('id', true));
    assert(seen.length === 12, 'languages ' + seen.length + ': ' + seen.join(','));
    return seen.join(' ');
  });

  // ---------------------------------------------------------------- 10. Auto-Update
  await check('10 Header Update: tombol, modal Archival, cek GitHub Releases tanpa crash', async () => {
    await win.click('#toggle-update-btn');
    await win.waitForSelector('#pz-update-modal:not(.hidden)', { timeout: 5000 });
    await win.waitForFunction(() => !['checking', 'idle'].includes(window.piluzeroUpdater.state().phase), null, { timeout: 30000 });
    const r = await ev(() => ({
      st: window.piluzeroUpdater.state(),
      status: document.getElementById('pz-update-status-text').textContent,
      current: document.getElementById('pz-update-current').textContent,
      latest: document.getElementById('pz-update-latest').textContent,
      track: !!document.querySelector('.pz-update-track'),
      recheck: !!document.getElementById('pz-update-recheck'),
      install: !!document.getElementById('pz-update-install')
    }));
    await shot('10-update-modal');
    assert(r.track && r.recheck && r.install, 'modal controls missing');
    assert(['latest', 'available', 'error'].includes(r.st.phase), 'phase ' + r.st.phase);
    if (packaged) assert(r.st.phase !== 'error', 'update check error: ' + r.status);
    await win.click('#pz-update-recheck');
    await win.waitForFunction(() => !['checking'].includes(window.piluzeroUpdater.state().phase), null, { timeout: 30000 });
    await win.click('#pz-update-close');
    return `${r.st.phase} · terpasang ${r.current} · terbaru ${r.latest} · "${r.status}"`;
  });

  // ---------------------------------------------------------------- 11. Icon
  await check('11 Ikon PILUSZERO pada window & favicon (bukan default Electron)', async () => {
    const r = await ev(async () => {
      const link = document.querySelector('link[rel="icon"]');
      const res = await fetch(link.href);
      return { href: link.href, ok: res.ok, size: (await res.blob()).size };
    });
    assert(r.ok && r.size > 10000, JSON.stringify(r));
    return `${r.href} (${r.size} B)`;
  });

  // ---------------------------------------------------------------- 12. Python core (the agent's brain)
  await check('12 Tombol Stop: agen berhenti di tengah stream (core membatalkan request model)', async () => {
    mockLog.slowCalls = 0;
    mockLog.slowClosed = 0;
    const r = await withProvider('mock-slow', async () => {
      const before = await ev(() => getActiveThread().messages.length);
      await ev(() => { window.__pzSendErr = null; Promise.resolve(sendPrompt('jawab panjang ya')).catch((e) => { window.__pzSendErr = String(e); }); });
      await win.waitForFunction(() => /SLOW-PARTIAL/.test(String((getActiveThread().messages.slice(-1)[0] || {}).content || '')), null, { timeout: 20000 });
      const t0 = Date.now();
      await win.click('#stop-stream-btn');
      await win.waitForFunction((n) => getActiveThread().messages.length >= n + 2 && !isStreaming, before, { timeout: 10000 });
      const ms = Date.now() - t0;
      await win.waitForTimeout(300);
      const last = await ev(() => { const m = getActiveThread().messages.slice(-1)[0]; return { content: m.content, err: window.__pzSendErr }; });
      return { ms, ...last };
    });
    assert(r.ms < 4000, `berhenti terlalu lambat: ${r.ms} ms`);
    assert(!r.err && /Dihentikan|SLOW-PARTIAL|Mulai menjawab/.test(r.content || '') && !/tertahan/.test(r.content), 'jawaban setelah Stop: ' + JSON.stringify(r).slice(0, 300));
    assert(mockLog.slowCalls === 1 && mockLog.slowClosed === 1, `request model tidak diputus: calls=${mockLog.slowCalls} closed=${mockLog.slowClosed}`);
    return `berhenti ${r.ms} ms setelah Stop · koneksi model diputus · jawaban: "${String(r.content).slice(0, 40)}"`;
  });
  await check('12 Core Python headless: semua chat & agen dijawab core (bukan mesin cadangan JS)', async () => {
    const s = await ev(async () => ({ st: await window.pzCore.status(), last: window.pzCore.lastEngine, calls: window.pzCore.calls, live: callLiveHttpsModel === window.callLiveHttpsModel && !!window.pzCore }));
    assert(s.st.state === 'ready' && s.st.info && s.st.info.name === 'piluzero-core' && s.st.info.protocol === 1, 'status core: ' + JSON.stringify(s.st));
    assert(s.live, 'callLiveHttpsModel tidak dialihkan ke core');
    assert(s.last === 'python' && s.calls.python >= 20 && s.calls.javascript === 0, 'mesin: ' + JSON.stringify({ last: s.last, calls: s.calls }));
    if (packaged) assert(s.st.info.runtime === 'bundled' && s.st.info.bundled === true, 'installer harus memakai runtime Python bawaan: ' + JSON.stringify(s.st.info));
    const proc = await app.evaluate((_e, pid) => { try { process.kill(pid, 0); return true; } catch (_) { return false; } }, s.st.pid);
    assert(proc, 'proses core tidak hidup: pid ' + s.st.pid);
    return `piluzero-core ${s.st.info.version} · Python ${s.st.info.python} · runtime ${s.st.info.runtime} · pid ${s.st.pid} · ${s.calls.python} panggilan lewat core, 0 lewat JS`;
  });

  // ---------------------------------------------------------------- Console hygiene
  await win.waitForTimeout(800);
  await shot('99-final');
  await tellOutside(app); await app.close();
  mock.close();

  const ignorable = (t) => /Electron Security Warning/.test(t);
  const errs = consoleErrors.filter(t => !ignorable(t));
  results.push({ name: 'Konsol: nol error / uncaught exception', ok: errs.length === 0, detail: errs.length ? errs.slice(0, 8).join(' | ') : `0 error · ${consoleWarnings.filter(t => !ignorable(t)).length} warning` });
  console.log(`  ${errs.length ? 'FAIL' : 'PASS'}  Konsol: nol error  — ${results[results.length - 1].detail}`);

  try { const gone = await app.evaluate(() => global.__pzGone); if (gone && gone.length) console.log('  PROSES HILANG:', JSON.stringify(gone)); } catch (_) {}
  const passed = results.filter(r => r.ok).length;
  fs.writeFileSync(path.join(outDir, `report-${packaged ? 'packaged' : 'dev'}.json`), JSON.stringify({ packaged, passed, total: results.length, results, warnings: consoleWarnings }, null, 2));
  console.log(`\nRESULT: ${passed}/${results.length} PASS\n`);
  try { fs.rmSync(userData, { recursive: true, force: true }); } catch (_) {}
  process.exit(passed === results.length ? 0 : 1);
})().catch((e) => { console.error(e); process.exit(1); });
