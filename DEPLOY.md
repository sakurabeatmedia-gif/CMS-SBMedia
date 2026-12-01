# DEPLOY — CMS SB Media

Panduan langkah demi langkah, berurutan, dari nol sampai CMS bisa dibuka
di `cms.sbmedia.my.id`. Ikuti dari A sampai F tanpa melompat.

> ⚠️ **JANGAN jalankan perintah git di bagian A sebelum user menentukan
> nama repo final.** Perintahnya sudah ditulis lengkap di bawah, tapi
> tunggu keputusan nama repo dulu. Bagian B–F juga butuh nama/keputusan
> itu (misalnya URL Pages dan DNS memakai nama repo/username GitHub).

---

## v0.2 — yang berubah (2026-12-01)

- **BARU — bagian C2: Google Cloud OAuth (login Google CMS).**
  Panduan persis: pakai project Google Cloud **"Nara Novel" yang
  sudah ada** (consent screen sudah In production) + OAuth client Web
  application baru untuk CMS; redirect URI
  `https://cms.sbmedia.my.id/auth/callback` dan
  `http://localhost:8000/auth/callback`; JavaScript origin
  `https://cms.sbmedia.my.id`; secrets `GOOGLE_CLIENT_ID`,
  `GOOGLE_CLIENT_SECRET`, `GOOGLE_REDIRECT_URI` di Edge Function CMS.
  ⚠️ Catatan jujur: endpoint OAuth di Edge Function CMS
  (`/auth/google/url` dan `/auth/callback`) **belum ada di
  `supabase/functions/cms-api/index.ts`** per 2026-12-01 09:31 WIB —
  frontend (`app.js`) sudah mengarah ke sana, tapi backend belum
  mengimplementasikannya. Buat OAuth client + isi secrets saja TIDAK
  cukup sampai endpoint itu selesai dikerjakan agen backend.
- **Bagian C:** tabel secrets dilengkapi `GOOGLE_*` (lihat di bawah).
- **Bagian B langkah 5:** migrasi dijalankan untuk SEMUA file di
  `supabase/migrations/` — saat ini baru ada 1 file
  (`20261201_cms_init.sql`); bila agen backend menambah migrasi kedua
  sebelum deploy, jalankan keduanya berurutan di SQL Editor.
- **Bagian A:** dicatat bahwa konektor GitHub yang terhubung punya tool
  `create_repository` — repo bisa dibuat lewat konektor (bukan cuma
  lewat browser https://github.com/new), tapi tetap menunggu
  keputusan user soal nama final (saran: `Sbmedia-cms`).
- **Repo:** BELUM di-`git init`, belum di-commit, belum di-push —
  menunggu backend/frontend selesai. Rencana commit + perintah push
  persis ada di `hidden_files/repo-v02.log`.

**Checklist langkah yang masih butuh user / browser (v0.2):**

1. [ ] Tentukan nama final repo GitHub (saran: `Sbmedia-cms`)
2. [ ] Buat repo GitHub (browser atau konektor `create_repository`)
3. [ ] Buat proyek Supabase BARU `cms-sbmedia`
4. [ ] Jalankan migrasi di SQL Editor proyek CMS
5. [ ] Deploy Edge Function `cms-api` ke proyek CMS
6. [ ] Isi semua secrets Edge Function CMS (bagian C)
7. [ ] Google Cloud: buat OAuth client Web application baru (bagian C2)
8. [ ] GitHub Pages + DNS CNAME `cms` di murah.co.id (bagian D)
9. [ ] Isi `CMS_API_URL` di `app.js`, push, login pertama (bagian F)

---

## A. Buat repo GitHub baru

1. Buka https://github.com/new (login sebagai akun GitHub yang biasa
   dipakai, `sakurabeatmedia-gif`).
