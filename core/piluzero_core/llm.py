"""Model client: OpenAI-compatible servers (9Router, Ollama, LM Studio, OpenAI, OpenRouter ...) and
Anthropic, with the behaviour PILUSZERO relies on:

* fallback chain — the next model is tried when one answers 404 / 429 / 5xx,
* Server-Sent Events streaming with reasoning traces (``reasoning_content`` / ``reasoning``),
* reasoning models that reject sampling parameters: retried without temperature / top_p
  (and with ``max_completion_tokens`` when ``max_tokens`` is refused),
* models without vision: retried with the images replaced by a note,
* routers that answer SSE even when ``stream:false`` (labelled JSON),
* ``<think>`` blocks, stream errors from combos, cancellation,
* a streaming request the server takes but never starts answering (a router stuck on one provider):
  after ``NO_RESPONSE_MS`` it is sent once more, and that second attempt may take as long as it needs
  (a local model that is still loading answers then).

``conn`` (what the desktop sends from Providers & Deploy, or the CLI config):
    url          full chat URL (…/v1/chat/completions)
    protocol     'openai' | 'anthropic'
    apiKey       optional
    model        active model / combo
    fallbackChain  "a, b, c" (or a list)
    temperature, topP, maxTokens, streaming
    noResponseMs   optional override of NO_RESPONSE_MS
"""
from __future__ import annotations

import json
import re

from .jsutil import (S, js_get, js_json, js_json_pretty, js_number, js_or_num, js_slice, js_string, js_trim,
                     js_truthy, json_parse)
from .net import Cancelled, CancelToken, NetError, NoResponse, request
from .protocol import parse_think_blocks

FALLBACK_STATUSES = (404, 429, 500, 502, 503, 504)
NO_RESPONSE_MS = 90000
STREAM_IDLE_S = 120.0  # an answer that has begun and then stays silent this long is dead (it used to block for 10 minutes)
_SAMPLING_RE = re.compile('temperature|top_p|max_tokens|unsupported|not supported', re.I)
_MAXTOK_RE = re.compile('max_tokens', re.I)
_IMAGE_RE = re.compile('image|vision|multimodal|image_url|content[^\n\r  ]*(type|array)|too large|payload', re.I)
IMAGE_NOTE = '[gambar terlampir - model ini tidak menerima input gambar]'


class LLMError(Exception):
    def __init__(self, message: str, status=None):
        super().__init__(message)
        self.status = status

    @property
    def message(self) -> str:
        return str(self.args[0]) if self.args else ''


def normalize_chat_url(raw) -> str:
    u = re.sub('/+$', '', js_trim(str(raw or '')))
    if not u:
        return ''
    if re.search('/chat/completions$', u, re.I):
        return u
    if re.search('/v1$', u, re.I):
        return u + '/chat/completions'
    if re.search('/api/chat$', u, re.I):
        return u
    return u + '/v1/chat/completions'


def fallback_list(conn) -> list:
    raw = conn.get('fallbackChain')
    if isinstance(raw, list):
        items = [js_trim(str(x)) for x in raw]
    else:
        items = [js_trim(x) for x in str(raw or '').split(',')]
    return [x for x in items if x]


_MISSING = object()


def _max_tokens(conn, min_tokens):
    """Math.max(Number(maxTokens) || 0, minTokens || 0) || maxTokens  (_MISSING = undefined)"""
    raw = conn.get('maxTokens', _MISSING)
    a = js_or_num(None if raw is _MISSING else raw, 0)
    b = min_tokens if js_truthy(min_tokens) else 0
    m = max(a, b)
    return m if js_truthy(m) else raw


def _flat_part(p) -> str:
    if isinstance(p, dict) and p.get('type') == 'text':
        t = p.get('text')
        return '' if t is None else js_string(t)
    return IMAGE_NOTE


def _put(d: dict, key: str, conn: dict, ckey: str):
    """Copies a config value the way JSON.stringify would (a missing value is left out)."""
    if ckey in conn:
        d[key] = conn[ckey]


def _err_detail(v) -> str:
    if isinstance(v, str):
        return v
    msg = js_get(v, 'message')
    return js_string(msg) if js_truthy(msg) else js_json(v)


