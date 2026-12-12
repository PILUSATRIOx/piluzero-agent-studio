"""The PILUSZERO tool-tag protocol (model-agnostic: works with any chat model).

    Files    <pz_ls/> <pz_read/> <pz_find/> <pz_grep/> <pz_write> <pz_edit> <pz_trash/>
    System   <pz_cmd> (cmd / PowerShell / background) <pz_proc/> <pz_launch/>
    Internet <pz_search> <pz_fetch/>
    Agent    <pz_todo> (plan / checklist) <pz_remember> (long-term memory)
    Studio   <pz_studio action="…"> (desktop app only: runs in its window)

Every regular expression here is the JavaScript one, translated with JS character classes
(see jsutil) so a reply is parsed identically by the desktop UI and by the core.
"""
from __future__ import annotations

import re

from .jsutil import DOT, S, WS, js_slice, js_trim

KINDS = 'ls|read|write|edit|find|grep|trash|cmd|proc|launch|fetch|search|todo|remember|studio'
_F = re.I | re.A  # JS /i without the u flag: ASCII word boundaries, ASCII case folding

ATTR_VAL = '(?:"[^"]*"|\'[^\']*\'|[^' + WS + '"\'<>]+?(?=' + S + '|/?>))'
# Some models write the tags with a space after "<" or "</" (`< pz_edit path="…">` … `</ pz_edit>`): still a call.
TAG_RE = re.compile('<' + S + '*pz_(' + KINDS + ')\\b((?:' + S + '+[a-z_-]+' + S + '*=' + S + '*' + ATTR_VAL + ')*)'
                    + S + '*(?:/>|>([\\s\\S]*?)</' + S + '*pz_\\1' + S + '*>)', _F)
# `<pz_studio action="browser_open" url="…">` as the last thing of a reply, without "/>" or a closing tag: models do that
# with tools that need no body. The call is complete, so it is not a reply that was cut off.
BARE_RE = re.compile('(<' + S + '*pz_(?:ls|read|find|grep|proc|fetch|studio)\\b(?:' + S + '+[a-z_-]+' + S + '*=' + S + '*' + ATTR_VAL + ')+)'
                     + S + '*>(?=' + S + '*(?:\\Z|<' + S + '*pz_))', _F)
OPEN_TAG_RE = re.compile('<' + S + '*pz_(' + KINDS + ')\\b[^>]*>', _F)
ATTR_RE = re.compile('([a-z_-]+)' + S + '*=' + S + '*(?:"([^"]*)"|\'([^\']*)\'|([^' + WS + '"\'<>]+?)(?=' + S + '|/?>|\\Z))', _F)
EDIT_BLOCK_RE = re.compile('<{5,}[ \\t]*(?:SEARCH|CARI)[ \\t]*\\r?\\n([\\s\\S]*?)\\r?\\n={5,}[ \\t]*\\r?\\n([\\s\\S]*?)\\r?\\n?>{5,}[ \\t]*(?:REPLACE|GANTI)')
_INLINE_CODE_RE = re.compile('`[^`\\n]*`')
_STREAM_TAIL_RE = re.compile('<' + S + '*pz_[\\s\\S]*\\Z', _F)
_TRUNC_TAIL_RE = re.compile('<' + S + '*pz_(' + KINDS + ')\\b[\\s\\S]*\\Z', _F)
_EMPTY_FENCE_RE = re.compile('```[a-z]*' + S + '*```', _F)
_TODO_RE = re.compile('^(?:[-*]|[0-9]+[.)])?' + S + '*\\[([ xX✓✔~-])\\]' + S + '*(' + DOT + '+)\\Z')
_TODO_BULLET_RE = re.compile('^(?:[-*]|[0-9]+[.)])' + S + '*')
_IS_TRUE_RE = re.compile('(?:1|true|ya|yes)\\Z', _F)
_THINK_RE = re.compile('^<think>([\\s\\S]*?)</think>' + S + '*([\\s\\S]*)\\Z', _F)


