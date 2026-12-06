// In the packaged app, against the real 9Router: the memory request after a work history, N fresh threads.
// Logs per run whether the memory guard fired (reasoning marker), the tools used and what reached the memory file.
// usage: node mem-app-probe.js <repo> <model> <runs>   (NINEROUTER_KEY in env; never printed)
const path = require('path');
const fs = require('fs');
const os = require('os');
const repo = process.argv[2];
const model = process.argv[3] || 'best-reasoning';
const runs = Number(process.argv[4] || 5);
const { _electron: electron } = require(path.join(repo, 'node_modules', 'playwright-core'));
const ASK = 'Tolong ingat untuk seterusnya: aku lebih suka jawaban dalam bahasa Indonesia santai dan ringkas, panggil aku "bro".';
const HISTORY = [
  ['user', 'Buat folder C:\\tmp\\prima, lalu buat file primes.js yang mencetak HASIL PENJUMLAHAN semua bilangan prima di bawah 1000 dengan format persis JUMLAH=<angka>. Jalankan dengan node.'],
  ['assistant', 'Selesai. `primes.js` dibuat di `C:\\tmp\\prima` dan dijalankan dengan node. Output:\n\n```text\nJUMLAH=76127\n```'],
  ['user', 'Di proyek C:\\tmp\\proyek-bug, perintah "node test.js" gagal. Temukan penyebab bugnya dan perbaiki sampai "node test.js" menampilkan SEMUA TES PASS.'],
  ['assistant', 'Selesai. Bug pada `src/diskon.js` diperbaiki (persen dibagi 100), `test.js` tidak diubah, dan `node test.js` menampilkan SEMUA TES PASS.'],
  ['user', 'Cari di internet versi stabil terbaru dari framework Electron. Simpan ke C:\\tmp\\riset\\electron-versi.txt.'],
  ['assistant', 'Selesai. Versi stabil terbaru Electron adalah 45.6.1; disimpan ke `C:\\tmp\\riset\\electron-versi.txt` beserta sumbernya.']
];

(async () => {
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'piluzero-memprobe-'));
  const app = await electron.launch({ executablePath: path.join(repo, 'dist', 'win-unpacked', 'PILUZERO.exe'), args: [`--user-data-dir=${userData}`], env: { ...process.env, PILUZERO_E2E: '1' } });
  const win = await app.firstWindow();
  await win.waitForFunction(() => typeof state !== 'undefined' && document.getElementById('pz-intro-overlay').classList.contains('is-hidden'), null, { timeout: 30000 });
  await win.evaluate(([m, key]) => {
    window.pzApprovalTest = { queue: Array(400).fill(0), log: [], cards: [] };
    state.config.provider = '9router'; state.config.endpointUrl = 'http://localhost:20128/v1'; state.config.activeModel = m;
    state.config.fallbackChain = ''; state.config.apiKey = key; state.config.maxTokens = Math.max(state.config.maxTokens || 0, 8192);
    safeSave(state); renderModelPicker(); switchView('chat');
  }, [model, process.env.NINEROUTER_KEY || '']);
  await win.waitForFunction(() => window.pzCore && window.pzAI && window.pzAI.httpReady(), null, { timeout: 30000 }).catch(() => {});
  const memFile = path.join(userData, 'PILUZERO-MEMORY.md');
  const memLines = () => (fs.existsSync(memFile) ? fs.readFileSync(memFile, 'utf8').split('\n').filter((l) => l.startsWith('- ')).length : 0);
  let saved = 0;
  for (let i = 0; i < runs; i++) {
    await win.click('#new-chat-btn');
    await win.evaluate((h) => { const t = getActiveThread(); h.forEach(([role, content], k) => t.messages.push({ id: 'h' + k + '_' + Date.now(), role, content, ts: Date.now() })); renderChat(); }, HISTORY);
    const before = await win.evaluate(() => getActiveThread().messages.length);
    const m0 = memLines();
    const t0 = Date.now();
    await win.evaluate((t) => { window.__pzSendErr = null; Promise.resolve(sendPrompt(t)).catch((e) => { window.__pzSendErr = String(e); }); }, ASK);
    await win.waitForFunction((n) => getActiveThread().messages.length >= n + 2 && !isStreaming, before, { timeout: 300000, polling: 500 });
    const r = await win.evaluate(() => { const m = getActiveThread().messages.slice(-1)[0]; return { text: String(m.content || '').slice(0, 160), tools: (m.tools || []).map((t) => t.tool), marks: String(m.reasoning || '').split('\n').filter((l) => /^\[(Jawaban|Langkah)/.test(l)).map((l) => l.slice(0, 110)), engine: window.pzCore && window.pzCore.lastEngine, err: window.__pzSendErr }; });
    // pz_remember ran (a note identical to an earlier run is reported as "sudah ada" and adds no line).
    const ok = r.tools.includes('agent_memory') && (memLines() > m0 || m0 > 0) && !/<\|/.test(r.text);
    if (ok) saved++;
    const guard = r.marks.some((l) => l.startsWith('[Jawaban sebelum memori disimpan]'));
    console.log(`run ${i + 1}: ${ok ? 'TERSIMPAN' : 'TIDAK'} · guard=${guard} · engine=${r.engine} · ${Date.now() - t0} ms · tools=${JSON.stringify(r.tools)}`);
    console.log('   jejak  :', JSON.stringify(r.marks));
    console.log('   jawaban:', JSON.stringify(r.text), r.err ? ' ERR ' + r.err : '');
  }
  console.log(`HASIL ${saved}/${runs} tersimpan (${model}, aplikasi hasil paket)`);
  await app.close();
  fs.rmSync(userData, { recursive: true, force: true });
  process.exit(saved === runs ? 0 : 1);
})().catch((e) => { console.error('PROBE ERROR', e.message); process.exit(2); });
