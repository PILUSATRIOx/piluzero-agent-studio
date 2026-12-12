/**
 * Artifact panel: the markup, and every old entry point routed to renderer/desktop/artifact/panel.js. The srcdoc
 * pipeline of the web version (and its made-up fallback drawing for Mermaid) is gone.
 */
module.exports = ({ patch, patchBetween }) => {
  patchBetween('panel markup',
    '          <div class="p-3.5 border-b border-borderCol flex items-center justify-between gap-2 bg-surfaceAlt/70">\n            <div class="min-w-0">\n              <div id="artifact-title"',
    '        </aside>\n\n        <!-- Right Slide-over: Built-in Browser Drawer',
    `          <div class="px-3.5 py-2.5 border-b border-borderCol flex items-center justify-between gap-2 bg-surfaceAlt/70">
            <div class="min-w-0">
              <div id="artifact-title" class="font-serif text-xl leading-tight truncate">Artifact Workspace</div>
              <div id="artifact-meta" class="font-mono text-[10px] uppercase tracking-widest text-inkMuted truncate">Belum ada artifact aktif</div>
            </div>
            <div class="flex items-center gap-1.5 shrink-0">
              <button id="expand-artifact-btn" class="p-1.5 border border-borderCol bg-surface hover:border-ink text-inkMuted hover:text-ink" title="Perluas / Kembalikan ukuran Panel Artifact" aria-label="Perluas Panel Artifact"><i data-lucide="maximize-2" class="w-3.5 h-3.5"></i></button>
              <button id="close-artifact-btn" class="p-1.5 border border-borderCol bg-surface hover:border-ink" title="Tutup panel" aria-label="Tutup panel Artifact"><i data-lucide="x" class="w-3.5 h-3.5"></i></button>
            </div>
          </div>
          <div class="px-3 pt-2 border-b border-borderCol flex items-center justify-between bg-surface gap-2">
            <div class="flex gap-0.5 shrink-0" role="tablist" aria-label="Tampilan artifact">
              <button id="art-tab-preview" role="tab" class="pz-art-tab is-on">Preview</button>
              <button id="art-tab-code" role="tab" class="pz-art-tab">Kode</button>
              <button id="art-tab-edit" role="tab" class="pz-art-tab">Edit</button>
            </div>
            <select id="artifact-selector" class="hidden archival-input text-[11px] font-mono px-2 py-1 mb-1 min-w-0 flex-1 max-w-[240px]" aria-label="Pilih artifact"></select>
          </div>
          <div class="flex-1 min-h-0 relative bg-paper flex flex-col overflow-hidden">
            <div id="artifact-stage" class="hidden pz-art-stage"><div id="artifact-note" class="hidden pz-art-note" role="status"></div></div>
            <div id="artifact-console" class="hidden pz-art-console" aria-label="Konsol artifact"></div>
            <pre id="artifact-code-view" class="hidden flex-1 min-h-0 w-full m-0 p-4 overflow-auto font-mono text-xs leading-relaxed bg-[#1B130C] text-[#F4ECE0]"></pre>
            <textarea id="artifact-edit-view" class="hidden flex-1 min-h-0 w-full m-0 p-4 font-mono text-xs leading-relaxed bg-[#1B130C] text-[#F4ECE0] outline-none resize-none" spellcheck="false" aria-label="Edit kode artifact"></textarea>
            <div id="artifact-empty-state" class="hidden absolute inset-0 flex flex-col items-center justify-center p-8 text-center">
              <i data-lucide="layers" class="w-8 h-8 text-borderCol mb-3"></i>
              <div class="font-serif text-2xl text-ink mb-1">Belum Ada Artifact</div>
              <p class="text-xs text-inkMuted max-w-xs">Minta Sang Penjaga membuat halaman web, game, komponen React, gambar SVG, atau diagram. Hasilnya langsung berjalan di sini.</p>
            </div>
          </div>
          <div id="artifact-tools" class="hidden pz-art-tools">
            <span id="artifact-status" class="pz-art-status" aria-live="polite"></span>
            <button id="artifact-console-btn" class="hidden pz-art-btn" aria-controls="artifact-console">Konsol</button>
            <button id="artifact-fix-btn" class="hidden pz-art-btn is-main">Minta AI perbaiki</button>
            <button id="artifact-save-file-btn" class="hidden pz-art-btn is-main">Simpan ke file</button>
            <span class="flex-1"></span>
            <button id="artifact-viewport-btn" class="pz-art-btn" title="Lebar pratinjau: desktop atau ponsel"><i data-lucide="smartphone" class="w-3 h-3"></i><span>Desktop</span></button>
            <button id="artifact-reload-btn" class="pz-art-btn" title="Jalankan ulang" aria-label="Jalankan ulang artifact"><i data-lucide="refresh-cw" class="w-3 h-3"></i></button>
            <button id="artifact-copy-btn" class="pz-art-btn" title="Salin kode" aria-label="Salin kode artifact"><i data-lucide="copy" class="w-3 h-3"></i></button>
            <button id="artifact-download-btn" class="pz-art-btn" title="Simpan sebagai file" aria-label="Simpan artifact sebagai file"><i data-lucide="download" class="w-3 h-3"></i></button>
            <button id="artifact-delete-btn" class="pz-art-btn" title="Hapus artifact dari daftar" aria-label="Hapus artifact dari daftar"><i data-lucide="trash-2" class="w-3 h-3"></i></button>
          </div>
`);

  patchBetween('reply -> artifacts', '    function registerArtifactsFromContent(content, sourceTitle) {', '    function updateArtifactBadge() {',
    `    function registerArtifactsFromContent(content, sourceTitle) {
      return window.pzArtifacts ? window.pzArtifacts.fromReply(content, sourceTitle) : Promise.resolve(null);
    }

`);
  patch('closing a panel stops the artifact; a panel can be opened without toggling',
    `        el.classList.add('hidden');
        el.classList.remove('flex');
      });
    }

    function openRightDrawer(which) {`,
    `        el.classList.add('hidden');
        el.classList.remove('flex');
      });
      if (window.pzArtifacts) window.pzArtifacts.closed();
    }

    // stay: keep the panel open when it already is (the header buttons toggle it).
    function openRightDrawer(which, stay) {`);
  patch('opening an open panel refreshes it',
    `      const isOpen = !el.classList.contains('hidden');
      closeAllRightDrawers();`,
    `      const isOpen = !el.classList.contains('hidden');
      if (isOpen && stay) { if (which === 'artifact') renderArtifactDrawer(); if (which === 'hub') renderHubDrawer(); return; }
      closeAllRightDrawers();`);
  patchBetween('old pipeline', "    let artifactTab = 'preview';\n", '    // ---------- HERMES HUB DRAWER',
    `    function setArtifactTabUI(tab) { if (window.pzArtifacts) window.pzArtifacts.setTab(tab); }
    function renderArtifactDrawer() { if (window.pzArtifacts) window.pzArtifacts.render(); }

`);
  patchBetween('old controls', '      // Artifact Controls (Live Preview, Code, Live Edit, Desktop/Mobile)\n', "        URL.revokeObjectURL(url); showToast('Artifact berhasil diunduh');\n      });\n",
    '      // Artifact controls\n      if (window.pzArtifacts) window.pzArtifacts.bind();\n', true);
  patchBetween('preview button of a code block', '            const txt = el.textContent.trim();\n            const isMmd =', "          }\n          return;\n        }\n        const speakBtn",
    "            window.pzArtifacts.fromBlock(previewBtn.getAttribute('data-preview-code'), el.textContent);\n");
};