2. Isi form:
   - **Repository name:** `Sbmedia-cms` (saran — final menunggu keputusan user)
   - **Description:** `CMS multi-situs SB Media — satu panel untuk semua website`
   - **Public / Private:** pilih **Public** (supaya GitHub Pages gratis
     dan mudah; kode CMS ini tidak berisi secret apa pun, jadi aman
     dipublikasikan. Kalau ragu, pilih Private — Pages tetap bisa jalan
     untuk repo privat di akun Pro/organisasi, tapi untuk akun gratis
     pilih Public supaya tidak terkunci).
   - **Add a README file:** jangan dicentang (README sudah ada di folder lokal).
   - **Add .gitignore / Choose a license:** jangan dipilih (sudah ada
     `.gitignore` lokal; lisensi belum ditentukan).
3. Klik **Create repository**. GitHub menampilkan halaman repo kosong
   dengan perintah push — abaikan dulu, pakai perintah di bawah ini.
4. Di terminal, dari folder proyek:

```bash
cd ~/workspace/cms-sbmedia
git init
git add .
git commit -m "CMS SB Media v0.1 — panel multi-situs (demo + wiring API)"
git branch -M main
git remote add origin https://github.com/<username>/Sbmedia-cms.git
git push -u origin main
```

Ganti `<username>` dengan username GitHub yang benar, dan `Sbmedia-cms`
dengan nama repo final bila berbeda dari saran.

**File yang ikut di-push:** `index.html`, `app.js`, `style.css`,
`README.md`, `DEPLOY.md`, `.gitignore`, dan folder `supabase/`
(migrasi + Edge Function). **Yang TIDAK ikut:** `hidden_files/`
(sudah ada di `.gitignore`), file `.env`, dan `node_modules`.

> ⚠️ Sekali lagi: jangan jalankan perintah di atas sebelum nama repo
> final ditentukan user.
>
> **v0.2 — catatan:** konektor GitHub yang terhubung ke Muse punya tool
> `create_repository` (terverifikasi 2026-12-01 09:31 WIB, status
> `connected`, akun terotentikasi). Jadi repo juga bisa dibuat lewat
> konektor, bukan cuma lewat browser https://github.com/new — tapi
> tetap butuh keputusan user soal nama final dulu, dan pembuatan repo
> lewat konektor tetap harus dikonfirmasi user sebelum dijalankan.

---

## B. Buat proyek Supabase BARU khusus CMS

**Kenapa proyek baru, bukan pakai proyek Nara Novel (`omjfsrkzhmmfwxhrpvww`)?**

- **Pisah tanggung jawab.** Proyek Nara Novel menyimpan data novel dan
  pembaca; proyek CMS menyimpan data CMS (daftar situs, pengguna admin,
  audit log). Kalau satu proyek bermasalah, yang lain tetap jalan.
- **Keamanan.** Key service_role proyek CMS hanya boleh dipakai Edge
  Function CMS. Kalau dicampur dengan proyek Nara Novel, satu kebocoran
  key berdampak ke dua sistem sekaligus.
- **Skala.** Situs kedua, ketiga, dan seterusnya cukup ditambah sebagai
  baris + secrets di proyek CMS — proyek Nara Novel tidak perlu diutak-atik.

**Langkah:**

1. Buka https://supabase.com/dashboard lalu klik **New project**.
2. Isi:
   - **Name:** `cms-sbmedia` (atau nama lain yang mudah dikenali)
   - **Database Password:** buat kata sandi database yang kuat, simpan
     di tempat aman (bukan di repo). Kata sandi ini untuk database,
     bukan untuk login CMS.
   - **Region:** pilih yang terdekat (Singapore).
3. Klik **Create new project**, tunggu sampai proyek selesai dibuat
   (biasanya 1–2 menit).
