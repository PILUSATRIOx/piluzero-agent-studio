/**
 * Turns an artifact (what the AI wrote) into a small web site held in memory: { 'index.html': ..., 'style.css': ... }.
 * Pure functions, no Electron: tests/artifact-compose.test.js runs them in plain Node.
 *
 * Languages: html (with the css / js blocks of the same message), svg, mermaid, jsx / tsx (React), markdown.
 */
'use strict';

const REACT_MAP = {
  react: '/__pz/react.mjs',
  'react-dom': '/__pz/react-dom.mjs',
  'react-dom/client': '/__pz/react-dom.mjs',
  'react/jsx-runtime': '/__pz/jsx-runtime.mjs',
  'react/jsx-dev-runtime': '/__pz/jsx-runtime.mjs'
};
const RUNTIME = '<script src="/__pz/runtime.js"></script>';
const IMPORT_MAP = `<script type="importmap">${JSON.stringify({ imports: REACT_MAP })}</script>`;
const REACT_UMD = '<script src="/__pz/react.development.js"></script><script src="/__pz/react-dom.development.js"></script>';

const esc = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
// Text that goes inside a <script> element: "</script>" must not end it early.
const scriptJson = (v) => JSON.stringify(v).replace(/</g, '\\u003c').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');

/** Puts `extra` at the very start of <head> (or of the page), so it runs before anything the page loads. */
function injectHead(html, extra) {
  const s = String(html);
  const m = /<head(?:\s[^>]*)?>/i.exec(s) || /<html(?:\s[^>]*)?>/i.exec(s) || /^\s*<!doctype[^>]*>/i.exec(s);
  if (m) { const at = m.index + m[0].length; return s.slice(0, at) + extra + s.slice(at); }
  return '<!DOCTYPE html>' + extra + s; // a fragment: standards mode instead of quirks mode
}

