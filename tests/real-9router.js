/**
 * Manual check against a REAL 9Router on this machine (not part of CI).
 *   node tests/real-9router.js [--packaged] [model]
 * Uses the Providers UI (Test Ping + Sync) and sends one short chat through 9Router.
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

  await win.evaluate(([ep, m]) => {
    state.config.provider = '9router';
    state.config.endpointUrl = ep;
    state.config.activeModel = m;
    state.config.fallbackChain = '';
    safeSave(state); renderModelPicker(); switchView('chat');
  }, [endpoint, model]);
  const before = await win.evaluate(() => getActiveThread().messages.length);
  await win.evaluate(() => sendPrompt('Balas singkat satu kalimat: koneksi PILUZERO ke 9Router berhasil?'));
  await win.waitForFunction((k) => getActiveThread().messages.length >= k + 2 && !isStreaming, before, { timeout: 120000 });
  const reply = await win.evaluate(() => { const m = getActiveThread().messages.slice(-1)[0]; return { text: (m.content || '').slice(0, 300), model: m.model || m.usedModel || '' }; });
  console.log('CHAT      :', JSON.stringify(reply));
  await win.screenshot({ path: path.join(root, 'tests', 'artifacts', 'real-9router-chat.png') });
  console.log('ERRORS    :', errors.length, errors.slice(0, 3));
  await app.close();
  try { fs.rmSync(userData, { recursive: true, force: true }); } catch (_) {}
})().catch((e) => { console.error(e); process.exit(1); });
