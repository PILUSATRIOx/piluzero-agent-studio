"""Progress messages for the UI: ordered, with stream partials throttled.

A model streams thousands of tiny chunks; sending every one of them (with the full text so far) to the
desktop window would cost megabytes of IPC for one long answer. Partials are sent at most every
``interval`` seconds (the first one at once, the latest one never lost); any immediate message
replaces a partial that is still waiting, so the UI never goes back to an older state.
"""
from __future__ import annotations

import threading
import time


class Emitter:
    def __init__(self, send, interval: float = 0.05):
        self._send = send
        self._interval = interval
        self._lock = threading.Lock()
        self._pending = None
        self._timer = None
        self._last = 0.0
        self.closed = False

    def _out(self, payload):
        if self.closed:
            return
        try:
            self._send(payload)
        except Exception:
            pass  # a UI that went away must never break the model stream

    def partial(self, make):
        """make() builds the payload; it is only called when the payload is actually sent."""
        with self._lock:
            now = time.monotonic()
            if self._timer is None and now - self._last >= self._interval:
                self._pending = None
                self._last = now
                self._out(make())
                return
            self._pending = make
            if self._timer is None:
                self._timer = threading.Timer(max(0.0, self._interval - (now - self._last)), self._fire)
                self._timer.daemon = True
                self._timer.start()

    def _fire(self):
        with self._lock:
            self._timer = None
            make, self._pending = self._pending, None
            if make is not None:
                self._last = time.monotonic()
                self._out(make())

    def now(self, payload):
        with self._lock:
            self._pending = None
            self._last = time.monotonic()
            self._out(payload)

    def flush(self):
        with self._lock:
            make, self._pending = self._pending, None
            if make is not None:
                self._last = time.monotonic()
                self._out(make())

    def close(self, flush: bool = False):
        if flush:
            self.flush()
        with self._lock:
            self._pending = None
            self.closed = True
            if self._timer is not None:
                self._timer.cancel()
                self._timer = None