def _err_status(v):
    if not isinstance(v, dict):
        return 502
    code = v.get('code')
    return js_or_num(code if js_truthy(code) else v.get('status'), 502)


def _delta_of(evt):
    choices = js_get(evt, 'choices')
    choice = js_get(choices, 0) if isinstance(choices, list) else None
    if not js_truthy(choice):
        return None
    d = js_get(choice, 'delta')
    return d if js_truthy(d) else js_get(choice, 'message')


def _append(acc: str, v) -> str:
    return acc + (v if isinstance(v, str) else js_string(v))


def _content_text(c) -> str:
    if isinstance(c, list):  # content parts: keep the text ones
        return ''.join(js_string(js_get(p, 'text')) for p in c if js_truthy(js_get(p, 'text')))
    return c if isinstance(c, str) else js_string(c)


class _LossyStream(Exception):
    """Cloudflare Workers AI streams pieces that look like a number as JSON numbers and loses the zeros: "127.0.0.1"
    arrives as "127..1", "0.00" as nothing, so addresses, prices and code are silently broken. Its complete
    (not streamed) answers are right.

    The request is sent again, streamed: a combo that rotates answers with another member, and only a streamed answer
    shows early that nothing is coming (without it, tasks stood still for up to ten minutes behind a slow member).
    Cloudflare once more: without streaming, and with twice the usual time to answer."""


def _is_number(v) -> bool:
    return isinstance(v, (int, float)) and not isinstance(v, bool)


def single_request(conn: dict, url: str, model, messages: list, on_delta=None, *, min_tokens=0, stream=None,
                   token: CancelToken | None = None, no_response_ms=None) -> dict:
    """One model, one answer (port of callSingleModelRequest).

    no_response_ms: for a streaming request, how long the server may take to start answering
    (NoResponse past it). Non-streaming answers only start once fully written, so they never get it."""
    token = token or CancelToken()
    api_key = js_trim(str(conn.get('apiKey') or ''))
    is_anthropic = conn.get('protocol') == 'anthropic' or 'api.anthropic.com' in url

    if is_anthropic:
        sys_msg = '\n\n'.join('' if m.get('content') is None else js_string(m.get('content')) for m in messages if m.get('role') == 'system')
        chat = [{'role': 'assistant' if m.get('role') == 'assistant' else 'user', 'content': m.get('content')} for m in messages if m.get('role') != 'system']
        headers = {'Content-Type': 'application/json', 'anthropic-version': '2023-06-01', 'anthropic-dangerous-direct-browser-access': 'true'}
        if api_key:
            headers['x-api-key'] = api_key
        body = {}
        if model is not None:
            body['model'] = model
        mt = _max_tokens(conn, min_tokens)
        if mt is not _MISSING:
            body['max_tokens'] = mt
        _put(body, 'temperature', conn, 'temperature')
        if sys_msg:
            body['system'] = sys_msg
        body['messages'] = chat
        res = request('POST', url, headers=headers, body=json.dumps(body).encode('utf-8'), token=token)
        with res:
            if not res.ok:
                raise LLMError(f'HTTP {res.status}: {js_slice(res.text(), 0, 180) or res.reason}', res.status)
            raw = res.text()
        try:
            data = json_parse(raw)
        except ValueError:
            raise LLMError('Respons server tidak valid: ' + js_slice(raw, 0, 160)) from None
        content = js_get(data, 'content')
        text_out = ''.join(js_string(js_get(c, 'text')) if js_truthy(js_get(c, 'text')) else '' for c in content) if isinstance(content, list) else js_json(data)
        out = {'content': text_out, 'reasoning': '', 'usedModel': js_get(data, 'model') or model}
        if on_delta:
            on_delta(out)
        return out

    headers = {'Content-Type': 'application/json'}
    if api_key:
        headers['Authorization'] = 'Bearer ' + api_key
    want_stream = (js_truthy(conn.get('streaming')) and on_delta is not None) if stream is None else bool(stream)
    if '@cf/' in str(model or ''):
        want_stream = False  # see _LossyStream
    body = {}
    if model is not None:
        body['model'] = model
    body['messages'] = messages
    _put(body, 'temperature', conn, 'temperature')
    _put(body, 'top_p', conn, 'topP')
    mt = _max_tokens(conn, min_tokens)
    if mt is not _MISSING:
        body['max_tokens'] = mt
    body['stream'] = want_stream
    fuse = no_response_ms / 1000.0 if want_stream and no_response_ms else None

    def post():
        return request('POST', url, headers=headers, body=json.dumps(body).encode('utf-8'), token=token, first_byte_timeout=fuse)

    res = post()
    try:
        if res.status == 400:
            bad = res.text()
            if _SAMPLING_RE.search(bad):
                body.pop('temperature', None)
                body.pop('top_p', None)
                if _MAXTOK_RE.search(bad):
                    if 'max_tokens' in body:
                        body['max_completion_tokens'] = body['max_tokens']
                    body.pop('max_tokens', None)
                res.close()
                res = post()
        if not res.ok and res.status in (400, 413, 415, 422) and any(isinstance(m.get('content'), list) for m in body['messages']):
            img = res.text()
            if res.status == 413 or _IMAGE_RE.search(img):
                body['messages'] = [dict(m, content='\n'.join(_flat_part(p) for p in m['content']))
                                    if isinstance(m.get('content'), list) else m for m in body['messages']]
                res.close()
                res = post()
        if not res.ok:
            raise LLMError(f'HTTP {res.status}: {js_slice(res.text(), 0, 180) or res.reason}', res.status)

        lossy = 0
        while want_stream and 'text/event-stream' in res.header('content-type').lower():
            try:
                return _read_stream(res, model, on_delta)
            except _LossyStream:  # a combo chose a Cloudflare model
                res.close()
                lossy += 1
                if lossy > 1:
                    body['stream'] = want_stream = False
                    fuse = fuse * 2 if fuse else None
                res = post()
                if not res.ok:
                    raise LLMError(f'HTTP {res.status}: {js_slice(res.text(), 0, 180) or res.reason}', res.status) from None
        raw = res.text()
    finally:
        res.close()
    return _read_body(raw, model, on_delta)


