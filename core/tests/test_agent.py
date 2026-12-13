import threading
import time
import unittest

import _util  # noqa: F401  (import path)
from piluzero_core.agent import (EMPTY_NUDGE, MEM_SAVED, MEM_WARN, NO_TOOL, NUDGE_MARK, RESULT_MARK, RUN_AGAIN, RUN_MAX, RUN_NUDGE, RUN_WARN, WRITE_AGAIN, WRITE_MAX, WRITE_NUDGE, WRITE_WARN, Agent,
                                 run_parallel)
from piluzero_core.llm import LLMError
from piluzero_core.net import Cancelled, CancelToken


class FakeModel:
    """Scripted replies: str (content), dict (full answer) or an exception to raise."""

    def __init__(self, *replies, token=None):
        self.replies = list(replies)
        self.calls = []
        self.token = token

    def __call__(self, msgs, on_partial, min_tokens):
        if self.token is not None:
            self.token.check()  # like the real client: a cancelled call never reaches the server
        self.calls.append({'msgs': [dict(m) for m in msgs], 'min_tokens': min_tokens})
        r = self.replies.pop(0) if self.replies else 'selesai'
        if isinstance(r, BaseException):
            raise r
        if callable(r):
            r = r(msgs)
        out = r if isinstance(r, dict) else {'content': r, 'reasoning': ''}
        on_partial({'content': out.get('content', ''), 'reasoning': out.get('reasoning', '')})
        return dict(out, usedModel='fake')


class Host:
    def __init__(self, fail=False):
        self.batches = []
        self.fail = fail

    def __call__(self, calls, parallel):
        self.batches.append(([(c['kind'], dict(c['attrs'])) for c in calls], parallel))
        if self.fail:
            raise RuntimeError('jembatan putus')
        return [{'card': {'tool': 'pc_' + c['kind'], 'input': {}, 'output': {'ok': True}},
                 'model': f"pz_{c['kind']} {c['attrs'].get('path', '')} -> OK isi-{c['kind']}"} for c in calls]


class ScriptHost:
    """Scripted tool results, one (ok, model text) per call in order; extra calls succeed."""

    def __init__(self, results):
        self.results = list(results)

    def __call__(self, calls, parallel):
        out = []
        for c in calls:
            ok, model = self.results.pop(0) if self.results else (True, f"pz_{c['kind']} -> OK")
            out.append({'card': {'tool': 'pc_' + c['kind'], 'input': {}, 'output': {'ok': ok}}, 'model': model})
        return out


def make(model, host=None, **kw):
    events = {'delta': [], 'cards': [], 'partial': 0}
    a = Agent(llm=model, execute=host or Host(), on_delta=lambda c, r: events['delta'].append(c),
              on_partial=lambda mk: (mk(), events.__setitem__('partial', events['partial'] + 1)),
              on_cards=lambda cards: events['cards'].append(cards), retry_wait_ms=1, **kw)
    return a, events


USER = [{'role': 'system', 'content': 'Persona.'}, {'role': 'user', 'content': 'halo apa kabar'}]


def ask(text):
    return [{'role': 'system', 'content': 'Persona.'}, {'role': 'user', 'content': text}]


