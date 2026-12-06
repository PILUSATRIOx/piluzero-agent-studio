import time
import unittest

import _util  # noqa: F401  (import path)
from piluzero_core.emitter import Emitter


class EmitterTest(unittest.TestCase):
    def test_throttles_but_never_loses_the_latest(self):
        sent = []
        em = Emitter(sent.append, interval=0.05)
        for i in range(200):
            em.partial(lambda i=i: i)
        self.assertEqual(sent, [0])  # first at once, the rest waits
        time.sleep(0.15)
        self.assertEqual(sent, [0, 199])  # only the newest partial, once

    def test_immediate_messages_replace_a_waiting_partial(self):
        sent = []
        em = Emitter(sent.append, interval=0.05)
        em.partial(lambda: 'p1')
        em.partial(lambda: 'p2')
        em.now('status')
        time.sleep(0.12)
        self.assertEqual(sent, ['p1', 'status'])  # never back to an older state

    def test_flush_and_close(self):
        sent = []
        em = Emitter(sent.append, interval=10)
        em.partial(lambda: 'a')
        em.partial(lambda: 'b')
        em.close(flush=True)
        em.partial(lambda: 'c')
        em.now('d')
        self.assertEqual(sent, ['a', 'b'])

    def test_payload_built_only_when_sent(self):
        built = []
        em = Emitter(lambda p: None, interval=10)
        for i in range(5):
            em.partial(lambda i=i: built.append(i))
        em.close()
        self.assertEqual(built, [0])

    def test_broken_listener_does_not_break_the_stream(self):
        em = Emitter(lambda p: 1 / 0, interval=0)
        em.partial(lambda: 'x')
        em.now('y')
        em.close(flush=True)


if __name__ == '__main__':
    unittest.main()
