"""PILUSZERO CLI — Sang Penjaga in the terminal.

    piluzero                         interactive chat with the autonomous agent
    piluzero run "tugas ..."         one task, prints the final answer (scripts: --json)
    piluzero doctor [--ping]         finds 9Router / Ollama / LM Studio, checks key and models
    piluzero config [show|set K V|key|key --clear]
    piluzero memory [show|add "..."] long-term memory (shared with the desktop app)
    piluzero undo [ID]               restores the files the last CLI run changed
    piluzero serve --stdio           headless JSON-RPC core for the desktop app
    piluzero version

Indonesian or English on screen (cliui.detect_lang; `piluzero config set language id|en`, PILUZERO_LANG).
"""
from __future__ import annotations

import argparse
import getpass
import json
import os
import queue
import re
import sys
import threading
import time

from . import __version__, cliui, config, store, winapi
from .agent import Agent, run_parallel
from .cliui import BAD, BOLD, EYE, GOLD, GOLD_B, LINE, MUTED, OK, RUST_B
from .jsutil import js_slice
from .llm import LLMError, chat
from .net import Cancelled, CancelToken
from .prompt import PERSONA
from .tools_local import LocalTools

PING_LIMIT_S = 150


def L(id_text: str, en_text: str) -> str:
    """The text in the language chosen for this screen."""
    return en_text if cliui.LANG == 'en' else id_text


# ---------------------------------------------------------------- terminal output
_COLOR = False


def _enable_color(stream) -> bool:
    if os.environ.get('NO_COLOR') or not hasattr(stream, 'isatty') or not stream.isatty():
        return False
    if winapi.IS_WIN:
        try:
            import ctypes
            k = ctypes.windll.kernel32
            h = k.GetStdHandle(-12)  # STD_ERROR_HANDLE
            mode = ctypes.c_uint32()
            if k.GetConsoleMode(h, ctypes.byref(mode)):
                k.SetConsoleMode(h, mode.value | 0x0004)
            h = k.GetStdHandle(-11)
            if k.GetConsoleMode(h, ctypes.byref(mode)):
                k.SetConsoleMode(h, mode.value | 0x0004)
        except Exception:
            return False
    return True


def c(text: str, code: str) -> str:
    return f'\x1b[{code}m{text}\x1b[0m' if _COLOR and text else text


_COLOR_OUT = False


def co(text: str, code: str) -> str:
    """Colour for text written to stdout (which may be a file while stderr is the console)."""
    return f'\x1b[{code}m{text}\x1b[0m' if _COLOR_OUT and text else text


def err(text: str = '', end: str = '\n'):
    cliui.write(sys.stderr, text + end)


def out(text: str = '', end: str = '\n'):
    cliui.write(sys.stdout, text + end)


_UI = None


def ui() -> cliui.UI:
    global _UI
    if _UI is None:
        _UI = cliui.UI(sys.stderr, sys.stdout, _COLOR, _COLOR_OUT)
    return _UI


def _setup_streams():
    for s in (sys.stdout, sys.stderr):
        try:
            # A console gets Unicode directly; pipes and files get UTF-8 (not the ANSI code page).
            if hasattr(s, 'isatty') and s.isatty():
                s.reconfigure(errors='replace')
            else:
                s.reconfigure(encoding='utf-8', errors='replace')
        except Exception:
            pass


