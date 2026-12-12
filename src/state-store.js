/**
 * The studio's saved state (chats, artifacts, Hub, settings) in one file: <userData>/studio-state.json.
 *
 * It used to live in localStorage, which holds about 5 million characters: one large picture in a chat filled it, and from
 * then on every save failed without a word. The file has no such limit. Writes are atomic (temporary file + rename) and the
 * state of the previous start is kept as studio-state.bak.json. API keys arrive already sealed (safeStorage).
 */
'use strict';
const fs = require('fs');
const path = require('path');

// Windows refuses to replace a file while a virus scanner or the search index reads it: that passes within moments.
const BUSY = new Set(['EPERM', 'EACCES', 'EBUSY']);
const WAITS = [20, 60, 150, 300, 600];

class StateStore {
  constructor(dir, log) {
    this.file = path.join(dir, 'studio-state.json');
    this.bak = path.join(dir, 'studio-state.bak.json');
    this.log = log || console;
    this.next = null;
    this.writing = null;
    this.closedAt = 0; // counts saveSync calls: an older save that is still running must not overwrite them
  }
  static read(file) {
    const text = fs.readFileSync(file, 'utf8');
    JSON.parse(text); // a half-written or damaged file must not be handed out
    return text;
  }
  /** The saved JSON text, the backup when the file is damaged, or null on a first start. */
  load() {
    try {
      const text = StateStore.read(this.file);
      try { fs.copyFileSync(this.file, this.bak); } catch (_) {}
      return text;
    } catch (e) {
      if (e.code !== 'ENOENT') {
        this.log.warn('[state] ' + this.file + ' tidak terbaca: ' + e.message);
        try { fs.copyFileSync(this.file, this.file.replace(/\.json$/, '.rusak.json')); } catch (_) {}
      }
    }
    try { return StateStore.read(this.bak); } catch (_) { return null; }
  }
  /** Saves the newest text; calls that arrive while a write runs are joined into one. */
  save(text) {
    this.next = text;
    if (!this.writing) this.writing = this._drain().finally(() => { this.writing = null; });
    return this.writing;
  }
  async _drain() {
    while (this.next !== null) {
      const text = this.next;
      this.next = null;
      const turn = this.closedAt;
      const tmp = this.file + '.tmp';
      await fs.promises.writeFile(tmp, text, 'utf8');
      for (let i = 0; this.next === null && turn === this.closedAt; i++) {
        try { fs.renameSync(tmp, this.file); break; } catch (e) {
          if (!BUSY.has(e.code) || i >= WAITS.length) throw e;
          await new Promise((r) => setTimeout(r, WAITS[i]));
        }
      }
    }
  }
  /** The window is closing: write now. */
  saveSync(text) {
    this.next = null;
    this.closedAt++;
    const tmp = this.file + '.sync.tmp';
    fs.writeFileSync(tmp, text, 'utf8');
    for (let i = 0; ; i++) {
      try { fs.renameSync(tmp, this.file); return; } catch (e) {
        if (!BUSY.has(e.code) || i >= WAITS.length) throw e;
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, WAITS[i]);
      }
    }
  }
}

function registerStateStore({ ipcMain, dir, trusted, log }) {
  const store = new StateStore(dir, log);
  ipcMain.on('state:load', (e) => { e.returnValue = trusted(e) ? store.load() : null; });
  ipcMain.on('state:saveSync', (e, text) => {
    let err = '';
    try { if (trusted(e) && typeof text === 'string' && text) store.saveSync(text); } catch (x) { err = x.message; log.warn('[state] gagal menyimpan: ' + x.message); }
    e.returnValue = err;
  });
  ipcMain.handle('state:save', async (e, text) => {
    if (!trusted(e) || typeof text !== 'string' || !text) return false;
    await store.save(text);
    return true;
  });
  return store;
}

module.exports = { StateStore, registerStateStore };
