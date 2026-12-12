/**
 * PILUSZERO — the bridge to the agent's brain.
 *
 * The agent core (core/piluzero_core, Python) runs headless next to this process and speaks JSON-RPC 2.0
 * over stdio (one JSON object per line). Electron stays the window and the bridge to the OS:
 *
 *   studio window --IPC--> main (this file) --stdio--> piluzero-core (model calls, agent loop, guards)
 *                 <--IPC--                 <--stdio--  tool.exec requests: tools run in the window,
 *                                                      through the OS bridge, approval cards, checkpoints
 *
 * Every message for one call (progress, tool requests, final answer / error) reaches the window on one
 * channel, in the order the core wrote it. The core starts lazily (and once in the background after
 * launch), is restarted with a backoff when it dies, and is stopped hard when the app quits so an
 * update never meets a locked python.exe.
 */
const { app, ipcMain } = require('electron');
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

const READY_TIMEOUT_MS = 15000;
const ALLOWED_METHODS = new Set(['llm.chat', 'agent.run', 'core.hello']);

function coreError(code, message, data) {
  const e = new Error(message);
  e.code = code;
  if (data !== undefined) e.data = data;
  return e;
}

/** Where the core lives: the bundled runtime in the installer, a system Python in development. */
function runtimeCandidates() {
  const serve = ['serve', '--stdio'];
  if (app.isPackaged) {
    const exe = path.join(process.resourcesPath, 'core', 'python.exe');
    return [{ cmd: exe, args: ['-B', '-X', 'utf8', '-u', '-m', 'piluzero_core', ...serve], cwd: path.dirname(exe), bundled: true }];
  }
  const local = path.join(__dirname, '..', 'out', 'core-runtime', 'python.exe');
  if (process.env.PILUZERO_CORE_RUNTIME === 'bundled' && fs.existsSync(local)) {
    return [{ cmd: local, args: ['-B', '-X', 'utf8', '-u', '-m', 'piluzero_core', ...serve], cwd: path.dirname(local), bundled: true }];
  }
  const script = path.join(__dirname, '..', 'core', 'piluzero.py');
  const args = ['-E', '-s', '-B', '-X', 'utf8', '-u', script, ...serve];
  const cwd = path.join(__dirname, '..', 'core');
  if (process.env.PILUZERO_PYTHON) return [{ cmd: process.env.PILUZERO_PYTHON, args, cwd }];
  return [{ cmd: 'python', args, cwd }, { cmd: 'py', args: ['-3', ...args], cwd }];
}

class CoreHost {
  constructor(log) {
    this.log = log;
    this.child = null;
    this.ready = false;
    this.info = null;
    this.starting = null;
    this.failures = 0;
    this.retryAt = 0;
    this.lastError = null;
    this.stopping = false;
    this.seq = 0;
    this.pending = new Map(); // our request id -> { resolve, reject }
    this.onNotify = () => {};
    this.onRequest = () => {};
    this.onExit = () => {};
  }

  status() {
    return {
      state: this.ready ? 'ready' : this.starting ? 'starting' : this.disabled() ? 'off' : 'stopped',
      info: this.info, error: this.lastError, pid: this.child ? this.child.pid : null, failures: this.failures
    };
  }

  disabled() { return process.env.PILUZERO_CORE === 'off'; }

  /** Starts the core if needed; rejects with CORE_UNAVAILABLE when it cannot run right now. */
  async ensure() {
    if (this.ready && this.child) return this.info;
    if (this.disabled()) throw coreError('CORE_UNAVAILABLE', 'Core Python dimatikan (PILUZERO_CORE=off).');
    if (this.starting) return this.starting;
    if (Date.now() < this.retryAt) throw coreError('CORE_UNAVAILABLE', this.lastError || 'Core Python belum bisa dijalankan.');
    this.starting = this._start().then((info) => {
      this.failures = 0;
      this.retryAt = 0;
      return info;
    }, (err) => {
      this.failures++;
      this.retryAt = Date.now() + Math.min(60000, 2000 * 2 ** (this.failures - 1));
      this.lastError = err.message;
      this.log.warn('[core] tidak bisa dijalankan: ' + err.message);
      throw coreError('CORE_UNAVAILABLE', err.message);
    }).finally(() => { this.starting = null; });
    return this.starting;
  }

  async _start() {
    let lastErr = null;
    for (const rt of runtimeCandidates()) {
      try {
        return await this._spawn(rt);
      } catch (e) {
        lastErr = e;
        if (e.code !== 'ENOENT' && e.exitCode !== 9009) break; // only "python not found" tries the next candidate; 9009 = the Microsoft Store stub named python.exe
      }
    }
    throw lastErr || new Error('Runtime Python tidak ditemukan.');
  }