LABELS = {
    'ls': 'daftar folder', 'read': 'baca file', 'write': 'tulis file', 'edit': 'edit file', 'find': 'cari file', 'grep': 'cari isi file',
    'trash': 'hapus ke Recycle Bin', 'cmd': 'perintah', 'proc': 'proses latar', 'launch': 'buka aplikasi', 'fetch': 'baca halaman web',
    'search': 'cari di web', 'todo': 'rencana kerja', 'remember': 'simpan memori',
    'studio': 'fitur studio',
}
# Tool-card ids the studio UI renders for each tag.
CARD = {
    'ls': 'pc_list_folder', 'read': 'pc_read_file', 'write': 'pc_write_file', 'edit': 'pc_edit_file', 'find': 'pc_find_files', 'grep': 'pc_search_text',
    'trash': 'pc_trash', 'cmd': 'pc_run_command', 'proc': 'pc_process', 'launch': 'pc_launch', 'fetch': 'web_fetch', 'search': 'web_search',
    'todo': 'agent_plan', 'remember': 'agent_memory', 'studio': 'studio_action',
}
READ_ONLY = {'ls', 'read', 'find', 'grep', 'fetch', 'search'}


def is_read_only(c) -> bool:
    return c['kind'] in READ_ONLY or (c['kind'] == 'proc' and (c['attrs'].get('action') or 'output') != 'stop')


def call_target(c) -> str:
    a = c['attrs']
    return a.get('path') or a.get('target') or a.get('url') or trim_body(c['body'])


def error_result(c, msg: str) -> dict:
    """What a failed tool call reports: a red card in the UI, the error text for the model."""
    target = call_target(c)
    return {'card': {'tool': CARD.get(c['kind']) or 'pc_' + c['kind'], 'input': {'target': target}, 'output': {'ok': False, 'error': msg}},
            'model': f"pz_{c['kind']} {target or ''} -> ERROR: {msg}"}


def decode_entities(s: str) -> str:
    return (str(s).replace('&quot;', '"').replace('&#39;', "'").replace('&lt;', '<')
            .replace('&gt;', '>').replace('&amp;', '&'))


def _str(v) -> str:
    return v if isinstance(v, str) else ('' if not v else str(v))


def close_bare(text) -> str:
    return BARE_RE.sub(lambda m: m.group(1) + '/>', _str(text))


# Some models escape the body as if the tag were XML (`n &lt; 2`): written as it is, the program does not run (seen with
# a real combo member). Undone only when the whole body is escaped: a raw "<" or "&" means the entities are meant, and so
# does an entity that stands inside a string, or in a file that is not code.
_ENTITY_RE = re.compile(r'&(?:lt|gt|amp|quot|#39);')
_CODE_FILE_RE = re.compile(r'\.(?:[cm]?[jt]sx?|py|ps1|psm1|bat|cmd|sh|c|h|cc|cpp|hpp|cs|java|kt|go|rs|php|rb|swift|sql|css|scss|vue|svelte|lua|r|dart)\Z', _F)
_MARKUP_FILE_RE = re.compile(r'\.(?:html?|xhtml|svg|xml)\Z', _F)
_MARKER_RE = re.compile(r'(^|\n)(?:<{5,}|={5,}|>{5,})[^\r\n]*')
_RAW_MARK_RE = re.compile(r'<|&(?!(?:lt|gt|amp|quot|#39);)')
_ESCAPED_EDIT_RE = re.compile(r'[ \t\r\n]*(?:&lt;){5,}[ \t]*(?:SEARCH|CARI)')
_ESCAPED_TAG_RE = re.compile(r'[ \t\r\n]*&lt;[!?/a-z]', _F)
_STRING_RE = re.compile(r'''(["'`])(?:\\[^\n]|(?!\1)[^\\\n])*\1''')


