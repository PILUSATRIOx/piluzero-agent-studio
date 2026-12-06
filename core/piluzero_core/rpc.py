"""JSON-RPC 2.0 over a byte stream, one JSON object per line (NDJSON), in both directions.

The desktop host sends requests (llm.chat, agent.run, ...) and the core answers them; while an agent
runs, the core itself sends requests to the host (tool.exec) and notifications (progress, cards).
Requests are handled on their own threads so several calls can run at once; writes are serialised.
"""
from __future__ import annotations

import json
import sys
import threading
import traceback


class RpcError(Exception):
    def __init__(self, code: int, message: str, data=None):
        super().__init__(message)
        self.code = code
        self.message = message
        self.data = data


class Peer:
    def __init__(self, rfile, wfile, *, on_request, on_notify=None, log=None):
        self._r = rfile
        self._w = wfile
        self._wlock = threading.Lock()
        self._plock = threading.Lock()
        self._pending = {}
        self._workers = []
        self.eof = False
        self._seq = 0
        self._on_request = on_request
        self._on_notify = on_notify or (lambda method, params: None)
        self._log = log or (lambda msg: sys.stderr.write(msg + '\n'))
        self.closed = threading.Event()

    # ------------------------------------------------------------------ output
    def send(self, obj: dict):
        # ASCII-only JSON: no encoding trouble on any pipe; lone surrogates survive as \\uXXXX escapes.
        line = json.dumps(obj, ensure_ascii=True, separators=(',', ':')) + '\n'
        with self._wlock:
            if self.closed.is_set():
                return
            try:
                self._w.write(line.encode('ascii'))
                self._w.flush()
            except (OSError, ValueError):
                self.closed.set()

    def notify(self, method: str, params=None):
        self.send({'jsonrpc': '2.0', 'method': method, 'params': params or {}})

    def request(self, method: str, params=None, timeout: float | None = None):
        with self._plock:
            self._seq += 1
            rid = f'core-{self._seq}'
            slot = {'ev': threading.Event(), 'result': None, 'error': None}
            self._pending[rid] = slot
        self.send({'jsonrpc': '2.0', 'id': rid, 'method': method, 'params': params or {}})
        if not slot['ev'].wait(timeout):
            with self._plock:
                self._pending.pop(rid, None)
            raise RpcError(-32002, f'{method}: host tidak menjawab dalam {timeout} detik')
        if slot['error'] is not None:
            e = slot['error']
            raise RpcError(int(e.get('code', -32000)) if isinstance(e, dict) else -32000,
                           str(e.get('message', 'error')) if isinstance(e, dict) else str(e),
                           e.get('data') if isinstance(e, dict) else None)
        return slot['result']

    # ------------------------------------------------------------------ input
    def _respond(self, rid, result=None, error: RpcError | None = None):
        if error is not None:
            err = {'code': error.code, 'message': error.message}
            if error.data is not None:
                err['data'] = error.data
            self.send({'jsonrpc': '2.0', 'id': rid, 'error': err})
        else:
            self.send({'jsonrpc': '2.0', 'id': rid, 'result': result})

    def _handle(self, msg):
        rid = msg.get('id')
        try:
            result = self._on_request(msg.get('method'), msg.get('params') or {})
            self._respond(rid, result)
        except RpcError as e:
            self._respond(rid, error=e)
        except Exception as e:  # never let one bad call take the core down
            self._log('[core] error di ' + str(msg.get('method')) + ':\n' + traceback.format_exc())
            self._respond(rid, error=RpcError(-32603, f'Core Python error: {type(e).__name__}: {e}'))

    def serve(self):
        """Reads until the host closes the stream."""
        try:
            while True:
                raw = self._r.readline()
                if not raw:
                    break
                raw = raw.strip()
                if not raw:
                    continue
                try:
                    msg = json.loads(raw.decode('utf-8', 'surrogatepass'))
                except ValueError:
                    self._log('[core] baris JSON tidak valid diabaikan')
                    continue
                if not isinstance(msg, dict):
                    continue
                if 'method' in msg:
                    if 'id' in msg and msg['id'] is not None:
                        t = threading.Thread(target=self._handle, args=(msg,), daemon=True)
                        with self._plock:
                            self._workers = [w for w in self._workers if w.is_alive()] + [t]
                        t.start()
                    else:
                        try:
                            self._on_notify(msg['method'], msg.get('params') or {})
                        except Exception:
                            self._log('[core] notifikasi gagal:\n' + traceback.format_exc())
                elif 'id' in msg:
                    with self._plock:
                        slot = self._pending.pop(msg['id'], None)
                    if slot:
                        slot['result'] = msg.get('result')
                        slot['error'] = msg.get('error')
                        slot['ev'].set()
        finally:
            with self._plock:
                pending, self._pending = self._pending, {}
            for slot in pending.values():
                slot['error'] = {'code': -32003, 'message': 'Host PILUSZERO ditutup.'}
                slot['ev'].set()
            self.eof = True

    def wait_idle(self, timeout: float):
        """After the input closed: lets calls that are still running write their answers."""
        import time
        end = time.monotonic() + timeout
        with self._plock:
            workers = list(self._workers)
        for w in workers:
            w.join(max(0.0, end - time.monotonic()))
        self.closed.set()