def _read_stream(res, model, on_delta) -> dict:
    import codecs
    dec = codecs.getincrementaldecoder('utf-8')('replace')
    buf = ''
    content = ''
    reasoning = ''
    stream_err = None
    limited = False
    for chunk in res.chunks():
        buf += dec.decode(chunk)
        lines = buf.split('\n')
        buf = lines.pop()
        for raw in lines:
            line = js_trim(raw)
            if not line or not line.startswith('data:'):
                continue
            payload = js_trim(line[5:])
            if payload == '[DONE]':
                continue
            try:
                evt = json_parse(payload)
                err = js_get(evt, 'error')
                choices = js_get(evt, 'choices')
                has_choices = isinstance(choices, (list, str)) and len(choices) > 0
                if js_truthy(err) and not has_choices:
                    stream_err = err
                delta = _delta_of(evt)
                if '@cf/' in str(js_get(evt, 'model') or '') or (js_truthy(delta) and _is_number(js_get(delta, 'content'))):
                    raise _LossyStream()
                if js_truthy(delta):
                    rc = js_get(delta, 'reasoning_content')
                    if js_truthy(rc):
                        reasoning = _append(reasoning, rc)
                    elif isinstance(js_get(delta, 'reasoning'), str):
                        reasoning += js_get(delta, 'reasoning')
                    c = js_get(delta, 'content')
                    if js_truthy(c):
                        content = _append(content, c)
                    if content and not limited:
                        limited = True
                        res.idle_limit(STREAM_IDLE_S)
                    if on_delta:
                        on_delta({'content': content, 'reasoning': reasoning})
            except (Cancelled, _LossyStream):
                raise
            except Exception:
                pass
    if js_truthy(stream_err) and not content:
        raise LLMError('Stream error: ' + js_slice(_err_detail(stream_err), 0, 220), _err_status(stream_err))
    parsed = parse_think_blocks(content)
    return {'content': parsed['content'] or content, 'reasoning': reasoning or parsed['reasoning'], 'usedModel': model}


