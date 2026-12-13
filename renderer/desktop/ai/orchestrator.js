/**
 * Mission Orchestrator: four real agent runs (plan -> architecture -> build -> QA) with automatic checks of what the build
 * phase made. Since v1.3.0 the phases have the agent's tools: they read the project a mission is about, write into its
 * folder and run its tests, instead of only talking about it.
 */
(function () {
  'use strict';
  const A = window.pzAI;
  if (!A) return;
  const { isConnected, notConnectedReason, showSetup, work } = A;
  const D = window.piluzeroDesktop;
  let running = null; // the request of the current phase
  let run = null;     // the checkpoint of a mission started from its own page
  let files = { written: [], changed: 0, commands: 0 };

  // ------------------------------------------------------------------ orchestrator (real phases)
  function modelForPhase(phaseId, goal) {
    const c = state.config;
    if (c.provider === 'webgpu') return (typeof localAiState !== 'undefined' && localAiState.loadedModelId) || c.activeModel;
    const active = c.activeModel;
    const mine = (state.models || []).filter((m) => m.pzProvider === c.provider);
    const combos = mine.filter((m) => m.owner === 'combo').map((m) => m.id);
    const pick = (list, rx) => list.find((id) => rx.test(id));
    const codeGoal = /kode|code|html|app|aplikasi|web|game|script|api|python|javascript|js\b|landing|dashboard/i.test(String(goal || ''));
    if (combos.length) {
      if (phaseId === 'plan') return pick(combos, /fast|latency/i) || active;
      if (phaseId === 'design' || phaseId === 'verify') return pick(combos, /reason/i) || active;
      if (phaseId === 'build') return (codeGoal && pick(combos, /codex|code/i)) || pick(combos, /reason/i) || active;
      return active;
    }
    if (phaseId === 'build' && codeGoal) return pick(mine.map((m) => m.id), /coder|code/i) || active;
    return active;
  }

  function codeBlocks(text) {
    const out = [];
    const re = /```([a-zA-Z0-9_+-]*)\n([\s\S]*?)```/g;
    let m;
    while ((m = re.exec(String(text || ''))) !== null) out.push({ lang: (m[1] || '').toLowerCase(), code: m[2] });
    return out;
  }

  /** Real automatic checks on the build output: parse HTML, compile every script (no execution). */
  function staticChecks(text) {
    const notes = [];
    const errors = [];
    const blocks = codeBlocks(text);
    if (!blocks.length) notes.push('Tidak ada blok kode; deliverable berupa teks.');
    blocks.forEach((b, i) => {
      const tag = `blok ${i + 1} (${b.lang || 'teks'})`;
      if (b.lang === 'html') {
        const doc = new DOMParser().parseFromString(b.code, 'text/html');
        const scripts = [...doc.querySelectorAll('script')].filter((s) => !s.src && !/module|json|template/i.test(s.type || ''));
        let okScripts = 0;
        scripts.forEach((s, k) => {
          try { new Function(s.textContent); okScripts++; } catch (e) { errors.push(`${tag}: script ${k + 1} gagal dikompilasi — ${e.message}`); }
        });
        const bodyLen = (doc.body && doc.body.textContent.trim().length) || 0;
        const els = doc.body ? doc.body.querySelectorAll('*').length : 0;
        if (!els && !bodyLen) errors.push(`${tag}: dokumen HTML kosong.`);
        notes.push(`${tag}: ${els} elemen, ${scripts.length} script (${okScripts} lolos kompilasi).`);
      } else if (['js', 'javascript', 'jsx'].includes(b.lang)) {
        try { new Function(b.code); notes.push(`${tag}: lolos kompilasi.`); }
        catch (e) { if (/import|export|await/.test(e.message)) notes.push(`${tag}: modul ES (tidak dikompilasi di sini).`); else errors.push(`${tag}: ${e.message}`); }
      } else if (b.lang === 'json') {
        try { JSON.parse(b.code); notes.push(`${tag}: JSON valid.`); } catch (e) { errors.push(`${tag}: JSON tidak valid — ${e.message}`); }
      } else if (b.lang === 'mermaid') {
        if (/^\s*(graph|flowchart|sequenceDiagram|classDiagram|stateDiagram|erDiagram|gantt|pie|journey|mindmap|timeline|gitGraph)/.test(b.code)) notes.push(`${tag}: header diagram Mermaid valid.`);
        else errors.push(`${tag}: baris pertama bukan jenis diagram Mermaid yang dikenal.`);
      }
      if (/\bTODO\b|lorem ipsum|\bplaceholder\b/i.test(b.code)) errors.push(`${tag}: masih ada TODO / placeholder.`);
    });
    return { notes, errors, blocks: blocks.length };
  }

  /** Runs the page the builder wrote (out of sight) and adds what really happened to the checks. */
  async function runChecks(text, checks) {
    const P = window.pzArtifactParse;
    const art = P && window.pzArtifacts ? P.artifactsFrom(text, '').pop() : null;
    if (!art) return;
    const r = await window.pzArtifacts.probe(art);
    const name = `halaman ${art.lang}`;
    if (r.phase === 'shown') checks.notes.push(`${name}: dijalankan sungguhan, tampil, ${r.errors.length} error.`);
    else checks.errors.push(`${name}: saat dijalankan ${{ blank: 'tidak menampilkan apa pun', stuck: 'tidak menjawab (loop tanpa henti?)', failed: 'gagal dikompilasi' }[r.phase] || r.phase}.`);
    r.errors.slice(0, 4).forEach((e) => checks.errors.push(`${name}: ${e.split('\n')[0]}`));
  }

  /** Pages the build phase wrote to the disk are really run, out of sight; "Buka Artifact" then opens the last one. */
  async function runWritten(paths, checks) {
    for (const path of paths.filter((p) => /\.html?$/i.test(p)).slice(-2)) {
      const name = path.split(/[\\/]/).pop();
      try {
        const r = await window.pzArtifacts.probeFile(path);
        if (r.phase === 'shown') checks.notes.push(`${name}: dijalankan sungguhan, tampil, ${r.errors.length} error.`);
        else checks.errors.push(`${name}: saat dijalankan ${{ blank: 'tidak menampilkan apa pun', stuck: 'tidak menjawab (loop tanpa henti?)', failed: 'gagal dikompilasi' }[r.phase] || r.phase}.`);
        r.errors.slice(0, 4).forEach((e) => checks.errors.push(`${name}: ${e.split('\n')[0]}`));
        state.activeArtifactId = (await window.pzArtifacts.openFile(path, { show: false })).id;
      } catch (e) { checks.errors.push(`${name}: ${e.message || e}`); } // moved or removed since
    }
  }

  const TOOLS = 'Kamu punya alat (file, perintah, web). Pakai bila misi menyangkut file, folder, atau informasi nyata; jangan menebak isinya.';
  // A real model saved the page in the Workspace folder although the mission named no folder; told both cases at once, it chose.
  const ON_DISK = /[a-z]:[\\/]|\\\\\w|\b(folder|direktori|directory|file|berkas|simpan|save|desktop|downloads|documents|dokumen|workspace|proyek|project|repo)\b/i;
  // What the user typed comes first and the instructions of the phase in an attachment: the checks of the agent ("a file was
  // asked for and none was written") look only at the words of the user.
  const inFile = (first, text) => `${first}\n\n[File: instruksi-tahap.txt]\n${text}`;
  const PHASE_PROMPTS = [
    (goal, ctx) => `TAHAP 1/4 — PERENCANAAN.\nMisi: ${goal}\n${ctx.skills ? 'Skill relevan: ' + ctx.skills + '\n' : ''}${ctx.rag ? 'Referensi dari RAG Vault:\n' + ctx.rag + '\n' : ''}\nTulis implementation_plan.md yang ringkas: tujuan, ruang lingkup, langkah bernomor (maksimal 7), dan kriteria lulus yang bisa diuji. Jangan menulis kode akhir dan jangan mengubah file apa pun di tahap ini; rencana ditulis di jawabanmu. ${TOOLS}`,
    (goal, ctx, out) => `TAHAP 2/4 — ARSITEKTUR.\nMisi: ${goal}\n\nRencana dari tahap 1:\n${out[0].text}\n\nSusun arsitektur: komponen/modul, alur data, struktur file, dan keputusan teknis penting. Ringkas, tanpa kode akhir dan tanpa mengubah file.`,
    (goal, ctx, out) => `TAHAP 3/4 — IMPLEMENTASI.\nMisi: ${goal}\n\nRencana:\n${out[0].text}\n\nArsitektur:\n${out[1].text}\n\nBangun deliverable lengkap sekarang. ${ON_DISK.test(goal) ? `${TOOLS} Kerjakan langsung di folder atau file yang disebut misi, uji hasilnya, lalu sebutkan file yang dibuat atau diubah.` : 'Misi ini tidak menyebut folder atau file, jadi JANGAN menyimpan file apa pun ke komputer: deliverable ditulis lengkap di jawabanmu.'} Jika berupa halaman atau aplikasi web, tulis SATU blok \`\`\`html berisi dokumen HTML lengkap (CSS dan JS inline) yang langsung bisa dijalankan. Jika diagram, gunakan blok \`\`\`mermaid. Tanpa placeholder atau TODO.`,
    (goal, ctx, out) => `TAHAP 4/4 — VERIFIKASI QA.\nMisi: ${goal}\n\nKriteria lulus (dari rencana):\n${out[0].text.slice(0, 4000)}\n\nHasil pemeriksaan otomatis PILUSZERO pada deliverable:\n${ctx.checks}${ctx.files ? `\n\nFile yang ditulis tahap 3 (baca dan uji dengan alat; jangan mengubahnya):\n${ctx.files}` : ''}\n\nDeliverable:\n${out[2].text.slice(0, 24000)}\n\nAudit deliverable terhadap misi dan kriteria: bug, edge case, keamanan, kelengkapan. Akhiri jawaban dengan satu baris persis: "VERDICT: LULUS" atau "VERDICT: GAGAL — <alasan singkat>".`
  ];

  async function orchestratorStep(i, st, goal, outputs) {
    if (!isConnected()) {
      showSetup();
      return { failed: true, text: '', reason: notConnectedReason() + ' Hubungkan model AI dulu, lalu jalankan misi lagi.' };
    }
    const ctx = {};
    if (i === 0) {
      files = { written: [], changed: 0, commands: 0 };
      // Started by the agent of the chat: its checkpoint is open and takes these files too.
      run = null;
      if (!isStreaming) { try { run = await D.agentBegin(); } catch (_) {} }
      try { ctx.skills = (matchRelevantSkillsForPrompt(goal) || []).map((s) => s.name).join(', '); } catch (_) { ctx.skills = ''; }
      try { ctx.rag = (typeof retrieveRagChunks === 'function' ? retrieveRagChunks(goal, 3) : []).map((h) => `[${h.docName} #${h.chunkIdx + 1}] ${h.text.slice(0, 600)}`).join('\n'); } catch (_) { ctx.rag = ''; }
    }
    let checks = null;
    if (i === 3) {
      checks = staticChecks(outputs[2] ? outputs[2].text : '');
      await runChecks(outputs[2] ? outputs[2].text : '', checks);
      await runWritten(files.written, checks);
      ctx.files = files.written.join('\n');
      ctx.checks = [...checks.notes, ...checks.errors.map((e) => 'GAGAL: ' + e)].map((x) => '- ' + x).join('\n') || '- (tidak ada)';
      try { appendOrchLog('QA', `Cek otomatis: ${checks.blocks} blok kode, ${checks.errors.length} masalah.`, checks.errors.length ? '#B04125' : '#39FF14'); } catch (_) {}
    }
    const sys = typeof buildEffectiveSystemPrompt === 'function' ? buildEffectiveSystemPrompt(null, null, goal) : '';
    running = new AbortController();
    try {
      const r = await work([{ role: 'system', content: sys }, { role: 'user', content: inFile(i === 2 ? goal : `Kerjakan tahap ${i + 1} dari 4 untuk misi di lampiran.`, PHASE_PROMPTS[i](goal, ctx, outputs)) }], { model: st.model, minTokens: i === 2 ? 8192 : 2048, signal: running.signal, run: run || 'parent' });
      if (i === 2) files.written = r.written || [];
      files.changed += r.changed || 0;
      files.commands += r.commands || 0;
      if (r.tools && r.tools.length) { try { appendOrchLog('ALAT', `${r.tools.length} alat dijalankan: ${r.tools.slice(0, 4).join(' | ')}${r.tools.length > 4 ? ' | …' : ''}`, '#38BDF8'); } catch (_) {} }
      const text = String(r.content || '').trim();
      if (r.usedModel && r.usedModel !== st.model) { st.model = r.usedModel; }
      if (!text) return { failed: true, text: '', reason: `Model ${st.model} mengembalikan jawaban kosong pada tahap ${i + 1}.` };
      if (i !== 3) return { text };
      const m = text.match(/VERDICT:\s*(LULUS|GAGAL)([^\n]*)/i);
      const modelPass = m ? m[1].toUpperCase() === 'LULUS' : false;
      const pass = modelPass && !checks.errors.length;
      orchState.qaFailed = !pass;
      const why = !m ? 'model QA tidak memberi VERDICT' : (checks.errors.length ? checks.errors[0] : (m[2] || '').replace(/^[\s:—-]+/, ''));
      const header = `${files.written.length ? `**File yang ditulis:**\n${files.written.map((p) => `- \`${p}\``).join('\n')}\n\n` : ''}**Cek otomatis:**\n${ctx.checks}\n\n**Hasil QA (${pass ? 'LULUS' : 'GAGAL'})${pass ? '' : ': ' + why}**\n\n`;
      return { text: header + text, verdict: pass ? 'pass' : 'fail' };
    } catch (e) {
      return { failed: true, text: '', reason: `Tahap ${i + 1} gagal: ${e.message || e}` };
    } finally {
      if (i === 3 && run) { try { await D.agentEnd(run); } catch (_) {} run = null; }
    }
  }

  Object.assign(A, { modelForPhase, orchestratorStep, staticChecks, missionFiles: () => files, stopMission: () => { if (running) running.abort(); } });
})();
