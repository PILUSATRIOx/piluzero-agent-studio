/**
 * Native OS bridge (IPC handlers behind window.piluzeroDesktop).
 *
 * Every privileged call is enforced HERE, in the main process, against the policy the studio
 * syncs from Params -> "Izin Akses Komputer" (fileSystem / externalBrowser / deviceControl)
 * and the Tanya / Auto / Turbo execution mode. The renderer cannot bypass it.
 */
const { app, ipcMain, shell, dialog, safeStorage, net, BrowserWindow, session } = require('electron');
const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');
const { spawn } = require('child_process');
const { StringDecoder } = require('string_decoder');

const MAX_READ_BYTES = 10 * 1024 * 1024;
const MAX_LIST_ENTRIES = 1000;
const COMMAND_TIMEOUT_MS = 120000;
const MAX_FETCH_BYTES = 3 * 1024 * 1024;
const BROWSER_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36';
// Folders a recursive search never descends into (huge / system / generated).
const SKIP_DIRS = new Set(['node_modules', '.git', '$Recycle.Bin', 'System Volume Information', 'AppData', '__pycache__', '.venv', 'venv', '.next', '.cache']);

// ---------------------------------------------------------------- helpers for agent tools
function escRe(s) { return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }
function globToRe(glob) {
  const g = String(glob || '*').replace(/\\/g, '/');
  let re = '';
  for (let i = 0; i < g.length; i++) {
    const ch = g[i];
    if (ch === '*') {
      if (g[i + 1] === '*') { re += '.*'; i++; if (g[i + 1] === '/') i++; } else re += '[^/]*';
    } else if (ch === '?') re += '[^/]';
    else if (ch === '{' && g.indexOf('}', i) > i) {
      const j = g.indexOf('}', i);
      re += '(' + g.slice(i + 1, j).split(',').map(escRe).join('|') + ')';
      i = j;
    } else re += escRe(ch);
  }
  return new RegExp('^' + re + '$', 'i');
}
// Breadth-first walk with hard limits; visit(full, dirent, rel) returns true to stop.
async function walkTree(root, visit, limits) {
  const started = Date.now();
  const maxEntries = (limits && limits.maxEntries) || 60000;
  const maxMs = (limits && limits.maxMs) || 12000;
  let seen = 0;
  const queue = [root];
  while (queue.length) {
    if (Date.now() - started > maxMs || seen > maxEntries) return { truncated: true, seen };
    const dir = queue.shift();
    let ents;
    try { ents = await fsp.readdir(dir, { withFileTypes: true }); } catch (_) { continue; }
    for (const e of ents) {
      seen++;
      const full = path.join(dir, e.name);
      const rel = path.relative(root, full).replace(/\\/g, '/');
      if (e.isDirectory() && !e.isSymbolicLink() && !SKIP_DIRS.has(e.name)) queue.push(full);
      if (await visit(full, e, rel)) return { truncated: true, seen, stopped: true };
    }
  }
  return { truncated: false, seen };
}
function decodeHtmlEntities(s) {
  const named = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ndash: '–', mdash: '—', hellip: '…', copy: '©', reg: '®', laquo: '«', raquo: '»', rsquo: '’', lsquo: '‘', rdquo: '”', ldquo: '“', middot: '·', bull: '•' };
  return String(s)
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => { try { return String.fromCodePoint(parseInt(h, 16)); } catch (_e) { return ''; } })
    .replace(/&#(\d+);/g, (_, d) => { try { return String.fromCodePoint(parseInt(d, 10)); } catch (_e) { return ''; } })
    .replace(/&([a-z]+);/gi, (m, n) => (Object.prototype.hasOwnProperty.call(named, n.toLowerCase()) ? named[n.toLowerCase()] : m));
}
function htmlToText(html) {
  let s = String(html)
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<(script|style|noscript|svg|head|template|iframe)\b[\s\S]*?<\/\1\s*>/gi, ' ')
    .replace(/<h([1-6])\b[^>]*>/gi, (_, n) => '\n\n' + '#'.repeat(Number(n)) + ' ')
    .replace(/<li\b[^>]*>/gi, '\n- ')
    .replace(/<(br|hr)\b[^>]*>/gi, '\n')
    .replace(/<\/(p|div|section|article|header|footer|main|aside|nav|ul|ol|table|tr|h[1-6]|blockquote|pre|li|dd|dt)\s*>/gi, '\n')
    .replace(/<(td|th)\b[^>]*>/gi, ' | ')
    .replace(/<[^>]+>/g, ' ');
  s = decodeHtmlEntities(s);
  return s.split('\n').map((l) => l.replace(/[ \t ​]+/g, ' ').trim()).join('\n').replace(/\n{3,}/g, '\n\n').trim();
}
async function fetchText(url, timeoutMs) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs || 20000);
  try {
    const res = await net.fetch(url, {
      headers: { 'User-Agent': BROWSER_UA, Accept: 'text/html,application/xhtml+xml,application/json,text/plain;q=0.9,*/*;q=0.5', 'Accept-Language': 'id-ID,id;q=0.9,en;q=0.8' },
      signal: ctrl.signal,
      redirect: 'follow'
    });
    const buf = Buffer.from(await res.arrayBuffer());
    return { res, body: buf.subarray(0, MAX_FETCH_BYTES).toString('utf8'), bytes: buf.length };
  } catch (e) {
    throw new Error(e && e.name === 'AbortError' ? `Timeout membuka ${url}` : `Gagal membuka ${url}: ${(e && e.message) || e}`);
  } finally { clearTimeout(timer); }
}
function bingTarget(href) {
  const h = decodeHtmlEntities(href);
  try {
    const u = new URL(h);
    if (/bing\.com$/i.test(u.hostname) && u.pathname.startsWith('/ck/')) {
      const enc = u.searchParams.get('u') || '';
      if (enc.startsWith('a1')) return Buffer.from(enc.slice(2).replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8');
    }
  } catch (_) {}
  return h;
}
function parseSearchResults(html, base) {
  const out = [];
  const blocks = String(html).split(/class="b_algo"/).slice(1);
  for (const b of blocks) {
    const h = b.match(/<h2[^>]*>\s*<a\b[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/i);
    if (!h) continue;
    const p = b.match(/<p\b[^>]*>([\s\S]*?)<\/p>/i) || b.match(/class="b_caption"[^>]*>([\s\S]*?)<\/div>/i);
    let url = bingTarget(h[1]);
    try { url = new URL(url, base).toString(); } catch (_) {}
    out.push({
      title: decodeHtmlEntities(h[2].replace(/<[^>]+>/g, '')).trim(),
      url,
      snippet: p ? decodeHtmlEntities(p[1].replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').replace(/(Baca selengkapnya|Read more)\s*$/i, '').trim() : ''
    });
  }
  return out;
}
// A result list in which nothing mentions the query is not an answer (a search engine that throttles automated use
// serves random pages): it never reaches the agent. When most results are unrelated, only the related ones are kept.
function relevantResults(query, results) {
  const words = [...new Set(String(query).toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((w) => w.length >= 3))];
  if (!words.length) return results;
  const hit = results.filter((r) => { const t = `${r.title} ${r.snippet} ${r.url}`.toLowerCase(); return words.some((w) => t.includes(w)); });
  if (!hit.length) return null;
  return hit.length * 2 < results.length ? hit : results;
}
// Bing answers plain HTTP clients with random, unrelated results (measured 2026-12-06: 0–1 of 10 related to the
// query, some of them spam), while a real Chromium page gets the real ones (10 of 10). The results page is therefore
// loaded in a hidden, locked-down window: its own session, sandboxed, no Node / preload, muted, no popups,
// permissions or downloads, destroyed right after. Only the page's HTML is read, with the same parser as before.
// Searches run one at a time (the agent may send several in parallel). Do not add `count=10` to the URL: with it,
// Bing gives random results even to a real browser window (measured: 0 of 10 related, without it 10 of 10).
let searchSes = null;
function searchSession() {
  if (!searchSes) {
    searchSes = session.fromPartition('persist:pz-search');
    searchSes.setPermissionRequestHandler((_wc, _perm, cb) => cb(false));
    searchSes.setPermissionCheckHandler(() => false);
    searchSes.on('will-download', (e) => e.preventDefault());
    searchSes.setUserAgent(searchSes.getUserAgent().replace(/\sElectron\/\S+/, '').replace(/\sPILUZERO\/\S+/, ''));
  }
  return searchSes;
}
async function loadSearchPage(url, timeoutMs) {
  const win = new BrowserWindow({
    show: false, width: 960, height: 720, skipTaskbar: true, focusable: false,
    webPreferences: { session: searchSession(), sandbox: true, contextIsolation: true, nodeIntegration: false, images: false, spellcheck: false, backgroundThrottling: false }
  });
  const wc = win.webContents;
  wc.setAudioMuted(true);
  wc.setWindowOpenHandler(() => ({ action: 'deny' }));
  let status = 0;
  wc.on('did-navigate', (_e, _url, code) => { status = code || status; });
  let timer;
  try {
    const loading = wc.loadURL(url);
    loading.catch(() => {}); // settled below or abandoned on timeout (the window is destroyed)
    await Promise.race([loading, new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(`Timeout membuka ${url}`)), timeoutMs); })])
      .catch((e) => { throw new Error(/^Timeout/.test(e.message) ? e.message : `Gagal membuka ${url}: ${e.message}`); });
    if (status >= 400) throw new Error(`Mesin pencari membalas HTTP ${status}.`);
    // The results are rendered by the server; give a late script a moment if the list is not there yet.
    for (let i = 0; i < 10; i++) {
      if (await wc.executeJavaScript("document.querySelectorAll('.b_algo').length", true).catch(() => 0)) break;
      await new Promise((r) => setTimeout(r, 200));
    }
    return { url: wc.getURL() || url, html: await wc.executeJavaScript('document.documentElement.outerHTML', true) };
  } finally {
    clearTimeout(timer);
    if (!win.isDestroyed()) win.destroy();
  }
}
let searchChain = Promise.resolve();
function searchPage(url) {
  const run = searchChain.then(() => loadSearchPage(url, 25000));
  searchChain = run.catch(() => {});
  return run;
}
// ---------------------------------------------------------------- checkpoints (undo agent file changes)
function checkpointRoot() { return path.join(app.getPath('userData'), 'checkpoints'); }
let activeRun = null; // { id, dir, entries: [{ path, existed, backup, trashed }], seen: Set }
async function saveManifest(run) {
  await fsp.mkdir(run.dir, { recursive: true });
  await fsp.writeFile(path.join(run.dir, 'manifest.json'), JSON.stringify({ id: run.id, started: run.started, entries: run.entries, undone: false }, null, 1), 'utf8');
}
// Called right before the agent changes a path: keeps the original once per run.
async function checkpointPath(target, kind) {
  if (!activeRun || activeRun.seen.has(target)) return;
  activeRun.seen.add(target);
  await fsp.mkdir(activeRun.dir, { recursive: true });
  const existed = fs.existsSync(target);
  const entry = { path: target, existed, backup: null, trashed: kind === 'trash' };
  if (existed && kind !== 'trash') {
    const st = await fsp.stat(target);
    if (st.isFile() && st.size <= 50 * 1024 * 1024) {
      entry.backup = path.join(activeRun.dir, activeRun.entries.length + '.bak');
      await fsp.copyFile(target, entry.backup);
    }
  }
  activeRun.entries.push(entry);
  await saveManifest(activeRun);
}
// Files an agent command creates can be undone too (seen in the v1.1.4 release run: the model computed and wrote
// ringkasan.txt in one PowerShell command, so undo had nothing to restore). The command's work folder is listed
// before and after it runs, a few levels deep and without dependency / version-control folders; a file that is new
// afterwards, in a folder that was already there, is recorded as new, so undo deletes it. A file a command changes
// cannot be restored (no copy was made before), folders a command creates are left alone (deleting whole folders is
// too risky), and a folder too big to list completely records nothing. Same rules as core/piluzero_core/store.py.
const TREE_SKIP = new Set(['node_modules', '.git', '.hg', '.svn', '__pycache__', '.venv', 'venv', '.tox', '.mypy_cache', '.pytest_cache',
  '.next', '.nuxt', '.cache', '.gradle']);
