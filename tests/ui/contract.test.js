/**
 * What belongs together stays together. Every time a feature is added, something else has to know about it; whatever is
 * forgotten fails here, in a minute, instead of one time in seven with a real model (v1.3.0: 40 new actions, none of them
 * known to the check that asks a model to really do what it only talked about).
 *   node tests/ui/contract.test.js [--packaged]
 */
'use strict';
const fs = require('fs');
const path = require('path');
const { launch, ROOT } = require('./lib');
let bad = 0;
const check = (name, ok, extra) => { if (!ok) bad++; console.log(`${ok ? 'OK   ' : 'GAGAL'} ${name}${extra ? '  ' + String(extra).slice(0, 700) : ''}`); };

// Actions that only look something up for the model itself; nothing the user asked for is left undone without them.
const LOOKUPS = ['status', 'help', 'model_list', 'chat_list', 'chat_search', 'chat_read', 'agent_list', 'skill_list', 'artifact_list', 'eval_list', 'prompt_list', 'vault_list'];
// Every other action: the way a user asks for it.
const SAY = {
  artifact: null, // pages are run by the studio itself (checkPages)
  browser_open: 'buka https://example.com dong', browser_read: 'buka situs https://example.com lalu isi formulirnya', browser_click: 'kunjungi https://example.com, isi formulirnya', browser_type: 'di halaman https://example.com isi form pencarian',
  task_list: 'apa saja tugasku sekarang? tampilkan papan tugas', task_add: 'catat di papan tugas: beli kopi', task_done: 'tandai beli kopi selesai di papan tugas', task_undo: 'tandai lagi beli kopi belum selesai di daftar tugas', task_delete: 'hapus beli kopi dari daftar tugas',
  cron_list: 'lihat jadwal otomatis yang ada', cron_add: 'jadwalkan tiap jam 7 pagi ringkas berita', cron_on: 'nyalakan jadwal otomatis ringkas berita', cron_off: 'matikan jadwal otomatis ringkas berita', cron_run: 'jalankan cron ringkas berita sekarang', cron_delete: 'hapus jadwal ringkas berita',
  delegate: 'bagi ke 3 sub-agen: riset harga kabel', agent_add: 'buatkan agen spesialis listrik', agent_use: 'pakai agen khusus listrik mulai sekarang', agent_delete: 'hapus agen spesialis listrik',
  skill_save: 'simpan ini sebagai skill', skill_on: 'aktifkan skill laporan', skill_off: 'matikan skill laporan', skill_delete: 'hapus skill laporan',
  memory_list: 'apa saja isi memorimu tentang aku?', memory_delete: 'hapus memori soal kopi',
  vault_search: 'cari harga kabel di vault', vault_add: 'masukkan C:\\data\\harga.pdf ke vault', vault_delete: 'hapus harga.pdf dari vault',
  settings: 'ganti temanya jadi gelap', model_use: 'ganti modelnya ke best-fast', look: 'lihat layarku dong, ada apa?', app: 'sembunyikan aplikasinya', pet: 'aktifkan pet-nya dong',
  say: 'bacakan jawabannya', notify: 'kirim notifikasi kalau sudah', copy: 'salin hasilnya ke clipboard',
  chat_new: 'mulai percakapan baru', chat_open: 'buka percakapan soal trafo', chat_rename: 'ganti judul percakapan ini jadi Trafo', chat_pin: 'sematkan percakapan ini', chat_delete: 'hapus percakapan soal trafo', chat_export: 'ekspor percakapan ini ke C:\\data\\a.md',
  prompt_save: 'simpan prompt ini ke prompt library', artifact_save: 'simpan artifactnya ke C:\\data\\a.html',
  compare: 'bandingkan jawaban dari model best-fast dan best-reasoning', eval_add: 'tambahkan kasus ini ke eval bench', eval_run: 'jalankan eval suite-nya', mission: 'jalankan misi: buat halaman profil toko',
  open: 'buka panel params'
};
// Sentences that look like one of them and are not a request to the studio: an extra question to the model costs the user time.
const NOT_FOR_STUDIO = [
  'apa ibu kota Jawa Barat?', 'bikin halaman web dengan tombol ganti tema', 'cari pet shop di Takengon', 'tampilkan daftar pet shop di Medan', 'model apa yang kamu pakai?', 'cek layar hp di mana ya', 'ubah nama file laporan.txt jadi a.txt',
  'tulis cerita tentang robot', 'baca C:\\data\\laporan.txt', 'gimana cara mengaktifkan pet?', 'simpan grafik ke C:\\a.png', 'buat percakapan antara dua sahabat di pasar', 'ucapkan terima kasih dalam bahasa Jepang', 'bandingkan model GPT dan Gemini',
  'lihat jadwal kereta Medan besok', 'hapus chat WhatsApp di HP', 'cek memori laptopku', 'buatkan puisi tentang jendela tua', 'buka file laporan.txt', 'jelaskan apa itu skill komunikasi', 'buat fungsi python yang mengirim notifikasi', 'bahas misi perusahaan kami', 'tolong ingat ya, aku suka kopi',
  'ringkas isi folder Downloads-ku', 'rapikan kode ini', 'apa bedanya agen asuransi dan broker?', 'sebutkan model mobil listrik terbaru', 'siapa yang menulis lagu ini?', 'terjemahkan: open the window please'];

