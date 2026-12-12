/**
 * Layout fixes of the page itself (the parts that depend on the window size live in renderer/desktop/ui/layout-guard.js).
 */
module.exports = ({ patch }) => {
  // A new chat opened from a long one kept the old scroll position: the mascot was cut off at the top.
  patch('welcome: starts at the top',
    "        updateContextMeter();\n        if (typeof translateDomTree === 'function' && state.lang && state.lang !== 'id') translateDomTree(state.lang);\n        return;\n      }\n\n      container.innerHTML = thread.messages.map(",
    "        document.getElementById('chat-scroll').scrollTop = 0;\n        updateContextMeter();\n        if (typeof translateDomTree === 'function' && state.lang && state.lang !== 'id') translateDomTree(state.lang);\n        return;\n      }\n\n      container.innerHTML = thread.messages.map(");
  // Columns follow the width of the chat column (an open side panel makes it narrow), not of the window.
  patch('welcome: starter cards follow the column',
    '<div class="grid grid-cols-1 sm:grid-cols-2 gap-2.5 w-full max-w-2xl mt-5 text-left">',
    '<div class="pz-starters grid gap-2.5 w-full max-w-2xl mt-5 text-left">');
  // Six tabs fit the drawer without a scrollbar.
  patch('hub tabs: no scrollbar', 'flex gap-0.5 bg-surfaceAlt/50 overflow-x-auto">\n            <button data-hub-tab="memory"', 'flex gap-0.5 bg-surfaceAlt/50">\n            <button data-hub-tab="memory"');
  patch('hub tabs: active', "'hub-tab-btn px-3 py-1.5 font-mono text-[10px] uppercase tracking-wider border-t border-l border-r border-ink bg-surface text-ink -mb-px'", "'hub-tab-btn flex-1 px-1 py-1.5 text-center font-mono text-[10px] uppercase tracking-wide border-t border-l border-r border-ink bg-surface text-ink -mb-px'");
  patch('hub tabs: others', "'hub-tab-btn px-3 py-1.5 font-mono text-[10px] uppercase tracking-wider border border-transparent text-inkMuted hover:text-ink'", "'hub-tab-btn flex-1 px-1 py-1.5 text-center font-mono text-[10px] uppercase tracking-wide border border-transparent text-inkMuted hover:text-ink'");
};
