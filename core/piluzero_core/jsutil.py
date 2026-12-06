"""JavaScript string / number semantics, reproduced exactly.

The agent protocol was first written in JavaScript and its regular expressions, trimming and length
rules are part of the behaviour the model sees. These helpers make the Python core give the very same
results (tested against the JavaScript implementation in tests/core-parity.js).
"""
from __future__ import annotations

import json
import math
import re
from decimal import ROUND_HALF_UP, Decimal

# ECMAScript WhiteSpace + LineTerminator: what JS `\s` and String.prototype.trim() mean.
WS = '\t\n\x0b\x0c\r    -     　﻿'
S = '[' + WS + ']'
# A JS `.` (no `s` flag) matches anything except these line terminators.
DOT = '[^\n\r  ]'

_TRIM_RE = re.compile('^' + S + '+|' + S + '+\\Z')
_ASTRAL_RE = re.compile('[\U00010000-\U0010FFFF]')


def js_trim(s: str) -> str:
    return _TRIM_RE.sub('', s)


def js_len(s: str) -> int:
    """Length in UTF-16 code units (what JavaScript's .length reports)."""
    return len(s) + len(_ASTRAL_RE.findall(s))


def js_slice(s: str, start: int = 0, end: int | None = None) -> str:
    """String.prototype.slice on UTF-16 code units."""
    if not _ASTRAL_RE.search(s):
        return s[start:end]
    units = s.encode('utf-16-le', 'surrogatepass')
    n = len(units) // 2

    def norm(i, default):
        if i is None:
            return default
        return max(n + i, 0) if i < 0 else min(i, n)

    a, b = norm(start, 0), norm(end, n)
    if b <= a:
        return ''
    return units[2 * a:2 * b].decode('utf-16-le', 'surrogatepass')


_NUM_RE = re.compile(r'[+-]?(?:[0-9]+\.?[0-9]*(?:[eE][+-]?[0-9]+)?|\.[0-9]+(?:[eE][+-]?[0-9]+)?)\Z')


def _clean_num(x: float):
    if isinstance(x, float) and not math.isnan(x) and not math.isinf(x) and x.is_integer() and abs(x) < 2 ** 53:
        return int(x)
    return x


def js_number(v):
    """Number(v) — returns int when the value is integral, float('nan') when not a number."""
    if v is None:
        return 0
    if isinstance(v, bool):
        return 1 if v else 0
    if isinstance(v, (int, float)):
        return _clean_num(float(v)) if isinstance(v, float) else v
    if isinstance(v, str):
        t = js_trim(v)
        if t == '':
            return 0
        if _NUM_RE.match(t):
            return _clean_num(float(t))
        low = t.lower()
        try:
            if low.startswith('0x') and len(t) > 2:
                return int(t[2:], 16)
            if low.startswith('0o') and len(t) > 2:
                return int(t[2:], 8)
            if low.startswith('0b') and len(t) > 2:
                return int(t[2:], 2)
        except ValueError:
            return float('nan')
        if t in ('Infinity', '+Infinity'):
            return float('inf')
        if t == '-Infinity':
            return float('-inf')
        return float('nan')
    if isinstance(v, list):
        if not v:
            return 0
        if len(v) == 1:
            return js_number(js_string(v[0]) if not isinstance(v[0], list) else v[0])
    return float('nan')


def js_truthy(v) -> bool:
    if v is None or v is False:
        return False
    if isinstance(v, (int, float)) and not isinstance(v, bool):
        return not (v == 0 or (isinstance(v, float) and math.isnan(v)))
    if isinstance(v, str):
        return v != ''
    return True  # objects and arrays (even empty ones) are truthy in JavaScript


def js_or_num(v, default):
    """`Number(v) || default`"""
    n = js_number(v)
    return n if js_truthy(n) else default


def js_string(v) -> str:
    """String(v) for JSON values."""
    if v is None:
        return 'null'
    if v is True:
        return 'true'
    if v is False:
        return 'false'
    if isinstance(v, str):
        return v
    if isinstance(v, int):
        return str(v)
    if isinstance(v, float):
        if math.isnan(v):
            return 'NaN'
        if math.isinf(v):
            return 'Infinity' if v > 0 else '-Infinity'
        if v.is_integer() and abs(v) < 1e21:
            return str(int(v))
        return repr(v)
    if isinstance(v, list):
        return ','.join('' if x is None else js_string(x) for x in v)
    return '[object Object]'


def js_json(v) -> str:
    """JSON.stringify(v) (compact)."""
    return json.dumps(v, ensure_ascii=False, separators=(',', ':'))


def js_json_pretty(v) -> str:
    """JSON.stringify(v, null, 2)."""
    return json.dumps(v, ensure_ascii=False, indent=2)


def js_round(x: float) -> int:
    """Math.round (halves go up, unlike Python's round)."""
    return int(math.floor(x + 0.5))


def js_to_fixed(x: float, digits: int) -> str:
    """Number.prototype.toFixed: exact binary value, ties rounded up."""
    q = Decimal(1).scaleb(-digits)
    return str(Decimal(x).quantize(q, rounding=ROUND_HALF_UP))


def js_get(obj, key):
    """obj.key for a parsed JSON value (undefined -> None)."""
    if isinstance(obj, dict):
        return obj.get(key)
    if isinstance(obj, list) and isinstance(key, int):
        return obj[key] if 0 <= key < len(obj) else None
    return None


def utf8_bytes(s: str) -> bytes:
    """Buffer.from(s) / Buffer.byteLength: lone surrogates become U+FFFD like in Node."""
    try:
        return s.encode('utf-8')
    except UnicodeEncodeError:
        return s.encode('utf-16-le', 'surrogatepass').decode('utf-16-le', 'replace').encode('utf-8')


def decode_text(data: bytes) -> str:
    """Response.text(): UTF-8 with a leading BOM removed, bad bytes replaced."""
    if data.startswith(b'\xef\xbb\xbf'):
        data = data[3:]
    return data.decode('utf-8', 'replace')


def json_parse(text: str):
    """JSON.parse: rejects NaN / Infinity like JavaScript does."""
    def _bad_constant(c):
        raise ValueError('invalid JSON constant ' + c)
    return json.loads(text, parse_constant=_bad_constant)
