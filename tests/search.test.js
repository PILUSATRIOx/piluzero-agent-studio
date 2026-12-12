/**
 * File search: ripgrep and both reserve engines (JavaScript, Python) must give the same answers.
 *
 *   node tests/search.test.js      (PILUZERO_PYTHON = python.exe when `python` is not on PATH)
 */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pz-search-'));
const put = (rel, body) => { const f = path.join(dir, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, body); };
put('a.js', 'const KUNCI_A = 1;\n// kunci_a lagi\n');
put('src/b.ts', 'import x from "./a";\nexport const z = "KUNCI_A é ü 漢字";\n');
put('src/deep/er/c.js', 'x\n\n\nKUNCI_A(1)\n');
put('src/foo bar [1].md', 'kunci_a di markdown\n');
put('node_modules/lib/x.js', 'KUNCI_A jangan ketemu\n');
put('.git/config', 'KUNCI_A jangan ketemu\n');
put('.env.contoh', 'KUNCI_A=1\n');
put('.gitignore', 'diabaikan/\n');
put('diabaikan/d.js', 'KUNCI_A tetap ketemu walau ada di .gitignore\n');
put('gambar.bin', Buffer.concat([Buffer.from('KUNCI_A'), Buffer.from([0, 1, 2, 0]), Buffer.alloc(50)]));
put('besar.txt', 'KUNCI_A\n' + 'x'.repeat(2 * 1024 * 1024 + 10));
fs.mkdirSync(path.join(dir, 'folder-kosong'));

const FIND = [['*.js'], ['*b*'], ['src/**/*.js'], ['folder-kosong'], ['*.{md,ts}'], ['tidak-ada*'], ['**/er'], ['*', 3]];
const GREP = [
  ['kunci_a', {}], ['kunci_a', { caseSensitive: true }], ['KUNCI_A', { glob: '*.js' }], ['KUNCI_A', { glob: 'src/**/*.js' }],
  ['KUNCI_A\\(\\d\\)', { regex: true }], ['KUNCI(?=_A\\()', { regex: true }], ['漢字', {}], ['a.b', {}], ['tidak-ada', {}], ['KUNCI_A', { limit: 2 }]
];

const runner = `
const S = require(${JSON.stringify(path.join(ROOT, 'src', 'files', 'search.js'))});
(async () => {
  const out = { rg: !!S.rgPath(), find: [], grep: [] };
  for (const [p, limit] of ${JSON.stringify(FIND)}) out.find.push(await S.findFiles(${JSON.stringify(dir)}, p, { limit }));
  for (const [q, o] of ${JSON.stringify(GREP)}) out.grep.push(await S.grepFiles(${JSON.stringify(dir)}, q, o));
  out.one = await S.grepFiles(${JSON.stringify(path.join(dir, 'a.js'))}, 'kunci_a', {});
  process.stdout.write(JSON.stringify(out));
})();`;
const pyRunner = `
import sys, json
sys.path.insert(0, ${JSON.stringify(path.join(ROOT, 'core'))})
from piluzero_core import search as S
d = ${JSON.stringify(dir)}
out = {'rg': bool(S.rg_path()), 'find': [], 'grep': []}
for a in json.loads(${JSON.stringify(JSON.stringify(FIND))}):
    out['find'].append(S.find_files(d, a[0], a[1] if len(a) > 1 else None))
for q, o in json.loads(${JSON.stringify(JSON.stringify(GREP))}):
    out['grep'].append(S.grep_files(d, q, o.get('glob'), o.get('regex', False), o.get('caseSensitive', False), o.get('limit')))
out['one'] = S.grep_files(${JSON.stringify(path.join(dir, 'a.js'))}, 'kunci_a')
sys.stdout.reconfigure(encoding='utf-8')
print(json.dumps(out, ensure_ascii=False))`;
const run = (cmd, args, env) => {
  const r = spawnSync(cmd, args, { encoding: 'utf8', env: { ...process.env, ...env }, maxBuffer: 1 << 26 });
  if (r.status !== 0) throw new Error(`${cmd} gagal: ${r.stderr || r.error}`);
  return JSON.parse(r.stdout);
};
const py = require('./python')();
const engines = {
  'JS + ripgrep': run(process.execPath, ['-e', runner], { PILUZERO_RG: '' }),
  'JS cadangan': run(process.execPath, ['-e', runner], { PILUZERO_RG: 'off' }),
  'Python + ripgrep': run(py, ['-X', 'utf8', '-c', pyRunner], { PILUZERO_RG: '' }),
  'Python cadangan': run(py, ['-X', 'utf8', '-c', pyRunner], { PILUZERO_RG: 'off' })
};
fs.rmSync(dir, { recursive: true, force: true });

