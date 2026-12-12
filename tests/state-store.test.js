/** The saved state of the studio: no size limit, atomic, survives a damaged file. node tests/state-store.test.js */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { StateStore } = require('../src/state-store');
let bad = 0;
const check = (n, ok, x) => { if (!ok) bad++; console.log(`${ok ? 'OK   ' : 'GAGAL'} ${n}${x ? '  ' + x : ''}`); };
(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pz-state-'));
  const quiet = { warn() {} };
  const s = new StateStore(dir, quiet);
  check('awal: belum ada', s.load() === null);
  const big = JSON.stringify({ a: 'x'.repeat(30e6) });
  const t0 = Date.now();
  await s.save(big);
  check('30 juta karakter tersimpan (localStorage berhenti di 5 juta)', s.load() === big, `${Date.now() - t0} ms`);
  const all = [];
  for (let i = 0; i <= 200; i++) all.push(s.save(JSON.stringify({ i })));
  await Promise.all(all);
  check('200 simpanan beruntun: yang terakhir menang', JSON.parse(s.load()).i === 200);
  let wrong = 0;
  for (let i = 0; i < 40; i++) {
    const p = s.save(JSON.stringify({ v: 'lama', pad: 'y'.repeat(200000) }));
    if (i % 2) await new Promise((r) => setImmediate(r));
    s.saveSync(JSON.stringify({ v: 'baru' }));
    await p;
    if (JSON.parse(fs.readFileSync(s.file, 'utf8')).v !== 'baru') wrong++;
  }
  check('menutup aplikasi saat simpanan lama masih berjalan', wrong === 0, `${wrong} dari 40 salah`);
  new StateStore(dir, quiet).load(); // a normal start keeps a copy
  fs.writeFileSync(s.file, '{"v":"ba');
  check('file rusak: cadangan dipakai', JSON.parse(new StateStore(dir, quiet).load()).v === 'baru');
  fs.rmSync(dir, { recursive: true, force: true });
  console.log(bad ? `\n${bad} gagal` : '\nSemua lolos');
  process.exit(bad ? 1 : 0);
})();
