/**
 * Sub-agents, each one a full agent run of its own (files, commands, web, studio), working in parallel. Up to v1.2.0 they
 * were plain model calls without tools, so "bagi ke 3 sub-agen: periksa folder A, B, C" could only be guessed.
 */
(function () {
  'use strict';
  const A = window.pzAI;
  if (!A) return;
  const { isConnected, notConnectedReason, showSetup, complete } = A;
  const { toast } = A.kit;

  const NO_TOOLS = '\n\nDi panggilan ini kamu tidak punya alat: jangan mengaku membaca file, membuka web, atau menjalankan perintah. Bila datanya kurang, katakan apa yang kurang.';
  const SUB = '\n\nKamu sub-agen yang bekerja sendiri untuk agen utama dan punya alat yang sama (file, perintah, web, studio), kecuali sub-agen lain, browser bawaan, dan pengaturan aplikasi. Kerjakan hanya sub-tugasmu: sub-agen lain mengerjakan bagian lain pada saat yang sama, jadi jangan mengubah file di luar bagianmu. Tidak ada yang bisa menjawab pertanyaanmu; bila ada yang kurang, pakai asumsi paling masuk akal dan sebutkan. Jawaban akhirmu hanya dibaca agen utama: tulis hasilnya secara konkret.';
  /** Ends with the Stop button, which otherwise knows only the newest request. */
  function stopSignal() {
    const c = new AbortController();
    const b = document.getElementById('stop-stream-btn');
    const on = () => c.abort();
    b.addEventListener('click', on);
    return { signal: c.signal, done: () => b.removeEventListener('click', on) };
  }

  /**
   * One agent run outside the chat (a sub-agent, a phase of a mission).
   * opts: { model, signal, run, sub }   run: a checkpoint that is already open, so "undo" takes back this work as well
   * @returns {Promise<{content: string, usedModel?: string, cards: object[], tools: string[], written: string[], changed: number, commands: number}>}
   */
  async function work(messages, opts) {
    const o = opts || {};
    const cards = [];
    const plain = state.config.provider === 'webgpu' || !window.pzAgentTools || (state.tools && state.tools.desktopAgent === false);
    const once = (model) => {
      if (plain) return complete([{ ...messages[0], content: messages[0].content + NO_TOOLS }, ...messages.slice(1)], { model, signal: o.signal, minTokens: o.minTokens, mustAnswer: true });
      return window.pzAgentTools.call(messages, { tools: cards }, () => {}, { background: true, sub: o.sub !== false, model, signal: o.signal, run: o.run });
    };
    let r;
    try { r = await once(o.model); } catch (e) {
      // The model of a specialist may be gone or refused: the chat's model, which the user verified, does the work.
      if (!o.model || o.model === state.config.activeModel || (e && e.name === 'AbortError') || (o.signal && o.signal.aborted) || [401, 403].includes(e && e.status)) throw e;
      r = await once(undefined);
    }
    const ui = window.pzAgentUi;
    const tools = cards.filter((c) => c.tool !== 'auto_context_skill').map((c) => `${c.output && (c.output.ok === false || c.output.error) ? 'GAGAL ' : ''}${c.tool.replace(/^pc_/, '')} ${ui ? ui.summary(c) : ''}`.replace(/\s+/g, ' ').slice(0, 160));
    const written = cards.filter((c) => /^pc_(write_file|edit_file|trash)$/.test(c.tool) && c.output && c.output.ok).map((c) => c.output.path || (c.input && c.input.path) || '');
    const changed = written.length + cards.reduce((n, c) => n + (c.tool === 'pc_run_command' && c.output && Array.isArray(c.output.newFiles) ? c.output.newFiles.length : 0), 0);
    const commands = cards.filter((c) => c.tool === 'pc_run_command' && !(c.output && c.output.denied)).length;
    return { ...r, cards, tools, written: [...new Set(written)], changed, commands };
  }

  /** opts.agents: the sub-tasks go to these in turn, instead of to the specialists of the Hub. opts.run: see work(). */
  async function delegate(tasks, opts) {
    const list = (tasks || []).map((t) => String(t).trim()).filter(Boolean).slice(0, 6);
    if (!list.length) return { error: 'Tulis sub-tugas setelah /delegate, dipisah titik koma. Contoh: /delegate audit keamanan; tulis unit test', workers: [] };
    if (!isConnected()) { showSetup(); return { error: notConnectedReason(), workers: [] }; }
    const agents = opts && opts.agents && opts.agents.length ? opts.agents : state.agents || [];
    const stop = stopSignal();
    const D = window.piluzeroDesktop;
    let run = opts && opts.run;
    let own = null;
    if (!run && D && D.agentBegin) { try { own = run = await D.agentBegin(); } catch (_) {} }
    toast(`Menjalankan ${list.length} sub-agent paralel...`);
    const t0 = performance.now();
    const workers = await Promise.all(list.map(async (task, idx) => {
      const ag = agents.length ? agents[idx % agents.length] : null;
      const sys = (typeof buildEffectiveSystemPrompt === 'function' ? buildEffectiveSystemPrompt(null, null, task) : '') + SUB + (ag ? `\n\nPeran sub-agent: ${ag.name} (${ag.role}). Instruksi: ${ag.instructions}` : '');
      const t1 = performance.now();
      const me = { subagent: ag ? ag.name : 'Sub-agent ' + (idx + 1), model: (ag && ag.model) || state.config.activeModel, task, tools: [], changed: 0, commands: 0 };
      try {
        const r = await work([{ role: 'system', content: sys }, { role: 'user', content: `Kerjakan sub-tugas ini secara mandiri dan laporkan hasilnya secara konkret:\n${task}` }], { model: ag && ag.model ? ag.model : undefined, signal: stop.signal, run: run || 'none' });
        return { ...me, model: r.usedModel || state.config.activeModel, tools: r.tools, changed: r.changed, commands: r.commands, status: 'COMPLETED', ms: Math.round(performance.now() - t1), result: String(r.content || '').trim() };
      } catch (e) {
        return { ...me, status: 'FAILED', ms: Math.round(performance.now() - t1), error: e.message || String(e) };
      }
    }));
    stop.done();
    if (own) { try { await D.agentEnd(own); } catch (_) {} }
    return { workers, ms: Math.round(performance.now() - t0), run: own, changed: workers.reduce((n, w) => n + w.changed, 0), commands: workers.reduce((n, w) => n + w.commands, 0) };
  }
  function formatDelegate(out) {
    if (!out || out.error) return `**/delegate belum bisa dijalankan:** ${out ? out.error : 'tidak ada hasil'}`;
    const ok = out.workers.filter((w) => w.status === 'COMPLETED').length;
    const parts = out.workers.map((w) => `#### ${w.subagent} · ${w.model} · ${w.status === 'COMPLETED' ? 'SELESAI' : 'GAGAL'} · ${(w.ms / 1000).toFixed(1)} dtk${w.tools.length ? ` · ${w.tools.length} alat` : ''}\n**Tugas:** ${w.task}\n\n${w.status === 'COMPLETED' ? (w.result || '_(jawaban kosong)_') : '> ' + w.error}`);
    return `### ${out.workers.length} sub-agent berjalan paralel (${ok} selesai, ${(out.ms / 1000).toFixed(1)} dtk)\n\n${parts.join('\n\n')}`;
  }

  Object.assign(A, { delegate, formatDelegate, stopSignal, NO_TOOLS, work });
})();
