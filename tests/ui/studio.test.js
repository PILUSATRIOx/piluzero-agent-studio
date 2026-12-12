/**
 * The agent's studio tool (<pz_studio>), the one memory, documents, the saved state and the markdown of replies, in the
 * real app. Nothing here needs a model; tests/ui/studio-ai.test.js lets a real one use the tool.
 *   node tests/ui/studio.test.js [--packaged]
 */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const zlib = require('zlib');
const { launch } = require('./lib');
let bad = 0;
const check = (name, ok, extra) => { if (!ok) bad++; console.log(`${ok ? 'OK   ' : 'GAGAL'} ${name}${extra ? '  ' + String(extra).slice(0, 420) : ''}`); };

/** A zip with deflated entries, as Word and Excel write them. */
function zip(files) {
  const parts = []; const dir = []; let at = 0;
  for (const [name, text] of Object.entries(files)) {
    const n = Buffer.from(name); const raw = Buffer.from(text); const data = zlib.deflateRawSync(raw);
    const h = Buffer.alloc(30); h.writeUInt32LE(0x04034b50, 0); h.writeUInt16LE(20, 4); h.writeUInt16LE(8, 8); h.writeUInt32LE(zlib.crc32(raw), 14); h.writeUInt32LE(data.length, 18); h.writeUInt32LE(raw.length, 22); h.writeUInt16LE(n.length, 26);
    const c = Buffer.alloc(46); c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(20, 4); c.writeUInt16LE(20, 6); c.writeUInt16LE(8, 10); c.writeUInt32LE(zlib.crc32(raw), 16); c.writeUInt32LE(data.length, 20); c.writeUInt32LE(raw.length, 24); c.writeUInt16LE(n.length, 28); c.writeUInt32LE(at, 42);
    parts.push(h, n, data); dir.push(c, n); at += 30 + n.length + data.length;
  }
  const d = Buffer.concat(dir); const e = Buffer.alloc(22); e.writeUInt32LE(0x06054b50, 0); e.writeUInt16LE(Object.keys(files).length, 8); e.writeUInt16LE(Object.keys(files).length, 10); e.writeUInt32LE(d.length, 12); e.writeUInt32LE(at, 16);
  return Buffer.concat([...parts, d, e]);
}

