/**
 * File search of the agent (pz_find / pz_grep).
 *
 * Engine: ripgrep, the Rust search engine VS Code ships (@vscode/ripgrep, resources/bin/rg.exe in the packaged app).
 * Measured on 2026-12-12 on the owner's PC, before it was used here:
 *   - names on C:            the JavaScript walk stopped at its limit of 60,000 entries; rg lists all 679,955 files
 *   - text in a work folder  the JavaScript scan read 186 files in 13.7 s and gave up; rg read all 5,106 in 10.5 s
 * so "not found" used to mean "not looked everywhere". The JavaScript walk stays as a reserve (no rg.exe, or a regular
 * expression only JavaScript understands) and still finds empty folders, which rg does not list.
 *
 * The same rules live in core/piluzero_core/search.py (CLI).
 */
'use strict';
const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');
const { spawn } = require('child_process');
const { StringDecoder } = require('string_decoder');

// Folders a recursive search never descends into (huge / system / generated).
const SKIP_DIRS = new Set(['node_modules', '.git', '$Recycle.Bin', 'System Volume Information', 'AppData', '__pycache__', '.venv', 'venv', '.next', '.cache']);
const MAX_FILE = 2 * 1024 * 1024; // text search skips bigger files
const FIND_MS = 60000;
const GREP_MS = 45000;

function escRe(s) { return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }
function globToRe(glob) {
  const g = String(glob || '*').replace(/\\/g, '/');
  let re = '';
  for (let i = 0; i < g.length; i++) {
    const ch = g[i];
    if (ch === '*') {
      if (g[i + 1] === '*') { re += '.*'; i++; if (g[i + 1] === '/') i++; } else re += '[^/]*';
    } else if (ch === '?') re += '[^/]';
    else if (ch === '{' && g.indexOf('}', i) > i) {
      const j = g.indexOf('}', i);
      re += '(' + g.slice(i + 1, j).split(',').map(escRe).join('|') + ')';
      i = j;
    } else re += escRe(ch);
  }
  return new RegExp('^' + re + '$', 'i');
}

// Breadth-first walk with hard limits; visit(full, dirent, rel) returns true to stop.
async function walkTree(root, visit, limits) {
  const started = Date.now();
  const maxEntries = (limits && limits.maxEntries) || 60000;
  const maxMs = (limits && limits.maxMs) || 12000;
  let seen = 0;
  const queue = [root];
  while (queue.length) {
    if (Date.now() - started > maxMs || seen > maxEntries) return { truncated: true, seen };
    const dir = queue.shift();
    let ents;
    try { ents = await fsp.readdir(dir, { withFileTypes: true }); } catch (_) { continue; }
    for (const e of ents) {
      seen++;
      const full = path.join(dir, e.name);
      const rel = path.relative(root, full).replace(/\\/g, '/');
      if (e.isDirectory() && !e.isSymbolicLink() && !SKIP_DIRS.has(e.name)) queue.push(full);
      if (await visit(full, e, rel)) return { truncated: true, seen, stopped: true };
    }
  }
  return { truncated: false, seen };
}

let rgCache;
/** Path of rg.exe: packaged resources, then node_modules (development); null when there is none. */
function rgPath() {
  if (rgCache !== undefined) return rgCache;
  if (process.env.PILUZERO_RG === 'off') return (rgCache = null); // tests: the reserve engine
  const exe = process.platform === 'win32' ? 'rg.exe' : 'rg';
  const tries = [
    process.resourcesPath && path.join(process.resourcesPath, 'bin', exe),
    path.join(__dirname, '..', '..', 'node_modules', '@vscode', `ripgrep-${process.platform}-${process.arch}`, 'bin', exe)
  ].filter(Boolean);
  rgCache = tries.find((p) => { try { return fs.statSync(p).isFile(); } catch (_) { return false; } }) || null;
  return rgCache;
}
const skipArgs = () => [...SKIP_DIRS].flatMap((d) => ['--glob', '!**/' + d + '/**']);
const COMMON = ['--no-config', '--hidden', '--no-ignore', '--no-messages'];

