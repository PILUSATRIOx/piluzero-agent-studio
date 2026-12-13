/**
 * Every UI test that needs no real model, one after another (about 15 minutes).   node tests/ui/all.js [--packaged]
 */
'use strict';
const runOne = require('../run-one');
const fs = require('fs');
const path = require('path');
const root = path.resolve(__dirname, '..', '..');
const pass = process.argv.slice(2).filter((a) => a.startsWith('--'));
const tests = ['tests/ui/undef-check.js', 'tests/ui/contract.test.js', 'tests/search.test.js', 'tests/state-store.test.js', 'tests/artifact-parse.test.js', 'tests/web-search.test.js',
  'tests/ui/detect.test.js', 'tests/ui/model-menu.test.js', 'tests/ui/artifact.test.js', 'tests/ui/commands.test.js', 'tests/ui/voice.test.js', 'tests/ui/studio.test.js', 'tests/ui/studio-app.test.js', 'tests/ui/pet.test.js', 'tests/ui/follow-up.test.js', 'tests/ui/click-all.test.js', 'tests/ui/audit.js'];
const logs = path.join(root, 'tests', 'artifacts', 'ui', 'logs');
fs.mkdirSync(logs, { recursive: true });
let bad = 0;
for (const t of tests) {
  const r = runOne([t, ...pass]);
  const out = r.out;
  const ok = (out.match(/^\s*OK\b/gm) || []).length;
  fs.writeFileSync(path.join(logs, path.basename(t, '.js') + '.log'), out);
  const sum = ok ? `${ok} cek` : (out.trim().split(/\r?\n/).pop() || '').slice(0, 120);
  console.log(`${r.ok ? 'LOLOS' : 'GAGAL'} ${t} · ${sum} · ${r.seconds} dtk`);
  if (!r.ok) { bad++; console.log(out.split(/\r?\n/).filter((l) => /GAGAL|Error|CRASH/.test(l)).slice(0, 20).join('\n')); }
}
console.log(bad ? `\n${bad} tes gagal` : '\nSemua tes UI lolos');
process.exit(bad ? 1 : 0);
