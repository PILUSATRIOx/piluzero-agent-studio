/**
 * Page shell: offline fonts / icons / CSS, API keys sealed by Windows, the Update button.
 */
module.exports = ({ patch, patchEdge, patchRegex }) => {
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
  <link rel="stylesheet" href="desktop/ui/desktop.css" />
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
};
