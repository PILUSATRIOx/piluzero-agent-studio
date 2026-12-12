"""How the PILUSZERO CLI looks in a terminal, in the PILUSZERO studio's own style.

The studio's colours (rust, gold, the guardian's neon eye), its "PILUSZERO // ..." headers, a block logo for the
interactive session, the agent's live activity (each step and tool in plain words, paths relative to the work
folder, a status line with a seconds counter while the model or a tool is busy) and the final answer in a panel.
Indonesian or English: picked from Windows (UI language or regional format), or set with
`piluzero config set language id|en` / PILUZERO_LANG.

Only symbols present in both Consolas and Cascadia Mono are used: conhost has no font fallback, so an emoji or a
check mark would show as an empty box there. Body text keeps the terminal's own colour (readable on light and dark
themes); brand colours are for accents. Colour and the status line are for a real console only; pipes and files
get plain text, so scripts and logs stay clean.
"""
from __future__ import annotations

import os
import re
import sys
import textwrap
import threading
import time
import unicodedata

from .agent import LEAK_SHOWN, REASONING_ONLY
from .protocol import CARD, LABELS

LOCK = threading.RLock()
_active = None  # the status line on screen: cleared before anything else is printed

# ---------------------------------------------------------------- PILUSZERO studio palette (24-bit colour)
RUST_RGB, GOLD_RGB, SHADOW_RGB = (210, 90, 56), (226, 172, 59), (150, 60, 35)
RUST = '38;2;210;90;56'
RUST_B = '1;' + RUST
GOLD = '38;2;226;172;59'
GOLD_B = '1;' + GOLD
EYE = '38;2;57;255;20'       # the guardian's neon eye
OK = '38;2;84;196;92'        # a green that reads on light and dark backgrounds
BAD = '38;2;232;78;64'
MUTED = '38;2;168;151;130'
LINE = '38;2;122;102;82'
BOLD = '1'

FRAMES = ('●∙∙', '∙●∙', '∙∙●', '∙●∙')
OK_MARK, FAIL_MARK, DENIED_MARK = '√', '×', '!'
LABEL_W = 13
WIDTH_CAP = 100  # columns used at most, so lines stay readable on wide terminals
ANSI_RE = re.compile('\x1b\\[[0-9;]*[A-Za-z]')

# ANSI-Shadow block letters (█ and double-line box drawing exist in Consolas and Cascadia Mono).
_LETTERS = [
    ['██████╗ ', '██╔══██╗', '██████╔╝', '██╔═══╝ ', '██║     ', '╚═╝     '],              # P
    ['██╗', '██║', '██║', '██║', '██║', '╚═╝'],                                           # I
    ['██╗     ', '██║     ', '██║     ', '██║     ', '███████╗', '╚══════╝'],              # L
    ['██╗   ██╗', '██║   ██║', '██║   ██║', '██║   ██║', '╚██████╔╝', ' ╚═════╝ '],       # U
    ['███████╗', '██╔════╝', '███████╗', '╚════██║', '███████║', '╚══════╝'],              # S
    ['███████╗', '╚══███╔╝', '  ███╔╝ ', ' ███╔╝  ', '███████╗', '╚══════╝'],              # Z
    ['███████╗', '██╔════╝', '█████╗  ', '██╔══╝  ', '███████╗', '╚══════╝'],              # E
    ['██████╗ ', '██╔══██╗', '██████╔╝', '██╔══██╗', '██║  ██║', '╚═╝  ╚═╝'],              # R
    [' ██████╗ ', '██╔═══██╗', '██║   ██║', '██║   ██║', '╚██████╔╝', ' ╚═════╝ '],       # O
]
LOGO = [''.join(letter[r] for letter in _LETTERS) for r in range(6)]

# ---------------------------------------------------------------- language
LANG = 'id'

