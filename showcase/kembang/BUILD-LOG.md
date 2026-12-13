# Kembang api — dibuat agen PILUSZERO

Pertunjukan kembang api di atas kota tepi laut dengan pantulan di air. Klik langit untuk meluncurkan roket.

Seluruh kodenya ditulis agen PILUSZERO v1.3.1 (build rilis, mode Turbo) dengan model sungguhan lewat 9Router, dari folder
kosong. Yang datang dari luar agen hanya permintaan dan masukan di bawah ini; kodenya tidak disunting siapa pun dan disalin apa adanya (sha256 di bawah).
Jalankan langsung di [landing page](https://piluzero-a0ce4.web.app/#karya), atau buka `index.html`.

## Permintaan pertama

Model: `agnes-3.0-flash`

```text
Buatkan pertunjukan kembang api yang memukau di atas kota tepi laut di folder C:\PILUSZERO-Showcase\kembang (index.html, gaya.css, kembang.js) dengan canvas 2D.
Arahan visual:
- Langit malam biru tua ke ungu dengan bintang kecil. Di garis cakrawala (72 persen dari atas) ada siluet kota dengan ratusan jendela kecil menyala. Di bawahnya laut gelap yang MEMANTULKAN kembang api dan lampu kota secara terbalik, bergoyang karena ombak.
- Roket naik dengan ekor percikan emas, lalu meledak menjadi 150 sampai 300 percikan dengan blending aditif ('lighter'), gravitasi, hambatan udara, dan jejak cahaya yang memudar halus.
- Delapan jenis ledakan: bola penuh, cincin ganda, pohon willow emas yang menjuntai panjang, krisan dua warna, palem, hati, spiral, dan ledakan bertingkat yang percikannya meledak lagi. Warna: emas, jingga karat, merah muda, toska, ungu, putih perak.
- Tiap ledakan menerangi langit, asap tipis, dan permukaan laut sesaat.
- Pertunjukan berjalan sendiri dengan irama: 2 sampai 4 roket sekaligus, dan finale besar setiap 12 detik. Klik atau sentuh meluncurkan roket ke titik itu.
Aturan: JavaScript murni tanpa library dan tanpa internet, mengisi penuh jendela (termasuk saat ukurannya berubah), devicePixelRatio maksimal 1.5, tetap mulus 60 FPS, mouse dan sentuh. Tanpa teks di layar. Kodenya rapi dan lengkap, jangan disingkat.
Cara kerja: tulis filenya, cek dengan node --check, jalankan di panel Artifact, lihat hasilnya sendiri, bandingkan dengan arahan di atas satu per satu, lalu perbaiki sampai benar-benar sinematik dan tanpa error.
```

## Masukan 1

Model: `agnes-3.0-flash`

```text
Proyek ada di folder C:\PILUSZERO-Showcase\kembang. Percikannya masih kasar: tampak seperti balok putih pendek. Perbaiki: setiap percikan adalah titik kecil bulat (1 sampai 2,5 piksel) dengan jejak garis tipis yang memudar halus mengikuti lintasannya, warna menyala dengan blending 'lighter', mulai putih lalu berubah ke warnanya, jumlah 200 sampai 350 per ledakan, radius ledakan sekitar 25 persen tinggi layar, memudar perlahan selama 2 sampai 3 detik sambil jatuh. Ledakan cincin dan penanda tebal yang sekarang diganti. Pantulan di laut harus jelas berwarna sama seperti ledakannya. Selalu ada 3 sampai 5 ledakan di layar.
Baca dulu kodenya, perbaiki filenya langsung, cek dengan node --check, lalu jalankan di panel Artifact dan pastikan tampil tanpa error. Jangan membuat file baru kecuali perlu.
```

## Masukan 2

Model: `agnes-3.0-flash`

```text
Proyek ada di folder C:\PILUSZERO-Showcase\kembang. Percikan ledakan hilang hampir seketika. Penyebabnya di fungsi update(): baris s.life -= s.decay * 60 * dt, padahal decay percikan sudah 1 / lifeSec (per detik), jadi 60 kali terlalu cepat. Ubah menjadi s.life -= s.decay * dt (hanya untuk percikan, bukan asap atau pantulan). Lalu pastikan: percikan bergerak cukup jauh sehingga garis tengah ledakan sekitar 45 persen tinggi layar, ukurannya kecil (1 sampai 2,2 piksel), jejaknya 14 titik dan terlihat jelas sebagai garis cahaya tipis, warnanya jenuh (tidak putih semua), paling banyak 1.600 percikan sekaligus supaya tetap ringan, dan asap putihnya dibuat jauh lebih samar (alpha 0.05).
Baca dulu kodenya, perbaiki filenya langsung, cek dengan node --check, lalu jalankan di panel Artifact dan pastikan tampil tanpa error. Jangan membuat file baru kecuali perlu.
```

## Berkas

| berkas | baris | byte | sha256 |
|---|---|---|---|
| `gaya.css` | 23 | 295 | `000961cc4f8a02c2d3e046a4e13cbe2933924c0067280751da83a1c67eb0edca` |
| `index.html` | 13 | 328 | `c6f355d9de1742706fd1dc78750f07ed5fc460a0cdb92d1a4ef2aa0cb4d3f8d4` |
| `kembang.js` | 823 | 26515 | `4d603b265cebb649f08176f9251d92e4d7f2b1c0c168c3739b4e2eb33445b750` |
