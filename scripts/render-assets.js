/**
 * Renders the official PILUSZERO clock-"P" logo (extracted verbatim from #piluzero-logo-svg in the
 * original HTML) into every icon / installer bitmap the desktop build needs.
 *
 *   node node_modules/electron/cli.js scripts/render-assets.js
 *
 * Outputs
 *   build/icon.svg               clean logo SVG
 *   build/icon.png               1024x1024
 *   build/icon-512.png           512x512
 *   build/icon.ico               16, 24, 32, 48, 64, 128, 256
 *   build/installerSidebar.bmp   164x314  (NSIS welcome / finish)
 *   build/installerHeader.bmp    150x57   (NSIS page header)
 *   renderer/assets/icon.png     512x512  (window, favicon)
 */
const { app, BrowserWindow } = require('electron');
const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '..');
const buildDir = path.join(root, 'build');
const sourceHtml = path.resolve(process.env.PILUZERO_SOURCE || path.join(root, '..', 'piluzero_sang_penjaga_agent_studio.html'));
const fontsDir = path.join(root, 'renderer', 'assets', 'fonts');
fs.mkdirSync(buildDir, { recursive: true });

function extractLogoSvg() {
  const html = fs.readFileSync(sourceHtml, 'utf8');
  const m = html.match(/<svg id="piluzero-logo-svg"[\s\S]*?<\/svg>/);
  if (!m) throw new Error('#piluzero-logo-svg not found in ' + sourceHtml);
  let svg = m[0]
    .replace(/<svg [^>]*>/, '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" width="1024" height="1024">')
    .replace(/\s(class|id)="[^"]*"/g, '');
  const ticks = (svg.match(/<line /g) || []).length;
  console.log('[assets] logo extracted:', ticks, 'lines (16 clock ticks + hand)');
  return svg;
}

// ---------------- binary writers ----------------
function rgbaToBmp24(rgba, w, h) {
  const rowSize = Math.ceil((w * 3) / 4) * 4;
  const pixelBytes = rowSize * h;
  const buf = Buffer.alloc(54 + pixelBytes);
  buf.write('BM', 0);
  buf.writeUInt32LE(54 + pixelBytes, 2);
  buf.writeUInt32LE(54, 10);
  buf.writeUInt32LE(40, 14);
  buf.writeInt32LE(w, 18);
  buf.writeInt32LE(h, 22);
  buf.writeUInt16LE(1, 26);
  buf.writeUInt16LE(24, 28);
  buf.writeUInt32LE(0, 30);
  buf.writeUInt32LE(pixelBytes, 34);
  buf.writeInt32LE(2835, 38);
  buf.writeInt32LE(2835, 42);
  for (let y = 0; y < h; y++) {
    const srcRow = (h - 1 - y) * w * 4;
    const dstRow = 54 + y * rowSize;
    for (let x = 0; x < w; x++) {
      const s = srcRow + x * 4;
      const d = dstRow + x * 3;
      buf[d] = rgba[s + 2];
      buf[d + 1] = rgba[s + 1];
      buf[d + 2] = rgba[s];
    }
  }
  return buf;
}

function rgbaToIcoDib(rgba, size) {
  const xorBytes = size * size * 4;
  const andRow = Math.ceil(size / 32) * 4;
  const andBytes = andRow * size;
  const buf = Buffer.alloc(40 + xorBytes + andBytes);
  buf.writeUInt32LE(40, 0);
  buf.writeInt32LE(size, 4);
  buf.writeInt32LE(size * 2, 8);
  buf.writeUInt16LE(1, 12);
  buf.writeUInt16LE(32, 14);
  buf.writeUInt32LE(0, 16);
  buf.writeUInt32LE(xorBytes + andBytes, 20);
  for (let y = 0; y < size; y++) {
    const src = (size - 1 - y) * size * 4;
    const dst = 40 + y * size * 4;
    for (let x = 0; x < size; x++) {
      const s = src + x * 4;
      const d = dst + x * 4;
      buf[d] = rgba[s + 2];
      buf[d + 1] = rgba[s + 1];
      buf[d + 2] = rgba[s];
      buf[d + 3] = rgba[s + 3];
    }
  }
  // AND mask: 1 = transparent
  for (let y = 0; y < size; y++) {
    const src = (size - 1 - y) * size * 4;
    for (let x = 0; x < size; x++) {
      if (rgba[src + x * 4 + 3] === 0) {
        const off = 40 + xorBytes + y * andRow + (x >> 3);
        buf[off] |= 0x80 >> (x & 7);
      }
    }
  }
  return buf;
}

