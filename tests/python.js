/** The Python of this computer for the tests. `python` on PATH can be the Microsoft Store stub, which runs nothing. */
'use strict';
const { spawnSync } = require('child_process');
const path = require('path');
module.exports = function findPython() {
  const tries = [[process.env.PILUZERO_PYTHON], ['python'], ['py', '-3'], ['python3'], [path.join(__dirname, '..', 'out', 'core-runtime', 'python.exe')]];
  for (const [cmd, ...pre] of tries) {
    if (!cmd) continue;
    const r = spawnSync(cmd, [...pre, '-c', 'import sys; print(sys.executable)'], { encoding: 'utf8', windowsHide: true });
    if (r.status === 0 && r.stdout.trim()) return r.stdout.trim();
  }
  throw new Error('Python 3 tidak ditemukan. Pasang Python atau isi PILUZERO_PYTHON dengan path python.exe.');
};
if (require.main === module) { // node tests/python.js -m unittest …   runs that Python
  const r = spawnSync(module.exports(), process.argv.slice(2), { stdio: 'inherit' });
  process.exit(r.status === null ? 1 : r.status);
}
