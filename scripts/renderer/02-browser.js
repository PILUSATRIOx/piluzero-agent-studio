/**
 * Built-in browser: a native <webview> instead of the iframe of the web version.
 */
module.exports = ({ patch, patchEdge, patchRegex }) => {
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
};
