// Quick boot probe: launches the app, collects console output, takes a screenshot.
const { _electron: electron } = require('playwright-core');
const path = require('path');
const fs = require('fs');

(async () => {
  const root = path.resolve(__dirname, '..');
  const packaged = process.argv.includes('--packaged');
  const exe = packaged ? path.join(root, 'dist', 'win-unpacked', 'PILUZERO.exe') : require('electron');
  const app = await electron.launch({ executablePath: exe, args: packaged ? [] : [root], env: { ...process.env, PILUZERO_E2E: '1' } });
  const win = await app.firstWindow();
  const logs = [];
  win.on('console', (m) => logs.push(`[${m.type()}] ${m.text()}`));
  win.on('pageerror', (e) => logs.push(`[pageerror] ${e.message}`));
  await win.setViewportSize({ width: 1440, height: 900 }).catch(() => {});
  await win.waitForTimeout(Number(process.env.WAIT || 9000));
  const outDir = path.join(root, 'tests', 'artifacts');
  fs.mkdirSync(outDir, { recursive: true });
  await win.screenshot({ path: path.join(outDir, 'probe.png') });
  const info = await win.evaluate(() => ({
    url: location.href,
    desktop: !!(window.piluzeroDesktop && window.piluzeroDesktop.isDesktop),
    tailwind: getComputedStyle(document.querySelector('header')).height,
    font: document.fonts.check('16px "Instrument Serif"') && document.fonts.check('16px Jost') && document.fonts.check('12px "JetBrains Mono"'),
    lucide: typeof lucide !== 'undefined',
    svgIcons: document.querySelectorAll('svg.lucide').length,
    updateBtn: !document.getElementById('toggle-update-btn').classList.contains('hidden'),
    intro: !!document.getElementById('pz-intro-overlay') && getComputedStyle(document.getElementById('pz-intro-overlay')).display
  }));
  console.log(JSON.stringify(info, null, 1));
  console.log(logs.join('\n') || '(no console output)');
  await app.close();
})().catch((e) => { console.error(e); process.exit(1); });