T = {
    'tagline': ('agen otonom di terminal', 'autonomous agent in your terminal'),
    'not_set': ('(belum dipilih)', '(not set)'),
    'chat_tip': ('Ketik tugas atau pertanyaan · /bantuan daftar perintah · Ctrl+C menghentikan agen · /keluar',
                 'Type a task or a question · /help for commands · Ctrl+C stops the agent · /exit'),
    'mode_ask': ('TANYA · semua aksi minta izin (membaca bebas)', 'ASK · every action needs your OK (reading is free)'),
    'mode_auto': ('AUTO · ubah file & jalankan perintah minta izin', 'AUTO · file changes & commands need your OK'),
    'mode_turbo': ('TURBO · semua aksi otomatis tanpa tanya', 'TURBO · every action runs without asking'),
    'step': ('Langkah', 'Step'),
    'parallel': ('paralel', 'parallel'),
    'thinking': ('Sang Penjaga berpikir…', 'Sang Penjaga is thinking…'),
    'writing': ('Sang Penjaga menulis… {n} karakter', 'Sang Penjaga is writing… {n} chars'),
    'weighing': ('Sang Penjaga menimbang…', 'Sang Penjaga is reasoning…'),
    'denied': ('ditolak', 'denied'),
    'more_steps': ('… {n} langkah lagi', '… {n} more'),
    'work_folder': ('(folder kerja)', '(work folder)'),
    'in': (' di ', ' in '),
    'items': ('{n} item', '{n} items'),
    'lines_of': ('baris {r} dari {n}', 'lines {r} of {n}'),
    'lines': ('{n} baris', '{n} lines'),
    'results': ('{n} hasil', '{n} results'),
    'matching': ('{n} baris cocok', '{n} matching lines'),
    'none': ('tidak ada', 'none'),
    'bytes': ('{n} byte', '{n} bytes'),
    'changes': ('{n} perubahan', '{n} changes'),
    'to_bin': ('ke Recycle Bin', 'to the Recycle Bin'),
    'background': ('latar #{id}', 'background #{id}'),
    'running': ('berjalan', 'running'),
    'list': ('daftar', 'list'),
    'plan_done': ('{x} langkah selesai', '{x} steps done'),
    'already': ('sudah ada', 'already known'),
    'saved': ('tersimpan', 'saved'),
    'reasoning': ('jejak penalaran', 'reasoning'),
    'undo_hint': ('batalkan perubahan file: ', 'undo file changes: '),
    'undo_short': (' · batalkan: ', ' · undo: '),
    'done_in': ('selesai dalam {t}', 'done in {t}'),
    'tool_steps': ('{n} langkah alat', '{n} tool steps'),
    'no_tools': ('tanpa alat', 'no tools'),
    'files_changed': ('{n} file berubah', '{n} files changed'),
}
_TOOL_NAMES = {
    'pc_list_folder': ('lihat folder', 'list folder'), 'pc_read_file': ('baca file', 'read file'),
    'pc_write_file': ('tulis file', 'write file'), 'pc_edit_file': ('edit file', 'edit file'),
    'pc_find_files': ('cari file', 'find files'), 'pc_search_text': ('cari teks', 'search text'),
    'pc_trash': ('hapus', 'delete'), 'pc_run_command': ('jalankan', 'run'), 'pc_process': ('proses latar', 'background'),
    'pc_launch': ('buka', 'open'), 'web_fetch': ('baca web', 'read web'), 'web_search': ('cari di web', 'web search'),
    'agent_plan': ('rencana', 'plan'), 'agent_memory': ('ingat', 'remember'),
    'studio_action': ('fitur studio', 'studio feature'),
}
# What the agent reports while it works (shared with the desktop app, in Indonesian) in English.
_DELTA_EN = {
    'Merapikan format alat dari model…': 'Asking the model to rewrite its tool call as a PILUSZERO tag…',
    'Meminta jawaban akhir dari model…': 'Asking the model for its final answer…',
    'Memverifikasi dengan data nyata dari komputer…': 'Verifying with real data from this computer…',
    'Agen baru menyebutkan rencananya — memintanya langsung mengerjakan…': 'The agent only announced its plan — asking it to do the work now…',
    'Rencana belum tuntas — melanjutkan…': 'The plan is not finished yet — continuing…',
    'Menyimpan ke memori jangka panjang…': 'Saving to long-term memory…',
    'Memeriksa klaim berhasil terhadap hasil alat…': 'Checking the claimed success against the tool results…',
}
_RETRY_RE = re.compile('^Provider gagal sementara \\((.*)\\) — mencoba lagi (\\d+)/(\\d+) dalam (\\d+) dtk…$')
_CONTENT_EN = [
    ('_Dihentikan._', '_Stopped._'),
    ('_Agen berhenti: alat yang sama dipanggil berulang tanpa kemajuan. Coba beri instruksi yang lebih spesifik._',
     '_The agent stopped: the same tools were called again and again without progress. Try a more specific instruction._'),
    (REASONING_ONLY, '_The model sent no final answer, only a reasoning trace. Send your message again or pick another '
                     'model/combo. If its reasoning is long, raise maxTokens (piluzero config set maxTokens 16384)._'),
    (LEAK_SHOWN, '_The model sent a tool call in its own internal format (not a PILUSZERO tag), so nothing ran. Send your '
                 'message again, or pick another model/combo._'),
]
_LIMIT_RE = re.compile('_Batas (\\d+) langkah alat tercapai\\. Kirim "lanjutkan" untuk meneruskan\\._')
# Approval requests come from the tools in Indonesian.
_APPROVAL_EN = [
    ('Sang Penjaga ingin menulis file:', 'Sang Penjaga wants to write a file:'),
    ('Sang Penjaga ingin mengedit file:', 'Sang Penjaga wants to edit a file:'),
    ('Sang Penjaga ingin memindahkan ke Recycle Bin:', 'Sang Penjaga wants to move this to the Recycle Bin:'),
    ('Sang Penjaga ingin menjalankan proses latar belakang:', 'Sang Penjaga wants to start a background process:'),
    ('Sang Penjaga ingin menjalankan perintah OS:', 'Sang Penjaga wants to run an OS command:'),
    ('Sang Penjaga ingin membuka aplikasi / file:', 'Sang Penjaga wants to open an app / file:'),
    (' — MENIMPA file yang sudah ada', ' — OVERWRITES the existing file'), (' — file baru', ' — new file'),
    ('Direktori: ', 'Folder: '), (' penggantian · ', ' replacements · '),
]


