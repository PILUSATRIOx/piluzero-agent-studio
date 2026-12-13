/**
 * PILUSZERO — Sang Penjaga Agent Studio (Powered by Pilusatrio)
 * Electron main process.
 */
const { app, BrowserWindow, protocol, net, session, shell, Menu, nativeImage, screen } = require('electron');

// Dev-only test hook (must run before electron-updater reads the version): pretend to be an
// older version to exercise the update-available flow.
if (!app.isPackaged && process.env.PILUZERO_FAKE_VERSION) app.setVersion(process.env.PILUZERO_FAKE_VERSION);
const path = require('path');
const { pathToFileURL } = require('url');
const log = require('electron-log/main');
const { registerBridge } = require('./src/bridge');
const { registerCore } = require('./src/core-host');
const { SCHEME: ARTIFACT_SCHEME, registerArtifactProtocol, guardArtifactFrames } = require('./src/artifacts/host');
const { initUpdater, scheduleStartupCheck } = require('./src/updater');
const { createPetWindow } = require('./src/pet-window');

log.initialize();
log.transports.file.level = 'info';

const APP_ORIGIN = 'app://piluzero';
const RENDERER_DIR = path.join(__dirname, 'renderer');
const ICON_PATH = path.join(__dirname, 'renderer', 'assets', 'icon.png');
const BROWSER_PARTITION = 'persist:piluzero-browser';

app.setAppUserModelId('com.pilusatrio.piluzero');


// Secure, standard custom scheme => real origin for localStorage/IndexedDB, secure context for WebGPU.
protocol.registerSchemesAsPrivileged([
  { scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true, codeCache: true } },
  // What the AI makes runs in an origin of its own (src/artifacts/host.js), away from the studio's storage.
  { scheme: ARTIFACT_SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true } }
]);
// alert() / confirm() / prompt() of an artifact: Chromium switches them off in frames of another origin.
app.commandLine.appendSwitch('disable-features', [app.commandLine.getSwitchValue('disable-features'), 'SuppressDifferentOriginSubframeJSDialogs'].filter(Boolean).join(','));

if (!app.requestSingleInstanceLock()) {
  app.quit();
}

let mainWindow = null;
let pet = null; // the companion pet on the desktop (src/pet-window.js)

function registerAppProtocol() {
  protocol.handle('app', async (request) => {
    const url = new URL(request.url);
    let rel = decodeURIComponent(url.pathname);
    if (!rel || rel === '/') rel = '/index.html';
    const filePath = path.normalize(path.join(RENDERER_DIR, rel));
    if (!filePath.startsWith(RENDERER_DIR + path.sep)) {
      return new Response('Forbidden', { status: 403 });
    }
    try {
      return await net.fetch(pathToFileURL(filePath).toString());
    } catch (err) {
      return new Response('Not Found', { status: 404 });
    }
  });
}

/**
 * The studio talks directly to local/remote model servers (Ollama, 9Router, OpenAI-compatible…).
 * Desktop apps are not bound by web CORS, so for requests made BY THE STUDIO WINDOW ONLY we
 * relax CORS and strip frame-blocking headers for its preview iframes. The built-in browser
 * <webview> uses its own partition and is not touched.
 */
