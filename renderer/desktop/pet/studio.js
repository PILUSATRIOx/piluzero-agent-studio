/**
 * The companion pet, studio side: tells the pet on the desktop (src/pet-window.js, pet.html) what to show and does what
 * the user asks there. The mini chat on the desktop writes into the open conversation, so it is the same agent with the
 * same tools, permissions and approval cards as in this window.
 */
(function () {
  'use strict';
  const D = window.piluzeroDesktop;
  if (!D || !D.pet || typeof petState === 'undefined') return;
  const P = petState;
  const MAX_SHOWN = 12000;       // characters of one reply in the mini chat
  const html = new Map();        // message id -> { key, html }: a finished reply is turned into HTML once
  let sent = '';
  let timer = 0;
  let chatOpen = false;
  let wasStreaming = false;
  let news = null;               // what ended while nobody looked: { kind: 'done' | 'bad', text }

  const plain = (s) => String(s || '').replace(/```[\s\S]*?(```|$)/g, ' [kode] ').replace(/[#*_>`|]+/g, ' ').replace(/\s+/g, ' ').trim();
  const cut = (s, n) => (s.length > n ? s.slice(0, n - 1) + '…' : s);
  const streamingNow = () => { try { return !!isStreaming; } catch (_) { return false; } };

  // ---------------------------------------------------------------- what the pet shows
  function doing(last) {
    const text = String((last && last.content) || '');
    const tools = ((last && last.tools) || []).filter((x) => x.tool !== 'auto_context_skill');
    const tool = tools[tools.length - 1];
    // The engines announce a step with one line that ends in "…" ("Langkah 2 · Menjalankan perintah…").
    const step = /^[^\n]{3,160}…$/.test(text.trim()) ? text.trim() : '';
    const did = tool && window.pzAgentUi ? window.pzAgentUi.summary(tool) : '';
    if (step) return cut(step, 110);
    if (text.trim()) return 'Menulis jawaban…';
    return did ? cut('Sudah: ' + did, 110) : 'Berpikir…';
  }
  function status(last) {
    const ask = window.pzApproval && window.pzApproval.view();
    if (ask) return { kind: 'ask', text: 'Butuh izinmu: ' + ask.label.toLowerCase() };
    if (streamingNow()) return { kind: 'busy', text: doing(last) };
    return news || { kind: 'idle', text: '' };
  }
  function messages(thread) {
    const list = thread.messages.slice(-12);
    const ids = new Set(list.map((m) => m.id));
    for (const id of html.keys()) if (!ids.has(id)) html.delete(id);
    return list.map((m) => {
      const text = String(m.content || '');
      const out = { role: m.role === 'user' ? 'user' : 'assistant', streaming: !!m.streaming, tools: m.role === 'user' ? 0 : (m.tools || []).filter((x) => x.tool !== 'auto_context_skill').length };
      if (m.role === 'user') return { ...out, text: cut(text, 2000) };
      const key = text.length + '|' + text.slice(-40);
      let h = html.get(m.id);
      if (!h || h.key !== key) {
        h = { key, html: renderMarkdown(text.length > MAX_SHOWN ? text.slice(0, MAX_SHOWN) + '\n\n_… (selengkapnya di aplikasi)_' : text, 'pet') };
        html.set(m.id, h);
      }
      return { ...out, html: h.html };
    });
  }
  function view() {
    const thread = getActiveThread();
    const last = thread.messages[thread.messages.length - 1];
    const v = {
      active: !!P.visible, desktop: P.desktop !== false || P.webHidden, mode: P.mode, form: P.form, at: { x: Math.round(P.x), y: Math.round(P.y) }, desk: P.desk || null,
      dark: document.documentElement.classList.contains('dark-theme'), lang: state.lang || 'id',
      status: status(last), streaming: streamingNow(), ask: (window.pzApproval && window.pzApproval.view()) || null, model: '', messages: []
    };
    if (P.away) { v.model = [thread.title || 'Sesi Baru', state.config.activeModel || 'belum ada model'].join(' · '); v.messages = messages(thread); }
    return v;
  }
  function push() {
    const now = streamingNow();
    if (wasStreaming && !now && P.away && !chatOpen) {
      const last = getActiveThread().messages.slice(-1)[0];
      const bad = !!(last && last.pzLocal && /^Koneksi \*\*/.test(last.content));
      news = { kind: bad ? 'bad' : 'done', text: bad ? 'Model tidak bisa dihubungi. Klik untuk melihat.' : 'Selesai: ' + cut(plain(last && last.content), 80) };
    }
    if (now) news = null;
    wasStreaming = now;
    const v = view();
    const key = JSON.stringify(v);
    if (key === sent) return;
    sent = key;
    D.pet.view(v);
  }
  // Timers of this window keep running while it is hidden (backgroundThrottling: false); requestAnimationFrame does not.
  function schedule() {
    clearTimeout(timer);
    try { push(); } catch (e) { console.error('[pet]', e); }
    timer = P.visible ? setTimeout(schedule, P.away ? 200 : 700) : 0;
  }

  // ---------------------------------------------------------------- what the user does on the desktop
  const ACTS = {
    send(text) { if (!streamingNow() && String(text || '').trim()) { P.excitedUntil = performance.now() + 2600; sendPrompt(String(text).trim().slice(0, 20000)); } },
    stop() { document.getElementById('stop-stream-btn').click(); },
    decide(d) { if (d && window.pzApproval) window.pzApproval.decideFor(d.id, d.decision); },
    elus() { petInteractElus(); },
    mode(m) { if (['patrol', 'follow', 'dock'].includes(m)) { P.mode = m; changed(); } },
    off() { P.visible = false; changed(); }
  };
  function changed() { updatePetPanelUI(); savePetState(); schedule(); }
  D.pet.onEvent((e) => {
    if (e.type === 'screen') { window.pzOffScreen = !!e.hidden; return; } // the animations of the page rest (pzAnimate)
    if (e.type === 'where') {
      P.away = !!e.away;
      if (!P.away) { news = null; P.webHidden = false; chatOpen = false; }
      document.body.classList.toggle('pz-pet-away', P.away);
      if (P.away) openPetMiniChat(false);
      updatePetPanelUI();
    } else if (e.type === 'chat') { chatOpen = !!e.open; if (chatOpen) news = null; } else if (e.type === 'docked') {
      P.desk = e.desk; P.mode = 'dock'; updatePetPanelUI(); savePetState();
      say('Posisi dikunci di sini!', 1600);
    } else if (e.type === 'act' && Object.hasOwn(ACTS, e.act)) ACTS[e.act](e.data);
    schedule();
  });

  // ---------------------------------------------------------------- bubbles and sparks appear where the pet is
  const bubbleHere = window.showPetBubble;
  const sparksHere = window.spawnPetParticles;
  window.showPetBubble = function (text, ms) { if (P.away) D.pet.fx({ say: String(text), ms: ms || 2600 }); else bubbleHere(text, ms); };
  window.spawnPetParticles = function (count, color) { if (P.away) D.pet.fx({ puff: count, color: color || '#D49B2A', happy: 1800 }); else sparksHere(count, color); };
  const panelUi = window.updatePetPanelUI;
  window.updatePetPanelUI = function () {
    panelUi();
    const b = document.getElementById('pet-desktop-btn');
    if (b) { b.setAttribute('aria-pressed', String(P.desktop !== false)); b.textContent = P.desktop !== false ? 'Nyala' : 'Mati'; b.classList.toggle('archival-btn-ink', P.desktop !== false); b.classList.toggle('archival-btn', P.desktop === false); }
    if (P.visible && !timer) timer = setTimeout(schedule, 0);
  };
  const desktopBtn = document.getElementById('pet-desktop-btn');
  if (desktopBtn) desktopBtn.addEventListener('click', () => { P.desktop = P.desktop === false; changed(); showToast(P.desktop ? 'Pet tetap tampil di desktop saat aplikasi disembunyikan' : 'Pet hanya tampil di dalam aplikasi'); });

  /** Says something through the pet, wherever it is (agent action "pet", a finished cron job). False when the pet is off. */
  function say(text, ms) { if (!P.visible || !String(text || '').trim()) return false; window.showPetBubble(cut(String(text).replace(/\s+/g, ' ').trim(), 160), ms || 6000); return true; }
  /** Hides the studio window; the pet stays on the desktop and is the way back (next to the icon in the tray). */
  function hideApp() { P.visible = true; P.webHidden = true; updatePetPanelUI(); savePetState(); clearTimeout(timer); sent = ''; schedule(); D.pet.hideApp(); }
  function showApp() { P.webHidden = false; D.pet.showApp(); updatePetPanelUI(); }

  window.pzPet = { say, hideApp, showApp, changed, refresh: schedule, view };
  updatePetPanelUI();
  schedule();
})();