# ---------------------------------------------------------------- approvals (main thread asks, agent thread waits)
class Approvals:
    def __init__(self, interactive: bool):
        self.interactive = interactive
        self.q = queue.Queue()

    def ask(self, title, detail, info):
        if not self.interactive:
            err(c('  ! ', GOLD_B) + c(L('ditolak otomatis (bukan terminal interaktif; pakai --yes atau --mode turbo): ',
                                        'denied automatically (not an interactive terminal; use --yes or --mode turbo): ')
                                      + cliui.approval_text(str(title)), GOLD))
            return False
        slot = {'ev': threading.Event(), 'answer': False}
        self.q.put((title, detail, info, slot))
        slot['ev'].wait()
        return slot['answer']

    def serve_once(self, timeout=0.1) -> bool:
        try:
            title, detail, info, slot = self.q.get(timeout=timeout)
        except queue.Empty:
            return False
        spinner = cliui.pause_active()  # the status line must not write over the question
        try:
            err('')
            err(c('  ! ', GOLD_B) + c(cliui.approval_text(str(title)), BOLD))
            for line in cliui.approval_text(str(detail)).split('\n')[:14]:
                err(c('  │ ', GOLD) + js_slice(line, 0, 200))
            prev = info.get('preview')
            if prev and info.get('kind') == 'write':
                err(c('  │ ', GOLD) + c(L('--- isi (awal) ---', '--- content (start) ---'), MUTED))
                for line in str(prev).split('\n')[:12]:
                    err(c('  │ ', GOLD) + c(js_slice(line, 0, 200), MUTED))
            ans = input(c('  ' + L('Izinkan?', 'Allow?') + ' ', BOLD)
                        + c(L('[y] ya · [n] tidak · [s] selalu untuk sesi ini', '[y] yes · [n] no · [a] always this session'), MUTED)
                        + c(' › ', RUST_B)).strip().lower()
            slot['answer'] = 'always' if ans in ('s', 'selalu', 'a', 'always') else ('allow' if ans in ('y', 'ya', 'yes', 'iya') else False)
            err(c('  √ ' + L('diizinkan', 'allowed'), OK) if slot['answer'] else c('  × ' + L('ditolak', 'denied'), BAD))
        except (EOFError, KeyboardInterrupt):
            slot['answer'] = False
            slot['ev'].set()
            raise KeyboardInterrupt from None
        finally:
            if spinner is not None:
                spinner.resume()
        slot['ev'].set()
        return True

    def deny_all(self):
        while True:
            try:
                *_rest, slot = self.q.get_nowait()
            except queue.Empty:
                return
            slot['answer'] = False
            slot['ev'].set()


# ---------------------------------------------------------------- one agent run
class Session:
    def __init__(self, args, cfg):
        self.args = args
        self.cfg = cfg
        self.history = []
        self.model = args.model or cfg['model']
        self.mode = 'turbo' if getattr(args, 'yes', False) else (args.mode or cfg['mode'])
        self.cwd = os.path.abspath(args.cwd or os.getcwd())
        self.approvals = Approvals(sys.stdin.isatty())
        self.tools = LocalTools(workspace=self.cwd, mode=self.mode, confirm=self.approvals.ask,
                                perms={'fileSystem': cfg['fileSystem'], 'externalBrowser': cfg['externalBrowser'], 'deviceControl': cfg['deviceControl']})
        self.key = ''
        try:
            self.key = config.api_key()
        except OSError as e:
            err(c('  ! ' + str(e), GOLD))

    def conn(self):
        cfg = dict(self.cfg)
        if self.args.endpoint:
            cfg['endpoint'] = self.args.endpoint
        cfg['model'] = self.model
        return config.conn_from(cfg, self.key)

    def info(self):
        return {'platform': sys.platform, 'user': winapi.user_name(), 'paths': winapi.user_paths(self.cwd), 'drives': winapi.list_drives()}

    def system_prompt(self):
        lang = L('Balas dalam bahasa yang dipakai pengguna (bawaan: Bahasa Indonesia).',
                 'Reply in the language the user writes in (default: English).')
        return PERSONA + '\n\n' + lang + f'\n\n[Execution Mode: {self.mode.upper()}]'

    def run(self, text: str, live: bool) -> dict:
        if not self.model:
            raise LLMError(L('Model belum dipilih. Jalankan `piluzero doctor` lalu `piluzero config set model <nama>` (mis. best-fast), atau pakai --model.',
                             'No model selected. Run `piluzero doctor`, then `piluzero config set model <name>` (e.g. best-fast), or use --model.'))
        token = CancelToken()
        self.tools.mode = self.mode
        payload = [{'role': 'system', 'content': self.system_prompt()}] + self.history + [{'role': 'user', 'content': text}]
        state = {'result': None, 'error': None}
        conn = self.conn()
        ctx = {'instructions': set()}
        # Steps and tools as readable lines; on a console also a status line while the model or a tool works.
        act = cliui.Activity(ui(), self.cwd, live)

        agent = Agent(
            llm=lambda msgs, on_p, min_tokens: chat(
                conn, msgs, on_p, min_tokens=min_tokens, token=token,
                on_fallback=lambda m: act.info(L(f'pindah otomatis ke model cadangan {m}', f'switched automatically to fallback model {m}'), warn=True),
                on_no_response=lambda m, sec: act.info(L(f'{m} belum mulai menjawab dalam {sec} detik, dikirim ulang',
                                                         f'{m} did not start answering within {sec} s, sent again'), warn=True)),
            execute=lambda calls, parallel: run_parallel(lambda call: self.tools.exec_call(call, ctx), calls, parallel),
            on_delta=act.on_delta, on_partial=act.on_partial, on_cards=act.on_cards, token=token,
            perms=self.tools.perms, mode=self.mode, info=self.info(), memory_text=store.mem_read()['text'],
            surface='cli', retry_wait_ms=None)

        def work():
            run_id = self.tools.checkpoints.begin()
            try:
                state['result'] = agent.run(payload)
            except BaseException as e:  # reported by the main thread
                state['error'] = e
            finally:
                state['run'] = self.tools.checkpoints.end()
                state['run']['id'] = run_id

        t = threading.Thread(target=work, daemon=True)
        t0 = time.monotonic()
        act.start()
        t.start()
        stopping = False
        try:
            while t.is_alive():
                try:
                    self.approvals.serve_once(0.1)
                except KeyboardInterrupt:
                    if stopping:  # second Ctrl+C: leave now
                        raise
                    stopping = True
                    act.info(L('Menghentikan agen… (Ctrl+C lagi untuk keluar paksa)', 'Stopping the agent… (Ctrl+C again to force quit)'), warn=True)
                    token.cancel()
                    self.approvals.deny_all()
        finally:
            act.stop()
        if state['error'] is not None:
            raise state['error']
        res = state['result']
        res['run'] = state.get('run')
        res['elapsed'] = time.monotonic() - t0
        self.history += [{'role': 'user', 'content': text}, {'role': 'assistant', 'content': res['content']}]
        return res


