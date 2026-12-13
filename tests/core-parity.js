/**
 * Parity test: the Python core (core/piluzero_core) must parse and decide exactly like the JavaScript
 * agent (renderer/desktop/agent/tools.js) — same tool calls, same truncation verdicts, same stripped
 * text, same edit blocks, same plans, same guards, same system prompt.
 *
 *   node tests/core-parity.js            (uses `python` from PATH, or PILUZERO_PYTHON)
 *
 * Runs a hand-written corpus of tricky replies plus thousands of seeded random ones.
 */
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { spawnSync } = require('child_process');

const root = path.resolve(__dirname, '..');
const python = require('./python')();

function loadAgentTools(info) {
  const window = {
    piluzeroDesktop: { isDesktop: true, getAppInfo: () => Promise.resolve(info) },
    addEventListener() {}
  };
  const ctx = { window, console, setTimeout, clearTimeout, Promise, state: { execMode: 'auto', tools: { desktopAgent: true } }, getSystemPermissions: () => ({ fileSystem: true, externalBrowser: true, deviceControl: true }) };
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(root, 'renderer', 'desktop', 'agent', 'tools.js'), 'utf8'), ctx, { filename: 'agent-tools.js' });
  return { T: window.pzAgentTools, ctx };
}

// parseThinkBlocks lives in the studio page: take the real function from it.
const html = fs.readFileSync(path.join(root, 'renderer', 'index.html'), 'utf8');
const thinkSrc = html.slice(html.indexOf('function parseThinkBlocks(text)'), html.indexOf('async function callSingleModelRequest'));
const parseThinkBlocks = vm.runInNewContext('(' + thinkSrc.trim() + ')');

// ------------------------------------------------------------------ corpus
const hand = [
  'Saya cek dulu.\n<pz_ls path="C:\\Users\\x\\Downloads"/>\n<pz_read path=\'C:\\a b\\c.txt\'/>',
  '<pz_cmd shell=powershell cwd=C:\\proj>Get-ChildItem</pz_cmd>',
  '<pz_cmd shell="powershell">dir',
  '<pz_cmd shell=powershell timeout=30 >dir</pz_cmd>',
  '<pz_write path="a.txt">\nhalo\n</pz_write>',
  '<pz_write path="a.txt">\nhalo\n</PZ_WRITE>',
  '<PZ_LS PATH="X"/>',
  'teks `<pz_cmd>` di prosa',
  '```\n<pz_ls path="."/>\n```',
  '<pz_edit path="f.js">\n<<<<<<< SEARCH\nlama\n=======\nbaru\n>>>>>>> REPLACE\n</pz_edit>',
  '<pz_edit path="f.js">\r\n<<<<<<< CARI\r\nlama\r\n=======\r\nbaru\r\n>>>>>>> GANTI\r\n</pz_edit>',
  '<pz_edit path="f.js" old="a" new="b"/>',
  '<pz_todo>\n- [x] satu\n- [ ] dua\n3) [✓] tiga\n* [~] empat\nlima\n1. enam\n</pz_todo>',
  '<pz_fetch url="https://a.example/x?a=1&amp;b=2"/>',
  '<pz_search>kopi &quot;nusantara&quot;</pz_search>',
  '<pz_proc id=1 action=stop/>',
  '<pz_proc/>',
  '<pz_remember>suka kopi</pz_remember> <pz_remember>suka teh</pz_remember>',
  '<pz_studio action="task_add">\n- beli kopi\n- uji trafo\n</pz_studio>',
  'Kujalankan halamannya.\n<pz_studio action="artifact" path="C:\\\\proyek\\\\index.html"></pz_studio>',
  '<pz_studio action="browser_type" ref="3" enter="true">kata kunci</pz_studio>',
  '<pz_studio action="browser_open" url="https://example.com/?a=1&b=2"/>',
  'Aku buka.\n<pz_studio action="browser_open" url="https://example.com/">\n\n',
  '<pz_ls path="C:\\\\a">\n<pz_read path="b.txt" >',
  '<pz_read path="b.txt"> lalu kulanjutkan',
  '<pz_studio action="task_add">\n- beli',
  '<pz_cmd cwd="C:\\\\a">',
  '<pz_write path="a.txt">',
  '<pz_write path="a.txt">isi tanpa penutup',
  '<pz_cmd>echo 1</pz_cmd> sisa <pz_cmd',
  '<think>hmm\nmikir</think>\n\nJawaban',
  '<THINK>x</THINK>y',
  'no think <think>x</think>',
  '\u00a0<pz_ls\u00a0path="x"/>',
  '<pz_ls path="x"\u2028/>',
  '<pz_ls path="é"/>🙂<pz_read path="🙂.txt"/>',
  '<pz_lsx path="x"/>',
  '<pz_ls data-x="1" path="y"/>',
  '<pz_grep path="." query="a b" glob="*.js" regex=true case=YES/>',
  '\n\n\n\nhalo\n\n\n\n',
  '``````',
  '```js\n```',
  '<pz_trash path="C:\\x"/>tail <pz_',
  '<pz_launch target=notepad/>',
  '<pz_launch target=notepad />',
  '<pz_ls path=C:\\a\\b/>',
  // Tags written with a space after "<" / "</" (seen from a real 9Router combo) are still calls.
  '< pz_edit path="f.js">\n<<<<<<< SEARCH\nlama\n=======\nbaru\n>>>>>>> REPLACE\n</pz_edit>',
  '< pz_ls path="x"/>',
  '<  pz_read path="a.txt" />',
  '<\n\tpz_todo>\n- [ ] a\n</ pz_todo>',
  '<pz_cmd>echo 1</  pz_cmd >',
  '< PZ_CMD>dir</ PZ_CMD>',
  '<\u00a0pz_ls path="x"/>',
  '<\u2028pz_read path="a"/>',
  '< pz_write path="a.txt">isi tanpa penutup',
  '< pz_cmd shell="powershell>dir</ pz_cmd>',
  'teks lalu < pz_',
  'teks lalu < pz_ls path="x',
  '< pz_lsx path="x"/>',
  '1 < 2 dan pz_ls bukan tag',
  'teks `< pz_cmd>` di prosa',
  '<< pz_ls path="x"/>',
  '< pz_remember>suka kopi</pz_remember> lalu <pz_remember>suka teh</ pz_remember>'
];

let seed = 20261206;
const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
const frags = ['<pz_ls path="C:\\x"/>', '<pz_cmd>', '</pz_cmd>', '<pz_write path=a.txt>', '</pz_write>', 'halo ', '\n', '\r\n', '`<pz_cmd>`', '`', '<<<<<<< SEARCH\n', '=======\n', '>>>>>>> REPLACE',
  " attr='v'", ' shell=powershell', '<PZ_READ PATH="x"/>', '\u00a0', '\u2028', '🙂', 'é', '&amp;', '&quot;', '&lt;', '<', '>', '/>', '"', "'", '<pz_todo>', '</pz_todo>', '- [ ] a', '- [x] b', '<pz_edit path="e">', '</pz_edit>',
  '<pz_proc id=2/>', '<pz_fetch url=https://x.y/>', '<think>', '</think>', ' ', '\t', '```', '<pz_', 'pz_ls', 'C:\\', 'folder', 'ruang kosong', 'ram', 'Downloads', 'D: ', '503', 'rate limit', 'kosong', '[File: a.txt]', '\n\n[File: ', '\u200b', '\ufeff',
  '< pz_ls path="y"/>', '< pz_cmd>', '</ pz_cmd>', '< pz_edit path="e">', '</ pz_edit>', '< pz_', '<\tpz_todo>', '</\npz_todo>'];
