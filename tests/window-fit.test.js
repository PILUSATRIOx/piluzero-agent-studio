/**
 * Auto-fit for any monitor: for many real-world displays (resolution @ Windows scaling, taskbar
 * position, multi-monitor offsets) the window must be fully visible and the page must get at least
 * the CSS size the layout guard is tested for.
 *   node tests/window-fit.test.js
 */
const fit = require('../src/window-fit');

const TITLEBAR = 31; // Windows caption height in DIP
// [label, physical WxH, scale, taskbar px (physical) at bottom unless noted, x/y offset]
const MONITORS = [
  ['Laptop 1366x768 @100%', 1366, 768, 1, 48],
  ['Laptop 1366x768 @125%', 1366, 768, 1.25, 48],
  ['Laptop 1280x720 @100%', 1280, 720, 1, 48],
  ['Laptop 1280x720 @150%', 1280, 720, 1.5, 48],
  ['1440x900 @100%', 1440, 900, 1, 48],
  ['1600x900 @125%', 1600, 900, 1.25, 48],
  ['FHD 1920x1080 @100%', 1920, 1080, 1, 48],
  ['FHD 1920x1080 @125% (laptop pengguna)', 1920, 1080, 1.25, 60],
  ['FHD 1920x1080 @150%', 1920, 1080, 1.5, 72],
  ['FHD 1920x1080 @175%', 1920, 1080, 1.75, 84],
  ['QHD 2560x1440 @150%', 2560, 1440, 1.5, 72],
  ['4K 3840x2160 @150%', 3840, 2160, 1.5, 72],
  ['4K 3840x2160 @200%', 3840, 2160, 2, 96],
  ['Monitor vertikal 1080x1920', 1080, 1920, 1, 48],
  ['Monitor kedua di kanan (x=1920)', 1920, 1080, 1, 48, 1920, 0],
  ['Monitor kedua di kiri (x=-1366)', 1366, 768, 1, 48, -1366, 0],
  ['Taskbar di kiri (lebar 62)', 1920, 1080, 1, 0, 0, 0, 62]
];

let fails = 0;
const rows = [];
for (const [label, pw, ph, scale, tb, ox = 0, oy = 0, tbLeft = 0] of MONITORS) {
  const w = Math.round(pw / scale); const h = Math.round(ph / scale);
  const wa = { x: ox + Math.round(tbLeft / scale), y: oy, width: w - Math.round(tbLeft / scale), height: h - Math.round(tb / scale) };
  const ib = fit.initialBounds(wa);
  const issues = [];
  if (ib.x < wa.x || ib.y < wa.y || ib.x + ib.width > wa.x + wa.width || ib.y + ib.height > wa.y + wa.height) issues.push('jendela keluar area layar');
  if (ib.minWidth > wa.width || ib.minHeight > wa.height) issues.push('ukuran minimum > layar');
  // what the page gets (maximized and restored): CSS px = DIP / zoom
  const cssW = Math.round(wa.width / ib.zoom); const cssH = Math.round((wa.height - TITLEBAR) / ib.zoom);
  if (cssW < 1000 || cssH < 500) issues.push(`halaman terlalu kecil ${cssW}x${cssH}`);
  if (ib.zoom < fit.ZOOM_FLOOR) issues.push('zoom terlalu kecil');
  // the old fixed 1480x920 window, restored on this monitor, must be pulled back inside
  const old = fit.clampBounds({ x: wa.x + 20, y: wa.y + 20, width: 1480, height: 920 }, wa) || { x: wa.x + 20, y: wa.y + 20, width: 1480, height: 920 };
  if (old.y + old.height > wa.y + wa.height || old.x + old.width > wa.x + wa.width) issues.push('jendela lama tidak ditarik masuk');
  // a window dragged half off-screen comes back
  const off = fit.clampBounds({ x: wa.x + wa.width - 200, y: wa.y + wa.height - 100, width: ib.width, height: ib.height }, wa);
  if (!off || off.x + off.width > wa.x + wa.width || off.y + off.height > wa.y + wa.height) issues.push('jendela di luar layar tidak dikembalikan');
  if (issues.length) fails++;
  rows.push(`${issues.length ? 'FAIL' : 'PASS'}  ${label.padEnd(40)} area ${wa.width}x${wa.height} -> jendela ${ib.width}x${ib.height} zoom ${Math.round(ib.zoom * 100)}% · halaman ${cssW}x${cssH}${issues.length ? ' · ' + issues.join(', ') : ''}`);
}
console.log(rows.join('\n'));
console.log(`\nWINDOW FIT: ${MONITORS.length - fails}/${MONITORS.length} monitor pas`);
process.exit(fails ? 1 : 0);