def _print_result(res, show_reasoning: bool):
    run = res.get('run') or {}
    steps = res.get('steps', 0)
    parts = [cliui.t('done_in', t=cliui.fmt_secs(res.get('elapsed') or 0)), cliui.t('tool_steps', n=steps) if steps else cliui.t('no_tools')]
    if run.get('changes'):
        parts.append(cliui.t('files_changed', n=run['changes']))
    parts.append(f"model {res.get('usedModel') or '-'}")
    undo_id = (run.get('id') or '') if run.get('changes') else ''
    ui().answer(res['content'], ' · '.join(parts), undo_id, (res.get('reasoning') or '') if show_reasoning else '')


def chat_help():
    return [
        ('/model ' + L('NAMA', 'NAME'), L('ganti model / combo, mis. /model best-fast', 'switch model / combo, e.g. /model best-fast')),
        ('/mode ask|auto|turbo', L('atur kapan agen minta izin', 'when the agent asks for your OK')),
        ('/bahasa id|en', L('ganti bahasa tampilan', 'switch the display language')),
        ('/status', L('model, mode, dan folder kerja saat ini', 'current model, mode and work folder')),
        (L('/baru', '/new'), L('mulai percakapan baru', 'start a new conversation')),
        (L('/memori', '/memory'), L('lihat memori jangka panjang', 'show long-term memory')),
        ('/undo [ID]', L('batalkan perubahan file dari tugas terakhir', 'undo the file changes of the last task')),
        (L('/keluar', '/exit'), L('keluar (juga Ctrl+Z lalu Enter)', 'quit (also Ctrl+Z then Enter)')),
    ]