const fuzz = [];
for (let i = 0; i < 2500; i++) {
  const n = 1 + Math.floor(rnd() * 12);
  let s = '';
  for (let j = 0; j < n; j++) s += frags[Math.floor(rnd() * frags.length)];
  fuzz.push(s);
}
const texts = hand.concat(fuzz);

// Requests to remember something (memory guard): hand-written phrases + a fuzz of their pieces.
const rememberHand = [
  'Tolong ingat untuk seterusnya: aku lebih suka jawaban dalam bahasa Indonesia santai dan ringkas, panggil aku "bro".',
  'tolong diingat ya, aku alergi kacang', 'Ingat: aku vegetarian', 'ingatlah bahwa proyekku pakai Python 3.12',
  'kamu ingat nggak file kemarin?', 'tolong ingatkan aku jam 5', 'simpan ke memori: kantor di Bandung',
  'catat di memori bahwa aku suka kopi', 'berapa memori RAM komputerku?', 'jangan lupa bahwa aku kerja shift malam',
  'buat daftar 1, 2, 3 dan seterusnya', 'mulai sekarang jawab pakai bahasa Inggris', 'Please remember that I use Windows 11',
  'Do you remember my name?', 'remember: no emojis', '  Remember to use tabs', 'Keep in mind I am a beginner',
  'From now on, call me boss', 'save this to memory', 'Simpan file ini ke Downloads', 'ingat ya', 'tolong ingat',
  'halo\n\n[File: memo.txt]\ntolong ingat ini', 'TOLONG INGAT', 'ıngat ya', 'remembeſ that', 'Keep in mind',
  'simpan. memori', 'simpan\nke memori', 'jangan sampai lupakan kalau aku vegan', 'mulai hari ini pakai mode turbo', 'ingat baik-baik'
];
let seed2 = 7;
const rnd2 = () => { seed2 = (seed2 * 1103515245 + 12345) & 0x7fffffff; return seed2 / 0x7fffffff; };
const memFrags = ['tolong', 'mohon', 'coba', ' ', '  ', ' ', ' ', '\n', '.', ':', ',', 'di', 'ingat', 'Ingat', 'INGAT', 'lah', 'kan', ' ya', ' bahwa', 'baik-baik',
  'simpan', 'catat', 'masukkan', ' ke ', 'memori', 'memory', 'ingatan', 'jangan', 'sampai', 'lupa', 'kalau', 'untuk', 'seterusnya', 'mulai', 'sekarang', 'hari ini', 'saat ini',
  'please', 'always', 'remember', 'Remember', 'that', 'this', 'keep', 'in', 'mind', 'from', 'now', 'on', 'save', 'store', 'add', 'x'.repeat(30), '\n\n[File: ', 'ı', 'ſ', 'K', '🙂'];
for (let i = 0; i < 1500; i++) {
  const n = 1 + Math.floor(rnd2() * 9);
  let s = '';
  for (let j = 0; j < n; j++) s += memFrags[Math.floor(rnd2() * memFrags.length)];
  rememberHand.push(s);
}

// Tool calls leaked in the model's own format (leak guard).
const leakHand = [
  '<|meta_start|>assistant to=pz_remember <|meta_sep|>commentary 代|>Pengguna lebih suka jawaban santai',
  '<|start|>assistant<|channel|>commentary to=pz_ls <|constrain|>json<|message|>{"path":"C:\\\\x"}<|call|>',
  '{"name": "pz_cmd", "arguments": {"command": "dir"}}', '{"name" : "PZ_LS"}', 'token <|endoftext|> adalah penanda akhir teks',
  'Gunakan <pz_ls path="x"/> untuk melihat folder', 'goto=pz_ls', '<|im_start|>' + 'x'.repeat(90) + ' pz_ls', '<|im_start|>\npz_ls',
  'to=pz_', 'TO=PZ_READ', '"name":\u00a0"pz_ls"', '"name":\u2028"pz_ls"', '<|tool_call|>pz_write', '<|a|>pz_x', '<||>pz_ls', '<|' + 'a'.repeat(31) + '|>pz_ls',
  // XML-style calls (seen in the v1.1.3 real chat probe: <invoke name="pz_cmd" …>) and other model families' formats.
  '<mz_facsimile>\n<invoke name="pz_cmd" cwd="C:\\x" shell="powershell" timeout="30">Get-Process', "<invoke name='pz_ls'>", '<INVOKE\nname = pz_read>',
  '<minimax:tool_call>\n<invoke name="pz_ls">', '<function=pz_cmd>{"command": "dir"}</function>', '<tool_call>pz_cmd\n<arg_key>command</arg_key>',
  '<tool_name>pz_ls</tool_name>', '<tool_call name="pz_write" path="a">', '<\uff5ctool\u2581call\u2581begin\uff5c>pz_cmd<\uff5ctool\u2581sep\uff5c>{}',
  '<input name="pz_nama">', '<input name="email">', '<function=hitung>', 'name="pz_ls" tanpa tag', '<b>pz_ls</b>', '<p>\nname="pz_ls"</p>',
  'jalankan <tool_call> lalu pz_ls', '<toolbox name="pz_x">', '<invoke ' + 'x'.repeat(78) + ' name="pz_ls">', '<invoke ' + 'x'.repeat(79) + ' name="pz_ls">',
  '<' + 'a'.repeat(20) + ':invoke name="pz_ls">', '<' + 'a'.repeat(21) + ':invoke name="pz_ls">', '<\uff5c' + 'a'.repeat(40) + '\uff5c>pz_ls',
  '<\uff5c' + 'a'.repeat(41) + '\uff5c>pz_ls', '<\uff5c\uff5c>pz_ls', '<invoke\u00a0name\u2028=\ufeff"pz_ls">', '<INVOKE NAME="PZ_LS">', '<\u017fnvoke name="pz_ls">'
];
const leakFrags = ['<invoke', ' name=', 'name', '=', '"pz_cmd"', "'", '<function', '<tool_call>', '<tool_name>', '>', '<', '<\uff5c', '\uff5c>', 'tool\u2581sep', 'minimax:', '\t',
  '<|', '|>', 'start', 'meta_sep', 'to=', 'pz_', 'ls', 'remember', '"name"', '"pz_ls"', ':', ' ', '\u00a0', '\u2028', '\n', 'x'.repeat(50), '"', 'assistant', 'TO=PZ_', '{', '}', '_', 'ſ', 'K'];
for (let i = 0; i < 3000; i++) {
  const n = 1 + Math.floor(rnd2() * 10);
  let s = '';
  for (let j = 0; j < n; j++) s += leakFrags[Math.floor(rnd2() * leakFrags.length)];
  leakHand.push(s);
}

