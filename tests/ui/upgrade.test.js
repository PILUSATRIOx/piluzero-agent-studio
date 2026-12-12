/**
 * Updating must not lose anything: a profile made by an older release is opened with this build, twice.
 *   node tests/ui/upgrade.test.js "C:/Program Files/PILUZERO/PILUZERO.exe" [--packaged]
 */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { launch } = require('./lib');
const old = process.argv.slice(2).find((a) => /\.exe$/i.test(a));
if (!old || !fs.existsSync(old)) { console.log('LEWATI: sebutkan PILUZERO.exe rilis lama'); process.exit(0); }
let bad = 0;
const check = (name, ok, extra) => { if (!ok) bad++; console.log(`${ok ? 'OK   ' : 'GAGAL'} ${name}${extra ? '  ' + String(extra).slice(0, 300) : ''}`); };
const read = () => ({
  threads: state.threads.map((t) => [t.title, t.messages.map((m) => m.role + ':' + m.content).join('|')]),
  tasks: state.tasks.map((t) => t.text), skills: state.skills.map((s) => s.name), crons: state.crons.map((c) => c.expr),
  key: state.config.apiKey, model: state.config.activeModel, url: state.config.endpointUrl, temp: state.config.temperature,
  arts: state.artifacts.map((a) => a.title), theme: document.documentElement.className
});
(async () => {
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'pz-up-'));
  try {
    let ctx = await launch({ exe: old, userData });
    const from = await ctx.app.evaluate(({ app }) => app.getVersion());
    await ctx.ev(() => {
      const t = getActiveThread(); t.title = 'Obrolan lama';
      t.messages.push({ id: 'm1', role: 'user', content: 'ingat kode ZX-42 ya', time: '10.00' }, { id: 'm2', role: 'assistant', content: 'Siap, **ZX-42**.', time: '10.01', tools: [] });
      state.threads.push({ id: 'th_lama2', title: 'Obrolan kedua', messages: [{ id: 'm3', role: 'user', content: 'halo é 你好', time: '09.00' }] });
      state.tasks.push({ id: 'tk1', text: 'servis trafo', done: false });
      state.skills.push({ id: 'sk_lama', name: 'Gaya laporanku', desc: 'x', body: 'Tulis singkat.', enabled: true, source: 'user' });
      state.crons.push({ id: 'cr1', name: 'Ringkas', expr: '30 7 * * 1-5', prompt: 'ringkas', enabled: false });
      Object.assign(state.config, { provider: 'custom', endpointUrl: 'http://127.0.0.1:9/v1', apiKey: 'kunci-uji-123', activeModel: 'model-lama', temperature: 0.37 });
      state.artifacts.unshift({ id: 'ar1', title: 'Halaman lama', lang: 'html', code: '<h1>Lama</h1>', createdAt: '10.00' });
      safeSave(state);
    });
    await ctx.win.waitForTimeout(8000); // Chromium writes localStorage a few seconds late
    const a = await ctx.ev(read);
    await ctx.close(true);

    for (const round of ['pertama', 'kedua']) {
      ctx = await launch({ userData });
      const b = await ctx.ev(read);
      const to = await ctx.app.evaluate(({ app }) => app.getVersion());
      const R = (n) => `${from} -> ${to}, dibuka ${round}: ${n}`;
      check(R('semua percakapan utuh'), JSON.stringify(a.threads) === JSON.stringify(b.threads), b.threads.map((t) => t[0]).join(', '));
      check(R('tugas, skill, jadwal, artifact utuh'), ['tasks', 'crons', 'arts'].every((k) => JSON.stringify(a[k]) === JSON.stringify(b[k])) && a.skills.every((s) => b.skills.includes(s)), JSON.stringify([b.tasks, b.crons, b.arts, b.skills.length]));
      check(R('API key, server, model, setelan utuh'), b.key === 'kunci-uji-123' && b.url === a.url && b.model === 'model-lama' && b.temp === 0.37, JSON.stringify([b.key === 'kunci-uji-123', b.url, b.model, b.temp]));
      await ctx.ev(() => safeSave(state));
      await ctx.win.waitForTimeout(1500);
      await ctx.close(true);
      const file = path.join(userData, 'studio-state.json');
      const text = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
      check(R('tersimpan di studio-state.json, API key tidak terbaca di file'), text.includes('Obrolan lama') && !text.includes('kunci-uji-123'), `${text.length} karakter`);
    }
  } catch (e) { bad++; console.log('GAGAL (berhenti)', e.stack); } finally { fs.rmSync(userData, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }); }
  console.log(bad ? `\n${bad} gagal` : '\nSemua lolos');
  process.exit(bad ? 1 : 0);
})();
