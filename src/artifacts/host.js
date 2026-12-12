/**
 * Serves artifacts to the Artifact panel from an origin of their own: pzart://<id>/
 *
 * Before v1.2.0 an artifact was the `srcdoc` of a sandboxed iframe. That page had no origin: localStorage threw, files
 * next to it did not exist, modules failed, and setting srcdoc twice in a row (it was) left the panel white for good.
 * Now every artifact is a real page: relative files, modules and storage work, and the studio stays out of its reach
 * (another origin, no preload, no IPC: src/bridge.js only answers the top frame).
 */
'use strict';
const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');
const crypto = require('crypto');
const { protocol, session, shell } = require('electron');
const { compose, preparePage, compileScript, rewriteImports, hasBareImport } = require('./compose');

const SCHEME = 'pzart';
const ASSETS = path.join(__dirname, '..', '..', 'renderer', 'assets');
const SYSTEM = { // files of the app itself that artifact pages may load
  'runtime.js': 'artifact/runtime.js', 'react-globals.js': 'artifact/react-globals.js',
  'react.development.js': 'vendor/react.development.js', 'react-dom.development.js': 'vendor/react-dom.development.js',
  'react.mjs': 'vendor/react.mjs', 'react-dom.mjs': 'vendor/react-dom.mjs', 'jsx-runtime.mjs': 'vendor/jsx-runtime.mjs',
  'tailwind.js': 'vendor/tailwind-browser.js', 'mermaid.min.js': 'vendor/mermaid.min.js', 'marked.js': 'vendor/marked.umd.js', 'purify.js': 'vendor/purify.min.js'
};
const MIME = {
  html: 'text/html', htm: 'text/html', css: 'text/css', js: 'text/javascript', mjs: 'text/javascript', jsx: 'text/javascript', ts: 'text/javascript', tsx: 'text/javascript',
  json: 'application/json', map: 'application/json', webmanifest: 'application/manifest+json', svg: 'image/svg+xml', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg',
  gif: 'image/gif', webp: 'image/webp', avif: 'image/avif', ico: 'image/x-icon', bmp: 'image/bmp', woff: 'font/woff', woff2: 'font/woff2', ttf: 'font/ttf', otf: 'font/otf',
  mp3: 'audio/mpeg', wav: 'audio/wav', ogg: 'audio/ogg', m4a: 'audio/mp4', mp4: 'video/mp4', webm: 'video/webm', wasm: 'application/wasm', glb: 'model/gltf-binary', gltf: 'model/gltf+json',
  txt: 'text/plain', csv: 'text/csv', md: 'text/markdown', xml: 'application/xml', glsl: 'text/plain', vert: 'text/plain', frag: 'text/plain'
};
const DATA_EXT = new Set(['json', 'txt', 'csv', 'md', 'xml', 'map']);
const TEXT = /^(?:text\/|application\/(?:json|manifest|xml)|image\/svg)/;
const MAX_DISK = 200 * 1024 * 1024;

const sites = new Map(); // host -> { files, dir, broad }
let oxc;
let oxcError = '';
function compiler() {
  if (oxc === undefined) { try { oxc = require('oxc-transform'); } catch (e) { oxc = null; oxcError = e.message; } }
  return oxc;
}

