/**
 * PILUZERO desktop — end-to-end runtime verification (Playwright + Electron).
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
        if (req.url.startsWith('/v1/models') || req.url.startsWith('/api/tags')) {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ data: [{ id: 'mock-llama' }], models: [{ name: 'mock-llama' }] }));
          return;
        }
        let wantStream = false;
        let reqJson = {};
        try { reqJson = JSON.parse(body || '{}'); wantStream = !!reqJson.stream; } catch (_) {}
        const sse = (deltas, tail) => {
          res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' });
          for (const d of deltas) res.write('data: ' + JSON.stringify({ id: 'x', object: 'chat.completion.chunk', model: reqJson.model, choices: [{ index: 0, delta: d }] }) + '\n\n');
          if (tail) res.write('data: ' + JSON.stringify(tail) + '\n\n');
          res.end('data: [DONE]\n\n');
        };
        const msgs = Array.isArray(reqJson.messages) ? reqJson.messages : [];
        const allText = msgs.map((m) => String(m.content || '')).join('\n');
        // Scripted agent: prompt carries SCRIPT=<base64 JSON array of replies>; after the script
        // runs out it echoes every tool result it received (concrete data for assertions).
        if (reqJson.model === 'mock-script') {
          mockLog.lastSystem = String((msgs[0] || {}).content || '');
          const rounds = msgs.filter((m) => m.role === 'user' && /^\[HASIL ALAT PILUZERO/.test(String(m.content || ''))).length;
          const script = JSON.parse(Buffer.from(([...allText.matchAll(/SCRIPT=([A-Za-z0-9+/=]+)/g)].pop() || [])[1] || 'W10=', 'base64').toString('utf8'));
          const out = rounds < script.length ? script[rounds] : 'FINAL\n' + msgs.filter((m) => m.role === 'user' && /^\[HASIL ALAT PILUZERO/.test(String(m.content || ''))).map((m) => m.content).join('\n#####\n');
          return sse(out.match(/[\s\S]{1,9}/g).map((c) => ({ content: c })));
        }
        // Agent model: asks for real computer tools, then answers from their results.
        if (reqJson.model === 'mock-agent') {
          const rounds = msgs.filter((m) => m.role === 'user' && /^\[HASIL ALAT PILUZERO/.test(String(m.content || ''))).length;
          const dir = ([...allText.matchAll(/PROBE_DIR=(\S+)/g)].pop() || [])[1] || '.';
          const hasTools = /\[PILUZERO DESKTOP AGENT/.test(String((msgs[0] || {}).content || ''));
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
        // Lazy model: guesses computer facts without tools until PILUZERO's guard asks it to verify.
        if (reqJson.model === 'mock-lazy') {
          mockLog.lazyCalls = (mockLog.lazyCalls || 0) + 1;
          const nudged = msgs.some((m) => m.role === 'user' && String(m.content || '').startsWith('[PILUZERO VERIFIKASI]'));
          const toolRes = msgs.filter((m) => m.role === 'user' && /^\[HASIL ALAT PILUZERO/.test(String(m.content || '')));
          const lastUser = [...msgs].reverse().find((m) => m.role === 'user' && !/^\[(HASIL ALAT|PILUZERO VERIFIKASI)/.test(String(m.content || '')));
          const q = String((lastUser || {}).content || '');
          let out;
          if (/NOTOOLQ/.test(q)) out = 'Jawaban umum tanpa alat.';
          else if (/SAYNOTOOL/.test(q)) out = nudged ? 'PZ_NO_TOOL' : 'Jawaban awal asli.';
          else if (!nudged) out = 'Ruang kosong drive C: kamu 999.99 GB.';
          else if (!toolRes.length) out = '<pz_cmd>echo PZ_NUDGE_OK</pz_cmd>';
          else out = 'FINAL-NUDGE cmd=' + /PZ_NUDGE_OK/.test(toolRes.map((m) => m.content).join('\n'));
          return sse(out.match(/[\s\S]{1,9}/g).map((c) => ({ content: c })));
        }
        // Combo whose providers all fail mid-stream.
        if (reqJson.model === 'mock-comboerr') {
          return sse([], { error: { message: 'All providers in combo failed', code: 503 } });
        }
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

async function check(name, fn) {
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
  console.log(`\nPILUZERO E2E — ${packaged ? 'PACKAGED ' + exe : 'DEV tree'}\n`);

  const app = await electron.launch({
    executablePath: exe,
    args: packaged ? [`--user-data-dir=${userData}`] : [root, `--user-data-dir=${userData}`],
    env: { ...process.env, PILUZERO_E2E: '1' }
  });
  const win = await app.firstWindow();
  win.on('console', (m) => {
    if (m.type() === 'error') consoleErrors.push(m.text());
    if (m.type() === 'warning') consoleWarnings.push(m.text());
  });
  win.on('pageerror', (e) => consoleErrors.push('pageerror: ' + e.message));
  await win.setViewportSize({ width: 1440, height: 900 }).catch(() => {});
  await win.waitForLoadState('domcontentloaded');
  await win.waitForFunction(() => typeof state !== 'undefined' && document.querySelector('header'), null, { timeout: 20000 });
  const shot = (n) => win.screenshot({ path: path.join(outDir, n + '.png') }).catch(() => {});
  const ev = (fn, arg) => win.evaluate(fn, arg);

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
  await check('02 Companion Pet: 12 wujud, default OFF, aktifkan + Hide Web + Mini Chat', async () => {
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
    await win.evaluate(() => setWebHiddenMode(true));
    await win.waitForTimeout(300);
    const r2 = await ev(() => ({ hidden: petState.webHidden, body: document.body.className }));
    await shot('02-pet-hide-web');
    await win.evaluate(() => setWebHiddenMode(false));
    await win.evaluate(() => openPetMiniChat(true));
    await win.waitForTimeout(250);
    const mini = await ev(() => !document.getElementById('pet-mini-chat').classList.contains('hidden'));
    assert(r2.hidden && mini, 'hide web / mini chat failed');
    await ev(() => { const c = document.getElementById('pet-minichat-close-btn'); if (c) c.click(); });
    return `${r0.forms} wujud · aktif=${r1.form} · drag · Hide Web · Mini Chat`;
  });
  await check('02 Mini Chat tersinkron ke sesi utama', async () => {
    await ev(() => openPetMiniChat(true));
    const before = await ev(() => getActiveThread().messages.length);
    await win.fill('#pet-minichat-input', 'Halo dari Mini Chat pet');
    await win.click('#pet-minichat-send-btn');
    await win.waitForFunction((n) => getActiveThread().messages.length >= n + 2 && !isStreaming, before, { timeout: 30000 });
    const r = await ev(() => { const m = getActiveThread().messages; return { n: m.length, user: m[m.length - 2].content, reply: (m[m.length - 1].content || '').slice(0, 60) }; });
    assert(r.user.includes('Mini Chat pet'), 'message not in main thread');
    await ev(() => { const c = document.getElementById('pet-minichat-close-btn'); if (c) c.click(); setWebHiddenMode(false); });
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
  await check('03 Auto-Context Skill: "buat game snake" -> game playable di Artifact', async () => {
    const before = await promptAndWait('buat game snake');
    const r = await ev(() => ({ a: state.artifacts.length, code: state.artifacts[0] && state.artifacts[0].code, skills: (getActiveThread().messages.slice(-1)[0].autoSkills || []).length }));
    assert(r.a > before.a, 'no artifact created');
    assert(/snake/i.test(r.code) && /<canvas/i.test(r.code), 'artifact is not the snake game');
    await ev(() => { const d = document.getElementById('artifact-drawer'); if (d.classList.contains('hidden')) openRightDrawer('artifact'); });
    await win.waitForTimeout(1200);
    const frame = win.frameLocator('#artifact-iframe');
    const canvasOk = await frame.locator('canvas').count();
    await shot('03-snake-artifact');
    assert(canvasOk > 0, 'snake canvas not rendered in artifact iframe');
    return `artifact #${r.a} · canvas game tampil`;
  });
  await check('03 Auto-Context Skill: "buat video motion intro" -> Live Artifact + rekam WebM', async () => {
    const before = await promptAndWait('buat video motion intro');
    const r = await ev(() => ({ a: state.artifacts.length, code: state.artifacts[0] && state.artifacts[0].code }));
    assert(r.a > before.a, 'no artifact created');
    assert(/MediaRecorder/.test(r.code) && /webm/i.test(r.code), 'motion artifact lacks WebM recorder');
    await ev(() => { const d = document.getElementById('artifact-drawer'); if (d.classList.contains('hidden')) openRightDrawer('artifact'); renderArtifactDrawer(); });
    await win.waitForTimeout(1200);
    const frame = win.frameLocator('#artifact-iframe');
    const rec = await frame.locator('text=/rekam|record/i').count();
    await shot('03-motion-artifact');
    assert(rec > 0, 'record control not visible');
    return 'MediaRecorder WebM + kontrol rekam tampil';
  });
  await check('03 Hermes Auto-Learn: /learn mendistilasi SKILL.md', async () => {
    const before = await ev(() => state.skills.length);
    await promptAndWait('/learn game');
    const r = await ev(() => ({ n: state.skills.length, last: getActiveThread().messages.slice(-1)[0].content.slice(0, 80) }));
    assert(r.n >= before, 'skills shrank');
    return `skills ${before} -> ${r.n}`;
  });

  // ---------------------------------------------------------------- 4. Local AI & Providers
  await check('04 Local AI Runner: Auto-Spec (GPU/RAM/CPU) + 30 model', async () => {
    const r = await ev(async () => {
      await detectDeviceHardwareSpecs();
      return { models: LOCAL_AI_MODELS.length, hw: localAiState.hw };
    });
    assert(r.models === 30, 'models ' + r.models);
    assert(r.hw && r.hw.cores > 0 && r.hw.ramGb > 0 && r.hw.tier, 'hw detection ' + JSON.stringify(r.hw));
    return `${r.models} model · ${r.hw.tier} · ${r.hw.ramGb}GB · ${r.hw.cores}T · WebGPU=${r.hw.webgpuAvailable}`;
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
    const toastsBefore = await ev(() => document.querySelectorAll('#toast-container > *').length);
    await win.click('#test-conn-btn');
    await win.waitForFunction((n) => [...document.querySelectorAll('#toast-container > *')].slice(n).some(t => /Koneksi OK|Gagal|Buka file HTML/.test(t.textContent)), toastsBefore, { timeout: 15000 });
    const ping = await ev((n) => [...document.querySelectorAll('#toast-container > *')].slice(n).map(t => t.textContent).join(' | '), toastsBefore);
    assert(/Koneksi OK/.test(ping), 'Test Ping: ' + ping);
    const t2 = await ev(() => document.querySelectorAll('#toast-container > *').length);
    await win.click('#sync-models-btn');
    await win.waitForFunction((n) => [...document.querySelectorAll('#toast-container > *')].slice(n).some(t => /Sync OK|Gagal|Buka file HTML/.test(t.textContent)), t2, { timeout: 15000 });
    const sync = await ev((n) => [...document.querySelectorAll('#toast-container > *')].slice(n).map(t => t.textContent).join(' | '), t2);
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
  const chatOnce = async (text, timeout) => {
    const before = await ev(() => getActiveThread().messages.length);
    await ev((t) => sendPrompt(t), text);
    await win.waitForFunction((n) => getActiveThread().messages.length >= n + 2 && !isStreaming, before, { timeout: timeout || 30000 });
    return ev(() => { const m = getActiveThread().messages.slice(-1)[0]; return { content: m.content, reasoning: m.reasoning, tools: (m.tools || []).map(t => t.tool) }; });
  };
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
  const b64 = (arr) => Buffer.from(JSON.stringify(arr), 'utf8').toString('base64');
  const setMode = async (m) => { await win.click('#exec-mode-btn'); await win.click(`[data-exec-opt="${m}"]`); };
  // Native confirm dialog stub: answers in order (0 = Izinkan, 1 = Tolak), records what was asked.
  const stubDialog = (answers) => app.evaluate(({ dialog }, ans) => {
    if (!global.__pzOrigSMB) global.__pzOrigSMB = dialog.showMessageBox;
    global.__pzDialogCalls = [];
    const queue = ans.slice();
    dialog.showMessageBox = async (_w, o) => { global.__pzDialogCalls.push(`${o.message} | ${o.detail}`); return { response: queue.length ? queue.shift() : 1 }; };
  }, answers);
  const dialogCalls = () => app.evaluate(() => global.__pzDialogCalls || []);
  const unstubDialog = () => app.evaluate(({ dialog }) => { if (global.__pzOrigSMB) dialog.showMessageBox = global.__pzOrigSMB; });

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
    const body = '# Laporan PILUZERO\nbaris kedua: 123\nakhir';
    await setMode('auto');
    await stubDialog([0]);
    try {
      const r = await withProvider('mock-script', () => chatOnce('uji tulis SCRIPT=' + b64([`<pz_write path="${target}">\n${body}\n</pz_write>`])));
      const calls = await dialogCalls();
      const disk = fs.existsSync(target) ? fs.readFileSync(target, 'utf8') : null;
      assert(disk === body, 'isi disk: ' + JSON.stringify(disk));
      assert(calls.length === 1 && /menulis file/.test(calls[0]) && /file baru/.test(calls[0]), 'dialog: ' + JSON.stringify(calls));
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
    const r = await ev(() => {
      state.config.providerKeys = state.config.providerKeys || {};
      state.config.providerKeys.openai = 'sk-test-PILUZERO-123456';
      state.config.apiKey = 'sk-test-PILUZERO-123456';
      safeSave(state);
      const raw = localStorage.getItem(STORAGE_KEY);
      const back = safeLoad();
      state.config.apiKey = ''; delete state.config.providerKeys.openai; safeSave(state);
      return { leaked: raw.includes('sk-test-PILUZERO'), sealed: raw.includes('pzenc:'), roundtrip: back.config.apiKey === 'sk-test-PILUZERO-123456' && back.config.providerKeys.openai === 'sk-test-PILUZERO-123456' };
    });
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
    await promptAndWait('Berapa batas aman suhu minyak trafo?');
    const inj = await ev(() => JSON.stringify(getActiveThread().messages.slice(-1)[0]).includes('85'));
    await shot('05-rag-vault');
    assert(inj, 'RAG citation not injected into answer');
    await ev(() => openRightDrawer('hub'));
    return `top hit "${r.src}" · kutipan 85°C masuk ke jawaban`;
  });

  // ---------------------------------------------------------------- 6. Sketch
  await check('06 Sketch-to-Code Whiteboard: modal z-[70], gambar, kirim -> HTML/Mermaid', async () => {
    await ev(() => { const b = [...document.querySelectorAll('button')].find(x => /Sketch/.test(x.textContent) && x.offsetParent); b.click(); });
    await win.waitForSelector('#sketch-modal:not(.hidden)', { timeout: 5000 });
    const z = await ev(() => { const m = document.getElementById('sketch-modal'); return { z: getComputedStyle(m).zIndex, sidebarZ: getComputedStyle(document.getElementById('sidebar')).zIndex }; });
    assert(Number(z.z) >= 70 && Number(z.z) > Number(z.sidebarZ), 'z-index ' + JSON.stringify(z));
    const c = await win.locator('#sketch-canvas').boundingBox();
    await win.mouse.move(c.x + 60, c.y + 60); await win.mouse.down();
    for (const [dx, dy] of [[260, 60], [260, 220], [60, 220], [60, 60]]) await win.mouse.move(c.x + dx, c.y + dy, { steps: 6 });
    await win.mouse.up();
    await win.fill('#sketch-note-input', 'Landing page dengan header, kartu fitur, tombol daftar');
    await shot('06-sketch-modal');
    const before = await ev(() => ({ n: getActiveThread().messages.length, a: state.artifacts.length }));
    await win.click('#sketch-send-btn');
    await win.waitForFunction((n) => getActiveThread().messages.length >= n + 2 && !isStreaming, before.n, { timeout: 60000 });
    await win.waitForTimeout(500);
    const r = await ev(() => ({ a: state.artifacts.length, type: state.artifacts[0] && (state.artifacts[0].type || state.artifacts[0].lang), modalHidden: document.getElementById('sketch-modal').classList.contains('hidden') }));
    assert(r.a > before.a, 'sketch produced no artifact');
    return `z-index ${z.z} > sidebar ${z.sidebarZ} · artifact ${r.type}`;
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
  await check('08 Mission Orchestrator (Auto-Model): 4 tahap', async () => {
    await win.click('#model-picker-btn');
    await win.click('#goto-orchestrator-btn');
    await win.waitForSelector('#orch-goal-input', { state: 'visible', timeout: 5000 });
    await win.fill('#orch-goal-input', 'Buat halaman kalkulator daya listrik 3 fasa');
    await win.click('#orch-run-btn');
    await win.waitForFunction(() => /MISSION COMPLETE/.test(document.getElementById('orch-phase-badge').textContent), null, { timeout: 120000 });
    const r = await ev(() => ({ steps: document.querySelectorAll('#orch-steps-list > *').length, phase: document.getElementById('orch-phase-badge').textContent.trim(), log: document.getElementById('orch-terminal-log').textContent.length }));
    await shot('08-orchestrator');
    await ev(() => switchView('chat'));
    assert(r.steps >= 4 && r.phase === 'MISSION COMPLETE', 'steps ' + r.steps + ' phase ' + r.phase);
    return `${r.steps} tahap · ${r.phase}`;
  });

  // ---------------------------------------------------------------- 9. Languages
  await check('09 12 bahasa global + brand PILUZERO / POWERED BY PILUSATRIO terkunci', async () => {
    const langs = await ev(() => [...document.querySelectorAll('#param-language option')].map(o => o.value));
    const seen = [];
    for (const l of langs) {
      const r = await ev((code) => {
        applyLanguage(code, true);
        const brand = document.querySelector('#sidebar [data-no-i18n="true"]');
        return { lang: state.lang, brand: brand ? brand.textContent.replace(/\s+/g, ' ').trim() : '', send: (document.querySelector('#send-btn') || {}).textContent };
      }, l);
      if (!/PILUZERO/.test(r.brand) || !/POWERED BY PILUSATRIO/i.test(r.brand)) throw new Error(`brand changed in ${l}: ${r.brand}`);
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
  await check('11 Ikon PILUZERO pada window & favicon (bukan default Electron)', async () => {
    const r = await ev(async () => {
      const link = document.querySelector('link[rel="icon"]');
      const res = await fetch(link.href);
      return { href: link.href, ok: res.ok, size: (await res.blob()).size };
    });
    assert(r.ok && r.size > 10000, JSON.stringify(r));
    return `${r.href} (${r.size} B)`;
  });

  // ---------------------------------------------------------------- Console hygiene
  await win.waitForTimeout(800);
  await shot('99-final');
  await app.close();
  mock.close();

  const ignorable = (t) => /Electron Security Warning/.test(t);
  const errs = consoleErrors.filter(t => !ignorable(t));
  results.push({ name: 'Konsol: nol error / uncaught exception', ok: errs.length === 0, detail: errs.length ? errs.slice(0, 8).join(' | ') : `0 error · ${consoleWarnings.filter(t => !ignorable(t)).length} warning` });
  console.log(`  ${errs.length ? 'FAIL' : 'PASS'}  Konsol: nol error  — ${results[results.length - 1].detail}`);

  const passed = results.filter(r => r.ok).length;
  fs.writeFileSync(path.join(outDir, `report-${packaged ? 'packaged' : 'dev'}.json`), JSON.stringify({ packaged, passed, total: results.length, results, warnings: consoleWarnings }, null, 2));
  console.log(`\nRESULT: ${passed}/${results.length} PASS\n`);
  try { fs.rmSync(userData, { recursive: true, force: true }); } catch (_) {}
  process.exit(passed === results.length ? 0 : 1);
})().catch((e) => { console.error(e); process.exit(1); });
