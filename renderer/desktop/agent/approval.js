/**
 * PILUSZERO in-app approval cards (Antigravity-style).
 *
 * When the agent wants to run a command, write / edit / delete a file or open an app in
 * Tanya / Auto mode, the main process asks here instead of popping a native Windows dialog.
 * The card docks right above the composer, shows exactly what will happen (terminal box,
 * file preview, diff) and offers  Tolak (Esc) · Selalu izinkan · Jalankan (Ctrl+Enter).
 * Requests are queued, one card at a time.
 */
(function () {
  'use strict';
  const D = window.piluzeroDesktop;
  if (!D || !D.isDesktop || !D.approvals) return;

  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const queue = [];
  let dock = null;
  let current = null;

  const KIND = {
    cmd: { label: 'Jalankan perintah', allow: 'Jalankan', icon: 'terminal', always: 'Selalu izinkan perintah' },
    background: { label: 'Jalankan proses latar', allow: 'Jalankan', icon: 'activity', always: 'Selalu izinkan proses latar' },
    write: { label: 'Tulis file', allow: 'Tulis', icon: 'file-plus', always: 'Selalu izinkan tulis file' },
    edit: { label: 'Edit file', allow: 'Terapkan', icon: 'file-diff', always: 'Selalu izinkan edit file' },
    trash: { label: 'Pindahkan ke Recycle Bin', allow: 'Hapus', icon: 'trash-2', always: 'Selalu izinkan hapus', danger: true },
    launch: { label: 'Buka aplikasi / file', allow: 'Buka', icon: 'app-window', always: 'Selalu izinkan buka aplikasi' },
    studio: { label: 'Aksi di studio', allow: 'Izinkan', icon: 'mouse-pointer-click', always: 'Selalu izinkan aksi ini' },
    other: { label: 'Aksi perangkat', allow: 'Izinkan', icon: 'shield', always: 'Selalu izinkan' }
  };

  function injectStyle() {
    if (document.getElementById('pz-approval-style')) return;
    const st = document.createElement('style');
    st.id = 'pz-approval-style';
    st.textContent = `
      #pz-approval-dock { margin-bottom: 10px; }
      .pz-ap-card { border: 1px solid rgb(var(--ink-rgb)); background: rgb(var(--surface-rgb)); box-shadow: 4px 4px 0 rgb(var(--ink-rgb)); animation: pzApIn .16s ease-out; }
      @keyframes pzApIn { from { transform: translateY(8px); opacity: 0; } to { transform: none; opacity: 1; } }
      .pz-ap-head { display: flex; align-items: center; justify-content: space-between; gap: 10px; padding: 7px 10px; border-bottom: 1px solid rgb(var(--border-rgb)); background: rgb(var(--paper-rgb)); }
      .pz-ap-title { display: flex; align-items: center; gap: 8px; font-family: "JetBrains Mono", ui-monospace, monospace; font-size: 11px; text-transform: uppercase; letter-spacing: .08em; color: rgb(var(--ink-rgb)); font-weight: 600; }
      .pz-ap-pulse { width: 8px; height: 8px; background: rgb(var(--rust-rgb)); border: 1px solid rgb(var(--ink-rgb)); animation: pzApPulse 1.1s ease-in-out infinite; }
      @keyframes pzApPulse { 50% { opacity: .25; } }
      .pz-ap-meta { font-family: "JetBrains Mono", ui-monospace, monospace; font-size: 10px; color: rgb(var(--ink-muted-rgb)); text-transform: uppercase; letter-spacing: .06em; white-space: nowrap; }
      .pz-ap-body { padding: 10px; }
      .pz-ap-term { background: #1B130C; color: #F4ECE0; border: 1px solid rgb(var(--ink-rgb)); font-family: "JetBrains Mono", ui-monospace, monospace; font-size: 12px; line-height: 1.55; padding: 9px 11px; max-height: min(190px, 24vh); overflow: auto; white-space: pre-wrap; word-break: break-word; }
      .pz-ap-term .pz-ap-prompt { color: #E0A458; user-select: none; }
      .pz-ap-term .pz-ap-del { color: #F19A8C; background: rgba(241,154,140,.08); display: block; }
      .pz-ap-term .pz-ap-add { color: #A8D59B; background: rgba(168,213,155,.08); display: block; }
      .pz-ap-term .pz-ap-dim { color: #A89B8A; }
      .pz-ap-info { display: flex; flex-wrap: wrap; gap: 4px 14px; margin-top: 7px; font-family: "JetBrains Mono", ui-monospace, monospace; font-size: 10.5px; color: rgb(var(--ink-muted-rgb)); }
      .pz-ap-info b { color: rgb(var(--ink-rgb)); font-weight: 500; }
      .pz-ap-warn { color: rgb(var(--rust-rgb)) !important; }
      .pz-ap-actions { display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 8px 10px; border-top: 1px solid rgb(var(--border-rgb)); background: rgb(var(--paper-rgb)); flex-wrap: wrap; }
      .pz-ap-right { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; }
      .pz-ap-btn { font-family: "JetBrains Mono", ui-monospace, monospace; font-size: 11px; text-transform: uppercase; letter-spacing: .06em; padding: 6px 12px; border: 1px solid rgb(var(--ink-rgb)); background: rgb(var(--surface-rgb)); color: rgb(var(--ink-rgb)); cursor: pointer; display: inline-flex; align-items: center; gap: 7px; transition: transform .08s, box-shadow .08s, background .12s; }
      .pz-ap-btn:hover { background: rgb(var(--surface-alt-rgb)); }
      .pz-ap-btn:active { transform: translate(1px, 1px); }
      .pz-ap-btn kbd { font-family: inherit; font-size: 9.5px; opacity: .65; border: 1px solid currentColor; padding: 0 4px; text-transform: none; }
      .pz-ap-btn.pz-ap-ghost { border-color: rgb(var(--border-rgb)); color: rgb(var(--ink-muted-rgb)); }
      .pz-ap-btn.pz-ap-ghost:hover { color: rgb(var(--ink-rgb)); border-color: rgb(var(--ink-rgb)); }
      .pz-ap-btn.pz-ap-primary { background: rgb(var(--ink-rgb)); color: rgb(var(--paper-rgb)); box-shadow: 2px 2px 0 rgb(var(--rust-rgb)); }
      .pz-ap-btn.pz-ap-primary:hover { background: rgb(var(--rust-dark-rgb)); }
      .pz-ap-btn.pz-ap-danger { background: rgb(var(--rust-rgb)); color: #fff; box-shadow: 2px 2px 0 rgb(var(--ink-rgb)); }
      .pz-ap-btn:focus-visible { outline: 2px solid rgb(var(--rust-rgb)); outline-offset: 2px; }
    `;
    document.head.appendChild(st);
  }

  function ensureDock() {
    if (!dock) { dock = document.createElement('div'); dock.id = 'pz-approval-dock'; dock.setAttribute('aria-live', 'assertive'); }
    const input = document.getElementById('prompt-input');
    const composer = input && input.closest('.archival-card-ink');
    if (composer && composer.offsetParent) {
      if (dock.nextElementSibling !== composer) { dock.style.cssText = ''; composer.parentNode.insertBefore(dock, composer); }
    } else if (dock.parentNode !== document.body) {
      // Another view is open: a cron job or a mission asks all the same, and nobody would see a card in the chat.
      dock.style.cssText = 'position:fixed;left:50%;bottom:8px;transform:translateX(-50%);width:min(720px,92vw);z-index:95';
      document.body.appendChild(dock);
    }
    return dock;
  }

  function bodyHtml(r) {
    const k = r.kind;
    const info = [];
    let term = '';
    if (k === 'cmd' || k === 'background') {
      term = `<span class="pz-ap-prompt">${r.shell === 'PowerShell' ? 'PS&gt;' : '&gt;'} </span>${esc(r.command)}`;
      info.push(`<span>Folder <b>${esc(r.cwd)}</b></span>`, `<span>Shell <b>${esc(r.shell || 'cmd.exe')}</b></span>`);
      if (k === 'background') info.push('<span>Berjalan di latar belakang sampai dihentikan</span>');
      else if (r.timeoutSec) info.push(`<span>Batas waktu <b>${esc(r.timeoutSec)} dtk</b></span>`);
    } else if (k === 'write') {
      const prev = String(r.preview || '');
      term = prev ? esc(prev) + (r.bytes > prev.length ? '\n<span class="pz-ap-dim">… (dipotong)</span>' : '') : '<span class="pz-ap-dim">(file kosong)</span>';
      info.push(`<span>File <b>${esc(r.path)}</b></span>`, `<span><b>${esc(r.bytes)}</b> byte · ${esc(r.lines)} baris</span>`,
        r.overwrite ? '<span class="pz-ap-warn">MENIMPA file yang sudah ada</span>' : '<span>File baru</span>');
    } else if (k === 'edit') {
      term = (r.diff || []).map((d, i) => (i ? '<span class="pz-ap-dim">⋯</span>\n' : '') +
        String(d.old).split('\n').map((l) => `<span class="pz-ap-del">- ${esc(l)}</span>`).join('') +
        String(d.new).split('\n').map((l) => `<span class="pz-ap-add">+ ${esc(l)}</span>`).join('')).join('');
      info.push(`<span>File <b>${esc(r.path)}</b></span>`, `<span><b>${esc(r.replacements)}</b> penggantian · ${esc(r.bytesBefore)} menjadi ${esc(r.bytesAfter)} byte</span>`);
    } else if (k === 'trash') {
      term = `<span class="pz-ap-prompt">${window.pzIcon ? window.pzIcon('trash') : ''} </span>${esc(r.path)}`;
      info.push(`<span>${r.isDir ? 'Folder beserta seluruh isinya' : 'File'} dipindahkan ke <b>Recycle Bin</b> (bisa dipulihkan)</span>`);
    } else if (k === 'launch') {
      term = `<span class="pz-ap-prompt">${window.pzIcon ? window.pzIcon('arrow-up-right') : ''} </span>${esc(r.target)}`;
    } else {
      term = esc(r.detail);
      if (k === 'studio') info.push(`<span><b>${esc(r.title)}</b></span>`);
    }
    return `<div class="pz-ap-term" data-pz-ap-term>${term}</div>${info.length ? `<div class="pz-ap-info">${info.join('')}</div>` : ''}`;
  }

  function render() {
    const host = ensureDock();
    if (!current) { host.innerHTML = ''; return; }
    const r = current;
    const meta = KIND[r.kind] || KIND.other;
    const more = queue.length ? ` · +${queue.length} antre` : '';
    host.innerHTML = `
      <div class="pz-ap-card" role="alertdialog" aria-label="Persetujuan: ${esc(meta.label)}" data-pz-approval="${esc(r.id)}" data-kind="${esc(r.kind)}">
        <div class="pz-ap-head">
          <div class="pz-ap-title"><span class="pz-ap-pulse"></span><i data-lucide="${meta.icon}" style="width:14px;height:14px"></i><span>${esc(meta.label)}</span></div>
          <div class="pz-ap-meta">Menunggu persetujuan · Mode ${esc(String(r.mode || '').toUpperCase())}${esc(more)}</div>
        </div>
        <div class="pz-ap-body">${bodyHtml(r)}</div>
        <div class="pz-ap-actions">
          <button class="pz-ap-btn pz-ap-ghost" data-pz-decide="always" title="Berlaku sampai aplikasi ditutup atau mode eksekusi diganti">${esc(meta.always)} (sesi ini)</button>
          <div class="pz-ap-right">
            <button class="pz-ap-btn" data-pz-decide="deny">Tolak <kbd>Esc</kbd></button>
            <button class="pz-ap-btn ${meta.danger ? 'pz-ap-danger' : 'pz-ap-primary'}" data-pz-decide="allow">${esc(meta.allow)} <kbd>Ctrl+Enter</kbd></button>
          </div>
        </div>
      </div>`;
    try { if (window.lucide) window.lucide.createIcons({ nodes: [host] }); } catch (_) {}
    const primary = host.querySelector('[data-pz-decide="allow"]');
    try { primary.focus({ preventScroll: true }); } catch (_) {}
    try { const sc = document.getElementById('chat-scroll') || document.querySelector('#chat-messages'); if (sc) sc.scrollTop = sc.scrollHeight; } catch (_) {}
    autoAnswerForTests(r);
  }

  function decide(decision) {
    if (!current) return;
    const r = current;
    if (r.resolve) { if (decision === 'always') trusted.set(r.title, r.mode); r.resolve(decision !== 'deny'); } else D.approvals.respond(r.id, decision);
    const meta = KIND[r.kind] || KIND.other;
    try {
      if (decision === 'always' && typeof showToast === 'function') showToast(`${meta.always} — berlaku sampai aplikasi ditutup atau mode diganti.`, 'success');
    } catch (_) {}
    current = queue.shift() || null;
    render();
  }

  // E2E hook: answers cards by clicking the real buttons (0 = allow, 1 = deny, 2 = always).
  function autoAnswerForTests(r) {
    const t = window.pzApprovalTest;
    if (!t) return;
    const card = dock.querySelector('[data-pz-approval]');
    t.log.push(`${r.title} | ${r.detail}`);
    t.cards = t.cards || [];
    t.cards.push({ kind: r.kind, text: card ? card.innerText : '' });
    const ans = t.queue.length ? t.queue.shift() : 1;
    setTimeout(() => { const b = dock.querySelector(`[data-pz-decide="${ans === 0 ? 'allow' : ans === 2 ? 'always' : 'deny'}"]`); if (b) b.click(); }, 30);
  }

  document.addEventListener('click', (e) => {
    const b = e.target.closest && e.target.closest('[data-pz-decide]');
    if (b && dock && dock.contains(b)) decide(b.getAttribute('data-pz-decide'));
  });
  document.addEventListener('keydown', (e) => {
    if (!current) return;
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); decide('deny'); }
    else if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); e.stopPropagation(); decide('allow'); }
  }, true);

  // The agent is blocked until the user decides: if they are in another app, tell them (Windows
  // notification; the main process also flashes the taskbar button). Clicking it focuses the card.
  function notifyPending(req) {
    try {
      if (document.hasFocus() && !document.hidden) return;
      const meta = KIND[req.kind] || KIND.cmd;
      const what = req.command || req.path || req.target || req.detail || '';
      const body = `${meta.label}: ${String(what).slice(0, 120)}\nAgen berhenti sampai Anda memilih Izinkan atau Tolak.`;
      const note = new Notification('PILUSZERO — menunggu persetujuan', { body, silent: false, requireInteraction: true });
      note.onclick = () => { try { window.pzPet.showApp(); const b = dock && dock.querySelector('[data-pz-decide="allow"]'); if (b) b.focus(); } catch (_) {} };
      window.pzLastApprovalNotification = { title: 'PILUSZERO — menunggu persetujuan', body };
    } catch (_) {}
  }

  function onRequest(req) {
    injectStyle();
    if (!current) { current = req; render(); } else { queue.push(req); render(); }
    notifyPending(req);
  }

  const start = () => {
    injectStyle(); ensureDock(); D.approvals.onRequest(onRequest);
    const view = window.switchView;
    window.switchView = function (...a) { const r = view.apply(this, a); if (current) ensureDock(); return r; };
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();
  // Actions of the studio itself (pz_studio): the same card, decided here. "Selalu" holds until the mode changes.
  const trusted = new Map();
  let localSeq = 0;
  function ask(req) {
    if (trusted.get(req.title) === req.mode) return Promise.resolve(true);
    return new Promise((resolve) => onRequest({ id: 'studio-' + (++localSeq), ...req, resolve }));
  }
  /** The card on top, for the pet on the desktop (desktop/pet/studio.js): what it shows here is what it shows there. */
  function view() {
    if (!current) return null;
    const meta = KIND[current.kind] || KIND.other;
    return { id: String(current.id), label: meta.label, allow: meta.allow, always: 'Selalu (sesi ini)', danger: !!meta.danger, more: queue.length, html: bodyHtml(current) };
  }
  /** A decision made there counts only for the card it was made on. */
  function decideFor(id, decision) { if (current && String(current.id) === String(id) && ['allow', 'deny', 'always'].includes(decision)) decide(decision); }
  window.pzApproval = { ask, pending: () => (current ? 1 : 0) + queue.length, decide, view, decideFor };
})();