def _read_body(raw: str, model, on_delta) -> dict:
    try:
        data = json_parse(raw)
    except ValueError:
        c = r = ''
        s_err = None
        for line in raw.split('\n'):
            line = js_trim(line)
            if not line.startswith('data:'):
                continue
            p = js_trim(line[5:])
            if not p or p == '[DONE]':
                continue
            try:
                e = json_parse(p)
                if e is None:
                    continue
                if js_truthy(js_get(e, 'error')):
                    s_err = js_get(e, 'error')
                d = _delta_of(e)
                if js_truthy(d):
                    rc = js_get(d, 'reasoning_content')
                    if js_truthy(rc):
                        r = _append(r, rc)
                    elif isinstance(js_get(d, 'reasoning'), str):
                        r += js_get(d, 'reasoning')
                    if js_truthy(js_get(d, 'content')):
                        c = _append(c, js_get(d, 'content'))
            except Exception:
                pass
        if not c and not r and not js_truthy(s_err):
            raise LLMError('Respons server tidak valid: ' + js_slice(raw, 0, 160)) from None
        data = {'error': s_err} if (js_truthy(s_err) and not c) else {'model': model, 'choices': [{'message': {'role': 'assistant', 'content': c, 'reasoning_content': r}}]}
    if data is None:
        raise LLMError('Respons server tidak valid: null')
    choices = js_get(data, 'choices')
    first = js_get(choices, 0) if isinstance(choices, list) else None
    msg = js_get(first, 'message') if js_truthy(first) else None
    if js_truthy(msg):
        raw_content = _content_text(js_get(msg, 'content') if js_truthy(js_get(msg, 'content')) else '')
    else:
        alt = js_get(data, 'response')
        if not js_truthy(alt):
            alt = js_get(data, 'content')
        raw_content = _content_text(alt) if js_truthy(alt) else js_json_pretty(data)
        err = js_get(data, 'error')
        if js_truthy(err):
            raise LLMError('API error: ' + js_slice(_err_detail(err), 0, 220), _err_status(err))
    raw_reasoning = ''
    if js_truthy(msg):
        rc = js_get(msg, 'reasoning_content')
        if js_truthy(rc):
            raw_reasoning = js_string(rc)
        elif isinstance(js_get(msg, 'reasoning'), str):
            raw_reasoning = js_get(msg, 'reasoning')
    parsed = parse_think_blocks(raw_content)
    out = {'content': parsed['content'] or raw_content, 'reasoning': raw_reasoning or parsed['reasoning'],
           'usedModel': js_get(data, 'model') or model}
    if on_delta:
        on_delta(out)
    return out


def no_response_ms(conn: dict) -> int:
    n = js_number(conn.get('noResponseMs'))
    return n if isinstance(n, (int, float)) and n > 0 else NO_RESPONSE_MS


def chat(conn: dict, messages: list, on_delta=None, *, model=None, min_tokens=0, stream=None,
         token: CancelToken | None = None, on_fallback=None, on_no_response=None) -> dict:
    """The model with its fallback chain (port of callLiveHttpsModel).

    on_no_response(model, seconds) is called when a streaming request is sent again because the server
    did not start answering it within no_response_ms(conn)."""
    url = conn.get('url') or normalize_chat_url(conn.get('endpointUrl'))
    if not url:
        raise LLMError('URL endpoint belum diisi. Buka tab Providers & Deploy untuk mengatur URL 9Router / Ollama / API.')
    primary = model or conn.get('model')
    candidates = [primary] + [m for m in fallback_list(conn) if m != primary]
    fuse = no_response_ms(conn)
    last = None
    for i, cand in enumerate(candidates):
        try:
            if i > 0 and on_fallback:
                on_fallback(cand)
            for wait in (fuse, fuse * 2, None):  # only the last attempt may take as long as it needs
                try:
                    return single_request(conn, url, cand, messages, on_delta, min_tokens=min_tokens, stream=stream, token=token,
                                          no_response_ms=wait)
                except NoResponse:
                    if wait is None:
                        raise
                    if on_no_response:
                        on_no_response(cand, int(wait / 1000 + 0.5))
        except Cancelled:
            raise
        except NetError as e:
            raise LLMError(str(e)) from None
        except LLMError as e:
            last = e
            if e.status not in FALLBACK_STATUSES or i == len(candidates) - 1:
                raise
    raise last or LLMError('Semua model dalam fallback chain gagal dihubungi.')


def status_of(e) -> int:
    n = js_number(getattr(e, 'status', None))
    return n if isinstance(n, int) else 0
