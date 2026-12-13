/**
 * The companion pet outside the studio window (src/pet-window.js, renderer/desktop/pet/): it stays on the screen when the
 * studio is minimized, hidden or behind another program, can be dragged, leaves the clicks next to it to the program
 * below, and its mini chat is the real agent (tools, approval cards, stop) while the studio is hidden.
 *   node tests/ui/pet.test.js [--packaged]
 */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { spawn } = require('child_process');
const { launch, OUT, ROOT } = require('./lib');
let bad = 0;
const check = (name, ok, extra) => { if (!ok) bad++; console.log(`${ok ? 'OK   ' : 'GAGAL'} ${name}${extra ? '  ' + String(extra).replace(/\s+/g, ' ').slice(0, 420) : ''}`); };
const F = '```';

(async () => {
  let script = []; let wait = 0;
  const server = http.createServer((q, r) => {
    let b = ''; q.on('data', (d) => { b += d; }); q.on('end', () => {
      if (q.method !== 'POST') { r.setHeader('content-type', 'application/json'); return r.end('{"data":[{"id":"uji"}]}'); }
      const text = script.length > 1 ? script.shift() : script[0];
      r.setHeader('content-type', 'text/event-stream');
      setTimeout(() => { for (const c of text.match(/[\s\S]{1,40}/g)) r.write('data: ' + JSON.stringify({ choices: [{ delta: { content: c } }] }) + '\n\n'); r.end('data: [DONE]\n\n'); }, wait);
    });
  });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pz-pet-'));
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'pz-ui-'));
  let ctx = await launch({ userData });
  try {
    let { app, win, ev } = ctx;
    const until = async (what, fn, ms) => { const end = Date.now() + (ms || 6000); for (;;) { const v = await fn(); if (v) return v; if (Date.now() > end) { console.log('      (tidak terjadi dalam waktunya: ' + what + ')'); return null; } await new Promise((r) => setTimeout(r, 80)); } };
    const info = () => app.evaluate(() => global.pzPet.info());
    const windows = () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().map((w) => ({ url: w.webContents.getURL().replace('app://piluzero/', ''), vis: w.isVisible(), min: w.isMinimized(), top: w.isAlwaysOnTop(), focus: w.isFocused(), b: w.getBounds() })));
    const of = async (name) => (await windows()).find((w) => w.url === name);
    const studio = (fn) => app.evaluate(({ BrowserWindow }, f) => { const w = BrowserWindow.getAllWindows().find((x) => x.webContents.getURL().endsWith('/index.html')); return w[f](); }, fn);
    const pageOf = (name) => until('jendela ' + name, () => app.windows().find((w) => w.url().endsWith('/' + name)) || null, 10000);
    // The pointer of the test: the real one belongs to whoever sits at this computer.
    const cursor = (x, y) => app.evaluate(({ screen }, p) => { screen.getCursorScreenPoint = () => p; }, { x: Math.round(x), y: Math.round(y) });
    await cursor(5, 5);
    const connect = () => ev((u) => { Object.assign(state.config, { provider: 'custom', endpointUrl: u, apiKey: 'x', activeModel: 'uji', streaming: true }); state.execMode = 'turbo'; safeSave(state); pzSyncDesktopPolicy(); }, `http://127.0.0.1:${server.address().port}/v1`);
    await connect();

    // ---- off by default: nothing extra is ever made
    await studio('minimize'); await win.waitForTimeout(600);
    check('pet mati: minimize tidak membuat jendela apa pun', (await windows()).length === 1);
    await studio('restore'); await win.waitForTimeout(400);

    // ---- minimize
    await win.click('#toggle-pet-panel-btn'); await win.click('#pet-visibility-btn');
    await win.click('#close-pet-panel-btn'); await win.waitForTimeout(900);
    check('di dalam aplikasi: pet hanya di jendela utama', !(await info()).away && (await win.locator('#pet-actor').isVisible()));
    const spot = await app.evaluate(({ BrowserWindow }) => { const w = BrowserWindow.getAllWindows()[0]; return { c: w.getContentBounds(), z: w.webContents.getZoomFactor() }; });
    const actor = await win.locator('#pet-actor').boundingBox();
    const t0 = Date.now();
    await studio('minimize');
    const shown = await until('pet di desktop', async () => { const w = await of('pet.html'); return w && w.vis ? w : null; });
    const ms = Date.now() - t0;
    check('minimize: pet muncul di desktop, selalu di atas', !!shown && shown.top && (await of('index.html')).min, `${ms} ms · ${JSON.stringify(shown && shown.b)}`);
    const a = await info();
    const same = Math.hypot(a.pos.x - (spot.c.x + actor.x * spot.z), a.pos.y - (spot.c.y + actor.y * spot.z));
    check('pet berdiri di tempat yang sama seperti di aplikasi', same < 12, `selisih ${same.toFixed(1)} piksel`);
    check('pet tidak mengambil fokus dari program lain', shown && !shown.focus);
    const pet = await pageOf('pet.html');
    await pet.waitForTimeout(500);
    const ink = () => pet.evaluate(() => { const c = document.getElementById('canvas'); const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let n = 0, sum = 0; for (let i = 3; i < d.length; i += 4) if (d[i] > 60) { n++; sum += (i * d[i - 1]) % 9973; } return { n, sum }; });
    const i1 = await ink(); await pet.waitForTimeout(350); const i2 = await ink();
    check('pet benar-benar digambar dan bergerak', i1.n > 1500 && i1.sum !== i2.sum, `${i1.n} piksel berwarna`);
    const png = await app.evaluate(async ({ BrowserWindow }) => { const w = BrowserWindow.getAllWindows().find((x) => x.webContents.getURL().endsWith('/pet.html')); const im = await w.webContents.capturePage(); const b = im.toBitmap(); let clear = 0; for (let i = 3; i < b.length; i += 4) if (b[i] === 0) clear++; return { clear: clear / (b.length / 4), png: im.toPNG().toString('base64') }; });
    fs.writeFileSync(path.join(OUT, 'pet-desktop.png'), Buffer.from(png.png, 'base64'));
    check('di sekeliling pet transparan', png.clear > 0.6 && png.clear < 0.99, `${(png.clear * 100).toFixed(0)}% tembus pandang`);

    // ---- the mouse
    check('pointer jauh: klik diteruskan ke program di bawahnya', !(await info()).solid);
    await cursor(a.pos.x + 48, a.pos.y + 48);
    check('pointer di atas pet: pet bisa diklik', !!(await until('pet padat', async () => (await info()).solid)));
    await cursor(a.pos.x - 40, a.pos.y + 10);
    check('pointer di samping pet (masih di jendelanya): tembus lagi', !!(await until('pet tembus', async () => !(await info()).solid)));
    const size0 = (await of('pet.html')).b;
    await cursor(a.pos.x + 48, a.pos.y + 48); await until('padat', async () => (await info()).solid);
    await pet.mouse.move(116, 106); await pet.mouse.down();
    // The real mouse of this computer may lie on the path (no button held = let go, seen once); it must not reach the window.
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((x) => x.webContents.getURL().endsWith('/pet.html')).setIgnoreMouseEvents(true));
    for (let i = 1; i <= 60; i++) { await cursor(a.pos.x + 48 - i * 9, a.pos.y + 48 - i * 4); await pet.waitForTimeout(12); }
    await pet.waitForTimeout(60);
    const mid = await info();
    await pet.mouse.up(); await pet.waitForTimeout(250);
    const d = await info(); const size1 = (await of('pet.html')).b;
    check('menyeret pet memindahkannya di layar', Math.abs(d.pos.x - (a.pos.x - 540)) < 4 && Math.abs(d.pos.y - (a.pos.y - 240)) < 4, `${JSON.stringify(a.pos)} -> ${JSON.stringify(d.pos)} (saat diseret ${JSON.stringify(mid.pos)})`);
    check('ukuran jendela tetap sama setelah dipindah berkali-kali', size0.width === size1.width && size0.height === size1.height, `${size0.width}x${size0.height} -> ${size1.width}x${size1.height}`);
    check('tempatnya disimpan, mode jadi Dock', await ev((p) => petState.mode === 'dock' && Math.abs(petState.desk.x - p.x) < 2 && JSON.parse(localStorage.getItem('piluzero_pet_state')).desk.x === petState.desk.x, d.pos));
    await cursor(5, 5);

    // ---- walking
    await ev(() => { petState.mode = 'follow'; pzPet.changed(); });
    await cursor(300, 300);
    check('mode Ikuti: pet mengejar pointer di seluruh layar', !!(await until('dekat pointer', async () => { const p = (await info()).pos; return Math.hypot(p.x + 48 - 300, p.y + 48 - 300) < 150; }, 9000)), JSON.stringify((await info()).pos));
    await ev(() => { petState.mode = 'patrol'; pzPet.changed(); });
    await cursor(5, 5);
    const floor = await app.evaluate(({ screen }) => { const w = screen.getPrimaryDisplay().workArea; return w.y + w.height; });
    check('mode Patrol: pet berjalan di atas taskbar', !!(await until('di lantai', async () => Math.abs((await info()).pos.y + 96 - floor) < 8, 12000)), JSON.stringify((await info()).pos) + ' lantai ' + floor);
    await ev(() => { petState.mode = 'dock'; pzPet.changed(); }); await pet.waitForTimeout(200);

    // ---- back, and behind another program
    await studio('restore'); await until('kembali', async () => !(await info()).away);
    check('aplikasi dibuka lagi: pet pindah ke dalam aplikasi', !(await of('pet.html')).vis && (await win.locator('#pet-actor').isVisible()));
    await app.evaluate(({ BrowserWindow }) => { global.pzOther = new BrowserWindow({ width: 500, height: 400, title: 'program lain' }); global.pzOther.focus(); });
    check('program lain di depan: pet tetap terlihat di desktop', !!(await until('pet di desktop', async () => { const w = await of('pet.html'); return w.vis && (await info()).away; })));
    await app.evaluate(() => global.pzOther.destroy());
    await studio('focus'); await until('kembali', async () => !(await info()).away);
    await ev(() => { petState.desktop = true; document.getElementById('toggle-pet-panel-btn').click(); });
    await win.click('#pet-desktop-btn'); await studio('minimize'); await win.waitForTimeout(700);
    check('saklar "Tetap di Desktop" mati: pet tinggal di aplikasi', !(await info()).away && !(await of('pet.html')).vis);
    await studio('restore'); await win.waitForTimeout(400);
    await ev(() => pzPet.hideApp()); await until('tersembunyi', async () => (await info()).away && !(await of('index.html')).vis);
    const forced = (await of('pet.html')).vis;
    await ev(() => pzPet.showApp()); await until('kembali', async () => !(await info()).away);
    check('disembunyikan dengan saklar mati: pet tetap ada sebagai jalan kembali, saklarnya tidak diubah', forced && await ev(() => petState.desktop === false));
    await win.click('#pet-desktop-btn');

    // ---- really hidden, with the real agent behind the mini chat
    await win.click('#pet-action-hideweb-btn');
    await until('tersembunyi', async () => !(await of('index.html')).vis);
    const h = await info();
    const chat = await pageOf('pet.html#chat');
    await until('mini chat', async () => (await of('pet.html#chat') || {}).vis);
    check('"Sembunyikan App": jendela hilang, pet + mini chat + ikon tray tetap ada', h.away && h.tray && (await of('pet.html')).vis && (await of('pet.html#chat')).vis && !(await of('index.html')).min, JSON.stringify(h));
    const say = async (text, replies, ms) => {
      script = replies.slice();
      const n = await ev(() => getActiveThread().messages.length);
      await chat.click('#input'); await chat.keyboard.type(text); await chat.keyboard.press('Enter');
      return until('jawaban', () => ev((k) => getActiveThread().messages.length >= k + 2 && !isStreaming && getActiveThread().messages.slice(-1)[0].content, n), ms || 30000);
    };
    const file = path.join(dir, 'dari-pet.txt');
    let t = Date.now();
    let reply = await say(`tulis file ${file} berisi kata halo`, [`<pz_write path="${file}">halo</pz_write>`, `Sudah: **${path.basename(file)}** berisi halo.\n\n- satu\n- dua`]);
    check('mini chat: agen menulis file sungguhan selama aplikasi tersembunyi', fs.existsSync(file) && fs.readFileSync(file, 'utf8') === 'halo', `${Date.now() - t} ms · ${reply}`);
    await chat.waitForTimeout(500);
    const seen = await chat.evaluate(() => ({ text: document.getElementById('messages').innerText, bold: !!document.querySelector('.msg.assistant strong'), list: document.querySelectorAll('.msg.assistant li').length }));
    check('jawaban lengkap dengan markdown tampil di mini chat', /Sudah/.test(seen.text) && seen.bold && seen.list === 2 && /1 alat/i.test(seen.text), seen.text);
    const page = path.join(dir, 'hal.html');
    t = Date.now();
    reply = await say('buat halaman kecil dan uji', [`<pz_write path="${page}"><!doctype html><h1>Hai dari halaman</h1><script>document.title='x'</script></pz_write>\n<pz_studio action="artifact" path="${page}"/>`, 'Halaman sudah tampil.'], 60000);
    const art = await ev(() => getActiveThread().messages.slice(-1)[0].tools.filter((x) => x.tool === 'studio_action').map((x) => x.output.hasil).join());
    check('panel Artifact tetap bisa menguji halaman selama tersembunyi', art === 'TAMPIL', `${art} · ${Date.now() - t} ms`);

    // ---- approval on the desktop
    await ev(() => { state.execMode = 'ask'; safeSave(state); pzSyncDesktopPolicy(); });
    const f2 = path.join(dir, 'izin.txt');
    const answer = say(`tulis file ${f2} berisi kata setuju`, [`<pz_write path="${f2}">setuju</pz_write>`, 'Selesai ditulis.']);
    await until('kartu izin', () => chat.evaluate(() => !document.getElementById('ask').hidden), 15000);
    const card = await chat.evaluate(() => document.getElementById('ask').innerText);
    check('kartu izin muncul di mini chat dengan isi dan alamat file', /tulis file/i.test(card) && card.includes('setuju') && card.includes('izin.txt') && !fs.existsSync(f2), card);
    await chat.screenshot({ path: path.join(OUT, 'pet-chat-izin.png') });
    await chat.click('[data-decide=allow]');
    await answer;
    check('"Tulis" di mini chat: file ditulis', fs.existsSync(f2) && fs.readFileSync(f2, 'utf8') === 'setuju');
    const f3 = path.join(dir, 'tolak.txt');
    await chat.click('#close'); await until('chat tertutup', async () => !(await info()).chatOpen);
    script = [`<pz_write path="${f3}">x</pz_write>`, 'Tidak ditulis karena ditolak.'];
    ev((p) => { sendPrompt(`tulis file ${p} berisi x`); }, f3);
    check('izin dibutuhkan saat mini chat tertutup: chat terbuka sendiri', !!(await until('chat terbuka', async () => (await info()).chatOpen, 15000)));
    await until('kartu', () => chat.evaluate(() => !document.getElementById('ask').hidden), 8000);
    await chat.click('[data-decide=deny]');
    await until('selesai', () => ev(() => !isStreaming), 20000);
    check('"Tolak" di mini chat: tidak ada file', !fs.existsSync(f3) && /ditolak/i.test(await ev(() => getActiveThread().messages.slice(-1)[0].content)));
    await ev(() => { state.execMode = 'turbo'; safeSave(state); pzSyncDesktopPolicy(); });

    // ---- what the pet says by itself
    await chat.keyboard.press('Escape'); await until('chat tertutup', async () => !(await info()).chatOpen);
    wait = 1500; script = ['Jawaban selagi kamu pergi.'];
    ev(() => { sendPrompt('halo'); });
    const busy = await until('bekerja', () => pet.evaluate(() => (document.getElementById('dot').className === 'busy' && document.getElementById('bubble').classList.contains('on') ? document.getElementById('bubble').textContent : '')), 5000);
    check('pet menunjukkan AI sedang bekerja', !!busy, busy);
    const done = await until('selesai', () => pet.evaluate(() => (document.getElementById('dot').className === 'done' ? document.getElementById('bubble').textContent : '')), 12000);
    check('pet memberi tahu saat AI selesai', /Selesai: Jawaban selagi kamu pergi/.test(done || ''), done);
    wait = 0;
    // A click (no drag) opens the chat.
    const p = (await info()).pos; await cursor(p.x + 48, p.y + 48); await until('padat', async () => (await info()).solid);
    await pet.mouse.move(116, 106); await pet.mouse.down(); await pet.mouse.up();
    check('klik pet membuka mini chat', !!(await until('chat', async () => (await info()).chatOpen)));
    await cursor(5, 5);
    const stopped = (async () => { wait = 20000; script = ['lama']; await chat.click('#input'); await chat.keyboard.type('tugas lama'); await chat.keyboard.press('Enter'); await until('tombol stop', () => chat.evaluate(() => !document.getElementById('stop').hidden)); await chat.click('#stop'); return until('berhenti', () => ev(() => !isStreaming), 6000); })();
    check('tombol Stop di mini chat menghentikan AI', !!(await stopped)); wait = 0;
    await chat.screenshot({ path: path.join(OUT, 'pet-chat.png') });
    const cpu = await app.evaluate(async ({ app: x, BrowserWindow }) => {
      x.getAppMetrics(); await new Promise((r) => setTimeout(r, 5000));
      const names = new Map(BrowserWindow.getAllWindows().map((w) => [w.webContents.getOSProcessId(), w.webContents.getURL().split('/').pop()]));
      return x.getAppMetrics().map((m) => ({ what: names.get(m.pid) || m.type, cpu: m.cpu.percentCPUUsage }));
    });
    check('pet ringan: pemakaian CPU seluruh aplikasi saat diam di desktop', cpu.reduce((s, m) => s + m.cpu, 0) < 6, cpu.map((m) => `${m.what} ${m.cpu.toFixed(1)}%`).join(' · '));

    // ---- a pet window that breaks comes back by itself
    await app.evaluate(({ BrowserWindow }) => { BrowserWindow.getAllWindows().find((x) => x.webContents.getURL().endsWith('/pet.html')).webContents.forcefullyCrashRenderer(); });
    await win.waitForTimeout(300);
    check('jendela pet yang crash muncul lagi sendiri', !!(await until('pet baru', async () => { const w = await of('pet.html'); return w && w.vis; }, 8000)));

    // ---- ways back
    await chat.click('#open-app');
    check('"Buka Aplikasi": jendela kembali, pet masuk, tray hilang', !!(await until('kembali', async () => { const i = await info(); return (await of('index.html')).vis && !i.away && !i.tray && !i.chatOpen; })));
    await win.waitForTimeout(400);
    await ev(() => pzPet.hideApp()); await until('tersembunyi', async () => (await info()).chatOpen);
    const second = spawn(process.argv.includes('--packaged') ? path.join(ROOT, 'dist', 'win-unpacked', 'PILUZERO.exe') : require('electron'), [...(process.argv.includes('--packaged') ? [] : [ROOT]), `--user-data-dir=${userData}`], { stdio: 'ignore' });
    check('membuka PILUSZERO sekali lagi menampilkan jendela yang tersembunyi', !!(await until('kembali', async () => (await of('index.html')).vis && !(await info()).away, 15000)));
    second.kill();
    await ev(() => pzPet.hideApp()); await until('tersembunyi', async () => (await info()).chatOpen);
    await chat.click('[data-act=off]');
    check('"Matikan pet" saat tersembunyi: aplikasi muncul, tidak pernah hilang total', !!(await until('kembali', async () => (await of('index.html')).vis && !(await info()).away)) && !(await ev(() => petState.visible)));
    check('tidak ada error di jendela studio', !ctx.errors.filter((e) => !/net::|Blocked autofocusing/.test(e)).length, ctx.errors.join(' | '));

    // ---- the pet never keeps the program alive
    await ev(() => pzPet.hideApp()); await until('tersembunyi', async () => (await info()).chatOpen);
    await win.waitForTimeout(6000); // Chromium writes localStorage to disk a few seconds later
    const proc = app.process();
    const gone = new Promise((r) => { proc.once('exit', () => r(true)); setTimeout(() => r(false), 90000); });
    app.evaluate(({ app: x }) => { setTimeout(() => x.quit(), 50); }).catch(() => {});
    check('keluar (juga saat update dipasang) menutup semuanya walau mini chat terbuka', await gone);

    ctx = await launch({ userData });
    ({ app, win, ev } = ctx);
    const kept = await ev(() => ({ v: petState.visible, desk: petState.desk, d: petState.desktop }));
    check('setelah dibuka ulang: pet aktif di tempat yang diingat', kept.v && kept.d && kept.desk && Math.abs(kept.desk.x - d.pos.x) < 2, JSON.stringify(kept));
    await studio('minimize');
    check('dan muncul di sana saat di-minimize', !!(await until('di tempatnya', async () => { const i = await app.evaluate(() => global.pzPet.info()); return i.away && Math.abs(i.pos.x - kept.desk.x) < 3 && Math.abs(i.pos.y - kept.desk.y) < 3; }, 40000)));
    const proc2 = app.process();
    const gone2 = new Promise((r) => { proc2.once('exit', () => r(true)); setTimeout(() => r(false), 90000); });
    app.evaluate(({ BrowserWindow }) => { setTimeout(() => BrowserWindow.getAllWindows().find((x) => x.webContents.getURL().endsWith('/index.html')).close(), 50); }).catch(() => {});
    check('menutup jendela utama menutup pet juga', await gone2);
  } catch (e) { bad++; console.log('GAGAL (berhenti)', e.stack); await ctx.shot('pet-gagal'); } finally {
    await ctx.close(); server.close(); server.closeAllConnections();
    fs.rmSync(dir, { recursive: true, force: true });
  }
  console.log(bad ? `\n${bad} gagal` : '\nSemua lolos');
  process.exit(bad ? 1 : 0);
})();
