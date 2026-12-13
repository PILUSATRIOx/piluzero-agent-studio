// Static checks of the built release before uploading it:
// latest.yml (version, sha512, size) matches the installer, the blockmap exists,
// and the Python core inside the package is byte-identical to the verified out/core-runtime.
// usage: node tests/release/check-dist.js
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '..', '..');
const v = require(path.join(root, 'package.json')).version;
const exe = path.join(root, 'dist', `PILUSZERO-Setup-${v}.exe`);
const checks = [];
const add = (name, ok) => checks.push([name, !!ok]);

if (!fs.existsSync(exe)) {
  console.log(`FAIL installer ${path.relative(root, exe)} belum ada (jalankan npm run dist)`);
  process.exit(1);
}
const yml = fs.readFileSync(path.join(root, 'dist', 'latest.yml'), 'utf8');
const sha = crypto.createHash('sha512').update(fs.readFileSync(exe)).digest('base64');
add(`latest.yml version = package.json (${v})`, new RegExp('^version: ' + v.replace(/\./g, '\\.') + '$', 'm').test(yml));
add('latest.yml sha512 = installer', yml.includes('sha512: ' + sha));
add('latest.yml size = installer', yml.includes('size: ' + fs.statSync(exe).size));
add('blockmap ada', fs.existsSync(exe + '.blockmap'));

const hashes = (dir) => {
  const out = {};
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else out[path.relative(dir, p)] = crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
    }
  };
  if (fs.existsSync(dir)) walk(dir);
  return out;
};
const built = hashes(path.join(root, 'out', 'core-runtime'));
const packed = hashes(path.join(root, 'dist', 'win-unpacked', 'resources', 'core'));
const names = Object.keys(built);
add(`core di paket identik dengan out/core-runtime (${Object.keys(packed).length} file)`,
  names.length > 0 && names.length === Object.keys(packed).length && names.every((k) => packed[k] === built[k]));

// The core says its own version (CLI, doctor): forgotten once for v1.3.0.
const py = path.join(root, 'dist', 'win-unpacked', 'resources', 'core', 'python.exe');
const said = require('child_process').spawnSync(py, ['-B', '-X', 'utf8', '-c', 'import piluzero_core; print(piluzero_core.__version__)'], { encoding: 'utf8' }).stdout || '';
add(`versi core = package.json (${said.trim() || 'tidak terbaca'})`, said.trim() === v);

// The ready-made Rust parts: ripgrep (file search) and oxc (JSX / TSX in the Artifact panel). A .node file only loads
// from outside the archive.
const res = path.join(root, 'dist', 'win-unpacked', 'resources');
const rg = path.join(res, 'bin', 'rg.exe');
const rgOut = fs.existsSync(rg) ? require('child_process').spawnSync(rg, ['--version'], { encoding: 'utf8' }).stdout || '' : '';
add(`ripgrep di paket jalan (${rgOut.split('\n')[0].trim() || 'tidak ada'})`, /^ripgrep \d/.test(rgOut));
const natives = Object.keys(hashes(path.join(res, 'app.asar.unpacked'))).filter((f) => f.endsWith('.node'));
add(`oxc di luar asar (${natives.join(', ') || 'tidak ada'})`, natives.some((f) => /oxc/i.test(f)));

for (const [n, ok] of checks) console.log((ok ? 'PASS ' : 'FAIL ') + n);
process.exit(checks.every((c) => c[1]) ? 0 : 1);
