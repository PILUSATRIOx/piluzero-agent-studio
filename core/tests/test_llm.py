import json
import socket
import threading
import time
import unittest

import _util
from piluzero_core.llm import IMAGE_NOTE, LLMError, chat, normalize_chat_url
from piluzero_core.net import Cancelled, CancelToken


class LLMTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.mock = _util.MockModels()

    @classmethod
    def tearDownClass(cls):
        cls.mock.close()

    def setUp(self):
        self.mock.requests.clear()

    def conn(self, model, **kw):
        c = {'url': self.mock.url, 'protocol': 'openai', 'apiKey': ' kunci ', 'model': model, 'fallbackChain': '',
             'temperature': 0.7, 'topP': 0.9, 'maxTokens': 4096, 'streaming': True}
        c.update(kw)
        return c

    def test_stream_with_reasoning_and_unicode(self):
        seen = []
        out = chat(self.conn('sse'), [{'role': 'user', 'content': 'hai'}], lambda d: seen.append(dict(d)))
        self.assertEqual(out['content'], 'Halo 🙂 dunia')
        self.assertEqual(out['reasoning'], 'r1 r2')
        self.assertEqual(out['usedModel'], 'sse')
        self.assertTrue(len(seen) >= 3)
        self.assertEqual(seen[-1]['content'], 'Halo 🙂 dunia')
        req = self.mock.requests[0]
        self.assertEqual(req['headers']['authorization'], 'Bearer kunci')
        self.assertNotIn('origin', req['headers'])
        self.assertTrue(req['headers']['user-agent'].startswith('PILUZERO-Core/'))
        self.assertIs(req['body']['stream'], True)
        self.assertEqual(req['body']['temperature'], 0.7)
        self.assertEqual(req['body']['top_p'], 0.9)
        self.assertEqual(req['body']['max_tokens'], 4096)

    def test_cloudflare_stream_loses_digits_so_it_is_not_used(self):
        for model, flags in (('combo-cf', [True, True, False]), ('combo-angka', [True, True, False]), ('cf/@cf/meta/llama', [False])):
            self.mock.requests.clear()
            seen = []
            out = chat(self.conn(model), [{'role': 'user', 'content': 'x'}], lambda d: seen.append(d['content']))
            self.assertEqual(out['content'], 'buka 127.0.0.1 a=0.00', model)
            self.assertEqual(seen[-1], 'buka 127.0.0.1 a=0.00')
            self.assertEqual([r['body']['stream'] for r in self.mock.requests], flags, model)

    def test_a_combo_that_rotates_past_cloudflare_keeps_streaming(self):
        # Not streamed, the next member (a slow one) was waited for without any limit.
        seen = []
        out = chat(self.conn('combo-putar'), [{'role': 'user', 'content': 'x'}], lambda d: seen.append(d['content']))
        self.assertEqual(out['content'], 'a=0.00')
        self.assertEqual([r['body']['stream'] for r in self.mock.requests], [True, True])
        self.assertNotIn('a=.', seen)

    def test_no_stream_without_listener(self):
        out = chat(self.conn('sse'), [{'role': 'user', 'content': 'hai'}])
        self.assertEqual(out['content'], 'tanpa stream')
        self.assertIs(self.mock.requests[0]['body']['stream'], False)

    def test_explicit_stream_flag(self):
        out = chat(self.conn('sse', streaming=False), [{'role': 'user', 'content': 'x'}], lambda d: None, stream=True)
        self.assertEqual(out['content'], 'Halo 🙂 dunia')

    def test_json_reasoning_and_used_model(self):
        out = chat(self.conn('json'), [{'role': 'user', 'content': 'x'}], stream=False)
        self.assertEqual(out, {'content': 'jawaban json', 'reasoning': 'pikir', 'usedModel': 'json-real'})

    def test_think_blocks(self):
        out = chat(self.conn('think'), [{'role': 'user', 'content': 'x'}])
        self.assertEqual(out['content'], 'Jawaban akhir')
        self.assertEqual(out['reasoning'], 'rahasia')

    def test_sse_body_labelled_json(self):
        out = chat(self.conn('ssebody'), [{'role': 'user', 'content': 'x'}], stream=False)
        self.assertEqual(out['content'], 'dari sse')
        self.assertEqual(out['reasoning'], 'rr')

    def test_reasoning_model_rejects_sampling(self):
        out = chat(self.conn('sampling'), [{'role': 'user', 'content': 'x'}], min_tokens=8192)
        self.assertEqual(out['content'], 'mct=8192')
        self.assertEqual(len(self.mock.requests), 2)
        retry = self.mock.requests[1]['body']
        self.assertNotIn('temperature', retry)
        self.assertNotIn('top_p', retry)
        self.assertNotIn('max_tokens', retry)

    def test_model_without_vision(self):
        msgs = [{'role': 'user', 'content': [{'type': 'text', 'text': 'lihat'}, {'type': 'image_url', 'image_url': {'url': 'data:image/png;base64,AA'}}]}]
        out = chat(self.conn('noimage'), msgs)
        self.assertEqual(out['content'], 'lihat\n' + IMAGE_NOTE)

    def test_stream_error_from_combo(self):
        with self.assertRaises(LLMError) as cm:
            chat(self.conn('streamerr'), [{'role': 'user', 'content': 'x'}], lambda d: None)
        self.assertEqual(str(cm.exception), 'Stream error: all providers failed')
        self.assertEqual(cm.exception.status, 503)

    def test_fallback_chain(self):
        used = []
        out = chat(self.conn('down', fallbackChain='missing, down , json'), [{'role': 'user', 'content': 'x'}], on_fallback=used.append, stream=False)
        self.assertEqual(out['usedModel'], 'json-real')
        self.assertEqual(used, ['missing', 'json'])
        self.assertEqual([r['body']['model'] for r in self.mock.requests], ['down', 'missing', 'json'])

    def test_fallback_list_form(self):
        out = chat(self.conn('down', fallbackChain=['json']), [{'role': 'user', 'content': 'x'}], stream=False)
        self.assertEqual(out['content'], 'jawaban json')

    def test_auth_error_is_not_a_fallback(self):
        with self.assertRaises(LLMError) as cm:
            chat(self.conn('auth', fallbackChain='json'), [{'role': 'user', 'content': 'x'}])
        self.assertEqual(cm.exception.status, 401)
        self.assertTrue(str(cm.exception).startswith('HTTP 401: '))
        self.assertEqual(len(self.mock.requests), 1)

    def test_api_error_body(self):
        with self.assertRaises(LLMError) as cm:
            chat(self.conn('apierr'), [{'role': 'user', 'content': 'x'}], stream=False)
        self.assertEqual(str(cm.exception), 'API error: quota habis')
        self.assertEqual(cm.exception.status, 429)

    def test_invalid_body(self):
        with self.assertRaises(LLMError) as cm:
            chat(self.conn('html'), [{'role': 'user', 'content': 'x'}], stream=False)
        self.assertEqual(str(cm.exception), 'Respons server tidak valid: <html>gateway</html>')

    def test_anthropic(self):
        url = self.mock.url.replace('/chat/completions', '/messages')
        out = chat(self.conn('claude-x', url=url, protocol='anthropic'),
                   [{'role': 'system', 'content': 'A'}, {'role': 'system', 'content': 'B'}, {'role': 'user', 'content': 'hai'}])
        self.assertEqual(out['content'], 'halo dari claude')
        req = self.mock.requests[0]
        self.assertEqual(req['headers']['x-api-key'], 'kunci')
        self.assertEqual(req['body']['system'], 'A\n\nB')
        self.assertEqual(req['body']['messages'], [{'role': 'user', 'content': 'hai'}])
        self.assertEqual(req['body']['max_tokens'], 4096)
        self.assertNotIn('top_p', req['body'])

    def test_max_tokens_missing_null_and_minimum(self):
        def body(conn, min_tokens=0):
            self.mock.requests.clear()
            chat(conn, [{'role': 'user', 'content': 'x'}], stream=False, min_tokens=min_tokens)
            return self.mock.requests[0]['body']

        bare = self.conn('echo')
        for k in ('maxTokens', 'temperature', 'topP'):
            del bare[k]
        b = body(bare)  # JSON.stringify drops undefined values
        for k in ('max_tokens', 'temperature', 'top_p'):
            self.assertNotIn(k, b)
        b = body(self.conn('echo', maxTokens=None))  # ...but keeps null
        self.assertIn('max_tokens', b)
        self.assertIsNone(b['max_tokens'])
        self.assertEqual(body(self.conn('echo'), 8192)['max_tokens'], 8192)  # agent minimum wins
        self.assertEqual(body(self.conn('echo', maxTokens=16000), 8192)['max_tokens'], 16000)
        self.assertEqual(body(bare, 8192)['max_tokens'], 8192)

    def test_unreachable_server(self):
        s = socket.socket()
        s.bind(('127.0.0.1', 0))
        port = s.getsockname()[1]
        s.close()
        t0 = time.monotonic()
        with self.assertRaises(LLMError) as cm:
            chat(self.conn('json', url=f'http://localhost:{port}/v1/chat/completions'), [{'role': 'user', 'content': 'x'}])
        self.assertIn('Failed to fetch', str(cm.exception))
        self.assertIsNone(cm.exception.status)
        # Windows retries a refused SYN for ~2 s per address (127.0.0.1, then ::1): an OS cost, not a hang.
        self.assertLess(time.monotonic() - t0, 10)

    def test_missing_url(self):
        with self.assertRaises(LLMError):
            chat({'model': 'x'}, [{'role': 'user', 'content': 'x'}])

    def test_cancel_mid_stream(self):
        tok = CancelToken()
        got = threading.Event()

        def on_delta(d):
            if 'awal' in d.get('content', ''):
                got.set()

        threading.Thread(target=lambda: (got.wait(10), time.sleep(0.1), tok.cancel()), daemon=True).start()
        t0 = time.monotonic()
        with self.assertRaises(Cancelled):
            chat(self.conn('slow'), [{'role': 'user', 'content': 'x'}], on_delta, token=tok)
        self.assertTrue(got.is_set())
        self.assertLess(time.monotonic() - t0, 5)

    # ---- a streaming request the server takes but never starts answering (router stuck on one provider)
    def no_response_chat(self, model, **kw):
        self.mock.calls.clear()
        seen = []
        t0 = time.monotonic()
        out = chat(self.conn(model, noResponseMs=500), [{'role': 'user', 'content': 'x'}], kw.pop('on_delta', lambda d: None),
                   on_no_response=lambda m, s: seen.append((m, s)), **kw)
        return out, seen, time.monotonic() - t0

    def test_no_response_is_sent_again(self):
        out, seen, took = self.no_response_chat('mute')
        self.assertEqual(out['content'], 'dijawab ulang')
        self.assertEqual(seen, [('mute', 1)])
        self.assertEqual(len(self.mock.requests), 2)
        self.assertEqual(self.mock.requests[0]['body'], self.mock.requests[1]['body'])
        self.assertLess(took, 3)

    def test_second_attempt_may_take_longer(self):
        # A local model that is still loading: the re-sent request gets twice the time.
        out, seen, took = self.no_response_chat('mute-late')
        self.assertEqual(out['content'], 'akhirnya')
        self.assertEqual(seen, [('mute-late', 1)])
        self.assertEqual(len(self.mock.requests), 2)
        self.assertGreater(took, 1.2)

    def test_two_silent_attempts_then_one_without_a_limit(self):
        # Behind a router the second attempt can meet another stuck member: it used to wait there for 10 minutes.
        out, seen, took = self.no_response_chat('mute-twice')
        self.assertEqual(out['content'], 'yang ketiga')
        self.assertEqual(seen, [('mute-twice', 1), ('mute-twice', 1)])
        self.assertEqual(len(self.mock.requests), 3)
        self.assertLess(took, 3)

    def test_a_stream_that_stops_is_not_waited_for(self):
        from piluzero_core import llm
        old, llm.STREAM_IDLE_S = llm.STREAM_IDLE_S, 0.4
        try:
            t0 = time.monotonic()
            with self.assertRaises(LLMError) as cm:
                chat(self.conn('stalled'), [{'role': 'user', 'content': 'x'}], lambda d: None)
            self.assertIn('timeout: server tidak mengirim data', str(cm.exception))
            self.assertLess(time.monotonic() - t0, 2)
        finally:
            llm.STREAM_IDLE_S = old

    def test_no_limit_for_non_streaming_answers(self):
        # Non-streaming answers start only once complete, so a long one must not be cut.
        out, seen, _ = self.no_response_chat('latejson', stream=False)
        self.assertEqual(out['content'], 'json lambat')
        self.assertEqual((seen, len(self.mock.requests)), ([], 1))

    def test_headers_in_time_then_slow_data_is_fine(self):
        out, seen, took = self.no_response_chat('headslow')
        self.assertEqual(out['content'], 'data lambat')
        self.assertEqual((seen, len(self.mock.requests)), ([], 1))
        self.assertGreater(took, 1.1)

    def test_default_limit_is_90_seconds(self):
        from piluzero_core.llm import NO_RESPONSE_MS, no_response_ms
        self.assertEqual(NO_RESPONSE_MS, 90000)
        self.assertEqual(no_response_ms({}), 90000)
        self.assertEqual(no_response_ms({'noResponseMs': None}), 90000)
        self.assertEqual(no_response_ms({'noResponseMs': '0'}), 90000)
        self.assertEqual(no_response_ms({'noResponseMs': 'x'}), 90000)
        self.assertEqual(no_response_ms({'noResponseMs': 2500}), 2500)

    def test_stop_while_waiting_for_the_first_byte(self):
        tok = CancelToken()
        threading.Timer(0.3, tok.cancel).start()
        self.mock.calls.clear()
        t0 = time.monotonic()
        with self.assertRaises(Cancelled):
            chat(self.conn('deaf', noResponseMs=5000), [{'role': 'user', 'content': 'x'}], lambda d: None, token=tok)
        self.assertLess(time.monotonic() - t0, 2)
        self.assertEqual(len(self.mock.requests), 1)

    def test_request_level_no_response(self):
        from piluzero_core.net import NoResponse, request
        srv = socket.socket()
        srv.bind(('127.0.0.1', 0))
        srv.listen(1)
        held = []
        threading.Thread(target=lambda: held.append(srv.accept()), daemon=True).start()
        t0 = time.monotonic()
        try:
            with self.assertRaises(NoResponse) as cm:
                request('POST', f'http://127.0.0.1:{srv.getsockname()[1]}/v1/chat/completions', body=b'{}', first_byte_timeout=0.4)
            self.assertIn('belum mulai menjawab', str(cm.exception))
            self.assertLess(time.monotonic() - t0, 3)
        finally:
            for c, _ in held:
                c.close()
            srv.close()

    def test_normalize_chat_url(self):
        self.assertEqual(normalize_chat_url(' http://localhost:20128/v1/ '), 'http://localhost:20128/v1/chat/completions')
        self.assertEqual(normalize_chat_url('http://h/v1/chat/completions'), 'http://h/v1/chat/completions')
        self.assertEqual(normalize_chat_url('http://localhost:11434/api/chat'), 'http://localhost:11434/api/chat')
        self.assertEqual(normalize_chat_url('http://localhost:1234'), 'http://localhost:1234/v1/chat/completions')
        self.assertEqual(normalize_chat_url(''), '')


if __name__ == '__main__':
    unittest.main()
