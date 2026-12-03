# CMS SB Media

CMS multi-situs untuk semua website SB Media. Satu panel, satu login,
pengalih situs — kelola banyak website dari satu tempat.

Panel ini berjalan **hanya di atas ForgeBase** — proyek
`cms-sbmedia-dewikarina` di https://forgebase.sbmedia.my.id.
Tidak ada backend lain.

## Apa itu

Satu CMS yang melayani banyak website sekaligus (multi-situs / multi-tenant).
Setiap konten punya `site_slug` yang menandai situs pemiliknya. Admin memilih
situs lewat pengalih situs di panel, lalu semua halaman, data, dan statistik
yang tampil adalah milik situs itu.

Situs pertama yang dikelola:

| Situs | Domain | Proyek ForgeBase |
|---|---|---|
| Nara Novel | novel.sbmedia.my.id | `cms-sbmedia-dewikarina` |

Situs berikutnya tinggal ditambah lewat tabel `sites` — tanpa ubah kode
(lihat `DEPLOY.md` bagian E).

## Arsitektur

```
Browser (panel CMS)
    │  (hanya token sesi login, TIDAK ADA API key di file ini)
    ▼
ForgeBase  https://forgebase.sbmedia.my.id  (proyek cms-sbmedia-dewikarina)
    ├─► REST otomatis  /api/v1/cms-sbmedia-dewikarina/tables/*
    ├─► Edge function  /functions/v1/cms-sbmedia-dewikarina/cms_stats,
    │                  cms_contracted_authors, cms_finance
    ├─► Batch atomik   /api/v1/cms-sbmedia-dewikarina/batch
    │                  (beri koin: insert transaksi + update dompet)
    └─► Storage        bucket `panel` (file panel) + bucket `covers`
                       (sampul novel)
```

Prinsip keamanan:

- **Browser tidak pernah memegang API key proyek.** `FB_APIKEY` di `app.js`
  kosong — panel mengandalkan JWT dari login. API key proyek hanya dipakai
  skrip impor/deploy di mesin lokal, tidak pernah ditulis di file panel.
- **Login HANYA email + kata sandi akun ForgeBase**
  (`POST /auth/login`, jatuh ke `POST /auth/admin/login` di build lama).
  Tidak ada login Google di panel ini.
- **Admin = pemilik proyek.** Proyek `cms-sbmedia-dewikarina` milik akun
  **dewikarina036@gmail.com** — hanya akun itu yang bisa masuk dan memakai
  CMS. Jangan pakai akun lain.
- **Sesi JWT 15 menit.** Panel TIDAK me-refresh token diam-diam. Bila JWT
  habis di tengah pemakaian, API menjawab 401 dan panel kembali ke layar
  login dengan pesan "Sesi habis — silakan masuk kembali."
- **Audit log.** Aksi penting tercatat di tabel `activity`.

## Struktur folder

```
cms-sbmedia/
├── README.md                  # file ini
├── DEPLOY.md                  # langkah deploy lengkap (baca ini dulu)
├── FORGEBASE-PORT-MAP.md      # laporan uji port (arsip, Des 2026)
├── .gitignore
├── index.html                 # panel CMS (satu file entry)
├── app.js                     # logika panel (FB_BASE / FB_REF di sini)
├── style.css                  # tampilan (modern minimalis, mobile-first)
├── forgebase-live/            # salinan kanonik panel (sumber deploy)
│   ├── index.html
│   ├── app.js
│   ├── style.css
│   ├── README.md
│   └── assets/
├── fb-*.cjs                   # skrip impor data + deploy panel (Node)
├── hidden_files/              # catatan internal, tidak ikut deploy
└── real-backup-2026-12-02/    # data backup lokal (TIDAK di-commit)
```

`index.html`, `app.js`, dan `style.css` di root **identik** dengan isi
`forgebase-live/` — root adalah panel yang dikirim, `forgebase-live/`
adalah sumber kanonik untuk deploy. Ubah keduanya bersamaan, jangan
satu sisi saja.

## Cara jalanin lokal

Panel tidak punya mode demo — mode contoh dihapus total, panel hanya
memakai data nyata dari proyek ForgeBase. Untuk menjalankan lokal:

```bash
cd cms-sbmedia
python3 -m http.server 8000
```

