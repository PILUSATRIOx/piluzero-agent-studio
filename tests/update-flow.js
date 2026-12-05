/**
 * Update-available flow against the LIVE GitHub Releases feed (dev tree only).
 * Runs the app as v0.9.0 so the published release is "newer", then verifies:
 * startup notice -> blinking dot + version badge -> modal (installed vs latest + notes)
 * -> "Unduh & Pasang Update" -> real-time progress (% + MB/s) -> downloaded.
 * The final quitAndInstall is skipped in dev/E2E mode, so nothing is installed.
 */
const { _electron: electron } = require('playwright-core');
const path = require('path');
const fs = require('fs');
const os = require('os');

(async () => {
  const root = path.resolve(__dirname, '..');
  const outDir = path.join(root, 'tests', 'artifacts');
  fs.mkdirSync(outDir, { recursive: true });
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'piluzero-upd-'));
  const app = await electron.launch({
    executablePath: require('electron'),
    args: [root, `--user-data-dir=${userData}`],
    env: { ...process.env, PILUZERO_E2E: '1', PILUZERO_FAKE_VERSION: '0.9.0' }
  });
  const win = await app.firstWindow();
  const errors = [];
  win.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  win.on('pageerror', (e) => errors.push(e.message));
  await win.setViewportSize({ width: 1440, height: 900 }).catch(() => {});
  await win.waitForFunction(() => window.piluzeroUpdater && document.getElementById('pz-intro-overlay').classList.contains('is-hidden'), null, { timeout: 30000 });

  await win.click('#toggle-update-btn');
  await win.waitForFunction(() => window.piluzeroUpdater.state().phase === 'available', null, { timeout: 30000 });
  const header = await win.evaluate(() => ({
    dot: !document.getElementById('update-dot').classList.contains('hidden'),
    badge: document.getElementById('update-version-badge').textContent,
    current: document.getElementById('pz-update-current').textContent,
    latest: document.getElementById('pz-update-latest').textContent,
    notes: document.getElementById('pz-update-notes').textContent.length
  }));
  await win.screenshot({ path: path.join(outDir, '10-update-available.png') });
  console.log('available:', JSON.stringify(header));

  const samples = [];
  await win.exposeFunction('__pzSample', (s) => samples.push(s)).catch(() => {});
  await win.evaluate(() => window.piluzeroDesktop.update.onEvent((e) => { if (e.type === 'progress') window.__pzSample(e.data); }));
  await win.click('#pz-update-install');
  await win.waitForFunction(() => window.piluzeroUpdater.state().phase === 'downloading', null, { timeout: 30000 });
  await win.waitForFunction(() => window.piluzeroUpdater.state().progress.percent > 25, null, { timeout: 300000 });
  const mid = await win.evaluate(() => ({ pct: document.getElementById('pz-update-progress-pct').textContent, speed: document.getElementById('pz-update-progress-speed').textContent, bytes: document.getElementById('pz-update-progress-bytes').textContent }));
  await win.screenshot({ path: path.join(outDir, '10-update-downloading.png') });
  console.log('downloading:', JSON.stringify(mid));
  await win.waitForFunction(() => window.piluzeroUpdater.state().phase === 'downloaded', null, { timeout: 600000 });
  await win.waitForTimeout(800);
  await win.screenshot({ path: path.join(outDir, '10-update-downloaded.png') });
  console.log('downloaded: progress events =', samples.length, '· errors =', errors.length, errors.slice(0, 3));
  await app.close();
  try { fs.rmSync(userData, { recursive: true, force: true }); } catch (_) {}
  const ok = header.dot && /v\d/.test(header.badge) && samples.length > 0 && errors.length === 0;
  console.log(ok ? 'UPDATE FLOW: PASS' : 'UPDATE FLOW: FAIL');
  process.exit(ok ? 0 : 1);
})().catch((e) => { console.error(e); process.exit(1); });
