/**
 * Artifact panel: runs what the AI makes as a real page (src/artifacts/host.js) and says what happens in it.
 *
 *  - The page is loaded once per version, in a fresh frame, and only while the panel is open.
 *  - Never a silent white box: loading, errors, a page that stays empty and a page that hangs each have their own message.
 *  - Errors can be sent back to the AI with one click.
 *  - Sources: code blocks of a reply (artifact/parse.js) and files the agent wrote (shown from their own folder).
 */
(function () {
  'use strict';
  const D = window.piluzeroDesktop;
  const P = window.pzArtifactParse;
  if (!D || !D.isDesktop || !D.artifacts || !P) return;
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const toast = (m, t) => { try { showToast(m, t); } catch (_) {} };
  const plain = (e) => String((e && e.message) || e).replace(/^Error invoking remote method '[^']*': (?:Error: )?/, '');
  const KEEP = 60;
  const SHOWN = new Set(['html', 'svg', 'mermaid', 'jsx', 'tsx', 'markdown']);
  const fileName = (p) => String(p).split(/[\\/]/).pop();
  const langOfPath = (p) => ({ html: 'html', htm: 'html', svg: 'svg', mmd: 'mermaid', jsx: 'jsx', tsx: 'tsx', md: 'markdown' }[(/\.([a-z]+)$/i.exec(p) || ['', ''])[1].toLowerCase()] || '');
  const norm = (p) => String(p || '').replace(/\//g, '\\').toLowerCase();
  const samePath = (a, b) => norm(a) === norm(b);

  let tab = 'preview';
  let frame = null;
  let origin = '';
  let key = '';
  let phase = 'idle'; // idle | loading | shown | blank | stuck | failed
  let visible = ''; // the first text a person sees in the page
  let log = [];
  let timers = [];
  let seq = 0;
  let consoleOpen = false;
  let saveTimer = 0;
  const waitingSvg = [];

  const active = () => state.artifacts.find((a) => a.id === state.activeArtifactId) || state.artifacts[0] || null;
  const isOpen = () => !$('artifact-drawer').classList.contains('hidden');
  const errors = () => log.filter((l) => l.level === 'error');
  const newId = () => 'art_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6);
  const clock = (t) => new Date(t || Date.now()).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' });
  function hash(s) { let h = 5381; for (let i = 0; i < s.length; i++) h = ((h * 33) ^ s.charCodeAt(i)) >>> 0; return h.toString(36) + s.length; }

  // ---------------------------------------------------------------- the running page
  function unload() {
    seq++;
    timers.forEach(clearTimeout);
    timers = [];
    if (frame) frame.remove();
    frame = null; origin = ''; key = ''; phase = 'idle'; log = []; visible = '';
  }
  async function load(art, force) {
    const dark = state.theme === 'dark' && /^(?:svg|mermaid|markdown)$/.test(art.lang);
    const want = `${art.id}|${hash(art.code + JSON.stringify(art.files || []))}|${art.rev || 0}|${dark}`;
    if (!force && want === key) { paint(); return; }
    unload();
    key = want;
    const my = ++seq;
    phase = 'loading';
    paint();
    let r;
    try {
      r = await D.artifacts.publish({ id: art.id, lang: art.lang, code: art.code, title: art.title, files: art.files || [], name: art.name || '', path: art.path || '' }, { dark });
    } catch (e) { r = { error: plain(e) }; }
    if (my !== seq) return;
    if (r.error) { phase = 'failed'; log.push({ level: 'error', message: r.error, where: '' }); paint(); return; }
    frame = document.createElement('iframe');
    frame.id = 'artifact-iframe';
    frame.title = 'Pratinjau ' + art.title;
    frame.className = 'pz-art-frame';
    frame.setAttribute('sandbox', 'allow-scripts allow-same-origin allow-forms allow-modals allow-popups allow-pointer-lock allow-downloads');
    frame.setAttribute('allow', 'fullscreen; autoplay; gamepad; clipboard-write; accelerometer; gyroscope; web-share');
    origin = /^[a-z]+:\/\/[^/]+/.exec(r.url)[0];
    frame.src = r.url; // set once: setting it twice in a row is what used to leave the panel white
    $('artifact-stage').appendChild(frame);
    timers.push(setTimeout(() => { if (phase === 'loading') { phase = 'stuck'; paint(); } }, 9000));
  }
  let soon = 0;
  const paintSoon = () => { if (!soon) soon = setTimeout(() => { soon = 0; paint(); }, 60); };
  window.addEventListener('message', (e) => {
    const m = e.data;
    if (!frame || e.source !== frame.contentWindow || e.origin !== origin || !m || m.pz !== 'artifact') return;
    if (m.type === 'error') log.push({ level: 'error', message: m.message, where: m.where });
    else if (m.type === 'console-error') log.push({ level: 'console-error', message: m.message, where: '' });
    else if (m.type === 'console') log.push({ level: m.where === 'warn' ? 'warn' : 'log', message: m.message, where: '' });
    else if (m.type === 'shown') { phase = 'shown'; visible = m.text || ''; }
    else if (m.type === 'blank') timers.push(setTimeout(() => { if (phase !== 'shown') { phase = 'blank'; paint(); } }, 1200)); // late drawing gets a moment
    else if (m.type === 'svg') { const w = waitingSvg.shift(); if (w) w(m.svg); } else return;
    if (log.length > 300) log = log.slice(-300);
    paintSoon();
  });

  // ---------------------------------------------------------------- drawing
  function noteHtml() {
    const first = errors()[0];
    const pre = first ? `<pre>${esc(first.message)}${first.where ? '\n' + esc(first.where) : ''}</pre>` : '';
    switch (phase) {
      case 'loading': return '<div class="pz-art-spin" aria-hidden="true"></div><div>Memuat artifact…</div>';
      case 'failed': return `<b>Kode ini belum bisa dijalankan</b>${pre}`;
      case 'stuck': return `<b>Halaman belum menjawab</b>${pre || '<p>Kodenya mungkin berputar tanpa henti atau menunggu file dari internet.</p>'}`;
      case 'blank': return first ? `<b>Halaman kosong karena error</b>${pre}` : '<b>Halaman berjalan, tetapi tidak menampilkan apa pun</b><p>Tidak ada error. Kodenya mungkin belum menggambar sesuatu.</p>';
      default: return '';
    }
  }
  function paint() {
    const art = active();
    const live = !!art && tab === 'preview';
    const n = errors().length;
    const note = $('artifact-note');
    const html = live ? noteHtml() : '';
    if (note.innerHTML !== html) note.innerHTML = html;
    note.classList.toggle('hidden', !html);
    const st = $('artifact-status');
    st.textContent = !live ? '' : n ? `${n} error` : { loading: 'Memuat…', shown: 'Berjalan', blank: 'Kosong', stuck: 'Tidak menjawab' }[phase] || '';
    st.dataset.kind = n || phase === 'stuck' ? 'bad' : phase === 'shown' ? 'ok' : '';
    $('artifact-fix-btn').classList.toggle('hidden', !(live && (n || ['blank', 'stuck', 'failed'].includes(phase))));
    const cb = $('artifact-console-btn');
    cb.classList.toggle('hidden', !(live && log.length));
    cb.textContent = `Konsol (${log.length})`;
    cb.setAttribute('aria-expanded', String(consoleOpen));
    const con = $('artifact-console');
    const showLog = live && consoleOpen && log.length > 0;
    con.classList.toggle('hidden', !showLog);
    if (showLog) {
      con.innerHTML = log.map((l) => `<div class="is-${l.level}">${esc(l.message)}${l.where ? `<span>${esc(l.where)}</span>` : ''}</div>`).join('');
      con.scrollTop = con.scrollHeight;
    }
  }
  function render() {
    const art = active();
    const has = !!art;
    for (const t of ['preview', 'code', 'edit']) { const b = $('art-tab-' + t); b.classList.toggle('is-on', t === tab); b.setAttribute('aria-selected', String(t === tab)); }
    updateArtifactBadge();
    $('artifact-empty-state').classList.toggle('hidden', has);
    $('artifact-selector').classList.toggle('hidden', state.artifacts.length < 2);
    $('artifact-tools').classList.toggle('hidden', !has);
    $('artifact-title').textContent = has ? art.title : 'Artifact Workspace';
    $('artifact-meta').textContent = has ? metaOf(art) : 'Belum ada artifact aktif';
    $('artifact-meta').title = has && art.path ? art.path : '';
    const stage = $('artifact-stage');
    stage.classList.toggle('hidden', !has || tab !== 'preview');
    stage.classList.toggle('is-mobile', artifactViewport === 'mobile');
    $('artifact-code-view').classList.toggle('hidden', !has || tab !== 'code');
    $('artifact-edit-view').classList.toggle('hidden', !has || tab !== 'edit');
    $('artifact-save-file-btn').classList.toggle('hidden', !(has && art.path && art.edited));
    if (!has) { unload(); paint(); return; }
    state.activeArtifactId = art.id;
    $('artifact-selector').innerHTML = state.artifacts.map((a) => `<option value="${esc(a.id)}"${a.id === art.id ? ' selected' : ''}>${esc(a.title)} · ${esc(a.lang.toUpperCase())} · ${clock(a.createdAt)}</option>`).join('');
    $('artifact-code-view').textContent = art.code + (art.files || []).map((f) => `\n\n/* ===== ${f.name || f.lang} ===== */\n${f.code}`).join('');
    const ev = $('artifact-edit-view');
    if (document.activeElement !== ev || ev.dataset.art !== art.id) { ev.value = art.code; ev.dataset.art = art.id; }
    if (!isOpen()) { unload(); return; } // nothing runs behind a closed panel
    if (tab === 'preview') load(art); else paint();
  }
  const metaOf = (a) => `${a.lang.toUpperCase()} · ${a.code.length.toLocaleString('id-ID')} karakter${(a.files || []).length ? ` · ${a.files.length + 1} file` : ''}${a.truncated ? ' · balasan terpotong' : ''}${a.edited ? ' · diedit' : ''}`;

  /** Opens the panel on an artifact. Never closes it (the header button is the one that toggles). */
  function show(id) {
    if (id) state.activeArtifactId = id;
    tab = 'preview';
    if (state.activeView !== 'chat') switchView('chat');
    openRightDrawer('artifact', true);
  }
  const sameArt = (a, b) => (b.path ? samePath(a.path, b.path) : !a.path && a.lang === b.lang && a.code === b.code && JSON.stringify(a.files || []) === JSON.stringify(b.files || []));
  function add(art) {
    const old = state.artifacts.find((a) => sameArt(a, art));
    if (old) {
      Object.assign(old, art, { createdAt: Date.now(), edited: false, rev: (old.rev || 0) + (art.path ? 1 : 0) });
      state.artifacts = [old, ...state.artifacts.filter((a) => a !== old)];
      return old;
    }
    const made = { id: newId(), createdAt: Date.now(), files: [], ...art };
    state.artifacts.unshift(made);
    for (const gone of state.artifacts.splice(KEEP)) D.artifacts.forget(gone.id).catch(() => {});
    return made;
  }
  const strip = ({ at, ...art }) => art;

  // ---------------------------------------------------------------- where artifacts come from
  let changed = []; // files the agent wrote or edited during the running reply
  let unseen = false; // a page or one of its files changed after it was last run
  function noteFile(p) { if (p) { changed = changed.filter((x) => !samePath(x, p)); changed.push(p); unseen = true; } }
  async function openFile(p, opts) {
    const lang = langOfPath(p);
    if (!lang) throw new Error(`Panel Artifact tidak bisa menampilkan ${fileName(p)} (hanya html, svg, mmd, jsx, tsx, md).`);
    const code = await D.readFile(p);
    const art = add({ title: P.titleOf({ lang, code, name: fileName(p) }), lang, code, path: p, name: fileName(p) });
    safeSave(state);
    if (!opts || opts.show !== false) { show(art.id); unseen = false; }
    return art;
  }
  /** The pages among the files of this reply. */
  function pagesOf(list) {
    const pages = list.filter((p) => /\.html?$/i.test(p));
    const drawings = list.filter((p) => /\.(svg|mmd)$/i.test(p));
    const comps = list.filter((p) => /\.(jsx|tsx)$/i.test(p));
    let picks = pages.length ? pages : drawings.length ? drawings : comps.length === 1 ? comps : [];
    if (!picks.length) { // a css / js / data file of a page that is already in the list: show that page again
      const dir = (p) => norm(p).replace(/\\[^\\]*$/, '\\');
      const own = state.artifacts.find((a) => a.path && list.some((p) => dir(p).startsWith(dir(a.path))));
      picks = own ? [own.path] : [];
    }
    return picks;
  }
  /** The page written in the running reply that nobody has run since its last change (path, or ''). */
  function pendingPage() {
    const picks = unseen ? pagesOf(changed) : [];
    return picks.find((p) => /(^|[\\/])index\.html?$/i.test(p)) || picks[picks.length - 1] || '';
  }
  async function flushFiles() {
    const list = changed;
    changed = [];
    unseen = false;
    if (!list.length) return null;
    let main = null;
    for (const p of pagesOf(list).slice(0, 8)) {
      try { const a = await openFile(p, { show: false }); if (!main || /(^|[\\/])index\.html?$/i.test(p)) main = a; } catch (_) { /* moved or removed since */ }
    }
    return main;
  }
  /** End of a reply: its code blocks and the files written meanwhile become artifacts; the panel opens on the newest. */
  async function fromReply(content, fallback) {
    let last = null;
    for (const a of P.artifactsFrom(content, fallback)) last = add(strip(a));
    const target = (await flushFiles()) || last;
    if (!target) return null;
    state.activeArtifactId = target.id;
    safeSave(state);
    if (state.activeView === 'chat') show(target.id); else updateArtifactBadge(); // e.g. Mission Orchestrator: its own button opens it
    return target;
  }
  /** "Preview Artifact" below a code block: the same artifact the reply made, with its css / js. */
  function fromBlock(blockKey, text) {
    const thread = getActiveThread();
    const msg = thread.messages.find((m) => m.id === String(blockKey).replace(/_cb_\d+$/, ''));
    const code = String(text || '').trim();
    let art = msg ? P.artifactsFrom(msg.content, thread.title).find((a) => a.code === code) : null;
    if (!art) {
      const guess = P.guess('', '', code);
      const lang = SHOWN.has(guess) ? guess : 'html';
      art = { title: P.titleOf({ lang, code }, thread.title), lang, code, files: [] };
    }
    const made = add(strip(art));
    safeSave(state);
    show(made.id);
  }

  // ---------------------------------------------------------------- buttons
  function askFix() {
    const art = active();
    if (!art) return;
    if (isStreaming) { toast('Tunggu balasan yang sedang berjalan selesai dulu', 'error'); return; }
    const errs = [...new Set(log.filter((l) => l.level === 'error' || l.level === 'console-error').map((l) => l.message + (l.where ? '\n  di ' + l.where.split('\n').slice(0, 3).join('\n  ') : '')))].slice(0, 6);
    const what = errs.length ? `error berikut muncul saat dijalankan di panel Artifact:\n\n${errs.map((e) => '```text\n' + e.slice(0, 900) + '\n```').join('\n')}`
      : phase === 'stuck' ? 'halamannya tidak menjawab setelah 9 detik (kemungkinan loop tanpa henti atau menunggu file yang tidak ada).'
        : 'halamannya berjalan tanpa error tetapi tidak menampilkan apa pun.';
    const known = getActiveThread().messages.some((m) => m.role === 'assistant' && String(m.content).includes(art.code.slice(0, 200)));
    const ask = art.path
      ? `File-nya: ${art.path}\nPerbaiki file itu langsung, lalu jelaskan singkat penyebabnya.`
      : `${known ? '' : `Kodenya:\n\n\`\`\`\`${art.lang}\n${art.code.slice(0, 40000)}\n\`\`\`\`\n\n`}Perbaiki penyebabnya dan kirim ulang kode lengkapnya dalam satu blok \`\`\`${art.lang}.`;
    sendPrompt(`Artifact "${art.title}" (${art.lang.toUpperCase()}) bermasalah: ${what}\n\n${ask}`);
  }
  function download(name, text, mime) {
    const url = URL.createObjectURL(new Blob([text], { type: mime + ';charset=utf-8' }));
    const a = document.createElement('a');
    a.href = url; a.download = name; a.click();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  }
  function askSvg() {
    return new Promise((resolve) => {
      waitingSvg.push(resolve);
      frame.contentWindow.postMessage({ pz: 'artifact-host', type: 'svg' }, origin);
      setTimeout(() => resolve(''), 1500);
    });
  }
  async function save() {
    const art = active();
    if (!art) return;
    const base = (art.title || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48) || 'artifact';
    if (art.lang === 'mermaid') {
      const svg = frame && phase === 'shown' ? await askSvg() : '';
      if (svg) download(base + '.svg', svg, 'image/svg+xml');
      else download(base + '.mmd', art.code, 'text/plain'); // no drawing: the source, not a picture that only looks like one
    } else if (art.lang === 'html') download(base + '.html', await D.artifacts.inline({ code: art.code, files: art.files || [] }), 'text/html');
    else download(`${base}.${art.lang === 'markdown' ? 'md' : art.lang}`, art.code, art.lang === 'svg' ? 'image/svg+xml' : 'text/plain');
  }
  async function saveToFile() {
    const art = active();
    if (!art || !art.path) return;
    const r = await D.writeFile(art.path, art.code, { confirm: false });
    if (r && r.denied) return;
    if (r && r.ok === false) throw new Error(r.error || 'tidak diketahui');
    art.edited = false;
    safeSave(state); render();
    toast('Tersimpan ke ' + art.path);
  }
  async function reload() {
    const art = active();
    if (!art) return;
    if (art.path && !art.edited) art.code = await D.readFile(art.path);
    tab = 'preview';
    key = '';
    render();
  }
  function remove() {
    const art = active();
    if (!art) return;
    const i = state.artifacts.indexOf(art);
    state.artifacts.splice(i, 1);
    const next = state.artifacts[i] || state.artifacts[i - 1];
    state.activeArtifactId = next ? next.id : null;
    D.artifacts.forget(art.id).catch(() => {});
    safeSave(state); render();
    toast(`Artifact "${art.title}" dihapus dari daftar${art.path ? ' (file di komputer tetap ada)' : ''}`);
  }
  const guarded = (fn) => () => Promise.resolve().then(fn).catch((e) => toast(plain(e), 'error'));
  function bind() {
    for (const t of ['preview', 'code', 'edit']) $('art-tab-' + t).addEventListener('click', () => { tab = t; render(); });
    $('artifact-selector').addEventListener('change', (e) => { state.activeArtifactId = e.target.value; safeSave(state); render(); });
    $('artifact-edit-view').addEventListener('input', (e) => {
      const art = active();
      if (!art) return;
      art.code = e.target.value;
      art.edited = true;
      $('artifact-meta').textContent = metaOf(art);
      $('artifact-save-file-btn').classList.toggle('hidden', !art.path);
      clearTimeout(saveTimer);
      saveTimer = setTimeout(() => safeSave(state), 500);
    });
    $('artifact-viewport-btn').addEventListener('click', (e) => {
      artifactViewport = artifactViewport === 'desktop' ? 'mobile' : 'desktop';
      e.currentTarget.querySelector('span').textContent = artifactViewport === 'desktop' ? 'Desktop' : 'Ponsel';
      render();
    });
    $('artifact-copy-btn').addEventListener('click', () => { const a = active(); if (a) copyText(a.code, 'Kode artifact tersalin'); });
    $('artifact-save-file-btn').addEventListener('click', guarded(saveToFile));
    $('artifact-reload-btn').addEventListener('click', guarded(reload));
    $('artifact-download-btn').addEventListener('click', guarded(save));
    $('artifact-delete-btn').addEventListener('click', remove);
    $('artifact-fix-btn').addEventListener('click', askFix);
    $('artifact-console-btn').addEventListener('click', () => { consoleOpen = !consoleOpen; paint(); });
  }
  const status = () => {
    const a = active();
    return { id: a ? a.id : '', title: a ? a.title : '', lang: a ? a.lang : '', phase, visible, errors: errors().map((l) => l.message + (l.where ? ' (di ' + l.where.split('\n')[0] + ')' : '')), console: log.filter((l) => l.level !== 'error').map((l) => l.message) };
  };
  /** Resolves when the page has settled (shown, blank, failed or stuck) with what happened in it. */
  async function settled(ms) {
    const until = Date.now() + (ms || 12000);
    while (Date.now() < until && !['shown', 'blank', 'stuck', 'failed'].includes(phase)) await new Promise((r) => setTimeout(r, 100));
    await new Promise((r) => setTimeout(r, 400)); // errors right after the first drawing
    return status();
  }

  /** Runs a page (code, or the file art.path with its css / js) out of sight: { phase, errors, console, visible }. For code that is not shown yet, and for agents beside the chat: there is only one panel. */
  async function probe(art) {
    const id = 'probe_' + Date.now() + '_' + Math.random().toString(36).slice(2, 7);
    const r = await D.artifacts.publish({ id, lang: art.lang, code: art.code, title: art.title, files: art.files || [], name: art.name || '', path: art.path || '' }, {}).catch((e) => ({ error: plain(e) }));
    if (r.error) return { phase: 'failed', errors: [r.error], console: [], visible: '' };
    const f = document.createElement('iframe');
    const found = { phase: 'loading', errors: [], console: [], visible: '' };
    const on = (e) => {
      if (e.source !== f.contentWindow || !e.data || e.data.pz !== 'artifact') return;
      if (e.data.type === 'error') found.errors.push(e.data.message + (e.data.where ? ' (' + e.data.where.split('\n')[0] + ')' : ''));
      else if (e.data.type === 'console' || e.data.type === 'console-error') found.console.push(e.data.message);
      else if (e.data.type === 'shown') { found.phase = 'shown'; found.visible = e.data.text || ''; } else if (e.data.type === 'blank' && found.phase !== 'shown') found.phase = 'blank';
    };
    window.addEventListener('message', on);
    f.setAttribute('sandbox', 'allow-scripts allow-same-origin allow-forms allow-pointer-lock');
    f.setAttribute('aria-hidden', 'true');
    f.tabIndex = -1;
    f.style.cssText = 'position:fixed;left:0;top:0;width:1000px;height:700px;opacity:0;pointer-events:none;z-index:-1;border:0';
    f.src = r.url;
    document.body.appendChild(f);
    const until = Date.now() + 10000;
    while (Date.now() < until && found.phase !== 'shown') await new Promise((ok) => setTimeout(ok, 100));
    if (found.phase === 'shown') await new Promise((ok) => setTimeout(ok, 800)); // errors right after the first drawing
    f.remove();
    window.removeEventListener('message', on);
    D.artifacts.forget(id).catch(() => {});
    return { ...found, phase: found.phase === 'loading' ? 'stuck' : found.phase };
  }
  async function probeFile(p) {
    const lang = langOfPath(p);
    if (!lang) throw new Error(`Panel Artifact tidak bisa menampilkan ${fileName(p)} (hanya html, svg, mmd, jsx, tsx, md).`);
    const art = { lang, code: await D.readFile(p), path: p, name: fileName(p) };
    art.title = P.titleOf(art);
    return { ...(await probe(art)), title: art.title, lang };
  }

  window.pzArtifacts = { probe, probeFile, pendingPage, render, show, openFile, noteFile, fromReply, fromBlock, askFix, bind, status, settled, add: (a) => add(a), setTab: (t) => { tab = t; render(); }, closed: () => { if (frame || phase !== 'idle') unload(); } };
})();
