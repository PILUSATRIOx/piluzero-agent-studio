import os
import shutil
import tempfile
import time
import unittest

import _util  # noqa: F401  (import path)
from piluzero_core import store
from piluzero_core.protocol import parse_calls
from piluzero_core.tools_local import LocalTools


class ToolsTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.mkdtemp(prefix='pz-tools-')
        self.ws = os.path.join(self.tmp, 'kerja')
        os.makedirs(self.ws)
        self._appdata = os.environ.get('APPDATA')
        os.environ['APPDATA'] = os.path.join(self.tmp, 'appdata')  # memory + checkpoints stay in the test folder
        self.asked = []

    def tearDown(self):
        if self._appdata is None:
            os.environ.pop('APPDATA', None)
        else:
            os.environ['APPDATA'] = self._appdata
        shutil.rmtree(self.tmp, ignore_errors=True)

    def tools(self, mode='turbo', answer=True, **kw):
        def confirm(title, detail, info):
            self.asked.append(info['kind'])
            return answer
        return LocalTools(workspace=self.ws, mode=mode, confirm=confirm, **kw)

    def run_tag(self, t, text, ctx=None):
        calls = parse_calls(text)
        self.assertEqual(len(calls), 1, text)
        return t.exec_call(calls[0], ctx if ctx is not None else {})

    def path(self, *p):
        return os.path.join(self.ws, *p)

    def read(self, *p):
        with open(self.path(*p), 'rb') as f:
            return f.read()

    # ---------------------------------------------------------------- bodies escaped by the model
    def test_escaped_body_is_written_as_code(self):
        t = self.tools()
        # The reply of a real model (9Router combo, 2026-12-12): primes.js did not run with the entities in it.
        self.run_tag(t, '<pz_write path="p.js">let s = 0;\nfor (let n = 2; n &lt; 9; n++) if (n % 2 &amp;&amp; n &gt; 3) s += n;\n</pz_write>')
        self.assertEqual(self.read('p.js'), b'let s = 0;\nfor (let n = 2; n < 9; n++) if (n % 2 && n > 3) s += n;')
        r = self.run_tag(t, '<pz_edit path="p.js">\n<<<<<<< SEARCH\nn &lt; 9\n=======\nn &lt;= 9\n>>>>>>> REPLACE\n</pz_edit>')
        self.assertIn('-> OK, 1 penggantian', r['model'])
        self.assertIn(b'n <= 9', self.read('p.js'))
        self.run_tag(t, '<pz_write path="h.html">&lt;!doctype html>\n&lt;h1>Halo&lt;/h1></pz_write>')
        self.assertEqual(self.read('h.html'), b'<!doctype html>\n<h1>Halo</h1>')
        self.assertEqual(parse_calls('<pz_cmd>cd a &amp;&amp; dir</pz_cmd>')[0]['body'], 'cd a && dir')

    def test_entities_that_are_meant_stay(self):
        t = self.tools()
        for name, body in {
            'a.html': '<p>Tom &amp; Jerry &lt;3</p>', 'b.js': "s.replace(/</g, '&lt;')", 'c.js': "s = s.replace('&amp;', 'dan')",
            'd.json': '{"t": "a &lt; b"}', 'e.md': 'Tulis &lt;div&gt; untuk kotak', 'f.py': 'x = a & b  # &lt;', 'g.txt': 'Tom &amp; Jerry',
        }.items():
            self.run_tag(t, f'<pz_write path="{name}">{body}</pz_write>')
            self.assertEqual(self.read(name).decode('utf-8'), body, name)

    # ---------------------------------------------------------------- files
    def test_write_read_edit(self):
        t = self.tools()
        r = self.run_tag(t, '<pz_write path="catatan/a.txt">\nhalo\ndunia 🙂\n</pz_write>')
        self.assertEqual(r['model'], f'pz_write {self.path("catatan", "a.txt")} -> OK, 15 byte ditulis')
        self.assertEqual(self.read('catatan', 'a.txt'), 'halo\ndunia 🙂'.encode('utf-8'))
        r = self.run_tag(t, '<pz_read path="catatan/a.txt"/>')
        # Lengths are counted like JavaScript (UTF-16): the emoji is 2.
        self.assertTrue(r['model'].startswith('pz_read catatan/a.txt -> 13 karakter, 2 baris\nhalo\ndunia 🙂'), r['model'])
        r = self.run_tag(t, '<pz_read path="catatan/a.txt" from="2" to="2"/>')
        self.assertEqual(r['model'], 'pz_read catatan/a.txt baris 2-2 dari 2\n    2| dunia 🙂')
        r = self.run_tag(t, '<pz_edit path="catatan/a.txt">\n<<<<<<< SEARCH\ndunia\n=======\nsemesta\n>>>>>>> REPLACE\n</pz_edit>')
        self.assertIn('-> OK, 1 penggantian', r['model'])
        self.assertEqual(self.read('catatan', 'a.txt'), 'halo\nsemesta 🙂'.encode('utf-8'))

    def test_edit_keeps_crlf_and_reports_problems(self):
        with open(self.path('w.txt'), 'wb') as f:
            f.write(b'satu\r\ndua\r\ndua\r\n')
        t = self.tools()
        r = self.run_tag(t, '<pz_edit path="w.txt">\n<<<<<<< SEARCH\nsatu\ndua\n=======\nSATU\nDUA\n>>>>>>> REPLACE\n</pz_edit>')
        self.assertIn('OK', r['model'])
        self.assertEqual(self.read('w.txt'), b'SATU\r\nDUA\r\ndua\r\n')
        r = self.run_tag(t, '<pz_edit path="w.txt">\n<<<<<<< SEARCH\ntidak ada\n=======\nx\n>>>>>>> REPLACE\n</pz_edit>')
        self.assertIn('-> ERROR: Blok 1: teks SEARCH tidak ditemukan persis', r['model'])
        with open(self.path('d.txt'), 'w') as f:
            f.write('x x')
        r = self.run_tag(t, '<pz_edit path="d.txt" old="x" new="y"/>')
        self.assertIn('ditemukan 2 kali', r['model'])
        r = self.run_tag(t, '<pz_edit path="d.txt" old="x" new="y" all="true"/>')
        self.assertIn('OK, 2 penggantian', r['model'])
        r = self.run_tag(t, '<pz_edit path="hilang.txt" old="x" new="y"/>')
        self.assertIn('ERROR', r['model'])

    def test_ls_find_grep_and_project_instructions(self):
        os.makedirs(self.path('src'))
        for name, text in (('src/app.js', 'const a = 1;\n// TODO rapikan\n'), ('src/b.txt', 'todo kecil'), ('AGENTS.md', 'Pakai tab, bukan spasi.')):
            with open(self.path(*name.split('/')), 'w', encoding='utf-8') as f:
                f.write(text)
        os.makedirs(self.path('node_modules', 'x'))
        with open(self.path('node_modules', 'x', 'skip.js'), 'w') as f:
            f.write('TODO tersembunyi')
        t = self.tools()
        ctx = {}
        r = self.run_tag(t, '<pz_ls path="."/>', ctx)
        self.assertIn('[DIR] src', r['model'])
        self.assertIn('[Instruksi proyek dari AGENTS.md', r['model'])
        self.assertIn('Pakai tab, bukan spasi.', r['model'])
        self.assertEqual(r['card']['output']['projectInstructions'], 'AGENTS.md')
        r = self.run_tag(t, '<pz_ls path="."/>', ctx)
        self.assertNotIn('[Instruksi proyek', r['model'])  # once per run
        r = self.run_tag(t, '<pz_find path="." pattern="*.js"/>')
        self.assertIn('app.js', r['model'])
        self.assertNotIn('skip.js', r['model'])
        r = self.run_tag(t, '<pz_grep path="." query="todo"/>')
        self.assertIn('-> 2 baris cocok', r['model'])
        r = self.run_tag(t, '<pz_grep path="." query="TODO" case="true" glob="*.js"/>')
        self.assertIn('-> 1 baris cocok', r['model'])
        self.assertIn('app.js:2: // TODO rapikan', r['model'])

    def test_missing_folder_error_reads_like_node(self):
        r = self.run_tag(self.tools(), '<pz_ls path="tidak-ada"/>')
        self.assertIn("ENOENT: no such file or directory, scandir", r['model'])

    # ---------------------------------------------------------------- approvals & permissions
    def test_modes_and_approvals(self):
        t = self.tools(mode='auto', answer=False)
        r = self.run_tag(t, '<pz_write path="a.txt">x</pz_write>')
        self.assertIn('DITOLAK pengguna', r['model'])
        self.assertFalse(os.path.exists(self.path('a.txt')))
        r = self.run_tag(t, '<pz_cmd>echo tidak</pz_cmd>')
        self.assertEqual(r['model'], 'pz_cmd echo tidak -> DITOLAK pengguna')
        self.assertEqual(self.asked, ['write', 'cmd'])
        t = self.tools(mode='ask', answer='always')
        self.run_tag(t, '<pz_write path="a.txt">1</pz_write>')
        self.run_tag(t, '<pz_write path="b.txt">2</pz_write>')
        self.assertEqual(self.asked.count('write'), 2)  # 'always' trusted the second one

    def test_permissions(self):
        t = self.tools(perms={'fileSystem': False, 'deviceControl': False, 'externalBrowser': False})
        self.assertIn('Izin Akses File & Folder dinonaktifkan', self.run_tag(t, '<pz_read path="a"/>')['model'])
        self.assertIn('Izin Operasi & Kontrol Device dinonaktifkan', self.run_tag(t, '<pz_cmd>dir</pz_cmd>')['model'])
        self.assertIn('Izin Browser & Internet dinonaktifkan', self.run_tag(t, '<pz_search>kopi</pz_search>')['model'])

    # ---------------------------------------------------------------- commands
    def test_commands(self):
        t = self.tools()
        r = self.run_tag(t, '<pz_cmd>echo héllo 🙂</pz_cmd>')
        self.assertTrue(r['model'].startswith('pz_cmd echo héllo 🙂 -> exit 0\n[stdout]\nhéllo 🙂'), r['model'])
        self.assertEqual(r['card']['input']['cwd'], self.ws)
        r = self.run_tag(t, '<pz_cmd>exit /b 3</pz_cmd>')
        self.assertIn('-> exit 3', r['model'])
        r = self.run_tag(t, '<pz_cmd shell="powershell">Write-Output (40+2)</pz_cmd>')
        self.assertIn('[stdout]\n42', r['model'])
        r = self.run_tag(t, '<pz_cmd>echo salah 1>&2</pz_cmd>')
        self.assertIn('[stderr]\nsalah', r['model'])
        with open(self.path('Café 🙂.txt'), 'w') as f:
            f.write('x')
        r = self.run_tag(t, '<pz_cmd>dir /b *.txt</pz_cmd>')  # internal command output is UTF-8 too
        self.assertIn('Café 🙂.txt', r['model'])
        r = self.run_tag(t, '<pz_cmd>echo "a & b" & echo 100%% ^& for %i in (1) do @echo %i</pz_cmd>')
        self.assertIn('"a & b"', r['model'])
        r = self.run_tag(t, '<pz_cmd>set /p X=tanya: </pz_cmd>')  # no stdin: ends instead of waiting
        self.assertIn('-> exit 1', r['model'])

    def test_command_timeout_kills_the_tree(self):
        t = self.tools()
        t0 = time.monotonic()
        r = self.run_tag(t, '<pz_cmd timeout="5">ping -n 30 127.0.0.1 >nul</pz_cmd>')
        self.assertIn('(Timeout (5 detik).)', r['model'])
        self.assertLess(time.monotonic() - t0, 15)

    def test_background_process(self):
        t = self.tools()
        r = self.run_tag(t, '<pz_cmd background="true" wait="1">echo mulai & ping -n 30 127.0.0.1 >nul</pz_cmd>')
        self.assertIn('-> proses #1', r['model'])
        self.assertIn('BERJALAN', r['model'])
        self.assertIn('mulai', r['model'])
        r = self.run_tag(t, '<pz_proc/>')
        self.assertIn('#1 pid', r['model'])
        r = self.run_tag(t, '<pz_proc id="1" action="stop"/>')
        self.assertIn('-> dihentikan', r['model'])
        self.assertIn('berhenti', r['model'])
        r = self.run_tag(t, '<pz_proc id="9"/>')
        self.assertIn('Proses #9 tidak ditemukan', r['model'])
        t.stop_all()

    # ---------------------------------------------------------------- memory & undo
    def test_memory_shared_file(self):
        t = self.tools()
        r = self.run_tag(t, '<pz_remember>suka   kopi\ntanpa gula</pz_remember>')
        self.assertIn('tersimpan (1 catatan', r['model'])
        r = self.run_tag(t, '<pz_remember>suka kopi tanpa gula</pz_remember>')
        self.assertIn('sudah ada di memori', r['model'])
        text = store.mem_read()['text']
        self.assertTrue(text.startswith('# Memori Sang Penjaga (PILUSZERO)'))
        self.assertIn(' · suka kopi tanpa gula\n', text)
        self.assertTrue(store.memory_file().startswith(os.environ['APPDATA']))

    def test_checkpoints_and_undo(self):
        with open(self.path('lama.txt'), 'w') as f:
            f.write('asli')
        t = self.tools()
        t.checkpoints.begin()
        self.run_tag(t, '<pz_write path="lama.txt">diubah</pz_write>')
        self.run_tag(t, '<pz_write path="lama.txt">diubah lagi</pz_write>')
        self.run_tag(t, '<pz_write path="baru.txt">baru</pz_write>')
        info = t.checkpoints.end()
        self.assertEqual(info['changes'], 2)
        rid = store.latest_run()
        self.assertEqual(rid, info['id'])
        res = store.undo(rid)
        self.assertEqual(self.read('lama.txt'), b'asli')
        self.assertFalse(os.path.exists(self.path('baru.txt')))
        self.assertEqual([x['action'] for x in res['restored']], ['dihapus (file baru dari agen)', 'dikembalikan'])
        self.assertIsNone(store.latest_run())
        with self.assertRaises(OSError):
            store.undo(rid)

    def test_command_new_files_undo(self):
        """Files a command creates are undone (v1.1.4 release run: ringkasan.txt written by PowerShell had no checkpoint);
        files it changes, folders it creates and dependency folders are left alone."""
        os.makedirs(self.path('sub'))
        os.makedirs(self.path('node_modules'))
        with open(self.path('lama.txt'), 'w') as f:
            f.write('asli')
        with open(self.path('sub', 'ada.txt'), 'w') as f:
            f.write('ada')
        t = self.tools()
        t.checkpoints.begin()
        r = self.run_tag(t, '<pz_cmd>echo isi> baru.txt & echo dua> sub\\baru2.txt & mkdir folderbaru & echo x> folderbaru\\x.txt'
                            ' & echo ubah> lama.txt & echo n> node_modules\\pkg.txt</pz_cmd>')
        self.assertEqual(r['card']['output']['exitCode'], 0, r['model'])
        self.assertEqual(r['card']['output']['newFiles'], sorted([self.path('baru.txt'), self.path('sub', 'baru2.txt')]))
        self.assertNotIn('newFiles', r['model'])  # the model's text is unchanged
        r = self.run_tag(t, '<pz_cmd>echo tidak ada file baru</pz_cmd>')
        self.assertNotIn('newFiles', r['card']['output'])
        self.run_tag(t, '<pz_write path="baru.txt">ditimpa lewat pz_write</pz_write>')  # already recorded as new
        info = t.checkpoints.end()
        self.assertEqual(info['changes'], 2)
        res = store.undo(info['id'])
        self.assertEqual([x['action'] for x in res['restored']], ['dihapus (file baru dari agen)'] * 2)
        self.assertFalse(os.path.exists(self.path('baru.txt')))
        self.assertFalse(os.path.exists(self.path('sub', 'baru2.txt')))
        self.assertEqual(self.read('lama.txt').strip(), b'ubah')
        self.assertEqual(self.read('sub', 'ada.txt'), b'ada')
        self.assertTrue(os.path.exists(self.path('folderbaru', 'x.txt')))
        self.assertTrue(os.path.exists(self.path('node_modules', 'pkg.txt')))

    def test_command_files_outside_a_run(self):
        t = self.tools()
        r = self.run_tag(t, '<pz_cmd>echo isi> baru.txt</pz_cmd>')
        self.assertNotIn('newFiles', r['card']['output'])
        self.assertTrue(os.path.exists(self.path('baru.txt')))
        self.assertIsNone(store.latest_run())

    def test_list_tree_limits(self):
        from unittest import mock
        deep = self.path('a', 'b', 'c', 'd')
        os.makedirs(deep)
        before = store.list_tree(self.ws)
        self.assertTrue(before[2])
        for p in (self.path('a', 'b', 'c', 'tiga.txt'), os.path.join(deep, 'empat.txt')):
            with open(p, 'w') as f:
                f.write('x')
        # folders more than TREE_DEPTH levels down are not opened
        self.assertEqual(store.new_files(before, self.ws), [self.path('a', 'b', 'c', 'tiga.txt')])
        # a listing that is not complete (before or after) records nothing
        with mock.patch.object(store, 'TREE_MAX', 3):
            small = store.list_tree(self.ws)
            self.assertFalse(small[2])
            self.assertEqual(store.new_files(small, self.ws), [])
        with mock.patch.object(store, 'TREE_MAX', 4):  # the listing after has 5 entries
            self.assertEqual(store.new_files(before, self.ws), [])
        # more new files than NEW_FILES_MAX (a generator or an install) records nothing
        with mock.patch.object(store, 'NEW_FILES_MAX', 0):
            self.assertEqual(store.new_files(before, self.ws), [])
        # a work folder that could not be listed records nothing
        self.assertEqual(store.new_files(store.list_tree(self.path('tidak-ada')), self.path('tidak-ada')), [])


