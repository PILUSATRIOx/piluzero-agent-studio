"""`piluzero_core serve --stdio`: the headless core behind the desktop app.

Methods (host -> core):
    core.hello                 version / runtime info
    llm.chat     {callId, conn, messages, model?, minTokens?, stream?}
                 -> {content, reasoning, usedModel}; notifications llm.delta, llm.fallback,
                 llm.noresponse {model, seconds} (sent again: the server did not start answering)
    agent.run    {callId, conn, messages, agent:{enabled, permissions, mode, info, memoryText, retryWaitMs}}
                 -> {content, reasoning, usedModel, steps}; notifications agent.delta, agent.cards,
                 llm.fallback, llm.noresponse; requests tool.exec {callId, call} -> {model, card} | {error}
    cancel       {callId}      (request or notification) — the Stop button
    core.shutdown

The core never writes anything but protocol lines to stdout, and never logs messages or API keys.
"""
from __future__ import annotations

import os
import platform
import sys
import threading
import traceback

from . import PROTOCOL_VERSION, __version__
from .agent import Agent, run_parallel
from .emitter import Emitter
from .llm import LLMError, chat
from .net import Cancelled, CancelToken, NetError
from .rpc import Peer, RpcError

ABORT = {'name': 'AbortError'}


def runtime_info() -> dict:
    exe = sys.executable or ''
    base = os.path.dirname(exe)
    bundled = any(f.endswith('._pth') for f in os.listdir(base)) if base and os.path.isdir(base) else False
    return {'name': 'piluzero-core', 'version': __version__, 'protocol': PROTOCOL_VERSION,
            'python': platform.python_version(), 'implementation': platform.python_implementation(),
            'executable': exe, 'bundled': bundled, 'pid': os.getpid(), 'platform': sys.platform}


