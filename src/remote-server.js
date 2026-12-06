/**
 * LAN remote for PILUSZERO: a small HTTP server on this computer that a phone on the same Wi-Fi
 * opens by scanning the studio's QR code. Every request must carry the pairing token from the QR;
 * messages are handed to the studio window, run by the real agent (approval cards still appear on
 * the computer), and the agent's answer is returned to the phone.
 *
 * Off by default — the user switches it on in Providers & Deploy > Remote.
 */
const http = require('http');
const dgram = require('dgram');
const os = require('os');
const crypto = require('crypto');

const MAX_BODY = 64 * 1024;
const REPLY_TIMEOUT_MS = 10 * 60 * 1000;
const RATE_PER_MIN = 30;

// Adapters a phone can never reach: VM host-only networks, containers, VPN overlays. Windows often
// names them just "Ethernet 3", so the MAC vendor prefix is checked as well as the name.
const VIRTUAL_NAME = /vEthernet|VirtualBox|VMware|VMnet|WSL|Hyper-V|Loopback|Bluetooth|Tailscale|ZeroTier|docker|Npcap|TAP-|OpenVPN|WireGuard|Hamachi/i;
const VIRTUAL_MAC = /^(08:00:27|0a:00:27|00:15:5d|00:50:56|00:0c:29|00:05:69|00:1c:14|00:1c:42|02:42:|00:03:ff)/i;

// The local address of the default route (the adapter that really reaches the network). A UDP
// "connect" only selects a route; no packet is sent.
function routeAddress() {
  return new Promise((resolve) => {
    let done = false;
    const finish = (v) => { if (!done) { done = true; try { s.close(); } catch (_) {} resolve(v); } };
    const s = dgram.createSocket('udp4');
    s.on('error', () => finish(''));
    setTimeout(() => finish(''), 1000);
    try {
      s.connect(53, '8.8.8.8', (err) => { if (err) return finish(''); try { finish(s.address().address); } catch (_) { finish(''); } });
    } catch (_) { finish(''); }
  });
}

function lanAddresses(routeIp) {
  const out = [];
  const nets = os.networkInterfaces();
  for (const [name, list] of Object.entries(nets)) {
    for (const n of list || []) {
      if (n.family !== 'IPv4' && n.family !== 4) continue;
      if (n.internal || /^169\.254\./.test(n.address)) continue;
      const virtual = VIRTUAL_NAME.test(name) || VIRTUAL_MAC.test(n.mac || '');
      const priv = /^192\.168\./.test(n.address) ? 3 : /^10\./.test(n.address) ? 2 : /^172\.(1[6-9]|2\d|3[01])\./.test(n.address) ? 1 : 0;
      const wifi = /Wi-?Fi|WLAN|Wireless/i.test(name) ? 1 : 0;
      const route = routeIp && n.address === routeIp ? 20 : 0;
      out.push({ name, address: n.address, score: route + priv * 2 + wifi - (virtual ? 10 : 0) });
    }
  }
  return out.sort((a, b) => b.score - a.score);
}

const safeEqual = (a, b) => {
  const x = Buffer.from(String(a || ''));
  const y = Buffer.from(String(b || ''));
  return x.length === y.length && x.length > 0 && crypto.timingSafeEqual(x, y);
};

