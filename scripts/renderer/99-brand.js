/**
 * Display name PILUSZERO. Runs last: every anchor above is written with the old spelling of the source HTML.
 */
module.exports = ({ patch, edit }) => {
// ---------------------------------------------------------------------------
// 8. Brand name: the product is called PILUSZERO (since v1.1.3). The source HTML (read-only) still says PILUZERO,
//    so every visible "PILUZERO" is renamed here, after all anchors above have matched. Technical names keep the
//    old spelling: PILUZERO_* globals/env vars, PILUZERO-MEMORY.md, the "PILUZERO Workspace" folder and
//    PILUZERO.exe (install folder and user data stay where they are, so updates and saved data keep working).
// ---------------------------------------------------------------------------
// The header wordmark and the intro animations spell the name in pieces ("PILU" + rust italic "ZERO", or one letter
// at a time with ZERO in rust), so they are renamed here explicitly: PILUS + ZERO, nine letters, ZERO = letters 5-8.
patch('brand: header wordmark PILUS + ZERO',
  '<span>PILU</span><span class="italic text-rust">ZERO</span>',
  '<span>PILUS</span><span class="italic text-rust">ZERO</span>');
patch('brand: intro wordmark letters (same letter spacing as the 8-letter name)',
  "      const chars = ['P', 'I', 'L', 'U', 'Z', 'E', 'R', 'O'];\n      const fontSize = Math.min(w * 0.105, h * 0.195);\n      const span = Math.min(w * 0.60, fontSize * 5.0);",
  "      const chars = ['P', 'I', 'L', 'U', 'S', 'Z', 'E', 'R', 'O'];\n      const fontSize = Math.min(w * 0.105, h * 0.195);\n      const span = Math.min(w * 0.60, fontSize * 5.0) * (chars.length - 0.6) / 7.4;");
patch('brand: intro wordmark rust underline under ZERO',
  'const zStart = sx + 4 * sp - sp * 0.42, zEnd = sx + 7 * sp + sp * 0.42;',
  'const zStart = sx + 5 * sp - sp * 0.42, zEnd = sx + 8 * sp + sp * 0.42;');
patch('brand: intro wordmark ZERO in rust',
  'ctx.fillStyle = idx >= 4 ? pal.rust : pal.ink;',
  'ctx.fillStyle = idx >= 5 ? pal.rust : pal.ink;');
patch('brand: intro split-flap letters',
  "        const chars = ['P', 'I', 'L', 'U', 'Z', 'E', 'R', 'O'];\n        const alpha = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';",
  "        const chars = ['P', 'I', 'L', 'U', 'S', 'Z', 'E', 'R', 'O'];\n        const alpha = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';");
patch('brand: intro split-flap ZERO in rust',
  "ctx.fillStyle = (locked && idx >= 4) ? pal.rust : '#16120E';",
  "ctx.fillStyle = (locked && idx >= 5) ? pal.rust : '#16120E';");

let brandRenamed = 0;
edit((html) => html.replace(/PILUZERO(?![A-Za-z0-9_]|-MEMORY|\.exe| Workspace)/g, () => { brandRenamed++; return 'PILUSZERO'; }));
if (brandRenamed < 50) {
  console.error(`[patch] FAILED: brand rename hit only ${brandRenamed} places (the source HTML changed?)`);
  process.exit(1);
}
console.log(`[patch] brand: ${brandRenamed} x PILUZERO -> PILUSZERO`);
};
