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

for (const [n, ok] of checks) console.log((ok ? 'PASS ' : 'FAIL ') + n);
process.exit(checks.every((c) => c[1]) ? 0 : 1);
