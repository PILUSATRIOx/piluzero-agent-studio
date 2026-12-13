/**
 * PILUSZERO Layout Guard — nothing gets clipped, whatever the window size or open panels.
 *
 *  - Side panels (Hub, Params, Artifact, Browser) are re-fitted whenever one opens/closes, the
 *    window resizes, the sidebar toggles or a drawer is dragged: the chat column always keeps at
 *    least MIN_CHAT px, a saved / expanded drawer width that no longer fits is clamped.
 *  - Header fits its row: when controls would overflow, it first hides the status pill, then the
 *    button labels (icons stay) — instead of wrapping text or pushing buttons off-screen.
 *  - Composer fits its column: when the message area gets short (narrow column + short window), it
 *    hides the shortcut hint, then the toolbar labels (icons stay), then shrinks the input — so the
 *    conversation always keeps room to read.
 *  - Everything is recomputed from the current state, so the layout always returns to normal.
 */
(function () {
  'use strict';
  if (!window.piluzeroDesktop || !window.piluzeroDesktop.isDesktop) return;

  const MIN_CHAT = 380;
  const MIN_DRAWER = 300;
  const MIN_MESSAGES = 160; // px of conversation that must stay visible above the composer
  const DRAWERS = ['hub-drawer', 'params-drawer', 'artifact-drawer', 'browser-drawer'];

  const st = document.createElement('style');
  st.id = 'pz-layout-guard-style';
  st.textContent = `
    #agent-state-pill, #agent-state-text { white-space: nowrap; }
    header { min-width: 0; overflow: hidden; }
    header button { white-space: nowrap; flex-shrink: 0; }
    #view-chat > main.pz-cmp-1 .pz-composer-hint { display: none !important; }
    #view-chat > main.pz-cmp-1 #pz-ai-setup { padding: 6px 8px !important; }
    #view-chat > main.pz-cmp-1 #pz-ai-setup .pz-ai-text { display: none !important; }
    #view-chat > main.pz-cmp-2 .pz-composer-tools > label > span,
    #view-chat > main.pz-cmp-2 .pz-composer-tools button > span:not([id]),
    #view-chat > main.pz-cmp-2 #exec-mode-label { display: none !important; }
    #view-chat > main.pz-cmp-2 .pz-composer-tools { flex-wrap: nowrap !important; }
    #view-chat > main.pz-cmp-3 #prompt-input { min-height: 0 !important; max-height: 72px !important; }
    #view-chat > main.pz-cmp-3 #pz-ai-setup .pz-ai-actions [data-pz-ai="webgpu"] { display: none !important; }
    header.pz-hdr-1 #agent-state-pill { display: none !important; }
    header.pz-hdr-2 button > span.hidden { display: none !important; }
    header.pz-hdr-2 #active-model-label { max-width: 96px !important; }
    header.pz-hdr-3 #active-model-label { max-width: 64px !important; }
    header.pz-hdr-3 #active-provider-chip { display: none !important; }
    header.pz-hdr-4 #toggle-pet-panel-btn, header.pz-hdr-4 #open-cmd-palette-btn, header.pz-hdr-4 #theme-toggle-btn { display: none !important; }
    header.pz-hdr-4 #active-model-label { max-width: 48px !important; }
    #view-chat > main { min-width: 0; }
    /* lists above the message box: never taller than the room below the header (their own list scrolls) */
    #tools-popover:not(.hidden), #slash-popover:not(.hidden) { display: flex; flex-direction: column; max-height: var(--pz-pop-room, 60vh); }
    #tools-popover > *, #slash-popover > * { flex: 0 0 auto; }
    #tools-popover > #tools-popover-list, #slash-popover > #slash-popover-list { flex: 0 1 auto; min-height: 0; }

    /* ---- sidebar: always fits the window height (short laptop screens, zoomed displays) ---- */
    #sidebar { overflow-y: auto; overflow-x: hidden; scrollbar-width: thin; }
    #sidebar > * { flex-shrink: 0; }
    #sidebar #thread-list { flex: 1 1 auto; min-height: 56px; }
    #sidebar #sidebar-profile-card .truncate, #sidebar #sidebar-token-readout { min-width: 0; }
    /* level 1: tighter spacing */
    #sidebar.pz-sb-1 > div:first-child { padding-top: 8px; padding-bottom: 8px; }
    #sidebar.pz-sb-1 #new-chat-btn { padding-top: 6px; padding-bottom: 6px; }
    #sidebar.pz-sb-1 #new-chat-btn { margin: 0; }
    #sidebar.pz-sb-1 .nav-view-btn { padding-top: 4px; padding-bottom: 4px; }
    #sidebar.pz-sb-1 nav, #sidebar.pz-sb-1 #sidebar-profile-card { padding-top: 6px; padding-bottom: 6px; }
    #sidebar.pz-sb-1 #sidebar-token-bar { margin: 0; }
    /* level 2: secondary rows go away (still reachable via Command Palette / Params) */
    #sidebar.pz-sb-2 #sidebar-profile-card > div:last-child { display: none !important; }
    #sidebar.pz-sb-2 #piluzero-logo-svg { width: 32px; height: 32px; }
    /* level 3: profile card collapses to the thin "tampilkan" bar, search hides */
    #sidebar.pz-sb-3 #sidebar-profile-card { display: none !important; }
    #sidebar.pz-sb-3 .pz-thread-search { display: none !important; }
  `;
  document.head.appendChild(st);

  // Computed style only: Tailwind patterns like "hidden md:inline-flex" are visible on desktop.
  const visible = (el) => { if (!el) return false; const cs = getComputedStyle(el); const r = el.getBoundingClientRect(); return cs.display !== 'none' && cs.visibility !== 'hidden' && r.width > 0 && r.height > 0; };

  function fitDrawers() {
    if (window.innerWidth < 768) return; // phones/narrow: drawers are full-screen overlays by design
    const open = DRAWERS.map((id) => document.getElementById(id)).filter((d) => visible(d) && getComputedStyle(d).position !== 'absolute');
    if (!open.length) return;
    const host = open[0].parentElement;
    const hostW = host.getBoundingClientRect().width;
    let others = 0;
    open.forEach((d) => { others += d.getBoundingClientRect().width; });
    if (hostW - others >= MIN_CHAT) return;
    // Shrink the widest resizable drawers first, never below MIN_DRAWER.
    let excess = MIN_CHAT - (hostW - others);
    open.sort((a, b) => b.getBoundingClientRect().width - a.getBoundingClientRect().width).forEach((d) => {
      if (excess <= 0) return;
      const w = d.getBoundingClientRect().width;
      const next = Math.max(MIN_DRAWER, Math.floor(w - excess));
      if (next < w) { d.style.width = next + 'px'; d.style.minWidth = '0'; excess -= (w - next); }
    });
  }

  // Controls that sit on top of each other (left and right header groups colliding).
  function headerOverlaps(header) {
    const els = [...header.querySelectorAll('button, #agent-state-pill')].filter((b) => visible(b) && !b.closest('#model-picker-menu') && !b.parentElement.closest('button'));
    const rects = els.map((b) => ({ b, r: b.getBoundingClientRect() }));
    const hits = [];
    for (let i = 0; i < rects.length; i++) for (let j = i + 1; j < rects.length; j++) {
      const a = rects[i].r; const c = rects[j].r;
      if (a.left < c.right - 1 && c.left < a.right - 1 && a.top < c.bottom - 1 && c.top < a.bottom - 1) hits.push([rects[i].b, rects[j].b]);
    }
    return hits;
  }

  function fitHeader() {
    const header = document.querySelector('header');
    if (!header) return;
    header.classList.remove('pz-hdr-1', 'pz-hdr-2', 'pz-hdr-3', 'pz-hdr-4');
    const overflowing = () => {
      if (header.scrollWidth > header.clientWidth + 1) return true;
      if (headerOverlaps(header).length) return true;
      const hr = header.getBoundingClientRect();
      return [...header.querySelectorAll('button, #agent-state-pill')].some((b) => {
        if (!visible(b) || b.closest('#model-picker-menu')) return false;
        const r = b.getBoundingClientRect();
        return r.right > Math.min(hr.right, window.innerWidth) + 1 || b.scrollHeight > b.clientHeight + 2;
      });
    };
    for (let level = 1; level <= 4 && overflowing(); level++) header.classList.add('pz-hdr-' + level);
  }

  // Sidebar: the thread list absorbs height first; when the fixed parts still don't fit,
  // step down through compact levels. As a last resort the sidebar scrolls (never clipped).
  function fitSidebar() {
    const sb = document.getElementById('sidebar');
    if (!sb) return;
    sb.classList.remove('pz-sb-1', 'pz-sb-2', 'pz-sb-3');
    const list = document.getElementById('thread-list');
    const tooTall = () => sb.scrollHeight > sb.clientHeight + 1 || (list && list.getBoundingClientRect().height < 56);
    for (let level = 1; level <= 3 && tooTall(); level++) sb.classList.add('pz-sb-' + level);
  }

  // Mark the composer parts once (the original markup has no ids for them).
  function tagComposer() {
    const hint = document.getElementById('composer-endpoint-hint');
    if (hint && hint.parentElement) hint.parentElement.classList.add('pz-composer-hint');
    const mic = document.getElementById('voice-input-btn');
    if (mic && mic.parentElement) mic.parentElement.classList.add('pz-composer-tools');
  }

  function fitComposer() {
    const main = document.querySelector('#view-chat > main');
    const sc = document.getElementById('chat-scroll');
    if (!main || !sc) return;
    tagComposer();
    main.classList.remove('pz-cmp-1', 'pz-cmp-2', 'pz-cmp-3');
    if (!visible(sc)) return;
    const short = () => sc.getBoundingClientRect().height < MIN_MESSAGES;
    for (let level = 1; level <= 3 && short(); level++) main.classList.add('pz-cmp-' + level);
  }

  function fitPopovers() {
    const header = document.querySelector('header');
    const pop = document.getElementById('tools-popover');
    if (!header || !pop) return;
    const box = pop.parentElement.getBoundingClientRect(); // both lists stand on the top edge of the message box
    if (box.height) document.documentElement.style.setProperty('--pz-pop-room', Math.max(120, Math.floor(box.top - header.getBoundingClientRect().bottom - 18)) + 'px');
  }

  let raf = 0;
  function schedule() {
    if (raf) return;
    raf = requestAnimationFrame(() => { raf = 0; try { fitAll(); } catch (_) {} });
  }
  const mo = new MutationObserver(schedule);
  function fitAll() {
    fitDrawers(); fitHeader(); fitSidebar(); fitComposer(); fitPopovers();
    // Fitting takes the compact classes off, measures and puts them back: those records are its own. Left in the queue
    // they asked for the next fit, forever (measured up to v1.3.0: about 145 fits a second in an idle window).
    mo.takeRecords();
  }

  window.addEventListener('resize', schedule);
  const watch = () => {
    DRAWERS.forEach((id) => { const d = document.getElementById(id); if (d) mo.observe(d, { attributes: true, attributeFilter: ['class', 'style'] }); });
    mo.observe(document.body, { attributes: true, attributeFilter: ['class'] });
    // What the header and the sidebar show also changes without a click and without changing their own size: the model
    // name after a detection, the state of the agent, the profile card. An observer runs before the next paint.
    const content = { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ['class', 'style', 'hidden'] };
    const sb = document.getElementById('sidebar');
    if (sb) mo.observe(sb, content);
    const hdr = document.querySelector('header');
    if (hdr) mo.observe(hdr, content);
    // Text gets its real width when its font has arrived.
    if (document.fonts) { document.fonts.ready.then(schedule); document.fonts.addEventListener('loadingdone', schedule); }
    if (hdr && window.ResizeObserver) new ResizeObserver(schedule).observe(hdr);
    const view = document.getElementById('view-chat');
    if (view && window.ResizeObserver) new ResizeObserver(schedule).observe(view);
    // The composer grows / shrinks on its own (setup bar, attachments, long drafts): refit then too.
    const strip = document.getElementById('attachment-strip');
    if (strip && strip.parentElement && window.ResizeObserver) new ResizeObserver(schedule).observe(strip.parentElement);
    schedule();
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', watch); else watch();
  document.addEventListener('click', () => setTimeout(schedule, 60), true);
  window.pzLayoutGuard = { fit: fitAll, headerOverlaps: () => headerOverlaps(document.querySelector('header')).map((p) => p.map((b) => b.id || b.textContent.trim().slice(0, 16))), MIN_CHAT };
})();
