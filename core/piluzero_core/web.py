"""Internet tools for the CLI: read a page as text (+ its links) and web search (Bing HTML).
Same parsing rules as the desktop bridge (src/bridge.js)."""
from __future__ import annotations

import base64
import os
import re
import time
from urllib.parse import parse_qs, quote, urljoin, urlsplit, urlunsplit

from .jsutil import S, js_slice, js_trim
from .net import NetError, request

MAX_FETCH_BYTES = 3 * 1024 * 1024
BROWSER_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36'
_NAMED = {'amp': '&', 'lt': '<', 'gt': '>', 'quot': '"', 'apos': "'", 'nbsp': ' ', 'ndash': '–', 'mdash': '—', 'hellip': '…',
          'copy': '©', 'reg': '®', 'laquo': '«', 'raquo': '»', 'rsquo': '’', 'lsquo': '‘', 'rdquo': '”',
          'ldquo': '“', 'middot': '·', 'bull': '•'}
_I = re.I | re.A


def _cp(n: int) -> str:
    try:
        return chr(n)
    except (ValueError, OverflowError):
        return ''


def decode_html_entities(s: str) -> str:
    s = re.sub('&#x([0-9a-f]+);', lambda m: _cp(int(m.group(1), 16)), str(s), flags=re.I)
    s = re.sub('&#([0-9]+);', lambda m: _cp(int(m.group(1), 10)), s)
    return re.sub('&([a-z]+);', lambda m: _NAMED.get(m.group(1).lower(), m.group(0)), s, flags=_I)


def html_to_text(html: str) -> str:
    s = re.sub('<!--[\\s\\S]*?-->', ' ', str(html))
    s = re.sub('<(script|style|noscript|svg|head|template|iframe)\\b[\\s\\S]*?</\\1' + S + '*>', ' ', s, flags=_I)
    s = re.sub('<h([1-6])\\b[^>]*>', lambda m: '\n\n' + '#' * int(m.group(1)) + ' ', s, flags=_I)
    s = re.sub('<li\\b[^>]*>', '\n- ', s, flags=_I)
    s = re.sub('<(br|hr)\\b[^>]*>', '\n', s, flags=_I)
    s = re.sub('</(p|div|section|article|header|footer|main|aside|nav|ul|ol|table|tr|h[1-6]|blockquote|pre|li|dd|dt)' + S + '*>', '\n', s, flags=_I)
    s = re.sub('<(td|th)\\b[^>]*>', ' | ', s, flags=_I)
    s = re.sub('<[^>]+>', ' ', s)
    s = decode_html_entities(s)
    s = '\n'.join(js_trim(re.sub('[ \t ​]+', ' ', line)) for line in s.split('\n'))
    return js_trim(re.sub('\n{3,}', '\n\n', s))


def _whatwg(url: str) -> str:
    """new URL(x).toString() for the common cases: lower-case host, '/' for an empty path."""
    p = urlsplit(url)
    if p.scheme.lower() in ('http', 'https') and p.netloc:
        return urlunsplit((p.scheme.lower(), p.netloc.lower() if '@' not in p.netloc else p.netloc, p.path or '/', p.query, p.fragment))
    return url


def fetch_text(url: str, timeout: float = 20.0):
    """GET with redirects; returns (status, final_url, content_type, text, total_bytes)."""
    deadline = time.monotonic() + timeout
    cur = url
    try:
        for _hop in range(10):
            left = max(1.0, deadline - time.monotonic())
            res = request('GET', cur, headers={'User-Agent': BROWSER_UA,
                                               'Accept': 'text/html,application/xhtml+xml,application/json,text/plain;q=0.9,*/*;q=0.5',
                                               'Accept-Language': 'id-ID,id;q=0.9,en;q=0.8'},
                          connect_timeout=left, read_timeout=left)
            with res:
                loc = res.header('location')
                if res.status in (301, 302, 303, 307, 308) and loc:
                    cur = urljoin(cur, loc)
                    continue
                data = res.read_bytes(50 * 1024 * 1024)
                if time.monotonic() > deadline:
                    raise NetError('timeout')
                return res.status, cur, res.header('content-type'), data[:MAX_FETCH_BYTES].decode('utf-8', 'replace'), len(data)
        raise NetError('terlalu banyak redirect')
    except NetError as e:
        if 'timeout' in str(e).lower() or time.monotonic() > deadline:
            raise OSError(f'Timeout membuka {url}') from None
        raise OSError(f'Gagal membuka {url}: {e}') from None


def bing_target(href: str) -> str:
    h = decode_html_entities(href)
    try:
        u = urlsplit(h)
        if re.search('bing\\.com$', u.hostname or '', re.I) and u.path.startswith('/ck/'):
            enc = (parse_qs(u.query).get('u') or [''])[0]
            if enc.startswith('a1'):
                raw = enc[2:].replace('-', '+').replace('_', '/')
                return base64.b64decode(raw + '=' * (-len(raw) % 4)).decode('utf-8', 'replace')
    except Exception:
        pass
    return h


