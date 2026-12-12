"""Small HTTP client on the standard library, built for model servers.

* streaming reads (Server-Sent Events) with an inactivity timeout,
* cancellation from another thread (the socket is shut down, the blocked read returns at once),
* IPv4 first for ``localhost`` (on Windows a refused ``::1`` costs about 2 seconds per request),
* the system proxy for remote hosts (never for loopback, like a browser),
* no ``Origin`` header (local runtimes such as Ollama reject foreign origins).
"""
from __future__ import annotations

import http.client
import socket
import ssl
import threading
import urllib.request
from base64 import b64encode
from urllib.parse import unquote, urlsplit

from . import __version__, wintls
from .jsutil import decode_text

USER_AGENT = f'PILUZERO-Core/{__version__}'
LOOPBACK = {'localhost', '127.0.0.1', '::1', '[::1]', '0.0.0.0'}


class Cancelled(Exception):
    """The user pressed Stop (or the host cancelled the call)."""


class NetError(Exception):
    """The server could not be reached or the connection broke (no HTTP status)."""


class NoResponse(NetError):
    """The server took the request but did not start its response within first_byte_timeout."""


class CancelToken:
    def __init__(self):
        self._ev = threading.Event()
        self._lock = threading.Lock()
        self._conns = set()

    @property
    def cancelled(self) -> bool:
        return self._ev.is_set()

    def cancel(self):
        self._ev.set()
        with self._lock:
            conns = list(self._conns)
        for c in conns:
            _shutdown(c)

    def wait(self, seconds: float) -> bool:
        """Sleeps; returns True as soon as the token is cancelled."""
        return self._ev.wait(max(0.0, seconds))

    def check(self):
        if self._ev.is_set():
            raise Cancelled()

    def _add(self, conn):
        with self._lock:
            self._conns.add(conn)
        if self._ev.is_set():
            _shutdown(conn)

    def _remove(self, conn):
        with self._lock:
            self._conns.discard(conn)


NEVER = CancelToken()  # a token nobody cancels


def _kill_socket(sock):
    """Breaks every blocked call on the socket at once. On Windows shutdown() alone does NOT wake a thread
    waiting in recv/select, so the OS handle is closed too (detached first: Python never closes it twice)."""
    try:
        socket.socket.shutdown(sock, socket.SHUT_RDWR)
    except OSError:
        pass
    try:
        fd = socket.socket.detach(sock)
    except OSError:
        return
    if fd is not None and fd != -1:
        try:
            socket.close(fd)
        except OSError:
            pass


def _shutdown(conn):
    sock = getattr(conn, 'sock', None)
    if sock is not None:
        _kill_socket(sock)
    for s in list(getattr(conn, '_pz_socks', ())):  # sockets still connecting
        _kill_socket(s)


def _connect_ipv4_first(address, timeout=socket._GLOBAL_DEFAULT_TIMEOUT, source_address=None, *args, track=None, token=None, **kwargs):
    host, port = address
    infos = socket.getaddrinfo(host, port, 0, socket.SOCK_STREAM)
    infos.sort(key=lambda i: 0 if i[0] == socket.AF_INET else 1)
    err = None
    for af, socktype, proto, _canon, sa in infos:
        s = None
        try:
            s = socket.socket(af, socktype, proto)
            if track is not None:
                track.append(s)  # a Stop during a slow connect closes it
                if token is not None and token.cancelled:
                    raise OSError('dibatalkan')
            if timeout is not socket._GLOBAL_DEFAULT_TIMEOUT:
                s.settimeout(timeout)
            if source_address:
                s.bind(source_address)
            s.connect(sa)
            return s
        except OSError as e:
            err = e
            if s is not None:
                s.close()
    raise err or OSError('alamat server tidak ditemukan')


_VERIFY = None
_NO_VERIFY = None
_CTX_LOCK = threading.Lock()


def _verify_context() -> ssl.SSLContext:
    """System roots + host name check; built once (loading the Windows store costs time)."""
    global _VERIFY
    with _CTX_LOCK:
        if _VERIFY is None:
            _VERIFY = ssl.create_default_context()
        return _VERIFY