4. Catat dari **Project Settings > API**:
   - **Project URL** → ini `SUPABASE_URL` proyek CMS
   - **anon public key** → ini `SUPABASE_ANON_KEY` proyek CMS
   - **service_role key** → ini `SUPABASE_SERVICE_ROLE_KEY` proyek CMS
     (rahasia — jangan pernah ditempel di kode atau dibagikan)
   - **Project ref** (bagian dari URL, mis. `https://<ref>.supabase.co`)
     — dipakai untuk URL Edge Function dan perintah CLI.
5. Jalankan migrasi — di dashboard Supabase proyek CMS, buka
   **SQL Editor > New query**, salin seluruh isi file migrasi dari
   repo, tempel, lalu klik **Run**. Pastikan tidak ada error; migrasi
   membuat tabel `cms_sites`, tabel audit log, dan aturan RLS.
   Jalankan SEMUA file di `supabase/migrations/` secara berurutan
   (urut nama file). **v0.2 — ada 2 file:**
   `supabase/migrations/20261201_cms_init.sql` lalu
   `supabase/migrations/20261201_cms_banners_events.sql` (di query
   baru yang terpisah — jangan menggabungkan dua file dalam satu
   query bila tidak yakin).
6. Deploy Edge Function — install Supabase CLI dulu bila belum ada,
   lalu dari folder proyek:

```bash
cd ~/workspace/cms-sbmedia
supabase login
supabase link --project-ref <ref-proyek-cms>
supabase functions deploy cms-api
```

Ganti `<ref-proyek-cms>` dengan ref proyek CMS dari langkah 4.
Perintah terakhir meng-upload folder `supabase/functions/cms-api`
ke proyek CMS.

---

## C. Set secrets Edge Function

Secrets diisi di dashboard Supabase proyek CMS:
**Project Settings > Edge Functions > Secrets** (atau lewat CLI,
`supabase secrets set NAMA=nilai`).

| Secret | Isi |
|---|---|
| `SUPABASE_URL` | Project URL proyek **CMS** (dari B langkah 4) |
| `SUPABASE_ANON_KEY` | anon public key proyek **CMS** |
| `SUPABASE_SERVICE_ROLE_KEY` | service_role key proyek **CMS** |
| `ADMIN_EMAIL` | `dewikarina036@gmail.com` |
| `SITE_NARA_NOVEL_URL` | `https://omjfsrkzhmmfwxhrpvww.supabase.co` |
| `SITE_NARA_NOVEL_ANON_KEY` | <isi dari dashboard Supabase Nara Novel: Project Settings > API > anon public key — jangan tulis nilai aslinya di file mana pun> |
| `GOOGLE_CLIENT_ID` | <Client ID OAuth client CMS dari Google Cloud — lihat bagian C2; JANGAN tulis nilai aslinya di file mana pun> |
| `GOOGLE_CLIENT_SECRET` | <Client secret OAuth client CMS dari Google Cloud — lihat bagian C2; JANGAN tulis nilai aslinya di file mana pun> |
| `GOOGLE_REDIRECT_URI` | `https://cms.sbmedia.my.id/auth/callback` |

Catatan:

- `SITE_NARA_NOVEL_*` adalah kredensial untuk membaca data situs
  Nara Novel lewat anon key-nya. Anon key boleh dipakai dari Edge
  Function karena RLS di proyek Nara Novel tetap membatasi apa yang
  bisa dibaca; penulisan data situs tetap lewat service_role situs itu
  bila dibutuhkan (ditambah nanti sebagai secret terpisah
  `SITE_NARA_NOVEL_SERVICE_ROLE_KEY`, bukan sekarang).
- `GOOGLE_*` dipakai Edge Function CMS untuk alur login Google
  (lihat bagian C2). Nilai `GOOGLE_CLIENT_ID` /
  `GOOGLE_CLIENT_SECRET` didapat dari Google Cloud setelah membuat
  OAuth client; jangan pernah menulis nilai aslinya di file mana pun
  di repo ini.
