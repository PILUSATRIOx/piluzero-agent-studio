/**
 * Every UI test that needs no real model, one after another (about 15 minutes).   node tests/ui/all.js [--packaged]
 */
'use strict';
const { spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const root = path.resolve(__dirname, '..', '..');
const pass = process.argv.slice(2).filter((a) => a.startsWith('--'));
const tests = ['tests/ui/undef-check.js', 'tests/search.test.js', 'tests/state-store.test.js', 'tests/artifact-parse.test.js', 'tests/web-search.test.js',
  'tests/ui/model-menu.test.js', 'tests/ui/artifact.test.js', 'tests/ui/commands.test.js', 'tests/ui/voice.test.js', 'tests/ui/studio.test.js', 'tests/ui/studio-app.test.js', 'tests/ui/pet.test.js', 'tests/ui/follow-up.test.js', 'tests/ui/click-all.test.js', 'tests/ui/audit.js'];
const logs = path.join(root, 'tests', 'artifacts', 'ui', 'logs');
fs.mkdirSync(logs, { recursive: true });
let bad = 0;
for (const t of tests) {
  const t0 = Date.now();
  const r = spawnSync(process.execPath, [t, ...pass], { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  const out = (r.stdout || '') + (r.stderr || '');
  const ok = (out.match(/^\s*OK\b/gm) || []).length;
  fs.writeFileSync(path.join(logs, path.basename(t, '.js') + '.log'), out);
  const sum = ok ? `${ok} cek` : (out.trim().split(/\r?\n/).pop() || '').slice(0, 120);
  console.log(`${r.status === 0 ? 'LOLOS' : 'GAGAL'} ${t} · ${sum} · ${((Date.now() - t0) / 1000).toFixed(0)} dtk`);
  if (r.status !== 0) { bad++; console.log(out.split(/\r?\n/).filter((l) => /GAGAL|Error|CRASH/.test(l)).slice(0, 20).join('\n')); }
}
console.log(bad ? `\n${bad} tes gagal` : '\nSemua tes UI lolos');
process.exit(bad ? 1 : 0);
