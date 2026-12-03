# DEPLOY — CMS SB Media (ForgeBase)

Panduan langkah demi langkah, berurutan, dari nol sampai panel CMS bisa
dibuka lewat ForgeBase. Ikuti dari A sampai F tanpa melompat.

Panel CMS hanya berjalan di ForgeBase — proyek
`cms-sbmedia-dewikarina` di https://forgebase.sbmedia.my.id.
Tidak ada backend lain yang perlu disiapkan.

> ⚠️ **JANGAN PERNAH commit `.forgebase-new-project.json`.**
> File itu berisi kunci live proyek (chmod 600) dan sudah ada di
> `.gitignore`. Kunci itu hanya dipakai skrip impor/deploy di mesin
> lokal, tidak pernah ditulis di file panel.

---

## A. Repo GitHub (sudah ada)

Repo: https://github.com/sakurabeatmedia-gif/CMS-SBMedia.git,
branch `main`.

```bash
cd ~/workspace/cms-sbmedia
git status            # pastikan hanya perubahan yang dimaksud
git add <file yang diubah>
git commit -m "<pesan>"
git push origin main
```

**File yang ikut di-push:** `index.html`, `app.js`, `style.css`,
`forgebase-live/`, `README.md`, `DEPLOY.md`, `fb-*.cjs`,
`.gitignore`. **Yang TIDAK ikut:** `hidden_files/` (sudah ada di
`.gitignore`), `real-backup-2026-12-02/` (data backup lokal),
`.forgebase-new-project.json` (kunci live), dan file `.env`.

---

## B. Buat proyek ForgeBase + bucket

1. Buka console ForgeBase: https://forgebase.sbmedia.my.id
   (login sebagai **dewikarina036@gmail.com** — pemilik proyek).
2. Buat proyek baru bila belum ada:
   - **Nama / ref:** `cms-sbmedia-dewikarina`
   - Catat ref-nya — panel memakai ref ini (`FB_REF` di `app.js`,
     override `window.CMS_FB_REF` di `index.html`).
3. Buat bucket **`panel`** lewat console (tempat file panel di-deploy).
   Buat juga bucket **`covers`** bila belum ada (sampul novel).
4. Buat tabel + edge function yang dipakai panel. Jalankan skrip impor
   (bagian C) — langkah `preflight`/`setup`-nya memeriksa tabel sudah
   ada dan gagal dengan daftar yang kurang sebelum mengimpor apa pun.
   Tabel yang dipakai panel (17): `sites`, `novels`, `authors`,
   `chapters`, `banners`, `events`, `settings`, `contracts`,
   `comments`, `chat_messages`, `chat_mutes`, `reports`,
   `coin_wallets`, `coin_transactions`, `author_royalties`,
   `announcements`, `activity`.
   Edge function: `cms_stats`, `cms_contracted_authors`, `cms_finance`
   (lihat `state/fn-cms_*.js`).
5. Cek cepat: buka `https://forgebase.sbmedia.my.id/health` di
   browser — harus merespons 200.

---

## C. Impor data (dari backup lokal 2026-12-02)

Data nyata diimpor dari backup lokal
`real-backup-2026-12-02/` (TIDAK di-commit — hanya ada di mesin ini).
Skrip impor v3 memakai service key proyek dari
`.forgebase-new-project.json`, tanpa login.

```bash
cd ~/workspace/cms-sbmedia
node fb-live-import-v3.cjs all        # tabel CMS + data inti
node fb-admin-import-v3.cjs all       # data admin (penulis, sesi, dll.)
```

Catatan:

- Skrip v3 bersifat resumable (state di `state/fb-import-state-v3.json`
  dan `state/fb-admin-import-state-v3.json`) — bila terputus, jalankan
  ulang perintah yang sama, skrip melanjutkan dari yang sudah selesai.
- Skrip TIDAK PERNAH menulis ke backend lama — sumbernya hanya file
  backup lokal, tujuannya hanya ForgeBase.
- Password hash + salt penulis TIDAK diimpor; token hash sesi JUGA
  TIDAK diimpor (sesi lama tidak berlaku di ForgeBase).
