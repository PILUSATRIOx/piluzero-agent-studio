#!/usr/bin/env node
'use strict';
/**
 * PILUSZERO — quick installer + CLI launcher (Windows).
 *
 *   npx piluzero                 install or update the desktop app (latest GitHub release, sha512-verified)
 *   npx piluzero --silent        same, without the installer window
 *   npx piluzero app             open the desktop app
 *   npx piluzero <command ...>   run the PILUSZERO CLI: doctor, chat, run "...", undo, config, version
 *
 * No dependencies. The installer comes only from the project's GitHub Releases and is checked against the
 * size and sha512 published in latest.yml (the same feed the app's auto-update uses) before it is run.
 */
const crypto = require('crypto');
const fs = require('fs');
const https = require('https');
const http = require('http');
const os = require('os');
const path = require('path');
const { spawn, spawnSync } = require('child_process');

const REPO = 'PILUSATRIOx/piluzero-agent-studio';
const APP_GUID = 'c1561938-bf5f-5b97-9b8d-9a193d51a771'; // electron-builder id of com.pilusatrio.piluzero
// Mirror / test feed: a folder URL that serves latest.yml and the installer named in it.
const FEED = (process.env.PILUZERO_RELEASES_URL || '').replace(/\/+$/, '');
const SELF = require('../package.json');

const say = (s) => process.stderr.write(s + '\n');
const fail = (s) => { say('PILUSZERO: ' + s); process.exit(1); };

// ------------------------------------------------------------------ installed app
function regValue(key, name) {
  const r = spawnSync('reg', ['query', key, '/v', name], { encoding: 'utf8', windowsHide: true });
  if (r.status !== 0) return '';
  const m = r.stdout.match(new RegExp('^\\s*' + name + '\\s+REG_\\w+\\s+(.*)$', 'm'));
  return m ? m[1].trim() : '';
}

// scope: 'user' (HKCU, %LOCALAPPDATA%\Programs) or 'machine' (HKLM, Program Files). A registry entry whose folder
// no longer holds PILUZERO.exe is a leftover and is ignored.
function installed() {
  for (const [hive, scope] of [['HKCU', 'user'], ['HKLM', 'machine']]) {
    const dir = regValue(`${hive}\\Software\\${APP_GUID}`, 'InstallLocation');
    if (dir && fs.existsSync(path.join(dir, 'PILUZERO.exe'))) {
      return { dir, scope, version: regValue(`${hive}\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\${APP_GUID}`, 'DisplayVersion') };
    }
  }
  const dir = path.join(process.env.LOCALAPPDATA || '', 'Programs', 'PILUZERO');
  return fs.existsSync(path.join(dir, 'PILUZERO.exe')) ? { dir, scope: 'user', version: '' } : null;
}

// Silent install arguments. The scope is passed explicitly: left to itself, the NSIS installer turns a silent
// upgrade into an all-users install (with a UAC prompt) whenever HKLM still holds an old InstallLocation, even
// when the working installation is the per-user one.
const silentArgs = (have) => ['/S', have && have.scope === 'machine' ? '/allusers' : '/currentuser'];

const newer = (a, b) => {
  const pa = String(a).split('.').map(Number);
  const pb = String(b).split('.').map(Number);
  for (let i = 0; i < 3; i++) if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) > (pb[i] || 0);
  return false;
};

