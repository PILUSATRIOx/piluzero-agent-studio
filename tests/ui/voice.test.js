/**
 * Dictation against a server that behaves like a real 9Router did: it announces three Whisper models and refuses them,
 * its first audio model hangs, two text models answer "no audio was provided" with status 200, one model does not exist
 * any more, seven more hang (more than Chromium's 6 connections to one host), and the last one works. (One after another this took 168 seconds in the v1.2.0 check.)
 *   node tests/ui/voice.test.js [--packaged]
 */
'use strict';
const http = require('http');
const { launch } = require('./lib');
const HANG = ['g/h1', 'g/h2', 'g/h3', 'g/h4', 'g/h5', 'g/h6', 'g/h7'];
const AUDIO = ['best-fast', 'low-latency', 'best-reasoning', 'g/argon', ...HANG, 'g/flash'];
let bad = 0;
const check = (name, ok, extra) => { if (!ok) bad++; console.log(`${ok ? 'OK   ' : 'GAGAL'} ${name}${extra ? '  ' + String(extra).slice(0, 320) : ''}`); };
(async () => {
  const asked = []; let hang = true; let whisper = false;
  const server = http.createServer((q, r) => {
    if (q.method === 'OPTIONS') { r.writeHead(204, { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' }); r.end(); return; }
    let b = ''; q.on('data', (d) => { b += d; }); q.on('end', () => {
      const send = (code, o) => { r.writeHead(code, { 'content-type': 'application/json', 'access-control-allow-origin': '*' }); r.end(JSON.stringify(o)); };
      if (q.url.includes('/models')) return send(200, { data: ['w/whisper-large-v3-turbo', 'w/whisper-large-v3', 'w/whisper-1'].map((id) => ({ id })).concat(AUDIO.map((id) => ({ id, capabilities: { audioInput: true } }))) });
      if (q.url.includes('/audio/transcriptions')) { asked.push('stt'); return whisper ? send(200, { text: 'dari whisper' }) : send(400, { error: { message: 'model not available' } }); }
      const model = JSON.parse(b).model; asked.push(model);
      if (model === 'best-fast' && hang) return undefined; // never answers
      if (HANG.includes(model)) return undefined;
      const say = (content) => send(200, { choices: [{ message: { content } }] });
      if (model === 'low-latency') return say('I can’t transcribe the recording because no audio was provided.');
      if (model === 'best-reasoning') return say("I’m sorry, but I can’t help with that.");
      if (model === 'g/argon') return send(503, { error: { message: '[g/argon] [404]: { "error": "model not found" }' } });
      return setTimeout(() => say('TRANSKRIP: nyalakan lampu teras'), 300);
    });
  });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  const base = `http://127.0.0.1:${server.address().port}/v1`;
  let ctx = await launch();
  const setup = () => ctx.ev(([u, AUDIO_IDS]) => { Object.assign(state.config, { provider: 'custom', endpointUrl: u + '/chat/completions', apiKey: 'x', activeModel: 'best-fast' });
    state.models = ['w/whisper-large-v3-turbo', 'w/whisper-large-v3', 'w/whisper-1', ...AUDIO_IDS].map((id) => ({ id, label: id, tag: 'UJI', voice: !/^w/.test(id), pzProvider: 'custom' })); safeSave(state); }, [base, AUDIO]);
  const talk = async () => { asked.length = 0; const t = Date.now(); const r = await ctx.ev(async () => { const a = new Float32Array(16000); for (let i = 0; i < a.length; i++) a[i] = 0.3 * Math.sin(i / 6); try { return await pzVoice.transcribe(pzVoice.encodeWav(a, 16000)); } catch (e) { return { err: e.message, code: e.code }; } }); return { ...r, ms: Date.now() - t, asked: asked.slice() }; };
  try {
    await setup();
    let r = await talk();
    check('Whisper ditolak, dua model teks menolak, delapan model menggantung: hasil benar di bawah 22 detik', r.text === 'nyalakan lampu teras' && r.model === 'g/flash' && r.ms < 22000, JSON.stringify(r));
    r = await talk();
    check('dikte kedua langsung ke model yang berhasil', r.text === 'nyalakan lampu teras' && r.ms < 2000 && r.asked.join() === 'g/flash', JSON.stringify(r));
    const p = await ctx.ev(() => ["I can't transcribe the recording because no audio was provided.", 'Maaf, saya tidak bisa mendengarkan rekaman audio.', 'PZ_NO_AUDIO', 'TRANSKRIP: (tidak ada rekaman audio)', 'x '.repeat(400), 'TRANSKRIP: jangan lupa, saya tidak bisa datang besok', '**TRANSKRIP:** "Halo dunia"', 'PZ_NO_SPEECH', 'Buka folder Downloads'].map((t) => { try { return pzVoice.transcriptOf(t, 5); } catch (e) { return 'TOLAK'; } }));
    check('hanya transkrip sungguhan yang diterima', JSON.stringify(p) === JSON.stringify(['TOLAK', 'TOLAK', 'TOLAK', 'TOLAK', 'TOLAK', 'jangan lupa, saya tidak bisa datang besok', 'Halo dunia', '', 'Buka folder Downloads']), JSON.stringify(p));
    hang = false;
    // The microphone button itself: record, finish, then a second click cancels a transcription that takes too long.
    await ctx.win.click('#voice-input-btn'); await ctx.win.waitForTimeout(1200); await ctx.win.click('#voice-input-btn');
    await ctx.win.waitForFunction(() => /lampu teras/.test(document.getElementById('prompt-input').value), null, { timeout: 8000 });
    check('tombol mikrofon: hasil masuk ke kolom chat', true, await ctx.ev(() => document.getElementById('prompt-input').value));
    await ctx.ev(() => { document.getElementById('prompt-input').value = ''; state.voiceRoutes = {}; }); hang = true;
    await ctx.win.click('#voice-input-btn'); await ctx.win.waitForTimeout(1200); await ctx.win.click('#voice-input-btn'); await ctx.win.waitForTimeout(1200);
    const tip = await ctx.ev(() => document.getElementById('voice-input-btn').title);
    await ctx.win.click('#voice-input-btn'); await ctx.win.waitForTimeout(400);
    const c = await ctx.ev(() => ({ toast: document.getElementById('toast-container').textContent, v: document.getElementById('prompt-input').value, busy: document.getElementById('voice-input-btn').classList.contains('pz-rec-busy') }));
    check('klik lagi saat mentranskripsi = batal', /batalkan/.test(tip) && /Dikte dibatalkan/.test(c.toast) && !c.v && !c.busy, JSON.stringify({ tip, ...c }));
    r = await talk(); // remembers again, then survives a restart
    await ctx.win.waitForTimeout(1500); const dir = ctx.userData; await ctx.close(true);
    ctx = await launch({ userData: dir }); await setup();
    r = await talk();
    check('ingatan rute tetap ada setelah aplikasi dibuka ulang', r.ms < 2000 && r.asked.join() === 'g/flash', JSON.stringify(r));
    whisper = true; await ctx.ev(() => { Object.values(state.voiceRoutes).forEach((m) => { m.refused = {}; }); }); // a day later
    r = await talk();
    check('Whisper yang sudah berfungsi dipakai lagi', r.text === 'dari whisper' && r.route === 'audio/transcriptions', JSON.stringify(r));
    const errs = ctx.errors.filter((e) => !/status of (400|503)|ERR_ABORTED/.test(e)); check('tidak ada error di studio', !errs.length, errs.slice(0, 3).join(' | '));
  } catch (e) { bad++; console.log('GAGAL (berhenti)', e.message); } finally { await ctx.close(); server.closeAllConnections(); server.close(); }
  console.log(bad ? `\n${bad} gagal` : '\nSemua lolos');
  process.exit(bad ? 1 : 0);
})();