def cmd_chat(args, cfg) -> int:
    s = Session(args, cfg)
    ui().banner(__version__, s.model, s.mode, s.cwd, chat=True)
    while True:
        try:
            line = input('\n' + c(L('kamu', 'you'), GOLD_B) + c(' › ', RUST_B))
        except (EOFError, KeyboardInterrupt):
            err('')
            return 0
        if not sys.stdin.isatty():
            # Input from a pipe or file (`piluzero < tugas.txt`) is not echoed: show what was read.
            sys.stdout.write(line + '\n')
            sys.stdout.flush()
        text = line.strip()
        if not text:
            continue
        if text.startswith('/'):
            cmd, _, arg = text.partition(' ')
            cmd = cmd.lower()
            arg = arg.strip()
            if cmd in ('/keluar', '/exit', '/quit'):
                return 0
            if cmd in ('/baru', '/new', '/reset'):
                s.history = []
                err(c('  √ ' + L('percakapan baru dimulai', 'new conversation started'), OK))
            elif cmd == '/model':
                if arg:
                    s.model = arg
                err(c('  model: ', MUTED) + c(s.model or cliui.t('not_set'), BOLD))
            elif cmd == '/mode':
                if arg in ('ask', 'auto', 'turbo'):
                    s.mode = arg
                elif arg:
                    err(c('  ! ' + L('mode harus ask, auto, atau turbo', 'mode must be ask, auto or turbo'), GOLD))
                err(c('  mode: ', MUTED) + cliui.mode_text(s.mode))
            elif cmd in ('/bahasa', '/lang', '/language'):
                if arg in ('id', 'en'):
                    cliui.set_lang(arg)
                elif arg:
                    err(c('  ! ' + L('pilih id atau en', 'choose id or en'), GOLD))
                err(c('  ' + L('bahasa: ', 'language: '), MUTED) + L('Indonesia', 'English'))
            elif cmd == '/status':
                ui().banner(__version__, s.model, s.mode, s.cwd)
            elif cmd in ('/memori', '/memory'):
                out(store.mem_read()['text'] or L('(memori kosong)', '(memory is empty)'))
            elif cmd == '/undo':
                rid = arg or store.latest_run('cli')
                if not rid:
                    err(c('  ' + L('tidak ada perubahan file yang bisa dibatalkan', 'no file changes to undo'), MUTED))
                else:
                    r = store.undo(rid)
                    for x in r['restored']:
                        err(c('  √ ', OK) + f"{x['action']}: {x['path']}")
            else:
                if cmd not in ('/bantuan', '/help', '/?'):
                    err(c('  ! ' + L(f'perintah {cmd} tidak dikenal', f'unknown command {cmd}'), GOLD))
                for name, what in chat_help():
                    err('  ' + c(name.ljust(22), BOLD) + c(what, MUTED))
            continue
        try:
            res = s.run(text, live=True)
            _print_result(res, args.show_reasoning)
        except KeyboardInterrupt:
            err(c('  ! ' + L('dihentikan', 'stopped'), GOLD))
        except (LLMError, OSError) as e:
            err(c('  × ' + L('Gagal: ', 'Failed: ') + str(e), BAD))
    return 0


def cmd_run(args, cfg) -> int:
    s = Session(args, cfg)
    task = ' '.join(args.task).strip()
    if task == '-':
        task = sys.stdin.read().strip()
    if not task:
        err(L('Tulis tugasnya: piluzero run "buat file ..."', 'Give the task: piluzero run "create a file ..."'))
        return 2
    if not args.json:
        ui().banner(__version__, s.model, s.mode, s.cwd)
    try:
        # --json is for scripts: no status line, only the plain activity lines on stderr.
        res = s.run(task, live=not args.json)
    except KeyboardInterrupt:
        return 130
    except (LLMError, OSError) as e:
        if args.json:
            out(json.dumps({'ok': False, 'error': str(e)}, ensure_ascii=False))
        else:
            err(c('  × ' + L('Gagal: ', 'Failed: ') + str(e), BAD))
        return 1
    finally:
        s.tools.stop_all()
    if args.json:
        out(json.dumps({'ok': True, 'content': res['content'], 'reasoning': res.get('reasoning') or '', 'usedModel': res.get('usedModel'),
                        'steps': res.get('steps', 0), 'run': res.get('run')}, ensure_ascii=False))
    else:
        _print_result(res, args.show_reasoning)
    return 0


# What detect.py reports, in the language of the screen. The row already says "not running": only the reason is kept.
_DETECT_TEXT = [
    (r'tidak berjalan \(koneksi ditolak\)', 'koneksi ditolak', 'connection refused'),
    (r'tidak berjalan \(port tidak menjawab\)', 'port tidak menjawab', 'the port does not answer'),
    (r'belum menjawab dalam (\d+) detik', r'port terbuka, belum menjawab dalam \1 detik', r'port open, no answer within \1 s'),
    (r'belum selesai menjawab dalam (\d+) detik', r'port terbuka, belum selesai menjawab dalam \1 detik', r'port open, its answer was not complete within \1 s'),
    (r'memutus koneksi tanpa menjawab', 'memutus koneksi tanpa menjawab', 'closed the connection without an answer'),
    (r'menjawab HTTP (\d+), bukan daftar model', r'menjawab HTTP \1, bukan daftar model', r'answered HTTP \1 instead of a model list'),
    (r'portnya dipakai program lain \(jawabannya bukan daftar model\)', 'portnya dipakai program lain (jawabannya bukan daftar model)',
     'the port is used by another program (its answer is not a model list)'),
    (r'meminta API key untuk daftar modelnya', 'meminta API key untuk daftar modelnya', 'asks for an API key for its model list'),
    (r'menolak API key yang tersimpan', 'menolak API key yang tersimpan', 'rejected the stored API key'),
]


