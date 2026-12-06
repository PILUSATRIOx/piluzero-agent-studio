/**
 * Builds renderer/index.html from the original single-file web app.
 *
 *   node scripts/patch-renderer.js [path/to/piluzero_sang_penjaga_agent_studio.html]
 *
 * The original file is only READ, never modified. Every patch is anchored on an
 * exact snippet and the script aborts if an anchor is missing, so a future update
 * of the web version can be re-synced safely.
 */
const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '..');
const src = path.resolve(process.argv[2] || path.join(root, '..', 'piluzero_sang_penjaga_agent_studio.html'));
const out = path.join(root, 'renderer', 'index.html');
let html = fs.readFileSync(src, 'utf8').replace(/\r\n/g, '\n');

function patch(label, find, replace) {
  const first = html.indexOf(find);
  if (first < 0) throw new Error(`[patch] anchor not found: ${label}`);
  if (html.indexOf(find, first + find.length) >= 0) throw new Error(`[patch] anchor not unique: ${label}`);
  html = html.slice(0, first) + (typeof replace === 'function' ? replace(find) : replace) + html.slice(first + find.length);
  console.log('[patch] ok:', label);
}
// For tags that also appear inside generated-HTML template strings.
function patchEdge(label, find, replace, which) {
  const idx = which === 'last' ? html.lastIndexOf(find) : html.indexOf(find);
  if (idx < 0) throw new Error(`[patch] anchor not found: ${label}`);
  html = html.slice(0, idx) + replace + html.slice(idx + find.length);
  console.log('[patch] ok:', label);
}
function patchRegex(label, re, replace) {
  const m = html.match(re);
  if (!m) throw new Error(`[patch] regex not found: ${label}`);
  html = html.replace(re, replace);
  console.log('[patch] ok:', label);
}

// ---------------------------------------------------------------------------
// 1. Zero-CDN head: local fonts, local lucide/qrcode, compiled Tailwind.
// ---------------------------------------------------------------------------
patch('head CDN links',
`  <link rel="preconnect" href="https://fonts.googleapis.com" />
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
  <link href="https://fonts.googleapis.com/css2?family=Instrument+Serif:ital@0;1&family=JetBrains+Mono:wght@400;500;600&family=Jost:wght@400;500;600&display=swap" rel="stylesheet" />
  <script src="https://cdn.tailwindcss.com/3.4.17"></script>
  <script src="https://unpkg.com/lucide@0.460.0/dist/umd/lucide.min.js"></script>
  <script src="https://cdn.jsdelivr.net/npm/qrcode-generator@1.4.4/qrcode.min.js"></script>
`,
`  <link rel="icon" type="image/png" href="assets/icon.png" />
  <link rel="stylesheet" href="assets/fonts.css" />
  <script src="assets/vendor/lucide.min.js"></script>
  <script src="assets/vendor/qrcode.min.js"></script>
`);