(async () => {
  const ctx = await launch();
  try {
    const actions = await ctx.ev(() => pzStudio.actions);
    const unknown = actions.filter((a) => !(a in SAY) && !LOOKUPS.includes(a));
    check('setiap aksi pz_studio punya contoh kalimat pengguna', !unknown.length, unknown.length ? 'BELUM: ' + unknown.join(', ') + ' — tambahkan ke SAY dan ke tabel ASKS di follow-up.js' : `${actions.length} aksi`);
    const gone = [...Object.keys(SAY), ...LOOKUPS].filter((a) => !actions.includes(a));
    check('tidak ada contoh untuk aksi yang sudah tidak ada', !gone.length, gone.join(', '));
    const got = await ctx.ev((say) => Object.entries(say).filter(([, t]) => t).map(([action, t]) => {
      const card = { tool: 'studio_action', input: { action, enter: action === 'browser_type' || undefined }, output: { ok: true, sekarang: action === 'settings' ? 'dark' : undefined } };
      const F = pzAgentTools.followUp;
      const asked = F.missingActions(t, []);
      const entry = asked.find((m) => m.need.test(action));
      return { action, t, asked: asked.map((m) => m.what), found: !!entry, how: entry ? entry.how : '', after: F.missingActions(t, [card]).some((m) => m === entry), failed: F.missingActions(t, [{ ...card, output: { ok: false } }]).some((m) => m === entry) };
    }), SAY);
    const miss = got.filter((g) => !g.found);
    check('setiap kalimat itu dikenali, jadi AI yang hanya bilang "sudah" ditagih', !miss.length, miss.length ? miss.map((g) => `${g.action}: "${g.t}" -> [${g.asked}]`).join(' · ') : `${got.length} kalimat`);
    const stays = got.filter((g) => g.found && g.after);
    check('setelah aksinya benar-benar jalan, tidak ditagih lagi', !stays.length, stays.map((g) => g.action).join(', '));
    const easy = got.filter((g) => g.found && !g.failed);
    check('aksi yang gagal tidak dihitung sudah dikerjakan', !easy.length, easy.map((g) => g.action).join(', '));
    const noTag = got.filter((g) => g.found && !/<pz_studio action="/.test(g.how));
    check('setiap tagihan menyertakan contoh tag', !noTag.length, noTag.map((g) => g.action).join(', '));
    const nag = (await ctx.ev((l) => l.map((t) => [t, pzAgentTools.followUp.missingActions(t, []).map((m) => m.what)]), NOT_FOR_STUDIO)).filter(([, w]) => w.length);
    check('kalimat biasa tidak ditagih', !nag.length, nag.length ? nag.map(([t, w]) => `"${t}" -> ${w}`).join(' · ') : `${NOT_FOR_STUDIO.length} kalimat`);

    const help = await ctx.ev(() => pzStudio.run({ attrs: { action: 'help' }, body: '' }, {}).then((r) => r.model));
    const noHelp = actions.filter((a) => a !== 'help' && !new RegExp(`\\b${a}\\b`).test(help));
    check('setiap aksi ada di daftar bantuan yang dibaca model', !noHelp.length, noHelp.join(', '));
    const py = fs.readFileSync(path.join(ROOT, 'core', 'piluzero_core', 'prompt.py'), 'utf8');
    const js = fs.readFileSync(path.join(ROOT, 'renderer', 'desktop', 'agent', 'tools.js'), 'utf8');
    const only = actions.filter((a) => new RegExp(`\\b${a}\\b`).test(py) !== new RegExp(`\\b${a}\\b`).test(js));
    check('kedua mesin menyebut aksi yang sama di promptnya', !only.length, only.join(', '));
    const readme = fs.readFileSync(path.join(ROOT, 'README.md'), 'utf8');
    const said = Number((/`pz_studio`, (\d+) aksi/.exec(readme) || [])[1]);
    check('README menyebut jumlah aksi yang benar', said === actions.length, `README ${said}, sebenarnya ${actions.length}`);
    const tests = fs.readdirSync(path.join(ROOT, 'core', 'tests')).filter((f) => /^test_.*\.py$/.test(f)).reduce((n, f) => n + (fs.readFileSync(path.join(ROOT, 'core', 'tests', f), 'utf8').match(/^ {4}def test_/gm) || []).length, 0);
    const saidTests = Number((/plus (\d+) unit test Python/.exec(readme) || [])[1]);
    check('README menyebut jumlah unit test yang benar', saidTests === tests, `README ${saidTests}, sebenarnya ${tests}`);
    const listed = fs.readFileSync(path.join(ROOT, 'tests', 'ui', 'all.js'), 'utf8');
    const apart = ['studio-ai.test.js', 'webgpu.test.js', 'upgrade.test.js']; // a real model, a 250 MB download, an older release
    const lost = fs.readdirSync(__dirname).filter((f) => /\.test\.js$/.test(f) && !apart.includes(f) && !listed.includes(f));
    check('setiap tes UI ikut dijalankan oleh all.js', !lost.length, lost.join(', '));

    // The header refits itself whatever changes in it, without any click, before the user can see it.
    const hdr = await ctx.ev(async () => {
      const label = document.getElementById('active-model-label'), pill = document.getElementById('agent-state-text'), chip = document.getElementById('active-provider-chip');
      const keep = [label, pill, chip].map((e) => e && e.textContent);
      const frame = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      const L = ['Belum terhubung', 'best-fast', 'best-reasoning', 'cbai/deepseek-v4.1-flash-lite'], P = ['STANDBY', 'SANG PENJAGA // STANDBY', 'SANG PENJAGA // THINKING', 'SANG PENJAGA // MENJALANKAN ALAT'];
      const out = [];
      for (let i = 0; i < 96; i++) {
        const one = i % 3;
        label.textContent = L[i % 4]; pill.textContent = P[(i >> 2) % 4]; await frame();
        if (one !== 1) label.textContent = L[(i * 7 + 3) % 4];
        if (one !== 2) pill.textContent = P[(i * 5 + 1) % 4];
        await frame();
        const o = pzLayoutGuard.headerOverlaps();
        if (o.length) out.push(`${label.textContent} | ${pill.textContent}: ${o[0]}`);
      }
      [label, pill, chip].forEach((e, i) => { if (e) e.textContent = keep[i]; });
      await frame();
      let n = 0; const mo = new MutationObserver((r) => { n += r.length; }); mo.observe(document.querySelector('header'), { subtree: true, childList: true, characterData: true, attributes: true });
      await new Promise((r) => setTimeout(r, 2500)); mo.disconnect();
      return { out, idle: n };
    });
    const sizes = [];
    for (const [w, h] of [[1280, 700], [1100, 640], [900, 600]]) {
      await ctx.size(w, h);
      sizes.push(...await ctx.ev(async () => {
        const label = document.getElementById('active-model-label'); const keep = label.textContent; const out = [];
        for (const t of ['x', 'cbai/deepseek-v4.1-flash-lite', 'best-reasoning', 'Belum terhubung']) { label.textContent = t; await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))); const o = pzLayoutGuard.headerOverlaps(); if (o.length) out.push(`${innerWidth}px ${t}: ${o[0]}`); }
        label.textContent = keep; return out;
      }));
    }
    check('teks header berubah tanpa klik: tombol tidak pernah bertumpuk', !hdr.out.length && !sizes.length, [...hdr.out, ...sizes].slice(0, 5).join(' · ') || '96 perubahan + 3 ukuran jendela');
    check('perapian header tidak memicu dirinya sendiri', hdr.idle < 10, `${hdr.idle} perubahan dalam 2,5 detik diam`);
    // The pet needs the same time for its way on a busy computer (long pauses between steps) as on an idle one.
    const { glide } = require('../../src/pet-window');
    const trip = (gap) => { let d = 700, t = 0; while (d >= 3 && t < 60000) { d *= 1 - glide(0.032, gap); t += gap; } return t; };
    const trips = [16, 100, 400, 700].map(trip);
    check('pet secepat itu juga di PC yang sibuk', Math.max(...trips) <= trips[0] + 1400 && glide(0.032, 1e9) < 1, trips.map((t) => (t / 1000).toFixed(1) + ' dtk').join(' / '));
    check('tanpa error halaman', !ctx.errors.filter((e) => /pageerror/.test(e)).length, ctx.errors.join(' | ').slice(0, 300));
  } catch (e) { bad++; console.log('GAGAL (berhenti)', e.stack); } finally { await ctx.close(); }
  console.log(bad ? `\n${bad} gagal` : '\nSemua lolos');
  process.exit(bad ? 1 : 0);
})();
