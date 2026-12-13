# Galaksi — dibuat agen PILUSZERO

Galaksi spiral 3D dengan WebGL2. Seret untuk memutar, gulir untuk mendekat.

Seluruh kodenya ditulis agen PILUSZERO v1.3.1 (build rilis, mode Turbo) dengan model sungguhan lewat 9Router, dari folder
kosong. Yang datang dari luar agen hanya permintaan dan masukan di bawah ini; kodenya tidak disunting siapa pun dan disalin apa adanya (sha256 di bawah).
Jalankan langsung di [landing page](https://piluzero-a0ce4.web.app/#karya), atau buka `index.html`.

## Permintaan pertama

Model: `gpt-5.6-terra`

```text
Buatkan galaksi spiral 3D yang memukau di folder C:\PILUSZERO-Showcase\galaksi (index.html, gaya.css, galaksi.js) dengan WebGL2 murni, kualitasnya seperti foto teleskop.
Arahan visual:
- Tiga lapis titik bercahaya dengan blending aditif: 160 ribu bintang kecil tajam, 3 ribu gumpalan gas besar (60 sampai 220 piksel, alpha sangat kecil 0.02 sampai 0.05, tepi lembut gaussian) sehingga lengannya tampak berkabut dan menyala, dan 1.500 bintang terang dengan kilau.
- Dua lengan utama spiral logaritma (pitch sekitar 16 derajat) ditambah dua lengan samar, kepadatan paling tinggi di pusat dan menurun eksponensial ke luar, sebaran gaussian melebar ke luar, piringannya tipis.
- Warna: inti putih keemasan sangat terang dengan halo lembut besar, lalu jingga pucat, lengan biru es dan ungu, gugus nebula merah muda dan magenta di sepanjang lengan. Di sisi dalam lengan ada jalur debu gelap.
- Latar hitam kebiruan dengan bintang jauh yang berkelip.
- Kamera perspektif miring sekitar 62 derajat sehingga galaksinya tampak elips lebar memenuhi 85 persen lebar layar, berputar pelan terus. Bagian dalam berputar lebih cepat.
- Seret untuk memutar, scroll untuk memperbesar, sesekali bintang jatuh dengan ekor cahaya.
Aturan: JavaScript murni tanpa library dan tanpa internet, mengisi penuh jendela (termasuk saat ukurannya berubah), devicePixelRatio maksimal 1.5, tetap mulus, mouse dan sentuh. Tanpa teks di layar. Kodenya rapi dan lengkap, jangan disingkat.
Cara kerja: tulis filenya, cek dengan node --check, jalankan di panel Artifact, lihat hasilnya sendiri, bandingkan dengan arahan di atas satu per satu, lalu perbaiki sampai benar-benar sinematik dan tanpa error. Jangan berhenti di versi pertama.
```

## Masukan 1

Model: `agnes-3.0-flash`

```text
Proyek ada di folder C:\PILUSZERO-Showcase\galaksi. Bentuk spiralnya sudah benar, tetapi lapisan gas terlalu terang sehingga seluruh galaksi menjadi putih polos. Turunkan alpha gas sampai sekitar 25 kali lebih kecil, turunkan juga kecerahan inti supaya gradasinya terlihat: putih keemasan hanya di titik pusat, lalu jingga, lalu biru ungu dan merah muda di lengan. Bintang kecil harus terlihat jelas sebagai titik tajam di atas kabutnya. Kamera mundur supaya seluruh galaksi terlihat utuh di tengah layar. Bola cahaya besar yang kabur di bagian bawah layar dihapus: bintang latar harus kecil (1 sampai 3 piksel) dan tersebar merata di seluruh langit.
Baca dulu kodenya, perbaiki filenya langsung, cek dengan node --check, lalu jalankan di panel Artifact dan pastikan tampil tanpa error. Jangan membuat file baru kecuali perlu.
```

## Masukan 2

Model: `agnes-3.0-flash`

```text
Proyek ada di folder C:\PILUSZERO-Showcase\galaksi. Terlalu berat: di laptop biasa hanya 1 frame per detik. Sebabnya titik gas sangat besar dan banyak sehingga menimpa piksel yang sama ribuan kali. Kurangi: GAS_COUNT menjadi 900, gl_PointSize gas dibatasi maksimal 120 piksel dengan min(), STAR_COUNT menjadi 90000 dengan gl_PointSize maksimal 4 piksel, bintang terang maksimal 14 piksel, bintang latar maksimal 3 piksel, dan devicePixelRatio maksimal 1. Lalu atur kecerahannya supaya TIDAK putih polos: alpha gas sekitar 0.035, alpha bintang kecil sekitar 0.5, inti putih keemasan hanya di tengah, lengan biru es dan ungu dengan gugus merah muda, seluruh galaksi terlihat utuh.
Baca dulu kodenya, perbaiki filenya langsung, cek dengan node --check, lalu jalankan di panel Artifact dan pastikan tampil tanpa error. Jangan membuat file baru kecuali perlu.
```

## Masukan 3

Model: `agnes-3.0-flash`

```text
Proyek ada di folder C:\PILUSZERO-Showcase\galaksi. Bentuk galaksinya sudah indah dan utuh, tetapi terlalu redup dan tipis. Perbesar galaksinya sampai memenuhi sekitar 90 persen lebar layar. Naikkan kecerahan bintang kecil sekitar 5 kali dan gas sekitar 6 kali supaya lengannya berkabut dan menyala, lebarkan sebaran bintang di lengan sekitar 2,5 kali supaya lengannya tebal, tambah halo keemasan besar yang lembut di inti, gugus nebula merah muda dan magenta yang jelas di sepanjang lengan, dan bintang latar yang lebih terlihat. Jangan sampai putih polos. Batas ukuran titik dan jumlahnya tetap supaya tetap ringan.
Baca dulu kodenya, perbaiki filenya langsung, cek dengan node --check, lalu jalankan di panel Artifact dan pastikan tampil tanpa error. Jangan membuat file baru kecuali perlu.
```

## Masukan 4

Model: `agnes-3.0-flash`

```text
Proyek ada di folder C:\PILUSZERO-Showcase\galaksi. Bentuknya bagus, tinggal tampilannya. 1) Pusatnya putih rata: untuk bintang kecil dengan jari-jari kurang dari 1.3, kalikan alpha dengan 0.18 dan warnai jingga keemasan. 2) Lengannya terlalu kurus: perbesar sebaran acak di armPosition sekitar 2 kali dan tambahkan sebaran ekstra untuk 30 persen bintang sekitar 4 kali. 3) Kabut gas hampir tidak terlihat: ukuran gas (data offset+7) ubah dari 14..24 menjadi 70..130 dan alpha offset+6 menjadi 0.05, batas gl_PointSize gas tetap 120. 4) Bintang latar hanya di bagian bawah karena makeFar menaruhnya di piringan: taruh acak merata di permukaan bola berjari-jari 45 ke segala arah. 5) Dekatkan kamera sehingga galaksi memenuhi sekitar 85 persen lebar layar dan tepat di tengah.
Baca dulu kodenya, perbaiki filenya langsung, cek dengan node --check, lalu jalankan di panel Artifact dan pastikan tampil tanpa error. Jangan membuat file baru kecuali perlu.
```

## Masukan 5

Model: `agnes-3.0-flash`

```text
Proyek ada di folder C:\PILUSZERO-Showcase\galaksi. Sudah indah sekali. Tiga polesan kecil saja: 1) dekatkan kamera sekitar 1,6 kali supaya galaksi memenuhi sekitar 90 persen lebar layar dan tetap di tengah, dengan batas zoom yang disesuaikan. 2) Naikkan alpha bintang di lengan luar (jari-jari lebih dari 2) sekitar 2 kali supaya lengan spiralnya terlihat penuh sampai ujung. 3) Tambahkan gugus nebula merah muda dan magenta yang jelas di beberapa titik lengan (bintang kecil berwarna 1.0, 0.35, 0.65). Jangan ubah yang lain.
Baca dulu kodenya, perbaiki filenya langsung, cek dengan node --check, lalu jalankan di panel Artifact dan pastikan tampil tanpa error. Jangan membuat file baru kecuali perlu.
```

## Berkas

| berkas | baris | byte | sha256 |
|---|---|---|---|
| `galaksi.js` | 547 | 18529 | `cc9ff1cdbb673eb52cdee35210633da7f244e5edfe327e901e3bba9b1e154fe2` |
| `gaya.css` | 26 | 437 | `025e9e54dbb1fbf7d220b34fa61bde2dc0d786b96f909a4424461e7d95488f7e` |
| `index.html` | 13 | 393 | `dbb96dcc4c4c598fe5c969e40b3f46f604e7437aa0e457c38fd65262f6c865da` |