def _no_verify_context() -> ssl.SSLContext:
    """Only for reading the chain the server sends; the chain is then verified by Windows."""
    global _NO_VERIFY
    if _NO_VERIFY is None:
        ctx = ssl.create_default_context()
        ctx.check_hostname = False
        ctx.verify_mode = ssl.CERT_NONE
        _NO_VERIFY = ctx
    return _NO_VERIFY


class _HTTPSConnection(http.client.HTTPSConnection):
    def connect(self):
        http.client.HTTPConnection.connect(self)
        host = self._tunnel_host or self.host
        try:
            self.sock = self._context.wrap_socket(self.sock, server_hostname=host)
            return
        except ssl.SSLCertVerificationError as e:
            if not (wintls.IS_WIN and getattr(e, 'verify_code', None) in wintls.UNKNOWN_ISSUER_CODES):
                raise
            first = e
        # The root is not in the local store yet: let Windows build and check the chain (it fetches
        # missing roots like Chromium does), on a fresh connection — the failed handshake closed the old one.
        try:
            self.sock.close()
        except OSError:
            pass
        http.client.HTTPConnection.connect(self)
        s = _no_verify_context().wrap_socket(self.sock, server_hostname=host)
        self.sock = s
        ok, why = wintls.verify_chain(s.get_unverified_chain() or [], host)
        if not ok:
            s.close()
            raise ssl.SSLCertVerificationError(f'{first.verify_message}; {why}')


def _proxy_for(scheme: str, host: str):
    if not host or host.lower() in LOOPBACK or host.startswith('127.'):
        return None
    try:
        proxies = urllib.request.getproxies()
        if not proxies or urllib.request.proxy_bypass(host):
            return None
    except Exception:  # broken proxy settings must never break a direct connection
        return None
    raw = proxies.get(scheme) or proxies.get('all')
    if not raw:
        return None
    if '://' not in raw:
        raw = 'http://' + raw
    p = urlsplit(raw)
    if not p.hostname:
        return None
    headers = {}
    if p.username:
        cred = f'{unquote(p.username)}:{unquote(p.password or "")}'
        headers['Proxy-Authorization'] = 'Basic ' + b64encode(cred.encode('utf-8')).decode('ascii')
    return {'host': p.hostname, 'port': p.port or 8080, 'headers': headers}


def describe_os_error(e: BaseException) -> str:
    if isinstance(e, ConnectionRefusedError):
        return 'ECONNREFUSED (server tidak berjalan / port salah)'
    if isinstance(e, ConnectionResetError):
        return 'ECONNRESET (koneksi diputus server)'
    if isinstance(e, ConnectionAbortedError):
        return 'ECONNABORTED (koneksi dibatalkan)'
    if isinstance(e, (socket.timeout, TimeoutError)):
        return 'timeout (server tidak menjawab)'
    if isinstance(e, socket.gaierror):
        return 'ENOTFOUND (nama host tidak ditemukan)'
    if isinstance(e, ssl.SSLError):
        return 'TLS error: ' + str(e)
    return (type(e).__name__ + ': ' + str(e)).strip()


class Response:
    def __init__(self, conn, resp, token: CancelToken, read_timeout: float, sock=None):
        self._conn = conn
        self._sock = sock
        self._resp = resp
        self._token = token
        self._read_timeout = read_timeout
        self._text = None
        self.status = resp.status
        self.reason = resp.reason or ''
        self.url = ''

    def idle_limit(self, seconds: float) -> None:
        """From now on, how long the server may stay silent between two pieces."""
        self._read_timeout = seconds
        if self._sock is not None:
            self._sock.settimeout(seconds)

    @property
    def ok(self) -> bool:
        return 200 <= self.status < 300

    def header(self, name: str) -> str:
        return self._resp.getheader(name) or ''

    def _guard(self, fn):
        try:
            return fn()
        except (OSError, http.client.HTTPException) as e:
            if self._token.cancelled:
                raise Cancelled() from None
            if isinstance(e, (socket.timeout, TimeoutError)):
                raise NetError(f'timeout: server tidak mengirim data selama {int(self._read_timeout)} detik') from None
            if isinstance(e, http.client.IncompleteRead):
                raise NetError('network error: koneksi terputus di tengah respons') from None
            raise NetError('network error: ' + describe_os_error(e)) from None

    def read_bytes(self, limit: int | None = None) -> bytes:
        if limit is None:
            data = self._guard(self._resp.read)
        else:
            data = self._guard(lambda: self._resp.read(limit))
        self._token.check()
        return data

    def text(self) -> str:
        if self._text is None:
            self._text = decode_text(self.read_bytes())
        return self._text

    def chunks(self, size: int = 65536):
        while True:
            chunk = self._guard(lambda: self._resp.read1(size))
            self._token.check()
            if not chunk:
                return
            yield chunk

    def close(self):
        self._token._remove(self._conn)
        try:
            self._resp.close()
        except Exception:
            pass
        try:
            self._conn.close()
        except Exception:
            pass

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        self.close()


