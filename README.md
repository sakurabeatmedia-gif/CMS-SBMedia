# CMS SB Media

CMS multi-situs untuk semua website SB Media. Satu panel, satu login,
pengalih situs — kelola banyak website dari satu tempat.

## Apa itu

Satu CMS yang melayani banyak website sekaligus (multi-situs / multi-tenant).
Setiap konten punya `site_id` yang menandai situs pemiliknya. Admin memilih
situs lewat pengalih situs di panel, lalu semua halaman, data, dan statistik
yang tampil adalah milik situs itu.

Situs pertama yang dikelola:

| Situs | Domain | Supabase | Repo |
|---|---|---|---|
| Nara Novel | novel.sbmedia.my.id | `omjfsrkzhmmfwxhrpvww` | sakurabeatmedia-gif/Sbmedia-novel |

Situs berikutnya tinggal ditambah lewat database + secrets — tanpa ubah kode
(lihat `DEPLOY.md` bagian E).

## Arsitektur

```
Browser (panel CMS)
    │  (hanya token sesi admin, TIDAK ADA key Supabase)
    ▼
Edge Function cms-api  (proyek Supabase CMS, Deno)
    │  memegang semua key sebagai secrets (Deno.env)
    ├─► Supabase proyek CMS  (data CMS: cms_sites, pengguna, audit log)
    └─► Supabase tiap situs  (data situs: novel, bab, penulis, dll.)
```

Prinsip keamanan:

- **Browser tidak pernah memegang key apa pun.** Semua key Supabase
  (anon key, service_role key) hanya ada sebagai secrets di Edge Function.
- **Admin = satu akun.** Hanya akun Google `dewikarina036@gmail.com` yang
  bisa masuk dan memakai CMS. Akun lain ditolak di Edge Function, bukan
  cuma disembunyikan di tampilan.
- **RLS ketat.** Tabel di proyek CMS dilindungi Row Level Security; akses
  langsung dari browser tanpa token admin ditolak.
- **Audit log.** Setiap aksi penting (tambah/ubah/hapus/publish) dicatat:
  siapa, kapan, situs mana, apa yang diubah.

## Struktur folder

```
cms-sbmedia/
├── README.md                  # file ini
├── DEPLOY.md                  # langkah deploy lengkap (baca ini dulu)
├── .gitignore
├── index.html                 # panel CMS (satu file entry)
├── app.js                     # logika panel (set CMS_API_URL di sini)
├── style.css                  # tampilan (modern minimalis, mobile-first)
├── hidden_files/              # catatan internal, tidak ikut deploy
└── supabase/
    ├── migrations/
    │   ├── 20261201_cms_init.sql        # tabel CMS: cms_sites, audit log, dll.
    │   └── 20261201_cms_banners_events.sql  # cms_banners, cms_events, cms_sessions
    └── functions/
        └── cms-api/                # Edge Function (Deno)
            ├── index.ts
            └── deno.json
```

## Cara jalanin lokal

### Mode demo (tanpa Supabase)

Cukup buka `index.html` langsung di browser, atau jalankan server lokal:

```bash
cd cms-sbmedia
python3 -m http.server 8000
```

Lalu buka `http://localhost:8000` di browser. Mode demo memakai data contoh
di dalam `app.js` — tidak ada data yang tersimpan ke server, dan tombol
login Google tidak aktif sampai mode nyata disiapkan.

### Mode nyata (terhubung ke Supabase)

1. Ikuti `DEPLOY.md` sampai Edge Function `cms-api` jalan dan secrets
   terisi.
2. Buka `app.js`, cari `CMS_API_URL`, isi dengan URL Edge Function, contoh:
   `https://<ref-proyek-cms>.supabase.co/functions/v1/cms-api`
   (ref proyek CMS didapat dari dashboard Supabase proyek baru — bukan
   ref proyek Nara Novel).
3. Jalankan server lokal seperti di atas, lalu login dengan Google
   (`dewikarina036@gmail.com`).

## Halaman / fitur