function buildIco(images) {
  // images: [{ size, png: Buffer, rgba: Buffer }]
  const entries = images.map(im => ({ size: im.size, data: im.size >= 256 ? im.png : rgbaToIcoDib(im.rgba, im.size) }));
  const header = Buffer.alloc(6 + 16 * entries.length);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(entries.length, 4);
  let offset = header.length;
  entries.forEach((e, i) => {
    const o = 6 + i * 16;
    header[o] = e.size >= 256 ? 0 : e.size;
    header[o + 1] = e.size >= 256 ? 0 : e.size;
    header[o + 2] = 0;
    header[o + 3] = 0;
    header.writeUInt16LE(1, o + 4);
    header.writeUInt16LE(32, o + 6);
    header.writeUInt32LE(e.data.length, o + 8);
    header.writeUInt32LE(offset, o + 12);
    offset += e.data.length;
  });
  return Buffer.concat([header, ...entries.map(e => e.data)]);
}

// ---------------- in-page renderer ----------------
const PAGE_SCRIPT = (svg, fontFiles) => `
(async () => { try {
  const svgText = ${JSON.stringify(svg)};
  const fonts = ${JSON.stringify(fontFiles)};
  for (const f of fonts) {
    const face = new FontFace(f.family, 'url("' + f.url + '")', { style: f.style, weight: f.weight });
    document.fonts.add(await face.load());
  }
  const loadImg = (src) => new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = src; });
  const logo = await loadImg('data:image/svg+xml;base64,' + btoa(unescape(encodeURIComponent(svgText))));
  const pack = (cv) => {
    const ctx = cv.getContext('2d');
    const data = ctx.getImageData(0, 0, cv.width, cv.height).data;
    let bin = '';
    for (let i = 0; i < data.length; i += 0x8000) bin += String.fromCharCode.apply(null, data.subarray(i, i + 0x8000));
    return { w: cv.width, h: cv.height, png: cv.toDataURL('image/png'), rgba: btoa(bin) };
  };
  const out = { icons: {}, sidebar: null, header: null };

  for (const size of [1024, 512, 256, 128, 64, 48, 32, 24, 16]) {
    const cv = document.createElement('canvas');
    cv.width = cv.height = size;
    const ctx = cv.getContext('2d');
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(logo, 0, 0, size, size);
    out.icons[size] = pack(cv);
  }

  const P = { paper: '#F4ECE0', surface: '#FAF5EC', ink: '#1B130C', muted: '#5E4E3E', rust: '#B04125', gold: '#D49B2A', border: '#C4B296', grid: 'rgba(196,178,150,0.42)' };
  const grid = (ctx, w, h, step) => {
    ctx.fillStyle = P.paper; ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = P.grid; ctx.lineWidth = 1;
    for (let x = 0.5; x < w; x += step) { ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, h); ctx.stroke(); }
    for (let y = 0.5; y < h; y += step) { ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(w, y); ctx.stroke(); }
  };
  const wave = (ctx, x0, x1, yMid, amp, color, width) => {
    ctx.strokeStyle = color; ctx.lineWidth = width; ctx.beginPath();
    for (let x = x0; x <= x1; x++) {
      const t = (x - x0) / (x1 - x0);
      const env = Math.sin(Math.PI * t);
      const y = yMid + Math.sin(t * Math.PI * 7) * amp * env * (0.55 + 0.45 * Math.sin(t * 23));
      if (x === x0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    }
    ctx.stroke();
  };
  // Largest font size (at most "size") at which "text" fits in maxW pixels; sets ctx.font and returns the size.
  const fitFont = (ctx, text, style, size, maxW) => {
    let s = size;
    for (; s > 6; s -= 0.5) { ctx.font = style + ' ' + s + 'px "Instrument Serif"'; if (ctx.measureText(text).width <= maxW) break; }
    return s;
  };

  // ---- NSIS sidebar 164x314 ----
  {
    const W = 164, H = 314;
    const cv = document.createElement('canvas'); cv.width = W; cv.height = H;
    const ctx = cv.getContext('2d');
    grid(ctx, W, H, 16);
    // ink frame + offset shadow card
    ctx.fillStyle = P.border; ctx.fillRect(15, 15, W - 27, H - 27);
    ctx.fillStyle = P.surface; ctx.fillRect(12, 12, W - 27, H - 27);
    ctx.strokeStyle = P.ink; ctx.lineWidth = 1; ctx.strokeRect(12.5, 12.5, W - 28, H - 28);
    // top label strip
    ctx.fillStyle = P.ink; ctx.fillRect(13, 13, W - 29, 18);
    ctx.fillStyle = P.gold; ctx.font = '500 7.5px "JetBrains Mono"'; ctx.textBaseline = 'middle';
    ctx.fillText('SETUP // AGENT STUDIO', 20, 22.5);
    ctx.fillStyle = '#39FF14'; ctx.fillRect(W - 26, 19, 6, 6);
    // logo
    ctx.drawImage(logo, (W - 96) / 2 - 1, 46, 96, 96);
    // wordmark
    ctx.fillStyle = P.ink; ctx.textAlign = 'center'; ctx.textBaseline = 'alphabetic';
    fitFont(ctx, 'PILUSZERO', '400', 31, W - 44);
    ctx.fillText('PILUSZERO', W / 2 - 1, 176);
    ctx.fillStyle = P.rust; ctx.font = '600 7px "JetBrains Mono"';
    ctx.fillText('POWERED BY PILUSATRIO', W / 2 - 1, 191);
    // divider
    ctx.fillStyle = P.ink; ctx.fillRect(28, 202, W - 59, 1);
    // signal wave
    wave(ctx, 24, W - 31, 228, 12, P.rust, 1.6);
    wave(ctx, 24, W - 31, 228, 6, P.gold, 1);
    // footer
    ctx.fillStyle = P.muted; ctx.font = 'italic 400 13px "Instrument Serif"';
    ctx.fillText('Sang Penjaga', W / 2 - 1, 264);
    ctx.font = '500 6.5px "JetBrains Mono"';
    ctx.fillText('AGENT STUDIO · DESKTOP', W / 2 - 1, 276);
    ctx.fillStyle = P.rust; ctx.fillRect(13, H - 20, W - 29, 4);
    ctx.fillStyle = P.gold; ctx.fillRect(13, H - 20, 34, 4);
    out.sidebar = pack(cv);
  }

  // ---- NSIS header 150x57 ----
  {
    const W = 150, H = 57;
    const cv = document.createElement('canvas'); cv.width = W; cv.height = H;
    const ctx = cv.getContext('2d');
    grid(ctx, W, H, 12);
    ctx.drawImage(logo, 8, 8, 41, 41);
    ctx.fillStyle = P.ink; ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
    fitFont(ctx, 'PILUSZERO', '400', 22, W - 55 - 4);
    ctx.fillText('PILUSZERO', 55, 30);
    ctx.fillStyle = P.rust; ctx.font = '600 5.6px "JetBrains Mono"';
    ctx.fillText('POWERED BY PILUSATRIO', 56, 41);
    ctx.fillStyle = P.ink; ctx.fillRect(0, H - 2, W, 2);
    ctx.fillStyle = P.rust; ctx.fillRect(0, H - 2, 40, 2);
    out.header = pack(cv);
  }
  return out;
} catch (e) { return { error: String(e && (e.stack || e.message) || e) }; } })()`;

