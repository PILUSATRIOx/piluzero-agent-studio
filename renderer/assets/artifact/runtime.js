/**
 * Runs first inside every artifact page (src/artifacts/host.js adds it). It tells the Artifact panel what really
 * happens in the page: loaded, errors (script, promise, missing file), console output, and "the page stays empty".
 */
(function () {
  'use strict';
  if (window.__pzReport) return;
  const MAX = 200;
  let sent = 0;
  const post = (type, data) => { try { parent.postMessage({ pz: 'artifact', type, ...data }, 'app://piluzero'); } catch (_) {} };
  const text = (v) => {
    if (v instanceof Error) return (v.stack && v.stack.includes(v.message) ? v.stack : `${v.name}: ${v.message}`).slice(0, 2000);
    if (typeof v === 'string') return v.slice(0, 2000);
    try { const s = JSON.stringify(v, (k, x) => (typeof x === 'bigint' ? String(x) : typeof x === 'function' ? '[fungsi]' : x)); return (s === undefined ? String(v) : s).slice(0, 2000); } catch (_) { return String(v).slice(0, 500); }
  };
  const report = (type, message, where) => {
    if (type === 'rendered') { check(); return; }
    if (sent++ < MAX) post(type, { message: String(message || '').slice(0, 2000), where: where || '' });
  };
  window.__pzReport = report;

  const here = (u) => String(u || '').replace(location.origin, '');
  addEventListener('error', (e) => {
    if (e.target && e.target !== window && e.target.tagName) {
      const u = e.target.src || e.target.href;
      if (!u) return;
      const kind = e.target.tagName.toLowerCase();
      const plain = () => report('error', `Gagal memuat ${kind} ${here(u)}`);
      if (!String(u).startsWith(location.origin + '/')) { plain(); return; }
      // "Failed to load /game.js" made models change the address; the file had simply never been written.
      fetch(u, { method: 'GET' }).then((r) => {
        if (r.status === 404) report('error', `Gagal memuat ${kind}: file "${decodeURIComponent(new URL(u).pathname.slice(1))}" belum ada di folder halaman ini (belum dibuat, atau namanya berbeda)`); else plain();
      }, plain);
      return;
    }
    const st = e.error && e.error.stack ? String(e.error.stack) : '';
    report('error', (e.error ? `${e.error.name}: ${e.error.message}` : e.message) || 'Error', `${here(e.filename)}${e.lineno ? ':' + e.lineno + ':' + e.colno : ''}${st ? '\n' + here(st).split('\n').slice(0, 6).join('\n') : ''}`);
  }, true);
  addEventListener('unhandledrejection', (e) => report('error', 'Promise gagal: ' + text(e.reason)));
  for (const k of ['log', 'info', 'warn', 'error']) {
    const orig = console[k].bind(console);
    console[k] = (...a) => {
      orig(...a);
      const msg = a.map(text).join(' ');
      if (/React DevTools|cdn\.tailwindcss\.com should not be used in production/.test(msg)) return;
      report(k === 'error' ? 'console-error' : 'console', msg, k);
    };
  }

  // A page that shows nothing is a fault the panel must mention instead of leaving a white box.
  const MEDIA = 'canvas,svg,img,video,iframe,input,button,select,textarea,object,embed,audio';
  const shows = () => {
    const b = document.body;
    if (!b || !b.getClientRects().length) return null; // not laid out yet
    if ((b.innerText || '').trim()) return true;
    if ([...b.querySelectorAll(MEDIA)].some((n) => { const r = n.getBoundingClientRect(); return r.width > 1 && r.height > 1; })) return true;
    return [...b.querySelectorAll('*'), b, document.documentElement].some((n) => {
      const cs = getComputedStyle(n); const r = n.getBoundingClientRect();
      return r.width > 1 && r.height > 1 && (cs.backgroundImage !== 'none' || !/^(rgba\(0, 0, 0, 0\)|transparent|rgb\(255, 255, 255\))$/.test(cs.backgroundColor) || parseFloat(cs.borderTopWidth) > 0);
    });
  };
  let last = '';
  function check() {
    const v = shows();
    const s = v ? 'shown' : 'blank';
    if (v !== null && s !== last) { last = s; post(s, { text: v ? (document.body.innerText || '').trim().slice(0, 600) : '' }); }
  }
  const loaded = () => {
    post('ready', { title: document.title || '' });
    let n = 0;
    const tick = () => { check(); if (++n < 20 && last !== 'shown') setTimeout(tick, n < 6 ? 120 : 500); };
    requestAnimationFrame(() => requestAnimationFrame(tick));
  };
  if (document.readyState === 'complete') loaded(); else addEventListener('load', loaded);
  post('start', {});

  addEventListener('message', (e) => {
    if (e.source !== parent || !e.data || e.data.pz !== 'artifact-host') return;
    if (e.data.type === 'ping') post('pong', {});
    if (e.data.type === 'svg') { const s = document.querySelector('#diag svg, body > svg'); post('svg', { svg: s ? new XMLSerializer().serializeToString(s) : '' }); }
  });
})();