// The Play CDN config block is no longer needed (config lives in tailwind.config.js).
patchRegex('remove tailwind.config inline script',
  /  <script>\n    if \(typeof tailwind !== 'undefined'\) tailwind\.config = \{[\s\S]*?\n  <\/script>\n/, '');

// Play CDN appended its <style> at the END of <head>; keep the same cascade order.
patchEdge('compiled tailwind at end of head', '</head>', `  <link rel="stylesheet" href="assets/tailwind.css" />
  <link rel="stylesheet" href="desktop/desktop.css" />
</head>`, 'first');

// ---------------------------------------------------------------------------
// 2. Desktop helpers (asset URL, secret sealing) right after STORAGE_KEY.
// ---------------------------------------------------------------------------
patch('safeLoad/safeSave with safeStorage sealing',
`    function safeLoad() {
      try {
        const raw = localStorage.getItem(STORAGE_KEY) || localStorage.getItem('piluzero_agent_studio_v2');
        return raw ? JSON.parse(raw) : null;
      } catch (e) { return null; }
    }
    function safeSave(data) {
      try { localStorage.setItem(STORAGE_KEY, JSON.stringify(data)); } catch (e) {}
    }`,
`    // ---- PILUZERO Desktop: local asset URLs + API keys sealed with OS safeStorage ----
    const PZ_ASSET_URL = (p) => { try { return new URL(p, document.baseURI).href; } catch (_) { return p; } };
    const PZ_SEAL_PREFIX = 'pzenc:';
    const _pzSealCache = new Map();
    function pzSealValue(v) {
      const d = window.piluzeroDesktop;
      if (typeof v !== 'string' || !v || v.startsWith(PZ_SEAL_PREFIX) || !d || typeof d.encryptSecretSync !== 'function') return v;
      if (_pzSealCache.has(v)) return _pzSealCache.get(v);
      const cipher = d.encryptSecretSync(v);
      const sealed = cipher ? PZ_SEAL_PREFIX + cipher : v;
      _pzSealCache.set(v, sealed);
      return sealed;
    }
    function pzUnsealValue(v) {
      const d = window.piluzeroDesktop;
      if (typeof v !== 'string' || !v.startsWith(PZ_SEAL_PREFIX) || !d || typeof d.decryptSecretSync !== 'function') return v;
      const plain = d.decryptSecretSync(v.slice(PZ_SEAL_PREFIX.length));
      if (typeof plain === 'string') { _pzSealCache.set(plain, v); return plain; }
      return '';
    }
    function pzMapSecrets(data, fn) {
      if (!data || typeof data !== 'object' || !data.config) return data;
      const outData = Object.assign({}, data, { config: Object.assign({}, data.config) });
      const cfg = outData.config;
      if ('apiKey' in cfg) cfg.apiKey = fn(cfg.apiKey);
      if (cfg.providerKeys && typeof cfg.providerKeys === 'object') {
        const pk = {};
        Object.keys(cfg.providerKeys).forEach(k => { pk[k] = fn(cfg.providerKeys[k]); });
        cfg.providerKeys = pk;
      }
      if (Array.isArray(outData.customProviders)) {
        outData.customProviders = outData.customProviders.map(p => (p && typeof p === 'object' && typeof p.apiKey === 'string') ? Object.assign({}, p, { apiKey: fn(p.apiKey) }) : p);
      }
      return outData;
    }

    function safeLoad() {
      try {
        const raw = localStorage.getItem(STORAGE_KEY) || localStorage.getItem('piluzero_agent_studio_v2');
        return raw ? pzMapSecrets(JSON.parse(raw), pzUnsealValue) : null;
      } catch (e) { return null; }
    }
    function safeSave(data) {
      try { localStorage.setItem(STORAGE_KEY, JSON.stringify(pzMapSecrets(data, pzSealValue))); } catch (e) {}
    }`);

// ---------------------------------------------------------------------------
// 3. Mermaid preview iframe loads the bundled copy (offline).
// ---------------------------------------------------------------------------
patch('mermaid local script',
  `<script src="https://cdn.jsdelivr.net/npm/mermaid@10.9.1/dist/mermaid.min.js"><\\/script>`,
  `<script src="\${PZ_ASSET_URL('assets/vendor/mermaid.min.js')}"><\\/script>`);

// ---------------------------------------------------------------------------
// 4. Header: Update button right of Artifact.
// ---------------------------------------------------------------------------
patch('header update button',
`            <span id="artifact-count-badge" class="hidden px-1 bg-rust text-surface text-[10px]">0</span>
          </button>
`,
`            <span id="artifact-count-badge" class="hidden px-1 bg-rust text-surface text-[10px]">0</span>
          </button>
          <button id="toggle-update-btn" class="hidden archival-btn relative px-2.5 py-1.5 text-xs font-mono items-center gap-1.5 whitespace-nowrap" title="Cek Update PILUZERO (GitHub Releases)" aria-label="Cek Update PILUZERO">
            <i data-lucide="refresh-cw" class="w-3.5 h-3.5 text-rust"></i>
            <span class="hidden md:inline">Update</span>
            <span id="update-version-badge" data-no-i18n="true" class="hidden px-1 bg-ink text-[#D49B2A] text-[10px]"></span>
            <span id="update-dot" class="hidden pz-update-dot absolute -top-1 -right-1 w-2.5 h-2.5 bg-rust border border-ink"></span>
          </button>
`);

// ---------------------------------------------------------------------------
// 5. Built-in browser: native <webview> (no X-Frame-Options blocks).
// ---------------------------------------------------------------------------
patch('browser viewport placeholder',
`            <iframe id="hdr-br-iframe" src="https://pilusprofile.web.app" class="w-full h-full border-0" sandbox="allow-scripts allow-same-origin allow-forms allow-popups"></iframe>
          </div>`,
`            <div id="hdr-br-placeholder" class="h-full flex items-center justify-center bg-paper font-mono text-[10px] uppercase tracking-widest text-inkMuted">Browser Bawaan PILUZERO // siap</div>
          </div>`);

patch('webview helpers',
`    function initDesktopBrowserBindings() {`,
`    // ---- Native <webview> engine for the built-in browser (desktop) ----
    const pzWv = { el: null, ready: false };
    const pzIsDesktop = () => !!(window.piluzeroDesktop && window.piluzeroDesktop.isDesktop);
    function pzGetWebview() {
      const vp = document.getElementById('hdr-br-viewport');
      return (vp && vp.querySelector('webview')) || null;
    }
    function pzWebviewNavigate(vp, url) {
      let wv = pzGetWebview();
      if (wv && pzWv.el === wv) {
        if (pzWv.ready) wv.loadURL(url).catch(() => {});
        else wv.setAttribute('src', url);
        return wv;
      }
      vp.innerHTML = '';
      wv = document.createElement('webview');
      wv.id = 'hdr-br-webview';
      wv.setAttribute('partition', 'persist:piluzero-browser');
      wv.setAttribute('allowpopups', '');
      wv.style.cssText = 'display:flex;width:100%;height:100%;border:0;background:#ffffff;';
      wv.setAttribute('src', url);
      pzWv.el = wv;
      pzWv.ready = false;
      wv.addEventListener('dom-ready', () => { pzWv.ready = true; });
      const syncUrl = (u) => {
        const inEl = document.getElementById('hdr-br-url');
        if (inEl && u && !String(u).startsWith('about:')) inEl.value = u;
      };
      wv.addEventListener('did-navigate', (e) => syncUrl(e.url));
      wv.addEventListener('did-navigate-in-page', (e) => { if (e.isMainFrame) syncUrl(e.url); });
      wv.addEventListener('did-fail-load', (e) => {
        if (e.isMainFrame && e.errorCode !== -3) showToast(\`Browser: gagal memuat (\${e.errorDescription || e.errorCode})\`, 'error');
      });
      vp.appendChild(wv);
      return wv;
    }
    function pzWaitWebviewStop(wv, timeoutMs) {
      return new Promise((resolve) => {
        let done = false;
        const finish = () => {
          if (done) return;
          done = true;
          clearTimeout(timer);
          wv.removeEventListener('did-stop-loading', finish);
          resolve();
        };
        const timer = setTimeout(finish, timeoutMs);
        wv.addEventListener('did-stop-loading', finish);
      });
    }
    function pzEnsureBrowserLoaded() {
      if (!pzIsDesktop()) return;
      const vp = document.getElementById('hdr-br-viewport');
      if (vp && !pzGetWebview()) pzWebviewNavigate(vp, (document.getElementById('hdr-br-url') || {}).value || 'https://pilusprofile.web.app');
    }
    async function pzWebviewRead(target) {
      const vp = document.getElementById('hdr-br-viewport');
      if (!vp || !pzIsDesktop()) return null;
      const norm = (u) => String(u || '').replace(/#.*$/, '').replace(/\\/+$/, '');
      let wv = pzGetWebview();
      let current = '';
      try { current = (wv && pzWv.ready) ? wv.getURL() : (wv ? wv.getAttribute('src') : ''); } catch (_) {}
      let navigated = false;
      if (!wv || norm(current) !== norm(target)) { wv = pzWebviewNavigate(vp, target); navigated = true; }
      if (navigated || !pzWv.ready) await pzWaitWebviewStop(wv, 25000);
      else { try { if (wv.isLoading()) await pzWaitWebviewStop(wv, 25000); } catch (_) {} }
      if (!pzWv.ready) return null;
      try {
        const res = await wv.executeJavaScript('({ url: location.href, title: document.title, text: document.body ? document.body.innerText.slice(0, 6000) : "" })');
        if (res && res.text) return { url: res.url || target, title: res.title || 'Web Page', text: res.text };
      } catch (_) {}
      return null;
    }
    function pzSyncDesktopPolicy() {
      const d = window.piluzeroDesktop;
      if (d && typeof d.setPolicy === 'function') {
        try { d.setPolicy({ permissions: Object.assign({}, getSystemPermissions()), execMode: state.execMode || 'auto' }); } catch (_) {}
      }
    }

    function initDesktopBrowserBindings() {`);

patch('perm toggle -> sync policy',
`          window.PILUZERO_PERMISSIONS = perms;
          safeSave(state);
          showToast(\`\${label}: \${perms[key] ? 'DIIZINKAN' : 'DINONAKTIFKAN'}\`);`,
`          window.PILUZERO_PERMISSIONS = perms;
          safeSave(state);
          pzSyncDesktopPolicy();
          showToast(\`\${label}: \${perms[key] ? 'DIIZINKAN' : 'DINONAKTIFKAN'}\`);`);

patch('exec mode -> sync policy',
`        if (autoRunChk) autoRunChk.checked = state.execMode !== 'ask';
        safeSave(state);
      };`,
`        if (autoRunChk) autoRunChk.checked = state.execMode !== 'ask';
        safeSave(state);
        pzSyncDesktopPolicy();
      };`);

patch('browser button loads webview',
`      if (hdrBrBtn) hdrBrBtn.addEventListener('click', () => { switchView('chat'); openRightDrawer('browser'); });`,
`      if (hdrBrBtn) hdrBrBtn.addEventListener('click', () => { switchView('chat'); openRightDrawer('browser'); pzEnsureBrowserLoaded(); });`);

patch('navHdrBrowser uses persistent webview',
`        if (window.piluzeroDesktop && window.piluzeroDesktop.isDesktop && vp) {
          vp.innerHTML = \`<webview src="\${escapeHtml(u)}" class="w-full h-full"></webview>\`;
        } else {`,
`        if (window.piluzeroDesktop && window.piluzeroDesktop.isDesktop && vp) {
          pzWebviewNavigate(vp, u);
        } else {`);

patch('back/fwd/reload use webview history',
`        document.getElementById('hdr-br-back').addEventListener('click', () => { if (hdrBrIdx > 0) { hdrBrIdx--; navHdrBrowser(hdrBrHist[hdrBrIdx], false); } });
        document.getElementById('hdr-br-fwd').addEventListener('click', () => { if (hdrBrIdx < hdrBrHist.length - 1) { hdrBrIdx++; navHdrBrowser(hdrBrHist[hdrBrIdx], false); } });
        document.getElementById('hdr-br-reload').addEventListener('click', () => navHdrBrowser(hdrUrlIn.value, false));`,
`        const liveWv = () => { const w = pzGetWebview(); return (w && pzWv.ready && pzWv.el === w) ? w : null; };
        document.getElementById('hdr-br-back').addEventListener('click', () => { const w = liveWv(); if (w) { if (w.canGoBack()) w.goBack(); return; } if (hdrBrIdx > 0) { hdrBrIdx--; navHdrBrowser(hdrBrHist[hdrBrIdx], false); } });
        document.getElementById('hdr-br-fwd').addEventListener('click', () => { const w = liveWv(); if (w) { if (w.canGoForward()) w.goForward(); return; } if (hdrBrIdx < hdrBrHist.length - 1) { hdrBrIdx++; navHdrBrowser(hdrBrHist[hdrBrIdx], false); } });
        document.getElementById('hdr-br-reload').addEventListener('click', () => { const w = liveWv(); if (w) { w.reload(); return; } navHdrBrowser(hdrUrlIn.value, false); });`);

patch('readPage reads live webview DOM',
`          const wv = document.querySelector('#hdr-br-viewport webview');
          if (wv && wv.executeJavaScript) {
            try {
              const txt = await wv.executeJavaScript('document.body ? document.body.innerText.slice(0, 6000) : ""');
              if (txt) return { url: target, title: 'Webview Page', text: txt };
            } catch (_) {}
          }`,
`          const live = await pzWebviewRead(target);
          if (live) return live;`);

patch('reader view: back to webview',
`            vp.innerHTML = \`<iframe id="hdr-br-iframe" src="\${escapeHtml(data.url)}" class="w-full h-full border-0" sandbox="allow-scripts allow-same-origin allow-forms allow-popups"></iframe>\`;
          });`,
`            if (pzIsDesktop()) { pzWv.el = null; pzWebviewNavigate(vp, data.url); return; }
            vp.innerHTML = \`<iframe id="hdr-br-iframe" src="\${escapeHtml(data.url)}" class="w-full h-full border-0" sandbox="allow-scripts allow-same-origin allow-forms allow-popups"></iframe>\`;
          });`);

patch('reader view clears webview handle',
`          vp.innerHTML = \`<div class="p-6 font-mono text-xs text-inkMuted bg-paper h-full">Memuat Reader Mode untuk \${escapeHtml(url)}...</div>\`;
          const data = await window.piluzeroBrowser.readPage(url);`,
`          const data = await window.piluzeroBrowser.readPage(url);
          pzWv.el = null; pzWv.ready = false;
          vp.innerHTML = \`<div class="p-6 font-mono text-xs text-inkMuted bg-paper h-full">Memuat Reader Mode untuk \${escapeHtml(url)}...</div>\`;`);

// ---------------------------------------------------------------------------
// 6. Device control slash commands (/cmd, /launch) via the native bridge.
//    (/run is already the JS sandbox command of the web app, so OS commands use /cmd.)
// ---------------------------------------------------------------------------
patch('/cmd & /launch commands',
`      if (txt === '/ls' || txt.startsWith('/ls ')) {`,
`      if (txt.startsWith('/cmd ') || txt.startsWith('/launch ')) {
        const isLaunch = txt.startsWith('/launch ');
        const arg = txt.slice(isLaunch ? 8 : 5).trim();
        const toolName = isLaunch ? 'device_launch_app' : 'device_run_command';
        const perms = getSystemPermissions();
        if (!perms.deviceControl) {
          toolResults.push({ tool: toolName, input: { target: arg }, output: { error: 'Izin Operasi & Kontrol Device dinonaktifkan di Params.' } });
        } else if (window.piluzeroDesktop && typeof window.piluzeroDesktop.runCommand === 'function') {
          try {
            const res = isLaunch ? await window.piluzeroDesktop.launchApp(arg) : await window.piluzeroDesktop.runCommand(arg);
            toolResults.push({ tool: toolName, input: { target: arg, mode: modeNow }, output: res });
          } catch (err) {
            toolResults.push({ tool: toolName, input: { target: arg }, output: { error: err.message } });
          }
        } else {
          toolResults.push({ tool: toolName, input: { target: arg }, output: { error: 'Kontrol device hanya tersedia di software desktop PILUZERO.' } });
        }
      }
      if (txt === '/ls' || txt.startsWith('/ls ')) {`);

patch('slash registry: /cmd /launch /ls /read /write',
`      { cmd: '/delegate ', usage: '/delegate Tugas A; Tugas B', desc: 'Jalankan sub-agent paralel dari daftar custom Agents.' }
    ];`,
`      { cmd: '/delegate ', usage: '/delegate Tugas A; Tugas B', desc: 'Jalankan sub-agent paralel dari daftar custom Agents.' },
      { cmd: '/ls ', usage: '/ls <folder>', desc: 'Desktop: daftar isi folder komputer (izin File & Folder).' },
      { cmd: '/read ', usage: '/read <path file>', desc: 'Desktop: baca isi file komputer (izin File & Folder).' },
      { cmd: '/write ', usage: '/write <path> | <isi>', desc: 'Desktop: tulis file ke komputer (approval sesuai mode).' },
      { cmd: '/cmd ', usage: '/cmd <perintah OS>', desc: 'Desktop: jalankan perintah OS (izin Kontrol Device, konfirmasi Tanya/Auto).' },
      { cmd: '/launch ', usage: '/launch <aplikasi | file | URL>', desc: 'Desktop: buka aplikasi, file, atau URL (izin Kontrol Device).' }
    ];`);

// WebGPU: Chromium ignores powerPreference on Windows and logs a console warning about it.
patch('webgpu adapter request (no powerPreference warning on Windows)',
  `const adapter = await navigator.gpu.requestAdapter({ powerPreference: 'high-performance' });`,
  `const adapter = await navigator.gpu.requestAdapter(/Windows/.test(navigator.userAgent) ? undefined : { powerPreference: 'high-performance' });`);

// Sketch whiteboard snapshots the canvas on every stroke (undo history) -> tell Chromium.
patch('sketch canvas willReadFrequently',
`      if (!modal || !canvas) return;
      const ctx = canvas.getContext('2d');`,
`      if (!modal || !canvas) return;
      const ctx = canvas.getContext('2d', { willReadFrequently: true });`);

// The desktop app is served from app://piluzero (not file:/localhost). It talks to 9Router / Ollama /
// any http://localhost endpoint directly (the main process removes CORS), so treat it as local.
patch('desktop counts as local runtime (ping / sync / chat to 9Router & Ollama)',
`    function isRunningLocally() {
      const p = window.location.protocol;
      const h = window.location.hostname;
      return p === 'file:' || h === 'localhost' || h === '127.0.0.1' || h === '0.0.0.0';
    }`,
`    function isRunningLocally() {
      if (window.piluzeroDesktop && window.piluzeroDesktop.isDesktop) return true;
      const p = window.location.protocol;
      const h = window.location.hostname;
      return p === 'file:' || h === 'localhost' || h === '127.0.0.1' || h === '0.0.0.0';
    }`);

patch('provider help text (desktop: no CORS, no Local Bridge needed)',
`                Endpoint <code class="font-mono">https://</code> publik langsung jalan di sini. Untuk <strong>9Router / Ollama lokal</strong> bebas CORS, unduh <strong>Local Bridge (.mjs)</strong> lalu jalankan <code class="font-mono">node run-piluzero.mjs</code>.`,
`                Software desktop PILUZERO terhubung langsung ke endpoint <code class="font-mono">https://</code> maupun <strong>9Router / Ollama lokal</strong> (<code class="font-mono">http://localhost</code>) tanpa blokir CORS — Local Bridge (.mjs) tidak diperlukan.`);

patch('connection diagnosis tip (desktop)',
`                  2) Jika diblokir CORS browser, klik <strong>Local Bridge (.mjs)</strong> di kanan atas, taruh sefolder dengan HTML ini, lalu jalankan <code>node run-piluzero.mjs</code> dan buka <code>http://localhost:3099</code>.`,
`                  2) Cek port &amp; path: 9Router <code>http://localhost:20128/v1</code>, Ollama <code>http://localhost:11434/v1</code>. Untuk Ollama, pastikan model sudah di-pull (<code>ollama pull qwen3:4b</code>).<br/>
                  3) Versi desktop tidak terkena CORS, jadi Local Bridge (.mjs) tidak diperlukan.`);

// Actionable hint on provider errors (401 = missing/wrong API key, network = server not running).
patch('provider error hint',
'        asstMsg.content = `Koneksi **${state.config.provider.toUpperCase()}** tertahan:\\n\\n> ${err.message}\\n\\nGunakan mode **Built-in Simulator** di tab **Providers & Deploy** untuk pengujian langsung di sini, atau masukkan endpoint publik \\`https://\\`.`;',
[
  "        const pzErrMsg = String(err && err.message || '');",
  '        const pzHint = /\\b(401|403)\\b|api key|unauthori[sz]ed|invalid_api_key/i.test(pzErrMsg)',
  "          ? 'Server menolak autentikasi — isi **API Key / Token** provider ini di tab **Providers & Deploy** (untuk 9Router: buat key di dashboard 9Router), lalu klik **Simpan Konfigurasi**.'",
  '          : /failed to fetch|ECONNREFUSED|ERR_CONNECTION|NetworkError|net::/i.test(pzErrMsg)',
  "            ? 'Server tidak bisa dihubungi — pastikan 9Router / Ollama sedang berjalan dan URL + port di **Providers & Deploy** benar (9Router: `http://localhost:20128/v1`, Ollama: `http://localhost:11434/v1`), lalu klik **Test Ping**.'",
  "            : /kosong|empty|stream error|api error|\\b(429|5\\d\\d)\\b|quota|rate.?limit|all (providers|models)|combo/i.test(pzErrMsg)",
  "              ? 'Semua provider di combo ini sedang gagal / habis kuota. Coba combo lain (mis. **best-fast**) atau cek status provider di dashboard 9Router, lalu kirim ulang.'",
  "              : 'Cek model / combo, URL endpoint, dan API key di tab **Providers & Deploy**, lalu klik **Test Ping**.';",
  '        asstMsg.content = `Koneksi **${state.config.provider.toUpperCase()}** tertahan:\\n\\n> ${pzErrMsg}\\n\\n${pzHint}`;'
].join('\n'));

// ---------------------------------------------------------------------------
// 6b. Desktop Agent Tools: the live model gets real computer access (agent loop in
//     desktop/agent-tools.js) + sturdier OpenAI-compatible parsing for reasoning combos.
// ---------------------------------------------------------------------------
patch('chat live call -> desktop agent loop',
"          const liveRes = await callLiveHttpsModel(payload, (partial) => {",
"          const liveRes = await (window.pzAgentTools ? (fn) => window.pzAgentTools.call(payload, asstMsg, fn) : (fn) => callLiveHttpsModel(payload, fn))((partial) => {");

// A streaming request the server takes but never starts answering (a router stuck on one provider) fails
// after pzNoResponseMs with err.pzNoResponse; callLiveHttpsModel then sends it once more without that limit
// (same as no_response_ms in core/piluzero_core/llm.py). Non-streaming answers start only once fully
// written, so they never get the limit.
patch('model request: no-response limit parameter',
"    async function callSingleModelRequest(url, modelName, messagesPayload, onDelta) {",
"    async function callSingleModelRequest(url, modelName, messagesPayload, onDelta, pzNoResponseMs) {");

patch('retry without sampling params when a reasoning model rejects them',
"      const res = await fetch(url, { method: 'POST', headers, body: JSON.stringify(body), signal: streamAbortController.signal });",
[
  "      const pzPost = async () => {",
  "        if (!(wantStream && pzNoResponseMs > 0)) return fetch(url, { method: 'POST', headers, body: JSON.stringify(body), signal: streamAbortController.signal });",
  "        const pzFuse = new AbortController();",
  "        const pzTimer = setTimeout(() => pzFuse.abort(), pzNoResponseMs);",
  "        try {",
  "          return await fetch(url, { method: 'POST', headers, body: JSON.stringify(body), signal: AbortSignal.any([streamAbortController.signal, pzFuse.signal]) });",
  "        } catch (pzE) {",
  "          if (pzFuse.signal.aborted && !streamAbortController.signal.aborted) {",
  "            const pzErr = new Error(`timeout: server belum mulai menjawab dalam ${Math.round(pzNoResponseMs / 1000)} detik`);",
  "            pzErr.pzNoResponse = true;",
  "            throw pzErr;",
  "          }",
  "          throw pzE;",
  "        } finally { clearTimeout(pzTimer); }",
  "      };",
  "      let res = await pzPost();",
  "      if (res.status === 400) {",
  "        const pzBadTxt = await res.clone().text().catch(() => '');",
  "        if (/temperature|top_p|max_tokens|unsupported|not supported/i.test(pzBadTxt)) {",
  "          delete body.temperature; delete body.top_p;",
  "          if (/max_tokens/i.test(pzBadTxt)) { body.max_completion_tokens = body.max_tokens; delete body.max_tokens; }",
  "          res = await pzPost();",
  "        }",
  "      }",
  // Images go only to models that report vision support; if the server still refuses them,
  // resend the same conversation as text instead of failing the chat.
  "      if (!res.ok && [400, 413, 415, 422].includes(res.status) && Array.isArray(body.messages) && body.messages.some((pzM) => Array.isArray(pzM.content))) {",
  "        const pzImgTxt = await res.clone().text().catch(() => '');",
  "        if (res.status === 413 || /image|vision|multimodal|image_url|content.*(type|array)|too large|payload/i.test(pzImgTxt)) {",
  "          body.messages = body.messages.map((pzM) => Array.isArray(pzM.content) ? { ...pzM, content: pzM.content.map((pzP) => pzP.type === 'text' ? pzP.text : '[gambar terlampir - model ini tidak menerima input gambar]').join('\\n') } : pzM);",
  "          res = await pzPost();",
  "        }",
  "      }"
].join('\n'));

patch('fallback chain: send again once when the server does not start answering',
"          return await callSingleModelRequest(chatUrl, candidateModel, messagesPayload, onDelta);",
[
  "          const pzFuseMs = Number(window.pzNoResponseMs) > 0 ? Number(window.pzNoResponseMs) : 90000;",
  "          try {",
  "            return await callSingleModelRequest(chatUrl, candidateModel, messagesPayload, onDelta, pzFuseMs);",
  "          } catch (pzE) {",
  "            if (!pzE || !pzE.pzNoResponse) throw pzE;",
  "            showToast(`${candidateModel} belum mulai menjawab dalam ${Math.round(pzFuseMs / 1000)} detik, dikirim ulang...`);",
  "            return await callSingleModelRequest(chatUrl, candidateModel, messagesPayload, onDelta);",
  "          }"
].join('\n'));

patch('SSE: track stream error events',
"        let fullReasoning = '';",
"        let fullReasoning = '';\n        let pzStreamErr = null;");

patch('SSE: capture error payloads',
"              const evt = JSON.parse(payload);",
"              const evt = JSON.parse(payload);\n              if (evt && evt.error && !(evt.choices && evt.choices.length)) pzStreamErr = evt.error;");

patch('SSE: accept delta.reasoning (OpenRouter / 9Router style)',
"                if (delta.reasoning_content) fullReasoning += delta.reasoning_content;",
"                if (delta.reasoning_content) fullReasoning += delta.reasoning_content;\n                else if (typeof delta.reasoning === 'string') fullReasoning += delta.reasoning;");

patch('SSE: surface stream errors instead of an empty reply',
"        const parsed = parseThinkBlocks(fullContent);",
[
  "        if (pzStreamErr && !fullContent) {",
  "          const pzE = new Error('Stream error: ' + (typeof pzStreamErr === 'string' ? pzStreamErr : (pzStreamErr.message || JSON.stringify(pzStreamErr))).slice(0, 220));",
  "          pzE.status = Number(pzStreamErr.code || pzStreamErr.status) || 502;",
  "          throw pzE;",
  "        }",
  "        const parsed = parseThinkBlocks(fullContent);"
].join('\n'));

patch('non-stream: SSE body fallback (routers that stream even when stream:false)',
"      const data = await res.json();\n      const msgObj = data.choices && data.choices[0] && data.choices[0].message;",
[
  "      const pzRawBody = await res.text();",
  "      let data;",
  "      try { data = JSON.parse(pzRawBody); } catch (pzJsonErr) {",
  "        let pzC = '', pzR = '', pzSErr = null;",
  "        pzRawBody.split('\\n').forEach((pzL) => {",
  "          pzL = pzL.trim();",
  "          if (!pzL.startsWith('data:')) return;",
  "          const pzP = pzL.slice(5).trim();",
  "          if (!pzP || pzP === '[DONE]') return;",
  "          try {",
  "            const pzE = JSON.parse(pzP);",
  "            if (pzE.error) pzSErr = pzE.error;",
  "            const pzCh = pzE.choices && pzE.choices[0];",
  "            const pzD = pzCh && (pzCh.delta || pzCh.message);",
  "            if (pzD) {",
  "              if (pzD.reasoning_content) pzR += pzD.reasoning_content; else if (typeof pzD.reasoning === 'string') pzR += pzD.reasoning;",
  "              if (pzD.content) pzC += pzD.content;",
  "            }",
  "          } catch (_) {}",
  "        });",
  "        if (!pzC && !pzR && !pzSErr) throw new Error('Respons server tidak valid: ' + pzRawBody.slice(0, 160));",
  "        data = (pzSErr && !pzC) ? { error: pzSErr } : { model: modelName, choices: [{ message: { role: 'assistant', content: pzC, reasoning_content: pzR } }] };",
  "      }",
  "      const msgObj = data.choices && data.choices[0] && data.choices[0].message;"
].join('\n'));

patch('non-stream: accept message.reasoning + error bodies',
"      const rawReasoning = (msgObj && msgObj.reasoning_content) || '';",
[
  "      if (!msgObj && data && data.error) {",
  "        const pzE = new Error('API error: ' + (typeof data.error === 'string' ? data.error : (data.error.message || JSON.stringify(data.error))).slice(0, 220));",
  "        pzE.status = Number(data.error.code || data.error.status) || 502;",
  "        throw pzE;",
  "      }",
  "      const rawReasoning = (msgObj && (msgObj.reasoning_content || (typeof msgObj.reasoning === 'string' ? msgObj.reasoning : ''))) || '';"
].join('\n'));

// Agent runs need room to write whole files in one reply: the agent loop raises the floor.
patch('max_tokens floor for agent runs (OpenAI-compatible)',
"        top_p: state.config.topP,\n        max_tokens: state.config.maxTokens,\n        stream: wantStream",
"        top_p: state.config.topP,\n        max_tokens: Math.max(Number(state.config.maxTokens) || 0, window.pzAgentMinTokens || 0) || state.config.maxTokens,\n        stream: wantStream");
patch('max_tokens floor for agent runs (Anthropic native)',
"body: JSON.stringify({ model: modelName, max_tokens: state.config.maxTokens, temperature: state.config.temperature,",
"body: JSON.stringify({ model: modelName, max_tokens: Math.max(Number(state.config.maxTokens) || 0, window.pzAgentMinTokens || 0) || state.config.maxTokens, temperature: state.config.temperature,");

// The browser permission also gates the agent's web search / page reading.
patch('perm label: Browser & Internet',
'<div class="font-mono text-[10px] font-semibold text-ink">Browser Eksternal</div>\n                  <div class="text-[10px] text-inkMuted leading-tight">Buka &amp; kendalikan browser sistem (Chrome/Edge)</div>',
'<div class="font-mono text-[10px] font-semibold text-ink">Browser &amp; Internet</div>\n                  <div class="text-[10px] text-inkMuted leading-tight">Browser sistem + web search &amp; baca halaman oleh agen</div>');
patch('perm toast label: Browser & Internet',
"bindPerm('perm-ext-browser-toggle', 'externalBrowser', 'Browser Eksternal');",
"bindPerm('perm-ext-browser-toggle', 'externalBrowser', 'Browser & Internet');");

// Tool results: one compact, collapsible "Aktivitas Agen" timeline per reply (desktop/agent-ui.js).
patch('tool results -> agent activity timeline',
"        const toolsHtml = (m.tools && m.tools.length) ? m.tools.map(tr => `",
"        const toolsHtml = (window.pzRenderTools && m.tools && m.tools.length) ? window.pzRenderTools(m) : (m.tools && m.tools.length) ? m.tools.map(tr => `");

// Tool cards: real status (OK / GAGAL / DITOLAK) instead of a fixed "OK".
patch('tool card status',
"              <span>Tool Executed // ${escapeHtml(tr.tool)}</span>\n              <span class=\"text-inkMuted\">OK</span>",
"              <span>Tool Executed // ${escapeHtml(tr.tool)}</span>\n              ${tr.output && tr.output.denied ? '<span class=\"text-rust\">DITOLAK</span>' : (tr.output && (tr.output.ok === false || tr.output.error)) ? '<span class=\"text-rust\">GAGAL</span>' : '<span class=\"text-inkMuted\">OK</span>'}");

// ---------------------------------------------------------------------------
// 6b. No emoji / pictographic glyphs anywhere in the UI: custom SVG icons instead
//     (same icon set as renderer/desktop/icons.js, which also guards text at runtime).
// ---------------------------------------------------------------------------
const { pzIcon } = require(path.join(root, 'renderer', 'desktop', 'icons.js'));
patch('glyph: sketch mode UI', '<option value="ui">UI Wireframe → HTML/Tailwind</option>', '<option value="ui">UI Wireframe ke HTML/Tailwind</option>');
patch('glyph: sketch mode diagram', '<option value="diagram">Diagram Blok / SCADA → Mermaid</option>', '<option value="diagram">Diagram Blok / SCADA ke Mermaid</option>');
patch('glyph: sketch mode circuit', '<option value="circuit">Sketsa Teknis / Rangkaian → Analisis</option>', '<option value="circuit">Sketsa Teknis / Rangkaian ke Analisis</option>');
patch('glyph: sketch send button', 'tracking-wider shrink-0">Kirim ke Sang Penjaga →</button>', `tracking-wider shrink-0 inline-flex items-center gap-1.5">Kirim ke Sang Penjaga ${pzIcon('arrow-right')}</button>`);
patchRegex('glyph: sketch send i18n', /^(\s*)'Kirim ke Sang Penjaga →': \[(.*)\],$/m, (_m, ind, vals) => `${ind}'Kirim ke Sang Penjaga': [${vals.replace(/ [→←]'/g, "'")}],`);
patch('glyph: browser back', 'title="Kembali">◀</button>', `title="Kembali">${pzIcon('chevron-left')}</button>`);
patch('glyph: browser forward', 'title="Maju">▶</button>', `title="Maju">${pzIcon('chevron-right')}</button>`);
patch('glyph: browser reload', 'title="Muat Ulang">↻</button>', `title="Muat Ulang">${pzIcon('rotate-cw')}</button>`);
patch('glyph: project card link', '<span class="font-mono text-[10px] text-inkMuted">↗</span>', `<span class="text-inkMuted">${pzIcon('arrow-up-right')}</span>`);
patch('glyph: snake game pad',
  '<button data-d="0,-1">▲</button><div></div><button data-d="-1,0">◀</button><button data-d="0,1">▼</button><button data-d="1,0">▶</button>',
  ['0,-1:tri-up', '-1,0:tri-left', '0,1:tri-down', '1,0:tri-right'].map((x) => { const [d, n] = x.split(':'); return `<button data-d="${d}" aria-label="${n.slice(4)}">${pzIcon(n, { size: '16px' })}</button>`; }).join('').replace('</button><button data-d="-1,0"', '</button><div></div><button data-d="-1,0"'));
patch('glyph: skill status text', 'aktif di **Agent Hub → Skills**', 'aktif di **Agent Hub / Skills**');
patch('glyph: huggingface detail link', 'uppercase">Detail ↗</a>', `uppercase inline-flex items-center gap-1">Detail ${pzIcon('arrow-up-right')}</a>`);
// Code block header: plain classes instead of :has() selectors (measured: :has() on every chat
// div cost ~40% of each renderChat — 136 ms vs 80 ms on a 120-message thread).
patch('code block header classes',
  '<div class="flex items-center justify-between px-3 py-1.5 bg-[#2A1F15] border-b border-[#463627] font-mono text-[10px] uppercase tracking-widest">\n              <span class="text-[#D49B2A]">${escapeHtml(blk.lang)}</span>\n              <div class="flex items-center gap-1.5">',
  '<div class="pz-code-head flex items-center justify-between px-3 py-1.5 bg-[#2A1F15] border-b border-[#463627] font-mono text-[10px] uppercase tracking-widest">\n              <span class="pz-code-lang text-[#D49B2A]">${escapeHtml(blk.lang)}</span>\n              <div class="pz-code-actions flex items-center gap-1.5">');
patch('thread search section class', '<!-- Search Conversations -->\n      <div class="px-3 pt-3 pb-2">', '<!-- Search Conversations -->\n      <div class="pz-thread-search px-3 pt-3 pb-2">');
patch('glyph: i18n ko conversion', "'15 kW → HP 즉시 변환'", "'15 kW를 HP로 즉시 변환'");

// ---------------------------------------------------------------------------
// 6c. Real AI only: no simulator, no demo models, no keyword-template replies.
//     Connection, detection, orchestrator phases, /delegate and cron live in
//     desktop/real-ai.js; these patches route the web app's code paths there.
// ---------------------------------------------------------------------------
patch('provider: simulator -> not connected',
"      { id: 'simulator', badge: 'SIM', protocol: 'sim', name: 'Simulator', endpoint: '', defaultModel: 'pilus-1.5-pro', fallback: 'pilus-1.5-pro, satri-4.0, sang-penjaga-r1' },",
"      { id: 'none', badge: 'OFF', protocol: 'none', name: 'Belum terhubung', endpoint: '', defaultModel: '', fallback: '' },");
patch('provider: 9Router on this computer',
"endpoint: 'https://your-9router-vps.example.com/v1/chat/completions', defaultModel: 'combo/pilus-auto', fallback: 'satri-4.0, qwen3-4b, claude-3.7-sonnet' },",
"endpoint: 'http://localhost:20128/v1/chat/completions', defaultModel: '', fallback: '' },");
patch('provider: Ollama on this computer + LM Studio',
"      { id: 'ollama', badge: 'OLL', protocol: 'openai', name: 'Ollama Local', endpoint: 'https://your-ollama-tunnel.example.com/v1/chat/completions', defaultModel: 'qwen3:4b', fallback: 'qwen3:4b, satri-4.0:latest, llama3.2:latest' },",
"      { id: 'ollama', badge: 'OLL', protocol: 'openai', name: 'Ollama Local', endpoint: 'http://localhost:11434/v1/chat/completions', defaultModel: '', fallback: '' },\n      { id: 'lmstudio', badge: 'LMS', protocol: 'openai', name: 'LM Studio', endpoint: 'http://localhost:1234/v1/chat/completions', defaultModel: '', fallback: '' },");
patchRegex('no demo model list', /    const DEFAULT_MODELS = \[\n[\s\S]*?\n    \];\n/,
  '    const DEFAULT_MODELS = []; // filled from the server that is really connected (desktop/real-ai.js)\n');
patch('agent Architect: uses the active model', "role: 'Web & Code Systems', model: 'pilus-1.5-pro',", "role: 'Web & Code Systems', model: '',");
patch('agent Electro-IoT: uses the active model', "role: '3-Phase, ESP32 & SCADA', model: 'satri-4.0',", "role: '3-Phase, ESP32 & SCADA', model: '',");
patch('agent QA: uses the active model', "role: 'Eval, Audit & Changelog', model: 'sang-penjaga-r1',", "role: 'Eval, Audit & Changelog', model: '',");
patch('agent card: model label', "${escapeHtml(ag.role)} · ${escapeHtml(ag.model)}</div>", "${escapeHtml(ag.role)} · ${escapeHtml(ag.model || 'model aktif')}</div>");
patch('agent toast: model label', "showToast(`Agent \"${ag.name}\" aktif (${ag.model})`);", "showToast(`Agent \"${ag.name}\" aktif (${ag.model || state.config.activeModel || 'model aktif'})`);");
patch('sample cron starts disabled (cron really runs now)',
"prompt: 'Kembalikan JSON ringkas status routing 9Router dan fallback chain hari ini.', enabled: true,",
"prompt: 'Kembalikan JSON ringkas status routing 9Router dan fallback chain hari ini.', enabled: false,");
patch('default state: not connected', "          provider: 'simulator',\n          activeModel: 'pilus-1.5-pro',", "          provider: 'none',\n          activeModel: '',");
patch('default state: no demo fallback chain', "          fallbackChain: 'satri-4.0, qwen3-4b, claude-3.7-sonnet',", "          fallbackChain: '',");
patch('missing provider -> not connected', "if (!state.config.provider) state.config.provider = 'simulator';", "if (!state.config.provider) state.config.provider = 'none';");
patch('toolkit sample data: real model ids', '{ model: "satri-4.0", ms: 280, tok: 145 },', '{ model: "llama3.2:3b", ms: 280, tok: 145 },');
patch('toolkit sample data: real model ids (2)', '{ model: "pilus-1.5-pro", ms: 410, tok: 310 },', '{ model: "gemma3:4b", ms: 410, tok: 310 },');
patch('toolkit json sample', '{"brand":"PILUZERO","model":"satri-4.0","router":"9router","fallback":["qwen3-4b","claude-3.7-sonnet"],"active":true}',
  '{"brand":"PILUZERO","model":"qwen3:4b","router":"9router","fallback":["llama3.2:3b"],"active":true}');

// Static labels that claimed a simulator / demo model.
patch('label: voice model', '<div id="voice-modal-model" class="font-serif text-2xl leading-none mt-0.5 text-ink">pilus-1.5-pro</div>', '<div id="voice-modal-model" class="font-serif text-2xl leading-none mt-0.5 text-ink">-</div>');
patch('label: nav mode badge', 'border border-borderCol">SIM</span>', 'border border-borderCol">OFF</span>');
patch('label: provider chip', 'border border-borderCol text-rust">SIM</span>', 'border border-borderCol text-rust">OFF</span>');
patch('label: active model', 'max-w-[130px] sm:max-w-[190px]">pilus-1.5-pro</span>', 'max-w-[130px] sm:max-w-[190px]">Belum terhubung</span>');
patch('label: picker provider', '<span id="picker-provider-label" class="text-rust">SIMULATOR</span>', '<span id="picker-provider-label" class="text-rust">BELUM TERHUBUNG</span>');
patch('label: composer hint', '<span id="composer-endpoint-hint">Provider: Built-in Simulator</span>', '<span id="composer-endpoint-hint">Provider: belum terhubung</span>');
patch('label: orchestrator engine', 'text-ink">ENGINE: SIMULATOR</span>', 'text-ink">ENGINE: BELUM TERHUBUNG</span>');
patch('label: config mode pill', 'border border-ink bg-surfaceAlt">SIMULATOR</span>', 'border border-ink bg-surfaceAlt">BELUM TERHUBUNG</span>');
patch('label: model id input', 'class="archival-input w-full px-3 py-2 text-xs font-mono" value="pilus-1.5-pro" />', 'class="archival-input w-full px-3 py-2 text-xs font-mono" value="" placeholder="ID model dari server, mis. best-fast atau qwen2.5:3b" />');
patch('label: fallback chain placeholder', 'placeholder="satri-4.0, qwen3-4b, claude-3.7-sonnet, llama-3.3-70b"', 'placeholder="Model cadangan dipisah koma (opsional)"');
patch('label: provider family', '9Router · Ollama · Simulator', '9Router · Ollama · LM Studio');
patch('model picker: honest provider hint',
"        state.config.provider === 'simulator'\n          ? 'Provider: Built-in Simulator (Siap 9Router / Ollama / HTTPS)'\n          : `Provider: ${preset.name} · ${state.config.activeModel}`;",
"        (window.pzAI && !window.pzAI.isConnected())\n          ? 'Provider: belum terhubung - gunakan Deteksi di atas kolom chat'\n          : `Provider: ${preset.name} · ${state.config.activeModel}`;");
patch('provider grid: no "not connected" tile',
"      document.getElementById('provider-preset-grid').innerHTML = getAllProviders().map(p => {",
"      document.getElementById('provider-preset-grid').innerHTML = getAllProviders().filter(p => p.id !== 'none').map(p => {");
patch('provider tile: detect + verify a real model',
"        state.config.apiKey = (state.config.providerKeys && state.config.providerKeys[p.id]) || '';\n        safeSave(state); renderModelConfigView(); renderModelPicker(); showToast(`Provider diatur ke ${p.name}`);",
"        state.config.apiKey = (state.config.providerKeys && state.config.providerKeys[p.id]) || '';\n        safeSave(state); renderModelConfigView(); renderModelPicker(); showToast(`Provider diatur ke ${p.name}`);\n        if (window.pzAI) window.pzAI.onProviderSelected(p);");
patchRegex('sync models: full real list with capabilities',
  /            arr\.slice\(0, 24\)\.forEach\(item => \{\n[\s\S]*?\n            \}\);\n/,
  [
    "            added = window.pzAI ? window.pzAI.mergeModels(arr, state.config.provider) : 0;",
    "            if (!state.config.activeModel && window.pzAI) {",
    "              const pzRanked = window.pzAI.rankModels({ id: state.config.provider, models: arr });",
    "              if (pzRanked[0]) { state.config.activeModel = pzRanked[0]; document.getElementById('cfg-model-id').value = pzRanked[0]; }",
    "            }",
    ""
  ].join('\n'));
patch('save config: no demo model fallback', "state.config.activeModel = document.getElementById('cfg-model-id').value.trim() || 'pilus-1.5-pro';", "state.config.activeModel = document.getElementById('cfg-model-id').value.trim() || '';");
patch('save config: verify the saved model for real', "        showToast('Konfigurasi provider tersimpan');", "        showToast('Konfigurasi provider tersimpan');\n        if (window.pzAI) window.pzAI.afterSave();");

// Chat: a real model answers, or the user is told plainly that none is connected.
patch('chat: live call only when a real model is configured',
"        const useLiveApi = state.config.provider !== 'simulator' && state.config.provider !== 'webgpu' && !isDirectSlash;",
"        const useLiveApi = !isDirectSlash && (window.pzAI ? window.pzAI.httpReady() : !['simulator', 'none', 'webgpu'].includes(state.config.provider));");
patch('chat: honest reply when no model is connected',
"        } else {\n          const sim = generateSimulatedReply(userMsg.content, currentFiles, toolResults);",
"        } else if (!isDirectSlash) {\n          asstMsg.content = window.pzAI ? window.pzAI.notConnectedReply() : 'Belum ada model AI yang terhubung.';\n          if (window.pzAI) window.pzAI.showSetup();\n        } else {\n          const sim = generateSimulatedReply(userMsg.content, currentFiles, toolResults);");
patchRegex('chat: local tool results shown at once (no fake typing delay)',
  /          await new Promise\(r => setTimeout\(r, 220\)\);\n[\s\S]*?            asstMsg\.content = sim\.content;\n          \}\n/,
  '          ttftMs = Math.round(performance.now() - tStart);\n          asstMsg.content = sim.content;\n          asstMsg.pzLocal = true;\n');
