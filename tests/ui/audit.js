/**
 * Exploratory audit: opens every view, tab, popover, panel and dialog with a real mouse, at several window sizes, and
 * reports every control that is displayed but cannot be reached. One screenshot per state in tests/artifacts/ui.
 *   node tests/ui/audit.js [--packaged] [WxH ...]
 */
'use strict';
const fs = require('fs');
const path = require('path');
const { launch, connectRealRouter, OUT } = require('./lib');

const SIZES = process.argv.slice(2).filter((a) => /^\d+x\d+$/.test(a)).map((s) => s.split('x').map(Number));
if (!SIZES.length) SIZES.push([1500, 860], [1280, 680], [1000, 640]);
const key = process.env.NINEROUTER_KEY || '';

(async () => {
  const ctx = await launch();
  const { win, ev } = ctx;
  const report = [];
  if (key) {
    const c = await connectRealRouter(ctx, key, 'best-fast');
    console.log('9Router:', JSON.stringify(c).split(key).join('[KEY]'));
  }
  // A raw mouse click at the middle of the control, after scrolling the way a person can.
  const click = async (sel) => {
    const p = await ev((q) => {
      const el = [...document.querySelectorAll(q)].find(window.__pzShown);
      if (!el) return null;
      window.__pzUserScrollTo(el);
      const r = el.getBoundingClientRect();
      const x = r.left + r.width / 2, y = r.top + r.height / 2;
      const hit = document.elementFromPoint(x, y);
      return { x, y, ok: !!hit && (el === hit || el.contains(hit)), hit: window.__pzName(hit) };
    }, sel);
    if (!p) throw new Error('not displayed: ' + sel);
    if (!p.ok) throw new Error('cannot click ' + sel + ': covered by ' + p.hit);
    await win.mouse.click(p.x, p.y);
    await win.waitForTimeout(220);
  };
  const reset = async () => {
    await win.keyboard.press('Escape').catch(() => {});
    await ev(() => {
      closeAllRightDrawers();
      const menu = document.getElementById('model-picker-menu'); if (menu.matches(':popover-open')) menu.hidePopover();
      ['tools-popover', 'slash-popover', 'exec-mode-menu', 'pet-panel'].forEach((id) => { const e = document.getElementById(id); if (e) e.classList.add('hidden'); });
      ['cmd-palette-modal', 'voice-studio-modal', 'sketch-modal', 'projects-modal'].forEach((id) => { const e = document.getElementById(id); if (e) { e.classList.add('hidden'); e.classList.remove('flex'); } });
      document.getElementById('prompt-input').value = '';
      const um = document.getElementById('pz-update-modal'); if (um) um.remove();
      switchView('chat');
      const sb = document.getElementById('sidebar'); if (innerWidth < 1024 && sb && !sb.classList.contains('-translate-x-full')) { const b = document.getElementById('sidebar-backdrop'); if (b) b.click(); }
    });
    await win.waitForTimeout(120);
  };
  // Below 1024 px the sidebar is a drawer: open it first, as a person does.
  const nav = (v) => async () => {
    if (await ev(() => innerWidth < 1024)) { await click('#open-sidebar-btn'); await win.waitForTimeout(350); }
    await click(`button.nav-view-btn[data-view="${v}"]`);
    await win.waitForTimeout(350);
  };
  const states = [
    ['chat', async () => {}, 'body'],
    ['model-menu', async () => click('#model-picker-btn'), '#model-picker-menu'],
    ['tools-popover', async () => click('#tools-popover-btn'), '#tools-popover'],
    ['exec-menu', async () => click('#exec-mode-btn'), '#exec-mode-menu'],
    ['slash', async () => { await win.locator('#prompt-input').click(); await win.keyboard.type('/'); await win.waitForTimeout(250); }, '#slash-popover'],
    ['cmd-palette', async () => click('#open-cmd-palette-btn'), '#cmd-palette-modal'],
    ['params', async () => click('#toggle-params-btn'), '#params-drawer'],
    ['artifact-empty', async () => click('#toggle-artifact-btn'), '#artifact-drawer'],
    ['browser', async () => { await click('#toggle-browser-btn'); await win.waitForTimeout(1500); }, '#browser-drawer'],
    ['pet-panel', async () => click('#toggle-pet-panel-btn'), '#pet-panel'],
    ['projects', async () => { if (await ev(() => innerWidth < 1024)) { await click('#open-sidebar-btn'); await win.waitForTimeout(350); } await click('#open-projects-modal-btn'); }, '#projects-modal'],
    ['update', async () => click('#toggle-update-btn'), '#pz-update-modal'],
    ...['memory', 'skills', 'agents', 'cron', 'tasks', 'vault'].map((t) => ['hub-' + t, async () => { await click('#toggle-hub-btn'); await click(`[data-hub-tab="${t}"]`); }, '#hub-drawer']),
    ...['suite', 'arena'].map((t) => ['eval-' + t, async () => { await nav('eval')(); await click(`[data-eval-subtab="${t}"]`); }, '#view-eval']),
    ...['js', 'unit', 'inspect', 'prompts', 'catalog'].map((t) => ['toolkit-' + t, async () => { await nav('toolkit')(); await click(`[data-tk-tab="${t}"]`); }, '#view-toolkit']),
    ...['localai', 'endpoints', 'telemetry', 'remote'].map((t) => ['model-' + t, async () => { await nav('model')(); await click(`[data-model-subtab="${t}"]`); }, '#view-model'])
  ];
  for (const [w, h] of SIZES) {
    const real = await ctx.size(w, h);
    console.log(`\n=== ${real.join('x')}`);
    for (const [name, open, sel] of states) {
      const before = ctx.errors.length;
      let line = '';
      try {
        await open();
        await ctx.shot(`${real.join('x')}-${name}`);
        const r = await ctx.reach(sel);
        line = r.bad.length ? `BAD  ${name}: ${r.bad.length}/${r.total}\n       ` + r.bad.slice(0, 14).join('\n       ') : `ok   ${name}: ${r.total}`;
      } catch (e) {
        await ctx.shot(`${real.join('x')}-${name}-FAIL`);
        line = `FAIL ${name}: ${String(e.message).split('\n').slice(0, 9).join(' / ').slice(0, 700)}`;
      }
      if (ctx.errors.length > before) line += `\n       ERR ${ctx.errors.slice(before).join('\n       ERR ')}`;
      console.log(line);
      report.push({ size: real.join('x'), name, line });
      await reset().catch((e) => console.log('reset failed', e.message));
    }
  }
  fs.writeFileSync(path.join(OUT, 'audit.json'), JSON.stringify(report, null, 1));
  await ctx.close();
  const wrong = report.filter((r) => !/^ok /.test(r.line) || /\n\s+ERR /.test(r.line)).length;
  console.log(wrong ? `\n${wrong} bagian bermasalah` : `\nSemua lolos: ${report.length} bagian`);
  process.exit(wrong ? 1 : 0);
})().catch((e) => { console.error('AUDIT CRASH', e); process.exit(1); });
