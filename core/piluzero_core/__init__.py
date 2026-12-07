"""PILUSZERO Core — the headless agent brain of PILUSZERO (Sang Penjaga Agent Studio).

The same core runs in two ways:

* behind the desktop app: Electron starts ``python -m piluzero_core serve --stdio`` and talks to it
  over JSON-RPC (one JSON object per line). Electron stays the user interface and the bridge to the
  operating system (files, commands, approval cards); every model call and every agent decision is
  made here.
* standalone in a terminal: ``python -m piluzero_core`` (chat, run, doctor, memory, undo ...), with
  its own tools for files, commands and the web.

Only the Python standard library is used, so the core runs on the CPython runtime that ships with
the app and needs no packages from the internet.
"""

__version__ = '1.1.4'
PROTOCOL_VERSION = 1