class CoreServer:
    def __init__(self, rfile, wfile, log=None):
        self.log = log or (lambda m: (sys.stderr.write(m + '\n'), sys.stderr.flush()))
        self.peer = Peer(rfile, wfile, on_request=self.on_request, on_notify=self.on_notify, log=self.log)
        self._tokens = {}
        self._lock = threading.Lock()

    # ------------------------------------------------------------------ plumbing
    def _token(self, cid) -> CancelToken:
        t = CancelToken()
        with self._lock:
            if cid:
                self._tokens[cid] = t
        return t

    def _release(self, cid):
        with self._lock:
            self._tokens.pop(cid, None)

    def cancel(self, cid) -> bool:
        with self._lock:
            t = self._tokens.get(cid)
        if t:
            t.cancel()
        return bool(t)

    def cancel_all(self):
        with self._lock:
            tokens = list(self._tokens.values())
        for t in tokens:
            t.cancel()

    @staticmethod
    def _rpc_error(e: BaseException) -> RpcError:
        if isinstance(e, Cancelled):
            return RpcError(-32001, 'Dibatalkan pengguna.', ABORT)
        if isinstance(e, LLMError):
            return RpcError(-32000, str(e), {'status': e.status} if e.status is not None else None)
        if isinstance(e, NetError):
            return RpcError(-32000, str(e))
        return RpcError(-32603, f'Core Python error: {type(e).__name__}: {e}')

    # ------------------------------------------------------------------ dispatch
    def on_notify(self, method, params):
        if method == 'cancel':
            self.cancel(params.get('callId'))
        elif method == 'core.shutdown':
            self.shutdown()

    def on_request(self, method, params):
        if method == 'core.hello':
            return runtime_info()
        if method == 'core.ping':
            return {'pong': True}
        if method == 'cancel':
            return {'cancelled': self.cancel(params.get('callId'))}
        if method == 'core.shutdown':
            threading.Timer(0.2, self.shutdown).start()
            return {'ok': True}
        if method == 'llm.chat':
            return self.llm_chat(params)
        if method == 'agent.run':
            return self.agent_run(params)
        raise RpcError(-32601, f'Metode tidak dikenal: {method}')

    def shutdown(self):
        self.cancel_all()
        try:
            sys.stderr.flush()
        finally:
            os._exit(0)

    # ------------------------------------------------------------------ llm.chat
    def llm_chat(self, p):
        cid = p.get('callId')
        conn = p.get('conn') or {}
        token = self._token(cid)
        em = Emitter(lambda d: self.peer.notify('llm.delta', dict(d, callId=cid)))
        try:
            on_delta = (lambda d: em.partial(lambda d=d: {'content': d.get('content') or '', 'reasoning': d.get('reasoning') or '', 'usedModel': d.get('usedModel')})) if p.get('wantDeltas', True) else None
            stream = p.get('stream')
            out = chat(conn, p.get('messages') or [], on_delta, model=p.get('model') or None, min_tokens=p.get('minTokens') or 0,
                       stream=None if stream is None else bool(stream), token=token,
                       on_fallback=lambda m: self.peer.notify('llm.fallback', {'callId': cid, 'model': m}),
                       on_no_response=lambda m, sec: self.peer.notify('llm.noresponse', {'callId': cid, 'model': m, 'seconds': sec}))
            em.close(flush=True)
            return out
        except BaseException as e:
            em.close()
            if token.cancelled and not isinstance(e, Cancelled):
                raise self._rpc_error(Cancelled()) from None
            raise self._rpc_error(e) from None
        finally:
            self._release(cid)

    # ------------------------------------------------------------------ agent.run
    def _host_exec(self, cid, call):
        try:
            r = self.peer.request('tool.exec', {'callId': cid, 'call': call})
            return r if isinstance(r, dict) else {'error': 'Jawaban alat tidak valid.'}
        except RpcError as e:
            return {'error': e.message}

    def agent_run(self, p):
        cid = p.get('callId')
        conn = p.get('conn') or {}
        a = p.get('agent') or {}
        token = self._token(cid)
        em = Emitter(lambda d: self.peer.notify('agent.delta', dict(d, callId=cid)))
        fallback = lambda m: self.peer.notify('llm.fallback', {'callId': cid, 'model': m})
        no_response = lambda m, sec: self.peer.notify('llm.noresponse', {'callId': cid, 'model': m, 'seconds': sec})
        agent = Agent(
            llm=lambda msgs, on_partial, min_tokens: chat(conn, msgs, on_partial, min_tokens=min_tokens, token=token, on_fallback=fallback,
                                                         on_no_response=no_response),
            execute=lambda calls, parallel: run_parallel(lambda c: self._host_exec(cid, c), calls, parallel),
            on_delta=lambda content, reasoning: em.now({'content': content, 'reasoning': reasoning}),
            on_partial=lambda make: em.partial(lambda: dict(zip(('content', 'reasoning'), make()))),
            on_cards=lambda cards: self.peer.notify('agent.cards', {'callId': cid, 'cards': cards}),
            token=token, perms=a.get('permissions'), mode=a.get('mode') or 'auto', info=a.get('info'),
            memory_text=a.get('memoryText') or '', enabled=a.get('enabled', True) is not False,
            retry_wait_ms=a.get('retryWaitMs'), surface=a.get('surface') or 'desktop')
        try:
            out = agent.run(p.get('messages') or [])
            em.close()
            return out
        except BaseException as e:
            em.close()
            raise self._rpc_error(e) from None
        finally:
            self._release(cid)


def serve_stdio():
    proto_in = sys.stdin.buffer
    proto_out = sys.stdout.buffer
    # Anything printed by mistake must never corrupt the protocol stream.
    sys.stdout = sys.stderr
    server = CoreServer(proto_in, proto_out)
    server.peer.notify('core.ready', runtime_info())
    try:
        server.peer.serve()
    except KeyboardInterrupt:
        pass
    except Exception:
        sys.stderr.write('[core] berhenti karena error:\n' + traceback.format_exc())
    finally:
        # The host closed the pipe (app quit / reload): stop running agents, let answers flush.
        server.cancel_all()
        server.peer.wait_idle(5.0)
    return 0
