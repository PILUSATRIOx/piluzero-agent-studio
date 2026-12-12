/**
 * SVG icons instead of emoji and pictographs.
 */
module.exports = ({ patch, patchEdge, patchRegex, root, path }) => {
// ---------------------------------------------------------------------------
// 6b. No emoji / pictographic glyphs anywhere in the UI: custom SVG icons instead
//     (same icon set as renderer/desktop/ui/icons.js, which also guards text at runtime).
// ---------------------------------------------------------------------------
const { pzIcon } = require(path.join(root, 'renderer', 'desktop', 'ui', 'icons.js'));
patch('glyph: sketch mode UI', '<option value="ui">UI Wireframe → HTML/Tailwind</option>', '<option value="ui">UI Wireframe ke HTML/Tailwind</option>');
patch('glyph: sketch mode diagram', '<option value="diagram">Diagram Blok / SCADA → Mermaid</option>', '<option value="diagram">Diagram Blok / SCADA ke Mermaid</option>');
patch('glyph: sketch mode circuit', '<option value="circuit">Sketsa Teknis / Rangkaian → Analisis</option>', '<option value="circuit">Sketsa Teknis / Rangkaian ke Analisis</option>');
patch('glyph: sketch send button', 'tracking-wider shrink-0">Kirim ke Sang Penjaga →</button>', `tracking-wider shrink-0 inline-flex items-center gap-1.5">Kirim ke Sang Penjaga ${pzIcon('arrow-right')}</button>`);
patchRegex('glyph: sketch send i18n', /^(\s*)'Kirim ke Sang Penjaga →': \[(.*)\],$/m, (_m, ind, vals) => `${ind}'Kirim ke Sang Penjaga': [${vals.replace(/ [→←]'/g, "'")}],`);
patch('glyph: browser back', 'title="Kembali">◀</button>', `title="Kembali">${pzIcon('chevron-left')}</button>`);
patch('glyph: browser forward', 'title="Maju">▶</button>', `title="Maju">${pzIcon('chevron-right')}</button>`);
patch('glyph: browser reload', 'title="Muat Ulang">↻</button>', `title="Muat Ulang">${pzIcon('rotate-cw')}</button>`);
patch('glyph: project card link', '<span class="font-mono text-[10px] text-inkMuted">↗</span>', `<span class="text-inkMuted">${pzIcon('arrow-up-right')}</span>`);
patch('glyph: snake game pad',
  '<button data-d="0,-1">▲</button><div></div><button data-d="-1,0">◀</button><button data-d="0,1">▼</button><button data-d="1,0">▶</button>',
  ['0,-1:tri-up', '-1,0:tri-left', '0,1:tri-down', '1,0:tri-right'].map((x) => { const [d, n] = x.split(':'); return `<button data-d="${d}" aria-label="${n.slice(4)}">${pzIcon(n, { size: '16px' })}</button>`; }).join('').replace('</button><button data-d="-1,0"', '</button><div></div><button data-d="-1,0"'));
patch('glyph: skill status text', 'aktif di **Agent Hub → Skills**', 'aktif di **Agent Hub / Skills**');
patch('glyph: huggingface detail link', 'uppercase">Detail ↗</a>', `uppercase inline-flex items-center gap-1">Detail ${pzIcon('arrow-up-right')}</a>`);
// Code block header: plain classes instead of :has() selectors (measured: :has() on every chat
// div cost ~40% of each renderChat — 136 ms vs 80 ms on a 120-message thread).
patch('code block header classes',
  '<div class="flex items-center justify-between px-3 py-1.5 bg-[#2A1F15] border-b border-[#463627] font-mono text-[10px] uppercase tracking-widest">\n              <span class="text-[#D49B2A]">${escapeHtml(blk.lang)}</span>\n              <div class="flex items-center gap-1.5">',
  '<div class="pz-code-head flex items-center justify-between px-3 py-1.5 bg-[#2A1F15] border-b border-[#463627] font-mono text-[10px] uppercase tracking-widest">\n              <span class="pz-code-lang text-[#D49B2A]">${escapeHtml(blk.lang)}</span>\n              <div class="pz-code-actions flex items-center gap-1.5">');
patch('thread search section class', '<!-- Search Conversations -->\n      <div class="px-3 pt-3 pb-2">', '<!-- Search Conversations -->\n      <div class="pz-thread-search px-3 pt-3 pb-2">');
patch('glyph: i18n ko conversion', "'15 kW → HP 즉시 변환'", "'15 kW를 HP로 즉시 변환'");
};
