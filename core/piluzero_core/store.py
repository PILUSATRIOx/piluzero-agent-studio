"""Long-term memory and file checkpoints (undo) for the CLI.

Both live in the same folder as the desktop app's (%APPDATA%\\PILUZERO), in the same format, so what
the agent learns in the terminal is also known in the studio and the other way round.
"""
from __future__ import annotations

import json
import os
import random
import re
import shutil
import string
import time
from datetime import datetime, timezone

from .jsutil import S, js_slice, js_trim
from .winapi import app_data_dir


def memory_file() -> str:
    return os.path.join(app_data_dir(), 'PILUZERO-MEMORY.md')


def mem_read() -> dict:
    try:
        with open(memory_file(), 'r', encoding='utf-8', newline='') as f:
            return {'path': memory_file(), 'text': f.read()}
    except OSError:
        return {'path': memory_file(), 'text': ''}


def mem_add(note) -> dict:
    clean = js_slice(js_trim(re.sub(S + '+', ' ', str(note or ''))), 0, 600)
    if not clean:
        raise OSError('Catatan memori kosong.')
    path = memory_file()
    cur = mem_read()['text']
    if not cur:
        cur = '# Memori Sang Penjaga (PILUSZERO)\n\nFakta & preferensi pengguna yang diingat lintas percakapan. Boleh diedit manual.\n\n'
    count = lambda t: len([ln for ln in t.split('\n') if ln.startswith('- ')])
    if clean in cur:
        return {'ok': True, 'path': path, 'duplicate': True, 'notes': count(cur)}
    cur += f"- {datetime.now(timezone.utc).strftime('%Y-%m-%d')} · {clean}\n"
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, 'w', encoding='utf-8', newline='') as f:
        f.write(cur)
    return {'ok': True, 'path': path, 'notes': count(cur)}


# ---------------------------------------------------------------- checkpoints
def checkpoint_root() -> str:
    return os.path.join(app_data_dir(), 'checkpoints')


def _b36(n: int) -> str:
    chars = string.digits + string.ascii_lowercase
    out = ''
    while True:
        n, r = divmod(n, 36)
        out = chars[r] + out
        if not n:
            return out


class Checkpoints:
    """Keeps the original of every file the agent changes during one run (once per path)."""

    def __init__(self):
        self.run = None

    def begin(self) -> str:
        rid = _b36(int(time.time() * 1000)) + ''.join(random.choice(string.ascii_lowercase + string.digits) for _ in range(4))
        self.run = {'id': rid, 'started': datetime.now(timezone.utc).isoformat(timespec='milliseconds').replace('+00:00', 'Z'),
                    'dir': os.path.join(checkpoint_root(), rid), 'entries': [], 'seen': set()}
        return rid

    def _save(self):
        r = self.run
        os.makedirs(r['dir'], exist_ok=True)
        with open(os.path.join(r['dir'], 'manifest.json'), 'w', encoding='utf-8') as f:
            json.dump({'id': r['id'], 'started': r['started'], 'entries': r['entries'], 'undone': False, 'source': 'cli'}, f, indent=1, ensure_ascii=False)

    def keep(self, target: str, kind: str):
        r = self.run
        if not r or target in r['seen']:
            return
        r['seen'].add(target)
        os.makedirs(r['dir'], exist_ok=True)
        existed = os.path.exists(target)
        entry = {'path': target, 'existed': existed, 'backup': None, 'trashed': kind == 'trash'}
        if existed and kind != 'trash' and os.path.isfile(target) and os.path.getsize(target) <= 50 * 1024 * 1024:
            entry['backup'] = os.path.join(r['dir'], f"{len(r['entries'])}.bak")
            shutil.copyfile(target, entry['backup'])
        r['entries'].append(entry)
        self._save()

    def end(self) -> dict:
        r, self.run = self.run, None
        prune(40)
        return {'id': r['id'] if r else None, 'changes': len(r['entries']) if r else 0}


def prune(keep: int = 40):
    try:
        root = checkpoint_root()
        dirs = sorted(d for d in os.listdir(root) if os.path.isdir(os.path.join(root, d)))
        for d in dirs[:max(0, len(dirs) - keep)]:
            shutil.rmtree(os.path.join(root, d), ignore_errors=True)
    except OSError:
        pass


def latest_run(source: str | None = 'cli'):
    """The newest run that changed files and was not undone yet."""
    try:
        root = checkpoint_root()
        for d in sorted(os.listdir(root), reverse=True):
            try:
                with open(os.path.join(root, d, 'manifest.json'), encoding='utf-8') as f:
                    man = json.load(f)
            except (OSError, ValueError):
                continue
            if man.get('entries') and not man.get('undone') and (source is None or man.get('source') == source):
                return man.get('id')
    except OSError:
        pass
    return None


def undo(run_id: str) -> dict:
    d = os.path.join(checkpoint_root(), re.sub('[^a-z0-9]', '', str(run_id or ''), flags=re.I))
    try:
        with open(os.path.join(d, 'manifest.json'), encoding='utf-8') as f:
            man = json.load(f)
    except (OSError, ValueError):
        raise OSError('Tidak ada perubahan file yang tercatat untuk dibatalkan.') from None
    if man.get('undone'):
        raise OSError('Perubahan ini sudah dibatalkan sebelumnya.')
    out = []
    for e in reversed(man.get('entries') or []):
        try:
            if e.get('trashed'):
                out.append({'path': e['path'], 'action': 'recycle-bin'})
            elif e.get('backup'):
                os.makedirs(os.path.dirname(e['path']), exist_ok=True)
                shutil.copyfile(e['backup'], e['path'])
                out.append({'path': e['path'], 'action': 'dikembalikan'})
            elif not e.get('existed'):
                try:
                    os.remove(e['path'])
                except FileNotFoundError:
                    pass
                out.append({'path': e['path'], 'action': 'dihapus (file baru dari agen)'})
        except OSError as err:
            out.append({'path': e.get('path'), 'action': 'gagal: ' + str(err)})
    man['undone'] = True
    with open(os.path.join(d, 'manifest.json'), 'w', encoding='utf-8') as f:
        json.dump(man, f, indent=1, ensure_ascii=False)
    return {'ok': True, 'id': man.get('id'), 'restored': out}
