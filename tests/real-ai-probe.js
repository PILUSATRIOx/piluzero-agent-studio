/**
 * Real-AI smoke probe (dev tree, real machine): boots PILUSZERO with a fresh profile and reports
 * what the auto-detector really found (9Router / Ollama / LM Studio), the hardware spec read from
 * Windows, and what the chat answers when no model is usable. No mock server is involved.
 *   node tests/real-ai-probe.js [--packaged]
 */
const { _electron: electron } = require('playwright-core');
const path = require('path');
const fs = require('fs');
const os = require('os');
const root = path.resolve(__dirname, '..');
const packaged = process.argv.includes('--packaged');
(async () => {
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'piluzero-realai-'));
  const exe = packaged ? path.join(root, 'dist', 'win-unpacked', 'PILUZERO.exe') : require('electron');
  const app = await electron.launch({ executablePath: exe, args: packaged ? [`--user-data-dir=${userData}`] : [root, `--user-data-dir=${userData}`], env: { ...process.env, PILUZERO_E2E: '1' } });
  const win = await app.firstWindow();
  const errors = [];
  win.on('pageerror', (e) => errors.push(e.message));
  win.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  try {
    await win.waitForFunction(() => typeof state !== 'undefined' && window.pzAI && document.getElementById('pz-intro-overlay').classList.contains('is-hidden'), null, { timeout: 60000 });
    await win.waitForFunction(() => !['idle', 'checking'].includes(window.pzAI.status.kind), null, { timeout: 30000 }).catch(() => {});
    const r = await win.evaluate(async () => {
      await detectDeviceHardwareSpecs();
      const hw = localAiState.hw;
      return {
        status: pzAI.status.kind, text: pzAI.status.text, provider: state.config.provider, model: state.config.activeModel,
        detect: window.pzLastDetect, models: state.models.length,
        bar: !document.getElementById('pz-ai-setup').classList.contains('hidden') ? document.getElementById('pz-ai-setup').innerText.replace(/\s+/g, ' ').slice(0, 300) : '(tersembunyi)',
        hint: document.getElementById('composer-endpoint-hint').textContent,
        hw: { ram: document.getElementById('hw-ram-cpu-val').textContent, gpu: hw.gpuName, tier: hw.tier + ' ' + hw.tierLabel, best: hw.bestModelId, cpu: hw.cpuModel }
      };
    });
    console.log(JSON.stringify(r, null, 1));
    const before = await win.evaluate(() => getActiveThread().messages.length);
    await win.evaluate(() => { Promise.resolve(sendPrompt('halo, tes koneksi')).catch(() => {}); });
    await win.waitForFunction((n) => getActiveThread().messages.length >= n + 2 && !isStreaming, before, { timeout: 120000 });
    const reply = await win.evaluate(() => getActiveThread().messages.slice(-1)[0].content);
    console.log('\nJAWABAN CHAT:\n' + reply.slice(0, 900));
    await win.screenshot({ path: path.join(os.tmpdir(), 'piluzero-realai-probe.png') });
    console.log('\nerror halaman:', errors.length ? errors.slice(0, 5) : 'tidak ada');
  } finally {
    await app.close().catch(() => {});
    try { fs.rmSync(userData, { recursive: true, force: true }); } catch (_) {}
  }
})().catch((e) => { console.error('PROBE ERROR', e.message.split('\n')[0]); process.exit(1); });
