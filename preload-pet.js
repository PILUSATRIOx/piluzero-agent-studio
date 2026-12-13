/**
 * Preload of the two small pet windows (src/pet-window.js). They get no access to files, commands or the saved state:
 * only what the pet shows comes in, and only pet commands go out.
 */
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('pzDesktopPet', {
  act: (act, data) => ipcRenderer.send('pet:act', String(act), data === undefined ? null : data),
  onEvent: (cb) => { if (typeof cb === 'function') ipcRenderer.on('pet:event', (_e, msg) => { try { cb(msg); } catch (err) { console.error(err); } }); }
});
