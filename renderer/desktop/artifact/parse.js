/**
 * Finds the code blocks of a reply and turns them into artifacts. Pure functions (tests/artifact-parse.test.js).
 *
 * The old pattern only knew "```html" + line break: a file name after the language, a trailing space, Windows line
 * ends, a reply that was cut off, React code, or css / js in blocks of their own gave no artifact or a broken one.
 */
(function (root) {
  'use strict';
  const LANG = {
    htm: 'html', xhtml: 'html', javascript: 'js', mjs: 'js', cjs: 'js', node: 'js', typescript: 'ts', react: 'jsx', reactjs: 'jsx',
    'javascriptreact': 'jsx', 'typescriptreact': 'tsx', mmd: 'mermaid', md: 'markdown', svg: 'svg', scss: 'scss', yml: 'yaml', sh: 'bash', shell: 'bash', py: 'python'
  };
  const FILE = /(?:^|[\s"'`*(=:])((?:[\w@.-]+\/)*[\w@-][\w@.-]*\.(?:html?|css|m?js|jsx|tsx?|json|svg|md|mmd))(?=$|[\s"'`*)}:,])/i;
  const extLang = (name) => { const e = (/\.([a-z]+)$/i.exec(name || '') || [])[1]; return e ? (LANG[e.toLowerCase()] || e.toLowerCase()) : ''; };

  /** Every fenced block: { lang, name, code, closed, start, end }. Fences inside a longer fence stay text. */
  function fences(text) {
    const src = String(text || '').replace(/\r\n?/g, '\n');
    const lines = src.split('\n');
    const out = [];
    let pos = 0;
    let cur = null;
    let before = '';
    for (const line of lines) {
      const end = pos + line.length;
      if (cur) {
        const c = /^\s*(`{3,}|~{3,})\s*$/.exec(line);
        if (c && c[1][0] === cur.mark[0] && c[1].length >= cur.mark.length) {
          out.push(finish(cur, true, end));
          cur = null; before = '';
        } else cur.lines.push(line.startsWith(cur.indent) ? line.slice(cur.indent.length) : line.trimStart());
      } else {
        const o = /^(\s*)(?:[-*+]\s+|\d+[.)]\s+)?(`{3,}|~{3,})\s*([^`\n]*)$/.exec(line);
        if (o) cur = { mark: o[2], indent: o[1], info: o[3].trim(), lines: [], start: pos, before };
        else if (line.trim()) before = line;
      }
      pos = end + 1;
    }
    if (cur) out.push(finish(cur, false, src.length));
    return out;
  }
  function finish(c, closed, end) {
    const code = c.lines.join('\n');
    let [, lang = '', rest = ''] = /^\{?\.?([^\s{}:,]*)[\s:,]*([\s\S]*)$/.exec(c.info) || [];
    let name = '';
    if (FILE.test(lang)) { name = FILE.exec(lang)[1]; lang = extLang(name); } // ```index.html
    else {
      const m = /(?:file(?:name|path)?|title|path|name)\s*[=:]\s*["']?([^"'\s}]+)/i.exec(rest) || FILE.exec(rest);
      if (m && FILE.test(m[1])) name = m[1];
    }
    if (!name) { // a name on the first line of the code, or on the line above the block
      const first = (code.split('\n')[0] || '').trim();
      const m = /^(?:<!--|\/\*|\/\/|#)\s*(?:file(?:name)?\s*[:=]\s*)?([\w@./-]+\.\w+)\s*(?:-->|\*\/)?$/i.exec(first);
      if (m && FILE.test(m[1])) name = m[1];
      else if (c.before && c.before.trim().length < 90) { const b = FILE.exec(c.before.trim()); if (b) name = b[1]; }
    }
    lang = LANG[lang.toLowerCase()] || lang.toLowerCase();
    return { lang: guess(lang, name, code), name: name.replace(/^\.?\//, ''), code, closed, start: c.start, end };
  }
  /** The language a block really is: models label React as "javascript" and drawings as "xml". */
  function guess(lang, name, code) {
    const s = code.trimStart();
    if (['', 'xml', 'text', 'txt', 'plaintext', 'html'].includes(lang)) {
      if (/^(?:<\?xml[^>]*\?>\s*)?(?:<!--[\s\S]*?-->\s*)*<svg[\s>]/i.test(s)) return 'svg';
      if (lang !== 'html' && /^(?:<!doctype html|<html[\s>])/i.test(s)) return 'html';
    }
    if (['', 'text', 'txt', 'plaintext'].includes(lang) && /^(?:graph|flowchart)\s+(?:TB|TD|BT|RL|LR)\b|^sequenceDiagram\b|^erDiagram\b|^classDiagram\b|^gantt\b/.test(s)) return 'mermaid';
    const jsx = /\breturn\s*\(?\s*<[A-Za-z>]|=>\s*\(?\s*<[A-Za-z>]|\.render\(\s*</.test(code);
    if (lang === 'js' && jsx) return 'jsx';
    if (lang === 'ts' && jsx) return 'tsx';
    return lang || extLang(name);
  }

  const MAIN = new Set(['html', 'svg', 'mermaid', 'jsx', 'tsx']);
  const PREVIEW = new Set([...MAIN, 'markdown']);
  const titleCase = (n) => n.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[-_]+/g, ' ').trim();
  /** A name a person recognises: the page's title or heading, the component, the file. */
  function titleOf(b, fallback) {
    const pick = (re) => { const m = re.exec(b.code); return m ? m[1].replace(/<[^>]*>/g, '').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim() : ''; };
    let t = '';
    if (b.lang === 'html') t = pick(/<title[^>]*>([\s\S]*?)<\/title>/i) || pick(/<h1[^>]*>([\s\S]*?)<\/h1>/i);
    else if (b.lang === 'svg') t = pick(/<title[^>]*>([\s\S]*?)<\/title>/i);
    else if (b.lang === 'markdown') t = pick(/^#\s+(.+)$/m);
    else if (b.lang === 'jsx' || b.lang === 'tsx') { const m = /export\s+default\s+(?:function|class)?\s*([A-Z][\w$]*)/.exec(b.code); t = m && m[1] !== 'App' ? titleCase(m[1]) : ''; }
    return (t || b.name || fallback || 'Artifact').slice(0, 60);
  }
  const base = (n) => String(n || '').split('/').pop().replace(/\.\w+$/, '');

  /** Artifacts of one reply: each page, drawing, diagram or component, with the files that belong to it. */
  function artifactsFrom(text, fallback) {
    const all = fences(text).filter((b) => b.code.trim() && (b.closed || MAIN.has(b.lang)));
    const pages = all.filter((b) => b.lang === 'html');
    const comps = all.filter((b) => b.lang === 'jsx' || b.lang === 'tsx');
    const support = all.filter((b) => ['css', 'js', 'ts', 'json'].includes(b.lang));
    const out = [];
    const add = (b, files) => out.push({ title: titleOf(b, fallback), lang: b.lang, code: b.code.trim(), name: b.name, files: files.map((f) => ({ name: f.name, lang: f.lang, code: f.code })), truncated: !b.closed, at: b.start });
    const linked = new Set(pages.length ? comps.filter((c) => c.name && pages.some((p) => p.code.includes(c.name.split('/').pop()))) : []);
    // Several named pages are one site (index.html first); pages without a name are artifacts of their own.
    const named = pages.filter((p) => p.name);
    const site = named.length > 1 ? (named.find((p) => /(^|\/)index\.html?$/i.test(p.name)) || named[0]) : null;
    for (const p of pages) {
      if (site && p.name && p !== site) continue;
      // css / js without a page of their own go with the page; with several pages only what the page mentions.
      const mine = support.filter((s) => pages.length === 1 || p === site || (s.name && p.code.includes(s.name.split('/').pop())));
      add(p, [...mine, ...linked, ...(p === site ? named.filter((x) => x !== p) : [])]);
    }
    const free = comps.filter((c) => !linked.has(c));
    if (free.length) {
      const used = (c) => free.some((o) => o !== c && c.name && new RegExp(`from\\s*["'][^"']*\\b${base(c.name).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?:\\.\\w+)?["']`).test(o.code));
      const roots = free.filter((c) => !c.name || !used(c));
      for (const c of roots.length ? roots : [free[0]]) add(c, [...(pages.length ? [] : support), ...free.filter((o) => o !== c && o.name)]);
    }
    for (const b of all) if (b.lang === 'svg' || b.lang === 'mermaid') add(b, []);
    return out.sort((a, b) => a.at - b.at);
  }

  const api = { fences, artifactsFrom, titleOf, guess, previewable: (lang) => PREVIEW.has(lang) };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.pzArtifactParse = api;
})(typeof window !== 'undefined' ? window : globalThis);