// Success claims in a final answer (claim guard): hand-written answers + a fuzz of their pieces.
const claimHand = [
  'Berhasil memperbaiki bug. Semua tes kini lulus.', 'Perbaikan belum berhasil: tes masih gagal.', 'Tes yang gagal berhasil diperbaiki.',
  'Bug sudah diperbaiki dan SEMUA TES PASS.', 'TES GAGAL — hargaDiskon(100000, 10) = -900000', 'Selesai.', 'Selesai. Bug pada src/diskon.js diperbaiki.',
  'Analisis selesai: tes gagal karena persen tidak dibagi 100.', 'belum selesai', 'Tidak lagi lulus', 'tidak sepenuhnya berhasil', 'belum pernah berhasil',
  'All tests passed.', 'The bug is not fixed yet.', "It isn't fixed.", "It hasn't been fixed", 'has not been fixed', 'Password salah', 'bypass', 'passwords',
  'tests passing', 'It works!', 'kini berjalan normal', 'sekarang bisa', 'sudah dibetulkan', 'Sudah\u00a0benar', 'sudah\njalan', 'sukses!', 'SUKSES', 'ſukses',
  'berhasil🙂', '🙂berhasil', 'xberhasil', 'berhasilx', 'tidakberhasil', 'tidak  berhasil', 'tidak\tberhasil', 'tak berhasil', 'belum berhasil, tetapi tes lain lulus',
  'resolved', 'unresolved', 'successfully', 'unsuccessful', 'succeeded', 'beres', 'tuntas', 'sudah teratasi', 'never works', 'not passing', "doesn't pass",
  "n't pass", 'tidak lagi berhasil', 'belum sempat diperbaiki', 'Kalau berhasil, jalankan lagi.', 'perlu diperbaiki', 'sudah dibenarkan', '', 'PZ_NO_TOOL'
];
const claimFrags = ['belum', 'tidak', 'tak', 'not', 'never', "n't", 'isn', ' ', '  ', '\n', '\u00a0', '\u2028', '.', ',', 'lagi', 'sepenuhnya', 'sempat', 'pernah', 'yet', 'been',
  'berhasil', 'sukses', 'lulus', 'beres', 'tuntas', 'selesai', 'sudah', 'telah', 'kini', 'sekarang', 'di', 'perbaiki', 'betulkan', 'benar', 'jalan', 'berjalan', 'bisa',
  'pass', 'es', 'ed', 'ing', 'fixed', 'resolved', 'succeeded', 'successful', 'ly', 'works', 'x', 'ſ', 'K', '🙂', 'GAGAL', 'gagal', 'BERHASIL', 'Tidak'];
for (let i = 0; i < 2000; i++) {
  const n = 1 + Math.floor(rnd2() * 8);
  let s = '';
  for (let j = 0; j < n; j++) s += claimFrags[Math.floor(rnd2() * claimFrags.length)];
  claimHand.push(s);
}
// Replies that only announce what the agent will do (intent guard): hand-written replies + a fuzz of their pieces.
const intentHand = [
  'Menentukan kota Takengon.', 'Menentukan kota Takengon', 'sedang mengisi formulir…', 'Memilih Takengon...', 'Membuka halaman\nlalu selesai', 'Mencari: kopi', 'Membaca file selesai. Kodenya 12.', 'Mengklik tombol 🙂', 'MEMBUKA\u00a0menu', 'Menentukan ' + 'a'.repeat(59), 'Menentukan ' + 'a'.repeat(60), 'Membukanya',
  'Saya akan memeriksa kode sumber untuk menemukan penyebabnya.', 'Baik, saya akan mulai dengan membaca test.js.',
  'Untuk menemukan penyebabnya, saya akan memeriksa src/ongkir.js terlebih dahulu.', 'Oke bro, aku cek dulu ya.', 'Saya cek file-nya dulu.',
  'Biar saya periksa.', 'Mari kita lihat struktur proyeknya.', 'Let me check the project structure first.', "I'll start by reading test.js.",
  'I will fix the bug now.', 'Bug ditemukan. Selanjutnya saya akan memperbaikinya.', '1. Saya akan membaca file', '- saya akan cek', '**Saya akan** cek',
  'Akan saya perbaiki sekarang.', 'Saya akan langsung memperbaiki fungsi ongkir.', 'Saya akan coba jalankan node test.js.', 'Got it, I’m going to inspect the code.',
  'Pertama, saya akan membaca test.js:', 'Jika Anda mau, saya akan membuatkan tes tambahan.', 'Saya akan memperbaiki file ini. Boleh saya lanjutkan?',
  'Saya memperbaiki fungsi ongkir dengan Math.ceil.', 'Let me know if you need anything else.', 'Selesai. Bug sudah diperbaiki dan SEMUA TES PASS.',
  'Halo! Ada yang bisa saya bantu?', 'Fungsi ini akan membulatkan ke atas.', 'Saya tidak akan mengubah test.js.', 'Kalau perlu, saya akan menjalankan ulang tesnya.',
  'Jika test.js gagal, saya akan memperbaikinya.', 'I will be happy to help.', 'Saya akan cek?', 'Saya akan cek? ', ' saya akan cek ', 'saya akan cekx', 'saya  akan cek',
  'saya akan cek', 'Saya akan cek ', 'ok,saya akan cek', 'ok.saya akan cek', 'x. saya akan cek', 'x. saya akan cek', 'x;\nsaya akan cek', 'xsaya akan cek',
  '🙂, saya akan cek', 'a🙂, saya akan cek', '🙂 saya akan cek', 'Kalau begitu, saya akan cek.', 'Untuk itu, saya akan cek.', 'Setelah itu, saya akan cek.',
  'x'.repeat(80) + ', saya akan cek', 'x'.repeat(81) + ', saya akan cek', 'saya cek ' + 'x'.repeat(59) + ' dulu', 'saya cek ' + 'x'.repeat(61) + ' dulu',
  'saya cek ' + '🙂'.repeat(5) + ' dulu', 'let’s go', "LET'S GO", 'I’LL CHECK', 'iſ ok', 'ſaya akan cek', 'saya aKan cek', 'saya akan Kek', 'İ will check',
  'Saya akan terlebih dahulu memeriksa test.js.', 'Saya akan terlebih  dahulu memeriksa', 'kami bakal bikinin', 'gw mau ngedit', 'yuk kita mulai', 'izinkan saya menganalisa',
  'we’ll set  up the project', 'I need to look at the code', 'I shall proceed', 'Let us go ahead and fix it', 'Now let me first try to run it', 'PZ_NO_TOOL', ''
];
const intentAny = ['Saya perlu membaca halaman rilis resmi untuk memverifikasi versi terbaru sebelum menyimpan hasilnya.', 'Aku harus mengecek dulu filenya', 'Saya ingin memperbaiki ini', 'Saya perlu mengetahui folder mana yang dimaksud.', 'Saya perlu meminta izinmu', 'Kamu perlu membaca dokumentasi', 'saya perlu bantuan', 'Menunggu hasil pencarian dari formulir.', 'Saya masih menunggu output perintahnya', 'Waiting for the test results.', 'Tunggu pengumuman hasilnya', 'menunggu ' + 'x'.repeat(39) + ' hasil', 'menunggu ' + 'x'.repeat(40) + ' hasil', 'a menunggu hasil', 'menunggu🙂hasil', 'I am awaiting a response', 'menunggu hasil?', 'Saya akan mereproduksi kegagalan, lalu memperbaiki.', 'Aku mau meninjau kodenya', 'Saya akan menjawab dengan santai.', 'Saya akan memanggilmu bro.', 'saya akan meng-upgrade paketnya', 'saya akan me',
  'saya akan mengingatnya', 'Saya akan mengingatkanmu besok', "I'll reproduce the failure first.", 'I will be happy to help.', 'Let me know!', 'Let me reproduce it', 'we will not', 'I will always help', 'saya akan mereproduksi?', 'Jika mau, saya akan mereproduksi', 'biar saya menelaah', 'ſaya akan meninjau', 'saya akan menİnjau'];