def detect_lang(configured: str = '') -> str:
    """'id' or 'en': the configured one, else Indonesian when Windows is in Indonesian or set to the Indonesia
    region (many Indonesians run English Windows: en-ID), English everywhere else."""
    v = str(configured or '').strip().lower()
    if v in ('id', 'en'):
        return v
    try:
        import ctypes
        k = ctypes.windll.kernel32
        if (k.GetUserDefaultUILanguage() & 0x3FF) == 0x21:
            return 'id'
        buf = ctypes.create_unicode_buffer(85)
        if k.GetUserDefaultLocaleName(buf, 85):
            parts = buf.value.upper().split('-')
            if parts[0] == 'ID' or parts[-1] == 'ID':
                return 'id'
        return 'en'
    except (AttributeError, OSError, ImportError):
        return 'id' if os.environ.get('LANG', '').lower().startswith('id') else 'en'


def set_lang(lang: str):
    global LANG
    LANG = 'en' if lang == 'en' else 'id'


def t(key: str, **kw) -> str:
    pair = T[key]
    s = pair[1] if LANG == 'en' else pair[0]
    return s.format(**kw) if kw else s


def tool_name(tool: str) -> str:
    pair = _TOOL_NAMES.get(tool)
    if pair:
        return pair[1] if LANG == 'en' else pair[0]
    return tool.replace('pc_', '').replace('_', ' ') or 'alat'


def mode_text(mode: str) -> str:
    return t('mode_' + mode) if mode in ('ask', 'auto', 'turbo') else str(mode).upper()


def delta_text(text: str) -> str:
    if LANG != 'en':
        return text
    if text in _DELTA_EN:
        return _DELTA_EN[text]
    m = _RETRY_RE.match(text)
    if m:
        return f'Provider failed temporarily ({m.group(1)}) — retry {m.group(2)}/{m.group(3)} in {m.group(4)} s…'
    return text


def content_text(text: str) -> str:
    """The agent's own fixed notes in the chosen language (the model's words are left as they are)."""
    if LANG != 'en':
        return text
    for a, b in _CONTENT_EN:
        text = text.replace(a, b)
    return _LIMIT_RE.sub(lambda m: f'_Reached the limit of {m.group(1)} tool steps. Send "continue" to go on._', text)


def approval_text(text: str) -> str:
    if LANG != 'en':
        return text
    for a, b in _APPROVAL_EN:
        text = text.replace(a, b)
    return text


# Step labels from the agent (protocol.LABELS, e.g. "daftar folder") in this screen's words.
def step_words(labels: str) -> str:
    by_label = {v: CARD[k] for k, v in LABELS.items() if k in CARD}
    par = ' (paralel)'
    tail = ''
    if labels.endswith(par):
        labels, tail = labels[:-len(par)], f" ({t('parallel')})"
    return ' + '.join(tool_name(by_label[x]) if x in by_label else x for x in labels.split(' + ')) + tail


