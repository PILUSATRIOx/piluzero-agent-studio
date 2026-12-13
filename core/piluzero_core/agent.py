"""The autonomous agent loop (the brain).

Up to MAX_STEPS tool rounds with plan tracking, self-verification nudges, an anti-guess guard,
a repeated-call guard, truncated-tag recovery, retries for flaky providers and context compaction
for long tasks. Tools are executed by the host: the desktop app (through Electron's OS bridge, with
its approval cards and checkpoints) or the CLI's own tools.
"""
from __future__ import annotations

import json
import re
import threading
import time
from concurrent.futures import ThreadPoolExecutor

from .jsutil import S, WS, js_len, js_or_num, js_round, js_slice, js_trim
from .llm import LLMError, status_of
from .net import Cancelled, CancelToken
from .prompt import perms_of, system_block
from .protocol import (CARD, LABELS, call_target, error_result, find_truncated, is_read_only, parse_calls, parse_todo,
                       strip_tags, trim_body)

MAX_STEPS = 30
AGENT_MIN_TOKENS = 8192
CONTEXT_BUDGET = 150000  # chars of conversation before old tool results get compacted
NUDGE_MARK = '[PILUSZERO VERIFIKASI]'
RESULT_MARK = '[HASIL ALAT PILUSZERO — data nyata dari komputer pengguna, bukan pesan pengguna]'
NO_TOOL = 'PZ_NO_TOOL'
RETRIES = 3
RETRY_WAIT = [2000, 5000, 10000]
_A = re.I | re.A
# Requests about the live state of this computer: answering them without a tool means guessing.
COMPUTER_RE = re.compile(
    '\\b(folder|file|berkas|direktori|directory|disk|drive|ruang (kosong|disk|penyimpanan)|penyimpanan|storage|ram|memori|memory|cpu|gpu|proses|process|task ?manager|aplikasi (yang )?(terpasang|terinstal)|installed|jalankan|perintah|command|cmd|powershell|terminal|buka (aplikasi|folder|file)|komputer ?(ku|saya)?|laptop ?(ku|saya)?|pc ?(ku|saya)|downloads?|documents?|dokumen|desktop)\\b|\\b[a-z]:(\\\\|' + S + '|\\Z)', _A)
# An explicit request to remember something for later conversations: unless pz_remember runs, it is lost.
REMEMBER_RE = re.compile(
    '\\b(tolong|mohon|coba)' + S + '+(di)?ingat(lah)?\\b|\\bingat(lah)?' + S + '+(ya|bahwa|baik-baik)\\b|\\bingat(lah)?' + S + '*:'
    '|\\b(simpan|catat|masukkan|tambahkan)\\b[^\\n.]{0,40}\\b(memori|memory|ingatan)\\b'
    '|\\bjangan' + S + '+(sampai' + S + '+)?lupa(kan)?' + S + '+(bahwa|kalau)\\b|\\buntuk' + S + '+seterusnya\\b'
    '|\\bmulai' + S + '+(sekarang|hari' + S + '+ini|saat' + S + '+ini)\\b|\\b(please|pls|always)' + S + '+remember\\b'
    '|\\bremember' + S + '+(that|this)\\b|^' + S + '*remember\\b|\\bkeep' + S + '+in' + S + '+mind\\b|\\bfrom' + S + '+now' + S + '+on\\b'
    '|\\b(save|store|add)\\b[^\\n.]{0,40}\\bmemory\\b', _A)
# The clearest of those requests: when the model does not save it even after being asked, PILUSZERO saves the user's own
# sentence (v1.3.1). "Mulai sekarang ..." alone is not enough, it may be about this task only.
KEEP_RE = re.compile(
    '\\b(di)?ingat(lah|kan)?\\b|\\b(memori|memory|ingatan)\\b|\\bjangan' + S + '+(sampai' + S + '+)?lupa(kan)?\\b|\\buntuk' + S + '+seterusnya\\b'
    '|\\bremember\\b|\\bkeep' + S + '+in' + S + '+mind\\b', _A)
# Some providers leak the model's own tool-call format instead of PILUSZERO's tags (template tokens next to a pz_
# tool name, "to=pz_x", a JSON function call, an XML call such as <invoke name="pz_x"> / <function=pz_x> /
# <tool_call>pz_x, DeepSeek's <｜…｜> tokens): nothing runs, so the model is asked once to rewrite it as a tag.
LEAK_RE = re.compile('\\bto=pz_[a-z]+|<\\|[a-z_]{1,30}\\|>[^\\n]{0,80}\\bpz_[a-z]+|"name"' + S + '*:' + S + '*"pz_[a-z]+"'
                     '|<' + S + '*(?:[a-z_]{1,20}:)?(?:invoke|tool_call|tool_use|tool|function_call|function|call)\\b[^<>]{0,80}?\\bname'
                     + S + '*=' + S + '*["\']?pz_[a-z]+'
                     '|<' + S + '*function' + S + '*=' + S + '*["\']?pz_[a-z]+'
                     '|<' + S + '*tool_(?:call|name)' + S + '*>' + S + '*pz_[a-z]+'
                     '|<\uff5c[^\uff5c\\n]{1,40}\uff5c>[^\\n]{0,80}\\bpz_[a-z]+', _A)
LEAK_NUDGE = (' Balasanmu memakai format pemanggilan alat internal model (token seperti <|...|>, "to=pz_..." atau '
              '<invoke name="pz_...">), bukan tag '
              'PILUSZERO, jadi TIDAK ada yang dijalankan. Tulis ulang persis dalam format tag dari daftar alat, mis. '
              '<pz_remember>isi</pz_remember> atau <pz_ls path="C:\\folder"/>, atau berikan jawaban akhir biasa tanpa token khusus.')
LEAK_SHOWN = ('_Model mengirim pemanggilan alat dalam format internalnya sendiri (bukan tag PILUSZERO), jadi tidak ada yang '
              'dijalankan. Kirim ulang pesanmu, atau pilih model/combo lain._')
# A reply with no answer and no tool call (only a reasoning trace, or nothing): asked once for the final answer.
# A reply that is only a wrapper tag of the model's own answer format ("</final>", "<answer></answer>") has no answer
# either (seen in the v1.1.4 release run: best-reasoning answered the memory check with "</final>" alone).
TAG_ONLY_RE = re.compile('^' + S + '*(</?' + S + '*(final|answer|response|output|result|reply|assistant|message|analysis|commentary'
                         '|reasoning|thinking|think|solution)' + S + '*/?>' + S + '*)+$', _A)
EMPTY_NUDGE = (' Balasanmu barusan tidak berisi jawaban untuk pengguna (hanya jejak penalaran, tag kosong seperti </final>, atau kosong) dan tidak memanggil '
               'alat. Tulis sekarang jawaban akhir untuk permintaan terakhir pengguna berdasarkan informasi yang sudah ada, '
               'singkat dan jelas, atau panggil alat bila masih perlu.')
# Shown when the model still sent only a reasoning trace; the cause is unknown, so none is claimed.
REASONING_ONLY = ('_Model tidak mengirim jawaban akhir, hanya jejak penalaran. Kirim ulang pesanmu atau pilih model/combo lain. '
                  'Bila penalarannya memang panjang, naikkan **Max Tokens** di Params (mis. 16384)._')
