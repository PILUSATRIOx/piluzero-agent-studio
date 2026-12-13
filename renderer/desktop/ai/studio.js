/**
 * The agent's hands inside the studio: <pz_studio action="…"> (the tag is parsed by both engines, see agent/tools.js and
 * core/piluzero_core/protocol.py; it always runs here, in the window).
 *
 *   artifact       run a page in the Artifact panel and get back what really happened in it
 *   browser_*      the built-in browser: open, read, click, type
 *   task_* cron_* skill_* agent_* memory_* vault_*   the Agent Hub, the same lists the user sees
 *   delegate       parallel sub-agents
 *   open           show a panel to the user
 *
 * The program itself (settings, conversations, looking at the screen, the pet, …) is in ai/studio-app.js.
 * Every action returns { card, model } like the other tools; a problem is thrown and reaches the model as an error text.
 */
(function () {
  'use strict';
  const A = window.pzAI;
  const D = window.piluzeroDesktop;
  if (!A || !D) return;
  const T = window.pzAgentTools;
  const { save } = A.kit;
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const lines = (s) => String(s || '').split(/\r?\n/).map((l) => l.replace(/^\s*(?:[-*]|\d+[.)])\s+/, '').replace(/^\[[ xX]\]\s*/, '').trim()).filter(Boolean);
  const perm = (key, label) => { if (getSystemPermissions()[key] === false) throw new Error(`Izin ${label} dinonaktifkan di Params -> Izin Akses Komputer.`); };
  const refreshHub = () => { save(); try { renderHubDrawer(); } catch (_) {} try { updateContextMeter(); } catch (_) {} };
  const uid = (p) => p + '_' + Date.now() + '_' + Math.random().toString(36).slice(2, 5);

  /** An item of a list by its number (1 = first, as the list tools show it) or by (part of) its text. */
  function pick(list, want, nameOf, what) {
    const w = String(want || '').trim();
    if (!w) throw new Error(`Sebutkan nomor atau teks ${what}.`);
    const n = /^#?\d+$/.test(w) ? Number(w.replace('#', '')) : 0;
    if (n && list[n - 1]) return list[n - 1];
    const low = w.toLowerCase();
    const hits = list.filter((x) => nameOf(x).toLowerCase() === low);
    const found = hits.length ? hits : list.filter((x) => nameOf(x).toLowerCase().includes(low));
    if (found.length === 1) return found[0];
    throw new Error(found.length ? `Ada ${found.length} ${what} yang cocok dengan "${w}"; pakai nomornya.` : `Tidak ada ${what} "${w}".`);
  }
  /** In Tanya (and, for actions on a website, Auto) the user decides first. */
  async function allow(title, detail, inAuto) {
    const mode = state.execMode || 'auto';
    if (mode === 'turbo' || (mode === 'auto' && !inAuto)) return;
    if (!(await window.pzApproval.ask({ kind: 'studio', title, detail, mode }))) throw Object.assign(new Error('Ditolak pengguna.'), { denied: true });
  }

  // ---------------------------------------------------------------- built-in browser
  // Runs inside the page: numbers what a person can use and returns the text.
  const SNAPSHOT = `(() => {
    const seen = (el) => { const r = el.getBoundingClientRect(); const s = getComputedStyle(el); return r.width > 2 && r.height > 2 && s.visibility !== 'hidden' && s.display !== 'none' && s.opacity !== '0'; };
    const clean = (t, n) => String(t || '').replace(/\\s+/g, ' ').trim().slice(0, n);
    const refs = []; const out = [];
    for (const el of document.querySelectorAll('a[href],button,input,textarea,select,summary,[role=button],[role=link],[role=tab],[role=checkbox],[role=menuitem],[role=combobox],[contenteditable=""],[contenteditable=true]')) {
      if (refs.length >= 120) break;
      if (el.type === 'hidden' || el.disabled || !seen(el)) continue;
      const tag = el.tagName.toLowerCase();
      const label = el.labels && el.labels[0] ? el.labels[0].innerText : '';
      const name = clean(el.getAttribute('aria-label') || label || el.placeholder || el.innerText || el.title || el.alt || (el.querySelector('img[alt]') || {}).alt || el.name || '', 80);
      const field = tag === 'input' || tag === 'textarea' || tag === 'select' || el.isContentEditable;
      if (!name && !field) continue;
      refs.push(el);
      let t = refs.length + '. ' + (tag === 'a' ? 'tautan' : tag === 'select' ? 'pilihan' : field ? (/^(checkbox|radio|submit|button|file)$/.test(el.type) ? el.type : 'isian') : 'tombol') + ' "' + name + '"';
      if (el.type === 'password') t += ' (kata sandi: diisi pengguna sendiri)';
      else if (tag === 'select') t += ' [' + [...el.options].slice(0, 12).map((o) => clean(o.text, 30)).join(' | ') + '] = ' + clean(el.selectedOptions[0] && el.selectedOptions[0].text, 30);
      else if (/^(checkbox|radio)$/.test(el.type)) t += el.checked ? ' [x]' : ' [ ]';
      else if (field && el.value) t += ' = "' + clean(el.value, 60) + '"';
      else if (tag === 'a') t += ' -> ' + el.href.slice(0, 140);
      out.push(t);
    }
    window.__pzRefs = refs;
    return { url: location.href, title: document.title, text: document.body ? document.body.innerText.slice(0, 60000) : '', items: out };
  })()`;
  const MAX_PAGE = 16000;
  function webview() {
    const w = pzGetWebview();
    if (!w || !pzWv.ready) throw new Error('Belum ada halaman yang terbuka di browser bawaan. Pakai action="browser_open" url="https://…" dulu.');
    return w;
  }
  async function settle(w, ms) {
    const until = Date.now() + (ms || 15000);
    await sleep(350);
    while (Date.now() < until) { let busy = false; try { busy = w.isLoading(); } catch (_) {} if (!busy) break; await sleep(150); }
    await sleep(250);
  }
  async function readPage(action, input) {
    let s = null;
    for (let i = 0; i < 2 && !s; i++) { try { s = await webview().executeJavaScript(SNAPSHOT); } catch (e) { if (i) throw e; await settle(webview()); } }
    const text = s.text.trim();
    return {
      card: { input: { action, ...input }, output: { ok: true, url: s.url, title: s.title, chars: text.length, elements: s.items.length, preview: text.slice(0, 400) } },
      model: `${s.url}${s.title ? ' · ' + s.title : ''} · ${text.length} karakter${text.length > MAX_PAGE ? ` (dipotong ke ${MAX_PAGE})` : ''}\n[isi halaman]\n${text.slice(0, MAX_PAGE) || '(tidak ada teks)'}\n[elemen yang bisa dipakai: nomor = ref]\n${s.items.join('\n') || '(tidak ada)'}`
    };
  }
  async function onRef(ref, js) {
    const r = await webview().executeJavaScript(`(() => { const el = (window.__pzRefs || [])[${Number(ref) - 1}]; if (!el || !el.isConnected) return { gone: true }; ${js} })()`, true);
    if (r && r.gone) throw new Error(`Elemen nomor ${ref} tidak ada di halaman ini. Baca ulang dengan action="browser_read".`);
    return r;
  }

  // ---------------------------------------------------------------- actions
  const cronLine = (c, i) => `${i + 1}. ${c.enabled ? 'aktif' : 'nonaktif'} · ${c.name} · ${c.expr} · ${c.prompt.slice(0, 140)}${c.lastRun ? ' · terakhir ' + c.lastRun : ''}${c.lastError ? ' · gagal: ' + c.lastError : ''}`;
  const taskLine = (t, i) => `${i + 1}. [${t.done ? 'x' : ' '}] ${t.text}`;
  const PANELS = { artifact: 'artifact', browser: 'browser', hub: 'hub', params: 'params' };
  const VIEWS = { chat: 'chat', eval: 'eval', toolkit: 'toolkit', model: 'model', providers: 'model', orchestrator: 'orchestrator' };
  const ok = (input, output, model) => ({ card: { input, output: { ok: true, ...output } }, model });

  const ACTIONS = {
    // ---- Artifact panel
    async artifact(a, body, _action, ctx) {
      const P = window.pzArtifacts;
      const aside = !!(ctx && (ctx.sub || ctx.background)); // beside the chat (sub-agent, mission, cron job): tested out of sight, the panel and the view stay as the user left them
      let own = null;
      const path = a.path || (/^[a-z]:[\\/]\S|^\\\\/i.test(body) ? body : '');
      if (path) { perm('fileSystem', 'Akses File & Folder'); if (!aside) await P.openFile(path); } else if (body) {
        const g = window.pzArtifactParse.guess;
        const lang = a.lang || g('', '', body) || (/^\s*</.test(body) ? 'html' : /^jsx$/.test(g('js', '', body)) ? 'tsx' : 'html');
        const text = /```/.test(body) ? body : '````' + lang + '\n' + body + '\n````';
        if (aside) own = window.pzArtifactParse.artifactsFrom(text, a.title || '').pop();
        if (aside ? !own : !(await P.fromReply(text, a.title || ''))) throw new Error('Tidak ada kode html/svg/mermaid/jsx/tsx/markdown yang bisa dijalankan di dalam tag.');
      }
      else if (aside || !state.artifacts.length) throw new Error('Belum ada artifact. Sebutkan path="…" atau tulis kodenya di dalam tag.');
      else P.show();
      const s = !aside ? await P.settled() : path ? await P.probeFile(path) : { ...(await P.probe(own)), title: own.title, lang: own.lang };
      const saw = { shown: 'TAMPIL', blank: 'KOSONG (halaman berjalan tetapi tidak menampilkan apa pun)', stuck: 'TIDAK MENJAWAB (mungkin loop tanpa henti)', failed: 'GAGAL DIKOMPILASI' }[s.phase] || s.phase;
      const bad = s.errors.length > 0 || s.phase !== 'shown';
      return {
        card: { input: { action: 'artifact', path: path || undefined }, output: { ok: !bad, artifact: s.title, hasil: saw, error: bad ? (s.errors[0] || saw) : undefined, errors: s.errors.slice(0, 5), console: s.console.slice(-10) } },
        model: `artifact "${s.title}" (${s.lang}) dijalankan ${aside ? 'di luar layar' : 'di panel Artifact'}: ${saw}, ${s.errors.length} error${s.errors.length ? '\n[error]\n' + s.errors.slice(0, 8).join('\n').slice(0, 5000) : ''}${s.console.length ? '\n[konsol]\n' + s.console.slice(-20).join('\n').slice(0, 4000) : ''}${bad ? '\nPerbaiki penyebabnya lalu jalankan lagi.' : s.visible ? '\n[teks yang terlihat]\n' + s.visible : ''}`
      };
    },

    // ---- built-in browser
    async browser_open(a, body) {
      perm('externalBrowser', 'Browser & Internet');
      let url = String(a.url || body || '').trim();
      if (!url) throw new Error('Sebutkan url="https://…".');
      if (!/^https?:\/\//i.test(url)) { if (/^[a-z][a-z0-9+.-]*:/i.test(url) && !/^[\w.-]+:\d+/.test(url)) throw new Error('Browser bawaan hanya membuka alamat http / https.'); url = (/^(localhost|127\.|\[::1\])/.test(url) ? 'http://' : 'https://') + url; }
      try { if (!new URL(url).hostname) throw new Error(); } catch (_) { throw new Error(`Alamat "${url}" tidak valid.`); }
      window.piluzeroBrowser.open(url);
      const w = pzGetWebview();
      let failed = '';
      const onFail = (e) => { if (e.isMainFrame && e.errorCode !== -3) failed = e.errorDescription || String(e.errorCode); };
      w.addEventListener('did-fail-load', onFail);
      for (let i = 0; i < 100 && !pzWv.ready && !failed; i++) await sleep(150);
      await settle(w, 25000);
      w.removeEventListener('did-fail-load', onFail);
      if (failed) throw new Error(`Halaman ${url} gagal dimuat: ${failed}`);
      return readPage('browser_open', { url });
    },
    async browser_read() { perm('externalBrowser', 'Browser & Internet'); await settle(webview()); return readPage('browser_read', {}); },
    async browser_click(a, body) {
      perm('externalBrowser', 'Browser & Internet');
      const ref = a.ref || (/\d+/.exec(body) || [''])[0];
      if (!ref) throw new Error('Sebutkan ref="nomor elemen" dari daftar halaman.');
      const t = await onRef(ref, 'el.scrollIntoView({ block: "center" }); const r = el.getBoundingClientRect(); return { name: (el.getAttribute("aria-label") || el.innerText || el.value || el.name || "").replace(/\\s+/g, " ").trim().slice(0, 80), url: location.href };');
      await allow('Klik di halaman web', `Klik "${t.name || 'elemen ' + ref}" di ${t.url}`, true);
      await onRef(ref, 'el.focus(); el.click(); return {};');
      await settle(webview());
      return readPage('browser_click', { ref, name: t.name });
    },
    async browser_type(a, body) {
      perm('externalBrowser', 'Browser & Internet');
      const ref = a.ref;
      if (!ref) throw new Error('Sebutkan ref="nomor elemen" dari daftar halaman, dan teksnya di dalam tag.');
      const text = body || a.text || a.value || '';
      const t = await onRef(ref, 'return { type: el.type || "", name: (el.getAttribute("aria-label") || el.placeholder || el.name || "").slice(0, 80), url: location.href, pay: /^cc-|one-time-code/.test(el.autocomplete || "") };');
      if (t.type === 'password' || t.pay) throw new Error('Kata sandi, kode sekali pakai, dan data kartu harus diisi pengguna sendiri. Minta pengguna mengisinya di panel Browser.');
      await allow('Isi formulir di halaman web', `Isi "${t.name || 'kolom ' + ref}" di ${t.url} dengan:\n${text}`, true);
      await onRef(ref, `const v = ${JSON.stringify(text)}; el.focus();
        if (el.tagName === 'SELECT') { const o = [...el.options].find((x) => x.text.trim().toLowerCase() === v.trim().toLowerCase() || x.value === v); if (!o) return { gone: false, none: true }; el.value = o.value; }
        else if (el.isContentEditable) { document.execCommand('selectAll'); document.execCommand('insertText', false, v); return {}; }
        else { const set = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value').set; set.call(el, v); }
        el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); return {};`);
      if (T.internals.isTrue(a.enter)) {
        const w = webview();
        for (const type of ['keyDown', 'char', 'keyUp']) await w.sendInputEvent({ type, keyCode: type === 'char' ? '\r' : 'Enter' });
      }
      await settle(webview());
      return readPage('browser_type', { ref, text: text.slice(0, 120), enter: T.internals.isTrue(a.enter) || undefined });
    },

    // ---- Tasks
    task_list() { const l = state.tasks.map(taskLine); return ok({ action: 'task_list' }, { tugas: l.slice(0, 40) }, l.join('\n') || '(belum ada tugas)'); },
    task_add(a, body) {
      const all = lines(body || a.text).slice(0, 50);
      const add = all.filter((t, i) => all.findIndex((x) => x.toLowerCase() === t.toLowerCase()) === i);
      if (!add.length) throw new Error('Tulis satu tugas per baris di dalam tag.');
      const fresh = add.filter((t) => !state.tasks.some((x) => !x.done && x.text.toLowerCase() === t.toLowerCase()));
      state.tasks.push(...fresh.map((text) => ({ id: uid('tsk'), text, done: false })));
      refreshHub();
      return ok({ action: 'task_add' }, { ditambah: fresh, total: state.tasks.length }, `${fresh.length} tugas ditambahkan${fresh.length < all.length ? ` (${all.length - fresh.length} dobel dilewati)` : ''}. Papan sekarang:\n${state.tasks.map(taskLine).join('\n')}`);
    },
    task_done(a, body) {
      const done = lines(body || a.id || a.text).map((w) => pick(state.tasks, w, (t) => t.text, 'tugas'));
      if (!done.length) throw new Error('Sebutkan nomor atau teks tugas.');
      done.forEach((t) => { t.done = true; });
      refreshHub();
      return ok({ action: 'task_done' }, { selesai: done.map((t) => t.text) }, `selesai: ${done.map((t) => t.text).join('; ')}\n${state.tasks.map(taskLine).join('\n')}`);
    },
    async task_delete(a, body) {
      const gone = lines(body || a.id || a.text).map((w) => pick(state.tasks, w, (t) => t.text, 'tugas'));
      if (!gone.length) throw new Error('Sebutkan nomor atau teks tugas.');
      await allow('Hapus tugas', gone.map((t) => t.text).join('\n'));
      state.tasks = state.tasks.filter((t) => !gone.includes(t));
      refreshHub();
      return ok({ action: 'task_delete' }, { dihapus: gone.map((t) => t.text) }, `dihapus: ${gone.map((t) => t.text).join('; ')}`);
    },

    // ---- Cron
    cron_list() { const l = state.crons.map(cronLine); return ok({ action: 'cron_list' }, { jadwal: l }, l.join('\n') || '(belum ada jadwal)'); },
    async cron_add(a, body) {
      const prompt = (body || a.prompt || '').trim();
      const expr = String(a.expr || a.cron || '').trim();
      const name = String(a.name || prompt.slice(0, 40)).trim();
      if (!prompt) throw new Error('Tulis perintah untuk AI di dalam tag.');
      const next = A.nextRun(expr);
      if (!next) throw new Error(`Ekspresi cron "${expr}" tidak valid. Format: menit jam tanggal bulan hari, mis. expr="0 8 * * *" (setiap hari 08:00).`);
      await allow('Buat jadwal cron', `${name} · ${expr}\n${prompt}`);
      const old = state.crons.find((c) => c.name.toLowerCase() === name.toLowerCase());
      if (old) Object.assign(old, { expr, prompt, enabled: true, lastError: '' });
      else state.crons.unshift({ id: uid('crn'), name, expr, prompt, enabled: true, lastRun: null });
      refreshHub();
      const when = next.toLocaleString('id-ID', { weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' });
      return ok({ action: 'cron_add', name, expr }, { jadwal: name, berikutnya: when }, `jadwal "${name}" ${old ? 'diperbarui' : 'dibuat'} dan aktif. Berjalan berikutnya: ${when}, hanya selama PILUSZERO terbuka.`);
    },
    async cron_delete(a, body) {
      const c = pick(state.crons, body || a.id || a.name, (x) => x.name, 'jadwal');
      await allow('Hapus jadwal cron', `${c.name} · ${c.expr}`);
      state.crons = state.crons.filter((x) => x !== c);
      refreshHub();
      return ok({ action: 'cron_delete' }, { dihapus: c.name }, `jadwal "${c.name}" dihapus`);
    },

    // ---- sub-agents
    agent_list() { const l = state.agents.map((g, i) => `${i + 1}. ${g.name} (${g.role})${g.id === state.activeAgentId ? ' · AKTIF' : ''}: ${g.instructions}`); return ok({ action: 'agent_list' }, { agen: l.map((x) => x.slice(0, 160)) }, l.join('\n') || '(belum ada agen)'); },
    agent_add(a, body) {
      const name = String(a.name || '').trim();
      if (!name || !body) throw new Error('Isi name="…" dan tulis instruksi agen di dalam tag.');
      const old = state.agents.find((g) => g.name.toLowerCase() === name.toLowerCase());
      if (old) Object.assign(old, { role: a.role || old.role, instructions: body });
      else state.agents.unshift({ id: uid('ag'), name, role: a.role || 'Spesialis', model: '', instructions: body });
      refreshHub();
      return ok({ action: 'agent_add', name }, { agen: name }, `agen "${name}" ${old ? 'diperbarui' : 'ditambahkan'} di Agent Hub`);
    },
    async delegate(a, body) {
      const tasks = lines(body || a.task).slice(0, 6);
      if (!tasks.length) throw new Error('Tulis satu sub-tugas per baris (maksimal 6).');
      // Models give made-up names, one for each task ("Penulis Kelebihan,Penulis Kekurangan"): such a name is the role.
      const team = String(a.agent || '').split(/[,;|]/).map((n) => n.trim()).filter(Boolean).map((n) => {
        try { return pick(state.agents, n, (g) => g.name, 'agen'); } catch (_) { return { name: n.slice(0, 48), role: n.slice(0, 120), instructions: 'Kerjakan sub-tugas ini sesuai peranmu.' }; }
      });
      const r = await A.delegate(tasks, { agents: team, run: 'parent' });
      if (r.error) throw new Error(r.error);
      return {
        card: { input: { action: 'delegate', tugas: tasks }, output: { ok: r.workers.some((w) => w.status === 'COMPLETED'), ms: r.ms, changed: r.changed, commands: r.commands, agen: r.workers.map((w) => `${w.subagent} · ${w.model} · ${w.status} · ${w.tools.length} alat`), alat: r.workers.some((w) => w.tools.length) ? r.workers.flatMap((w, i) => w.tools.map((t) => `[${i + 1}] ${t}`)).slice(0, 60) : undefined } },
        model: r.workers.map((w, i) => `[${i + 1}] ${w.subagent} (${w.model}) ${w.status}\nTugas: ${w.task}\nAlat yang dijalankan: ${w.tools.length ? w.tools.slice(0, 20).join(' | ').slice(0, 1500) : 'tidak ada'}\n${(w.result || w.error || '').slice(0, 9000)}`).join('\n\n')
      };
    },

    // ---- skills, memory, vault
    skill_list() { const l = state.skills.map((s, i) => `${i + 1}. ${s.enabled ? 'aktif' : 'nonaktif'} · ${s.name}: ${s.body}`); return ok({ action: 'skill_list' }, { skill: l.map((x) => x.slice(0, 160)) }, l.join('\n') || '(belum ada skill)'); },
    skill_save(a, body) {
      const name = String(a.name || '').trim().slice(0, 48);
      if (!name || !body) throw new Error('Isi name="…" dan tulis aturannya di dalam tag.');
      const r = upsertLearnedSkill(name, body, 'auto');
      return ok({ action: 'skill_save', name }, { skill: r.skill.name, versi: r.skill.version, aksi: r.action === 'created' ? 'dibuat' : 'diperbarui' }, `skill "${r.skill.name}" v${r.skill.version} ${r.action === 'created' ? 'dibuat' : 'diperbarui'} dan aktif di semua percakapan`);
    },
    memory_list() { const l = state.memories.map((m, i) => `${i + 1}. ${m.text}`); return ok({ action: 'memory_list' }, { memori: l.slice(0, 40) }, l.join('\n') || '(belum ada memori)'); },
    async memory_delete(a, body) {
      const m = pick(state.memories, body || a.id, (x) => x.text, 'memori');
      await allow('Hapus memori', m.text);
      await window.pzMemory.remove(m.id);
      return ok({ action: 'memory_delete' }, { dihapus: m.text }, `memori dihapus: ${m.text}`);
    },
    vault_search(a, body) {
      const q = body || a.query || '';
      if (!q) throw new Error('Tulis pertanyaannya di dalam tag.');
      if (!ragVaultState.docs.length) return ok({ action: 'vault_search', query: q }, { hasil: 0 }, 'Knowledge Vault masih kosong. Tambahkan dokumen dengan action="vault_add" path="…".');
      const hits = retrieveRagChunks(q, 6);
      return ok({ action: 'vault_search', query: q }, { hasil: hits.length, sumber: hits.map((h) => `${h.docName} #${h.chunkIdx + 1}`) }, hits.map((h) => `[${h.docName} #${h.chunkIdx + 1}] ${h.text}`).join('\n\n') || `tidak ada bagian yang cocok di ${ragVaultState.docs.length} dokumen: ${ragVaultState.docs.map((d) => d.name).slice(0, 30).join(', ')}`);
    },
    async vault_add(a, body) {
      const path = a.path || '';
      if (!path && !(a.name && body)) throw new Error('Sebutkan path="…" file, atau name="…" dengan teks di dalam tag.');
      if (path) perm('fileSystem', 'Akses File & Folder');
      const text = path ? await window.pzDocs.readPath(path) : body;
      const doc = addDocumentToVault(a.name || path.split(/[\\/]/).pop(), text);
      if (!doc) throw new Error('Dokumen kosong atau terlalu pendek untuk diindeks.');
      return ok({ action: 'vault_add', path }, { dokumen: doc.name, bagian: doc.chunks.length }, `"${doc.name}" masuk Knowledge Vault (${doc.chunks.length} bagian, ${text.length} karakter)`);
    },

    // ---- show something
    open(a, body) {
      const what = String(a.panel || body || '').toLowerCase().trim();
      const extra = { pet: () => { const b = document.getElementById('pet-panel'); if (b.classList.contains('hidden')) document.getElementById('toggle-pet-panel-btn').click(); }, voice: () => openVoiceStudioModal(), sketch: () => document.getElementById('open-sketch-btn').click(), projects: () => document.getElementById('open-projects-modal-btn').click(), remote: () => { switchView('model'); switchModelSubtab('remote'); }, localai: () => { switchView('model'); switchModelSubtab('localai'); }, telemetry: () => { switchView('model'); switchModelSubtab('telemetry'); }, skills: () => { switchView('toolkit'); switchToolkitTab('catalog'); } };
      if (Object.hasOwn(extra, what)) extra[what](); else if (PANELS[what]) { switchView('chat'); if (what === 'browser') pzEnsureBrowserLoaded(); openRightDrawer(PANELS[what], true); } else if (VIEWS[what]) switchView(VIEWS[what]);
      else throw new Error(`Panel "${what}" tidak dikenal. Pilihan: ${[...Object.keys(PANELS), ...Object.keys(VIEWS), ...Object.keys(extra)].join(', ')}.`);
      return ok({ action: 'open', panel: what }, { panel: what }, `panel ${what} ditampilkan ke pengguna`);
    }
  };

  // Names models use for the same thing (seen with real models behind 9Router).
  const ALIAS = { browser_fill: 'browser_type', browser_select: 'browser_type', browser_input: 'browser_type', browser_navigate: 'browser_open', browser_goto: 'browser_open', browser_snapshot: 'browser_read', browser_press: 'browser_click',
    task_complete: 'task_done', task_remove: 'task_delete', cron_create: 'cron_add', cron_remove: 'cron_delete', memory_remove: 'memory_delete', skill_create: 'skill_save', skill_add: 'skill_save', artifact_open: 'artifact', artifact_show: 'artifact' };

  // A sub-agent works at the same time as others: what there is only one of belongs to the main agent.
  const MAIN_ONLY = /^(browser_|delegate$|mission$|app$|open$|chat_(new|open|delete)|settings$|model_use$|agent_use$|compare$|eval_run$)/;
  async function run(c, ctx) {
    const a = { ...(c.attrs || {}) };
    // Models sometimes write type="artifact" or panel-less forms: any attribute that names an action will do.
    const known = (v) => { const s = String(v || '').toLowerCase().trim().replace(/[-. ]/g, '_'); return Object.hasOwn(ALIAS, s) ? ALIAS[s] : s; };
    const action = known(a.action) || Object.values(a).map(known).find((v) => Object.hasOwn(ACTIONS, v)) || '';
    if (a.ref) a.ref = (/\d+/.exec(a.ref) || [a.ref])[0];
    const body = T.internals.trimBody(c.body).trim();
    const fn = Object.hasOwn(ACTIONS, action) ? ACTIONS[action] : null;
    if (!fn) throw new Error(`${action ? `Aksi "${action}" tidak dikenal` : 'Atribut action belum diisi, contoh: <pz_studio action="task_list"/>'}. Pilihan: ${Object.keys(ACTIONS).join(', ')}.`);
    let r;
    try {
      if (ctx && ctx.sub && MAIN_ONLY.test(action)) throw new Error(`Sub-agen tidak memakai "${action}": itu bagian agen utama. Pakai alat lain, atau tulis di jawabanmu apa yang perlu dilakukan.`);
      r = await fn(a, body, action, ctx);
    } catch (e) {
      const msg = String((e && e.message) || e).replace(/^Error invoking remote method '[^']+': (Error: )?/, '');
      r = { card: { input: { action, target: a.path || a.url || a.name || a.ref || body.slice(0, 120) }, output: { ok: false, denied: e && e.denied ? true : undefined, error: msg } }, model: e && e.denied ? 'DITOLAK pengguna' : `ERROR: ${msg}` };
    }
    return { card: { tool: 'studio_action', ...r.card }, model: `pz_studio ${action} -> ${r.model}` };
  }
  window.pzStudio = {
    run,
    get actions() { return Object.keys(ACTIONS); },
    add(more, names) { Object.assign(ACTIONS, more); Object.assign(ALIAS, names || {}); },
    kit: { pick, lines, allow, perm, ok, refreshHub, uid, sleep, webview }
  };
})();