# ---------------------------------------------------------------- text measuring
def char_width(ch: str) -> int:
    if unicodedata.combining(ch) or ch in '​‌‍︎️':
        return 0
    return 2 if unicodedata.east_asian_width(ch) in ('W', 'F') else 1


def text_width(s: str) -> int:
    return sum(char_width(ch) for ch in ANSI_RE.sub('', s))


def clip(s: str, n: int) -> str:
    """At most n columns wide (plain text), ending with … when cut."""
    s = str(s)
    if text_width(s) <= n:
        return s
    out, w = [], 0
    for ch in s:
        cw = char_width(ch)
        if w + cw > max(0, n - 1):
            break
        out.append(ch)
        w += cw
    return ''.join(out) + '…'


def term_width(stream, default: int = 100) -> int:
    try:
        return max(40, os.get_terminal_size(stream.fileno()).columns)
    except (OSError, ValueError, AttributeError):
        return default


def one_line(s) -> str:
    return ' '.join(str(s or '').split())


def fmt_int(n) -> str:
    s = f'{int(n):,}'
    return s.replace(',', '.') if LANG == 'id' else s


def fmt_secs(s: float) -> str:
    if s < 60:
        v = f'{s:.1f}'
        return v.replace('.', ',') + ' dtk' if LANG == 'id' else v + ' s'
    m, sec = divmod(int(round(s)), 60)
    return f'{m} mnt {sec} dtk' if LANG == 'id' else f'{m} min {sec} s'


def short_path(p, cwd: str) -> str:
    """Relative to the work folder when inside it, ~ for the user's home: short, and no user name on screen."""
    p = str(p or '')
    if not p:
        return ''
    try:
        full = os.path.abspath(os.path.join(cwd, p))
        base = os.path.abspath(cwd)
        nf, nb = os.path.normcase(full), os.path.normcase(base)
        if nf == nb:
            return t('work_folder')
        if nf.startswith(nb.rstrip('\\/') + os.sep):
            return full[len(base.rstrip('\\/')) + 1:]
        return home_short(full)
    except (ValueError, TypeError, OSError):
        return p


def home_short(p: str) -> str:
    home = os.path.expanduser('~')
    try:
        if home and home != '~':
            full = os.path.abspath(p)
            nf, nh = os.path.normcase(full), os.path.normcase(home)
            if nf == nh or nf.startswith(nh.rstrip('\\/') + os.sep):
                return '~' + full[len(home.rstrip('\\/')):]
    except (ValueError, TypeError):
        pass
    return p


class Style:
    def __init__(self, on: bool):
        self.on = on

    def __call__(self, text: str, code: str) -> str:
        return f'\x1b[{code}m{text}\x1b[0m' if self.on and text and code else text

    def parts(self, parts) -> str:
        return ''.join(self(p, code) for p, code in parts)


def logo_lines(style: Style):
    """The block logo with the studio's rust → gold gradient; the letter shadows in dark rust."""
    if not style.on:
        return list(LOGO)
    cols = [x for row in LOGO for x, ch in enumerate(row) if ch == '█']
    lo, n = min(cols), max(1, max(cols) - min(cols))  # first block = pure rust, last block = pure gold
    out = []
    for row in LOGO:
        cells = []
        for x, ch in enumerate(row):
            if ch == '█':
                f = (x - lo) / n
                r, g, b = (round(a + (z - a) * f) for a, z in zip(RUST_RGB, GOLD_RGB))
                cells.append(f'\x1b[38;2;{r};{g};{b}m█')
            elif ch == ' ':
                cells.append(' ')
            else:
                cells.append('\x1b[38;2;{};{};{}m'.format(*SHADOW_RGB) + ch)
        out.append(''.join(cells) + '\x1b[0m')
    return out


def pause_active():
    """Hold the status line while the user answers a prompt; returns it so the caller can resume it."""
    with LOCK:
        sp = _active
        if sp is not None:
            sp.pause()
        return sp


def write(stream, text: str):
    with LOCK:
        if _active is not None:
            _active.clear()
        stream.write(text)
        stream.flush()


