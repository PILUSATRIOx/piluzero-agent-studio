/**
 * Runs one test program. A window of a test is an ordinary window on somebody's screen: when it was minimized or hidden
 * by the person at the computer, a failure says nothing about the app. The recorder in tests/ui/lib.js proves that
 * ("TERGANGGU dari luar"), and only then the test is run again, at most twice, and it is said.
 */
'use strict';
const { spawnSync } = require('child_process');
const path = require('path');
const root = path.resolve(__dirname, '..');
module.exports = function runOne(args) {
  const t0 = Date.now();
  let again = 0;
  for (;;) {
    const r = spawnSync(process.execPath, args, { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
    const out = (r.stdout || '') + (r.stderr || '');
    const outside = (out.match(/TERGANGGU dari luar[^\r\n]*/) || [''])[0];
    if (r.status !== 0 && outside && again < 2) { again++; console.log(`      ${args[0]}: ${outside}, diulang (${again})`); continue; }
    return { ok: r.status === 0, out, seconds: ((Date.now() - t0) / 1000).toFixed(0) };
  }
};
