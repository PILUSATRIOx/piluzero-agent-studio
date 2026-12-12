/**
 * PILUSZERO custom icon set + emoji guard — the UI uses no emoji or pictographic glyphs.
 *
 *  - pzIcon(name, opts) returns an inline SVG (24px grid, stroke = currentColor), drawn to match
 *    the Archival line style of the bundled Lucide icons. Used by the desktop modules and, at
 *    build time, by scripts/patch-renderer.js (this file is also a CommonJS module).
 *  - Emoji guard: any emoji that reaches the screen at runtime (model replies, user text, data
 *    from the web) is removed from visible text. Code blocks, editors and inputs are left as-is
 *    so code is never altered.
 */
(function (root) {
  'use strict';
  const P = {
    'arrow-right': '<path d="M5 12h14"/><path d="m13 6 6 6-6 6"/>',
    'arrow-up-right': '<path d="M7 17 17 7"/><path d="M8 7h9v9"/>',
    'chevron-left': '<path d="m15 18-6-6 6-6"/>',
    'chevron-right': '<path d="m9 18 6-6-6-6"/>',
    'rotate-cw': '<path d="M20 12a8 8 0 1 1-2.34-5.66"/><path d="M20 4v5h-5"/>',
    check: '<path d="M20 6 9 17l-5-5"/>',
    x: '<path d="M18 6 6 18"/><path d="m6 6 12 12"/>',
    ban: '<circle cx="12" cy="12" r="9"/><path d="m5.7 5.7 12.6 12.6"/>',
    undo: '<path d="M9 14 4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11"/>',
    trash: '<path d="M3 6h18"/><path d="M8 6V4h8v2"/><path d="m19 6-1 14H6L5 6"/><path d="M10 11v6"/><path d="M14 11v6"/>',
    'corner-down-left': '<path d="m9 10-5 5 5 5"/><path d="M20 4v7a4 4 0 0 1-4 4H4"/>',
    'check-square': '<rect x="3" y="3" width="18" height="18" rx="2"/><path d="m8 12 3 3 5-6"/>',
    square: '<rect x="3" y="3" width="18" height="18" rx="2"/>',
    hourglass: '<path d="M6 3h12"/><path d="M6 21h12"/><path d="M7 3v3a5 5 0 0 0 10 0V3"/><path d="M7 21v-3a5 5 0 0 1 10 0v3"/>',
    'tri-up': '<path d="M12 5 20 18H4Z" fill="currentColor" stroke="none"/>',
    'tri-down': '<path d="M12 19 4 6h16Z" fill="currentColor" stroke="none"/>',
    'tri-left': '<path d="M5 12 18 4v16Z" fill="currentColor" stroke="none"/>',
    'tri-right': '<path d="M19 12 6 20V4Z" fill="currentColor" stroke="none"/>'
  };

  function pzIcon(name, opts) {
    const o = opts || {};
    const size = o.size || '1em';
    const body = P[name] || P.square;
    return `<svg class="pz-ic${o.cls ? ' ' + o.cls : ''}" viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="${o.stroke || 2}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false" style="display:inline-block;vertical-align:-0.125em;flex-shrink:0">${body}</svg>`;
  }

  // Emoji sequences: flags, keycaps, pictographs with skin tones / variation selectors / ZWJ joins.
  // © ® ™ are typography, not emoji, and stay.
  const PIC = '(?:(?![\\u00A9\\u00AE\\u2122])\\p{Extended_Pictographic})';
  const EMOJI_RE = new RegExp(`[\\u{1F1E6}-\\u{1F1FF}]{1,2}|[#*0-9]\\uFE0F?\\u20E3|${PIC}[\\uFE0E\\uFE0F]?[\\u{1F3FB}-\\u{1F3FF}]?(?:\\u200D${PIC}[\\uFE0E\\uFE0F]?[\\u{1F3FB}-\\u{1F3FF}]?)*`, 'gu');
  const stripEmoji = (s) => String(s).replace(EMOJI_RE, '').replace(/[️⃣]/g, '');
  const hasEmoji = (s) => { EMOJI_RE.lastIndex = 0; return EMOJI_RE.test(String(s)); };

  const api = { pzIcon, icons: Object.keys(P), stripEmoji, hasEmoji, EMOJI_RE };
  if (typeof module === 'object' && module.exports) { module.exports = api; return; }

  root.pzIcon = pzIcon;
  root.pzEmoji = api;

  // ---- runtime guard -------------------------------------------------------------------------
  const SKIP = 'pre, code, textarea, input, script, style, [contenteditable=""], [contenteditable="true"], .CodeMirror, .cm-editor, svg';
  const clean = (node) => {
    if (node.nodeType !== 3) return;
    const v = node.nodeValue;
    if (!v || !hasEmoji(v)) return;
    const p = node.parentElement;
    if (!p || p.closest(SKIP)) return;
    node.nodeValue = stripEmoji(v).replace(/ {2,}/g, ' ');
  };
  const sweep = (el) => {
    if (!el) return;
    if (el.nodeType === 3) { clean(el); return; }
    if (el.nodeType !== 1 || el.closest(SKIP)) return;
    // One regex over the subtree text first: the walk only runs when an emoji is actually there
    // (re-rendering a long chat adds thousands of text nodes per frame).
    if (hasEmoji(el.textContent || '')) {
      const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      let n; const list = [];
      while ((n = w.nextNode())) list.push(n);
      list.forEach(clean);
    }
    // attributes people read: tooltips, placeholders, accessible names
    [el, ...el.querySelectorAll('[title], [placeholder], [aria-label]')].forEach((x) => {
      if (!x.getAttribute) return;
      ['title', 'placeholder', 'aria-label'].forEach((a) => { const v = x.getAttribute(a); if (v && hasEmoji(v)) x.setAttribute(a, stripEmoji(v).trim()); });
    });
  };
  let observer = null;
  const start = () => {
    sweep(document.body);
    observer = new MutationObserver((muts) => {
      for (const m of muts) {
        if (m.type === 'characterData') clean(m.target);
        else if (m.type === 'attributes') sweep(m.target.nodeType === 1 ? m.target : null);
        else m.addedNodes.forEach(sweep);
      }
    });
    observer.observe(document.body, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['title', 'placeholder', 'aria-label'] });
    api.observer = observer;
    // the document title too (notifications / taskbar)
    if (hasEmoji(document.title)) document.title = stripEmoji(document.title).trim();
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();
})(typeof window !== 'undefined' ? window : globalThis);