const TREE_DEPTH = 3;      // folders opened up to this many levels below the work folder
const TREE_MAX = 5000;     // entries listed at most; more means the listing is incomplete
const NEW_FILES_MAX = 200; // more new files than this (a generator or an install) records nothing
// { files, opened, complete } under root. With onlyDirs, only folders in that set are opened.
async function listTree(root, onlyDirs) {
  const files = new Set();
  const opened = new Set();
  if (onlyDirs && !onlyDirs.has(root)) return { files, opened, complete: false };
  const stack = [[root, 0]];
  let seen = 0;
  while (stack.length) {
    const [d, depth] = stack.pop();
    let entries;
    try { entries = await fsp.readdir(d, { withFileTypes: true }); } catch (_) { continue; }
    opened.add(d);
    for (const e of entries) {
      if (++seen > TREE_MAX) return { files, opened, complete: false };
      const p = path.join(d, e.name);
      if (e.isDirectory()) {
        if (TREE_SKIP.has(e.name.toLowerCase()) || depth >= TREE_DEPTH || (onlyDirs && !onlyDirs.has(p))) continue;
        stack.push([p, depth + 1]);
      } else if (e.isFile()) files.add(p);
    }
  }
  return { files, opened, complete: true };
}
// Files under root that were not there when `before` (listTree(root)) was taken, in folders that were.
async function newFiles(before, root) {
  if (!before.complete || !before.opened.has(root)) return [];
  const after = await listTree(root, before.opened);
  if (!after.complete) return [];
  const cp = path.join(checkpointRoot(), path.sep);
  const made = [...after.files].filter((p) => !before.files.has(p) && !p.startsWith(cp)).sort();
  return made.length <= NEW_FILES_MAX ? made : [];
}
// Records files a command created during the run (undo deletes them); returns the paths recorded.
async function checkpointNew(run, paths) {
  const out = [];
  for (const p of paths) {
    if (run.seen.has(p)) continue;
    run.seen.add(p);
    run.entries.push({ path: p, existed: false, backup: null, trashed: false });
    out.push(p);
  }
  if (out.length) await saveManifest(run);
  return out;
}
async function pruneCheckpoints(keep) {
  try {
    const dirs = (await fsp.readdir(checkpointRoot(), { withFileTypes: true })).filter((d) => d.isDirectory()).map((d) => d.name).sort();
    for (const d of dirs.slice(0, Math.max(0, dirs.length - (keep || 40)))) await fsp.rm(path.join(checkpointRoot(), d), { recursive: true, force: true });
  } catch (_) {}
}

