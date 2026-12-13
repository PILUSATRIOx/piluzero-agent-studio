/**
 * Model menu of the header and the model registry of Providers & Deploy.
 *
 * The menu is a native popover: it lives in the browser's top layer, so no parent (the header clips its overflow) can
 * cut it off, it closes with Esc or a click outside, and its height follows the room below the button (desktop.css).
 * The list holds every model of the connected server (9Router sends ~1000): searchable, rows are added while scrolling.
 */
(function () {
  'use strict';
  const PAGE = 60;
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const menu = $('model-picker-menu');
  const input = $('model-picker-search');
  const list = $('model-picker-options');
  const count = $('model-picker-count');
  let rows = [];
  let shown = 0;
  let cursor = -1;

  const provider = (id) => (typeof getAllProviders === 'function' ? getAllProviders() : []).find((p) => p.id === id) || null;

  /** Every word must occur in the id, tag, provider or description; hits in the id come first. */
  function search(query) {
    const all = state.models || [];
    const words = String(query || '').toLowerCase().split(/\s+/).filter(Boolean);
    if (!words.length) {
      const act = all.filter((m) => m.id === state.config.activeModel);
      return [...act, ...all.filter((m) => m.id !== state.config.activeModel)];
    }
    const score = (m) => {
      const id = m.id.toLowerCase();
      const rest = `${m.tag || ''} ${m.desc || ''} ${m.pzProvider || ''}`.toLowerCase();
      let s = 0;
      for (const w of words) {
        if (id.includes(w)) s += id.startsWith(w) || id.includes('/' + w) ? 3 : 2;
        else if (rest.includes(w)) s += 1;
        else return 0;
      }
      return s;
    };
    return all.map((m) => ({ m, s: score(m) })).filter((x) => x.s).sort((a, b) => b.s - a.s).map((x) => x.m);
  }
  const badge = (text, cls) => `<span class="font-mono text-[9px] px-1.5 py-0.5 border shrink-0 ${cls}">${esc(text)}</span>`;
  const voice = (m) => { try { return isModelVoiceCapable(m.id); } catch (_) { return false; } };
  const elsewhere = (m) => m.pzProvider && m.pzProvider !== state.config.provider && m.pzProvider !== 'webgpu' && provider(m.pzProvider);

  function rowHtml(m, i) {
    const on = m.id === state.config.activeModel;
    const other = elsewhere(m);
    return `<button type="button" role="option" id="pz-model-${i}" data-i="${i}" data-pick-model="${esc(m.id)}" aria-selected="${on}" tabindex="-1" class="pz-model-row${on ? ' is-active' : ''}">
      <span class="flex items-start justify-between gap-2"><span class="font-mono text-xs font-semibold text-ink break-all min-w-0">${esc(m.id)}</span>
      <span class="flex items-center gap-1 shrink-0">${on ? badge('AKTIF', 'border-ink bg-ink text-paper') : ''}${voice(m) ? badge('VOICE', 'border-ink bg-paper text-[#166534]') : ''}${badge(m.tag || 'MODEL', 'border-borderCol bg-surfaceAlt text-rust')}</span></span>
      <span class="block text-[11px] text-inkMuted mt-0.5">${esc(m.desc || '')}${other ? ` · lewat ${esc(other.name)}` : ''}</span>
    </button>`;
  }
  function more() {
    if (shown >= rows.length) return;
    const next = rows.slice(shown, shown + PAGE);
    list.insertAdjacentHTML('beforeend', next.map((m, k) => rowHtml(m, shown + k)).join(''));
    shown += next.length;
  }
  function setCursor(i) {
    const old = list.querySelector('.is-cursor');
    if (old) old.classList.remove('is-cursor');
    cursor = rows.length ? Math.max(0, Math.min(i, rows.length - 1)) : -1;
    if (cursor < 0) { input.removeAttribute('aria-activedescendant'); return; }
    while (shown <= cursor) more();
    const el = $('pz-model-' + cursor);
    el.classList.add('is-cursor');
    input.setAttribute('aria-activedescendant', el.id);
    // Only the list scrolls, never the page behind it.
    if (el.offsetTop < list.scrollTop) list.scrollTop = el.offsetTop;
    else if (el.offsetTop + el.offsetHeight > list.scrollTop + list.clientHeight) list.scrollTop = el.offsetTop + el.offsetHeight - list.clientHeight;
  }
  function draw() {
    const total = (state.models || []).length;
    rows = search(input.value);
    shown = 0;
    list.innerHTML = '';
    list.scrollTop = 0;
    count.textContent = input.value.trim() ? `${rows.length} dari ${total} model` : `${total} model`;
    if (!rows.length) {
      list.innerHTML = total
        ? `<div class="p-3 text-[11px] text-inkMuted leading-snug">Tidak ada model yang cocok dengan "${esc(input.value)}".</div>`
        : '<div class="p-3 text-[11px] text-inkMuted leading-snug">Belum ada model. PILUSZERO mengisi daftar ini dari server model yang benar-benar terhubung (9Router, Ollama, LM Studio, atau provider cloud).</div>';
      setCursor(-1);
      return;
    }
    more();
    setCursor(0);
  }
  const isOpen = () => menu.matches(':popover-open');
  const close = () => { if (isOpen()) menu.hidePopover(); };

  /** Makes a model the active one; a model of another connected server switches the server too. */
  function pick(id) {
    const m = (state.models || []).find((x) => x.id === id);
    const c = state.config;
    const other = m && elsewhere(m);
    if (other) {
      c.provider = other.id;
      c.endpointUrl = other.endpoint;
      c.apiKey = (c.providerKeys && c.providerKeys[other.id]) || '';
      c.fallbackChain = '';
    }
    c.activeModel = id;
    if (m && m.ctx) c.contextLimit = m.ctx;
    close();
    safeSave(state);
    renderModelPicker();
    renderModelConfigView();
    updateContextMeter();
    showToast(`Model aktif: ${id}${other ? ' · ' + other.name : ''}`);
  }

  input.addEventListener('input', draw);
  input.addEventListener('keydown', (e) => {
    const step = { ArrowDown: 1, ArrowUp: -1, PageDown: 8, PageUp: -8 }[e.key];
    if (step) { e.preventDefault(); setCursor(cursor + step); } else if (e.key === 'Enter') { e.preventDefault(); if (rows[cursor]) pick(rows[cursor].id); }
  });
  list.addEventListener('scroll', () => { if (list.scrollTop + list.clientHeight > list.scrollHeight - 200) more(); }, { passive: true });
  list.addEventListener('mousemove', (e) => { const r = e.target.closest('[data-i]'); if (r && Number(r.dataset.i) !== cursor) { const s = list.scrollTop; setCursor(Number(r.dataset.i)); list.scrollTop = s; } });
  menu.addEventListener('toggle', (e) => {
    $('model-picker-btn').setAttribute('aria-expanded', String(e.newState === 'open'));
    if (e.newState !== 'open') { list.innerHTML = ''; return; }
    input.value = '';
    draw();
    input.focus();
  });
  menu.addEventListener('click', (e) => { if (e.target.closest('#goto-orchestrator-btn, #goto-local-ai-btn, #goto-model-config-btn')) close(); });
  $('model-picker-refresh').addEventListener('click', async (e) => {
    const b = e.currentTarget;
    if (!window.pzAI || b.disabled) return;
    b.disabled = true;
    count.textContent = 'Mengambil daftar model...';
    try { await window.pzAI.autoConnect({ silent: true, refresh: true }); } catch (_) {}
    b.disabled = false;
    if (isOpen()) draw();
  });

  // ---------------------------------------------------------------- registry (Providers & Deploy)
  let regShown = PAGE;
  let regQuery = '';
  function registryHtml() {
    const found = search(regQuery);
    const cards = found.slice(0, regShown).map((m) => {
      const on = m.id === state.config.activeModel;
      return `<div class="border p-3.5 min-w-0 ${on ? 'border-ink bg-paper shadow-[2px_2px_0_var(--shadow-ink)]' : 'border-borderCol bg-surface'}">
        <div class="flex items-start justify-between gap-2 mb-1"><span class="font-mono text-xs font-semibold break-all">${esc(m.id)}</span>${badge(m.tag || 'MODEL', 'border-borderCol text-rust')}</div>
        <p class="text-xs text-inkMuted mb-3">${esc(m.desc || '')}</p>
        <div class="flex items-center justify-between font-mono text-[10px]"><span class="text-inkMuted">${m.ctx ? `CTX ${Math.round(m.ctx / 1000)}K` : ''}</span>
        <button type="button" data-pick-model="${esc(m.id)}" class="text-rust hover:underline uppercase">${on ? 'Aktif' : 'Gunakan'}</button></div></div>`;
    }).join('');
    const left = found.length - Math.min(regShown, found.length);
    return (cards || `<div class="col-span-full p-3 border border-dashed border-borderCol text-xs text-inkMuted">${(state.models || []).length
      ? 'Tidak ada model yang cocok.'
      : 'Belum ada model tersinkron. Klik <b>Sync Models</b> setelah endpoint terhubung, atau gunakan Deteksi otomatis di halaman chat.'}</div>`)
      + (left ? `<button type="button" data-pz-registry-more class="col-span-full archival-btn p-2 font-mono text-[11px]">Tampilkan lagi (${left} model)</button>` : '');
  }
  function renderRegistry() { const g = $('model-registry-grid'); if (g) g.innerHTML = registryHtml(); }
  const regInput = $('model-registry-search');
  if (regInput) regInput.addEventListener('input', () => { regQuery = regInput.value; regShown = PAGE; renderRegistry(); });
  document.addEventListener('click', (e) => { if (e.target.closest('[data-pz-registry-more]')) { regShown += PAGE; renderRegistry(); } });

  window.pzModelMenu = { refresh: () => { if (isOpen()) draw(); renderRegistry(); }, pick, close, isOpen, search };
})();
