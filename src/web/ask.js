/**
 * One model request without streaming, sent by the main process. Chromium keeps at most 6 connections to one host: when
 * six speech models hang, a seventh request (and the chat itself) waits behind them although its model answers in 3
 * seconds (measured with a real 9Router). Node has no such limit.
 */
'use strict';
const MAX_ANSWER = 2 * 1024 * 1024;

function register({ ipcMain, trusted }) {
  const running = new Map(); // request id -> AbortController
  ipcMain.handle('net:ask', async (event, id, url, headers, body) => {
    if (!trusted(event)) throw new Error('Akses bridge ditolak.');
    const u = new URL(String(url));
    if (!/^https?:$/.test(u.protocol) || !/\/chat\/completions\/?$/.test(u.pathname)) throw new Error('Alamat model tidak valid.');
    const c = new AbortController();
    running.set(id, c);
    try {
      const res = await fetch(u, { method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' }, body: String(body), signal: c.signal });
      const text = await res.text();
      return { status: res.status, text: text.slice(0, MAX_ANSWER) };
    } catch (e) {
      if (c.signal.aborted) return { aborted: true };
      return { error: String((e.cause && e.cause.message) || e.message) };
    } finally { running.delete(id); }
  });
  ipcMain.on('net:askCancel', (event, id) => { const c = trusted(event) && running.get(id); if (c) c.abort(); });
}
module.exports = { register };
