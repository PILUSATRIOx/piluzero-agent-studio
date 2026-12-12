/**
 * Builds renderer/index.html from the original single-file web app.
 *
 *   npm run sync:renderer      (node scripts/patch-renderer.js [path/to/piluzero_sang_penjaga_agent_studio.html])
 *
 * The original file is only READ, never modified. The patches live in scripts/renderer/*.js, one file per feature,
 * and run in file-name order. Every patch is anchored on an exact, unique snippet: a missing anchor stops the build,
 * so a future version of the web app can be synced again safely.
 */
const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '..');
const src = path.resolve(process.argv[2] || path.join(root, '..', 'piluzero_sang_penjaga_agent_studio.html'));
const out = path.join(root, 'renderer', 'index.html');
const parts = path.join(__dirname, 'renderer');
let html = fs.readFileSync(src, 'utf8').replace(/\r\n/g, '\n');
let count = 0;
let current = '';

const fail = (why, label) => { throw new Error(`[patch] ${current}: ${why}: ${label}`); };
const done = () => { count++; };

/** Replaces one exact snippet that must occur exactly once. */
function patch(label, find, replace) {
  const first = html.indexOf(find);
  if (first < 0) fail('anchor not found', label);
  if (html.indexOf(find, first + find.length) >= 0) fail('anchor not unique', label);
  html = html.slice(0, first) + (typeof replace === 'function' ? replace(find) : replace) + html.slice(first + find.length);
  done();
}
/** For tags that also appear inside generated-HTML template strings: the first or the last occurrence. */
function patchEdge(label, find, replace, which) {
  const idx = which === 'last' ? html.lastIndexOf(find) : html.indexOf(find);
  if (idx < 0) fail('anchor not found', label);
  html = html.slice(0, idx) + replace + html.slice(idx + find.length);
  done();
}
function patchRegex(label, re, replace) {
  if (!re.test(html)) fail('regex not found', label);
  re.lastIndex = 0;
  html = html.replace(re, replace);
  done();
}
/** Replaces everything from `from` (unique) up to `to`; withEnd also removes `to` itself. */
function patchBetween(label, from, to, replace, withEnd) {
  const i = html.indexOf(from);
  if (i < 0) fail('start not found', label);
  if (html.indexOf(from, i + from.length) >= 0) fail('start not unique', label);
  const j = html.indexOf(to, i + from.length);
  if (j < 0) fail('end not found', label);
  html = html.slice(0, i) + replace + html.slice(withEnd ? j + to.length : j);
  done();
}
/** Free-form edit of the whole page. */
function edit(fn) { html = fn(html); done(); }

for (const name of fs.readdirSync(parts).filter((f) => /^\d\d-.*\.js$/.test(f)).sort()) {
  current = name;
  const before = count;
  require(path.join(parts, name))({ patch, patchEdge, patchRegex, patchBetween, edit, root, path, fs });
  console.log(`[patch] ${name.padEnd(18)} ${count - before} patch`);
}

fs.writeFileSync(out, html);
console.log(`[patch] ${count} patch -> ${path.relative(root, out)} (${(html.length / 1024).toFixed(0)} KB)`);
