/**
 * Shared helpers for the UI tests that behave like a person: real mouse, real keyboard, and a control only counts as
 * usable when the pixel in its middle really belongs to it. (The old E2E changed `state.config` from code, so a model
 * menu that was cut off by the header went unnoticed from v1.1.0 to v1.1.4.)
 */
'use strict';
const { _electron: electron } = require('playwright-core');
const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..');
const OUT = path.join(ROOT, 'tests', 'artifacts', 'ui');
const PACKAGED = process.argv.includes('--packaged');

async function launch(opts) {
  const o = opts || {};
  fs.mkdirSync(OUT, { recursive: true });
  const userData = o.userData || fs.mkdtempSync(path.join(os.tmpdir(), 'pz-ui-'));
  // PZ_EXE: any other build, e.g. an older release to show that a test really fails there.
  const other = o.exe || process.env.PZ_EXE || '';
  const built = !!other || PACKAGED;
  const exe = other || (PACKAGED ? path.join(ROOT, 'dist', 'win-unpacked', 'PILUZERO.exe') : require('electron'));
  const flags = [`--user-data-dir=${userData}`, '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream',
    '--disable-features=CalculateNativeWinOcclusion', '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding'];
  const env = { ...process.env, PILUZERO_E2E: '1', PILUZERO_WORKSPACE: path.join(userData, 'PILUZERO Workspace'), ...(o.env || {}) };
  delete env.NINEROUTER_KEY; // the app gets the key the way a user enters it, never through its environment
  const app = await electron.launch({ executablePath: exe, args: built ? flags : [ROOT, ...flags], env });
  const win = await app.firstWindow();
  const errors = [];
  win.on('console', (m) => { if (m.type() === 'error') errors.push(m.text().slice(0, 300)); });
  win.on('pageerror', (e) => errors.push('pageerror: ' + e.message + ' @ ' + String(e.stack || '').split(/\r?\n/).slice(1, 3).map((l) => l.trim()).join(' | ')));
  // Only an intro that has started can be ended: ended too early it starts afterwards and covers the window for 6 seconds.
  if (!o.intro) await win.waitForFunction(() => typeof finishPzIntro === 'function' && typeof state !== 'undefined' && typeof pzIntroState !== 'undefined' && (pzIntroState.t > 0 || state.showIntroOnBoot === false) && (finishPzIntro(), true), null, { timeout: 40000 });
  await win.waitForFunction(() => typeof state !== 'undefined' && document.getElementById('pz-intro-overlay')
    && document.getElementById('pz-intro-overlay').classList.contains('is-hidden'), null, { timeout: 40000 });
  // Nothing a test clicks may open a program or a page outside the app.
  await app.evaluate(({ shell }) => {
    global.__pzOpened = [];
    shell.openExternal = async (u) => { global.__pzOpened.push('url ' + u); };
    shell.openPath = async (p) => { global.__pzOpened.push('path ' + p); return ''; };
    shell.showItemInFolder = (p) => { global.__pzOpened.push('folder ' + p); };
  });
  await win.evaluate(installPageHelpers);
  await watchWindow(app);
  // Which engine answers is measured, never assumed: without this a core that does not start leaves the test on the
  // JavaScript engine and still prints "Python".
  if (!other && env.PILUZERO_CORE !== 'off') {
    const core = await win.evaluate(async () => { await window.piluzeroDesktop.core.ensure().catch(() => {}); return window.piluzeroDesktop.core.status(); });
    if (core.state !== 'ready') { await app.close().catch(() => {}); throw new Error('core Python tidak jalan: ' + JSON.stringify(core)); }
  }
  const size = async (w, h) => {
    await app.evaluate(({ BrowserWindow }, [cw, ch]) => {
      const bw = BrowserWindow.getAllWindows().sort((a, b) => b.getBounds().width - a.getBounds().width)[0];
      if (bw.isMaximized()) bw.unmaximize();
      bw.setMinimumSize(400, 300);
      bw.setContentSize(cw, ch);
      bw.center();
    }, [w, h]);
    await win.waitForTimeout(350);
    return win.evaluate(() => [innerWidth, innerHeight]);
  };
  const shot = (name) => win.screenshot({ path: path.join(OUT, name + '.png') }).catch(() => {});
  return {
    app, win, errors, userData, size, shot,
    ev: (fn, arg) => win.evaluate(fn, arg),
    /** The engine that really answered so far: { last, python, javascript } (numbers of model calls). */
    engine: () => win.evaluate(() => ({ last: window.pzCore && window.pzCore.lastEngine, ...((window.pzCore && window.pzCore.calls) || {}) })),
    opened: () => app.evaluate(() => global.__pzOpened.splice(0)),
    reach: (sel) => win.evaluate((s) => window.__pzReach(s), sel),
    async close(keep) {
      await tellOutside(app);
      await app.close().catch(() => {});
      if (!keep) fs.rmSync(userData, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
    }
  };
}

// A test window is an ordinary window on somebody's screen. Every time it is minimized, hidden or restored without the app
// or the test having asked for it, it was done from outside; a failure after that says nothing about the app.
async function watchWindow(app) {
  await app.evaluate(({ BrowserWindow, powerMonitor }) => {
    global.__pzOutside = [];
    const w = BrowserWindow.getAllWindows().find((x) => x.webContents.getURL().endsWith('/index.html'));
    if (!w) return;
    let asked = 0;
    for (const m of ['minimize', 'hide', 'close', 'destroy', 'setBounds', 'restore', 'show', 'maximize', 'unmaximize', 'focus']) { const f = w[m].bind(w); w[m] = (...a) => { asked = Date.now(); return f(...a); }; }
    for (const e of ['minimize', 'hide', 'restore']) w.on(e, () => { if (Date.now() - asked > 1500) global.__pzOutside.push(`${e} ${new Date().toLocaleTimeString('id-ID')} (masukan terakhir ${powerMonitor.getSystemIdleTime()} dtk sebelumnya)`); });
  });
}
async function tellOutside(app) {
  const outside = await app.evaluate(() => global.__pzOutside || []).catch(() => []);
  if (outside.length) console.log(`TERGANGGU dari luar: jendela tes di-${outside.join(', ')}`);
}

// Runs inside the page.
function installPageHelpers() {
  const name = (el) => {
    if (!el) return '(nothing)';
    const t = (el.getAttribute('title') || el.getAttribute('aria-label') || el.placeholder || el.innerText || '').trim().replace(/\s+/g, ' ').slice(0, 40);
    return el.tagName.toLowerCase() + (el.id ? '#' + el.id : '') + (t ? ' "' + t + '"' : '');
  };
  window.__pzName = name;
  const shown = (el) => el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }) && el.getBoundingClientRect().width > 0 && el.getBoundingClientRect().height > 0;
  window.__pzShown = shown;
  // Which ancestor cuts this element off (overflow other than visible), if any.
  const clippedBy = (el) => {
    const r = el.getBoundingClientRect();
    for (let p = el.parentElement; p; p = p.parentElement) {
      const cs = getComputedStyle(p);
      if (cs.overflowX === 'visible' && cs.overflowY === 'visible') continue;
      const b = p.getBoundingClientRect();
      if (r.top >= b.bottom - 1 || r.bottom <= b.top + 1 || r.left >= b.right - 1 || r.right <= b.left + 1) return name(p);
    }
    return '';
  };
  // Scroll like a person: only boxes with a scrollbar (auto / scroll). scrollIntoView(), and so Playwright's own click,
  // also moves overflow:hidden boxes, which nobody can do with a mouse: that is how a cut-off menu passes a test.
  const userScrollTo = (el) => {
    for (let p = el.parentElement; p; p = p.parentElement) {
      const cs = getComputedStyle(p);
      const r = el.getBoundingClientRect(), b = p.getBoundingClientRect();
      if (/auto|scroll/.test(cs.overflowY) && p.scrollHeight > p.clientHeight + 1 && (r.top < b.top || r.bottom > b.top + p.clientHeight)) p.scrollTop += r.top - b.top - Math.max(0, (p.clientHeight - r.height) / 2);
      if (/auto|scroll/.test(cs.overflowX) && p.scrollWidth > p.clientWidth + 1 && (r.left < b.left || r.right > b.left + p.clientWidth)) p.scrollLeft += r.left - b.left - Math.max(0, (p.clientWidth - r.width) / 2);
    }
  };
  window.__pzUserScrollTo = userScrollTo;
  // Every control below `rootSel` that is displayed but that a mouse cannot reach.
  window.__pzReach = (rootSel) => {
    const root = rootSel ? document.querySelector(rootSel) : document.body;
    if (!root) return { total: 0, bad: ['no element ' + rootSel] };
    // Below 1024 px the closed sidebar waits outside the window on purpose.
    const parked = (el) => { const sb = el.closest('#sidebar'); return !!sb && sb.getBoundingClientRect().right <= 1; };
    const els = [...root.querySelectorAll('button, a[href], input:not([type=hidden]), select, textarea, [role=button], [role=option], summary')].filter((el) => shown(el) && !parked(el));
    const bad = [];
    let total = 0;
    for (const el of els) {
      if (el.disabled) continue;
      total++;
      userScrollTo(el);
      const r = el.getBoundingClientRect();
      const x = r.left + r.width / 2, y = r.top + r.height / 2;
      const hit = document.elementFromPoint(x, y);
      if (hit && (el === hit || el.contains(hit) || (hit.closest('label') && hit.closest('label').contains(el)))) continue;
      const cut = clippedBy(el);
      const out = x < 0 || y < 0 || x > innerWidth || y > innerHeight;
      bad.push(`${name(el)} @${Math.round(x)},${Math.round(y)} ${cut ? 'CUT OFF by ' + cut : out ? 'OUTSIDE the window' : 'COVERED by ' + name(hit)}`);
    }
    return { total, bad };
  };
}

// Connects the app to the real 9Router the way a user does: type the key into the setup bar and press the button.
async function connectRealRouter(ctx, key, model) {
  const { win } = ctx;
  await win.waitForFunction(() => window.pzAI && ['needs-key', 'connected', 'none', 'error'].includes(window.pzAI.status.kind), null, { timeout: 60000 });
  return win.evaluate(async ([k, m]) => {
    for (let i = 0; i < 3 && !(window.pzAI.status.results || []).some((x) => x.id === '9router' && x.ok); i++) await window.pzAI.detect();
    const ok = await window.pzAI.connectWithKey('9router', k);
    if (ok && m) { state.config.activeModel = m; safeSave(state); renderModelPicker(); }
    return { ok: !!ok, provider: state.config.provider, model: state.config.activeModel, models: state.models.length, text: window.pzAI.status.text };
  }, [key, model]);
}

module.exports = { launch, watchWindow, tellOutside, connectRealRouter, ROOT, OUT, PACKAGED };