const hostOf = (id) => 'a' + crypto.createHash('sha256').update(String(id)).digest('hex').slice(0, 20);
const typeOf = (name) => MIME[(/\.([a-z0-9]+)$/i.exec(name) || [])[1] ? /\.([a-z0-9]+)$/i.exec(name)[1].toLowerCase() : ''] || '';
const reply = (status, type, body) => new Response(body, {
  status,
  headers: { 'Content-Type': TEXT.test(type) || type === 'text/javascript' ? type + '; charset=utf-8' : type, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' }
});
const notFound = (p) => reply(404, 'text/plain', `Tidak ada file "${p}" di artifact ini.`);

/** A path inside dir, following links, or null. No dot files, only file types a web page uses. */
async function diskFile(site, rel) {
  if (!site.dir || rel.split('/').some((s) => s.startsWith('.') || /[:\u0000]/.test(s))) return null;
  const full = path.resolve(site.dir, rel);
  const ext = path.extname(full).slice(1).toLowerCase();
  if (!MIME[ext] || (site.broad && DATA_EXT.has(ext))) return null;
  try {
    const [root, real] = await Promise.all([fsp.realpath(site.dir), fsp.realpath(full)]);
    if (real !== root && !real.startsWith(root.endsWith(path.sep) ? root : root + path.sep)) return null;
    const st = await fsp.stat(real);
    return st.isFile() && st.size <= MAX_DISK ? real : null;
  } catch (_) { return null; }
}
const lookup = async (site, rel) => {
  if (Object.prototype.hasOwnProperty.call(site.files, rel)) return { text: site.files[rel], name: rel };
  const f = await diskFile(site, rel);
  return f ? { file: f, name: rel } : null;
};
const TRY = ['.tsx', '.ts', '.jsx', '.js', '.mjs', '/index.tsx', '/index.ts', '/index.jsx', '/index.js'];

function moduleOf(name, type, body) { // a css / json / image file imported from JavaScript
  if (type === 'text/css') return `const s = document.createElement('style'); s.textContent = ${JSON.stringify(body.toString('utf8'))}; document.head.appendChild(s); export default s.textContent;`;
  if (type === 'application/json') return `export default ${body.toString('utf8')};`;
  return `export default ${JSON.stringify('/' + name)};`;
}

async function serve(request) {
  const url = new URL(request.url);
  let rel;
  try { rel = decodeURIComponent(url.pathname).replace(/\\/g, '/').replace(/^\/+/, ''); } catch (_) { return notFound(url.pathname); }
  if (rel.startsWith('__pz/')) {
    const f = SYSTEM[rel.slice(5)];
    if (!f) return notFound(rel);
    return reply(200, 'text/javascript', await fsp.readFile(path.join(ASSETS, f)));
  }
  const site = sites.get(url.hostname);
  if (!site) return reply(404, 'text/html', '<!DOCTYPE html><meta charset="utf-8"><body style="font-family:sans-serif;padding:24px">Artifact ini sudah ditutup. Buka lagi dari panel Artifact.');
  if (!rel || rel.endsWith('/')) rel += 'index.html';
  let hit = await lookup(site, rel);
  // Module imports without an extension ("./App"): only for paths that have none.
  if (!hit && !/\.[a-z0-9]+$/i.test(rel)) for (const t of TRY) { hit = await lookup(site, rel + t); if (hit) break; }
  if (!hit) return notFound(rel);
  const type = typeOf(hit.name);
  if (hit.file && !TEXT.test(type) && type !== 'text/javascript' && !url.searchParams.has('pz-module')) return streamFile(request, hit.file, type);
  const body = hit.file ? await fsp.readFile(hit.file) : Buffer.from(String(hit.text), 'utf8');
  if (url.searchParams.has('pz-module')) return reply(200, 'text/javascript', moduleOf(hit.name, type, body));
  if (type === 'text/html') return reply(200, type, preparePage(body.toString('utf8')));
  if (/\.(jsx|tsx|ts)$/i.test(hit.name)) {
    const c = compiler();
    const out = c ? compileScript(hit.name, body.toString('utf8'), c) : { error: 'Kompiler JSX tidak bisa dimuat: ' + oxcError };
    return reply(200, 'text/javascript', out.error ? `window.__pzReport('error', ${JSON.stringify(`${hit.name}: ${out.error}`)}); throw new SyntaxError(${JSON.stringify(hit.name + ' tidak bisa dikompilasi')});` : out.code);
  }
  if (type === 'text/javascript') { const s = body.toString('utf8'); return reply(200, type, hasBareImport(s) ? rewriteImports(s) : s); }
  return reply(200, type || 'application/octet-stream', body);
}
// Media: with Range, so audio / video can seek.
async function streamFile(request, file, type) {
  const { size } = await fsp.stat(file);
  const m = /^bytes=(\d*)-(\d*)$/.exec(request.headers.get('range') || '');
  let start = 0; let end = size - 1; let status = 200;
  if (m && (m[1] || m[2])) {
    start = m[1] ? Number(m[1]) : Math.max(0, size - Number(m[2]));
    end = m[1] && m[2] ? Math.min(Number(m[2]), size - 1) : size - 1;
    if (start > end || start >= size) return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${size}` } });
    status = 206;
  }
  const { Readable } = require('stream');
  const headers = { 'Content-Type': type || 'application/octet-stream', 'Content-Length': String(size ? end - start + 1 : 0), 'Accept-Ranges': 'bytes', 'Cache-Control': 'no-store' };
  if (status === 206) headers['Content-Range'] = `bytes ${start}-${end}/${size}`;
  return new Response(size ? Readable.toWeb(fs.createReadStream(file, { start, end })) : null, { status, headers });
}

/** Folders with a user's other things: pages opened from there do not get data files from next to them. */
function isBroad(dir) {
  const os = require('os');
  const d = path.resolve(dir).toLowerCase();
  const home = os.homedir();
  const one = process.env.OneDrive || '';
  return [path.parse(dir).root, home, ...['Desktop', 'Documents', 'Downloads', 'Pictures'].flatMap((n) => [path.join(home, n), one && path.join(one, n)]), one]
    .filter(Boolean).some((p) => path.resolve(p).toLowerCase() === d);
}

/**
 * Makes an artifact available and returns its address.
 * art: { id, lang, code, title, files, path } (path: a file on disk; its folder is served too)
 */
function publish(art, opts) {
  const a = art || {};
  const host = hostOf(a.id);
  const c = /^(?:jsx|tsx)$/.test(a.lang) ? compiler() : null;
  const r = compose(a, { dark: !!(opts && opts.dark), oxc: c });
  const dir = a.path ? path.dirname(path.resolve(a.path)) : '';
  sites.delete(host);
  sites.set(host, { files: r.files, dir, broad: dir ? isBroad(dir) : false });
  while (sites.size > 30) sites.delete(sites.keys().next().value); // oldest first; the panel publishes again on open
  // A page on disk keeps its own name, so links between pages of the folder work.
  let entry = '';
  if (dir && a.lang === 'html') { entry = path.basename(a.path); sites.get(host).files = { ...r.files, [entry]: r.files['index.html'] }; if (entry.toLowerCase() !== 'index.html') delete sites.get(host).files['index.html']; }
  return { url: `${SCHEME}://${host}/${encodeURIComponent(entry).replace(/%2F/gi, '/')}`, error: r.error || (/^(?:jsx|tsx)$/.test(a.lang) && !c ? 'Kompiler JSX tidak bisa dimuat: ' + oxcError : '') };
}
async function forget(id) {
  const host = hostOf(id);
  sites.delete(host);
  await session.defaultSession.clearStorageData({ origin: `${SCHEME}://${host}` }).catch(() => {});
}

function registerArtifactProtocol() {
  protocol.handle(SCHEME, (request) => serve(request).catch((e) => reply(500, 'text/plain', 'Gagal menyajikan artifact: ' + e.message)));
}
/** A link to a web site inside an artifact opens in the normal browser; the panel keeps showing the artifact. */
function guardArtifactFrames(win) {
  win.webContents.on('will-frame-navigate', (e) => {
    if (e.isMainFrame || !e.frame || !e.frame.parent || e.frame.parent.parent) return;
    if (!String(e.frame.url).startsWith(SCHEME + '://') || e.url.startsWith(SCHEME + '://')) return;
    e.preventDefault();
    if (/^(?:https?:|mailto:)/i.test(e.url)) shell.openExternal(e.url);
  });
}

module.exports = { SCHEME, registerArtifactProtocol, guardArtifactFrames, publish, forget };
