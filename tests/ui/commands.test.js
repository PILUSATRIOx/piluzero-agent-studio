/**
 * Every "/" command and starter card, typed or clicked by hand, without any connected model: a local tool has to give
 * its own result. Values are compared with numbers computed here, files and commands with the disk.
 *   node tests/ui/commands.test.js [--packaged]
 */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const crypto = require('crypto');
const { launch } = require('./lib');
let bad = 0;
const check = (name, ok, extra) => { if (!ok) bad++; console.log(`${ok ? 'OK   ' : 'GAGAL'} ${name}${extra && !ok ? '  ' + String(extra).replace(/\s+/g, ' ').slice(0, 400) : ''}`); };
(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pz-cmd-'));
  fs.writeFileSync(path.join(dir, 'catatan.txt'), 'isi catatan ZX-42');
  const server = http.createServer((q, r) => { r.setHeader('content-type', 'text/html; charset=utf-8'); r.end('<title>Toko Kopi</title><h1>Kopi Gayo</h1><p>Harga 45.000</p>'); });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  const site = `http://127.0.0.1:${server.address().port}/`;
  const ctx = await launch();
  const { win, ev } = ctx;
  try {
    await ctx.size(1400, 900);
    await ev(() => { Object.assign(state.config, { provider: 'none', activeModel: '', apiKey: '' }); state.execMode = 'turbo'; safeSave(state); pzSyncDesktopPolicy(); });
    const last = async () => { await win.waitForFunction(() => getActiveThread().messages.length >= 2 && !isStreaming, null, { timeout: 60000, polling: 100 }); return ev(() => getActiveThread().messages.slice(-1)[0].content); };
    const say = async (t) => { await ev(() => document.getElementById('new-chat-btn').click()); await win.fill('#prompt-input', t); await win.keyboard.press('Enter'); return last(); };
    const card = async (i) => {
      await ev(() => document.getElementById('new-chat-btn').click()); await win.waitForTimeout(250);
      const p = await ev((n) => { const e = document.querySelectorAll('[data-starter]')[n]; window.__pzUserScrollTo(e); const r = e.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; }, i);
      await win.mouse.click(...p); return last();
    };
    let t = await card(1); check('kartu /run: daya 3 fasa 8.392 kW', t.includes((Math.sqrt(3) * 380 * 15 * 0.85 / 1000).toFixed(3)), t);
    t = await card(2); check('kartu /convert: 15 kW = 20,12 HP', Math.abs(parseFloat((/=\s*([\d.]+)\s*hp/i.exec(t) || [])[1]) - 15 / 0.74569987) < 0.02, t);
    t = await card(3); check('kartu /hash: SHA-256 benar', t.includes(crypto.createHash('sha256').update('PILUSZERO-SATRI-4.0').digest('hex')), t);
    t = await card(0); check('kartu HTML tanpa model: bilang jujur butuh model', /Belum ada model AI/.test(t), t);
    t = await say('/convert 100 C to F'); check('/convert 100 C = 212 F', /=\s*212\b/.test(t), t);
    t = await say('/CONVERT\n1 TB ke GB'); check('huruf besar dan baris baru tetap dikenali', /=\s*10(00|24)\b/.test(t), t);
    t = await say('/convert halo'); check('/convert tanpa satuan: cara pakai', /Cara pakai: \/convert/.test(t), t);
    t = await say('/b64 encode héllo'); const enc = Buffer.from('héllo').toString('base64'); check('/b64 encode', t.includes(enc), t);
    t = await say('/b64 decode ' + enc); check('/b64 decode', t.includes('héllo'), t);
    t = await say('/json {"a":[1,2]}'); check('/json valid', /JSON Valid/.test(t) && t.includes('"a": ['), t);
    t = await say('/json {a:1'); check('/json salah: alasan aslinya', /tidak valid/.test(t), t);
    t = await say('/cmd echo PZ_%OS%'); check('/cmd menampilkan output asli', t.includes('PZ_Windows_NT') && /exit 0/.test(t), t);
    t = await say('/cmd node -e "console.error(\'salah\');process.exit(3)"'); check('/cmd gagal: stderr dan exit 3 terlihat', /exit 3/.test(t) && /salah/.test(t), t);
    t = await say('/ls ' + dir); check('/ls', t.includes('catatan.txt'), t);
    t = await say('/read ' + path.join(dir, 'catatan.txt')); check('/read', t.includes('ZX-42'), t);
    t = await say('/read ' + path.join(dir, 'tidak-ada.txt')); check('/read file hilang: pesan jelas', /Gagal membaca|gagal/i.test(t), t);
    t = await say('/write ' + path.join(dir, 'baru.txt') + ' | isi baru'); check('/write menulis ke disk', fs.existsSync(path.join(dir, 'baru.txt')) && fs.readFileSync(path.join(dir, 'baru.txt'), 'utf8') === 'isi baru', t);
    t = await say('/write saja'); check('/write tanpa isi: cara pakai', /Cara pakai: \/write/.test(t), t);
    t = await say('/fetch ' + site); check('/fetch menampilkan isi halaman', t.includes('Kopi Gayo') && t.includes('45.000'), t);
    t = await say('/browse ' + site); check('/browse membuka panel dan membaca halaman', t.includes('Kopi Gayo') && (await ev(() => !document.getElementById('browser-drawer').classList.contains('hidden'))), t);
    t = await say('/browse http://127..1:80/'); check('/browse alamat mustahil: ditolak dengan alasan', /Alamat tidak valid/.test(t), t);
    t = await say('/launch https://example.com/'); check('/launch', /Dibuka/.test(t) && (await ctx.opened()).includes('url https://example.com/'), t);
    t = await say('/todo servis trafo'); check('/todo', (await ev(() => state.tasks.map((x) => x.text))).includes('servis trafo'), t);
    t = await say('/remember kode favorit ZX-42'); check('/remember tersimpan di file memori', JSON.stringify(await ev(() => state.memories)).includes('ZX-42'), t);
    t = await say('/skill Gaya Uji | Tulis singkat saja'); check('/skill', (await ev(() => state.skills.map((x) => x.name))).includes('Gaya Uji'), t);
    for (const c of ['/learn', '/delegate a; b']) { t = await say(c); check(`${c.split(' ')[0]} tanpa model: alasan jelas`, /model AI|Belum ada percakapan/i.test(t), t); }
    t = await say('/help'); check('/help: semua perintah', (await ev(() => SLASH_COMMANDS.length)) >= 19 && /\/convert 15 kW/.test(t) && /\/launch/.test(t), t);
    t = await say('/apaini'); check('perintah yang tidak ada: daftar perintah', /`\/apaini` tidak ada/.test(t) && /\/convert/.test(t), t);
    for (const c of ['/run ', '/cmd ', '/todo ']) { t = await say(c); check(`${c} tanpa isi: cara pakai`, /Cara pakai/.test(t), t); }

    // The list above the message box, with the keyboard.
    await ev(() => document.getElementById('new-chat-btn').click());
    await win.fill('#prompt-input', ''); await win.click('#prompt-input'); await win.keyboard.type('/');
    let hidden = '';
    for (let i = 0; i < 18; i++) {
      await win.keyboard.press('ArrowDown');
      hidden += await ev((n) => { const l = document.getElementById('slash-popover-list'); const e = l.children[n]; const r = e.getBoundingClientRect(); const h = document.elementFromPoint(r.left + 30, r.top + r.height / 2); return slashSelectedIdx === n && h && e.contains(h) ? '' : n + ' '; }, i + 1);
    }
    check('daftar perintah: pilihan dengan panah selalu terlihat', !hidden, 'tersembunyi: ' + hidden);
    await win.keyboard.press('Enter'); check('Enter mengisi perintah yang dipilih', (await ev(() => document.getElementById('prompt-input').value)) === '/launch ');
    await win.fill('#prompt-input', '');

    // The address bar.
    await ev(() => { if (document.getElementById('browser-drawer').classList.contains('hidden')) openRightDrawer('browser'); });
    const addr = await ev(() => ['kopi gayo enak', 'localhost:3000/a', '192.168.1.1', 'github.com/x', 'https://a.b/?q=1 2', 'http://127..1/', 'apa itu node.js', 'trafo'].map((x) => pzAddress(x)));
    check('kolom alamat: pencarian, localhost, domain, alamat salah', JSON.stringify(addr) === JSON.stringify(['https://www.bing.com/search?q=kopi%20gayo%20enak', 'http://localhost:3000/a', 'http://192.168.1.1/', 'https://github.com/x', 'https://a.b/?q=1%202', '', 'https://www.bing.com/search?q=apa%20itu%20node.js', 'https://www.bing.com/search?q=trafo']), JSON.stringify(addr));
    const errs = ctx.errors.filter((e) => !/net::|pzart:/.test(e)); check('tidak ada error di studio', !errs.length, errs.join(' | '));
  } catch (e) { bad++; console.log('GAGAL (berhenti)', e.stack); } finally { await ctx.close(); server.close(); fs.rmSync(dir, { recursive: true, force: true }); }
  console.log(bad ? `\n${bad} gagal` : '\nSemua lolos');
  process.exit(bad ? 1 : 0);
})();
