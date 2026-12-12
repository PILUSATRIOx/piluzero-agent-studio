/**
 * Smooth streaming: while a reply streams in, renderChat() calls are coalesced.
 *
 * Measured (tests/perf-probe.js): renderChat() rebuilds the whole thread — ~80-90 ms for a
 * 120-message chat. Models stream 20-100 deltas per second, so rendering every delta saturated the
 * renderer (355 deltas = 27 s) and the UI stuttered. During streaming we render at most once per
 * "gap", where gap adapts to the measured render cost (50-400 ms); timers are used (not
 * requestAnimationFrame) so it keeps working when the window is in the background.
 * Outside streaming, renderChat() is immediate and synchronous exactly as before.
 */
(function () {
  'use strict';
  if (typeof window.renderChat !== 'function') return;
  const renderNow = window.renderChat;
  let timer = 0;
  let last = 0;
  let cost = 16;
  const stats = { immediate: 0, coalesced: 0, flushed: 0, lastCostMs: 0 };

  const run = () => {
    const t0 = performance.now();
    renderNow();
    last = performance.now();
    cost = last - t0;
    stats.lastCostMs = Math.round(cost);
  };
  const flush = () => { timer = 0; stats.flushed++; run(); };
  const streaming = () => { try { return !!isStreaming; } catch (_) { return false; } };

  function renderChatSmooth() {
    if (!streaming()) {
      if (timer) { clearTimeout(timer); timer = 0; }
      stats.immediate++;
      run();
      return;
    }
    stats.coalesced++;
    if (timer) return;
    const gap = Math.max(50, Math.min(400, cost * 1.5));
    timer = setTimeout(flush, Math.max(0, gap - (performance.now() - last)));
  }

  window.renderChat = renderChatSmooth;
  window.pzStreamRender = { stats, renderNow };
})();