- Setelah menambah/mengubah secrets, **deploy ulang** Edge Function
  (`supabase functions deploy cms-api`) supaya secrets yang baru
  terbaca.
- Cek cepat: buka `https://<ref-proyek-cms>.supabase.co/functions/v1/cms-api`
  di browser — harusnya merespons (bukan error 404). Detail respons
  tergantung implementasi `cms-api`; yang penting endpoint-nya hidup.

---

## C2. Google Cloud OAuth — login Google CMS (BARU di v0.2)

Login CMS memakai Google OAuth lewat Edge Function `cms-api`:
panel (`app.js`) mengarahkan browser ke
`CMS_API_URL + '/auth/google/url'`, Edge Function mengarahkan ke
Google, Google mengembalikan ke `/auth/callback`, lalu Edge Function
memverifikasi email dan menerbitkan token sesi — hanya
`dewikarina036@gmail.com` yang diterima.

> ⚠️ **Prasyarat kode (jujur):** endpoint `/auth/google/url` dan
> `/auth/callback` di `supabase/functions/cms-api/index.ts` **belum
> ada** per 2026-12-01 09:31 WIB, dan secrets `GOOGLE_*` belum dibaca
> kode mana pun. Langkah-langkah di bawah ini menyiapkan sisi Google
> Cloud + secrets; login Google baru bisa dites setelah agen backend
> menyelesaikan endpoint OAuth itu. Jangan anggap login sudah jalan
> hanya karena OAuth client + secrets sudah dibuat.

### C2.1 Pilih project Google Cloud: pakai "Nara Novel" yang sudah ada

**Disarankan: pakai project Google Cloud "Nara Novel" yang sudah
ada** (project yang dipakai login Google situs Nara Novel), BUKAN
buat project baru. Alasannya:

- Consent screen OAuth-nya sudah berstatus **In production** (sudah
  diverifikasi pemakaiannya), dengan scope `openid`, `email`,
  `profile` — scope yang sama persis yang dibutuhkan CMS.
- Tidak perlu menyiapkan consent screen + privacy policy dari nol.
- Satu project, dua OAuth client (satu untuk situs Nara Novel, satu
  untuk CMS) — Client ID/secret-nya terpisah, jadi kredensial CMS
  tidak tercampur dengan kredensial situs.

**Alternatif (tidak disarankan):** buat project Google Cloud baru.
Konsekuensinya: harus menyiapkan consent screen baru dari nol
(nama aplikasi, email support, privacy policy, scope
`openid`/`email`/`profile`), dan selama masih berstatus Testing,
hanya test user yang didaftarkan manual yang bisa login. Pilih ini
hanya bila ada alasan kuat untuk memisahkan project.

### C2.2 Buat OAuth client Web application baru untuk CMS

1. Buka https://console.cloud.google.com/ — pastikan project yang
   aktif di bilah atas adalah project **"Nara Novel"** (yang sudah
   ada). Jangan buat project baru.
2. Buka **APIs & Services > Credentials**.
3. Klik **+ CREATE CREDENTIALS > OAuth client ID**.
4. Isi form:
   - **Application type:** pilih **Web application**.
   - **Name:** `CMS SB Media Web` (nama ini hanya label di console,
     bebas — yang penting mudah dikenali dan berbeda dari client
     "Nara Novel Web" yang sudah ada).
   - **Authorized JavaScript origins** — tambah SATU baris ini:
     - `https://cms.sbmedia.my.id`
   - **Authorized redirect URIs** — tambah DUA baris ini, persis
     (tanpa garis miring di akhir):
     - `https://cms.sbmedia.my.id/auth/callback`
     - `http://localhost:8000/auth/callback`
     Baris pertama untuk produksi; baris kedua untuk tes lokal
     (`python3 -m http.server 8000`).
