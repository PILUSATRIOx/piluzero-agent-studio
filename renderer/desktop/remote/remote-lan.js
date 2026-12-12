/**
 * LAN remote — connects the studio's "QR Code & Direct Chat Link" card to the real LAN server that runs in
 * the main process (src/remote-server.js).
 *
 *  - "Aktifkan Server LAN" starts an HTTP server on this computer (port 3099-3108); the QR / link point to
 *    http://<LAN IP>:<port>/?pair=<token>. No server running = no link and no QR (nothing fake to scan).
 *  - Every phone request carries the 96-bit pairing token; "Reset Token" invalidates paired phones at once.
 *  - A phone message is run by the real agent through handleIncomingRemoteCommand (approval cards still
 *    appear on this computer) and the agent's final answer is sent back to the phone.
 */
(function () {
  'use strict';
  const D = window.piluzeroDesktop;
  if (!D || !D.remote || typeof state === 'undefined' || !state.remote) return;

  const lan = { running: false, port: 0, ip: '', ips: [], error: '', busy: false };
  const newToken = () => 'PZ-' + Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => b.toString(16).padStart(2, '0')).join('').toUpperCase();
  const cleanErr = (e) => String((e && e.message) || e || '').replace(/^Error invoking remote method '[^']+':\s*(Error:\s*)?/, '');
  const save = () => { try { safeSave(state); } catch (_) {} };
  const log = (text, status) => { try { pushRemoteLog('LAN', text, status); } catch (_) {} };
  const toast = (t) => { try { showToast(t); } catch (_) {} };

  // Old web builds used a 6-character token ("PZ-AB12CD") and a placeholder LAN address.
  function migrate() {
    let dirty = false;
    if (String(state.remote.pairToken || '').length < 16) { state.remote.pairToken = newToken(); dirty = true; }
    if (/192\.168\.1\.10:3099/.test(state.remote.baseUrl || '')) { state.remote.baseUrl = ''; dirty = true; }
    if (dirty) save();
  }

  function apply(info) {
    if (!info) return;
    lan.running = !!info.running;
    lan.port = info.port || 0;
    lan.ip = info.ip || '';
    lan.ips = Array.isArray(info.ips) ? info.ips : [];
  }

  function directUrl() {
    if (!lan.running) return '';
    const tok = encodeURIComponent(state.remote.pairToken);
    const base = String(state.remote.baseUrl || '').trim();
    // A tunnel (e.g. HTTPS forwarding to the LAN port) when the user set one; otherwise the LAN address.
    if (/^https?:\/\/[^\s]+$/i.test(base)) return base + (base.includes('?') ? '&' : '?') + 'pair=' + tok;
    return lan.ip ? `http://${lan.ip}:${lan.port}/?pair=${tok}` : '';
  }

  function sendInfo() {
    try {
      const c = state.config || {};
      const preset = (typeof PROVIDER_PRESETS !== 'undefined' && PROVIDER_PRESETS[c.provider]) || null;
      D.remote.info({ model: c.activeModel || '', provider: (preset && preset.name) || c.provider || '' });
    } catch (_) {}
  }

  function renderLanStatus() {
    const btn = document.getElementById('qr-lan-toggle-btn');
    const st = document.getElementById('qr-lan-status');
    if (btn) {
      btn.textContent = lan.busy ? 'Memproses...' : lan.running ? 'Matikan Server LAN' : 'Aktifkan Server LAN';
      btn.disabled = lan.busy;
    }
    if (st) {
      let txt = 'Server LAN mati';
      if (lan.running) txt = lan.ip ? `Server LAN aktif · ${lan.ip}:${lan.port}` : `Server aktif di port ${lan.port} · tidak ada jaringan Wi-Fi/LAN`;
      else if (lan.error) txt = 'Server LAN gagal: ' + lan.error;
      st.textContent = txt;
      st.classList.toggle('text-[#166534]', lan.running && !!lan.ip);
      st.classList.toggle('text-rust', !lan.running && !!lan.error);
      st.classList.toggle('text-inkMuted', !(lan.running && lan.ip) && !(!lan.running && lan.error));
    }
  }

  window.getRemoteDirectUrl = directUrl;

  window.renderRemoteQR = function renderRemoteQR() {
    renderLanStatus();
    const box = document.getElementById('remote-qr-box');
    const urlEl = document.getElementById('remote-direct-url');
    if (!box || !urlEl) return;
    const url = directUrl();
    const note = (t) => `<div class="px-3 text-center font-mono text-[10px] uppercase tracking-widest text-inkMuted leading-relaxed">${t}</div>`;
    if (!url) {
      urlEl.textContent = lan.running
        ? 'Komputer ini tidak terhubung ke Wi-Fi/LAN, jadi HP tidak bisa menjangkaunya. Sambungkan ke Wi-Fi lalu klik Matikan dan Aktifkan lagi.'
        : 'Belum ada link: klik "Aktifkan Server LAN" untuk membuat link dan QR pairing.';
      box.innerHTML = note(lan.running ? 'Tidak ada<br>jaringan LAN' : 'QR muncul setelah<br>server LAN aktif');
      return;
    }
    urlEl.textContent = url;
    if (typeof qrcode === 'undefined') { box.innerHTML = note('Pustaka QR<br>tidak termuat'); return; }
    const qr = qrcode(0, 'M');
    qr.addData(url);
    qr.make();
    const count = qr.getModuleCount();
    const cell = 148 / count;
    let rects = '';
    for (let r = 0; r < count; r++) {
      for (let c = 0; c < count; c++) {
        if (qr.isDark(r, c)) rects += `<rect x="${(c * cell).toFixed(2)}" y="${(r * cell).toFixed(2)}" width="${(cell + 0.15).toFixed(2)}" height="${(cell + 0.15).toFixed(2)}" fill="#1B130C"/>`;
      }
    }
    box.innerHTML = `<svg id="remote-qr-svg" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 148 148" width="148" height="148" role="img" aria-label="QR Code Remote Chat PILUSZERO"><rect width="148" height="148" fill="#FAF5EC"/>${rects}</svg>`;
  };

  async function start(silent) {
    migrate();
    lan.busy = true;
    lan.error = '';
    renderLanStatus();
    try {
      apply(await D.remote.start({ token: state.remote.pairToken }));
      state.remote.lanOn = true;
      save();
      sendInfo();
      if (!silent) {
        log(lan.ip ? `Server LAN aktif di ${lan.ip}:${lan.port}` : `Server aktif di port ${lan.port}, tapi tidak ada jaringan LAN`, lan.ip ? 'OK' : 'ERR');
        toast(lan.ip ? 'Server LAN aktif. Scan QR dari HP di Wi-Fi yang sama.' : 'Server aktif, tapi komputer ini belum terhubung ke Wi-Fi/LAN.');
      }
    } catch (e) {
      lan.error = cleanErr(e);
      log('Gagal mengaktifkan server LAN: ' + lan.error, 'ERR');
      if (!silent) toast('Server LAN gagal: ' + lan.error);
    } finally {
      lan.busy = false;
      window.renderRemoteQR();
    }
    return { ...lan };
  }

  async function stop() {
    lan.busy = true;
    renderLanStatus();
    try {
      apply(await D.remote.stop());
      state.remote.lanOn = false;
      save();
      log('Server LAN dimatikan; link dan QR tidak berlaku lagi', 'OK');
      toast('Server LAN dimatikan');
    } catch (e) {
      lan.error = cleanErr(e);
    } finally {
      lan.busy = false;
      window.renderRemoteQR();
    }
    return { ...lan };
  }

  function tokenChanged() {
    if (lan.running) D.remote.setToken(state.remote.pairToken).then(apply).catch(() => {});
    window.renderRemoteQR();
  }

  // ---------------------------------------------------------------- phone -> agent -> phone
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const streaming = () => typeof isStreaming !== 'undefined' && isStreaming;
  async function waitIdle(maxMs) {
    const t0 = Date.now();
    while (streaming() && Date.now() - t0 < maxMs) await sleep(250);
    return !streaming();
  }
  const shortIp = (a) => String(a || '').replace(/^::ffff:/, '');

  async function runRemote(p) {
    const id = p && p.id;
    const text = String((p && p.text) || '').slice(0, 20000);
    let reply = '';
    try {
      if (!(await waitIdle(5 * 60 * 1000))) throw new Error('Agen di komputer masih mengerjakan tugas lain. Coba lagi sebentar lagi.');
      const thread = getActiveThread();
      const before = thread.messages.length;
      reply = await handleIncomingRemoteCommand(text, 'LAN ' + shortIp(p && p.from));
      await waitIdle(9 * 60 * 1000);
      // sendPrompt may resolve before the agent loop has written its final answer: read the finished message.
      if (thread.messages.length > before) {
        const last = thread.messages[thread.messages.length - 1];
        if (last && last.role === 'assistant' && last.content) reply = last.content;
      }
    } catch (e) {
      reply = 'Gagal menjalankan perintah: ' + cleanErr(e);
    }
    D.remote.reply(id, String(reply || '(jawaban kosong)'));
  }

  let chain = Promise.resolve();
  D.remote.onCommand((p) => { chain = chain.then(() => runRemote(p)).catch(() => {}); });

  // Keep the phone's header ("Terhubung ke ... - model") in sync with the model picker.
  const origPicker = window.renderModelPicker;
  if (typeof origPicker === 'function') {
    window.renderModelPicker = function () {
      const r = origPicker.apply(this, arguments);
      if (lan.running) sendInfo();
      return r;
    };
  }

  // Buttons: toggle, and no copying / downloading an empty link.
  document.addEventListener('click', (e) => {
    const t = e.target && e.target.closest ? e.target : null;
    if (!t) return;
    if (t.closest('#qr-lan-toggle-btn')) {
      e.preventDefault();
      if (!lan.busy) (lan.running ? stop() : start(false));
      return;
    }
    if (t.closest('#qr-copy-link-btn, #qr-download-btn') && !directUrl()) {
      e.preventDefault();
      e.stopPropagation();
      toast('Aktifkan Server LAN dulu agar link dan QR pairing tersedia.');
    }
  }, true);

  window.pzRemote = { start: () => start(false), stop, tokenChanged, url: directUrl, status: () => ({ ...lan }), newToken };

  migrate();
  D.remote.status().then((info) => {
    apply(info);
    if (!lan.running && state.remote.lanOn) return start(true);
    window.renderRemoteQR();
    return null;
  }).catch(() => window.renderRemoteQR());
})();