# ---------------------------------------------------------------- status line
class Spinner:
    """One status line at the bottom: what the agent is doing and for how long. Console only."""

    def __init__(self, stream, style: Style):
        self.stream = stream
        self.style = style
        self.text = ''
        self.phase = None
        self.since = time.monotonic()
        self.drawn = False
        self.paused = 0
        self.frame = 0
        self._stop = threading.Event()
        self._thread = None

    def start(self):
        global _active
        with LOCK:
            _active = self
        self._thread = threading.Thread(target=self._loop, daemon=True)
        self._thread.start()

    def set(self, text: str, phase=None):
        with LOCK:
            self.text = text
            if phase != self.phase:
                self.phase = phase
                self.since = time.monotonic()

    def _loop(self):
        while not self._stop.wait(0.12):
            self.draw()

    def draw(self):
        with LOCK:
            if self.paused or not self.text or self._stop.is_set():
                return
            self.frame += 1
            secs = int(time.monotonic() - self.since)
            frame = FRAMES[self.frame % len(FRAMES)]
            tail = (f' · {secs} dtk' if LANG == 'id' else f' · {secs}s') if secs >= 1 else ''
            text = clip(self.text + tail, term_width(self.stream) - 1 - 6)
            st = self.style
            dots = ''.join(st(ch, GOLD if ch == '●' else LINE) for ch in frame)
            self.stream.write('\r  ' + dots + ' ' + st(text, MUTED) + '\x1b[K')
            self.stream.flush()
            self.drawn = True

    def clear(self):
        with LOCK:
            if self.drawn:
                self.stream.write('\r\x1b[K')
                self.stream.flush()
                self.drawn = False

    def pause(self):
        with LOCK:
            self.paused += 1
            self.clear()

    def resume(self):
        with LOCK:
            self.paused = max(0, self.paused - 1)

    def stop(self):
        global _active
        self._stop.set()
        if self._thread is not None:
            self._thread.join(1)
            self._thread = None
        with LOCK:
            self.clear()
            if _active is self:
                _active = None


class NoSpinner:
    def start(self):
        pass

    def set(self, text, phase=None):
        pass

    def pause(self):
        pass

    def resume(self):
        pass

    def stop(self):
        pass


# ---------------------------------------------------------------- the screen
class UI:
    def __init__(self, err_stream=None, out_stream=None, err_color=False, out_color=False):
        self.err_stream = err_stream or sys.stderr
        self.out_stream = out_stream or sys.stdout
        self.e = Style(err_color)
        self.o = Style(out_color)
        self.err_tty = _isatty(self.err_stream)
        self.out_tty = _isatty(self.out_stream)
        # The status line rewrites itself with \r and ESC[K: only where the console understands them.
        self.can_spin = err_color

    def err(self, text: str = ''):
        write(self.err_stream, text + '\n')

    def out(self, text: str = ''):
        write(self.out_stream, text + '\n')

    def width(self, stream=None) -> int:
        return min(term_width(stream or self.err_stream), WIDTH_CAP)

    # -- session header
    def banner(self, version: str, model: str, mode: str, cwd: str, chat: bool = False):
        e = self.e
        folder = home_short(cwd)
        if not self.err_tty:
            self.err(f"PILUSZERO {version} · model {model or t('not_set')} · mode {mode.upper()} · folder {folder}")
            return
        w = max(50, self.width() - 1)
        if chat and w >= len(LOGO[0]) + 4:  # 2-column indent + a margin, so the logo never wraps
            self.err('')
            for line in logo_lines(e):
                self.err('  ' + line)
            self.err('  ' + e.parts([('●', EYE), (' ', ''), ('SANG PENJAGA', GOLD_B), ('  //  ', MUTED), (t('tagline'), MUTED)]))
            self.err('')
        inner = w - 2
        title = [(' ', ''), ('●', EYE), (' ', ''), ('PILUSZERO', RUST_B), (' // ', MUTED), ('SANG PENJAGA', GOLD_B), (' ', '')]
        ver = f' v{version} '
        fill = w - 4 - text_width(''.join(p for p, _ in title)) - len(ver)
        if fill < 1:
            ver, fill = '', max(1, w - 4 - text_width(''.join(p for p, _ in title)))
        self.err(e('╭─', RUST) + e.parts(title) + e('─' * fill, RUST) + e(ver, MUTED) + e('─╮', RUST))

        def row(label, parts):
            parts = [('  ' + label.ljust(8), MUTED)] + parts
            plain = ''.join(p for p, _ in parts)
            if text_width(plain) > inner:
                head = ''.join(p for p, _ in parts[:-1])
                last, code = parts[-1]
                parts = parts[:-1] + [(clip(last, max(4, inner - text_width(head))), code)]
                plain = ''.join(p for p, _ in parts)
            self.err(e('│', RUST) + e.parts(parts) + ' ' * max(0, inner - text_width(plain)) + e('│', RUST))

        mt = mode_text(mode)
        head, _, rest = mt.partition(' · ')
        row('model', [(model or t('not_set'), BOLD)])
        row('mode', [(head, GOLD_B), ((' · ' + rest) if rest else '', '')])
        row('folder', [(folder, '')])
        self.err(e('╰' + '─' * inner + '╯', RUST))
        if chat:
            self.err(e('  ' + t('chat_tip'), MUTED))

    # -- final answer
    def answer(self, text: str, footer: str, undo_id: str = '', reasoning: str = ''):
        text = content_text(text)
        e, o = self.e, self.o
        if reasoning:
            self.err(e('── ' + t('reasoning') + ' ' + '─' * 20, LINE))
            for line in reasoning.rstrip().split('\n'):
                self.err(e(line, MUTED))
        if not self.out_tty:
            # Pipes and files get the answer exactly as the model wrote it.
            self.out(text)
            self.err(footer + (t('undo_short') + f'piluzero undo {undo_id}' if undo_id else ''))
            return
        w = max(40, min(term_width(self.out_stream), WIDTH_CAP) - 1)
        title = [('── ', RUST), ('●', EYE), (' ', ''), ('Sang Penjaga', RUST_B), (' ', '')]
        self.out('')
        self.out(o.parts(title) + o('─' * max(2, w - text_width(''.join(p for p, _ in title))), RUST))
        self.out('')
        for line in render_markdown(text, w - 2, o):
            self.out(('  ' + line) if line else '')
        self.out('')
        self.out(o('─' * w, LINE))
        self.err('  ' + e('●', EYE) + ' ' + e(footer, MUTED))
        if undo_id:
            self.err('    ' + e(t('undo_hint'), MUTED) + e(f'piluzero undo {undo_id}', BOLD))