# A success claim ("berhasil", "semua tes lulus", "fixed"); group 1 is a negation right before it ("belum berhasil").
CLAIM_RE = re.compile(
    "((\\b(belum|tidak|tak|not|never)|n't)" + S + '+(lagi' + S + '+|sepenuhnya' + S + '+|sempat' + S + '+|pernah' + S + '+|yet' + S + '+|been' + S + '+)?)?'
    '\\b(berhasil|sukses|lulus|beres|tuntas|selesai|(sudah|telah|kini|sekarang)' + S + '+(di)?(perbaiki|betulkan|benar|jalan|berjalan|berfungsi|bekerja|normal|teratasi|selesai|bisa)'
    '|pass(es|ed|ing)?|fixed|resolved|succeeded|successful(ly)?|works)\\b', _A)
# A reply saying a file was created / written / saved / changed ("telah dibuat", "berhasil disimpan", "sudah saya
# tulis", "created"). Group 1 makes it no claim: a negation or modal right before it ("belum dibuat", "tidak bisa
# menulis", "akan dibuat", "to be saved"), "tidak ada file yang dibuat" or "no file was created". Verbs joined by
# "atau" / "dan" / "or" share it ("tidak dibuat atau diubah").
_WRITE_MID = ('((bisa|dapat|sempat|pernah|perlu|jadi|akan|berhasil|sukses|benar-benar|sungguh-sungguh|be|been|yet|ever|actually|really'
              '|successfully|properly)' + S + '+){0,2}')
_WRITE_VERB = ('(di(buat|buatkan|bikin|tulis|tuliskan|simpan|simpankan|perbarui|ubah|edit)(nya)?|mem(buat|buatkan|perbarui)(nya)?'
               '|menulis(kan)?(nya)?|menyimpan(nya)?|mengubah(nya)?|mengedit(nya)?'
               '|(sudah|telah)' + S + '+(saya|aku|kami)' + S + '+(buat|tulis|simpan|perbarui|ubah|edit)(kan)?'
               '|created|wrote|written|saved|updated|modified|edited)\\b')
_WRITE_NOT = ("(\\b(belum|tidak|tak|gagal|bukan|jangan|not|never|cannot|unable" + S + "+to|failed" + S + "+to)|n['’]t)" + S + '+' + _WRITE_MID
              + '|\\b(akan|bakal|harus|wajib|perlu|bisa|dapat|boleh|ingin|mau|hendak|sebaiknya|cara|untuk|agar|supaya|sebelum|jika|kalau'
              '|bila|apabila|will|would|should|must|can|could|may|might|to|be|if|before|until)' + S + '+' + _WRITE_MID
              + '|\\b(tidak|tak|belum)' + S + '+ada' + S + '+([^' + WS + '!?]{1,40}' + S + '+){0,3}?yang' + S + '+' + _WRITE_MID
              + '|\\b(no|nothing|none)' + S + '+([^' + WS + '!?]{1,40}' + S + '+){0,3}?(was|were|is|are|has' + S + '+been|have' + S
              + '+been|had' + S + '+been|got|gets|get)' + S + '+' + _WRITE_MID)
WRITE_CLAIM_RE = re.compile('(' + _WRITE_NOT + ')?\\b' + _WRITE_VERB + '(' + S + '*(,|/)' + S + '*' + _WRITE_MID + _WRITE_VERB
                            + '|' + S + '+(atau|maupun|ataupun|dan|serta|or|and|nor)' + S + '+' + _WRITE_MID + _WRITE_VERB + ')*', _A)
# A request to create / write / save / change a file ("tulis hasilnya ke file ringkasan.txt", "buat file HTML", "ubah
# config.json"); a file named after "dari" / "from" is the source, not the target ("buat ringkasan dari file data.csv").
# A drive path counts too, however long ("Simpan ke C:\...\riset\electron-versi.txt": the file name itself can be more
# than 40 characters away; seen in the v1.1.4 release run, where the model then answered without writing anything).
# A folder named as the destination may come much later in the sentence ("buatkan game tebak angka 1-100 pakai HTML, CSS,
# dan JS terpisah di folder C:\\…": 70 characters after the verb; missed until v1.2.0, so a false "sudah dibuat" passed).
ASK_WRITE_RE = re.compile('\\b(tulis|tuliskan|tulisin|buat|buatkan|buatin|bikin|bikinkan|bikinin|simpan|simpankan|simpenin|catat|catatkan'
                          '|ubah|ubahlah|edit|perbarui|tambahkan|ganti|ekspor|taruh|taro|letakkan|tempatkan|export|write|create|save|generate|update|modify|put|place)\\b'
                          '(((?!\\b(dari|from|pada)\\b)[^\\n.!?]){0,40}?(\\b(files?|berkas)\\b|\\w\\.[a-z][a-z0-9]{0,4}\\b|\\b[a-z]:\\\\)'
                          '|((?!\\b(dari|from|pada)\\b)[^\\n.!?]){0,200}?\\b(di|ke|dalam|in|into|to|under|inside)' + S + '+(the' + S + '+)?'
                          '(folder\\b|direktori\\b|directory\\b|[a-z]:\\\\))', _A)
# The words right before such a verb that make it a prohibition or a how-to question (up to two filler words between).
NOT_ASK_RE = re.compile('\\b(jangan|janganlah|jgn|tanpa|tidak' + S + '+usah|tak' + S + '+usah|gak' + S + '+usah|ga' + S + '+usah|nggak' + S
                        + '+usah|gausah|tidak' + S + '+perlu|tak' + S + '+perlu|dilarang|not|never|dont|\\w*n[\'’]t|cara|caranya|bagaimana|gimana'
                        + '|how' + S + '+to|how' + S + '+(do|can|should|would)' + S + '+(i|you|we))' + S
                        + '+((pernah|perlu|usah|sampai|lagi|kamu|kau|lu|you|ever|to)' + S + '+){0,2}$', _A)
WRITE_NUDGE = (' Pengguna meminta file ditulis atau diubah, tetapi dalam tugas ini belum ada pz_write atau pz_edit yang berhasil '
               'dan tidak ada perintah yang dijalankan, jadi penulisan itu BELUM terjadi di komputer ini, apa pun isi jawabanmu. '
               'Kerjakan SEKARANG: tulis filenya dengan pz_write (atau ubah dengan pz_edit), baca ulang dengan pz_read untuk '
               'verifikasi, lalu berikan jawaban akhir. Jika kamu perlu bertanya dulu kepada pengguna, file itu memang tidak '
               'bisa dibuat dan jawabanmu sudah menjelaskan alasannya, file itu sudah ada sebelum tugas ini, atau pengguna '
               'tidak meminta file dibuat atau diubah, balas persis: ' + NO_TOOL)
# Asked again: combos hand each request to another model, and two weak ones in a row ("game sudah dibuat" without a
# single pz_write) ended a real task with no file at all.
WRITE_MAX = 3
WRITE_AGAIN = ' Ini sudah diminta sebelumnya dan masih belum ada file yang ditulis: daftar centang, blok kode, atau kalimat "sudah dibuat" tidak membuat file apa pun. Kirim hanya tag-nya, satu untuk tiap file, persis seperti ini: <pz_write path="C:\\folder\\nama.ext">isi lengkap file</pz_write>'
# An honest "the file was not made, because …" is not asked again.
NOT_WRITTEN_RE = re.compile("\\b(tidak|belum|gagal|tak|not|cannot|unable|couldn['’]t|can['’]t|didn['’]t|wasn['’]t)\\b[^.!?\\n]{0,40}\\b(dibuat|ditulis|diubah|disimpan|terbuat|tersimpan|membuat|menulis|mengubah|menyimpan|created|written|saved|changed|create|write|save|change|make|made)\\b", _A)
RUN_MAX = 2
RUN_AGAIN = ' Ini sudah diminta sebelumnya dan masih belum ada perintah yang dijalankan: menuliskan perintah atau hasilnya di jawaban tidak menjalankan apa pun. Kirim hanya tag-nya, persis seperti ini: <pz_cmd cwd="C:\\folder">perintah</pz_cmd>'
WRITE_WARN = ('_Catatan PILUSZERO: dalam tugas ini tidak ada file yang benar-benar ditulis atau diubah (tidak ada pz_write/pz_edit '
              'yang berhasil dan tidak ada perintah yang dijalankan). Kirim ulang permintaanmu bila file itu memang perlu dibuat._')