patch('chat: not-connected reply is not a model run',
"          asstMsg.content = window.pzAI ? window.pzAI.notConnectedReply() : 'Belum ada model AI yang terhubung.';",
"          asstMsg.content = window.pzAI ? window.pzAI.notConnectedReply() : 'Belum ada model AI yang terhubung.';\n          asstMsg.pzLocal = true;");
patch('chat: WebGPU-not-loaded reply is not a model run',
"          if (!localAiState.engine) {\n            asstMsg.content = `**WebGPU Local AI** belum dimuat",
"          if (!localAiState.engine) {\n            asstMsg.pzLocal = true;\n            asstMsg.content = `**WebGPU Local AI** belum dimuat");
patch('chat: connection error is not a model run',
"        showToast('Endpoint belum dapat diakses', 'error');\n      } finally {",
"        asstMsg.pzLocal = true;\n        showToast('Endpoint belum dapat diakses', 'error');\n      } finally {");
// Stop button: the text the model already wrote stays, marked as stopped — not a "connection" error.
patch('chat: Stop keeps the partial answer (1/2)',
"        const pzErrMsg = String(err && err.message || '');",
"        if (err && err.name === 'AbortError' && streamCancelFlag) {\n" +
"          const pzSoFar = String(asstMsg.content || '').trim();\n" +
"          asstMsg.content = (pzSoFar ? pzSoFar + '\\n\\n' : '') + '_Dihentikan._';\n" +
"        } else {\n" +
"        const pzErrMsg = String(err && err.message || '');");
patch('chat: Stop keeps the partial answer (2/2)',
"        asstMsg.pzLocal = true;\n        showToast('Endpoint belum dapat diakses', 'error');\n      } finally {",
"        asstMsg.pzLocal = true;\n        showToast('Endpoint belum dapat diakses', 'error');\n        }\n      } finally {");
patch('chat: telemetry only for real model output (no 150 ms floor)',
"        const totalSec = Math.max(0.15, (performance.now() - tStart) / 1000);\n        const tokens = estimateTokens(asstMsg.content);\n        asstMsg.streaming = false;\n        asstMsg.telemetry = { ttftMs: ttftMs || Math.round(totalSec * 1000), tokens, tps: Math.round(tokens / totalSec) };\n        recordTelemetry('Chat', asstMsg.model || state.config.activeModel, asstMsg.telemetry.ttftMs, tokens, asstMsg.telemetry.tps);",
[
  "        const totalSec = Math.max(0.001, (performance.now() - tStart) / 1000);",
  "        const tokens = estimateTokens(asstMsg.content);",
  "        asstMsg.streaming = false;",
  "        if (asstMsg.pzLocal) {",
  "          asstMsg.telemetry = null; // no model ran: there is no TTFT or tok/s to report",
  "        } else {",
  "          asstMsg.telemetry = { ttftMs: ttftMs || Math.round(totalSec * 1000), tokens, tps: Math.round(tokens / totalSec) };",
  "          recordTelemetry('Chat', asstMsg.model || state.config.activeModel, asstMsg.telemetry.ttftMs, tokens, asstMsg.telemetry.tps);",
  "        }"
].join('\n'));
patch('chat: images go to vision models',
"          const liveRes = await (window.pzAgentTools ? (fn) => window.pzAgentTools.call(payload, asstMsg, fn) : (fn) => callLiveHttpsModel(payload, fn))((partial) => {",
"          if (window.pzAI) window.pzAI.withImages(payload, currentFiles);\n          const liveRes = await (window.pzAgentTools ? (fn) => window.pzAgentTools.call(payload, asstMsg, fn) : (fn) => callLiveHttpsModel(payload, fn))((partial) => {");

