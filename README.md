<p align="center">
  <img src="build/icon-512.png" width="132" alt="PILUSZERO logo" />
</p>

<h1 align="center">PILUSZERO — Sang Penjaga Agent Studio</h1>
<p align="center"><b>POWERED BY PILUSATRIO</b><br/>Software desktop Windows · Archival Cotton Press Edition · v1.3.1</p>

<p align="center">
  <a href="https://piluzero-a0ce4.web.app"><b>Situs resmi</b></a> ·
  <a href="#video-kenalan-dengan-piluszero"><b>Tonton video</b></a> ·
  <a href="#pasang-cepat"><b>Pasang cepat</b></a> ·
  <a href="https://github.com/PILUSATRIOx/piluzero-agent-studio/releases/latest"><b>Unduh installer terbaru</b></a> ·
  <a href="https://pilusprofile.web.app">Portofolio Pilusatrio</a>
</p>

<p align="center">
  <img src="docs/screenshots/app-agent-turbo.png" width="920" alt="PILUSZERO: agen otonom menemukan dan memperbaiki bug sampai node test.js lulus, dengan model asli lewat 9Router" />
</p>

---

PILUSZERO adalah AI Agent Studio desktop yang membungkus aplikasi web **Sang Penjaga** menjadi software Windows
produksi: berjalan **100% offline** (font, ikon, Tailwind, Mermaid semuanya lokal), punya **bridge OS native**
untuk file/perintah/aplikasi yang tunduk pada izin pengguna, browser bawaan berbasis `<webview>` yang bebas blokir
`X-Frame-Options`, dan **Auto-Update** langsung dari GitHub Releases.

## Video: kenalan dengan PILUSZERO

<p align="center">
  <a href="https://piluzero-a0ce4.web.app/#film">
    <img src="docs/video/showreel.webp" width="760" alt="Cuplikan film PILUSZERO: kota malam, kembang api, galaksi, ubur-ubur, dan mesin beat yang dibuat agen, dipandu Sang Penjaga" />
  </a>
</p>

