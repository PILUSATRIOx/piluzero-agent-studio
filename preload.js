/**
 * Preload — exposes the PILUSZERO native OS bridge as window.piluzeroDesktop.
 * contextIsolation: true / nodeIntegration: false / sandbox: true.
 */
const { contextBridge, ipcRenderer } = require('electron');

const updateListeners = new Set();
ipcRenderer.on('update:event', (_e, payload) => {
  updateListeners.forEach((cb) => { try { cb(payload); } catch (_) {} });
});
const coreListeners = new Set();
ipcRenderer.on('core:event', (_e, ev) => {
  coreListeners.forEach((cb) => { try { cb(ev); } catch (_) {} });
});

contextBridge.exposeInMainWorld('piluzeroDesktop', {
  isDesktop: true,
  platform: process.platform,

  getAppInfo: () => ipcRenderer.invoke('app:info'),
  setPolicy: (policy) => ipcRenderer.send('policy:set', policy),

  // File system (requires PILUZERO_PERMISSIONS.fileSystem)
  listDir: (dirPath) => ipcRenderer.invoke('fs:listDir', dirPath),
  readFile: (filePath) => ipcRenderer.invoke('fs:readFile', filePath),
  readBytes: (filePath) => ipcRenderer.invoke('fs:readBytes', filePath),
  writeFile: (filePath, content, opts) => ipcRenderer.invoke('fs:writeFile', filePath, content, opts || null),
  editFile: (filePath, edits, opts) => ipcRenderer.invoke('fs:editFile', filePath, edits, opts || null),
  findFiles: (root, pattern, opts) => ipcRenderer.invoke('fs:find', root, pattern, opts || null),
  grepFiles: (root, query, opts) => ipcRenderer.invoke('fs:grep', root, query, opts || null),
  trash: (filePath) => ipcRenderer.invoke('fs:trash', filePath),

  // External browser + internet (requires PILUZERO_PERMISSIONS.externalBrowser)
  openExternal: (url) => ipcRenderer.invoke('os:openExternal', url),
  webFetch: (url) => ipcRenderer.invoke('net:fetch', url),
  webSearch: (query) => ipcRenderer.invoke('net:search', query),
  // One model request outside Chromium's limit of 6 connections to one host (src/web/ask.js)
  askModel: (id, url, headers, body) => ipcRenderer.invoke('net:ask', id, url, headers, body),
  askModelCancel: (id) => ipcRenderer.send('net:askCancel', id),

  // Device control (requires PILUZERO_PERMISSIONS.deviceControl, honours Tanya / Auto / Turbo)
  runCommand: (cmd, cwd, opts) => ipcRenderer.invoke('os:runCommand', cmd, cwd, opts || null),
  procs: (action, id) => ipcRenderer.invoke('os:procs', action || 'list', id || 0),
  launchApp: (target) => ipcRenderer.invoke('os:launchApp', target),

  // In-app approval cards for agent actions (Tanya / Auto)
  approvals: {
    onRequest: (cb) => {
      if (typeof cb !== 'function') return;
      ipcRenderer.removeAllListeners('approval:request');
      ipcRenderer.on('approval:request', (_e, req) => { try { cb(req); } catch (_) {} });
      ipcRenderer.send('approval:ready');
    },
    respond: (id, decision) => ipcRenderer.send('approval:respond', id, decision)
  },

  // Artifact panel: pages made by the AI, served from an origin of their own (src/artifacts/host.js)
  artifacts: {
    publish: (art, opts) => ipcRenderer.invoke('artifact:publish', art, opts || null),
    forget: (id) => ipcRenderer.invoke('artifact:forget', id),
    inline: (art) => ipcRenderer.invoke('artifact:inline', art)
  },

  // The companion pet on the desktop while this window is minimized, hidden or behind another program (src/pet-window.js)
  pet: {
    view: (v) => ipcRenderer.send('pet:view', v),
    fx: (fx) => ipcRenderer.send('pet:fx', fx),
    hideApp: () => ipcRenderer.send('pet:app', 'hide'),
    showApp: () => ipcRenderer.send('pet:app', 'show'),
    openChat: () => ipcRenderer.send('pet:app', 'chat'),
    onEvent: (cb) => {
      if (typeof cb !== 'function') return;
      ipcRenderer.removeAllListeners('pet:event');
      ipcRenderer.on('pet:event', (_e, msg) => { try { cb(msg); } catch (err) { console.error(err); } });
    }
  },

  // What the agent may look at: the screen, this window or the built-in browser, as a picture; and the clipboard (write only)
  capture: (what, id) => ipcRenderer.invoke('os:capture', what, id || 0),
  copyText: (text) => ipcRenderer.invoke('os:copyText', text),

  // Agent runs: file checkpoints + undo
  agentBegin: () => ipcRenderer.invoke('agent:begin'),
  agentEnd: (id) => ipcRenderer.invoke('agent:end', id),
  agentUndo: (id) => ipcRenderer.invoke('agent:undo', id),

  // Agent long-term memory
  memRead: () => ipcRenderer.invoke('mem:read'),
  memAdd: (note) => ipcRenderer.invoke('mem:add', note),
  memRemove: (note) => ipcRenderer.invoke('mem:remove', note),

  // The studio's saved state (src/state-store.js)
  stateLoad: () => ipcRenderer.sendSync('state:load'),
  stateSave: (text) => ipcRenderer.invoke('state:save', text),
  stateSaveSync: (text) => ipcRenderer.sendSync('state:saveSync', text),

  // Real AI provider discovery (9Router / Ollama / LM Studio) + real hardware spec
  detectAI: (opts) => ipcRenderer.invoke('ai:detect', opts || null),
  checkAIKey: (base, key) => ipcRenderer.invoke('ai:keyCheck', base, key || ''),
  systemSpec: (opts) => ipcRenderer.invoke('sys:spec', opts || null),

  // LAN remote server (QR pairing from a phone on the same Wi-Fi)
  remote: {
    start: (opts) => ipcRenderer.invoke('remote:start', opts || null),
    stop: () => ipcRenderer.invoke('remote:stop'),
    status: () => ipcRenderer.invoke('remote:status'),
    setToken: (t) => ipcRenderer.invoke('remote:setToken', t),
    info: (i) => ipcRenderer.send('remote:info', i || {}),
    onCommand: (cb) => {
      if (typeof cb !== 'function') return;
      ipcRenderer.removeAllListeners('remote:command');
      ipcRenderer.on('remote:command', (_e, p) => { try { cb(p); } catch (_) {} });
    },
    reply: (id, text) => ipcRenderer.send('remote:reply', id, text)
  },

  // API keys protected with Electron safeStorage (Windows DPAPI)
  encryptSecret: (plain) => ipcRenderer.invoke('secret:encrypt', plain),
  decryptSecret: (cipher) => ipcRenderer.invoke('secret:decrypt', cipher),
  encryptSecretSync: (plain) => ipcRenderer.sendSync('secret:encryptSync', plain),
  decryptSecretSync: (cipher) => ipcRenderer.sendSync('secret:decryptSync', cipher),

  // The agent's brain: the Python core running headless behind the app (src/core-host.js).
  core: {
    request: (callId, method, params) => ipcRenderer.send('core:request', callId, method, params || {}),
    cancel: (callId) => ipcRenderer.send('core:cancel', callId),
    toolResult: (reqId, result) => ipcRenderer.send('core:toolResult', reqId, result),
    status: () => ipcRenderer.invoke('core:status'),
    ensure: () => ipcRenderer.invoke('core:ensure'),
    onEvent: (cb) => {
      if (typeof cb !== 'function') return () => {};
      coreListeners.add(cb);
      return () => coreListeners.delete(cb);
    }
  },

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