/** Runs rg and hands every record (split at `sep`) to `take`; take() returns true to stop early. */
function runRg(args, cwd, sep, maxMs, take) {
  return new Promise((resolve, reject) => {
    const child = spawn(rgPath(), args, { cwd, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    const dec = new StringDecoder('utf8');
    let rest = '';
    let err = '';
    let stopped = '';
    const stop = (why) => { if (!stopped) { stopped = why; try { child.kill(); } catch (_) {} } };
    const timer = setTimeout(() => stop('time'), maxMs);
    child.stdout.on('data', (b) => {
      if (stopped) return;
      const parts = (rest + dec.write(b)).split(sep);
      rest = parts.pop();
      for (const p of parts) if (p && take(p)) { stop('limit'); return; }
    });
    child.stderr.on('data', (b) => { if (err.length < 4000) err += b; });
    child.on('error', (e) => { clearTimeout(timer); reject(e); });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (!stopped && rest) take(rest);
      resolve({ code, stopped, err });
    });
  });
}

const depthOf = (p) => p.split(/[\\/]/).length;
const byDepth = (a, b) => depthOf(a.path) - depthOf(b.path) || a.path.localeCompare(b.path);

/** Names (glob) below base. => { matches: [{path, type, size, modified}], truncated, scanned } */
async function findFiles(base, pattern, opts) {
  const pat = String(pattern || '*').trim() || '*';
  const re = globToRe(pat);
  const byName = !/[\\/]/.test(pat);
  const limit = Math.min(Number(opts && opts.limit) || 200, 1000);
  await fsp.stat(base);
  const found = new Map(); // path -> 'file' | 'dir'
  const add = (full, type) => { if (found.size < limit && !found.has(full)) found.set(full, type); return found.size >= limit; };
  let scanned = 0;
  let complete = false;

  let walking = true;
  const walk = walkTree(base, async (full, e, rel) => (re.test(byName ? e.name : rel) ? add(full, e.isDirectory() ? 'dir' : 'file') : !walking));
  if (rgPath()) {
    const dirs = new Set();
    const r = await runRg(['--files', '--null', ...COMMON, ...skipArgs()], base, '\0', FIND_MS, (p) => {
      scanned++;
      const rel = p.replace(/^\.[\\/]/, '').replace(/\\/g, '/');
      const cut = rel.lastIndexOf('/');
      if (re.test(byName ? rel.slice(cut + 1) : rel) && add(path.join(base, rel), 'file')) return true;
      for (let d = cut > 0 ? rel.slice(0, cut) : ''; d && !dirs.has(d); d = d.includes('/') ? d.slice(0, d.lastIndexOf('/')) : '') {
        dirs.add(d);
        if (re.test(byName ? d.slice(d.lastIndexOf('/') + 1) : d) && add(path.join(base, d), 'dir')) return true;
      }
      return false;
    }).catch(() => null);
    complete = !!r && !r.stopped;
    scanned += dirs.size;
  }
  if (found.size >= limit) walking = false;
  const w = await walk;
  if (!w.truncated) complete = true;
  const matches = [...found].map(([p, type]) => ({ path: p, type, size: 0, modified: null })).sort(byDepth);
  for (const m of matches) {
    if (m.type === 'file') { try { const st = await fsp.stat(m.path); m.size = st.size; m.modified = st.mtime.toISOString(); } catch (_) {} }
  }
  return { pattern: pat, matches, truncated: !complete || found.size >= limit, scanned: Math.max(scanned, w.seen) };
}

// Text of a cloud-only OneDrive file would be downloaded just by reading it: below a bigger folder (the user profile,
// a drive) that folder is left out, and the result says so. Asked for directly, it is searched.
function cloudBelow(base) {
  const b = path.resolve(base).toLowerCase() + path.sep;
  return [...new Set([process.env.OneDrive, process.env.OneDriveConsumer, process.env.OneDriveCommercial].filter(Boolean).map((p) => path.resolve(p)))]
    .filter((p) => p.toLowerCase().startsWith(b.replace(/\\\\$/, '\\')));
}

