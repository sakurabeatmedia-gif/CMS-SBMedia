# Panel CMS di ForgeBase (live port)

Panel admin CMS SB Media yang berjalan di atas ForgeBase.

- **URL panel (live, setelah deploy):** https://forgebase.sbmedia.my.id/storage/v1/cms-sbmedia-dewikarina/buckets/panel/index.html
- **Proyek data:** `cms-sbmedia-dewikarina` di ForgeBase (https://forgebase.sbmedia.my.id)
  — proyek BARU atas nama **dewikarina036@gmail.com**. Proyek lama
  milik `cms-public2` sudah tidak bisa dibuka lagi dan
  TIDAK dipakai panel ini. Fallback bila proyek baru belum dibuat:
  `cms-sbmedia2`.
- **Cara mengubah ref proyek (FB_REF):** dua tempat, salah satu cukup —
  1. `index.html`, baris sebelum `<script src="app.js...">`:
     `window.CMS_FB_REF = 'cms-sbmedia-dewikarina';` (override, menang),
  2. `app.js` puncak (baris 34):
     `const FB_REF = (typeof window !== 'undefined' && window.CMS_FB_REF) || 'cms-sbmedia-dewikarina';`
     — ubah nilai default `'cms-sbmedia-dewikarina'` di situ.
- **Login:** HANYA email + kata sandi akun ForgeBase
  **dewikarina036@gmail.com** — tidak ada login Google di panel ini
  (jalur Google dihapus 2026-12-03; backend ForgeBase memang masih
  menyediakan `/auth/google/*`, tapi panel tidak memakainya).
  Login coba `POST /auth/login` dulu, jatuh ke `POST /auth/admin/login`
  bila rutenya belum ada (404) — panel harus tetap jalan di build
  ForgeBase lama maupun baru. 401 (kata sandi salah) TIDAK dicoba ulang.
  JANGAN pakai akun `sakurabeatmedia@gmail.com` atau
  `cms-public2@forgebase.local` — keduanya bukan pemilik proyek baru.
- **Sesi (JWT 15 menit):** token JWT ForgeBase berlaku **15 menit**.
  Panel TIDAK me-refresh token diam-diam — tidak ada panggilan
  `/auth/refresh` di `app.js` (`refreshToken` yang tersimpan di sesi
  tidak pernah dipakai). Bila JWT habis di tengah pemakaian, API menjawab
  401 dan panel menghapus sesi lalu kembali ke layar login dengan pesan
  "Sesi habis — silakan masuk kembali." Masuk ulang manual dengan
  email + kata sandi.
- **Upload ulang panel:** `node ../fb-deploy-preview-v3.cjs`
  (dari repo ini; v3 memakai service key proyek baru, tanpa login).
  PENTING: Storage ForgeBase TIDAK PERNAH menimpa file —
  upload nama yang sama membuat `app-2.js` dan panel tetap memuat file
  lama. Skrip itu HAPUS dulu file lama baru upload, lalu verifikasi isi
  file live (bukan cuma status upload). Bucket `panel` harus dibuat dulu
  lewat console (lihat `../state/BROWSER-BUCKETS-FUNCTIONS-V3.md`).
- **Verifikasi (offline, 2026-12-03):** `node --check app.js` OK;
  `node ../route-test-offline.cjs` **19/19 PASS** (hapus/tangguhkan bab
  tidak menyentuh novel, harga bab via `/batch`, mute `parseMuteHours`,
  name-cover + sinkron VIP); cek cabang 401 (file penuh, mock fetch)
  **6/6 PASS**. Ini verifikasi OFFLINE saja — bukan klaim live.
- **Yang masih butuh live (proyek baru + login):** buat proyek
  `cms-sbmedia-dewikarina`, impor data, deploy panel, lalu
  `node ../fb-live-e2e.cjs` (skrip itu juga masih mengarah ke ref/akun
  lama — perlu diubah dulu) + login browser sebagai
  dewikarina036@gmail.com dan CRUD satu data TEST lalu bersihkan.
