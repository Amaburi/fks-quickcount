# Cadangan rekap otomatis

## Untuk panitia

Login, catat suara, lalu kunci hasil seperti biasa. Ketika panel menampilkan **Cadangan otomatis aktif**, server menyimpan perubahan meskipun laptop operator ditutup. Jam yang tertera menunjukkan waktu data diambil untuk salinan terakhir yang berhasil diunggah. Jika suara belum berubah, waktunya bisa tetap sama.

Kalau muncul **Cadangan otomatis tertunda** atau **Cadangan otomatis belum aktif**, klik **Unduh salinan rekap** dan simpan file sampai acara selesai. Unduh lagi setelah hasil dikunci jika peringatan masih muncul. Kalau koneksi ke aplikasi terputus, tunggu tersambung sebelum mengunduh. Simpan juga berita acara dan surat fisik untuk mencocokkan suara setelah checkpoint terakhir.

## Sekali sebelum acara, untuk pengelola

1. Ikuti README.md untuk menyiapkan aplikasi dan database Atlas. Dockerfile aplikasi memasang rclone pada image runtime.
2. Di environment yang menjalankan aplikasi, buat **Bucket** privat bernama **rekap-backup**. Nama ini dipakai sebagai referensi di konfigurasi berikut. Kalau memilih nama lain, sesuaikan kelima referensi.
3. Buka **fks-quickcount → Variables → Raw Editor**. Tambahkan lima baris berikut di bawah konfigurasi yang sudah ada.

```dotenv
BACKUP_BUCKET=${{rekap-backup.BUCKET}}
BACKUP_REGION=${{rekap-backup.REGION}}
BACKUP_ENDPOINT=${{rekap-backup.ENDPOINT}}
BACKUP_ACCESS_KEY_ID=${{rekap-backup.ACCESS_KEY_ID}}
BACKUP_SECRET_ACCESS_KEY=${{rekap-backup.SECRET_ACCESS_KEY}}
```

   Untuk bucket lama dengan keterangan *path-style* pada tab **Credentials**, tambahkan `BACKUP_PATH_STYLE=true`. Simpan dan deploy perubahan. Aplikasi menggunakan alamat dasar endpoint dan nama bucket yang disediakan Railway. Semua variabel ini hanya untuk server.
4. Saat gladi, buka panel operator dan tunggu **Cadangan otomatis aktif**. Pastikan ada berkas `checkpoints/*.json.gz` di bucket. Catat satu suara pada ormawa dummy lalu kunci hasilnya. Pastikan ada file baru dan jam di panel diperbarui. Untuk uji pemulihan, gunakan langkah di bawah pada database tes kosong.

## Kapan data disalin?

Server mengambil checkpoint awal ketika mulai, memeriksa perubahan tiap 60 detik selama aplikasi berjalan, dan meminta checkpoint segera setelah transaksi penguncian berhasil. Upload berjalan di luar permintaan pencatatan suara. Penguncian tetap bisa sukses ketika bucket gagal. Panel menyatakan cadangan aktif sesudah upload berhasil. Ketika upload gagal, server mencoba lagi pada pemeriksaan berikutnya. Aplikasi membaca data yang sudah dikomit dari satu snapshot MongoDB, termasuk riwayat dan ID permintaan untuk mencegah duplikasi saat input dikirim ulang. Sesi login dikecualikan.

Cadangan disimpan sebagai objek terpisah dengan waktu UTC dan checksum pada nama file. Tidak ada penghapusan otomatis. Simpan sampai masa verifikasi atau sengketa yang disepakati panitia selesai. Jika database mati, gunakan salinan terakhir yang sudah berhasil masuk bucket atau sudah diunduh. Perubahan setelah salinan itu perlu dicocokkan dengan berita acara.

## Memulihkan, untuk pengelola teknis

Unduh checkpoint dari bucket atau gunakan file dari tombol operator. Ikuti langkah impor file checkpoint pada README.md dengan database MongoDB tujuan baru yang kosong. Simpan arsip dan database sumber sampai hasil pemulihan, angka tiap paslon, dan status kunci sudah diverifikasi.

[Dokumentasi bucket Railway](https://docs.railway.com/storage-buckets)
