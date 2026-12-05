/**
 * Performance + visibility probe (analysis, not a pass/fail test):
 *  1. cost of renderChat() on a long thread, with and without the emoji guard observer
 *  2. a simulated 355-delta stream (like a long model reply) rendered per delta
 *  3. boot intro / requestAnimationFrame while the window is minimized (not visible)
 *   node tests/perf-probe.js [--packaged]
 */
const { _electron: electron } = require('playwright-core');
const path = require('path');
const fs = require('fs');
const os = require('os');
const root = path.resolve(__dirname, '..');
const packaged = process.argv.includes('--packaged');
const exe = packaged ? path.join(root, 'dist', 'win-unpacked', 'PILUZERO.exe') : require('electron');
const launch = async () => {
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'piluzero-perf-'));
  const app = await electron.launch({ executablePath: exe, args: packaged ? [`--user-data-dir=${userData}`] : [root, `--user-data-dir=${userData}`], env: { ...process.env, PILUZERO_E2E: '1' } });
  return { app, win: await app.firstWindow(), userData };
};
(async () => {
  // ---- 3 first: minimize right away, before the intro can finish
  {
    const { app, win, userData } = await launch();
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].minimize());
    await win.waitForTimeout(12000);
    const s = await win.evaluate(() => ({ hidden: document.hidden, vis: document.visibilityState, intro: document.getElementById('pz-intro-overlay').classList.contains('is-hidden') ? 'selesai' : 'MASIH TAMPIL', ready: typeof pzIntroState !== 'undefined' ? pzIntroState.appReady : '?', progress: typeof pzIntroState !== 'undefined' ? Math.round(pzIntroState.progress) : '?' }));
    const raf = await win.evaluate(() => new Promise((r) => { let n = 0; const t0 = performance.now(); const tick = () => { n++; if (performance.now() - t0 < 2000) requestAnimationFrame(tick); }; requestAnimationFrame(tick); setTimeout(() => r(n), 2100); }));
    const timers = await win.evaluate(() => new Promise((r) => { let n = 0; const id = setInterval(() => n++, 50); setTimeout(() => { clearInterval(id); r(n); }, 2000); }));
    console.log(`[jendela di-minimize 12 dtk] intro: ${s.intro} (appReady=${s.ready}, progress ${s.progress}%) · document.hidden=${s.hidden} · rAF dalam 2 dtk: ${raf} frame · setInterval 50ms dalam 2 dtk: ${timers}x`);
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].restore());
    await win.waitForTimeout(3000);
    console.log('[setelah di-restore 3 dtk] intro:', await win.evaluate(() => document.getElementById('pz-intro-overlay').classList.contains('is-hidden') ? 'selesai' : 'MASIH TAMPIL'));
    await app.close().catch(() => {}); try { fs.rmSync(userData, { recursive: true, force: true }); } catch (_) {}
  }
  // ---- 1 + 2
  {
    const { app, win, userData } = await launch();
    await win.waitForFunction(() => typeof state !== 'undefined' && document.getElementById('pz-intro-overlay').classList.contains('is-hidden'), null, { timeout: 40000 });
    await win.evaluate(() => {
      const t = getActiveThread();
      const big = 'Ringkasan dengan **tabel** dan kode.\n\n| a | b |\n|---|---|\n| satu | dua |\n\n```js\nconst x = ' + JSON.stringify('y'.repeat(300)) + ';\nconsole.log(x);\n```\n\n' + 'Paragraf panjang. '.repeat(40);
      for (let i = 0; i < 60; i++) {
        t.messages.push({ id: 'pu' + i, role: 'user', content: 'pertanyaan ' + i, ts: Date.now() });
        t.messages.push({ id: 'pa' + i, role: 'assistant', content: big, ts: Date.now(), model: 'm', tools: i % 3 ? [] : [{ tool: 'pc_run_command', input: { command: 'dir' }, output: { ok: true, exitCode: 0 } }, { tool: 'pc_read_file', input: { path: 'C:\\a.txt' }, output: { ok: true } }] });
      }
      renderChat();
    });
    const measure = (label) => win.evaluate(async (lbl) => {
      const N = 10; let sync = 0; let total = 0;
      for (let i = 0; i < N; i++) {
        const t0 = performance.now(); renderChat(); const t1 = performance.now();
        await Promise.resolve(); await new Promise((r) => setTimeout(r, 0)); const t2 = performance.now();
        sync += t1 - t0; total += t2 - t0;
      }
      return `${lbl}: renderChat ${Math.round(sync / N)}ms · termasuk penjaga/observer ${Math.round(total / N)}ms (rata-rata ${N}x, ${getActiveThread().messages.length} pesan, DOM ${document.getElementsByTagName('*').length})`;
    }, label);
    console.log(await measure('penjaga emoji AKTIF'));
    await win.evaluate(() => window.pzEmoji && window.pzEmoji.observer && window.pzEmoji.observer.disconnect());
    console.log(await measure('penjaga emoji MATI '));
    // simulated stream: 355 deltas of 9 chars arriving every 8 ms (fast model), renderChat() per
    // delta like the app's stream callback; then streaming ends and the final render runs.
    // Network model: deltas ARRIVE on a wall-clock schedule (every 8 ms) whether or not the UI is
    // busy; whenever the page gets control it processes everything that has arrived, calling the
    // render function once per delta (what the app's stream callback does). "old" renders every
    // delta synchronously; "new" uses the coalescing renderChat().
    const simulate = (mode) => win.evaluate(async (md) => {
      const smooth = !!window.pzStreamRender;
      const internal = renderChat === window.renderChat && (!smooth || renderChat !== window.pzStreamRender.renderNow);
      const renderFn = md === 'old' ? window.pzStreamRender.renderNow : () => renderChat();
      const t = getActiveThread();
      const m = { id: 'ps_' + md, role: 'assistant', content: '', ts: Date.now(), model: 'm' };
      t.messages.push(m);
      const total = 355; const every = 8;
      const t0 = performance.now();
      isStreaming = true;
      let done = 0; let maxBlock = 0;
      while (done < total) {
        const arrived = Math.min(total, Math.floor((performance.now() - t0) / every) + 1);
        const tb = performance.now();
        for (; done < arrived; done++) { m.content += 'xxxxxxxxx'; renderFn(); }
        maxBlock = Math.max(maxBlock, performance.now() - tb);
        await new Promise((r) => setTimeout(r, 4));
      }
      isStreaming = false; renderChat();
      const ms = Math.round(performance.now() - t0);
      const shown = document.getElementById('chat-container').textContent.includes('x'.repeat(3000));
      return { md, ms, ideal: total * every, maxBlockMs: Math.round(maxBlock), internal, shown, stats: smooth ? { ...window.pzStreamRender.stats } : null };
    }, mode);
    for (const md of ['old', 'new']) {
      const s = await simulate(md);
      console.log(`stream 355 potongan [${s.md === 'old' ? 'LAMA: render tiap potongan' : 'BARU: render digabung'}]: selesai ${s.ms}ms (jaringan ${s.ideal}ms) · UI terblokir maks ${s.maxBlockMs}ms · teks akhir lengkap: ${s.shown}${s.md === 'new' ? ` · panggilan internal lewat wrapper: ${s.internal} · ${JSON.stringify(s.stats)}` : ''}`);
    }
    await app.close().catch(() => {}); try { fs.rmSync(userData, { recursive: true, force: true }); } catch (_) {}
  }
})().catch((e) => { console.error('PROBE ERROR', e.message.split('\n')[0]); process.exit(1); });
