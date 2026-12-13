/**
 * The last look at a chat reply before it counts as finished, the same for the Python and the JavaScript engine:
 *
 *   1. A page the agent wrote or put in its answer is really run. If it fails or stays empty, the model gets the real
 *      errors and repairs it (at most twice), instead of the user finding a white panel.
 *   2. "Catat di papan tugasku", "jadwalkan …", "aktifkan pet", "ganti judul percakapan" …: when the model only said it was
 *      done, it is asked to really do it (everything that is missing, in one question), and again as long as it gets
 *      further. What needs no model the app does itself: a page whose address the user wrote is opened and its real
 *      content handed to the model. Still not done: the answer says so.
 */
(function () {
  'use strict';
  const T = window.pzAgentTools;
  const D = window.piluzeroDesktop;
  if (!T || !D || !window.pzArtifacts) return;
  const NOT_ASKED = 'PZ_TIDAK_DIMINTA'; // not the engine's PZ_NO_TOOL: the engine removes that one from its answer
  const MAX_FIXES = 2;
  const MAX_ASKS = 3;
  const worked = (c) => c.tool === 'studio_action' && !!c.output && c.output.ok !== false;
  const actionOf = (c) => (c.input && c.input.action) || '';
  const join = (a, b) => (a && b ? a + '\n\n' + b : a || b || '');
  const stopped = () => typeof streamCancelFlag !== 'undefined' && !!streamCancelFlag;

  // ---------------------------------------------------------------- requests that only a studio action can fulfil
  // Words that make it a request about something else than this application (a page, a program, a document).
  const NOT_THE_APP = String.raw`^(?![\s\S]*\b(web|website|situs|halaman|html|css|game|kode|code|file|landing|komponen|component|slide|dokumen|presentasi|windows|fungsi|function|script|skrip|bot|android|proyek|project|python|javascript|cerita|puisi|naskah|drama|dialog|artikel|esai|lirik)\b)[\s\S]*`;
  const SWITCH = String.raw`\b(ganti|gantikan|gantiin|ubah|ubahin|aktifkan|aktifin|nyalakan|nyalain|matikan|matiin|nonaktifkan|set|change|switch|turn (?:on|off))\b`;
  const about = (rest) => new RegExp(NOT_THE_APP + rest, 'i');
  // In the patterns a dot ends the sentence only when a space follows: "harga.pdf" is one word.
  // Every action of pz_studio that does something for the user has its entry here: tests/ui/contract.test.js fails when an
  // action has no sentence that is recognised (v1.3.0 added 40 actions and forgot this table).
  const ASKS = [
    { what: 'papan tugas', need: /^task_/, how: '<pz_studio action="task_add">satu tugas per baris</pz_studio> (atau task_done / task_delete)',
      re: /\b(catat|catatkan|catetin|tambah|tambahkan|tambahin|masukkan|masukin|simpan|tulis|buat|buatkan|hapus|tandai|centang|selesaikan|add|put|mark|remove)\b(?:[^\n.!?]|\.(?=\S)){0,60}?\b((papan|daftar|list)\s+(tugas|task)|tugas(ku|\s+saya)|to-?do(\s*list)?|tasks?\s+(board|list))|\b(lihat|liat|tampilkan|cek|sebutkan|apa\s+(?:saja|aja)|show|list)\b(?:[^\n.!?]|\.(?=\S)){0,30}?\b(papan\s+tugas|tugasku)/i },
    { what: 'jadwal', need: /^cron_/, how: '<pz_studio action="cron_add" name="..." expr="menit jam tanggal bulan hari">perintah untuk AI</pz_studio>',
      re: /\b(jadwalkan|jadwalin|buat(kan)?\s+(jadwal\s+otomatis|cron)|pasang\s+(jadwal|cron)|schedule\s+(a|an|it|this|the)\b|hapus\s+(jadwal|cron))|\b(matikan|matiin|nyalakan|nyalain|aktifkan|nonaktifkan|hentikan|jalankan|lihat|liat|tampilkan|cek|apa\s+(?:saja|aja)|show|list)\b(?:[^\n.!?]|\.(?=\S)){0,20}?\b(jadwalku|jadwal(?:ku|mu|nya)?\s+(?:otomatis|cron|ai)|cron)\b/i },
    { what: 'sub-agen', need: /^delegate$/, how: '<pz_studio action="delegate">satu sub-tugas per baris</pz_studio>',
      re: /\b(bagi|pakai|gunakan|jalankan|kerahkan|serahkan|delegasikan|suruh|use|run|delegate)\b(?:[^\n.!?]|\.(?=\S)){0,40}?\bsub-?\s?(agen|agent)s?\b/i },
    // "Browser bawaan tidak mengembalikan isi halaman" was once the whole answer, without the browser ever being opened.
    { what: 'browser bawaan', need: /^browser_/, also: /^(pc_launch|web_fetch)$/, how: '<pz_studio action="browser_open" url="https://..."/> lalu browser_type / browser_click',
      re: /\b(buka|bukakan|bukain|kunjungi|open|visit|go to)\b[^\n]{0,80}?(https?:\/\/|\bbrowser\s+bawaan\b|\bbuilt-?in\s+browser\b)/i },
    // The page was opened and its form described, and then the model gave up (">tagger?", "belum dikembalikan oleh browser").
    // Filling in is not sending: with best-fast, one column was filled and "Menentukan kota Takengon." was the answer.
    { what: 'formulir di halaman itu', need: /^browser_(type|click)$/, how: '<pz_studio action="browser_type" ref="nomor kolom">teks</pz_studio> untuk setiap kolom dan <pz_studio action="browser_click" ref="nomor tombol"/> untuk mengirimnya (nomornya dari <pz_studio action="browser_read"/>), lalu jawab dari halaman hasilnya',
      done: (cards) => cards.some((c) => worked(c) && (actionOf(c) === 'browser_click' || (actionOf(c) === 'browser_type' && c.input.enter))),
      half: (cards) => cards.some((c) => worked(c) && actionOf(c) === 'browser_type'),
      re: /(?=[\s\S]*(?:https?:\/\/|\bbrowser\b|\bhalaman\b|\bsitus\b|\bwebsite\b))(?=[\s\S]*\b(?:isi|isikan|lewat|pakai|lengkapi|fill|using)\b(?:[^\n.!?]|\.(?=\S)){0,40}\b(?:formulir(?:nya)?|form(?:nya)?)\b)/i },
    { what: 'setelan aplikasi', need: /^(settings|model_use|pet|app)$/, how: '<pz_studio action="settings"/> untuk melihat nama setelannya, lalu <pz_studio action="settings" name="..." value="..."/>',
      re: about(SWITCH + String.raw`(?:[^\n.!?]|\.(?=\S)){0,30}\b(tema(?:nya|ku)?|theme|mode\s+(?:gelap|terang|malam|siang|fokus)|dark\s+mode|light\s+mode|temperature(?:nya)?|persona(?:nya|mu)?|efek\s+suara(?:nya)?|bahasa\s+(?:aplikasi(?:nya)?|ui|tampilan(?:nya)?))\b`) },
    // Seen with best-fast, 1 run in 7: "aktifkan pet-nya, ganti judul percakapan ini" was answered without a single action.
    { what: 'pet', need: /^pet$/, how: '<pz_studio action="pet" state="on" form="..."/> (state="off" untuk mematikan)',
      re: about(String.raw`(?:${SWITCH}|\b(tampilkan|tampilin|munculkan|munculin|keluarkan|panggil|sembunyikan|hilangkan|show|hide|enable|disable)\b)(?:[^\n.!?]|\.(?=\S)){0,30}\bpet(?:ku|mu|nya)?\b(?!\s*(?:shop|store|food|care))`) },
    { what: 'judul percakapan', need: /^chat_rename$/, how: '<pz_studio action="chat_rename" title="..."/>',
      re: about(String.raw`\b(ganti|gantiin|ubah|ubahin|beri|kasih|kasi|namai|rename|change|set)\b(?:[^\n.!?]|\.(?=\S)){0,30}(?:\b(judul|nama|title|name)(?:nya)?\s+(?:of\s+)?(?:this\s+|the\s+)?(percakapan|obrolan|chat|sesi|conversation|session)\b|\b(?:this|the)\s+(?:chat|conversation|session)\b)`) },
    { what: 'ganti model', need: /^model_use$/, how: '<pz_studio action="model_use">id model</pz_studio> (model_list dengan kata kunci untuk mencari id-nya)',
      re: about(String.raw`\b(ganti|gantiin|pindah|ubah|ubahin|switch|change)\b(?:[^\n.!?]|\.(?=\S)){0,20}\bmodel(?:nya|mu)?(?:\s+ai)?\s+(?:ke|jadi|menjadi|to)\b`) },
    { what: 'melihat layar', need: /^look$/, how: '<pz_studio action="look" target="screen">pertanyaan</pz_studio> (target="app" untuk jendela PILUSZERO)',
      re: about(String.raw`\b(lihat|lihatin|liat|liatin|cek|periksa|baca|amati|look\s+at|see|check|read)\b(?:[^\n.!?]|\.(?=\S)){0,25}\b(layar(?:ku|nya)?|(?:my|the)\s+screen)\b(?!\s*(?:hp|ponsel|laptop|tv|kaca))`) },
    { what: 'melihat gambar itu', need: /^look$/, how: '<pz_studio action="look" path="C:\\...\\gambar.png">pertanyaan</pz_studio>',
      re: /\b(lihat|liat|baca|jelaskan|deskripsikan|tulisan|look\s+at|read|describe)\b[^\n]{0,80}?\b[a-z]:[\\/][^\n"<>|?*]*\.(?:png|jpe?g|webp|gif|bmp)\b/i },
    { what: 'jendela aplikasi', need: /^app$/, how: '<pz_studio action="app" do="hide"/>',
      re: about(String.raw`\b(sembunyikan|sembunyiin|umpetin|minimize|hide)\b(?:[^\n.!?]|\.(?=\S)){0,20}\b(aplikasi(?:nya|mu)?|jendela(?:nya|mu)?|app|window|piluszero)\b`) },
    { what: 'clipboard', need: /^copy$/, how: '<pz_studio action="copy">teksnya</pz_studio>',
      re: /\b(salin|salinkan|copy|copas|taruh|put)\b[^\n]{0,80}\bclipboard\b/i },
    { what: 'Knowledge Vault', need: /^vault_/, how: '<pz_studio action="vault_add" path="..."/> atau <pz_studio action="vault_search">pertanyaan</pz_studio>',
      re: /\b(masukkan|masukin|tambah|tambahkan|simpan|cari|carikan|indeks|hapus|lihat|tampilkan|add|search|delete|remove|show)\b(?:[^\n.!?]|\.(?=\S)){0,60}?\bvault\b/i },
    { what: 'percakapan', need: /^chat_(new|open|pin|delete|export)$/, also: /^pc_write_file$/, how: '<pz_studio action="chat_open">judul</pz_studio> (atau chat_new, chat_pin, chat_delete, chat_export path="...")',
      re: about(String.raw`(?:\b(?:buka|hapus|hapusin|sematkan|sematin|pin|ekspor|export|simpan|open|delete|remove|save)\b(?:[^\n.!?]|\.(?=\S)){0,25}\b(?:percakapan|obrolan|sesi|chat|conversation)\b(?!\s*(?:wa|whatsapp|telegram|line|ig|instagram|grup|group)\b)|\b(?:buat|mulai|buka|start|open)\b(?:[^\n.!?]|\.(?=\S)){0,15}\b(?:(?:percakapan|obrolan|sesi|chat)\s+baru|(?:a\s+)?new\s+(?:chat|conversation))\b)`) },
    { what: 'skill', need: /^skill_/, how: '<pz_studio action="skill_save" name="...">aturannya</pz_studio> (atau skill_on, skill_off, skill_delete)',
      re: about(String.raw`\b(simpan|buat|buatkan|buatin|tambahkan|hapus|aktifkan|nyalakan|matikan|nonaktifkan|save|create|add|delete|enable|disable)\b(?:[^\n.!?]|\.(?=\S)){0,30}\bskill\b`) },
    { what: 'agen', need: /^(agent_(add|use|delete)|delegate)$/, how: '<pz_studio action="agent_add" name="..." role="...">instruksi</pz_studio> (atau agent_use, agent_delete)',
      re: about(String.raw`\b(buat|buatkan|buatin|tambah|tambahkan|hapus|pakai|gunakan|aktifkan|ganti|create|add|delete|use)\b(?:[^\n.!?]|\.(?=\S)){0,25}\b(?:agen\s+(?:spesialis|khusus|baru|bernama)|(?:specialist|custom|new)\s+agent)\b`) },
    { what: 'daftar memori', need: /^memory_/, also: /^agent_memory$/, how: '<pz_studio action="memory_list"/> lalu <pz_studio action="memory_delete">nomor atau teks</pz_studio>',
      re: about(String.raw`\b(hapus|hapusin|lupakan|buang|delete|forget|remove|lihat|tampilkan|apa\s+(?:saja|aja))\b(?:[^\n.!?]|\.(?=\S)){0,40}\b(memori(?:mu|ku|nya)?|memory|ingatan(?:mu|ku|nya)?)\b(?!\s*(?:cache|ram|hp|laptop|komputer|internal|usage))`) },
    { what: 'Prompt Library', need: /^prompt_/, how: '<pz_studio action="prompt_save" name="...">isi prompt</pz_studio>',
      re: /\b(simpan|tambah|tambahkan|masukkan|masukin|save|add|lihat|tampilkan|show)\b[^\n]{0,80}\b(prompt\s+library|perpustakaan\s+prompt)\b/i },
    { what: 'menyimpan artifact', need: /^artifact_save$/, also: /^pc_write_file$/, how: '<pz_studio action="artifact_save" path="..."/>',
      re: /\b(simpan|ekspor|export|save)\b(?:[^\n.!?]|\.(?=\S)){0,30}\bartifact(?:nya)?\b/i },
    { what: 'perbandingan jawaban model', need: /^compare$/, how: '<pz_studio action="compare" models="a, b">prompt</pz_studio>',
      re: /\b(bandingkan|bandingin|compare)\b(?:[^\n.!?]|\.(?=\S)){0,20}\b(jawaban|answers?)\b[^\n]{0,60}\b(models?|best-)/i },
    { what: 'Eval Bench', need: /^eval_(add|run)$/, how: '<pz_studio action="eval_run"/> atau <pz_studio action="eval_add" name="..." expect="...">prompt</pz_studio>',
      re: /\b(jalankan|tambah|tambahkan|run|add)\b(?:[^\n.!?]|\.(?=\S)){0,30}\beval\s*(?:bench|suite)?\b/i },
    { what: 'misi', need: /^mission$/, how: '<pz_studio action="mission">tujuan</pz_studio>',
      re: /\b(jalankan|jalanin|mulai|run|start)\b[^\n.!?:]{0,25}\b(misi|mission)\b(?:\s+orchestrator)?\s*[:,]|\b(?:pakai|gunakan|lewat|use)\b(?:[^\n.!?]|\.(?=\S)){0,15}\bmission\s+orchestrator\b/i },
    { what: 'membacakan dengan suara', need: /^say$/, how: '<pz_studio action="say">teksnya</pz_studio>',
      re: about(String.raw`\b(?:bacakan|bacain|read\s+(?:it\s+|this\s+)?(?:aloud|out\s+loud))\b`) },
    { what: 'notifikasi', need: /^notify$/, how: '<pz_studio action="notify" title="...">teksnya</pz_studio>',
      re: about(String.raw`\b(kirim|kirimkan|kirimin|munculkan|send|show)\b(?:[^\n.!?]|\.(?=\S)){0,20}\b(notifikasi|notification)\b`) },
    { what: 'membuka panel', need: /^(open|artifact|browser_open|mission|pet)$/, how: '<pz_studio action="open" panel="..."/>',
      re: about(String.raw`\b(buka|bukain|bukakan|tampilkan|tampilin|munculkan|open|show)\b(?:[^\n.!?]|\.(?=\S)){0,20}\b(panel|agent\s+hub|params|eval\s+bench|dev\s+toolkit|orchestrator|voice\s+studio|whiteboard|providers?)\b`) }
  ];
  // The work belongs to a later moment, not to this reply.
  const LATER = /\b(jadwalkan|jadwalin|buat(kan)?\s+(jadwal\s+otomatis|cron)|pasang\s+(jadwal|cron)|schedule\s+(a|an|it|this|the))\b/i;
  const HOW_TO = /\b(cara|caranya|bagaimana|gimana|apa itu|how (to|do|can)|jangan|don'?t)\b/i;
  /** Everything the user asked of the studio for which no action ran. */
  function missingActions(text, cards) {
    const first = String(text || '').split('\n\n[File: ')[0];
    if (HOW_TO.test(first)) return [];
    if (cards.some((c) => c.tool === 'pc_run_command' || (c.output && c.output.denied))) return []; // e.g. schtasks, or the user said no
    // Reading a setting is not changing it: only a card that shows the new value counts.
    const did = cards.filter((c) => worked(c) && !(actionOf(c) === 'settings' && c.output.sekarang === undefined)).map(actionOf);
    const open = ASKS.filter((a) => a.re.test(first) && !(a.done ? a.done(cards) : did.some((x) => a.need.test(x))) && !(a.also && cards.some((c) => a.also.test(c.tool))));
    // "Jadwalkan tiap jam 6: ganti tema jadi gelap": the rest of the sentence is the work of the schedule, not of this reply.
    return LATER.test(first) ? open.filter((a) => a.what === 'jadwal') : open;
  }
  const names = (l) => l.map((m) => m.what).join(' dan ');

  // ---------------------------------------------------------------- pages
  /** @returns {Promise<null | {title, problem, report, path}>} */
  async function checkPages(content, asst, last) {
    const P = window.pzArtifacts;
    // A repair that changed no file leaves nothing "pending": the page that failed is run again all the same, unless the
    // agent did that itself and it passed.
    const passed = () => asst.tools.slice(last.at).some((c) => c.tool === 'studio_action' && c.input && c.input.action === 'artifact' && c.output && c.output.ok);
    const path = P.pendingPage() || (last && last.path && !passed() ? last.path : '');
    if (path) {
      const src = await D.readFile(path).catch(() => '');
      if (!src || /<script[^>]+src=["']\/?src\/[^"']+\.[jt]sx?["']/i.test(src)) return null; // a project that needs its own build (Vite)
      const r = await T.execCall({ kind: 'studio', attrs: { action: 'artifact', path }, body: '' }, {});
      asst.tools.push(r.card);
      try { renderChat(); } catch (_) {}
      if (r.card.output.ok) return null;
      return { title: r.card.output.artifact || path, path, at: asst.tools.length, problem: r.card.output.error || r.card.output.hasil, report: r.model };
    }
    const arts = window.pzArtifactParse.artifactsFrom(content, '').filter((a) => a.lang !== 'markdown');
    for (const a of arts.slice(-3)) {
      const r = await P.probe(a);
      const saw = { blank: 'halaman berjalan tetapi tidak menampilkan apa pun', stuck: 'halaman tidak menjawab (mungkin loop tanpa henti)', failed: 'kode gagal dikompilasi' }[r.phase];
      if (r.phase === 'shown' && !r.errors.length) continue;
      const list = r.errors.slice(0, 8);
      return { title: a.title, problem: list[0] || saw, report: [saw, ...list].filter(Boolean).join('\n').slice(0, 5000) };
    }
    return null;
  }

  // A plain user message (no marker): the checks of the engine look at the newest user message, and the report is put
  // where they do not look ("[File: …]" is an attachment to them).
  const askFix = (b) => (b.path
    ? `Aku mengujinya di panel Artifact dan ternyata belum beres. Cari penyebabnya, perbaiki dengan pz_edit, uji ulang lewat pz_studio action="artifact", lalu sampaikan jawaban akhirnya.${/belum ada di folder halaman/.test(b.report) ? ' File yang disebut belum ada harus kamu tulis dulu secara lengkap dengan pz_write, satu tag untuk tiap file.' : ''}\n\n[File: laporan-uji.txt]\nHalaman: ${b.path}\n${b.report}`
    : `Aku mengujinya di panel Artifact dan ternyata belum beres. Cari penyebabnya, lalu kirim ulang jawaban akhirmu secara utuh dengan satu blok kode lengkap yang sudah benar.\n\n[File: laporan-uji.txt]\nArtifact: ${b.title}\n${b.report}`);
  const askAction = (l, cards) => `Sepertinya bagian ${names(l)} belum benar-benar dikerjakan: ${l.some((m) => m.half && m.half(cards)) ? 'kolomnya sudah diisi, tetapi formulirnya belum dikirim dan hasilnya belum dibaca' : 'belum ada pz_studio untuk itu'}. Kerjakan sekarang dengan ${l.map((m) => m.how).join(' dan ')}, lalu sampaikan jawaban akhirnya. Jika aku memang tidak meminta itu, balas persis: ${NOT_ASKED}`;

  function honestNote(left, cards) {
    const tries = left.map((m) => cards.filter((c) => c.tool === 'studio_action' && c.output && c.output.ok === false && m.need.test(actionOf(c))).pop()).filter(Boolean);
    const half = left.length === 1 && left[0].half && left[0].half(cards);
    const why = tries.length ? `${names(left)} sudah dicoba tetapi gagal: ${String(tries[0].output.error || 'tidak diketahui').slice(0, 200)}`
      : half ? `${names(left)} sudah diisi tetapi belum dikirim, jadi jawaban di atas bukan dari halaman hasilnya`
      : `tidak ada aksi ${names(left)} yang benar-benar dijalankan${left.every((m) => /^melihat/.test(m.what)) ? ', jadi jawaban di atas bukan dari yang benar-benar dilihat' : `, jadi ${names(left)} di studio tidak berubah`}`;
    return `_Catatan PILUSZERO: ${why.replace(/[.\s]+$/, '')}. Kirim ulang permintaanmu atau pilih model lain._`;
  }
  // The browser was never opened although the user wrote the address: no need to ask a model for that (best-fast answered
  // with an HTML page of its own instead). The same action with the same permissions as when the model does it.
  async function openPage(miss, text, asst) {
    const typed = String(text || '').split('\n\n[File: ')[0];
    const url = miss.some((m) => m.what === 'browser bawaan') ? (/https?:\/\/[^\s"'<>()\[\]]+/i.exec(typed) || [''])[0].replace(/[.,;:!?]+$/, '') : '';
    if (!url) return null;
    const r = await T.execCall({ kind: 'studio', attrs: { action: 'browser_open', url }, body: '' }, {});
    asst.tools.push(r.card);
    try { renderChat(); } catch (_) {}
    return { url, ok: worked(r.card), text: r.model };
  }
  const askPage = (p) => (p.ok
    ? `Halaman ${p.url} sudah dibuka di browser bawaan. Isinya yang asli ada di lampiran; pakai itu, jangan mengarang dan jangan membuat halaman sendiri.`
    : `Halaman ${p.url} dicoba dibuka di browser bawaan tetapi gagal; alasannya ada di lampiran. Sampaikan apa adanya.`);

  const engine = T.call;
  T.call = async function (payload, asstMsg, onDelta, opts) {
    const o = opts || {};
    const on = !state.tools || state.tools.desktopAgent !== false;
    if (!on || o.background || !asstMsg || !Array.isArray(asstMsg.tools)) return engine(payload, asstMsg, onDelta, opts);
    const t0 = Date.now();
    // One checkpoint for the whole reply, so "undo" takes back the repairs as well.
    let run = null;
    try { run = D.agentBegin ? await D.agentBegin() : null; } catch (_) {}
    asstMsg.pzRun = run;
    const asked = T.internals.textOf((payload.filter((m) => m.role === 'user').pop() || {}).content);
    const msgs = payload.slice();
    let r;
    let notes = '';
    try {
      r = await engine(msgs, asstMsg, onDelta, { ...o, run });
      const again = async (status, why, text) => {
        const before = r;
        const trace = join(before.reasoning, why);
        onDelta({ content: status, reasoning: trace });
        msgs.push({ role: 'assistant', content: before.content }, { role: 'user', content: text });
        const next = await engine(msgs, asstMsg, (d) => onDelta({ content: d.content, reasoning: join(trace, d.reasoning) }), { ...o, run });
        r = { ...next, reasoning: join(trace, next.reasoning), steps: (before.steps || 0) + (next.steps || 0) };
        return before;
      };
      const miss = stopped() ? [] : missingActions(asked, asstMsg.tools);
      if (miss.length) {
        const first = r;
        let declined = false;
        let left = miss;
        let page = null;
        let idle = 0; // questions in a row after which nothing more had been done
        for (let turn = 0; turn < MAX_ASKS && !stopped(); turn++) {
          const open = left;
          const done = asstMsg.tools.filter(worked).length;
          try {
            let text = '';
            let report = '';
            if (!turn) {
              page = await openPage(left, asked, asstMsg);
              if (page) { left = missingActions(asked, asstMsg.tools); text = askPage(page); report = `\n\n[File: halaman.txt]\n${page.text}`; }
            }
            if (left.length) text = text ? `${text} ${askAction(left, asstMsg.tools)}` : askAction(left, asstMsg.tools);
            await again(`Memeriksa ${names(open)}…`, `[Jawaban tanpa aksi ${names(open)} — diminta mengerjakan sungguhan] ${r.content}`, text + report);
          } catch (e) { // the first answer is worth more than the error of the second request; the note below tells the rest
            if (e && e.name === 'AbortError') throw e;
            break;
          }
          left = missingActions(asked, asstMsg.tools);
          if (r.content.includes(NOT_ASKED)) {
            // Nothing was done: the model says it was not asked for. Part of it was done: only the rest was not asked for.
            declined = left.length === miss.length;
            if (!declined) { r.content = r.content.split(NOT_ASKED).join('').trim() || first.content; left = []; }
            break;
          }
          if (!left.length) break;
          // Asked again only while it gets further; with the real page in hand a model gets one more chance.
          idle = asstMsg.tools.filter(worked).length > done + (turn || !page ? 0 : 1) ? 0 : idle + 1;
          if (idle > (page && page.ok ? 1 : 0)) break;
        }
        if (declined) r.content = first.content;
        else if (!stopped() && left.length) notes = honestNote(left, asstMsg.tools);
      }
      let last = null;
      for (let i = 0; i <= MAX_FIXES && !stopped(); i++) {
        onDelta({ content: r.content, reasoning: r.reasoning });
        const bad = await checkPages(r.content, asstMsg, last);
        last = bad;
        if (!bad || stopped()) break;
        if (i === MAX_FIXES) { notes = join(notes, `_Catatan PILUSZERO: "${bad.title}" sudah diuji ${MAX_FIXES + 1} kali dan masih bermasalah: ${bad.problem.split('\n')[0].slice(0, 200)}_`); break; }
        let before;
        try { before = await again(`Halaman diuji dan belum beres — diperbaiki (${i + 1}/${MAX_FIXES})…`, `[Uji halaman "${bad.title}": ${bad.problem}]`, askFix(bad)); } catch (e) {
          if (e && e.name === 'AbortError') throw e;
          notes = join(notes, `_Catatan PILUSZERO: "${bad.title}" masih bermasalah (${bad.problem.split('\n')[0].slice(0, 200)}) dan perbaikannya gagal dikirim: ${String((e && e.message) || e).slice(0, 160)}_`);
          break;
        }
        // An answer without the page (only "sudah kuperbaiki") must not replace the one that has it.
        if (!bad.path && !window.pzArtifactParse.artifactsFrom(r.content, '').length) { r.content = before.content; notes = join(notes, `_Catatan PILUSZERO: "${bad.title}" masih bermasalah: ${bad.problem.split('\n')[0].slice(0, 200)}_`); break; }
      }
    } finally {
      if (run) { try { await D.agentEnd(run); } catch (_) {} }
      asstMsg.pzDurationMs = Date.now() - t0;
    }
    T.notifyDone(r.steps, Date.now() - t0, asstMsg);
    return { ...r, content: join(r.content, notes) };
  };
  T.followUp = { missingActions, checkPages, asks: ASKS.map((a) => ({ what: a.what, need: a.need.source })) };
})();
