# Panel CMS di ForgeBase (live port)

Panel admin CMS SB Media yang berjalan di atas ForgeBase, bukan Supabase.

- **URL panel (live):** https://forge.sbmedia.my.id/storage/v1/cms-sbmedia-live/buckets/panel/index.html
- **Proyek data:** `cms-sbmedia-live` di ForgeBase (https://forge.sbmedia.my.id)
- **Login:** email + kata sandi akun ForgeBase pemilik proyek
  (`cms-public2@forgebase.local`). Login coba `POST /auth/login`
  dulu, jatuh ke `POST /auth/admin/login` bila rutenya belum ada
  (404) — panel harus tetap jalan di build ForgeBase lama maupun baru.
- **Upload ulang panel:** `node ../fb-deploy-preview.cjs`
  (dari repo ini; butuh kata sandi akun di `/tmp/fb-pub-pw.txt`).
- **Verifikasi:** `node ../fb-live-e2e.cjs` (50/50 PASS terakhir).
