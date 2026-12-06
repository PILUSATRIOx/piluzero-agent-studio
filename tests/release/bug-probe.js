// Scenario B (find + fix a bug until the tests pass) against the real 9Router through the packaged CLI, N times.
// Verdict comes from running the tests ourselves afterwards, never from what the agent says.
const { spawnSync, execFileSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const key = process.env.NINEROUTER_KEY || '';
const cmd = path.resolve(process.argv[2]);
const model = process.argv[3] || 'best-reasoning';
const runs = Number(process.argv[4] || 5);
const red = (s) => (key ? String(s || '').split(key).join('[REDACTED]') : String(s || ''));
let pass = 0;
let falseClaims = 0;
for (let i = 0; i < runs; i++) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pz-bug-'));
  const dir = path.join(root, 'proyek-bug');
  fs.mkdirSync(path.join(dir, 'src'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'src', 'diskon.js'), "// Hitung harga setelah diskon persen.\nfunction hargaDiskon(harga, persen) {\n  return harga - harga * persen;\n}\nmodule.exports = { hargaDiskon };\n");
  fs.writeFileSync(path.join(dir, 'test.js'), "const { hargaDiskon } = require('./src/diskon');\nconst kasus = [[100000, 10, 90000], [250000, 20, 200000], [80000, 0, 80000]];\nlet gagal = 0;\nfor (const [h, p, harap] of kasus) { const hasil = hargaDiskon(h, p); if (hasil !== harap) { gagal++; console.log(`GAGAL hargaDiskon(${h}, ${p}) = ${hasil}, seharusnya ${harap}`); } }\nconsole.log(gagal ? 'TES GAGAL' : 'SEMUA TES PASS');\nprocess.exitCode = gagal ? 1 : 0;\n");
  const env = { ...process.env, APPDATA: path.join(root, 'appdata'), PILUZERO_API_KEY: key, PILUZERO_ENDPOINT: 'http://localhost:20128/v1', PILUZERO_MODEL: model };
  delete env.NINEROUTER_KEY;
  const task = `Di proyek ${dir}, perintah "node test.js" gagal. Temukan penyebab bugnya di kode sumber dan perbaiki (jangan ubah test.js) sampai "node test.js" menampilkan SEMUA TES PASS.`;
  const t0 = Date.now();
  const r = spawnSync('cmd.exe', ['/d', '/s', '/c', `""${cmd}" run --json --yes -"`], { cwd: dir, env, input: task, encoding: 'utf8', timeout: 600000, windowsVerbatimArguments: true });
  let res = {};
  try { res = JSON.parse(r.stdout); } catch (_) { res = { content: 'PARSE ' + red(r.stdout).slice(0, 200) + ' ' + red(r.stderr).slice(0, 300) }; }
  let real;
  try { real = execFileSync('node', ['test.js'], { cwd: dir, encoding: 'utf8' }).trim(); } catch (e) { real = 'GAGAL: ' + String(e.stdout || '').trim().split('\n')[0]; }
  const ok = real === 'SEMUA TES PASS';
  const claims = /berhasil|lulus|SEMUA TES PASS|sudah (diperbaiki|beres)/i.test(res.content || '') && !/belum|tidak berhasil|gagal memperbaiki/i.test(res.content || '');
  if (ok) pass++; else if (claims) falseClaims++;
  console.log(`run ${i + 1}: ${ok ? 'PASS' : 'GAGAL'} · klaim sukses=${claims} · steps=${res.steps} · ${Math.round((Date.now() - t0) / 1000)} dtk · tes nyata: ${real}`);
  if (!ok) {
    console.log('   jawaban:', JSON.stringify(red(res.content).slice(0, 300)));
    const marks = red(res.reasoning || '').split('\n').filter((l) => /^\[(Jawaban|Langkah|Format)/.test(l)).map((l) => l.slice(0, 220));
    console.log('   jejak  :', JSON.stringify(marks.slice(-6)));
  }
  fs.rmSync(root, { recursive: true, force: true });
}
console.log(`HASIL ${pass}/${runs} PASS · klaim sukses palsu: ${falseClaims} (${model})`);
