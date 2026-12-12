"""File search of the agent (pz_find / pz_grep): the same engine and the same rules as src/files/search.js.

Engine: ripgrep (Rust, the one VS Code ships). The plain Python walk stays as a reserve: no rg.exe, or a regular
expression only Python understands. It also finds empty folders, which ripgrep does not list.
"""
from __future__ import annotations

import base64
import json
import os
import re
import subprocess
import sys
import threading
import time
from datetime import datetime, timezone

from .jsutil import js_or_num, js_slice, js_trim

SKIP_DIRS = {'node_modules', '.git', '$Recycle.Bin', 'System Volume Information', 'AppData', '__pycache__', '.venv', 'venv', '.next', '.cache'}
MAX_FILE = 2 * 1024 * 1024
FIND_MS = 60000
GREP_MS = 45000
IS_WIN = sys.platform == 'win32'
NO_WINDOW = 0x08000000 if IS_WIN else 0
_COMMON = ['--no-config', '--hidden', '--no-ignore', '--no-messages']


def iso(ts: float) -> str:
    return datetime.fromtimestamp(ts, timezone.utc).isoformat(timespec='milliseconds').replace('+00:00', 'Z')


def glob_to_re(glob) -> re.Pattern:
    g = str(glob or '*').replace('\\', '/')
    out = ''
    i = 0
    while i < len(g):
        ch = g[i]
        if ch == '*':
            if i + 1 < len(g) and g[i + 1] == '*':
                out += '.*'
                i += 1
                if i + 1 < len(g) and g[i + 1] == '/':
                    i += 1
            else:
                out += '[^/]*'
        elif ch == '?':
            out += '[^/]'
        elif ch == '{' and g.find('}', i) > i:
            j = g.find('}', i)
            out += '(' + '|'.join(re.escape(x) for x in g[i + 1:j].split(',')) + ')'
            i = j
        else:
            out += re.escape(ch)
        i += 1
    return re.compile(out + '\\Z', re.I | re.S)


def _is_link(entry) -> bool:
    try:
        return entry.is_symlink() or bool(getattr(entry, 'is_junction', lambda: False)())
    except OSError:
        return False


def _is_dir(entry) -> bool:
    try:
        return entry.is_dir(follow_symlinks=False)
    except OSError:
        return False


def walk_tree(root: str, visit, max_entries: int = 60000, max_ms: int = 12000) -> dict:
    """Breadth-first walk with hard limits; visit(full, entry, rel) returns True to stop."""
    started = time.monotonic()
    seen = 0
    queue = [root]
    while queue:
        if (time.monotonic() - started) * 1000 > max_ms or seen > max_entries:
            return {'truncated': True, 'seen': seen}
        d = queue.pop(0)
        try:
            with os.scandir(d) as it:
                ents = list(it)
        except OSError:
            continue
        for e in ents:
            seen += 1
            full = os.path.join(d, e.name)
            rel = os.path.relpath(full, root).replace('\\', '/')
            if _is_dir(e) and not _is_link(e) and e.name not in SKIP_DIRS:
                queue.append(full)
            if visit(full, e, rel):
                return {'truncated': True, 'seen': seen, 'stopped': True}
    return {'truncated': False, 'seen': seen}


def rg_path() -> str | None:
    """rg.exe: named by the desktop app, next to the packaged core (resources/bin), or node_modules (development)."""
    if os.environ.get('PILUZERO_RG') == 'off':  # tests: the reserve engine
        return None
    exe = 'rg.exe' if IS_WIN else 'rg'
    here = os.path.dirname(os.path.abspath(__file__))
    tries = [
        os.path.join(os.path.dirname(os.path.dirname(here)), 'bin', exe),  # resources/core/piluzero_core -> resources/bin
        os.path.join(os.path.dirname(os.path.dirname(here)), 'node_modules', '@vscode', 'ripgrep-win32-x64', 'bin', exe),
    ]
    return next((p for p in tries if os.path.isfile(p)), None)


def _skip_args() -> list:
    return [a for d in sorted(SKIP_DIRS) for a in ('--glob', '!**/' + d + '/**')]