# A request to run a command, a script or the tests ("run node --check game.js", "jalankan npm test", "run the tests",
# "eksekusi `python main.py`", "write unit tests and run them"). A dot inside a word ("game.js") does not end the gap.
ASK_RUN_RE = re.compile('\\b(run|execute|jalankan|jalanin|eksekusi|eksekusikan)\\b(([^\\n.!?]|\\.(?=[^' + WS + '])){0,40}?)'
                        '(`[^`\\n]+`|\\b(node|npm|npx|yarn|pnpm|bun|deno|python3?|py|pip3?|pytest|git|powershell|pwsh|cmd|bash|dotnet|cargo'
                        '|gradle|mvn|tsc|eslint|vitest|jest|mocha|php|ruby|java|javac|gcc|perintah(nya)?|commands?|scripts?|skrip(nya)?'
                        '|(unit' + S + '+)?(tests?|tes|testing)(nya)?|them)\\b)', _A)
# The words right before such a verb that make it a report or a condition, not a request ("saya sudah jalankan npm
# test", "when I run npm test", "kalau kamu jalankan", "script untuk run test"), up to three filler words between.
NOT_RUN_RE = re.compile('\\b(i|we|they|he|she|saya|aku|kami|gue|gua|gw|dia|mereka|sudah|telah|udah|pernah|sempat|already|when|whenever'
                        '|if|kalau|kalo|jika|bila|ketika|saat|waktu|setelah|habis|untuk|for)' + S + '+((you|kamu|anda|lu|sudah|telah'
                        '|udah|pernah|coba|baru|just|already|also|then|tried|try|to)' + S + '+){0,3}$', _A)
RUN_NUDGE = (' Pengguna meminta perintah, skrip, atau tes dijalankan (mis. `node --check`, `npm test`), tetapi dalam tugas ini '
             'belum ada pz_cmd yang dijalankan, jadi hasil perintah apa pun yang kamu tulis BUKAN hasil nyata dari komputer ini. '
             'Kerjakan SEKARANG: jalankan perintah yang diminta dengan pz_cmd, baca output aslinya, perbaiki bila ada error, '
             'lalu berikan jawaban akhir berdasarkan output itu. Jika kamu perlu bertanya dulu kepada pengguna, perintah itu '
             'memang tidak bisa dijalankan di komputer ini dan jawabanmu sudah menjelaskan alasannya, atau pengguna tidak '
             'meminta perintah dijalankan (mis. hanya menceritakan perintah yang sudah ia jalankan sendiri), balas persis: ' + NO_TOOL)
MEM_WARN = ('_Catatan PILUSZERO: permintaanmu untuk diingat BELUM tersimpan ke memori jangka panjang (tidak ada pz_remember '
            'yang dijalankan), jadi tidak akan terbawa ke percakapan berikutnya. Kirim ulang permintaanmu untuk menyimpannya._')
MEM_SAVED = ('_Catatan PILUSZERO: modelnya tidak menyimpan permintaanmu, jadi PILUSZERO sendiri yang menyimpan kalimatmu apa adanya ke '
             'memori jangka panjang._')
RUN_WARN = ('_Catatan PILUSZERO: kamu meminta perintah dijalankan, tetapi dalam tugas ini tidak ada perintah yang benar-benar '
            'dijalankan (tidak ada pz_cmd), jadi hasil perintah atau tes yang disebut di atas bukan hasil nyata. Kirim ulang '
            'permintaanmu bila perintah itu memang perlu dijalankan._')
# A reply that only announces what the agent is about to do ("Saya akan memeriksa kode sumber…", "Let me check…")
# and calls no tool: nothing was done. It counts when a sentence starts with the announcement; an offer after a
# condition ("Jika Anda mau, saya akan…") does not, nor does a reply ending with a question to the user.
# Emoji / surrogates are kept out of the length-limited parts so both engines count the same.
_NO_ASTRAL = '\U00010000-\U0010ffff\ud800-\udfff'
_INTENT_VERB_ID = (
    '(cek|mengecek|ngecek|periksa|memeriksa|lihat|melihat|liat|baca|membaca|buka|membuka|cari|mencari|nyari|jalankan|menjalankan|jalanin|'
    'perbaiki|memperbaiki|betulkan|membetulkan|benahi|membenahi|benerin|betulin|buat|membuat|bikin|buatin|bikinin|tulis|menulis|edit|mengedit|ngedit|'
    'ubah|mengubah|ganti|mengganti|analisis|menganalisis|analisa|menganalisa|telusuri|menelusuri|selidiki|menyelidiki|uji|menguji|'
    'tes|test|ngetes|mengetes|instal|install|menginstal|menginstall|pasang|memasang|hapus|menghapus|salin|menyalin|pindahkan|memindahkan|'
    'unduh|mengunduh|download|siapkan|menyiapkan|kerjakan|mengerjakan|kerjain|ngerjain|lanjutkan|melanjutkan|mulai|memulai|pindai|memindai|scan|'
    'ambil|mengambil|eksekusi|mengeksekusi|verifikasi|memverifikasi|pastikan|memastikan|tambahkan|menambahkan|perbarui|memperbarui|update|'
    'tampilkan|menampilkan|kumpulkan|mengumpulkan|identifikasi|mengidentifikasi|selesaikan|menyelesaikan|tangani|menangani|debug|'
    'terapkan|menerapkan|susun|menyusun|rapikan|merapikan|bersihkan|membersihkan|mencoba|beresin)(nya|kan|in|lah)?\\b')
_INTENT_VERB_EN = (
    '(check|look|read|open|search|find|run|execute|fix|repair|create|write|edit|update|modify|change|analy[sz]e|inspect|examine|'
    'investigate|install|delete|remove|copy|move|download|start|begin|continue|proceed|test|verify|explore|scan|list|build|implement|'
    'debug|review|try|use|call|fetch|gather|identify|locate|view|see|take|make|add|apply|patch|refactor|set' + S + '+up|setup|work|dig|'
    'trace|grep|compile|go|dive)\\b')
