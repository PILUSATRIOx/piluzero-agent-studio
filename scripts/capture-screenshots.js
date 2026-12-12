// Regenerates the README screenshots in docs/screenshots/ from the REAL app and CLI — no mock model, no staged
// replies: the packaged app (dist/win-unpacked) with a temporary profile, a real model through 9Router, and small
// demo projects under C:\PILUSZERO-Demo (removed afterwards). Every agent task is checked by running the project's
// tests ourselves; a run that did not really fix the bug is retried, never pictured. Before an image is kept, the
// visible text is checked for the Windows user name, the API key and C:\Users paths.
//
// usage: node scripts/capture-screenshots.js [ui|cli|all]     (NINEROUTER_KEY in env; never printed or stored)
//        env MODEL (default best-reasoning), NINEROUTER_URL (default http://localhost:20128/v1)
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn, spawnSync } = require('child_process');

const root = path.resolve(__dirname, '..');
const outDir = path.join(root, 'docs', 'screenshots');
const DEMO = 'C:\\PILUSZERO-Demo';
const MARK = path.join(DEMO, '.piluzero-demo');
const which = process.argv[2] || 'all';
const key = process.env.NINEROUTER_KEY || '';
const model = process.env.MODEL || 'best-reasoning';
const endpoint = process.env.NINEROUTER_URL || 'http://localhost:20128/v1';
const user = os.userInfo().username;
if (!key) { console.error('NINEROUTER_KEY belum di-set'); process.exit(2); }

const red = (s) => String(s == null ? '' : s).split(key).join('[KEY]');
const log = (s) => console.log(red(s).split(user).join('<user>'));

// Anything private on screen fails the capture.
function privacyProblems(text) {
  const t = String(text || '');
  const out = [];
  if (t.includes(key)) out.push('API key');
  // As a whole word: a user name may also be part of an unrelated public word (brand names and the like).
  if (user && new RegExp(`(^|[^\\p{L}\\p{N}_])${user.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}($|[^\\p{L}\\p{N}_])`, 'iu').test(t)) out.push('nama user Windows');
  if (/[A-Z]:\\Users\\/i.test(t)) out.push('path C:\\Users');
  if (/@[a-z0-9-]+\.(com|net|org|id)\b/i.test(t)) out.push('alamat email');
  return out;
}

// ------------------------------------------------------------------ demo projects
function makeProject(dir) {
  fs.mkdirSync(path.join(dir, 'src'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'src', 'diskon.js'), [
    '// Harga setelah diskon persen, dibulatkan ke rupiah terdekat.',
    'function hargaDiskon(harga, persen) {',
    '  return Math.round(harga - harga * persen);',
    '}',
    '',
    '// Total belanja: jumlah (harga x qty) tiap item, lalu diskon.',
    'function totalBelanja(items, persen) {',
    '  const subtotal = items.reduce((s, it) => s + it.harga * it.qty, 0);',
    '  return hargaDiskon(subtotal, persen);',
    '}',
    '',
    'module.exports = { hargaDiskon, totalBelanja };',
    ''
  ].join('\n'));
  fs.writeFileSync(path.join(dir, 'test.js'), [
    "const { hargaDiskon, totalBelanja } = require('./src/diskon');",
    'const kasus = [',
    "  ['hargaDiskon(100000, 10)', () => hargaDiskon(100000, 10), 90000],",
    "  ['hargaDiskon(250000, 20)', () => hargaDiskon(250000, 20), 200000],",
    "  ['hargaDiskon(80000, 0)', () => hargaDiskon(80000, 0), 80000],",
    "  ['totalBelanja(kopi x2 + roti x3, 10)', () => totalBelanja([{ harga: 25000, qty: 2 }, { harga: 12000, qty: 3 }], 10), 77400]",
    '];',
    'let gagal = 0;',
    'for (const [nama, f, harap] of kasus) {',
    '  const hasil = f();',
    '  if (hasil !== harap) { gagal++; console.log(`GAGAL ${nama} = ${hasil}, seharusnya ${harap}`); }',
    '}',
    "console.log(gagal ? 'TES GAGAL' : 'SEMUA TES PASS');",
    'process.exitCode = gagal ? 1 : 0;',
    ''
  ].join('\n'));
}