  _spawn(rt) {
    return new Promise((resolve, reject) => {
      const env = { ...process.env };
      delete env.ELECTRON_RUN_AS_NODE;
      delete env.PYTHONHOME;
      delete env.PYTHONPATH;
      let child;
      try {
        child = spawn(rt.cmd, rt.args, { cwd: rt.cwd, env, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
      } catch (e) {
        reject(e);
        return;
      }
      let settled = false;
      const fail = (err) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        try { child.kill(); } catch (_) {}
        reject(err);
      };
      const timer = setTimeout(() => fail(new Error(`core Python tidak siap dalam ${READY_TIMEOUT_MS / 1000} detik`)), READY_TIMEOUT_MS);
      let buf = '';
      child.stdout.setEncoding('utf8');
      child.stdout.on('data', (chunk) => {
        buf += chunk;
        let nl;
        while ((nl = buf.indexOf('\n')) >= 0) {
          const line = buf.slice(0, nl).trim();
          buf = buf.slice(nl + 1);
          if (!line) continue;
          let msg;
          try { msg = JSON.parse(line); } catch (_) { this.log.warn('[core] baris tidak valid diabaikan'); continue; }
          if (!settled && msg.method === 'core.ready') {
            settled = true;
            clearTimeout(timer);
            this.child = child;
            this.ready = true;
            this.info = { ...(msg.params || {}), runtime: rt.bundled ? 'bundled' : 'system' };
            this.lastError = null;
            this.log.info(`[core] siap: piluzero-core ${this.info.version} · Python ${this.info.python} · pid ${child.pid} · ${this.info.runtime}`);
            resolve(this.info);
            continue;
          }
          if (child === this.child) this._dispatch(msg);
        }
      });
      let errBuf = '';
      child.stderr.setEncoding('utf8');
      child.stderr.on('data', (chunk) => {
        errBuf += chunk;
        const lines = errBuf.split('\n');
        errBuf = lines.pop();
        for (const l of lines) if (l.trim()) this.log.info('[core] ' + l.slice(0, 2000));
      });
      child.on('error', (e) => {
        if (!settled) fail(e);
        else this.log.error('[core] error: ' + e.message);
      });
      child.on('exit', (code, signal) => {
        if (!settled) { fail(Object.assign(new Error(`core Python berhenti saat mulai (kode ${code}${signal ? ', ' + signal : ''})`), { exitCode: code })); return; }
        if (child !== this.child) return;
        this.child = null;
        this.ready = false;
        const why = `Core Python berhenti (kode ${code}${signal ? ', ' + signal : ''}).`;
        if (!this.stopping) { this.log.warn('[core] ' + why); this.lastError = why; }
        const pend = [...this.pending.values()];
        this.pending.clear();
        pend.forEach((p) => p.reject(coreError('CORE_EXITED', why)));
        this.onExit(why);
      });
      child.stdin.on('error', () => {}); // a core that died mid-write is reported by 'exit'
    });
  }

  _write(obj) {
    if (!this.child || !this.child.stdin.writable) return false;
    // Sent as UTF-8; JSON.stringify writes lone surrogates as \uXXXX escapes, which the core accepts.
    this.child.stdin.write(JSON.stringify(obj) + '\n');
    return true;
  }

  _dispatch(msg) {
    if (msg.method) {
      if (msg.id !== undefined && msg.id !== null) this.onRequest(msg.id, msg.method, msg.params || {});
      else this.onNotify(msg.method, msg.params || {});
      return;
    }
    const p = this.pending.get(msg.id);
    if (!p) return;
    this.pending.delete(msg.id);
    if (msg.error) p.reject(coreError(msg.error.code, msg.error.message, msg.error.data));
    else p.resolve(msg.result);
  }

  request(method, params) {
    return new Promise((resolve, reject) => {
      const id = 'h-' + (++this.seq);
      this.pending.set(id, { resolve, reject });
      if (!this._write({ jsonrpc: '2.0', id, method, params: params || {} })) {
        this.pending.delete(id);
        reject(coreError('CORE_UNAVAILABLE', 'Core Python tidak berjalan.'));
      }
    });
  }

  notify(method, params) { this._write({ jsonrpc: '2.0', method, params: params || {} }); }

  respond(id, result, error) {
    this._write(error ? { jsonrpc: '2.0', id, error } : { jsonrpc: '2.0', id, result: result === undefined ? null : result });
  }

  /** App quit: the core keeps no state of its own, so it is ended at once (an update can then replace its files). */
  stop() {
    this.stopping = true;
    const child = this.child;
    if (!child) return;
    try { this.notify('core.shutdown'); } catch (_) {}
    try { child.stdin.end(); } catch (_) {}
    try { child.kill(); } catch (_) {}
  }
}

function registerCore({ getWindow, log }) {
  const host = new CoreHost(log);
  const calls = new Map(); // callId -> { wc, cancelled }
  const toolReqs = new Map(); // core request id -> { callId, wc }
  const watched = new WeakSet();

  const send = (wc, ev) => { try { if (wc && !wc.isDestroyed()) wc.send('core:event', ev); } catch (_) {} };

  host.onNotify = (method, params) => {
    const c = params && calls.get(params.callId);
    if (c) send(c.wc, { callId: params.callId, kind: 'notify', method, params });
  };
  host.onRequest = (id, method, params) => {
    if (method !== 'tool.exec') { host.respond(id, null, { code: -32601, message: 'Metode host tidak dikenal: ' + method }); return; }
    const c = calls.get(params.callId);
    if (!c || !c.wc || c.wc.isDestroyed()) { host.respond(id, { error: 'Jendela PILUSZERO sudah ditutup — alat tidak dijalankan.' }); return; }
    toolReqs.set(id, { callId: params.callId, wc: c.wc });
    send(c.wc, { callId: params.callId, kind: 'tool', reqId: id, call: params.call });
  };
  host.onExit = () => { toolReqs.clear(); };

  // A reload / crash of the window: its running calls are cancelled and the tools it will never run are answered.
  function abandon(wc) {
    for (const [callId, c] of calls) {
      if (c.wc !== wc) continue;
      c.cancelled = true;
      c.wc = null;
      host.notify('cancel', { callId });
    }
    for (const [id, t] of toolReqs) {
      if (t.wc !== wc) continue;
      toolReqs.delete(id);
      host.respond(id, { error: 'Jendela PILUSZERO dimuat ulang — alat tidak dijalankan.' });
    }
  }
  function watch(wc) {
    if (watched.has(wc)) return;
    watched.add(wc);
    wc.on('render-process-gone', () => abandon(wc));
    wc.on('destroyed', () => abandon(wc));
    wc.on('did-start-navigation', (details, _url, isInPlace, isMainFrame) => {
      const d = details || {};
      const main = typeof d.isMainFrame === 'boolean' ? d.isMainFrame : isMainFrame;
      const same = typeof d.isSameDocument === 'boolean' ? d.isSameDocument : isInPlace;
      if (main && !same) abandon(wc);
    });
  }
  const fromStudio = (e) => { const w = getWindow(); return !!(w && !w.isDestroyed() && e.sender === w.webContents); };

  ipcMain.on('core:request', async (e, callId, method, params) => {
    if (!fromStudio(e)) return;
    const wc = e.sender;
    if (typeof callId !== 'string' || !callId || calls.has(callId)) return;
    if (!ALLOWED_METHODS.has(method)) { send(wc, { callId, kind: 'error', error: { code: -32601, message: 'Metode tidak diizinkan: ' + method } }); return; }
    watch(wc);
    const c = { wc, cancelled: false };
    calls.set(callId, c);
    try {
      await host.ensure();
      if (c.cancelled) throw coreError(-32001, 'Dibatalkan pengguna.', { name: 'AbortError' });
      const result = await host.request(method, { ...(params || {}), callId });
      send(c.wc, { callId, kind: 'result', result });
    } catch (err) {
      send(c.wc, { callId, kind: 'error', error: { code: err.code || 'CORE_ERROR', message: err.message, data: err.data } });
    } finally {
      calls.delete(callId);
    }
  });

  ipcMain.on('core:cancel', (e, callId) => {
    const c = calls.get(callId);
    if (!c || c.wc !== e.sender) return;
    c.cancelled = true;
    host.notify('cancel', { callId });
  });

  ipcMain.on('core:toolResult', (e, reqId, result) => {
    const t = toolReqs.get(reqId);
    if (!t || t.wc !== e.sender) return;
    toolReqs.delete(reqId);
    const r = result && typeof result === 'object' ? result : { error: 'Jawaban alat tidak valid.' };
    host.respond(reqId, { model: r.model, card: r.card, error: r.error });
  });

  ipcMain.handle('core:status', () => host.status());
  ipcMain.handle('core:ensure', async () => {
    try { await host.ensure(); } catch (_) {}
    return host.status();
  });

  // Warm start shortly after launch so the first message does not wait for Python.
  setTimeout(() => { host.ensure().catch(() => {}); }, 1500);
  app.on('before-quit', () => host.stop());
  app.on('will-quit', () => host.stop());
  process.on('exit', () => { try { if (host.child) host.child.kill(); } catch (_) {} });
  return host;
}

module.exports = { registerCore, CoreHost };
