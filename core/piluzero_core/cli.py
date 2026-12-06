"""PILUZERO CLI — Sang Penjaga in the terminal.

    piluzero                         interactive chat with the autonomous agent
    piluzero run "tugas ..."         one task, prints the final answer (scripts: --json)
    piluzero doctor [--ping]         finds 9Router / Ollama / LM Studio, checks key and models
    piluzero config [show|set K V|key|key --clear]
    piluzero memory [show|add "..."] long-term memory (shared with the desktop app)
    piluzero undo [ID]               restores the files the last CLI run changed
    piluzero serve --stdio           headless JSON-RPC core for the desktop app
    piluzero version
"""
from __future__ import annotations

import argparse
import getpass
import json
import os
import queue
import sys
import threading
import time

from . import __version__, config, store, winapi
from .agent import Agent, run_parallel
from .jsutil import js_slice
from .llm import LLMError, chat
from .net import Cancelled, CancelToken
from .prompt import PERSONA
from .tools_local import LocalTools

PING_LIMIT_S = 150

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
    return f'\x1b[{code}m{text}\x1b[0m' if _COLOR else text


_COLOR_OUT = False


def co(text: str, code: str) -> str:
    """Colour for text written to stdout (which may be a file while stderr is the console)."""
    return f'\x1b[{code}m{text}\x1b[0m' if _COLOR_OUT else text


_out_lock = threading.Lock()


def err(text: str = '', end: str = '\n'):
    with _out_lock:
        sys.stderr.write(text + end)
        sys.stderr.flush()