// Local tools keep their real results; every keyword template after them is removed.
patch('local tool formatter heading', '    // ---------- BUILT-IN SIMULATOR ENGINE ----------', '    // ---------- LOCAL TOOL RESULT FORMATTER (real local tool output only; no simulated replies) ----------');
patch('local tool reasoning line',
"        `Routing aktif: ${state.config.provider.toUpperCase()} -> ${model} (temp=${state.config.temperature}).`,",
"        'Alat lokal dijalankan langsung di perangkat ini (tanpa model AI).',");
patchRegex('/delegate result: real sub-agent answers',
  /        if \(hitTool\.tool === 'delegate_task'\) \{\n[\s\S]*?\n        \}\n/,
  "        if (hitTool.tool === 'delegate_task') {\n          return { reasoning, content: window.pzAI ? window.pzAI.formatDelegate(hitTool.output) : JSON.stringify(hitTool.output) };\n        }\n");
patchRegex('remove keyword-template replies',
  /\n      if \(forceJson && !lower\.includes\('html'\) && !lower\.includes\('komponen'\)\) \{[\s\S]*?\n    \}\n\n    \/\/ ---------- 9ROUTER \/ OLLAMA \/ OPENAI-COMPATIBLE CLIENT ----------/,
  [
    '',
    '      // No keyword templates: anything that is not a local tool result needs a real model.',
    "      return { reasoning, content: toolResults.length ? '### Hasil alat lokal\\n\\n```json\\n' + JSON.stringify(toolResults.map(t => ({ tool: t.tool, input: t.input, output: t.output })), null, 2).slice(0, 8000) + '\\n```' : (window.pzAI ? window.pzAI.notConnectedReply() : 'Belum ada model AI yang terhubung.') };",
    '    }',
    '',
    '    // ---------- 9ROUTER / OLLAMA / OPENAI-COMPATIBLE CLIENT ----------'
  ].join('\n'));