const intentFrags = ['saya', 'aku', 'kami', 'kita', 'gw', 'I', 'i', 'Let', 'let', 'me', "'ll", '’s', ' will', ' akan', ' mau', ' akan', ' coba', ' dulu', ' terlebih dahulu',
  ' cek', ' memeriksa', ' membaca', 'nya', 'kan', ' check', ' fix', ' first', ' now', ' set', ' up', 'Jika', 'Kalau', 'if', 'Untuk itu', ',', '.', '!', '?', ':', ';', ' ', '  ',
  '\n', ' ', ' ', '- ', '* ', '•', '#', '1.', 'x'.repeat(30), 'Oke', 'baik', 'bro', 'dengan', 'mari', 'biar', 'izinkan', 'test.js', '🙂', 'ſ', 'K', 'K', 'İ'];
for (let i = 0; i < 2500; i++) {
  const n = 1 + Math.floor(rnd2() * 10);
  let s = '';
  for (let j = 0; j < n; j++) s += intentFrags[Math.floor(rnd2() * intentFrags.length)];
  intentHand.push(s);
}
// Sentences assembled from the guard's own parts (with near-misses), so both outcomes are well covered.
const pick = (a) => a[Math.floor(rnd2() * a.length)];
const iParts = [
  ['', '', 'Hasil awal. ', 'x.', 'x. ', 'x.\n', '\n- ', '1. ', '**', '🙂 ', 'Bug ditemukan! ', 'a: ', 'test.js '],
  ['', '', 'Oke ', 'Baik, ', 'Sekarang ', 'Pertama-tama ', 'bro ', 'Now ', 'So, ', 'nah nah nah '],
  ['', '', 'Untuk itu, ', 'Jika Anda mau, ', 'Kalau perlu, ', 'x'.repeat(79) + ', ', 'x'.repeat(82) + ', ', 'a🙂b, ', 'Setelah itu, ', 'Got it, ', 'if needed, '],
  ['saya ', 'Saya ', 'aku ', 'gw ', 'kita ', 'Anda ', "I'll ", 'I will ', 'Let me ', 'let’s ', 'We will ', 'He will ', 'Biar saya ', 'Mari kita ', 'Akan saya ', 'ſaya '],
  ['', 'akan ', 'akan coba ', 'mau ', 'tidak akan ', 'sudah ', 'akan terlebih dahulu ', 'first ', 'now ', 'go ahead and ', 'bakal ', 'akan  '],
  ['memeriksa', 'cek', 'membaca', 'memperbaiki', 'perbaikinya', 'menjelaskan', 'check', 'fix', 'know', 'be', 'set up', 'membantu', 'mulai', 'ceknya', 'checks', 'bikinin'],
  ['', '.', ' dulu.', ' file-nya dulu', ' test.js.', '?', ' sekarang?', ' x' + 'y'.repeat(70) + ' dulu', ' 🙂 dulu', '!', ' kodenya.\nSelesai.']
];
for (let i = 0; i < 3000; i++) intentHand.push(iParts.map(pick).join(''));
// Answers saying a file was created / written / saved (write-claim guard): hand-written, assembled from the guard's own
// parts (negations, "tidak ada … yang", "no … was", modals, joined verbs) with near-misses, and a fuzz of the pieces.
const writeClaimHand = [
  'Ringkasan telah dibuat dan diverifikasi.', 'File ringkasan.txt berhasil disimpan di folder ini.', 'Sudah saya tulis ke ringkasan.txt.',
  'Saya sudah membuat file index.html berisi game.', 'File created: notes.md', 'The file has been saved to C:\\data\\out.csv.', 'Config updated.',
  'File belum dibuat.', 'Tidak ada file yang dibuat atau diubah.', 'Belum ada file ringkasan.txt yang ditulis.', 'Saya tidak bisa menulis file karena izin ditolak.',
  'File tidak jadi dibuat.', 'File ringkasan.txt akan dibuat setelah kamu setuju.', 'Cara membuat file .env: buka editor lalu simpan.', 'No file was created.',
  'Nothing has been written yet.', "I couldn't save the file.", 'The file wasn\u2019t created.', 'It will be created when you run the script.',
  'File belum dibuat, tetapi data sudah disimpan di memori.', 'Tidak ada file yang dibuat, tapi saya menulis ringkasannya di bawah.', 'Data dibuat oleh tim riset.',
  'tidak ada ' + 'x'.repeat(40) + ' yang dibuat', 'tidak ada ' + 'x'.repeat(41) + ' yang dibuat', 'tidak ada a b c yang dibuat', 'tidak ada a b c d yang dibuat',
  'tidak ada a.b yang dibuat', 'tidak ada a!b yang dibuat', 'No a b c was saved', 'No a b c d was saved', 'no\u00a0file\u2028was\ufeffcreated', 'DIBUAT', 'ſaved', 'Kreated',
  'dibuatx', 'xdibuat', 'di buat', 'dibuat🙂', '🙂dibuat', 'tidak  dibuat', 'tidak\tdibuat', 'tidak\u3000dibuat', 'belum benar-benar dibuat', 'belum benar-benar sungguh-sungguh dibuat',
  'belum bisa sempat jadi dibuat', 'dibuat, ditulis, dan disimpan', 'tidak dibuat , diubah', 'tidak dibuat/diedit', 'tidak dibuat dan sudah saya simpan', 'tidak dibuat dan saya menulis',
  'not created or saved', 'not created nor saved', 'not created, but saved', "wasn't created", "wasn'tcreated", 'n\'t created', 'gagal  disimpan', 'unable  to save', 'unable to saved',
  'failed to be saved', 'to be  written', 'be written', 'sebelum disimpan', 'sebaiknya disimpan', 'yang ingin disimpan', 'mau dibuat', 'cara membuatnya', 'untuk menyimpannya', '', 'PZ_NO_TOOL'
];
const wParts = [
  ['', '', 'File ringkasan.txt ', 'Ringkasan ', 'Hasil. ', '🙂 ', 'x'.repeat(45) + ' ', 'Saya ', 'I '],
  ['', '', '', 'belum ', 'tidak ', 'Tidak ada file yang ', 'tidak ada file ringkasan.txt di sini yang ', 'tidak ada a b c d yang ', 'No file was ', 'nothing has been ',
    'None of the files were ', "wasn't ", 'wasn’t ', 'akan ', 'cara ', 'to be ', 'not yet ', 'belum benar-benar ', 'tidak bisa sempat jadi ', 'gagal ', 'bukan  ', 'sudah ', 'berhasil '],
  ['dibuat', 'ditulis', 'disimpan', 'diubah', 'dibuatnya', 'membuat', 'menuliskannya', 'menyimpannya', 'sudah saya tulis', 'telah kami simpankan', 'created', 'written',
    'saved', 'updated', 'dibuatx', 'xdibuat', 'buat', 'menulisx', 'DITULIS', 'mengeditnya', 'diperbarui'],
  ['', '', ' atau diubah', ' dan disimpan', ', ditulis', '/edited', ' or saved', ' dan saya menulis', ' tetapi disimpan', ' atau  belum diubah', ' maupun\u00a0diubah'],
  ['', '.', ' di C:\\x.', ', lalu diverifikasi.', '?', ' 🙂', '\nSelesai.']
];
for (let i = 0; i < 2500; i++) writeClaimHand.push(wParts.map(pick).join(''));
const writeFrags = ['belum', 'tidak', 'tak', 'gagal', 'bukan', 'jangan', 'not', 'never', 'cannot', 'unable to', 'failed to', "n't", 'n’t', 'ada', 'yang', 'file', 'ringkasan.txt',
  'no', 'nothing', 'none', 'was', 'were', 'has been', 'akan', 'bisa', 'perlu', 'jadi', 'be', 'been', 'yet', 'cara', 'untuk', ' ', '  ', '\n', '\u00a0', '\u2028', '.', ',', '/', '!',
  '?', 'atau', 'dan', 'or', 'and', 'di', 'buat', 'tulis', 'simpan', 'ubah', 'edit', 'nya', 'kan', 'mem', 'menulis', 'menyimpan', 'mengubah', 'sudah', 'telah', 'saya', 'kami',
  'created', 'wrote', 'written', 'saved', 'updated', 'edited', 'x', 'ſ', 'K', '🙂', 'DIBUAT', 'Tidak', 'benar-benar', 'x'.repeat(41)];