const PAGE = `<!doctype html>
<html lang="id"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<title>PILUSZERO Remote</title>
<style>
:root{--paper:#FAF5EC;--surface:#F3EADB;--ink:#1B130C;--muted:#6B5B4B;--rust:#B04125;--line:#C4B296}
*{box-sizing:border-box}html,body{margin:0;height:100%;background:var(--paper);color:var(--ink);font:15px/1.5 system-ui,-apple-system,Segoe UI,sans-serif}
body{display:flex;flex-direction:column}
header{padding:12px 16px;border-bottom:1px solid var(--line);background:var(--surface)}
header b{font:600 18px Georgia,serif;letter-spacing:.02em}header small{display:block;font:11px ui-monospace,Consolas,monospace;color:var(--muted);text-transform:uppercase;letter-spacing:.12em}
#log{flex:1;overflow-y:auto;padding:14px 16px;display:flex;flex-direction:column;gap:10px}
.m{max-width:92%;padding:9px 12px;border:1px solid var(--line);white-space:pre-wrap;overflow-wrap:anywhere}
.u{align-self:flex-end;background:var(--ink);color:var(--paper);border-color:var(--ink)}.a{align-self:flex-start;background:#fff}
.e{align-self:center;color:var(--rust);border-color:var(--rust);font-size:13px}
form{display:flex;gap:8px;padding:10px 12px calc(10px + env(safe-area-inset-bottom));border-top:1px solid var(--line);background:var(--surface)}
textarea{flex:1;min-height:44px;max-height:140px;resize:none;padding:10px;border:1px solid var(--ink);background:var(--paper);font:inherit;color:inherit}
button{padding:0 16px;border:1px solid var(--ink);background:var(--rust);color:#fff;font:600 13px ui-monospace,Consolas,monospace;text-transform:uppercase;letter-spacing:.08em}
button:disabled{opacity:.5}
</style></head><body>
<header><b>PILUSZERO</b><small id="st">Menghubungkan...</small></header>
<div id="log"></div>
<form id="f"><textarea id="t" placeholder="Tulis perintah untuk Sang Penjaga..." rows="1"></textarea><button id="b">Kirim</button></form>
<script>
(function(){
  var q=new URLSearchParams(location.search);var tok=q.get('pair')||sessionStorage.getItem('pzPair')||'';
  if(q.get('pair')){sessionStorage.setItem('pzPair',tok);history.replaceState(null,'',location.pathname);}
  var log=document.getElementById('log'),st=document.getElementById('st'),t=document.getElementById('t'),b=document.getElementById('b');
  function add(cls,txt){var d=document.createElement('div');d.className='m '+cls;d.textContent=txt;log.appendChild(d);log.scrollTop=log.scrollHeight;return d;}
  function api(path,body){return fetch(path,{method:body?'POST':'GET',headers:{'Content-Type':'application/json','X-PZ-Token':tok},body:body?JSON.stringify(body):undefined}).then(function(r){return r.json().then(function(j){if(!r.ok)throw new Error(j.error||('HTTP '+r.status));return j;});});}
  api('/api/status').then(function(s){st.textContent='Terhubung ke '+s.host+' - '+(s.model||'model belum dipilih');}).catch(function(e){st.textContent='Tidak terhubung: '+e.message;});
  document.getElementById('f').addEventListener('submit',function(ev){ev.preventDefault();var txt=t.value.trim();if(!txt)return;t.value='';add('u',txt);b.disabled=true;var w=add('a','Sang Penjaga sedang bekerja di komputer...');
    api('/api/chat',{text:txt}).then(function(r){w.textContent=r.reply||'(jawaban kosong)';}).catch(function(e){w.className='m e';w.textContent='Gagal: '+e.message;}).then(function(){b.disabled=false;t.focus();});});
  t.addEventListener('keydown',function(e){if(e.key==='Enter'&&!e.shiftKey){e.preventDefault();document.getElementById('f').requestSubmit();}});
})();
</script></body></html>`;