Lalu buka `http://localhost:8000` di browser dan login dengan email +
kata sandi akun ForgeBase pemilik proyek (`dewikarina036@gmail.com`).

Cara mengubah proyek yang dipakai panel (bila perlu): dua tempat, salah
satu cukup —

1. `index.html`, baris sebelum `<script src="app.js...">`:
   `window.CMS_FB_REF = 'cms-sbmedia-dewikarina';` (override, menang),
2. `app.js` puncak (baris 34): ubah nilai default `'cms-sbmedia-dewikarina'`
   pada `FB_REF`.

## Halaman / fitur

- **Login** — masuk dengan email + kata sandi ForgeBase; hanya pemilik
  proyek yang diterima.
- **Dashboard** — ringkasan per situs: jumlah novel, total dibaca, total
  bab, kontrak pending, novel terbaru, aktivitas terakhir.
- **Pengalih situs** — pindah antar situs tanpa logout; semua data ikut
  berganti ke situs yang dipilih.
- **Situs** — daftar situs yang dikelola + tambah situs baru.
- **Novel** — daftar novel situs aktif (cari + filter status) dan detail
  novel (daftar bab + harga koin per bab, ubah harga massal, tangguhkan).
- **Penulis** — daftar penulis situs aktif beserta label dan total dibaca.
- **Penulis Kontrak** — penulis terkontrak, diurutkan perolehan.
- **Tinjau Kontrak** — setujui / tolak pengajuan kontrak (tolak wajib
  alasan), badge jumlah pending di sidebar.
- **Chat Global** — moderasi pesan: hapus pesan, bisukan pengguna
  (1 jam / 24 jam / 7 hari / 30 hari).
- **Komentar** — sembunyikan / pulihkan / hapus komentar.
- **Laporan** — selesaikan / tolak laporan, badge jumlah laporan baru.
- **Koin & Royalti** — ringkasan koin/diamond beredar, royalti penulis,
  dan transaksi terakhir. Beri koin berjalan atomik via `/batch`.
- **Keuangan** — total koin yang diberikan, nilai rupiah (1 koin = Rp100),
  bagi hasil 70 penulis / 30 platform.
- **Log Aktivitas** — riwayat aksi admin.
- **Banner & Event** — tambah / edit / aktif-nonaktifkan / hapus banner
  dan event.
- **Tampilan Situs** — pengaturan tampilan situs aktif.
- **Pengumuman** — buat pengumuman situs.
- **Sampul Nama** — sampul nama penulis (label visual).

## Keamanan — ringkasan

- Login hanya akun ForgeBase pemilik proyek (`dewikarina036@gmail.com`).
- API key proyek tidak pernah ditulis di file panel mana pun.
- Kata sandi tidak pernah disimpan di file mana pun di repo ini.
- File `.forgebase-new-project.json` (berisi kunci live) TIDAK PERNAH
  di-commit — sudah ada di `.gitignore`.

## Status

**Panel ForgeBase live** — login + baca/tulis lewat
https://forgebase.sbmedia.my.id, proyek `cms-sbmedia-dewikarina`.

- URL panel (live, setelah deploy):
  https://forgebase.sbmedia.my.id/storage/v1/cms-sbmedia-dewikarina/buckets/panel/index.html
- Verifikasi offline (2026-12-03): `node --check app.js` OK;
  `node route-test-offline.cjs` **19/19 PASS** (hapus/tangguhkan bab
  tidak menyentuh novel, harga bab via `/batch`, mute `parseMuteHours`,
  name-cover + sinkron VIP); cek cabang 401 (file penuh, mock fetch)
  **6/6 PASS**. Ini verifikasi OFFLINE saja — bukan klaim live.
- Uji live end-to-end: `node fb-live-e2e.cjs` (login sebagai
  dewikarina036@gmail.com, CRUD satu data TEST lalu bersihkan).

### Dokumen arsip (boleh menyebut backend lama)

Dokumen di bawah ini adalah catatan histori dari masa migrasi — sengaja
tidak ditulis ulang supaya jejak keputusan dan hasil ujinya tetap utuh:

- `REAL-MIGRATION-REPORT.md`, `AUDIT-BACKUP-V2-REPORT.md`,
  `FORGEBASE-PORT-MAP.md`, `FORGEBASE-PORT-V2-LOG.txt`,
  `RUNBOOK-PROYEK-BARU.md`, `REBUILD-STATUS-2026-12-04.md`
