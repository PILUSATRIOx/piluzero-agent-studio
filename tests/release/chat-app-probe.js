// In the packaged app, against the real 9Router: the real-9router CHAT question, N fresh threads.
// Logs per run the tools (with GAGAL marks), every guard marker in the reasoning trace and the final answer.
// Exit 1 when an answer shown to the user still contains raw tool-call syntax.
// usage: node chat-app-probe.js <repo> <model> <runs>   (NINEROUTER_KEY in env; never printed)
const path = require('path');
const fs = require('fs');
const os = require('os');
const repo = process.argv[2];
const model = process.argv[3] || 'best-reasoning';
const runs = Number(process.argv[4] || 5);
const key = process.env.NINEROUTER_KEY || '';
const red = (s) => (key ? String(s || '').split(key).join('[REDACTED]') : String(s || ''));
const { _electron: electron } = require(path.join(repo, 'node_modules', 'playwright-core'));
const ASK = process.argv[5] || 'Balas singkat satu kalimat: koneksi PILUSZERO ke 9Router berhasil?';
// Raw tool-call syntax in a final answer (a PILUSZERO tag, or a model's own call format) = the user saw a broken reply: FAIL.
const RAW_TOOL_RE = /<\s*\/?\s*pz_[a-z]+|<\s*(?:[a-z_]{1,20}:)?invoke\b|<\s*function\s*=|<\s*tool_(?:call|name)\b|<\|[a-z_]{1,30}\|>|\bto=pz_|"name"\s*:\s*"pz_/i;
// The leak guard's honest notice (the model kept its own format after being asked once): not an answer, but not raw.
const LEAK_SHOWN_RE = /pemanggilan alat dalam format internalnya sendiri/;

(async () => {
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'piluzero-chatprobe-'));
  const app = await electron.launch({ executablePath: path.join(repo, 'dist', 'win-unpacked', 'PILUZERO.exe'), args: [`--user-data-dir=${userData}`], env: { ...process.env, PILUZERO_E2E: '1' } });
  const win = await app.firstWindow();
  await win.waitForFunction(() => typeof state !== 'undefined' && document.getElementById('pz-intro-overlay').classList.contains('is-hidden'), null, { timeout: 30000 });
  await win.evaluate(([m, k]) => {
    window.pzApprovalTest = { queue: Array(400).fill(0), log: [], cards: [] };
    state.config.provider = '9router'; state.config.endpointUrl = 'http://localhost:20128/v1'; state.config.activeModel = m;
    state.config.fallbackChain = ''; state.config.apiKey = k; state.config.maxTokens = Math.max(state.config.maxTokens || 0, 8192);
    safeSave(state); renderModelPicker(); switchView('chat');
  }, [model, key]);
  await win.waitForFunction(() => window.pzCore && window.pzAI && window.pzAI.httpReady(), null, { timeout: 30000 }).catch(() => {});
  await win.evaluate(() => {
    const orig = window.pzAgentTools.call;
    window.pzAgentTools.call = async (...a) => { const r = await orig(...a); window.__pzRaw = r && r.content; return r; };
    if (window.piluzeroBrowser) { const o = window.piluzeroBrowser.open; window.piluzeroBrowser.open = (u) => { window.__pzOpened = u; return o.call(window.piluzeroBrowser, u); }; }
  });
  let empty = 0, raw = 0, refused = 0;
  for (let i = 0; i < runs; i++) {
    await win.click('#new-chat-btn');
    const before = await win.evaluate(() => getActiveThread().messages.length);
    const t0 = Date.now();
    await win.evaluate((t) => { window.__pzRaw = null; window.__pzOpened = null; window.__pzSendErr = null; Promise.resolve(sendPrompt(t)).catch((e) => { window.__pzSendErr = String(e); }); }, ASK);
    await win.waitForFunction((n) => getActiveThread().messages.length >= n + 2 && !isStreaming, before, { timeout: 300000, polling: 500 });
    const r = await win.evaluate(() => {
      const m = getActiveThread().messages.slice(-1)[0];
      return {
        text: String(m.content || '').slice(0, 300), full: String(m.content || ''),
        tools: (m.tools || []).filter((t) => t.tool !== 'auto_context_skill').map((t) => t.tool + (t.output && t.output.ok === false ? '(GAGAL exit=' + t.output.exitCode + ')' : '') + (t.input && t.input.command ? ' `' + String(t.input.command).slice(0, 90) + '`' : '')),
        marks: String(m.reasoning || '').split('\n').filter((l) => /^\[/.test(l)).map((l) => l.slice(0, 200)),
        reasoningChars: String(m.reasoning || '').length, raw: String(window.__pzRaw == null ? '(null)' : window.__pzRaw).slice(0, 300), opened: window.__pzOpened, engine: window.pzCore && window.pzCore.lastEngine, err: window.__pzSendErr
      };
    });
    const isEmpty = /jejak penalaran/.test(r.text) || !r.text.trim();
    const isRaw = !isEmpty && RAW_TOOL_RE.test(r.full);
    const isRefused = !isEmpty && !isRaw && LEAK_SHOWN_RE.test(r.full);
    if (isEmpty) empty++;
    if (isRaw) raw++;
    if (isRefused) refused++;
    const verdict = isEmpty ? 'KOSONG' : isRaw ? 'BOCOR (format alat mentah tampil ke pengguna)' : isRefused ? 'FORMAT ALAT DITOLAK (pesan jujur)' : 'ADA JAWABAN';
    console.log(`run ${i + 1}: ${verdict} · ${Date.now() - t0} ms · engine=${r.engine} · reasoning=${r.reasoningChars}`);
    console.log('   alat   :', red(JSON.stringify(r.tools)));
    console.log('   jejak  :', red(JSON.stringify(r.marks)));
    console.log('   jawaban:', red(JSON.stringify(r.text)), r.err ? ' ERR ' + red(r.err) : '');
    console.log('   mentah :', red(JSON.stringify(r.raw)), r.opened ? ' · browser dibuka: ' + red(r.opened) : '');
  }
  console.log(`HASIL ${runs - empty - raw - refused}/${runs} ada jawaban · kosong ${empty} · format alat ditolak ${refused} · BOCOR mentah ${raw} (${model})`);
  await app.close();
  fs.rmSync(userData, { recursive: true, force: true });
  if (raw) process.exitCode = 1;
})().catch((e) => { console.error('PROBE ERROR', red(e.message)); process.exit(2); });
