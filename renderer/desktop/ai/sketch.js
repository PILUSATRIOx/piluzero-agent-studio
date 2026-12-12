/**
 * Sketch-to-Code: exact shape geometry of the whiteboard, for models that cannot see images.
 */
(function () {
  'use strict';
  const A = window.pzAI;
  if (!A) return;

  // ------------------------------------------------------------------ sketch geometry (for text-only models)
  const sketchGeo = [];
  function initSketchGeo() {
    const canvas = document.getElementById('sketch-canvas');
    if (!canvas || typeof sketchState === 'undefined') return;
    let cur = null;
    const pos = (e) => { const r = canvas.getBoundingClientRect(); return { x: Math.round((e.clientX - r.left) * (canvas.width / r.width)), y: Math.round((e.clientY - r.top) * (canvas.height / r.height)) }; };
    canvas.addEventListener('pointerdown', (e) => {
      const p = pos(e);
      if (sketchState.tool === 'text') {
        setTimeout(() => { const lbl = sketchState.labels[sketchState.labels.length - 1]; if (lbl) sketchGeo.push({ tool: 'text', x: p.x, y: p.y, text: lbl }); }, 0);
        return;
      }
      cur = { tool: sketchState.tool, x1: p.x, y1: p.y, x2: p.x, y2: p.y, minX: p.x, minY: p.y, maxX: p.x, maxY: p.y, color: sketchState.color };
    }, true);
    canvas.addEventListener('pointermove', (e) => {
      if (!cur) return;
      const p = pos(e);
      cur.x2 = p.x; cur.y2 = p.y;
      cur.minX = Math.min(cur.minX, p.x); cur.minY = Math.min(cur.minY, p.y); cur.maxX = Math.max(cur.maxX, p.x); cur.maxY = Math.max(cur.maxY, p.y);
    }, true);
    const end = () => { if (cur) { sketchGeo.push(cur); cur = null; } };
    canvas.addEventListener('pointerup', end, true);
    canvas.addEventListener('pointercancel', end, true);
    const undo = document.getElementById('sketch-undo-btn');
    if (undo) undo.addEventListener('click', () => { sketchGeo.pop(); }, true);
    const clear = document.getElementById('sketch-clear-btn');
    if (clear) clear.addEventListener('click', () => { sketchGeo.length = 0; }, true);
  }
  function describeSketch(canvas, mode) {
    const W = canvas.width; const H = canvas.height;
    const pct = (v, t) => Math.round((v / t) * 100);
    const lines = sketchGeo.map((g, i) => {
      if (g.tool === 'text') return `${i + 1}. label "${g.text}" di (${pct(g.x, W)}%, ${pct(g.y, H)}%)`;
      if (g.tool === 'rect') {
        const x = Math.min(g.x1, g.x2); const y = Math.min(g.y1, g.y2);
        return `${i + 1}. kotak x=${pct(x, W)}% y=${pct(y, H)}% lebar=${pct(Math.abs(g.x2 - g.x1), W)}% tinggi=${pct(Math.abs(g.y2 - g.y1), H)}%`;
      }
      if (g.tool === 'arrow') return `${i + 1}. panah dari (${pct(g.x1, W)}%, ${pct(g.y1, H)}%) ke (${pct(g.x2, W)}%, ${pct(g.y2, H)}%)`;
      if (g.tool === 'eraser') return `${i + 1}. hapus area (${pct(g.minX, W)}%-${pct(g.maxX, W)}%, ${pct(g.minY, H)}%-${pct(g.maxY, H)}%)`;
      return `${i + 1}. coretan bebas di area x ${pct(g.minX, W)}%-${pct(g.maxX, W)}%, y ${pct(g.minY, H)}%-${pct(g.maxY, H)}%`;
    });
    return `[Sketsa whiteboard ${W}x${H}px · mode ${mode} · ${sketchGeo.length} elemen, koordinat dalam % dari kiri-atas]\n${lines.join('\n') || '(kanvas kosong)'}`;
  }

  Object.assign(A, { describeSketch });
  initSketchGeo();
})();