def _detect_error(text: str) -> str:
    for pattern, indo, english in _DETECT_TEXT:
        m = re.fullmatch(pattern, text)
        if m:
            return m.expand(L(indo, english))
    return text


def _detect_wait(names, seconds):
    # On stderr: `piluzero doctor > laporan.txt` keeps a clean report.
    who = ', '.join(names)
    err(co('  ! ' + L(f'{who} lambat menjawab (portnya terbuka), masih ditunggu paling lama {seconds} detik...',
                      f'{who} is slow to answer (its port is open), still waiting, up to {seconds} s...'), GOLD))


def cmd_doctor(args, cfg) -> int:
    from .detect import detect
    try:
        key = config.api_key()
    except OSError:
        key = ''
    keys = {'9router': key, 'lmstudio': key} if key else {}
    results = detect(keys, on_wait=_detect_wait)
    if args.json:
        out(json.dumps(results, ensure_ascii=False, indent=2))
        return 0
    width = min(cliui.term_width(sys.stdout), cliui.WIDTH_CAP) - 1
    out(co('●', EYE) + ' ' + co('PILUSZERO', RUST_B) + co(' // ', MUTED) + co('DOCTOR', GOLD_B)
        + co(f" · v{__version__} · {L('cek server model & konfigurasi CLI', 'model servers & CLI configuration')}", MUTED))
    out('')
    out(co(L('Server model', 'Model servers'), GOLD_B))
    on_word, off_word = L('aktif', 'running'), L('tidak aktif', 'not running')
    col = max(len(on_word), len(off_word)) + 1
    for r in results:
        if r['ok']:
            if r['needsKey'] is False:
                auth = L('tanpa key', 'no key needed')
            elif r['keyAccepted']:
                auth = L('key diterima', 'key accepted')
            elif r['needsKey'] and r['keyAccepted'] is None:
                auth = L('key belum diperiksa (server lambat menjawab)', 'key not checked (the server is slow)')
            elif r['needsKey']:
                auth = L('BUTUH KEY (piluzero config key)', 'NEEDS A KEY (piluzero config key)')
            else:
                auth = L('auth tidak diketahui', 'auth unknown')
            out('  ' + co('●', EYE) + ' ' + co(f"{r['name']:<10}", BOLD) + ' ' + co(on_word.ljust(col), OK)
                + f" {r['baseUrl']} · {cliui.fmt_int(r['total'])} {L('model', 'models')} · {cliui.fmt_int(r['ms'])} ms · " + (co(auth, GOLD_B) if r['needsKey'] and not r['keyAccepted'] else auth))
            ids = [m['id'] for m in r['models'] if not m.get('embedding')]
            if ids:
                # One line of model names, as many as fit.
                pad = 4 + 10 + 1 + col + 1
                shown, used = [], pad
                for i in ids:
                    if used + len(i) + 2 > width - 2:
                        break
                    shown.append(i)
                    used += len(i) + 2
                more = ' …' if len(shown) < r['total'] else ''
                if shown:
                    out(co(' ' * pad + ', '.join(shown) + more, MUTED))
        else:
            word, colour = {'busy': (L('lambat', 'slow'), GOLD), 'http': (L('bermasalah', 'problem'), GOLD)}.get(r.get('state'), (off_word, MUTED))
            out('  ' + (co('○', LINE) if word == off_word else co('●', GOLD)) + ' ' + co(f"{r['name']:<10}", BOLD) + ' ' + co(word.ljust(col), colour)
                + f" {r['baseUrl']} · " + co(_detect_error(str(r['error'])), colour))
    out('')
    if os.environ.get('PILUZERO_API_KEY'):
        src = 'PILUZERO_API_KEY (env)'
    elif cfg.get('apiKeyStored'):
        src = L('tersimpan terenkripsi (DPAPI)', 'stored encrypted (DPAPI)')
    else:
        src = L('tidak ada', 'none')
    out(co(L('Konfigurasi CLI', 'CLI configuration'), GOLD_B))
    out('  ' + co('endpoint ', MUTED) + f" {cfg['endpoint']}")
    out('  ' + co('model    ', MUTED) + ' ' + (co(cfg['model'], BOLD) if cfg['model'] else co(cliui.t('not_set'), GOLD)))
    out('  ' + co('key      ', MUTED) + f' {src}')
    out('  ' + co('mode     ', MUTED) + ' ' + cliui.mode_text(cfg['mode']))
    out('  ' + co(L('bahasa   ', 'language '), MUTED) + ' ' + L('Indonesia', 'English')
        + co(f"  ({cfg.get('language') or 'auto'} · piluzero config set language id|en)", LINE))
    if not cfg['model']:
        live = next((r for r in results if r['ok'] and r['total']), None)
        if live:
            out(co('  → ' + L(f"pilih model, mis.: piluzero config set endpoint {live['baseUrl']}  lalu  piluzero config set model {live['models'][0]['id']}",
                              f"pick a model, e.g.: piluzero config set endpoint {live['baseUrl']}  then  piluzero config set model {live['models'][0]['id']}"), GOLD))
    elif not args.ping:
        out(co('  → ' + L('uji model ini: piluzero doctor --ping', 'test this model: piluzero doctor --ping'), MUTED))
    if args.ping and cfg['model']:
        out('')
        out(co(L('Uji model', 'Model test'), GOLD_B))
        # Same path as the agent (streaming, re-sent once when the server does not start answering),
        # but never longer than PING_LIMIT_S in total: this is a quick check.
        t0 = time.monotonic()
        token = CancelToken()
        timer = threading.Timer(PING_LIMIT_S, token.cancel)
        timer.daemon = True
        timer.start()
        try:
            r = chat(config.conn_from(cfg, key), [{'role': 'user', 'content': 'Balas dengan satu kata: OK'}], None, stream=True, token=token,
                     on_no_response=lambda m, sec: out(co('  ! ' + L(f'{m} belum mulai menjawab dalam {sec} detik, dikirim ulang',
                                                                       f'{m} did not start answering within {sec} s, sent again'), GOLD)))
            ms = cliui.fmt_int(int((time.monotonic() - t0) * 1000))
            out('  ' + co('√', OK) + ' ' + L(f"{cfg['model']} menjawab dalam {ms} ms", f"{cfg['model']} answered in {ms} ms")
                + ' ' + co('→ ' + js_slice(r['content'].strip(), 0, 60), MUTED))
        except Cancelled:
            out('  ' + co('×', BAD) + ' ' + L(f"{cfg['model']} tidak menjawab dalam {PING_LIMIT_S} detik",
                                               f"{cfg['model']} did not answer within {PING_LIMIT_S} seconds"))
            return 1
        except LLMError as e:
            out('  ' + co('×', BAD) + ' ' + L(f"{cfg['model']} gagal: {e}", f"{cfg['model']} failed: {e}"))
            return 1
        finally:
            timer.cancel()
    return 0