/** Every page gets the runtime; pages with module scripts and no import map of their own also get React. */
function preparePage(html) {
  const s = String(html);
  const modules = /<script\b[^>]*type\s*=\s*["']?module/i.test(s);
  const ownMap = /<script\b[^>]*type\s*=\s*["']?importmap/i.test(s);
  const babel = /<script\b[^>]*type\s*=\s*["']?text\/babel/i.test(s);
  return injectHead(s, RUNTIME + (modules && !ownMap && !babel ? IMPORT_MAP : ''));
}

// --------------------------------------------------------------------------- JavaScript modules
const IMPORT_RE = /(\bimport\s*(?:[\w$*{][\w\s$*{},]*?\bfrom\s*)?|\bexport\s*(?:\*(?:\s*as\s+[\w$]+)?|\{[^}]*\})\s*from\s*|\bimport\s*\(\s*)(["'])([^"'\n]+)\2/g;
const isBare = (s) => !/^(?:\.{0,2}\/|[a-z][a-z0-9+.-]*:|#)/i.test(s);

/** Packages come from esm.sh (React stays the bundled copy); a css import becomes a module that adds the style. */
function rewriteImports(code) {
  return String(code).replace(IMPORT_RE, (all, head, q, spec) => {
    if (REACT_MAP[spec]) return `${head}${q}${REACT_MAP[spec]}${q}`;
    if (isBare(spec)) return `${head}${q}https://esm.sh/${spec}${spec.includes('?') ? '&' : '?'}external=react,react-dom${q}`;
    if (/^\.{0,2}\/.*\.(css|svg|png|jpe?g|gif|webp|json)$/i.test(spec)) return `${head}${q}${spec}?pz-module${q}`;
    return all;
  });
}
const hasBareImport = (code) => { IMPORT_RE.lastIndex = 0; let m; while ((m = IMPORT_RE.exec(code))) if (isBare(m[3]) || /\.(css|svg|png|jpe?g|gif|webp|json)$/i.test(m[3])) return true; return false; };

/**
 * JSX / TypeScript -> JavaScript with oxc (Rust). `oxc` is the oxc-transform module.
 * => { code } or { error } with the line, the column and the code around the mistake.
 */
function compileScript(name, code, oxc) {
  const r = oxc.transformSync(name, String(code), { lang: /\.ts$/i.test(name) ? 'ts' : 'tsx', sourceType: 'module', jsx: { runtime: 'classic' }, target: 'es2022' });
  if (r.errors && r.errors.length) {
    return { error: r.errors.slice(0, 3).map((e) => `${e.message}${e.codeframe ? '\n' + e.codeframe : ''}`.replace(/\u001b\[[0-9;]*m/g, '')).join('\n\n') };
  }
  return { code: rewriteImports(r.code) };
}

/** The component to mount: an explicit export, else the page renders itself, else `App` or the last component. */
function reactEntry(code) {
  const s = String(code);
  if (/\bexport\s+default\b|\bexport\s*\{[^}]*\bas\s+default\b/.test(s)) return { mount: true, append: '' };
  if (/\bcreateRoot\s*\(|\bReactDOM\s*\.\s*render\s*\(|\bhydrateRoot\s*\(/.test(s)) return { mount: false, append: '' };
  const names = [...s.matchAll(/^(?:export\s+)?(?:async\s+)?(?:function|class|const|let|var)\s+([A-Z][\w$]*)/gm)].map((m) => m[1]);
  const pick = names.includes('App') ? 'App' : names[names.length - 1];
  return pick ? { mount: true, append: `\nexport default ${pick};\n`, name: pick } : { mount: false, append: '', none: true };
}

function reactPage(entry, mount, title) {
  return `<!DOCTYPE html><html lang="id"><head>${RUNTIME}${IMPORT_MAP}${REACT_UMD}<script src="/__pz/react-globals.js"></script><script src="/__pz/tailwind.js"></script>
<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${esc(title)}</title><style>html,body{margin:0}body{background:#fff;font-family:system-ui,sans-serif}</style></head>
<body><div id="root"></div>${mount
    ? `<script type="module">import * as M from './${entry}';
const C = M.default;
if (!C) throw new Error('Komponen tidak punya export default.');
ReactDOM.createRoot(document.getElementById('root')).render(React.isValidElement(C) ? C : React.createElement(C));</script>`
    : `<script type="module" src="./${entry}"></script>`}</body></html>`;
}

// --------------------------------------------------------------------------- pages for the other languages
function svgPage(code, dark) {
  const svg = String(code).replace(/^[\s\S]*?(?=<svg[\s>])/i, '');
  return `<!DOCTYPE html><html><head>${RUNTIME}<meta charset="utf-8"><style>html,body{margin:0;height:100%}body{display:flex;align-items:center;justify-content:center;min-height:100vh;box-sizing:border-box;padding:16px;background:${dark ? '#14100C' : '#F4ECE0'}}svg{max-width:100%;max-height:calc(100vh - 32px)}svg:not([width]){width:100%}</style></head><body>${svg}</body></html>`;
}
function mermaidPage(code, dark) {
  const bg = dark ? '#14100C' : '#F4ECE0'; const ink = dark ? '#F2E8D8' : '#1B130C';
  const config = { startOnLoad: false, theme: dark ? 'dark' : 'base', themeVariables: { primaryColor: dark ? '#282019' : '#FAF5EC', primaryTextColor: ink, primaryBorderColor: ink, lineColor: '#B04125', fontFamily: 'ui-monospace, monospace' } };
  return `<!DOCTYPE html><html><head>${RUNTIME}<meta charset="utf-8"><style>body{margin:0;padding:24px;box-sizing:border-box;min-height:100vh;background:${bg};color:${ink};display:flex;align-items:center;justify-content:center;font-family:ui-monospace,monospace}#diag{width:100%;text-align:center}#diag svg{max-width:100%;height:auto}</style><script src="/__pz/mermaid.min.js"></script></head>
<body><div id="diag"></div><script>(async () => {
  const code = ${scriptJson(String(code))};
  mermaid.initialize(${scriptJson(config)});
  try { document.getElementById('diag').innerHTML = (await mermaid.render('pz_diagram', code)).svg; }
  catch (e) { document.querySelectorAll('[id^="dpz_diagram"]').forEach((n) => n.remove()); window.__pzReport('error', 'Diagram Mermaid tidak valid: ' + (e && e.message || e)); }
  window.__pzReport('rendered');
})();</script></body></html>`;
}
function markdownPage(code, dark) {
  const c = dark ? { bg: '#14100C', ink: '#F2E8D8', line: '#4a3d30', soft: '#282019', rust: '#E07A55' } : { bg: '#FAF5EC', ink: '#1B130C', line: '#C4B296', soft: '#EFE5D5', rust: '#B04125' };
  return `<!DOCTYPE html><html><head>${RUNTIME}<meta charset="utf-8"><style>body{margin:0 auto;padding:32px 28px;max-width:820px;background:${c.bg};color:${c.ink};font:15px/1.7 system-ui,sans-serif;overflow-wrap:anywhere}h1,h2,h3{line-height:1.25}h1{font-size:1.9em}a{color:${c.rust}}pre,code{font-family:ui-monospace,monospace;font-size:.92em;background:${c.soft}}code{padding:1px 4px}pre{padding:14px;overflow:auto}pre code{padding:0}table{border-collapse:collapse;display:block;overflow:auto}th,td{border:1px solid ${c.line};padding:6px 10px;text-align:left}blockquote{margin:0;padding-left:14px;border-left:3px solid ${c.rust}}img{max-width:100%}hr{border:0;border-top:1px solid ${c.line}}</style><script src="/__pz/marked.js"></script><script src="/__pz/purify.js"></script></head>
<body><script>document.body.insertAdjacentHTML('beforeend', DOMPurify.sanitize(marked.parse(${scriptJson(String(code))}, { gfm: true })));</script></body></html>`;
}

// --------------------------------------------------------------------------- html + css + js of one message
const clean = (p) => String(p || '').replace(/\\/g, '/').replace(/[?#].*$/, '').replace(/^(?:\.\/|\/)+/, '');
/** The css / js files a page asks for (local ones only), in order. */
function localRefs(html) {
  const refs = { css: [], js: [] };
  for (const m of String(html).matchAll(/<link\b[^>]*>/gi)) {
    const h = /\bhref\s*=\s*["']?([^"'\s>]+)/i.exec(m[0]);
    if (h && /stylesheet|\.css/i.test(m[0]) && !/^(?:[a-z]+:)?\/\//i.test(h[1])) refs.css.push(clean(h[1]));
  }
  for (const m of String(html).matchAll(/<script\b[^>]*\bsrc\s*=\s*["']?([^"'\s>]+)/gi)) if (!/^(?:[a-z]+:)?\/\//i.test(m[1])) refs.js.push(clean(m[1]));
  return refs;
}
/**
 * Adds the separate css / js blocks to the page: a named block is served under its name, an unnamed one takes the
 * name the page asks for, and whatever the page does not mention is linked at the end.
 */
function linkBlocks(html, blocks) {
  const files = {};
  let page = String(html);
  const refs = localRefs(page);
  const kindOf = (b) => (b.lang === 'css' ? 'css' : /^(?:js|javascript|mjs)$/.test(b.lang) ? 'js' : 'other');
  const named = blocks.filter((b) => b.name);
  named.forEach((b) => { files[clean(b.name)] = b.code; });
  const base = (p) => p.split('/').pop();
  const add = [];
  for (const b of blocks) {
    const kind = kindOf(b);
    if (kind === 'other') continue;
    if (b.name) {
      const n = clean(b.name);
      const ref = refs[kind].find((r) => r === n || base(r) === base(n));
      if (ref) files[ref] = b.code; else if (!page.includes(base(n))) add.push([kind, n]);
      continue;
    }
    const free = refs[kind].find((r) => !(r in files));
    const name = free || `pz-${kind}-${Object.keys(files).length + 1}.${kind}`;
    files[name] = b.code;
    if (!free) add.push([kind, name]);
  }
  const css = add.filter(([k]) => k === 'css').map(([, n]) => `<link rel="stylesheet" href="${esc(n)}">`).join('');
  const js = add.filter(([k]) => k === 'js').map(([, n]) => `<script${/\bimport\s.*from|\bexport\s/.test(files[n]) ? ' type="module"' : ''} src="${esc(n)}"></script>`).join('');
  if (css) page = /<\/head>/i.test(page) ? page.replace(/<\/head>/i, () => css + '</head>') : css + page;
  if (js) page = /<\/body>/i.test(page) ? page.replace(/<\/body>/i, () => js + '</body>') : page + js;
  return { page, files };
}

/** artifact { lang, code, title, files: [{ name, lang, code }] } => { files, error } */
function compose(art, opts) {
  const o = opts || {};
  const code = String(art.code || '');
  const extra = Array.isArray(art.files) ? art.files : [];
  switch (art.lang) {
    case 'svg': return { files: { 'index.html': svgPage(code, o.dark) } };
    case 'mermaid': return { files: { 'index.html': mermaidPage(code, o.dark) } };
    case 'markdown': return { files: { 'index.html': markdownPage(code, o.dark) } };
    case 'jsx': case 'tsx': {
      const entry = reactEntry(code);
      const files = {};
      extra.forEach((b, i) => { files[clean(b.name) || `pz-${i}.${b.lang}`] = b.code; });
      const folder = clean(art.name).includes('/') ? clean(art.name).replace(/[^/]*$/, '') : ''; // next to its own imports
      const name = `${folder}pz-artifact.${art.lang}`;
      files[name] = code + entry.append;
      files['index.html'] = reactPage(name, entry.mount, art.title || 'React');
      // Unnamed css blocks of the message belong to the component.
      const css = extra.map((b, i) => [b, i]).filter(([b]) => b.lang === 'css' && !code.includes(String(b.name || '\u0000'))).map(([b, i]) => `<link rel="stylesheet" href="${esc(clean(b.name) || `pz-${i}.css`)}">`).join('');
      if (css) files['index.html'] = files['index.html'].replace('</head>', () => css + '</head>');
      if (o.oxc) { const c = compileScript(name, files[name], o.oxc); if (c.error) return { files, error: c.error }; }
      return { files };
    }
    default: {
      const { page, files } = linkBlocks(code, extra);
      files['index.html'] = page;
      return { files };
    }
  }
}

/** The page with its css / js files written into it: one file that works anywhere. */
function inlineFiles(art) {
  const { page, files } = linkBlocks(String(art.code || ''), Array.isArray(art.files) ? art.files : []);
  return page
    .replace(/<link\b[^>]*>/gi, (tag) => { const h = /\bhref\s*=\s*["']?([^"'\s>]+)/i.exec(tag); const f = h && files[clean(h[1])]; return f != null && /stylesheet|\.css/i.test(tag) ? `<style>\n${f}\n</style>` : tag; })
    .replace(/<script\b([^>]*)\bsrc\s*=\s*["']?([^"'\s>]+)["']?([^>]*)><\/script>/gi, (tag, a, src, b) => { const f = files[clean(src)]; return f != null ? `<script${(a + b).replace(/\s+$/, '')}>\n${f.replace(/<\/script/gi, '<\\/script')}\n</script>` : tag; });
}

module.exports = { compose, inlineFiles, preparePage, injectHead, compileScript, rewriteImports, hasBareImport, reactEntry, reactPage, linkBlocks, localRefs, RUNTIME, REACT_MAP };