// ------------------------------------------------------------------ download
function get(url, onResponse, hops = 0) {
  return new Promise((resolve, reject) => {
    const lib = url.startsWith('https:') ? https : http;
    const req = lib.get(url, { headers: { 'User-Agent': `piluzero-installer/${SELF.version}` }, timeout: 60000 }, (res) => {
      if ([301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location) {
        res.resume();
        if (hops > 8) return reject(new Error('terlalu banyak redirect'));
        return resolve(get(new URL(res.headers.location, url).toString(), onResponse, hops + 1));
      }
      if (res.statusCode !== 200) { res.resume(); return reject(new Error(`HTTP ${res.statusCode} untuk ${url}`)); }
      onResponse(res, resolve, reject);
    });
    req.on('timeout', () => req.destroy(new Error('server tidak menjawab (timeout)')));
    req.on('error', reject);
  });
}

const getText = (url) => get(url, (res, resolve, reject) => {
  let s = '';
  res.setEncoding('utf8');
  res.on('data', (c) => { s += c; });
  res.on('end', () => resolve(s));
  res.on('error', reject);
});

function parseFeed(yml) {
  const one = (re) => (yml.match(re) || [])[1];
  const feed = {
    version: one(/^version:\s*['"]?([0-9][^'"\s]*)/m),
    file: (one(/^path:\s*(.+)$/m) || '').trim().replace(/^['"]|['"]$/g, ''),
    sha512: one(/^sha512:\s*(\S+)/m),
    size: Number(one(/^\s+size:\s*(\d+)/m) || 0)
  };
  if (!feed.version || !/^[\w.-]+\.exe$/.test(feed.file) || !feed.sha512 || !feed.size) throw new Error('latest.yml tidak lengkap');
  return feed;
}

function download(url, dest, expect) {
  const part = dest + '.part';
  return get(url, (res, resolve, reject) => {
    const hash = crypto.createHash('sha512');
    const out = fs.createWriteStream(part);
    let got = 0;
    let shown = -1;
    res.on('data', (c) => {
      hash.update(c);
      got += c.length;
      const pct = Math.floor((got / expect.size) * 100);
      if (process.stderr.isTTY && pct !== shown) { shown = pct; process.stderr.write(`\r  mengunduh ${expect.file}  ${pct}%  (${(got / 1048576).toFixed(1)} / ${(expect.size / 1048576).toFixed(1)} MB)`); }
    });
    res.pipe(out);
    res.on('error', reject);
    out.on('error', reject);
    out.on('finish', () => {
      if (process.stderr.isTTY) process.stderr.write('\n');
      const sha = hash.digest('base64');
      if (got !== expect.size || sha !== expect.sha512) {
        fs.rmSync(part, { force: true });
        return reject(new Error(`file unduhan tidak cocok dengan latest.yml (ukuran ${got}/${expect.size}, sha512 ${sha === expect.sha512 ? 'cocok' : 'BEDA'}) — dibatalkan, tidak dijalankan`));
      }
      fs.renameSync(part, dest);
      resolve(dest);
    });
  });
}

// ------------------------------------------------------------------ commands
async function install(opts) {
  const base = FEED || `https://github.com/${REPO}/releases/latest/download`;
  say('PILUSZERO: memeriksa rilis terbaru di GitHub ...');
  const feed = parseFeed(await getText(base + '/latest.yml'));
  const have = installed();
  if (have && have.version && !newer(feed.version, have.version) && !opts.force) {
    say(`PILUSZERO ${have.version} sudah versi terbaru (terpasang di ${have.dir}).`);
    return 0;
  }
  say(have ? `PILUSZERO: memperbarui ${have.version || '(versi lama)'} -> ${feed.version}` : `PILUSZERO: memasang versi ${feed.version}`);
  const dir = path.join(os.tmpdir(), 'piluzero-install');
  fs.mkdirSync(dir, { recursive: true });
  const dest = path.join(dir, feed.file);
  fs.rmSync(dest, { force: true });
  const url = FEED ? `${FEED}/${encodeURIComponent(feed.file)}` : `https://github.com/${REPO}/releases/download/v${feed.version}/${encodeURIComponent(feed.file)}`;
  await download(url, dest, feed);
  say(`  terverifikasi: ukuran ${feed.size} byte + sha512 cocok dengan latest.yml`);
  if (!opts.silent) say('  membuka jendela pemasang PILUSZERO ...');
  else if (have && have.scope === 'machine') say('  memasang tanpa jendela untuk semua pengguna (Windows akan meminta izin admin) ...');
  else say('  memasang tanpa jendela (hanya untuk pengguna ini) ...');
  const code = await new Promise((resolve) => {
    const p = spawn(dest, opts.silent ? silentArgs(have) : [], { stdio: 'ignore', windowsHide: false });
    p.on('error', (e) => { say('  gagal menjalankan pemasang: ' + e.message); resolve(1); });
    p.on('exit', (c) => resolve(c === null ? 1 : c));
  });
  fs.rmSync(dest, { force: true });
  const now = installed();
  if (code !== 0 || !now || (now.version && now.version !== feed.version)) {
    say(`PILUSZERO: pemasangan tidak selesai (kode keluar ${code}${now ? ', versi terpasang ' + (now.version || '?') : ''}).`);
    return 1;
  }
  say(`PILUSZERO ${feed.version} terpasang di ${now.dir}`);
  say('  buka aplikasi : npx piluzero app');
  say('  cek model AI  : npx piluzero doctor');
  say('  agen di CLI   : npx piluzero run "rapikan folder Downloads"');
  return 0;
}

function openApp() {
  const have = installed();
  if (!have) fail('aplikasi belum terpasang. Jalankan: npx piluzero');
  spawn(path.join(have.dir, 'PILUZERO.exe'), [], { detached: true, stdio: 'ignore' }).unref();
  say('PILUSZERO dibuka.');
  return 0;
}

function runCli(args) {
  const have = installed();
  if (!have) fail('aplikasi belum terpasang. Jalankan dulu: npx piluzero');
  const python = path.join(have.dir, 'resources', 'core', 'python.exe');
  if (!fs.existsSync(python)) fail(`versi terpasang (${have.version || 'lama'}) belum punya CLI. Perbarui dulu: npx piluzero`);
  // Same as resources\core\piluzero.cmd, without cmd.exe re-parsing the arguments.
  const p = spawn(python, ['-B', '-X', 'utf8', '-m', 'piluzero_core', ...args], { stdio: 'inherit' });
  p.on('error', (e) => fail(e.message));
  p.on('exit', (c) => process.exit(c === null ? 1 : c));
  return null;
}

function help() {
  const have = installed();
  process.stdout.write([
    `piluzero ${SELF.version} — pemasang cepat + peluncur CLI PILUSZERO (Windows)`,
    `aplikasi terpasang: ${have ? (have.version || '?') + '  ' + have.dir : 'belum'}`,
    '',
    '  npx piluzero                 pasang / perbarui aplikasi desktop (rilis GitHub terbaru, sha512 diverifikasi)',
    '  npx piluzero --silent        sama, tanpa jendela pemasang',
    '  npx piluzero --force         pasang ulang walau sudah versi terbaru',
    '  npx piluzero app             buka aplikasi desktop',
    '  npx piluzero doctor --ping   cek 9Router / Ollama / LM Studio + uji model',
    '  npx piluzero chat            percakapan agen di terminal',
    '  npx piluzero run "tugas"     agen otonom mengerjakan satu tugas di folder ini',
    '  npx piluzero undo            batalkan perubahan file terakhir dari agen',
    '',
    `  https://github.com/${REPO}`,
    ''
  ].join('\n'));
  return 0;
}

async function main(argv) {
  if (process.platform !== 'win32') fail('saat ini PILUSZERO hanya tersedia untuk Windows.');
  const flags = new Set(argv.filter((a) => /^--(silent|force)$/.test(a)));
  const rest = argv.filter((a) => !flags.has(a));
  const cmd = rest[0] || '';
  if (cmd === '' || cmd === 'install' || cmd === 'update') return install({ silent: flags.has('--silent'), force: flags.has('--force') });
  if (cmd === 'app') return openApp();
  if (cmd === 'help' || cmd === '--help' || cmd === '-h') return help();
  return runCli(argv);
}

main(process.argv.slice(2)).then((code) => { if (code !== null && code !== undefined) process.exitCode = code; }, (e) => fail(e.message));
