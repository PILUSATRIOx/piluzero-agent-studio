/**
 * PILUZERO Desktop Agent Tools
 *
 * Gives the live model (9Router / Ollama / any OpenAI-compatible API) real access to the user's
 * computer through a model-agnostic tag protocol, executed by the native bridge:
 *
 *   <pz_ls path="..."/>            list a folder
 *   <pz_read path="..."/>          read a text file
 *   <pz_write path="...">..</pz_write>  write a file   (confirm in Tanya / Auto)
 *   <pz_cmd>...</pz_cmd>           run a command in cmd.exe (confirm in Tanya / Auto)
 *   <pz_launch target="..."/>      open an app, file or folder (confirm in Tanya)
 *
 * The reply is parsed, the tools run, the results are sent back and the model continues
 * (agent loop, max MAX_STEPS rounds). Permissions (Params -> Izin Akses Komputer) and the
 * Tanya / Auto / Turbo mode are enforced again in the main process.
 */
(function () {
  'use strict';
  const D = window.piluzeroDesktop;
  if (!D || !D.isDesktop) return;

  const MAX_STEPS = 8;
  const MAX_LIST_FOR_MODEL = 400;
  const MAX_READ_FOR_MODEL = 30000;
  const TAG_RE = /<pz_(ls|read|write|cmd|launch)\b((?:\s+[a-z_]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(?:\/>|>([\s\S]*?)<\/pz_\1\s*>)/gi;
  const ATTR_RE = /([a-z_]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/gi;

  let info = null;
  const infoReady = (D.getAppInfo ? D.getAppInfo() : Promise.resolve(null))
    .then((i) => { info = i; return i; })
    .catch(() => null);

  function perms() {
    try { return getSystemPermissions(); } catch (_) { return { fileSystem: true, externalBrowser: true, deviceControl: true }; }
  }
  function mode() {
    try { return state.execMode || 'auto'; } catch (_) { return 'auto'; }
  }
  function enabled() {
    try { return state.tools.desktopAgent !== false; } catch (_) { return true; }
  }

  // ---------------------------------------------------------------- system prompt block
  function systemBlock() {
    if (!enabled()) return '';
    const p = perms();
    const lines = [];
    lines.push('[PILUZERO DESKTOP AGENT — AKSES NYATA KE KOMPUTER PENGGUNA]');
    lines.push('Kamu berjalan di dalam aplikasi desktop PILUZERO di komputer ' + (info && info.platform === 'win32' ? 'Windows' : 'milik') + ' pengguna' + (info && info.user ? ` (user: ${info.user})` : '') + '. Kamu BENAR-BENAR bisa mengakses komputer ini memakai alat di bawah. Jangan pernah menjawab bahwa kamu tidak punya akses ke komputer, file, atau folder pengguna — langsung gunakan alatnya.');
    const tools = [];
    if (p.fileSystem) {
      tools.push('<pz_ls path="C:\\Users\\nama\\Downloads"/>  — melihat isi folder (nama, tipe, ukuran, tanggal ubah)');
      tools.push('<pz_read path="C:\\path\\ke\\file.txt"/>  — membaca isi file teks (maks 10 MB)');
      tools.push('<pz_write path="C:\\path\\ke\\file.txt">isi file lengkap</pz_write>  — membuat / menimpa file');
    }
    if (p.deviceControl) {
      tools.push('<pz_cmd>perintah</pz_cmd>  — menjalankan perintah di cmd.exe (Windows). Untuk PowerShell: powershell -NoProfile -Command "..."');
      tools.push('<pz_launch target="notepad"/>  — membuka aplikasi, file, atau folder (contoh: notepad, calc, explorer, atau path lengkap)');
    }
    if (!tools.length) {
      lines.push('Status: semua izin akses komputer sedang DINONAKTIFKAN pengguna. Jika diminta mengakses file/komputer, jelaskan bahwa izin bisa diaktifkan di Params -> Izin Akses Komputer.');
      return '\n\n' + lines.join('\n');
    }
    lines.push('Alat yang tersedia:');
    tools.forEach((t) => lines.push('- ' + t));
    if (!p.fileSystem) lines.push('- (Akses File & Folder DINONAKTIFKAN pengguna di Params -> Izin Akses Komputer.)');
    if (!p.deviceControl) lines.push('- (Operasi & Kontrol Device DINONAKTIFKAN pengguna di Params -> Izin Akses Komputer.)');
    lines.push('Cara pakai: tulis tag persis seperti format di atas (boleh beberapa sekaligus), JANGAN dibungkus code block, lalu berhenti menulis (cukup tag-nya; jangan menulis bahwa kamu belum menerima hasil). PILUZERO menjalankannya dan mengirim hasilnya pada pesan berikutnya; setelah itu lanjutkan langkah berikutnya atau berikan jawaban akhir tanpa tag. Jangan mengarang isi folder/file/output sebelum menerima hasil alat. Path relatif mengarah ke folder Workspace.');
    if (info && info.paths) {
      const pp = info.paths;
      const named = [['Home', pp.home], ['Desktop', pp.desktop], ['Documents', pp.documents], ['Downloads', pp.downloads], ['Pictures', pp.pictures], ['Music', pp.music], ['Videos', pp.videos], ['Workspace PILUZERO', pp.workspace]]
        .filter((x) => x[1]).map((x) => `${x[0]}: ${x[1]}`);
      lines.push('Folder pengguna: ' + named.join(' | '));
    }
    if (info && info.drives && info.drives.length) lines.push('Drive: ' + info.drives.join(', '));
    const m = mode();
    lines.push(`Mode eksekusi ${m.toUpperCase()}: ` + (m === 'turbo'
      ? 'semua aksi langsung dijalankan.'
      : m === 'ask'
        ? 'menulis file, menjalankan perintah, dan membuka aplikasi meminta konfirmasi pengguna lebih dulu.'
        : 'menulis file dan menjalankan perintah meminta konfirmasi pengguna lebih dulu.') + ' Jika aksi ditolak, hormati keputusan itu.');
    lines.push('WAJIB: pertanyaan tentang kondisi atau isi komputer ini (file, folder, ruang disk, RAM/CPU, proses, aplikasi terpasang, jaringan, spesifikasi) harus dijawab dengan memakai alat lebih dulu. Jangan pernah menebak atau mengarang angka, nama file, atau output.');
    lines.push('Untuk perintah yang menghapus/mengubah banyak data, jelaskan dulu dampaknya dan minta persetujuan pengguna sebelum memakai alat.');
    return '\n\n' + lines.join('\n');
  }

  // ---------------------------------------------------------------- parsing
  function decodeEntities(s) {
    return String(s).replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
  }
  function parseCalls(text) {
    const calls = [];
    const src = String(text || '');
    TAG_RE.lastIndex = 0;
    let m;
    while ((m = TAG_RE.exec(src)) !== null) {
      const attrs = {};
      let a;
      ATTR_RE.lastIndex = 0;
      while ((a = ATTR_RE.exec(m[2] || '')) !== null) attrs[a[1].toLowerCase()] = decodeEntities(a[2] != null ? a[2] : a[3]);
      calls.push({ kind: m[1].toLowerCase(), attrs, body: m[3] != null ? m[3] : '' });
    }
    return calls;
  }
  function stripTags(text, streaming) {
    let s = String(text || '').replace(TAG_RE, '');
    if (streaming) s = s.replace(/<pz_[\s\S]*$/i, ''); // hide a tag that is still being streamed
    // Drop code fences left empty after removing tags.
    s = s.replace(/```[a-z]*\s*```/gi, '');
    return s.replace(/\n{3,}/g, '\n\n').trim();
  }
  function trimBody(s) {
    return String(s || '').replace(/^\r?\n/, '').replace(/\r?\n\s*$/, '');
  }

  // ---------------------------------------------------------------- execution
  function fmtSize(n) {
    if (!n) return '0 B';
    if (n < 1024) return n + ' B';
    if (n < 1048576) return (n / 1024).toFixed(1) + ' KB';
    if (n < 1073741824) return (n / 1048576).toFixed(1) + ' MB';
    return (n / 1073741824).toFixed(2) + ' GB';
  }
  const errText = (e) => String((e && e.message) || e || 'Gagal').replace(/^Error invoking remote method '[^']+': (Error: )?/, '');

  async function execCall(c) {
    const p = perms();
    const path = c.attrs.path || c.attrs.target || trimBody(c.body);
    try {
      if (c.kind === 'ls') {
        if (!p.fileSystem) throw new Error('Izin Akses File & Folder dinonaktifkan di Params -> Izin Akses Komputer.');
        const files = await D.listDir(c.attrs.path || '.');
        const shown = files.slice(0, MAX_LIST_FOR_MODEL);
        const folder = files.length && files[0].path ? files[0].path.replace(/[\\/][^\\/]*$/, '') : (c.attrs.path || '.');
        const listing = shown.map((f) => `${f.type === 'dir' ? '[DIR] ' : '      '}${f.name}${f.type === 'dir' ? '' : '  (' + fmtSize(f.size) + ')'}${f.modified ? '  ' + f.modified.slice(0, 10) : ''}`).join('\n');
        return {
          card: { tool: 'pc_list_folder', input: { path: folder }, output: { folder, total: files.length, folders: files.filter((f) => f.type === 'dir').length, files: files.filter((f) => f.type !== 'dir').length, preview: shown.slice(0, 25).map((f) => (f.type === 'dir' ? f.name + '/' : f.name)) } },
          model: `pz_ls ${folder} -> ${files.length} item${files.length > shown.length ? ` (ditampilkan ${shown.length})` : ''}\n${listing || '(folder kosong)'}`
        };
      }
      if (c.kind === 'read') {
        if (!p.fileSystem) throw new Error('Izin Akses File & Folder dinonaktifkan di Params -> Izin Akses Komputer.');
        const content = await D.readFile(c.attrs.path);
        const cut = content.length > MAX_READ_FOR_MODEL;
        return {
          card: { tool: 'pc_read_file', input: { path: c.attrs.path }, output: { path: c.attrs.path, chars: content.length, preview: content.slice(0, 600) + (content.length > 600 ? '…' : '') } },
          model: `pz_read ${c.attrs.path} -> ${content.length} karakter${cut ? ` (dipotong ke ${MAX_READ_FOR_MODEL})` : ''}\n${content.slice(0, MAX_READ_FOR_MODEL)}`
        };
      }
      if (c.kind === 'write') {
        if (!p.fileSystem) throw new Error('Izin Akses File & Folder dinonaktifkan di Params -> Izin Akses Komputer.');
        const body = trimBody(c.body);
        const res = await D.writeFile(c.attrs.path, body, { confirm: true });
        return {
          card: { tool: 'pc_write_file', input: { path: c.attrs.path }, output: res },
          model: res && res.ok ? `pz_write ${res.path} -> OK, ${res.bytes} byte ditulis` : `pz_write ${c.attrs.path} -> GAGAL: ${(res && res.error) || 'tidak diketahui'}`
        };
      }
      if (c.kind === 'cmd') {
        if (!p.deviceControl) throw new Error('Izin Operasi & Kontrol Device dinonaktifkan di Params -> Izin Akses Komputer.');
        const command = trimBody(c.body) || c.attrs.command || '';
        const res = await D.runCommand(command, c.attrs.cwd || '');
        const out = res || {};
        return {
          card: { tool: 'pc_run_command', input: { command, mode: mode() }, output: { ok: out.ok, exitCode: out.exitCode, cwd: out.cwd, stdout: String(out.stdout || '').slice(0, 1500), stderr: String(out.stderr || '').slice(0, 600), error: out.error } },
          model: out.denied
            ? `pz_cmd ${command} -> DITOLAK pengguna`
            : `pz_cmd ${command} -> exit ${out.exitCode}${out.error ? ' (' + out.error + ')' : ''}\n[stdout]\n${String(out.stdout || '').slice(0, 20000) || '(kosong)'}${out.stderr ? '\n[stderr]\n' + String(out.stderr).slice(0, 6000) : ''}`
        };
      }
      if (c.kind === 'launch') {
        if (!p.deviceControl) throw new Error('Izin Operasi & Kontrol Device dinonaktifkan di Params -> Izin Akses Komputer.');
        const target = c.attrs.target || c.attrs.path || trimBody(c.body);
        const res = await D.launchApp(target);
        return {
          card: { tool: 'pc_launch', input: { target }, output: res },
          model: res && res.ok ? `pz_launch ${target} -> dibuka (${res.method})` : `pz_launch ${target} -> GAGAL: ${(res && res.error) || 'tidak diketahui'}`
        };
      }
    } catch (e) {
      const msg = errText(e);
      return { card: { tool: 'pc_' + c.kind, input: { target: path }, output: { ok: false, error: msg } }, model: `pz_${c.kind} ${path || ''} -> ERROR: ${msg}` };
    }
    return { card: { tool: 'pc_' + c.kind, output: { ok: false, error: 'Alat tidak dikenal' } }, model: `pz_${c.kind} -> alat tidak dikenal` };
  }

  // ---------------------------------------------------------------- agent loop
  const NUDGE_MARK = '[PILUZERO VERIFIKASI]';
  const NO_TOOL = 'PZ_NO_TOOL';
  // Requests about the live state of this computer: answering them without a tool means guessing.
  const COMPUTER_RE = /\b(folder|file|berkas|direktori|directory|disk|drive|ruang (kosong|disk|penyimpanan)|penyimpanan|storage|ram|memori|memory|cpu|gpu|proses|process|task ?manager|aplikasi (yang )?(terpasang|terinstal)|installed|jalankan|perintah|command|cmd|powershell|terminal|buka (aplikasi|folder|file)|komputer ?(ku|saya)?|laptop ?(ku|saya)?|pc ?(ku|saya)|downloads?|documents?|dokumen|desktop)\b|\b[a-z]:(\\|\s|$)/i;
  function lastUserText(msgs) {
    for (let i = msgs.length - 1; i >= 0; i--) if (msgs[i].role === 'user') return String(msgs[i].content || '');
    return '';
  }
  const joinText = (a, b) => (a && b ? a + '\n\n' + b : a || b || '');

  async function call(payload, asstMsg, onDelta) {
    if (!enabled()) return callLiveHttpsModel(payload, onDelta);
    await Promise.race([infoReady, new Promise((r) => setTimeout(r, 1500))]);
    const msgs = payload.slice();
    const block = systemBlock();
    if (block) {
      if (msgs[0] && msgs[0].role === 'system') msgs[0] = { role: 'system', content: msgs[0].content + block };
      else msgs.unshift({ role: 'system', content: block.trim() });
    }
    let shown = '';
    let reasoning = '';
    let last = null;
    const narration = [];
    const p0 = perms();
    const canUseTools = !!(p0.fileSystem || p0.deviceControl);
    const askedAboutComputer = canUseTools && COMPUTER_RE.test(lastUserText(msgs));
    let nudged = false;
    let firstAnswer = '';
    for (let step = 0; step < MAX_STEPS; step++) {
      const rPrefix = reasoning;
      last = await callLiveHttpsModel(msgs, (partial) => {
        onDelta({ content: stripTags(partial.content, true), reasoning: joinText(rPrefix, partial.reasoning || '') });
      });
      if (last.reasoning) reasoning = joinText(rPrefix, last.reasoning);
      const calls = parseCalls(last.content);
      const text = stripTags(last.content);
      shown = text;
      if (!calls.length) {
        // Guard: a computer question answered without any tool is a guess — ask once to verify with real data.
        if (!nudged && step === 0 && askedAboutComputer && !(typeof streamCancelFlag !== 'undefined' && streamCancelFlag)) {
          nudged = true;
          firstAnswer = text;
          if (text) reasoning = joinText(reasoning, '[Jawaban awal tanpa alat — diverifikasi ulang] ' + text);
          onDelta({ content: '_Memverifikasi dengan data nyata dari komputer..._', reasoning });
          msgs.push({ role: 'assistant', content: last.content || '(kosong)' });
          msgs.push({ role: 'user', content: NUDGE_MARK + ' Kamu menjawab tanpa memakai alat. Jika permintaan pengguna membutuhkan data atau aksi nyata di komputer ini, panggil alat yang sesuai SEKARANG (hanya tag, tanpa menebak). Jika memang tidak membutuhkan alat sama sekali, balas persis: ' + NO_TOOL });
          continue;
        }
        if (nudged && (last.content || '').includes(NO_TOOL)) shown = firstAnswer;
        break;
      }
      if (typeof streamCancelFlag !== 'undefined' && streamCancelFlag) break;
      // Text written next to a tool call is narration ("let me check..."), not the answer:
      // keep it in the reasoning trace so the final reply only holds the real result.
      if (text) { narration.push(text); reasoning = joinText(reasoning, `[Langkah ${step + 1}] ${text}`); }

      const report = [];
      for (const c of calls) {
        onDelta({ content: `_Menjalankan ${c.kind === 'cmd' ? 'perintah' : c.kind === 'ls' ? 'daftar folder' : c.kind === 'read' ? 'baca file' : c.kind === 'write' ? 'tulis file' : 'buka aplikasi'}..._`, reasoning });
        const r = await execCall(c);
        if (asstMsg && Array.isArray(asstMsg.tools)) asstMsg.tools.push(r.card);
        report.push(r.model);
        try { renderChat(); } catch (_) {}
      }
      msgs.push({ role: 'assistant', content: last.content || '(memanggil alat)' });
      msgs.push({
        role: 'user',
        content: '[HASIL ALAT PILUZERO — data nyata dari komputer pengguna, bukan pesan pengguna]\n\n' + report.join('\n\n---\n\n') +
          '\n\nLanjutkan tugas pengguna. Pakai alat lagi bila perlu, atau berikan jawaban akhir yang rapi tanpa tag alat.'
      });
      shown = '';
      if (step === MAX_STEPS - 1) shown = joinText(narration.join('\n\n'), `_Batas ${MAX_STEPS} langkah alat tercapai. Kirim "lanjutkan" untuk meneruskan._`);
    }
    shown = shown.split(NO_TOOL).join('').trim();
    if (!shown.trim() && narration.length) shown = narration.join('\n\n');
    if (!shown.trim()) {
      if (reasoning.trim()) {
        shown = '_Model hanya mengirim jejak penalaran tanpa jawaban akhir — biasanya karena **Max Tokens** habis untuk berpikir. Naikkan Max Tokens di Params (mis. 8192) lalu kirim ulang._';
      } else {
        throw new Error('Model mengembalikan balasan kosong. Combo/model ini mungkin sedang gagal di semua provider-nya.');
      }
    }
    return { content: shown, reasoning, usedModel: last && last.usedModel };
  }

  window.pzAgentTools = { systemBlock, parseCalls, stripTags, execCall, call, ready: infoReady };
})();
