<p align="center">
  <img src="build/icon-512.png" width="132" alt="PILUZERO logo" />
</p>

<h1 align="center">PILUZERO — Sang Penjaga Agent Studio</h1>
<p align="center"><b>POWERED BY PILUSATRIO</b><br/>Software desktop Windows · Archival Cotton Press Edition · v1.0.0</p>

<p align="center">
  <a href="https://github.com/PILUSATRIOx/piluzero-agent-studio/releases/latest"><b>Unduh installer terbaru</b></a> ·
  <a href="https://pilusprofile.web.app">Portofolio Pilusatrio</a>
</p>

---

PILUZERO adalah AI Agent Studio desktop yang membungkus aplikasi web **Sang Penjaga** menjadi software Windows
produksi: berjalan **100% offline** (font, ikon, Tailwind, Mermaid semuanya lokal), punya **bridge OS native**
untuk file/perintah/aplikasi yang tunduk pada izin pengguna, browser bawaan berbasis `<webview>` yang bebas blokir
`X-Frame-Options`, dan **Auto-Update** langsung dari GitHub Releases.

## Fitur utama

| Area | Isi |
|---|---|
| **Boot Intro 01 · Signal** | Animasi 60 FPS adaptif spek device, maskot Sang Penjaga + kartu loading 4 tahap (font, GPU/AI lokal, RAG vault, pre-warm UI). |
| **Sang Penjaga & Companion Pet** | 3 wujud (Automaton, Astrolabe, Tek-CRT), 5 ekspresi reaktif, 12 wujud pet (default OFF), drag & drop, mode **Hide Web** + **Mini Chat** yang tersinkron ke sesi utama. |
| **80 Skill Market** | Install/uninstall SKILL.md, Auto-Context Skill (prompt → skill relevan otomatis), Hermes Auto-Learn (`/learn`). |
| **Local AI Runner** | WebGPU + Auto-Spec (GPU/RAM/CPU), 30 model, pencarian HuggingFace, multi-provider (9Router, Ollama, OpenAI-compatible, Anthropic, Gemini, dll). |
| **Local RAG Knowledge Vault** | Unggah PDF/MD/TXT ke IndexedDB, chunking overlap, retrieval BM25, kutipan otomatis di prompt. |
| **Sketch-to-Code** | Whiteboard → HTML / Mermaid di panel Artifact. |
| **Browser Bawaan** | `<webview>` native Electron (partisi terisolasi), tombol **Baca ke AI** membaca DOM aktif, back/forward/reload, Reader mode, buka di browser eksternal. |
| **Mode Tanya / Auto / Turbo** | Approval gate untuk aksi tulis/perintah; **Mission Orchestrator (Auto-Model)** 4 tahap. |
| **12 bahasa** | id, en, ja, ko, zh, es, fr, de, ar, pt, ru, ms — brand *PILUZERO / POWERED BY PILUSATRIO* selalu terkunci. |
| **Auto-Update** | Tombol **Update** di header: titik notifikasi berkedip + badge versi, modal catatan rilis, progress unduhan real-time (% + MB/s), *Unduh & Pasang Update*. |

### Native OS bridge (`window.piluzeroDesktop`)

| API | Izin di *Params → Izin Akses Komputer* |
|---|---|
| `listDir`, `readFile`, `writeFile` | Akses File & Folder |
| `openExternal(url)` | Browser Eksternal |
| `runCommand(cmd, cwd)`, `launchApp(target)` | Operasi & Kontrol Device — konfirmasi native di mode **Tanya**/**Auto**, otonom di **Turbo** |
| `encryptSecret` / `decryptSecret` | API key disimpan terenkripsi dengan Electron `safeStorage` (Windows DPAPI) |

Izin ditegakkan di *main process*, bukan hanya di UI. Path relatif mengacu ke `Documents\PILUZERO Workspace`.
Perintah chat desktop: `/ls <folder>`, `/read <file>`, `/write <file> | <isi>`, `/cmd <perintah>`, `/launch <aplikasi|file|URL>`.

**Agent Desktop (bahasa natural).** Saat memakai provider live (9Router, Ollama, API apa pun yang kompatibel OpenAI), AI bisa langsung melihat folder, membaca/menulis file, menjalankan perintah, dan membuka aplikasi. Contohnya: *"lihat isi folder Downloads-ku"* atau *"cek sisa ruang disk C"*. Hasil setiap alat tampil sebagai kartu di chat. Agent berjalan maksimal 8 langkah per pesan.

Semua akses tetap mengikuti izin di **Params → Izin Akses Komputer** dan mode eksekusi:

| Mode | Menulis file & menjalankan perintah | Membuka aplikasi |
| --- | --- | --- |
| **Tanya** | Minta konfirmasi dulu | Minta konfirmasi dulu |
| **Auto** | Minta konfirmasi dulu | Langsung |
| **Turbo** | Langsung | Langsung |

## Instalasi

1. Buka **[GitHub Releases](https://github.com/PILUSATRIOx/piluzero-agent-studio/releases/latest)**.
2. Unduh `PILUZERO-Setup-1.0.0.exe` dan jalankan.
3. Ikuti setup bergaya Archival Cotton Press: pilih folder instalasi, centang shortcut Desktop, lalu **Selesai & Jalankan PILUZERO**.

> Installer belum ditandatangani sertifikat code-signing, jadi Windows SmartScreen dapat menampilkan
> "Windows protected your PC". Pilih **More info → Run anyway**.

Setelah terpasang, PILUZERO memeriksa GitHub Releases saat dibuka dan setiap kali tombol **Update** diklik.

## Pengembangan

```bash
npm install
npm run prepare:assets   # salin vendor (lucide, qrcode, mermaid, font woff2) + kompilasi Tailwind
npm start                # jalankan aplikasi
npm test                 # uji E2E Playwright terhadap tree dev (tambahkan -- --packaged untuk build)
npm run dist             # build dist/PILUZERO-Setup-<versi>.exe
```

| Skrip | Fungsi |
|---|---|
| `scripts/patch-renderer.js` | Membuat `renderer/index.html` dari file HTML web asli (CDN → lokal, webview, enkripsi kunci, tombol Update). |
| `scripts/copy-vendor.js` | Menyalin aset offline dari `node_modules`. |
| `scripts/render-assets.js` | Merender logo jam **P** asli menjadi `icon.png`, `icon.ico` (16–256 px) dan bitmap installer. |
| `tests/run-e2e.js` | Verifikasi runtime seluruh fitur + nol error konsol. |
| `tests/update-flow.js` | Uji alur update nyata terhadap feed GitHub Releases. |

### Rilis

Push tag `v*` → GitHub Actions (`.github/workflows/release.yml`) mem-build installer Windows dan
mengunggah `PILUZERO-Setup-<versi>.exe`, `.blockmap`, dan `latest.yml` (feed Auto-Update) ke GitHub Releases.

```bash
npm version minor
git push --follow-tags
```

## Lisensi

[MIT](LICENSE) © 2026 Pilusatrio — [pilusprofile.web.app](https://pilusprofile.web.app)