- **Login** — masuk dengan Google; hanya akun admin yang diterima.
- **Dashboard** — ringkasan per situs: jumlah novel, total dibaca, total
  bab, kontrak pending, novel terbaru, aktivitas terakhir.
- **Pengalih situs** — pindah antar situs tanpa logout; semua data ikut
  berganti ke situs yang dipilih.
- **Situs** — daftar situs yang dikelola + tambah situs baru (metadata
  saja; kredensial disimpan sebagai secrets Edge Function).
- **Novel** — daftar novel situs aktif (cari + filter status) dan detail
  novel (daftar bab + harga koin per bab).
- **Penulis** — daftar penulis situs aktif beserta label dan total dibaca.
- **Tinjau Kontrak** — setujui / tolak pengajuan kontrak (tolak wajib
  alasan), badge jumlah pending di sidebar.
- **Chat Global** — moderasi pesan: hapus pesan, bisukan pengguna
  (1 jam / 24 jam / 7 hari / 30 hari).
- **Laporan** — selesaikan / tolak laporan, badge jumlah laporan baru.
- **Koin, Diamond & Royalti** — ringkasan koin/diamond beredar, royalti
  penulis, dan transaksi terakhir.
- **Banner & Event** — tambah / edit / aktif-nonaktifkan / hapus banner
  dan event (juga lewat rute `#/event`).

> Catatan: halaman Audit Log dan Pengaturan Situs belum ada di panel
> ini — audit log baru tercatat di sisi Edge Function (`cms_audit_log`).
> Itu sengaja dicatat di sini supaya tidak dikira sudah jadi.

## Keamanan — ringkasan

- Admin hanya `dewikarina036@gmail.com` (diatur lewat secret `ADMIN_EMAIL`).
- Semua key hanya di secrets Edge Function, tidak pernah di frontend.
- RLS aktif di semua tabel proyek CMS.
- Audit log mencatat semua aksi penting.
- Kata sandi tidak pernah disimpan di file mana pun di repo ini.

## Status

**v0.2 — panel + API wiring lanjut, deploy menunggu langkah user/browser.**

### v0.2 — yang berubah (2026-12-01)

- `DEPLOY.md` ditambah panduan Google Cloud OAuth yang persis
  (bagian C2): pakai project Google Cloud **"Nara Novel" yang sudah
  ada** (consent screen sudah In production) + OAuth client Web
  application baru untuk CMS, redirect URI
  `https://cms.sbmedia.my.id/auth/callback` dan
  `http://localhost:8000/auth/callback`, JavaScript origin
  `https://cms.sbmedia.my.id`, lalu secrets `GOOGLE_CLIENT_ID`,
  `GOOGLE_CLIENT_SECRET`, `GOOGLE_REDIRECT_URI` di Edge Function CMS.
- `DEPLOY.md` bagian C: tabel secrets dilengkapi `GOOGLE_*` dan
  catatan `SITE_NARA_NOVEL_*`.
- `DEPLOY.md` bagian B langkah 5: migrasi dijalankan untuk SEMUA file
  di `supabase/migrations/` — saat ini ada 2 file
  (`20261201_cms_init.sql` + `20261201_cms_banners_events.sql`),
  jalankan keduanya berurutan di SQL Editor.
- Repo lokal sudah `git init` + commit v0.2 (`8bb28a2`, 11 file,
  `hidden_files/` tidak ikut). Tinggal buat repo GitHub + push.

### Yang sudah selesai (jujur, per 2026-12-01 ~09:30 WIB)

- Panel (index.html / app.js / style.css): jalan dalam mode demo;
  wiring API ke Edge Function sudah ada di `app.js`
  (`CMS_API_URL`, endpoint `/sites/:slug/...`).
- Frontend v0.2 (2026-12-01 ~09:35 WIB): tersambung ke kontrak
  endpoint baru — `GET /sites/:slug/activity` (dashboard, fallback
  aktivitas demo + catatan jujur bila 404), CRUD Banner & Event
  (`GET/POST/PATCH/DELETE /sites/:slug/banners|events`), login Google
  (`GET /auth/google/url` + callback `?code=&state=`, 501
  `google_oauth_not_configured` → pesan jujur + mode demo tetap
  jalan), `warnings[]` di halaman Koin, kolom VIP penulis (hanya
  tampil bila ada di data). Verifikasi: `node --check` OK; harness
  demo 54/54, nyata 27/27, v0.2 14/14; log
  `hidden_files/frontend-v02.log`. Belum diuji ke Edge Function
  sungguhan (backend v0.2 dikerjakan paralel).
