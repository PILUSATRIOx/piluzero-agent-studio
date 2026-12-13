# Kota malam — dibuat agen PILUSZERO

Kota 3D dengan WebGL2: ribuan jendela menyala, jalan raya, bulan, dan bloom. Gerakkan mouse untuk memiringkan pandangan.

Seluruh kodenya ditulis agen PILUSZERO v1.3.1 (build rilis, mode Turbo) dengan model sungguhan lewat 9Router, dari folder
kosong. Yang datang dari luar agen hanya permintaan dan masukan di bawah ini; kodenya tidak disunting siapa pun dan disalin apa adanya (sha256 di bawah).
Jalankan langsung di [landing page](https://piluzero-a0ce4.web.app/#karya), atau buka `index.html`.

## Permintaan pertama

Model: `gpt-5.6-terra`

```text
Buatkan kota malam 3D yang memukau di folder C:\PILUSZERO-Showcase\kota (index.html, gaya.css, kota.js) dengan WebGL2 murni, kualitasnya seperti adegan pembuka film fiksi ilmiah.
Arahan visual:
- Sekitar 2.500 gedung (instanced box) di atas grid dengan jalan raya lebar, tinggi gedung bervariasi: makin tinggi di pusat kota, beberapa menara sangat tinggi bertingkat dengan antena berlampu merah berkedip.
- Jendela digambar di fragment shader: ribuan jendela kecil menyala acak (kuning hangat, putih, sedikit toska dan magenta), sebagian berganti pelan. Ada papan neon jingga dan toska di beberapa gedung.
- Jalanan basah yang memantulkan cahaya, dengan ratusan mobil berupa garis cahaya putih dan merah yang benar-benar bergerak di jalannya.
- Kabut berwarna ungu jingga yang menelan gedung jauh, langit gradasi dengan bulan besar dan awan tipis, hujan halus.
- Bloom sederhana: render ke framebuffer, ambil bagian terang, blur dua arah, lalu tambahkan. Tone mapping.
- Kamera terbang pelan menyusuri jalan utama di antara gedung lalu naik memperlihatkan seluruh kota, berulang mulus. Gerakan mouse sedikit memiringkan pandangan.
Aturan: JavaScript murni tanpa library dan tanpa internet, mengisi penuh jendela (termasuk saat ukurannya berubah), devicePixelRatio maksimal 1.5, tetap mulus, mouse dan sentuh. Tanpa teks di layar. Kodenya rapi dan lengkap, jangan disingkat.
Cara kerja: tulis filenya, cek dengan node --check, jalankan di panel Artifact, lihat hasilnya sendiri, bandingkan dengan arahan di atas satu per satu, lalu perbaiki sampai benar-benar sinematik dan tanpa error. Jangan berhenti di versi pertama.
```

## Masukan 1

Model: `agnes-3.0-flash`

```text
Proyek ada di folder C:\PILUSZERO-Showcase\kota. Layarnya hitam total walau tidak ada error di konsol. Cari sebabnya: periksa matriks kamera, framebuffer bloom, urutan depth test, dan apakah hasil akhir benar-benar digambar ke layar. Pastikan gedung dengan jendela menyala, jalan bercahaya, mobil, dan langit berbulan terlihat jelas dan terang.
Baca dulu kodenya, perbaiki filenya langsung, cek dengan node --check, lalu jalankan di panel Artifact dan pastikan tampil tanpa error. Jangan membuat file baru kecuali perlu.
```

## Masukan 2

Model: `agnes-3.0-flash`

```text
Proyek ada di folder C:\PILUSZERO-Showcase\kota. Sekarang gambarnya hanya mengisi seperempat layar di kiri bawah: pada pass terakhir ke layar, gl.viewport masih memakai ukuran framebuffer bloom yang setengah. Setel gl.viewport(0, 0, canvas.width, canvas.height) tepat sebelum menggambar ke layar, dan setel ulang viewport di setiap pass sesuai ukuran framebuffernya. Selain itu: 1) jendela gedung terlalu besar, buat 3 kali lebih kecil dan lebih rapat, lebih banyak yang padam, dominan kuning hangat, hanya sedikit toska dan magenta. 2) Kamera lebih tinggi (di atas sebagian besar gedung) dan sedikit menunduk, sehingga terlihat siluet kota, langit ungu jingga, bulan besar, dan jalan utama yang memanjang ke cakrawala. 3) Mobil harus berupa garis cahaya panjang putih dan merah yang jelas dan terang di jalan, jumlahnya ratusan. 4) Gedung jauh memudar ke kabut ungu jingga.
Baca dulu kodenya, perbaiki filenya langsung, cek dengan node --check, lalu jalankan di panel Artifact dan pastikan tampil tanpa error. Jangan membuat file baru kecuali perlu.
```

## Masukan 3

Model: `agnes-3.0-flash`

```text
Proyek ada di folder C:\PILUSZERO-Showcase\kota. Kotanya sudah bagus sekali. Satu bug besar: lapisan bloom (cahaya kabur) tidak sejajar dengan jendelanya, seperti gambar yang digambar dua kali lebih besar dan bergeser, sehingga bercak cahaya melayang di atas jalan. Penyebabnya pasti UV atau viewport di pass threshold, blur horizontal, atau blur vertikal: setiap pass harus memakai viewport sebesar framebuffer tujuannya dan UV 0 sampai 1 dari posisi vertex (bukan gl_FragCoord dibagi ukuran layar). Perbaiki sampai cahaya bloom tepat menempel di sekitar jendela. Lalu kamera sedikit kurang menunduk supaya bagian atas layar memperlihatkan langit ungu jingga, bulan besar, dan siluet gedung, dan mobil digambar lebih panjang serta lebih terang.
Baca dulu kodenya, perbaiki filenya langsung, cek dengan node --check, lalu jalankan di panel Artifact dan pastikan tampil tanpa error. Jangan membuat file baru kecuali perlu.
```

## Masukan 4

Model: `agnes-3.0-flash`

```text
Proyek ada di folder C:\PILUSZERO-Showcase\kota. Penyebab cahaya bloom yang bergeser sudah ketemu. Di fungsi post di dalam render(), tw dan th hanya memakai ukuran setengah untuk pass 1 dan 2. Pass 0 menggambar ke brightFbo yang juga berukuran setengah, tetapi viewport-nya penuh, jadi gambarnya membesar dua kali. Ubah kondisinya menjadi (pass!==3). Lalu ubah kamera supaya langit dan siluet kota terlihat: cam = [Math.sin(smooth*Math.PI*2)*14+mouseX*10, 150+smooth*40+mouseY*8, -520+smooth*560] dan target = [mouseX*20, 78, cam[2]+420]. Setiap mobil jangan berupa bola: di fragment shader mobil, buat bentuknya memanjang tipis seperti garis cahaya dengan tepi yang memudar (pakai gl_PointCoord, sumbu x dipersempit 6 kali).
Baca dulu kodenya, perbaiki filenya langsung, cek dengan node --check, lalu jalankan di panel Artifact dan pastikan tampil tanpa error. Jangan membuat file baru kecuali perlu.
```

## Berkas

| berkas | baris | byte | sha256 |
|---|---|---|---|
| `gaya.css` | 17 | 229 | `2e152974df43fe4614231039d50c9677ce57915ec7e802526ea2b34be30e00af` |
| `index.html` | 13 | 359 | `c40aff431ca1a4c25a3f6776a2f0c792573de757b807f8488da1148fc0748d1d` |
| `kota.js` | 439 | 18260 | `10f12528ae5f3b6eedf8fa00faa05f956df9cb6bd901f5bd4b4a18f5a4d7cc3d` |