Film 56 detik yang dipandu maskot **Sang Penjaga**. Klik gambar untuk menonton di situs, atau buka berkasnya:
[bahasa Indonesia](docs/video/showreel-id.mp4) · [English](docs/video/showreel-en.mp4). Semua proyek di dalamnya dibuat
agen PILUSZERO v1.3.1 dengan model sungguhan dan direkam apa adanya. Penjelasan lengkap 3:40 (bahasa Inggris, direkam di
v1.1.4) tetap ada: [putar di situs](https://piluzero-a0ce4.web.app/aset/film/penjelasan-lengkap.mp4).

## Dibuat oleh agennya

Lima proyek, 2.927 baris kode, tidak satu pun diketik manusia. Semuanya **bisa dimainkan langsung** di
[situs](https://piluzero-a0ce4.web.app/#karya). Kode, setiap permintaan, dan hash berkasnya ada di folder `showcase/`.

| | |
|---|---|
| <img src="docs/screenshots/karya-kota.webp" width="400" alt="Kota malam 3D dengan bulan besar" /> | <img src="docs/screenshots/karya-kembang.webp" width="400" alt="Kembang api di atas kota tepi laut dengan pantulan di air" /> |
| **[Kota malam](showcase/kota/)** · WebGL2 · 469 baris | **[Kembang api](showcase/kembang/)** · Canvas · 859 baris |
| <img src="docs/screenshots/karya-galaksi.webp" width="400" alt="Galaksi spiral ungu dengan inti keemasan" /> | <img src="docs/screenshots/karya-ubur.webp" width="400" alt="Ubur-ubur bercahaya di laut dalam" /> |
| **[Galaksi](showcase/galaksi/)** · WebGL2 · 586 baris | **[Ubur-ubur](showcase/ubur/)** · Canvas · 735 baris |
| <img src="docs/screenshots/karya-beat.webp" width="400" alt="Mesin beat 16 langkah dengan visual yang mengikuti irama" /> | <img src="docs/screenshots/app-artifact-beat.webp" width="400" alt="Mesin beat berjalan di panel Artifact PILUSZERO, di samping laporan verifikasi agen" /> |
| **[Mesin beat](showcase/beat/)** · Web Audio · 278 baris | **Di dalam aplikasi** · agen menjalankan hasilnya di panel Artifact dan memeriksanya sebelum melapor |

Ada juga game [Dial Defender](showcase/dial-defender/), dibuat agen v1.1.4 dari satu permintaan.

## Pasang cepat

Windows 10/11 x64, satu baris di PowerShell:

```powershell
irm https://raw.githubusercontent.com/PILUSATRIOx/piluzero-agent-studio/main/install.ps1 | iex
```

Skrip [`install.ps1`](install.ps1) mengambil `latest.yml` rilis terbaru (feed yang sama dengan Auto-Update),
mengunduh installer-nya, mencocokkan **ukuran + sha512**, lalu menjalankannya. File yang tidak cocok dihapus dan
tidak dijalankan; versi yang sudah terbaru tidak diunduh ulang. Tanpa jendela pemasang:
`$env:PILUZERO_SILENT = '1'` sebelum baris di atas (`$env:PILUZERO_FORCE = '1'` untuk memasang ulang).

Atau lewat **npm** (Node.js 18+), paket [`piluzero`](https://www.npmjs.com/package/piluzero) — pemasang + peluncur
CLI tanpa dependensi, dengan verifikasi yang sama:

```powershell
npx piluzero                                  # pasang / perbarui aplikasi desktop
npx piluzero doctor --ping                    # cek 9Router / Ollama / LM Studio + uji model
npx piluzero run "rapikan folder Downloads"   # agen otonom mengerjakan tugas di folder ini
```

`npm install -g piluzero` memasang perintah `piluzero` secara permanen (`piluzero chat`, `piluzero undo`, ...).
Opsi `--silent` (tanpa jendela pemasang) dan `--force` (pasang ulang).

## Tampilan

Semua gambar diambil dari aplikasi dan CLI asli dengan model sungguhan lewat 9Router
([`scripts/capture-screenshots.js`](scripts/capture-screenshots.js)); tugasnya dicek dengan menjalankan tes proyek
setelah agen selesai, bukan dari klaim agen.

| | |
|---|---|
| <img src="docs/screenshots/app-approval-tanya.png" alt="Mode Tanya: edit file menunggu persetujuan dengan diff merah/hijau" /> | <img src="docs/screenshots/cli-run.png" alt="CLI piluzero run: agen yang sama di terminal memperbaiki bug sampai tes lulus" /> |
| **Mode Tanya** — setiap edit file dan perintah menunggu kartu persetujuan (edit tampil sebagai diff). | **CLI `piluzero run`** — agen yang sama di terminal: rencana, baca, edit, jalankan tes, verifikasi. |
| <img src="docs/screenshots/app-start.png" alt="Layar awal PILUSZERO terhubung ke 9Router" /> | <img src="docs/screenshots/cli-doctor.png" alt="piluzero doctor --ping: cek 9Router, Ollama, LM Studio dan uji model" /> |
| **Layar awal** — terhubung otomatis ke server model yang benar-benar berjalan. | **`piluzero doctor --ping`** — cek 9Router / Ollama / LM Studio lalu uji model dengan pesan sungguhan. |

## Fitur utama

| Area | Isi |
|---|---|
| **Boot Intro 01 · Signal** | Animasi 60 FPS adaptif spek device, maskot Sang Penjaga + kartu loading 4 tahap (font, GPU/AI lokal, RAG vault, pre-warm UI). |
| **Sang Penjaga & Companion Pet** | 3 wujud (Automaton, Astrolabe, Tek-CRT), 5 ekspresi reaktif, 12 wujud pet (default OFF). Pet **tetap tampil di desktop** saat aplikasi di-minimize, disembunyikan, atau tertutup program lain: bisa diseret, berjalan di atas taskbar (Patrol) atau mengikuti pointer (Ikuti), menunjukkan AI sedang bekerja / butuh izin / selesai, dan **Mini Chat**-nya adalah agen yang sama dengan semua alat dan kartu izinnya. Klik di samping pet tetap sampai ke program di bawahnya. |
| **AI terhubung ke studio** | Agen memakai fitur studio sendiri lewat satu alat (`pz_studio`, 62 aksi): menjalankan halaman di panel Artifact dan membaca error-nya, browser bawaan, **melihat** layar / browser / file gambar lewat model penglihatan, setelan aplikasi, ganti model, percakapan tersimpan, papan Tasks, jadwal Cron, sub-agen, misi, skill, memori, Knowledge Vault, dan pet. Klik web, melihat layar, dan menghapus minta izin dulu (kecuali Turbo). Mode eksekusi, izin akses, dan API key **tidak bisa** diubah AI; kolom kata sandi, OTP, dan kartu selalu ditolak. |
| **Panel Artifact** | HTML, React (JSX/TSX), SVG, Mermaid, Markdown, dan proyek multi-file dari disk, masing-masing di kotak terisolasi sendiri. Setiap halaman buatan agen **dijalankan sungguhan**: bila error atau kosong, error aslinya dikirim balik ke model untuk diperbaiki (maksimal 2×), dan bila tetap rusak jawabannya mengatakan begitu. |
| **80 Skill Market** | Install/uninstall SKILL.md, Auto-Context Skill (prompt → skill relevan otomatis), Hermes Auto-Learn (`/learn`). |
| **Model AI asli** | Deteksi otomatis 9Router, Ollama dan LM Studio di komputer ini, daftar model diambil dari server yang benar-benar berjalan, model diuji dengan permintaan nyata sebelum dipakai. Server yang lambat menjawab ditunggu dan disebut lambat, bukan "tidak berjalan". Tanpa simulator, tanpa model demo, tanpa jawaban template. |
| **Local AI Runner** | Auto-Spec asli dari Windows (RAM, CPU, GPU + VRAM dari driver), rekomendasi tier model, WebGPU, pencarian HuggingFace, multi-provider (9Router, Ollama, LM Studio, OpenAI-compatible, Anthropic, Gemini, dll). |
| **Local RAG Knowledge Vault** | Unggah PDF, Word, Excel, PowerPoint, MD, TXT ke IndexedDB, chunking overlap, retrieval BM25, kutipan otomatis di prompt. |
| **Sketch-to-Code** | Whiteboard → geometri sketsa (posisi & ukuran dalam %) + gambar PNG asli ke model vision → HTML / Mermaid di panel Artifact. Model tanpa vision otomatis menerima versi teks. |
| **Dikte suara** | Rekam mikrofon → WAV 16 kHz → model Whisper (`/audio/transcriptions`) atau model audio dari server yang terhubung → teks di kolom chat / Voice Studio. Model yang menolak atau menggantung dilewati, yang berhasil diingat, dan klik mikrofon lagi membatalkan. Rekaman senyap tidak dikirim. |
| **Browser Bawaan** | `<webview>` native Electron (partisi terisolasi), tombol **Baca ke AI** membaca DOM aktif, back/forward/reload, Reader mode, buka di browser eksternal. |
| **Mode Tanya / Auto / Turbo** | Approval gate untuk aksi tulis/perintah, terlihat di tampilan mana pun dan di Mini Chat pet; **Mission Orchestrator** 4 tahap (rencana → arsitektur → build → QA) dengan model asli berantai yang memakai alat (membaca proyek, menulis ke foldernya, menguji), cek otomatis, dan QA yang bisa menyatakan GAGAL. |
| **Eval, Arena, Delegate, Cron** | Eval Bench & A/B Arena dengan latensi nyata, `/delegate` menjalankan sampai 6 sub-agen paralel yang masing-masing punya alat sendiri (file, perintah, web) dan perubahannya bisa di-undo, Cron terjadwal (format cron 5 kolom) yang benar-benar berjalan dan menulis hasilnya ke thread sendiri. |
| **Remote dari HP (LAN)** | **Aktifkan Server LAN** → scan QR dari HP di Wi-Fi yang sama → perintah dijalankan agen di komputer, jawabannya kembali ke HP. Token pairing 96-bit, **Reset Token** langsung memutus HP lama, server mati = port ditutup. |
| **12 bahasa** | id, en, ja, ko, zh, es, fr, de, ar, pt, ru, ms — brand *PILUSZERO / POWERED BY PILUSATRIO* selalu terkunci. |
| **Auto-Update** | Tombol **Update** di header: titik notifikasi berkedip + badge versi, modal catatan rilis, progress unduhan real-time (% + MB/s), *Unduh & Pasang Update*. |

### Arsitektur: Electron di depan, core Python headless di belakang

```
 Jendela studio (UI)  ──IPC──  Electron main (jembatan OS)  ──JSON-RPC stdio──  piluzero-core (Python, headless)
   kartu persetujuan            file · perintah · aplikasi                      panggilan model + fallback chain
   alat dijalankan di sini  ◄── tool.exec ─────────────────────────────────────  loop agen otonom + semua guard
```

- **Otak agen = `core/piluzero_core` (Python).** Semua panggilan model (chat, Orchestrator, `/delegate`,
  Eval/Arena, Cron) dan seluruh loop agen berjalan di core: fallback chain, streaming + jejak penalaran,
  retry untuk provider yang sedang gagal, request yang tidak mulai dijawab dalam 90 detik (router macet di satu
  provider) dibatalkan lalu dikirim ulang sekali secara otomatis, guard anti-menebak, guard niat (balasan yang
  hanya mengumumkan "Saya akan memeriksa…" tanpa memanggil alat diminta langsung mengerjakannya), guard rencana,
  guard pengulangan, guard memori
  ("tolong ingat ..." benar-benar disimpan lewat `pz_remember`, bukan hanya diiyakan; bila tetap tidak tersimpan,
  jawaban diberi catatan jujur), guard klaim (jawaban
  "berhasil" padahal perintah terakhir masih GAGAL dikembalikan ke agen untuk diperbaiki dan diverifikasi, atau
  dilaporkan apa adanya), guard file (permintaan menulis atau mengubah file yang dijawab tanpa `pz_write`/`pz_edit`
  yang berhasil dan tanpa perintah yang jalan, apa pun kata-kata jawabannya — "file sudah dibuat", "file X berisi
  …" — membuat agen benar-benar menulis filenya; larangan seperti "jangan ubah test.js" dan pertanyaan "cara buat
  file …" bukan permintaan; bila filenya tetap tidak ada, atau jawaban mengaku menulis file yang penulisannya ditolak
  pengguna, jawaban diberi catatan jujur bahwa tidak ada file yang ditulis), guard perintah (permintaan
  menjalankan perintah, skrip, atau tes — mis. `run node --check game.js`, `jalankan npm test` — yang dijawab
  tanpa `pz_cmd` sama sekali membuat agen benar-benar menjalankannya dan menjawab dari output aslinya; bila tetap
  tidak ada perintah yang jalan, jawaban diberi catatan jujur bahwa hasil perintah yang disebut bukan hasil nyata),
  balasan kosong (hanya penalaran, atau hanya tag seperti `</final>`) diminta sekali lagi jawaban akhirnya, pemulihan tag
  terpotong, tag yang ditulis dengan spasi (`< pz_edit …>`) tetap dijalankan, dan pemanggilan alat yang ditulis
  model dalam format internalnya sendiri (token `<|...|>`, JSON, atau XML seperti `<invoke name="pz_…">`) diminta
  ditulis ulang sebagai tag sehingga alatnya benar-benar jalan,
  pemadatan konteks untuk tugas panjang, dan tombol **Stop** yang memutus request model seketika.
- **Electron = antarmuka + jembatan OS.** Setiap alat yang diminta core (`pz_ls`, `pz_write`, `pz_cmd`, ...)
  dijalankan di jendela lewat bridge OS, dengan kartu persetujuan Tanya / Auto / Turbo dan checkpoint (undo)
  seperti biasa. Core tidak pernah menyentuh komputer tanpa lewat jalur izin itu.
- **Runtime Python ikut di installer** (`resources/core`, CPython resmi, terisolasi: tidak memakai atau mengubah
  Python yang mungkin terpasang di komputer). Bila core tidak bisa berjalan, studio otomatis memakai mesin
  cadangan JavaScript dan memberi tahu sekali.
- **Paritas teruji:** parser, guard, dan system prompt core identik dengan versi JavaScript pada 70.000+ kasus
  (`tests/core-parity.js`), plus 187 unit test Python (`core/tests`).
- **Bagian Rust siap pakai:** pencarian file dan isi (`pz_find`, `pz_grep`) memakai ripgrep, dan JSX/TSX di panel
  Artifact dikompilasi oxc. Keduanya ikut di installer.
- **Percakapan dan setelan** tersimpan di `%APPDATA%\PILUZERO\studio-state.json` (ditulis atomik, dengan cadangan),
  tanpa batas ±5 juta karakter milik localStorage. Data lama dipindahkan otomatis saat pertama dibuka.

### CLI `piluzero` — agen yang sama di terminal

Core yang sama juga berjalan langsung di terminal, berbagi memori (`%APPDATA%\PILUZERO\PILUZERO-MEMORY.md`) dan
checkpoint dengan aplikasi desktop:

```powershell
& "$env:LOCALAPPDATA\Programs\PILUZERO\resources\core\piluzero.cmd" doctor      # cek 9Router / Ollama / LM Studio
& "$env:LOCALAPPDATA\Programs\PILUZERO\resources\core\piluzero.cmd" config key  # simpan API key (terenkripsi DPAPI)
& "$env:LOCALAPPDATA\Programs\PILUZERO\resources\core\piluzero.cmd" chat        # percakapan agen interaktif
& "$env:LOCALAPPDATA\Programs\PILUZERO\resources\core\piluzero.cmd" run "rapikan folder Downloads"
& "$env:LOCALAPPDATA\Programs\PILUZERO\resources\core\piluzero.cmd" undo        # batalkan perubahan file terakhir
```

Path di atas untuk pemasangan per pengguna (bawaan). Bila dipasang untuk semua pengguna, `piluzero.cmd` ada di
`C:\Program Files\PILUZERO\resources\core\`; pemasang cepat menampilkan path yang tepat setelah selesai.
Paling ringkas lewat npm: `npx piluzero doctor`, `npx piluzero chat`, dst. — menemukan aplikasi terpasang sendiri
di lokasi mana pun.

Mode izin sama seperti di aplikasi (`--mode ask|auto|turbo`, `--yes`); API key hanya dibaca dari
`PILUZERO_API_KEY` atau disimpan terenkripsi untuk user Windows ini, tidak pernah sebagai teks biasa.

Tampilannya mengikuti gaya studio (karat → emas): logo dan panel info di awal, setiap langkah agen sebagai
`▸ Langkah N` dengan alat yang dipakai (`┊ √ edit file  src\ongkir.js  1 perubahan`, `┊ × jalankan  node test.js
exit 1`), baris status yang menunjukkan apa yang sedang dikerjakan dan sudah berapa detik, lalu jawaban akhir
dalam panel beserta ringkasan waktu, jumlah langkah, file yang berubah, dan perintah undo. Bahasa tampilan
mengikuti Windows (Indonesia atau Inggris); ganti dengan `piluzero config set language id|en`, `/bahasa` di
chat, atau env `PILUZERO_LANG`. Keluaran ke pipe / file dan `--json` tetap polos tanpa kode warna.

<p align="center">
  <img src="docs/screenshots/cli-chat.png" width="760" alt="piluzero chat: logo PILUSZERO bergradasi karat ke emas, panel info, daftar perintah, dan jawaban Sang Penjaga dari model asli" />
</p>

### Model AI asli — tanpa simulator

Saat dibuka, PILUSZERO memeriksa server model di komputer ini: **9Router** (`localhost:20128`), **Ollama** (`localhost:11434`) dan **LM Studio** (`localhost:1234`). Server yang berjalan langsung dipakai; model terbaik dipilih (combo 9Router lebih dulu) dan diuji dengan permintaan sungguhan. Jika server meminta API key, bar setup di atas kolom chat meminta key-nya, mengujinya tanpa memakai kuota token, lalu menyimpannya terenkripsi.

Tanpa model yang terhubung, Sang Penjaga tidak berpura-pura menjawab: ia menjelaskan apa yang terdeteksi dan cara menghubungkannya. Alat lokal (RAG, `/ls`, `/cmd`, dsb.) tetap berjalan dan hasilnya ditandai sebagai hasil alat, tanpa telemetri palsu (TTFT / tok/s hanya untuk jawaban model).

### Native OS bridge (`window.piluzeroDesktop`)

| API | Izin di *Params → Izin Akses Komputer* |
|---|---|
| `listDir`, `readFile`, `writeFile` | Akses File & Folder |
| `openExternal(url)` | Browser Eksternal |
| `runCommand(cmd, cwd)`, `launchApp(target)` | Operasi & Kontrol Device — konfirmasi native di mode **Tanya**/**Auto**, otonom di **Turbo** |
| `encryptSecret` / `decryptSecret` | API key disimpan terenkripsi dengan Electron `safeStorage` (Windows DPAPI) |
| `detectAI`, `checkAIKey`, `systemSpec` | Deteksi server model lokal, uji API key tanpa token, spesifikasi hardware asli |
| `remote.start/stop/status` | Server LAN untuk remote dari HP (mati sampai diaktifkan pengguna) |

Izin ditegakkan di *main process*, bukan hanya di UI. Path relatif mengacu ke `Documents\PILUZERO Workspace`.
Perintah chat desktop: `/ls <folder>`, `/read <file>`, `/write <file> | <isi>`, `/cmd <perintah>`, `/launch <aplikasi|file|URL>`.

**Agen Otonom (bahasa natural).** Saat memakai provider live (9Router, Ollama, atau API apa pun yang kompatibel OpenAI), Sang Penjaga bekerja sebagai agen otonom. Ia menyusun rencana, mengerjakan langkah demi langkah, memverifikasi hasilnya, dan memperbaiki error sendiri, sampai 30 langkah alat per pesan. Contoh: *"perbaiki bug di proyek C:\app sampai tesnya lulus"*, *"cari versi terbaru Electron lalu simpan ke file"*, *"cek sisa ruang disk C"*. Setiap alat yang dijalankan tampil sebagai kartu dengan status OK, GAGAL, atau DITOLAK.

| Kelompok | Alat |
| --- | --- |
| File | lihat folder, baca file (bisa per rentang baris; PDF, Word, Excel, PowerPoint di aplikasi desktop), cari file (glob, rekursif), cari isi teks (grep/regex), tulis file, edit presisi (blok SEARCH/REPLACE), hapus aman ke Recycle Bin |
| Sistem | perintah cmd / PowerShell (cwd, timeout), proses latar belakang (server dev, dsb.: mulai, lihat output, hentikan), buka aplikasi / file / URL |
| Internet | web search (halaman hasil dibuka di jendela Chromium tersembunyi yang dikunci — mesin pencari memberi hasil acak ke klien HTTP biasa; hasil yang tidak berhubungan dengan kata kunci tidak pernah diteruskan ke agen), baca halaman web / API sebagai teks + daftar link |
| Studio | `pz_studio`: Artifact, browser bawaan, melihat layar / gambar, setelan, model, percakapan, Tasks, Cron, sub-agen, misi, skill, memori, Vault, pet |
| Agen | rencana kerja (todo) dengan penjaga "rencana belum tuntas", memori jangka panjang lintas percakapan dengan penjaga "minta diingat = benar-benar disimpan" |

Tampilan tetap rapi saat agen bekerja panjang: semua alat dalam satu balasan dikumpulkan di panel **Aktivitas agen** (satu baris per alat dengan status, rencana kerja di atasnya, bisa dibuka untuk melihat input/output lengkap). Setiap file yang ditulis, diedit, atau dihapus agen disimpan sebagai **checkpoint** — tombol **↶ Batalkan perubahan file** mengembalikan semuanya ke kondisi sebelum balasan itu. File baru yang dibuat perintah agen (`pz_cmd`) di folder kerjanya juga tercatat dan ikut dihapus saat dibatalkan; isi file lama yang diubah lewat perintah tidak bisa dikembalikan, karena itu agen diarahkan menulis isi file lewat `pz_write`/`pz_edit`. Jika tugas selesai saat Anda sedang di aplikasi lain, PILUSZERO mengirim **notifikasi Windows**.

Optimasi agen: alat baca (folder, file, pencarian, web) berjalan **paralel**; panggilan model yang gagal sementara (429/5xx/stream putus) **dicoba ulang otomatis** tanpa membuang pekerjaan; file instruksi proyek `AGENTS.md` / `CLAUDE.md` / `PILUSZERO.md` otomatis dibaca saat agen membuka foldernya.

Penjaga bawaan: agen dipaksa memverifikasi data komputer alih-alih menebak, tidak boleh menyatakan berhasil selama hasil alatnya masih GAGAL, tag yang terpotong diminta dikirim ulang, loop alat yang macet dihentikan, hasil alat lama dipadatkan untuk tugas panjang, dan Max Tokens dinaikkan ke minimal 8192 selama agen bekerja (setelan Anda tidak diubah).

Semua akses tetap mengikuti izin di **Params → Izin Akses Komputer** (File & Folder, Kontrol Device, Browser & Internet) dan mode eksekusi:

| Mode | Tulis / edit / hapus file & jalankan perintah | Membuka aplikasi |
| --- | --- | --- |
| **Tanya** | Minta konfirmasi dulu | Minta konfirmasi dulu |
| **Auto** | Minta konfirmasi dulu | Langsung |
| **Turbo** | Langsung | Langsung |

Persetujuan muncul sebagai **kartu di atas kolom chat** (bukan pop-up Windows): perintah tampil di kotak terminal lengkap dengan folder & shell, penulisan file menampilkan pratinjau isi, edit menampilkan diff merah/hijau. Tombol: **Tolak** (`Esc`), **Jalankan** (`Ctrl+Enter`), dan **Selalu izinkan (sesi ini)** — berlaku sampai aplikasi ditutup atau mode eksekusi diganti.

### Tata letak responsif (tidak ada yang terpotong)

**Auto-fit monitor:** ukuran jendela dihitung dari area layar yang benar-benar terlihat (layar dikurangi taskbar) di monitor mana pun — laptop 1366x768, scaling Windows 125/150/175/200%, 4K, monitor vertikal, multi-monitor. Jendela yang di-restore, dipindah ke monitor lain, atau layar yang scaling-nya diganti otomatis ditarik kembali ke dalam layar; layar kecil mendapat zoom otomatis (minimal 75%) supaya tata letak tetap muat. Zoom manual `Ctrl +` / `Ctrl -` tetap dihormati.

Di dalam jendela, PILUSZERO menyesuaikan diri dengan ukuran dan panel yang terbuka: kolom chat selalu minimal 380 px (panel samping yang terlalu lebar otomatis dipersempit), header meringkas diri bertahap (status → label tombol → ikon sekunder) alih-alih menumpuk atau keluar layar, dan sidebar kiri merapat di layar pendek (laptop 768 px / zoom tinggi) sehingga tombol bawah — Audio, Export, MD, Context Window — selalu terlihat. Semua dihitung ulang dari kondisi saat ini, jadi tata letak selalu kembali normal setelah panel ditutup atau jendela dibesarkan lagi.

### Tanpa emoji — ikon kustom

Seluruh antarmuka memakai ikon SVG bergaris Archival (Lucide lokal + set ikon PILUSZERO di `renderer/desktop/ui/icons.js`), tanpa emoji atau simbol piktograf. Agen diminta menjawab tanpa emoji, dan penjaga runtime membuang emoji yang tetap muncul (dari model, teks web, atau input) dari teks yang tampil. Blok kode, editor, dan kolom input tidak disentuh, jadi isi kode tetap utuh.

## Instalasi

Cara tercepat: [pemasang satu baris PowerShell atau `npx piluzero`](#pasang-cepat). Cara manual:

1. Buka **[GitHub Releases](https://github.com/PILUSATRIOx/piluzero-agent-studio/releases/latest)**.
2. Unduh `PILUSZERO-Setup-<versi>.exe` (versi terbaru) dan jalankan.
3. Ikuti setup bergaya Archival Cotton Press: pilih folder instalasi, centang shortcut Desktop, lalu **Selesai & Jalankan PILUSZERO**.

> Installer belum ditandatangani sertifikat code-signing, jadi Windows SmartScreen dapat menampilkan
> "Windows protected your PC". Pilih **More info → Run anyway**.

Setelah terpasang, PILUSZERO memeriksa GitHub Releases saat dibuka dan setiap kali tombol **Update** diklik.

> Sejak v1.1.3 namanya **PILUSZERO** (sebelumnya PILUZERO). Nama teknis sengaja tidak diganti supaya update
> otomatis dan data yang tersimpan tetap utuh: folder pemasangan (`PILUZERO`), `PILUZERO.exe`, data di
> `%APPDATA%\PILUZERO` (termasuk `PILUZERO-MEMORY.md`), folder `PILUZERO Workspace`, variabel `PILUZERO_*`, serta
> perintah / paket npm `piluzero`.

## Pengembangan

```bash
npm install
npm run prepare:assets   # salin vendor (lucide, qrcode, mermaid, font woff2) + kompilasi Tailwind
npm start                # jalankan aplikasi
npm test                 # uji E2E Playwright terhadap tree dev (tambahkan -- --packaged untuk build)
npm run test:core        # unit test core Python + uji paritas Python vs JavaScript
npm run test:ui          # tes UI seperti manusia: mouse asli + piksel layar (menu model, Artifact, alat studio, pet di desktop)
npm run check            # gerbang sebelum build: kontrak fitur, unit test, paritas, deteksi server, tata letak (tanpa model asli)
npm run build:core       # rakit runtime Python terisolasi ke out/core-runtime (+ verifikasi)
npm run dist             # build dist/PILUSZERO-Setup-<versi>.exe (termasuk build:core)
```

Mode dev memakai Python sistem (3.13+, atau `PILUZERO_PYTHON`) untuk menjalankan `core/piluzero.py serve --stdio`;
installer memakai runtime bawaan.

| Skrip | Fungsi |
|---|---|
| `scripts/patch-renderer.js` · `scripts/renderer/` | Membuat `renderer/index.html` dari file HTML web asli; satu file patch per bagian (shell, browser, agen, menu model, Artifact, studio). |
| `renderer/desktop/` | Kode jendela per fitur: `agent/`, `ai/`, `artifact/`, `chat/`, `files/`, `pet/`, `remote/`, `ui/`. |
| `scripts/copy-vendor.js` | Menyalin aset offline dari `node_modules`. |
| `scripts/render-assets.js` | Merender logo jam **P** asli menjadi `icon.png`, `icon.ico` (16–256 px) dan bitmap installer. |
| `core/piluzero_core/` | Otak agen (Python): klien model, loop agen, protokol alat, JSON-RPC, CLI. |
| `src/core-host.js` | Menjalankan core headless, meneruskan request / progres / permintaan alat, restart otomatis. |
| `renderer/desktop/agent/core-client.js` | Mengalihkan panggilan model & agen di jendela ke core; mesin JS sebagai cadangan. |
| `scripts/build-core.js` | Merakit + memverifikasi runtime Python bawaan (`scripts/build_core_runtime.py`). |
| `tests/core-parity.js` | Paritas parser/guard/system prompt Python vs JavaScript (70.000+ kasus). |
| `tests/ui/` | Tes seperti manusia (`npm run test:ui`), termasuk `studio-ai.test.js` dengan model asli dan `before-after.js` untuk membandingkan dua build. |
| `tests/run-e2e.js` | Verifikasi runtime seluruh fitur + nol error konsol (server model tiruan yang deterministik). |
| `tests/real-ai-probe.js` | Cek di mesin nyata: deteksi server model, spesifikasi hardware, jawaban jujur tanpa model. |
| `tests/real-9router.js` | Cek terhadap 9Router asli: chat, agen, tugas otonom, dikte suara (`--voice file.wav`). |
| `tests/update-flow.js` | Uji alur update nyata terhadap feed GitHub Releases. |
| `tests/release/run-all.sh` | Verifikasi akhir sebelum rilis: build terpaket, pemindai rahasia, dan uji agen nyata ke 9Router lokal (log di `tests/artifacts/release/`). |
| `install.ps1` · `installer/` | Pemasang cepat PowerShell dan paket npm `piluzero` (pemasang + peluncur CLI); keduanya memverifikasi ukuran + sha512 dari `latest.yml`. |
| `tests/installer-check.js` | Uji kedua pemasang cepat: unduhan yang tidak cocok ditolak, feed rusak, versi sudah terbaru, jalur sukses. |
| `scripts/capture-screenshots.js` | Membuat ulang gambar di `docs/screenshots/` dari aplikasi terpaket + CLI asli dan model sungguhan. |

### Rilis

Push tag `v*` → GitHub Actions (`.github/workflows/release.yml`) mem-build installer Windows dan
mengunggah `PILUSZERO-Setup-<versi>.exe`, `.blockmap`, dan `latest.yml` (feed Auto-Update) ke GitHub Releases.

```bash
npm version minor
git push --follow-tags
```

## Lisensi

[MIT](LICENSE) © 2026 Pilusatrio — [pilusprofile.web.app](https://pilusprofile.web.app)