for (let i = 0; i < 2500; i++) {
  const n = 1 + Math.floor(rnd2() * 9);
  let s = '';
  for (let j = 0; j < n; j++) s += writeFrags[Math.floor(rnd2() * writeFrags.length)];
  writeClaimHand.push(s);
}
// Requests to write a file (turns the write-claim guard on).
const askWriteHand = [
  'buatkan game tebak angka 1-100 pakai HTML, CSS, dan JS terpisah di folder C:\\Users\\a\\tebak (index.html, gaya.css, game.js). pastikan benar benar jalan',
  'bikin website portofolio lengkap dengan animasi, galeri foto, dan formulir kontak yang rapi di folder D:\\web', 'Buat game ular. Taruh di folder C:\\game ya',
  'buat ringkasan singkat tentang penjualan tahun ini dan perbandingannya dengan tahun lalu dari folder D:\\data', 'create a landing page with a hero section, pricing table and footer in the folder D:\\site',
  'buat ' + 'x'.repeat(190) + ' di folder a', 'buat ' + 'x'.repeat(199) + ' di folder a', 'buat ' + 'x'.repeat(200) + ' di folder a', 'buat a. di folder b', 'jangan taruh di folder C:\\x', 'put it in the directory', 'buat puisi tentang folder',
  'Baca data.csv di folder ini, hitung rata-rata kolom nilai, lalu tulis hasilnya ke file ringkasan.txt dengan format: rata-rata = <angka>.',
  'buat file index.html berisi game snake', 'bikinin game tetris di snake.html', 'tolong simpan hasilnya sebagai hasil.csv', 'create a new file called notes.md',
  'save it to out.txt', 'buat ringkasan dari file data.csv', 'tulis ringkasannya saja di sini', 'simpan ke memori bahwa aku suka kopi', 'buat folder baru bernama proyek',
  'apa isi file a.txt?', 'saya mau membuat website', 'ubah file config.json', 'buat 3 file: a.txt, b.txt, c.txt', 'buat game\n\n[File: sketsa.png]\nisi',
  'buat ' + 'x'.repeat(39) + ' file', 'buat ' + 'x'.repeat(40) + ' file', 'buat x. file', 'buat x! file', 'buat x\nfile', 'buat padahal file', 'buat dari file', 'buat from file',
  'buat pada.txt', 'buat a.b', 'buat a.b1234', 'buat a.b12345', 'buat a.1b', 'buat .txt', 'buat filex', 'buat files', 'BUAT FILE', 'ſave file', 'tulisx file', 'xtulis file', '',
  // prohibitions and how-to questions are not requests; a later request in the same text still counts
  'Perbaiki bug di proyek ini: node test.js gagal. Cari penyebabnya di kode sumber lalu perbaiki (jangan ubah test.js) sampai node test.js menampilkan SEMUA TES PASS.',
  'Jangan ubah test.js, lalu tulis hasilnya ke file out.txt.', "don't edit main.js", 'don’t edit main.js', 'dont edit main.js', 'do not modify package.json',
  'Tolong jangan pernah ubah file config.json', 'jangan  pernah  lagi ubah file x.txt', 'jangan sampai kamu ubah file x.txt', 'jangan, ubah file x.txt', 'janganlah ubah x.txt',
  'cara buat file .env di Node?', 'gimana caranya bikin file .env', 'bagaimana kalau kamu buat file todo.md?', 'How do I create a file in Python?', 'how to save file',
  'how can you write a file', 'tidak usah simpan file log.txt', 'tidak\nusah simpan file log.txt', 'tak perlu edit file a.txt', 'dilarang ubah file a.txt', 'never update x.json',
  'can you create a file notes.md', 'secara buat file x', 'pejangan ubah file x', 'jangan ubah test.js jangan ubah b.js', 'jangan ubah test.js\ntulis file out.txt',
  // emoji count as one character in both engines (the gap before the file name is at most 40)
  'jangan tulis hasilnya ke memori, lalu tolong save 🙂 a.TXT', 'tulis ' + '🙂'.repeat(20) + ' file', 'tulis ' + '🙂'.repeat(40) + ' file',
  'tulis ' + 'x'.repeat(38) + '🙂 file', 'tulis ' + 'x'.repeat(39) + '🙂 file', 'jangan 🙂 ubah file x', '🙂jangan ubah file x',
  // drive paths count as a target, however long (v1.1.4 release run: "Simpan ke C:\...\riset\electron-versi.txt")
  'Simpan ke C:\\Data\\Proyek\\arsip-panjang\\piluzero-real-auto\\riset\\electron-versi.txt dua baris.', 'save to D:\\x', 'simpan ke c:\\', 'simpan ke C:',
  'simpan ke C:/x', 'simpan ke xC:\\a', 'simpan ke 1:\\a', 'buat ringkasan dari C:\\data\\a.csv', 'jangan ubah C:\\x\\main.js', 'tulis ' + 'x'.repeat(39) + ' C:\\a',
  'tulis ' + 'x'.repeat(40) + ' C:\\a', 'tulis x. C:\\a', 'ubah C:\\\\server\\share', 'buat folder C:\\proyek baru'
];
const aVerbs = ['tulis', 'tuliskan', 'buat', 'buatkan', 'bikin', 'simpan', 'catat', 'ubah', 'edit', 'ganti', 'tambahkan', 'write', 'create', 'save', 'update', 'export', 'membuat', 'Tulis', 'x'];
const aMid = ['', ' ', ' hasilnya ke ', ' ' + 'x'.repeat(38) + ' ', ' ' + 'x'.repeat(41) + ' ', ' ringkasan dari ', ' from ', ' pada ', ' x. ', '\n', ' 🙂 ', ' dari-dari ', ' padahal ', '\u00a0'];
const aTarget = ['file', 'files', 'berkas', 'ringkasan.txt', 'a.TXT', 'x.y', 'a.b1234', 'a.b12345', '.txt', 'filex', 'memori', 'index.html', 'C:\\x\\out.csv',
  'C:\\Data\\Proyek\\arsip-panjang\\piluzero-real-auto\\riset\\electron-versi', 'd:\\', 'C:', 'xC:\\a', 'C:/a'];
const aPre = ['', 'tolong ', 'lalu ', 'Bro, ', 'jangan ', 'jgn ', 'Jangan pernah ', 'jangan sampai kamu ', 'tanpa ', 'tidak usah ', 'gak  usah ', 'tak perlu ', 'dilarang ', "don't ",
  'don’t ', 'do not ', 'never ', 'not ', 'cara ', 'caranya ', 'gimana ', 'bagaimana kalau ', 'how to ', 'How do I ', 'how can we ', 'jangan, ', 'janganlah ', 'xjangan ', 'jangan\n', 'jangan lagi lagi lagi '];