def parse_search_results(html: str, base: str) -> list:
    out = []
    for b in str(html).split('class="b_algo"')[1:]:
        h = re.search('<h2[^>]*>' + S + '*<a\\b[^>]*href="([^"]+)"[^>]*>([\\s\\S]*?)</a>', b, re.I)
        if not h:
            continue
        p = re.search('<p\\b[^>]*>([\\s\\S]*?)</p>', b, re.I) or re.search('class="b_caption"[^>]*>([\\s\\S]*?)</div>', b, re.I)
        url = bing_target(h.group(1))
        try:
            url = _whatwg(urljoin(base, url))
        except Exception:
            pass
        snippet = ''
        if p:
            snippet = re.sub(S + '+', ' ', decode_html_entities(re.sub('<[^>]+>', ' ', p.group(1))))
            snippet = js_trim(re.sub('(Baca selengkapnya|Read more)' + S + '*\\Z', '', snippet, flags=re.I))
        out.append({'title': js_trim(decode_html_entities(re.sub('<[^>]+>', '', h.group(2)))), 'url': url, 'snippet': snippet})
    return out


def web_fetch(url: str) -> dict:
    u = js_trim(str(url or ''))
    if not re.match('https?://', u, re.I):
        raise OSError('Hanya URL http(s) yang bisa dibaca.')
    status, final, ct, body, nbytes = fetch_text(u, 25.0)
    is_html = re.search('html|xml', ct or '', re.I) is not None or re.match(S + '*<(!doctype|html)', body, re.I) is not None
    title = ''
    text = body
    links = []
    if is_html:
        t = re.search('<title[^>]*>([\\s\\S]*?)</title>', body, re.I)
        title = js_trim(re.sub(S + '+', ' ', decode_html_entities(t.group(1)))) if t else ''
        bm = re.search('<body\\b[\\s\\S]*\\Z', body, re.I)
        body_part = bm.group(0) if bm else body
        text = html_to_text(body_part)
        seen = set()
        for m in re.finditer('<a\\b[^>]*href="([^"#][^"]*)"[^>]*>([\\s\\S]*?)</a>', body_part, re.I):
            if len(links) >= 40:
                break
            href = decode_html_entities(m.group(1))
            try:
                href = _whatwg(urljoin(final or u, href))
            except Exception:
                continue
            label = js_trim(re.sub(S + '+', ' ', decode_html_entities(re.sub('<[^>]+>', ' ', m.group(2)))))
            if not label or not re.match('https?:', href, re.I) or href in seen:
                continue
            seen.add(href)
            links.append({'text': js_slice(label, 0, 80), 'url': href})
    return {'ok': 200 <= status < 300, 'status': status, 'url': final or u, 'contentType': ct, 'title': title, 'bytes': nbytes,
            'text': js_slice(text, 0, 80000), 'links': links}


def relevant_results(query: str, results: list):
    """A result list in which nothing mentions the query is not an answer (a search engine that throttles automated
    use serves random pages; measured 2026-12-06 on Bing over plain HTTP: 0–1 of 10 related): None. When most
    results are unrelated, only the related ones are kept. Same rule as the desktop bridge."""
    words = []
    for w in re.split('[\\W_]+', str(query).lower()):
        if len(w) >= 3 and w not in words:
            words.append(w)
    if not words:
        return results
    hit = [r for r in results if any(w in f"{r['title']} {r['snippet']} {r['url']}".lower() for w in words)]
    if not hit:
        return None
    return hit if len(hit) * 2 < len(results) else results


def web_search(query: str) -> dict:
    q = js_trim(str(query or ''))
    if not q:
        raise OSError('Kata kunci pencarian kosong.')
    base = os.environ.get('PILUZERO_SEARCH_URL') or 'https://www.bing.com/search?setlang=id&q='
    url = base + quote(q, safe="-_.!~*'()")
    status, final, _ct, body, _n = fetch_text(url, 20.0)
    if not 200 <= status < 300:
        raise OSError(f'Mesin pencari membalas HTTP {status}.')
    found = parse_search_results(body, final or url)
    if not found:
        raise OSError('Tidak ada hasil (mesin pencari mungkin memblokir sementara). Coba kata kunci lain atau pz_fetch langsung ke situs yang relevan.')
    related = relevant_results(q, found)
    if related is None:
        raise OSError(f'Tidak ada hasil yang cocok dengan "{q}" (mesin pencari sedang membatasi akses otomatis dan memberi hasil acak). '
                      'Coba kata kunci lain atau pz_fetch langsung ke situs resmi yang relevan.')
    return {'ok': True, 'query': q, 'engine': 'bing' if re.search('bing\\.com', url, re.I) else 'custom', 'results': related[:8]}
