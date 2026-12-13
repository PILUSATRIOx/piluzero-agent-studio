/**
 * Real-app monitor fit: launches PILUSZERO on simulated monitors (PILUZERO_WORKAREA, E2E hook) and
 * on the real display, then checks the WINDOW (fully on screen, auto zoom, an oversized restored
 * window is pulled back) and the PAGE (whole composer incl. toolbar + send button, every sidebar
 * control incl. the profile card, header, expanded Artifact panel) — nothing clipped.
 *   node tests/monitor-fit.js [--packaged]
 */
const { _electron: electron } = require('playwright-core');
const path = require('path');
const fs = require('fs');
const { watchWindow, tellOutside } = require('./ui/lib');
const os = require('os');

const root = path.resolve(__dirname, '..');
const packaged = process.argv.includes('--packaged');
const exe = packaged ? path.join(root, 'dist', 'win-unpacked', 'PILUZERO.exe') : require('electron');
// simulated work areas (DIP): 1366x768@125%, 1280x720@150%, 1366x768@100%, the user's laptop, real
// Windows stops drawing a window that is covered by others, and with it every requestAnimationFrame: a person at the
// computer made this test fail (v1.3.1, 1 of 30). The window is judged as if it were visible.
const DRAW = ['--disable-features=CalculateNativeWinOcclusion', '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding'];
const AREAS = ['1093x576', '853x448', '1366x720', '1536x816', ''];

const pageCheck = () => {
  const vw = window.innerWidth; const vh = window.innerHeight; const out = [];
  const vis = (el) => { if (!el) return false; const cs = getComputedStyle(el); const r = el.getBoundingClientRect(); return cs.display !== 'none' && cs.visibility !== 'hidden' && cs.opacity !== '0' && r.width > 0 && r.height > 0; };
  const name = (el) => el.id || el.textContent.trim().replace(/\s+/g, ' ').slice(0, 18) || el.tagName;
  // Chat column: every control outside the message list (composer, toolbar, send, hints) on screen.
  const main = document.querySelector('#view-chat > main');
  const sc = document.getElementById('chat-scroll');
  main.querySelectorAll('button, textarea, select, #composer-endpoint-hint').forEach((el) => {
    if (!vis(el) || sc.contains(el) || el.closest('.hidden, [id$="popover"], [id$="-menu"]')) return;
    const r = el.getBoundingClientRect();
    if (r.bottom > vh + 1 || r.right > vw + 1 || r.left < -1) out.push(`kolom chat: ${name(el)} terpotong (${Math.round(r.bottom)}>${vh})`);
  });
  document.querySelectorAll('#chat-container button[data-copy-code], #chat-container button[data-preview-code], #chat-container button[data-run-js-code]').forEach((b) => { if (vis(b) && b.getBoundingClientRect().height > 28) out.push(`label tombol patah: ${b.textContent.trim()}`); });
  if (sc.getBoundingClientRect().height < 120) out.push(`area pesan ${Math.round(sc.getBoundingClientRect().height)}px`);
  if (sc.scrollWidth > sc.clientWidth + 1) out.push('chat melebar');
  if (main.getBoundingClientRect().width < 340 && vis(main)) out.push(`chat ${Math.round(main.getBoundingClientRect().width)}px`);
  // Sidebar: every control incl. the profile card rows.
  const sb = document.getElementById('sidebar');
  if (vis(sb) && sb.getBoundingClientRect().left >= -1) {
    const sr = sb.getBoundingClientRect();
    sb.querySelectorAll('button, input, a, #sidebar-token-bar').forEach((el) => {
      if (!vis(el)) return;
      const r = el.getBoundingClientRect();
      if (r.bottom > Math.min(sr.bottom, vh) + 1 || r.right > sr.right + 1) out.push(`sidebar: ${name(el)} terpotong`);
    });
  }
  // Header and drawers.
  const header = document.querySelector('header');
  if (window.pzLayoutGuard.headerOverlaps().length) out.push('header bertumpuk');
  header.querySelectorAll('button').forEach((b) => { if (vis(b) && !b.closest('#model-picker-menu') && (b.getBoundingClientRect().right > vw + 1 || b.getBoundingClientRect().left < -1)) out.push('header: ' + name(b) + ' keluar'); });
  ['hub-drawer', 'params-drawer', 'artifact-drawer', 'browser-drawer'].forEach((id) => {
    const d = document.getElementById(id); if (!vis(d)) return;
    const r = d.getBoundingClientRect();
    if (r.right > vw + 1 || r.left < -1 || r.bottom > vh + 1) out.push(`${id} keluar layar`);
    const scrollable = (b) => { for (let p = b.parentElement; p && p !== d.parentElement; p = p.parentElement) { const o = getComputedStyle(p).overflowY; if ((o === 'auto' || o === 'scroll') && p.scrollHeight > p.clientHeight + 1) return true; } return false; };
    d.querySelectorAll('button').forEach((b) => { if (!vis(b)) return; const br = b.getBoundingClientRect(); if (br.right > r.right + 1 || (br.bottom > vh + 1 && !scrollable(b))) out.push(`${id}: ${name(b)} terpotong`); });
  });
  return { vw, vh, chat: Math.round(main.getBoundingClientRect().width), out };
};

