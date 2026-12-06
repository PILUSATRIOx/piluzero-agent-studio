/**
 * Layout probe: fills the chat with long unbreakable content (paths, URLs, commands, wide tool
 * output) at several window sizes / drawer states and reports anything that overflows the chat
 * column horizontally or hides under the composer.
 *   node tests/layout-probe.js [--packaged]
 */
const { _electron: electron } = require('playwright-core');
const path = require('path');
const fs = require('fs');
const os = require('os');

(async () => {
  const root = path.resolve(__dirname, '..');
  const packaged = process.argv.includes('--packaged');
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'piluzero-layout-'));
  const exe = packaged ? path.join(root, 'dist', 'win-unpacked', 'PILUZERO.exe') : require('electron');
  const app = await electron.launch({ executablePath: exe, args: packaged ? [`--user-data-dir=${userData}`] : [root, `--user-data-dir=${userData}`], env: { ...process.env, PILUZERO_E2E: '1' } });
  const win = await app.firstWindow();
  await win.waitForFunction(() => typeof state !== 'undefined' && document.getElementById('pz-intro-overlay').classList.contains('is-hidden'), null, { timeout: 30000 });
  await win.evaluate(() => {
    const long = 'C:\\Users\\pengguna\\AppData\\Local\\Temp\\piluzero-real-auto\\proyek-bug\\src\\sangat-panjang-sekali-nama-folder-tanpa-spasi-' + 'x'.repeat(160) + '\\diskon.js';
    const url = 'https://www.bing.com/ck/a?!&&p=d5cb99456c34fa5d0b652ea79355068ac4e8db8eec4727d9c255009ebfb7fa1cJmltdHM9MTc5NjQyODgwMA' + 'Z'.repeat(200);
    const t = getActiveThread();
    t.messages.push({ id: 'u1', role: 'user', content: 'tolong cek ' + long + ' dan ' + url, ts: Date.now() });
    t.messages.push({ id: 'a1', role: 'assistant', ts: Date.now(), model: 'best-reasoning', content: 'Hasil: `' + long + '` dan ' + url + '\n\n```\n' + 'kolom1|'.repeat(80) + '\n```\n\n| a | b |\n|---|---|\n| ' + long + ' | ' + url + ' |',
      reasoning: '[Langkah 1] ' + long, tools: Array.from({ length: 14 }, (_, i) => ({ tool: 'pc_run_command', input: { command: 'echo ' + long }, output: { ok: i % 3 !== 0, exitCode: 0, stdout: 'X'.repeat(400), stderr: '' } })) });
    renderChat();
  });
  const report = [];
  const sizes = [[1440, 900, false], [1280, 720, false], [1280, 720, true], [1024, 700, true]];
  for (const [w, h, drawer] of sizes) {
    await win.setViewportSize({ width: w, height: h });
    await win.evaluate((d) => {
      const panel = document.getElementById('artifact-panel') || document.querySelector('[id*="artifact"][class*="drawer"]');
      const open = panel && !panel.classList.contains('hidden') && panel.getBoundingClientRect().width > 0;
      if (!!d !== !!open) document.getElementById('toggle-artifact-btn').click();
    }, drawer);
    await win.waitForTimeout(500);
    const m = await win.evaluate(() => {
      const sc = document.getElementById('chat-scroll');
      sc.scrollTop = sc.scrollHeight;
      const r = sc.getBoundingClientRect();
      const wide = [];
      document.querySelectorAll('#chat-container *').forEach((el) => {
        const b = el.getBoundingClientRect();
        // Content inside its own scroll box (code blocks, tables) is fine: it scrolls, the column doesn't grow.
        let p = el.parentElement; let boxed = false;
        while (p && p.id !== 'chat-container') { const ox = getComputedStyle(p).overflowX; if (ox === 'auto' || ox === 'scroll' || ox === 'hidden') { boxed = true; break; } p = p.parentElement; }
        if (!boxed && b.width && b.right > r.right + 1) wide.push(`${el.tagName.toLowerCase()}.${String(el.className).split(' ').slice(0, 3).join('.')} right=${Math.round(b.right)}`);
      });
      const composer = document.getElementById('prompt-input').closest('.shrink-0').getBoundingClientRect();
      return { chatWidth: Math.round(r.width), scrollW: sc.scrollWidth, clientW: sc.clientWidth, overflowX: sc.scrollWidth > sc.clientWidth + 1, chatBottom: Math.round(r.bottom), composerTop: Math.round(composer.top), wide: wide.slice(0, 6), wideCount: wide.length };
    });
    const name = `layout-${w}x${h}${drawer ? '-drawer' : ''}`;
    await win.screenshot({ path: path.join(root, 'tests', 'artifacts', name + '.png') });
    report.push({ name, ...m });
    console.log(JSON.stringify({ name, ...m }));
  }
  await app.close();
  try { fs.rmSync(userData, { recursive: true, force: true }); } catch (_) {}
  const bad = report.filter((r) => r.overflowX || r.wideCount || r.chatBottom > r.composerTop + 1);
  console.log(bad.length ? `LAYOUT: ${bad.length} masalah` : 'LAYOUT: OK (tidak ada yang terpotong)');
  process.exit(bad.length ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
