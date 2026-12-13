/**
 * Finding a model server that is slow, stuck, broken or not there (seen while releasing v1.3.0: 9Router was running but
 * needed more than 9 seconds for its model list, and the studio said "Tidak ada server model yang berjalan").
 * The studio may only say what it really saw: refused = not running, open but silent = slow, an error = that error.
 *
 *   node tests/ui/detect.test.js [--packaged]        PZ_EXE=<old build> shows that the checks fail there
 *
 * The servers below are real HTTP servers on this computer; only their manners are chosen by the test.
 */
'use strict';
const http = require('http');
const net = require('net');
const { launch, ROOT } = require('./lib');

const results = [];
const check = (name, ok, detail) => { results.push(!!ok); console.log(`${ok ? 'OK   ' : 'GAGAL'} ${name}${detail ? ' · ' + detail : ''}`); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const KEY = 'pz-detect-test-key';

/** manners: list = ms to wait | 'hang' | HTTP error number | 'html'; key = server wants KEY; keyMs = ms | 'hang' for the zero-token key check */
async function modelServer(manners) {
  const m = { list: 0, key: false, keyMs: 0, models: ['model-uji'], ...manners };
  const seen = { list: 0, check: 0, chat: 0 };
  const open = new Set();
  const srv = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', async () => {
      const send = (code, obj, type) => { if (!res.destroyed) { res.writeHead(code, { 'Content-Type': type || 'application/json', 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*' }); res.end(typeof obj === 'string' ? obj : JSON.stringify(obj)); } };
      if (req.method === 'OPTIONS') return send(204, '');
      const hasKey = req.headers.authorization === 'Bearer ' + KEY;
      if (/\/models$/.test(req.url)) {
        seen.list++;
        if (m.list === 'hang') return;
        if (m.list === 'html') return send(200, '<!doctype html><title>bukan server model</title>', 'text/html');
        if (m.list >= 400 && m.list < 600) return send(m.list, { error: { message: 'rusak' } });
        await sleep(m.list);
        return send(200, { data: m.models.map((id) => ({ id, owned_by: 'combo' })) });
      }
      const j = JSON.parse(body || '{}');
      if (/key-probe/.test(j.model || '')) {
        seen.check++;
        // Only a request that carries a key is slow: the anonymous one is how the app learns that a key is needed.
        if (req.headers.authorization) { if (m.keyMs === 'hang') return; await sleep(m.keyMs); }
        return m.key && !hasKey ? send(401, { error: { message: 'Invalid API key' } }) : send(404, { error: { message: 'model not found' } });
      }
      seen.chat++;
      if (m.key && !hasKey) return send(401, { error: { message: 'Invalid API key' } });
      return send(200, { choices: [{ message: { role: 'assistant', content: 'OK' } }] });
    });
  });
  srv.on('connection', (s) => { open.add(s); s.on('close', () => open.delete(s)); });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  return { m, seen, port: srv.address().port, close: () => { open.forEach((s) => s.destroy()); return new Promise((r) => srv.close(r)); } };
}
/** A port on which nothing listens. */
async function freePort() {
  const s = net.createServer();
  await new Promise((r) => s.listen(0, '127.0.0.1', r));
  const { port } = s.address();
  await new Promise((r) => s.close(r));
  return port;
}

const targets = (o) => Object.entries(o).map(([id, port]) => `${id}=http://127.0.0.1:${port}/v1`).join(';');
const now = (ctx) => ctx.ev(() => ({ kind: pzAI.status.kind, text: pzAI.status.text, provider: state.config.provider, model: state.config.activeModel, connected: pzAI.isConnected(),
  bar: (() => { const b = document.getElementById('pz-ai-setup'); return b && !b.classList.contains('hidden') ? b.innerText.replace(/\s+/g, ' ') : ''; })() }));
/** Waits until the search is over; collects every text the bar showed meanwhile. */
async function settled(ctx, ms) {
  const texts = new Set();
  const end = Date.now() + (ms || 40000);
  for (;;) {
    const s = await now(ctx);
    if (s.bar) texts.add(s.bar);
    if (!['idle', 'checking'].includes(s.kind) || Date.now() > end) return { ...s, texts: [...texts] };
    await sleep(120);
  }
}
const NOT_RUNNING = /tidak ada server model yang berjalan|9Router[^.]{0,40}tidak berjalan/i;

async function scene(env, fn) {
  const ctx = await launch({ env: { PILUZERO_DETECT_TARGETS: env } });
  try { await fn(ctx); } catch (e) { check('skenario selesai tanpa error', false, e.message.split('\n')[0]); }
  if (ctx.errors.filter((e) => /pageerror/.test(e)).length) check('tanpa error halaman', false, ctx.errors.join(' | ').slice(0, 300));
  await ctx.close();
}

(async () => {
  console.log(`\nDeteksi server model — ${ROOT}\n`);

  // 0. A server that closes a kept-alive connection just as the next request arrives (no window needed for this one).
  {
    const d = require('../../src/ai-detect');
    const used = new WeakSet();
    const closing = http.createServer((q, r) => {
      if (used.has(q.socket)) { q.socket.destroy(); return; }
      used.add(q.socket);
      q.resume();
      q.on('end', () => { const list = /models$/.test(q.url); r.writeHead(list ? 200 : 401, { 'Content-Type': 'application/json' }); r.end(list ? '{"data":[{"id":"m"}]}' : '{"error":{"message":"key"}}'); });
    });
    await new Promise((r) => closing.listen(0, '127.0.0.1', r));
    const [r] = await d.detectProviders({ targets: [{ id: '9router', name: '9Router', base: `http://127.0.0.1:${closing.address().port}/v1`, list: '/models', kind: 'openai', timeoutMs: 3000 }] });
    check('server menutup koneksi lama: pemeriksaan key tetap terjawab', r.state === 'ok' && r.needsKey === true, JSON.stringify({ state: r.state, needsKey: r.needsKey }));
    await new Promise((res) => { closing.closeAllConnections(); closing.close(res); });
  }

  // 1. Slow, not dead: the list needs longer than the first look (3 s in tests, 9 s for a user).
  let srv = await modelServer({ list: 5000 });
  await scene(targets({ '9router': srv.port, ollama: await freePort() }), async (ctx) => {
    const s = await settled(ctx);
    check('9Router lambat: tetap tersambung sendiri, tanpa klik apa pun', s.kind === 'connected' && s.provider === '9router' && s.model === 'model-uji', JSON.stringify({ kind: s.kind, text: s.text }));
    check('9Router lambat: selama menunggu bar bilang lambat, tidak pernah "tidak berjalan"', s.texts.some((t) => /9Router.{0,40}lambat/i.test(t)) && !s.texts.some((t) => NOT_RUNNING.test(t)), s.texts.join(' || ').slice(0, 420));
    await ctx.shot('detect-lambat');
  });
  await srv.close();

  // 2. Stuck: the port accepts, nothing ever comes back.
  srv = await modelServer({ list: 'hang' });
  await scene(targets({ '9router': srv.port, ollama: await freePort() }), async (ctx) => {
    const s = await settled(ctx);
    check('9Router macet: tidak disebut "tidak berjalan"', s.kind !== 'checking' && !s.connected && !NOT_RUNNING.test(s.text), s.text);
    check('9Router macet: bilang belum menjawab, berapa lama ditunggu, dan apa yang bisa dilakukan', /9Router.*belum menjawab.*\d+ detik/i.test(s.text) && /deteksi ulang/i.test(s.text), s.text);
    check('server lain yang memang mati disebut tidak berjalan', /Ollama[^.]*tidak berjalan/i.test(s.text), s.text);
    const reply = await ctx.ev(() => pzAI.notConnectedReply());
    check('balasan chat tanpa model ikut jujur (tanpa "timeout 3000ms")', /9Router\*\*[^\n]*belum menjawab/i.test(reply) && !/\d+ms/.test(reply), (reply.match(/- \*\*9Router[^\n]*/) || [''])[0]);
    await ctx.shot('detect-macet');
    // It recovers: one real click is enough.
    srv.m.list = 0;
    await ctx.win.click('[data-pz-ai="detect"]');
    await sleep(300);
    const again = await settled(ctx);
    check('setelah 9Router pulih, satu klik "Deteksi ulang" menyambungkan', again.kind === 'connected' && again.model === 'model-uji', again.text);
  });
  await srv.close();

  // 3. Really not there: quick and plain.
  await scene(targets({ '9router': await freePort(), ollama: await freePort() }), async (ctx) => {
    const t0 = Date.now();
    await settled(ctx);
    await ctx.ev(() => pzAI.autoConnect({ force: true }));
    const s = await settled(ctx);
    check('tidak ada server sama sekali: dijawab cepat dan apa adanya', s.kind === 'none' && /Tidak ada server model yang berjalan/.test(s.text) && Date.now() - t0 < 5000, `${s.text} · ${Date.now() - t0} ms`);
  });

  // 4. The server answers, but with an error; another program on LM Studio's port.
  srv = await modelServer({ list: 500 });
  let other = await modelServer({ list: 'html' });
  await scene(targets({ '9router': srv.port, lmstudio: other.port }), async (ctx) => {
    const s = await settled(ctx);
    check('9Router menjawab error: HTTP 500 disebut, bukan "tidak berjalan"', /9Router[^.]*HTTP 500/i.test(s.text) && !NOT_RUNNING.test(s.text), s.text);
    check('program lain di port LM Studio: tidak disebut "berjalan, 0 model"', /LM Studio[^.]*(program lain|bukan daftar model)/i.test(s.text) && !/LM Studio\*\*: berjalan/.test(await ctx.ev(() => pzAI.notConnectedReply())), s.text);
  });
  await srv.close(); await other.close();

  // 5. A silent program on another port must not keep a working server waiting.
  srv = await modelServer({ list: 100 });
  other = await modelServer({ list: 'hang' });
  await scene(targets({ '9router': srv.port, lmstudio: other.port }), async (ctx) => {
    const s = await settled(ctx);
    check('port lain yang macet tidak menahan 9Router yang sehat', s.kind === 'connected' && other.seen.list === 1, `${s.text} · LM Studio ditanya ${other.seen.list}x`);
  });
  await srv.close(); await other.close();

  // 6. The key check gets no answer: that is not a rejected key, and the typed key stays.
  srv = await modelServer({ key: true, keyMs: 'hang' });
  await scene(targets({ '9router': srv.port }), async (ctx) => {
    let s = await settled(ctx);
    check('9Router ber-key: meminta API key', s.kind === 'needs-key', s.text);
    await ctx.win.fill('#pz-ai-key', KEY);
    await ctx.win.click('[data-pz-ai="key"]');
    await sleep(300);
    s = await settled(ctx);
    const typed = await ctx.ev(() => (document.getElementById('pz-ai-key') || {}).value || '');
    check('pemeriksaan key tidak dijawab: tidak disebut "ditolak"', s.kind === 'needs-key' && !/ditolak|menolak/i.test(s.text) && /belum menjawab/i.test(s.text), s.text);
    check('key yang sudah diketik tidak hilang', typed === KEY, typed ? 'masih ada' : 'kosong');
    srv.m.keyMs = 0;
    await ctx.win.click('[data-pz-ai="key"]');
    await sleep(300);
    s = await settled(ctx);
    check('klik "Hubungkan" lagi: tersambung', s.kind === 'connected', s.text);
    // A wrong key is still called wrong.
    await ctx.ev(() => { state.config.provider = 'none'; state.config.activeModel = ''; state.config.endpointUrl = ''; state.config.providerKeys = {}; state.config.apiKey = ''; return pzAI.autoConnect({ force: true }); });
    await ctx.win.fill('#pz-ai-key', 'kunci-salah');
    await ctx.win.click('[data-pz-ai="key"]');
    await sleep(300);
    s = await settled(ctx);
    check('key yang salah tetap disebut ditolak', s.kind === 'needs-key' && /ditolak/i.test(s.text), s.text);
    // A stored key whose check is slow is tried, not asked for again.
    srv.m.keyMs = 'hang';
    await ctx.ev((k) => { state.config.providerKeys = { '9router': k }; return pzAI.autoConnect({ force: true }); }, KEY);
    s = await settled(ctx);
    check('key tersimpan + pemeriksaan lambat: langsung dicoba, tidak diminta lagi', s.kind === 'connected', s.text);
  });
  await srv.close();

  // 7. Choosing 9Router in Providers & Deploy while it is slow, and choosing something else while the app still waits.
  srv = await modelServer({ list: 5000 });
  await scene(targets({ '9router': srv.port }), async (ctx) => {
    await settled(ctx);
    await ctx.ev(() => { state.config.provider = 'none'; state.config.activeModel = ''; state.config.endpointUrl = ''; switchView('model'); switchModelSubtab('endpoints'); renderModelConfigView(); });
    await ctx.win.click('[data-select-provider="9router"]');
    await sleep(300);
    const s = await settled(ctx);
    check('kartu 9Router diklik saat lambat: ditunggu lalu tersambung', s.kind === 'connected' && s.provider === '9router', s.text);

    srv.m.list = 6000;
    await ctx.ev(() => { state.config.provider = 'none'; state.config.activeModel = ''; state.config.endpointUrl = ''; pzAI.autoConnect({ force: true }); renderModelConfigView(); });
    await sleep(4000); // inside the patient wait
    await ctx.win.click('[data-select-provider="openai"]');
    await sleep(7000);
    const after = await now(ctx);
    check('provider lain dipilih saat menunggu: pilihan itu tidak ditimpa', after.provider === 'openai', `provider ${after.provider} · ${after.kind}`);
  });
  await srv.close();

  // 8. "Refresh" in the model menu: a slow server is waited for, a silent one is said, the connection stays.
  srv = await modelServer({ list: 0 });
  await scene(targets({ '9router': srv.port }), async (ctx) => {
    await settled(ctx);
    const refresh = async () => {
      if (!(await ctx.ev(() => document.getElementById('model-picker-menu').matches(':popover-open')))) await ctx.win.click('#model-picker-btn');
      await ctx.win.click('#model-picker-refresh');
      await ctx.win.waitForFunction(() => !document.getElementById('model-picker-refresh').disabled, null, { timeout: 30000 });
    };
    srv.m.list = 5000; srv.m.models = ['model-uji', 'model-baru'];
    await refresh();
    let s = await now(ctx);
    check('refresh model saat 9Router lambat: model baru tetap masuk', s.kind === 'connected' && await ctx.ev(() => state.models.some((m) => m.id === 'model-baru')), s.model);
    srv.m.list = 'hang';
    await ctx.ev(() => { window.__toasts = []; const o = showToast; showToast = function (m, k) { window.__toasts.push(String(m)); return o.apply(this, arguments); }; });
    await refresh();
    s = await now(ctx);
    const t = await ctx.ev(() => window.__toasts.join(' | '));
    check('refresh model saat 9Router macet: dikatakan, sambungan dan model lama tetap', /belum diperbarui.*belum menjawab/i.test(t) && s.kind === 'connected' && s.model === 'model-uji' && !s.bar, t || '(tanpa pemberitahuan)');
  });
  await srv.close();

  // 9. No models yet (a fresh Ollama answers {"models":null}).
  const empty = http.createServer((_q, r) => { r.writeHead(200, { 'Content-Type': 'application/json' }); r.end('{"models":null}'); });
  await new Promise((r) => empty.listen(0, '127.0.0.1', r));
  await scene(targets({ '9router': await freePort(), ollama: empty.address().port }), async (ctx) => {
    const s = await settled(ctx);
    check('Ollama tanpa model: "belum punya model", bukan "tidak berjalan"', /Ollama berjalan, tetapi belum punya model/.test(s.text) && /9Router tidak berjalan/.test(s.text), s.text);
  });
  await new Promise((r) => { empty.closeAllConnections(); empty.close(r); });

  const bad = results.filter((x) => !x).length;
  console.log(`\n${results.length - bad}/${results.length} lolos`);
  process.exit(bad ? 1 : 0);
})().catch((e) => { console.error('GAGAL', e); process.exit(1); });
