/**
 * Auto-update through GitHub Releases (electron-updater + latest.yml).
 * Events are forwarded to the studio header button / Update modal over 'update:event'.
 */
const { app, ipcMain } = require('electron');
const fs = require('fs');
const path = require('path');
const { autoUpdater } = require('electron-updater');

let getWin = () => null;
let lastStatus = { type: 'idle' };
let checking = null;

function send(type, data) {
  lastStatus = { type, data };
  const win = getWin();
  if (win && !win.isDestroyed()) win.webContents.send('update:event', { type, data });
}

function plainNotes(notes) {
  if (!notes) return '';
  if (Array.isArray(notes)) return notes.map(n => `${n.version}\n${plainNotes(n.note)}`).join('\n\n');
  return String(notes)
    .replace(/<\s*br\s*\/?>/gi, '\n')
    .replace(/<\/(p|li|h\d)>/gi, '\n')
    .replace(/<li[^>]*>/gi, '- ')
    .replace(/<[^>]+>/g, '')
    .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'")
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function infoPayload(info) {
  return info ? {
    version: info.version,
    releaseName: info.releaseName || '',
    releaseDate: info.releaseDate || '',
    releaseNotes: plainNotes(info.releaseNotes)
  } : null;
}

function updaterAvailable() {
  if (app.isPackaged) return true;
  const devCfg = path.join(__dirname, '..', 'dev-app-update.yml');
  if (fs.existsSync(devCfg)) {
    autoUpdater.forceDevUpdateConfig = true;
    autoUpdater.updateConfigPath = devCfg;
    return true;
  }
  return false;
}

async function check() {
  if (!updaterAvailable()) {
    send('error', { message: 'Auto-update hanya aktif pada build terpasang (installer).' });
    return { ok: false, currentVersion: app.getVersion(), error: 'not-packaged' };
  }
  if (checking) return checking;
  checking = (async () => {
    try {
      const res = await autoUpdater.checkForUpdates();
      const info = res && res.updateInfo;
      const available = !!(res && res.isUpdateAvailable);
      return { ok: true, currentVersion: app.getVersion(), available, info: infoPayload(info) };
    } catch (err) {
      return { ok: false, currentVersion: app.getVersion(), error: err && err.message ? err.message : String(err) };
    } finally {
      checking = null;
    }
  })();
  return checking;
}

function initUpdater(getWindow, log) {
  getWin = getWindow;
  autoUpdater.logger = log;
  autoUpdater.autoDownload = false;
  autoUpdater.autoInstallOnAppQuit = true;
  autoUpdater.allowPrerelease = false;

  autoUpdater.on('checking-for-update', () => send('checking', { currentVersion: app.getVersion() }));
  autoUpdater.on('update-available', (info) => send('available', { currentVersion: app.getVersion(), info: infoPayload(info) }));
  autoUpdater.on('update-not-available', (info) => send('not-available', { currentVersion: app.getVersion(), info: infoPayload(info) }));
  autoUpdater.on('download-progress', (p) => send('progress', {
    percent: Math.max(0, Math.min(100, p.percent || 0)),
    bytesPerSecond: p.bytesPerSecond || 0,
    transferred: p.transferred || 0,
    total: p.total || 0
  }));
  autoUpdater.on('update-downloaded', (info) => send('downloaded', { info: infoPayload(info) }));
  autoUpdater.on('error', (err) => send('error', { message: err && err.message ? err.message.split('\n')[0] : String(err) }));

  const trusted = (event) => {
    const win = getWin();
    return !!(win && !win.isDestroyed() && event.sender === win.webContents);
  };

  ipcMain.handle('update:check', (event) => (trusted(event) ? check() : null));
  ipcMain.handle('update:status', (event) => (trusted(event) ? { currentVersion: app.getVersion(), last: lastStatus } : null));
  ipcMain.handle('update:download', async (event) => {
    if (!trusted(event)) return null;
    try {
      await autoUpdater.downloadUpdate();
      return { ok: true };
    } catch (err) {
      send('error', { message: err && err.message ? err.message.split('\n')[0] : String(err) });
      return { ok: false, error: err && err.message };
    }
  });
  ipcMain.handle('update:install', (event) => {
    if (!trusted(event)) return null;
    if (!app.isPackaged && process.env.PILUZERO_E2E === '1') {
      send('install-skipped', {});
      return { ok: true, skipped: true };
    }
    setImmediate(() => autoUpdater.quitAndInstall(false, true));
    return { ok: true };
  });
}

function scheduleStartupCheck() {
  if (!app.isPackaged || process.env.PILUZERO_E2E === '1') return;
  setTimeout(() => { check().catch(() => {}); }, 6000);
}

module.exports = { initUpdater, scheduleStartupCheck, check };
