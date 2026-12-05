/**
 * Where does renderChat() spend its time? Wraps the helpers it calls and reports the split.
 *   node tests/render-profile.js
 */
const { _electron: electron } = require('playwright-core');
const path = require('path');
const fs = require('fs');
const os = require('os');
(async () => {
  const root = path.resolve(__dirname, '..');
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'piluzero-prof-'));
  const app = await electron.launch({ executablePath: require('electron'), args: [root, `--user-data-dir=${userData}`], env: { ...process.env, PILUZERO_E2E: '1' } });
  const win = await app.firstWindow();
  await win.waitForFunction(() => typeof state !== 'undefined' && document.getElementById('pz-intro-overlay').classList.contains('is-hidden'), null, { timeout: 40000 });
  const out = await win.evaluate(() => {
    const t = getActiveThread();
    const big = 'Ringkasan dengan **tabel** dan kode.\n\n| a | b |\n|---|---|\n| satu | dua |\n\n```js\nconst x = ' + JSON.stringify('y'.repeat(300)) + ';\nconsole.log(x);\n```\n\n' + 'Paragraf panjang. '.repeat(40);
    for (let i = 0; i < 60; i++) {
      t.messages.push({ id: 'pu' + i, role: 'user', content: 'pertanyaan ' + i, ts: Date.now() });
      t.messages.push({ id: 'pa' + i, role: 'assistant', content: big, ts: Date.now(), model: 'm', telemetry: { ttftMs: 100, tps: 50, tokens: 300 }, tools: i % 3 ? [] : [{ tool: 'pc_run_command', input: { command: 'dir' }, output: { ok: true, exitCode: 0 } }] });
    }
    const acc = {};
    const wrap = (name) => { const f = window[name]; if (typeof f !== 'function') return () => {}; acc[name] = 0; window[name] = function () { const t0 = performance.now(); try { return f.apply(this, arguments); } finally { acc[name] += performance.now() - t0; } }; return () => { window[name] = f; }; };
    const restore = ['renderMarkdown', 'createSangPenjagaSVG', 'pzRenderTools', 'updateContextMeter', 'translateDomTree', 'escapeHtml'].map(wrap);
    // innerHTML assignment cost: time the setter on #chat-container
    const box = document.getElementById('chat-container');
    const desc = Object.getOwnPropertyDescriptor(Element.prototype, 'innerHTML');
    acc.innerHTML = 0;
    acc.styleLayout = 0;
    Object.defineProperty(box, 'innerHTML', { configurable: true, get() { return desc.get.call(this); }, set(v) { const t0 = performance.now(); desc.set.call(this, v); const t1 = performance.now(); acc.innerHTML += t1 - t0; box.getBoundingClientRect(); document.getElementById('chat-scroll').scrollHeight; acc.styleLayout += performance.now() - t1; } });
    const render = (window.pzStreamRender && window.pzStreamRender.renderNow) || window.renderChat;
    const run = (label) => { Object.keys(acc).forEach((k) => { acc[k] = 0; }); const N = 6; const t0 = performance.now(); for (let i = 0; i < N; i++) render(); return { label, totalMs: Math.round((performance.now() - t0) / N), styleLayoutMs: Math.round(acc.styleLayout / N), innerHTMLMs: Math.round(acc.innerHTML / N), markdownMs: Math.round(acc.renderMarkdown / N) }; };
    const withHas = run(':has() AKTIF');
    // disable every rule using :has() (agent-ui + layout-guard) and measure again
    const disabled = [];
    [...document.styleSheets].forEach((ss) => { let rules; try { rules = ss.cssRules; } catch (_) { return; } for (let i = rules.length - 1; i >= 0; i--) if (rules[i].cssText.includes(':has(')) { disabled.push(rules[i].cssText.slice(0, 70)); ss.deleteRule(i); } });
    const noHas = run(':has() DIMATIKAN');
    const noLayoutCss = (() => { const s = document.getElementById('pz-agent-ui-style'); if (s) s.disabled = true; const r = run('CSS agent-ui DIMATIKAN'); if (s) s.disabled = false; return r; })();
    const total = withHas.totalMs;
    window.__cmp = { withHas, noHas, noLayoutCss, disabled };
    restore.forEach((r) => r()); delete box.innerHTML;
    const parts = Object.fromEntries(Object.entries(acc).map(([k, v]) => [k, Math.round(v * 10) / 10]));
    // layout/style recalculation happens lazily: force it once to see its cost
    const tl = performance.now(); box.getBoundingClientRect(); document.body.offsetHeight; const layout = performance.now() - tl;
    return { cmp: window.__cmp, messages: t.messages.length, totalMs: Math.round(total), parts, forcedLayoutAfterMs: Math.round(layout), domNodes: box.getElementsByTagName('*').length, htmlKB: Math.round(desc.get.call(box).length / 1024) };
  });
  console.log(JSON.stringify(out, null, 1));
  await app.close().catch(() => {});
  try { fs.rmSync(userData, { recursive: true, force: true }); } catch (_) {}
})().catch((e) => { console.error('PROFILE ERROR', e.message.split('\n')[0]); process.exit(1); });