for (let i = 0; i < 3000; i++) {
  const one = () => pick(aPre) + pick(aVerbs) + pick(aMid) + pick(aTarget);
  askWriteHand.push(one() + (i % 3 === 0 ? pick([', lalu ', ' dan ', '. ', '\n']) + one() : '') + pick(['', '.', '?', '\n\n[File: a.txt]\nbuat file']));
}
// Requests to run a command / script / the tests (the requested-command guard); reports and conditions are not.
const askRunHand = [
  'Work like this: first write a short plan, then create the files, then check your work: read the files back, run node --check game.js, and fix anything that is wrong.',
  'jalankan npm test', 'tolong jalankan node test.js sampai lulus', 'run the tests', 'Run `python main.py`', 'eksekusi `dir`', 'write unit tests and run them', 'jalanin tesnya',
  'run unit  tests', 'run the script', 'jalankan skripnya', 'execute this command: ls', 'run git status', 'run node', 'run nodes', 'run xnode', 'rerun node', 'run.node',
  'run the file main.py with python', 'run the file main. with python', 'run x.\npython', 'run x? python', 'run x! python', 'run ' + 'x'.repeat(39) + ' npm', 'run ' + 'x'.repeat(40) + ' npm',
  'saya sudah jalankan npm test tapi error', 'when I run npm test it fails', 'kalau kamu jalankan npm test apa hasilnya?', 'buat script untuk run test', 'If you try to run npm test',
  'jangan jalankan npm install', "don't run the tests", 'cara jalankan npm test?', 'how to run tests', 'how do I run node', 'I run npm test every day',
  'Kalau sudah, jalankan npm test', 'setelah itu jalankan npm test', 'setelah kamu jalankan npm test', 'Can you run npm test?', 'I want you to run the tests',
  'jalankan aplikasinya', 'run it in the browser', 'the player can run and jump', 'a test run', 'the tests run slowly', 'RUN NPM TEST', 'ſudah jalankan npm test', '',
  'jalankan 🙂 npm test', 'run ' + '🙂'.repeat(39) + ' npm', 'run ' + '🙂'.repeat(40) + ' npm', 'jalankan npm test\n\n[File: a.txt]\nrun npm', 'baca a.txt\n\n[File: a.txt]\nrun npm test'
];
const rVerbs = ['run', 'Run', 'execute', 'jalankan', 'jalanin', 'eksekusi', 'eksekusikan', 'running', 'menjalankan', 'rerun', 'x'];
const rMid = ['', ' ', ' the ', ' perintah ', ' ' + 'x'.repeat(38) + ' ', ' ' + 'x'.repeat(41) + ' ', ' x. ', ' a.b ', '\n', ' 🙂 ', ' `', ' '];
const rTarget = ['node --check game.js', 'npm test', 'tests', 'test', 'tes', 'tesnya', 'unit tests', 'unit\ntests', 'them', 'it', '`dir`', 'perintahnya', 'script', 'skripnya', 'nodes', 'python3 a.py', 'go build', 'aplikasinya'];
const rPre = ['', 'tolong ', 'lalu ', 'Bro, ', 'then ', 'saya ', 'saya sudah ', 'I ', 'we ', 'when you ', 'if you try to ', 'kalau kamu ', 'setelah ', 'untuk ', 'for ', 'already ', 'jangan ',
  "don't ", 'cara ', 'how to ', 'Can you ', 'xsaya ', 'saya\n', 'sudah sudah sudah sudah ', 'telah coba '];
for (let i = 0; i < 3000; i++) {
  const one = () => pick(rPre) + pick(rVerbs) + pick(rMid) + pick(rTarget);
  askRunHand.push(one() + (i % 3 === 0 ? pick([', lalu ', ' dan ', '. ', '\n']) + one() : '') + pick(['', '.', '?', '\n\n[File: a.txt]\nrun npm test']));
}
// Tool results and command calls for the failure tracking behind the claim guard.
const failResults = [
  { card: { tool: 'pc_run_command', output: { ok: false, exitCode: 1 } }, model: 'pz_cmd node test.js -> exit 1\n[stdout]\nTES GAGAL' },
  { card: { tool: 'pc_run_command', output: { ok: true, exitCode: 0 } }, model: 'pz_cmd node test.js -> exit 0\n[stdout]\nSEMUA TES PASS' },
  { card: { tool: 'pc_write_file', output: { ok: false, denied: true } }, model: 'pz_write C:\\a.txt -> DITOLAK pengguna' },
  { card: { output: { ok: false } }, model: '' }, { card: { tool: 'pc_x', output: { ok: false } }, model: '' }, { card: { tool: 7, output: { ok: false } }, model: '' },
  { card: { output: {} }, model: 'x' }, { card: { output: null }, model: 'x' }, { card: {}, model: 'x' }, {}, null, { card: { output: { ok: 0 } }, model: 'x' },
  { card: { output: { ok: 'false' } }, model: 'x' }, { card: { output: [] }, model: 'x' }, { card: { output: { ok: false } }, model: '🙂'.repeat(150) },
  { card: { output: { ok: false } }, model: 'x' + '🙂'.repeat(150) }, { card: { output: { ok: false } }, model: '\nbaris kedua' }, { card: { output: { ok: false } }, model: 'a\r\nb' }
];
const failCalls = [
  { kind: 'cmd', attrs: {}, body: '\n  node   test.js \n' }, { kind: 'cmd', attrs: { command: 'NPM  Test' }, body: '' }, { kind: 'cmd', attrs: {}, body: 'cd /d C:\\x && node test.js' },
  { kind: 'cmd', attrs: {}, body: 'type src\\diskon.js' }, { kind: 'cmd', attrs: {}, body: 'İstanbul\u00a0x' }, { kind: 'cmd', attrs: { command: 'x' }, body: '\n' },
  { kind: 'cmd', attrs: {}, body: 'ΣΑΣ  ΟΔΟΣ' }, { kind: 'cmd', attrs: {}, body: '' }, { kind: 'cmd', attrs: {}, body: 'NODE TEST.JS' }, { kind: 'cmd', attrs: {}, body: 'node' },
  { kind: 'edit', attrs: { path: 'src\\diskon.js' }, body: 'x' }, { kind: 'read', attrs: { path: 'a' }, body: '' }, { kind: 'remember', attrs: {}, body: 'catatan' }
];
const okCmd = (m) => ({ card: { tool: 'pc_run_command', output: { ok: true, exitCode: 0 } }, model: m });
const badCmd = (m) => ({ card: { tool: 'pc_run_command', output: { ok: false, exitCode: 1 } }, model: m });

const { T } = loadAgentTools({ platform: 'win32', user: 'nama', paths: { home: 'C:\\Users\\nama', desktop: 'C:\\Users\\nama\\OneDrive\\Desktop', documents: 'C:\\Users\\nama\\Documents', downloads: 'C:\\Users\\nama\\Downloads', workspace: 'C:\\Users\\nama\\Documents\\PILUZERO Workspace' }, drives: ['C:\\', 'D:\\'] });
const I = T.internals;

const cases = [];
const expect = [];
const add = (fn, args, value) => { cases.push({ fn, args }); expect.push(value); };

