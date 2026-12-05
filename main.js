/**
 * PILUZERO — Sang Penjaga Agent Studio (Powered by Pilusatrio)
 * Electron main process.
 */
const { app, BrowserWindow, protocol, net, session, shell, Menu, nativeImage } = require('electron');

// Dev-only test hook (must run before electron-updater reads the version): pretend to be an
// older version to exercise the update-available flow.
if (!app.isPackaged && process.env.PILUZERO_FAKE_VERSION) app.setVersion(process.env.PILUZERO_FAKE_VERSION);
const path = require('path');
const { pathToFileURL } = require('url');
const log = require('electron-log/main');
const { registerBridge } = require('./src/bridge');
const { initUpdater, scheduleStartupCheck } = require('./src/updater');

log.initialize();
log.transports.file.level = 'info';

const APP_ORIGIN = 'app://piluzero';
const RENDERER_DIR = path.join(__dirname, 'renderer');
const ICON_PATH = path.join(__dirname, 'renderer', 'assets', 'icon.png');
const BROWSER_PARTITION = 'persist:piluzero-browser';

app.setAppUserModelId('com.pilusatrio.piluzero');


// Secure, standard custom scheme => real origin for localStorage/IndexedDB, secure context for WebGPU.
protocol.registerSchemesAsPrivileged([
  { scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true, codeCache: true } }
]);

if (!app.requestSingleInstanceLock()) {
  app.quit();
}

let mainWindow = null;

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
  const isStudio = (d) => mainWindow && !mainWindow.isDestroyed() && d.webContentsId === mainWindow.webContents.id;

  ses.webRequest.onBeforeSendHeaders({ urls: ['http://*/*', 'https://*/*'] }, (details, callback) => {
    const headers = details.requestHeaders;
    if (isStudio(details) && details.resourceType === 'xhr') {
      const originKey = Object.keys(headers).find(k => k.toLowerCase() === 'origin');
      if (originKey) {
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

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1480,
    height: 920,
    minWidth: 1024,
    minHeight: 640,
    show: false,
    title: 'PILUZERO — Sang Penjaga Agent Studio',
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

  mainWindow.once('ready-to-show', () => {
    if (process.env.PILUZERO_E2E !== '1') mainWindow.maximize();
    mainWindow.show();
  });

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
  if (!mainWindow) return;
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.focus();
});

app.whenReady().then(() => {
  Menu.setApplicationMenu(null);
  registerAppProtocol();
  installNetworkPolicy();
  hardenWebContents();
  registerBridge(() => mainWindow);
  initUpdater(() => mainWindow, log);
  createWindow();
  scheduleStartupCheck();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