class WebSearchTest(unittest.TestCase):
    """Random results from a throttling search engine never reach the agent (seen on Bing, 2026-12-06)."""

    @staticmethod
    def page(*items):
        return '<ol>' + ''.join(f'<li class="b_algo"><h2><a href="{u}">{t}</a></h2><p>{s}</p></li>' for t, u, s in items) + '</ol>'

    def search(self, query, html):
        from unittest import mock
        from piluzero_core import web
        with mock.patch.object(web, 'fetch_text', lambda url, timeout: (200, url, 'text/html', html, len(html))):
            return web.web_search(query)

    def test_random_results_are_refused(self):
        junk = self.page(('AZLyrics - Song Lyrics', 'https://www.azlyrics.com/', 'lirik lagu'),
                         ('iLovePDF', 'https://www.ilovepdf.com/', 'Online PDF tools'), ('Poki', 'https://poki.com/', 'Free online games'))
        with self.assertRaises(OSError) as e:
            self.search('electron shell trashItem', junk)
        self.assertIn('Tidak ada hasil yang cocok dengan "electron shell trashItem"', str(e.exception))
        self.assertIn('pz_fetch', str(e.exception))

    def test_mostly_random_keeps_only_related(self):
        html = self.page(('shell | Electron', 'https://www.electronjs.org/docs/latest/api/shell', 'shell.trashItem(path)'),
                         ('AZLyrics', 'https://www.azlyrics.com/', 'lirik'), ('iLovePDF', 'https://www.ilovepdf.com/', 'pdf'))
        r = self.search('electron shell trashItem', html)
        self.assertEqual([x['url'] for x in r['results']], ['https://www.electronjs.org/docs/latest/api/shell'])

    def test_normal_results_are_kept_whole(self):
        from piluzero_core.web import relevant_results
        res = [{'title': 'Kopi Nusantara', 'url': 'https://kopi.example/', 'snippet': 'Harga mulai Rp 25.000'},
               {'title': 'Hasil Kedua', 'url': 'https://kedua.example/', 'snippet': 'cuplikan dua'}]
        self.assertEqual(relevant_results('harga kopi PILUSZERO', res), res)
        self.assertEqual(relevant_results('AI', res), res)  # no word of 3+ letters: nothing to compare
        self.assertEqual(relevant_results('KOPI', res[1:] + res[:1]), res[1:] + res[:1])
        self.assertIsNone(relevant_results('emas antam', res))


if __name__ == '__main__':
    unittest.main()
