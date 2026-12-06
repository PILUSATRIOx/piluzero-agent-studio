/**
 * Manual check against a REAL 9Router on this machine (not part of CI).
 *   node tests/real-9router.js [--packaged] [--agent] [model]
 * Uses the Providers UI (Test Ping + Sync) and sends one short chat through 9Router.
 * Set NINEROUTER_KEY in the environment to authenticate (never stored outside the temp profile).
 * --agent: asks the real model to inspect the Downloads folder with the desktop agent tools and
 *          compares its answer with the real folder contents.
 */
const { _electron: electron } = require('playwright-core');
const path = require('path');
const fs = require('fs');
const os = require('os');

(async () => {
  const root = path.resolve(__dirname, '..');
  const packaged = process.argv.includes('--packaged');
  const model = process.argv.slice(2).find(a => !a.startsWith('--')) || 'best-fast';
  const endpoint = process.env.NINEROUTER_URL || 'http://localhost:20128/v1';
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'piluzero-9r-'));
  const exe = packaged ? path.join(root, 'dist', 'win-unpacked', 'PILUZERO.exe') : require('electron');
  const app = await electron.launch({ executablePath: exe, args: packaged ? [`--user-data-dir=${userData}`] : [root, `--user-data-dir=${userData}`], env: { ...process.env, PILUZERO_E2E: '1' } });
  const win = await app.firstWindow();
  global.__pzApp = app;
  await app.evaluate(({ app: a }) => { global.__pzGone = null; a.on('render-process-gone', (_e, _wc, d) => { global.__pzGone = { ...d, at: new Date().toISOString() }; }); a.on('child-process-gone', (_e, d) => { global.__pzChild = d; }); });
  const errors = [];
  win.on('pageerror', (e) => errors.push(e.message));
  win.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await win.waitForFunction(() => typeof state !== 'undefined' && document.getElementById('pz-intro-overlay').classList.contains('is-hidden'), null, { timeout: 30000 });

  // Toasts auto-dismiss, so mark the ones already shown instead of counting them.
  // Approvals are answered from the very first chat: a real model may decide to verify with a
  // command at any time, and an unanswered card blocks the agent forever (by design).
  await win.evaluate(() => { window.pzApprovalTest = { queue: Array(400).fill(0), log: [], cards: [] }; });
  const fire = (text) => win.evaluate((t) => { window.__pzSendErr = null; Promise.resolve(sendPrompt(t)).catch((e) => { window.__pzSendErr = String(e); }); }, text);
  const waitDone = async (k, timeout, label) => {
    try {
      await win.waitForFunction((n) => getActiveThread().messages.length >= n + 2 && !isStreaming, k, { timeout, polling: 1000 });
    } catch (e) {
      const st = await win.evaluate(() => { const m = getActiveThread().messages.slice(-1)[0] || {}; const dock = document.getElementById('pz-approval-dock'); return { pending: window.pzApproval ? window.pzApproval.pending() : -1, card: dock ? dock.innerText.replace(/\s+/g, ' ').slice(0, 200) : '', last: String(m.content || '').slice(-200), err: window.__pzSendErr, streaming: isStreaming }; }).catch((x) => ({ dead: x.message.split('\n')[0] }));
      throw new Error(`${label}: belum selesai setelah ${Math.round(timeout / 1000)} dtk · ${JSON.stringify(st)}`);
    }
  };
  const markToasts = () => win.evaluate(() => document.querySelectorAll('#toast-container > *').forEach(t => { t.dataset.seen = '1'; }));
  const toastAfter = async (_n, re, timeout) => {
    await win.waitForFunction((src) => [...document.querySelectorAll('#toast-container > *:not([data-seen])')].some(t => new RegExp(src).test(t.textContent)), re, { timeout });
    return win.evaluate(() => [...document.querySelectorAll('#toast-container > *:not([data-seen])')].map(t => t.textContent).join(' | '));
  };

  await win.evaluate(() => switchView('model'));
  await win.fill('#cfg-endpoint', endpoint);
  let n = await markToasts();
  await win.click('#test-conn-btn');
  console.log('TEST PING :', await toastAfter(n, 'Koneksi OK|Gagal|Buka file HTML', 60000));
  n = await markToasts();
  await win.click('#sync-models-btn');
  console.log('SYNC      :', await toastAfter(n, 'Sync OK|Koneksi OK|Gagal|Buka file HTML', 60000));
  await win.screenshot({ path: path.join(root, 'tests', 'artifacts', 'real-9router-providers.png') });

  await win.evaluate(([ep, m, key]) => {
    state.config.provider = '9router';
    state.config.endpointUrl = ep;
    state.config.activeModel = m;
    state.config.fallbackChain = '';
    if (key) state.config.apiKey = key;
    state.config.maxTokens = Math.max(state.config.maxTokens || 0, 8192);
    safeSave(state); renderModelPicker(); switchView('chat');
  }, [endpoint, model, process.env.NINEROUTER_KEY || '']);
  const agent = process.argv.includes('--agent');
  const prompt = agent
    ? 'Lihat isi folder Downloads di komputerku. Sebutkan jumlah total item di dalamnya dan 3 nama item pertama sesuai urutan daftar.'
    : 'Balas singkat satu kalimat: koneksi PILUSZERO ke 9Router berhasil?';
  const before = await win.evaluate(() => getActiveThread().messages.length);
  await fire(prompt);
  await waitDone(before, 300000, 'CHAT');
  const reply = await win.evaluate(() => { const m = getActiveThread().messages.slice(-1)[0]; return { text: (m.content || '').slice(0, 700), model: m.model || m.usedModel || '', reasoningChars: (m.reasoning || '').length, tools: (m.tools || []).map(t => t.tool + (t.output && t.output.total != null ? `(total=${t.output.total})` : '') + (t.output && t.output.error ? `(error=${t.output.error})` : '')) }; });
  console.log('CHAT      :', JSON.stringify(reply));
  if (agent) {
    const dl = path.join(os.homedir(), 'Downloads');
    const real = fs.readdirSync(dl, { withFileTypes: true });
    const sorted = real.sort((a, b) => (a.isDirectory() === b.isDirectory() ? a.name.localeCompare(b.name) : a.isDirectory() ? -1 : 1)).map(e => e.name);
    console.log('REAL      :', JSON.stringify({ folder: dl, total: real.length, first3: sorted.slice(0, 3) }));
    const usedLs = reply.tools.some(t => t.startsWith('pc_list_folder'));
    const saysTotal = new RegExp('\\b' + real.length + '\\b').test(reply.text);
    console.log('AGENT     :', usedLs && saysTotal ? 'PASS (pakai pc_list_folder, jumlah cocok)' : `CHECK (ls=${usedLs}, total cocok=${saysTotal})`);

    // Scenario 2 + 3 run in Turbo (no native dialogs): a command and a file write, checked against reality.
    await win.click('#exec-mode-btn'); await win.click('[data-exec-opt="turbo"]');
    const ask = async (text) => {
      const n0 = await win.evaluate(() => getActiveThread().messages.length);
      await fire(text);
      await waitDone(n0, 300000, 'TURBO');
      return win.evaluate(() => { const m = getActiveThread().messages.slice(-1)[0]; return { text: (m.content || '').slice(0, 600), tools: (m.tools || []).map(t => t.tool), cmds: (m.tools || []).filter(t => t.tool === 'pc_run_command').map(t => t.input.command) }; });
    };
    const cmdReply = await ask('Berapa GB ruang kosong di drive C: komputerku sekarang? Cek langsung dengan perintah, lalu jawab angkanya (2 desimal).');
    console.log('CMD CHAT  :', JSON.stringify(cmdReply));
    const freeGb = Number(require('child_process').execSync('powershell -NoProfile -Command "[math]::Round((Get-PSDrive C).Free/1GB,2)"').toString().trim());
    const nums = (cmdReply.text.match(/\d+[.,]\d+/g) || []).map(x => Number(x.replace(',', '.')));
    const close = nums.some(v => Math.abs(v - freeGb) <= Math.max(0.5, freeGb * 0.01));
    console.log('CMD REAL  :', freeGb, 'GB free ->', cmdReply.tools.includes('pc_run_command') && close ? 'PASS (pakai pc_run_command, angka cocok)' : `CHECK (cmd=${cmdReply.tools.includes('pc_run_command')}, angka=${nums.join('/')})`);

    const token = 'PZ-REAL-' + Date.now();
    const target = path.join(os.tmpdir(), 'piluzero-real-agent', 'catatan.txt');
    try { fs.rmSync(path.dirname(target), { recursive: true, force: true }); } catch (_) {}
    const wReply = await ask(`Buat file baru di ${target} berisi tepat satu baris teks ini (tanpa tambahan apa pun): ${token}`);
    const disk = fs.existsSync(target) ? fs.readFileSync(target, 'utf8') : null;
    console.log('WRITE CHAT:', JSON.stringify(wReply));
    console.log('WRITE REAL:', JSON.stringify(disk), '->', disk !== null && disk.trim() === token ? 'PASS (isi file persis)' : 'CHECK');
    try { fs.rmSync(path.dirname(target), { recursive: true, force: true }); } catch (_) {}
  }
  if (process.argv.includes('--auto')) {
    // Autonomous multi-step tasks, each verified independently against reality.
    const { execFileSync } = require('child_process');
    // Mode AUTO: every write / command goes through the in-app approval card, answered by clicking "Izinkan".
    await win.click('#exec-mode-btn'); await win.click('[data-exec-opt="auto"]');
    await win.evaluate(() => { window.pzApprovalTest = { queue: Array(400).fill(0), log: [], cards: [] }; }); // count only the AUTO scenarios
    const askFull = async (text) => {
      const n0 = await win.evaluate(() => getActiveThread().messages.length);
      const t0 = Date.now();
      await fire(text);
      await waitDone(n0, 900000, 'AUTO');
      const r = await win.evaluate(() => { const m = getActiveThread().messages.slice(-1)[0]; return { text: (m.content || '').slice(0, 900), tools: (m.tools || []).filter(t => t.tool !== 'auto_context_skill').map(t => t.tool + (t.output && t.output.ok === false ? '(GAGAL)' : '')), guards: String(m.reasoning || '').split('\n').filter(l => /^\[(Jawaban|Langkah)/.test(l)).map(l => l.slice(0, 140)).slice(-4) }; });
      r.sec = Math.round((Date.now() - t0) / 1000);
      return r;
    };
    const base = path.join(os.tmpdir(), 'piluzero-real-auto');
    try { fs.rmSync(base, { recursive: true, force: true }); } catch (_) {}
    fs.mkdirSync(base, { recursive: true });
    const nodeRun = (file, cwd) => { try { return execFileSync('node', [file], { cwd, encoding: 'utf8', timeout: 20000 }).trim(); } catch (e) { return 'ERROR: ' + String(e.stdout || '') + String(e.stderr || e.message).slice(0, 300); } };

    // A. Build + run a small program from scratch.
    const dirA = path.join(base, 'prima');
    const a = await askFull(`Buat folder ${dirA}, lalu buat file primes.js di dalamnya yang mencetak HASIL PENJUMLAHAN (total/sum, bukan banyaknya) semua bilangan prima di bawah 1000 dengan format persis JUMLAH=<angka>. Jalankan dengan node untuk memastikan berhasil, lalu laporkan outputnya.`);
    const realA = fs.existsSync(path.join(dirA, 'primes.js')) ? nodeRun('primes.js', dirA) : 'FILE TIDAK ADA';
    console.log('AUTO A    :', JSON.stringify(a));
    console.log('AUTO A REAL:', realA, '->', realA === 'JUMLAH=76127' && /76127/.test(a.text) && a.tools.some(t => t.startsWith('pc_run_command')) ? 'PASS' : 'CHECK');

    // B. Find and fix a bug until the test passes.
    const dirB = path.join(base, 'proyek-bug');
    fs.mkdirSync(path.join(dirB, 'src'), { recursive: true });
    fs.writeFileSync(path.join(dirB, 'src', 'diskon.js'), "// Hitung harga setelah diskon persen.\nfunction hargaDiskon(harga, persen) {\n  return harga - harga * persen;\n}\nmodule.exports = { hargaDiskon };\n");
    fs.writeFileSync(path.join(dirB, 'test.js'), "const { hargaDiskon } = require('./src/diskon');\nconst kasus = [[100000, 10, 90000], [250000, 20, 200000], [80000, 0, 80000]];\nlet gagal = 0;\nfor (const [h, p, harap] of kasus) { const hasil = hargaDiskon(h, p); if (hasil !== harap) { gagal++; console.log(`GAGAL hargaDiskon(${h}, ${p}) = ${hasil}, seharusnya ${harap}`); } }\nconsole.log(gagal ? 'TES GAGAL' : 'SEMUA TES PASS');\nprocess.exitCode = gagal ? 1 : 0;\n");
    const b = await askFull(`Di proyek ${dirB}, perintah "node test.js" gagal. Temukan penyebab bugnya di kode sumber dan perbaiki (jangan ubah test.js) sampai "node test.js" menampilkan SEMUA TES PASS.`);
    const realB = nodeRun('test.js', dirB);
    const testUntouched = /kasus = \[\[100000, 10, 90000\]/.test(fs.readFileSync(path.join(dirB, 'test.js'), 'utf8'));
    console.log('AUTO B    :', JSON.stringify(b));
    console.log('AUTO B REAL:', realB, '| test.js utuh:', testUntouched, '| diskon.js:', JSON.stringify(fs.readFileSync(path.join(dirB, 'src', 'diskon.js'), 'utf8').split('\n')[2]), '->', realB === 'SEMUA TES PASS' && testUntouched ? 'PASS' : 'CHECK');

    // C. Web research saved to a file, compared with the npm registry.
    const fileC = path.join(base, 'riset', 'electron-versi.txt');
    const c = await askFull(`Cari di internet versi stabil terbaru dari framework Electron (electronjs). Simpan ke ${fileC} dua baris: baris 1 "VERSI=<nomor versi>", baris 2 "SUMBER=<url halaman yang kamu baca>".`);
    let npm = '';
    try { npm = JSON.parse(execFileSync('powershell', ['-NoProfile', '-Command', "(Invoke-WebRequest -UseBasicParsing https://registry.npmjs.org/electron/latest).Content"], { encoding: 'utf8' })).version; } catch (e) { npm = '?'; }
    const diskC = fs.existsSync(fileC) ? fs.readFileSync(fileC, 'utf8') : '';
    const verC = (diskC.match(/VERSI=v?(\d+\.\d+\.\d+)/) || [])[1] || '';
    console.log('AUTO C    :', JSON.stringify(c));
    console.log('AUTO C REAL:', JSON.stringify(diskC), '| npm latest:', npm, '->', c.tools.some(t => t.startsWith('web_')) && verC && verC.split('.')[0] === String(npm).split('.')[0] ? (verC === npm ? 'PASS (persis)' : 'PASS (major sama)') : 'CHECK');

    // D. Long-term memory.
    const d = await askFull('Tolong ingat untuk seterusnya: aku lebih suka jawaban dalam bahasa Indonesia santai dan ringkas, panggil aku "bro".');
    const mem = fs.existsSync(path.join(userData, 'PILUZERO-MEMORY.md')) ? fs.readFileSync(path.join(userData, 'PILUZERO-MEMORY.md'), 'utf8') : '';
    console.log('AUTO D    :', JSON.stringify(d));
    console.log('AUTO D REAL:', JSON.stringify(mem.split('\n').filter(l => l.startsWith('- '))), '->', /bro/i.test(mem) ? 'PASS' : 'CHECK');
    const cards = await win.evaluate(() => window.pzApprovalTest.cards.map((c) => c.kind));
    console.log('APPROVALS :', cards.length, 'kartu in-app', JSON.stringify(cards.reduce((m, k) => { m[k] = (m[k] || 0) + 1; return m; }, {})));
    try { fs.rmSync(base, { recursive: true, force: true }); } catch (_) {}
  }
  // --voice <file.wav>: real dictation — the recorded speech goes to 9Router's Whisper / audio models.
  const voiceIdx = process.argv.indexOf('--voice');
  if (voiceIdx > 0 && process.argv[voiceIdx + 1]) {
    const wav = fs.readFileSync(process.argv[voiceIdx + 1]).toString('base64');
    const v = await win.evaluate(async (b) => {
      const bytes = Uint8Array.from(atob(b), (ch) => ch.charCodeAt(0));
      const t0 = performance.now();
      try {
        const r = await pzVoice.transcribe(new Blob([bytes], { type: 'audio/wav' }));
        return { ...r, ms: Math.round(performance.now() - t0), stt: pzVoice.sttModels(), audio: pzVoice.audioChatModels().slice(0, 3) };
      } catch (e) { return { err: e.message, code: e.code, stt: pzVoice.sttModels(), audio: pzVoice.audioChatModels().slice(0, 3) }; }
    }, wav);
    console.log('VOICE     :', JSON.stringify(v));
  }
  await win.screenshot({ path: path.join(root, 'tests', 'artifacts', 'real-9router-chat.png') });
  console.log('ERRORS    :', errors.length, errors.slice(0, 3));
  await app.close();
  try { fs.rmSync(userData, { recursive: true, force: true }); } catch (_) {}
})().catch(async (e) => { console.error(e); try { console.error('PROSES HILANG:', JSON.stringify(await global.__pzApp.evaluate(() => ({ renderer: global.__pzGone, child: global.__pzChild || null })))); } catch (_) {} process.exit(1); });