def _run_rg(args: list, cwd: str, sep: bytes, max_ms: int, take) -> dict:
    """Runs rg and hands every record (split at `sep`) to take(str), which returns True to stop early."""
    p = subprocess.Popen([rg_path(), *args], cwd=cwd, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE,
                         stderr=subprocess.DEVNULL, creationflags=NO_WINDOW)
    stopped = ['']

    def stop(why):
        if not stopped[0]:
            stopped[0] = why
            try:
                p.kill()
            except OSError:
                pass

    timer = threading.Timer(max_ms / 1000, stop, ('time',))
    timer.daemon = True
    timer.start()
    rest = b''
    try:
        while not stopped[0]:
            chunk = p.stdout.read1(65536)
            if not chunk:
                break
            parts = (rest + chunk).split(sep)
            rest = parts.pop()
            for part in parts:
                if part and take(part.decode('utf-8', 'replace')):
                    stop('limit')
                    break
        if not stopped[0] and rest:
            take(rest.decode('utf-8', 'replace'))
    finally:
        timer.cancel()
        p.stdout.close()
        code = p.wait()
    return {'code': code, 'stopped': stopped[0]}


def _depth(p: str) -> int:
    return len(re.split('[\\\\/]', p))


def find_files(base: str, pattern, limit=None) -> dict:
    """Names (glob) below base."""
    pat = js_trim(str(pattern or '*')) or '*'
    rx = glob_to_re(pat)
    by_name = not re.search('[\\\\/]', pat)
    lim = min(js_or_num(limit, 200), 1000)
    os.stat(base)
    found: dict = {}
    lock = threading.Lock()

    def add(full, kind):
        with lock:
            if len(found) < lim and full not in found:
                found[full] = kind
            return len(found) >= lim

    walking = [True]
    walked: dict = {}

    def visit(full, e, rel):
        if rx.match(e.name if by_name else rel):
            return add(full, 'dir' if _is_dir(e) else 'file')
        return not walking[0]

    walker = threading.Thread(target=lambda: walked.update(walk_tree(base, visit)), daemon=True)
    walker.start()
    scanned = [0]
    dirs: set = set()
    complete = False
    if rg_path():
        def take(p):
            scanned[0] += 1
            rel = re.sub(r'^\.[\\/]', '', p).replace('\\', '/')
            cut = rel.rfind('/')
            if rx.match(rel[cut + 1:] if by_name else rel) and add(os.path.join(base, os.path.normpath(rel)), 'file'):
                return True
            d = rel[:cut] if cut > 0 else ''
            while d and d not in dirs:
                dirs.add(d)
                if rx.match(d[d.rfind('/') + 1:] if by_name else d) and add(os.path.join(base, os.path.normpath(d)), 'dir'):
                    return True
                d = d[:d.rfind('/')] if '/' in d else ''
            return False
        try:
            complete = not _run_rg(['--files', '--null', *_COMMON, *_skip_args()], base, b'\0', FIND_MS, take)['stopped']
        except OSError:
            complete = False
        scanned[0] += len(dirs)
    if len(found) >= lim:
        walking[0] = False
    walker.join()
    if not walked.get('truncated'):
        complete = True
    matches = []
    for p, kind in sorted(found.items(), key=lambda kv: (_depth(kv[0]), kv[0].casefold(), kv[0])):
        size, modified = 0, None
        if kind == 'file':
            try:
                st = os.stat(p)
                size, modified = st.st_size, iso(st.st_mtime)
            except OSError:
                pass
        matches.append({'path': p, 'type': kind, 'size': size, 'modified': modified})
    return {'pattern': pat, 'matches': matches, 'truncated': not complete or len(found) >= lim,
            'scanned': max(scanned[0], walked.get('seen', 0))}


def cloud_below(base: str) -> list:
    """Reading a cloud-only OneDrive file downloads it: below a bigger folder (the user profile, a drive) that folder
    is left out, and the result says so. Asked for directly, it is searched."""
    b = os.path.abspath(base).lower().rstrip('\\/') + os.sep
    out = []
    for k in ('OneDrive', 'OneDriveConsumer', 'OneDriveCommercial'):
        p = os.environ.get(k)
        p = os.path.abspath(p) if p else ''
        if p and p.lower().startswith(b) and p not in out:
            out.append(p)
    return out


