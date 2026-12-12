"""Shared helpers for the core's unit tests: import path and a scripted model server.

Run all tests:  python -m unittest discover -s core/tests -v
"""
import json
import os
import sys
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

CORE = os.path.abspath(os.path.join(os.path.dirname(__file__), '..'))
if CORE not in sys.path:
    sys.path.insert(0, CORE)


def sse(events, done=True) -> bytes:
    out = ''.join('data: ' + (e if isinstance(e, str) else json.dumps(e)) + '\n\n' for e in events)
    return (out + ('data: [DONE]\n\n' if done else '')).encode('utf-8')


def delta(content=None, reasoning=None, model='m'):
    d = {}
    if content is not None:
        d['content'] = content
    if reasoning is not None:
        d['reasoning_content'] = reasoning
    return {'model': model, 'choices': [{'index': 0, 'delta': d}]}


class MockModels:
    """An OpenAI-compatible + Anthropic server whose behaviour is chosen by the model name."""

    def __init__(self):
        self.requests = []
        self.calls = {}
        self.release = threading.Event()  # lets the 'slow' model finish
        mock = self

        class H(BaseHTTPRequestHandler):
            protocol_version = 'HTTP/1.1'

            def log_message(self, *a):
                pass

            def _send(self, status, body: bytes, ctype='application/json', chunks=None):
                self.send_response(status)
                self.send_header('Content-Type', ctype)
                if chunks is None:
                    self.send_header('Content-Length', str(len(body)))
                    self.end_headers()
                    self.wfile.write(body)
                    return
                self.send_header('Transfer-Encoding', 'chunked')
                self.end_headers()
                for c, pause in chunks:
                    if pause == 'wait':
                        mock.release.wait(20)
                        continue
                    if pause:
                        time.sleep(pause)
                    try:
                        self.wfile.write(f'{len(c):x}\r\n'.encode() + c + b'\r\n')
                        self.wfile.flush()
                    except OSError:
                        return
                try:
                    self.wfile.write(b'0\r\n\r\n')
                except OSError:
                    pass

            def do_POST(self):
                n = int(self.headers.get('Content-Length') or 0)
                body = json.loads(self.rfile.read(n).decode('utf-8'))
                rec = {'path': self.path, 'headers': {k.lower(): v for k, v in self.headers.items()}, 'body': body}
                mock.requests.append(rec)
                if 'origin' in rec['headers']:
                    return self._send(403, b'{"error":"origin not allowed"}')
                if self.path.endswith('/v1/messages'):
                    return self._send(200, json.dumps({'model': body.get('model'), 'content': [{'type': 'text', 'text': 'halo dari claude'}]}).encode())
                model = body.get('model') or ''
                stream = body.get('stream')
                if model == 'json':
                    return self._send(200, json.dumps({'model': 'json-real', 'choices': [{'message': {'role': 'assistant', 'content': 'jawaban json', 'reasoning_content': 'pikir'}}]}).encode())
                if model == 'sse':
                    if not stream:
                        return self._send(200, json.dumps({'choices': [{'message': {'content': 'tanpa stream'}}]}).encode())
                    ev = sse([delta(reasoning='r1 '), delta(reasoning='r2'), delta(content='Ha'), delta(content='lo 🙂'), delta(content=' dunia')])
                    return self._send(200, b'', 'text/event-stream', chunks=[(ev[i:i + 7], 0) for i in range(0, len(ev), 7)])
                if model == 'combo-putar':  # round robin: Cloudflare first, then another member
                    first = sum(1 for r in mock.requests if r['body'].get('model') == model) == 1
                    if first:
                        return self._send(200, sse([{'model': '@cf/meta/llama', 'choices': [{'delta': {'content': 'a=.'}}]}]), 'text/event-stream')
                    return self._send(200, sse([{'model': 'lain', 'choices': [{'delta': {'content': 'a=0.00'}}]}]), 'text/event-stream')
                if model in ('combo-cf', 'combo-angka', 'cf/@cf/meta/llama'):  # what Cloudflare really sends (2026-12-12)
                    if not stream:
                        return self._send(200, json.dumps({'model': '@cf/meta/llama', 'choices': [{'message': {'content': 'buka 127.0.0.1 a=0.00'}}]}).encode())
                    ev = sse([delta(content='buka '), delta(content=127), delta(content='.'), delta(content='.1 a=')])
                    if model == 'combo-cf':
                        ev = sse([{'model': '@cf/meta/llama', 'choices': [{'delta': {'content': 'buka '}}]}, {'model': '@cf/meta/llama', 'choices': [{'delta': {'content': '.1 a='}}]}])
                    return self._send(200, ev, 'text/event-stream')
                if model == 'think':
                    return self._send(200, json.dumps({'choices': [{'message': {'content': '<think>rahasia</think>\n\nJawaban akhir'}}]}).encode())
                if model == 'ssebody':
                    return self._send(200, sse([delta(content='dari '), delta(content='sse'), delta(reasoning='rr')]), 'application/json')
                if model == 'sampling':
                    if 'temperature' in body or 'top_p' in body or 'max_tokens' in body:
                        return self._send(400, b'{"error":{"message":"Unsupported parameter: temperature / max_tokens is not supported, use max_completion_tokens"}}')
                    return self._send(200, json.dumps({'choices': [{'message': {'content': 'mct=' + str(body.get('max_completion_tokens'))}}]}).encode())
                if model == 'noimage':
                    if any(isinstance(m.get('content'), list) for m in body['messages']):
                        return self._send(400, b'{"error":{"message":"image_url is not supported by this model"}}')
                    return self._send(200, json.dumps({'choices': [{'message': {'content': body['messages'][-1]['content']}}]}).encode())
                if model == 'streamerr':
                    return self._send(200, sse([{'error': {'message': 'all providers failed', 'code': 503}}]), 'text/event-stream')
                if model == 'down':
                    return self._send(503, b'upstream down')
                if model == 'missing':
                    return self._send(404, b'model not found')
                if model == 'auth':
                    return self._send(401, b'{"error":"invalid api key"}')
                if model == 'apierr':
                    return self._send(200, b'{"error":{"message":"quota habis","code":429}}')
                if model == 'html':
                    return self._send(200, b'<html>gateway</html>', 'text/html')
                if model == 'slow':
                    ev = sse([delta(content='awal ')], done=False)
                    return self._send(200, b'', 'text/event-stream', chunks=[(ev, 0), (b'', 'wait'), (sse([delta(content='akhir')]), 0)])
                if model == 'agent':
                    last = body['messages'][-1]['content']
                    if isinstance(last, str) and last.startswith('[HASIL ALAT'):
                        reply = 'Selesai. ' + last.split('\n\n')[1].split('\n')[0]
                    else:
                        reply = 'Saya cek dulu.\n<pz_ls path="C:\\data"/>'
                    return self._send(200, json.dumps({'choices': [{'message': {'content': reply}}]}).encode())
                if model == 'cli':
                    last = body['messages'][-1]['content']
                    if isinstance(last, str) and last.startswith('[HASIL ALAT'):
                        reply = 'Selesai: ' + last.split('\n\n')[1].split('\n')[0]
                    else:
                        reply = 'Saya tulis filenya.\n<pz_write path="hasil.txt">\nhalo dari CLI 🙂\n</pz_write>'
                    return self._send(200, json.dumps({'choices': [{'message': {'content': reply}}]}).encode())
                if model == 'echo':
                    return self._send(200, json.dumps({'choices': [{'message': {'content': json.dumps(body)}}]}).encode())
                # A router stuck on one provider: takes the request, sends nothing (not even headers).
                n = mock.calls[model] = mock.calls.get(model, 0) + 1
                if model in ('mute', 'mute-late') and n % 2 == 1 or model == 'deaf' or model == 'mute-twice' and n < 3:
                    mock.release.wait(4)
                    return None
                if model == 'mute-twice':
                    return self._send(200, sse([delta(content='yang ketiga')]), 'text/event-stream')
                if model == 'stalled':  # begins to answer, then nothing more
                    return self._send(200, b'', 'text/event-stream', chunks=[(sse([delta(content='sepa')]), 0), (sse([delta(content='ruh')]), 3)])
                if model == 'mute':
                    return self._send(200, b'', 'text/event-stream', chunks=[(sse([delta(content='dijawab ulang')]), 0)])
                if model == 'mute-late':  # the second attempt is slow too, but it does answer
                    time.sleep(0.8)
                    return self._send(200, b'', 'text/event-stream', chunks=[(sse([delta(content='akhirnya')]), 0)])
                if model == 'latejson':  # a non-streaming answer is only sent once it is complete
                    time.sleep(1.2)
                    return self._send(200, json.dumps({'choices': [{'message': {'content': 'json lambat'}}]}).encode())
                if model == 'headslow':  # headers at once, first data later
                    return self._send(200, b'', 'text/event-stream', chunks=[(sse([delta(content='data lambat')]), 1.2)])
                return self._send(404, b'unknown mock model')

        class Server(ThreadingHTTPServer):
            def handle_error(self, request, client_address):
                pass  # a client that hangs up (cancel test) is expected

        self.server = Server(('127.0.0.1', 0), H)
        self.server.daemon_threads = True
        self.port = self.server.server_address[1]
        self.url = f'http://127.0.0.1:{self.port}/v1/chat/completions'
        self.thread = threading.Thread(target=self.server.serve_forever, daemon=True)
        self.thread.start()

    def close(self):
        self.release.set()
        self.server.shutdown()
        self.server.server_close()
