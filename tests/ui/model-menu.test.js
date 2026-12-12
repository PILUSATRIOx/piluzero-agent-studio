/**
 * The model menu, used the way a person does: real mouse, real keyboard, at several window sizes.
 *   NINEROUTER_KEY="$(node tests/release/nr-key.js)" node tests/ui/model-menu.test.js [--packaged]
 * Without a key a list of 986 made-up ids stands in for the server's answer (only the list, nothing is sent).
 */
'use strict';
const { launch, connectRealRouter } = require('./lib');
const key = process.env.NINEROUTER_KEY || '';
let bad = 0;
const check = (name, ok, extra) => { if (!ok) bad++; console.log(`${ok ? 'OK   ' : 'GAGAL'} ${name}${extra ? '  ' + extra : ''}`); };

(async () => {
  const ctx = await launch();
  const { win, ev } = ctx;
  try {
    if (key) {
      const c = await connectRealRouter(ctx, key, 'best-fast');
      check('terhubung ke 9Router sungguhan', c.ok, `${c.models} model, aktif ${c.model}`);
      check('semua model server masuk daftar (dulu dibatasi 120)', c.models > 500, String(c.models));
    } else {
      await ev(() => { pzAI.mergeModels(Array.from({ length: 986 }, (_, i) => ({ id: i < 6 ? 'kombo-' + i : `prov${i % 9}/model-uji-${i}`, owned_by: i < 6 ? 'combo' : 'prov' + (i % 9) })), '9router'); state.config.provider = '9router'; state.config.activeModel = 'kombo-0'; renderModelPicker(); });
    }
    const center = (sel) => ev((s) => { const e = document.querySelector(s); if (!e) return null; const r = e.getBoundingClientRect(); const x = r.left + r.width / 2, y = r.top + r.height / 2; const h = document.elementFromPoint(x, y); return { x, y, w: r.width, h: r.height, hit: !!h && (e === h || e.contains(h)), by: h ? window.__pzName(h) : 'di luar jendela' }; }, sel);
    const isOpen = () => ev(() => document.getElementById('model-picker-menu').matches(':popover-open'));
    for (const [w, h] of [[1500, 860], [1280, 680], [1000, 640], [700, 600]]) {
      const size = (await ctx.size(w, h)).join('x');
      const b = await center('#model-picker-btn');
      check(`${size}: tombol model bisa diklik`, b.hit, b.by);
      await win.mouse.click(b.x, b.y);
      await win.waitForTimeout(250);
      check(`${size}: menu terbuka`, await isOpen());
      const r = await ctx.reach('#model-picker-menu');
      check(`${size}: semua kontrol menu terjangkau mouse`, r.total > 10 && !r.bad.length, `${r.total} kontrol ${r.bad.slice(0, 3).join(' | ')}`);
      const geo = await ev(() => { const m = document.getElementById('model-picker-menu').getBoundingClientRect(); const l = document.getElementById('model-picker-options').getBoundingClientRect(); return { top: m.top, bottom: m.bottom, left: m.left, right: m.right, list: Math.round(l.height), W: innerWidth, H: innerHeight }; });
      check(`${size}: menu utuh di dalam jendela`, geo.top >= 0 && geo.left >= 0 && geo.right <= geo.W && geo.bottom <= geo.H && geo.list >= 96, JSON.stringify(geo));
      await ctx.shot(`menu-model-${size}`);
      await win.mouse.click(b.x, b.y);
      await win.waitForTimeout(150);
      check(`${size}: klik tombol lagi menutup menu`, !(await isOpen()));
    }
    await ctx.size(1280, 680);
    const b = await center('#model-picker-btn');
    // Choose a model with the mouse.
    await win.mouse.click(b.x, b.y); await win.waitForTimeout(250);
    const before = await ev(() => state.config.activeModel);
    const row = await center('#model-picker-options [data-i="3"]');
    const want = await ev(() => document.querySelector('#model-picker-options [data-i="3"]').dataset.pickModel);
    await win.mouse.click(row.x, row.y); await win.waitForTimeout(250);
    const after = await ev(() => ({ a: state.config.activeModel, label: document.getElementById('active-model-label').textContent, saved: (pzFlushState(true), safeLoad().config.activeModel) }));
    check('klik baris memilih model, tersimpan, dan tampil di header', after.a === want && after.a !== before && after.label === want && after.saved === want, JSON.stringify(after));
    check('menu tertutup setelah memilih', !(await isOpen()));
    // Search with the keyboard.
    await win.mouse.click(b.x, b.y); await win.waitForTimeout(200);
    const term = key ? 'claude' : 'model-uji-777';
    await win.keyboard.type(term); await win.waitForTimeout(200);
    const found = await ev(() => ({ n: document.querySelectorAll('#model-picker-options [data-i]').length, count: document.getElementById('model-picker-count').textContent, first: document.querySelector('#model-picker-options [data-i="0"]') && document.querySelector('#model-picker-options [data-i="0"]').dataset.pickModel }));
    check(`cari "${term}"`, found.n > 0 && new RegExp(term, 'i').test(found.first), JSON.stringify(found));
    await win.keyboard.press('ArrowDown'); await win.keyboard.press('ArrowUp'); await win.keyboard.press('Enter'); await win.waitForTimeout(200);
    check('Enter memilih hasil pencarian', (await ev(() => state.config.activeModel)) === found.first && !(await isOpen()));
    // The whole list can be reached by scrolling.
    await win.mouse.click(b.x, b.y); await win.waitForTimeout(200);
    const l = await center('#model-picker-options');
    await win.mouse.move(l.x, l.y);
    for (let i = 0; i < 90; i++) { await win.mouse.wheel(0, 2400); if (i % 10 === 9) await win.waitForTimeout(30); }
    await win.waitForTimeout(200);
    const all = await ev(() => ({ rows: document.querySelectorAll('#model-picker-options [data-i]').length, total: state.models.length, end: (() => { const o = document.getElementById('model-picker-options'); return o.scrollTop + o.clientHeight >= o.scrollHeight - 2; })() }));
    check('roda mouse sampai model terakhir', all.rows === all.total && all.end, JSON.stringify(all));
    await win.keyboard.press('Escape'); await win.waitForTimeout(150);
    check('Esc menutup menu', !(await isOpen()));
    await win.mouse.click(b.x, b.y); await win.waitForTimeout(150); await win.mouse.click(900, 400); await win.waitForTimeout(150);
    check('klik di luar menutup menu', !(await isOpen()));
    // Toasts never cover a click.
    await ev(() => showToast('Pesan uji yang cukup panjang supaya lebar sekali di layar'));
    await win.waitForTimeout(100);
    const cover = await ctx.reach('header');
    check('toast tidak menutupi tombol header', !cover.bad.length, cover.bad.join(' | '));
    check('tidak ada error konsol', !ctx.errors.length, ctx.errors.join(' | '));
  } finally { await ctx.close(); }
  console.log(bad ? `\n${bad} GAGAL` : '\nSemua lolos');
  process.exit(bad ? 1 : 0);
})().catch((e) => { console.error('CRASH', e); process.exit(1); });
