// Checks of the quick installers (installer/bin/piluzero.js for npm/npx and install.ps1) against a local
// release feed: a download that does not match latest.yml must be refused (deleted, never run), a broken feed
// must be reported, and an installed app that is already current must be left alone. Nothing is installed.
// usage: node tests/installer-check.js
const crypto = require('crypto');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const { spawn, spawnSync } = require('child_process');

const root = path.resolve(__dirname, '..');
const npmBin = path.join(root, 'installer', 'bin', 'piluzero.js');
const ps1 = path.join(root, 'install.ps1');
const checks = [];
const add = (name, ok, detail) => { checks.push([name, !!ok]); console.log((ok ? 'PASS ' : 'FAIL ') + name + (detail ? '  — ' + detail : '')); };

// What is installed right now decides the "already current" and "success" cases (read the same way the installers
// do: HKCU first, then HKLM, and only where the folder still holds PILUZERO.exe).
const GUID = 'c1561938-bf5f-5b97-9b8d-9a193d51a771';
function reg(key, name) {
  const r = spawnSync('reg', ['query', key, '/v', name], { encoding: 'utf8' });
  return ((r.stdout || '').match(new RegExp(name + '\\s+REG_SZ\\s+(.+)')) || [])[1]?.trim() || '';
}
function installedApp() {
  for (const [hive, scope] of [['HKCU', 'user'], ['HKLM', 'machine']]) {
    const dir = reg(`${hive}\\Software\\${GUID}`, 'InstallLocation');
    if (dir && fs.existsSync(path.join(dir, 'PILUZERO.exe'))) return { scope, version: reg(`${hive}\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\${GUID}`, 'DisplayVersion') };
  }
  return null;
}