class AgentTest(unittest.TestCase):
    def test_plain_answer(self):
        m = FakeModel('Kabar baik.')
        a, ev = make(m)
        out = a.run(USER)
        self.assertEqual(out['content'], 'Kabar baik.')
        self.assertEqual(out['steps'], 0)
        self.assertEqual(out['usedModel'], 'fake')
        sys0 = m.calls[0]['msgs'][0]['content']
        self.assertTrue(sys0.startswith('Persona.'))
        self.assertIn('[PILUSZERO DESKTOP AGENT', sys0)
        self.assertEqual(m.calls[0]['min_tokens'], 8192)

    def test_system_block_inserted_when_missing(self):
        m = FakeModel('ok')
        a, _ = make(m)
        a.run([{'role': 'user', 'content': 'hai'}])
        self.assertEqual(m.calls[0]['msgs'][0]['role'], 'system')
        self.assertTrue(m.calls[0]['msgs'][0]['content'].startswith('[PILUSZERO DESKTOP AGENT'))

    def test_disabled_agent_adds_no_block(self):
        m = FakeModel('ok')
        a, _ = make(m, enabled=False)
        a.run(USER)
        self.assertEqual(m.calls[0]['msgs'][0]['content'], 'Persona.')
        self.assertEqual(m.calls[0]['min_tokens'], 0)

    def test_disabled_agent_is_one_plain_model_call(self):
        # Like the JS engine with the agent off: no tools run, no guard asks again, the reply is returned as is.
        m = FakeModel({'content': 'Sisa 100 GB. <pz_ls path="C:\\"/>', 'reasoning': 'r'})
        host = Host()
        a, ev = make(m, host, enabled=False)
        out = a.run(ask('tolong ingat ya, berapa ruang kosong di disk C:'))
        self.assertEqual(len(m.calls), 1)
        self.assertEqual(host.batches, [])
        self.assertEqual(out, {'content': 'Sisa 100 GB. <pz_ls path="C:\\"/>', 'reasoning': 'r', 'usedModel': 'fake', 'steps': 0})
        self.assertEqual(ev['partial'], 1)

    def test_tool_round_trip(self):
        m = FakeModel('Saya cek dulu.\n<pz_ls path="C:\\data"/>', 'Isinya: a, b.')
        host = Host()
        a, ev = make(m, host)
        out = a.run(ask('apa isi folder C:\\data'))
        self.assertEqual(out['content'], 'Isinya: a, b.')
        self.assertEqual(out['steps'], 1)
        self.assertEqual(host.batches, [([('ls', {'path': 'C:\\data'})], False)])
        self.assertEqual(ev['cards'], [[{'tool': 'pc_ls', 'input': {}, 'output': {'ok': True}}]])
        fed = m.calls[1]['msgs'][-1]['content']
        self.assertTrue(fed.startswith(RESULT_MARK))
        self.assertIn('pz_ls C:\\data -> OK isi-ls', fed)
        self.assertIn('putaran alat 2 dari maks 30; ini hitungan internal PILUSZERO, bukan langkah dari pengguna', fed)
        self.assertIn('Lanjutkan permintaan terakhir pengguna', fed)
        self.assertIn('[Langkah 1] Saya cek dulu.', out['reasoning'])
        self.assertTrue(any(d.startswith('Langkah 1 · ') for d in ev['delta']))

    def test_read_only_tools_run_in_parallel_writes_in_order(self):
        m = FakeModel('<pz_ls path="a"/><pz_read path="b"/><pz_write path="c">x</pz_write><pz_ls path="d"/>', 'beres')
        host = Host()
        a, _ = make(m, host)
        a.run(ask('rapikan folder a'))
        self.assertEqual([(len(b), p) for b, p in host.batches], [(2, True), (1, False), (1, False)])

    def test_guess_guard_verifies_computer_questions(self):
        m = FakeModel('Sisa ruang disk kamu sekitar 100 GB.', '<pz_cmd>wmic logicaldisk get freespace</pz_cmd>', 'Sisa 42 GB.')
        a, ev = make(m)
        out = a.run(ask('berapa ruang kosong di disk C:'))
        self.assertEqual(out['content'], 'Sisa 42 GB.')
        self.assertTrue(m.calls[1]['msgs'][-1]['content'].startswith(NUDGE_MARK))
        self.assertIn('Memverifikasi dengan data nyata dari komputer…', ev['delta'])

    def test_guess_guard_accepts_no_tool(self):
        m = FakeModel('Folder adalah wadah untuk file.', NO_TOOL)
        a, _ = make(m)
        out = a.run(ask('jelaskan apa itu folder'))
        self.assertEqual(out['content'], 'Folder adalah wadah untuk file.')

    def test_guess_guard_off_without_permissions(self):
        m = FakeModel('Tidak bisa melihat disk.')
        a, _ = make(m, perms={'fileSystem': False, 'externalBrowser': True, 'deviceControl': False})
        out = a.run(ask('berapa ruang kosong di disk C:'))
        self.assertEqual(len(m.calls), 1)
        self.assertEqual(out['content'], 'Tidak bisa melihat disk.')

    def test_attached_file_text_does_not_trigger_guard(self):
        m = FakeModel('Ringkasan: ...')
        a, _ = make(m)
        a.run(ask('ringkas ini\n\n[File: laporan.txt]\nfolder disk ram cpu'))
        self.assertEqual(len(m.calls), 1)

    BUG_TASK = ('Perbaiki bug di proyek ini: node test.js gagal. Cari penyebabnya di kode sumber lalu perbaiki '
                '(jangan ubah test.js) sampai node test.js menampilkan SEMUA TES PASS.')

    def test_intent_guard_makes_the_agent_act(self):
        # Seen with a real 9Router model on a task without "computer" words: it only announced its plan, 0 tools.
        from piluzero_core.agent import INTENT_NUDGE
        m = FakeModel('Saya akan memeriksa kode sumber untuk menemukan penyebabnya.', '<pz_read path="src\\ongkir.js"/>',
                      'Penyebabnya Math.floor; sudah kuganti Math.ceil.')
        host = Host()
        a, ev = make(m, host)
        out = a.run(ask(self.BUG_TASK))
        self.assertEqual(out['content'], 'Penyebabnya Math.floor; sudah kuganti Math.ceil.')
        self.assertEqual(out['steps'], 1)
        self.assertEqual(host.batches, [([('read', {'path': 'src\\ongkir.js'})], False)])
        self.assertEqual(m.calls[1]['msgs'][-1]['content'], NUDGE_MARK + INTENT_NUDGE)
        self.assertEqual(m.calls[1]['msgs'][-2], {'role': 'assistant', 'content': 'Saya akan memeriksa kode sumber untuk menemukan penyebabnya.'})
        self.assertIn('Agen baru menyebutkan rencananya — memintanya langsung mengerjakan…', ev['delta'])
        self.assertIn('[Agen baru menyebutkan rencananya tanpa mengerjakan — diminta langsung mengerjakan] Saya akan memeriksa', out['reasoning'])

    def test_promise_with_any_verb_is_pushed_when_nothing_ran(self):
        # The v1.2.0 check: 1 of 12 real runs ended after this single sentence, because "mereproduksi" was not a known verb.
        said = ('Saya akan mereproduksi kegagalan, menelusuri kode sumber yang terkait, memperbaiki akar masalah tanpa mengubah '
                '`test.js`, lalu menjalankan ulang pengujian sampai seluruh tes lulus.')
        m = FakeModel(said, '<pz_cmd>node test.js</pz_cmd>', 'SEMUA TES PASS.')
        host = Host()
        a, _ = make(m, host)
        out = a.run(ask(self.BUG_TASK))
        self.assertEqual(out['content'], 'SEMUA TES PASS.')
        self.assertEqual([b[0][0][0] for b in host.batches], ['cmd'])
        for reply in ('Siap bro, saya akan menjawab dengan santai.', 'Oke, aku akan memanggilmu bro.', 'I will be happy to help.', 'Let me know if you need more.'):
            m = FakeModel(reply)
            a, _ = make(m)
            self.assertEqual(a.run(ask('halo bro'))['content'], reply, reply)
            self.assertEqual(len(m.calls), 1, reply)

    def test_intent_guard_mid_run(self):
        # After some work the model stops at "next I will…": asked again, it really runs the test.
        m = FakeModel('<pz_edit path="src\\ongkir.js">x</pz_edit>', 'Bug sudah kuubah. Selanjutnya saya akan menjalankan node test.js.',
                      '<pz_cmd>node test.js</pz_cmd>', 'SEMUA TES PASS.')
        host = Host()
        a, _ = make(m, host)
        out = a.run(ask(self.BUG_TASK))
        self.assertEqual(out['content'], 'SEMUA TES PASS.')
        self.assertEqual([b[0][0][0] for b in host.batches], ['edit', 'cmd'])
        self.assertEqual(len(m.calls), 4)

    def test_waiting_for_a_result_is_not_an_answer(self):
        # Seen in the v1.2.0 check: the page was opened, then "Menunggu hasil pencarian dari formulir." and the end.
        m = FakeModel('<pz_studio action="browser_open" url="http://x"/>', 'Menunggu hasil pencarian dari formulir.',
                      '<pz_studio action="browser_type" ref="1">kopi</pz_studio>', 'Kodenya 2DVU8F.')
        host = Host()
        a, _ = make(m, host)
        out = a.run(ask('cari kopi robusta lewat formulirnya'))
        self.assertEqual(out['content'], 'Kodenya 2DVU8F.')
        self.assertEqual(len(m.calls), 4)

    def test_a_needed_step_left_undone_is_not_an_answer(self):
        # Seen in the v1.2.0 check: three searches, then this sentence, and "no tool needed" when asked about the file.
        said = 'Saya perlu membaca halaman rilis resmi untuk memverifikasi versi terbaru sebelum menyimpan hasilnya.'
        task = r'Cari di internet versi stabil terbaru Electron. Simpan ke C:\data\versi.txt dua baris.'
        host = Host()
        m = FakeModel('<pz_search>electron versi</pz_search>', said, NO_TOOL, NO_TOOL, '<pz_write path="versi.txt">VERSI=45.7.0</pz_write>', 'Tersimpan.')
        a, _ = make(m, host)
        self.assertEqual(a.run(ask(task))['content'], 'Tersimpan.')
        self.assertEqual([b[0][0][0] for b in host.batches], ['search', 'write'])
        # A model that never does it: the note tells the user, the sentence alone does not stand as the answer.
        m = FakeModel('<pz_search>electron versi</pz_search>', said, *[NO_TOOL] * 8)
        a, _ = make(m, Host())
        self.assertEqual(a.run(ask(task))['content'], said + '\n\n' + WRITE_WARN)

    def test_intent_guard_accepts_no_tool(self):
        m = FakeModel('Oke, saya akan buatkan contohnya: `print(1)` mencetak angka 1.', NO_TOOL)
        a, _ = make(m)
        out = a.run(ask('beri contoh print di python'))
        self.assertEqual(out['content'], 'Oke, saya akan buatkan contohnya: `print(1)` mencetak angka 1.')
        self.assertEqual(len(m.calls), 2)

    def test_intent_guard_asks_at_most_twice(self):
        m = FakeModel('Saya akan memeriksa file.', 'Saya akan memeriksa file.', 'Saya akan memeriksa filenya sekarang.', 'tidak dipanggil')
        a, _ = make(m)
        out = a.run(ask(self.BUG_TASK))
        self.assertEqual(len(m.calls), 3)
        self.assertEqual(out['content'], 'Saya akan memeriksa filenya sekarang.')

    def test_intent_guard_off_without_permissions(self):
        m = FakeModel('Saya akan memeriksa kode sumbernya.')
        a, _ = make(m, perms={'fileSystem': False, 'externalBrowser': True, 'deviceControl': False})
        out = a.run(ask(self.BUG_TASK))
        self.assertEqual(len(m.calls), 1)
        self.assertEqual(out['content'], 'Saya akan memeriksa kode sumbernya.')

    def test_intent_guard_ignores_answers_offers_and_questions(self):
        for reply in ('Jika Anda mau, saya akan membuatkan tes tambahan.', 'Saya akan memperbaiki src/ongkir.js. Boleh saya lanjutkan?',
                      'Saya memperbaiki fungsi ongkir dengan Math.ceil dan SEMUA TES PASS.', 'Let me know if you need anything else.',
                      'Fungsi ini akan membulatkan berat ke atas.', 'Saya tidak akan mengubah test.js.', 'Halo! Ada yang bisa saya bantu?'):
            m = FakeModel(reply)
            a, _ = make(m)
            self.assertEqual(a.run(ask(self.BUG_TASK))['content'], reply, reply)
            self.assertEqual(len(m.calls), 1, reply)

    def test_intent_after_guess_guard_then_no_tool(self):
        # Computer question: the anti-guess guard asks first; an announcement after it is pushed too; PZ_NO_TOOL keeps
        # the answer given right before it.
        m = FakeModel('Sisa disk sekitar 100 GB.', 'Baik, saya akan cek disk C: dulu.', NO_TOOL)
        a, _ = make(m)
        out = a.run(ask('berapa ruang kosong di disk C:'))
        self.assertEqual(len(m.calls), 3)
        self.assertIn('Jika memang tidak membutuhkan alat', m.calls[1]['msgs'][-1]['content'])
        self.assertIn('hanya menyebutkan apa yang AKAN kamu kerjakan', m.calls[2]['msgs'][-1]['content'])
        self.assertEqual(out['content'], 'Baik, saya akan cek disk C: dulu.')

    def test_announces_intent_cases(self):
        from piluzero_core.agent import announces_intent
        for t in ('Saya akan memeriksa kode sumber untuk menemukan penyebabnya.', 'Baik, saya akan mulai dengan membaca test.js.',
                  'Untuk menemukan penyebabnya, saya akan memeriksa src/ongkir.js terlebih dahulu.', 'Oke bro, aku cek dulu ya.',
                  'Biar saya periksa.', 'Mari kita lihat struktur proyeknya.', 'Let me check the project structure first.',
                  "I'll start by reading test.js.", 'Got it, I’m going to inspect the code.', 'Akan saya perbaiki sekarang.',
                  '1. Saya akan membaca file', 'Pertama, saya akan membaca test.js:'):
            self.assertTrue(announces_intent(t), t)
        for t in ('', NO_TOOL, 'Kalau perlu, saya akan menjalankan ulang tesnya.', 'Jika test.js gagal, saya akan memperbaikinya.',
                  'I will be happy to help.', 'Saya akan cek?', 'xsaya akan cek', 'x.saya akan cek', 'ſaya akan cek',
                  'x' * 82 + ', saya akan cek', 'Selesai. Bug sudah diperbaiki.'):
            self.assertFalse(announces_intent(t), t)

    def test_plan_guard(self):
        m = FakeModel('<pz_todo>\n- [x] satu\n- [ ] dua\n</pz_todo>', 'Sudah selesai.', '<pz_todo>\n- [x] satu\n- [x] dua\n</pz_todo>', 'Tuntas.')
        a, ev = make(m)
        out = a.run(ask('kerjakan dua hal'))
        self.assertEqual(out['content'], 'Tuntas.')
        nudge = m.calls[2]['msgs'][-1]['content']
        self.assertTrue(nudge.startswith(NUDGE_MARK))
        self.assertIn('- [ ] dua', nudge)
        self.assertIn('Rencana belum tuntas — melanjutkan…', ev['delta'])
        self.assertEqual(ev['cards'][0][0]['output']['selesai'], '1/2')

    def test_memory_guard_saves_what_the_user_asked_to_remember(self):
        # The model only says "noted" without saving: it is asked once to really run pz_remember.
        m = FakeModel('Siap, bro. Ke depan aku pakai bahasa santai.', '<pz_remember>Pengguna ingin dipanggil "bro".</pz_remember>', 'Tersimpan, bro.')
        host = Host()
        a, ev = make(m, host)
        out = a.run(ask('Tolong ingat untuk seterusnya: panggil aku "bro".'))
        self.assertEqual(out['content'], 'Tersimpan, bro.')
        self.assertEqual(host.batches, [([('remember', {})], False)])
        nudge = m.calls[1]['msgs'][-1]['content']
        self.assertTrue(nudge.startswith(NUDGE_MARK))
        self.assertIn('<pz_remember>', nudge)
        self.assertIn('Menyimpan ke memori jangka panjang…', ev['delta'])
        self.assertIn('[Jawaban sebelum memori disimpan] Siap, bro.', out['reasoning'])

    def test_the_caption_of_a_step_is_not_an_answer(self):
        # Seen in the v1.3.1 release run (best-fast): one column of a form was filled in, and that was the whole answer.
        m = FakeModel('<pz_studio action="browser_type" ref="1">kopi</pz_studio>', 'Menentukan kota Takengon.',
                      '<pz_studio action="browser_click" ref="3"/>', 'Kodenya AYQFVK.')
        a, _ = make(m)
        out = a.run(ask('cari kopi robusta lewat formulirnya'))
        self.assertEqual(out['content'], 'Kodenya AYQFVK.')
        self.assertEqual(len(m.calls), 4)
        # A short answer to a question stays after one question back.
        m = FakeModel('Membuka menu utama.', NO_TOOL)
        a, _ = make(m)
        self.assertEqual(a.run(ask('apa guna tombol garis tiga?'))['content'], 'Membuka menu utama.')

    def test_memory_guard_quiet_when_already_saved(self):
        m = FakeModel('<pz_remember>suka kopi</pz_remember>', 'Siap, sudah kuingat.')
        a, _ = make(m)
        out = a.run(ask('tolong ingat ya, aku suka kopi'))
        self.assertEqual(out['content'], 'Siap, sudah kuingat.')
        self.assertEqual(len(m.calls), 2)

    def test_memory_guard_accepts_no_tool(self):
        m = FakeModel('Baik, aku jawab dalam bahasa Inggris.', NO_TOOL)
        a, _ = make(m)
        out = a.run(ask('mulai sekarang jawab pakai bahasa Inggris'))
        self.assertEqual(out['content'], 'Baik, aku jawab dalam bahasa Inggris.')
        self.assertEqual(len(m.calls), 2)

    def test_memory_is_saved_even_when_the_model_never_does_it(self):
        # Asked once, never a second push; then PILUSZERO saves the user's own sentence (v1.3.1; before, the answer
        # only said that nothing was saved: 1 of 6 in the release run with best-reasoning).
        m = FakeModel('Siap.', 'Oke.')
        notes = []

        def host(calls, parallel):
            notes.extend(c['body'] for c in calls)
            return [{'card': {'tool': 'agent_memory', 'input': {}, 'output': {'ok': True}}, 'model': 'pz_remember -> tersimpan'} for _ in calls]
        a, ev = make(m, host)
        out = a.run(ask('ingat:  aku\nvegetarian\n\n[File: menu.txt]\nrahasia'))
        self.assertEqual(out['content'], 'Oke.\n\n' + MEM_SAVED)
        self.assertEqual(notes, ['ingat: aku vegetarian'])
        self.assertEqual(len(m.calls), 2)
        self.assertTrue(any(c.get('tool') == 'agent_memory' for cards in ev['cards'] for c in cards))

    def test_memory_that_cannot_be_saved_is_said(self):
        for text, host in (('ingat: aku vegetarian', ScriptHost([(False, 'pz_remember -> ERROR: disk penuh')])), ('mulai sekarang pakai bahasa formal', Host())):
            m = FakeModel('Siap.', 'Oke.')
            a, _ = make(m, host)
            self.assertEqual(a.run(ask(text))['content'], 'Oke.\n\n' + MEM_WARN)

    def test_a_failed_save_is_not_a_save(self):
        # The model ran pz_remember, it failed, and the model said "done" all the same.
        host = ScriptHost([(False, 'pz_remember -> ERROR: file terkunci'), (True, 'pz_remember -> tersimpan')])
        m = FakeModel('<pz_remember>suka kopi</pz_remember>', 'Sudah kuingat.', '<pz_remember>suka kopi</pz_remember>', 'Tersimpan.')
        a, _ = make(m, host)
        out = a.run(ask('tolong ingat ya, aku suka kopi'))
        self.assertEqual(out['content'], 'Tersimpan.')
        self.assertEqual(len(m.calls), 4)

    def test_tag_only_reply_after_the_memory_check_is_asked_again(self):
        # Seen in the v1.1.4 release run (best-reasoning): the memory check was answered with "</final>" alone,
        # which was shown as the answer and nothing was saved. Now it counts as no answer: asked once more.
        host = Host()
        m = FakeModel('Siap bro, mulai sekarang aku jawab santai.', '</final>', '<pz_remember>Pengguna ingin dipanggil "bro".</pz_remember>', 'Tersimpan, bro.')
        a, ev = make(m, host)
        out = a.run(ask('Tolong ingat untuk seterusnya: panggil aku "bro".'))
        self.assertEqual(len(m.calls), 4)
        self.assertIn('pz_remember', m.calls[1]['msgs'][-1]['content'])
        self.assertEqual(m.calls[2]['msgs'][-2], {'role': 'assistant', 'content': '</final>'})
        self.assertEqual(m.calls[2]['msgs'][-1]['content'], NUDGE_MARK + EMPTY_NUDGE)
        self.assertEqual(host.batches, [([('remember', {})], False)])
        self.assertEqual(out['content'], 'Tersimpan, bro.')
        # Tags only again: no raw "</final>" for the user, and the sentence is saved all the same.
        m = FakeModel('Siap bro.', '</final>', '<final></final>')
        a, _ = make(m)
        out = a.run(ask('Tolong ingat untuk seterusnya: panggil aku "bro".'))
        self.assertEqual(len(m.calls), 3)
        self.assertEqual(out['content'], MEM_SAVED)

    def test_tag_only_replies_detected(self):
        from piluzero_core.agent import tag_only
        for text in ('</final>', '<final></final>', '  </final>\n', '</FINAL>', '<final/>', '</answer></final>\n\n', '</thinking\t>'):
            self.assertTrue(tag_only(text), repr(text))
        for text in ('</final>x', 'x</final>', '</finale>', '</div>', '', '<final>ok</final>', '<analysis', 'final>', 'Siap, bro.'):
            self.assertFalse(tag_only(text), repr(text))

    def test_memory_guard_after_guess_guard_keeps_first_answer(self):
        # "memori" also looks like a computer question: both guards ask once; PZ_NO_TOOL twice keeps the first answer.
        m = FakeModel('Siap dicatat.', NO_TOOL, NO_TOOL)
        a, _ = make(m)
        out = a.run(ask('simpan ke memori: kantorku di Bandung'))
        self.assertEqual(out['content'], 'Siap dicatat.')
        self.assertEqual(len(m.calls), 3)
        self.assertIn('Jika memang tidak membutuhkan alat', m.calls[1]['msgs'][-1]['content'])
        self.assertIn('pz_remember', m.calls[2]['msgs'][-1]['content'])

    def test_memory_guard_ignores_ordinary_messages(self):
        for text in ('halo apa kabar', 'buat daftar 1, 2, 3 dan seterusnya', 'tolong ingatkan aku jam 5',
                     'kamu ingat nggak file kemarin?', 'Do you remember my name?',
                     'ringkas ini\n\n[File: memo.txt]\ntolong ingat ini'):
            m = FakeModel('Jawaban.')
            a, _ = make(m, perms={'fileSystem': False, 'externalBrowser': True, 'deviceControl': False})
            self.assertEqual(a.run(ask(text))['content'], 'Jawaban.', text)
            self.assertEqual(len(m.calls), 1, text)

    def test_leaked_tool_format_is_rewritten_and_runs(self):
        # Seen with a real 9Router combo: the model "calls" pz_remember in its own chat-template format.
        leak = '<|meta_start|>assistant to=pz_remember <|meta_sep|>commentary 代|>Pengguna suka kopi'
        m = FakeModel(leak, '<pz_remember>Pengguna suka kopi</pz_remember>', 'Tersimpan.')
        host = Host()
        a, ev = make(m, host)
        out = a.run(ask('tolong ingat ya, aku suka kopi'))
        self.assertEqual(out['content'], 'Tersimpan.')
        self.assertEqual(host.batches, [([('remember', {})], False)])
        nudge = m.calls[1]['msgs'][-1]['content']
        self.assertTrue(nudge.startswith(NUDGE_MARK + ' Balasanmu memakai format pemanggilan alat internal model'))
        self.assertEqual(m.calls[1]['msgs'][-2], {'role': 'assistant', 'content': leak})
        self.assertIn('Merapikan format alat dari model…', ev['delta'])
        self.assertIn('[Format alat tidak dikenal — diminta tulis ulang] <|meta_start|>', out['reasoning'])

    def test_leaked_json_function_call(self):
        m = FakeModel('{"name": "pz_ls", "arguments": {"path": "C:\\\\data"}}', '<pz_ls path="C:\\data"/>', 'Isinya a.')
        host = Host()
        a, _ = make(m, host)
        out = a.run(ask('apa isi folder C:\\data'))
        self.assertEqual(out['content'], 'Isinya a.')
        self.assertEqual(host.batches, [([('ls', {'path': 'C:\\data'})], False)])

    def test_leak_that_persists_is_explained_not_shown(self):
        from piluzero_core.agent import LEAK_SHOWN
        leak = '<|start|>assistant<|channel|>commentary to=pz_ls <|message|>{"path":"C:\\\\x"}<|call|>'
        m = FakeModel(leak, leak)
        a, _ = make(m)
        out = a.run(ask('halo'))
        self.assertEqual(len(m.calls), 2)
        self.assertEqual(out['content'], LEAK_SHOWN)
        self.assertNotIn('<|', out['content'])

    def test_leaked_xml_invoke_call_is_rewritten_and_runs(self):
        # Seen with the real 9Router combo best-reasoning (v1.1.3 chat probe): an XML function call around a pz_ tool
        # reached the user as raw text, because none of the guards knew this format.
        from piluzero_core.agent import LEAK_NUDGE
        leak = ('<mz_facsimile>\n<invoke name="pz_cmd" cwd="C:\\Kerja" shell="powershell" timeout="30">'
                "Get-Process | Where-Object { $_.ProcessName -match '9router' }")
        m = FakeModel(leak, '<pz_cmd shell="powershell">Get-Process</pz_cmd>', 'Proses 9router berjalan.')
        host = Host()
        a, ev = make(m, host)
        out = a.run(ask('apakah 9router sedang berjalan di komputerku?'))
        self.assertEqual(out['content'], 'Proses 9router berjalan.')
        self.assertEqual(host.batches, [([('cmd', {'shell': 'powershell'})], False)])
        self.assertEqual(m.calls[1]['msgs'][-1]['content'], NUDGE_MARK + LEAK_NUDGE)
        self.assertEqual(m.calls[1]['msgs'][-2], {'role': 'assistant', 'content': leak})
        self.assertIn('Merapikan format alat dari model…', ev['delta'])

    def test_xml_leak_that_persists_is_explained_not_shown(self):
        from piluzero_core.agent import LEAK_SHOWN
        leak = '<invoke name="pz_ls" path="C:\\x"></invoke>'
        m = FakeModel(leak, leak)
        a, _ = make(m)
        out = a.run(ask('halo'))
        self.assertEqual(len(m.calls), 2)
        self.assertEqual(out['content'], LEAK_SHOWN)
        self.assertNotIn('<invoke', out['content'])

    def test_leak_formats_of_other_model_families(self):
        from piluzero_core.agent import LEAK_RE
        for text in ('<invoke name="pz_cmd" cwd="C:\\x">dir', "<invoke name='pz_ls'>", '<INVOKE\nname = pz_read>',
                     '<minimax:tool_call>\n<invoke name="pz_ls">', '<function=pz_cmd>{"command": "dir"}</function>',
                     '<tool_call>pz_cmd\n<arg_key>command</arg_key>', '<tool_name>pz_ls</tool_name>',
                     '<\uff5ctool\u2581call\u2581begin\uff5c>pz_cmd<\uff5ctool\u2581sep\uff5c>{"command":"dir"}'):
            self.assertIsNotNone(LEAK_RE.search(text), text)
        for text in ('<input name="pz_nama">', '<input name="email">', 'Gunakan <pz_ls path="x"/> untuk melihat folder',
                     '<function=hitung>', '<b>pz_ls</b>', 'jalankan <tool_call> lalu pz_ls', '<toolbox name="pz_x">'):
            self.assertIsNone(LEAK_RE.search(text), text)

    def test_special_tokens_in_a_real_answer_are_not_a_leak(self):
        m = FakeModel('Token <|endoftext|> menandai akhir teks pada model GPT.')
        a, _ = make(m)
        out = a.run(ask('apa itu token endoftext?'))
        self.assertEqual(len(m.calls), 1)
        self.assertEqual(out['content'], 'Token <|endoftext|> menandai akhir teks pada model GPT.')

    def test_remember_requests_detected(self):
        from piluzero_core.agent import asked_to_remember
        for text in ('Tolong ingat untuk seterusnya: aku suka jawaban ringkas', 'tolong diingat ya, aku alergi kacang',
                     'Ingat: aku vegetarian', 'ingatlah bahwa proyekku pakai Python 3.12', 'simpan ke memori: kantor di Bandung',
                     'catat di memori bahwa aku suka kopi', 'jangan lupa bahwa aku kerja shift malam', 'mulai sekarang panggil aku bos',
                     'Please remember that I use Windows 11', 'remember: no emojis', 'Keep in mind I am a beginner',
                     'From now on, call me boss', 'save this to memory', 'ingat ya'):
            self.assertTrue(asked_to_remember(text), text)
        for text in ('berapa memori RAM komputerku?', 'Simpan file ini ke Downloads', 'ıngat ya', 'Keep in mind'):
            self.assertFalse(asked_to_remember(text), text)

    def test_empty_plan_is_an_error_result(self):
        m = FakeModel('<pz_todo>\n\n</pz_todo>', 'ok')
        a, ev = make(m)
        a.run(ask('susun rencana'))
        self.assertFalse(ev['cards'][0][0]['output']['ok'])

    def test_repeat_guard(self):
        m = FakeModel(*(['<pz_read path="x.txt"/>'] * 10))
        a, _ = make(m)
        out = a.run(ask('baca x.txt'))
        self.assertIn('alat yang sama dipanggil berulang', out['content'])
        self.assertEqual(len(m.calls), 5)
        self.assertIn('[PERINGATAN PILUSZERO]', m.calls[3]['msgs'][-1]['content'])

    def test_polling_repeat_guard_is_looser(self):
        m = FakeModel(*(['<pz_proc id=1/>'] * 12))
        a, _ = make(m)
        a.run(ask('pantau proses'))
        self.assertEqual(len(m.calls), 9)

    def test_truncated_tag(self):
        # The cut-off tag never runs; the model is told so and sends the file again, smaller.
        m = FakeModel('<pz_write path="a.txt">isi panjang tanpa penutup', '<pz_write path="a.txt">isi</pz_write>', 'Sudah kutulis dalam bagian kecil.')
        host = Host()
        a, ev = make(m, host)
        out = a.run(ask('tulis file a.txt'))
        self.assertEqual(host.batches, [([('write', {'path': 'a.txt'})], False)])
        self.assertIn('terpotong', m.calls[1]['msgs'][-1]['content'])
        self.assertFalse(ev['cards'][0][0]['output']['ok'])
        self.assertEqual(out['content'], 'Sudah kutulis dalam bagian kecil.')

    def test_truncated_write_that_is_never_resent_is_checked(self):
        # Only the cut-off tag, then a final answer: no file exists, so the file check asks, then notes it.
        m = FakeModel('<pz_write path="a.txt">isi panjang tanpa penutup', *['Saya pecah jadi kecil.'] * (1 + WRITE_MAX))
        a, _ = make(m)
        out = a.run(ask('tulis file a.txt'))
        self.assertEqual(len(m.calls), 3) # no claim of a file: asked once
        self.assertEqual(m.calls[2]['msgs'][-1]['content'], NUDGE_MARK + WRITE_NUDGE)
        self.assertEqual(out['content'], 'Saya pecah jadi kecil.\n\n' + WRITE_WARN)

    def test_tags_with_a_space_after_the_bracket_still_run(self):
        # Seen from a real 9Router combo (run-all, 2026-12-06): `< pz_edit …>` was taken as the final answer and the
        # bug stayed. A space after "<" or "</" is still a tool call.
        edit = ('< pz_edit path="src\\diskon.js">\n<<<<<<< SEARCH\n  return harga - harga * persen;\n=======\n'
                '  return harga - harga * (persen / 100);\n>>>>>>> REPLACE\n</ pz_edit>')
        m = FakeModel('< pz_ls path="."/>', edit, 'Bug diperbaiki di src\\diskon.js.')
        host = Host()
        a, ev = make(m, host)
        out = a.run(ask('perbaiki bug diskon'))
        self.assertEqual(host.batches, [([('ls', {'path': '.'})], False), ([('edit', {'path': 'src\\diskon.js'})], False)])
        self.assertEqual(out['content'], 'Bug diperbaiki di src\\diskon.js.')
        self.assertEqual(out['steps'], 2)
        self.assertEqual(len(ev['cards']), 2)
        self.assertIn('pz_edit src\\diskon.js -> OK', m.calls[2]['msgs'][-1]['content'])

    def test_spaced_tag_parsing(self):
        from piluzero_core.protocol import find_truncated, parse_calls, strip_tags
        calls = parse_calls('<\n\tpz_todo>\n- [ ] a\n</ pz_todo> lalu <  PZ_READ path="a.txt" />')
        self.assertEqual([(c['kind'], c['attrs']) for c in calls], [('todo', {}), ('read', {'path': 'a.txt'})])
        self.assertEqual(calls[0]['body'], '\n- [ ] a\n')
        self.assertEqual(strip_tags('Mulai. < pz_ls path="x"/>'), 'Mulai.')
        self.assertEqual(strip_tags('Mulai. < pz_ls path="x', True), 'Mulai.')
        self.assertEqual(find_truncated('< pz_write path="a.txt">isi tanpa penutup')['kind'], 'write')
        self.assertTrue(find_truncated('< pz_cmd shell="powershell>dir</ pz_cmd>')['malformed'])
        # Not tags: an unknown kind, a comparison in prose, a tag only mentioned in inline code.
        for text in ('< pz_lsx path="x"/>', '1 < 2 dan pz_ls bukan tag', 'teks `< pz_cmd>` di prosa'):
            self.assertEqual(parse_calls(text), [], text)
            self.assertIsNone(find_truncated(text), text)

    def test_malformed_tag(self):
        m = FakeModel('<pz_cmd shell="powershell>dir</pz_cmd>', 'ok')
        host = Host()
        a, _ = make(m, host)
        a.run(ask('jalankan dir'))
        self.assertEqual(host.batches, [])
        self.assertIn('format tag pz_cmd tidak valid', m.calls[1]['msgs'][-1]['content'])
        self.assertIn('‹pz_cmd shell="powershell›', m.calls[1]['msgs'][-1]['content'])

    def test_transient_errors_are_retried(self):
        m = FakeModel('<pz_ls path="."/>', LLMError('HTTP 503: overloaded', 503), LLMError('Stream error: x', 502), 'Selesai.')
        a, ev = make(m)
        out = a.run(ask('lihat folder ini'))
        self.assertEqual(out['content'], 'Selesai.')
        self.assertEqual(sum(1 for d in ev['delta'] if d.startswith('Provider gagal sementara')), 2)

    def test_first_step_retried_once_only(self):
        m = FakeModel(LLMError('HTTP 503: a', 503), LLMError('HTTP 503: b', 503), 'x')
        a, _ = make(m)
        with self.assertRaises(LLMError) as cm:
            a.run(USER)
        self.assertEqual(str(cm.exception), 'HTTP 503: b')

    def test_auth_errors_are_not_retried(self):
        m = FakeModel('<pz_ls path="."/>', LLMError('HTTP 401: invalid api key', 401), 'x')
        a, _ = make(m)
        with self.assertRaises(LLMError):
            a.run(ask('lihat folder ini'))
        self.assertEqual(len(m.calls), 2)

    def test_empty_reply_is_an_error(self):
        m = FakeModel('', '')
        a, _ = make(m)
        with self.assertRaises(LLMError):
            a.run(USER)
        self.assertEqual(len(m.calls), 2)  # asked once more for an answer first

    def test_reasoning_only(self):
        from piluzero_core.agent import REASONING_ONLY
        r = {'content': '', 'reasoning': 'berpikir panjang'}
        m = FakeModel(r, r)
        a, _ = make(m)
        out = a.run(USER)
        self.assertEqual(out['content'], REASONING_ONLY)
        self.assertNotIn('biasanya karena', out['content'])  # the cause is unknown: none is claimed
        self.assertEqual(len(m.calls), 2)

    def test_empty_reply_gets_one_more_chance(self):
        from piluzero_core.agent import EMPTY_NUDGE
        m = FakeModel('<pz_ls path="."/>', {'content': '', 'reasoning': 'mikir panjang'}, 'Folder berisi 3 file.')
        a, ev = make(m)
        out = a.run(ask('lihat isi folder ini'))
        self.assertEqual(out['content'], 'Folder berisi 3 file.')
        self.assertEqual(len(m.calls), 3)
        self.assertEqual(m.calls[2]['msgs'][-1]['content'], NUDGE_MARK + EMPTY_NUDGE)
        self.assertEqual(m.calls[2]['msgs'][-2], {'role': 'assistant', 'content': '(kosong)'})
        self.assertIn('Meminta jawaban akhir dari model…', ev['delta'])

    def test_narration_kept_when_no_final_text(self):
        m = FakeModel('Saya cek dulu.\n<pz_ls path="."/>', '', '')
        a, _ = make(m)
        self.assertEqual(a.run(ask('lihat isi folder ini'))['content'], 'Saya cek dulu.')

    def test_step_limit(self):
        m = FakeModel(*[f'<pz_read path="f{i}.txt"/>' for i in range(5)])
        a, _ = make(m, max_steps=3)
        out = a.run(ask('baca semua file'))
        self.assertIn('Batas 3 langkah alat tercapai', out['content'])
        self.assertEqual(out['steps'], 3)

    def test_host_failure_becomes_error_results(self):
        m = FakeModel('<pz_ls path="a"/><pz_ls path="b"/>', 'maaf')
        a, ev = make(m, Host(fail=True))
        a.run(ask('lihat folder a dan b'))
        self.assertEqual(len(ev['cards'][0]), 2)
        self.assertIn('pz_ls a -> ERROR: jembatan putus', m.calls[1]['msgs'][-1]['content'])

    def test_missing_results_are_padded(self):
        m = FakeModel('<pz_ls path="a"/><pz_ls path="b"/>', 'ok')
        a, ev = make(m, lambda calls, parallel: [{'card': {}, 'model': 'pz_ls a -> OK'}])
        a.run(ask('lihat folder a dan b'))
        self.assertIn('pz_ls b -> ERROR: Alat tidak menjawab.', m.calls[1]['msgs'][-1]['content'])

    def test_cancel_during_tool_stops_gracefully(self):
        tok = CancelToken()

        def host(calls, parallel):
            tok.cancel()
            return [{'card': {'tool': 'pc_ls'}, 'model': 'pz_ls -> OK'} for _ in calls]

        m = FakeModel('Saya cek.\n<pz_ls path="."/>', 'tidak boleh dipanggil', token=tok)
        a, _ = make(m, host, token=tok)
        out = a.run(ask('lihat folder ini'))
        self.assertEqual(len(m.calls), 1)
        self.assertEqual(out['content'], 'Saya cek.')

    def test_stop_keeps_the_streamed_text(self):
        tok = CancelToken()

        def model(msgs, on_partial, min_tokens):
            on_partial({'content': 'Separuh jawaban <pz_ls', 'reasoning': ''})
            tok.cancel()
            raise Cancelled()

        a = Agent(llm=model, execute=Host(), token=tok)
        self.assertEqual(a.run(USER)['content'], 'Separuh jawaban\n\n_Dihentikan._')

    def test_cancel_before_answer(self):
        tok = CancelToken()
        tok.cancel()
        a, _ = make(FakeModel(LLMError('network error: x')), token=tok)
        self.assertEqual(a.run(USER)['content'], '_Dihentikan._')

    def test_cancel_while_waiting_to_retry(self):
        tok = CancelToken()
        m = FakeModel('<pz_ls path="."/>', LLMError('HTTP 503: x', 503), 'x')
        a = Agent(llm=m, execute=Host(), token=tok, retry_wait_ms=30000)
        threading.Timer(0.3, tok.cancel).start()
        t0 = time.monotonic()
        out = a.run(ask('lihat folder ini'))
        self.assertLess(time.monotonic() - t0, 5)
        self.assertEqual(out['content'], '_Dihentikan._')

    def test_context_compaction_on_long_runs(self):
        big = 'x' * 40000
        replies = [f'<pz_read path="f{i}.txt"/>' for i in range(6)] + ['selesai']
        host = lambda calls, parallel: [{'card': {}, 'model': f"pz_read {c['attrs']['path']} -> {big}"} for c in calls]
        m = FakeModel(*replies)
        a, _ = make(m, host)
        a.run(ask('baca semua file'))
        last = m.calls[-1]['msgs']
        results = [x['content'] for x in last if x['role'] == 'user' and x['content'].startswith(RESULT_MARK)]
        self.assertTrue(any('hasil alat lama dipangkas' in r for r in results))
        self.assertNotIn('hasil alat lama dipangkas', results[-1])

    # ---------------------------------------------------------------- claim guard
    def test_false_success_claim_after_failed_command_is_checked(self):
        host = ScriptHost([(False, 'pz_cmd node test.js -> exit 1\n[stdout]\nTES GAGAL'), (True, 'pz_cmd node test.js -> exit 0\n[stdout]\nSEMUA TES PASS')])
        m = FakeModel('<pz_cmd>node test.js</pz_cmd>', 'Berhasil memperbaiki bug. Semua tes kini lulus.', '<pz_cmd>node test.js</pz_cmd>', 'Sudah diperbaiki: SEMUA TES PASS.')
        a, ev = make(m, host)
        out = a.run(ask('perbaiki bug sampai node test.js lulus'))
        self.assertEqual(len(m.calls), 4)
        nudge = m.calls[2]['msgs'][-1]['content']
        self.assertTrue(nudge.startswith(NUDGE_MARK))
        self.assertIn('masih GAGAL', nudge)
        self.assertIn('- pz_cmd node test.js -> exit 1', nudge)
        self.assertNotIn('TES GAGAL', nudge)  # only the first line of each failed result
        self.assertIn('Memeriksa klaim berhasil terhadap hasil alat…', ev['delta'])
        self.assertEqual(out['content'], 'Sudah diperbaiki: SEMUA TES PASS.')
        self.assertIn('[Jawaban mengklaim berhasil padahal ada alat GAGAL — diverifikasi ulang] Berhasil memperbaiki bug.', out['reasoning'])

    def test_honest_failure_report_is_not_checked(self):
        host = ScriptHost([(False, 'pz_cmd node test.js -> exit 1')])
        m = FakeModel('<pz_cmd>node test.js</pz_cmd>', 'Perbaikan belum berhasil: tes masih gagal karena persen tidak dibagi 100.')
        a, _ = make(m, host)
        out = a.run(ask('perbaiki bug'))
        self.assertEqual(len(m.calls), 2)
        self.assertEqual(out['content'], 'Perbaikan belum berhasil: tes masih gagal karena persen tidak dibagi 100.')

    def test_confirmed_claim_keeps_the_answer(self):
        host = ScriptHost([(False, 'pz_cmd node test.js -> exit 1')])
        m = FakeModel('<pz_cmd>node test.js</pz_cmd>', 'Selesai. Bug berhasil direproduksi: tes gagal seperti dilaporkan.', NO_TOOL)
        a, _ = make(m, host)
        out = a.run(ask('reproduksi bugnya'))
        self.assertEqual(len(m.calls), 3)
        self.assertEqual(out['content'], 'Selesai. Bug berhasil direproduksi: tes gagal seperti dilaporkan.')

    def test_claim_after_successful_rerun_is_not_checked(self):
        host = ScriptHost([(False, 'pz_cmd node test.js -> exit 1'), (True, 'pz_edit src -> OK'), (True, 'pz_cmd cd /d C:\\x && node test.js -> exit 0')])
        m = FakeModel('<pz_cmd>node test.js</pz_cmd>', '<pz_edit path="src">x</pz_edit>', '<pz_cmd>cd /d C:\\x &amp;&amp; NODE  test.js</pz_cmd>', 'Berhasil, SEMUA TES PASS.')
        a, ev = make(m, host)
        out = a.run(ask('perbaiki bug'))
        self.assertEqual(len(m.calls), 4)
        self.assertEqual(out['content'], 'Berhasil, SEMUA TES PASS.')
        self.assertNotIn('Memeriksa klaim berhasil terhadap hasil alat…', ev['delta'])

    def test_claim_after_edit_without_rerun_is_checked(self):
        host = ScriptHost([(False, 'pz_cmd node test.js -> exit 1'), (True, 'pz_edit src -> OK'), (True, 'pz_cmd node test.js -> exit 0')])
        m = FakeModel('<pz_cmd>node test.js</pz_cmd>', '<pz_edit path="src">x</pz_edit>', 'Bug sudah diperbaiki.', '<pz_cmd>node test.js</pz_cmd>', 'Bug sudah diperbaiki, tes lulus.')
        a, _ = make(m, host)
        out = a.run(ask('perbaiki bug'))
        self.assertEqual(len(m.calls), 5)
        self.assertIn('- pz_cmd node test.js -> exit 1', m.calls[3]['msgs'][-1]['content'])
        self.assertEqual(out['content'], 'Bug sudah diperbaiki, tes lulus.')

    def test_claim_guard_asks_only_once(self):
        host = ScriptHost([(False, 'pz_cmd node test.js -> exit 1')])
        m = FakeModel('<pz_cmd>node test.js</pz_cmd>', 'Berhasil.', 'Berhasil, sungguh.')
        a, _ = make(m, host)
        out = a.run(ask('perbaiki bug'))
        self.assertEqual(len(m.calls), 3)
        self.assertEqual(out['content'], 'Berhasil, sungguh.')

    def test_denied_write_claimed_as_done_is_checked(self):
        host = ScriptHost([(False, 'pz_write C:\\a.txt -> DITOLAK pengguna')])
        m = FakeModel('<pz_write path="C:\\a.txt">x</pz_write>', 'File berhasil ditulis.', 'Penulisan file ditolak, jadi file belum dibuat.')
        a, _ = make(m, host)
        out = a.run(ask('tulis file a.txt'))
        self.assertEqual(len(m.calls), 3)
        self.assertIn('- pz_write C:\\a.txt -> DITOLAK pengguna', m.calls[2]['msgs'][-1]['content'])
        self.assertEqual(out['content'], 'Penulisan file ditolak, jadi file belum dibuat.')

    def test_no_claim_check_without_failures(self):
        m = FakeModel('<pz_ls path="a"/>', 'Berhasil: folder a berisi 3 file.')
        a, _ = make(m)
        out = a.run(ask('isi folder a'))
        self.assertEqual(len(m.calls), 2)
        self.assertEqual(out['content'], 'Berhasil: folder a berisi 3 file.')

    def test_success_claims_detected(self):
        from piluzero_core.agent import claims_success
        for text in ('Berhasil memperbaiki bug. Semua tes kini lulus.', 'Bug sudah diperbaiki dan SEMUA TES PASS.', 'Selesai.',
                     'Tes yang gagal berhasil diperbaiki.', 'kini berjalan normal', 'All tests passed.', 'It works!', 'sukses!'):
            self.assertTrue(claims_success(text), text)
        for text in ('Perbaikan belum berhasil: tes masih gagal.', 'TES GAGAL — hargaDiskon(100000, 10) = -900000', 'belum selesai',
                     'tidak sepenuhnya berhasil', 'The bug is not fixed yet.', "It isn't fixed.", 'Password salah', 'unsuccessful',
                     'Saya tidak dapat memperbaiki bug: tes masih GAGAL.', 'perlu diperbaiki', NO_TOOL, ''):
            self.assertFalse(claims_success(text), text)

    # ---------------------------------------------------------------- write-claim guard
    WRITE_TASK = 'Baca data.csv, hitung rata-rata kolom nilai, lalu tulis hasilnya ke file ringkasan.txt.'

    def test_false_write_claim_is_pushed_until_the_file_is_written(self):
        # Seen in the v1.1.3 release run: the model read the data, then said the file was made without any pz_write.
        host = Host()
        m = FakeModel('<pz_read path="data.csv"/>', 'Ringkasan telah dibuat dan diverifikasi: rata-rata = 84.33.',
                      '<pz_write path="ringkasan.txt">rata-rata = 84.33</pz_write>', '<pz_read path="ringkasan.txt"/>',
                      'File ringkasan.txt sudah dibuat dan isinya benar: rata-rata = 84.33.')
        a, ev = make(m, host)
        out = a.run(ask(self.WRITE_TASK))
        self.assertEqual(len(m.calls), 5)
        self.assertEqual(m.calls[2]['msgs'][-1]['content'], NUDGE_MARK + WRITE_NUDGE)
        self.assertIn('Memeriksa file yang diminta…', ev['delta'])
        self.assertEqual([b[0][0][0] for b in host.batches], ['read', 'write', 'read'])
        self.assertEqual(out['content'], 'File ringkasan.txt sudah dibuat dan isinya benar: rata-rata = 84.33.')
        self.assertIn('[Jawaban tanpa file yang diminta (tidak ada pz_write/pz_edit) — diminta menulis sungguhan] Ringkasan telah dibuat', out['reasoning'])

    def test_answer_without_the_requested_file_is_pushed_whatever_its_wording(self):
        # Seen in the v1.1.3 release run (best-fast): no "dibuat/ditulis/disimpan" at all, only what the file
        # "contains" and that it was "verified" — and no pz_write. The check does not depend on the wording.
        real = ('**Ringkasan**\n\n- Rata‑rata nilai: **84.33**  \n- File `ringkasan.txt` berisi tepat: `rata-rata = 84.33`  \n\n'
                'Proses selesai, hasil telah diverifikasi.')
        host = Host()
        m = FakeModel('<pz_read path="data.csv"/>', real, '<pz_write path="ringkasan.txt">rata-rata = 84.33</pz_write>',
                      '<pz_read path="ringkasan.txt"/>', 'ringkasan.txt ditulis dan dibaca ulang: rata-rata = 84.33.')
        a, _ = make(m, host)
        out = a.run(ask(self.WRITE_TASK))
        self.assertEqual(len(m.calls), 5)
        self.assertEqual(m.calls[2]['msgs'][-1]['content'], NUDGE_MARK + WRITE_NUDGE)
        self.assertEqual([b[0][0][0] for b in host.batches], ['read', 'write', 'read'])
        self.assertEqual(out['content'], 'ringkasan.txt ditulis dan dibaca ulang: rata-rata = 84.33.')

    def test_write_claim_that_stays_gets_an_honest_note(self):
        m = FakeModel('<pz_read path="data.csv"/>', 'Ringkasan telah dibuat.', *['Sudah, ringkasan.txt sudah dibuat kok.'] * WRITE_MAX)
        a, _ = make(m)
        out = a.run(ask(self.WRITE_TASK))
        self.assertEqual(len(m.calls), 2 + WRITE_MAX)
        self.assertEqual(out['content'], 'Sudah, ringkasan.txt sudah dibuat kok.\n\n' + WRITE_WARN)

    def test_two_weak_models_in_a_row_are_asked_again(self):
        # Seen in the v1.2.0 release run: the combo answered with two weak members ("[x] Buat file", "sudah dibuat") and
        # the task ended without a file. The third request reaches a model that works.
        host = Host()
        m = FakeModel('- [x] Buat index.html\n- [x] Buat game.js', 'Game sudah dibuat dengan file terpisah.', 'Game sudah siap dimainkan.',
                      '<pz_write path="index.html"><h1>Game</h1></pz_write>', 'index.html ditulis.')
        a, _ = make(m, host)
        out = a.run(ask(r'buatkan game tebak angka 1-100 pakai HTML, CSS, dan JS terpisah di folder C:\tebak (index.html, gaya.css, game.js). pastikan benar benar jalan'))
        self.assertEqual([b[0][0][0] for b in host.batches], ['write'])
        self.assertEqual(out['content'], 'index.html ditulis.')
        self.assertTrue(any(c['msgs'][-1]['content'] == NUDGE_MARK + WRITE_NUDGE + WRITE_AGAIN for c in m.calls))

    def test_write_claim_confirmed_with_no_tool_keeps_the_answer(self):
        # The file existed before this task: PZ_NO_TOOL keeps the answer as it was, without a note.
        m = FakeModel('<pz_read path="ringkasan.txt"/>', 'File ringkasan.txt sudah dibuat sebelumnya dan isinya benar.', NO_TOOL)
        a, _ = make(m)
        out = a.run(ask(self.WRITE_TASK))
        self.assertEqual(len(m.calls), 3)
        self.assertEqual(out['content'], 'File ringkasan.txt sudah dibuat sebelumnya dan isinya benar.')

    def test_no_write_check_after_a_real_write_or_command(self):
        for first in ('<pz_write path="ringkasan.txt">rata-rata = 84.33</pz_write>', '<pz_cmd>echo rata-rata = 84.33 > ringkasan.txt</pz_cmd>'):
            m = FakeModel(first, 'Ringkasan telah dibuat di ringkasan.txt.')
            a, ev = make(m)
            out = a.run(ask(self.WRITE_TASK))
            self.assertEqual(len(m.calls), 2, first)
            self.assertEqual(out['content'], 'Ringkasan telah dibuat di ringkasan.txt.')
            self.assertNotIn('Memeriksa file yang diminta…', ev['delta'])

    def test_files_written_by_sub_agents_count(self):
        # Seen with the first sub-agents that had tools: three files were written and the answer still got the note
        # "tidak ada file yang benar-benar ditulis".
        class Sub:
            def __init__(self, **out):
                self.out = out

            def __call__(self, calls, parallel):
                return [{'card': {'tool': 'studio_action', 'input': {}, 'output': dict(self.out, ok=True)}, 'model': 'pz_studio delegate -> selesai'} for _ in calls]

        for out in ({'changed': 3}, {'changed': 0, 'commands': 1}):
            m = FakeModel('<pz_studio action="delegate">tulis ringkasan.txt</pz_studio>', 'ringkasan.txt sudah ditulis sub-agen.')
            a, _ = make(m, Sub(**out))
            self.assertEqual(a.run(ask(self.WRITE_TASK))['content'], 'ringkasan.txt sudah ditulis sub-agen.')
        m = FakeModel('<pz_studio action="delegate">tulis ringkasan.txt</pz_studio>', *['ringkasan.txt sudah dibuat.'] * (WRITE_MAX + 1))
        a, _ = make(m, Sub(changed=0))
        self.assertTrue(a.run(ask(self.WRITE_TASK))['content'].endswith(WRITE_WARN))

    def test_no_write_check_without_a_file_request(self):
        for task, answer in (('isi folder a apa saja?', 'Folder a berisi laporan.txt yang dibuat kemarin.'),
                             ('apa isi file a.txt?', 'File a.txt berisi catatan yang disimpan minggu lalu.')):
            m = FakeModel('<pz_ls path="a"/>', answer)
            a, ev = make(m)
            out = a.run(ask(task))
            self.assertEqual(len(m.calls), 2, answer)
            self.assertEqual(out['content'], answer)
            self.assertNotIn('Memeriksa file yang diminta…', ev['delta'])

    def test_honest_answer_without_the_file_is_checked_once(self):
        # Asked once; PZ_NO_TOOL (the file cannot be made and the answer says why) keeps it as it is ...
        m = FakeModel('<pz_ls path="a"/>', 'Tidak ada file yang dibuat karena data.csv tidak ditemukan.', NO_TOOL)
        a, _ = make(m)
        out = a.run(ask(self.WRITE_TASK))
        self.assertEqual(len(m.calls), 3)
        self.assertEqual(m.calls[2]['msgs'][-1]['content'], NUDGE_MARK + WRITE_NUDGE)
        self.assertEqual(out['content'], 'Tidak ada file yang dibuat karena data.csv tidak ditemukan.')
        # ... and an answer that still comes without the file gets the note, never a second push.
        m = FakeModel('<pz_ls path="a"/>', 'File ringkasan.txt belum dibuat: data.csv kosong.', 'File ringkasan.txt belum dibuat: data.csv kosong.')
        a, _ = make(m)
        out = a.run(ask(self.WRITE_TASK))
        self.assertEqual(len(m.calls), 3)
        self.assertEqual(out['content'], 'File ringkasan.txt belum dibuat: data.csv kosong.\n\n' + WRITE_WARN)

    def test_write_denied_by_the_user_is_not_pushed_again(self):
        class DenyHost:
            def __init__(self):
                self.calls = 0

            def __call__(self, calls, parallel):
                self.calls += 1
                return [{'card': {'tool': 'pc_' + c['kind'], 'input': {}, 'output': {'ok': False, 'denied': True}},
                         'model': f"pz_{c['kind']} ringkasan.txt -> DITOLAK pengguna"} for c in calls]
        host = DenyHost()
        m = FakeModel('<pz_write path="ringkasan.txt">x</pz_write>', 'File ringkasan.txt dibuat.')
        a, _ = make(m, host)
        out = a.run(ask(self.WRITE_TASK))
        self.assertEqual((len(m.calls), host.calls), (2, 1))
        self.assertEqual(out['content'], 'File ringkasan.txt dibuat.\n\n' + WRITE_WARN)
        # The user said no and the answer says so: nothing to add.
        host = DenyHost()
        m = FakeModel('<pz_write path="ringkasan.txt">x</pz_write>', 'Penulisan ditolak, jadi ringkasan.txt tidak dibuat.')
        a, _ = make(m, host)
        out = a.run(ask(self.WRITE_TASK))
        self.assertEqual((len(m.calls), host.calls), (2, 1))
        self.assertEqual(out['content'], 'Penulisan ditolak, jadi ringkasan.txt tidak dibuat.')

    def test_write_check_after_a_claim_check_in_the_same_round_only_notes(self):
        host = ScriptHost([(False, 'pz_read data.csv -> GAGAL: tidak ditemukan')])
        m = FakeModel('<pz_read path="data.csv"/>', 'Berhasil! Ringkasan telah dibuat.', 'Ringkasan sudah dibuat di ringkasan.txt.')
        a, _ = make(m, host)
        out = a.run(ask(self.WRITE_TASK))
        self.assertEqual(len(m.calls), 3)
        self.assertIn('masih GAGAL', m.calls[2]['msgs'][-1]['content'])
        self.assertEqual(out['content'], 'Ringkasan sudah dibuat di ringkasan.txt.\n\n' + WRITE_WARN)

    def test_no_tool_answers_the_latest_check(self):
        # Write check first, then the claim check in the same round: PZ_NO_TOOL answers the claim check, and the
        # file claim that remains still gets the note.
        host = ScriptHost([(False, 'pz_read data.csv -> GAGAL: tidak ditemukan')])
        m = FakeModel('<pz_read path="data.csv"/>', 'Ringkasan telah dibuat.', 'Berhasil, ringkasan sudah dibuat.', NO_TOOL)
        a, _ = make(m, host)
        out = a.run(ask(self.WRITE_TASK))
        self.assertEqual(len(m.calls), 4)
        self.assertEqual(m.calls[2]['msgs'][-1]['content'], NUDGE_MARK + WRITE_NUDGE)
        self.assertIn('masih GAGAL', m.calls[3]['msgs'][-1]['content'])
        self.assertEqual(out['content'], 'Berhasil, ringkasan sudah dibuat.\n\n' + WRITE_WARN)

    def test_write_claims_and_requests_detected(self):
        from piluzero_core.agent import asks_write, claims_write
        for text in ('Ringkasan telah dibuat dan diverifikasi.', 'File berhasil disimpan.', 'Sudah saya tulis ke ringkasan.txt.', 'File created: notes.md',
                     'Tidak ada file yang dibuat, tapi saya menulis ringkasannya di bawah.'):
            self.assertTrue(claims_write(text), text)
        for text in ('File belum dibuat.', 'Tidak ada file yang dibuat atau diubah.', 'Belum ada file ringkasan.txt yang ditulis.', 'File tidak jadi dibuat.',
                     'File ringkasan.txt akan dibuat setelah kamu setuju.', 'No file was created.', "I couldn't save the file.", 'The file wasn’t created.',
                     NO_TOOL, ''):
            self.assertFalse(claims_write(text), text)
        for text in (r'buatkan game tebak angka 1-100 pakai HTML, CSS, dan JS terpisah di folder C:\tebak (index.html, gaya.css, game.js). pastikan benar benar jalan',
                     r'bikin website portofolio lengkap dengan animasi, galeri foto, dan formulir kontak yang rapi di folder D:\web',
                     r'Buat game ular. Taruh di folder C:\game ya', r'create a landing page with a hero, pricing table and footer in the folder D:\site',
                     self.WRITE_TASK, 'buat file index.html berisi game snake', 'save it to out.txt', 'ubah file config.json',
                     'Jangan ubah test.js, lalu tulis hasilnya ke file out.txt.', 'bagaimana kalau kamu buat file todo.md?', 'can you create a file notes.md',
                     # v1.1.4 release run: a long drive path puts the file name more than 40 characters after the verb
                     r'Cari di internet versi stabil terbaru dari Electron. Simpan ke C:\Data\Proyek\arsip-panjang\piluzero-real-auto\riset\electron-versi.txt dua baris.',
                     r'save the report to D:\proyek\laporan-bulanan-lengkap-untuk-tim-keuangan-2026\ringkasan-akhir.md'):
            self.assertTrue(asks_write(text), text)
        for text in ('buat ringkasan dari file data.csv', 'simpan ke memori bahwa aku suka kopi', 'apa isi file a.txt?', 'buat game\n\n[File: sketsa.png]\nisi',
                     self.BUG_TASK, "don't edit main.js", 'Tolong jangan pernah ubah file config.json', 'cara buat file .env di Node?',
                     'gimana caranya bikin file .env', 'How do I create a file in Python?', 'do not modify package.json', 'tidak usah simpan file log.txt',
                     'buat puisi tentang folder', 'buatkan rencana belajar tiga bulan untuk jadi programmer', r'jangan taruh di folder C:\x',
                     r'buat ringkasan dari C:\data\laporan-bulanan-lengkap\penjualan.csv', r'jangan ubah C:\proyek\src\main.js'):
            self.assertFalse(asks_write(text), text)

    # ---------------------------------------------------------------- requested-command guard
    RUN_TASK = 'Create game.js, then check your work: run node --check game.js and fix anything that is wrong.'
    WRITE_GAME = '<pz_write path="game.js">console.log(1)</pz_write>'
    FAKE_CHECK = 'game.js created. `node --check game.js` reported no syntax errors.'

    def test_requested_command_is_pushed_until_it_runs(self):
        # Seen while recording the v1.1.3 explainer (best-reasoning): the files were written, then the answer said
        # "node --check game.js reported no syntax errors" without any pz_cmd.
        host = Host()
        m = FakeModel(self.WRITE_GAME, self.FAKE_CHECK, '<pz_cmd>node --check game.js</pz_cmd>', 'node --check game.js: exit 0, no errors.')
        a, ev = make(m, host)
        out = a.run(ask(self.RUN_TASK))
        self.assertEqual(len(m.calls), 4)
        self.assertEqual(m.calls[2]['msgs'][-1]['content'], NUDGE_MARK + RUN_NUDGE)
        self.assertIn('Memeriksa perintah yang diminta…', ev['delta'])
        self.assertEqual([b[0][0][0] for b in host.batches], ['write', 'cmd'])
        self.assertEqual(out['content'], 'node --check game.js: exit 0, no errors.')
        self.assertIn('[Jawaban tanpa perintah yang diminta (tidak ada pz_cmd) — diminta menjalankan sungguhan] game.js created.', out['reasoning'])

    def test_requested_command_that_never_runs_gets_an_honest_note(self):
        m = FakeModel(self.WRITE_GAME, self.FAKE_CHECK, *['node --check passed, all good.'] * RUN_MAX)
        a, _ = make(m)
        out = a.run(ask(self.RUN_TASK))
        self.assertEqual(len(m.calls), 2 + RUN_MAX)
        self.assertEqual(m.calls[3]['msgs'][-1]['content'], NUDGE_MARK + RUN_NUDGE + RUN_AGAIN)
        self.assertEqual(out['content'], 'node --check passed, all good.\n\n' + RUN_WARN)

    def test_requested_command_answered_with_no_tool_keeps_the_answer(self):
        m = FakeModel(self.WRITE_GAME, 'game.js created. Node.js is not installed on this PC, so node --check cannot run here.', NO_TOOL)
        a, _ = make(m)
        out = a.run(ask(self.RUN_TASK))
        self.assertEqual(len(m.calls), 3)
        self.assertEqual(m.calls[2]['msgs'][-1]['content'], NUDGE_MARK + RUN_NUDGE)
        self.assertEqual(out['content'], 'game.js created. Node.js is not installed on this PC, so node --check cannot run here.')

    def test_no_command_check_after_a_real_command_even_a_failing_one(self):
        for results in ([], [(True, 'pz_write -> OK'), (False, 'pz_cmd node --check game.js -> exit 1: SyntaxError')]):
            m = FakeModel(self.WRITE_GAME, '<pz_cmd>node --check game.js</pz_cmd>', 'node --check game.js fails with a SyntaxError on line 1.')
            a, ev = make(m, ScriptHost(results))
            out = a.run(ask(self.RUN_TASK))
            self.assertEqual(len(m.calls), 3)
            self.assertEqual(out['content'], 'node --check game.js fails with a SyntaxError on line 1.')
            self.assertNotIn('Memeriksa perintah yang diminta…', ev['delta'])

    def test_no_command_check_without_a_run_request_or_without_device_control(self):
        m = FakeModel(self.WRITE_GAME, self.FAKE_CHECK)
        a, ev = make(m)
        out = a.run(ask('Create game.js in the empty folder.'))
        self.assertEqual((len(m.calls), out['content']), (2, self.FAKE_CHECK))
        self.assertNotIn('Memeriksa perintah yang diminta…', ev['delta'])
        m = FakeModel(self.WRITE_GAME, self.FAKE_CHECK)
        a, ev = make(m, perms={'fileSystem': True, 'externalBrowser': True, 'deviceControl': False})
        out = a.run(ask(self.RUN_TASK))
        self.assertEqual((len(m.calls), out['content']), (2, self.FAKE_CHECK))

    def test_command_denied_by_the_user_is_not_pushed_again(self):
        class DenyCmd(Host):
            def __call__(self, calls, parallel):
                out = super().__call__(calls, parallel)
                return [{'card': {'tool': 'pc_cmd', 'input': {}, 'output': {'ok': False, 'denied': True}}, 'model': 'pz_cmd -> DITOLAK pengguna'}
                        if c['kind'] == 'cmd' else r for c, r in zip(calls, out)]
        host = DenyCmd()
        m = FakeModel(self.WRITE_GAME, '<pz_cmd>node --check game.js</pz_cmd>', 'game.js created; you denied node --check, so it was not run.')
        a, _ = make(m, host)
        out = a.run(ask(self.RUN_TASK))
        self.assertEqual(len(m.calls), 3)
        self.assertEqual(out['content'], 'game.js created; you denied node --check, so it was not run.')

    def test_missing_file_comes_first_then_the_command(self):
        # Nothing written and nothing run: the file guard pushes first, then the command guard.
        host = Host()
        m = FakeModel(self.FAKE_CHECK, self.WRITE_GAME, 'game.js written; node --check found nothing.', '<pz_cmd>node --check game.js</pz_cmd>',
                      'game.js written, node --check game.js: exit 0.')
        a, _ = make(m, host)
        out = a.run(ask(self.RUN_TASK))
        self.assertEqual(len(m.calls), 5)
        self.assertEqual(m.calls[1]['msgs'][-1]['content'], NUDGE_MARK + WRITE_NUDGE)
        self.assertEqual(m.calls[3]['msgs'][-1]['content'], NUDGE_MARK + RUN_NUDGE)
        self.assertEqual([b[0][0][0] for b in host.batches], ['write', 'cmd'])
        self.assertEqual(out['content'], 'game.js written, node --check game.js: exit 0.')
        # Still no file after the pushes: one honest note (the file's), no second push for the command.
        m = FakeModel(self.FAKE_CHECK, *['All done, node --check passed.'] * WRITE_MAX)
        a, _ = make(m)
        out = a.run(ask(self.RUN_TASK))
        self.assertEqual(len(m.calls), 1 + WRITE_MAX)
        self.assertEqual(out['content'], 'All done, node --check passed.\n\n' + WRITE_WARN)

    def test_cut_off_command_does_not_count_as_run(self):
        m = FakeModel(self.WRITE_GAME, '<pz_cmd>node --check game.js', self.FAKE_CHECK, '<pz_cmd>node --check game.js</pz_cmd>', 'exit 0.')
        a, _ = make(m)
        out = a.run(ask(self.RUN_TASK))
        self.assertEqual(len(m.calls), 5)
        self.assertEqual(m.calls[3]['msgs'][-1]['content'], NUDGE_MARK + RUN_NUDGE)
        self.assertEqual(out['content'], 'exit 0.')

    def test_run_requests_detected(self):
        from piluzero_core.agent import asks_run
        for text in (self.RUN_TASK, 'jalankan npm test', 'run the tests', 'Run `python main.py`', 'write unit tests and run them', 'jalanin tesnya',
                     'run the file main.py with python', 'Kalau sudah, jalankan npm test', 'setelah itu jalankan npm test', 'Can you run npm test?',
                     'I want you to run the tests', 'jangan jalankan npm install, lalu jalankan npm test'):
            self.assertTrue(asks_run(text), text)
        for text in ('saya sudah jalankan npm test tapi error', 'when I run npm test it fails', 'kalau kamu jalankan npm test apa hasilnya?',
                     'buat script untuk run test', 'jangan jalankan npm install', "don't run the tests", 'cara jalankan npm test?', 'how to run tests',
                     'jalankan aplikasinya', 'run it in the browser', 'the player can run and jump', 'the tests run slowly', 'Create game.js.',
                     'baca a.txt\n\n[File: a.txt]\nrun npm test', ''):
            self.assertFalse(asks_run(text), text)

    def test_run_parallel_keeps_order(self):
        def slow(c):
            time.sleep(0.05 * (3 - c))
            return c * 10
        self.assertEqual(run_parallel(slow, [0, 1, 2], True), [0, 10, 20])
        self.assertEqual(run_parallel(slow, [2], True), [20])


if __name__ == '__main__':
    unittest.main()
