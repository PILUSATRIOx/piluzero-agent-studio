"""Helper for tests/core-parity.js: evaluates the Python side of every case it receives on stdin."""
import json
import os
import sys

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), '..'))

from piluzero_core import agent, protocol  # noqa: E402
from piluzero_core.prompt import system_block  # noqa: E402


def run(case):
    fn, a = case['fn'], case.get('args') or []
    if fn == 'parseCalls':
        return protocol.parse_calls(a[0])
    if fn == 'findTruncated':
        return protocol.find_truncated(a[0])
    if fn == 'stripTags':
        return protocol.strip_tags(a[0], bool(a[1]))
    if fn == 'parseEditBlocks':
        return protocol.parse_edit_blocks(a[0], a[1])
    if fn == 'parseTodo':
        return protocol.parse_todo(a[0])
    if fn == 'trimBody':
        return protocol.trim_body(a[0])
    if fn == 'isTrue':
        return protocol.is_true(a[0])
    if fn == 'notWritten':
        return bool(agent.NOT_WRITTEN_RE.search(a[0]))
    if fn == 'plainBody':
        return protocol.plain_body(a[0], a[1], a[2])
    if fn == 'decodeEntities':
        return protocol.decode_entities(a[0])
    if fn == 'computer':
        return agent.asked_about_computer(a[0])
    if fn == 'remember':
        return agent.asked_to_remember(a[0])
    if fn == 'leak':
        return agent.LEAK_RE.search(a[0]) is not None
    if fn == 'claim':
        return agent.claims_success(a[0])
    if fn == 'intent':
        return agent.announces_intent(*a)
    if fn == 'writeClaim':
        return agent.claims_write(a[0])
    if fn == 'askWrite':
        return agent.asks_write(a[0])
    if fn == 'tagOnly':
        return agent.tag_only(a[0])
    if fn == 'askRun':
        return agent.asks_run(a[0])
    if fn == 'ranCommand':
        return agent.ran_command(a[0])
    if fn == 'fileWork':
        return agent.file_work(a[0])
    if fn == 'memorySettled':
        return agent.memory_settled(a[0])
    if fn == 'rememberNote':
        return agent.remember_note(a[0])
    if fn == 'writeDenied':
        return agent.write_denied(a[0])
    if fn == 'cmdKey':
        return agent.cmd_key(a[0])
    if fn == 'failedLine':
        return agent.failed_line(a[0])
    if fn == 'trackFailures':
        cmd, other = agent.track_failures(a[0], a[1])
        return {'cmd': cmd, 'other': other}
    if fn == 'constants':
        return {'NUDGE_MARK': agent.NUDGE_MARK, 'RESULT_MARK': agent.RESULT_MARK, 'NO_TOOL': agent.NO_TOOL,
                'LEAK_NUDGE': agent.LEAK_NUDGE, 'LEAK_SHOWN': agent.LEAK_SHOWN,
                'CLAIM_NUDGE': agent.claim_nudge(a[0] if a else []), 'EMPTY_NUDGE': agent.EMPTY_NUDGE,
                'REASONING_ONLY': agent.REASONING_ONLY, 'INTENT_NUDGE': agent.INTENT_NUDGE, 'INTENT_MAX': agent.INTENT_MAX,
                'WRITE_NUDGE': agent.WRITE_NUDGE, 'WRITE_WARN': agent.WRITE_WARN, 'RUN_NUDGE': agent.RUN_NUDGE, 'AGAIN': [agent.WRITE_MAX, agent.WRITE_AGAIN, agent.RUN_MAX, agent.RUN_AGAIN], 'RUN_WARN': agent.RUN_WARN, 'MEM_WARN': agent.MEM_WARN, 'MEM_SAVED': agent.MEM_SAVED}
    if fn == 'transient':
        return agent.TRANSIENT_RE.search(a[0]) is not None
    if fn == 'thinkBlocks':
        return protocol.parse_think_blocks(a[0])
    if fn == 'compactContext':
        msgs = a[0]
        saved = agent.compact_context(msgs)
        return {'saved': saved, 'msgs': msgs}
    if fn == 'systemBlock':
        o = a[1]
        return system_block(a[0], enabled=o['enabled'], perms=o['perms'], info=o['info'], mode=o['mode'])
    raise ValueError('unknown fn ' + fn)


def main():
    data = json.loads(sys.stdin.buffer.read().decode('utf-8', 'surrogatepass'))
    out = []
    for case in data:
        try:
            out.append({'ok': True, 'value': run(case)})
        except Exception as e:  # reported as a mismatch by the JS side
            out.append({'ok': False, 'error': f'{type(e).__name__}: {e}'})
    sys.stdout.buffer.write(json.dumps(out, ensure_ascii=True).encode('ascii'))


if __name__ == '__main__':
    main()
