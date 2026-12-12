/**
 * Model menu: a native popover with search over every model (renderer/desktop/ui/model-menu.js). The menu of the web
 * version sat inside the header, which clips its overflow: from v1.1.0 to v1.1.4 not one model could be clicked.
 */
module.exports = ({ patch }) => {
  patch('model button opens the popover',
    '<button id="model-picker-btn" class="archival-btn px-2.5 py-1.5 flex items-center gap-2 text-xs font-mono">',
    '<button id="model-picker-btn" popovertarget="model-picker-menu" aria-haspopup="dialog" aria-expanded="false" title="Pilih model AI" class="archival-btn px-2.5 py-1.5 flex items-center gap-2 text-xs font-mono">');
  patch('model menu markup: popover + search',
    `            <div id="model-picker-menu" class="hidden absolute left-0 mt-1.5 w-80 archival-card-ink z-50 p-2 space-y-1">
              <div class="px-2 py-1 font-mono text-[10px] uppercase tracking-widest text-inkMuted border-b border-borderCol flex items-center justify-between">
                <span>Model &amp; 9Router Combos</span>
                <span id="picker-provider-label" class="text-rust">BELUM TERHUBUNG</span>
              </div>
              <div id="model-picker-options" class="space-y-1 pt-1 max-h-64 overflow-y-auto"></div>
              <div class="pt-1.5 mt-1 border-t border-borderCol">`,
    `            <div id="model-picker-menu" popover="auto" role="dialog" aria-label="Pilih model AI" class="pz-model-menu archival-card-ink">
              <div class="px-2 py-1 font-mono text-[10px] uppercase tracking-widest text-inkMuted flex items-center justify-between gap-2">
                <span id="picker-provider-label" class="text-rust truncate">BELUM TERHUBUNG</span>
                <span class="flex items-center gap-2 shrink-0"><span id="model-picker-count" aria-live="polite"></span>
                <button type="button" id="model-picker-refresh" class="p-1 border border-borderCol hover:border-ink" title="Ambil ulang daftar model dari server" aria-label="Ambil ulang daftar model dari server"><i data-lucide="refresh-cw" class="w-3 h-3"></i></button></span>
              </div>
              <div class="px-2 pb-2 border-b border-borderCol">
                <input id="model-picker-search" type="text" autocomplete="off" spellcheck="false" role="combobox" aria-expanded="true" aria-controls="model-picker-options" aria-label="Cari model" placeholder="Cari model, mis. claude, gemini, gambar…" class="w-full px-2 py-1.5 border border-borderCol bg-paper font-mono text-xs text-ink outline-none focus:border-ink" />
              </div>
              <div id="model-picker-options" role="listbox" aria-label="Daftar model" class="pz-model-list"></div>
              <div class="pt-1.5 border-t border-borderCol shrink-0">`);
  patch('model list: drawn by model-menu.js when the menu is open',
    `      const menu = document.getElementById('model-picker-options');
      menu.innerHTML = state.models.map(m => {
        const active = m.id === state.config.activeModel;
        return \`
          <button data-pick-model="\${escapeHtml(m.id)}" class="w-full text-left p-2 border transition-colors \${
            active ? 'bg-paper border-ink' : 'bg-surface border-transparent hover:bg-surfaceAlt'
          }">
            <div class="flex items-center justify-between">
              <span class="font-mono text-xs font-semibold text-ink">\${escapeHtml(m.id)}</span>
              <span class="flex items-center gap-1">\${isModelVoiceCapable(m.id) ? '<span class="font-mono text-[9px] px-1 py-0.5 border border-ink bg-paper text-[#166534]">VOICE</span>' : ''}<span class="font-mono text-[9px] px-1.5 py-0.5 bg-surfaceAlt border border-borderCol text-rust">\${escapeHtml(m.tag)}</span></span>
            </div>
            <div class="text-[11px] text-inkMuted mt-0.5">\${escapeHtml(m.desc)}</div>
          </button>
        \`;
      }).join('');

      const grid = document.getElementById('model-registry-grid');
      if (grid) {
        grid.innerHTML = state.models.map(m => \`
          <div class="border p-3.5 \${m.id === state.config.activeModel ? 'border-ink bg-paper shadow-[2px_2px_0_var(--shadow-ink)]' : 'border-borderCol bg-surface'}">
            <div class="flex items-center justify-between mb-1">
              <span class="font-mono text-xs font-semibold">\${escapeHtml(m.id)}</span>
              <span class="font-mono text-[9px] uppercase px-1.5 py-0.5 border border-borderCol text-rust">\${escapeHtml(m.tag)}</span>
            </div>
            <p class="text-xs text-inkMuted mb-3">\${escapeHtml(m.desc)}</p>
            <div class="flex items-center justify-between font-mono text-[10px]">
              <span class="text-inkMuted">CTX \${Math.round((m.ctx || 128000) / 1000)}K</span>
              <button data-pick-model="\${escapeHtml(m.id)}" class="text-rust hover:underline uppercase">\${m.id === state.config.activeModel ? 'Aktif' : 'Gunakan'}</button>
            </div>
          </div>
        \`).join('');
      }
`,
    '      if (window.pzModelMenu) window.pzModelMenu.refresh();\n');
  patch('registry: search box',
    '<span class="font-mono text-[10px] uppercase tracking-widest text-inkMuted">Klik untuk aktifkan di header</span>\n            </div>',
    '<input id="model-registry-search" type="search" autocomplete="off" spellcheck="false" aria-label="Cari model di registry" placeholder="Cari model…" class="w-56 max-w-full px-2 py-1.5 border border-borderCol bg-paper font-mono text-xs text-ink outline-none focus:border-ink" />\n            </div>');
  patch('model menu: the browser opens and closes it',
    `      const pickerMenu = document.getElementById('model-picker-menu');
      document.getElementById('model-picker-btn').addEventListener('click', (e) => {
        e.stopPropagation();
        pickerMenu.classList.toggle('hidden');
      });
      document.addEventListener('click', (e) => {
        if (!e.target.closest('#model-picker-menu') && !e.target.closest('#model-picker-btn')) pickerMenu.classList.add('hidden');
`,
    "      document.addEventListener('click', (e) => {\n");
  patch('model menu: one way to pick a model',
    `        const modelId = pick.getAttribute('data-pick-model');
        state.config.activeModel = modelId;
        const found = state.models.find(m => m.id === modelId);
        if (found && found.ctx) state.config.contextLimit = found.ctx;
        pickerMenu.classList.add('hidden');
        safeSave(state);
        renderModelPicker();
        renderModelConfigView();
        updateContextMeter();
        showToast(\`Model aktif: \${modelId}\`);
`,
    "        window.pzModelMenu.pick(pick.getAttribute('data-pick-model'));\n");
  patch('model menu: config link', "        pickerMenu.classList.add('hidden');\n        switchView('model');", "        switchView('model');");
  patch('model menu: local AI link', "          document.getElementById('model-picker-menu').classList.add('hidden');\n", '');
  patch('model menu: orchestrator link', "          const pm = document.getElementById('model-picker-menu');\n          if (pm) pm.classList.add('hidden');\n", '');

  // Command palette: ~1000 models in the list, so draw the first hits only, and keep the chosen row in view.
  patch('command palette: switch model through the menu module',
    `            state.config.activeModel = m.id;
            if (m.ctx) state.config.contextLimit = m.ctx;
            safeSave(state);
            renderModelPicker();
            renderModelConfigView();
            updateContextMeter();
            showToast(\`Model aktif: \${m.id}\`);
`,
    '            window.pzModelMenu.pick(m.id);\n');
  patch('command palette: every word must match, at most 60 rows',
    "      const items = getCommandPaletteItems().filter(i => i.label.toLowerCase().includes(q) || i.group.toLowerCase().includes(q));",
    "      const words = q.split(/\\s+/).filter(Boolean);\n      const items = getCommandPaletteItems().filter(i => { const hay = (i.label + ' ' + i.group).toLowerCase(); return words.every(w => hay.includes(w)); }).slice(0, 60);");
  patch('command palette: keep the chosen row in view',
    `          <span class="font-mono text-[10px] uppercase px-1.5 py-0.5 border border-borderCol bg-surfaceAlt text-rust">\${escapeHtml(item.group)}</span>
        </button>
      \`).join('');
`,
    `          <span class="font-mono text-[10px] uppercase px-1.5 py-0.5 border border-borderCol bg-surfaceAlt text-rust">\${escapeHtml(item.group)}</span>
        </button>
      \`).join('');
      const cur = list.children[cmdSelectedIdx];
      if (cur) cur.scrollIntoView({ block: 'nearest' });
`);

  // Toasts: below the header and never in the way of a click; long messages (errors) stay long enough to read.
  patch('toasts: below the header, announced to screen readers',
    '<div id="toast-container" class="fixed top-4 right-4 z-50 flex flex-col gap-2 pointer-events-none"></div>',
    '<div id="toast-container" role="status" aria-live="polite" class="pz-toasts"></div>');
  patch('toasts: look and time on screen',
    `      el.className = \`pointer-events-auto px-3.5 py-2.5 border font-mono text-xs shadow-[3px_3px_0_var(--shadow-ink)] flex items-center gap-2 transition-all \${`,
    `      el.className = \`pz-toast px-3.5 py-2.5 border font-mono text-xs shadow-[3px_3px_0_var(--shadow-ink)] \${`);
  patch('toasts: time by length',
    "        setTimeout(() => el.remove(), 220);\n      }, 2600);",
    "        setTimeout(() => el.remove(), 220);\n      }, Math.min(9000, Math.max(isErr ? 4200 : 2600, String(message).length * 60)));");
};
