/**
 * Cron jobs of the Hub: a real scheduler (standard 5-field expressions) that runs while the app is open. A job is a full
 * agent run (files, commands, web, studio) in its own conversation; it waits for a running chat reply to end.
 */
(function () {
  'use strict';
  const A = window.pzAI;
  if (!A) return;
  const { isConnected, notConnectedReason, complete } = A;
  const { save, wrapGlobal } = A.kit;

  // ------------------------------------------------------------------ cron (real scheduler)
  function cronField(field, min, max) {
    const set = new Set();
    for (const part of String(field).split(',')) {
      const m = part.trim().match(/^(\*|(\d+)(?:-(\d+))?)(?:\/(\d+))?$/);
      if (!m) return null;
      const step = m[4] ? Number(m[4]) : 1;
      if (!step) return null;
      let lo = min; let hi = max;
      if (m[1] !== '*') { lo = Number(m[2]); hi = m[3] !== undefined ? Number(m[3]) : (m[4] ? max : lo); }
      if (lo < min || hi > max || lo > hi) return null;
      for (let v = lo; v <= hi; v += step) set.add(v);
    }
    return set;
  }
  function parseCron(expr) {
    const f = String(expr || '').trim().split(/\s+/);
    if (f.length !== 5) return null;
    const spec = [cronField(f[0], 0, 59), cronField(f[1], 0, 23), cronField(f[2], 1, 31), cronField(f[3], 1, 12), cronField(f[4].replace(/\b7\b/g, '0'), 0, 6)];
    if (spec.some((s) => !s)) return null;
    return { spec, domAny: f[2] === '*', dowAny: f[4] === '*' };
  }
  function cronMatches(p, d) {
    const [mi, h, dom, mon, dow] = p.spec;
    if (!mi.has(d.getMinutes()) || !h.has(d.getHours()) || !mon.has(d.getMonth() + 1)) return false;
    const domOk = dom.has(d.getDate());
    const dowOk = dow.has(d.getDay());
    if (p.domAny && p.dowAny) return true;
    if (p.domAny) return dowOk;
    if (p.dowAny) return domOk;
    return domOk || dowOk; // standard cron: either day field may match
  }
  function nextRun(expr, from) {
    const p = parseCron(expr);
    if (!p) return null;
    const d = new Date(from || Date.now());
    d.setSeconds(0, 0);
    for (let i = 0; i < 60 * 24 * 370; i++) { d.setMinutes(d.getMinutes() + 1); if (cronMatches(p, d)) return new Date(d); }
    return null;
  }
  const fmtTime = (d) => d.toLocaleString('id-ID', { weekday: 'short', day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });
  const running = new Set();
  async function runCron(c, how) {
    if (running.has(c.id)) return;
    running.add(c.id);
    const started = new Date();
    try {
      if (!isConnected()) throw new Error(notConnectedReason());
      while (isStreaming) await new Promise((r) => setTimeout(r, 500));
      const messages = [{ role: 'system', content: buildEffectiveSystemPrompt(null, null, c.prompt) }, { role: 'user', content: c.prompt }];
      const asst = { tools: [] };
      const t0 = performance.now();
      const r = state.config.provider === 'webgpu' ? await complete(messages) : await window.pzAgentTools.call(messages, asst, () => {}, { signal: new AbortController().signal, background: true });
      const ms = Math.round(performance.now() - t0);
      const content = String(r.content || '').trim() || '_(jawaban kosong)_';
      let th = state.threads.find((t) => t.pzCronId === c.id);
      if (!th) {
        th = { id: 'thr_cron_' + c.id + '_' + Date.now(), title: 'Cron · ' + c.name, updatedAt: Date.now(), pinned: false, messages: [], pzCronId: c.id };
        state.threads.push(th);
      }
      th.messages.push({ id: 'u_cron_' + Date.now(), role: 'user', content: c.prompt, ts: started.getTime() });
      th.messages.push({ id: 'a_cron_' + Date.now(), role: 'assistant', content, ts: Date.now(), model: r.usedModel || state.config.activeModel, tools: asst.tools, pzRun: asst.pzRun, pzDurationMs: ms, telemetry: null });
      th.updatedAt = Date.now();
      c.lastRun = started.toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' }) + (how === 'jadwal' ? ' (otomatis)' : '');
      c.lastError = '';
      if (window.pzPet) window.pzPet.say('Jadwal "' + c.name + '" selesai.');
      try { const n = new Notification('PILUSZERO — cron "' + c.name + '" selesai', { body: content.replace(/\s+/g, ' ').slice(0, 140) }); n.onclick = () => { try { window.pzPet.showApp(); state.activeThreadId = th.id; switchView('chat'); renderChat(); renderSidebarThreads(); } catch (_) {} }; } catch (_) {}
    } catch (e) {
      c.lastRun = started.toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' }) + ' (gagal)';
      c.lastError = e.message || String(e);
      if (window.pzPet) window.pzPet.say('Jadwal "' + c.name + '" gagal: ' + c.lastError);
      try { new Notification('PILUSZERO — cron "' + c.name + '" gagal', { body: c.lastError.slice(0, 160) }); } catch (_) {}
    } finally {
      running.delete(c.id);
      save();
      try { renderHubDrawer(); } catch (_) {}
      try { renderSidebarThreads(); } catch (_) {}
    }
  }
  function tickCron(now) {
    const d = now || new Date();
    const key = `${d.getFullYear()}-${d.getMonth()}-${d.getDate()} ${d.getHours()}:${d.getMinutes()}`;
    (state.crons || []).forEach((c) => {
      if (!c || !c.enabled || c.pzLastKey === key) return;
      const p = parseCron(c.expr);
      if (!p || !cronMatches(p, d)) return;
      c.pzLastKey = key;
      runCron(c, 'jadwal');
    });
  }
  setInterval(() => tickCron(), 15000);
  wrapGlobal('renderHubDrawer', () => {
    (state.crons || []).forEach((c) => {
      const btn = document.querySelector(`[data-run-cron="${CSS.escape(c.id)}"]`);
      const card = btn && btn.closest('.space-y-1\\.5');
      if (!card || card.querySelector('.pz-cron-next')) return;
      const nx = c.enabled ? nextRun(c.expr) : null;
      const valid = !!parseCron(c.expr);
      const line = document.createElement('div');
      line.className = 'pz-cron-next font-mono text-[10px] ' + (valid ? 'text-inkMuted' : 'text-rust');
      line.textContent = !valid ? 'Ekspresi cron tidak valid (format: menit jam tanggal bulan hari)'
        : (c.enabled ? `Berikutnya: ${nx ? fmtTime(nx) : '-'} · berjalan otomatis selama aplikasi terbuka` : 'Nonaktif — centang untuk menjadwalkan')
          + (c.lastError ? ` · gagal terakhir: ${c.lastError.slice(0, 80)}` : '');
      card.appendChild(line);
    });
  });

  Object.assign(A, { parseCron, cronMatches, nextRun, tickCron, runCron });
})();
