/**
 * The last look at a reply (renderer/desktop/agent/follow-up.js), on both engines, with a server that answers exactly
 * what each case needs: a broken page that gets repaired, a model that only says "sudah dicatat", and replies that must
 * not cost an extra request.
 *   node tests/ui/follow-up.test.js [--packaged]
 */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { launch } = require('./lib');
let bad = 0;
const check = (name, ok, extra) => { if (!ok) bad++; console.log(`${ok ? 'OK   ' : 'GAGAL'} ${name}${extra ? '  ' + String(extra).replace(/\s+/g, ' ').slice(0, 400) : ''}`); };
const F = '```';
const page = (js) => `${F}html\n<!doctype html><html><head><title>Uji</title></head><body><h1 id="t">Halo</h1><script>${js}</script></body></html>\n${F}`;

(async () => {
  let script = []; let asked = []; let streams = [];
  const server = http.createServer((q, r) => {
    let b = ''; q.on('data', (d) => { b += d; }); q.on('end', () => {
      if (q.method !== 'POST') { r.setHeader('content-type', 'application/json'); return r.end('{"data":[{"id":"uji"}]}'); }
      const j = JSON.parse(b); asked.push(j.messages);
      streams.push(j.stream);
      const text = script.length > 1 ? script.shift() : script[0];
      if (text === 'CF' && !j.stream) { r.setHeader('content-type', 'application/json'); return r.end(JSON.stringify({ model: '@cf/x', choices: [{ message: { content: 'alamat 127.0.0.1' } }] })); }
      r.setHeader('content-type', 'text/event-stream');
      if (text === 'MACET') { r.write('data: ' + JSON.stringify({ choices: [{ delta: { content: 'sepa' } }] }) + '\n\n'); return undefined; }
      if (text === 'CF') { r.write('data: ' + JSON.stringify({ model: '@cf/x', choices: [{ delta: { content: 'alamat 127..1' } }] }) + '\n\n'); return r.end('data: [DONE]\n\n'); }
      for (const c of text.match(/[\s\S]{1,40}/g)) r.write('data: ' + JSON.stringify({ choices: [{ delta: { content: c } }] }) + '\n\n');
      r.end('data: [DONE]\n\n');
    });
  });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pz-fu-'));
  try {
    for (const engine of ['Python', 'JavaScript']) {
      const ctx = await launch(engine === 'JavaScript' ? { env: { PILUZERO_CORE: 'off' } } : {});
      const { win, ev } = ctx;
      await ev((u) => { Object.assign(state.config, { provider: 'custom', endpointUrl: u, apiKey: 'x', activeModel: 'uji', streaming: true }); state.execMode = 'turbo'; safeSave(state); pzSyncDesktopPolicy(); }, `http://127.0.0.1:${server.address().port}/v1`);
      const ask = async (text, replies) => {
        script = replies.slice(); asked = [];
        await ev(() => document.getElementById('new-chat-btn').click());
        const t0 = Date.now();
        await win.fill('#prompt-input', text); await win.keyboard.press('Enter');
        await win.waitForFunction(() => getActiveThread().messages.length >= 2 && !isStreaming, null, { timeout: 90000, polling: 100 });
        const ms = Date.now() - t0;
        const s = await ev(() => window.pzArtifacts.settled(12000).catch(() => null));
        const m = await ev(() => { const x = getActiveThread().messages.slice(-1)[0]; return { text: x.content, tools: (x.tools || []).map((t) => t.tool + ':' + ((t.input && t.input.action) || '') + ':' + (t.output && t.output.ok !== false)), run: x.pzRun, why: x.reasoning || '' }; });
        return { ...m, s, n: asked.length, ms, last: asked.length ? asked[asked.length - 1].slice(-1)[0].content : '' };
      };
      const T = (n) => `${engine}: ${n}`;
      let r = await ask('apa ibu kota Jawa Barat?', ['Bandung.']);
      const used = await ctx.engine();
      check(T('mesin yang benar-benar menjawab'), used.last === engine.toLowerCase() && !used[engine === 'Python' ? 'javascript' : 'python'], JSON.stringify(used));
      check(T('pertanyaan biasa: satu permintaan, tanpa tambahan'), r.n === 1 && r.text === 'Bandung.', `${r.n} permintaan, ${r.ms} ms`);
      r = await ask('bagi ke 2 sub-agen: kelebihan dan kekurangan trafo kering', ['<pz_studio action="delegate" agent="Penulis Kelebihan,Penulis Kekurangan">tulis kelebihan\ntulis kekurangan</pz_studio>', 'hasil a', 'hasil b', 'Sudah digabung.']);
      const roles = asked.slice(1, 3).map((m) => (/Peran sub-agent: ([^(]+) \(/.exec(m[0].content) || [])[1]).sort().join();
      check(T('nama sub-agen karangan model dipakai sebagai peran'), r.text === 'Sudah digabung.' && r.tools.some((t) => t === 'studio_action:delegate:true') && roles === 'Penulis Kekurangan,Penulis Kelebihan', `${roles} · ${r.tools.join()} · ${r.text}`);
      const here = `http://127.0.0.1:${server.address().port}/v1/models`;
      r = await ask(`buka ${here} di browser bawaan, apa isinya?`, ['Browser bawaan tidak mengembalikan isi halaman.', `<pz_studio action="browser_open" url="${here}"/>`, 'Isinya daftar model: uji.']);
      check(T('kegagalan browser yang dikarang: browser benar-benar dibuka'), r.text === 'Isinya daftar model: uji.' && r.tools.some((t) => t === 'studio_action:browser_open:true'), `${r.tools.join()} · ${r.text}`);
      r = await ask(`buka ${here} di browser bawaan, cari kopi lewat formulirnya`, [`<pz_studio action="browser_open" url="${here}"/>`, '>tagger?', '<pz_studio action="browser_click" ref="1"/>', 'Formulirnya tidak ada di halaman itu.']);
      check(T('formulir tidak disentuh: diminta benar-benar mengisinya'), asked.some((m) => /bagian formulir di halaman itu belum benar-benar dikerjakan/.test(String(m[m.length - 1].content))) && !/tagger/.test(r.text), `${r.tools.join()} · ${r.text}`);
      r = await ask('cari kopi robusta', ['Menunggu hasil pencarian dari formulir.', 'Kodenya 2DVU8F.']);
      check(T('"menunggu hasil" bukan jawaban akhir'), r.n === 2 && r.text === 'Kodenya 2DVU8F.', `${r.n} permintaan · ${r.text}`);
      if (engine === 'JavaScript') {
        await ev(() => { window.pzStreamIdleMs = 700; });
        r = await ask('halo', ['MACET', 'Halo juga.']);
        check(T('jawaban yang berhenti di tengah: dikirim ulang'), r.n === 2 && r.text === 'Halo juga.', `${r.n} permintaan, ${r.ms} ms · ${r.text}`);
        await ev(() => { window.pzStreamIdleMs = 0; });
      }
      streams = []; r = await ask('alamat lokal?', ['CF', 'Alamatnya 127.0.0.1']);
      check(T('combo yang berputar melewati Cloudflare: dijawab anggota berikutnya, tetap streaming'), r.text === 'Alamatnya 127.0.0.1' && streams.join() === 'true,true', `${streams.join()} · ${r.text}`);
      streams = []; r = await ask('alamat lokal?', ['CF']);
      check(T('selalu Cloudflare: jawaban utuh tanpa streaming'), r.text === 'alamat 127.0.0.1' && streams.join() === 'true,true,false', `${streams.join()} · ${r.text}`);
      r = await ask('tunjukkan halaman halo', ['Ini dia:\n' + page('document.getElementById("t").textContent="Halo dunia"')]);
      check(T('halaman yang benar: diuji diam-diam, tanpa permintaan tambahan'), r.n === 1 && r.s.phase === 'shown' && !r.s.errors.length && !/Catatan/.test(r.text), `${r.n} permintaan, ${r.ms} ms`);
      r = await ask('tunjukkan halaman halo', ['Ini dia:\n' + page('tidakAda.mulai()'), 'Sudah benar sekarang:\n' + page('document.getElementById("t").textContent="Beres"')]);
      check(T('halaman rusak di jawaban: model menerima error asli dan memperbaiki'), r.n === 2 && /tidakAda is not defined/.test(r.last) && /Beres/.test(r.text) && !/tidakAda/.test(r.text) && r.s.phase === 'shown' && !r.s.errors.length, `${r.n} permintaan · ${r.s.phase} · ${r.s.visible}`);
      r = await ask('tunjukkan halaman halo', [page('tidakAda.mulai()')]);
      check(T('tetap rusak: berhenti setelah 2 perbaikan dan mengaku'), r.n === 3 && /Catatan PILUSZERO: "Uji" sudah diuji 3 kali dan masih bermasalah: ReferenceError/.test(r.text), `${r.n} permintaan · ${r.text.slice(-200)}`);
      r = await ask('tunjukkan halaman halo', ['Ini:\n' + page('tidakAda.mulai()'), 'Sudah kuperbaiki ya.']);
      check(T('perbaikan tanpa kode tidak menghapus halaman yang ada'), r.n === 2 && /tidakAda/.test(r.text) && /masih bermasalah/.test(r.text), r.text.slice(-160));

      const d = path.join(dir, engine); const html = path.join(d, 'index.html'); const js = path.join(d, 'game.js');
      r = await ask(`buat halaman di ${html}`, [
        `<pz_write path="${html}"><!doctype html><title>Permainan</title><h1>Main</h1><script src="game.js"></script></pz_write>\n<pz_write path="${js}">const skor = 0; skor++; document.body.append("jalan");</pz_write>`,
        'Selesai, halamannya sudah dibuat.',
        `<pz_edit path="${js}">\n<<<<<<< SEARCH\nconst skor\n=======\nlet skor\n>>>>>>> REPLACE\n</pz_edit>`,
        'Sudah kuperbaiki dan kini jalan.']);
      check(T('halaman di file: diuji sendiri, error dikirim, file diperbaiki, diuji lagi'), r.n === 4 && /Assignment to constant variable/.test(JSON.stringify(asked[2])) && fs.readFileSync(js, 'utf8').startsWith('let skor') && r.s.phase === 'shown' && !r.s.errors.length && r.tools.filter((t) => /artifact/.test(t)).join() === 'studio_action:artifact:false,studio_action:artifact:true', `${r.n} permintaan · ${r.tools.join(' > ')} · ${r.s.visible}`);
      const undo = await ev((id) => window.piluzeroDesktop.agentUndo ? window.piluzeroDesktop.agentUndo(id) : null, r.run).catch((e) => e.message);
      check(T('satu checkpoint: batalkan menghapus semua perubahan balasan itu'), !fs.existsSync(html) && !fs.existsSync(js), JSON.stringify(undo));

      // Seen with the real best-fast combo: only index.html was written, "all three files are done" was claimed, and the next
      // model changed the address instead of writing the missing file.
      const h2 = path.join(d, 'dua.html'); const j2 = path.join(d, 'dua.js');
      r = await ask(`buat halaman di ${h2}`, [`<pz_write path="${h2}"><!doctype html><title>Dua</title><h1>Dua</h1><script src="dua.js"></script></pz_write>`, 'Selesai, HTML dan JS sudah dibuat.',
        `<pz_write path="${j2}">document.body.append("jalan");</pz_write>`, 'Sekarang dua.js sudah ada.']);
      check(T('file yang belum ditulis disebut "belum ada", lalu dibuat'), r.n === 4 && /file \\*"dua\.js\\*" belum ada di folder halaman/.test(JSON.stringify(asked[2])) && /tulis dulu secara lengkap dengan pz_write/.test(JSON.stringify(asked[2])) && fs.existsSync(j2) && r.s.phase === 'shown' && !r.s.errors.length && !/Catatan/.test(r.text), `${r.n} permintaan · ${r.text}`);
      const h3 = path.join(d, 'tiga.html');
      r = await ask(`buat halaman di ${h3}`, [`<pz_write path="${h3}"><!doctype html><title>Tiga</title><h1>Tiga</h1><script src="tiga.js"></script></pz_write>`, 'Selesai.', 'Pemeriksaan belum dapat dilakukan karena hasil alat belum tersedia.', 'Halaman itu mestinya sudah benar.']);
      check(T('perbaikan yang tidak mengubah file: diuji lagi dan diakui masih rusak'), /Catatan PILUSZERO: "Tiga" sudah diuji 3 kali dan masih bermasalah: .*tiga\.js/.test(r.text), `${r.n} permintaan · ${r.text}`);

      await ev(() => { state.tasks = []; });
      r = await ask('catat di papan tugasku: beli kopi', ['Siap bro, sudah kucatat.', '<pz_studio action="task_add">beli kopi</pz_studio>', 'Beli kopi sudah ada di papan tugasmu.']);
      let tasks = await ev(() => state.tasks.map((t) => t.text).join());
      check(T('"sudah kucatat" tanpa alat: diminta mengerjakan, tugas benar-benar masuk'), r.n === 3 && tasks === 'beli kopi' && /sudah ada di papan/.test(r.text) && !/Catatan/.test(r.text), `${r.n} permintaan · ${tasks} · ${r.text}`);
      await ev(() => { state.tasks = []; });
      r = await ask('catat di papan tugasku: beli kopi', ['Siap bro, sudah kucatat.']);
      check(T('model tetap bandel: jawabannya diberi catatan jujur'), r.n === 2 && /tidak ada aksi papan tugas yang benar-benar dijalankan/.test(r.text), r.text);
      r = await ask('buatkan daftar tugas contoh untuk anak SD', ['1. Menyapu', 'PZ_TIDAK_DIMINTA']);
      check(T('bukan permintaan ke studio: jawaban pertama dipertahankan'), r.text === '1. Menyapu' && r.n <= 2, `${r.n} permintaan · ${r.text}`);
      const errs = ctx.errors.filter((e) => !/tidakAda|constant variable|pzart:|status of 404/.test(e));
      check(T('tidak ada error di studio'), !errs.length, errs.slice(0, 3).join(' | '));
      await ctx.close();
    }
  } catch (e) { bad++; console.log('GAGAL (berhenti)', e.stack); } finally { server.close(); fs.rmSync(dir, { recursive: true, force: true }); }
  console.log(bad ? `\n${bad} gagal` : '\nSemua lolos');
  process.exit(bad ? 1 : 0);
})();
