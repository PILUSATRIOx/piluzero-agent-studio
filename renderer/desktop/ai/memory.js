/**
 * One long-term memory. The file PILUZERO-MEMORY.md (also used by the CLI and by pz_remember) is the truth; the Memory
 * list of the Agent Hub shows it and changes it.
 */
(function () {
  'use strict';
  const D = window.piluzeroDesktop;
  if (!D || !D.memRead) return;
  const NOTE = /^- (?:\d{4}-\d{2}-\d{2} · )?(.+)$/;
  const clean = (t) => String(t || '').replace(/\s+/g, ' ').trim().slice(0, 600);
  // Two notes every new installation started with: nobody ever said them.
  const PRESET = ['Brand utama: PILUSZERO dengan estetika Archival Cotton Press & maskot Sang Penjaga.', 'Preferensi UI: minimalis, tanpa emoji, fungsional, mendukung 9Router & Ollama.'];
  let last = 0;
  let busy = null;

  async function load() {
    const text = (await D.memRead()).text || '';
    const notes = text.split(/\r?\n/).map((l) => NOTE.exec(l)).filter(Boolean).map((m) => m[1].trim());
    const have = new Set(notes);
    // Notes written in the Hub by an older version are only in the studio: they move to the file once.
    for (const m of state.memories.slice().reverse()) {
      const t = clean(m.text);
      if (m.file || !t || have.has(t) || PRESET.some((p) => p.replace('PILUSZERO', 'PILUZERO') === t.replace('PILUSZERO', 'PILUZERO'))) continue;
      await D.memAdd(t);
      notes.push(t); have.add(t);
    }
    const ids = new Map(state.memories.map((m) => [clean(m.text), m.id]));
    const next = notes.reverse().map((t, i) => ({ id: ids.get(t) || 'mem_' + Date.now() + '_' + i, text: t, file: true }));
    if (JSON.stringify(next) !== JSON.stringify(state.memories)) {
      state.memories = next;
      safeSave(state);
      try { renderHubDrawer(); updateContextMeter(); } catch (_) {}
    }
    return next;
  }
  function sync(force) {
    if (busy) return busy;
    if (!force && Date.now() - last < 3000) return Promise.resolve(state.memories);
    last = Date.now();
    busy = load().catch(() => state.memories).finally(() => { busy = null; });
    return busy;
  }
  async function add(text) { const r = await D.memAdd(text); await sync(true); return r; }
  async function remove(id) {
    const m = state.memories.find((x) => x.id === id);
    if (!m) return;
    await D.memRemove(m.text);
    state.memories = state.memories.filter((x) => x !== m);
    await sync(true);
  }
  /** The notes of the file that the system prompt does not hold yet (the Hub list is already in it). */
  function missingFrom(system, text) {
    if (state.tools && state.tools.memory === false) return '';
    return String(text || '').split('\n').filter((l) => { const m = NOTE.exec(l.replace(/\r$/, '')); return m && !String(system || '').includes(m[1].trim()); }).join('\n');
  }
  window.addEventListener('focus', () => sync());
  setTimeout(() => sync(true), 400);
  window.pzMemory = { sync, add, remove, missingFrom };
})();
