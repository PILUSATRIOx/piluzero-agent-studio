/**
 * The gate before every build: everything that does not depend on a model's mood, in about 12 minutes, on the source tree.
 * All of it must pass. Only then is it worth building the installer and spending an hour with real models.
 *   npm run check               all steps
 *   npm run check -- --new=N    also repeats the fast UI tests N times (a test that passes only sometimes is not a test)
 */
'use strict';
const runOne = require('./run-one');
const times = Number((process.argv.find((a) => a.startsWith('--new=')) || '').slice(6)) || 1;
const steps = [
  ['nama tak dikenal', ['tests/ui/undef-check.js']],
  ['kontrak fitur', ['tests/ui/contract.test.js'], times],
  ['unit test core', ['tests/python.js', '-m', 'unittest', 'discover', '-s', 'core/tests']],
  ['paritas dua mesin', ['tests/core-parity.js']],
  ['deteksi server', ['tests/ui/detect.test.js'], times],
  ['pemeriksaan jawaban', ['tests/ui/follow-up.test.js']],
  ['aksi studio', ['tests/ui/studio.test.js'], times],
  ['aksi aplikasi', ['tests/ui/studio-app.test.js'], times],
  ['pet', ['tests/ui/pet.test.js'], times],
  ['monitor', ['tests/monitor-fit.js'], times],
  ['tata letak', ['tests/layout-stress.js']]
];
let bad = 0;
for (const [name, args, n] of steps) {
  for (let i = 1; i <= (n || 1); i++) {
    const r = runOne(args);
    console.log(`${r.ok ? 'LOLOS' : 'GAGAL'} ${name}${n > 1 ? ` ${i}/${n}` : ''} · ${r.seconds} dtk`);
    if (!r.ok) { bad++; console.log(r.out.split(/\r?\n/).filter((l) => !/^\s*(OK|PASS)\b/.test(l) && /GAGAL|FAIL|Error|ERROR/.test(l)).slice(0, 12).map((l) => '   ' + l.slice(0, 400)).join('\n')); }
  }
}
console.log(bad ? `\n${bad} GAGAL: jangan build dulu` : '\nSemua lolos: siap build');
process.exit(bad ? 1 : 0);