- Verifikasi impor: `node fb-live-e2e.cjs` (login sebagai
  dewikarina036@gmail.com, CRUD satu data TEST lalu bersihkan).

---

## D. Deploy panel ke bucket `panel`

Panel di-deploy dengan skrip (dari repo ini):

```bash
cd ~/workspace/cms-sbmedia
node fb-deploy-preview-v3.cjs
```

Yang dilakukan skrip itu:

1. Membaca panel kanonik dari `forgebase-live/` (`index.html`,
   `app.js`, `style.css`, `assets/`).
2. **HAPUS dulu** file lama di bucket `panel`, baru upload —
   storage ForgeBase TIDAK PERNAH menimpa file: upload nama yang sama
   tanpa hapus akan membuat `app-2.js` dan panel tetap memuat file lama.
3. Memverifikasi **isi** file live (bukan cuma status upload).

URL panel setelah deploy:

```
https://forgebase.sbmedia.my.id/storage/v1/cms-sbmedia-dewikarina/buckets/panel/index.html
```

Ceklist verifikasi:

- [ ] URL panel terbuka dan menampilkan layar login ForgeBase
- [ ] Login dengan email `dewikarina036@gmail.com` + kata sandi
      ForgeBase berhasil, dashboard tampil
- [ ] Pengalih situs menampilkan Nara Novel dan datanya terbaca
- [ ] `node --check app.js` OK sebelum deploy

**Jangan deploy dari `forgebase-test/` atau `state/fb-panel-preview/`**
— keduanya salinan uji/basi dan sudah dihapus dari repo. Satu-satunya
sumber deploy adalah `forgebase-live/` (identik dengan file root).

---

## E. Cara tambah situs baru

Tidak perlu ubah kode. Cukup tambah satu baris di tabel `sites`
di proyek `cms-sbmedia-dewikarina` (lewat console ForgeBase atau
REST):

| Kolom | Isi contoh |
|---|---|
| `slug` | `toko_sbmedia` |
| `name` | `Toko SB Media` |
| `domain` | `toko.sbmedia.my.id` |

Slug hanya huruf kecil, angka, dan `_` (underscore) — sama seperti
`nara_novel`. Tanda `-` (strip) TIDAK diizinkan.

Refresh panel CMS — situs baru muncul di pengalih situs.

---

## F. Login pertama + bila login gagal

**Login pertama:**

1. Buka URL panel (bagian D).
2. Isi **Email ForgeBase** dengan `dewikarina036@gmail.com` dan kata
   sandi akun ForgeBase itu.
3. Klik **Masuk**. Setelah masuk, dashboard situs Nara Novel harus
   tampil.

**Bila login gagal, cek berurutan:**

| Gejala | Kemungkinan penyebab | Perbaikan |
|---|---|---|
| Layar login tidak muncul / halaman kosong | File panel di bucket belum ter-deploy, atau `app.js` gagal dimuat | Jalankan ulang `node fb-deploy-preview-v3.cjs`, cek isi file live (bukan cuma status upload) |
| Panel memuat `app-2.js` / tampilan lama | Upload tanpa hapus dulu (storage tidak menimpa) | Hapus file lama di bucket `panel`, deploy ulang |
| Login 401 (kata sandi salah) | Kata sandi salah, atau akun bukan pemilik proyek | Login dengan akun `dewikarina036@gmail.com` dan kata sandi yang benar; 401 TIDAK dicoba ulang panel |
| Login 404 | Proyek `cms-sbmedia-dewikarina` belum dibuat, atau `FB_REF` salah | Buat proyek (bagian B) atau perbaiki `window.CMS_FB_REF` di `index.html` / default `FB_REF` di `app.js` |
| Tiba-tiba kembali ke layar login ("Sesi habis") | JWT 15 menit habis — ini normal | Masuk ulang dengan email + kata sandi |
| Data tidak tampil / API 404 | Tabel belum dibuat atau impor belum jalan | Jalankan skrip impor (bagian C), cek `preflight` |

Bila semua di atas sudah benar tapi tetap gagal: catat pesan error
persis yang muncul di layar (atau di Console browser: klik kanan >
Inspect > Console) dan laporkan — jangan mengubah-ubah kunci proyek
secara acak.
