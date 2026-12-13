/**
 * The companion pet also lives outside the window (src/pet-window.js, renderer/desktop/pet/). The drawing moved to
 * desktop/pet/art.js, which the pet window uses too, and "Hide Web" (an empty page in a window that stayed open) became
 * "Sembunyikan": the window really goes away and the pet stays on the desktop.
 */
module.exports = ({ patch, patchEdge, patchBetween }) => {
  patchEdge('pet: the drawing is a file of its own', '  <script src="assets/vendor/qrcode.min.js"></script>\n', '  <script src="assets/vendor/qrcode.min.js"></script>\n  <script src="desktop/pet/art.js"></script>\n', 'first');
  patchBetween('pet: catalogue from art.js', '    const PET_CATALOG = {\n', '    const petState = {', '    const PET_CATALOG = window.pzPetArt.CATALOG;\n\n');
  patchBetween('pet: drawing from art.js', '    function drawPetCanvas(ctx, now) {\n', '    function animatePetLoop(now) {',
    "    function drawPetCanvas(ctx, now) { window.pzPetArt.draw(ctx, now, petState, document.documentElement.classList.contains('dark-theme')); }\n\n");

  // ---- state: desktop = also outside the window, desk = its place there, away = it is there now
  patch('pet: state', '      miniChatOpen: false,\n      webHidden: false,\n', '      miniChatOpen: false,\n      webHidden: false,\n      desktop: true,\n      desk: null,\n      away: false,\n');
  patch('pet: load', "        if (typeof savedPet.visible === 'boolean') petState.visible = savedPet.visible;\n",
    "        if (typeof savedPet.visible === 'boolean') petState.visible = savedPet.visible;\n        if (typeof savedPet.desktop === 'boolean') petState.desktop = savedPet.desktop;\n        if (savedPet.desk && Number.isFinite(savedPet.desk.x) && Number.isFinite(savedPet.desk.y)) petState.desk = { x: savedPet.desk.x, y: savedPet.desk.y };\n");
  patch('pet: save', '          energy: Math.round(petState.energy)\n        }));', '          energy: Math.round(petState.energy),\n          desktop: petState.desktop,\n          desk: petState.desk\n        }));');
  patch('pet: not drawn twice', '      if (petState.visible && actor && canvas) {\n', '      if (petState.visible && !petState.away && actor && canvas) {\n');

  // ---- the animations of the page: measured on a 144 Hz screen, they ran 144 times per second, also in a hidden window
  patch('animation: one clock', '    function animateGuardianLoop(now) {\n', `    /** Calls draw about 60 times per second (not 144 on a fast screen), and 3 times per second while nobody can see this window. */
    function pzAnimate(draw) {
      let last = 0;
      const loop = (now) => {
        if (now - last >= 13) { last = now; draw(now); }
        if (window.pzOffScreen) setTimeout(() => requestAnimationFrame(loop), 330); else requestAnimationFrame(loop);
      };
      requestAnimationFrame(loop);
    }

    function animateGuardianLoop(now) {
`);
  patch('animation: mascot', '      requestAnimationFrame(animateGuardianLoop);\n    }\n    requestAnimationFrame(animateGuardianLoop);\n', '    }\n    pzAnimate(animateGuardianLoop);\n');
  patch('animation: pet', '      requestAnimationFrame(animatePetLoop);\n    }\n    requestAnimationFrame(animatePetLoop);\n', '    }\n    pzAnimate(animatePetLoop);\n');

  // ---- "Hide Web" -> the window is really hidden
  patchBetween('pet: hide for real', '    function setWebHiddenMode(hidden) {\n', '    function positionPetMiniChat() {',
    "    function setWebHiddenMode(hidden) {\n      const panel = document.getElementById('pet-panel');\n      if (panel) panel.classList.add('hidden');\n      if (hidden) window.pzPet.hideApp(); else window.pzPet.showApp();\n    }\n\n");
  patchBetween('pet: no restore bar', '  <!-- Restore Bar when Web is Hidden (Pet-Only Mode) -->\n', '  <!-- Interactive Archival Companion Pet Stage -->', '');
  patchBetween('pet: no restore bar (style)', '    #web-hidden-restore-bar {\n', '    /* Antigravity-Style Collapsible Desktop Sidebar', '    body.pz-pet-away #pet-stage, body.pz-pet-away #pet-mini-chat { display: none; }\n');
  patchBetween('pet: no empty page (style)', '    body.web-hidden-mode {\n', '    #pet-speech-bubble {', '');
  patch('pet: no restore bar (click)', "      const restoreWebBtn = document.getElementById('restore-web-btn');\n      if (restoreWebBtn) restoreWebBtn.addEventListener('click', () => setWebHiddenMode(false));\n", '');
  patch('pet: button in the mini chat', 'text-rust" title="Sembunyikan atau tampilkan Web utama">Hide Web</button>', 'text-rust" title="Sembunyikan jendela aplikasi; pet tetap di desktop">Sembunyikan</button>');
  patch('pet: button in the panel', '<button id="pet-action-hideweb-btn" class="archival-btn py-1.5 px-2 font-mono text-[10px] uppercase tracking-wider text-rust">Hide Web</button>',
    '<button id="pet-action-hideweb-btn" class="archival-btn py-1.5 px-2 font-mono text-[10px] uppercase tracking-wider text-rust" title="Sembunyikan jendela aplikasi; pet tetap di desktop">Sembunyikan App</button>');
  patch('pet: button label in the page code (mini chat)', "addEventListener('click', () => setWebHiddenMode(!petState.webHidden));\n      const panelChatBtn", "addEventListener('click', () => setWebHiddenMode(true));\n      const panelChatBtn");
  patch('pet: button label in the page code (panel)', "if (panelHideWebBtn) panelHideWebBtn.addEventListener('click', () => setWebHiddenMode(!petState.webHidden));", "if (panelHideWebBtn) panelHideWebBtn.addEventListener('click', () => setWebHiddenMode(true));");

  patch('pet: translations', "      'Hide Web': ['Hide Web', 'Webを隠す', '웹 숨기기', '隐藏主界面', 'Ocultar Web', 'Masquer Web', 'Web ausblenden', 'إخفاء الواجهة', 'Ocultar Web', 'Скрыть окно', 'Sorok Web'],\n",
    "      'Sembunyikan App': ['Hide App', 'アプリを隠す', '앱 숨기기', '隐藏应用', 'Ocultar App', 'Masquer l’app', 'App ausblenden', 'إخفاء التطبيق', 'Ocultar App', 'Скрыть окно', 'Sorok Aplikasi'],\n      'Tetap di Desktop': ['Stay on Desktop', 'デスクトップに常駐', '바탕화면에 유지', '常驻桌面', 'Siempre en el escritorio', 'Rester sur le bureau', 'Auf dem Desktop bleiben', 'البقاء على سطح المكتب', 'Ficar na área de trabalho', 'Оставаться на столе', 'Kekal di Desktop'],\n");

  // ---- the switch in the Pet Studio
  patch('pet: switch for the desktop', '    <div class="grid grid-cols-2 gap-1.5 mb-2">\n      <button id="pet-action-chat-btn"',
    '    <div class="flex items-center justify-between gap-2 mb-2.5 p-2 bg-surfaceAlt border border-borderCol">\n      <div class="min-w-0">\n        <div class="font-mono text-[10px] font-semibold uppercase">Tetap di Desktop</div>\n        <div class="text-[10px] text-inkMuted leading-snug">Pet tetap tampil saat aplikasi di-minimize, disembunyikan, atau tertutup program lain.</div>\n      </div>\n      <button id="pet-desktop-btn" class="archival-btn-ink py-1 px-2 font-mono text-[10px] uppercase shrink-0" aria-pressed="true">Nyala</button>\n    </div>\n\n    <div class="grid grid-cols-2 gap-1.5 mb-2">\n      <button id="pet-action-chat-btn"');
};