def grep_files(base: str, query, glob=None, regex=False, case_sensitive=False, limit=None) -> dict:
    """Text (or regex) in files."""
    q = str(query or '')
    if not q:
        raise OSError('Kata kunci pencarian kosong.')
    try:
        rx = re.compile(q if regex else re.escape(q), 0 if case_sensitive else re.I)
    except re.error as e:
        raise OSError('Regex tidak valid: ' + str(e)) from None
    lim = min(js_or_num(limit, 120), 1000)
    one = os.path.isfile(base)
    matches: list = []
    skipped = [] if one else cloud_below(base)
    if rg_path():
        files = [None]
        cwd = os.path.dirname(base) if one else base
        args = ['--json', *_COMMON, *_skip_args(), '--max-filesize', str(MAX_FILE), '--case-sensitive' if case_sensitive else '--ignore-case']
        if glob:
            args += ['--iglob', str(glob).replace('\\', '/')]
        for p in skipped:
            args += ['--glob', '!' + os.path.relpath(p, base).replace('\\', '/') + '/**']
        if not regex:
            args.append('--fixed-strings')
        args += ['-e', q, '--', os.path.basename(base) if one else '.']

        def text(v):
            if not v:
                return ''
            return v['text'] if v.get('text') is not None else base64.b64decode(v.get('bytes') or '').decode('utf-8', 'replace')

        def full(v):
            return os.path.normpath(os.path.join(cwd, text(v)))

        def take(line):
            try:
                ev = json.loads(line)
            except ValueError:
                return False
            d = ev.get('data') or {}
            if ev.get('type') == 'match':
                matches.append({'path': full(d['path']), 'line': d['line_number'], 'text': js_slice(js_trim(text(d['lines'])), 0, 240)})
            elif ev.get('type') == 'end' and d.get('binary_offset') is not None:
                p = full(d['path'])
                matches[:] = [m for m in matches if m['path'] != p]
            elif ev.get('type') == 'summary':
                files[0] = d['stats']['searches']
            return len(matches) >= lim
        try:
            r = _run_rg(args, cwd, b'\n', GREP_MS, take)
        except OSError:
            r = None
        # No summary and not stopped by us: the Rust engine refused the expression (look-around, back-references).
        if r and (r['stopped'] or files[0] is not None):
            matches.sort(key=lambda m: (m['path'].casefold(), m['path'], m['line']))
            return {'query': q, 'matches': matches, 'filesSearched': files[0], 'truncated': bool(r['stopped']),
                    'timedOut': r['stopped'] == 'time', 'skipped': skipped}
        matches.clear()
    # Reserve: Python.
    glob_rx = glob_to_re(glob) if glob else None
    by_path = bool(glob and re.search('[\\\\/]', str(glob)))
    searched = [0]

    def scan(path, name, rel):
        if glob_rx and not glob_rx.match(rel if by_path else name):
            return False
        try:
            if os.path.getsize(path) > MAX_FILE:
                return False
            with open(path, 'rb') as f:
                body = f.read().decode('utf-8', 'replace')
        except OSError:
            return False
        if '\u0000' in body[:8000]:
            return False
        searched[0] += 1
        for i, line in enumerate(re.split('\\r?\\n', body)):
            if rx.search(line):
                matches.append({'path': path, 'line': i + 1, 'text': js_slice(js_trim(line), 0, 240)})
                if len(matches) >= lim:
                    return True
        return False

    w: dict = {'truncated': False}
    if one:
        scan(base, os.path.basename(base), os.path.basename(base))
    else:
        def visit(path, e, rel):
            if not e.is_file() or any(path.startswith(p + os.sep) for p in skipped):
                return False
            return scan(path, e.name, rel)
        w = walk_tree(base, visit, max_ms=GREP_MS)
    return {'query': q, 'matches': matches, 'filesSearched': searched[0], 'truncated': w['truncated'] or len(matches) >= lim,
            'timedOut': bool(w['truncated'] and not w.get('stopped')), 'skipped': skipped}
