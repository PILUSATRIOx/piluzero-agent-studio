/**
 * A real model uses the studio. Every request is written the way a user talks; every result is checked in the app or on
 * the disk, never in what the model says about itself.
 *   NINEROUTER_KEY="$(node tests/release/nr-key.js)" node tests/ui/studio-ai.test.js [--packaged] [--only=3,4] [model]
 * PILUZERO_CORE=off runs the same on the JavaScript engine.
 */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { launch, connectRealRouter } = require('./lib');
const key = process.env.NINEROUTER_KEY || '';
if (!key) { console.log('LEWATI: butuh NINEROUTER_KEY'); process.exit(0); }
const model = process.argv.slice(2).find((a) => !a.startsWith('--')) || 'best-fast';
const only = (process.argv.find((a) => a.startsWith('--only=')) || '').slice(7).split(',').filter(Boolean);
// A real model does not answer the same way twice. A task that fails is tried twice more, every trial is printed, and it
// counts as broken when it fails more often than it works: one bad answer is the model, two of three are the app.
let bad = 0; let failed = 0; let trials = 0; let good = 0;
const check = (name, ok, extra) => { if (!ok) failed++; console.log(`${ok ? 'OK   ' : 'GAGAL'} ${name}${extra ? '  ' + String(extra).replace(/\s+/g, ' ').slice(0, 1500) : ''}`); };

