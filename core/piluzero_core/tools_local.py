"""The CLI's own tools: files, commands, processes, apps, web and memory — the same behaviour and the
same result texts as the desktop bridge (src/bridge.js + renderer/desktop/agent-tools.js), so the
agent works identically in the terminal and in the studio.

Every action that changes the computer goes through `confirm` (mode Tanya / Auto / Turbo) and is
recorded in a checkpoint so `piluzero undo` can restore it.
"""
from __future__ import annotations

import codecs
import errno
import os
import re
import shutil
import subprocess
import sys
import threading
import time
from datetime import datetime, timezone

from . import store, web, winapi
from .jsutil import js_len, js_number, js_or_num, js_round, js_slice, js_to_fixed, js_trim, utf8_bytes
from .protocol import CARD, error_result, is_true, parse_edit_blocks, trim_body

MAX_READ_BYTES = 10 * 1024 * 1024
MAX_LIST_ENTRIES = 1000
MAX_LIST_FOR_MODEL = 400
MAX_READ_FOR_MODEL = 40000
MAX_FETCH_FOR_MODEL = 24000
SKIP_DIRS = {'node_modules', '.git', '$Recycle.Bin', 'System Volume Information', 'AppData', '__pycache__', '.venv', 'venv', '.next', '.cache'}
IS_WIN = sys.platform == 'win32'
NO_WINDOW = 0x08000000 if IS_WIN else 0
_INT_RE = re.compile('^[\\s]*([+-]?[0-9]+)')


def fmt_size(n) -> str:
    n = js_number(n)
    if not n:
        return '0 B'
    if n < 1024:
        return f'{n} B'
    if n < 1048576:
        return js_to_fixed(n / 1024, 1) + ' KB'
    if n < 1073741824:
        return js_to_fixed(n / 1048576, 1) + ' MB'
    return js_to_fixed(n / 1073741824, 2) + ' GB'


def parse_int(v):
    """parseInt(v, 10) -> int or None (NaN)."""
    m = _INT_RE.match(js_trim(str(v))) if v is not None else None
    return int(m.group(1)) if m else None


def iso(ts: float) -> str:
    return datetime.fromtimestamp(ts, timezone.utc).isoformat(timespec='milliseconds').replace('+00:00', 'Z')


def _u(v) -> str:
    """A value inside a JS template literal."""
    return 'undefined' if v is None else str(v)


def node_error(e: OSError, syscall: str, path: str) -> OSError:
    names = {errno.ENOENT: 'ENOENT: no such file or directory', errno.EACCES: 'EACCES: permission denied',
             errno.EPERM: 'EPERM: operation not permitted', errno.ENOTDIR: 'ENOTDIR: not a directory',
             errno.EISDIR: 'EISDIR: illegal operation on a directory', errno.EEXIST: 'EEXIST: file already exists'}
    return OSError(f"{names.get(e.errno, (e.strerror or str(e)))}, {syscall} '{path}'")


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
            try:
                is_dir = e.is_dir(follow_symlinks=False)
            except OSError:
                is_dir = False
            if is_dir and not _is_link(e) and e.name not in SKIP_DIRS:
                queue.append(full)
            if visit(full, e, rel):
                return {'truncated': True, 'seen': seen, 'stopped': True}
    return {'truncated': False, 'seen': seen}


def _sort_key(name: str):
    return (name.casefold(), name.swapcase())