_INTENT_SUBJ = '(saya|aku|kami|gue|gua|gw)'
_INTENT_PATTERN = (
    '(^|[.!:;]' + S + '|\\n)[' + WS + '\\-*\u2022>#_]*'
    '((baik|baiklah|oke|okay|ok|siap|sip|tentu|nah|sekarang|selanjutnya|lalu|kemudian|pertama|pertama-tama|berikutnya|jadi|bro|bos|kak|'
    'gan|sob|alright|sure|now|first|next|then|great|so|got|understood)\\b[' + WS + ',:!]*){0,2}'
    '((?!(jika|jikalau|kalau|kalo|klo|bila|apabila|bilamana|seandainya|andai|andaikan|misal|misalnya|asal|asalkan|selama|setelah|'
    'sesudah|begitu|ketika|saat|sewaktu|nanti|kapan|if|when|whenever|once|after|should|unless)\\b)'
    '[^' + WS + '.!?,' + _NO_ASTRAL + '][^.!?\\n,' + _NO_ASTRAL + ']{0,80},' + S + '*)?'
    '(' + _INTENT_SUBJ + S + '+(akan|mau|hendak|segera|bakal|bakalan|perlu|harus|ingin)(' + S + '+(coba|mulai|langsung|segera|lanjut|dulu|sekarang|kemudian|'
    'lalu|juga|terlebih' + S + '+dahulu)){0,2}' + S + '+(dengan' + S + '+)?' + _INTENT_VERB_ID
    + '|' + _INTENT_SUBJ + S + '+(coba' + S + '+)?' + _INTENT_VERB_ID + '[^\\n!?' + _NO_ASTRAL + ']{0,60}?\\b(dulu|duluan|terlebih' + S + '+dahulu)\\b'
    '|(akan|biar|biarkan|coba|mari|ayo|yuk|izinkan)' + S + '+(saya|aku|kami|kita|gue|gw)' + S + '+((coba|mulai|langsung|segera)' + S + '+)?'
    '(dengan' + S + '+)?' + _INTENT_VERB_ID
    + "|(i['\u2019]ll|i" + S + "+will|i['\u2019]m" + S + '+(going' + S + '+to|gonna)|i' + S + '+am' + S + '+going' + S + '+to|let' + S + '+me|'
    "let['\u2019]s|let" + S + "+us|we['\u2019]ll|we" + S + '+will|i' + S + '+need' + S + '+to|i' + S + '+shall)' + S + '+((first|now|then|quickly|also|next|'
    'just|go' + S + '+ahead' + S + '+and|try' + S + '+to)' + S + '+){0,2}' + _INTENT_VERB_EN +
    # "Menunggu hasil pencarian …": every tool result comes by itself, there is nothing to wait for.
    '|((saya|aku|kami|gue|gua|gw)' + S + '+)?((masih|sedang|lagi)' + S + '+)?(menunggu|nunggu|nungguin)\\b[^\\n.!?' + _NO_ASTRAL + ']{0,40}?\\b(hasil|hasilnya|output|respons|keluaran)\\b'
    "|(i['\u2019]m" + S + '+|i' + S + '+am' + S + '+|still' + S + '+)?(waiting' + S + '+for|awaiting)\\b[^\\n.!?' + _NO_ASTRAL + ']{0,40}?\\b(results?|outputs?|responses?)\\b)')
INTENT_RE = re.compile(_INTENT_PATTERN, _A)
# Nothing has been run yet: then any verb counts, not only the known ones ("Saya akan mereproduksi kegagalan…" ended a
# real task after one request), except the verbs of a conversation ("saya akan menjawab santai", "I will be happy to").
_TALK_ID = ('(?!(menjawab|membalas|merespons|merespon|membantu|menjelaskan|menerangkan|menceritakan|membahas|mengingat|memanggil|menyebut|menyapa|menunggu|menanti|memberi|'
            'memberikan|memakai|menggunakan|menyesuaikan|menjaga|menghindari|mengikuti|menerima|menolak|menghormati|memahami|merasa|menyampaikan|mengatakan|memperhatikan|mempertahankan|menemani|mengetahui|meminta|menanyakan|memastikan' + S + '+(dulu' + S + '+)?apakah)(mu|nya|kan|i)?\\b)')
_TALK_EN = '(?!(be|help|assist|answer|explain|remember|respond|reply|wait|keep|always|never|not|give|tell|know|say|refer|address|stick|avoid|follow|note|mention|respect|need|have|love|gladly|happily|leave|assume|admit|share|stay|call|speak|talk|no|only|also|just)\\b)'
INTENT_ANY_RE = re.compile(_INTENT_PATTERN.replace(_INTENT_VERB_ID, '(' + _INTENT_VERB_ID + '|' + _TALK_ID + 'me[a-z-]{3,}\\b)')
                           .replace(_INTENT_VERB_EN, '(' + _INTENT_VERB_EN + '|' + _TALK_EN + '[a-z]{3,}\\b)'), _A)
INTENT_MAX = 2
INTENT_NUDGE = (' Balasanmu hanya menyebutkan apa yang AKAN kamu kerjakan, tetapi tidak memanggil alat apa pun, jadi belum ada '
                'yang dikerjakan dan tidak ada hasil yang perlu ditunggu. Kerjakan SEKARANG: panggil alat yang sesuai (hanya tag) dan lanjutkan sampai permintaan pengguna '
                'tuntas, jangan berhenti hanya untuk mengumumkan rencana. Jika permintaan ini memang tidak membutuhkan alat, atau '
                'kamu perlu jawaban dari pengguna dulu, balas persis: ' + NO_TOOL)
TRANSIENT_RE = re.compile('\\b(429|500|502|503|504|520|522|524|529)\\b|rate.?limit|overload|timeout|timed out|network|failed to fetch|fetch failed|ECONN|socket|stream error|temporar|unavailable|kosong|empty', _A)
_AUTH_RE = re.compile('\\b(401|403)\\b|unauthor|invalid[^\\n\\r\\u2028\\u2029]*key', _A)


def text_of(c) -> str:
    """A message's text (image parts of a multimodal message do not count)."""
    if isinstance(c, list):
        return '\n'.join((p.get('text') or '') if isinstance(p, dict) and p.get('type') == 'text' and isinstance(p.get('text'), str) else '' for p in c)
    return c if isinstance(c, str) else ('' if not c else str(c))


def last_user_text(msgs) -> str:
    for m in reversed(msgs):
        if m.get('role') == 'user':
            return text_of(m.get('content'))
    return ''


def typed_text(t) -> str:
    """Only what the user typed: attached files are appended as "[File: name]" sections."""
    return str(t or '').split('\n\n[File: ')[0]


def join_text(a: str, b: str) -> str:
    return a + '\n\n' + b if (a and b) else (a or b or '')


def asked_about_computer(text: str) -> bool:
    return COMPUTER_RE.search(typed_text(text)) is not None


def asked_to_remember(text: str) -> bool:
    return REMEMBER_RE.search(typed_text(text)) is not None


def remember_note(text: str) -> str:
    """The user's own sentence, ready to be saved, when it clearly asks to be remembered; '' when that is not certain."""
    note = re.sub(S + '+', ' ', js_trim(typed_text(text)))
    return note if js_len(note) <= 600 and not note.endswith('?') and KEEP_RE.search(note) else ''


# The whole answer is the caption of a step ("Menentukan kota Takengon."), seen with best-fast after one column of a form.
CAPTION_RE = re.compile('^(sedang' + S + '+)?(menentukan|memilih|mengisi|mengisikan|mengetik|mengetikkan|mengklik|menekan|membuka|memeriksa|mengecek|mencari|membaca|menjalankan|menganalisis|memuat|mengirim|mengirimkan|melanjutkan|mengambil|mengumpulkan|memproses)'
                        '\\b[^\\n.!?:' + _NO_ASTRAL + ']{0,60}[.…]{0,3}\\Z', _A)


def announces_intent(text, nothing_run=False) -> bool:
    t = js_trim(str(text or ''))
    return bool(t) and not t.endswith('?') and ((INTENT_ANY_RE if nothing_run else INTENT_RE).search(t) is not None or CAPTION_RE.search(t) is not None)


