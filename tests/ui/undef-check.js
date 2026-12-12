/**
 * Finds names that nothing defines in renderer/desktop/** and in the scripts of renderer/index.html (a typo, or a helper left behind when code moved to another
 * file): such a name only fails at run time, and often inside a try / catch where nobody sees it.
 *
 *   node tests/ui/undef-check.js
 *
 * Uses the acorn parser (a dev dependency); no network, no configuration.
 */
'use strict';
const fs = require('fs');
const path = require('path');
const acorn = require('acorn');

const ROOT = path.resolve(__dirname, '..', '..');
const html = fs.readFileSync(path.join(ROOT, 'renderer', 'index.html'), 'utf8');
const walkDir = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walkDir(path.join(d, e.name)) : e.name.endsWith('.js') ? [path.join(d, e.name)] : []));

// Everything the page itself declares at the top level of its inline scripts.
const page = new Set();
const inline = [];
for (const m of html.matchAll(/<script>([\s\S]*?)<\/script>/g)) {
  let ast;
  const line = html.slice(0, m.index).split('\n').length - 1;
  try { ast = acorn.parse(m[1], { ecmaVersion: 'latest' }); } catch (e) { console.log(`renderer/index.html:${line + e.loc.line} ${e.message}`); process.exit(1); }
  inline.push([m[1], line]);
  for (const n of ast.body) {
    if (n.type === 'FunctionDeclaration' || n.type === 'ClassDeclaration') page.add(n.id.name);
    if (n.type === 'VariableDeclaration') n.declarations.forEach((d) => names(d.id).forEach((x) => page.add(x)));
  }
}
const BROWSER = new Set(('window document navigator location localStorage sessionStorage console setTimeout clearTimeout setInterval clearInterval ' +
  'requestAnimationFrame cancelAnimationFrame performance fetch URL URLSearchParams Blob File FileReader FormData Headers Request Response Image Audio ' +
  'AudioContext AudioWorkletNode OfflineAudioContext webkitAudioContext MediaRecorder MutationObserver ResizeObserver IntersectionObserver AbortController AbortSignal ' +
  'DOMParser XMLSerializer Node NodeFilter Element HTMLElement Event CustomEvent KeyboardEvent PointerEvent MouseEvent MessageEvent CSS getComputedStyle matchMedia ' +
  'innerWidth innerHeight devicePixelRatio crypto TextEncoder TextDecoder atob btoa alert confirm prompt Notification speechSynthesis SpeechSynthesisUtterance ' +
  'queueMicrotask structuredClone indexedDB DOMException DecompressionStream EventSource WebSocket Worker history screen self globalThis undefined NaN Infinity isNaN isFinite parseInt parseFloat ' +
  'encodeURIComponent decodeURIComponent encodeURI decodeURI escape unescape eval Object Array String Number Boolean Symbol BigInt Math Date RegExp Map Set WeakMap WeakSet ' +
  'Promise Proxy Reflect JSON Intl Error TypeError RangeError SyntaxError Function ArrayBuffer SharedArrayBuffer DataView Uint8Array Uint8ClampedArray Int16Array Uint16Array Int32Array Uint32Array ' +
  'Float32Array Float64Array module require exports lucide arguments').split(/\s+/));

function names(p) {
  if (!p) return [];
  if (p.type === 'Identifier') return [p.name];
  if (p.type === 'ObjectPattern') return p.properties.flatMap((x) => names(x.type === 'RestElement' ? x.argument : x.value));
  if (p.type === 'ArrayPattern') return p.elements.flatMap(names);
  if (p.type === 'AssignmentPattern') return names(p.left);
  if (p.type === 'RestElement') return names(p.argument);
  return [];
}
function hoist(node, scope) { // var / function / let / const / class directly or deeply inside a function body
  const visit = (n, top) => {
    if (!n || typeof n !== 'object') return;
    if (Array.isArray(n)) { n.forEach((x) => visit(x, top)); return; }
    if (!n.type) return;
    if (n.type === 'FunctionDeclaration' || n.type === 'ClassDeclaration') { if (n.id) scope.add(n.id.name); if (n.type === 'FunctionDeclaration') return; }
    if (/^(FunctionExpression|ArrowFunctionExpression)$/.test(n.type)) return;
    if (n.type === 'VariableDeclaration') n.declarations.forEach((d) => names(d.id).forEach((x) => scope.add(x)));
    if (n.type === 'CatchClause') names(n.param).forEach((x) => scope.add(x));
    for (const k of Object.keys(n)) if (k !== 'type') visit(n[k], false);
  };
  visit(node, true);
}
let bad = 0;
const sources = walkDir(path.join(ROOT, 'renderer', 'desktop')).map((f) => [f, fs.readFileSync(f, 'utf8'), 0]).concat(inline.map(([src, line]) => [path.join(ROOT, 'renderer', 'index.html'), src, line]));
for (const [file, src, offset] of sources) {
  const ast = acorn.parse(src, { ecmaVersion: 'latest', locations: true, sourceType: 'script' });
  const seen = new Set();
  const look = (n, scopes, parent, key) => {
    if (!n || typeof n !== 'object') return;
    if (Array.isArray(n)) { n.forEach((x) => look(x, scopes, parent, key)); return; }
    if (!n.type) return;
    if (/Function/.test(n.type)) {
      const sc = new Set();
      n.params.forEach((p) => names(p).forEach((x) => sc.add(x)));
      if (n.id) sc.add(n.id.name);
      hoist(n.body, sc);
      const next = [...scopes, sc];
      n.params.forEach((p) => look(p, next, n, 'params'));
      look(n.body, next, n, 'body');
      return;
    }
    if (n.type === 'Identifier') {
      if (parent.type === 'MemberExpression' && key === 'property' && !parent.computed) return;
      if (parent.type === 'Property' && key === 'key' && !parent.computed) return;
      if (/^(LabeledStatement|BreakStatement|ContinueStatement)$/.test(parent.type)) return;
      if (parent.type === 'UnaryExpression' && parent.operator === 'typeof') return;
      if (parent.type === 'MethodDefinition' && key === 'key') return;
      if (!scopes.some((s) => s.has(n.name)) && !page.has(n.name) && !BROWSER.has(n.name) && !seen.has(n.name)) {
        // Names guarded by `typeof x !== 'undefined'` somewhere in the same file are optional on purpose.
        if (new RegExp('typeof ' + n.name + '\\b').test(src)) return;
        seen.add(n.name);
        bad++;
        console.log(`${path.relative(ROOT, file)}:${offset + n.loc.start.line} "${n.name}" tidak pernah didefinisikan`);
      }
      return;
    }
    for (const k of Object.keys(n)) if (k !== 'loc') look(n[k], scopes, n, k);
  };
  const top = new Set();
  hoist(ast.body, top);
  look(ast.body, [top], ast, 'body');
}
console.log(bad ? `${bad} nama tidak dikenal` : `OK: semua nama di renderer/desktop dan index.html dikenal (${page.size} dari halaman)`);
process.exit(bad ? 1 : 0);
