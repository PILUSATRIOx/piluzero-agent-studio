/**
 * Crash probe: checks whether a Windows notification from the renderer crashes the page.
 *   node tests/crash-probe.js [--packaged]
 */
const { _electron: electron } = require('playwright-core');
const path = require('path');
const fs = require('fs');
const os = require('os');
(async () => {
  const root = path.resolve(__dirname, '..');
  const packaged = process.argv.includes('--packaged');
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'piluzero-crash-'));
  const exe = packaged ? path.join(root, 'dist', 'win-unpacked', 'PILUZERO.exe') : require('electron');
  const app = await electron.launch({ executablePath: exe, args: packaged ? [`--user-data-dir=${userData}`] : [root, `--user-data-dir=${userData}`], env: { ...process.env, PILUZERO_E2E: '1' } });
  const win = await app.firstWindow();
  let crashed = false;
  win.on('crash', () => { crashed = true; console.log('EVENT: page crash'); });
  await win.waitForFunction(() => typeof state !== 'undefined', null, { timeout: 30000 });
  const gone = await app.evaluate(({ app: a }) => new Promise((resolve) => { global.__pzGone = null; a.on('render-process-gone', (_e, _wc, d) => { global.__pzGone = d; }); resolve(true); }));
  console.log('notification permission:', await win.evaluate(() => Notification.permission));
  await win.evaluate(() => { try { const n = new Notification('PILUSZERO — probe', { body: 'uji notifikasi' }); window.__n = !!n; } catch (e) { window.__n = 'ERR ' + e.message; } });
  await new Promise((r) => setTimeout(r, 4000));
  let alive = 'unknown';
  try { alive = await win.evaluate(() => 'alive:' + window.__n); } catch (e) { alive = 'DEAD: ' + e.message; }
  console.log('after notification ->', alive, '| crashed event:', crashed, '| render-process-gone:', JSON.stringify(await app.evaluate(() => global.__pzGone)));
  await app.close().catch(() => {});
  try { fs.rmSync(userData, { recursive: true, force: true }); } catch (_) {}
})().catch((e) => { console.error(e); process.exit(1); });