function testsPass(dir) {
  const r = spawnSync(process.execPath, ['test.js'], { cwd: dir, encoding: 'utf8' });
  return (r.stdout || '').trim() === 'SEMUA TES PASS' && r.status === 0;
}

function prepareDemoRoot() {
  if (fs.existsSync(DEMO)) {
    if (!fs.existsSync(MARK)) { console.error(`${DEMO} sudah ada dan bukan folder demo PILUSZERO — dibatalkan`); process.exit(2); }
    fs.rmSync(DEMO, { recursive: true, force: true });
  }
  fs.mkdirSync(DEMO, { recursive: true });
  fs.writeFileSync(MARK, 'folder demo sementara scripts/capture-screenshots.js\n');
}

const task = (where) => `Perbaiki bug di ${where}: node test.js gagal. Cari penyebabnya di kode sumber lalu perbaiki (jangan ubah test.js) sampai node test.js menampilkan SEMUA TES PASS.`;
const TASK = task('proyek ini');

// ------------------------------------------------------------------ desktop app
async function captureUi() {
  const { _electron: electron } = require(path.join(root, 'node_modules', 'playwright-core'));
  const exe = path.join(root, 'dist', 'win-unpacked', 'PILUZERO.exe');
  if (!fs.existsSync(exe)) throw new Error('dist/win-unpacked belum ada — jalankan npm run dist dulu');
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'pz-shots-'));
  const app = await electron.launch({ executablePath: exe, args: [`--user-data-dir=${userData}`], env: { ...process.env, NINEROUTER_KEY: '', PILUZERO_E2E: '1' } });
  try {
    const win = await app.firstWindow();
    await win.waitForFunction(() => typeof state !== 'undefined' && document.getElementById('pz-intro-overlay').classList.contains('is-hidden'), null, { timeout: 30000 });
    await app.evaluate(({ BrowserWindow }) => { const bw = BrowserWindow.getAllWindows()[0]; if (bw.isMaximized()) bw.unmaximize(); bw.setContentSize(1440, 900); bw.center(); });
    // Connect the way a user does: the app detects 9Router, asks for its key, and "Hubungkan" checks the key with
    // 9Router, stores it and tests a model with a real request (pzAI.connectWithKey is that button's handler).
    await win.waitForFunction(() => window.pzAI && ['needs-key', 'connected', 'none', 'error'].includes(window.pzAI.status.kind), null, { timeout: 60000 });
    const conn = await win.evaluate(async ([k, m]) => {
      // Approval cards also raise a Windows notification when the window is not focused; not wanted while capturing.
      window.Notification = function () {};
      switchView('chat');
      let ok = window.pzAI.isConnected() && state.config.provider === '9router';
      if (!ok) ok = await window.pzAI.connectWithKey('9router', k);
      if (ok && state.config.activeModel !== m) { state.config.activeModel = m; safeSave(state); renderModelPicker(); }
      return { ok, kind: window.pzAI.status.kind, provider: state.config.provider, model: state.config.activeModel, chain: state.config.fallbackChain };
    }, [key, model]);
    log(`koneksi: ${JSON.stringify(conn)}`);
    if (!conn.ok || conn.provider !== '9router') throw new Error('aplikasi tidak terhubung ke 9Router');
    await win.waitForFunction(() => window.pzCore && window.pzAI.httpReady(), null, { timeout: 30000 }).catch(() => {});
    await win.waitForTimeout(1500);

    const shoot = async (name) => {
      await win.waitForFunction(() => !document.querySelector('.toast, #toast-container > *'), null, { timeout: 8000 }).catch(() => {});
      const text = await win.evaluate(() => document.body.innerText + '\n' + [...document.querySelectorAll('input, textarea')].map((e) => e.value).join('\n'));
      const bad = privacyProblems(text);
      if (bad.length) {
        // Which lines (redacted by log()) — the frame itself is never written.
        const lines = text.split('\n').filter((l) => privacyProblems(l).length).slice(0, 3).map((l) => l.trim().slice(0, 160));
        log(`  ${name}: frame ditolak, terlihat ${bad.join(', ')}: ${JSON.stringify(lines)}`);
        return null;
      }
      return { name, buf: await win.screenshot({ scale: 'css' }) };
    };
    const save = (shot) => {
      if (!shot) throw new Error('tidak ada frame yang lolos pemeriksaan privasi');
      fs.writeFileSync(path.join(outDir, shot.name), shot.buf);
      log(`  simpan docs/screenshots/${shot.name} (${shot.buf.length} byte)`);
    };
    const setMode = async (m) => { await win.click('#exec-mode-btn'); await win.click(`[data-exec-opt="${m}"]`); await win.waitForTimeout(3500); };
    const send = async (text) => {
      if (await win.evaluate(() => getActiveThread().messages.length > 0)) { await win.click('#new-chat-btn'); await win.waitForTimeout(400); }
      const before = await win.evaluate(() => getActiveThread().messages.length);
      await win.fill('#prompt-input', text);
      await win.click('#send-btn');
      return before;
    };
    const done = (before) => win.waitForFunction((n) => getActiveThread().messages.length >= n + 2 && !isStreaming && !(window.pzApproval && window.pzApproval.pending()), before, { timeout: 900000, polling: 500 });

    // 1. Start screen.
    save(await shoot('app-start.png'));

    // 2. Turbo: the agent fixes a real bug on its own (plan, read, edit, run tests, verify).
    for (let attempt = 1; attempt <= 3; attempt++) {
      const dir = path.join(DEMO, 'toko-diskon');
      fs.rmSync(dir, { recursive: true, force: true });
      makeProject(dir);
      await setMode('turbo');
      const t0 = Date.now();
      const before = await send(task(dir));
      await done(before);
      const ok = testsPass(dir);
      log(`UI turbo percobaan ${attempt}: ${ok ? 'tes nyata PASS' : 'tes nyata GAGAL'} · ${Math.round((Date.now() - t0) / 1000)} dtk`);
      if (!ok) continue;
      // Frame the agent's work: open its activity panel (a real click on the summary) and scroll it to the top.
      await win.waitForTimeout(800);
      const panel = win.locator('#chat-container details.pz-tl').last();
      if (await panel.count()) {
        if (!(await panel.evaluate((d) => d.open))) await panel.locator(':scope > summary').click();
        await panel.evaluate((d) => { const sc = document.getElementById('chat-scroll'); sc.scrollTop += d.getBoundingClientRect().top - sc.getBoundingClientRect().top - 96; });
      } else log('  panel aktivitas agen tidak ditemukan');
      await win.waitForTimeout(600);
      save(await shoot('app-agent-turbo.png'));
      break;
    }

    // 3. Tanya: every write / command waits for an approval card (the edit card shows the diff).
    for (let attempt = 1; attempt <= 3; attempt++) {
      const dir = path.join(DEMO, 'toko-diskon-tanya');
      fs.rmSync(dir, { recursive: true, force: true });
      makeProject(dir);
      await setMode('ask');
      const before = await send(task(dir));
      let card = null;
      const kinds = [];
      for (;;) {
        const phase = await win.waitForFunction((n) => {
          if (window.pzApproval && window.pzApproval.pending()) return 'card';
          return getActiveThread().messages.length >= n + 2 && !isStreaming ? 'done' : false;
        }, before, { timeout: 900000, polling: 300 }).then((h) => h.jsonValue());
        if (phase === 'done') break;
        await win.waitForTimeout(700);
        const kind = await win.evaluate(() => { const c = document.querySelector('.pz-ap-card'); return c ? c.getAttribute('data-kind') : ''; });
        kinds.push(kind);
        if (!card || (card.kind !== 'edit' && kind === 'edit')) {
          const shot = await shoot('app-approval-tanya.png');
          if (shot) card = { kind, shot };
        }
        await win.click('[data-pz-decide="allow"]');
        await win.waitForTimeout(300);
      }
      const ok = testsPass(dir);
      log(`UI tanya percobaan ${attempt}: kartu persetujuan [${kinds.join(', ')}] · ${ok ? 'tes nyata PASS' : 'tes nyata GAGAL'}`);
      if (!ok || !card || card.kind !== 'edit') continue;
      save(card.shot);
      break;
    }
  } finally {
    await app.close().catch(() => {});
    fs.rmSync(userData, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
  }
}

