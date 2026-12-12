/** React artifacts often use the hooks without importing them: make every React export a global as well. */
(function () {
  for (const k of Object.keys(window.React || {})) if (!(k in window) && /^[a-zA-Z]/.test(k)) window[k] = window.React[k];
  for (const k of ['createRoot', 'createPortal']) if (window.ReactDOM && !(k in window)) window[k] = window.ReactDOM[k];
})();