function memoryFile() { return path.join(app.getPath('userData'), 'PILUZERO-MEMORY.md'); }
// Background processes started by the agent (dev servers, watchers ...).
const procs = new Map();
let procSeq = 0;
function killTree(pid) {
  if (!pid) return;
  if (process.platform === 'win32') { try { spawn('taskkill', ['/pid', String(pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' }); } catch (_) {} }
  else { try { process.kill(-pid, 'SIGTERM'); } catch (_) { try { process.kill(pid, 'SIGTERM'); } catch (_e) {} } }
}
function procInfo(rec, tail) {
  return { id: rec.id, pid: rec.child.pid, command: rec.command, cwd: rec.cwd, running: rec.exitCode === null, exitCode: rec.exitCode, uptimeSec: Math.round((Date.now() - rec.started) / 1000), output: tail ? rec.out.slice(-tail) : undefined };
}
function psArgs(command) {
  return ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', '[Console]::OutputEncoding=[System.Text.Encoding]::UTF8; $ProgressPreference=\'SilentlyContinue\'; ' + command];
}
// cmd.exe applies `chcp` only from the NEXT line it reads, so "chcp 65001 & dir" still prints names in the
// OEM code page. The command therefore runs in a second cmd started after chcp. It is passed through an
// environment variable expanded with !…! (delayed expansion), so the first cmd never parses its text:
// quotes, ^, %, & and | behave exactly as in a plain `cmd /c`.
function spawnShell(command, cwd, usePs) {
  const stdio = ['ignore', 'pipe', 'pipe']; // no stdin: a command waiting for input ends instead of hanging
  if (usePs) return spawn('powershell.exe', psArgs(command), { cwd, windowsHide: true, stdio });
  if (process.platform !== 'win32') return spawn(command, { cwd, shell: true, detached: true, stdio });
  const comspec = process.env.ComSpec || 'cmd.exe';
  return spawn(comspec, ['/d', '/v:on', '/s', '/c', `"chcp 65001>nul & "${comspec}" /d /s /c "!PILUZERO_CMD!""`],
    { cwd, windowsHide: true, windowsVerbatimArguments: true, stdio, env: { ...process.env, PILUZERO_CMD: command } });
}

const policy = {
  permissions: { fileSystem: true, externalBrowser: true, deviceControl: true },
  execMode: 'auto'
};

function workspaceDir() {
  const dir = path.join(app.getPath('documents'), 'PILUZERO Workspace');
  try { fs.mkdirSync(dir, { recursive: true }); } catch (_) {}
  return dir;
}

function resolveUserPath(p) {
  let raw = String(p == null ? '' : p).trim();
  if (!raw || raw === '.') return workspaceDir();
  if (raw === '~' || raw.startsWith('~/') || raw.startsWith('~\\')) raw = path.join(app.getPath('home'), raw.slice(1));
  return path.isAbsolute(raw) ? path.normalize(raw) : path.resolve(workspaceDir(), raw);
}

function userPaths() {
  const out = { workspace: workspaceDir() };
  for (const k of ['home', 'desktop', 'documents', 'downloads', 'pictures', 'music', 'videos']) {
    try { out[k] = app.getPath(k); } catch (_) {}
  }
  return out;
}

function listDrives() {
  if (process.platform !== 'win32') return ['/'];
  const out = [];
  for (let c = 67; c <= 90; c++) { // C: .. Z:
    const d = String.fromCharCode(c) + ':' + path.sep;
    try { if (fs.existsSync(d)) out.push(d); } catch (_) {}
  }
  return out;
}

function requirePermission(key, label) {
  if (!policy.permissions[key]) {
    throw new Error(`Izin ${label} dinonaktifkan di Params -> Izin Akses Komputer.`);
  }
}

function registerBridge(getWindow) {
  // Only the studio's top frame may talk to the bridge (never iframes / webviews).
  const trusted = (event) => {
    const win = getWindow();
    return !!(win && !win.isDestroyed() && event.sender === win.webContents && event.senderFrame === win.webContents.mainFrame);
  };
  const handle = (channel, fn) => ipcMain.handle(channel, async (event, ...args) => {
    if (!trusted(event)) throw new Error('Akses bridge ditolak.');
    return fn(...args);
  });
  const handleSync = (channel, fn) => ipcMain.on(channel, (event, ...args) => {
    if (!trusted(event)) { event.returnValue = null; return; }
    try { event.returnValue = fn(...args); } catch (_) { event.returnValue = null; }
  });

  // In-app approval cards (Antigravity-style) — the native dialog is only a fallback when the
  // studio UI is not ready to show them.
  const pendingApprovals = new Map();
  const sessionTrust = new Set(); // action kinds the user chose "Selalu izinkan" for (until restart / mode change)
  let approvalSeq = 0;
  let rendererApprovals = false;
  const denyAllPending = () => { for (const [id, resolve] of pendingApprovals) { pendingApprovals.delete(id); resolve('deny'); } };
  ipcMain.on('approval:ready', (event) => {
    if (!trusted(event)) return;
    denyAllPending(); // a reload drops cards that were on screen
    rendererApprovals = true;
  });
  ipcMain.on('approval:respond', (event, id, decision) => {
    if (!trusted(event)) return;
    const resolve = pendingApprovals.get(Number(id));
    if (!resolve) return;
    pendingApprovals.delete(Number(id));
    resolve(['allow', 'always'].includes(decision) ? decision : 'deny');
  });

  async function confirmDevice(title, detail, requireInAuto, info) {
    if (policy.execMode === 'turbo') return true;
    if (policy.execMode === 'auto' && !requireInAuto) return true;
    const kind = (info && info.kind) || 'other';
    if (sessionTrust.has(kind)) return true;
    const win = getWindow();
    if (rendererApprovals && win && !win.isDestroyed() && !win.webContents.isCrashed()) {
      const id = ++approvalSeq;
      const decision = await new Promise((resolve) => {
        pendingApprovals.set(id, resolve);
        win.webContents.send('approval:request', { id, title, detail, mode: policy.execMode, kind, ...(info || {}) });
        try { if (!win.isFocused()) win.flashFrame(true); } catch (_) {}
      });
      try { win.flashFrame(false); } catch (_) {}
      if (decision === 'always') { sessionTrust.add(kind); return true; }
      return decision === 'allow';
    }
    const { response } = await dialog.showMessageBox(win, {
      type: 'warning',
      title: 'PILUSZERO — Konfirmasi Kontrol Device',
      message: title,
      detail: `${detail}\n\nMode eksekusi: ${policy.execMode.toUpperCase()}`,
      buttons: ['Izinkan', 'Tolak'],
      defaultId: 1,
      cancelId: 1,
      noLink: true
    });
    return response === 0;
  }

  ipcMain.on('policy:set', (event, next) => {
    if (!trusted(event) || !next || typeof next !== 'object') return;
    const p = next.permissions || {};
    policy.permissions = {
      fileSystem: p.fileSystem !== false,
      externalBrowser: p.externalBrowser !== false,
      deviceControl: p.deviceControl !== false
    };
    const nextMode = ['ask', 'auto', 'turbo'].includes(next.execMode) ? next.execMode : 'auto';
    if (nextMode !== policy.execMode) sessionTrust.clear(); // switching mode resets "Selalu izinkan"
    policy.execMode = nextMode;
  });
  app.on('web-contents-created', (_e, wc) => { wc.on('render-process-gone', () => { const w = getWindow(); if (!w || w.isDestroyed() || w.webContents === wc) denyAllPending(); }); });

  handle('app:info', () => ({
    version: app.getVersion(),
    name: app.getName(),
    platform: process.platform,
    arch: process.arch,
    electron: process.versions.electron,
    chrome: process.versions.chrome,
    packaged: app.isPackaged,
    workspace: workspaceDir(),
    user: require('os').userInfo().username,
    paths: userPaths(),
    drives: listDrives()
  }));

  // ---------------- File system ----------------
  handle('fs:listDir', async (dirPath) => {
    requirePermission('fileSystem', 'Akses File & Folder');
    const target = resolveUserPath(dirPath);
    const entries = await fsp.readdir(target, { withFileTypes: true });
    const out = [];
    for (const ent of entries.slice(0, MAX_LIST_ENTRIES)) {
      const full = path.join(target, ent.name);
      let size = 0; let modified = null;
      try { const st = await fsp.stat(full); size = st.size; modified = st.mtime.toISOString(); } catch (_) {}
      out.push({ name: ent.name, type: ent.isDirectory() ? 'dir' : 'file', size, modified, path: full });
    }
    out.sort((a, b) => (a.type === b.type ? a.name.localeCompare(b.name) : a.type === 'dir' ? -1 : 1));
    return out;
  });

  handle('fs:readFile', async (filePath) => {
    requirePermission('fileSystem', 'Akses File & Folder');
    const target = resolveUserPath(filePath);
    const st = await fsp.stat(target);
    if (st.isDirectory()) throw new Error(`${target} adalah folder, bukan file.`);
    if (st.size > MAX_READ_BYTES) throw new Error(`File terlalu besar (${(st.size / 1048576).toFixed(1)} MB, maks 10 MB).`);
    return fsp.readFile(target, 'utf8');
  });

  handle('fs:writeFile', async (filePath, content, opts) => {
    requirePermission('fileSystem', 'Akses File & Folder');
    const target = resolveUserPath(filePath);
    if (opts && opts.confirm) {
      const bytes = Buffer.byteLength(String(content == null ? '' : content));
      const exists = fs.existsSync(target);
      const text = String(content == null ? '' : content);
      const ok = await confirmDevice('Sang Penjaga ingin menulis file:', `${target}\n${bytes} byte${exists ? ' — MENIMPA file yang sudah ada' : ' — file baru'}`, true,
        { kind: 'write', path: target, bytes, overwrite: exists, preview: text.slice(0, 1200), lines: text.split('\n').length });
      if (!ok) return { ok: false, denied: true, path: target, error: 'Penulisan file ditolak oleh pengguna.' };
      await checkpointPath(target, 'write');
    }
    await fsp.mkdir(path.dirname(target), { recursive: true });
    await fsp.writeFile(target, String(content == null ? '' : content), 'utf8');
    return { ok: true, path: target, bytes: Buffer.byteLength(String(content == null ? '' : content)) };
  });

  // Exact SEARCH/REPLACE edits, applied all-or-nothing (like OpenCode / Aider edit blocks).
  handle('fs:editFile', async (filePath, edits, opts) => {
    requirePermission('fileSystem', 'Akses File & Folder');
    const target = resolveUserPath(filePath);
    const list = Array.isArray(edits) ? edits : [];
    if (!list.length) throw new Error('Tidak ada blok SEARCH/REPLACE yang valid.');
    const before = await fsp.readFile(target, 'utf8');
    const crlf = before.includes('\r\n');
    let next = before;
    let count = 0;
    list.forEach((ed, i) => {
      let oldT = String(ed && ed.old != null ? ed.old : '');
      let newT = String(ed && ed.new != null ? ed.new : '');
      if (!oldT) throw new Error(`Blok ${i + 1}: teks SEARCH kosong.`);
      if (crlf) { oldT = oldT.replace(/\r?\n/g, '\r\n'); newT = newT.replace(/\r?\n/g, '\r\n'); }
      const n = next.split(oldT).length - 1;
      if (n === 0) throw new Error(`Blok ${i + 1}: teks SEARCH tidak ditemukan persis di ${target}. Baca ulang file (pz_read) lalu salin teksnya persis, termasuk spasi/indentasi.`);
      if (n > 1 && !(opts && opts.all)) throw new Error(`Blok ${i + 1}: teks SEARCH ditemukan ${n} kali — tambahkan baris konteks agar unik, atau pakai all="true".`);
      next = next.split(oldT).join(newT);
      count += n;
    });
    const first = list[0];
    const ok = await confirmDevice('Sang Penjaga ingin mengedit file:', `${target}\n${count} penggantian · ${Buffer.byteLength(before)} -> ${Buffer.byteLength(next)} byte\n\n- ${String(first.old).slice(0, 240)}\n+ ${String(first.new).slice(0, 240)}`, true,
      { kind: 'edit', path: target, replacements: count, bytesBefore: Buffer.byteLength(before), bytesAfter: Buffer.byteLength(next), diff: list.slice(0, 4).map((ed) => ({ old: String(ed.old).slice(0, 800), new: String(ed.new).slice(0, 800) })) });
    if (!ok) return { ok: false, denied: true, path: target, error: 'Pengeditan file ditolak oleh pengguna.' };
    await checkpointPath(target, 'edit');
    await fsp.writeFile(target, next, 'utf8');
    return { ok: true, path: target, replacements: count, bytesBefore: Buffer.byteLength(before), bytesAfter: Buffer.byteLength(next) };
  });

  // Recursive file-name search (glob).
  handle('fs:find', async (root, pattern, opts) => {
    requirePermission('fileSystem', 'Akses File & Folder');
    const base = resolveUserPath(root);
    const pat = String(pattern || '*').trim() || '*';
    const re = globToRe(pat);
    const byName = !/[\\/]/.test(pat);
    const limit = Math.min(Number(opts && opts.limit) || 200, 1000);
    const matches = [];
    const walk = await walkTree(base, async (full, e, rel) => {
      if (re.test(byName ? e.name : rel)) {
        let size = 0; let modified = null;
        if (!e.isDirectory()) { try { const st = await fsp.stat(full); size = st.size; modified = st.mtime.toISOString(); } catch (_) {} }
        matches.push({ path: full, type: e.isDirectory() ? 'dir' : 'file', size, modified });
      }
      return matches.length >= limit;
    });
    return { root: base, pattern: pat, matches, truncated: walk.truncated, scanned: walk.seen };
  });

  // Recursive content search (text or regex), skipping binaries and big files.
  handle('fs:grep', async (root, query, opts) => {
    requirePermission('fileSystem', 'Akses File & Folder');
    const o = opts || {};
    const q = String(query || '');
    if (!q) throw new Error('Kata kunci pencarian kosong.');
    let re;
    try { re = o.regex ? new RegExp(q, o.caseSensitive ? '' : 'i') : new RegExp(escRe(q), o.caseSensitive ? '' : 'i'); } catch (e) { throw new Error('Regex tidak valid: ' + e.message); }
    const base = resolveUserPath(root);
    const st = await fsp.stat(base);
    const globRe = o.glob ? globToRe(o.glob) : null;
    const limit = Math.min(Number(o.limit) || 120, 1000);
    const matches = [];
    let filesSearched = 0;
    const scanFile = async (full, name) => {
      if (globRe && !globRe.test(name)) return false;
      let s;
      try { s = await fsp.stat(full); } catch (_) { return false; }
      if (s.size > 2 * 1024 * 1024) return false;
      let text;
      try { text = await fsp.readFile(full, 'utf8'); } catch (_) { return false; }
      if (text.slice(0, 8000).includes('\u0000')) return false;
      filesSearched++;
      const lines = text.split(/\r?\n/);
      for (let i = 0; i < lines.length; i++) {
        if (re.test(lines[i])) {
          matches.push({ path: full, line: i + 1, text: lines[i].trim().slice(0, 240) });
          if (matches.length >= limit) return true;
        }
      }
      return false;
    };
    let walk = { truncated: false, seen: 1 };
    if (st.isFile()) await scanFile(base, path.basename(base));
    else walk = await walkTree(base, async (full, e) => (e.isFile() ? scanFile(full, e.name) : false));
    return { root: base, query: q, matches, filesSearched, truncated: walk.truncated || matches.length >= limit };
  });

  // Safe delete: move to the Recycle Bin (always confirmed outside Turbo).
  handle('fs:trash', async (filePath) => {
    requirePermission('fileSystem', 'Akses File & Folder');
    const target = resolveUserPath(filePath);
    if (!fs.existsSync(target)) throw new Error(`${target} tidak ditemukan.`);
    if (path.parse(target).root === target) throw new Error('Tidak boleh menghapus root drive.');
    const isDir = fs.statSync(target).isDirectory();
    const ok = await confirmDevice('Sang Penjaga ingin memindahkan ke Recycle Bin:', target, true, { kind: 'trash', path: target, isDir });
    if (!ok) return { ok: false, denied: true, path: target, error: 'Penghapusan ditolak oleh pengguna.' };
    await checkpointPath(target, 'trash');
    await shell.trashItem(target);
    return { ok: true, path: target, recycled: true };
  });

  // ---------------- Internet (agent): read pages + web search ----------------
  handle('net:fetch', async (url) => {
    requirePermission('externalBrowser', 'Browser & Internet');
    const u = String(url || '').trim();
    if (!/^https?:\/\//i.test(u)) throw new Error('Hanya URL http(s) yang bisa dibaca.');
    const { res, body, bytes } = await fetchText(u, 25000);
    const ct = res.headers.get('content-type') || '';
    const isHtml = /html|xml/i.test(ct) || /^\s*<(!doctype|html)/i.test(body);
    let title = '';
    let text = body;
    const links = [];
    if (isHtml) {
      const t = body.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
      title = t ? decodeHtmlEntities(t[1]).replace(/\s+/g, ' ').trim() : '';
      const bodyPart = (body.match(/<body\b[\s\S]*$/i) || [body])[0];
      text = htmlToText(bodyPart);
      const seen = new Set();
      const linkRe = /<a\b[^>]*href="([^"#][^"]*)"[^>]*>([\s\S]*?)<\/a>/gi;
      let m;
      while ((m = linkRe.exec(bodyPart)) && links.length < 40) {
        let href = decodeHtmlEntities(m[1]);
        try { href = new URL(href, res.url || u).toString(); } catch (_) { continue; }
        const label = decodeHtmlEntities(m[2].replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
        if (!label || !/^https?:/i.test(href) || seen.has(href)) continue;
        seen.add(href);
        links.push({ text: label.slice(0, 80), url: href });
      }
    }
    return { ok: res.ok, status: res.status, url: res.url || u, contentType: ct, title, bytes, text: text.slice(0, 80000), links };
  });

  handle('net:search', async (query) => {
    requirePermission('externalBrowser', 'Browser & Internet');
    const q = String(query || '').trim();
    if (!q) throw new Error('Kata kunci pencarian kosong.');
    const base = process.env.PILUZERO_SEARCH_URL || 'https://www.bing.com/search?setlang=id&q=';
    const url = base + encodeURIComponent(q);
    const page = await searchPage(url);
    const found = parseSearchResults(page.html, page.url);
    if (!found.length) throw new Error('Tidak ada hasil (mesin pencari mungkin memblokir sementara). Coba kata kunci lain atau pz_fetch langsung ke situs yang relevan.');
    const related = relevantResults(q, found);
    if (!related) throw new Error(`Tidak ada hasil yang cocok dengan "${q}" (mesin pencari sedang membatasi akses otomatis dan memberi hasil acak). Coba kata kunci lain atau pz_fetch langsung ke situs resmi yang relevan.`);
    return { ok: true, query: q, engine: /bing\.com/i.test(url) ? 'bing' : 'custom', results: related.slice(0, 8) };
  });

  // ---------------- Agent runs: checkpoints + undo ----------------
  handle('agent:begin', async () => {
    const id = Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
    activeRun = { id, started: new Date().toISOString(), dir: path.join(checkpointRoot(), id), entries: [], seen: new Set() };
    return id;
  });
  handle('agent:end', async (id) => {
    const run = activeRun && activeRun.id === id ? activeRun : null;
    if (run) activeRun = null;
    pruneCheckpoints(40);
    return { id, changes: run ? run.entries.length : 0 };
  });
  handle('agent:undo', async (id) => {
    requirePermission('fileSystem', 'Akses File & Folder');
    const dir = path.join(checkpointRoot(), String(id || '').replace(/[^a-z0-9]/gi, ''));
    let man;
    try { man = JSON.parse(await fsp.readFile(path.join(dir, 'manifest.json'), 'utf8')); } catch (_) { throw new Error('Tidak ada perubahan file yang tercatat untuk dibatalkan.'); }
    if (man.undone) throw new Error('Perubahan ini sudah dibatalkan sebelumnya.');
    if (activeRun && activeRun.id === man.id) throw new Error('Agen masih bekerja — tunggu selesai atau tekan Stop dulu.');
    const out = [];
    for (const e of [...man.entries].reverse()) {
      try {
        if (e.trashed) out.push({ path: e.path, action: 'recycle-bin' });
        else if (e.backup) { await fsp.mkdir(path.dirname(e.path), { recursive: true }); await fsp.copyFile(e.backup, e.path); out.push({ path: e.path, action: 'dikembalikan' }); }
        else if (!e.existed) { await fsp.rm(e.path, { force: true }); out.push({ path: e.path, action: 'dihapus (file baru dari agen)' }); }
      } catch (err) { out.push({ path: e.path, action: 'gagal: ' + err.message }); }
    }
    man.undone = true;
    await fsp.writeFile(path.join(dir, 'manifest.json'), JSON.stringify(man, null, 1), 'utf8');
    return { ok: true, id: man.id, restored: out };
  });

  // ---------------- Long-term memory (Hermes-style) ----------------
  handle('mem:read', async () => {
    try { return { path: memoryFile(), text: await fsp.readFile(memoryFile(), 'utf8') }; } catch (_) { return { path: memoryFile(), text: '' }; }
  });
  handle('mem:add', async (note) => {
    const clean = String(note || '').replace(/\s+/g, ' ').trim().slice(0, 600);
    if (!clean) throw new Error('Catatan memori kosong.');
    const file = memoryFile();
    let cur = '';
    try { cur = await fsp.readFile(file, 'utf8'); } catch (_) {}
    if (!cur) cur = '# Memori Sang Penjaga (PILUSZERO)\n\nFakta & preferensi pengguna yang diingat lintas percakapan. Boleh diedit manual.\n\n';
    if (cur.includes(clean)) return { ok: true, path: file, duplicate: true, notes: cur.split('\n').filter((l) => l.startsWith('- ')).length };
    cur += `- ${new Date().toISOString().slice(0, 10)} · ${clean}\n`;
    await fsp.mkdir(path.dirname(file), { recursive: true });
    await fsp.writeFile(file, cur, 'utf8');
    return { ok: true, path: file, notes: cur.split('\n').filter((l) => l.startsWith('- ')).length };
  });

  // ---------------- External browser ----------------
  handle('os:openExternal', async (url) => {
    requirePermission('externalBrowser', 'Browser & Internet');
    const clean = String(url || '').trim();
    if (!/^(https?:\/\/|mailto:)/i.test(clean)) throw new Error('Hanya URL http(s) / mailto yang diizinkan.');
    await shell.openExternal(clean);
    return { ok: true, url: clean };
  });

  // ---------------- Device control ----------------
  handle('os:runCommand', async (cmd, cwd, opts) => {
    requirePermission('deviceControl', 'Operasi & Kontrol Device');
    const o = opts || {};
    const command = String(cmd || '').trim();
    if (!command) throw new Error('Perintah kosong.');
    const workDir = resolveUserPath(cwd);
    if (!fs.existsSync(workDir)) throw new Error(`Folder kerja ${workDir} tidak ada.`);
    const usePs = /^(powershell|pwsh|ps)$/i.test(String(o.shell || ''));
    const timeoutMs = Math.min(Math.max(Number(o.timeoutSec) || COMMAND_TIMEOUT_MS / 1000, 5), 900) * 1000;
    const ok = await confirmDevice(
      o.background ? 'Sang Penjaga ingin menjalankan proses latar belakang:' : 'Sang Penjaga ingin menjalankan perintah OS:',
      `${command}\n\nDirektori: ${workDir}${usePs ? '\nShell: PowerShell' : ''}`, true,
      { kind: o.background ? 'background' : 'cmd', command, cwd: workDir, shell: usePs ? 'PowerShell' : 'cmd.exe', timeoutSec: Math.round(timeoutMs / 1000) });
    if (!ok) return { ok: false, denied: true, command, error: 'Perintah ditolak oleh pengguna.' };

    if (o.background) {
      const child = spawnShell(command, workDir, usePs);
      const rec = { id: ++procSeq, command, cwd: workDir, child, out: '', started: Date.now(), exitCode: null };
      const add = (d) => { rec.out = (rec.out + d).slice(-200000); };
      // One decoder per stream: a UTF-8 character split across two chunks stays whole.
      const pipe = (stream) => { const dec = new StringDecoder('utf8'); stream.on('data', (d) => add(dec.write(d))); };
      child.stdout && pipe(child.stdout);
      child.stderr && pipe(child.stderr);
      child.on('error', (e) => { add('\n[error] ' + e.message); if (rec.exitCode === null) rec.exitCode = -1; });
      child.on('exit', (code) => { rec.exitCode = code == null ? -1 : code; });
      procs.set(rec.id, rec);
      const waitMs = Math.min(Math.max(Number(o.waitSec) || 4, 1), 30) * 1000;
      await new Promise((r) => setTimeout(r, waitMs));
      return { ok: rec.exitCode === null || rec.exitCode === 0, background: true, ...procInfo(rec, 8000) };
    }

    // Files an agent command creates in its work folder are recorded for undo (see listTree).
    const run = o.agent ? activeRun : null;
    const before = run ? await listTree(workDir) : null;
    const res = await new Promise((resolve) => {
      const started = Date.now();
      const out = { stdout: [], stderr: [], size: 0 };
      let timedOut = false;
      let finished = false;
      let child;
      const finish = (code, spawnError) => {
        if (finished) return;
        finished = true;
        clearTimeout(timer);
        clearTimeout(grace);
        const text = (k) => Buffer.concat(out[k]).toString('utf8');
        const exitCode = timedOut || spawnError ? 1 : (typeof code === 'number' ? code : 1);
        resolve({
          ok: !timedOut && !spawnError && exitCode === 0,
          command,
          cwd: workDir,
          shell: usePs ? 'powershell' : 'cmd',
          exitCode,
          stdout: text('stdout').slice(0, 20000),
          stderr: (text('stderr') || (spawnError ? spawnError.message : '')).slice(0, 8000),
          durationMs: Date.now() - started,
          error: timedOut ? `Timeout (${Math.round(timeoutMs / 1000)} detik).` : undefined
        });
      };
      // A timeout ends the whole process tree (cmd -> ping/node/...), not just cmd.exe, so nothing is left
      // running and no grandchild keeps the output pipes (and this tool) open.
      let grace = null;
      const timer = setTimeout(() => {
        timedOut = true;
        killTree(child && child.pid);
        grace = setTimeout(() => finish(null), 5000);
      }, timeoutMs);
      try {
        child = spawnShell(command, workDir, usePs);
      } catch (e) {
        finish(null, e);
        return;
      }
      const keep = (k) => (d) => { if (out.size < 16 * 1024 * 1024) { out[k].push(d); out.size += d.length; } };
      child.stdout.on('data', keep('stdout'));
      child.stderr.on('data', keep('stderr'));
      child.on('error', (e) => finish(null, e));
      child.on('close', (code) => finish(code));
    });
    if (before) {
      const made = await checkpointNew(run, await newFiles(before, workDir));
      if (made.length) res.newFiles = made;
    }
    return res;
  });

  // Background processes: list / output / stop.
  handle('os:procs', async (action, id) => {
    requirePermission('deviceControl', 'Operasi & Kontrol Device');
    if (!id) return { ok: true, processes: [...procs.values()].map((r) => procInfo(r)) };
    const rec = procs.get(Number(id));
    if (!rec) throw new Error(`Proses #${id} tidak ditemukan (lihat daftar dengan <pz_proc/>).`);
    if (action === 'stop') {
      if (rec.exitCode === null) killTree(rec.child.pid);
      await new Promise((r) => setTimeout(r, 600));
      if (rec.exitCode === null) rec.exitCode = -1;
      return { ok: true, stopped: true, ...procInfo(rec, 4000) };
    }
    return { ok: true, ...procInfo(rec, 12000) };
  });
  app.on('before-quit', () => { for (const rec of procs.values()) if (rec.exitCode === null) killTree(rec.child.pid); });

  handle('os:launchApp', async (target) => {
    requirePermission('deviceControl', 'Operasi & Kontrol Device');
    const t = String(target || '').trim();
    if (!t) throw new Error('Target aplikasi kosong.');
    if (/^https?:\/\//i.test(t)) {
      requirePermission('externalBrowser', 'Browser & Internet');
      await shell.openExternal(t);
      return { ok: true, target: t, method: 'browser' };
    }
    const ok = await confirmDevice('Sang Penjaga ingin membuka aplikasi / file:', t, false, { kind: 'launch', target: t });
    if (!ok) return { ok: false, denied: true, target: t, error: 'Dibatalkan oleh pengguna.' };
    const asPath = resolveUserPath(t);
    if (fs.existsSync(asPath)) {
      const err = await shell.openPath(asPath);
      return err ? { ok: false, target: asPath, error: err } : { ok: true, target: asPath, method: 'openPath' };
    }
    // App name / alias (e.g. "notepad", "calc", "code") through the Windows shell.
    if (process.platform === 'win32') {
      const child = spawn('cmd.exe', ['/d', '/s', '/c', `start "" "${t.replace(/"/g, '')}"`], { detached: true, windowsHide: true, stdio: 'ignore' });
      child.unref();
      return { ok: true, target: t, method: 'shell-start' };
    }
    const child = spawn(t, [], { detached: true, stdio: 'ignore' });
    child.unref();
    return { ok: true, target: t, method: 'spawn' };
  });

  // ---------------- Real AI providers + hardware spec ----------------
  // Finds model servers running on this computer (9Router / Ollama / LM Studio) and reads the
  // real hardware spec, so the studio never has to show a simulated model or a guessed spec.
  const aiDetect = require('./ai-detect');
  const sysSpec = require('./sys-spec');
  const e2eTargets = process.env.PILUZERO_E2E === '1' ? aiDetect.targetsFromEnv(process.env.PILUZERO_DETECT_TARGETS) : null;
  handle('ai:detect', async (opts) => {
    const keys = {};
    if (opts && opts.keys && typeof opts.keys === 'object') {
      Object.entries(opts.keys).forEach(([k, v]) => { if (typeof v === 'string' && v.length < 512) keys[k] = v; });
    }
    if (e2eTargets) return aiDetect.detectProviders({ targets: e2eTargets, keys });
    return aiDetect.detectProviders({ keys });
  });
  handle('ai:keyCheck', async (base, key) => {
    const b = String(base || '').trim();
    if (!/^https?:\/\//i.test(b)) throw new Error('URL endpoint tidak valid.');
    return aiDetect.keyCheck(b.replace(/\/chat\/completions\/?$/i, '').replace(/\/+$/, ''), typeof key === 'string' ? key.slice(0, 512) : '');
  });
  handle('sys:spec', async (opts) => sysSpec.getSystemSpec(app, { refresh: !!(opts && opts.refresh) }));

  // LAN remote (phone on the same Wi-Fi scans the QR): off until the user switches it on.
  const remote = require('./remote-server').createRemoteServer({ getWindow, ipcMain });
  handle('remote:start', async (opts) => remote.start(opts || {}));
  handle('remote:stop', async () => remote.stop());
  handle('remote:status', async () => remote.info());
  handle('remote:setToken', async (t) => remote.setToken(t));
  app.on('before-quit', () => { try { remote.stop(); } catch (_) {} });

  // ---------------- Secrets (OS-level encryption) ----------------
  const canEncrypt = () => { try { return safeStorage.isEncryptionAvailable(); } catch (_) { return false; } };
  const encrypt = (plain) => (canEncrypt() ? safeStorage.encryptString(String(plain)).toString('base64') : null);
  const decrypt = (cipher) => (canEncrypt() ? safeStorage.decryptString(Buffer.from(String(cipher), 'base64')) : null);
  handle('secret:encrypt', (plain) => encrypt(plain));
  handle('secret:decrypt', (cipher) => decrypt(cipher));
  handleSync('secret:encryptSync', (plain) => encrypt(plain));
  handleSync('secret:decryptSync', (cipher) => decrypt(cipher));
}

module.exports = { registerBridge, policy };
