/**
 * Offline verification: cuts ALL network for the studio session, reloads, and checks that
 * fonts, Tailwind styles, Lucide icons and the boot intro render exactly as online.
 *   node tests/offline-check.js [--packaged]
 */
const { _electron: electron } = require('playwright-core');
const path = require('path');
const fs = require('fs');
const os = require('os');

(async () => {
  const root = path.resolve(__dirname, '..');
  const packaged = process.argv.includes('--packaged');
  const outDir = path.join(root, 'tests', 'artifacts');
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'piluzero-off-'));
  const exe = packaged ? path.join(root, 'dist', 'win-unpacked', 'PILUZERO.exe') : require('electron');
  const app = await electron.launch({ executablePath: exe, args: packaged ? [`--user-data-dir=${userData}`] : [root, `--user-data-dir=${userData}`], env: { ...process.env, PILUZERO_E2E: '1' } });
  const win = await app.firstWindow();
  await win.waitForLoadState('domcontentloaded');
  // Hard offline: cancel every http/https/ws request leaving the studio (only app:// stays reachable).
  await app.evaluate(({ session }) => {
    session.defaultSession.enableNetworkEmulation({ offline: true });
    session.defaultSession.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*', 'ws://*/*', 'wss://*/*'] }, (_d, cb) => cb({ cancel: true }));
  });
  const errors = [];
  win.on('pageerror', (e) => errors.push(e.message));
  win.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await win.setViewportSize({ width: 1440, height: 900 }).catch(() => {});
  await win.reload();
  await win.waitForFunction(() => typeof state !== 'undefined' && document.getElementById('pz-intro-overlay').classList.contains('is-hidden'), null, { timeout: 30000 });
  const r = await win.evaluate(async () => {
    await document.fonts.ready;
    let online = true;
    try { await fetch('https://pilusprofile.web.app/?offline-probe=' + Date.now(), { cache: 'no-store' }); } catch (_) { online = false; }
    const fam = (sel) => getComputedStyle(document.querySelector(sel)).fontFamily;
    return {
      online,
      fonts: {
        serif: document.fonts.check('32px "Instrument Serif"'),
        jost: document.fonts.check('16px Jost'),
        mono: document.fonts.check('12px "JetBrains Mono"'),
        loaded: [...document.fonts].filter(f => f.status === 'loaded').map(f => `${f.family} ${f.weight}`).filter((v, i, a) => a.indexOf(v) === i)
      },
      headingFont: fam('h1, .font-serif'),
      headerH: getComputedStyle(document.querySelector('header')).height,
      lucideSvgs: document.querySelectorAll('svg.lucide').length
    };
  });
  await win.screenshot({ path: path.join(outDir, 'offline-studio.png') });
  await app.close();
  try { fs.rmSync(userData, { recursive: true, force: true }); } catch (_) {}
  console.log(JSON.stringify(r, null, 1));
  const ok = !r.online && r.fonts.serif && r.fonts.jost && r.fonts.mono && r.fonts.loaded.length >= 3 && r.headerH === '56px' && r.lucideSvgs > 40;
  console.log('pageerrors:', errors.filter(e => !/net::ERR_INTERNET_DISCONNECTED|Failed to fetch/.test(e)).length, errors.slice(0, 3));
  console.log(ok ? 'OFFLINE: PASS' : 'OFFLINE: FAIL');
  process.exit(ok ? 0 : 1);
})().catch((e) => { console.error(e); process.exit(1); });
