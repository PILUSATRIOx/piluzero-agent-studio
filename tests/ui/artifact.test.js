/**
 * The Artifact panel with replies as models write them. "Shown" is judged from the pixels of the window, not from the
 * DOM: in v1.1.4 the DOM looked right while the panel was white.
 *   node tests/ui/artifact.test.js [--packaged] [--offline]
 */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { launch } = require('./lib');
const OFFLINE = process.argv.includes('--offline');
let bad = 0;
const check = (name, ok, extra) => { if (!ok) bad++; console.log(`${ok ? 'OK   ' : 'GAGAL'} ${name}${extra && !ok ? '  ' + String(extra).slice(0, 700) : ''}`); };
const F = '```';
const box = (color, more) => `<!DOCTYPE html><html><head><title>Kotak</title><style>body{margin:0;background:${color};color:#fff}</style></head><body><h1>Halo</h1>${more || ''}</body></html>`;

(async () => {
  const ctx = await launch();
  const { win, ev, app } = ctx;
  await ctx.size(1400, 800);
  const reply = (text) => ev((t) => window.pzArtifacts.fromReply(t, 'Uji').then(() => null), text);
  const settled = () => ev(() => window.pzArtifacts.settled(14000));
  // Colour at a point of the frame (0..1), read from the picture of the window.
  const pixel = async (fx, fy) => {
    const r = await ev(() => { const f = document.getElementById('artifact-iframe'); if (!f) return null; const b = f.getBoundingClientRect(); return [b.left, b.top, b.width, b.height, innerWidth]; });
    if (!r) return 'tanpa iframe';
    return app.evaluate(async ({ BrowserWindow }, [l, t, w, h, iw, px, py]) => {
      const bw = BrowserWindow.getAllWindows().sort((a, b) => b.getBounds().width - a.getBounds().width)[0];
      const img = await bw.webContents.capturePage();
      const s = img.getSize(); const k = s.width / iw; const buf = img.toBitmap(); const bwid = buf.length / 4 / s.height;
      const x = Math.round((l + w * px) * k); const y = Math.round((t + h * py) * k); const i = (y * bwid + x) * 4;
      return [buf[i + 2], buf[i + 1], buf[i]].join(',');
    }, [...r, fx, fy]);
  };
  // Waits for the colour (at most 3 s) and remembers how long it took after the panel said "shown".
  const slow = [];
  const pixelIs = async (fx, fy, want) => { const t = Date.now(); let c; do { c = await pixel(fx, fy); if (near(c, want)) { slow.push(Date.now() - t); return c; } await win.waitForTimeout(80); } while (Date.now() - t < 3000); await ctx.shot('artifact-GAGAL-' + Date.now()); return c; };
  const near = (a, b) => { const p = String(a).split(',').map(Number); const q = b.split(',').map(Number); return p.length === 3 && p.every((v, i) => Math.abs(v - q[i]) < 14); };
  const frame = () => win.frames().find((f) => f.url().startsWith('pzart://'));
  const closePanel = () => ev(() => { closeAllRightDrawers(); });
  const clickSel = async (sel) => { const p = await ev((s) => { const e = document.querySelector(s); const r = e.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; }, sel); await win.mouse.click(...p); await win.waitForTimeout(200); };
  const clickIn = async (sel) => { const f = frame(); const b = await (await f.$(sel)).boundingBox(); await win.mouse.click(b.x + b.width / 2, b.y + b.height / 2); await win.waitForTimeout(250); };
  let s; let p;
  try {
    // 1. The fault of v1.1.4: the first artifact after the panel was closed stayed white, every time.
    for (let i = 1; i <= 3; i++) {
      await reply(`Ini:\n${F}html\n${box(['#0a783c', '#7a1fa2', '#1f4fa2'][i - 1], `<p>${i}</p>`)}\n${F}`);
      s = await settled(); p = await pixelIs(0.5, 0.6, ['10,120,60', '122,31,162', '31,79,162'][i - 1]);
      check(`artifact pertama tampil dari panel tertutup (${i}/3)`, s.phase === 'shown' && near(p, ['10,120,60', '122,31,162', '31,79,162'][i - 1]), JSON.stringify({ s, p }));
      if (i < 3) await closePanel();
    }
    await reply(`${F}html\n${box('#a23b1f', '<p>kedua</p>')}\n${F}`); s = await settled(); p = await pixelIs(0.5, 0.6, '162,59,31');
    check('artifact berikutnya saat panel sudah terbuka', s.phase === 'shown' && near(p, '162,59,31'), JSON.stringify({ s, p }));
    check('panel tetap terbuka (tidak tertutup seperti tombol saklar)', await ev(() => !document.getElementById('artifact-drawer').classList.contains('hidden')));

    // 2. Fences as models write them.
    for (const [name, open, nl] of [['nama file', 'html filename="index.html"', '\n'], ['spasi di akhir', 'html ', '\n'], ['baris Windows', 'html', '\r\n']]) {
      await reply(`${F}${open}${nl}${box('#0a783c', '<i>' + name + '</i>').split('><').join('>' + nl + '<')}${nl}${F}${nl}`); s = await settled(); p = await pixelIs(0.5, 0.6, '10,120,60');
      check(`pagar kode: ${name}`, s.phase === 'shown' && near(p, '10,120,60') && (await frame().textContent('i')) === name, JSON.stringify({ s, p }));
    }
    await reply(`${F}html\n<!DOCTYPE html><html><body style="background:#0a783c"><h1>Setengah`); s = await settled();
    check('balasan terpotong tetap tampil dan diberi tanda', s.phase === 'shown' && /terpotong/.test(await ev(() => document.getElementById('artifact-meta').textContent)), JSON.stringify(s));

    // 3. Storage, separate css / js, dialogs, links.
    await reply(`${F}html\n${box('#222222', '<button id=b>0</button><script>let n=+(localStorage.getItem("skor")||0);b.textContent=n;b.onclick=()=>{n++;localStorage.setItem("skor",n);b.textContent=n}</script>')}\n${F}`);
    s = await settled(); await clickIn('#b'); await clickIn('#b');
    const n1 = await frame().textContent('#b');
    await closePanel(); await ev(() => openRightDrawer('artifact')); await settled();
    const n2 = await frame().textContent('#b');
    check('game dengan localStorage: jalan dan skor tersimpan', !s.errors.length && n1 === '2' && n2 === '2', JSON.stringify({ s, n1, n2 }));
    await reply(`**index.html**\n${F}html\n<!DOCTYPE html><html><head><link rel="stylesheet" href="style.css"></head><body><p id="t">a</p><script src="script.js"></script></body></html>\n${F}\n**style.css**\n${F}css\nbody{background:#1f4fa2}\n${F}\n**script.js**\n${F}js\ndocument.getElementById('t').textContent='dari js';\n${F}`);
    s = await settled(); p = await pixelIs(0.5, 0.6, '31,79,162');
    check('html + css + js di blok terpisah', s.phase === 'shown' && !s.errors.length && near(p, '31,79,162') && (await frame().textContent('#t')) === 'dari js', JSON.stringify({ s, p }));
    const dialogs = []; win.on('dialog', (d) => { dialogs.push(`${d.type()}:${d.message()}`); d.accept('Budi').catch(() => {}); });
    await reply(`${F}html\n${box('#222222', '<button id=b>x</button><p id=o></p><script>b.onclick=()=>{alert("Hai");o.textContent=confirm("Yakin?")+""}</script>')}\n${F}`);
    await settled(); await clickIn('#b');
    check('alert() dan confirm() berfungsi', dialogs.length === 2 && (await frame().textContent('#o')) === 'true', JSON.stringify(dialogs));
    await reply(`${F}html\n${box('#222222', '<a id=a href="https://example.com/x" style="color:#fff">x</a><a id=h href="#bawah" style="color:#fff">y</a><div style="height:3000px"></div><p id=bawah>z</p>')}\n${F}`);
    await settled(); await clickIn('#h'); const sy = await frame().evaluate(() => scrollY); await frame().evaluate(() => scrollTo(0, 0)); await win.waitForTimeout(250); await clickIn('#a'); await win.waitForTimeout(300);
    const op = await ctx.opened();
    check('tautan #bagian menggulung, tautan web dibuka di browser luar, artifact tetap', sy > 500 && op.includes('url https://example.com/x') && !!frame(), JSON.stringify({ sy, op }));

    // 4. React.
    await reply(`${F}jsx\nimport React, { useState } from 'react';\n\nexport default function Penghitung() {\n  const [n, setN] = useState(0);\n  return (<div className="min-h-screen bg-emerald-700 text-white p-8"><button id="b" onClick={() => setN(n + 1)}>Klik {n}</button></div>);\n}\n${F}`);
    s = await settled(); await win.waitForTimeout(500); await clickIn('#b'); p = await pixel(0.5, 0.8);
    const c1 = await frame().textContent('#b');
    const bg = await frame().evaluate(() => getComputedStyle(document.querySelector('#root > div')).backgroundColor);
    check('React (JSX): tampil, tombol bekerja, Tailwind aktif', s.phase === 'shown' && !s.errors.length && c1 === 'Klik 1' && /oklch\(|rgb\(0/.test(bg) && near(p, '0,122,85'), JSON.stringify({ s, c1, bg, p }));
    check('judul diambil dari nama komponen', (await ev(() => document.getElementById('artifact-title').textContent)) === 'Penghitung');
    await reply(`${F}tsx\ninterface P { nama: string }\nconst Salam: React.FC<P> = ({ nama }) => <h1 id="s">Halo {nama}</h1>;\nfunction App() {\n  const [a] = useState<string>('Satri');\n  return <Salam nama={a} />;\n}\n${F}`);
    s = await settled(); check('TSX tanpa import dan tanpa export', s.phase === 'shown' && (await frame().textContent('#s')) === 'Halo Satri', JSON.stringify(s));
    await reply(`${F}javascript\nconst { useState } = React;\nfunction App(){ const [a]=useState(7); return <b id="v">{a}</b>; }\nReactDOM.createRoot(document.getElementById('root')).render(<App/>);\n${F}`);
    s = await settled(); check('React berlabel javascript yang merender dirinya sendiri', s.phase === 'shown' && (await frame().textContent('#v')) === '7', JSON.stringify(s));
    await reply(`${F}jsx\nexport default function Rusak() {\n  return <div><b>tidak ditutup</div>;\n}\n${F}`);
    s = await settled(); const note = await ev(() => { const x = document.getElementById('artifact-note'); return x.classList.contains('hidden') ? '' : x.innerText; });
    check('JSX salah tulis: pesan kompiler terlihat, bukan layar putih', s.phase === 'failed' && /closing tag|Expected/.test(note), JSON.stringify({ s, note }));
    if (!OFFLINE) {
      await reply(`${F}jsx\nimport { Camera } from 'lucide-react';\nimport { LineChart, Line } from 'recharts';\nexport default function Ikon() { return <div><Camera id="ik" size={64} /><LineChart width={200} height={100} data={[{a:1},{a:3}]}><Line dataKey="a" /></LineChart></div>; }\n${F}`);
      s = await settled(); await frame().waitForSelector('svg.recharts-surface', { timeout: 25000 }).catch(() => {});
      check('paket npm (lucide-react, recharts) dari esm.sh', !s.errors.length && !!(await frame().$('#ik')) && !!(await frame().$('svg.recharts-surface')), JSON.stringify(await ev(() => pzArtifacts.status())));
    }

    // 5. Trouble must be visible, and the studio must stay alive.
    await reply(`${F}html\n<!DOCTYPE html><html><body><script>tidakAda.jalan()</script></body></html>\n${F}`);
    await settled(); await win.waitForTimeout(1500); s = await ev(() => pzArtifacts.status());
    const n3 = await ev(() => ({ t: document.getElementById('artifact-note').innerText, fix: !document.getElementById('artifact-fix-btn').classList.contains('hidden') }));
    check('error script: pesan aslinya terlihat dan ada tombol "Minta AI perbaiki"', s.phase === 'blank' && /tidakAda is not defined/.test(n3.t) && n3.fix, JSON.stringify({ s, n3 }));
    await ctx.shot('artifact-error');
    await reply(`${F}html\n<!DOCTYPE html><html><body></body></html>\n${F}`); await settled(); await win.waitForTimeout(1800);
    check('halaman kosong tanpa error dijelaskan', /tidak menampilkan apa pun/.test(await ev(() => document.getElementById('artifact-note').innerText)));
    await reply(`${F}html\n${box('#222222', '<script>const t=Date.now();while(Date.now()-t<60000){}</script>')}\n${F}`);
    const t0 = Date.now(); const alive = await ev(() => 1 + 1); const lag = Date.now() - t0;
    s = await settled();
    check('loop tanpa henti: studio tetap responsif, panel bilang tidak menjawab', alive === 2 && lag < 1500 && s.phase === 'stuck', JSON.stringify({ lag, s }));
    await reply(`${F}html\n${box('#0a783c', '<em>setelah macet</em>')}\n${F}`); s = await settled(); p = await pixelIs(0.5, 0.6, '10,120,60');
    check('artifact berikutnya tetap jalan setelah yang macet', s.phase === 'shown' && near(p, '10,120,60'), JSON.stringify({ s, p }));

    // 6. Drawings.
    await reply(`${F}xml\n<svg viewBox="0 0 100 100"><rect width="100" height="100" fill="#0a783c"/></svg>\n${F}`); s = await settled(); p = await pixelIs(0.5, 0.5, '10,120,60');
    check('SVG tanpa ukuran, berlabel xml', s.phase === 'shown' && near(p, '10,120,60'), JSON.stringify({ s, p }));
    await reply(`${F}mermaid\ngraph TD\n  A[Mulai] --> B{Cek}\n  B -->|ya| C[Selesai]\n  B -->|tidak| A\n${F}`); s = await settled();
    const mm = await frame().evaluate(() => ({ nodes: document.querySelectorAll('#diag svg .node').length, t: document.querySelector('#diag').innerText }));
    check('diagram Mermaid asli', s.phase === 'shown' && mm.nodes === 3 && /Selesai/.test(mm.t), JSON.stringify({ s, mm }));
    const dl = await app.evaluate(({ session, app: a }) => { const fp = a.getPath('temp') + '\\pz-unduh-' + Date.now(); global.__pzDl = new Promise((r) => session.defaultSession.once('will-download', (_e, it) => { it.setSavePath(fp); it.once('done', (_x, st) => r({ name: it.getFilename(), st, fp })); })); return 1; }).catch((e) => e.message);
    await clickSel('#artifact-download-btn');
    const got = dl === 1 ? await app.evaluate(() => Promise.race([global.__pzDl, new Promise((r) => setTimeout(() => r(null), 5000))])) : null;
    const saved = got ? fs.readFileSync(got.fp, 'utf8') : '';
    check('simpan Mermaid menghasilkan gambar aslinya (.svg)', !!got && /\.svg$/.test(got.name) && /Selesai/.test(saved) && /class="[^"]*node/.test(saved), JSON.stringify({ dl, got, n: saved.length }));
    if (got) fs.rmSync(got.fp, { force: true });
    await reply(`${F}mermaid\ngraph TD\n  A[Mulai --> B((\n${F}`); await settled(); await win.waitForTimeout(1500); s = await ev(() => pzArtifacts.status());
    check('Mermaid salah tulis: error asli, bukan gambar palsu', s.errors.some((e) => /Mermaid tidak valid/.test(e)), JSON.stringify(s));

    // 7. Files on disk.
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pz-art-'));
    fs.mkdirSync(path.join(dir, 'situs', 'img'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'rahasia.txt'), 'RAHASIA');
    fs.writeFileSync(path.join(dir, 'situs', '.env'), 'RAHASIA');
    fs.writeFileSync(path.join(dir, 'situs', 'gaya.css'), 'body{background:#7a1fa2;margin:0}');
    fs.writeFileSync(path.join(dir, 'situs', 'img', 'a.svg'), '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40"><rect width="40" height="40" fill="#fff"/></svg>');
    fs.writeFileSync(path.join(dir, 'situs', 'main.js'), 'import { teks } from "./teks.js"; document.getElementById("m").textContent = teks;');
    fs.writeFileSync(path.join(dir, 'situs', 'teks.js'), 'export const teks = "modul jalan";');
    fs.writeFileSync(path.join(dir, 'situs', 'lain.html'), '<!DOCTYPE html><title>Lain</title><h1 id="l">Halaman lain</h1>');
    fs.writeFileSync(path.join(dir, 'situs', 'index.html'), '<!DOCTYPE html><html><head><title>Situs</title><link rel="stylesheet" href="gaya.css"></head><body><img id="g" src="img/a.svg"><p id="m">-</p><a id="n" href="lain.html">lain</a><script type="module" src="main.js"></script></body></html>');
    await ev((d) => { piluzeroDesktop.setPolicy({ execMode: 'auto', permissions: { fileSystem: true, externalBrowser: true, deviceControl: true } }); ['teks.js', 'index.html', 'gaya.css'].forEach((f) => pzArtifacts.noteFile(d + '\\situs\\' + f)); }, dir);
    await reply('Situsnya sudah kubuat.'); s = await settled(); p = await pixelIs(0.5, 0.7, '122,31,162');
    check('file yang ditulis agen tampil sendiri, lengkap dengan css, gambar, dan modul', s.phase === 'shown' && !s.errors.length && s.title === 'Situs' && near(p, '122,31,162') && (await frame().textContent('#m')) === 'modul jalan' && (await frame().evaluate(() => document.getElementById('g').naturalWidth)) === 40, JSON.stringify({ s, p }));
    const leak = await frame().evaluate(async () => { const r = {}; for (const u of ['/.env', '/../rahasia.txt', '/%2e%2e/rahasia.txt', '/..%5crahasia.txt', 'app://piluzero/index.html']) { try { const x = await fetch(u); r[u] = x.status + ':' + (await x.text()).slice(0, 20); } catch (e) { r[u] = 'ditolak'; } } try { r.parent = String(parent.piluzeroDesktop); } catch (e) { r.parent = 'ditolak'; } r.node = typeof require + typeof process; return r; });
    check('artifact tidak bisa membaca .env, folder atas, atau studio', !JSON.stringify(leak).includes('RAHASIA') && leak.parent === 'ditolak' && leak['app://piluzero/index.html'] === 'ditolak' && leak.node === 'undefinedundefined', JSON.stringify(leak));
    await clickIn('#n'); await win.waitForTimeout(500);
    check('tautan antarhalaman di folder itu jalan', (await frame().textContent('#l').catch(() => '')) === 'Halaman lain');
    fs.writeFileSync(path.join(dir, 'situs', 'gaya.css'), 'body{background:#0a783c;margin:0}');
    await ev((d) => pzArtifacts.noteFile(d + '\\situs\\gaya.css'), dir); await reply('Warnanya kuganti.'); await settled(); p = await pixelIs(0.5, 0.7, '10,120,60');
    check('mengubah css-nya saja memuat ulang halaman', near(p, '10,120,60') && (await ev(() => state.artifacts.filter((a) => a.path).length)) === 1, p);
    // Edit and save back to the file.
    await clickSel('#art-tab-edit'); await win.waitForTimeout(150);
    await ev(() => { const t = document.getElementById('artifact-edit-view'); t.focus(); t.value = t.value.replace('>lain<', '>diedit<'); t.dispatchEvent(new Event('input', { bubbles: true })); });
    await clickSel('#artifact-save-file-btn'); await win.waitForTimeout(400);
    check('edit lalu "Simpan ke file" mengubah file aslinya', fs.readFileSync(path.join(dir, 'situs', 'index.html'), 'utf8').includes('>diedit<'));
    await clickSel('#art-tab-preview'); await settled();
    check('pratinjau memakai hasil edit', (await frame().textContent('#n')) === 'diedit');

    // 8. The panel itself.
    for (const [w, h] of [[1400, 800], [1000, 640]]) {
      await ctx.size(w, h); await win.waitForTimeout(300);
      const r = await ctx.reach('#artifact-drawer');
      check(`${w}x${h}: semua tombol panel terjangkau`, r.total >= 10 && !r.bad.length, r.bad.join(' | '));
      await ctx.shot(`artifact-${w}x${h}`);
    }
    const before = await ev(() => state.artifacts.length);
    await clickSel('#artifact-delete-btn'); check('hapus artifact', (await ev(() => state.artifacts.length)) === before - 1 && fs.existsSync(path.join(dir, 'situs', 'index.html')));
    await closePanel(); check('panel ditutup: artifact berhenti berjalan', !(await ev(() => !!document.getElementById('artifact-iframe'))));
    await win.reload(); await win.waitForFunction(() => typeof finishPzIntro === 'function' && window.pzArtifacts && (finishPzIntro(), true)); await win.waitForTimeout(500);
    await ev(() => openRightDrawer('artifact')); s = await settled();
    check('setelah aplikasi dibuka ulang, artifact lama masih tampil', s.phase === 'shown' || s.errors.length > 0, JSON.stringify(s));
    fs.rmSync(dir, { recursive: true, force: true });
    const studio = ctx.errors.filter((e) => /app:\/\/piluzero/.test(e));
    console.log('      warna benar muncul setelah (ms):', slow.join(', '));
    check('tidak ada error di studio sendiri', !studio.length, studio.join(' | '));
  } catch (e) { bad++; console.log('GAGAL berhenti di tengah: ' + String(e.stack || e).split('\n').slice(0, 6).join('\n')); } finally { await ctx.close(); }
  console.log(bad ? `\n${bad} GAGAL` : '\nSemua lolos');
  process.exit(bad ? 1 : 0);
})().catch((e) => { console.error('CRASH', e); process.exit(1); });
