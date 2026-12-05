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
  const errors = [];
  win.on('pageerror', (e) => errors.push(e.message));
  win.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await win.setViewportSize({ width: 1440, height: 900 }).catch(() => {});
  await win.waitForFunction(() => typeof state !== 'undefined' && document.getElementById('pz-intro-overlay').classList.contains('is-hidden'), null, { timeout: 30000 });

  // Toasts auto-dismiss, so mark the ones already shown instead of counting them.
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
    : 'Balas singkat satu kalimat: koneksi PILUZERO ke 9Router berhasil?';
  const before = await win.evaluate(() => getActiveThread().messages.length);
  await win.evaluate((t) => sendPrompt(t), prompt);
  await win.waitForFunction((k) => getActiveThread().messages.length >= k + 2 && !isStreaming, before, { timeout: 300000 });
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
      await win.evaluate((t) => sendPrompt(t), text);
      await win.waitForFunction((k) => getActiveThread().messages.length >= k + 2 && !isStreaming, n0, { timeout: 300000 });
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
  await win.screenshot({ path: path.join(root, 'tests', 'artifacts', 'real-9router-chat.png') });
  console.log('ERRORS    :', errors.length, errors.slice(0, 3));
  await app.close();
  try { fs.rmSync(userData, { recursive: true, force: true }); } catch (_) {}
})().catch((e) => { console.error(e); process.exit(1); });
