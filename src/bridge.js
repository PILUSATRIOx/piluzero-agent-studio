/**
 * Native OS bridge (IPC handlers behind window.piluzeroDesktop).
 *
 * Every privileged call is enforced HERE, in the main process, against the policy the studio
 * syncs from Params -> "Izin Akses Komputer" (fileSystem / externalBrowser / deviceControl)
 * and the Tanya / Auto / Turbo execution mode. The renderer cannot bypass it.
 */
const { app, ipcMain, shell, dialog, safeStorage } = require('electron');
const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');
const { exec, spawn } = require('child_process');

const MAX_READ_BYTES = 10 * 1024 * 1024;
const MAX_LIST_ENTRIES = 1000;
const COMMAND_TIMEOUT_MS = 120000;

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

  async function confirmDevice(title, detail, requireInAuto) {
    if (policy.execMode === 'turbo') return true;
    if (policy.execMode === 'auto' && !requireInAuto) return true;
    const win = getWindow();
    const { response } = await dialog.showMessageBox(win, {
      type: 'warning',
      title: 'PILUZERO — Konfirmasi Kontrol Device',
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
    policy.execMode = ['ask', 'auto', 'turbo'].includes(next.execMode) ? next.execMode : 'auto';
  });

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
      const ok = await confirmDevice('Sang Penjaga ingin menulis file:', `${target}\n${bytes} byte${exists ? ' — MENIMPA file yang sudah ada' : ' — file baru'}`, true);
      if (!ok) return { ok: false, denied: true, path: target, error: 'Penulisan file ditolak oleh pengguna.' };
    }
    await fsp.mkdir(path.dirname(target), { recursive: true });
    await fsp.writeFile(target, String(content == null ? '' : content), 'utf8');
    return { ok: true, path: target, bytes: Buffer.byteLength(String(content == null ? '' : content)) };
  });

  // ---------------- External browser ----------------
  handle('os:openExternal', async (url) => {
    requirePermission('externalBrowser', 'Browser Eksternal');
    const clean = String(url || '').trim();
    if (!/^(https?:\/\/|mailto:)/i.test(clean)) throw new Error('Hanya URL http(s) / mailto yang diizinkan.');
    await shell.openExternal(clean);
    return { ok: true, url: clean };
  });

  // ---------------- Device control ----------------
  handle('os:runCommand', async (cmd, cwd) => {
    requirePermission('deviceControl', 'Operasi & Kontrol Device');
    const command = String(cmd || '').trim();
    if (!command) throw new Error('Perintah kosong.');
    const workDir = resolveUserPath(cwd);
    const ok = await confirmDevice('Sang Penjaga ingin menjalankan perintah OS:', `${command}\n\nDirektori: ${workDir}`, true);
    if (!ok) return { ok: false, denied: true, command, error: 'Perintah ditolak oleh pengguna.' };
    return new Promise((resolve) => {
      const started = Date.now();
      exec(command, { cwd: workDir, timeout: COMMAND_TIMEOUT_MS, windowsHide: true, maxBuffer: 8 * 1024 * 1024 }, (err, stdout, stderr) => {
        resolve({
          ok: !err,
          command,
          cwd: workDir,
          exitCode: err ? (typeof err.code === 'number' ? err.code : 1) : 0,
          stdout: String(stdout || '').slice(0, 20000),
          stderr: String(stderr || '').slice(0, 8000),
          durationMs: Date.now() - started,
          error: err && err.killed ? 'Timeout (120 detik).' : undefined
        });
      });
    });
  });

  handle('os:launchApp', async (target) => {
    requirePermission('deviceControl', 'Operasi & Kontrol Device');
    const t = String(target || '').trim();
    if (!t) throw new Error('Target aplikasi kosong.');
    if (/^https?:\/\//i.test(t)) {
      requirePermission('externalBrowser', 'Browser Eksternal');
      await shell.openExternal(t);
      return { ok: true, target: t, method: 'browser' };
    }
    const ok = await confirmDevice('Sang Penjaga ingin membuka aplikasi / file:', t, false);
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
