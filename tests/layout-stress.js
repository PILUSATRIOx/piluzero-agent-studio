/**
 * Layout stress test: every combination of side panels (Hub, Params, Artifact, Browser),
 * sidebar collapsed / open, expand buttons, drawer drag-resize and window sizes — after each
 * step it measures what is clipped. Finally it closes everything and checks the layout returns
 * to exactly the starting state ("tidak balik normal").
 *   node tests/layout-stress.js [--packaged]
 */
const { _electron: electron } = require('playwright-core');
const path = require('path');
const fs = require('fs');
const { watchWindow, tellOutside } = require('./ui/lib');
const os = require('os');

(async () => {
  const root = path.resolve(__dirname, '..');
  const packaged = process.argv.includes('--packaged');
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'piluzero-stress-'));
  const exe = packaged ? path.join(root, 'dist', 'win-unpacked', 'PILUZERO.exe') : require('electron');
  const app = await electron.launch({ executablePath: exe, args: packaged ? [`--user-data-dir=${userData}`, '--disable-backgrounding-occluded-windows', '--disable-features=CalculateNativeWinOcclusion', '--disable-renderer-backgrounding'] : [root, `--user-data-dir=${userData}`, '--disable-backgrounding-occluded-windows', '--disable-features=CalculateNativeWinOcclusion', '--disable-renderer-backgrounding'], env: { ...process.env, PILUZERO_E2E: '1' } });
  const win = await app.firstWindow();
  await win.waitForLoadState('domcontentloaded'); await watchWindow(app);
  await win.waitForFunction(() => typeof state !== 'undefined' && document.getElementById('pz-intro-overlay').classList.contains('is-hidden'), null, { timeout: 30000 });
  await win.evaluate(() => {
    const t = getActiveThread();
    t.messages.push({ id: 'u1', role: 'user', content: 'cek folder C:\\Users\\nama\\Downloads dan jalankan perintah', ts: Date.now() });
    t.messages.push({ id: 'a1', role: 'assistant', ts: Date.now(), model: 'best-reasoning', content: 'Ringkasan hasil dengan tabel:\n\n| file | ukuran |\n|---|---|\n| laporan-akhir-' + 'x'.repeat(80) + '.pdf | 1.2 MB |\n\n```js\nconsole.log("' + 'panjang'.repeat(40) + '")\n```', tools: [{ tool: 'pc_run_command', input: { command: 'dir' }, output: { ok: true, exitCode: 0 } }] });
    renderChat();
  });

  const measure = () => win.evaluate(() => {
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const vis = (el) => { if (!el) return false; const cs = getComputedStyle(el); const r = el.getBoundingClientRect(); return cs.display !== 'none' && cs.visibility !== 'hidden' && r.width > 0 && r.height > 0; };
    const main = document.querySelector('#view-chat > main');
    const mr = main.getBoundingClientRect();
    const sc = document.getElementById('chat-scroll');
    const input = document.getElementById('prompt-input');
    const ir = input.getBoundingClientRect();
    const header = document.querySelector('header');
    const hr = header.getBoundingClientRect();
    const issues = [];
    if (vis(main) && mr.width < 340) issues.push(`kolom chat terjepit ${Math.round(mr.width)}px`);
    if (sc.scrollWidth > sc.clientWidth + 1) issues.push(`chat melebar ${sc.scrollWidth}/${sc.clientWidth}`);
    if (vis(input) && (ir.right > mr.right + 1 || ir.left < mr.left - 1 || ir.width < 200)) issues.push(`kolom ketik keluar/terlalu sempit (${Math.round(ir.left)}-${Math.round(ir.right)} dari ${Math.round(mr.left)}-${Math.round(mr.right)})`);
    if (ir.bottom > vh + 1) issues.push('kolom ketik di bawah layar');
    // Header: every visible control must be fully inside the header and the window.
    header.querySelectorAll('button, #agent-state-pill').forEach((b) => {
      if (!vis(b) || b.closest('#model-picker-menu')) return;
      const r = b.getBoundingClientRect();
      if (r.right > vw + 1 || r.left < -1 || r.top < hr.top - 1 || r.bottom > hr.bottom + 1) issues.push(`header: ${(b.id || b.textContent.trim().slice(0, 20))} terpotong`);
    });
    // Header controls must not sit on top of each other.
    const hb = [...header.querySelectorAll('button, #agent-state-pill')].filter((b) => vis(b) && !b.closest('#model-picker-menu') && !b.parentElement.closest('button')).map((b) => ({ n: b.id || b.textContent.trim().slice(0, 16), r: b.getBoundingClientRect() }));
    for (let i = 0; i < hb.length; i++) for (let j = i + 1; j < hb.length; j++) {
      const a = hb[i].r; const c = hb[j].r;
      if (a.left < c.right - 1 && c.left < a.right - 1 && a.top < c.bottom - 1 && c.top < a.bottom - 1) issues.push(`header: ${hb[i].n} menimpa ${hb[j].n}`);
    }
    // Text clipped inside its own box (e.g. a pill whose text wraps above its top edge).
    document.querySelectorAll('#agent-state-pill, header button').forEach((b) => {
      if (vis(b) && b.scrollHeight > b.clientHeight + 2) issues.push(`teks terpotong vertikal: ${b.id || b.textContent.trim().slice(0, 20)}`);
    });
    // Open drawers must sit fully inside the window.
    ['hub-drawer', 'params-drawer', 'artifact-drawer', 'browser-drawer'].forEach((id) => {
      const d = document.getElementById(id);
      if (!vis(d)) return;
      const r = d.getBoundingClientRect();
      if (r.right > vw + 1 || r.left < -1) issues.push(`${id} keluar layar (${Math.round(r.left)}-${Math.round(r.right)})`);
    });
    // Sidebar (left): every control must be visible inside the window — nothing hidden below the edge.
    const sbEl = document.getElementById('sidebar');
    if (vis(sbEl) && sbEl.getBoundingClientRect().left >= -1) {
      const sr = sbEl.getBoundingClientRect();
      sbEl.querySelectorAll('button, input, #sidebar-token-bar, #sidebar-token-readout').forEach((el) => {
        if (!vis(el)) return;
        const r = el.getBoundingClientRect();
        if (r.bottom > Math.min(sr.bottom, vh) + 1 || r.right > sr.right + 1) issues.push(`sidebar: ${el.id || el.textContent.trim().slice(0, 18) || el.tagName} terpotong (bawah ${Math.round(r.bottom)} > ${Math.round(Math.min(sr.bottom, vh))})`);
      });
      const tl = document.getElementById('thread-list');
      if (vis(tl) && tl.getBoundingClientRect().height < 50) issues.push(`daftar sesi terlalu pendek ${Math.round(tl.getBoundingClientRect().height)}px`);
    }
    // Chat column vertically: messages area must stay usable above the composer.
    if (vis(sc) && sc.getBoundingClientRect().height < 120) issues.push(`area pesan terlalu pendek ${Math.round(sc.getBoundingClientRect().height)}px`);
    const open = ['hub-drawer', 'params-drawer', 'artifact-drawer', 'browser-drawer'].filter((id) => vis(document.getElementById(id)));
    return { vw, chatW: Math.round(mr.width), open, sidebar: !document.body.classList.contains('sidebar-collapsed'), issues };
  });

  const isOpen = (id) => win.evaluate((i) => { const d = document.getElementById(i); return !!d && !d.classList.contains('hidden') && d.getBoundingClientRect().width > 0; }, id);
  const BTN = { 'hub-drawer': '#toggle-hub-btn', 'params-drawer': '#toggle-params-btn', 'artifact-drawer': '#toggle-artifact-btn', 'browser-drawer': '#toggle-browser-btn' };
  const setPanel = async (id, want) => { if ((await isOpen(id)) !== want) { await win.click(BTN[id]).catch(() => {}); await win.waitForTimeout(250); } };
  const setSidebar = async (want) => { const cur = await win.evaluate(() => !document.body.classList.contains('sidebar-collapsed')); if (cur !== want) { await win.keyboard.press('Control+b'); await win.waitForTimeout(250); } };


  // Window sizes: a size that fits this monitor resizes the REAL window (what you see is what is measured);
  // only monitors larger than this one are emulated through CDP, and the emulation is lifted right after.
  const cdp = await win.context().newCDPSession(win);
  let emulated = false;
  const setSize = async (w, h) => {
    const r = await app.evaluate(({ BrowserWindow, screen }, [cw, ch]) => {
      const bw = BrowserWindow.getAllWindows().sort((a, b) => b.getBounds().width - a.getBounds().width)[0];
      const wa = screen.getDisplayMatching(bw.getBounds()).workArea;
      if (cw > wa.width || ch > wa.height - 40) return { fits: false, wa };
      if (bw.isMaximized()) bw.unmaximize();
      bw.setMinimumSize(Math.min(cw, 640), Math.min(ch, 400));
      bw.setContentSize(cw, ch);
      return { fits: true, wa };
    }, [w, h]);
    if (r.fits) {
      if (emulated) { await cdp.send('Emulation.clearDeviceMetricsOverride'); emulated = false; }
    } else {
      await cdp.send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 0, mobile: false });
      emulated = true;
    }
    await win.waitForTimeout(300);
    return r.fits;
  };
  const log = [];
  const rec = async (label) => { const m = await measure(); log.push({ label, ...m }); if (m.issues.length) console.log(`✕ ${label} — chat ${m.chatW}px · ${m.issues.join(' · ')}`); else console.log(`✓ ${label} — chat ${m.chatW}px · panel: ${m.open.join(',') || '-'}`); return m; };

  await setSize(1440, 900);
  await win.waitForTimeout(400);
  const base = await rec('awal 1440x900');
  const sizes = [[1920, 1080], [1440, 900], [1366, 768], [1280, 720], [1280, 600], [1100, 700], [1440, 560], [1024, 520], [960, 640]];
  const panels = ['hub-drawer', 'params-drawer', 'artifact-drawer', 'browser-drawer'];
  for (const [w, h] of sizes) {
    await setSize(w, h);
    await win.waitForTimeout(250);
    for (const sb of [true, false]) {
      await setSidebar(sb);
      // single panels, pairs and all at once
      const combos = [[], ...panels.map((p) => [p]), ['params-drawer', 'artifact-drawer'], ['hub-drawer', 'browser-drawer'], ['artifact-drawer', 'browser-drawer'], panels];
      for (const combo of combos) {
        for (const p of panels) await setPanel(p, combo.includes(p));
        await rec(`${w}x${h} sidebar=${sb ? 'on' : 'off'} [${combo.map((c) => c.replace('-drawer', '')).join('+') || 'tanpa panel'}]`);
      }
    }
  }
  // Drag a drawer very wide, expand it, then shrink the window: must stay usable.
  await setSize(1440, 900);
  await setSidebar(true);
  for (const p of panels) await setPanel(p, p === 'artifact-drawer');
  const h = await win.$('#artifact-drawer .drawer-resize-handle');
  if (h) {
    const b = await h.boundingBox();
    await win.mouse.move(b.x + 2, b.y + 200); await win.mouse.down(); await win.mouse.move(20, b.y + 200, { steps: 8 }); await win.mouse.up();
    await rec('artifact diseret maksimal ke kiri');
    await win.click('#expand-artifact-btn').catch(() => {}); await win.waitForTimeout(200);
    await rec('artifact expand');
    await setSize(1024, 700); await win.waitForTimeout(300);
    await rec('artifact lebar lalu jendela dikecilkan ke 1024');
    await setPanel('params-drawer', true);
    await rec('artifact lebar + params dibuka di 1024');
    await win.click('#expand-artifact-btn').catch(() => {}); await win.waitForTimeout(200);
  }
  // Back to the start: everything must look exactly as before.
  for (const p of panels) await setPanel(p, false);
  await setSidebar(true);
  await setSize(1440, 900);
  await win.waitForTimeout(400);
  const end = await rec('kembali normal 1440x900');
  if (end.chatW !== base.chatW) { end.issues.push(`tidak kembali normal: chat ${end.chatW}px (awal ${base.chatW}px)`); console.log('✕ ' + end.issues.slice(-1)[0]); }
  // Reopen the artifact drawer at the start size: width must be sane again.
  await setPanel('artifact-drawer', true);
  const re = await rec('artifact dibuka lagi di 1440x900');
  if (emulated) await cdp.send('Emulation.clearDeviceMetricsOverride');
  await win.screenshot({ path: path.join(root, 'tests', 'artifacts', 'layout-stress-end.png') });
  await tellOutside(app);
  await app.close();
  try { fs.rmSync(userData, { recursive: true, force: true }); } catch (_) {}
  const bad = log.filter((x) => x.issues.length);
  console.log(`\nLAYOUT STRESS: ${log.length - bad.length}/${log.length} kondisi rapi${bad.length ? ` · ${bad.length} bermasalah` : ''}`);
  process.exit(bad.length ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
