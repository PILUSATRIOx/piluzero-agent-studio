/**
 * /delegate: real sub-agents, each one a model call of its own, running in parallel.
 */
(function () {
  'use strict';
  const A = window.pzAI;
  if (!A) return;
  const { isConnected, notConnectedReason, showSetup, complete } = A;
  const { toast } = A.kit;

  // ------------------------------------------------------------------ /delegate (real parallel sub-agents)
  const NO_TOOLS = '\n\nDi panggilan ini kamu tidak punya alat: jangan mengaku membaca file, membuka web, atau menjalankan perintah. Bila datanya kurang, katakan apa yang kurang.';
  /** Ends with the Stop button, which otherwise knows only the newest request. */
  function stopSignal() {
    const c = new AbortController();
    const b = document.getElementById('stop-stream-btn');
    const on = () => c.abort();
    b.addEventListener('click', on);
    return { signal: c.signal, done: () => b.removeEventListener('click', on) };
  }
  /** opts.agents: the sub-tasks go to these in turn, instead of to the specialists of the Hub. */
  async function delegate(tasks, opts) {
    const list = (tasks || []).map((t) => String(t).trim()).filter(Boolean).slice(0, 6);
    if (!list.length) return { error: 'Tulis sub-tugas setelah /delegate, dipisah titik koma. Contoh: /delegate audit keamanan; tulis unit test', workers: [] };
    if (!isConnected()) { showSetup(); return { error: notConnectedReason(), workers: [] }; }
    const agents = opts && opts.agents && opts.agents.length ? opts.agents : state.agents || [];
    const stop = stopSignal();
    toast(`Menjalankan ${list.length} sub-agent paralel...`);
    const t0 = performance.now();
    const workers = await Promise.all(list.map(async (task, idx) => {
      const ag = agents.length ? agents[idx % agents.length] : null;
      const sys = (typeof buildEffectiveSystemPrompt === 'function' ? buildEffectiveSystemPrompt(null, null, task) : '') + NO_TOOLS + (ag ? `\n\nPeran sub-agent: ${ag.name} (${ag.role}). Instruksi: ${ag.instructions}` : '');
      const t1 = performance.now();
      try {
        const r = await complete([{ role: 'system', content: sys }, { role: 'user', content: `Kerjakan sub-tugas ini secara mandiri dan laporkan hasilnya secara konkret:\n${task}` }], { model: ag && ag.model ? ag.model : undefined, signal: stop.signal, mustAnswer: true });
        return { subagent: ag ? ag.name : 'Sub-agent ' + (idx + 1), model: r.usedModel || state.config.activeModel, task, status: 'COMPLETED', ms: Math.round(performance.now() - t1), result: String(r.content || '').trim() };
      } catch (e) {
        return { subagent: ag ? ag.name : 'Sub-agent ' + (idx + 1), model: (ag && ag.model) || state.config.activeModel, task, status: 'FAILED', ms: Math.round(performance.now() - t1), error: e.message || String(e) };
      }
    }));
    stop.done();
    return { workers, ms: Math.round(performance.now() - t0) };
  }
  function formatDelegate(out) {
    if (!out || out.error) return `**/delegate belum bisa dijalankan:** ${out ? out.error : 'tidak ada hasil'}`;
    const ok = out.workers.filter((w) => w.status === 'COMPLETED').length;
    const parts = out.workers.map((w) => `#### ${w.subagent} · ${w.model} · ${w.status === 'COMPLETED' ? 'SELESAI' : 'GAGAL'} · ${(w.ms / 1000).toFixed(1)} dtk\n**Tugas:** ${w.task}\n\n${w.status === 'COMPLETED' ? (w.result || '_(jawaban kosong)_') : '> ' + w.error}`);
    return `### ${out.workers.length} sub-agent berjalan paralel (${ok} selesai, ${(out.ms / 1000).toFixed(1)} dtk)\n\n${parts.join('\n\n')}`;
  }

  Object.assign(A, { delegate, formatDelegate, stopSignal, NO_TOOLS });
})();