// A harmless stand-in for the real installer: records its arguments and exits 0. Compiled with the C# compiler of
// .NET Framework 4 (part of Windows); its default manifest is asInvoker, so the "Setup" file name triggers no UAC.
function buildStub(dir) {
  const csc = path.join(process.env.WINDIR || 'C:\\Windows', 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe');
  if (!fs.existsSync(csc)) return null;
  const src = path.join(dir, 'stub.cs');
  const exe = path.join(dir, 'stub.exe');
  fs.writeFileSync(src, 'class P { static int Main(string[] a) { var f = System.Environment.GetEnvironmentVariable("PZ_STUB_LOG"); if (!string.IsNullOrEmpty(f)) System.IO.File.WriteAllText(f, string.Join(" ", a)); return 0; } }');
  const r = spawnSync(csc, ['/nologo', '/target:exe', '/out:' + exe, src], { encoding: 'utf8' });
  return r.status === 0 && fs.existsSync(exe) ? exe : null;
}

const real = Buffer.from('MZ bukan installer asli — uji PILUSZERO');
const served = { yml: '', body: real, hits: [] };
const yml = (version, sha, size) => `version: ${version}\nfiles:\n  - url: PILUSZERO-Setup-${version}.exe\n    sha512: ${sha}\n    size: ${size}\npath: PILUSZERO-Setup-${version}.exe\nsha512: ${sha}\nreleaseDate: '2026-12-06T00:00:00.000Z'\n`;
const srv = http.createServer((req, res) => {
  served.hits.push(req.url);
  if (req.url.endsWith('/latest.yml')) { res.writeHead(200, { 'Content-Type': 'application/octet-stream' }); return res.end(served.yml); }
  if (req.url.endsWith('.exe')) { res.writeHead(200, { 'Content-Type': 'application/octet-stream' }); return res.end(served.body); }
  res.writeHead(404); res.end();
});

srv.listen(0, '127.0.0.1', async () => {
  const feed = `http://127.0.0.1:${srv.address().port}/rel`;
  const env = { ...process.env, PILUZERO_RELEASES_URL: feed, PILUZERO_SILENT: '1' };
  const tmpExe = (v) => path.join(os.tmpdir(), 'piluzero-install', `PILUSZERO-Setup-${v}.exe`);
  // Async: the feed server runs in this process, so the event loop must stay free while a child runs.
  const run = (exe, args, extraEnv) => new Promise((resolve) => {
    const p = spawn(exe, args, { env: { ...env, ...(extraEnv || {}) } });
    let stdout = '';
    let stderr = '';
    p.stdout.setEncoding('utf8').on('data', (d) => { stdout += d; });
    p.stderr.setEncoding('utf8').on('data', (d) => { stderr += d; });
    const t = setTimeout(() => p.kill(), 60000);
    p.on('close', (status) => { clearTimeout(t); resolve({ status, stdout, stderr }); });
  });
  const runNode = (args) => run(process.execPath, [npmBin, ...args]);
  const runPs = (extra) => run('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', ps1], extra);
  const out = (r) => ((r.stdout || '') + (r.stderr || '')).replace(/\s+/g, ' ').trim();

  // 1. A download whose sha512 differs from latest.yml (tampered / corrupted file).
  const wrongSha = crypto.createHash('sha512').update('isi lain').digest('base64');
  served.yml = yml('9.9.1', wrongSha, real.length);
  served.hits = [];
  let r = await runNode(['--silent']);
  add('npm: sha512 beda -> ditolak, tidak dijalankan', r.status === 1 && /tidak cocok dengan latest\.yml/.test(out(r)) && !fs.existsSync(tmpExe('9.9.1')) && !fs.existsSync(tmpExe('9.9.1') + '.part'), out(r).slice(-160));
  r = await runPs({});
  add('ps1: sha512 beda -> ditolak, tidak dijalankan', r.status !== 0 && /tidak cocok dengan latest\.yml/.test(out(r)) && !fs.existsSync(tmpExe('9.9.1')), out(r).slice(-160));

  // 2. Right hash, wrong size (truncated download).
  const rightSha = crypto.createHash('sha512').update(real).digest('base64');
  served.yml = yml('9.9.2', rightSha, real.length + 7);
  r = await runNode(['--silent']);
  add('npm: ukuran beda -> ditolak', r.status === 1 && /ukuran \d+\/\d+/.test(out(r)) && !fs.existsSync(tmpExe('9.9.2')), out(r).slice(-120));
  r = await runPs({});
  add('ps1: ukuran beda -> ditolak', r.status !== 0 && /tidak cocok/.test(out(r)) && !fs.existsSync(tmpExe('9.9.2')), out(r).slice(-120));

  // 3. A feed without the fields the installer needs.
  served.yml = 'version: 9.9.3\n';
  r = await runNode(['--silent']);
  add('npm: latest.yml tidak lengkap -> berhenti', r.status === 1 && /latest\.yml tidak lengkap/.test(out(r)), out(r).slice(-100));
  r = await runPs({});
  add('ps1: latest.yml tidak lengkap -> berhenti', r.status !== 0 && /latest\.yml tidak lengkap/.test(out(r)), out(r).slice(-100));

  // 4. The installed version is already the newest: nothing is downloaded.
  const app = installedApp();
  const have = app && app.version;
  if (have) {
    served.yml = yml(have, rightSha, real.length);
    served.hits = [];
    r = await runNode(['--silent']);
    add(`npm: ${have} sudah terbaru -> tidak mengunduh`, r.status === 0 && /sudah versi terbaru/.test(out(r)) && !served.hits.some((u) => u.endsWith('.exe')), out(r).slice(-120));
    served.hits = [];
    r = await runPs({});
    add(`ps1: ${have} sudah terbaru -> tidak mengunduh`, r.status === 0 && /sudah versi terbaru/.test(out(r)) && !served.hits.some((u) => u.endsWith('.exe')), out(r).slice(-120));
  } else {
    console.log('INFO aplikasi belum terpasang: cek "sudah terbaru" dilewati');
  }

  // 5. Success path with a verified download (--force over the installed version): the file is run silently with
  //    the scope of the existing installation, removed afterwards, and the installed version is re-checked.
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'pz-instcheck-'));
  const stub = have ? buildStub(work) : null;
  if (stub) {
    const body = fs.readFileSync(stub);
    const scopeArg = app.scope === 'machine' ? '/allusers' : '/currentuser';
    served.yml = yml(have, crypto.createHash('sha512').update(body).digest('base64'), body.length);
    served.body = body;
    for (const [label, go] of [['npm', () => runNode(['--silent', '--force'])], ['ps1', () => runPs({ PILUZERO_FORCE: '1' })]]) {
      const log = path.join(work, label + '-args.txt');
      env.PZ_STUB_LOG = log;
      r = await go();
      const args = fs.existsSync(log) ? fs.readFileSync(log, 'utf8') : '(tidak dijalankan)';
      add(`${label}: unduhan cocok -> dijalankan "${args}", lalu dihapus`, r.status === 0 && /terpasang di/.test(out(r)) && args === '/S ' + scopeArg && !fs.existsSync(tmpExe(have)), out(r).slice(-110));
    }
    served.body = real;
  } else {
    console.log('INFO jalur sukses dilewati (' + (have ? 'csc.exe .NET Framework 4 tidak ada' : 'aplikasi belum terpasang') + ')');
  }
  fs.rmSync(work, { recursive: true, force: true });

  // 6. Help works without network.
  r = spawnSync(process.execPath, [npmBin, '--help'], { encoding: 'utf8' });
  add('npm: --help', r.status === 0 && /npx piluzero run "tugas"/.test(r.stdout), (r.stdout.split('\n')[1] || '').trim());

  srv.close();
  const ok = checks.every((c) => c[1]);
  console.log(`HASIL ${checks.filter((c) => c[1]).length}/${checks.length} ${ok ? 'PASS' : 'FAIL'}`);
  process.exit(ok ? 0 : 1);
});
