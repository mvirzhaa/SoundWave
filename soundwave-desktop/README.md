# SoundWave untuk Windows

Aplikasi desktop (Electron) yang membuka SoundWave dari **server Anda sendiri**, sehingga semua fitur sama persis
dengan versi web: pustaka Google Drive, playlist, cari & unduh MP3/MP4, radio, TV, Al-Quran & hafalan, jadwal
sholat, lirik, pengumuman, dan panel akun. Ditambah fitur khusus Windows:

- **Tombol media keyboard** (Play/Pause, Next, Previous) dan panel media Windows — lewat Media Session.
- **Ikon di tray**: Putar/Jeda, Sebelumnya, Berikutnya, Buka. Menutup jendela (✕) hanya menyembunyikan ke tray,
  musik tetap diputar. Pilih **Keluar** dari menu tray untuk benar-benar menutup.
- **Tombol di thumbnail taskbar** (⏮ ⏯ ⏭) saat kursor diarahkan ke ikon aplikasi.
- **Jalankan saat Windows menyala** (opsional, mulai langsung di tray) — dari menu tray.
- **Kenali lagu**: tombol mikrofon di kolom Cari memakai mikrofon Windows (izin `media` sudah diizinkan untuk server SoundWave sendiri). Bila tidak merekam, cek Windows Pengaturan → Privasi → Mikrofon → izinkan aplikasi desktop.
- Satu jendela saja; ingat ukuran/posisi jendela; progres & notifikasi unduhan; layar penuh (F11); zoom (Ctrl +/−/0).
- Bila server tidak terjangkau: halaman "Server tidak terjangkau" yang menampilkan **penyebabnya** (DNS, port, sertifikat, dst) dan mencoba tersambung lagi otomatis.

## Memakai

**Cara termudah (tanpa instal):** ekstrak `SoundWave-1.0.0-Windows-x64.zip`, jalankan `SoundWave.exe`.
Aplikasi langsung membuka server yang sudah dipatenkan (`https://vr.ti.fts.uika-bogor.ac.id/soundwave`); pengguna
hanya perlu masuk dengan akun SoundWave seperti di web — tidak ada pertanyaan alamat server.

**Admin dapat mengganti alamat** tanpa membuat ulang aplikasi: edit `resources\defaults.json` di folder aplikasi
(`{ "server": "https://…" }`), atau per komputer lewat menu *Berkas → Ganti alamat server (admin)…* (tekan `Alt`) /
menu tray; *Kembalikan ke alamat bawaan* membatalkannya. Prioritas: `--server=…` › variabel `SOUNDWAVE_SERVER` ›
ubahan lewat menu › `resources\defaults.json`. Alamat boleh memuat sub-jalur (`/soundwave`).

**Installer / portable:** lihat "Membuat installer" di bawah.

> Server harus berjalan (lihat README server). Aplikasi desktop tidak memuat server di dalamnya; ia hanya
> klien, jadi pustaka & playlist selalu sama dengan di web dan HP.

## Bila tidak bisa sampai ke halaman login (v1.0.1)

- Isi alamat **tanpa** `http://`/`https://` boleh (mis. `musik.kampus.ac.id`): aplikasi mencoba `https://` dulu lalu `http://`,
  dan memakai alamat akhir setelah pengalihan (redirect) — alamat yang disimpan selalu yang benar-benar dipakai server.
- Pemeriksaan server kini memakai jaringan Chromium (proxy sistem, sertifikat Windows, User-Agent browser). Versi 1.0.0
  memakai `fetch` bawaan Node, yang ditolak **403 oleh Cloudflare/WAF/nginx-waf** walaupun server terbuka normal di
  browser, sehingga aplikasi berhenti di layar alamat server.
- Halaman dimuat langsung (tidak lagi "dicek dulu"); galat tampil dengan penjelasan + kode (mis. `ERR_CERT_AUTHORITY_INVALID`).
- Halaman yang crash/macet dimuat ulang otomatis (maks. 3×).
- Berkas log: menu **Bantuan → Buka berkas log** (`%APPDATA%\SoundWave\soundwave-desktop.log`) — kirim isinya bila masih bermasalah.

## Pintasan keyboard / otomasi

| Aksi | Cara |
| --- | --- |
| Putar/Jeda, Berikutnya, Sebelumnya | Tombol media keyboard; atau `Ctrl+Alt+Space`, `Ctrl+Alt+→`, `Ctrl+Alt+←` saat jendela aktif; di halaman web juga `Spasi`, `Shift+→/←` |
| Kendalikan dari luar (AutoHotkey, Stream Deck, tugas terjadwal) | `SoundWave.exe --control=toggle` · `--control=next` · `--control=prev` |
| Mulai di tray tanpa membuka jendela | `SoundWave.exe --hidden` |
| Muat ulang / paksa muat ulang | `F5` / `Ctrl+Shift+R` |
| Ganti alamat server | Menu tray → *Ganti alamat server…* atau menu Berkas (tekan `Alt`) |

## Membuat installer (di Windows)

1. Pasang [Node.js](https://nodejs.org) 22 atau lebih baru.
2. Klik dua kali **`BUILD-WINDOWS.bat`** (atau jalankan `npm install` lalu `npm run dist`).
3. Hasilnya di folder `dist\`: `SoundWave-Setup-1.0.0.exe` (installer) dan `SoundWave-Portable-1.0.0.exe`.

Tanpa mesin Windows: unggah folder ini ke GitHub dan jalankan workflow **Build Windows** (`.github/workflows/windows.yml`);
hasilnya diunduh dari *Artifacts*.

**Alamat server bawaan:** `defaults.json` (sudah berisi `https://vr.ti.fts.uika-bogor.ac.id/soundwave`) ikut dipasang
sebagai `resources\defaults.json` sehingga bisa diedit admin setelah instalasi. Pengaturan pengguna tersimpan di
`%APPDATA%\SoundWave\config.json`.

## Keterbatasan yang perlu diketahui

- **Perintah suara** memakai layanan pengenalan suara milik browser Google yang tidak tersedia di Electron;
  gunakan perintah suara di aplikasi HP atau di Chrome/Edge.
- **Lokasi otomatis** untuk jadwal sholat juga tidak tersedia di Electron; pilih kota secara manual di
  *Jadwal Sholat*.
- **Menghubungkan Google Drive**: halaman login Google dibuka di browser bawaan Windows (demi keamanan Google).
  Setelah selesai, kembali ke SoundWave dan muat ulang (`F5`).
- Server dengan sertifikat HTTPS tidak tepercaya (self-signed) ditolak dengan pesan yang jelas; gunakan HTTP di
  jaringan lokal atau sertifikat yang valid.
- Seperti versi web, aplikasi ini membutuhkan koneksi ke server (tidak ada mode offline). Mode offline hanya ada di
  aplikasi HP.
- Hak cipta: unduh & putar hanya konten yang Anda berhak memakainya.

## Pengembangan

```
npm install
npm start          # jalankan langsung
npm run check      # periksa sintaks
SW_DEBUG=1 npm start   # log status pemutar & perintah ke konsol
```
