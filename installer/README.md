# piluzero

Pemasang cepat dan peluncur CLI untuk **PILUSZERO — Sang Penjaga Agent Studio**, agen AI otonom desktop untuk
Windows: <https://github.com/PILUSATRIOx/piluzero-agent-studio>

```powershell
npx piluzero                 # pasang / perbarui aplikasi desktop
npx piluzero app             # buka aplikasi
npx piluzero doctor --ping   # cek 9Router / Ollama / LM Studio + uji model
npx piluzero run "rapikan folder Downloads"   # agen otonom mengerjakan tugas di folder ini
npx piluzero chat            # percakapan agen di terminal
npx piluzero undo            # batalkan perubahan file terakhir dari agen
```

Atau pasang perintahnya permanen: `npm install -g piluzero`, lalu cukup `piluzero doctor`, `piluzero chat`, dan seterusnya.

- Installer diunduh hanya dari GitHub Releases proyek dan dicek dengan ukuran + sha512 di `latest.yml` (feed yang
  sama dengan auto-update aplikasi) sebelum dijalankan. Bila tidak cocok, file dihapus dan tidak dijalankan.
- `--silent` memasang tanpa jendela pemasang, `--force` memasang ulang walau sudah versi terbaru.
- Tanpa dependensi; butuh Node.js 18+ dan Windows 10/11 x64.

Lisensi MIT © Pilusatrio.
