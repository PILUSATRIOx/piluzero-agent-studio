/**
 * The faults the owner reported, done the same way on two builds: an older release and this one.
 *   node tests/ui/before-after.js "C:/Program Files/PILUZERO/PILUZERO.exe" [--packaged]
 * Only the mouse, the keyboard and the pixels of the window are used, so both builds are judged by what a person sees.
 */
'use strict';
const http = require('http');
const { launch, OUT } = require('./lib');
const old = process.argv.slice(2).find((a) => /\.exe$/i.test(a));
const F = '```';
const PAGES = ['#0a783c', '#7a1fa2', '#1f4fa2'].map((c, i) => `Ini halamannya:\n${F}html\n<!DOCTYPE html><html><head><title>Warna ${i + 1}</title><style>body{margin:0;background:${c};color:#fff}</style></head><body><h1>Halo ${i + 1}</h1></body></html>\n${F}`);
const BROKEN = [`Ini:\n${F}html\n<!DOCTYPE html><html><head><title>Rusak</title></head><body><script>tidakAda.mulai()</script></body></html>\n${F}`,
  `Sudah benar:\n${F}html\n<!DOCTYPE html><html><head><title>Rusak</title><style>body{margin:0;background:#0a783c}</style></head><body><h1>Beres</h1></body></html>\n${F}`];