app.disableHardwareAcceleration();
app.whenReady().then(async () => {
  try {
    const svg = extractLogoSvg();
    fs.writeFileSync(path.join(buildDir, 'icon.svg'), svg);
    const pick = (file, family, weight, style) => ({ url: 'file:///' + path.join(fontsDir, file).replace(/\\/g, '/'), family, weight, style });
    const fontFiles = [
      pick('instrument-serif-latin-400-normal.woff2', 'Instrument Serif', '400', 'normal'),
      pick('instrument-serif-latin-400-italic.woff2', 'Instrument Serif', '400', 'italic'),
      pick('jetbrains-mono-latin-500-normal.woff2', 'JetBrains Mono', '500', 'normal'),
      pick('jetbrains-mono-latin-600-normal.woff2', 'JetBrains Mono', '600', 'normal')
    ];
    const win = new BrowserWindow({ show: false, width: 400, height: 400, webPreferences: { offscreen: true, webSecurity: false } });
    const blank = path.join(require('os').tmpdir(), 'piluzero-render-assets.html');
    fs.writeFileSync(blank, '<!DOCTYPE html><html><body></body></html>');
    await win.loadFile(blank);
    const res = await win.webContents.executeJavaScript(PAGE_SCRIPT(svg, fontFiles));
    if (res.error) throw new Error(res.error);
    const png = (d) => Buffer.from(d.png.split(',')[1], 'base64');
    const rgba = (d) => Buffer.from(d.rgba, 'base64');

    fs.writeFileSync(path.join(buildDir, 'icon.png'), png(res.icons[1024]));
    fs.writeFileSync(path.join(buildDir, 'icon-512.png'), png(res.icons[512]));
    fs.writeFileSync(path.join(root, 'renderer', 'assets', 'icon.png'), png(res.icons[512]));
    const icoSizes = [16, 24, 32, 48, 64, 128, 256];
    fs.writeFileSync(path.join(buildDir, 'icon.ico'), buildIco(icoSizes.map(s => ({ size: s, png: png(res.icons[s]), rgba: rgba(res.icons[s]) }))));
    fs.writeFileSync(path.join(buildDir, 'installerSidebar.bmp'), rgbaToBmp24(rgba(res.sidebar), res.sidebar.w, res.sidebar.h));
    fs.writeFileSync(path.join(buildDir, 'installerHeader.bmp'), rgbaToBmp24(rgba(res.header), res.header.w, res.header.h));
    // previews for review
    fs.writeFileSync(path.join(buildDir, 'preview-sidebar.png'), png(res.sidebar));
    fs.writeFileSync(path.join(buildDir, 'preview-header.png'), png(res.header));
    console.log('[assets] icon.png 1024, icon-512.png, icon.ico [' + icoSizes.join(', ') + '], installerSidebar.bmp 164x314, installerHeader.bmp 150x57');
    app.exit(0);
  } catch (err) {
    console.error('[assets] FAILED', err);
    app.exit(1);
  }
});
