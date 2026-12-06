"""The CLI screen: logo, languages, tool lines, answer rendering, status line (no real console needed)."""
import io
import os
import unittest

import _util  # noqa: F401  (import path)
from piluzero_core import cliui
from piluzero_core.agent import LEAK_SHOWN, REASONING_ONLY
from piluzero_core.protocol import CARD, LABELS


class Tty(io.StringIO):
    def isatty(self):
        return True


class CliUiTest(unittest.TestCase):
    def tearDown(self):
        cliui.set_lang('id')

    def test_logo_is_a_clean_block(self):
        self.assertEqual(len(cliui.LOGO), 6)
        self.assertEqual({len(r) for r in cliui.LOGO}, {69})  # P I L U S Z E R O
        # Only glyphs that exist in Consolas and Cascadia Mono.
        self.assertTrue(set(''.join(cliui.LOGO)) <= set('█╗╔═║╝╚ '))
        colored = cliui.logo_lines(cliui.Style(True))
        self.assertEqual([cliui.ANSI_RE.sub('', x) for x in colored], cliui.LOGO)
        self.assertTrue(colored[0].startswith('\x1b[38;2;210;90;56m█'))  # pure rust on the left
        self.assertIn('\x1b[38;2;226;172;59m█', ''.join(colored))        # pure gold on the right

    def test_language_choice(self):
        self.assertEqual(cliui.detect_lang('en'), 'en')
        self.assertEqual(cliui.detect_lang(' ID '), 'id')
        self.assertIn(cliui.detect_lang('auto'), ('id', 'en'))
        cliui.set_lang('en')
        self.assertEqual(cliui.t('step'), 'Step')
        self.assertEqual(cliui.tool_name('pc_run_command'), 'run')
        self.assertEqual(cliui.fmt_secs(2.25), '2.2 s')
        self.assertEqual(cliui.fmt_int(12345), '12,345')
        cliui.set_lang('id')
        self.assertEqual(cliui.t('step'), 'Langkah')
        self.assertEqual(cliui.tool_name('pc_run_command'), 'jalankan')
        self.assertEqual(cliui.fmt_secs(75), '1 mnt 15 dtk')
        self.assertEqual(cliui.fmt_int(12345), '12.345')

    def test_every_text_has_both_languages(self):
        for key, pair in cliui.T.items():
            self.assertEqual(len(pair), 2, key)
            self.assertTrue(pair[0] and pair[1], key)
        for kind, card in CARD.items():
            self.assertIn(card, cliui._TOOL_NAMES, kind)

    def test_agent_messages_in_english(self):
        cliui.set_lang('en')
        self.assertEqual(cliui.delta_text('Memverifikasi dengan data nyata dari komputer…'), 'Verifying with real data from this computer…')
        self.assertEqual(cliui.delta_text('Agen baru menyebutkan rencananya — memintanya langsung mengerjakan…'),
                         'The agent only announced its plan — asking it to do the work now…')
        self.assertEqual(cliui.delta_text('Provider gagal sementara (HTTP 503) — mencoba lagi 1/3 dalam 2 dtk…'),
                         'Provider failed temporarily (HTTP 503) — retry 1/3 in 2 s…')
        self.assertEqual(cliui.content_text('Teks.\n\n_Batas 30 langkah alat tercapai. Kirim "lanjutkan" untuk meneruskan._'),
                         'Teks.\n\n_Reached the limit of 30 tool steps. Send "continue" to go on._')
        self.assertNotIn(REASONING_ONLY, cliui.content_text(REASONING_ONLY))
        self.assertNotIn(LEAK_SHOWN, cliui.content_text(LEAK_SHOWN))
        self.assertEqual(cliui.approval_text('Sang Penjaga ingin menjalankan perintah OS:'), 'Sang Penjaga wants to run an OS command:')
        cliui.set_lang('id')
        self.assertEqual(cliui.delta_text('Rencana belum tuntas — melanjutkan…'), 'Rencana belum tuntas — melanjutkan…')
        self.assertEqual(cliui.content_text('_Dihentikan._'), '_Dihentikan._')

    def test_step_words_use_the_tool_line_words(self):
        self.assertEqual(cliui.step_words('daftar folder + cari file (paralel)'), 'lihat folder + cari file (paralel)')
        cliui.set_lang('en')
        self.assertEqual(cliui.step_words('daftar folder + perintah'), 'list folder + run')
        self.assertEqual(cliui.step_words(LABELS['todo']), 'plan')

    def test_paths_are_short_and_hide_the_user_folder(self):
        cwd = os.path.join(os.path.expanduser('~'), 'proyek')
        self.assertEqual(cliui.short_path(os.path.join(cwd, 'src', 'a.js'), cwd), os.path.join('src', 'a.js'))
        self.assertEqual(cliui.short_path('src\\a.js', cwd), os.path.join('src', 'a.js'))
        self.assertEqual(cliui.short_path('.', cwd), '(folder kerja)')
        other = os.path.join(os.path.expanduser('~'), 'Documents', 'x.txt')
        self.assertEqual(cliui.short_path(other, cwd), '~' + os.sep + os.path.join('Documents', 'x.txt'))

    def test_tool_lines(self):
        err = io.StringIO()
        ui = cliui.UI(err, io.StringIO(), False, False)
        act = cliui.Activity(ui, 'C:\\proyek', live=False)
        act.on_delta('Langkah 3 · perintah…', '')
        act.on_cards([{'tool': 'pc_run_command', 'input': {'command': 'node test.js'}, 'output': {'ok': False, 'exitCode': 1}},
                      {'tool': 'pc_edit_file', 'input': {'path': 'C:\\proyek\\src\\a.js'}, 'output': {'ok': True, 'replacements': 2}},
                      {'tool': 'pc_write_file', 'input': {'path': 'b.txt'}, 'output': {'ok': False, 'denied': True}},
                      {'tool': 'agent_plan', 'input': {}, 'output': {'ok': True, 'selesai': '1/2', 'rencana': ['[x] baca', '[ ] ubah']}}])
        act.on_delta('Langkah 3 · baca file…', '')  # same agent step: no new header
        act.on_delta('Langkah 5 · baca file…', '')  # the agent skipped 4 (a reminder turn): shown as step 2
        act.on_delta('Memverifikasi dengan data nyata dari komputer…', '')
        lines = err.getvalue().split('\n')
        self.assertEqual(lines[0], '  ▸ Langkah 1')
        self.assertEqual(lines[1], '  ┊ × jalankan      node test.js  exit 1')
        self.assertEqual(lines[2], '  ┊ √ edit file     src\\a.js  2 perubahan')
        self.assertEqual(lines[3], '  ┊ ! tulis file    b.txt  ditolak')
        self.assertEqual(lines[4], '  ┊ √ rencana       1/2 langkah selesai')
        self.assertEqual(lines[5:7], ['  ┊     [x] baca', '  ┊     [ ] ubah'])
        self.assertEqual(lines[7], '  ▸ Langkah 2')
        self.assertEqual(lines[8], '  · Memverifikasi dengan data nyata dari komputer…')

    def test_plan_shows_only_what_changed(self):
        err = io.StringIO()
        act = cliui.Activity(cliui.UI(err, io.StringIO(), False, False), 'C:\\p', live=False)
        plan = lambda *items: {'tool': 'agent_plan', 'input': {}, 'output': {'ok': True, 'selesai': 'x', 'rencana': list(items)}}
        act.on_cards([plan('[ ] a', '[ ] b')])
        act.on_cards([plan('[x] a', '[ ] b')])
        act.on_cards([plan('[x] a', '[ ] b', '[ ] c')])
        lines = [x for x in err.getvalue().split('\n') if '[' in x]
        self.assertEqual([x.split('  ')[-1].strip() for x in lines], ['[ ] a', '[ ] b', '[x] a', '[x] a', '[ ] b', '[ ] c'])

    def test_answer_panel_on_a_console_and_plain_in_a_pipe(self):
        text = '## Hasil\nBug ada di `src/a.js` dan **sudah** diperbaiki.\n\n- satu\n- dua\n\n```js\nconst x = 1;\n```'
        out, err = Tty(), io.StringIO()
        cliui.UI(err, out, False, False).answer(text, 'selesai dalam 1,0 dtk', 'abc123')
        shown = out.getvalue().split('\n')
        self.assertTrue(shown[1].startswith('── ● Sang Penjaga ─'))
        self.assertIn('  Hasil', shown)
        self.assertIn('  • satu', shown)
        self.assertIn('    const x = 1;', shown)
        self.assertNotIn('```', out.getvalue())
        self.assertIn('piluzero undo abc123', err.getvalue())
        out, err = io.StringIO(), io.StringIO()
        cliui.UI(err, out, False, False).answer(text, 'selesai', 'abc123')
        self.assertEqual(out.getvalue(), text + '\n')

    def test_colour_only_when_asked(self):
        out, err = Tty(), Tty()
        cliui.UI(err, out, True, True).answer('Pakai `x`.', 'f')
        self.assertIn('\x1b[38;2;226;172;59mx\x1b[0m', out.getvalue())
        out, err = Tty(), Tty()
        cliui.UI(err, out, False, False).answer('Pakai `x`.', 'f')
        self.assertNotIn('\x1b[', out.getvalue() + err.getvalue())

    def test_banner_frame_is_even(self):
        err = Tty()
        cliui.UI(err, Tty(), False, False).banner('1.2.3', 'best-fast', 'turbo', 'C:\\proyek', chat=True)
        rows = [r for r in err.getvalue().split('\n') if r.startswith(('╭', '│', '╰'))]
        self.assertEqual(len(rows), 5)
        self.assertEqual(len({cliui.text_width(r) for r in rows}), 1)
        self.assertIn('PILUSZERO // SANG PENJAGA', rows[0])
        self.assertIn('v1.2.3', rows[0])
        self.assertIn('TURBO · semua aksi otomatis tanpa tanya', err.getvalue())
        self.assertIn(cliui.LOGO[0], err.getvalue())

    def test_status_line_clears_itself(self):
        err = Tty()
        sp = cliui.Spinner(err, cliui.Style(False))
        sp.start()
        sp.set('berpikir…')
        sp.draw()
        self.assertIn('berpikir…', err.getvalue())
        cliui.write(err, 'baris\n')
        self.assertTrue(err.getvalue().endswith('\r\x1b[Kbaris\n'))
        sp.stop()
        self.assertIsNone(cliui._active)

    def test_markdown_wraps_without_losing_words(self):
        text = 'kata ' * 60
        lines = cliui.render_markdown(text, 40, cliui.Style(False))
        self.assertTrue(all(len(x) <= 40 for x in lines))
        self.assertEqual(' '.join(lines).split(), text.split())


if __name__ == '__main__':
    unittest.main()