def plain_body(kind, path, body) -> str:
    b = _str(body)
    if kind not in ('write', 'edit', 'cmd') or not _ENTITY_RE.search(b):
        return b
    own = _MARKER_RE.sub(r'\1', b)  # without the marker lines of pz_edit
    if _RAW_MARK_RE.search(own):
        return b
    p = _str(path)
    escaped = (_ESCAPED_EDIT_RE.match(own)
               or (_MARKUP_FILE_RE.search(p) and _ESCAPED_TAG_RE.match(own))
               or ((kind == 'cmd' or _CODE_FILE_RE.search(p)) and _ENTITY_RE.search(_STRING_RE.sub('""', own))))
    return decode_entities(b) if escaped else b


def parse_calls(text) -> list:
    calls = []
    for m in TAG_RE.finditer(close_bare(text)):
        attrs = {}
        for a in ATTR_RE.finditer(m.group(2) or ''):
            val = a.group(2) if a.group(2) is not None else a.group(3) if a.group(3) is not None else a.group(4)
            attrs[a.group(1).lower().replace('-', '_')] = decode_entities(val)
        kind = m.group(1).lower()
        calls.append({'kind': kind, 'attrs': attrs, 'body': plain_body(kind, attrs.get('path'), m.group(3) if m.group(3) is not None else '')})
    return calls


def find_truncated(text):
    """A tag that was opened but never closed: the reply was cut off (usually Max Tokens).
    Tags only *mentioned* in prose (`<pz_cmd>`) are not calls."""
    rest = _INLINE_CODE_RE.sub('', TAG_RE.sub('', close_bare(text)))
    m = OPEN_TAG_RE.search(rest)
    if not m or m.group(0).endswith('/>'):
        return None
    kind = m.group(1).lower()
    closer = re.compile('</' + S + '*pz_' + kind + S + '*>', _F)
    return {'kind': kind, 'malformed': closer.search(rest[m.start():]) is not None, 'tag': js_slice(m.group(0), 0, 160)}


def strip_tags(text, streaming: bool = False) -> str:
    s = TAG_RE.sub('', close_bare(text))
    if streaming:
        s = _STREAM_TAIL_RE.sub('', s, count=1)  # hide a tag that is still being streamed
    else:
        s = _TRUNC_TAIL_RE.sub('', s, count=1)  # drop a truncated tag
    s = _EMPTY_FENCE_RE.sub('', s)  # code fences left empty after removing tags
    return js_trim(re.sub('\n{3,}', '\n\n', s))


def trim_body(s) -> str:
    s = _str(s)
    s = re.sub('^\\r?\\n', '', s, count=1)
    return re.sub('\\r?\\n' + S + '*\\Z', '', s, count=1)


def parse_edit_blocks(body, attrs=None) -> list:
    edits = [{'old': m.group(1), 'new': m.group(2)} for m in EDIT_BLOCK_RE.finditer(_str(body))]
    if not edits and attrs and attrs.get('old') is not None:
        edits.append({'old': attrs['old'], 'new': attrs['new'] if attrs.get('new') is not None else ''})
    return edits


def parse_todo(body) -> list:
    out = []
    for line in re.split('\\r?\\n', _str(body)):
        line = js_trim(line)
        if not line:
            continue
        m = _TODO_RE.match(line)
        if m:
            item = {'done': re.search('[xX✓✔]', m.group(1)) is not None, 'text': js_trim(m.group(2))}
        else:
            item = {'done': False, 'text': _TODO_BULLET_RE.sub('', line, count=1)}
        if item['text']:
            out.append(item)
    return out


def is_true(v) -> bool:
    return _IS_TRUE_RE.match(_str(v)) is not None


def parse_think_blocks(text) -> dict:
    t = _str(text)
    m = _THINK_RE.match(t)
    if m:
        return {'reasoning': js_trim(m.group(1)), 'content': js_trim(m.group(2))}
    return {'reasoning': '', 'content': t}
