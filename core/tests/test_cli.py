"""The `piluzero` CLI as a user runs it: a real process, its own config, real files, undo."""
import json
import os
import shutil
import subprocess
import sys
import tempfile
import unittest

import _util

LAUNCHER = os.path.join(_util.CORE, 'piluzero.py')


class CliTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.mock = _util.MockModels()

    @classmethod
    def tearDownClass(cls):
        cls.mock.close()

    def setUp(self):
        self.tmp = tempfile.mkdtemp(prefix='pz-cli-')
        self.ws = os.path.join(self.tmp, 'proyek')
        os.makedirs(self.ws)
        self.env = dict(os.environ, APPDATA=os.path.join(self.tmp, 'appdata'), PILUZERO_ENDPOINT=self.mock.url.replace('/chat/completions', ''),
                        PILUZERO_MODEL='cli', PYTHONIOENCODING='utf-8')
        self.env.pop('PILUZERO_API_KEY', None)
        self.env.pop('PILUZERO_MODE', None)

    def tearDown(self):
        shutil.rmtree(self.tmp, ignore_errors=True)

    def cli(self, *args, stdin=None):
        return subprocess.run([sys.executable, '-B', LAUNCHER, *args], cwd=self.ws, env=self.env, input=stdin, capture_output=True,
                              text=True, encoding='utf-8', timeout=60)

    def test_version_and_config(self):
        r = self.cli('version')
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertTrue(r.stdout.startswith('PILUZERO Core 1.1.0'))
        r = self.cli('config', 'set', 'maxTokens', '8000')
        self.assertEqual(r.returncode, 0, r.stderr)
        with open(os.path.join(self.env['APPDATA'], 'PILUZERO', 'core-config.json'), encoding='utf-8') as f:
            self.assertEqual(json.load(f)['maxTokens'], 8000)
        r = self.cli('config', 'show')
        self.assertIn('8000', r.stdout + r.stderr)

    def test_doctor_report_is_on_stdout(self):
        # `piluzero doctor > laporan.txt` must capture the report; a pipe gets no colour codes.
        self.env['PILUZERO_MODEL'] = 'json'
        r = self.cli('doctor', '--ping')
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertIn('konfigurasi CLI: endpoint ' + self.env['PILUZERO_ENDPOINT'], r.stdout)
        self.assertIn('uji model json: OK', r.stdout)
        self.assertIn('9Router', r.stdout)
        self.assertNotIn('\x1b[', r.stdout)
        self.assertEqual(r.stderr, '')

    def test_run_writes_a_real_file_and_undo_restores(self):
        r = self.cli('run', '--json', '--yes', 'tulis file hasil.txt')
        self.assertEqual(r.returncode, 0, r.stderr)
        res = json.loads(r.stdout)
        target = os.path.join(self.ws, 'hasil.txt')
        self.assertTrue(res['ok'])
        self.assertEqual(res['steps'], 1)
        self.assertEqual(res['content'], f'Selesai: pz_write {target} -> OK, 18 byte ditulis')
        with open(target, 'rb') as f:
            self.assertEqual(f.read(), 'halo dari CLI 🙂'.encode('utf-8'))
        self.assertNotIn('kunci', r.stderr)
        r = self.cli('undo')
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertFalse(os.path.exists(target))

    def test_without_permission_nothing_is_written(self):
        # No --yes, no terminal to ask: the write is refused, the agent reports it.
        r = self.cli('run', '--json', '--mode', 'ask', 'tulis file hasil.txt', stdin='')
        res = json.loads(r.stdout)
        self.assertIn('DITOLAK pengguna', res['content'])
        self.assertFalse(os.path.exists(os.path.join(self.ws, 'hasil.txt')))

    def test_task_from_stdin_and_error_exit_code(self):
        r = self.cli('run', '--json', '--yes', '-', stdin='tulis file hasil.txt')
        self.assertTrue(json.loads(r.stdout)['ok'])
        self.env['PILUZERO_MODEL'] = 'auth'
        r = self.cli('run', '--json', 'halo')
        self.assertEqual(r.returncode, 1)
        self.assertFalse(json.loads(r.stdout)['ok'])
        self.assertIn('HTTP 401', json.loads(r.stdout)['error'])


if __name__ == '__main__':
    unittest.main()