- Backend v0.2 (2026-12-01 ~09:35 WIB): `index.ts` 671 → 1.481 baris.
  Endpoint baru: `GET /auth/google/url` + `GET /auth/google/callback`
  (verifikasi id_token via tokeninfo, tolak bila email ≠ ADMIN_EMAIL,
  token `cms_...` disimpan hanya sebagai hash SHA-256 di `cms_sessions`,
  TTL 7 hari; tanpa secret Google → 501 jujur), CRUD Banner/Event per
  situs (`GET/POST/PATCH/DELETE /sites/:slug/banners|events`, tercatat
  di audit log), `GET /sites/:slug/activity` + `GET /activity`
  (50 terakhir, `[]` bila situs tidak ada), normalisasi defensif
  `coin_transactions` (baris apa adanya + `warnings[]`, tidak crash).
  Verifikasi: `deno check` lolos, smoke test lokal `/health` 200,
  `/auth/google/url` tanpa secret 501, rute admin tanpa token 401.
  Log `hidden_files/backend-v02.log`.
- Migrasi database: `20261201_cms_init.sql` + migrasi baru
  `20261201_cms_banners_events.sql` (tabel `cms_banners`,
  `cms_events`, `cms_sessions`; RLS `USING (false)`).
- Repo lokal sudah `git init` + commit v0.2 (`8bb28a2`, 11 file);
  `hidden_files/` tidak ikut commit. Tinggal buat repo GitHub + push.
- Konektor Supabase terverifikasi masih jalan (2026-12-01 09:31 WIB):
  `list_functions.py --project-ref omjfsrkzhmmfwxhrpvww` → HTTP 200,
  fungsi `api` ACTIVE v55. Token Edge Functions read-write proyek
  Nara Novel masih hidup.
- `.gitignore` sudah mengecualikan `hidden_files/`, `.env`, `*.log`,
  `node_modules/`, `supabase/.temp/`.

### Yang BELUM diuji end-to-end (bukan user)

- Login Google sungguhan, endpoint Banner/Event/Activity/Koin ke
  Supabase nyata — belum bisa diuji sampai proyek CMS baru + secrets
  ada dan Edge Function di-deploy. Semua tes v0.2 memakai stub
  (jsdom) atau smoke test lokal.
- Tampilan HP 390px belum dilihat manusia langsung (baru cek aturan CSS).

### Yang butuh user / browser (daftar persis)

1. Tentukan nama final repo GitHub (saran: `Sbmedia-cms`).
2. Buat repo GitHub (browser https://github.com/new, atau lewat
   konektor GitHub `create_repository` bila user setuju).
3. Buat proyek Supabase BARU `cms-sbmedia` (bukan pakai proyek
   Nara Novel).
4. Jalankan migrasi di SQL Editor proyek CMS (semua file di
   `supabase/migrations/`).
5. Deploy Edge Function `cms-api` ke proyek CMS
   (`supabase functions deploy cms-api`).
6. Isi semua secrets Edge Function CMS (tabel lengkap di
   `DEPLOY.md` bagian C: `SUPABASE_*`, `ADMIN_EMAIL`,
   `SITE_NARA_NOVEL_*`, `GOOGLE_*`).
7. Google Cloud: buat OAuth client Web application baru di project
   "Nara Novel" (atau project baru — lihat `DEPLOY.md` bagian C2).
8. GitHub Pages + DNS CNAME `cms` → `<username>.github.io` di
   murah.co.id, lalu custom domain `cms.sbmedia.my.id`.
9. Isi `CMS_API_URL` di `app.js` dengan URL Edge Function CMS, lalu
   push — dan login pertama dengan Google `dewikarina036@gmail.com`.