(async () => {
  let bad = 0; let total = 0;
  for (const area of AREAS) {
    const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'piluzero-mon-'));
    const env = { ...process.env, PILUZERO_E2E: '1' };
    if (area) env.PILUZERO_WORKAREA = area; else delete env.PILUZERO_WORKAREA;
    const app = await electron.launch({ executablePath: exe, args: [...(packaged ? [] : [root]), `--user-data-dir=${userData}`, ...DRAW], env });
    await watchWindow(app);
    // Waits until the layout has stopped changing, instead of a fixed time that is too short on a busy computer.
    const calm = () => win.evaluate(async () => { let was = ''; for (let i = 0, same = 0; i < 60 && same < 3; i++) { const h = document.querySelector('header'); const now = [innerWidth, innerHeight, h.className, h.scrollWidth, document.getElementById('sidebar').className, document.querySelector('#view-chat > main').getBoundingClientRect().width].join(); same = now === was ? same + 1 : 0; was = now; await new Promise((r) => setTimeout(r, 60)); } });
    const win = await app.firstWindow();
    await win.waitForFunction(() => typeof state !== 'undefined' && document.getElementById('pz-intro-overlay').classList.contains('is-hidden'), null, { timeout: 30000 });
    const label = area ? `monitor ${area}` : 'monitor ASLI';
    const geo = () => app.evaluate(({ BrowserWindow, screen }, a) => {
      const w = BrowserWindow.getAllWindows()[0];
      const m = /^(\d+)x(\d+)$/.exec(a || '');
      const wa = m ? { x: 0, y: 0, width: +m[1], height: +m[2] } : screen.getDisplayMatching(w.getBounds()).workArea;
      return { b: w.getBounds(), wa, zoom: w.webContents.getZoomFactor(), min: w.getMinimumSize() };
    }, area);
    const inside = (g) => g.b.x >= g.wa.x - 3 && g.b.y >= g.wa.y - 3 && g.b.x + g.b.width <= g.wa.x + g.wa.width + 3 && g.b.y + g.b.height <= g.wa.y + g.wa.height + 3;
    const report = (step, g, p, extra) => {
      total++;
      const issues = [...(g && !inside(g) ? [`jendela ${g.b.width}x${g.b.height}@${g.b.x},${g.b.y} keluar area ${g.wa.width}x${g.wa.height}`] : []), ...(p ? p.out : []), ...(extra || [])];
      if (issues.length) bad++;
      console.log(`${issues.length ? 'FAIL' : 'PASS'}  ${label} · ${step}${g ? ` · jendela ${g.b.width}x${g.b.height} zoom ${Math.round(g.zoom * 100)}%` : ''}${p ? ` · halaman ${p.vw}x${p.vh} chat ${p.chat}px` : ''}${issues.length ? ' · ' + [...new Set(issues)].slice(0, 5).join(' · ') : ''}`);
    };
    const isOpen = (id) => win.evaluate((i) => { const d = document.getElementById(i); return !!d && !d.classList.contains('hidden') && d.getBoundingClientRect().width > 0; }, id);
    const setPanel = async (id, btn, want) => { if ((await isOpen(id)) !== want) { await win.click(btn).catch(() => {}); await win.waitForTimeout(300); } };
    await calm();
    report('dibuka', await geo(), await win.evaluate(pageCheck));
    // The old behaviour: a restored 1480x920 window — must be pulled back on screen.
    await app.evaluate(({ BrowserWindow }) => { const w = BrowserWindow.getAllWindows()[0]; w.setBounds({ x: 40, y: 30, width: 1480, height: 920 }); w.emit('resized'); });
    await calm();
    report('jendela lama 1480x920 di-restore', await geo(), await win.evaluate(pageCheck));
    // Artifact panel with a real artifact, expanded; then Params on top.
    await win.evaluate(() => { const t = getActiveThread(); t.messages.push({ id: 'mf1', role: 'assistant', ts: Date.now(), model: 'mock', content: '```html\n<!DOCTYPE html><html><body style="margin:0;background:#111;color:#eee;font:16px sans-serif"><h1>PILUSZERO MOTION</h1><canvas width="900" height="500"></canvas></body></html>\n```' }); renderChat(); });
    await win.click('#toggle-artifact-btn').catch(() => {}); await win.waitForTimeout(300);
    report('panel Artifact', null, await win.evaluate(pageCheck));
    await win.click('#expand-artifact-btn').catch(() => {}); await win.waitForTimeout(300);
    report('Artifact di-expand', null, await win.evaluate(pageCheck));
    await win.click('#toggle-params-btn').catch(() => {}); await win.waitForTimeout(300);
    report('Artifact expand + Params', null, await win.evaluate(pageCheck));
    await setPanel('params-drawer', '#toggle-params-btn', false);
    if (await win.evaluate(() => { const b = document.getElementById('expand-artifact-btn'); return !!b && b.getBoundingClientRect().width > 0 && document.getElementById('artifact-drawer').getBoundingClientRect().width > window.innerWidth * 0.5; })) { await win.click('#expand-artifact-btn').catch(() => {}); await win.waitForTimeout(300); }
    await setPanel('artifact-drawer', '#toggle-artifact-btn', false);
    await calm();
    const back = await win.evaluate(pageCheck);
    report('kembali normal', await geo(), back, (await isOpen('artifact-drawer')) ? ['panel Artifact masih terbuka'] : []);
    await win.screenshot({ path: path.join(root, 'tests', 'artifacts', `monitor-${area || 'asli'}.png`) });
    await tellOutside(app);
    await app.close().catch(() => {});
    try { fs.rmSync(userData, { recursive: true, force: true }); } catch (_) {}
  }
  console.log(`\nMONITOR FIT: ${total - bad}/${total} kondisi pas di layar`);
  process.exit(bad ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
