// Scans every file git would commit (tracked + untracked, not ignored) for secrets and personal data.
// Prints only file names and rule names, never the matched values.
// usage: node tests/release/secret-scan.js [repo]   (NINEROUTER_KEY in env adds an exact-key check)
// The owner's e-mail and Windows user name are read at run time (git config / OS), never written here.
const { execFileSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const repo = path.resolve(process.argv[2] || path.join(__dirname, '..', '..'));
const key = process.env.NINEROUTER_KEY || '';
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const files = execFileSync('git', ['ls-files', '-co', '--exclude-standard', '-z'], { cwd: repo, encoding: 'utf8', maxBuffer: 64 << 20 })
  .split('\0').filter(Boolean);
const rules = [
  ['openai-style key', /\bsk-[A-Za-z0-9_-]{20,}/],
  ['anthropic key', /sk-ant-[A-Za-z0-9_-]{10,}/],
  ['github token', /\b(ghp|gho|ghs|ghu|github_pat)_[A-Za-z0-9_]{20,}/],
  ['google api key', /AIza[0-9A-Za-z_-]{30,}/],
  ['aws key', /AKIA[0-9A-Z]{16}/],
  ['private key block', /-----BEGIN [A-Z ]*PRIVATE KEY-----/],
  ['bearer literal', /Bearer\s+[A-Za-z0-9._-]{24,}/]
];
let email = '';
try { email = execFileSync('git', ['config', 'user.email'], { cwd: repo, encoding: 'utf8' }).trim(); } catch (_) {}
if (email) rules.push(['owner e-mail', new RegExp(esc(email), 'i')]);
const user = (() => { try { return os.userInfo().username; } catch (_) { return ''; } })();
if (user) rules.push(['user profile path', new RegExp('[A-Z]:[\\\\/]+Users[\\\\/]+' + esc(user) + '(?![A-Za-z0-9])', 'i')]);

let hits = 0;
let scanned = 0;
for (const f of files) {
  let buf;
  try { buf = fs.readFileSync(path.join(repo, f)); } catch (_) { continue; }
  scanned++;
  if (key && buf.includes(Buffer.from(key))) { console.log('HIT 9router-key  ' + f); hits++; }
  const text = buf.toString('utf8');
  for (const [name, re] of rules) if (re.test(text)) { console.log('HIT ' + name + '  ' + f); hits++; }
}
console.log(`scanned ${scanned} files · 9Router key check: ${key ? 'ya' : 'TIDAK (NINEROUTER_KEY kosong)'} · e-mail check: ${email ? 'ya' : 'tidak'} · hits: ${hits}`);
process.exit(hits ? 1 : 0);