/** Text (or regex) in files. => { matches: [{path, line, text}], filesSearched, truncated, skipped } */
async function grepFiles(base, query, opts) {
  const o = opts || {};
  const q = String(query || '');
  if (!q) throw new Error('Kata kunci pencarian kosong.');
  let re;
  try { re = o.regex ? new RegExp(q, o.caseSensitive ? '' : 'i') : new RegExp(escRe(q), o.caseSensitive ? '' : 'i'); } catch (e) { throw new Error('Regex tidak valid: ' + e.message); }
  const st = await fsp.stat(base);
  const limit = Math.min(Number(o.limit) || 120, 1000);
  const matches = [];
  const skipped = st.isFile() ? [] : cloudBelow(base);
  if (rgPath()) {
    let files = null;
    const args = ['--json', ...COMMON, ...skipArgs(), '--max-filesize', String(MAX_FILE), o.caseSensitive ? '--case-sensitive' : '--ignore-case'];
    if (o.glob) args.push('--iglob', String(o.glob).replace(/\\/g, '/'));
    skipped.forEach((p) => args.push('--glob', '!' + path.relative(base, p).replace(/\\/g, '/') + '/**'));
    if (!o.regex) args.push('--fixed-strings');
    args.push('-e', q, '--', st.isFile() ? path.basename(base) : '.');
    const cwd = st.isFile() ? path.dirname(base) : base;
    const text = (v) => (v && v.text != null ? v.text : v && v.bytes ? Buffer.from(v.bytes, 'base64').toString('utf8') : '');
    const r = await runRg(args, cwd, '\n', GREP_MS, (line) => {
      let ev;
      try { ev = JSON.parse(line); } catch (_) { return false; }
      if (ev.type === 'match') matches.push({ path: path.join(cwd, text(ev.data.path)), line: ev.data.line_number, text: text(ev.data.lines).trim().slice(0, 240) });
      else if (ev.type === 'end' && ev.data.binary_offset != null) { // binary file: not text
        const p = path.join(cwd, text(ev.data.path));
        for (let i = matches.length - 1; i >= 0 && matches[i].path === p; i--) matches.pop();
      } else if (ev.type === 'summary') files = ev.data.stats.searches;
      return matches.length >= limit;
    }).catch(() => null);
    // Exit code 2 without a summary: the Rust engine refused the expression (look-around, back-references).
    if (r && (r.stopped || files !== null)) {
      matches.sort((a, b) => a.path.localeCompare(b.path) || a.line - b.line);
      return { query: q, matches, filesSearched: files, truncated: !!r.stopped, timedOut: r.stopped === 'time', skipped };
    }
    matches.length = 0;
  }
  // Reserve: JavaScript.
  const globRe = o.glob ? globToRe(o.glob) : null;
  let filesSearched = 0;
  const scanFile = async (full, name, rel) => {
    if (globRe && !globRe.test(/[\\/]/.test(o.glob) ? rel : name)) return false;
    let s;
    try { s = await fsp.stat(full); } catch (_) { return false; }
    if (s.size > MAX_FILE) return false;
    let body;
    try { body = await fsp.readFile(full, 'utf8'); } catch (_) { return false; }
    if (body.slice(0, 8000).includes('\u0000')) return false;
    filesSearched++;
    const lines = body.split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      if (re.test(lines[i])) {
        matches.push({ path: full, line: i + 1, text: lines[i].trim().slice(0, 240) });
        if (matches.length >= limit) return true;
      }
    }
    return false;
  };
  let walk = { truncated: false };
  if (st.isFile()) await scanFile(base, path.basename(base), path.basename(base));
  else walk = await walkTree(base, async (full, e, rel) => (e.isFile() && !skipped.some((p) => full.startsWith(p + path.sep)) ? scanFile(full, e.name, rel) : false), { maxMs: GREP_MS });
  return { query: q, matches, filesSearched, truncated: walk.truncated || matches.length >= limit, timedOut: walk.truncated && !walk.stopped, skipped };
}

module.exports = { findFiles, grepFiles, globToRe, walkTree, rgPath, SKIP_DIRS };