async function tryBuild(label, opts) {
  let script = [];
  const server = http.createServer((q, r) => {
    let b = ''; q.on('data', (d) => { b += d; }); q.on('end', () => {
      r.setHeader('access-control-allow-origin', '*');
      if (q.method !== 'POST') { r.setHeader('content-type', 'application/json'); return r.end(JSON.stringify({ data: Array.from({ length: 40 }, (_, i) => ({ id: 'model-uji-' + (i + 1) })) })); }
      const text = script.length > 1 ? script.shift() : script[0];
      r.setHeader('content-type', 'text/event-stream');
      for (const c of text.match(/[\s\S]{1,40}/g)) r.write('data: ' + JSON.stringify({ choices: [{ delta: { content: c } }] }) + '\n\n');
      r.end('data: [DONE]\n\n');
    });
  });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  const ctx = await launch(opts);
  const { win, ev, app } = ctx;
  const out = { versi: await app.evaluate(({ app: a }) => a.getVersion()) };
  try {
    await ctx.size(1365, 700);
    // The opening animation of the older build may still cover the window: wait until the message box is really on top.
    await win.waitForFunction(() => { const e = document.getElementById('prompt-input'); if (!e) return false; const r = e.getBoundingClientRect(); const h = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return r.width > 0 && h === e; }, null, { timeout: 60000, polling: 200 });
    await win.waitForTimeout(800);
    await ev((u) => {
      Object.assign(state.config, { provider: 'custom', endpointUrl: u, apiKey: 'x', activeModel: 'model-uji-1', streaming: true });
      state.models = Array.from({ length: 40 }, (_, i) => ({ id: 'model-uji-' + (i + 1), name: 'model-uji-' + (i + 1), provider: 'custom' }));
      safeSave(state); renderModelPicker();
    }, `http://127.0.0.1:${server.address().port}/v1`);
    const box = (sel) => ev((s) => { const e = [...document.querySelectorAll(s)].find((x) => x.getBoundingClientRect().width > 0); if (!e) return null; const r = e.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2, w: r.width, h: r.height }; }, sel);

    // 1. The model menu: open it with the mouse and count the models whose middle pixel belongs to them.
    const btn = await box('#model-picker-btn, #active-model-btn, [data-model-picker], header button[onclick*="odel"]') || await ev(() => { const e = [...document.querySelectorAll('button')].find((b) => /model-uji-1\b/.test(b.innerText) && b.getBoundingClientRect().width > 0); if (!e) return null; const r = e.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; });
    if (!btn) throw new Error('tombol pilih model tidak ketemu');
    await win.mouse.click(btn.x, btn.y); await win.waitForTimeout(600);
    const menu = await ev(() => {
      const rows = [...document.querySelectorAll('button, [role=option], li')].filter((e) => /^\s*model-uji-\d+\b/.test(e.innerText) && !e.closest('select') && e.getBoundingClientRect().height > 0 && e.getBoundingClientRect().height < 90);
      const hit = rows.filter((e) => { const r = e.getBoundingClientRect(); const h = document.elementFromPoint(r.left + Math.min(40, r.width / 2), r.top + r.height / 2); return h && (h === e || e.contains(h)); });
      return { ada: rows.length, terjangkau: hit.length };
    });
    out['model terlihat dan bisa diklik saat menu dibuka'] = `${menu.terjangkau} dari ${menu.ada} di menu`;
    await ctx.shot(`${label}-menu-model`);
    await win.keyboard.press('Escape'); await win.mouse.click(700, 420); await win.waitForTimeout(300);

    // 2. Three pages in a row; the panel is closed in between. The colour is read from the picture of the window.
    const ask = async (text, replies) => {
      script = replies.slice();
      await ev(() => document.getElementById('new-chat-btn').click());
      await win.fill('#prompt-input', text); await win.keyboard.press('Enter');
      await win.waitForFunction(() => getActiveThread().messages.length >= 2 && !isStreaming, null, { timeout: 60000, polling: 100 });
    };
    const isOpen = () => ev(() => { const d = document.getElementById('artifact-drawer'); return !!d && !d.classList.contains('hidden'); });
    const sample = async () => {
      const r = await ev(() => { const f = [...document.querySelectorAll('#artifact-drawer iframe')][0]; if (!f) return null; const b = f.getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height * 0.6, iw: innerWidth }; });
      if (!r) return 'tanpa iframe';
      return app.evaluate(async ({ BrowserWindow }, q) => {
        const bw = BrowserWindow.getAllWindows().sort((a, b) => b.getBounds().width - a.getBounds().width)[0];
        const img = await bw.webContents.capturePage(); const s = img.getSize(); const buf = img.toBitmap(); const k = s.width / q.iw;
        const i = (Math.round(q.y * k) * (buf.length / 4 / s.height) + Math.round(q.x * k)) * 4; return [buf[i + 2], buf[i + 1], buf[i]].join(',');
      }, r);
    };
    const want = ['10,120,60', '122,31,162', '31,79,162'];
    const near = (a, b) => { const p = String(a).split(',').map(Number); const q = b.split(',').map(Number); return p.length === 3 && p.every((v, i) => Math.abs(v - q[i]) < 14); };
    const seen = [];
    for (let i = 0; i < 3; i++) {
      await ask('buat halaman warna ' + (i + 1), [PAGES[i]]);
      if (!(await isOpen())) await ev(() => openRightDrawer('artifact'));
      let c = ''; const t = Date.now();
      do { c = await sample(); if (near(c, want[i])) break; await win.waitForTimeout(150); } while (Date.now() - t < 5000);
      seen.push(near(c, want[i]) ? 'tampil' : c === '255,255,255' ? 'PUTIH' : `salah (${c})`);
      await ctx.shot(`${label}-artifact-${i + 1}`);
      await ev(() => closeAllRightDrawers()); await win.waitForTimeout(300);
    }
    out['3 artifact berturut-turut (panel ditutup di antaranya)'] = seen.join(', ');

    // 3. A page with a script error: what does the user end up with?
    await ask('buat halaman', BROKEN);
    if (!(await isOpen())) await ev(() => openRightDrawer('artifact'));
    let c = ''; const t = Date.now();
    do { c = await sample(); if (near(c, want[0])) break; await win.waitForTimeout(150); } while (Date.now() - t < 5000);
    await ctx.shot(`${label}-artifact-rusak`);
    out['halaman yang skripnya error'] = near(c, want[0]) ? 'diuji dan diperbaiki sendiri, tampil' : c === '255,255,255' ? 'PUTIH' : `(${c})`;
  } catch (e) { out.berhenti = String(e.message).split('\n')[0]; } finally { await ctx.close(); server.close(); }
  return out;
}
(async () => {
  const rows = {};
  if (old) rows.lama = await tryBuild('lama', { exe: old });
  rows.baru = await tryBuild('baru', {});
  console.log(JSON.stringify(rows, null, 2));
  console.log('gambar:', OUT);
})();
