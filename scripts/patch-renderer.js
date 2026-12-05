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

patch('retry without sampling params when a reasoning model rejects them',
"      const res = await fetch(url, { method: 'POST', headers, body: JSON.stringify(body), signal: streamAbortController.signal });",
[
  "      let res = await fetch(url, { method: 'POST', headers, body: JSON.stringify(body), signal: streamAbortController.signal });",
  "      if (res.status === 400) {",
  "        const pzBadTxt = await res.clone().text().catch(() => '');",
  "        if (/temperature|top_p|max_tokens|unsupported|not supported/i.test(pzBadTxt)) {",
  "          delete body.temperature; delete body.top_p;",
  "          if (/max_tokens/i.test(pzBadTxt)) { body.max_completion_tokens = body.max_tokens; delete body.max_tokens; }",
  "          res = await fetch(url, { method: 'POST', headers, body: JSON.stringify(body), signal: streamAbortController.signal });",
  "        }",
  "      }"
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

// ---------------------------------------------------------------------------
// 7. Desktop add-on scripts (auto-update modal + policy bootstrap).
// ---------------------------------------------------------------------------
patchEdge('desktop scripts before </body>', '</body>',
`  <script src="desktop/desktop-ui.js"></script>
  <script src="desktop/agent-tools.js"></script>
</body>`, 'last');

fs.writeFileSync(out, html);
console.log('[patch] wrote', path.relative(root, out), (html.length / 1024).toFixed(0) + ' KB');