def request(method: str, url: str, *, headers=None, body: bytes | None = None, token: CancelToken | None = None,
            connect_timeout: float = 30.0, read_timeout: float = 600.0, first_byte_timeout: float | None = None) -> Response:
    """Sends one request and returns the response with its body still unread.

    first_byte_timeout: how long the server may take to start its response (status line + headers)
    after the request is sent; past it NoResponse is raised. read_timeout then applies to the body."""
    token = token or NEVER
    token.check()
    u = urlsplit(url)
    scheme = (u.scheme or '').lower()
    if scheme not in ('http', 'https') or not u.hostname:
        raise NetError(f'Failed to fetch: URL tidak valid ({url})')
    host = u.hostname
    try:
        port = u.port or (443 if scheme == 'https' else 80)
    except ValueError:
        raise NetError(f'Failed to fetch: URL tidak valid ({url})') from None
    target = (u.path or '/') + (('?' + u.query) if u.query else '')
    proxy = _proxy_for(scheme, host)
    if scheme == 'https':
        ctx = _verify_context()
        if proxy:
            conn = _HTTPSConnection(proxy['host'], proxy['port'], timeout=connect_timeout, context=ctx)
            conn.set_tunnel(host, port, headers=proxy['headers'] or None)
        else:
            conn = _HTTPSConnection(host, port, timeout=connect_timeout, context=ctx)
    else:
        if proxy:
            conn = http.client.HTTPConnection(proxy['host'], proxy['port'], timeout=connect_timeout)
            target = url
        else:
            conn = http.client.HTTPConnection(host, port, timeout=connect_timeout)
    conn._pz_socks = []

    def create_connection(address, timeout=socket._GLOBAL_DEFAULT_TIMEOUT, source_address=None, *a, **k):
        return _connect_ipv4_first(address, timeout, source_address, track=conn._pz_socks, token=token)

    conn._create_connection = create_connection
    hdrs = {'User-Agent': USER_AGENT, 'Accept': '*/*'}
    if proxy and scheme == 'http':
        hdrs.update(proxy['headers'])
    for k, v in (headers or {}).items():
        hdrs[k] = v
    token._add(conn)
    fuse = first_byte_timeout if first_byte_timeout and first_byte_timeout < read_timeout else None
    waiting = False
    try:
        conn.connect()
        token.check()
        sock = conn.sock
        if sock is not None:
            sock.settimeout(fuse or read_timeout)
        waiting = True
        conn.request(method, target, body=body, headers=hdrs)
        resp = conn.getresponse()
        waiting = False
        if fuse and sock is not None:
            # getresponse() may already have detached the socket from conn (Connection: close); the
            # response still reads through it.
            sock.settimeout(read_timeout)
    except Cancelled:
        token._remove(conn)
        conn.close()
        raise
    except (OSError, http.client.HTTPException) as e:
        token._remove(conn)
        conn.close()
        if token.cancelled:
            raise Cancelled() from None
        if fuse and waiting and isinstance(e, (socket.timeout, TimeoutError)):
            raise NoResponse(f'timeout: server belum mulai menjawab dalam {int(fuse + 0.5)} detik') from None
        raise NetError(f'Failed to fetch — {describe_os_error(e)} [{scheme}://{host}:{port}]') from None
    token.check()
    r = Response(conn, resp, token, read_timeout, sock)
    r.url = url
    return r