(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pz-studio-'));
  const P = (n) => path.join(dir, n);
  const server = http.createServer((q, r) => {
    const u = new URL(q.url, 'http://x');
    r.setHeader('content-type', 'text/html; charset=utf-8');
    if (u.pathname === '/hasil') return r.end(`<title>Hasil</title><h1>Hasil untuk ${u.searchParams.get('q')}</h1><p>Kota: ${u.searchParams.get('kota')}</p>`);
    r.end(`<title>Toko Uji</title><h1>Toko Kopi Gayo</h1><p>Harga 45.000 rupiah.</p>
      <form action="/hasil"><label>Cari <input name="q" placeholder="cari kopi"></label><select name="kota" aria-label="Kota"><option>Medan</option><option>Takengon</option></select>
      <input type="password" placeholder="sandi"><button>Cari sekarang</button></form>
      <button onclick="document.getElementById('o').textContent='dihitung '+(++window.n||(window.n=1))">Hitung</button><p id=o></p><div style="display:none"><button>Tersembunyi</button></div>`);
  });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  const site = `http://127.0.0.1:${server.address().port}`;
  let ctx = await launch();
  let { win, ev } = ctx;
  const run = (attrs, body) => ev(([a, b]) => window.pzAgentTools.execCall({ kind: 'studio', attrs: a, body: b || '' }, {}), [attrs, body]);
  const mode = (m) => ev((x) => { setExecMode(x); }, m).catch(() => ev((x) => { state.execMode = x; }, m));
  try {
    console.log('mode:', await ev(() => [typeof setExecMode, state.execMode]));
    // ---------------------------------------------------------------- artifact
    fs.writeFileSync(P('index.html'), '<!doctype html><title>Uji</title><link rel=stylesheet href=gaya.css><h1>Papan skor</h1><script src=app.js></script>');
    fs.writeFileSync(P('gaya.css'), 'body{background:#123456;color:#fff}');
    fs.writeFileSync(P('app.js'), 'document.title="x"; tidakAda();');
    let r = await run({ action: 'artifact', path: P('index.html') });
    check('artifact: AI menerima error asli halaman', r.card.output.ok === false && /tidakAda is not defined/.test(r.model) && /app\.js/.test(r.model), r.model);
    fs.writeFileSync(P('app.js'), 'document.body.append(" skor 10"); console.log("siap");');
    r = await run({ action: 'artifact', path: P('index.html') });
    check('artifact: setelah diperbaiki tampil, teks dan konsol dilaporkan', r.card.output.ok && /TAMPIL, 0 error/.test(r.model) && /Papan skor/.test(r.model) && /siap/.test(r.model), r.model);
    r = await run({ action: 'artifact', title: 'Tombol' }, 'export default function App(){ return <button className="p-4 bg-red-500">Halo React</button> }');
    check('artifact: kode langsung di dalam tag', r.card.output.ok && /\(tsx\)/.test(r.model) && /Halo React/.test(r.model) && !/export default/.test(r.model), r.model);
    const pr = await ev(async () => [await window.pzArtifacts.probe({ lang: 'html', title: 'a', code: '<h1>halo</h1>' }), await window.pzArtifacts.probe({ lang: 'html', title: 'b', code: '<div id=a></div><script>a.foo.bar()</script>' })]);
    check('probe: halaman diuji tanpa ditampilkan', pr[0].phase === 'shown' && !pr[0].errors.length && pr[1].phase === 'blank' && /foo|undefined/.test(pr[1].errors[0] || ''), JSON.stringify(pr));

    // ---------------------------------------------------------------- browser
    r = await run({ action: 'browser_open', url: site });
    const num = (name) => (new RegExp('^(\\d+)\\. [^\\n]*"' + name, 'm').exec(r.model) || [])[1];
    check('browser_open: isi dan elemen halaman asli', /Toko Kopi Gayo/.test(r.model) && /45\.000/.test(r.model) && !!num('Cari') && !/Tersembunyi/.test(r.model), r.model);
    const refs = { q: num('Cari"') || num('Cari'), kota: num('Kota'), sandi: num('sandi'), go: num('Cari sekarang'), hitung: num('Hitung') };
    await ev(() => { state.execMode = 'auto'; });
    let p = run({ action: 'browser_click', ref: refs.hitung });
    await win.waitForFunction(() => window.pzApproval.pending() > 0, null, { timeout: 8000 });
    const card = await ev(() => document.getElementById('pz-approval-dock').innerText.replace(/\s+/g, ' '));
    check('browser_click di mode Auto minta izin dulu', /Hitung/.test(card) && /127\.0\.0\.1/.test(card), card);
    await ev(() => window.pzApproval.decide('deny'));
    r = await p;
    check('ditolak: tidak diklik', /DITOLAK/.test(r.model) && r.card.output.denied === true, r.model);
    r = await run({ action: 'browser_read' });
    check('halaman tidak berubah setelah ditolak', !/dihitung/.test(r.model));
    p = run({ action: 'browser_click', ref: refs.hitung });
    await win.waitForFunction(() => window.pzApproval.pending() > 0, null, { timeout: 8000 });
    await ev(() => window.pzApproval.decide('allow'));
    r = await p;
    check('diizinkan: klik benar-benar terjadi', /dihitung/.test(r.model), r.model.slice(0, 300));
    await ev(() => { state.execMode = 'turbo'; });
    r = await run({ action: 'browser_type', ref: refs.sandi }, 'rahasia');
    check('kolom kata sandi ditolak', r.card.output.ok === false && /diisi pengguna sendiri|harus diisi pengguna/.test(r.model), r.model);
    r = await run({ action: 'browser_type', ref: refs.kota }, 'Takengon');
    check('pilihan dropdown', /= Takengon/.test(r.model), r.model.slice(-400));
    r = await run({ action: 'browser_type', ref: refs.q, enter: 'true' }, 'robusta "manis" & <kuat>');
    check('mengetik + Enter mengirim formulir', /Hasil untuk robusta "manis" &/.test(r.model) && /Kota: Takengon/.test(r.model), r.model.slice(0, 300));
    r = await run({ action: 'browser_click', ref: '99' });
    check('nomor yang tidak ada: pesan jelas', /browser_read/.test(r.model) && r.card.output.ok === false, r.model);
    r = await run({ action: 'browser_open', url: 'http://127.0.0.1:1/' });
    check('halaman gagal dimuat dilaporkan gagal', r.card.output.ok === false && /gagal dimuat/.test(r.model), r.model);
    r = await run({ action: 'browser_open', url: 'file:///C:/Windows/win.ini' });
    check('alamat selain http ditolak', r.card.output.ok === false && /http/.test(r.model), r.model);

    // ---------------------------------------------------------------- Hub
    await ev(() => { state.tasks = []; state.crons = []; });
    r = await run({ action: 'task_add' }, '- beli kopi\n- uji trafo\n3. Beli Kopi');
    check('task_add tanpa dobel', (await ev(() => state.tasks.map((t) => t.text).join('|'))) === 'beli kopi|uji trafo', r.model);
    await run({ action: 'task_done' }, 'trafo');
    r = await run({ action: 'task_list' });
    check('task_done + task_list', /\[x\] uji trafo/.test(r.model) && /\[ \] beli kopi/.test(r.model), r.model);
    check('tugas terlihat di papan Hub', await ev(() => { switchView('chat'); openRightDrawer('hub'); document.querySelector('[data-hub-tab="tasks"]').click(); return document.getElementById('hub-drawer').innerText.includes('uji trafo'); }).catch((e) => 'x ' + e.message) === true);
    await run({ action: 'task_delete' }, '1');
    check('task_delete', (await ev(() => state.tasks.map((t) => t.text).join())) === 'uji trafo');
    r = await run({ action: 'cron_add', name: 'Laporan', expr: '0 8 * * *' }, 'Ringkas berita');
    check('cron_add: jadwal aktif dengan waktu berikutnya', /08[.:]00/.test(r.model) && await ev(() => state.crons.length === 1 && state.crons[0].enabled), r.model);
    r = await run({ action: 'cron_add', name: 'Salah', expr: '99 8 * *' }, 'x');
    check('cron salah format ditolak', r.card.output.ok === false && (await ev(() => state.crons.length)) === 1, r.model);
    await run({ action: 'cron_delete' }, 'Laporan');
    check('cron_delete', (await ev(() => state.crons.length)) === 0);
    await run({ action: 'skill_save', name: 'Gaya laporan' }, 'Tulis laporan dalam tabel.');
    r = await run({ action: 'skill_save', name: 'Gaya laporan' }, 'Tulis laporan dalam tabel dengan total di baris akhir.');
    check('skill_save memperbarui isi (dulu awalan sama dibuang)', /v2/.test(r.model) && await ev(() => state.skills.find((s) => s.name === 'Gaya laporan').body.includes('baris akhir')), r.model);
    r = await run({ action: 'agent_add', name: 'Akuntan', role: 'Keuangan' }, 'Hitung teliti.');
    check('agent_add', await ev(() => state.agents.some((a) => a.name === 'Akuntan')), r.model);
    r = await run({ action: 'open', panel: 'orchestrator' });
    check('open panel', (await ev(() => state.activeView)) === 'orchestrator', r.model);
    r = await run({ action: 'hapus_semua' });
    check('aksi tak dikenal: daftar pilihan', /Pilihan: artifact/.test(r.model) && r.card.output && r.card.output.ok === false, r.model);

    // ---------------------------------------------------------------- one memory
    const mf = (await ev(() => window.piluzeroDesktop.memRead())).path;
    console.log('file memori:', mf.replace(os.homedir(), '~'));
    await ev(() => window.pzAgentTools.execCall({ kind: 'remember', attrs: {}, body: 'Uji studio: pengguna suka kopi Gayo 7781' }, {}));
    check('memori dari AI langsung tampil di Hub', await ev(() => state.memories.some((m) => m.text.includes('7781'))));
    await ev(() => window.pzMemory.add('Uji studio: catatan hub 7782'));
    check('memori dari Hub masuk file yang dibaca CLI', fs.readFileSync(mf, 'utf8').includes('7782'));
    r = await run({ action: 'memory_delete' }, '7781');
    await ev(() => { const m = state.memories.find((x) => x.text.includes('7782')); return window.pzMemory.remove(m.id); });
    check('hapus memori: hilang dari Hub dan file', !/778[12]/.test(fs.readFileSync(mf, 'utf8')) && !(await ev(() => state.memories.some((m) => /778[12]/.test(m.text)))), r.model);
    check('tidak ada memori karangan', !(await ev(() => JSON.stringify(state.memories).includes('Archival Cotton'))));

    // ---------------------------------------------------------------- documents
    const pdf = await ctx.app.evaluate(async ({ BrowserWindow }) => {
      const w = new BrowserWindow({ show: false });
      await w.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent('<h1>Laporan Trafo 2026</h1><p>Suhu aman 85 derajat Celsius.</p><div style="page-break-before:always">Halaman dua: kode ZX-42</div>'));
      const b = await w.webContents.printToPDF({}); w.destroy(); return b.toString('base64');
    });
    fs.writeFileSync(P('laporan.pdf'), Buffer.from(pdf, 'base64'));
    const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
    fs.writeFileSync(P('surat.docx'), zip({ '[Content_Types].xml': '<Types/>', 'word/document.xml': `<?xml version="1.0"?><w:document ${W}><w:body><w:p><w:r><w:t>Surat resmi</w:t></w:r></w:p><w:p><w:r><w:t xml:space="preserve">Nomor </w:t></w:r><w:r><w:t>77/A &amp; B</w:t></w:r></w:p></w:body></w:document>` }));
    fs.writeFileSync(P('data.xlsx'), zip({ 'xl/workbook.xml': '<workbook xmlns="x"><sheets><sheet name="Penjualan"/></sheets></workbook>', 'xl/sharedStrings.xml': '<sst xmlns="x"><si><t>Kota</t></si><si><t>Medan</t></si></sst>', 'xl/worksheets/sheet1.xml': '<worksheet xmlns="x"><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="C1" t="inlineStr"><is><t>Total</t></is></c></row><row r="2"><c r="A2" t="s"><v>1</v></c><c r="C2"><v>1250</v></c></row></sheetData></worksheet>' }));
    fs.writeFileSync(P('foto.bin'), Buffer.from([1, 0, 2, 0, 255, 254, 0, 9]));
    const read = (n) => ev((x) => window.pzAgentTools.execCall({ kind: 'read', attrs: { path: x }, body: '' }, { instructions: new Set() }), P(n));
    r = await read('laporan.pdf');
    check('pz_read PDF (teks asli, 2 halaman)', /85 derajat Celsius/.test(r.model) && /ZX-42/.test(r.model) && /Halaman 2 dari 2/.test(r.model), r.model);
    r = await read('surat.docx');
    check('pz_read Word', /Nomor 77\/A & B/.test(r.model), r.model);
    r = await read('data.xlsx');
    check('pz_read Excel', /Penjualan/.test(r.model) && /Medan\t\t1250/.test(r.model), r.model);
    r = await read('foto.bin');
    check('file biner ditolak jujur', /biner/.test(r.model) && r.card.output.ok !== true, r.model);
    await ev(() => { closeAllRightDrawers(); switchView('chat'); });
    await win.setInputFiles('#file-upload-input', [P('laporan.pdf'), P('foto.bin')]);
    await win.waitForFunction(() => attachedFiles.length > 0, null, { timeout: 15000 });
    await win.waitForTimeout(600);
    const att = await ev(() => attachedFiles.map((f) => f.name + ':' + f.content.slice(0, 400)));
    check('lampiran chat: PDF jadi teks, biner ditolak', att.length === 1 && /85 derajat/.test(att[0]), JSON.stringify(att));
    await ev(() => { attachedFiles.length = 0; renderAttachments(); });
    r = await run({ action: 'vault_add', path: P('laporan.pdf') });
    const s = await run({ action: 'vault_search' }, 'berapa suhu aman trafo');
    check('Vault: PDF diindeks dan ditemukan', r.card.output.ok && /85 derajat/.test(s.model) && /laporan\.pdf/.test(s.model), s.model);

    // ---------------------------------------------------------------- markdown
    const md = await ev(() => {
      const el = document.createElement('div');
      el.innerHTML = renderMarkdown('## Judul\n\n1. satu\n   - dalam\n     ```js\n     let a = 1 < 2;\n     ```\n2. dua\n\n- [x] beres\n- [ ] belum\n\n| A | B |\n|---|--:|\n| **x** | `1` |\n\n#### Kecil\n\n---\n\n[situs](https://a.b/?x=1&y=2) [jahat](javascript:alert(1)) <img src=x onerror="window.__pwn=1"> <script>window.__pwn=2</script>\n\nbaris1<br>baris2 H<sub>2</sub>O\n\n```html\n<h1>hai</h1>\n```', 'uji');
      document.body.appendChild(el);
      const q = (x) => el.querySelectorAll(x).length;
      const out = { nested: q('ol > li > ul > li'), ol: q('ol > li'), th: q('th'), b: q('td strong'), h4: q('h4'), hr: q('hr'), check: q('.pz-check'), on: q('.pz-check.is-on'), a: [...el.querySelectorAll('a')].map((x) => x.getAttribute('href') + x.target), img: q('img'), script: q('script'), sub: q('sub'), code: [...el.querySelectorAll('[data-code-store]')].map((x) => x.textContent), prev: q('[data-preview-code]'), seen: el.innerText.includes('onerror') };
      el.remove();
      return out;
    });
    await win.waitForTimeout(200);
    check('markdown: daftar bertingkat, tabel, centang, h4, garis', md.nested === 1 && md.ol === 2 && md.th === 2 && md.b === 1 && md.h4 === 1 && md.hr === 1 && md.check === 2 && md.on === 1 && md.sub === 1, JSON.stringify(md));
    check('markdown: kode utuh dan bisa dipratinjau', md.code[0].trim() === 'let a = 1 < 2;' && md.code[1].trim() === '<h1>hai</h1>' && md.prev === 1, JSON.stringify(md.code));
    check('markdown: HTML dan link berbahaya mati', md.img === 0 && md.script === 0 && md.seen && md.a.length === 1 && !(await ev(() => window.__pwn)), JSON.stringify(md.a));

    // ---------------------------------------------------------------- saved state
    await ev(() => { getActiveThread().messages.push({ id: 'u_besar', role: 'user', content: 'gambar ' + 'z'.repeat(9e6), ts: Date.now() }); safeSave(state); });
    const errs = ctx.errors.filter((e) => !/ERR_CONNECTION_REFUSED|ERR_UNSAFE_PORT|tidakAda|net::|foo|pzart:/.test(e));
    check('tidak ada error di studio', errs.length === 0, errs.slice(0, 4).join(' || '));
    await ctx.close(true);
    const ud = ctx.userData;
    ctx = await launch({ userData: ud }); ({ win, ev } = ctx);
    const back = await ev(() => ({ big: state.threads.some((t) => t.messages.some((m) => m.id === 'u_besar' && m.content.length > 9e6)), skill: state.skills.some((s) => s.name === 'Gaya laporan'), agent: state.agents.some((a) => a.name === 'Akuntan') }));
    check('riwayat 9 juta karakter tetap ada setelah aplikasi ditutup dan dibuka', back.big && back.skill && back.agent, JSON.stringify(back));
    // A state of v1.1.4 (localStorage only) moves to the file.
    await ev(() => { state.threads = state.threads.filter((t) => !t.messages.some((m) => m.id === 'u_besar')); state.skills[0].name = 'Dari versi lama'; localStorage.setItem(STORAGE_KEY, JSON.stringify(state)); window.__pzNoSave = true; safeSave(state); });
    await win.waitForTimeout(800);
    await ev(() => localStorage.setItem(STORAGE_KEY, JSON.stringify(state)));
    await win.waitForTimeout(6000); // Chromium writes localStorage to the disk a few seconds later
    await ctx.close(true);
    for (const n of ['studio-state.json', 'studio-state.bak.json']) fs.rmSync(path.join(ud, n), { force: true });
    ctx = await launch({ userData: ud }); ({ win, ev } = ctx);
    check('data dari versi lama (localStorage) ikut pindah', await ev(() => state.skills.some((s) => s.name === 'Dari versi lama')));
    await ev(() => safeSave(state));
    await win.waitForTimeout(800);
    check('lalu tersimpan di file', fs.existsSync(path.join(ud, 'studio-state.json')) && !(await ev(() => localStorage.getItem(STORAGE_KEY))));
  } catch (e) { bad++; console.log('GAGAL (berhenti)', e.stack); } finally {
    await ctx.close();
    server.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
  console.log(bad ? `\n${bad} gagal` : '\nSemua lolos');
  process.exit(bad ? 1 : 0);
})();
