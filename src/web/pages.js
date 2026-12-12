/**
 * Internet helpers of the agent (pz_fetch / pz_search): reading a page as text and web search through a hidden,
 * locked-down browser window.
 */
'use strict';
const { net, BrowserWindow, session } = require('electron');

const MAX_FETCH_BYTES = 3 * 1024 * 1024;
const BROWSER_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36';

function decodeHtmlEntities(s) {
  const named = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ndash: '–', mdash: '—', hellip: '…', copy: '©', reg: '®', laquo: '«', raquo: '»', rsquo: '’', lsquo: '‘', rdquo: '”', ldquo: '“', middot: '·', bull: '•' };
  return String(s)
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => { try { return String.fromCodePoint(parseInt(h, 16)); } catch (_e) { return ''; } })
    .replace(/&#(\d+);/g, (_, d) => { try { return String.fromCodePoint(parseInt(d, 10)); } catch (_e) { return ''; } })
    .replace(/&([a-z]+);/gi, (m, n) => (Object.prototype.hasOwnProperty.call(named, n.toLowerCase()) ? named[n.toLowerCase()] : m));
}
function htmlToText(html) {
  let s = String(html)
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<(script|style|noscript|svg|head|template|iframe)\b[\s\S]*?<\/\1\s*>/gi, ' ')
    .replace(/<h([1-6])\b[^>]*>/gi, (_, n) => '\n\n' + '#'.repeat(Number(n)) + ' ')
    .replace(/<li\b[^>]*>/gi, '\n- ')
    .replace(/<(br|hr)\b[^>]*>/gi, '\n')
    .replace(/<\/(p|div|section|article|header|footer|main|aside|nav|ul|ol|table|tr|h[1-6]|blockquote|pre|li|dd|dt)\s*>/gi, '\n')
    .replace(/<(td|th)\b[^>]*>/gi, ' | ')
    .replace(/<[^>]+>/g, ' ');
  s = decodeHtmlEntities(s);
  return s.split('\n').map((l) => l.replace(/[ \t ​]+/g, ' ').trim()).join('\n').replace(/\n{3,}/g, '\n\n').trim();
}
async function fetchText(url, timeoutMs) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs || 20000);
  try {
    const res = await net.fetch(url, {
      headers: { 'User-Agent': BROWSER_UA, Accept: 'text/html,application/xhtml+xml,application/json,text/plain;q=0.9,*/*;q=0.5', 'Accept-Language': 'id-ID,id;q=0.9,en;q=0.8' },
      signal: ctrl.signal,
      redirect: 'follow'
    });
    const buf = Buffer.from(await res.arrayBuffer());
    return { res, body: buf.subarray(0, MAX_FETCH_BYTES).toString('utf8'), bytes: buf.length };
  } catch (e) {
    throw new Error(e && e.name === 'AbortError' ? `Timeout membuka ${url}` : `Gagal membuka ${url}: ${(e && e.message) || e}`);
  } finally { clearTimeout(timer); }
}
function bingTarget(href) {
  const h = decodeHtmlEntities(href);
  try {
    const u = new URL(h);
    if (/bing\.com$/i.test(u.hostname) && u.pathname.startsWith('/ck/')) {
      const enc = u.searchParams.get('u') || '';
      if (enc.startsWith('a1')) return Buffer.from(enc.slice(2).replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8');
    }
  } catch (_) {}
  return h;
}
function duckTarget(href) {
  const u = new URL(decodeHtmlEntities(href), 'https://duckduckgo.com/');
  return (/duckduckgo\.com$/i.test(u.hostname) && u.pathname === '/l/' && u.searchParams.get('uddg')) || u.toString();
}
function parseDuckResults(html) {
  const out = [];
  for (const b of String(html).split(/class="result results_links/).slice(1)) {
    const h = /^[^"]*result--ad/.test(b) ? null : b.match(/class="result__a"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/i);
    if (!h) continue;
    const p = b.match(/class="result__snippet"[^>]*>([\s\S]*?)<\/a>/i);
    const plain = (x) => decodeHtmlEntities(x.replace(/<[^>]+>/g, '')).replace(/\s+/g, ' ').trim();
    try { out.push({ title: plain(h[2]), url: duckTarget(h[1]), snippet: p ? plain(p[1]) : '' }); } catch (_) {}
  }
  return out;
}
function parseSearchResults(html, base) {
  const out = [];
  const blocks = String(html).split(/class="b_algo"/).slice(1);
  for (const b of blocks) {
    const h = b.match(/<h2[^>]*>\s*<a\b[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/i);
    if (!h) continue;
    const p = b.match(/<p\b[^>]*>([\s\S]*?)<\/p>/i) || b.match(/class="b_caption"[^>]*>([\s\S]*?)<\/div>/i);
    let url = bingTarget(h[1]);
    try { url = new URL(url, base).toString(); } catch (_) {}
    out.push({
      title: decodeHtmlEntities(h[2].replace(/<[^>]+>/g, '')).trim(),
      url,
      snippet: p ? decodeHtmlEntities(p[1].replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').replace(/(Baca selengkapnya|Read more)\s*$/i, '').trim() : ''
    });
  }
  return out;
}
// A result list in which nothing mentions the query is not an answer (a search engine that throttles automated use
// serves random pages): it never reaches the agent. When most results are unrelated, only the related ones are kept.
function relevantResults(query, results) {
  const words = [...new Set(String(query).toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((w) => w.length >= 3))];
  if (!words.length) return results;
  const hit = results.filter((r) => { const t = `${r.title} ${r.snippet} ${r.url}`.toLowerCase(); return words.some((w) => t.includes(w)); });
  if (!hit.length) return null;
  return hit.length * 2 < results.length ? hit : results;
}
// Bing answers plain HTTP clients with random, unrelated results (measured 2026-12-06: 0–1 of 10 related to the
// query, some of them spam), while a real Chromium page gets the real ones (10 of 10). The results page is therefore
// loaded in a hidden, locked-down window: its own session, sandboxed, no Node / preload, muted, no popups,
// permissions or downloads, destroyed right after. Only the page's HTML is read, with the same parser as before.
// Searches run one at a time (the agent may send several in parallel). Do not add `count=10` to the URL: with it,
// Bing gives random results even to a real browser window (measured: 0 of 10 related, without it 10 of 10).
let searchSes = null;
function searchSession() {
  if (!searchSes) {
    searchSes = session.fromPartition('persist:pz-search');
    searchSes.setPermissionRequestHandler((_wc, _perm, cb) => cb(false));
    searchSes.setPermissionCheckHandler(() => false);
    searchSes.on('will-download', (e) => e.preventDefault());
    searchSes.setUserAgent(searchSes.getUserAgent().replace(/\sElectron\/\S+/, '').replace(/\sPILUZERO\/\S+/, ''));
  }
  return searchSes;
}
async function loadSearchPage(url, timeoutMs) {
  const win = new BrowserWindow({
    show: false, width: 960, height: 720, skipTaskbar: true, focusable: false,
    webPreferences: { session: searchSession(), sandbox: true, contextIsolation: true, nodeIntegration: false, images: false, spellcheck: false, backgroundThrottling: false }
  });
  const wc = win.webContents;
  wc.setAudioMuted(true);
  wc.setWindowOpenHandler(() => ({ action: 'deny' }));
  let status = 0;
  wc.on('did-navigate', (_e, _url, code) => { status = code || status; });
  let timer;
  try {
    const loading = wc.loadURL(url);
    loading.catch(() => {}); // settled below or abandoned on timeout (the window is destroyed)
    await Promise.race([loading, new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(`Timeout membuka ${url}`)), timeoutMs); })])
      .catch((e) => { throw new Error(/^Timeout/.test(e.message) ? e.message : `Gagal membuka ${url}: ${e.message}`); });
    if (status >= 400) throw new Error(`Mesin pencari membalas HTTP ${status}.`);
    // The results are rendered by the server; give a late script a moment if the list is not there yet.
    for (let i = 0; i < 10; i++) {
      if (await wc.executeJavaScript("document.querySelectorAll('.b_algo, .result__a').length", true).catch(() => 0)) break;
      await new Promise((r) => setTimeout(r, 200));
    }
    return { url: wc.getURL() || url, html: await wc.executeJavaScript('document.documentElement.outerHTML', true) };
  } finally {
    clearTimeout(timer);
    if (!win.isDestroyed()) win.destroy();
  }
}
let searchChain = Promise.resolve();
function searchPage(url) {
  const run = searchChain.then(() => loadSearchPage(url, 25000));
  searchChain = run.catch(() => {});
  return run;
}

/** How many results mention at least half of the words: one shared word ("cara" of "cara kerja transformator") is little. */
function strongResults(query, results) {
  const words = [...new Set(String(query).toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((w) => w.length >= 3))];
  return results.filter((r) => { const t = `${r.title} ${r.snippet} ${r.url}`.toLowerCase(); return words.filter((w) => t.includes(w)).length * 2 >= words.length; }).length;
}
const BING = 'https://www.bing.com/search?setlang=id&q=';
const DUCK = 'https://html.duckduckgo.com/html/?kl=id-id&q=';
/**
 * The results for q. Bing now and then answers with an empty or a random page and is right again a few seconds later
 * (measured 2026-12-12: 5 of 16 searches), so it is asked twice, then DuckDuckGo. `custom` (tests) is asked once.
 */
async function searchWeb(q, custom, load) {
  const open = load || searchPage;
  const tries = custom ? [['custom', custom]] : [['bing', BING], ['bing', BING], ['duckduckgo', DUCK]];
  let last = null;
  let best = null;
  for (let i = 0; i < tries.length; i++) {
    const [engine, base] = tries[i];
    try {
      if (i === 1 && !load) await new Promise((r) => setTimeout(r, 700));
      const page = await open(base + encodeURIComponent(q));
      const found = engine === 'duckduckgo' ? parseDuckResults(page.html) : parseSearchResults(page.html, page.url);
      const related = found.length ? relevantResults(q, found) : null;
      const strong = related ? strongResults(q, related) : 0;
      if (related && (!best || strong > best.strong)) best = { strong, answer: { ok: true, query: q, engine, results: related.slice(0, 8) } };
      if (best && (custom || best.strong >= 3)) return best.answer;
      if (related) continue;
      if (found.length || !last) last = new Error(found.length // "random results" tells more than "no results"
        ? `Tidak ada hasil yang cocok dengan "${q}" (mesin pencari sedang membatasi akses otomatis dan memberi hasil acak). Coba kata kunci lain atau pz_fetch langsung ke situs resmi yang relevan.`
        : 'Tidak ada hasil (mesin pencari mungkin memblokir sementara). Coba kata kunci lain atau pz_fetch langsung ke situs yang relevan.');
    } catch (e) { last = last || e; }
  }
  if (best) return best.answer;
  throw last;
}

module.exports = { decodeHtmlEntities, htmlToText, fetchText, parseSearchResults, parseDuckResults, relevantResults, searchPage, searchWeb };