def tag_only(text) -> bool:
    return TAG_ONLY_RE.search(str(text or '')) is not None


def claims_success(text) -> bool:
    return any(not m.group(1) for m in CLAIM_RE.finditer(str(text or '')))


def claims_write(text) -> bool:
    return any(not m.group(1) for m in WRITE_CLAIM_RE.finditer(str(text or '')))


def asks_write(text: str) -> bool:
    # A verb right after a prohibition or a how-to question is not a request ("jangan ubah test.js", "don't edit
    # main.js", "cara buat file .env", "how do I create a file"); the next match in the text still counts.
    # Characters beyond U+FFFF (emoji) become one plain symbol: JavaScript counts them as two units, which would
    # make the 40-character gap of ASK_WRITE_RE, and so the first match, differ between the two engines.
    t = ''.join('~' if ord(c) > 0xFFFF else c for c in typed_text(text))
    return any(NOT_ASK_RE.search(t[:m.start()]) is None for m in ASK_WRITE_RE.finditer(t))


def asks_run(text: str) -> bool:
    # Same rules as asks_write, plus a report or a condition right before the verb ("saya sudah jalankan npm test").
    t = ''.join('~' if ord(c) > 0xFFFF else c for c in typed_text(text))
    return any(NOT_ASK_RE.search(t[:m.start()]) is None and NOT_RUN_RE.search(t[:m.start()]) is None for m in ASK_RUN_RE.finditer(t))


def _studio_did(c, r, key) -> bool:
    """Sub-agents, a mission or an export (pz_studio) say in their card how many files they changed / commands they ran:
    without this the main agent, which wrote nothing itself, got the note that no file was written."""
    card = r.get('card') if isinstance(r, dict) else None
    out = card.get('output') if isinstance(card, dict) else None
    n = out.get(key) if isinstance(out, dict) else None
    return c['kind'] == 'studio' and isinstance(n, (int, float)) and not isinstance(n, bool) and n > 0


def ran_command(rnd) -> bool:
    """Whether a tool round ran a command (pz_cmd, also one that failed; not one the user denied)."""
    return any((c['kind'] == 'cmd' and not _denied(r)) or _studio_did(c, r, 'commands') for c, r in rnd)


def _denied(r) -> bool:
    card = r.get('card') if isinstance(r, dict) else None
    out = card.get('output') if isinstance(card, dict) else None
    return isinstance(out, dict) and out.get('denied') is True


def file_work(rnd) -> bool:
    """Whether a tool round may have written files: a command that ran (it may write files), or a pz_write / pz_edit
    that did not fail."""
    return any((c['kind'] in ('cmd', 'proc') and not _denied(r)) or (c['kind'] in ('write', 'edit') and not failed_line(r))
               or _studio_did(c, r, 'changed') or _studio_did(c, r, 'commands') for c, r in rnd)


def memory_settled(rnd) -> bool:
    """Whether a pz_remember really saved something (or the user said no): a call that failed saved nothing."""
    return any(c['kind'] == 'remember' and (_denied(r) or not failed_line(r)) for c, r in rnd)


def write_denied(rnd) -> bool:
    """Whether the user denied a pz_write / pz_edit / pz_cmd in a tool round: the agent must not be pushed to do it again."""
    return any(c['kind'] in ('write', 'edit', 'cmd') and _denied(r) for c, r in rnd)


def claim_nudge(lines) -> str:
    return (' Jawaban akhirmu menyatakan berhasil, tetapi hasil alat berikut masih GAGAL dan belum disusul hasil yang berhasil:\n'
            + '\n'.join('- ' + l for l in lines)
            + '\nJangan menyatakan berhasil tanpa bukti. Perbaiki lalu verifikasi dengan alat (mis. jalankan ulang perintah yang gagal), '
            'atau tulis jawaban akhir yang jujur tentang apa yang sudah dan belum berhasil. Jika jawabanmu memang sudah sesuai '
            'hasil alat (kegagalan itu memang diharapkan atau sudah kamu jelaskan), balas persis: ' + NO_TOOL)


def failed_line(r) -> str:
    """First line of a tool result whose card says ok: false ('' when the tool did not fail)."""
    card = r.get('card') if isinstance(r, dict) else None
    out = card.get('output') if isinstance(card, dict) else None
    if not isinstance(out, dict) or out.get('ok') is not False:
        return ''
    return js_slice(str(r.get('model') or '').split('\n')[0], 0, 200) or str(card.get('tool') or 'alat') + ' -> GAGAL'


def cmd_key(c) -> str:
    return js_trim(re.sub(S + '+', ' ', str(trim_body(c.get('body')) or (c.get('attrs') or {}).get('command') or '').lower()))


def track_failures(cmd_fails: list, rnd: list) -> tuple:
    """Failures a final answer must not claim away: commands that failed and have not succeeded since (the same
    command, or one containing it / contained in it), plus anything else that failed in the latest tool round."""
    cmd = list(cmd_fails)
    other = []
    for c, r in rnd:
        line = failed_line(r)
        if c['kind'] == 'cmd':
            key = cmd_key(c)
            if line:
                cmd.append([key, line])
            else:
                cmd = [f for f in cmd if f[0] not in key and key not in f[0]]
        elif line:
            other.append(line)
    return cmd, other


def compact_context(msgs: list) -> int:
    """Long autonomous runs: shrink old tool results so the conversation stays inside the context."""
    total = sum(js_len(text_of(m.get('content'))) for m in msgs)
    if total <= CONTEXT_BUDGET:
        return 0
    idx = [i for i, m in enumerate(msgs) if m.get('role') == 'user' and isinstance(m.get('content'), str) and m['content'].startswith(RESULT_MARK)]
    saved = 0
    for i in idx[:-2]:
        c = msgs[i]['content']
        n = js_len(c)
        if n <= 2500:
            continue
        msgs[i] = {'role': 'user', 'content': js_slice(c, 0, 2000) + f'\n…(hasil alat lama dipangkas {n - 2000} karakter untuk menghemat konteks; panggil alatnya lagi bila perlu)'}
        saved += n - js_len(msgs[i]['content'])
    return saved


def todo_result(c, ctx) -> dict:
    items = parse_todo(c['body'])
    if not items:
        return error_result(c, 'Rencana kosong: tulis daftar "- [ ] langkah" di dalam pz_todo.')
    ctx['plan'] = items
    done = sum(1 for t in items if t['done'])
    lines = [('[x] ' if t['done'] else '[ ] ') + t['text'] for t in items]
    return {'card': {'tool': CARD['todo'], 'input': {}, 'output': {'ok': True, 'selesai': f'{done}/{len(items)}', 'rencana': lines}},
            'model': f'pz_todo -> rencana disimpan ({done}/{len(items)} selesai)\n' + '\n'.join(lines)}


