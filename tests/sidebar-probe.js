/**
 * Sidebar before/after probe at short window heights: with the layout guard switched off
 * (original behaviour) and on. Prints how far the bottom controls sit below the window edge.
 */
const { _electron: electron } = require('playwright-core');
const path = require('path');
const fs = require('fs');
const os = require('os');
(async () => {
  const root = path.resolve(__dirname, '..');
  const packaged = process.argv.includes('--packaged');
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'piluzero-sb-'));
  const exe = packaged ? path.join(root, 'dist', 'win-unpacked', 'PILUZERO.exe') : require('electron');
  const app = await electron.launch({ executablePath: exe, args: packaged ? [`--user-data-dir=${userData}`] : [root, `--user-data-dir=${userData}`], env: { ...process.env, PILUZERO_E2E: '1' } });
  const win = await app.firstWindow();
  await win.waitForFunction(() => typeof state !== 'undefined' && document.getElementById('pz-intro-overlay').classList.contains('is-hidden'), null, { timeout: 30000 });
  const probe = () => win.evaluate(() => {
    const vh = window.innerHeight;
    const ids = ['export-md-btn', 'toggle-sound-btn', 'sidebar-token-bar', 'open-projects-modal-btn', 'new-chat-btn'];
    const out = {};
    ids.forEach((id) => { const el = document.getElementById(id); if (el) { const r = el.getBoundingClientRect(); out[id] = r.bottom > vh + 1 ? `TERPOTONG ${Math.round(r.bottom - vh)}px di bawah layar` : r.height ? 'terlihat' : 'disembunyikan'; } });
    const sb = document.getElementById('sidebar');
    return { vh, level: [...sb.classList].filter((c) => c.startsWith('pz-sb')).join(' ') || '-', threadList: Math.round(document.getElementById('thread-list').getBoundingClientRect().height), ...out };
  });
  for (const [w, h] of [[1280, 600], [1440, 560], [1024, 520]]) {
    await win.setViewportSize({ width: w, height: h });
    await win.evaluate(() => { const s = document.getElementById('pz-layout-guard-style'); s.disabled = true; document.getElementById('sidebar').classList.remove('pz-sb-1', 'pz-sb-2', 'pz-sb-3'); });
    await win.waitForTimeout(150);
    console.log(`${w}x${h} TANPA guard:`, JSON.stringify(await probe()));
    await win.screenshot({ path: path.join(root, 'tests', 'artifacts', `sidebar-${w}x${h}-before.png`) });
    await win.evaluate(() => { document.getElementById('pz-layout-guard-style').disabled = false; window.pzLayoutGuard.fit(); document.getElementById('sidebar').dispatchEvent(new Event('x')); });
    await win.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
    await win.setViewportSize({ width: w, height: h + 1 }); await win.setViewportSize({ width: w, height: h });
    await win.waitForTimeout(200);
    console.log(`${w}x${h} DENGAN guard:`, JSON.stringify(await probe()));
    await win.screenshot({ path: path.join(root, 'tests', 'artifacts', `sidebar-${w}x${h}-after.png`) });
  }
  await app.close();
  try { fs.rmSync(userData, { recursive: true, force: true }); } catch (_) {}
})().catch((e) => { console.error(e); process.exit(1); });
