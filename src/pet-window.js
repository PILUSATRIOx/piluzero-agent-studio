/**
 * The companion pet outside the studio. While the studio window is minimized, hidden ("Sembunyikan") or behind another
 * program, the pet lives in a small transparent window of its own on the desktop, with its mini chat next to it. Up to
 * v1.2.0 the pet was drawn inside the studio window only, so it disappeared together with it.
 *
 * This file decides when and where. What the pet looks like and says comes from the studio window
 * (renderer/desktop/pet/studio.js), the only place that keeps the state. The two small windows get preload-pet.js: they can
 * send pet commands and nothing else.
 */
'use strict';
const path = require('path');
const { BrowserWindow, ipcMain, screen, shell, Tray, Menu, nativeImage, app } = require('electron');

const PET = 96;                              // the animal itself, in DIP
const BOX = { width: 232, height: 160 };     // its window: room above for the speech bubble
const AT = { x: 68, y: 58 };                 // the animal inside that window
const CHAT = { width: 348, height: 468 };
const GAP = 8;
const clamp = (v, lo, hi) => Math.max(lo, Math.min(Math.max(lo, hi), v));
/**
 * The part of the way to go in this step. The same speed however far apart the steps are: the formula is stable for any
 * time, so it needs no small cap (up to v1.3.0 a step counted at most 100 ms, and on a busy computer the pet crawled).
 */
const glide = (ease, ms) => 1 - Math.pow(1 - ease, Math.min(1000, ms) / 16.7);

