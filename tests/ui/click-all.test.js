/**
 * Clicks every control of every view once with a real mouse (at most 3 of a kind in long lists) and reports:
 *   - every script error a click causes (fails the test)
 *   - every control that does nothing at all: no change on screen, in the saved state, no dialog, file, link or sound
 *   node tests/ui/click-all.test.js [--packaged] [--only=params,hub-cron]
 */
'use strict';
const { launch } = require('./lib');
const only = (process.argv.find((a) => a.startsWith('--only=')) || '').slice(7).split(',').filter(Boolean);
// Started on purpose by other tests, or too heavy to start here (model downloads of several GB, the update installer).
const SKIP = /unduh & pasang|muat model|load model|download model|pasang update/i;
const C = 'button, a[href], select, [role=button], [role=option], summary, input[type=checkbox], input[type=radio], label[for]';

(async () => {
  const ctx = await launch();
  const { win, ev, app } = ctx;
  const seen = { dialog: 0, file: 0, download: 0 };
  win.on('dialog', (d) => { seen.dialog++; (d.type() === 'prompt' ? d.accept('Uji') : d.accept()).catch(() => {}); });
  win.on('filechooser', () => { seen.file++; });
  await app.evaluate(({ session, dialog, clipboard }) => {
    global.__pzDown = 0;
    session.defaultSession.on('will-download', (e) => { global.__pzDown++; e.preventDefault(); });
    dialog.showMessageBox = async () => ({ response: 0 }); dialog.showOpenDialog = async () => ({ canceled: true, filePaths: [] }); dialog.showSaveDialog = async () => ({ canceled: true });
    clipboard.writeText('');
  });
  await ctx.size(1500, 900);
  const prepare = () => ev(() => {
    state.execMode = 'auto';
    const t = getActiveThread();
    if (!t.messages.length) t.messages.push({ id: 'u1', role: 'user', content: 'halo', ts: Date.now(), files: [] }, { id: 'a1', role: 'assistant', content: 'Hai\n\n```html\n<h1>Uji</h1>\n```', ts: Date.now(), tools: [], model: 'uji' });
    renderChat(); safeSave(state);
  });
  const click = async (sel) => {
    const p = await ev((q) => { const el = [...document.querySelectorAll(q)].find(window.__pzShown); if (!el) return null; window.__pzUserScrollTo(el); const r = el.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; }, sel);
    if (!p) throw new Error('tidak tampil: ' + sel);
    await win.mouse.click(...p); await win.waitForTimeout(180);
  };
  const reset = async () => {
    await win.keyboard.press('Escape').catch(() => {});
    // The remote preview hides the sidebar: leave it the way a person does, with its own button.
    if (await ev(() => document.body.classList.contains('remote-chat-mode'))) { await ev(() => closeAllRightDrawers()); await click('#exit-remote-mode-btn'); if (await ev(() => document.body.classList.contains('remote-chat-mode'))) throw new Error('mode remote tidak bisa ditinggalkan'); }
    await ev(() => {
      if (typeof isStreaming !== 'undefined' && isStreaming) document.getElementById('stop-stream-btn').click();
      closeAllRightDrawers();
      const menu = document.getElementById('model-picker-menu'); if (menu.matches(':popover-open')) menu.hidePopover();
      ['tools-popover', 'slash-popover', 'exec-mode-menu', 'pet-panel', 'pet-mini-chat'].forEach((id) => { const e = document.getElementById(id); if (e) e.classList.add('hidden'); });
      ['cmd-palette-modal', 'voice-studio-modal', 'sketch-modal', 'projects-modal'].forEach((id) => { const e = document.getElementById(id); if (e) { e.classList.add('hidden'); e.classList.remove('flex'); } });
      const um = document.getElementById('pz-update-modal'); if (um) um.remove();
      if (document.body.classList.contains('web-hidden-mode') && typeof setWebHiddenMode === 'function') setWebHiddenMode(false);
      document.body.classList.remove('web-hidden-mode');
      if (document.body.classList.contains('sidebar-collapsed')) document.getElementById('open-sidebar-btn') && document.body.classList.remove('sidebar-collapsed');
      if (state.focusMode && typeof toggleFocusMode === 'function') toggleFocusMode();
      if (typeof finishPzIntro === 'function') finishPzIntro();
      document.getElementById('prompt-input').value = '';
      switchView('chat');
    });
    await prepare();
    await win.waitForTimeout(60);
  };
  const nav = (v) => async () => { await click(`button.nav-view-btn[data-view="${v}"]`); };
  const places = [
    ['sidebar', async () => {}, '#sidebar'], ['chat', async () => {}, '#view-chat'], ['header', async () => {}, 'header'],
    ['model-menu', () => click('#model-picker-btn'), '#model-picker-menu'], ['tools', () => click('#tools-popover-btn'), '#tools-popover'],
    ['exec-menu', () => click('#exec-mode-btn'), '#exec-mode-menu'], ['palette', () => click('#open-cmd-palette-btn'), '#cmd-palette-modal'],
    ['params', () => click('#toggle-params-btn'), '#params-drawer'],
    ['artifact', async () => { await ev(() => window.pzArtifacts.fromReply('```html\n<!doctype html><title>Uji</title><h1>Uji</h1>\n```', 'Uji').then(() => null)); await ev(() => window.pzArtifacts.settled(9000)); }, '#artifact-drawer'],
    ['browser', async () => { await ev(() => { document.getElementById('hdr-br-url').value = 'data:text/html,uji'; }); await click('#toggle-browser-btn'); }, '#browser-drawer'],
    ['pet', () => click('#toggle-pet-panel-btn'), '#pet-panel'], ['projects', () => click('#open-projects-modal-btn'), '#projects-modal'],
    ['update', () => click('#toggle-update-btn'), '#pz-update-modal'],
    ['sketch', async () => { await ev(() => [...document.querySelectorAll('button')].find((b) => /Sketch/.test(b.textContent) && b.offsetParent).click()); await win.waitForTimeout(200); }, '#sketch-modal'],
    ...['memory', 'skills', 'agents', 'cron', 'tasks', 'vault'].map((t) => ['hub-' + t, async () => { await click('#toggle-hub-btn'); await click(`[data-hub-tab="${t}"]`); }, '#hub-drawer']),
    ['orchestrator', () => ev(() => switchView('orchestrator')), '#view-orchestrator'],
    ...['suite', 'arena'].map((t) => ['eval-' + t, async () => { await nav('eval')(); await click(`[data-eval-subtab="${t}"]`); }, '#view-eval']),
    ...['js', 'unit', 'inspect', 'prompts', 'catalog'].map((t) => ['toolkit-' + t, async () => { await nav('toolkit')(); await click(`[data-tk-tab="${t}"]`); }, '#view-toolkit']),
    ...['localai', 'endpoints', 'telemetry', 'remote'].map((t) => ['model-' + t, async () => { await nav('model')(); await click(`[data-model-subtab="${t}"]`); }, '#view-model'])
  ].filter((p) => !only.length || only.includes(p[0]));
  let clicked = 0; let broken = 0; const dead = [];
  await prepare();
  for (const [name, open, root] of places) {
    const t0 = Date.now();
    await reset();
    try { await open(); } catch (e) { broken++; console.log(`GAGAL ${name}: ${e.message.split('\n')[0]}`); continue; }
    // A kind = same tag, classes and data-attribute names; long lists are sampled.
    const todo = await ev(([r, c]) => {
      const kinds = {}; const out = [];
      [...document.querySelectorAll(r)].forEach((box) => box.querySelectorAll(c).forEach((el) => {
        if (!window.__pzShown(el) || el.disabled) return;
        const kind = el.tagName + '|' + Object.keys(el.dataset).join(',') + '|' + (Object.keys(el.dataset).length ? '' : el.id || el.className);
        kinds[kind] = (kinds[kind] || 0) + 1;
        const all = [...document.querySelectorAll(r + ' ' + el.tagName.toLowerCase())];
        if (kinds[kind] <= 3 || (!el.id ? false : true)) out.push([el.tagName.toLowerCase(), all.indexOf(el), window.__pzName(el)]);
      }));
      return out;
    }, [root, C]);
    let n = 0;
    for (const [tag, index, label] of todo) {
      if (SKIP.test(label)) continue;
      const mark = ctx.errors.length;
      let did = false; let outside = false;
      try {
       for (const wait of [0, 700]) { // a view may still be moving right after it opened: look again, slower
        if (did || outside) break;
        await reset(); await open(); await win.waitForTimeout(wait);
        const p = await ev(([r, t, i]) => {
          const el = document.querySelectorAll(r + ' ' + t)[i];
          if (!el || !window.__pzShown(el)) return null;
          window.__pzUserScrollTo(el);
          const b = el.getBoundingClientRect();
          const art = '[id*=guardian], [id*=mascot], [class*=mascot], [id*=pet-canvas], canvas, #pz-intro-overlay';
          window.__pzSeen = 0;
          if (window.__pzObs) window.__pzObs.disconnect();
          window.__pzObs = new MutationObserver((l) => { for (const m of l) if (!(m.target.closest && m.target.closest(art)) && (m.type === 'childList' || m.oldValue !== m.target.getAttribute(m.attributeName))) window.__pzSeen++; });
          window.__pzState = JSON.stringify(state); window.__pzFocus = document.activeElement; window.__pzScroll = [...document.querySelectorAll('*')].reduce((s, e) => s + e.scrollTop, 0);
          window.__pzObs.observe(document.body, { subtree: true, childList: true, attributes: true, attributeOldValue: true, attributeFilter: ['class', 'open', 'style', 'aria-expanded', 'aria-selected', 'hidden', 'src', 'data-mode'] });
          window.__pzVal = el.checked + '|' + el.value;
          const x = b.left + b.width / 2, y = b.top + b.height / 2;
          window.__pzHit = window.__pzName(document.elementFromPoint(x, y));
          return [x, y];
        }, [root, tag, index]);
        if (!p) { did = true; break; }
        const was = { ...seen, down: await app.evaluate(() => global.__pzDown) };
        await ctx.opened();
        await win.mouse.click(...p); await win.waitForTimeout(260);
        if (tag === 'select') await win.keyboard.press('Escape');
        if (!wait) { n++; clicked++; }
        did = await ev(([r, t, i]) => { const el = document.querySelectorAll(r + ' ' + t)[i]; window.__pzObs.disconnect(); return window.__pzSeen > 0 || window.__pzState !== JSON.stringify(state) || (document.activeElement !== window.__pzFocus && /INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName)) || (el && el.checked + '|' + el.value !== window.__pzVal) || [...document.querySelectorAll('*')].reduce((s, e) => s + e.scrollTop, 0) !== window.__pzScroll; }, [root, tag, index]);
        outside = (await ctx.opened()).length || seen.dialog !== was.dialog || seen.file !== was.file || (await app.evaluate(({ clipboard }) => { const d = global.__pzDown + '|' + clipboard.readText(); clipboard.writeText(''); return d; })) !== was.down + '|';
       }
       if (!did && !outside) dead.push(`${name}: ${label} (kena: ${await ev(() => window.__pzHit)})`);
      } catch (e) { broken++; console.log(`GAGAL ${name} · ${label}: ${e.message.split('\n')[0]}`); }
      const errs = ctx.errors.slice(mark).filter((e) => !/net::ERR|Blocked autofocus|status of (401|404|405)/.test(e));
      if (errs.length) { broken++; console.log(`GAGAL ${name} · ${label}: ${errs[0]}`); }
    }
    console.log(`${name}: ${n} tombol diklik · ${((Date.now() - t0) / 1000).toFixed(0)} dtk`);
  }
  if (dead.length) console.log(`\nTidak bereaksi (${dead.length}):\n  ` + dead.join('\n  '));
  await ctx.close();
  console.log(broken ? `\n${broken} gagal dari ${clicked} klik` : `\nSemua lolos: ${clicked} klik tanpa error, ${dead.length} tanpa reaksi`);
  process.exit(broken ? 1 : 0);
})().catch((e) => { console.error('CRASH', e); process.exit(1); });