function installNetworkPolicy() {
  const ses = session.defaultSession;
  const pendingOrigins = new Map();
  // A page made by the AI reaches its own files and the internet, not the studio or another artifact.
  ses.webRequest.onBeforeRequest({ urls: ['app://*/*', `${ARTIFACT_SCHEME}://*/*`] }, (d, callback) => {
    let from = '';
    try { from = d.frame ? d.frame.origin : ''; } catch (_) { /* frame already gone */ }
    callback({ cancel: from.startsWith(ARTIFACT_SCHEME + '://') && !d.url.startsWith(from + '/') });
  });
  const isStudio = (d) => mainWindow && !mainWindow.isDestroyed() && d.webContentsId === mainWindow.webContents.id;

  ses.webRequest.onBeforeSendHeaders({ urls: ['http://*/*', 'https://*/*'] }, (details, callback) => {
    const headers = details.requestHeaders;
    if (isStudio(details) && details.resourceType === 'xhr') {
      const originKey = Object.keys(headers).find(k => k.toLowerCase() === 'origin');
      if (originKey && headers[originKey] === APP_ORIGIN) { // the studio's own requests, not those of an artifact page
        pendingOrigins.set(details.id, headers[originKey]);
        // Local runtimes (Ollama/9Router) reject unknown origins; a desktop client has none.
        if (/^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?\//i.test(details.url)) delete headers[originKey];
      }
    }
    callback({ requestHeaders: headers });
  });

  ses.webRequest.onHeadersReceived({ urls: ['http://*/*', 'https://*/*'] }, (details, callback) => {
    if (!isStudio(details)) return callback({});
    const headers = Object.assign({}, details.responseHeaders || {});
    const drop = (name) => Object.keys(headers).forEach(k => { if (k.toLowerCase() === name) delete headers[k]; });
    let statusLine;

    if (details.resourceType === 'subFrame') {
      drop('x-frame-options');
      Object.keys(headers).forEach(k => {
        if (k.toLowerCase() === 'content-security-policy') {
          headers[k] = headers[k].map(v => v.split(';').filter(p => !/^\s*frame-ancestors/i.test(p)).join(';'));
        }
      });
    }

    if (details.resourceType === 'xhr') {
      const origin = pendingOrigins.get(details.id);
      pendingOrigins.delete(details.id);
      if (origin) {
        ['access-control-allow-origin', 'access-control-allow-headers', 'access-control-allow-methods', 'access-control-allow-credentials', 'access-control-expose-headers'].forEach(drop);
        headers['Access-Control-Allow-Origin'] = [origin];
        headers['Access-Control-Allow-Credentials'] = ['true'];
        headers['Access-Control-Allow-Headers'] = ['*, Authorization, Content-Type, x-api-key, anthropic-version, anthropic-dangerous-direct-browser-access'];
        headers['Access-Control-Allow-Methods'] = ['GET, POST, PUT, PATCH, DELETE, OPTIONS'];
        headers['Access-Control-Expose-Headers'] = ['*'];
        if (details.method === 'OPTIONS') statusLine = 'HTTP/1.1 204 No Content';
      }
    }
    callback(statusLine ? { responseHeaders: headers, statusLine } : { responseHeaders: headers });
  });

  ses.webRequest.onErrorOccurred({ urls: ['http://*/*', 'https://*/*'] }, (d) => pendingOrigins.delete(d.id));
  ses.webRequest.onCompleted({ urls: ['http://*/*', 'https://*/*'] }, (d) => pendingOrigins.delete(d.id));

  // The studio may use the microphone (voice); pages made by the AI only get harmless permissions.
  const artifactPerms = new Set(['fullscreen', 'pointerLock', 'clipboard-sanitized-write', 'keyboardLock', 'screen-wake-lock']);
  const fromStudio = (url) => String(url || '').startsWith(APP_ORIGIN);
  ses.setPermissionRequestHandler((_wc, permission, cb, d) => cb(fromStudio(d.requestingUrl) || artifactPerms.has(permission)));
  ses.setPermissionCheckHandler((_wc, permission, origin) => fromStudio(origin) || artifactPerms.has(permission));

  // Built-in browser partition: a normal browser, with a conservative permission set.
  const browserSes = session.fromPartition(BROWSER_PARTITION);
  const allowedBrowserPerms = new Set(['fullscreen', 'clipboard-sanitized-write', 'pointerLock']);
  browserSes.setPermissionRequestHandler((_wc, permission, cb) => cb(allowedBrowserPerms.has(permission)));
  browserSes.setUserAgent(browserSes.getUserAgent().replace(/\sElectron\/\S+/, '').replace(/\sPILUZERO\/\S+/, ''));
}

function hardenWebContents() {
  app.on('web-contents-created', (_e, contents) => {
    // <webview> may only host remote web pages, never Node or a preload.
    contents.on('will-attach-webview', (event, webPreferences, params) => {
      delete webPreferences.preload;
      webPreferences.nodeIntegration = false;
      webPreferences.contextIsolation = true;
      webPreferences.sandbox = true;
      if (!/^https?:\/\//i.test(params.src || '') && params.src !== 'about:blank') event.preventDefault();
    });

    if (contents.getType() === 'webview') {
      // Popups from browsed sites stay inside the built-in browser.
      contents.setWindowOpenHandler(({ url }) => {
        if (/^https?:\/\//i.test(url)) contents.loadURL(url).catch(() => {});
        return { action: 'deny' };
      });
    }
  });
}

// Auto-fit for every monitor (src/window-fit.js): the window always fits the VISIBLE part of the
// screen (work area = screen minus taskbar) and small / high-scaling screens get an automatic
// zoom-out. A fixed 1480x920 window on a 1536x864 @125% laptop (work area 816 px high) used to hide
// ~100 px under the taskbar: sidebar bottom and composer looked "terpotong" although the page fit.
const windowFit = require('./src/window-fit');
// Test hook: PILUZERO_WORKAREA="WxH" simulates a smaller monitor (E2E only).
function simulatedWorkArea() {
  const m = /^(\d+)x(\d+)$/.exec(process.env.PILUZERO_E2E === '1' ? (process.env.PILUZERO_WORKAREA || '') : '');
  return m ? { x: 0, y: 0, width: +m[1], height: +m[2] } : null;
}
function workAreaFor(bounds) {
  const sim = simulatedWorkArea();
  if (sim) return sim;
  try { return (bounds ? screen.getDisplayMatching(bounds) : screen.getDisplayNearestPoint(screen.getCursorScreenPoint())).workArea; } catch (_) { return { x: 0, y: 0, width: windowFit.PREF.width, height: windowFit.PREF.height }; }
}
let autoZoom = 1;
function applyAutoZoom(win) {
  if (!win || win.isDestroyed()) return;
  const z = windowFit.zoomFor(workAreaFor(win.getBounds()));
  // Only touch the zoom when the recommended value changes (new monitor / scaling), so a zoom the
  // user picked with Ctrl +/- stays until the display itself changes.
  if (z !== autoZoom || win.webContents.getZoomFactor() === autoZoom) { autoZoom = z; win.webContents.setZoomFactor(z); }
  const ib = windowFit.initialBounds(workAreaFor(win.getBounds()));
  win.setMinimumSize(ib.minWidth, ib.minHeight);
}
// Pull a restored / moved window back inside its display's work area (never larger than it).
function keepOnScreen(win) {
  if (!win || win.isDestroyed() || win.isMaximized() || win.isFullScreen() || win.isMinimized()) return;
  const wa = workAreaFor(win.getBounds());
  const [mw, mh] = win.getMinimumSize();
  if (mw > wa.width || mh > wa.height) win.setMinimumSize(Math.min(mw, wa.width), Math.min(mh, wa.height));
  const next = windowFit.clampBounds(win.getBounds(), wa);
  if (next) win.setBounds(next);
}

function createWindow() {
  const ib = windowFit.initialBounds(workAreaFor());
  autoZoom = ib.zoom;
  mainWindow = new BrowserWindow({
    x: ib.x,
    y: ib.y,
    width: ib.width,
    height: ib.height,
    minWidth: ib.minWidth,
    minHeight: ib.minHeight,
    show: false,
    title: 'PILUSZERO — Sang Penjaga Agent Studio',
    backgroundColor: '#F4ECE0',
    icon: nativeImage.createFromPath(ICON_PATH),
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webviewTag: true,
      spellcheck: false,
      backgroundThrottling: false
    }
  });

  mainWindow.webContents.on('did-finish-load', () => { if (!mainWindow.isDestroyed()) mainWindow.webContents.setZoomFactor(autoZoom); });
  mainWindow.once('ready-to-show', () => {
    if (process.env.PILUZERO_E2E !== '1') mainWindow.maximize();
    mainWindow.show();
  });
  const fit = () => setTimeout(() => keepOnScreen(mainWindow), 50);
  ['unmaximize', 'restore', 'moved', 'resized'].forEach((ev) => mainWindow.on(ev, fit));
  const onDisplays = () => { setTimeout(() => applyAutoZoom(mainWindow), 50); fit(); };
  mainWindow.on('moved', () => setTimeout(() => applyAutoZoom(mainWindow), 60));
  screen.on('display-metrics-changed', onDisplays);
  screen.on('display-removed', onDisplays);
  screen.on('display-added', onDisplays);
  mainWindow.on('closed', () => { screen.removeListener('display-metrics-changed', onDisplays); screen.removeListener('display-removed', onDisplays); screen.removeListener('display-added', onDisplays); });

  guardArtifactFrames(mainWindow);
  pet.attach(mainWindow);
  // Links opened by the studio (window.open / target=_blank) go to the OS browser.
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^(https?:|mailto:)/i.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  mainWindow.webContents.on('will-navigate', (event, url) => {
    if (!url.startsWith(APP_ORIGIN + '/')) {
      event.preventDefault();
      if (/^https?:\/\//i.test(url)) shell.openExternal(url);
    }
  });

  mainWindow.webContents.on('before-input-event', (event, input) => {
    if (input.type !== 'keyDown') return;
    const key = String(input.key || '').toLowerCase();
    if (key === 'f12' || (input.control && input.shift && key === 'i')) {
      mainWindow.webContents.toggleDevTools();
      event.preventDefault();
    } else if (key === 'f11') {
      mainWindow.setFullScreen(!mainWindow.isFullScreen());
      event.preventDefault();
    }
  });

  mainWindow.on('closed', () => { mainWindow = null; });
  mainWindow.loadURL(APP_ORIGIN + '/index.html');
  return mainWindow;
}

app.on('second-instance', () => {
  if (mainWindow) pet.showApp(); // also when the window is hidden and only the pet is on the screen
});

app.whenReady().then(() => {
  Menu.setApplicationMenu(null);
  registerAppProtocol();
  registerArtifactProtocol();
  installNetworkPolicy();
  hardenWebContents();
  registerBridge(() => mainWindow);
  registerCore({ getWindow: () => mainWindow, log }); // the agent's brain: Python core, headless
  initUpdater(() => mainWindow, log);
  pet = createPetWindow({ origin: APP_ORIGIN, icon: ICON_PATH, log });
  if (process.env.PILUZERO_E2E === '1') global.pzPet = pet; // the tests ask where the pet is
  createWindow();
  scheduleStartupCheck();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