function createPetWindow({ origin, icon, log }) {
  let main = null;                           // the studio window
  let pet = null;
  let chat = null;
  let tray = null;
  let view = null;                           // the last state from the studio: { active, desktop, mode, at, desk, ... }
  let content = null;                        // where the page of the studio was on the screen before it was minimized
  let focused = true;                        // the studio is the program in front (only a real blur changes this)
  let blurTimer = 0;
  let away = false;                          // the pet is on the desktop now
  let chatOpen = false;
  let pos = { x: 0, y: 0 };                  // top left of the animal on the screen
  let dock = null;
  let drag = null;
  let patrol = null;
  let solid = false;                         // the pet's window takes the mouse (only while the pointer is on the animal)
  let timer = 0;
  let lastTick = 0;
  let motion = { dir: -1, moving: false, side: '' };
  let quitting = false;
  let crashes = 0;
  app.on('before-quit', () => { quitting = true; });

  const alive = (w) => !!w && !w.isDestroyed();
  const toStudio = (msg) => { if (alive(main)) main.webContents.send('pet:event', msg); };
  const toPet = (msg) => { for (const w of [pet, chat]) if (alive(w) && w.pzReady) w.webContents.send('pet:event', msg); };
  const areaAt = (p) => screen.getDisplayNearestPoint({ x: Math.round(p.x), y: Math.round(p.y) }).workArea;
  const middle = () => ({ x: pos.x + PET / 2, y: pos.y + PET / 2 });
  /** Inside the screen, with room above for the bubble. */
  const inside = (p, area) => ({ x: clamp(p.x, area.x + 4, area.x + area.width - PET - 4), y: clamp(p.y, area.y + AT.y, area.y + area.height - PET) });

  // ---------------------------------------------------------------- the windows
  function makeWindow(file, opts) {
    const w = new BrowserWindow({
      show: false, frame: false, resizable: false, maximizable: false, minimizable: false, fullscreenable: false, skipTaskbar: true, alwaysOnTop: true,
      title: 'PILUSZERO Pet', icon,
      webPreferences: { preload: path.join(__dirname, '..', 'preload-pet.js'), contextIsolation: true, nodeIntegration: false, sandbox: true, spellcheck: false, backgroundThrottling: false },
      ...opts
    });
    w.setAlwaysOnTop(true, 'floating');
    w.pzReady = false;
    w.webContents.on('did-finish-load', () => { w.pzReady = true; if (view) w.webContents.send('pet:event', { type: 'view', view, motion, chatOpen }); });
    w.webContents.setWindowOpenHandler(({ url }) => { if (/^(https?:|mailto:)/i.test(url)) shell.openExternal(url); return { action: 'deny' }; });
    w.webContents.on('will-navigate', (e) => e.preventDefault());
    w.webContents.on('render-process-gone', (_e, d) => {
      if (log) log.warn('[pet] window gone:', d.reason);
      const which = w === pet ? 'pet' : 'chat';
      if (!w.isDestroyed()) w.destroy();
      if (which === 'chat') { chatOpen = false; toStudio({ type: 'chat', open: false }); } else if (away && ++crashes < 4) showPet();
    });
    w.loadURL(origin + '/' + file);
    return w;
  }
  function ensurePet() {
    if (alive(pet)) return;
    // focusable: false: a click on the pet does not take the keyboard away from the program the user works in.
    pet = makeWindow('pet.html', { ...BOX, transparent: true, hasShadow: false, focusable: false, movable: false });
    solid = false;
    pet.setIgnoreMouseEvents(true);
  }
  function ensureChat() {
    if (alive(chat)) return;
    chat = makeWindow('pet.html#chat', { ...CHAT, transparent: false, backgroundColor: view && view.dark ? '#1D1712' : '#FAF5EC' });
    chat.on('close', (e) => { if (alive(main) && !quitting) { e.preventDefault(); openChat(false); } }); // Alt+F4 closes the chat; an update or "Keluar" may close everything
  }
  function showPet() {
    ensurePet();
    placePet();
    const show = () => { if (away && alive(pet)) { pet.showInactive(); pet.moveTop(); } };
    if (pet.pzReady) show(); else pet.once('ready-to-show', show);
    run();
  }
  /** One size for every move: at 125% a window that is only moved may grow by a pixel each time. */
  const place = (w, x, y, size) => { if (alive(w)) w.setBounds({ x: Math.round(x), y: Math.round(y), width: size.width, height: size.height }); };
  function placePet() { place(pet, pos.x - AT.x, pos.y - AT.y, BOX); }
  function placeChat() {
    const area = areaAt(middle());
    const size = { width: CHAT.width, height: Math.min(CHAT.height, area.height - 2 * GAP) };
    let x = pos.x - size.width - GAP;
    if (x < area.x + GAP) x = pos.x + PET + GAP;
    place(chat, clamp(x, area.x + GAP, area.x + area.width - size.width - GAP), clamp(pos.y + PET - size.height, area.y + GAP, area.y + area.height - size.height - GAP), size);
  }

  // ---------------------------------------------------------------- when: in the studio or on the desktop
  const inFront = () => alive(main) && main.isVisible() && !main.isMinimized() && focused;
  function rememberPlace() { if (alive(main) && main.isVisible() && !main.isMinimized()) content = main.getContentBounds(); }
  /** Where the pet stands in the studio window, on the screen. */
  function studioSpot() {
    const b = content || areaAt({ x: 0, y: 0 });
    const z = alive(main) ? main.webContents.getZoomFactor() : 1;
    const at = (view && view.at) || { x: b.width / z - 118, y: b.height / z - 240 };
    return { x: b.x + at.x * z, y: b.y + at.y * z };
  }
  function update() {
    const want = !!(view && view.active && view.desktop) && alive(main) && !inFront();
    if (want === away) {
      // The user must always have a window to come back to.
      if (!want && alive(main) && !main.isVisible() && !main.isMinimized() && view && !view.active) showApp();
      return;
    }
    away = want;
    if (away) {
      const from = studioSpot();
      pos = inside(from, areaAt(from));
      dock = view.desk ? inside(view.desk, areaAt(view.desk)) : { ...pos };
      patrol = null; drag = null; lastTick = 0;
      showPet();
    } else {
      clearTimeout(timer); timer = 0;
      if (chatOpen) openChat(false);
      if (alive(pet)) pet.hide();
    }
    toStudio({ type: 'where', away });
  }
  function hideApp() {
    if (!alive(main)) return;
    rememberPlace();
    main.hide();
    showTray();
    update();
    if (away) openChat(true);
  }
  function showApp() {
    if (!alive(main)) return;
    if (main.isMinimized()) main.restore();
    main.show();
    main.focus();
    focused = true;
    update();
  }

  // ---------------------------------------------------------------- the way back when the window is not in the taskbar
  function showTray() {
    if (tray || !alive(main)) return;
    tray = new Tray(nativeImage.createFromPath(icon).resize({ width: 16, height: 16 }));
    tray.setToolTip('PILUSZERO berjalan di latar, klik untuk membuka');
    tray.on('click', showApp);
    tray.setContextMenu(Menu.buildFromTemplate([
      { label: 'Buka PILUSZERO', click: showApp },
      { label: 'Mini Chat', click: () => { if (away) openChat(true); else showApp(); } },
      { type: 'separator' },
      { label: 'Keluar', click: () => { if (alive(main)) main.close(); else app.quit(); } }
    ]));
  }
  function dropTray() { if (tray) { tray.destroy(); tray = null; } }

  // ---------------------------------------------------------------- mini chat
  function openChat(open, quiet) {
    const was = chatOpen;
    chatOpen = !!open && away;
    if (chatOpen) {
      ensureChat();
      placeChat();
      const show = () => { if (!chatOpen || !alive(chat)) return; if (quiet) chat.showInactive(); else { chat.show(); chat.focus(); } };
      if (chat.pzReady) show(); else chat.once('ready-to-show', show);
    } else if (alive(chat)) chat.hide();
    if (was !== chatOpen) { toPet({ type: 'chat', open: chatOpen }); toStudio({ type: 'chat', open: chatOpen }); }
  }

  // ---------------------------------------------------------------- where: one clock moves the pet and watches the pointer
  function run() { if (!timer && away) timer = setTimeout(tick, 0); }
  function tick() {
    timer = 0;
    if (!away || !alive(pet)) return;
    const now = Date.now();
    const dt = lastTick ? now - lastTick : 16;
    lastTick = now;
    const c = screen.getCursorScreenPoint();
    const old = pos;
    if (drag) {
      if (Math.hypot(c.x - drag.sx, c.y - drag.sy) > 5) drag.moved = true;
      if (drag.moved) pos = inside({ x: c.x - drag.dx, y: c.y - drag.dy }, areaAt(c));
    } else if (!chatOpen) {
      const mode = (view && view.mode) || 'dock';
      let to = dock;
      let ease = 0.032;
      if (mode === 'follow') {
        const area = areaAt(c);
        to = inside({ x: c.x - PET / 2 + (c.x > area.x + area.width / 2 ? -72 : 72), y: c.y - 24 }, area);
        ease = 0.055;
      } else if (mode === 'patrol') {
        const area = areaAt(middle());
        if (!patrol || (Math.abs(patrol.x - pos.x) < 12 && now > patrol.until)) patrol = { x: area.x + 24 + Math.random() * Math.max(40, area.width - PET - 48), until: now + 2200 + Math.random() * 2800 };
        to = inside({ x: patrol.x, y: area.y + area.height - PET }, area);
      }
      const k = glide(ease, dt);
      const dx = to.x - pos.x, dy = to.y - pos.y;
      pos = Math.abs(dx) < 0.6 && Math.abs(dy) < 0.6 ? { ...to } : { x: pos.x + dx * k, y: pos.y + dy * k };
    }
    const vx = pos.x - old.x, vy = pos.y - old.y;
    const moving = Math.abs(vx) > 0.2 || Math.abs(vy) > 0.2;
    if (Math.round(pos.x) !== Math.round(old.x) || Math.round(pos.y) !== Math.round(old.y)) { placePet(); if (chatOpen) placeChat(); }
    // The window is a rectangle, the animal is not: outside the animal every click belongs to the program below.
    const on = !!drag || (c.x >= pos.x + 8 && c.x <= pos.x + PET - 8 && c.y >= pos.y + 6 && c.y <= pos.y + PET - 2);
    if (on !== solid) { solid = on; pet.setIgnoreMouseEvents(!on); }
    const area = areaAt(middle());
    const side = pos.x - area.x < AT.x ? 'left' : area.x + area.width - pos.x - PET < AT.x ? 'right' : '';
    const dir = Math.abs(vx) > 0.2 ? (vx > 0 ? 1 : -1) : motion.dir;
    if (dir !== motion.dir || moving !== motion.moving || side !== motion.side) { motion = { dir, moving, side }; toPet({ type: 'motion', motion }); }
    const near = Math.hypot(c.x - pos.x - PET / 2, c.y - pos.y - PET / 2) < 220;
    timer = setTimeout(tick, drag || moving ? 16 : near ? 30 : 80);
  }
  function grab() {
    const c = screen.getCursorScreenPoint();
    drag = { dx: c.x - pos.x, dy: c.y - pos.y, sx: c.x, sy: c.y, moved: false };
    clearTimeout(timer); timer = 0; run();
  }
  function drop() {
    if (!drag) return;
    const moved = drag.moved;
    drag = null;
    if (!moved) { openChat(!chatOpen); return; }
    dock = { ...pos };
    toStudio({ type: 'docked', desk: { x: Math.round(pos.x), y: Math.round(pos.y) } });
  }

  // ---------------------------------------------------------------- messages
  const fromStudio = (e) => alive(main) && e.sender === main.webContents && e.senderFrame === main.webContents.mainFrame;
  const fromPet = (e) => [pet, chat].some((w) => alive(w) && e.sender === w.webContents && e.senderFrame === w.webContents.mainFrame);
  ipcMain.on('pet:view', (e, v) => {
    if (!fromStudio(e) || !v || typeof v !== 'object') return;
    const ask = v.ask && (!view || !view.ask || view.ask.id !== v.ask.id);
    view = v;
    update();
    if (away) {
      toPet({ type: 'view', view, motion, chatOpen });
      if (ask && !chatOpen) openChat(true, true); // the agent waits for a decision: show it, without taking the keyboard
      run();
    }
  });
  ipcMain.on('pet:fx', (e, fx) => { if (fromStudio(e) && away) toPet({ type: 'fx', fx }); });
  ipcMain.on('pet:app', (e, what) => { if (!fromStudio(e)) return; if (what === 'hide') hideApp(); else if (what === 'chat') openChat(true, true); else showApp(); });
  ipcMain.on('pet:act', (e, act, data) => {
    if (!fromPet(e)) return;
    if (act === 'grab') grab();
    else if (act === 'drop') drop();
    else if (act === 'close-chat') openChat(false);
    else if (act === 'open-app') showApp();
    else toStudio({ type: 'act', act: String(act), data });
  });

  /** Called once for every studio window. */
  function attach(win) {
    main = win;
    focused = true;
    const onBlur = () => { clearTimeout(blurTimer); blurTimer = setTimeout(() => { if (alive(main) && !main.isFocused() && main.isEnabled()) { focused = false; update(); } }, 250); }; // a file dialog of the studio disables it: not another program
    const onFocus = () => { clearTimeout(blurTimer); focused = true; rememberPlace(); update(); };
    win.on('blur', onBlur);
    win.on('focus', onFocus);
    const seen = () => toStudio({ type: 'screen', hidden: !alive(main) || !main.isVisible() || main.isMinimized() });
    for (const ev of ['minimize', 'restore', 'hide', 'show']) win.on(ev, seen);
    win.on('minimize', update);
    win.on('restore', onFocus);
    win.on('hide', update);
    win.on('show', () => { dropTray(); onFocus(); });
    win.on('move', rememberPlace);
    win.on('resize', rememberPlace);
    const onScreens = () => { if (!away) return; pos = inside(pos, areaAt(middle())); if (dock) dock = inside(dock, areaAt(dock)); placePet(); if (chatOpen) placeChat(); };
    screen.on('display-metrics-changed', onScreens);
    screen.on('display-removed', onScreens);
    // The pet never keeps the program alive: it goes together with the studio.
    win.on('closed', () => {
      screen.removeListener('display-metrics-changed', onScreens);
      screen.removeListener('display-removed', onScreens);
      clearTimeout(timer); clearTimeout(blurTimer); timer = 0; away = false; chatOpen = false; view = null; main = null;
      dropTray();
      for (const w of [chat, pet]) if (alive(w)) w.destroy();
      pet = null; chat = null;
    });
  }

  return { attach, showApp, hideApp, info: () => ({ away, chatOpen, pos, dock, solid, tray: !!tray, focused }) };
}

module.exports = { createPetWindow, glide, PET, AT, BOX };
