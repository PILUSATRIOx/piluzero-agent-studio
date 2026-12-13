/**
 * PILUSZERO Desktop Agent — autonomous agent loop with real computer + internet tools.
 *
 * Model-agnostic tag protocol (works with any OpenAI-compatible model, 9Router combos, Ollama ...),
 * executed by the native bridge. Permissions (Params -> Izin Akses Komputer) and the
 * Tanya / Auto / Turbo mode are enforced again in the main process.
 *
 *   Files    <pz_ls/> <pz_read/> <pz_find/> <pz_grep/> <pz_write> <pz_edit> <pz_trash/>
 *   System   <pz_cmd> (cmd / PowerShell / background) <pz_proc/> <pz_launch/>
 *   Internet <pz_search> <pz_fetch/>
 *   Agent    <pz_todo> (plan / checklist) <pz_remember> (long-term memory)
 *   Studio   <pz_studio action="…"> Artifact panel, built-in browser, Hub, sub-agents (renderer/desktop/ai/studio.js)
 *
 * Loop: up to MAX_STEPS tool rounds, plan tracking, self-verification nudges, anti-guess guard,
 * repeated-call guard, truncated-tag recovery and context compaction for long tasks.
 */
(function () {
  'use strict';
  const D = window.piluzeroDesktop;
  if (!D || !D.isDesktop) return;

  const MAX_STEPS = 30;
  const AGENT_MIN_TOKENS = 8192;
  const MAX_LIST_FOR_MODEL = 400;
  const MAX_READ_FOR_MODEL = 40000;
  const MAX_FETCH_FOR_MODEL = 24000;
  const CONTEXT_BUDGET = 150000; // chars of conversation before old tool results get compacted
  const KINDS = 'ls|read|write|edit|find|grep|trash|cmd|proc|launch|fetch|search|todo|remember|studio';
  const ATTR_VAL = '(?:"[^"]*"|\'[^\']*\'|[^\\s"\'<>]+?(?=\\s|\\/?>))';
  // Some models write the tags with a space after "<" or "</" (`< pz_edit path="…">` … `</ pz_edit>`): still a call.
  const TAG_RE = new RegExp('<\\s*pz_(' + KINDS + ')\\b((?:\\s+[a-z_-]+\\s*=\\s*' + ATTR_VAL + ')*)\\s*(?:\\/>|>([\\s\\S]*?)<\\/\\s*pz_\\1\\s*>)', 'gi');
  // `<pz_studio action="browser_open" url="…">` as the last thing of a reply, without "/>" or a closing tag: models do that
  // with tools that need no body. The call is complete, so it is not a reply that was cut off.
  const BARE_RE = new RegExp('(<\\s*pz_(?:ls|read|find|grep|proc|fetch|studio)\\b(?:\\s+[a-z_-]+\\s*=\\s*' + ATTR_VAL + ')+)\\s*>(?=\\s*(?:$|<\\s*pz_))', 'gi');
  const closeBare = (s) => String(s || '').replace(BARE_RE, '$1/>');
  const OPEN_TAG_RE = new RegExp('<\\s*pz_(' + KINDS + ')\\b[^>]*>', 'i');
  const ATTR_RE = /([a-z_-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'<>]+?)(?=\s|\/?>|$))/gi;
  const EDIT_BLOCK_RE = /<{5,}[ \t]*(?:SEARCH|CARI)[ \t]*\r?\n([\s\S]*?)\r?\n={5,}[ \t]*\r?\n([\s\S]*?)\r?\n?>{5,}[ \t]*(?:REPLACE|GANTI)/g;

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
  const userStopped = () => typeof streamCancelFlag !== 'undefined' && !!streamCancelFlag;
  const cancelled = userStopped;

  // ---------------------------------------------------------------- system prompt block
  function systemBlock(memoryText) {
    if (!enabled()) return '';
    const p = perms();
    const lines = [];
    lines.push('[PILUSZERO DESKTOP AGENT — AGEN OTONOM DENGAN AKSES NYATA KE KOMPUTER PENGGUNA]');
    lines.push('Gaya jawaban: JANGAN memakai emoji atau simbol piktograf apa pun (centang, roket, folder, panah bergambar, dll.) — UI PILUSZERO memakai ikon kustom sendiri. Tulis dengan teks biasa, heading, daftar, dan tabel markdown.');
    lines.push('Kamu berjalan di dalam aplikasi desktop PILUSZERO di komputer ' + (info && info.platform === 'win32' ? 'Windows' : 'milik') + ' pengguna' + (info && info.user ? ` (user: ${info.user})` : '') + '. Kamu BENAR-BENAR bisa mengakses komputer ini' + (p.externalBrowser ? ' dan internet' : '') + ' memakai alat di bawah. Jangan pernah menjawab bahwa kamu tidak punya akses — langsung gunakan alatnya.');
    const tools = [];
    if (p.fileSystem) {
      tools.push('<pz_ls path="C:\\Users\\nama\\Downloads"/> — isi folder (nama, tipe, ukuran, tanggal)');
      tools.push('<pz_read path="C:\\path\\file.txt"/> — baca file teks, PDF, Word, Excel, PowerPoint. Bagian tertentu + nomor baris: <pz_read path="..." from="120" to="200"/>');
      tools.push('<pz_find path="C:\\proyek" pattern="*.js"/> — cari file/folder berdasarkan nama secara rekursif (glob: *.py, **/test/*.js, laporan*)');
      tools.push('<pz_grep path="C:\\proyek" query="teks dicari" glob="*.js"/> — cari isi teks di dalam file (rekursif, dengan nomor baris; regex="true" untuk regex)');
      tools.push('<pz_write path="C:\\path\\file.txt">isi file lengkap</pz_write> — membuat file baru / menimpa seluruh isi (folder dibuat otomatis)');
      tools.push('<pz_edit path="C:\\path\\file.js">\n<<<<<<< SEARCH\nteks lama persis (beberapa baris, unik)\n=======\nteks pengganti\n>>>>>>> REPLACE\n</pz_edit> — edit sebagian file; boleh beberapa blok SEARCH/REPLACE; all="true" untuk mengganti semua kemunculan');
      tools.push('<pz_trash path="C:\\path\\file-atau-folder"/> — hapus aman ke Recycle Bin');
    }
    if (p.deviceControl) {
      tools.push('<pz_cmd>perintah</pz_cmd> — jalankan perintah cmd.exe. Opsi: cwd="C:\\folder", shell="powershell" (sintaks PowerShell), timeout="300" (detik, maks 900)');
      tools.push('<pz_cmd background="true" cwd="C:\\proyek">npm run dev</pz_cmd> — proses lama/server di latar belakang (hasil: id + output awal)');
      tools.push('<pz_proc/> daftar proses latar · <pz_proc id="1"/> output terbaru · <pz_proc id="1" action="stop"/> hentikan');
      tools.push('<pz_launch target="notepad"/> — buka aplikasi, file, folder, atau URL di browser');
    }
    if (p.externalBrowser) {
      tools.push('<pz_search>kata kunci</pz_search> — cari di web (judul, URL, cuplikan)');
      tools.push('<pz_fetch url="https://..."/> — baca isi halaman web / API sebagai teks + daftar link');
    }
    tools.push('<pz_todo>\n- [x] langkah selesai\n- [ ] langkah berikutnya\n</pz_todo> — tulis/perbarui rencana kerjamu sendiri untuk permintaan ini (selalu kirim daftar lengkap)');
    tools.push('<pz_remember>fakta/preferensi penting pengguna</pz_remember> — simpan ke memori jangka panjang (dipakai di percakapan berikutnya)');

    const studio = ['<pz_studio action="...">isi</pz_studio> — memakai fitur aplikasi PILUSZERO sendiri (pengguna melihatnya) dan menerima hasil aslinya:'];
    if (p.fileSystem) studio.push('  <pz_studio action="artifact" path="C:\\proyek\\index.html"/> — jalankan file html/svg/mmd/jsx/tsx/md di panel Artifact, lalu laporkan: tampil, kosong, atau error beserta isi konsol. Tanpa path: periksa artifact yang sedang tampil');
    if (p.externalBrowser) studio.push('  <pz_studio action="browser_open" url="https://..."/> — buka halaman di browser bawaan (memakai login pengguna) dan terima isinya plus elemen bernomor; lalu <pz_studio action="browser_type" ref="3">teks, atau nama pilihan dropdown</pz_studio> (enter="true" untuk mengirim), <pz_studio action="browser_click" ref="5"/>, <pz_studio action="browser_read"/> (baca ulang). Setiap aksi mengembalikan halaman terbaru dengan nomor elemen baru; kerjakan satu per satu');
    studio.push(
      '  <pz_studio action="task_add">satu tugas per baris</pz_studio>, task_list, task_done, task_undo, task_delete (isi: nomor atau teks) — papan tugas / to-do list milik pengguna (bukan pz_todo, itu rencana kerjamu sendiri)',
      '  <pz_studio action="cron_add" name="..." expr="0 8 * * *">perintah untuk AI</pz_studio>, cron_list, cron_on, cron_off, cron_run, cron_delete — jadwal otomatis selama aplikasi terbuka',
      '  <pz_studio action="delegate">satu sub-tugas per baris, maks 6</pz_studio> (agent="Nama" memilih spesialis) — sub-agen paralel yang punya alat sendiri (file, perintah, web); mereka tidak melihat percakapan ini, jadi sertakan konteks dan path lengkap; agent_list, agent_use, agent_delete; agent_add name="..." role="..." (isi: instruksi)',
      '  <pz_studio action="skill_save" name="...">aturan kerja berulang</pz_studio>, skill_list, skill_on, skill_off, skill_delete; memory_list, memory_delete (isi: nomor atau teks)',
      '  <pz_studio action="vault_search">pertanyaan</pz_studio> dan <pz_studio action="vault_add" path="..."/> — Knowledge Vault, dokumen milik pengguna; vault_list, vault_delete',
      '  <pz_studio action="look" target="screen|browser|app">pertanyaan</pz_studio> atau path="C:\\foto.png" — melihat layar komputer, browser bawaan, jendela PILUSZERO, atau file gambar',
      '  <pz_studio action="settings"/> — semua setelan aplikasi; <pz_studio action="settings" name="theme" value="dark"/> mengubahnya (tema, bahasa, persona, temperature, suara, dll.); model_list (isi: kata kunci), model_use (isi: id model); status',
      '  <pz_studio action="chat_search">kata</pz_studio>, chat_list, chat_read, chat_new, chat_open, chat_rename title="...", chat_delete, chat_export path="..." — percakapan yang tersimpan di aplikasi',
      '  <pz_studio action="pet" form="robocat" mode="follow">yang diucapkan</pz_studio> (state="on|off") — pet pendamping; <pz_studio action="app" do="hide"/> menyembunyikan jendela aplikasi (pet tetap di desktop), do="show" menampilkannya',
      '  <pz_studio action="mission">tujuan</pz_studio> — Mission Orchestrator empat tahap; compare models="a, b" (isi: prompt); notify, say, copy (isi: teks); artifact_save path="..."; help — daftar lengkap semua aksi',
      '  <pz_studio action="open" panel="artifact|browser|hub|params|eval|toolkit|model|orchestrator|pet|voice|sketch|remote"/> — tampilkan panel ke pengguna'
    );
    tools.push(studio.join('\n'));

    lines.push('Alat yang tersedia:');
    tools.forEach((t) => lines.push('- ' + t));
    if (!p.fileSystem) lines.push('- (Akses File & Folder DINONAKTIFKAN pengguna di Params -> Izin Akses Komputer.)');
    if (!p.deviceControl) lines.push('- (Operasi & Kontrol Device DINONAKTIFKAN pengguna di Params -> Izin Akses Komputer.)');
    if (!p.externalBrowser) lines.push('- (Browser & Internet DINONAKTIFKAN pengguna di Params -> Izin Akses Komputer.)');
    lines.push('Cara pakai: tulis tag persis seperti format di atas (boleh beberapa sekaligus), JANGAN dibungkus code block, lalu berhenti menulis (cukup tag-nya; jangan menulis bahwa kamu belum menerima hasil). PILUSZERO menjalankannya dan mengirim hasilnya pada pesan berikutnya. Jangan mengarang isi folder/file/output/halaman sebelum menerima hasil alat. Path relatif mengarah ke folder Workspace.');
    lines.push('Cara kerja agen otonom: (1) Untuk tugas multi-langkah, buat rencana dengan pz_todo lalu kerjakan sampai semua langkah selesai, perbarui todo setiap ada kemajuan. (2) Kumpulkan konteks dulu (ls/find/grep/read) sebelum mengubah apa pun. (3) Untuk mengubah file yang sudah ada, pakai pz_edit (bukan menulis ulang seluruh file). Isi file yang kamu tulis sendiri (kode, teks, hasil hitungan) selalu lewat pz_write/pz_edit, bukan lewat perintah (>, Out-File, Set-Content, echo): hanya perubahan lewat pz_write/pz_edit yang tersimpan sebagai checkpoint dan bisa dibatalkan pengguna. (4) Setelah membuat/mengubah sesuatu, VERIFIKASI: jalankan, tes, atau baca ulang hasilnya. Jika ada error, analisis dan perbaiki sendiri lalu ulangi sampai berhasil. (5) Bekerja mandiri sampai tugas tuntas; hanya berhenti untuk bertanya bila butuh keputusan atau data yang hanya dimiliki pengguna. (6) Untuk informasi terkini atau di luar pengetahuanmu, gunakan pz_search lalu pz_fetch dan sebutkan sumbernya. (7) Jawaban akhir (tanpa tag): ringkas apa yang dikerjakan, hasil verifikasi, dan lokasi file yang dibuat/diubah.');
    lines.push('Panel Artifact: satu blok kode lengkap ```html, ```svg, ```mermaid, ```jsx, ```tsx, atau ```markdown di jawaban akhir langsung dijalankan untuk pengguna (React 18 dan Tailwind tersedia, paket npm dimuat dari esm.sh, localStorage berfungsi). File halaman yang ditulis dengan pz_write juga tampil otomatis beserta css/js di foldernya. Setelah membuat halaman, game, atau komponen sebagai file, jalankan dengan pz_studio action="artifact" dan perbaiki sampai tampil tanpa error sebelum menyatakan selesai.');
    if (info && info.paths) {
      const pp = info.paths;
      const named = [['Home', pp.home], ['Desktop', pp.desktop], ['Documents', pp.documents], ['Downloads', pp.downloads], ['Pictures', pp.pictures], ['Music', pp.music], ['Videos', pp.videos], ['Workspace PILUSZERO', pp.workspace]]
        .filter((x) => x[1]).map((x) => `${x[0]}: ${x[1]}`);
      lines.push('Folder pengguna: ' + named.join(' | '));
    }
    if (info && info.drives && info.drives.length) lines.push('Drive: ' + info.drives.join(', '));
    const m = mode();
    lines.push(`Mode eksekusi ${m.toUpperCase()}: ` + (m === 'turbo'
      ? 'semua aksi langsung dijalankan.'
      : m === 'ask'
        ? 'menulis/mengedit/menghapus file, menjalankan perintah, dan membuka aplikasi meminta konfirmasi pengguna lebih dulu.'
        : 'menulis/mengedit/menghapus file dan menjalankan perintah meminta konfirmasi pengguna lebih dulu.') + ' Jika aksi ditolak, hormati keputusan itu dan jangan mengulanginya.');
    lines.push('WAJIB: pertanyaan tentang kondisi atau isi komputer ini (file, folder, ruang disk, RAM/CPU, proses, aplikasi terpasang, jaringan, spesifikasi) harus dijawab dengan memakai alat lebih dulu. Jangan pernah menebak atau mengarang angka, nama file, atau output.');
    lines.push('Untuk aksi yang menghapus/mengubah banyak data di luar permintaan jelas pengguna, jelaskan dulu dampaknya dan minta persetujuan sebelum memakai alat.');
    const mem = String(memoryText || '').split('\n').filter((l) => l.startsWith('- ')).slice(-40).join('\n');
    if (mem) lines.push('Memori jangka panjang tentang pengguna (dari percakapan sebelumnya):\n' + mem);
    return '\n\n' + lines.join('\n');
  }

  // ---------------------------------------------------------------- parsing
  function decodeEntities(s) {
    return String(s).replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
  }
  // Some models escape the body as if the tag were XML (`n &lt; 2`): written as it is, the program does not run (seen
  // with a real combo member). Undone only when the whole body is escaped: a raw "<" or "&" means the entities are meant,
  // and so does an entity that stands inside a string, or in a file that is not code.
  const ENTITY_RE = /&(?:lt|gt|amp|quot|#39);/;
  const CODE_FILE_RE = /\.(?:[cm]?[jt]sx?|py|ps1|psm1|bat|cmd|sh|c|h|cc|cpp|hpp|cs|java|kt|go|rs|php|rb|swift|sql|css|scss|vue|svelte|lua|r|dart)$/i;
  const MARKUP_FILE_RE = /\.(?:html?|xhtml|svg|xml)$/i;
  function plainBody(kind, path, body) {
    const b = String(body || '');
    if (!/^(?:write|edit|cmd)$/.test(kind) || !ENTITY_RE.test(b)) return b;
    const own = b.replace(/(^|\n)(?:<{5,}|={5,}|>{5,})[^\r\n]*/g, '$1'); // without the marker lines of pz_edit
    if (/<|&(?!(?:lt|gt|amp|quot|#39);)/.test(own)) return b;
    const p = String(path || '');
    const escaped = /^[ \t\r\n]*(?:&lt;){5,}[ \t]*(?:SEARCH|CARI)/.test(own)
      || (MARKUP_FILE_RE.test(p) && /^[ \t\r\n]*&lt;[!?\/a-z]/i.test(own))
      || ((kind === 'cmd' || CODE_FILE_RE.test(p)) && ENTITY_RE.test(own.replace(/(["'`])(?:\\[^\n]|(?!\1)[^\\\n])*\1/g, '""')));
    return escaped ? decodeEntities(b) : b;
  }
  function parseCalls(text) {
    const calls = [];
    const src = closeBare(text);
    TAG_RE.lastIndex = 0;
    let m;
    while ((m = TAG_RE.exec(src)) !== null) {
      const attrs = {};
      let a;
      ATTR_RE.lastIndex = 0;
      while ((a = ATTR_RE.exec(m[2] || '')) !== null) attrs[a[1].toLowerCase().replace(/-/g, '_')] = decodeEntities(a[2] != null ? a[2] : a[3] != null ? a[3] : a[4]);
      const kind = m[1].toLowerCase();
      calls.push({ kind, attrs, body: plainBody(kind, attrs.path, m[3] != null ? m[3] : '') });
    }
    return calls;
  }
  // A tag that was opened but never closed: the reply was cut off (usually Max Tokens).
  function findTruncated(text) {
    // Tags only *mentioned* in prose (`<pz_cmd>`) or inside fenced examples are not calls.
    const rest = closeBare(text).replace(TAG_RE, '').replace(/`[^`\n]*`/g, '');
    const m = rest.match(OPEN_TAG_RE);
    if (!m || /\/>$/.test(m[0])) return null;
    const kind = m[1].toLowerCase();
    return { kind, malformed: new RegExp('<\\/\\s*pz_' + kind + '\\s*>', 'i').test(rest.slice(m.index)), tag: m[0].slice(0, 160) };
  }
  function stripTags(text, streaming) {
    let s = closeBare(text).replace(TAG_RE, '');
    if (streaming) s = s.replace(/<\s*pz_[\s\S]*$/i, ''); // hide a tag that is still being streamed
    else s = s.replace(new RegExp('<\\s*pz_(' + KINDS + ')\\b[\\s\\S]*$', 'i'), ''); // drop a truncated tag
    s = s.replace(/```[a-z]*\s*```/gi, ''); // code fences left empty after removing tags
    return s.replace(/\n{3,}/g, '\n\n').trim();
  }
  function trimBody(s) {
    return String(s || '').replace(/^\r?\n/, '').replace(/\r?\n\s*$/, '');
  }
  function parseEditBlocks(body, attrs) {
    const edits = [];
    EDIT_BLOCK_RE.lastIndex = 0;
    let m;
    while ((m = EDIT_BLOCK_RE.exec(String(body || ''))) !== null) edits.push({ old: m[1], new: m[2] });
    if (!edits.length && attrs && attrs.old != null) edits.push({ old: attrs.old, new: attrs.new != null ? attrs.new : '' });
    return edits;
  }
  function parseTodo(body) {
    return String(body || '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean).map((l) => {
      const m = l.match(/^(?:[-*]|\d+[.)])?\s*\[([ xX✓✔~-])\]\s*(.+)$/);
      if (m) return { done: /[xX✓✔]/.test(m[1]), text: m[2].trim() };
      return { done: false, text: l.replace(/^(?:[-*]|\d+[.)])\s*/, '') };
    }).filter((t) => t.text);
  }
  const isTrue = (v) => /^(1|true|ya|yes)$/i.test(String(v || ''));

  // ---------------------------------------------------------------- execution
  function fmtSize(n) {
    if (!n) return '0 B';
    if (n < 1024) return n + ' B';
    if (n < 1048576) return (n / 1024).toFixed(1) + ' KB';
    if (n < 1073741824) return (n / 1048576).toFixed(1) + ' MB';
    return (n / 1073741824).toFixed(2) + ' GB';
  }
  const errText = (e) => String((e && e.message) || e || 'Gagal').replace(/^Error invoking remote method '[^']+': (Error: )?/, '');
  const needFs = (p) => { if (!p.fileSystem) throw new Error('Izin Akses File & Folder dinonaktifkan di Params -> Izin Akses Komputer.'); };
  const needDev = (p) => { if (!p.deviceControl) throw new Error('Izin Operasi & Kontrol Device dinonaktifkan di Params -> Izin Akses Komputer.'); };
  const needNet = (p) => { if (!p.externalBrowser) throw new Error('Izin Browser & Internet dinonaktifkan di Params -> Izin Akses Komputer.'); };

  const LABELS = {
    ls: 'daftar folder', read: 'baca file', write: 'tulis file', edit: 'edit file', find: 'cari file', grep: 'cari isi file',
    trash: 'hapus ke Recycle Bin', cmd: 'perintah', proc: 'proses latar', launch: 'buka aplikasi', fetch: 'baca halaman web',
    search: 'cari di web', todo: 'rencana kerja', remember: 'simpan memori', studio: 'fitur studio'
  };
  const CARD = {
    ls: 'pc_list_folder', read: 'pc_read_file', write: 'pc_write_file', edit: 'pc_edit_file', find: 'pc_find_files', grep: 'pc_search_text',
    trash: 'pc_trash', cmd: 'pc_run_command', proc: 'pc_process', launch: 'pc_launch', fetch: 'web_fetch', search: 'web_search',
    todo: 'agent_plan', remember: 'agent_memory', studio: 'studio_action'
  };

  /** How much of the folder was really searched (the same words as grep_scope in the Python core). */
  function grepScope(r) {
    let s = r.filesSearched == null ? '' : ` dari ${r.filesSearched} file`;
    if (r.timedOut) s += ' (waktu habis sebelum semua file terbaca; persempit folder atau pakai glob)';
    else if (r.truncated) s += ' (dibatasi)';
    if (r.skipped && r.skipped.length) s += ` · tidak ikut dicari: ${r.skipped.join(', ')} (file cloud; sebut path-nya bila perlu)`;
    return s;
  }
  // Pages the agent writes are shown in the Artifact panel when its reply ends (not those of a background run).
  function shownFile(res, ctx) {
    if (res && res.ok && res.path && window.pzArtifacts && !(ctx && ctx.background)) window.pzArtifacts.noteFile(res.path);
  }
  async function execCall(c, ctx) {
    const p = perms();
    const a = c.attrs;
    const path = a.path || a.target || a.url || trimBody(c.body);
    try {
      switch (c.kind) {
        case 'ls': {
          needFs(p);
          const files = await D.listDir(a.path || '.');
          const shown = files.slice(0, MAX_LIST_FOR_MODEL);
          const folder = files.length && files[0].path ? files[0].path.replace(/[\\/][^\\/]*$/, '') : (a.path || '.');
          const listing = shown.map((f) => `${f.type === 'dir' ? '[DIR] ' : '      '}${f.name}${f.type === 'dir' ? '' : '  (' + fmtSize(f.size) + ')'}${f.modified ? '  ' + f.modified.slice(0, 10) : ''}`).join('\n');
          // Project instructions (like Claude Code's CLAUDE.md): loaded automatically, once per run.
          let projectNote = '';
          const instr = files.find((f) => f.type !== 'dir' && /^(AGENTS|CLAUDE|PILUSZERO|PILUZERO)\.md$/i.test(f.name) && f.size < 200000);
          if (instr && ctx && !ctx.instructions.has(instr.path)) {
            ctx.instructions.add(instr.path);
            try {
              const txt = await D.readFile(instr.path);
              projectNote = `\n\n[Instruksi proyek dari ${instr.name} — ikuti selama bekerja di folder ini]\n${txt.slice(0, 8000)}`;
            } catch (_) {}
          }
          return {
            card: { tool: CARD.ls, input: { path: folder }, output: { ok: true, folder, total: files.length, folders: files.filter((f) => f.type === 'dir').length, files: files.filter((f) => f.type !== 'dir').length, projectInstructions: instr && projectNote ? instr.name : undefined, preview: shown.slice(0, 25).map((f) => (f.type === 'dir' ? f.name + '/' : f.name)) } },
            model: `pz_ls ${folder} -> ${files.length} item${files.length > shown.length ? ` (ditampilkan ${shown.length})` : ''}\n${listing || '(folder kosong)'}${projectNote}`
          };
        }
        case 'read': {
          needFs(p);
          const content = await (window.pzDocs ? window.pzDocs.readPath(a.path) : D.readFile(a.path)); // PDF and Office files as text
          const from = parseInt(a.from || a.start, 10);
          const to = parseInt(a.to || a.end, 10);
          if (from || to) {
            const all = content.split(/\r?\n/);
            const s = Math.max(1, from || 1);
            const e = Math.min(all.length, to || s + 199);
            const part = all.slice(s - 1, e).map((l, i) => `${String(s + i).padStart(5)}| ${l}`).join('\n');
            return {
              card: { tool: CARD.read, input: { path: a.path, from: s, to: e }, output: { ok: true, path: a.path, lines: all.length, range: `${s}-${e}` } },
              model: `pz_read ${a.path} baris ${s}-${e} dari ${all.length}\n${part.slice(0, MAX_READ_FOR_MODEL)}`
            };
          }
          const cut = content.length > MAX_READ_FOR_MODEL;
          return {
            card: { tool: CARD.read, input: { path: a.path }, output: { ok: true, path: a.path, chars: content.length, lines: content.split('\n').length, preview: content.slice(0, 600) + (content.length > 600 ? '…' : '') } },
            model: `pz_read ${a.path} -> ${content.length} karakter, ${content.split('\n').length} baris${cut ? ` (dipotong ke ${MAX_READ_FOR_MODEL}; baca sisanya dengan from/to)` : ''}\n${content.slice(0, MAX_READ_FOR_MODEL)}`
          };
        }
        case 'find': {
          needFs(p);
          const r = await D.findFiles(a.path || '.', a.pattern || a.glob || a.name || trimBody(c.body) || '*', { limit: a.limit });
          const lines = r.matches.map((f) => `${f.type === 'dir' ? '[DIR] ' : '      '}${f.path}${f.type === 'dir' ? '' : '  (' + fmtSize(f.size) + ')'}`);
          return {
            card: { tool: CARD.find, input: { path: r.root, pattern: r.pattern }, output: { ok: true, found: r.matches.length, truncated: r.truncated, preview: r.matches.slice(0, 15).map((f) => f.path) } },
            model: `pz_find ${r.root} "${r.pattern}" -> ${r.matches.length} hasil${r.truncated ? ' (pencarian dibatasi; persempit folder/pola bila perlu)' : ''} · ${r.scanned} entri diperiksa\n${lines.join('\n') || '(tidak ada yang cocok)'}`
          };
        }
        case 'grep': {
          needFs(p);
          const q = a.query || a.pattern || a.text || trimBody(c.body);
          const r = await D.grepFiles(a.path || '.', q, { glob: a.glob, regex: isTrue(a.regex), caseSensitive: isTrue(a.case), limit: a.limit });
          const lines = r.matches.map((x) => `${x.path}:${x.line}: ${x.text}`);
          return {
            card: { tool: CARD.grep, input: { path: r.root, query: r.query, glob: a.glob || '' }, output: { ok: true, matches: r.matches.length, filesSearched: r.filesSearched, truncated: r.truncated, preview: lines.slice(0, 10) } },
            model: `pz_grep "${r.query}" di ${r.root} -> ${r.matches.length} baris cocok${grepScope(r)}\n${lines.join('\n') || '(tidak ditemukan)'}`
          };
        }
        case 'write': {
          needFs(p);
          const body = trimBody(c.body);
          const res = await D.writeFile(a.path, body, { confirm: true });
          shownFile(res, ctx);
          return {
            card: { tool: CARD.write, input: { path: a.path }, output: res },
            model: res && res.ok ? `pz_write ${res.path} -> OK, ${res.bytes} byte ditulis` : `pz_write ${a.path} -> ${res && res.denied ? 'DITOLAK pengguna' : 'GAGAL: ' + ((res && res.error) || 'tidak diketahui')}`
          };
        }
        case 'edit': {
          needFs(p);
          const edits = parseEditBlocks(c.body, a);
          if (!edits.length) throw new Error('Format pz_edit salah: gunakan blok <<<<<<< SEARCH / ======= / >>>>>>> REPLACE.');
          const res = await D.editFile(a.path, edits, { all: isTrue(a.all) });
          shownFile(res, ctx);
          return {
            card: { tool: CARD.edit, input: { path: a.path, blocks: edits.length }, output: res },
            model: res && res.ok ? `pz_edit ${res.path} -> OK, ${res.replacements} penggantian (${res.bytesBefore} -> ${res.bytesAfter} byte)` : `pz_edit ${a.path} -> ${res && res.denied ? 'DITOLAK pengguna' : 'GAGAL: ' + ((res && res.error) || 'tidak diketahui')}`
          };
        }
        case 'trash': {
          needFs(p);
          const res = await D.trash(a.path || trimBody(c.body));
          return {
            card: { tool: CARD.trash, input: { path: a.path }, output: res },
            model: res && res.ok ? `pz_trash ${res.path} -> dipindahkan ke Recycle Bin` : `pz_trash ${a.path} -> ${res && res.denied ? 'DITOLAK pengguna' : 'GAGAL: ' + ((res && res.error) || 'tidak diketahui')}`
          };
        }
        case 'cmd': {
          needDev(p);
          const command = trimBody(c.body) || a.command || '';
          const opts = { shell: a.shell, timeoutSec: a.timeout, background: isTrue(a.background), waitSec: a.wait, agent: true };
          const out = (await D.runCommand(command, a.cwd || '', opts)) || {};
          if (out.background) {
            return {
              card: { tool: CARD.cmd, input: { command, background: true, cwd: out.cwd }, output: { ok: out.ok, id: out.id, pid: out.pid, running: out.running, exitCode: out.exitCode, output: String(out.output || '').slice(-1500) } },
              model: `pz_cmd (latar) ${command} -> proses #${out.id} (pid ${out.pid}) ${out.running ? 'BERJALAN' : 'BERHENTI exit ' + out.exitCode}\n[output awal]\n${String(out.output || '').slice(-8000) || '(belum ada output)'}`
            };
          }
          return {
            card: { tool: CARD.cmd, input: { command, mode: mode(), shell: out.shell, cwd: out.cwd }, output: { ok: out.ok, denied: out.denied, exitCode: out.exitCode, cwd: out.cwd, stdout: String(out.stdout || '').slice(0, 1500), stderr: String(out.stderr || '').slice(0, 600), error: out.error, newFiles: out.newFiles } },
            model: out.denied
              ? `pz_cmd ${command} -> DITOLAK pengguna`
              : `pz_cmd ${command} -> exit ${out.exitCode}${out.error ? ' (' + out.error + ')' : ''}\n[stdout]\n${String(out.stdout || '').slice(0, 20000) || '(kosong)'}${out.stderr ? '\n[stderr]\n' + String(out.stderr).slice(0, 6000) : ''}`
          };
        }
        case 'proc': {
          needDev(p);
          const res = await D.procs(a.action || 'output', a.id ? Number(a.id) : 0);
          if (res.processes) {
            return {
              card: { tool: CARD.proc, input: {}, output: res },
              model: 'pz_proc -> ' + (res.processes.length ? res.processes.map((x) => `#${x.id} pid ${x.pid} ${x.running ? 'BERJALAN' : 'berhenti (exit ' + x.exitCode + ')'} ${x.uptimeSec}s: ${x.command}`).join('\n') : 'tidak ada proses latar')
            };
          }
          return {
            card: { tool: CARD.proc, input: { id: a.id, action: a.action || 'output' }, output: { ok: true, id: res.id, running: res.running, exitCode: res.exitCode, stopped: !!res.stopped, output: String(res.output || '').slice(-1200) } },
            model: `pz_proc #${res.id}${res.stopped ? ' -> dihentikan' : ''} ${res.running ? 'BERJALAN' : 'berhenti (exit ' + res.exitCode + ')'} ${res.uptimeSec}s\n[output terbaru]\n${String(res.output || '').slice(-12000) || '(kosong)'}`
          };
        }
        case 'launch': {
          needDev(p);
          const target = a.target || a.path || a.url || trimBody(c.body);
          const res = await D.launchApp(target);
          return {
            card: { tool: CARD.launch, input: { target }, output: res },
            model: res && res.ok ? `pz_launch ${target} -> dibuka (${res.method})` : `pz_launch ${target} -> GAGAL: ${(res && res.error) || 'tidak diketahui'}`
          };
        }
        case 'search': {
          needNet(p);
          const q = a.query || trimBody(c.body);
          const r = await D.webSearch(q);
          const lines = r.results.map((x, i) => `${i + 1}. ${x.title}\n   ${x.url}\n   ${x.snippet}`);
          return {
            card: { tool: CARD.search, input: { query: q }, output: { ok: true, engine: r.engine, results: r.results.map((x) => ({ title: x.title, url: x.url })) } },
            model: `pz_search "${q}" -> ${r.results.length} hasil (${r.engine})\n${lines.join('\n')}\nBaca halaman yang relevan dengan pz_fetch sebelum menyimpulkan.`
          };
        }
        case 'fetch': {
          needNet(p);
          const url = a.url || trimBody(c.body);
          const r = await D.webFetch(url);
          const text = String(r.text || '');
          const links = (r.links || []).slice(0, 25).map((l) => `- ${l.text} -> ${l.url}`).join('\n');
          return {
            card: { tool: CARD.fetch, input: { url }, output: { ok: r.ok, status: r.status, url: r.url, title: r.title, chars: text.length, preview: text.slice(0, 400) } },
            model: `pz_fetch ${r.url} -> HTTP ${r.status}${r.title ? ' · ' + r.title : ''} · ${text.length} karakter${text.length > MAX_FETCH_FOR_MODEL ? ` (dipotong ke ${MAX_FETCH_FOR_MODEL})` : ''}\n${text.slice(0, MAX_FETCH_FOR_MODEL)}${links ? '\n[link di halaman]\n' + links : ''}`
          };
        }
        case 'todo': {
          const items = parseTodo(c.body);
          if (!items.length) throw new Error('Rencana kosong: tulis daftar "- [ ] langkah" di dalam pz_todo.');
          ctx.plan = items;
          const done = items.filter((t) => t.done).length;
          return {
            card: { tool: CARD.todo, input: {}, output: { ok: true, selesai: `${done}/${items.length}`, rencana: items.map((t) => `${t.done ? '[x]' : '[ ]'} ${t.text}`) } },
            model: `pz_todo -> rencana disimpan (${done}/${items.length} selesai)\n` + items.map((t) => `${t.done ? '[x]' : '[ ]'} ${t.text}`).join('\n')
          };
        }
        case 'remember': {
          const note = trimBody(c.body) || a.text || '';
          const res = await (window.pzMemory ? window.pzMemory.add(note) : D.memAdd(note));
          return {
            card: { tool: CARD.remember, input: { note }, output: res },
            model: `pz_remember -> ${res.duplicate ? 'sudah ada di memori' : 'tersimpan'} (${res.notes} catatan di ${res.path})`
          };
        }
        case 'studio':
          if (!window.pzStudio) throw new Error('Fitur studio belum siap.');
          return await window.pzStudio.run(c, ctx);
        default: break;
      }
    } catch (e) {
      const msg = errText(e);
      return { card: { tool: CARD[c.kind] || 'pc_' + c.kind, input: { target: path }, output: { ok: false, error: msg } }, model: `pz_${c.kind} ${path || ''} -> ERROR: ${msg}` };
    }
    return { card: { tool: 'pc_' + c.kind, output: { ok: false, error: 'Alat tidak dikenal' } }, model: `pz_${c.kind} -> alat tidak dikenal` };
  }

  // ---------------------------------------------------------------- agent loop
  const NUDGE_MARK = '[PILUSZERO VERIFIKASI]';
  const RESULT_MARK = '[HASIL ALAT PILUSZERO — data nyata dari komputer pengguna, bukan pesan pengguna]';
  const NO_TOOL = 'PZ_NO_TOOL';
  // Requests about the live state of this computer: answering them without a tool means guessing.
  const COMPUTER_RE = /\b(folder|file|berkas|direktori|directory|disk|drive|ruang (kosong|disk|penyimpanan)|penyimpanan|storage|ram|memori|memory|cpu|gpu|proses|process|task ?manager|aplikasi (yang )?(terpasang|terinstal)|installed|jalankan|perintah|command|cmd|powershell|terminal|buka (aplikasi|folder|file)|komputer ?(ku|saya)?|laptop ?(ku|saya)?|pc ?(ku|saya)|downloads?|documents?|dokumen|desktop)\b|\b[a-z]:(\\|\s|$)/i;
  // An explicit request to remember something for later conversations: unless pz_remember runs, it is lost.
  const REMEMBER_RE = /\b(tolong|mohon|coba)\s+(di)?ingat(lah)?\b|\bingat(lah)?\s+(ya|bahwa|baik-baik)\b|\bingat(lah)?\s*:|\b(simpan|catat|masukkan|tambahkan)\b[^\n.]{0,40}\b(memori|memory|ingatan)\b|\bjangan\s+(sampai\s+)?lupa(kan)?\s+(bahwa|kalau)\b|\buntuk\s+seterusnya\b|\bmulai\s+(sekarang|hari\s+ini|saat\s+ini)\b|\b(please|pls|always)\s+remember\b|\bremember\s+(that|this)\b|^\s*remember\b|\bkeep\s+in\s+mind\b|\bfrom\s+now\s+on\b|\b(save|store|add)\b[^\n.]{0,40}\bmemory\b/i;
  // Some providers leak the model's own tool-call format instead of PILUSZERO's tags (template tokens next to a pz_
  // tool name, "to=pz_x", a JSON function call, an XML call such as <invoke name="pz_x"> / <function=pz_x> /
  // <tool_call>pz_x, DeepSeek's <｜…｜> tokens): nothing runs, so the model is asked once to rewrite it as a tag.
  const LEAK_RE = /\bto=pz_[a-z]+|<\|[a-z_]{1,30}\|>[^\n]{0,80}\bpz_[a-z]+|"name"\s*:\s*"pz_[a-z]+"|<\s*(?:[a-z_]{1,20}:)?(?:invoke|tool_call|tool_use|tool|function_call|function|call)\b[^<>]{0,80}?\bname\s*=\s*["']?pz_[a-z]+|<\s*function\s*=\s*["']?pz_[a-z]+|<\s*tool_(?:call|name)\s*>\s*pz_[a-z]+|<\uff5c[^\uff5c\n]{1,40}\uff5c>[^\n]{0,80}\bpz_[a-z]+/i;
  const LEAK_NUDGE = ' Balasanmu memakai format pemanggilan alat internal model (token seperti <|...|>, "to=pz_..." atau ' +
    '<invoke name="pz_...">), bukan tag ' +
    'PILUSZERO, jadi TIDAK ada yang dijalankan. Tulis ulang persis dalam format tag dari daftar alat, mis. ' +
    '<pz_remember>isi</pz_remember> atau <pz_ls path="C:\\folder"/>, atau berikan jawaban akhir biasa tanpa token khusus.';
  const LEAK_SHOWN = '_Model mengirim pemanggilan alat dalam format internalnya sendiri (bukan tag PILUSZERO), jadi tidak ada yang ' +
    'dijalankan. Kirim ulang pesanmu, atau pilih model/combo lain._';
  // A reply with no answer and no tool call (only a reasoning trace, or nothing): asked once for the final answer.
  // A reply that is only a wrapper tag of the model's own answer format ("</final>", "<answer></answer>") has no answer
  // either (seen in the v1.1.4 release run: best-reasoning answered the memory check with "</final>" alone).
  const TAG_ONLY_RE = new RegExp('^\\s*(<\\/?\\s*(final|answer|response|output|result|reply|assistant|message|analysis|commentary' +
    '|reasoning|thinking|think|solution)\\s*\\/?>\\s*)+$', 'i');
  const tagOnly = (text) => TAG_ONLY_RE.test(String(text || ''));
  const EMPTY_NUDGE = ' Balasanmu barusan tidak berisi jawaban untuk pengguna (hanya jejak penalaran, tag kosong seperti </final>, atau kosong) dan tidak memanggil ' +
    'alat. Tulis sekarang jawaban akhir untuk permintaan terakhir pengguna berdasarkan informasi yang sudah ada, ' +
    'singkat dan jelas, atau panggil alat bila masih perlu.';
  // Shown when the model still sent only a reasoning trace; the cause is unknown, so none is claimed.
  const REASONING_ONLY = '_Model tidak mengirim jawaban akhir, hanya jejak penalaran. Kirim ulang pesanmu atau pilih model/combo lain. ' +
    'Bila penalarannya memang panjang, naikkan **Max Tokens** di Params (mis. 16384)._';
  // A success claim ("berhasil", "semua tes lulus", "fixed"); group 1 is a negation right before it ("belum berhasil").
  const CLAIM_RE = /((\b(belum|tidak|tak|not|never)|n't)\s+(lagi\s+|sepenuhnya\s+|sempat\s+|pernah\s+|yet\s+|been\s+)?)?\b(berhasil|sukses|lulus|beres|tuntas|selesai|(sudah|telah|kini|sekarang)\s+(di)?(perbaiki|betulkan|benar|jalan|berjalan|berfungsi|bekerja|normal|teratasi|selesai|bisa)|pass(es|ed|ing)?|fixed|resolved|succeeded|successful(ly)?|works)\b/i;
  const CLAIM_ALL = new RegExp(CLAIM_RE.source, 'gi');
  // A reply saying a file was created / written / saved / changed ("telah dibuat", "berhasil disimpan", "sudah saya
  // tulis", "created"). Group 1 makes it no claim: a negation or modal right before it ("belum dibuat", "tidak bisa
  // menulis", "akan dibuat", "to be saved"), "tidak ada file yang dibuat" or "no file was created". Verbs joined by
  // "atau" / "dan" / "or" share it ("tidak dibuat atau diubah").
  const WRITE_MID = '((bisa|dapat|sempat|pernah|perlu|jadi|akan|berhasil|sukses|benar-benar|sungguh-sungguh|be|been|yet|ever|actually|really' +
    '|successfully|properly)\\s+){0,2}';
  const WRITE_VERB = '(di(buat|buatkan|bikin|tulis|tuliskan|simpan|simpankan|perbarui|ubah|edit)(nya)?|mem(buat|buatkan|perbarui)(nya)?' +
    '|menulis(kan)?(nya)?|menyimpan(nya)?|mengubah(nya)?|mengedit(nya)?' +
    '|(sudah|telah)\\s+(saya|aku|kami)\\s+(buat|tulis|simpan|perbarui|ubah|edit)(kan)?' +
    '|created|wrote|written|saved|updated|modified|edited)\\b';
  const WRITE_NOT = "(\\b(belum|tidak|tak|gagal|bukan|jangan|not|never|cannot|unable\\s+to|failed\\s+to)|n['’]t)\\s+" + WRITE_MID +
    '|\\b(akan|bakal|harus|wajib|perlu|bisa|dapat|boleh|ingin|mau|hendak|sebaiknya|cara|untuk|agar|supaya|sebelum|jika|kalau' +
    '|bila|apabila|will|would|should|must|can|could|may|might|to|be|if|before|until)\\s+' + WRITE_MID +
    '|\\b(tidak|tak|belum)\\s+ada\\s+([^\\s!?]{1,40}\\s+){0,3}?yang\\s+' + WRITE_MID +
    '|\\b(no|nothing|none)\\s+([^\\s!?]{1,40}\\s+){0,3}?(was|were|is|are|has\\s+been|have\\s+been|had\\s+been|got|gets|get)\\s+' + WRITE_MID;
  const WRITE_CLAIM_RE = new RegExp('(' + WRITE_NOT + ')?\\b' + WRITE_VERB + '(\\s*(,|/)\\s*' + WRITE_MID + WRITE_VERB +
    '|\\s+(atau|maupun|ataupun|dan|serta|or|and|nor)\\s+' + WRITE_MID + WRITE_VERB + ')*', 'i');
  const WRITE_CLAIM_ALL = new RegExp(WRITE_CLAIM_RE.source, 'gi');
  // A request to create / write / save / change a file ("tulis hasilnya ke file ringkasan.txt", "buat file HTML", "ubah
  // config.json"); a file named after "dari" / "from" is the source, not the target ("buat ringkasan dari file data.csv").
  // A drive path counts too, however long ("Simpan ke C:\...\riset\electron-versi.txt": the file name itself can be more
  // than 40 characters away; seen in the v1.1.4 release run, where the model then answered without writing anything).
  // A folder named as the destination may come much later in the sentence ("buatkan game tebak angka 1-100 pakai HTML, CSS,
  // dan JS terpisah di folder C:\…": 70 characters after the verb; missed until v1.2.0, so a false "sudah dibuat" passed).
  const ASK_WRITE_RE = /\b(tulis|tuliskan|tulisin|buat|buatkan|buatin|bikin|bikinkan|bikinin|simpan|simpankan|simpenin|catat|catatkan|ubah|ubahlah|edit|perbarui|tambahkan|ganti|ekspor|taruh|taro|letakkan|tempatkan|export|write|create|save|generate|update|modify|put|place)\b(((?!\b(dari|from|pada)\b)[^\n.!?]){0,40}?(\b(files?|berkas)\b|\w\.[a-z][a-z0-9]{0,4}\b|\b[a-z]:\\)|((?!\b(dari|from|pada)\b)[^\n.!?]){0,200}?\b(di|ke|dalam|in|into|to|under|inside)\s+(the\s+)?(folder\b|direktori\b|directory\b|[a-z]:\\))/i;
  const ASK_WRITE_ALL = new RegExp(ASK_WRITE_RE.source, 'gi');
  // The words right before such a verb that make it a prohibition or a how-to question (up to two filler words between).
  const NOT_ASK_RE = new RegExp('\\b(jangan|janganlah|jgn|tanpa|tidak\\s+usah|tak\\s+usah|gak\\s+usah|ga\\s+usah|nggak\\s+usah|gausah|tidak\\s+perlu|tak\\s+perlu|dilarang|not|never|dont|\\w*n[\'’]t|cara|caranya|bagaimana|gimana' +
    '|how\\s+to|how\\s+(do|can|should|would)\\s+(i|you|we))\\s+((pernah|perlu|usah|sampai|lagi|kamu|kau|lu|you|ever|to)\\s+){0,2}$', 'i');
  const WRITE_NUDGE = ' Pengguna meminta file ditulis atau diubah, tetapi dalam tugas ini belum ada pz_write atau pz_edit yang berhasil ' +
    'dan tidak ada perintah yang dijalankan, jadi penulisan itu BELUM terjadi di komputer ini, apa pun isi jawabanmu. ' +
    'Kerjakan SEKARANG: tulis filenya dengan pz_write (atau ubah dengan pz_edit), baca ulang dengan pz_read untuk ' +
    'verifikasi, lalu berikan jawaban akhir. Jika kamu perlu bertanya dulu kepada pengguna, file itu memang tidak ' +
    'bisa dibuat dan jawabanmu sudah menjelaskan alasannya, file itu sudah ada sebelum tugas ini, atau pengguna ' +
    'tidak meminta file dibuat atau diubah, balas persis: ' + NO_TOOL;
  // Asked again: combos hand each request to another model, and two weak ones in a row ("game sudah dibuat" without a
  // single pz_write) ended a real task with no file at all.
  const WRITE_MAX = 3;
  const WRITE_AGAIN = ' Ini sudah diminta sebelumnya dan masih belum ada file yang ditulis: daftar centang, blok kode, atau kalimat "sudah dibuat" tidak membuat file apa pun. Kirim hanya tag-nya, satu untuk tiap file, persis seperti ini: <pz_write path="C:\\folder\\nama.ext">isi lengkap file</pz_write>';
  // An honest "the file was not made, because …" is not asked again.
  const NOT_WRITTEN_RE = /\b(tidak|belum|gagal|tak|not|cannot|unable|couldn['’]t|can['’]t|didn['’]t|wasn['’]t)\b[^.!?\n]{0,40}\b(dibuat|ditulis|diubah|disimpan|terbuat|tersimpan|membuat|menulis|mengubah|menyimpan|created|written|saved|changed|create|write|save|change|make|made)\b/i;
  const RUN_MAX = 2;
  const RUN_AGAIN = ' Ini sudah diminta sebelumnya dan masih belum ada perintah yang dijalankan: menuliskan perintah atau hasilnya di jawaban tidak menjalankan apa pun. Kirim hanya tag-nya, persis seperti ini: <pz_cmd cwd="C:\\folder">perintah</pz_cmd>';
  const WRITE_WARN = '_Catatan PILUSZERO: dalam tugas ini tidak ada file yang benar-benar ditulis atau diubah (tidak ada pz_write/pz_edit ' +
    'yang berhasil dan tidak ada perintah yang dijalankan). Kirim ulang permintaanmu bila file itu memang perlu dibuat._';
  // A request to run a command, a script or the tests ("run node --check game.js", "jalankan npm test", "run the tests",
  // "eksekusi `python main.py`", "write unit tests and run them"). A dot inside a word ("game.js") does not end the gap.
  const ASK_RUN_RE = new RegExp('\\b(run|execute|jalankan|jalanin|eksekusi|eksekusikan)\\b(([^\\n.!?]|\\.(?=\\S)){0,40}?)' +
    '(`[^`\\n]+`|\\b(node|npm|npx|yarn|pnpm|bun|deno|python3?|py|pip3?|pytest|git|powershell|pwsh|cmd|bash|dotnet|cargo' +
    '|gradle|mvn|tsc|eslint|vitest|jest|mocha|php|ruby|java|javac|gcc|perintah(nya)?|commands?|scripts?|skrip(nya)?' +
    '|(unit\\s+)?(tests?|tes|testing)(nya)?|them)\\b)', 'i');
  const ASK_RUN_ALL = new RegExp(ASK_RUN_RE.source, 'gi');
  // The words right before such a verb that make it a report or a condition, not a request ("saya sudah jalankan npm
  // test", "when I run npm test", "kalau kamu jalankan", "script untuk run test"), up to three filler words between.
  const NOT_RUN_RE = new RegExp('\\b(i|we|they|he|she|saya|aku|kami|gue|gua|gw|dia|mereka|sudah|telah|udah|pernah|sempat|already|when|whenever' +
    '|if|kalau|kalo|jika|bila|ketika|saat|waktu|setelah|habis|untuk|for)\\s+((you|kamu|anda|lu|sudah|telah' +
    '|udah|pernah|coba|baru|just|already|also|then|tried|try|to)\\s+){0,3}$', 'i');
  const RUN_NUDGE = ' Pengguna meminta perintah, skrip, atau tes dijalankan (mis. `node --check`, `npm test`), tetapi dalam tugas ini ' +
    'belum ada pz_cmd yang dijalankan, jadi hasil perintah apa pun yang kamu tulis BUKAN hasil nyata dari komputer ini. ' +
    'Kerjakan SEKARANG: jalankan perintah yang diminta dengan pz_cmd, baca output aslinya, perbaiki bila ada error, ' +
    'lalu berikan jawaban akhir berdasarkan output itu. Jika kamu perlu bertanya dulu kepada pengguna, perintah itu ' +
    'memang tidak bisa dijalankan di komputer ini dan jawabanmu sudah menjelaskan alasannya, atau pengguna tidak ' +
    'meminta perintah dijalankan (mis. hanya menceritakan perintah yang sudah ia jalankan sendiri), balas persis: ' + NO_TOOL;
  const MEM_SAVED = '_Catatan PILUSZERO: modelnya tidak menyimpan permintaanmu, jadi PILUSZERO sendiri yang menyimpan kalimatmu apa adanya ke ' +
    'memori jangka panjang._';
  const MEM_WARN = '_Catatan PILUSZERO: permintaanmu untuk diingat BELUM tersimpan ke memori jangka panjang (tidak ada pz_remember ' +
    'yang dijalankan), jadi tidak akan terbawa ke percakapan berikutnya. Kirim ulang permintaanmu untuk menyimpannya._';
  const RUN_WARN = '_Catatan PILUSZERO: kamu meminta perintah dijalankan, tetapi dalam tugas ini tidak ada perintah yang benar-benar ' +
    'dijalankan (tidak ada pz_cmd), jadi hasil perintah atau tes yang disebut di atas bukan hasil nyata. Kirim ulang ' +
    'permintaanmu bila perintah itu memang perlu dijalankan._';
  // A reply that only announces what the agent is about to do ("Saya akan memeriksa kode sumber…", "Let me check…")
  // and calls no tool: nothing was done. It counts when a sentence starts with the announcement; an offer after a
  // condition ("Jika Anda mau, saya akan…") does not, nor does a reply ending with a question to the user.
  // Emoji / surrogates are kept out of the length-limited parts so both engines count the same.
  const INTENT_VERB_ID = '(cek|mengecek|ngecek|periksa|memeriksa|lihat|melihat|liat|baca|membaca|buka|membuka|cari|mencari|nyari|jalankan|menjalankan|jalanin|' +
    'perbaiki|memperbaiki|betulkan|membetulkan|benahi|membenahi|benerin|betulin|buat|membuat|bikin|buatin|bikinin|tulis|menulis|edit|mengedit|ngedit|' +
    'ubah|mengubah|ganti|mengganti|analisis|menganalisis|analisa|menganalisa|telusuri|menelusuri|selidiki|menyelidiki|uji|menguji|' +
    'tes|test|ngetes|mengetes|instal|install|menginstal|menginstall|pasang|memasang|hapus|menghapus|salin|menyalin|pindahkan|memindahkan|' +
    'unduh|mengunduh|download|siapkan|menyiapkan|kerjakan|mengerjakan|kerjain|ngerjain|lanjutkan|melanjutkan|mulai|memulai|pindai|memindai|scan|' +
    'ambil|mengambil|eksekusi|mengeksekusi|verifikasi|memverifikasi|pastikan|memastikan|tambahkan|menambahkan|perbarui|memperbarui|update|' +
    'tampilkan|menampilkan|kumpulkan|mengumpulkan|identifikasi|mengidentifikasi|selesaikan|menyelesaikan|tangani|menangani|debug|' +
    'terapkan|menerapkan|susun|menyusun|rapikan|merapikan|bersihkan|membersihkan|mencoba|beresin)(nya|kan|in|lah)?\\b';
  const INTENT_VERB_EN = '(check|look|read|open|search|find|run|execute|fix|repair|create|write|edit|update|modify|change|analy[sz]e|inspect|examine|' +
    'investigate|install|delete|remove|copy|move|download|start|begin|continue|proceed|test|verify|explore|scan|list|build|implement|' +
    'debug|review|try|use|call|fetch|gather|identify|locate|view|see|take|make|add|apply|patch|refactor|set\\s+up|setup|work|dig|' +
    'trace|grep|compile|go|dive)\\b';
  const INTENT_SUBJ = '(saya|aku|kami|gue|gua|gw)';
  const INTENT_PATTERN =
    '(^|[.!:;]\\s|\\n)[\\s\\-*•>#_]*' +
    '((baik|baiklah|oke|okay|ok|siap|sip|tentu|nah|sekarang|selanjutnya|lalu|kemudian|pertama|pertama-tama|berikutnya|jadi|bro|bos|kak|' +
    'gan|sob|alright|sure|now|first|next|then|great|so|got|understood)\\b[\\s,:!]*){0,2}' +
    '((?!(jika|jikalau|kalau|kalo|klo|bila|apabila|bilamana|seandainya|andai|andaikan|misal|misalnya|asal|asalkan|selama|setelah|' +
    'sesudah|begitu|ketika|saat|sewaktu|nanti|kapan|if|when|whenever|once|after|should|unless)\\b)' +
    '[^\\s.!?,\\ud800-\\udfff][^.!?\\n,\\ud800-\\udfff]{0,80},\\s*)?' +
    '(' + INTENT_SUBJ + '\\s+(akan|mau|hendak|segera|bakal|bakalan|perlu|harus|ingin)(\\s+(coba|mulai|langsung|segera|lanjut|dulu|sekarang|kemudian|' +
    'lalu|juga|terlebih\\s+dahulu)){0,2}\\s+(dengan\\s+)?' + INTENT_VERB_ID +
    '|' + INTENT_SUBJ + '\\s+(coba\\s+)?' + INTENT_VERB_ID + '[^\\n!?\\ud800-\\udfff]{0,60}?\\b(dulu|duluan|terlebih\\s+dahulu)\\b' +
    '|(akan|biar|biarkan|coba|mari|ayo|yuk|izinkan)\\s+(saya|aku|kami|kita|gue|gw)\\s+((coba|mulai|langsung|segera)\\s+)?' +
    '(dengan\\s+)?' + INTENT_VERB_ID +
    "|(i['’]ll|i\\s+will|i['’]m\\s+(going\\s+to|gonna)|i\\s+am\\s+going\\s+to|let\\s+me|" +
    "let['’]s|let\\s+us|we['’]ll|we\\s+will|i\\s+need\\s+to|i\\s+shall)\\s+((first|now|then|quickly|also|next|" +
    'just|go\\s+ahead\\s+and|try\\s+to)\\s+){0,2}' + INTENT_VERB_EN +
    // "Menunggu hasil pencarian …": every tool result comes by itself, there is nothing to wait for.
    "|((saya|aku|kami|gue|gua|gw)\\s+)?((masih|sedang|lagi)\\s+)?(menunggu|nunggu|nungguin)\\b[^\\n.!?\\ud800-\\udfff]{0,40}?\\b(hasil|hasilnya|output|respons|keluaran)\\b|(i['’]m\\s+|i\\s+am\\s+|still\\s+)?(waiting\\s+for|awaiting)\\b[^\\n.!?\\ud800-\\udfff]{0,40}?\\b(results?|outputs?|responses?)\\b)";
  const INTENT_RE = new RegExp(INTENT_PATTERN, 'i');
  // Nothing has been run yet: then any verb counts, not only the known ones ("Saya akan mereproduksi kegagalan…" ended a
  // real task after one request), except the verbs of a conversation ("saya akan menjawab santai", "I will be happy to").
  const TALK_ID = '(?!(menjawab|membalas|merespons|merespon|membantu|menjelaskan|menerangkan|menceritakan|membahas|mengingat|memanggil|menyebut|menyapa|menunggu|menanti|memberi|' +
    'memberikan|memakai|menggunakan|menyesuaikan|menjaga|menghindari|mengikuti|menerima|menolak|menghormati|memahami|merasa|menyampaikan|mengatakan|memperhatikan|mempertahankan|menemani|mengetahui|meminta|menanyakan|memastikan\\s+(dulu\\s+)?apakah)(mu|nya|kan|i)?\\b)';
  const TALK_EN = '(?!(be|help|assist|answer|explain|remember|respond|reply|wait|keep|always|never|not|give|tell|know|say|refer|address|stick|avoid|follow|note|mention|respect|need|have|love|gladly|happily|leave|assume|admit|share|stay|call|speak|talk|no|only|also|just)\\b)';
  const INTENT_ANY_RE = new RegExp(INTENT_PATTERN.split(INTENT_VERB_ID).join('(' + INTENT_VERB_ID + '|' + TALK_ID + 'me[a-z-]{3,}\\b)')
    .split(INTENT_VERB_EN).join('(' + INTENT_VERB_EN + '|' + TALK_EN + '[a-z]{3,}\\b)'), 'i');
  const INTENT_MAX = 2;
  const INTENT_NUDGE = ' Balasanmu hanya menyebutkan apa yang AKAN kamu kerjakan, tetapi tidak memanggil alat apa pun, jadi belum ada ' +
    'yang dikerjakan dan tidak ada hasil yang perlu ditunggu. Kerjakan SEKARANG: panggil alat yang sesuai (hanya tag) dan lanjutkan sampai permintaan pengguna ' +
    'tuntas, jangan berhenti hanya untuk mengumumkan rencana. Jika permintaan ini memang tidak membutuhkan alat, atau ' +
    'kamu perlu jawaban dari pengguna dulu, balas persis: ' + NO_TOOL;
  // The whole answer is the caption of a step ("Menentukan kota Takengon."), seen with best-fast after one column of a form.
  const CAPTION_RE = new RegExp('^(sedang\\s+)?(menentukan|memilih|mengisi|mengisikan|mengetik|mengetikkan|mengklik|menekan|membuka|memeriksa|mengecek|mencari|membaca|menjalankan|menganalisis|memuat|mengirim|mengirimkan|melanjutkan|mengambil|mengumpulkan|memproses)\\b[^\\n.!?:\\ud800-\\udfff]{0,60}[.…]{0,3}$', 'i');
  function announcesIntent(text, nothingRun) {
    const t = String(text || '').trim();
    return !!t && !t.endsWith('?') && ((nothingRun ? INTENT_ANY_RE : INTENT_RE).test(t) || CAPTION_RE.test(t));
  }
  function claimsSuccess(text) {
    for (const m of String(text || '').matchAll(CLAIM_ALL)) if (!m[1]) return true;
    return false;
  }
  function claimsWrite(text) {
    for (const m of String(text || '').matchAll(WRITE_CLAIM_ALL)) if (!m[1]) return true;
    return false;
  }
  function asksWrite(text) {
    // A verb right after a prohibition or a how-to question is not a request ("jangan ubah test.js", "don't edit
    // main.js", "cara buat file .env", "how do I create a file"); the next match in the text still counts.
    // Characters beyond U+FFFF (emoji) become one plain symbol: JavaScript counts them as two units, which would
    // make the 40-character gap of ASK_WRITE_RE, and so the first match, differ between the two engines.
    const t = Array.from(typedText(text), (c) => (c.length > 1 ? '~' : c)).join('');
    for (const m of t.matchAll(ASK_WRITE_ALL)) if (!NOT_ASK_RE.test(t.slice(0, m.index))) return true;
    return false;
  }
  function asksRun(text) {
    // Same rules as asksWrite, plus a report or a condition right before the verb ("saya sudah jalankan npm test").
    const t = Array.from(typedText(text), (c) => (c.length > 1 ? '~' : c)).join('');
    for (const m of t.matchAll(ASK_RUN_ALL)) {
      const pre = t.slice(0, m.index);
      if (!NOT_ASK_RE.test(pre) && !NOT_RUN_RE.test(pre)) return true;
    }
    return false;
  }
  function claimNudge(lines) {
    return ' Jawaban akhirmu menyatakan berhasil, tetapi hasil alat berikut masih GAGAL dan belum disusul hasil yang berhasil:\n' +
      lines.map((l) => '- ' + l).join('\n') +
      '\nJangan menyatakan berhasil tanpa bukti. Perbaiki lalu verifikasi dengan alat (mis. jalankan ulang perintah yang gagal), ' +
      'atau tulis jawaban akhir yang jujur tentang apa yang sudah dan belum berhasil. Jika jawabanmu memang sudah sesuai ' +
      'hasil alat (kegagalan itu memang diharapkan atau sudah kamu jelaskan), balas persis: ' + NO_TOOL;
  }
  // First line of a tool result whose card says ok: false ('' when the tool did not fail).
  function failedLine(r) {
    const out = r && r.card && r.card.output;
    if (!out || typeof out !== 'object' || out.ok !== false) return '';
    return String(r.model || '').split('\n')[0].slice(0, 200) || String(r.card.tool || 'alat') + ' -> GAGAL';
  }
  const cmdKey = (c) => String(trimBody(c.body) || (c.attrs || {}).command || '').toLowerCase().replace(/\s+/g, ' ').trim();
  // Failures a final answer must not claim away: commands that failed and have not succeeded since (the same
  // command, or one containing it / contained in it), plus anything else that failed in the latest tool round.
  function trackFailures(cmdFails, round) {
    let cmd = cmdFails.slice();
    const other = [];
    for (const [c, r] of round) {
      const line = failedLine(r);
      if (c.kind === 'cmd') {
        const key = cmdKey(c);
        if (line) cmd.push([key, line]);
        else cmd = cmd.filter(([k]) => !key.includes(k) && !k.includes(key));
      } else if (line) other.push(line);
    }
    return { cmd, other };
  }
  function deniedResult(r) {
    const out = r && r.card && r.card.output;
    return !!out && typeof out === 'object' && out.denied === true;
  }
  // Sub-agents, a mission or an export (pz_studio) say in their card how many files they changed / commands they ran:
  // without this the main agent, which wrote nothing itself, got the note that no file was written.
  function studioDid(c, r, key) {
    const out = r && r.card && r.card.output;
    const n = out && typeof out === 'object' && !Array.isArray(out) ? out[key] : undefined;
    return c.kind === 'studio' && typeof n === 'number' && n > 0;
  }
  // Whether a tool round may have written files: a command that ran (it may write files), or a pz_write / pz_edit
  // that did not fail.
  function fileWork(round) {
    return round.some(([c, r]) => ((c.kind === 'cmd' || c.kind === 'proc') && !deniedResult(r)) || ((c.kind === 'write' || c.kind === 'edit') && !failedLine(r)) || studioDid(c, r, 'changed') || studioDid(c, r, 'commands'));
  }
  // Whether the user denied a pz_write / pz_edit / pz_cmd in a tool round: the agent must not be pushed to do it again.
  function writeDenied(round) {
    return round.some(([c, r]) => (c.kind === 'write' || c.kind === 'edit' || c.kind === 'cmd') && deniedResult(r));
  }
  // Whether a tool round ran a command (pz_cmd, also one that failed; not one the user denied).
  function ranCommand(round) {
    return round.some(([c, r]) => (c.kind === 'cmd' && !deniedResult(r)) || studioDid(c, r, 'commands'));
  }
  // A user message may carry images (OpenAI multimodal array); only its text parts count here.
  const textOf = (c) => (Array.isArray(c) ? c.map((p) => (p && p.type === 'text' ? p.text : '')).join('\n') : String(c || ''));
  function lastUserText(msgs) {
    for (let i = msgs.length - 1; i >= 0; i--) if (msgs[i].role === 'user') return textOf(msgs[i].content);
    return '';
  }
  // Only what the user typed: attached files are appended as "[File: name]" sections and their names /
  // contents (a sketch, a CSV, a PDF) must not make a plain question look like a request about this computer.
  const typedText = (t) => String(t || '').split(/\n\n\[File: /)[0];
  // The clearest requests to remember: when the model does not save it even after being asked, PILUSZERO saves the user's
  // own sentence (v1.3.1). "Mulai sekarang ..." alone is not enough, it may be about this task only.
  const KEEP_RE = /\b(di)?ingat(lah|kan)?\b|\b(memori|memory|ingatan)\b|\bjangan\s+(sampai\s+)?lupa(kan)?\b|\buntuk\s+seterusnya\b|\bremember\b|\bkeep\s+in\s+mind\b/i;
  function rememberNote(text) {
    const note = typedText(text).trim().replace(/\s+/g, ' ');
    return note.length <= 600 && !note.endsWith('?') && KEEP_RE.test(note) ? note : '';
  }
  /** Whether a pz_remember really saved something (or the user said no): a call that failed saved nothing. */
  const memorySettled = (round) => round.some(([c, r]) => c.kind === 'remember' && (deniedResult(r) || !failedLine(r)));
  const joinText = (a, b) => (a && b ? a + '\n\n' + b : a || b || '');

  // Long autonomous runs: shrink old tool results so the conversation stays inside the model's context.
  function compactContext(msgs) {
    const total = msgs.reduce((n, m) => n + textOf(m.content).length, 0);
    if (total <= CONTEXT_BUDGET) return 0;
    const idx = [];
    msgs.forEach((m, i) => { if (m.role === 'user' && String(m.content || '').startsWith(RESULT_MARK)) idx.push(i); });
    let saved = 0;
    for (const i of idx.slice(0, -2)) {
      const c = String(msgs[i].content);
      if (c.length <= 2500) continue;
      msgs[i] = { role: 'user', content: c.slice(0, 2000) + `\n…(hasil alat lama dipangkas ${c.length - 2000} karakter untuk menghemat konteks; panggil alatnya lagi bila perlu)` };
      saved += c.length - msgs[i].content.length;
    }
    return saved;
  }

  const READ_ONLY = new Set(['ls', 'read', 'find', 'grep', 'fetch', 'search']);
  const isReadOnly = (c) => READ_ONLY.has(c.kind) || (c.kind === 'proc' && (c.attrs.action || 'output') !== 'stop');

  // Long autonomous runs must survive a provider hiccup (rate limit, 5xx, dropped stream):
  // retry with backoff instead of throwing away the work done so far.
  const RETRIES = 3;
  const RETRY_WAIT = [2000, 5000, 10000];
  const TRANSIENT_RE = /\b(429|500|502|503|504|520|522|524|529)\b|rate.?limit|overload|timeout|timed out|network|failed to fetch|fetch failed|ECONN|socket|stream error|temporar|unavailable|kosong|empty/i;
  window.pzAgentRetryWait = null; // tests may shorten the backoff
  async function callModelWithRetry(msgs, onPartial, onRetry, midTask, signal, model) {
    const stopped = () => (signal ? signal.aborted : cancelled());
    for (let attempt = 0; ; attempt++) {
      try {
        return await callLiveHttpsModel(msgs, onPartial, model, { signal });
      } catch (e) {
        const msg = errText(e);
        const status = Number(e && e.status) || 0;
        const transient = TRANSIENT_RE.test(msg) || status === 429 || status >= 500;
        // Auth / bad-request errors are not retried; a first-step failure is retried less (user is waiting).
        if (stopped() || !transient || attempt >= (midTask ? RETRIES : 1) || /\b(401|403)\b|unauthor|invalid.*key/i.test(msg)) throw e;
        const waitMs = (window.pzAgentRetryWait != null ? window.pzAgentRetryWait : RETRY_WAIT[attempt]) || 2000;
        onRetry(attempt + 1, waitMs, msg);
        await new Promise((r) => setTimeout(r, waitMs));
        if (stopped()) throw e;
      }
    }
  }

  // Windows notification when a long autonomous run finishes while the user is in another app.
  function notifyDone(rounds, ms, asstMsg) {
    try {
      if (!rounds || (document.hasFocus() && !document.hidden)) return;
      const n = (asstMsg && asstMsg.tools ? asstMsg.tools.filter((t) => t.tool !== 'auto_context_skill').length : rounds);
      const body = `${n} alat dijalankan dalam ${Math.max(1, Math.round(ms / 1000))} detik. Klik untuk melihat hasilnya.`;
      const note = new Notification('PILUSZERO — tugas agen selesai', { body, silent: false });
      note.onclick = () => { try { window.pzPet.showApp(); } catch (_) {} };
      window.pzLastNotification = { title: 'PILUSZERO — tugas agen selesai', body };
    } catch (_) {}
  }

  let running = 0;
  /** opts: { signal, background, model, sub } - a background run (cron, sub-agents) is stopped by its own signal and stays out of the chat. */
  async function call(payload, asstMsg, onDelta, opts) {
    const signal = (opts && opts.signal) || undefined;
    const cancelled = () => (signal ? signal.aborted : userStopped());
    if (!enabled()) return callLiveHttpsModel(payload, onDelta, undefined, { signal });
    await Promise.race([infoReady, new Promise((r) => setTimeout(r, 1500))]);
    let memoryText = '';
    try { memoryText = ((await Promise.race([D.memRead(), new Promise((r) => setTimeout(() => r(null), 1500))])) || {}).text || ''; } catch (_) {}
    const msgs = payload.slice();
    const block = systemBlock(window.pzMemory ? window.pzMemory.missingFrom(msgs[0] && msgs[0].content, memoryText) : memoryText);
    if (block) {
      if (msgs[0] && msgs[0].role === 'system') msgs[0] = { role: 'system', content: msgs[0].content + block };
      else msgs.unshift({ role: 'system', content: block.trim() });
    }
    const ctx = { plan: null, instructions: new Set(), background: !!(opts && opts.background), sub: !!(opts && opts.sub) };
    let shown = '';
    let reasoning = '';
    let last = null;
    const narration = [];
    const p0 = perms();
    const canUseTools = !!(p0.fileSystem || p0.deviceControl);
    const askedAboutComputer = canUseTools && COMPUTER_RE.test(typedText(lastUserText(msgs)));
    const request = lastUserText(msgs); // the questions of the guards below are user messages too
    const askedToRemember = REMEMBER_RE.test(typedText(request));
    const askedToWrite = canUseTools && asksWrite(lastUserText(msgs));
    let wroteFiles = false;
    let userDenied = false;
    let writeNudges = 0;
    let writeAnswer = '';
    let writeRound = -1;
    const askedToRun = !!p0.deviceControl && asksRun(lastUserText(msgs));
    let ranCmd = false;
    let runNudges = 0;
    let runAnswer = '';
    let runRound = -1;
    let nudged = false;
    let intentNudges = 0;
    let planNudged = false;
    let memNudged = false;
    let leakNudged = false;
    let emptyNudged = false;
    let remembered = false;
    let claimNudged = false;
    let claimRound = -1;
    let cmdFails = [];
    let otherFails = [];
    let firstAnswer = '';
    let intentAnswer = '';
    let memAnswer = '';
    let claimAnswer = '';
    let lastSig = '';
    let repeats = 0;
    // Checkpoint run: every file the agent writes / edits / deletes is recorded so it can be undone.
    const startedAt = Date.now();
    let runId = null;
    const shared = opts && opts.run; // the caller (agent/follow-up.js) keeps one checkpoint for several runs
    try { runId = shared || (D.agentBegin ? await D.agentBegin() : null); } catch (_) {}
    if (asstMsg) { asstMsg.pzRun = runId; asstMsg.pzStarted = startedAt; }
    let toolRounds = 0;
    // Agents write whole files inside one reply: make sure the output budget is not the 2048 default.
    running++; // several runs at once (sub-agents): the budget stays until the last one ends
    window.pzAgentMinTokens = AGENT_MIN_TOKENS;
    try {
      for (let step = 0; step < MAX_STEPS; step++) {
        compactContext(msgs);
        const rPrefix = reasoning;
        last = await callModelWithRetry(msgs, (partial) => {
          onDelta({ content: stripTags(partial.content, true), reasoning: joinText(rPrefix, partial.reasoning || '') });
        }, (attempt, waitMs, err) => {
          onDelta({ content: `Provider gagal sementara (${String(err).slice(0, 80)}) — mencoba lagi ${attempt}/${RETRIES} dalam ${Math.round(waitMs / 1000)} dtk…`, reasoning });
        }, step > 0, signal, opts && opts.model);
        if (last.reasoning) reasoning = joinText(rPrefix, last.reasoning);
        const calls = parseCalls(last.content);
        const truncated = findTruncated(last.content);
        const stripped = stripTags(last.content);
        const text = tagOnly(stripped) ? '' : stripped;
        shown = text;
        if (!calls.length && !truncated) {
          if (cancelled()) break;
          // Guard: a tool call written in the model's own internal format runs nothing — ask once for the pz_ tag.
          if (!leakNudged && LEAK_RE.test(last.content || '') && step < MAX_STEPS - 1) {
            leakNudged = true;
            if (text) reasoning = joinText(reasoning, '[Format alat tidak dikenal — diminta tulis ulang] ' + text.slice(0, 300));
            onDelta({ content: 'Merapikan format alat dari model…', reasoning });
            msgs.push({ role: 'assistant', content: last.content || '' });
            msgs.push({ role: 'user', content: NUDGE_MARK + LEAK_NUDGE });
            continue;
          }
          // Guard: no answer and no tool (only reasoning, or nothing at all) — ask once for the final answer.
          if (!text.trim() && !emptyNudged && step < MAX_STEPS - 1) {
            emptyNudged = true;
            onDelta({ content: 'Meminta jawaban akhir dari model…', reasoning });
            msgs.push({ role: 'assistant', content: last.content || '(kosong)' });
            msgs.push({ role: 'user', content: NUDGE_MARK + EMPTY_NUDGE });
            continue;
          }
          // Guard: a computer question answered without any tool is a guess — ask once to verify with real data.
          if (!nudged && step === 0 && askedAboutComputer) {
            nudged = true;
            firstAnswer = text;
            if (text) reasoning = joinText(reasoning, '[Jawaban awal tanpa alat — diverifikasi ulang] ' + text);
            onDelta({ content: 'Memverifikasi dengan data nyata dari komputer…', reasoning });
            msgs.push({ role: 'assistant', content: last.content || '(kosong)' });
            msgs.push({ role: 'user', content: NUDGE_MARK + ' Kamu menjawab tanpa memakai alat. Jika permintaan pengguna membutuhkan data atau aksi nyata di komputer ini, panggil alat yang sesuai SEKARANG (hanya tag, tanpa menebak). Jika memang tidak membutuhkan alat sama sekali, balas persis: ' + NO_TOOL });
            continue;
          }
          // Guard: the reply only announces what the agent will do and calls no tool, so nothing was done —
          // ask it to do it now (at most INTENT_MAX times per run).
          if (canUseTools && intentNudges < INTENT_MAX && step < MAX_STEPS - 1 && !(last.content || '').includes(NO_TOOL) &&
              announcesIntent(text, toolRounds === 0)) {
            intentNudges++;
            intentAnswer = text;
            reasoning = joinText(reasoning, '[Agen baru menyebutkan rencananya tanpa mengerjakan — diminta langsung mengerjakan] ' + text);
            onDelta({ content: 'Agen baru menyebutkan rencananya — memintanya langsung mengerjakan…', reasoning });
            msgs.push({ role: 'assistant', content: last.content || '(kosong)' });
            msgs.push({ role: 'user', content: NUDGE_MARK + INTENT_NUDGE });
            continue;
          }
          // Guard: the model stopped while its own plan still has open steps — push it to finish once.
          const open = ctx.plan ? ctx.plan.filter((t) => !t.done) : [];
          if (open.length && !planNudged && step < MAX_STEPS - 1) {
            planNudged = true;
            if (text) reasoning = joinText(reasoning, '[Jawaban sebelum rencana selesai] ' + text);
            onDelta({ content: 'Rencana belum tuntas — melanjutkan…', reasoning });
            msgs.push({ role: 'assistant', content: last.content || '(kosong)' });
            msgs.push({ role: 'user', content: NUDGE_MARK + ' Rencana kerjamu masih punya langkah yang belum ditandai selesai:\n' + open.map((t) => '- [ ] ' + t.text).join('\n') + '\nLanjutkan mengerjakannya dengan alat sampai tuntas dan perbarui pz_todo. Jika langkah itu memang sudah selesai atau tidak bisa dikerjakan, kirim pz_todo terbaru (tandai [x]) lalu berikan jawaban akhir beserta alasannya.' });
            continue;
          }
          const noTool = (last.content || '').includes(NO_TOOL);
          // PZ_NO_TOOL answers the latest verification request: the answer given before it is kept.
          const verified = nudged || intentNudges > 0;
          const prior = intentNudges ? intentAnswer : firstAnswer;
          // Guard: the user asked to be remembered but the model only said so — have it really save it, once.
          if (askedToRemember && !remembered && !memNudged && step < MAX_STEPS - 1) {
            memNudged = true;
            memAnswer = verified && noTool ? prior : text;
            if (text) reasoning = joinText(reasoning, '[Jawaban sebelum memori disimpan] ' + text);
            onDelta({ content: 'Menyimpan ke memori jangka panjang…', reasoning });
            msgs.push({ role: 'assistant', content: last.content || '(kosong)' });
            msgs.push({ role: 'user', content: NUDGE_MARK + ' Pengguna memintamu mengingat sesuatu untuk percakapan berikutnya, tetapi belum ada pz_remember yang dijalankan — tanpa itu semuanya hilang saat percakapan ini selesai. Simpan SEKARANG dengan <pz_remember>fakta/preferensi pengguna, singkat dan jelas</pz_remember> (hanya tag), lalu berikan jawaban akhir. Jika pengguna sebenarnya tidak meminta apa pun untuk diingat, balas persis: ' + NO_TOOL });
            continue;
          }
          const answer = noTool && memNudged ? memAnswer : noTool && verified ? prior : text;
          // Guard: the answer claims success while a tool result still says it failed — fix and verify, or report honestly, once.
          const failing = [...new Set(cmdFails.map((f) => f[1]).concat(otherFails))].slice(-6);
          if (failing.length && !claimNudged && step < MAX_STEPS - 1 && claimsSuccess(answer)) {
            claimNudged = true;
            claimAnswer = answer;
            claimRound = toolRounds;
            if (text) reasoning = joinText(reasoning, '[Jawaban mengklaim berhasil padahal ada alat GAGAL — diverifikasi ulang] ' + text);
            onDelta({ content: 'Memeriksa klaim berhasil terhadap hasil alat…', reasoning });
            msgs.push({ role: 'assistant', content: last.content || '(kosong)' });
            msgs.push({ role: 'user', content: NUDGE_MARK + claimNudge(failing) });
            continue;
          }
          shown = noTool && claimNudged && claimRound === toolRounds ? claimAnswer : answer;
          const claimOpen = claimNudged && claimRound === toolRounds;
          // Guard: the user asked for a file to be written or changed and nothing in this run could have done it
          // (no pz_write / pz_edit that worked, no command), whatever the answer says ("file sudah dibuat", "file X
          // berisi ...", or nothing about it): have it really write the file (asked WRITE_MAX times). PZ_NO_TOOL (it must ask first,
          // the file cannot be made and the answer says why, it existed before this task, or none was asked for)
          // keeps the answer. Still no file after that, or a file claim after a write the user denied, gets
          // an honest note.
          let noted = false;
          // PZ_NO_TOOL does not turn "saya perlu membaca halaman rilis dulu" into an answer: the work is still open.
          const promised = noTool && writeNudges > 0 && askedToWrite && !wroteFiles && announcesIntent(writeAnswer, true);
          if (promised) shown = writeAnswer;
          if (noTool && writeNudges && !claimOpen && !promised) {
            if (writeRound === toolRounds) shown = writeAnswer;
          } else if (askedToWrite && !wroteFiles) {
            // Asked again only for a false claim or when nothing at all was run; never for an honest "not made".
            const again = (toolRounds === 0 || promised || claimsWrite(shown) || announcesIntent(shown, true)) && !NOT_WRITTEN_RE.test(shown);
            if ((!writeNudges || (writeNudges < WRITE_MAX && again)) && !userDenied && !claimOpen && step < MAX_STEPS - 1) {
              writeNudges++;
              writeAnswer = shown;
              writeRound = toolRounds;
              if (text) reasoning = joinText(reasoning, '[Jawaban tanpa file yang diminta (tidak ada pz_write/pz_edit) — diminta menulis sungguhan] ' + text);
              onDelta({ content: 'Memeriksa file yang diminta…', reasoning });
              msgs.push({ role: 'assistant', content: last.content || '(kosong)' });
              msgs.push({ role: 'user', content: NUDGE_MARK + WRITE_NUDGE + (writeNudges > 1 ? WRITE_AGAIN : '') });
              continue;
            }
            if (writeNudges || claimsWrite(shown) || !(userDenied || claimOpen)) { shown = joinText(shown, WRITE_WARN); noted = true; }
          }
          // Guard: the user asked for a command, a script or the tests to be run and no command ran in this task,
          // whatever the answer says (seen while recording the v1.1.3 explainer: "node --check game.js reported no
          // syntax errors" without any pz_cmd). Asked (RUN_MAX times) to really run it; PZ_NO_TOOL (it must ask first, the
          // command cannot run here and the answer says why, or none was asked for) keeps the answer. Still no
          // command after the nudge gets an honest note (one note at most: a missing file comes first).
          if (noTool && runNudges && !claimOpen) {
            if (runRound === toolRounds) shown = runAnswer;
          } else if (askedToRun && !ranCmd && !noted) {
            if (runNudges < RUN_MAX && !userDenied && !claimOpen && step < MAX_STEPS - 1) {
              runNudges++;
              runAnswer = shown;
              runRound = toolRounds;
              if (text) reasoning = joinText(reasoning, '[Jawaban tanpa perintah yang diminta (tidak ada pz_cmd) — diminta menjalankan sungguhan] ' + text);
              onDelta({ content: 'Memeriksa perintah yang diminta…', reasoning });
              msgs.push({ role: 'assistant', content: last.content || '(kosong)' });
              msgs.push({ role: 'user', content: NUDGE_MARK + RUN_NUDGE + (runNudges > 1 ? RUN_AGAIN : '') });
              continue;
            }
            if (runNudges || !(userDenied || claimOpen)) { shown = joinText(shown, RUN_WARN); noted = true; }
          }
          // Still nothing saved after the memory check, and the model did not answer that nothing was to be saved
          // (PZ_NO_TOOL): the user's own sentence is saved; when that is not possible the answer says so.
          if (askedToRemember && memNudged && !remembered && !noTool) {
            const note = rememberNote(request);
            if (note && !cancelled()) {
              const call = { kind: 'remember', attrs: {}, body: note };
              const r = await execCall(call, ctx);
              if (asstMsg && Array.isArray(asstMsg.tools)) asstMsg.tools.push(r.card);
              remembered = memorySettled([[call, r]]) && !deniedResult(r);
            }
            if (!noted) shown = joinText(shown, remembered ? MEM_SAVED : MEM_WARN);
          }
          break;
        }
        if (cancelled()) break;
        // Text written next to a tool call is narration ("let me check..."), not the answer:
        // keep it in the reasoning trace so the final reply only holds the real result.
        if (text) { narration.push(text); reasoning = joinText(reasoning, `[Langkah ${step + 1}] ${text}`); }

        // Read-only tools run in parallel (like Claude Code's concurrent reads); anything that changes
        // the computer runs one by one, in the order the model wrote it.
        const report = [];
        const round = [];
        const batches = [];
        for (const c of calls) {
          const ro = isReadOnly(c);
          const lastB = batches[batches.length - 1];
          if (ro && lastB && lastB.ro) lastB.items.push(c); else batches.push({ ro, items: [c] });
        }
        for (const b of batches) {
          if (cancelled()) break;
          onDelta({ content: `Langkah ${step + 1} · ${b.items.map((c) => LABELS[c.kind] || c.kind).join(' + ')}${b.items.length > 1 ? ' (paralel)' : ''}…`, reasoning });
          const results = b.ro && b.items.length > 1
            ? await Promise.all(b.items.map((c) => execCall(c, ctx)))
            : [await execCall(b.items[0], ctx)];
          results.forEach((r, i) => {
            if (asstMsg && Array.isArray(asstMsg.tools)) asstMsg.tools.push(r.card);
            report.push(r.model);
            round.push([b.items[i], r]);
          });
          try { renderChat(); } catch (_) {}
        }
        toolRounds++;
        // before the cut-off tag is added below: a pz_cmd that was cut off never ran
        if (ranCommand(round)) ranCmd = true;
        if (truncated) {
          const k = truncated.kind;
          report.push(truncated.malformed
            ? `pz_${k} -> ERROR: format tag pz_${k} tidak valid sehingga TIDAK dijalankan (tag pembuka: ${truncated.tag.replace(/</g, '‹').replace(/>/g, '›')}). Tulis ulang persis seperti contoh di daftar alat: nilai atribut pakai tanda kutip, mis. shell="powershell", lalu isi, lalu tag penutup.`
            : `pz_${k} -> ERROR: tag pz_${k} terpotong (balasan habis sebelum tag penutupnya), jadi TIDAK dijalankan. Kirim ulang dalam bagian lebih kecil: mis. tulis kerangka file dulu lalu tambahkan isi dengan beberapa pz_edit, atau pecah menjadi beberapa file.`);
          const tcard = { tool: CARD[k] || 'pc_' + k, input: {}, output: { ok: false, error: truncated.malformed ? 'Format tag tidak valid — diminta tulis ulang.' : 'Tag terpotong (balasan model habis) — diminta kirim ulang lebih kecil.' } };
          if (asstMsg && Array.isArray(asstMsg.tools)) asstMsg.tools.push(tcard);
          round.push([{ kind: k, attrs: {}, body: '' }, { card: tcard, model: `pz_${k} -> ${tcard.output.error}` }]);
        }
        ({ cmd: cmdFails, other: otherFails } = trackFailures(cmdFails, round));
        if (fileWork(round)) wroteFiles = true;
        if (memorySettled(round)) remembered = true;
        if (writeDenied(round)) userDenied = true;
        // Guard: the same tool calls again and again means the model is stuck.
        const sig = JSON.stringify(calls.map((c) => [c.kind, c.attrs, c.body]));
        repeats = sig === lastSig ? repeats + 1 : 0;
        lastSig = sig;
        const onlyPolling = calls.every((c) => c.kind === 'proc' && (c.attrs.action || 'output') !== 'stop');
        if (repeats >= (onlyPolling ? 8 : 4)) {
          shown = joinText(narration.join('\n\n'), '_Agen berhenti: alat yang sama dipanggil berulang tanpa kemajuan. Coba beri instruksi yang lebih spesifik._');
          break;
        }
        if (repeats >= (onlyPolling ? 6 : 2)) report.push('[PERINGATAN PILUSZERO] Kamu memanggil alat yang sama berulang kali dengan hasil yang sama. Ubah pendekatan, atau berikan jawaban akhir bila tugas sudah selesai.');

        msgs.push({ role: 'assistant', content: last.content || '(memanggil alat)' });
        const planLine = ctx.plan ? `\n\nRencana saat ini (${ctx.plan.filter((t) => t.done).length}/${ctx.plan.length} selesai):\n` + ctx.plan.map((t) => `${t.done ? '[x]' : '[ ]'} ${t.text}`).join('\n') : '';
        msgs.push({
          role: 'user',
          content: RESULT_MARK + '\n\n' + report.join('\n\n---\n\n') + planLine +
            `\n\nLanjutkan permintaan terakhir pengguna (putaran alat ${step + 2} dari maks ${MAX_STEPS}; ini hitungan internal PILUSZERO, bukan langkah dari pengguna). Jika ada ERROR, perbaiki lalu coba lagi. Verifikasi hasil sebelum menyatakan selesai. Pakai alat lagi bila perlu, atau berikan jawaban akhir yang rapi untuk pengguna tanpa tag alat.`
        });
        shown = '';
        if (step === MAX_STEPS - 1) shown = joinText(narration.join('\n\n'), `_Batas ${MAX_STEPS} langkah alat tercapai. Kirim "lanjutkan" untuk meneruskan._`);
      }
    } finally {
      if (--running === 0) window.pzAgentMinTokens = 0;
      if (runId && !shared) { try { await D.agentEnd(runId); } catch (_) {} }
      if (asstMsg) asstMsg.pzDurationMs = Date.now() - startedAt;
    }
    if (!shared && !(opts && opts.background)) notifyDone(toolRounds, Date.now() - startedAt, asstMsg);
    shown = shown.split(NO_TOOL).join('').trim();
    // Still the model's internal tool-call format: say so instead of showing raw template tokens.
    if (LEAK_RE.test(shown)) shown = joinText(narration.join('\n\n'), LEAK_SHOWN);
    if (!shown.trim() && narration.length) shown = narration.join('\n\n');
    if (!shown.trim()) {
      if (cancelled()) shown = '_Dihentikan._';
      else if (reasoning.trim()) {
        shown = REASONING_ONLY;
      } else {
        throw new Error('Model mengembalikan balasan kosong. Combo/model ini mungkin sedang gagal di semua provider-nya.');
      }
    }
    return { content: shown, reasoning, usedModel: last && last.usedModel, steps: toolRounds };
  }

  // `call` is the JavaScript engine; renderer/desktop/agent/core-client.js routes runs to the Python core
  // (core/piluzero_core) and keeps this one only as a reserve when the core cannot start.
  window.pzAgentTools = {
    systemBlock, parseCalls, parseEditBlocks, parseTodo, findTruncated, stripTags, execCall, call, compactContext, notifyDone,
    ready: infoReady, MAX_STEPS, AGENT_MIN_TOKENS,
    internals: { NOT_WRITTEN_RE, WRITE_MAX, WRITE_AGAIN, RUN_MAX, RUN_AGAIN, plainBody, COMPUTER_RE, REMEMBER_RE, INTENT_RE, INTENT_NUDGE, INTENT_MAX, announcesIntent, LEAK_RE, LEAK_NUDGE, LEAK_SHOWN, EMPTY_NUDGE, REASONING_ONLY, CLAIM_RE, claimsSuccess, claimNudge, failedLine, cmdKey, trackFailures, WRITE_CLAIM_RE, ASK_WRITE_RE, WRITE_NUDGE, WRITE_WARN, claimsWrite, asksWrite, fileWork, writeDenied, ASK_RUN_RE, RUN_NUDGE, RUN_WARN, asksRun, ranCommand, TAG_ONLY_RE, tagOnly, MEM_WARN, MEM_SAVED, rememberNote, memorySettled, TRANSIENT_RE, typedText, textOf, lastUserText, isTrue, trimBody, decodeEntities, RESULT_MARK, NUDGE_MARK, NO_TOOL, LABELS, CARD }
  };
})();
