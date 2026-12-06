/**
 * npm run build:core — builds out/core-runtime (bundled into the installer as resources/core) and proves it works.
 *
 * Python used for the build: PILUZERO_PYTHON, else `py -3.14`, else `python` (64-bit CPython 3.13+).
 * After assembling, the runtime is checked in isolation: version, every module of the core imports,
 * ssl / ctypes / decimal load, sys.path holds only the bundled files, and `serve --stdio` answers a
 * JSON-RPC handshake exactly as the desktop app will use it.
 */
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const root = path.resolve(__dirname, '..');
const out = path.join(root, 'out', 'core-runtime');

function findPython() {
  const tries = process.env.PILUZERO_PYTHON ? [[process.env.PILUZERO_PYTHON, []]] : [['py', ['-3.14']], ['python', []], ['py', ['-3']]];
  for (const [cmd, pre] of tries) {
    const r = spawnSync(cmd, [...pre, '-c', 'import sys,struct;print(sys.version_info[0],sys.version_info[1],struct.calcsize("P")*8,sys.executable)'], { encoding: 'utf8' });
    if (r.status !== 0 || !r.stdout) continue;
    const [maj, min, bits, ...exe] = r.stdout.trim().split(' ');
    if (+maj === 3 && +min >= 13 && +bits === 64) return { cmd, pre, version: `${maj}.${min}`, exe: exe.join(' ') };
  }
  throw new Error('Python 3.13+ 64-bit tidak ditemukan (set PILUZERO_PYTHON).');
}

function run(cmd, args, opts) {
  const r = spawnSync(cmd, args, { encoding: 'utf8', ...opts });
  if (r.status !== 0) throw new Error(`${path.basename(cmd)} ${args.join(' ')} gagal (${r.status}):\n${r.stdout || ''}${r.stderr || ''}`);
  return r.stdout;
}

const py = findPython();
console.log(`[build-core] Python ${py.version}: ${py.exe}`);
run(py.cmd, [...py.pre, '-I', '-X', 'utf8', path.join(__dirname, 'build_core_runtime.py'), out], { stdio: 'inherit' });

// ---------------------------------------------------------------- verification (isolated, no system Python)
const exe = path.join(out, 'python.exe');
const env = { SystemRoot: process.env.SystemRoot, PATH: path.join(process.env.SystemRoot || 'C:\\Windows', 'System32'), TEMP: process.env.TEMP, TMP: process.env.TMP, APPDATA: process.env.APPDATA, USERPROFILE: process.env.USERPROFILE };
const version = run(exe, ['-B', '-X', 'utf8', '-m', 'piluzero_core', 'version'], { env, cwd: out }).trim();
console.log('[build-core] ' + version);
const probe = [
  'import sys, os, ssl, ctypes, decimal, json, http.client, concurrent.futures, zipfile',
  'import piluzero_core, pkgutil, importlib',
  'mods = [m.name for m in pkgutil.iter_modules(piluzero_core.__path__) if m.name != "__main__"]',
  '[importlib.import_module("piluzero_core." + m) for m in mods]',
  'here = os.path.dirname(sys.executable)',
  'bad = [p for p in sys.path if not os.path.normcase(os.path.abspath(p)).startswith(os.path.normcase(here))]',
  'assert not bad, ("sys.path bocor ke luar runtime", bad)',
  'assert not any("site-packages" in p for p in sys.path)',
  'assert ssl.create_default_context().cert_store_stats()["x509_ca"] > 0',
  'assert len(mods) >= 15, mods',
  'print(len(mods), ssl.OPENSSL_VERSION)'
].join('\n');
const probed = run(exe, ['-B', '-X', 'utf8', '-c', probe], { env, cwd: out }).trim();
console.log(`[build-core] ${probed.split(' ')[0]} modul core termuat · ${probed.split(' ').slice(1).join(' ')} · sys.path terisolasi`);

const hs = spawnSync(exe, ['-B', '-X', 'utf8', '-u', '-m', 'piluzero_core', 'serve', '--stdio'], {
  env, cwd: out, encoding: 'utf8', timeout: 20000,
  input: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'core.hello', params: {} }) + '\n'
});
const lines = String(hs.stdout || '').trim().split('\n').map((l) => JSON.parse(l));
const ready = lines.find((m) => m.method === 'core.ready');
const hello = lines.find((m) => m.id === 1);
if (hs.status !== 0 || !ready || !hello || !hello.result || hello.result.bundled !== true) {
  throw new Error('handshake serve --stdio gagal: ' + JSON.stringify({ status: hs.status, stdout: hs.stdout, stderr: hs.stderr }));
}
console.log(`[build-core] serve --stdio OK: core.ready + core.hello (bundled=${hello.result.bundled}, Python ${hello.result.python})`);
fs.writeFileSync(path.join(out, 'BUILD-INFO.txt'), `${version}\nDibangun dari ${py.exe}\n${new Date().toISOString()}\n`);
