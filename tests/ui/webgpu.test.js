/**
 * The WebGPU runner for real: downloads the smallest model (about 250 MB, into a temporary profile), answers in the chat
 * without any server, stops in the middle of an answer, and is unloaded again. Needs the internet and a GPU.
 *   node tests/ui/webgpu.test.js [--packaged]
 */
'use strict';
const { launch } = require('./lib');
let bad = 0;
const check = (name, ok, extra) => { if (!ok) bad++; console.log(`${ok ? 'OK   ' : 'GAGAL'} ${name}${extra ? '  ' + String(extra).replace(/\s+/g, ' ').slice(0, 400) : ''}`); };
(async () => {
  const ctx = await launch();
  const { win, ev } = ctx;
  try {
    const gpu = await ev(async () => { const a = navigator.gpu && await navigator.gpu.requestAdapter(); return a ? { v: a.info.vendor, a: a.info.architecture, f16: a.features.has('shader-f16'), buf: a.limits.maxStorageBufferBindingSize } : null; });
    console.log('GPU:', JSON.stringify(gpu));
    await ctx.size(1400, 850);
    await ev(() => { switchView('model'); document.querySelector('[data-model-subtab="localai"]').click(); });
    await win.waitForTimeout(700);
    const p = await ev(() => { const e = document.querySelector('[data-load-webgpu="SmolLM2-360M-Instruct-q4f16_1-MLC"]'); window.__pzUserScrollTo(e); const r = e.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; });
    const t0 = Date.now();
    await win.mouse.click(...p);
    await win.waitForTimeout(1500);
    await win.waitForFunction(() => !localAiState.loading, null, { timeout: 900000, polling: 1000 });
    const s = await ev(() => ({ loaded: localAiState.loadedModelId, label: document.getElementById('webgpu-active-label').textContent, text: document.getElementById('webgpu-progress-text').textContent }));
    await ctx.shot('webgpu');
    if (!gpu) { check('tanpa GPU: alasan jelas, bukan macet', !s.loaded && s.text.length > 20, JSON.stringify(s)); } else {
      check('model termuat di GPU', s.loaded === 'SmolLM2-360M-Instruct-q4f16_1-MLC', `${((Date.now() - t0) / 1000).toFixed(0)} dtk · ${JSON.stringify(s)}`);
      if (s.loaded) {
        await ev(() => { switchView('chat'); document.getElementById('new-chat-btn').click(); });
        const ask = async (text, ms) => { const t = Date.now(); await win.fill('#prompt-input', text); await win.keyboard.press('Enter'); await win.waitForFunction(() => getActiveThread().messages.length % 2 === 0 && getActiveThread().messages.length && !isStreaming, null, { timeout: ms, polling: 200 }); return { s: (Date.now() - t) / 1000, ...(await ev(() => { const m = getActiveThread().messages.slice(-1)[0]; return { text: m.content, model: m.model, tps: m.telemetry && m.telemetry.tps }; })) }; };
        const r = await ask('What is the capital of France? Answer in one word.', 180000);
        check('menjawab di chat tanpa server', /paris/i.test(r.text), JSON.stringify(r));
        await win.fill('#prompt-input', 'Write a very long story about a robot, at least 800 words.'); await win.keyboard.press('Enter');
        await win.waitForFunction(() => isStreaming && getActiveThread().messages.slice(-1)[0].content.length > 60, null, { timeout: 120000, polling: 100 });
        const t1 = Date.now(); await win.click('#stop-stream-btn'); await win.waitForFunction(() => !isStreaming, null, { timeout: 20000 });
        check('Stop menghentikan model lokal', Date.now() - t1 < 5000, `${Date.now() - t1} ms`);
        await ev(() => document.getElementById('webgpu-unload-btn').click()); await win.waitForTimeout(1500);
        check('model dilepas dari GPU', await ev(() => !localAiState.loadedModelId));
      }
    }
    const errs = ctx.errors.filter((e) => !/net::ERR|status of 404/.test(e)); check('tidak ada error di studio', !errs.length, errs.slice(0, 4).join(' | '));
  } catch (e) { bad++; console.log('GAGAL (berhenti)', e.message, '\n', ctx.errors.slice(-6).join('\n')); } finally { await ctx.close(); }
  console.log(bad ? `\n${bad} gagal` : '\nSemua lolos');
  process.exit(bad ? 1 : 0);
})();
