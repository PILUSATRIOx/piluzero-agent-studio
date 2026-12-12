/**
 * Real voice dictation for the desktop app.
 *
 * Chromium's Web Speech recognition needs Google's private speech service, which Electron does not have:
 * in the desktop app it always fails. Instead PILUSZERO records the microphone itself and sends the audio
 * to the AI server the user really connected:
 *   1. a speech-to-text model on the provider's OpenAI-compatible /audio/transcriptions route
 *      (Whisper on 9Router, LM Studio, OpenAI, Groq ...), else
 *   2. a chat model that accepts audio input (input_audio, e.g. Gemini combos on 9Router).
 * If neither exists the user is told so — no made-up transcript.
 *
 * A server may announce speech models it cannot run, or route a combo to a model that hangs (9Router does both): asking
 * them one by one took 168 seconds. So a refused model is skipped for a day, the audio model that worked last time goes
 * first, and while nobody answers the next one starts as well; the first real transcript wins. A text model that says
 * "no audio was provided" is not a transcript (transcriptOf).
 *
 * Used by the composer mic (#voice-input-btn) and the Voice Studio "Mulai Bicara" button.
 */
(function () {
  'use strict';
  if (typeof state === 'undefined') return;

  const MAX_SECONDS = 90;
  const SAMPLE_RATE = 16000;
  const STT_RE = /whisper|transcri|(^|[/_-])stt([/_-]|$)|speech-to-text/i;
  const toast = (t, kind) => { try { showToast(t, kind); } catch (_) {} };
  const mood = (m) => { try { setAgentMood(m); } catch (_) {} };
  const streaming = () => typeof isStreaming !== 'undefined' && isStreaming;

  let rec = null; // { stream, recorder, chunks, ctx, analyser, started, target, timer }
  let busy = false;
  let running = null; // AbortController of the transcription in progress

  // ------------------------------------------------------------------ provider + models
  function provider() {
    const c = state.config || {};
    const preset = (typeof PROVIDER_PRESETS !== 'undefined' && PROVIDER_PRESETS[c.provider]) || {};
    const chat = typeof normalizeChatUrl === 'function' ? normalizeChatUrl(c.endpointUrl) : String(c.endpointUrl || '');
    const base = chat.replace(/\/chat\/completions\/?$/i, '');
    return { id: c.provider, name: preset.name || c.provider, protocol: preset.protocol || 'openai', base, chat, key: String(c.apiKey || '').startsWith('pzenc:') ? '' : String(c.apiKey || ''), active: c.activeModel || '' };
  }
  const authHeaders = (p) => (p.key ? { Authorization: 'Bearer ' + p.key } : {});

  // Every model the connected server announced (the picker only keeps a short list).
  function serverModels(pid) {
    const out = new Map();
    const res = (window.pzAI && window.pzAI.status && window.pzAI.status.results) || [];
    res.filter((r) => r.id === pid).forEach((r) => (r.models || []).forEach((m) => { if (m && m.id) out.set(m.id, m); }));
    (state.models || []).filter((m) => !m.pzProvider || m.pzProvider === pid).forEach((m) => { if (!out.has(m.id)) out.set(m.id, { id: m.id, audio: !!m.voice, owner: m.owner }); });
    return [...out.values()];
  }
  function sttModels(pid) {
    const ids = serverModels(pid).map((m) => m.id).filter((id) => STT_RE.test(id));
    const score = (id) => (/large-v3-turbo/i.test(id) ? 0 : /large-v3/i.test(id) ? 1 : /whisper-1$/i.test(id) ? 2 : 3);
    return ids.sort((a, b) => score(a) - score(b));
  }
  function audioChatModels(p) {
    const ms = serverModels(p.id).filter((m) => m.audio && !STT_RE.test(m.id));
    const ids = ms.map((m) => m.id);
    const order = ['best-fast', 'low-latency', 'best-reasoning'];
    ids.sort((a, b) => ((order.indexOf(a) + 1 || 99) - (order.indexOf(b) + 1 || 99)));
    if (ids.includes(p.active)) return [p.active, ...ids.filter((x) => x !== p.active)];
    return ids;
  }

  // ------------------------------------------------------------------ audio helpers
  function encodeWav(samples, rate) {
    const buf = new ArrayBuffer(44 + samples.length * 2);
    const v = new DataView(buf);
    const str = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
    str(0, 'RIFF'); v.setUint32(4, 36 + samples.length * 2, true); str(8, 'WAVE');
    str(12, 'fmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
    v.setUint32(24, rate, true); v.setUint32(28, rate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
    str(36, 'data'); v.setUint32(40, samples.length * 2, true);
    for (let i = 0; i < samples.length; i++) {
      const s = Math.max(-1, Math.min(1, samples[i]));
      v.setInt16(44 + i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true);
    }
    return new Blob([buf], { type: 'audio/wav' });
  }

  // Any recorded / given audio -> 16 kHz mono WAV + loudness, the format every STT route accepts.
  async function toWav(blob) {
    const raw = await blob.arrayBuffer();
    const AC = window.AudioContext || window.webkitAudioContext;
    const ctx = new AC();
    let decoded;
    try { decoded = await ctx.decodeAudioData(raw.slice(0)); } finally { try { ctx.close(); } catch (_) {} }
    const frames = Math.max(1, Math.ceil(decoded.duration * SAMPLE_RATE));
    const off = new OfflineAudioContext(1, frames, SAMPLE_RATE);
    const src = off.createBufferSource();
    src.buffer = decoded;
    src.connect(off.destination);
    src.start();
    const mono = (await off.startRendering()).getChannelData(0);
    let sum = 0;
    let peak = 0;
    for (let i = 0; i < mono.length; i++) { const a = Math.abs(mono[i]); sum += mono[i] * mono[i]; if (a > peak) peak = a; }
    return { wav: encodeWav(mono, SAMPLE_RATE), seconds: decoded.duration, rms: Math.sqrt(sum / mono.length), peak };
  }

  const b64 = (blob) => new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).split(',')[1] || '');
    r.onerror = () => reject(r.error);
    r.readAsDataURL(blob);
  });

  async function readError(res) {
    let t = '';
    try { t = await res.text(); } catch (_) {}
    let msg = t;
    try { const j = JSON.parse(t); msg = (j.error && (j.error.message || j.error)) || j.message || t; } catch (_) {}
    return `HTTP ${res.status}${msg ? ': ' + String(msg).slice(0, 160) : ''}`;
  }
  const refuse = async (res) => Object.assign(new Error(await readError(res)), { status: res.status });

  async function viaWhisper(p, model, wav, signal) {
    const fd = new FormData();
    fd.append('file', wav, 'dikte.wav');
    fd.append('model', model);
    fd.append('response_format', 'json');
    const res = await fetch(p.base + '/audio/transcriptions', { method: 'POST', headers: authHeaders(p), body: fd, signal });
    if (!res.ok) throw await refuse(res);
    const ct = res.headers.get('content-type') || '';
    const text = /json/.test(ct) ? ((await res.json()).text || '') : await res.text();
    return String(text).trim();
  }

  const NO_AUDIO_RE = /\[audio omitted|no audio support|PZ_NO_AUDIO/i;
  // "I can't transcribe the recording because no audio was provided." (a real combo member, with status 200)
  const CANNOT_RE = /\b(?:can(?:'|’)?t|cannot|unable|not able|no|not provided|wasn(?:'|’)t|didn(?:'|’)t|don(?:'|’)t|tidak|belum|tak)\b/i;
  const ABOUT_AUDIO_RE = /\b(?:audio|recording|transcri\w+|listen|hear|help with|assist|rekaman|transkrip\w*|mendengar\w*|membantu|memproses)\b/i;
  function transcriptOf(text, seconds) {
    const notHeard = () => Object.assign(new Error('model ini tidak menerima audio, rekaman tidak sampai ke model (' + text.slice(0, 120) + ')'), { noAudio: true });
    if (NO_AUDIO_RE.test(text)) throw notHeard();
    if (/PZ_NO_SPEECH/.test(text)) return '';
    const m = /^[\s*_]*(?:TRANSKRIP|TRANSCRIPT(?:ION)?)[\s*_]*:[\s*_]*([\s\S]*)$/i.exec(text);
    const said = (m ? m[1] : text).replace(/^["'“]+|["'”]+$/g, '').trim();
    if ((!m || /^[([]/.test(said)) && CANNOT_RE.test(said) && ABOUT_AUDIO_RE.test(said)) throw notHeard();
    if (said.length > seconds * 40 + 80) throw new Error('jawabannya bukan transkrip (' + said.slice(0, 80) + '…)'); // nobody speaks that fast
    return said;
  }
  // Through the main process: ten models may be asked at once, and Chromium would let only six of them through.
  let askId = 0;
  async function ask(p, body, signal) {
    const D = window.piluzeroDesktop;
    const id = ++askId;
    const stop = () => D.askModelCancel(id);
    signal.addEventListener('abort', stop);
    try {
      const r = await D.askModel(id, p.chat, authHeaders(p), JSON.stringify(body));
      if (r.aborted || signal.aborted) throw new DOMException('dibatalkan', 'AbortError');
      if (r.error) throw new Error(r.error);
      return new Response(r.text, { status: r.status });
    } finally { signal.removeEventListener('abort', stop); }
  }
  async function viaAudioChat(p, model, wav, signal, seconds) {
    const data = await b64(wav);
    const body = {
      model,
      stream: false,
      max_tokens: 1024,
      messages: [{
        role: 'user',
        content: [
          { type: 'text', text: 'Tuliskan transkrip kata demi kata dari rekaman suara ini, dalam bahasa yang diucapkan. Format jawaban, satu baris: TRANSKRIP: <kata-kata yang terdengar>. Tanpa komentar. Bila kamu tidak menerima rekaman audio atau tidak bisa mendengarnya, balas persis: PZ_NO_AUDIO. Bila rekamannya ada tetapi tidak ada ucapan yang jelas, balas persis: PZ_NO_SPEECH' },
          { type: 'input_audio', input_audio: { data, format: 'wav' } }
        ]
      }]
    };
    const res = await ask(p, body, signal);
    if (!res.ok) throw await refuse(res);
    const j = await res.json();
    const m = (j.choices && j.choices[0] && j.choices[0].message) || {};
    const text = (typeof m.content === 'string' ? m.content : Array.isArray(m.content) ? m.content.map((x) => x.text || '').join('') : '').trim();
    // The server dropped the recording before it reached the model (seen in the v1.1.4 release run: 9Router's
    // best-fast combo routed to a text-only model answered "PZ_NO_SPEECH[audio omitted: model has no audio
    // support]"). That is not silence: the next model is tried, and the user is told the real reason.
    return transcriptOf(text, seconds);
  }

  // ------------------------------------------------------------------ which model, in which order
  const HEDGE_MS = [5000, 1500]; // how long one model may be silent before the second starts, then between the next ones
  const MAX_STT = 4;
  const MAX_AUDIO = 14;
  const LIMIT_MS = 90000;
  const REFUSED_MS = 24 * 3600 * 1000;
  const HOUR_MS = 3600 * 1000;
  const memory = (p) => { const all = state.voiceRoutes = state.voiceRoutes || {}; return (all[p.base] = all[p.base] || { good: '', refused: {} }); };
  function routes(p) {
    const mem = memory(p);
    const open = (ids) => ids.filter((id) => !(Date.now() < (mem.refused[id] || 0)));
    const stt = sttModels(p.id);
    const audio = audioChatModels(p);
    if (audio.includes(mem.good)) audio.unshift(...audio.splice(audio.indexOf(mem.good), 1));
    const list = (s, a) => [...s.slice(0, MAX_STT).map((model) => ({ model, route: 'audio/transcriptions' })), ...a.slice(0, MAX_AUDIO).map((model) => ({ model, route: 'input_audio' }))];
    const found = list(open(stt), open(audio));
    return found.length ? found : list(stt, audio); // everything was refused before: ask again
  }
  // 9Router reports what the model behind it said inside a 503: "[provider/model] [404]: …".
  const refusal = (e) => [400, 402, 404, 405, 415, 422, 501].includes(e.status) || /\]\s*\[(?:400|401|402|403|404)\]/.test(e.message);
  /** Starts run(route) for the first route; the next one follows as soon as it fails, or beside it after HEDGE_MS. */
  function firstTranscript(list, run, onRefused, outer) {
    return new Promise((resolve, reject) => {
      const errors = [];
      const live = new Set();
      let next = 0;
      let waited = 0;
      let timer = null;
      let over = false;
      const end = (fn, v) => { if (over) return; over = true; clearTimeout(timer); live.forEach((c) => c.abort()); fn(v); };
      const start = () => {
        clearTimeout(timer);
        if (over || next >= list.length) return;
        const r = list[next++];
        const c = new AbortController();
        live.add(c);
        const limit = setTimeout(() => c.abort(), LIMIT_MS);
        run(r, c.signal).then((text) => end(resolve, { ...r, text }), (e) => {
          if (over) return;
          errors.push(`${r.model}: ${e.name === 'AbortError' ? `tidak menjawab dalam ${LIMIT_MS / 1000} detik` : e.message}`);
          if (refusal(e)) onRefused(r.model, REFUSED_MS);
          else if (e.noAudio) onRefused(r.model, HOUR_MS); // a combo may reach another model next time
        }).then(() => {
          clearTimeout(limit);
          live.delete(c);
          if (next < list.length) start();
          else if (!live.size) end(reject, Object.assign(new Error('Transkripsi gagal di server: ' + errors.join(' | ')), { code: 'server' }));
        });
        timer = setTimeout(() => { waited++; start(); }, HEDGE_MS[waited ? 1 : 0]);
      };
      outer.addEventListener('abort', () => end(reject, Object.assign(new Error('Dikte dibatalkan.'), { code: 'cancelled' })));
      start();
    });
  }

  /** Transcribe an audio Blob with the connected server. Returns { text, model, route, seconds }. */
  async function transcribe(blob) {
    const p = provider();
    if (!window.pzAI || !window.pzAI.httpReady()) throw Object.assign(new Error('Belum ada server AI yang terhubung. Dikte suara memakai model Whisper atau model audio dari server itu (mis. 9Router).'), { code: 'not-connected' });
    if (p.protocol === 'anthropic') throw Object.assign(new Error(`${p.name} tidak menyediakan transkripsi suara. Hubungkan 9Router / OpenAI-compatible yang punya model Whisper atau model audio.`), { code: 'no-model' });
    const a = await toWav(blob);
    if (a.seconds < 0.3 || a.peak < 0.01) throw Object.assign(new Error('Tidak ada suara yang terekam. Cek mikrofon yang dipilih di Windows (Settings > System > Sound > Input).'), { code: 'silent' });
    const list = routes(p);
    if (!list.length) throw Object.assign(new Error(`${p.name} tidak punya model transkripsi (Whisper) maupun model yang menerima audio. Tambahkan model Whisper di server itu atau pilih provider yang punya.`), { code: 'no-model' });
    const mem = memory(p);
    running = new AbortController();
    try {
      const r = await firstTranscript(list, (x, signal) => (x.route === 'input_audio' ? viaAudioChat : viaWhisper)(p, x.model, a.wav, signal, a.seconds), (id, ms) => { mem.refused[id] = Date.now() + ms; }, running.signal);
      if (r.route === 'input_audio') mem.good = r.model;
      delete mem.refused[r.model];
      return { ...r, seconds: a.seconds };
    } finally { running = null; safeSave(state); }
  }

  // ------------------------------------------------------------------ recording
  function micError(e) {
    const n = (e && e.name) || '';
    if (n === 'NotAllowedError' || n === 'SecurityError') return 'Akses mikrofon ditolak. Buka Windows Settings > Privacy & security > Microphone, lalu izinkan aplikasi desktop memakai mikrofon.';
    if (n === 'NotFoundError' || n === 'OverconstrainedError') return 'Tidak ada mikrofon yang terdeteksi di komputer ini.';
    if (n === 'NotReadableError') return 'Mikrofon sedang dipakai aplikasi lain atau tidak bisa dibuka.';
    return 'Mikrofon tidak bisa dipakai: ' + ((e && e.message) || n || 'galat tidak dikenal');
  }

  async function startRecording(target) {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true } });
    const mime = ['audio/webm;codecs=opus', 'audio/webm', 'audio/ogg;codecs=opus'].find((t) => window.MediaRecorder && MediaRecorder.isTypeSupported(t)) || '';
    const recorder = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined);
    const chunks = [];
    recorder.ondataavailable = (e) => { if (e.data && e.data.size) chunks.push(e.data); };
    let ctx = null;
    let analyser = null;
    try {
      ctx = new (window.AudioContext || window.webkitAudioContext)();
      analyser = ctx.createAnalyser();
      analyser.fftSize = 64;
      ctx.createMediaStreamSource(stream).connect(analyser);
    } catch (_) {}
    recorder.start(250);
    rec = { stream, recorder, chunks, ctx, analyser, started: Date.now(), target, mime: recorder.mimeType || mime || 'audio/webm' };
    rec.timer = setTimeout(() => { if (rec) finish(); }, MAX_SECONDS * 1000);
    mood('listening');
    paint();
  }

  function stopTracks(r) {
    try { r.stream.getTracks().forEach((t) => t.stop()); } catch (_) {}
    try { if (r.ctx) r.ctx.close(); } catch (_) {}
    clearTimeout(r.timer);
  }

  async function finish() {
    const r = rec;
    if (!r) return;
    rec = null;
    busy = true;
    paint('Mentranskripsi...');
    const blob = await new Promise((resolve) => {
      r.recorder.onstop = () => resolve(new Blob(r.chunks, { type: r.mime }));
      try { r.recorder.stop(); } catch (_) { resolve(new Blob(r.chunks, { type: r.mime })); }
    });
    stopTracks(r);
    try {
      const out = await transcribe(blob);
      deliver(r.target, out);
    } catch (e) {
      fail(r.target, e);
    } finally {
      busy = false;
      if (!streaming()) mood('idle');
      paint();
    }
  }

  function cancel() {
    const r = rec;
    if (!r) return;
    rec = null;
    try { r.recorder.stop(); } catch (_) {}
    stopTracks(r);
    if (!streaming()) mood('idle');
    paint();
  }

  function deliver(target, out) {
    const text = String(out.text || '').trim();
    if (!text) { fail(target, Object.assign(new Error('Model tidak mendengar ucapan yang jelas. Coba bicara lebih dekat ke mikrofon.'), { code: 'silent' })); return; }
    window.pzLastTranscript = { ...out, at: Date.now() };
    if (target === 'studio') {
      const box = document.getElementById('voice-transcript-box');
      if (box) box.textContent = text;
      if (typeof runVoiceConversationTurn === 'function') runVoiceConversationTurn(text);
      return;
    }
    const inp = document.getElementById('prompt-input');
    if (inp) {
      inp.value = (inp.value ? inp.value.replace(/\s+$/, '') + ' ' : '') + text;
      inp.dispatchEvent(new Event('input', { bubbles: true }));
      try { document.getElementById('draft-token-est').textContent = `${estimateTokens(inp.value)} tok`; } catch (_) {}
      inp.focus();
    }
    toast(`Suara ditranskripsi (${out.model}, ${out.seconds.toFixed(1)} dtk)`);
  }

  function fail(target, e) {
    const msg = (e && e.message) || String(e);
    if (e && e.code === 'cancelled') {
      const st = document.getElementById('voice-status-text');
      if (target === 'studio' && st) st.textContent = 'DIKTE DIBATALKAN';
      toast(msg);
      return;
    }
    if (target === 'studio') {
      const st = document.getElementById('voice-status-text');
      const box = document.getElementById('voice-transcript-box');
      if (st) st.textContent = e && e.code === 'silent' ? 'TIDAK ADA SUARA TERDENGAR' : 'TRANSKRIPSI GAGAL';
      if (box) box.textContent = msg;
    }
    toast(msg, 'error');
    if (e && e.code === 'not-connected' && window.pzAI) window.pzAI.showSetup();
  }

  async function toggle(target) {
    if (busy) { if (running) running.abort(); return; } // a second click while it is being transcribed: cancel
    if (rec) { if (rec.target === target) await finish(); else cancel(); return; }
    if (!window.pzAI || !window.pzAI.httpReady()) { fail(target, Object.assign(new Error('Dikte suara butuh server AI yang terhubung (Whisper atau model audio, mis. di 9Router). Hubungkan dulu lewat bar setup.'), { code: 'not-connected' })); return; }
    try {
      await startRecording(target);
      if (target !== 'studio') toast('Merekam... klik ikon mikrofon lagi untuk selesai');
    } catch (e) {
      rec = null;
      fail(target, new Error(micError(e)));
      paint();
    }
  }

  // ------------------------------------------------------------------ UI
  function paint(working) {
    const btn = document.getElementById('voice-input-btn');
    if (btn) {
      const on = !!(rec && rec.target === 'composer');
      btn.classList.toggle('pz-rec-on', on);
      btn.classList.toggle('pz-rec-busy', busy);
      btn.setAttribute('aria-pressed', on ? 'true' : 'false');
      btn.title = busy ? 'Sedang mentranskripsi… klik untuk membatalkan' : on ? 'Selesai merekam & transkripsi' : 'Dikte suara: rekam mikrofon lalu transkripsi dengan model Whisper / audio dari server yang terhubung';
    }
    const lbl = document.getElementById('voice-live-btn-label');
    const st = document.getElementById('voice-status-text');
    const studioOn = !!(rec && rec.target === 'studio');
    if (lbl) lbl.textContent = studioOn ? 'Selesai Bicara' : (busy ? 'Batalkan' : 'Mulai Bicara');
    if (st && (studioOn || working)) st.textContent = working ? 'MENTRANSKRIPSI SUARA...' : 'MENDENGARKAN... KLIK SELESAI BICARA';
  }

  // The original handlers use Web Speech (always fails in Electron): take the clicks first.
  document.addEventListener('click', (e) => {
    const t = e.target && e.target.closest ? e.target : null;
    if (!t) return;
    const target = t.closest('#voice-input-btn') ? 'composer' : t.closest('#voice-live-toggle-btn') ? 'studio' : '';
    if (!target) return;
    e.preventDefault();
    e.stopPropagation();
    toggle(target);
  }, true);
  document.addEventListener('click', (e) => {
    if (rec && rec.target === 'studio' && e.target && e.target.closest && e.target.closest('#close-voice-modal-btn')) cancel();
  }, true);

  // Voice Studio wave: real microphone levels while recording.
  const origWave = window.drawVoiceWaveLoop;
  if (typeof origWave === 'function') {
    window.drawVoiceWaveLoop = function () {
      const canvas = document.getElementById('voice-wave-canvas');
      if (!(rec && rec.analyser && canvas && typeof voiceModalOpen !== 'undefined' && voiceModalOpen)) return origWave.apply(this, arguments);
      const ctx = canvas.getContext('2d');
      const w = canvas.width;
      const h = canvas.height;
      const data = new Uint8Array(rec.analyser.frequencyBinCount);
      rec.analyser.getByteFrequencyData(data);
      ctx.fillStyle = state.theme === 'dark' ? '#14100C' : '#F4ECE0';
      ctx.fillRect(0, 0, w, h);
      const bars = 28;
      const barW = (w - 24) / bars;
      for (let i = 0; i < bars; i++) {
        const amp = (data[Math.min(data.length - 1, i + 1)] || 0) / 255;
        const bh = Math.max(4, amp * (h - 14));
        ctx.fillStyle = i % 3 === 0 ? '#D49B2A' : '#B04125';
        ctx.fillRect(12 + i * barW + 2, (h - bh) / 2, Math.max(3, barW - 4), bh);
      }
      try { voiceWaveAnimId = requestAnimationFrame(window.drawVoiceWaveLoop); } catch (_) { requestAnimationFrame(window.drawVoiceWaveLoop); }
      return undefined;
    };
  }

  const css = document.createElement('style');
  css.textContent = '#voice-input-btn.pz-rec-on{background:var(--rust,#B04125)!important;color:#FAF5EC!important;border-color:var(--ink,#1B130C)!important;animation:pzRecPulse 1.2s ease-in-out infinite}#voice-input-btn.pz-rec-busy{border-color:var(--rust,#B04125)!important;color:var(--rust,#B04125)!important;animation:pzRecPulse 1.2s ease-in-out infinite}@keyframes pzRecPulse{50%{opacity:.6}}';
  document.head.appendChild(css);

  window.pzVoice = { transcribe, transcriptOf, toWav, encodeWav, sttModels: () => sttModels(provider().id), audioChatModels: () => audioChatModels(provider()), toggle, isRecording: () => !!rec, cancel };
  paint();
})();
