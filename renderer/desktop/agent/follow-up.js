/**
 * The last look at a chat reply before it counts as finished, the same for the Python and the JavaScript engine:
 *
 *   1. A page the agent wrote or put in its answer is really run. If it fails or stays empty, the model gets the real
 *      errors and repairs it (at most twice), instead of the user finding a white panel.
 *   2. "Catat di papan tugasku", "jadwalkan …", "pakai sub-agen …": when the model only said it was done, it is asked once
 *      to really do it. Still nothing done: the answer says so.
 */
(function () {
  'use strict';
  const T = window.pzAgentTools;
  const D = window.piluzeroDesktop;
  if (!T || !D || !window.pzArtifacts) return;
  const NOT_ASKED = 'PZ_TIDAK_DIMINTA'; // not the engine's PZ_NO_TOOL: the engine removes that one from its answer
  const MAX_FIXES = 2;
  const join = (a, b) => (a && b ? a + '\n\n' + b : a || b || '');
  const stopped = () => typeof streamCancelFlag !== 'undefined' && !!streamCancelFlag;

  // ---------------------------------------------------------------- requests that only a studio action can fulfil
  const ASKS = [
    { what: 'papan tugas', need: /^task_/, how: '<pz_studio action="task_add">satu tugas per baris</pz_studio> (atau task_done / task_delete)',
      re: /\b(catat|catatkan|catetin|tambah|tambahkan|tambahin|masukkan|masukin|simpan|tulis|buat|buatkan|hapus|tandai|centang|selesaikan|add|put|mark|remove)\b[^\n.!?]{0,60}?\b((papan|daftar|list)\s+(tugas|task)|tugas(ku|\s+saya)|to-?do(\s*list)?|tasks?\s+(board|list))/i },
    { what: 'jadwal', need: /^cron_/, how: '<pz_studio action="cron_add" name="..." expr="menit jam tanggal bulan hari">perintah untuk AI</pz_studio>',
      re: /\b(jadwalkan|jadwalin|buat(kan)?\s+(jadwal\s+otomatis|cron)|pasang\s+(jadwal|cron)|schedule\s+(a|an|it|this|the)\b|hapus\s+(jadwal|cron))/i },
    { what: 'sub-agen', need: /^delegate$/, how: '<pz_studio action="delegate">satu sub-tugas per baris</pz_studio>',
      re: /\b(bagi|pakai|gunakan|jalankan|kerahkan|serahkan|delegasikan|suruh|use|run|delegate)\b[^\n.!?]{0,40}?\bsub-?\s?(agen|agent)s?\b/i },
    // "Browser bawaan tidak mengembalikan isi halaman" was once the whole answer, without the browser ever being opened.
    { what: 'browser bawaan', need: /^browser_/, also: /^(pc_launch|web_fetch)$/, how: '<pz_studio action="browser_open" url="https://..."/> lalu browser_type / browser_click',
      re: /\b(buka|bukakan|bukain|kunjungi|open|visit|go to)\b[^\n]{0,80}?(https?:\/\/|\bbrowser\s+bawaan\b|\bbuilt-?in\s+browser\b)/i },
    // The page was opened and its form described, and then the model gave up (">tagger?", "belum dikembalikan oleh browser").
    { what: 'formulir di halaman itu', need: /^browser_(type|click)$/, how: '<pz_studio action="browser_read"/> untuk melihat nomor elemennya, lalu browser_type dan browser_click',
      re: /(?=[\s\S]*(?:https?:\/\/|\bbrowser\b|\bhalaman\b|\bsitus\b|\bwebsite\b))(?=[\s\S]*\b(?:isi|isikan|lewat|pakai|lengkapi|fill|using)\b[^\n.!?]{0,40}\b(?:formulir(?:nya)?|form(?:nya)?)\b)/i },
    { what: 'setelan aplikasi', need: /^(settings|model_use|pet|app)$/, how: '<pz_studio action="settings"/> untuk melihat nama setelannya, lalu <pz_studio action="settings" name="..." value="..."/>',
      re: /^(?![\s\S]*\b(web|website|situs|halaman|html|css|game|kode|code|file|landing|komponen|component|slide|dokumen|presentasi|windows)\b)[\s\S]*\b(ganti|gantikan|gantiin|ubah|ubahin|aktifkan|aktifin|nyalakan|nyalain|matikan|matiin|nonaktifkan|set|change|switch|turn (?:on|off))\b[^\n.!?]{0,30}\b(tema|theme|mode\s+(?:gelap|terang|fokus)|dark\s+mode|light\s+mode|temperature|persona|efek\s+suara|bahasa\s+(?:aplikasi|ui|tampilan))\b/i },
    { what: 'Knowledge Vault', need: /^vault_/, how: '<pz_studio action="vault_add" path="..."/> atau <pz_studio action="vault_search">pertanyaan</pz_studio>',
      re: /\b(masukkan|masukin|tambah|tambahkan|simpan|cari|carikan|indeks|add|search)\b[^\n.!?]{0,60}?\bvault\b/i }
  ];
  const HOW_TO = /\b(cara|caranya|bagaimana|gimana|apa itu|how (to|do|can)|jangan|don'?t)\b/i;
  function missingAction(text, cards) {
    const first = String(text || '').split('\n\n[File: ')[0];
    if (HOW_TO.test(first)) return null;
    const did = cards.filter((c) => c.tool === 'studio_action' && c.output && c.output.ok !== false).map((c) => (c.input && c.input.action) || '');
    const other = cards.some((c) => c.tool === 'pc_run_command' || (c.output && c.output.denied)); // e.g. schtasks, or the user said no
    return ASKS.find((a) => a.re.test(first) && !other && !did.some((x) => a.need.test(x)) && !(a.also && cards.some((c) => a.also.test(c.tool)))) || null;
  }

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
  const askAction = (m) => `Sepertinya bagian ${m.what} belum benar-benar dikerjakan: belum ada pz_studio untuk itu. Kerjakan sekarang dengan ${m.how}, lalu sampaikan jawaban akhirnya. Jika aku memang tidak meminta itu, balas persis: ${NOT_ASKED}`;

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
      const miss = !stopped() && missingAction(asked, asstMsg.tools);
      if (miss) {
        const first = r;
        let declined = false;
        try {
          await again(`Memeriksa ${miss.what}…`, `[Jawaban tanpa aksi ${miss.what} — diminta mengerjakan sungguhan] ${r.content}`, askAction(miss));
          declined = r.content.includes(NOT_ASKED);
        } catch (e) { // the first answer is worth more than the error of the second request; the note below tells the rest
          if (e && e.name === 'AbortError') throw e;
        }
        if (declined) r.content = first.content;
        else if (!stopped() && missingAction(asked, asstMsg.tools)) notes = `_Catatan PILUSZERO: tidak ada aksi ${miss.what} yang benar-benar dijalankan, jadi ${miss.what} di studio tidak berubah. Kirim ulang permintaanmu atau pilih model lain._`;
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
  T.followUp = { missingAction, checkPages };
})();
