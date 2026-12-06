// Runs the packaged `piluzero` CLI against the real 9Router.
// The key comes from NINEROUTER_KEY (env only) and any occurrence in output is redacted + reported.
const { spawn, spawnSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const key = process.env.NINEROUTER_KEY || '';
if (!key) { console.log('NINEROUTER_KEY missing'); process.exit(2); }
const cmd = path.resolve(process.argv[2]);
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pz-cli-real-'));
const ws = path.join(root, 'proyek ünï');
fs.mkdirSync(ws);
fs.writeFileSync(path.join(ws, 'data.csv'), 'nama,nilai\nAni,90\nBudi,75\nCitra,88\n');
const env = { ...process.env, APPDATA: path.join(root, 'appdata'), PILUZERO_API_KEY: key,
  PILUZERO_ENDPOINT: process.env.NINEROUTER_URL || 'http://localhost:20128/v1', PILUZERO_MODEL: process.argv[3] || 'best-fast' };
delete env.NINEROUTER_KEY;
let leaked = false;
// On timeout the whole process tree is killed (cmd.exe + the core's python.exe), so nothing is left
// running and holding the temp folder.
const LIMIT_MS = 300000;
function run(args, input) {
  return new Promise((resolve) => {
    const t0 = Date.now();
    const child = spawn('cmd.exe', ['/d', '/s', '/c', `""${cmd}" ${args}"`], { cwd: ws, env, windowsVerbatimArguments: true });
    let out = '';
    let err = '';
    let timedOut = false;
    child.stdout.setEncoding('utf8').on('data', (d) => { out += d; });
    child.stderr.setEncoding('utf8').on('data', (d) => { err += d; });
    child.stdin.end(input || '');
    const timer = setTimeout(() => {
      timedOut = true;
      spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
    }, LIMIT_MS);
    child.on('close', (code) => {
      clearTimeout(timer);
      const clean = (s) => { if (s.includes(key)) { leaked = true; s = s.split(key).join('[REDACTED]'); } return s; };
      if (timedOut) err += `\n[harness] dihentikan: tidak selesai dalam ${LIMIT_MS / 1000} detik`;
      resolve({ code: timedOut ? null : code, out: clean(out), err: clean(err), ms: Date.now() - t0 });
    });
  });
}

(async () => {
const results = [];
let r = await run('doctor --ping');
console.log('--- doctor --ping (exit ' + r.code + ', ' + r.ms + ' ms)\n' + r.out.trim() + (r.err.trim() ? '\n[stderr] ' + r.err.trim().slice(0, 800) : ''));
results.push(['doctor --ping', r.code === 0]);

r = await run('run --json --yes "Baca data.csv di folder ini, hitung rata-rata kolom nilai, lalu tulis hasilnya ke file ringkasan.txt dengan format: rata-rata = <angka dua desimal>. Setelah itu baca ulang ringkasan.txt untuk memastikan isinya benar."');
let res = null;
try { res = JSON.parse(r.out); } catch (e) { }
console.log('--- run (exit ' + r.code + ', ' + r.ms + ' ms)');
if (res) console.log(JSON.stringify({ ok: res.ok, steps: res.steps, model: res.model, error: res.error, content: (res.content || '').slice(0, 900) }, null, 1));
else console.log(r.out.slice(0, 1500) + '\n[stderr] ' + r.err.slice(0, 1500));
const sumPath = path.join(ws, 'ringkasan.txt');
const written = fs.existsSync(sumPath) ? fs.readFileSync(sumPath, 'utf8') : null;
console.log('ringkasan.txt =', JSON.stringify(written));
results.push(['run writes correct file', r.code === 0 && !!res && res.ok && !!written && /84[.,]33/.test(written)]);

r = await run('undo');
console.log('--- undo (exit ' + r.code + ')\n' + r.out.trim().slice(0, 400));
results.push(['undo removes file', r.code === 0 && !fs.existsSync(sumPath)]);

const cfgDir = path.join(root, 'appdata', 'PILUZERO');
let keyOnDisk = false;
if (fs.existsSync(cfgDir)) {
  const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).forEach((e) => {
    const p = path.join(d, e.name);
    if (e.isDirectory()) walk(p); else if (fs.readFileSync(p).includes(Buffer.from(key))) keyOnDisk = true;
  });
  walk(cfgDir);
}
results.push(['key never printed', !leaked]);
results.push(['key never written to disk', !keyOnDisk]);
console.log('\n=== RESULT');
for (const [n, ok] of results) console.log((ok ? 'PASS ' : 'FAIL ') + n);
try { fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 }); } catch (e) { console.log('[harness] folder uji tidak bisa dihapus: ' + root + ' (' + e.code + ')'); }
process.exit(results.every((x) => x[1]) ? 0 : 1);
})();