5. Klik **Create**. Google menampilkan **Client ID** dan
   **Client secret** — salin keduanya ke tempat aman (bukan ke repo).
   Keduanya dipakai sebagai secrets di bagian C
   (`GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`).
   Client secret hanya ditampilkan penuh sekali saat pembuatan —
   bila hilang, buat ulang secret-nya dari halaman Credentials
   (klik nama client, lalu reset secret).
6. **JANGAN** mengubah OAuth client lama "Nara Novel Web" (redirect
   URI `https://novel.sbmedia.my.id/` milik situs Nara Novel) —
   client CMS adalah client BARU yang terpisah.

### C2.3 Isi secrets Google di Edge Function CMS

Di dashboard Supabase proyek CMS, **Project Settings > Edge
Functions > Secrets** (atau lewat CLI
`supabase secrets set NAMA=nilai`):

| Secret | Isi |
|---|---|
| `GOOGLE_CLIENT_ID` | Client ID dari C2.2 langkah 5 |
| `GOOGLE_CLIENT_SECRET` | Client secret dari C2.2 langkah 5 |
| `GOOGLE_REDIRECT_URI` | `https://cms.sbmedia.my.id/auth/callback` |

Catatan:

- `GOOGLE_REDIRECT_URI` diisi URI **produksi**
  (`https://cms.sbmedia.my.id/auth/callback`). URI localhost
  (`http://localhost:8000/auth/callback`) cukup didaftarkan di
  Google Cloud (C2.2 langkah 4) supaya Google mengizinkannya; cara
  Edge Function memakai URI localhost saat tes lokal tergantung
  implementasi endpoint OAuth di backend — tanyakan/cek ke agen
  backend bila tes lokal gagal dengan error `redirect_uri_mismatch`.
- Setelah isi secrets, **deploy ulang** Edge Function
  (`supabase functions deploy cms-api`).
- **Bila login gagal dengan `redirect_uri_mismatch`:** artinya URI
  yang dikirim Edge Function tidak sama persis dengan yang terdaftar
  di Google Cloud — cek huruf per huruf (termasuk `https` vs
  `http`, ada/tidak ada garis miring di akhir, dan
  `/auth/callback`).

---

## D. Hosting GitHub Pages + domain

1. Di repo GitHub, buka **Settings > Pages**.
2. Pada **Build and deployment > Source**, pilih **Deploy from a branch**.
3. Pilih **Branch: main**, folder **/ (root)**, klik **Save**.
4. Tunggu 1–3 menit. GitHub memberi URL sementara:
   `https://<username>.github.io/Sbmedia-cms/` (ganti `<username>`
   dan `Sbmedia-cms` dengan yang sebenarnya). Buka URL itu — panel
   CMS mode demo harus tampil.
5. Custom domain — di halaman Pages yang sama, isi **Custom domain**
   dengan `cms.sbmedia.my.id`, klik **Save**.
6. DNS di murah.co.id — login ke panel domain `sbmedia.my.id`,
   tambah record:
   - **Type:** `CNAME`
   - **Host / Name:** `cms`
   - **Value / Target:** `<username>.github.io` (tanpa `https://`,
     tanpa garis miring di akhir; ganti `<username>` dengan username
     GitHub yang benar)
   - **TTL:** biarkan default
   Hapus record `cms` lama bila sudah ada yang mengarah ke tempat lain.
7. Kembali ke Settings > Pages, tunggu status **DNS check successful**,
   lalu centang **Enforce HTTPS**. Sertifikat HTTPS diterbitkan GitHub
   otomatis — biasanya selesai dalam beberapa menit sampai 24 jam.
8. Ceklist verifikasi:
   - [ ] `https://cms.sbmedia.my.id` terbuka dan menampilkan panel CMS
   - [ ] Gembok HTTPS aktif (bukan peringatan "Not Secure")
   - [ ] Login Google muncul dan hanya `dewikarina036@gmail.com` yang
     bisa masuk (mode nyata, setelah `CMS_API_URL` diisi di `app.js`
     sesuai README)
   - [ ] Pengalih situs menampilkan Nara Novel dan datanya terbaca