// ------------------------------------------------------------------ CLI in a real console window
// A real conhost window runs the same launcher the npm package installs (installer/bin/piluzero.js), which starts
// the installed app's CLI. The console captures itself (PrintWindow) after each command and dumps its visible text
// for the privacy check.
function captureCli() {
  const dir = path.join(DEMO, 'toko-diskon');
  fs.rmSync(dir, { recursive: true, force: true });
  makeProject(dir);
  const work = path.join(DEMO, '_capture');
  fs.mkdirSync(work, { recursive: true });
  const ps1 = path.join(work, 'cli.ps1');
  const q = (s) => "'" + String(s).replace(/'/g, "''") + "'";
  fs.writeFileSync(ps1, `
$ErrorActionPreference = 'Continue'
trap { Add-Content -Path (Join-Path ${q(work)} 'errors.txt') -Value ($_ | Out-String); continue }
Add-Type -AssemblyName System.Drawing
Add-Type @'
using System; using System.Runtime.InteropServices;
public static class PzWin {
  [DllImport("kernel32.dll")] public static extern IntPtr GetConsoleWindow();
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] public static extern bool PrintWindow(IntPtr h, IntPtr dc, uint flags);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr h);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int cmd);
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left, Top, Right, Bottom; }
}
'@
[void][PzWin]::SetProcessDPIAware()
$raw = $Host.UI.RawUI
$raw.WindowTitle = 'PILUSZERO CLI'
foreach ($rows in 46, 42, 38, 34, 30) { try { $raw.WindowSize = New-Object Management.Automation.Host.Size(112, $rows); break } catch {} }
try { $raw.BufferSize = New-Object Management.Automation.Host.Size(112, 3000) } catch {}
try { [Console]::CursorVisible = $false } catch {}
function piluzero { & node ${q(path.join(root, 'installer', 'bin', 'piluzero.js'))} @args }
function Show-Cmd($c) { Write-Host -NoNewline ('PS ' + (Get-Location).Path + '> '); Write-Host $c }
$fullRows = $raw.WindowSize.Height
function Save-Shot($name) {
  # Shrink the window to the rows in use (plus one blank row) so the picture has no empty half.
  $fit = [Math]::Max(10, $raw.CursorPosition.Y - $raw.WindowPosition.Y + 2)
  if ($fit -lt $raw.WindowSize.Height) { try { $raw.WindowSize = New-Object Management.Automation.Host.Size($raw.WindowSize.Width, $fit) } catch {} }
  Start-Sleep -Milliseconds 700
  $h = [PzWin]::GetConsoleWindow()
  # A minimized window has no picture (PrintWindow gives only a 160x28 title bar, seen in v1.1.3): restore it first.
  if ([PzWin]::IsIconic($h)) { [void][PzWin]::ShowWindow($h, 9); [void][PzWin]::SetForegroundWindow($h); Start-Sleep -Milliseconds 900 }
  $r = New-Object PzWin+RECT; [void][PzWin]::GetWindowRect($h, [ref]$r)
  if ([PzWin]::IsIconic($h) -or ($r.Right - $r.Left) -lt 600 -or ($r.Bottom - $r.Top) -lt 200) {
    Add-Content -Path (Join-Path ${q(work)} 'errors.txt') -Value "$name : jendela console tidak tampil penuh ($($r.Right - $r.Left)x$($r.Bottom - $r.Top))"
    try { $raw.WindowSize = New-Object Management.Automation.Host.Size($raw.WindowSize.Width, $fullRows) } catch {}
    return
  }
  $bmp = New-Object Drawing.Bitmap ($r.Right - $r.Left), ($r.Bottom - $r.Top)
  $g = [Drawing.Graphics]::FromImage($bmp); $dc = $g.GetHdc()
  [void][PzWin]::PrintWindow($h, $dc, 2)
  $g.ReleaseHdc($dc); $g.Dispose()
  $bmp.Save((Join-Path ${q(work)} "$name.png"), [Drawing.Imaging.ImageFormat]::Png); $bmp.Dispose()
  # Everything printed since Clear-Host (not only the visible part) goes to the privacy check.
  [IO.File]::WriteAllText((Join-Path ${q(work)} "$name.txt"), (Read-Screen))
  try { $raw.WindowSize = New-Object Management.Automation.Host.Size($raw.WindowSize.Width, $fullRows) } catch {}
}
function Read-Screen {
  $rect = New-Object Management.Automation.Host.Rectangle 0, 0, ($raw.BufferSize.Width - 1), $raw.CursorPosition.Y
  $cells = $raw.GetBufferContents($rect)
  $sb = New-Object Text.StringBuilder
  for ($y = 0; $y -le $cells.GetUpperBound(0); $y++) { for ($x = 0; $x -le $cells.GetUpperBound(1); $x++) { $cell = $cells[$y, $x]; [void]$sb.Append($cell.Character) }; [void]$sb.AppendLine() }
  return $sb.ToString()
}
# Chinese/Japanese/Korean letters (hangul jamo, kana, CJK ideographs, hangul syllables, half-width katakana).
function Test-Cjk([string]$s) {
  foreach ($c in $s.ToCharArray()) {
    $n = [int]$c
    if (($n -ge 0x1100 -and $n -le 0x11FF) -or ($n -ge 0x3040 -and $n -le 0x30FF) -or ($n -ge 0x3130 -and $n -le 0x318F) -or ($n -ge 0x31F0 -and $n -le 0x31FF) -or ($n -ge 0x3400 -and $n -le 0x4DBF) -or ($n -ge 0x4E00 -and $n -le 0x9FFF) -or ($n -ge 0xAC00 -and $n -le 0xD7AF) -or ($n -ge 0xF900 -and $n -le 0xFAFF) -or ($n -ge 0xFF66 -and $n -le 0xFF9D)) { return $true }
  }
  return $false
}
[void][PzWin]::SetForegroundWindow([PzWin]::GetConsoleWindow())
Set-Location ${q(dir)}
# The CLI of the build that is being released, not the one installed on this computer (seen in v1.2.0: pictures of v1.1.4).
$corePy = ${q(path.join(root, 'dist', 'win-unpacked', 'resources', 'core', 'python.exe'))}
function piluzero { & $corePy -B -X utf8 -m piluzero_core @args }
Clear-Host
Show-Cmd 'piluzero doctor --ping'
piluzero doctor --ping
Write-Host ''
Save-Shot 'cli-doctor'
Clear-Host
Show-Cmd ('piluzero run --mode turbo "' + ${q(TASK)} + '"')
piluzero run --mode turbo ${q(TASK)}
"run-exit=$LASTEXITCODE" | Set-Content (Join-Path ${q(work)} 'run-exit.txt')
Write-Host ''
Show-Cmd 'node test.js'
node test.js
Write-Host ''
Save-Shot 'cli-run'
# A real reply sometimes drifts into another script (seen in v1.1.3: Chinese words inside an Indonesian answer);
# that is not a typical answer for the README, so only the chat is asked again (at most 3 times in all).
$chatTries = 0
do {
  $chatTries++
  Clear-Host
  Show-Cmd 'piluzero chat'
  Get-Content ${q(path.join(work, 'chat.txt'))} | & $corePy -B -X utf8 -m piluzero_core chat
  Write-Host ''
  $cjk = Test-Cjk (Read-Screen)
} while ($cjk -and $chatTries -lt 3)
"chat-tries=$chatTries cjk=$cjk" | Set-Content (Join-Path ${q(work)} 'chat-tries.txt')
Save-Shot 'cli-chat'
`, 'utf8');
  // The chat lines come from a file; the CLI shows each line it reads after its prompt, as if typed.
  fs.writeFileSync(path.join(work, 'chat.txt'), '/bantuan\nhalo, siapa kamu? jawab satu kalimat\n/keluar\n');
  // A script that does not parse would never run, and the console would just close: check it first.
  const parse = spawnSync('powershell.exe', ['-NoProfile', '-Command', `$e = $null; $t = $null; [void][System.Management.Automation.Language.Parser]::ParseFile('${ps1}', [ref]$t, [ref]$e); $e | ForEach-Object { 'L' + $_.Extent.StartLineNumber + ': ' + $_.Message }`], { encoding: 'utf8' });
  if ((parse.stdout || '').trim()) throw new Error('skrip console tidak valid: ' + parse.stdout.trim().split('\n').slice(0, 3).join(' | '));
  const env = { ...process.env, APPDATA: path.join(DEMO, '_appdata'), PILUZERO_API_KEY: key, PILUZERO_ENDPOINT: endpoint, PILUZERO_MODEL: model };
  delete env.NINEROUTER_KEY;
  delete env.NO_COLOR;
  // Start-Process gives conhost a window of its own (spawned from a process that already has a console, conhost
  // would attach to that console instead). Explicit conhost also bypasses Windows Terminal as default terminal.
  const launch = `$p = Start-Process -FilePath conhost.exe -ArgumentList @('powershell.exe', '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', '"${ps1}"') -PassThru; $p.WaitForExit()`;
  return new Promise((resolve, reject) => {
    const p = spawn('powershell.exe', ['-NoProfile', '-Command', launch], { env, cwd: dir, stdio: 'ignore', windowsHide: true });
    const kill = setTimeout(() => { spawnSync('taskkill', ['/pid', String(p.pid), '/t', '/f']); }, 900000);
    p.on('error', reject);
    p.on('exit', () => {
      clearTimeout(kill);
      const ok = testsPass(dir);
      log(`CLI run: ${ok ? 'tes nyata PASS' : 'tes nyata GAGAL'} · ${fs.existsSync(path.join(work, 'run-exit.txt')) ? fs.readFileSync(path.join(work, 'run-exit.txt'), 'utf8').trim() : 'run tidak selesai'}`);
      const errs = path.join(work, 'errors.txt');
      if (fs.existsSync(errs)) log('  error di console: ' + fs.readFileSync(errs, 'utf8').replace(/\s+/g, ' ').slice(0, 800));
      const tries = path.join(work, 'chat-tries.txt');
      if (fs.existsSync(tries)) log('  chat: ' + fs.readFileSync(tries, 'utf8').trim());
      for (const name of ['cli-doctor', 'cli-run', 'cli-chat']) {
        const png = path.join(work, name + '.png');
        const txt = path.join(work, name + '.txt');
        if (!fs.existsSync(png) || !fs.existsSync(txt)) { log(`  ${name}: tidak ada tangkapan`); continue; }
        const text = fs.readFileSync(txt, 'utf8');
        const bad = privacyProblems(text);
        if (bad.length) { log(`  ${name}: terlihat ${bad.join(', ')} — gambar tidak disimpan`); continue; }
        if (!text.includes('v' + require(path.join(root, 'package.json')).version)) { log(`  ${name}: bukan versi yang sedang dirilis — gambar tidak disimpan`); continue; }
        if (name === 'cli-run' && !ok) { log('  cli-run: agen tidak benar-benar memperbaiki bug — gambar tidak disimpan'); continue; }
        if (name === 'cli-chat' && !text.includes('● Sang Penjaga')) { log('  cli-chat: model tidak menjawab — gambar tidak disimpan'); continue; }
        // A real reply that drifts into another script (seen in v1.1.3: Chinese words inside an Indonesian answer)
        // is not what the README should show as a typical answer: retake instead.
        if (name === 'cli-chat' && /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u.test(text)) { log('  cli-chat: jawaban tercampur huruf Tionghoa/Jepang/Korea — gambar tidak disimpan, ambil ulang'); continue; }
        // The picture itself must be a whole console window (PNG header: width and height at bytes 16-23).
        const head = fs.readFileSync(png).subarray(0, 24);
        const pw = head.length === 24 ? head.readUInt32BE(16) : 0, ph = head.length === 24 ? head.readUInt32BE(20) : 0;
        if (pw < 600 || ph < 200) { log(`  ${name}: gambar ${pw}x${ph} bukan jendela console utuh — tidak disimpan`); continue; }
        fs.copyFileSync(png, path.join(outDir, name + '.png'));
        log(`  simpan docs/screenshots/${name}.png (${fs.statSync(png).size} byte)`);
      }
      resolve(ok);
    });
  });
}

(async () => {
  fs.mkdirSync(outDir, { recursive: true });
  prepareDemoRoot();
  try {
    if (which === 'ui' || which === 'all') await captureUi();
    if (which === 'cli' || which === 'all') await captureCli();
  } finally {
    // PZ_KEEP_DEMO=1 leaves the demo folder (and the console script in _capture) for debugging.
    if (process.env.PZ_KEEP_DEMO !== '1') fs.rmSync(DEMO, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 });
  }
})().catch((e) => { log('CAPTURE ERROR ' + e.message); process.exitCode = 1; });
