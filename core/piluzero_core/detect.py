"""Finds model servers running on this computer (9Router / Ollama / LM Studio) and reports what is
really there — the same probe as the desktop app (src/ai-detect.js). The key check costs no tokens:
it asks for a model id that cannot exist."""
from __future__ import annotations

import json
import re
import time
from concurrent.futures import ThreadPoolExecutor

from .net import NetError, request

DEFAULT_TARGETS = [
    {'id': '9router', 'name': '9Router', 'base': 'http://127.0.0.1:20128/v1', 'list': '/models', 'kind': 'openai', 'timeout': 9.0},
    {'id': 'ollama', 'name': 'Ollama', 'base': 'http://127.0.0.1:11434/v1', 'list': '/api/tags', 'kind': 'ollama', 'timeout': 2.5},
    {'id': 'lmstudio', 'name': 'LM Studio', 'base': 'http://127.0.0.1:1234/v1', 'list': '/models', 'kind': 'openai', 'timeout': 2.5},
]
PROBE_MODEL = 'pz-key-probe-model-that-does-not-exist'


def _get(url, headers=None, body=None, timeout=4.0):
    t0 = time.monotonic()
    try:
        res = request('POST' if body is not None else 'GET', url, headers={'Accept': 'application/json', **(headers or {})},
                      body=json.dumps(body).encode('utf-8') if body is not None else None, connect_timeout=timeout, read_timeout=timeout)
        with res:
            text = res.read_bytes(8 * 1024 * 1024).decode('utf-8', 'replace')
        return {'ok': res.ok, 'status': res.status, 'ms': int((time.monotonic() - t0) * 1000), 'text': text}
    except NetError as e:
        msg = str(e)
        return {'ok': False, 'status': 0, 'ms': int((time.monotonic() - t0) * 1000),
                'error': 'tidak berjalan (koneksi ditolak)' if 'ECONNREFUSED' in msg else msg}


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


def key_check(base: str, key: str = '', timeout: float = 8.0) -> dict:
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


def probe(t: dict, keys: dict) -> dict:
    base = t['base'].rstrip('/')
    list_url = re.sub('/v1$', '', base) + t['list'] if t['kind'] == 'ollama' else base + t['list']
    out = {'id': t['id'], 'name': t['name'], 'baseUrl': base, 'ok': False, 'ms': 0, 'models': [], 'total': 0, 'needsKey': None, 'keyAccepted': None, 'error': ''}
    key = (keys or {}).get(t['id']) or ''
    r = _get(list_url, {'Authorization': 'Bearer ' + key} if key else {}, None, t.get('timeout', 4.0))
    out['ms'] = r.get('ms', 0)
    if not r['ok']:
        out['error'] = r.get('error') or f"HTTP {r['status']}"
        return out
    j = _json(r.get('text') or '')
    arr = (j.get('data') if isinstance(j.get('data'), list) else j.get('models') if isinstance(j.get('models'), list) else []) if isinstance(j, dict) else []
    out['ok'] = True
    out['models'] = [m for m in (normalise_model(x, t['kind']) for x in arr) if m]
    out['total'] = len(out['models'])
    if t['id'] == 'ollama':
        out['needsKey'], out['keyAccepted'] = False, True
        return out
    anon = key_check(base, '', 6.0)
    out['needsKey'] = (anon['keyAccepted'] is False) if anon['reachable'] else None
    if out['needsKey'] and key:
        out['keyAccepted'] = key_check(base, key, 6.0)['keyAccepted']
    else:
        out['keyAccepted'] = True if out['needsKey'] is False else (False if out['needsKey'] else None)
    return out


def detect(keys=None, targets=None) -> list:
    targets = targets or DEFAULT_TARGETS
    with ThreadPoolExecutor(max_workers=len(targets)) as pool:
        return list(pool.map(lambda t: probe(t, keys or {}), targets))