patchRegex('/delegate: real parallel sub-agent model calls',
  /      \} else if \(txt\.startsWith\('\/delegate '\)\) \{\n[\s\S]*?toolResults\.push\(\{ tool: 'delegate_task', input: \{ parallel_workers: workers\.length \}, output: \{ workers \} \}\);/,
  [
    "      } else if (txt.startsWith('/delegate ')) {",
    "        const pzSubtasks = txt.slice(10).split(';').map(x => x.trim()).filter(Boolean);",
    "        const pzDel = window.pzAI ? await window.pzAI.delegate(pzSubtasks) : { error: 'Modul AI belum siap.', workers: [] };",
    "        toolResults.push({ tool: 'delegate_task', input: { parallel_workers: pzSubtasks.length, subtasks: pzSubtasks }, output: pzDel });"
  ].join('\n'));

// Eval Bench + A/B Arena: real model calls and real latency only.
patchRegex('arena: real model calls only',
  /        if \(state\.config\.provider !== 'simulator' && \(isRunningLocally\(\) \|\| !isLocalOrPlainHttp\(state\.config\.endpointUrl\)\)\) \{\n          try \{\n            const res = await callLiveHttpsModel\(\[[\s\S]*?\n        const ms = Math\.max\(60, Math\.round\(performance\.now\(\) - t0\)\);/,
  [
    '        try {',
    '          const res = await window.pzAI.complete([',
    "            { role: 'system', content: buildEffectiveSystemPrompt(persona.prompt) },",
    "            { role: 'user', content: prompt }",
    '          ], { model: modelId });',
    "          content = res.content || '';",
    "        } catch (e) { content = 'ERROR: ' + e.message; }",
    '        const ms = Math.max(1, Math.round(performance.now() - t0));'
  ].join('\n'));
patchRegex('eval: real model calls only',
  /      if \(state\.config\.provider !== 'simulator' && \(isRunningLocally\(\) \|\| !isLocalOrPlainHttp\(state\.config\.endpointUrl\)\)\) \{\n        try \{\n          const evalRes[\s\S]*?\n      const ms = Math\.max\(80, Math\.round\(performance\.now\(\) - t0\)\);/,
  [
    '      try {',
    '        const evalRes = await window.pzAI.complete([',
    "          { role: 'system', content: buildEffectiveSystemPrompt() },",
    "          { role: 'user', content: ev.prompt }",
    '        ]);',
    "        out = evalRes.content || '';",
    "      } catch (e) { out = 'ERROR: ' + e.message; }",
    '      const ms = Math.max(1, Math.round(performance.now() - t0));'
  ].join('\n'));
patch('arena selectors: no crash without models',
"      const prevA = mA.value || state.models[0].id;\n      const prevB = mB.value || (state.models[1] ? state.models[1].id : state.models[0].id);\n      const modelOpts = state.models.map(m => `<option value=\"${escapeHtml(m.id)}\">${escapeHtml(m.id)}</option>`).join('');",
"      const pzArenaModels = state.models.length ? state.models : [{ id: state.config.activeModel || '' }];\n      const prevA = mA.value || pzArenaModels[0].id;\n      const prevB = mB.value || (pzArenaModels[1] ? pzArenaModels[1].id : pzArenaModels[0].id);\n      const modelOpts = pzArenaModels.map(m => `<option value=\"${escapeHtml(m.id)}\">${escapeHtml(m.id || 'Belum ada model terhubung')}</option>`).join('');");

// Mission Orchestrator: four real model phases (plan -> design -> build -> QA) with automatic checks.
patch('orchestrator: phase models from the connected server',
"    function selectBestModelForPhase(phaseId, goal) {\n",
"    function selectBestModelForPhase(phaseId, goal) {\n      if (window.pzAI) return window.pzAI.modelForPhase(phaseId, goal);\n");
patch('orchestrator: reset failure flags', "      orchState.cancelled = false;\n", "      orchState.cancelled = false;\n      orchState.failed = false;\n      orchState.qaFailed = false;\n");
patchRegex('orchestrator: every phase is a real model call',
  /          let stepOut = '';\n          if \(state\.config\.provider === 'webgpu' && localAiState\.engine && i === 2\) \{[\s\S]*?\n          outputs\.push\(\{ title: st\.title, agent: st\.agent, text: stepOut \}\);\n          st\.status = 'VERIFIED';\n          renderOrchSteps\(\);\n          appendOrchLog\('VERIFIED', /,
  [
    '          const pzStep = await window.pzAI.orchestratorStep(i, st, goal, outputs);',
    '          if (orchState.cancelled) break;',
    "          const stepOut = pzStep.text || '';",
    '          if (pzStep.failed) {',
    "            st.status = 'FAILED';",
    '            renderOrchSteps();',
    "            appendOrchLog('GAGAL', pzStep.reason, '#B04125');",
    '            orchState.failed = true;',
    '            orchState.cancelled = true;',
    '            break;',
    '          }',
    '          outputs.push({ title: st.title, agent: st.agent, text: stepOut });',
    "          st.status = pzStep.verdict === 'fail' ? 'FAILED' : 'VERIFIED';",
    '          renderOrchSteps();',
    "          appendOrchLog(pzStep.verdict === 'fail' ? 'QA GAGAL' : 'VERIFIED', "
  ].join('\n'));
patch('orchestrator: honest completion badge',
"          document.getElementById('orch-phase-badge').textContent = 'MISSION COMPLETE';\n          appendOrchLog('DONE', 'Seluruh tahap misi berhasil diverifikasi. Walkthrough & Artifact siap!', '#39FF14');",
"          document.getElementById('orch-phase-badge').textContent = orchState.qaFailed ? 'QA: PERLU PERBAIKAN' : 'MISSION COMPLETE';\n          appendOrchLog(orchState.qaFailed ? 'QA' : 'DONE', orchState.qaFailed ? 'Misi selesai, tetapi Verification Gate menemukan masalah - lihat catatan QA di walkthrough.' : 'Seluruh tahap lulus verifikasi. Walkthrough & Artifact siap!', orchState.qaFailed ? '#B04125' : '#39FF14');");
patch('orchestrator: failed vs stopped',
"          document.getElementById('orch-phase-badge').textContent = 'STOPPED';\n          appendOrchLog('STOPPED', 'Eksekusi misi dihentikan pengguna.', '#B04125');",
"          document.getElementById('orch-phase-badge').textContent = orchState.failed ? 'MISSION FAILED' : 'STOPPED';\n          if (!orchState.failed) appendOrchLog('STOPPED', 'Eksekusi misi dihentikan pengguna.', '#B04125');\n          setAgentMood('idle');");
patch('orchestrator: FAILED step style',
"          : (st.status === 'RUNNING' ? 'bg-rust text-surface border-ink' : 'bg-surfaceAlt text-inkMuted border-borderCol');",
"          : (st.status === 'RUNNING' ? 'bg-rust text-surface border-ink' : (st.status === 'FAILED' ? 'bg-surface text-rust border-rust' : 'bg-surfaceAlt text-inkMuted border-borderCol'));");

// Telegram: the in-app command runner is real (same handler as the bot), so call it that.
patch('remote: local command runner title', 'Uji Simulasi Perintah Telegram (Tanpa Token)', 'Jalankan Perintah Remote di Aplikasi Ini (Tanpa Telegram)');
patch('remote: local command runner button', 'uppercase">Simulasikan</button>', 'uppercase">Jalankan</button>');
patch('remote: listener hint', '(atau gunakan tombol Simulasikan)', '(atau jalankan perintah langsung di aplikasi)');
patch('remote: local run label + toast',
"        await handleIncomingRemoteCommand(cmd, 'TG-SIM');\n        showToast('Perintah simulasi Telegram dieksekusi');",
"        await handleIncomingRemoteCommand(cmd, 'LOKAL');\n        showToast('Perintah remote dijalankan di aplikasi ini');");
patch('remote: empty log text', 'Uji perintah simulasi atau aktifkan Telegram Listener.', 'Jalankan perintah lokal atau aktifkan Telegram Listener.');

// LAN remote (desktop/remote-lan.js + src/remote-server.js): a real server, a strong token, honest card text.
patchRegex('remote: 96-bit pairing token (was 6 chars of Math.random)',
  /'PZ-' \+ Math\.random\(\)\.toString\(36\)\.slice\(2, 8\)\.toUpperCase\(\)/g,
  "('PZ-' + Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => b.toString(16).padStart(2, '0')).join('').toUpperCase())");
patch('remote: reset token updates the LAN server, token not shown in full',
  "        renderRemoteQR();\n        pushRemoteLog('QR', `Token pairing diperbarui: ${state.remote.pairToken}`, 'OK');\n        showToast(`Token baru: ${state.remote.pairToken}`);",
  "        renderRemoteQR();\n        if (window.pzRemote) window.pzRemote.tokenChanged();\n        pushRemoteLog('QR', `Token pairing baru (...${state.remote.pairToken.slice(-4)}); HP yang lama harus scan ulang QR`, 'OK');\n        showToast('Token pairing baru dibuat. HP yang sudah terhubung harus scan ulang QR.');");
patch('remote: preview toast without token',
  "        showToast(`Mode Remote Chat aktif (Pair: ${state.remote.pairToken})`);",
  "        showToast('Mode Remote Chat aktif');");
patch('remote: tunnel field label', 'mb-1">Host URL (LAN IP / Tunnel HTTPS)</label>', 'mb-1">URL Tunnel HTTPS (opsional)</label>');
patch('remote: tunnel field placeholder',
  'placeholder="https://piluzero.domain-anda.com atau http://192.168.1.10:3099"',
  'placeholder="Kosongkan untuk Wi-Fi yang sama; isi bila memakai tunnel ke port server LAN"');
patch('remote: LAN server status line',
  '                    <div>\n                      <div class="font-mono text-[10px] uppercase tracking-widest text-inkMuted mb-1">Direct Remote Chat URL</div>',
  '                    <div id="qr-lan-status" class="font-mono text-[10px] uppercase tracking-widest text-inkMuted">Server LAN mati</div>\n                    <div>\n                      <div class="font-mono text-[10px] uppercase tracking-widest text-inkMuted mb-1">Direct Remote Chat URL</div>');
patch('remote: LAN server toggle button',
  '                      <button id="qr-copy-link-btn" class="archival-btn px-2.5 py-1.5 font-mono text-[10px] uppercase">Salin Link</button>',
  '                      <button id="qr-lan-toggle-btn" class="archival-btn-ink px-2.5 py-1.5 font-mono text-[10px] uppercase">Aktifkan Server LAN</button>\n                      <button id="qr-copy-link-btn" class="archival-btn px-2.5 py-1.5 font-mono text-[10px] uppercase">Salin Link</button>');
patch('remote: preview button is secondary',
  'class="archival-btn-ink px-2.5 py-1.5 font-mono text-[10px] uppercase">Preview Remote Chat</button>',
  'class="archival-btn px-2.5 py-1.5 font-mono text-[10px] uppercase">Preview Remote Chat</button>');
patch('remote: honest pairing instructions',
  'dalam tampilan remote minimalis. Jalankan <code class="font-mono">node run-piluzero.mjs</code> agar link LAN lokal otomatis bisa diakses dari HP satu Wi-Fi.',
  'dalam tampilan remote minimalis. Klik <strong>Aktifkan Server LAN</strong>, lalu scan dari HP yang terhubung ke Wi-Fi yang sama. Perintah dari HP dijalankan agen di komputer ini (kartu persetujuan tetap muncul di sini) dan jawabannya dikirim balik ke HP. Saat pertama aktif, Windows bisa meminta izin firewall: pilih jaringan <em>Private</em>. Pakai hanya di Wi-Fi pribadi.');
// Boot intro: it is drawn with requestAnimationFrame, which Windows pauses while the window is covered by
// another window or minimised. Once the app is ready, never keep the studio locked behind a paused intro.
patch('intro: finish even when the window is covered (rAF paused)',
  "          pzIntroState.stageText = 'PILUZERO STUDIO SIAP!';\n",
  "          pzIntroState.stageText = 'PILUZERO STUDIO SIAP!';\n          const pzReadyAt = Date.now();\n          const pzIntroGuard = setInterval(() => {\n            if (!pzIntroState.active) { clearInterval(pzIntroGuard); return; }\n            if (document.visibilityState === 'hidden' || Date.now() - pzReadyAt > 9000) { clearInterval(pzIntroGuard); finishPzIntro(); }\n          }, 400);\n");
// Voice dictation (desktop/voice.js): microphone -> Whisper / audio model of the connected server.
patch('voice: mic button title', 'title="Dikte Suara (Web Speech API)"', 'title="Dikte suara: rekam mikrofon lalu transkripsi dengan model Whisper / audio dari server yang terhubung"');
patch('voice: studio hint', 'Klik "Mulai Bicara" atau kirim uji suara di bawah.', 'Klik "Mulai Bicara", bicara, lalu klik "Selesai Bicara". Atau ketik di kolom bawah.');
patch('remote: no placeholder LAN address in the web fallback',
  "          base = 'http://192.168.1.10:3099/';",
  "          return ''; // desktop: desktop/remote-lan.js builds the real LAN link");
patch('remote: no fake QR pattern when the QR library is missing',
  "      // Deterministic offline visual fallback matrix when CDN unavailable\n",
  "      box.innerHTML = '<div class=\"px-3 text-center font-mono text-[10px] uppercase text-inkMuted\">Pustaka QR tidak termuat</div>';\n      return;\n");

// Auto-Spec: real RAM / CPU / GPU / VRAM from Windows (browsers cap RAM at 8 GB and hide VRAM).
patch('hardware: real spec from the OS',
"      hw.cores = navigator.hardwareConcurrency || 4;\n      if (typeof navigator.deviceMemory === 'number' && navigator.deviceMemory > 0) {\n        hw.ramGb = navigator.deviceMemory;\n        hw.ramExact = true;\n      } else {",
[
  "      hw.cores = navigator.hardwareConcurrency || 4;",
  "      let pzSpec = null;",
  "      try { pzSpec = window.piluzeroDesktop && window.piluzeroDesktop.systemSpec ? await window.piluzeroDesktop.systemSpec() : null; } catch (_) { pzSpec = null; }",
  "      if (pzSpec && pzSpec.ramGb) {",
  "        hw.ramGb = Math.round(pzSpec.ramGb);",
  "        hw.ramExactGb = pzSpec.ramGb;",
  "        hw.ramExact = true;",
  "        hw.cores = pzSpec.cpuThreads || hw.cores;",
  "        hw.cpuModel = pzSpec.cpuShort || pzSpec.cpuModel || '';",
  "        hw.osGpuName = pzSpec.gpuName || '';",
  "        hw.vramGb = pzSpec.vramGb || 0;",
  "        hw.discreteGpu = !!pzSpec.discreteGpu;",
  "        hw.gpus = pzSpec.gpus || [];",
  "      } else if (typeof navigator.deviceMemory === 'number' && navigator.deviceMemory > 0) {",
  "        hw.ramGb = navigator.deviceMemory;",
  "        hw.ramExact = false;",
  "      } else {"
].join('\n'));
patch('hardware: OS GPU name + VRAM',
"      // Classify Device Tier & Auto-Select Best Model\n      const isDiscrete = /rtx|gtx|radeon rx|apple m[1-4]|arc a|quadro/i.test(hw.gpuName);\n      if (hw.webgpuAvailable && (hw.ramGb >= 16 || (isDiscrete && hw.maxBufferGb >= 1.5))) {",
[
  "      if (hw.osGpuName) hw.gpuName = hw.osGpuName + (hw.vramGb ? ` · ${hw.vramGb} GB VRAM` : '') + (hw.webgpuAvailable ? '' : ' (tanpa WebGPU)');",
  "      // Classify Device Tier & Auto-Select Best Model (real VRAM when the OS reports it)",
  "      const isDiscrete = hw.discreteGpu === true || /rtx|gtx|radeon rx|apple m[1-4]|arc a|quadro/i.test(hw.gpuName);",
  "      if (hw.webgpuAvailable && (hw.ramGb >= 16 || (isDiscrete && (hw.vramGb ? hw.vramGb >= 6 : hw.maxBufferGb >= 1.5)))) {"
].join('\n'));
patch('hardware: exact RAM label',
"      if (rcEl) rcEl.textContent = `${hw.ramExact ? '' : '~'}${hw.ramGb} GB RAM · ${hw.cores} Threads`;",
"      if (rcEl) { rcEl.textContent = `${hw.ramExact ? (hw.ramExactGb || hw.ramGb) : '~' + hw.ramGb} GB RAM · ${hw.cores} Threads`; rcEl.title = hw.cpuModel || ''; }");

// Sketch-to-Code: real image analysis + exact shape geometry for the model.
patch('sketch send: async',
"      document.getElementById('sketch-send-btn').addEventListener('click', () => {",
"      document.getElementById('sketch-send-btn').addEventListener('click', async () => {");
patch('sketch send: real geometry + real image analysis',
"          content: `[Whiteboard Sketch PNG · mode=${mode} · strokes=${sketchState.shapes.length} · labels=${sketchState.labels.join(', ') || 'none'}]`,\n          isImage: true,\n          dataUrl,\n          vision: { width: canvas.width, height: canvas.height, sceneHint: `Whiteboard sketch (${mode})`, brightnessPct: 92, contrast: 'High', dominantColors: ['#FAF5EC', sketchState.color], brightestRegion: 'Canvas Paper', darkestRegion: 'Ink Strokes' }",
"          content: window.pzAI ? window.pzAI.describeSketch(canvas, mode) : `[Whiteboard Sketch PNG · mode=${mode}]`,\n          isImage: true,\n          dataUrl,\n          vision: await analyzeImageDataUrl(dataUrl, fname)");

// Built-in browser tags: <browser_open> only shows a page to the user (nothing is read back to the model),
// so the prompt says exactly that, and a reply made only of an action tag never leaves an empty bubble.
patch('browser tags: honest prompt',
'Kamu bebas membuka atau membaca halaman dengan menyertakan <browser_open url="https://..." /> atau <browser_read url="https://..." />.',
'Kamu bisa menampilkan halaman ke pengguna di browser bawaan dengan <browser_open url="https://..." />. Tag ini hanya membuka halaman untuk dilihat pengguna; isinya tidak dikirim balik kepadamu${state.tools.desktopAgent !== false && window.pzAgentTools ? \' (untuk membaca isi halaman, pakai alat pz_fetch)\' : \'\'}.');
patch('browser tags: remember the opened url',
"        if (!isDirectSlash && asstMsg.content && window.piluzeroBrowser) {",
"        let pzOpenedUrl = '';\n        if (!isDirectSlash && asstMsg.content && window.piluzeroBrowser) {");
patch('browser tags: opened url',
"            window.piluzeroBrowser.open(boMatch[1]);",
"            window.piluzeroBrowser.open(boMatch[1]);\n            pzOpenedUrl = boMatch[1];");
patch('reply made only of action tags: say what was done',
"        registerArtifactsFromContent(asstMsg.content, thread.title);",
[
  "        // A reply that was only an action tag (<browser_open>, <skill_create>) would otherwise leave an empty bubble.",
  "        if (!isDirectSlash && !String(asstMsg.content || '').trim()) {",
  "          const pzDid = [];",
  "          if (pzOpenedUrl) pzDid.push(`membuka ${pzOpenedUrl} di browser bawaan`);",
  "          (asstMsg.tools || []).filter((t) => t && t.tool === 'hermes_auto_skill' && t.output).forEach((t) => pzDid.push(`skill \"${t.output.skill}\" ${t.output.action === 'created' ? 'dibuat' : 'diperbarui'} (Hermes Auto-Learn)`));",
  "          asstMsg.content = pzDid.length ? '_Sang Penjaga ' + pzDid.join(', ') + '._' : '_Model tidak mengirim jawaban teks._';",
  "        }",
  "        registerArtifactsFromContent(asstMsg.content, thread.title);"
].join('\n'));

// ---------------------------------------------------------------------------
// 7. Desktop add-on scripts (auto-update modal + policy bootstrap).
// ---------------------------------------------------------------------------
patchEdge('desktop scripts before </body>', '</body>',
`  <script src="desktop/icons.js"></script>
  <script src="desktop/desktop-ui.js"></script>
  <script src="desktop/agent-tools.js"></script>
  <script src="desktop/approval-ui.js"></script>
  <script src="desktop/agent-ui.js"></script>
  <script src="desktop/real-ai.js"></script>
  <script src="desktop/remote-lan.js"></script>
  <script src="desktop/voice.js"></script>
  <script src="desktop/stream-render.js"></script>
  <script src="desktop/layout-guard.js"></script>
  <script src="desktop/core-client.js"></script>
</body>`, 'last');

// ---------------------------------------------------------------------------
// 8. Brand name: the product is called PILUSZERO (since v1.1.3). The source HTML (read-only) still says PILUZERO,
//    so every visible "PILUZERO" is renamed here, after all anchors above have matched. Technical names keep the
//    old spelling: PILUZERO_* globals/env vars, PILUZERO-MEMORY.md, the "PILUZERO Workspace" folder and
//    PILUZERO.exe (install folder and user data stay where they are, so updates and saved data keep working).
// ---------------------------------------------------------------------------
// The header wordmark and the intro animations spell the name in pieces ("PILU" + rust italic "ZERO", or one letter
// at a time with ZERO in rust), so they are renamed here explicitly: PILUS + ZERO, nine letters, ZERO = letters 5-8.
patch('brand: header wordmark PILUS + ZERO',
  '<span>PILU</span><span class="italic text-rust">ZERO</span>',
  '<span>PILUS</span><span class="italic text-rust">ZERO</span>');
patch('brand: intro wordmark letters (same letter spacing as the 8-letter name)',
  "      const chars = ['P', 'I', 'L', 'U', 'Z', 'E', 'R', 'O'];\n      const fontSize = Math.min(w * 0.105, h * 0.195);\n      const span = Math.min(w * 0.60, fontSize * 5.0);",
  "      const chars = ['P', 'I', 'L', 'U', 'S', 'Z', 'E', 'R', 'O'];\n      const fontSize = Math.min(w * 0.105, h * 0.195);\n      const span = Math.min(w * 0.60, fontSize * 5.0) * (chars.length - 0.6) / 7.4;");
patch('brand: intro wordmark rust underline under ZERO',
  'const zStart = sx + 4 * sp - sp * 0.42, zEnd = sx + 7 * sp + sp * 0.42;',
  'const zStart = sx + 5 * sp - sp * 0.42, zEnd = sx + 8 * sp + sp * 0.42;');
patch('brand: intro wordmark ZERO in rust',
  'ctx.fillStyle = idx >= 4 ? pal.rust : pal.ink;',
  'ctx.fillStyle = idx >= 5 ? pal.rust : pal.ink;');
patch('brand: intro split-flap letters',
  "        const chars = ['P', 'I', 'L', 'U', 'Z', 'E', 'R', 'O'];\n        const alpha = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';",
  "        const chars = ['P', 'I', 'L', 'U', 'S', 'Z', 'E', 'R', 'O'];\n        const alpha = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';");
patch('brand: intro split-flap ZERO in rust',
  "ctx.fillStyle = (locked && idx >= 4) ? pal.rust : '#16120E';",
  "ctx.fillStyle = (locked && idx >= 5) ? pal.rust : '#16120E';");

let brandRenamed = 0;
html = html.replace(/PILUZERO(?![A-Za-z0-9_]|-MEMORY|\.exe| Workspace)/g, () => { brandRenamed++; return 'PILUSZERO'; });
if (brandRenamed < 50) {
  console.error(`[patch] FAILED: brand rename hit only ${brandRenamed} places (the source HTML changed?)`);
  process.exit(1);
}
console.log(`[patch] brand: ${brandRenamed} x PILUZERO -> PILUSZERO`);

fs.writeFileSync(out, html);
console.log('[patch] wrote', path.relative(root, out), (html.length / 1024).toFixed(0) + ' KB');