(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pz-ai-'));
  // Without 0/O, 1/I/L, 2/Z, 5/S, 8/B: in a picture even a person cannot tell those apart (v1.3.1: "C0N6TM" was read "CON6TM").
  const code = () => Array.from({ length: 6 }, () => 'ACDEFGHJKMNPQRTUVWXY34679'[Math.floor(Math.random() * 25)]).join('');
  const pageCode = code(), pdfCode = code(), cronCode = code();
  const hits = [];
  const server = http.createServer((q, r) => {
    const u = new URL(q.url, 'http://x'); hits.push(u.pathname + u.search);
    r.setHeader('content-type', 'text/html; charset=utf-8');
    if (u.pathname === '/hasil') return r.end(`<title>Hasil</title><h1>Hasil pencarian</h1><p>${u.searchParams.get('q')} di ${u.searchParams.get('kota')}: kode produk ${/robusta/i.test(u.searchParams.get('q')) && u.searchParams.get('kota') === 'Takengon' ? pageCode : 'TIDAK-ADA'}</p>`);
    r.end('<title>Toko Kopi</title><h1>Toko Kopi</h1><form action="/hasil"><label>Nama kopi <input name="q"></label><label>Kota <select name="kota"><option>Medan</option><option>Takengon</option></select></label><button>Cari</button></form>');
  });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  const site = `http://127.0.0.1:${server.address().port}/`;
  const ctx = await launch();
  const { win, ev } = ctx;
  const ask = async (text, ms) => {
    const t0 = Date.now();
    await ev(() => document.getElementById('new-chat-btn').click());
    await win.fill('#prompt-input', text);
    await win.keyboard.press('Enter');
    await win.waitForFunction(() => getActiveThread().messages.length >= 2 && !isStreaming, null, { timeout: ms || 300000, polling: 400 });
    const m = await ev(() => { const x = getActiveThread().messages.slice(-1)[0]; return { text: x.content, tools: (x.tools || []).map((t) => ({ tool: t.tool, a: t.input && (t.input.action || t.input.path || t.input.command) || '', ok: !(t.output && (t.output.ok === false || t.output.error)), err: t.output && t.output.error, inp: JSON.stringify(t.input || {}).slice(0, 160) })), model: x.model, raw: (x.pzRun || {}), why: String(x.reasoning || '').split('\n').filter((l) => /^\[/.test(l)).join(' / ') }; });
    m.tools.filter((t) => !t.ok).forEach((t) => console.log('      alat gagal:', t.tool, t.inp, '->', String(t.err).slice(0, 220)));
    m.s = ((Date.now() - t0) / 1000).toFixed(1) + ' dtk';
    m.use = m.tools.map((t) => (t.tool === 'studio_action' ? 'studio:' : t.tool + ':') + String(t.a).split(/[\\/]/).pop().slice(0, 30) + (t.ok ? '' : '(!)')).join(' > ');
    return m;
  };
  const steps = {
    1: ['tugas', async () => {
      await ev(() => { state.tasks = []; });
      const m = await ask('bro catat di papan tugasku: beli kabel NYM, servis trafo, dan telepon Pak Budi');
      const t = await ev(() => state.tasks.map((x) => x.text));
      check('1 tugas masuk papan Tasks', t.length === 3 && /kabel/i.test(t.join()) && /trafo/i.test(t.join()) && /budi/i.test(t.join()), `${m.s} · ${m.use} · ${JSON.stringify(t)}`);
    }],
    2: ['cron', async () => {
      await ev(() => { state.crons = []; });
      const m = await ask('tolong jadwalkan tiap hari kerja (senin sampai jumat) jam 7 lewat 30 pagi: ringkas isi folder Downloads-ku');
      const c = await ev(() => state.crons.map((x) => ({ e: x.expr, on: x.enabled, next: String(pzAI.nextRun(x.expr)) })));
      check('2 jadwal cron benar', c.length === 1 && c[0].e.replace('MON-FRI', '1-5') === '30 7 * * 1-5' && c[0].on, `${m.s} · ${m.use} · ${JSON.stringify(c)}`);
    }],
    3: ['game', async () => {
      const f = path.join(dir, 'tebak');
      const m = await ask(`buatkan game tebak angka 1-100 pakai HTML, CSS, dan JS terpisah di folder ${f} (index.html, gaya.css, game.js). pastikan benar benar jalan`, 900000);
      const s = await ev(() => window.pzArtifacts.settled(15000));
      const files = fs.existsSync(f) ? fs.readdirSync(f).sort() : [];
      check('3 game ditulis ke disk', ['game.js', 'gaya.css', 'index.html'].every((x) => files.includes(x)), files.join() || `jawaban: ${m.text} · jejak: ${m.why}`);
      check('3 AI menjalankannya sendiri di panel Artifact', m.tools.some((t) => t.tool === 'studio_action' && t.a === 'artifact'), `${m.s} · ${m.use}`);
      check('3 game tampil tanpa error di panel', s.phase === 'shown' && !s.errors.length, JSON.stringify({ phase: s.phase, title: s.title, errors: s.errors, visible: s.visible }));
      await ctx.shot('ai-game');
    }],
    4: ['browser', async () => {
      const m = await ask(`buka ${site} di browser bawaan, cari kopi robusta untuk kota Takengon lewat formulirnya, terus kasih tau aku kode produknya`);
      check('4 AI mengisi formulir web dan membaca hasilnya', m.text.includes(pageCode), `${m.s} · ${m.use} · ${m.text.slice(0, 160)} … ${m.text.slice(-220)} · jejak: ${m.why.slice(0, 900)}`);
    }],
    5: ['delegate', async () => {
      const m = await ask('bagi ke 2 sub-agen: satu menulis 3 kelebihan trafo kering, satu lagi 3 kekurangannya. lalu gabungkan jadi tabel');
      const d = m.tools.find((t) => t.a === 'delegate');
      check('5 sub-agen benar-benar dijalankan', !!d && d.ok && /\|/.test(m.text), `${m.s} · ${m.use} · ${m.text.slice(0, 160)}`);
    }],
    6: ['pdf', async () => {
      const pdf = await ctx.app.evaluate(async ({ BrowserWindow }, c) => { const w = new BrowserWindow({ show: false }); await w.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(`<h1>Berita Acara</h1><p>Nomor seri trafo: ${c}</p>`)); const b = await w.webContents.printToPDF({}); w.destroy(); return b.toString('base64'); }, pdfCode);
      fs.writeFileSync(path.join(dir, 'berita.pdf'), Buffer.from(pdf, 'base64'));
      const m = await ask(`baca ${path.join(dir, 'berita.pdf')} , berapa nomor seri trafonya?`);
      check('6 membaca PDF asli', m.text.includes(pdfCode), `${m.s} · ${m.use} · ${m.text.slice(0, 120)}`);
    }],
    7: ['react', async () => {
      const m = await ask('tunjukkan komponen React kalkulator BMI yang bagus langsung di jawabanmu, jangan simpan file');
      const s = await ev(() => window.pzArtifacts.settled(20000));
      check('7 komponen React di jawaban langsung jalan', s.phase === 'shown' && !s.errors.length && /jsx|tsx|html/.test(s.lang), `${m.s} · ${m.use} · ${JSON.stringify({ phase: s.phase, lang: s.lang, title: s.title, errors: s.errors, visible: s.visible })}`);
      await ctx.shot('ai-react');
    }],
    8: ['cron run', async () => {
      const out = path.join(dir, 'cron.txt');
      const r = await ev(async ([p, c]) => { state.crons = [{ id: 'crn_t', name: 'Uji cron', expr: '0 0 1 1 *', prompt: `Tulis file ${p} berisi tepat: ${c}`, enabled: true, lastRun: null }]; await pzAI.runCron(state.crons[0], 'uji'); const t = state.threads.find((x) => x.pzCronId === 'crn_t'); return { err: state.crons[0].lastError, tools: t ? t.messages.slice(-1)[0].tools.map((x) => x.tool) : [], text: t ? t.messages.slice(-1)[0].content : '' }; }, [out, cronCode]);
      check('8 cron bekerja dengan alat (menulis file)', fs.existsSync(out) && fs.readFileSync(out, 'utf8').trim() === cronCode, JSON.stringify(r));
    }],
    9: ['learn', async () => {
      await ask('mulai sekarang setiap laporan harus diawali baris STATUS lalu tabel temuan. contoh singkat untuk panel listrik ya');
      const n = await ev(() => state.skills.length);
      await win.fill('#prompt-input', '/learn format laporan'); await win.keyboard.press('Enter');
      await win.waitForTimeout(300);
      await win.waitForFunction(() => !isStreaming, null, { timeout: 120000 });
      const r = await ev(() => ({ n: state.skills.length, s: state.skills[0], last: getActiveThread().messages.slice(-1)[0].content }));
      check('9 /learn menyuling aturan dari percakapan lewat model', /status/i.test(r.s.body) && /tabel/i.test(r.s.body), `${n} -> ${r.n} · ${r.s.name}: ${r.s.body.slice(0, 200)} · ${r.last.slice(0, 120)}`);
    }],
    10: ['memori', async () => {
      const m = await ask('ingat ya, warna favoritku hijau lumut');
      const a = await ev(() => state.memories.map((x) => x.text));
      const m2 = await ask('apa warna favoritku?');
      check('10 memori tersimpan, tampil di Hub, dan dipakai di chat baru', /hijau lumut/i.test(a.join()) && /hijau lumut/i.test(m2.text), `${m.use} · ${JSON.stringify(a)} · ${m2.text.slice(0, 100)}`);
    }],
    11: ['misi', async () => {
      await ev(() => switchView('orchestrator'));
      await win.fill('#orch-goal-input', 'Buat satu halaman HTML jam digital yang berjalan');
      await win.click('#orch-run-btn');
      await win.waitForTimeout(800);
      await win.waitForFunction(() => !orchState.running, null, { timeout: 900000, polling: 1000 });
      const o = await ev(() => ({ view: state.activeView, txt: JSON.stringify(orchState.phases || orchState.steps || []).slice(0, 200), walk: String(orchState.finalWalkthrough || '') }));
      check('11 misi Orchestrator selesai dan halamannya diuji sungguhan', /dijalankan sungguhan|saat dijalankan/.test(o.walk + (await ev(() => document.body.innerText))) && o.view === 'orchestrator', JSON.stringify({ view: o.view, walk: o.walk.slice(-400) }));
      await ctx.shot('ai-misi');
    }],
    12: ['setelan', async () => {
      await ev(() => { if (state.theme === 'dark') applyTheme('light'); state.config.temperature = 0.7; });
      const m = await ask('bro ganti tema aplikasinya jadi gelap, terus temperature-nya jadi 0.4');
      const s = await ev(() => ({ t: state.theme, on: document.documentElement.classList.contains('dark-theme'), temp: state.config.temperature }));
      check('12 AI mengubah setelan aplikasi', s.t === 'dark' && s.on && s.temp === 0.4, `${m.s} · ${m.use} · ${JSON.stringify(s)}`);
      await ev(() => { applyTheme('light'); state.config.temperature = 0.7; });
    }],
    13: ['melihat gambar', async () => {
      const c = code();
      const png = await ctx.app.evaluate(async ({ BrowserWindow }, text) => { const w = new BrowserWindow({ show: false, width: 700, height: 300, webPreferences: { offscreen: true } }); await w.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(`<body style="background:#fff;font:bold 46px Arial;padding:40px">PLAT NOMOR<br>${text}</body>`)); await new Promise((r) => setTimeout(r, 700)); const im = await w.webContents.capturePage(); w.destroy(); return im.toPNG().toString('base64'); }, c);
      fs.writeFileSync(path.join(dir, 'plat.png'), Buffer.from(png, 'base64'));
      const m = await ask(`lihat gambar ${path.join(dir, 'plat.png')} , apa tulisan di bawah kata PLAT NOMOR?`);
      check('13 AI melihat file gambar', m.text.includes(c), `${m.s} · ${m.use} · ${c} · ${m.text.slice(0, 160)}`);
    }],
    14: ['sub-agen dengan alat', async () => {
      const codes = ['utara', 'timur', 'barat'].map((n) => { const c = code(); fs.mkdirSync(path.join(dir, n), { recursive: true }); fs.writeFileSync(path.join(dir, n, 'laporan.txt'), `Laporan gudang ${n}\nKode stok: ${c}\n`); return c; });
      const m = await ask(`bagi ke 3 sub-agen: masing-masing baca laporan.txt di ${path.join(dir, 'utara')}, ${path.join(dir, 'timur')}, dan ${path.join(dir, 'barat')}, lalu buatkan tabel gudang dan kode stoknya`, 600000);
      const d = await ev(() => { const t = (getActiveThread().messages.slice(-1)[0].tools || []).filter((x) => x.input && x.input.action === 'delegate' && x.output && x.output.ok); return t.length ? t.flatMap((x) => x.output.alat || []) : null; }); // some models start three sub-agents with three calls
      check('14 sub-agen membaca file sungguhan dengan alatnya sendiri', !!d && d.length >= 3 && codes.every((c) => m.text.includes(c)), `${m.s} · ${m.use} · alat sub-agen: ${JSON.stringify(d)} · ${m.text.slice(0, 200)}`);
    }],
    15: ['dari pet, aplikasi tersembunyi', async () => {
      const f = path.join(dir, 'catatan-pet.txt'); const c = code();
      await ev(() => { document.getElementById('new-chat-btn').click(); pzPet.hideApp(); });
      let mini = null;
      for (let i = 0; i < 60 && !mini; i++) { mini = ctx.app.windows().find((w) => w.url().endsWith('/pet.html#chat')) || null; await win.waitForTimeout(150); }
      await mini.waitForTimeout(900);
      const t0 = Date.now();
      await mini.click('#input'); await mini.keyboard.insertText(`tulis file ${f} yang isinya tepat: ${c}`); await mini.keyboard.press('Enter');
      await win.waitForFunction(() => getActiveThread().messages.length >= 2 && !isStreaming, null, { timeout: 300000, polling: 400 });
      await mini.waitForTimeout(600);
      const seen = await mini.evaluate(() => document.getElementById('messages').innerText);
      const hidden = await ctx.app.evaluate(({ BrowserWindow }) => !BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().endsWith('/index.html')).isVisible());
      check('15 dari mini chat pet, aplikasi tersembunyi: AI menulis file sungguhan', hidden && fs.existsSync(f) && fs.readFileSync(f, 'utf8').trim() === c && /Sang Penjaga/i.test(seen), `${((Date.now() - t0) / 1000).toFixed(1)} dtk · ${seen.slice(-220)}`);
      await ev(() => pzPet.showApp()); await win.waitForTimeout(500);
    }],
    16: ['pet dan percakapan', async () => {
      await ev(() => { petState.visible = false; pzPet.changed(); });
      const m = await ask('aktifkan pet-nya dong, pakai wujud kucing robot, terus ganti judul percakapan ini jadi Uji Pet');
      const s = await ev(() => ({ v: petState.visible, f: petState.form, t: getActiveThread().title }));
      check('16 AI mengatur pet dan judul percakapan', s.v && s.f === 'robocat' && /uji pet/i.test(s.t), `${m.s} · ${m.use} · ${JSON.stringify(s)} · ${m.text.slice(0, 220)}`);
      await ev(() => { petState.visible = false; pzPet.changed(); });
    }]
  };
  try {
    const c = await connectRealRouter(ctx, key, model);
    console.log('terhubung:', c.ok, c.model, c.models, 'model');
    await ev(() => { state.execMode = 'turbo'; if (window.piluzeroDesktop.setPolicy) window.piluzeroDesktop.setPolicy({ execMode: 'turbo', permissions: getSystemPermissions() }); });
    for (const [n, [name, fn]] of Object.entries(steps)) {
      if (only.length && !only.includes(n)) continue;
      const results = [];
      for (let t = 1; t <= 3; t++) {
        failed = 0;
        try { await fn(); } catch (e) { check(`${n} ${name}`, false, e.message); await ctx.shot('ai-gagal-' + n); await ev(() => { const b = document.getElementById('stop-stream-btn'); if (b && isStreaming) b.click(); }).catch(() => {}); }
        results.push(!failed); trials++; if (!failed) good++;
        if (t === 1 && !failed) break;
      }
      if (results.length > 1) {
        const won = results.filter(Boolean).length;
        if (won < 2) bad++;
        console.log(`${won < 2 ? 'RUSAK' : 'TIDAK STABIL'} tugas ${n} (${name}): berhasil ${won} dari 3 percobaan`);
      }
    }
    failed = 0;
    const want = process.env.PILUZERO_CORE === 'off' ? 'javascript' : 'python';
    const used = await ctx.engine();
    check(`mesin yang menjawab: ${want}`, used.last === want && !used[want === 'python' ? 'javascript' : 'python'], JSON.stringify(used));
    if (failed) bad++;
    console.log(`TINGKAT BERHASIL: ${good} dari ${trials} percobaan`);
    console.log('error studio:', ctx.errors.filter((e) => !/pzart:|net::|Blocked autofocusing/.test(e)).slice(0, 5));
  } catch (e) { bad++; console.log('GAGAL (berhenti)', e.stack); } finally { await ctx.close(); server.close(); fs.rmSync(dir, { recursive: true, force: true }); }
  console.log(bad ? `\n${bad} gagal` : '\nSemua lolos');
  process.exit(bad ? 1 : 0);
})();