def _isatty(stream) -> bool:
    try:
        return bool(stream.isatty())
    except (AttributeError, ValueError):
        return False


# ---------------------------------------------------------------- live agent activity
class Activity:
    """Turns the agent's callbacks into readable lines on stderr (and the status line on a console)."""

    def __init__(self, ui: UI, cwd: str, live: bool):
        self.ui = ui
        self.cwd = cwd
        self.spinner = Spinner(ui.err_stream, ui.e) if (live and ui.can_spin) else NoSpinner()
        self.step = 0
        self.shown = 0
        self.batch_t0 = None
        self.plan = None
        self.calls = 0
        self._last_partial = 0.0

    def start(self):
        self.spinner.start()
        self.thinking()

    def stop(self):
        self.spinner.stop()

    def thinking(self):
        self.calls += 1
        self.spinner.set(t('thinking'), ('model', self.calls))

    def info(self, text: str, warn: bool = False):
        e = self.ui.e
        mark = e('  ! ', GOLD_B) if warn else e('  · ', LINE)
        self.ui.err(mark + e(clip(one_line(text), self.ui.width() - 5), GOLD if warn else MUTED))

    # Agent callbacks ---------------------------------------------------------
    def on_delta(self, content, _reasoning=None):
        text = one_line(content)
        m = re.match('^Langkah (\\d+) · (.+?)…?$', text)
        if m:
            n = int(m.group(1))
            if n != self.step:
                # The agent counts its own reminder turns too; the screen numbers only the steps it shows.
                self.step = n
                self.shown += 1
                e = self.ui.e
                self.ui.err(e('  ▸ ', GOLD_B) + e(f"{t('step')} {self.shown}", GOLD_B))
            self.batch_t0 = time.monotonic()
            self.spinner.set(f"{t('step')} {self.shown} · {step_words(m.group(2))}", ('tool', n, m.group(2)))
            return
        self.info(delta_text(text), text.startswith('Provider gagal sementara'))
        self.thinking()

    def on_partial(self, make):
        if isinstance(self.spinner, NoSpinner):
            return
        now = time.monotonic()
        if now - self._last_partial < 0.25:
            return
        self._last_partial = now
        content, reasoning = make()
        if str(content).strip():
            self.spinner.set(t('writing', n=fmt_int(len(content))), ('model', self.calls))
        elif str(reasoning).strip():
            self.spinner.set(t('weighing'), ('model', self.calls))

    def on_cards(self, cards):
        secs = time.monotonic() - self.batch_t0 if self.batch_t0 else 0.0
        self.batch_t0 = None
        for card in cards:
            self.tool_line(card, secs)
        self.thinking()

    # Lines ---------------------------------------------------------------------
    def tool_line(self, card, secs: float):
        e = self.ui.e
        card = card if isinstance(card, dict) else {}
        o = card.get('output') if isinstance(card.get('output'), dict) else {}
        inp = card.get('input') if isinstance(card.get('input'), dict) else {}
        tool = str(card.get('tool') or '')
        label = tool_name(tool)
        target, detail = describe(tool, inp, o, self.cwd)
        failed = not o.get('ok') and not o.get('denied')
        if o.get('denied'):
            mark, detail = e(DENIED_MARK, GOLD_B), t('denied')
        elif o.get('ok'):
            mark = e(OK_MARK, OK)
        else:
            mark = e(FAIL_MARK, BAD)
            if o.get('error') and tool != 'pc_run_command':
                detail = one_line(o.get('error'))
        if secs >= 0.5 and tool != 'agent_plan':
            detail = (detail + ' · ' if detail else '') + fmt_secs(secs)
        w = self.ui.width()
        lead = '  ┊ x ' + label.ljust(LABEL_W) + ' '
        room = w - 1 - text_width(lead)
        detail = clip(detail, max(12, room // 2)) if detail else ''
        target = clip(one_line(target), max(10, room - (text_width(detail) + 2 if detail else 0)))
        line = e('  ┊ ', LINE) + mark + ' ' + e(label.ljust(LABEL_W), BOLD) + ' ' + target
        if detail:
            line += '  ' + e(detail, BAD if failed else MUTED)
        self.ui.err(line)
        if tool == 'agent_plan' and isinstance(o.get('rencana'), list):
            self.plan_lines([str(x) for x in o['rencana']])

    def plan_lines(self, cur):
        e = self.ui.e
        prev = self.plan
        self.plan = cur
        if prev is not None and [x[4:] for x in prev] == [x[4:] for x in cur]:
            show = [x for x, y in zip(cur, prev) if x != y]
        else:
            show = cur
        w = self.ui.width()
        for item in show[:12]:
            done = item.startswith('[x]')
            box = e('[x]', OK) if done else e('[ ]', LINE)
            self.ui.err(e('  ┊   ', LINE) + '  ' + box + ' ' + _inline(clip(item[4:], w - 14), e))
        if len(show) > 12:
            self.ui.err(e('  ┊     ' + t('more_steps', n=len(show) - 12), LINE))


def describe(tool: str, inp: dict, o: dict, cwd: str):
    """(what the tool worked on, short result) in plain words."""
    def sp(x):
        return short_path(x, cwd)

    def n(x):
        return fmt_int(x) if isinstance(x, (int, float)) and not isinstance(x, bool) else ''

    ok = bool(o.get('ok'))
    here = ('', t('work_folder'))
    if tool == 'pc_list_folder':
        return sp(inp.get('path') or o.get('folder') or '.'), (t('items', n=n(o.get('total'))) if ok and n(o.get('total')) else '')
    if tool == 'pc_read_file':
        if not ok:
            return sp(inp.get('path')), ''
        rng = o.get('range')
        return sp(inp.get('path')), (t('lines_of', r=rng, n=n(o.get('lines'))) if rng else (t('lines', n=n(o.get('lines'))) if n(o.get('lines')) else ''))
    if tool == 'pc_find_files':
        where = sp(inp.get('path'))
        return str(inp.get('pattern') or '*') + ('' if where in here else t('in') + where), (t('results', n=n(o.get('found')) or '0') if ok else '')
    if tool == 'pc_search_text':
        where = sp(inp.get('path'))
        found = n(o.get('matches'))
        return '"' + str(inp.get('query') or '') + '"' + ('' if where in here else t('in') + where), ((t('matching', n=found) if found and found != '0' else t('none')) if ok else '')
    if tool == 'pc_write_file':
        return sp(inp.get('path') or o.get('path')), (t('bytes', n=n(o.get('bytes'))) if ok and n(o.get('bytes')) else '')
    if tool == 'pc_edit_file':
        return sp(inp.get('path') or o.get('path')), (t('changes', n=n(o.get('replacements'))) if ok and n(o.get('replacements')) else '')
    if tool == 'pc_trash':
        return sp(inp.get('path') or o.get('path')), (t('to_bin') if ok else '')
    if tool == 'pc_run_command':
        cmd = str(inp.get('command') or '').split('\n')[0]
        if inp.get('background'):
            return cmd, (t('background', id=o.get('id')) if o.get('id') is not None else '')
        code = o.get('exitCode')
        if o.get('error') and not ok and code is None:
            return cmd, one_line(o.get('error'))
        return cmd, (f'exit {code}' if code is not None else '')
    if tool == 'pc_process':
        what = (f"#{inp.get('id')} " if inp.get('id') else '') + str(inp.get('action') or '')
        return what.strip() or t('list'), (t('running') if o.get('running') else (f"exit {o.get('exitCode')}" if o.get('exitCode') is not None else ''))
    if tool == 'pc_launch':
        return str(inp.get('target') or ''), ''
    if tool == 'web_fetch':
        return str(inp.get('url') or ''), (f"HTTP {o.get('status')}" if o.get('status') else '')
    if tool == 'web_search':
        res = o.get('results')
        return '"' + str(inp.get('query') or '') + '"', (t('results', n=len(res)) if isinstance(res, list) else '')
    if tool == 'agent_plan':
        return (t('plan_done', x=o.get('selesai'))) if o.get('selesai') else '', ''
    if tool == 'agent_memory':
        return clip(one_line(inp.get('note')), 70), (t('already') if o.get('duplicate') else (t('saved') if ok else ''))
    return str(inp.get('path') or inp.get('command') or inp.get('url') or inp.get('query') or inp.get('target') or ''), ''


# ---------------------------------------------------------------- answer text
_FENCE_RE = re.compile('^\\s*(```|~~~)(.*)$')
_HEAD_RE = re.compile('^(#{1,6})\\s+(.*)$')
_BULLET_RE = re.compile('^(\\s*)([-*+])\\s+(.*)$')
_NUM_RE = re.compile('^(\\s*)(\\d+[.)])\\s+(.*)$')


def _inline(line: str, st: Style) -> str:
    if not st.on:
        return line
    line = re.sub('`([^`]+)`', lambda m: st(m.group(1), GOLD), line)
    return re.sub('\\*\\*([^*]+)\\*\\*', lambda m: st(m.group(1), BOLD), line)


def _wrap(text: str, width: int, first: str, rest: str):
    return textwrap.wrap(text, width=max(20, width), initial_indent=first, subsequent_indent=rest,
                         break_long_words=True, break_on_hyphens=False, drop_whitespace=True) or [first.rstrip()]


def render_markdown(text: str, width: int, st: Style):
    """The model's markdown as console lines: wrapped paragraphs, bullets, headings, code blocks kept as they are."""
    out = []
    in_code = False
    blank = False
    for raw in str(text or '').replace('\r\n', '\n').split('\n'):
        line = raw.rstrip()
        if _FENCE_RE.match(line):
            in_code = not in_code
            continue
        if in_code:
            step = max(20, width - 2)
            chunks = [line[i:i + step] for i in range(0, len(line), step)] or ['']
            out.extend('  ' + st(c, GOLD) for c in chunks)
            blank = False
            continue
        if not line.strip():
            if not blank and out:
                out.append('')
            blank = True
            continue
        blank = False
        if line.lstrip().startswith('|'):
            out.append(_inline(clip(line, width), st))
            continue
        m = _HEAD_RE.match(line)
        if m:
            out.extend(st(_inline(x, st), GOLD_B) for x in _wrap(m.group(2), width, '', ''))
            continue
        m = _BULLET_RE.match(line)
        if m:
            ind = ' ' * min(len(m.group(1)), 8)
            bullet = st('•', RUST) + ' ' if st.on else '• '
            out.extend(_inline(x, st).replace(ind + '• ', ind + bullet, 1) for x in _wrap(m.group(3), width, ind + '• ', ind + '  '))
            continue
        m = _NUM_RE.match(line)
        if m:
            ind = ' ' * min(len(m.group(1)), 8)
            num = m.group(2) + ' '
            out.extend(_inline(x, st) for x in _wrap(m.group(3), width, ind + num, ind + ' ' * len(num)))
            continue
        out.extend(_inline(x, st) for x in _wrap(line.strip(), width, '', ''))
    while out and out[-1] == '':
        out.pop()
    return out
