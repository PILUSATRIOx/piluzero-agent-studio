/**
 * Repro: Sync a real 9Router (~1000 models) then render the model picker — does the page survive?
 * Reports render-process-gone reason, timing of each step and long main-thread work.
 *   NINEROUTER_KEY=... node tests/crash-sync-probe.js [--packaged]
 */
const { _electron: electron } = require('playwright-core');
const path = require('path');
const fs = require('fs');
const os = require('os');
(async () => {
  const root = path.resolve(__dirname, '..');
  const packaged = process.argv.includes('--packaged');
  const endpoint = process.env.NINEROUTER_URL || 'http://localhost:20128/v1';
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'piluzero-cs-'));
  const exe = packaged ? path.join(root, 'dist', 'win-unpacked', 'PILUZERO.exe') : require('electron');
  const app = await electron.launch({ executablePath: exe, args: packaged ? [`--user-data-dir=${userData}`] : [root, `--user-data-dir=${userData}`], env: { ...process.env, PILUZERO_E2E: '1' } });
  const win = await app.firstWindow();
  await app.evaluate(({ app: a }) => { global.__gone = null; a.on('render-process-gone', (_e, _wc, d) => { global.__gone = d; }); });
  const errors = [];
  win.on('pageerror', (e) => errors.push('pageerror ' + e.message));
  win.on('console', (m) => { if (m.type() === 'error') errors.push(m.text().slice(0, 200)); });
  await win.waitForFunction(() => typeof state !== 'undefined' && document.getElementById('pz-intro-overlay').classList.contains('is-hidden'), null, { timeout: 30000 });
  // count long tasks + guard work
  await win.evaluate(() => { window.__long = []; try { new PerformanceObserver((l) => l.getEntries().forEach((e) => window.__long.push(Math.round(e.duration)))).observe({ entryTypes: ['longtask'] }); } catch (_) {} });
  const step = async (label, fn) => {
    const t = Date.now();
    try { await fn(); } catch (e) { console.log(`${label}: GAGAL ${e.message.split('\n')[0]} · gone=${JSON.stringify(await app.evaluate(() => global.__gone).catch(() => '?'))}`); throw e; }
    const info = await win.evaluate(() => ({ dom: document.getElementsByTagName('*').length, heapMB: performance.memory ? Math.round(performance.memory.usedJSHeapSize / 1048576) : -1, long: window.__long.splice(0) })).catch((e) => ({ err: e.message }));
    console.log(`${label}: ${Date.now() - t}ms · DOM ${info.dom} · heap ${info.heapMB}MB · longtasks ${JSON.stringify((info.long || []).slice(0, 8))}`);
  };
  await step('ke Providers', () => win.evaluate(() => switchView('model')));
  await win.fill('#cfg-endpoint', endpoint);
  if (process.env.NINEROUTER_KEY) await win.evaluate((k) => { state.config.apiKey = k; const i = document.getElementById('cfg-api-key'); if (i) i.value = k; }, process.env.NINEROUTER_KEY);
  await step('sync', async () => { await win.click('#sync-models-btn'); await win.waitForFunction(() => [...document.querySelectorAll('#toast-container > *')].some((t) => /Sync OK|Gagal/.test(t.textContent)), null, { timeout: 60000 }); });
  console.log('model tersimpan:', await win.evaluate(() => JSON.stringify(Object.keys(state.config).filter((k) => Array.isArray(state.config[k])).map((k) => k + '=' + state.config[k].length))));
  await step('renderModelPicker', () => win.evaluate(() => { state.config.provider = '9router'; renderModelPicker(); }));
  await step('switchView chat', () => win.evaluate(() => switchView('chat')));
  await step('tunggu 4 dtk', () => win.waitForTimeout(4000));
  await step('buka model picker', async () => { await win.click('#model-picker-btn').catch(() => win.click('#active-model-label')); await win.waitForTimeout(800); });
  await step('tunggu 4 dtk', () => win.waitForTimeout(4000));
  await win.keyboard.press('Escape');
  await win.evaluate(([ep, key]) => { state.config.provider = '9router'; state.config.endpointUrl = ep; state.config.activeModel = 'best-reasoning'; state.config.fallbackChain = ''; if (key) state.config.apiKey = key; state.config.maxTokens = Math.max(state.config.maxTokens || 0, 8192); safeSave(state); renderModelPicker(); switchView('chat'); }, [endpoint, process.env.NINEROUTER_KEY || '']).catch((e) => console.log('config:', e.message.split('\n')[0]));
  await step('sendPrompt', () => win.evaluate(() => { window.__sendErr = null; try { const r = sendPrompt('Balas singkat satu kalimat: koneksi PILUSZERO ke 9Router berhasil?'); if (r && r.catch) r.catch((e) => { window.__sendErr = String(e); }); } catch (e) { window.__sendErr = String(e); } }));
  for (let i = 0; i < 12; i++) await step('streaming ' + (i + 1) * 3 + ' dtk', () => win.waitForTimeout(3000));
  console.log('balasan:', JSON.stringify(await win.evaluate(() => { const m = getActiveThread().messages.slice(-1)[0]; return { role: m.role, text: (m.content || '').slice(0, 160), err: window.__sendErr, streaming: isStreaming }; }).catch((e) => e.message.split('\n')[0])));
  console.log('errors:', JSON.stringify(errors.slice(0, 6)));
  console.log('gone:', JSON.stringify(await app.evaluate(() => global.__gone)));
  await app.close().catch(() => {});
  try { fs.rmSync(userData, { recursive: true, force: true }); } catch (_) {}
})().catch((e) => { console.error('PROBE ERROR', e.message.split('\n')[0]); process.exit(1); });
