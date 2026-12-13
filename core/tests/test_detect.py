"""Finding model servers: what is slow, stuck, broken or not there must be told apart (the same rules as src/ai-detect.js)."""
import argparse
import contextlib
import io
import json
import os
import socket
import tempfile
import threading
import time
import unittest
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from unittest import mock

import _util  # noqa: F401  (import path)
from piluzero_core import cli, cliui, config, detect


class Server:
    """A real HTTP server; list_s = seconds before the model list, or None = never. check_s = the same for the key check."""

    def __init__(self, list_s=0.0, status=200, body=None, key='', check_s=0.0):
        self.lists = 0
        self.stop = threading.Event()
        me = self

        class H(BaseHTTPRequestHandler):
            def log_message(self, *a):
                pass

            def answer(self, code, text):
                with contextlib.suppress(OSError):
                    self.send_response(code)
                    self.send_header('Content-Length', str(len(text)))
                    self.end_headers()
                    self.wfile.write(text.encode())

            def do_GET(self):
                me.lists += 1
                me.stop.wait(60 if list_s is None else list_s)
                self.answer(status, body if body is not None else json.dumps({'data': [{'id': 'model-uji'}]}))

            def do_POST(self):
                self.rfile.read(int(self.headers.get('Content-Length') or 0))
                sent = self.headers.get('Authorization') or ''
                if sent:
                    me.stop.wait(60 if check_s is None else check_s)
                self.answer(401 if key and sent != 'Bearer ' + key else 404, '{"error":{"message":"x"}}')

        self.srv = ThreadingHTTPServer(('127.0.0.1', 0), H)
        self.srv.daemon_threads = True
        threading.Thread(target=self.srv.serve_forever, daemon=True).start()
        self.port = self.srv.server_address[1]

    def close(self):
        self.stop.set()
        self.srv.shutdown()
        self.srv.server_close()


def free_port():
    with socket.socket() as s:
        s.bind(('127.0.0.1', 0))
        return s.getsockname()[1]


def target(port, tid='9router', name='9Router', timeout=0.6):
    return {'id': tid, 'name': name, 'base': f'http://127.0.0.1:{port}/v1', 'list': '/models', 'kind': 'openai', 'timeout': timeout}


class DetectTest(unittest.TestCase):
    def server(self, **k):
        s = Server(**k)
        self.addCleanup(s.close)
        return s

    def test_slow_server_is_waited_for(self):
        s = self.server(list_s=1.5)
        told = []
        r = detect.detect(targets=[target(s.port), target(free_port(), 'ollama', 'Ollama', 2.5)], on_wait=lambda n, sec: told.append((n, sec)), patience=6)
        self.assertEqual([x['state'] for x in r], ['ok', 'off'], r)
        self.assertEqual(r[0]['total'], 1)
        self.assertEqual(told, [(['9Router'], 6)])

    def test_silent_server_is_busy_not_off(self):
        s = self.server(list_s=None)
        t0 = time.monotonic()
        r = detect.detect(targets=[target(s.port)], patience=2)[0]
        self.assertEqual((r['ok'], r['state'], r['error']), (False, 'busy', 'belum menjawab dalam 2 detik'))
        self.assertLess(time.monotonic() - t0, 6)

    def test_refused_port_is_off(self):
        r = detect.detect(targets=[target(free_port(), timeout=2.5)])[0]
        self.assertEqual((r['state'], r['error']), ('off', 'tidak berjalan (koneksi ditolak)'))

    def test_errors_and_other_programs(self):
        for kw, words in (({'status': 500}, 'HTTP 500'), ({'body': '<!doctype html>'}, 'program lain'), ({'body': '[]'}, 'program lain'),
                          ({'status': 401}, 'meminta API key')):
            r = detect.detect(targets=[target(self.server(**kw).port, timeout=3)])[0]
            self.assertEqual((r['ok'], r['state']), (False, 'http'), r)
            self.assertIn(words, r['error'])

    def test_a_silent_port_does_not_delay_a_working_server(self):
        good, deaf = self.server(), self.server(list_s=None)
        r = detect.detect(targets=[target(good.port, timeout=3), target(deaf.port, 'lmstudio', 'LM Studio')], on_wait=lambda *a: self.fail('waited'), patience=30)
        self.assertEqual([x['state'] for x in r], ['ok', 'busy'])
        self.assertEqual(deaf.lists, 1)

    def test_unanswered_key_check_is_not_a_rejection(self):
        s = self.server(key='benar', check_s=None)
        with mock.patch.object(detect, 'key_check', lambda base, key='', timeout=0, real=detect.key_check: real(base, key, 1.0)):
            r = detect.detect({'9router': 'benar'}, [target(s.port, timeout=3)])[0]
        self.assertEqual((r['ok'], r['needsKey'], r['keyAccepted']), (True, True, None))
        s2 = self.server(key='benar')
        self.assertIs(detect.detect({'9router': 'salah'}, [target(s2.port, timeout=3)])[0]['keyAccepted'], False)
        self.assertIs(detect.detect({'9router': 'benar'}, [target(s2.port, timeout=3)])[0]['keyAccepted'], True)

    def doctor(self, targets, lang='id', patience=2.0):
        o, e = io.StringIO(), io.StringIO()
        with tempfile.TemporaryDirectory(prefix='pz-detect-') as tmp, \
                mock.patch.dict(os.environ, {'APPDATA': tmp, 'PILUZERO_LANG': lang, 'PILUZERO_API_KEY': ''}), \
                mock.patch.object(detect, 'DEFAULT_TARGETS', targets), mock.patch.object(detect, 'PATIENCE_S', patience), \
                contextlib.redirect_stdout(o), contextlib.redirect_stderr(e):
            cliui.set_lang(lang)
            try:
                code = cli.cmd_doctor(argparse.Namespace(json=False, ping=False), config.load())
            finally:
                cliui.set_lang('id')
        self.assertEqual(code, 0)
        return o.getvalue(), e.getvalue()

    def test_doctor_says_slow_and_waits(self):
        text, notice = self.doctor([target(self.server(list_s=None).port), target(free_port(), 'ollama', 'Ollama', 2.5)])
        row = next(x for x in text.splitlines() if '9Router' in x)
        self.assertIn('lambat', row)
        self.assertIn('port terbuka, belum menjawab dalam 2 detik', row)
        self.assertNotIn('tidak aktif', row)
        self.assertIn('tidak aktif', next(x for x in text.splitlines() if 'Ollama' in x))
        self.assertIn('masih ditunggu paling lama 2 detik', notice)

    def test_doctor_in_english(self):
        text, notice = self.doctor([target(self.server(list_s=None).port), target(self.server(status=500).port, 'lmstudio', 'LM Studio', 3)], lang='en')
        self.assertIn('port open, no answer within 2 s', text)
        self.assertIn('answered HTTP 500 instead of a model list', text)
        self.assertIn('still waiting', notice)
        self.assertNotRegex(text, 'belum|menjawab|bukan')


if __name__ == '__main__':
    unittest.main()
