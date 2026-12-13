/**
 * PILUSZERO Agent UI — keeps the chat tidy no matter how many tools the agent runs.
 *
 *  - Layout guard: long paths / URLs / inline code / tables wrap or scroll inside their own box,
 *    so the chat column never grows wider than the window (no more "terpotong" chat).
 *  - "Aktivitas Agen" timeline: every tool call becomes one compact row (type · summary · status)
 *    that expands to its full input/output, grouped in a single collapsible panel per reply,
 *    with the current plan (todo) on top, live progress while working and a summary when done.
 *  - Checkpoint undo: one click restores every file the agent wrote / edited in that reply.
 */
(function () {
  'use strict';
  const D = window.piluzeroDesktop;
  if (!D || !D.isDesktop) return;

  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const openState = new Map(); // details key -> open (survives the chat re-render on every token)

  const style = document.createElement('style');
  style.id = 'pz-agent-ui-style';
  style.textContent = `
    /* ---- layout guard: nothing in a message may widen the chat column ---- */
    #chat-scroll { overflow-x: hidden; }
    #chat-container, #chat-container div { min-width: 0; }
    #chat-container { overflow-wrap: anywhere; }
    /* Buttons and labels never break mid-word ("HTM/L", "Cop/y"); their row wraps instead. */
    #chat-container button, #chat-container kbd { overflow-wrap: normal; word-break: normal; white-space: nowrap; }
    .pz-code-head { flex-wrap: wrap; gap: 4px 8px; }
    .pz-code-lang { white-space: nowrap; overflow-wrap: normal; }
    .pz-code-actions { flex-wrap: wrap; justify-content: flex-end; row-gap: 4px; margin-left: auto; }
    #chat-container :not(pre) > code { white-space: pre-wrap; word-break: break-word; overflow-wrap: anywhere; }
    #chat-container pre { max-width: 100%; overflow-x: auto; }
    #chat-container table { display: block; max-width: 100%; overflow-x: auto; }
    #chat-container img, #chat-container video, #chat-container iframe, #chat-container svg { max-width: 100%; }
    #chat-container a { word-break: break-all; }

    /* ---- Aktivitas Agen timeline ---- */
    .pz-tl { border: 1px solid rgb(var(--ink-rgb)); background: rgb(var(--paper-rgb)); margin-bottom: 12px; font-family: "JetBrains Mono", ui-monospace, monospace; }
    .pz-tl > summary { list-style: none; cursor: pointer; display: flex; flex-wrap: wrap; align-items: center; gap: 4px 8px; min-width: 0; padding: 7px 10px; font-size: 10.5px; text-transform: uppercase; letter-spacing: .07em; color: rgb(var(--ink-rgb)); user-select: none; }
    .pz-tl > summary::-webkit-details-marker { display: none; }
    .pz-tl > summary:hover { background: rgb(var(--surface-alt-rgb)); }
    .pz-tl-dot { width: 8px; height: 8px; border: 1px solid rgb(var(--ink-rgb)); background: rgb(var(--ink-muted-rgb)); flex: none; }
    .pz-tl-dot.live { background: rgb(var(--rust-rgb)); animation: pzTlPulse 1s ease-in-out infinite; }
    .pz-tl-dot.done { background: #5E8C4A; }
    @keyframes pzTlPulse { 50% { opacity: .25; } }
    .pz-tl-stats { margin-left: auto; display: flex; flex-wrap: wrap; justify-content: flex-end; gap: 2px 10px; min-width: 0; color: rgb(var(--ink-muted-rgb)); text-transform: none; letter-spacing: 0; white-space: nowrap; }
    .pz-tl-chev { display: inline-flex; transition: transform .15s; color: rgb(var(--ink-muted-rgb)); }
    .pz-tl[open] > summary .pz-tl-chev { transform: rotate(90deg); }
    .pz-tl-body { border-top: 1px solid rgb(var(--border-rgb)); padding: 6px 0 4px; }
    .pz-tl-plan { margin: 2px 10px 8px; padding: 6px 9px; border: 1px dashed rgb(var(--border-rgb)); background: rgb(var(--surface-rgb)); font-size: 11px; line-height: 1.6; }
    .pz-tl-plan .ok { color: #5E8C4A; } .pz-tl-plan .todo { color: rgb(var(--ink-muted-rgb)); }
    .pz-tl-plan .done-text { text-decoration: line-through; color: rgb(var(--ink-muted-rgb)); }
    .pz-tl-more { padding: 2px 10px 4px; font-size: 10px; color: rgb(var(--ink-muted-rgb)); }
    .pz-tl-row > summary { list-style: none; cursor: pointer; display: grid; grid-template-columns: 54px 1fr auto; gap: 8px; align-items: center; padding: 3px 10px; font-size: 11px; color: rgb(var(--ink-rgb)); }
    .pz-tl-row > summary::-webkit-details-marker { display: none; }
    .pz-tl-row > summary:hover { background: rgb(var(--surface-alt-rgb)); }
    .pz-tl-tag { font-size: 9.5px; letter-spacing: .06em; text-align: center; border: 1px solid rgb(var(--border-rgb)); padding: 0 3px; color: rgb(var(--ink-muted-rgb)); background: rgb(var(--surface-rgb)); }
    .pz-tl-sum { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .pz-tl-st { font-size: 9.5px; letter-spacing: .06em; }
    .pz-tl-st.ok { color: #5E8C4A; } .pz-tl-st.fail, .pz-tl-st.deny { color: rgb(var(--rust-rgb)); }
    .pz-tl-row pre { margin: 2px 10px 6px 72px; padding: 7px 9px; background: #1B130C; color: #F4ECE0; font-size: 10.5px; line-height: 1.5; max-height: 260px; overflow: auto; white-space: pre-wrap; word-break: break-word; }
    .pz-tl-foot { display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap; border-top: 1px solid rgb(var(--border-rgb)); margin-top: 4px; padding: 6px 10px 2px; font-size: 10px; color: rgb(var(--ink-muted-rgb)); }
    .pz-tl-undo { font-family: inherit; font-size: 10px; text-transform: uppercase; letter-spacing: .06em; padding: 3px 9px; border: 1px solid rgb(var(--ink-rgb)); background: rgb(var(--surface-rgb)); color: rgb(var(--ink-rgb)); cursor: pointer; }
    .pz-tl-undo:hover { background: rgb(var(--ink-rgb)); color: rgb(var(--paper-rgb)); }
  `;
  document.head.appendChild(style);

  const TAG = {
    pc_run_command: 'CMD', pc_list_folder: 'LS', pc_read_file: 'READ', pc_write_file: 'WRITE', pc_edit_file: 'EDIT',
    pc_find_files: 'FIND', pc_search_text: 'GREP', pc_trash: 'TRASH', pc_process: 'PROC', pc_launch: 'OPEN',
    web_search: 'SEARCH', web_fetch: 'FETCH', agent_plan: 'PLAN', agent_memory: 'MEMORI', auto_context_skill: 'SKILL', studio_action: 'STUDIO', slash_error: 'ERROR'
  };
  const cut = (s, n) => { s = String(s == null ? '' : s).replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n - 1) + '…' : s; };

  function summary(t) {
    const i = t.input || {};
    const o = t.output || {};
    if (o.error && o.ok === false && !o.path && !i.command) return o.error;
    switch (t.tool) {
      case 'pc_run_command': return (i.background ? '[latar] ' : '') + (i.command || '') + (o.denied ? '' : o.id ? ` · proses #${o.id}` : o.exitCode != null ? ` · exit ${o.exitCode}` : '');
      case 'pc_list_folder': return `${o.folder || i.path || ''} · ${o.total != null ? o.total : '?'} item`;
      case 'pc_read_file': return `${i.path || o.path || ''}${o.range ? ' · baris ' + o.range : o.lines ? ' · ' + o.lines + ' baris' : ''}`;
      case 'pc_write_file': return `${o.path || i.path || ''}${o.bytes != null ? ' · ' + o.bytes + ' byte' : ''}`;
      case 'pc_edit_file': return `${o.path || i.path || ''}${o.replacements != null ? ' · ' + o.replacements + ' penggantian' : ''}`;
      case 'pc_find_files': return `${i.pattern || ''} di ${i.path || ''} · ${o.found != null ? o.found : 0} hasil`;
      case 'pc_search_text': return `"${i.query || ''}"${i.glob ? ' (' + i.glob + ')' : ''} · ${o.matches != null ? o.matches : 0} baris`;
      case 'pc_trash': return o.path || i.path || '';
      case 'pc_process': return o.processes ? `${o.processes.length} proses latar` : `#${o.id || i.id || '?'} ${o.stopped ? 'dihentikan' : o.running ? 'berjalan' : 'berhenti'}`;
      case 'pc_launch': return i.target || '';
      case 'web_search': return `"${i.query || ''}" · ${(o.results || []).length} hasil`;
      case 'web_fetch': return `${o.title ? o.title + ' — ' : ''}${o.url || i.url || ''}`;
      case 'agent_plan': return `rencana ${o.selesai || ''}`;
      case 'agent_memory': return i.note || '';
      case 'studio_action': return [String(i.action || '').replace(/_/g, ' '), i.url || i.path || i.name || i.query || i.target || '', o.hasil || o.title || ''].filter(Boolean).join(' · ');
      case 'auto_context_skill': return Array.isArray(o.selected_skills) ? o.selected_skills.join(', ') : 'konteks skill';
      default: return JSON.stringify(o);
    }
  }
  function status(t) {
    const o = t.output || {};
    if (o.denied) return ['deny', 'DITOLAK'];
    if (o.ok === false || o.error) return ['fail', 'GAGAL'];
    return ['ok', 'OK'];
  }
  function isOpen(key, dflt) { return openState.has(key) ? openState.get(key) : dflt; }

  // Called by renderChat (patched) for every assistant message that has tools.
  function renderTools(m) {
    const tools = Array.isArray(m.tools) ? m.tools : [];
    if (!tools.length) return '';
    const live = !!m.streaming;
    const agentTools = tools.filter((t) => t.tool !== 'auto_context_skill');
    const counts = { ok: 0, fail: 0, deny: 0 };
    tools.forEach((t) => { counts[status(t)[0]]++; });
    const plans = tools.filter((t) => t.tool === 'agent_plan' && t.output && Array.isArray(t.output.rencana));
    const plan = plans.length ? plans[plans.length - 1].output : null;
    // Files the agent wrote / edited / deleted, plus new files its commands created: all are in the checkpoint.
    const changed = tools.filter((t) => ['pc_write_file', 'pc_edit_file', 'pc_trash'].includes(t.tool) && t.output && t.output.ok).length +
      tools.reduce((n, t) => n + (t.tool === 'pc_run_command' && t.output && Array.isArray(t.output.newFiles) ? t.output.newFiles.length : 0) + ((t.output && t.output.changed) || 0), 0);
    const dur = m.pzDurationMs ? ` · ${Math.max(1, Math.round(m.pzDurationMs / 1000))} dtk` : '';
    const key = 'tl:' + m.id;
    const open = isOpen(key, live || (agentTools.length > 0 && agentTools.length <= 3));

    let rows = tools.map((t, i) => ({ t, i }));
    let hidden = 0;
    if (live && rows.length > 6 && !openState.get(key + ':all')) { hidden = rows.length - 6; rows = rows.slice(-6); }
    const rowHtml = rows.map(({ t, i }) => {
      const [cls, label] = status(t);
      const rk = `${key}:${i}`;
      const detail = JSON.stringify({ input: t.input, output: t.output }, null, 2);
      return `<details class="pz-tl-row" data-pz-open-key="${esc(rk)}"${isOpen(rk, false) ? ' open' : ''}>
        <summary><span class="pz-tl-tag">${esc(TAG[t.tool] || String(t.tool || '').toUpperCase().slice(0, 6))}</span><span class="pz-tl-sum" title="${esc(cut(summary(t), 400))}">${esc(cut(summary(t), 160))}</span><span class="pz-tl-st ${cls}">${label}</span></summary>
        <pre>${esc(detail.length > 6000 ? detail.slice(0, 6000) + '\n…' : detail)}</pre>
      </details>`;
    }).join('');

    const planHtml = plan ? `<div class="pz-tl-plan">${plan.rencana.map((line) => {
      const done = /^\[x\]/i.test(line);
      return `<div><span class="${done ? 'ok' : 'todo'}">${window.pzIcon ? window.pzIcon(done ? 'check-square' : 'square') : ''}</span> <span class="${done ? 'done-text' : ''}">${esc(line.replace(/^\[[ x]\]\s*/i, ''))}</span></div>`;
    }).join('')}</div>` : '';

    let foot = '';
    if (!live && changed && m.pzRun) {
      foot = m.pzUndone
        ? `<div class="pz-tl-foot"><span>${window.pzIcon ? window.pzIcon('undo') : ''} Perubahan file sudah dibatalkan (${esc(m.pzUndone)})</span></div>`
        : `<div class="pz-tl-foot"><span>${changed} perubahan file tersimpan sebagai checkpoint</span><button class="pz-tl-undo" data-pz-undo="${esc(m.id)}" title="Kembalikan semua file yang ditulis/diedit agen di balasan ini ke kondisi sebelumnya">${window.pzIcon ? window.pzIcon('undo') : ''} Batalkan perubahan file</button></div>`;
    }

    const stats = `<span>${agentTools.length} alat</span>${counts.ok ? `<span style="color:#5E8C4A">${window.pzIcon ? window.pzIcon('check') : ''} ${counts.ok}</span>` : ''}${counts.fail ? `<span style="color:rgb(var(--rust-rgb))">${window.pzIcon ? window.pzIcon('x') : ''} ${counts.fail}</span>` : ''}${counts.deny ? `<span style="color:rgb(var(--rust-rgb))">${window.pzIcon ? window.pzIcon('ban') : ''} ${counts.deny}</span>` : ''}${plan ? `<span>rencana ${esc(plan.selesai)}</span>` : ''}${dur ? `<span>${esc(dur.slice(3))}</span>` : ''}`;
    return `<details class="pz-tl" data-pz-open-key="${esc(key)}" data-pz-timeline="${esc(m.id)}"${open ? ' open' : ''}>
      <summary><span class="pz-tl-chev">${window.pzIcon ? window.pzIcon('chevron-right') : ''}</span><span class="pz-tl-dot ${live ? 'live' : 'done'}"></span><span>${live ? 'Agen bekerja' : 'Aktivitas agen'}</span><span class="pz-tl-stats">${stats}</span></summary>
      <div class="pz-tl-body">${planHtml}${hidden ? `<div class="pz-tl-more" data-pz-show-all="${esc(key)}" style="cursor:pointer">+ ${hidden} langkah sebelumnya (klik untuk tampilkan)</div>` : ''}${rowHtml}${foot}</div>
    </details>`;
  }

  document.addEventListener('click', async (e) => {
    // Remember what the user opened / closed (only real clicks — re-renders also fire "toggle").
    const sum = e.target.closest && e.target.closest('summary');
    const det = sum && sum.parentElement;
    if (det && det.matches('details[data-pz-open-key]')) openState.set(det.getAttribute('data-pz-open-key'), !det.open);
    const all = e.target.closest && e.target.closest('[data-pz-show-all]');
    if (all) { openState.set(all.getAttribute('data-pz-show-all') + ':all', true); try { renderChat(); } catch (_) {} return; }
    const btn = e.target.closest && e.target.closest('[data-pz-undo]');
    if (!btn) return;
    const id = btn.getAttribute('data-pz-undo');
    let msg = null;
    try { msg = getActiveThread().messages.find((x) => x.id === id); } catch (_) {}
    if (!msg || !msg.pzRun) return;
    btn.disabled = true;
    btn.textContent = 'Membatalkan…';
    try {
      const res = await D.agentUndo(msg.pzRun);
      const n = res.restored.length;
      msg.pzUndone = `${n} file`;
      msg.pzUndoResult = res.restored;
      try { safeSave(state); } catch (_) {}
      try { showToast(`${n} perubahan file dibatalkan: ` + res.restored.map((r) => r.path.split(/[\\/]/).pop() + ' (' + r.action + ')').join(', '), 'success'); } catch (_) {}
    } catch (err) {
      try { showToast('Gagal membatalkan: ' + String((err && err.message) || err).replace(/^Error invoking remote method '[^']+': (Error: )?/, ''), 'error'); } catch (_) {}
    }
    try { renderChat(); } catch (_) {}
  });

  window.pzRenderTools = renderTools;
  window.pzAgentUi = { summary, openState };
})();
