"""Assembles the Python runtime that ships inside the PILUSZERO installer (resources/core).

    python scripts/build_core_runtime.py <output-dir>

Run it with the official CPython that should be bundled (64-bit Windows, 3.13+). The result is a
private, isolated runtime in the layout of Python's own "embeddable package":

    python.exe, python3.dll, python3XX.dll, vcruntime140*.dll, LICENSE.txt (PSF licence)
    *.pyd + libssl / libcrypto / libffi / sqlite3 / zlib DLLs        (from DLLs/, no Tcl/Tk)
    python3XX.zip       the standard library, compiled .pyc only    (no tests, IDLE, tkinter, pip)
    python3XX._pth      "python3XX.zip" and "." -> isolated: no site-packages, no PYTHON* variables
    piluzero_core/      the agent core, compiled .pyc
    piluzero.cmd        the CLI:  piluzero chat | run | doctor | ...

Nothing from the user's own Python installation (site-packages, settings) can leak in.
"""
from __future__ import annotations

import importlib.util
import os
import py_compile
import shutil
import sys
import tempfile
import zipfile

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..'))
CORE_PKG = os.path.join(ROOT, 'core', 'piluzero_core')

EXCLUDE_LIB_DIRS = {'site-packages', 'test', 'tests', 'idlelib', 'tkinter', 'turtledemo', 'ensurepip', 'pydoc_data',
                    'venv', '__pycache__', 'lib2to3', '__phello__'}
EXCLUDE_LIB_FILES = {'turtle.py', 'this.py', 'antigravity.py'}
EXCLUDE_DLLS = ('_tkinter', 'tcl', 'tk', '_test', 'xxlimited', '_ctypes_test', 'python.cat')


def log(msg: str):
    print('[build-core] ' + msg, flush=True)


def compile_to(src: str, dst: str, display: str):
    os.makedirs(os.path.dirname(dst), exist_ok=True)
    py_compile.compile(src, cfile=dst, dfile=display, doraise=True, optimize=0,
                       invalidation_mode=py_compile.PycInvalidationMode.UNCHECKED_HASH)


def build(out: str):
    if sys.platform != 'win32' or sys.maxsize <= 2 ** 32:
        raise SystemExit('Runtime PILUSZERO dibangun dari CPython Windows 64-bit.')
    if sys.version_info < (3, 13):
        raise SystemExit('Butuh Python 3.13+ (ssl.get_unverified_chain untuk verifikasi TLS lewat Windows).')
    base = sys.base_prefix
    ver = f'{sys.version_info.major}{sys.version_info.minor}'
    log(f'sumber: CPython {sys.version.split()[0]} di {base}')
    if os.path.exists(out):
        shutil.rmtree(out)
    os.makedirs(out)

    # 1. interpreter + runtime DLLs + licence
    for name in ('python.exe', 'python3.dll', f'python{ver}.dll', 'vcruntime140.dll', 'vcruntime140_1.dll', 'LICENSE.txt'):
        src = os.path.join(base, name)
        if not os.path.exists(src):
            if name == 'vcruntime140_1.dll':
                continue
            raise SystemExit(f'tidak ditemukan: {src}')
        shutil.copy2(src, os.path.join(out, name))

    # 2. extension modules and their DLLs, flattened next to python.exe (like the embeddable package)
    n_ext = 0
    for name in sorted(os.listdir(os.path.join(base, 'DLLs'))):
        low = name.lower()
        if not low.endswith(('.pyd', '.dll')) or low.startswith(EXCLUDE_DLLS):
            continue
        shutil.copy2(os.path.join(base, 'DLLs', name), os.path.join(out, name))
        n_ext += 1

    # 3. standard library -> python3XX.zip with .pyc only (stored: no zlib needed to bootstrap)
    lib = os.path.join(base, 'Lib')
    zip_path = os.path.join(out, f'python{ver}.zip')
    n_mod = 0
    with tempfile.TemporaryDirectory() as tmp, zipfile.ZipFile(zip_path, 'w', zipfile.ZIP_STORED) as zf:
        for dirpath, dirnames, filenames in os.walk(lib):
            dirnames[:] = sorted(d for d in dirnames if d not in EXCLUDE_LIB_DIRS)
            for fn in sorted(filenames):
                if not fn.endswith('.py') or fn in EXCLUDE_LIB_FILES:
                    continue
                src = os.path.join(dirpath, fn)
                rel = os.path.relpath(src, lib).replace(os.sep, '/')
                pyc = os.path.join(tmp, rel[:-3] + '.pyc')
                compile_to(src, pyc, rel)
                # Fixed timestamp and attributes: the same sources always give a byte-identical zip.
                info = zipfile.ZipInfo(rel[:-3] + '.pyc', date_time=(1980, 1, 1, 0, 0, 0))
                info.compress_type = zipfile.ZIP_STORED
                info.external_attr = 0o644 << 16
                with open(pyc, 'rb') as f:
                    zf.writestr(info, f.read())
                n_mod += 1

    # 4. isolated path configuration
    with open(os.path.join(out, f'python{ver}._pth'), 'w', encoding='ascii', newline='\n') as f:
        f.write(f'python{ver}.zip\n.\n')

    # 5. the agent core (compiled; sources stay in the repository)
    n_core = 0
    for fn in sorted(os.listdir(CORE_PKG)):
        if fn.endswith('.py'):
            compile_to(os.path.join(CORE_PKG, fn), os.path.join(out, 'piluzero_core', fn[:-3] + '.pyc'), 'piluzero_core/' + fn)
            n_core += 1

    # 6. CLI launcher
    with open(os.path.join(out, 'piluzero.cmd'), 'w', encoding='ascii', newline='\r\n') as f:
        f.write('@echo off\n"%~dp0python.exe" -B -X utf8 -m piluzero_core %*\n')

    size = sum(os.path.getsize(os.path.join(dp, f)) for dp, _, fs in os.walk(out) for f in fs)
    log(f'{n_ext} modul ekstensi/DLL · {n_mod} modul stdlib · {n_core} modul piluzero_core · {size / 1048576:.1f} MB -> {out}')


if __name__ == '__main__':
    if len(sys.argv) != 2:
        raise SystemExit(__doc__)
    if importlib.util.find_spec('piluzero_core') is not None and not os.path.abspath(importlib.util.find_spec('piluzero_core').origin).startswith(CORE_PKG):
        raise SystemExit('piluzero_core lain ada di sys.path; jalankan dengan -I.')
    build(os.path.abspath(sys.argv[1]))
