# Ubur-ubur — dibuat agen PILUSZERO

Laut dalam dengan ubur-ubur bercahaya. Gerakkan pointer untuk membuat arus.

Seluruh kodenya ditulis agen PILUSZERO v1.3.1 (build rilis, mode Turbo) dengan model sungguhan lewat 9Router, dari folder
kosong. Yang datang dari luar agen hanya permintaan dan masukan di bawah ini; kodenya tidak disunting siapa pun dan disalin apa adanya (sha256 di bawah).
Jalankan langsung di [landing page](https://piluzero-a0ce4.web.app/#karya), atau buka `index.html`.

## Permintaan pertama

Model: `agnes-3.0-flash`

```text
Buatkan laut dalam dengan ubur-ubur bercahaya yang memukau di folder C:\PILUSZERO-Showcase\ubur (index.html, gaya.css, ubur.js) dengan canvas 2D.
Arahan visual:
- Air laut dalam: gradasi biru kehijauan tua di atas ke hampir hitam di bawah, berkas cahaya matahari miring yang bergerak pelan dari atas, dan ratusan plankton kecil melayang dengan kedalaman berbeda.
- 9 ubur-ubur besar dengan ukuran dan kedalaman berbeda (yang jauh lebih kecil, redup, dan kabur). Payungnya kubah tembus pandang dengan gradasi radial, garis rusuk halus, pinggiran bergelombang, dan inti bercahaya. Warnanya jingga keemasan, merah muda, toska, dan ungu.
- Gerakannya alami: payung mengembang dan menguncup berirama, badan terdorong naik setiap menguncup, lalu melayang turun pelan.
- Tiap ubur-ubur punya 12 sampai 18 tentakel panjang dari rantai 24 titik yang tertinggal dan meliuk mengikuti gerakan, makin tipis dan pudar ke ujung, ditambah 4 lengan mulut yang lebar dan berenda. Semuanya menyala dengan blending aditif ('lighter') dan halo lembut.
- Mouse atau sentuhan menciptakan arus yang mendorong ubur-ubur dan plankton, dan membuat yang terdekat menyala lebih terang.
Aturan: JavaScript murni tanpa library dan tanpa internet, mengisi penuh jendela (termasuk saat ukurannya berubah), devicePixelRatio maksimal 1.5, tetap mulus 60 FPS, mouse dan sentuh. Tanpa teks di layar. Kodenya rapi dan lengkap, jangan disingkat.
Cara kerja: tulis filenya, cek dengan node --check, jalankan di panel Artifact, lihat hasilnya sendiri, bandingkan dengan arahan di atas satu per satu, lalu perbaiki sampai benar-benar sinematik dan tanpa error.
```

## Masukan 1

Model: `agnes-3.0-flash`

```text
Proyek ada di folder C:\PILUSZERO-Showcase\ubur. Terlalu berat: browser kehabisan memori. Jangan memakai ctx.filter blur, shadowBlur, atau membuat canvas/gradien baru di setiap frame. Siapkan sprite halo sekali saja di awal (offscreen canvas kecil), lalu pakai drawImage. Ubur-ubur cukup 7, tentakel 12 dengan 16 titik, plankton 160. Tampilannya tetap: payung kubah tembus pandang bercahaya jingga, merah muda, toska, ungu, tentakel panjang meliuk, berkas cahaya dari atas.
Baca dulu kodenya, perbaiki filenya langsung, cek dengan node --check, lalu jalankan di panel Artifact dan pastikan tampil tanpa error. Jangan membuat file baru kecuali perlu.
```

## Masukan 2

Model: `agnes-3.0-flash`

```text
Proyek ada di folder C:\PILUSZERO-Showcase\ubur. Suasananya sudah indah. Perbaiki bentuk ubur-uburnya: 1) payungnya terlalu pipih, buat kubah membulat seperti lonceng (tinggi sekitar 75 persen lebarnya) memakai kurva bezier, dengan tepi bawah bergelombang halus (bukan segitiga), gradasi dari terang di puncak ke tembus pandang di tepi, dan 8 garis rusuk lengkung tipis. 2) Perbesar semua ubur-ubur sekitar 1,9 kali, yang terbesar selebar sekitar 22 persen lebar layar. 3) Tentakel 2 kali lebih panjang, mulai tepat dari tepi payung (sekarang ada celah), meliuk lembut. 4) Payung mengembang dan menguncup berirama dengan jelas. Tetap tanpa filter blur dan shadowBlur supaya ringan.
Baca dulu kodenya, perbaiki filenya langsung, cek dengan node --check, lalu jalankan di panel Artifact dan pastikan tampil tanpa error. Jangan membuat file baru kecuali perlu.
```

## Berkas

| berkas | baris | byte | sha256 |
|---|---|---|---|
| `gaya.css` | 24 | 287 | `85d7682db27aee5aa9c13a598644f7b6532952a96ab93bbfe653464f258c7b67` |
| `index.html` | 31 | 588 | `07fac1e84816fc8b403e8ca9e21b6826051e7c34a4b3b9fbc645e02e7b0ae3a9` |
| `ubur.js` | 680 | 22136 | `734e46c6ea821cb4a88b0061a0e7c6c350b821843bce451757840ba54a8b081b` |
