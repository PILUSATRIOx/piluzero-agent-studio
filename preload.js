/**
 * Preload — exposes the PILUZERO native OS bridge as window.piluzeroDesktop.
 * contextIsolation: true / nodeIntegration: false / sandbox: true.
 */
const { contextBridge, ipcRenderer } = require('electron');

const updateListeners = new Set();
ipcRenderer.on('update:event', (_e, payload) => {
  updateListeners.forEach((cb) => { try { cb(payload); } catch (_) {} });
});

contextBridge.exposeInMainWorld('piluzeroDesktop', {
  isDesktop: true,
  platform: process.platform,

  getAppInfo: () => ipcRenderer.invoke('app:info'),
  setPolicy: (policy) => ipcRenderer.send('policy:set', policy),

  // File system (requires PILUZERO_PERMISSIONS.fileSystem)
  listDir: (dirPath) => ipcRenderer.invoke('fs:listDir', dirPath),
  readFile: (filePath) => ipcRenderer.invoke('fs:readFile', filePath),
  writeFile: (filePath, content, opts) => ipcRenderer.invoke('fs:writeFile', filePath, content, opts || null),

  // External browser (requires PILUZERO_PERMISSIONS.externalBrowser)
  openExternal: (url) => ipcRenderer.invoke('os:openExternal', url),

  // Device control (requires PILUZERO_PERMISSIONS.deviceControl, honours Tanya / Auto / Turbo)
  runCommand: (cmd, cwd) => ipcRenderer.invoke('os:runCommand', cmd, cwd),
  launchApp: (target) => ipcRenderer.invoke('os:launchApp', target),

  // API keys protected with Electron safeStorage (Windows DPAPI)
  encryptSecret: (plain) => ipcRenderer.invoke('secret:encrypt', plain),
  decryptSecret: (cipher) => ipcRenderer.invoke('secret:decrypt', cipher),
  encryptSecretSync: (plain) => ipcRenderer.sendSync('secret:encryptSync', plain),
  decryptSecretSync: (cipher) => ipcRenderer.sendSync('secret:decryptSync', cipher),

  // Auto-update (electron-updater + GitHub Releases)
  update: {
    check: () => ipcRenderer.invoke('update:check'),
    status: () => ipcRenderer.invoke('update:status'),
    download: () => ipcRenderer.invoke('update:download'),
    install: () => ipcRenderer.invoke('update:install'),
    onEvent: (cb) => {
      if (typeof cb !== 'function') return () => {};
      updateListeners.add(cb);
      return () => updateListeners.delete(cb);
    }
  }
});