def cmd_config(args, cfg) -> int:
    action = args.action or 'show'
    if action == 'show':
        raw = config.load_raw()
        for k in config.DEFAULTS:
            v = cfg[k]
            src = ' (env)' if k in config.ENV and os.environ.get(config.ENV[k]) else ('' if k in raw else L(' (bawaan)', ' (default)'))
            out(f'{k:<16} {v}{src}')
        if os.environ.get('PILUZERO_API_KEY'):
            key_src = 'PILUZERO_API_KEY (env)'
        else:
            key_src = L('tersimpan terenkripsi (DPAPI)', 'stored encrypted (DPAPI)') if raw.get('apiKey') else L('tidak ada', 'none')
        out(f"{'apiKey':<16} {key_src}")
        out(f"{'file':<16} {config.config_path()}")
        return 0
    if action == 'set':
        if len(args.rest) != 2 or args.rest[0] not in config.DEFAULTS:
            err(L('pakai: ', 'usage: ') + 'piluzero config set <' + '|'.join(config.DEFAULTS) + '> <' + L('nilai', 'value') + '>')
            return 2
        k, v = args.rest
        try:
            val = config.coerce(k, v)
        except ValueError as e:
            err(str(e))
            return 2
        raw = config.load_raw()
        raw[k] = val
        config.save_raw(raw)
        out(f'{k} = {val}')
        return 0
    if action == 'key':
        if args.rest and args.rest[0] == '--clear':
            config.set_api_key('')
            out(L('API key dihapus.', 'API key removed.'))
            return 0
        key = sys.stdin.readline().strip() if not sys.stdin.isatty() else getpass.getpass(L('API key (tidak ditampilkan): ', 'API key (hidden): ')).strip()
        if not key:
            err(L('key kosong, tidak disimpan', 'empty key, not saved'))
            return 2
        config.set_api_key(key)
        out(L('API key disimpan terenkripsi (DPAPI) untuk user Windows ini.', 'API key stored encrypted (DPAPI) for this Windows user.'))
        return 0
    err(L('pakai: ', 'usage: ') + 'piluzero config [show | set ' + L('KUNCI NILAI', 'KEY VALUE') + ' | key | key --clear]')
    return 2


