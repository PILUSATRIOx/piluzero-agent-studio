"""End to end: the real `piluzero serve --stdio` process, spoken to exactly like the desktop host does."""
import json
import os
import queue
import shutil
import subprocess
import sys
import tempfile
import threading
import time
import unittest

import _util

LAUNCHER = os.path.join(_util.CORE, 'piluzero.py')


class Core:
    def __init__(self, env):
        self.p = subprocess.Popen([sys.executable, '-E', '-s', '-B', '-u', LAUNCHER, 'serve', '--stdio'], stdin=subprocess.PIPE,
                                  stdout=subprocess.PIPE, stderr=subprocess.PIPE, env=env, creationflags=0x08000000 if os.name == 'nt' else 0)
        self.q = queue.Queue()
        self.bad_lines = []
        self.stderr = []
        threading.Thread(target=self._read, daemon=True).start()
        threading.Thread(target=lambda: self.stderr.extend(self.p.stderr), daemon=True).start()
        self.seq = 0

    def _read(self):
        for raw in self.p.stdout:
            try:
                self.q.put(json.loads(raw.decode('ascii')))  # the protocol is pure ASCII JSON
            except (UnicodeDecodeError, ValueError):
                self.bad_lines.append(raw)
        self.q.put(None)

    def send(self, obj):
        self.p.stdin.write((json.dumps(obj) + '\n').encode('utf-8'))
        self.p.stdin.flush()

    def call(self, method, params=None):
        self.seq += 1
        rid = f'h-{self.seq}'
        self.send({'jsonrpc': '2.0', 'id': rid, 'method': method, 'params': params or {}})
        return rid

    def next(self, timeout=15):
        return self.q.get(timeout=timeout)

    def until(self, pred, timeout=15, on_msg=None):
        end = time.monotonic() + timeout
        seen = []
        while True:
            msg = self.q.get(timeout=max(0.01, end - time.monotonic()))
            if msg is None:
                raise AssertionError('core exited; stderr: ' + b''.join(self.stderr).decode('utf-8', 'replace'))
            seen.append(msg)
            if on_msg:
                on_msg(msg)
            if pred(msg):
                return msg, seen


class ServerTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.mock = _util.MockModels()
        cls.tmp = tempfile.mkdtemp(prefix='pz-core-')
        env = dict(os.environ, APPDATA=cls.tmp)
        env.pop('PILUZERO_API_KEY', None)
        cls.core = Core(env)
        cls.ready = cls.core.next()

    @classmethod
    def tearDownClass(cls):
        try:
            cls.core.p.stdin.close()
            cls.core.p.wait(10)
            time.sleep(0.1)  # let the reader threads see EOF
            cls.core.p.stdout.close()
            cls.core.p.stderr.close()
        finally:
            cls.mock.close()
            shutil.rmtree(cls.tmp, ignore_errors=True)

    def conn(self, model, **kw):
        c = {'url': self.mock.url, 'protocol': 'openai', 'apiKey': '', 'model': model, 'fallbackChain': '', 'temperature': 0.7, 'topP': 0.9,
             'maxTokens': 4096, 'streaming': True}
        c.update(kw)
        return c

    def test_0_ready_and_hello(self):
        self.assertEqual(self.ready['method'], 'core.ready')
        self.assertEqual(self.ready['params']['name'], 'piluzero-core')
        self.assertEqual(self.ready['params']['protocol'], 1)
        rid = self.core.call('core.hello')
        msg, _ = self.core.until(lambda m: m.get('id') == rid)
        self.assertEqual(msg['result']['version'], self.ready['params']['version'])
        rid = self.core.call('tidak.ada')
        msg, _ = self.core.until(lambda m: m.get('id') == rid)
        self.assertEqual(msg['error']['code'], -32601)

    def test_llm_chat_stream(self):
        rid = self.core.call('llm.chat', {'callId': 'c1', 'conn': self.conn('sse'), 'messages': [{'role': 'user', 'content': 'hai 🙂'}]})
        msg, seen = self.core.until(lambda m: m.get('id') == rid)
        self.assertEqual(msg['result']['content'], 'Halo 🙂 dunia')
        self.assertEqual(msg['result']['reasoning'], 'r1 r2')
        deltas = [m for m in seen if m.get('method') == 'llm.delta']
        self.assertTrue(deltas)
        self.assertTrue(all(d['params']['callId'] == 'c1' for d in deltas))
        self.assertEqual(deltas[-1]['params']['content'], 'Halo 🙂 dunia')  # flushed before the result

    def test_llm_chat_fallback_and_errors(self):
        rid = self.core.call('llm.chat', {'callId': 'c2', 'conn': self.conn('down', fallbackChain='json'), 'messages': [{'role': 'user', 'content': 'x'}], 'stream': False})
        msg, seen = self.core.until(lambda m: m.get('id') == rid)
        self.assertEqual(msg['result']['usedModel'], 'json-real')
        self.assertEqual([m['params']['model'] for m in seen if m.get('method') == 'llm.fallback'], ['json'])
        rid = self.core.call('llm.chat', {'callId': 'c3', 'conn': self.conn('auth'), 'messages': [{'role': 'user', 'content': 'x'}]})
        msg, _ = self.core.until(lambda m: m.get('id') == rid)
        self.assertEqual(msg['error']['code'], -32000)
        self.assertEqual(msg['error']['data'], {'status': 401})

    def test_llm_chat_cancel(self):
        self.mock.release.clear()
        rid = self.core.call('llm.chat', {'callId': 'c4', 'conn': self.conn('slow'), 'messages': [{'role': 'user', 'content': 'x'}]})
        self.core.until(lambda m: m.get('method') == 'llm.delta' and m['params']['callId'] == 'c4')
        t0 = time.monotonic()
        self.core.send({'jsonrpc': '2.0', 'method': 'cancel', 'params': {'callId': 'c4'}})
        msg, _ = self.core.until(lambda m: m.get('id') == rid, timeout=5)
        self.assertLess(time.monotonic() - t0, 2)
        self.assertEqual(msg['error']['code'], -32001)
        self.assertEqual(msg['error']['data'], {'name': 'AbortError'})
        self.mock.release.set()

    def test_agent_run_with_host_tools(self):
        tool_calls = []

        def answer(m):
            if m.get('method') == 'tool.exec':
                tool_calls.append(m['params'])
                self.core.send({'jsonrpc': '2.0', 'id': m['id'], 'result': {
                    'model': 'pz_ls C:\\data -> 2 item\n      a.txt\n      b.txt', 'card': {'tool': 'pc_ls', 'input': {'path': 'C:\\data'}, 'output': {'ok': True}}}})

        rid = self.core.call('agent.run', {'callId': 'a1', 'conn': self.conn('agent'), 'messages': [{'role': 'system', 'content': 'Persona.'}, {'role': 'user', 'content': 'isi C:\\data?'}],
                                           'agent': {'enabled': True, 'permissions': {'fileSystem': True, 'externalBrowser': True, 'deviceControl': True}, 'mode': 'auto',
                                                     'info': {'platform': 'win32', 'user': 'nama', 'paths': {}, 'drives': ['C:\\']}, 'memoryText': '', 'retryWaitMs': 50}})
        msg, seen = self.core.until(lambda m: m.get('id') == rid, on_msg=answer)
        self.assertEqual(msg['result']['content'], 'Selesai. pz_ls C:\\data -> 2 item')
        self.assertEqual(msg['result']['steps'], 1)
        self.assertEqual(tool_calls, [{'callId': 'a1', 'call': {'kind': 'ls', 'attrs': {'path': 'C:\\data'}, 'body': ''}}])
        cards = [m['params']['cards'] for m in seen if m.get('method') == 'agent.cards']
        self.assertEqual(cards, [[{'tool': 'pc_ls', 'input': {'path': 'C:\\data'}, 'output': {'ok': True}}]])
        self.assertTrue(any(m.get('method') == 'agent.delta' and m['params']['content'].startswith('Langkah 1 · ') for m in seen))
        sys_prompt = [r for r in self.mock.requests if r['body'].get('model') == 'agent'][0]['body']['messages'][0]['content']
        self.assertIn('(user: nama)', sys_prompt)
        # files the agent writes go through pz_write/pz_edit (seen in v1.1.3: a file made with a PowerShell command
        # had no checkpoint, so "piluzero undo" could not remove it)
        self.assertIn('selalu lewat pz_write/pz_edit, bukan lewat perintah (>, Out-File, Set-Content, echo)', sys_prompt)
        self.assertEqual([r['body']['max_tokens'] for r in self.mock.requests if r['body'].get('model') == 'agent'], [8192, 8192])

    def test_agent_tool_error_from_host(self):
        def answer(m):
            if m.get('method') == 'tool.exec':
                self.core.send({'jsonrpc': '2.0', 'id': m['id'], 'error': {'code': -32000, 'message': 'jendela dimuat ulang'}})

        rid = self.core.call('agent.run', {'callId': 'a2', 'conn': self.conn('agent'), 'messages': [{'role': 'user', 'content': 'isi C:\\data?'}], 'agent': {'retryWaitMs': 50}})
        msg, _ = self.core.until(lambda m: m.get('id') == rid, on_msg=answer)
        self.assertEqual(msg['result']['content'], 'Selesai. pz_ls C:\\data -> ERROR: jendela dimuat ulang')

    def test_z_clean_stdout_and_exit_on_close(self):
        self.assertEqual(self.core.bad_lines, [])
        self.core.p.stdin.close()
        self.assertEqual(self.core.p.wait(8), 0)
        err = b''.join(self.core.stderr).decode('utf-8', 'replace')
        self.assertNotIn('Traceback', err)


if __name__ == '__main__':
    unittest.main()
