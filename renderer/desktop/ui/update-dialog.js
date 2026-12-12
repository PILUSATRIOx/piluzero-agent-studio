/**
 * PILUSZERO Desktop UI add-on
 *  - syncs the Params permission policy + execution mode to the native bridge
 *  - header "Update" button, blinking notification dot, version badge
 *  - Archival Cotton Press Update modal (installed vs latest, release notes,
 *    real-time download progress + MB/s, "Unduh & Pasang Update")
 */
(function () {
  'use strict';
  const desk = window.piluzeroDesktop;
  if (!desk || !desk.isDesktop) return;

  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const toast = (msg, type) => { try { if (typeof showToast === 'function') showToast(msg, type); } catch (_) {} };
  const icons = (root) => { try { if (window.lucide) window.lucide.createIcons(root ? { nodes: [root] } : undefined); } catch (_) {} };
  const fmtMB = (b) => (b / 1048576).toFixed(b >= 104857600 ? 0 : 1);

  const ui = {
    phase: 'idle',          // idle | checking | available | latest | downloading | downloaded | error
    current: '',
    latest: null,           // { version, releaseNotes, releaseDate, releaseName }
    progress: { percent: 0, bytesPerSecond: 0, transferred: 0, total: 0 },
    error: '',
    announced: ''
  };

  function syncPolicy() {
    try { if (typeof pzSyncDesktopPolicy === 'function') pzSyncDesktopPolicy(); } catch (_) {}
  }

  function buildModal() {
    if (document.getElementById('pz-update-modal')) return;
    const wrap = document.createElement('div');
    wrap.id = 'pz-update-modal';
    wrap.className = 'hidden fixed inset-0 z-[90] bg-ink/40 backdrop-blur-[1px] items-center justify-center p-4';
    wrap.setAttribute('role', 'dialog');
    wrap.setAttribute('aria-modal', 'true');
    wrap.setAttribute('aria-labelledby', 'pz-update-title');
    wrap.innerHTML = `
      <div class="pz-update-card archival-card-ink w-full max-w-lg bg-surface">
        <div class="flex items-center justify-between gap-3 px-4 py-2.5 border-b border-ink bg-paper archival-grid">
          <div class="flex items-center gap-2 font-mono text-[10px] uppercase tracking-widest text-inkMuted">
            <span class="w-2 h-2 bg-rust border border-ink inline-block"></span>
            <span data-no-i18n="true">PILUSZERO // UPDATE CENTER</span>
          </div>
          <button id="pz-update-close" class="archival-btn px-2 py-1 font-mono text-[10px] uppercase" aria-label="Tutup">
            <i data-lucide="x" class="w-3.5 h-3.5"></i>
          </button>
        </div>
        <div class="p-5 space-y-4">
          <div>
            <div class="font-mono text-[10px] uppercase tracking-widest text-rust mb-1">GitHub Releases · Auto-Update</div>
            <h2 id="pz-update-title" class="font-serif text-3xl leading-none text-ink">Pembaruan Software</h2>
            <p id="pz-update-sub" class="text-sm text-inkMuted mt-1.5">Memeriksa versi terbaru PILUSZERO…</p>
          </div>
          <div class="grid grid-cols-2 gap-3">
            <div class="border border-borderCol bg-paper px-3 py-2.5">
              <div class="font-mono text-[9px] uppercase tracking-widest text-inkMuted">Versi Terpasang</div>
              <div id="pz-update-current" data-no-i18n="true" class="font-mono text-lg text-ink mt-0.5">v—</div>
            </div>
            <div class="border border-ink bg-paper px-3 py-2.5">
              <div class="font-mono text-[9px] uppercase tracking-widest text-inkMuted">Versi Terbaru</div>
              <div id="pz-update-latest" data-no-i18n="true" class="font-mono text-lg text-rust mt-0.5">—</div>
            </div>
          </div>
          <div id="pz-update-notes-wrap" class="hidden">
            <div class="font-mono text-[10px] uppercase tracking-widest text-inkMuted mb-1">Catatan Rilis</div>
            <div id="pz-update-notes" class="pz-update-notes border border-borderCol bg-paper px-3 py-2 text-xs leading-relaxed text-ink"></div>
          </div>
          <div id="pz-update-progress-wrap" class="hidden space-y-1.5">
            <div class="flex items-center justify-between font-mono text-[10px] uppercase tracking-wider text-inkMuted">
              <span id="pz-update-progress-label">Mengunduh paket update</span>
              <span id="pz-update-progress-pct" class="text-ink">0%</span>
            </div>
            <div class="pz-update-track"><div id="pz-update-fill" class="pz-update-fill"></div></div>
            <div class="flex items-center justify-between font-mono text-[10px] text-inkMuted">
              <span id="pz-update-progress-bytes">0 / 0 MB</span>
              <span id="pz-update-progress-speed">0.0 MB/s</span>
            </div>
          </div>
          <div id="pz-update-status" class="flex items-center gap-2 border border-borderCol bg-surfaceAlt px-3 py-2 font-mono text-[11px] text-ink">
            <span id="pz-update-status-icon" class="flex items-center"></span>
            <span id="pz-update-status-text">Siap memeriksa pembaruan.</span>
          </div>
        </div>
        <div class="flex flex-wrap items-center justify-end gap-2 px-4 py-3 border-t border-borderCol bg-paper">
          <button id="pz-update-recheck" class="archival-btn px-3 py-1.5 font-mono text-[11px] uppercase tracking-wider flex items-center gap-1.5">
            <i data-lucide="rotate-cw" class="w-3.5 h-3.5"></i><span>Cek Ulang</span>
          </button>
          <button id="pz-update-install" class="hidden archival-btn-primary px-3 py-1.5 font-mono text-[11px] uppercase tracking-wider flex items-center gap-1.5">
            <i data-lucide="download" class="w-3.5 h-3.5"></i><span>Unduh &amp; Pasang Update</span>
          </button>
        </div>
      </div>`;
    document.body.appendChild(wrap);
    icons(wrap);
    wrap.addEventListener('click', (e) => { if (e.target === wrap) closeModal(); });
    document.getElementById('pz-update-close').addEventListener('click', closeModal);
    document.getElementById('pz-update-recheck').addEventListener('click', () => runCheck(true));
    document.getElementById('pz-update-install').addEventListener('click', startDownload);
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && isOpen()) closeModal(); });
  }

  const isOpen = () => { const m = document.getElementById('pz-update-modal'); return !!(m && !m.classList.contains('hidden')); };
  function openModal() {
    buildModal();
    const m = document.getElementById('pz-update-modal');
    m.classList.remove('hidden');
    m.classList.add('flex');
    render();
    if (ui.phase === 'idle' || ui.phase === 'error' || ui.phase === 'latest') runCheck(false);
  }
  function closeModal() {
    const m = document.getElementById('pz-update-modal');
    if (!m) return;
    m.classList.add('hidden');
    m.classList.remove('flex');
  }

  function setStatus(iconName, text, spin) {
    const ic = document.getElementById('pz-update-status-icon');
    const tx = document.getElementById('pz-update-status-text');
    if (!ic || !tx) return;
    ic.innerHTML = `<i data-lucide="${iconName}" class="w-3.5 h-3.5 ${spin ? 'pz-spin text-rust' : 'text-rust'}"></i>`;
    tx.textContent = text;
    icons(ic);
  }

  function renderHeader() {
    const btn = document.getElementById('toggle-update-btn');
    const dot = document.getElementById('update-dot');
    const badge = document.getElementById('update-version-badge');
    if (!btn) return;
    const hasUpdate = ['available', 'downloading', 'downloaded'].includes(ui.phase) && ui.latest;
    if (dot) {
      dot.classList.toggle('hidden', !hasUpdate);
      dot.classList.toggle('is-ready', ui.phase === 'downloaded');
    }
    if (badge) {
      badge.classList.toggle('hidden', !hasUpdate);
      badge.textContent = hasUpdate ? 'v' + ui.latest.version : '';
    }
    btn.title = hasUpdate ? `Update tersedia: v${ui.latest.version}` : 'Cek Update PILUSZERO (GitHub Releases)';
  }

  function render() {
    renderHeader();
    if (!document.getElementById('pz-update-modal')) return;
    const $ = (id) => document.getElementById(id);
    $('pz-update-current').textContent = ui.current ? 'v' + ui.current : 'v—';
    $('pz-update-latest').textContent = ui.latest ? 'v' + ui.latest.version : (ui.phase === 'latest' ? 'v' + ui.current : '—');

    const notes = ui.latest && ui.latest.releaseNotes;
    $('pz-update-notes-wrap').classList.toggle('hidden', !notes);
    $('pz-update-notes').textContent = notes || '';

    const showProgress = ui.phase === 'downloading' || ui.phase === 'downloaded';
    $('pz-update-progress-wrap').classList.toggle('hidden', !showProgress);
    const pct = ui.phase === 'downloaded' ? 100 : ui.progress.percent;
    $('pz-update-fill').style.width = pct.toFixed(1) + '%';
    $('pz-update-fill').classList.toggle('is-done', ui.phase === 'downloaded');
    $('pz-update-progress-pct').textContent = Math.floor(pct) + '%';
    $('pz-update-progress-bytes').textContent = `${fmtMB(ui.progress.transferred)} / ${fmtMB(ui.progress.total)} MB`;
    $('pz-update-progress-speed').textContent = `${(ui.progress.bytesPerSecond / 1048576).toFixed(1)} MB/s`;
    $('pz-update-progress-label').textContent = ui.phase === 'downloaded' ? 'Paket terunduh · memasang' : 'Mengunduh paket update';

    const installBtn = $('pz-update-install');
    const recheck = $('pz-update-recheck');
    installBtn.classList.toggle('hidden', ui.phase !== 'available');
    installBtn.classList.toggle('flex', ui.phase === 'available');
    recheck.disabled = ui.phase === 'checking' || ui.phase === 'downloading' || ui.phase === 'downloaded';
    recheck.classList.toggle('opacity-50', recheck.disabled);

    const sub = $('pz-update-sub');
    switch (ui.phase) {
      case 'checking':
        sub.textContent = 'Menghubungi GitHub Releases…';
        setStatus('loader-circle', 'Memeriksa versi terbaru…', true);
        break;
      case 'available':
        sub.textContent = `Versi baru v${ui.latest.version} siap diunduh.`;
        setStatus('sparkles', `Update v${ui.latest.version} tersedia — klik "Unduh & Pasang Update".`);
        break;
      case 'downloading':
        sub.textContent = `Mengunduh PILUSZERO v${ui.latest ? ui.latest.version : ''}…`;
        setStatus('download', 'Unduhan berjalan — jangan tutup aplikasi.', false);
        break;
      case 'downloaded':
        sub.textContent = 'Update selesai diunduh.';
        setStatus('check-circle-2', 'Memasang update & memulai ulang PILUSZERO…');
        break;
      case 'latest':
        sub.textContent = 'Tidak ada pembaruan yang tertunda.';
        setStatus('shield-check', 'PILUSZERO sudah versi terbaru.');
        break;
      case 'error':
        sub.textContent = 'Pemeriksaan update tidak berhasil.';
        setStatus('alert-triangle', ui.error || 'Gagal menghubungi server update.');
        break;
      default:
        sub.textContent = 'Memeriksa versi terbaru PILUSZERO…';
        setStatus('refresh-cw', 'Siap memeriksa pembaruan.');
    }
  }

  function friendlyError(msg) {
    const m = String(msg || '');
    if (/not-packaged|hanya aktif/i.test(m)) return 'Auto-update aktif pada build terpasang (installer).';
    if (/net::|ENOTFOUND|EAI_AGAIN|ECONNREFUSED|ETIMEDOUT|offline/i.test(m)) return 'Tidak ada koneksi internet — coba lagi nanti.';
    if (/404|latest\.yml|Unable to find latest version|No published versions/i.test(m)) return 'Belum ada rilis yang dipublikasikan di GitHub Releases.';
    return m.slice(0, 180) || 'Gagal menghubungi server update.';
  }

  async function runCheck(manual) {
    if (ui.phase === 'checking' || ui.phase === 'downloading' || ui.phase === 'downloaded') return;
    ui.phase = 'checking';
    render();
    const res = await desk.update.check().catch((e) => ({ ok: false, error: e && e.message }));
    if (res && res.currentVersion) ui.current = res.currentVersion;
    if (!res || !res.ok) {
      ui.phase = 'error';
      ui.error = friendlyError(res && res.error);
      render();
      return;
    }
    if (res.available && res.info) {
      ui.latest = res.info;
      ui.phase = 'available';
      announce();
    } else {
      ui.latest = res.info && res.info.version !== ui.current ? res.info : null;
      ui.phase = 'latest';
      if (manual) toast('PILUSZERO sudah versi terbaru');
    }
    render();
  }

  function announce() {
    if (!ui.latest || ui.announced === ui.latest.version) return;
    ui.announced = ui.latest.version;
    toast(`Update PILUSZERO v${ui.latest.version} tersedia — klik tombol Update di header`);
  }

  async function startDownload() {
    if (ui.phase !== 'available') return;
    ui.phase = 'downloading';
    ui.progress = { percent: 0, bytesPerSecond: 0, transferred: 0, total: 0 };
    render();
    const res = await desk.update.download().catch((e) => ({ ok: false, error: e && e.message }));
    if (res && res.ok === false && ui.phase === 'downloading') {
      ui.phase = 'error';
      ui.error = friendlyError(res.error);
      render();
    }
  }

  desk.update.onEvent(({ type, data }) => {
    data = data || {};
    if (data.currentVersion) ui.current = data.currentVersion;
    switch (type) {
      case 'checking':
        if (ui.phase !== 'downloading') { ui.phase = 'checking'; }
        break;
      case 'available':
        ui.latest = data.info;
        if (ui.phase !== 'downloading' && ui.phase !== 'downloaded') ui.phase = 'available';
        announce();
        break;
      case 'not-available':
        if (ui.phase === 'checking') ui.phase = 'latest';
        break;
      case 'progress':
        ui.phase = 'downloading';
        ui.progress = data;
        break;
      case 'downloaded':
        ui.phase = 'downloaded';
        toast('Update terunduh — PILUSZERO akan dimulai ulang');
        render();
        setTimeout(() => { desk.update.install(); }, 1400);
        return;
      case 'error':
        if (ui.phase === 'checking' || ui.phase === 'downloading') {
          ui.phase = 'error';
          ui.error = friendlyError(data.message);
        }
        break;
      default:
        break;
    }
    render();
  });

  function init() {
    syncPolicy();
    const btn = document.getElementById('toggle-update-btn');
    if (btn) {
      btn.classList.remove('hidden');
      btn.classList.add('inline-flex');
      btn.addEventListener('click', openModal);
    }
    desk.getAppInfo().then((info) => {
      ui.current = info.version;
      const badge = document.getElementById('perm-runtime-badge');
      if (badge) badge.textContent = 'DESKTOP ACTIVE';
      render();
    }).catch(() => {});
    desk.update.status().then((st) => {
      if (st && st.last && st.last.type === 'available' && st.last.data) {
        ui.latest = st.last.data.info;
        ui.phase = 'available';
        announce();
        render();
      }
    }).catch(() => {});
    window.piluzeroUpdater = { open: openModal, check: () => runCheck(true), state: () => JSON.parse(JSON.stringify(ui)) };
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