let bad = 0;
const check = (name, ok, extra) => { if (!ok) bad++; console.log(`${ok ? 'OK   ' : 'GAGAL'} ${name}${ok ? '' : '  ' + (extra || '')}`); };
const rel = (p) => path.relative(dir, p).replace(/\\/g, '/');
check('ripgrep dipakai bila ada, cadangan bila dimatikan', engines['JS + ripgrep'].rg && engines['Python + ripgrep'].rg && !engines['JS cadangan'].rg && !engines['Python cadangan'].rg);
// What a person expects, then: every engine agrees with it.
const WANT_FIND = [
  ['a.js', 'diabaikan/d.js', 'src/deep/er/c.js'], ['.gitignore|x'], ['src/deep/er/c.js'], ['folder-kosong'], ['src/b.ts', 'src/foo bar [1].md'], [], ['src/deep/er'], null];
WANT_FIND[1] = null;
const sortKey = (a) => [...a].sort();
for (const [name, e] of Object.entries(engines)) {
  FIND.forEach(([p, limit], i) => {
    const got = sortKey(e.find[i].matches.map((m) => rel(m.path)));
    if (limit) { check(`${name}: find ${p} batas ${limit}`, got.length === limit && e.find[i].truncated, JSON.stringify(e.find[i])); return; }
    const want = WANT_FIND[i] ? sortKey(WANT_FIND[i]) : sortKey(engines['JS cadangan'].find[i].matches.map((m) => rel(m.path)));
    check(`${name}: find ${p}`, JSON.stringify(got) === JSON.stringify(want) && !e.find[i].truncated, JSON.stringify({ got, want, t: e.find[i].truncated }));
  });
  GREP.forEach(([q, o], i) => {
    const key = (x) => sortKey(x.matches.map((m) => `${rel(m.path)}:${m.line}:${m.text}`));
    const got = key(e.grep[i]);
    if (o.limit) { check(`${name}: grep ${q} batas ${o.limit}`, got.length === o.limit && e.grep[i].truncated, JSON.stringify(e.grep[i])); return; }
    const want = key(engines['JS cadangan'].grep[i]);
    check(`${name}: grep ${q} ${JSON.stringify(o)}`, JSON.stringify(got) === JSON.stringify(want) && !e.grep[i].truncated, JSON.stringify({ got, want }));
  });
  const all = e.grep[0].matches.map((m) => rel(m.path));
  check(`${name}: node_modules, .git, file biner dan file > 2 MB tidak ikut; .gitignore tidak menyembunyikan file`,
    !all.some((p) => /node_modules|^\.git\/|gambar\.bin|besar\.txt/.test(p)) && all.includes('diabaikan/d.js') && all.includes('.env.contoh') && all.includes('src/foo bar [1].md'), all.join(', '));
  check(`${name}: grep satu file`, e.one.matches.length === 2 && e.one.filesSearched === 1, JSON.stringify(e.one));
}
console.log(bad ? `\n${bad} GAGAL` : '\nSemua lolos');
process.exit(bad ? 1 : 0);
