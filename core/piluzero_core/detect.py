"""Finds model servers running on this computer (9Router / Ollama / LM Studio) and reports what is
really there — the same probe as the desktop app (src/ai-detect.js). The key check costs no tokens:
it asks for a model id that cannot exist.

"No answer in time" is never reported as "not running". Every entry says what was seen, in 'state':
  ok    the server gave its model list
  off   nothing accepts a connection on that port
  busy  the port accepts connections, but no answer came in time (slow or stuck)
  http  something answered, but not with a model list (an error, or another program)"""
from __future__ import annotations

import json
import re
import socket
import time
from concurrent.futures import ThreadPoolExecutor
from urllib.parse import urlsplit

from .net import NetError, NoResponse, request

DEFAULT_TARGETS = [
    {'id': '9router', 'name': '9Router', 'base': 'http://127.0.0.1:20128/v1', 'list': '/models', 'kind': 'openai', 'timeout': 9.0},
    {'id': 'ollama', 'name': 'Ollama', 'base': 'http://127.0.0.1:11434/v1', 'list': '/api/tags', 'kind': 'ollama', 'timeout': 2.5},
    {'id': 'lmstudio', 'name': 'LM Studio', 'base': 'http://127.0.0.1:1234/v1', 'list': '/models', 'kind': 'openai', 'timeout': 2.5},
]
PROBE_MODEL = 'pz-key-probe-model-that-does-not-exist'
PATIENCE_S = 45.0  # for a server that accepts connections but stays silent, when no other server answered


def _get(url, headers=None, body=None, timeout=4.0):
    t0 = time.monotonic()
    ms = lambda: int((time.monotonic() - t0) * 1000)
    opened = False
    try:
        # The connection is made first and on its own: whether the port is open decides what silence means.
        u = urlsplit(url)
        socket.create_connection((u.hostname, u.port or (443 if u.scheme == 'https' else 80)), min(timeout, 4.0)).close()
        opened = True
        res = request('POST' if body is not None else 'GET', url, headers={'Accept': 'application/json', **(headers or {})},
                      body=json.dumps(body).encode('utf-8') if body is not None else None, connect_timeout=timeout, read_timeout=timeout + 1, first_byte_timeout=timeout)
        with res:
            text = res.read_bytes(8 * 1024 * 1024).decode('utf-8', 'replace')
        return {'ok': res.ok, 'open': True, 'status': res.status, 'ms': ms(), 'text': text}
    except NoResponse:
        return {'ok': False, 'open': True, 'status': 0, 'ms': ms(), 'error': f'belum menjawab dalam {int(timeout + 0.5)} detik'}
    except (NetError, OSError) as e:
        if opened and 'timeout' in str(e).lower():
            error = f'belum selesai menjawab dalam {int(timeout + 0.5)} detik'
        elif opened:
            error = 'memutus koneksi tanpa menjawab'
        elif isinstance(e, ConnectionRefusedError):
            error = 'tidak berjalan (koneksi ditolak)'
        else:
            error = 'tidak berjalan (port tidak menjawab)'
        return {'ok': False, 'open': opened, 'status': 0, 'ms': ms(), 'error': error}


def _json(text):
    try:
        return json.loads(text)
    except ValueError:
        return None


def normalise_model(item, kind):
    if not isinstance(item, dict):
        return None
    if kind == 'ollama':
        mid = item.get('model') or item.get('name')
        if not mid:
            return None
        d = item.get('details') or {}
        return {'id': mid, 'owner': 'ollama', 'ctx': 0, 'vision': bool(re.search('llava|vision|vl\\b|-vl|bakllava|moondream|gemma3', mid, re.I)),
                'tools': None, 'reasoning': bool(re.search('r1|think|qwq|reason', mid, re.I)), 'embedding': bool(re.search('embed', mid, re.I)),
                'sizeGb': round(item['size'] / 1e8) / 10 if item.get('size') else 0, 'params': d.get('parameter_size') or '', 'quant': d.get('quantization_level') or ''}
    mid = item.get('id') or item.get('name')
    if not mid:
        return None
    c = item.get('capabilities') or {}
    try:
        ctx = int(item.get('context_length') or c.get('contextWindow') or item.get('max_context_length') or 0)
    except (TypeError, ValueError):
        ctx = 0
    return {'id': mid, 'owner': item.get('owned_by') or '', 'ctx': ctx,
            'vision': c.get('vision') is True or bool(re.search('vision|-vl\\b|vl-|llava', mid, re.I)),
            'tools': c.get('tools') if isinstance(c.get('tools'), bool) else None,
            'reasoning': c.get('reasoning') is True or bool(re.search('r1\\b|reason|think', mid, re.I)),
            'audio': c.get('audioInput') is True, 'embedding': bool(re.search('embed', mid, re.I)) or item.get('type') == 'embeddings'}