Kalau setelah 24 jam HTTPS belum aktif: cek lagi record CNAME di
murah.co.id (salah ketik target adalah penyebab paling umum), lalu
klik **Save** ulang pada Custom domain di Pages.

---

## E. Cara tambah situs baru

Tidak perlu ubah kode. Cukup dua langkah:

1. **Tambah baris di tabel `cms_sites`** (SQL Editor proyek CMS):

```sql
insert into cms_sites (slug, name, domain, site_type)
values ('toko_sbmedia', 'Toko SB Media', 'toko.sbmedia.my.id', 'lainnya');
```

Contoh slug: `toko_sbmedia`. Slug hanya huruf kecil, angka, dan `_`
(underscore) — sama seperti `nara_novel`. Tanda `-` (strip) TIDAK
diizinkan: nama secret Edge Function dibuat dari slug huruf besar,
jadi slug yang berisi `-` akan ditolak Edge Function (`unknown_site`).

> ⚠️ Jangan tambahkan kolom kredensial (mis. `supabase_url`) ke tabel
> `cms_sites` — tabel ini HANYA metadata. Kredensial situs disimpan
> sebagai secrets Edge Function (langkah 2).

2. **Tambah 2 secrets** di Edge Function proyek CMS
   (Project Settings > Edge Functions > Secrets):

| Secret | Isi |
|---|---|
| `SITE_<SLUG>_URL` | URL Supabase proyek situs baru (huruf slug jadi HURUF BESAR; contoh: `SITE_TOKO_SBMEDIA_URL`) |
| `SITE_<SLUG>_ANON_KEY` | <isi dari dashboard Supabase situs baru: Project Settings > API > anon public key> |

3. Deploy ulang Edge Function (`supabase functions deploy cms-api`).
4. Refresh panel CMS — situs baru muncul di pengalih situs.

---

## F. Login pertama (Google) + bila login gagal

**Login pertama:**

1. Buka `https://cms.sbmedia.my.id` (atau URL Pages sementara bila
   domain belum aktif).
2. Klik tombol **Masuk dengan Google**.
3. Pilih / masuk dengan akun Google **`dewikarina036@gmail.com`**.
4. Setelah kembali ke panel, dashboard situs Nara Novel harus tampil.

**Bila login gagal, cek berurutan:**

| Gejala | Kemungkinan penyebab | Perbaikan |
|---|---|---|
| Tombol Google tidak muncul / halaman kosong | `CMS_API_URL` di `app.js` belum diisi atau salah | Isi dengan URL Edge Function yang benar (lihat README, mode nyata), push ulang ke GitHub |
| Setelah pilih akun Google, kembali ke login lagi | `ADMIN_EMAIL` di secrets bukan `dewikarina036@gmail.com`, atau akun yang dipilih bukan akun itu | Pastikan secret `ADMIN_EMAIL` benar, lalu login dengan akun Google yang benar |
| Error dari Supabase / "Failed to fetch" | Secrets belum diisi, atau Edge Function belum di-deploy ulang setelah isi secrets | Lengkapi secrets (bagian C), lalu `supabase functions deploy cms-api` |
| Domain tidak bisa dibuka sama sekali | DNS CNAME belum propagasi atau salah target | Tunggu sampai 24 jam; cek ulang record di murah.co.id; sementara pakai URL `https://<username>.github.io/Sbmedia-cms/` |
| HTTPS belum aktif / peringatan browser | Sertifikat GitHub belum terbit | Tunggu sampai 24 jam, pastikan DNS sudah benar, lalu Save ulang Custom domain |

Bila semua di atas sudah benar tapi tetap gagal: catat pesan error
persis yang muncul di layar (atau di Console browser: klik kanan >
Inspect > Console) dan laporkan — jangan mengubah-ubah secrets secara
acak.
