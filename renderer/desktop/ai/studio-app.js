/**
 * More actions of <pz_studio> (ai/studio.js): the program itself. With these the agent can use what the user can use:
 *
 *   status, settings, model_*            what is set, and changing it
 *   look                                 sees the screen, the built-in browser, this window or a picture (a vision model)
 *   chat_*                               the saved conversations
 *   pet, app                             the companion pet, hiding and showing the window
 *   cron_on/off/run, skill_*, agent_*, vault_*, prompt_*, artifact_*, eval_*, compare, mission
 *   say, notify, copy
 *
 * Never from here, whoever asks: the execution mode (Tanya / Auto / Turbo), the access permissions, API keys and server
 * addresses. Those are the limits the user set for the agent; only the user moves them, in Params.
 */
(function () {
  'use strict';
  const A = window.pzAI;
  const D = window.piluzeroDesktop;
  const S = window.pzStudio;
  if (!A || !D || !S) return;
  const { pick, lines, allow, perm, ok, refreshHub, uid, sleep } = S.kit;
  const T = window.pzAgentTools;
  const isTrue = T.internals.isTrue;
  const $ = (id) => document.getElementById(id);
  const onOff = (v) => (v ? 'on' : 'off');
  const said = (v) => /^(on|true|1|ya|yes|aktif|nyala|hidup)$/i.test(String(v).trim()) ? true : /^(off|false|0|tidak|no|nonaktif|mati)$/i.test(String(v).trim()) ? false : null;
  const day = (ts) => new Date(ts || 0).toLocaleString('id-ID', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });
  /** Things that would change the conversation on the screen wait until the reply that asked for them is finished. */
  function afterReply(fn) { (async () => { while (isStreaming) await sleep(200); try { fn(); } catch (e) { console.error('[studio]', e); } })(); }

  // ---------------------------------------------------------------- settings
  const bool = (get, set) => ({ values: 'on | off', get: () => onOff(get()), set: (v) => { const b = said(v); if (b === null) throw new Error('Nilainya harus on atau off.'); set(b); } });
  const number = (key, min, max, whole) => ({ values: `${min} - ${max}`, get: () => String(state.config[key]), set: (v) => { const n = whole ? parseInt(v, 10) : parseFloat(String(v).replace(',', '.')); if (!(n >= min && n <= max)) throw new Error(`Nilainya harus ${min} sampai ${max}.`); state.config[key] = n; } });
  const choice = (list, get, set) => ({ values: list().join(' | '), get, set: (v) => { const w = String(v).trim().toLowerCase(); const hit = list().find((x) => x.toLowerCase() === w) || list().find((x) => x.toLowerCase().startsWith(w)); if (!w || !hit) throw new Error(`Pilihan: ${list().join(', ')}.`); set(hit); } });
  const tool = (key) => bool(() => state.tools[key] !== false, (b) => { state.tools[key] = b; });
  const SETTINGS = {
    theme: { label: 'tema', ...choice(() => ['light', 'dark'], () => state.theme || 'light', (v) => applyTheme(v)) },
    language: { label: 'bahasa aplikasi dan jawaban', ...choice(() => Object.keys(I18N), () => state.lang || 'id', (v) => applyLanguage(v, true)) },
    mascot: { label: 'wujud Sang Penjaga', ...choice(() => GUARDIAN_SKINS.slice(), () => localStorage.getItem('piluzero_guardian_skin') || 'automaton', (v) => setGuardianSkin(v)) },
    sound: { label: 'efek suara', ...bool(() => state.soundEnabled, (b) => { if (b !== !!state.soundEnabled) $('toggle-sound-btn').click(); }) },
    focus_mode: { label: 'mode fokus (sidebar disembunyikan)', ...bool(() => state.focusMode, (b) => { if (b !== !!state.focusMode) toggleFocusMode(); }) },
    persona: { label: 'persona', ...choice(() => PERSONA_PRESETS.map((p) => p.id), () => state.config.activePersona, (v) => { state.config.activePersona = v; state.config.systemPrompt = PERSONA_PRESETS.find((p) => p.id === v).prompt; }) },
    system_prompt: { label: 'system prompt', values: 'teks, ditulis di dalam tag', big: true, get: () => state.config.systemPrompt, set: (v) => { if (!v.trim()) throw new Error('Tulis teksnya di dalam tag.'); state.config.systemPrompt = v.trim(); } },
    temperature: { label: 'temperature', ...number('temperature', 0, 2) },
    top_p: { label: 'top-p', ...number('topP', 0.1, 1) },
    max_tokens: { label: 'max tokens', ...number('maxTokens', 256, 8192, true) },
    streaming: { label: 'streaming jawaban', ...bool(() => state.config.streaming, (b) => { state.config.streaming = b; }) },
    fallback_chain: { label: 'model cadangan (dipisah koma)', values: 'id model, id model', get: () => state.config.fallbackChain || '(kosong)', set: (v) => { state.config.fallbackChain = v.split(',').map((x) => x.trim()).filter(Boolean).join(', '); } },
    auto_context: { label: 'pilih skill otomatis', ...tool('autoContextSkill') },
    auto_learn: { label: 'belajar skill otomatis', ...tool('autoLearn') },
    skills: { label: 'pakai skill', ...tool('skills') },
    memory: { label: 'pakai memori', ...tool('memory') },
    vault: { label: 'pakai Knowledge Vault', ...tool('ragVault') },
    reasoning: { label: 'tampilkan jejak berpikir', ...tool('reasoning') },
    // A protection: the agent may switch it on, only the user switches it off.
    pii_shield: { label: 'sensor data pribadi di pesan', ...bool(() => state.tools.piiShield, (b) => { if (!b) throw new Error('Sensor data pribadi hanya bisa dimatikan pengguna sendiri (tombol Alat di kotak pesan).'); state.tools.piiShield = true; }) },
    voice_reply: { label: 'jawaban suara dibacakan', ...bool(() => $('voice-autospeak-chk').checked, (b) => { if (b !== $('voice-autospeak-chk').checked) $('voice-autospeak-chk').click(); }) },
    voice_rate: { label: 'kecepatan bicara', values: '0.5 - 2', get: () => String(voiceRate), set: (v) => { const n = parseFloat(String(v).replace(',', '.')); if (!(n >= 0.5 && n <= 2)) throw new Error('Nilainya harus 0.5 sampai 2.'); const r = $('voice-rate-range'); r.value = n; r.dispatchEvent(new Event('input', { bubbles: true })); } }
  };
  const SET_ALIAS = { tema: 'theme', bahasa: 'language', lang: 'language', suara: 'sound', audio: 'sound', suhu: 'temperature', temp: 'temperature', topp: 'top_p', maxtokens: 'max_tokens', max_token: 'max_tokens', skin: 'mascot', maskot: 'mascot', stream: 'streaming', fallback: 'fallback_chain', prompt: 'system_prompt', rag: 'vault', fokus: 'focus_mode', focus: 'focus_mode' };
  const LOCKED = /exec|mode_eksekusi|turbo|izin|permission|akses|api_?key|token$|endpoint|url|provider|password/i;
  function showSettings() { try { renderParamsDrawer(); renderToolsPopover(); updateContextMeter(); renderSdkSnippet(); } catch (_) {} }
  const settingLine = ([k, s]) => `${k} = ${String(s.get()).replace(/\s+/g, ' ').slice(0, 160)} · ${s.label} (${s.values})`;

  // ---------------------------------------------------------------- looking
  async function shrink(url) { // at most 1600 px: enough to read a screen, small enough to send
    const img = new Image();
    await new Promise((r, x) => { img.onload = r; img.onerror = () => x(new Error('Gambar tidak bisa dibuka.')); img.src = url; });
    const k = Math.min(1, 1600 / Math.max(img.naturalWidth, img.naturalHeight));
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(img.naturalWidth * k)); c.height = Math.max(1, Math.round(img.naturalHeight * k));
    const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.drawImage(img, 0, 0, c.width, c.height);
    return { url: c.toDataURL('image/jpeg', 0.85), size: `${img.naturalWidth}x${img.naturalHeight}` };
  }
  /** The chat's model when it can see, otherwise the first model of the same server that can. */
  function eyes() {
    const c = state.config;
    const preset = getAllProviders().find((p) => p.id === c.provider);
    if (c.provider === 'webgpu' || (preset && preset.protocol === 'anthropic')) throw new Error('Koneksi ini belum mendukung gambar. Pakai model penglihatan lewat 9Router, Ollama, atau API OpenAI-compatible.');
    const info = A.modelInfo(c.activeModel);
    const others = (state.models || []).filter((m) => m.vision && m.id !== c.activeModel && (!m.pzProvider || m.pzProvider === c.provider));
    const list = [...(!info || info.vision ? [c.activeModel] : []), ...others.filter((m) => m.owner === 'combo').map((m) => m.id), ...others.filter((m) => m.owner !== 'combo').map((m) => m.id)].slice(0, 3);
    if (!list.length) throw new Error(`Model ${c.activeModel} tidak bisa membaca gambar dan server ini tidak punya model penglihatan.`);
    return list;
  }
  /** One member of a combo may need 45 s for a picture (measured) while the next model needs 4: that one starts after 10 s. */
  async function see(url, question) {
    const pic = await shrink(url);
    const models = eyes();
    const stop = new AbortController();
    const b = $('stop-stream-btn'); const onStop = () => stop.abort();
    b.addEventListener('click', onStop);
    const limit = setTimeout(onStop, 120000);
    const one = async (model) => {
      const r = await A.complete([{ role: 'user', content: [
        { type: 'text', text: `${question || 'Jelaskan apa yang terlihat di gambar ini.'}\n\nJawab hanya dari yang benar-benar terlihat. Salin tulisan, angka, dan pesan error persis seperti di gambar. Bila ada yang tidak terbaca, katakan begitu.` },
        { type: 'image_url', image_url: { url: pic.url } }] }], { model, minTokens: 2048, signal: stop.signal });
      const text = String(r.content || '').trim();
      if (!text || /\b(no|not|tidak ada|belum ada)\b[^.\n]{0,40}\b(image|picture|gambar)\b[^.\n]{0,30}\b(attached|provided|terlampir|dilampirkan|disertakan|diterima)\b/i.test(text)) throw new Error(`${r.usedModel || model} tidak menerima gambarnya`);
      return { text, model: r.usedModel || model, size: pic.size };
    };
    let timer = 0;
    try {
      return await new Promise((resolve, reject) => {
        let next = 0; let open = 0; let last = null;
        const start = () => {
          clearTimeout(timer);
          if (next >= models.length || stop.signal.aborted) return;
          open++;
          one(models[next++]).then(resolve, (e) => { last = e; open--; if (next < models.length && !stop.signal.aborted) start(); else if (!open) reject(new Error(stop.signal.aborted && !streamCancelFlag ? 'Model penglihatan tidak menjawab dalam 2 menit.' : streamCancelFlag ? 'Dihentikan.' : `Tidak ada model yang berhasil membaca gambarnya (${String((last && last.message) || last).slice(0, 160)}).`)); });
          timer = setTimeout(start, 10000);
        };
        start();
      });
    } finally { clearTimeout(timer); clearTimeout(limit); b.removeEventListener('click', onStop); stop.abort(); }
  }

  // ---------------------------------------------------------------- conversations
  const threads = () => state.threads.slice().sort((a, b) => (b.pinned ? 1 : 0) - (a.pinned ? 1 : 0) || b.updatedAt - a.updatedAt);
  const threadLine = (t, i) => `${i + 1}. ${t.title}${t.id === state.activeThreadId ? ' (sedang dibuka)' : ''}${t.pinned ? ' · disematkan' : ''} · ${t.messages.length} pesan · ${day(t.updatedAt)}`;
  const thread = (want) => (String(want || '').trim() ? pick(threads(), want, (t) => t.title, 'percakapan') : getActiveThread());
  const talk = (t, n) => t.messages.slice(-(n || 1000)).map((m) => `${m.role === 'user' ? 'PENGGUNA' : 'ASISTEN'}${m.ts ? ' (' + day(m.ts) + ')' : ''}: ${m.content || ''}`).join('\n\n');
  const showThreads = () => { safeSave(state); renderSidebarThreads(); renderChat(); };

  const flip = (list, what, nameOf, key) => (a, body, action) => {
    const on = /_on$/.test(action);
    const x = pick(list(), body || a.name || a.id, nameOf, what);
    x[key] = on;
    refreshHub();
    return ok({ action, name: nameOf(x) }, { [what]: nameOf(x), status: on ? 'aktif' : 'nonaktif' }, `${what} "${nameOf(x)}" sekarang ${on ? 'aktif' : 'nonaktif'}`);
  };
  const cronFlip = flip(() => state.crons, 'jadwal', (c) => c.name, 'enabled');
  const skillFlip = flip(() => state.skills, 'skill', (s) => s.name, 'enabled');
  const remove = (key, what, nameOf, title) => async (a, body, action) => {
    const gone = lines(body || a.name || a.id).map((w) => pick(state[key], w, nameOf, what));
    if (!gone.length) throw new Error(`Sebutkan nomor atau nama ${what}.`);
    await allow(title, gone.map(nameOf).join('\n'), true);
    state[key] = state[key].filter((x) => !gone.includes(x));
    refreshHub();
    return ok({ action }, { dihapus: gone.map(nameOf) }, `${what} dihapus: ${gone.map(nameOf).join('; ')}`);
  };

  const ACTIONS = {
    // ---- the program
    async status() {
      const info = await D.getAppInfo().catch(() => ({}));
      const up = await D.update.status().catch(() => null);
      const c = state.config; const p = getSystemPermissions();
      const t = [
        `PILUSZERO v${info.version || '?'}${up && up.last && up.last.type === 'available' ? ` · update tersedia: v${(up.last.data || {}).version || '?'}` : ''}`,
        `model: ${c.activeModel || '(belum ada)'} · provider: ${c.provider} · ${state.models.length} model tersedia · cadangan: ${c.fallbackChain || '(tidak ada)'}`,
        `mode eksekusi: ${state.execMode || 'auto'} · izin: file ${onOff(p.fileSystem)}, internet ${onOff(p.externalBrowser)}, perangkat ${onOff(p.deviceControl)} (hanya pengguna yang bisa mengubahnya)`,
        `percakapan: ${state.threads.length} · tugas: ${state.tasks.filter((x) => !x.done).length} belum selesai dari ${state.tasks.length} · jadwal aktif: ${state.crons.filter((x) => x.enabled).length} · skill aktif: ${state.skills.filter((x) => x.enabled).length} · agen: ${state.agents.length} · memori: ${state.memories.length} · dokumen Vault: ${ragVaultState.docs.length} · artifact: ${state.artifacts.length}`,
        `tampilan: ${state.activeView} · tema ${state.theme} · bahasa ${state.lang || 'id'} · pet: ${petState.visible ? `${petState.form}, mode ${petState.mode}${petState.away ? ', sedang di desktop' : ''}` : 'mati'}`
      ];
      return ok({ action: 'status' }, { ringkasan: t }, t.join('\n'));
    },
    async settings(a, body) {
      const raw = String(a.name || a.key || '').trim().toLowerCase().replace(/[-\s]+/g, '_');
      if (!raw) { const l = Object.entries(SETTINGS).map(settingLine); return ok({ action: 'settings' }, { setelan: l }, l.join('\n') + '\nMengubah: <pz_studio action="settings" name="theme" value="dark"/>'); }
      const name = SET_ALIAS[raw] || raw;
      const s = Object.hasOwn(SETTINGS, name) ? SETTINGS[name] : null;
      if (!s) throw new Error(LOCKED.test(raw) ? `"${raw}" hanya bisa diubah pengguna sendiri (Params atau Providers & Deploy). Jelaskan ke pengguna di mana menggantinya; jangan mencari jalan lain.` : `Setelan "${raw}" tidak ada. Pilihan: ${Object.keys(SETTINGS).join(', ')}.`);
      const value = a.value !== undefined && a.value !== '' ? String(a.value) : body;
      if (value === '') return ok({ action: 'settings', name }, { nilai: s.get() }, settingLine([name, s]));
      const old = String(s.get());
      await allow('Ubah setelan PILUSZERO', `${s.label}: ${old.slice(0, 300)}\nmenjadi: ${value.slice(0, 1500)}`, !!s.big);
      s.set(value);
      safeSave(state); showSettings();
      const now = String(s.get());
      return ok({ action: 'settings', name }, { sebelum: old.slice(0, 200), sekarang: now.slice(0, 200) }, `${s.label}: "${old.slice(0, 200)}" -> "${now.slice(0, 200)}" (tersimpan)`);
    },
    model_list(a, body) {
      const q = body || a.query || a.name || '';
      const found = q ? window.pzModelMenu.search(q) : state.models.slice();
      const l = found.slice(0, 60).map((m) => `${m.id}${m.id === state.config.activeModel ? ' (AKTIF)' : ''}${m.owner === 'combo' ? ' · combo' : ''}${m.ctx ? ` · konteks ${Math.round(m.ctx / 1000)}K` : ''}${m.vision ? ' · gambar' : ''}${m.reasoning ? ' · reasoning' : ''}`);
      return ok({ action: 'model_list', query: q }, { ditemukan: found.length, model: l.slice(0, 20) }, `${found.length} model${q ? ` untuk "${q}"` : ''}${found.length > 60 ? ' (60 pertama; persempit dengan kata kunci di dalam tag)' : ''}\n${l.join('\n') || '(tidak ada)'}`);
    },
    async model_use(a, body) {
      const id = String(a.model || a.name || a.id || body || '').trim();
      const m = state.models.find((x) => x.id === id) || state.models.find((x) => x.id.toLowerCase() === id.toLowerCase());
      if (!m) { const near = window.pzModelMenu.search(id).slice(0, 8).map((x) => x.id); throw new Error(`Model "${id}" tidak ada di daftar.${near.length ? ' Mirip: ' + near.join(', ') : ''}`); }
      const old = state.config.activeModel;
      await allow('Ganti model aktif', `${old} -> ${m.id}`);
      window.pzModelMenu.pick(m.id);
      return ok({ action: 'model_use', name: m.id }, { sebelum: old, sekarang: state.config.activeModel }, `model aktif: ${state.config.activeModel} (sebelumnya ${old}). Berlaku mulai pesan berikutnya.`);
    },
    async look(a, body) {
      let target = String(a.target || '').toLowerCase().trim();
      const path = a.path || '';
      const question = body || a.question || '';
      if (path) target = 'gambar';
      let url = '';
      if (path) {
        perm('fileSystem', 'Akses File & Folder');
        const type = (/\.(png|jpe?g|gif|webp|bmp|svg|ico|avif)$/i.exec(path) || [])[1];
        if (!type) throw new Error('look path="…" hanya untuk gambar (png, jpg, gif, webp, bmp, svg). File lain dibaca dengan pz_read.');
        const bytes = new Uint8Array(await D.readBytes(path));
        const t = type.toLowerCase();
        url = URL.createObjectURL(new Blob([bytes], { type: 'image/' + ({ jpg: 'jpeg', svg: 'svg+xml', ico: 'x-icon' }[t] || t) }));
      } else if (/^(browser|web|halaman)/.test(target)) {
        perm('externalBrowser', 'Browser & Internet');
        target = 'browser';
        const w = S.kit.webview();
        if ($('browser-drawer').classList.contains('hidden')) { openRightDrawer('browser', true); await sleep(600); } // a closed panel has nothing to photograph
        url = await D.capture('browser', w.getWebContentsId());
      } else if (/^(app|piluszero|aplikasi|studio|jendela)/.test(target)) { target = 'app'; url = await D.capture('app'); } else if (!target || /^(screen|layar|desktop|monitor)/.test(target)) {
        target = 'screen';
        perm('deviceControl', 'Operasi & Kontrol Device');
        await allow('Lihat layar', 'Tangkapan layar komputermu dikirim ke model AI yang sedang dipakai.', true);
        url = await D.capture('screen');
      } else throw new Error('target harus screen, browser, atau app; untuk file gambar pakai path="…".');
      try {
        const r = await see(url, question);
        return ok({ action: 'look', target, path: path || undefined }, { gambar: r.size, model: r.model, terlihat: r.text.slice(0, 600) }, `melihat ${path || target} (${r.size}) lewat ${r.model}:\n${r.text}`);
      } finally { if (url.startsWith('blob:')) URL.revokeObjectURL(url); }
    },
    async app(a, body) {
      const what = String(a.do || a.state || a.value || body || '').toLowerCase().trim();
      if (/^(hide|sembunyi|minimi)/.test(what)) { window.pzPet.hideApp(); return ok({ action: 'app', name: 'hide' }, { jendela: 'disembunyikan' }, 'Jendela PILUSZERO disembunyikan; pet dan mini chat tetap di desktop, jadi pengguna masih membaca jawabanmu di sana.'); }
      if (/^(show|tampil|buka|muncul)/.test(what)) { window.pzPet.showApp(); return ok({ action: 'app', name: 'show' }, { jendela: 'ditampilkan' }, 'Jendela PILUSZERO ditampilkan.'); }
      throw new Error('Isi do="hide" atau do="show".');
    },
    pet(a, body) {
      const P = petState; const C = window.pzPetArt.CATALOG;
      const want = a.state !== undefined ? said(a.state) : a.on !== undefined ? said(a.on) : null;
      if (a.form) {
        const w = a.form.toLowerCase().replace(/[^a-z]/g, '');
        const id = Object.keys(C).find((k) => k === w || C[k].name.toLowerCase().replace(/[^a-z]/g, '') === w);
        if (!id) throw new Error(`Wujud "${a.form}" tidak ada. Pilihan: ${Object.entries(C).map(([k, v]) => `${k} (${v.name})`).join(', ')}.`);
        P.form = id; P.visible = true;
      }
      if (a.mode) {
        const m = { patrol: 'patrol', jalan: 'patrol', follow: 'follow', ikuti: 'follow', dock: 'dock', diam: 'dock' }[a.mode.toLowerCase().trim()];
        if (!m) throw new Error('Mode pet: patrol, follow, atau dock.');
        P.mode = m; P.visible = true;
      }
      if (want !== null) P.visible = want; else if (body) P.visible = true;
      window.pzPet.changed();
      if (P.visible && body) window.pzPet.say(body, 8000);
      const now = P.visible ? `aktif: ${C[P.form].name}, mode ${P.mode}${P.away ? ', di desktop' : ', di dalam aplikasi'}` : 'mati';
      return ok({ action: 'pet', name: P.form }, { pet: now, berkata: body || undefined }, `pet ${now}${body && P.visible ? `; berkata: "${body.slice(0, 160)}"` : ''}`);
    },
    say(a, body) {
      const text = body || a.text || '';
      if (!text) throw new Error('Tulis teksnya di dalam tag.');
      if (!('speechSynthesis' in window) || !speechSynthesis.getVoices().length) throw new Error('Windows di komputer ini tidak punya suara untuk membaca teks.');
      speakTextAloud(text);
      return ok({ action: 'say' }, { dibacakan: text.slice(0, 200) }, `dibacakan lewat speaker: "${text.slice(0, 200)}"${text.length > 700 ? ' (700 karakter pertama)' : ''}`);
    },
    notify(a, body) {
      const text = body || a.text || '';
      if (!text) throw new Error('Tulis isi notifikasinya di dalam tag.');
      const n = new Notification(a.title || 'PILUSZERO', { body: text.slice(0, 300) });
      n.onclick = () => window.pzPet.showApp();
      window.pzPet.say(text, 8000);
      return ok({ action: 'notify', name: a.title || '' }, { notifikasi: text.slice(0, 200) }, 'notifikasi Windows dikirim');
    },
    async copy(a, body) {
      const text = body || a.text || '';
      if (!text) throw new Error('Tulis teksnya di dalam tag.');
      await D.copyText(text);
      return ok({ action: 'copy' }, { karakter: text.length }, `${text.length} karakter disalin ke clipboard`);
    },

    // ---- conversations
    chat_list() { const l = threads().map(threadLine); return ok({ action: 'chat_list' }, { percakapan: l.slice(0, 40) }, l.slice(0, 200).join('\n')); },
    chat_search(a, body) {
      const q = String(body || a.query || '').toLowerCase().trim();
      if (!q) throw new Error('Tulis kata yang dicari di dalam tag.');
      const hits = [];
      threads().forEach((t, i) => t.messages.forEach((m) => { const s = String(m.content || ''); const at = s.toLowerCase().indexOf(q); if (at >= 0 && hits.length < 40) hits.push(`[${i + 1}. ${t.title}] ${m.role === 'user' ? 'pengguna' : 'asisten'}: …${s.slice(Math.max(0, at - 120), at + q.length + 200).replace(/\s+/g, ' ')}…`); }));
      return ok({ action: 'chat_search', query: q }, { ditemukan: hits.length }, hits.join('\n') || `tidak ada percakapan yang memuat "${q}"`);
    },
    chat_read(a, body) { const t = thread(body || a.id || a.name); const s = talk(t, Number(a.last) || 0); return ok({ action: 'chat_read', name: t.title }, { percakapan: t.title, pesan: t.messages.length }, `percakapan "${t.title}" (${t.messages.length} pesan)\n${s.length > 24000 ? '(bagian awal dipotong)\n' + s.slice(-24000) : s || '(kosong)'}`); },
    chat_new(a, body) {
      const t = { id: 'thr_' + Date.now(), title: (a.title || body || 'Sesi Baru').slice(0, 60), updatedAt: Date.now(), pinned: false, messages: [] };
      state.threads.unshift(t);
      safeSave(state); renderSidebarThreads();
      afterReply(() => { state.activeThreadId = t.id; switchView('chat'); showThreads(); });
      return ok({ action: 'chat_new', name: t.title }, { percakapan: t.title }, `percakapan baru "${t.title}" dibuat; dibuka setelah jawaban ini selesai`);
    },
    chat_open(a, body) {
      const t = thread(body || a.id || a.name);
      afterReply(() => { state.activeThreadId = t.id; switchView('chat'); showThreads(); });
      return ok({ action: 'chat_open', name: t.title }, { percakapan: t.title }, `percakapan "${t.title}" dibuka setelah jawaban ini selesai`);
    },
    chat_rename(a, body) {
      const title = String(a.title || body || '').replace(/\s+/g, ' ').trim().slice(0, 80);
      if (!title) throw new Error('Tulis judul barunya: title="…" (id="nomor" untuk percakapan lain).');
      const t = thread(a.id || a.name); const old = t.title;
      t.title = title;
      safeSave(state); renderSidebarThreads();
      return ok({ action: 'chat_rename', name: title }, { sebelum: old, sekarang: title }, `"${old}" -> "${title}"`);
    },
    chat_pin(a, body) { const t = thread(body || a.id || a.name); t.pinned = a.state !== undefined ? !!said(a.state) : true; safeSave(state); renderSidebarThreads(); return ok({ action: 'chat_pin', name: t.title }, { disematkan: t.pinned }, `"${t.title}" ${t.pinned ? 'disematkan' : 'dilepas'}`); },
    async chat_delete(a, body) {
      const want = lines(body || a.id || a.name);
      if (!want.length) throw new Error('Sebutkan nomor atau judul percakapan.');
      const all = threads();
      const gone = [...new Set(want.map((w) => pick(all, w, (t) => t.title, 'percakapan')))];
      if (gone.some((t) => t.id === state.activeThreadId)) throw new Error('Percakapan yang sedang dibuka tidak bisa dihapus dari dalamnya. Buka percakapan lain dulu.');
      await allow('Hapus percakapan (tidak bisa dibatalkan)', gone.map((t) => `${t.title} · ${t.messages.length} pesan`).join('\n'), true);
      state.threads = state.threads.filter((t) => !gone.includes(t));
      safeSave(state); renderSidebarThreads();
      return ok({ action: 'chat_delete' }, { dihapus: gone.map((t) => t.title) }, `${gone.length} percakapan dihapus: ${gone.map((t) => t.title).join('; ')}`);
    },
    async chat_export(a, body) {
      perm('fileSystem', 'Akses File & Folder');
      if (!a.path) throw new Error('Sebutkan path="C:\\…\\percakapan.md".');
      const t = thread(a.id || a.name || body);
      const res = await D.writeFile(a.path, `# ${t.title}\n\n${t.messages.map((m) => `## ${m.role === 'user' ? 'Pengguna' : 'Sang Penjaga'}\n\n${m.content || ''}`).join('\n\n')}\n`, { confirm: true });
      if (!res || !res.ok) throw Object.assign(new Error((res && res.error) || 'gagal menulis file'), { denied: !!(res && res.denied) });
      return ok({ action: 'chat_export', path: res.path }, { file: res.path, byte: res.bytes, changed: 1 }, `percakapan "${t.title}" disimpan ke ${res.path} (${res.bytes} byte)`);
    },

    // ---- Agent Hub
    task_undo(a, body) { const t = lines(body || a.id || a.text).map((w) => pick(state.tasks, w, (x) => x.text, 'tugas')); if (!t.length) throw new Error('Sebutkan nomor atau teks tugas.'); t.forEach((x) => { x.done = false; }); refreshHub(); return ok({ action: 'task_undo' }, { dibuka: t.map((x) => x.text) }, `dibuka lagi: ${t.map((x) => x.text).join('; ')}`); },
    cron_on: cronFlip, cron_off: cronFlip,
    async cron_run(a, body) {
      const c = pick(state.crons, body || a.name || a.id, (x) => x.name, 'jadwal');
      afterReply(() => A.runCron(c, 'agen')); // a cron job waits for the running reply, so waiting for it here would never end
      return ok({ action: 'cron_run', name: c.name }, { jadwal: c.name }, `jadwal "${c.name}" dijalankan begitu jawaban ini selesai; hasilnya masuk ke percakapan "Cron · ${c.name}"`);
    },
    skill_on: skillFlip, skill_off: skillFlip,
    skill_delete: remove('skills', 'skill', (s) => s.name, 'Hapus skill'),
    agent_use(a, body) {
      const w = String(body || a.name || a.id || '').trim();
      if (/^(none|tidak|kosong|default|off|-)$/i.test(w)) { state.activeAgentId = null; refreshHub(); setAgentMood('idle'); return ok({ action: 'agent_use' }, { agen: '(tidak ada)' }, 'tidak ada agen khusus yang aktif'); }
      const g = pick(state.agents, w, (x) => x.name, 'agen');
      state.activeAgentId = g.id; refreshHub();
      return ok({ action: 'agent_use', name: g.name }, { agen: g.name }, `agen aktif: ${g.name} (${g.role}). Berlaku mulai pesan berikutnya.`);
    },
    agent_delete: async (a, body, action) => { const r = await remove('agents', 'agen', (g) => g.name, 'Hapus agen')(a, body, action); if (!state.agents.some((g) => g.id === state.activeAgentId)) state.activeAgentId = null; safeSave(state); return r; },
    vault_list() { const l = ragVaultState.docs.map((d, i) => `${i + 1}. ${d.name} · ${d.chunks.length} bagian`); return ok({ action: 'vault_list' }, { dokumen: l }, l.join('\n') || '(Knowledge Vault kosong)'); },
    async vault_delete(a, body) {
      const d = pick(ragVaultState.docs, body || a.name || a.id, (x) => x.name, 'dokumen');
      await allow('Hapus dokumen dari Vault', d.name, true);
      ragVaultState.docs = ragVaultState.docs.filter((x) => x !== d);
      deleteVaultDocFromDB(d.id); renderVaultUI();
      return ok({ action: 'vault_delete', name: d.name }, { dihapus: d.name }, `"${d.name}" dihapus dari Knowledge Vault (file aslinya tidak disentuh)`);
    },
    prompt_list() { const l = state.prompts.map((p, i) => `${i + 1}. ${p.name}: ${p.body}`); return ok({ action: 'prompt_list' }, { prompt: l.map((x) => x.slice(0, 160)) }, l.join('\n') || '(kosong)'); },
    prompt_save(a, body) {
      const name = String(a.name || '').trim().slice(0, 60);
      if (!name || !body) throw new Error('Isi name="…" dan tulis isi prompt di dalam tag.');
      const old = state.prompts.find((p) => p.name.toLowerCase() === name.toLowerCase());
      if (old) old.body = body; else state.prompts.unshift({ id: uid('pr'), name, body });
      safeSave(state); try { renderPromptLibrary(); } catch (_) {}
      return ok({ action: 'prompt_save', name }, { prompt: name }, `prompt "${name}" ${old ? 'diperbarui' : 'disimpan'} di Prompt Library`);
    },

    // ---- artifacts
    artifact_list() { const l = state.artifacts.map((x, i) => `${i + 1}. ${x.title} · ${x.lang}${x.id === state.activeArtifactId ? ' · sedang tampil' : ''} · ${String(x.code || '').length} karakter`); return ok({ action: 'artifact_list' }, { artifact: l }, l.join('\n') || '(belum ada artifact)'); },
    async artifact_save(a, body) {
      perm('fileSystem', 'Akses File & Folder');
      if (!a.path) throw new Error('Sebutkan path="C:\\…\\nama.html".');
      const x = a.id || a.name || body ? pick(state.artifacts, a.id || a.name || body, (y) => y.title, 'artifact') : state.artifacts.find((y) => y.id === state.activeArtifactId) || state.artifacts[0];
      if (!x) throw new Error('Belum ada artifact.');
      const res = await D.writeFile(a.path, x.code, { confirm: true });
      if (!res || !res.ok) throw Object.assign(new Error((res && res.error) || 'gagal menulis file'), { denied: !!(res && res.denied) });
      return ok({ action: 'artifact_save', path: res.path }, { file: res.path, byte: res.bytes, changed: 1 }, `artifact "${x.title}" disimpan ke ${res.path} (${res.bytes} byte)`);
    },

    // ---- models side by side, tests, missions
    async compare(a, body) {
      const ids = String(a.models || a.model || '').split(',').map((x) => x.trim()).filter(Boolean).slice(0, 4);
      if (!body || ids.length < 2) throw new Error('Isi models="model A, model B" (2 sampai 4) dan tulis prompt-nya di dalam tag.');
      const unknown = ids.filter((id) => !state.models.some((m) => m.id === id));
      if (unknown.length) throw new Error(`Model tidak dikenal: ${unknown.join(', ')}. Cari dengan action="model_list".`);
      const stop = A.stopSignal();
      const out = await Promise.all(ids.map(async (model) => {
        const t0 = performance.now();
        try { const r = await A.complete([{ role: 'system', content: buildEffectiveSystemPrompt() + A.NO_TOOLS }, { role: 'user', content: body }], { model, signal: stop.signal }); return { model, ms: Math.round(performance.now() - t0), text: String(r.content || '').trim() || '(kosong)', by: r.usedModel }; } catch (e) { return { model, ms: Math.round(performance.now() - t0), text: 'GAGAL: ' + ((e && e.message) || e), bad: true }; }
      }));
      stop.done();
      return { card: { input: { action: 'compare', models: ids }, output: { ok: out.some((x) => !x.bad), hasil: out.map((x) => `${x.model} · ${(x.ms / 1000).toFixed(1)} dtk · ${x.text.replace(/\s+/g, ' ').slice(0, 120)}`) } }, model: out.map((x) => `[${x.model}${x.by && x.by !== x.model ? ' dijawab ' + x.by : ''}] ${(x.ms / 1000).toFixed(1)} detik\n${x.text.slice(0, 8000)}`).join('\n\n') };
    },
    eval_list() { const l = state.evalSuite.map((e, i) => `${i + 1}. ${e.name} · ${e.status || 'belum dijalankan'}${e.latencyMs ? ` · ${e.latencyMs} ms` : ''} · prompt: ${e.prompt.slice(0, 120)} · harus memuat: ${e.expect || '-'}`); return ok({ action: 'eval_list' }, { tes: l.slice(0, 30) }, l.join('\n') || '(belum ada tes)'); },
    eval_add(a, body) {
      if (!a.name || !body) throw new Error('Isi name="…", expect="kata, kata" dan tulis prompt-nya di dalam tag.');
      state.evalSuite.push({ id: uid('ev'), name: a.name, prompt: body, expect: a.expect || '', status: 'pending', latencyMs: null, tps: null, lastOutput: '' });
      safeSave(state); renderEvalTable();
      return ok({ action: 'eval_add', name: a.name }, { tes: a.name }, `tes "${a.name}" ditambahkan ke Eval Bench`);
    },
    async eval_run(a, body) {
      const list = body || a.name ? [pick(state.evalSuite, body || a.name, (e) => e.name, 'tes')] : state.evalSuite.slice(0, 20);
      if (!list.length) throw new Error('Belum ada tes di Eval Bench.');
      for (const e of list) { if (streamCancelFlag) break; await runSingleEval(e.id); }
      const pass = list.filter((e) => e.status === 'pass').length;
      return ok({ action: 'eval_run' }, { lulus: `${pass}/${list.length}` }, `Eval Bench: ${pass} dari ${list.length} lulus di ${state.config.activeModel}\n${list.map((e) => `- ${e.name}: ${e.status} (${e.latencyMs} ms)${e.status === 'fail' ? ' · jawaban: ' + String(e.lastOutput).replace(/\s+/g, ' ').slice(0, 200) : ''}`).join('\n')}`);
    },
    async mission(a, body) {
      const goal = body || a.goal || '';
      if (!goal) throw new Error('Tulis tujuan misinya di dalam tag.');
      if (orchState.running) throw new Error('Misi lain masih berjalan.');
      switchView('orchestrator');
      $('orch-goal-input').value = goal;
      const b = $('stop-stream-btn'); const onStop = () => $('orch-stop-btn').click();
      b.addEventListener('click', onStop);
      try { await runOrchestratorMission(false); } finally { b.removeEventListener('click', onStop); switchView('chat'); }
      const good = !orchState.failed && !orchState.cancelled && !orchState.qaFailed;
      const text = String(orchState.finalWalkthrough || '');
      return { card: { input: { action: 'mission', name: goal.slice(0, 120) }, output: { ok: !orchState.failed, hasil: orchState.failed ? 'gagal' : orchState.qaFailed ? 'selesai, QA belum lulus' : 'selesai, QA lulus', changed: A.missionFiles().changed, commands: A.missionFiles().commands, file: A.missionFiles().written, tahap: orchState.steps.map((s) => `${s.title}: ${s.status}`) } },
        model: `misi ${good ? 'selesai dan lulus QA' : orchState.failed ? 'gagal: ' + (orchState.steps.find((s) => s.status === 'FAILED') || {}).title : 'selesai tetapi QA belum lulus'}\n${text.length > 24000 ? text.slice(0, 12000) + '\n…(dipotong)…\n' + text.slice(-12000) : text}` };
    }
  };

  const HELP = {
    status: 'ringkasan aplikasi: versi, model, izin, jumlah tugas/jadwal/percakapan',
    settings: 'semua setelan; name="…" value="…" mengubah satu setelan',
    'model_list / model_use': 'isi: kata kunci / id model',
    look: 'target="screen|browser|app" atau path="gambar"; isi: pertanyaan',
    app: 'do="hide" (pet tetap di desktop) atau do="show"',
    pet: 'state="on|off" form="…" mode="patrol|follow|dock"; isi: yang diucapkan',
    'say / notify / copy': 'isi: teks untuk dibacakan / notifikasi Windows (title="…") / clipboard',
    'chat_list / chat_search / chat_read / chat_new / chat_open / chat_rename / chat_pin / chat_delete / chat_export': 'percakapan; isi: nomor atau judul; rename title="…"; export path="…"',
    'task_list / task_add / task_done / task_undo / task_delete': 'papan tugas',
    'cron_list / cron_add / cron_on / cron_off / cron_run / cron_delete': 'jadwal; add name="…" expr="menit jam tanggal bulan hari"',
    'skill_list / skill_save / skill_on / skill_off / skill_delete': 'skill',
    'agent_list / agent_add / agent_use / agent_delete / delegate': 'sub-agen; agent_use isi: nama atau none',
    'memory_list / memory_delete': 'memori jangka panjang (menyimpan: pz_remember)',
    'vault_list / vault_search / vault_add / vault_delete': 'Knowledge Vault',
    'prompt_list / prompt_save': 'Prompt Library; save name="…"',
    'artifact / artifact_list / artifact_save': 'panel Artifact; save path="…"',
    'browser_open / browser_read / browser_click / browser_type': 'browser bawaan',
    compare: 'models="a, b"; isi: prompt yang dijawab beberapa model',
    'eval_list / eval_add / eval_run': 'Eval Bench; add name="…" expect="kata, kata"',
    mission: 'Mission Orchestrator empat tahap; isi: tujuan',
    open: 'panel="…": menampilkan panel ke pengguna'
  };
  ACTIONS.help = () => { const l = Object.entries(HELP).map(([k, v]) => `${k}: ${v}`); return ok({ action: 'help' }, { aksi: l }, 'Semua dipanggil dengan <pz_studio action="nama" …>isi</pz_studio>\n' + l.join('\n')); };

  S.add(ACTIONS, { setting: 'settings', settings_get: 'settings', settings_set: 'settings', set_setting: 'settings', screenshot: 'look', see: 'look', view_image: 'look', vision: 'look', model_set: 'model_use', model_switch: 'model_use', conversation_list: 'chat_list', history: 'chat_list',
    speak: 'say', tts: 'say', notification: 'notify', clipboard: 'copy', orchestrate: 'mission', agent_activate: 'agent_use', cron_enable: 'cron_on', cron_disable: 'cron_off', skill_enable: 'skill_on', skill_disable: 'skill_off', app_status: 'status', info: 'status', hide: 'app' });
})();