(async () => {
  await T.ready;
  for (const t of texts) {
    const calls = T.parseCalls(t);
    add('parseCalls', [t], calls);
    add('findTruncated', [t], T.findTruncated(t));
    add('stripTags', [t, false], T.stripTags(t, false));
    add('stripTags', [t, true], T.stripTags(t, true));
    add('parseTodo', [t], T.parseTodo(t));
    add('trimBody', [t], I.trimBody(t));
    add('computer', [t], I.COMPUTER_RE.test(I.typedText(t)));
    add('remember', [t], I.REMEMBER_RE.test(I.typedText(t)));
    add('rememberNote', [t], I.rememberNote(t));
    add('leak', [t], I.LEAK_RE.test(t));
    add('claim', [t], I.claimsSuccess(t));
    add('writeClaim', [t], I.claimsWrite(t));
    add('askWrite', [t], I.asksWrite(t));
    add('notWritten', [t], I.NOT_WRITTEN_RE.test(t));
    add('intent', [t], I.announcesIntent(t));
    add('tagOnly', [t], I.tagOnly(t));
    add('transient', [t], I.TRANSIENT_RE.test(t));
    add('decodeEntities', [t], I.decodeEntities(t));
    add('thinkBlocks', [t], parseThinkBlocks(t));
    for (const c of calls) add('parseEditBlocks', [c.body, c.attrs], T.parseEditBlocks(c.body, c.attrs));
    for (const c of calls) add('cmdKey', [c], I.cmdKey(c));
    add('parseEditBlocks', [t, null], T.parseEditBlocks(t, null));
  }
  // Escaped bodies: every kind x file type x body, and the bodies glued together.
  const escBodies = ['if (n &lt; 2) return;\nfor (let i = 0; i &lt;= n; i++) x();', "s.replace('&amp;', 'dan')", 's.replace(/</g, "&lt;")', 'a &amp;&amp; b', 'a && b &amp; c', 'a => b &gt; 1', '&lt;!DOCTYPE html>\n&lt;h1>Halo &amp; kawan&lt;/h1>', '<h1>Tom &amp; Jerry</h1>', 'Tom &amp; Jerry',
    'print(&quot;a&quot;)', 'print("&quot;")', "x = 'it\\'s &lt;' + y", "// don't\nif (a &lt; b) c = 'd';", '<<<<<<< SEARCH\na &lt; b\n=======\na &lt;= b\n>>>>>>> REPLACE', '<<<<<<< SEARCH\na &lt; b\n=======\na < b\n>>>>>>> REPLACE', '&lt;&lt;&lt;&lt;&lt;&lt;&lt; SEARCH\na\n=======\nb\n&gt;&gt;&gt;&gt;&gt;&gt;&gt; REPLACE',
    '{"t":"a &lt; b"}', '&amp;lt;', 'cd x &amp;&amp; node y.js > o.txt', '\r\n&lt;svg xmlns="x"/>', '&#39;a&#39;', '& "C:\\x.exe" &amp;', '', 'a\r\n=====\r\n&lt;', '`${a &lt; b}`', '"a\n&lt;"'];
  const escPaths = ['a.js', 'A.JSX', 'b.tsx', 'c.mjs', 'd.py', 'e.html', 'F.HTM', 'g.svg', 'h.json', 'i.md', 'j.txt', 'k', '', null, 'l.ps1', 'm.vue', 'n.css', 'o.js.txt', 'p.js\n'];
  for (const kind of ['write', 'edit', 'cmd', 'read', 'todo', 'studio']) for (const p of escPaths) for (const b of escBodies) add('plainBody', [kind, p, b], I.plainBody(kind, p, b));
  for (const x of escBodies) for (const y of escBodies) add('plainBody', ['write', 'a.js', x + '\n' + y], I.plainBody('write', 'a.js', x + '\n' + y));
  for (const b of escBodies) { const t = `<pz_write path="a.js">${b}</pz_write><pz_cmd>${b}</pz_cmd><pz_edit path='b.html'>${b}</pz_edit>`; add('parseCalls', [t], T.parseCalls(t)); }
  for (const t of rememberHand) { add('remember', [t], I.REMEMBER_RE.test(I.typedText(t))); add('rememberNote', [t], I.rememberNote(t)); }
  for (const t of ['ingat ' + 'a'.repeat(594), 'ingat ' + 'a'.repeat(595), 'ingat ' + '🙂'.repeat(297), 'ingat ' + '🙂'.repeat(298), 'kamu ingat namaku?', ' ingat:\u00a0 aku\n\n suka\u2028kopi ', 'ingat ya\n\n[File: a.txt]\nrahasia', null]) add('rememberNote', [t], I.rememberNote(t));
  for (const t of leakHand) add('leak', [t], I.LEAK_RE.test(t));
  for (const t of claimHand) add('claim', [t], I.claimsSuccess(t));
  for (const t of intentHand) add('intent', [t], I.announcesIntent(t));
  for (const t of intentHand.concat(intentAny)) add('intent', [t, true], I.announcesIntent(t, true));
  for (const t of writeClaimHand) add('writeClaim', [t], I.claimsWrite(t));
  for (const t of writeClaimHand.concat(claimHand, ['File belum dibuat: kosong.', 'Tidak ada file yang dibuat karena x', "I couldn't create the file", 'Belum.\nDibuat', 'gagal menulis'])) add('notWritten', [t], I.NOT_WRITTEN_RE.test(t));
  for (const t of askWriteHand) add('askWrite', [t], I.asksWrite(t));
  for (const t of askRunHand) add('askRun', [t], I.asksRun(t));
  const tagHand = ['</final>', '<final></final>', '  </final>\n', '</FINAL>', '< /final >', '</final >', '<final/>', '</final>x', 'x</final>', '</finale>',
    '</div>', '', '<answer>', '</answer></final>\n\n', '<think></think>', '\u00a0</final>\u3000', '</ final>', '<\n/final>', '</final>\n.', '<final>ok</final>',
    '</response>', '<RESULT/>', '</solution>\n</solution>', '<reasoning >', '</thinking\t>', '</commentary>\ufeff', '</final>\u2028', '<analysis', 'final>'];
  for (const t of tagHand) add('tagOnly', [t], I.tagOnly(t));
  for (const r of failResults) add('failedLine', [r], I.failedLine(r));
  for (const c of failCalls) add('cmdKey', [c], I.cmdKey(c));
  // Failure tracking over random runs: commands failing / succeeding again, other tools failing, in any order.
  for (let q = 0; q < 400; q++) {
    let prev = [];
    const rounds = 1 + Math.floor(rnd2() * 6);
    for (let k = 0; k < rounds; k++) {
      const n = 1 + Math.floor(rnd2() * 4);
      const round = [];
      for (let j = 0; j < n; j++) {
        const c = failCalls[Math.floor(rnd2() * failCalls.length)];
        const pick = rnd2();
        const r = c.kind === 'cmd' ? (pick < 0.5 ? badCmd('pz_cmd ' + I.cmdKey(c) + ' -> exit 1') : okCmd('pz_cmd ' + I.cmdKey(c) + ' -> exit 0')) : failResults[Math.floor(pick * failResults.length)];
        round.push([c, r]);
      }
      const res = I.trackFailures(prev, round);
      add('trackFailures', [prev, round], res);
      prev = res.cmd;
    }
  }
  // File work behind the write-claim guard: a command that ran, a write / edit that worked; and writes / commands the user denied.
  const workCalls = failCalls.concat([{ kind: 'write', attrs: { path: 'a.txt' }, body: 'x' }, { kind: 'proc', attrs: {}, body: '' }, { kind: 'launch', attrs: { target: 'a.txt' }, body: '' },
    { kind: 'trash', attrs: { path: 'a.txt' }, body: '' }, { kind: 'ls', attrs: { path: '.' }, body: '' }, { kind: 'studio', attrs: { action: 'delegate' }, body: 'x' }, { kind: 'studio', attrs: { action: 'mission' }, body: 'x' }]);
  const workResults = failResults.concat([{ card: { tool: 'pc_write_file', output: { ok: true, bytes: 3 } }, model: 'pz_write a.txt -> OK, 3 byte ditulis' },
    { card: { output: { ok: false, denied: 1 } }, model: 'x' }, { card: { output: { ok: false, denied: 'true' } }, model: 'x' }, { card: { output: { ok: true, denied: true } }, model: 'x' },
    { card: { output: [1] }, model: 'x' }, { card: 'x', model: 'x' }, { card: { output: { ok: false, denied: true } }, model: '' },
    ...[{ changed: 2 }, { changed: 0, commands: 1 }, { changed: 0, commands: 0 }, { changed: true }, { changed: '3' }, { commands: -1 }, { changed: null, commands: 2.5 }].map((o) => ({ card: { tool: 'studio_action', output: { ok: true, ...o } }, model: 'pz_studio delegate -> ok' }))]);
  for (let q = 0; q < 1500; q++) {
    const n = 1 + Math.floor(rnd2() * 4);
    const round = [];
    for (let j = 0; j < n; j++) round.push([workCalls[Math.floor(rnd2() * workCalls.length)], workResults[Math.floor(rnd2() * workResults.length)]]);
    add('fileWork', [round], I.fileWork(round));
    add('writeDenied', [round], I.writeDenied(round));
    add('memorySettled', [round], I.memorySettled(round));
    add('ranCommand', [round], I.ranCommand(round));
  }
  add('fileWork', [[]], I.fileWork([]));
  add('writeDenied', [[]], I.writeDenied([]));
  add('memorySettled', [[]], I.memorySettled([]));
  add('ranCommand', [[]], I.ranCommand([]));
  // Guard messages sent to the model: the same text in both engines.
  const nudgeLines = ['pz_cmd node test.js -> exit 1', 'pz_edit src\diskon.js -> GAGAL: teks SEARCH tidak ditemukan'];
  add('constants', [nudgeLines], { NUDGE_MARK: I.NUDGE_MARK, RESULT_MARK: I.RESULT_MARK, NO_TOOL: I.NO_TOOL, LEAK_NUDGE: I.LEAK_NUDGE, LEAK_SHOWN: I.LEAK_SHOWN, CLAIM_NUDGE: I.claimNudge(nudgeLines), EMPTY_NUDGE: I.EMPTY_NUDGE, REASONING_ONLY: I.REASONING_ONLY, INTENT_NUDGE: I.INTENT_NUDGE, INTENT_MAX: I.INTENT_MAX, WRITE_NUDGE: I.WRITE_NUDGE, WRITE_WARN: I.WRITE_WARN, RUN_NUDGE: I.RUN_NUDGE, AGAIN: [I.WRITE_MAX, I.WRITE_AGAIN, I.RUN_MAX, I.RUN_AGAIN], RUN_WARN: I.RUN_WARN, MEM_WARN: I.MEM_WARN, MEM_SAVED: I.MEM_SAVED });
  for (const v of ['1', 'true', 'TRUE', 'ya', 'Yes', 'yes ', ' yes', 'no', '', 'yeſ', 'truе']) add('isTrue', [v], I.isTrue(v));

  // Context compaction on long runs.
  for (let k = 0; k < 6; k++) {
    const msgs = [{ role: 'system', content: 'sys' }];
    for (let i = 0; i < 8 + k * 3; i++) {
      msgs.push({ role: 'assistant', content: 'a'.repeat(300 * k) });
      msgs.push({ role: 'user', content: I.RESULT_MARK + '\n' + '🙂x'.repeat(4000 + k * 2500) });
    }
    msgs.push({ role: 'user', content: [{ type: 'text', text: 'gambar' }, { type: 'image_url', image_url: { url: 'data:x' } }] });
    const before = JSON.parse(JSON.stringify(msgs));
    const saved = T.compactContext(msgs);
    add('compactContext', [before], { saved, msgs });
  }

  // System prompt: permissions x mode x memory (the info above).
  const permsList = [{ fileSystem: true, externalBrowser: true, deviceControl: true }, { fileSystem: false, externalBrowser: true, deviceControl: true }, { fileSystem: true, externalBrowser: false, deviceControl: false }, { fileSystem: false, externalBrowser: false, deviceControl: false }];
  const memories = ['', '# Memori\n\n- 2026-01-01 · suka kopi\n- 2026-01-02 · pakai Windows\nbukan catatan', Array.from({ length: 60 }, (_, i) => '- catatan ' + i).join('\n')];
  // systemBlock reads the globals of its own context (permissions, mode, app info): one context per info.
  const infoFull = { platform: 'win32', user: 'nama', paths: { home: 'C:\\Users\\nama', desktop: 'C:\\Users\\nama\\Desktop', downloads: 'C:\\D', workspace: 'C:\\W' }, drives: ['C:\\'] };
  for (const info of [infoFull, null, { platform: 'linux', paths: {}, drives: [] }]) {
    const L = loadAgentTools(info);
    await L.T.ready;
    for (const p of permsList) {
      for (const m of ['auto', 'ask', 'turbo', 'aneh']) {
        for (const mem of memories) {
          L.ctx.getSystemPermissions = () => p;
          L.ctx.state.execMode = m;
          add('systemBlock', [mem, { enabled: true, perms: p, info, mode: m }], L.T.systemBlock(mem));
        }
      }
    }
    L.ctx.state.tools.desktopAgent = false;
    add('systemBlock', ['', { enabled: false, perms: permsList[0], info, mode: 'auto' }], L.T.systemBlock(''));
  }

  const r = spawnSync(python, [path.join(root, 'core', 'tests', 'parity_dump.py')], { input: JSON.stringify(cases), maxBuffer: 512 * 1024 * 1024 });
  if (r.status !== 0) { console.error(String(r.stderr)); process.exit(2); }
  const got = JSON.parse(String(r.stdout));
  const canon = (v) => JSON.stringify(v, (k, x) => (x && typeof x === 'object' && !Array.isArray(x) ? Object.keys(x).sort().reduce((o, kk) => { o[kk] = x[kk]; return o; }, {}) : x));
  let bad = 0;
  const byFn = {};
  cases.forEach((c, i) => {
    byFn[c.fn] = byFn[c.fn] || { n: 0, bad: 0 };
    byFn[c.fn].n++;
    const g = got[i];
    const same = g && g.ok && canon(g.value) === canon(expect[i] === undefined ? null : expect[i]);
    if (!same) {
      bad++;
      byFn[c.fn].bad++;
      if (bad <= 12) console.log(`BEDA ${c.fn} ${JSON.stringify(c.args).slice(0, 200)}\n  js: ${canon(expect[i]).slice(0, 300)}\n  py: ${g && g.ok ? canon(g.value).slice(0, 300) : g && g.error}`);
    }
  });
  for (const [fn, s] of Object.entries(byFn)) console.log(`${s.bad ? 'FAIL' : 'PASS'}  ${fn.padEnd(16)} ${s.n - s.bad}/${s.n} identik`);
  console.log(bad ? `HASIL: ${bad} kasus berbeda dari ${cases.length}` : `HASIL: ${cases.length} kasus — Python identik dengan JavaScript`);
  process.exit(bad ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