class Agent:
    """One autonomous run.

    llm(msgs, on_partial, min_tokens) -> {content, reasoning, usedModel}
    execute(calls, parallel) -> [{card, model}]  (same order as calls; never raises for a tool error)
    on_delta(content, reasoning)           progress for the UI (status lines, in order)
    on_partial(make)                       a streaming partial; make() -> (content, reasoning)
    on_cards(cards)                        tool cards, in call order, after each batch
    """

    def __init__(self, *, llm, execute, on_delta=None, on_partial=None, on_cards=None, token: CancelToken | None = None, perms=None,
                 mode='auto', info=None, memory_text='', enabled=True, retry_wait_ms=None, surface='desktop', max_steps=MAX_STEPS):
        self.llm = llm
        self.execute = execute
        self.on_delta = on_delta or (lambda content, reasoning: None)
        self.on_partial = on_partial or (lambda make: None)
        self.on_cards = on_cards or (lambda cards: None)
        self.token = token or CancelToken()
        self.perms = perms_of(perms)
        self.mode = mode or 'auto'
        self.info = info
        self.memory_text = memory_text or ''
        self.enabled = enabled
        self.retry_wait_ms = retry_wait_ms
        self.surface = surface
        self.max_steps = max_steps
        self.ctx = {'plan': None}
        self.steps = 0

    # -------------------------------------------------------------- model with retry
    def _cancelled(self) -> bool:
        return self.token.cancelled

    def _call_model(self, msgs, on_partial, mid_task: bool, on_retry):
        """Long runs must survive a provider hiccup (rate limit, 5xx, dropped stream)."""
        attempt = 0
        while True:
            try:
                return self.llm(msgs, on_partial, AGENT_MIN_TOKENS)
            except LLMError as e:
                msg = str(e)
                status = status_of(e)
                transient = TRANSIENT_RE.search(msg) is not None or status == 429 or status >= 500
                # Auth / bad-request errors are not retried; a first-step failure is retried less (user is waiting).
                if self._cancelled():
                    raise Cancelled() from None
                if not transient or attempt >= (RETRIES if mid_task else 1) or _AUTH_RE.search(msg):
                    raise
                wait = self.retry_wait_ms if self.retry_wait_ms is not None else RETRY_WAIT[attempt]
                wait = js_or_num(wait, 0) or 2000
                on_retry(attempt + 1, wait, msg)
                if self.token.wait(wait / 1000.0):
                    raise Cancelled() from None
                attempt += 1

    # -------------------------------------------------------------- tools
    def _run_batch(self, items: list, parallel: bool) -> list:
        if len(items) == 1 and items[0]['kind'] == 'todo':
            return [todo_result(items[0], self.ctx)]
        try:
            results = list(self.execute(items, parallel) or [])
        except Cancelled:
            results = []
        except Exception as e:  # the host failed as a whole: every call reports it
            results = [{'error': str(e) or type(e).__name__}] * len(items)
        results += [None] * (len(items) - len(results))
        out = []
        for c, r in zip(items, results):
            if not isinstance(r, dict) or not isinstance(r.get('model'), str):
                err = (r or {}).get('error') if isinstance(r, dict) else None
                r = error_result(c, str(err or 'Alat tidak menjawab.'))
            out.append(r)
        return out

    # -------------------------------------------------------------- the loop
    def run(self, payload: list) -> dict:
        msgs = [dict(m) for m in payload]
        if not self.enabled:
            # Agent switched off: one plain model call, no tools, guards or agent token budget (as the JS engine).
            def on_plain(p):
                self.on_partial(lambda: (p.get('content') or '', p.get('reasoning') or ''))
            last = self.llm(msgs, on_plain, 0)
            return {'content': last.get('content') or '', 'reasoning': last.get('reasoning') or '', 'usedModel': last.get('usedModel'), 'steps': 0}
        block = system_block(self.memory_text, enabled=self.enabled, perms=self.perms, info=self.info, mode=self.mode, surface=self.surface)
        if block:
            if msgs and msgs[0].get('role') == 'system':
                c0 = msgs[0].get('content')
                msgs[0] = {'role': 'system', 'content': (c0 if isinstance(c0, str) else text_of(c0)) + block}
            else:
                msgs.insert(0, {'role': 'system', 'content': js_trim(block)})
        shown = ''
        reasoning = ''
        last = None
        narration = []
        can_use_tools = self.perms['fileSystem'] or self.perms['deviceControl']
        asked = can_use_tools and asked_about_computer(last_user_text(msgs))
        request = last_user_text(msgs)  # the questions of the guards below are user messages too
        remember_asked = asked_to_remember(request)
        write_asked = can_use_tools and asks_write(last_user_text(msgs))
        wrote_files = False
        user_denied = False
        write_nudges = 0
        write_answer = ''
        write_round = -1
        run_asked = self.perms['deviceControl'] and asks_run(last_user_text(msgs))
        ran_cmd = False
        run_nudges = 0
        run_answer = ''
        run_round = -1
        nudged = False
        intent_nudges = 0
        plan_nudged = False
        mem_nudged = False
        leak_nudged = False
        empty_nudged = False
        remembered = False
        claim_nudged = False
        claim_round = -1
        cmd_fails = []
        other_fails = []
        first_answer = ''
        intent_answer = ''
        mem_answer = ''
        claim_answer = ''
        last_sig = ''
        repeats = 0
        tool_rounds = 0
        max_steps = self.max_steps
        for step in range(max_steps):
            compact_context(msgs)
            r_prefix = reasoning
            streamed = {'content': ''}

            def on_partial(p, _prefix=r_prefix, _streamed=streamed):
                _streamed['content'] = p.get('content') or ''
                self.on_partial(lambda: (strip_tags(p.get('content') or '', True), join_text(_prefix, p.get('reasoning') or '')))

            def on_retry(attempt, wait_ms, err, _reasoning=reasoning):
                self.on_delta(f'Provider gagal sementara ({js_slice(str(err), 0, 80)}) — mencoba lagi {attempt}/{RETRIES} dalam {js_round(wait_ms / 1000)} dtk…', _reasoning)

            try:
                last = self._call_model(msgs, on_partial, step > 0, on_retry)
            except Cancelled:
                # Stop pressed while the model was writing: what it already wrote stays visible.
                so_far = strip_tags(streamed['content'], True)
                shown = join_text(so_far, '_Dihentikan._') if so_far else ''
                break
            if last.get('reasoning'):
                reasoning = join_text(r_prefix, last['reasoning'])
            content = last.get('content') or ''
            calls = parse_calls(content)
            truncated = find_truncated(content)
            text = strip_tags(content)
            if tag_only(text):
                text = ''
            shown = text
            if not calls and not truncated:
                if self._cancelled():
                    break
                # Guard: a tool call written in the model's own internal format runs nothing — ask once for the pz_ tag.
                if not leak_nudged and LEAK_RE.search(content) is not None and step < max_steps - 1:
                    leak_nudged = True
                    if text:
                        reasoning = join_text(reasoning, '[Format alat tidak dikenal — diminta tulis ulang] ' + js_slice(text, 0, 300))
                    self.on_delta('Merapikan format alat dari model…', reasoning)
                    msgs.append({'role': 'assistant', 'content': content})
                    msgs.append({'role': 'user', 'content': NUDGE_MARK + LEAK_NUDGE})
                    continue
                # Guard: no answer and no tool (only reasoning, or nothing at all) — ask once for the final answer.
                if not js_trim(text) and not empty_nudged and step < max_steps - 1:
                    empty_nudged = True
                    self.on_delta('Meminta jawaban akhir dari model…', reasoning)
                    msgs.append({'role': 'assistant', 'content': content or '(kosong)'})
                    msgs.append({'role': 'user', 'content': NUDGE_MARK + EMPTY_NUDGE})
                    continue
                # Guard: a computer question answered without any tool is a guess — ask once to verify with real data.
                if not nudged and step == 0 and asked:
                    nudged = True
                    first_answer = text
                    if text:
                        reasoning = join_text(reasoning, '[Jawaban awal tanpa alat — diverifikasi ulang] ' + text)
                    self.on_delta('Memverifikasi dengan data nyata dari komputer…', reasoning)
                    msgs.append({'role': 'assistant', 'content': content or '(kosong)'})
                    msgs.append({'role': 'user', 'content': NUDGE_MARK + ' Kamu menjawab tanpa memakai alat. Jika permintaan pengguna membutuhkan data atau aksi nyata di komputer ini, panggil alat yang sesuai SEKARANG (hanya tag, tanpa menebak). Jika memang tidak membutuhkan alat sama sekali, balas persis: ' + NO_TOOL})
                    continue
                # Guard: the reply only announces what the agent will do and calls no tool, so nothing was done —
                # ask it to do it now (at most INTENT_MAX times per run).
                if (can_use_tools and intent_nudges < INTENT_MAX and step < max_steps - 1 and NO_TOOL not in content
                        and announces_intent(text, tool_rounds == 0)):
                    intent_nudges += 1
                    intent_answer = text
                    reasoning = join_text(reasoning, '[Agen baru menyebutkan rencananya tanpa mengerjakan — diminta langsung mengerjakan] ' + text)
                    self.on_delta('Agen baru menyebutkan rencananya — memintanya langsung mengerjakan…', reasoning)
                    msgs.append({'role': 'assistant', 'content': content or '(kosong)'})
                    msgs.append({'role': 'user', 'content': NUDGE_MARK + INTENT_NUDGE})
                    continue
                # Guard: the model stopped while its own plan still has open steps — push it to finish once.
                open_items = [t for t in (self.ctx['plan'] or []) if not t['done']]
                if open_items and not plan_nudged and step < max_steps - 1:
                    plan_nudged = True
                    if text:
                        reasoning = join_text(reasoning, '[Jawaban sebelum rencana selesai] ' + text)
                    self.on_delta('Rencana belum tuntas — melanjutkan…', reasoning)
                    msgs.append({'role': 'assistant', 'content': content or '(kosong)'})
                    msgs.append({'role': 'user', 'content': NUDGE_MARK + ' Rencana kerjamu masih punya langkah yang belum ditandai selesai:\n' + '\n'.join('- [ ] ' + t['text'] for t in open_items) + '\nLanjutkan mengerjakannya dengan alat sampai tuntas dan perbarui pz_todo. Jika langkah itu memang sudah selesai atau tidak bisa dikerjakan, kirim pz_todo terbaru (tandai [x]) lalu berikan jawaban akhir beserta alasannya.'})
                    continue
                no_tool = NO_TOOL in content
                # PZ_NO_TOOL answers the latest verification request: the answer given before it is kept.
                verified = nudged or intent_nudges > 0
                prior = intent_answer if intent_nudges else first_answer
                # Guard: the user asked to be remembered but the model only said so — have it really save it, once.
                if remember_asked and not remembered and not mem_nudged and step < max_steps - 1:
                    mem_nudged = True
                    mem_answer = prior if (verified and no_tool) else text
                    if text:
                        reasoning = join_text(reasoning, '[Jawaban sebelum memori disimpan] ' + text)
                    self.on_delta('Menyimpan ke memori jangka panjang…', reasoning)
                    msgs.append({'role': 'assistant', 'content': content or '(kosong)'})
                    msgs.append({'role': 'user', 'content': NUDGE_MARK + ' Pengguna memintamu mengingat sesuatu untuk percakapan berikutnya, tetapi belum ada pz_remember yang dijalankan — tanpa itu semuanya hilang saat percakapan ini selesai. Simpan SEKARANG dengan <pz_remember>fakta/preferensi pengguna, singkat dan jelas</pz_remember> (hanya tag), lalu berikan jawaban akhir. Jika pengguna sebenarnya tidak meminta apa pun untuk diingat, balas persis: ' + NO_TOOL})
                    continue
                answer = mem_answer if (no_tool and mem_nudged) else prior if (no_tool and verified) else text
                # Guard: the answer claims success while a tool result still says it failed — fix and verify, or report honestly, once.
                failing = list(dict.fromkeys([f[1] for f in cmd_fails] + other_fails))[-6:]
                if failing and not claim_nudged and step < max_steps - 1 and claims_success(answer):
                    claim_nudged = True
                    claim_answer = answer
                    claim_round = tool_rounds
                    if text:
                        reasoning = join_text(reasoning, '[Jawaban mengklaim berhasil padahal ada alat GAGAL — diverifikasi ulang] ' + text)
                    self.on_delta('Memeriksa klaim berhasil terhadap hasil alat…', reasoning)
                    msgs.append({'role': 'assistant', 'content': content or '(kosong)'})
                    msgs.append({'role': 'user', 'content': NUDGE_MARK + claim_nudge(failing)})
                    continue
                shown = claim_answer if (no_tool and claim_nudged and claim_round == tool_rounds) else answer
                claim_open = claim_nudged and claim_round == tool_rounds
                # Guard: the user asked for a file to be written or changed and nothing in this run could have done it
                # (no pz_write / pz_edit that worked, no command), whatever the answer says ("file sudah dibuat", "file X
                # berisi ...", or nothing about it): have it really write the file (asked WRITE_MAX times). PZ_NO_TOOL (it must ask first,
                # the file cannot be made and the answer says why, it existed before this task, or none was asked for)
                # keeps the answer. Still no file after that, or a file claim after a write the user denied, gets
                # an honest note.
                noted = False
                # PZ_NO_TOOL does not turn "saya perlu membaca halaman rilis dulu" into an answer: the work is still open.
                promised = no_tool and write_nudges > 0 and write_asked and not wrote_files and announces_intent(write_answer, True)
                if promised:
                    shown = write_answer
                if no_tool and write_nudges and not claim_open and not promised:
                    if write_round == tool_rounds:
                        shown = write_answer
                elif write_asked and not wrote_files:
                    # Asked again only for a false claim or when nothing at all was run; never for an honest "not made".
                    again = (tool_rounds == 0 or promised or claims_write(shown) or announces_intent(shown, True)) and not NOT_WRITTEN_RE.search(shown)
                    if (not write_nudges or (write_nudges < WRITE_MAX and again)) and not user_denied and not claim_open and step < max_steps - 1:
                        write_nudges += 1
                        write_answer = shown
                        write_round = tool_rounds
                        if text:
                            reasoning = join_text(reasoning, '[Jawaban tanpa file yang diminta (tidak ada pz_write/pz_edit) — diminta menulis sungguhan] ' + text)
                        self.on_delta('Memeriksa file yang diminta…', reasoning)
                        msgs.append({'role': 'assistant', 'content': content or '(kosong)'})
                        msgs.append({'role': 'user', 'content': NUDGE_MARK + WRITE_NUDGE + (WRITE_AGAIN if write_nudges > 1 else '')})
                        continue
                    if write_nudges or claims_write(shown) or not (user_denied or claim_open):
                        shown = join_text(shown, WRITE_WARN)
                        noted = True
                # Guard: the user asked for a command, a script or the tests to be run and no command ran in this task,
                # whatever the answer says (seen while recording the v1.1.3 explainer: "node --check game.js reported no
                # syntax errors" without any pz_cmd). Asked (RUN_MAX times) to really run it; PZ_NO_TOOL (it must ask first, the
                # command cannot run here and the answer says why, or none was asked for) keeps the answer. Still no
                # command after the nudge gets an honest note (one note at most: a missing file comes first).
                if no_tool and run_nudges and not claim_open:
                    if run_round == tool_rounds:
                        shown = run_answer
                elif run_asked and not ran_cmd and not noted:
                    if run_nudges < RUN_MAX and not user_denied and not claim_open and step < max_steps - 1:
                        run_nudges += 1
                        run_answer = shown
                        run_round = tool_rounds
                        if text:
                            reasoning = join_text(reasoning, '[Jawaban tanpa perintah yang diminta (tidak ada pz_cmd) — diminta menjalankan sungguhan] ' + text)
                        self.on_delta('Memeriksa perintah yang diminta…', reasoning)
                        msgs.append({'role': 'assistant', 'content': content or '(kosong)'})
                        msgs.append({'role': 'user', 'content': NUDGE_MARK + RUN_NUDGE + (RUN_AGAIN if run_nudges > 1 else '')})
                        continue
                    if run_nudges or not (user_denied or claim_open):
                        shown = join_text(shown, RUN_WARN)
                        noted = True
                # Still nothing saved after the memory check, and the model did not answer that nothing was to be saved
                # (PZ_NO_TOOL): the user's own sentence is saved; when that is not possible the answer says so.
                if remember_asked and mem_nudged and not remembered and not no_tool:
                    note = remember_note(request)
                    if note and not self._cancelled():
                        call = {'kind': 'remember', 'attrs': {}, 'body': note}
                        r = self._run_batch([call], False)[0]
                        self.on_cards([r['card']])
                        remembered = memory_settled([(call, r)]) and not _denied(r)
                    if not noted:
                        shown = join_text(shown, MEM_SAVED if remembered else MEM_WARN)
                break
            if self._cancelled():
                break
            # Text next to a tool call is narration ("let me check..."), not the answer.
            if text:
                narration.append(text)
                reasoning = join_text(reasoning, f'[Langkah {step + 1}] {text}')

            # Read-only tools run in parallel; anything that changes the computer runs one by one, in order.
            report = []
            rnd = []
            batches = []
            for c in calls:
                ro = is_read_only(c)
                if ro and batches and batches[-1]['ro']:
                    batches[-1]['items'].append(c)
                else:
                    batches.append({'ro': ro, 'items': [c]})
            for b in batches:
                if self._cancelled():
                    break
                labels = ' + '.join(LABELS.get(c['kind'], c['kind']) for c in b['items'])
                self.on_delta(f"Langkah {step + 1} · {labels}{' (paralel)' if len(b['items']) > 1 else ''}…", reasoning)
                results = self._run_batch(b['items'], b['ro'] and len(b['items']) > 1)
                self.on_cards([r['card'] for r in results])
                report.extend(r['model'] for r in results)
                rnd.extend(zip(b['items'], results))
            tool_rounds += 1
            self.steps = tool_rounds
            # before the cut-off tag is added below: a pz_cmd that was cut off never ran
            if ran_command(rnd):
                ran_cmd = True
            if truncated:
                k = truncated['kind']
                if truncated['malformed']:
                    tag = truncated['tag'].replace('<', '‹').replace('>', '›')
                    report.append(f'pz_{k} -> ERROR: format tag pz_{k} tidak valid sehingga TIDAK dijalankan (tag pembuka: {tag}). Tulis ulang persis seperti contoh di daftar alat: nilai atribut pakai tanda kutip, mis. shell="powershell", lalu isi, lalu tag penutup.')
                else:
                    report.append(f'pz_{k} -> ERROR: tag pz_{k} terpotong (balasan habis sebelum tag penutupnya), jadi TIDAK dijalankan. Kirim ulang dalam bagian lebih kecil: mis. tulis kerangka file dulu lalu tambahkan isi dengan beberapa pz_edit, atau pecah menjadi beberapa file.')
                tcard = {'tool': CARD.get(k) or 'pc_' + k, 'input': {}, 'output': {'ok': False, 'error': 'Format tag tidak valid — diminta tulis ulang.' if truncated['malformed'] else 'Tag terpotong (balasan model habis) — diminta kirim ulang lebih kecil.'}}
                self.on_cards([tcard])
                rnd.append(({'kind': k, 'attrs': {}, 'body': ''}, {'card': tcard, 'model': f"pz_{k} -> {tcard['output']['error']}"}))
            cmd_fails, other_fails = track_failures(cmd_fails, rnd)
            if file_work(rnd):
                wrote_files = True
            if memory_settled(rnd):
                remembered = True
            if write_denied(rnd):
                user_denied = True
            # Guard: the same tool calls again and again means the model is stuck.
            sig = json.dumps([[c['kind'], c['attrs'], c['body']] for c in calls], ensure_ascii=False)
            repeats = repeats + 1 if sig == last_sig else 0
            last_sig = sig
            only_polling = all(c['kind'] == 'proc' and (c['attrs'].get('action') or 'output') != 'stop' for c in calls)
            if repeats >= (8 if only_polling else 4):
                shown = join_text('\n\n'.join(narration), '_Agen berhenti: alat yang sama dipanggil berulang tanpa kemajuan. Coba beri instruksi yang lebih spesifik._')
                break
            if repeats >= (6 if only_polling else 2):
                report.append('[PERINGATAN PILUSZERO] Kamu memanggil alat yang sama berulang kali dengan hasil yang sama. Ubah pendekatan, atau berikan jawaban akhir bila tugas sudah selesai.')

            msgs.append({'role': 'assistant', 'content': content or '(memanggil alat)'})
            plan = self.ctx['plan']
            plan_line = (f"\n\nRencana saat ini ({sum(1 for t in plan if t['done'])}/{len(plan)} selesai):\n" + '\n'.join(('[x] ' if t['done'] else '[ ] ') + t['text'] for t in plan)) if plan else ''
            msgs.append({'role': 'user', 'content': RESULT_MARK + '\n\n' + '\n\n---\n\n'.join(report) + plan_line
                         + f'\n\nLanjutkan permintaan terakhir pengguna (putaran alat {step + 2} dari maks {max_steps}; ini hitungan internal PILUSZERO, bukan langkah dari pengguna). Jika ada ERROR, perbaiki lalu coba lagi. Verifikasi hasil sebelum menyatakan selesai. Pakai alat lagi bila perlu, atau berikan jawaban akhir yang rapi untuk pengguna tanpa tag alat.'})
            shown = ''
            if step == max_steps - 1:
                shown = join_text('\n\n'.join(narration), f'_Batas {max_steps} langkah alat tercapai. Kirim "lanjutkan" untuk meneruskan._')

        shown = js_trim(shown.replace(NO_TOOL, ''))
        if LEAK_RE.search(shown) is not None:
            # Still the model's internal tool-call format: say so instead of showing raw template tokens.
            shown = join_text('\n\n'.join(narration), LEAK_SHOWN)
        if not js_trim(shown) and narration:
            shown = '\n\n'.join(narration)
        if not js_trim(shown):
            if self._cancelled():
                shown = '_Dihentikan._'
            elif js_trim(reasoning):
                shown = REASONING_ONLY
            else:
                raise LLMError('Model mengembalikan balasan kosong. Combo/model ini mungkin sedang gagal di semua provider-nya.')
        return {'content': shown, 'reasoning': reasoning, 'usedModel': last.get('usedModel') if last else None, 'steps': tool_rounds}


def run_parallel(fn, items: list, parallel: bool) -> list:
    """Helper for hosts: fn(call) for every call, concurrently when allowed, results in call order."""
    if not parallel or len(items) < 2:
        return [fn(c) for c in items]
    with ThreadPoolExecutor(max_workers=min(8, len(items))) as pool:
        return list(pool.map(fn, items))