def cmd_memory(args, _cfg) -> int:
    if args.action == 'add':
        r = store.mem_add(' '.join(args.rest))
        word = L('sudah ada', 'already there') if r.get('duplicate') else L('tersimpan', 'saved')
        out(word + L(f" ({r['notes']} catatan di {r['path']})", f" ({r['notes']} notes in {r['path']})"))
        return 0
    m = store.mem_read()
    out(m['text'] or L('(memori kosong)', '(memory is empty)'))
    err(c(m['path'], MUTED))
    return 0


def cmd_undo(args, _cfg) -> int:
    rid = args.id or store.latest_run('cli')
    if not rid:
        err(L('Tidak ada perubahan file dari CLI yang bisa dibatalkan.', 'No file changes from the CLI to undo.'))
        return 1
    try:
        r = store.undo(rid)
    except OSError as e:
        err(str(e))
        return 1
    for x in r['restored']:
        out(f"{x['action']}: {x['path']}")
    return 0


class _HelpFormat(argparse.RawDescriptionHelpFormatter):
    def add_usage(self, usage, actions, groups, prefix=None):
        return super().add_usage(usage, actions, groups, L('pemakaian: ', 'usage: ') if prefix is None else prefix)

    def _format_action(self, action):
        # The commands go straight under their heading, without argparse's extra "<command>" row.
        if isinstance(action, argparse._SubParsersAction):
            return ''.join(self._format_action(a) for a in action._get_subactions())
        return super()._format_action(action)


_ARG_ERRORS_ID = (
    (re.compile(r'^argument (\S+): invalid choice: (.*) \(choose from (.*)\)$'), r'argumen \1: pilihan \2 tidak dikenal (pilih salah satu: \3)'),
    (re.compile(r'^argument (\S+): invalid (\w+) value: (.*)$'), r'argumen \1: nilai \3 tidak valid'),
    (re.compile(r'^argument (\S+): expected one argument$'), r'argumen \1: butuh satu nilai'),
    (re.compile(r'^argument (\S+): (.*)$'), r'argumen \1: \2'),
    (re.compile(r'^the following arguments are required: (.*)$'), r'argumen ini wajib diisi: \1'),
    (re.compile(r'^unrecognized arguments: (.*)$'), r'argumen tidak dikenal: \1'),
)


class _Parser(argparse.ArgumentParser):
    """argparse with its error line in the CLI's language (subcommand parsers inherit it)."""

    def error(self, message):
        if cliui.LANG != 'en':
            for rx, repl in _ARG_ERRORS_ID:
                if rx.match(message):
                    message = rx.sub(repl, message)
                    break
        self.print_usage(sys.stderr)
        self.exit(2, f'{self.prog}: {L("galat", "error")}: {message}\n')