def key_check(base: str, key: str = '', timeout: float = 30.0) -> dict:
    headers = {'Content-Type': 'application/json'}
    if key:
        headers['Authorization'] = 'Bearer ' + key
    r = _get(base.rstrip('/') + '/chat/completions', headers, {'model': PROBE_MODEL, 'messages': [{'role': 'user', 'content': 'ping'}], 'max_tokens': 1, 'stream': False}, timeout)
    if not r['status']:
        return {'reachable': False, 'keyAccepted': None, 'error': r.get('error')}
    j = _json(r.get('text') or '') or {}
    err = j.get('error') if isinstance(j, dict) else None
    msg = (err.get('message') if isinstance(err, dict) else err) or (j.get('message') if isinstance(j, dict) else '') or ''
    accepted = r['status'] not in (401, 403)
    return {'reachable': True, 'keyAccepted': accepted, 'status': r['status'], 'message': str(msg)[:160]}


def probe(t: dict, keys: dict, patience: float | None = None) -> dict:
    """patience: wait this many seconds for every answer instead of the target's own, short limit."""
    base = t['base'].rstrip('/')
    list_url = re.sub('/v1$', '', base) + t['list'] if t['kind'] == 'ollama' else base + t['list']
    out = {'id': t['id'], 'name': t['name'], 'baseUrl': base, 'ok': False, 'state': 'off', 'status': 0, 'ms': 0, 'models': [], 'total': 0, 'needsKey': None, 'keyAccepted': None, 'error': ''}
    key = (keys or {}).get(t['id']) or ''
    r = _get(list_url, {'Authorization': 'Bearer ' + key} if key else {}, None, patience or t.get('timeout', 4.0))
    out['ms'], out['status'] = r.get('ms', 0), r['status']
    if not r['ok']:
        out['state'] = 'http' if r['status'] else 'busy' if r['open'] else 'off'
        if r['status'] in (401, 403):
            out['error'] = 'menolak API key yang tersimpan' if key else 'meminta API key untuk daftar modelnya'
        else:
            out['error'] = f"menjawab HTTP {r['status']}, bukan daftar model" if r['status'] else r['error']
        return out
    j = _json(r.get('text') or '')
    # Any web server answers 200 on an unknown path if it wants to: without a list it is not a model server.
    if not isinstance(j, dict) or not ('data' in j or 'models' in j):
        out['state'], out['error'] = 'http', 'portnya dipakai program lain (jawabannya bukan daftar model)'
        return out
    arr = j.get('data') if isinstance(j.get('data'), list) else j.get('models') if isinstance(j.get('models'), list) else []
    out['ok'], out['state'] = True, 'ok'
    out['models'] = [m for m in (normalise_model(x, t['kind']) for x in arr) if m]
    out['total'] = len(out['models'])
    if t['id'] == 'ollama':
        out['needsKey'], out['keyAccepted'] = False, True
        return out
    anon = key_check(base, '', patience or 6.0)
    out['needsKey'] = (anon['keyAccepted'] is False) if anon['reachable'] else None
    if out['needsKey'] and key:
        out['keyAccepted'] = key_check(base, key, patience or 6.0)['keyAccepted']  # None = not answered in time
    else:
        out['keyAccepted'] = True if out['needsKey'] is False else (False if out['needsKey'] else None)
    return out


def detect(keys=None, targets=None, on_wait=None, patience: float | None = None) -> list:
    """One entry per target. When no server answered but some accept connections, those are asked once more and
    waited for (patience, PATIENCE_S by default); on_wait(names, seconds) is called first, so the user knows why it takes long."""
    targets = targets or DEFAULT_TARGETS
    patience = PATIENCE_S if patience is None else patience

    def ask(ts, limit=None):
        with ThreadPoolExecutor(max_workers=len(ts)) as pool:
            return list(pool.map(lambda t: probe(t, keys or {}, limit), ts))

    results = ask(targets)
    slow = [t for t, r in zip(targets, results) if r['state'] == 'busy']
    if slow and patience and not any(r['ok'] for r in results):
        if on_wait:
            on_wait([t['name'] for t in slow], int(patience))
        late = {r['id']: r for r in ask(slow, patience)}
        results = [late.get(r['id'], r) for r in results]
    return results