class LocalTools:
    def __init__(self, *, workspace: str | None = None, perms=None, mode: str = 'auto', confirm=None, checkpoints=None):
        self.workspace = workspace or os.getcwd()
        self.perms = {'fileSystem': True, 'externalBrowser': True, 'deviceControl': True, **(perms or {})}
        self.mode = mode
        self._confirm = confirm or (lambda title, detail, info: False)
        self.trust = set()
        self.checkpoints = checkpoints or store.Checkpoints()
        self.procs = {}
        self._proc_seq = 0

    # ------------------------------------------------------------------ policy
    def resolve(self, p) -> str:
        raw = js_trim(str('' if p is None else p))
        if not raw or raw == '.':
            return self.workspace
        if raw == '~' or raw.startswith('~/') or raw.startswith('~\\'):
            raw = os.path.join(winapi.home_dir(), raw[1:].lstrip('/\\'))
        return os.path.normpath(raw) if os.path.isabs(raw) else os.path.abspath(os.path.join(self.workspace, raw))

    def _need(self, key: str, label: str):
        if not self.perms.get(key):
            raise OSError(f'Izin {label} dinonaktifkan di konfigurasi PILUSZERO (piluzero config set {key} true).')

    def confirm(self, title: str, detail: str, require_in_auto: bool, info: dict) -> bool:
        if self.mode == 'turbo':
            return True
        if self.mode == 'auto' and not require_in_auto:
            return True
        kind = info.get('kind', 'other')
        if kind in self.trust:
            return True
        decision = self._confirm(title, detail, info)
        if decision == 'always':
            self.trust.add(kind)
            return True
        return decision in (True, 'allow')

    # ------------------------------------------------------------------ files
    def list_dir(self, p):
        self._need('fileSystem', 'Akses File & Folder')
        target = self.resolve(p)
        try:
            with os.scandir(target) as it:
                ents = list(it)[:MAX_LIST_ENTRIES]
        except OSError as e:
            raise node_error(e, 'scandir', target) from None
        out = []
        for e in ents:
            full = os.path.join(target, e.name)
            size, modified = 0, None
            try:
                st = os.stat(full)
                size, modified = st.st_size, iso(st.st_mtime)
            except OSError:
                pass
            try:
                is_dir = e.is_dir(follow_symlinks=False)
            except OSError:
                is_dir = False
            out.append({'name': e.name, 'type': 'dir' if is_dir else 'file', 'size': size, 'modified': modified, 'path': full})
        out.sort(key=lambda f: (0 if f['type'] == 'dir' else 1, _sort_key(f['name'])))
        return out

    def read_file(self, p) -> str:
        self._need('fileSystem', 'Akses File & Folder')
        target = self.resolve(p)
        try:
            st = os.stat(target)
        except OSError as e:
            raise node_error(e, 'stat', target) from None
        if os.path.isdir(target):
            raise OSError(f'{target} adalah folder, bukan file.')
        if st.st_size > MAX_READ_BYTES:
            raise OSError(f'File terlalu besar ({js_to_fixed(st.st_size / 1048576, 1)} MB, maks 10 MB).')
        try:
            with open(target, 'rb') as f:
                return f.read().decode('utf-8', 'replace')
        except OSError as e:
            raise node_error(e, 'open', target) from None

    def _write(self, target: str, text: str):
        os.makedirs(os.path.dirname(target) or '.', exist_ok=True)
        with open(target, 'wb') as f:
            f.write(utf8_bytes(text))

    def write_file(self, p, content, confirm=True):
        self._need('fileSystem', 'Akses File & Folder')
        target = self.resolve(p)
        text = '' if content is None else str(content)
        nbytes = len(utf8_bytes(text))
        if confirm:
            exists = os.path.exists(target)
            ok = self.confirm('Sang Penjaga ingin menulis file:', f"{target}\n{nbytes} byte{' — MENIMPA file yang sudah ada' if exists else ' — file baru'}", True,
                              {'kind': 'write', 'path': target, 'bytes': nbytes, 'overwrite': exists, 'preview': js_slice(text, 0, 1200), 'lines': len(text.split('\n'))})
            if not ok:
                return {'ok': False, 'denied': True, 'path': target, 'error': 'Penulisan file ditolak oleh pengguna.'}
            self.checkpoints.keep(target, 'write')
        try:
            self._write(target, text)
        except OSError as e:
            raise node_error(e, 'open', target) from None
        return {'ok': True, 'path': target, 'bytes': nbytes}

    def edit_file(self, p, edits, all_=False):
        self._need('fileSystem', 'Akses File & Folder')
        target = self.resolve(p)
        if not edits:
            raise OSError('Tidak ada blok SEARCH/REPLACE yang valid.')
        before = self.read_file(p) if os.path.isfile(target) else None
        if before is None:
            raise node_error(FileNotFoundError(errno.ENOENT, 'no such file'), 'open', target)
        crlf = '\r\n' in before
        nxt = before
        count = 0
        for i, ed in enumerate(edits):
            old = str(ed.get('old') if ed.get('old') is not None else '')
            new = str(ed.get('new') if ed.get('new') is not None else '')
            if not old:
                raise OSError(f'Blok {i + 1}: teks SEARCH kosong.')
            if crlf:
                old = re.sub('\\r?\\n', '\r\n', old)
                new = re.sub('\\r?\\n', '\r\n', new)
            n = nxt.count(old)
            if n == 0:
                raise OSError(f'Blok {i + 1}: teks SEARCH tidak ditemukan persis di {target}. Baca ulang file (pz_read) lalu salin teksnya persis, termasuk spasi/indentasi.')
            if n > 1 and not all_:
                raise OSError(f'Blok {i + 1}: teks SEARCH ditemukan {n} kali — tambahkan baris konteks agar unik, atau pakai all="true".')
            nxt = nxt.replace(old, new)
            count += n
        b0, b1 = len(utf8_bytes(before)), len(utf8_bytes(nxt))
        first = edits[0]
        ok = self.confirm('Sang Penjaga ingin mengedit file:',
                          f"{target}\n{count} penggantian · {b0} -> {b1} byte\n\n- {js_slice(str(first.get('old')), 0, 240)}\n+ {js_slice(str(first.get('new')), 0, 240)}", True,
                          {'kind': 'edit', 'path': target, 'replacements': count, 'bytesBefore': b0, 'bytesAfter': b1,
                           'diff': [{'old': js_slice(str(e.get('old')), 0, 800), 'new': js_slice(str(e.get('new')), 0, 800)} for e in edits[:4]]})
        if not ok:
            return {'ok': False, 'denied': True, 'path': target, 'error': 'Pengeditan file ditolak oleh pengguna.'}
        self.checkpoints.keep(target, 'edit')
        self._write(target, nxt)
        return {'ok': True, 'path': target, 'replacements': count, 'bytesBefore': b0, 'bytesAfter': b1}

    def find(self, root, pattern, limit=None):
        self._need('fileSystem', 'Akses File & Folder')
        base = self.resolve(root)
        pat = js_trim(str(pattern or '*')) or '*'
        rx = glob_to_re(pat)
        by_name = not re.search('[\\\\/]', pat)
        lim = min(js_or_num(limit, 200), 1000)
        matches = []

        def visit(full, e, rel):
            if rx.match(e.name if by_name else rel):
                size, modified = 0, None
                try:
                    is_dir = e.is_dir(follow_symlinks=False)
                except OSError:
                    is_dir = False
                if not is_dir:
                    try:
                        st = os.stat(full)
                        size, modified = st.st_size, iso(st.st_mtime)
                    except OSError:
                        pass
                matches.append({'path': full, 'type': 'dir' if is_dir else 'file', 'size': size, 'modified': modified})
            return len(matches) >= lim

        w = walk_tree(base, visit)
        return {'root': base, 'pattern': pat, 'matches': matches, 'truncated': w['truncated'], 'scanned': w['seen']}

    def grep(self, root, query, glob=None, regex=False, case_sensitive=False, limit=None):
        self._need('fileSystem', 'Akses File & Folder')
        q = str(query or '')
        if not q:
            raise OSError('Kata kunci pencarian kosong.')
        try:
            rx = re.compile(q if regex else re.escape(q), 0 if case_sensitive else re.I)
        except re.error as e:
            raise OSError('Regex tidak valid: ' + str(e)) from None
        base = self.resolve(root)
        try:
            os.stat(base)
        except OSError as e:
            raise node_error(e, 'stat', base) from None
        glob_rx = glob_to_re(glob) if glob else None
        lim = min(js_or_num(limit, 120), 1000)
        matches = []
        searched = [0]

        def scan(full, name):
            if glob_rx and not glob_rx.match(name):
                return False
            try:
                if os.path.getsize(full) > 2 * 1024 * 1024:
                    return False
                with open(full, 'rb') as f:
                    text = f.read().decode('utf-8', 'replace')
            except OSError:
                return False
            if '\u0000' in text[:8000]:
                return False
            searched[0] += 1
            for i, line in enumerate(re.split('\\r?\\n', text)):
                if rx.search(line):
                    matches.append({'path': full, 'line': i + 1, 'text': js_slice(js_trim(line), 0, 240)})
                    if len(matches) >= lim:
                        return True
            return False

        w = {'truncated': False, 'seen': 1}
        if os.path.isfile(base):
            scan(base, os.path.basename(base))
        else:
            w = walk_tree(base, lambda full, e, rel: scan(full, e.name) if e.is_file() else False)
        return {'root': base, 'query': q, 'matches': matches, 'filesSearched': searched[0], 'truncated': w['truncated'] or len(matches) >= lim}

    def trash(self, p):
        self._need('fileSystem', 'Akses File & Folder')
        target = self.resolve(p)
        if not os.path.exists(target):
            raise OSError(f'{target} tidak ditemukan.')
        if os.path.dirname(target) == target:
            raise OSError('Tidak boleh menghapus root drive.')
        is_dir = os.path.isdir(target)
        if not self.confirm('Sang Penjaga ingin memindahkan ke Recycle Bin:', target, True, {'kind': 'trash', 'path': target, 'isDir': is_dir}):
            return {'ok': False, 'denied': True, 'path': target, 'error': 'Penghapusan ditolak oleh pengguna.'}
        self.checkpoints.keep(target, 'trash')
        winapi.move_to_trash(target)
        return {'ok': True, 'path': target, 'recycled': True}

    # ------------------------------------------------------------------ commands
    @staticmethod
    def _ps_args(command: str) -> list:
        return ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command',
                "[Console]::OutputEncoding=[System.Text.Encoding]::UTF8; $ProgressPreference='SilentlyContinue'; " + command]

    def _spawn(self, command: str, cwd: str, use_ps: bool):
        kw = dict(cwd=cwd, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.PIPE, creationflags=NO_WINDOW)
        if use_ps:
            exe = 'powershell.exe' if IS_WIN else (shutil.which('pwsh') or 'pwsh')
            return subprocess.Popen([exe] + self._ps_args(command), **kw)
        if IS_WIN:
            # cmd.exe applies `chcp` only from the next line it reads: the command runs in a second cmd started
            # after chcp, passed through an environment variable expanded with !…! so the first cmd never parses
            # it (quotes, ^, %, & and | behave exactly as in a plain `cmd /c`). Same as the desktop bridge.
            comspec = os.environ.get('ComSpec') or 'cmd.exe'
            env = dict(os.environ, PILUZERO_CMD=command)
            return subprocess.Popen(f'"{comspec}" /d /v:on /s /c "chcp 65001>nul & "{comspec}" /d /s /c "!PILUZERO_CMD!""', env=env, **kw)
        return subprocess.Popen(command, shell=True, start_new_session=True, **kw)

    @staticmethod
    def kill_tree(pid):
        if not pid:
            return
        if IS_WIN:
            subprocess.run(['taskkill', '/pid', str(pid), '/T', '/F'], stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL,
                           stderr=subprocess.DEVNULL, creationflags=NO_WINDOW)
        else:
            import signal
            try:
                os.killpg(pid, signal.SIGTERM)
            except OSError:
                pass

    def _proc_info(self, rec, tail=None):
        info = {'id': rec['id'], 'pid': rec['child'].pid, 'command': rec['command'], 'cwd': rec['cwd'], 'running': rec['exitCode'] is None,
                'exitCode': rec['exitCode'], 'uptimeSec': js_round(time.time() - rec['started'])}
        if tail:
            info['output'] = js_slice(rec['out'], -tail)
        return info

    def run_command(self, cmd, cwd=None, shell=None, timeout_sec=None, background=False, wait_sec=None):
        self._need('deviceControl', 'Operasi & Kontrol Device')
        command = js_trim(str(cmd or ''))
        if not command:
            raise OSError('Perintah kosong.')
        work = self.resolve(cwd)
        if not os.path.exists(work):
            raise OSError(f'Folder kerja {work} tidak ada.')
        use_ps = re.match('(powershell|pwsh|ps)\\Z', str(shell or ''), re.I) is not None
        timeout = min(max(js_or_num(timeout_sec, 120), 5), 900)
        ok = self.confirm('Sang Penjaga ingin menjalankan proses latar belakang:' if background else 'Sang Penjaga ingin menjalankan perintah OS:',
                          f"{command}\n\nDirektori: {work}{chr(10) + 'Shell: PowerShell' if use_ps else ''}", True,
                          {'kind': 'background' if background else 'cmd', 'command': command, 'cwd': work, 'shell': 'PowerShell' if use_ps else 'cmd.exe', 'timeoutSec': js_round(timeout)})
        if not ok:
            return {'ok': False, 'denied': True, 'command': command, 'error': 'Perintah ditolak oleh pengguna.'}
        if background:
            child = self._spawn(command, work, use_ps)
            self._proc_seq += 1
            rec = {'id': self._proc_seq, 'command': command, 'cwd': work, 'child': child, 'out': '', 'started': time.time(), 'exitCode': None}
            lock = threading.Lock()

            def pump(stream):
                dec = codecs.getincrementaldecoder('utf-8')('replace')  # a character split across reads stays whole
                try:
                    for chunk in iter(lambda: stream.read1(4096) if hasattr(stream, 'read1') else stream.read(4096), b''):
                        with lock:
                            rec['out'] = js_slice(rec['out'] + dec.decode(chunk), -200000)
                except (OSError, ValueError):
                    pass
                finally:
                    try:
                        stream.close()
                    except OSError:
                        pass

            def reap():
                code = child.wait()
                rec['exitCode'] = -1 if code is None else code

            for s in (child.stdout, child.stderr):
                threading.Thread(target=pump, args=(s,), daemon=True).start()
            threading.Thread(target=reap, daemon=True).start()
            self.procs[rec['id']] = rec
            time.sleep(min(max(js_or_num(wait_sec, 4), 1), 30))
            return {'ok': rec['exitCode'] is None or rec['exitCode'] == 0, 'background': True, **self._proc_info(rec, 8000)}
        # Files the command creates in its work folder are recorded for undo (see store.list_tree).
        before = store.list_tree(work) if self.checkpoints.run else None
        started = time.time()
        child = self._spawn(command, work, use_ps)
        err = None
        try:
            out, errb = child.communicate(timeout=timeout)
        except subprocess.TimeoutExpired:
            self.kill_tree(child.pid)
            try:
                out, errb = child.communicate(timeout=5)
            except subprocess.TimeoutExpired:
                child.kill()
                out, errb = b'', b''
            err = f'Timeout ({js_round(timeout)} detik).'
        code = child.returncode
        res = {'ok': err is None and code == 0, 'command': command, 'cwd': work, 'shell': 'powershell' if use_ps else 'cmd',
               'exitCode': 1 if err else (code if code is not None else 1),
               'stdout': js_slice((out or b'').decode('utf-8', 'replace'), 0, 20000), 'stderr': js_slice((errb or b'').decode('utf-8', 'replace'), 0, 8000),
               'durationMs': js_round((time.time() - started) * 1000)}
        if err:
            res['error'] = err
        if before is not None:
            made = self.checkpoints.keep_new(store.new_files(before, work))
            if made:
                res['newFiles'] = made
        return res

    def proc(self, action='output', pid_id=0):
        self._need('deviceControl', 'Operasi & Kontrol Device')
        if not pid_id:
            return {'ok': True, 'processes': [self._proc_info(r) for r in self.procs.values()]}
        rec = self.procs.get(pid_id)
        if not rec:
            raise OSError(f'Proses #{pid_id} tidak ditemukan (lihat daftar dengan <pz_proc/>).')
        if action == 'stop':
            if rec['exitCode'] is None:
                self.kill_tree(rec['child'].pid)
            time.sleep(0.6)
            if rec['exitCode'] is None:
                rec['exitCode'] = -1
            return {'ok': True, 'stopped': True, **self._proc_info(rec, 4000)}
        return {'ok': True, **self._proc_info(rec, 12000)}

    def stop_all(self):
        for rec in self.procs.values():
            if rec['exitCode'] is None:
                self.kill_tree(rec['child'].pid)

    def launch(self, target):
        self._need('deviceControl', 'Operasi & Kontrol Device')
        t = js_trim(str(target or ''))
        if not t:
            raise OSError('Target aplikasi kosong.')
        if re.match('https?://', t, re.I):
            self._need('externalBrowser', 'Browser & Internet')
            import webbrowser
            webbrowser.open(t)
            return {'ok': True, 'target': t, 'method': 'browser'}
        if not self.confirm('Sang Penjaga ingin membuka aplikasi / file:', t, False, {'kind': 'launch', 'target': t}):
            return {'ok': False, 'denied': True, 'target': t, 'error': 'Dibatalkan oleh pengguna.'}
        as_path = self.resolve(t)
        if os.path.exists(as_path):
            try:
                if IS_WIN:
                    os.startfile(as_path)  # noqa: S606 - opening the user's own file is the point
                else:
                    subprocess.Popen(['xdg-open' if sys.platform != 'darwin' else 'open', as_path])
            except OSError as e:
                return {'ok': False, 'target': as_path, 'error': str(e)}
            return {'ok': True, 'target': as_path, 'method': 'openPath'}
        if IS_WIN:
            subprocess.Popen(f'cmd.exe /d /s /c start "" "{t.replace(chr(34), "")}"', stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL,
                             stderr=subprocess.DEVNULL, creationflags=NO_WINDOW | 0x00000008)
            return {'ok': True, 'target': t, 'method': 'shell-start'}
        subprocess.Popen([t], start_new_session=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        return {'ok': True, 'target': t, 'method': 'spawn'}

    # ------------------------------------------------------------------ the agent's tags
    def exec_call(self, c: dict, ctx: dict) -> dict:
        a = c['attrs']
        try:
            k = c['kind']
            if k == 'ls':
                self._need_fs()
                files = self.list_dir(a.get('path') or '.')
                shown = files[:MAX_LIST_FOR_MODEL]
                folder = re.sub('[\\\\/][^\\\\/]*\\Z', '', files[0]['path']) if files and files[0].get('path') else (a.get('path') or '.')
                listing = '\n'.join(('[DIR] ' if f['type'] == 'dir' else '      ') + f['name'] + ('' if f['type'] == 'dir' else '  (' + fmt_size(f['size']) + ')')
                                    + ('  ' + f['modified'][:10] if f.get('modified') else '') for f in shown)
                project_note = ''
                instr = next((f for f in files if f['type'] != 'dir' and re.match('(AGENTS|CLAUDE|PILUSZERO|PILUZERO)\\.md\\Z', f['name'], re.I) and f['size'] < 200000), None)
                if instr and instr['path'] not in ctx.setdefault('instructions', set()):
                    ctx['instructions'].add(instr['path'])
                    try:
                        txt = self.read_file(instr['path'])
                        project_note = f"\n\n[Instruksi proyek dari {instr['name']} — ikuti selama bekerja di folder ini]\n{js_slice(txt, 0, 8000)}"
                    except OSError:
                        pass
                output = {'ok': True, 'folder': folder, 'total': len(files), 'folders': sum(1 for f in files if f['type'] == 'dir'),
                          'files': sum(1 for f in files if f['type'] != 'dir')}
                if instr and project_note:
                    output['projectInstructions'] = instr['name']
                output['preview'] = [f['name'] + '/' if f['type'] == 'dir' else f['name'] for f in shown[:25]]
                more = f' (ditampilkan {len(shown)})' if len(files) > len(shown) else ''
                return {'card': {'tool': CARD['ls'], 'input': {'path': folder}, 'output': output},
                        'model': f"pz_ls {folder} -> {len(files)} item{more}\n{listing or '(folder kosong)'}{project_note}"}
            if k == 'read':
                self._need_fs()
                content = self.read_file(a.get('path'))
                frm = parse_int(a.get('from') or a.get('start'))
                to = parse_int(a.get('to') or a.get('end'))
                if frm or to:
                    lines = re.split('\\r?\\n', content)
                    s = max(1, frm or 1)
                    e = min(len(lines), to or s + 199)
                    part = '\n'.join(f'{s + i:>5}| {line}' for i, line in enumerate(lines[s - 1:e]))
                    return {'card': {'tool': CARD['read'], 'input': {'path': a.get('path'), 'from': s, 'to': e},
                                     'output': {'ok': True, 'path': a.get('path'), 'lines': len(lines), 'range': f'{s}-{e}'}},
                            'model': f"pz_read {_u(a.get('path'))} baris {s}-{e} dari {len(lines)}\n{js_slice(part, 0, MAX_READ_FOR_MODEL)}"}
                n = js_len(content)
                cut = n > MAX_READ_FOR_MODEL
                nl = len(content.split('\n'))
                return {'card': {'tool': CARD['read'], 'input': {'path': a.get('path')},
                                 'output': {'ok': True, 'path': a.get('path'), 'chars': n, 'lines': nl, 'preview': js_slice(content, 0, 600) + ('…' if n > 600 else '')}},
                        'model': f"pz_read {_u(a.get('path'))} -> {n} karakter, {nl} baris{f' (dipotong ke {MAX_READ_FOR_MODEL}; baca sisanya dengan from/to)' if cut else ''}\n{js_slice(content, 0, MAX_READ_FOR_MODEL)}"}
            if k == 'find':
                self._need_fs()
                r = self.find(a.get('path') or '.', a.get('pattern') or a.get('glob') or a.get('name') or trim_body(c['body']) or '*', a.get('limit'))
                lines = [('[DIR] ' if f['type'] == 'dir' else '      ') + f['path'] + ('' if f['type'] == 'dir' else '  (' + fmt_size(f['size']) + ')') for f in r['matches']]
                return {'card': {'tool': CARD['find'], 'input': {'path': r['root'], 'pattern': r['pattern']},
                                 'output': {'ok': True, 'found': len(r['matches']), 'truncated': r['truncated'], 'preview': [f['path'] for f in r['matches'][:15]]}},
                        'model': f"pz_find {r['root']} \"{r['pattern']}\" -> {len(r['matches'])} hasil{' (pencarian dibatasi; persempit folder/pola bila perlu)' if r['truncated'] else ''} · {r['scanned']} entri diperiksa\n" + ('\n'.join(lines) or '(tidak ada yang cocok)')}
            if k == 'grep':
                self._need_fs()
                q = a.get('query') or a.get('pattern') or a.get('text') or trim_body(c['body'])
                r = self.grep(a.get('path') or '.', q, glob=a.get('glob'), regex=is_true(a.get('regex')), case_sensitive=is_true(a.get('case')), limit=a.get('limit'))
                lines = [f"{x['path']}:{x['line']}: {x['text']}" for x in r['matches']]
                return {'card': {'tool': CARD['grep'], 'input': {'path': r['root'], 'query': r['query'], 'glob': a.get('glob') or ''},
                                 'output': {'ok': True, 'matches': len(r['matches']), 'filesSearched': r['filesSearched'], 'truncated': r['truncated'], 'preview': lines[:10]}},
                        'model': f"pz_grep \"{r['query']}\" di {r['root']} -> {len(r['matches'])} baris cocok dari {r['filesSearched']} file{' (dibatasi)' if r['truncated'] else ''}\n" + ('\n'.join(lines) or '(tidak ditemukan)')}
            if k == 'write':
                self._need_fs()
                res = self.write_file(a.get('path'), trim_body(c['body']), confirm=True)
                model = (f"pz_write {res['path']} -> OK, {res['bytes']} byte ditulis" if res.get('ok')
                         else f"pz_write {_u(a.get('path'))} -> {'DITOLAK pengguna' if res.get('denied') else 'GAGAL: ' + (res.get('error') or 'tidak diketahui')}")
                return {'card': {'tool': CARD['write'], 'input': {'path': a.get('path')}, 'output': res}, 'model': model}
            if k == 'edit':
                self._need_fs()
                edits = parse_edit_blocks(c['body'], a)
                if not edits:
                    raise OSError('Format pz_edit salah: gunakan blok <<<<<<< SEARCH / ======= / >>>>>>> REPLACE.')
                res = self.edit_file(a.get('path'), edits, is_true(a.get('all')))
                model = (f"pz_edit {res['path']} -> OK, {res['replacements']} penggantian ({res['bytesBefore']} -> {res['bytesAfter']} byte)" if res.get('ok')
                         else f"pz_edit {_u(a.get('path'))} -> {'DITOLAK pengguna' if res.get('denied') else 'GAGAL: ' + (res.get('error') or 'tidak diketahui')}")
                return {'card': {'tool': CARD['edit'], 'input': {'path': a.get('path'), 'blocks': len(edits)}, 'output': res}, 'model': model}
            if k == 'trash':
                self._need_fs()
                res = self.trash(a.get('path') or trim_body(c['body']))
                model = (f"pz_trash {res['path']} -> dipindahkan ke Recycle Bin" if res.get('ok')
                         else f"pz_trash {_u(a.get('path'))} -> {'DITOLAK pengguna' if res.get('denied') else 'GAGAL: ' + (res.get('error') or 'tidak diketahui')}")
                return {'card': {'tool': CARD['trash'], 'input': {'path': a.get('path')}, 'output': res}, 'model': model}
            if k == 'cmd':
                self._need_dev()
                command = trim_body(c['body']) or a.get('command') or ''
                out = self.run_command(command, a.get('cwd') or '', shell=a.get('shell'), timeout_sec=a.get('timeout'),
                                       background=is_true(a.get('background')), wait_sec=a.get('wait')) or {}
                if out.get('background'):
                    o = str(out.get('output') or '')
                    return {'card': {'tool': CARD['cmd'], 'input': {'command': command, 'background': True, 'cwd': out.get('cwd')},
                                     'output': {'ok': out.get('ok'), 'id': out.get('id'), 'pid': out.get('pid'), 'running': out.get('running'), 'exitCode': out.get('exitCode'), 'output': js_slice(o, -1500)}},
                            'model': f"pz_cmd (latar) {command} -> proses #{out.get('id')} (pid {out.get('pid')}) {'BERJALAN' if out.get('running') else 'BERHENTI exit ' + _u(out.get('exitCode'))}\n[output awal]\n{js_slice(o, -8000) or '(belum ada output)'}"}
                card_out = {'ok': out.get('ok'), 'denied': out.get('denied'), 'exitCode': out.get('exitCode'), 'cwd': out.get('cwd'),
                            'stdout': js_slice(str(out.get('stdout') or ''), 0, 1500), 'stderr': js_slice(str(out.get('stderr') or ''), 0, 600), 'error': out.get('error'),
                            'newFiles': out.get('newFiles')}
                card_out = {kk: vv for kk, vv in card_out.items() if vv is not None}
                if out.get('denied'):
                    model = f'pz_cmd {command} -> DITOLAK pengguna'
                else:
                    model = (f"pz_cmd {command} -> exit {_u(out.get('exitCode'))}{' (' + out['error'] + ')' if out.get('error') else ''}\n[stdout]\n"
                             f"{js_slice(str(out.get('stdout') or ''), 0, 20000) or '(kosong)'}{chr(10) + '[stderr]' + chr(10) + js_slice(str(out['stderr']), 0, 6000) if out.get('stderr') else ''}")
                inp = {'command': command, 'mode': self.mode, 'shell': out.get('shell'), 'cwd': out.get('cwd')}
                return {'card': {'tool': CARD['cmd'], 'input': {kk: vv for kk, vv in inp.items() if vv is not None}, 'output': card_out}, 'model': model}
            if k == 'proc':
                self._need_dev()
                pid_id = js_number(a.get('id')) if a.get('id') else 0
                pid_id = pid_id if isinstance(pid_id, int) else 0
                res = self.proc(a.get('action') or 'output', pid_id)
                if 'processes' in res:
                    lines = [f"#{x['id']} pid {x['pid']} {'BERJALAN' if x['running'] else 'berhenti (exit ' + _u(x['exitCode']) + ')'} {x['uptimeSec']}s: {x['command']}" for x in res['processes']]
                    return {'card': {'tool': CARD['proc'], 'input': {}, 'output': res}, 'model': 'pz_proc -> ' + ('\n'.join(lines) if lines else 'tidak ada proses latar')}
                o = str(res.get('output') or '')
                return {'card': {'tool': CARD['proc'], 'input': {'id': a.get('id'), 'action': a.get('action') or 'output'},
                                 'output': {'ok': True, 'id': res['id'], 'running': res['running'], 'exitCode': res['exitCode'], 'stopped': bool(res.get('stopped')), 'output': js_slice(o, -1200)}},
                        'model': f"pz_proc #{res['id']}{' -> dihentikan' if res.get('stopped') else ''} {'BERJALAN' if res['running'] else 'berhenti (exit ' + _u(res['exitCode']) + ')'} {res['uptimeSec']}s\n[output terbaru]\n{js_slice(o, -12000) or '(kosong)'}"}
            if k == 'launch':
                self._need_dev()
                target = a.get('target') or a.get('path') or a.get('url') or trim_body(c['body'])
                res = self.launch(target)
                model = f"pz_launch {target} -> dibuka ({res.get('method')})" if res.get('ok') else f"pz_launch {target} -> GAGAL: {res.get('error') or 'tidak diketahui'}"
                return {'card': {'tool': CARD['launch'], 'input': {'target': target}, 'output': res}, 'model': model}
            if k == 'search':
                self._need_net()
                q = a.get('query') or trim_body(c['body'])
                r = web.web_search(q)
                lines = [f"{i + 1}. {x['title']}\n   {x['url']}\n   {x['snippet']}" for i, x in enumerate(r['results'])]
                return {'card': {'tool': CARD['search'], 'input': {'query': q}, 'output': {'ok': True, 'engine': r['engine'], 'results': [{'title': x['title'], 'url': x['url']} for x in r['results']]}},
                        'model': f"pz_search \"{q}\" -> {len(r['results'])} hasil ({r['engine']})\n" + '\n'.join(lines) + '\nBaca halaman yang relevan dengan pz_fetch sebelum menyimpulkan.'}
            if k == 'fetch':
                self._need_net()
                url = a.get('url') or trim_body(c['body'])
                r = web.web_fetch(url)
                text = str(r.get('text') or '')
                n = js_len(text)
                links = '\n'.join(f"- {x['text']} -> {x['url']}" for x in (r.get('links') or [])[:25])
                return {'card': {'tool': CARD['fetch'], 'input': {'url': url}, 'output': {'ok': r['ok'], 'status': r['status'], 'url': r['url'], 'title': r['title'], 'chars': n, 'preview': js_slice(text, 0, 400)}},
                        'model': f"pz_fetch {r['url']} -> HTTP {r['status']}{' · ' + r['title'] if r['title'] else ''} · {n} karakter{f' (dipotong ke {MAX_FETCH_FOR_MODEL})' if n > MAX_FETCH_FOR_MODEL else ''}\n{js_slice(text, 0, MAX_FETCH_FOR_MODEL)}{chr(10) + '[link di halaman]' + chr(10) + links if links else ''}"}
            if k == 'remember':
                note = trim_body(c['body']) or a.get('text') or ''
                res = store.mem_add(note)
                return {'card': {'tool': CARD['remember'], 'input': {'note': note}, 'output': res},
                        'model': f"pz_remember -> {'sudah ada di memori' if res.get('duplicate') else 'tersimpan'} ({res['notes']} catatan di {res['path']})"}
        except Exception as e:  # every tool error goes back to the model as text
            return error_result(c, str(e) or type(e).__name__)
        return {'card': {'tool': 'pc_' + c['kind'], 'output': {'ok': False, 'error': 'Alat tidak dikenal'}}, 'model': f"pz_{c['kind']} -> alat tidak dikenal"}

    def _need_fs(self):
        if not self.perms.get('fileSystem'):
            raise OSError('Izin Akses File & Folder dinonaktifkan di konfigurasi PILUSZERO.')

    def _need_dev(self):
        if not self.perms.get('deviceControl'):
            raise OSError('Izin Operasi & Kontrol Device dinonaktifkan di konfigurasi PILUSZERO.')

    def _need_net(self):
        if not self.perms.get('externalBrowser'):
            raise OSError('Izin Browser & Internet dinonaktifkan di konfigurasi PILUSZERO.')
