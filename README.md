# FKS Live Count • Railway dan MongoDB Atlas

Satu service Node.js di Railway menyajikan React dan API. Operator masuk lewat `/operator`. Penonton membuka `/`. MongoDB Atlas menyimpan data ormawa, paslon, suara, riwayat tindakan, ID transaksi dan sesi operator.

## Persiapan sekali oleh pengelola

1. Siapkan cluster MongoDB Atlas. Buat pengguna database dengan akses **readWrite** khusus database `fks_live_count`. Di **Connect → Drivers → Node.js**, salin URI. Isi password pengguna database dalam URI dengan karakter khusus yang di-encode. Simpan URI hanya di server.
2. Izinkan alamat keluar server pada **Network Access → IP Access List**. Untuk impor lokal, izinkan juga IP laptop selama proses berlangsung. IP keluar Railway dapat berubah. IP statis Railway memerlukan Pro. Jika memakai IP dinamis, cek ulang koneksi setelah deploy dan sebelum acara. URL website Railway dan IP laptop tidak mewakili IP keluar server.
3. Siapkan layanan Railway yang aktif. Jika trial sudah habis, buka halaman Plans dan pilih Free bila tersedia. Cek proyek lain yang aktif dan batas paket sebelum memilihnya. Biarkan volume sumber tersimpan sampai salinan data lama terverifikasi.
4. Siapkan satu branch khusus dari source ini. Pada proyek **remarkable-smile**, pilih environment **front**, service **fks-quickcount**. Cek **Settings → Source** dan pilih branch berisi versi MongoDB. Saat diperiksa, Railway menunjuk main sedangkan branch yang tersedia dari repo adalah satu (697b1bb). Bandingkan dengan perubahan lokal yang lebih baru sebelum digabungkan.
5. Isi **Variables** service tersebut. Buat password baru karena password operator sebelumnya pernah masuk ke repo. Pilih empat variabel ini dan simpan rahasia hanya di Railway atau di file lokal .env yang diabaikan Git.

| Variabel | Isi |
|---|---|
| MONGODB_URI | URI lengkap Atlas, biasanya berawalan mongodb+srv:// |
| MONGODB_DB | fks_live_count |
| OPERATOR_USERNAME | operator atau nama akun lain |
| OPERATOR_PASSWORD | Password unik baru, 12–128 karakter |

Aplikasi membaca nama database dari MONGODB_DB dengan default fks_live_count. Gunakan nama yang sama saat mengimpor. Jangan gunakan awalan VITE_ pada variabel rahasia. Railway menyediakan PORT. Runtime membaca MongoDB saja. Koneksi PostgreSQL dipakai secara opsional oleh alat impor lokal.

## Memilih data awal

Jika semua data lama hanya untuk gladi dan ingin memulai dari kosong, gunakan database baru untuk hari H. Jika perlu memindahkan data lama, lakukan langkah berikut **sebelum membuka input operator**.

1. Hentikan sementara semua input di aplikasi lama. Simpan checkpoint jika ada. Pilih database tujuan kosong khusus untuk impor dan pastikan aplikasi baru belum menerima input.
2. Dari folder proyek di laptop, gunakan Node.js 22 atau lebih baru. Jalankan `npm ci`. Salin .env.example ke .env dan isi MONGODB_URI dan MONGODB_DB.
3. Pilih salah satu cara berikut.

**Dari PostgreSQL yang masih aktif** — tambahkan SOURCE_DATABASE_URL di .env lokal dengan URL PostgreSQL yang dapat dijangkau dari laptop. Gunakan akun baca saja bila tersedia.

```sh
node --env-file=.env tools/import-recap.mjs --postgres
```

**Dari file checkpoint .json.gz versi lama atau baru** — jalankan perintah berikut dengan path yang sesuai.

```sh
node --env-file=.env tools/import-recap.mjs /path/ke/rekap.json.gz
```

Alat ini mengecek data, membuat indeks, lalu mengimpor rekap dan ID transaksi dalam satu transaksi MongoDB. Impor ditolak jika koleksi aplikasi sudah berisi data. Setelah commit, alat membaca ulang hasil untuk membandingkan seluruh riwayat dan ID. Sesi lama dikecualikan. Pastikan muncul “Impor terverifikasi”. Hapus SOURCE_DATABASE_URL dari .env setelah selesai. Untuk penyelidikan jika verifikasi berbeda, pertahankan database sumber dan tujuan. File CSV hanya berisi ringkasan dan tidak cukup untuk memulihkan riwayat.

## Deploy dan gladi

Deploy lewat Dockerfile di root. Gunakan satu replika untuk konfigurasi awal agar penggunaan resource dan unggahan backup tetap rendah. Buka `/health` dan pastikan respons berisi `{"ok":true}`. Periksa angka dan status kunci per ormawa pada kedua layar. Jika perlu kembali ke aplikasi lama setelah ada input baru, bekukan input dan cocokkan dulu transaksi yang masuk setelah perpindahan.

Untuk gladi, pilih database terpisah. Login dari dua perangkat, tambahkan ormawa, berikan satu suara, lalu cek angka pada layar penonton. Putuskan dan sambungkan lagi koneksi layar penonton. Saat terhubung kembali, penonton menerima rekap terbaru. Uji tombol Unduh salinan rekap dan pulihkan ke database tes kosong. Setelah gladi, cek lagi MONGODB_DB dan /health sebelum acara.

Panel penonton menggunakan Server-Sent Events. Server mengirim rekap awal lalu perubahan per ormawa, dengan cache bersama. Saat ada penonton, server membaca ringkasan secara berkala untuk mendeteksi gangguan dan memperbarui replika. Panel operator memeriksa ringkasan setiap dua detik. Riwayat lengkap dibaca saat undo dan pembuatan checkpoint. Input yang diulang dengan ID yang sama tercatat satu kali. Koreksi terakhir berlaku per ormawa di semua sesi.

## Cadangan dan pemulihan

Lihat BACKUP-OTOMATIS.md untuk konfigurasi bucket. Unduh salinan rekap tersedia bagi operator walaupun bucket belum terhubung. File memuat riwayat lengkap. Simpan secara privat. Pulihkan dengan alat impor checkpoint di atas.

## Pengembangan lokal

Gunakan MongoDB Atlas atau MongoDB lokal dengan replica set untuk transaksi. Isi .env lalu jalankan dari root proyek.

```sh
npm ci
npm run build
npm start
```

## Referensi

- [Koneksi ke MongoDB Atlas](https://www.mongodb.com/docs/atlas/connect-to-database-deployment/)
- [Paket Railway](https://docs.railway.com/pricing/free-plan)
- [IP keluar Railway](https://docs.railway.com/networking/static-outbound-ips)
- [Pemilihan branch untuk deploy](https://docs.railway.com/deployments/github-autodeploys)