def out(text: str = '', end: str = '\n'):
    with _out_lock:
        sys.stdout.write(text + end)
        sys.stdout.flush()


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
            err(c(f'  ditolak otomatis (bukan terminal interaktif; pakai --yes atau --mode turbo): {title}', '33'))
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
        try:
            err('')
            err(c('  ' + title, '1;33'))
            for line in str(detail).split('\n')[:14]:
                err('    ' + js_slice(line, 0, 200))
            prev = info.get('preview')
            if prev and info.get('kind') == 'write':
                err(c('    --- isi (awal) ---', '2'))
                for line in str(prev).split('\n')[:12]:
                    err(c('    ' + js_slice(line, 0, 200), '2'))
            ans = input(c('  Izinkan? [y] ya  [n] tidak  [s] selalu (sesi ini): ', '1')).strip().lower()
            slot['answer'] = 'always' if ans in ('s', 'selalu', 'a', 'always') else ('allow' if ans in ('y', 'ya', 'yes', 'iya') else False)
        except (EOFError, KeyboardInterrupt):
            slot['answer'] = False
            slot['ev'].set()
            raise KeyboardInterrupt from None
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
            err(c('  ' + str(e), '33'))

    def conn(self):
        cfg = dict(self.cfg)
        if self.args.endpoint:
            cfg['endpoint'] = self.args.endpoint
        cfg['model'] = self.model
        return config.conn_from(cfg, self.key)

    def info(self):
        return {'platform': sys.platform, 'user': winapi.user_name(), 'paths': winapi.user_paths(self.cwd), 'drives': winapi.list_drives()}

    def system_prompt(self):
        return PERSONA + '\n\nBalas dalam bahasa yang dipakai pengguna (bawaan: Bahasa Indonesia).' + f'\n\n[Execution Mode: {self.mode.upper()}]'

    def run(self, text: str, live: bool) -> dict:
        if not self.model:
            raise LLMError('Model belum dipilih. Jalankan `piluzero doctor` lalu `piluzero config set model <nama>` (mis. best-fast), atau pakai --model.')
        token = CancelToken()
        self.tools.mode = self.mode
        payload = [{'role': 'system', 'content': self.system_prompt()}] + self.history + [{'role': 'user', 'content': text}]
        state = {'printed': '', 'streaming': False, 'result': None, 'error': None}
        conn = self.conn()
        ctx = {'instructions': set()}

        def on_delta(content, reasoning):
            if state['streaming']:
                out('')
                state['streaming'] = False
            state['printed'] = ''
            err(c('  · ' + js_slice(str(content), 0, 160), '36'))

        def on_partial(make):
            if not live:
                return
            content, _r = make()
            p = state['printed']
            if content.startswith(p) and len(content) > len(p):
                out(content[len(p):], end='')
                state['printed'] = content
                state['streaming'] = True

        def on_cards(cards):
            for card in cards:
                o = card.get('output') or {}
                mark = c('ok ', '32') if o.get('ok') else c('X  ', '31')
                inp = card.get('input') or {}
                what = inp.get('path') or inp.get('command') or inp.get('url') or inp.get('query') or inp.get('target') or inp.get('note') or ''
                extra = ('  ' + js_slice(str(o.get('error')), 0, 140)) if o.get('error') else ''
                err(f"    {mark}{card.get('tool')}  {js_slice(str(what), 0, 120)}{extra}")

        agent = Agent(
            llm=lambda msgs, on_p, min_tokens: chat(conn, msgs, on_p, min_tokens=min_tokens, token=token,
                                                    on_fallback=lambda m: err(c(f'  · fallback otomatis ke {m}', '33')),
                                                    on_no_response=lambda m, sec: err(c(f'  · {m} belum mulai menjawab dalam {sec} detik, dikirim ulang', '33'))),
            execute=lambda calls, parallel: run_parallel(lambda call: self.tools.exec_call(call, ctx), calls, parallel),
            on_delta=on_delta, on_partial=on_partial, on_cards=on_cards, token=token,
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
        t.start()
        stopping = False
        while t.is_alive():
            try:
                self.approvals.serve_once(0.1)
            except KeyboardInterrupt:
                if stopping:  # second Ctrl+C: leave now
                    raise
                stopping = True
                err(c('\n  Menghentikan agen... (Ctrl+C lagi untuk keluar paksa)', '33'))
                token.cancel()
                self.approvals.deny_all()
        if state['streaming']:
            out('')
        if state['error'] is not None:
            raise state['error']
        res = state['result']
        res['streamed'] = state['printed']
        res['run'] = state.get('run')
        self.history += [{'role': 'user', 'content': text}, {'role': 'assistant', 'content': res['content']}]
        return res


def _print_result(res, live: bool, show_reasoning: bool):
    if show_reasoning and res.get('reasoning'):
        err(c('--- jejak penalaran ---', '2'))
        err(c(res['reasoning'], '2'))
        err(c('-----------------------', '2'))
    if not (live and res.get('streamed') and res['streamed'].strip() == res['content'].strip()):
        if live and res.get('streamed'):
            err(c('--- jawaban akhir ---', '2'))
        out(res['content'])
    run = res.get('run') or {}
    meta = f"model {res.get('usedModel') or '-'} · {res.get('steps', 0)} langkah alat"
    if run.get('changes'):
        meta += f" · {run['changes']} file berubah (batalkan: piluzero undo {run['id']})"
    err(c('  ' + meta, '2'))


def cmd_chat(args, cfg) -> int:
    s = Session(args, cfg)
    err(c(f'PILUZERO CLI {__version__} — Sang Penjaga', '1'))
    err(c(f'model {s.model or "(belum dipilih)"} · mode {s.mode.upper()} · folder {s.cwd}', '2'))
    err(c('Ketik pesan. Perintah: /model NAMA  /mode ask|auto|turbo  /baru  /memori  /undo  /keluar', '2'))
    while True:
        try:
            line = input(c('\nkamu > ', '1;35'))
        except (EOFError, KeyboardInterrupt):
            err('')
            return 0
        text = line.strip()
        if not text:
            continue
        if text.startswith('/'):
            cmd, _, arg = text.partition(' ')
            arg = arg.strip()
            if cmd in ('/keluar', '/exit', '/quit'):
                return 0
            if cmd in ('/baru', '/reset'):
                s.history = []
                err(c('  percakapan baru', '2'))
            elif cmd == '/model':
                if arg:
                    s.model = arg
                err(c(f'  model: {s.model or "(belum dipilih)"}', '2'))
            elif cmd == '/mode':
                if arg in ('ask', 'auto', 'turbo'):
                    s.mode = arg
                err(c(f'  mode: {s.mode.upper()}', '2'))
            elif cmd in ('/memori', '/memory'):
                out(store.mem_read()['text'] or '(memori kosong)')
            elif cmd == '/undo':
                rid = arg or store.latest_run('cli')
                if not rid:
                    err('  tidak ada perubahan file yang bisa dibatalkan')
                else:
                    r = store.undo(rid)
                    for x in r['restored']:
                        err(f"  {x['action']}: {x['path']}")
            else:
                err('  perintah: /model NAMA  /mode ask|auto|turbo  /baru  /memori  /undo  /keluar')
            continue
        try:
            err(c('Sang Penjaga >', '1;36'))
            res = s.run(text, live=True)
            _print_result(res, True, args.show_reasoning)
        except KeyboardInterrupt:
            err(c('  dihentikan', '33'))
        except (LLMError, OSError) as e:
            err(c('  Gagal: ' + str(e), '31'))
    return 0


def cmd_run(args, cfg) -> int:
    s = Session(args, cfg)
    task = ' '.join(args.task).strip()
    if task == '-':
        task = sys.stdin.read().strip()
    if not task:
        err('Tulis tugasnya: piluzero run "buat file ..."')
        return 2
    try:
        res = s.run(task, live=False)
    except KeyboardInterrupt:
        return 130
    except (LLMError, OSError) as e:
        if args.json:
            out(json.dumps({'ok': False, 'error': str(e)}, ensure_ascii=False))
        else:
            err(c('Gagal: ' + str(e), '31'))
        return 1
    finally:
        s.tools.stop_all()
    if args.json:
        out(json.dumps({'ok': True, 'content': res['content'], 'reasoning': res.get('reasoning') or '', 'usedModel': res.get('usedModel'),
                        'steps': res.get('steps', 0), 'run': res.get('run')}, ensure_ascii=False))
    else:
        _print_result(res, False, args.show_reasoning)
    return 0


def cmd_doctor(args, cfg) -> int:
    from .detect import detect
    try:
        key = config.api_key()
    except OSError:
        key = ''
    keys = {'9router': key, 'lmstudio': key} if key else {}
    results = detect(keys)
    if args.json:
        out(json.dumps(results, ensure_ascii=False, indent=2))
        return 0
    for r in results:
        if r['ok']:
            auth = 'tanpa key' if r['needsKey'] is False else ('key diterima' if r['keyAccepted'] else ('BUTUH KEY (piluzero config key)' if r['needsKey'] else 'auth tidak diketahui'))
            out(co(f"{r['name']:<10}", '1') + co(' berjalan', '32') + f"  {r['baseUrl']}  {r['total']} model  {r['ms']} ms  {auth}")
            ids = [m['id'] for m in r['models'] if not m.get('embedding')][:12]
            if ids:
                out('           ' + ', '.join(ids) + (' ...' if r['total'] > len(ids) else ''))
        else:
            out(co(f"{r['name']:<10}", '1') + co(' tidak aktif', '2') + f"  {r['baseUrl']}  {r['error']}")
    out('')
    src = 'PILUZERO_API_KEY' if os.environ.get('PILUZERO_API_KEY') else ('tersimpan terenkripsi (DPAPI)' if cfg.get('apiKeyStored') else 'tidak ada')
    out(f"konfigurasi CLI: endpoint {cfg['endpoint']} · model {cfg['model'] or '(belum dipilih)'} · key {src} · mode {cfg['mode'].upper()}")
    if not cfg['model']:
        live = next((r for r in results if r['ok'] and r['total']), None)
        if live:
            out(co(f"pilih model, mis.: piluzero config set endpoint {live['baseUrl']}  lalu  piluzero config set model {live['models'][0]['id']}", '33'))
    if args.ping and cfg['model']:
        # Same path as the agent (streaming, re-sent once when the server does not start answering),
        # but never longer than PING_LIMIT_S in total: this is a quick check.
        t0 = time.monotonic()
        token = CancelToken()
        timer = threading.Timer(PING_LIMIT_S, token.cancel)
        timer.daemon = True
        timer.start()
        try:
            r = chat(config.conn_from(cfg, key), [{'role': 'user', 'content': 'Balas dengan satu kata: OK'}], None, stream=True, token=token,
                     on_no_response=lambda m, sec: out(co(f'  · {m} belum mulai menjawab dalam {sec} detik, dikirim ulang', '33')))
            out(co(f"uji model {cfg['model']}: OK ({int((time.monotonic() - t0) * 1000)} ms) -> {js_slice(r['content'].strip(), 0, 60)}", '32'))
        except Cancelled:
            out(co(f"uji model {cfg['model']}: GAGAL -> model tidak menjawab dalam {PING_LIMIT_S} detik", '31'))
            return 1
        except LLMError as e:
            out(co(f"uji model {cfg['model']}: GAGAL -> {e}", '31'))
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
            src = ' (env)' if k in config.ENV and os.environ.get(config.ENV[k]) else ('' if k in raw else ' (bawaan)')
            out(f'{k:<16} {v}{src}')
        key_src = 'PILUZERO_API_KEY (env)' if os.environ.get('PILUZERO_API_KEY') else ('tersimpan terenkripsi (DPAPI)' if raw.get('apiKey') else 'tidak ada')
        out(f"{'apiKey':<16} {key_src}")
        out(f"{'file':<16} {config.config_path()}")
        return 0
    if action == 'set':
        if len(args.rest) != 2 or args.rest[0] not in config.DEFAULTS:
            err('pakai: piluzero config set <' + '|'.join(config.DEFAULTS) + '> <nilai>')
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
            out('API key dihapus.')
            return 0
        key = sys.stdin.readline().strip() if not sys.stdin.isatty() else getpass.getpass('API key (tidak ditampilkan): ').strip()
        if not key:
            err('key kosong, tidak disimpan')
            return 2
        config.set_api_key(key)
        out('API key disimpan terenkripsi (DPAPI) untuk user Windows ini.')
        return 0
    err('pakai: piluzero config [show | set KUNCI NILAI | key | key --clear]')
    return 2


def cmd_memory(args, _cfg) -> int:
    if args.action == 'add':
        r = store.mem_add(' '.join(args.rest))
        out(('sudah ada' if r.get('duplicate') else 'tersimpan') + f" ({r['notes']} catatan di {r['path']})")
        return 0
    m = store.mem_read()
    out(m['text'] or '(memori kosong)')
    err(c(m['path'], '2'))
    return 0


def cmd_undo(args, _cfg) -> int:
    rid = args.id or store.latest_run('cli')
    if not rid:
        err('Tidak ada perubahan file dari CLI yang bisa dibatalkan.')
        return 1
    try:
        r = store.undo(rid)
    except OSError as e:
        err(str(e))
        return 1
    for x in r['restored']:
        out(f"{x['action']}: {x['path']}")
    return 0


def build_parser():
    p = argparse.ArgumentParser(prog='piluzero', description='PILUZERO CLI — agen otonom Sang Penjaga di terminal.')
    sub = p.add_subparsers(dest='command')

    def agent_opts(sp):
        sp.add_argument('--model', help='model / combo (mis. best-fast)')
        sp.add_argument('--endpoint', help='URL server model (mis. http://localhost:20128/v1)')
        sp.add_argument('--mode', choices=['ask', 'auto', 'turbo'], help='Tanya / Auto / Turbo')
        sp.add_argument('--yes', '-y', action='store_true', help='izinkan semua aksi (sama dengan --mode turbo)')
        sp.add_argument('--cwd', help='folder kerja (path relatif mengarah ke sini)')
        sp.add_argument('--show-reasoning', action='store_true', help='tampilkan jejak penalaran model')

    agent_opts(sub.add_parser('chat', help='percakapan interaktif'))
    r = sub.add_parser('run', help='jalankan satu tugas lalu keluar')
    agent_opts(r)
    r.add_argument('task', nargs='*', help='tugasnya ("-" = baca dari stdin)')
    r.add_argument('--json', action='store_true', help='keluaran JSON')
    d = sub.add_parser('doctor', help='cek 9Router / Ollama / LM Studio + konfigurasi')
    d.add_argument('--json', action='store_true')
    d.add_argument('--ping', action='store_true', help='uji model terpilih dengan satu pesan pendek')
    cf = sub.add_parser('config', help='lihat / ubah konfigurasi CLI')
    cf.add_argument('action', nargs='?', choices=['show', 'set', 'key'])
    cf.add_argument('rest', nargs='*')
    m = sub.add_parser('memory', help='memori jangka panjang')
    m.add_argument('action', nargs='?', choices=['show', 'add'])
    m.add_argument('rest', nargs='*')
    u = sub.add_parser('undo', help='batalkan perubahan file dari run CLI terakhir')
    u.add_argument('id', nargs='?')
    s = sub.add_parser('serve', help='core headless untuk aplikasi desktop')
    s.add_argument('--stdio', action='store_true', required=True)
    sub.add_parser('version', help='versi')
    return p


def main(argv=None) -> int:
    argv = sys.argv[1:] if argv is None else argv
    parser = build_parser()
    args = parser.parse_args(argv)
    if args.command == 'serve':
        from .server import serve_stdio
        return serve_stdio()
    global _COLOR, _COLOR_OUT
    _setup_streams()
    _COLOR = _enable_color(sys.stderr)
    _COLOR_OUT = _enable_color(sys.stdout)
    if args.command == 'version':
        import platform
        out(f'PILUZERO Core {__version__} (Python {platform.python_version()}, {sys.executable})')
        return 0
    cfg = config.load()
    if args.command is None:
        args = parser.parse_args(['chat'] + argv)
    handler = {'chat': cmd_chat, 'run': cmd_run, 'doctor': cmd_doctor, 'config': cmd_config, 'memory': cmd_memory, 'undo': cmd_undo}[args.command]
    try:
        return handler(args, cfg)
    except KeyboardInterrupt:
        return 130