def build_parser():
    def parser_help(p):
        p.add_argument('-h', '--help', action='help', default=argparse.SUPPRESS, help=L('tampilkan bantuan ini lalu keluar', 'show this help and exit'))

    p = _Parser(
        prog='piluzero', add_help=False, formatter_class=_HelpFormat,
        usage='piluzero [' + L('perintah', 'command') + '] [' + L('opsi', 'options') + ']',
        description=L('PILUSZERO CLI — agen otonom Sang Penjaga di terminal.', 'PILUSZERO CLI — Sang Penjaga, the autonomous agent in your terminal.'),
        epilog=L('contoh:\n'
                 '  piluzero                                 ngobrol & beri tugas secara interaktif\n'
                 '  piluzero run "rapikan folder ini"        satu tugas lalu keluar\n'
                 '  piluzero run --mode turbo "perbaiki bug sampai node test.js lulus"\n'
                 '                                           turbo: semua aksi jalan otomatis tanpa tanya\n'
                 '  piluzero doctor --ping                   cek server model + uji model terpilih\n'
                 '  piluzero undo                            batalkan perubahan file dari tugas terakhir\n'
                 '  piluzero config set language en          tampilan dalam bahasa Inggris',
                 'examples:\n'
                 '  piluzero                                 chat and give tasks interactively\n'
                 '  piluzero run "tidy up this folder"       one task, then exit\n'
                 '  piluzero run --mode turbo "fix the bug until node test.js passes"\n'
                 '                                           turbo: every action runs without asking\n'
                 '  piluzero doctor --ping                   check model servers + test the chosen model\n'
                 '  piluzero undo                            undo the file changes of the last task\n'
                 '  piluzero config set language id          show everything in Indonesian'))
    p._optionals.title = L('opsi', 'options')
    parser_help(p)
    sub = p.add_subparsers(dest='command', title=L('perintah', 'commands'), metavar='<' + L('perintah', 'command') + '>')

    def add(name, help_text):
        sp = sub.add_parser(name, help=help_text, add_help=False, description=help_text, formatter_class=_HelpFormat)
        sp._optionals.title = L('opsi', 'options')
        sp._positionals.title = L('argumen', 'arguments')
        parser_help(sp)
        return sp

    def agent_opts(sp):
        sp.add_argument('--model', help=L('model / combo (mis. best-fast)', 'model / combo (e.g. best-fast)'))
        sp.add_argument('--endpoint', help=L('URL server model (mis. http://localhost:20128/v1)', 'model server URL (e.g. http://localhost:20128/v1)'))
        sp.add_argument('--mode', choices=['ask', 'auto', 'turbo'], help=L('Tanya / Auto / Turbo', 'Ask / Auto / Turbo'))
        sp.add_argument('--yes', '-y', action='store_true', help=L('izinkan semua aksi (sama dengan --mode turbo)', 'allow every action (same as --mode turbo)'))
        sp.add_argument('--cwd', help=L('folder kerja (path relatif mengarah ke sini)', 'work folder (relative paths point here)'))
        sp.add_argument('--show-reasoning', action='store_true', help=L('tampilkan jejak penalaran model', "show the model's reasoning"))

    agent_opts(add('chat', L('percakapan interaktif (bawaan)', 'interactive chat (default)')))
    r = add('run', L('jalankan satu tugas lalu keluar', 'run one task, then exit'))
    agent_opts(r)
    r.add_argument('task', nargs='*', help=L('tugasnya ("-" = baca dari stdin)', 'the task ("-" = read it from stdin)'))
    r.add_argument('--json', action='store_true', help=L('keluaran JSON (untuk skrip)', 'JSON output (for scripts)'))
    d = add('doctor', L('cek 9Router / Ollama / LM Studio + konfigurasi', 'check 9Router / Ollama / LM Studio + configuration'))
    d.add_argument('--json', action='store_true', help=L('keluaran JSON', 'JSON output'))
    d.add_argument('--ping', action='store_true', help=L('uji model terpilih dengan satu pesan pendek', 'test the chosen model with one short message'))
    cf = add('config', L('lihat / ubah konfigurasi CLI', 'show / change the CLI configuration'))
    cf.add_argument('action', nargs='?', choices=['show', 'set', 'key'])
    cf.add_argument('rest', nargs='*')
    m = add('memory', L('memori jangka panjang', 'long-term memory'))
    m.add_argument('action', nargs='?', choices=['show', 'add'])
    m.add_argument('rest', nargs='*')
    u = add('undo', L('batalkan perubahan file dari run CLI terakhir', 'undo the file changes of the last CLI run'))
    u.add_argument('id', nargs='?')
    s = add('serve', L('core headless untuk aplikasi desktop', 'headless core for the desktop app'))
    s.add_argument('--stdio', action='store_true', required=True)
    add('version', L('versi', 'version'))
    return p


def main(argv=None) -> int:
    argv = sys.argv[1:] if argv is None else argv
    if argv[:1] == ['serve']:
        # The desktop app's core: no screen, no language, nothing else to set up.
        args = build_parser().parse_args(argv)
        from .server import serve_stdio
        return serve_stdio()
    cfg = config.load()
    cliui.set_lang(cliui.detect_lang(cfg.get('language')))
    parser = build_parser()
    args = parser.parse_args(argv)
    global _COLOR, _COLOR_OUT
    _setup_streams()
    _COLOR = _enable_color(sys.stderr)
    _COLOR_OUT = _enable_color(sys.stdout)
    if args.command == 'version':
        import platform
        out(f'PILUSZERO Core {__version__} (Python {platform.python_version()}, {sys.executable})')
        return 0
    if args.command is None:
        args = parser.parse_args(['chat'] + argv)
    handler = {'chat': cmd_chat, 'run': cmd_run, 'doctor': cmd_doctor, 'config': cmd_config, 'memory': cmd_memory, 'undo': cmd_undo}[args.command]
    try:
        return handler(args, cfg)
    except KeyboardInterrupt:
        return 130