function createRemoteServer({ getWindow, ipcMain }) {
  let server = null;
  let token = '';
  let port = 0;
  let seq = 0;
  let busy = false;
  const pending = new Map();
  const hits = [];
  let statusInfo = () => ({});

  ipcMain.on('remote:reply', (event, id, reply) => {
    const win = getWindow();
    if (!win || win.isDestroyed() || event.sender !== win.webContents) return;
    const p = pending.get(Number(id));
    if (!p) return;
    pending.delete(Number(id));
    p(String(reply == null ? '' : reply).slice(0, 60000));
  });
  ipcMain.on('remote:info', (event, info) => {
    const win = getWindow();
    if (!win || win.isDestroyed() || event.sender !== win.webContents) return;
    const i = info && typeof info === 'object' ? { model: String(info.model || '').slice(0, 120), provider: String(info.provider || '').slice(0, 40) } : {};
    statusInfo = () => i;
  });

  const send = (res, code, obj, type) => {
    res.writeHead(code, { 'Content-Type': type || 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer' });
    res.end(type ? obj : JSON.stringify(obj));
  };

  function handler(req, res) {
    const url = new URL(req.url, 'http://x');
    if (req.method === 'GET' && (url.pathname === '/' || url.pathname === '/index.html')) {
      return send(res, 200, PAGE, 'text/html; charset=utf-8');
    }
    if (!url.pathname.startsWith('/api/')) return send(res, 404, { error: 'tidak ditemukan' });
    if (!safeEqual(req.headers['x-pz-token'], token)) return send(res, 401, { error: 'Token pairing salah atau sudah di-reset. Scan ulang QR di komputer.' });
    if (req.method === 'GET' && url.pathname === '/api/status') {
      return send(res, 200, { ok: true, host: os.hostname(), ...statusInfo() });
    }
    if (req.method === 'POST' && url.pathname === '/api/chat') {
      const now = Date.now();
      while (hits.length && now - hits[0] > 60000) hits.shift();
      if (hits.length >= RATE_PER_MIN) return send(res, 429, { error: 'Terlalu banyak perintah, tunggu sebentar.' });
      if (busy) return send(res, 429, { error: 'Agen masih mengerjakan perintah sebelumnya.' });
      let body = '';
      let size = 0;
      req.on('data', (c) => { size += c.length; if (size <= MAX_BODY) body += c; });
      req.on('end', async () => {
        if (size > MAX_BODY) return send(res, 413, { error: 'Pesan terlalu panjang.' });
        let text = '';
        try { text = String(JSON.parse(body || '{}').text || '').trim(); } catch (_) { text = ''; }
        if (!text) return send(res, 400, { error: 'Pesan kosong.' });
        const win = getWindow();
        if (!win || win.isDestroyed()) return send(res, 503, { error: 'Jendela PILUSZERO tertutup.' });
        hits.push(now);
        busy = true;
        const id = ++seq;
        try {
          const reply = await new Promise((resolve, reject) => {
            const timer = setTimeout(() => { pending.delete(id); reject(new Error('Agen tidak menjawab dalam 10 menit.')); }, REPLY_TIMEOUT_MS);
            pending.set(id, (r) => { clearTimeout(timer); resolve(r); });
            win.webContents.send('remote:command', { id, text, from: req.socket.remoteAddress || '' });
            try { if (!win.isFocused()) win.flashFrame(true); } catch (_) {}
          });
          send(res, 200, { ok: true, reply });
        } catch (e) {
          send(res, 504, { error: e.message });
        } finally {
          busy = false;
        }
      });
      return undefined;
    }
    return send(res, 404, { error: 'tidak ditemukan' });
  }

  async function info() {
    const ips = lanAddresses(await routeAddress());
    // Only offer an address a phone can reach: never a VM / VPN adapter.
    const best = ips.find((x) => x.score > 0);
    return { running: !!server, port, ips: ips.map((x) => ({ name: x.name, address: x.address })), ip: best ? best.address : '' };
  }

  async function start(opts) {
    const o = opts || {};
    const tk = String(o.token || '');
    if (tk.length < 16) throw new Error('Token pairing terlalu pendek; klik Reset Token.');
    token = tk;
    if (server) return info();
    const first = Number(o.port) || 3099;
    for (let p = first; p < first + 10; p++) {
      const srv = http.createServer(handler);
      const ok = await new Promise((resolve) => {
        srv.once('error', () => resolve(false));
        srv.listen(p, '0.0.0.0', () => resolve(true));
      });
      if (ok) { server = srv; port = p; break; }
    }
    if (!server) throw new Error(`Port ${first}-${first + 9} sedang dipakai aplikasi lain.`);
    return info();
  }

  function stop() {
    if (server) { try { server.close(); } catch (_) {} }
    server = null;
    port = 0;
    for (const [id, p] of pending) { pending.delete(id); p('Server remote dimatikan di komputer.'); }
    return info();
  }

  function setToken(t) { if (String(t || '').length >= 16) token = String(t); return info(); }

  return { start, stop, info, setToken };
}

module.exports = { createRemoteServer, lanAddresses, routeAddress };
